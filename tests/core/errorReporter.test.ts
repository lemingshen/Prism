import { describe, expect, it } from "vitest";
import {
  buildAutoErrorReportRequest,
  computeErrorFingerprint,
  ERROR_REPORT_RECIPIENT_EMAIL,
  formatAutoErrorBody,
  formatAutoErrorSubject,
  formatRecentErrorsPreview,
  isPrismOwnedWindowError,
  mergeErrorIntoBatch,
  sanitizeErrorReportEntry,
  sanitizeErrorStack,
  sanitizeErrorText,
  shouldIgnoreErrorForAutoReport,
} from "../../src/core/errorReporter";
import type { FeedbackDiagnostics } from "../../src/core/types";

const SAMPLE_DIAGNOSTICS: FeedbackDiagnostics = {
  prismVersion: "2.0.0",
  zoteroVersion: "7.0.15",
  platform: "macOS",
  uiLocale: "en-US",
  zoteroLocale: "en-US",
  activeProviderCategory: "openai",
};

describe("Automatic Anonymous Error Reporter (core/errorReporter)", () => {
  it("scrubs API keys, JWTs, emails, local paths, Zotero keys, private URLs, filenames, and quoted text", () => {
    const raw = [
      'Failed converting external PDF "Confidential_Grant_2026.pdf" for provider MyPrivateCorpLLM',
      "at /Users/alice.smith/Library/CloudStorage/GoogleDrive-alice@stanford.edu/Zotero/Profiles/ab12cd34.default/storage/ABCD1234",
      "using https://internal-llm.secretcorp.org/v1/chat?api_key=sk-proj-abc1234567890XYZ",
      "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      "item paper:ZXCV9876 session 550e8400-e29b-41d4-a716-446655440000",
      'quoted "This is an unpublished manuscript sentence from a confidential paper draft"',
      "contact bob@university.edu on 192.168.1.42",
    ].join(" | ");

    const clean = sanitizeErrorText(raw, 2000);

    expect(clean).not.toContain("Confidential_Grant_2026.pdf");
    expect(clean).not.toContain("MyPrivateCorpLLM");
    expect(clean).not.toContain("alice.smith");
    expect(clean).not.toContain("alice@stanford.edu");
    expect(clean).not.toContain("ab12cd34.default");
    expect(clean).not.toContain("internal-llm.secretcorp.org");
    expect(clean).not.toContain("sk-proj-abc1234567890XYZ");
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).not.toContain("ZXCV9876");
    expect(clean).not.toContain("550e8400-e29b-41d4-a716-446655440000");
    expect(clean).not.toContain("unpublished manuscript sentence");
    expect(clean).not.toContain("bob@university.edu");
    expect(clean).not.toContain("192.168.1.42");

    expect(clean).toContain("[FILE]");
    expect(clean).toContain("[USER]");
    expect(clean).toContain("[PROFILE]");
    expect(clean).toContain("[URL]");
    expect(clean).toContain("[JWT]");
    expect(clean).toContain("[ZOTERO_KEY]");
    expect(clean).toContain("[UUID]");
    expect(clean).toContain("[REDACTED_TEXT]");
    expect(clean).toContain("[EMAIL]");
    expect(clean).toContain("[IP]");
  });

  it("preserves actionable chrome://prism stack frames and allowlisted public API hostnames", () => {
    const stack = [
      "TypeError: Cannot read properties of undefined (reading 'key')",
      "    at renderCanvas (chrome://prism/content/scripts/prism-canvas.js?v=1796520000:412:19)",
      "    at onMessage (chrome://prism/content/scripts/prism.js:8821:11)",
      "    at /Users/jane/dev/Prism/src/ui/CanvasApp.tsx:215:9",
      "    at fetch https://api.openai.com/v1/responses?key=sk-1234567890abcdef",
      "    at http://127.0.0.1:11434/api/chat",
    ].join("\n");

    const cleanStack = sanitizeErrorStack(stack);
    expect(cleanStack).toBeDefined();
    expect(cleanStack).toContain("chrome://prism/content/scripts/prism-canvas.js:412:19");
    expect(cleanStack).toContain("chrome://prism/content/scripts/prism.js:8821:11");
    expect(cleanStack).not.toContain("?v=1796520000");
    expect(cleanStack).toContain("[LOCAL_PATH]/CanvasApp.tsx:215:9");
    expect(cleanStack).not.toContain("/Users/jane");
    expect(cleanStack).toContain("https://api.openai.com/[PATH]");
    expect(cleanStack).not.toContain("sk-1234567890abcdef");
    expect(cleanStack).toContain("[LOCAL_ENDPOINT]");
  });

  it("filters out self-reporting loops, user aborts, offline errors, and user API key errors", () => {
    expect(
      shouldIgnoreErrorForAutoReport({
        source: "host-logger",
        name: "AbortError",
        message: "The operation was aborted",
      }),
    ).toBe(true);
    expect(
      shouldIgnoreErrorForAutoReport({
        source: "host-logger",
        message: "Failed posting to https://script.google.com/macros/s/abc/exec",
      }),
    ).toBe(true);
    expect(
      shouldIgnoreErrorForAutoReport({
        source: "host-logger",
        message: "HTTP 401: Incorrect API key provided",
      }),
    ).toBe(true);
    expect(
      shouldIgnoreErrorForAutoReport({
        source: "host-logger",
        message: "NS_ERROR_OFFLINE: network unreachable",
      }),
    ).toBe(true);
    expect(
      shouldIgnoreErrorForAutoReport({
        source: "ui-render",
        name: "TypeError",
        message: "Cannot read properties of null (reading 'nodes')",
      }),
    ).toBe(false);
  });

  it("identifies Prism-owned window errors and ignores unrelated Zotero plugin errors", () => {
    expect(
      isPrismOwnedWindowError("chrome://prism/content/scripts/prism.js", "", "TypeError"),
    ).toBe(true);
    expect(
      isPrismOwnedWindowError(
        "",
        "at handleClick (chrome://prism/content/scripts/prism-sidebar.js:120:4)",
        "",
      ),
    ).toBe(true);
    expect(
      isPrismOwnedWindowError(
        "chrome://better-bibtex/content/better-bibtex.js",
        "at foo (chrome://better-bibtex/content/better-bibtex.js:10:2)",
        "TypeError: unrelated plugin",
      ),
    ).toBe(false);
  });

  it("computes stable fingerprints and coalesces duplicate errors into a single batch entry", () => {
    const e1 = sanitizeErrorReportEntry(
      {
        source: "ui-error",
        uiSurface: "canvas",
        name: "TypeError",
        message: "Failed reading node at index 42",
        stack: "at draw (chrome://prism/content/scripts/prism-canvas.js:101:5)",
      },
      1000,
    );
    const e2 = sanitizeErrorReportEntry(
      {
        source: "ui-error",
        uiSurface: "canvas",
        name: "TypeError",
        message: "Failed reading node at index 99",
        stack: "at draw (chrome://prism/content/scripts/prism-canvas.js:101:8)",
      },
      2000,
    );

    expect(e1).not.toBeNull();
    expect(e2).not.toBeNull();
    expect(e1!.fingerprint).toBe(e2!.fingerprint);
    expect(
      computeErrorFingerprint({
        source: "ui-error",
        uiSurface: "canvas",
        name: "TypeError",
        message: "Failed reading node at index 42",
      }),
    ).toHaveLength(8);

    let batch = mergeErrorIntoBatch([], e1!);
    batch = mergeErrorIntoBatch(batch, e2!);
    expect(batch).toHaveLength(1);
    expect(batch[0]?.occurrences).toBe(2);
    expect(batch[0]?.occurredAt).toBe(2000);
  });

  it("builds a Google Apps Script compatible JSON POST request addressed to james.leming.shen@gmail.com", () => {
    const entry = sanitizeErrorReportEntry(
      {
        source: "host-logger",
        name: "RangeError",
        message: "Invalid array length in PDF page index",
        context: "Failed parsing layout for \"My Secret Thesis.pdf\"",
        stack: "at parseLayout (chrome://prism/content/scripts/prism.js:512:9)",
      },
      1796520000000,
    );
    expect(entry).not.toBeNull();

    const req = buildAutoErrorReportRequest(
      [entry!],
      SAMPLE_DIAGNOSTICS,
      {
        endpointUrl: "https://script.google.com/macros/s/AKfycb_test_deployment/exec",
      },
      "production",
    );

    expect(req).not.toBeNull();
    expect(req!.provider).toBe("custom");
    expect(req!.url).toBe("https://script.google.com/macros/s/AKfycb_test_deployment/exec");
    expect(req!.headers["Content-Type"]).toBe("application/json");
    expect(req!.body.recipient).toBe(ERROR_REPORT_RECIPIENT_EMAIL);
    expect(req!.body.recipient).toBe("james.leming.shen@gmail.com");
    expect(req!.body.category).toBe("Auto Error Report");
    expect(req!.body.autoErrorReport).toBe(true);
    expect(req!.body.errorCount).toBe(1);
    expect(String(req!.body.subject)).toContain("[Prism Auto Error v2.0.0]");
    expect(String(req!.body._subject)).toBe(String(req!.body.subject));
    expect(String(req!.body.message)).toContain("RangeError");
    expect(String(req!.body.message)).not.toContain("My Secret Thesis.pdf");
    expect(String(req!.body.message)).toContain("Prism: v2.0.0");

    expect(formatAutoErrorSubject([entry!], SAMPLE_DIAGNOSTICS)).toContain("RangeError");
    expect(formatAutoErrorBody([entry!], SAMPLE_DIAGNOSTICS, "production")).toContain(
      "zero private user information",
    );
    expect(formatRecentErrorsPreview([entry!])).toContain("RangeError");
  });

  it("rejects non-HTTPS endpoints and returns null when no endpoint is configured", () => {
    const entry = sanitizeErrorReportEntry({
      source: "worker",
      name: "Error",
      message: "Worker crashed unexpectedly",
    });
    expect(entry).not.toBeNull();
    expect(
      buildAutoErrorReportRequest([entry!], SAMPLE_DIAGNOSTICS, {
        endpointUrl: "http://insecure.example.com/hook",
      }),
    ).toBeNull();
    expect(buildAutoErrorReportRequest([entry!], SAMPLE_DIAGNOSTICS, {})).toBeNull();
  });
});
