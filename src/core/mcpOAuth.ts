/**
 * Pure-TypeScript MCP OAuth 2.1 + PKCE (S256) Authorization Engine.
 *
 * Implements the official MCP Authorization specification:
 * - RFC 9728 OAuth 2.0 Protected Resource Metadata discovery (`WWW-Authenticate` + `.well-known`)
 * - RFC 8414 OAuth 2.0 Authorization Server Metadata (+ OpenID Connect discovery fallback)
 * - RFC 7591 OAuth 2.0 Dynamic Client Registration (zero-config for Notion, Linear, Figma, etc.)
 * - RFC 7636 PKCE (`S256`) + cryptographic CSRF `state`
 * - RFC 8707 Resource Indicators (`resource` parameter)
 * - Optional pre-registered `client_id` / `client_secret` & manual endpoint overrides for non-DCR OAuth servers
 *
 * Zero Zotero, DOM, or Node built-in dependencies — 100% unit-testable in Vitest.
 */

export const MCP_OAUTH_CALLBACK_PATH = "/prism/mcp/oauth/callback";
export const MCP_OAUTH_DEFAULT_CLIENT_NAME = "Zotero Prism";
export const MCP_OAUTH_DEFAULT_CLIENT_URI = "https://github.com/slemings/zotero-prism";
export const MCP_OAUTH_EXPIRY_SKEW_MS = 60_000;

export interface McpOAuthHttpRequest {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface McpOAuthHttpResponse {
  status: number;
  /** Response headers with lowercase keys */
  headers: Record<string, string>;
  text: string;
}

export type McpOAuthHttpFetcher = (req: McpOAuthHttpRequest) => Promise<McpOAuthHttpResponse>;

export interface WwwAuthenticateChallenge {
  scheme: string;
  resourceMetadataUrl?: string;
  scope?: string;
  error?: string;
  errorDescription?: string;
  params: Record<string, string>;
}

export interface ProtectedResourceMetadata {
  resource?: string;
  authorization_servers?: string[];
  scopes_supported?: string[];
  bearer_methods_supported?: string[];
}

export interface AuthServerMetadata {
  issuer?: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint?: string;
  revocation_endpoint?: string;
  scopes_supported?: string[];
  response_types_supported?: string[];
  grant_types_supported?: string[];
  code_challenge_methods_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
}

export interface DiscoveredMcpOAuthMetadata {
  mcpUrl: string;
  resource?: string;
  includeResourceParam: boolean;
  issuer?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  revocationEndpoint?: string;
  defaultScope?: string;
  tokenEndpointAuthMethods?: string[];
  supportsS256: boolean;
}

export interface DiscoverMcpOAuthOptions {
  /** Pre-captured `WWW-Authenticate` header from a 401 response (skips initial probe when present) */
  wwwAuthenticateHeader?: string;
  /** Optional user-supplied scopes override */
  customScopes?: string;
  /** Optional manual authorization endpoint override (e.g. non-well-known OAuth2 services) */
  manualAuthorizationUrl?: string;
  /** Optional manual token endpoint override */
  manualTokenUrl?: string;
  /** Optional custom HTTP headers configured on the MCP server */
  customHeaders?: Record<string, string>;
  /** Injectable HTTP transport (defaults to `fetch`) */
  httpRequest?: McpOAuthHttpFetcher;
}

export interface DynamicClientRegistrationResult {
  clientId: string;
  clientSecret?: string;
  clientSecretExpiresAt?: number;
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
}

export interface OAuthTokenResponse {
  accessToken: string;
  tokenType: string;
  expiresAt?: number;
  refreshToken?: string;
  scope?: string;
  /** The client authentication method that succeeded at the token endpoint */
  usedAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
}

export interface StoredMcpOAuthBundle {
  accessToken: string;
  tokenType: string;
  expiresAt?: number;
  refreshToken?: string;
  scope?: string;
  clientId: string;
  /** Dynamically registered client_secret (if the server issued one during RFC 7591 registration) */
  dynamicClientSecret?: string;
  tokenEndpoint: string;
  authorizationEndpoint: string;
  issuer?: string;
  resource?: string;
  includeResourceParam?: boolean;
  tokenEndpointAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
  obtainedAt: number;
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
}

// ---------------------------------------------------------------------------
// Base64URL, Randomness & SHA-256 (WebCrypto + Pure-JS fallback)
// ---------------------------------------------------------------------------

export function base64UrlEncode(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      alphabet[(n >>> 18) & 63]! +
      alphabet[(n >>> 12) & 63]! +
      alphabet[(n >>> 6) & 63]! +
      alphabet[n & 63]!;
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i]! << 16;
    out += alphabet[(n >>> 18) & 63]! + alphabet[(n >>> 12) & 63]!;
  } else if (rem === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out +=
      alphabet[(n >>> 18) & 63]! + alphabet[(n >>> 12) & 63]! + alphabet[(n >>> 6) & 63]!;
  }
  return out;
}

