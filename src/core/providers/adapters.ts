import type {
  ApiWireStyle,
  EmbeddingResult,
  GeneratedAudioOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  ModelCapabilities,
  ProviderProfile,
  ReasoningEffort,
  TokenUsage,
  ToolCall,
  ToolDefinition,
} from "../types";
import { normalizeBaseUrl, resolveApiStyle, resolveModelCapabilities } from "./catalog";
import type { SseEvent } from "./sse";

export interface BuiltProviderRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export interface ToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  argumentsDelta?: string;
}

export interface ParsedStreamChunk {
  textDelta?: string;
  reasoningDelta?: string;
  reasoningStarted?: boolean;
  reasoningSignatureDelta?: string;
  image?: GeneratedImageOutput;
  audio?: GeneratedAudioOutput;
  toolCallDeltas?: ToolCallDelta[];
  completedToolCalls?: ToolCall[];
  usage?: Partial<TokenUsage>;
  done?: boolean;
}

const ANTHROPIC_BUDGET_MAP: Record<Exclude<ReasoningEffort, "off">, number> = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576,
  max: 32768,
};

const GEMINI_BUDGET_MAP: Record<ReasoningEffort, number> = {
  off: 0,
  minimal: 512,
  low: 1024,
  medium: 8192,
  high: 24576,
  xhigh: 24576,
  max: 24576,
};

export function safeParseToolArguments(rawJson: string): Record<string, unknown> {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return {};
  }
}

function mergeCustomHeaders(
  base: Record<string, string>,
  custom?: Record<string, string>,
): Record<string, string> {
  if (!custom) {
    return base;
  }
  const merged = { ...base };
  for (const [k, v] of Object.entries(custom)) {
    const key = k.trim();
    if (key && typeof v === "string" && v.trim()) {
      merged[key] = v.trim();
    }
  }
  return merged;
}

function buildOpenAiResponsesInput(messages: LlmChatMessage[]): {
  instructions?: string;
  input: Array<Record<string, unknown>>;
} {
  const instructionsParts: string[] = [];
  const input: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      const text = msg.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("\n")
        .trim();
      if (text) {
        instructionsParts.push(text);
      }
      continue;
    }

    const toolResults = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_result" }> =>
        p.type === "tool_result",
    );
    if (toolResults.length > 0) {
      for (const tr of toolResults) {
        input.push({
          type: "function_call_output",
          call_id: tr.toolResult.toolCallId,
          output: tr.toolResult.content,
        });
      }
      continue;
    }

    const toolCalls = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_call" }> =>
        p.type === "tool_call",
    );
    const textParts = msg.parts.filter(
      (p): p is { type: "text"; text: string } => p.type === "text",
    );
    const imageParts = msg.parts.filter(
      (p): p is { type: "image"; mimeType: string; dataBase64: string } => p.type === "image",
    );

    if (msg.role === "assistant") {
      const assistantText = textParts.map((p) => p.text).join("\n").trim();
      if (assistantText) {
        input.push({
          role: "assistant",
          content: [{ type: "output_text", text: assistantText }],
        });
      }
      for (const tc of toolCalls) {
        input.push({
          type: "function_call",
          call_id: tc.toolCall.id,
          name: tc.toolCall.name,
          arguments: tc.toolCall.argumentsJson || JSON.stringify(tc.toolCall.parsedArguments),
        });
      }
      continue;
    }

    const content: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "text" && part.text.length > 0) {
        content.push({ type: "input_text", text: part.text });
      } else if (part.type === "image") {
        content.push({
          type: "input_image",
          image_url: `data:${part.mimeType};base64,${part.dataBase64}`,
        });
      }
    }
    if (content.length > 0) {
      input.push({ role: "user", content });
    } else if (imageParts.length === 0 && textParts.length > 0) {
      input.push({
        role: "user",
        content: [{ type: "input_text", text: textParts.map((p) => p.text).join("\n") }],
      });
    }
  }

  return {
    instructions: instructionsParts.length > 0 ? instructionsParts.join("\n\n") : undefined,
    input,
  };
}

