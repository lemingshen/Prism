import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  NATIVE_SERVER_TOOL_LABELS,
  OTHER_ENDPOINT_TEMPLATES,
  PROVIDER_CATEGORY_ORDER,
  PROVIDER_CATEGORY_PRESETS,
  REASONING_EFFORT_LABELS,
  resolveApiStyle,
  resolveModelCapabilities,
  type OtherEndpointTemplate,
} from "../../core/providers/catalog";
import { TASK_ROLE_META, TASK_ROLE_ORDER } from "../../core/providers/routing";
import type {
  ApiWireStyle,
  ConnectionTestResult,
  ModelCapabilityOverrides,
  ModelsListResult,
  OtherApiStyle,
  ProviderCategory,
  ProviderProfile,
  ProviderProfileSummary,
  ProviderSaveInput,
  ReasoningEffort,
  SemanticIndexStatus,
  StorageMode,
  TaskRoutingConfig,
} from "../../core/types";
import {
  createUuid,
  DEFAULT_TOGGLE_SHORTCUT,
  formatShortcutLabel,
  formatTokenCount,
  normalizeShortcutSpec,
} from "../../core/uiHelpers";
import {
  ArrowLeftIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  PlusIcon,
  PrismIcon,
  RefreshIcon,
  TrashIcon,
  ZapIcon,
} from "./Icons";
import { PrismSelect, type PrismSelectOption } from "./PrismSelect";

export type SettingsSectionTab = "providers" | "routing" | "index" | "mcp" | "skills" | "general";

interface ProviderSettingsProps {
  activeTab: SettingsSectionTab;
  providers: ProviderProfileSummary[];
  activeProviderId: string | null;
  taskRouting: TaskRoutingConfig;
  storageMode: StorageMode;
  fontSize: number;
  uiFontSize?: number;
  toggleShortcut?: string;
  platform?: "mac" | "win" | "linux";
  maxToolSteps: number;
  showCostEstimates: boolean;
  autoCompactEnabled?: boolean;
  enableProviderNativeTools?: boolean;
  providerError: string | null;
  testResults: Record<string, ConnectionTestResult>;
  testingIds: Record<string, boolean>;
  modelsResults: Record<string, ModelsListResult>;
  fetchingModelsIds: Record<string, boolean>;
  semanticIndexStatus?: SemanticIndexStatus | null;
  onSaveProvider: (input: ProviderSaveInput, setActive?: boolean) => void;
  onDeleteProvider: (profileId: string) => void;
  onSelectActive: (profileId: string) => void;
  onTestProvider: (input: ProviderSaveInput) => void;
  onFetchModels: (input: ProviderSaveInput) => void;
  onChangeTaskRouting: (routing: TaskRoutingConfig) => void;
  onChangeStorageMode: (mode: StorageMode) => void;
  onChangeFontSize: (fontSize: number) => void;
  onChangeUiFontSize?: (uiFontSize: number) => void;
  onChangeToggleShortcut?: (shortcut: string) => void;
  onChangeMaxToolSteps: (steps: number) => void;
  onChangeShowCostEstimates: (show: boolean) => void;
  onChangeAutoCompactEnabled?: (enabled: boolean) => void;
  onChangeEnableProviderNativeTools?: (enabled: boolean) => void;
  onOpenRoutingTab?: () => void;
  onRebuildSemanticTier1?: (force?: boolean) => void;
  onIndexCurrentPaperTier2?: (itemKey?: string) => void;
  onIndexCollectionTier2?: (collectionKey: string) => void;
  onClearSemanticIndex?: () => void;
  onCancelSemanticIndex?: () => void;
  onSetAutoIndexTier2OnOpen?: (enabled: boolean) => void;
}

const SHORTCUT_PRESETS = ["Accel+J", "Accel+Shift+P", "Accel+Shift+A", "Alt+P"];

