import { describe, expect, it } from "vitest";
import {
  base64UrlEncode,
  buildAuthServerMetadataUrls,
  buildOAuthAuthorizationUrl,
  buildProtectedResourceMetadataUrls,
  computePkceS256Challenge,
  discoverMcpOAuthMetadata,
  exchangeOAuthAuthorizationCode,
  generateOAuthState,
  generatePkcePair,
  isOAuthTokenExpiringSoon,
  isSafeHttpUrl,
  parseOAuthTokenPayload,
  parseWwwAuthenticateHeader,
  refreshOAuthToken,
  registerDynamicOAuthClient,
  renderOAuthCallbackHtml,
  sha256PureJs,
  type McpOAuthHttpFetcher,
  type McpOAuthHttpRequest,
  type McpOAuthHttpResponse,
} from "../../src/core/mcpOAuth";
import { buildSecretFreeSettingsBackup } from "../../src/core/settingsBackup";
import type { ExternalMcpServerConfig } from "../../src/core/types";
import { McpOAuthManager, type McpOAuthStorageAdapter } from "../../src/host/mcpOAuthManager";

function createMemoryStorage(): McpOAuthStorageAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: (k) => data.get(k) ?? "",
    has: (k) => data.has(k) && Boolean(data.get(k)),
    set: async (k, v) => {
      const trimmed = v.trim();
      if (!trimmed) data.delete(k);
      else data.set(k, trimmed);
    },
    delete: (k) => {
      data.delete(k);
    },
  };
}

