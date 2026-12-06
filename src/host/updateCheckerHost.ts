/**
 * Host Manager for Optional, Fail-Silent In-App Update Checks (Epic 15: FR-15.3 & NFR-7).
 *
 * - Strictly opt-in for automatic background checks (`autoCheckUpdates`, default `false`).
 * - Throttled to at most once every 24 hours (`UPDATE_CHECK_INTERVAL_MS`).
 * - Completely fail-silent offline: background errors are swallowed quietly and never block
 *   Zotero startup, reading, or chat.
 * - Provides one-click opening of Zotero's built-in Add-ons Manager or GitHub Releases page.
 */

import { PLUGIN_ID } from "../core/config";
import type { FetchLike } from "../core/providers/client";
import type {
  LocalizedReleaseNotes,
  UpdateCheckState,
  VersionedReleaseNotesEntry,
} from "../core/types";
import {
  compareSemver,
  deriveReleasePageUrl,
  filterReleaseHistoryForUpgrade,
  type GeckoAddonManager,
  getReleaseApiUrl,
  getUpdateManifestUrl,
  installAddonUpdateWithManager,
  isSafeOfficialExternalUrl,
  isSafeReleaseApiUrl,
  isSafeReleaseUrl,
  isSafeXpiDownloadUrl,
  isValidSha512Hash,
  mergeReleaseHistoryLists,
  OFFICIAL_GITHUB_API_RELEASES_LIST_URL,
  OFFICIAL_RELEASES_URL,
  parseGitHubReleasesList,
  parseLocalizedReleaseNotesFromBody,
  parseZoteroUpdateManifest,
  sanitizeLocalizedReleaseNotes,
  sanitizeVersionedReleaseHistory,
  shouldRunAutoUpdateCheck,
  shouldShowStartupUpdateReminder,
} from "../core/updateChecker";
import { getPref, setPref } from "../utils/prefs";
import { logger } from "./logger";

const UPDATE_FETCH_TIMEOUT_MS = 8_000;
const RELEASE_NOTES_FALLBACK_TIMEOUT_MS = 5_000;

function loadGeckoAddonManager(): GeckoAddonManager | null {
  try {
    const g = globalThis as {
      ChromeUtils?: {
        importESModule?: (uri: string) => Record<string, unknown>;
        import?: (uri: string) => Record<string, unknown>;
      };
      AddonManager?: GeckoAddonManager;
    };
    if (typeof g.ChromeUtils?.importESModule === "function") {
      try {
        const mod = g.ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        if (mod?.AddonManager) return mod.AddonManager as GeckoAddonManager;
      } catch {
        // Older Zotero 7.0 builds may still expose AddonManager.jsm
      }
    }
    if (typeof g.ChromeUtils?.import === "function") {
      try {
        const mod = g.ChromeUtils.import("resource://gre/modules/AddonManager.jsm");
        if (mod?.AddonManager) return mod.AddonManager as GeckoAddonManager;
      } catch {
        // Ignore
      }
    }
    if (g.AddonManager && typeof g.AddonManager === "object") {
      return g.AddonManager;
    }
  } catch {
    // Ignore
  }
  return null;
}

class UpdateCheckerHost {
  private inFlightPromise: Promise<UpdateCheckState> | null = null;
  private installInFlightPromise: Promise<UpdateCheckState> | null = null;
  private isChecking = false;
  private installPhase: "idle" | "downloading" | "installing" | "installed" = "idle";
  private installProgress: number | undefined;
  private lastManualError: string | undefined;
  private lastInstallError: string | undefined;
  private activeStreamWarning = false;
  private startupCheckAttempted = false;
  private promptedVersionThisSession: string | null = null;
  private readonly listeners = new Set<(state: UpdateCheckState) => void>();

  public isAutoCheckEnabled(): boolean {
    return Boolean(getPref<boolean>("autoCheckUpdates", true));
  }

