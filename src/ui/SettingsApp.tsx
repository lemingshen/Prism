import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  DEFAULT_AGENT_APPROVAL_POLICY,
  sanitizeAgentApprovalPolicy,
} from "../core/agentApproval";
import {
  DEFAULT_SEND_WHILE_STREAMING_MODE,
  sanitizeSendWhileStreamingMode,
} from "../core/chat/messageQueue";
import { PLUGIN_NAME } from "../core/config";
import {
  createTranslator,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type I18nKey,
  type UiLocalePreference,
} from "../core/i18n";
import {
  DEFAULT_LIBRARY_ACTIONS_CONFIG,
  sanitizeLibraryActionsConfig,
} from "../core/libraryActions";
import { DEFAULT_RESEARCH_PERSONA, resolveTargetResponseLanguage } from "../core/persona";
import { DEFAULT_PRIVACY_GUARD_CONFIG, isPrivacyGuardActive } from "../core/privacyGuard";
import {
  clampAutoCompactThresholdPct,
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
} from "../core/providers/catalog";
import {
  buildSettingsSearchCatalog,
  groupSettingsSearchResultsByTab,
  searchSettings,
  splitHighlightSegments,
  type SettingsSearchEntry,
  type SettingsSearchTabId,
} from "../core/settingsSearch";
import { clampMonthlySpendAlertUsd, formatSpendUsd } from "../core/spendTracker";
import { DEFAULT_TAG_TAXONOMY_CONFIG, sanitizeTagTaxonomyConfig } from "../core/tagTaxonomy";
import { DEFAULT_TOGGLE_SHORTCUT, normalizeShortcutSpec } from "../core/uiHelpers";
import {
  BRIDGE_CHANNEL,
  type AgentApprovalPolicyConfig,
  type ConnectionTestResult,
  type DiagnosticsReportSnapshot,
  type EcosystemStateSnapshot,
  type FeedbackMetaSnapshot,
  type FeedbackSubmitInput,
  type FeedbackSubmitResult,
  type HarvestedLibraryTag,
  type HostToUiMessage,
  type InboundMcpTestResult,
  type LibraryCollectionOption,
  type LibraryContextActionsConfig,
  type ModelsListResult,
  type PinnedModelRoute,
  type PrivacyGuardConfig,
  type ProviderCategory,
  type ProviderProfileSummary,
  type ProviderSaveInput,
  type ResearchPersonaConfig,
  type SemanticIndexStatus,
  type SendWhileStreamingMode,
  type SettingsBackupImportPreview,
  type SkillRibbonLayout,
  type SpendDashboardSnapshot,
  type StarterPromptItem,
  type StorageMode,
  type TagHygieneReport,
  type TagHygieneUndoSnapshot,
  type TagTaxonomyConfig,
  type TaskRoutingConfig,
  type ThemeSnapshot,
  type UiToHostMessage,
  type UpdateCheckState,
} from "../core/types";
import {
  BookIcon,
  ChevronRightIcon,
  CloseIcon,
  DatabaseIcon,
  ExternalWindowIcon,
  GlobeIcon,
  KeyIcon,
  MessageSquareIcon,
  PrismIcon,
  RouteIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersIcon,
  SparklesIcon,
} from "./components/Icons";
import { getOfficialDocsUrl } from "../core/updateChecker";
import { DiagnosticsReportModal } from "./components/DiagnosticsReportModal";
import { EcosystemSettings } from "./components/EcosystemSettings";
import { FeedbackPanel } from "./components/FeedbackPanel";
import { ProviderSettings, type SettingsSectionTab } from "./components/ProviderSettings";
import { SpendPrivacySettings } from "./components/SpendPrivacySettings";
import { TagTaxonomyPanel } from "./components/TagTaxonomyPanel";
import { I18nProvider } from "./i18nContext";

interface WindowWithArgs extends Window {
  arguments?: unknown[];
}

function getHostWindow(): Window | null {
  const opener = window.opener as Window | null | undefined;
  if (opener && !opener.closed && opener !== window) {
    return opener;
  }
  const arg0 = (window as WindowWithArgs).arguments?.[0] as Window | undefined;
  if (arg0 && !arg0.closed && arg0 !== window) {
    return arg0;
  }
  if (window.parent && window.parent !== window) {
    return window.parent;
  }
  return null;
}

const URL_PARAMS = new URLSearchParams(window.location.search);
const BRIDGE_TOKEN = URL_PARAMS.get("token") ?? undefined;

function postToHost(message: UiToHostMessage): boolean {
  try {
    const target = getHostWindow();
    if (target) {
      target.postMessage(
        {
          ...message,
          sourceKind: "settings",
          token: BRIDGE_TOKEN,
        },
        "*",
      );
      return true;
    }
  } catch {
    // Ignore postMessage failure in detached preview
  }
  return false;
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  for (const [name, value] of Object.entries(theme.vars)) {
    root.style.setProperty(name, value);
  }
}

const NAV_ITEMS: Array<{
  id: SettingsSectionTab;
  labelKey: I18nKey;
  subtitleKey: I18nKey;
}> = [
  { id: "general", labelKey: "settings.nav.general", subtitleKey: "settings.nav.generalSub" },
  { id: "providers", labelKey: "settings.nav.providers", subtitleKey: "settings.nav.providersSub" },
  { id: "routing", labelKey: "settings.nav.routing", subtitleKey: "settings.nav.routingSub" },
  { id: "index", labelKey: "settings.nav.index", subtitleKey: "settings.nav.indexSub" },
  { id: "mcp", labelKey: "settings.nav.mcp", subtitleKey: "settings.nav.mcpSub" },
  { id: "skills", labelKey: "settings.nav.skills", subtitleKey: "settings.nav.skillsSub" },
  { id: "usage", labelKey: "settings.nav.usage", subtitleKey: "settings.nav.usageSub" },
  { id: "feedback", labelKey: "settings.nav.feedback", subtitleKey: "settings.nav.feedbackSub" },
];

