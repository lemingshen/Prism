import type { JSX } from "preact";
import { useRef, useState } from "preact/hooks";
import { slugifySkillTrigger } from "../../core/skills";
import type {
  EcosystemStateSnapshot,
  ExternalMcpSaveInput,
  ExternalMcpServerSummary,
  InboundMcpMode,
  McpSafetyPolicy,
  McpTransportType,
  PrismSkill,
  WebSearchProviderKind,
  WebSearchSaveInput,
} from "../../core/types";
import { createUuid } from "../../core/uiHelpers";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  GlobeIcon,
  NoteIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
  TrashIcon,
  ZapIcon,
} from "./Icons";
import { PrismSelect } from "./PrismSelect";

interface EcosystemSettingsProps {
  activeTab: "mcp" | "skills";
  state: EcosystemStateSnapshot | null;
  mcpTestResults: Record<string, { ok: boolean; message: string }>;
  testingMcpIds: Record<string, boolean>;
  skillBackupNotice: { ok: boolean; message: string } | null;
  onSetInboundMcpMode: (mode: InboundMcpMode) => void;
  onSaveMcpServer: (input: ExternalMcpSaveInput) => void;
  onDeleteMcpServer: (serverId: string) => void;
  onToggleMcpServer: (serverId: string, enabled: boolean) => void;
  onTestMcpServer: (serverId: string) => void;
  onSaveWebSearchConfig: (input: WebSearchSaveInput) => void;
  onSaveSkill: (skill: PrismSkill) => void;
  onDeleteSkill: (skillId: string) => void;
  onToggleSkill: (skillId: string, enabled: boolean) => void;
  onImportSkillMarkdown: (markdown: string) => void;
  onBackupSkillsToNote: () => void;
  onRestoreSkillsFromNote?: () => void;
  onExportSkillMarkdown?: (skillId: string) => void;
  onCopyText: (text: string) => void;
}

interface McpDraft {
  id: string;
  name: string;
  transport: McpTransportType;
  enabled: boolean;
  safetyPolicy: McpSafetyPolicy;
  url: string;
  headersText: string;
  authTokenInput: string;
  clearAuthToken: boolean;
  hasExistingToken: boolean;
  command: string;
  argsText: string;
  envText: string;
}

interface SkillDraft {
  id: string;
  name: string;
  trigger: string;
  description: string;
  allowedToolsText: string;
  instructions: string;
  enabled: boolean;
  source: "builtin" | "user";
}

function parseKeyValLines(raw: string, sep: ":" | "="): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const idx = line.indexOf(sep);
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function serializeKeyValLines(map: Record<string, string> | undefined, sep: string): string {
  if (!map) return "";
  return Object.entries(map)
    .map(([k, v]) => `${k}${sep}${v}`)
    .join("\n");
}

/**
 * Splits CLI arguments while respecting single- and double-quoted tokens (e.g. paths with spaces).
 */
function parseShellArgs(raw: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < raw.length) {
        current += raw[++i];
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) args.push(current);
  return args;
}

function formatShellArgs(args: string[] | undefined): string {
  if (!args || args.length === 0) return "";
  return args
    .map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
    .join(" ");
}

const INBOUND_MODE_META: Array<{ id: InboundMcpMode; title: string; desc: string }> = [
  { id: "disabled", title: "Disabled (Default)", desc: "Local MCP HTTP endpoint is closed." },
  {
    id: "read-only",
    title: "Read-Only",
    desc: "External AI clients can search items, PDFs, notes, and annotations.",
  },
  {
    id: "additive",
    title: "Additive (+ Create Note)",
    desc: "Allows read-only tools plus creating new Zotero notes.",
  },
  {
    id: "ask-for-approval",
    title: "Ask-for-Approval",
    desc: "Routes mutating calls (notes, tags) to a Zotero confirmation dialog.",
  },
];

