/**
 * Secret-Free Portable Settings Backup & Restore Engine (Epic 13: FR-13.3 & NFR-6).
 * Strictly strips ALL API keys, MCP auth tokens, secret-looking custom headers, and secret
 * environment variables before export, and performs conflict-safe preview & merge on import.
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 */

import { sanitizeAgentApprovalPolicy, VALID_MCP_SAFETY_POLICIES } from "./agentApproval";
import { sanitizeSendWhileStreamingMode } from "./chat/messageQueue";
import { sanitizeUiLocalePreference, type UiLocalePreference } from "./i18n";
import { sanitizeLibraryActionsConfig } from "./libraryActions";
import { sanitizePinnedModels } from "./pinnedModels";
import { sanitizeResearchPersonaConfig } from "./persona";
import { sanitizePrivacyGuardConfig } from "./privacyGuard";
import {
  sanitizeMaxOutputTokens,
  sanitizeTemperature,
  sanitizeTopP,
} from "./sampling";
import { stripUrlSecrets } from "./redact";
import {
  clampAutoCompactThresholdPct,
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  normalizeBaseUrl,
  PROVIDER_CATEGORY_PRESETS,
  resolveApiStyle,
  sanitizeAddedModels,
  sanitizeHiddenModels,
  sanitizeModelContextWindows,
} from "./providers/catalog";
import { encodeTaskRouteValue, parseTaskRouteValue } from "./providers/routing";
import {
  normalizeSkillColor,
  normalizeSkillOutputMode,
  normalizeSkillPosition,
  validateAutoTriggerRule,
} from "./skills";
import { clampMonthlySpendAlertUsd } from "./spendTracker";
import { sanitizeStarterPrompts } from "./starterPrompts";
import { sanitizeTagTaxonomyConfig } from "./tagTaxonomy";
import { sanitizeWebAiHandoffConfig } from "./webAiHandoff";
import type {
  AgentApprovalPolicyConfig,
  ExternalMcpServerConfig,
  InboundMcpMode,
  LibraryContextActionsConfig,
  McpSafetyPolicy,
  PinnedModelRoute,
  PrismSkill,
  PrivacyGuardConfig,
  ProviderCategory,
  ProviderProfile,
  ReasoningEffort,
  ResearchPersonaConfig,
  SendWhileStreamingMode,
  SettingsBackupImportPreview,
  SkillRibbonLayout,
  StarterPromptItem,
  StorageMode,
  TagTaxonomyConfig,
  TaskRole,
  TaskRoutingConfig,
  WebAiHandoffConfig,
} from "./types";
import { normalizeShortcutSpec } from "./uiHelpers";

export const SETTINGS_BACKUP_SCHEMA_VERSION = 1;

const SECRET_HEADER_NAME_REGEX =
  /^(authorization|proxy-authorization|x-api-key|api-key|apikey|x-api-token|x-auth-token|x-goog-api-key|x-subscription-token|anthropic-api-key|openai-api-key|cookie|set-cookie|x-secret|x-access-token)$/i;

const SECRET_VALUE_PREFIX_REGEX =
  /^(bearer\s+|basic\s+|sk-[a-z0-9_-]{8,}|sk-ant-[a-z0-9_-]{8,}|aiza[a-z0-9_-]{12,}|gsk_[a-z0-9_-]{12,}|hf_[a-z0-9_-]{12,}|gh[po]_[a-z0-9]{12,}|github_pat_[a-z0-9_]{16,}|xox[baprs]-[a-z0-9-]{8,}|tvly-[a-z0-9_-]{8,}|bsa[a-z0-9_-]{8,})/i;

const SECRET_ENV_NAME_REGEX = /(api[_-]?key|token|secret|password|passwd|auth|credential|private[_-]?key)/i;

const VALID_CATEGORIES = new Set<ProviderCategory>(["openai", "claude", "google", "other"]);
const VALID_EFFORTS = new Set<ReasoningEffort>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
const VALID_ROLES: TaskRole[] = ["chat", "fast", "vision", "image_generation", "embedding"];
const VALID_INBOUND_MODES = new Set<InboundMcpMode>([
  "disabled",
  "read-only",
  "additive",
  "ask-for-approval",
]);
const VALID_MCP_POLICIES = new Set<McpSafetyPolicy>(VALID_MCP_SAFETY_POLICIES);

