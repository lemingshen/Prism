import { describe, expect, it } from "vitest";
import { redactSecrets, stripUrlSecrets } from "../../src/core/redact";

describe("redactSecrets & stripUrlSecrets (FR-1.2 & NFR-6 no-leak guarantee)", () => {
  it("redacts OpenAI, Anthropic, Google, Groq, HuggingFace keys and auth headers", () => {
    const raw = [
      "Authorization: Bearer sk-proj-abc1234567890xyz",
      "x-api-key: sk-ant-api03-secret987654321",
      "x-goog-api-key: AIzaSyD1234567890abcdefghijk",
      "groq=gsk_1234567890abcdef",
      "hf=hf_abcdef1234567890",
      "api_key=my_custom_secret_token_999",
    ].join(" | ");

    const cleaned = redactSecrets(raw);

    expect(cleaned).not.toContain("sk-proj-abc1234567890xyz");
    expect(cleaned).not.toContain("sk-ant-api03-secret987654321");
    expect(cleaned).not.toContain("AIzaSyD1234567890abcdefghijk");
    expect(cleaned).not.toContain("gsk_1234567890abcdef");
    expect(cleaned).not.toContain("hf_abcdef1234567890");
    expect(cleaned).not.toContain("my_custom_secret_token_999");
    expect(cleaned).toContain("[REDACTED]");
  });

  it("redacts Tavily, Brave Search, GitHub, Slack, Basic auth, cookies, and URL secrets", () => {
    const raw = [
      "tavily=tvly-dev-abcdef123456",
      "brave=BSA1234567890abcdef",
      "x-subscription-token: my_brave_secret_999",
      "gh=ghp_1234567890abcdef1234",
      "slack=xoxb-1234567890-abcdef",
      "Proxy-Authorization: Basic dXNlcjpzZWNyZXRwYXNz",
      "x-auth-token: mcp-secret-token-777",
      "Cookie: session=super_secret_cookie_value",
      "https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSySecretQuery1234567890",
      "https://researcher:superpass123@proxy.lab.edu:8080/v1",
    ].join("\n");

    const cleaned = redactSecrets(raw);
    expect(cleaned).not.toContain("tvly-dev-abcdef123456");
    expect(cleaned).not.toContain("BSA1234567890abcdef");
    expect(cleaned).not.toContain("my_brave_secret_999");
    expect(cleaned).not.toContain("ghp_1234567890abcdef1234");
    expect(cleaned).not.toContain("xoxb-1234567890-abcdef");
    expect(cleaned).not.toContain("dXNlcjpzZWNyZXRwYXNz");
    expect(cleaned).not.toContain("mcp-secret-token-777");
    expect(cleaned).not.toContain("super_secret_cookie_value");
    expect(cleaned).not.toContain("AIzaSySecretQuery1234567890");
    expect(cleaned).not.toContain("superpass123");
  });

  it("strips embedded credentials and secret query parameters from exported URLs", () => {
    expect(
      stripUrlSecrets("https://alice:topsecret@gateway.lab.org/v1?api_key=sk-1234567890&model=fast"),
    ).toBe("https://gateway.lab.org/v1?model=fast");
    expect(stripUrlSecrets("http://127.0.0.1:11434/v1/")).toBe("http://127.0.0.1:11434/v1");
  });

  it("leaves non-secret research text untouched", () => {
    const prose = "Equation (3) shows attention weights across 128k tokens on page 4.";
    expect(redactSecrets(prose)).toBe(prose);
  });
});