export function EcosystemSettings({
  activeTab,
  state,
  mcpTestResults,
  testingMcpIds,
  skillBackupNotice,
  onSetInboundMcpMode,
  onSaveMcpServer,
  onDeleteMcpServer,
  onToggleMcpServer,
  onTestMcpServer,
  onSaveWebSearchConfig,
  onSaveSkill,
  onDeleteSkill,
  onToggleSkill,
  onImportSkillMarkdown,
  onBackupSkillsToNote,
  onRestoreSkillsFromNote,
  onExportSkillMarkdown,
  onCopyText,
}: EcosystemSettingsProps): JSX.Element {
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [mcpDraft, setMcpDraft] = useState<McpDraft | null>(null);

  const [webProvider, setWebProvider] = useState<WebSearchProviderKind | null>(null);
  const [webKeyInput, setWebKeyInput] = useState("");
  const [webMaxResults, setWebMaxResults] = useState<number | null>(null);
  const [webSavedHint, setWebSavedHint] = useState(false);

  const [skillDraft, setSkillDraft] = useState<SkillDraft | null>(null);
  const [showImportBox, setShowImportBox] = useState(false);
  const [importMdText, setImportMdText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const inbound = state?.inboundMcp;
  const externalServers = state?.externalMcpServers ?? [];
  const webSearch = state?.webSearch ?? { provider: "none" as const, hasApiKey: false, maxResults: 5 };
  const skills = state?.skills ?? [];

  const effectiveWebProvider = webProvider ?? webSearch.provider;
  const effectiveWebMax = webMaxResults ?? webSearch.maxResults;

  const openNewMcpDraft = () => {
    setMcpDraft({
      id: `mcp-${createUuid().slice(0, 8)}`,
      name: "",
      transport: "http",
      enabled: true,
      safetyPolicy: "ask",
      url: "http://127.0.0.1:3000/mcp",
      headersText: "",
      authTokenInput: "",
      clearAuthToken: false,
      hasExistingToken: false,
      command: "",
      argsText: "",
      envText: "",
    });
  };

  const openEditMcpDraft = (srv: ExternalMcpServerSummary) => {
    setMcpDraft({
      id: srv.id,
      name: srv.name,
      transport: srv.transport,
      enabled: srv.enabled,
      safetyPolicy: srv.safetyPolicy,
      url: srv.url ?? "",
      headersText: serializeKeyValLines(srv.customHeaders, ": "),
      authTokenInput: "",
      clearAuthToken: false,
      hasExistingToken: srv.hasAuthToken,
      command: srv.command ?? "",
      argsText: formatShellArgs(srv.args),
      envText: serializeKeyValLines(srv.env, "="),
    });
  };

  const handleSaveMcpForm = (e: Event) => {
    e.preventDefault();
    if (!mcpDraft) return;
    const args = parseShellArgs(mcpDraft.argsText.trim());
    onSaveMcpServer({
      server: {
        id: mcpDraft.id,
        name: mcpDraft.name.trim() || "External MCP Server",
        transport: mcpDraft.transport,
        enabled: mcpDraft.enabled,
        safetyPolicy: mcpDraft.safetyPolicy,
        url: mcpDraft.transport === "http" ? mcpDraft.url.trim() : undefined,
        customHeaders:
          mcpDraft.transport === "http" ? parseKeyValLines(mcpDraft.headersText, ":") : undefined,
        command: mcpDraft.transport === "stdio" ? mcpDraft.command.trim() : undefined,
        args: mcpDraft.transport === "stdio" && args.length > 0 ? args : undefined,
        env: mcpDraft.transport === "stdio" ? parseKeyValLines(mcpDraft.envText, "=") : undefined,
      },
      authToken: mcpDraft.authTokenInput.trim()
        ? mcpDraft.authTokenInput.trim()
        : mcpDraft.clearAuthToken
          ? ""
          : undefined,
    });
    setMcpDraft(null);
  };

  const openNewSkillDraft = () => {
    setShowImportBox(false);
    setSkillDraft({
      id: `skill-${createUuid().slice(0, 8)}`,
      name: "",
      trigger: "",
      description: "",
      allowedToolsText: "",
      instructions: "",
      enabled: true,
      source: "user",
    });
  };

  const openEditSkillDraft = (skill: PrismSkill) => {
    setShowImportBox(false);
    setSkillDraft({
      id: skill.id,
      name: skill.name,
      trigger: skill.trigger,
      description: skill.description,
      allowedToolsText: (skill.allowedTools ?? []).join(", "),
      instructions: skill.instructions,
      enabled: skill.enabled,
      source: skill.source,
    });
  };

  const handleSaveSkillForm = (e: Event) => {
    e.preventDefault();
    if (!skillDraft) return;
    const slug = slugifySkillTrigger(skillDraft.trigger || skillDraft.name);
    const allowedTools = skillDraft.allowedToolsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    onSaveSkill({
      id: skillDraft.id,
      name: skillDraft.name.trim() || "Custom Skill",
      slug,
      trigger: `/${slug}`,
      description: skillDraft.description.trim() || "Custom research skill",
      instructions: skillDraft.instructions.trim() || "Follow user request carefully.",
      allowedTools: allowedTools.length > 0 ? allowedTools : undefined,
      enabled: skillDraft.enabled,
      source: skillDraft.source,
      updatedAt: Date.now(),
    });
    setSkillDraft(null);
  };

  if (activeTab === "mcp") {
    return (
      <section class="prism-settings-pane">
        {/* 1. Built-In Inbound Local MCP Server (FR-8.3) */}
        <div class="prism-settings-section">
          <div class="prism-section-label">Built-In Local MCP Server (Inbound — Expose Zotero)</div>
          <div class="prism-appearance-card">
            <div class="prism-index-status-head">
              <div class="prism-index-model-meta">
                <span class="prism-appearance-label">Loopback Streamable HTTP Endpoint</span>
                <span class="prism-field-hint">
                  Runs directly inside Zotero (<code>127.0.0.1</code> only — zero external sidecar).
                  Compatible with Claude Code, Cursor, Claude Desktop, and Cherry Studio.
                </span>
              </div>
              <span class={`prism-key-pill ${inbound?.listening ? "is-saved" : ""}`}>
                {inbound?.listening ? "Listening" : "Disabled"}
              </span>
            </div>

            <div class="prism-mcp-mode-grid">
              {INBOUND_MODE_META.map((opt) => {
                const active = (inbound?.mode ?? "disabled") === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    class={`prism-sync-card ${active ? "is-active" : ""}`}
                    onClick={() => onSetInboundMcpMode(opt.id)}
                  >
                    <span class="prism-sync-title">{opt.title}</span>
                    <span class="prism-sync-desc">{opt.desc}</span>
                  </button>
                );
              })}
            </div>

            {inbound && inbound.mode !== "disabled" && (
              <div class="prism-mcp-snippet-box">
                <div class="prism-mcp-snippet-head">
                  <code>{inbound.endpointUrl}</code>
                  <button
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon"
                    onClick={() => {
                      onCopyText(inbound.clientConfigSnippet);
                      setCopiedSnippet(true);
                      setTimeout(() => setCopiedSnippet(false), 1400);
                    }}
                  >
                    {copiedSnippet ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                    <span>{copiedSnippet ? "Copied JSON" : "Copy Client Config"}</span>
                  </button>
                </div>
                <pre class="prism-note-preview-md">{inbound.clientConfigSnippet}</pre>
              </div>
            )}
          </div>
        </div>

        {/* 2. External Outbound MCP Servers (FR-8.4) */}
        <div class="prism-settings-section">
          <div class="prism-mcp-section-head">
            <span class="prism-section-label">
              External MCP Servers ({externalServers.length})
            </span>
            {!mcpDraft && (
              <button
                type="button"
                class="prism-btn-primary prism-btn-inline-icon"
                onClick={openNewMcpDraft}
              >
                <PlusIcon size={13} />
                <span>Add MCP Server</span>
              </button>
            )}
          </div>

          {mcpDraft && (
            <form class="prism-appearance-card prism-eco-form" onSubmit={handleSaveMcpForm}>
              <div class="prism-eco-grid">
                <label class="prism-field">
                  <span class="prism-field-label">Server Name</span>
                  <input
                    type="text"
                    class="prism-input"
                    required
                    placeholder="e.g., Semantic Scholar MCP, Filesystem"
                    value={mcpDraft.name}
                    onInput={(e) =>
                      setMcpDraft({ ...mcpDraft, name: (e.currentTarget as HTMLInputElement).value })
                    }
                  />
                </label>

                <div class="prism-field">
                  <span class="prism-field-label">Transport</span>
                  <PrismSelect
                    value={mcpDraft.transport}
                    ariaLabel="MCP transport"
                    options={[
                      {
                        value: "http",
                        label: "Streamable HTTP / SSE",
                        description: "Connect to remote or local HTTP MCP endpoints",
                      },
                      {
                        value: "stdio",
                        label: "Local Stdio (Desktop Subprocess)",
                        description: "Launch a local command-line MCP server",
                      },
                    ]}
                    onChange={(val) =>
                      setMcpDraft({
                        ...mcpDraft,
                        transport: val as McpTransportType,
                      })
                    }
                  />
                </div>
              </div>

              <div class="prism-field">
                <span class="prism-field-label">Tool Call Safety Policy</span>
                <PrismSelect
                  value={mcpDraft.safetyPolicy}
                  ariaLabel="Tool call safety policy"
                  options={[
                    {
                      value: "ask",
                      label: "Ask before every call",
                      description: "Show an Approval Card before executing any tool",
                      badge: "Recommended",
                    },
                    {
                      value: "auto-read",
                      label: "Auto-approve read-only tools",
                      description: "Still requires approval for mutating calls",
                    },
                    {
                      value: "trusted",
                      label: "Trusted",
                      description: "Execute all tools without an Approval Card",
                    },
                  ]}
                  onChange={(val) =>
                    setMcpDraft({
                      ...mcpDraft,
                      safetyPolicy: val as McpSafetyPolicy,
                    })
                  }
                />
              </div>

              {mcpDraft.transport === "http" ? (
                <>
                  <label class="prism-field">
                    <span class="prism-field-label">Endpoint URL</span>
                    <input
                      type="url"
                      class="prism-input"
                      required
                      placeholder="https://example.com/mcp or http://127.0.0.1:8000/mcp"
                      value={mcpDraft.url}
                      onInput={(e) =>
                        setMcpDraft({ ...mcpDraft, url: (e.currentTarget as HTMLInputElement).value })
                      }
                    />
                  </label>
                  <label class="prism-field">
                    <span class="prism-field-label">
                      Bearer / Auth Token (encrypted in Zotero Login Manager)
                    </span>
                    <div class="prism-key-row">
                      <input
                        type="password"
                        class="prism-input"
                        placeholder={
                          mcpDraft.clearAuthToken
                            ? "Saved token will be removed on save"
                            : mcpDraft.hasExistingToken
                              ? "Saved securely — enter new token to replace"
                              : "Optional bearer token"
                        }
                        value={mcpDraft.authTokenInput}
                        onInput={(e) =>
                          setMcpDraft({
                            ...mcpDraft,
                            authTokenInput: (e.currentTarget as HTMLInputElement).value,
                            clearAuthToken: false,
                          })
                        }
                      />
                      {mcpDraft.hasExistingToken && !mcpDraft.clearAuthToken && (
                        <button
                          type="button"
                          class="prism-btn-secondary"
                          onClick={() =>
                            setMcpDraft({
                              ...mcpDraft,
                              authTokenInput: "",
                              clearAuthToken: true,
                            })
                          }
                        >
                          Remove Token
                        </button>
                      )}
                    </div>
                  </label>
                  <label class="prism-field">
                    <span class="prism-field-label">Custom Headers (Header: Value per line)</span>
                    <textarea
                      class="prism-input prism-input-area"
                      rows={2}
                      placeholder="X-Client: zotero-prism"
                      value={mcpDraft.headersText}
                      onInput={(e) =>
                        setMcpDraft({
                          ...mcpDraft,
                          headersText: (e.currentTarget as HTMLTextAreaElement).value,
                        })
                      }
                    />
                  </label>
                </>
              ) : (
                <>
                  <div class="prism-eco-grid">
                    <label class="prism-field">
                      <span class="prism-field-label">Executable Command</span>
                      <input
                        type="text"
                        class="prism-input"
                        required
                        placeholder="/usr/local/bin/npx or python3"
                        value={mcpDraft.command}
                        onInput={(e) =>
                          setMcpDraft({
                            ...mcpDraft,
                            command: (e.currentTarget as HTMLInputElement).value,
                          })
                        }
                      />
                    </label>
                    <label class="prism-field">
                      <span class="prism-field-label">Arguments (space-separated)</span>
                      <input
                        type="text"
                        class="prism-input"
                        placeholder="-y @modelcontextprotocol/server-arxiv"
                        value={mcpDraft.argsText}
                        onInput={(e) =>
                          setMcpDraft({
                            ...mcpDraft,
                            argsText: (e.currentTarget as HTMLInputElement).value,
                          })
                        }
                      />
                    </label>
                  </div>
                  <label class="prism-field">
                    <span class="prism-field-label">Environment Variables (KEY=VALUE per line)</span>
                    <textarea
                      class="prism-input prism-input-area"
                      rows={2}
                      placeholder="LOG_LEVEL=warn"
                      value={mcpDraft.envText}
                      onInput={(e) =>
                        setMcpDraft({
                          ...mcpDraft,
                          envText: (e.currentTarget as HTMLTextAreaElement).value,
                        })
                      }
                    />
                  </label>
                </>
              )}

              <div class="prism-index-action-row">
                <button type="submit" class="prism-btn-primary">
                  Save MCP Server
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => setMcpDraft(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {externalServers.length === 0 && !mcpDraft ? (
            <div class="prism-empty-card">
              <div class="prism-empty-card-title">No external MCP servers connected</div>
              <p class="prism-empty-card-sub">
                Add any Streamable HTTP/SSE or local stdio MCP server so Prism can discover and call
                its tools alongside built-in Zotero tools (and invoke them via <code>/</code>).
              </p>
            </div>
          ) : (
            <div class="prism-provider-list">
              {externalServers.map((srv) => {
                const isTesting = Boolean(testingMcpIds[srv.id]);
                const testRes = mcpTestResults[srv.id];
                return (
                  <div key={srv.id} class={`prism-provider-card ${srv.enabled ? "is-active" : ""}`}>
                    <div class="prism-provider-card-top">
                      <div class="prism-provider-info">
                        <span class="prism-provider-name">
                          <GlobeIcon size={12} /> {srv.name}
                        </span>
                        <span class="prism-provider-model">
                          {srv.transport === "http"
                            ? srv.url
                            : `${srv.command} ${(srv.args ?? []).join(" ")}`}
                        </span>
                      </div>
                      <div class="prism-provider-actions">
                        <label class="prism-toggle-inline" title="Enable or disable this MCP server">
                          <span class="prism-toggle-switch is-sm">
                            <input
                              type="checkbox"
                              checked={srv.enabled}
                              onChange={(e) =>
                                onToggleMcpServer(
                                  srv.id,
                                  (e.currentTarget as HTMLInputElement).checked,
                                )
                              }
                            />
                            <span class="prism-toggle-track" aria-hidden="true" />
                          </span>
                          <span>Enabled</span>
                        </label>
                        <button
                          type="button"
                          class="prism-btn-mini"
                          disabled={isTesting}
                          onClick={() => onTestMcpServer(srv.id)}
                        >
                          {isTesting ? "Discovering…" : "Test & Sync Tools"}
                        </button>
                        <button
                          type="button"
                          class="prism-btn-mini"
                          onClick={() => openEditMcpDraft(srv)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          class="prism-btn-mini is-danger"
                          title="Delete MCP server"
                          onClick={() => onDeleteMcpServer(srv.id)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </div>

                    <div class="prism-cap-pills-row">
                      <span class="prism-cap-pill">{srv.transport.toUpperCase()}</span>
                      <span class="prism-cap-pill">Policy: {srv.safetyPolicy}</span>
                      <span
                        class={`prism-cap-pill ${srv.health === "connected" ? "is-on" : ""}`}
                      >
                        {srv.health === "connected"
                          ? `${srv.tools.length} tools discovered`
                          : srv.health === "error"
                            ? "Connection error"
                            : "Not tested yet"}
                      </span>
                      {srv.hasAuthToken && <span class="prism-cap-pill">Token saved</span>}
                    </div>

                    {srv.tools.length > 0 && (
                      <div class="prism-mcp-tools-chips">
                        {srv.tools.slice(0, 12).map((t) => (
                          <span
                            key={t.qualifiedName}
                            class="prism-approval-tag"
                            title={`${t.qualifiedName} — ${t.description}`}
                          >
                            <ZapIcon size={9} />
                            <span>{t.name}</span>
                          </span>
                        ))}
                        {srv.tools.length > 12 && (
                          <span class="prism-field-hint">+{srv.tools.length - 12} more</span>
                        )}
                      </div>
                    )}

                    {(testRes || srv.lastError) && (
                      <div
                        class={`prism-test-banner ${
                          testRes ? (testRes.ok ? "is-ok" : "is-err") : "is-err"
                        }`}
                      >
                        <span>{testRes ? testRes.message : srv.lastError}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. Web Search & Direct URL Fetch (FR-8.2) */}
        <div class="prism-settings-section">
          <div class="prism-section-label">Web Search &amp; Direct URL Fetch</div>
          <div class="prism-appearance-card">
            <span class="prism-field-hint">
              Official OpenAI, Claude, and Google Gemini models use their{" "}
              <strong>built-in Web Search</strong> automatically, and direct pasted-URL text
              extraction works out of the box. Optionally connect a BYOK Web Search provider below
              for custom/local endpoints:
            </span>

            <div class="prism-eco-grid">
              <div class="prism-field">
                <span class="prism-field-label">Web Search Provider</span>
                <PrismSelect
                  value={effectiveWebProvider}
                  ariaLabel="Web search provider"
                  options={[
                    {
                      value: "none",
                      label: "Disabled",
                      description: "Model built-in Web Search + direct URL fetch only",
                    },
                    {
                      value: "tavily",
                      label: "Tavily Search API",
                      description: "AI-optimized research web search (BYOK)",
                      badge: "BYOK",
                    },
                    {
                      value: "brave",
                      label: "Brave Search API",
                      description: "Independent privacy-focused web index (BYOK)",
                      badge: "BYOK",
                    },
                    {
                      value: "serper",
                      label: "Serper Google Search API",
                      description: "Google SERP results via Serper (BYOK)",
                      badge: "BYOK",
                    },
                  ]}
                  onChange={(val) => setWebProvider(val as WebSearchProviderKind)}
                />
              </div>

              <label class="prism-field">
                <span class="prism-field-label">Max Search Results</span>
                <input
                  type="number"
                  class="prism-input"
                  min={1}
                  max={12}
                  value={effectiveWebMax}
                  onInput={(e) =>
                    setWebMaxResults(Number((e.currentTarget as HTMLInputElement).value) || 5)
                  }
                />
              </label>
            </div>

            {effectiveWebProvider !== "none" && (
              <label class="prism-field">
                <span class="prism-field-label">
                  API Key (encrypted in Zotero Login Manager)
                </span>
                <input
                  type="password"
                  class="prism-input"
                  placeholder={
                    webSearch.hasApiKey
                      ? "Key saved securely — enter new key to replace"
                      : `Enter your ${effectiveWebProvider} API key`
                  }
                  value={webKeyInput}
                  onInput={(e) => setWebKeyInput((e.currentTarget as HTMLInputElement).value)}
                />
              </label>
            )}

            <div class="prism-index-action-row">
              <button
                type="button"
                class="prism-btn-primary"
                onClick={() => {
                  onSaveWebSearchConfig({
                    provider: effectiveWebProvider,
                    apiKey: webKeyInput.trim() ? webKeyInput.trim() : undefined,
                    maxResults: effectiveWebMax,
                  });
                  setWebKeyInput("");
                  setWebSavedHint(true);
                  setTimeout(() => setWebSavedHint(false), 1800);
                }}
              >
                {webSavedHint ? "Saved!" : "Save Web Search Settings"}
              </button>
              {webSearch.hasApiKey && effectiveWebProvider !== "none" && (
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() =>
                    onSaveWebSearchConfig({ provider: effectiveWebProvider, apiKey: "" })
                  }
                >
                  Clear Saved Key
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Skills Management Tab (FR-8.5)
  return (
    <section class="prism-settings-pane">
      <div class="prism-settings-section">
        <div class="prism-mcp-section-head">
          <span class="prism-section-label">Research Skills ({skills.length})</span>
          <div class="prism-index-action-row">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.txt"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = (e.currentTarget as HTMLInputElement).files?.[0];
                if (!file) return;
                void file.text().then((txt) => {
                  if (txt.trim()) onImportSkillMarkdown(txt);
                });
                (e.currentTarget as HTMLInputElement).value = "";
              }}
            />
            <button
              type="button"
              class="prism-btn-secondary"
              onClick={() => setShowImportBox((v) => !v)}
            >
              Import SKILL.md
            </button>
            <button
              type="button"
              class="prism-btn-secondary prism-btn-inline-icon"
              title="Back up your Skills library to a synced standalone Zotero note"
              onClick={onBackupSkillsToNote}
            >
              <NoteIcon size={12} />
              <span>Backup to Note</span>
            </button>
            {onRestoreSkillsFromNote && (
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                title="Restore skills from a synced Prism Skills Backup Zotero note"
                onClick={onRestoreSkillsFromNote}
              >
                <RefreshIcon size={12} />
                <span>Restore</span>
              </button>
            )}
            <button
              type="button"
              class="prism-btn-primary prism-btn-inline-icon"
              onClick={openNewSkillDraft}
            >
              <PlusIcon size={13} />
              <span>New Skill</span>
            </button>
          </div>
        </div>

        {skillBackupNotice && (
          <div class={`prism-test-banner ${skillBackupNotice.ok ? "is-ok" : "is-err"}`}>
            <span>{skillBackupNotice.message}</span>
          </div>
        )}

        {showImportBox && (
          <div class="prism-appearance-card prism-eco-form">
            <span class="prism-field-hint">
              Paste Markdown with YAML frontmatter (<code>name</code>, <code>trigger</code>,{" "}
              <code>description</code>, <code>allowed-tools</code>) or choose a local{" "}
              <code>SKILL.md</code> file:
            </span>
            <textarea
              class="prism-input prism-input-area"
              rows={6}
              placeholder={`---\nname: "Statistical Rigor Audit"\ntrigger: /stats-audit\ndescription: "Check sample sizes, p-values, and confidence intervals."\nallowed-tools: [read_paper_pages]\n---\n\nInspect every statistical test reported in the paper...`}
              value={importMdText}
              onInput={(e) => setImportMdText((e.currentTarget as HTMLTextAreaElement).value)}
            />
            <div class="prism-index-action-row">
              <button
                type="button"
                class="prism-btn-primary"
                disabled={!importMdText.trim()}
                onClick={() => {
                  onImportSkillMarkdown(importMdText);
                  setImportMdText("");
                  setShowImportBox(false);
                }}
              >
                Import Pasted SKILL.md
              </button>
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                Choose .md File…
              </button>
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => setShowImportBox(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {skillDraft && (
          <form class="prism-appearance-card prism-eco-form" onSubmit={handleSaveSkillForm}>
            <div class="prism-eco-grid">
              <label class="prism-field">
                <span class="prism-field-label">Skill Name</span>
                <input
                  type="text"
                  class="prism-input"
                  required
                  placeholder="e.g., Systematic Review Matrix"
                  value={skillDraft.name}
                  onInput={(e) =>
                    setSkillDraft({
                      ...skillDraft,
                      name: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
              </label>
              <label class="prism-field">
                <span class="prism-field-label">Slash Trigger</span>
                <input
                  type="text"
                  class="prism-input"
                  placeholder="/review-matrix"
                  value={skillDraft.trigger}
                  onInput={(e) =>
                    setSkillDraft({
                      ...skillDraft,
                      trigger: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
              </label>
            </div>

            <label class="prism-field">
              <span class="prism-field-label">Description</span>
              <input
                type="text"
                class="prism-input"
                placeholder="One-sentence summary shown in `/` autocomplete & agent skill discovery"
                value={skillDraft.description}
                onInput={(e) =>
                  setSkillDraft({
                    ...skillDraft,
                    description: (e.currentTarget as HTMLInputElement).value,
                  })
                }
              />
            </label>

            <label class="prism-field">
              <span class="prism-field-label">Recommended / Allowed Tools (comma-separated, optional)</span>
              <input
                type="text"
                class="prism-input"
                placeholder="read_paper_pages, semantic_search_library, create_note"
                value={skillDraft.allowedToolsText}
                onInput={(e) =>
                  setSkillDraft({
                    ...skillDraft,
                    allowedToolsText: (e.currentTarget as HTMLInputElement).value,
                  })
                }
              />
            </label>

            <label class="prism-field">
              <span class="prism-field-label">Skill Instructions (Markdown)</span>
              <textarea
                class="prism-input prism-input-area"
                rows={6}
                required
                placeholder="Write step-by-step instructions the agent should follow whenever this skill is invoked…"
                value={skillDraft.instructions}
                onInput={(e) =>
                  setSkillDraft({
                    ...skillDraft,
                    instructions: (e.currentTarget as HTMLTextAreaElement).value,
                  })
                }
              />
            </label>

            <div class="prism-index-action-row">
              <button type="submit" class="prism-btn-primary">
                Save Skill
              </button>
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => setSkillDraft(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div class="prism-provider-list">
          {skills.map((skill) => (
            <div key={skill.id} class={`prism-provider-card ${skill.enabled ? "is-active" : ""}`}>
              <div class="prism-provider-card-top">
                <div class="prism-provider-info">
                  <span class="prism-provider-name">
                    <SparklesIcon size={12} /> {skill.name}{" "}
                    <code class="prism-skill-trig-code">{skill.trigger}</code>
                  </span>
                  <span class="prism-provider-model">{skill.description}</span>
                </div>
                <div class="prism-provider-actions">
                  <label class="prism-toggle-inline" title="Enable or disable this skill">
                    <span class="prism-toggle-switch is-sm">
                      <input
                        type="checkbox"
                        checked={skill.enabled}
                        onChange={(e) =>
                          onToggleSkill(skill.id, (e.currentTarget as HTMLInputElement).checked)
                        }
                      />
                      <span class="prism-toggle-track" aria-hidden="true" />
                    </span>
                    <span>Enabled</span>
                  </label>
                  <button
                    type="button"
                    class="prism-btn-mini"
                    title="Edit skill"
                    onClick={() => openEditSkillDraft(skill)}
                  >
                    <EditIcon size={11} />
                  </button>
                  <button
                    type="button"
                    class="prism-btn-mini"
                    title="Export SKILL.md via Save dialog"
                    onClick={() => onExportSkillMarkdown?.(skill.id)}
                  >
                    <DownloadIcon size={11} />
                  </button>
                  {skill.source === "user" && (
                    <button
                      type="button"
                      class="prism-btn-mini is-danger"
                      title="Delete custom skill"
                      onClick={() => onDeleteSkill(skill.id)}
                    >
                      <TrashIcon size={11} />
                    </button>
                  )}
                </div>
              </div>
              <div class="prism-cap-pills-row">
                <span class="prism-cap-pill">
                  {skill.source === "builtin" ? "Built-in Starter" : "Custom User Skill"}
                </span>
                {skill.allowedTools?.map((t) => (
                  <span key={t} class="prism-cap-pill">
                    {t}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