export function stripSecretHeaders(
  headers?: Record<string, string>,
): Record<string, string> | undefined {
  if (!headers || typeof headers !== "object") return undefined;
  const cleaned: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    const key = rawKey.trim();
    const val = typeof rawVal === "string" ? rawVal.trim() : "";
    if (!key || !val) continue;
    if (SECRET_HEADER_NAME_REGEX.test(key) || SECRET_VALUE_PREFIX_REGEX.test(val)) {
      continue;
    }
    cleaned[key] = val;
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export function stripSecretEnv(
  env?: Record<string, string>,
): Record<string, string> | undefined {
  if (!env || typeof env !== "object") return undefined;
  const cleaned: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(env)) {
    const key = rawKey.trim();
    const val = typeof rawVal === "string" ? rawVal : "";
    if (!key) continue;
    if (SECRET_ENV_NAME_REGEX.test(key) || SECRET_VALUE_PREFIX_REGEX.test(val.trim())) {
      continue;
    }
    cleaned[key] = val;
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export function sanitizeProviderForBackup(raw: unknown): ProviderProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const category: ProviderCategory = VALID_CATEGORIES.has(obj.category as ProviderCategory)
    ? (obj.category as ProviderCategory)
    : "other";
  const preset = PROVIDER_CATEGORY_PRESETS[category];
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim().slice(0, 80) : "";
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 80) : preset.defaultName;
  const model = typeof obj.model === "string" && obj.model.trim() ? obj.model.trim().slice(0, 120) : preset.defaultModel;
  const apiStyle = resolveApiStyle(
    category,
    obj.apiStyle === "openai" || obj.apiStyle === "claude" || obj.apiStyle === "google"
      ? obj.apiStyle
      : undefined,
  );
  const baseUrl = stripUrlSecrets(
    normalizeBaseUrl(
      typeof obj.baseUrl === "string" ? obj.baseUrl : preset.defaultBaseUrl,
      category,
    ),
  );

  let capabilitiesOverride: ProviderProfile["capabilitiesOverride"];
  if (obj.capabilitiesOverride && typeof obj.capabilitiesOverride === "object") {
    const co = obj.capabilitiesOverride as Record<string, unknown>;
    const cleanCo: NonNullable<ProviderProfile["capabilitiesOverride"]> = {};
    if (typeof co.contextWindow === "number" && Number.isFinite(co.contextWindow) && co.contextWindow >= 2048) {
      cleanCo.contextWindow = Math.round(co.contextWindow);
    }
    if (typeof co.supportsVision === "boolean") cleanCo.supportsVision = co.supportsVision;
    if (typeof co.supportsImageOutput === "boolean") cleanCo.supportsImageOutput = co.supportsImageOutput;
    if (typeof co.supportsTools === "boolean") cleanCo.supportsTools = co.supportsTools;
    if (typeof co.isEmbeddingModel === "boolean") cleanCo.isEmbeddingModel = co.isEmbeddingModel;
    if (Object.keys(cleanCo).length > 0) capabilitiesOverride = cleanCo;
  }

  let reasoningEffortsOverride: ReasoningEffort[] | undefined;
  if (Array.isArray(obj.reasoningEffortsOverride)) {
    const valid = obj.reasoningEffortsOverride.filter((e): e is ReasoningEffort =>
      VALID_EFFORTS.has(e as ReasoningEffort),
    );
    if (valid.length > 0) reasoningEffortsOverride = valid;
  }

  return {
    id: id || `imported-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "provider"}`,
    name,
    category,
    apiStyle,
    baseUrl,
    model,
    apiKeyRequired:
      typeof obj.apiKeyRequired === "boolean" ? obj.apiKeyRequired : preset.apiKeyRequired,
    maxContextTokens:
      typeof obj.maxContextTokens === "number" && obj.maxContextTokens >= 2048
        ? Math.round(obj.maxContextTokens)
        : undefined,
    ...(sanitizeTemperature(obj.temperature) !== undefined
      ? { temperature: sanitizeTemperature(obj.temperature) }
      : {}),
    ...(sanitizeTopP(obj.topP) !== undefined ? { topP: sanitizeTopP(obj.topP) } : {}),
    ...(sanitizeMaxOutputTokens(obj.maxOutputTokens) !== undefined
      ? { maxOutputTokens: sanitizeMaxOutputTokens(obj.maxOutputTokens) }
      : {}),
    customHeaders: stripSecretHeaders(obj.customHeaders as Record<string, string> | undefined),
    reasoningEffortsOverride,
    capabilitiesOverride,
    modelContextWindows: sanitizeModelContextWindows(obj.modelContextWindows),
    addedModels: sanitizeAddedModels(obj.addedModels),
    hiddenModels: sanitizeHiddenModels(obj.hiddenModels),
  };
}

