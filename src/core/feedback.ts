/**
 * Pure TypeScript Feedback formatting, validation, secret redaction, direct HTTPS
 * form-to-email submission (Web3Forms / Formspree / custom HTTPS relay), and zero-backend
 * mailto: / Gmail fallback helpers.
 *
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest and compliant with NFR-6
 * (all user feedback & diagnostic fields pass through `redactSecrets` prior to dispatch).
 */

import { redactSecrets } from "./redact";
import type {
  FeedbackCategory,
  FeedbackDiagnostics,
  FeedbackEndpointConfig,
  FeedbackSubmitInput,
} from "./types";

export const FEEDBACK_RECIPIENT_EMAIL = "james.leming.shen@gmail.com";
export const WEB3FORMS_SUBMIT_URL = "https://api.web3forms.com/submit";
export const GITHUB_NEW_ISSUE_URL = "https://github.com/lemingshen/Prism/issues/new";

export const MAX_FEEDBACK_SUBJECT_CHARS = 140;
export const MAX_FEEDBACK_MESSAGE_CHARS = 5_000;
export const MAX_FEEDBACK_EMAIL_CHARS = 160;
export const MAX_MAILTO_URL_CHARS = 1_900;

export const FEEDBACK_CATEGORY_ORDER: FeedbackCategory[] = [
  "bug",
  "feature",
  "ux",
  "general",
];

const VALID_CATEGORIES = new Set<FeedbackCategory>(FEEDBACK_CATEGORY_ORDER);

const CATEGORY_SUBJECT_TAGS: Record<FeedbackCategory, string> = {
  bug: "Bug Report",
  feature: "Feature Request",
  ux: "UI / Experience",
  general: "General Feedback",
};

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface SanitizedFeedback {
  category: FeedbackCategory;
  subject: string;
  message: string;
  replyEmail?: string;
  rating?: number;
  includeDiagnostics: boolean;
}

export interface FeedbackValidationResult {
  ok: boolean;
  sanitized?: SanitizedFeedback;
  error?: string;
}

/**
 * Validates, clamps, and scrubs secrets (`NFR-6`) from user feedback before dispatch.
 */
export function validateAndSanitizeFeedback(
  input: FeedbackSubmitInput,
): FeedbackValidationResult {
  const category: FeedbackCategory = VALID_CATEGORIES.has(input.category)
    ? input.category
    : "general";

  const rawMessage = typeof input.message === "string" ? input.message : "";
  const cleanedMessage = redactSecrets(rawMessage.replace(/\r\n?/g, "\n").trim()).slice(
    0,
    MAX_FEEDBACK_MESSAGE_CHARS,
  );
  if (cleanedMessage.length < 3) {
    return { ok: false, error: "Please enter at least a few words of feedback." };
  }

  const rawSubject = typeof input.subject === "string" ? input.subject : "";
  const cleanedSubject = redactSecrets(rawSubject.replace(/\s+/g, " ").trim()).slice(
    0,
    MAX_FEEDBACK_SUBJECT_CHARS,
  );

  const rawEmail = typeof input.replyEmail === "string" ? input.replyEmail.trim() : "";
  let replyEmail: string | undefined;
  if (rawEmail) {
    const clampedEmail = rawEmail.slice(0, MAX_FEEDBACK_EMAIL_CHARS);
    if (!BASIC_EMAIL_REGEX.test(clampedEmail)) {
      return {
        ok: false,
        error: "Please enter a valid reply email address, or leave it blank.",
      };
    }
    replyEmail = clampedEmail;
  }

  const rating =
    typeof input.rating === "number" &&
    Number.isFinite(input.rating) &&
    input.rating >= 1 &&
    input.rating <= 5
      ? Math.round(input.rating)
      : undefined;

  return {
    ok: true,
    sanitized: {
      category,
      subject: cleanedSubject,
      message: cleanedMessage,
      replyEmail,
      rating,
      includeDiagnostics: input.includeDiagnostics !== false,
    },
  };
}

/**
 * Sanitizes anonymous environment diagnostics so zero secrets, keys, URLs, or library data
 * can ever be attached (`NFR-6`).
 */
export function sanitizeFeedbackDiagnostics(
  raw?: FeedbackDiagnostics | null,
): FeedbackDiagnostics {
  const cleanField = (val: unknown, fallback: string, maxLen = 48): string => {
    if (typeof val !== "string") return fallback;
    const trimmed = redactSecrets(val.replace(/\s+/g, " ").trim()).slice(0, maxLen);
    return trimmed || fallback;
  };
  return {
    prismVersion: cleanField(raw?.prismVersion, "1.0.0", 32),
    zoteroVersion: cleanField(raw?.zoteroVersion, "unknown", 32),
    platform: cleanField(raw?.platform, "unknown", 24),
    uiLocale: cleanField(raw?.uiLocale, "en-US", 24),
    zoteroLocale: cleanField(raw?.zoteroLocale, "en-US", 24),
    activeProviderCategory: raw?.activeProviderCategory
      ? cleanField(raw.activeProviderCategory, "none", 24)
      : undefined,
  };
}

