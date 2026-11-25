import { describe, expect, it } from "vitest";
import {
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  estimateUsageCostUsd,
  formatCompactModelName,
  getPresetModelsForProfile,
  isLikelyEmbeddingModel,
  normalizeBaseUrl,
  resolveApiStyle,
  resolveEffectiveContextTokens,
  resolveModelCapabilities,
  resolveSelectorModelsForProfile,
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

  it("clamps UI font size and formats concise display names for the chat composer pill", () => {
    expect(clampUiFontSize(8)).toBe(11);
    expect(clampUiFontSize(14.6)).toBe(15);
    expect(clampUiFontSize(28)).toBe(20);
    expect(clampUiFontSize(Number.NaN)).toBe(13);

    // Claude series (new and legacy formats, with snapshots and OpenRouter prefixes)
    expect(formatCompactModelName("claude-opus-5-5")).toBe("Opus 5.5");
    expect(formatCompactModelName("claude-opus-5-5-20260929")).toBe("Opus 5.5");
    expect(formatCompactModelName("anthropic/claude-sonnet-5-5")).toBe("Sonnet 5.5");
    expect(formatCompactModelName("claude-haiku-4-5")).toBe("Haiku 4.5");
    expect(formatCompactModelName("claude-fable-5-2")).toBe("Fable 5.2");
    expect(formatCompactModelName("claude-3-7-sonnet-20250219")).toBe("Sonnet 3.7");
    expect(formatCompactModelName("claude-3-5-sonnet-20241022")).toBe("Sonnet 3.5");
    expect(formatCompactModelName("claude-opus-4")).toBe("Opus 4");

    // OpenAI series
    expect(formatCompactModelName("gpt-6.2-sol")).toBe("GPT-6.2 Sol");
    expect(formatCompactModelName("openai/gpt-6.2-astra")).toBe("GPT-6.2 Astra");
    expect(formatCompactModelName("gpt-5.4-mini")).toBe("GPT-5.4 Mini");
    expect(formatCompactModelName("gpt-4o-mini")).toBe("GPT-4o Mini");
    expect(formatCompactModelName("o3")).toBe("o3");
    expect(formatCompactModelName("o4-mini")).toBe("o4-mini");

    // Google Gemini series
    expect(formatCompactModelName("models/gemini-3.8-flash")).toBe("Gemini 3.8 Flash");
    expect(formatCompactModelName("gemini-4-argon")).toBe("Gemini 4 Argon");
    expect(formatCompactModelName("gemini-3.5-flash-lite")).toBe("Gemini 3.5 Flash-Lite");
    expect(formatCompactModelName("gemini-3.1-pro-preview")).toBe("Gemini 3.1 Pro");

    // DeepSeek, Ollama, OpenRouter & generic models
    expect(formatCompactModelName("deepseek/deepseek-reasoner")).toBe("DeepSeek Reasoner");
    expect(formatCompactModelName("deepseek-r1:8b")).toBe("DeepSeek R1 8B");
    expect(formatCompactModelName("qwen3:8b")).toBe("Qwen 3 8B");
    expect(formatCompactModelName("meta-llama/llama-3.3-70b-instruct:free")).toBe("Llama 3.3 70B");
    expect(formatCompactModelName("local-model")).toBe("Local Model");

    // Defaults to each model's full supported context window unless explicitly capped
    expect(resolveEffectiveContextTokens(undefined, 1_050_000)).toBe(1_050_000);
    expect(resolveEffectiveContextTokens(0, 1_000_000)).toBe(1_000_000);
    expect(resolveEffectiveContextTokens(64_000, 1_000_000)).toBe(64_000);
    expect(resolveModelCapabilities("claude", "claude", "claude-sonnet-4-6").contextWindow).toBe(
      1_000_000,
    );
    expect(resolveModelCapabilities("openai", "openai", "gpt-4.1").contextWindow).toBe(1_047_576);
    expect(
      resolveModelCapabilities(
        "other",
        "openai",
        "google/gemini-3.8-flash",
        undefined,
        "https://openrouter.ai/api/v1",
      ).contextWindow,
    ).toBe(1_048_576);

    // Tool calling enabled by default for all tool-capable models across all 4 categories
    expect(resolveModelCapabilities("openai", "openai", "gpt-5.4").supportsTools).toBe(true);
    expect(resolveModelCapabilities("openai", "openai", "o3").supportsTools).toBe(true);
    expect(resolveModelCapabilities("openai", "openai", "o1-mini").supportsTools).toBe(false);
    expect(resolveModelCapabilities("openai", "openai", "whisper-1").supportsTools).toBe(false);
    expect(resolveModelCapabilities("claude", "claude", "claude-opus-5-5").supportsTools).toBe(true);
    expect(resolveModelCapabilities("google", "google", "gemini-3.8-flash").supportsTools).toBe(true);
    expect(resolveModelCapabilities("google", "google", "gemini-3.1-flash-image").supportsTools).toBe(
      false,
    );
    expect(resolveModelCapabilities("other", "openai", "qwen3:8b").supportsTools).toBe(true);
    expect(resolveModelCapabilities("other", "openai", "nomic-embed-text").supportsTools).toBe(
      false,
    );
  });

  it("provides multi-model lineups for all four model families in the selector with live-model preference and fallback", () => {
    // Built-in presets exist for all four families (OpenAI, Claude, Google, Others/DeepSeek)
    expect(getPresetModelsForProfile("openai", "openai").length).toBeGreaterThan(4);
    expect(getPresetModelsForProfile("claude", "claude").length).toBeGreaterThan(4);
    expect(getPresetModelsForProfile("google", "google").length).toBeGreaterThan(4);
    expect(
      getPresetModelsForProfile("other", "openai", "https://api.deepseek.com/v1"),
    ).toEqual(["deepseek-chat", "deepseek-reasoner"]);

    // When live fetch hasn't populated models yet, official families still expose up to 6 chat models (no embeddings)
    const claudeFallback = resolveSelectorModelsForProfile(
      { category: "claude", apiStyle: "claude", model: "claude-sonnet-5-5" },
      undefined,
      6,
    );
    expect(claudeFallback).toHaveLength(6);
    expect(claudeFallback).toContain("claude-opus-5-5");
    expect(claudeFallback).toContain("claude-sonnet-5-5");
    expect(claudeFallback).toContain("claude-haiku-5-5");

    const openaiFallback = resolveSelectorModelsForProfile(
      { category: "openai", apiStyle: "openai", model: "gpt-6.2-astra" },
      [],
      6,
    );
    expect(openaiFallback).toHaveLength(6);
    expect(openaiFallback).toContain("gpt-6.2-astra");
    expect(openaiFallback).toContain("gpt-6.2-sol");
    expect(openaiFallback.some((m) => /embed/i.test(m))).toBe(false);

    const googleFallback = resolveSelectorModelsForProfile(
      { category: "google", apiStyle: "google", model: "gemini-4-argon" },
      [],
      6,
    );
    expect(googleFallback).toHaveLength(6);
    expect(googleFallback).toContain("gemini-4-argon");
    expect(googleFallback).toContain("gemini-3.8-flash");
    expect(googleFallback.some((m) => /embed/i.test(m))).toBe(false);

    // When live fetch returns >= 2 models (e.g., DeepSeek live endpoints), prefer live models directly
    const deepseekLive = resolveSelectorModelsForProfile(
      {
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-flash",
      },
      ["deepseek-v4-pro", "deepseek-flash"],
      6,
    );
    expect(deepseekLive).toEqual(["deepseek-v4-pro", "deepseek-flash"]);

    // Active custom/older model is always preserved inside the selector chips
    const activePreserved = resolveSelectorModelsForProfile(
      { category: "claude", apiStyle: "claude", model: "claude-haiku-4-5" },
      undefined,
      4,
    );
    expect(activePreserved).toHaveLength(4);
    expect(activePreserved).toContain("claude-haiku-4-5");
  });
});