function sanitizeMcpServerForBackup(raw: unknown): ExternalMcpServerConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim().slice(0, 80) : "";
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 80) : "";
  if (!id || !name) return null;
  const transport = obj.transport === "stdio" ? "stdio" : "http";
  const safetyPolicy: McpSafetyPolicy = VALID_MCP_POLICIES.has(obj.safetyPolicy as McpSafetyPolicy)
    ? (obj.safetyPolicy as McpSafetyPolicy)
    : "ask";
  const authMode = obj.authMode === "oauth" ? "oauth" : obj.authMode === "token" ? "token" : undefined;
  const oauthClientId =
    transport === "http" && typeof obj.oauthClientId === "string" && obj.oauthClientId.trim()
      ? obj.oauthClientId.trim().slice(0, 200)
      : undefined;
  const oauthScopes =
    transport === "http" && typeof obj.oauthScopes === "string" && obj.oauthScopes.trim()
      ? obj.oauthScopes.trim().slice(0, 400)
      : undefined;
  const oauthAuthorizationUrl =
    transport === "http" &&
    typeof obj.oauthAuthorizationUrl === "string" &&
    obj.oauthAuthorizationUrl.trim()
      ? stripUrlSecrets(obj.oauthAuthorizationUrl.trim())
      : undefined;
  const oauthTokenUrl =
    transport === "http" && typeof obj.oauthTokenUrl === "string" && obj.oauthTokenUrl.trim()
      ? stripUrlSecrets(obj.oauthTokenUrl.trim())
      : undefined;

  return {
    id,
    name,
    transport,
    enabled: obj.enabled !== false,
    safetyPolicy,
    url: typeof obj.url === "string" && obj.url.trim() ? stripUrlSecrets(obj.url.trim()) : undefined,
    customHeaders: stripSecretHeaders(obj.customHeaders as Record<string, string> | undefined),
    ...(transport === "http" && authMode ? { authMode } : {}),
    ...(oauthClientId ? { oauthClientId } : {}),
    ...(oauthScopes ? { oauthScopes } : {}),
    ...(oauthAuthorizationUrl ? { oauthAuthorizationUrl } : {}),
    ...(oauthTokenUrl ? { oauthTokenUrl } : {}),
    command: typeof obj.command === "string" && obj.command.trim() ? obj.command.trim() : undefined,
    args: Array.isArray(obj.args) ? obj.args.map(String).filter(Boolean) : undefined,
    env: stripSecretEnv(obj.env as Record<string, string> | undefined),
  };
}