function base64StandardEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out +=
      alphabet[(n >>> 18) & 63]! +
      alphabet[(n >>> 12) & 63]! +
      alphabet[(n >>> 6) & 63]! +
      alphabet[n & 63]!;
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i]! << 16;
    out += alphabet[(n >>> 18) & 63]! + alphabet[(n >>> 12) & 63]! + "==";
  } else if (rem === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    out +=
      alphabet[(n >>> 18) & 63]! + alphabet[(n >>> 12) & 63]! + alphabet[(n >>> 6) & 63]! + "=";
  }
  return out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Pure-JS FIPS 180-4 SHA-256 fallback used only if `crypto.subtle` is unavailable in a sandbox.
 */
export function sha256PureJs(bytes: Uint8Array): Uint8Array {
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hiBits, false);
  view.setUint32(paddedLen - 4, loBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const w2 = w[i - 2]!;
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export async function sha256Bytes(input: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(input);
  try {
    if (typeof globalThis.crypto?.subtle?.digest === "function") {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
      return new Uint8Array(digest);
    }
  } catch {
    // Fallback to pure-JS SHA-256 below
  }
  return sha256PureJs(bytes);
}

export function randomUrlSafeToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return base64UrlEncode(bytes);
}

export async function computePkceS256Challenge(codeVerifier: string): Promise<string> {
  const digest = await sha256Bytes(codeVerifier);
  return base64UrlEncode(digest);
}

export async function generatePkcePair(): Promise<PkcePair> {
  // 48 random bytes -> 64 Base64URL chars (RFC 7636 requires 43..128 chars)
  const codeVerifier = randomUrlSafeToken(48);
  const codeChallenge = await computePkceS256Challenge(codeVerifier);
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
  };
}

export function generateOAuthState(): string {
  return randomUrlSafeToken(32);
}

// ---------------------------------------------------------------------------
// URL & Header Helpers
// ---------------------------------------------------------------------------

