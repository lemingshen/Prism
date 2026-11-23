import { describe, expect, it, vi } from "vitest";
import {
  appendCompactionCheckpoint,
  appendNode,
  buildLlmHistoryFromPath,
  createEmptySession,
  getActivePath,
} from "../../src/core/chat/tree";
import { parseListModelsResponse } from "../../src/core/providers/adapters";
import {
  isLocalEndpointUrl,
  sortModelsBySotaPriority,
} from "../../src/core/providers/catalog";
import {
  classifyHttpError,
  classifyNetworkError,
  compactConversationWithProvider,
  runChatWithTools,
  type FetchLike,
} from "../../src/core/providers/client";
import type { LlmChatMessage, ProviderProfile } from "../../src/core/types";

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

  it("prioritizes Anthropic native compact-2026-01-12 context management for Claude profiles", async () => {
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

    const res = await compactConversationWithProvider({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: [
        { role: "user", parts: [{ type: "text", text: "Summarize section 2" }] },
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
  });
});
