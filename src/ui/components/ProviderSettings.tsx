import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  createTranslator,
  formatRelativeTime,
  getLocalizedResponseLanguageLabel,
  getLocalizedTaskRoleMeta,
  getNativeServerToolLabel,
  getReasoningEffortLabel,
  UI_LOCALE_META,
  UI_LOCALE_OPTIONS,
  type I18nKey,
  type ResolvedUiLocale,
  type UiLocalePreference,
} from "../../core/i18n";
import {
  DEFAULT_RESEARCH_PERSONA,
  MAX_COLLECTION_INSTRUCTION_CHARS,
  MAX_CUSTOM_LANGUAGE_CHARS,
  MAX_GLOBAL_PERSONA_CHARS,
  RESPONSE_LANGUAGE_OPTIONS,
  resolveTargetResponseLanguage,
} from "../../core/persona";
import {
  MAX_STARTER_PROMPT_CHARS,
  MAX_STARTER_PROMPTS,
  MAX_STARTER_TITLE_CHARS,
  resolveEffectivePaperStarters,
} from "../../core/starterPrompts";
import {
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  getPresetModelsForProfile,
  OTHER_ENDPOINT_TEMPLATES,
  PROVIDER_CATEGORY_ORDER,
  PROVIDER_CATEGORY_PRESETS,
  resolveApiStyle,
  resolveModelCapabilities,
  type OtherEndpointTemplate,
} from "../../core/providers/catalog";
import { TASK_ROLE_ORDER } from "../../core/providers/routing";
import { OFFICIAL_RELEASES_URL } from "../../core/updateChecker";
import type {
  ApiWireStyle,
  ConnectionTestResult,
  LibraryCollectionOption,
  ModelCapabilityOverrides,
  ModelsListResult,
  OtherApiStyle,
  PrismSkill,
  ProviderCategory,
  ProviderProfile,
  ProviderProfileSummary,
  ProviderSaveInput,
  ReasoningEffort,
  ResearchPersonaConfig,
  ResponseLanguagePreset,
  SemanticIndexStatus,
  SettingsBackupImportPreview,
  SettingsTabId,
  StarterPromptItem,
  StorageMode,
  TaskRoutingConfig,
  UpdateCheckState,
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
import { LocaleFlagIcon } from "./FlagIcons";
import { PrismSelect, type PrismSelectOption } from "./PrismSelect";

export type SettingsSectionTab = SettingsTabId;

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
  enablePromptCaching?: boolean;
  researchPersona?: ResearchPersonaConfig;
  libraryCollections?: LibraryCollectionOption[];
  locale?: ResolvedUiLocale;
  uiLocale?: UiLocalePreference;
  starterPrompts?: StarterPromptItem[];
  availableSkills?: PrismSkill[];
  pendingNewProviderCategory?: ProviderCategory | null;
  onClearPendingNewProviderCategory?: () => void;
  backupNotice?: { ok: boolean; message: string } | null;
  pendingBackupImport?: { rawJson: string; preview: SettingsBackupImportPreview } | null;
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
  onChangeEnablePromptCaching?: (enabled: boolean) => void;
  onChangeResearchPersona?: (persona: ResearchPersonaConfig) => void;
  onChangeUiLocale?: (uiLocale: UiLocalePreference) => void;
  onChangeStarterPrompts?: (starters: StarterPromptItem[]) => void;
  onExportSettingsBackup?: () => void;
  onPickSettingsBackupFile?: () => void;
  onApplySettingsBackup?: (rawJson: string) => void;
  onCancelSettingsBackupImport?: () => void;
  onOpenRoutingTab?: () => void;
  onRebuildSemanticTier1?: (force?: boolean) => void;
  onIndexCurrentPaperTier2?: (itemKey?: string) => void;
  onIndexCollectionTier2?: (collectionKey: string) => void;
  onClearSemanticIndex?: () => void;
  onCancelSemanticIndex?: () => void;
  onSetAutoIndexTier2OnOpen?: (enabled: boolean) => void;
  appVersion?: string;
  updateState?: UpdateCheckState | null;
  onCheckForUpdates?: () => void;
  onSetAutoCheckUpdates?: (enabled: boolean) => void;
  onOpenAddonsManager?: () => void;
  onOpenExternalUrl?: (url: string) => void;
}

const SHORTCUT_PRESETS = ["Accel+J", "Accel+Shift+P", "Accel+Shift+A", "Alt+P"];