export function isSafeHttpUrl(raw: string | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function canonicalizeMcpResourceUrl(mcpUrl: string): string {
  const parsed = new URL(mcpUrl.trim());
  parsed.hash = "";
  return parsed.toString();
}

/**
 * Parses an HTTP `WWW-Authenticate` header (e.g. `Bearer resource_metadata="...", scope="..."`).
 * Prefers a `Bearer` challenge when multiple schemes are present.
 */
export function parseWwwAuthenticateHeader(header: string | null | undefined): WwwAuthenticateChallenge | null {
  const raw = typeof header === "string" ? header.trim() : "";
  if (!raw) return null;

  // Match scheme tokens like `Bearer ` (case-insensitive)
  const bearerIdx = raw.search(/\bBearer\b/i);
  const slice = bearerIdx >= 0 ? raw.slice(bearerIdx) : raw;
  const schemeMatch = /^([A-Za-z0-9!#$%&'*+\-.^_`|~]+)(?:\s+(.*))?$/.exec(slice);
  if (!schemeMatch) return null;

  const scheme = schemeMatch[1]!;
  const rest = schemeMatch[2] ?? "";
  const params: Record<string, string> = {};

  const paramRegex = /([A-Za-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^,\s]+))/g;
  let match: RegExpExecArray | null;
  while ((match = paramRegex.exec(rest)) !== null) {
    const key = match[1]!.toLowerCase();
    const val =
      match[2] !== undefined ? match[2].replace(/\\(.)/g, "$1") : (match[3] ?? "").trim();
    if (!(key in params)) {
      params[key] = val;
    }
  }

  return {
    scheme,
    resourceMetadataUrl: params.resource_metadata,
    scope: params.scope,
    error: params.error,
    errorDescription: params.error_description,
    params,
  };
}

/**
 * Builds candidate RFC 9728 Protected Resource Metadata URLs in priority order.
 */
export function buildProtectedResourceMetadataUrls(
  mcpUrl: string,
  resourceMetadataUrl?: string,
): string[] {
  const urls: string[] = [];
  const pushUnique = (u: string | undefined) => {
    if (!u || !isSafeHttpUrl(u)) return;
    if (!urls.includes(u)) urls.push(u);
  };

  if (resourceMetadataUrl && isSafeHttpUrl(resourceMetadataUrl)) {
    pushUnique(resourceMetadataUrl.trim());
  }

  if (isSafeHttpUrl(mcpUrl)) {
    const parsed = new URL(mcpUrl.trim());
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    if (cleanPath && cleanPath !== "/") {
      pushUnique(`${parsed.origin}/.well-known/oauth-protected-resource${cleanPath}`);
    }
    pushUnique(`${parsed.origin}/.well-known/oauth-protected-resource`);
  }

  return urls;
}

/**
 * Builds candidate RFC 8414 OAuth Authorization Server Metadata (+ OIDC fallback) URLs in priority order.
 */
export function buildAuthServerMetadataUrls(issuerOrBaseUrl: string): string[] {
  if (!isSafeHttpUrl(issuerOrBaseUrl)) return [];
  const parsed = new URL(issuerOrBaseUrl.trim());
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const urls: string[] = [];
  const pushUnique = (u: string) => {
    if (!urls.includes(u)) urls.push(u);
  };

  if (cleanPath && cleanPath !== "/") {
    pushUnique(`${parsed.origin}/.well-known/oauth-authorization-server${cleanPath}`);
    pushUnique(`${parsed.origin}/.well-known/openid-configuration${cleanPath}`);
    pushUnique(`${parsed.origin}${cleanPath}/.well-known/openid-configuration`);
  }
  pushUnique(`${parsed.origin}/.well-known/oauth-authorization-server`);
  pushUnique(`${parsed.origin}/.well-known/openid-configuration`);

  return urls;
}

// ---------------------------------------------------------------------------
// Default Fetch Adapter
// ---------------------------------------------------------------------------

export async function defaultMcpOAuthHttpFetcher(
  req: McpOAuthHttpRequest,
): Promise<McpOAuthHttpResponse> {
  const timeoutMs = req.timeoutMs ?? 15_000;
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (ctrl && timeoutMs > 0) {
    timer = setTimeout(() => {
      try {
        ctrl.abort();
      } catch {
        // Ignore abort errors
      }
    }, timeoutMs);
  }
  try {
    const resp = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: ctrl?.signal,
    });
    const headers: Record<string, string> = {};
    resp.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const text = await resp.text();
    return { status: resp.status, headers, text };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function tryParseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Non-JSON response
  }
  return null;
}

// ---------------------------------------------------------------------------
// Discovery (RFC 9728 + RFC 8414 + OIDC)
// ---------------------------------------------------------------------------

async function fetchJsonMetadata(
  urls: string[],
  httpRequest: McpOAuthHttpFetcher,
): Promise<Record<string, unknown> | null> {
  for (const url of urls) {
    try {
      const resp = await httpRequest({
        method: "GET",
        url,
        headers: {
          Accept: "application/json",
        },
        timeoutMs: 12_000,
      });
      if (resp.status >= 200 && resp.status < 300) {
        const obj = tryParseJsonObject(resp.text);
        if (obj) return obj;
      }
    } catch {
      // Try next well-known candidate URL
    }
  }
  return null;
}

/**
 * Discovers OAuth 2.1 endpoints for an external HTTP MCP server.
 * Supports manual endpoint overrides (for OAuth2 servers without `.well-known` metadata),
 * `WWW-Authenticate` probing, RFC 9728 Protected Resource Metadata, and RFC 8414 / OIDC discovery.
 */
