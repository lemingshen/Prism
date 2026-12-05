/**
 * Outbound External MCP Client Manager (FR-8.4):
 * - Manages user-added external MCP servers (Streamable HTTP / SSE + local stdio on desktop Gecko)
 * - Stores bearer/auth tokens strictly in `Services.logins` via `credentialStore("mcp")`
 * - Auto-discovers tools via `initialize` + `tools/list` and exposes them to `runChatWithTools`
 * - Enforces per-server Read & Write approval policies (`ask` default | `auto-read` | `auto-write` | `trusted`)
 */

import {
  doesMcpToolRequireApproval,
  VALID_MCP_SAFETY_POLICIES,
} from "../core/agentApproval";
import { parseWwwAuthenticateHeader } from "../core/mcpOAuth";
import {
  buildMcpJsonRpcRequest,
  extractMcpToolCallText,
  MCP_PROTOCOL_VERSION,
  normalizeDiscoveredMcpTools,
  parseMcpHttpResponse,
} from "../core/mcpProtocol";
import { redactSecrets } from "../core/redact";
import type {
  ExternalMcpSaveInput,
  ExternalMcpServerConfig,
  ExternalMcpServerSummary,
  McpDiscoveredTool,
  McpOAuthReconnectInfo,
  McpSafetyPolicy,
  ToolDefinition,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref, setPref } from "../utils/prefs";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";
import { mcpOAuthManager } from "./mcpOAuthManager";
import { isLocalEndpointUrl } from "./zoteroDbHelpers";

const VALID_POLICIES = new Set<McpSafetyPolicy>(VALID_MCP_SAFETY_POLICIES);

export class McpHttpAuthError extends Error {
  public readonly status: number;
  public readonly wwwAuthenticate?: string;

  public constructor(status: number, message: string, wwwAuthenticate?: string) {
    super(message);
    this.name = "McpHttpAuthError";
    this.status = status;
    this.wwwAuthenticate = wwwAuthenticate;
  }
}

interface RuntimeServerState {
  health: "idle" | "connected" | "error";
  lastError?: string;
  sessionId?: string;
  oauthAuthRequired?: boolean;
  tools: McpDiscoveredTool[];
}

function sanitizeServerConfig(raw: Partial<ExternalMcpServerConfig>): ExternalMcpServerConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `mcp-${createUuid().slice(0, 10)}`;
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "External MCP Server";
  const transport = raw.transport === "stdio" ? "stdio" : "http";
  const safetyPolicy: McpSafetyPolicy = VALID_POLICIES.has(raw.safetyPolicy as McpSafetyPolicy)
    ? (raw.safetyPolicy as McpSafetyPolicy)
    : "ask";

  const customHeaders: Record<string, string> = {};
  if (raw.customHeaders && typeof raw.customHeaders === "object") {
    for (const [k, v] of Object.entries(raw.customHeaders)) {
      if (k.trim() && typeof v === "string" && v.trim()) {
        customHeaders[k.trim()] = v.trim();
      }
    }
  }

  const env: Record<string, string> = {};
  if (raw.env && typeof raw.env === "object") {
    for (const [k, v] of Object.entries(raw.env)) {
      if (k.trim() && typeof v === "string") {
        env[k.trim()] = v;
      }
    }
  }

  const authMode =
    transport === "http" && (raw.authMode === "oauth" || raw.authMode === "token")
      ? raw.authMode
      : undefined;
  const oauthClientId =
    transport === "http" && typeof raw.oauthClientId === "string" && raw.oauthClientId.trim()
      ? raw.oauthClientId.trim()
      : undefined;
  const oauthScopes =
    transport === "http" && typeof raw.oauthScopes === "string" && raw.oauthScopes.trim()
      ? raw.oauthScopes.trim()
      : undefined;
  const oauthAuthorizationUrl =
    transport === "http" &&
    typeof raw.oauthAuthorizationUrl === "string" &&
    raw.oauthAuthorizationUrl.trim()
      ? raw.oauthAuthorizationUrl.trim()
      : undefined;
  const oauthTokenUrl =
    transport === "http" && typeof raw.oauthTokenUrl === "string" && raw.oauthTokenUrl.trim()
      ? raw.oauthTokenUrl.trim()
      : undefined;

  return {
    id,
    name,
    transport,
    enabled: raw.enabled !== false,
    safetyPolicy,
    url: typeof raw.url === "string" ? raw.url.trim() : undefined,
    customHeaders: Object.keys(customHeaders).length > 0 ? customHeaders : undefined,
    ...(authMode ? { authMode } : {}),
    ...(oauthClientId ? { oauthClientId } : {}),
    ...(oauthScopes ? { oauthScopes } : {}),
    ...(oauthAuthorizationUrl ? { oauthAuthorizationUrl } : {}),
    ...(oauthTokenUrl ? { oauthTokenUrl } : {}),
    command: typeof raw.command === "string" ? raw.command.trim() : undefined,
    args: Array.isArray(raw.args) ? raw.args.map(String).filter(Boolean) : undefined,
    env: Object.keys(env).length > 0 ? env : undefined,
  };
}

