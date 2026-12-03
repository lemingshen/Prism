/**
 * Host MCP OAuth 2.1 Manager & Zotero Loopback Callback Endpoint.
 *
 * - Registers `GET /prism/mcp/oauth/callback` on Zotero's built-in loopback HTTP server
 *   (`Zotero.Server.Endpoints`), opting into browser redirects via
 *   `allowRequestsFromUnsafeWebContent = true` while enforcing loopback `Host` validation
 *   and single-use cryptographic `state` verification.
 * - Opens official provider OAuth consent pages in the user's system browser via `Zotero.launchURL`.
 * - Stores OAuth token bundles (`accessToken`, `refreshToken`, `expiresAt`, metadata) and optional
 *   pre-registered `client_secret` strictly OS-encrypted in Zotero Login Manager (`Services.logins`)
 *   under the `mcpOAuth` namespace — never in prefs or settings backups.
 * - Silently refreshes expiring access tokens before MCP tool calls with concurrent-refresh deduping.
 */

import {
  buildOAuthAuthorizationUrl,
  defaultMcpOAuthHttpFetcher,
  discoverMcpOAuthMetadata,
  exchangeOAuthAuthorizationCode,
  generateOAuthState,
  generatePkcePair,
  isOAuthTokenExpiringSoon,
  isSafeHttpUrl,
  MCP_OAUTH_CALLBACK_PATH,
  MCP_OAUTH_DEFAULT_CLIENT_NAME,
  refreshOAuthToken,
  registerDynamicOAuthClient,
  renderOAuthCallbackHtml,
  type McpOAuthHttpFetcher,
  type McpOAuthHttpRequest,
  type McpOAuthHttpResponse,
  type StoredMcpOAuthBundle,
} from "../core/mcpOAuth";
import { isLoopbackAddress } from "../core/mcpProtocol";
import { redactSecrets } from "../core/redact";
import type { ExternalMcpServerConfig, McpOAuthStatus } from "../core/types";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";
import { isLocalEndpointUrl } from "./zoteroDbHelpers";

const PENDING_FLOW_TTL_MS = 10 * 60 * 1000;

export interface McpOAuthStorageAdapter {
  get(key: string): string;
  has(key: string): boolean;
  set(key: string, value: string): Promise<void>;
  delete(key: string): void;
}

export interface McpOAuthManagerDeps {
  storage?: McpOAuthStorageAdapter;
  httpRequest?: McpOAuthHttpFetcher;
  openUrl?: (url: string) => void;
  getServerPort?: () => number;
  isLoopbackServerEnabled?: () => boolean;
  now?: () => number;
}

export interface McpOAuthCompletionResult {
  ok: boolean;
  status: McpOAuthStatus;
  message: string;
}

export interface StartMcpOAuthFlowResult {
  authorizationUrl: string;
  redirectUri: string;
  state: string;
  completion: Promise<McpOAuthCompletionResult>;
}

export interface ServerOAuthSummary {
  hasOAuthTokens: boolean;
  hasOAuthClientSecret: boolean;
  oauthStatus: McpOAuthStatus;
  oauthExpiresAt?: number;
  oauthScope?: string;
  oauthIssuer?: string;
  oauthRedirectUri: string;
  lastError?: string;
}

interface PendingOAuthFlow {
  state: string;
  serverId: string;
  serverName: string;
  redirectUri: string;
  codeVerifier: string;
  clientId: string;
  manualClientSecret?: string;
  dynamicClientSecret?: string;
  tokenEndpoint: string;
  authorizationEndpoint: string;
  issuer?: string;
  resource?: string;
  includeResourceParam: boolean;
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  requestedScope?: string;
  createdAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  resolve: (result: McpOAuthCompletionResult) => void;
}

interface RuntimeOAuthState {
  status: McpOAuthStatus;
  lastError?: string;
  lastWwwAuthenticate?: string;
}

function tokenStorageKey(serverId: string): string {
  return `tokens:${serverId}`;
}

function clientSecretStorageKey(serverId: string): string {
  return `secret:${serverId}`;
}

