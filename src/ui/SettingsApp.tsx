import type { JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { PLUGIN_NAME } from "../core/config";
import { clampFontSize, clampMaxToolSteps } from "../core/providers/catalog";
import { DEFAULT_TOGGLE_SHORTCUT, normalizeShortcutSpec } from "../core/uiHelpers";
import {
  BRIDGE_CHANNEL,
  type ConnectionTestResult,
  type EcosystemStateSnapshot,
  type HostToUiMessage,
  type ModelsListResult,
  type ProviderProfileSummary,
  type ProviderSaveInput,
  type SemanticIndexStatus,
  type StorageMode,
  type TaskRoutingConfig,
  type ThemeSnapshot,
  type UiToHostMessage,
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
  label: string;
  subtitle: string;
}> = [
  {
    id: "providers",
    label: "API Providers",
    subtitle: "Connect official OpenAI, Claude, Google Gemini, or custom OpenAI/Claude-style endpoints.",
  },
  {
    id: "routing",
    label: "Model Routing",
    subtitle: "Assign distinct models to Chat, Fast/Cheap compaction, Vision, and Embedding roles.",
  },
  {
    id: "index",
    label: "Semantic Index",
    subtitle: "Manage device-local Tier 1 & Tier 2 embeddings for private library-wide hybrid search.",
  },
  {
    id: "mcp",
    label: "MCP & Web",
    subtitle: "Expose Zotero via local MCP, connect external MCP servers, and configure BYOK web search.",
  },
  {
    id: "skills",
    label: "Skills",
    subtitle: "Create, import (SKILL.md), and manage reusable research workflows triggered via `/`.",
  },
  {
    id: "general",
    label: "Appearance & Sync",
    subtitle: "Customize chat font size, tool execution limits, cost display, and Zotero sync mode.",
  },
];

export function SettingsApp(): JSX.Element {
  const [activeTab, setActiveTab] = useState<SettingsSectionTab>("providers");
  const [version, setVersion] = useState<string>("0.1.0");
  const [providers, setProviders] = useState<ProviderProfileSummary[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [taskRouting, setTaskRouting] = useState<TaskRoutingConfig>({});
  const [storageMode, setStorageMode] = useState<StorageMode>("attachment");
  const [fontSize, setFontSize] = useState<number>(13);
  const [toggleShortcut, setToggleShortcut] = useState<string>(DEFAULT_TOGGLE_SHORTCUT);
  const [platform, setPlatform] = useState<"mac" | "win" | "linux">("mac");
  const [maxToolSteps, setMaxToolSteps] = useState<number>(6);
  const [showCostEstimates, setShowCostEstimates] = useState<boolean>(true);
  const [autoCompactEnabled, setAutoCompactEnabled] = useState<boolean>(true);
  const [enableProviderNativeTools, setEnableProviderNativeTools] = useState<boolean>(true);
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

  const testWatchdogsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const fetchWatchdogsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const clearWatchdog = useCallback(
    (map: Record<string, ReturnType<typeof setTimeout>>, profileId: string) => {
      const handle = map[profileId];
      if (handle !== undefined) {
        clearTimeout(handle);
        delete map[profileId];
      }
    },
    [],
  );

  useEffect(() => {
    document.documentElement.style.setProperty("--prism-font-size", `${clampFontSize(fontSize)}px`);
  }, [fontSize]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setVersion(data.version || "0.1.0");
          setPlatform(data.platform);
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          setToggleShortcut(normalizeShortcutSpec(data.toggleShortcut));
          setMaxToolSteps(clampMaxToolSteps(data.maxToolSteps));
          setShowCostEstimates(Boolean(data.showCostEstimates));
          setAutoCompactEnabled(data.autoCompactEnabled !== false);
          setEnableProviderNativeTools(data.enableProviderNativeTools !== false);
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
          setProviderError(null);
          break;
        }
        case "host:providerError": {
          setProviderError(data.message);
          break;
        }
        case "host:providerTestResult": {
          const { result } = data;
          clearWatchdog(testWatchdogsRef.current, result.profileId);
          setTestingIds((prev) => ({ ...prev, [result.profileId]: false }));
          setTestResults((prev) => ({ ...prev, [result.profileId]: result }));
          break;
        }
        case "host:modelsListed": {
          const { result } = data;
          clearWatchdog(fetchWatchdogsRef.current, result.profileId);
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
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });

    return () => {
      window.removeEventListener("message", onMessage);
      for (const id of Object.keys(testWatchdogsRef.current)) {
        clearWatchdog(testWatchdogsRef.current, id);
      }
      for (const id of Object.keys(fetchWatchdogsRef.current)) {
        clearWatchdog(fetchWatchdogsRef.current, id);
      }
    };
  }, [clearWatchdog]);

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
    clearWatchdog(testWatchdogsRef.current, profileId);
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
          message: "Could not reach Zotero host window. Reopen Prism Settings from Zotero.",
        },
      }));
      return;
    }

    testWatchdogsRef.current[profileId] = setTimeout(() => {
      delete testWatchdogsRef.current[profileId];
      setTestingIds((prev) => ({ ...prev, [profileId]: false }));
      setTestResults((prev) => ({
        ...prev,
        [profileId]: {
          profileId,
          ok: false,
          latencyMs: 25_000,
          message:
            "Connection test timed out waiting for response (25s). Verify your API key, model ID, and network/proxy.",
        },
      }));
    }, 25_000);
  };

  const handleFetchModels = (inputPayload: ProviderSaveInput) => {
    const profileId = inputPayload.profile.id;
    clearWatchdog(fetchWatchdogsRef.current, profileId);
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
      return;
    }

    fetchWatchdogsRef.current[profileId] = setTimeout(() => {
      delete fetchWatchdogsRef.current[profileId];
      setFetchingModelsIds((prev) => ({ ...prev, [profileId]: false }));
      setModelsResults((prev) => ({
        ...prev,
        [profileId]: {
          profileId,
          ok: false,
          models: [],
          error: "Timed out fetching models (25s).",
        },
      }));
    }, 25_000);
  };

  const handleChangeFontSize = (nextSize: number) => {
    const clamped = clampFontSize(nextSize);
    setFontSize(clamped);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setFontSize", fontSize: clamped });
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

  const handleChangeTaskRouting = (nextRouting: TaskRoutingConfig) => {
    setTaskRouting(nextRouting);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:setTaskRouting", taskRouting: nextRouting });
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div class="prism-prefs-shell">
      <aside class="prism-prefs-rail">
        <div class="prism-prefs-brand">
          <span class="prism-prefs-logo">
            <PrismIcon size={18} />
          </span>
          <div class="prism-prefs-brand-text">
            <span class="prism-prefs-brand-name">{PLUGIN_NAME}</span>
            <span class="prism-prefs-brand-ver">v{version}</span>
          </div>
        </div>

        <nav class="prism-prefs-nav" aria-label="Settings categories">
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
                  ) : (
                    <SlidersIcon size={15} />
                  )}
                </span>
                <span class="prism-prefs-nav-label">{item.label}</span>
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
            </button>
          ))}
        </nav>

        <div class="prism-prefs-trust">
          <div class="prism-prefs-trust-head">
            <ShieldCheckIcon size={14} class="prism-prefs-trust-icon" />
            <span class="prism-prefs-trust-title">Local-Only Key Storage</span>
          </div>
          <p class="prism-prefs-trust-desc">
            API keys are encrypted in Zotero Login Manager on this device and never synced.
          </p>
        </div>
      </aside>

      <main class="prism-prefs-main">
        <header class="prism-prefs-header">
          <div class="prism-prefs-header-text">
            <h1 class="prism-prefs-heading">{currentNav?.label}</h1>
            <p class="prism-prefs-subheading">{currentNav?.subtitle}</p>
          </div>
          <button
            type="button"
            class="prism-btn-secondary prism-done-btn"
            onClick={() => window.close()}
          >
            Done
          </button>
        </header>

        <div class="prism-prefs-scroll">
          {activeTab === "mcp" || activeTab === "skills" ? (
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
            toggleShortcut={toggleShortcut}
            platform={platform}
            maxToolSteps={maxToolSteps}
            showCostEstimates={showCostEstimates}
            autoCompactEnabled={autoCompactEnabled}
            enableProviderNativeTools={enableProviderNativeTools}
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
            onChangeToggleShortcut={handleChangeToggleShortcut}
            onChangeMaxToolSteps={handleChangeMaxToolSteps}
            onChangeShowCostEstimates={handleChangeShowCostEstimates}
            onChangeAutoCompactEnabled={handleChangeAutoCompactEnabled}
            onChangeEnableProviderNativeTools={handleChangeEnableProviderNativeTools}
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
          />
          )}
        </div>
      </main>
    </div>
  );
}
