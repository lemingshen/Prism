import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  composeMcpSafetyPolicy,
  decomposeMcpSafetyPolicy,
} from "../../core/agentApproval";
import {
  DEFAULT_FREE_SEARCH_ENGINES,
  FREE_SEARCH_ENGINE_LIST,
} from "../../core/externalDiscovery";
import {
  getFreeEngineDescription,
  getLocalizedSkillDisplay,
  getSkillCategoryLabel,
  type I18nKey,
} from "../../core/i18n";
import {
  getPinnedRibbonSkills,
  normalizeSkillCategory,
  resolveSkillAccentColor,
} from "../../core/skills";
import {
  buildDraftPatchFromMcpPreset,
  buildInboundMcpClientSnippets,
  EXTERNAL_MCP_PRESETS,
  type ExternalMcpPreset,
  type InboundMcpClientId,
} from "../../core/mcpPresets";
import {
  BILINGUAL_ENGINE_CATALOG,
  DEFAULT_BILINGUAL_READER_CONFIG,
} from "../../core/bilingualReader";
import { DEFAULT_FIELD_PULSE_CONFIG } from "../../core/fieldPulse";
import { DEFAULT_WEB_AI_HANDOFF_CONFIG } from "../../core/webAiHandoff";
import type {
  BilingualConfiguredEngineId,
  BilingualReaderConfig,
  EcosystemStateSnapshot,
  ExternalMcpSaveInput,
  ExternalMcpServerSummary,
  FieldPulseAutoCheckIntervalDays,
  FieldPulseConfig,
  FieldPulseLookbackDays,
  FreeSearchEngineId,
  InboundMcpMode,
  InboundMcpTestResult,
  McpAuthMode,
  McpSafetyPolicy,
  McpTransportType,
  PrismSkill,
  SkillCategory,
  SkillRibbonLayout,
  WebAiHandoffConfig,
  WebSearchProviderKind,
  WebSearchSaveInput,
} from "../../core/types";
import { createUuid } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  ExternalWindowIcon,
  FieldPulseIcon,
  GlobeIcon,
  NoteIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TrashIcon,
  ZapIcon,
} from "./Icons";
import { PrismSelect } from "./PrismSelect";
import { SkillEditorModal } from "./SkillEditorModal";

interface EcosystemSettingsProps {
  activeTab: "mcp" | "skills";
  state: EcosystemStateSnapshot | null;
  navigationResetKey?: number;
  mcpTestResults: Record<string, { ok: boolean; message: string }>;
  testingMcpIds: Record<string, boolean>;
  inboundMcpTestResult?: InboundMcpTestResult | null;
  testingInboundMcp?: boolean;
  skillBackupNotice: { ok: boolean; message: string } | null;
  onSetInboundMcpMode: (mode: InboundMcpMode) => void;
  onTestInboundMcp?: () => void;
  onSaveMcpServer: (input: ExternalMcpSaveInput) => void;
  onDeleteMcpServer: (serverId: string) => void;
  onToggleMcpServer: (serverId: string, enabled: boolean) => void;
  onTestMcpServer: (serverId: string) => void;
  onStartMcpOAuth?: (serverId: string, saveInput?: ExternalMcpSaveInput) => void;
  onCancelMcpOAuth?: (serverId: string) => void;
  onSignOutMcpOAuth?: (serverId: string) => void;
  onSaveWebSearchConfig: (input: WebSearchSaveInput) => void;
  onSaveWebAiHandoffConfig?: (config: WebAiHandoffConfig) => void;
  onSaveFieldPulseConfig?: (config: FieldPulseConfig) => void;
  onOpenFieldPulse?: () => void;
  onSaveCodeBridgeToken?: (token: string) => void;
  onClearCodeBridgeToken?: () => void;
  onSaveBilingualConfig?: (
    config: Partial<BilingualReaderConfig>,
    secrets?: {
      deepl?: string | null;
      microsoft_byok?: string | null;
      google_byok?: string | null;
      libretranslate?: string | null;
    },
  ) => void;
  onSaveSkill: (skill: PrismSkill) => void;
  onSaveAndRunSkill?: (skill: PrismSkill) => void;
  onDeleteSkill: (skillId: string) => void;
  onToggleSkill: (skillId: string, enabled: boolean) => void;
  onToggleSkillPin?: (skillId: string, pinned: boolean) => void;
  onReorderSkills?: (orderedSkillIds: string[]) => void;
  onImportSkillMarkdown: (markdown: string) => void;
  onBackupSkillsToNote: () => void;
  onRestoreSkillsFromNote?: () => void;
  onExportSkillMarkdown?: (skillId: string) => void;
  onCopyText: (text: string) => void;
  platform?: "mac" | "win" | "linux";
  skillRibbonVisible?: boolean;
  skillRibbonLayout?: SkillRibbonLayout;
  onSetSkillRibbonVisible?: (visible: boolean) => void;
  onSetSkillRibbonLayout?: (layout: SkillRibbonLayout) => void;
}

