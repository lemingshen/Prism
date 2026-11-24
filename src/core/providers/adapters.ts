import type {
  ApiWireStyle,
  EmbeddingResult,
  GeneratedAudioOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  ModelCapabilities,
  NativeServerToolKind,
  ProviderProfile,
  ProviderWebSource,
  ReasoningEffort,
  TokenUsage,
  ToolActivityRecord,
  ToolCall,
  ToolDefinition,
} from "../types";
import {
  normalizeBaseUrl,
  resolveApiStyle,
  resolveModelCapabilities,
  sortModelsBySotaPriority,
} from "./catalog";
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
  reasoningEnded?: boolean;
  reasoningSignatureDelta?: string;
  /** Content block index for thinking blocks (preserves per-block cryptographic signatures on Claude) */
  reasoningBlockIndex?: number;
  /** Content block index closed by `content_block_stop` on Claude streams */
  stoppedBlockIndex?: number;
  /** Verbatim Anthropic `content_block_start` payload for lossless multi-turn tool continuation */
  anthropicBlockStart?: { index: number; block: Record<string, unknown> };
  /** Verbatim Anthropic `content_block_delta` payload for lossless multi-turn tool continuation */
  anthropicBlockDelta?: { index: number; delta: Record<string, unknown> };
  /** Verbatim Gemini `candidates[0].content.parts` items (preserves all thoughtSignatures and code execution blocks) */
  geminiRawParts?: Array<Record<string, unknown>>;
  /** Verbatim OpenAI Responses API `response.output_item.done` item for stateless encrypted reasoning replay */
  openAiOutputItem?: { index: number; item: Record<string, unknown> };
  /** Full authoritative `response.output` array from OpenAI Responses API `response.completed` */
  openAiCompletedOutput?: Array<Record<string, unknown>>;
  /** Identifies whether an OpenAI-compatible Chat Completions endpoint streamed `reasoning_content` (DeepSeek/Kimi/Qwen) or `reasoning` (OpenRouter) */
  openAiReasoningField?: "reasoning_content" | "reasoning";
  /** Verbatim OpenRouter `delta.reasoning_details` objects for lossless multi-turn reasoning replay */
  openAiReasoningDetailsDelta?: Array<Record<string, unknown>>;
  image?: GeneratedImageOutput;
  audio?: GeneratedAudioOutput;
  toolCallDeltas?: ToolCallDelta[];
  completedToolCalls?: ToolCall[];
  /** Live status updates for provider-executed built-in server tools */
  serverToolActivities?: ToolActivityRecord[];
  /** Content block index belonging to a provider server tool (prevents input_json_delta leaking into client tool calls) */
  serverToolBlockIndex?: number;
  /** Grounded web sources/citations returned by provider built-in search/fetch tools */
  webSources?: ProviderWebSource[];
  /** Provider stop / finish reason (e.g., Anthropic `end_turn`, `pause_turn`, `max_tokens`, `tool_use`) */
  stopReason?: string;
  /** Mid-stream upstream error payload (e.g. Anthropic `error` or OpenAI `response.failed`) */
  streamError?: string;
  usage?: Partial<TokenUsage>;
  done?: boolean;
}

export function resolveEffectiveNativeServerTools(
  profile: ProviderProfile,
  caps: ModelCapabilities,
  enableNativeTools?: boolean,
  disabledNativeTools?: ReadonlySet<NativeServerToolKind>,
): NativeServerToolKind[] {
  if (
    !enableNativeTools ||
    profile.category === "other" ||
    caps.isEmbeddingModel ||
    !caps.supportsTools
  ) {
    return [];
  }
  const supported = caps.nativeServerTools ?? [];
  if (!disabledNativeTools || disabledNativeTools.size === 0) {
    return [...supported];
  }
  return supported.filter((tool) => !disabledNativeTools.has(tool));
}