export async function discoverMcpOAuthMetadata(
  mcpUrl: string,
  options: DiscoverMcpOAuthOptions = {},
): Promise<DiscoveredMcpOAuthMetadata> {
  const cleanMcpUrl = mcpUrl.trim();
  if (!isSafeHttpUrl(cleanMcpUrl)) {
    throw new Error("Invalid MCP server URL (expected http:// or https://).");
  }

  const httpRequest = options.httpRequest ?? defaultMcpOAuthHttpFetcher;
  const manualAuth = options.manualAuthorizationUrl?.trim();
  const manualToken = options.manualTokenUrl?.trim();

  if (manualAuth || manualToken) {
    if (!isSafeHttpUrl(manualAuth) || !isSafeHttpUrl(manualToken)) {
      throw new Error(
        "Both Authorization URL and Token URL must be valid http:// or https:// URLs when using manual OAuth endpoints.",
      );
    }
    return {
      mcpUrl: cleanMcpUrl,
      resource: undefined,
      includeResourceParam: false,
      authorizationEndpoint: manualAuth!,
      tokenEndpoint: manualToken!,
      defaultScope: options.customScopes?.trim() || undefined,
      supportsS256: true,
    };
  }

  let challenge = parseWwwAuthenticateHeader(options.wwwAuthenticateHeader);

  // Step 1: If no `WWW-Authenticate` header was passed, probe the MCP URL to trigger a 401 challenge
  if (!challenge) {
    try {
      const probeHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(options.customHeaders ?? {}),
      };
      const probeResp = await httpRequest({
        method: "POST",
        url: cleanMcpUrl,
        headers: probeHeaders,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "zotero-prism", version: "1.0.0" },
          },
        }),
        timeoutMs: 10_000,
      });
      if (probeResp.headers["www-authenticate"]) {
        challenge = parseWwwAuthenticateHeader(probeResp.headers["www-authenticate"]);
      }
    } catch {
      // Non-fatal; proceed directly to well-known metadata discovery
    }
  }

  // Step 2: RFC 9728 Protected Resource Metadata
  const prmUrls = buildProtectedResourceMetadataUrls(cleanMcpUrl, challenge?.resourceMetadataUrl);
  const rawPrm = await fetchJsonMetadata(prmUrls, httpRequest);
  const prm: ProtectedResourceMetadata | null = rawPrm
    ? {
        resource: typeof rawPrm.resource === "string" ? rawPrm.resource.trim() : undefined,
        authorization_servers: Array.isArray(rawPrm.authorization_servers)
          ? rawPrm.authorization_servers.filter((s): s is string => typeof s === "string" && isSafeHttpUrl(s))
          : undefined,
        scopes_supported: Array.isArray(rawPrm.scopes_supported)
          ? rawPrm.scopes_supported.filter((s): s is string => typeof s === "string" && Boolean(s.trim()))
          : undefined,
      }
    : null;

  // Step 3: RFC 8414 Authorization Server Metadata (+ OIDC fallback)
  const authServerOrigins: string[] = [];
  if (prm?.authorization_servers && prm.authorization_servers.length > 0) {
    authServerOrigins.push(...prm.authorization_servers);
  }
  const mcpOrigin = new URL(cleanMcpUrl).origin;
  if (!authServerOrigins.includes(mcpOrigin)) {
    authServerOrigins.push(mcpOrigin);
  }

  let rawAsMeta: Record<string, unknown> | null = null;
  for (const issuerBase of authServerOrigins) {
    const asUrls = buildAuthServerMetadataUrls(issuerBase);
    rawAsMeta = await fetchJsonMetadata(asUrls, httpRequest);
    if (
      rawAsMeta &&
      typeof rawAsMeta.authorization_endpoint === "string" &&
      typeof rawAsMeta.token_endpoint === "string"
    ) {
      break;
    }
    rawAsMeta = null;
  }

  if (!rawAsMeta) {
    throw new Error(
      `Could not discover OAuth metadata for ${cleanMcpUrl}. If this service uses a standard OAuth app without .well-known discovery, expand "Advanced OAuth Options" and enter its Authorization URL, Token URL, and Client ID.`,
    );
  }

  const authorizationEndpoint = String(rawAsMeta.authorization_endpoint ?? "").trim();
  const tokenEndpoint = String(rawAsMeta.token_endpoint ?? "").trim();
  if (!isSafeHttpUrl(authorizationEndpoint) || !isSafeHttpUrl(tokenEndpoint)) {
    throw new Error("OAuth discovery returned invalid authorization or token endpoint URLs.");
  }

  const registrationEndpoint =
    typeof rawAsMeta.registration_endpoint === "string" && isSafeHttpUrl(rawAsMeta.registration_endpoint)
      ? rawAsMeta.registration_endpoint.trim()
      : undefined;
  const revocationEndpoint =
    typeof rawAsMeta.revocation_endpoint === "string" && isSafeHttpUrl(rawAsMeta.revocation_endpoint)
      ? rawAsMeta.revocation_endpoint.trim()
      : undefined;
  const issuer = typeof rawAsMeta.issuer === "string" ? rawAsMeta.issuer.trim() : undefined;
  const tokenEndpointAuthMethods = Array.isArray(rawAsMeta.token_endpoint_auth_methods_supported)
    ? rawAsMeta.token_endpoint_auth_methods_supported.filter((s): s is string => typeof s === "string")
    : undefined;
  const codeChallengeMethods = Array.isArray(rawAsMeta.code_challenge_methods_supported)
    ? rawAsMeta.code_challenge_methods_supported.filter((s): s is string => typeof s === "string")
    : undefined;
  const supportsS256 =
    !codeChallengeMethods ||
    codeChallengeMethods.length === 0 ||
    codeChallengeMethods.includes("S256");

  const defaultScope =
    options.customScopes?.trim() ||
    challenge?.scope?.trim() ||
    (prm?.scopes_supported && prm.scopes_supported.length > 0
      ? prm.scopes_supported.join(" ")
      : undefined);

  const resource =
    prm?.resource && isSafeHttpUrl(prm.resource)
      ? prm.resource
      : canonicalizeMcpResourceUrl(cleanMcpUrl);

  return {
    mcpUrl: cleanMcpUrl,
    resource,
    includeResourceParam: Boolean(prm?.resource || challenge?.resourceMetadataUrl),
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint,
    revocationEndpoint,
    defaultScope,
    tokenEndpointAuthMethods,
    supportsS256,
  };
}

