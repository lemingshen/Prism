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
import type { UpdateCheckState } from "../core/types";
import {
  compareSemver,
  deriveReleasePageUrl,
  getUpdateManifestUrl,
  isSafeReleaseUrl,
  OFFICIAL_RELEASES_URL,
  parseZoteroUpdateManifest,
  shouldRunAutoUpdateCheck,
} from "../core/updateChecker";
import { getPref, setPref } from "../utils/prefs";
import { logger } from "./logger";

const UPDATE_FETCH_TIMEOUT_MS = 8_000;

class UpdateCheckerHost {
  private inFlightPromise: Promise<UpdateCheckState> | null = null;
  private isChecking = false;
  private lastManualError: string | undefined;
  private readonly listeners = new Set<(state: UpdateCheckState) => void>();

  public isAutoCheckEnabled(): boolean {
    return Boolean(getPref<boolean>("autoCheckUpdates", false));
  }

  public getLastCheckedAt(): number {
    const raw = getPref<string | number>("lastUpdateCheckAt", "0");
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
  }

  public getState(currentVersion: string): UpdateCheckState {
    const autoCheckEnabled = this.isAutoCheckEnabled();
    const checkedAt = this.getLastCheckedAt() || undefined;
    const cachedLatest = String(getPref<string>("cachedLatestVersion", "") ?? "").trim();
    const cachedUrl = String(getPref<string>("cachedUpdateUrl", "") ?? "").trim();

    if (this.isChecking) {
      return {
        status: "checking",
        currentVersion,
        latestVersion: cachedLatest || undefined,
        downloadUrl: isSafeReleaseUrl(cachedUrl) ? cachedUrl : undefined,
        releasePageUrl: deriveReleasePageUrl(cachedLatest || undefined),
        checkedAt,
        autoCheckEnabled,
      };
    }

    if (this.lastManualError) {
      return {
        status: "error",
        currentVersion,
        latestVersion: cachedLatest || undefined,
        downloadUrl: isSafeReleaseUrl(cachedUrl) ? cachedUrl : undefined,
        releasePageUrl: deriveReleasePageUrl(cachedLatest || undefined),
        checkedAt,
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
        downloadUrl: isSafeReleaseUrl(cachedUrl) ? cachedUrl : undefined,
        releasePageUrl: deriveReleasePageUrl(cachedLatest),
        checkedAt,
        autoCheckEnabled,
      };
    }

    return {
      status: "idle",
      currentVersion,
      releasePageUrl: OFFICIAL_RELEASES_URL,
      checkedAt,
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

        const now = Date.now();
        setPref("lastUpdateCheckAt", String(now));
        setPref("cachedLatestVersion", parsed.latestVersion);
        setPref("cachedUpdateUrl", parsed.downloadUrl ?? "");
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
    const target = isSafeReleaseUrl(rawUrl) ? rawUrl.trim() : OFFICIAL_RELEASES_URL;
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