export function formatFeedbackSubject(feedback: SanitizedFeedback): string {
  const tag = CATEGORY_SUBJECT_TAGS[feedback.category];
  if (feedback.subject) {
    return `[Prism ${tag}] ${feedback.subject}`;
  }
  return `[Prism ${tag}] User Feedback`;
}

export function formatFeedbackDiagnosticsBlock(diagnostics: FeedbackDiagnostics): string {
  const safe = sanitizeFeedbackDiagnostics(diagnostics);
  const lines = [
    `Prism: v${safe.prismVersion}`,
    `Zotero: ${safe.zoteroVersion}`,
    `Platform: ${safe.platform}`,
    `UI Locale: ${safe.uiLocale} (Zotero: ${safe.zoteroLocale})`,
  ];
  if (safe.activeProviderCategory) {
    lines.push(`Active Provider Family: ${safe.activeProviderCategory}`);
  }
  return lines.join("\n");
}

export function formatFeedbackBody(
  feedback: SanitizedFeedback,
  diagnostics?: FeedbackDiagnostics,
): string {
  const lines: string[] = [];
  lines.push(`Category: ${CATEGORY_SUBJECT_TAGS[feedback.category]}`);
  if (feedback.rating) {
    lines.push(`Rating: ${"★".repeat(feedback.rating)}${"☆".repeat(5 - feedback.rating)} (${feedback.rating}/5)`);
  }
  if (feedback.replyEmail) {
    lines.push(`Reply-To: ${feedback.replyEmail}`);
  }
  lines.push("", feedback.message);

  if (feedback.includeDiagnostics && diagnostics) {
    lines.push("", "---", "Environment (anonymous, no keys or library data):", formatFeedbackDiagnosticsBlock(diagnostics));
  }

  return redactSecrets(lines.join("\n").trim());
}

/**
 * Formats a clipboard-ready feedback report including recipient email and subject line.
 */
export function formatFeedbackForClipboard(
  feedback: SanitizedFeedback,
  diagnostics?: FeedbackDiagnostics,
  recipientEmail = FEEDBACK_RECIPIENT_EMAIL,
): string {
  const subject = formatFeedbackSubject(feedback);
  const body = formatFeedbackBody(feedback, diagnostics);
  return [`To: ${recipientEmail}`, `Subject: ${subject}`, "", body].join("\n");
}

/**
 * Builds a standards-compliant `mailto:` URI safely bounded to avoid OS URL truncation.
 */
export function buildFeedbackMailtoUrl(
  feedback: SanitizedFeedback,
  diagnostics?: FeedbackDiagnostics,
  recipientEmail = FEEDBACK_RECIPIENT_EMAIL,
): string {
  const subject = formatFeedbackSubject(feedback);
  const fullBody = formatFeedbackBody(feedback, diagnostics);
  const prefix = `mailto:${recipientEmail}?subject=${encodeURIComponent(subject)}&body=`;
  const remaining = Math.max(120, MAX_MAILTO_URL_CHARS - prefix.length);

  let body = fullBody;
  let encodedBody = encodeURIComponent(body);
  if (encodedBody.length > remaining) {
    const suffix = "\n\n[Truncated — use Copy Feedback in Prism for full text]";
    const maxBodyChars = Math.max(40, Math.floor(remaining / 3) - suffix.length);
    body = `${fullBody.slice(0, maxBodyChars).trimEnd()}${suffix}`;
    encodedBody = encodeURIComponent(body);
    while (encodedBody.length > remaining && body.length > 40) {
      body = body.slice(0, Math.floor(body.length * 0.85));
      encodedBody = encodeURIComponent(body);
    }
  }
  return `${prefix}${encodedBody}`;
}

/**
 * Builds a pre-filled Gmail Web compose URL for users who use webmail instead of a desktop client.
 */