function getDefaultZoteroServerPort(): number {
  try {
    if (typeof Zotero !== "undefined") {
      const srv = (Zotero as unknown as { Server?: { port?: number } }).Server;
      if (typeof srv?.port === "number" && srv.port > 0) return srv.port;
    }
    if (typeof Services !== "undefined") {
      const prefPort = Number(
        (
          Services as unknown as {
            prefs?: { getIntPref?: (k: string, def: number) => number };
          }
        )?.prefs?.getIntPref?.("extensions.zotero.httpServer.port", 23119),
      );
      if (Number.isFinite(prefPort) && prefPort > 0) return prefPort;
    }
  } catch {
    // Fallback to standard Zotero port
  }
  return 23119;
}

function isDefaultLoopbackServerEnabled(): boolean {
  if (typeof Zotero === "undefined") return true;
  const serverApi = (
    Zotero as unknown as {
      Server?: { isEnabled?: boolean; Endpoints?: Record<string, unknown> };
    }
  ).Server;
  return Boolean(serverApi?.Endpoints && serverApi.isEnabled !== false);
}

function getCrossRealmErrorMessage(err: unknown): string {
  if (
    err &&
    typeof err === "object" &&
    typeof (err as { message?: unknown }).message === "string" &&
    (err as { message: string }).message.trim()
  ) {
    return (err as { message: string }).message;
  }
  return String(err);
}

/**
 * Extracts a query parameter from Zotero.Server's `requestData` without relying on
 * `instanceof URLSearchParams` (which fails across SpiderMonkey JS compartments in Gecko).
 */
function readCallbackParam(req: Record<string, unknown>, key: string): string {
  const sp = req.searchParams as
    | { get?: (name: string) => string | null }
    | string
    | Record<string, unknown>
    | undefined;
  if (sp && typeof sp === "object" && typeof (sp as { get?: unknown }).get === "function") {
    const val = (sp as { get: (name: string) => string | null }).get(key);
    return typeof val === "string" ? val.trim() : "";
  }
  if (typeof sp === "string" && sp) {
    return (new URLSearchParams(sp).get(key) ?? "").trim();
  }
  if (sp && typeof sp === "object" && typeof (sp as Record<string, unknown>)[key] === "string") {
    return String((sp as Record<string, unknown>)[key]).trim();
  }
  if (typeof req.query === "string" && req.query) {
    return (new URLSearchParams(req.query).get(key) ?? "").trim();
  }
  if (typeof req.pathname === "string" && req.pathname.includes("?")) {
    const qs = req.pathname.slice(req.pathname.indexOf("?") + 1);
    return (new URLSearchParams(qs).get(key) ?? "").trim();
  }
  return "";
}

function parseRawHeaders(rawHeaders: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawHeaders) return out;
  for (const line of rawHeaders.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key) {
      out[key] = key in out ? `${out[key]}, ${val}` : val;
    }
  }
  return out;
}

async function defaultHostOAuthHttpRequest(req: McpOAuthHttpRequest): Promise<McpOAuthHttpResponse> {
  const timeoutMs = req.timeoutMs ?? 15_000;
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
                getAllResponseHeaders?: () => string;
              }>;
            };
          }
        ).HTTP
      : undefined;

  if (isLocalEndpointUrl(req.url) && typeof fetch === "function") {
    try {
      return await defaultMcpOAuthHttpFetcher(req);
    } catch (err) {
      if (!zoteroHttp || typeof zoteroHttp.request !== "function") {
        throw err;
      }
    }
  }

  if (zoteroHttp && typeof zoteroHttp.request === "function") {
    const xhr = await zoteroHttp.request(req.method, req.url, {
      headers: req.headers ?? {},
      body: req.body,
      timeout: timeoutMs,
      noCache: true,
      successCodes: false,
      logBodyLength: 0,
    });
    const status = Number(xhr?.status ?? 0);
    if (status === 0) {
      throw new Error(`Could not reach OAuth endpoint ${req.url}.`);
    }
    const headers = parseRawHeaders(xhr.getAllResponseHeaders?.());
    const wwwAuth = xhr.getResponseHeader?.("www-authenticate");
    if (wwwAuth && !headers["www-authenticate"]) {
      headers["www-authenticate"] = wwwAuth;
    }
    const contentType = xhr.getResponseHeader?.("content-type");
    if (contentType && !headers["content-type"]) {
      headers["content-type"] = contentType;
    }
    return {
      status,
      headers,
      text: xhr.responseText ?? "",
    };
  }

  return defaultMcpOAuthHttpFetcher(req);
}