function buildOpenAiMessages(messages: LlmChatMessage[]): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    const toolResults = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_result" }> =>
        p.type === "tool_result",
    );
    if (toolResults.length > 0) {
      for (const tr of toolResults) {
        out.push({
          role: "tool",
          tool_call_id: tr.toolResult.toolCallId,
          content: tr.toolResult.content,
        });
      }
      continue;
    }

    const toolCalls = msg.parts.filter(
      (p): p is Extract<LlmChatMessage["parts"][number], { type: "tool_call" }> =>
        p.type === "tool_call",
    );
    const textParts = msg.parts.filter(
      (p): p is { type: "text"; text: string } => p.type === "text",
    );
    const imageParts = msg.parts.filter(
      (p): p is { type: "image"; mimeType: string; dataBase64: string } => p.type === "image",
    );

    if (msg.role === "assistant" && toolCalls.length > 0) {
      const text = textParts.map((p) => p.text).join("\n");
      out.push({
        role: "assistant",
        content: text || null,
        tool_calls: toolCalls.map((tc) => ({
          id: tc.toolCall.id,
          type: "function",
          function: {
            name: tc.toolCall.name,
            arguments: tc.toolCall.argumentsJson || JSON.stringify(tc.toolCall.parsedArguments),
          },
        })),
      });
      continue;
    }

    if (imageParts.length === 0) {
      out.push({
        role: msg.role,
        content: textParts.map((p) => p.text).join("\n"),
      });
    } else {
      out.push({
        role: msg.role,
        content: msg.parts
          .filter((p) => p.type === "text" || p.type === "image")
          .map((part) =>
            part.type === "text"
              ? { type: "text", text: part.text }
              : {
                  type: "image_url",
                  image_url: { url: `data:${part.mimeType};base64,${part.dataBase64}` },
                },
          ),
      });
    }
  }

  return out;
}

function buildAnthropicMessages(messages: LlmChatMessage[]): {
  system?: string;
  messages: Array<Record<string, unknown>>;
} {
  const systemParts: string[] = [];
  const chatMessages: Array<Record<string, unknown>> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      const text = msg.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("\n")
        .trim();
      if (text) {
        systemParts.push(text);
      }
      continue;
    }

    const contentBlocks: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "thinking") {
        contentBlocks.push({
          type: "thinking",
          thinking: part.thinking,
          signature: part.signature,
        });
      } else if (part.type === "text") {
        if (part.text.length > 0) {
          contentBlocks.push({ type: "text", text: part.text });
        }
      } else if (part.type === "image") {
        contentBlocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: part.mimeType,
            data: part.dataBase64,
          },
        });
      } else if (part.type === "tool_call") {
        contentBlocks.push({
          type: "tool_use",
          id: part.toolCall.id,
          name: part.toolCall.name,
          input: part.toolCall.parsedArguments,
        });
      } else if (part.type === "tool_result") {
        contentBlocks.push({
          type: "tool_result",
          tool_use_id: part.toolResult.toolCallId,
          content: part.toolResult.content,
          ...(part.toolResult.isError ? { is_error: true } : {}),
        });
      }
    }

    if (contentBlocks.length > 0) {
      chatMessages.push({ role: msg.role, content: contentBlocks });
    }
  }

  return {
    system: systemParts.length > 0 ? systemParts.join("\n\n") : undefined,
    messages: chatMessages,
  };
}