function sanitizeSkillForBackup(raw: unknown): PrismSkill | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "";
  const slug = typeof obj.slug === "string" && obj.slug.trim() ? obj.slug.trim() : "";
  const trigger = typeof obj.trigger === "string" && obj.trigger.trim() ? obj.trigger.trim() : "";
  const instructions = typeof obj.instructions === "string" ? obj.instructions.trim() : "";
  if (!id || !name || !slug || !trigger || !instructions) return null;

  const color = normalizeSkillColor(obj.color);
  const position = normalizeSkillPosition(obj.position);
  const outputMode = normalizeSkillOutputMode(obj.outputMode);
  const validatedTrigger =
    typeof obj.autoTrigger === "string" ? validateAutoTriggerRule(obj.autoTrigger) : null;
  const autoTrigger =
    validatedTrigger && validatedTrigger.valid && validatedTrigger.kind !== "none"
      ? validatedTrigger.normalized
      : undefined;

  return {
    id,
    name,
    slug,
    trigger: trigger.startsWith("/") ? trigger : `/${trigger}`,
    category: typeof obj.category === "string" ? (obj.category as PrismSkill["category"]) : "custom",
    description: typeof obj.description === "string" ? obj.description.trim() : "",
    instructions,
    allowedTools: Array.isArray(obj.allowedTools)
      ? obj.allowedTools.filter((t): t is string => typeof t === "string" && Boolean(t.trim()))
      : undefined,
    ...(obj.disableTools ? { disableTools: true } : {}),
    ...(color ? { color } : {}),
    ...(typeof position === "number" ? { position } : {}),
    ...(obj.pinnedToRibbon === true ? { pinnedToRibbon: true } : {}),
    ...(obj.isolated === true ? { isolated: true } : {}),
    ...(autoTrigger ? { autoTrigger } : {}),
    ...(outputMode && outputMode !== "chat" ? { outputMode } : {}),
    enabled: obj.enabled !== false,
    source: obj.source === "builtin" ? "builtin" : "user",
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
  };
}

export interface PrismSettingsBackup {
  schemaVersion: 1;
  plugin: "zotero-prism";
  exportedAt: string;
  version: string;
  secretFreeGuarantee: true;
  providers: ProviderProfile[];
  activeProviderId: string | null;
  taskRouting: TaskRoutingConfig;
  effortByProvider: Record<string, ReasoningEffort>;
  pinnedModels?: PinnedModelRoute[];
  preferences: {
    storageMode: StorageMode;
    fontSize: number;
    uiFontSize: number;
    toggleShortcut: string;
    maxToolSteps: number;
    showCostEstimates: boolean;
    autoCompactEnabled: boolean;
    autoCompactThresholdPct?: number;
    skillRibbonVisible?: boolean;
    skillRibbonLayout?: SkillRibbonLayout;
    enableItemPaneBrief?: boolean;
    autoGenerateBriefOnSelect?: boolean;
    sendWhileStreamingMode?: SendWhileStreamingMode;
    enableProviderNativeTools: boolean;
    enablePromptCaching: boolean;
    excludeReferencesFromRag?: boolean;
    autoTaskRouting?: boolean;
    uiLocale: UiLocalePreference;
    monthlySpendAlertUsd?: number;
    autoCheckUpdates?: boolean;
    autoErrorReporting?: boolean;
  };
  researchPersona: ResearchPersonaConfig;
  starterPrompts: StarterPromptItem[];
  libraryActions?: LibraryContextActionsConfig;
  tagTaxonomy?: TagTaxonomyConfig;
  privacyGuard?: PrivacyGuardConfig;
  agentApprovalPolicy?: AgentApprovalPolicyConfig;
  ecosystem: {
    inboundMcpMode: InboundMcpMode;
    externalMcpServers: ExternalMcpServerConfig[];
    userSkills: PrismSkill[];
    disabledBuiltinSkillIds: string[];
    webAiHandoff?: WebAiHandoffConfig;
  };
}

export interface BuildSettingsBackupInput {
  version: string;
  providers: ProviderProfile[];
  activeProviderId: string | null;
  taskRouting: TaskRoutingConfig;
  effortByProvider: Record<string, ReasoningEffort>;
  pinnedModels?: PinnedModelRoute[];
  preferences: PrismSettingsBackup["preferences"];
  researchPersona: ResearchPersonaConfig;
  starterPrompts: StarterPromptItem[];
  libraryActions?: LibraryContextActionsConfig;
  tagTaxonomy?: TagTaxonomyConfig;
  privacyGuard?: PrivacyGuardConfig;
  agentApprovalPolicy?: AgentApprovalPolicyConfig;
  inboundMcpMode: InboundMcpMode;
  externalMcpServers: ExternalMcpServerConfig[];
  allSkills: PrismSkill[];
  webAiHandoff?: WebAiHandoffConfig;
  now?: Date;
}

