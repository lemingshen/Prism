/**
 * Pure TypeScript Automatic Anonymous Error Collection, PII/Secret Scrubbing,
 * Noise Filtering, Fingerprinting, Batching, and Google Apps Script Email Payload Builder.
 *
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 * Privacy guarantee: strips API keys, bearer/JWT tokens, emails, OS usernames,
 * local filesystem paths, Zotero profile names, private/custom URLs, IP addresses,
 * UUIDs, Zotero item/collection keys, filenames, paper titles, and long free-text quotes
 * BEFORE any error payload ever leaves the device.
 */

import {
  FEEDBACK_RECIPIENT_EMAIL,
  formatFeedbackDiagnosticsBlock,
  isValidFeedbackEndpointUrl,
  sanitizeFeedbackDiagnostics,
  WEB3FORMS_SUBMIT_URL,
  type BuiltFeedbackHttpRequest,
} from "./feedback";
import { redactSecrets } from "./redact";
import type {
  AutoErrorReportEndpointConfig,
  AutoErrorReportInput,
  ErrorReportSource,
  FeedbackDiagnostics,
  SanitizedErrorReportEntry,
} from "./types";

export const ERROR_REPORT_RECIPIENT_EMAIL = FEEDBACK_RECIPIENT_EMAIL;
export const MAX_ERROR_MESSAGE_CHARS = 400;
export const MAX_ERROR_CONTEXT_CHARS = 180;
export const MAX_ERROR_STACK_FRAMES = 12;
export const MAX_ERROR_STACK_CHARS = 1_500;
export const MAX_ERRORS_PER_BATCH = 8;
export const MAX_AUTO_REPORTS_PER_SESSION = 10;
export const MAX_RECENT_ERROR_ENTRIES = 15;
export const ERROR_BATCH_DEBOUNCE_MS = 3_000;
export const ERROR_FINGERPRINT_COOLDOWN_MS = 30 * 60 * 1_000;

const ALLOWED_PUBLIC_API_HOSTS = new Set<string>([
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
  "api.deepseek.com",
  "openrouter.ai",
  "api.openalex.org",
  "export.arxiv.org",
  "api.semanticscholar.org",
  "eutils.ncbi.nlm.nih.gov",
  "api.crossref.org",
  "api.opencitations.net",
  "opencitations.net",
  "api.github.com",
]);

const VALID_ERROR_SOURCES = new Set<ErrorReportSource>([
  "host-logger",
  "host-window",
  "ui-error",
  "ui-rejection",
  "ui-render",
  "worker",
]);

const PRISM_BUNDLE_MARKERS = [
  "chrome://prism/",
  "prism@lemingshen.github.io",
  "/scripts/prism.js",
  "/scripts/prism-sidebar.js",
  "/scripts/prism-settings.js",
  "/scripts/prism-history.js",
  "/scripts/prism-extraction.js",
  "/scripts/prism-graph.js",
  "/scripts/prism-slides.js",
  "/scripts/prism-benchmark.js",
  "/scripts/prism-field-pulse.js",
  "/scripts/prism-canvas.js",
  "/scripts/prism-worker.js",
];

const SELF_ERROR_PATTERNS: RegExp[] = [
  /\berrorReporter\b/i,
  /\berrorReporterHost\b/i,
  /script\.google\.com/i,
  /script\.googleusercontent\.com/i,
  /api\.web3forms\.com/i,
  /formspree\.io/i,
  /auto error report/i,
  /automatic error report/i,
];

const IGNORED_NOISE_PATTERNS: RegExp[] = [
  /\bAbortError\b/i,
  /\bRequest aborted\b/i,
  /\bThe operation was aborted\b/i,
  /\buser aborted\b/i,
  /\bcancell?ed by user\b/i,
  /\bNS_ERROR_OFFLINE\b/i,
  /\binternet connection appears to be offline\b/i,
  /\bERR_INTERNET_DISCONNECTED\b/i,
  /\bincorrect api key\b/i,
  /\binvalid api key\b/i,
  /\binvalid_api_key\b/i,
  /\bauthentication_error\b/i,
  /\binsufficient_quota\b/i,
  /\bcredit balance is too low\b/i,
  /\bexceeded your current quota\b/i,
  /\bapi key not valid\b/i,
  /\bResizeObserver loop\b/i,
];

