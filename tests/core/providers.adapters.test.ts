import { describe, expect, it } from "vitest";
import {
  buildEmbeddingRequest,
  buildProviderRequest,
  parseEmbeddingResponse,
  parseProviderSseEvent,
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
    const gemActivities: Array<{ id: string; name: string; status: string }> = [];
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
});
