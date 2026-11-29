import { describe, expect, it } from "vitest";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import {
  buildImageGenerationRequest,
  parseImageGenerationResponse,
} from "../../src/core/providers/adapters";
import { resolveModelCapabilities } from "../../src/core/providers/catalog";
import {
  collectActiveModelsForRouting,
  detectImageGenerationIntent,
  detectVisualInspectionIntent,
  encodeTaskRouteValue,
  messagesContainImages,
  parseTaskRouteValue,
  resolveProviderForTask,
  selectAutoRouteForChatTurn,
} from "../../src/core/providers/routing";
import {
  buildSecretFreeSettingsBackup,
  parseSettingsBackup,
} from "../../src/core/settingsBackup";
import type { ProviderProfileSummary, TaskRoutingConfig } from "../../src/core/types";

function makeSummary(
  id: string,
  category: ProviderProfileSummary["category"],
  apiStyle: ProviderProfileSummary["apiStyle"],
  model: string,
  baseUrl: string,
  extra?: Partial<ProviderProfileSummary>,
): ProviderProfileSummary {
  return {
    id,
    name: id,
    category,
    apiStyle,
    baseUrl,
    model,
    hasApiKey: true,
    capabilities: resolveModelCapabilities(category, apiStyle, model, undefined, baseUrl),
    ...extra,
  };
}