const ALL_EFFORTS: ReasoningEffort[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

const CATEGORY_BADGES: Record<ProviderCategory, { badge: string; summary: string; officialHost: string }> = {
  openai: {
    badge: "OA",
    summary: "Official OpenAI Responses API",
    officialHost: "api.openai.com/v1/responses",
  },
  claude: {
    badge: "CL",
    summary: "Official Anthropic Messages API",
    officialHost: "api.anthropic.com/v1/messages",
  },
  google: {
    badge: "GM",
    summary: "Official Google Gemini API",
    officialHost: "generativelanguage.googleapis.com/v1beta",
  },
  other: {
    badge: "++",
    summary: "OpenAI- or Claude-style · DeepSeek, OpenRouter, Ollama",
    officialHost: "Custom Base URL",
  },
};

interface EditorDraft {
  id: string;
  isNew: boolean;
  name: string;
  category: ProviderCategory;
  apiStyle: ApiWireStyle;
  baseUrl: string;
  model: string;
  apiKeyRequired: boolean;
  apiKeyInput: string;
  clearSavedKey: boolean;
  hasExistingKey: boolean;
  maxContextTokens: string;
  headersText: string;
  useCustomReasoning: boolean;
  reasoningEffortsOverride: ReasoningEffort[];
  useCustomCapabilities: boolean;
  capContextWindow: number;
  capSupportsVision: boolean;
  capSupportsImageOutput: boolean;
  capSupportsTools: boolean;
  capIsEmbeddingModel: boolean;
  showAdvanced: boolean;
}

function serializeHeaders(headers?: Record<string, string>): string {
  if (!headers) return "";
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
}

function parseHeaders(raw: string): Record<string, string> | undefined {
  const result: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key && val) {
      result[key] = val;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function createDraftFromCategory(category: ProviderCategory): EditorDraft {
  const preset = PROVIDER_CATEGORY_PRESETS[category];
  const baseCaps = resolveModelCapabilities(
    category,
    preset.defaultApiStyle,
    "",
    undefined,
    preset.defaultBaseUrl,
  );
  return {
    id: createUuid(),
    isNew: true,
    name: preset.defaultName,
    category,
    apiStyle: preset.defaultApiStyle,
    baseUrl: preset.defaultBaseUrl,
    model: "",
    apiKeyRequired: preset.apiKeyRequired,
    apiKeyInput: "",
    clearSavedKey: false,
    hasExistingKey: false,
    maxContextTokens: "",
    headersText: "",
    useCustomReasoning: false,
    reasoningEffortsOverride: ["off", "low", "medium", "high"],
    useCustomCapabilities: false,
    capContextWindow: baseCaps.contextWindow,
    capSupportsVision: baseCaps.supportsVision,
    capSupportsImageOutput: baseCaps.supportsImageOutput,
    capSupportsTools: baseCaps.supportsTools,
    capIsEmbeddingModel: Boolean(baseCaps.isEmbeddingModel),
    showAdvanced: false,
  };
}

function createDraftFromProfile(profile: ProviderProfileSummary): EditorDraft {
  const override = profile.capabilitiesOverride;
  return {
    id: profile.id,
    isNew: false,
    name: profile.name,
    category: profile.category,
    apiStyle: resolveApiStyle(profile.category, profile.apiStyle),
    baseUrl:
      profile.category === "other"
        ? profile.baseUrl
        : PROVIDER_CATEGORY_PRESETS[profile.category].defaultBaseUrl,
    model: profile.model,
    apiKeyRequired: profile.apiKeyRequired !== false,
    apiKeyInput: "",
    clearSavedKey: false,
    hasExistingKey: profile.hasApiKey,
    maxContextTokens:
      typeof profile.maxContextTokens === "number" && profile.maxContextTokens >= 2048
        ? String(profile.maxContextTokens)
        : "",
    headersText: serializeHeaders(profile.customHeaders),
    useCustomReasoning: Boolean(profile.reasoningEffortsOverride?.length),
    reasoningEffortsOverride: profile.reasoningEffortsOverride ?? ["off", "low", "medium", "high"],
    useCustomCapabilities: Boolean(override && Object.keys(override).length > 0),
    capContextWindow: override?.contextWindow ?? profile.capabilities.contextWindow,
    capSupportsVision: override?.supportsVision ?? profile.capabilities.supportsVision,
    capSupportsImageOutput:
      override?.supportsImageOutput ?? profile.capabilities.supportsImageOutput,
    capSupportsTools: override?.supportsTools ?? profile.capabilities.supportsTools,
    capIsEmbeddingModel:
      override?.isEmbeddingModel ?? Boolean(profile.capabilities.isEmbeddingModel),
    showAdvanced: Boolean(
      profile.customHeaders ||
        profile.reasoningEffortsOverride?.length ||
        (override && Object.keys(override).length > 0),
    ),
  };
}

function draftToCapabilitiesOverride(draft: EditorDraft): ModelCapabilityOverrides | undefined {
  if (!draft.useCustomCapabilities) {
    return undefined;
  }
  return {
    contextWindow: Math.max(2048, Number(draft.capContextWindow) || 128000),
    supportsVision: draft.capSupportsVision,
    supportsImageOutput: draft.capSupportsImageOutput,
    supportsTools: draft.capSupportsTools,
    isEmbeddingModel: draft.capIsEmbeddingModel,
  };
}

function draftToSaveInput(draft: EditorDraft): ProviderSaveInput {
  const apiStyle = resolveApiStyle(draft.category, draft.apiStyle);
  const preset = PROVIDER_CATEGORY_PRESETS[draft.category];
  // Official first-party categories always use their official API endpoint.
  const effectiveBaseUrl =
    draft.category === "other"
      ? draft.baseUrl.trim() || preset.defaultBaseUrl
      : preset.defaultBaseUrl;

  const profile: ProviderProfile = {
    id: draft.id,
    name: draft.name.trim() || preset.defaultName,
    category: draft.category,
    apiStyle,
    baseUrl: effectiveBaseUrl,
    model: draft.model.trim(),
    apiKeyRequired: draft.category === "other" ? draft.apiKeyRequired : true,
    maxContextTokens:
      draft.maxContextTokens.trim() && Number(draft.maxContextTokens) >= 2048
        ? Math.round(Number(draft.maxContextTokens))
        : undefined,
    customHeaders: parseHeaders(draft.headersText),
    reasoningEffortsOverride:
      draft.useCustomReasoning && draft.reasoningEffortsOverride.length > 0
        ? draft.reasoningEffortsOverride
        : undefined,
    capabilitiesOverride: draftToCapabilitiesOverride(draft),
  };

  let apiKey: string | undefined;
  if (draft.apiKeyInput.trim()) {
    apiKey = draft.apiKeyInput.trim();
  } else if (draft.clearSavedKey) {
    apiKey = "";
  }

  return { profile, apiKey };
}

export function ProviderSettings({
  activeTab,
  providers,
  activeProviderId,
  taskRouting,
  storageMode,
  fontSize,
  uiFontSize = 13,
  toggleShortcut = DEFAULT_TOGGLE_SHORTCUT,
  platform = "mac",
  maxToolSteps,
  showCostEstimates,
  providerError,
  testResults,
  testingIds,
  modelsResults,
  fetchingModelsIds,
  onSaveProvider,
  onDeleteProvider,
  onSelectActive,
  onTestProvider,
  onFetchModels,
  onChangeTaskRouting,
  onChangeStorageMode,
  onChangeFontSize,
  onChangeUiFontSize,
  onChangeToggleShortcut,
  onChangeMaxToolSteps,
  onChangeShowCostEstimates,
  autoCompactEnabled = true,
  onChangeAutoCompactEnabled,
  enableProviderNativeTools = true,
  onChangeEnableProviderNativeTools,
  semanticIndexStatus,
  onOpenRoutingTab,
  onRebuildSemanticTier1,
  onIndexCurrentPaperTier2,
  onIndexCollectionTier2,
  onClearSemanticIndex,
  onCancelSemanticIndex,
  onSetAutoIndexTier2OnOpen,
}: ProviderSettingsProps): JSX.Element {
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [selectedIndexCollection, setSelectedIndexCollection] = useState("");
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [showKeyText, setShowKeyText] = useState(false);
  const lastAutoFetchedKeyRef = useRef<string>("");

  // Automatically fetch the 5 most recently published models once the user enters an API key
  useEffect(() => {
    if (!draft) {
      lastAutoFetchedKeyRef.current = "";
      return;
    }
    const key = draft.apiKeyInput.trim();
    const canFetch = key.length >= 12 || (draft.category === "other" && !draft.apiKeyRequired);
    if (!canFetch) return;
    const signature = `${draft.id}:${draft.category}:${draft.baseUrl}:${key}`;
    if (signature === lastAutoFetchedKeyRef.current) return;
    const timer = setTimeout(() => {
      lastAutoFetchedKeyRef.current = signature;
      onFetchModels(draftToSaveInput(draft));
    }, 650);
    return () => clearTimeout(timer);
  }, [draft, onFetchModels]);

  // Auto-select the newest fetched model when the user hasn't picked a model yet
  useEffect(() => {
    if (!draft || draft.model.trim()) return;
    const hasCredentials =
      draft.category === "other" && !draft.apiKeyRequired
        ? Boolean(draft.baseUrl.trim())
        : Boolean(draft.apiKeyInput.trim() || (draft.hasExistingKey && !draft.clearSavedKey));
    if (!hasCredentials) return;
    const fetched = modelsResults[draft.id];
    const firstModel = fetched?.ok ? fetched.models[0] : undefined;
    if (firstModel) {
      setDraft((curr) =>
        curr && curr.id === draft.id && !curr.model.trim() ? { ...curr, model: firstModel } : curr,
      );
    }
  }, [draft, modelsResults]);

  const openNewDraft = (category: ProviderCategory) => {
    setShowKeyText(false);
    setDraft(createDraftFromCategory(category));
  };

  const openEditDraft = (profile: ProviderProfileSummary) => {
    setShowKeyText(false);
    const nextDraft = createDraftFromProfile(profile);
    setDraft(nextDraft);
    // Automatically fetch live SOTA models for providers that already have credentials (or keyless local servers)
    if (
      (profile.hasApiKey || profile.apiKeyRequired === false) &&
      !modelsResults[profile.id] &&
      !fetchingModelsIds[profile.id]
    ) {
      onFetchModels(draftToSaveInput(nextDraft));
    }
  };

  const handleCategoryChange = (category: ProviderCategory) => {
    if (!draft) return;
    const prevPreset = PROVIDER_CATEGORY_PRESETS[draft.category];
    const nextPreset = PROVIDER_CATEGORY_PRESETS[category];
    setDraft({
      ...draft,
      id: draft.isNew ? createUuid() : draft.id,
      category,
      apiStyle: nextPreset.defaultApiStyle,
      name: draft.name === prevPreset.defaultName ? nextPreset.defaultName : draft.name,
      baseUrl: nextPreset.defaultBaseUrl,
      model: draft.isNew ? "" : draft.model,
      apiKeyInput: draft.isNew ? "" : draft.apiKeyInput,
      apiKeyRequired: nextPreset.apiKeyRequired,
    });
  };

  const applyOtherTemplate = (tpl: OtherEndpointTemplate) => {
    if (!draft) return;
    setDraft({
      ...draft,
      name: tpl.label,
      apiStyle: tpl.apiStyle,
      baseUrl: tpl.baseUrl,
      model: draft.isNew ? "" : draft.model,
      apiKeyRequired: tpl.apiKeyRequired,
    });
  };

  const handleSave = (event: Event) => {
    event.preventDefault();
    if (!draft) return;
    const payload = draftToSaveInput(draft);
    onSaveProvider(payload, draft.isNew);
    setDraft(null);
  };

  const toggleOverrideEffort = (effort: ReasoningEffort) => {
    if (!draft) return;
    const exists = draft.reasoningEffortsOverride.includes(effort);
    const next = exists
      ? draft.reasoningEffortsOverride.filter((e) => e !== effort)
      : ALL_EFFORTS.filter((e) => e === effort || draft.reasoningEffortsOverride.includes(e));
    setDraft({ ...draft, reasoningEffortsOverride: next });
  };

  if (activeTab === "providers" && draft) {
    const preset = PROVIDER_CATEGORY_PRESETS[draft.category];
    const badgeMeta = CATEGORY_BADGES[draft.category];
    const apiStyle = resolveApiStyle(draft.category, draft.apiStyle);
    const effectiveBaseUrl =
      draft.category === "other" ? draft.baseUrl : preset.defaultBaseUrl;
    const resolvedCaps = resolveModelCapabilities(
      draft.category,
      apiStyle,
      draft.model,
      draft.useCustomReasoning ? draft.reasoningEffortsOverride : undefined,
      effectiveBaseUrl,
      draftToCapabilitiesOverride(draft),
    );
    const isTesting = Boolean(testingIds[draft.id]);
    const testResult = testResults[draft.id];
    const isFetchingModels = Boolean(fetchingModelsIds[draft.id]);
    const modelsResult = modelsResults[draft.id];
    const hasCredentials =
      draft.category === "other" && !draft.apiKeyRequired
        ? Boolean(draft.baseUrl.trim())
        : Boolean(draft.apiKeyInput.trim() || (draft.hasExistingKey && !draft.clearSavedKey));
    // Initially empty: only show up to the 5 most recently published live models after credentials are provided
    const liveModels = hasCredentials && modelsResult?.ok ? modelsResult.models.slice(0, 5) : [];

    return (
      <section class="prism-editor-surface">
        <div class="prism-editor-topbar">
          <button type="button" class="prism-back-btn" onClick={() => setDraft(null)}>
            <ArrowLeftIcon size={13} />
            <span>All Providers</span>
          </button>
          <span class="prism-editor-heading">
            {draft.isNew ? `Add ${preset.label}` : `Edit ${draft.name}`}
          </span>
        </div>

        <form class="prism-editor-form" onSubmit={handleSave}>
          <div class="prism-form-card">
            <div class="prism-field">
              <span class="prism-field-label">API Series</span>
              <div class="prism-category-tabs" role="tablist">
                {PROVIDER_CATEGORY_ORDER.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={draft.category === cat}
                    class={`prism-category-tab ${draft.category === cat ? "is-active" : ""}`}
                    onClick={() => handleCategoryChange(cat)}
                  >
                    {PROVIDER_CATEGORY_PRESETS[cat].shortLabel}
                  </button>
                ))}
              </div>
            </div>

            {draft.category !== "other" ? (
              <div class="prism-official-endpoint-bar">
                <span class={`prism-cat-badge cat-${draft.category}`}>{badgeMeta.badge}</span>
                <div class="prism-official-endpoint-text">
                  <span class="prism-official-endpoint-title">
                    Official {preset.shortLabel} API Endpoint
                  </span>
                  <span class="prism-official-endpoint-url">{badgeMeta.officialHost}</span>
                </div>
                <span class="prism-official-pill">
                  <span class="prism-official-dot" />
                  Automatic
                </span>
              </div>
            ) : (
              <>
                <div class="prism-field">
                  <span class="prism-field-label">API Wire Style</span>
                  <div class="prism-style-toggle">
                    {(["openai", "claude"] as OtherApiStyle[]).map((style) => (
                      <button
                        key={style}
                        type="button"
                        class={`prism-style-btn ${apiStyle === style ? "is-active" : ""}`}
                        onClick={() => setDraft({ ...draft, apiStyle: style })}
                      >
                        {style === "openai"
                          ? "OpenAI-style (/chat/completions)"
                          : "Claude-style (/messages)"}
                      </button>
                    ))}
                  </div>
                </div>

                <div class="prism-field">
                  <span class="prism-field-label">Quick-fill Popular Endpoints</span>
                  <div class="prism-model-chips">
                    {OTHER_ENDPOINT_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        class="prism-chip-btn"
                        onClick={() => applyOtherTemplate(tpl)}
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label class="prism-field">
                  <span class="prism-field-label">Base URL</span>
                  <input
                    type="url"
                    class="prism-input"
                    value={draft.baseUrl}
                    placeholder="https://api.deepseek.com/v1"
                    onInput={(e) =>
                      setDraft({ ...draft, baseUrl: (e.currentTarget as HTMLInputElement).value })
                    }
                    required
                  />
                </label>
              </>
            )}

            <label class="prism-field">
              <span class="prism-field-label">Profile Name</span>
              <input
                type="text"
                class="prism-input"
                value={draft.name}
                placeholder={preset.defaultName}
                onInput={(e) =>
                  setDraft({ ...draft, name: (e.currentTarget as HTMLInputElement).value })
                }
                required
              />
            </label>

            <label class="prism-field">
              <span class="prism-field-label">
                <span>API Key</span>
                <span class="prism-field-label-badges">
                  {draft.hasExistingKey && !draft.clearSavedKey && (
                    <span class="prism-key-pill is-saved">Saved locally</span>
                  )}
                  {draft.category === "other" && !draft.apiKeyRequired && (
                    <span class="prism-key-pill">Optional (Local)</span>
                  )}
                </span>
              </span>
              <div class="prism-key-row">
                {showKeyText ? (
                  <input
                    type="text"
                    class="prism-input prism-input-mono"
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={
                      draft.hasExistingKey && !draft.clearSavedKey
                        ? "Leave blank to keep existing key"
                        : preset.placeholderKey
                    }
                    value={draft.apiKeyInput}
                    onInput={(e) =>
                      setDraft({
                        ...draft,
                        apiKeyInput: (e.currentTarget as HTMLInputElement).value,
                        clearSavedKey: false,
                      })
                    }
                  />
                ) : (
                  <input
                    type="password"
                    class="prism-input prism-input-mono"
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={
                      draft.hasExistingKey && !draft.clearSavedKey
                        ? "Leave blank to keep existing key"
                        : preset.placeholderKey
                    }
                    value={draft.apiKeyInput}
                    onInput={(e) =>
                      setDraft({
                        ...draft,
                        apiKeyInput: (e.currentTarget as HTMLInputElement).value,
                        clearSavedKey: false,
                      })
                    }
                  />
                )}
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  onClick={() => setShowKeyText((v) => !v)}
                >
                  {showKeyText ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
                  <span>{showKeyText ? "Hide" : "Show"}</span>
                </button>
              </div>
              {draft.hasExistingKey && !draft.clearSavedKey && (
                <button
                  type="button"
                  class="prism-inline-link is-danger"
                  onClick={() => setDraft({ ...draft, clearSavedKey: true, apiKeyInput: "" })}
                >
                  Remove saved key
                </button>
              )}
            </label>

            <label class="prism-field">
              <span class="prism-field-label">
                <span>Model ID</span>
                {liveModels.length > 0 && (
                  <span class="prism-key-pill is-saved">
                    {liveModels.length} most recent
                  </span>
                )}
              </span>
              <div class="prism-key-row">
                <input
                  type="text"
                  class="prism-input prism-input-mono"
                  list={`prism-models-${draft.category}`}
                  placeholder={
                    hasCredentials
                      ? "Select a fetched model below or type a model ID"
                      : "Enter your API key above to fetch models"
                  }
                  value={draft.model}
                  onInput={(e) =>
                    setDraft({ ...draft, model: (e.currentTarget as HTMLInputElement).value })
                  }
                  required
                />
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  disabled={isFetchingModels || !hasCredentials}
                  title={
                    hasCredentials
                      ? "Fetch the 5 most recently published models from this provider"
                      : "Enter your API key first to fetch available models"
                  }
                  onClick={() => onFetchModels(draftToSaveInput(draft))}
                >
                  <RefreshIcon size={13} />
                  <span>{isFetchingModels ? "Fetching…" : "Fetch Models"}</span>
                </button>
              </div>
              <datalist id={`prism-models-${draft.category}`}>
                {liveModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              {liveModels.length > 0 ? (
                <div class="prism-model-chips">
                  {liveModels.map((m) => (
                    <button
                      key={m}
                      type="button"
                      class={`prism-chip-btn ${draft.model === m ? "is-active" : ""}`}
                      onClick={() => setDraft({ ...draft, model: m })}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              ) : (
                <span class="prism-field-hint">
                  {!hasCredentials
                    ? "Enter your API key above to fetch the 5 most recently published models."
                    : isFetchingModels
                      ? "Fetching the 5 most recently published models…"
                      : modelsResult?.ok
                        ? "No models returned by this endpoint. You can type a model ID manually."
                        : "Click Fetch Models to load the 5 most recently published models."}
                </span>
              )}
              {hasCredentials && modelsResult && !modelsResult.ok && modelsResult.error && (
                <span class="prism-field-hint is-danger-text">{modelsResult.error}</span>
              )}
              {draft.model.trim() && (
                <div class="prism-cap-pills-row">
                  {resolvedCaps.isEmbeddingModel ? (
                    <>
                      <span class="prism-cap-pill">Embedding Model</span>
                      <span class="prism-cap-pill">
                        {formatTokenCount(resolvedCaps.contextWindow)} ctx
                      </span>
                    </>
                  ) : (
                    <>
                      <span class="prism-cap-pill">
                        {formatTokenCount(resolvedCaps.contextWindow)} ctx
                      </span>
                      <span class={`prism-cap-pill ${resolvedCaps.supportsTools ? "is-on" : ""}`}>
                        {resolvedCaps.supportsTools ? "Tools: Enabled" : "Tools: Off"}
                      </span>
                      {resolvedCaps.nativeServerTools &&
                        resolvedCaps.nativeServerTools.length > 0 && (
                          <span
                            class={`prism-cap-pill ${enableProviderNativeTools ? "is-on" : ""}`}
                            title="Provider built-in server tools automatically enabled in chat (configurable under Appearance & Sync)"
                          >
                            Built-in:{" "}
                            {resolvedCaps.nativeServerTools
                              .map((t) => NATIVE_SERVER_TOOL_LABELS[t])
                              .join(" · ")}
                          </span>
                        )}
                      {resolvedCaps.supportsVision && <span class="prism-cap-pill">Vision</span>}
                      {resolvedCaps.supportsImageOutput && (
                        <span class="prism-cap-pill">Image Out</span>
                      )}
                      {resolvedCaps.reasoningEfforts.length > 0 && (
                        <span class="prism-cap-pill is-on">
                          Reasoning:{" "}
                          {resolvedCaps.reasoningEfforts
                            .map((e) => REASONING_EFFORT_LABELS[e])
                            .join(" / ")}
                        </span>
                      )}
                      {resolvedCaps.thinkingStrategy === "deepseek-reasoner" && (
                        <span class="prism-cap-pill is-on">Reasoning Trace</span>
                      )}
                    </>
                  )}
                </div>
              )}
            </label>

            <button
              type="button"
              class="prism-inline-link"
              onClick={() => setDraft({ ...draft, showAdvanced: !draft.showAdvanced })}
            >
              {draft.showAdvanced
                ? "▾ Hide advanced options"
                : "▸ Advanced options (token cap, capability overrides, headers)"}
            </button>

            {draft.showAdvanced && (
              <div class="prism-advanced-box">
                <label class="prism-field">
                  <span class="prism-field-label">Prompt Token Cap (Optional)</span>
                  <input
                    type="number"
                    min={2048}
                    max={2500000}
                    step={4096}
                    class="prism-input"
                    placeholder={`Auto (${formatTokenCount(resolvedCaps.contextWindow)} max)`}
                    value={draft.maxContextTokens}
                    onInput={(e) =>
                      setDraft({
                        ...draft,
                        maxContextTokens: (e.currentTarget as HTMLInputElement).value,
                      })
                    }
                  />
                  <span class="prism-field-hint">
                    Leave blank to use this model&apos;s maximum context length (
                    {formatTokenCount(resolvedCaps.contextWindow)}).
                  </span>
                </label>

                {draft.category === "other" && (
                  <label class="prism-checkbox-row">
                    <input
                      type="checkbox"
                      checked={!draft.apiKeyRequired}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          apiKeyRequired: !(e.currentTarget as HTMLInputElement).checked,
                        })
                      }
                    />
                    <span>No API key required (e.g., local Ollama / LM Studio)</span>
                  </label>
                )}

                <label class="prism-checkbox-row">
                  <input
                    type="checkbox"
                    checked={draft.useCustomCapabilities}
                    onChange={(e) => {
                      const enabled = (e.currentTarget as HTMLInputElement).checked;
                      setDraft({
                        ...draft,
                        useCustomCapabilities: enabled,
                        capContextWindow: resolvedCaps.contextWindow,
                        capSupportsVision: resolvedCaps.supportsVision,
                        capSupportsImageOutput: resolvedCaps.supportsImageOutput,
                        capSupportsTools: resolvedCaps.supportsTools,
                        capIsEmbeddingModel: Boolean(resolvedCaps.isEmbeddingModel),
                      });
                    }}
                  />
                  <span>Override model capabilities (custom / local endpoints)</span>
                </label>

                {draft.useCustomCapabilities && (
                  <div class="prism-cap-overrides">
                    <label class="prism-field">
                      <span class="prism-field-label">Model Context Window</span>
                      <input
                        type="number"
                        min={2048}
                        max={2000000}
                        step={4096}
                        class="prism-input"
                        value={draft.capContextWindow}
                        onInput={(e) =>
                          setDraft({
                            ...draft,
                            capContextWindow: Number((e.currentTarget as HTMLInputElement).value),
                          })
                        }
                      />
                    </label>
                    <div class="prism-cap-grid">
                      <label class="prism-checkbox-row">
                        <input
                          type="checkbox"
                          checked={draft.capSupportsTools}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              capSupportsTools: (e.currentTarget as HTMLInputElement).checked,
                            })
                          }
                        />
                        <span>Tool calling</span>
                      </label>
                      <label class="prism-checkbox-row">
                        <input
                          type="checkbox"
                          checked={draft.capSupportsVision}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              capSupportsVision: (e.currentTarget as HTMLInputElement).checked,
                            })
                          }
                        />
                        <span>Vision input</span>
                      </label>
                      <label class="prism-checkbox-row">
                        <input
                          type="checkbox"
                          checked={draft.capSupportsImageOutput}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              capSupportsImageOutput: (e.currentTarget as HTMLInputElement).checked,
                            })
                          }
                        />
                        <span>Image output</span>
                      </label>
                      <label class="prism-checkbox-row">
                        <input
                          type="checkbox"
                          checked={draft.capIsEmbeddingModel}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              capIsEmbeddingModel: (e.currentTarget as HTMLInputElement).checked,
                            })
                          }
                        />
                        <span>Embedding model</span>
                      </label>
                    </div>
                  </div>
                )}

                <label class="prism-checkbox-row">
                  <input
                    type="checkbox"
                    checked={draft.useCustomReasoning}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        useCustomReasoning: (e.currentTarget as HTMLInputElement).checked,
                      })
                    }
                  />
                  <span>Override reasoning effort options for this model</span>
                </label>

                {draft.useCustomReasoning && (
                  <div class="prism-model-chips">
                    {ALL_EFFORTS.map((effort) => (
                      <button
                        key={effort}
                        type="button"
                        class={`prism-chip-btn ${draft.reasoningEffortsOverride.includes(effort) ? "is-active" : ""}`}
                        onClick={() => toggleOverrideEffort(effort)}
                      >
                        {REASONING_EFFORT_LABELS[effort]}
                      </button>
                    ))}
                  </div>
                )}

                <label class="prism-field">
                  <span class="prism-field-label">
                    Custom HTTP Headers (Header: Value per line)
                  </span>
                  <textarea
                    class="prism-input prism-input-area"
                    rows={2}
                    placeholder="X-Custom-Header: value"
                    value={draft.headersText}
                    onInput={(e) =>
                      setDraft({
                        ...draft,
                        headersText: (e.currentTarget as HTMLTextAreaElement).value,
                      })
                    }
                  />
                  <span class="prism-field-hint">
                    Do not place API keys here — always use the encrypted API Key field above.
                  </span>
                </label>
              </div>
            )}
          </div>

          {testResult && (
            <div class={`prism-test-banner ${testResult.ok ? "is-ok" : "is-err"}`}>
              {testResult.ok && <CheckIcon size={14} class="prism-test-icon" />}
              <span>{testResult.message}</span>
            </div>
          )}

          <div class="prism-form-actions">
            <button
              type="button"
              class="prism-btn-secondary prism-btn-inline-icon"
              disabled={isTesting || !hasCredentials || !draft.model.trim()}
              title={
                !hasCredentials
                  ? "Enter an API key first"
                  : !draft.model.trim()
                    ? "Fetch or enter a model ID first"
                    : "Verify connectivity and credentials"
              }
              onClick={() => onTestProvider(draftToSaveInput(draft))}
            >
              <ZapIcon size={13} />
              <span>{isTesting ? "Testing…" : "Test Connection"}</span>
            </button>
            <div class="prism-form-actions-right">
              <button type="button" class="prism-btn-secondary" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button type="submit" class="prism-btn-primary">
                Save Profile
              </button>
            </div>
          </div>
        </form>
      </section>
    );
  }

  return (
    <section class="prism-settings-pane">
      {providerError && <div class="prism-test-banner is-err">{providerError}</div>}

      {activeTab === "providers" && (
        <>
          <div class="prism-settings-section">
            <div class="prism-section-label">Add Provider Profile</div>
            <div class="prism-category-add-grid">
              {PROVIDER_CATEGORY_ORDER.map((category) => {
                const badge = CATEGORY_BADGES[category];
                return (
                  <button
                    key={category}
                    type="button"
                    class="prism-category-add-card"
                    onClick={() => openNewDraft(category)}
                  >
                    <span class={`prism-cat-badge cat-${category}`}>{badge.badge}</span>
                    <div class="prism-cat-card-body">
                      <span class="prism-category-add-title">
                        <span>{PROVIDER_CATEGORY_PRESETS[category].label}</span>
                        <PlusIcon size={13} class="prism-cat-plus" />
                      </span>
                      <span class="prism-category-add-desc">{badge.summary}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">Configured Profiles ({providers.length})</div>

            {providers.length === 0 ? (
              <div class="prism-empty-card">
                <div class="prism-empty-card-title">No API profiles configured yet</div>
                <p class="prism-empty-card-sub">
                  Select <strong>OpenAI Series</strong>, <strong>Claude Series</strong>,{" "}
                  <strong>Google Series</strong>, or <strong>Others</strong> above to connect your
                  first model.
                </p>
              </div>
            ) : (
              <div class="prism-provider-list">
                {providers.map((p) => {
                  const isActive = p.id === activeProviderId;
                  const isTesting = Boolean(testingIds[p.id]);
                  const result = testResults[p.id];
                  const styleTag =
                    p.category === "other"
                      ? p.apiStyle === "claude"
                        ? "Others · Claude-style"
                        : "Others · OpenAI-style"
                      : PROVIDER_CATEGORY_PRESETS[p.category].shortLabel;

                  return (
                    <div key={p.id} class={`prism-provider-card ${isActive ? "is-active" : ""}`}>
                      <div class="prism-provider-card-top">
                        <button
                          type="button"
                          class="prism-provider-select"
                          onClick={() => onSelectActive(p.id)}
                        >
                          <span class={`prism-radio ${isActive ? "is-checked" : ""}`}>
                            {isActive && <CheckIcon size={10} />}
                          </span>
                          <span class={`prism-cat-badge is-small cat-${p.category}`}>
                            {CATEGORY_BADGES[p.category].badge}
                          </span>
                          <div class="prism-provider-info">
                            <span class="prism-provider-name">{p.name}</span>
                            <span class="prism-provider-model">
                              {styleTag} · {p.model}
                            </span>
                          </div>
                        </button>

                        <div class="prism-provider-right-controls">
                          <span
                            class={`prism-key-pill ${
                              p.hasApiKey
                                ? "is-saved"
                                : p.apiKeyRequired === false
                                  ? ""
                                  : "is-missing"
                            }`}
                          >
                            {p.hasApiKey
                              ? "Key saved"
                              : p.apiKeyRequired === false
                                ? "Local"
                                : "No key"}
                          </span>

                          <div class="prism-provider-actions">
                            <button
                              type="button"
                              class="prism-btn-mini"
                              disabled={isTesting}
                              onClick={() => onTestProvider({ profile: p })}
                            >
                              {isTesting ? "Testing…" : "Test"}
                            </button>
                            <button
                              type="button"
                              class="prism-btn-mini"
                              onClick={() => openEditDraft(p)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              class="prism-btn-mini is-danger"
                              title="Delete profile"
                              onClick={() => onDeleteProvider(p.id)}
                            >
                              <TrashIcon size={12} />
                            </button>
                          </div>
                        </div>
                      </div>

                      <div class="prism-cap-pills-row">
                        {p.capabilities.isEmbeddingModel ? (
                          <>
                            <span class="prism-cap-pill">Embedding</span>
                            <span class="prism-cap-pill">
                              {formatTokenCount(p.capabilities.contextWindow)} ctx
                            </span>
                          </>
                        ) : (
                          <>
                            <span class="prism-cap-pill">
                              {formatTokenCount(p.capabilities.contextWindow)} ctx
                            </span>
                            <span
                              class={`prism-cap-pill ${p.capabilities.supportsTools ? "is-on" : ""}`}
                            >
                              {p.capabilities.supportsTools ? "Tools" : "No Tools"}
                            </span>
                            {p.capabilities.nativeServerTools &&
                              p.capabilities.nativeServerTools.length > 0 && (
                                <span
                                  class={`prism-cap-pill ${enableProviderNativeTools ? "is-on" : ""}`}
                                  title="Provider built-in server tools automatically enabled in chat"
                                >
                                  Built-in:{" "}
                                  {p.capabilities.nativeServerTools
                                    .map((t) => NATIVE_SERVER_TOOL_LABELS[t])
                                    .join(" · ")}
                                </span>
                              )}
                            {p.capabilities.supportsVision && (
                              <span class="prism-cap-pill">Vision</span>
                            )}
                            {p.capabilities.supportsImageOutput && (
                              <span class="prism-cap-pill">Image Out</span>
                            )}
                            {p.capabilities.reasoningEfforts.length > 0 && (
                              <span class="prism-cap-pill is-on">
                                Reasoning (
                                {p.capabilities.reasoningEfforts
                                  .map((e) => REASONING_EFFORT_LABELS[e])
                                  .join("/")}
                                )
                              </span>
                            )}
                            {p.capabilities.thinkingStrategy === "deepseek-reasoner" && (
                              <span class="prism-cap-pill is-on">Reasoning Trace</span>
                            )}
                          </>
                        )}
                      </div>

                      {result && (
                        <div class={`prism-test-banner ${result.ok ? "is-ok" : "is-err"}`}>
                          {result.ok && <CheckIcon size={13} class="prism-test-icon" />}
                          <span>{result.message}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {activeTab === "routing" && (
        <div class="prism-settings-section">
          <div class="prism-section-label">Task-Based Model Routing</div>
          {providers.length === 0 ? (
            <div class="prism-empty-card">
              <div class="prism-empty-card-title">No models available for routing</div>
              <p class="prism-empty-card-sub">
                Add at least one API provider under <strong>API Providers</strong> first to assign
                models to Chat, Fast/Cheap compaction, Vision, and Embedding roles.
              </p>
            </div>
          ) : (
            <div class="prism-routing-list">
              {TASK_ROLE_ORDER.map((role) => {
                const meta = TASK_ROLE_META[role];
                const currentId = taskRouting[role] ?? "";
                const candidateProviders =
                  role === "embedding"
                    ? providers.filter((p) => p.apiStyle !== "claude")
                    : providers.filter((p) => !p.capabilities.isEmbeddingModel);
                const selectedProvider = candidateProviders.find((p) => p.id === currentId);
                const nonEmbeddingAssignedToEmbed =
                  role === "embedding" &&
                  selectedProvider &&
                  !selectedProvider.capabilities.isEmbeddingModel;

                const selectOptions: PrismSelectOption[] = [
                  {
                    value: "",
                    label:
                      role === "embedding"
                        ? "Auto / Not configured"
                        : "Use active chat model (default)",
                    description:
                      role === "embedding"
                        ? "Auto-detects any configured embedding profile"
                        : "Follows whichever model is active in the sidebar",
                  },
                  ...candidateProviders.map((p) => ({
                    value: p.id,
                    label: p.name,
                    description: p.model,
                    badge: p.capabilities.isEmbeddingModel
                      ? "Embedding"
                      : p.capabilities.supportsVision
                        ? "Vision"
                        : "Chat",
                  })),
                ];

                return (
                  <div key={role} class="prism-routing-card-wrap">
                    <div class="prism-routing-card-item">
                      <div class="prism-routing-meta">
                        <span class="prism-routing-title">{meta.label}</span>
                        <span class="prism-routing-desc">{meta.description}</span>
                      </div>
                      <PrismSelect
                        class="prism-routing-select"
                        value={currentId}
                        options={selectOptions}
                        ariaLabel={`${meta.label} model`}
                        onChange={(val) => {
                          const next: TaskRoutingConfig = { ...taskRouting };
                          if (val) {
                            next[role] = val;
                          } else {
                            delete next[role];
                          }
                          onChangeTaskRouting(next);
                        }}
                      />
                    </div>
                    {nonEmbeddingAssignedToEmbed && (
                      <div class="prism-callout is-warn prism-routing-hint">
                        <span>
                          <strong>{selectedProvider.model}</strong> is a chat model. For Semantic
                          Index embeddings, add a dedicated embedding profile (e.g.,{" "}
                          <code>text-embedding-3-small</code>, <code>gemini-embedding-2</code>, or
                          local Ollama <code>nomic-embed-text</code>).
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === "index" && (
        <>
          <div class="prism-settings-section">
            <div class="prism-section-label">Local Vector Index Overview</div>
            <div class="prism-appearance-card">
              <div class="prism-index-status-head">
                <div class="prism-index-model-meta">
                  <span class="prism-appearance-label">
                    {semanticIndexStatus?.embeddingModel
                      ? `${semanticIndexStatus.embeddingProviderName ?? "Embedding"} · ${semanticIndexStatus.embeddingModel}`
                      : "No Embedding Model Assigned"}
                  </span>
                  <span class="prism-field-hint">
                    Stored exclusively in your local Zotero profile directory — never synced via
                    WebDAV. Automatically kept fresh via Zotero Notifier on item edits.
                  </span>
                </div>
                <span
                  class={`prism-key-pill ${
                    semanticIndexStatus?.state === "ready"
                      ? "is-saved"
                      : semanticIndexStatus?.state === "unconfigured" ||
                          semanticIndexStatus?.state === "error"
                        ? "is-missing"
                        : ""
                  }`}
                >
                  {semanticIndexStatus?.state === "indexing"
                    ? "Indexing…"
                    : semanticIndexStatus?.state === "ready"
                      ? "Ready"
                      : semanticIndexStatus?.state === "unconfigured"
                        ? "Not configured"
                        : semanticIndexStatus?.state === "error"
                          ? "Error"
                          : "Empty"}
                </span>
              </div>

              <div class="prism-index-stats-grid">
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.tier1ItemCount ?? 0}
                  </span>
                  <span class="prism-index-stat-label">Tier 1 Papers</span>
                </div>
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.tier2ItemCount ?? 0}
                  </span>
                  <span class="prism-index-stat-label">Tier 2 Full-Text PDFs</span>
                </div>
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.totalChunks ?? 0}
                  </span>
                  <span class="prism-index-stat-label">Vector Chunks</span>
                </div>
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.dimensions ? `${semanticIndexStatus.dimensions}d` : "—"}
                  </span>
                  <span class="prism-index-stat-label">Dimensions</span>
                </div>
              </div>

              {semanticIndexStatus?.state === "unconfigured" && (
                <div class="prism-callout is-info">
                  <span class="prism-callout-text">
                    Assign a local Ollama (e.g. <code>nomic-embed-text</code>) or BYOK embedding
                    profile under <strong>Model Routing</strong> to enable dense vector search.
                  </span>
                  {onOpenRoutingTab && (
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-xs"
                      onClick={onOpenRoutingTab}
                    >
                      Configure in Model Routing →
                    </button>
                  )}
                </div>
              )}

              {semanticIndexStatus?.lastError && semanticIndexStatus.state !== "unconfigured" && (
                <div class="prism-test-banner is-err">
                  <span>{semanticIndexStatus.lastError}</span>
                </div>
              )}

              {semanticIndexStatus?.state === "indexing" && (
                <div class="prism-index-progress-box">
                  <div class="prism-index-progress-row">
                    <span>{semanticIndexStatus.progressLabel || "Indexing library…"}</span>
                    <span>
                      {semanticIndexStatus.progressCurrent ?? 0} /{" "}
                      {semanticIndexStatus.progressTotal ?? 0}
                    </span>
                  </div>
                  <div class="prism-index-progress-track">
                    <div
                      class="prism-index-progress-fill"
                      style={{
                        width: `${
                          semanticIndexStatus.progressTotal && semanticIndexStatus.progressTotal > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  ((semanticIndexStatus.progressCurrent ?? 0) /
                                    semanticIndexStatus.progressTotal) *
                                    100,
                                ),
                              )
                            : 15
                        }%`,
                      }}
                    />
                  </div>
                  <div class="prism-index-progress-actions">
                    <button
                      type="button"
                      class="prism-btn-mini is-danger"
                      onClick={() => onCancelSemanticIndex?.()}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">Tier 1 — Fast Library Discovery (Default)</div>
            <div class="prism-appearance-card">
              <span class="prism-field-hint">
                Embeds titles, abstracts, child notes, and PDF annotations across your entire
                library. Incremental updates only re-embed changed items.
              </span>
              <div class="prism-index-action-row">
                <button
                  type="button"
                  class="prism-btn-primary"
                  disabled={
                    semanticIndexStatus?.state === "indexing" ||
                    semanticIndexStatus?.state === "unconfigured"
                  }
                  onClick={() => onRebuildSemanticTier1?.(false)}
                >
                  Build / Update Tier 1 Index
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary"
                  disabled={
                    semanticIndexStatus?.state === "indexing" ||
                    semanticIndexStatus?.state === "unconfigured"
                  }
                  onClick={() => onRebuildSemanticTier1?.(true)}
                >
                  Full Rebuild
                </button>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">Tier 2 — Full-Text PDF Bodies (On-Demand)</div>
            <div class="prism-appearance-card">
              <span class="prism-field-hint">
                Chunks and embeds page-indexed PDF bodies for deep passage-level semantic retrieval
                with exact page citations.
              </span>

              <div class="prism-index-action-row">
                <button
                  type="button"
                  class="prism-btn-secondary"
                  disabled={
                    semanticIndexStatus?.state === "indexing" ||
                    semanticIndexStatus?.state === "unconfigured" ||
                    !semanticIndexStatus?.activePaperKey
                  }
                  onClick={() =>
                    onIndexCurrentPaperTier2?.(semanticIndexStatus?.activePaperKey ?? undefined)
                  }
                >
                  {semanticIndexStatus?.activePaperTitle
                    ? `Index Current PDF (“${semanticIndexStatus.activePaperTitle.slice(0, 28)}${
                        semanticIndexStatus.activePaperTitle.length > 28 ? "…" : ""
                      }”)`
                    : "Open or Select a Paper to Index PDF"}
                </button>
              </div>

              <div class="prism-index-collection-row">
                <PrismSelect
                  class="prism-index-collection-select"
                  value={selectedIndexCollection}
                  placeholder="Choose a collection to index full-text PDFs…"
                  ariaLabel="Select collection for Tier 2 PDF indexing"
                  options={[
                    { value: "", label: "Choose a collection to index full-text PDFs…" },
                    ...(semanticIndexStatus?.collections ?? []).map((col) => ({
                      value: col.key,
                      label: col.name,
                    })),
                  ]}
                  onChange={(val) => setSelectedIndexCollection(val)}
                />
                <button
                  type="button"
                  class="prism-btn-secondary"
                  disabled={
                    !selectedIndexCollection ||
                    semanticIndexStatus?.state === "indexing" ||
                    semanticIndexStatus?.state === "unconfigured"
                  }
                  onClick={() => {
                    if (selectedIndexCollection) {
                      onIndexCollectionTier2?.(selectedIndexCollection);
                    }
                  }}
                >
                  Index Collection
                </button>
              </div>

              <label class="prism-switch-row">
                <span class="prism-switch-copy">
                  <span class="prism-switch-title">
                    Automatically index PDF body (Tier 2) in the background when opened
                  </span>
                </span>
                <span class="prism-toggle-switch">
                  <input
                    type="checkbox"
                    checked={Boolean(semanticIndexStatus?.autoIndexTier2OnOpen)}
                    onChange={(e) =>
                      onSetAutoIndexTier2OnOpen?.((e.currentTarget as HTMLInputElement).checked)
                    }
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
              </label>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">Maintenance</div>
            <div class="prism-appearance-card">
              <div class="prism-index-action-row">
                <button
                  type="button"
                  class="prism-btn-secondary is-danger"
                  disabled={
                    semanticIndexStatus?.state === "indexing" ||
                    (semanticIndexStatus?.totalChunks ?? 0) === 0
                  }
                  onClick={() => onClearSemanticIndex?.()}
                >
                  Clear Local Vector Index
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {activeTab === "general" && (
        <>
          <div class="prism-settings-section">
            <div class="prism-section-label">Typography</div>
            <div class="prism-appearance-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">Chat Font Size</span>
                <span class="prism-font-value-group">
                  {fontSize !== 13 && (
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => onChangeFontSize(13)}
                    >
                      Reset
                    </button>
                  )}
                  <span class="prism-font-value">{fontSize}px</span>
                </span>
              </div>
              <div class="prism-font-controls">
                <button
                  type="button"
                  class="prism-btn-mini"
                  disabled={fontSize <= 11}
                  onClick={() => onChangeFontSize(clampFontSize(fontSize - 1))}
                >
                  A-
                </button>
                <input
                  type="range"
                  class="prism-range"
                  min={11}
                  max={20}
                  step={1}
                  value={fontSize}
                  aria-label="Chat font size"
                  onInput={(e) =>
                    onChangeFontSize(
                      clampFontSize(Number((e.currentTarget as HTMLInputElement).value)),
                    )
                  }
                />
                <button
                  type="button"
                  class="prism-btn-mini"
                  disabled={fontSize >= 20}
                  onClick={() => onChangeFontSize(clampFontSize(fontSize + 1))}
                >
                  A+
                </button>
              </div>
              <div class="prism-font-preview-chat" style={{ fontSize: `${fontSize}px` }}>
                <div class="prism-preview-user">Summarize Equation (3) on page 4.</div>
                <div class="prism-preview-assistant-row">
                  <span class="prism-preview-avatar">
                    <PrismIcon size={12} />
                  </span>
                  <div class="prism-preview-assistant">
                    Equation (3) defines scaled dot-product attention so gradients stay stable
                    across long contexts.
                  </div>
                </div>
              </div>

              <div class="prism-typography-divider" />

              <div class="prism-appearance-row">
                <span class="prism-appearance-label">Plugin UI Font Size</span>
                <span class="prism-font-value-group">
                  {uiFontSize !== 13 && onChangeUiFontSize && (
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => onChangeUiFontSize(13)}
                    >
                      Reset
                    </button>
                  )}
                  <span class="prism-font-value">{uiFontSize}px</span>
                </span>
              </div>
              <span class="prism-field-hint">
                Scales headers, tabs, buttons, pills, drawers, approval cards, and the Settings
                window in real time.
              </span>
              <div class="prism-font-controls">
                <button
                  type="button"
                  class="prism-btn-mini"
                  disabled={uiFontSize <= 11}
                  onClick={() => onChangeUiFontSize?.(clampUiFontSize(uiFontSize - 1))}
                >
                  A-
                </button>
                <input
                  type="range"
                  class="prism-range"
                  min={11}
                  max={20}
                  step={1}
                  value={uiFontSize}
                  aria-label="Plugin UI font size"
                  onInput={(e) =>
                    onChangeUiFontSize?.(
                      clampUiFontSize(Number((e.currentTarget as HTMLInputElement).value)),
                    )
                  }
                />
                <button
                  type="button"
                  class="prism-btn-mini"
                  disabled={uiFontSize >= 20}
                  onClick={() => onChangeUiFontSize?.(clampUiFontSize(uiFontSize + 1))}
                >
                  A+
                </button>
              </div>
              <div class="prism-ui-preview-bar" aria-hidden="true">
                <span class="prism-ui-preview-tab is-active">Paper.pdf · p.4</span>
                <span class="prism-ui-preview-pill">
                  <span class="prism-status-dot is-ready" />
                  <span>Opus 5.5 ▾</span>
                </span>
                <span class="prism-ui-preview-effort">Medium ▾</span>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">Sidebar Keyboard Shortcut</div>
            <div class="prism-appearance-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">Toggle Prism Sidebar</span>
                <span class="prism-font-value">
                  {formatShortcutLabel(toggleShortcut, platform === "mac")}
                </span>
              </div>
              <div class="prism-model-chips">
                {SHORTCUT_PRESETS.map((preset) => {
                  const active = normalizeShortcutSpec(toggleShortcut) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      class={`prism-chip-btn ${active ? "is-active" : ""}`}
                      onClick={() => {
                        setRecordingShortcut(false);
                        onChangeToggleShortcut?.(preset);
                      }}
                    >
                      {formatShortcutLabel(preset, platform === "mac")}
                    </button>
                  );
                })}
                <button
                  type="button"
                  class={`prism-chip-btn ${recordingShortcut ? "is-active" : ""}`}
                  onClick={() => setRecordingShortcut((v) => !v)}
                  onKeyDown={(e) => {
                    if (!recordingShortcut) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === "Escape") {
                      setRecordingShortcut(false);
                      return;
                    }
                    if (["Meta", "Control", "Shift", "Alt"].includes(e.key)) {
                      return;
                    }
                    const hasAccel = platform === "mac" ? e.metaKey : e.ctrlKey;
                    if (!hasAccel && !e.altKey) return;
                    const parts: string[] = [];
                    if (hasAccel) parts.push("Accel");
                    if (e.shiftKey) parts.push("Shift");
                    if (e.altKey) parts.push("Alt");
                    parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
                    onChangeToggleShortcut?.(parts.join("+"));
                    setRecordingShortcut(false);
                  }}
                >
                  {recordingShortcut ? "Press keys…" : "Record custom…"}
                </button>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">Agent &amp; Cost Guardrails</div>
            <div class="prism-appearance-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">Max Tool Execution Steps</span>
                <span class="prism-font-value">{maxToolSteps} steps</span>
              </div>
              <div class="prism-font-controls">
                <input
                  type="range"
                  class="prism-range"
                  min={1}
                  max={15}
                  step={1}
                  value={maxToolSteps}
                  aria-label="Max tool execution steps"
                  onInput={(e) =>
                    onChangeMaxToolSteps(
                      clampMaxToolSteps(Number((e.currentTarget as HTMLInputElement).value)),
                    )
                  }
                />
              </div>
              <div class="prism-switch-group">
                <label class="prism-switch-row">
                  <span class="prism-switch-copy">
                    <span class="prism-switch-title">Show token &amp; estimated cost readout</span>
                    <span class="prism-switch-desc">
                      Displays per-turn token usage and estimated API cost below responses.
                    </span>
                  </span>
                  <span class="prism-toggle-switch">
                    <input
                      type="checkbox"
                      checked={showCostEstimates}
                      onChange={(e) =>
                        onChangeShowCostEstimates((e.currentTarget as HTMLInputElement).checked)
                      }
                    />
                    <span class="prism-toggle-track" aria-hidden="true" />
                  </span>
                </label>

                <label class="prism-switch-row">
                  <span class="prism-switch-copy">
                    <span class="prism-switch-title">Auto-compact long conversations</span>
                    <span class="prism-switch-desc">
                      Automatically summarizes long branches, prioritizing native OpenAI / Claude
                      compaction APIs.
                    </span>
                  </span>
                  <span class="prism-toggle-switch">
                    <input
                      type="checkbox"
                      checked={autoCompactEnabled}
                      onChange={(e) =>
                        onChangeAutoCompactEnabled?.((e.currentTarget as HTMLInputElement).checked)
                      }
                    />
                    <span class="prism-toggle-track" aria-hidden="true" />
                  </span>
                </label>

                <label class="prism-switch-row">
                  <span class="prism-switch-copy">
                    <span class="prism-switch-title">
                      Enable provider built-in server tools by default
                    </span>
                    <span class="prism-switch-desc">
                      Activates native Web Search, Web Fetch, Code Execution &amp; Image Generation
                      on OpenAI, Claude &amp; Gemini.
                    </span>
                  </span>
                  <span class="prism-toggle-switch">
                    <input
                      type="checkbox"
                      checked={enableProviderNativeTools}
                      onChange={(e) =>
                        onChangeEnableProviderNativeTools?.(
                          (e.currentTarget as HTMLInputElement).checked,
                        )
                      }
                    />
                    <span class="prism-toggle-track" aria-hidden="true" />
                  </span>
                </label>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">Chat History Sync Mode</div>
            <div class="prism-sync-options">
              <button
                type="button"
                class={`prism-sync-card ${storageMode === "attachment" ? "is-active" : ""}`}
                onClick={() => onChangeStorageMode("attachment")}
              >
                <span class="prism-sync-head">
                  <span class="prism-sync-title">Stored Child Attachment</span>
                  <span class="prism-key-pill is-saved">Recommended</span>
                </span>
                <span class="prism-sync-desc">
                  Ideal for WebDAV or Zotero File Storage. Stores sessions &amp; media under the
                  paper item.
                </span>
              </button>
              <button
                type="button"
                class={`prism-sync-card ${storageMode === "note" ? "is-active" : ""}`}
                onClick={() => onChangeStorageMode("note")}
              >
                <span class="prism-sync-head">
                  <span class="prism-sync-title">Child Note</span>
                </span>
                <span class="prism-sync-desc">
                  For pure Zotero Data Sync &amp; Group Libraries without file storage quotas.
                </span>
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
