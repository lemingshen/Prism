/**
 * Zotero Host Automatic Anonymous Error Collector & Google Apps Script Dispatcher.
 *
 * - Captures Prism host errors (`logger.error`), Prism-originated main-window unhandled
 *   errors/rejections, compute worker faults, and UI window errors (`ui:reportError`).
 * - Scrubs all secrets, emails, local paths, OS usernames, private URLs, Zotero keys,
 *   filenames, and free text locally via `sanitizeErrorReportEntry` BEFORE queuing or sending.
 * - Coalesces bursts over a 3-second batch window, deduplicates by FNV-1a fingerprint with
 *   a 30-minute cooldown, caps per-session email volume, and strictly guards against recursion.
 * - Sends sanitized reports over HTTPS to the configured Google Apps Script Web App
 *   (`PRISM_FEEDBACK_ENDPOINT`) which emails `james.leming.shen@gmail.com`.
 */

import {
  buildAutoErrorReportRequest,
  ERROR_BATCH_DEBOUNCE_MS,
  ERROR_FINGERPRINT_COOLDOWN_MS,
  ERROR_REPORT_RECIPIENT_EMAIL,
  MAX_AUTO_REPORTS_PER_SESSION,
  MAX_ERRORS_PER_BATCH,
  MAX_RECENT_ERROR_ENTRIES,
  mergeErrorIntoBatch,
  sanitizeErrorReportEntry,
} from "../core/errorReporter";
import {
  isValidFeedbackEndpointUrl,
  parseFeedbackEndpointResponse,
  sanitizeFeedbackDiagnostics,
} from "../core/feedback";
import { resolveUiLocale, sanitizeUiLocalePreference } from "../core/i18n";
import type {
  AutoErrorReportInput,
  AutoErrorReportingSnapshot,
  FeedbackDiagnostics,
  SanitizedErrorReportEntry,
} from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { getBuildFeedbackEndpointConfig } from "./feedbackHost";
import { logger, setLoggerErrorListener } from "./logger";
import { providerStore } from "./providerStore";

const AUTO_ERROR_HTTP_TIMEOUT_MS = 15_000;

function detectHostPlatformLabel(): string {
  try {
    if (typeof Zotero !== "undefined") {
      if ((Zotero as unknown as { isMac?: boolean }).isMac) return "macOS";
      if ((Zotero as unknown as { isWin?: boolean }).isWin) return "Windows";
      if ((Zotero as unknown as { isLinux?: boolean }).isLinux) return "Linux";
    }
  } catch {
    // Fallback below
  }
  if (typeof navigator !== "undefined" && typeof navigator.platform === "string") {
    const p = navigator.platform.toLowerCase();
    if (p.includes("mac")) return "macOS";
    if (p.includes("win")) return "Windows";
    if (p.includes("linux")) return "Linux";
  }
  return "unknown";
}

function collectAnonymousDiagnostics(): FeedbackDiagnostics {
  let prismVersion = "2.0.0";
  let zoteroVersion = "unknown";
  let zoteroLocale = "en-US";
  try {
    if (typeof Zotero !== "undefined") {
      const infoVer = Zotero.Prism?.data.info?.version;
      if (typeof infoVer === "string" && infoVer.trim()) {
        prismVersion = infoVer.trim();
      }
      if (typeof Zotero.version === "string" && Zotero.version.trim()) {
        zoteroVersion = Zotero.version.trim();
      }
      const loc = (Zotero as unknown as { locale?: string }).locale;
      if (typeof loc === "string" && loc.trim()) {
        zoteroLocale = loc.trim();
      }
    }
  } catch {
    // Keep anonymous defaults
  }

  let uiLocale = "en-US";
  try {
    const pref = sanitizeUiLocalePreference(getPref<string>("uiLocale", "auto"));
    uiLocale = resolveUiLocale(pref, zoteroLocale);
  } catch {
    // Keep default en-US locale
  }

  let activeProviderCategory: string | undefined;
  try {
    const activeId = providerStore.getActiveProviderId();
    if (activeId) {
      activeProviderCategory = providerStore.getProfile(activeId)?.category;
    }
  } catch {
    activeProviderCategory = undefined;
  }

  return sanitizeFeedbackDiagnostics({
    prismVersion,
    zoteroVersion,
    platform: detectHostPlatformLabel(),
    uiLocale,
    zoteroLocale,
    activeProviderCategory,
  });
}