export function buildFeedbackGmailUrl(
  feedback: SanitizedFeedback,
  diagnostics?: FeedbackDiagnostics,
  recipientEmail = FEEDBACK_RECIPIENT_EMAIL,
): string {
  const subject = formatFeedbackSubject(feedback);
  const body = formatFeedbackBody(feedback, diagnostics).slice(0, 1_800);
  const params = new URLSearchParams({
    view: "cm",
    fs: "1",
    to: recipientEmail,
    su: subject,
    body,
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

/**
 * Builds a pre-filled GitHub Issue URL (for optional public issue reporting).
 */
export function buildFeedbackGitHubIssueUrl(
  feedback: SanitizedFeedback,
  diagnostics?: FeedbackDiagnostics,
): string {
  const title = formatFeedbackSubject(feedback);
  const body = formatFeedbackBody(feedback, diagnostics).slice(0, 2_400);
  const params = new URLSearchParams({
    title,
    body,
  });
  return `${GITHUB_NEW_ISSUE_URL}?${params.toString()}`;
}

/**
 * Validates that an optional custom feedback submission endpoint uses strict HTTPS.
 */
export function isValidFeedbackEndpointUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    return u.protocol === "https:" && Boolean(u.hostname);
  } catch {
    return false;
  }
}

export interface BuiltFeedbackHttpRequest {
  provider: "web3forms" | "formspree" | "custom";
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/**
 * Resolves whether a direct in-app HTTPS feedback backend is configured (Web3Forms access key,
 * Formspree form URL, or custom HTTPS JSON webhook) and constructs the exact JSON POST payload.
 * Returns `null` when no direct endpoint is configured so the host falls back to `mailto:`.
 */
export function buildFeedbackEndpointRequest(
  feedback: SanitizedFeedback,
  diagnostics: FeedbackDiagnostics | undefined,
  config: FeedbackEndpointConfig,
): BuiltFeedbackHttpRequest | null {
  const subject = formatFeedbackSubject(feedback);
  const bodyText = formatFeedbackBody(feedback, diagnostics);
  const web3Key = (config.web3formsAccessKey ?? "").trim();
  const customEndpoint = (config.endpointUrl ?? "").trim();

  if (web3Key) {
    const payload: Record<string, unknown> = {
      access_key: web3Key,
      subject,
      from_name: "Prism for Zotero",
      category: CATEGORY_SUBJECT_TAGS[feedback.category],
      message: bodyText,
      botcheck: "",
    };
    if (feedback.replyEmail) {
      payload.email = feedback.replyEmail;
      payload.replyto = feedback.replyEmail;
    }
    if (feedback.rating) {
      payload.rating = `${feedback.rating}/5`;
    }
    if (feedback.includeDiagnostics && diagnostics) {
      const safe = sanitizeFeedbackDiagnostics(diagnostics);
      payload.prism_version = safe.prismVersion;
      payload.zotero_version = safe.zoteroVersion;
      payload.platform = safe.platform;
      payload.ui_locale = safe.uiLocale;
    }
    return {
      provider: "web3forms",
      url: WEB3FORMS_SUBMIT_URL,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: payload,
    };
  }

  if (customEndpoint && isValidFeedbackEndpointUrl(customEndpoint)) {
    const isFormspree = /^https:\/\/([^/]+\.)?formspree\.io\//i.test(customEndpoint);
    const payload: Record<string, unknown> = {
      _subject: subject,
      subject,
      category: CATEGORY_SUBJECT_TAGS[feedback.category],
      message: bodyText,
    };
    if (feedback.replyEmail) {
      payload.email = feedback.replyEmail;
      payload._replyto = feedback.replyEmail;
    }
    if (feedback.rating) {
      payload.rating = `${feedback.rating}/5`;
    }
    if (feedback.includeDiagnostics && diagnostics) {
      payload.diagnostics = sanitizeFeedbackDiagnostics(diagnostics);
    }
    return {
      provider: isFormspree ? "formspree" : "custom",
      url: customEndpoint,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: payload,
    };
  }

  return null;
}

/**
 * Parses HTTP responses from Web3Forms, Formspree, or generic JSON webhook endpoints.
 */
export function parseFeedbackEndpointResponse(
  status: number,
  rawBody: string,
): { ok: boolean; error?: string } {
  let parsed: Record<string, unknown> | null = null;
  try {
    const obj = JSON.parse(rawBody) as unknown;
    if (obj && typeof obj === "object") {
      parsed = obj as Record<string, unknown>;
    }
  } catch {
    // Non-JSON response body
  }

  if (status >= 200 && status < 300) {
    if (parsed && parsed.success === false) {
      const msg =
        typeof parsed.message === "string" && parsed.message.trim()
          ? redactSecrets(parsed.message.trim())
          : "Feedback endpoint rejected the submission.";
      return { ok: false, error: msg };
    }
    if (parsed && parsed.ok === false) {
      const msg =
        typeof parsed.error === "string" && parsed.error.trim()
          ? redactSecrets(parsed.error.trim())
          : "Feedback endpoint rejected the submission.";
      return { ok: false, error: msg };
    }
    return { ok: true };
  }

  // Extract structured error message from Formspree (`errors: [{ message }]`) or Web3Forms (`message`)
  if (parsed) {
    if (typeof parsed.message === "string" && parsed.message.trim()) {
      return { ok: false, error: redactSecrets(parsed.message.trim()) };
    }
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return { ok: false, error: redactSecrets(parsed.error.trim()) };
    }
    if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
      const msgs = (parsed.errors as Array<{ message?: unknown }>)
        .map((e) => (typeof e?.message === "string" ? e.message.trim() : ""))
        .filter(Boolean);
      if (msgs.length > 0) {
        return { ok: false, error: redactSecrets(msgs.join("; ")) };
      }
    }
  }

  return { ok: false, error: `HTTP ${status}` };
}

export function isAllowedMailtoUrl(url: string): boolean {
  const trimmed = url.trim();
  return /^mailto:[^\s?]+(\?.*)?$/i.test(trimmed);
}