describe("MCP OAuth 2.1 Core Engine", () => {
  it("computes RFC 7636 Appendix B exact PKCE S256 challenge via WebCrypto and pure-JS SHA-256", async () => {
    // Official RFC 7636 Appendix B test vector
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    const expectedChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

    expect(await computePkceS256Challenge(verifier)).toBe(expectedChallenge);
    const pureJsDigest = sha256PureJs(new TextEncoder().encode(verifier));
    expect(base64UrlEncode(pureJsDigest)).toBe(expectedChallenge);

    const pair = await generatePkcePair();
    expect(pair.codeChallengeMethod).toBe("S256");
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pair.codeVerifier.length).toBeLessThanOrEqual(128);
    expect(pair.codeChallenge).toBe(await computePkceS256Challenge(pair.codeVerifier));
    expect(generateOAuthState().length).toBeGreaterThanOrEqual(32);
  });

  it("parses WWW-Authenticate Bearer challenges with resource_metadata and scope", () => {
    const parsed = parseWwwAuthenticateHeader(
      'Bearer realm="mcp", resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource/mcp", scope="read write", error="invalid_token"',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.scheme).toBe("Bearer");
    expect(parsed?.resourceMetadataUrl).toBe(
      "https://mcp.notion.com/.well-known/oauth-protected-resource/mcp",
    );
    expect(parsed?.scope).toBe("read write");
    expect(parsed?.error).toBe("invalid_token");

    expect(parseWwwAuthenticateHeader("")).toBeNull();
    expect(isSafeHttpUrl("https://mcp.notion.com/mcp")).toBe(true);
    expect(isSafeHttpUrl("http://127.0.0.1:23119/prism/mcp/oauth/callback")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("chrome://zotero/content")).toBe(false);
  });

  it("builds RFC 9728 protected resource and RFC 8414 / OIDC auth server well-known URLs", () => {
    const prmUrls = buildProtectedResourceMetadataUrls(
      "https://mcp.notion.com/v1/mcp",
      "https://mcp.notion.com/custom-prm.json",
    );
    expect(prmUrls).toEqual([
      "https://mcp.notion.com/custom-prm.json",
      "https://mcp.notion.com/.well-known/oauth-protected-resource/v1/mcp",
      "https://mcp.notion.com/.well-known/oauth-protected-resource",
    ]);

    const asUrls = buildAuthServerMetadataUrls("https://auth.example.com/tenant");
    expect(asUrls).toEqual([
      "https://auth.example.com/.well-known/oauth-authorization-server/tenant",
      "https://auth.example.com/.well-known/openid-configuration/tenant",
      "https://auth.example.com/tenant/.well-known/openid-configuration",
      "https://auth.example.com/.well-known/oauth-authorization-server",
      "https://auth.example.com/.well-known/openid-configuration",
    ]);
  });

  it("discovers OAuth 2.1 metadata via 401 WWW-Authenticate -> RFC 9728 -> RFC 8414", async () => {
    const calls: string[] = [];
    const mockHttp: McpOAuthHttpFetcher = async (req): Promise<McpOAuthHttpResponse> => {
      calls.push(`${req.method} ${req.url}`);
      if (req.method === "POST" && req.url === "https://mcp.notion.com/mcp") {
        return {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource", scope="workspace:read"',
          },
          text: "Unauthorized",
        };
      }
      if (req.url === "https://mcp.notion.com/.well-known/oauth-protected-resource") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            resource: "https://mcp.notion.com/mcp",
            authorization_servers: ["https://auth.notion.so"],
            scopes_supported: ["workspace:read", "workspace:write"],
          }),
        };
      }
      if (req.url === "https://auth.notion.so/.well-known/oauth-authorization-server") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            issuer: "https://auth.notion.so",
            authorization_endpoint: "https://auth.notion.so/authorize",
            token_endpoint: "https://auth.notion.so/token",
            registration_endpoint: "https://auth.notion.so/register",
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["none"],
          }),
        };
      }
      return { status: 404, headers: {}, text: "Not found" };
    };

    const meta = await discoverMcpOAuthMetadata("https://mcp.notion.com/mcp", {
      httpRequest: mockHttp,
    });
    expect(meta.authorizationEndpoint).toBe("https://auth.notion.so/authorize");
    expect(meta.tokenEndpoint).toBe("https://auth.notion.so/token");
    expect(meta.registrationEndpoint).toBe("https://auth.notion.so/register");
    expect(meta.issuer).toBe("https://auth.notion.so");
    expect(meta.resource).toBe("https://mcp.notion.com/mcp");
    expect(meta.includeResourceParam).toBe(true);
    expect(meta.defaultScope).toBe("workspace:read");
    expect(calls[0]).toBe("POST https://mcp.notion.com/mcp");
  });

  it("supports manual OAuth endpoints without well-known discovery (e.g., TickTick custom app)", async () => {
    let networkCalled = false;
    const meta = await discoverMcpOAuthMetadata("https://my-ticktick-mcp.example.com/mcp", {
      manualAuthorizationUrl: "https://ticktick.com/oauth/authorize",
      manualTokenUrl: "https://ticktick.com/oauth/token",
      customScopes: "tasks:read tasks:write",
      httpRequest: async () => {
        networkCalled = true;
        return { status: 500, headers: {}, text: "" };
      },
    });
    expect(networkCalled).toBe(false);
    expect(meta.authorizationEndpoint).toBe("https://ticktick.com/oauth/authorize");
    expect(meta.tokenEndpoint).toBe("https://ticktick.com/oauth/token");
    expect(meta.defaultScope).toBe("tasks:read tasks:write");
    expect(meta.includeResourceParam).toBe(false);
  });

  it("performs RFC 7591 Dynamic Client Registration and builds PKCE authorization URL", async () => {
    let capturedBody: Record<string, unknown> | undefined;
    const dcr = await registerDynamicOAuthClient(
      "https://auth.notion.so/register",
      {
        redirectUri: "http://127.0.0.1:23119/prism/mcp/oauth/callback",
        scope: "workspace:read",
        supportedAuthMethods: ["none"],
      },
      async (req): Promise<McpOAuthHttpResponse> => {
        capturedBody = JSON.parse(req.body ?? "{}") as Record<string, unknown>;
        return {
          status: 201,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            client_id: "dcr-client-123",
            token_endpoint_auth_method: "none",
          }),
        };
      },
    );

    expect(dcr.clientId).toBe("dcr-client-123");
    expect(dcr.tokenEndpointAuthMethod).toBe("none");
    expect((capturedBody as Record<string, unknown> | undefined)?.redirect_uris).toEqual([
      "http://127.0.0.1:23119/prism/mcp/oauth/callback",
    ]);

    const authUrl = new URL(
      buildOAuthAuthorizationUrl({
        authorizationEndpoint: "https://auth.notion.so/authorize",
        clientId: dcr.clientId,
        redirectUri: "http://127.0.0.1:23119/prism/mcp/oauth/callback",
        state: "state-xyz",
        codeChallenge: "challenge-abc",
        scope: "workspace:read",
        resource: "https://mcp.notion.com/mcp",
        includeResourceParam: true,
      }),
    );
    expect(authUrl.searchParams.get("response_type")).toBe("code");
    expect(authUrl.searchParams.get("client_id")).toBe("dcr-client-123");
    expect(authUrl.searchParams.get("code_challenge")).toBe("challenge-abc");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("state")).toBe("state-xyz");
    expect(authUrl.searchParams.get("resource")).toBe("https://mcp.notion.com/mcp");
  });

  it("exchanges authorization code and refreshes tokens while preserving fallback refresh_token", async () => {
    const requests: McpOAuthHttpRequest[] = [];
    const mockHttp: McpOAuthHttpFetcher = async (req) => {
      requests.push(req);
      const form = new URLSearchParams(req.body ?? "");
      if (form.get("grant_type") === "authorization_code") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            access_token: "acc-initial",
            refresh_token: "ref-keep-me",
            expires_in: 3600,
            token_type: "Bearer",
            scope: "tasks:read",
          }),
        };
      }
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({
          access_token: "acc-refreshed",
          expires_in: 7200,
          token_type: "Bearer",
        }),
      };
    };

    const initial = await exchangeOAuthAuthorizationCode(
      {
        tokenEndpoint: "https://ticktick.com/oauth/token",
        code: "auth-code-99",
        codeVerifier: "verifier-99",
        redirectUri: "http://127.0.0.1:23119/prism/mcp/oauth/callback",
        clientId: "tt-client",
        clientSecret: "tt-secret",
        tokenEndpointAuthMethod: "client_secret_basic",
      },
      mockHttp,
    );
    expect(initial.accessToken).toBe("acc-initial");
    expect(initial.refreshToken).toBe("ref-keep-me");
    expect(requests[0]?.headers?.Authorization?.startsWith("Basic ")).toBe(true);

    const refreshed = await refreshOAuthToken(
      {
        tokenEndpoint: "https://ticktick.com/oauth/token",
        refreshToken: "ref-keep-me",
        clientId: "tt-client",
        clientSecret: "tt-secret",
        tokenEndpointAuthMethod: "client_secret_post",
      },
      mockHttp,
    );
    expect(refreshed.accessToken).toBe("acc-refreshed");
    expect(refreshed.refreshToken).toBe("ref-keep-me");
    expect(isOAuthTokenExpiringSoon(Date.now() + 30_000, 60_000)).toBe(true);
    expect(isOAuthTokenExpiringSoon(Date.now() + 300_000, 60_000)).toBe(false);
    expect(() => parseOAuthTokenPayload('{"error":"invalid_grant"}')).toThrow("invalid_grant");

    // Verify automatic fallback from client_secret_basic -> client_secret_post when server rejects Basic auth
    let fallbackAttempts = 0;
    const fallbackTokens = await exchangeOAuthAuthorizationCode(
      {
        tokenEndpoint: "https://provider.example/oauth/token",
        code: "code-fb",
        codeVerifier: "ver-fb",
        redirectUri: "http://127.0.0.1:23119/prism/mcp/oauth/callback",
        clientId: "cid",
        clientSecret: "csec",
        tokenEndpointAuthMethod: "client_secret_basic",
      },
      async (req): Promise<McpOAuthHttpResponse> => {
        fallbackAttempts += 1;
        if (req.headers?.Authorization?.startsWith("Basic ")) {
          return {
            status: 401,
            headers: { "content-type": "application/json" },
            text: JSON.stringify({ error: "invalid_client" }),
          };
        }
        const form = new URLSearchParams(req.body ?? "");
        expect(form.get("client_id")).toBe("cid");
        expect(form.get("client_secret")).toBe("csec");
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({ access_token: "acc-post-ok", token_type: "Bearer" }),
        };
      },
    );
    expect(fallbackAttempts).toBe(2);
    expect(fallbackTokens.accessToken).toBe("acc-post-ok");
    expect(fallbackTokens.usedAuthMethod).toBe("client_secret_post");
  });

  it("escapes untrusted strings in OAuth callback HTML to prevent XSS", () => {
    const html = renderOAuthCallbackHtml({
      ok: false,
      serverName: '<script>alert("xss")</script>',
      title: "Auth <failed>",
      detail: 'Server returned "error" & <img onerror=alert(1)>',
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img onerror=alert(1)&gt;");
  });
});