/**
 * Builds a strictly secret-free portable JSON backup object of Prism's configuration (FR-13.3).
 */
export function buildSecretFreeSettingsBackup(
  input: BuildSettingsBackupInput,
): PrismSettingsBackup {
  const providers = input.providers
    .map((p) => sanitizeProviderForBackup(p))
    .filter((p): p is ProviderProfile => p !== null);

  const validProviderIds = new Set(providers.map((p) => p.id));
  const taskRouting: TaskRoutingConfig = {};
  for (const role of VALID_ROLES) {
    const target = parseTaskRouteValue(input.taskRouting[role]);
    if (target && validProviderIds.has(target.profileId)) {
      taskRouting[role] = encodeTaskRouteValue(target.profileId, target.model);
    }
  }

  const effortByProvider: Record<string, ReasoningEffort> = {};
  for (const [pid, eff] of Object.entries(input.effortByProvider ?? {})) {
    if (validProviderIds.has(pid) && VALID_EFFORTS.has(eff)) {
      effortByProvider[pid] = eff;
    }
  }

  const externalMcpServers = input.externalMcpServers
    .map((s) => sanitizeMcpServerForBackup(s))
    .filter((s): s is ExternalMcpServerConfig => s !== null);

  const userSkills = input.allSkills
    .filter((s) => s.source === "user")
    .map((s) => sanitizeSkillForBackup(s))
    .filter((s): s is PrismSkill => s !== null);

  const disabledBuiltinSkillIds = input.allSkills
    .filter((s) => s.source === "builtin" && !s.enabled)
    .map((s) => s.id);

  return {
    schemaVersion: SETTINGS_BACKUP_SCHEMA_VERSION,
    plugin: "zotero-prism",
    exportedAt: (input.now ?? new Date()).toISOString(),
    version: input.version || "1.0.0",
    secretFreeGuarantee: true,
    providers,
    activeProviderId:
      input.activeProviderId && validProviderIds.has(input.activeProviderId)
        ? input.activeProviderId
        : (providers[0]?.id ?? null),
    taskRouting,
    effortByProvider,
    ...(input.pinnedModels && input.pinnedModels.length > 0
      ? {
          pinnedModels: sanitizePinnedModels(input.pinnedModels).filter((m) =>
            validProviderIds.has(m.providerId),
          ),
        }
      : {}),
    preferences: {
      storageMode: input.preferences.storageMode === "note" ? "note" : "attachment",
      fontSize: clampFontSize(input.preferences.fontSize),
      uiFontSize: clampUiFontSize(input.preferences.uiFontSize),
      toggleShortcut: normalizeShortcutSpec(input.preferences.toggleShortcut),
      maxToolSteps: clampMaxToolSteps(input.preferences.maxToolSteps),
      showCostEstimates: Boolean(input.preferences.showCostEstimates),
      autoCompactEnabled: input.preferences.autoCompactEnabled !== false,
      autoCompactThresholdPct: clampAutoCompactThresholdPct(
        input.preferences.autoCompactThresholdPct,
      ),
      skillRibbonVisible: input.preferences.skillRibbonVisible !== false,
      skillRibbonLayout: input.preferences.skillRibbonLayout === "wrap" ? "wrap" : "scroll",
      enableItemPaneBrief: input.preferences.enableItemPaneBrief !== false,
      autoGenerateBriefOnSelect: input.preferences.autoGenerateBriefOnSelect === true,
      sendWhileStreamingMode: sanitizeSendWhileStreamingMode(
        input.preferences.sendWhileStreamingMode,
      ),
      enableProviderNativeTools: input.preferences.enableProviderNativeTools !== false,
      enablePromptCaching: input.preferences.enablePromptCaching !== false,
      excludeReferencesFromRag: input.preferences.excludeReferencesFromRag !== false,
      autoTaskRouting: input.preferences.autoTaskRouting !== false,
      uiLocale: sanitizeUiLocalePreference(input.preferences.uiLocale),
      monthlySpendAlertUsd: clampMonthlySpendAlertUsd(input.preferences.monthlySpendAlertUsd),
      autoCheckUpdates: Boolean(input.preferences.autoCheckUpdates),
      autoErrorReporting: input.preferences.autoErrorReporting !== false,
    },
    researchPersona: sanitizeResearchPersonaConfig(input.researchPersona),
    starterPrompts: sanitizeStarterPrompts(input.starterPrompts),
    libraryActions: input.libraryActions
      ? sanitizeLibraryActionsConfig(input.libraryActions)
      : undefined,
    tagTaxonomy: input.tagTaxonomy
      ? sanitizeTagTaxonomyConfig(input.tagTaxonomy)
      : undefined,
    privacyGuard: input.privacyGuard
      ? sanitizePrivacyGuardConfig(input.privacyGuard)
      : undefined,
    agentApprovalPolicy: input.agentApprovalPolicy
      ? sanitizeAgentApprovalPolicy(input.agentApprovalPolicy)
      : undefined,
    ecosystem: {
      inboundMcpMode: VALID_INBOUND_MODES.has(input.inboundMcpMode)
        ? input.inboundMcpMode
        : "disabled",
      externalMcpServers,
      userSkills,
      disabledBuiltinSkillIds,
      ...(input.webAiHandoff
        ? { webAiHandoff: sanitizeWebAiHandoffConfig(input.webAiHandoff) }
        : {}),
    },
  };
}

