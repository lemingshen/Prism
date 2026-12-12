import { describe, expect, it, vi } from "vitest";
import {
  appendCompactionCheckpoint,
  appendNode,
  buildLlmHistoryFromPath,
  createEmptySession,
  getActivePath,
} from "../../src/core/chat/tree";
import {
  parseListModelsResponse,
  parseListModelsResponseWithMetadata,
} from "../../src/core/providers/adapters";
import {
  isLocalEndpointUrl,
  sortModelsBySotaPriority,
} from "../../src/core/providers/catalog";
import {
  classifyHttpError,
  classifyNetworkError,
  compactConversationWithProvider,
  runChatWithTools,
  streamChatCompletion,
  type FetchLike,
} from "../../src/core/providers/client";
import { detectImageMimeTypeFromBytes } from "../../src/core/providers/fileUpload";
import type {
  GeneratedFileOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  ProviderProfile,
  ToolActivityRecord,
} from "../../src/core/types";

function makeStreamResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(encoder.encode(c));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("NFR-3 Graceful Offline & Failure Modes + Native API Compaction + SOTA Sorting", () => {
  it("distinguishes offline-capable local Ollama/LM Studio endpoints from cloud APIs", () => {
    expect(isLocalEndpointUrl("http://localhost:11434/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://[::1]:8000/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://192.168.1.42:11434/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://macstudio.local:11434/v1")).toBe(true);

    expect(isLocalEndpointUrl("https://api.openai.com/v1")).toBe(false);
    expect(isLocalEndpointUrl("https://api.anthropic.com/v1")).toBe(false);
    expect(isLocalEndpointUrl("https://generativelanguage.googleapis.com/v1beta")).toBe(false);
  });

  it("classifies HTTP errors into actionable codes and recovery actions", () => {
    const authErr = classifyHttpError(401, JSON.stringify({ error: { message: "Invalid key" } }));
    expect(authErr.code).toBe("auth");
    expect(authErr.action).toBe("settings");

    const rlErr = classifyHttpError(429, "Too many requests", "12");
    expect(rlErr.code).toBe("rate_limit");
    expect(rlErr.action).toBe("retry");
    expect(rlErr.message).toContain("12s");

    const ctxErr = classifyHttpError(
      400,
      JSON.stringify({ error: { message: "This model's maximum context length is 32768 tokens." } }),
    );
    expect(ctxErr.code).toBe("context_length");
    expect(ctxErr.action).toBe("compact");

    const modErr = classifyHttpError(
      400,
      JSON.stringify({ error: { message: "Model deepseek-chat does not support image_url inputs." } }),
    );
    expect(modErr.code).toBe("unsupported_modality");
    expect(modErr.action).toBe("settings");

    const reasErr = classifyHttpError(
      400,
      JSON.stringify({ error: { message: "Unsupported parameter: reasoning_effort is not supported" } }),
    );
    expect(reasErr.code).toBe("unsupported_reasoning");
  });

  it("classifies offline cloud errors vs unreachable local Ollama/LM Studio servers", () => {
    const offlineCloud = classifyNetworkError(
      new Error("Failed to fetch"),
      "https://api.openai.com/v1/responses",
      { navigatorOnline: false },
    );
    expect(offlineCloud.code).toBe("offline");
    expect(offlineCloud.action).toBe("switch-local");
    expect(offlineCloud.message).toContain("100% offline");

    const localDown = classifyNetworkError(
      new Error("ECONNREFUSED"),
      "http://localhost:11434/v1/chat/completions",
      { navigatorOnline: false },
    );
    expect(localDown.code).toBe("network");
    expect(localDown.action).toBe("settings");
    expect(localDown.message).toContain("Ollama or LM Studio");
  });

  it("proactively blocks sending images to a non-vision model with an actionable modality error", async () => {
    const profile: ProviderProfile = {
      id: "ds-1",
      name: "DeepSeek",
      category: "other",
      apiStyle: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      capabilitiesOverride: { supportsVision: false },
    };

    const messages: LlmChatMessage[] = [
      {
        role: "user",
        parts: [
          { type: "text", text: "Explain this figure" },
          { type: "image", mimeType: "image/png", dataBase64: "iVBORw0KGgo=" },
        ],
      },
    ];

    await expect(
      runChatWithTools({
        profile,
        apiKey: "sk-test",
        messages,
        fetchImpl: vi.fn() as unknown as FetchLike,
      }),
    ).rejects.toMatchObject({
      code: "unsupported_modality",
      action: "settings",
    });
  });

  it("gracefully retries without reasoning_effort when an endpoint rejects reasoning options", async () => {
    const profile: ProviderProfile = {
      id: "custom-1",
      name: "Custom Proxy",
      category: "other",
      apiStyle: "openai",
      baseUrl: "http://localhost:11434/v1",
      model: "qwen3:8b",
      apiKeyRequired: false,
    };

    const fetchMock = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: "reasoning_effort is not supported by this model" } }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        makeStreamResponse([
          'data: {"choices":[{"delta":{"content":"Recovered answer."}}]}\n\n',
          "data: [DONE]\n\n",
        ]),
      );

    const res = await runChatWithTools({
      profile,
      apiKey: "",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      reasoningEffort: "high",
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.text).toBe("Recovered answer.");
  });

  it("prioritizes OpenAI native /responses/compact and falls back cleanly when unsupported", async () => {
    const openaiProfile: ProviderProfile = {
      id: "oa-1",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-sol",
    };

    const messages: LlmChatMessage[] = [
      { role: "user", parts: [{ type: "text", text: "Explain Eq. 3" }] },
      { role: "assistant", parts: [{ type: "text", text: "Eq. 3 defines scaled attention." }] },
    ];

    const nativeFetch = vi.fn<FetchLike>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          output: [{ type: "compaction", summary: "Native compacted state: Eq. 3 scaled attention." }],
        }),
        { status: 200 },
      ),
    );

    const nativeRes = await compactConversationWithProvider({
      profile: openaiProfile,
      apiKey: "sk-test",
      messages,
      fetchImpl: nativeFetch,
    });
    expect(nativeRes.method).toBe("native-openai");
    expect(nativeRes.summary).toContain("Native compacted state");
    expect(nativeFetch.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/responses/compact");

    // Fallback when `/responses/compact` returns 404
    const fallbackFetch = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(new Response("Not found", { status: 404 }))
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Fallback summary."}\n\n',
          'event: response.completed\ndata: {"type":"response.completed"}\n\n',
        ]),
      );

    const fallbackRes = await compactConversationWithProvider({
      profile: openaiProfile,
      apiKey: "sk-test",
      messages,
      fetchImpl: fallbackFetch,
    });
    expect(fallbackRes.method).toBe("prompt-fallback");
    expect(fallbackRes.summary).toBe("Fallback summary.");
  });

  it("prioritizes Anthropic native compact-2026-01-12 for long Claude histories (>=45k tokens) and skips it on short threads", async () => {
    const claudeProfile: ProviderProfile = {
      id: "cl-1",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-5-5",
    };

    const fetchMock = vi.fn<FetchLike>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          content: [{ type: "compaction", content: "Claude native compacted memory block." }],
        }),
        { status: 200 },
      ),
    );

    const longBody = "Transformer architecture experimental analysis. ".repeat(4_500);
    const res = await compactConversationWithProvider({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [
        { role: "user", parts: [{ type: "text", text: longBody }] },
        { role: "assistant", parts: [{ type: "text", text: "Section 2 describes the dataset." }] },
      ],
      fetchImpl: fetchMock,
    });

    expect(res.method).toBe("native-claude");
    expect(res.summary).toBe("Claude native compacted memory block.");
    const sentHeaders = (fetchMock.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    expect(sentHeaders["anthropic-beta"]).toContain("compact-2026-01-12");
    const sentBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? "{}")) as {
      context_management?: { edits?: Array<{ trigger?: { value?: number } }> };
    };
    expect(sentBody.context_management?.edits?.[0]?.trigger?.value).toBeGreaterThanOrEqual(50000);

    // Short threads (<45k tokens) skip the paid no-op Anthropic beta call and go directly to prompt-fallback
    const shortFetch = vi.fn<FetchLike>().mockResolvedValueOnce(
      makeStreamResponse([
        `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Short fallback summary." } })}\n\n`,
        `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
      ]),
    );
    const shortRes = await compactConversationWithProvider({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [
        { role: "user", parts: [{ type: "text", text: "Summarize section 2" }] },
        { role: "assistant", parts: [{ type: "text", text: "Section 2 describes the dataset." }] },
      ],
      fetchImpl: shortFetch,
    });
    expect(shortFetch).toHaveBeenCalledTimes(1);
    expect(shortRes.method).toBe("prompt-fallback");
    expect(shortRes.summary).toBe("Short fallback summary.");
  });

  it("preserves OpenAI native /responses/compact encrypted_content items for continuation", async () => {
    const openaiProfile: ProviderProfile = {
      id: "oa-enc",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-sol",
    };

    const fetchMock = vi.fn<FetchLike>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          output: [{ type: "compaction", encrypted_content: "enc_blob_v1_xyz" }],
        }),
        { status: 200 },
      ),
    );

    const res = await compactConversationWithProvider({
      profile: openaiProfile,
      apiKey: "sk-test",
      messages: [
        { role: "user", parts: [{ type: "text", text: "Long chat" }] },
        { role: "assistant", parts: [{ type: "text", text: "Detailed reply" }] },
      ],
      fetchImpl: fetchMock,
    });

    expect(res.method).toBe("native-openai");
    expect(res.opaqueCompactionPayload).toBe("enc_blob_v1_xyz");
    expect(res.summary).toContain("/v1/responses/compact");

    // Verify tree checkpoint carries opaqueCompactionPayload directly into the next /v1/responses input
    let session = createEmptySession("paper");
    const u1 = appendNode(session, {
      parentId: null,
      role: "user",
      text: "Long chat",
      now: 1,
    });
    session = u1.session;
    const a1 = appendNode(session, {
      parentId: u1.node.id,
      role: "assistant",
      text: "Detailed reply",
      now: 2,
    });
    session = a1.session;
    const c1 = appendCompactionCheckpoint(session, a1.node.id, res.summary, {
      tokensBefore: 12000,
      tokensAfter: 120,
      method: res.method,
      opaqueCompactionPayload: res.opaqueCompactionPayload,
      now: 3,
    });
    session = c1.session;
    const u2 = appendNode(session, {
      parentId: c1.checkpointNode.id,
      role: "user",
      text: "Follow-up question",
      now: 4,
    });
    session = u2.session;

    const history = buildLlmHistoryFromPath(getActivePath(session));
    const nextFetch = vi.fn<FetchLike>().mockResolvedValueOnce(
      makeStreamResponse([
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Continued!"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed"}\n\n',
      ]),
    );
    const continued = await runChatWithTools({
      profile: openaiProfile,
      apiKey: "sk-test",
      messages: history,
      fetchImpl: nextFetch,
    });
    expect(continued.text).toBe("Continued!");
    const nextBody = JSON.parse(String(nextFetch.mock.calls[0]?.[1]?.body ?? "{}")) as {
      input?: Array<{ type?: string; encrypted_content?: string }>;
    };
    expect(
      nextBody.input?.some(
        (item) => item.type === "compaction" && item.encrypted_content === "enc_blob_v1_xyz",
      ),
    ).toBe(true);
  });

  it("filters non-chat utility models and prioritizes SOTA frontier models in parseListModelsResponse", () => {
    const parsed = parseListModelsResponse(
      "openai",
      {
        data: [
          { id: "whisper-1" },
          { id: "tts-1-hd" },
          { id: "dall-e-3" },
          { id: "babbage-002" },
          { id: "gpt-5.4-mini" },
          { id: "gpt-6.2-astra" },
          { id: "gpt-6.2-sol" },
          { id: "omni-moderation-latest" },
        ],
      },
      "openai",
    );
    expect(parsed).toEqual(["gpt-6.2-astra", "gpt-6.2-sol", "gpt-5.4-mini"]);
    const sorted = sortModelsBySotaPriority(
      ["babbage-002", "gpt-5.4-mini", "gpt-6.2-astra", "whisper-1", "gpt-6.2-sol"],
      "openai",
    );
    expect(sorted[0]).toBe("gpt-6.2-astra");
    expect(sorted[1]).toBe("gpt-6.2-sol");
    expect(sorted[sorted.length - 1]).toMatch(/whisper|babbage/);

    // When endpoints include release timestamps (OpenAI `created` / Anthropic `created_at`),
    // parseListModelsResponse orders most recently released models first
    const byCreatedOpenAi = parseListModelsResponse(
      "openai",
      {
        data: [
          { id: "gpt-4o", created: 1715367049 },
          { id: "gpt-5.2", created: 1765000000 },
          { id: "gpt-5.4", created: 1775000000 },
          { id: "gpt-4.1", created: 1744000000 },
          { id: "o4-mini", created: 1745000000 },
          { id: "gpt-5.5", created: 1785000000 },
        ],
      },
      "openai",
    );
    expect(byCreatedOpenAi.slice(0, 5)).toEqual([
      "gpt-5.5",
      "gpt-5.4",
      "gpt-5.2",
      "o4-mini",
      "gpt-4.1",
    ]);

    const byCreatedAnthropic = parseListModelsResponse(
      "claude",
      {
        data: [
          { id: "claude-3-5-sonnet", created_at: "2024-10-22T00:00:00Z" },
          { id: "claude-sonnet-4-6", created_at: "2026-02-01T00:00:00Z" },
          { id: "claude-opus-5-5", created_at: "2026-10-15T00:00:00Z" },
          { id: "claude-sonnet-5-5", created_at: "2026-09-10T00:00:00Z" },
        ],
      },
      "claude",
    );
    expect(byCreatedAnthropic).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-sonnet-4-6",
      "claude-3-5-sonnet",
    ]);

    // Extracts live API-reported context windows across Google, Anthropic, OpenRouter, and vLLM schemas
    const geminiMeta = parseListModelsResponseWithMetadata(
      "google",
      {
        models: [
          {
            name: "models/gemini-3.8-flash",
            inputTokenLimit: 1_048_576,
            supportedGenerationMethods: ["generateContent"],
          },
          {
            name: "models/gemma-3-27b-it",
            inputTokenLimit: 131_072,
            supportedGenerationMethods: ["generateContent"],
          },
        ],
      },
      "google",
    );
    expect(geminiMeta.modelContextWindows).toEqual({
      "gemini-3.8-flash": 1_048_576,
      "gemma-3-27b-it": 131_072,
    });

    const openAiCompatMeta = parseListModelsResponseWithMetadata(
      "openai",
      {
        data: [
          { id: "deepseek/deepseek-flash", context_length: 1_000_000 },
          { id: "anthropic/claude-sonnet-5-5", max_input_tokens: 1_000_000 },
          { id: "local/vllm-qwen", max_model_len: 262_144 },
          { id: "gateway/nested-model", top_provider: { context_length: 500_000 } },
        ],
      },
      "other",
    );
    expect(openAiCompatMeta.modelContextWindows).toEqual({
      "deepseek/deepseek-flash": 1_000_000,
      "anthropic/claude-sonnet-5-5": 1_000_000,
      "local/vllm-qwen": 262_144,
      "gateway/nested-model": 500_000,
    });
  });

  it("sorts fetched models by release recency across families and requires an API key when configured", async () => {
    const oaiAll = parseListModelsResponse(
      "openai",
      {
        data: [
          { id: "gpt-4o", created: 1715367049 },
          { id: "gpt-4.1", created: 1744000000 },
          { id: "o3", created: 1745000000 },
          { id: "gpt-5.4", created: 1750000000 },
          { id: "gpt-5.4-mini", created: 1751000000 },
          { id: "gpt-6.1-terra", created: 1760000000 },
          { id: "gpt-6.2-sol", created: 1765000000 },
          { id: "gpt-6.2-astra", created: 1766000000 },
          { id: "whisper-1", created: 1799999999 },
          { id: "ft:gpt-4o:my-org", created: 1799999998 },
        ],
      },
      "openai",
    );
    expect(oaiAll).toEqual([
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "gpt-6.1-terra",
      "gpt-5.4-mini",
      "gpt-5.4",
      "o3",
      "gpt-4.1",
      "gpt-4o",
    ]);

    const claudeAll = parseListModelsResponse(
      "claude",
      {
        data: [
          { id: "claude-3-5-sonnet-20241022", created_at: "2024-10-22T00:00:00Z" },
          { id: "claude-3-7-sonnet-20250219", created_at: "2025-02-19T00:00:00Z" },
          { id: "claude-haiku-4-5", created_at: "2025-10-15T00:00:00Z" },
          { id: "claude-sonnet-4-6", created_at: "2026-02-17T00:00:00Z" },
          { id: "claude-opus-4-7", created_at: "2026-04-16T00:00:00Z" },
          { id: "claude-sonnet-5-5", created_at: "2026-08-01T00:00:00Z" },
          { id: "claude-opus-5-5", created_at: "2026-09-29T00:00:00Z" },
        ],
      },
      "claude",
    );
    expect(claudeAll.slice(0, 5)).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-opus-4-7",
      "claude-sonnet-4-6",
      "claude-haiku-4-5",
    ]);
    expect(claudeAll).toHaveLength(7);

    const { fetchProviderModels } = await import("../../src/core/providers/client");
    let called = false;
    const blocked = await fetchProviderModels({
      profile: {
        id: "p-no-key",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "",
        apiKeyRequired: true,
      },
      apiKey: "",
      fetchImpl: async () => {
        called = true;
        return new Response("{}", { status: 200 });
      },
    });
    expect(called).toBe(false);
    expect(blocked.ok).toBe(false);
    expect(blocked.models).toEqual([]);
  });

  it("re-fires onReasoningStart and accumulates reasoningDurationMs across interleaved thinking blocks", async () => {
    const { streamChatCompletion } = await import("../../src/core/providers/client");
    const encoder = new TextEncoder();
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const events: Array<{ delayMs: number; payload: string }> = [
      {
        delayMs: 0,
        payload:
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
      },
      {
        delayMs: 30,
        payload:
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Step 1 reasoning."}}\n\n',
      },
      {
        delayMs: 25,
        payload:
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      },
      {
        delayMs: 15,
        payload:
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Checking sources..."}}\n\n',
      },
      {
        delayMs: 20,
        payload:
          'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"thinking","thinking":""}}\n\n',
      },
      {
        delayMs: 40,
        payload:
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"thinking_delta","thinking":"Step 2 reasoning."}}\n\n',
      },
      {
        delayMs: 25,
        payload:
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}\n\n',
      },
      {
        delayMs: 15,
        payload:
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":3,"delta":{"type":"text_delta","text":" Done."}}\n\n',
      },
      {
        delayMs: 0,
        payload: 'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      },
    ];

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const ev of events) {
          if (ev.delayMs > 0) await sleep(ev.delayMs);
          controller.enqueue(encoder.encode(ev.payload));
        }
        controller.close();
      },
    });

    let reasoningStartCount = 0;
    let reasoningEndCount = 0;
    const res = await streamChatCompletion({
      profile: {
        id: "p-cl",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Analyze methodology" }] }],
      fetchImpl: async () => new Response(stream, { status: 200 }),
      callbacks: {
        onReasoningStart: () => {
          reasoningStartCount += 1;
        },
        onReasoningEnd: () => {
          reasoningEndCount += 1;
        },
      },
    });

    expect(reasoningStartCount).toBe(2);
    expect(reasoningEndCount).toBe(2);
    expect(res.reasoning).toContain("Step 1 reasoning.");
    expect(res.reasoning).toContain("Step 2 reasoning.");
    expect(res.reasoningDurationMs).toBeGreaterThanOrEqual(100);
  });

  it("accumulates reasoningDurationMs and fires start/end events across multi-step tool rounds with interim text", async () => {
    const encoder = new TextEncoder();
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const makeDelayedStream = (events: Array<{ delayMs: number; payload: string }>) =>
      new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const ev of events) {
            if (ev.delayMs > 0) await sleep(ev.delayMs);
            controller.enqueue(encoder.encode(ev.payload));
          }
          controller.close();
        },
      });

    let round = 0;
    const lifecycle: string[] = [];
    let streamedReasoning = "";

    const res = await runChatWithTools({
      profile: {
        id: "p-cl-multi",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Analyze methodology" }] }],
      tools: [
        {
          name: "read_paper_pages",
          description: "Read paper pages",
          parameters: { type: "object", properties: {} },
        },
      ],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: "Page text",
      }),
      fetchImpl: async () => {
        round += 1;
        if (round === 1) {
          return new Response(
            makeDelayedStream([
              {
                delayMs: 0,
                payload:
                  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
              },
              {
                delayMs: 60,
                payload:
                  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Round 1 thought."}}\n\n',
              },
              {
                delayMs: 50,
                payload:
                  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
              },
              {
                delayMs: 0,
                payload:
                  'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"I will read the paper first."}}\n\n',
              },
              {
                delayMs: 0,
                payload:
                  'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"tu-1","name":"read_paper_pages","input":{}}}\n\n',
              },
              {
                delayMs: 0,
                payload: 'event: message_stop\ndata: {"type":"message_stop"}\n\n',
              },
            ]),
            { status: 200 },
          );
        }
        return new Response(
          makeDelayedStream([
            {
              delayMs: 0,
              payload:
                'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
            },
            {
              delayMs: 60,
              payload:
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Round 2 thought."}}\n\n',
            },
            {
              delayMs: 50,
              payload:
                'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
            },
            {
              delayMs: 0,
              payload:
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Final analysis."}}\n\n',
            },
            {
              delayMs: 0,
              payload: 'event: message_stop\ndata: {"type":"message_stop"}\n\n',
            },
          ]),
          { status: 200 },
        );
      },
      callbacks: {
        onReasoningStart: () => lifecycle.push("start"),
        onReasoningEnd: () => lifecycle.push("end"),
        onReasoningDelta: (delta) => {
          streamedReasoning += delta;
        },
        onToolStart: () => lifecycle.push("tool"),
      },
    });

    expect(round).toBe(2);
    expect(lifecycle).toEqual(["start", "end", "tool", "start", "end"]);
    expect(streamedReasoning).toBe("Round 1 thought.\n\nRound 2 thought.");
    expect(res.reasoningDurationMs).toBeGreaterThanOrEqual(200);
  });

  it("does not impose an artificial timeout signal on long-running LLM requests while honoring manual AbortSignal", async () => {
    const { streamChatCompletion } = await import("../../src/core/providers/client");
    const observedSignals: Array<AbortSignal | null | undefined> = [];

    // 1. Without a manual AbortSignal, fetch receives no wrapper timeout signal
    await streamChatCompletion({
      profile: {
        id: "p-no-timeout",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-opus-5-5",
      },
      apiKey: "sk-ant-test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Deep max reasoning" }] }],
      reasoningEffort: "max",
      fetchImpl: async (_url, init) => {
        observedSignals.push(init?.signal);
        return makeStreamResponse([
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Done"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      },
    });
    expect(observedSignals[0]).toBeUndefined();

    // 2. With a manual AbortSignal (Stop button), the exact caller signal is forwarded
    const controller = new AbortController();
    await streamChatCompletion({
      profile: {
        id: "p-manual-abort",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-opus-5-5",
      },
      apiKey: "sk-ant-test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Stoppable request" }] }],
      signal: controller.signal,
      fetchImpl: async (_url, init) => {
        observedSignals.push(init?.signal);
        return makeStreamResponse([
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      },
    });
    expect(observedSignals[1]).toBe(controller.signal);
  });

  it("preserves exact Anthropic content block order verbatim across interleaved thinking, server web_search, redacted_thinking, and tool_use", async () => {
    const sentBodies: Array<{
      messages?: Array<{ role: string; content: Array<Record<string, unknown>> }>;
      tools?: Array<Record<string, unknown>>;
      tool_choice?: Record<string, unknown>;
    }> = [];

    let round = 0;
    const fetchMock: FetchLike = async (_url, init) => {
      round += 1;
      sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
      if (round === 1) {
        return makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"First thought."}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig_block_0"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"I will search online."}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"server_tool_use","id":"srv_1","name":"web_search","input":{}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\":\\"FedConv\\"}"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":3,"content_block":{"type":"web_search_tool_result","tool_use_id":"srv_1","content":[{"type":"web_search_result","url":"https://arxiv.org/abs/2401.00001","title":"Related Paper","encrypted_content":"enc_123"}]}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":3}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":4,"content_block":{"type":"redacted_thinking","data":"EqoB_redacted_payload"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":4}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":5,"content_block":{"type":"thinking","thinking":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":5,"delta":{"type":"signature_delta","signature":"sig_empty_block_5"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":5}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":6,"content_block":{"type":"tool_use","id":"tu_1","name":"fetch_web_url","input":{}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":6,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\":\\"heterogeneous FL\\"}"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":6}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      }
      return makeStreamResponse([
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Found related works."}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]);
    };

    const res = await runChatWithTools({
      profile: {
        id: "p-cl-interleaved",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Find related papers online" }] }],
      reasoningEffort: "max",
      maxSteps: 1,
      tools: [
        {
          name: "fetch_web_url",
          description: "Fetch web URL",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ results: [] }),
      }),
      fetchImpl: fetchMock,
    });

    expect(round).toBe(2);
    expect(res.text).toContain("Found related works.");

    // Round 2 (synthesis pass at maxSteps=1) must preserve exact block order 0..6 verbatim
    // AND retain tools + tool_choice: { type: "none" } so Anthropic validates tool_use history
    const secondReq = sentBodies[1]!;
    const assistantMsg = secondReq.messages?.[1];
    expect(assistantMsg?.role).toBe("assistant");
    expect(assistantMsg?.content.map((b) => b.type)).toEqual([
      "thinking",
      "text",
      "server_tool_use",
      "web_search_tool_result",
      "redacted_thinking",
      "thinking",
      "tool_use",
    ]);
    expect(assistantMsg?.content[0]).toEqual({
      type: "thinking",
      thinking: "First thought.",
      signature: "sig_block_0",
    });
    expect(assistantMsg?.content[2]).toMatchObject({
      type: "server_tool_use",
      id: "srv_1",
      name: "web_search",
      input: { query: "FedConv" },
    });
    expect(assistantMsg?.content[4]).toEqual({
      type: "redacted_thinking",
      data: "EqoB_redacted_payload",
    });
    expect(assistantMsg?.content[5]).toEqual({
      type: "thinking",
      thinking: "",
      signature: "sig_empty_block_5",
    });
    expect(assistantMsg?.content[6]).toMatchObject({
      type: "tool_use",
      id: "tu_1",
      name: "fetch_web_url",
      input: { query: "heterogeneous FL" },
    });
    expect(secondReq.tools?.length).toBeGreaterThan(0);
    expect(secondReq.tool_choice).toEqual({ type: "none" });
  });

  it("preserves OpenAI Responses encrypted reasoning items, Google Gemini thoughtSignatures, and DeepSeek/OpenRouter reasoning fields across multi-step tool calls", async () => {
    // 1. OpenAI Responses API (`store: false` + `include: ["reasoning.encrypted_content"]`)
    const oaiOrderedBodies: Array<{
      include?: string[];
      input?: Array<Record<string, unknown>>;
      tool_choice?: unknown;
    }> = [];
    let oaiOrdRound = 0;
    await runChatWithTools({
      profile: {
        id: "p-oai-enc2",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
      },
      apiKey: "sk-test",
      reasoningEffort: "max",
      maxSteps: 1,
      messages: [{ role: "user", parts: [{ type: "text", text: "Search related papers" }] }],
      tools: [
        {
          name: "fetch_web_url",
          description: "Fetch web URL",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({ toolCallId: call.id, name: call.name, content: "{}" }),
      fetchImpl: async (_url, init) => {
        oaiOrdRound += 1;
        oaiOrderedBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (oaiOrdRound === 1) {
          return makeStreamResponse([
            `event: response.output_item.done\ndata: ${JSON.stringify({
              type: "response.output_item.done",
              output_index: 0,
              item: {
                type: "reasoning",
                id: "rs_abc123",
                summary: [{ type: "summary_text", text: "Planning" }],
                encrypted_content: "enc_reasoning_blob_xyz",
              },
            })}\n\n`,
            `event: response.output_item.added\ndata: ${JSON.stringify({
              type: "response.output_item.added",
              output_index: 1,
              item: { type: "function_call", id: "fc_1", call_id: "call_oa_1", name: "fetch_web_url" },
            })}\n\n`,
            `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({
              type: "response.function_call_arguments.delta",
              output_index: 1,
              delta: '{"query":"FedConv"}',
            })}\n\n`,
            `event: response.output_item.done\ndata: ${JSON.stringify({
              type: "response.output_item.done",
              output_index: 1,
              item: {
                type: "function_call",
                id: "fc_1",
                call_id: "call_oa_1",
                name: "fetch_web_url",
                arguments: '{"query":"FedConv"}',
              },
            })}\n\n`,
            `event: response.completed\ndata: ${JSON.stringify({
              type: "response.completed",
              response: { usage: { input_tokens: 100, output_tokens: 40 } },
            })}\n\n`,
          ]);
        }
        return makeStreamResponse([
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"OpenAI done."}\n\n',
          'event: response.completed\ndata: {"type":"response.completed"}\n\n',
        ]);
      },
    });
    expect(oaiOrdRound).toBe(2);
    expect(oaiOrderedBodies[0]?.include).toEqual([
      "reasoning.encrypted_content",
      "code_interpreter_call.outputs",
    ]);
    expect(oaiOrderedBodies[1]?.input?.map((i) => i.type ?? i.role)).toEqual([
      "user",
      "reasoning",
      "function_call",
      "function_call_output",
    ]);
    expect(oaiOrderedBodies[1]?.input?.[1]).toMatchObject({
      type: "reasoning",
      id: "rs_abc123",
      encrypted_content: "enc_reasoning_blob_xyz",
    });
    expect(oaiOrderedBodies[1]?.tool_choice).toBe("none");

    // 2. Google Gemini (verbatim thoughtSignature across thought, codeExecution, functionCall, and empty signature part)
    const gemBodies: Array<{
      contents?: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
      toolConfig?: { functionCallingConfig?: { mode?: string } };
    }> = [];
    let gemRound = 0;
    await runChatWithTools({
      profile: {
        id: "p-gem-sig",
        name: "Google Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-pro",
      },
      apiKey: "AIza-test",
      reasoningEffort: "high",
      maxSteps: 1,
      messages: [{ role: "user", parts: [{ type: "text", text: "Search online" }] }],
      tools: [
        {
          name: "fetch_web_url",
          description: "Fetch web URL",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({ toolCallId: call.id, name: call.name, content: "{}" }),
      fetchImpl: async (_url, init) => {
        gemRound += 1;
        gemBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (gemRound === 1) {
          return makeStreamResponse([
            `data: ${JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: "Thinking ", thoughtSignature: "tsig_thought_1" },
                      {
                        functionCall: { name: "fetch_web_url", args: { query: "FedConv" } },
                        thoughtSignature: "tsig_fc_1",
                      },
                      { text: "", thoughtSignature: "tsig_trailing" },
                    ],
                  },
                },
              ],
            })}\n\n`,
          ]);
        }
        return makeStreamResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Gemini done." }] } }],
          })}\n\n`,
        ]);
      },
    });
    expect(gemRound).toBe(2);
    expect(gemBodies[1]?.contents?.[1]?.parts).toEqual([
      { thought: true, text: "Thinking ", thoughtSignature: "tsig_thought_1" },
      {
        functionCall: { name: "fetch_web_url", args: { query: "FedConv" } },
        thoughtSignature: "tsig_fc_1",
      },
      { text: "", thoughtSignature: "tsig_trailing" },
    ]);
    expect(gemBodies[1]?.toolConfig?.functionCallingConfig?.mode).toBe("NONE");

    // 3. OpenAI-Compatible Chat Completions (DeepSeek `reasoning_content` + OpenRouter `reasoning_details`)
    const orBodies: Array<{
      messages?: Array<Record<string, unknown>>;
      tool_choice?: unknown;
    }> = [];
    let orRound = 0;
    await runChatWithTools({
      profile: {
        id: "p-or-reason",
        name: "OpenRouter",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "deepseek/deepseek-r1",
      },
      apiKey: "sk-or-test",
      reasoningEffort: "high",
      maxSteps: 1,
      messages: [{ role: "user", parts: [{ type: "text", text: "Search online" }] }],
      tools: [
        {
          name: "fetch_web_url",
          description: "Fetch web URL",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({ toolCallId: call.id, name: call.name, content: "{}" }),
      fetchImpl: async (_url, init) => {
        orRound += 1;
        orBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (orRound === 1) {
          return makeStreamResponse([
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    reasoning_content: "Step 1 ",
                    reasoning_details: [{ type: "reasoning.text", id: "rd1", text: "Step 1 " }],
                  },
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    reasoning_content: "done.",
                    reasoning_details: [
                      { type: "reasoning.text", id: "rd1", text: "done.", signature: "sig_or" },
                    ],
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_or_1",
                        function: { name: "fetch_web_url", arguments: '{"query":"FedConv"}' },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
            "data: [DONE]\n\n",
          ]);
        }
        return makeStreamResponse([
          'data: {"choices":[{"delta":{"content":"OpenRouter done."}}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      },
    });
    expect(orRound).toBe(2);
    const orAssistant = orBodies[1]?.messages?.[1];
    expect(orAssistant?.reasoning_content).toBe("Step 1 done.");
    expect(orAssistant?.reasoning_details).toEqual([
      { type: "reasoning.text", id: "rd1", text: "Step 1 done.", signature: "sig_or" },
    ]);
    expect(orBodies[1]?.tool_choice).toBe("none");
  });

  it("deduplicates duplicate paper mirrors (arXiv abs/pdf, OpenReview, blogs, truncated titles) while preserving distinct papers and cited status", async () => {
    const { deduplicateWebSources } = await import("../../src/core/providers/client");
    const rawSources = [
      {
        title:
          "2010.01264 HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
        url: "https://arxiv.org/abs/2010.01264",
      },
      {
        title:
          "HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
        url: "https://openreview.net/forum?id=Tn7w1e2s0s",
      },
      {
        title:
          "HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
        url: "https://www.semanticscholar.org/paper/heterofl-1234",
      },
      {
        title:
          "PDF HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
        url: "https://arxiv.org/pdf/2010.01264",
      },
      {
        title:
          "HeteroFL: Computation And Communication Efficient Federated Learning For Heterogeneous Clients - Flower Baselines 1.42.0",
        url: "https://flower.ai/docs/baselines/heterofl.html",
      },
      {
        title:
          "Quick Review HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
        url: "https://medium.com/@ml/quick-review-heterofl",
        cited: true,
      },
      {
        title: "HeteroFL: Computation and Communication Efficient",
        url: "https://iclr.cc/virtual/2021/poster/3024",
      },
      {
        title: "FedRolex: Model-Heterogeneous Federated Learning with Rolling Sub-Model Extraction",
        url: "https://arxiv.org/abs/2212.01548",
      },
      {
        title: "Federated Learning for Heterogeneous Clients",
        url: "https://example.org/fl-heterogeneous-paper",
      },
      {
        title: "Federated Learning for Heterogeneous Clients: A Survey",
        url: "https://example.org/fl-heterogeneous-survey",
      },
    ];

    const deduped = deduplicateWebSources(rawSources);
    expect(deduped).toHaveLength(4);
    expect(deduped[0]).toEqual({
      title:
        "HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
      url: "https://arxiv.org/abs/2010.01264",
      cited: true,
    });
    expect(deduped[1]?.url).toBe("https://arxiv.org/abs/2212.01548");
    expect(deduped[2]?.url).toBe("https://example.org/fl-heterogeneous-paper");
    expect(deduped[3]?.url).toBe("https://example.org/fl-heterogeneous-survey");
  });

  it("scales Claude adaptive max_tokens for high/max effort and automatically resumes stop_reason pause_turn until final answer", async () => {
    const sentBodies: Array<{
      max_tokens?: number;
      messages?: Array<{ role: string; content: Array<Record<string, unknown>> }>;
    }> = [];
    let round = 0;

    const result = await runChatWithTools({
      profile: {
        id: "p-claude-pause",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-test",
      reasoningEffort: "max",
      enableNativeTools: true,
      maxSteps: 4,
      messages: [{ role: "user", parts: [{ type: "text", text: "Find related papers online." }] }],
      fetchImpl: async (_url, init) => {
        round += 1;
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (round === 1) {
          return makeStreamResponse([
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 0,
              content_block: { type: "thinking", thinking: "" },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: { type: "thinking_delta", thinking: "Searching for FL papers." },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: { type: "signature_delta", signature: "sig_pause_1" },
            })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 1,
              content_block: { type: "text", text: "" },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 1,
              delta: { type: "text_delta", text: "I'll search the web for related work." },
            })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 2,
              content_block: {
                type: "server_tool_use",
                id: "srvtoolu_pause_1",
                name: "web_search",
                input: { query: "HeteroFL" },
              },
            })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 3,
              content_block: {
                type: "web_search_tool_result",
                tool_use_id: "srvtoolu_pause_1",
                content: [
                  {
                    type: "web_search_result",
                    title: "2010.01264 HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
                    url: "https://arxiv.org/abs/2010.01264",
                  },
                  {
                    type: "web_search_result",
                    title: "PDF HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
                    url: "https://arxiv.org/pdf/2010.01264",
                  },
                ],
              },
            })}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({
              type: "message_delta",
              delta: { stop_reason: "pause_turn" },
              usage: { output_tokens: 450 },
            })}\n\n`,
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ]);
        }
        return makeStreamResponse([
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: {
              type: "text_delta",
              text: "1. **HeteroFL** (ICLR 2021) — width-scaled heterogeneous sub-models.",
            },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: {
              type: "citations_delta",
              citation: {
                title: "HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
                url: "https://arxiv.org/abs/2010.01264",
              },
            },
          })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 120 },
          })}\n\n`,
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      },
    });

    expect(round).toBe(2);
    expect(sentBodies[0]?.max_tokens).toBe(64000);
    // Turn 2 echoes the paused assistant content verbatim with no extra user turn
    expect(sentBodies[1]?.messages?.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(sentBodies[1]?.messages?.[1]?.content?.map((b) => b.type)).toEqual([
      "thinking",
      "text",
      "server_tool_use",
      "web_search_tool_result",
    ]);
    expect(result.text).toContain("I'll search the web for related work.");
    expect(result.text).toContain("1. **HeteroFL** (ICLR 2021)");
    // Raw arXiv abs + pdf search hits + citation deduplicate into 1 cited canonical source
    expect(result.webSources).toEqual([
      {
        title: "HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
        url: "https://arxiv.org/abs/2010.01264",
        cited: true,
      },
    ]);
  });

  it("never inserts stray paragraph breaks between consecutive text deltas on step > 0 when step 0 only invoked a tool", async () => {
    const profile: ProviderProfile = {
      id: "claude-tool-stream",
      name: "Anthropic",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4-6",
      apiKeyRequired: true,
      maxContextTokens: 200000,
    };

    let round = 0;
    const streamedDeltas: string[] = [];

    const result = await runChatWithTools({
      profile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "How many paragraphs are in the intro?" }] }],
      tools: [
        {
          name: "read_paper_pages",
          description: "Read pages",
          parameters: { type: "object", properties: { startPage: { type: "integer" } } },
        },
      ],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ pages: [{ pageNumber: 1, text: "1 INTRODUCTION\n\nPara 1.\n\nPara 2." }] }),
      }),
      callbacks: {
        onTextDelta: (delta) => streamedDeltas.push(delta),
      },
      fetchImpl: async () => {
        round += 1;
        if (round === 1) {
          // Step 0 emits ONLY a tool_use block (zero text)
          return makeStreamResponse([
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 0,
              content_block: { type: "tool_use", id: "toolu_1", name: "read_paper_pages", input: {} },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: { type: "input_json_delta", partial_json: '{"startPage":1}' },
            })}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({
              type: "message_delta",
              delta: { stop_reason: "tool_use" },
              usage: { output_tokens: 20 },
            })}\n\n`,
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ]);
        }
        // Step 1 streams a word split across chunk 1 ("ex") and chunk 2 ("act")
        return makeStreamResponse([
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "There is an ex" },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "act count of 2 paragraphs." },
          })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 15 },
          })}\n\n`,
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      },
    });

    expect(round).toBe(2);
    expect(result.text).toBe("There is an exact count of 2 paragraphs.");
    expect(streamedDeltas.join("")).toBe("There is an exact count of 2 paragraphs.");
  });

  it("does not starve multi-step workflows when interactive human-in-the-loop checkpoints pause and resume", async () => {
    const profile: ProviderProfile = {
      id: "claude-hitl-steps",
      name: "Anthropic",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4-6",
      apiKeyRequired: true,
      maxContextTokens: 200000,
    };

    const executedTools: string[] = [];
    let round = 0;

    // Even with a tiny autonomous budget (`maxSteps: 2`), a 4-step workflow that includes
    // 2 interactive human checkpoints (clarification + approval) completes all tool steps
    // automatically without forcing the user to type "continue".
    const result = await runChatWithTools({
      profile,
      apiKey: "sk-ant-test",
      maxSteps: 2,
      messages: [
        { role: "user", parts: [{ type: "text", text: "Find, confirm, import, and tag the paper." }] },
      ],
      tools: [
        { name: "discover", description: "Discover", parameters: { type: "object", properties: {} } },
        {
          name: "ask_user_questions",
          description: "Clarify",
          parameters: { type: "object", properties: {} },
        },
        { name: "import_action", description: "Import", parameters: { type: "object", properties: {} } },
        { name: "followup_action", description: "Tag", parameters: { type: "object", properties: {} } },
      ],
      executeTool: async (call) => {
        executedTools.push(call.name);
        const isInteractive = call.name === "ask_user_questions" || call.name === "import_action";
        return {
          toolCallId: call.id,
          name: call.name,
          wasInteractiveHumanStep: isInteractive,
          content: JSON.stringify({ ok: true, step: call.name }),
        };
      },
      fetchImpl: async () => {
        round += 1;
        const toolByRound: Record<number, string> = {
          1: "discover",
          2: "ask_user_questions",
          3: "import_action",
          4: "followup_action",
        };
        const toolName = toolByRound[round];
        if (toolName) {
          return makeStreamResponse([
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 0,
              content_block: { type: "tool_use", id: `tu_${round}`, name: toolName, input: {} },
            })}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({
              type: "message_delta",
              delta: { stop_reason: "tool_use" },
              usage: { output_tokens: 15 },
            })}\n\n`,
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ]);
        }
        return makeStreamResponse([
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "All four steps completed automatically." },
          })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({
            type: "message_delta",
            delta: { stop_reason: "end_turn" },
            usage: { output_tokens: 12 },
          })}\n\n`,
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      },
    });

    expect(executedTools).toEqual([
      "discover",
      "ask_user_questions",
      "import_action",
      "followup_action",
    ]);
    expect(round).toBe(5);
    expect(result.text).toBe("All four steps completed automatically.");
  });

  it("aborts stalled HTTP headers and idle SSE streams with retryable network errors while allowing keep-alive pings and emitting live phases", async () => {
    const claudeProfile: ProviderProfile = {
      id: "p-timeout-test",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-5-5",
    };

    // 1. Stalled HTTP headers exceed `firstByteTimeoutMs` -> retryable ProviderRequestError
    await expect(
      streamChatCompletion({
        profile: claudeProfile,
        apiKey: "sk-ant-test",
        messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
        firstByteTimeoutMs: 40,
        fetchImpl: (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      }),
    ).rejects.toMatchObject({
      code: "network",
      action: "retry",
    });

    // 2. Stalled SSE stream body exceeds `streamIdleTimeoutMs` -> retryable ProviderRequestError
    const stalledStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('event: ping\ndata: {"type":"ping"}\n\n'));
        // Never closes or sends more bytes
      },
    });
    await expect(
      streamChatCompletion({
        profile: claudeProfile,
        apiKey: "sk-ant-test",
        messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
        streamIdleTimeoutMs: 45,
        fetchImpl: async () => new Response(stalledStream, { status: 200 }),
      }),
    ).rejects.toMatchObject({
      code: "network",
      action: "retry",
    });

    // 3. SSE keep-alive comments reset the idle timer, and streaming tool calls emit `preparing_tools` + diagnostics
    const phases: Array<string | null> = [];
    const diagKinds: string[] = [];
    const keepAliveStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        setTimeout(() => controller.enqueue(enc.encode(": keep-alive\n\n")), 25);
        setTimeout(() => controller.enqueue(enc.encode(": keep-alive\n\n")), 50);
        setTimeout(() => {
          controller.enqueue(
            enc.encode(
              'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"list_projects","input":{}}}\n\n',
            ),
          );
          controller.enqueue(
            enc.encode('event: message_stop\ndata: {"type":"message_stop"}\n\n'),
          );
          controller.close();
        }, 75);
      },
    });
    const res = await streamChatCompletion({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "List projects" }] }],
      streamIdleTimeoutMs: 60,
      fetchImpl: async () => new Response(keepAliveStream, { status: 200 }),
      callbacks: {
        onStreamPhase: (phase) => phases.push(phase),
        onDiagnostic: (evt) => diagKinds.push(evt.kind),
      },
    });
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0]?.name).toBe("list_projects");
    expect(phases).toEqual(["connecting_model", "preparing_tools"]);
    expect(diagKinds).toEqual(["headers", "first_chunk", "step_complete"]);
  });

  it("downloads and emits inline PNG plots from Anthropic Code Execution and OpenAI Responses Code Interpreter containers", async () => {
    const samplePng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const sampleJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const samplePdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj");
    const sampleCsv = new TextEncoder().encode("Setting,pi0,XR-1\nNovel Objects,15,65\n");
    const sampleSvg = new TextEncoder().encode('<svg viewBox="0 0 100 100"><rect width="100" height="100"/></svg>');

    expect(detectImageMimeTypeFromBytes(samplePng)).toBe("image/png");
    expect(detectImageMimeTypeFromBytes(sampleJpeg)).toBe("image/jpeg");
    expect(detectImageMimeTypeFromBytes(sampleSvg)).toBe("image/svg+xml");
    expect(detectImageMimeTypeFromBytes(samplePdf, "image/png")).toBeNull();
    expect(detectImageMimeTypeFromBytes(sampleCsv, "text/csv")).toBeNull();

    // 1. Anthropic Claude `bash_code_execution_tool_result` -> downloads PNG & CSV via `/v1/files/{id}/content`, captures code & stdout
    const claudeProfile: ProviderProfile = {
      id: "p-claude-plot",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-5-5",
    };
    const claudeStreamedImages: GeneratedImageOutput[] = [];
    const claudeStreamedFiles: GeneratedFileOutput[] = [];
    const claudeActivities: ToolActivityRecord[] = [];
    const claudeFileRequests: Array<{ url: string; headers: Record<string, string> }> = [];
    const claudeRes = await streamChatCompletion({
      profile: claudeProfile,
      apiKey: "sk-ant-plot",
      messages: [{ role: "user", parts: [{ type: "text", text: "Generate a bar plot for Table 4" }] }],
      enableNativeTools: true,
      callbacks: {
        onImageOutput: (img) => claudeStreamedImages.push(img),
        onFileOutput: (file) => claudeStreamedFiles.push(file),
        onServerToolActivity: (act) => claudeActivities.push(act),
      },
      fetchImpl: async (url, init) => {
        if (url.endsWith("/messages")) {
          return makeStreamResponse([
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 0,
              content_block: {
                type: "server_tool_use",
                id: "srvtoolu_1",
                name: "bash_code_execution",
                input: {},
              },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: {
                type: "input_json_delta",
                partial_json: '{"command":"python3 plot_table4.py"}',
              },
            })}\n\n`,
            `event: content_block_stop\ndata: ${JSON.stringify({
              type: "content_block_stop",
              index: 0,
            })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 1,
              content_block: {
                type: "bash_code_execution_tool_result",
                tool_use_id: "srvtoolu_1",
                content: {
                  type: "bash_code_execution_result",
                  stdout: "Saved table4_bar.png",
                  stderr: "",
                  return_code: 0,
                  content: [
                    { type: "bash_code_execution_output", file_id: "file_plot_png_1" },
                    { type: "bash_code_execution_output", file_id: "file_data_csv_2" },
                  ],
                },
              },
            })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 2,
              content_block: { type: "text", text: "" },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 2,
              delta: { type: "text_delta", text: "Generated the bar plot for Table 4." },
            })}\n\n`,
            'event: message_stop\ndata: {"type":"message_stop"}\n\n',
          ]);
        }
        const headers = (init?.headers ?? {}) as Record<string, string>;
        claudeFileRequests.push({ url, headers });
        if (url.endsWith("/files/file_plot_png_1/content")) {
          return new Response(samplePng, {
            status: 200,
            headers: {
              "Content-Type": "application/octet-stream",
              "Content-Disposition": 'attachment; filename="table4_bar.png"',
            },
          });
        }
        if (url.endsWith("/files/file_data_csv_2/content")) {
          return new Response(sampleCsv, {
            status: 200,
            headers: { "Content-Type": "text/csv" },
          });
        }
        if (url.endsWith("/files/file_data_csv_2")) {
          return new Response(JSON.stringify({ id: "file_data_csv_2", filename: "table4_data.csv" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    expect(claudeRes.text).toBe("Generated the bar plot for Table 4.");
    expect(claudeRes.images).toHaveLength(1);
    expect(claudeRes.images[0]?.mimeType).toBe("image/png");
    expect(claudeRes.images[0]?.caption).toBe("table4_bar.png");
    expect(claudeRes.images[0]?.dataBase64.length).toBeGreaterThan(0);
    expect(claudeStreamedImages).toHaveLength(1);
    expect(claudeRes.files).toHaveLength(1);
    expect(claudeRes.files?.[0]).toMatchObject({
      name: "table4_data.csv",
      mimeType: "text/csv",
      kind: "text",
      textContent: "Setting,pi0,XR-1\nNovel Objects,15,65\n",
    });
    expect(claudeStreamedFiles).toHaveLength(1);
    expect(
      claudeActivities.some((a) => a.codeExecution?.code === "python3 plot_table4.py"),
    ).toBe(true);
    expect(
      claudeActivities.some(
        (a) => a.codeExecution?.stdout === "Saved table4_bar.png" && a.codeExecution?.exitCode === 0,
      ),
    ).toBe(true);
    expect(claudeFileRequests[0]?.headers["anthropic-beta"]).toBe("files-api-2025-04-14");
    expect(claudeFileRequests[0]?.headers["x-api-key"]).toBe("sk-ant-plot");

    // 2. OpenAI Responses API `container_file_citation` -> downloads both PNG image and `.csv` file
    const openAiProfile: ProviderProfile = {
      id: "p-oai-plot",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.4",
    };
    const oaiFetchedUrls: string[] = [];
    const oaiStreamedImages: GeneratedImageOutput[] = [];
    const oaiStreamedFiles: GeneratedFileOutput[] = [];
    const oaiRes = await streamChatCompletion({
      profile: openAiProfile,
      apiKey: "sk-oai-plot",
      messages: [{ role: "user", parts: [{ type: "text", text: "Plot Table 4" }] }],
      enableNativeTools: true,
      callbacks: {
        onImageOutput: (img) => oaiStreamedImages.push(img),
        onFileOutput: (file) => oaiStreamedFiles.push(file),
      },
      fetchImpl: async (url) => {
        if (url.endsWith("/responses")) {
          return makeStreamResponse([
            `event: response.output_text.delta\ndata: ${JSON.stringify({
              type: "response.output_text.delta",
              delta: "Here is the Table 4 bar plot.",
            })}\n\n`,
            `event: response.output_text.annotation.added\ndata: ${JSON.stringify({
              type: "response.output_text.annotation.added",
              annotation: {
                type: "container_file_citation",
                container_id: "cntr_table4",
                file_id: "cfile_bar_1",
                filename: "table4_bar.png",
              },
            })}\n\n`,
            `event: response.output_text.annotation.added\ndata: ${JSON.stringify({
              type: "response.output_text.annotation.added",
              annotation: {
                type: "container_file_citation",
                container_id: "cntr_table4",
                file_id: "cfile_raw_csv",
                filename: "table4.csv",
              },
            })}\n\n`,
            `event: response.completed\ndata: ${JSON.stringify({
              type: "response.completed",
              response: { output: [] },
            })}\n\n`,
          ]);
        }
        oaiFetchedUrls.push(url);
        if (url.endsWith("/containers/cntr_table4/files/cfile_bar_1/content")) {
          return new Response(samplePng, { status: 200, headers: { "Content-Type": "image/png" } });
        }
        if (url.endsWith("/containers/cntr_table4/files/cfile_raw_csv/content")) {
          return new Response(sampleCsv, { status: 200, headers: { "Content-Type": "text/csv" } });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    expect(oaiRes.images).toHaveLength(1);
    expect(oaiRes.images[0]?.mimeType).toBe("image/png");
    expect(oaiRes.images[0]?.caption).toBe("table4_bar.png");
    expect(oaiStreamedImages).toHaveLength(1);
    expect(oaiRes.files).toHaveLength(1);
    expect(oaiRes.files?.[0]).toMatchObject({
      name: "table4.csv",
      mimeType: "text/csv",
      kind: "text",
      textContent: "Setting,pi0,XR-1\nNovel Objects,15,65\n",
    });
    expect(oaiStreamedFiles).toHaveLength(1);
    expect(oaiFetchedUrls).toEqual([
      "https://api.openai.com/v1/containers/cntr_table4/files/cfile_bar_1/content",
      "https://api.openai.com/v1/containers/cntr_table4/files/cfile_raw_csv/content",
    ]);

    // 3. OpenAI Responses API container file listing + code_interpreter_call code/logs capture
    const fallbackImages: GeneratedImageOutput[] = [];
    const fallbackFiles: GeneratedFileOutput[] = [];
    const fallbackActivities: ToolActivityRecord[] = [];
    const samplePy = new TextEncoder().encode("import matplotlib.pyplot as plt\nprint('ok')\n");
    const oaiFallbackRes = await streamChatCompletion({
      profile: openAiProfile,
      apiKey: "sk-oai-plot",
      messages: [{ role: "user", parts: [{ type: "text", text: "Plot Table 4" }] }],
      enableNativeTools: true,
      callbacks: {
        onImageOutput: (img) => fallbackImages.push(img),
        onFileOutput: (file) => fallbackFiles.push(file),
        onServerToolActivity: (act) => fallbackActivities.push(act),
      },
      fetchImpl: async (url) => {
        if (url.endsWith("/responses")) {
          return makeStreamResponse([
            `event: response.output_item.done\ndata: ${JSON.stringify({
              type: "response.output_item.done",
              output_index: 0,
              item: {
                type: "code_interpreter_call",
                id: "ci_1",
                status: "completed",
                container_id: "cntr_uncited",
                code: "import matplotlib.pyplot as plt\nplt.savefig('chart.png')",
                outputs: [{ type: "logs", logs: "Saved chart.png" }],
              },
            })}\n\n`,
            `event: response.output_text.delta\ndata: ${JSON.stringify({
              type: "response.output_text.delta",
              delta: "Done.",
            })}\n\n`,
            `event: response.completed\ndata: ${JSON.stringify({
              type: "response.completed",
              response: { output: [] },
            })}\n\n`,
          ]);
        }
        if (url.endsWith("/containers/cntr_uncited/files")) {
          return new Response(
            JSON.stringify({
              data: [
                { id: "cfile_user_1", path: "/mnt/data/input.png", source: "user" },
                { id: "cfile_py_1", path: "/mnt/data/plot.py", source: "assistant" },
                { id: "cfile_chart_1", path: "/mnt/data/chart.png", source: "assistant" },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.endsWith("/containers/cntr_uncited/files/cfile_chart_1/content")) {
          return new Response(samplePng, { status: 200, headers: { "Content-Type": "image/png" } });
        }
        if (url.endsWith("/containers/cntr_uncited/files/cfile_py_1/content")) {
          return new Response(samplePy, { status: 200, headers: { "Content-Type": "text/x-python" } });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    expect(oaiFallbackRes.images).toHaveLength(1);
    expect(oaiFallbackRes.images[0]?.caption).toBe("chart.png");
    expect(fallbackImages).toHaveLength(1);
    expect(oaiFallbackRes.files).toHaveLength(1);
    expect(oaiFallbackRes.files?.[0]).toMatchObject({
      name: "plot.py",
      kind: "text",
      textContent: "import matplotlib.pyplot as plt\nprint('ok')\n",
    });
    expect(fallbackFiles).toHaveLength(1);
    expect(fallbackActivities[0]?.codeExecution).toMatchObject({
      language: "python",
      code: "import matplotlib.pyplot as plt\nplt.savefig('chart.png')",
      stdout: "Saved chart.png",
    });

    // 4. Google Gemini executableCode + codeExecutionResult + multiple inlineData images + non-image CSV file
    const geminiProfile: ProviderProfile = {
      id: "p-gemini-code",
      name: "Google Gemini",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-3.8-flash",
    };
    const gemImages: GeneratedImageOutput[] = [];
    const gemFiles: GeneratedFileOutput[] = [];
    const gemActivities: ToolActivityRecord[] = [];
    const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const csvBase64 = "YSxiCjEsMgo="; // "a,b\n1,2\n"
    const gemRes = await streamChatCompletion({
      profile: geminiProfile,
      apiKey: "AIzaTest",
      messages: [{ role: "user", parts: [{ type: "text", text: "Plot two charts and export CSV" }] }],
      enableNativeTools: true,
      callbacks: {
        onImageOutput: (img) => gemImages.push(img),
        onFileOutput: (file) => gemFiles.push(file),
        onServerToolActivity: (act) => gemActivities.push(act),
      },
      fetchImpl: async () =>
        makeStreamResponse([
          `data: ${JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { executableCode: { id: "g1", language: "PYTHON", code: "print('ready')" } },
                    { codeExecutionResult: { id: "g1", outcome: "OUTCOME_OK", output: "ready\n" } },
                    { inlineData: { mimeType: "image/png", data: pngBase64 } },
                    { inlineData: { mimeType: "image/png", data: pngBase64 } },
                    { inlineData: { mimeType: "text/csv", data: csvBase64 } },
                    { text: "Generated two plots and CSV data." },
                  ],
                },
              },
            ],
          })}\n\n`,
        ]),
    });

    expect(gemRes.text).toBe("Generated two plots and CSV data.");
    expect(gemRes.images).toHaveLength(2);
    expect(gemImages).toHaveLength(2);
    expect(gemRes.files).toHaveLength(1);
    expect(gemRes.files?.[0]).toMatchObject({
      mimeType: "text/csv",
      kind: "text",
      textContent: "a,b\n1,2\n",
    });
    expect(gemFiles).toHaveLength(1);
    expect(gemActivities[0]?.codeExecution).toMatchObject({
      language: "python",
      code: "print('ready')",
    });
    expect(gemActivities[1]?.codeExecution).toMatchObject({
      outcome: "OUTCOME_OK",
      stdout: "ready\n",
    });
  });

  it("classifies Gecko mid-stream `TypeError: Error in input stream` as retryable network error and auto-recovers when no visible text was emitted yet", async () => {
    const claudeProfile: ProviderProfile = {
      id: "cl-stream-drop",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-opus-5-5",
    };

    const makeDroppingReasoningStream = () => {
      const encoder = new TextEncoder();
      let sent = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(
              encoder.encode(
                'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n' +
                  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Checking PICES synchronous inference..."}}\n\n',
              ),
            );
            return;
          }
          controller.error(new TypeError("Error in input stream"));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    // 1. Direct streamChatCompletion classifies the mid-stream drop cleanly with retry action
    await expect(
      streamChatCompletion({
        profile: claudeProfile,
        apiKey: "sk-ant-test",
        messages: [{ role: "user", parts: [{ type: "text", text: "Sync or async?" }] }],
        fetchImpl: async () => makeDroppingReasoningStream(),
      }),
    ).rejects.toMatchObject({
      code: "network",
      action: "retry",
    });

    // 2. runChatWithTools auto-retries cleanly when drop happens mid-reasoning (0 visible answer text emitted)
    const resetSnapshots: string[] = [];
    const fetchRecover = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(makeDroppingReasoningStream())
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Fresh complete reasoning."}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Yes, PICES only evaluates synchronous VLA inference."}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      );

    const recovered = await runChatWithTools({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Sync or async?" }] }],
      retryBaseDelayMs: 0,
      fetchImpl: fetchRecover,
      callbacks: {
        onAttemptReset: (committed) => resetSnapshots.push(committed),
      },
    });

    expect(fetchRecover).toHaveBeenCalledTimes(2);
    expect(resetSnapshots).toEqual([""]);
    expect(recovered.reasoning).toBe("Fresh complete reasoning.");
    expect(recovered.text).toBe("Yes, PICES only evaluates synchronous VLA inference.");

    // 3. When visible answer text already started streaming before drop, do NOT duplicate/wipe — surface Retry error
    const makeDroppingAfterTextStream = () => {
      const encoder = new TextEncoder();
      let sent = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(
              encoder.encode(
                'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n' +
                  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Partial answer already shown..."}}\n\n',
              ),
            );
            return;
          }
          controller.error(new TypeError("Error in input stream"));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    const fetchPartialDrop = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(makeDroppingAfterTextStream());
    const deltas: string[] = [];

    await expect(
      runChatWithTools({
        profile: claudeProfile,
        apiKey: "sk-ant-test",
        messages: [{ role: "user", parts: [{ type: "text", text: "Sync or async?" }] }],
        retryBaseDelayMs: 0,
        fetchImpl: fetchPartialDrop,
        callbacks: {
          onTextDelta: (d) => deltas.push(d),
        },
      }),
    ).rejects.toMatchObject({
      code: "network",
      action: "retry",
    });
    expect(fetchPartialDrop).toHaveBeenCalledTimes(1);
    expect(deltas.join("")).toBe("Partial answer already shown...");
  });

  it("auto-recovers when Gecko drops a Claude stream mid-server-tool search and rolls back only uncommitted server tool IDs", async () => {
    const claudeProfile: ProviderProfile = {
      id: "cl-server-tool-drop",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-opus-5-5",
    };

    const makeDroppingServerToolStream = (srvId: string) => {
      const encoder = new TextEncoder();
      let sent = false;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(
              encoder.encode(
                'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n' +
                  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Searching VLA continuous observation papers..."}}\n\n' +
                  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n' +
                  `event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"server_tool_use","id":"${srvId}","name":"web_search","input":{"query":"VLA continuous observation action chunks"}}}\n\n`,
              ),
            );
            return;
          }
          controller.error(new TypeError("Error in input stream"));
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    const resetEvents: Array<{ reasoning: string; removeIds?: string[] }> = [];
    const fetchMock = vi
      .fn<FetchLike>()
      // Step 0 succeeds with a committed server search + client tool call
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","id":"srv-committed-0","name":"web_search","input":{"query":"initial VLA search"}}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"web_search_tool_result","tool_use_id":"srv-committed-0","content":[{"type":"web_search_result","url":"https://arxiv.org/abs/2501.00001","title":"AsyncVLA"}]}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"client-1","name":"search_academic_papers","input":{}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\":\\"VLA streaming observation\\"}"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":45}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      )
      // Step 1 attempt 1 emits thinking + a new server tool, then drops with TypeError: Error in input stream
      .mockResolvedValueOnce(makeDroppingServerToolStream("srv-abandoned-1"))
      // Step 1 attempt 2 succeeds cleanly
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Recovered synthesis."}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Several recent VLA papers feed continuous sensory updates during action chunk execution."}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":80}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      );

    const res = await runChatWithTools({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Search VLA papers thoroughly." }] }],
      tools: [
        {
          name: "search_academic_papers",
          description: "Search scholarly papers",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ papers: [{ title: "Real-Time Chunking VLA" }] }),
      }),
      retryBaseDelayMs: 0,
      fetchImpl: fetchMock,
      callbacks: {
        onAttemptReset: (committedReasoning, reset) => {
          resetEvents.push({
            reasoning: committedReasoning,
            removeIds: reset?.removeToolActivityIds,
          });
        },
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(resetEvents).toEqual([{ reasoning: "", removeIds: ["srv-abandoned-1"] }]);
    expect(res.text).toContain("Several recent VLA papers");
    expect(res.reasoning).toBe("Recovered synthesis.");
  });

  it("auto-recovers transient stream drops during both final synthesis passes (pause_turn and maxSteps exhaustion)", async () => {
    const claudeProfile: ProviderProfile = {
      id: "cl-synth-drop",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-opus-5-5",
    };

    const makeDroppingSynthStream = () => {
      const encoder = new TextEncoder();
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(
                encoder.encode(
                  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n' +
                    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Synthesizing 26 tool findings..."}}\n\n',
                ),
              );
              return;
            }
            controller.error(new TypeError("Error in input stream"));
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    };

    // 1. Post-maxSteps final synthesis pass auto-recovers
    const fetchMaxSteps = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"call-1","name":"search_academic_papers","input":{}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"query\\":\\"VLA\\"}"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      )
      .mockResolvedValueOnce(makeDroppingSynthStream())
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Final synthesized report after maxSteps."}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      );

    const maxStepRes = await runChatWithTools({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Search VLA." }] }],
      maxSteps: 1,
      tools: [
        {
          name: "search_academic_papers",
          description: "Search papers",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: '{"papers":[]}',
      }),
      retryBaseDelayMs: 0,
      fetchImpl: fetchMaxSteps,
    });
    expect(fetchMaxSteps).toHaveBeenCalledTimes(3);
    expect(maxStepRes.text).toBe("Final synthesized report after maxSteps.");

    // 2. pause_turn final synthesis pass auto-recovers
    const fetchPauseTurn = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"server_tool_use","id":"srv-p1","name":"web_search","input":{"query":"VLA"}}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"web_search_tool_result","tool_use_id":"srv-p1","content":[]}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"pause_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      )
      .mockResolvedValueOnce(makeDroppingSynthStream())
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Recovered pause_turn synthesis."}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      );

    const pauseRes = await runChatWithTools({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Search VLA." }] }],
      maxSteps: 1,
      retryBaseDelayMs: 0,
      fetchImpl: fetchPauseTurn,
    });
    expect(fetchPauseTurn).toHaveBeenCalledTimes(3);
    expect(pauseRes.text).toBe("Recovered pause_turn synthesis.");
  });

  it("treats trailing Gecko `TypeError: Error in input stream` after terminal stopReason as clean completion across Claude, OpenAI-compat, and Gemini", async () => {
    const encoder = new TextEncoder();
    const makePostStopDropResponse = (payload: string) => {
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(encoder.encode(payload));
              return;
            }
            controller.error(new TypeError("Error in input stream"));
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    };

    // 1. Claude: all blocks stopped + message_delta stop_reason arrived before trailing RST_STREAM
    const claudeRes = await streamChatCompletion({
      profile: {
        id: "cl-post-stop",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-opus-5-5",
      },
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      fetchImpl: async () =>
        makePostStopDropResponse(
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n' +
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Complete Claude answer."}}\n\n' +
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n' +
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}\n\n',
        ),
    });
    expect(claudeRes.text).toBe("Complete Claude answer.");
    expect(claudeRes.stopReason).toBe("end_turn");

    // 2. OpenAI-compatible Chat Completions: finish_reason:"stop" arrived before [DONE]
    const compatRes = await streamChatCompletion({
      profile: {
        id: "compat-post-stop",
        name: "DeepSeek",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      fetchImpl: async () =>
        makePostStopDropResponse(
          'data: {"choices":[{"delta":{"content":"Complete DeepSeek answer."},"finish_reason":"stop"}]}\n\n',
        ),
    });
    expect(compatRes.text).toBe("Complete DeepSeek answer.");
    expect(compatRes.stopReason).toBe("stop");

    // 3. Gemini: finishReason:"STOP" arrived before trailing EOF reset
    const gemRes = await streamChatCompletion({
      profile: {
        id: "gem-post-stop",
        name: "Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3-pro",
      },
      apiKey: "AIza-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      fetchImpl: async () =>
        makePostStopDropResponse(
          'data: {"candidates":[{"content":{"parts":[{"text":"Complete Gemini answer."}]},"finishReason":"STOP"}]}\n\n',
        ),
    });
    expect(gemRes.text).toBe("Complete Gemini answer.");
    expect(gemRes.stopReason).toBe("STOP");
  });

  it("classifies HTTP 408 and Cloudflare 522/524 and Anthropic SSE api_error as transient retryable errors and supports opt-in streamChatCompletion retries", async () => {
    expect(classifyHttpError(408, "Request Timeout")).toMatchObject({
      code: "network",
      statusCode: 408,
      action: "retry",
    });

    const claudeProfile: ProviderProfile = {
      id: "cl-direct-retry",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-opus-5-5",
    };

    const encoder = new TextEncoder();
    const makeDroppingJsonStream = () => {
      let sent = false;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(
                encoder.encode(
                  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n' +
                    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{\\"slides\\": ["}}\n\n',
                ),
              );
              return;
            }
            controller.error(new TypeError("Error in input stream"));
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    };

    // Headless JSON caller (no onTextDelta subscriber, e.g. Slides Studio / Extraction) retries even mid-JSON drop
    const fetchHeadless = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(new Response("Cloudflare Origin Timeout", { status: 524 }))
      .mockResolvedValueOnce(makeDroppingJsonStream())
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{\\"slides\\":[1]}"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      );

    const headlessRes = await streamChatCompletion({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Build deck JSON" }] }],
      maxTransientRetries: 2,
      retryBaseDelayMs: 0,
      fetchImpl: fetchHeadless,
    });
    expect(fetchHeadless).toHaveBeenCalledTimes(3);
    expect(headlessRes.text).toBe('{"slides":[1]}');

    // Anthropic SSE error event with `api_error` type is classified as retryable network and auto-retried
    const fetchSseApiErr = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: error\ndata: {"type":"error","error":{"type":"api_error","message":"An unexpected error occurred"}}\n\n',
        ]),
      )
      .mockResolvedValueOnce(
        makeStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Recovered from api_error."}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      );

    const sseErrRecovered = await runChatWithTools({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      retryBaseDelayMs: 0,
      fetchImpl: fetchSseApiErr,
    });
    expect(fetchSseApiErr).toHaveBeenCalledTimes(2);
    expect(sseErrRecovered.text).toBe("Recovered from api_error.");
  });

  it("recovers automatically when a reasoning model finishes thinking/tools with empty visible output and tracks accurate single-turn contextTokens", async () => {
    const geminiProfile: ProviderProfile = {
      id: "gem-4-neon",
      name: "Google Gemini",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-4-neon",
    };

    const sentBodies: Array<{
      generationConfig?: { thinkingConfig?: { thinkingLevel?: string } };
      tools?: unknown[];
      toolConfig?: { functionCallingConfig?: { mode?: string } };
    }> = [];
    let callCount = 0;

    // 1. Reproduces exact screenshot bug: Gemini executes tool calls, then emits ONLY thought parts
    //    with finishReason="STOP" and zero visible text -> Tier 1 recovery steps down reasoning to "low"
    //    and synthesizes the complete visible answer!
    const res1 = await runChatWithTools({
      profile: geminiProfile,
      apiKey: "AIza-test",
      reasoningEffort: "high",
      maxSteps: 6,
      messages: [
        { role: "user", parts: [{ type: "text", text: "Search for 3 relevant papers from the web." }] },
      ],
      tools: [
        {
          name: "search_academic_papers",
          description: "Search academic papers",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          papers: [
            { title: "FedProto: Federated Prototype Learning", year: 2022 },
            { title: "HeteroFL: Computation and Communication Efficient FL", year: 2021 },
            { title: "FedRolex: Model-Heterogeneous FL with Rolling Sub-Models", year: 2022 },
          ],
        }),
      }),
      fetchImpl: async (_url, init) => {
        callCount += 1;
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (callCount === 1) {
          return makeStreamResponse([
            `data: ${JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: "Searching for 3 related federated learning papers." },
                      {
                        functionCall: {
                          name: "search_academic_papers",
                          args: { query: "model heterogeneous federated learning" },
                        },
                        thoughtSignature: "tsig_1",
                      },
                    ],
                  },
                },
              ],
              usageMetadata: { promptTokenCount: 20_000, candidatesTokenCount: 120, thoughtsTokenCount: 800 },
            })}\n\n`,
          ]);
        }
        if (callCount === 2) {
          // Thought-only completion with zero visible prose (repro of empty bubble bug!)
          return makeStreamResponse([
            `data: ${JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      { thought: true, text: "Reviewed FedProto, HeteroFL, and FedRolex." },
                    ],
                  },
                  finishReason: "STOP",
                },
              ],
              usageMetadata: { promptTokenCount: 280_000, candidatesTokenCount: 0, thoughtsTokenCount: 7_100 },
            })}\n\n`,
          ]);
        }
        // Recovery Tier 1 returns the complete visible answer
        return makeStreamResponse([
          `data: ${JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: "Here are 3 relevant papers:\n1. **FedProto** (2022)\n2. **HeteroFL** (2021)\n3. **FedRolex** (2022)" },
                  ],
                },
                finishReason: "STOP",
              },
            ],
            usageMetadata: { promptTokenCount: 285_000, candidatesTokenCount: 90, thoughtsTokenCount: 200 },
          })}\n\n`,
        ]);
      },
    });

    expect(callCount).toBe(3);
    expect(res1.text).toContain("FedProto");
    expect(res1.text).toContain("HeteroFL");
    expect(res1.text).toContain("FedRolex");
    // Recovery Tier 1 stepped down High -> Low reasoning and set mode: "NONE"
    expect(sentBodies[2]?.generationConfig?.thinkingConfig?.thinkingLevel).toBe("low");
    expect(sentBodies[2]?.toolConfig?.functionCallingConfig?.mode).toBe("NONE");
    // Cumulative billing inputTokens reflects all 3 API calls (~585k), while single-turn
    // contextTokens reflects ONLY Step 0's base prompt (~20k) + saved reply (never 585k!).
    expect(res1.usage?.inputTokens).toBe(585_000);
    expect(res1.usage?.contextTokens).toBeGreaterThanOrEqual(20_000);
    expect(res1.usage?.contextTokens).toBeLessThan(21_000);

    // 2. If both initial step AND Tier 1 return empty text, Tier 2 flattens tool history into
    //    a pure tool-free plain-text synthesis pass and recovers cleanly!
    const tier2Bodies: Array<{ tools?: unknown[]; contents?: Array<{ parts?: Array<{ text?: string }> }> }> = [];
    let tier2Calls = 0;
    const res2 = await runChatWithTools({
      profile: geminiProfile,
      apiKey: "AIza-test",
      reasoningEffort: "high",
      messages: [{ role: "user", parts: [{ type: "text", text: "Summarize results." }] }],
      tools: [
        {
          name: "search_academic_papers",
          description: "Search papers",
          parameters: { type: "object", properties: { query: { type: "string" } } },
        },
      ],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: '{"papers":[{"title":"Exact Recovered Paper"}]}',
      }),
      fetchImpl: async (_url, init) => {
        tier2Calls += 1;
        tier2Bodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (tier2Calls === 1) {
          return makeStreamResponse([
            `data: ${JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ functionCall: { name: "search_academic_papers", args: { query: "test" } } }],
                  },
                },
              ],
            })}\n\n`,
          ]);
        }
        if (tier2Calls === 2 || tier2Calls === 3) {
          return makeStreamResponse([
            `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ thought: true, text: "Still thinking..." }] }, finishReason: "MAX_TOKENS" }],
            })}\n\n`,
          ]);
        }
        return makeStreamResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Recovered via plain-text fallback: Exact Recovered Paper." }] }, finishReason: "STOP" }],
          })}\n\n`,
        ]);
      },
    });
    expect(tier2Calls).toBe(4);
    expect(res2.text).toContain("Exact Recovered Paper");
    // Tier 2 sends zero tools and embeds gathered tool results as plain text
    expect(tier2Bodies[3]?.tools).toBeUndefined();
    expect(JSON.stringify(tier2Bodies[3]?.contents)).toContain("Exact Recovered Paper");

    // 3. If ALL recovery tiers still return empty visible text, throws a clear retryable ProviderRequestError
    await expect(
      runChatWithTools({
        profile: geminiProfile,
        apiKey: "AIza-test",
        reasoningEffort: "high",
        messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
        fetchImpl: async () =>
          makeStreamResponse([
            `data: ${JSON.stringify({
              candidates: [{ content: { parts: [{ thought: true, text: "Thinking only." }] }, finishReason: "MAX_TOKENS" }],
            })}\n\n`,
          ]),
      }),
    ).rejects.toMatchObject({
      code: "unknown",
      action: "retry",
    });

    // 4. Fallback retries cleanly even when reasoningEffort === "off" sends `reasoning_effort: "none"` and proxy rejects it
    const offBodies: Array<Record<string, unknown>> = [];
    let offCalls = 0;
    const offRes = await runChatWithTools({
      profile: {
        id: "ds-proxy-off",
        name: "DeepSeek Proxy",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-flash",
      },
      apiKey: "sk-ds",
      reasoningEffort: "off",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      fetchImpl: async (_url, init) => {
        offCalls += 1;
        offBodies.push(JSON.parse(String(init?.body ?? "{}")));
        if (offCalls === 1) {
          return new Response(
            JSON.stringify({ error: { message: "Invalid value for reasoning_effort: none is not allowed" } }),
            { status: 400 },
          );
        }
        return makeStreamResponse([
          'data: {"choices":[{"delta":{"content":"Recovered without reasoning_effort."},"finish_reason":"stop"}]}\n\n',
          "data: [DONE]\n\n",
        ]);
      },
    });
    expect(offCalls).toBe(2);
    expect(offBodies[0]?.reasoning_effort).toBe("none");
    expect(offBodies[1]?.reasoning_effort).toBeUndefined();
    expect(offRes.text).toBe("Recovered without reasoning_effort.");
  });
});
