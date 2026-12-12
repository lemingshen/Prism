import { describe, expect, it } from "vitest";
import {
  buildEmbeddingRequest,
  buildProviderRequest,
  normalizeToolParametersSchema,
  parseEmbeddingResponse,
  parseProviderSseEvent,
  safeParseToolArguments,
} from "../../src/core/providers/adapters";
import {
  classifyHttpError,
  fetchProviderModels,
  generateEmbeddings,
  runChatWithTools,
  streamChatCompletion,
  testProviderConnection,
} from "../../src/core/providers/client";
import type { ProviderProfile, ToolDefinition } from "../../src/core/types";
import { BUILTIN_ZOTERO_TOOLS, GENERATE_IMAGE_TOOL } from "../../src/host/builtinTools";

function sseResponse(frames: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/event-stream" },
  });
}

const SAMPLE_TOOL: ToolDefinition = {
  name: "get_active_paper_metadata",
  description: "Read metadata of active Zotero paper",
  parameters: { type: "object", properties: {}, additionalProperties: false },
};

describe("provider adapters & unified tool calling across all 4 categories", () => {
  it("builds Claude-style requests with adaptive thinking and tools (both Claude series and Others Claude-style)", () => {
    const profile: ProviderProfile = {
      id: "p-claude-proxy",
      name: "My Claude Proxy",
      category: "other",
      apiStyle: "claude",
      baseUrl: "https://proxy.example.com/v1",
      model: "claude-opus-4-6",
    };

    const req = buildProviderRequest({
      profile,
      apiKey: "sk-ant-test-key",
      messages: [
        { role: "system", parts: [{ type: "text", text: "Be concise." }] },
        {
          role: "user",
          parts: [
            { type: "text", text: "Explain Fig 2." },
            { type: "image", mimeType: "image/png", dataBase64: "AAAA" },
          ],
        },
      ],
      stream: true,
      reasoningEffort: "high",
      tools: [SAMPLE_TOOL],
    });

    expect(req.url).toBe("https://proxy.example.com/v1/messages");
    expect(req.headers["x-api-key"]).toBe("sk-ant-test-key");
    expect(req.body.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(req.body.output_config).toEqual({ effort: "high" });
    expect(req.body.tools).toEqual([
      {
        name: "get_active_paper_metadata",
        description: "Read metadata of active Zotero paper",
        input_schema: SAMPLE_TOOL.parameters,
      },
    ]);
  });

  it("builds Google Gemini request with header key, thinkingConfig, and functionDeclarations", () => {
    const profile: ProviderProfile = {
      id: "p-gem",
      name: "Google Gemini",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-3.8-flash",
    };

    const req = buildProviderRequest({
      profile,
      apiKey: "AIzaSecretKey1234567890",
      messages: [{ role: "user", parts: [{ type: "text", text: "Summarize" }] }],
      stream: true,
      reasoningEffort: "low",
      tools: [SAMPLE_TOOL],
    });

    expect(req.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse",
    );
    expect(req.url).not.toContain("AIza");
    expect(req.headers["x-goog-api-key"]).toBe("AIzaSecretKey1234567890");
    expect(req.body.generationConfig).toEqual({
      thinkingConfig: { thinkingLevel: "low", includeThoughts: true },
    });
    expect(req.body.tools).toEqual([
      {
        functionDeclarations: [
          {
            name: SAMPLE_TOOL.name,
            description: SAMPLE_TOOL.description,
            parametersJsonSchema: SAMPLE_TOOL.parameters,
          },
        ],
      },
    ]);
  });

  it("parses tool calls across OpenAI-style, Claude-style, and Google Gemini SSE events (including thought signatures)", () => {
    const oaiTool = parseProviderSseEvent("openai", {
      event: "message",
      data: JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "call_1", function: { name: "get_paper_notes", arguments: "{}" } },
              ],
            },
          },
        ],
      }),
    });
    expect(oaiTool?.toolCallDeltas).toEqual([
      { index: 0, id: "call_1", name: "get_paper_notes", argumentsDelta: "{}" },
    ]);

    const claudeStart = parseProviderSseEvent("claude", {
      event: "content_block_start",
      data: JSON.stringify({
        type: "content_block_start",
        index: 1,
        content_block: { type: "tool_use", id: "toolu_1", name: "get_paper_notes" },
      }),
    });
    expect(claudeStart?.toolCallDeltas).toEqual([
      { index: 1, id: "toolu_1", name: "get_paper_notes" },
    ]);

    const claudeSig = parseProviderSseEvent("claude", {
      event: "content_block_delta",
      data: JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: { type: "signature_delta", signature: "sig_abc123" },
      }),
    });
    expect(claudeSig?.reasoningSignatureDelta).toBe("sig_abc123");

    const geminiCall = parseProviderSseEvent("google", {
      event: "message",
      data: JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: { id: "gcall_1", name: "get_paper_notes", args: { maxNotes: 5 } },
                  thoughtSignature: "tsig_xyz",
                },
              ],
            },
          },
        ],
      }),
    });
    expect(geminiCall?.completedToolCalls?.[0]?.id).toBe("gcall_1");
    expect(geminiCall?.completedToolCalls?.[0]?.name).toBe("get_paper_notes");
    expect(geminiCall?.completedToolCalls?.[0]?.parsedArguments).toEqual({ maxNotes: 5 });
    expect(geminiCall?.completedToolCalls?.[0]?.thoughtSignature).toBe("tsig_xyz");
  });

  it("runs an official OpenAI Responses API multi-step tool loop end-to-end (stream tool call -> execute -> final answer)", async () => {
    const profile: ProviderProfile = {
      id: "p-oai",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-sol",
    };

    let callCount = 0;
    const seenUrls: string[] = [];
    const seenBodies: Array<Record<string, unknown>> = [];
    const executedTools: string[] = [];

    const result = await runChatWithTools({
      profile,
      apiKey: "sk-test-1234567890",
      reasoningEffort: "medium",
      messages: [
        { role: "system", parts: [{ type: "text", text: "Be concise." }] },
        { role: "user", parts: [{ type: "text", text: "What paper am I reading?" }] },
      ],
      tools: [SAMPLE_TOOL],
      executeTool: async (call) => {
        executedTools.push(call.name);
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({ title: "Attention Is All You Need" }),
        };
      },
      fetchImpl: async (url, init) => {
        callCount += 1;
        seenUrls.push(url);
        seenBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (callCount === 1) {
          return sseResponse([
            `event: response.output_item.added\ndata: ${JSON.stringify({
              type: "response.output_item.added",
              output_index: 0,
              item: { type: "reasoning", id: "rs_1" },
            })}\n\n`,
            `event: response.reasoning_summary_text.delta\ndata: ${JSON.stringify({
              type: "response.reasoning_summary_text.delta",
              delta: "**Inspecting paper**\nChecking paper metadata.",
            })}\n\n`,
            `event: response.reasoning_summary_part.added\ndata: ${JSON.stringify({
              type: "response.reasoning_summary_part.added",
              summary_index: 1,
            })}\n\n`,
            `event: response.reasoning_summary_text.delta\ndata: ${JSON.stringify({
              type: "response.reasoning_summary_text.delta",
              delta: "**Calling tool**\nFetching metadata via Zotero.",
            })}\n\n`,
            `event: response.output_item.added\ndata: ${JSON.stringify({
              type: "response.output_item.added",
              output_index: 1,
              item: {
                type: "function_call",
                call_id: "call_meta_1",
                name: "get_active_paper_metadata",
              },
            })}\n\n`,
            `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({
              type: "response.function_call_arguments.delta",
              output_index: 1,
              delta: "{}",
            })}\n\n`,
            `event: response.completed\ndata: ${JSON.stringify({
              type: "response.completed",
              response: { usage: { input_tokens: 40, output_tokens: 10 } },
            })}\n\n`,
          ]);
        }
        return sseResponse([
          `event: response.output_text.delta\ndata: ${JSON.stringify({
            type: "response.output_text.delta",
            delta: "You are reading **Attention Is All You Need**.",
          })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({
            type: "response.completed",
            response: {
              usage: {
                input_tokens: 110,
                output_tokens: 25,
                output_tokens_details: { reasoning_tokens: 8 },
              },
            },
          })}\n\n`,
        ]);
      },
    });

    expect(callCount).toBe(2);
    expect(seenUrls).toEqual([
      "https://api.openai.com/v1/responses",
      "https://api.openai.com/v1/responses",
    ]);
    expect(seenBodies[0]?.instructions).toBe("Be concise.");
    expect(seenBodies[0]?.store).toBe(false);
    expect(seenBodies[0]?.reasoning).toEqual({ effort: "medium", summary: "auto" });
    expect(seenBodies[1]?.input).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "function_call",
          call_id: "call_meta_1",
          name: "get_active_paper_metadata",
        }),
        expect.objectContaining({
          type: "function_call_output",
          call_id: "call_meta_1",
        }),
      ]),
    );
    expect(executedTools).toEqual(["get_active_paper_metadata"]);
    expect(result.reasoning).toBe(
      "**Inspecting paper**\nChecking paper metadata.\n\n**Calling tool**\nFetching metadata via Zotero.",
    );
    expect(result.reasoningDurationMs).toBeGreaterThanOrEqual(100);
    expect(result.text).toBe("You are reading **Attention Is All You Need**.");
    expect(result.usage?.inputTokens).toBe(150);
    expect(result.usage?.reasoningTokens).toBe(8);

    // Verify official OpenAI connection test uses /v1/responses with valid effort ("low", never "none")
    let testBody: Record<string, unknown> = {};
    const testRes = await testProviderConnection({
      profile,
      apiKey: "sk-test-1234567890",
      fetchImpl: async (url, init) => {
        expect(url).toBe("https://api.openai.com/v1/responses");
        testBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: "resp_1", status: "completed" }), { status: 200 });
      },
    });
    expect(testRes.ok).toBe(true);
    expect(testBody.reasoning).toEqual({ effort: "low" });
    expect(testBody.max_output_tokens).toBe(2048);

    // Verify graceful fallback when an unverified OpenAI org rejects reasoning.summary="auto"
    let fallbackAttempts = 0;
    const fallbackBodies: Array<Record<string, unknown>> = [];
    const fallbackRes = await runChatWithTools({
      profile,
      apiKey: "sk-test-1234567890",
      reasoningEffort: "high",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      fetchImpl: async (_url, init) => {
        fallbackAttempts += 1;
        fallbackBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (fallbackAttempts === 1) {
          return new Response(
            JSON.stringify({
              error: {
                message: "Your organization must be verified to generate reasoning summaries.",
              },
            }),
            { status: 400 },
          );
        }
        return sseResponse([
          `event: response.output_text.delta\ndata: ${JSON.stringify({
            type: "response.output_text.delta",
            delta: "Hi there!",
          })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({
            type: "response.completed",
            response: {
              usage: {
                input_tokens: 10,
                output_tokens: 5,
                output_tokens_details: { reasoning_tokens: 3 },
              },
            },
          })}\n\n`,
        ]);
      },
    });
    expect(fallbackAttempts).toBe(2);
    expect(fallbackBodies[0]?.reasoning).toEqual({ effort: "high", summary: "auto" });
    expect(fallbackBodies[1]?.reasoning).toEqual({ effort: "high" });
    expect(fallbackRes.text).toBe("Hi there!");
    expect(fallbackRes.usage?.reasoningTokens).toBe(3);
  });

  it("streams DeepSeek reasoning_content and redacts leaked keys in HTTP errors", async () => {
    const profile: ProviderProfile = {
      id: "p-ds",
      name: "DeepSeek",
      category: "other",
      apiStyle: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-reasoner",
    };

    const res = await streamChatCompletion({
      profile,
      apiKey: "sk-ds-1234567890",
      messages: [{ role: "user", parts: [{ type: "text", text: "2+2?" }] }],
      fetchImpl: async () =>
        sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "Adding 2 and 2." } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: { content: "4" } }] })}\n\n`,
          "data: [DONE]\n\n",
        ]),
    });

    expect(res.reasoning).toBe("Adding 2 and 2.");
    expect(res.text).toBe("4");

    const err = classifyHttpError(401, '{"error":{"message":"Invalid key sk-secret-abcdef123456"}}');
    expect(err.code).toBe("auth");
    expect(err.message).not.toContain("sk-secret-abcdef123456");

    const okRes = await testProviderConnection({
      profile,
      apiKey: "sk-ds-1234567890",
      fetchImpl: async () =>
        new Response('{"choices":[{"message":{"content":"OK"}}]}', { status: 200 }),
    });
    expect(okRes.ok).toBe(true);
  });

  it("preserves Claude thinking signature and Gemini thoughtSignature across multi-step tool calls", async () => {
    const claudeProfile: ProviderProfile = {
      id: "p-claude",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-4-6",
    };

    const claudeBodies: Array<Record<string, unknown>> = [];
    const claudeRes = await runChatWithTools({
      profile: claudeProfile,
      apiKey: "sk-ant-test-1234567890",
      reasoningEffort: "medium",
      messages: [{ role: "user", parts: [{ type: "text", text: "Check my notes" }] }],
      tools: [SAMPLE_TOOL],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: '{"notes":[]}',
      }),
      fetchImpl: async (_url, init) => {
        claudeBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (claudeBodies.length === 1) {
          return sseResponse([
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: { type: "thinking_delta", thinking: "Need metadata." },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 0,
              delta: { type: "signature_delta", signature: "sig_claude_1" },
            })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({
              type: "content_block_start",
              index: 1,
              content_block: { type: "tool_use", id: "toolu_meta", name: "get_active_paper_metadata" },
            })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({
              type: "content_block_delta",
              index: 1,
              delta: { type: "input_json_delta", partial_json: "{}" },
            })}\n\n`,
            `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
          ]);
        }
        return sseResponse([
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Done." },
          })}\n\n`,
          `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
        ]);
      },
    });

    expect(claudeRes.text).toBe("Done.");
    const secondClaudeMessages = claudeBodies[1]?.messages as Array<{
      role: string;
      content: Array<Record<string, unknown>>;
    }>;
    expect(secondClaudeMessages[1]?.content[0]).toEqual({
      type: "thinking",
      thinking: "Need metadata.",
      signature: "sig_claude_1",
    });

    const geminiProfile: ProviderProfile = {
      id: "p-gemini",
      name: "Google Gemini",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-3.8-flash",
    };

    const geminiBodies: Array<Record<string, unknown>> = [];
    const geminiRes = await runChatWithTools({
      profile: geminiProfile,
      apiKey: "AIzaTestKey1234567890",
      reasoningEffort: "low",
      messages: [{ role: "user", parts: [{ type: "text", text: "Check metadata" }] }],
      tools: [SAMPLE_TOOL],
      executeTool: async (call) => ({
        toolCallId: call.id,
        name: call.name,
        content: '{"title":"Test Paper"}',
      }),
      fetchImpl: async (_url, init) => {
        geminiBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (geminiBodies.length === 1) {
          return sseResponse([
            `data: ${JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          id: "gcall_99",
                          name: "get_active_paper_metadata",
                          args: {},
                        },
                        thoughtSignature: "tsig_gemini_99",
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
          ]);
        }
        return sseResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Paper is Test Paper." }] } }],
          })}\n\n`,
        ]);
      },
    });

    expect(geminiRes.text).toBe("Paper is Test Paper.");
    const secondGeminiContents = geminiBodies[1]?.contents as Array<{
      role: string;
      parts: Array<Record<string, unknown>>;
    }>;
    expect(secondGeminiContents[1]?.parts[0]).toEqual({
      functionCall: { id: "gcall_99", name: "get_active_paper_metadata", args: {} },
      thoughtSignature: "tsig_gemini_99",
    });
    expect(secondGeminiContents[2]?.parts[0]).toEqual({
      functionResponse: {
        id: "gcall_99",
        name: "get_active_paper_metadata",
        response: { result: '{"title":"Test Paper"}' },
      },
    });
  });

  it("handles parallel tool execution, maxSteps final synthesis, and tool-schema fallback notice", async () => {
    const profile: ProviderProfile = {
      id: "p-local",
      name: "Local Ollama",
      category: "other",
      apiStyle: "openai",
      baseUrl: "http://localhost:11434/v1",
      model: "llama3.2",
      apiKeyRequired: false,
    };

    // 1) Fallback when custom endpoint rejects tools
    let fallbackReason = "";
    let attempt = 0;
    const fallbackRes = await runChatWithTools({
      profile,
      apiKey: "",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      tools: [SAMPLE_TOOL],
      executeTool: async (c) => ({ toolCallId: c.id, name: c.name, content: "{}" }),
      callbacks: {
        onToolFallback: (reason) => {
          fallbackReason = reason;
        },
      },
      fetchImpl: async () => {
        attempt += 1;
        if (attempt === 1) {
          return new Response('{"error":"model does not support tools"}', { status: 400 });
        }
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Fallback answer" } }] })}\n\n`,
          "data: [DONE]\n\n",
        ]);
      },
    });
    expect(attempt).toBe(2);
    expect(fallbackReason).toContain("tools");
    expect(fallbackRes.text).toBe("Fallback answer");

    // 2) Parallel tool calls + maxSteps=1 triggers a final tool-less synthesis pass
    const parallelExecuted: string[] = [];
    let stepCalls = 0;
    const parallelRes = await runChatWithTools({
      profile,
      apiKey: "",
      maxSteps: 1,
      messages: [{ role: "user", parts: [{ type: "text", text: "Inspect paper" }] }],
      tools: [SAMPLE_TOOL],
      executeTool: async (c) => {
        parallelExecuted.push(c.id);
        return { toolCallId: c.id, name: c.name, content: `{"ok":"${c.id}"}` };
      },
      fetchImpl: async (_url, init) => {
        stepCalls += 1;
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        if (stepCalls === 1) {
          expect(parsedBody.tools).toBeDefined();
          return sseResponse([
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    content: "Checking...",
                    tool_calls: [
                      { index: 0, id: "call_a", function: { name: "tool_a", arguments: "{}" } },
                      { index: 1, id: "call_b", function: { name: "tool_b", arguments: "{}" } },
                    ],
                  },
                },
              ],
            })}\n\n`,
            "data: [DONE]\n\n",
          ]);
        }
        // Final synthesis pass omits `tools`
        expect(parsedBody.tools).toBeUndefined();
        return sseResponse([
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "Final synthesis." } }],
          })}\n\n`,
          "data: [DONE]\n\n",
        ]);
      },
    });
    expect(parallelExecuted).toEqual(["call_a", "call_b"]);
    expect(stepCalls).toBe(2);
    expect(parallelRes.text).toBe("Checking...\n\nFinal synthesis.");
  });

  it("builds, parses, and tests embeddings for OpenAI-style (Ollama/OpenAI) and Google Gemini (FR-1.3)", async () => {
    const ollamaEmbed: ProviderProfile = {
      id: "p-ollama-embed",
      name: "Ollama Embeddings",
      category: "other",
      apiStyle: "openai",
      baseUrl: "http://localhost:11434/v1",
      model: "nomic-embed-text",
      apiKeyRequired: false,
    };

    const reqOai = buildEmbeddingRequest({
      profile: ollamaEmbed,
      apiKey: "",
      inputs: ["paper abstract"],
    });
    expect(reqOai.url).toBe("http://localhost:11434/v1/embeddings");
    expect(reqOai.body).toEqual({ model: "nomic-embed-text", input: "paper abstract" });

    const parsedOai = parseEmbeddingResponse("openai", "nomic-embed-text", {
      data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }],
      usage: { prompt_tokens: 4 },
    });
    expect(parsedOai.dimensions).toBe(3);
    expect(parsedOai.vectors).toEqual([[0.1, 0.2, 0.3]]);

    const embedTest = await testProviderConnection({
      profile: ollamaEmbed,
      apiKey: "",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ data: [{ index: 0, embedding: [0.5, 0.5, 0.5, 0.5] }] }),
          { status: 200 },
        ),
    });
    expect(embedTest.ok).toBe(true);
    expect(embedTest.message).toContain("4-dim embeddings");

    const gemEmbed: ProviderProfile = {
      id: "p-gem-embed",
      name: "Gemini Embeddings",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-embedding-001",
    };
    const gemRes = await generateEmbeddings({
      profile: gemEmbed,
      apiKey: "AIzaSecret1234567890",
      inputs: ["chunk 1", "chunk 2"],
      fetchImpl: async (url, init) => {
        expect(url).toContain(":batchEmbedContents");
        expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(
          "AIzaSecret1234567890",
        );
        return new Response(
          JSON.stringify({
            embeddings: [{ values: [1, 2] }, { values: [3, 4] }],
          }),
          { status: 200 },
        );
      },
    });
    expect(gemRes.dimensions).toBe(2);
    expect(gemRes.vectors).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("fetches live model IDs across OpenAI, Anthropic Claude, and Google Gemini /models endpoints", async () => {
    const oaiModels = await fetchProviderModels({
      profile: {
        id: "p-oai",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
      },
      apiKey: "sk-test-1234567890",
      fetchImpl: async (url) => {
        expect(url).toBe("https://api.openai.com/v1/models");
        return new Response(
          JSON.stringify({ data: [{ id: "gpt-6.2-astra" }, { id: "gpt-6.2-sol" }] }),
          { status: 200 },
        );
      },
    });
    expect(oaiModels.ok).toBe(true);
    expect(oaiModels.models).toEqual(["gpt-6.2-astra", "gpt-6.2-sol"]);

    const gemModels = await fetchProviderModels({
      profile: {
        id: "p-gem",
        name: "Google Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-flash",
      },
      apiKey: "AIzaSecret1234567890",
      fetchImpl: async (url, init) => {
        expect(url).toContain("/models?pageSize=100");
        expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(
          "AIzaSecret1234567890",
        );
        return new Response(
          JSON.stringify({
            models: [{ name: "models/gemini-4-argon" }, { name: "models/gemini-3.8-flash" }],
          }),
          { status: 200 },
        );
      },
    });
    expect(gemModels.ok).toBe(true);
    expect(gemModels.models).toEqual(["gemini-4-argon", "gemini-3.8-flash"]);
  });

  it("injects native provider server tools by default for official OpenAI, Claude, and Google models and deduplicates client web_search", () => {
    const clientWebSearch: ToolDefinition = {
      name: "web_search",
      description: "BYOK web search",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    };

    // 1. Official Claude series: web_search_20250305, web_fetch_20250910, code_execution_20250825 + deduplicated client tools
    const claudeReq = buildProviderRequest({
      profile: {
        id: "p-cl",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Search latest papers" }] }],
      stream: true,
      tools: [SAMPLE_TOOL, clientWebSearch],
      enableNativeTools: true,
    });
    expect(claudeReq.body.tools).toEqual([
      { type: "web_search_20250305", name: "web_search", max_uses: 5 },
      { type: "web_fetch_20250910", name: "web_fetch", max_uses: 5 },
      { type: "code_execution_20250825", name: "code_execution" },
      {
        name: SAMPLE_TOOL.name,
        description: SAMPLE_TOOL.description,
        input_schema: SAMPLE_TOOL.parameters,
      },
    ]);

    // 2. Official OpenAI Responses API: web_search, code_interpreter (auto container), image_generation + deduplicated client tools
    const openaiReq = buildProviderRequest({
      profile: {
        id: "p-oa",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
      },
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Plot and draw" }] }],
      stream: true,
      tools: [SAMPLE_TOOL, clientWebSearch],
      enableNativeTools: true,
    });
    expect(openaiReq.body.tools).toEqual([
      { type: "web_search" },
      { type: "code_interpreter", container: { type: "auto" } },
      { type: "image_generation" },
      {
        type: "function",
        name: SAMPLE_TOOL.name,
        description: SAMPLE_TOOL.description,
        parameters: SAMPLE_TOOL.parameters,
      },
    ]);
    expect(openaiReq.body.include).toContain("code_interpreter_call.outputs");

    // 3. Official Google Gemini: merged into a SINGLE unified Tool object with googleSearch, urlContext, codeExecution & functionDeclarations
    const geminiReq = buildProviderRequest({
      profile: {
        id: "p-gm",
        name: "Google Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-flash",
      },
      apiKey: "AIzaTest",
      messages: [{ role: "user", parts: [{ type: "text", text: "Analyze" }] }],
      stream: true,
      tools: [SAMPLE_TOOL, clientWebSearch],
      enableNativeTools: true,
    });
    expect(geminiReq.body.tools).toEqual([
      {
        googleSearch: {},
        urlContext: {},
        codeExecution: {},
        functionDeclarations: [
          {
            name: SAMPLE_TOOL.name,
            description: SAMPLE_TOOL.description,
            parametersJsonSchema: SAMPLE_TOOL.parameters,
          },
        ],
      },
    ]);

    // 4. Third-party "other" category (even Claude-style proxy) does NOT inject first-party server tools
    const otherClaudeReq = buildProviderRequest({
      profile: {
        id: "p-proxy",
        name: "Proxy",
        category: "other",
        apiStyle: "claude",
        baseUrl: "https://proxy.example.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-proxy",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      stream: true,
      tools: [SAMPLE_TOOL, clientWebSearch],
      enableNativeTools: true,
    });
    expect((otherClaudeReq.body.tools as Array<Record<string, unknown>>)).toHaveLength(2);
    expect((otherClaudeReq.body.tools as Array<{ type?: string }>).some((t) => Boolean(t.type))).toBe(false);
  });

  it("streams Claude, OpenAI, and Gemini native server tool activities, web sources, and generated images without leaking server_tool_use as client toolCalls", async () => {
    // 1. Claude server_tool_use + input_json_delta MUST NOT become a client tool call
    const claudeActivities: Array<{ id: string; name: string; status: string; summary?: string }> = [];
    const claudeRes = await streamChatCompletion({
      profile: {
        id: "p-cl",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Latest fusion news?" }] }],
      enableNativeTools: true,
      callbacks: {
        onServerToolActivity: (act) => claudeActivities.push(act),
      },
      fetchImpl: async () =>
        sseResponse([
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 0,
            content_block: {
              type: "server_tool_use",
              id: "srvtoolu_1",
              name: "web_search",
              input: { query: "fusion breakthrough 2026" },
            },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "input_json_delta", partial_json: '{"query":"fusion breakthrough 2026"}' },
          })}\n\n`,
          `event: content_block_start\ndata: ${JSON.stringify({
            type: "content_block_start",
            index: 1,
            content_block: {
              type: "web_search_tool_result",
              tool_use_id: "srvtoolu_1",
              content: [
                {
                  type: "web_search_result",
                  title: "Nature Fusion Report",
                  url: "https://nature.com/fusion-2026",
                },
              ],
            },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 2,
            delta: { type: "text_delta", text: "Net energy gain improved." },
          })}\n\n`,
          `event: message_stop\ndata: {"type":"message_stop"}\n\n`,
        ]),
    });

    expect(claudeRes.toolCalls).toEqual([]);
    expect(claudeRes.text).toBe("Net energy gain improved.");
    expect(claudeActivities).toEqual([
      { id: "srvtoolu_1", name: "Web Search", status: "running", summary: "fusion breakthrough 2026" },
      { id: "srvtoolu_1", name: "Web Search", status: "done", summary: "1 source" },
    ]);
    expect(claudeRes.webSources).toEqual([
      { title: "Nature Fusion Report", url: "https://nature.com/fusion-2026" },
    ]);

    // 2. OpenAI Responses API web_search_call + image_generation_call (base64 image output) + url_citation
    const oaiActivities: Array<{ id: string; name: string; status: string }> = [];
    const oaiImages: Array<{ mimeType: string; dataBase64: string }> = [];
    const oaiRes = await streamChatCompletion({
      profile: {
        id: "p-oa",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
      },
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Search and draw diagram" }] }],
      enableNativeTools: true,
      callbacks: {
        onServerToolActivity: (act) => oaiActivities.push(act),
        onImageOutput: (img) => oaiImages.push(img),
      },
      fetchImpl: async () =>
        sseResponse([
          `event: response.output_item.added\ndata: ${JSON.stringify({
            type: "response.output_item.added",
            output_index: 0,
            item: { type: "web_search_call", id: "ws_1" },
          })}\n\n`,
          `event: response.output_item.done\ndata: ${JSON.stringify({
            type: "response.output_item.done",
            output_index: 0,
            item: {
              type: "web_search_call",
              id: "ws_1",
              status: "completed",
              action: { query: "transformer diagram" },
            },
          })}\n\n`,
          `event: response.output_item.added\ndata: ${JSON.stringify({
            type: "response.output_item.added",
            output_index: 1,
            item: { type: "image_generation_call", id: "ig_1" },
          })}\n\n`,
          `event: response.output_item.done\ndata: ${JSON.stringify({
            type: "response.output_item.done",
            output_index: 1,
            item: {
              type: "image_generation_call",
              id: "ig_1",
              status: "completed",
              output_format: "png",
              result: "iVBORw0KGgo=",
            },
          })}\n\n`,
          `event: response.output_text.delta\ndata: ${JSON.stringify({
            type: "response.output_text.delta",
            delta: "Here is your diagram.",
          })}\n\n`,
          `event: response.output_text.annotation.added\ndata: ${JSON.stringify({
            type: "response.output_text.annotation.added",
            annotation: {
              type: "url_citation",
              title: "ArXiv Transformer Paper",
              url: "https://arxiv.org/abs/1706.03762",
            },
          })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed" })}\n\n`,
        ]),
    });

    expect(oaiRes.toolCalls).toEqual([]);
    expect(oaiRes.images).toEqual([{ mimeType: "image/png", dataBase64: "iVBORw0KGgo=" }]);
    expect(oaiImages).toEqual([{ mimeType: "image/png", dataBase64: "iVBORw0KGgo=" }]);
    expect(oaiRes.webSources).toEqual([
      { title: "ArXiv Transformer Paper", url: "https://arxiv.org/abs/1706.03762", cited: true },
    ]);
    expect(oaiActivities.map((a) => `${a.name}:${a.status}`)).toEqual([
      "Web Search:running",
      "Web Search:done",
      "Image Generation:running",
      "Image Generation:done",
    ]);

    // 3. Google Gemini executableCode + codeExecutionResult + groundingMetadata + urlContextMetadata
    const gemActivities: Array<{
      id: string;
      name: string;
      status: string;
      codeExecution?: { language?: string; code?: string; stdout?: string; outcome?: string };
    }> = [];
    const gemRes = await streamChatCompletion({
      profile: {
        id: "p-gm",
        name: "Google Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-flash",
      },
      apiKey: "AIzaTest",
      messages: [{ role: "user", parts: [{ type: "text", text: "Compute and verify" }] }],
      enableNativeTools: true,
      callbacks: {
        onServerToolActivity: (act) => gemActivities.push(act),
      },
      fetchImpl: async () =>
        sseResponse([
          `data: ${JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { executableCode: { id: "c1", language: "PYTHON", code: "print(2+2)" } },
                    { codeExecutionResult: { id: "c1", outcome: "OUTCOME_OK", output: "4" } },
                    { text: "The answer is 4." },
                  ],
                },
                groundingMetadata: {
                  webSearchQueries: ["verify arithmetic"],
                  groundingChunks: [
                    { web: { uri: "https://mathworld.wolfram.com/Addition.html", title: "MathWorld" } },
                  ],
                },
                urlContextMetadata: {
                  urlMetadata: [{ retrievedUrl: "https://example.org/spec" }],
                },
              },
            ],
          })}\n\n`,
        ]),
    });

    expect(gemRes.text).toBe("The answer is 4.");
    expect(gemActivities.map((a) => `${a.name}:${a.status}`)).toEqual([
      "Code Execution:running",
      "Code Execution:done",
      "Google Search:done",
      "URL Context:done",
    ]);
    expect(gemActivities[0]?.codeExecution).toEqual({
      language: "python",
      code: "print(2+2)",
    });
    expect(gemActivities[1]?.codeExecution).toEqual({
      outcome: "OUTCOME_OK",
      stdout: "4",
    });
    expect(gemRes.webSources).toEqual([
      { title: "MathWorld", url: "https://mathworld.wolfram.com/Addition.html" },
      { title: "example.org", url: "https://example.org/spec" },
    ]);
  });

  it("gracefully strips rejected native server tools on HTTP 400 while preserving remaining native tools and Zotero client tools", async () => {
    // Case A: OpenAI rejects only `image_generation` -> retries with `web_search`, `code_interpreter`, and Zotero client tools intact
    const oaiBodies: Array<Record<string, unknown>> = [];
    const oaiRes = await runChatWithTools({
      profile: {
        id: "p-oa",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
      },
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
      tools: [SAMPLE_TOOL],
      executeTool: async (c) => ({ toolCallId: c.id, name: c.name, content: "{}" }),
      fetchImpl: async (_url, init) => {
        oaiBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (oaiBodies.length === 1) {
          return new Response(
            JSON.stringify({
              error: { message: "Tool type 'image_generation' is not supported for this organization." },
            }),
            { status: 400 },
          );
        }
        return sseResponse([
          `event: response.output_text.delta\ndata: ${JSON.stringify({
            type: "response.output_text.delta",
            delta: "Recovered with search & code interpreter.",
          })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed" })}\n\n`,
        ]);
      },
    });

    expect(oaiBodies).toHaveLength(2);
    expect((oaiBodies[0]?.tools as Array<{ type: string }>).map((t) => t.type)).toEqual([
      "web_search",
      "code_interpreter",
      "image_generation",
      "function",
    ]);
    expect((oaiBodies[1]?.tools as Array<{ type: string }>).map((t) => t.type)).toEqual([
      "web_search",
      "code_interpreter",
      "function",
    ]);
    expect(oaiRes.text).toBe("Recovered with search & code interpreter.");

    // Case B: Gemini 2.5 rejects combining built-in tools with function calling -> strips native tools while keeping Zotero functionDeclarations
    const gemBodies: Array<Record<string, unknown>> = [];
    const gemRes = await runChatWithTools({
      profile: {
        id: "p-gm25",
        name: "Gemini 2.5",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-2.5-flash",
      },
      apiKey: "AIzaTest",
      messages: [{ role: "user", parts: [{ type: "text", text: "Check my paper" }] }],
      tools: [SAMPLE_TOOL],
      executeTool: async (c) => ({ toolCallId: c.id, name: c.name, content: "{}" }),
      fetchImpl: async (_url, init) => {
        gemBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (gemBodies.length === 1) {
          return new Response(
            JSON.stringify({
              error: { message: "Tool use with function calling is unsupported" },
            }),
            { status: 400 },
          );
        }
        return sseResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Fallback preserved Zotero tools." }] } }],
          })}\n\n`,
        ]);
      },
    });

    expect(gemBodies).toHaveLength(2);
    expect((gemBodies[0]?.tools as Array<Record<string, unknown>>)[0]).toHaveProperty("googleSearch");
    expect((gemBodies[1]?.tools as Array<Record<string, unknown>>)[0]).not.toHaveProperty("googleSearch");
    expect((gemBodies[1]?.tools as Array<Record<string, unknown>>)[0]).toHaveProperty(
      "functionDeclarations",
    );
    expect(gemRes.text).toBe("Fallback preserved Zotero tools.");
  });

  it("preserves verbatim Anthropic multi-block thinking signatures, catches mid-stream SSE errors, and normalizes cross-provider compaction checkpoints", async () => {
    // 1. Mid-stream SSE error throws ProviderRequestError instead of silently succeeding
    const claudeProfile: ProviderProfile = {
      id: "p-cl-err",
      name: "Claude",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-5-5",
    };
    await expect(
      streamChatCompletion({
        profile: claudeProfile,
        apiKey: "sk-ant-test",
        messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
        fetchImpl: async () =>
          sseResponse([
            `event: error\ndata: ${JSON.stringify({ type: "error", error: { message: "overloaded_error: Overloaded" } })}\n\n`,
          ]),
      }),
    ).rejects.toThrow(/Overloaded/);

    // 2. Verbatim multi-block thinking signatures are preserved untouched during Claude tool continuation
    const seenClaudeBodies: Array<Record<string, unknown>> = [];
    const claudeToolRes = await runChatWithTools({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      reasoningEffort: "medium",
      messages: [{ role: "user", parts: [{ type: "text", text: "Inspect paper" }] }],
      tools: [SAMPLE_TOOL],
      enableNativeTools: false,
      executeTool: async (c) => ({ toolCallId: c.id, name: c.name, content: '{"ok":true}' }),
      fetchImpl: async (_url, init) => {
        seenClaudeBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (seenClaudeBodies.length === 1) {
          return sseResponse([
            `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "thinking" } })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Step A." } })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig_0" } })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: 1, content_block: { type: "thinking" } })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "thinking_delta", thinking: "Step B." } })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 1, delta: { type: "signature_delta", signature: "sig_1" } })}\n\n`,
            `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_1", name: "get_active_paper_metadata" } })}\n\n`,
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: "{}" } })}\n\n`,
            `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
          ]);
        }
        return sseResponse([
          `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`,
        ]);
      },
    });
    expect(claudeToolRes.text).toBe("Done.");
    const secondMsgs = seenClaudeBodies[1]?.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    const assistantMsg = secondMsgs.find((m) => m.role === "assistant");
    const thinkingBlocks = assistantMsg?.content.filter((b) => b.type === "thinking") ?? [];
    expect(thinkingBlocks).toEqual([
      { type: "thinking", thinking: "Step A.", signature: "sig_0" },
      { type: "thinking", thinking: "Step B.", signature: "sig_1" },
    ]);

    // 3. Switching from OpenAI native compaction checkpoint to Claude/Gemini never sends a leading assistant turn
    const crossProviderMsgs = [
      {
        role: "assistant" as const,
        parts: [
          { type: "compaction" as const, encryptedContent: "enc_blob", summary: "Earlier paper summary" },
        ],
      },
      { role: "user" as const, parts: [{ type: "text" as const, text: "Next question" }] },
    ];
    const claudeCrossReq = buildProviderRequest({
      profile: claudeProfile,
      apiKey: "sk-ant-test",
      messages: crossProviderMsgs,
      stream: true,
    });
    const claudeSentMsgs = claudeCrossReq.body.messages as Array<{ role: string }>;
    expect(claudeSentMsgs[0]?.role).toBe("user");

    // 4. Embedding adapter strips Google `models/` prefix and supports native Ollama `/api/embed`
    const googleEmbed = buildEmbeddingRequest({
      profile: {
        id: "g-emb",
        name: "Gemini Embed",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "models/gemini-embedding-2",
      },
      apiKey: "AIzaTest",
      inputs: ["attention"],
    });
    expect(googleEmbed.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent",
    );
    const googleBatchEmbed = buildEmbeddingRequest({
      profile: {
        id: "g-emb",
        name: "Gemini Embed",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "models/gemini-embedding-2",
      },
      apiKey: "AIzaTest",
      inputs: ["attention", "transformers"],
    });
    expect(googleBatchEmbed.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents",
    );

    const ollamaEmbed = buildEmbeddingRequest({
      profile: {
        id: "ol-emb",
        name: "Ollama Local",
        category: "other",
        apiStyle: "openai",
        baseUrl: "http://127.0.0.1:11434",
        model: "nomic-embed-text",
        apiKeyRequired: false,
      },
      apiKey: "",
      inputs: ["attention"],
    });
    expect(ollamaEmbed.url).toBe("http://127.0.0.1:11434/api/embed");
    const parsedOllama = parseEmbeddingResponse("openai", "nomic-embed-text", {
      embeddings: [[0.1, 0.2, 0.3]],
    });
    expect(parsedOllama.vectors).toEqual([[0.1, 0.2, 0.3]]);
    expect(parsedOllama.dimensions).toBe(3);
  });

  it("never emits raw image blocks inside assistant turns for Claude, OpenAI, or Gemini follow-up requests", () => {
    const messages = [
      {
        role: "user" as const,
        parts: [
          { type: "text" as const, text: "Draw a blueprint" },
          { type: "image" as const, mimeType: "image/png", dataBase64: "VVNFUg==" },
        ],
      },
      {
        role: "assistant" as const,
        parts: [
          { type: "text" as const, text: "Figure 6." },
          { type: "image" as const, mimeType: "image/png", dataBase64: "R0VO" },
        ],
      },
      {
        role: "user" as const,
        parts: [{ type: "text" as const, text: "Now generate a simple SVG." }],
      },
    ];

    const claudeReq = buildProviderRequest({
      profile: {
        id: "p-claude",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      apiKey: "sk-ant-test",
      messages,
      stream: true,
    });
    const claudeMsgs = claudeReq.body.messages as Array<{
      role: string;
      content: Array<{ type: string; text?: string }>;
    }>;
    expect(claudeMsgs[0]?.content.some((b) => b.type === "image")).toBe(true);
    expect(claudeMsgs[1]?.role).toBe("assistant");
    expect(claudeMsgs[1]?.content.some((b) => b.type === "image")).toBe(false);
    expect(claudeMsgs[1]?.content.some((b) => b.type === "text" && b.text === "[Generated image]")).toBe(true);

    const openAiChatReq = buildProviderRequest({
      profile: {
        id: "p-oai-chat",
        name: "DeepSeek",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
      apiKey: "sk-ds-test",
      messages,
      stream: true,
    });
    const openAiChatMsgs = openAiChatReq.body.messages as Array<{ role: string; content: unknown }>;
    expect(Array.isArray(openAiChatMsgs[0]?.content)).toBe(true);
    expect(openAiChatMsgs[1]?.role).toBe("assistant");
    expect(typeof openAiChatMsgs[1]?.content).toBe("string");
    expect(String(openAiChatMsgs[1]?.content)).toContain("[Generated image]");

    const geminiReq = buildProviderRequest({
      profile: {
        id: "p-gem",
        name: "Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.6-flash",
      },
      apiKey: "AIzaTest",
      messages,
      stream: true,
    });
    const geminiContents = geminiReq.body.contents as Array<{
      role: string;
      parts: Array<Record<string, unknown>>;
    }>;
    expect(geminiContents[0]?.parts.some((p) => "inlineData" in p)).toBe(true);
    expect(geminiContents[1]?.role).toBe("model");
    expect(geminiContents[1]?.parts.some((p) => "inlineData" in p)).toBe(false);
  });

  it("serializes every built-in Zotero tool cleanly across all 4 providers, normalizes malformed MCP schemas, and isolates rejected MCP tools without disabling Zotero tools", async () => {
    const allZoteroTools: ToolDefinition[] = [...BUILTIN_ZOTERO_TOOLS, GENERATE_IMAGE_TOOL];
    const malformedMcpTool: ToolDefinition = {
      name: "mcp_broken_tool",
      description: "",
      parameters: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: "urn:broken",
        required: [],
      },
    };
    const duplicateZoteroTool: ToolDefinition = {
      name: "assign_collections",
      description: "Duplicate should be deduplicated",
      parameters: { type: "object", properties: {} },
    };
    const combined = [...allZoteroTools, malformedMcpTool, duplicateZoteroTool];
    const expectedCount = allZoteroTools.length + 1;

    const assertValidSchema = (schema: Record<string, unknown>) => {
      expect(schema.type).toBe("object");
      expect(schema.properties && typeof schema.properties === "object").toBe(true);
      expect("$schema" in schema).toBe(false);
      expect("$id" in schema).toBe(false);
      if ("required" in schema) {
        expect(Array.isArray(schema.required) && schema.required.length > 0).toBe(true);
      }
    };

    const profiles: ProviderProfile[] = [
      {
        id: "p-cl",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-5-5",
      },
      {
        id: "p-oai",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5.4",
      },
      {
        id: "p-compat",
        name: "DeepSeek",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
      {
        id: "p-gem",
        name: "Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.6-flash",
      },
    ];

    for (const profile of profiles) {
      const req = buildProviderRequest({
        profile,
        apiKey: "test-key",
        messages: [{ role: "user", parts: [{ type: "text", text: "Organize this paper" }] }],
        tools: combined,
        enableNativeTools: false,
        stream: true,
      });

      if (profile.category === "claude") {
        const list = req.body.tools as Array<{ name: string; description: string; input_schema: Record<string, unknown> }>;
        expect(list).toHaveLength(expectedCount);
        for (const t of list) {
          expect(t.description.length).toBeGreaterThan(0);
          assertValidSchema(t.input_schema);
        }
      } else if (profile.category === "openai") {
        const list = req.body.tools as Array<{ name: string; parameters: Record<string, unknown> }>;
        expect(list).toHaveLength(expectedCount);
        for (const t of list) assertValidSchema(t.parameters);
      } else if (profile.category === "google") {
        const decls = (
          (req.body.tools as Array<{ functionDeclarations: Array<{ name: string; parametersJsonSchema: Record<string, unknown> }> }>)[0]
            ?.functionDeclarations ?? []
        );
        expect(decls).toHaveLength(expectedCount);
        for (const t of decls) assertValidSchema(t.parametersJsonSchema);
      } else {
        const list = req.body.tools as Array<{ function: { name: string; parameters: Record<string, unknown> } }>;
        expect(list).toHaveLength(expectedCount);
        for (const t of list) assertValidSchema(t.function.parameters);
      }
    }

    // Normalization preserves valid schemas and strips unsupported keywords/empty required
    expect(
      normalizeToolParametersSchema({
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: { nested: { type: "object" } },
        required: [],
      }),
    ).toEqual({
      type: "object",
      properties: { nested: { type: "object", properties: {} } },
    });

    // External MCP tool schema rejection isolates ONLY `mcp_*` tools and keeps Zotero tools active!
    const seenToolNamesPerAttempt: string[][] = [];
    const executedTools: string[] = [];
    let toolFallbackCalled = false;
    const isolatedRes = await runChatWithTools({
      profile: profiles[2]!,
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Tag this paper" }] }],
      tools: [SAMPLE_TOOL, malformedMcpTool],
      executeTool: async (c) => {
        executedTools.push(c.name);
        return { toolCallId: c.id, name: c.name, content: '{"ok":true}' };
      },
      callbacks: {
        onToolFallback: () => {
          toolFallbackCalled = true;
        },
      },
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          tools?: Array<{ function: { name: string } }>;
        };
        const names = (body.tools ?? []).map((t) => t.function.name);
        seenToolNamesPerAttempt.push(names);
        if (seenToolNamesPerAttempt.length === 1) {
          return new Response(
            JSON.stringify({ error: { message: "Invalid schema for tool mcp_broken_tool" } }),
            { status: 400 },
          );
        }
        if (seenToolNamesPerAttempt.length === 2) {
          return sseResponse([
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_zot_1",
                        function: { name: "get_active_paper_metadata", arguments: "{}" },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
            "data: [DONE]\n\n",
          ]);
        }
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Zotero tool succeeded!" } }] })}\n\n`,
          "data: [DONE]\n\n",
        ]);
      },
    });

    expect(toolFallbackCalled).toBe(false);
    expect(seenToolNamesPerAttempt[0]).toEqual(["get_active_paper_metadata", "mcp_broken_tool"]);
    expect(seenToolNamesPerAttempt[1]).toEqual(["get_active_paper_metadata"]);
    expect(executedTools).toEqual(["get_active_paper_metadata"]);
    expect(isolatedRes.text).toBe("Zotero tool succeeded!");
  });

  it("handles double-encoded/fenced tool JSON, OpenAI Responses output_item.done finalization, Ollama parallel/repeated tool chunks, Gemini monotonic IDs, and synthesis fallback", async () => {
    // 1. safeParseToolArguments recovers double-encoded JSON, markdown code fences, and surrounding text
    expect(safeParseToolArguments(JSON.stringify('{"itemKey":"ABC123","addTags":["ML"]}'))).toEqual({
      itemKey: "ABC123",
      addTags: ["ML"],
    });
    expect(safeParseToolArguments("```json\n{\"itemKey\":\"XYZ\"}\n```")).toEqual({ itemKey: "XYZ" });
    expect(safeParseToolArguments('Here are the args: {"noteKey":"N1","findText":"old"} done.')).toEqual({
      noteKey: "N1",
      findText: "old",
    });

    // 2. Gemini synthetic call IDs never collide across separate SSE chunks
    const gemA = parseProviderSseEvent("google", {
      event: "message",
      data: JSON.stringify({
        candidates: [{ content: { parts: [{ functionCall: { name: "list_library_taxonomy", args: {} } }] } }],
      }),
    });
    const gemB = parseProviderSseEvent("google", {
      event: "message",
      data: JSON.stringify({
        candidates: [{ content: { parts: [{ functionCall: { name: "get_active_paper_metadata", args: {} } }] } }],
      }),
    });
    expect(gemA?.completedToolCalls?.[0]?.id).toBeTruthy();
    expect(gemB?.completedToolCalls?.[0]?.id).toBeTruthy();
    expect(gemA?.completedToolCalls?.[0]?.id).not.toBe(gemB?.completedToolCalls?.[0]?.id);

    // 3. OpenAI Responses API finalizes `call_id` and `arguments` from `output_item.done` even without argument deltas
    const oaiResponsesCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
    const seenOaiBodies: Array<Record<string, unknown>> = [];
    const oaiResponsesResult = await runChatWithTools({
      profile: {
        id: "p-oai-resp",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5.4",
      },
      apiKey: "sk-oai",
      messages: [{ role: "user", parts: [{ type: "text", text: "Assign collection" }] }],
      tools: [SAMPLE_TOOL],
      enableNativeTools: false,
      executeTool: async (c) => {
        oaiResponsesCalls.push({ id: c.id, name: c.name, args: c.parsedArguments });
        return { toolCallId: c.id, name: c.name, content: '{"ok":true}' };
      },
      fetchImpl: async (_url, init) => {
        seenOaiBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        if (seenOaiBodies.length === 1) {
          return sseResponse([
            `event: response.output_item.added\ndata: ${JSON.stringify({
              type: "response.output_item.added",
              output_index: 0,
              item: { type: "function_call", id: "fc_temp", name: "get_active_paper_metadata" },
            })}\n\n`,
            `event: response.output_item.done\ndata: ${JSON.stringify({
              type: "response.output_item.done",
              output_index: 0,
              item: {
                type: "function_call",
                id: "fc_temp",
                call_id: "call_final_99",
                name: "get_active_paper_metadata",
                arguments: '{"itemKey":"PAPER99"}',
              },
            })}\n\n`,
            `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed" })}\n\n`,
          ]);
        }
        return sseResponse([
          `event: response.output_text.delta\ndata: ${JSON.stringify({
            type: "response.output_text.delta",
            delta: "Synced call_id cleanly.",
          })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed" })}\n\n`,
        ]);
      },
    });
    expect(oaiResponsesCalls).toEqual([
      { id: "call_final_99", name: "get_active_paper_metadata", args: { itemKey: "PAPER99" } },
    ]);
    const secondInput = (seenOaiBodies[1]?.input ?? []) as Array<{ type?: string; call_id?: string }>;
    expect(secondInput.some((it) => it.type === "function_call_output" && it.call_id === "call_final_99")).toBe(
      true,
    );
    expect(oaiResponsesResult.text).toBe("Synced call_id cleanly.");

    // 4. Ollama / OpenAI-compatible repeated tool name + colliding `index: 0` parallel tool calls + `maxSteps` synthesis fallback
    const executedCompatCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
    let compatReqCount = 0;
    const compatRes = await runChatWithTools({
      profile: {
        id: "p-compat-proxy",
        name: "Custom Proxy",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://proxy.example.com/v1",
        model: "qwen-2.5-72b",
      },
      apiKey: "sk-proxy",
      maxSteps: 1,
      messages: [{ role: "user", parts: [{ type: "text", text: "Tag and file paper" }] }],
      tools: [
        SAMPLE_TOOL,
        {
          name: "manage_tags",
          description: "Manage tags",
          parameters: { type: "object", properties: {} },
        },
      ],
      executeTool: async (c) => {
        executedCompatCalls.push({ id: c.id, name: c.name, args: c.parsedArguments });
        return { toolCallId: c.id, name: c.name, content: '{"ok":true}' };
      },
      fetchImpl: async (_url, init) => {
        compatReqCount += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        if (compatReqCount === 1) {
          // Two parallel calls that BOTH omit `index` (defaulting to 0) AND repeat the full tool name across chunks
          return sseResponse([
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [{ id: "tc_1", function: { name: "manage_tags", arguments: '{"a":' } }],
                  },
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [{ id: "tc_1", function: { name: "manage_tags", arguments: "1}" } }],
                  },
                },
              ],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        id: "tc_2",
                        function: { name: "get_active_paper_metadata", arguments: '{"itemKey":"P2"}' },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
            "data: [DONE]\n\n",
          ]);
        }
        // Synthesis pass #1 rejects `tool_choice: "none"` -> client retries cleanly without `tools`
        if (body.tool_choice === "none") {
          return new Response(
            JSON.stringify({ error: { message: "Unsupported tool_choice: none" } }),
            { status: 400 },
          );
        }
        expect(body.tools).toBeUndefined();
        return sseResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "All Zotero actions finished." } }] })}\n\n`,
          "data: [DONE]\n\n",
        ]);
      },
    });
    expect(executedCompatCalls).toEqual([
      { id: "tc_1", name: "manage_tags", args: { a: 1 } },
      { id: "tc_2", name: "get_active_paper_metadata", args: { itemKey: "P2" } },
    ]);
    expect(compatRes.text).toBe("All Zotero actions finished.");
  });

  it("adapts multimodal history safely across vision, text-only, SVG, and consecutive-turn Gemini switches", async () => {
    const { adaptMessagesForModelCapabilities } = await import("../../src/core/providers/adapters");
    const svgB64 = btoa('<svg><rect width="10" height="10"/></svg>');
    const rawHistory = [
      {
        role: "assistant" as const,
        parts: [{ type: "compaction" as const, encryptedContent: "enc_123" }],
      },
      {
        role: "user" as const,
        parts: [
          { type: "text" as const, text: "Inspect these two visuals" },
          { type: "image" as const, mimeType: "image/jpg", dataBase64: "SlBHRw==" },
          { type: "image" as const, mimeType: "image/svg+xml", dataBase64: svgB64 },
        ],
      },
      {
        role: "user" as const,
        parts: [{ type: "text" as const, text: "Follow-up user message" }],
      },
    ];

    // 1. Vision model on Claude/Gemini: strips foreign OpenAI compaction, normalizes image/jpg -> image/jpeg, converts SVG to readable markup
    const visionAdapted = adaptMessagesForModelCapabilities(rawHistory, {
      supportsVision: true,
      allowOpaqueCompaction: false,
      modelName: "gemini-3.8-flash",
    });
    expect(visionAdapted.some((m) => m.parts.some((p) => p.type === "compaction"))).toBe(false);
    expect(visionAdapted[0]?.parts).toContainEqual({
      type: "image",
      mimeType: "image/jpeg",
      dataBase64: "SlBHRw==",
    });
    expect(
      visionAdapted[0]?.parts.some(
        (p) => p.type === "text" && p.text.includes('<svg><rect width="10" height="10"/></svg>'),
      ),
    ).toBe(true);

    // Gemini merges consecutive user turns cleanly
    const gemReq = buildProviderRequest({
      profile: {
        id: "p-gem-merge",
        name: "Gemini",
        category: "google",
        apiStyle: "google",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.8-flash",
      },
      apiKey: "AIzaTest",
      messages: visionAdapted,
      stream: true,
    });
    const gemContents = gemReq.body.contents as Array<{ role: string; parts: unknown[] }>;
    expect(gemContents).toHaveLength(1);
    expect(gemContents[0]?.role).toBe("user");

    // 2. Switching to a text-only model replaces raster images with descriptive text (zero raw image blocks!)
    const textOnlyAdapted = adaptMessagesForModelCapabilities(rawHistory, {
      supportsVision: false,
      allowOpaqueCompaction: false,
      modelName: "deepseek-reasoner",
    });
    expect(textOnlyAdapted.some((m) => m.parts.some((p) => p.type === "image"))).toBe(false);
    expect(
      textOnlyAdapted[0]?.parts.some(
        (p) => p.type === "text" && p.text.includes("deepseek-reasoner"),
      ),
    ).toBe(true);
  });

  it("serializes reasoning_effort and thinking controls for DeepSeek, OpenRouter, xAI/Qwen/Kimi/GLM, and surfaces Gemini promptFeedback blocks", () => {
    const dsProfile: ProviderProfile = {
      id: "p-ds-flash",
      name: "DeepSeek",
      category: "other",
      apiStyle: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-flash",
    };
    const dsHigh = buildProviderRequest({
      profile: dsProfile,
      apiKey: "sk-ds",
      messages: [{ role: "user", parts: [{ type: "text", text: "Prove theorem 1" }] }],
      stream: true,
      reasoningEffort: "high",
    });
    expect(dsHigh.body.reasoning_effort).toBe("high");
    expect(dsHigh.body.thinking).toEqual({ type: "enabled" });

    const dsOff = buildProviderRequest({
      profile: dsProfile,
      apiKey: "sk-ds",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      stream: true,
      reasoningEffort: "off",
    });
    expect(dsOff.body.reasoning_effort).toBe("none");
    expect(dsOff.body.thinking).toEqual({ type: "disabled" });

    // Third-party OpenAI-compat proxy hosting DeepSeek sends standard reasoning_effort without non-standard thinking
    const dsProxy = buildProviderRequest({
      profile: {
        ...dsProfile,
        baseUrl: "https://gateway.example/v1",
        model: "deepseek-v4-pro",
      },
      apiKey: "sk-gw",
      messages: [{ role: "user", parts: [{ type: "text", text: "Analyze" }] }],
      stream: true,
      reasoningEffort: "max",
    });
    expect(dsProxy.body.reasoning_effort).toBe("max");
    expect(dsProxy.body.thinking).toBeUndefined();

    // DeepSeek Anthropic-compatible endpoint disables thinking when effort is "off"
    const dsAnthropicOff = buildProviderRequest({
      profile: {
        id: "p-ds-ant",
        name: "DeepSeek Anthropic",
        category: "other",
        apiStyle: "claude",
        baseUrl: "https://api.deepseek.com/anthropic",
        model: "deepseek-flash",
      },
      apiKey: "sk-ds",
      messages: [{ role: "user", parts: [{ type: "text", text: "Quick reply" }] }],
      stream: true,
      reasoningEffort: "off",
    });
    expect(dsAnthropicOff.body.thinking).toEqual({ type: "disabled" });

    // xAI Grok & Qwen send standard reasoning_effort including "none" when turned off
    const grokOff = buildProviderRequest({
      profile: {
        id: "p-grok",
        name: "xAI",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://api.x.ai/v1",
        model: "grok-4",
      },
      apiKey: "xai-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }],
      stream: true,
      reasoningEffort: "off",
    });
    expect(grokOff.body.reasoning_effort).toBe("none");

    // OpenRouter preserves xhigh reasoning effort
    const orXHigh = buildProviderRequest({
      profile: {
        id: "p-or-xh",
        name: "OpenRouter",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "deepseek/deepseek-v4-pro",
      },
      apiKey: "sk-or",
      messages: [{ role: "user", parts: [{ type: "text", text: "Deep dive" }] }],
      stream: true,
      reasoningEffort: "xhigh",
    });
    expect(orXHigh.body.reasoning).toEqual({ effort: "xhigh" });

    // Gemini promptFeedback block without candidates surfaces as streamError instead of silent empty output
    const blockedChunk = parseProviderSseEvent("google", {
      event: "message",
      data: JSON.stringify({
        promptFeedback: { blockReason: "SAFETY", blockReasonMessage: "Blocked by safety filter." },
      }),
    });
    expect(blockedChunk?.streamError).toContain("SAFETY");
  });
});