/**
 * Parses and sanitizes an imported settings backup JSON string.
 */
export function parseSettingsBackup(
  rawJson: string,
): { ok: true; backup: PrismSettingsBackup } | { ok: false; error: string } {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: "Backup file is empty." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: "Invalid JSON syntax in backup file." };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "Backup file must contain a JSON object." };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.plugin !== "zotero-prism" || obj.schemaVersion !== SETTINGS_BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: "Unrecognized backup format (expected zotero-prism schemaVersion 1).",
    };
  }

  const rawProviders = Array.isArray(obj.providers) ? obj.providers : [];
  const providers = rawProviders
    .map((p) => sanitizeProviderForBackup(p))
    .filter((p): p is ProviderProfile => p !== null);

  const validProviderIds = new Set(providers.map((p) => p.id));
  const rawRouting =
    obj.taskRouting && typeof obj.taskRouting === "object"
      ? (obj.taskRouting as Record<string, unknown>)
      : {};
  const taskRouting: TaskRoutingConfig = {};
  for (const role of VALID_ROLES) {
    const rawVal = rawRouting[role];
    if (typeof rawVal !== "string") continue;
    const target = parseTaskRouteValue(rawVal);
    if (target && validProviderIds.has(target.profileId)) {
      taskRouting[role] = encodeTaskRouteValue(target.profileId, target.model);
    }
  }

  const rawEfforts =
    obj.effortByProvider && typeof obj.effortByProvider === "object"
      ? (obj.effortByProvider as Record<string, unknown>)
      : {};
  const effortByProvider: Record<string, ReasoningEffort> = {};
  for (const [pid, eff] of Object.entries(rawEfforts)) {
    if (validProviderIds.has(pid) && VALID_EFFORTS.has(eff as ReasoningEffort)) {
      effortByProvider[pid] = eff as ReasoningEffort;
    }
  }

  const rawPrefs =
    obj.preferences && typeof obj.preferences === "object"
      ? (obj.preferences as Record<string, unknown>)
      : {};
  const rawEco =
    obj.ecosystem && typeof obj.ecosystem === "object"
      ? (obj.ecosystem as Record<string, unknown>)
      : {};

  const externalMcpServers = (
    Array.isArray(rawEco.externalMcpServers) ? rawEco.externalMcpServers : []
  )
    .map((s) => sanitizeMcpServerForBackup(s))
    .filter((s): s is ExternalMcpServerConfig => s !== null);

  const userSkills = (Array.isArray(rawEco.userSkills) ? rawEco.userSkills : [])
    .map((s) => sanitizeSkillForBackup(s))
    .filter((s): s is PrismSkill => s !== null);

  const disabledBuiltinSkillIds = Array.isArray(rawEco.disabledBuiltinSkillIds)
    ? rawEco.disabledBuiltinSkillIds.filter((s): s is string => typeof s === "string" && Boolean(s.trim()))
    : [];

  return {
    ok: true,
    backup: {
      schemaVersion: 1,
      plugin: "zotero-prism",
      exportedAt: typeof obj.exportedAt === "string" ? obj.exportedAt : new Date().toISOString(),
      version: typeof obj.version === "string" ? obj.version : "1.0.0",
      secretFreeGuarantee: true,
      providers,
      activeProviderId:
        typeof obj.activeProviderId === "string" && validProviderIds.has(obj.activeProviderId)
          ? obj.activeProviderId
          : (providers[0]?.id ?? null),
      taskRouting,
      effortByProvider,
      ...(Array.isArray(obj.pinnedModels)
        ? {
            pinnedModels: sanitizePinnedModels(obj.pinnedModels).filter((m) =>
              validProviderIds.has(m.providerId),
            ),
          }
        : {}),
      preferences: {
        storageMode: rawPrefs.storageMode === "note" ? "note" : "attachment",
        fontSize: clampFontSize(typeof rawPrefs.fontSize === "number" ? rawPrefs.fontSize : 13),
        uiFontSize: clampUiFontSize(
          typeof rawPrefs.uiFontSize === "number" ? rawPrefs.uiFontSize : 13,
        ),
        toggleShortcut: normalizeShortcutSpec(
          typeof rawPrefs.toggleShortcut === "string" ? rawPrefs.toggleShortcut : undefined,
        ),
        maxToolSteps: clampMaxToolSteps(
          typeof rawPrefs.maxToolSteps === "number" ? rawPrefs.maxToolSteps : 6,
        ),
        showCostEstimates: rawPrefs.showCostEstimates !== false,
        autoCompactEnabled: rawPrefs.autoCompactEnabled !== false,
        autoCompactThresholdPct: clampAutoCompactThresholdPct(rawPrefs.autoCompactThresholdPct),
        skillRibbonVisible: rawPrefs.skillRibbonVisible !== false,
        skillRibbonLayout: rawPrefs.skillRibbonLayout === "wrap" ? "wrap" : "scroll",
        enableItemPaneBrief: rawPrefs.enableItemPaneBrief !== false,
        autoGenerateBriefOnSelect: rawPrefs.autoGenerateBriefOnSelect === true,
        sendWhileStreamingMode: sanitizeSendWhileStreamingMode(rawPrefs.sendWhileStreamingMode),
        enableProviderNativeTools: rawPrefs.enableProviderNativeTools !== false,
        enablePromptCaching: rawPrefs.enablePromptCaching !== false,
        excludeReferencesFromRag: rawPrefs.excludeReferencesFromRag !== false,
        autoTaskRouting: rawPrefs.autoTaskRouting !== false,
        uiLocale: sanitizeUiLocalePreference(rawPrefs.uiLocale),
        monthlySpendAlertUsd: clampMonthlySpendAlertUsd(rawPrefs.monthlySpendAlertUsd),
        autoCheckUpdates: rawPrefs.autoCheckUpdates === true,
        autoErrorReporting: rawPrefs.autoErrorReporting !== false,
      },
      researchPersona: sanitizeResearchPersonaConfig(obj.researchPersona),
      starterPrompts: sanitizeStarterPrompts(obj.starterPrompts),
      libraryActions:
        obj.libraryActions && typeof obj.libraryActions === "object"
          ? sanitizeLibraryActionsConfig(obj.libraryActions)
          : undefined,
      tagTaxonomy:
        obj.tagTaxonomy && typeof obj.tagTaxonomy === "object"
          ? sanitizeTagTaxonomyConfig(obj.tagTaxonomy)
          : undefined,
      privacyGuard:
        obj.privacyGuard && typeof obj.privacyGuard === "object"
          ? sanitizePrivacyGuardConfig(obj.privacyGuard)
          : undefined,
      agentApprovalPolicy:
        obj.agentApprovalPolicy && typeof obj.agentApprovalPolicy === "object"
          ? sanitizeAgentApprovalPolicy(obj.agentApprovalPolicy)
          : undefined,
      ecosystem: {
        inboundMcpMode: VALID_INBOUND_MODES.has(rawEco.inboundMcpMode as InboundMcpMode)
          ? (rawEco.inboundMcpMode as InboundMcpMode)
          : "disabled",
        externalMcpServers,
        userSkills,
        disabledBuiltinSkillIds,
        ...(rawEco.webAiHandoff && typeof rawEco.webAiHandoff === "object"
          ? { webAiHandoff: sanitizeWebAiHandoffConfig(rawEco.webAiHandoff) }
          : {}),
      },
    },
  };
}