function buildGeminiPayload(
  messages: LlmChatMessage[],
  caps: ModelCapabilities,
  reasoningEffort: ReasoningEffort | undefined,
  tools?: ToolDefinition[],
  maxOutputTokens?: number,
): Record<string, unknown> {
  const systemParts: Array<{ text: string }> = [];
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];

  for (const msg of messages) {
    if (msg.role === "system") {
      for (const part of msg.parts) {
        if (part.type === "text" && part.text.trim()) {
          systemParts.push({ text: part.text });
        }
      }
      continue;
    }

    const parts: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "text") {
        if (part.text.length > 0) {
          parts.push({ text: part.text });
        }
      } else if (part.type === "image") {
        parts.push({
          inlineData: {
            mimeType: part.mimeType,
            data: part.dataBase64,
          },
        });
      } else if (part.type === "tool_call") {
        const functionCall: Record<string, unknown> = {
          name: part.toolCall.name,
          args: part.toolCall.parsedArguments,
        };
        if (part.toolCall.id && !part.toolCall.id.startsWith("gemini-call-")) {
          functionCall.id = part.toolCall.id;
        }
        parts.push({
          functionCall,
          ...(part.toolCall.thoughtSignature
            ? { thoughtSignature: part.toolCall.thoughtSignature }
            : {}),
        });
      } else if (part.type === "tool_result") {
        const functionResponse: Record<string, unknown> = {
          name: part.toolResult.name,
          response: {
            result: part.toolResult.content,
            ...(part.toolResult.isError ? { error: true } : {}),
          },
        };
        if (part.toolResult.toolCallId && !part.toolResult.toolCallId.startsWith("gemini-call-")) {
          functionResponse.id = part.toolResult.toolCallId;
        }
        parts.push({ functionResponse });
      }
    }

    if (parts.length > 0) {
      contents.push({
        role: msg.role === "assistant" ? "model" : "user",
        parts,
      });
    }
  }

  const generationConfig: Record<string, unknown> = {};
  if (maxOutputTokens) {
    generationConfig.maxOutputTokens = maxOutputTokens;
  }

  if (reasoningEffort && caps.thinkingStrategy === "gemini-level") {
    if (reasoningEffort === "off") {
      generationConfig.thinkingConfig = {
        thinkingBudget: 0,
      };
    } else {
      const level =
        reasoningEffort === "xhigh" || reasoningEffort === "max" ? "high" : reasoningEffort;
      generationConfig.thinkingConfig = {
        thinkingLevel: level,
        includeThoughts: true,
      };
    }
  } else if (reasoningEffort && caps.thinkingStrategy === "gemini-budget") {
    const budget = GEMINI_BUDGET_MAP[reasoningEffort];
    generationConfig.thinkingConfig =
      budget === 0 ? { thinkingBudget: 0 } : { thinkingBudget: budget, includeThoughts: true };
  }

  const body: Record<string, unknown> = { contents };
  if (systemParts.length > 0) {
    body.systemInstruction = { parts: systemParts };
  }
  if (Object.keys(generationConfig).length > 0) {
    body.generationConfig = generationConfig;
  }
  if (tools && tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parametersJsonSchema: tool.parameters,
        })),
      },
    ];
  }
  return body;
}

