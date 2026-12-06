/**
 * Zotero Host Feedback Dispatcher:
 * - Collects strictly anonymous environment diagnostics (never keys, URLs, or library data).
 * - Submits feedback directly over HTTPS via Web3Forms / Formspree / custom HTTPS relay when
 *   configured at build time (`PRISM_WEB3FORMS_KEY` or `PRISM_FEEDBACK_ENDPOINT`), using the
 *   host HTTP stack (no browser CORS restrictions).
 * - Automatically falls back to launching the user's native mail client (`mailto:`) and always
 *   returns pre-built `mailto:`, Gmail Web, GitHub Issue, and clipboard-ready fallbacks.
 */

import {
  buildFeedbackEndpointRequest,
  buildFeedbackGitHubIssueUrl,
  buildFeedbackGmailUrl,
  buildFeedbackMailtoUrl,
  FEEDBACK_RECIPIENT_EMAIL,
  formatFeedbackForClipboard,
  isAllowedMailtoUrl,
  isValidFeedbackEndpointUrl,
  parseFeedbackEndpointResponse,
  sanitizeFeedbackDiagnostics,
  validateAndSanitizeFeedback,
} from "../core/feedback";
import type { FetchLike } from "../core/providers/client";
import { redactSecrets } from "../core/redact";
import type {
  AutoErrorReportingSnapshot,
  FeedbackDiagnostics,
  FeedbackEndpointConfig,
  FeedbackMetaSnapshot,
  FeedbackSubmitInput,
  FeedbackSubmitResult,
} from "../core/types";
import { logger } from "./logger";

const FEEDBACK_HTTP_TIMEOUT_MS = 15_000;

export function getBuildFeedbackEndpointConfig(): FeedbackEndpointConfig {
  const web3formsAccessKey =
    typeof __feedbackWeb3FormsKey__ === "string" ? __feedbackWeb3FormsKey__.trim() : "";
  const endpointUrl =
    typeof __feedbackEndpointUrl__ === "string" ? __feedbackEndpointUrl__.trim() : "";
  return {
    web3formsAccessKey: web3formsAccessKey || undefined,
    endpointUrl: endpointUrl || undefined,
  };
}

export function buildFeedbackMetaSnapshot(options: {
  prismVersion: string;
  platform: "mac" | "win" | "linux";
  uiLocale: string;
  zoteroLocale: string;
  activeProviderCategory?: string;
  autoErrorReporting?: AutoErrorReportingSnapshot;
}): FeedbackMetaSnapshot {
  const zoteroVersion =
    typeof Zotero !== "undefined" && typeof Zotero.version === "string" && Zotero.version.trim()
      ? Zotero.version.trim()
      : "unknown";
  const platformLabel =
    options.platform === "mac" ? "macOS" : options.platform === "win" ? "Windows" : "Linux";

  const diagnostics: FeedbackDiagnostics = sanitizeFeedbackDiagnostics({
    prismVersion: options.prismVersion,
    zoteroVersion,
    platform: platformLabel,
    uiLocale: options.uiLocale,
    zoteroLocale: options.zoteroLocale,
    activeProviderCategory: options.activeProviderCategory,
  });

  const endpointCfg = getBuildFeedbackEndpointConfig();
  let directSendConfigured = false;
  let directSendProvider: FeedbackMetaSnapshot["directSendProvider"];
  if (endpointCfg.web3formsAccessKey) {
    directSendConfigured = true;
    directSendProvider = "web3forms";
  } else if (endpointCfg.endpointUrl && isValidFeedbackEndpointUrl(endpointCfg.endpointUrl)) {
    directSendConfigured = true;
    directSendProvider = /^https:\/\/([^/]+\.)?formspree\.io\//i.test(endpointCfg.endpointUrl)
      ? "formspree"
      : "custom";
  }

  return {
    recipientEmail: FEEDBACK_RECIPIENT_EMAIL,
    directSendConfigured,
    directSendProvider,
    diagnostics,
    autoErrorReporting: options.autoErrorReporting,
  };
}

