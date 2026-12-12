import { describe, expect, it } from "vitest";
import {
  appendNode,
  createEmptySession,
  createRegenerateBranch,
  editUserMessageAsBranch,
} from "../../src/core/chat/tree";
import { buildProviderRequest } from "../../src/core/providers/adapters";
import {
  classifyHttpError,
  runChatWithTools,
  streamChatCompletion,
} from "../../src/core/providers/client";
import {
  extractRejectedSamplingFields,
  resolveEffectiveSamplingParams,
  samplingParametersToPresetId,
  samplingPresetToParameters,
  sanitizeMaxOutputTokens,
  sanitizeSamplingParameters,
  sanitizeTemperature,
  sanitizeTopP,
} from "../../src/core/sampling";
import {
  buildSecretFreeSettingsBackup,
  parseSettingsBackup,
} from "../../src/core/settingsBackup";
import type { ProviderProfile } from "../../src/core/types";

function makeProfile(overrides: Partial<ProviderProfile>): ProviderProfile {
  return {
    id: "p1",
    name: "Test Provider",
    category: "other",
    apiStyle: "openai",
    baseUrl: "https://api.example.com/v1",
    model: "gpt-4.1",
    ...overrides,
  };
}

describe("Epic 50 FR-50.1 — Sampling sanitization & provider-aware safety guards", () => {
  it("clamps and rounds temperature, topP, and maxOutputTokens cleanly", () => {
    expect(sanitizeTemperature("0.756")).toBe(0.76);
    expect(sanitizeTemperature(-1)).toBe(0);
    expect(sanitizeTemperature(5)).toBe(2);
    expect(sanitizeTemperature("")).toBeUndefined();

    expect(sanitizeTopP("0.924")).toBe(0.92);
    expect(sanitizeTopP(1.8)).toBe(1);
    expect(sanitizeTopP(-0.2)).toBe(0);

    expect(sanitizeMaxOutputTokens("4096")).toBe(4096);
    expect(sanitizeMaxOutputTokens(12)).toBe(64);
    expect(sanitizeMaxOutputTokens(999999)).toBe(256000);
    expect(sanitizeMaxOutputTokens(0)).toBeUndefined();

    expect(sanitizeSamplingParameters({ temperature: 0.2, top_p: 0.9, max_output_tokens: 2048 }))
      .toEqual({ temperature: 0.2, topP: 0.9, maxOutputTokens: 2048 });
    expect(samplingPresetToParameters("precise")).toEqual({ temperature: 0.1 });
    expect(samplingPresetToParameters("balanced")).toEqual({ temperature: 0.7 });
    expect(samplingPresetToParameters("creative")).toEqual({ temperature: 1.0 });
    expect(samplingPresetToParameters("default")).toBeUndefined();
    expect(samplingParametersToPresetId({ temperature: 0.1 })).toBe("precise");
    expect(samplingParametersToPresetId({ temperature: 0.7 })).toBe("balanced");
    expect(samplingParametersToPresetId({ temperature: 1.0 })).toBe("creative");
    expect(samplingParametersToPresetId(undefined)).toBe("default");
  });

  it("omits temperature and top_p on Anthropic when thinking is active, and enforces Claude mutual exclusion when off", () => {
    const claudeProfile = makeProfile({
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-4-6",
      temperature: 0.8,
      topP: 0.9,
      maxOutputTokens: 12000,
    });

    const thinkingReq = buildProviderRequest({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "high",
    });
    expect(thinkingReq.body.temperature).toBeUndefined();
    expect(thinkingReq.body.top_p).toBeUndefined();
    expect(thinkingReq.body.max_tokens).toBe(12000);
    expect(thinkingReq.body.thinking).toBeDefined();

    const nonThinkingReq = buildProviderRequest({
      profile: { ...claudeProfile, temperature: 1.6, topP: 0.85 },
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "off",
    });
    // Clamped to Claude's [0, 1] range and top_p dropped because Anthropic forbids specifying both
    expect(nonThinkingReq.body.temperature).toBe(1);
    expect(nonThinkingReq.body.top_p).toBeUndefined();
    expect(nonThinkingReq.body.max_tokens).toBe(12000);
  });

  it("omits temperature and top_p on OpenAI reasoning modes and allows them when GPT-5.4 reasoning is off", () => {
    const gpt54 = makeProfile({
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.4",
      temperature: 0.4,
      topP: 0.9,
      maxOutputTokens: 4096,
    });

    const highReq = buildProviderRequest({
      profile: gpt54,
      apiKey: "sk-openai-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "high",
    });
    expect(highReq.body.temperature).toBeUndefined();
    expect(highReq.body.top_p).toBeUndefined();
    expect(highReq.body.max_output_tokens).toBe(4096);

    const offReq = buildProviderRequest({
      profile: gpt54,
      apiKey: "sk-openai-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "off",
      sampling: { temperature: 0.1 },
    });
    expect(offReq.body.temperature).toBe(0.1);
    expect(offReq.body.top_p).toBe(0.9);
    expect(offReq.body.max_output_tokens).toBe(4096);

    const o3Req = buildProviderRequest({
      profile: { ...gpt54, model: "o3" },
      apiKey: "sk-openai-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "off",
    });
    expect(o3Req.body.temperature).toBeUndefined();
    expect(o3Req.body.top_p).toBeUndefined();
  });

  it("bypasses sampling during Gemini and DeepSeek thinking modes and sends them when off", () => {
    const geminiProfile = makeProfile({
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-2.5-pro",
      temperature: 0.3,
      topP: 0.85,
      maxOutputTokens: 8192,
    });

    const geminiThink = buildProviderRequest({
      profile: geminiProfile,
      apiKey: "gemini-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "medium",
    });
    const thinkGenCfg = geminiThink.body.generationConfig as Record<string, unknown>;
    expect(thinkGenCfg.temperature).toBeUndefined();
    expect(thinkGenCfg.topP).toBeUndefined();
    expect(thinkGenCfg.maxOutputTokens).toBe(8192);

    const geminiOff = buildProviderRequest({
      profile: geminiProfile,
      apiKey: "gemini-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "off",
    });
    const offGenCfg = geminiOff.body.generationConfig as Record<string, unknown>;
    expect(offGenCfg.temperature).toBe(0.3);
    expect(offGenCfg.topP).toBe(0.85);
    expect(offGenCfg.maxOutputTokens).toBe(8192);

    const deepseek = makeProfile({
      category: "other",
      apiStyle: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      temperature: 0.2,
    });
    const dsHigh = buildProviderRequest({
      profile: deepseek,
      apiKey: "ds-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "high",
    });
    expect(dsHigh.body.temperature).toBeUndefined();

    const dsOff = buildProviderRequest({
      profile: deepseek,
      apiKey: "ds-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      reasoningEffort: "off",
    });
    expect(dsOff.body.temperature).toBe(0.2);
  });

  it("classifies upstream sampling rejections and transparently retries without the rejected field", async () => {
    const err = classifyHttpError(
      400,
      JSON.stringify({
        error: { message: "Unsupported value: 'temperature' does not support 0.1 with this model." },
      }),
    );
    expect(err.code).toBe("unsupported_sampling");
    expect(extractRejectedSamplingFields(err.message)).toEqual(["temperature"]);

    const seenBodies: Array<Record<string, unknown>> = [];
    const mockFetch = async (_url: string, init?: RequestInit): Promise<Response> => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seenBodies.push(parsed);
      if (seenBodies.length === 1) {
        return new Response(
          JSON.stringify({
            error: {
              message: "Invalid parameter: temperature is not supported by this endpoint.",
            },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: "Recovered cleanly!" }, finish_reason: null }] })}`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}`,
        "data: [DONE]",
        "",
      ].join("\n\n");
      return new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    const profile = makeProfile({
      model: "custom-model",
      temperature: 0.1,
      topP: 0.9,
    });
    const res = await runChatWithTools({
      profile,
      apiKey: "test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      fetchImpl: mockFetch,
    });

    expect(res.text).toBe("Recovered cleanly!");
    expect(seenBodies).toHaveLength(2);
    expect(seenBodies[0]?.temperature).toBe(0.1);
    expect(seenBodies[0]?.top_p).toBe(0.9);
    // Only the rejected `temperature` field is stripped; `top_p` stays intact!
    expect(seenBodies[1]?.temperature).toBeUndefined();
    expect(seenBodies[1]?.top_p).toBe(0.9);

    // Also verify direct `streamChatCompletion` with `maxTransientRetries > 0` auto-strips rejected sampling
    seenBodies.length = 0;
    const directRes = await streamChatCompletion({
      profile,
      apiKey: "test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Direct" }] }],
      maxTransientRetries: 2,
      retryBaseDelayMs: 0,
      fetchImpl: mockFetch,
    });
    expect(directRes.text).toBe("Recovered cleanly!");
    expect(seenBodies).toHaveLength(2);
    expect(seenBodies[1]?.temperature).toBeUndefined();
    expect(seenBodies[1]?.top_p).toBe(0.9);
  });

  it("reports samplingBypassedByReasoning accurately for UI tooltips", () => {
    const decision = resolveEffectiveSamplingParams({
      profile: {
        category: "claude",
        model: "claude-sonnet-4-6",
        baseUrl: "https://api.anthropic.com/v1",
        temperature: 0.2,
      },
      capabilities: { thinkingStrategy: "anthropic-adaptive" },
      apiStyle: "claude",
      reasoningEffort: "high",
    });
    expect(decision.samplingBypassedByReasoning).toBe(true);
    expect(decision.reasoningDisablesSampling).toBe(true);
    expect(decision.temperature).toBeUndefined();
  });
});