// ---------------------------------------------------------------------------
// RFC 7591 Dynamic Client Registration
// ---------------------------------------------------------------------------

export async function registerDynamicOAuthClient(
  registrationEndpoint: string,
  opts: {
    redirectUri: string;
    clientName?: string;
    clientUri?: string;
    scope?: string;
    supportedAuthMethods?: string[];
  },
  httpRequest: McpOAuthHttpFetcher = defaultMcpOAuthHttpFetcher,
): Promise<DynamicClientRegistrationResult> {
  if (!isSafeHttpUrl(registrationEndpoint)) {
    throw new Error("Invalid OAuth dynamic registration endpoint URL.");
  }

  let preferredAuthMethod: "none" | "client_secret_post" | "client_secret_basic" = "none";
  if (opts.supportedAuthMethods && opts.supportedAuthMethods.length > 0) {
    if (opts.supportedAuthMethods.includes("none")) {
      preferredAuthMethod = "none";
    } else if (opts.supportedAuthMethods.includes("client_secret_post")) {
      preferredAuthMethod = "client_secret_post";
    } else if (opts.supportedAuthMethods.includes("client_secret_basic")) {
      preferredAuthMethod = "client_secret_basic";
    }
  }

  const bodyPayload: Record<string, unknown> = {
    client_name: opts.clientName || MCP_OAUTH_DEFAULT_CLIENT_NAME,
    client_uri: opts.clientUri || MCP_OAUTH_DEFAULT_CLIENT_URI,
    redirect_uris: [opts.redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: preferredAuthMethod,
  };
  if (opts.scope && opts.scope.trim()) {
    bodyPayload.scope = opts.scope.trim();
  }

  const resp = await httpRequest({
    method: "POST",
    url: registrationEndpoint,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(bodyPayload),
    timeoutMs: 15_000,
  });

  const parsed = tryParseJsonObject(resp.text);
  if (resp.status < 200 || resp.status >= 300 || !parsed || typeof parsed.client_id !== "string") {
    const errDesc =
      (parsed && typeof parsed.error_description === "string" && parsed.error_description) ||
      (parsed && typeof parsed.error === "string" && parsed.error) ||
      resp.text.slice(0, 200);
    throw new Error(`OAuth dynamic client registration failed (HTTP ${resp.status}): ${errDesc}`);
  }

  const clientSecret =
    typeof parsed.client_secret === "string" && parsed.client_secret.trim()
      ? parsed.client_secret.trim()
      : undefined;
  const returnedMethod = parsed.token_endpoint_auth_method;
  const tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic" =
    returnedMethod === "client_secret_basic" || returnedMethod === "client_secret_post" || returnedMethod === "none"
      ? returnedMethod
      : clientSecret
        ? "client_secret_post"
        : preferredAuthMethod;

  return {
    clientId: parsed.client_id.trim(),
    clientSecret,
    clientSecretExpiresAt:
      typeof parsed.client_secret_expires_at === "number" && parsed.client_secret_expires_at > 0
        ? parsed.client_secret_expires_at * 1000
        : undefined,
    tokenEndpointAuthMethod,
  };
}

// ---------------------------------------------------------------------------
// Authorization URL Builder
// ---------------------------------------------------------------------------

export function buildOAuthAuthorizationUrl(params: {
  authorizationEndpoint: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod?: "S256";
  scope?: string;
  resource?: string;
  includeResourceParam?: boolean;
}): string {
  if (!isSafeHttpUrl(params.authorizationEndpoint)) {
    throw new Error("Invalid OAuth authorization endpoint URL.");
  }
  const url = new URL(params.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", params.codeChallengeMethod ?? "S256");

  if (params.scope && params.scope.trim()) {
    url.searchParams.set("scope", params.scope.trim());
  }
  if (params.includeResourceParam && params.resource && isSafeHttpUrl(params.resource)) {
    url.searchParams.set("resource", params.resource);
  }

  return url.toString();
}

// ---------------------------------------------------------------------------
// Token Exchange & Refresh
// ---------------------------------------------------------------------------

export function parseOAuthTokenPayload(
  rawText: string,
  fallbackRefreshToken?: string,
  now = Date.now(),
): OAuthTokenResponse {
  const parsed = tryParseJsonObject(rawText);
  if (!parsed) {
    throw new Error("OAuth token endpoint returned a non-JSON response.");
  }
  if (typeof parsed.error === "string" && parsed.error.trim()) {
    const desc =
      typeof parsed.error_description === "string" && parsed.error_description.trim()
        ? `${parsed.error}: ${parsed.error_description}`
        : parsed.error;
    throw new Error(`OAuth token error: ${desc}`);
  }
  const accessToken =
    typeof parsed.access_token === "string" ? parsed.access_token.trim() : "";
  if (!accessToken) {
    throw new Error("OAuth token response is missing access_token.");
  }

  const tokenType =
    typeof parsed.token_type === "string" && parsed.token_type.trim()
      ? parsed.token_type.trim()
      : "Bearer";
  const rawExpires = Number(parsed.expires_in);
  const expiresAt =
    Number.isFinite(rawExpires) && rawExpires > 0 ? now + Math.round(rawExpires * 1000) : undefined;
  const refreshToken =
    typeof parsed.refresh_token === "string" && parsed.refresh_token.trim()
      ? parsed.refresh_token.trim()
      : fallbackRefreshToken;
  const scope =
    typeof parsed.scope === "string" && parsed.scope.trim() ? parsed.scope.trim() : undefined;

  return {
    accessToken,
    tokenType,
    expiresAt,
    refreshToken,
    scope,
  };
}

function buildTokenRequestHeadersAndForm(params: {
  baseParams: Record<string, string>;
  clientId: string;
  clientSecret?: string;
  tokenEndpointAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
}): {
  headers: Record<string, string>;
  body: string;
  authMethod: "none" | "client_secret_post" | "client_secret_basic";
} {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params.baseParams)) {
    if (v) form.set(k, v);
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };
  const authMethod: "none" | "client_secret_post" | "client_secret_basic" = params.clientSecret
    ? params.tokenEndpointAuthMethod === "client_secret_post"
      ? "client_secret_post"
      : "client_secret_basic"
    : "none";

  if (authMethod === "client_secret_basic" && params.clientSecret) {
    const basicCreds = `${params.clientId}:${params.clientSecret}`;
    headers.Authorization = `Basic ${base64StandardEncode(basicCreds)}`;
  } else {
    form.set("client_id", params.clientId);
    if (params.clientSecret) {
      form.set("client_secret", params.clientSecret);
    }
  }

  return { headers, body: form.toString(), authMethod };
}