export function buildProviderRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  stream: boolean;
  reasoningEffort?: ReasoningEffort;
  includeReasoningSummary?: boolean;
  tools?: ToolDefinition[];
  maxOutputTokens?: number;
}): BuiltProviderRequest {
  const {
    profile,
    apiKey,
    messages,
    stream,
    reasoningEffort,
    includeReasoningSummary = stream,
    tools,
    maxOutputTokens,
  } = options;
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const caps = resolveModelCapabilities(
    profile.category,
    apiStyle,
    profile.model,
    profile.reasoningEffortsOverride,
    baseUrl,
    profile.capabilitiesOverride,
  );

  if (apiStyle === "claude") {
    const { system, messages: anthropicMessages } = buildAnthropicMessages(messages);
    const body: Record<string, unknown> = {
      model: profile.model,
      max_tokens: maxOutputTokens ?? 8192,
      stream,
      messages: anthropicMessages,
    };
    if (system) {
      body.system = system;
    }

    if (tools && tools.length > 0) {
      body.tools = tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      }));
    }

    if (reasoningEffort && reasoningEffort !== "off") {
      if (caps.thinkingStrategy === "anthropic-adaptive") {
        const effort = reasoningEffort === "minimal" ? "low" : reasoningEffort;
        body.thinking = { type: "adaptive", display: "summarized" };
        body.output_config = { effort };
        if (!maxOutputTokens) {
          body.max_tokens = 16000;
        }
      } else if (caps.thinkingStrategy === "anthropic-budget") {
        const budget = ANTHROPIC_BUDGET_MAP[reasoningEffort];
        body.thinking = { type: "enabled", budget_tokens: budget };
        const minMax = budget + 4096;
        if (typeof body.max_tokens === "number" && body.max_tokens < minMax) {
          body.max_tokens = minMax;
        }
      }
    }

    const baseHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (apiKey.trim()) {
      baseHeaders["x-api-key"] = apiKey.trim();
    }

    return {
      url: `${baseUrl}/messages`,
      headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
      body,
    };
  }

  if (apiStyle === "google") {
    const action = stream ? "streamGenerateContent?alt=sse" : "generateContent";
    const encodedModel = encodeURIComponent(profile.model);
    const body = buildGeminiPayload(messages, caps, reasoningEffort, tools, maxOutputTokens);
    const headers = mergeCustomHeaders(
      {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      profile.customHeaders,
    );
    return {
      url: `${baseUrl}/models/${encodedModel}:${action}`,
      headers,
      body,
    };
  }

  // Official OpenAI Series uses OpenAI's official Responses API (`POST https://api.openai.com/v1/responses`),
  // which natively supports GPT-5.4 / GPT-6.2 reasoning + simultaneous tool calling.
  if (profile.category === "openai") {
    const { instructions, input } = buildOpenAiResponsesInput(messages);
    const body: Record<string, unknown> = {
      model: profile.model,
      input,
      stream,
      store: false,
    };
    if (instructions) {
      body.instructions = instructions;
    }
    if (tools && tools.length > 0) {
      body.tools = tools.map((tool) => ({
        type: "function",
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      }));
    }
    if (maxOutputTokens) {
      body.max_output_tokens = maxOutputTokens;
    }
    if (reasoningEffort && caps.thinkingStrategy === "openai-effort") {
      const lowerModel = profile.model.toLowerCase();
      const supportsMaxEffort = /^gpt-[6-9]/.test(lowerModel) || /^gpt-5\.[6-9]/.test(lowerModel);
      const supportsNoneEffort = !supportsMaxEffort && /^gpt-5\.[1-5]/.test(lowerModel);
      if (reasoningEffort === "off") {
        if (supportsNoneEffort) {
          body.reasoning = { effort: "none" };
        } else if (/^gpt-5(?:$|[-.])/.test(lowerModel) && !supportsMaxEffort) {
          body.reasoning = { effort: "minimal" };
        }
      } else {
        const mapped =
          reasoningEffort === "max" && !supportsMaxEffort ? "high" : reasoningEffort;
        body.reasoning = includeReasoningSummary
          ? { effort: mapped, summary: "auto" }
          : { effort: mapped };
      }
    }

    const baseHeaders: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey.trim()) {
      baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
    }

    return {
      url: `${baseUrl}/responses`,
      headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
      body,
    };
  }

  // OpenAI-compatible wire style ("Others" with OpenAI-style: DeepSeek, OpenRouter, Ollama, LM Studio, etc.)
  const body: Record<string, unknown> = {
    model: profile.model,
    messages: buildOpenAiMessages(messages),
    stream,
  };

  const isLocalHost = /localhost|127\.0\.0\.1/.test(baseUrl);
  if (stream && !isLocalHost) {
    body.stream_options = { include_usage: true };
  }

  if (tools && tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
    body.tool_choice = "auto";
  }

  if (maxOutputTokens) {
    const usesMaxCompletionTokens =
      !baseUrl.toLowerCase().includes("openrouter") &&
      /^(?:gpt-[5-9]|o[134](?:$|[-.]))/i.test(profile.model) &&
      caps.thinkingStrategy === "openai-effort";
    if (usesMaxCompletionTokens) {
      body.max_completion_tokens = maxOutputTokens;
    } else {
      body.max_tokens = maxOutputTokens;
    }
  }

  if (reasoningEffort && caps.thinkingStrategy === "openai-effort") {
    const lowerModel = profile.model.toLowerCase();
    const supportsMaxEffort = /^gpt-[6-9]/.test(lowerModel) || /^gpt-5\.[6-9]/.test(lowerModel);
    const supportsNoneEffort = !supportsMaxEffort && /^gpt-5\.[1-5]/.test(lowerModel);
    if (reasoningEffort === "off") {
      if (supportsNoneEffort) {
        body.reasoning_effort = "none";
      } else if (/^gpt-5(?:$|[-.])/.test(lowerModel) && !supportsMaxEffort) {
        body.reasoning_effort = "minimal";
      }
    } else {
      const mapped =
        reasoningEffort === "max" && !supportsMaxEffort ? "high" : reasoningEffort;
      body.reasoning_effort = mapped;
    }
  } else if (reasoningEffort && caps.thinkingStrategy === "openrouter-reasoning") {
    if (reasoningEffort === "off") {
      body.reasoning = { enabled: false };
    } else {
      const mapped =
        reasoningEffort === "max" || reasoningEffort === "xhigh" ? "high" : reasoningEffort;
      body.reasoning = { effort: mapped };
    }
  }

  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
  }
  if (baseUrl.toLowerCase().includes("openrouter")) {
    baseHeaders["HTTP-Referer"] = "https://github.com/lemingshen/Prism";
    baseHeaders["X-Title"] = "Prism for Zotero";
  }

  return {
    url: `${baseUrl}/chat/completions`,
    headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
    body,
  };
}