describe("Epic 50 FR-50.2 & Settings Backup — Isolated turns and sampling round-trip", () => {
  it("preserves isolated flag across editUserMessageAsBranch and createRegenerateBranch", () => {
    let sess = createEmptySession("paper");
    const u = appendNode(sess, {
      parentId: null,
      role: "user",
      text: "Stateless check",
      isolated: true,
    });
    sess = u.session;
    const a = appendNode(sess, {
      parentId: u.node.id,
      role: "assistant",
      text: "Answer 1",
      isolated: true,
    });
    sess = a.session;

    const regen = createRegenerateBranch(sess, a.node.id, { model: "gpt-5.4" });
    expect(regen?.newAssistantNode.isolated).toBe(true);

    const edited = editUserMessageAsBranch(sess, u.node.id, "Stateless check v2");
    expect(edited?.newUserNode.isolated).toBe(true);
  });

  it("round-trips profile sampling defaults and excludeReferencesFromRag through secret-free backups", () => {
    const backup = buildSecretFreeSettingsBackup({
      version: "2.2.1",
      providers: [
        makeProfile({
          id: "p-sample",
          temperature: 0.3,
          topP: 0.85,
          maxOutputTokens: 4096,
        }),
      ],
      activeProviderId: "p-sample",
      taskRouting: {},
      effortByProvider: {},
      preferences: {
        storageMode: "attachment",
        fontSize: 13,
        uiFontSize: 13,
        toggleShortcut: "Mod+Shift+P",
        maxToolSteps: 6,
        showCostEstimates: true,
        autoCompactEnabled: true,
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        excludeReferencesFromRag: false,
        uiLocale: "auto",
      },
      researchPersona: {
        enabled: false,
        globalInstructions: "",
        collectionInstructions: {},
        responseLanguage: "auto",
      },
      starterPrompts: [],
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    const parsed = parseSettingsBackup(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.providers[0]?.temperature).toBe(0.3);
    expect(parsed.backup.providers[0]?.topP).toBe(0.85);
    expect(parsed.backup.providers[0]?.maxOutputTokens).toBe(4096);
    expect(parsed.backup.preferences.excludeReferencesFromRag).toBe(false);
  });
});