async function postTokenWithAuthFallback(
  params: {
    tokenEndpoint: string;
    baseParams: Record<string, string>;
    clientId: string;
    clientSecret?: string;
    tokenEndpointAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
    fallbackRefreshToken?: string;
    now?: number;
    errorLabel: string;
  },
  httpRequest: McpOAuthHttpFetcher,
): Promise<OAuthTokenResponse> {
  if (!isSafeHttpUrl(params.tokenEndpoint)) {
    throw new Error("Invalid OAuth token endpoint URL.");
  }

  const firstAttempt = buildTokenRequestHeadersAndForm({
    baseParams: params.baseParams,
    clientId: params.clientId,
    clientSecret: params.clientSecret,
    tokenEndpointAuthMethod: params.tokenEndpointAuthMethod,
  });

  const attemptMethods: Array<"none" | "client_secret_post" | "client_secret_basic"> = [
    firstAttempt.authMethod,
  ];
  if (params.clientSecret) {
    const alternate =
      firstAttempt.authMethod === "client_secret_basic"
        ? "client_secret_post"
        : "client_secret_basic";
    attemptMethods.push(alternate);
  }

  let lastStatus = 0;
  let lastText = "";

  for (let i = 0; i < attemptMethods.length; i += 1) {
    const method = attemptMethods[i]!;
    const reqPayload =
      i === 0
        ? firstAttempt
        : buildTokenRequestHeadersAndForm({
            baseParams: params.baseParams,
            clientId: params.clientId,
            clientSecret: params.clientSecret,
            tokenEndpointAuthMethod: method,
          });

    const resp = await httpRequest({
      method: "POST",
      url: params.tokenEndpoint,
      headers: reqPayload.headers,
      body: reqPayload.body,
      timeoutMs: 15_000,
    });

    if (resp.status >= 200 && resp.status < 300) {
      const parsed = parseOAuthTokenPayload(resp.text, params.fallbackRefreshToken, params.now);
      return { ...parsed, usedAuthMethod: reqPayload.authMethod };
    }

    lastStatus = resp.status;
    lastText = resp.text;
    // Only fall back to alternate Basic/Post client auth if the server rejected client authentication (400/401)
    if (resp.status !== 400 && resp.status !== 401) {
      break;
    }
  }

  const parsedErr = tryParseJsonObject(lastText);
  const errMsg =
    (parsedErr && typeof parsedErr.error_description === "string" && parsedErr.error_description) ||
    (parsedErr && typeof parsedErr.error === "string" && parsedErr.error) ||
    lastText.slice(0, 220);
  throw new Error(`${params.errorLabel} (HTTP ${lastStatus}): ${errMsg}`);
}

