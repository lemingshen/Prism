import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { PLUGIN_NAME } from "../core/config";
import {
  createTranslator,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type I18nKey,
  type UiLocalePreference,
} from "../core/i18n";
import { DEFAULT_RESEARCH_PERSONA, resolveTargetResponseLanguage } from "../core/persona";
import { DEFAULT_PRIVACY_GUARD_CONFIG, isPrivacyGuardActive } from "../core/privacyGuard";
import { clampFontSize, clampMaxToolSteps, clampUiFontSize } from "../core/providers/catalog";
import { clampMonthlySpendAlertUsd, formatSpendUsd } from "../core/spendTracker";
import { DEFAULT_TOGGLE_SHORTCUT, normalizeShortcutSpec } from "../core/uiHelpers";
import {
  BRIDGE_CHANNEL,
  type ConnectionTestResult,
  type EcosystemStateSnapshot,
  type HostToUiMessage,
  type LibraryCollectionOption,
  type ModelsListResult,
  type PrivacyGuardConfig,
  type ProviderCategory,
  type ProviderProfileSummary,
  type ProviderSaveInput,
  type ResearchPersonaConfig,
  type SemanticIndexStatus,
  type SettingsBackupImportPreview,
  type SpendDashboardSnapshot,
  type StarterPromptItem,
  type StorageMode,
  type TaskRoutingConfig,
  type ThemeSnapshot,
  type UiToHostMessage,
  type UpdateCheckState,
} from "../core/types";
import {
  DatabaseIcon,
  GlobeIcon,
  KeyIcon,
  PrismIcon,
  RouteIcon,
  ShieldCheckIcon,
  SlidersIcon,
  SparklesIcon,
} from "./components/Icons";
import { EcosystemSettings } from "./components/EcosystemSettings";
import { ProviderSettings, type SettingsSectionTab } from "./components/ProviderSettings";
import { SpendPrivacySettings } from "./components/SpendPrivacySettings";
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
  { id: "providers", labelKey: "settings.nav.providers", subtitleKey: "settings.nav.providersSub" },
  { id: "routing", labelKey: "settings.nav.routing", subtitleKey: "settings.nav.routingSub" },
  { id: "index", labelKey: "settings.nav.index", subtitleKey: "settings.nav.indexSub" },
  { id: "mcp", labelKey: "settings.nav.mcp", subtitleKey: "settings.nav.mcpSub" },
  { id: "skills", labelKey: "settings.nav.skills", subtitleKey: "settings.nav.skillsSub" },
  { id: "usage", labelKey: "settings.nav.usage", subtitleKey: "settings.nav.usageSub" },
  { id: "general", labelKey: "settings.nav.general", subtitleKey: "settings.nav.generalSub" },
];

