import { afterEach, describe, expect, it } from "vitest";
import {
  acceptHeaderRequestsEventStream,
  getHeaderCaseInsensitive,
  isAllowedLoopbackOrigin,
  MCP_LATEST_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  negotiateMcpProtocolVersion,
  utf8ByteLength,
} from "../../src/core/mcpProtocol";
import { inboundMcpServer } from "../../src/host/mcpServer";

interface MockEndpointCtor {
  prototype: {
    supportedMethods?: string[];
    supportedDataTypes?: string[];
    permitBookmarklet?: boolean;
    allowRequestsFromUnsafeWebContent?: boolean;
    init?: (req: Record<string, unknown>) => Promise<[number, Record<string, string>, string]>;
  };
}

function installMockZoteroServer(options?: {
  port?: number;
  itemsByKey?: Record<string, Record<string, unknown>>;
}) {
  const prefs = new Map<string, unknown>();
  const endpoints: Record<string, MockEndpointCtor> = {};
  const responseCodes: Record<number, string> = {
    200: "OK",
    204: "No Content",
    400: "Bad Request",
    403: "Forbidden",
    404: "Not Found",
  };
  const itemsByKey = options?.itemsByKey ?? {};

  const originalZotero = (globalThis as { Zotero?: unknown }).Zotero;
  const originalServices = (globalThis as { Services?: unknown }).Services;

  (globalThis as { Zotero?: unknown }).Zotero = {
    Prefs: {
      get: (key: string) => prefs.get(key),
      set: (key: string, val: unknown) => {
        prefs.set(key, val);
      },
    },
    Libraries: { userLibraryID: 1 },
    Collections: {
      getByLibrary: () => [],
      get: () => null,
    },
    Tags: {
      getAll: async () => [],
    },
    Items: {
      getByLibraryAndKeyAsync: async (_libId: number, key: string) => itemsByKey[key] ?? false,
      getAsync: async (ids: number[]) =>
        Object.values(itemsByKey).filter((it) => ids.includes(Number(it.id))),
      get: (id: number) => Object.values(itemsByKey).find((it) => Number(it.id) === id) ?? false,
    },
    Server: {
      isEnabled: true,
      port: options?.port ?? 23119,
      Endpoints: endpoints,
      responseCodes,
    },
    Prism: {
      data: {
        info: { version: "2.4.0" },
      },
    },
    getMainWindows: () => [],
  };

  (globalThis as { Services?: unknown }).Services = {
    prefs: {
      getIntPref: (_k: string, def: number) => options?.port ?? def,
    },
    prompt: {
      confirm: () => true,
    },
  };

  return {
    endpoints,
    responseCodes,
    restore: () => {
      inboundMcpServer.destroy();
      if (originalZotero === undefined) {
        delete (globalThis as { Zotero?: unknown }).Zotero;
      } else {
        (globalThis as { Zotero?: unknown }).Zotero = originalZotero;
      }
      if (originalServices === undefined) {
        delete (globalThis as { Services?: unknown }).Services;
      } else {
        (globalThis as { Services?: unknown }).Services = originalServices;
      }
    },
  };
}