const QUOTED_FILENAME_RE =
  /["'][^"'\n]{1,220}\.(?:pdf|epub|docx?|pptx?|xlsx?|csv|md|markdown|txt|json|canvas|ipynb|png|jpe?g|webp|gif|svg|zip|bib|tex|ris|html?|xml)["']/gi;

const CONTEXTUAL_QUOTED_ENTITY_RE =
  /(\b(?:for|provider|server|collection|paper|note|file|attachment|workspace|board|skill|mcp|profile|item|deck|matrix)\s+)(?:"[^"\n]{1,200}"|'[^'\n]{1,200}')/gi;

const CONTEXTUAL_UNQUOTED_PROVIDER_RE =
  /(\bfor\s+provider\s+)([^\s:;,\n"'()]{2,64})/gi;

const LONG_QUOTED_TEXT_RE = /(?:"[^"\n]{29,}"|'[^'\n]{29,}')/g;

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function sanitizeHttpUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "[::1]" ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      host.endsWith(".local") ||
      host.endsWith(".localhost")
    ) {
      return "[LOCAL_ENDPOINT]";
    }
    if (ALLOWED_PUBLIC_API_HOSTS.has(host)) {
      return `${u.protocol}//${host}/[PATH]`;
    }
    return "[URL]";
  } catch {
    return "[URL]";
  }
}