export function SettingsApp(): JSX.Element {
  const [activeTab, setActiveTab] = useState<SettingsSectionTab>("providers");
  const [version, setVersion] = useState<string>("1.0.0");
  const [providers, setProviders] = useState<ProviderProfileSummary[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [taskRouting, setTaskRouting] = useState<TaskRoutingConfig>({});
  const [storageMode, setStorageMode] = useState<StorageMode>("attachment");
  const [fontSize, setFontSize] = useState<number>(13);
  const [uiFontSize, setUiFontSize] = useState<number>(13);
  const [toggleShortcut, setToggleShortcut] = useState<string>(DEFAULT_TOGGLE_SHORTCUT);
  const [platform, setPlatform] = useState<"mac" | "win" | "linux">("mac");
  const [maxToolSteps, setMaxToolSteps] = useState<number>(6);
  const [showCostEstimates, setShowCostEstimates] = useState<boolean>(true);
  const [autoCompactEnabled, setAutoCompactEnabled] = useState<boolean>(true);
  const [enableProviderNativeTools, setEnableProviderNativeTools] = useState<boolean>(true);
  const [enablePromptCaching, setEnablePromptCaching] = useState<boolean>(true);
  const [researchPersona, setResearchPersona] = useState<ResearchPersonaConfig>(
    DEFAULT_RESEARCH_PERSONA,
  );
  const [libraryCollections, setLibraryCollections] = useState<LibraryCollectionOption[]>([]);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const [starterPrompts, setStarterPrompts] = useState<StarterPromptItem[]>([]);
  const [spendDashboard, setSpendDashboard] = useState<SpendDashboardSnapshot | null>(null);
  const [monthlySpendAlertUsd, setMonthlySpendAlertUsd] = useState<number>(0);
  const [privacyGuard, setPrivacyGuard] = useState<PrivacyGuardConfig>(
    DEFAULT_PRIVACY_GUARD_CONFIG,
  );
  const [updateState, setUpdateState] = useState<UpdateCheckState | null>(null);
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
  const [skillBackupNotice, setSkillBackupNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({});
  const [testingIds, setTestingIds] = useState<Record<string, boolean>>({});
  const [modelsResults, setModelsResults] = useState<Record<string, ModelsListResult>>({});
  const [fetchingModelsIds, setFetchingModelsIds] = useState<Record<string, boolean>>({});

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
          setMaxToolSteps(clampMaxToolSteps(data.maxToolSteps));
          setShowCostEstimates(Boolean(data.showCostEstimates));
          setAutoCompactEnabled(data.autoCompactEnabled !== false);
          setEnableProviderNativeTools(data.enableProviderNativeTools !== false);
          setEnablePromptCaching(data.enablePromptCaching !== false);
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
          if (typeof data.monthlySpendAlertUsd === "number") {
            setMonthlySpendAlertUsd(clampMonthlySpendAlertUsd(data.monthlySpendAlertUsd));
          }
          if (data.privacyGuard) {
            setPrivacyGuard(data.privacyGuard);
          }
          if (data.spendDashboard) {
            setSpendDashboard(data.spendDashboard);
          }
          if (data.updateState) {
            setUpdateState(data.updateState);
          }
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          setTaskRouting(data.taskRouting ?? {});
          if (data.modelsByProvider) {
            setModelsResults((prev) => {
              const next = { ...prev };
              for (const [profileId, models] of Object.entries(data.modelsByProvider!)) {
                if (models.length > 0) {
                  next[profileId] = { profileId, ok: true, models };
                }
              }
              return next;
            });
          }
          setProviderError(null);
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:refreshAllModels" });
          break;
        }
        case "host:providersUpdated": {
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          setTaskRouting(data.taskRouting ?? {});
          if (data.modelsByProvider) {
            setModelsResults((prev) => {
              const next = { ...prev };
              for (const [profileId, models] of Object.entries(data.modelsByProvider!)) {
                if (models.length > 0) {
                  next[profileId] = { profileId, ok: true, models };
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
          if (typeof data.enableProviderNativeTools === "boolean") {
            setEnableProviderNativeTools(data.enableProviderNativeTools);
          }
          if (typeof data.enablePromptCaching === "boolean") {
            setEnablePromptCaching(data.enablePromptCaching);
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
          if (typeof data.monthlySpendAlertUsd === "number") {
            setMonthlySpendAlertUsd(clampMonthlySpendAlertUsd(data.monthlySpendAlertUsd));
          }
          if (data.privacyGuard) {
            setPrivacyGuard(data.privacyGuard);
          }
          if (data.spendDashboard) {
            setSpendDashboard(data.spendDashboard);
          }
          if (data.updateState) {
            setUpdateState(data.updateState);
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
        case "host:mcpTestResult": {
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
        case "host:openSettingsPreset": {
          if (data.tab) {
            setActiveTab(data.tab);
          }
          if (data.newProviderCategory) {
            setActiveTab("providers");
            setPendingNewProviderCategory(data.newProviderCategory);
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

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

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
              {updateState?.status === "update-available" && updateState.latestVersion && (
                <button
                  type="button"
                  class="prism-update-rail-badge"
                  title={tr("updates.statusAvailable", { version: updateState.latestVersion })}
                  onClick={() => setActiveTab("general")}
                >
                  ↑ v{updateState.latestVersion}
                </button>
              )}
            </span>
          </div>
        </div>

        <nav class="prism-prefs-nav" aria-label={tr("settings.navAria")}>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              class={`prism-prefs-nav-btn ${activeTab === item.id ? "is-active" : ""}`}
              onClick={() => {
                setActiveTab(item.id);
                if (item.id === "index") {
                  postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getSemanticIndexStatus" });
                } else if (item.id === "mcp" || item.id === "skills") {
                  postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getEcosystemState" });
                } else if (item.id === "usage") {
                  postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getSpendDashboard" });
                }
              }}
            >
              <span class="prism-prefs-nav-left">
                <span class="prism-prefs-nav-icon">
                  {item.id === "providers" ? (
                    <KeyIcon size={15} />
                  ) : item.id === "routing" ? (
                    <RouteIcon size={15} />
                  ) : item.id === "index" ? (
                    <DatabaseIcon size={15} />
                  ) : item.id === "mcp" ? (
                    <GlobeIcon size={15} />
                  ) : item.id === "skills" ? (
                    <SparklesIcon size={15} />
                  ) : item.id === "usage" ? (
                    <ShieldCheckIcon size={15} />
                  ) : (
                    <SlidersIcon size={15} />
                  )}
                </span>
                <span class="prism-prefs-nav-label">{tr(item.labelKey)}</span>
              </span>
              {item.id === "providers" && (
                <span class="prism-prefs-nav-count">{providers.length}</span>
              )}
              {item.id === "index" && semanticIndexStatus && semanticIndexStatus.tier1ItemCount > 0 && (
                <span class="prism-prefs-nav-count">{semanticIndexStatus.tier1ItemCount}</span>
              )}
              {item.id === "mcp" && ecosystemState && ecosystemState.externalMcpServers.length > 0 && (
                <span class="prism-prefs-nav-count">{ecosystemState.externalMcpServers.length}</span>
              )}
              {item.id === "skills" && ecosystemState && ecosystemState.skills.length > 0 && (
                <span class="prism-prefs-nav-count">{ecosystemState.skills.length}</span>
              )}
              {item.id === "usage" && usageNavBadge && (
                <span class="prism-prefs-nav-count">{usageNavBadge}</span>
              )}
              {item.id === "general" && generalNavBadge && (
                <span class="prism-prefs-nav-count">{generalNavBadge}</span>
              )}
            </button>
          ))}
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
            <h1 class="prism-prefs-heading">{currentNav ? tr(currentNav.labelKey) : ""}</h1>
            <p class="prism-prefs-subheading">{currentNav ? tr(currentNav.subtitleKey) : ""}</p>
          </div>
          <button
            type="button"
            class="prism-btn-secondary prism-done-btn"
            onClick={() => window.close()}
          >
            {tr("common.done")}
          </button>
        </header>

        <div class="prism-prefs-scroll">
          {activeTab === "usage" ? (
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
              mcpTestResults={mcpTestResults}
              testingMcpIds={testingMcpIds}
              skillBackupNotice={skillBackupNotice}
              onSetInboundMcpMode={(mode) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setInboundMcpMode", mode })
              }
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
              onSaveWebSearchConfig={(input) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveWebSearchConfig", input })
              }
              onSaveSkill={(skill) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveSkill", skill })
              }
              onDeleteSkill={(skillId) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:deleteSkill", skillId })
              }
              onToggleSkill={(skillId, enabled) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:toggleSkill", skillId, enabled })
              }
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
            maxToolSteps={maxToolSteps}
            showCostEstimates={showCostEstimates}
            autoCompactEnabled={autoCompactEnabled}
            enableProviderNativeTools={enableProviderNativeTools}
            enablePromptCaching={enablePromptCaching}
            researchPersona={researchPersona}
            libraryCollections={libraryCollections}
            locale={resolvedLocale}
            uiLocale={uiLocale}
            starterPrompts={starterPrompts}
            availableSkills={ecosystemState?.skills ?? []}
            pendingNewProviderCategory={pendingNewProviderCategory}
            onClearPendingNewProviderCategory={() => setPendingNewProviderCategory(null)}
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
            onChangeTaskRouting={handleChangeTaskRouting}
            onChangeStorageMode={(mode) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setStorageMode", storageMode: mode })
            }
            onChangeFontSize={handleChangeFontSize}
            onChangeUiFontSize={handleChangeUiFontSize}
            onChangeToggleShortcut={handleChangeToggleShortcut}
            onChangeMaxToolSteps={handleChangeMaxToolSteps}
            onChangeShowCostEstimates={handleChangeShowCostEstimates}
            onChangeAutoCompactEnabled={handleChangeAutoCompactEnabled}
            onChangeEnableProviderNativeTools={handleChangeEnableProviderNativeTools}
            onChangeEnablePromptCaching={handleChangeEnablePromptCaching}
            onChangeResearchPersona={handleChangeResearchPersona}
            onChangeUiLocale={handleChangeUiLocale}
            onChangeStarterPrompts={handleChangeStarterPrompts}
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
            onSetAutoCheckUpdates={(enabled) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setAutoCheckUpdates", enabled })
            }
            onOpenAddonsManager={() =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openAddonsManager" })
            }
            onOpenExternalUrl={(url) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openExternalUrl", url })
            }
          />
          )}
        </div>
      </main>
    </div>
    </I18nProvider>
  );
}