export function parseProviderSseEvent(
  apiStyle: ApiWireStyle,
  evt: SseEvent,
): ParsedStreamChunk | null {
  const raw = evt.data.trim();
  if (!raw) {
    return null;
  }
  if (raw === "[DONE]") {
    return { done: true };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }

  if (apiStyle === "claude") {
    const eventType = String(parsed.type ?? evt.event);
    if (eventType === "message_start") {
      const message = parsed.message as { usage?: { input_tokens?: number } } | undefined;
      const inputTokens = message?.usage?.input_tokens;
      return typeof inputTokens === "number" ? { usage: { inputTokens } } : null;
    }
    if (eventType === "content_block_start") {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      const block = parsed.content_block as
        | { type?: string; id?: string; name?: string }
        | undefined;
      if (block?.type === "thinking") {
        return {
          reasoningStarted: true,
          ...(idx > 0 ? { reasoningDelta: "\n\n" } : {}),
        };
      }
      if (block?.type === "tool_use" && block.name) {
        return {
          toolCallDeltas: [
            {
              index: idx,
              id: block.id || `claude-tool-${idx}`,
              name: block.name,
            },
          ],
        };
      }
      return null;
    }
    if (eventType === "content_block_delta") {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      const delta = parsed.delta as
        | {
            type?: string;
            text?: string;
            thinking?: string;
            signature?: string;
            partial_json?: string;
          }
        | undefined;
      if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") {
        return { reasoningDelta: delta.thinking };
      }
      if (delta?.type === "signature_delta" && typeof delta.signature === "string") {
        return { reasoningSignatureDelta: delta.signature };
      }
      if (delta?.type === "text_delta" && typeof delta.text === "string") {
        return { textDelta: delta.text };
      }
      if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
        return {
          toolCallDeltas: [{ index: idx, argumentsDelta: delta.partial_json }],
        };
      }
      return null;
    }
    if (eventType === "message_delta") {
      const usage = parsed.usage as { output_tokens?: number } | undefined;
      return typeof usage?.output_tokens === "number"
        ? { usage: { outputTokens: usage.output_tokens } }
        : null;
    }
    if (eventType === "message_stop") {
      return { done: true };
    }
    return null;
  }

  if (apiStyle === "google") {
    const out: ParsedStreamChunk = {};
    const candidates = parsed.candidates as
      | Array<{
          content?: {
            parts?: Array<{
              text?: string;
              thought?: boolean;
              thoughtSignature?: string;
              inlineData?: { mimeType?: string; data?: string };
              functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
            }>;
          };
        }>
      | undefined;

    const parts = candidates?.[0]?.content?.parts ?? [];
    let toolCounter = 0;
    for (const part of parts) {
      if (part.functionCall?.name) {
        const args = part.functionCall.args ?? {};
        const call: ToolCall = {
          id: part.functionCall.id || `gemini-call-${Date.now().toString(36)}-${toolCounter++}`,
          name: part.functionCall.name,
          argumentsJson: JSON.stringify(args),
          parsedArguments: args,
          ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {}),
        };
        out.completedToolCalls = [...(out.completedToolCalls ?? []), call];
      } else if (part.inlineData?.data && part.inlineData.mimeType) {
        if (part.inlineData.mimeType.toLowerCase().startsWith("audio/")) {
          out.audio = {
            mimeType: part.inlineData.mimeType,
            dataBase64: part.inlineData.data,
          };
        } else {
          out.image = {
            mimeType: part.inlineData.mimeType,
            dataBase64: part.inlineData.data,
          };
        }
      } else if (typeof part.text === "string" && part.text.length > 0) {
        if (part.thought) {
          out.reasoningDelta = (out.reasoningDelta ?? "") + part.text;
        } else {
          out.textDelta = (out.textDelta ?? "") + part.text;
        }
      }
    }

    const usageMeta = parsed.usageMetadata as
      | {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
        }
      | undefined;
    if (usageMeta) {
      out.usage = {
        inputTokens: usageMeta.promptTokenCount ?? 0,
        outputTokens: usageMeta.candidatesTokenCount ?? 0,
        reasoningTokens: usageMeta.thoughtsTokenCount,
      };
    }

    return out.textDelta ||
      out.reasoningDelta ||
      out.image ||
      out.audio ||
      out.completedToolCalls ||
      out.usage
      ? out
      : null;
  }

  // OpenAI Responses API SSE events (`POST /v1/responses`)
  const responseEventType = typeof parsed.type === "string" ? parsed.type : evt.event;
  if (responseEventType.startsWith("response.")) {
    if (responseEventType === "response.output_text.delta" && typeof parsed.delta === "string") {
      return parsed.delta.length > 0 ? { textDelta: parsed.delta } : null;
    }
    if (
      (responseEventType === "response.reasoning_summary_text.delta" ||
        responseEventType === "response.reasoning_text.delta") &&
      typeof parsed.delta === "string"
    ) {
      return parsed.delta.length > 0 ? { reasoningDelta: parsed.delta } : null;
    }
    if (responseEventType === "response.reasoning_summary_part.added") {
      const summaryIdx = typeof parsed.summary_index === "number" ? parsed.summary_index : 0;
      return summaryIdx > 0
        ? { reasoningStarted: true, reasoningDelta: "\n\n" }
        : { reasoningStarted: true };
    }
    if (responseEventType === "response.output_item.added") {
      const item = parsed.item as
        | { type?: string; id?: string; call_id?: string; name?: string }
        | undefined;
      if (item?.type === "reasoning") {
        return { reasoningStarted: true };
      }
      if (item?.type === "function_call" && item.name) {
        const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
        return {
          toolCallDeltas: [
            {
              index: idx,
              id: item.call_id || item.id || `oai-call-${idx}`,
              name: item.name,
            },
          ],
        };
      }
      return null;
    }
    if (
      responseEventType === "response.function_call_arguments.delta" &&
      typeof parsed.delta === "string"
    ) {
      const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
      return {
        toolCallDeltas: [{ index: idx, argumentsDelta: parsed.delta }],
      };
    }
    if (responseEventType === "response.completed") {
      const responseObj = parsed.response as
        | {
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              output_tokens_details?: { reasoning_tokens?: number };
            };
          }
        | undefined;
      const usage = responseObj?.usage;
      return {
        done: true,
        ...(usage
          ? {
              usage: {
                inputTokens: usage.input_tokens ?? 0,
                outputTokens: usage.output_tokens ?? 0,
                reasoningTokens: usage.output_tokens_details?.reasoning_tokens,
              },
            }
          : {}),
      };
    }
    return null;
  }

  // OpenAI-compatible Chat Completions SSE chunks (`POST /v1/chat/completions`)
  const out: ParsedStreamChunk = {};
  const choices = parsed.choices as
    | Array<{
        delta?: {
          content?: string | null;
          reasoning_content?: string | null;
          reasoning?: string | null;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
        finish_reason?: string | null;
      }>
    | undefined;

  const delta = choices?.[0]?.delta;
  if (typeof delta?.reasoning_content === "string" && delta.reasoning_content.length > 0) {
    out.reasoningDelta = delta.reasoning_content;
  } else if (typeof delta?.reasoning === "string" && delta.reasoning.length > 0) {
    out.reasoningDelta = delta.reasoning;
  }
  if (typeof delta?.content === "string" && delta.content.length > 0) {
    out.textDelta = delta.content;
  }
  if (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) {
    out.toolCallDeltas = delta.tool_calls.map((tc, i) => ({
      index: typeof tc.index === "number" ? tc.index : i,
      id: tc.id,
      name: tc.function?.name,
      argumentsDelta: tc.function?.arguments,
    }));
  }

  const usage = parsed.usage as
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
      }
    | undefined;
  if (usage) {
    out.usage = {
      inputTokens: usage.prompt_tokens ?? 0,
      outputTokens: usage.completion_tokens ?? 0,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens,
    };
  }

  return out.textDelta || out.reasoningDelta || out.toolCallDeltas || out.usage ? out : null;
}