describe("task-based model routing & smart chat auto-routing (FR-1.3)", () => {
  const deepseek = makeSummary(
    "p-ds",
    "other",
    "openai",
    "deepseek-chat",
    "https://api.deepseek.com/v1",
  );
  const claude = makeSummary(
    "p-claude",
    "claude",
    "claude",
    "claude-sonnet-4-6",
    "https://api.anthropic.com/v1",
  );
  const gemini = makeSummary(
    "p-google",
    "google",
    "google",
    "gemini-2.5-pro",
    "https://generativelanguage.googleapis.com/v1beta",
    { addedModels: ["gemini-2.5-flash-lite"] },
  );
  const openai = makeSummary(
    "p-openai",
    "openai",
    "openai",
    "gpt-5.4",
    "https://api.openai.com/v1",
  );
  const ollamaEmbed = makeSummary(
    "p-embed",
    "other",
    "openai",
    "nomic-embed-text",
    "http://localhost:11434/v1",
    { apiKeyRequired: false, hasApiKey: false },
  );

  const all = [deepseek, claude, gemini, openai, ollamaEmbed];
  const liveModels: Record<string, string[]> = {
    "p-google": [
      "gemini-3.8-pro",
      "gemini-2.5-flash",
      "gemini-2.5-flash-image",
      "imagen-4.0-generate-001",
      "gemini-embedding-001",
    ],
    "p-openai": ["gpt-5.4", "gpt-5.4-mini", "gpt-image-1.5", "text-embedding-3-small"],
    "p-claude": ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5"],
  };

  it("encodes and parses both legacy profile-only and composite provider::model route values", () => {
    expect(parseTaskRouteValue("p-claude")).toEqual({ profileId: "p-claude" });
    expect(parseTaskRouteValue("p-google::gemini-2.5-flash")).toEqual({
      profileId: "p-google",
      model: "gemini-2.5-flash",
    });
    // Preserves single colons inside Ollama model tags cleanly
    expect(parseTaskRouteValue("p-ollama::llama3.2:latest")).toEqual({
      profileId: "p-ollama",
      model: "llama3.2:latest",
    });
    expect(encodeTaskRouteValue("p-google", "gemini-2.5-flash")).toBe(
      "p-google::gemini-2.5-flash",
    );
    expect(encodeTaskRouteValue("p-claude")).toBe("p-claude");
  });

  it("resolves explicit provider::model assignments across all 5 roles including image_generation", () => {
    const routing: TaskRoutingConfig = {
      chat: "p-claude::claude-opus-4-6",
      fast: "p-google::gemini-2.5-flash",
      vision: "p-openai::gpt-5.4",
      image_generation: "p-google::gemini-2.5-flash-image",
      embedding: "p-openai::text-embedding-3-small",
    };

    const chatRes = resolveProviderForTask("chat", all, "p-ds", routing, liveModels);
    expect(chatRes.profile?.id).toBe("p-claude");
    expect(chatRes.profile?.model).toBe("claude-opus-4-6");
    expect(chatRes.source).toBe("routed");

    const fastRes = resolveProviderForTask("fast", all, "p-claude", routing, liveModels);
    expect(fastRes.profile?.id).toBe("p-google");
    expect(fastRes.profile?.model).toBe("gemini-2.5-flash");

    const imgRes = resolveProviderForTask("image_generation", all, "p-claude", routing, liveModels);
    expect(imgRes.profile?.id).toBe("p-google");
    expect(imgRes.profile?.model).toBe("gemini-2.5-flash-image");
    expect(imgRes.profile?.capabilities.supportsImageOutput).toBe(true);
    expect(imgRes.source).toBe("routed");

    const embedRes = resolveProviderForTask("embedding", all, "p-claude", routing, liveModels);
    expect(embedRes.profile?.id).toBe("p-openai");
    expect(embedRes.profile?.model).toBe("text-embedding-3-small");
    expect(embedRes.profile?.capabilities.isEmbeddingModel).toBe(true);
  });

  it("collects all active models across providers per role without injecting unfetched presets", () => {
    const imageOptions = collectActiveModelsForRouting("image_generation", all, liveModels);
    const imageValues = imageOptions.map((o) => o.value);
    expect(imageValues).toContain("p-google::gemini-2.5-flash-image");
    expect(imageValues).toContain("p-google::imagen-4.0-generate-001");
    expect(imageValues).toContain("p-openai::gpt-image-1.5");
    // Recommended dedicated image models come before non-image models
    expect(imageOptions[0]?.recommendedForRole).toBe(true);
    const claudeOpt = imageOptions.find((o) => o.value === "p-claude::claude-sonnet-4-6");
    expect(claudeOpt?.mismatchReason).toBe("no-image-gen");

    const fastOptions = collectActiveModelsForRouting("fast", all, liveModels);
    const fastValues = fastOptions.map((o) => o.value);
    expect(fastValues).toContain("p-google::gemini-2.5-flash");
    expect(fastValues).toContain("p-google::gemini-2.5-flash-lite"); // user-added model
    expect(fastValues).toContain("p-openai::gpt-5.4-mini");
    expect(fastValues).toContain("p-claude::claude-haiku-4-5");
    // Never includes embedding models in non-embedding roles
    expect(fastValues).not.toContain("p-embed::nomic-embed-text");

    const embedOptions = collectActiveModelsForRouting("embedding", all, liveModels);
    expect(embedOptions.map((o) => o.value)).toContain("p-embed::nomic-embed-text");
    expect(embedOptions.map((o) => o.value)).toContain("p-google::gemini-embedding-001");
    expect(embedOptions.map((o) => o.value)).toContain("p-openai::text-embedding-3-small");
    // Claude official API has no embedding endpoint
    expect(embedOptions.some((o) => o.profileId === "p-claude")).toBe(false);
  });

  it("falls back smartly for vision, image_generation, and embedding when routes are set to Auto", () => {
    const emptyRouting: TaskRoutingConfig = {};

    const vision = resolveProviderForTask("vision", all, "p-ds", emptyRouting, liveModels);
    expect(vision.profile?.id).toBe("p-claude");
    expect(vision.source).toBe("vision-fallback");

    const imgGen = resolveProviderForTask("image_generation", all, "p-claude", emptyRouting, liveModels);
    expect(imgGen.profile?.id).toBe("p-google");
    expect(imgGen.profile?.model).toBe("gemini-2.5-flash-image");
    expect(imgGen.source).toBe("image-gen-auto");

    const embed = resolveProviderForTask("embedding", all, "p-claude", emptyRouting, liveModels);
    expect(embed.profile?.id).toBe("p-embed");
    expect(embed.source).toBe("embedding-auto");
  });

  it("detects multimodal images, image generation requests, and figure inspection accurately", () => {
    expect(
      messagesContainImages([{ role: "user", parts: [{ type: "text", text: "hello" }] }]),
    ).toBe(false);
    expect(
      messagesContainImages([
        {
          role: "user",
          parts: [
            { type: "text", text: "What is in this figure?" },
            { type: "image", mimeType: "image/png", dataBase64: "AAAA" },
          ],
        },
      ]),
    ).toBe(true);

    expect(detectImageGenerationIntent("Generate a clean architecture diagram of this pipeline")).toBe(
      true,
    );
    expect(detectImageGenerationIntent("请画一张该论文模型架构的示意图")).toBe(true);
    expect(detectImageGenerationIntent("Explain Figure 3 in detail")).toBe(false);
    expect(detectVisualInspectionIntent("Explain Figure 3 in detail")).toBe(true);
    expect(detectVisualInspectionIntent("帮我分析一下图2的实验结果")).toBe(true);
  });

  it("automatically selects appropriate models during chat based on user intent and context", () => {
    const routing: TaskRoutingConfig = {
      fast: "p-google::gemini-2.5-flash",
      vision: "p-openai::gpt-5.4",
      image_generation: "p-google::gemini-2.5-flash-image",
    };

    // 1. Pasted image on text-only DeepSeek -> Vision route
    const visionDecision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-ds",
      routing,
      autoTaskRouting: true,
      messages: [
        {
          role: "user",
          parts: [
            { type: "text", text: "What does this plot show?" },
            { type: "image", mimeType: "image/png", dataBase64: "AAAA" },
          ],
        },
      ],
      userPromptText: "What does this plot show?",
      scope: "paper",
    });
    expect(visionDecision.role).toBe("vision");
    expect(visionDecision.profile?.id).toBe("p-openai");
    expect(visionDecision.didReroute).toBe(true);
    expect(visionDecision.reason).toBe("vision-image-input");

    // 2. Figure inspection prompt on text-only DeepSeek -> Vision route
    const figureDecision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-ds",
      routing,
      autoTaskRouting: true,
      messages: [{ role: "user", parts: [{ type: "text", text: "Inspect Figure 4 carefully" }] }],
      userPromptText: "Inspect Figure 4 carefully",
      scope: "paper",
    });
    expect(figureDecision.role).toBe("vision");
    expect(figureDecision.profile?.id).toBe("p-openai");
    expect(figureDecision.reason).toBe("vision-figure-request");

    // 3. Lightweight /translate task -> Fast route when configured
    const translateDecision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-claude",
      routing,
      autoTaskRouting: true,
      messages: [{ role: "user", parts: [{ type: "text", text: "Translate this abstract to Chinese." }] }],
      userPromptText: "Translate this abstract to Chinese.",
      attachedCommands: [{ id: "builtin-translate", kind: "skill", trigger: "/translate", label: "Translate" }],
      scope: "paper",
    });
    expect(translateDecision.role).toBe("fast");
    expect(translateDecision.profile?.id).toBe("p-google");
    expect(translateDecision.profile?.model).toBe("gemini-2.5-flash");
    expect(translateDecision.didReroute).toBe(true);
    expect(translateDecision.reason).toBe("fast-lightweight-task");

    // 4. Deep research analysis stays on primary Chat model (never downgraded!)
    const deepDecision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-claude",
      routing,
      autoTaskRouting: true,
      messages: [
        {
          role: "user",
          parts: [
            {
              type: "text",
              text: "Compare the methodology and ablation results across these papers and critique their limitations.",
            },
          ],
        },
      ],
      userPromptText:
        "Compare the methodology and ablation results across these papers and critique their limitations.",
      scope: "collection",
    });
    expect(deepDecision.role).toBe("chat");
    expect(deepDecision.profile?.id).toBe("p-claude");
    expect(deepDecision.didReroute).toBe(false);

    // 5. Image generation request on tool-capable Claude keeps Claude as orchestrator & resolves imageGenTarget
    const imageDecision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-claude",
      routing,
      autoTaskRouting: true,
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: "Draw an architecture diagram summarizing Section 3" }],
        },
      ],
      userPromptText: "Draw an architecture diagram summarizing Section 3",
      scope: "paper",
    });
    expect(imageDecision.wantsImageGeneration).toBe(true);
    expect(imageDecision.profile?.id).toBe("p-claude");
    expect(imageDecision.imageGenTarget?.id).toBe("p-google");
    expect(imageDecision.imageGenTarget?.model).toBe("gemini-2.5-flash-image");

    // 6. Long-context overflow upgrades cloud model to larger-context cloud model,
    //    but NEVER upgrades a local Ollama model to a cloud model!
    const longCtxDecision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-ds", // 128k context
      routing,
      autoTaskRouting: true,
      messages: [{ role: "user", parts: [{ type: "text", text: "Summarize the whole thesis." }] }],
      userPromptText: "Summarize the whole thesis.",
      estimatedContextTokens: 250_000,
      scope: "paper",
    });
    expect(longCtxDecision.didReroute).toBe(true);
    expect(longCtxDecision.reason).toBe("long-context-upgrade");
    expect(longCtxDecision.profile?.capabilities.contextWindow).toBeGreaterThanOrEqual(250_000);

    const localLlama = makeSummary(
      "p-local",
      "other",
      "openai",
      "llama3.2",
      "http://localhost:11434/v1",
      { apiKeyRequired: false, hasApiKey: false },
    );
    const localLongCtx = selectAutoRouteForChatTurn({
      profiles: [localLlama, gemini],
      modelsByProvider: liveModels,
      selectedProviderId: "p-local",
      routing: {},
      autoTaskRouting: true,
      messages: [{ role: "user", parts: [{ type: "text", text: "Analyze private notes." }] }],
      userPromptText: "Analyze private notes.",
      estimatedContextTokens: 250_000,
      scope: "paper",
    });
    expect(localLongCtx.profile?.id).toBe("p-local");
    expect(localLongCtx.didReroute).toBe(false);

    // 7. Turning autoTaskRouting off preserves user's selected model on lightweight tasks
    const manualTranslate = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-claude",
      routing,
      autoTaskRouting: false,
      messages: [{ role: "user", parts: [{ type: "text", text: "Translate this paragraph" }] }],
      userPromptText: "Translate this paragraph",
      attachedCommands: [{ id: "builtin-translate", kind: "skill", trigger: "/translate", label: "Translate" }],
      scope: "paper",
    });
    expect(manualTranslate.profile?.id).toBe("p-claude");
    expect(manualTranslate.didReroute).toBe(false);
  });

  it("builds and parses image generation requests across Gemini, Imagen, and OpenAI protocols", () => {
    // 1. Google Gemini native image output
    const geminiImgReq = buildImageGenerationRequest({
      profile: {
        id: "g1",
        name: "Google",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-2.5-flash-image",
      },
      apiKey: "test-key",
      prompt: "Clean diagram of transformer attention",
      aspectRatio: "16:9",
    });
    expect(geminiImgReq.protocol).toBe("google-gemini-image");
    expect(geminiImgReq.url).toContain("/models/gemini-2.5-flash-image:generateContent");
    expect((geminiImgReq.body.generationConfig as Record<string, unknown>).responseModalities).toEqual([
      "TEXT",
      "IMAGE",
    ]);
    const parsedGemini = parseImageGenerationResponse("google-gemini-image", {
      candidates: [
        {
          content: {
            parts: [
              { text: "Rendered diagram." },
              { inlineData: { mimeType: "image/png", data: "QUFBQQ==" } },
            ],
          },
        },
      ],
    });
    expect(parsedGemini.images).toHaveLength(1);
    expect(parsedGemini.images[0]?.dataBase64).toBe("QUFBQQ==");
    expect(parsedGemini.text).toBe("Rendered diagram.");

    // 2. Google Imagen `:predict`
    const imagenReq = buildImageGenerationRequest({
      profile: {
        id: "g2",
        name: "Google",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "imagen-4.0-generate-001",
      },
      apiKey: "test-key",
      prompt: "Minimalist figure",
      aspectRatio: "4:3",
    });
    expect(imagenReq.protocol).toBe("google-imagen");
    expect(imagenReq.url).toContain("/models/imagen-4.0-generate-001:predict");
    const parsedImagen = parseImageGenerationResponse("google-imagen", {
      predictions: [{ bytesBase64Encoded: "QkJCQg==", mimeType: "image/jpeg" }],
    });
    expect(parsedImagen.images[0]).toEqual({ mimeType: "image/jpeg", dataBase64: "QkJCQg==" });

    // 3. OpenAI `gpt-image-1.5` (`/images/generations` without response_format)
    const gptImgReq = buildImageGenerationRequest({
      profile: {
        id: "o1",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-image-1.5",
      },
      apiKey: "sk-test",
      prompt: "Contrastive learning schematic",
      aspectRatio: "16:9",
    });
    expect(gptImgReq.protocol).toBe("openai-images-api");
    expect(gptImgReq.url).toBe("https://api.openai.com/v1/images/generations");
    expect(gptImgReq.body.size).toBe("1536x1024");
    expect("response_format" in gptImgReq.body).toBe(false);
    const parsedOpenAi = parseImageGenerationResponse("openai-images-api", {
      data: [{ b64_json: "Q0NDQw==", revised_prompt: "A schematic diagram." }],
    });
    expect(parsedOpenAi.images[0]?.dataBase64).toBe("Q0NDQw==");
    expect(parsedOpenAi.revisedPrompt).toBe("A schematic diagram.");
  });

  it("preserves composite provider::model routes, image_generation, and autoTaskRouting in settings backup", () => {
    const backup = buildSecretFreeSettingsBackup({
      version: "1.0.0",
      providers: [gemini, openai],
      activeProviderId: openai.id,
      taskRouting: {
        chat: "p-openai::gpt-5.4",
        fast: "p-google::gemini-2.5-flash",
        image_generation: "p-google::gemini-2.5-flash-image",
      },
      effortByProvider: {},
      preferences: {
        storageMode: "attachment",
        fontSize: 13,
        uiFontSize: 13,
        toggleShortcut: "Accel+J",
        maxToolSteps: 6,
        showCostEstimates: true,
        autoCompactEnabled: true,
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        autoTaskRouting: true,
        uiLocale: "auto",
      },
      researchPersona: DEFAULT_RESEARCH_PERSONA,
      starterPrompts: [],
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    const parsed = parseSettingsBackup(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.taskRouting.chat).toBe("p-openai::gpt-5.4");
      expect(parsed.backup.taskRouting.fast).toBe("p-google::gemini-2.5-flash");
      expect(parsed.backup.taskRouting.image_generation).toBe(
        "p-google::gemini-2.5-flash-image",
      );
      expect(parsed.backup.preferences.autoTaskRouting).toBe(true);
    }
  });

  it("honors explicit Gemini Nano Banana image_generation routes even while chatting with Claude", () => {
    const decision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-claude",
      routing: {
        image_generation: "p-google::nano-banana-pro-preview",
      },
      autoTaskRouting: false,
      messages: [
        { role: "user", parts: [{ type: "text", text: "Draw an architecture blueprint of COSMO" }] },
      ],
      userPromptText: "Draw an architecture blueprint of COSMO",
      scope: "paper",
    });

    // Chat stays on Claude, while `generate_image` tool routes to Google Nano Banana
    expect(decision.profile?.id).toBe("p-claude");
    expect(decision.imageGenTarget?.id).toBe("p-google");
    expect(decision.imageGenTarget?.model).toBe("nano-banana-pro-preview");
    expect(decision.wantsImageGeneration).toBe(true);

    // Even an explicitly assigned custom/unrecognized Gemini image model ID is honored
    const customDecision = selectAutoRouteForChatTurn({
      profiles: all,
      modelsByProvider: liveModels,
      selectedProviderId: "p-claude",
      routing: {
        image_generation: "p-google::gemini-4-neon",
      },
      autoTaskRouting: true,
      messages: [{ role: "user", parts: [{ type: "text", text: "Generate a schematic" }] }],
      userPromptText: "Generate a schematic",
      scope: "paper",
    });
    expect(customDecision.imageGenTarget?.id).toBe("p-google");
    expect(customDecision.imageGenTarget?.model).toBe("gemini-4-neon");

    // Request strips optional `models/` prefix and parses snake_case `inline_data`
    const req = buildImageGenerationRequest({
      profile: { ...gemini, model: "models/nano-banana-pro-preview" },
      apiKey: "g-key",
      prompt: "COSMO blueprint",
      aspectRatio: "16:9",
    });
    expect(req.protocol).toBe("google-gemini-image");
    expect(req.url).toContain("/models/nano-banana-pro-preview:generateContent");
    expect(req.url).not.toContain("/models/models/");

    const parsedSnake = parseImageGenerationResponse("google-gemini-image", {
      candidates: [
        {
          content: {
            parts: [{ inline_data: { mime_type: "image/png", data: "QUJDRA==" } }],
          },
        },
      ],
    });
    expect(parsedSnake.images).toHaveLength(1);
    expect(parsedSnake.images[0]?.mimeType).toBe("image/png");
    expect(parsedSnake.images[0]?.dataBase64).toBe("QUJDRA==");
  });

  it("excludes hiddenModels from Model Routing options unless already assigned or primary", () => {
    const curatedOpenai = makeSummary(
      "p-openai-curated",
      "openai",
      "openai",
      "gpt-6.2-sol",
      "https://api.openai.com/v1",
      {
        addedModels: ["o3"],
        hiddenModels: ["gpt-live-1.1", "gpt-6.2-sol-healthcare"],
      },
    );
    const live = {
      "p-openai-curated": [
        "gpt-live-1.1",
        "gpt-6.2-sol",
        "gpt-6.2-sol-healthcare",
        "gpt-6.2-astra",
        "gpt-5.4-mini",
        "o3",
        "gpt-5.4",
      ],
    };

    const chatOptions = collectActiveModelsForRouting("chat", [curatedOpenai], live);
    const chatModelIds = chatOptions.map((o) => o.model);
    expect(chatModelIds).toContain("gpt-6.2-sol");
    expect(chatModelIds).toContain("gpt-6.2-astra");
    expect(chatModelIds).toContain("o3");
    expect(chatModelIds).not.toContain("gpt-live-1.1");
    expect(chatModelIds).not.toContain("gpt-6.2-sol-healthcare");
    // Does not backfill non-added older model `gpt-5.4` into the top-5 chat lineup
    expect(chatModelIds).not.toContain("gpt-5.4");

    // Still preserves an already-assigned route value even if the user later hid that model
    const assignedOptions = collectActiveModelsForRouting(
      "chat",
      [curatedOpenai],
      live,
      "p-openai-curated::gpt-live-1.1",
    );
    expect(assignedOptions.map((o) => o.model)).toContain("gpt-live-1.1");
  });
});