/**
 * Conflict-safe provider merge:
 * - Matching IDs update metadata in place (preserving local OS-encrypted API keys!).
 * - New profiles are appended with collision-safe IDs.
 */
export function mergeImportedProviders(
  existing: ProviderProfile[],
  imported: ProviderProfile[],
): {
  merged: ProviderProfile[];
  updatedIds: string[];
  addedIds: string[];
  idRemap: Record<string, string>;
} {
  const merged = existing.map((p) => ({ ...p }));
  const byId = new Map(merged.map((p, idx) => [p.id, idx]));
  const updatedIds: string[] = [];
  const addedIds: string[] = [];
  const idRemap: Record<string, string> = {};

  for (const imp of imported) {
    const existingIdx = byId.get(imp.id);
    if (existingIdx !== undefined) {
      merged[existingIdx] = { ...imp };
      updatedIds.push(imp.id);
      idRemap[imp.id] = imp.id;
    } else {
      let safeId = imp.id;
      let counter = 2;
      while (byId.has(safeId)) {
        safeId = `${imp.id}-${counter}`;
        counter += 1;
      }
      const nextProfile: ProviderProfile = { ...imp, id: safeId };
      byId.set(safeId, merged.length);
      merged.push(nextProfile);
      addedIds.push(safeId);
      idRemap[imp.id] = safeId;
    }
  }

  return { merged, updatedIds, addedIds, idRemap };
}