  public getSkippedVersion(): string {
    return String(getPref<string>("skippedUpdateVersion", "") ?? "").trim();
  }

  public getLastCheckedAt(): number {
    const raw = getPref<string | number>("lastUpdateCheckAt", "0");
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
  }

  private getCachedReleaseChangelogs(
    expectedVersion: string,
    currentVersion: string,
  ): {
    releaseNotes?: LocalizedReleaseNotes;
    releaseHistory?: VersionedReleaseNotesEntry[];
  } {
    const target = expectedVersion.trim();
    if (!target) return {};
    const raw = String(getPref<string>("cachedUpdateNotes", "") ?? "").trim();
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        if (typeof rec.version === "string" && ("notes" in rec || "history" in rec)) {
          if (rec.version.trim() !== target) return {};
          const notes = sanitizeLocalizedReleaseNotes(rec.notes);
          const rawHistory = sanitizeVersionedReleaseHistory(rec.history);
          const candidates: VersionedReleaseNotesEntry[] =
            rawHistory.length > 0
              ? rawHistory
              : notes
                ? [{ version: target, notes }]
                : [];
          const filtered = filterReleaseHistoryForUpgrade(candidates, currentVersion, target);
          return {
            releaseNotes: notes ?? filtered[0]?.notes,
            releaseHistory: filtered.length > 0 ? filtered : undefined,
          };
        }
        const legacyNotes = sanitizeLocalizedReleaseNotes(rec);
        if (legacyNotes) {
          const filtered = filterReleaseHistoryForUpgrade(
            [{ version: target, notes: legacyNotes }],
            currentVersion,
            target,
          );
          return {
            releaseNotes: legacyNotes,
            releaseHistory: filtered.length > 0 ? filtered : undefined,
          };
        }
      }
    } catch {
      // Ignore malformed cached changelog JSON
    }
    return {};
  }

  private async fetchFallbackReleaseHistory(
    currentVersion: string,
    latestVersion: string,
    fetchImpl: FetchLike,
  ): Promise<VersionedReleaseNotesEntry[]> {
    const listUrl = OFFICIAL_GITHUB_API_RELEASES_LIST_URL;
    if (isSafeReleaseApiUrl(listUrl)) {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timeoutId =
        controller !== null
          ? setTimeout(() => {
              try {
                controller.abort();
              } catch {
                // Ignore abort failure
              }
            }, RELEASE_NOTES_FALLBACK_TIMEOUT_MS)
          : null;
      try {
        const res = await fetchImpl(listUrl, {
          method: "GET",
          headers: { Accept: "application/vnd.github+json" },
          signal: controller?.signal,
        });
        if (res.ok) {
          const json = (await res.json()) as unknown;
          const entries = parseGitHubReleasesList(json, currentVersion, latestVersion);
          if (entries.length > 0) {
            return entries;
          }
        }
      } catch (err) {
        logger.debug(`Prism releases list fallback fetch skipped: ${String(err)}`);
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
      }
    }

    const single = await this.fetchFallbackReleaseNotes(latestVersion, fetchImpl);
    return single ? [{ version: latestVersion, notes: single }] : [];
  }

  private async fetchFallbackReleaseNotes(
    version: string,
    fetchImpl: FetchLike,
  ): Promise<LocalizedReleaseNotes | undefined> {
    const apiUrl = getReleaseApiUrl(version);
    if (!apiUrl || !isSafeReleaseApiUrl(apiUrl)) return undefined;

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId =
      controller !== null
        ? setTimeout(() => {
            try {
              controller.abort();
            } catch {
              // Ignore abort failure
            }
          }, RELEASE_NOTES_FALLBACK_TIMEOUT_MS)
        : null;

    try {
      const res = await fetchImpl(apiUrl, {
        method: "GET",
        headers: { Accept: "application/vnd.github+json" },
        signal: controller?.signal,
      });
      if (!res.ok) return undefined;
      const json = (await res.json()) as { body?: unknown } | null;
      return parseLocalizedReleaseNotesFromBody(json?.body);
    } catch (err) {
      logger.debug(`Prism release notes fallback fetch skipped: ${String(err)}`);
      return undefined;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
  }

  public getState(currentVersion: string): UpdateCheckState {
    const autoCheckEnabled = this.isAutoCheckEnabled();
    const checkedAt = this.getLastCheckedAt() || undefined;
    const skippedVersion = this.getSkippedVersion() || undefined;
    const cachedLatest = String(getPref<string>("cachedLatestVersion", "") ?? "").trim();
    const cachedUrl = String(getPref<string>("cachedUpdateUrl", "") ?? "").trim();
    const cachedHash = String(getPref<string>("cachedUpdateHash", "") ?? "").trim();
    const safeDownloadUrl = isSafeReleaseUrl(cachedUrl) ? cachedUrl : undefined;
    const safeUpdateHash = isValidSha512Hash(cachedHash) ? cachedHash : undefined;
    const { releaseNotes: cachedNotes, releaseHistory: cachedHistory } = cachedLatest
      ? this.getCachedReleaseChangelogs(cachedLatest, currentVersion)
      : {};

    if (this.installPhase === "downloading" || this.installPhase === "installing") {
      return {
        status: this.installPhase,
        currentVersion,
        latestVersion: cachedLatest || undefined,
        downloadUrl: safeDownloadUrl,
        updateHash: safeUpdateHash,
        releasePageUrl: deriveReleasePageUrl(cachedLatest || undefined),
        releaseNotes: cachedNotes,
        releaseHistory: cachedHistory,
        checkedAt,
        skippedVersion,
        installProgress: this.installProgress,
        autoCheckEnabled,
      };
    }

    if (this.installPhase === "installed") {
      return {
        status: "installed",
        currentVersion,
        latestVersion: cachedLatest || undefined,
        downloadUrl: safeDownloadUrl,
        updateHash: safeUpdateHash,
        releasePageUrl: deriveReleasePageUrl(cachedLatest || undefined),
        releaseNotes: cachedNotes,
        releaseHistory: cachedHistory,
        checkedAt,
        skippedVersion,
        installProgress: 100,
        autoCheckEnabled,
      };
    }

    if (this.isChecking) {
      return {
        status: "checking",
        currentVersion,
        latestVersion: cachedLatest || undefined,
        downloadUrl: safeDownloadUrl,
        updateHash: safeUpdateHash,
        releasePageUrl: deriveReleasePageUrl(cachedLatest || undefined),
        releaseNotes: cachedNotes,
        releaseHistory: cachedHistory,
        checkedAt,
        skippedVersion,
        autoCheckEnabled,
      };
    }

    if (this.lastManualError) {
      return {
        status: "error",
        currentVersion,
        latestVersion: cachedLatest || undefined,
        downloadUrl: safeDownloadUrl,
        updateHash: safeUpdateHash,
        releasePageUrl: deriveReleasePageUrl(cachedLatest || undefined),
        releaseNotes: cachedNotes,
        releaseHistory: cachedHistory,
        checkedAt,
        skippedVersion,
        error: this.lastManualError,
        autoCheckEnabled,
      };
    }

    if (cachedLatest) {
      const hasUpdate = compareSemver(cachedLatest, currentVersion) > 0;
      return {
        status: hasUpdate ? "update-available" : "up-to-date",
        currentVersion,
        latestVersion: cachedLatest,
        downloadUrl: safeDownloadUrl,
        updateHash: safeUpdateHash,
        releasePageUrl: deriveReleasePageUrl(cachedLatest),
        releaseNotes: hasUpdate ? cachedNotes : undefined,
        releaseHistory: hasUpdate ? cachedHistory : undefined,
        checkedAt,
        skippedVersion,
        installError: hasUpdate ? this.lastInstallError : undefined,
        activeStreamWarning: hasUpdate ? this.activeStreamWarning : undefined,
        autoCheckEnabled,
      };
    }

    return {
      status: "idle",
      currentVersion,
      releasePageUrl: OFFICIAL_RELEASES_URL,
      checkedAt,
      skippedVersion,
      autoCheckEnabled,
    };
  }

  public subscribe(listener: (state: UpdateCheckState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(state: UpdateCheckState): void {
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch {
        // Ignore subscriber failure
      }
    }
  }

  public setAutoCheckEnabled(enabled: boolean, currentVersion: string): UpdateCheckState {
    setPref("autoCheckUpdates", Boolean(enabled));
    const next = this.getState(currentVersion);
    this.emit(next);
    return next;
  }

  public skipVersion(version: string, currentVersion: string): UpdateCheckState {
    const clean = typeof version === "string" ? version.trim() : "";
    setPref("skippedUpdateVersion", clean);
    if (clean) {
      this.promptedVersionThisSession = clean;
    }
    const next = this.getState(currentVersion);
    this.emit(next);
    return next;
  }

  /**
   * Runs once per Zotero startup when `autoCheckUpdates` is enabled.
   * Strictly non-blocking and fail-silent offline; returns `shouldPrompt: true`
   * when a newer, non-skipped release is discovered so the host can open the
   * Update Reminder popup window.
   */
  public async checkOnStartup(params: {
    currentVersion: string;
    fetchImpl: FetchLike;
  }): Promise<{ state: UpdateCheckState; shouldPrompt: boolean }> {
    if (this.startupCheckAttempted) {
      return { state: this.getState(params.currentVersion), shouldPrompt: false };
    }
    this.startupCheckAttempted = true;

    if (!this.isAutoCheckEnabled()) {
      return { state: this.getState(params.currentVersion), shouldPrompt: false };
    }

    const state = await this.runCheck({ ...params, manual: false });
    const shouldPrompt = shouldShowStartupUpdateReminder({
      autoCheckEnabled: this.isAutoCheckEnabled(),
      status: state.status,
      currentVersion: params.currentVersion,
      latestVersion: state.latestVersion,
      skippedVersion: this.getSkippedVersion(),
      promptedVersionThisSession: this.promptedVersionThisSession,
    });
    if (shouldPrompt && state.latestVersion) {
      this.promptedVersionThisSession = state.latestVersion;
    }
    return { state, shouldPrompt };
  }

  public destroy(): void {
    this.startupCheckAttempted = false;
    this.promptedVersionThisSession = null;
    this.inFlightPromise = null;
    this.installInFlightPromise = null;
    this.isChecking = false;
    this.installPhase = "idle";
    this.installProgress = undefined;
    this.lastManualError = undefined;
    this.lastInstallError = undefined;
    this.activeStreamWarning = false;
    this.listeners.clear();
  }

  /**
   * Non-blocking opt-in background check (at most once per 24 hours).
   * Strictly fail-silent when offline or unreachable (`NFR-7`).
   */
  public async maybeAutoCheck(params: {
    currentVersion: string;
    fetchImpl: FetchLike;
  }): Promise<UpdateCheckState> {
    if (
      !shouldRunAutoUpdateCheck({
        autoCheckEnabled: this.isAutoCheckEnabled(),
        lastCheckedAt: this.getLastCheckedAt(),
      })
    ) {
      return this.getState(params.currentVersion);
    }
    return this.runCheck({ ...params, manual: false });
  }

  /**
   * On-demand manual update check triggered by the Settings button (`FR-15.3`).
   */
  public async checkNow(params: {
    currentVersion: string;
    fetchImpl: FetchLike;
  }): Promise<UpdateCheckState> {
    return this.runCheck({ ...params, manual: true });
  }

  private async runCheck(params: {
    currentVersion: string;
    fetchImpl: FetchLike;
    manual: boolean;
  }): Promise<UpdateCheckState> {
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    // Fail silently immediately if Zotero reports offline mode during background check
    if (
      !params.manual &&
      typeof Services !== "undefined" &&
      (Services as unknown as { io?: { offline?: boolean } }).io?.offline
    ) {
      return this.getState(params.currentVersion);
    }

    this.lastManualError = undefined;
    if (params.manual) {
      this.lastInstallError = undefined;
      this.activeStreamWarning = false;
      if (this.installPhase === "installed") {
        this.installPhase = "idle";
        this.installProgress = undefined;
      }
      this.isChecking = true;
      this.emit(this.getState(params.currentVersion));
    }

    const url = getUpdateManifestUrl(params.currentVersion);
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timeoutId =
      controller !== null
        ? setTimeout(() => {
            try {
              controller.abort();
            } catch {
              // Ignore abort failure
            }
          }, UPDATE_FETCH_TIMEOUT_MS)
        : null;

    this.inFlightPromise = (async () => {
      try {
        const res = await params.fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller?.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const rawJson = (await res.json()) as unknown;
        const parsed = parseZoteroUpdateManifest(rawJson, params.currentVersion, PLUGIN_ID);
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }

        let releaseHistory = parsed.releaseHistory ?? [];
        let releaseNotes = parsed.releaseNotes ?? releaseHistory[0]?.notes;
        const manifestCoversFromCurrent = Boolean(
          parsed.hasManifestHistory &&
            parsed.oldestManifestHistoryVersion &&
            compareSemver(parsed.oldestManifestHistoryVersion, params.currentVersion) <= 0,
        );
        if (parsed.hasUpdate && (!manifestCoversFromCurrent || releaseHistory.length === 0)) {
          const fallbackHistory = await this.fetchFallbackReleaseHistory(
            params.currentVersion,
            parsed.latestVersion,
            params.fetchImpl,
          );
          if (fallbackHistory.length > 0) {
            releaseHistory = mergeReleaseHistoryLists(
              releaseHistory,
              fallbackHistory,
              params.currentVersion,
              parsed.latestVersion,
            );
            releaseNotes = releaseNotes ?? releaseHistory[0]?.notes;
          }
        }

        const now = Date.now();
        setPref("lastUpdateCheckAt", String(now));
        setPref("cachedLatestVersion", parsed.latestVersion);
        setPref("cachedUpdateUrl", parsed.downloadUrl ?? "");
        setPref("cachedUpdateHash", parsed.updateHash ?? "");
        try {
          setPref(
            "cachedUpdateNotes",
            releaseNotes || releaseHistory.length > 0
              ? JSON.stringify({
                  version: parsed.latestVersion,
                  notes: releaseNotes,
                  history: releaseHistory.length > 0 ? releaseHistory : undefined,
                })
              : "",
          );
        } catch {
          // Fallback to latest version notes if pref storage quota is exceeded
          setPref(
            "cachedUpdateNotes",
            releaseNotes
              ? JSON.stringify({ version: parsed.latestVersion, notes: releaseNotes })
              : "",
          );
        }
        this.lastManualError = undefined;
      } catch (err) {
        logger.debug(`Prism update check skipped/failed (${params.manual ? "manual" : "auto"}): ${String(err)}`);
        if (params.manual) {
          this.lastManualError = err instanceof Error ? err.message : String(err);
        }
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
        this.isChecking = false;
        this.inFlightPromise = null;
      }

      const next = this.getState(params.currentVersion);
      this.emit(next);
      return next;
    })();

    return this.inFlightPromise;
  }

  /**
   * Downloads, SHA-512 verifies, and installs the latest Prism `.xpi` directly via Zotero's
   * native `AddonManager`. Prompts first if an AI chat stream is currently active unless
   * `force: true` is passed.
   */
  public async installUpdate(params: {
    currentVersion: string;
    fetchImpl: FetchLike;
    hasActiveStreams?: boolean;
    force?: boolean;
    addonManager?: GeckoAddonManager | null;
  }): Promise<UpdateCheckState> {
    if (this.installInFlightPromise) {
      return this.installInFlightPromise;
    }

    if (params.hasActiveStreams && !params.force) {
      this.activeStreamWarning = true;
      this.lastInstallError = undefined;
      const warned = this.getState(params.currentVersion);
      this.emit(warned);
      return warned;
    }

    this.activeStreamWarning = false;
    this.lastInstallError = undefined;

    this.installInFlightPromise = (async () => {
      try {
        let state = this.getState(params.currentVersion);
        const needsRefresh =
          state.status !== "update-available" ||
          !state.downloadUrl ||
          !isSafeXpiDownloadUrl(state.downloadUrl) ||
          !state.updateHash ||
          !isValidSha512Hash(state.updateHash);

        if (needsRefresh) {
          state = await this.checkNow({
            currentVersion: params.currentVersion,
            fetchImpl: params.fetchImpl,
          });
        }

        if (state.status !== "update-available" || !state.latestVersion) {
          return state;
        }

        const addonManager =
          params.addonManager !== undefined ? params.addonManager : loadGeckoAddonManager();
        if (!addonManager) {
          throw new Error("Zotero AddonManager is unavailable in this environment.");
        }

        this.installPhase = "downloading";
        this.installProgress = 0;
        this.emit(this.getState(params.currentVersion));

        const result = await installAddonUpdateWithManager({
          addonManager,
          addonId: PLUGIN_ID,
          currentVersion: params.currentVersion,
          expectedVersion: state.latestVersion,
          downloadUrl: state.downloadUrl,
          updateHash: state.updateHash,
          onPhase: (phase, progress) => {
            this.installPhase = phase;
            this.installProgress = progress;
            this.emit(this.getState(params.currentVersion));
          },
        });

        logger.debug(
          `Prism in-app update installed v${result.installedVersion ?? state.latestVersion} via ${result.method}.`,
        );
        this.installPhase = "installed";
        this.installProgress = 100;
        this.lastInstallError = undefined;
      } catch (err) {
        logger.debug(`Prism in-app update install failed: ${String(err)}`);
        this.installPhase = "idle";
        this.installProgress = undefined;
        this.lastInstallError = err instanceof Error ? err.message : String(err);
      } finally {
        this.installInFlightPromise = null;
      }

      const next = this.getState(params.currentVersion);
      this.emit(next);
      return next;
    })();

    return this.installInFlightPromise;
  }

  /**
   * Opens Zotero's built-in Add-ons / Plugins Manager for native one-click updating,
   * falling back to opening the official GitHub Releases page externally.
   */
  public openAddonsManager(win: Window | null | undefined): void {
    try {
      const zWin = win as
        | (Window & {
            BrowserOpenAddonsMgr?: (view?: string) => void;
            openAddonsMgr?: (view?: string) => void;
          })
        | null
        | undefined;
      if (typeof zWin?.BrowserOpenAddonsMgr === "function") {
        zWin.BrowserOpenAddonsMgr("addons://list/extension");
        return;
      }
      if (typeof zWin?.openAddonsMgr === "function") {
        zWin.openAddonsMgr("addons://list/extension");
        return;
      }
    } catch (err) {
      logger.debug(`Could not open Zotero Add-ons Manager directly: ${String(err)}`);
    }
    this.openExternalReleaseUrl(OFFICIAL_RELEASES_URL);
  }

  public openExternalReleaseUrl(rawUrl: string): void {
    const target = isSafeOfficialExternalUrl(rawUrl) ? rawUrl.trim() : OFFICIAL_RELEASES_URL;
    try {
      if (typeof Zotero !== "undefined" && typeof Zotero.launchURL === "function") {
        Zotero.launchURL(target);
      }
    } catch (err) {
      logger.debug(`Failed launching release URL: ${String(err)}`);
    }
  }
}

export const updateCheckerHost = new UpdateCheckerHost();