function defaultOpenExternalBrowser(url: string): void {
  if (!isSafeHttpUrl(url)) {
    throw new Error("Refusing to open non-HTTP(S) OAuth URL.");
  }
  if (typeof Zotero !== "undefined" && typeof Zotero.launchURL === "function") {
    Zotero.launchURL(url);
    return;
  }
  throw new Error("Unable to launch external browser (Zotero.launchURL unavailable).");
}

const defaultStorageAdapter: McpOAuthStorageAdapter = {
  get: (key) => credentialStore.getSecret("mcpOAuth", key),
  has: (key) => credentialStore.hasSecret("mcpOAuth", key),
  set: (key, value) => credentialStore.setSecret("mcpOAuth", key, value),
  delete: (key) => credentialStore.deleteSecret("mcpOAuth", key),
};

export class McpOAuthManager {
  private readonly storage: McpOAuthStorageAdapter;
  private readonly httpRequest: McpOAuthHttpFetcher;
  private readonly openUrl: (url: string) => void;
  private readonly getServerPort: () => number;
  private readonly isLoopbackServerEnabled: () => boolean;
  private readonly now: () => number;

  private registered = false;
  private readonly pendingFlows = new Map<string, PendingOAuthFlow>();
  private readonly runtime = new Map<string, RuntimeOAuthState>();
  private readonly inflightRefresh = new Map<string, Promise<string | null>>();

  public constructor(deps: McpOAuthManagerDeps = {}) {
    this.storage = deps.storage ?? defaultStorageAdapter;
    this.httpRequest = deps.httpRequest ?? defaultHostOAuthHttpRequest;
    this.openUrl = deps.openUrl ?? defaultOpenExternalBrowser;
    this.getServerPort = deps.getServerPort ?? getDefaultZoteroServerPort;
    this.isLoopbackServerEnabled = deps.isLoopbackServerEnabled ?? isDefaultLoopbackServerEnabled;
    this.now = deps.now ?? (() => Date.now());
  }

  public getRedirectUri(): string {
    return `http://127.0.0.1:${this.getServerPort()}${MCP_OAUTH_CALLBACK_PATH}`;
  }

  public registerCallbackEndpoint(): void {
    if (this.registered || typeof Zotero === "undefined") return;
    const serverApi = (
      Zotero as unknown as {
        Server?: { Endpoints?: Record<string, unknown> };
      }
    ).Server;
    if (!serverApi?.Endpoints) {
      logger.debug("Zotero.Server.Endpoints unavailable; MCP OAuth callback not registered.");
      return;
    }

    const handleCallback = this.handleCallbackRequest.bind(this);
    const EndpointCtor = function (this: Record<string, unknown>) {
      // Instantiated per request by Zotero.Server
    } as unknown as {
      new (): Record<string, unknown>;
      prototype: Record<string, unknown>;
    };
    EndpointCtor.prototype.supportedMethods = ["GET"];
    EndpointCtor.prototype.permitBookmarklet = false;
    // Required so Zotero's local HTTP server accepts browser redirects back from external OAuth sites
    EndpointCtor.prototype.allowRequestsFromUnsafeWebContent = true;
    EndpointCtor.prototype.init = async function (requestData: Record<string, unknown>) {
      return handleCallback(requestData);
    };

    serverApi.Endpoints[MCP_OAUTH_CALLBACK_PATH] = EndpointCtor;
    this.registered = true;
    logger.debug(`Registered Prism MCP OAuth callback endpoint at ${this.getRedirectUri()}`);
  }