export function SettingsApp(): JSX.Element {
  const [activeTab, setActiveTab] = useState<SettingsSectionTab>("general");
  const [version, setVersion] = useState<string>("1.0.0");
  const [providers, setProviders] = useState<ProviderProfileSummary[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [taskRouting, setTaskRouting] = useState<TaskRoutingConfig>({});
  const [storageMode, setStorageMode] = useState<StorageMode>("attachment");
  const [fontSize, setFontSize] = useState<number>(13);
  const [uiFontSize, setUiFontSize] = useState<number>(13);
  const [toggleShortcut, setToggleShortcut] = useState<string>(DEFAULT_TOGGLE_SHORTCUT);
  const [platform, setPlatform] = useState<"mac" | "win" | "linux">("mac");
  const [maxContextTokens, setMaxContextTokens] = useState<number>(0);
  const [maxToolSteps, setMaxToolSteps] = useState<number>(6);
  const [showCostEstimates, setShowCostEstimates] = useState<boolean>(true);
  const [autoCompactEnabled, setAutoCompactEnabled] = useState<boolean>(true);
  const [autoCompactThresholdPct, setAutoCompactThresholdPct] = useState<number>(
    DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  );
  const [skillRibbonVisible, setSkillRibbonVisible] = useState<boolean>(true);
  const [skillRibbonLayout, setSkillRibbonLayout] = useState<SkillRibbonLayout>("scroll");
  const [enableItemPaneBrief, setEnableItemPaneBrief] = useState<boolean>(true);
  const [autoGenerateBriefOnSelect, setAutoGenerateBriefOnSelect] = useState<boolean>(false);
  const [sendWhileStreamingMode, setSendWhileStreamingMode] = useState<SendWhileStreamingMode>(
    DEFAULT_SEND_WHILE_STREAMING_MODE,
  );
  const [enableProviderNativeTools, setEnableProviderNativeTools] = useState<boolean>(true);
  const [enablePromptCaching, setEnablePromptCaching] = useState<boolean>(true);
  const [excludeReferencesFromRag, setExcludeReferencesFromRag] = useState<boolean>(true);
  const [diagnosticsReport, setDiagnosticsReport] = useState<DiagnosticsReportSnapshot | null>(
    null,
  );
  const [showDiagnosticsModal, setShowDiagnosticsModal] = useState<boolean>(false);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState<boolean>(false);
  const [copiedDiagnosticsReport, setCopiedDiagnosticsReport] = useState<boolean>(false);
  const pendingCopyDiagnosticsRef = useRef<boolean>(false);
  const [autoTaskRouting, setAutoTaskRouting] = useState<boolean>(true);
  const [researchPersona, setResearchPersona] = useState<ResearchPersonaConfig>(
    DEFAULT_RESEARCH_PERSONA,
  );
  const [libraryCollections, setLibraryCollections] = useState<LibraryCollectionOption[]>([]);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const [starterPrompts, setStarterPrompts] = useState<StarterPromptItem[]>([]);
  const [libraryActions, setLibraryActions] = useState<LibraryContextActionsConfig>(
    DEFAULT_LIBRARY_ACTIONS_CONFIG,
  );
  const [tagTaxonomy, setTagTaxonomy] = useState<TagTaxonomyConfig>(DEFAULT_TAG_TAXONOMY_CONFIG);
  const [harvestedLibraryTags, setHarvestedLibraryTags] = useState<HarvestedLibraryTag[] | null>(
    null,
  );
  const [harvestLoading, setHarvestLoading] = useState<boolean>(false);
  const [harvestError, setHarvestError] = useState<string | null>(null);
  const [tagHygieneReport, setTagHygieneReport] = useState<TagHygieneReport | null>(null);
  const [hygieneLoading, setHygieneLoading] = useState<boolean>(false);
  const [hygieneAiLoading, setHygieneAiLoading] = useState<boolean>(false);
  const [hygieneAiMeta, setHygieneAiMeta] = useState<{
    mode?: "fast_llm" | "embedding";
    model?: string;
    skippedProtected?: number;
  } | null>(null);
  const [hygieneError, setHygieneError] = useState<string | null>(null);
  const [hygieneApplying, setHygieneApplying] = useState<boolean>(false);
  const [hygieneNotice, setHygieneNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [lastTagHygieneUndo, setLastTagHygieneUndo] = useState<TagHygieneUndoSnapshot | null>(null);
  const [importedTaxonomyFile, setImportedTaxonomyFile] = useState<{
    token: number;
    content: string;
  } | null>(null);
  const [taxonomyFileNotice, setTaxonomyFileNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [pinnedModels, setPinnedModels] = useState<PinnedModelRoute[]>([]);
  const [openAddLibraryActionToken, setOpenAddLibraryActionToken] = useState<number>(0);
  const [spendDashboard, setSpendDashboard] = useState<SpendDashboardSnapshot | null>(null);
  const [monthlySpendAlertUsd, setMonthlySpendAlertUsd] = useState<number>(0);
  const [privacyGuard, setPrivacyGuard] = useState<PrivacyGuardConfig>(
    DEFAULT_PRIVACY_GUARD_CONFIG,
  );
  const [agentApprovalPolicy, setAgentApprovalPolicy] = useState<AgentApprovalPolicyConfig>(
    DEFAULT_AGENT_APPROVAL_POLICY,
  );
  const [updateState, setUpdateState] = useState<UpdateCheckState | null>(null);
  const [feedbackMeta, setFeedbackMeta] = useState<FeedbackMetaSnapshot | null>(null);
  const [submittingFeedback, setSubmittingFeedback] = useState<boolean>(false);
  const [feedbackResult, setFeedbackResult] = useState<FeedbackSubmitResult | null>(null);
  const [pendingNewProviderCategory, setPendingNewProviderCategory] =
    useState<ProviderCategory | null>(null);
  const [backupNotice, setBackupNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [pendingBackupImport, setPendingBackupImport] = useState<{
    rawJson: string;
    preview: SettingsBackupImportPreview;
  } | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [semanticIndexStatus, setSemanticIndexStatus] = useState<SemanticIndexStatus | null>(null);
  const [ecosystemState, setEcosystemState] = useState<EcosystemStateSnapshot | null>(null);
  const [mcpTestResults, setMcpTestResults] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});
  const [testingMcpIds, setTestingMcpIds] = useState<Record<string, boolean>>({});
  const [inboundMcpTestResult, setInboundMcpTestResult] = useState<InboundMcpTestResult | null>(
    null,
  );
  const [testingInboundMcp, setTestingInboundMcp] = useState(false);
  const [skillBackupNotice, setSkillBackupNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({});
  const [testingIds, setTestingIds] = useState<Record<string, boolean>>({});
  const [modelsResults, setModelsResults] = useState<Record<string, ModelsListResult>>({});
  const [fetchingModelsIds, setFetchingModelsIds] = useState<Record<string, boolean>>({});

  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedSearchIndex, setSelectedSearchIndex] = useState<number>(0);
  const [navigationResetKey, setNavigationResetKey] = useState<number>(0);
  const [pendingSettingAnchor, setPendingSettingAnchor] = useState<{
    anchorId: string;
    token: number;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const prefsScrollRef = useRef<HTMLDivElement>(null);
  const spotlightTimerRef = useRef<number | null>(null);
  const spotlightElRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    document.documentElement.style.setProperty("--prism-font-size", `${clampFontSize(fontSize)}px`);
  }, [fontSize]);

  useEffect(() => {
    const clamped = clampUiFontSize(uiFontSize);
    const root = document.documentElement;
    root.style.setProperty("--prism-ui-font-size", `${clamped}px`);
    root.style.setProperty("--prism-ui-scale", String(clamped / 13));
  }, [uiFontSize]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setVersion(data.version || "1.0.0");
          setPlatform(data.platform);
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          setToggleShortcut(normalizeShortcutSpec(data.toggleShortcut));
          if (typeof data.maxContextTokens === "number") {
            setMaxContextTokens(data.maxContextTokens);
          }
          setMaxToolSteps(clampMaxToolSteps(data.maxToolSteps));
          setShowCostEstimates(Boolean(data.showCostEstimates));
          setAutoCompactEnabled(data.autoCompactEnabled !== false);
          if (typeof data.autoCompactThresholdPct === "number") {
            setAutoCompactThresholdPct(clampAutoCompactThresholdPct(data.autoCompactThresholdPct));
          }
          setSkillRibbonVisible(data.skillRibbonVisible !== false);
          if (data.skillRibbonLayout === "wrap" || data.skillRibbonLayout === "scroll") {
            setSkillRibbonLayout(data.skillRibbonLayout);
          }
          setEnableItemPaneBrief(data.enableItemPaneBrief !== false);
          setAutoGenerateBriefOnSelect(data.autoGenerateBriefOnSelect === true);
          if (data.sendWhileStreamingMode !== undefined) {
            setSendWhileStreamingMode(sanitizeSendWhileStreamingMode(data.sendWhileStreamingMode));
          }
          setEnableProviderNativeTools(data.enableProviderNativeTools !== false);
          setEnablePromptCaching(data.enablePromptCaching !== false);
          setExcludeReferencesFromRag(data.excludeReferencesFromRag !== false);
          setAutoTaskRouting(data.autoTaskRouting !== false);
          if (data.researchPersona) {
            setResearchPersona(data.researchPersona);
          }
          if (data.libraryCollections) {
            setLibraryCollections(data.libraryCollections);
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          if (data.starterPrompts) {
            setStarterPrompts(data.starterPrompts);
          }
          if (data.libraryActions) {
            setLibraryActions(sanitizeLibraryActionsConfig(data.libraryActions));
          }
          if (data.tagTaxonomy) {
            setTagTaxonomy(sanitizeTagTaxonomyConfig(data.tagTaxonomy));
          }
          if (Array.isArray(data.pinnedModels)) {
            setPinnedModels(data.pinnedModels);
          }
          if (typeof data.monthlySpendAlertUsd === "number") {
            setMonthlySpendAlertUsd(clampMonthlySpendAlertUsd(data.monthlySpendAlertUsd));
          }
          if (data.privacyGuard) {
            setPrivacyGuard(data.privacyGuard);
          }
          if (data.agentApprovalPolicy) {
            setAgentApprovalPolicy(sanitizeAgentApprovalPolicy(data.agentApprovalPolicy));
          }
          if (data.spendDashboard) {
            setSpendDashboard(data.spendDashboard);
          }
          if (data.updateState) {
            setUpdateState(data.updateState);
          }
          if (data.feedbackMeta) {
            setFeedbackMeta(data.feedbackMeta);
          }
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          setTaskRouting(data.taskRouting ?? {});
          if (data.modelsByProvider) {
            const savedIds = new Set(data.providers.map((p) => p.id));
            setModelsResults((prev) => {
              const next = { ...prev };
              for (const savedId of savedIds) {
                const live = data.modelsByProvider![savedId];
                if (live && live.length > 0) {
                  next[savedId] = {
                    profileId: savedId,
                    ok: true,
                    models: live,
                    ...(next[savedId]?.modelContextWindows
                      ? { modelContextWindows: next[savedId]!.modelContextWindows }
                      : {}),
                  };
                } else if (next[savedId]?.ok) {
                  delete next[savedId];
                }
              }
              return next;
            });
          }
          setProviderError(null);
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:refreshAllModels" });
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getEcosystemState" });
          break;
        }
        case "host:providersUpdated": {
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          setTaskRouting(data.taskRouting ?? {});
          if (data.modelsByProvider) {
            const savedIds = new Set(data.providers.map((p) => p.id));
            setModelsResults((prev) => {
              const next = { ...prev };
              for (const savedId of savedIds) {
                const live = data.modelsByProvider![savedId];
                if (live && live.length > 0) {
                  next[savedId] = {
                    profileId: savedId,
                    ok: true,
                    models: live,
                    ...(next[savedId]?.modelContextWindows
                      ? { modelContextWindows: next[savedId]!.modelContextWindows }
                      : {}),
                  };
                } else if (next[savedId]?.ok) {
                  delete next[savedId];
                }
              }
              return next;
            });
          }
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.toggleShortcut) {
            setToggleShortcut(normalizeShortcutSpec(data.toggleShortcut));
          }
          setMaxToolSteps(clampMaxToolSteps(data.maxToolSteps));
          setShowCostEstimates(Boolean(data.showCostEstimates));
          if (typeof data.autoCompactEnabled === "boolean") {
            setAutoCompactEnabled(data.autoCompactEnabled);
          }
          if (typeof data.autoCompactThresholdPct === "number") {
            setAutoCompactThresholdPct(clampAutoCompactThresholdPct(data.autoCompactThresholdPct));
          }
          if (typeof data.skillRibbonVisible === "boolean") {
            setSkillRibbonVisible(data.skillRibbonVisible);
          }
          if (data.skillRibbonLayout === "wrap" || data.skillRibbonLayout === "scroll") {
            setSkillRibbonLayout(data.skillRibbonLayout);
          }
          if (typeof data.enableItemPaneBrief === "boolean") {
            setEnableItemPaneBrief(data.enableItemPaneBrief);
          }
          if (typeof data.autoGenerateBriefOnSelect === "boolean") {
            setAutoGenerateBriefOnSelect(data.autoGenerateBriefOnSelect);
          }
          if (data.sendWhileStreamingMode !== undefined) {
            setSendWhileStreamingMode(sanitizeSendWhileStreamingMode(data.sendWhileStreamingMode));
          }
          if (typeof data.enableProviderNativeTools === "boolean") {
            setEnableProviderNativeTools(data.enableProviderNativeTools);
          }
          if (typeof data.enablePromptCaching === "boolean") {
            setEnablePromptCaching(data.enablePromptCaching);
          }
          if (typeof data.excludeReferencesFromRag === "boolean") {
            setExcludeReferencesFromRag(data.excludeReferencesFromRag);
          }
          if (typeof data.autoTaskRouting === "boolean") {
            setAutoTaskRouting(data.autoTaskRouting);
          }
          if (data.researchPersona) {
            setResearchPersona(data.researchPersona);
          }
          if (data.libraryCollections) {
            setLibraryCollections(data.libraryCollections);
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          if (data.starterPrompts) {
            setStarterPrompts(data.starterPrompts);
          }
          if (data.libraryActions) {
            setLibraryActions(sanitizeLibraryActionsConfig(data.libraryActions));
          }
          if (data.tagTaxonomy) {
            setTagTaxonomy(sanitizeTagTaxonomyConfig(data.tagTaxonomy));
          }
          if (Array.isArray(data.pinnedModels)) {
            setPinnedModels(data.pinnedModels);
          }
          if (typeof data.monthlySpendAlertUsd === "number") {
            setMonthlySpendAlertUsd(clampMonthlySpendAlertUsd(data.monthlySpendAlertUsd));
          }
          if (data.privacyGuard) {
            setPrivacyGuard(data.privacyGuard);
          }
          if (data.agentApprovalPolicy) {
            setAgentApprovalPolicy(sanitizeAgentApprovalPolicy(data.agentApprovalPolicy));
          }
          if (data.spendDashboard) {
            setSpendDashboard(data.spendDashboard);
          }
          if (data.updateState) {
            setUpdateState(data.updateState);
          }
          if (data.feedbackMeta) {
            setFeedbackMeta(data.feedbackMeta);
          }
          setProviderError(null);
          break;
        }
        case "host:providerError": {
          setProviderError(data.message);
          break;
        }
        case "host:providerTestResult": {
          const { result } = data;
          setTestingIds((prev) => ({ ...prev, [result.profileId]: false }));
          setTestResults((prev) => ({ ...prev, [result.profileId]: result }));
          break;
        }
        case "host:feedbackResult": {
          setSubmittingFeedback(false);
          setFeedbackResult(data.result);
          break;
        }
        case "host:modelsListed": {
          const { result } = data;
          setFetchingModelsIds((prev) => ({ ...prev, [result.profileId]: false }));
          setModelsResults((prev) => ({ ...prev, [result.profileId]: result }));
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(data.theme);
          break;
        }
        case "host:semanticIndexStatus": {
          setSemanticIndexStatus(data.status);
          break;
        }
        case "host:ecosystemState": {
          setEcosystemState(data.state);
          break;
        }
        case "host:fieldPulseStatus": {
          setEcosystemState((prev) => (prev ? { ...prev, fieldPulse: data.status } : prev));
          break;
        }
        case "host:inboundMcpTestResult": {
          setTestingInboundMcp(false);
          setInboundMcpTestResult(data.result);
          break;
        }
        case "host:mcpTestResult": {
          setTestingMcpIds((prev) => ({ ...prev, [data.serverId]: false }));
          setMcpTestResults((prev) => ({
            ...prev,
            [data.serverId]: { ok: data.ok, message: data.message },
          }));
          break;
        }
        case "host:mcpOAuthResult": {
          setTestingMcpIds((prev) => ({ ...prev, [data.serverId]: false }));
          setMcpTestResults((prev) => ({
            ...prev,
            [data.serverId]: { ok: data.ok, message: data.message },
          }));
          break;
        }
        case "host:skillBackupResult": {
          setSkillBackupNotice({ ok: data.ok, message: data.message });
          break;
        }
        case "host:settingsBackupExportResult": {
          if (data.message !== "Export cancelled.") {
            setBackupNotice({ ok: data.ok, message: data.message });
          }
          break;
        }
        case "host:settingsBackupPreview": {
          if (data.ok && data.rawJson && data.preview) {
            setPendingBackupImport({ rawJson: data.rawJson, preview: data.preview });
            setBackupNotice(null);
          } else if (data.message && data.message !== "Import cancelled.") {
            setBackupNotice({ ok: false, message: data.message });
          }
          break;
        }
        case "host:settingsBackupImportResult": {
          setPendingBackupImport(null);
          setBackupNotice({ ok: data.ok, message: data.message });
          break;
        }
        case "host:spendDashboardUpdated": {
          setSpendDashboard(data.dashboard);
          setMonthlySpendAlertUsd(clampMonthlySpendAlertUsd(data.dashboard.monthlyAlertUsd));
          break;
        }
        case "host:updateStatus": {
          setUpdateState(data.state);
          break;
        }
        case "host:diagnosticsReport": {
          setDiagnosticsReport(data.report);
          setDiagnosticsLoading(false);
          if (pendingCopyDiagnosticsRef.current) {
            pendingCopyDiagnosticsRef.current = false;
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:copyText",
              text: data.report.markdown,
            });
            if (navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(data.report.markdown).catch(() => {});
            }
            setCopiedDiagnosticsReport(true);
            window.setTimeout(() => setCopiedDiagnosticsReport(false), 1800);
          }
          break;
        }
        case "host:tagTaxonomyUpdated": {
          setTagTaxonomy(sanitizeTagTaxonomyConfig(data.config));
          break;
        }
        case "host:libraryTagsHarvested": {
          setHarvestLoading(false);
          if (data.ok && data.tags) {
            setHarvestedLibraryTags(data.tags);
            setHarvestError(null);
          } else {
            setHarvestError(data.error || "Failed to scan library tags.");
          }
          break;
        }
        case "host:tagHygieneReport": {
          setHygieneLoading(false);
          setHygieneAiLoading(false);
          if (data.report) {
            setTagHygieneReport(data.report);
          }
          if (data.ok) {
            setHygieneError(null);
            if (data.aiAssistModel || data.aiAssistMode) {
              setHygieneAiMeta({
                mode: data.aiAssistMode,
                model: data.aiAssistModel,
                skippedProtected: data.aiSkippedProtectedCount,
              });
            }
          } else {
            setHygieneError(data.error || "Tag hygiene scan failed.");
          }
          break;
        }
        case "host:tagHygieneActionResult": {
          setHygieneApplying(false);
          if (data.ok) {
            if (data.action === "undo") {
              setLastTagHygieneUndo(null);
              setHygieneNotice({
                ok: true,
                message: data.message || "Restored original tags.",
              });
            } else {
              setLastTagHygieneUndo(data.undoSnapshot ?? null);
              setHygieneNotice(
                data.message ? { ok: true, message: data.message } : null,
              );
            }
            setHygieneError(null);
          } else {
            setHygieneNotice({
              ok: false,
              message: data.error || "Tag operation failed.",
            });
          }
          break;
        }
        case "host:tagTaxonomyFileResult": {
          if (data.action === "import" && data.ok && data.content) {
            setImportedTaxonomyFile({ token: Date.now(), content: data.content });
            setTaxonomyFileNotice(null);
          } else if (data.message || data.error) {
            setTaxonomyFileNotice({
              ok: data.ok,
              message: data.message || data.error || "",
            });
          }
          break;
        }
        case "host:openSettingsPreset": {
          setSearchQuery("");
          if (data.tab) {
            setActiveTab(data.tab);
          }
          if (data.newProviderCategory) {
            setActiveTab("providers");
            setPendingNewProviderCategory(data.newProviderCategory);
          }
          if (data.anchorId) {
            setPendingSettingAnchor({ anchorId: data.anchorId, token: Date.now() });
          }
          if (data.openAddLibraryAction) {
            setActiveTab("general");
            setOpenAddLibraryActionToken((n) => n + 1);
          }
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });

    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, []);

  const handleSaveProvider = (inputPayload: ProviderSaveInput, setActive?: boolean) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:saveProvider",
      input: inputPayload,
      setActive,
    });
  };

  const handleTestProvider = (inputPayload: ProviderSaveInput) => {
    const profileId = inputPayload.profile.id;
    setTestingIds((prev) => ({ ...prev, [profileId]: true }));

    const sent = postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:testProvider",
      input: inputPayload,
    });

    if (!sent) {
      setTestingIds((prev) => ({ ...prev, [profileId]: false }));
      setTestResults((prev) => ({
        ...prev,
        [profileId]: {
          profileId,
          ok: false,
          latencyMs: 0,
          message: tr("settings.hostUnreachable"),
        },
      }));
    }
  };

  const handleClearModelsResult = (profileId: string) => {
    setModelsResults((prev) => {
      if (!(profileId in prev)) return prev;
      const next = { ...prev };
      delete next[profileId];
      return next;
    });
  };

  const handleFetchModels = (inputPayload: ProviderSaveInput) => {
    const profileId = inputPayload.profile.id;
    setFetchingModelsIds((prev) => ({ ...prev, [profileId]: true }));

    const sent = postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:listModels",
      input: inputPayload,
    });

    if (!sent) {
      setFetchingModelsIds((prev) => ({ ...prev, [profileId]: false }));
      setModelsResults((prev) => ({
        ...prev,
        [profileId]: {
          profileId,
          ok: false,
          models: [],
          error: "Could not reach Zotero host window.",
        },
      }));
    }
  };

  const handleChangeFontSize = (nextSize: number) => {
    const clamped = clampFontSize(nextSize);
    setFontSize(clamped);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setFontSize", fontSize: clamped });
  };

  const handleChangeUiFontSize = (nextSize: number) => {
    const clamped = clampUiFontSize(nextSize);
    setUiFontSize(clamped);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setUiFontSize", uiFontSize: clamped });
  };

  const handleChangeToggleShortcut = (nextShortcut: string) => {
    const normalized = normalizeShortcutSpec(nextShortcut);
    setToggleShortcut(normalized);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setToggleShortcut", shortcut: normalized });
  };

  const handleChangeMaxToolSteps = (nextSteps: number) => {
    const clamped = clampMaxToolSteps(nextSteps);
    setMaxToolSteps(clamped);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setMaxToolSteps", maxToolSteps: clamped });
  };

  const handleChangeShowCostEstimates = (show: boolean) => {
    setShowCostEstimates(show);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setShowCostEstimates",
      showCostEstimates: show,
    });
  };

  const handleChangeAutoCompactEnabled = (enabled: boolean) => {
    setAutoCompactEnabled(enabled);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setAutoCompactEnabled",
      enabled,
    });
  };

  const handleChangeAutoCompactThresholdPct = (thresholdPct: number) => {
    const clamped = clampAutoCompactThresholdPct(thresholdPct);
    setAutoCompactThresholdPct(clamped);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setAutoCompactThresholdPct",
      thresholdPct: clamped,
    });
  };

  const handleChangeEnableItemPaneBrief = (enabled: boolean) => {
    setEnableItemPaneBrief(enabled);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setEnableItemPaneBrief",
      enabled,
    });
  };

  const handleChangeAutoGenerateBriefOnSelect = (enabled: boolean) => {
    setAutoGenerateBriefOnSelect(enabled);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setAutoGenerateBriefOnSelect",
      enabled,
    });
  };

  const handleChangeSendWhileStreamingMode = (mode: SendWhileStreamingMode) => {
    const sanitized = sanitizeSendWhileStreamingMode(mode);
    setSendWhileStreamingMode(sanitized);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setSendWhileStreamingMode",
      mode: sanitized,
    });
  };

  const handleChangeEnableProviderNativeTools = (enabled: boolean) => {
    setEnableProviderNativeTools(enabled);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setEnableProviderNativeTools",
      enabled,
    });
  };

  const handleChangeEnablePromptCaching = (enabled: boolean) => {
    setEnablePromptCaching(enabled);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setEnablePromptCaching",
      enabled,
    });
  };

  const handleChangeExcludeReferencesFromRag = (enabled: boolean) => {
    setExcludeReferencesFromRag(enabled);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setExcludeReferencesFromRag",
      enabled,
    });
  };

  const requestDiagnosticsReport = (copyImmediately = false) => {
    pendingCopyDiagnosticsRef.current = copyImmediately;
    setDiagnosticsLoading(true);
    if (!copyImmediately) {
      setShowDiagnosticsModal(true);
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:getDiagnosticsReport",
    });
  };

  const handleChangeResearchPersona = (persona: ResearchPersonaConfig) => {
    setResearchPersona(persona);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setResearchPersona",
      persona,
    });
  };

  const handleChangeUiLocale = (nextLocale: UiLocalePreference) => {
    setUiLocale(nextLocale);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setUiLocale",
      uiLocale: nextLocale,
    });
  };

  const handleChangeStarterPrompts = (nextStarters: StarterPromptItem[]) => {
    setStarterPrompts(nextStarters);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setStarterPrompts",
      starterPrompts: nextStarters,
    });
  };

  const handleChangeLibraryActions = (nextConfig: LibraryContextActionsConfig) => {
    const sanitized = sanitizeLibraryActionsConfig(nextConfig);
    setLibraryActions(sanitized);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setLibraryActions",
      config: sanitized,
    });
  };

  const handleSetMonthlySpendAlertUsd = (thresholdUsd: number) => {
    const clamped = clampMonthlySpendAlertUsd(thresholdUsd);
    setMonthlySpendAlertUsd(clamped);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setMonthlySpendAlertUsd",
      thresholdUsd: clamped,
    });
  };

  const handleResetUsageStats = () => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:resetUsageStats",
    });
  };

  const handleChangePrivacyGuard = (nextGuard: PrivacyGuardConfig) => {
    setPrivacyGuard(nextGuard);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setPrivacyGuard",
      privacyGuard: nextGuard,
    });
  };

  const handleChangeAgentApprovalPolicy = (nextPolicy: AgentApprovalPolicyConfig) => {
    const sanitized = sanitizeAgentApprovalPolicy(nextPolicy);
    setAgentApprovalPolicy(sanitized);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setAgentApprovalPolicy",
      policy: sanitized,
    });
  };

  const resolvedLocale = resolveUiLocale(uiLocale, zoteroLocale);
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);

  useEffect(() => {
    document.title = tr("settings.windowTitle");
    document.documentElement.lang = resolvedLocale;
  }, [resolvedLocale, tr]);

  const resolvedResponseLang = resolveTargetResponseLanguage(researchPersona);
  const personaRulesCount =
    (researchPersona.globalInstructions.trim() ? 1 : 0) +
    Object.keys(researchPersona.collectionInstructions).length;
  const generalNavBadge =
    !resolvedResponseLang.isAuto
      ? resolvedResponseLang.shortBadge
      : personaRulesCount > 0 && researchPersona.enabled
        ? String(personaRulesCount)
        : null;

  const usageNavBadge =
    spendDashboard && spendDashboard.month.estimatedCostUsd > 0
      ? formatSpendUsd(spendDashboard.month.estimatedCostUsd)
      : isPrivacyGuardActive(privacyGuard)
        ? String(
            privacyGuard.protectedTags.length + privacyGuard.protectedCollectionKeys.length,
          )
        : null;

  const handleChangeTaskRouting = (nextRouting: TaskRoutingConfig) => {
    setTaskRouting(nextRouting);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setTaskRouting", taskRouting: nextRouting });
  };

  const handleChangeAutoTaskRouting = (enabled: boolean) => {
    setAutoTaskRouting(enabled);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setAutoTaskRouting", enabled });
  };

  const handleRefreshAllModels = () => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:refreshAllModels" });
  };

  const renderTabIcon = (tabId: SettingsSectionTab, size = 15): JSX.Element => {
    switch (tabId) {
      case "providers":
        return <KeyIcon size={size} />;
      case "routing":
        return <RouteIcon size={size} />;
      case "index":
        return <DatabaseIcon size={size} />;
      case "mcp":
        return <GlobeIcon size={size} />;
      case "skills":
        return <SparklesIcon size={size} />;
      case "usage":
        return <ShieldCheckIcon size={size} />;
      case "feedback":
        return <MessageSquareIcon size={size} />;
      default:
        return <SlidersIcon size={size} />;
    }
  };

  const renderHighlightedText = (text: string, query: string): JSX.Element => {
    const segments = splitHighlightSegments(text, query);
    return (
      <>
        {segments.map((seg, idx) =>
          seg.matched ? (
            <mark key={idx} class="prism-prefs-search-mark">
              {seg.text}
            </mark>
          ) : (
            <span key={idx}>{seg.text}</span>
          ),
        )}
      </>
    );
  };

  const searchCatalog = useMemo(
    () =>
      buildSettingsSearchCatalog({
        locale: resolvedLocale,
        providers,
        externalMcpServers: ecosystemState?.externalMcpServers ?? [],
        skills: ecosystemState?.skills ?? [],
      }),
    [resolvedLocale, providers, ecosystemState],
  );

  const trimmedSearchQuery = searchQuery.trim();
  const isSearching = trimmedSearchQuery.length > 0;

  const searchResults = useMemo(
    () => (isSearching ? searchSettings(searchCatalog, trimmedSearchQuery) : []),
    [isSearching, searchCatalog, trimmedSearchQuery],
  );

  const searchGroups = useMemo(
    () => groupSettingsSearchResultsByTab(searchResults),
    [searchResults],
  );

  const flatSearchResults = useMemo(
    () => searchGroups.flatMap((group) => group.results),
    [searchGroups],
  );

  const searchMatchCountByTab = useMemo(() => {
    const counts: Partial<Record<SettingsSearchTabId, number>> = {};
    for (const group of searchGroups) {
      counts[group.tab] = group.results.length;
    }
    return counts;
  }, [searchGroups]);

  const navigateToTab = useCallback(
    (
      tabId: SettingsSectionTab,
      options?: { clearSearch?: boolean; resetSubView?: boolean; anchorId?: string },
    ) => {
      if (options?.clearSearch) {
        setSearchQuery("");
      }
      setActiveTab(tabId);
      if (options?.resetSubView) {
        setNavigationResetKey((k) => k + 1);
      }
      if (tabId === "index") {
        postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getSemanticIndexStatus" });
      } else if (tabId === "mcp" || tabId === "skills") {
        postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getEcosystemState" });
      } else if (tabId === "usage") {
        postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getSpendDashboard" });
      }
      if (options?.anchorId) {
        setPendingSettingAnchor({ anchorId: options.anchorId, token: Date.now() });
      }
    },
    [],
  );

  const handleSelectSearchResult = useCallback(
    (entry: SettingsSearchEntry) => {
      navigateToTab(entry.tab, {
        clearSearch: true,
        resetSubView: true,
        anchorId: entry.anchorId,
      });
    },
    [navigateToTab],
  );

  useEffect(() => {
    setSelectedSearchIndex(0);
  }, [trimmedSearchQuery]);

  useEffect(() => {
    if (flatSearchResults.length === 0) {
      setSelectedSearchIndex(0);
    } else if (selectedSearchIndex >= flatSearchResults.length) {
      setSelectedSearchIndex(flatSearchResults.length - 1);
    }
  }, [flatSearchResults.length, selectedSearchIndex]);

  useEffect(() => {
    if (!isSearching || flatSearchResults.length === 0) return;
    const container = prefsScrollRef.current;
    if (!container) return;
    const activeItem = container.querySelector<HTMLElement>(
      `[data-search-result-idx="${selectedSearchIndex}"]`,
    );
    activeItem?.scrollIntoView({ block: "nearest" });
  }, [isSearching, flatSearchResults.length, selectedSearchIndex]);

  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      const hasModal = Boolean(document.querySelector(".prism-settings-modal-backdrop"));
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        if (hasModal) return;
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (event.key === "Escape" && !event.defaultPrevented && isSearching) {
        if (hasModal || document.querySelector(".prism-select-menu")) return;
        event.preventDefault();
        setSearchQuery("");
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [isSearching]);

  useEffect(() => {
    if (!pendingSettingAnchor || isSearching) return;
    const targetId = pendingSettingAnchor.anchorId;

    const findAnchorElement = (): HTMLElement | null => {
      const container = prefsScrollRef.current;
      if (!container) return null;
      const nodes = container.querySelectorAll<HTMLElement>("[data-setting-id]");
      for (const node of Array.from(nodes)) {
        if (node.getAttribute("data-setting-id") === targetId) {
          return node;
        }
      }
      return null;
    };

    const focusAndHighlight = (el: HTMLElement) => {
      if (spotlightTimerRef.current !== null) {
        window.clearTimeout(spotlightTimerRef.current);
        spotlightTimerRef.current = null;
      }
      if (spotlightElRef.current && spotlightElRef.current !== el) {
        spotlightElRef.current.classList.remove("prism-setting-spotlight");
      }
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("prism-setting-spotlight");
      void el.offsetWidth;
      el.classList.add("prism-setting-spotlight");
      spotlightElRef.current = el;
      spotlightTimerRef.current = window.setTimeout(() => {
        el.classList.remove("prism-setting-spotlight");
        if (spotlightElRef.current === el) {
          spotlightElRef.current = null;
        }
        spotlightTimerRef.current = null;
      }, 2200);
    };

    let fallbackTimer: number | null = null;
    const rafId = window.requestAnimationFrame(() => {
      const el = findAnchorElement();
      if (el) {
        focusAndHighlight(el);
        setPendingSettingAnchor(null);
      } else {
        fallbackTimer = window.setTimeout(() => {
          const retryEl = findAnchorElement();
          if (retryEl) {
            focusAndHighlight(retryEl);
          }
          setPendingSettingAnchor(null);
        }, 90);
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
    };
  }, [pendingSettingAnchor, activeTab, isSearching]);

  useEffect(() => {
    return () => {
      if (spotlightTimerRef.current !== null) {
        window.clearTimeout(spotlightTimerRef.current);
      }
    };
  }, []);

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const getSearchKindLabel = (kind: SettingsSearchEntry["kind"]): string | null => {
    if (kind === "provider") return tr("settings.searchKindProvider");
    if (kind === "skill") return tr("settings.searchKindSkill");
    if (kind === "mcp") return tr("settings.searchKindMcp");
    return null;
  };

  let flatCursor = 0;

  return (
    <I18nProvider locale={resolvedLocale}>
    <div class="prism-prefs-shell">
      <aside class="prism-prefs-rail">
        <div class="prism-prefs-brand">
          <span class="prism-prefs-logo">
            <PrismIcon size={18} />
          </span>
          <div class="prism-prefs-brand-text">
            <span class="prism-prefs-brand-name">{PLUGIN_NAME}</span>
            <span class="prism-brand-ver-row">
              <span class="prism-prefs-brand-ver">v{version}</span>
              {(updateState?.status === "update-available" ||
                updateState?.status === "downloading" ||
                updateState?.status === "installing") &&
                updateState.latestVersion && (
                <button
                  type="button"
                  class="prism-update-rail-badge"
                  title={tr("updates.statusAvailable", { version: updateState.latestVersion })}
                  onClick={() =>
                    navigateToTab("general", {
                      clearSearch: true,
                      resetSubView: true,
                      anchorId: "general-updates",
                    })
                  }
                >
                  ↑ v{updateState.latestVersion}
                </button>
              )}
            </span>
          </div>
        </div>

        <div class="prism-prefs-search-wrap">
          <span class="prism-prefs-search-icon" aria-hidden="true">
            <SearchIcon size={13} />
          </span>
          <input
            ref={searchInputRef}
            type="text"
            class="prism-prefs-search-input"
            aria-label={tr("settings.searchAria")}
            placeholder={tr("settings.searchPh")}
            value={searchQuery}
            onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && flatSearchResults.length > 0) {
                e.preventDefault();
                setSelectedSearchIndex((idx) => (idx + 1) % flatSearchResults.length);
              } else if (e.key === "ArrowUp" && flatSearchResults.length > 0) {
                e.preventDefault();
                setSelectedSearchIndex(
                  (idx) => (idx - 1 + flatSearchResults.length) % flatSearchResults.length,
                );
              } else if (e.key === "Enter" && flatSearchResults.length > 0) {
                e.preventDefault();
                const target =
                  flatSearchResults[selectedSearchIndex]?.entry ?? flatSearchResults[0]?.entry;
                if (target) {
                  handleSelectSearchResult(target);
                }
              } else if (e.key === "Escape" && searchQuery) {
                e.preventDefault();
                e.stopPropagation();
                setSearchQuery("");
              }
            }}
          />
          {searchQuery ? (
            <button
              type="button"
              class="prism-prefs-search-clear"
              aria-label={tr("common.clear")}
              title={tr("common.clear")}
              onClick={() => {
                setSearchQuery("");
                searchInputRef.current?.focus();
              }}
            >
              <CloseIcon size={12} />
            </button>
          ) : (
            <kbd class="prism-prefs-search-kbd" aria-hidden="true">
              {platform === "mac" ? "⌘K" : "Ctrl K"}
            </kbd>
          )}
        </div>

        <nav class="prism-prefs-nav" aria-label={tr("settings.navAria")}>
          {NAV_ITEMS.map((item) => {
            const tabSearchHits = searchMatchCountByTab[item.id] ?? 0;
            const isDimmedBySearch = isSearching && tabSearchHits === 0;
            return (
              <button
                key={item.id}
                type="button"
                class={`prism-prefs-nav-btn ${
                  !isSearching && activeTab === item.id ? "is-active" : ""
                } ${isDimmedBySearch ? "is-search-dim" : ""}`}
                onClick={() => navigateToTab(item.id, { clearSearch: true })}
              >
                <span class="prism-prefs-nav-left">
                  <span class="prism-prefs-nav-icon">{renderTabIcon(item.id, 15)}</span>
                  <span class="prism-prefs-nav-label">{tr(item.labelKey)}</span>
                </span>
                {isSearching ? (
                  tabSearchHits > 0 && (
                    <span class="prism-prefs-nav-count is-search-hit">{tabSearchHits}</span>
                  )
                ) : (
                  <>
                    {item.id === "providers" && (
                      <span class="prism-prefs-nav-count">{providers.length}</span>
                    )}
                    {item.id === "index" &&
                      semanticIndexStatus &&
                      semanticIndexStatus.tier1ItemCount > 0 && (
                        <span class="prism-prefs-nav-count">
                          {semanticIndexStatus.tier1ItemCount}
                        </span>
                      )}
                    {item.id === "mcp" &&
                      ecosystemState &&
                      ecosystemState.externalMcpServers.length > 0 && (
                        <span class="prism-prefs-nav-count">
                          {ecosystemState.externalMcpServers.length}
                        </span>
                      )}
                    {item.id === "skills" &&
                      ecosystemState &&
                      ecosystemState.skills.length > 0 && (
                        <span class="prism-prefs-nav-count">{ecosystemState.skills.length}</span>
                      )}
                    {item.id === "usage" && usageNavBadge && (
                      <span class="prism-prefs-nav-count">{usageNavBadge}</span>
                    )}
                    {item.id === "general" && generalNavBadge && (
                      <span class="prism-prefs-nav-count">{generalNavBadge}</span>
                    )}
                  </>
                )}
              </button>
            );
          })}
          <div class="prism-prefs-nav-divider" aria-hidden="true" />
          <button
            type="button"
            class="prism-prefs-nav-btn prism-prefs-nav-external"
            title={getOfficialDocsUrl(resolvedLocale)}
            onClick={() =>
              postToHost({
                channel: BRIDGE_CHANNEL,
                type: "ui:openExternalUrl",
                url: getOfficialDocsUrl(resolvedLocale),
              })
            }
          >
            <span class="prism-prefs-nav-left">
              <span class="prism-prefs-nav-icon">
                <BookIcon size={15} />
              </span>
              <span class="prism-prefs-nav-label">{tr("updates.docsBtn")}</span>
            </span>
            <ExternalWindowIcon size={12} class="prism-prefs-nav-ext-icon" />
          </button>
        </nav>

        <div class="prism-prefs-trust">
          <div class="prism-prefs-trust-head">
            <ShieldCheckIcon size={14} class="prism-prefs-trust-icon" />
            <span class="prism-prefs-trust-title">{tr("settings.trustTitle")}</span>
          </div>
          <p class="prism-prefs-trust-desc">{tr("settings.trustDesc")}</p>
        </div>
      </aside>

      <main class="prism-prefs-main">
        <header class="prism-prefs-header">
          <div class="prism-prefs-header-text">
            <h1 class="prism-prefs-heading">
              {isSearching
                ? tr("settings.searchResultsTitle")
                : currentNav
                  ? tr(currentNav.labelKey)
                  : ""}
            </h1>
            <p class="prism-prefs-subheading">
              {isSearching
                ? tr("settings.searchResultsSub", {
                    count: flatSearchResults.length,
                    query: trimmedSearchQuery,
                  })
                : currentNav
                  ? tr(currentNav.subtitleKey)
                  : ""}
            </p>
          </div>
          <div class="prism-prefs-header-actions">
            {isSearching && (
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => {
                  setSearchQuery("");
                  searchInputRef.current?.focus();
                }}
              >
                {tr("settings.searchClearBtn")}
              </button>
            )}
            <button
              type="button"
              class="prism-btn-secondary prism-done-btn"
              onClick={() => window.close()}
            >
              {tr("common.done")}
            </button>
          </div>
        </header>

        <div class="prism-prefs-scroll" ref={prefsScrollRef}>
          {isSearching ? (
            <section class="prism-settings-pane prism-prefs-search-results">
              {searchGroups.length === 0 ? (
                <div class="prism-empty-card prism-prefs-search-empty">
                  <span class="prism-prefs-search-empty-icon" aria-hidden="true">
                    <SearchIcon size={20} />
                  </span>
                  <div class="prism-empty-card-title">{tr("settings.searchNoMatchesTitle")}</div>
                  <p class="prism-empty-card-sub">{tr("settings.searchNoMatchesDesc")}</p>
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-compact"
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    {tr("settings.searchClearBtn")}
                  </button>
                </div>
              ) : (
                searchGroups.map((group) => (
                  <div key={group.tab} class="prism-settings-section prism-prefs-search-group">
                    <div class="prism-prefs-search-group-head">
                      <span class="prism-prefs-search-group-title">
                        <span class="prism-prefs-search-group-icon" aria-hidden="true">
                          {renderTabIcon(group.tab, 13)}
                        </span>
                        <span class="prism-section-label">{group.tabLabel}</span>
                      </span>
                      <span class="prism-prefs-nav-count">{group.results.length}</span>
                    </div>
                    <div class="prism-prefs-search-list" role="listbox">
                      {group.results.map(({ entry }) => {
                        const resultIndex = flatCursor++;
                        const isSelected = resultIndex === selectedSearchIndex;
                        const kindLabel = getSearchKindLabel(entry.kind);
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            data-search-result-idx={resultIndex}
                            class={`prism-prefs-search-item ${isSelected ? "is-selected" : ""}`}
                            onMouseEnter={() => setSelectedSearchIndex(resultIndex)}
                            onClick={() => handleSelectSearchResult(entry)}
                          >
                            <div class="prism-prefs-search-item-main">
                              <div class="prism-prefs-search-item-title-row">
                                <span class="prism-prefs-search-item-title">
                                  {renderHighlightedText(entry.title, trimmedSearchQuery)}
                                </span>
                                {kindLabel && (
                                  <span class="prism-prefs-search-kind">{kindLabel}</span>
                                )}
                                {entry.badge && (
                                  <code class="prism-prefs-search-badge">
                                    {renderHighlightedText(entry.badge, trimmedSearchQuery)}
                                  </code>
                                )}
                              </div>
                              {entry.description && (
                                <span class="prism-prefs-search-item-desc">
                                  {renderHighlightedText(entry.description, trimmedSearchQuery)}
                                </span>
                              )}
                            </div>
                            <span class="prism-prefs-search-chevron" aria-hidden="true">
                              <ChevronRightIcon size={13} />
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </section>
          ) : activeTab === "feedback" ? (
            <FeedbackPanel
              meta={feedbackMeta}
              submitting={submittingFeedback}
              submitResult={feedbackResult}
              onSubmitFeedback={(input: FeedbackSubmitInput) => {
                setSubmittingFeedback(true);
                setFeedbackResult(null);
                const sent = postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:submitFeedback",
                  input,
                });
                if (!sent) {
                  setSubmittingFeedback(false);
                  setFeedbackResult({
                    ok: false,
                    delivery: "failed",
                    recipientEmail: feedbackMeta?.recipientEmail ?? "james.leming.shen@gmail.com",
                    error: tr("settings.hostUnreachable"),
                  });
                }
              }}
              onClearResult={() => setFeedbackResult(null)}
              onOpenMailto={(url) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openMailto", url })
              }
              onOpenExternalUrl={(url) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openUrl", url })
              }
              onCopyText={(text) => {
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:copyText", text });
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(text).catch(() => {});
                }
              }}
              onToggleAutoErrorReporting={(enabled) => {
                setFeedbackMeta((prev) =>
                  prev
                    ? {
                        ...prev,
                        autoErrorReporting: {
                          enabled,
                          endpointConfigured:
                            prev.autoErrorReporting?.endpointConfigured ??
                            prev.directSendConfigured,
                          recipientEmail:
                            prev.autoErrorReporting?.recipientEmail ?? prev.recipientEmail,
                          sentCount: prev.autoErrorReporting?.sentCount ?? 0,
                          lastSentAt: prev.autoErrorReporting?.lastSentAt,
                          recentEntries: prev.autoErrorReporting?.recentEntries ?? [],
                        },
                      }
                    : prev,
                );
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:setAutoErrorReporting",
                  enabled,
                });
              }}
              onOpenDiagnosticsReport={() => requestDiagnosticsReport(false)}
              onCopyDiagnosticsReport={() => requestDiagnosticsReport(true)}
              copiedDiagnosticsReport={copiedDiagnosticsReport}
            />
          ) : activeTab === "usage" ? (
            <SpendPrivacySettings
              spendDashboard={spendDashboard}
              monthlySpendAlertUsd={monthlySpendAlertUsd}
              privacyGuard={privacyGuard}
              providers={providers}
              libraryCollections={libraryCollections}
              onSetMonthlySpendAlertUsd={handleSetMonthlySpendAlertUsd}
              onResetUsageStats={handleResetUsageStats}
              onChangePrivacyGuard={handleChangePrivacyGuard}
              onAddLocalProvider={() => {
                setActiveTab("providers");
                setPendingNewProviderCategory("other");
              }}
            />
          ) : activeTab === "mcp" || activeTab === "skills" ? (
            <EcosystemSettings
              activeTab={activeTab}
              state={ecosystemState}
              navigationResetKey={navigationResetKey}
              mcpTestResults={mcpTestResults}
              testingMcpIds={testingMcpIds}
              inboundMcpTestResult={inboundMcpTestResult}
              testingInboundMcp={testingInboundMcp}
              skillBackupNotice={skillBackupNotice}
              onSetInboundMcpMode={(mode) => {
                setInboundMcpTestResult(null);
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setInboundMcpMode", mode });
              }}
              onTestInboundMcp={() => {
                setTestingInboundMcp(true);
                setInboundMcpTestResult(null);
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:testInboundMcp" });
              }}
              onSaveMcpServer={(input) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveMcpServer", input })
              }
              onDeleteMcpServer={(serverId) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:deleteMcpServer", serverId })
              }
              onToggleMcpServer={(serverId, enabled) =>
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:toggleMcpServer",
                  serverId,
                  enabled,
                })
              }
              onTestMcpServer={(serverId) => {
                setTestingMcpIds((prev) => ({ ...prev, [serverId]: true }));
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:testMcpServer", serverId });
              }}
              onStartMcpOAuth={(serverId, saveInput) => {
                setMcpTestResults((prev) => {
                  const next = { ...prev };
                  delete next[serverId];
                  return next;
                });
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:startMcpOAuth",
                  serverId,
                  saveInput,
                });
              }}
              onCancelMcpOAuth={(serverId) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:cancelMcpOAuth", serverId })
              }
              onSignOutMcpOAuth={(serverId) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:signOutMcpOAuth", serverId })
              }
              onSaveWebSearchConfig={(input) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveWebSearchConfig", input })
              }
              onSaveWebAiHandoffConfig={(config) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveWebAiHandoffConfig", config })
              }
              onSaveFieldPulseConfig={(config) =>
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:saveFieldPulseConfig",
                  config,
                  rerankCached: false,
                })
              }
              onOpenFieldPulse={() =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openFieldPulseWindow" })
              }
              onSaveCodeBridgeToken={(token) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveCodeBridgeToken", token })
              }
              onClearCodeBridgeToken={() =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:clearCodeBridgeToken" })
              }
              onSaveBilingualConfig={(config, secrets) =>
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:saveBilingualConfig",
                  config,
                  secrets,
                })
              }
              onSaveSkill={(skill) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveSkill", skill })
              }
              onSaveAndRunSkill={(skill) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveAndRunSkill", skill })
              }
              onDeleteSkill={(skillId) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:deleteSkill", skillId })
              }
              onToggleSkill={(skillId, enabled) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:toggleSkill", skillId, enabled })
              }
              onToggleSkillPin={(skillId, pinned) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:toggleSkillPin", skillId, pinned })
              }
              onReorderSkills={(orderedSkillIds) =>
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:reorderSkills",
                  orderedSkillIds,
                })
              }
              platform={platform}
              skillRibbonVisible={skillRibbonVisible}
              skillRibbonLayout={skillRibbonLayout}
              onSetSkillRibbonVisible={(visible) => {
                setSkillRibbonVisible(visible);
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:setSkillRibbonVisible",
                  visible,
                });
              }}
              onSetSkillRibbonLayout={(layout) => {
                setSkillRibbonLayout(layout);
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:setSkillRibbonLayout",
                  layout,
                });
              }}
              onImportSkillMarkdown={(markdown) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:importSkillMarkdown", markdown })
              }
              onBackupSkillsToNote={() =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:backupSkillsToNote" })
              }
              onRestoreSkillsFromNote={() =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:restoreSkillsFromNote" })
              }
              onExportSkillMarkdown={(skillId) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:exportSkillMarkdown", skillId })
              }
              onCopyText={(text) => {
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:copyText", text });
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(text).catch(() => {});
                }
              }}
            />
          ) : (
            <ProviderSettings
            activeTab={activeTab}
            providers={providers}
            activeProviderId={activeProviderId}
            taskRouting={taskRouting}
            storageMode={storageMode}
            fontSize={fontSize}
            uiFontSize={uiFontSize}
            toggleShortcut={toggleShortcut}
            platform={platform}
            maxContextTokens={maxContextTokens}
            maxToolSteps={maxToolSteps}
            showCostEstimates={showCostEstimates}
            autoCompactEnabled={autoCompactEnabled}
            autoCompactThresholdPct={autoCompactThresholdPct}
            enableItemPaneBrief={enableItemPaneBrief}
            autoGenerateBriefOnSelect={autoGenerateBriefOnSelect}
            sendWhileStreamingMode={sendWhileStreamingMode}
            enableProviderNativeTools={enableProviderNativeTools}
            enablePromptCaching={enablePromptCaching}
            excludeReferencesFromRag={excludeReferencesFromRag}
            autoTaskRouting={autoTaskRouting}
            agentApprovalPolicy={agentApprovalPolicy}
            researchPersona={researchPersona}
            libraryCollections={libraryCollections}
            locale={resolvedLocale}
            uiLocale={uiLocale}
            starterPrompts={starterPrompts}
            libraryActions={libraryActions}
            tagTaxonomySection={
              <TagTaxonomyPanel
                config={tagTaxonomy}
                harvestedTags={harvestedLibraryTags}
                harvestLoading={harvestLoading}
                harvestError={harvestError}
                hygieneReport={tagHygieneReport}
                hygieneLoading={hygieneLoading}
                hygieneAiLoading={hygieneAiLoading}
                hygieneAiMeta={hygieneAiMeta}
                hygieneError={hygieneError}
                hygieneApplying={hygieneApplying}
                hygieneNotice={hygieneNotice}
                lastUndoSnapshot={lastTagHygieneUndo}
                importedFileContent={importedTaxonomyFile}
                fileNotice={taxonomyFileNotice}
                onSaveConfig={(next) => {
                  const clean = sanitizeTagTaxonomyConfig(next);
                  setTagTaxonomy(clean);
                  postToHost({
                    channel: BRIDGE_CHANNEL,
                    type: "ui:saveTagTaxonomy",
                    config: clean,
                  });
                }}
                onHarvestLibraryTags={() => {
                  setHarvestLoading(true);
                  setHarvestError(null);
                  postToHost({ channel: BRIDGE_CHANNEL, type: "ui:harvestLibraryTags" });
                }}
                onScanHygiene={() => {
                  setHygieneLoading(true);
                  setHygieneError(null);
                  setHygieneAiMeta(null);
                  postToHost({ channel: BRIDGE_CHANNEL, type: "ui:scanTagHygiene" });
                }}
                onRunAiSynonyms={(mode) => {
                  setHygieneAiLoading(true);
                  setHygieneError(null);
                  postToHost({
                    channel: BRIDGE_CHANNEL,
                    type: "ui:runTagHygieneAiSynonyms",
                    mode,
                  });
                }}
                onApplyConsolidation={(merges) => {
                  setHygieneApplying(true);
                  setHygieneNotice(null);
                  postToHost({
                    channel: BRIDGE_CHANNEL,
                    type: "ui:applyTagConsolidation",
                    merges,
                  });
                }}
                onPruneOrphans={(tags) => {
                  setHygieneApplying(true);
                  setHygieneNotice(null);
                  postToHost({
                    channel: BRIDGE_CHANNEL,
                    type: "ui:pruneOrphanTags",
                    tags,
                  });
                }}
                onUndoConsolidation={(snapshotId) => {
                  setHygieneApplying(true);
                  postToHost({
                    channel: BRIDGE_CHANNEL,
                    type: "ui:undoTagConsolidation",
                    snapshotId,
                  });
                }}
                onExportFile={(format, content) => {
                  setTaxonomyFileNotice(null);
                  postToHost({
                    channel: BRIDGE_CHANNEL,
                    type: "ui:exportTagTaxonomyFile",
                    format,
                    content,
                  });
                }}
                onImportFile={() => {
                  setTaxonomyFileNotice(null);
                  postToHost({ channel: BRIDGE_CHANNEL, type: "ui:importTagTaxonomyFile" });
                }}
              />
            }
            pinnedModels={pinnedModels}
            onChangePinnedModels={(next) => {
              setPinnedModels(next);
              postToHost({
                channel: BRIDGE_CHANNEL,
                type: "ui:savePinnedModels",
                pinnedModels: next,
              });
            }}
            openAddLibraryActionToken={openAddLibraryActionToken}
            availableSkills={ecosystemState?.skills ?? []}
            pendingNewProviderCategory={pendingNewProviderCategory}
            onClearPendingNewProviderCategory={() => setPendingNewProviderCategory(null)}
            navigationResetKey={navigationResetKey}
            backupNotice={backupNotice}
            pendingBackupImport={pendingBackupImport}
            providerError={providerError}
            testResults={testResults}
            testingIds={testingIds}
            modelsResults={modelsResults}
            fetchingModelsIds={fetchingModelsIds}
            onSaveProvider={handleSaveProvider}
            onDeleteProvider={(profileId) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:deleteProvider", profileId })
            }
            onSelectActive={(profileId) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setActiveProvider", profileId })
            }
            onTestProvider={handleTestProvider}
            onFetchModels={handleFetchModels}
            onRefreshAllModels={handleRefreshAllModels}
            onClearModelsResult={handleClearModelsResult}
            onChangeTaskRouting={handleChangeTaskRouting}
            onChangeAutoTaskRouting={handleChangeAutoTaskRouting}
            onChangeStorageMode={(mode) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setStorageMode", storageMode: mode })
            }
            onChangeFontSize={handleChangeFontSize}
            onChangeUiFontSize={handleChangeUiFontSize}
            onChangeToggleShortcut={handleChangeToggleShortcut}
            onChangeMaxToolSteps={handleChangeMaxToolSteps}
            onChangeShowCostEstimates={handleChangeShowCostEstimates}
            onChangeAutoCompactEnabled={handleChangeAutoCompactEnabled}
            onChangeAutoCompactThresholdPct={handleChangeAutoCompactThresholdPct}
            onChangeEnableItemPaneBrief={handleChangeEnableItemPaneBrief}
            onChangeAutoGenerateBriefOnSelect={handleChangeAutoGenerateBriefOnSelect}
            onChangeSendWhileStreamingMode={handleChangeSendWhileStreamingMode}
            onChangeEnableProviderNativeTools={handleChangeEnableProviderNativeTools}
            onChangeEnablePromptCaching={handleChangeEnablePromptCaching}
            onChangeExcludeReferencesFromRag={handleChangeExcludeReferencesFromRag}
            onChangeAgentApprovalPolicy={handleChangeAgentApprovalPolicy}
            onChangeResearchPersona={handleChangeResearchPersona}
            onChangeUiLocale={handleChangeUiLocale}
            onChangeStarterPrompts={handleChangeStarterPrompts}
            onChangeLibraryActions={handleChangeLibraryActions}
            onExportSettingsBackup={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:exportSettingsBackup" })
            }
            onPickSettingsBackupFile={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:pickSettingsBackupFile" })
            }
            onApplySettingsBackup={(rawJson) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:applySettingsBackup", rawJson })
            }
            onCancelSettingsBackupImport={() => setPendingBackupImport(null)}
            semanticIndexStatus={semanticIndexStatus}
            onOpenRoutingTab={() => setActiveTab("routing")}
            onRebuildSemanticTier1={(force) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:rebuildSemanticIndexTier1", force })
            }
            onIndexCurrentPaperTier2={(itemKey) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:indexCurrentPaperTier2", itemKey })
            }
            onIndexCollectionTier2={(collectionKey) =>
              postToHost({
                channel: BRIDGE_CHANNEL,
                type: "ui:indexCollectionTier2",
                collectionKey,
              })
            }
            onClearSemanticIndex={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:clearSemanticIndex" })
            }
            onCancelSemanticIndex={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:cancelSemanticIndex" })
            }
            onSetAutoIndexTier2OnOpen={(enabled) =>
              postToHost({
                channel: BRIDGE_CHANNEL,
                type: "ui:setAutoIndexTier2OnOpen",
                enabled,
              })
            }
            appVersion={version}
            updateState={updateState}
            onCheckForUpdates={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:checkForUpdates" })
            }
            onInstallUpdate={(force) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:installUpdate", force })
            }
            onSetAutoCheckUpdates={(enabled) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setAutoCheckUpdates", enabled })
            }
            onOpenAddonsManager={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openAddonsManager" })
            }
            onOpenExternalUrl={(url) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openExternalUrl", url })
            }
            onReplayTour={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:requestLaunchTour", mode: "welcome" })
            }
          />
          )}
        </div>
      </main>
      <DiagnosticsReportModal
        open={showDiagnosticsModal}
        loading={diagnosticsLoading}
        report={diagnosticsReport}
        onClose={() => setShowDiagnosticsModal(false)}
        onRefresh={() => requestDiagnosticsReport(false)}
        onCopy={(markdown) => {
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:copyText", text: markdown });
          if (navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(markdown).catch(() => {});
          }
        }}
      />
    </div>
    </I18nProvider>
  );
}