describe("McpOAuthManager Host Flow & Secret-Free Backup", () => {
  it("runs complete browser sign-in, rejects replayed/invalid states, and silently refreshes expiring tokens", async () => {
    const storage = createMemoryStorage();
    let currentTime = 1_700_000_000_000;
    const openedUrls: string[] = [];
    let refreshCount = 0;

    const mockHttp: McpOAuthHttpFetcher = async (req): Promise<McpOAuthHttpResponse> => {
      if (req.url === "https://mcp.notion.com/mcp") {
        return {
          status: 401,
          headers: {
            "www-authenticate":
              'Bearer resource_metadata="https://mcp.notion.com/.well-known/oauth-protected-resource"',
          },
          text: "",
        };
      }
      if (req.url === "https://mcp.notion.com/.well-known/oauth-protected-resource") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            resource: "https://mcp.notion.com/mcp",
            authorization_servers: ["https://auth.notion.so"],
          }),
        };
      }
      if (req.url === "https://auth.notion.so/.well-known/oauth-authorization-server") {
        return {
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            issuer: "https://auth.notion.so",
            authorization_endpoint: "https://auth.notion.so/authorize",
            token_endpoint: "https://auth.notion.so/token",
            registration_endpoint: "https://auth.notion.so/register",
          }),
        };
      }
      if (req.url === "https://auth.notion.so/register") {
        return {
          status: 201,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({ client_id: "notion-prism-client" }),
        };
      }
      if (req.url === "https://auth.notion.so/token") {
        const form = new URLSearchParams(req.body ?? "");
        if (form.get("grant_type") === "authorization_code") {
          expect(form.get("code")).toBe("valid-code-42");
          expect(form.get("code_verifier")).toBeTruthy();
          return {
            status: 200,
            headers: { "content-type": "application/json" },
            text: JSON.stringify({
              access_token: "notion-access-1",
              refresh_token: "notion-refresh-1",
              expires_in: 120,
              token_type: "Bearer",
            }),
          };
        }
        if (form.get("grant_type") === "refresh_token") {
          refreshCount += 1;
          return {
            status: 200,
            headers: { "content-type": "application/json" },
            text: JSON.stringify({
              access_token: "notion-access-2",
              refresh_token: "notion-refresh-2",
              expires_in: 3600,
              token_type: "Bearer",
            }),
          };
        }
      }
      return { status: 404, headers: {}, text: "Not Found" };
    };

    const manager = new McpOAuthManager({
      storage,
      httpRequest: mockHttp,
      openUrl: (u) => openedUrls.push(u),
      getServerPort: () => 23119,
      isLoopbackServerEnabled: () => true,
      now: () => currentTime,
    });

    const server: ExternalMcpServerConfig = {
      id: "mcp-notion",
      name: "Notion",
      transport: "http",
      enabled: true,
      safetyPolicy: "ask",
      url: "https://mcp.notion.com/mcp",
      authMode: "oauth",
    };

    const flow = await manager.startBrowserSignIn(server);
    expect(openedUrls).toHaveLength(1);
    expect(openedUrls[0]).toContain("https://auth.notion.so/authorize");
    expect(manager.getServerOAuthSummary("mcp-notion").oauthStatus).toBe("pending");

    // Reject forged/unknown CSRF state without mutating pending flow
    const [forgedStatus] = await manager.handleCallbackRequest({
      headers: { host: "127.0.0.1:23119" },
      searchParams: new URLSearchParams({ code: "evil", state: "forged-state" }),
    });
    expect(forgedStatus).toBe(400);
    expect(manager.hasPendingFlow("mcp-notion")).toBe(true);

    // Reject non-loopback Host header
    const [badHostStatus] = await manager.handleCallbackRequest({
      headers: { host: "evil.example.com" },
      searchParams: new URLSearchParams({ code: "valid-code-42", state: flow.state }),
    });
    expect(badHostStatus).toBe(403);

    // Complete legitimate loopback callback
    const [okStatus, okHeaders, okHtml] = await manager.handleCallbackRequest({
      headers: { host: "127.0.0.1:23119" },
      searchParams: new URLSearchParams({ code: "valid-code-42", state: flow.state }),
    });
    expect(okStatus).toBe(200);
    expect(okHeaders["Content-Type"]).toContain("text/html");
    expect(okHtml).toContain("Connected to Zotero Prism");

    const completion = await flow.completion;
    expect(completion.ok).toBe(true);
    expect(manager.getServerOAuthSummary("mcp-notion").oauthStatus).toBe("connected");
    expect(await manager.resolveAccessToken(server)).toBe("notion-access-1");

    // Verify cross-compartment Gecko searchParams (duck-typed `.get()`, NOT `instanceof URLSearchParams`)
    const flow2 = await manager.startBrowserSignIn(server);
    const foreignSearchParams = {
      get: (key: string) =>
        key === "code" ? "valid-code-42" : key === "state" ? flow2.state : null,
    };
    expect(foreignSearchParams instanceof URLSearchParams).toBe(false);
    const [crossRealmStatus] = await manager.handleCallbackRequest({
      headers: { host: "127.0.0.1:23124" },
      searchParams: foreignSearchParams,
    });
    expect(crossRealmStatus).toBe(200);
    expect((await flow2.completion).ok).toBe(true);

    // Replaying the same state must fail with 400
    const [replayStatus] = await manager.handleCallbackRequest({
      headers: { host: "127.0.0.1:23119" },
      searchParams: new URLSearchParams({ code: "valid-code-42", state: flow.state }),
    });
    expect(replayStatus).toBe(400);

    // Advance clock near expiry (within 60s skew) -> concurrent calls share 1 refresh request
    currentTime += 90_000;
    const [tokA, tokB] = await Promise.all([
      manager.resolveAccessToken(server),
      manager.resolveAccessToken(server),
    ]);
    expect(tokA).toBe("notion-access-2");
    expect(tokB).toBe("notion-access-2");
    expect(refreshCount).toBe(1);

    // Sign out removes tokens while keeping pre-registered client secret until server delete
    await manager.setClientSecret("mcp-notion", "manual-secret-123");
    manager.signOut("mcp-notion");
    expect(manager.hasStoredTokens("mcp-notion")).toBe(false);
    expect(manager.hasClientSecret("mcp-notion")).toBe(true);

    manager.deleteServerCredentials("mcp-notion");
    expect(manager.hasClientSecret("mcp-notion")).toBe(false);
    manager.destroy();
  });

  it("preserves non-secret OAuth fields in portable backups while excluding all secrets/tokens", () => {
    const backup = buildSecretFreeSettingsBackup({
      version: "1.6.0",
      providers: [],
      activeProviderId: null,
      taskRouting: {},
      effortByProvider: {},
      preferences: {
        storageMode: "attachment",
        fontSize: 13.5,
        uiFontSize: 13,
        toggleShortcut: "Ctrl+Shift+P",
        maxToolSteps: 12,
        showCostEstimates: true,
        autoCompactEnabled: true,
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        uiLocale: "auto",
      },
      researchPersona: {
        enabled: true,
        globalInstructions: "",
        collectionInstructions: {},
        responseLanguage: "auto",
        translationLanguage: "auto",
      },
      starterPrompts: [],
      inboundMcpMode: "disabled",
      externalMcpServers: [
        {
          id: "mcp-ticktick",
          name: "TickTick MCP",
          transport: "http",
          enabled: true,
          safetyPolicy: "ask",
          url: "https://mcp.ticktick.example/mcp?api_key=sk-leakme123456",
          authMode: "oauth",
          oauthClientId: "ticktick-public-id",
          oauthScopes: "tasks:read tasks:write",
          oauthAuthorizationUrl: "https://ticktick.com/oauth/authorize",
          oauthTokenUrl: "https://ticktick.com/oauth/token?token=secret123",
          // Simulate accidental secret properties attached at runtime
          ...({
            oauthClientSecret: "super-secret-value",
            accessToken: "bearer-secret-token",
          } as Record<string, unknown>),
        },
      ],
      allSkills: [],
    });

    const exportedServer = backup.ecosystem.externalMcpServers[0]!;
    expect(backup.secretFreeGuarantee).toBe(true);
    expect(exportedServer.authMode).toBe("oauth");
    expect(exportedServer.oauthClientId).toBe("ticktick-public-id");
    expect(exportedServer.oauthScopes).toBe("tasks:read tasks:write");
    expect(exportedServer.oauthAuthorizationUrl).toBe("https://ticktick.com/oauth/authorize");
    expect(exportedServer.url).not.toContain("sk-leakme123456");
    expect(exportedServer.oauthTokenUrl).not.toContain("secret123");
    const serialized = JSON.stringify(backup);
    expect(serialized).not.toContain("super-secret-value");
    expect(serialized).not.toContain("bearer-secret-token");
  });
});