function extractErrorDetails(error: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      name: error.name || "Error",
      message: error.message || String(error),
      stack: typeof error.stack === "string" ? error.stack : undefined,
    };
  }
  if (error && typeof error === "object") {
    const obj = error as {
      name?: unknown;
      message?: unknown;
      stack?: unknown;
      errors?: Array<{ message?: unknown }>;
    };
    const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "Error";
    let message = typeof obj.message === "string" ? obj.message : "";
    if (!message && Array.isArray(obj.errors) && obj.errors.length > 0) {
      message = obj.errors
        .map((e) => (typeof e?.message === "string" ? e.message : ""))
        .filter(Boolean)
        .join("; ");
    }
    if (!message) {
      try {
        message = JSON.stringify(error);
      } catch {
        message = String(error);
      }
    }
    const stack = typeof obj.stack === "string" ? obj.stack : undefined;
    return { name, message, stack };
  }
  return {
    name: "Error",
    message: typeof error === "string" ? error : String(error ?? ""),
  };
}

async function postErrorReportHttp(
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ status: number; responseText: string }> {
  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                method: string,
                reqUrl: string,
                options: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string }>;
            };
          }
        ).HTTP
      : undefined;

  if (zoteroHttp && typeof zoteroHttp.request === "function") {
    const xhr = await zoteroHttp.request("POST", url, {
      headers,
      body,
      timeout: AUTO_ERROR_HTTP_TIMEOUT_MS,
      noCache: true,
      successCodes: false,
    });
    return {
      status: typeof xhr?.status === "number" ? xhr.status : 0,
      responseText: typeof xhr?.responseText === "string" ? xhr.responseText : "",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTO_ERROR_HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      redirect: "follow",
      headers,
      body,
      signal: controller.signal,
    });
    const text = await res.text().catch(() => "");
    return { status: res.status, responseText: text };
  } finally {
    clearTimeout(timer);
  }
}

class ErrorReporterHost {
  private initialized = false;
  private inFlightCapture = false;
  private flushing = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingBatch: SanitizedErrorReportEntry[] = [];
  private recentEntries: SanitizedErrorReportEntry[] = [];
  private readonly lastSentByFingerprint = new Map<string, number>();
  private sentCount = 0;
  private lastSentAt: number | undefined;
  private readonly listeners = new Set<() => void>();

  public isEnabled(): boolean {
    try {
      return getPref<boolean>("autoErrorReporting", true) !== false;
    } catch {
      return true;
    }
  }

  public setEnabled(enabled: boolean): void {
    try {
      setPref("autoErrorReporting", Boolean(enabled));
    } catch {
      // Ignore pref write error outside Zotero
    }
    if (!enabled) {
      if (this.flushTimer) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      this.pendingBatch = [];
    }
    this.notifyListeners();
  }

  public isEndpointConfigured(): boolean {
    const cfg = getBuildFeedbackEndpointConfig();
    return Boolean(
      (cfg.endpointUrl && isValidFeedbackEndpointUrl(cfg.endpointUrl)) || cfg.web3formsAccessKey,
    );
  }

