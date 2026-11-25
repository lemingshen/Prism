import type { JSX } from "preact";
import { useRef, useState } from "preact/hooks";
import {
  DEFAULT_FREE_SEARCH_ENGINES,
  FREE_SEARCH_ENGINE_LIST,
} from "../../core/externalDiscovery";
import {
  getFreeEngineDescription,
  getSkillCategoryLabel,
  type I18nKey,
} from "../../core/i18n";
import {
  SKILL_CATEGORY_LABELS,
  normalizeSkillCategory,
  slugifySkillTrigger,
} from "../../core/skills";
import type {
  EcosystemStateSnapshot,
  ExternalMcpSaveInput,
  ExternalMcpServerSummary,
  FreeSearchEngineId,
  InboundMcpMode,
  McpSafetyPolicy,
  McpTransportType,
  PrismSkill,
  SkillCategory,
  WebSearchProviderKind,
  WebSearchSaveInput,
} from "../../core/types";
import { createUuid } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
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
  category: SkillCategory;
  allowedToolsText: string;
  disableTools: boolean;
  instructions: string;
  enabled: boolean;
  source: "builtin" | "user";
}

const SKILL_FILTER_IDS: Array<"all" | SkillCategory> = [
  "all",
  "reading",
  "annotate",
  "write",
  "organize",
  "research",
  "custom",
];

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