  public unregisterCallbackEndpoint(): void {
    if (!this.registered || typeof Zotero === "undefined") return;
    const serverApi = (
      Zotero as unknown as {
        Server?: { Endpoints?: Record<string, unknown> };
      }
    ).Server;
    if (serverApi?.Endpoints && MCP_OAUTH_CALLBACK_PATH in serverApi.Endpoints) {
      delete serverApi.Endpoints[MCP_OAUTH_CALLBACK_PATH];
    }
    this.registered = false;
    logger.debug("Unregistered Prism MCP OAuth callback endpoint.");
  }

  public recordWwwAuthenticateHint(serverId: string, header: string | undefined): void {
    const prev = this.runtime.get(serverId);
    this.runtime.set(serverId, {
      status: prev?.status ?? "none",
      lastError: prev?.lastError,
      lastWwwAuthenticate: header?.trim() || prev?.lastWwwAuthenticate,
    });
  }

  public getStoredBundle(serverId: string): StoredMcpOAuthBundle | null {
    const raw = this.storage.get(tokenStorageKey(serverId));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<StoredMcpOAuthBundle>;
      if (
        !parsed ||
        typeof parsed !== "object" ||
        typeof parsed.accessToken !== "string" ||
        !parsed.accessToken
      ) {
        return null;
      }
      return parsed as StoredMcpOAuthBundle;
    } catch {
      return null;
    }
  }

  public hasStoredTokens(serverId: string): boolean {
    return this.getStoredBundle(serverId) !== null;
  }

  public hasClientSecret(serverId: string): boolean {
    return this.storage.has(clientSecretStorageKey(serverId));
  }

  public getClientSecret(serverId: string): string {
    return this.storage.get(clientSecretStorageKey(serverId));
  }

  public async setClientSecret(serverId: string, secret: string): Promise<void> {
    await this.storage.set(clientSecretStorageKey(serverId), secret);
  }

  private async saveStoredBundle(serverId: string, bundle: StoredMcpOAuthBundle): Promise<void> {
    await this.storage.set(tokenStorageKey(serverId), JSON.stringify(bundle));
  }

  public hasPendingFlow(serverId: string): boolean {
    for (const flow of this.pendingFlows.values()) {
      if (flow.serverId === serverId) return true;
    }
    return false;
  }

  public getServerOAuthSummary(serverId: string): ServerOAuthSummary {
    const bundle = this.getStoredBundle(serverId);
    const hasClientSecret = this.hasClientSecret(serverId);
    const rt = this.runtime.get(serverId);
    const pending = this.hasPendingFlow(serverId);

    let oauthStatus: McpOAuthStatus = "none";
    if (pending) {
      oauthStatus = "pending";
    } else if (bundle) {
      if (
        bundle.expiresAt &&
        isOAuthTokenExpiringSoon(bundle.expiresAt, 0, this.now()) &&
        !bundle.refreshToken
      ) {
        oauthStatus = "expired";
      } else if (rt?.status === "expired") {
        oauthStatus = "expired";
      } else {
        oauthStatus = "connected";
      }
    } else if (rt?.status === "error" || rt?.status === "expired") {
      oauthStatus = rt.status;
    }

    return {
      hasOAuthTokens: bundle !== null,
      hasOAuthClientSecret: hasClientSecret,
      oauthStatus,
      oauthExpiresAt: bundle?.expiresAt,
      oauthScope: bundle?.scope,
      oauthIssuer: bundle?.issuer,
      oauthRedirectUri: this.getRedirectUri(),
      lastError: rt?.lastError,
    };
  }

  private clearPendingFlowsForServer(serverId: string, reason?: string): void {
    for (const [state, flow] of this.pendingFlows.entries()) {
      if (flow.serverId !== serverId) continue;
      if (flow.timer !== null) clearTimeout(flow.timer);
      this.pendingFlows.delete(state);
      if (reason) {
        flow.resolve({
          ok: false,
          status: this.hasStoredTokens(serverId) ? "connected" : "none",
          message: reason,
        });
      }
    }
  }

  public cancelSignIn(serverId: string): boolean {
    const hadPending = this.hasPendingFlow(serverId);
    if (!hadPending) return false;
    this.clearPendingFlowsForServer(serverId, "Browser sign-in was cancelled.");
    const prev = this.runtime.get(serverId);
    this.runtime.set(serverId, {
      status: this.hasStoredTokens(serverId) ? "connected" : "none",
      lastWwwAuthenticate: prev?.lastWwwAuthenticate,
    });
    return true;
  }

  public signOut(serverId: string): void {
    this.clearPendingFlowsForServer(serverId, "Signed out.");
    this.storage.delete(tokenStorageKey(serverId));
    this.inflightRefresh.delete(serverId);
    this.runtime.delete(serverId);
  }

  public deleteServerCredentials(serverId: string): void {
    this.signOut(serverId);
    this.storage.delete(clientSecretStorageKey(serverId));
  }

  /**
   * Starts the OAuth 2.1 + PKCE (`S256`) browser authorization flow for an external HTTP MCP server.
   * Discovers metadata, dynamically registers a client if no manual `oauthClientId` is configured,
   * opens the authorization website in the user's default browser, and returns a `completion` promise
   * that settles when the loopback callback completes, fails, is cancelled, or times out.
   */
  public async startBrowserSignIn(
    server: ExternalMcpServerConfig,
    options: { wwwAuthenticateHeader?: string } = {},
  ): Promise<StartMcpOAuthFlowResult> {
    if (server.transport !== "http" || !server.url || !isSafeHttpUrl(server.url)) {
      throw new Error("OAuth browser sign-in requires an External MCP server with a valid HTTP(S) URL.");
    }

    this.registerCallbackEndpoint();
    if (!this.isLoopbackServerEnabled()) {
      throw new Error(
        "Zotero's built-in local HTTP server is disabled. Enable extensions.zotero.httpServer.enabled in Zotero Config Editor to receive OAuth browser callbacks.",
      );
    }

    // Cancel any existing in-flight sign-in for this server
    this.clearPendingFlowsForServer(server.id, "Superseded by a new sign-in attempt.");

    const redirectUri = this.getRedirectUri();
    const wwwAuthHint =
      options.wwwAuthenticateHeader ?? this.runtime.get(server.id)?.lastWwwAuthenticate;

    const discovered = await discoverMcpOAuthMetadata(server.url, {
      wwwAuthenticateHeader: wwwAuthHint,
      customScopes: server.oauthScopes,
      manualAuthorizationUrl: server.oauthAuthorizationUrl,
      manualTokenUrl: server.oauthTokenUrl,
      customHeaders: server.customHeaders,
      httpRequest: this.httpRequest,
    });

    const manualClientId = server.oauthClientId?.trim();
    const manualClientSecret = this.getClientSecret(server.id) || undefined;
    let clientId = manualClientId || "";
    let dynamicClientSecret: string | undefined;
    let tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic" =
      manualClientSecret ? "client_secret_basic" : "none";

    if (!clientId) {
      if (!discovered.registrationEndpoint) {
        throw new Error(
          `This OAuth server does not advertise Dynamic Client Registration. Register an OAuth app with Redirect URI ${redirectUri}, then expand "Advanced OAuth Options" and enter your Client ID (and Client Secret if required).`,
        );
      }
      const dcr = await registerDynamicOAuthClient(
        discovered.registrationEndpoint,
        {
          redirectUri,
          clientName: MCP_OAUTH_DEFAULT_CLIENT_NAME,
          scope: discovered.defaultScope,
          supportedAuthMethods: discovered.tokenEndpointAuthMethods,
        },
        this.httpRequest,
      );
      clientId = dcr.clientId;
      dynamicClientSecret = dcr.clientSecret;
      tokenEndpointAuthMethod = dcr.tokenEndpointAuthMethod;
    } else if (
      manualClientSecret &&
      discovered.tokenEndpointAuthMethods &&
      !discovered.tokenEndpointAuthMethods.includes("client_secret_basic") &&
      discovered.tokenEndpointAuthMethods.includes("client_secret_post")
    ) {
      tokenEndpointAuthMethod = "client_secret_post";
    }

    const pkce = await generatePkcePair();
    const state = generateOAuthState();

    const authorizationUrl = buildOAuthAuthorizationUrl({
      authorizationEndpoint: discovered.authorizationEndpoint,
      clientId,
      redirectUri,
      state,
      codeChallenge: pkce.codeChallenge,
      codeChallengeMethod: pkce.codeChallengeMethod,
      scope: discovered.defaultScope,
      resource: discovered.resource,
      includeResourceParam: discovered.includeResourceParam,
    });

    let resolveCompletion!: (result: McpOAuthCompletionResult) => void;
    const completion = new Promise<McpOAuthCompletionResult>((resolve) => {
      resolveCompletion = resolve;
    });

    const flow: PendingOAuthFlow = {
      state,
      serverId: server.id,
      serverName: server.name,
      redirectUri,
      codeVerifier: pkce.codeVerifier,
      clientId,
      manualClientSecret,
      dynamicClientSecret,
      tokenEndpoint: discovered.tokenEndpoint,
      authorizationEndpoint: discovered.authorizationEndpoint,
      issuer: discovered.issuer,
      resource: discovered.resource,
      includeResourceParam: discovered.includeResourceParam,
      tokenEndpointAuthMethod,
      requestedScope: discovered.defaultScope,
      createdAt: this.now(),
      timer: null,
      resolve: resolveCompletion,
    };

    flow.timer = setTimeout(() => {
      if (!this.pendingFlows.has(state)) return;
      this.pendingFlows.delete(state);
      const timeoutMsg = "Browser sign-in timed out after 10 minutes. Click Sign in to try again.";
      this.runtime.set(server.id, {
        status: "error",
        lastError: timeoutMsg,
        lastWwwAuthenticate: wwwAuthHint,
      });
      flow.resolve({ ok: false, status: "error", message: timeoutMsg });
    }, PENDING_FLOW_TTL_MS);

    this.pendingFlows.set(state, flow);
    this.runtime.set(server.id, {
      status: "pending",
      lastError: undefined,
      lastWwwAuthenticate: wwwAuthHint,
    });

    try {
      this.openUrl(authorizationUrl);
    } catch (err) {
      if (flow.timer !== null) clearTimeout(flow.timer);
      this.pendingFlows.delete(state);
      const msg = redactSecrets(getCrossRealmErrorMessage(err));
      this.runtime.set(server.id, {
        status: "error",
        lastError: msg,
        lastWwwAuthenticate: wwwAuthHint,
      });
      throw new Error(`Could not open browser for OAuth sign-in: ${msg}`, { cause: err });
    }

    return {
      authorizationUrl,
      redirectUri,
      state,
      completion,
    };
  }

  /**
   * Handles incoming `GET /prism/mcp/oauth/callback` browser redirects on Zotero's loopback HTTP server.
   */
  public async handleCallbackRequest(
    req: Record<string, unknown>,
  ): Promise<[number, Record<string, string>, string]> {
    const htmlHeaders: Record<string, string> = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    };

    const headers = (req.headers as Record<string, string> | undefined) ?? {};
    const hostHeader = headers.host ?? headers.Host ?? "";
    if (hostHeader && !isLoopbackAddress(hostHeader)) {
      return [
        403,
        htmlHeaders,
        renderOAuthCallbackHtml({
          ok: false,
          title: "Loopback access only",
          detail: "OAuth callbacks are only accepted on 127.0.0.1 / localhost.",
        }),
      ];
    }

    const state = readCallbackParam(req, "state");
    const code = readCallbackParam(req, "code");
    const oauthError = readCallbackParam(req, "error");
    const oauthErrorDesc = readCallbackParam(req, "error_description");

    if (!state) {
      return [
        400,
        htmlHeaders,
        renderOAuthCallbackHtml({
          ok: false,
          title: "Invalid sign-in callback",
          detail: "Missing OAuth state parameter. Return to Zotero Prism and start sign-in again.",
        }),
      ];
    }

    const flow = this.pendingFlows.get(state);
    if (!flow) {
      return [
        400,
        htmlHeaders,
        renderOAuthCallbackHtml({
          ok: false,
          title: "Sign-in session expired",
          detail:
            "This sign-in link has already been used, cancelled, or expired. Return to Zotero Prism and try again.",
        }),
      ];
    }

    // Consume state immediately (single-use anti-replay)
    this.pendingFlows.delete(state);
    if (flow.timer !== null) clearTimeout(flow.timer);

    if (oauthError) {
      const msg = redactSecrets(
        oauthErrorDesc ? `${oauthError}: ${oauthErrorDesc}` : `Authorization denied (${oauthError}).`,
      );
      this.runtime.set(flow.serverId, {
        status: "error",
        lastError: msg,
        lastWwwAuthenticate: this.runtime.get(flow.serverId)?.lastWwwAuthenticate,
      });
      flow.resolve({ ok: false, status: "error", message: msg });
      return [
        400,
        htmlHeaders,
        renderOAuthCallbackHtml({
          ok: false,
          serverName: flow.serverName,
          title: "Sign-in was not completed",
          detail: msg,
        }),
      ];
    }

    if (!code) {
      const msg = "Authorization server did not return an authorization code.";
      this.runtime.set(flow.serverId, {
        status: "error",
        lastError: msg,
        lastWwwAuthenticate: this.runtime.get(flow.serverId)?.lastWwwAuthenticate,
      });
      flow.resolve({ ok: false, status: "error", message: msg });
      return [
        400,
        htmlHeaders,
        renderOAuthCallbackHtml({
          ok: false,
          serverName: flow.serverName,
          title: "Missing authorization code",
          detail: msg,
        }),
      ];
    }

    try {
      const tokens = await exchangeOAuthAuthorizationCode(
        {
          tokenEndpoint: flow.tokenEndpoint,
          code,
          codeVerifier: flow.codeVerifier,
          redirectUri: flow.redirectUri,
          clientId: flow.clientId,
          clientSecret: flow.manualClientSecret ?? flow.dynamicClientSecret,
          scope: flow.requestedScope,
          resource: flow.resource,
          includeResourceParam: flow.includeResourceParam,
          tokenEndpointAuthMethod: flow.tokenEndpointAuthMethod,
          now: this.now(),
        },
        this.httpRequest,
      );

      const bundle: StoredMcpOAuthBundle = {
        accessToken: tokens.accessToken,
        tokenType: tokens.tokenType,
        expiresAt: tokens.expiresAt,
        refreshToken: tokens.refreshToken,
        scope: tokens.scope ?? flow.requestedScope,
        clientId: flow.clientId,
        dynamicClientSecret: flow.dynamicClientSecret,
        tokenEndpoint: flow.tokenEndpoint,
        authorizationEndpoint: flow.authorizationEndpoint,
        issuer: flow.issuer,
        resource: flow.resource,
        includeResourceParam: flow.includeResourceParam,
        tokenEndpointAuthMethod: tokens.usedAuthMethod ?? flow.tokenEndpointAuthMethod,
        obtainedAt: this.now(),
      };

      await this.saveStoredBundle(flow.serverId, bundle);
      this.runtime.set(flow.serverId, {
        status: "connected",
        lastError: undefined,
      });
      flow.resolve({
        ok: true,
        status: "connected",
        message: `Signed in to "${flow.serverName}" via OAuth.`,
      });

      return [
        200,
        htmlHeaders,
        renderOAuthCallbackHtml({
          ok: true,
          serverName: flow.serverName,
          title: "Connected to Zotero Prism",
          detail:
            "Authorization succeeded and encrypted credentials were saved locally. You can close this browser tab and return to Zotero.",
        }),
      ];
    } catch (err) {
      const msg = redactSecrets(getCrossRealmErrorMessage(err));
      logger.error(err, `MCP OAuth token exchange failed for "${flow.serverName}"`);
      this.runtime.set(flow.serverId, {
        status: "error",
        lastError: msg,
        lastWwwAuthenticate: this.runtime.get(flow.serverId)?.lastWwwAuthenticate,
      });
      flow.resolve({ ok: false, status: "error", message: msg });
      return [
        500,
        htmlHeaders,
        renderOAuthCallbackHtml({
          ok: false,
          serverName: flow.serverName,
          title: "Token exchange failed",
          detail: msg,
        }),
      ];
    }
  }

  /**
   * Resolves a valid OAuth access token for an external MCP server, transparently refreshing
   * expiring tokens (or forcing a refresh after an HTTP 401) with concurrent-refresh deduping.
   */
  public async resolveAccessToken(
    server: ExternalMcpServerConfig,
    options: { forceRefresh?: boolean } = {},
  ): Promise<string | null> {
    const bundle = this.getStoredBundle(server.id);
    if (!bundle) return null;

    const needsRefresh =
      Boolean(options.forceRefresh) || isOAuthTokenExpiringSoon(bundle.expiresAt, 60_000, this.now());

    if (!needsRefresh) {
      return bundle.accessToken;
    }

    if (!bundle.refreshToken || !bundle.tokenEndpoint) {
      if (options.forceRefresh || isOAuthTokenExpiringSoon(bundle.expiresAt, 0, this.now())) {
        this.runtime.set(server.id, {
          status: "expired",
          lastError: "OAuth session expired. Please sign in again.",
          lastWwwAuthenticate: this.runtime.get(server.id)?.lastWwwAuthenticate,
        });
        return null;
      }
      return bundle.accessToken;
    }

    const existingPromise = this.inflightRefresh.get(server.id);
    if (existingPromise) {
      return existingPromise;
    }

    const refreshPromise = (async (): Promise<string | null> => {
      try {
        const manualSecret = this.getClientSecret(server.id) || undefined;
        const refreshed = await refreshOAuthToken(
          {
            tokenEndpoint: bundle.tokenEndpoint,
            refreshToken: bundle.refreshToken!,
            clientId: server.oauthClientId?.trim() || bundle.clientId,
            clientSecret: manualSecret ?? bundle.dynamicClientSecret,
            scope: bundle.scope,
            resource: bundle.resource,
            includeResourceParam: bundle.includeResourceParam,
            tokenEndpointAuthMethod: bundle.tokenEndpointAuthMethod,
            now: this.now(),
          },
          this.httpRequest,
        );

        const nextBundle: StoredMcpOAuthBundle = {
          ...bundle,
          accessToken: refreshed.accessToken,
          tokenType: refreshed.tokenType || bundle.tokenType,
          expiresAt: refreshed.expiresAt,
          refreshToken: refreshed.refreshToken ?? bundle.refreshToken,
          scope: refreshed.scope ?? bundle.scope,
          tokenEndpointAuthMethod: refreshed.usedAuthMethod ?? bundle.tokenEndpointAuthMethod,
          obtainedAt: this.now(),
        };
        await this.saveStoredBundle(server.id, nextBundle);
        this.runtime.set(server.id, {
          status: "connected",
          lastError: undefined,
        });
        return nextBundle.accessToken;
      } catch (err) {
        const msg = redactSecrets(getCrossRealmErrorMessage(err));
        logger.error(err, `Failed to refresh MCP OAuth token for "${server.name}"`);
        this.runtime.set(server.id, {
          status: "expired",
          lastError: `OAuth session expired (${msg}). Please sign in again.`,
          lastWwwAuthenticate: this.runtime.get(server.id)?.lastWwwAuthenticate,
        });
        return null;
      } finally {
        this.inflightRefresh.delete(server.id);
      }
    })();

    this.inflightRefresh.set(server.id, refreshPromise);
    return refreshPromise;
  }

  public destroy(): void {
    for (const flow of this.pendingFlows.values()) {
      if (flow.timer !== null) clearTimeout(flow.timer);
      flow.resolve({ ok: false, status: "none", message: "Plugin shut down." });
    }
    this.pendingFlows.clear();
    this.inflightRefresh.clear();
    this.runtime.clear();
    this.unregisterCallbackEndpoint();
  }
}

export const mcpOAuthManager = new McpOAuthManager();