export function launchMailtoSafely(mailtoUrl: string): boolean {
  if (!isAllowedMailtoUrl(mailtoUrl)) {
    return false;
  }
  try {
    if (typeof Zotero !== "undefined" && typeof Zotero.launchURL === "function") {
      Zotero.launchURL(mailtoUrl);
      return true;
    }
  } catch (err) {
    logger.error(err, "Failed to launch mailto: URL");
  }
  return false;
}

export async function submitUserFeedback(options: {
  input: FeedbackSubmitInput;
  diagnostics: FeedbackDiagnostics;
  fetchImpl: FetchLike;
  endpointConfig?: FeedbackEndpointConfig;
}): Promise<FeedbackSubmitResult> {
  const validated = validateAndSanitizeFeedback(options.input);
  if (!validated.ok || !validated.sanitized) {
    return {
      ok: false,
      delivery: "failed",
      recipientEmail: FEEDBACK_RECIPIENT_EMAIL,
      error: validated.error ?? "Invalid feedback input.",
    };
  }

  const feedback = validated.sanitized;
  const safeDiagnostics = sanitizeFeedbackDiagnostics(options.diagnostics);
  const mailtoUrl = buildFeedbackMailtoUrl(feedback, safeDiagnostics, FEEDBACK_RECIPIENT_EMAIL);
  const gmailUrl = buildFeedbackGmailUrl(feedback, safeDiagnostics, FEEDBACK_RECIPIENT_EMAIL);
  const githubIssueUrl = buildFeedbackGitHubIssueUrl(feedback, safeDiagnostics);
  const clipboardText = formatFeedbackForClipboard(
    feedback,
    safeDiagnostics,
    FEEDBACK_RECIPIENT_EMAIL,
  );

  const endpointCfg = options.endpointConfig ?? getBuildFeedbackEndpointConfig();
  const builtReq = buildFeedbackEndpointRequest(feedback, safeDiagnostics, endpointCfg);

  if (!builtReq) {
    const launched = launchMailtoSafely(mailtoUrl);
    return {
      ok: launched,
      delivery: launched ? "mailto" : "failed",
      recipientEmail: FEEDBACK_RECIPIENT_EMAIL,
      mailtoUrl,
      gmailUrl,
      githubIssueUrl,
      clipboardText,
      error: launched
        ? undefined
        : "Could not launch your system email app. Use Gmail Web or Copy Feedback below.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEEDBACK_HTTP_TIMEOUT_MS);
  try {
    const response = await options.fetchImpl(builtReq.url, {
      method: "POST",
      headers: builtReq.headers,
      body: JSON.stringify(builtReq.body),
      signal: controller.signal,
    });
    const rawBody = await response.text().catch(() => "");
    const parsed = parseFeedbackEndpointResponse(response.status, rawBody);
    if (parsed.ok) {
      logger.debug(`Feedback delivered via ${builtReq.provider} endpoint.`);
      return {
        ok: true,
        delivery: "direct",
        recipientEmail: FEEDBACK_RECIPIENT_EMAIL,
        mailtoUrl,
        gmailUrl,
        githubIssueUrl,
        clipboardText,
      };
    }

    logger.debug(`Direct feedback submission failed (${builtReq.provider}): ${parsed.error}`);
    return {
      ok: false,
      delivery: "failed",
      recipientEmail: FEEDBACK_RECIPIENT_EMAIL,
      mailtoUrl,
      gmailUrl,
      githubIssueUrl,
      clipboardText,
      error: parsed.error ?? "Direct feedback submission failed.",
    };
  } catch (err) {
    const message = redactSecrets(err instanceof Error ? err.message : String(err));
    logger.debug(`Direct feedback network error (${builtReq.provider}): ${message}`);
    return {
      ok: false,
      delivery: "failed",
      recipientEmail: FEEDBACK_RECIPIENT_EMAIL,
      mailtoUrl,
      gmailUrl,
      githubIssueUrl,
      clipboardText,
      error: message || "Network error while sending feedback.",
    };
  } finally {
    clearTimeout(timer);
  }
}