function readConfigs(): ExternalMcpServerConfig[] {
  const raw = getPref<string>("mcpServers", "[]");
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => sanitizeServerConfig(entry as Partial<ExternalMcpServerConfig>))
      .filter((s): s is ExternalMcpServerConfig => s !== null);
  } catch {
    return [];
  }
}

function writeConfigs(servers: ExternalMcpServerConfig[]): void {
  setPref("mcpServers", JSON.stringify(servers));
}

function readCachedToolsMap(): Record<string, McpDiscoveredTool[]> {
  try {
    const raw = getPref<string>("mcpCachedTools", "{}");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, McpDiscoveredTool[]>;
  } catch {
    return {};
  }
}

function writeCachedToolsMap(map: Record<string, McpDiscoveredTool[]>): void {
  try {
    setPref("mcpCachedTools", JSON.stringify(map));
  } catch {
    // Non-fatal cache write failure
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  if (typeof AbortController !== "function" || timeoutMs <= 0) {
    return fetch(url, init);
  }
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      ctrl.abort();
    } catch {
      // Ignore abort errors
    }
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (timedOut) {
      throw new Error(
        `MCP HTTP request to ${url} timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s.`,
        { cause: err },
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function sendHttpMcpRpc(
  server: ExternalMcpServerConfig,
  authToken: string,
  payload: unknown,
  sessionId?: string,
  expectResponse = true,
  timeoutMs = 20_000,
): Promise<{ json: ReturnType<typeof parseMcpHttpResponse>; sessionId?: string; status: number }> {
  const url = server.url?.trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error("Invalid MCP server URL (expected http:// or https://).");
  }

  const effectiveTimeoutMs = expectResponse ? timeoutMs : Math.min(timeoutMs, 5_000);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...(server.customHeaders ?? {}),
  };
  if (authToken) {
    headers.Authorization = authToken.startsWith("Bearer ") ? authToken : `Bearer ${authToken}`;
  }
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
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

  // Prefer native fetch on localhost so local MCP servers still work when Zotero is offline
  if (isLocalEndpointUrl(url) && typeof fetch === "function") {
    try {
      const resp = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        },
        effectiveTimeoutMs,
      );
      const text = await resp.text();
      if (!resp.ok && expectResponse) {
        const wwwAuth = resp.headers.get("www-authenticate") ?? undefined;
        if (resp.status === 401 || (resp.status === 403 && wwwAuth)) {
          throw new McpHttpAuthError(
            resp.status,
            `MCP endpoint returned HTTP ${resp.status}: ${text.slice(0, 200)}`,
            wwwAuth,
          );
        }
        throw new Error(`MCP endpoint returned HTTP ${resp.status}: ${text.slice(0, 200)}`);
      }
      return {
        json: expectResponse && text.trim()
          ? parseMcpHttpResponse(text, resp.headers.get("content-type") ?? "application/json")
          : null,
        sessionId: resp.headers.get("mcp-session-id") ?? sessionId,
        status: resp.status,
      };
    } catch (err) {
      if (err instanceof McpHttpAuthError || !zoteroHttp || typeof zoteroHttp.request !== "function") {
        throw err;
      }
    }
  }

  if (zoteroHttp && typeof zoteroHttp.request === "function") {
    const xhr = await zoteroHttp.request("POST", url, {
      headers,
      body: JSON.stringify(payload),
      timeout: effectiveTimeoutMs,
      noCache: true,
      successCodes: false,
    });
    const status = Number(xhr?.status ?? 0);
    if (status === 0) throw new Error(`Could not reach MCP endpoint ${url}.`);
    const contentType = xhr.getResponseHeader?.("content-type") ?? "application/json";
    const nextSession = xhr.getResponseHeader?.("mcp-session-id") ?? sessionId;
    if ((status < 200 || status >= 300) && expectResponse) {
      const wwwAuth = xhr.getResponseHeader?.("www-authenticate") ?? undefined;
      if (status === 401 || (status === 403 && wwwAuth)) {
        throw new McpHttpAuthError(
          status,
          `MCP endpoint returned HTTP ${status}: ${(xhr.responseText ?? "").slice(0, 200)}`,
          wwwAuth,
        );
      }
      throw new Error(`MCP endpoint returned HTTP ${status}: ${(xhr.responseText ?? "").slice(0, 200)}`);
    }
    return {
      json: expectResponse && (xhr.responseText ?? "").trim()
        ? parseMcpHttpResponse(xhr.responseText ?? "", contentType)
        : null,
      sessionId: nextSession || undefined,
      status,
    };
  }

  const resp = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
    effectiveTimeoutMs,
  );
  const text = await resp.text();
  if (!resp.ok && expectResponse) {
    const wwwAuth = resp.headers.get("www-authenticate") ?? undefined;
    if (resp.status === 401 || (resp.status === 403 && wwwAuth)) {
      throw new McpHttpAuthError(
        resp.status,
        `MCP endpoint returned HTTP ${resp.status}: ${text.slice(0, 200)}`,
        wwwAuth,
      );
    }
    throw new Error(`MCP endpoint returned HTTP ${resp.status}: ${text.slice(0, 200)}`);
  }
  return {
    json: expectResponse && text.trim()
      ? parseMcpHttpResponse(text, resp.headers.get("content-type") ?? "application/json")
      : null,
    sessionId: resp.headers.get("mcp-session-id") ?? sessionId,
    status: resp.status,
  };
}