const INBOUND_MODE_META: Array<{ id: InboundMcpMode; titleKey: I18nKey; descKey: I18nKey }> = [
  { id: "disabled", titleKey: "mcp.mode.disabled.title", descKey: "mcp.mode.disabled.desc" },
  { id: "read-only", titleKey: "mcp.mode.readOnly.title", descKey: "mcp.mode.readOnly.desc" },
  { id: "additive", titleKey: "mcp.mode.additive.title", descKey: "mcp.mode.additive.desc" },
  { id: "ask-for-approval", titleKey: "mcp.mode.approval.title", descKey: "mcp.mode.approval.desc" },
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
  const { t, locale } = useI18n();
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [mcpDraft, setMcpDraft] = useState<McpDraft | null>(null);

  const [webProvider, setWebProvider] = useState<WebSearchProviderKind | null>(null);
  const [webKeyInput, setWebKeyInput] = useState("");
  const [webMaxResults, setWebMaxResults] = useState<number | null>(null);
  const [webSearxngUrl, setWebSearxngUrl] = useState<string | null>(null);
  const [webFreeEngines, setWebFreeEngines] = useState<FreeSearchEngineId[] | null>(null);
  const [webSavedHint, setWebSavedHint] = useState(false);

  const [skillDraft, setSkillDraft] = useState<SkillDraft | null>(null);
  const [skillCategoryFilter, setSkillCategoryFilter] = useState<"all" | SkillCategory>("all");
  const [showImportBox, setShowImportBox] = useState(false);
  const [importMdText, setImportMdText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const inbound = state?.inboundMcp;
  const externalServers = state?.externalMcpServers ?? [];
  const webSearch = state?.webSearch ?? {
    provider: "free" as const,
    hasApiKey: false,
    maxResults: 6,
    searxngUrl: "",
    enabledFreeEngines: [...DEFAULT_FREE_SEARCH_ENGINES],
  };
  const skills = state?.skills ?? [];

  const effectiveWebProvider = webProvider ?? webSearch.provider;
  const effectiveWebMax = webMaxResults ?? webSearch.maxResults;
  const effectiveSearxngUrl = webSearxngUrl ?? webSearch.searxngUrl ?? "";
  const effectiveFreeEngines =
    webFreeEngines ?? webSearch.enabledFreeEngines ?? DEFAULT_FREE_SEARCH_ENGINES;
  const isByokWebProvider =
    effectiveWebProvider === "tavily" ||
    effectiveWebProvider === "brave" ||
    effectiveWebProvider === "serper";

  const toggleFreeEngine = (engineId: FreeSearchEngineId) => {
    const activeSet = new Set(effectiveFreeEngines);
    if (activeSet.has(engineId)) {
      activeSet.delete(engineId);
    } else {
      activeSet.add(engineId);
    }
    setWebFreeEngines(DEFAULT_FREE_SEARCH_ENGINES.filter((id) => activeSet.has(id)));
  };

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
      category: "custom",
      allowedToolsText: "",
      disableTools: false,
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
      category: normalizeSkillCategory(skill.category, skill.source),
      allowedToolsText: (skill.allowedTools ?? []).join(", "),
      disableTools: Boolean(skill.disableTools),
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
      category: skillDraft.category,
      instructions: skillDraft.instructions.trim() || "Follow user request carefully.",
      allowedTools: !skillDraft.disableTools && allowedTools.length > 0 ? allowedTools : undefined,
      ...(skillDraft.disableTools ? { disableTools: true } : {}),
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
          <div class="prism-section-label">{t("mcp.inboundSection")}</div>
          <div class="prism-appearance-card">
            <div class="prism-index-status-head">
              <div class="prism-index-model-meta">
                <span class="prism-appearance-label">{t("mcp.loopbackTitle")}</span>
                <span class="prism-field-hint">{t("mcp.loopbackDesc")}</span>
              </div>
              <span class={`prism-key-pill ${inbound?.listening ? "is-saved" : ""}`}>
                {inbound?.listening ? t("mcp.listening") : t("common.disabled")}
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
                    <span class="prism-sync-title">{t(opt.titleKey)}</span>
                    <span class="prism-sync-desc">{t(opt.descKey)}</span>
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
                    <span>
                      {copiedSnippet ? t("mcp.copiedJson") : t("mcp.copyClientConfig")}
                    </span>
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
              {t("mcp.externalSection", { count: externalServers.length })}
            </span>
            {!mcpDraft && (
              <button
                type="button"
                class="prism-btn-primary prism-btn-inline-icon"
                onClick={openNewMcpDraft}
              >
                <PlusIcon size={13} />
                <span>{t("mcp.addServerBtn")}</span>
              </button>
            )}
          </div>

          {mcpDraft && (
            <form class="prism-appearance-card prism-eco-form" onSubmit={handleSaveMcpForm}>
              <div class="prism-eco-grid">
                <label class="prism-field">
                  <span class="prism-field-label">{t("mcp.serverName")}</span>
                  <input
                    type="text"
                    class="prism-input"
                    required
                    placeholder={t("mcp.serverNamePh")}
                    value={mcpDraft.name}
                    onInput={(e) =>
                      setMcpDraft({ ...mcpDraft, name: (e.currentTarget as HTMLInputElement).value })
                    }
                  />
                </label>

                <div class="prism-field">
                  <span class="prism-field-label">{t("mcp.transport")}</span>
                  <PrismSelect
                    value={mcpDraft.transport}
                    ariaLabel={t("mcp.transportAria")}
                    options={[
                      {
                        value: "http",
                        label: t("mcp.transportHttp"),
                        description: t("mcp.transportHttpDesc"),
                      },
                      {
                        value: "stdio",
                        label: t("mcp.transportStdio"),
                        description: t("mcp.transportStdioDesc"),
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
                <span class="prism-field-label">{t("mcp.safetyPolicy")}</span>
                <PrismSelect
                  value={mcpDraft.safetyPolicy}
                  ariaLabel={t("mcp.safetyPolicyAria")}
                  options={[
                    {
                      value: "ask",
                      label: t("mcp.policyAsk"),
                      description: t("mcp.policyAskDesc"),
                      badge: t("common.recommended"),
                    },
                    {
                      value: "auto-read",
                      label: t("mcp.policyAutoRead"),
                      description: t("mcp.policyAutoReadDesc"),
                    },
                    {
                      value: "trusted",
                      label: t("mcp.policyTrusted"),
                      description: t("mcp.policyTrustedDesc"),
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
                    <span class="prism-field-label">{t("mcp.endpointUrl")}</span>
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
                    <span class="prism-field-label">{t("mcp.authTokenLabel")}</span>
                    <div class="prism-key-row">
                      <input
                        type="password"
                        class="prism-input"
                        placeholder={
                          mcpDraft.clearAuthToken
                            ? t("mcp.tokenClearPh")
                            : mcpDraft.hasExistingToken
                              ? t("mcp.tokenSavedPh")
                              : t("mcp.tokenOptionalPh")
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
                          {t("mcp.removeToken")}
                        </button>
                      )}
                    </div>
                  </label>
                  <label class="prism-field">
                    <span class="prism-field-label">{t("mcp.customHeaders")}</span>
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
                      <span class="prism-field-label">{t("mcp.execCommand")}</span>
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
                      <span class="prism-field-label">{t("mcp.execArgs")}</span>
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
                    <span class="prism-field-label">{t("mcp.envVars")}</span>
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
                  {t("mcp.saveServerBtn")}
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => setMcpDraft(null)}
                >
                  {t("common.cancel")}
                </button>
              </div>
            </form>
          )}

          {externalServers.length === 0 && !mcpDraft ? (
            <div class="prism-empty-card">
              <div class="prism-empty-card-title">{t("mcp.emptyTitle")}</div>
              <p class="prism-empty-card-sub">{t("mcp.emptyDesc")}</p>
            </div>
          ) : (
            <div class="prism-provider-list">
              {externalServers.map((srv) => {
                const isTesting = Boolean(testingMcpIds[srv.id]);
                const testRes = mcpTestResults[srv.id];
                const policyLabel =
                  srv.safetyPolicy === "ask"
                    ? t("mcp.policyAsk")
                    : srv.safetyPolicy === "auto-read"
                      ? t("mcp.policyAutoRead")
                      : t("mcp.policyTrusted");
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
                        <label class="prism-toggle-inline" title={t("mcp.toggleTooltip")}>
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
                          <span>{t("common.enabled")}</span>
                        </label>
                        <button
                          type="button"
                          class="prism-btn-mini"
                          disabled={isTesting}
                          onClick={() => onTestMcpServer(srv.id)}
                        >
                          {isTesting ? t("mcp.discovering") : t("mcp.testSyncTools")}
                        </button>
                        <button
                          type="button"
                          class="prism-btn-mini"
                          onClick={() => openEditMcpDraft(srv)}
                        >
                          {t("common.edit")}
                        </button>
                        <button
                          type="button"
                          class="prism-btn-mini is-danger"
                          title={t("mcp.deleteServer")}
                          onClick={() => onDeleteMcpServer(srv.id)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </div>

                    <div class="prism-cap-pills-row">
                      <span class="prism-cap-pill">{srv.transport.toUpperCase()}</span>
                      <span class="prism-cap-pill">
                        {t("mcp.policyPrefix", { policy: policyLabel })}
                      </span>
                      <span
                        class={`prism-cap-pill ${srv.health === "connected" ? "is-on" : ""}`}
                      >
                        {srv.health === "connected"
                          ? t("mcp.toolsDiscovered", { count: srv.tools.length })
                          : srv.health === "error"
                            ? t("mcp.connError")
                            : t("mcp.notTested")}
                      </span>
                      {srv.hasAuthToken && (
                        <span class="prism-cap-pill">{t("mcp.tokenSaved")}</span>
                      )}
                    </div>

                    {srv.tools.length > 0 && (
                      <div class="prism-mcp-tools-chips">
                        {srv.tools.slice(0, 12).map((tool) => (
                          <span
                            key={tool.qualifiedName}
                            class="prism-approval-tag"
                            title={`${tool.qualifiedName} — ${tool.description}`}
                          >
                            <ZapIcon size={9} />
                            <span>{tool.name}</span>
                          </span>
                        ))}
                        {srv.tools.length > 12 && (
                          <span class="prism-field-hint">
                            {t("common.moreCount", { count: srv.tools.length - 12 })}
                          </span>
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
          <div class="prism-section-label">{t("mcp.webSection")}</div>
          <div class="prism-appearance-card">
            <span class="prism-field-hint">{t("mcp.webIntro")}</span>

            <div class="prism-eco-grid">
              <div class="prism-field">
                <span class="prism-field-label">{t("mcp.webProvider")}</span>
                <PrismSelect
                  value={effectiveWebProvider}
                  ariaLabel={t("mcp.webProviderAria")}
                  options={[
                    {
                      value: "free",
                      label: t("mcp.providerFree"),
                      description: t("mcp.providerFreeDesc"),
                      badge: t("common.free"),
                    },
                    {
                      value: "searxng",
                      label: t("mcp.providerSearxng"),
                      description: t("mcp.providerSearxngDesc"),
                      badge: t("common.free"),
                    },
                    {
                      value: "tavily",
                      label: t("mcp.providerTavily"),
                      description: t("mcp.providerTavilyDesc"),
                      badge: "BYOK",
                    },
                    {
                      value: "brave",
                      label: t("mcp.providerBrave"),
                      description: t("mcp.providerBraveDesc"),
                      badge: "BYOK",
                    },
                    {
                      value: "serper",
                      label: t("mcp.providerSerper"),
                      description: t("mcp.providerSerperDesc"),
                      badge: "BYOK",
                    },
                    {
                      value: "none",
                      label: t("mcp.providerNone"),
                      description: t("mcp.providerNoneDesc"),
                    },
                  ]}
                  onChange={(val) => setWebProvider(val as WebSearchProviderKind)}
                />
              </div>

              <label class="prism-field">
                <span class="prism-field-label">{t("mcp.maxResults")}</span>
                <input
                  type="number"
                  class="prism-input"
                  min={1}
                  max={12}
                  value={effectiveWebMax}
                  onInput={(e) =>
                    setWebMaxResults(Number((e.currentTarget as HTMLInputElement).value) || 6)
                  }
                />
              </label>
            </div>

            {effectiveWebProvider === "searxng" && (
              <label class="prism-field">
                <span class="prism-field-label">{t("mcp.searxngUrlLabel")}</span>
                <input
                  type="url"
                  class="prism-input"
                  placeholder="http://localhost:8080 or https://search.example.org"
                  value={effectiveSearxngUrl}
                  onInput={(e) => setWebSearxngUrl((e.currentTarget as HTMLInputElement).value)}
                />
                <span class="prism-field-hint">{t("mcp.searxngUrlHint")}</span>
              </label>
            )}

            {isByokWebProvider && (
              <label class="prism-field">
                <span class="prism-field-label">{t("mcp.webApiKeyLabel")}</span>
                <input
                  type="password"
                  class="prism-input"
                  placeholder={
                    webSearch.hasApiKey
                      ? t("mcp.webApiKeySavedPh")
                      : t("mcp.webApiKeyPh", { provider: effectiveWebProvider })
                  }
                  value={webKeyInput}
                  onInput={(e) => setWebKeyInput((e.currentTarget as HTMLInputElement).value)}
                />
              </label>
            )}

            {effectiveWebProvider !== "none" && (
              <div class="prism-field">
                <span class="prism-field-label">
                  {t("mcp.freeEnginesLabel", {
                    active: effectiveFreeEngines.length,
                    total: FREE_SEARCH_ENGINE_LIST.length,
                  })}
                </span>
                <div class="prism-model-chips">
                  {FREE_SEARCH_ENGINE_LIST.map((engine) => {
                    const active = effectiveFreeEngines.includes(engine.id);
                    const catLabel =
                      engine.category === "academic"
                        ? t("mcp.academicBadge")
                        : t("mcp.webBadge");
                    const desc = getFreeEngineDescription(engine.id, locale);
                    return (
                      <button
                        key={engine.id}
                        type="button"
                        class={`prism-chip-btn ${active ? "is-active" : ""}`}
                        title={`${engine.label} (${catLabel}): ${desc}`}
                        aria-pressed={active}
                        onClick={() => toggleFreeEngine(engine.id)}
                      >
                        {engine.label} · {catLabel}
                      </button>
                    );
                  })}
                  {effectiveFreeEngines.length < FREE_SEARCH_ENGINE_LIST.length && (
                    <button
                      type="button"
                      class="prism-chip-btn"
                      onClick={() => setWebFreeEngines([...DEFAULT_FREE_SEARCH_ENGINES])}
                    >
                      {t("common.enableAll")}
                    </button>
                  )}
                </div>
                <span class="prism-field-hint">
                  {effectiveWebProvider === "free"
                    ? t("mcp.freeHintAuto")
                    : t("mcp.freeHintFallback")}
                </span>
              </div>
            )}

            <div class="prism-index-action-row">
              <button
                type="button"
                class="prism-btn-primary"
                onClick={() => {
                  onSaveWebSearchConfig({
                    provider: effectiveWebProvider,
                    apiKey: isByokWebProvider && webKeyInput.trim() ? webKeyInput.trim() : undefined,
                    maxResults: effectiveWebMax,
                    searxngUrl: effectiveSearxngUrl.trim(),
                    enabledFreeEngines: effectiveFreeEngines,
                  });
                  setWebKeyInput("");
                  setWebSavedHint(true);
                  setTimeout(() => setWebSavedHint(false), 1800);
                }}
              >
                {webSavedHint ? t("common.saved") : t("mcp.saveWebBtn")}
              </button>
              {webSearch.hasApiKey && isByokWebProvider && (
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() =>
                    onSaveWebSearchConfig({ provider: effectiveWebProvider, apiKey: "" })
                  }
                >
                  {t("mcp.clearSavedKey")}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Skills Management Tab (FR-8.5)
  const filteredSkills =
    skillCategoryFilter === "all"
      ? skills
      : skills.filter(
          (s) => normalizeSkillCategory(s.category, s.source) === skillCategoryFilter,
        );

  const skillsCountText =
    skillCategoryFilter !== "all"
      ? `${filteredSkills.length} / ${skills.length}`
      : String(filteredSkills.length);

  return (
    <section class="prism-settings-pane">
      <div class="prism-settings-section">
        <div class="prism-mcp-section-head">
          <span class="prism-section-label">
            {t("skills.sectionTitle", { count: skillsCountText })}
          </span>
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
              {t("skills.importBtn")}
            </button>
            <button
              type="button"
              class="prism-btn-secondary prism-btn-inline-icon"
              title={t("skills.backupTooltip")}
              onClick={onBackupSkillsToNote}
            >
              <NoteIcon size={12} />
              <span>{t("skills.backupBtn")}</span>
            </button>
            {onRestoreSkillsFromNote && (
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                title={t("skills.restoreTooltip")}
                onClick={onRestoreSkillsFromNote}
              >
                <RefreshIcon size={12} />
                <span>{t("skills.restoreBtn")}</span>
              </button>
            )}
            <button
              type="button"
              class="prism-btn-primary prism-btn-inline-icon"
              onClick={openNewSkillDraft}
            >
              <PlusIcon size={13} />
              <span>{t("skills.newSkillBtn")}</span>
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
            <span class="prism-field-hint">{t("skills.importHint")}</span>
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
                {t("skills.importPastedBtn")}
              </button>
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                {t("skills.chooseFileBtn")}
              </button>
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => setShowImportBox(false)}
              >
                {t("common.cancel")}
              </button>
            </div>
          </div>
        )}

        {skillDraft && (
          <form class="prism-appearance-card prism-eco-form" onSubmit={handleSaveSkillForm}>
            <div class="prism-eco-grid">
              <label class="prism-field">
                <span class="prism-field-label">{t("skills.skillName")}</span>
                <input
                  type="text"
                  class="prism-input"
                  required
                  placeholder={t("skills.skillNamePh")}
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
                <span class="prism-field-label">{t("skills.slashTrigger")}</span>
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
              <span class="prism-field-label">{t("skills.description")}</span>
              <input
                type="text"
                class="prism-input"
                placeholder={t("skills.descriptionPh")}
                value={skillDraft.description}
                onInput={(e) =>
                  setSkillDraft({
                    ...skillDraft,
                    description: (e.currentTarget as HTMLInputElement).value,
                  })
                }
              />
            </label>

            <div class="prism-eco-grid">
              <label class="prism-field">
                <span class="prism-field-label">{t("skills.category")}</span>
                <PrismSelect
                  value={skillDraft.category}
                  options={(Object.keys(SKILL_CATEGORY_LABELS) as SkillCategory[]).map((cat) => ({
                    value: cat,
                    label: getSkillCategoryLabel(cat, locale),
                  }))}
                  onChange={(val) =>
                    setSkillDraft({
                      ...skillDraft,
                      category: val as SkillCategory,
                    })
                  }
                />
              </label>
              <label class="prism-field">
                <span class="prism-field-label">{t("skills.recTools")}</span>
                <input
                  type="text"
                  class="prism-input"
                  disabled={skillDraft.disableTools}
                  placeholder={
                    skillDraft.disableTools
                      ? t("skills.recToolsDisabledPh")
                      : "read_paper_pages, semantic_search_library, create_note"
                  }
                  value={skillDraft.allowedToolsText}
                  onInput={(e) =>
                    setSkillDraft({
                      ...skillDraft,
                      allowedToolsText: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
              </label>
            </div>

            <label class="prism-toggle-inline">
              <span class="prism-toggle-switch is-sm">
                <input
                  type="checkbox"
                  checked={skillDraft.disableTools}
                  onChange={(e) =>
                    setSkillDraft({
                      ...skillDraft,
                      disableTools: (e.currentTarget as HTMLInputElement).checked,
                    })
                  }
                />
                <span class="prism-toggle-track" aria-hidden="true" />
              </span>
              <span>{t("skills.noToolsToggle")}</span>
            </label>

            <label class="prism-field">
              <span class="prism-field-label">{t("skills.instructionsLabel")}</span>
              <textarea
                class="prism-input prism-input-area"
                rows={6}
                required
                placeholder={t("skills.instructionsPh")}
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
                {t("skills.saveSkillBtn")}
              </button>
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => setSkillDraft(null)}
              >
                {t("common.cancel")}
              </button>
            </div>
          </form>
        )}

        <div class="prism-skill-filter-bar" role="tablist" aria-label={t("skills.filterAria")}>
          {SKILL_FILTER_IDS.map((tabId) => {
            const count =
              tabId === "all"
                ? skills.length
                : skills.filter(
                    (s) => normalizeSkillCategory(s.category, s.source) === tabId,
                  ).length;
            if (tabId !== "all" && count === 0) return null;
            return (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={skillCategoryFilter === tabId}
                class={`prism-skill-filter-pill ${skillCategoryFilter === tabId ? "is-active" : ""}`}
                onClick={() => setSkillCategoryFilter(tabId)}
              >
                <span>{getSkillCategoryLabel(tabId, locale)}</span>
                <span class="prism-skill-filter-count">{count}</span>
              </button>
            );
          })}
        </div>

        <div class="prism-provider-list">
          {filteredSkills.map((skill) => (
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
                  <label class="prism-toggle-inline" title={t("skills.toggleTooltip")}>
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
                    <span>{t("common.enabled")}</span>
                  </label>
                  <button
                    type="button"
                    class="prism-btn-mini"
                    title={t("skills.editTooltip")}
                    onClick={() => openEditSkillDraft(skill)}
                  >
                    <EditIcon size={11} />
                  </button>
                  <button
                    type="button"
                    class="prism-btn-mini"
                    title={t("skills.exportTooltip")}
                    onClick={() => onExportSkillMarkdown?.(skill.id)}
                  >
                    <DownloadIcon size={11} />
                  </button>
                  {skill.source === "user" && (
                    <button
                      type="button"
                      class="prism-btn-mini is-danger"
                      title={t("skills.deleteTooltip")}
                      onClick={() => onDeleteSkill(skill.id)}
                    >
                      <TrashIcon size={11} />
                    </button>
                  )}
                </div>
              </div>
              <div class="prism-cap-pills-row">
                <span class="prism-cap-pill">
                  {getSkillCategoryLabel(normalizeSkillCategory(skill.category, skill.source), locale)}
                </span>
                <span class="prism-cap-pill">
                  {skill.source === "builtin" ? t("common.builtin") : t("common.custom")}
                </span>
                {skill.disableTools ? (
                  <span class="prism-cap-pill">{t("skills.noToolsBadge")}</span>
                ) : (
                  skill.allowedTools?.map((toolName) => (
                    <span key={toolName} class="prism-cap-pill">
                      {toolName}
                    </span>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