describe("Inbound Local MCP Server — Multi-Agent Streamable HTTP Interoperability", () => {
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
  });

  describe("Pure MCP Streamable HTTP protocol helpers", () => {
    it("negotiates supported MCP protocol versions and downgrades unknown future versions cleanly", () => {
      for (const ver of MCP_SUPPORTED_PROTOCOL_VERSIONS) {
        expect(negotiateMcpProtocolVersion(ver)).toBe(ver);
      }
      expect(negotiateMcpProtocolVersion("2026-07-28")).toBe(MCP_LATEST_PROTOCOL_VERSION);
      expect(negotiateMcpProtocolVersion(undefined)).toBe(MCP_LATEST_PROTOCOL_VERSION);
      expect(negotiateMcpProtocolVersion("")).toBe(MCP_LATEST_PROTOCOL_VERSION);
    });

    it("accurately distinguishes SSE probes from plain JSON/health Accept headers", () => {
      expect(acceptHeaderRequestsEventStream("text/event-stream")).toBe(true);
      expect(acceptHeaderRequestsEventStream("application/json, text/event-stream")).toBe(true);
      expect(acceptHeaderRequestsEventStream("text/event-stream; charset=utf-8")).toBe(true);
      expect(acceptHeaderRequestsEventStream("application/json")).toBe(false);
      expect(acceptHeaderRequestsEventStream("*/*")).toBe(false);
      expect(acceptHeaderRequestsEventStream("")).toBe(false);
    });

    it("enforces loopback-only Origin validation and blocks null/file/remote origins", () => {
      expect(isAllowedLoopbackOrigin("")).toBe(true);
      expect(isAllowedLoopbackOrigin(undefined)).toBe(true);
      expect(isAllowedLoopbackOrigin("http://127.0.0.1:6274")).toBe(true);
      expect(isAllowedLoopbackOrigin("http://localhost:3000")).toBe(true);
      expect(isAllowedLoopbackOrigin("http://[::1]:8080")).toBe(true);
      expect(isAllowedLoopbackOrigin("https://localhost:6274")).toBe(true);

      expect(isAllowedLoopbackOrigin("https://evil.example.com")).toBe(false);
      expect(isAllowedLoopbackOrigin("http://192.168.1.25:8080")).toBe(false);
      expect(isAllowedLoopbackOrigin("null")).toBe(false);
      expect(isAllowedLoopbackOrigin("file:///Users/test/index.html")).toBe(false);
    });

    it("computes accurate UTF-8 byte lengths including CJK and surrogate-pair characters", () => {
      expect(utf8ByteLength("")).toBe(0);
      expect(utf8ByteLength("hello")).toBe(5);
      expect(utf8ByteLength("论文")).toBe(6);
      expect(utf8ByteLength("A🧪")).toBe(5);
    });

    it("reads headers case-insensitively across plain objects and Zotero-style lowercase proxies", () => {
      expect(getHeaderCaseInsensitive({ "Mcp-Session-Id": "abc-123" }, "mcp-session-id")).toBe(
        "abc-123",
      );
      const proxyHeaders = new Proxy<Record<string, string>>(
        { "mcp-session-id": "proxy-session" },
        {
          get(target, prop) {
            return typeof prop === "string" ? target[prop.toLowerCase()] : undefined;
          },
        },
      );
      expect(getHeaderCaseInsensitive(proxyHeaders, "Mcp-Session-Id")).toBe("proxy-session");
    });
  });

  describe("Zotero.Server.Endpoints registration & Zotero server.js compatibility", () => {
    it("registers DELETE, allowRequestsFromUnsafeWebContent, and 202/405 status reason phrases", () => {
      const env = installMockZoteroServer({ port: 23124 });
      cleanup = env.restore;

      const status = inboundMcpServer.setMode("ask-for-approval");
      expect(status.listening).toBe(true);
      expect(status.endpointUrl).toBe("http://127.0.0.1:23124/prism/mcp");
      expect(status.toolCount).toBe(16);

      // Missing status phrases added so Zotero never emits `HTTP/1.0 202 undefined` or `405 undefined`
      expect(env.responseCodes[202]).toBe("Accepted");
      expect(env.responseCodes[405]).toBe("Method Not Allowed");

      const endpointCtor = env.endpoints["/prism/mcp"];
      expect(endpointCtor).toBeDefined();
      expect(endpointCtor?.prototype.supportedMethods).toEqual(["POST", "GET", "DELETE", "OPTIONS"]);
      expect(endpointCtor?.prototype.supportedDataTypes).toEqual(["application/json"]);
      expect(endpointCtor?.prototype.permitBookmarklet).toBe(false);
      // Required so Zotero doesn't silently drop TCP sockets for Electron/Chromium clients
      expect(endpointCtor?.prototype.allowRequestsFromUnsafeWebContent).toBe(true);
    });
  });

  describe("Full Streamable HTTP lifecycle across AI agent clients", () => {
    it("completes Claude Desktop (mcp-remote) / TS SDK / Claude Code handshake, GET 405 SSE probe, tool call, and DELETE teardown", async () => {
      const paperItem = {
        id: 10,
        key: "PAPER01",
        itemType: "journalArticle",
        deleted: false,
        isRegularItem: () => true,
        isAttachment: () => false,
        getField: (f: string) => (f === "title" ? "中文论文 Title" : f === "date" ? "2025" : ""),
        getCreators: () => [{ firstName: "Ada", lastName: "Lovelace" }],
        getTags: () => [{ tag: "ML" }],
        getCollections: () => [],
        getNotes: () => [20],
      };
      const pdfAttachment = {
        id: 11,
        key: "PDF01",
        itemType: "attachment",
        deleted: false,
        isRegularItem: () => false,
        isAttachment: () => true,
        parentItem: paperItem,
      };
      const childNote = {
        id: 20,
        key: "NOTE01",
        itemType: "note",
        deleted: false,
        hasTag: () => false,
        getNote: () => "<p>Key theorem proof note.</p>",
      };

      const env = installMockZoteroServer({
        itemsByKey: {
          PAPER01: paperItem,
          PDF01: pdfAttachment,
          NOTE01: childNote,
        },
      });
      cleanup = env.restore;
      inboundMcpServer.setMode("read-only");

      // 1. POST initialize with 2025-11-25
      const [initStatus, initHeaders, initBody] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: {
          host: "127.0.0.1:23119",
          accept: "application/json, text/event-stream",
        },
        remoteAddress: "127.0.0.1",
        data: {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "mcp-remote", version: "0.19.1" },
          },
        },
      });
      expect(initStatus).toBe(200);
      expect(initHeaders["Content-Type"]).toContain("application/json");
      expect(initHeaders["Mcp-Session-Id"]).toMatch(/^prism-/);
      expect(initHeaders["MCP-Protocol-Version"]).toBe("2025-11-25");
      expect(Number(initHeaders["Content-Length"])).toBe(utf8ByteLength(initBody));
      const initJson = JSON.parse(initBody) as {
        result: { protocolVersion: string; serverInfo: { name: string; title: string } };
      };
      expect(initJson.result.protocolVersion).toBe("2025-11-25");
      expect(initJson.result.serverInfo.name).toBe("zotero-prism");
      expect(initJson.result.serverInfo.title).toBe("Zotero Prism");

      const sessionId = initHeaders["Mcp-Session-Id"]!;

      // 2. POST notifications/initialized (no `id`) -> MUST return 202 Accepted with empty body (no duplicate Content-Length)
      const [notifStatus, notifHeaders, notifBody] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: {
          host: "127.0.0.1:23119",
          "mcp-session-id": sessionId,
          "mcp-protocol-version": "2025-11-25",
        },
        data: { jsonrpc: "2.0", method: "notifications/initialized" },
      });
      expect(notifStatus).toBe(202);
      expect(notifBody).toBe("");
      expect(notifHeaders["Content-Length"]).toBeUndefined();
      expect(notifHeaders["Mcp-Session-Id"]).toBe(sessionId);

      // 3. GET with Accept: text/event-stream -> MUST return 405 Method Not Allowed (stops SDK SSE errors/loops)
      const [sseStatus, sseHeaders] = await inboundMcpServer.handleHttpRequest({
        method: "GET",
        headers: {
          host: "127.0.0.1:23119",
          accept: "text/event-stream",
          "mcp-session-id": sessionId,
        },
      });
      expect(sseStatus).toBe(405);
      expect(sseHeaders.Allow).toContain("POST");

      // 4. Plain GET health probe (Accept: */*) still returns friendly 200 JSON
      const [healthStatus, , healthBody] = await inboundMcpServer.handleHttpRequest({
        method: "GET",
        headers: { host: "127.0.0.1:23119", accept: "*/*" },
      });
      expect(healthStatus).toBe(200);
      expect(JSON.parse(healthBody)).toMatchObject({
        ok: true,
        name: "zotero-prism",
        transport: "streamable-http",
        toolCount: 11,
      });

      // 5. POST tools/list returns complete schemas & annotations
      const [listStatus, , listBody] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: { host: "127.0.0.1:23119", "mcp-session-id": sessionId },
        data: { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
      });
      expect(listStatus).toBe(200);
      const listJson = JSON.parse(listBody) as {
        result: {
          tools: Array<{
            name: string;
            inputSchema: { type: string; properties?: Record<string, unknown> };
            annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
          }>;
        };
      };
      expect(listJson.result.tools).toHaveLength(11);
      for (const tool of listJson.result.tools) {
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.inputSchema.properties).toBeDefined();
        expect(typeof tool.annotations?.readOnlyHint).toBe("boolean");
        expect(typeof tool.annotations?.destructiveHint).toBe("boolean");
      }

      // 6. Tool call with CJK UTF-8 content verifies accurate byte Content-Length & attachment unwrapping
      const [metaStatus, metaHeaders, metaBody] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: { host: "127.0.0.1:23119", "mcp-session-id": sessionId },
        data: {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "get_paper_notes", arguments: { itemKey: "PDF01" } },
        },
      });
      expect(metaStatus).toBe(200);
      expect(Number(metaHeaders["Content-Length"])).toBe(utf8ByteLength(metaBody));
      const notesPayload = JSON.parse(
        (JSON.parse(metaBody) as { result: { content: Array<{ text: string }> } }).result
          .content[0]!.text,
      ) as { count: number; notes: Array<{ noteKey: string }> };
      expect(notesPayload.count).toBe(1);
      expect(notesPayload.notes[0]!.noteKey).toBe("NOTE01");

      // 7. DELETE terminates session cleanly with 204
      const [delStatus, , delBody] = await inboundMcpServer.handleHttpRequest({
        method: "DELETE",
        headers: { host: "127.0.0.1:23119", "mcp-session-id": sessionId },
      });
      expect(delStatus).toBe(204);
      expect(delBody).toBe("");
    });

    it("supports Codex (rmcp), Cursor, Gemini CLI, and VS Code probe methods, version negotiation, and JSON-RPC batches", async () => {
      const env = installMockZoteroServer();
      cleanup = env.restore;
      inboundMcpServer.setMode("read-only");

      // Negotiate 2025-06-18 (Codex / Cursor)
      const [initStatus, initHeaders, initBody] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: { host: "localhost:23119" },
        data: {
          jsonrpc: "2.0",
          id: "init-1",
          method: "initialize",
          params: { protocolVersion: "2025-06-18" },
        },
      });
      expect(initStatus).toBe(200);
      expect(initHeaders["MCP-Protocol-Version"]).toBe("2025-06-18");
      expect(
        (JSON.parse(initBody) as { result: { protocolVersion: string } }).result.protocolVersion,
      ).toBe("2025-06-18");

      // Optional probe methods return clean empty results rather than -32601 errors
      const probes: Array<[string, Record<string, unknown>]> = [
        ["ping", {}],
        ["resources/list", { resources: [] }],
        ["resources/templates/list", { resourceTemplates: [] }],
        ["prompts/list", { prompts: [] }],
        ["logging/setLevel", {}],
        ["completion/complete", { completion: { values: [], hasMore: false } }],
      ];
      for (const [method, expectedResult] of probes) {
        const [st, , body] = await inboundMcpServer.handleHttpRequest({
          method: "POST",
          headers: { host: "127.0.0.1:23119" },
          data: { jsonrpc: "2.0", id: 10, method, params: {} },
        });
        expect(st).toBe(200);
        expect((JSON.parse(body) as { result: unknown }).result).toEqual(expectedResult);
      }

      // JSON-RPC 2.0 batch containing notification + request
      const [batchStatus, , batchBody] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: { host: "127.0.0.1:23119" },
        data: [
          { jsonrpc: "2.0", method: "notifications/initialized" },
          { jsonrpc: "2.0", id: 21, method: "ping" },
          { jsonrpc: "2.0", id: 22, method: "prompts/list" },
        ],
      });
      expect(batchStatus).toBe(200);
      const batchRes = JSON.parse(batchBody) as Array<{ id: number; result: unknown }>;
      expect(batchRes).toHaveLength(2);
      expect(batchRes.map((r) => r.id)).toEqual([21, 22]);

      // Notification-only batch -> HTTP 202 Accepted with empty body
      const [notifBatchStatus, , notifBatchBody] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: { host: "127.0.0.1:23119" },
        data: [
          { jsonrpc: "2.0", method: "notifications/initialized" },
          { jsonrpc: "2.0", method: "notifications/cancelled" },
        ],
      });
      expect(notifBatchStatus).toBe(202);
      expect(notifBatchBody).toBe("");

      // Stateless tolerance: stale session ID after Zotero restart still succeeds cleanly
      const [staleStatus] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: {
          host: "127.0.0.1:23119",
          "mcp-session-id": "prism-old-session-before-restart",
        },
        data: { jsonrpc: "2.0", id: 99, method: "ping" },
      });
      expect(staleStatus).toBe(200);
    });

    it("enforces strict loopback, anti-CSRF Origin, and Sec-Fetch-Site guardrails while allowing local Electron/MCP Inspector", async () => {
      const env = installMockZoteroServer();
      cleanup = env.restore;
      inboundMcpServer.setMode("read-only");

      // Local MCP Inspector / Electron client with Mozilla UA + loopback Origin -> ALLOWED + loopback CORS headers
      const [localOriginStatus, localOriginHeaders] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: {
          host: "127.0.0.1:23119",
          origin: "http://localhost:6274",
          "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
          "sec-fetch-site": "cross-site",
        },
        data: { jsonrpc: "2.0", id: 1, method: "ping" },
      });
      expect(localOriginStatus).toBe(200);
      expect(localOriginHeaders["Access-Control-Allow-Origin"]).toBe("http://localhost:6274");
      expect(localOriginHeaders["Access-Control-Expose-Headers"]).toContain("Mcp-Session-Id");

      // Remote web origin -> BLOCKED (403)
      const [evilOriginStatus] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: {
          host: "127.0.0.1:23119",
          origin: "https://attacker.example.com",
        },
        data: { jsonrpc: "2.0", id: 1, method: "ping" },
      });
      expect(evilOriginStatus).toBe(403);

      // Sandboxed iframe `Origin: null` -> BLOCKED (403)
      const [nullOriginStatus] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: {
          host: "127.0.0.1:23119",
          origin: "null",
        },
        data: { jsonrpc: "2.0", id: 1, method: "ping" },
      });
      expect(nullOriginStatus).toBe(403);

      // Cross-site no-cors GET probe without Origin -> BLOCKED (403)
      const [crossSiteGetStatus] = await inboundMcpServer.handleHttpRequest({
        method: "GET",
        headers: {
          host: "127.0.0.1:23119",
          "sec-fetch-site": "cross-site",
        },
      });
      expect(crossSiteGetStatus).toBe(403);

      // DNS rebinding Host -> BLOCKED (403)
      const [rebindingStatus] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: { host: "evil-rebind.example.com:23119" },
        data: { jsonrpc: "2.0", id: 1, method: "ping" },
      });
      expect(rebindingStatus).toBe(403);

      // Non-loopback remoteAddress -> BLOCKED (403)
      const [lanStatus] = await inboundMcpServer.handleHttpRequest({
        method: "POST",
        headers: { host: "127.0.0.1:23119" },
        remoteAddress: "192.168.1.42",
        data: { jsonrpc: "2.0", id: 1, method: "ping" },
      });
      expect(lanStatus).toBe(403);
    });

    it("passes end-to-end live self-test via runSelfTest()", async () => {
      const env = installMockZoteroServer();
      const originalFetch = globalThis.fetch;
      cleanup = () => {
        globalThis.fetch = originalFetch;
        env.restore();
      };

      inboundMcpServer.setMode("ask-for-approval");
      globalThis.fetch = (async (_url: unknown, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
        const [status, resHeaders, body] = await inboundMcpServer.handleHttpRequest({
          method: init?.method ?? "GET",
          headers: { host: "127.0.0.1:23119", ...(init?.headers ?? {}) },
          remoteAddress: "127.0.0.1",
          data: init?.body,
        });
        const lowerHeaders = new Map(
          Object.entries(resHeaders).map(([k, v]) => [k.toLowerCase(), v]),
        );
        return {
          status,
          headers: {
            get: (name: string) => lowerHeaders.get(name.toLowerCase()) ?? null,
          },
          text: async () => body,
        } as unknown as Response;
      }) as typeof fetch;

      const res = await inboundMcpServer.runSelfTest();
      expect(res.ok).toBe(true);
      expect(res.toolCount).toBe(16);
      expect(res.protocolVersion).toBe(MCP_LATEST_PROTOCOL_VERSION);
      expect(res.message).toContain("16 tools");
    });
  });
});