interface McpDraft {
  id: string;
  isNew: boolean;
  name: string;
  transport: McpTransportType;
  enabled: boolean;
  safetyPolicy: McpSafetyPolicy;
  url: string;
  headersText: string;
  authMode: McpAuthMode;
  authTokenInput: string;
  clearAuthToken: boolean;
  hasExistingToken: boolean;
  oauthClientId: string;
  oauthClientSecretInput: string;
  clearOAuthClientSecret: boolean;
  hasExistingOAuthClientSecret: boolean;
  oauthScopes: string;
  oauthAuthorizationUrl: string;
  oauthTokenUrl: string;
  showOAuthAdvanced: boolean;
  selectedPresetId?: string;
  urlPlaceholder?: string;
  highlightRedirectUri?: boolean;
  command: string;
  argsText: string;
  envText: string;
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
  navigationResetKey = 0,
  mcpTestResults,
  testingMcpIds,
  inboundMcpTestResult = null,
  testingInboundMcp = false,
  skillBackupNotice,
  onSetInboundMcpMode,
  onTestInboundMcp,
  onSaveMcpServer,
  onDeleteMcpServer,
  onToggleMcpServer,
  onTestMcpServer,
  onStartMcpOAuth,
  onCancelMcpOAuth,
  onSignOutMcpOAuth,
  onSaveWebSearchConfig,
  onSaveWebAiHandoffConfig,
  onSaveFieldPulseConfig,
  onOpenFieldPulse,
  onSaveCodeBridgeToken,
  onClearCodeBridgeToken,
  onSaveBilingualConfig,
  onSaveSkill,
  onSaveAndRunSkill,
  onDeleteSkill,
  onToggleSkill,
  onToggleSkillPin,
  onReorderSkills,
  onImportSkillMarkdown,
  onBackupSkillsToNote,
  onRestoreSkillsFromNote,
  onExportSkillMarkdown,
  onCopyText,
  platform = "mac",
  skillRibbonVisible = true,
  skillRibbonLayout = "scroll",
  onSetSkillRibbonVisible,
  onSetSkillRibbonLayout,
}: EcosystemSettingsProps): JSX.Element {
  const { t, locale } = useI18n();
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedEndpointUrl, setCopiedEndpointUrl] = useState(false);
  const [inboundClientTab, setInboundClientTab] = useState<InboundMcpClientId>("claude-desktop");
  const [copiedOAuthRedirect, setCopiedOAuthRedirect] = useState(false);
  const [mcpDraft, setMcpDraft] = useState<McpDraft | null>(null);

  const [webProvider, setWebProvider] = useState<WebSearchProviderKind | null>(null);
  const [webKeyInput, setWebKeyInput] = useState("");
  const [webMaxResults, setWebMaxResults] = useState<number | null>(null);
  const [webSearxngUrl, setWebSearxngUrl] = useState<string | null>(null);
  const [webFreeEngines, setWebFreeEngines] = useState<FreeSearchEngineId[] | null>(null);
  const [webSavedHint, setWebSavedHint] = useState(false);
  const [cbTokenInput, setCbTokenInput] = useState("");
  const [cbTokenSavedHint, setCbTokenSavedHint] = useState(false);

  const [brLibreUrlInput, setBrLibreUrlInput] = useState<string | null>(null);
  const [brAzureRegionInput, setBrAzureRegionInput] = useState<string | null>(null);
  const [brDeeplKeyInput, setBrDeeplKeyInput] = useState("");
  const [brAzureKeyInput, setBrAzureKeyInput] = useState("");
  const [brGoogleKeyInput, setBrGoogleKeyInput] = useState("");
  const [brLibreKeyInput, setBrLibreKeyInput] = useState("");
  const [brSavedHint, setBrSavedHint] = useState<string | null>(null);

  const [webAiCustomName, setWebAiCustomName] = useState<string | null>(null);
  const [webAiCustomUrl, setWebAiCustomUrl] = useState<string | null>(null);
  const [webAiSavedHint, setWebAiSavedHint] = useState(false);

  const [skillEditorState, setSkillEditorState] = useState<{
    open: boolean;
    skill: PrismSkill | null;
  }>({ open: false, skill: null });
  const [draggingSkillId, setDraggingSkillId] = useState<string | null>(null);
  const [dragOverSkillId, setDragOverSkillId] = useState<string | null>(null);
  const [skillCategoryFilter, setSkillCategoryFilter] = useState<"all" | SkillCategory>("all");
  const [skillSearchQuery, setSkillSearchQuery] = useState("");
  const [showImportBox, setShowImportBox] = useState(false);
  const [importMdText, setImportMdText] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mcpNameInputRef = useRef<HTMLInputElement>(null);
  const importTextareaRef = useRef<HTMLTextAreaElement>(null);

  const inbound = state?.inboundMcp;
  const externalServers = state?.externalMcpServers ?? [];
  const webSearch = state?.webSearch ?? {
    provider: "free" as const,
    hasApiKey: false,
    maxResults: 6,
    searxngUrl: "",
    enabledFreeEngines: [...DEFAULT_FREE_SEARCH_ENGINES],
  };
  const webAiHandoff = state?.webAiHandoff ?? DEFAULT_WEB_AI_HANDOFF_CONFIG;
  const effectiveWebAiCustomName = webAiCustomName ?? webAiHandoff.customName ?? "";
  const effectiveWebAiCustomUrl = webAiCustomUrl ?? webAiHandoff.customUrl ?? "";
  const skills = state?.skills ?? [];

  const anyModalOpen = Boolean(showImportBox || mcpDraft);

  useEffect(() => {
    setMcpDraft(null);
    setSkillEditorState({ open: false, skill: null });
    setShowImportBox(false);
  }, [activeTab]);

  useEffect(() => {
    if (navigationResetKey > 0) {
      setMcpDraft(null);
      setSkillEditorState({ open: false, skill: null });
      setShowImportBox(false);
      setSkillSearchQuery("");
      setSkillCategoryFilter("all");
    }
  }, [navigationResetKey]);

  useEffect(() => {
    if (!anyModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(".prism-select-menu")) return;
      event.preventDefault();
      setShowImportBox(false);
      setMcpDraft(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [anyModalOpen]);

  const activeMcpModalId = mcpDraft?.id ?? null;
  useEffect(() => {
    if (activeMcpModalId) {
      mcpNameInputRef.current?.focus();
    }
  }, [activeMcpModalId]);

  useEffect(() => {
    if (showImportBox) {
      importTextareaRef.current?.focus();
    }
  }, [showImportBox]);

  const normalizedSkillQuery = skillSearchQuery.trim().toLowerCase();
  const searchMatchedSkills = useMemo(() => {
    if (!normalizedSkillQuery) return skills;
    return skills.filter((s) => {
      const display = getLocalizedSkillDisplay(s, locale);
      const haystack = [
        s.name,
        display.name,
        s.trigger,
        s.slug,
        s.description,
        display.description,
        s.autoTrigger ?? "",
        ...(s.allowedTools ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedSkillQuery);
    });
  }, [skills, normalizedSkillQuery, locale]);

  const filteredSkills = useMemo(() => {
    if (skillCategoryFilter === "all") return searchMatchedSkills;
    return searchMatchedSkills.filter(
      (s) => normalizeSkillCategory(s.category, s.source) === skillCategoryFilter,
    );
  }, [searchMatchedSkills, skillCategoryFilter]);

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
    setCopiedOAuthRedirect(false);
    setMcpDraft({
      id: `mcp-${createUuid().slice(0, 8)}`,
      isNew: true,
      name: "",
      transport: "http",
      enabled: true,
      safetyPolicy: "ask",
      url: "",
      headersText: "",
      authMode: "oauth",
      authTokenInput: "",
      clearAuthToken: false,
      hasExistingToken: false,
      oauthClientId: "",
      oauthClientSecretInput: "",
      clearOAuthClientSecret: false,
      hasExistingOAuthClientSecret: false,
      oauthScopes: "",
      oauthAuthorizationUrl: "",
      oauthTokenUrl: "",
      showOAuthAdvanced: false,
      selectedPresetId: undefined,
      urlPlaceholder: undefined,
      highlightRedirectUri: false,
      command: "",
      argsText: "",
      envText: "",
    });
  };

  const applyPresetToMcpDraft = (preset: ExternalMcpPreset) => {
    setCopiedOAuthRedirect(false);
    const patch = buildDraftPatchFromMcpPreset(preset);
    setMcpDraft((prev) =>
      prev
        ? {
            ...prev,
            ...patch,
            selectedPresetId: preset.id,
            urlPlaceholder: preset.urlPlaceholder,
            highlightRedirectUri: Boolean(preset.highlightRedirectUri),
          }
        : prev,
    );
  };

  const openEditMcpDraft = (srv: ExternalMcpServerSummary) => {
    setCopiedOAuthRedirect(false);
    const hasManualOAuth = Boolean(
      srv.oauthClientId ||
        srv.hasOAuthClientSecret ||
        srv.oauthScopes ||
        srv.oauthAuthorizationUrl ||
        srv.oauthTokenUrl,
    );
    const effectiveAuthMode: McpAuthMode =
      srv.authMode ?? (srv.hasOAuthTokens || srv.oauthAuthRequired ? "oauth" : "token");
    setMcpDraft({
      id: srv.id,
      isNew: false,
      name: srv.name,
      transport: srv.transport,
      enabled: srv.enabled,
      safetyPolicy: srv.safetyPolicy,
      url: srv.url ?? "",
      headersText: serializeKeyValLines(srv.customHeaders, ": "),
      authMode: effectiveAuthMode,
      authTokenInput: "",
      clearAuthToken: false,
      hasExistingToken: srv.hasAuthToken,
      oauthClientId: srv.oauthClientId ?? "",
      oauthClientSecretInput: "",
      clearOAuthClientSecret: false,
      hasExistingOAuthClientSecret: Boolean(srv.hasOAuthClientSecret),
      oauthScopes: srv.oauthScopes ?? "",
      oauthAuthorizationUrl: srv.oauthAuthorizationUrl ?? "",
      oauthTokenUrl: srv.oauthTokenUrl ?? "",
      showOAuthAdvanced: hasManualOAuth,
      command: srv.command ?? "",
      argsText: formatShellArgs(srv.args),
      envText: serializeKeyValLines(srv.env, "="),
    });
  };

  const buildMcpSaveInputFromDraft = (
    draft: McpDraft,
    forcedAuthMode?: McpAuthMode,
  ): ExternalMcpSaveInput => {
    const args = parseShellArgs(draft.argsText.trim());
    const authMode: McpAuthMode = forcedAuthMode ?? draft.authMode;
    return {
      server: {
        id: draft.id,
        name: draft.name.trim() || "External MCP Server",
        transport: draft.transport,
        enabled: draft.enabled,
        safetyPolicy: draft.safetyPolicy,
        url: draft.transport === "http" ? draft.url.trim() : undefined,
        customHeaders:
          draft.transport === "http" ? parseKeyValLines(draft.headersText, ":") : undefined,
        ...(draft.transport === "http"
          ? {
              authMode,
              oauthClientId: draft.oauthClientId.trim() || undefined,
              oauthScopes: draft.oauthScopes.trim() || undefined,
              oauthAuthorizationUrl: draft.oauthAuthorizationUrl.trim() || undefined,
              oauthTokenUrl: draft.oauthTokenUrl.trim() || undefined,
            }
          : {}),
        command: draft.transport === "stdio" ? draft.command.trim() : undefined,
        args: draft.transport === "stdio" && args.length > 0 ? args : undefined,
        env: draft.transport === "stdio" ? parseKeyValLines(draft.envText, "=") : undefined,
      },
      authToken: draft.authTokenInput.trim()
        ? draft.authTokenInput.trim()
        : draft.clearAuthToken
          ? ""
          : undefined,
      oauthClientSecret: draft.oauthClientSecretInput.trim()
        ? draft.oauthClientSecretInput.trim()
        : draft.clearOAuthClientSecret
          ? ""
          : undefined,
    };
  };

  const handleSaveMcpForm = (e: Event) => {
    e.preventDefault();
    if (!mcpDraft) return;
    onSaveMcpServer(buildMcpSaveInputFromDraft(mcpDraft));
    setMcpDraft(null);
  };

  const handleSaveAndStartMcpOAuth = () => {
    if (!mcpDraft || !onStartMcpOAuth || mcpDraft.transport !== "http") return;
    if (!mcpDraft.url.trim()) return;
    const input = buildMcpSaveInputFromDraft(mcpDraft, "oauth");
    onStartMcpOAuth(mcpDraft.id, input);
    setMcpDraft(null);
  };

  const openNewSkillDraft = () => {
    setShowImportBox(false);
    setSkillEditorState({ open: true, skill: null });
  };

  const openEditSkillDraft = (skill: PrismSkill) => {
    setShowImportBox(false);
    setSkillEditorState({ open: true, skill });
  };

  const handleMoveSkillOrder = (skillId: string, delta: -1 | 1) => {
    if (!onReorderSkills) return;
    const ids = skills.map((s) => s.id);
    const fromIdx = ids.indexOf(skillId);
    const toIdx = fromIdx + delta;
    if (fromIdx < 0 || toIdx < 0 || toIdx >= ids.length) return;
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved!);
    onReorderSkills(next);
  };

  const handleDropReorderSkill = (sourceId: string, targetId: string) => {
    setDraggingSkillId(null);
    setDragOverSkillId(null);
    if (!onReorderSkills || !sourceId || !targetId || sourceId === targetId) return;
    const ids = skills.map((s) => s.id);
    const fromIdx = ids.indexOf(sourceId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved!);
    onReorderSkills(next);
  };

  if (activeTab === "mcp") {
    return (
      <section class="prism-settings-pane">
        {/* 1. Built-In Inbound Local MCP Server (FR-8.3) */}
        <div class="prism-settings-section" data-setting-id="mcp-inbound">
          <div class="prism-section-label">{t("mcp.inboundSection")}</div>
          <div class="prism-appearance-card">
            <div class="prism-index-status-head">
              <div class="prism-index-model-meta">
                <span class="prism-appearance-label">{t("mcp.loopbackTitle")}</span>
                <span class="prism-field-hint">{t("mcp.loopbackDesc")}</span>
              </div>
              <div class="prism-mcp-status-pills">
                {inbound?.listening && typeof inbound.toolCount === "number" && (
                  <span class="prism-key-pill">
                    {t("mcp.toolsCountBadge", { count: inbound.toolCount })}
                  </span>
                )}
                <span class={`prism-key-pill ${inbound?.listening ? "is-saved" : ""}`}>
                  {inbound?.listening ? t("mcp.listening") : t("common.disabled")}
                </span>
              </div>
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

            {inbound && inbound.mode !== "disabled" && (() => {
              const clientSnippets = buildInboundMcpClientSnippets(inbound.endpointUrl);
              const activeSnippet =
                clientSnippets.find((c) => c.id === inboundClientTab) ?? clientSnippets[0]!;
              return (
                <div class="prism-mcp-snippet-box">
                  <div class="prism-mcp-endpoint-row">
                    <div class="prism-mcp-endpoint-url-group">
                      <code class="prism-mcp-endpoint-url-code" title={inbound.endpointUrl}>
                        {inbound.endpointUrl}
                      </code>
                      <button
                        type="button"
                        class="prism-btn-mini prism-btn-inline-icon"
                        onClick={() => {
                          onCopyText(inbound.endpointUrl);
                          setCopiedEndpointUrl(true);
                          setTimeout(() => setCopiedEndpointUrl(false), 1400);
                        }}
                      >
                        {copiedEndpointUrl ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                        <span>
                          {copiedEndpointUrl ? t("mcp.copiedUrl") : t("mcp.copyUrl")}
                        </span>
                      </button>
                    </div>
                    <div class="prism-mcp-endpoint-actions">
                      {onTestInboundMcp && (
                        <button
                          type="button"
                          class="prism-btn-mini prism-btn-inline-icon"
                          disabled={testingInboundMcp}
                          onClick={onTestInboundMcp}
                        >
                          <ZapIcon size={11} />
                          <span>
                            {testingInboundMcp
                              ? t("mcp.testingEndpoint")
                              : t("mcp.testEndpoint")}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        class="prism-btn-mini prism-btn-inline-icon"
                        onClick={() => {
                          onCopyText(activeSnippet.snippet);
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
                  </div>
                  {inboundMcpTestResult && (
                    <div
                      class={`prism-mcp-test-banner ${
                        inboundMcpTestResult.ok ? "is-ok" : "is-error"
                      }`}
                    >
                      {inboundMcpTestResult.ok ? <CheckIcon size={12} /> : <CloseIcon size={12} />}
                      <span>{inboundMcpTestResult.message}</span>
                    </div>
                  )}
                  <div
                    class="prism-mcp-client-tabs"
                    role="tablist"
                    aria-label={t("mcp.inboundClientTabsAria")}
                  >
                    {clientSnippets.map((client) => (
                      <button
                        key={client.id}
                        type="button"
                        role="tab"
                        aria-selected={activeSnippet.id === client.id}
                        class={`prism-mcp-client-tab ${
                          activeSnippet.id === client.id ? "is-active" : ""
                        }`}
                        onClick={() => {
                          setInboundClientTab(client.id);
                          setCopiedSnippet(false);
                        }}
                      >
                        {client.label}
                      </button>
                    ))}
                  </div>
                  <div class="prism-mcp-client-hint">
                    <span>{t("mcp.inboundClientTargetHint", { target: activeSnippet.targetHint })}</span>
                  </div>
                  <pre class="prism-mcp-snippet-code">{activeSnippet.snippet}</pre>
                  <div class="prism-mcp-keep-open-hint">{t("mcp.keepZoteroOpenHint")}</div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* 2. External Outbound MCP Servers (FR-8.4) */}
        <div class="prism-settings-section" data-setting-id="mcp-external">
          <div class="prism-mcp-section-head">
            <span class="prism-section-label">
              {t("mcp.externalSection", { count: externalServers.length })}
            </span>
            <button
              type="button"
              class="prism-btn-primary prism-btn-inline-icon prism-btn-compact"
              onClick={openNewMcpDraft}
            >
              <PlusIcon size={13} />
              <span>{t("mcp.addServerBtn")}</span>
            </button>
          </div>

          {externalServers.length === 0 ? (
            <div class="prism-empty-card">
              <div class="prism-empty-card-title">{t("mcp.emptyTitle")}</div>
              <p class="prism-empty-card-sub">{t("mcp.emptyDesc")}</p>
            </div>
          ) : (
            <div class="prism-provider-list">
              {externalServers.map((srv) => {
                const isTesting = Boolean(testingMcpIds[srv.id]);
                const testRes = mcpTestResults[srv.id];
                const srvModes = decomposeMcpSafetyPolicy(srv.safetyPolicy);
                const readModeShort =
                  srvModes.read === "auto"
                    ? t("mcp.policyModeAutoShort")
                    : t("mcp.policyModeAskShort");
                const writeModeShort =
                  srvModes.write === "auto"
                    ? t("mcp.policyModeAutoShort")
                    : t("mcp.policyModeAskShort");
                return (
                  <div
                    key={srv.id}
                    data-setting-id={`mcp-${srv.id}`}
                    class={`prism-provider-card ${srv.enabled ? "is-active" : ""}`}
                  >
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
                        {srv.transport === "http" &&
                          onCancelMcpOAuth &&
                          srv.oauthStatus === "pending" && (
                            <button
                              type="button"
                              class="prism-btn-mini"
                              onClick={() => onCancelMcpOAuth(srv.id)}
                            >
                              {t("mcp.oauthCancelBtn")}
                            </button>
                          )}
                        {srv.transport === "http" &&
                          onStartMcpOAuth &&
                          srv.oauthStatus !== "pending" &&
                          (srv.authMode === "oauth" || srv.oauthAuthRequired) &&
                          (!srv.hasOAuthTokens ||
                            srv.oauthStatus === "expired" ||
                            srv.oauthAuthRequired) && (
                            <button
                              type="button"
                              class="prism-btn-mini prism-btn-inline-icon is-oauth-primary"
                              onClick={() => onStartMcpOAuth(srv.id)}
                            >
                              <ExternalWindowIcon size={11} />
                              <span>{t("mcp.oauthSignInBtn")}</span>
                            </button>
                          )}
                        {srv.transport === "http" &&
                          onSignOutMcpOAuth &&
                          srv.oauthStatus !== "pending" &&
                          srv.hasOAuthTokens &&
                          srv.oauthStatus === "connected" && (
                            <button
                              type="button"
                              class="prism-btn-mini"
                              onClick={() => onSignOutMcpOAuth(srv.id)}
                            >
                              {t("mcp.oauthSignOutBtn")}
                            </button>
                          )}
                        <button
                          type="button"
                          class="prism-btn-mini"
                          disabled={isTesting || srv.oauthStatus === "pending"}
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
                      <span
                        class={`prism-cap-pill ${srvModes.read === "auto" ? "is-on" : ""}`}
                      >
                        {t("mcp.policyReadPill", { mode: readModeShort })}
                      </span>
                      <span
                        class={`prism-cap-pill ${srvModes.write === "auto" ? "is-on" : ""}`}
                      >
                        {t("mcp.policyWritePill", { mode: writeModeShort })}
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
                      {srv.transport === "http" && srv.oauthStatus === "pending" && (
                        <span class="prism-cap-pill is-pending">{t("mcp.oauthWaiting")}</span>
                      )}
                      {srv.transport === "http" &&
                        srv.oauthStatus === "connected" &&
                        srv.hasOAuthTokens && (
                          <span
                            class="prism-cap-pill is-on"
                            title={srv.oauthIssuer || srv.oauthScope || undefined}
                          >
                            {t("mcp.oauthConnectedPill")}
                          </span>
                        )}
                      {srv.transport === "http" && srv.oauthStatus === "expired" && (
                        <span class="prism-cap-pill is-warn">{t("mcp.oauthExpiredPill")}</span>
                      )}
                      {srv.transport === "http" &&
                        srv.oauthStatus !== "pending" &&
                        srv.oauthStatus !== "connected" &&
                        srv.oauthStatus !== "expired" &&
                        (srv.oauthAuthRequired || srv.authMode === "oauth") && (
                          <span class="prism-cap-pill is-warn">{t("mcp.oauthRequiredPill")}</span>
                        )}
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
                            title={`[${
                              tool.readOnlyHint
                                ? t("approval.categoryRead")
                                : t("approval.categoryWrite")
                            }] ${tool.qualifiedName} — ${tool.description}`}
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
        <div class="prism-settings-section" data-setting-id="mcp-web">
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

        {/* 4. One-Click "Send to Web AI" Browser Handoff (Epic 22 — FR-22.3) */}
        <div class="prism-settings-section" data-setting-id="mcp-web-ai">
          <div class="prism-section-label">{t("webAi.settingsSection")}</div>
          <div class="prism-appearance-card">
            <div class="prism-index-status-head">
              <div class="prism-index-model-meta">
                <span class="prism-appearance-label">{t("webAi.settingsTitle")}</span>
                <span class="prism-field-hint">{t("webAi.settingsDesc")}</span>
              </div>
              <label class="prism-toggle-inline">
                <span class="prism-toggle-switch is-sm">
                  <input
                    type="checkbox"
                    checked={webAiHandoff.enabled}
                    onChange={(e) => {
                      onSaveWebAiHandoffConfig?.({
                        ...webAiHandoff,
                        enabled: (e.currentTarget as HTMLInputElement).checked,
                      });
                    }}
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
                <span>{webAiHandoff.enabled ? t("common.enabled") : t("common.disabled")}</span>
              </label>
            </div>

            {webAiHandoff.enabled && (
              <>
                <div class="prism-webai-setting-row">
                  <div class="prism-index-model-meta">
                    <span class="prism-field-label">{t("webAi.revealPdfLabel")}</span>
                    <span class="prism-field-hint">{t("webAi.revealPdfHint")}</span>
                  </div>
                  <label class="prism-toggle-inline">
                    <span class="prism-toggle-switch is-sm">
                      <input
                        type="checkbox"
                        checked={webAiHandoff.revealPdfInFinder}
                        onChange={(e) => {
                          onSaveWebAiHandoffConfig?.({
                            ...webAiHandoff,
                            revealPdfInFinder: (e.currentTarget as HTMLInputElement).checked,
                          });
                        }}
                      />
                      <span class="prism-toggle-track" aria-hidden="true" />
                    </span>
                  </label>
                </div>

                <div class="prism-eco-grid">
                  <label class="prism-field">
                    <span class="prism-field-label">{t("webAi.customNameLabel")}</span>
                    <input
                      type="text"
                      class="prism-input"
                      placeholder={t("webAi.customNamePh")}
                      value={effectiveWebAiCustomName}
                      onInput={(e) =>
                        setWebAiCustomName((e.currentTarget as HTMLInputElement).value)
                      }
                    />
                  </label>
                  <label class="prism-field">
                    <span class="prism-field-label">{t("webAi.customUrlLabel")}</span>
                    <input
                      type="url"
                      class="prism-input prism-input-mono"
                      placeholder="https://perplexity.ai/?q={prompt}"
                      value={effectiveWebAiCustomUrl}
                      onInput={(e) => setWebAiCustomUrl((e.currentTarget as HTMLInputElement).value)}
                    />
                  </label>
                </div>
                <span class="prism-field-hint">{t("webAi.customUrlHint")}</span>

                <div class="prism-form-actions">
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-compact"
                    onClick={() => {
                      onSaveWebAiHandoffConfig?.({
                        ...webAiHandoff,
                        customName: effectiveWebAiCustomName.trim(),
                        customUrl: effectiveWebAiCustomUrl.trim(),
                      });
                      setWebAiCustomName(null);
                      setWebAiCustomUrl(null);
                      setWebAiSavedHint(true);
                      setTimeout(() => setWebAiSavedHint(false), 1600);
                    }}
                  >
                    {webAiSavedHint ? t("common.saved") : t("webAi.saveCustomBtn")}
                  </button>
                  <span class="prism-field-hint">{t("webAi.privacyNote")}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 5. Weekly Field Pulse — Personalized New-Paper Radar (Epic 29 — Opt-In) */}
        {(() => {
          const fpStatus = state?.fieldPulse;
          const fpConfig = fpStatus?.config ?? DEFAULT_FIELD_PULSE_CONFIG;
          const watchedLabels = fpStatus?.watchedCollectionLabels ?? [];
          const hasWatched = watchedLabels.length > 0;
          return (
            <div class="prism-settings-section" data-setting-id="mcp-field-pulse">
              <div class="prism-section-label">{t("fieldPulse.settingsSection")}</div>
              <div class="prism-appearance-card">
                <div class="prism-index-status-head">
                  <div class="prism-index-model-meta">
                    <span class="prism-appearance-label">{t("fieldPulse.title")}</span>
                    <span class="prism-field-hint">{t("fieldPulse.settingsDesc")}</span>
                  </div>
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-compact"
                    onClick={() => onOpenFieldPulse?.()}
                  >
                    <FieldPulseIcon size={13} />
                    <span>{t("fieldPulse.openStudioBtn")}</span>
                  </button>
                </div>

                <div class="prism-settings-pulse-meta">
                  {hasWatched ? (
                    watchedLabels.map((col) => (
                      <span key={col.key} class="prism-settings-pulse-chip">
                        {col.name}
                      </span>
                    ))
                  ) : (
                    <span class="prism-field-hint">{t("fieldPulse.settingsNoCollections")}</span>
                  )}
                </div>

                <div class="prism-webai-setting-row">
                  <div class="prism-index-model-meta">
                    <span class="prism-field-label">{t("fieldPulse.settingsAutoCheckToggle")}</span>
                    <span class="prism-field-hint">{t("fieldPulse.settingsPrivacyNote")}</span>
                  </div>
                  <label class="prism-toggle-inline">
                    <span class="prism-toggle-switch is-sm">
                      <input
                        type="checkbox"
                        checked={fpConfig.autoCheckEnabled}
                        disabled={!hasWatched}
                        onChange={(e) =>
                          onSaveFieldPulseConfig?.({
                            ...fpConfig,
                            autoCheckEnabled: (e.currentTarget as HTMLInputElement).checked,
                          })
                        }
                      />
                      <span class="prism-toggle-track" aria-hidden="true" />
                    </span>
                    <span>
                      {fpConfig.autoCheckEnabled ? t("common.enabled") : t("common.disabled")}
                    </span>
                  </label>
                </div>

                <div class="prism-eco-grid">
                  <div class="prism-field">
                    <span class="prism-field-label">{t("fieldPulse.cadenceLabel")}</span>
                    <PrismSelect
                      value={String(fpConfig.autoCheckIntervalDays)}
                      disabled={!fpConfig.autoCheckEnabled}
                      options={[
                        { value: "3", label: t("fieldPulse.cadence3d") },
                        { value: "7", label: t("fieldPulse.cadence7d") },
                        { value: "14", label: t("fieldPulse.cadence14d") },
                      ]}
                      onChange={(val) =>
                        onSaveFieldPulseConfig?.({
                          ...fpConfig,
                          autoCheckIntervalDays: Number(val) as FieldPulseAutoCheckIntervalDays,
                        })
                      }
                    />
                  </div>
                  <div class="prism-field">
                    <span class="prism-field-label">{t("fieldPulse.lookbackLabel")}</span>
                    <PrismSelect
                      value={String(fpConfig.lookbackDays)}
                      options={[
                        { value: "7", label: t("fieldPulse.daysShort", { days: 7 }) },
                        { value: "14", label: t("fieldPulse.daysShort", { days: 14 }) },
                        { value: "30", label: t("fieldPulse.daysShort", { days: 30 }) },
                      ]}
                      onChange={(val) =>
                        onSaveFieldPulseConfig?.({
                          ...fpConfig,
                          lookbackDays: Number(val) as FieldPulseLookbackDays,
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* 6. Paper ↔ Code Repository Companion — Optional GitHub PAT (Epic 34) */}
        {(() => {
          const hasGhToken = Boolean(state?.codeBridge?.hasGitHubToken);
          return (
            <div class="prism-settings-section" data-setting-id="mcp-code-bridge">
              <div class="prism-section-label">{t("codeBridge.settingsSection")}</div>
              <div class="prism-appearance-card">
                <div class="prism-index-status-head">
                  <div class="prism-index-model-meta">
                    <span class="prism-appearance-label">{t("codeBridge.settingsTitle")}</span>
                    <span class="prism-field-hint">{t("codeBridge.settingsDesc")}</span>
                  </div>
                  <span class={`prism-skill-pill ${hasGhToken ? "is-active" : ""}`}>
                    {hasGhToken
                      ? t("codeBridge.tokenConfigured")
                      : t("codeBridge.tokenPublicMode")}
                  </span>
                </div>
                <div class="prism-eco-inline-row" style={{ marginTop: "10px", gap: "8px", display: "flex", alignItems: "center", flexWrap: "wrap" }}>
                  <input
                    type="password"
                    class="prism-input prism-input-mono"
                    style={{ flex: "1 1 220px" }}
                    autocomplete="off"
                    placeholder={
                      hasGhToken
                        ? t("codeBridge.tokenSavedPlaceholder")
                        : t("codeBridge.tokenInputPlaceholder")
                    }
                    value={cbTokenInput}
                    onInput={(e) => setCbTokenInput((e.currentTarget as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-sm"
                    disabled={!cbTokenInput.trim()}
                    onClick={() => {
                      const trimmed = cbTokenInput.trim();
                      if (!trimmed) return;
                      onSaveCodeBridgeToken?.(trimmed);
                      setCbTokenInput("");
                      setCbTokenSavedHint(true);
                      window.setTimeout(() => setCbTokenSavedHint(false), 2000);
                    }}
                  >
                    {cbTokenSavedHint ? t("common.saved") : t("common.save")}
                  </button>
                  {hasGhToken && (
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-sm"
                      onClick={() => {
                        onClearCodeBridgeToken?.();
                        setCbTokenInput("");
                      }}
                    >
                      {t("codeBridge.clearTokenBtn")}
                    </button>
                  )}
                </div>
                <div class="prism-field-hint" style={{ marginTop: "6px" }}>
                  {t("codeBridge.tokenSecurityNote")}
                </div>
              </div>
            </div>
          );
        })()}

        {/* 7. Bilingual PDF Reading Companion — Dedicated Translation APIs (Epic 37) */}
        {(() => {
          const brSummary = state?.bilingualReader;
          const brEngine: BilingualConfiguredEngineId =
            brSummary?.engine ?? DEFAULT_BILINGUAL_READER_CONFIG.engine;
          const brAutoTranslate =
            brSummary?.autoTranslate ?? DEFAULT_BILINGUAL_READER_CONFIG.autoTranslate;
          const brPrefetchNext =
            brSummary?.prefetchNextPage ?? DEFAULT_BILINGUAL_READER_CONFIG.prefetchNextPage;
          const brSelectionPopupAuto =
            brSummary?.selectionPopupAutoTranslate ??
            DEFAULT_BILINGUAL_READER_CONFIG.selectionPopupAutoTranslate ??
            true;
          const brAnnotationPopupAuto =
            brSummary?.annotationPopupAutoTranslate ??
            DEFAULT_BILINGUAL_READER_CONFIG.annotationPopupAutoTranslate ??
            false;
          const effectiveLibreUrl =
            brLibreUrlInput ??
            brSummary?.libreTranslateUrl ??
            DEFAULT_BILINGUAL_READER_CONFIG.libreTranslateUrl;
          const effectiveAzureRegion = brAzureRegionInput ?? brSummary?.azureRegion ?? "";
          const hasDeepl = Boolean(brSummary?.hasDeepLKey);
          const hasAzure = Boolean(brSummary?.hasAzureKey);
          const hasGoogleCloud = Boolean(brSummary?.hasGoogleKey);
          const hasLibreKey = Boolean(brSummary?.hasLibreTranslateKey);
          const selectedMeta =
            BILINGUAL_ENGINE_CATALOG.find((e) => e.id === brEngine) ?? BILINGUAL_ENGINE_CATALOG[0]!;
          const selectedIsLocal = selectedMeta.id === "libretranslate";

          const flashBrSaved = (tag: string) => {
            setBrSavedHint(tag);
            window.setTimeout(() => setBrSavedHint((cur) => (cur === tag ? null : cur)), 2000);
          };

          const engineOptions = BILINGUAL_ENGINE_CATALOG.map((eng) => {
            const isLocalEng = eng.id === "libretranslate";
            const suffix = isLocalEng
              ? ` · ${t("bilingual.engineTagLocal")}`
              : !eng.requiresKey
                ? ` · ${t("bilingual.engineTagFree")}`
                : (eng.id === "deepl" && hasDeepl) ||
                    (eng.id === "microsoft_byok" && hasAzure) ||
                    (eng.id === "google_byok" && hasGoogleCloud)
                  ? ` · ${t("bilingual.keySavedBadge")}`
                  : ` · ${t("bilingual.engineTagByok")}`;
            return {
              value: eng.id,
              label: `${eng.label}${suffix}`,
            };
          });

          return (
            <div class="prism-settings-section" data-setting-id="mcp-bilingual-reader">
              <div class="prism-section-label">{t("bilingual.settingsSection")}</div>
              <div class="prism-appearance-card">
                <div class="prism-index-status-head">
                  <div class="prism-index-model-meta">
                    <span class="prism-appearance-label">{t("bilingual.settingsTitle")}</span>
                    <span class="prism-field-hint">{t("bilingual.settingsDesc")}</span>
                  </div>
                  <span
                    class={`prism-skill-pill ${selectedIsLocal || !selectedMeta.requiresKey ? "is-active" : ""}`}
                  >
                    {selectedIsLocal
                      ? t("bilingual.engineTagLocal")
                      : !selectedMeta.requiresKey
                        ? t("bilingual.engineTagFree")
                        : t("bilingual.engineTagByok")}
                  </span>
                </div>

                {/* Default Translation Engine Select (never wrapped in <label> for Gecko!) */}
                <div class="prism-field" style={{ marginTop: "12px" }}>
                  <div class="prism-field-label">{t("bilingual.defaultEngineLabel")}</div>
                  <PrismSelect
                    ariaLabel={t("bilingual.defaultEngineLabel")}
                    value={brEngine}
                    options={engineOptions}
                    onChange={(val) => {
                      onSaveBilingualConfig?.({
                        engine: val as BilingualConfiguredEngineId,
                      });
                    }}
                  />
                  <div class="prism-field-hint" style={{ marginTop: "4px" }}>
                    {t("bilingual.engineZeroAiNote")}
                  </div>
                </div>

                {/* Auto-Sync & 1-Page Prefetch Toggles */}
                <div class="prism-webai-setting-row" style={{ marginTop: "10px" }}>
                  <div class="prism-index-model-meta">
                    <span class="prism-field-label">{t("bilingual.autoTranslateToggle")}</span>
                  </div>
                  <label class="prism-toggle-inline">
                    <span class="prism-toggle-switch is-sm">
                      <input
                        type="checkbox"
                        checked={brAutoTranslate}
                        onChange={(e) =>
                          onSaveBilingualConfig?.({
                            autoTranslate: (e.currentTarget as HTMLInputElement).checked,
                          })
                        }
                      />
                      <span class="prism-toggle-track" aria-hidden="true" />
                    </span>
                  </label>
                </div>
                <div class="prism-webai-setting-row">
                  <div class="prism-index-model-meta">
                    <span class="prism-field-label">{t("bilingual.prefetchToggle")}</span>
                  </div>
                  <label class="prism-toggle-inline">
                    <span class="prism-toggle-switch is-sm">
                      <input
                        type="checkbox"
                        checked={brPrefetchNext}
                        onChange={(e) =>
                          onSaveBilingualConfig?.({
                            prefetchNextPage: (e.currentTarget as HTMLInputElement).checked,
                          })
                        }
                      />
                      <span class="prism-toggle-track" aria-hidden="true" />
                    </span>
                  </label>
                </div>
                <div class="prism-webai-setting-row">
                  <div class="prism-index-model-meta">
                    <span class="prism-field-label">{t("bilingual.selectionPopupAutoToggle")}</span>
                    <span class="prism-field-hint">{t("bilingual.selectionPopupAutoHint")}</span>
                  </div>
                  <label class="prism-toggle-inline">
                    <span class="prism-toggle-switch is-sm">
                      <input
                        type="checkbox"
                        checked={brSelectionPopupAuto}
                        onChange={(e) =>
                          onSaveBilingualConfig?.({
                            selectionPopupAutoTranslate: (e.currentTarget as HTMLInputElement)
                              .checked,
                          })
                        }
                      />
                      <span class="prism-toggle-track" aria-hidden="true" />
                    </span>
                  </label>
                </div>
                <div class="prism-webai-setting-row">
                  <div class="prism-index-model-meta">
                    <span class="prism-field-label">
                      {t("bilingual.annotationPopupAutoToggle")}
                    </span>
                    <span class="prism-field-hint">{t("bilingual.annotationPopupAutoHint")}</span>
                  </div>
                  <label class="prism-toggle-inline">
                    <span class="prism-toggle-switch is-sm">
                      <input
                        type="checkbox"
                        checked={brAnnotationPopupAuto}
                        onChange={(e) =>
                          onSaveBilingualConfig?.({
                            annotationPopupAutoTranslate: (e.currentTarget as HTMLInputElement)
                              .checked,
                          })
                        }
                      />
                      <span class="prism-toggle-track" aria-hidden="true" />
                    </span>
                  </label>
                </div>

                {/* DeepL BYOK */}
                {brEngine === "deepl" && (
                  <div class="prism-field" style={{ marginTop: "12px" }}>
                    <div class="prism-field-label">
                      {t("bilingual.deeplKeyLabel")}
                      {hasDeepl && (
                        <span class="prism-skill-pill is-active" style={{ marginLeft: "6px" }}>
                          {t("bilingual.keySavedBadge")}
                        </span>
                      )}
                    </div>
                    <div
                      class="prism-eco-inline-row"
                      style={{ gap: "8px", display: "flex", alignItems: "center", flexWrap: "wrap" }}
                    >
                      <input
                        type="password"
                        class="prism-input prism-input-mono"
                        style={{ flex: "1 1 220px" }}
                        autocomplete="off"
                        placeholder={
                          hasDeepl
                            ? t("bilingual.keySavedPlaceholder")
                            : t("bilingual.deeplKeyPlaceholder")
                        }
                        value={brDeeplKeyInput}
                        onInput={(e) =>
                          setBrDeeplKeyInput((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      <button
                        type="button"
                        class="prism-btn-primary prism-btn-sm"
                        disabled={!brDeeplKeyInput.trim()}
                        onClick={() => {
                          const trimmed = brDeeplKeyInput.trim();
                          if (!trimmed) return;
                          onSaveBilingualConfig?.({}, { deepl: trimmed });
                          setBrDeeplKeyInput("");
                          flashBrSaved("deepl");
                        }}
                      >
                        {brSavedHint === "deepl" ? t("common.saved") : t("common.save")}
                      </button>
                      {hasDeepl && (
                        <button
                          type="button"
                          class="prism-btn-secondary prism-btn-sm"
                          onClick={() => {
                            onSaveBilingualConfig?.({}, { deepl: null });
                            setBrDeeplKeyInput("");
                          }}
                        >
                          {t("bilingual.clearKeyBtn")}
                        </button>
                      )}
                    </div>
                    <div class="prism-field-hint" style={{ marginTop: "4px" }}>
                      {t("bilingual.deeplKeyHint")}
                    </div>
                  </div>
                )}

                {/* Microsoft Azure Translator BYOK */}
                {brEngine === "microsoft_byok" && (
                  <div class="prism-field" style={{ marginTop: "12px" }}>
                    <div class="prism-field-label">
                      {t("bilingual.azureKeyLabel")}
                      {hasAzure && (
                        <span class="prism-skill-pill is-active" style={{ marginLeft: "6px" }}>
                          {t("bilingual.keySavedBadge")}
                        </span>
                      )}
                    </div>
                    <div
                      class="prism-eco-inline-row"
                      style={{ gap: "8px", display: "flex", alignItems: "center", flexWrap: "wrap" }}
                    >
                      <input
                        type="password"
                        class="prism-input prism-input-mono"
                        style={{ flex: "1 1 190px" }}
                        autocomplete="off"
                        placeholder={
                          hasAzure
                            ? t("bilingual.keySavedPlaceholder")
                            : t("bilingual.azureKeyPlaceholder")
                        }
                        value={brAzureKeyInput}
                        onInput={(e) =>
                          setBrAzureKeyInput((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      <input
                        type="text"
                        class="prism-input prism-input-mono"
                        style={{ flex: "0 1 130px" }}
                        placeholder={t("bilingual.azureRegionPlaceholder")}
                        value={effectiveAzureRegion}
                        onInput={(e) =>
                          setBrAzureRegionInput((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      <button
                        type="button"
                        class="prism-btn-primary prism-btn-sm"
                        disabled={
                          !brAzureKeyInput.trim() &&
                          effectiveAzureRegion.trim() === (brSummary?.azureRegion ?? "")
                        }
                        onClick={() => {
                          const trimmedKey = brAzureKeyInput.trim();
                          onSaveBilingualConfig?.(
                            { azureRegion: effectiveAzureRegion.trim() },
                            trimmedKey ? { microsoft_byok: trimmedKey } : undefined,
                          );
                          setBrAzureKeyInput("");
                          setBrAzureRegionInput(null);
                          flashBrSaved("azure");
                        }}
                      >
                        {brSavedHint === "azure" ? t("common.saved") : t("common.save")}
                      </button>
                      {hasAzure && (
                        <button
                          type="button"
                          class="prism-btn-secondary prism-btn-sm"
                          onClick={() => {
                            onSaveBilingualConfig?.({}, { microsoft_byok: null });
                            setBrAzureKeyInput("");
                          }}
                        >
                          {t("bilingual.clearKeyBtn")}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Google Cloud Translation v2 BYOK */}
                {brEngine === "google_byok" && (
                  <div class="prism-field" style={{ marginTop: "12px" }}>
                    <div class="prism-field-label">
                      {t("bilingual.googleCloudKeyLabel")}
                      {hasGoogleCloud && (
                        <span class="prism-skill-pill is-active" style={{ marginLeft: "6px" }}>
                          {t("bilingual.keySavedBadge")}
                        </span>
                      )}
                    </div>
                    <div
                      class="prism-eco-inline-row"
                      style={{ gap: "8px", display: "flex", alignItems: "center", flexWrap: "wrap" }}
                    >
                      <input
                        type="password"
                        class="prism-input prism-input-mono"
                        style={{ flex: "1 1 220px" }}
                        autocomplete="off"
                        placeholder={
                          hasGoogleCloud
                            ? t("bilingual.keySavedPlaceholder")
                            : t("bilingual.googleCloudKeyPlaceholder")
                        }
                        value={brGoogleKeyInput}
                        onInput={(e) =>
                          setBrGoogleKeyInput((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      <button
                        type="button"
                        class="prism-btn-primary prism-btn-sm"
                        disabled={!brGoogleKeyInput.trim()}
                        onClick={() => {
                          const trimmed = brGoogleKeyInput.trim();
                          if (!trimmed) return;
                          onSaveBilingualConfig?.({}, { google_byok: trimmed });
                          setBrGoogleKeyInput("");
                          flashBrSaved("google");
                        }}
                      >
                        {brSavedHint === "google" ? t("common.saved") : t("common.save")}
                      </button>
                      {hasGoogleCloud && (
                        <button
                          type="button"
                          class="prism-btn-secondary prism-btn-sm"
                          onClick={() => {
                            onSaveBilingualConfig?.({}, { google_byok: null });
                            setBrGoogleKeyInput("");
                          }}
                        >
                          {t("bilingual.clearKeyBtn")}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Self-Hosted / Local LibreTranslate */}
                {brEngine === "libretranslate" && (
                  <div class="prism-field" style={{ marginTop: "12px" }}>
                    <div class="prism-field-label">{t("bilingual.libreUrlLabel")}</div>
                    <div
                      class="prism-eco-inline-row"
                      style={{ gap: "8px", display: "flex", alignItems: "center", flexWrap: "wrap" }}
                    >
                      <input
                        type="text"
                        class="prism-input prism-input-mono"
                        style={{ flex: "1 1 200px" }}
                        placeholder="http://127.0.0.1:5000"
                        value={effectiveLibreUrl}
                        onInput={(e) =>
                          setBrLibreUrlInput((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      <input
                        type="password"
                        class="prism-input prism-input-mono"
                        style={{ flex: "0 1 150px" }}
                        autocomplete="off"
                        placeholder={
                          hasLibreKey
                            ? t("bilingual.keySavedPlaceholder")
                            : t("bilingual.libreKeyPlaceholder")
                        }
                        value={brLibreKeyInput}
                        onInput={(e) =>
                          setBrLibreKeyInput((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      <button
                        type="button"
                        class="prism-btn-primary prism-btn-sm"
                        onClick={() => {
                          const trimmedKey = brLibreKeyInput.trim();
                          onSaveBilingualConfig?.(
                            { libreTranslateUrl: effectiveLibreUrl.trim() },
                            trimmedKey ? { libretranslate: trimmedKey } : undefined,
                          );
                          setBrLibreKeyInput("");
                          setBrLibreUrlInput(null);
                          flashBrSaved("libre");
                        }}
                      >
                        {brSavedHint === "libre" ? t("common.saved") : t("common.save")}
                      </button>
                      {hasLibreKey && (
                        <button
                          type="button"
                          class="prism-btn-secondary prism-btn-sm"
                          onClick={() => {
                            onSaveBilingualConfig?.({}, { libretranslate: null });
                            setBrLibreKeyInput("");
                          }}
                        >
                          {t("bilingual.clearKeyBtn")}
                        </button>
                      )}
                    </div>
                    <div class="prism-field-hint" style={{ marginTop: "4px" }}>
                      {t("bilingual.libreHint")}
                    </div>
                  </div>
                )}

                <div class="prism-field-hint" style={{ marginTop: "8px" }}>
                  {t("bilingual.securityPrivacyNote")}
                </div>
              </div>
            </div>
          );
        })()}

        {mcpDraft && (
          <div
            class="prism-settings-modal-backdrop"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setMcpDraft(null);
            }}
          >
            <div
              class="prism-settings-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="prism-mcp-modal-title"
            >
              <div class="prism-settings-modal-head">
                <div class="prism-settings-modal-head-main">
                  <span class="prism-settings-modal-icon" aria-hidden="true">
                    <GlobeIcon size={14} />
                  </span>
                  <h2 id="prism-mcp-modal-title" class="prism-settings-modal-title">
                    {mcpDraft.isNew ? t("mcp.newServerTitle") : t("mcp.editServerTitle")}
                  </h2>
                  <span class="prism-skill-pill">{mcpDraft.transport.toUpperCase()}</span>
                </div>
                <button
                  type="button"
                  class="prism-settings-modal-close"
                  aria-label={t("common.close")}
                  onClick={() => setMcpDraft(null)}
                >
                  <CloseIcon size={15} />
                </button>
              </div>

              <form class="prism-settings-modal-form" onSubmit={handleSaveMcpForm}>
                <div class="prism-settings-modal-body">
                  {mcpDraft.isNew && (
                    <div class="prism-mcp-presets-panel">
                      <div class="prism-mcp-presets-head">
                        <span class="prism-field-label">{t("mcp.presetsTitle")}</span>
                        <span class="prism-field-hint">{t("mcp.presetsHint")}</span>
                      </div>
                      <div class="prism-mcp-presets-strip" role="group" aria-label={t("mcp.presetsTitle")}>
                        {EXTERNAL_MCP_PRESETS.map((preset) => {
                          const active = mcpDraft.selectedPresetId === preset.id;
                          const badgeLabel =
                            preset.category === "oauth_zero_config"
                              ? t("mcp.presetBadgeOAuth")
                              : preset.category === "oauth_custom"
                                ? t("mcp.presetBadgeCustomOAuth")
                                : t("mcp.presetBadgeStdio");
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              class={`prism-mcp-preset-chip ${active ? "is-active" : ""}`}
                              onClick={() => applyPresetToMcpDraft(preset)}
                            >
                              <span class="prism-mcp-preset-name">{preset.name}</span>
                              <span
                                class={`prism-mcp-preset-badge is-${preset.category}`}
                              >
                                {badgeLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div class="prism-eco-grid">
                    <label class="prism-field">
                      <span class="prism-field-label">{t("mcp.serverName")}</span>
                      <input
                        ref={mcpNameInputRef}
                        type="text"
                        class="prism-input"
                        required
                        placeholder={t("mcp.serverNamePh")}
                        value={mcpDraft.name}
                        onInput={(e) =>
                          setMcpDraft({
                            ...mcpDraft,
                            name: (e.currentTarget as HTMLInputElement).value,
                          })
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
                    <span class="prism-field-label">{t("mcp.permissionsLabel")}</span>
                    {(() => {
                      const draftModes = decomposeMcpSafetyPolicy(mcpDraft.safetyPolicy);
                      return (
                        <div class="prism-mcp-perm-box">
                          <div class="prism-mcp-perm-row">
                            <div class="prism-mcp-perm-copy">
                              <div class="prism-mcp-perm-title-row">
                                <span class="prism-perm-badge is-read">
                                  {t("approval.categoryRead")}
                                </span>
                                <span class="prism-agent-approval-title">
                                  {t("mcp.permissionsReadTitle")}
                                </span>
                              </div>
                              <span class="prism-agent-approval-sub">
                                {t("mcp.permissionsReadDesc")}
                              </span>
                            </div>
                            <div
                              class="prism-approval-mode-seg"
                              role="radiogroup"
                              aria-label={t("mcp.permissionsReadTitle")}
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={draftModes.read === "ask"}
                                class={`prism-approval-mode-btn ${
                                  draftModes.read === "ask" ? "is-active is-ask" : ""
                                }`}
                                onClick={() =>
                                  setMcpDraft({
                                    ...mcpDraft,
                                    safetyPolicy: composeMcpSafetyPolicy("ask", draftModes.write),
                                  })
                                }
                              >
                                {t("settings.agentApprovalModeAsk")}
                              </button>
                              <button
                                type="button"
                                role="radio"
                                aria-checked={draftModes.read === "auto"}
                                class={`prism-approval-mode-btn ${
                                  draftModes.read === "auto" ? "is-active is-auto" : ""
                                }`}
                                onClick={() =>
                                  setMcpDraft({
                                    ...mcpDraft,
                                    safetyPolicy: composeMcpSafetyPolicy("auto", draftModes.write),
                                  })
                                }
                              >
                                {t("settings.agentApprovalModeAuto")}
                              </button>
                            </div>
                          </div>

                          <div class="prism-mcp-perm-row">
                            <div class="prism-mcp-perm-copy">
                              <div class="prism-mcp-perm-title-row">
                                <span class="prism-perm-badge is-write">
                                  {t("approval.categoryWrite")}
                                </span>
                                <span class="prism-agent-approval-title">
                                  {t("mcp.permissionsWriteTitle")}
                                </span>
                              </div>
                              <span class="prism-agent-approval-sub">
                                {t("mcp.permissionsWriteDesc")}
                              </span>
                            </div>
                            <div
                              class="prism-approval-mode-seg"
                              role="radiogroup"
                              aria-label={t("mcp.permissionsWriteTitle")}
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={draftModes.write === "ask"}
                                class={`prism-approval-mode-btn ${
                                  draftModes.write === "ask" ? "is-active is-ask" : ""
                                }`}
                                onClick={() =>
                                  setMcpDraft({
                                    ...mcpDraft,
                                    safetyPolicy: composeMcpSafetyPolicy(draftModes.read, "ask"),
                                  })
                                }
                              >
                                {t("settings.agentApprovalModeAsk")}
                              </button>
                              <button
                                type="button"
                                role="radio"
                                aria-checked={draftModes.write === "auto"}
                                class={`prism-approval-mode-btn ${
                                  draftModes.write === "auto" ? "is-active is-auto" : ""
                                }`}
                                onClick={() =>
                                  setMcpDraft({
                                    ...mcpDraft,
                                    safetyPolicy: composeMcpSafetyPolicy(draftModes.read, "auto"),
                                  })
                                }
                              >
                                {t("settings.agentApprovalModeAuto")}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {mcpDraft.transport === "http" ? (
                    <>
                      <label class="prism-field">
                        <span class="prism-field-label">{t("mcp.endpointUrl")}</span>
                        <input
                          type="url"
                          class="prism-input prism-input-mono"
                          required
                          placeholder={
                            mcpDraft.urlPlaceholder ||
                            "https://mcp.notion.com/mcp or http://127.0.0.1:8000/mcp"
                          }
                          value={mcpDraft.url}
                          onInput={(e) =>
                            setMcpDraft({
                              ...mcpDraft,
                              url: (e.currentTarget as HTMLInputElement).value,
                            })
                          }
                        />
                      </label>

                      <div class="prism-field">
                        <span class="prism-field-label">{t("mcp.authMethod")}</span>
                        <PrismSelect
                          value={mcpDraft.authMode}
                          ariaLabel={t("mcp.authMethodAria")}
                          options={[
                            {
                              value: "oauth",
                              label: t("mcp.authModeOAuth"),
                              description: t("mcp.authModeOAuthDesc"),
                            },
                            {
                              value: "token",
                              label: t("mcp.authModeToken"),
                              description: t("mcp.authModeTokenDesc"),
                            },
                          ]}
                          onChange={(val) =>
                            setMcpDraft({
                              ...mcpDraft,
                              authMode: val as McpAuthMode,
                            })
                          }
                        />
                      </div>

                      {mcpDraft.authMode === "oauth" ? (
                        (() => {
                          const existingSrv = externalServers.find((s) => s.id === mcpDraft.id);
                          const redirectUri =
                            existingSrv?.oauthRedirectUri ||
                            state?.mcpOAuthRedirectUri ||
                            "http://127.0.0.1:23119/prism/mcp/oauth/callback";
                          const isPending = existingSrv?.oauthStatus === "pending";
                          const isConnected =
                            Boolean(existingSrv?.hasOAuthTokens) &&
                            existingSrv?.oauthStatus === "connected";
                          return (
                            <div class="prism-mcp-oauth-box">
                              <div class="prism-mcp-oauth-head">
                                <div class="prism-mcp-oauth-copy">
                                  <div class="prism-mcp-oauth-title-row">
                                    <ShieldCheckIcon size={13} />
                                    <span class="prism-mcp-oauth-title">
                                      {t("mcp.oauthBoxTitle")}
                                    </span>
                                    {isPending && (
                                      <span class="prism-cap-pill is-pending">
                                        {t("mcp.oauthWaiting")}
                                      </span>
                                    )}
                                    {isConnected && (
                                      <span class="prism-cap-pill is-on">
                                        {t("mcp.oauthConnectedPill")}
                                      </span>
                                    )}
                                  </div>
                                  <span class="prism-field-hint">{t("mcp.oauthBoxDesc")}</span>
                                </div>
                                {isPending && onCancelMcpOAuth ? (
                                  <button
                                    type="button"
                                    class="prism-btn-secondary prism-btn-compact"
                                    onClick={() => onCancelMcpOAuth(mcpDraft.id)}
                                  >
                                    {t("mcp.oauthCancelBtn")}
                                  </button>
                                ) : isConnected && onSignOutMcpOAuth ? (
                                  <div class="prism-mcp-oauth-inline-actions">
                                    <button
                                      type="button"
                                      class="prism-btn-secondary prism-btn-compact"
                                      onClick={() => onSignOutMcpOAuth(mcpDraft.id)}
                                    >
                                      {t("mcp.oauthSignOutBtn")}
                                    </button>
                                  </div>
                                ) : null}
                              </div>

                              <button
                                type="button"
                                class="prism-mcp-oauth-adv-toggle"
                                aria-expanded={mcpDraft.showOAuthAdvanced}
                                onClick={() =>
                                  setMcpDraft({
                                    ...mcpDraft,
                                    showOAuthAdvanced: !mcpDraft.showOAuthAdvanced,
                                  })
                                }
                              >
                                {mcpDraft.showOAuthAdvanced ? (
                                  <ChevronDownIcon size={12} />
                                ) : (
                                  <ChevronRightIcon size={12} />
                                )}
                                <span>{t("mcp.oauthAdvancedToggle")}</span>
                              </button>

                              {mcpDraft.showOAuthAdvanced && (
                                <div class="prism-mcp-oauth-adv-body">
                                  <div
                                    class={`prism-field ${
                                      mcpDraft.highlightRedirectUri
                                        ? "prism-oauth-redirect-highlight"
                                        : ""
                                    }`}
                                  >
                                    <span class="prism-field-label">
                                      {t("mcp.oauthRedirectUriLabel")}
                                    </span>
                                    <div class="prism-key-row">
                                      <input
                                        type="text"
                                        class="prism-input prism-input-mono"
                                        readOnly
                                        value={redirectUri}
                                      />
                                      <button
                                        type="button"
                                        class="prism-btn-secondary prism-btn-inline-icon"
                                        onClick={() => {
                                          onCopyText(redirectUri);
                                          setCopiedOAuthRedirect(true);
                                          setTimeout(() => setCopiedOAuthRedirect(false), 1400);
                                        }}
                                      >
                                        {copiedOAuthRedirect ? (
                                          <CheckIcon size={12} />
                                        ) : (
                                          <CopyIcon size={12} />
                                        )}
                                        <span>
                                          {copiedOAuthRedirect
                                            ? t("mcp.oauthCopiedUri")
                                            : t("mcp.oauthCopyUri")}
                                        </span>
                                      </button>
                                    </div>
                                    <span class="prism-field-hint">
                                      {t("mcp.oauthRedirectUriHint")}
                                    </span>
                                  </div>

                                  <div class="prism-eco-grid">
                                    <label class="prism-field">
                                      <span class="prism-field-label">
                                        {t("mcp.oauthClientIdLabel")}
                                      </span>
                                      <input
                                        type="text"
                                        class="prism-input prism-input-mono"
                                        placeholder={t("mcp.oauthClientIdPh")}
                                        value={mcpDraft.oauthClientId}
                                        onInput={(e) =>
                                          setMcpDraft({
                                            ...mcpDraft,
                                            oauthClientId: (e.currentTarget as HTMLInputElement)
                                              .value,
                                          })
                                        }
                                      />
                                    </label>

                                    <label class="prism-field">
                                      <span class="prism-field-label">
                                        {t("mcp.oauthScopesLabel")}
                                      </span>
                                      <input
                                        type="text"
                                        class="prism-input prism-input-mono"
                                        placeholder={t("mcp.oauthScopesPh")}
                                        value={mcpDraft.oauthScopes}
                                        onInput={(e) =>
                                          setMcpDraft({
                                            ...mcpDraft,
                                            oauthScopes: (e.currentTarget as HTMLInputElement)
                                              .value,
                                          })
                                        }
                                      />
                                    </label>
                                  </div>

                                  <label class="prism-field">
                                    <span class="prism-field-label">
                                      {t("mcp.oauthClientSecretLabel")}
                                    </span>
                                    <div class="prism-key-row">
                                      <input
                                        type="password"
                                        class="prism-input"
                                        placeholder={
                                          mcpDraft.clearOAuthClientSecret
                                            ? t("mcp.oauthClientSecretClearPh")
                                            : mcpDraft.hasExistingOAuthClientSecret
                                              ? t("mcp.oauthClientSecretSavedPh")
                                              : t("mcp.oauthClientSecretPh")
                                        }
                                        value={mcpDraft.oauthClientSecretInput}
                                        onInput={(e) =>
                                          setMcpDraft({
                                            ...mcpDraft,
                                            oauthClientSecretInput: (
                                              e.currentTarget as HTMLInputElement
                                            ).value,
                                            clearOAuthClientSecret: false,
                                          })
                                        }
                                      />
                                      {mcpDraft.hasExistingOAuthClientSecret &&
                                        !mcpDraft.clearOAuthClientSecret && (
                                          <button
                                            type="button"
                                            class="prism-btn-secondary"
                                            onClick={() =>
                                              setMcpDraft({
                                                ...mcpDraft,
                                                oauthClientSecretInput: "",
                                                clearOAuthClientSecret: true,
                                              })
                                            }
                                          >
                                            {t("mcp.oauthRemoveSecret")}
                                          </button>
                                        )}
                                    </div>
                                  </label>

                                  <div class="prism-eco-grid">
                                    <label class="prism-field">
                                      <span class="prism-field-label">
                                        {t("mcp.oauthAuthUrlLabel")}
                                      </span>
                                      <input
                                        type="url"
                                        class="prism-input prism-input-mono"
                                        placeholder="https://provider.com/oauth/authorize"
                                        value={mcpDraft.oauthAuthorizationUrl}
                                        onInput={(e) =>
                                          setMcpDraft({
                                            ...mcpDraft,
                                            oauthAuthorizationUrl: (
                                              e.currentTarget as HTMLInputElement
                                            ).value,
                                          })
                                        }
                                      />
                                    </label>
                                    <label class="prism-field">
                                      <span class="prism-field-label">
                                        {t("mcp.oauthTokenUrlLabel")}
                                      </span>
                                      <input
                                        type="url"
                                        class="prism-input prism-input-mono"
                                        placeholder="https://provider.com/oauth/token"
                                        value={mcpDraft.oauthTokenUrl}
                                        onInput={(e) =>
                                          setMcpDraft({
                                            ...mcpDraft,
                                            oauthTokenUrl: (e.currentTarget as HTMLInputElement)
                                              .value,
                                          })
                                        }
                                      />
                                    </label>
                                  </div>
                                  <span class="prism-field-hint">
                                    {t("mcp.oauthManualUrlsHint")}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })()
                      ) : (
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
                      )}
                      <label class="prism-field">
                        <span class="prism-field-label">{t("mcp.customHeaders")}</span>
                        <textarea
                          class="prism-input prism-input-area prism-input-mono"
                          rows={3}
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
                            class="prism-input prism-input-mono"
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
                            class="prism-input prism-input-mono"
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
                          class="prism-input prism-input-area prism-input-mono"
                          rows={3}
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
                </div>

                <div class="prism-settings-modal-foot">
                  <span class="prism-settings-modal-foot-hint">{t("skills.escHint")}</span>
                  <div class="prism-settings-modal-foot-actions">
                    <button
                      type="button"
                      class="prism-btn-secondary"
                      onClick={() => setMcpDraft(null)}
                    >
                      {t("common.cancel")}
                    </button>
                    {mcpDraft.transport === "http" &&
                    mcpDraft.authMode === "oauth" &&
                    onStartMcpOAuth ? (
                      <>
                        <button type="submit" class="prism-btn-secondary">
                          {t("mcp.saveServerBtn")}
                        </button>
                        <button
                          type="button"
                          class="prism-btn-primary prism-btn-inline-icon"
                          disabled={!mcpDraft.url.trim()}
                          onClick={handleSaveAndStartMcpOAuth}
                        >
                          <ExternalWindowIcon size={13} />
                          <span>
                            {externalServers.find((s) => s.id === mcpDraft.id)?.hasOAuthTokens
                              ? t("mcp.oauthReconnectBtn")
                              : t("mcp.oauthSaveAndSignInBtn")}
                          </span>
                        </button>
                      </>
                    ) : (
                      <button type="submit" class="prism-btn-primary">
                        {t("mcp.saveServerBtn")}
                      </button>
                    )}
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}
      </section>
    );
  }

  // Skills Management Tab (FR-8.5 & Epic 47)
  const isFiltered = skillCategoryFilter !== "all" || normalizedSkillQuery.length > 0;
  const skillsCountText = isFiltered
    ? `${filteredSkills.length} / ${skills.length}`
    : String(filteredSkills.length);
  const pinnedCount = getPinnedRibbonSkills(skills).length;

  return (
    <section class="prism-settings-pane">
      <div class="prism-settings-section" data-setting-id="skills-library">
        <div class="prism-skills-head">
          <span class="prism-section-label">
            {t("skills.sectionTitle", { count: skillsCountText })}
          </span>
          <div class="prism-skills-toolbar-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.txt"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = (e.currentTarget as HTMLInputElement).files?.[0];
                if (!file) return;
                void file.text().then((txt) => {
                  if (txt.trim()) {
                    onImportSkillMarkdown(txt);
                    setImportMdText("");
                    setShowImportBox(false);
                  }
                });
                (e.currentTarget as HTMLInputElement).value = "";
              }}
            />
            <button
              type="button"
              class="prism-btn-secondary prism-btn-compact"
              onClick={() => {
                setSkillEditorState({ open: false, skill: null });
                setShowImportBox(true);
              }}
            >
              {t("skills.importBtn")}
            </button>
            <button
              type="button"
              class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
              title={t("skills.backupTooltip")}
              onClick={onBackupSkillsToNote}
            >
              <NoteIcon size={12} />
              <span>{t("skills.backupBtn")}</span>
            </button>
            {onRestoreSkillsFromNote && (
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
                title={t("skills.restoreTooltip")}
                onClick={onRestoreSkillsFromNote}
              >
                <RefreshIcon size={12} />
                <span>{t("skills.restoreBtn")}</span>
              </button>
            )}
            <button
              type="button"
              class="prism-btn-primary prism-btn-inline-icon prism-btn-compact"
              onClick={openNewSkillDraft}
            >
              <PlusIcon size={13} />
              <span>{t("skills.newSkillBtn")}</span>
            </button>
          </div>
        </div>

        {/* Quick Skill Ribbon Settings Card (FR-47.1) */}
        <div class="prism-appearance-card prism-skill-ribbon-settings-card" data-setting-id="skills-ribbon">
          <div class="prism-index-status-head">
            <div class="prism-index-model-meta">
              <div class="prism-skill-ribbon-settings-title-row">
                <span class="prism-appearance-label">{t("skills.ribbonCardTitle")}</span>
                <span class="prism-cap-pill is-on">
                  {t("skills.ribbonPinnedCount", { count: pinnedCount })}
                </span>
              </div>
              <span class="prism-field-hint">{t("skills.ribbonCardDesc")}</span>
            </div>
            {onSetSkillRibbonVisible && (
              <label class="prism-toggle-inline">
                <span class="prism-toggle-switch is-sm">
                  <input
                    type="checkbox"
                    checked={skillRibbonVisible}
                    onChange={(e) =>
                      onSetSkillRibbonVisible((e.currentTarget as HTMLInputElement).checked)
                    }
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
                <span>{t("skills.ribbonShowLabel")}</span>
              </label>
            )}
          </div>
          {onSetSkillRibbonLayout && (
            <div class="prism-skill-ribbon-layout-row">
              <span class="prism-field-label">{t("skills.ribbonLayoutLabel")}</span>
              <div class="prism-skill-ribbon-layout-pills" role="group" aria-label={t("skills.ribbonLayoutLabel")}>
                <button
                  type="button"
                  class={`prism-chip-btn ${skillRibbonLayout === "scroll" ? "is-active" : ""}`}
                  aria-pressed={skillRibbonLayout === "scroll"}
                  onClick={() => onSetSkillRibbonLayout("scroll")}
                >
                  {t("skills.ribbonLayoutScroll")}
                </button>
                <button
                  type="button"
                  class={`prism-chip-btn ${skillRibbonLayout === "wrap" ? "is-active" : ""}`}
                  aria-pressed={skillRibbonLayout === "wrap"}
                  onClick={() => onSetSkillRibbonLayout("wrap")}
                >
                  {t("skills.ribbonLayoutWrap")}
                </button>
              </div>
            </div>
          )}
        </div>

        {skillBackupNotice && (
          <div class={`prism-test-banner ${skillBackupNotice.ok ? "is-ok" : "is-err"}`}>
            <span>{skillBackupNotice.message}</span>
          </div>
        )}

        <div class="prism-skills-controls">
          <div class="prism-skills-search-wrap">
            <span class="prism-skills-search-icon" aria-hidden="true">
              <SearchIcon size={13} />
            </span>
            <input
              type="text"
              class="prism-skills-search-input"
              aria-label={t("skills.searchAria")}
              placeholder={t("skills.searchPh")}
              value={skillSearchQuery}
              onInput={(e) => setSkillSearchQuery((e.currentTarget as HTMLInputElement).value)}
            />
            {skillSearchQuery && (
              <button
                type="button"
                class="prism-skills-search-clear"
                aria-label={t("common.clear")}
                title={t("common.clear")}
                onClick={() => setSkillSearchQuery("")}
              >
                <CloseIcon size={12} />
              </button>
            )}
          </div>

          <div class="prism-skill-filter-bar" role="tablist" aria-label={t("skills.filterAria")}>
            {SKILL_FILTER_IDS.map((tabId) => {
              const totalCount =
                tabId === "all"
                  ? skills.length
                  : skills.filter(
                      (s) => normalizeSkillCategory(s.category, s.source) === tabId,
                    ).length;
              if (tabId !== "all" && totalCount === 0 && skillCategoryFilter !== tabId) {
                return null;
              }
              const visibleCount =
                tabId === "all"
                  ? searchMatchedSkills.length
                  : searchMatchedSkills.filter(
                      (s) => normalizeSkillCategory(s.category, s.source) === tabId,
                    ).length;
              return (
                <button
                  key={tabId}
                  type="button"
                  role="tab"
                  aria-selected={skillCategoryFilter === tabId}
                  class={`prism-skill-filter-pill ${skillCategoryFilter === tabId ? "is-active" : ""} ${
                    visibleCount === 0 && skillCategoryFilter !== tabId ? "is-zero" : ""
                  }`}
                  onClick={() => setSkillCategoryFilter(tabId)}
                >
                  <span>{getSkillCategoryLabel(tabId, locale)}</span>
                  <span class="prism-skill-filter-count">{visibleCount}</span>
                </button>
              );
            })}
          </div>
        </div>

        {filteredSkills.length === 0 ? (
          <div class="prism-empty-card prism-skills-empty">
            <div class="prism-empty-card-title">{t("skills.noMatchesTitle")}</div>
            <p class="prism-empty-card-sub">{t("skills.noMatchesDesc")}</p>
            {isFiltered && (
              <button
                type="button"
                class="prism-btn-secondary prism-btn-compact"
                onClick={() => {
                  setSkillSearchQuery("");
                  setSkillCategoryFilter("all");
                }}
              >
                {t("skills.clearFiltersBtn")}
              </button>
            )}
          </div>
        ) : (
          <div class="prism-skill-list">
            {filteredSkills.map((skill, idx) => {
              const isEditing = skillEditorState.open && skillEditorState.skill?.id === skill.id;
              const accent = resolveSkillAccentColor(skill);
              const display = getLocalizedSkillDisplay(skill, locale);
              const canReorder = Boolean(onReorderSkills && !isFiltered);
              return (
                <div
                  key={skill.id}
                  data-setting-id={`skill-${skill.id}`}
                  draggable={canReorder}
                  style={{ "--prism-skill-accent": accent } as Record<string, string>}
                  class={`prism-skill-card ${skill.enabled ? "" : "is-disabled"} ${
                    skill.pinnedToRibbon ? "is-pinned-card" : ""
                  } ${isEditing ? "is-editing" : ""} ${
                    draggingSkillId === skill.id ? "is-dragging" : ""
                  } ${dragOverSkillId === skill.id ? "is-drag-over" : ""}`}
                  onDragStart={(e) => {
                    if (!canReorder) return;
                    setDraggingSkillId(skill.id);
                    e.dataTransfer?.setData("text/plain", skill.id);
                  }}
                  onDragOver={(e) => {
                    if (!canReorder || !draggingSkillId || draggingSkillId === skill.id) return;
                    e.preventDefault();
                    setDragOverSkillId(skill.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverSkillId === skill.id) setDragOverSkillId(null);
                  }}
                  onDrop={(e) => {
                    if (!canReorder) return;
                    e.preventDefault();
                    const srcId = draggingSkillId || e.dataTransfer?.getData("text/plain") || "";
                    handleDropReorderSkill(srcId, skill.id);
                  }}
                  onDragEnd={() => {
                    setDraggingSkillId(null);
                    setDragOverSkillId(null);
                  }}
                  onDblClick={(e) => {
                    const target = e.target as HTMLElement | null;
                    if (target?.closest("button, input, label, a")) return;
                    openEditSkillDraft(skill);
                  }}
                >
                  <div class="prism-skill-card-head">
                    <div class="prism-skill-title-group">
                      <span
                        class="prism-skill-icon"
                        style={{ color: accent, borderColor: accent }}
                        aria-hidden="true"
                      >
                        <SparklesIcon size={13} />
                      </span>
                      <span class="prism-skill-title">{display.name}</span>
                      <code class="prism-skill-trig-code">{skill.trigger}</code>
                    </div>

                    <div class="prism-skill-actions">
                      {canReorder && (
                        <>
                          <button
                            type="button"
                            class="prism-btn-mini"
                            disabled={idx === 0}
                            title={t("skills.moveUpTooltip")}
                            aria-label={t("skills.moveUpTooltip")}
                            onClick={() => handleMoveSkillOrder(skill.id, -1)}
                          >
                            <ChevronUpIcon size={11} />
                          </button>
                          <button
                            type="button"
                            class="prism-btn-mini"
                            disabled={idx === filteredSkills.length - 1}
                            title={t("skills.moveDownTooltip")}
                            aria-label={t("skills.moveDownTooltip")}
                            onClick={() => handleMoveSkillOrder(skill.id, 1)}
                          >
                            <ChevronDownIcon size={11} />
                          </button>
                        </>
                      )}
                      {onToggleSkillPin && (
                        <button
                          type="button"
                          class={`prism-btn-mini prism-skill-pin-btn ${skill.pinnedToRibbon ? "is-pinned" : ""}`}
                          title={
                            skill.pinnedToRibbon
                              ? t("skills.unpinTooltip")
                              : t("skills.pinTooltip")
                          }
                          aria-label={
                            skill.pinnedToRibbon
                              ? t("skills.unpinTooltip")
                              : t("skills.pinTooltip")
                          }
                          aria-pressed={Boolean(skill.pinnedToRibbon)}
                          onClick={() => onToggleSkillPin(skill.id, !skill.pinnedToRibbon)}
                        >
                          <PinIcon size={11} filled={Boolean(skill.pinnedToRibbon)} />
                        </button>
                      )}
                      <button
                        type="button"
                        class="prism-btn-mini prism-btn-inline-icon prism-skill-edit-btn"
                        title={t("skills.editTooltip")}
                        onClick={() => openEditSkillDraft(skill)}
                      >
                        <EditIcon size={11} />
                        <span>{t("common.edit")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-btn-mini"
                        title={t("skills.exportTooltip")}
                        aria-label={t("skills.exportTooltip")}
                        onClick={() => onExportSkillMarkdown?.(skill.id)}
                      >
                        <DownloadIcon size={12} />
                      </button>
                      {skill.source === "user" && (
                        <button
                          type="button"
                          class="prism-btn-mini is-danger"
                          title={t("skills.deleteTooltip")}
                          aria-label={t("skills.deleteTooltip")}
                          onClick={() => onDeleteSkill(skill.id)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      )}
                      <span class="prism-skill-action-sep" aria-hidden="true" />
                      <label class="prism-toggle-inline" title={t("skills.toggleTooltip")}>
                        <span class="prism-toggle-switch is-sm">
                          <input
                            type="checkbox"
                            aria-label={`${display.name} — ${t("skills.toggleTooltip")}`}
                            checked={skill.enabled}
                            onChange={(e) =>
                              onToggleSkill(skill.id, (e.currentTarget as HTMLInputElement).checked)
                            }
                          />
                          <span class="prism-toggle-track" aria-hidden="true" />
                        </span>
                      </label>
                    </div>
                  </div>

                  {display.description && <p class="prism-skill-desc">{display.description}</p>}

                  <div class="prism-skill-meta">
                    <span class="prism-skill-pill">
                      {getSkillCategoryLabel(
                        normalizeSkillCategory(skill.category, skill.source),
                        locale,
                      )}
                    </span>
                    <span
                      class={`prism-skill-pill ${skill.source === "user" ? "is-custom" : ""}`}
                    >
                      {skill.source === "builtin" ? t("common.builtin") : t("common.custom")}
                    </span>
                    {skill.pinnedToRibbon && (
                      <span class="prism-skill-pill is-pinned">
                        {t("skills.pinnedBadge")}
                      </span>
                    )}
                    {typeof skill.position === "number" && (
                      <span class="prism-skill-pill">
                        {t("skills.positionBadge", { pos: skill.position })}
                      </span>
                    )}
                    {skill.isolated && (
                      <span class="prism-skill-pill is-isolated">
                        {t("skills.isolatedBadge")}
                      </span>
                    )}
                    {skill.autoTrigger && (
                      <span class="prism-skill-pill is-autotrigger" title={skill.autoTrigger}>
                        {t("skills.autoTriggerBadge")}
                      </span>
                    )}
                    {skill.outputMode === "note_insert" && (
                      <span class="prism-skill-pill is-output">
                        {t("skills.outputNoteInsertBadge")}
                      </span>
                    )}
                    {skill.outputMode === "note_replace" && (
                      <span class="prism-skill-pill is-output">
                        {t("skills.outputNoteReplaceBadge")}
                      </span>
                    )}
                    {skill.disableTools ? (
                      <span class="prism-skill-pill is-notools">{t("skills.noToolsBadge")}</span>
                    ) : (
                      skill.allowedTools?.map((toolName) => (
                        <span key={toolName} class="prism-skill-pill is-tool">
                          {toolName}
                        </span>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showImportBox && (
        <div
          class="prism-settings-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowImportBox(false);
          }}
        >
          <div
            class="prism-settings-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="prism-skill-import-title"
          >
            <div class="prism-settings-modal-head">
              <div class="prism-settings-modal-head-main">
                <span class="prism-settings-modal-icon" aria-hidden="true">
                  <NoteIcon size={14} />
                </span>
                <h2 id="prism-skill-import-title" class="prism-settings-modal-title">
                  {t("skills.importModalTitle")}
                </h2>
              </div>
              <button
                type="button"
                class="prism-settings-modal-close"
                aria-label={t("common.close")}
                onClick={() => setShowImportBox(false)}
              >
                <CloseIcon size={15} />
              </button>
            </div>

            <div class="prism-settings-modal-body">
              <span class="prism-field-hint">{t("skills.importHint")}</span>
              <textarea
                ref={importTextareaRef}
                class="prism-input prism-input-area prism-input-mono prism-skill-instructions-area"
                rows={10}
                placeholder={`---\nname: "Statistical Rigor Audit"\ntrigger: /stats-audit\ndescription: "Check sample sizes, p-values, and confidence intervals."\nallowed-tools: [read_paper_pages]\n---\n\nInspect every statistical test reported in the paper...`}
                value={importMdText}
                onInput={(e) => setImportMdText((e.currentTarget as HTMLTextAreaElement).value)}
              />
            </div>

            <div class="prism-settings-modal-foot">
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => fileInputRef.current?.click()}
              >
                {t("skills.chooseFileBtn")}
              </button>
              <div class="prism-settings-modal-foot-actions">
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => setShowImportBox(false)}
                >
                  {t("common.cancel")}
                </button>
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
              </div>
            </div>
          </div>
        </div>
      )}

      {skillEditorState.open && (
        <SkillEditorModal
          skill={skillEditorState.skill}
          platform={platform}
          onClose={() => setSkillEditorState({ open: false, skill: null })}
          onSave={(saved) => {
            onSaveSkill(saved);
            setSkillEditorState({ open: false, skill: null });
          }}
          onSaveAndRun={
            onSaveAndRunSkill
              ? (saved) => {
                  onSaveAndRunSkill(saved);
                  setSkillEditorState({ open: false, skill: null });
                }
              : undefined
          }
        />
      )}
    </section>
  );
}