export async function exchangeOAuthAuthorizationCode(
  params: {
    tokenEndpoint: string;
    code: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    clientSecret?: string;
    scope?: string;
    resource?: string;
    includeResourceParam?: boolean;
    tokenEndpointAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
    now?: number;
  },
  httpRequest: McpOAuthHttpFetcher = defaultMcpOAuthHttpFetcher,
): Promise<OAuthTokenResponse> {
  const baseParams: Record<string, string> = {
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
  };
  if (params.scope && params.scope.trim()) {
    baseParams.scope = params.scope.trim();
  }
  if (params.includeResourceParam && params.resource && isSafeHttpUrl(params.resource)) {
    baseParams.resource = params.resource;
  }

  return postTokenWithAuthFallback(
    {
      tokenEndpoint: params.tokenEndpoint,
      baseParams,
      clientId: params.clientId,
      clientSecret: params.clientSecret,
      tokenEndpointAuthMethod: params.tokenEndpointAuthMethod,
      now: params.now,
      errorLabel: "OAuth token exchange failed",
    },
    httpRequest,
  );
}

export async function refreshOAuthToken(
  params: {
    tokenEndpoint: string;
    refreshToken: string;
    clientId: string;
    clientSecret?: string;
    scope?: string;
    resource?: string;
    includeResourceParam?: boolean;
    tokenEndpointAuthMethod?: "none" | "client_secret_post" | "client_secret_basic";
    now?: number;
  },
  httpRequest: McpOAuthHttpFetcher = defaultMcpOAuthHttpFetcher,
): Promise<OAuthTokenResponse> {
  const baseParams: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: params.refreshToken,
  };
  if (params.scope && params.scope.trim()) {
    baseParams.scope = params.scope.trim();
  }
  if (params.includeResourceParam && params.resource && isSafeHttpUrl(params.resource)) {
    baseParams.resource = params.resource;
  }

  return postTokenWithAuthFallback(
    {
      tokenEndpoint: params.tokenEndpoint,
      baseParams,
      clientId: params.clientId,
      clientSecret: params.clientSecret,
      tokenEndpointAuthMethod: params.tokenEndpointAuthMethod,
      fallbackRefreshToken: params.refreshToken,
      now: params.now,
      errorLabel: "OAuth token refresh failed",
    },
    httpRequest,
  );
}

