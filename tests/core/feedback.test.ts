import { describe, expect, it } from "vitest";
import {
  buildFeedbackEndpointRequest,
  buildFeedbackGitHubIssueUrl,
  buildFeedbackGmailUrl,
  buildFeedbackMailtoUrl,
  FEEDBACK_RECIPIENT_EMAIL,
  formatFeedbackBody,
  formatFeedbackForClipboard,
  formatFeedbackSubject,
  isAllowedMailtoUrl,
  isValidFeedbackEndpointUrl,
  MAX_MAILTO_URL_CHARS,
  parseFeedbackEndpointResponse,
  sanitizeFeedbackDiagnostics,
  validateAndSanitizeFeedback,
  WEB3FORMS_SUBMIT_URL,
} from "../../src/core/feedback";

describe("User Feedback Module (validation, NFR-6 redaction, direct HTTPS & mailto fallback)", () => {
  const sampleDiagnostics = sanitizeFeedbackDiagnostics({
    prismVersion: "1.0.0",
    zoteroVersion: "7.0.15",
    platform: "macOS",
    uiLocale: "en-US",
    zoteroLocale: "en-US",
    activeProviderCategory: "claude",
  });

  it("validates required feedback message, optional reply email, rating bounds, and redacts secrets", () => {
    expect(
      validateAndSanitizeFeedback({
        category: "bug",
        message: "  ",
      }).ok,
    ).toBe(false);

    expect(
      validateAndSanitizeFeedback({
        category: "feature",
        message: "Please add export templates!",
        replyEmail: "not-an-email",
      }).ok,
    ).toBe(false);

    const secretKey = "sk-ant-api03-verysecretvalue1234567890abcdef";
    const res = validateAndSanitizeFeedback({
      category: "bug",
      subject: `Crash with Authorization: Bearer ${secretKey}`,
      message: `Error occurred when using key ${secretKey} on PDF crop.`,
      replyEmail: "researcher@university.edu",
      rating: 5,
      includeDiagnostics: true,
    });

    expect(res.ok).toBe(true);
    expect(res.sanitized?.category).toBe("bug");
    expect(res.sanitized?.rating).toBe(5);
    expect(res.sanitized?.replyEmail).toBe("researcher@university.edu");
    expect(res.sanitized?.subject).not.toContain(secretKey);
    expect(res.sanitized?.message).not.toContain(secretKey);

    const body = formatFeedbackBody(res.sanitized!, sampleDiagnostics);
    expect(body).toContain("Category: Bug Report");
    expect(body).toContain("Rating: ★★★★★ (5/5)");
    expect(body).toContain("Reply-To: researcher@university.edu");
    expect(body).toContain("Prism: v1.0.0");
    expect(body).not.toContain(secretKey);
  });

  it("builds bounded mailto:, Gmail Web, GitHub Issue, and clipboard fallback outputs", () => {
    const validated = validateAndSanitizeFeedback({
      category: "feature",
      subject: "Support custom citation templates",
      message: "A ".repeat(2000),
      includeDiagnostics: true,
    });
    expect(validated.ok).toBe(true);
    const fb = validated.sanitized!;

    expect(formatFeedbackSubject(fb)).toBe("[Prism Feature Request] Support custom citation templates");

    const mailto = buildFeedbackMailtoUrl(fb, sampleDiagnostics);
    expect(isAllowedMailtoUrl(mailto)).toBe(true);
    expect(mailto.startsWith(`mailto:${FEEDBACK_RECIPIENT_EMAIL}?subject=`)).toBe(true);
    expect(mailto.length).toBeLessThanOrEqual(MAX_MAILTO_URL_CHARS);

    const gmail = buildFeedbackGmailUrl(fb, sampleDiagnostics);
    expect(gmail).toContain("https://mail.google.com/mail/");
    expect(gmail).toContain(encodeURIComponent(FEEDBACK_RECIPIENT_EMAIL));

    const gh = buildFeedbackGitHubIssueUrl(fb, sampleDiagnostics);
    expect(gh).toContain("https://github.com/lemingshen/Prism/issues/new?");

    const clip = formatFeedbackForClipboard(fb, sampleDiagnostics);
    expect(clip).toContain(`To: ${FEEDBACK_RECIPIENT_EMAIL}`);
    expect(clip).toContain("Subject: [Prism Feature Request] Support custom citation templates");
  });

  it("constructs direct HTTPS requests for Web3Forms, Formspree, and custom endpoints while rejecting non-HTTPS", () => {
    const fb = validateAndSanitizeFeedback({
      category: "ux",
      subject: "Love the dark mode",
      message: "The native Zotero dark theme parity looks great!",
      replyEmail: "user@example.org",
      rating: 5,
      includeDiagnostics: true,
    }).sanitized!;

    // Unconfigured returns null so host uses mailto: fallback
    expect(buildFeedbackEndpointRequest(fb, sampleDiagnostics, {})).toBeNull();

    // Rejects plain HTTP endpoints
    expect(isValidFeedbackEndpointUrl("http://insecure.example/feedback")).toBe(false);
    expect(
      buildFeedbackEndpointRequest(fb, sampleDiagnostics, {
        endpointUrl: "http://insecure.example/feedback",
      }),
    ).toBeNull();

    // Web3Forms payload
    const w3f = buildFeedbackEndpointRequest(fb, sampleDiagnostics, {
      web3formsAccessKey: "w3f-public-key-123",
    });
    expect(w3f?.provider).toBe("web3forms");
    expect(w3f?.url).toBe(WEB3FORMS_SUBMIT_URL);
    expect(w3f?.body.access_key).toBe("w3f-public-key-123");
    expect(w3f?.body.replyto).toBe("user@example.org");
    expect(w3f?.body.prism_version).toBe("1.0.0");

    // Formspree payload
    const fsReq = buildFeedbackEndpointRequest(fb, sampleDiagnostics, {
      endpointUrl: "https://formspree.io/f/abcd1234",
    });
    expect(fsReq?.provider).toBe("formspree");
    expect(fsReq?.url).toBe("https://formspree.io/f/abcd1234");
    expect(fsReq?.body._replyto).toBe("user@example.org");
    expect(fsReq?.headers.Accept).toBe("application/json");
  });

  it("parses Web3Forms, Formspree, and generic HTTP error responses cleanly", () => {
    expect(parseFeedbackEndpointResponse(200, JSON.stringify({ success: true }))).toEqual({
      ok: true,
    });
    expect(
      parseFeedbackEndpointResponse(
        200,
        JSON.stringify({ success: false, message: "Invalid access key" }),
      ),
    ).toEqual({
      ok: false,
      error: "Invalid access key",
    });
    expect(
      parseFeedbackEndpointResponse(
        422,
        JSON.stringify({ errors: [{ message: "Email is invalid" }] }),
      ),
    ).toEqual({
      ok: false,
      error: "Email is invalid",
    });
    expect(parseFeedbackEndpointResponse(503, "Service Unavailable")).toEqual({
      ok: false,
      error: "HTTP 503",
    });
  });
});
