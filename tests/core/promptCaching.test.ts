import { describe, expect, it } from "vitest";
import {
  buildProviderRequest,
  parseProviderSseEvent,
} from "../../src/core/providers/adapters";
import {
  buildPromptCacheKey,
  estimateUsageCostUsd,
  resolveModelCapabilities,
  supportsGeminiExplicitCaching,
} from "../../src/core/providers/catalog";
import { runChatWithTools } from "../../src/core/providers/client";
import {
  cleanupGeminiExplicitCaches,
  clearGeminiExplicitCacheState,
  estimatePdfDocumentTokens,
  evictGeminiExplicitCache,
  prepareGeminiExplicitCache,
} from "../../src/core/providers/geminiContextCache";
import type { LlmChatMessage, ProviderProfile, ToolDefinition } from "../../src/core/types";

const SAMPLE_TOOL: ToolDefinition = {
  name: "read_paper_pages",
  description: "Read pages of the active PDF",
  parameters: {
    type: "object",
    properties: { pages: { type: "array", items: { type: "number" } } },
    required: ["pages"],
  },
};

function makeSseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const payload = events.join("");
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("Epic 10 — Provider-Native Prompt Caching & Cache Telemetry", () => {
  it("places up to 4 Anthropic ephemeral cache breakpoints across tools, static system, PDF, and rolling history (FR-10.1)", () => {
    const claudeProfile: ProviderProfile = {
      id: "cl-1",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-5-5",
    };

    const messages: LlmChatMessage[] = [
      {
        role: "system",
        parts: [
          { type: "text", text: "Static core instructions and paper abstract.", cacheControl: true },
          { type: "text", text: "Current Reader Position: Page 4 of 12" },
        ],
      },
      {
        role: "user",
        parts: [
          {
            type: "pdf_document",
            filename: "paper.pdf",
            title: "Paper",
            fileId: "file_pdf_1",
            cacheControl: true,
          },
          { type: "text", text: "Summarize section 1." },
        ],
      },
      {
        role: "assistant",
        parts: [
          { type: "thinking", thinking: "Step by step...", signature: "sig_1" },
          { type: "text", text: "Section 1 introduces the problem." },
        ],
      },
      {
        role: "user",
        parts: [{ type: "text", text: "What about section 2?" }],
      },
    ];

    const req = buildProviderRequest({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages,
      stream: true,
      tools: [SAMPLE_TOOL],
      enableNativeTools: true,
      enablePromptCaching: true,
    });

    // 1. Last tool marked with cache_control
    const tools = req.body.tools as Array<Record<string, unknown>>;
    expect(tools.length).toBeGreaterThan(1);
    expect(tools[tools.length - 1]?.cache_control).toEqual({ type: "ephemeral" });
    expect(tools[0]?.cache_control).toBeUndefined();

    // 2. System converted to block array: static prefix cached, volatile dynamic suffix uncached
    const systemBlocks = req.body.system as Array<Record<string, unknown>>;
    expect(systemBlocks).toEqual([
      {
        type: "text",
        text: "Static core instructions and paper abstract.",
        cache_control: { type: "ephemeral" },
      },
      {
        type: "text",
        text: "Current Reader Position: Page 4 of 12",
      },
    ]);

    // 3. Raw PDF document retains cache_control and 4. Second-to-last assistant text block gets rolling breakpoint
    const bodyMsgs = req.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(bodyMsgs[0]?.content[0]?.cache_control).toEqual({ type: "ephemeral" });
    // Thinking block must never receive cache_control; assistant text block receives the rolling breakpoint
    expect(bodyMsgs[1]?.content[0]?.cache_control).toBeUndefined();
    expect(bodyMsgs[1]?.content[1]?.cache_control).toEqual({ type: "ephemeral" });
    // Latest user turn is uncached
    expect(bodyMsgs[2]?.content[0]?.cache_control).toBeUndefined();

    // Count total breakpoints across entire request <= 4 (Anthropic hard limit)
    let totalBreakpoints = 0;
    for (const t of tools) if (t.cache_control) totalBreakpoints += 1;
    for (const s of systemBlocks) if (s.cache_control) totalBreakpoints += 1;
    for (const m of bodyMsgs) {
      for (const blk of m.content) if (blk.cache_control) totalBreakpoints += 1;
    }
    expect(totalBreakpoints).toBe(4);
  });

  it("strips all Anthropic cache_control markers when enablePromptCaching is explicitly false (FR-10.1 proxy toggle)", () => {
    const proxyProfile: ProviderProfile = {
      id: "cl-proxy",
      name: "Claude Proxy",
      category: "other",
      apiStyle: "claude",
      baseUrl: "https://proxy.example.com/v1",
      model: "claude-sonnet-5-5",
    };

    const req = buildProviderRequest({
      profile: proxyProfile,
      apiKey: "sk-proxy",
      messages: [
        { role: "system", parts: [{ type: "text", text: "Static", cacheControl: true }] },
        {
          role: "user",
          parts: [
            {
              type: "pdf_document",
              filename: "p.pdf",
              fileId: "file_1",
              cacheControl: true,
            },
            { type: "text", text: "Hi" },
          ],
        },
      ],
      stream: true,
      tools: [SAMPLE_TOOL],
      enablePromptCaching: false,
    });

    expect(typeof req.body.system).toBe("string");
    const tools = req.body.tools as Array<Record<string, unknown>>;
    expect(tools[0]?.cache_control).toBeUndefined();
    const msgs = req.body.messages as Array<{ content: Array<Record<string, unknown>> }>;
    expect(msgs[0]?.content[0]?.cache_control).toBeUndefined();
  });

  it("injects opaque secret-free prompt_cache_key on OpenAI Responses API with stable prefix order (FR-10.2, NFR-6)", () => {
    const key1 = buildPromptCacheKey("ITEMKEY123:sess-abc");
    const key2 = buildPromptCacheKey("ITEMKEY123:sess-abc");
    const key3 = buildPromptCacheKey("ITEMKEY999:sess-xyz");
    expect(key1).toBe(key2);
    expect(key1).not.toBe(key3);
    expect(key1.length).toBeLessThanOrEqual(64);
    expect(key1).not.toContain("ITEMKEY123");
    expect(key1).not.toContain("sess-abc");

    const openaiProfile: ProviderProfile = {
      id: "oa-1",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-sol",
    };

    const req = buildProviderRequest({
      profile: openaiProfile,
      apiKey: "sk-test",
      messages: [
        {
          role: "system",
          parts: [
            { type: "text", text: "STATIC_PREFIX", cacheControl: true },
            { type: "text", text: "DYNAMIC_SUFFIX" },
          ],
        },
        { role: "user", parts: [{ type: "text", text: "Hello" }] },
      ],
      stream: true,
      enablePromptCaching: true,
      promptCacheKey: key1,
    });

    expect(req.body.prompt_cache_key).toBe(key1);
    expect(String(req.body.instructions)).toMatch(/^STATIC_PREFIX[\s\S]*DYNAMIC_SUFFIX$/);

    const disabledReq = buildProviderRequest({
      profile: openaiProfile,
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      stream: true,
      enablePromptCaching: false,
      promptCacheKey: key1,
    });
    expect(disabledReq.body.prompt_cache_key).toBeUndefined();
  });

  it("manages Gemini explicit CachedContent lifecycle for Gemini 2.5/3.x large PDFs and skips Gemini 4 (FR-10.3)", async () => {
    clearGeminiExplicitCacheState();

    expect(supportsGeminiExplicitCaching("gemini-3.8-flash")).toBe(true);
    expect(supportsGeminiExplicitCaching("gemini-2.5-pro")).toBe(true);
    expect(supportsGeminiExplicitCaching("gemini-4-argon")).toBe(false);
    expect(supportsGeminiExplicitCaching("gemini-3.1-flash-image")).toBe(false);

    expect(estimatePdfDocumentTokens({ pageCount: 50 })).toBeGreaterThanOrEqual(32_768);
    expect(estimatePdfDocumentTokens({ pageCount: 5, byteLength: 80_000 })).toBeLessThan(32_768);

    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    const mockFetch = async (url: string, init?: RequestInit): Promise<Response> => {
      const parsedBody =
        typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      calls.push({ method: init?.method ?? "GET", url, body: parsedBody });
      if (url.endsWith("/cachedContents") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            name: "cachedContents/cache_abc123",
            expireTime: new Date(Date.now() + 30 * 60_000).toISOString(),
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    };

    const gemProfile: ProviderProfile = {
      id: "gem-1",
      name: "Google Gemini",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-3.8-flash",
    };

    // 1. First call creates explicit cache
    const first = await prepareGeminiExplicitCache({
      profile: gemProfile,
      apiKey: "AIza-test",
      paperKey: "PAPER1",
      pdf: { filename: "big.pdf", fileUri: "https://generativelanguage.googleapis.com/v1beta/files/f1", method: "gemini-files" },
      pdfCacheKey: "pdf-key-1",
      staticSystemPrompt: "Static Gemini prompt",
      tools: [SAMPLE_TOOL],
      activeNativeTools: ["google_search"],
      estimatedPdfTokens: 45_000,
      fetchImpl: mockFetch,
    });
    expect(first?.cachedContentName).toBe("cachedContents/cache_abc123");
    expect(first?.reused).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body?.model).toBe("models/gemini-3.8-flash");
    expect(calls[0]?.body?.ttl).toBe("1800s");
    expect(calls[0]?.body?.systemInstruction).toEqual({ parts: [{ text: "Static Gemini prompt" }] });
    expect(Array.isArray(calls[0]?.body?.tools)).toBe(true);

    // 2. Second identical call reuses cache with 0 extra network requests
    const second = await prepareGeminiExplicitCache({
      profile: gemProfile,
      apiKey: "AIza-test",
      paperKey: "PAPER1",
      pdf: { filename: "big.pdf", fileUri: "https://generativelanguage.googleapis.com/v1beta/files/f1", method: "gemini-files" },
      pdfCacheKey: "pdf-key-1",
      staticSystemPrompt: "Static Gemini prompt",
      tools: [SAMPLE_TOOL],
      activeNativeTools: ["google_search"],
      estimatedPdfTokens: 45_000,
      fetchImpl: mockFetch,
    });
    expect(second?.reused).toBe(true);
    expect(calls).toHaveLength(1);

    // 3. Build request using explicit cachedContent omits systemInstruction, tools, and cached PDF
    const gemReq = buildProviderRequest({
      profile: gemProfile,
      apiKey: "AIza-test",
      stream: true,
      enablePromptCaching: true,
      geminiCachedContent: first!.cachedContentName,
      tools: [SAMPLE_TOOL],
      messages: [
        {
          role: "system",
          parts: [
            { type: "text", text: "Static Gemini prompt", cacheControl: true },
            { type: "text", text: "Current Reader Position: Page 7" },
          ],
        },
        {
          role: "user",
          parts: [
            {
              type: "pdf_document",
              filename: "big.pdf",
              fileUri: "https://generativelanguage.googleapis.com/v1beta/files/f1",
              cacheControl: true,
            },
            { type: "text", text: "Explain Theorem 2." },
          ],
        },
      ],
    });
    expect(gemReq.body.cachedContent).toBe("cachedContents/cache_abc123");
    expect(gemReq.body.systemInstruction).toBeUndefined();
    expect(gemReq.body.tools).toBeUndefined();
    const gemContents = gemReq.body.contents as Array<{ parts: Array<Record<string, unknown>> }>;
    expect(gemContents[0]?.parts.some((p) => "fileData" in p)).toBe(false);
    expect(String(gemContents[0]?.parts[0]?.text)).toContain("Page 7");

    // 4. Cleanup sends DELETE when switching away to another paper
    const deletedCount = await cleanupGeminiExplicitCaches({
      exceptPaperKey: "PAPER2",
      fetchImpl: mockFetch,
    });
    expect(deletedCount).toBe(1);
    expect(calls[calls.length - 1]?.method).toBe("DELETE");
    expect(calls[calls.length - 1]?.url).toContain("/cachedContents/cache_abc123");

    evictGeminiExplicitCache(first!.cacheKey);
    clearGeminiExplicitCacheState();
  });

  it("parses cache read/write tokens across Claude, OpenAI, Gemini, and DeepSeek and computes discounted USD cost (FR-10.4)", () => {
    // 1. Anthropic Claude SSE: input_tokens (uncached) + cache_read + cache_creation -> unified inputTokens
    const claudeStart = parseProviderSseEvent("claude", {
      event: "message_start",
      data: JSON.stringify({
        type: "message_start",
        message: {
          usage: {
            input_tokens: 1000,
            cache_read_input_tokens: 14_000,
            cache_creation_input_tokens: 2000,
          },
        },
      }),
    });
    expect(claudeStart?.usage).toEqual({
      inputTokens: 17_000,
      cacheReadTokens: 14_000,
      cacheWriteTokens: 2000,
    });

    // Sonnet 5.5: $2/1M input, $10/1M output.
    // Uncached 1k @ $2 = $0.002; cacheRead 14k @ $0.20 = $0.0028; cacheWrite 2k @ $2.50 = $0.005; output 500 @ $10 = $0.005
    // Total = $0.0148 (vs uncached 17k @ $2 + 500 @ $10 = $0.039)
    const sonnetCaps = resolveModelCapabilities("claude", "claude", "claude-sonnet-5-5");
    const claudeDiscounted = estimateUsageCostUsd(sonnetCaps, 17_000, 500, {
      apiStyle: "claude",
      category: "claude",
      model: "claude-sonnet-5-5",
      cacheReadTokens: 14_000,
      cacheWriteTokens: 2000,
    });
    expect(claudeDiscounted).toBeCloseTo(0.0148, 6);

    // 2. OpenAI Responses API: input_tokens_details.cached_tokens
    const oaiDone = parseProviderSseEvent("openai", {
      event: "response.completed",
      data: JSON.stringify({
        type: "response.completed",
        response: {
          usage: {
            input_tokens: 20_000,
            output_tokens: 1000,
            input_tokens_details: { cached_tokens: 18_000 },
            output_tokens_details: { reasoning_tokens: 400 },
          },
        },
      }),
    });
    expect(oaiDone?.usage).toEqual({
      inputTokens: 20_000,
      outputTokens: 1000,
      reasoningTokens: 400,
      cacheReadTokens: 18_000,
    });

    // GPT-6.2 Sol: $2/1M input, $10/1M output. 2k uncached ($0.004) + 18k cached @ 0.1x ($0.0036) + 1k out ($0.01) = $0.0176
    const gptCaps = resolveModelCapabilities("openai", "openai", "gpt-6.2-sol");
    const oaiDiscounted = estimateUsageCostUsd(gptCaps, 20_000, 1000, {
      apiStyle: "openai",
      category: "openai",
      model: "gpt-6.2-sol",
      cacheReadTokens: 18_000,
    });
    expect(oaiDiscounted).toBeCloseTo(0.0176, 6);

    // 3. Google Gemini: usageMetadata.cachedContentTokenCount
    const gemChunk = parseProviderSseEvent("google", {
      event: "message",
      data: JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Done" }] } }],
        usageMetadata: {
          promptTokenCount: 50_000,
          candidatesTokenCount: 1000,
          cachedContentTokenCount: 45_000,
        },
      }),
    });
    expect(gemChunk?.usage).toEqual({
      inputTokens: 50_000,
      outputTokens: 1000,
      reasoningTokens: undefined,
      cacheReadTokens: 45_000,
    });

    // 4. DeepSeek Chat Completions: prompt_cache_hit_tokens
    const dsChunk = parseProviderSseEvent("openai", {
      event: "message",
      data: JSON.stringify({
        choices: [{ delta: { content: "Hi" } }],
        usage: {
          prompt_tokens: 10_000,
          completion_tokens: 200,
          prompt_cache_hit_tokens: 9_000,
        },
      }),
    });
    expect(dsChunk?.usage?.cacheReadTokens).toBe(9_000);
  });

  it("gracefully retries without cache_control or prompt_cache_key if an endpoint rejects caching fields", async () => {
    const claudeProxy: ProviderProfile = {
      id: "proxy-1",
      name: "Strict Proxy",
      category: "other",
      apiStyle: "claude",
      baseUrl: "https://proxy.example.com/v1",
      model: "claude-sonnet-5-5",
    };

    const capturedBodies: Array<Record<string, unknown>> = [];
    const res = await runChatWithTools({
      profile: claudeProxy,
      apiKey: "sk-proxy",
      messages: [
        { role: "system", parts: [{ type: "text", text: "System", cacheControl: true }] },
        { role: "user", parts: [{ type: "text", text: "Hello" }] },
      ],
      enablePromptCaching: true,
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        capturedBodies.push(body);
        if (capturedBodies.length === 1) {
          return new Response(
            JSON.stringify({ error: { message: "Unknown field: cache_control is not supported" } }),
            { status: 400 },
          );
        }
        return makeSseResponse([
          `event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 100 } } })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Recovered!" } })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 12 } })}\n\n`,
          `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
        ]);
      },
    });

    expect(res.text).toBe("Recovered!");
    expect(capturedBodies).toHaveLength(2);
    expect(Array.isArray(capturedBodies[0]?.system)).toBe(true);
    expect(typeof capturedBodies[1]?.system).toBe("string");
  });
});