export function isOAuthTokenExpiringSoon(
  expiresAt: number | undefined,
  skewMs = MCP_OAUTH_EXPIRY_SKEW_MS,
  now = Date.now(),
): boolean {
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || expiresAt <= 0) {
    return false;
  }
  return now + skewMs >= expiresAt;
}

// ---------------------------------------------------------------------------
// Safe Browser Callback HTML Renderer (Zero-CDN, XSS-safe)
// ---------------------------------------------------------------------------

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderOAuthCallbackHtml(opts: {
  ok: boolean;
  serverName?: string;
  title: string;
  detail: string;
}): string {
  const safeTitle = escapeHtml(opts.title);
  const safeDetail = escapeHtml(opts.detail);
  const safeServer = opts.serverName ? escapeHtml(opts.serverName) : "";
  const badgeColor = opts.ok ? "#16a34a" : "#dc2626";
  const badgeBg = opts.ok ? "rgba(22, 163, 74, 0.12)" : "rgba(220, 38, 38, 0.12)";
  const iconSvg = opts.ok
    ? `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="${badgeColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`
    : `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="${badgeColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<title>${safeTitle} — Zotero Prism</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f7f9;
    --card: #ffffff;
    --text: #111827;
    --muted: #4b5563;
    --border: rgba(17, 24, 39, 0.1);
    --pill-bg: rgba(79, 70, 229, 0.08);
    --pill-fg: #4338ca;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #111318;
      --card: #1a1d24;
      --text: #f3f4f6;
      --muted: #9ca3af;
      --border: rgba(255, 255, 255, 0.1);
      --pill-bg: rgba(129, 140, 248, 0.15);
      --pill-fg: #a5b4fc;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .card {
    width: 100%;
    max-width: 440px;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 28px 26px;
    text-align: center;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.12);
  }
  .icon {
    width: 52px;
    height: 52px;
    border-radius: 999px;
    background: ${badgeBg};
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 14px;
  }
  .brand {
    display: inline-block;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--pill-bg);
    color: var(--pill-fg);
    margin-bottom: 12px;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 19px;
    line-height: 1.3;
  }
  p {
    margin: 0;
    font-size: 14px;
    line-height: 1.55;
    color: var(--muted);
    word-break: break-word;
  }
  .server {
    margin-top: 12px;
    font-size: 12.5px;
    color: var(--muted);
  }
</style>
</head>
<body>
  <main class="card">
    <div class="brand">Zotero Prism · MCP OAuth</div>
    <div><span class="icon">${iconSvg}</span></div>
    <h1>${safeTitle}</h1>
    <p>${safeDetail}</p>
    ${safeServer ? `<p class="server">Server: <strong>${safeServer}</strong></p>` : ""}
  </main>
</body>
</html>`;
}