function sanitizeFileUrl(rawFileUrl: string): string {
  const withoutQuery = rawFileUrl.split(/[?#]/)[0] ?? "";
  const match = withoutQuery.match(/\/([^/\\]+\.(?:js|mjs|cjs|ts|tsx|html|css))(?::(\d+)(?::(\d+))?)?$/i);
  if (match && match[1]) {
    const loc = match[2] ? `:${match[2]}${match[3] ? `:${match[3]}` : ""}` : "";
    return `file://[LOCAL_PATH]/${match[1]}${loc}`;
  }
  return "file://[LOCAL_PATH]";
}

/**
 * Aggressively scrubs secrets, PII, local filesystem paths, OS usernames, emails,
 * private URLs, IP addresses, Zotero keys, filenames, and long free-text quotes.
 */
export function sanitizeErrorText(raw: unknown, maxLen = MAX_ERROR_MESSAGE_CHARS): string {
  if (typeof raw !== "string") return "";
  let text = redactSecrets(raw.replace(/\r\n?/g, "\n"));

  // Strip JWT tokens
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    "[JWT]",
  );

  // Strip cloud-drive account folders before path stripping
  text = text.replace(/GoogleDrive-[^/\\\s"'<>]+/gi, "GoogleDrive-[REDACTED]");
  text = text.replace(/OneDrive(?:\s*-\s*[^/\\\s"'<>]+)?/gi, "OneDrive-[REDACTED]");
  text = text.replace(/(Profiles[\\/])[A-Za-z0-9_-]+\.[^/\\\s"'<>]+/gi, "$1[PROFILE]");

  // Strip chrome:// query cache busters (?v=...) while preserving Prism/Zotero script paths & :line:col
  text = text.replace(/((?:chrome|resource):\/\/[^\s"'<>?#]+)\?[^\s"'<>):]+/gi, "$1");

  // Strip file:// URLs
  text = text.replace(/file:\/\/\/[^\s"'<>)]+/gi, (match) => sanitizeFileUrl(match));

  // Strip external http(s) URLs (keeping only allowlisted public API hostnames without paths/queries)
  text = text.replace(/https?:\/\/[^\s"'<>)]+/gi, (match) => {
    const trailing = match.match(/[.,;:!?]+$/)?.[0] ?? "";
    const core = trailing ? match.slice(0, -trailing.length) : match;
    return `${sanitizeHttpUrl(core)}${trailing}`;
  });

  // Strip all email addresses
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL]");

  // Strip OS user home directories (macOS, Linux, Windows)
  text = text.replace(/(\/Users\/)([^/\\\s"'<>:]+)/g, "$1[USER]");
  text = text.replace(/(\/home\/)([^/\\\s"'<>:]+)/g, "$1[USER]");
  text = text.replace(/([A-Za-z]:[\\/]Users[\\/])([^/\\\s"'<>:]+)/gi, "$1[USER]");

  // Strip raw IPv4 addresses
  text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP]");

  // Strip UUIDs
  text = text.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    "[UUID]",
  );

  // Strip Zotero scoped keys (`paper:ABCD1234`, `collection:ABCD1234`, etc.)
  text = text.replace(
    /\b(?:paper|collection|item|attachment|store|note|annotation|board):[A-Za-z0-9_-]{4,}\b/gi,
    "[ZOTERO_KEY]",
  );
  text = text.replace(
    /(\b(?:item|paper|collection|attachment|proposal|store|session|key|board)\s+)([A-Z0-9]{8}\b)/gi,
    "$1[ID]",
  );

  // Strip quoted filenames & contextual user-named entities (unquoted tokens prevent quote mispairing)
  text = text.replace(QUOTED_FILENAME_RE, "[FILE]");
  text = text.replace(CONTEXTUAL_QUOTED_ENTITY_RE, "$1[REDACTED]");
  text = text.replace(CONTEXTUAL_UNQUOTED_PROVIDER_RE, "$1[REDACTED]");
  text = text.replace(LONG_QUOTED_TEXT_RE, "[REDACTED_TEXT]");

  // Collapse whitespace cleanly
  text = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > maxLen) {
    return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
  }
  return text;
}

/**
 * Sanitizes an exception stack trace: preserves actionable `chrome://prism/...` &
 * `chrome://zotero/...` frame locations while collapsing local paths and scrubbing PII.
 */
export function sanitizeErrorStack(rawStack?: string): string | undefined {
  if (typeof rawStack !== "string" || !rawStack.trim()) return undefined;
  const rawLines = rawStack.replace(/\r\n?/g, "\n").split("\n");
  const cleanFrames: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Collapse raw absolute local paths in stack frames down to basename + :line:col
    let line = trimmed.replace(
      /(?:[A-Za-z]:)?(?:\/Users\/|\/home\/|\\Users\\)[^\s)"'<>:]+[\\/]([^/\\\s)"'<>:]+(?::\d+(?::\d+)?)?)/g,
      "[LOCAL_PATH]/$1",
    );
    line = sanitizeErrorText(line, 240);
    if (!line) continue;

    cleanFrames.push(line);
    if (cleanFrames.length >= MAX_ERROR_STACK_FRAMES) break;
  }

  if (cleanFrames.length === 0) return undefined;
  const joined = cleanFrames.join("\n");
  if (joined.length > MAX_ERROR_STACK_CHARS) {
    return `${joined.slice(0, MAX_ERROR_STACK_CHARS - 1).trimEnd()}…`;
  }
  return joined;
}

/**
 * Checks whether an unhandled global window error from Zotero's shared main window
 * originates from Prism (so errors from unrelated Zotero plugins are ignored).
 */
export function isPrismOwnedWindowError(
  filename?: string,
  stack?: string,
  message?: string,
): boolean {
  const haystack = `${filename ?? ""}\n${stack ?? ""}\n${message ?? ""}`.toLowerCase();
  return PRISM_BUNDLE_MARKERS.some((marker) => haystack.includes(marker));
}

/**
 * Filters out self-reporting loops, user cancellations, expected offline errors,
 * and user credential/quota misconfigurations so only real plugin errors are sent.
 */
export function shouldIgnoreErrorForAutoReport(input: AutoErrorReportInput): boolean {
  const combined = [input.name ?? "", input.message ?? "", input.context ?? "", input.stack ?? ""]
    .join("\n")
    .trim();

  if (combined.length < 3) return true;

  for (const re of SELF_ERROR_PATTERNS) {
    if (re.test(combined)) return true;
  }

  for (const re of IGNORED_NOISE_PATTERNS) {
    if (re.test(combined)) return true;
  }

  return false;
}

/**
 * Computes a deterministic 8-char FNV-1a fingerprint so repeated occurrences of the
 * same underlying error coalesce and respect per-fingerprint cooldowns.
 */
export function computeErrorFingerprint(parts: {
  source: ErrorReportSource;
  uiSurface?: string;
  name: string;
  message: string;
  stack?: string;
}): string {
  const normalizedMessage = parts.message
    .toLowerCase()
    .replace(/\b\d+\b/g, "#")
    .replace(/\b0x[0-9a-f]+\b/g, "0x#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);

  const firstFrame =
    parts.stack
      ?.split("\n")
      .find((line) => /chrome:\/\/|resource:\/\/|@|at\s+/i.test(line))
      ?.replace(/:\d+(?::\d+)?\b/g, ":#")
      .trim()
      .slice(0, 140) ?? "";

  const key = [
    parts.source,
    parts.uiSurface ?? "",
    parts.name.toLowerCase().trim().slice(0, 48),
    normalizedMessage,
    firstFrame,
  ].join("|");

  return fnv1aHex(key);
}

/**
 * Converts a raw caught error into a fully scrubbed, fingerprinted `SanitizedErrorReportEntry`.
 * Returns `null` if the error should be ignored (noise, self-error, empty).
 */
export function sanitizeErrorReportEntry(
  input: AutoErrorReportInput,
  now = Date.now(),
): SanitizedErrorReportEntry | null {
  if (shouldIgnoreErrorForAutoReport(input)) {
    return null;
  }

  const source: ErrorReportSource = VALID_ERROR_SOURCES.has(input.source)
    ? input.source
    : "host-logger";
  const uiSurface =
    typeof input.uiSurface === "string" && input.uiSurface.trim()
      ? sanitizeErrorText(input.uiSurface.trim(), 32)
      : undefined;
  const name =
    sanitizeErrorText(
      typeof input.name === "string" && input.name.trim() ? input.name.trim() : "Error",
      64,
    ) || "Error";
  const message = sanitizeErrorText(input.message, MAX_ERROR_MESSAGE_CHARS);
  const context = input.context
    ? sanitizeErrorText(input.context, MAX_ERROR_CONTEXT_CHARS) || undefined
    : undefined;
  const stack = sanitizeErrorStack(input.stack);

  if (!message && !context && !stack) {
    return null;
  }

  const effectiveMessage = message || context || name;
  const fingerprint = computeErrorFingerprint({
    source,
    uiSurface,
    name,
    message: effectiveMessage,
    stack,
  });

  return {
    fingerprint,
    source,
    uiSurface,
    name,
    message: effectiveMessage,
    context: context && context !== effectiveMessage ? context : undefined,
    stack,
    occurredAt:
      typeof input.occurredAt === "number" && Number.isFinite(input.occurredAt)
        ? input.occurredAt
        : now,
    occurrences: 1,
  };
}

/**
 * Merges a sanitized entry into an existing pending batch by fingerprint.
 */
export function mergeErrorIntoBatch(
  batch: SanitizedErrorReportEntry[],
  incoming: SanitizedErrorReportEntry,
  maxEntries = MAX_ERRORS_PER_BATCH,
): SanitizedErrorReportEntry[] {
  const existingIdx = batch.findIndex((item) => item.fingerprint === incoming.fingerprint);
  if (existingIdx !== -1) {
    const existing = batch[existingIdx];
    if (!existing) return batch;
    const updated: SanitizedErrorReportEntry = {
      ...existing,
      occurrences: existing.occurrences + incoming.occurrences,
      occurredAt: Math.max(existing.occurredAt, incoming.occurredAt),
      stack: existing.stack ?? incoming.stack,
      context: existing.context ?? incoming.context,
    };
    return [...batch.slice(0, existingIdx), updated, ...batch.slice(existingIdx + 1)];
  }
  if (batch.length >= maxEntries) {
    return batch;
  }
  return [...batch, incoming];
}

export function formatAutoErrorSubject(
  entries: SanitizedErrorReportEntry[],
  diagnostics: FeedbackDiagnostics,
): string {
  const safeDiag = sanitizeFeedbackDiagnostics(diagnostics);
  const first = entries[0];
  if (!first) {
    return `[Prism Auto Error v${safeDiag.prismVersion}] Runtime Error`;
  }
  const summary = sanitizeErrorText(`${first.name}: ${first.message}`, 72).replace(/\s+/g, " ");
  if (entries.length === 1) {
    return `[Prism Auto Error v${safeDiag.prismVersion}] ${summary}`.slice(0, 140);
  }
  return `[Prism Auto Error v${safeDiag.prismVersion}] ${entries.length} errors (${first.name} + ${entries.length - 1} more)`.slice(
    0,
    140,
  );
}

export function formatAutoErrorBody(
  entries: SanitizedErrorReportEntry[],
  diagnostics: FeedbackDiagnostics,
  buildEnv: "production" | "development" = "production",
): string {
  const safeDiag = sanitizeFeedbackDiagnostics(diagnostics);
  const totalOccurrences = entries.reduce((sum, e) => sum + e.occurrences, 0);
  const lines: string[] = [
    "Category: Auto Error Report",
    `Recipient: ${ERROR_REPORT_RECIPIENT_EMAIL}`,
    `Build: ${buildEnv}`,
    `Unique Errors: ${entries.length} (Total Occurrences: ${totalOccurrences})`,
    `Reported At (UTC): ${new Date().toISOString()}`,
    "",
  ];

  entries.forEach((entry, idx) => {
    const surfaceTag = entry.uiSurface ? `${entry.source}/${entry.uiSurface}` : entry.source;
    lines.push(
      `--- Error #${idx + 1} [${surfaceTag}] (${entry.occurrences}x, fp: ${entry.fingerprint}) ---`,
    );
    lines.push(`Type: ${entry.name}`);
    if (entry.context) {
      lines.push(`Context: ${entry.context}`);
    }
    lines.push(`Message: ${entry.message}`);
    if (entry.stack) {
      lines.push("Stack:", entry.stack);
    }
    lines.push("");
  });

  lines.push(
    "---",
    "Environment (anonymous, zero private user information):",
    formatFeedbackDiagnosticsBlock(safeDiag),
    "",
    "Privacy note: API keys, tokens, emails, local paths, Zotero item keys, filenames, and user text were scrubbed locally before transmission.",
  );

  return redactSecrets(lines.join("\n").trim());
}

/**
 * Formats a concise human-readable preview of recent scrubbed error entries
 * for transparent display inside Prism Settings → Feedback.
 */
export function formatRecentErrorsPreview(entries: SanitizedErrorReportEntry[]): string {
  if (entries.length === 0) return "";
  return entries
    .map((entry) => {
      const ts = new Date(entry.occurredAt).toISOString().replace("T", " ").slice(0, 19);
      const src = entry.uiSurface ? `${entry.source}/${entry.uiSurface}` : entry.source;
      const ctx = entry.context ? ` | ${entry.context}` : "";
      return `[${ts}Z] (${src}, ${entry.occurrences}x, fp:${entry.fingerprint}) ${entry.name}: ${entry.message}${ctx}`;
    })
    .join("\n");
}

/**
 * Builds the HTTPS JSON POST request for the configured Google Apps Script Web App
 * (`PRISM_FEEDBACK_ENDPOINT` / `PRISM_ERROR_REPORT_ENDPOINT`) or Web3Forms fallback.
 * Returns `null` when no HTTPS endpoint is configured or `entries` is empty.
 */
export function buildAutoErrorReportRequest(
  entries: SanitizedErrorReportEntry[],
  diagnostics: FeedbackDiagnostics,
  config: AutoErrorReportEndpointConfig,
  buildEnv: "production" | "development" = "production",
): BuiltFeedbackHttpRequest | null {
  if (entries.length === 0) return null;

  const safeDiagnostics = sanitizeFeedbackDiagnostics(diagnostics);
  const subject = formatAutoErrorSubject(entries, safeDiagnostics);
  const bodyText = formatAutoErrorBody(entries, safeDiagnostics, buildEnv);

  // Prefer the Google Apps Script / custom HTTPS endpoint first (per user's Apps Script setup)
  const customEndpoint = (config.errorReportEndpointUrl ?? config.endpointUrl ?? "").trim();
  if (customEndpoint && isValidFeedbackEndpointUrl(customEndpoint)) {
    const isFormspree = /^https:\/\/([^/]+\.)?formspree\.io\//i.test(customEndpoint);
    const payload: Record<string, unknown> = {
      _subject: subject,
      subject,
      category: "Auto Error Report",
      message: bodyText,
      recipient: ERROR_REPORT_RECIPIENT_EMAIL,
      diagnostics: safeDiagnostics,
      autoErrorReport: true,
      buildEnv,
      errorCount: entries.length,
      fingerprints: entries.map((e) => e.fingerprint),
    };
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

  const web3Key = (config.web3formsAccessKey ?? "").trim();
  if (web3Key) {
    return {
      provider: "web3forms",
      url: WEB3FORMS_SUBMIT_URL,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: {
        access_key: web3Key,
        subject,
        from_name: "Prism for Zotero (Auto Error Reporter)",
        category: "Auto Error Report",
        message: bodyText,
        botcheck: "",
        prism_version: safeDiagnostics.prismVersion,
        zotero_version: safeDiagnostics.zoteroVersion,
        platform: safeDiagnostics.platform,
        ui_locale: safeDiagnostics.uiLocale,
      },
    };
  }

  return null;
}