/**
 * Builds an embedding request for BYOK OpenAI-compatible endpoints (OpenAI, Ollama, LM Studio,
 * OpenRouter) or Google Gemini Embedding API (FR-1.3).
 */
export function buildEmbeddingRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  inputs: string[];
}): BuiltProviderRequest {
  const { profile, apiKey, inputs } = options;
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);

  if (apiStyle === "claude") {
    throw new Error(
      "Anthropic Claude API does not expose an embeddings endpoint. Configure an OpenAI, Google, or local Ollama profile for the Embedding role.",
    );
  }

  if (apiStyle === "google") {
    const encodedModel = encodeURIComponent(profile.model);
    const headers = mergeCustomHeaders(
      {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      profile.customHeaders,
    );

    if (inputs.length <= 1) {
      return {
        url: `${baseUrl}/models/${encodedModel}:embedContent`,
        headers,
        body: {
          content: { parts: [{ text: inputs[0] ?? "" }] },
        },
      };
    }

    return {
      url: `${baseUrl}/models/${encodedModel}:batchEmbedContents`,
      headers,
      body: {
        requests: inputs.map((text) => ({
          model: `models/${profile.model}`,
          content: { parts: [{ text }] },
        })),
      },
    };
  }

  // OpenAI-style /embeddings (OpenAI, Ollama, LM Studio, OpenRouter, custom)
  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return {
    url: `${baseUrl}/embeddings`,
    headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
    body: {
      model: profile.model,
      input: inputs.length === 1 ? inputs[0] : inputs,
    },
  };
}