  public getSnapshot(): AutoErrorReportingSnapshot {
    return {
      enabled: this.isEnabled(),
      endpointConfigured: this.isEndpointConfigured(),
      recipientEmail: ERROR_REPORT_RECIPIENT_EMAIL,
      sentCount: this.sentCount,
      lastSentAt: this.lastSentAt,
      recentEntries: this.recentEntries.map((entry) => ({ ...entry })),
    };
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Never allow subscriber failures to recurse
      }
    }
  }

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;
    setLoggerErrorListener((error, context) => {
      this.captureHostLoggerError(error, context);
    });
  }

  public destroy(): void {
    setLoggerErrorListener(null);
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pendingBatch.length > 0 && this.isEnabled()) {
      void this.flushPending();
    }
    this.initialized = false;
    this.listeners.clear();
  }

  public captureHostLoggerError(error: unknown, context?: string): void {
    const details = extractErrorDetails(error);
    this.captureError({
      source: "host-logger",
      name: details.name,
      message: details.message,
      stack: details.stack,
      context,
    });
  }

  public captureError(input: AutoErrorReportInput): void {
    if (this.inFlightCapture) return;
    this.inFlightCapture = true;
    try {
      const now = Date.now();
      const sanitized = sanitizeErrorReportEntry(input, now);
      if (!sanitized) return;

      // Record scrubbed entry in local ring buffer so users can inspect what Prism detected
      const existingRecentIdx = this.recentEntries.findIndex(
        (item) => item.fingerprint === sanitized.fingerprint,
      );
      if (existingRecentIdx !== -1) {
        const prev = this.recentEntries[existingRecentIdx];
        if (prev) {
          this.recentEntries.splice(existingRecentIdx, 1);
          this.recentEntries.unshift({
            ...prev,
            occurrences: prev.occurrences + 1,
            occurredAt: now,
            stack: prev.stack ?? sanitized.stack,
            context: prev.context ?? sanitized.context,
          });
        }
      } else {
        this.recentEntries.unshift(sanitized);
        if (this.recentEntries.length > MAX_RECENT_ERROR_ENTRIES) {
          this.recentEntries.length = MAX_RECENT_ERROR_ENTRIES;
        }
      }

      if (!this.isEnabled() || !this.isEndpointConfigured()) {
        this.notifyListeners();
        return;
      }

      if (this.sentCount >= MAX_AUTO_REPORTS_PER_SESSION) {
        return;
      }

      const lastSent = this.lastSentByFingerprint.get(sanitized.fingerprint);
      if (typeof lastSent === "number" && now - lastSent < ERROR_FINGERPRINT_COOLDOWN_MS) {
        this.notifyListeners();
        return;
      }

      this.pendingBatch = mergeErrorIntoBatch(
        this.pendingBatch,
        sanitized,
        MAX_ERRORS_PER_BATCH,
      );
      this.scheduleFlush();
    } finally {
      this.inFlightCapture = false;
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flushPending();
    }, ERROR_BATCH_DEBOUNCE_MS);
  }

  public async flushPending(): Promise<void> {
    if (this.flushing) return;
    if (!this.isEnabled() || this.pendingBatch.length === 0) {
      this.pendingBatch = [];
      return;
    }
    if (this.sentCount >= MAX_AUTO_REPORTS_PER_SESSION) {
      this.pendingBatch = [];
      return;
    }

    const batch = this.pendingBatch;
    this.pendingBatch = [];

    const now = Date.now();
    const diagnostics = collectAnonymousDiagnostics();
    const endpointCfg = getBuildFeedbackEndpointConfig();
    const buildEnv: "production" | "development" =
      typeof __env__ === "string" && __env__ === "development" ? "development" : "production";

    const builtReq = buildAutoErrorReportRequest(batch, diagnostics, endpointCfg, buildEnv);
    if (!builtReq) {
      return;
    }

    // Mark cooldown before sending so transient network flakes cannot trigger tight retry storms
    for (const entry of batch) {
      this.lastSentByFingerprint.set(entry.fingerprint, now);
    }

    this.flushing = true;
    try {
      const { status, responseText } = await postErrorReportHttp(
        builtReq.url,
        builtReq.headers,
        JSON.stringify(builtReq.body),
      );
      const parsed = parseFeedbackEndpointResponse(status, responseText);
      if (parsed.ok) {
        this.sentCount += 1;
        this.lastSentAt = Date.now();
        logger.debug(
          `Auto error report delivered (${batch.length} unique error(s) via ${builtReq.provider}).`,
        );
        this.notifyListeners();
      } else {
        logger.debug(
          `Auto error report endpoint rejected payload (${builtReq.provider}): ${parsed.error ?? status}`,
        );
      }
    } catch (err) {
      // Strictly debug-log ONLY — never call logger.error() here to guarantee zero recursion
      const msg = err instanceof Error ? err.message : String(err);
      logger.debug(`Auto error report network delivery skipped: ${msg}`);
    } finally {
      this.flushing = false;
      if (this.pendingBatch.length > 0 && this.isEnabled() && !this.flushTimer) {
        this.scheduleFlush();
      }
    }
  }
}

export const errorReporterHost = new ErrorReporterHost();
