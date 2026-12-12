import { describe, expect, it } from "vitest";
import {
  addModelToProviderCuration,
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  estimateUsageCostUsd,
  formatCompactModelName,
  inferModelFamilyContextWindow,
  isLikelyEmbeddingModel,
  lookupModelContextWindow,
  MAX_RECENT_FETCHED_MODELS,
  normalizeBaseUrl,
  parseModelReleaseTimestampMs,
  removeModelFromProviderCuration,
  resetProviderModelCuration,
  resolveApiStyle,
  resolveEffectiveContextTokens,
  resolveModelCapabilities,
  resolveProviderEditorModels,
  resolveSelectorModelsForProfile,
  sanitizeAddedModels,
  sanitizeHiddenModels,
  sortModelsByReleaseRecency,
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

  it("only returns fetched live chat models in the selector and never injects unfetched preset models", () => {
    // Before models have been fetched, return empty so no unverified/invalid preset names appear
    expect(
      resolveSelectorModelsForProfile(
        { category: "claude", apiStyle: "claude", model: "claude-sonnet-5-5" },
        undefined,
        6,
      ),
    ).toEqual([]);

    expect(
      resolveSelectorModelsForProfile(
        { category: "openai", apiStyle: "openai", model: "gpt-6.2-astra" },
        [],
        6,
      ),
    ).toEqual([]);

    expect(
      resolveSelectorModelsForProfile(
        { category: "google", apiStyle: "google", model: "gemini-4-argon" },
        [],
        6,
      ),
    ).toEqual([]);

    // When live fetch returns only 1 or 2 models (e.g., DeepSeek returning 2 models),
    // return strictly those fetched models with zero hardcoded preset models appended
    const deepseekLive = resolveSelectorModelsForProfile(
      {
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
      ["deepseek-chat", "deepseek-reasoner"],
      6,
    );
    expect(deepseekLive).toEqual(["deepseek-chat", "deepseek-reasoner"]);

    const singleLive = resolveSelectorModelsForProfile(
      { category: "openai", apiStyle: "openai", model: "gpt-5.4" },
      ["gpt-5.4"],
      6,
    );
    expect(singleLive).toEqual(["gpt-5.4"]);

    // Defaults to presenting at most the 5 most recently released live chat models
    const manyLive = resolveSelectorModelsForProfile(
      { category: "openai", apiStyle: "openai", model: "model-1" },
      ["model-1", "model-2", "text-embedding-3-small", "model-3", "model-4", "model-5", "model-6", "model-7"],
    );
    expect(MAX_RECENT_FETCHED_MODELS).toBe(5);
    expect(manyLive).toEqual(["model-1", "model-2", "model-3", "model-4", "model-5"]);

    // Appends any extra models explicitly added by the user in Settings (deduplicated, chat-only)
    const withAdded = resolveSelectorModelsForProfile(
      {
        category: "openai",
        apiStyle: "openai",
        model: "model-1",
        addedModels: ["model-2", "legacy-custom-1", "text-embedding-3-small", "o3-mini"],
      },
      ["model-1", "model-2", "model-3", "model-4", "model-5", "model-6"],
    );
    expect(withAdded).toEqual([
      "model-1",
      "model-2",
      "model-3",
      "model-4",
      "model-5",
      "legacy-custom-1",
      "o3-mini",
    ]);

    // Deduplicates, excludes embedding-only models, and respects explicit maxCount
    const filteredLive = resolveSelectorModelsForProfile(
      { category: "openai", apiStyle: "openai", model: "gpt-5.4" },
      ["gpt-5.4", "text-embedding-3-small", "gpt-5.4", "o3", "o4-mini"],
      2,
    );
    expect(filteredLive).toEqual(["gpt-5.4", "o3"]);
  });

  it("sorts fetched models by release timestamp descending and sanitizes addedModels", () => {
    expect(parseModelReleaseTimestampMs(1744133301)).toBe(1744133301000);
    expect(parseModelReleaseTimestampMs("2026-05-01T00:00:00Z")).toBe(Date.parse("2026-05-01T00:00:00Z"));

    const ordered = sortModelsByReleaseRecency(
      [
        { id: "older-flagship", createdAtMs: Date.parse("2025-01-01T00:00:00Z") },
        { id: "newest-1", createdAtMs: Date.parse("2026-11-01T00:00:00Z") },
        { id: "newest-3", createdAtMs: Date.parse("2026-09-01T00:00:00Z") },
        { id: "newest-2", createdAtMs: Date.parse("2026-10-01T00:00:00Z") },
      ],
      "openai",
    );
    expect(ordered).toEqual(["newest-1", "newest-2", "newest-3", "older-flagship"]);

    expect(sanitizeAddedModels(["  gpt-4.1  ", "", "gpt-4.1", "o3-mini"])).toEqual([
      "gpt-4.1",
      "o3-mini",
    ]);
    expect(sanitizeAddedModels(["   "])).toBeUndefined();
    expect(sanitizeHiddenModels(["  gpt-live-1.1 ", "", "gpt-live-1.1", "m2"])).toEqual([
      "gpt-live-1.1",
      "m2",
    ]);
    expect(sanitizeHiddenModels(["   "])).toBeUndefined();
  });

  it("lets users freely remove fetched top-5 models, add models without hijacking active selection, and restore defaults", () => {
    const live = [
      "gpt-live-1.1",
      "gpt-6.2-sol",
      "gpt-6.2-sol-healthcare",
      "gpt-6.2-astra-healthcare",
      "gpt-6.2-astra",
      "o3",
      "gpt-5.4",
    ];

    // Default uncustomized state shows latest 5 and puts remaining fetched models into availableToAddModels
    const initial = resolveProviderEditorModels(live, [], []);
    expect(initial.visibleModels).toEqual([
      "gpt-live-1.1",
      "gpt-6.2-sol",
      "gpt-6.2-sol-healthcare",
      "gpt-6.2-astra-healthcare",
      "gpt-6.2-astra",
    ]);
    expect(initial.availableToAddModels).toEqual(["o3", "gpt-5.4"]);
    expect(initial.isCustomized).toBe(false);

    // Removing unwanted fetched top-5 models hides them WITHOUT backfilling older models (`o3` does not pop in)
    let state = removeModelFromProviderCuration("gpt-live-1.1", {
      liveModels: live,
      addedModels: [],
      hiddenModels: [],
      currentModel: "gpt-6.2-sol",
    });
    expect(state.hiddenModels).toEqual(["gpt-live-1.1"]);
    expect(state.model).toBe("gpt-6.2-sol");

    state = removeModelFromProviderCuration("gpt-6.2-sol-healthcare", {
      liveModels: live,
      addedModels: state.addedModels,
      hiddenModels: state.hiddenModels,
      currentModel: state.model,
    });
    state = removeModelFromProviderCuration("gpt-6.2-astra-healthcare", {
      liveModels: live,
      addedModels: state.addedModels,
      hiddenModels: state.hiddenModels,
      currentModel: state.model,
    });

    const afterRemove = resolveProviderEditorModels(live, state.addedModels, state.hiddenModels);
    expect(afterRemove.visibleModels).toEqual(["gpt-6.2-sol", "gpt-6.2-astra"]);
    expect(afterRemove.isCustomized).toBe(true);
    // Removed fetched models return to availableToAddModels so they can be re-added anytime
    expect(afterRemove.availableToAddModels).toEqual([
      "gpt-live-1.1",
      "gpt-6.2-sol-healthcare",
      "gpt-6.2-astra-healthcare",
      "o3",
      "gpt-5.4",
    ]);

    // Adding a remaining fetched model keeps active `currentModel` intact when already set
    state = addModelToProviderCuration("o3", {
      liveModels: live,
      addedModels: state.addedModels,
      hiddenModels: state.hiddenModels,
      currentModel: state.model,
    });
    expect(state.model).toBe("gpt-6.2-sol");
    expect(state.addedModels).toEqual(["o3"]);

    // Re-adding a previously hidden top-5 model un-hides it cleanly without duplicating in addedModels
    state = addModelToProviderCuration("gpt-live-1.1", {
      liveModels: live,
      addedModels: state.addedModels,
      hiddenModels: state.hiddenModels,
      currentModel: state.model,
    });
    expect(state.hiddenModels).toEqual(["gpt-6.2-sol-healthcare", "gpt-6.2-astra-healthcare"]);
    expect(state.addedModels).toEqual(["o3"]);

    // Removing the currently active model smoothly falls back to the neighboring visible chip
    const afterRemoveActive = removeModelFromProviderCuration("gpt-6.2-sol", {
      liveModels: live,
      addedModels: state.addedModels,
      hiddenModels: state.hiddenModels,
      currentModel: "gpt-6.2-sol",
    });
    expect(afterRemoveActive.model).toBe("gpt-6.2-astra");

    // Sidebar selector honors hiddenModels without backfilling older fetched models
    const sidebarModels = resolveSelectorModelsForProfile(
      {
        category: "openai",
        apiStyle: "openai",
        model: "gpt-6.2-sol",
        addedModels: ["o3"],
        hiddenModels: ["gpt-live-1.1", "gpt-6.2-sol-healthcare", "gpt-6.2-astra-healthcare"],
      },
      live,
    );
    expect(sidebarModels).toEqual(["gpt-6.2-sol", "gpt-6.2-astra", "o3"]);

    // Reset restores default latest 5 and clears customizations
    const reset = resetProviderModelCuration(live, "");
    expect(reset).toEqual({ addedModels: [], hiddenModels: [], model: "gpt-live-1.1" });
  });

  it("matches API-accurate default context windows across DeepSeek V4/Flash, frontier families, and live API overrides", () => {
    // DeepSeek V4 / Flash / Vlash 1M generation
    const dsFlash = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-flash",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(dsFlash.contextWindow).toBe(1_000_000);
    expect(dsFlash.supportsVision).toBe(true);

    const dsVlash = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-vlash",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(dsVlash.contextWindow).toBe(1_000_000);
    expect(dsVlash.supportsVision).toBe(true);

    expect(
      resolveModelCapabilities(
        "other",
        "openai",
        "deepseek-v4-pro",
        undefined,
        "https://api.deepseek.com/v1",
      ).contextWindow,
    ).toBe(1_000_000);
    expect(
      resolveModelCapabilities(
        "other",
        "openai",
        "deepseek/deepseek-v4.1-flash-1017",
        undefined,
        "https://openrouter.ai/api/v1",
      ).contextWindow,
    ).toBe(1_000_000);
    expect(
      resolveModelCapabilities(
        "other",
        "openai",
        "deepseek-chat",
        undefined,
        "https://api.deepseek.com/v1",
      ).contextWindow,
    ).toBe(128_000);

    // Other major 2026 model families & explicit suffixes
    expect(inferModelFamilyContextWindow("anthropic/claude-sonnet-4.6")).toBe(1_000_000);
    expect(inferModelFamilyContextWindow("qwen3.8-max")).toBe(1_000_000);
    expect(inferModelFamilyContextWindow("qwen3-coder")).toBe(262_144);
    expect(inferModelFamilyContextWindow("kimi-k3")).toBe(1_048_576);
    expect(inferModelFamilyContextWindow("kimi-k2.5")).toBe(262_144);
    expect(inferModelFamilyContextWindow("moonshot-v1-32k")).toBe(32_768);
    expect(inferModelFamilyContextWindow("glm-5.3")).toBe(1_000_000);
    expect(inferModelFamilyContextWindow("glm-4.7")).toBe(200_000);
    expect(inferModelFamilyContextWindow("grok-4.20")).toBe(2_000_000);
    expect(inferModelFamilyContextWindow("grok-4.7")).toBe(500_000);
    expect(inferModelFamilyContextWindow("meta-llama/llama-4-scout")).toBe(10_000_000);
    expect(inferModelFamilyContextWindow("meta-llama/llama-4-maverick")).toBe(1_000_000);
    expect(inferModelFamilyContextWindow("custom-model-1m")).toBe(1_000_000);
    // Does not confuse parameter counts (e.g. 135m) with context window suffixes
    expect(inferModelFamilyContextWindow("smollm-135m")).toBe(128_000);

    // Precedence: explicit user override > live API-reported contextWindow > family inference
    const apiReported = resolveModelCapabilities(
      "other",
      "openai",
      "my-custom-model",
      undefined,
      "https://proxy.example/v1",
      undefined,
      512_000,
    );
    expect(apiReported.contextWindow).toBe(512_000);

    const userOverridden = resolveModelCapabilities(
      "other",
      "openai",
      "my-custom-model",
      undefined,
      "https://proxy.example/v1",
      { contextWindow: 65_536 },
      512_000,
    );
    expect(userOverridden.contextWindow).toBe(65_536);

    // Case-insensitive and `models/`-stripped lookup
    const ctxMap = { "models/gemini-3.8-flash": 1_048_576, "DeepSeek-Flash": 1_000_000 };
    expect(lookupModelContextWindow(ctxMap, "gemini-3.8-flash")).toBe(1_048_576);
    expect(lookupModelContextWindow(ctxMap, "deepseek-flash")).toBe(1_000_000);
  });

  it("enables selectable reasoning efforts across DeepSeek, OpenRouter, xAI Grok, Qwen, Kimi, GLM, MiniMax, and OpenAI/Claude-compatible proxies", () => {
    const dsFlash = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-flash",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(dsFlash.thinkingStrategy).toBe("deepseek-reasoner");
    expect(dsFlash.reasoningEfforts).toEqual(["off", "low", "high", "max"]);
    expect(dsFlash.defaultReasoningEffort).toBe("high");

    const dsV4Pro = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-v4-pro",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(dsV4Pro.reasoningEfforts).toEqual(["off", "low", "high", "max"]);
    expect(dsV4Pro.defaultReasoningEffort).toBe("high");

    const dsChat = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-chat",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(dsChat.reasoningEfforts).toEqual(["off", "low", "high", "max"]);
    expect(dsChat.defaultReasoningEffort).toBe("off");

    const dsReasoner = resolveModelCapabilities(
      "other",
      "openai",
      "deepseek-reasoner",
      undefined,
      "https://api.deepseek.com/v1",
    );
    expect(dsReasoner.thinkingStrategy).toBe("deepseek-reasoner");
    expect(dsReasoner.reasoningEfforts).toEqual(["low", "high", "max"]);
    expect(dsReasoner.defaultReasoningEffort).toBe("high");

    // DeepSeek via Anthropic-compatible endpoint
    const dsAnthropic = resolveModelCapabilities(
      "other",
      "claude",
      "deepseek-flash",
      undefined,
      "https://api.deepseek.com/anthropic",
    );
    expect(dsAnthropic.thinkingStrategy).toBe("anthropic-adaptive");
    expect(dsAnthropic.reasoningEfforts).toEqual(["off", "low", "high", "max"]);

    // OpenRouter unified reasoning across modern models
    for (const modelId of [
      "deepseek/deepseek-v4-pro",
      "deepseek/deepseek-chat",
      "x-ai/grok-4",
      "moonshotai/kimi-k2.5",
      "z-ai/glm-5",
      "minimax/minimax-m2",
      "openai/gpt-oss-120b",
    ]) {
      const caps = resolveModelCapabilities(
        "other",
        "openai",
        modelId,
        undefined,
        "https://openrouter.ai/api/v1",
      );
      expect(caps.thinkingStrategy).toBe("openrouter-reasoning");
      expect(caps.reasoningEfforts.length).toBeGreaterThanOrEqual(4);
    }

    // Direct OpenAI-compatible endpoints & vendor-prefixed proxies
    for (const [modelId, url] of [
      ["grok-4", "https://api.x.ai/v1"],
      ["grok-3-mini", "https://api.x.ai/v1"],
      ["qwen-plus", "https://dashscope.aliyuncs.com/compatible-mode/v1"],
      ["qwen3.5-max", "https://dashscope.aliyuncs.com/compatible-mode/v1"],
      ["kimi-k2.5", "https://api.moonshot.ai/v1"],
      ["glm-5", "https://open.bigmodel.cn/api/paas/v4"],
      ["minimax-m2", "https://api.minimax.io/v1"],
      ["magistral-medium", "https://api.mistral.ai/v1"],
      ["doubao-seed-1-6", "https://ark.cn-beijing.volces.com/api/v3"],
      ["openai/gpt-6.2-sol", "https://proxy.example/v1"],
      ["anthropic/claude-sonnet-5-5", "https://proxy.example/v1"],
      ["google/gemini-3.8-flash", "https://proxy.example/v1"],
      ["gpt-oss:20b", "http://localhost:11434/v1"],
    ] as const) {
      const caps = resolveModelCapabilities("other", "openai", modelId, undefined, url);
      expect(caps.thinkingStrategy).toBe("openai-effort");
      expect(caps.reasoningEfforts.length).toBeGreaterThanOrEqual(4);
    }
  });
});
