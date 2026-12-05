/**
 * External MCP Quick-Connect Preset Gallery & Inbound Desktop Client Snippets
 * (Epic 22 — FR-22.1 & FR-22.4).
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 */

import type { McpAuthMode, McpSafetyPolicy, McpTransportType } from "./types";

export type ExternalMcpPresetCategory = "oauth_zero_config" | "oauth_custom" | "stdio";

export type ExternalMcpPresetId =
  | "notion"
  | "linear"
  | "figma"
  | "sentry"
  | "cloudflare"
  | "atlassian"
  | "ticktick"
  | "github"
  | "filesystem";

export interface ExternalMcpPreset {
  id: ExternalMcpPresetId;
  name: string;
  category: ExternalMcpPresetCategory;
  transport: McpTransportType;
  safetyPolicy: McpSafetyPolicy;
  url?: string;
  urlPlaceholder?: string;
  authMode?: McpAuthMode;
  oauthScopes?: string;
  oauthAuthorizationUrl?: string;
  oauthTokenUrl?: string;
  expandAdvancedOAuth?: boolean;
  highlightRedirectUri?: boolean;
  command?: string;
  args?: string[];
}

export const EXTERNAL_MCP_PRESETS: readonly ExternalMcpPreset[] = [
  // Zero-Config OAuth 2.1 MCP servers (RFC 9728 / 8414 discovery + RFC 7591 dynamic registration)
  {
    id: "notion",
    name: "Notion",
    category: "oauth_zero_config",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "https://mcp.notion.com/mcp",
    authMode: "oauth",
  },
  {
    id: "linear",
    name: "Linear",
    category: "oauth_zero_config",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "https://mcp.linear.app/mcp",
    authMode: "oauth",
  },
  {
    id: "figma",
    name: "Figma",
    category: "oauth_zero_config",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "https://mcp.figma.com/mcp",
    authMode: "oauth",
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "oauth_zero_config",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "https://mcp.sentry.dev/mcp",
    authMode: "oauth",
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    category: "oauth_zero_config",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "https://docs.mcp.cloudflare.com/mcp",
    authMode: "oauth",
  },
  {
    id: "atlassian",
    name: "Atlassian",
    category: "oauth_zero_config",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "https://mcp.atlassian.com/v1/mcp",
    authMode: "oauth",
  },

  // Custom OAuth 2.0 / 2.1 App Templates
  {
    id: "ticktick",
    name: "TickTick",
    category: "oauth_custom",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "",
    urlPlaceholder: "https://your-ticktick-mcp-endpoint/mcp",
    authMode: "oauth",
    oauthAuthorizationUrl: "https://ticktick.com/oauth/authorize",
    oauthTokenUrl: "https://ticktick.com/oauth/token",
    oauthScopes: "tasks:read tasks:write",
    expandAdvancedOAuth: true,
    highlightRedirectUri: true,
  },
  {
    id: "github",
    name: "GitHub",
    category: "oauth_custom",
    transport: "http",
    safetyPolicy: "auto-read",
    url: "https://api.githubcopilot.com/mcp/",
    authMode: "oauth",
    oauthScopes: "repo read:user",
    expandAdvancedOAuth: true,
    highlightRedirectUri: true,
  },

  // Local Stdio Templates
  {
    id: "filesystem",
    name: "Filesystem / Obsidian Vault",
    category: "stdio",
    transport: "stdio",
    safetyPolicy: "auto-read",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/your/vault"],
  },
];

export function getExternalMcpPresetById(id: string): ExternalMcpPreset | undefined {
  return EXTERNAL_MCP_PRESETS.find((p) => p.id === id);
}

export interface ExternalMcpDraftPatch {
  name: string;
  transport: McpTransportType;
  safetyPolicy: McpSafetyPolicy;
  url: string;
  authMode: McpAuthMode;
  oauthScopes: string;
  oauthAuthorizationUrl: string;
  oauthTokenUrl: string;
  showOAuthAdvanced: boolean;
  command: string;
  argsText: string;
}

export function buildDraftPatchFromMcpPreset(preset: ExternalMcpPreset): ExternalMcpDraftPatch {
  const argsText = (preset.args ?? [])
    .map((arg) => (/\s/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg))
    .join(" ");
  return {
    name: preset.name,
    transport: preset.transport,
    safetyPolicy: preset.safetyPolicy,
    url: preset.transport === "http" ? (preset.url ?? "") : "",
    authMode: preset.transport === "http" ? (preset.authMode ?? "oauth") : "token",
    oauthScopes: preset.oauthScopes ?? "",
    oauthAuthorizationUrl: preset.oauthAuthorizationUrl ?? "",
    oauthTokenUrl: preset.oauthTokenUrl ?? "",
    showOAuthAdvanced: Boolean(preset.expandAdvancedOAuth),
    command: preset.transport === "stdio" ? (preset.command ?? "") : "",
    argsText: preset.transport === "stdio" ? argsText : "",
  };
}

// ── Inbound MCP Desktop Client Setup Snippets (FR-22.4) ──────────────────────

export type InboundMcpClientId =
  | "claude-desktop"
  | "claude-code"
  | "cursor"
  | "codex"
  | "gemini-cli";

export interface InboundMcpClientSnippet {
  id: InboundMcpClientId;
  label: string;
  targetHint: string;
  snippet: string;
}

export function buildInboundMcpClientSnippets(endpointUrl: string): InboundMcpClientSnippet[] {
  const cleanUrl = endpointUrl.trim() || "http://127.0.0.1:23119/prism/mcp";

  const claudeDesktopJson = JSON.stringify(
    {
      mcpServers: {
        "zotero-prism": {
          command: "npx",
          args: ["-y", "mcp-remote", cleanUrl],
        },
      },
    },
    null,
    2,
  );

  const claudeCodeCmd = `claude mcp add --transport http zotero-prism ${cleanUrl}`;

  const cursorJson = JSON.stringify(
    {
      mcpServers: {
        "zotero-prism": {
          type: "streamable-http",
          url: cleanUrl,
        },
      },
    },
    null,
    2,
  );

  const codexSnippet = [
    `# CLI quick add`,
    `codex mcp add zotero-prism --url ${cleanUrl}`,
    ``,
    `# Or in ~/.codex/config.toml`,
    `[mcp_servers.zotero-prism]`,
    `url = "${cleanUrl}"`,
  ].join("\n");

  const geminiCliJson = JSON.stringify(
    {
      mcpServers: {
        "zotero-prism": {
          httpUrl: cleanUrl,
        },
      },
    },
    null,
    2,
  );

  return [
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      targetHint: "claude_desktop_config.json",
      snippet: claudeDesktopJson,
    },
    {
      id: "claude-code",
      label: "Claude Code",
      targetHint: "Terminal CLI",
      snippet: claudeCodeCmd,
    },
    {
      id: "cursor",
      label: "Cursor",
      targetHint: ".cursor/mcp.json",
      snippet: cursorJson,
    },
    {
      id: "codex",
      label: "OpenAI Codex",
      targetHint: "CLI / ~/.codex/config.toml",
      snippet: codexSnippet,
    },
    {
      id: "gemini-cli",
      label: "Gemini CLI",
      targetHint: "~/.gemini/settings.json",
      snippet: geminiCliJson,
    },
  ];
}
