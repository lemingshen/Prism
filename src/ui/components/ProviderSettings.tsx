import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  AGENT_APPROVAL_OPERATIONS,
  AGENT_READ_OPERATIONS,
  AGENT_WRITE_OPERATIONS,
  countAutoExecuteOperations,
  createUniformAgentApprovalPolicy,
  DEFAULT_AGENT_APPROVAL_POLICY,
  getCategoryApprovalState,
  setCategoryApprovalMode,
} from "../../core/agentApproval";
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
  DEFAULT_LIBRARY_ACTIONS_CONFIG,
  MAX_LIBRARY_ACTION_LABEL_CHARS,
  MAX_LIBRARY_ACTION_PROMPT_CHARS,
  MAX_LIBRARY_ACTIONS,
  resolveEffectiveLibraryActions,
} from "../../core/libraryActions";
import {
  inferPinnedModelBadge,
  isModelRoutePinned,
  MAX_PINNED_MODELS,
  togglePinnedModelRoute,
} from "../../core/pinnedModels";
import {
  DEFAULT_RESEARCH_PERSONA,
  MAX_COLLECTION_INSTRUCTION_CHARS,
  MAX_CUSTOM_LANGUAGE_CHARS,
  MAX_GLOBAL_PERSONA_CHARS,
  RESPONSE_LANGUAGE_OPTIONS,
  resolveTargetResponseLanguage,
  resolveTargetTranslationLanguage,
} from "../../core/persona";
import {
  MAX_STARTER_PROMPT_CHARS,
  MAX_STARTER_PROMPTS,
  MAX_STARTER_TITLE_CHARS,
  resolveEffectivePaperStarters,
} from "../../core/starterPrompts";
import {
  addModelToProviderCuration,
  AUTO_COMPACT_THRESHOLD_PRESETS,
  clampAutoCompactThresholdPct,
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  estimateAutoCompactThresholdPricing,
  formatCompactModelName,
  isFastLightweightModel,
  isModelImageGenerationCapable,
  lookupModelContextWindow,
  MAX_AUTO_COMPACT_THRESHOLD_PCT,
  MAX_RECENT_FETCHED_MODELS,
  MIN_AUTO_COMPACT_THRESHOLD_PCT,
  OTHER_ENDPOINT_TEMPLATES,
  PROVIDER_CATEGORY_ORDER,
  PROVIDER_CATEGORY_PRESETS,
  removeModelFromProviderCuration,
  resetProviderModelCuration,
  resolveApiStyle,
  resolveEffectiveContextTokens,
  resolveModelCapabilities,
  resolveProviderEditorModels,
  sanitizeAddedModels,
  sanitizeHiddenModels,
  sanitizeModelContextWindows,
  type OtherEndpointTemplate,
} from "../../core/providers/catalog";
import { formatSpendUsd } from "../../core/spendTracker";
import {
  checkSamplingBypassedByReasoning,
  SAMPLING_MAX_OUTPUT_MAX,
  SAMPLING_MAX_OUTPUT_MIN,
  SAMPLING_TEMPERATURE_MAX,
  SAMPLING_TEMPERATURE_MIN,
  SAMPLING_TOP_P_MAX,
  SAMPLING_TOP_P_MIN,
  sanitizeMaxOutputTokens,
  sanitizeTemperature,
  sanitizeTopP,
} from "../../core/sampling";
import {
  collectActiveModelsForRouting,
  encodeTaskRouteValue,
  parseTaskRouteValue,
  resolveProviderForTask,
  TASK_ROLE_ORDER,
} from "../../core/providers/routing";
import { getOfficialDocsUrl, OFFICIAL_RELEASES_URL } from "../../core/updateChecker";
import { ReleaseChangelogBox } from "./ReleaseChangelogBox";
import type {
  AgentApprovalCategory,
  AgentApprovalOperation,
  AgentApprovalPolicyConfig,
  AgentOperationExecutionMode,
  ApiWireStyle,
  ConnectionTestResult,
  LibraryActionKind,
  LibraryActionSelectionScope,
  LibraryCollectionOption,
  LibraryContextAction,
  LibraryContextActionsConfig,
  ModelCapabilityOverrides,
  ModelsListResult,
  OtherApiStyle,
  PinnedModelRoute,
  PrismSkill,
  ProviderCategory,
  ProviderProfile,
  ProviderProfileSummary,
  ProviderSaveInput,
  ReasoningEffort,
  ResearchPersonaConfig,
  ResponseLanguagePreset,
  SemanticIndexStatus,
  SendWhileStreamingMode,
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
  BookIcon,
  CheckIcon,
  CloseIcon,
  DatabaseIcon,
  DownloadIcon,
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  HighlighterIcon,
  ImageIcon,
  MessageSquareIcon,
  NoteIcon,
  PlusIcon,
  StarIcon,
  PrismIcon,
  RefreshIcon,
  SparklesIcon,
  TagIcon,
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
  maxContextTokens?: number;
  maxToolSteps: number;
  showCostEstimates: boolean;
  autoCompactEnabled?: boolean;
  autoCompactThresholdPct?: number;
  enableItemPaneBrief?: boolean;
  autoGenerateBriefOnSelect?: boolean;
  sendWhileStreamingMode?: SendWhileStreamingMode;
  enableProviderNativeTools?: boolean;
  enablePromptCaching?: boolean;
  excludeReferencesFromRag?: boolean;
  autoTaskRouting?: boolean;
  agentApprovalPolicy?: AgentApprovalPolicyConfig;
  researchPersona?: ResearchPersonaConfig;
  libraryCollections?: LibraryCollectionOption[];
  locale?: ResolvedUiLocale;
  uiLocale?: UiLocalePreference;
  starterPrompts?: StarterPromptItem[];
  libraryActions?: LibraryContextActionsConfig;
  tagTaxonomySection?: JSX.Element;
  pinnedModels?: PinnedModelRoute[];
  onChangePinnedModels?: (next: PinnedModelRoute[]) => void;
  openAddLibraryActionToken?: number;
  availableSkills?: PrismSkill[];
  pendingNewProviderCategory?: ProviderCategory | null;
  onClearPendingNewProviderCategory?: () => void;
  navigationResetKey?: number;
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
  onRefreshAllModels?: () => void;
  onClearModelsResult?: (profileId: string) => void;
  onChangeTaskRouting: (routing: TaskRoutingConfig) => void;
  onChangeAutoTaskRouting?: (enabled: boolean) => void;
  onChangeStorageMode: (mode: StorageMode) => void;
  onChangeFontSize: (fontSize: number) => void;
  onChangeUiFontSize?: (uiFontSize: number) => void;
  onChangeToggleShortcut?: (shortcut: string) => void;
  onChangeMaxToolSteps: (steps: number) => void;
  onChangeShowCostEstimates: (show: boolean) => void;
  onChangeAutoCompactEnabled?: (enabled: boolean) => void;
  onChangeAutoCompactThresholdPct?: (thresholdPct: number) => void;
  onChangeEnableItemPaneBrief?: (enabled: boolean) => void;
  onChangeAutoGenerateBriefOnSelect?: (enabled: boolean) => void;
  onChangeSendWhileStreamingMode?: (mode: SendWhileStreamingMode) => void;
  onChangeEnableProviderNativeTools?: (enabled: boolean) => void;
  onChangeEnablePromptCaching?: (enabled: boolean) => void;
  onChangeExcludeReferencesFromRag?: (enabled: boolean) => void;
  onChangeAgentApprovalPolicy?: (policy: AgentApprovalPolicyConfig) => void;
  onChangeResearchPersona?: (persona: ResearchPersonaConfig) => void;
  onChangeUiLocale?: (uiLocale: UiLocalePreference) => void;
  onChangeStarterPrompts?: (starters: StarterPromptItem[]) => void;
  onChangeLibraryActions?: (config: LibraryContextActionsConfig) => void;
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
  onInstallUpdate?: (force?: boolean) => void;
  onSetAutoCheckUpdates?: (enabled: boolean) => void;
  onOpenAddonsManager?: () => void;
  onOpenExternalUrl?: (url: string) => void;
  onReplayTour?: () => void;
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
  modelManuallyEdited: boolean;
  addedModels: string[];
  hiddenModels: string[];
  modelContextWindows?: Record<string, number>;
  apiKeyRequired: boolean;
  apiKeyInput: string;
  clearSavedKey: boolean;
  hasExistingKey: boolean;
  maxContextTokens: string;
  temperature: string;
  topP: string;
  maxOutputTokens: string;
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
    modelManuallyEdited: false,
    addedModels: [],
    hiddenModels: [],
    apiKeyRequired: preset.apiKeyRequired,
    apiKeyInput: "",
    clearSavedKey: false,
    hasExistingKey: false,
    maxContextTokens: "",
    temperature: "",
    topP: "",
    maxOutputTokens: "",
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
    modelManuallyEdited: true,
    addedModels: [...(profile.addedModels ?? [])],
    hiddenModels: [...(profile.hiddenModels ?? [])],
    modelContextWindows: profile.modelContextWindows
      ? { ...profile.modelContextWindows }
      : undefined,
    apiKeyRequired: profile.apiKeyRequired !== false,
    apiKeyInput: "",
    clearSavedKey: false,
    hasExistingKey: profile.hasApiKey,
    maxContextTokens:
      typeof profile.maxContextTokens === "number" && profile.maxContextTokens >= 2048
        ? String(profile.maxContextTokens)
        : "",
    temperature:
      typeof profile.temperature === "number" ? String(profile.temperature) : "",
    topP: typeof profile.topP === "number" ? String(profile.topP) : "",
    maxOutputTokens:
      typeof profile.maxOutputTokens === "number" ? String(profile.maxOutputTokens) : "",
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
        typeof profile.temperature === "number" ||
        typeof profile.topP === "number" ||
        typeof profile.maxOutputTokens === "number" ||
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

function draftToSaveInput(
  draft: EditorDraft,
  fetchedModelContextWindows?: Record<string, number>,
): ProviderSaveInput {
  const apiStyle = resolveApiStyle(draft.category, draft.apiStyle);
  const preset = PROVIDER_CATEGORY_PRESETS[draft.category];
  // Official first-party categories always use their official API endpoint.
  const effectiveBaseUrl =
    draft.category === "other"
      ? draft.baseUrl.trim() || preset.defaultBaseUrl
      : preset.defaultBaseUrl;
  const mergedModelContextWindows = sanitizeModelContextWindows({
    ...(draft.modelContextWindows ?? {}),
    ...(fetchedModelContextWindows ?? {}),
  });

  const trimmedModel = draft.model.trim();
  const cleanedHidden = sanitizeHiddenModels(
    draft.hiddenModels.filter((m) => m.trim() !== trimmedModel),
  );
  const profile: ProviderProfile = {
    id: draft.id,
    name: draft.name.trim() || preset.defaultName,
    category: draft.category,
    apiStyle,
    baseUrl: effectiveBaseUrl,
    model: trimmedModel,
    apiKeyRequired: draft.category === "other" ? draft.apiKeyRequired : true,
    maxContextTokens:
      draft.maxContextTokens.trim() && Number(draft.maxContextTokens) >= 2048
        ? Math.round(Number(draft.maxContextTokens))
        : undefined,
    temperature: sanitizeTemperature(draft.temperature),
    topP: sanitizeTopP(draft.topP),
    maxOutputTokens: sanitizeMaxOutputTokens(draft.maxOutputTokens),
    customHeaders: parseHeaders(draft.headersText),
    reasoningEffortsOverride:
      draft.useCustomReasoning && draft.reasoningEffortsOverride.length > 0
        ? draft.reasoningEffortsOverride
        : undefined,
    capabilitiesOverride: draftToCapabilitiesOverride(draft),
    modelContextWindows: mergedModelContextWindows,
    addedModels: sanitizeAddedModels(draft.addedModels),
    hiddenModels: cleanedHidden,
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
  maxContextTokens = 0,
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
  onRefreshAllModels,
  onClearModelsResult,
  onChangeTaskRouting,
  onChangeAutoTaskRouting,
  onChangeStorageMode,
  onChangeFontSize,
  onChangeUiFontSize,
  onChangeToggleShortcut,
  onChangeMaxToolSteps,
  onChangeShowCostEstimates,
  autoCompactEnabled = true,
  onChangeAutoCompactEnabled,
  autoCompactThresholdPct = DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  onChangeAutoCompactThresholdPct,
  enableItemPaneBrief = true,
  onChangeEnableItemPaneBrief,
  autoGenerateBriefOnSelect = false,
  onChangeAutoGenerateBriefOnSelect,
  sendWhileStreamingMode = "queue",
  onChangeSendWhileStreamingMode,
  enableProviderNativeTools = true,
  onChangeEnableProviderNativeTools,
  enablePromptCaching = true,
  onChangeEnablePromptCaching,
  excludeReferencesFromRag = true,
  onChangeExcludeReferencesFromRag,
  autoTaskRouting = true,
  agentApprovalPolicy = DEFAULT_AGENT_APPROVAL_POLICY,
  onChangeAgentApprovalPolicy,
  researchPersona = DEFAULT_RESEARCH_PERSONA,
  libraryCollections = [],
  locale = "en-US",
  uiLocale = "auto",
  starterPrompts = [],
  libraryActions = DEFAULT_LIBRARY_ACTIONS_CONFIG,
  tagTaxonomySection,
  pinnedModels = [],
  onChangePinnedModels,
  openAddLibraryActionToken = 0,
  availableSkills = [],
  pendingNewProviderCategory = null,
  onClearPendingNewProviderCategory,
  navigationResetKey = 0,
  backupNotice = null,
  pendingBackupImport = null,
  onChangeResearchPersona,
  onChangeUiLocale,
  onChangeStarterPrompts,
  onChangeLibraryActions,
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
  onInstallUpdate,
  onSetAutoCheckUpdates,
  onOpenAddonsManager,
  onOpenExternalUrl,
  onReplayTour,
}: ProviderSettingsProps): JSX.Element {
  const tr = createTranslator(locale);
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [selectedIndexCollection, setSelectedIndexCollection] = useState("");
  const [newStarterTitle, setNewStarterTitle] = useState("");
  const [newStarterPrompt, setNewStarterPrompt] = useState("");
  const [libraryActionDraft, setLibraryActionDraft] = useState<{
    isNew: boolean;
    id: string;
    label: string;
    kind: LibraryActionKind;
    prompt: string;
    skillId: string;
    selectionScope: LibraryActionSelectionScope;
    sendImmediately: boolean;
    enabled: boolean;
    source: "builtin" | "user";
  } | null>(null);
  const libraryActionLabelInputRef = useRef<HTMLInputElement>(null);
  const [globalPersonaDraft, setGlobalPersonaDraft] = useState<string>(
    researchPersona.globalInstructions,
  );
  const [customLangDraft, setCustomLangDraft] = useState<string>(
    researchPersona.customResponseLanguage ?? "",
  );
  const [customTransLangDraft, setCustomTransLangDraft] = useState<string>(
    researchPersona.customTranslationLanguage ?? "",
  );
  const [selectedPersonaCollectionKey, setSelectedPersonaCollectionKey] = useState("");
  const [collectionInstructionDraft, setCollectionInstructionDraft] = useState("");
  const [personaSavedMessage, setPersonaSavedMessage] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [showKeyText, setShowKeyText] = useState(false);
  const [showAddModelPanel, setShowAddModelPanel] = useState(false);
  const [addModelInput, setAddModelInput] = useState("");
  const lastAutoFetchedKeyRef = useRef<string>("");

  useEffect(() => {
    setGlobalPersonaDraft(researchPersona.globalInstructions);
  }, [researchPersona.globalInstructions]);

  useEffect(() => {
    if (navigationResetKey > 0) {
      setDraft(null);
      setLibraryActionDraft(null);
      setRecordingShortcut(false);
    }
  }, [navigationResetKey]);

  useEffect(() => {
    if (openAddLibraryActionToken <= 0) return;
    setLibraryActionDraft({
      isNew: true,
      id: `user-action-${createUuid().slice(0, 8)}`,
      label: "",
      kind: "prompt",
      prompt: "",
      skillId: "",
      selectionScope: "any",
      sendImmediately: true,
      enabled: true,
      source: "user",
    });
  }, [openAddLibraryActionToken]);

  useEffect(() => {
    if (!libraryActionDraft) return;
    const focusTimer = window.setTimeout(() => {
      libraryActionLabelInputRef.current?.focus();
    }, 30);
    const onModalKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector(".prism-select-menu")) return;
      event.preventDefault();
      event.stopPropagation();
      setLibraryActionDraft(null);
    };
    window.addEventListener("keydown", onModalKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onModalKeyDown, true);
    };
  }, [libraryActionDraft]);

  const effectiveLibraryActions = resolveEffectiveLibraryActions(libraryActions, locale);

  const commitLibraryActions = (nextActions: LibraryContextAction[]) => {
    onChangeLibraryActions?.({
      customized: true,
      actions: nextActions,
    });
  };

  const openNewLibraryActionModal = () => {
    setLibraryActionDraft({
      isNew: true,
      id: `user-action-${createUuid().slice(0, 8)}`,
      label: "",
      kind: "prompt",
      prompt: "",
      skillId: "",
      selectionScope: "any",
      sendImmediately: true,
      enabled: true,
      source: "user",
    });
  };

  const openEditLibraryActionModal = (action: LibraryContextAction) => {
    setLibraryActionDraft({
      isNew: false,
      id: action.id,
      label: action.label,
      kind: action.kind,
      prompt: action.prompt,
      skillId: action.skillId ?? "",
      selectionScope: action.selectionScope,
      sendImmediately: action.sendImmediately,
      enabled: action.enabled,
      source: action.source,
    });
  };

  const handleSaveLibraryActionModal = (event: Event) => {
    event.preventDefault();
    if (!libraryActionDraft) return;
    const cleanLabel = libraryActionDraft.label.trim().slice(0, MAX_LIBRARY_ACTION_LABEL_CHARS);
    const cleanPrompt =
      libraryActionDraft.kind === "extraction_matrix" ||
      libraryActionDraft.kind === "citation_graph" ||
      libraryActionDraft.kind === "contradiction_radar" ||
      libraryActionDraft.kind === "paper_triage" ||
      libraryActionDraft.kind === "slides_studio" ||
      libraryActionDraft.kind === "benchmark_explorer" ||
      libraryActionDraft.kind === "audit_numbers" ||
      libraryActionDraft.kind === "toy_repro" ||
      libraryActionDraft.kind === "code_bridge" ||
      libraryActionDraft.kind === "deep_research" ||
      libraryActionDraft.kind === "paper_diff" ||
      libraryActionDraft.kind === "research_gaps" ||
      libraryActionDraft.kind === "upgrade_preprints" ||
      libraryActionDraft.kind === "reading_queue" ||
      libraryActionDraft.kind === "guided_read" ||
      libraryActionDraft.kind === "reading_path" ||
      libraryActionDraft.kind === "controlled_auto_tag"
        ? ""
        : libraryActionDraft.prompt.trim().slice(0, MAX_LIBRARY_ACTION_PROMPT_CHARS);
    if (!cleanLabel) return;
    if (libraryActionDraft.kind === "prompt" && !cleanPrompt) return;

    const savedAction: LibraryContextAction = {
      id: libraryActionDraft.id,
      label: cleanLabel,
      kind: libraryActionDraft.kind,
      prompt: cleanPrompt,
      ...(libraryActionDraft.kind === "prompt" && libraryActionDraft.skillId
        ? { skillId: libraryActionDraft.skillId }
        : {}),
      selectionScope: libraryActionDraft.selectionScope,
      sendImmediately: libraryActionDraft.sendImmediately,
      enabled: libraryActionDraft.enabled,
      source: libraryActionDraft.source,
    };

    const nextList = libraryActionDraft.isNew
      ? [...effectiveLibraryActions, savedAction].slice(0, MAX_LIBRARY_ACTIONS)
      : effectiveLibraryActions.map((a) => (a.id === savedAction.id ? savedAction : a));
    commitLibraryActions(nextList);
    setLibraryActionDraft(null);
  };

  const handleToggleLibraryActionEnabled = (actionId: string, enabled: boolean) => {
    commitLibraryActions(
      effectiveLibraryActions.map((a) => (a.id === actionId ? { ...a, enabled } : a)),
    );
  };

  const handleMoveLibraryAction = (idx: number, delta: -1 | 1) => {
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= effectiveLibraryActions.length) return;
    const next = [...effectiveLibraryActions];
    const [moved] = next.splice(idx, 1);
    if (!moved) return;
    next.splice(targetIdx, 0, moved);
    commitLibraryActions(next);
  };

  const handleRemoveLibraryAction = (actionId: string) => {
    commitLibraryActions(effectiveLibraryActions.filter((a) => a.id !== actionId));
  };

  const handleResetLibraryActions = () => {
    onChangeLibraryActions?.({ customized: false, actions: [] });
  };

  useEffect(() => {
    setCustomLangDraft(researchPersona.customResponseLanguage ?? "");
  }, [researchPersona.customResponseLanguage]);

  useEffect(() => {
    setCustomTransLangDraft(researchPersona.customTranslationLanguage ?? "");
  }, [researchPersona.customTranslationLanguage]);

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
  const resolvedTransLang = resolveTargetTranslationLanguage(researchPersona);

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

  // Automatically fetch live models once credentials (or a keyless local endpoint) are ready
  useEffect(() => {
    if (!draft) {
      lastAutoFetchedKeyRef.current = "";
      return;
    }
    const key = draft.apiKeyInput.trim();
    const hasSavedKey = draft.hasExistingKey && !draft.clearSavedKey;
    const canFetch =
      key.length >= 12 || hasSavedKey || (draft.category === "other" && !draft.apiKeyRequired);
    if (!canFetch) return;
    const apiStyle = resolveApiStyle(draft.category, draft.apiStyle);
    const credToken = key || (hasSavedKey ? "__saved__" : "__local__");
    const signature = `${draft.id}:${draft.category}:${apiStyle}:${draft.baseUrl.trim()}:${credToken}`;
    if (signature === lastAutoFetchedKeyRef.current) return;
    const timer = setTimeout(() => {
      lastAutoFetchedKeyRef.current = signature;
      onFetchModels(draftToSaveInput(draft));
    }, 650);
    return () => clearTimeout(timer);
  }, [draft, onFetchModels]);

  // Once live models arrive for the active draft, select the top fetched model automatically
  // if the user hasn't manually entered a model ID (or the model input is still empty).
  const activeDraftId = draft?.id ?? null;
  const activeDraftModelsResult = activeDraftId ? modelsResults[activeDraftId] : undefined;
  useEffect(() => {
    if (!activeDraftId || !activeDraftModelsResult?.ok || activeDraftModelsResult.models.length === 0) {
      return;
    }
    const liveList = activeDraftModelsResult.models;
    setDraft((prev) => {
      if (!prev || prev.id !== activeDraftId) return prev;
      const cur = prev.model.trim();
      const editorState = resolveProviderEditorModels(
        liveList,
        prev.addedModels,
        prev.hiddenModels,
      );
      if (!cur || (!prev.modelManuallyEdited && !liveList.includes(cur))) {
        return { ...prev, model: editorState.visibleModels[0] ?? liveList[0] ?? "" };
      }
      return prev;
    });
  }, [activeDraftId, activeDraftModelsResult]);

  const openNewDraft = (category: ProviderCategory) => {
    setShowKeyText(false);
    setShowAddModelPanel(false);
    setAddModelInput("");
    lastAutoFetchedKeyRef.current = "";
    setDraft(createDraftFromCategory(category));
  };

  const openEditDraft = (profile: ProviderProfileSummary) => {
    setShowKeyText(false);
    setShowAddModelPanel(false);
    setAddModelInput("");
    lastAutoFetchedKeyRef.current = "";
    const nextDraft = createDraftFromProfile(profile);
    setDraft(nextDraft);
    // Automatically fetch live models for providers that already have credentials (or keyless local servers)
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
    const nextId = draft.isNew ? createUuid() : draft.id;
    lastAutoFetchedKeyRef.current = "";
    setShowAddModelPanel(false);
    setAddModelInput("");
    onClearModelsResult?.(draft.id);
    setDraft({
      ...draft,
      id: nextId,
      category,
      apiStyle: nextPreset.defaultApiStyle,
      name: draft.name === prevPreset.defaultName ? nextPreset.defaultName : draft.name,
      baseUrl: nextPreset.defaultBaseUrl,
      model: "",
      modelManuallyEdited: false,
      addedModels: [],
      hiddenModels: [],
      apiKeyInput: draft.isNew ? "" : draft.apiKeyInput,
      apiKeyRequired: nextPreset.apiKeyRequired,
    });
  };

  const applyOtherTemplate = (tpl: OtherEndpointTemplate) => {
    if (!draft) return;
    lastAutoFetchedKeyRef.current = "";
    setShowAddModelPanel(false);
    setAddModelInput("");
    onClearModelsResult?.(draft.id);
    setDraft({
      ...draft,
      name: tpl.label,
      apiStyle: tpl.apiStyle,
      baseUrl: tpl.baseUrl,
      model: draft.isNew ? "" : draft.model,
      modelManuallyEdited: draft.isNew ? false : draft.modelManuallyEdited,
      addedModels: draft.isNew ? [] : draft.addedModels,
      hiddenModels: draft.isNew ? [] : draft.hiddenModels,
      apiKeyRequired: tpl.apiKeyRequired,
    });
  };

  const addExtraModelToDraft = (
    rawModelId: string,
    options?: { fromFetchedList?: boolean; forceSelect?: boolean },
  ) => {
    const cleaned = rawModelId.trim().slice(0, 120);
    if (!cleaned) return;
    setDraft((prev) => {
      if (!prev) return prev;
      const liveList = modelsResults[prev.id]?.ok ? modelsResults[prev.id]!.models : [];
      const next = addModelToProviderCuration(
        cleaned,
        {
          liveModels: liveList,
          addedModels: prev.addedModels,
          hiddenModels: prev.hiddenModels,
          currentModel: prev.model,
        },
        { forceSelect: options?.forceSelect },
      );
      return {
        ...prev,
        model: next.model,
        modelManuallyEdited: true,
        addedModels: next.addedModels,
        hiddenModels: next.hiddenModels,
      };
    });
    if (
      !options?.fromFetchedList ||
      addModelInput.trim().toLowerCase() === cleaned.toLowerCase()
    ) {
      setAddModelInput("");
    }
  };

  const removeModelFromDraft = (modelId: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const liveList = modelsResults[prev.id]?.ok ? modelsResults[prev.id]!.models : [];
      const next = removeModelFromProviderCuration(modelId, {
        liveModels: liveList,
        addedModels: prev.addedModels,
        hiddenModels: prev.hiddenModels,
        currentModel: prev.model,
      });
      return {
        ...prev,
        model: next.model,
        modelManuallyEdited: true,
        addedModels: next.addedModels,
        hiddenModels: next.hiddenModels,
      };
    });
  };

  const resetModelsToDefault = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      const liveList = modelsResults[prev.id]?.ok ? modelsResults[prev.id]!.models : [];
      const next = resetProviderModelCuration(liveList, prev.model);
      return {
        ...prev,
        model: next.model,
        addedModels: next.addedModels,
        hiddenModels: next.hiddenModels,
      };
    });
  };

  const handleSave = (event: Event) => {
    event.preventDefault();
    if (!draft || !draft.model.trim()) return;
    const payload = draftToSaveInput(draft, modelsResults[draft.id]?.modelContextWindows);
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
    const isTesting = Boolean(testingIds[draft.id]);
    const testResult = testResults[draft.id];
    const isFetchingModels = Boolean(fetchingModelsIds[draft.id]);
    const modelsResult = modelsResults[draft.id];
    const effectiveModelContextWindows = sanitizeModelContextWindows({
      ...(draft.modelContextWindows ?? {}),
      ...(modelsResult?.modelContextWindows ?? {}),
    });
    const resolvedCaps = resolveModelCapabilities(
      draft.category,
      apiStyle,
      draft.model,
      draft.useCustomReasoning ? draft.reasoningEffortsOverride : undefined,
      effectiveBaseUrl,
      draftToCapabilitiesOverride(draft),
      lookupModelContextWindow(effectiveModelContextWindows, draft.model),
    );
    const liveModels = modelsResult?.ok ? modelsResult.models : [];
    const editorModels = resolveProviderEditorModels(
      liveModels,
      draft.addedModels,
      draft.hiddenModels,
    );
    const visibleModels = editorModels.visibleModels;
    const visibleSet = new Set(visibleModels);
    const remainingFetchedModels = editorModels.availableToAddModels;
    const isModelListCustomized = editorModels.isCustomized;
    const defaultRecentShownCount = Math.min(MAX_RECENT_FETCHED_MODELS, liveModels.length);
    const addQuery = addModelInput.trim().toLowerCase();
    const filteredRemainingModels = addQuery
      ? remainingFetchedModels.filter((m) => m.toLowerCase().includes(addQuery))
      : remainingFetchedModels;
    const trimmedDraftModel = draft.model.trim();
    const hasModelId = trimmedDraftModel.length > 0;
    const canQuickKeepTypedModel = Boolean(trimmedDraftModel && !visibleSet.has(trimmedDraftModel));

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
                        onClick={() => {
                          lastAutoFetchedKeyRef.current = "";
                          onClearModelsResult?.(draft.id);
                          setDraft({
                            ...draft,
                            apiStyle: style,
                            model: draft.modelManuallyEdited ? draft.model : "",
                          });
                        }}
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
                    onInput={(e) => {
                      const nextUrl = (e.currentTarget as HTMLInputElement).value;
                      lastAutoFetchedKeyRef.current = "";
                      onClearModelsResult?.(draft.id);
                      setDraft({
                        ...draft,
                        baseUrl: nextUrl,
                        model: draft.modelManuallyEdited ? draft.model : "",
                      });
                    }}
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
                    onInput={(e) => {
                      const nextKey = (e.currentTarget as HTMLInputElement).value;
                      if (!nextKey.trim() && !(draft.hasExistingKey && !draft.clearSavedKey)) {
                        lastAutoFetchedKeyRef.current = "";
                        onClearModelsResult?.(draft.id);
                      }
                      setDraft({
                        ...draft,
                        apiKeyInput: nextKey,
                        clearSavedKey: false,
                        model:
                          !nextKey.trim() && !draft.modelManuallyEdited && draft.isNew
                            ? ""
                            : draft.model,
                      });
                    }}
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
                    onInput={(e) => {
                      const nextKey = (e.currentTarget as HTMLInputElement).value;
                      if (!nextKey.trim() && !(draft.hasExistingKey && !draft.clearSavedKey)) {
                        lastAutoFetchedKeyRef.current = "";
                        onClearModelsResult?.(draft.id);
                      }
                      setDraft({
                        ...draft,
                        apiKeyInput: nextKey,
                        clearSavedKey: false,
                        model:
                          !nextKey.trim() && !draft.modelManuallyEdited && draft.isNew
                            ? ""
                            : draft.model,
                      });
                    }}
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
                  onClick={() => {
                    lastAutoFetchedKeyRef.current = "";
                    onClearModelsResult?.(draft.id);
                    setDraft({
                      ...draft,
                      clearSavedKey: true,
                      apiKeyInput: "",
                    });
                  }}
                >
                  {tr("providers.removeSavedKey")}
                </button>
              )}
            </label>

            <div class="prism-field">
              <span class="prism-field-label">
                <span>{tr("providers.modelId")}</span>
                <span class="prism-field-label-badges">
                  {isModelListCustomized && liveModels.length > 0 && (
                    <button
                      type="button"
                      class="prism-inline-link prism-model-reset-link"
                      title={tr("providers.resetModelsTooltip", {
                        count: defaultRecentShownCount,
                      })}
                      onClick={resetModelsToDefault}
                    >
                      {tr("providers.resetModelsBtn")}
                    </button>
                  )}
                  {liveModels.length > 0 ? (
                    <span class="prism-key-pill is-saved">
                      {isModelListCustomized
                        ? tr("providers.selectedModelsOfTotal", {
                            shown: visibleModels.length,
                            total: liveModels.length,
                          })
                        : liveModels.length > MAX_RECENT_FETCHED_MODELS
                          ? tr("providers.liveRecentCount", {
                              shown: defaultRecentShownCount,
                              total: liveModels.length,
                            })
                          : tr("providers.liveCount", { count: liveModels.length })}
                    </span>
                  ) : (
                    visibleModels.length > 0 && (
                      <span class="prism-key-pill is-saved">
                        {tr("providers.selectedModelsCount", { count: visibleModels.length })}
                      </span>
                    )
                  )}
                </span>
              </span>
              <div class="prism-key-row">
                <input
                  type="text"
                  class="prism-input prism-input-mono"
                  list={visibleModels.length > 0 ? `prism-models-${draft.id}` : undefined}
                  placeholder={tr("providers.modelIdPlaceholder")}
                  value={draft.model}
                  onInput={(e) =>
                    setDraft({
                      ...draft,
                      model: (e.currentTarget as HTMLInputElement).value,
                      modelManuallyEdited: true,
                    })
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
              {visibleModels.length > 0 && (
                <datalist id={`prism-models-${draft.id}`}>
                  {visibleModels.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              )}
              {(visibleModels.length > 0 || showAddModelPanel || canQuickKeepTypedModel) && (
                <div class="prism-model-chips is-fetched-models">
                  {visibleModels.map((m) => (
                    <span
                      key={m}
                      class={`prism-chip-added-wrap ${draft.model === m ? "is-active" : ""}`}
                    >
                      <button
                        type="button"
                        class={`prism-chip-btn ${draft.model === m ? "is-active" : ""}`}
                        onClick={() => setDraft({ ...draft, model: m, modelManuallyEdited: true })}
                      >
                        {m}
                      </button>
                      <button
                        type="button"
                        class="prism-chip-remove-btn"
                        aria-label={tr("providers.removeAddedModel", { model: m })}
                        title={tr("providers.removeAddedModel", { model: m })}
                        onClick={() => removeModelFromDraft(m)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {canQuickKeepTypedModel && (
                    <button
                      type="button"
                      class="prism-chip-btn prism-chip-add-trigger"
                      onClick={() => addExtraModelToDraft(trimmedDraftModel, { forceSelect: true })}
                    >
                      {tr("providers.addTypedModelChip", { model: trimmedDraftModel })}
                    </button>
                  )}
                  <button
                    type="button"
                    class={`prism-chip-btn prism-chip-add-trigger ${showAddModelPanel ? "is-open" : ""}`}
                    onClick={() => {
                      setShowAddModelPanel((v) => !v);
                      setAddModelInput("");
                    }}
                  >
                    {showAddModelPanel ? tr("providers.addModelClose") : tr("providers.addModelBtn")}
                  </button>
                </div>
              )}
              {visibleModels.length === 0 && !showAddModelPanel && (
                <div class="prism-model-empty-row">
                  {!isFetchingModels && !(modelsResult && !modelsResult.ok) && (
                    <span class="prism-field-hint">
                      {liveModels.length > 0
                        ? tr("providers.allFetchedHiddenHint", {
                            count: defaultRecentShownCount,
                          })
                        : modelsResult?.ok
                          ? tr("providers.noModelsReturned")
                          : draft.category === "other" && !draft.apiKeyRequired
                            ? tr("providers.fetchModelsHintLocal")
                            : tr("providers.fetchModelsHint")}
                    </span>
                  )}
                  <span class="prism-model-empty-actions">
                    {liveModels.length > 0 && isModelListCustomized && (
                      <button
                        type="button"
                        class="prism-inline-link"
                        onClick={resetModelsToDefault}
                      >
                        {tr("providers.resetModelsBtn")}
                      </button>
                    )}
                    {!canQuickKeepTypedModel && (
                      <button
                        type="button"
                        class="prism-inline-link"
                        onClick={() => {
                          setShowAddModelPanel(true);
                          setAddModelInput("");
                        }}
                      >
                        {tr("providers.addModelBtn")}
                      </button>
                    )}
                  </span>
                </div>
              )}
              {showAddModelPanel && (
                <div class="prism-add-model-box">
                  <div class="prism-key-row">
                    <input
                      type="text"
                      class="prism-input prism-input-mono"
                      placeholder={
                        remainingFetchedModels.length > 0
                          ? tr("providers.addModelFilterPh")
                          : tr("providers.addModelCustomPh")
                      }
                      value={addModelInput}
                      onInput={(e) => setAddModelInput((e.currentTarget as HTMLInputElement).value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.stopPropagation();
                          addExtraModelToDraft(addModelInput);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setShowAddModelPanel(false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-inline-icon"
                      disabled={!addModelInput.trim()}
                      onClick={() => addExtraModelToDraft(addModelInput)}
                    >
                      <PlusIcon size={12} />
                      <span>{tr("common.add")}</span>
                    </button>
                  </div>
                  {remainingFetchedModels.length > 0 && (
                    <div class="prism-add-model-fetched">
                      <span class="prism-add-model-list-label">
                        {addQuery
                          ? tr("providers.addModelListFilteredLabel", {
                              shown: filteredRemainingModels.length,
                              total: remainingFetchedModels.length,
                            })
                          : tr("providers.addModelListLabel", {
                              count: remainingFetchedModels.length,
                            })}
                      </span>
                      {filteredRemainingModels.length > 0 ? (
                        <div class="prism-model-chips prism-add-model-scroll">
                          {filteredRemainingModels.slice(0, 300).map((m) => (
                            <button
                              key={m}
                              type="button"
                              class="prism-chip-btn"
                              onClick={() => addExtraModelToDraft(m, { fromFetchedList: true })}
                            >
                              + {m}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span class="prism-field-hint">{tr("providers.addModelNoMatch")}</span>
                      )}
                    </div>
                  )}
                </div>
              )}
              {modelsResult && !modelsResult.ok && modelsResult.error && (
                <span class="prism-field-hint is-danger-text">{modelsResult.error}</span>
              )}
              {hasModelId && (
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
                    {resolvedCaps.reasoningEfforts.length === 0 &&
                      resolvedCaps.thinkingStrategy === "deepseek-reasoner" && (
                        <span class="prism-cap-pill is-on">{tr("providers.reasoningTrace")}</span>
                      )}
                  </>
                )}
              </div>
              )}
            </div>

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
                    max={10000000}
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

                <div class="prism-sampling-block" data-setting-id="providers-sampling">
                  <div class="prism-sampling-grid">
                    <label class="prism-field">
                      <span class="prism-field-label">{tr("providers.samplingTemperature")}</span>
                      <input
                        type="number"
                        min={SAMPLING_TEMPERATURE_MIN}
                        max={SAMPLING_TEMPERATURE_MAX}
                        step={0.1}
                        class="prism-input"
                        placeholder={tr("providers.samplingDefaultPh")}
                        value={draft.temperature}
                        onInput={(e) =>
                          setDraft({
                            ...draft,
                            temperature: (e.currentTarget as HTMLInputElement).value,
                          })
                        }
                      />
                    </label>
                    <label class="prism-field">
                      <span class="prism-field-label">{tr("providers.samplingTopP")}</span>
                      <input
                        type="number"
                        min={SAMPLING_TOP_P_MIN}
                        max={SAMPLING_TOP_P_MAX}
                        step={0.05}
                        class="prism-input"
                        placeholder={tr("providers.samplingDefaultPh")}
                        value={draft.topP}
                        onInput={(e) =>
                          setDraft({
                            ...draft,
                            topP: (e.currentTarget as HTMLInputElement).value,
                          })
                        }
                      />
                    </label>
                    <label class="prism-field">
                      <span class="prism-field-label">{tr("providers.samplingMaxOutput")}</span>
                      <input
                        type="number"
                        min={SAMPLING_MAX_OUTPUT_MIN}
                        max={SAMPLING_MAX_OUTPUT_MAX}
                        step={256}
                        class="prism-input"
                        placeholder={tr("providers.samplingDefaultPh")}
                        value={draft.maxOutputTokens}
                        onInput={(e) =>
                          setDraft({
                            ...draft,
                            maxOutputTokens: (e.currentTarget as HTMLInputElement).value,
                          })
                        }
                      />
                    </label>
                  </div>
                  <span class="prism-field-hint">{tr("providers.samplingHint")}</span>
                  {(() => {
                    const effectiveApiStyle = resolveApiStyle(draft.category, draft.apiStyle);
                    const defaultEffort = resolvedCaps.defaultReasoningEffort;
                    const bypassed = checkSamplingBypassedByReasoning({
                      profile: {
                        category: draft.category,
                        model: draft.model,
                        baseUrl: draft.baseUrl,
                      },
                      capabilities: resolvedCaps,
                      reasoningEffort: defaultEffort,
                      apiStyle: effectiveApiStyle,
                    }).bypassed;
                    return bypassed && (draft.temperature.trim() || draft.topP.trim()) ? (
                      <div class="prism-tuning-bypass-note">
                        {tr("sampling.bypassedByReasoningNotice")}
                      </div>
                    ) : null;
                  })()}
                </div>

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
                        max={10000000}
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
              disabled={isTesting || !hasModelId}
              onClick={() => onTestProvider(draftToSaveInput(draft))}
            >
              <ZapIcon size={13} />
              <span>{isTesting ? tr("providers.testing") : tr("providers.testConnection")}</span>
            </button>
            <div class="prism-form-actions-right">
              <button type="button" class="prism-btn-secondary" onClick={() => setDraft(null)}>
                {tr("common.cancel")}
              </button>
              <button type="submit" class="prism-btn-primary" disabled={!hasModelId}>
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
          <div class="prism-settings-section" data-setting-id="providers-add">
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

          <div class="prism-settings-section" data-setting-id="providers-saved">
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
                    <div
                      key={p.id}
                      data-setting-id={`provider-${p.id}`}
                      class={`prism-provider-card ${isActive ? "is-active" : ""}`}
                    >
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
                            {onChangePinnedModels && !p.capabilities.isEmbeddingModel && (
                              <button
                                type="button"
                                class={`prism-btn-mini prism-provider-pin-btn ${isModelRoutePinned(pinnedModels, p.id, p.model) ? "is-pinned" : ""}`}
                                title={
                                  isModelRoutePinned(pinnedModels, p.id, p.model)
                                    ? tr("pinnedModels.unpinTooltip")
                                    : tr("pinnedModels.pinTooltip")
                                }
                                aria-label={
                                  isModelRoutePinned(pinnedModels, p.id, p.model)
                                    ? tr("pinnedModels.unpinTooltip")
                                    : tr("pinnedModels.pinTooltip")
                                }
                                disabled={
                                  !isModelRoutePinned(pinnedModels, p.id, p.model) &&
                                  pinnedModels.length >= MAX_PINNED_MODELS
                                }
                                onClick={() => {
                                  const badge = inferPinnedModelBadge(
                                    {
                                      category: p.category,
                                      apiStyle: p.apiStyle,
                                      baseUrl: p.baseUrl,
                                      reasoningEffortsOverride: p.reasoningEffortsOverride,
                                      capabilitiesOverride: p.capabilitiesOverride,
                                    },
                                    p.model,
                                  );
                                  const { next, toggled } = togglePinnedModelRoute(pinnedModels, {
                                    providerId: p.id,
                                    model: p.model,
                                    badge,
                                  });
                                  if (toggled !== "limit_reached") {
                                    onChangePinnedModels(next);
                                  }
                                }}
                              >
                                <StarIcon
                                  size={12}
                                  filled={isModelRoutePinned(pinnedModels, p.id, p.model)}
                                />
                              </button>
                            )}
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
                            {p.capabilities.reasoningEfforts.length === 0 &&
                              p.capabilities.thinkingStrategy === "deepseek-reasoner" && (
                                <span class="prism-cap-pill is-on">
                                  {tr("providers.reasoningTrace")}
                                </span>
                              )}
                            {(typeof p.temperature === "number" ||
                              typeof p.topP === "number" ||
                              typeof p.maxOutputTokens === "number") && (
                              <span
                                class="prism-cap-pill"
                                title={tr("providers.samplingHint")}
                              >
                                {[
                                  typeof p.temperature === "number"
                                    ? `T=${p.temperature}`
                                    : null,
                                  typeof p.topP === "number" ? `P=${p.topP}` : null,
                                  typeof p.maxOutputTokens === "number"
                                    ? `Max ${formatTokenCount(p.maxOutputTokens)}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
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
        <div class="prism-settings-section prism-routing-page" data-setting-id="routing-roles">
          {providers.length === 0 ? (
            <div class="prism-empty-card">
              <div class="prism-empty-card-title">{tr("providers.routingEmptyTitle")}</div>
              <p class="prism-empty-card-sub">{tr("providers.routingEmptyDesc")}</p>
            </div>
          ) : (
            <>
              <div class="prism-routing-auto-card" data-setting-id="routing-auto">
                <div class="prism-routing-auto-left">
                  <span class="prism-routing-auto-icon" aria-hidden="true">
                    <SparklesIcon size={15} />
                  </span>
                  <div class="prism-routing-auto-text">
                    <span class="prism-routing-auto-title">{tr("providers.routingAutoTitle")}</span>
                    <span class="prism-routing-auto-desc">{tr("providers.routingAutoDesc")}</span>
                  </div>
                </div>
                <label class="prism-switch">
                  <input
                    type="checkbox"
                    checked={autoTaskRouting}
                    aria-label={tr("providers.routingAutoTitle")}
                    onChange={(e) =>
                      onChangeAutoTaskRouting?.((e.currentTarget as HTMLInputElement).checked)
                    }
                  />
                  <span class="prism-switch-track" />
                </label>
              </div>

              <div class="prism-routing-section-head">
                <div class="prism-section-label">{tr("providers.routingSection")}</div>
                {onRefreshAllModels && (
                  <button
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon"
                    onClick={onRefreshAllModels}
                  >
                    <RefreshIcon size={11} />
                    <span>{tr("providers.routingRefreshModels")}</span>
                  </button>
                )}
              </div>

              <div class="prism-routing-list">
                {(() => {
                  const liveModelsByProvider: Record<string, string[]> = {};
                  for (const [pid, res] of Object.entries(modelsResults)) {
                    if (res.ok && res.models.length > 0) {
                      liveModelsByProvider[pid] = res.models;
                    }
                  }

                  const renderRoleIcon = (role: (typeof TASK_ROLE_ORDER)[number]): JSX.Element => {
                    switch (role) {
                      case "chat":
                        return <MessageSquareIcon size={14} />;
                      case "fast":
                        return <ZapIcon size={14} />;
                      case "vision":
                        return <EyeIcon size={14} />;
                      case "image_generation":
                        return <ImageIcon size={14} />;
                      case "embedding":
                        return <DatabaseIcon size={14} />;
                    }
                  };

                  return TASK_ROLE_ORDER.map((role) => {
                    const meta = getLocalizedTaskRoleMeta(role, locale);
                    const rawAssigned = taskRouting[role] ?? "";
                    const parsedAssigned = parseTaskRouteValue(rawAssigned);
                    const activeModels = collectActiveModelsForRouting(
                      role,
                      providers,
                      liveModelsByProvider,
                      rawAssigned,
                    );

                    // Group active models cleanly by provider so consecutive items render under
                    // clear provider headers (`OpenAI`, `Claude`, `Google`, …), ordering providers
                    // that contain recommended models for this role first.
                    const groupedByProvider = new Map<
                      string,
                      {
                        providerName: string;
                        hasRecommended: boolean;
                        hasUsableKey: boolean;
                        items: typeof activeModels;
                      }
                    >();
                    for (const item of activeModels) {
                      const existing = groupedByProvider.get(item.profileId);
                      if (existing) {
                        existing.items.push(item);
                        if (item.recommendedForRole) existing.hasRecommended = true;
                      } else {
                        groupedByProvider.set(item.profileId, {
                          providerName: item.providerName,
                          hasRecommended: item.recommendedForRole,
                          hasUsableKey: item.hasApiKey || !item.apiKeyRequired,
                          items: [item],
                        });
                      }
                    }
                    const orderedGroupedModels = Array.from(groupedByProvider.values())
                      .sort((a, b) => {
                        const keyDiff = Number(b.hasUsableKey) - Number(a.hasUsableKey);
                        if (keyDiff !== 0) return keyDiff;
                        return Number(b.hasRecommended) - Number(a.hasRecommended);
                      })
                      .flatMap((g) => g.items);

                    // Normalize legacy `"profileId"` values to `"profileId::primaryModel"` for exact selection
                    let normalizedValue = "";
                    if (parsedAssigned) {
                      if (parsedAssigned.model) {
                        normalizedValue = encodeTaskRouteValue(
                          parsedAssigned.profileId,
                          parsedAssigned.model,
                        );
                      } else {
                        const base = providers.find((p) => p.id === parsedAssigned.profileId);
                        if (base) {
                          normalizedValue = encodeTaskRouteValue(base.id, base.model);
                        }
                      }
                    }

                    const selectedOption = activeModels.find((m) => m.value === normalizedValue);
                    const resolvedPreview = resolveProviderForTask(
                      role,
                      providers,
                      activeProviderId,
                      taskRouting,
                      liveModelsByProvider,
                    );
                    const isPinned = resolvedPreview.source === "routed" && Boolean(normalizedValue);

                    const autoTriggerLabel =
                      role === "embedding"
                        ? tr("providers.routingTriggerAutoEmbed")
                        : role === "image_generation"
                          ? tr("providers.routingTriggerAutoImage")
                          : tr("providers.routingTriggerAutoActive");

                    const autoOptionLabel =
                      role === "embedding"
                        ? tr("providers.routingAutoEmbed")
                        : role === "image_generation"
                          ? tr("providers.routingAutoImageGen")
                          : tr("providers.routingUseActive");

                    const autoOptionDesc =
                      role === "embedding"
                        ? tr("providers.routingAutoEmbedDesc")
                        : role === "image_generation"
                          ? tr("providers.routingAutoImageGenDesc")
                          : tr("providers.routingUseActiveDesc");

                    const selectOptions: PrismSelectOption[] = [
                      {
                        value: "",
                        label: autoOptionLabel,
                        triggerLabel: autoTriggerLabel,
                        triggerBadge: "",
                        description: autoOptionDesc,
                      },
                      ...orderedGroupedModels.map((opt) => {
                        // Show clean role-relevant badges only when meaningful (avoiding redundant noise)
                        const badge = !opt.hasApiKey && opt.apiKeyRequired
                          ? tr("providers.noKey")
                          : opt.capabilities.isEmbeddingModel
                            ? tr("providers.role.embedding.label")
                            : role === "image_generation" &&
                                isModelImageGenerationCapable(opt.model, opt.capabilities)
                              ? tr("providers.imageOut")
                              : role === "fast" && isFastLightweightModel(opt.model, opt.capabilities)
                                ? tr("providers.routingFastBadge")
                                : role === "vision" && opt.capabilities.supportsVision
                                  ? tr("providers.vision")
                                  : opt.capabilities.supportsImageOutput
                                    ? tr("providers.imageOut")
                                    : undefined;

                        return {
                          value: opt.value,
                          label: opt.model,
                          triggerLabel: opt.model,
                          triggerBadge: opt.providerName,
                          group: opt.providerName,
                          badge,
                          searchText: `${opt.providerName} ${opt.category}`,
                        };
                      }),
                    ];

                    const mismatchWarning =
                      selectedOption?.mismatchReason === "non-embedding"
                        ? tr("providers.routingNonEmbedWarn", { model: selectedOption.model })
                        : selectedOption?.mismatchReason === "no-vision"
                          ? tr("providers.routingNoVisionWarn", { model: selectedOption.model })
                          : selectedOption?.mismatchReason === "no-image-gen"
                            ? tr("providers.routingNoImageGenWarn", {
                                model: selectedOption.model,
                              })
                            : null;

                    return (
                      <div
                        key={role}
                        class="prism-routing-card-wrap"
                        data-setting-id={`routing-${role}`}
                      >
                        <div class={`prism-routing-card-item ${isPinned ? "is-pinned" : ""}`}>
                          <div class="prism-routing-meta">
                            <div class="prism-routing-title-row">
                              <span
                                class={`prism-routing-role-icon role-${role}`}
                                aria-hidden="true"
                              >
                                {renderRoleIcon(role)}
                              </span>
                              <span class="prism-routing-title">{meta.label}</span>
                              <span
                                class={`prism-routing-status-pill ${isPinned ? "is-pinned" : "is-auto"}`}
                              >
                                {isPinned
                                  ? tr("providers.routingStatusPinned")
                                  : tr("providers.routingStatusAuto")}
                              </span>
                            </div>
                            <span class="prism-routing-desc">{meta.description}</span>
                            <div class="prism-routing-effective-row">
                              {resolvedPreview.profile ? (
                                <span class="prism-routing-resolved-chip">
                                  <span
                                    class={`prism-routing-source-dot ${
                                      isPinned ? "is-routed" : "is-auto"
                                    }`}
                                  />
                                  <span class="prism-routing-resolved-provider">
                                    {resolvedPreview.profile.name}
                                  </span>
                                  <span class="prism-routing-resolved-sep" aria-hidden="true">
                                    /
                                  </span>
                                  <span
                                    class="prism-routing-resolved-model"
                                    title={resolvedPreview.profile.model}
                                  >
                                    {resolvedPreview.profile.model}
                                  </span>
                                </span>
                              ) : (
                                <span class="prism-routing-effective-empty">
                                  {tr("providers.routingNonePreview")}
                                </span>
                              )}
                            </div>
                          </div>
                          <div class="prism-routing-select-wrap">
                            <PrismSelect
                              class="prism-routing-select"
                              value={normalizedValue}
                              options={selectOptions}
                              ariaLabel={meta.label}
                              searchable={orderedGroupedModels.length >= 6}
                              searchPlaceholder={tr("providers.routingFilterPlaceholder")}
                              minMenuWidth={316}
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
                        </div>
                        {mismatchWarning && (
                          <div class="prism-callout is-warn prism-routing-hint">
                            <span>{mismatchWarning}</span>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === "index" && (
        <>
          <div class="prism-settings-section" data-setting-id="index-overview">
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

          <div class="prism-settings-section" data-setting-id="index-tier1">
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

          <div class="prism-settings-section" data-setting-id="index-tier2">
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

          <div class="prism-settings-section" data-setting-id="index-maintenance">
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
          <div class="prism-settings-section" data-setting-id="general-ui-lang">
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
              <div class="prism-setting-subblock" data-setting-id="general-response-lang">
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
              </div>

              <div class="prism-typography-divider" />

              <div class="prism-setting-subblock" data-setting-id="general-translation-lang">
                <div class="prism-appearance-row">
                  <span class="prism-appearance-label">{tr("persona.translationLang")}</span>
                <span
                  class={`prism-key-pill ${resolvedTransLang.followsResponseLanguage ? "" : "is-saved"}`}
                >
                  {resolvedTransLang.followsResponseLanguage
                    ? tr("persona.translationLangFollowShort")
                    : resolvedTransLang.shortBadge}
                </span>
              </div>
              <PrismSelect
                value={researchPersona.translationLanguage ?? "auto"}
                ariaLabel={tr("persona.translationLangAria")}
                options={RESPONSE_LANGUAGE_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label:
                    opt.value === "auto"
                      ? tr("persona.translationLangFollow")
                      : getLocalizedResponseLanguageLabel(opt.value, opt.label, locale),
                }))}
                onChange={(val) =>
                  commitPersonaPatch(
                    { translationLanguage: val as ResponseLanguagePreset },
                    tr("persona.translationLangUpdated"),
                  )
                }
              />
              {researchPersona.translationLanguage === "custom" && (
                <div class="prism-persona-inline-row">
                  <input
                    type="text"
                    class="prism-input"
                    maxLength={MAX_CUSTOM_LANGUAGE_CHARS}
                    value={customTransLangDraft}
                    placeholder={tr("persona.customLangPh")}
                    aria-label={tr("persona.customTranslationLangAria")}
                    onInput={(e) =>
                      setCustomTransLangDraft((e.currentTarget as HTMLInputElement).value)
                    }
                    onBlur={() => {
                      const trimmed = customTransLangDraft.trim();
                      if (trimmed !== (researchPersona.customTranslationLanguage ?? "")) {
                        commitPersonaPatch(
                          { customTranslationLanguage: trimmed },
                          tr("persona.customLangSaved"),
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitPersonaPatch(
                          { customTranslationLanguage: customTransLangDraft.trim() },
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
                        { customTranslationLanguage: customTransLangDraft.trim() },
                        tr("persona.customLangSaved"),
                      )
                    }
                  >
                    {tr("common.save")}
                  </button>
                </div>
              )}
              <span class="prism-field-hint">{tr("persona.translationLangHint")}</span>
              </div>

              <div class="prism-typography-divider" />

              <div class="prism-setting-subblock" data-setting-id="general-persona-global">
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
              </div>

              <div class="prism-typography-divider" />

              <div class="prism-setting-subblock" data-setting-id="general-persona-collections">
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
          </div>

          <div class="prism-settings-section" data-setting-id="general-starters">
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

          <div class="prism-settings-section" data-setting-id="general-library-actions">
            <div class="prism-section-label">{tr("settings.libraryActionsSection")}</div>
            <div class="prism-appearance-card prism-lib-actions-card">
              <div class="prism-lib-actions-head">
                <span class="prism-field-hint">{tr("settings.libraryActionsHint")}</span>
                <div class="prism-lib-actions-head-btns">
                  {libraryActions.customized && (
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={handleResetLibraryActions}
                    >
                      {tr("settings.libraryActionsReset")}
                    </button>
                  )}
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-inline-icon prism-btn-compact"
                    disabled={effectiveLibraryActions.length >= MAX_LIBRARY_ACTIONS}
                    onClick={openNewLibraryActionModal}
                  >
                    <PlusIcon size={12} />
                    <span>{tr("settings.libraryActionsAddBtn")}</span>
                  </button>
                </div>
              </div>

              {effectiveLibraryActions.length === 0 ? (
                <div class="prism-lib-actions-empty">
                  <p class="prism-field-hint">{tr("settings.libraryActionsEmpty")}</p>
                  <div class="prism-lib-actions-empty-btns">
                    <button
                      type="button"
                      class="prism-btn-primary prism-btn-inline-icon prism-btn-compact"
                      onClick={openNewLibraryActionModal}
                    >
                      <PlusIcon size={12} />
                      <span>{tr("settings.libraryActionsAddBtn")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-compact"
                      onClick={handleResetLibraryActions}
                    >
                      {tr("settings.libraryActionsReset")}
                    </button>
                  </div>
                </div>
              ) : (
                <div class="prism-lib-actions-list">
                  {effectiveLibraryActions.map((action, idx) => {
                    const linkedSkill = action.skillId
                      ? availableSkills.find((s) => s.id === action.skillId)
                      : undefined;
                    return (
                      <div
                        key={action.id}
                        class={`prism-lib-action-row ${action.enabled ? "" : "is-disabled"}`}
                      >
                        <label
                          class="prism-toggle-switch prism-lib-action-toggle"
                          title={
                            action.enabled
                              ? tr("settings.libraryActionsDisableTooltip")
                              : tr("settings.libraryActionsEnableTooltip")
                          }
                        >
                          <input
                            type="checkbox"
                            checked={action.enabled}
                            aria-label={action.label}
                            onChange={(e) =>
                              handleToggleLibraryActionEnabled(
                                action.id,
                                (e.currentTarget as HTMLInputElement).checked,
                              )
                            }
                          />
                          <span class="prism-toggle-track" aria-hidden="true" />
                        </label>

                        <div class="prism-lib-action-main">
                          <div class="prism-lib-action-title-row">
                            <span class="prism-lib-action-title">{action.label}</span>
                            {action.kind === "extraction_matrix" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeMatrix")}
                              </span>
                            ) : action.kind === "citation_graph" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeGraph")}
                              </span>
                            ) : action.kind === "contradiction_radar" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeRadar")}
                              </span>
                            ) : action.kind === "paper_triage" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeTriage")}
                              </span>
                            ) : action.kind === "slides_studio" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeSlides")}
                              </span>
                            ) : action.kind === "benchmark_explorer" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeBenchmark")}
                              </span>
                            ) : action.kind === "audit_numbers" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeAudit")}
                              </span>
                            ) : action.kind === "toy_repro" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeToyRepro")}
                              </span>
                            ) : action.kind === "code_bridge" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeCodeBridge")}
                              </span>
                            ) : action.kind === "deep_research" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeDeepResearch")}
                              </span>
                            ) : action.kind === "paper_diff" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgePaperDiff")}
                              </span>
                            ) : action.kind === "research_gaps" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeResearchGaps")}
                              </span>
                            ) : action.kind === "upgrade_preprints" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeUpgradePreprints")}
                              </span>
                            ) : action.kind === "reading_queue" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeReadingQueue")}
                              </span>
                            ) : action.kind === "guided_read" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeGuidedRead")}
                              </span>
                            ) : action.kind === "reading_path" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeReadingPath")}
                              </span>
                            ) : action.kind === "controlled_auto_tag" ? (
                              <span class="prism-lib-action-badge is-matrix">
                                {tr("settings.libraryActionsBadgeControlledTag")}
                              </span>
                            ) : (
                              linkedSkill && (
                                <code class="prism-lib-action-skill-code">
                                  {linkedSkill.trigger}
                                </code>
                              )
                            )}
                            {action.selectionScope === "single" && (
                              <span class="prism-lib-action-badge">
                                {tr("settings.libraryActionsScopeSingleShort")}
                              </span>
                            )}
                            {action.selectionScope === "multi" && (
                              <span class="prism-lib-action-badge">
                                {tr("settings.libraryActionsScopeMultiShort")}
                              </span>
                            )}
                            {action.kind === "prompt" && !action.sendImmediately && (
                              <span class="prism-lib-action-badge">
                                {tr("settings.libraryActionsDraftOnlyBadge")}
                              </span>
                            )}
                            {action.source === "user" && (
                              <span class="prism-lib-action-badge is-custom">
                                {tr("common.custom")}
                              </span>
                            )}
                          </div>
                          <div class="prism-lib-action-desc">
                            {action.kind === "extraction_matrix"
                              ? tr("settings.libraryActionsMatrixDesc")
                              : action.kind === "citation_graph"
                                ? tr("settings.libraryActionsGraphDesc")
                                : action.kind === "contradiction_radar"
                                  ? tr("settings.libraryActionsRadarDesc")
                                  : action.kind === "paper_triage"
                                    ? tr("settings.libraryActionsTriageDesc")
                                    : action.kind === "slides_studio"
                                      ? tr("settings.libraryActionsSlidesDesc")
                                      : action.kind === "benchmark_explorer"
                                        ? tr("settings.libraryActionsBenchmarkDesc")
                                        : action.kind === "audit_numbers"
                                          ? tr("settings.libraryActionsAuditDesc")
                                          : action.kind === "toy_repro"
                                            ? tr("settings.libraryActionsToyReproDesc")
                                            : action.kind === "code_bridge"
                                              ? tr("settings.libraryActionsCodeBridgeDesc")
                                              : action.kind === "deep_research"
                                                ? tr("settings.libraryActionsDeepResearchDesc")
                                                : action.kind === "paper_diff"
                                                  ? tr("settings.libraryActionsPaperDiffDesc")
                                                  : action.kind === "research_gaps"
                                                    ? tr("settings.libraryActionsResearchGapsDesc")
                                                    : action.kind === "upgrade_preprints"
                                                      ? tr("settings.libraryActionsUpgradePreprintsDesc")
                                                      : action.kind === "reading_queue"
                                                        ? tr("settings.libraryActionsReadingQueueDesc")
                                                        : action.kind === "guided_read"
                                                          ? tr("settings.libraryActionsGuidedReadDesc")
                                                          : action.kind === "reading_path"
                                                            ? tr("settings.libraryActionsReadingPathDesc")
                                                            : action.kind === "controlled_auto_tag"
                                                              ? tr("settings.libraryActionsControlledTagDesc")
                                                              : action.prompt}
                          </div>
                        </div>

                        <div class="prism-lib-action-btns">
                          <button
                            type="button"
                            class="prism-btn-mini"
                            title={tr("settings.moveUp")}
                            aria-label={tr("settings.moveUp")}
                            disabled={idx === 0}
                            onClick={() => handleMoveLibraryAction(idx, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            class="prism-btn-mini"
                            title={tr("settings.moveDown")}
                            aria-label={tr("settings.moveDown")}
                            disabled={idx === effectiveLibraryActions.length - 1}
                            onClick={() => handleMoveLibraryAction(idx, 1)}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            class="prism-btn-mini"
                            title={tr("common.edit")}
                            aria-label={tr("common.edit")}
                            onClick={() => openEditLibraryActionModal(action)}
                          >
                            <EditIcon size={11} />
                          </button>
                          <button
                            type="button"
                            class="prism-btn-mini is-danger"
                            title={tr("common.remove")}
                            aria-label={tr("common.remove")}
                            onClick={() => handleRemoveLibraryAction(action.id)}
                          >
                            <TrashIcon size={11} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {tagTaxonomySection}

          <div class="prism-settings-section" data-setting-id="general-backup">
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
              <div class="prism-setting-subblock" data-setting-id="general-chat-font">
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
              </div>

              <div class="prism-typography-divider" />

              <div class="prism-setting-subblock" data-setting-id="general-ui-font">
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
          </div>

          <div class="prism-settings-section" data-setting-id="general-shortcut">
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
              <div class="prism-setting-subblock" data-setting-id="general-send-mode">
                <div class="prism-appearance-row">
                  <span class="prism-appearance-label">
                    {tr("settings.sendWhileStreamingTitle")}
                  </span>
                </div>
                <p class="prism-field-hint" style={{ marginTop: "2px", marginBottom: "8px" }}>
                  {tr("settings.sendWhileStreamingDesc")}
                </p>
                <div
                  class="prism-sync-options"
                  role="radiogroup"
                  aria-label={tr("settings.sendWhileStreamingTitle")}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={sendWhileStreamingMode === "queue"}
                    class={`prism-sync-card ${sendWhileStreamingMode === "queue" ? "is-active" : ""}`}
                    onClick={() => onChangeSendWhileStreamingMode?.("queue")}
                  >
                    <span class="prism-sync-head">
                      <span class="prism-sync-title">{tr("sendMode.queueTitle")}</span>
                      <span class="prism-key-pill is-saved">{tr("common.default")}</span>
                    </span>
                    <span class="prism-sync-desc">{tr("sendMode.queueDesc")}</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={sendWhileStreamingMode === "send_now"}
                    class={`prism-sync-card ${sendWhileStreamingMode === "send_now" ? "is-active" : ""}`}
                    onClick={() => onChangeSendWhileStreamingMode?.("send_now")}
                  >
                    <span class="prism-sync-head">
                      <span class="prism-sync-title">{tr("sendMode.sendNowTitle")}</span>
                    </span>
                    <span class="prism-sync-desc">{tr("sendMode.sendNowDesc")}</span>
                  </button>
                </div>
              </div>
              <div class="prism-setting-subblock" data-setting-id="general-tool-steps">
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
              </div>
              <div class="prism-switch-group">
                <label class="prism-switch-row" data-setting-id="general-cost-toggle">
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

                <div class="prism-setting-subblock" data-setting-id="general-auto-compact">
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

                  {autoCompactEnabled && (() => {
                    const chatProviders = providers.filter((p) => !p.capabilities.isEmbeddingModel);
                    const activeChatProvider =
                      (activeProviderId
                        ? chatProviders.find((p) => p.id === activeProviderId)
                        : undefined) ??
                      chatProviders[0] ??
                      null;
                    const effectiveMaxContext = activeChatProvider
                      ? resolveEffectiveContextTokens(
                          activeChatProvider.maxContextTokens,
                          activeChatProvider.capabilities.contextWindow,
                        )
                      : maxContextTokens >= 2048
                        ? maxContextTokens
                        : 128_000;
                    const safePct = clampAutoCompactThresholdPct(autoCompactThresholdPct);
                    const approxTriggerTokens = Math.max(
                      1,
                      Math.round(effectiveMaxContext * (safePct / 100)),
                    );
                    const canUseNativeCompact = Boolean(
                      activeChatProvider &&
                        (activeChatProvider.category === "openai" ||
                          (activeChatProvider.category === "claude" &&
                            approxTriggerTokens >= 45_000)),
                    );
                    const fastRoute =
                      !canUseNativeCompact && activeChatProvider
                        ? resolveProviderForTask(
                            "fast",
                            providers,
                            activeChatProvider.id,
                            taskRouting,
                          ).profile
                        : null;
                    const separateFastRoute =
                      fastRoute &&
                      activeChatProvider &&
                      (fastRoute.id !== activeChatProvider.id ||
                        fastRoute.model !== activeChatProvider.model)
                        ? fastRoute
                        : null;
                    const hint = estimateAutoCompactThresholdPricing({
                      thresholdPct: safePct,
                      effectiveMaxContext,
                      capabilities: activeChatProvider?.capabilities,
                      baseUrl: activeChatProvider?.baseUrl,
                      apiStyle: activeChatProvider?.apiStyle,
                      category: activeChatProvider?.category,
                      model: activeChatProvider?.model,
                      enablePromptCaching,
                      compactionOverride: separateFastRoute
                        ? {
                            capabilities: separateFastRoute.capabilities,
                            baseUrl: separateFastRoute.baseUrl,
                            apiStyle: separateFastRoute.apiStyle,
                            category: separateFastRoute.category,
                            model: separateFastRoute.model || separateFastRoute.name,
                          }
                        : undefined,
                    });
                    const formatRate = (rate: number) =>
                      rate < 0.1 ? `$${Number(rate.toFixed(3))}` : `$${Number(rate.toFixed(2))}`;
                    const modelLabel = activeChatProvider
                      ? formatCompactModelName(activeChatProvider.model || activeChatProvider.name)
                      : "";
                    const tierLabel =
                      hint.costTier === "free"
                        ? tr("settings.autoCompactTierFree")
                        : hint.costTier === "low"
                          ? tr("settings.autoCompactTierLow")
                          : hint.costTier === "moderate"
                            ? tr("settings.autoCompactTierModerate")
                            : hint.costTier === "high"
                              ? tr("settings.autoCompactTierHigh")
                              : tr("settings.autoCompactTierUnknown");
                    const primaryPeakUsd =
                      enablePromptCaching && typeof hint.peakTurnCachedUsd === "number"
                        ? hint.peakTurnCachedUsd
                        : hint.peakTurnUncachedUsd;

                    return (
                      <div class="prism-auto-compact-panel">
                        <div class="prism-appearance-row">
                          <span class="prism-auto-compact-label">
                            {tr("settings.autoCompactThresholdLabel")}
                          </span>
                          <span class="prism-font-value">
                            {tr("settings.autoCompactThresholdValue", {
                              pct: hint.thresholdPct,
                              trigger: formatTokenCount(hint.triggerTokens),
                              max: formatTokenCount(hint.effectiveMaxContext),
                            })}
                          </span>
                        </div>

                        <div class="prism-font-controls">
                          <span class="prism-auto-compact-bound">
                            {MIN_AUTO_COMPACT_THRESHOLD_PCT}%
                          </span>
                          <input
                            type="range"
                            class="prism-range"
                            min={MIN_AUTO_COMPACT_THRESHOLD_PCT}
                            max={MAX_AUTO_COMPACT_THRESHOLD_PCT}
                            step={1}
                            value={hint.thresholdPct}
                            aria-label={tr("settings.autoCompactThresholdLabel")}
                            onInput={(e) =>
                              onChangeAutoCompactThresholdPct?.(
                                clampAutoCompactThresholdPct(
                                  Number((e.currentTarget as HTMLInputElement).value),
                                ),
                              )
                            }
                          />
                          <span class="prism-auto-compact-bound">
                            {MAX_AUTO_COMPACT_THRESHOLD_PCT}%
                          </span>
                        </div>

                        <div class="prism-model-chips">
                          {AUTO_COMPACT_THRESHOLD_PRESETS.map((presetPct) => {
                            const active = hint.thresholdPct === presetPct;
                            const label =
                              presetPct === DEFAULT_AUTO_COMPACT_THRESHOLD_PCT
                                ? tr("settings.autoCompactPresetDefault", { pct: presetPct })
                                : `${presetPct}%`;
                            return (
                              <button
                                key={presetPct}
                                type="button"
                                class={`prism-chip-btn ${active ? "is-active" : ""}`}
                                onClick={() => onChangeAutoCompactThresholdPct?.(presetPct)}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>

                        <div class={`prism-auto-compact-price-card tier-${hint.costTier}`}>
                          <div class="prism-auto-compact-price-head">
                            <span class="prism-auto-compact-model-meta">
                              {activeChatProvider
                                ? hint.hasPricing &&
                                  typeof hint.inputCostPer1M === "number" &&
                                  typeof hint.outputCostPer1M === "number"
                                  ? tr("settings.autoCompactModelRate", {
                                      model: modelLabel,
                                      inRate: formatRate(hint.inputCostPer1M),
                                      outRate: formatRate(hint.outputCostPer1M),
                                    })
                                  : tr("settings.autoCompactModelNoRate", {
                                      model: modelLabel,
                                      max: formatTokenCount(hint.effectiveMaxContext),
                                    })
                                : tr("settings.autoCompactNoProvider", {
                                    max: formatTokenCount(hint.effectiveMaxContext),
                                  })}
                            </span>
                            <span class={`prism-auto-compact-tier-badge tier-${hint.costTier}`}>
                              {tierLabel}
                            </span>
                          </div>

                          {hint.hasPricing &&
                          typeof primaryPeakUsd === "number" &&
                          typeof hint.peakTurnUncachedUsd === "number" &&
                          typeof hint.compactionCallUsd === "number" ? (
                            <div class="prism-auto-compact-metrics">
                              <div class="prism-auto-compact-metric">
                                <span class="prism-auto-compact-metric-label">
                                  {tr("settings.autoCompactPeakInputLabel")}
                                </span>
                                <span class="prism-auto-compact-metric-val">
                                  ~{formatSpendUsd(primaryPeakUsd)}
                                </span>
                                <span class="prism-auto-compact-metric-sub">
                                  {enablePromptCaching
                                    ? tr("settings.autoCompactPeakCachedSub", {
                                        uncached: `~${formatSpendUsd(hint.peakTurnUncachedUsd)}`,
                                      })
                                    : tr("settings.autoCompactPeakUncachedSub")}
                                </span>
                              </div>
                              <div class="prism-auto-compact-metric">
                                <span class="prism-auto-compact-metric-label">
                                  {tr("settings.autoCompactCompactCallLabel")}
                                </span>
                                <span class="prism-auto-compact-metric-val">
                                  ~{formatSpendUsd(hint.compactionCallUsd)}
                                </span>
                                <span class="prism-auto-compact-metric-sub">
                                  {hint.compactionRouteModel
                                    ? tr("settings.autoCompactCompactViaModel", {
                                        model: hint.compactionRouteModel,
                                      })
                                    : tr("settings.autoCompactCompactCallSub")}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div class="prism-auto-compact-note">
                              {hint.isLocalModel
                                ? tr("settings.autoCompactLocalNote")
                                : tr("settings.autoCompactUnpricedNote")}
                            </div>
                          )}

                          {hint.above200kLongContext && (
                            <div class="prism-auto-compact-advisory is-warn">
                              <span>{tr("settings.autoCompactLongContextWarn")}</span>
                              {typeof hint.suggestedUnder200kPct === "number" && (
                                <button
                                  type="button"
                                  class="prism-auto-compact-cap-btn"
                                  onClick={() =>
                                    onChangeAutoCompactThresholdPct?.(hint.suggestedUnder200kPct!)
                                  }
                                >
                                  {tr("settings.autoCompactCap200kBtn", {
                                    pct: hint.suggestedUnder200kPct,
                                  })}
                                </button>
                              )}
                            </div>
                          )}

                          {!hint.above200kLongContext && hint.lowCeilingWarning && (
                            <div class="prism-auto-compact-advisory is-info">
                              <span>{tr("settings.autoCompactLowCeilingNote")}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <label class="prism-switch-row" data-setting-id="general-native-tools">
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

                <label class="prism-switch-row" data-setting-id="general-prompt-caching">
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

                <label class="prism-switch-row" data-setting-id="general-exclude-references-rag">
                  <span class="prism-switch-copy">
                    <span class="prism-switch-title">{tr("settings.excludeReferencesRagTitle")}</span>
                    <span class="prism-switch-desc">{tr("settings.excludeReferencesRagDesc")}</span>
                  </span>
                  <span class="prism-toggle-switch">
                    <input
                      type="checkbox"
                      checked={excludeReferencesFromRag}
                      onChange={(e) =>
                        onChangeExcludeReferencesFromRag?.(
                          (e.currentTarget as HTMLInputElement).checked,
                        )
                      }
                    />
                    <span class="prism-toggle-track" aria-hidden="true" />
                  </span>
                </label>

                <label class="prism-switch-row" data-setting-id="general-item-pane-brief">
                  <span class="prism-switch-copy">
                    <span class="prism-switch-title">{tr("settings.itemPaneBriefTitle")}</span>
                    <span class="prism-switch-desc">{tr("settings.itemPaneBriefDesc")}</span>
                  </span>
                  <span class="prism-toggle-switch">
                    <input
                      type="checkbox"
                      checked={enableItemPaneBrief}
                      onChange={(e) =>
                        onChangeEnableItemPaneBrief?.((e.currentTarget as HTMLInputElement).checked)
                      }
                    />
                    <span class="prism-toggle-track" aria-hidden="true" />
                  </span>
                </label>

                <label
                  class="prism-switch-row"
                  data-setting-id="general-auto-brief"
                  style={enableItemPaneBrief ? undefined : { opacity: 0.55 }}
                >
                  <span class="prism-switch-copy">
                    <span class="prism-switch-title">{tr("settings.autoBriefTitle")}</span>
                    <span class="prism-switch-desc">{tr("settings.autoBriefDesc")}</span>
                  </span>
                  <span class="prism-toggle-switch">
                    <input
                      type="checkbox"
                      checked={autoGenerateBriefOnSelect}
                      disabled={!enableItemPaneBrief}
                      onChange={(e) =>
                        onChangeAutoGenerateBriefOnSelect?.(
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

          <div class="prism-settings-section" data-setting-id="general-agent-approval">
            <div class="prism-section-label">{tr("settings.agentApprovalSection")}</div>
            <div class="prism-appearance-card prism-agent-approval-card">
              {(() => {
                const autoCount = countAutoExecuteOperations(agentApprovalPolicy);
                const allAuto = autoCount === AGENT_APPROVAL_OPERATIONS.length;
                const allAsk = autoCount === 0;
                const readState = getCategoryApprovalState(agentApprovalPolicy, "read");
                const writeState = getCategoryApprovalState(agentApprovalPolicy, "write");
                const formatStateLabel = (state: "ask" | "auto" | "mixed") =>
                  state === "auto"
                    ? tr("settings.agentApprovalModeAuto")
                    : state === "ask"
                      ? tr("settings.agentApprovalModeAsk")
                      : tr("settings.agentApprovalStateCustom");
                const setOpMode = (
                  op: AgentApprovalOperation,
                  mode: AgentOperationExecutionMode,
                ) => {
                  onChangeAgentApprovalPolicy?.({
                    ...agentApprovalPolicy,
                    [op]: mode,
                  });
                };
                const setCategoryMode = (
                  category: AgentApprovalCategory,
                  mode: AgentOperationExecutionMode,
                ) => {
                  onChangeAgentApprovalPolicy?.(
                    setCategoryApprovalMode(agentApprovalPolicy, category, mode),
                  );
                };
                const renderOpIcon = (op: AgentApprovalOperation) => {
                  switch (op) {
                    case "read_library":
                      return <BookIcon size={13} />;
                    case "web_lookup":
                      return <GlobeIcon size={13} />;
                    case "import_paper":
                      return <GlobeIcon size={13} />;
                    case "create_annotations":
                      return <HighlighterIcon size={13} />;
                    case "manage_tags":
                      return <TagIcon size={13} />;
                    case "assign_collections":
                      return <FolderIcon size={13} />;
                    case "update_metadata":
                      return <FileTextIcon size={13} />;
                    case "create_note":
                      return <NoteIcon size={13} />;
                    case "edit_note":
                      return <EditIcon size={13} />;
                  }
                };
                const opTextKeys: Record<
                  AgentApprovalOperation,
                  { title: I18nKey; desc: I18nKey }
                > = {
                  read_library: {
                    title: "settings.agentOp.read_library",
                    desc: "settings.agentOp.read_libraryDesc",
                  },
                  web_lookup: {
                    title: "settings.agentOp.web_lookup",
                    desc: "settings.agentOp.web_lookupDesc",
                  },
                  import_paper: {
                    title: "settings.agentOp.import_paper",
                    desc: "settings.agentOp.import_paperDesc",
                  },
                  create_annotations: {
                    title: "settings.agentOp.create_annotations",
                    desc: "settings.agentOp.create_annotationsDesc",
                  },
                  manage_tags: {
                    title: "settings.agentOp.manage_tags",
                    desc: "settings.agentOp.manage_tagsDesc",
                  },
                  assign_collections: {
                    title: "settings.agentOp.assign_collections",
                    desc: "settings.agentOp.assign_collectionsDesc",
                  },
                  update_metadata: {
                    title: "settings.agentOp.update_metadata",
                    desc: "settings.agentOp.update_metadataDesc",
                  },
                  create_note: {
                    title: "settings.agentOp.create_note",
                    desc: "settings.agentOp.create_noteDesc",
                  },
                  edit_note: {
                    title: "settings.agentOp.edit_note",
                    desc: "settings.agentOp.edit_noteDesc",
                  },
                };
                const categoryGroups: Array<{
                  category: AgentApprovalCategory;
                  badgeKey: I18nKey;
                  titleKey: I18nKey;
                  descKey: I18nKey;
                  state: "ask" | "auto" | "mixed";
                  ops: readonly AgentApprovalOperation[];
                }> = [
                  {
                    category: "read",
                    badgeKey: "settings.agentApprovalBadgeRead",
                    titleKey: "settings.agentApprovalCategoryRead",
                    descKey: "settings.agentApprovalCategoryReadDesc",
                    state: readState,
                    ops: AGENT_READ_OPERATIONS,
                  },
                  {
                    category: "write",
                    badgeKey: "settings.agentApprovalBadgeWrite",
                    titleKey: "settings.agentApprovalCategoryWrite",
                    descKey: "settings.agentApprovalCategoryWriteDesc",
                    state: writeState,
                    ops: AGENT_WRITE_OPERATIONS,
                  },
                ];
                return (
                  <>
                    <div class="prism-agent-approval-head">
                      <div class="prism-agent-approval-summary-pills">
                        <span class={`prism-key-pill ${readState === "auto" ? "is-saved" : ""}`}>
                          {tr("settings.agentApprovalSummaryPill", {
                            category: tr("settings.agentApprovalBadgeRead"),
                            mode: formatStateLabel(readState),
                          })}
                        </span>
                        <span class={`prism-key-pill ${writeState === "auto" ? "is-saved" : ""}`}>
                          {tr("settings.agentApprovalSummaryPill", {
                            category: tr("settings.agentApprovalBadgeWrite"),
                            mode: formatStateLabel(writeState),
                          })}
                        </span>
                      </div>
                      <div class="prism-agent-approval-bulk">
                        <button
                          type="button"
                          class={`prism-btn-secondary prism-btn-compact ${allAsk ? "is-active" : ""}`}
                          disabled={allAsk}
                          onClick={() =>
                            onChangeAgentApprovalPolicy?.(createUniformAgentApprovalPolicy("ask"))
                          }
                        >
                          {tr("settings.agentApprovalAskAll")}
                        </button>
                        <button
                          type="button"
                          class={`prism-btn-secondary prism-btn-compact ${allAuto ? "is-active" : ""}`}
                          disabled={allAuto}
                          onClick={() =>
                            onChangeAgentApprovalPolicy?.(createUniformAgentApprovalPolicy("auto"))
                          }
                        >
                          {tr("settings.agentApprovalAutoAll")}
                        </button>
                      </div>
                    </div>
                    <p class="prism-field-hint prism-agent-approval-desc">
                      {tr("settings.agentApprovalDesc")}
                    </p>
                    {categoryGroups.map((group) => {
                      const groupTitle = tr(group.titleKey);
                      return (
                        <div key={group.category} class="prism-agent-approval-group">
                          <div class="prism-agent-approval-group-head">
                            <div class="prism-agent-approval-group-meta">
                              <div class="prism-agent-approval-group-title-row">
                                <span
                                  class={`prism-perm-badge ${
                                    group.category === "read" ? "is-read" : "is-write"
                                  }`}
                                >
                                  {tr(group.badgeKey)}
                                </span>
                                <span class="prism-agent-approval-group-title">{groupTitle}</span>
                                {group.state === "mixed" && (
                                  <span class="prism-perm-badge is-custom">
                                    {tr("settings.agentApprovalStateCustom")}
                                  </span>
                                )}
                              </div>
                              <span class="prism-agent-approval-sub">{tr(group.descKey)}</span>
                            </div>
                            <div
                              class="prism-approval-mode-seg"
                              role="radiogroup"
                              aria-label={groupTitle}
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={group.state === "ask"}
                                class={`prism-approval-mode-btn ${
                                  group.state === "ask" ? "is-active is-ask" : ""
                                }`}
                                onClick={() => setCategoryMode(group.category, "ask")}
                              >
                                {tr("settings.agentApprovalModeAsk")}
                              </button>
                              <button
                                type="button"
                                role="radio"
                                aria-checked={group.state === "auto"}
                                class={`prism-approval-mode-btn ${
                                  group.state === "auto" ? "is-active is-auto" : ""
                                }`}
                                onClick={() => setCategoryMode(group.category, "auto")}
                              >
                                {tr("settings.agentApprovalModeAuto")}
                              </button>
                            </div>
                          </div>
                          <div class="prism-agent-approval-list">
                            {group.ops.map((op) => {
                              const mode =
                                agentApprovalPolicy[op] ?? DEFAULT_AGENT_APPROVAL_POLICY[op];
                              const keys = opTextKeys[op];
                              const titleText = tr(keys.title);
                              return (
                                <div
                                  key={op}
                                  class={`prism-agent-approval-row ${
                                    mode === "auto" ? "is-auto" : "is-ask"
                                  }`}
                                >
                                  <div class="prism-agent-approval-left">
                                    <span class="prism-agent-approval-icon" aria-hidden="true">
                                      {renderOpIcon(op)}
                                    </span>
                                    <div class="prism-agent-approval-copy">
                                      <span class="prism-agent-approval-title">{titleText}</span>
                                      <span class="prism-agent-approval-sub">{tr(keys.desc)}</span>
                                    </div>
                                  </div>
                                  <div
                                    class="prism-approval-mode-seg"
                                    role="radiogroup"
                                    aria-label={titleText}
                                  >
                                    <button
                                      type="button"
                                      role="radio"
                                      aria-checked={mode === "ask"}
                                      class={`prism-approval-mode-btn ${
                                        mode === "ask" ? "is-active is-ask" : ""
                                      }`}
                                      onClick={() => setOpMode(op, "ask")}
                                    >
                                      {tr("settings.agentApprovalModeAsk")}
                                    </button>
                                    <button
                                      type="button"
                                      role="radio"
                                      aria-checked={mode === "auto"}
                                      class={`prism-approval-mode-btn ${
                                        mode === "auto" ? "is-active is-auto" : ""
                                      }`}
                                      onClick={() => setOpMode(op, "auto")}
                                    >
                                      {tr("settings.agentApprovalModeAuto")}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                    <p class="prism-field-hint prism-agent-approval-foot">
                      {tr("settings.agentApprovalMcpHint")}
                    </p>
                  </>
                );
              })()}
            </div>
          </div>

          <div class="prism-settings-section" data-setting-id="general-sync">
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

          <div class="prism-settings-section" data-setting-id="general-updates">
            <div class="prism-section-label">{tr("updates.sectionTitle")}</div>
            <div class="prism-appearance-card prism-updates-card">
              <div class="prism-appearance-row">
                <span class="prism-appearance-label">
                  {tr("updates.currentVersion")}: <strong>v{appVersion}</strong>
                </span>
                <span
                  class={`prism-key-pill ${
                    updateState?.status === "update-available" ||
                    updateState?.status === "downloading" ||
                    updateState?.status === "installing" ||
                    updateState?.status === "installed"
                      ? "is-saved"
                      : updateState?.status === "error"
                        ? "is-missing"
                        : ""
                  }`}
                >
                  {updateState?.status === "checking"
                    ? tr("updates.statusChecking")
                    : updateState?.status === "downloading"
                      ? typeof updateState.installProgress === "number" &&
                        updateState.installProgress > 0
                        ? tr("updates.statusDownloadingPct", {
                            percent: String(updateState.installProgress),
                          })
                        : tr("updates.statusDownloading")
                      : updateState?.status === "installing"
                        ? tr("updates.statusInstalling")
                        : updateState?.status === "installed" && updateState.latestVersion
                          ? tr("updates.statusInstalled", { version: updateState.latestVersion })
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
                  class={`prism-btn-secondary prism-btn-inline-icon${updateState?.status === "checking" ? " is-spinning" : ""}`}
                  disabled={
                    updateState?.status === "checking" ||
                    updateState?.status === "downloading" ||
                    updateState?.status === "installing"
                  }
                  onClick={() => onCheckForUpdates?.()}
                >
                  <RefreshIcon size={13} />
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
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  onClick={() => onOpenExternalUrl?.(getOfficialDocsUrl(locale))}
                >
                  <BookIcon size={13} />
                  <span>{tr("updates.docsBtn")}</span>
                </button>
                {onReplayTour && (
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-inline-icon"
                    onClick={onReplayTour}
                  >
                    <SparklesIcon size={13} />
                    <span>{tr("tour.replaySettingsBtn")}</span>
                  </button>
                )}
                {updateState?.checkedAt && (
                  <span class="prism-field-hint">
                    {tr("updates.lastChecked", {
                      time: formatRelativeTime(updateState.checkedAt, locale),
                    })}
                  </span>
                )}
              </div>

              {(updateState?.status === "update-available" ||
                updateState?.status === "downloading" ||
                updateState?.status === "installing") &&
                updateState.latestVersion && (
                  <div
                    class={`prism-callout ${
                      updateState.activeStreamWarning ? "is-warn" : "is-info"
                    } prism-update-callout`}
                  >
                    <div class="prism-callout-text">
                      <strong>
                        {tr("updates.availableTitle", { version: updateState.latestVersion })}
                      </strong>
                      <div>
                        {updateState.activeStreamWarning
                          ? tr("updates.activeStreamWarning")
                          : tr("updates.availableGuide")}
                      </div>
                      {(updateState.releaseNotes || (updateState.releaseHistory?.length ?? 0) > 0) && (
                        <ReleaseChangelogBox
                          releaseNotes={updateState.releaseNotes}
                          releaseHistory={updateState.releaseHistory}
                          currentVersion={updateState.currentVersion}
                          version={updateState.latestVersion}
                          locale={locale}
                          compact
                        />
                      )}
                      {(updateState.status === "downloading" ||
                        updateState.status === "installing") && (
                        <div class="prism-update-progress-track" aria-hidden="true">
                          <div
                            class="prism-update-progress-fill"
                            style={{
                              width: `${
                                updateState.status === "installing"
                                  ? 100
                                  : Math.max(8, updateState.installProgress ?? 8)
                              }%`,
                            }}
                          />
                        </div>
                      )}
                      {updateState.installError && (
                        <div class="prism-update-inline-error">
                          {tr("updates.installFailed", { error: updateState.installError })}
                        </div>
                      )}
                    </div>
                    <div class="prism-update-callout-actions">
                      <button
                        type="button"
                        class={`prism-btn-primary prism-btn-inline-icon${
                          updateState.status === "downloading" ||
                          updateState.status === "installing"
                            ? " is-spinning"
                            : ""
                        }`}
                        disabled={
                          updateState.status === "downloading" ||
                          updateState.status === "installing"
                        }
                        onClick={() =>
                          onInstallUpdate?.(Boolean(updateState.activeStreamWarning))
                        }
                      >
                        {updateState.status === "downloading" ||
                        updateState.status === "installing" ? (
                          <RefreshIcon size={13} />
                        ) : (
                          <DownloadIcon size={13} />
                        )}
                        <span>
                          {updateState.status === "downloading"
                            ? typeof updateState.installProgress === "number" &&
                              updateState.installProgress > 0
                              ? tr("updates.statusDownloadingPct", {
                                  percent: String(updateState.installProgress),
                                })
                              : tr("updates.statusDownloading")
                            : updateState.status === "installing"
                              ? tr("updates.statusInstalling")
                              : updateState.activeStreamWarning
                                ? tr("updates.installAnywayBtn")
                                : tr("updates.installBtn", {
                                    version: updateState.latestVersion,
                                  })}
                        </span>
                      </button>
                      <button
                        type="button"
                        class="prism-btn-secondary"
                        disabled={
                          updateState.status === "downloading" ||
                          updateState.status === "installing"
                        }
                        onClick={() => onOpenAddonsManager?.()}
                      >
                        {tr("updates.openAddonsBtn")}
                      </button>
                    </div>
                  </div>
                )}

              {updateState?.status === "installed" && updateState.latestVersion && (
                <div class="prism-callout is-info">
                  <div class="prism-callout-text">
                    <strong>
                      {tr("updates.installedTitle", { version: updateState.latestVersion })}
                    </strong>
                    <div>{tr("updates.installedGuide")}</div>
                  </div>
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

          {libraryActionDraft && (
            <div
              class="prism-settings-modal-backdrop"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                  setLibraryActionDraft(null);
                }
              }}
            >
              <div
                class="prism-settings-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="prism-lib-action-modal-title"
              >
                <div class="prism-settings-modal-head">
                  <div class="prism-settings-modal-head-main">
                    <span class="prism-settings-modal-icon" aria-hidden="true">
                      <ZapIcon size={14} />
                    </span>
                    <h2 id="prism-lib-action-modal-title" class="prism-settings-modal-title">
                      {libraryActionDraft.isNew
                        ? tr("settings.libraryActionsModalAddTitle")
                        : tr("settings.libraryActionsModalEditTitle")}
                    </h2>
                    <span
                      class={`prism-skill-pill ${libraryActionDraft.source === "user" ? "is-custom" : ""}`}
                    >
                      {libraryActionDraft.source === "builtin"
                        ? tr("common.builtin")
                        : tr("common.custom")}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="prism-settings-modal-close"
                    aria-label={tr("common.close")}
                    onClick={() => setLibraryActionDraft(null)}
                  >
                    <CloseIcon size={15} />
                  </button>
                </div>

                <form
                  class="prism-settings-modal-form"
                  onSubmit={handleSaveLibraryActionModal}
                >
                  <div class="prism-settings-modal-body">
                    <label class="prism-field">
                      <span class="prism-field-label">
                        {tr("settings.libraryActionsFieldName")}
                      </span>
                      <input
                        ref={libraryActionLabelInputRef}
                        type="text"
                        class="prism-input"
                        required
                        maxLength={MAX_LIBRARY_ACTION_LABEL_CHARS}
                        placeholder={tr("settings.libraryActionsFieldNamePh")}
                        value={libraryActionDraft.label}
                        onInput={(e) =>
                          setLibraryActionDraft({
                            ...libraryActionDraft,
                            label: (e.currentTarget as HTMLInputElement).value,
                          })
                        }
                      />
                    </label>

                    <div class="prism-eco-grid">
                      <div class="prism-field">
                        <span class="prism-field-label">
                          {tr("settings.libraryActionsFieldType")}
                        </span>
                        <PrismSelect
                          size="sm"
                          value={libraryActionDraft.kind}
                          ariaLabel={tr("settings.libraryActionsFieldType")}
                          options={[
                            {
                              value: "prompt",
                              label: tr("settings.libraryActionsTypePrompt"),
                            },
                            {
                              value: "extraction_matrix",
                              label: tr("settings.libraryActionsTypeMatrix"),
                            },
                            {
                              value: "citation_graph",
                              label: tr("settings.libraryActionsTypeGraph"),
                            },
                            {
                              value: "contradiction_radar",
                              label: tr("settings.libraryActionsTypeRadar"),
                            },
                            {
                              value: "paper_triage",
                              label: tr("settings.libraryActionsTypeTriage"),
                            },
                            {
                              value: "slides_studio",
                              label: tr("settings.libraryActionsTypeSlides"),
                            },
                            {
                              value: "benchmark_explorer",
                              label: tr("settings.libraryActionsTypeBenchmark"),
                            },
                            {
                              value: "audit_numbers",
                              label: tr("settings.libraryActionsTypeAudit"),
                            },
                            {
                              value: "toy_repro",
                              label: tr("settings.libraryActionsTypeToyRepro"),
                            },
                            {
                              value: "code_bridge",
                              label: tr("settings.libraryActionsTypeCodeBridge"),
                            },
                            {
                              value: "deep_research",
                              label: tr("settings.libraryActionsTypeDeepResearch"),
                            },
                            {
                              value: "paper_diff",
                              label: tr("settings.libraryActionsTypePaperDiff"),
                            },
                            {
                              value: "research_gaps",
                              label: tr("settings.libraryActionsTypeResearchGaps"),
                            },
                            {
                              value: "upgrade_preprints",
                              label: tr("settings.libraryActionsTypeUpgradePreprints"),
                            },
                            {
                              value: "reading_queue",
                              label: tr("settings.libraryActionsTypeReadingQueue"),
                            },
                            {
                              value: "guided_read",
                              label: tr("settings.libraryActionsTypeGuidedRead"),
                            },
                            {
                              value: "reading_path",
                              label: tr("settings.libraryActionsTypeReadingPath"),
                            },
                            {
                              value: "controlled_auto_tag",
                              label: tr("settings.libraryActionsTypeControlledTag"),
                            },
                          ]}
                          onChange={(val) =>
                            setLibraryActionDraft({
                              ...libraryActionDraft,
                              kind:
                                val === "extraction_matrix"
                                  ? "extraction_matrix"
                                  : val === "citation_graph"
                                    ? "citation_graph"
                                    : val === "contradiction_radar"
                                      ? "contradiction_radar"
                                      : val === "paper_triage"
                                        ? "paper_triage"
                                        : val === "slides_studio"
                                          ? "slides_studio"
                                          : val === "benchmark_explorer"
                                            ? "benchmark_explorer"
                                            : val === "audit_numbers"
                                              ? "audit_numbers"
                                              : val === "toy_repro"
                                                ? "toy_repro"
                                                : val === "code_bridge"
                                                  ? "code_bridge"
                                                  : val === "deep_research"
                                                    ? "deep_research"
                                                    : val === "paper_diff"
                                                      ? "paper_diff"
                                                      : val === "research_gaps"
                                                        ? "research_gaps"
                                                        : val === "upgrade_preprints"
                                                          ? "upgrade_preprints"
                                                          : val === "reading_queue"
                                                            ? "reading_queue"
                                                            : val === "guided_read"
                                                              ? "guided_read"
                                                              : val === "reading_path"
                                                                ? "reading_path"
                                                                : val === "controlled_auto_tag"
                                                                  ? "controlled_auto_tag"
                                                                  : "prompt",
                            })
                          }
                        />
                      </div>

                      <div class="prism-field">
                        <span class="prism-field-label">
                          {tr("settings.libraryActionsFieldScope")}
                        </span>
                        <PrismSelect
                          size="sm"
                          value={libraryActionDraft.selectionScope}
                          ariaLabel={tr("settings.libraryActionsFieldScope")}
                          options={[
                            {
                              value: "any",
                              label: tr("settings.libraryActionsScopeAny"),
                            },
                            {
                              value: "single",
                              label: tr("settings.libraryActionsScopeSingle"),
                            },
                            {
                              value: "multi",
                              label: tr("settings.libraryActionsScopeMulti"),
                            },
                          ]}
                          onChange={(val) =>
                            setLibraryActionDraft({
                              ...libraryActionDraft,
                              selectionScope:
                                val === "single" || val === "multi" ? val : "any",
                            })
                          }
                        />
                      </div>
                    </div>

                    {libraryActionDraft.kind === "prompt" && (
                      <>
                        {availableSkills.length > 0 && (
                          <div class="prism-field">
                            <span class="prism-field-label">
                              {tr("settings.libraryActionsFieldSkill")}
                            </span>
                            <PrismSelect
                              size="sm"
                              value={libraryActionDraft.skillId}
                              ariaLabel={tr("settings.libraryActionsFieldSkill")}
                              options={[
                                {
                                  value: "",
                                  label: tr("settings.libraryActionsSkillNone"),
                                },
                                ...availableSkills
                                  .filter((s) => s.enabled)
                                  .map((s) => ({
                                    value: s.id,
                                    label: `${s.trigger} — ${s.name}`,
                                  })),
                              ]}
                              onChange={(skillId) => {
                                const picked = availableSkills.find((s) => s.id === skillId);
                                setLibraryActionDraft((prev) => {
                                  if (!prev) return prev;
                                  const nextPrompt =
                                    !prev.prompt.trim() && picked
                                      ? `${picked.trigger} ${picked.description}`
                                      : prev.prompt;
                                  const nextLabel =
                                    !prev.label.trim() && picked ? picked.name : prev.label;
                                  return {
                                    ...prev,
                                    skillId,
                                    label: nextLabel,
                                    prompt: nextPrompt,
                                  };
                                });
                              }}
                            />
                          </div>
                        )}

                        <label class="prism-field">
                          <span class="prism-field-label">
                            {tr("settings.libraryActionsFieldPrompt")}
                          </span>
                          <textarea
                            class="prism-input prism-textarea-field"
                            rows={4}
                            required
                            maxLength={MAX_LIBRARY_ACTION_PROMPT_CHARS}
                            placeholder={tr("settings.libraryActionsFieldPromptPh")}
                            value={libraryActionDraft.prompt}
                            onInput={(e) =>
                              setLibraryActionDraft({
                                ...libraryActionDraft,
                                prompt: (e.currentTarget as HTMLTextAreaElement).value,
                              })
                            }
                          />
                          <span class="prism-field-hint">
                            {tr("settings.libraryActionsPlaceholdersHint")}
                          </span>
                        </label>

                        <label class="prism-switch-row">
                          <span class="prism-switch-copy">
                            <span class="prism-switch-title">
                              {tr("settings.libraryActionsSendNowTitle")}
                            </span>
                            <span class="prism-switch-desc">
                              {tr("settings.libraryActionsSendNowDesc")}
                            </span>
                          </span>
                          <span class="prism-toggle-switch">
                            <input
                              type="checkbox"
                              checked={libraryActionDraft.sendImmediately}
                              onChange={(e) =>
                                setLibraryActionDraft({
                                  ...libraryActionDraft,
                                  sendImmediately: (e.currentTarget as HTMLInputElement).checked,
                                })
                              }
                            />
                            <span class="prism-toggle-track" aria-hidden="true" />
                          </span>
                        </label>
                      </>
                    )}

                    <label class="prism-switch-row">
                      <span class="prism-switch-copy">
                        <span class="prism-switch-title">
                          {tr("settings.libraryActionsEnabledTitle")}
                        </span>
                        <span class="prism-switch-desc">
                          {tr("settings.libraryActionsEnabledDesc")}
                        </span>
                      </span>
                      <span class="prism-toggle-switch">
                        <input
                          type="checkbox"
                          checked={libraryActionDraft.enabled}
                          onChange={(e) =>
                            setLibraryActionDraft({
                              ...libraryActionDraft,
                              enabled: (e.currentTarget as HTMLInputElement).checked,
                            })
                          }
                        />
                        <span class="prism-toggle-track" aria-hidden="true" />
                      </span>
                    </label>
                  </div>

                  <div class="prism-settings-modal-foot">
                    <span class="prism-settings-modal-foot-hint">{tr("skills.escHint")}</span>
                    <div class="prism-settings-modal-foot-actions">
                      <button
                        type="button"
                        class="prism-btn-secondary"
                        onClick={() => setLibraryActionDraft(null)}
                      >
                        {tr("common.cancel")}
                      </button>
                      <button
                        type="submit"
                        class="prism-btn-primary"
                        disabled={
                          !libraryActionDraft.label.trim() ||
                          (libraryActionDraft.kind === "prompt" &&
                            !libraryActionDraft.prompt.trim())
                        }
                      >
                        {libraryActionDraft.isNew
                          ? tr("settings.libraryActionsSaveNewBtn")
                          : tr("common.save")}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