export function parseEmbeddingResponse(
  apiStyle: ApiWireStyle,
  model: string,
  rawJson: unknown,
): EmbeddingResult {
  const obj = (rawJson ?? {}) as Record<string, unknown>;

  if (apiStyle === "google") {
    const vectors: number[][] = [];
    const single = obj.embedding as { values?: number[] } | undefined;
    if (Array.isArray(single?.values)) {
      vectors.push(single.values);
    }
    const batch = obj.embeddings as Array<{ values?: number[] }> | undefined;
    if (Array.isArray(batch)) {
      for (const item of batch) {
        if (Array.isArray(item?.values)) {
          vectors.push(item.values);
        }
      }
    }
    return {
      vectors,
      model,
      dimensions: vectors[0]?.length ?? 0,
    };
  }

  const data = obj.data as Array<{ index?: number; embedding?: number[] }> | undefined;
  const sorted = Array.isArray(data)
    ? [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    : [];
  const vectors = sorted
    .map((entry) => entry.embedding)
    .filter((vec): vec is number[] => Array.isArray(vec));
  const usage = obj.usage as { prompt_tokens?: number; total_tokens?: number } | undefined;

  return {
    vectors,
    model: typeof obj.model === "string" ? obj.model : model,
    dimensions: vectors[0]?.length ?? 0,
    inputTokens: usage?.prompt_tokens ?? usage?.total_tokens,
  };
}

/**
 * Builds a live `GET /models` discovery request for OpenAI-style, Claude-style, or Google Gemini.
 */
export function buildListModelsRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
}): { url: string; headers: Record<string, string> } {
  const { profile, apiKey } = options;
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);

  if (apiStyle === "claude") {
    const headers: Record<string, string> = {
      "anthropic-version": "2023-06-01",
    };
    if (apiKey.trim()) {
      headers["x-api-key"] = apiKey.trim();
    }
    return {
      url: `${baseUrl}/models?limit=100`,
      headers: mergeCustomHeaders(headers, profile.customHeaders),
    };
  }

  if (apiStyle === "google") {
    const headers: Record<string, string> = {};
    if (apiKey.trim()) {
      headers["x-goog-api-key"] = apiKey.trim();
    }
    return {
      url: `${baseUrl}/models?pageSize=100`,
      headers: mergeCustomHeaders(headers, profile.customHeaders),
    };
  }

  const headers: Record<string, string> = {};
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return {
    url: `${baseUrl}/models`,
    headers: mergeCustomHeaders(headers, profile.customHeaders),
  };
}

export function parseListModelsResponse(apiStyle: ApiWireStyle, rawJson: unknown): string[] {
  const obj = (rawJson ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const ids: string[] = [];

  const push = (id: unknown) => {
    if (typeof id !== "string") return;
    const cleaned = id.trim().replace(/^models\//, "");
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      ids.push(cleaned);
    }
  };

  if (apiStyle === "google") {
    const models = obj.models as Array<{ name?: string }> | undefined;
    if (Array.isArray(models)) {
      for (const m of models) {
        push(m?.name);
      }
    }
    return ids;
  }

  const data = obj.data as Array<{ id?: string }> | undefined;
  if (Array.isArray(data)) {
    for (const m of data) {
      push(m?.id);
    }
  }
  return ids;
}