/**
 * Executes a one-shot local stdio MCP exchange using Gecko's `Subprocess.sys.mjs` when available (`FR-8.4`).
 * Resolves bare command names via `Subprocess.pathSearch`, drains stderr asynchronously so pipes never deadlock,
 * reads JSON-RPC lines incrementally until `targetResponseId` arrives (with 20s timeout), and terminates cleanly.
 */
const activeStdioProcs = new Set<{ kill: () => Promise<void> }>();

async function sendStdioMcpRpcSequence(
  server: ExternalMcpServerConfig,
  requests: unknown[],
  targetResponseId: number | string,
  timeoutMs = 20_000,
): Promise<Array<ReturnType<typeof parseMcpHttpResponse>>> {
  const cmd = server.command?.trim();
  if (!cmd) throw new Error("Stdio MCP server requires an executable command.");

  const chromeUtils = (
    globalThis as unknown as {
      ChromeUtils?: {
        importESModule?: (uri: string) => {
          Subprocess?: {
            pathSearch?: (command: string, env?: Record<string, string>) => Promise<string>;
            call: (opts: {
              command: string;
              arguments?: string[];
              environment?: Record<string, string>;
              environmentAppend?: boolean;
              stdin?: string;
              stdout?: string;
              stderr?: string;
            }) => Promise<{
              stdin?: { write: (s: string) => Promise<void>; close: () => Promise<void> };
              stdout?: { readString: () => Promise<string> };
              stderr?: { readString: () => Promise<string> };
              wait: () => Promise<{ exitCode: number }>;
              kill: () => Promise<void>;
            }>;
          };
        };
      };
    }
  ).ChromeUtils;

  const subprocess = chromeUtils?.importESModule?.("resource://gre/modules/Subprocess.sys.mjs")?.Subprocess;
  if (!subprocess) {
    throw new Error(
      "Local stdio MCP execution requires Gecko Subprocess support (available on desktop Zotero 7–10). Alternatively, run the MCP server with Streamable HTTP transport.",
    );
  }

  let resolvedCmd = cmd;
  if (!cmd.includes("/") && !cmd.includes("\\") && typeof subprocess.pathSearch === "function") {
    try {
      resolvedCmd = await subprocess.pathSearch(cmd);
    } catch {
      // Keep raw command if pathSearch does not find it
    }
  }

  const proc = await subprocess.call({
    command: resolvedCmd,
    arguments: server.args ?? [],
    environment: server.env,
    environmentAppend: true,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  activeStdioProcs.add(proc);

  // Drain stderr in background so verbose MCP servers never block on a full stderr pipe buffer
  let stderrLog = "";
  const drainStderr = (async () => {
    try {
      if (!proc.stderr) return;
      let chunk = await proc.stderr.readString();
      while (chunk) {
        if (stderrLog.length < 2000) stderrLog += chunk;
        chunk = await proc.stderr.readString();
      }
    } catch {
      // Ignore pipe close
    }
  })();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  try {
    const payload = requests.map((r) => JSON.stringify(r)).join("\n") + "\n";
    if (proc.stdin) {
      await proc.stdin.write(payload);
    }

    const parsedResponses: Array<ReturnType<typeof parseMcpHttpResponse>> = [];
    const readLoop = (async () => {
      if (!proc.stdout) return;
      let buffer = "";
      while (!timedOut) {
        const chunk = await proc.stdout.readString();
        if (!chunk) break;
        buffer += chunk;
        let nlIdx: number;
        while ((nlIdx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (!line.startsWith("{")) continue;
          const parsed = parseMcpHttpResponse(line, "application/json");
          if (parsed) {
            parsedResponses.push(parsed);
            if (parsed.id === targetResponseId) {
              return;
            }
          }
        }
      }
      const tail = buffer.trim();
      if (tail.startsWith("{")) {
        const parsed = parseMcpHttpResponse(tail, "application/json");
        if (parsed) parsedResponses.push(parsed);
      }
    })();

    const timeoutPromise = new Promise<void>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        void proc.kill().catch(() => {});
        reject(
          new Error(
            `Stdio MCP server "${server.name}" timed out after ${Math.round(timeoutMs / 1000)}s.${
              stderrLog.trim() ? ` Stderr: ${stderrLog.trim().slice(0, 200)}` : ""
            }`,
          ),
        );
      }, timeoutMs);
    });

    await Promise.race([readLoop, timeoutPromise]);
    return parsedResponses;
  } finally {
    if (timer !== null) clearTimeout(timer);
    try {
      await proc.stdin?.close().catch(() => {});
      await proc.kill().catch(() => {});
      await Promise.race([
        proc.wait().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Ignore cleanup failures
    }
    await drainStderr.catch(() => {});
    activeStdioProcs.delete(proc);
  }
}

class McpClientManager {
  private readonly runtime = new Map<string, RuntimeServerState>();

  /**
   * Restores previously discovered MCP tools from local prefs on Zotero startup so enabled
   * external MCP servers remain immediately usable across restarts without requiring re-Test.
   */
  public restoreCachedTools(): void {
    const cached = readCachedToolsMap();
    const configs = readConfigs();
    for (const cfg of configs) {
      const tools = cached[cfg.id];
      if (Array.isArray(tools) && tools.length > 0 && !this.runtime.has(cfg.id)) {
        this.runtime.set(cfg.id, {
          health: "connected",
          tools,
        });
      }
    }
  }

  public listServers(): ExternalMcpServerSummary[] {
    return readConfigs().map((cfg) => {
      const rt = this.runtime.get(cfg.id);
      const oauth = mcpOAuthManager.getServerOAuthSummary(cfg.id);
      const oauthAuthRequired =
        cfg.transport === "http" &&
        Boolean(
          rt?.oauthAuthRequired ||
            (cfg.authMode === "oauth" && !oauth.hasOAuthTokens) ||
            oauth.oauthStatus === "expired",
        );
      return {
        ...cfg,
        hasAuthToken: credentialStore.hasSecret("mcp", cfg.id),
        hasOAuthTokens: oauth.hasOAuthTokens,
        hasOAuthClientSecret: oauth.hasOAuthClientSecret,
        oauthStatus: oauth.oauthStatus,
        oauthExpiresAt: oauth.oauthExpiresAt,
        oauthScope: oauth.oauthScope,
        oauthIssuer: oauth.oauthIssuer,
        oauthAuthRequired,
        oauthRedirectUri: oauth.oauthRedirectUri,
        health: rt?.health ?? "idle",
        lastError: rt?.lastError ?? (oauth.oauthStatus === "error" || oauth.oauthStatus === "expired" ? oauth.lastError : undefined),
        tools: rt?.tools ?? [],
      };
    });
  }

  public getServer(serverId: string): ExternalMcpServerConfig | null {
    return readConfigs().find((s) => s.id === serverId) ?? null;
  }

  public clearRuntimeSession(serverId: string): void {
    const prev = this.runtime.get(serverId);
    if (!prev) return;
    this.runtime.set(serverId, {
      ...prev,
      sessionId: undefined,
      health: "idle",
      lastError: undefined,
      oauthAuthRequired: undefined,
    });
  }

  private async resolveHttpAuthToken(
    server: ExternalMcpServerConfig,
    forceRefresh = false,
  ): Promise<{ token: string; usedOAuth: boolean }> {
    const preferOAuth =
      server.authMode === "oauth" || mcpOAuthManager.hasStoredTokens(server.id);
    if (preferOAuth) {
      const accessToken = await mcpOAuthManager.resolveAccessToken(server, { forceRefresh });
      if (accessToken) {
        return { token: accessToken, usedOAuth: true };
      }
      if (server.authMode === "oauth") {
        throw new McpHttpAuthError(
          401,
          'OAuth sign-in required. Click "Sign in with Browser" to connect this server.',
        );
      }
    }
    return { token: credentialStore.getSecret("mcp", server.id), usedOAuth: false };
  }

  private async runHttpWithAuthRetry<T>(
    server: ExternalMcpServerConfig,
    run: (token: string) => Promise<T>,
  ): Promise<T> {
    const initial = await this.resolveHttpAuthToken(server, false);
    try {
      return await run(initial.token);
    } catch (err) {
      if (err instanceof McpHttpAuthError) {
        mcpOAuthManager.recordWwwAuthenticateHint(server.id, err.wwwAuthenticate);
        if (err.status === 401 && initial.usedOAuth) {
          const refreshed = await mcpOAuthManager.resolveAccessToken(server, {
            forceRefresh: true,
          });
          if (refreshed && refreshed !== initial.token) {
            return run(refreshed);
          }
        }
      }
      throw err;
    }
  }

  public async saveServer(input: ExternalMcpSaveInput): Promise<ExternalMcpServerSummary> {
    const clean = sanitizeServerConfig(input.server);
    if (!clean) throw new Error("Invalid external MCP server configuration.");
    const list = readConfigs();
    const idx = list.findIndex((s) => s.id === clean.id);
    const prev = idx >= 0 ? list[idx] : undefined;
    if (idx >= 0) list[idx] = clean;
    else list.push(clean);
    writeConfigs(list);

    if (typeof input.authToken === "string") {
      await credentialStore.setSecret("mcp", clean.id, input.authToken);
    }
    if (typeof input.oauthClientSecret === "string") {
      await mcpOAuthManager.setClientSecret(clean.id, input.oauthClientSecret);
    }

    // Never reuse an OAuth token across a different origin if the user changes the server URL
    if (prev?.url && clean.url && prev.url !== clean.url) {
      try {
        if (new URL(prev.url).origin !== new URL(clean.url).origin) {
          mcpOAuthManager.signOut(clean.id);
        }
      } catch {
        mcpOAuthManager.signOut(clean.id);
      }
    }

    // Invalidate cached runtime session/tools whenever connection or auth settings change
    const connectionChanged =
      !prev ||
      prev.transport !== clean.transport ||
      prev.url !== clean.url ||
      prev.authMode !== clean.authMode ||
      prev.oauthClientId !== clean.oauthClientId ||
      prev.oauthScopes !== clean.oauthScopes ||
      prev.oauthAuthorizationUrl !== clean.oauthAuthorizationUrl ||
      prev.oauthTokenUrl !== clean.oauthTokenUrl ||
      prev.command !== clean.command ||
      JSON.stringify(prev.args ?? []) !== JSON.stringify(clean.args ?? []) ||
      JSON.stringify(prev.env ?? {}) !== JSON.stringify(clean.env ?? {}) ||
      JSON.stringify(prev.customHeaders ?? {}) !== JSON.stringify(clean.customHeaders ?? {}) ||
      typeof input.authToken === "string" ||
      typeof input.oauthClientSecret === "string";
    if (connectionChanged) {
      this.runtime.delete(clean.id);
      const cached = readCachedToolsMap();
      if (clean.id in cached) {
        delete cached[clean.id];
        writeCachedToolsMap(cached);
      }
    }
    return this.listServers().find((s) => s.id === clean.id)!;
  }

  public deleteServer(serverId: string): void {
    const next = readConfigs().filter((s) => s.id !== serverId);
    writeConfigs(next);
    credentialStore.deleteSecret("mcp", serverId);
    mcpOAuthManager.deleteServerCredentials(serverId);
    this.runtime.delete(serverId);
    const cached = readCachedToolsMap();
    if (serverId in cached) {
      delete cached[serverId];
      writeCachedToolsMap(cached);
    }
  }

  public toggleServer(serverId: string, enabled: boolean): ExternalMcpServerSummary[] {
    const list = readConfigs().map((s) => (s.id === serverId ? { ...s, enabled } : s));
    writeConfigs(list);
    return this.listServers();
  }

  /**
   * Connects to an external MCP server (`initialize` + `tools/list`), caches discovered tools,
   * and returns live health status (`FR-8.4`).
   */
  public async testAndDiscoverServer(
    serverId: string,
  ): Promise<{ ok: boolean; message: string; toolCount: number; summary?: ExternalMcpServerSummary }> {
    const server = this.getServer(serverId);
    if (!server) {
      return { ok: false, message: "MCP server not found.", toolCount: 0 };
    }

    const initReq = buildMcpJsonRpcRequest(1, "initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "zotero-prism", version: Zotero.Prism?.data.info?.version ?? "1.0.0" },
    });
    const initializedNotification = { jsonrpc: "2.0", method: "notifications/initialized" };
    const listReq = buildMcpJsonRpcRequest(2, "tools/list", {});

    try {
      let tools: McpDiscoveredTool[] = [];
      let sessionId: string | undefined;

      if (server.transport === "http") {
        const discovered = await this.runHttpWithAuthRetry(server, async (token) => {
          const initRes = await sendHttpMcpRpc(server, token, initReq);
          const nextSessionId = initRes.sessionId;
          if (initRes.json?.error) {
            throw new Error(initRes.json.error.message || "MCP initialize failed.");
          }
          // Complete MCP handshake with `notifications/initialized` (non-fatal if server ignores notifications)
          await sendHttpMcpRpc(server, token, initializedNotification, nextSessionId, false).catch(
            () => {},
          );
          const rawToolsAll: unknown[] = [];
          let cursor: string | undefined;
          for (let page = 0; page < 10; page += 1) {
            const pageReq = buildMcpJsonRpcRequest(
              2 + page,
              "tools/list",
              cursor ? { cursor } : {},
            );
            const listRes = await sendHttpMcpRpc(server, token, pageReq, nextSessionId);
            if (listRes.json?.error) {
              throw new Error(listRes.json.error.message || "MCP tools/list failed.");
            }
            const resultObj = listRes.json?.result as
              | { tools?: unknown; nextCursor?: unknown }
              | undefined;
            if (Array.isArray(resultObj?.tools)) {
              rawToolsAll.push(...resultObj.tools);
            }
            const nextCursor =
              typeof resultObj?.nextCursor === "string" ? resultObj.nextCursor.trim() : "";
            if (!nextCursor || nextCursor === cursor) break;
            cursor = nextCursor;
          }
          return {
            sessionId: nextSessionId,
            tools: normalizeDiscoveredMcpTools(server.id, rawToolsAll),
          };
        });
        sessionId = discovered.sessionId;
        tools = discovered.tools;
      } else {
        const responses = await sendStdioMcpRpcSequence(
          server,
          [initReq, initializedNotification, listReq],
          2,
        );
        const listResp = responses.find((r) => r?.id === 2) ?? responses[responses.length - 1];
        if (!listResp) throw new Error("Stdio MCP server returned no JSON-RPC response.");
        if (listResp.error) throw new Error(listResp.error.message || "MCP tools/list error.");
        const resultObj = listResp.result as { tools?: unknown } | undefined;
        tools = normalizeDiscoveredMcpTools(server.id, resultObj?.tools);
      }

      this.runtime.set(server.id, {
        health: "connected",
        lastError: undefined,
        sessionId,
        oauthAuthRequired: false,
        tools,
      });
      const cached = readCachedToolsMap();
      cached[server.id] = tools;
      writeCachedToolsMap(cached);

      const summary = this.listServers().find((s) => s.id === server.id);
      return {
        ok: true,
        toolCount: tools.length,
        message: `Connected to "${server.name}" (${tools.length} tool${tools.length === 1 ? "" : "s"} discovered).`,
        summary,
      };
    } catch (err) {
      const isAuthErr = err instanceof McpHttpAuthError;
      const hasOAuthHint =
        isAuthErr &&
        (server.authMode === "oauth" ||
          err.status === 401 ||
          Boolean(parseWwwAuthenticateHeader(err.wwwAuthenticate)));
      const msg = redactSecrets(err instanceof Error ? err.message : String(err));
      logger.error(err, `External MCP discovery failed for "${server.name}"`);
      this.runtime.set(server.id, {
        health: "error",
        lastError: msg,
        oauthAuthRequired: hasOAuthHint ? true : undefined,
        tools: this.runtime.get(server.id)?.tools ?? [],
      });
      return { ok: false, message: msg, toolCount: 0 };
    }
  }

  /**
   * Returns provider-ready `ToolDefinition[]` for every discovered tool on enabled MCP servers.
   */
  public getEnabledToolDefinitions(): ToolDefinition[] {
    const out: ToolDefinition[] = [];
    for (const srv of this.listServers()) {
      if (!srv.enabled) continue;
      for (const tool of srv.tools) {
        out.push({
          name: tool.qualifiedName,
          description: `[MCP: ${srv.name}] ${tool.description}`,
          parameters: tool.inputSchema,
        });
      }
    }
    return out;
  }

  public resolveQualifiedTool(qualifiedName: string): {
    server: ExternalMcpServerSummary;
    tool: McpDiscoveredTool;
  } | null {
    for (const srv of this.listServers()) {
      if (!srv.enabled) continue;
      const tool = srv.tools.find((t) => t.qualifiedName === qualifiedName);
      if (tool) return { server: srv, tool };
    }
    return null;
  }

  /**
   * Checks whether an external MCP tool call must be routed through an inline Approval Card (`FR-8.4`).
   */
  public requiresUserApproval(server: ExternalMcpServerSummary, tool: McpDiscoveredTool): boolean {
    return doesMcpToolRequireApproval(server.safetyPolicy, tool.readOnlyHint);
  }

  /**
   * Executes a single MCP `tools/call` request directly against the external server (`FR-8.4`).
   */
  public async executeToolDirect(
    serverId: string,
    rawToolName: string,
    args: Record<string, unknown>,
  ): Promise<{ text: string; isError: boolean; oauthReconnect?: McpOAuthReconnectInfo }> {
    const server = this.getServer(serverId);
    if (!server) {
      return { text: `External MCP server "${serverId}" is no longer configured.`, isError: true };
    }

    const callId = Date.now();
    const callReq = buildMcpJsonRpcRequest(callId, "tools/call", {
      name: rawToolName,
      arguments: args,
    });
    const initializedNotification = { jsonrpc: "2.0", method: "notifications/initialized" };

    try {
      if (server.transport === "http") {
        return await this.runHttpWithAuthRetry(server, async (token) => {
          const initializeHttpSession = async (): Promise<RuntimeServerState | undefined> => {
            const initRes = await sendHttpMcpRpc(
              server,
              token,
              buildMcpJsonRpcRequest(1, "initialize", {
                protocolVersion: MCP_PROTOCOL_VERSION,
                capabilities: {},
                clientInfo: {
                  name: "zotero-prism",
                  version: Zotero.Prism?.data.info?.version ?? "1.0.0",
                },
              }),
            );
            await sendHttpMcpRpc(
              server,
              token,
              initializedNotification,
              initRes.sessionId,
              false,
            ).catch(() => {});
            const nextRt: RuntimeServerState = {
              health: "connected",
              tools: this.runtime.get(server.id)?.tools ?? [],
              sessionId: initRes.sessionId,
              oauthAuthRequired: false,
            };
            this.runtime.set(server.id, nextRt);
            return nextRt;
          };

          let rt = this.runtime.get(server.id);
          const hadPriorSession = Boolean(rt?.sessionId);
          if (!rt?.sessionId) {
            rt = await initializeHttpSession();
          }
          let res: Awaited<ReturnType<typeof sendHttpMcpRpc>>;
          try {
            res = await sendHttpMcpRpc(server, token, callReq, rt?.sessionId);
          } catch (err) {
            if (err instanceof McpHttpAuthError) {
              throw err;
            }
            const msg = err instanceof Error ? err.message : String(err);
            // Auto-recover once if the remote MCP server invalidated a stale session ID (HTTP 404/400)
            if (hadPriorSession && /\b(?:404|400)\b|session/i.test(msg)) {
              rt = await initializeHttpSession();
              res = await sendHttpMcpRpc(server, token, callReq, rt?.sessionId);
            } else {
              throw err;
            }
          }
          if (res.json?.error) {
            if (
              hadPriorSession &&
              /session|not initialized|expired/i.test(res.json.error.message || "")
            ) {
              rt = await initializeHttpSession();
              res = await sendHttpMcpRpc(server, token, callReq, rt?.sessionId);
            }
            if (res.json?.error) {
              return {
                text: redactSecrets(res.json.error.message || "MCP tool call failed."),
                isError: true,
              };
            }
          }
          return extractMcpToolCallText(res.json?.result);
        });
      }

      const initReq = buildMcpJsonRpcRequest(1, "initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: {
          name: "zotero-prism",
          version: Zotero.Prism?.data.info?.version ?? "1.0.0",
        },
      });
      const responses = await sendStdioMcpRpcSequence(
        server,
        [initReq, initializedNotification, callReq],
        callId,
      );
      const callResp = responses.find((r) => r?.id === callId) ?? responses[responses.length - 1];
      if (!callResp) return { text: "Stdio MCP server returned no response.", isError: true };
      if (callResp.error) {
        return { text: redactSecrets(callResp.error.message || "MCP error."), isError: true };
      }
      return extractMcpToolCallText(callResp.result);
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err));
      const isAuthErr = err instanceof McpHttpAuthError;
      const isOAuthReconnect =
        server.transport === "http" &&
        isAuthErr &&
        (err.status === 401 ||
          server.authMode === "oauth" ||
          Boolean(parseWwwAuthenticateHeader(err.wwwAuthenticate)));
      if (isOAuthReconnect) {
        this.runtime.set(server.id, {
          health: "error",
          lastError: msg,
          oauthAuthRequired: true,
          tools: this.runtime.get(server.id)?.tools ?? [],
        });
        return {
          text: msg,
          isError: true,
          oauthReconnect: {
            serverId: server.id,
            serverName: server.name,
            reason: msg,
          },
        };
      }
      return { text: msg, isError: true };
    }
  }

  /**
   * Terminates any in-flight stdio MCP child processes and clears cached state on shutdown (`NFR-2`).
   */
  public destroy(): void {
    for (const proc of activeStdioProcs) {
      void proc.kill().catch(() => {});
    }
    activeStdioProcs.clear();
    this.runtime.clear();
  }
}

export const mcpClientManager = new McpClientManager();
