import { describe, expect, it } from "vitest";
import {
  clampFontSize,
  clampMaxToolSteps,
  estimateUsageCostUsd,
  isLikelyEmbeddingModel,
  normalizeBaseUrl,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../../src/core/providers/catalog";

describe("provider catalog & model capabilities (4-category model)", () => {
  it("resolves API wire style across OpenAI, Claude, Google, and Others", () => {
    expect(resolveApiStyle("openai")).toBe("openai");
    expect(resolveApiStyle("claude")).toBe("claude");
    expect(resolveApiStyle("google")).toBe("google");
    expect(resolveApiStyle("other", "openai")).toBe("openai");
    expect(resolveApiStyle("other", "claude")).toBe("claude");
  });

  it("enables tool calling across all four provider categories and detects latest 2026 reasoning effort", () => {
    const opus55 = resolveModelCapabilities("claude", "claude", "claude-opus-5-5");
    expect(opus55.supportsTools).toBe(true);
    expect(opus55.contextWindow).toBe(1_000_000);
    expect(opus55.thinkingStrategy).toBe("anthropic-adaptive");
    expect(opus55.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"]);

    const sonnet55 = resolveModelCapabilities("claude", "claude", "claude-sonnet-5-5");
    expect(sonnet55.contextWindow).toBe(1_000_000);
    expect(sonnet55.defaultReasoningEffort).toBe("high");
    expect(sonnet55.reasoningEfforts).toContain("max");

    const claudeProxy = resolveModelCapabilities("other", "claude", "claude-fable-5-2");
    expect(claudeProxy.supportsTools).toBe(true);
    expect(claudeProxy.thinkingStrategy).toBe("anthropic-adaptive");
    expect(claudeProxy.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"]);

    const gpt62 = resolveModelCapabilities("openai", "openai", "gpt-6.2-astra");
    expect(gpt62.supportsTools).toBe(true);
    expect(gpt62.contextWindow).toBe(1_050_000);
    expect(gpt62.thinkingStrategy).toBe("openai-effort");
    expect(gpt62.reasoningEfforts).toEqual(["low", "medium", "high", "xhigh", "max"]);

    const gemini4 = resolveModelCapabilities("google", "google", "gemini-4-argon");
    expect(gemini4.supportsTools).toBe(true);
    expect(gemini4.thinkingStrategy).toBe("gemini-level");
    expect(gemini4.reasoningEfforts).toEqual(["low", "medium", "high"]);

    const gemini38 = resolveModelCapabilities("google", "google", "gemini-3.8-flash");
    expect(gemini38.supportsTools).toBe(true);
    expect(gemini38.thinkingStrategy).toBe("gemini-level");
    expect(gemini38.reasoningEfforts).toEqual(["low", "medium", "high"]);

    const gemini35Lite = resolveModelCapabilities("google", "google", "gemini-3.5-flash-lite");
    expect(gemini35Lite.reasoningEfforts).toEqual(["minimal", "low", "medium", "high"]);

    const gemini36 = resolveModelCapabilities("google", "google", "gemini-3.6-flash");
    expect(gemini36.reasoningEfforts).toEqual(["minimal", "low", "medium", "high"]);

    const deepseek = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-reasoner",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(deepseek.supportsTools).toBe(true);
    expect(deepseek.thinkingStrategy).toBe("deepseek-reasoner");
  });

  it("clamps font size, honors reasoning overrides, and estimates costs", () => {
    expect(clampFontSize(9)).toBe(11);
    expect(clampFontSize(15.4)).toBe(15);
    expect(clampFontSize(30)).toBe(20);
    expect(clampFontSize(Number.NaN)).toBe(13);

    const custom = resolveModelCapabilities("other", "openai", "local-model", [
      "off",
      "low",
      "high",
    ]);
    expect(custom.thinkingStrategy).toBe("openai-effort");
    expect(custom.reasoningEfforts).toEqual(["off", "low", "high"]);

    const sonnetCaps = resolveModelCapabilities("claude", "claude", "claude-sonnet-5-5");
    expect(estimateUsageCostUsd(sonnetCaps, 1000, 500)).toBeCloseTo(0.007, 5);
    // First-party providers always resolve to their official API endpoint regardless of custom input
    expect(normalizeBaseUrl("https://custom.ignored.example/v1///", "openai")).toBe(
      "https://api.openai.com/v1",
    );
    expect(normalizeBaseUrl("https://custom.ignored.example/v1", "claude")).toBe(
      "https://api.anthropic.com/v1",
    );
    expect(normalizeBaseUrl("", "google")).toBe(
      "https://generativelanguage.googleapis.com/v1beta",
    );
    // "Others" preserves user-specified Base URL
    expect(normalizeBaseUrl("https://api.deepseek.com/v1///", "other")).toBe(
      "https://api.deepseek.com/v1",
    );
  });

  it("supports user-editable capability overrides, embedding detection, GPT-5 tiers, and tool step clamps", () => {
    expect(clampMaxToolSteps(0)).toBe(1);
    expect(clampMaxToolSteps(6)).toBe(6);
    expect(clampMaxToolSteps(99)).toBe(15);

    expect(isLikelyEmbeddingModel("nomic-embed-text")).toBe(true);
    expect(isLikelyEmbeddingModel("bge-m3")).toBe(true);
    expect(isLikelyEmbeddingModel("text-embedding-3-small")).toBe(true);
    expect(isLikelyEmbeddingModel("gemini-embedding-2")).toBe(true);
    expect(isLikelyEmbeddingModel("gpt-6.2-sol")).toBe(false);

    const gpt5Mini = resolveModelCapabilities("openai", "openai", "gpt-5-mini");
    expect(gpt5Mini.reasoningEfforts).toEqual(["minimal", "low", "medium", "high"]);

    const overridden = resolveModelCapabilities(
      "other",
      "openai",
      "my-local-vllm",
      undefined,
      "http://localhost:8000/v1",
      {
        contextWindow: 65536,
        supportsVision: true,
        supportsImageOutput: true,
        supportsTools: false,
      },
    );
    expect(overridden.contextWindow).toBe(65536);
    expect(overridden.supportsVision).toBe(true);
    expect(overridden.supportsImageOutput).toBe(true);
    expect(overridden.supportsTools).toBe(false);
  });
});
