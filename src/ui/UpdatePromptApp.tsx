import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import {
  createTranslator,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type UiLocalePreference,
} from "../core/i18n";
import { clampUiFontSize } from "../core/providers/catalog";
import {
  BRIDGE_CHANNEL,
  type HostToUiMessage,
  type ThemeSnapshot,
  type UiToHostMessage,
  type UpdateCheckState,
} from "../core/types";
import { OFFICIAL_RELEASES_URL } from "../core/updateChecker";
import {
  CheckIcon,
  DownloadIcon,
  ExternalWindowIcon,
  PrismIcon,
  RefreshIcon,
} from "./components/Icons";
import { ReleaseChangelogBox } from "./components/ReleaseChangelogBox";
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
          sourceKind: "updatePrompt",
          token: BRIDGE_TOKEN,
        },
        "*",
      );
      return true;
    }
  } catch {
    // Ignore postMessage failure if opener already closed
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

export function UpdatePromptApp(): JSX.Element {
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const [uiFontSize, setUiFontSize] = useState<number>(13);
  const [appVersion, setAppVersion] = useState<string>("1.0.0");
  const [updateState, setUpdateState] = useState<UpdateCheckState | null>(null);

  const resolvedLocale = useMemo(
    () => resolveUiLocale(uiLocale, zoteroLocale),
    [uiLocale, zoteroLocale],
  );
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);

  useEffect(() => {
    const clamped = clampUiFontSize(uiFontSize);
    const root = document.documentElement;
    root.style.setProperty("--prism-ui-font-size", `${clamped}px`);
    root.style.setProperty("--prism-ui-scale", String(clamped / 13));
  }, [uiFontSize]);

  useEffect(() => {
    document.title = tr("updates.promptWindowTitle");
  }, [tr]);

  const closeWindow = useCallback(() => {
    if (!postToHost({ channel: BRIDGE_CHANNEL, type: "ui:closeSidebar" })) {
      window.close();
    }
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }
      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          if (data.version) setAppVersion(data.version);
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.uiLocale) setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          if (data.zoteroLocale) setZoteroLocale(data.zoteroLocale);
          if (data.updateState) setUpdateState(data.updateState);
          break;
        }
        case "host:providersUpdated": {
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.uiLocale) setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          if (data.zoteroLocale) setZoteroLocale(data.zoteroLocale);
          if (data.updateState) setUpdateState(data.updateState);
          break;
        }
        case "host:updateStatus": {
          setUpdateState(data.state);
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(data.theme);
          break;
        }
        default:
          break;
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, []);

  const isBusy =
    updateState?.status === "downloading" || updateState?.status === "installing";
  const isInstalled = updateState?.status === "installed";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isBusy) {
        event.preventDefault();
        closeWindow();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeWindow, isBusy]);

  const currentVersion = updateState?.currentVersion || appVersion;
  const latestVersion = updateState?.latestVersion || "";
  const releaseUrl = updateState?.releasePageUrl || OFFICIAL_RELEASES_URL;
  const autoCheckEnabled = updateState?.autoCheckEnabled !== false;

  const handleInstall = () => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:installUpdate",
      force: Boolean(updateState?.activeStreamWarning),
    });
  };

  const handleSkip = () => {
    if (latestVersion) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:skipUpdateVersion",
        version: latestVersion,
      });
    } else {
      closeWindow();
    }
  };

  return (
    <I18nProvider locale={resolvedLocale}>
      <div class="prism-update-prompt-shell">
        <header class="prism-update-prompt-header">
          <div class="prism-update-prompt-logo" aria-hidden="true">
            <PrismIcon size={22} />
          </div>
          <div class="prism-update-prompt-heading-wrap">
            <h1 class="prism-update-prompt-title">
              {isInstalled && latestVersion
                ? tr("updates.installedTitle", { version: latestVersion })
                : tr("updates.promptHeading")}
            </h1>
            {latestVersion && (
              <div class="prism-update-prompt-versions">
                <span class="prism-update-ver-pill is-current">v{currentVersion}</span>
                <span class="prism-update-ver-arrow" aria-hidden="true">
                  →
                </span>
                <span class="prism-update-ver-pill is-latest">v{latestVersion}</span>
              </div>
            )}
          </div>
        </header>

        <main class="prism-update-prompt-body">
          {isInstalled ? (
            <div class="prism-callout is-success prism-update-prompt-callout">
              <div class="prism-callout-text">
                <span class="prism-update-prompt-installed-row">
                  <CheckIcon size={14} />
                  <span>{tr("updates.installedGuide")}</span>
                </span>
              </div>
            </div>
          ) : (
            <p class="prism-update-prompt-desc">
              {latestVersion
                ? tr("updates.promptBody", { version: latestVersion })
                : tr("updates.availableGuide")}
            </p>
          )}

          {(updateState?.releaseNotes || (updateState?.releaseHistory?.length ?? 0) > 0) && (
            <ReleaseChangelogBox
              releaseNotes={updateState?.releaseNotes}
              releaseHistory={updateState?.releaseHistory}
              currentVersion={currentVersion}
              version={latestVersion || undefined}
              locale={resolvedLocale}
            />
          )}

          {updateState?.activeStreamWarning && !isInstalled && (
            <div class="prism-callout is-warn prism-update-prompt-callout">
              <div class="prism-callout-text">{tr("updates.activeStreamWarning")}</div>
            </div>
          )}

          {isBusy && (
            <div class="prism-update-prompt-progress-box">
              <div class="prism-update-prompt-progress-label">
                {updateState?.status === "downloading"
                  ? typeof updateState.installProgress === "number" &&
                    updateState.installProgress > 0
                    ? tr("updates.statusDownloadingPct", {
                        percent: updateState.installProgress,
                      })
                    : tr("updates.statusDownloading")
                  : tr("updates.statusInstalling")}
              </div>
              <div class="prism-update-progress-track" aria-hidden="true">
                <div
                  class="prism-update-progress-fill"
                  style={{
                    width: `${
                      updateState?.status === "installing"
                        ? 100
                        : Math.max(8, updateState?.installProgress ?? 8)
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {updateState?.installError && !isInstalled && (
            <div class="prism-callout is-error prism-update-prompt-callout">
              <div class="prism-callout-text">
                <div>{tr("updates.installFailed", { error: updateState.installError })}</div>
                <div class="prism-update-prompt-error-fallback">
                  <button
                    type="button"
                    class="prism-btn-secondary"
                    onClick={() =>
                      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openAddonsManager" })
                    }
                  >
                    {tr("updates.openAddonsBtn")}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div class="prism-update-prompt-primary-actions">
            {isInstalled ? (
              <button type="button" class="prism-btn-primary" onClick={closeWindow}>
                {tr("updates.promptCloseBtn")}
              </button>
            ) : (
              <>
                {latestVersion && (
                  <button
                    type="button"
                    class={`prism-btn-primary prism-btn-inline-icon${isBusy ? " is-spinning" : ""}`}
                    disabled={isBusy}
                    onClick={handleInstall}
                  >
                    {isBusy ? <RefreshIcon size={13} /> : <DownloadIcon size={13} />}
                    <span>
                      {updateState?.status === "downloading"
                        ? typeof updateState.installProgress === "number" &&
                          updateState.installProgress > 0
                          ? tr("updates.statusDownloadingPct", {
                              percent: updateState.installProgress,
                            })
                          : tr("updates.statusDownloading")
                        : updateState?.status === "installing"
                          ? tr("updates.statusInstalling")
                          : updateState?.activeStreamWarning
                            ? tr("updates.installAnywayBtn")
                            : tr("updates.installBtn", { version: latestVersion })}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  onClick={() =>
                    postToHost({
                      channel: BRIDGE_CHANNEL,
                      type: "ui:openExternalUrl",
                      url: releaseUrl,
                    })
                  }
                >
                  <span>{tr("updates.viewReleaseBtn")}</span>
                  <ExternalWindowIcon size={12} />
                </button>
              </>
            )}
          </div>
        </main>

        <footer class="prism-update-prompt-footer">
          <label class="prism-update-prompt-checkbox">
            <input
              type="checkbox"
              checked={autoCheckEnabled}
              onChange={(e) =>
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:setAutoCheckUpdates",
                  enabled: (e.currentTarget as HTMLInputElement).checked,
                })
              }
            />
            <span>{tr("updates.promptAutoCheckLabel")}</span>
          </label>

          {!isInstalled && (
            <div class="prism-update-prompt-secondary-actions">
              {latestVersion && (
                <button
                  type="button"
                  class="prism-update-prompt-link-btn"
                  disabled={isBusy}
                  onClick={handleSkip}
                >
                  {tr("updates.promptSkipBtn")}
                </button>
              )}
              <button
                type="button"
                class="prism-btn-secondary"
                disabled={isBusy}
                onClick={closeWindow}
              >
                {tr("updates.promptLaterBtn")}
              </button>
            </div>
          )}
        </footer>
      </div>
    </I18nProvider>
  );
}