/**
 * Generates a structured preview of what applying a backup file will merge/update so the user
 * can review changes before confirming (FR-13.3).
 */
export function buildSettingsBackupImportPreview(
  backup: PrismSettingsBackup,
  current: {
    existingProviderIds: string[];
    existingProviderIdsWithKeys: string[];
    existingSkillIds: string[];
    existingMcpServerIds: string[];
  },
): SettingsBackupImportPreview {
  const existingIdSet = new Set(current.existingProviderIds);
  const withKeysSet = new Set(current.existingProviderIdsWithKeys);
  const existingSkillSet = new Set(current.existingSkillIds);
  const existingMcpSet = new Set(current.existingMcpServerIds);

  let providersToUpdate = 0;
  let providersToAdd = 0;
  let providersNeedingKeys = 0;

  for (const p of backup.providers) {
    if (existingIdSet.has(p.id)) {
      providersToUpdate += 1;
      if (p.apiKeyRequired !== false && !withKeysSet.has(p.id)) {
        providersNeedingKeys += 1;
      }
    } else {
      providersToAdd += 1;
      if (p.apiKeyRequired !== false) {
        providersNeedingKeys += 1;
      }
    }
  }

  let skillsToAdd = 0;
  let skillsToUpdate = 0;
  for (const s of backup.ecosystem.userSkills) {
    if (existingSkillSet.has(s.id)) skillsToUpdate += 1;
    else skillsToAdd += 1;
  }

  let mcpToAdd = 0;
  let mcpToUpdate = 0;
  for (const m of backup.ecosystem.externalMcpServers) {
    if (existingMcpSet.has(m.id)) mcpToUpdate += 1;
    else mcpToAdd += 1;
  }

  const hasPersona =
    Boolean(backup.researchPersona.globalInstructions.trim()) ||
    Object.keys(backup.researchPersona.collectionInstructions).length > 0 ||
    backup.researchPersona.responseLanguage !== "auto";

  return {
    exportedAt: backup.exportedAt,
    version: backup.version,
    providersToAdd,
    providersToUpdate,
    providersNeedingKeys,
    skillsToAdd,
    skillsToUpdate,
    mcpToAdd,
    mcpToUpdate,
    starterPromptsCount: backup.starterPrompts.length,
    hasPersona,
    uiLocale: backup.preferences.uiLocale,
  };
}