const ALL_EFFORTS: ReasoningEffort[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

const CATEGORY_BADGES: Record<
  ProviderCategory,
  { badge: string; summaryKey: I18nKey; officialHost: string }
> = {
  openai: {
    badge: "OA",
    summaryKey: "providers.catOpenaiSummary",
    officialHost: "api.openai.com/v1/responses",
  },
  claude: {
    badge: "CL",
    summaryKey: "providers.catClaudeSummary",
    officialHost: "api.anthropic.com/v1/messages",
  },
  google: {
    badge: "GM",
    summaryKey: "providers.catGoogleSummary",
    officialHost: "generativelanguage.googleapis.com/v1beta",
  },
  other: {
    badge: "++",
    summaryKey: "providers.catOtherSummary",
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
    preset.defaultModel,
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
    model: preset.defaultModel,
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
    model: draft.model.trim() || preset.defaultModel,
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
  enablePromptCaching = true,
  onChangeEnablePromptCaching,
  researchPersona = DEFAULT_RESEARCH_PERSONA,
  libraryCollections = [],
  locale = "en-US",
  uiLocale = "auto",
  starterPrompts = [],
  availableSkills = [],
  pendingNewProviderCategory = null,
  onClearPendingNewProviderCategory,
  backupNotice = null,
  pendingBackupImport = null,
  onChangeResearchPersona,
  onChangeUiLocale,
  onChangeStarterPrompts,
  onExportSettingsBackup,
  onPickSettingsBackupFile,
  onApplySettingsBackup,
  onCancelSettingsBackupImport,
  semanticIndexStatus,
  onOpenRoutingTab,
  onRebuildSemanticTier1,
  onIndexCurrentPaperTier2,
  onIndexCollectionTier2,
  onClearSemanticIndex,
  onCancelSemanticIndex,
  onSetAutoIndexTier2OnOpen,
  appVersion = "1.0.0",
  updateState = null,
  onCheckForUpdates,
  onSetAutoCheckUpdates,
  onOpenAddonsManager,
  onOpenExternalUrl,
}: ProviderSettingsProps): JSX.Element {
  const tr = createTranslator(locale);
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [selectedIndexCollection, setSelectedIndexCollection] = useState("");
  const [newStarterTitle, setNewStarterTitle] = useState("");
  const [newStarterPrompt, setNewStarterPrompt] = useState("");
  const [globalPersonaDraft, setGlobalPersonaDraft] = useState<string>(
    researchPersona.globalInstructions,
  );
  const [customLangDraft, setCustomLangDraft] = useState<string>(
    researchPersona.customResponseLanguage ?? "",
  );
  const [selectedPersonaCollectionKey, setSelectedPersonaCollectionKey] = useState("");
  const [collectionInstructionDraft, setCollectionInstructionDraft] = useState("");
  const [personaSavedMessage, setPersonaSavedMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [showKeyText, setShowKeyText] = useState(false);
  const lastAutoFetchedKeyRef = useRef<string>("");

  useEffect(() => {
    setGlobalPersonaDraft(researchPersona.globalInstructions);
  }, [researchPersona.globalInstructions]);

  useEffect(() => {
    setCustomLangDraft(researchPersona.customResponseLanguage ?? "");
  }, [researchPersona.customResponseLanguage]);

  useEffect(() => {
    if (!selectedPersonaCollectionKey) {
      setCollectionInstructionDraft("");
      return;
    }
    setCollectionInstructionDraft(
      researchPersona.collectionInstructions[selectedPersonaCollectionKey] ?? "",
    );
  }, [selectedPersonaCollectionKey, researchPersona.collectionInstructions]);

  const flashPersonaSaved = (msg: string) => {
    setPersonaSavedMessage(msg);
    setTimeout(() => {
      setPersonaSavedMessage((curr) => (curr === msg ? null : curr));
    }, 2200);
  };

  const commitPersonaPatch = (patch: Partial<ResearchPersonaConfig>, feedback?: string) => {
    onChangeResearchPersona?.({
      ...researchPersona,
      ...patch,
    });
    if (feedback) {
      flashPersonaSaved(feedback);
    }
  };

  const mergedPersonaCollections: LibraryCollectionOption[] =
    libraryCollections.length > 0
      ? libraryCollections
      : (semanticIndexStatus?.collections ?? []).map((c) => ({
          key: c.key,
          name: c.name,
          path: c.name,
        }));
  const personaCollectionLabelByKey = new Map(
    mergedPersonaCollections.map((c) => [c.key, c.path || c.name]),
  );
  const configuredCollectionRules = Object.entries(researchPersona.collectionInstructions).sort(
    ([a], [b]) =>
      (personaCollectionLabelByKey.get(a) ?? a).localeCompare(
        personaCollectionLabelByKey.get(b) ?? b,
      ),
  );
  const resolvedLang = resolveTargetResponseLanguage(researchPersona);

  const effectiveStarters = resolveEffectivePaperStarters(starterPrompts, locale);

  const commitStarters = (next: StarterPromptItem[]) => {
    onChangeStarterPrompts?.(next.slice(0, MAX_STARTER_PROMPTS));
  };

  const moveStarter = (idx: number, delta: -1 | 1) => {
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= effectiveStarters.length) return;
    const copy = effectiveStarters.map((item) => ({ ...item }));
    const [moved] = copy.splice(idx, 1);
    if (!moved) return;
    copy.splice(targetIdx, 0, moved);
    commitStarters(copy);
  };

  const removeStarter = (idx: number) => {
    const next = effectiveStarters.filter((_, i) => i !== idx);
    commitStarters(next);
  };

  const updateStarterField = (idx: number, field: "title" | "prompt", val: string) => {
    const next = effectiveStarters.map((item, i) =>
      i === idx ? { ...item, [field]: val } : item,
    );
    commitStarters(next);
  };

  const handleAddStarter = () => {
    const title = newStarterTitle.trim().slice(0, MAX_STARTER_TITLE_CHARS);
    const prompt = newStarterPrompt.trim().slice(0, MAX_STARTER_PROMPT_CHARS);
    if (!title || !prompt) return;
    commitStarters([
      ...effectiveStarters,
      { id: `starter-${createUuid().slice(0, 8)}`, title, prompt },
    ]);
    setNewStarterTitle("");
    setNewStarterPrompt("");
  };

  const handlePinSkillAsStarter = (skillId: string) => {
    if (!skillId) return;
    const skill = availableSkills.find((s) => s.id === skillId);
    if (!skill) return;
    commitStarters([
      ...effectiveStarters,
      {
        id: `skill-${skill.slug}-${createUuid().slice(0, 6)}`,
        title: `${skill.name} (${skill.trigger})`,
        prompt: `${skill.trigger} ${skill.description}`.slice(0, MAX_STARTER_PROMPT_CHARS),
        skillId: skill.id,
      },
    ]);
  };

  // Auto-open provider creation form when launched from the sidebar 3-step onboarding card (FR-13.2)
  useEffect(() => {
    if (!pendingNewProviderCategory) return;
    setShowKeyText(false);
    setDraft(createDraftFromCategory(pendingNewProviderCategory));
    onClearPendingNewProviderCategory?.();
  }, [pendingNewProviderCategory, onClearPendingNewProviderCategory]);

  // Automatically fetch live SOTA models once the user enters an API key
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
      model: nextPreset.defaultModel,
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
      model: tpl.model,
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
    const presetModels = getPresetModelsForProfile(draft.category, apiStyle, draft.baseUrl);
    const liveModels = modelsResult?.ok ? modelsResult.models : [];
    const suggestedModels = Array.from(new Set([...liveModels, ...presetModels]));

    return (
      <section class="prism-editor-surface">
        <div class="prism-editor-topbar">
          <button type="button" class="prism-back-btn" onClick={() => setDraft(null)}>
            <ArrowLeftIcon size={13} />
            <span>{tr("providers.allProviders")}</span>
          </button>
          <span class="prism-editor-heading">
            {draft.isNew
              ? tr("providers.addTitle", { label: preset.label })
              : tr("providers.editTitle", { name: draft.name })}
          </span>
        </div>

        <form class="prism-editor-form" onSubmit={handleSave}>
          <div class="prism-form-card">
            <div class="prism-field">
              <span class="prism-field-label">{tr("providers.apiSeries")}</span>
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
                    {tr("providers.officialEndpoint", { label: preset.shortLabel })}
                  </span>
                  <span class="prism-official-endpoint-url">{badgeMeta.officialHost}</span>
                </div>
                <span class="prism-official-pill">
                  <span class="prism-official-dot" />
                  {tr("providers.automatic")}
                </span>
              </div>
            ) : (
              <>
                <div class="prism-field">
                  <span class="prism-field-label">{tr("providers.wireStyle")}</span>
                  <div class="prism-style-toggle">
                    {(["openai", "claude"] as OtherApiStyle[]).map((style) => (
                      <button
                        key={style}
                        type="button"
                        class={`prism-style-btn ${apiStyle === style ? "is-active" : ""}`}
                        onClick={() => setDraft({ ...draft, apiStyle: style })}
                      >
                        {style === "openai"
                          ? tr("providers.openaiStyle")
                          : tr("providers.claudeStyle")}
                      </button>
                    ))}
                  </div>
                </div>

                <div class="prism-field">
                  <span class="prism-field-label">{tr("providers.quickFill")}</span>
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
                  <span class="prism-field-label">{tr("providers.baseUrl")}</span>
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
              <span class="prism-field-label">{tr("providers.profileName")}</span>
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
                <span>{tr("providers.apiKey")}</span>
                <span class="prism-field-label-badges">
                  {draft.hasExistingKey && !draft.clearSavedKey && (
                    <span class="prism-key-pill is-saved">{tr("providers.savedLocally")}</span>
                  )}
                  {draft.category === "other" && !draft.apiKeyRequired && (
                    <span class="prism-key-pill">{tr("providers.optionalLocal")}</span>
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
                        ? tr("providers.keepExistingKey")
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
                        ? tr("providers.keepExistingKey")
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
                  <span>{showKeyText ? tr("common.hide") : tr("common.show")}</span>
                </button>
              </div>
              {draft.hasExistingKey && !draft.clearSavedKey && (
                <button
                  type="button"
                  class="prism-inline-link is-danger"
                  onClick={() => setDraft({ ...draft, clearSavedKey: true, apiKeyInput: "" })}
                >
                  {tr("providers.removeSavedKey")}
                </button>
              )}
            </label>

            <label class="prism-field">
              <span class="prism-field-label">
                <span>{tr("providers.modelId")}</span>
                {liveModels.length > 0 && (
                  <span class="prism-key-pill is-saved">
                    {tr("providers.liveCount", { count: liveModels.length })}
                  </span>
                )}
              </span>
              <div class="prism-key-row">
                <input
                  type="text"
                  class="prism-input prism-input-mono"
                  list={`prism-models-${draft.category}`}
                  placeholder={preset.defaultModel}
                  value={draft.model}
                  onInput={(e) =>
                    setDraft({ ...draft, model: (e.currentTarget as HTMLInputElement).value })
                  }
                  required
                />
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  disabled={isFetchingModels}
                  title={tr("providers.fetchModelsTooltip")}
                  onClick={() => onFetchModels(draftToSaveInput(draft))}
                >
                  <RefreshIcon size={13} />
                  <span>
                    {isFetchingModels ? tr("providers.fetching") : tr("providers.fetchModels")}
                  </span>
                </button>
              </div>
              <datalist id={`prism-models-${draft.category}`}>
                {suggestedModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              <div class="prism-model-chips">
                {suggestedModels.slice(0, 8).map((m) => (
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
              {modelsResult && !modelsResult.ok && modelsResult.error && (
                <span class="prism-field-hint is-danger-text">{modelsResult.error}</span>
              )}
              <div class="prism-cap-pills-row">
                {resolvedCaps.isEmbeddingModel ? (
                  <>
                    <span class="prism-cap-pill">{tr("providers.embeddingModel")}</span>
                    <span class="prism-cap-pill">
                      {tr("providers.ctxSuffix", {
                        count: formatTokenCount(resolvedCaps.contextWindow),
                      })}
                    </span>
                  </>
                ) : (
                  <>
                    <span class="prism-cap-pill">
                      {tr("providers.ctxSuffix", {
                        count: formatTokenCount(resolvedCaps.contextWindow),
                      })}
                    </span>
                    <span class={`prism-cap-pill ${resolvedCaps.supportsTools ? "is-on" : ""}`}>
                      {resolvedCaps.supportsTools
                        ? tr("providers.toolsEnabled")
                        : tr("providers.toolsOff")}
                    </span>
                    {resolvedCaps.nativeServerTools &&
                      resolvedCaps.nativeServerTools.length > 0 && (
                        <span
                          class={`prism-cap-pill ${enableProviderNativeTools ? "is-on" : ""}`}
                          title={tr("providers.builtInTooltip")}
                        >
                          {tr("providers.builtInPrefix", {
                            tools: resolvedCaps.nativeServerTools
                              .map((tool) => getNativeServerToolLabel(tool, locale))
                              .join(" · "),
                          })}
                        </span>
                      )}
                    {resolvedCaps.supportsVision && (
                      <span class="prism-cap-pill">{tr("providers.vision")}</span>
                    )}
                    {resolvedCaps.supportsImageOutput && (
                      <span class="prism-cap-pill">{tr("providers.imageOut")}</span>
                    )}
                    {resolvedCaps.reasoningEfforts.length > 0 && (
                      <span class="prism-cap-pill is-on">
                        {tr("providers.reasoningPrefix", {
                          levels: resolvedCaps.reasoningEfforts
                            .map((e) => getReasoningEffortLabel(e, locale))
                            .join(" / "),
                        })}
                      </span>
                    )}
                    {resolvedCaps.thinkingStrategy === "deepseek-reasoner" && (
                      <span class="prism-cap-pill is-on">{tr("providers.reasoningTrace")}</span>
                    )}
                  </>
                )}
              </div>
            </label>

            <button
              type="button"
              class="prism-inline-link"
              onClick={() => setDraft({ ...draft, showAdvanced: !draft.showAdvanced })}
            >
              {draft.showAdvanced ? tr("providers.hideAdvanced") : tr("providers.showAdvanced")}
            </button>

            {draft.showAdvanced && (
              <div class="prism-advanced-box">
                <label class="prism-field">
                  <span class="prism-field-label">{tr("providers.promptTokenCap")}</span>
                  <input
                    type="number"
                    min={2048}
                    max={2500000}
                    step={4096}
                    class="prism-input"
                    placeholder={tr("providers.promptTokenCapPh", {
                      max: formatTokenCount(resolvedCaps.contextWindow),
                    })}
                    value={draft.maxContextTokens}
                    onInput={(e) =>
                      setDraft({
                        ...draft,
                        maxContextTokens: (e.currentTarget as HTMLInputElement).value,
                      })
                    }
                  />
                  <span class="prism-field-hint">
                    {tr("providers.promptTokenCapHint", {
                      max: formatTokenCount(resolvedCaps.contextWindow),
                    })}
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
                    <span>{tr("providers.noApiKeyRequired")}</span>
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
                  <span>{tr("providers.overrideCaps")}</span>
                </label>

                {draft.useCustomCapabilities && (
                  <div class="prism-cap-overrides">
                    <label class="prism-field">
                      <span class="prism-field-label">{tr("providers.modelContextWindow")}</span>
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
                        <span>{tr("providers.capToolCalling")}</span>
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
                        <span>{tr("providers.capVisionInput")}</span>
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
                        <span>{tr("providers.capImageOutput")}</span>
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
                        <span>{tr("providers.capEmbeddingModel")}</span>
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
                  <span>{tr("providers.overrideReasoning")}</span>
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
                        {getReasoningEffortLabel(effort, locale)}
                      </button>
                    ))}
                  </div>
                )}

                <label class="prism-field">
                  <span class="prism-field-label">{tr("providers.customHeaders")}</span>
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
                  <span class="prism-field-hint">{tr("providers.customHeadersHint")}</span>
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
              disabled={isTesting}
              onClick={() => onTestProvider(draftToSaveInput(draft))}
            >
              <ZapIcon size={13} />
              <span>{isTesting ? tr("providers.testing") : tr("providers.testConnection")}</span>
            </button>
            <div class="prism-form-actions-right">
              <button type="button" class="prism-btn-secondary" onClick={() => setDraft(null)}>
                {tr("common.cancel")}
              </button>
              <button type="submit" class="prism-btn-primary">
                {tr("providers.saveProfile")}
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
            <div class="prism-section-label">{tr("providers.addSection")}</div>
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
                      <span class="prism-category-add-desc">{tr(badge.summaryKey)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">
              {tr("providers.configuredProfiles", { count: providers.length })}
            </div>

            {providers.length === 0 ? (
              <div class="prism-empty-card">
                <div class="prism-empty-card-title">{tr("providers.emptyTitle")}</div>
                <p class="prism-empty-card-sub">{tr("providers.emptyDesc")}</p>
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
                        ? tr("providers.othersClaude")
                        : tr("providers.othersOpenai")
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
                              ? tr("providers.keySaved")
                              : p.apiKeyRequired === false
                                ? tr("providers.localBadge")
                                : tr("providers.noKey")}
                          </span>

                          <div class="prism-provider-actions">
                            <button
                              type="button"
                              class="prism-btn-mini"
                              disabled={isTesting}
                              onClick={() => onTestProvider({ profile: p })}
                            >
                              {isTesting ? tr("providers.testing") : tr("providers.testBtn")}
                            </button>
                            <button
                              type="button"
                              class="prism-btn-mini"
                              onClick={() => openEditDraft(p)}
                            >
                              {tr("common.edit")}
                            </button>
                            <button
                              type="button"
                              class="prism-btn-mini is-danger"
                              title={tr("providers.deleteProfile")}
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
                            <span class="prism-cap-pill">{tr("providers.role.embedding.label")}</span>
                            <span class="prism-cap-pill">
                              {tr("providers.ctxSuffix", {
                                count: formatTokenCount(p.capabilities.contextWindow),
                              })}
                            </span>
                          </>
                        ) : (
                          <>
                            <span class="prism-cap-pill">
                              {tr("providers.ctxSuffix", {
                                count: formatTokenCount(p.capabilities.contextWindow),
                              })}
                            </span>
                            <span
                              class={`prism-cap-pill ${p.capabilities.supportsTools ? "is-on" : ""}`}
                            >
                              {p.capabilities.supportsTools
                                ? tr("providers.toolsShort")
                                : tr("providers.noToolsShort")}
                            </span>
                            {p.capabilities.nativeServerTools &&
                              p.capabilities.nativeServerTools.length > 0 && (
                                <span
                                  class={`prism-cap-pill ${enableProviderNativeTools ? "is-on" : ""}`}
                                  title={tr("providers.builtInTooltip")}
                                >
                                  {tr("providers.builtInPrefix", {
                                    tools: p.capabilities.nativeServerTools
                                      .map((tool) => getNativeServerToolLabel(tool, locale))
                                      .join(" · "),
                                  })}
                                </span>
                              )}
                            {p.capabilities.supportsVision && (
                              <span class="prism-cap-pill">{tr("providers.vision")}</span>
                            )}
                            {p.capabilities.supportsImageOutput && (
                              <span class="prism-cap-pill">{tr("providers.imageOut")}</span>
                            )}
                            {p.capabilities.reasoningEfforts.length > 0 && (
                              <span class="prism-cap-pill is-on">
                                {tr("providers.reasoningPrefix", {
                                  levels: p.capabilities.reasoningEfforts
                                    .map((e) => getReasoningEffortLabel(e, locale))
                                    .join("/"),
                                })}
                              </span>
                            )}
                            {p.capabilities.thinkingStrategy === "deepseek-reasoner" && (
                              <span class="prism-cap-pill is-on">
                                {tr("providers.reasoningTrace")}
                              </span>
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
          <div class="prism-section-label">{tr("providers.routingSection")}</div>
          {providers.length === 0 ? (
            <div class="prism-empty-card">
              <div class="prism-empty-card-title">{tr("providers.routingEmptyTitle")}</div>
              <p class="prism-empty-card-sub">{tr("providers.routingEmptyDesc")}</p>
            </div>
          ) : (
            <div class="prism-routing-list">
              {TASK_ROLE_ORDER.map((role) => {
                const meta = getLocalizedTaskRoleMeta(role, locale);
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
                        ? tr("providers.routingAutoEmbed")
                        : tr("providers.routingUseActive"),
                    description:
                      role === "embedding"
                        ? tr("providers.routingAutoEmbedDesc")
                        : tr("providers.routingUseActiveDesc"),
                  },
                  ...candidateProviders.map((p) => ({
                    value: p.id,
                    label: p.name,
                    description: p.model,
                    badge: p.capabilities.isEmbeddingModel
                      ? tr("providers.role.embedding.label")
                      : p.capabilities.supportsVision
                        ? tr("providers.vision")
                        : tr("providers.routingChatBadge"),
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
                        ariaLabel={meta.label}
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
                          {tr("providers.routingNonEmbedWarn", { model: selectedProvider.model })}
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
            <div class="prism-section-label">{tr("index.overviewSection")}</div>
            <div class="prism-appearance-card">
              <div class="prism-index-status-head">
                <div class="prism-index-model-meta">
                  <span class="prism-appearance-label">
                    {semanticIndexStatus?.embeddingModel
                      ? `${semanticIndexStatus.embeddingProviderName ?? tr("providers.role.embedding.label")} · ${semanticIndexStatus.embeddingModel}`
                      : tr("index.noEmbedAssigned")}
                  </span>
                  <span class="prism-field-hint">{tr("index.localOnlyHint")}</span>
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
                    ? tr("index.statusIndexing")
                    : semanticIndexStatus?.state === "ready"
                      ? tr("common.ready")
                      : semanticIndexStatus?.state === "unconfigured"
                        ? tr("index.statusUnconfigured")
                        : semanticIndexStatus?.state === "error"
                          ? tr("common.error")
                          : tr("common.empty")}
                </span>
              </div>

              <div class="prism-index-stats-grid">
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.tier1ItemCount ?? 0}
                  </span>
                  <span class="prism-index-stat-label">{tr("index.tier1Papers")}</span>
                </div>
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.tier2ItemCount ?? 0}
                  </span>
                  <span class="prism-index-stat-label">{tr("index.tier2Pdfs")}</span>
                </div>
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.totalChunks ?? 0}
                  </span>
                  <span class="prism-index-stat-label">{tr("index.vectorChunks")}</span>
                </div>
                <div class="prism-index-stat">
                  <span class="prism-index-stat-val">
                    {semanticIndexStatus?.dimensions ? `${semanticIndexStatus.dimensions}d` : "—"}
                  </span>
                  <span class="prism-index-stat-label">{tr("index.dimensions")}</span>
                </div>
              </div>

              {semanticIndexStatus?.state === "unconfigured" && (
                <div class="prism-callout is-info">
                  <span class="prism-callout-text">{tr("index.unconfiguredHint")}</span>
                  {onOpenRoutingTab && (
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-xs"
                      onClick={onOpenRoutingTab}
                    >
                      {tr("index.configureRoutingBtn")}
                    </button>
                  )}
                </div>
              )}

              {semanticIndexStatus?.lastError && semanticIndexStatus.state !== "unconfigured" && (
                <div class="prism-test-banner is-err">
                  <span>{semanticIndexStatus.lastError}</span>
                </div>
              )}

              {typeof semanticIndexStatus?.skippedProtectedCount === "number" &&
                semanticIndexStatus.skippedProtectedCount > 0 && (
                  <div class="prism-callout is-info">
                    <span class="prism-callout-text">
                      {tr("index.skippedProtectedNotice", {
                        count: semanticIndexStatus.skippedProtectedCount,
                      })}
                    </span>
                  </div>
                )}

              {semanticIndexStatus?.state === "indexing" && (
                <div class="prism-index-progress-box">
                  <div class="prism-index-progress-row">
                    <span>{semanticIndexStatus.progressLabel || tr("index.indexingLibrary")}</span>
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
                      {tr("common.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("index.tier1Section")}</div>
            <div class="prism-appearance-card">
              <span class="prism-field-hint">{tr("index.tier1Hint")}</span>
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
                  {tr("index.buildTier1Btn")}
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
                  {tr("index.fullRebuildBtn")}
                </button>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("index.tier2Section")}</div>
            <div class="prism-appearance-card">
              <span class="prism-field-hint">{tr("index.tier2Hint")}</span>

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
                    ? tr("index.indexCurrentPdf", {
                        title: `${semanticIndexStatus.activePaperTitle.slice(0, 28)}${
                          semanticIndexStatus.activePaperTitle.length > 28 ? "…" : ""
                        }`,
                      })
                    : tr("index.openPaperToIndex")}
                </button>
              </div>

              <div class="prism-index-collection-row">
                <PrismSelect
                  class="prism-index-collection-select"
                  value={selectedIndexCollection}
                  placeholder={tr("index.chooseCollectionPh")}
                  ariaLabel={tr("index.chooseCollectionAria")}
                  options={[
                    { value: "", label: tr("index.chooseCollectionPh") },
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
                  {tr("index.indexCollectionBtn")}
                </button>
              </div>

              <label class="prism-switch-row">
                <span class="prism-switch-copy">
                  <span class="prism-switch-title">{tr("index.autoIndexTitle")}</span>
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
            <div class="prism-section-label">{tr("index.maintenanceSection")}</div>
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
                  {tr("index.clearIndexBtn")}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {activeTab === "general" && (
        <>
          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.uiLangSection")}</div>
            <div class="prism-appearance-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">{tr("settings.uiLangLabel")}</span>
                <span class="prism-key-pill is-saved">
                  <span class="prism-locale-pill-inner">
                    <LocaleFlagIcon locale={locale} width={15} height={10} />
                    <span>{UI_LOCALE_META[locale].nativeLabel}</span>
                  </span>
                </span>
              </div>
              <PrismSelect
                value={uiLocale}
                ariaLabel={tr("settings.uiLangLabel")}
                options={UI_LOCALE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.value === "auto" ? tr("locale.autoLabel") : opt.label,
                  description: opt.value === "auto" ? tr("locale.autoDesc") : undefined,
                  badge:
                    opt.value !== "auto" && opt.nativeLabel && opt.nativeLabel !== opt.label
                      ? opt.nativeLabel
                      : undefined,
                  icon: <LocaleFlagIcon locale={opt.value} width={18} height={12} />,
                }))}
                onChange={(val) => onChangeUiLocale?.(val as UiLocalePreference)}
              />
              <span class="prism-field-hint">{tr("settings.uiLangHint")}</span>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.personaSection")}</div>
            <div class="prism-appearance-card prism-persona-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">{tr("persona.preferredLang")}</span>
                <span class="prism-font-value-group">
                  {personaSavedMessage && (
                    <span class="prism-persona-saved">{personaSavedMessage}</span>
                  )}
                  <span class={`prism-key-pill ${resolvedLang.isAuto ? "" : "is-saved"}`}>
                    {resolvedLang.isAuto ? tr("common.auto") : resolvedLang.shortBadge}
                  </span>
                </span>
              </div>
              <PrismSelect
                value={researchPersona.responseLanguage}
                ariaLabel={tr("persona.preferredLangAria")}
                options={RESPONSE_LANGUAGE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: getLocalizedResponseLanguageLabel(opt.value, opt.label, locale),
                }))}
                onChange={(val) =>
                  commitPersonaPatch(
                    { responseLanguage: val as ResponseLanguagePreset },
                    tr("persona.langUpdated"),
                  )
                }
              />
              {researchPersona.responseLanguage === "custom" && (
                <div class="prism-persona-inline-row">
                  <input
                    type="text"
                    class="prism-input"
                    maxLength={MAX_CUSTOM_LANGUAGE_CHARS}
                    value={customLangDraft}
                    placeholder={tr("persona.customLangPh")}
                    aria-label={tr("persona.customLangAria")}
                    onInput={(e) =>
                      setCustomLangDraft((e.currentTarget as HTMLInputElement).value)
                    }
                    onBlur={() => {
                      const trimmed = customLangDraft.trim();
                      if (trimmed !== researchPersona.customResponseLanguage) {
                        commitPersonaPatch(
                          { customResponseLanguage: trimmed },
                          tr("persona.customLangSaved"),
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitPersonaPatch(
                          { customResponseLanguage: customLangDraft.trim() },
                          tr("persona.customLangSaved"),
                        );
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="prism-btn-secondary"
                    onClick={() =>
                      commitPersonaPatch(
                        { customResponseLanguage: customLangDraft.trim() },
                        tr("persona.customLangSaved"),
                      )
                    }
                  >
                    {tr("common.save")}
                  </button>
                </div>
              )}
              <span class="prism-field-hint">{tr("persona.langHint")}</span>

              <div class="prism-typography-divider" />

              <label class="prism-switch-row">
                <span class="prism-switch-copy">
                  <span class="prism-switch-title">{tr("persona.enableTitle")}</span>
                  <span class="prism-switch-desc">{tr("persona.enableDesc")}</span>
                </span>
                <span class="prism-toggle-switch">
                  <input
                    type="checkbox"
                    checked={researchPersona.enabled}
                    onChange={(e) =>
                      commitPersonaPatch(
                        { enabled: (e.currentTarget as HTMLInputElement).checked },
                        (e.currentTarget as HTMLInputElement).checked
                          ? tr("persona.enabledNotice")
                          : tr("persona.pausedNotice"),
                      )
                    }
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
              </label>

              <div class="prism-persona-field-head">
                <span class="prism-appearance-label">{tr("persona.globalLabel")}</span>
                <span class="prism-persona-counter">
                  {globalPersonaDraft.length}/{MAX_GLOBAL_PERSONA_CHARS}
                </span>
              </div>
              <textarea
                class="prism-textarea prism-persona-textarea"
                rows={4}
                maxLength={MAX_GLOBAL_PERSONA_CHARS}
                value={globalPersonaDraft}
                placeholder={tr("persona.globalPh")}
                onInput={(e) =>
                  setGlobalPersonaDraft((e.currentTarget as HTMLTextAreaElement).value)
                }
                onBlur={() => {
                  const trimmed = globalPersonaDraft.trim();
                  if (trimmed !== researchPersona.globalInstructions) {
                    commitPersonaPatch({ globalInstructions: trimmed }, tr("persona.savedNotice"));
                  }
                }}
              />
              <div class="prism-persona-actions">
                <button
                  type="button"
                  class="prism-btn-primary"
                  disabled={globalPersonaDraft.trim() === researchPersona.globalInstructions}
                  onClick={() =>
                    commitPersonaPatch(
                      { globalInstructions: globalPersonaDraft.trim() },
                      tr("persona.savedNotice"),
                    )
                  }
                >
                  {tr("persona.savePersona")}
                </button>
                {(globalPersonaDraft.trim().length > 0 ||
                  researchPersona.globalInstructions.length > 0) && (
                  <button
                    type="button"
                    class="prism-btn-secondary"
                    onClick={() => {
                      setGlobalPersonaDraft("");
                      commitPersonaPatch({ globalInstructions: "" }, tr("persona.clearedNotice"));
                    }}
                  >
                    {tr("common.clear")}
                  </button>
                )}
              </div>

              <div class="prism-typography-divider" />

              <div class="prism-persona-field-head">
                <span class="prism-appearance-label">{tr("persona.perColLabel")}</span>
                {configuredCollectionRules.length > 0 && (
                  <span class="prism-persona-counter">
                    {tr("persona.configuredCount", { count: configuredCollectionRules.length })}
                  </span>
                )}
              </div>
              <span class="prism-field-hint">{tr("persona.perColHint")}</span>

              {mergedPersonaCollections.length > 0 ? (
                <>
                  <PrismSelect
                    value={selectedPersonaCollectionKey}
                    ariaLabel={tr("persona.selectColAria")}
                    placeholder={tr("persona.selectColPh")}
                    options={[
                      { value: "", label: tr("persona.selectColPh") },
                      ...mergedPersonaCollections.map((c) => ({
                        value: c.key,
                        label: researchPersona.collectionInstructions[c.key]
                          ? `${c.path || c.name}${tr("persona.configuredSuffix")}`
                          : c.path || c.name,
                      })),
                    ]}
                    onChange={(val) => setSelectedPersonaCollectionKey(val)}
                  />
                  {selectedPersonaCollectionKey && (
                    <div class="prism-persona-col-editor">
                      <div class="prism-persona-field-head">
                        <span class="prism-field-hint">
                          {tr("persona.ruleFor", {
                            name:
                              personaCollectionLabelByKey.get(selectedPersonaCollectionKey) ??
                              selectedPersonaCollectionKey,
                          })}
                        </span>
                        <span class="prism-persona-counter">
                          {collectionInstructionDraft.length}/{MAX_COLLECTION_INSTRUCTION_CHARS}
                        </span>
                      </div>
                      <textarea
                        class="prism-textarea prism-persona-textarea"
                        rows={3}
                        maxLength={MAX_COLLECTION_INSTRUCTION_CHARS}
                        value={collectionInstructionDraft}
                        placeholder={tr("persona.colRulePh")}
                        onInput={(e) =>
                          setCollectionInstructionDraft(
                            (e.currentTarget as HTMLTextAreaElement).value,
                          )
                        }
                      />
                      <div class="prism-persona-actions">
                        <button
                          type="button"
                          class="prism-btn-primary"
                          onClick={() => {
                            const nextMap = { ...researchPersona.collectionInstructions };
                            const trimmed = collectionInstructionDraft.trim();
                            if (trimmed) {
                              nextMap[selectedPersonaCollectionKey] = trimmed;
                            } else {
                              delete nextMap[selectedPersonaCollectionKey];
                            }
                            commitPersonaPatch(
                              { collectionInstructions: nextMap },
                              trimmed ? tr("persona.ruleSaved") : tr("persona.ruleRemoved"),
                            );
                          }}
                        >
                          {tr("persona.saveRule")}
                        </button>
                        {researchPersona.collectionInstructions[selectedPersonaCollectionKey] && (
                          <button
                            type="button"
                            class="prism-btn-secondary"
                            onClick={() => {
                              const nextMap = { ...researchPersona.collectionInstructions };
                              delete nextMap[selectedPersonaCollectionKey];
                              setCollectionInstructionDraft("");
                              commitPersonaPatch(
                                { collectionInstructions: nextMap },
                                tr("persona.ruleRemoved"),
                              );
                            }}
                          >
                            {tr("persona.removeRule")}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <span class="prism-field-hint">{tr("persona.noCollections")}</span>
              )}

              {configuredCollectionRules.length > 0 && (
                <div class="prism-persona-collection-list">
                  {configuredCollectionRules.map(([colKey, ruleText]) => (
                    <div key={colKey} class="prism-persona-rule-card">
                      <div class="prism-persona-rule-head">
                        <span class="prism-persona-rule-name">
                          {personaCollectionLabelByKey.get(colKey) ??
                            tr("persona.collectionFallback", { key: colKey })}
                        </span>
                        <div class="prism-persona-rule-btns">
                          <button
                            type="button"
                            class="prism-btn-mini"
                            onClick={() => setSelectedPersonaCollectionKey(colKey)}
                          >
                            {tr("common.edit")}
                          </button>
                          <button
                            type="button"
                            class="prism-btn-mini is-danger"
                            onClick={() => {
                              const nextMap = { ...researchPersona.collectionInstructions };
                              delete nextMap[colKey];
                              if (selectedPersonaCollectionKey === colKey) {
                                setCollectionInstructionDraft("");
                              }
                              commitPersonaPatch(
                                { collectionInstructions: nextMap },
                                tr("persona.ruleRemoved"),
                              );
                            }}
                          >
                            {tr("common.remove")}
                          </button>
                        </div>
                      </div>
                      <p class="prism-persona-rule-preview">{ruleText}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.startersSection")}</div>
            <div class="prism-appearance-card prism-starters-card">
              <div class="prism-appearance-row">
                <span class="prism-field-hint">{tr("settings.startersHint")}</span>
                {starterPrompts.length > 0 && (
                  <button
                    type="button"
                    class="prism-link-btn"
                    onClick={() => onChangeStarterPrompts?.([])}
                  >
                    {tr("settings.startersReset")}
                  </button>
                )}
              </div>

              <div class="prism-starters-list">
                {effectiveStarters.map((item, idx) => (
                  <div key={item.id} class="prism-starter-edit-row">
                    <div class="prism-starter-edit-inputs">
                      <input
                        type="text"
                        class="prism-input prism-starter-title-input"
                        value={item.title}
                        maxLength={MAX_STARTER_TITLE_CHARS}
                        placeholder={tr("settings.startersTitlePh")}
                        onBlur={(e) => {
                          const val = (e.currentTarget as HTMLInputElement).value.trim();
                          if (val && val !== item.title) {
                            updateStarterField(idx, "title", val);
                          }
                        }}
                      />
                      <input
                        type="text"
                        class="prism-input prism-starter-prompt-input"
                        value={item.prompt}
                        maxLength={MAX_STARTER_PROMPT_CHARS}
                        placeholder={tr("settings.startersPromptPh")}
                        onBlur={(e) => {
                          const val = (e.currentTarget as HTMLInputElement).value.trim();
                          if (val && val !== item.prompt) {
                            updateStarterField(idx, "prompt", val);
                          }
                        }}
                      />
                    </div>
                    <div class="prism-starter-edit-btns">
                      <button
                        type="button"
                        class="prism-btn-mini"
                        title={tr("settings.moveUp")}
                        disabled={idx === 0}
                        onClick={() => moveStarter(idx, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        class="prism-btn-mini"
                        title={tr("settings.moveDown")}
                        disabled={idx === effectiveStarters.length - 1}
                        onClick={() => moveStarter(idx, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        class="prism-btn-mini is-danger"
                        title={tr("common.remove")}
                        disabled={effectiveStarters.length <= 1}
                        onClick={() => removeStarter(idx)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {effectiveStarters.length < MAX_STARTER_PROMPTS && (
                <div class="prism-starter-add-box">
                  <input
                    type="text"
                    class="prism-input"
                    value={newStarterTitle}
                    maxLength={MAX_STARTER_TITLE_CHARS}
                    placeholder={tr("settings.startersTitlePh")}
                    onInput={(e) =>
                      setNewStarterTitle((e.currentTarget as HTMLInputElement).value)
                    }
                  />
                  <input
                    type="text"
                    class="prism-input"
                    value={newStarterPrompt}
                    maxLength={MAX_STARTER_PROMPT_CHARS}
                    placeholder={tr("settings.startersPromptPh")}
                    onInput={(e) =>
                      setNewStarterPrompt((e.currentTarget as HTMLInputElement).value)
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddStarter();
                      }
                    }}
                  />
                  <div class="prism-persona-actions">
                    <button
                      type="button"
                      class="prism-btn-secondary"
                      disabled={!newStarterTitle.trim() || !newStarterPrompt.trim()}
                      onClick={handleAddStarter}
                    >
                      + {tr("settings.startersAdd")}
                    </button>
                    {availableSkills.length > 0 && (
                      <PrismSelect
                        size="sm"
                        value=""
                        placeholder={tr("settings.startersPinSkill")}
                        ariaLabel={tr("settings.startersPinSkill")}
                        options={[
                          { value: "", label: tr("settings.startersPinSkill") },
                          ...availableSkills
                            .filter((s) => s.enabled)
                            .map((s) => ({
                              value: s.id,
                              label: `${s.trigger} — ${s.name}`,
                            })),
                        ]}
                        onChange={(skillId) => handlePinSkillAsStarter(skillId)}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.backupSection")}</div>
            <div class="prism-appearance-card prism-backup-card">
              <span class="prism-field-hint">{tr("settings.backupDesc")}</span>
              <div class="prism-persona-actions">
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => onExportSettingsBackup?.()}
                >
                  {tr("settings.backupExportBtn")}
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => onPickSettingsBackupFile?.()}
                >
                  {tr("settings.backupImportBtn")}
                </button>
              </div>

              {backupNotice && (
                <div class={`prism-callout ${backupNotice.ok ? "is-info" : "is-warn"}`}>
                  <span class="prism-callout-text">{backupNotice.message}</span>
                </div>
              )}

              {pendingBackupImport && (
                <div class="prism-backup-preview">
                  <div class="prism-backup-preview-title">
                    {tr("settings.backupPreviewTitle", {
                      exportedAt: pendingBackupImport.preview.exportedAt.slice(0, 10),
                    })}
                  </div>
                  <ul class="prism-backup-preview-list">
                    <li>
                      {tr("settings.backupSummaryProviders", {
                        added: pendingBackupImport.preview.providersToAdd,
                        updated: pendingBackupImport.preview.providersToUpdate,
                      })}
                      {pendingBackupImport.preview.providersNeedingKeys > 0
                        ? tr("settings.backupSummaryNeedKeys", {
                            count: pendingBackupImport.preview.providersNeedingKeys,
                          })
                        : ""}
                    </li>
                    <li>
                      {tr("settings.backupSummarySkillsMcp", {
                        skillsAdded: pendingBackupImport.preview.skillsToAdd,
                        skillsUpdated: pendingBackupImport.preview.skillsToUpdate,
                        mcpAdded: pendingBackupImport.preview.mcpToAdd,
                        mcpUpdated: pendingBackupImport.preview.mcpToUpdate,
                      })}
                    </li>
                    <li>
                      {tr("settings.backupSummaryPersona", {
                        persona: pendingBackupImport.preview.hasPersona
                          ? tr("settings.backupIncluded")
                          : tr("common.default"),
                        starters:
                          pendingBackupImport.preview.starterPromptsCount || tr("common.default"),
                        locale: pendingBackupImport.preview.uiLocale,
                      })}
                    </li>
                  </ul>
                  <span class="prism-field-hint">{tr("settings.backupPreviewHint")}</span>
                  <div class="prism-persona-actions">
                    <button
                      type="button"
                      class="prism-btn-primary"
                      onClick={() => onApplySettingsBackup?.(pendingBackupImport.rawJson)}
                    >
                      {tr("settings.backupConfirmImport")}
                    </button>
                    <button
                      type="button"
                      class="prism-btn-secondary"
                      onClick={() => onCancelSettingsBackupImport?.()}
                    >
                      {tr("common.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.typographySection")}</div>
            <div class="prism-appearance-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">{tr("settings.chatFontSize")}</span>
                <span class="prism-font-value-group">
                  {fontSize !== 13 && (
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => onChangeFontSize(13)}
                    >
                      {tr("common.reset")}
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
                  aria-label={tr("settings.chatFontSize")}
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
                <div class="prism-preview-user">{tr("settings.previewUserMsg")}</div>
                <div class="prism-preview-assistant-row">
                  <span class="prism-preview-avatar">
                    <PrismIcon size={12} />
                  </span>
                  <div class="prism-preview-assistant">{tr("settings.previewAssistantMsg")}</div>
                </div>
              </div>

              <div class="prism-typography-divider" />

              <div class="prism-appearance-row">
                <span class="prism-appearance-label">{tr("settings.uiFontSize")}</span>
                <span class="prism-font-value-group">
                  {uiFontSize !== 13 && onChangeUiFontSize && (
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => onChangeUiFontSize(13)}
                    >
                      {tr("common.reset")}
                    </button>
                  )}
                  <span class="prism-font-value">{uiFontSize}px</span>
                </span>
              </div>
              <span class="prism-field-hint">{tr("settings.uiFontSizeHint")}</span>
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
                  aria-label={tr("settings.uiFontSize")}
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
                <span class="prism-ui-preview-effort">
                  {getReasoningEffortLabel("medium", locale)} ▾
                </span>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.shortcutSection")}</div>
            <div class="prism-appearance-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">{tr("settings.toggleSidebarLabel")}</span>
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
                  {recordingShortcut ? tr("settings.pressKeys") : tr("settings.recordCustom")}
                </button>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.guardrailsSection")}</div>
            <div class="prism-appearance-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">{tr("settings.maxToolSteps")}</span>
                <span class="prism-font-value">
                  {tr("settings.stepsCount", { count: maxToolSteps })}
                </span>
              </div>
              <div class="prism-font-controls">
                <input
                  type="range"
                  class="prism-range"
                  min={1}
                  max={15}
                  step={1}
                  value={maxToolSteps}
                  aria-label={tr("settings.maxToolSteps")}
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
                    <span class="prism-switch-title">{tr("settings.showCostTitle")}</span>
                    <span class="prism-switch-desc">{tr("settings.showCostDesc")}</span>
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
                    <span class="prism-switch-title">{tr("settings.autoCompactTitle")}</span>
                    <span class="prism-switch-desc">{tr("settings.autoCompactDesc")}</span>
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
                    <span class="prism-switch-title">{tr("settings.nativeToolsTitle")}</span>
                    <span class="prism-switch-desc">{tr("settings.nativeToolsDesc")}</span>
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

                <label class="prism-switch-row">
                  <span class="prism-switch-copy">
                    <span class="prism-switch-title">{tr("settings.promptCachingTitle")}</span>
                    <span class="prism-switch-desc">{tr("settings.promptCachingDesc")}</span>
                  </span>
                  <span class="prism-toggle-switch">
                    <input
                      type="checkbox"
                      checked={enablePromptCaching}
                      onChange={(e) =>
                        onChangeEnablePromptCaching?.((e.currentTarget as HTMLInputElement).checked)
                      }
                    />
                    <span class="prism-toggle-track" aria-hidden="true" />
                  </span>
                </label>
              </div>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("settings.syncSection")}</div>
            <div class="prism-sync-options">
              <button
                type="button"
                class={`prism-sync-card ${storageMode === "attachment" ? "is-active" : ""}`}
                onClick={() => onChangeStorageMode("attachment")}
              >
                <span class="prism-sync-head">
                  <span class="prism-sync-title">{tr("settings.syncAttachmentTitle")}</span>
                  <span class="prism-key-pill is-saved">{tr("common.recommended")}</span>
                </span>
                <span class="prism-sync-desc">{tr("settings.syncAttachmentDesc")}</span>
              </button>
              <button
                type="button"
                class={`prism-sync-card ${storageMode === "note" ? "is-active" : ""}`}
                onClick={() => onChangeStorageMode("note")}
              >
                <span class="prism-sync-head">
                  <span class="prism-sync-title">{tr("settings.syncNoteTitle")}</span>
                </span>
                <span class="prism-sync-desc">{tr("settings.syncNoteDesc")}</span>
              </button>
            </div>
          </div>

          <div class="prism-settings-section">
            <div class="prism-section-label">{tr("updates.sectionTitle")}</div>
            <div class="prism-appearance-card prism-updates-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">
                  {tr("updates.currentVersion")}: <strong>v{appVersion}</strong>
                </span>
                <span
                  class={`prism-key-pill ${
                    updateState?.status === "update-available"
                      ? "is-saved"
                      : updateState?.status === "error"
                        ? "is-missing"
                        : ""
                  }`}
                >
                  {updateState?.status === "checking"
                    ? tr("updates.statusChecking")
                    : updateState?.status === "update-available" && updateState.latestVersion
                      ? tr("updates.statusAvailable", { version: updateState.latestVersion })
                      : updateState?.status === "up-to-date"
                        ? tr("updates.statusUpToDate")
                        : updateState?.status === "error"
                          ? tr("updates.statusError")
                          : `v${appVersion}`}
                </span>
              </div>

              <label class="prism-switch-row">
                <span class="prism-switch-copy">
                  <span class="prism-switch-title">{tr("updates.autoCheckTitle")}</span>
                  <span class="prism-switch-desc">{tr("updates.autoCheckDesc")}</span>
                </span>
                <span class="prism-toggle-switch">
                  <input
                    type="checkbox"
                    checked={Boolean(updateState?.autoCheckEnabled)}
                    onChange={(e) =>
                      onSetAutoCheckUpdates?.((e.currentTarget as HTMLInputElement).checked)
                    }
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
              </label>

              <div class="prism-updates-actions">
                <button
                  type="button"
                  class="prism-btn-secondary"
                  disabled={updateState?.status === "checking"}
                  onClick={() => onCheckForUpdates?.()}
                >
                  <RefreshIcon size={12} />
                  <span>
                    {updateState?.status === "checking"
                      ? tr("updates.statusChecking")
                      : tr("updates.checkNowBtn")}
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() =>
                    onOpenExternalUrl?.(updateState?.releasePageUrl || OFFICIAL_RELEASES_URL)
                  }
                >
                  {tr("updates.viewReleaseBtn")}
                </button>
                {updateState?.checkedAt && (
                  <span class="prism-field-hint">
                    {tr("updates.lastChecked", {
                      time: formatRelativeTime(updateState.checkedAt, locale),
                    })}
                  </span>
                )}
              </div>

              {updateState?.status === "update-available" && updateState.latestVersion && (
                <div class="prism-callout is-info">
                  <div class="prism-callout-text">
                    <strong>
                      {tr("updates.availableTitle", { version: updateState.latestVersion })}
                    </strong>
                    <div>{tr("updates.availableGuide")}</div>
                  </div>
                  <button
                    type="button"
                    class="prism-btn-primary"
                    onClick={() => onOpenAddonsManager?.()}
                  >
                    {tr("updates.openAddonsBtn")}
                  </button>
                </div>
              )}

              {updateState?.status === "error" && updateState.error && (
                <div class="prism-callout is-warn">
                  <span class="prism-callout-text">
                    {tr("updates.offlineError", { error: updateState.error })}
                  </span>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