function normalizeWebSource(
  url: unknown,
  title?: unknown,
  cited?: boolean,
): ProviderWebSource | null {
  if (typeof url !== "string") return null;
  const trimmedUrl = url.trim();
  if (!/^https?:\/\//i.test(trimmedUrl)) return null;
  let cleanTitle = typeof title === "string" ? title.trim() : "";
  if (!cleanTitle) {
    try {
      cleanTitle = new URL(trimmedUrl).hostname.replace(/^www\./i, "");
    } catch {
      cleanTitle = trimmedUrl;
    }
  }
  return cited ? { title: cleanTitle, url: trimmedUrl, cited: true } : { title: cleanTitle, url: trimmedUrl };
}

function formatClaudeServerToolLabel(rawName: unknown): string {
  const name = typeof rawName === "string" ? rawName.trim().toLowerCase() : "";
  if (name.includes("web_search")) return "Web Search";
  if (name.includes("web_fetch")) return "Web Fetch";
  if (name.includes("code_execution") || name.includes("bash") || name.includes("text_editor")) {
    return "Code Execution";
  }
  return name || "Server Tool";
}

function parseDataImageUri(uri: unknown): GeneratedImageOutput | null {
  if (typeof uri !== "string") return null;
  const match = uri.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match?.[1] || !match[2]) return null;
  return {
    mimeType: match[1].toLowerCase(),
    dataBase64: match[2].replace(/\s+/g, ""),
  };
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

    const compactionParts = msg.parts.filter(
      (p): p is { type: "compaction"; encryptedContent: string } => p.type === "compaction",
    );
    if (compactionParts.length > 0) {
      for (const cp of compactionParts) {
        input.push({
          type: "compaction",
          encrypted_content: cp.encryptedContent,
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
      const rawOutputItems = msg.parts.filter(
        (p): p is Extract<LlmChatMessage["parts"][number], { type: "raw_openai_output_item" }> =>
          p.type === "raw_openai_output_item",
      );
      if (rawOutputItems.length > 0) {
        for (const rawPart of rawOutputItems) {
          input.push(rawPart.item);
        }
        continue;
      }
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
      const chatReasoning = msg.parts.find(
        (p): p is Extract<LlmChatMessage["parts"][number], { type: "openai_chat_reasoning" }> =>
          p.type === "openai_chat_reasoning",
      );
      const assistantMsg: Record<string, unknown> = {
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
      };
      if (chatReasoning?.reasoningContent !== undefined) {
        assistantMsg.reasoning_content = chatReasoning.reasoningContent;
      } else if (chatReasoning?.reasoning !== undefined) {
        assistantMsg.reasoning = chatReasoning.reasoning;
      }
      if (chatReasoning?.reasoningDetails && chatReasoning.reasoningDetails.length > 0) {
        assistantMsg.reasoning_details = chatReasoning.reasoningDetails;
      }
      out.push(assistantMsg);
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
      if (part.type === "raw_anthropic_block") {
        contentBlocks.push(part.block);
      } else if (part.type === "thinking") {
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
      // Cross-provider safety: Anthropic requires the first message to use role "user"
      // (e.g. when continuing a conversation compacted natively on OpenAI).
      if (chatMessages.length === 0 && msg.role === "assistant") {
        const textOnly = contentBlocks
          .filter((b) => b.type === "text" && typeof b.text === "string")
          .map((b) => String(b.text))
          .join("\n")
          .trim();
        if (textOnly) {
          chatMessages.push({
            role: "user",
            content: [{ type: "text", text: `[Compacted conversation summary from earlier turns]\n${textOnly}` }],
          });
          chatMessages.push({
            role: "assistant",
            content: [{ type: "text", text: "Understood. Continuing from the compacted context." }],
          });
        }
      } else {
        const prev = chatMessages[chatMessages.length - 1];
        if (prev && prev.role === msg.role && Array.isArray(prev.content)) {
          prev.content = [...prev.content, ...contentBlocks];
        } else {
          chatMessages.push({ role: msg.role, content: contentBlocks });
        }
      }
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
  nativeServerTools: NativeServerToolKind[] = [],
  disableToolCalls = false,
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
      if (part.type === "raw_gemini_part") {
        parts.push(part.part);
      } else if (part.type === "text") {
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
      // Cross-provider safety: ensure Gemini history starts with a "user" turn
      if (contents.length === 0 && msg.role === "assistant") {
        const textOnly = parts
          .filter((p) => typeof p.text === "string")
          .map((p) => String(p.text))
          .join("\n")
          .trim();
        if (textOnly) {
          contents.push({
            role: "user",
            parts: [{ text: `[Compacted conversation summary from earlier turns]\n${textOnly}` }],
          });
          contents.push({
            role: "model",
            parts: [{ text: "Understood. Continuing from the compacted context." }],
          });
        }
      } else {
        contents.push({
          role: msg.role === "assistant" ? "model" : "user",
          parts,
        });
      }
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
  const hasNativeGoogleSearch = nativeServerTools.includes("google_search");
  const filteredClientTools =
    tools && tools.length > 0
      ? hasNativeGoogleSearch
        ? tools.filter((t) => t.name !== "web_search")
        : tools
      : [];

  // Combine native Gemini tools (googleSearch, urlContext, codeExecution) and custom
  // functionDeclarations inside a SINGLE unified Tool object to satisfy Gemini API constraints.
  const unifiedTool: Record<string, unknown> = {};
  if (hasNativeGoogleSearch) {
    unifiedTool.googleSearch = {};
  }
  if (nativeServerTools.includes("url_context")) {
    unifiedTool.urlContext = {};
  }
  if (nativeServerTools.includes("code_execution")) {
    unifiedTool.codeExecution = {};
  }
  if (filteredClientTools.length > 0) {
    unifiedTool.functionDeclarations = filteredClientTools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: tool.parameters,
    }));
  }
  if (Object.keys(unifiedTool).length > 0) {
    body.tools = [unifiedTool];
  }
  if (disableToolCalls && filteredClientTools.length > 0) {
    body.toolConfig = {
      functionCallingConfig: {
        mode: "NONE",
      },
    };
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
  /** When true on OpenAI Responses API (`store: false`), requests `include: ["reasoning.encrypted_content"]` for lossless multi-turn tool continuation. */
  includeEncryptedReasoning?: boolean;
  tools?: ToolDefinition[];
  enableNativeTools?: boolean;
  disabledNativeTools?: ReadonlySet<NativeServerToolKind>;
  /** When true, keeps tool definitions in requests for multi-turn tool-history validation while forbidding further tool calls (`tool_choice: none` / `mode: NONE`). */
  disableToolCalls?: boolean;
  maxOutputTokens?: number;
}): BuiltProviderRequest {
  const {
    profile,
    apiKey,
    messages,
    stream,
    reasoningEffort,
    includeReasoningSummary = stream,
    includeEncryptedReasoning = true,
    tools,
    enableNativeTools = false,
    disabledNativeTools,
    disableToolCalls = false,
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
  const activeNativeTools = resolveEffectiveNativeServerTools(
    profile,
    caps,
    enableNativeTools,
    disabledNativeTools,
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

    const claudeServerTools: Array<Record<string, unknown>> = [];
    const reservedToolNames = new Set<string>();
    for (const kind of activeNativeTools) {
      if (kind === "web_search") {
        claudeServerTools.push({
          type: "web_search_20250305",
          name: "web_search",
          max_uses: 5,
        });
        reservedToolNames.add("web_search");
      } else if (kind === "web_fetch") {
        claudeServerTools.push({
          type: "web_fetch_20250910",
          name: "web_fetch",
          max_uses: 5,
        });
        reservedToolNames.add("web_fetch");
      } else if (kind === "code_execution") {
        claudeServerTools.push({
          type: "code_execution_20250825",
          name: "code_execution",
        });
        reservedToolNames.add("code_execution");
      }
    }

    const clientTools = (tools ?? [])
      .filter((tool) => !reservedToolNames.has(tool.name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      }));
    const combinedClaudeTools = [...claudeServerTools, ...clientTools];
    if (combinedClaudeTools.length > 0) {
      body.tools = combinedClaudeTools;
      if (disableToolCalls) {
        body.tool_choice = { type: "none" };
      }
    }

    if (reasoningEffort && reasoningEffort !== "off") {
      if (caps.thinkingStrategy === "anthropic-adaptive") {
        const effort = reasoningEffort === "minimal" ? "low" : reasoningEffort;
        body.thinking = { type: "adaptive", display: "summarized" };
        body.output_config = { effort };
        if (!maxOutputTokens) {
          body.max_tokens =
            effort === "max" || effort === "xhigh"
              ? 64000
              : effort === "high"
                ? 32000
                : 16000;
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
    const body = buildGeminiPayload(
      messages,
      caps,
      reasoningEffort,
      tools,
      maxOutputTokens,
      activeNativeTools,
      disableToolCalls,
    );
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
  // which natively supports GPT-5.4 / GPT-6.2 reasoning + built-in server tools + custom tool calling.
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

    const openAiServerTools: Array<Record<string, unknown>> = [];
    const hasNativeWebSearch = activeNativeTools.includes("web_search");
    for (const kind of activeNativeTools) {
      if (kind === "web_search") {
        openAiServerTools.push({ type: "web_search" });
      } else if (kind === "code_interpreter") {
        openAiServerTools.push({
          type: "code_interpreter",
          container: { type: "auto" },
        });
      } else if (kind === "image_generation") {
        openAiServerTools.push({ type: "image_generation" });
      }
    }

    const clientTools = (tools ?? [])
      .filter((tool) => !(hasNativeWebSearch && tool.name === "web_search"))
      .map((tool) => ({
        type: "function",
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      }));
    const combinedOpenAiTools = [...openAiServerTools, ...clientTools];
    if (combinedOpenAiTools.length > 0) {
      body.tools = combinedOpenAiTools;
      if (disableToolCalls) {
        body.tool_choice = "none";
      }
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
        if (includeEncryptedReasoning) {
          body.include = ["reasoning.encrypted_content"];
        }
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
    body.tool_choice = disableToolCalls ? "none" : "auto";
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
      const rawBlock = parsed.content_block as Record<string, unknown> | undefined;
      const anthropicBlockStart =
        rawBlock && typeof rawBlock === "object"
          ? { index: idx, block: { ...rawBlock } }
          : undefined;
      const block = rawBlock as
        | {
            type?: string;
            id?: string;
            name?: string;
            tool_use_id?: string;
            input?: Record<string, unknown>;
            content?: unknown;
          }
        | undefined;
      if (block?.type === "thinking") {
        return {
          reasoningStarted: true,
          reasoningBlockIndex: idx,
          anthropicBlockStart,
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
          anthropicBlockStart,
        };
      }
      if (block?.type === "server_tool_use") {
        const label = formatClaudeServerToolLabel(block.name);
        const query =
          typeof block.input?.query === "string"
            ? block.input.query.trim()
            : typeof block.input?.url === "string"
              ? block.input.url.trim()
              : undefined;
        return {
          serverToolBlockIndex: idx,
          serverToolActivities: [
            {
              id: block.id || `claude-srv-${idx}`,
              name: label,
              status: "running",
              ...(query ? { summary: query.slice(0, 140) } : {}),
            },
          ],
          anthropicBlockStart,
        };
      }
      if (
        typeof block?.type === "string" &&
        (block.type.endsWith("_tool_result") || block.type === "server_tool_result")
      ) {
        const label = formatClaudeServerToolLabel(block.type.replace(/_tool_result$/, ""));
        const activityId = block.tool_use_id || `claude-srv-${idx}`;
        const webSources: ProviderWebSource[] = [];
        let isError = false;
        let summary: string | undefined;

        if (Array.isArray(block.content)) {
          for (const entry of block.content) {
            if (!entry || typeof entry !== "object") continue;
            const rec = entry as { type?: string; url?: string; title?: string };
            if (typeof rec.type === "string" && rec.type.endsWith("_error")) {
              isError = true;
            }
            const src = normalizeWebSource(rec.url, rec.title);
            if (src) webSources.push(src);
          }
          if (webSources.length > 0) {
            summary = `${webSources.length} source${webSources.length === 1 ? "" : "s"}`;
          }
        } else if (block.content && typeof block.content === "object") {
          const rec = block.content as {
            type?: string;
            url?: string;
            error_code?: string;
            stdout?: string;
            stderr?: string;
            return_code?: number;
            content?: { title?: string };
          };
          if (
            (typeof rec.type === "string" && rec.type.endsWith("_error")) ||
            Boolean(rec.error_code) ||
            (typeof rec.return_code === "number" && rec.return_code !== 0)
          ) {
            isError = true;
          }
          const src = normalizeWebSource(rec.url, rec.content?.title);
          if (src) {
            webSources.push(src);
            summary = src.title;
          } else if (typeof rec.stdout === "string" && rec.stdout.trim()) {
            summary = rec.stdout.trim().slice(0, 120);
          } else if (typeof rec.stderr === "string" && rec.stderr.trim()) {
            summary = rec.stderr.trim().slice(0, 120);
          }
        }

        return {
          serverToolActivities: [
            {
              id: activityId,
              name: label,
              status: isError ? "error" : "done",
              ...(summary ? { summary } : {}),
            },
          ],
          ...(webSources.length > 0 ? { webSources } : {}),
          anthropicBlockStart,
        };
      }
      return anthropicBlockStart ? { anthropicBlockStart } : null;
    }
    if (eventType === "content_block_delta") {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      const rawDelta = parsed.delta as Record<string, unknown> | undefined;
      const anthropicBlockDelta =
        rawDelta && typeof rawDelta === "object"
          ? { index: idx, delta: { ...rawDelta } }
          : undefined;
      const delta = rawDelta as
        | {
            type?: string;
            text?: string;
            thinking?: string;
            signature?: string;
            partial_json?: string;
            citation?: { url?: string; title?: string };
          }
        | undefined;
      if (delta?.type === "thinking_delta" && typeof delta.thinking === "string") {
        return { reasoningDelta: delta.thinking, reasoningBlockIndex: idx, anthropicBlockDelta };
      }
      if (delta?.type === "signature_delta" && typeof delta.signature === "string") {
        return {
          reasoningSignatureDelta: delta.signature,
          reasoningBlockIndex: idx,
          anthropicBlockDelta,
        };
      }
      if (delta?.type === "text_delta" && typeof delta.text === "string") {
        return { textDelta: delta.text, anthropicBlockDelta };
      }
      if (delta?.type === "citations_delta" && delta.citation) {
        const src = normalizeWebSource(delta.citation.url, delta.citation.title, true);
        return src ? { webSources: [src], anthropicBlockDelta } : anthropicBlockDelta ? { anthropicBlockDelta } : null;
      }
      if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
        return {
          toolCallDeltas: [{ index: idx, argumentsDelta: delta.partial_json }],
          anthropicBlockDelta,
        };
      }
      return anthropicBlockDelta ? { anthropicBlockDelta } : null;
    }
    if (eventType === "content_block_stop") {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      return { stoppedBlockIndex: idx };
    }
    if (eventType === "message_delta") {
      const delta = parsed.delta as { stop_reason?: string } | undefined;
      const stopReason =
        typeof delta?.stop_reason === "string" && delta.stop_reason.trim().length > 0
          ? delta.stop_reason.trim()
          : undefined;
      const usage = parsed.usage as { output_tokens?: number } | undefined;
      const hasOutputTokens = typeof usage?.output_tokens === "number";
      if (!stopReason && !hasOutputTokens) {
        return null;
      }
      return {
        ...(stopReason ? { stopReason } : {}),
        ...(hasOutputTokens ? { usage: { outputTokens: usage.output_tokens } } : {}),
      };
    }
    if (eventType === "error") {
      const errObj = parsed.error as { message?: string; type?: string } | undefined;
      return {
        streamError: errObj?.message || errObj?.type || "Anthropic upstream stream error.",
      };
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
              executableCode?: { id?: string; language?: string; code?: string };
              codeExecutionResult?: { id?: string; outcome?: string; output?: string };
            }>;
          };
          groundingMetadata?: {
            webSearchQueries?: string[];
            groundingChunks?: Array<{
              web?: { uri?: string; title?: string };
            }>;
            groundingSupports?: Array<{
              groundingChunkIndices?: number[];
            }>;
          };
          urlContextMetadata?: {
            urlMetadata?: Array<{
              retrievedUrl?: string;
              urlRetrievalStatus?: string;
            }>;
          };
        }>
      | undefined;

    const firstCandidate = candidates?.[0];
    const parts = firstCandidate?.content?.parts ?? [];
    let toolCounter = 0;
    const serverToolActivities: ToolActivityRecord[] = [];
    const webSources: ProviderWebSource[] = [];
    const geminiRawParts: Array<Record<string, unknown>> = [];

    for (const part of parts) {
      if (part && typeof part === "object") {
        geminiRawParts.push({ ...(part as Record<string, unknown>) });
      }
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
      } else if (part.executableCode) {
        serverToolActivities.push({
          id: part.executableCode.id || "gemini-code-execution",
          name: "Code Execution",
          status: "running",
          summary: part.executableCode.language || "PYTHON",
        });
      } else if (part.codeExecutionResult) {
        const isErr = Boolean(
          part.codeExecutionResult.outcome && part.codeExecutionResult.outcome !== "OUTCOME_OK",
        );
        serverToolActivities.push({
          id: part.codeExecutionResult.id || "gemini-code-execution",
          name: "Code Execution",
          status: isErr ? "error" : "done",
          ...(part.codeExecutionResult.output
            ? { summary: part.codeExecutionResult.output.trim().slice(0, 120) }
            : {}),
        });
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

    const grounding = firstCandidate?.groundingMetadata;
    if (grounding) {
      const queries = Array.isArray(grounding.webSearchQueries)
        ? grounding.webSearchQueries.filter((q): q is string => typeof q === "string" && q.trim().length > 0)
        : [];
      const chunks = Array.isArray(grounding.groundingChunks) ? grounding.groundingChunks : [];
      const citedChunkIndices = new Set<number>();
      if (Array.isArray(grounding.groundingSupports)) {
        for (const support of grounding.groundingSupports) {
          if (Array.isArray(support?.groundingChunkIndices)) {
            for (const idx of support.groundingChunkIndices) {
              if (typeof idx === "number") citedChunkIndices.add(idx);
            }
          }
        }
      }
      for (let i = 0; i < chunks.length; i += 1) {
        const gc = chunks[i];
        const src = normalizeWebSource(
          gc?.web?.uri,
          gc?.web?.title,
          citedChunkIndices.has(i) ? true : undefined,
        );
        if (src) webSources.push(src);
      }
      if (queries.length > 0 || webSources.length > 0) {
        serverToolActivities.push({
          id: "gemini-google-search",
          name: "Google Search",
          status: "done",
          ...(queries.length > 0 ? { summary: queries.slice(0, 3).join("; ").slice(0, 140) } : {}),
        });
      }
    }

    const urlCtx = firstCandidate?.urlContextMetadata;
    if (urlCtx && Array.isArray(urlCtx.urlMetadata) && urlCtx.urlMetadata.length > 0) {
      const retrievedUrls: string[] = [];
      for (const entry of urlCtx.urlMetadata) {
        const src = normalizeWebSource(entry.retrievedUrl);
        if (src) {
          webSources.push(src);
          retrievedUrls.push(src.title);
        }
      }
      if (retrievedUrls.length > 0) {
        serverToolActivities.push({
          id: "gemini-url-context",
          name: "URL Context",
          status: "done",
          summary: retrievedUrls.slice(0, 3).join(", ").slice(0, 140),
        });
      }
    }

    if (geminiRawParts.length > 0) {
      out.geminiRawParts = geminiRawParts;
    }
    if (serverToolActivities.length > 0) {
      out.serverToolActivities = serverToolActivities;
    }
    if (webSources.length > 0) {
      out.webSources = webSources;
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
      out.geminiRawParts ||
      out.image ||
      out.audio ||
      out.completedToolCalls ||
      out.serverToolActivities ||
      out.webSources ||
      out.usage
      ? out
      : null;
  }

  // OpenAI Responses API SSE events (`POST /v1/responses`)
  const responseEventType = typeof parsed.type === "string" ? parsed.type : evt.event;
  if (responseEventType === "error" || responseEventType === "response.failed") {
    const errObj =
      (parsed.error as { message?: string } | undefined) ??
      ((parsed.response as { error?: { message?: string } } | undefined)?.error);
    return {
      streamError: errObj?.message || "OpenAI response stream failed.",
    };
  }
  if (responseEventType.startsWith("response.")) {
    if (responseEventType === "response.audio.delta" && typeof parsed.delta === "string" && parsed.delta) {
      return {
        audio: {
          mimeType: "audio/wav",
          dataBase64: parsed.delta,
        },
      };
    }
    if (responseEventType === "response.output_text.delta" && typeof parsed.delta === "string") {
      return parsed.delta.length > 0 ? { textDelta: parsed.delta } : null;
    }
    if (responseEventType === "response.output_text.annotation.added") {
      const ann = parsed.annotation as { type?: string; url?: string; title?: string } | undefined;
      if (ann?.type === "url_citation") {
        const src = normalizeWebSource(ann.url, ann.title, true);
        return src ? { webSources: [src] } : null;
      }
      return null;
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
      const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
      const item = parsed.item as
        | { type?: string; id?: string; call_id?: string; name?: string }
        | undefined;
      if (item?.type === "reasoning") {
        return { reasoningStarted: true };
      }
      if (item?.type === "function_call" && item.name) {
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
      if (item?.type === "web_search_call") {
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ws-${idx}`,
              name: "Web Search",
              status: "running",
            },
          ],
        };
      }
      if (item?.type === "code_interpreter_call") {
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ci-${idx}`,
              name: "Code Interpreter",
              status: "running",
            },
          ],
        };
      }
      if (item?.type === "image_generation_call") {
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ig-${idx}`,
              name: "Image Generation",
              status: "running",
            },
          ],
        };
      }
      return null;
    }
    if (responseEventType === "response.output_item.done") {
      const idx = typeof parsed.output_index === "number" ? parsed.output_index : 0;
      const rawItem = parsed.item as Record<string, unknown> | undefined;
      const openAiOutputItem =
        rawItem && typeof rawItem === "object" ? { index: idx, item: { ...rawItem } } : undefined;
      const item = rawItem as
        | {
            type?: string;
            id?: string;
            status?: string;
            result?: string;
            output_format?: string;
            revised_prompt?: string;
            action?: {
              query?: string;
              url?: string;
              sources?: Array<{ url?: string; title?: string }>;
            };
            outputs?: Array<{ type?: string; logs?: string; url?: string }>;
          }
        | undefined;
      if (item?.type === "reasoning") {
        return { reasoningEnded: true, openAiOutputItem };
      }
      if (item?.type === "web_search_call") {
        const webSources: ProviderWebSource[] = [];
        if (Array.isArray(item.action?.sources)) {
          for (const s of item.action.sources) {
            const src = normalizeWebSource(s.url, s.title);
            if (src) webSources.push(src);
          }
        }
        const singleUrl = normalizeWebSource(item.action?.url);
        if (singleUrl) webSources.push(singleUrl);
        const summary =
          typeof item.action?.query === "string" && item.action.query.trim()
            ? item.action.query.trim().slice(0, 140)
            : webSources.length > 0
              ? `${webSources.length} source${webSources.length === 1 ? "" : "s"}`
              : undefined;
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ws-${idx}`,
              name: "Web Search",
              status: item.status === "failed" ? "error" : "done",
              ...(summary ? { summary } : {}),
            },
          ],
          ...(webSources.length > 0 ? { webSources } : {}),
          openAiOutputItem,
        };
      }
      if (item?.type === "code_interpreter_call") {
        let outImage: GeneratedImageOutput | undefined;
        let summary: string | undefined;
        if (Array.isArray(item.outputs)) {
          for (const output of item.outputs) {
            if (output.type === "image" && output.url) {
              const parsedImg = parseDataImageUri(output.url);
              if (parsedImg) outImage = parsedImg;
            } else if (output.type === "logs" && typeof output.logs === "string" && output.logs.trim()) {
              summary = output.logs.trim().slice(0, 120);
            }
          }
        }
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ci-${idx}`,
              name: "Code Interpreter",
              status: item.status === "failed" ? "error" : "done",
              ...(summary ? { summary } : {}),
            },
          ],
          ...(outImage ? { image: outImage } : {}),
          openAiOutputItem,
        };
      }
      if (item?.type === "image_generation_call") {
        const rawFmt = (item.output_format || "png").toLowerCase();
        const mimeType = rawFmt === "jpg" || rawFmt === "jpeg"
          ? "image/jpeg"
          : rawFmt === "webp"
            ? "image/webp"
            : "image/png";
        const generatedImg: GeneratedImageOutput | undefined =
          typeof item.result === "string" && item.result.trim().length > 0
            ? { mimeType, dataBase64: item.result.trim() }
            : undefined;
        return {
          serverToolActivities: [
            {
              id: item.id || `oai-ig-${idx}`,
              name: "Image Generation",
              status: item.status === "failed" ? "error" : "done",
              ...(item.revised_prompt ? { summary: item.revised_prompt.slice(0, 140) } : {}),
            },
          ],
          ...(generatedImg ? { image: generatedImg } : {}),
          openAiOutputItem,
        };
      }
      return openAiOutputItem ? { openAiOutputItem } : null;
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
            output?: unknown[];
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              output_tokens_details?: { reasoning_tokens?: number };
            };
          }
        | undefined;
      const usage = responseObj?.usage;
      const completedOutput = Array.isArray(responseObj?.output)
        ? responseObj.output.filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"),
          )
        : undefined;
      return {
        done: true,
        ...(completedOutput && completedOutput.length > 0
          ? { openAiCompletedOutput: completedOutput.map((entry) => ({ ...entry })) }
          : {}),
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
          reasoning_details?: unknown[];
          audio?: { data?: string; transcript?: string; format?: string };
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
    out.openAiReasoningField = "reasoning_content";
  } else if (typeof delta?.reasoning === "string" && delta.reasoning.length > 0) {
    out.reasoningDelta = delta.reasoning;
    out.openAiReasoningField = "reasoning";
  }
  if (Array.isArray(delta?.reasoning_details) && delta.reasoning_details.length > 0) {
    const validDetails = delta.reasoning_details.filter(
      (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"),
    );
    if (validDetails.length > 0) {
      out.openAiReasoningDetailsDelta = validDetails.map((entry) => ({ ...entry }));
    }
  }
  if (typeof delta?.content === "string" && delta.content.length > 0) {
    out.textDelta = delta.content;
  }
  if (delta?.audio?.data) {
    const fmt = (delta.audio.format || "wav").toLowerCase();
    out.audio = {
      mimeType: fmt === "mp3" ? "audio/mpeg" : fmt === "opus" ? "audio/ogg" : `audio/${fmt}`,
      dataBase64: delta.audio.data,
      transcript: delta.audio.transcript,
    };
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

  return out.textDelta ||
    out.reasoningDelta ||
    out.openAiReasoningDetailsDelta ||
    out.audio ||
    out.toolCallDeltas ||
    out.usage
    ? out
    : null;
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
    const cleanModel = profile.model.trim().replace(/^models\//i, "");
    const encodedModel = encodeURIComponent(cleanModel);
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
          model: `models/${cleanModel}`,
          content: { parts: [{ text }] },
        })),
      },
    };
  }

  // Native Ollama `/api/embed` when user configures bare Ollama host (e.g. `http://localhost:11434` without `/v1`)
  const isNativeOllama =
    profile.category === "other" &&
    /:11434(?:\/api)?$/i.test(baseUrl) &&
    !/\/v1$/i.test(baseUrl);
  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
  }

  if (isNativeOllama) {
    const root = baseUrl.replace(/\/api$/i, "");
    return {
      url: `${root}/api/embed`,
      headers: mergeCustomHeaders(baseHeaders, profile.customHeaders),
      body: {
        model: profile.model,
        input: inputs.length === 1 ? inputs[0] : inputs,
      },
    };
  }

  // OpenAI-style /embeddings (OpenAI, Ollama `/v1`, LM Studio, OpenRouter, custom)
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
  let vectors: number[][] = [];
  if (Array.isArray(data)) {
    const sorted = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    vectors = sorted
      .map((entry) => entry.embedding)
      .filter((vec): vec is number[] => Array.isArray(vec));
  } else if (Array.isArray(obj.embeddings)) {
    // Ollama native `/api/embed` returns `{ embeddings: number[][] }`
    vectors = (obj.embeddings as unknown[]).filter(
      (vec): vec is number[] => Array.isArray(vec) && (vec.length === 0 || typeof vec[0] === "number"),
    );
  } else if (Array.isArray(obj.embedding)) {
    // Legacy Ollama `/api/embeddings` returns `{ embedding: number[] }`
    vectors = [obj.embedding as number[]];
  }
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

export const MAX_RECENT_MODELS = 5;

function parseModelTimestampMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // OpenAI / OpenRouter / Ollama return Unix seconds (< 1e12); handle ms too
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 0;
}

function extractEmbeddedModelDateMs(modelId: string): number {
  const iso = modelId.match(/(?:^|[-_@])(20\d{2})-(\d{2})-(\d{2})(?:$|[-_])/);
  if (iso) {
    const ms = Date.parse(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00Z`);
    if (Number.isFinite(ms)) return ms;
  }
  const compact = modelId.match(/(?:^|[-_@])(20\d{2})(\d{2})(\d{2})(?:$|[-_])/);
  if (compact) {
    const ms = Date.parse(`${compact[1]}-${compact[2]}-${compact[3]}T00:00:00Z`);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

export function parseListModelsResponse(
  apiStyle: ApiWireStyle,
  rawJson: unknown,
  category?: ProviderProfile["category"],
  limit: number = MAX_RECENT_MODELS,
): string[] {
  const obj = (rawJson ?? {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const entries: Array<{ id: string; publishedAtMs: number; embeddedDateMs: number }> = [];

  const push = (id: unknown, publishedAtMs = 0) => {
    if (typeof id !== "string") return;
    const cleaned = id.trim().replace(/^models\//, "");
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      entries.push({
        id: cleaned,
        publishedAtMs,
        embeddedDateMs: extractEmbeddedModelDateMs(cleaned),
      });
    }
  };

  if (apiStyle === "google") {
    const models = obj.models as
      | Array<{
          name?: string;
          supportedGenerationMethods?: string[];
          createTime?: string;
          updateTime?: string;
        }>
      | undefined;
    if (Array.isArray(models)) {
      for (const m of models) {
        if (
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.length > 0 &&
          !m.supportedGenerationMethods.some((g) => /generateContent|embedContent/i.test(g))
        ) {
          continue;
        }
        const ts = parseModelTimestampMs(m?.createTime ?? m?.updateTime);
        push(m?.name, ts);
      }
    }
  } else {
    const data = obj.data as
      | Array<{
          id?: string;
          created?: number | string;
          created_at?: string | number;
          published_at?: string | number;
          release_date?: string | number;
          modified_at?: string | number;
        }>
      | undefined;
    if (Array.isArray(data)) {
      for (const m of data) {
        const id = typeof m?.id === "string" ? m.id.trim() : "";
        // Exclude non-chat audio/moderation/legacy-completion/fine-tune endpoints from OpenAI model lists
        if (
          category === "openai" &&
          (/(?:^|[-/])(?:whisper|tts|dall-e|moderation|omni-moderation|babbage|davinci|ada-002|realtime|transcribe|audio-preview|sora)/i.test(
            id,
          ) ||
            /^ft:/i.test(id))
        ) {
          continue;
        }
        const ts = parseModelTimestampMs(
          m?.created_at ?? m?.created ?? m?.published_at ?? m?.release_date ?? m?.modified_at,
        );
        push(id, ts);
      }
    }
  }

  if (entries.length === 0) {
    return [];
  }

  const effectiveCategory = category ?? (apiStyle === "google" ? "google" : undefined);
  const sotaOrder = sortModelsBySotaPriority(
    entries.map((e) => e.id),
    effectiveCategory,
  );
  const sotaRank = new Map<string, number>();
  sotaOrder.forEach((id, idx) => sotaRank.set(id, idx));

  entries.sort((a, b) => {
    // 1. Most recently published timestamp from provider API first (`created` / `created_at`)
    if (a.publishedAtMs !== b.publishedAtMs) {
      return b.publishedAtMs - a.publishedAtMs;
    }
    // 2. Fallback to embedded release date in model ID (e.g. `-2026-03-01` / `-20260929`)
    if (a.embeddedDateMs !== b.embeddedDateMs) {
      return b.embeddedDateMs - a.embeddedDateMs;
    }
    // 3. Tie-break by newest generation / SOTA priority
    return (sotaRank.get(a.id) ?? 9999) - (sotaRank.get(b.id) ?? 9999);
  });

  const maxCount = Math.max(1, Math.round(limit));
  return entries.slice(0, maxCount).map((e) => e.id);
}

/**
 * Builds an OpenAI native `/responses/compact` compaction request (prioritized before custom prompts).
 */
export function buildOpenAiNativeCompactRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
}): BuiltProviderRequest {
  const { profile, apiKey, messages } = options;
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const { instructions, input } = buildOpenAiResponsesInput(messages);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  return {
    url: `${baseUrl}/responses/compact`,
    headers: mergeCustomHeaders(headers, profile.customHeaders),
    body: {
      model: profile.model,
      ...(instructions ? { instructions } : {}),
      input,
    },
  };
}

/**
 * Extracts either a human-readable summary or OpenAI's opaque `encrypted_content` compaction item
 * from `POST /v1/responses/compact`.
 */
export function parseOpenAiNativeCompactPayload(rawJson: unknown): {
  summary: string;
  encryptedContent?: string;
} | null {
  if (!rawJson || typeof rawJson !== "object") return null;
  const obj = rawJson as Record<string, unknown>;
  const outputs = Array.isArray(obj.output) ? (obj.output as Array<Record<string, unknown>>) : [];
  const textSnippets: string[] = [];
  let encryptedContent: string | undefined;

  for (const item of outputs) {
    if (
      item.type === "compaction" &&
      typeof item.encrypted_content === "string" &&
      item.encrypted_content.trim()
    ) {
      encryptedContent = item.encrypted_content.trim();
    }
    if (typeof item.summary === "string" && item.summary.trim()) {
      textSnippets.push(item.summary.trim());
    }
    if (Array.isArray(item.summary)) {
      for (const s of item.summary as Array<{ text?: string }>) {
        if (typeof s?.text === "string" && s.text.trim()) {
          textSnippets.push(s.text.trim());
        }
      }
    }
    if (Array.isArray(item.content)) {
      for (const c of item.content as Array<{ text?: string; type?: string }>) {
        if (typeof c?.text === "string" && c.text.trim()) {
          textSnippets.push(c.text.trim());
        }
      }
    }
    if (typeof item.text === "string" && item.text.trim()) {
      textSnippets.push(item.text.trim());
    }
  }

  if (textSnippets.length > 0) {
    return { summary: textSnippets.join("\n\n").trim(), encryptedContent };
  }
  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return { summary: obj.output_text.trim(), encryptedContent };
  }
  if (encryptedContent) {
    return {
      summary:
        "Conversation context compacted natively via OpenAI `/v1/responses/compact` (encrypted server-side context state preserved for continuation).",
      encryptedContent,
    };
  }
  return null;
}

/**
 * Extracts a human-readable & continuation-ready compaction summary from OpenAI's `/responses/compact` response.
 */
export function parseOpenAiNativeCompactResponse(rawJson: unknown): string | null {
  return parseOpenAiNativeCompactPayload(rawJson)?.summary ?? null;
}

/**
 * Builds an Anthropic Messages API native Context Compaction request (`compact-2026-01-12` beta).
 * Respects Anthropic's 50,000-token minimum `trigger.value` requirement.
 */
export function buildClaudeNativeCompactRequest(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
}): BuiltProviderRequest {
  const { profile, apiKey, messages } = options;
  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const { system, messages: anthropicMessages } = buildAnthropicMessages(messages);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
    "anthropic-beta": "compact-2026-01-12",
  };
  if (apiKey.trim()) {
    headers["x-api-key"] = apiKey.trim();
  }

  return {
    url: `${baseUrl}/messages`,
    headers: mergeCustomHeaders(headers, profile.customHeaders),
    body: {
      model: profile.model,
      max_tokens: 1024,
      stream: false,
      ...(system ? { system } : {}),
      messages: [
        ...anthropicMessages,
        {
          role: "user",
          content:
            "Confirm context compaction is complete and preserve all paper concepts, equations, page citations, and open questions.",
        },
      ],
      context_management: {
        edits: [
          {
            type: "compact_20260112",
            trigger: { type: "input_tokens", value: 50000 },
            pause_after_compaction: true,
          },
        ],
      },
    },
  };
}

/**
 * Extracts Anthropic's native `compaction` content block when returned by the API.
 */
export function parseClaudeNativeCompactResponse(rawJson: unknown): string | null {
  if (!rawJson || typeof rawJson !== "object") return null;
  const obj = rawJson as Record<string, unknown>;
  const content = Array.isArray(obj.content) ? (obj.content as Array<Record<string, unknown>>) : [];
  for (const block of content) {
    if (block.type === "compaction") {
      if (typeof block.content === "string" && block.content.trim()) {
        return block.content.trim();
      }
      if (typeof block.text === "string" && block.text.trim()) {
        return block.text.trim();
      }
    }
  }
  return null;
}
