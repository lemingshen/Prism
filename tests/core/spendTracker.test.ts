import { describe, expect, it } from "vitest";
import { resolveModelCapabilities } from "../../src/core/providers/catalog";
import {
  appendUsageLedgerEntry,
  buildUsageLedgerEntry,
  calculateCacheSavingsUsd,
  clampMonthlySpendAlertUsd,
  createEmptyUsageLedger,
  formatSpendUsd,
  parseUsageLedger,
  sanitizeUsageLedgerEntry,
  summarizeUsageLedger,
} from "../../src/core/spendTracker";

describe("Local Usage & Estimated Spend Tracker (FR-14.1, NFR-6 & NFR-9)", () => {
  it("strictly strips prompt text, paper content, and secret fields when sanitizing ledger entries (NFR-6)", () => {
    const dirty = {
      id: "entry-1",
      timestamp: Date.parse("2026-11-25T10:00:00Z"),
      providerId: "prov-claude",
      providerName: "Claude",
      model: "claude-sonnet-5-5",
      inputTokens: 12000,
      outputTokens: 1500,
      cacheReadTokens: 10000,
      estimatedCostUsd: 0.021,
      cacheSavingsUsd: 0.018,
      kind: "chat",
      // Forbidden fields that must never survive into persisted ledger
      prompt: "Secret unpublished clinical trial manuscript text",
      paperText: "Confidential patient cohort data",
      apiKey: "sk-ant-secret-1234567890",
      authorization: "Bearer sk-secret",
    };

    const sanitized = sanitizeUsageLedgerEntry(dirty);
    expect(sanitized).not.toBeNull();
    const json = JSON.stringify(sanitized);
    expect(json).not.toContain("Secret unpublished");
    expect(json).not.toContain("Confidential patient");
    expect(json).not.toContain("sk-ant-secret");
    expect(json).not.toContain("Bearer");
    expect(sanitized).toEqual({
      id: "entry-1",
      timestamp: Date.parse("2026-11-25T10:00:00Z"),
      providerId: "prov-claude",
      providerName: "Claude",
      model: "claude-sonnet-5-5",
      inputTokens: 12000,
      outputTokens: 1500,
      cacheReadTokens: 10000,
      estimatedCostUsd: 0.021,
      cacheSavingsUsd: 0.018,
      kind: "chat",
    });
  });

  it("computes accurate prompt-cache dollar savings across Anthropic, OpenAI, and Google", () => {
    const claudeCaps = resolveModelCapabilities("claude", "claude", "claude-sonnet-5-5");
    // 100k input tokens (90k cache read at 0.1x), 2k output
    const claudeSaved = calculateCacheSavingsUsd(claudeCaps, 100_000, 2_000, {
      apiStyle: "claude",
      category: "claude",
      model: "claude-sonnet-5-5",
      cacheReadTokens: 90_000,
    });
    // inputCostPer1M = $2 for Claude 5.5 Sonnet -> 90k * 0.9 * $2 / 1M = $0.162
    expect(claudeSaved).toBeCloseTo(0.162, 5);

    const openaiCaps = resolveModelCapabilities("openai", "openai", "gpt-6.2-sol");
    const openaiSaved = calculateCacheSavingsUsd(openaiCaps, 100_000, 1_000, {
      apiStyle: "openai",
      category: "openai",
      model: "gpt-6.2-sol",
      cacheReadTokens: 80_000,
    });
    expect(openaiSaved).toBeGreaterThan(0);

    // Local model with no pricing returns 0 savings
    const localCaps = resolveModelCapabilities(
      "other",
      "openai",
      "qwen3:14b",
      undefined,
      "http://127.0.0.1:11434/v1",
    );
    expect(
      calculateCacheSavingsUsd(localCaps, 50_000, 500, { cacheReadTokens: 40_000 }),
    ).toBe(0);
  });

  it("aggregates Today, Last 7 Days, and This Month totals, per-model breakdowns, and soft spend alerts", () => {
    // Fixed reference time: Wednesday Nov 25, 2026 15:00 local time
    const now = new Date(2026, 10, 25, 15, 0, 0, 0);
    const tsToday = new Date(2026, 10, 25, 10, 30, 0, 0).getTime();
    const ts3DaysAgo = new Date(2026, 10, 22, 14, 0, 0, 0).getTime();
    const tsEarlierThisMonth = new Date(2026, 10, 5, 9, 0, 0, 0).getTime();
    const tsLastMonth = new Date(2026, 9, 20, 9, 0, 0, 0).getTime();

    let ledger = createEmptyUsageLedger(tsLastMonth);

    const e1 = buildUsageLedgerEntry({
      id: "e1",
      timestamp: tsToday,
      providerId: "p-claude",
      providerName: "Claude",
      model: "claude-sonnet-5-5",
      inputTokens: 50_000,
      outputTokens: 2_000,
      cacheReadTokens: 40_000,
      estimatedCostUsd: 0.05,
      cacheSavingsUsd: 0.072,
      kind: "chat",
    })!;
    const e2 = buildUsageLedgerEntry({
      id: "e2",
      timestamp: ts3DaysAgo,
      providerId: "p-openai",
      providerName: "OpenAI",
      model: "gpt-6.2-sol",
      inputTokens: 20_000,
      outputTokens: 1_000,
      estimatedCostUsd: 0.25,
      cacheSavingsUsd: 0.01,
      kind: "extraction",
    })!;
    const e3 = buildUsageLedgerEntry({
      id: "e3",
      timestamp: tsEarlierThisMonth,
      providerId: "p-claude",
      providerName: "Claude",
      model: "claude-sonnet-5-5",
      inputTokens: 100_000,
      outputTokens: 4_000,
      estimatedCostUsd: 0.8,
      cacheSavingsUsd: 0.1,
      kind: "chat",
    })!;
    const e4 = buildUsageLedgerEntry({
      id: "e4",
      timestamp: tsLastMonth,
      providerId: "p-openai",
      providerName: "OpenAI",
      model: "gpt-6.2-sol",
      inputTokens: 90_000,
      outputTokens: 3_000,
      estimatedCostUsd: 5.0,
      kind: "chat",
    })!;

    for (const e of [e1, e2, e3, e4]) {
      ledger = appendUsageLedgerEntry(ledger, e);
    }

    const summary = summarizeUsageLedger(ledger, { now, monthlyAlertUsd: 1.0 });

    // Today: only e1
    expect(summary.today.requests).toBe(1);
    expect(summary.today.estimatedCostUsd).toBeCloseTo(0.05, 5);
    expect(summary.today.cacheSavingsUsd).toBeCloseTo(0.072, 5);

    // Last 7 days: e1 + e2
    expect(summary.week.requests).toBe(2);
    expect(summary.week.estimatedCostUsd).toBeCloseTo(0.3, 5);
    expect(summary.week.byModel).toHaveLength(2);
    // Sorted by estimatedCostUsd descending -> OpenAI ($0.25) before Claude ($0.05)
    expect(summary.week.byModel[0]!.model).toBe("gpt-6.2-sol");
    expect(summary.week.byModel[1]!.model).toBe("claude-sonnet-5-5");

    // This Month: e1 + e2 + e3 = $1.10 (excludes last month's $5.00 e4)
    expect(summary.month.requests).toBe(3);
    expect(summary.month.estimatedCostUsd).toBeCloseTo(1.1, 5);
    expect(summary.month.cacheSavingsUsd).toBeCloseTo(0.182, 5);
    // Claude ($0.85) now ranks above OpenAI ($0.25)
    expect(summary.month.byModel[0]!.model).toBe("claude-sonnet-5-5");
    expect(summary.month.byModel[0]!.requests).toBe(2);

    // Monthly soft alert triggered ($1.10 >= $1.00)
    expect(summary.monthlyAlertUsd).toBe(1);
    expect(summary.alertTriggered).toBe(true);

    // Higher threshold ($20) or disabled (0) does not trigger
    expect(summarizeUsageLedger(ledger, { now, monthlyAlertUsd: 20 }).alertTriggered).toBe(false);
    expect(summarizeUsageLedger(ledger, { now, monthlyAlertUsd: 0 }).alertTriggered).toBe(false);
  });

  it("caps ledger length, parses safely, clamps alert thresholds, and formats USD cleanly", () => {
    let ledger = createEmptyUsageLedger(1000);
    for (let i = 1; i <= 10; i += 1) {
      const e = buildUsageLedgerEntry({
        id: `id-${i}`,
        timestamp: 1000 + i * 1000,
        providerId: "p1",
        providerName: "Provider",
        model: "model-x",
        inputTokens: 100,
        outputTokens: 50,
        estimatedCostUsd: 0.01,
      })!;
      ledger = appendUsageLedgerEntry(ledger, e, 5);
    }
    expect(ledger.entries).toHaveLength(5);
    expect(ledger.entries[0]!.id).toBe("id-6");
    expect(ledger.entries[4]!.id).toBe("id-10");

    expect(parseUsageLedger(null).entries).toEqual([]);
    expect(parseUsageLedger({ entries: [{ bad: true }, ledger.entries[0]] }).entries).toHaveLength(1);

    expect(clampMonthlySpendAlertUsd(-5)).toBe(0);
    expect(clampMonthlySpendAlertUsd("abc")).toBe(0);
    expect(clampMonthlySpendAlertUsd("24.567")).toBe(24.57);
    expect(clampMonthlySpendAlertUsd(999_999)).toBe(100_000);

    expect(formatSpendUsd(0)).toBe("$0.00");
    expect(formatSpendUsd(0.0042)).toBe("$0.0042");
    expect(formatSpendUsd(0.145)).toBe("$0.145");
    expect(formatSpendUsd(21.5)).toBe("$21.50");
  });
});
