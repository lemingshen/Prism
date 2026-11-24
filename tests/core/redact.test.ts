import { describe, expect, it } from "vitest";
import { redactSecrets } from "../../src/core/redact";

describe("redactSecrets (FR-1.2 no-leak guarantee)", () => {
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

  it("redacts Tavily, Brave Search, and x-subscription-token headers", () => {
    const raw =
      "tavily=tvly-dev-abcdef123456 | brave=BSA1234567890abcdef | x-subscription-token: my_brave_secret_999";
    const cleaned = redactSecrets(raw);
    expect(cleaned).not.toContain("tvly-dev-abcdef123456");
    expect(cleaned).not.toContain("BSA1234567890abcdef");
    expect(cleaned).not.toContain("my_brave_secret_999");
  });

  it("leaves non-secret research text untouched", () => {
    const prose = "Equation (3) shows attention weights across 128k tokens on page 4.";
    expect(redactSecrets(prose)).toBe(prose);
  });
});
