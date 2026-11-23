import { describe, expect, it } from "vitest";
import { CHAT_HISTORY_SCHEMA_VERSION, NOTE_HARD_CHAR_LIMIT, NOTE_ROLLOVER_CHAR_LIMIT } from "../../src/core/config";
import { redactSecrets } from "../../src/core/redact";

describe("core configuration & secret redaction", () => {
  it("keeps note rollover threshold safely below Zotero's 250K char sync limit", () => {
    expect(CHAT_HISTORY_SCHEMA_VERSION).toBe(1);
    expect(NOTE_ROLLOVER_CHAR_LIMIT).toBeLessThan(NOTE_HARD_CHAR_LIMIT);
    expect(NOTE_HARD_CHAR_LIMIT).toBe(250_000);
  });

  it("redacts bearer tokens and provider API keys from log strings", () => {
    const sample =
      'Authorization: Bearer secret_token_1234567890 key=sk-proj-abcdef1234567890 x-api-key: "ant-key-98765"';
    const sanitized = redactSecrets(sample);

    expect(sanitized).not.toContain("secret_token_1234567890");
    expect(sanitized).not.toContain("sk-proj-abcdef1234567890");
    expect(sanitized).not.toContain("ant-key-98765");
    expect(sanitized).toContain("[REDACTED]");
  });
});
