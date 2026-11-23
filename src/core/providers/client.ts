import { redactSecrets } from "../redact";
import type {
  ConnectionTestResult,
  EmbeddingResult,
  GeneratedAudioOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  ModelsListResult,
  ProviderProfile,
  ReasoningEffort,
  TokenUsage,
  ToolCall,
  ToolDefinition,
  ToolResult,
} from "../types";
import {
  buildEmbeddingRequest,
  buildListModelsRequest,
  buildProviderRequest,
  parseEmbeddingResponse,
  parseListModelsResponse,
  parseProviderSseEvent,
  safeParseToolArguments,
} from "./adapters";
import {
  clampMaxToolSteps,
  estimateUsageCostUsd,
  resolveApiStyle,
  resolveModelCapabilities,
} from "./catalog";
import { parseSseStream } from "./sse";

export type ProviderErrorCode =
  | "auth"
  | "rate_limit"
  | "network"
  | "not_found"
  | "bad_request"
  | "unknown";

export class ProviderRequestError extends Error {
  public readonly code: ProviderErrorCode;
  public readonly statusCode?: number;

  constructor(message: string, code: ProviderErrorCode, statusCode?: number) {
    super(redactSecrets(message));
    this.name = "ProviderRequestError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface StreamCallbacks {
  onTextDelta?: (delta: string) => void;
  onReasoningStart?: () => void;
  onReasoningDelta?: (delta: string) => void;
  onImageOutput?: (image: GeneratedImageOutput) => void;
  onAudioOutput?: (audio: GeneratedAudioOutput) => void;
}

export interface StreamResult {
  text: string;
  reasoning: string;
  reasoningDurationMs?: number;
  reasoningSignature?: string;
  images: GeneratedImageOutput[];
  audios?: GeneratedAudioOutput[];
  toolCalls: ToolCall[];
  usage?: TokenUsage;
  aborted: boolean;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ProviderRuntime {
  fetch?: FetchLike;
  AbortController?: typeof AbortController;
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export type ToolExecutor = (call: ToolCall) => Promise<ToolResult>;

function extractApiErrorMessage(rawBody: string): string {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    return "";
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") {
      return parsed.error;
    }
    if (typeof parsed.error?.message === "string") {
      return parsed.error.message;
    }
    if (typeof parsed.message === "string") {
      return parsed.message;
    }
  } catch {
    // Plain text error body
  }
  return trimmed.slice(0, 240);
}

export function classifyHttpError(status: number, rawBody: string): ProviderRequestError {
  const detail = redactSecrets(extractApiErrorMessage(rawBody));
  const suffix = detail ? `: ${detail}` : "";

  if (status === 401 || status === 403) {
    return new ProviderRequestError(
      `Authentication failed (HTTP ${status}). Check your API key and model permissions${suffix}`,
      "auth",
      status,
    );
  }
  if (status === 429) {
    return new ProviderRequestError(
      `Rate limit or quota exceeded (HTTP 429)${suffix}`,
      "rate_limit",
      status,
    );
  }
  if (status === 404) {
    return new ProviderRequestError(
      `Endpoint or model not found (HTTP 404). Verify Base URL and model name${suffix}`,
      "not_found",
      status,
    );
  }
  if (status >= 400 && status < 500) {
    return new ProviderRequestError(
      `Request rejected (HTTP ${status})${suffix}`,
      "bad_request",
      status,
    );
  }
  return new ProviderRequestError(
    `Provider server error (HTTP ${status})${suffix}`,
    "unknown",
    status,
  );
}

function createTimedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
  runtime?: ProviderRuntime,
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const ControllerCtor = runtime?.AbortController ?? AbortController;
  const setTimeoutFn =
    runtime?.setTimeout ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimeoutFn =
    runtime?.clearTimeout ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const controller = new ControllerCtor();
  let timedOut = false;

  const timer = setTimeoutFn(() => {
    timedOut = true;
    try {
      controller.abort();
    } catch {
      // Ignore abort errors on teardown
    }
  }, timeoutMs);

  const onExternalAbort = () => {
    try {
      controller.abort();
    } catch {
      // Ignore abort errors
    }
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors
      }
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeoutFn(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

export async function streamChatCompletion(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  reasoningEffort?: ReasoningEffort;
  includeReasoningSummary?: boolean;
  tools?: ToolDefinition[];
  maxOutputTokens?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
  callbacks?: StreamCallbacks;
}): Promise<StreamResult> {
  const {
    profile,
    apiKey,
    messages,
    reasoningEffort,
    includeReasoningSummary,
    tools,
    maxOutputTokens,
    signal,
    callbacks,
    runtime,
    fetchImpl = runtime?.fetch ?? fetch,
  } = options;

  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const timeoutMs = Math.max(5_000, profile.timeoutMs ?? 90_000);
  const built = buildProviderRequest({
    profile,
    apiKey,
    messages,
    stream: true,
    reasoningEffort,
    includeReasoningSummary,
    tools,
    maxOutputTokens,
  });

  const timed = createTimedSignal(timeoutMs, signal, runtime);

  let text = "";
  let reasoning = "";
  let reasoningSignature = "";
  let reasoningStartAt: number | null = null;
  let reasoningEndAt: number | null = null;
  const images: GeneratedImageOutput[] = [];
  const audios: GeneratedAudioOutput[] = [];
  const completedToolCalls: ToolCall[] = [];
  const pendingToolCalls = new Map<number, { id: string; name: string; argumentsJson: string }>();

  let inputTokens = 0;
  let outputTokens = 0;
  let reasoningTokens: number | undefined;
  let hasUsage = false;

  try {
    let response: Response;
    try {
      response = await fetchImpl(built.url, {
        method: "POST",
        headers: built.headers,
        body: JSON.stringify(built.body),
        signal: timed.signal,
      });
    } catch (err) {
      if (signal?.aborted) {
        return { text, reasoning, images, toolCalls: [], aborted: true };
      }
      if (timed.didTimeout()) {
        throw new ProviderRequestError(
          `Request timed out after ${Math.round(timeoutMs / 1000)}s.`,
          "network",
        );
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new ProviderRequestError(
        `Network error reaching ${built.url}: ${message}`,
        "network",
      );
    }

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw classifyHttpError(response.status, errBody);
    }

    if (!response.body) {
      throw new ProviderRequestError("Provider returned an empty response stream.", "unknown");
    }

    for await (const evt of parseSseStream(response.body)) {
      if (signal?.aborted) {
        return { text, reasoning, images, toolCalls: [], aborted: true };
      }

      const chunk = parseProviderSseEvent(apiStyle, evt);
      if (!chunk) {
        continue;
      }

      if (chunk.reasoningStarted) {
        if (reasoningStartAt === null) {
          reasoningStartAt = Date.now();
          callbacks?.onReasoningStart?.();
        }
      }
      if (chunk.reasoningDelta) {
        if (reasoningStartAt === null) {
          reasoningStartAt = Date.now();
          callbacks?.onReasoningStart?.();
        }
        reasoning += chunk.reasoningDelta;
        callbacks?.onReasoningDelta?.(chunk.reasoningDelta);
      }
      if (chunk.reasoningSignatureDelta) {
        reasoningSignature += chunk.reasoningSignatureDelta;
      }
      if (chunk.textDelta) {
        if (reasoningStartAt !== null && reasoningEndAt === null) {
          reasoningEndAt = Date.now();
        }
        text += chunk.textDelta;
        callbacks?.onTextDelta?.(chunk.textDelta);
      }
      if (chunk.image) {
        images.push(chunk.image);
        callbacks?.onImageOutput?.(chunk.image);
      }
      if (chunk.audio) {
        audios.push(chunk.audio);
        callbacks?.onAudioOutput?.(chunk.audio);
      }
      if (chunk.completedToolCalls) {
        completedToolCalls.push(...chunk.completedToolCalls);
      }
      if (chunk.toolCallDeltas) {
        for (const delta of chunk.toolCallDeltas) {
          const existing = pendingToolCalls.get(delta.index) ?? {
            id: delta.id ?? `tool-${delta.index}`,
            name: "",
            argumentsJson: "",
          };
          if (delta.id) existing.id = delta.id;
          if (delta.name) existing.name += delta.name;
          if (delta.argumentsDelta) existing.argumentsJson += delta.argumentsDelta;
          pendingToolCalls.set(delta.index, existing);
        }
      }
      if (chunk.usage) {
        hasUsage = true;
        if (typeof chunk.usage.inputTokens === "number") {
          inputTokens = chunk.usage.inputTokens;
        }
        if (typeof chunk.usage.outputTokens === "number") {
          outputTokens = chunk.usage.outputTokens;
        }
        if (typeof chunk.usage.reasoningTokens === "number") {
          reasoningTokens = chunk.usage.reasoningTokens;
        }
      }
      if (chunk.done) {
        break;
      }
    }

    const assembledToolCalls: ToolCall[] = [
      ...completedToolCalls,
      ...Array.from(pendingToolCalls.entries())
        .sort(([a], [b]) => a - b)
        .filter(([, entry]) => entry.name.trim().length > 0)
        .map(([, entry]) => ({
          id: entry.id,
          name: entry.name.trim(),
          argumentsJson: entry.argumentsJson,
          parsedArguments: safeParseToolArguments(entry.argumentsJson),
        })),
    ];

    let usage: TokenUsage | undefined;
    if (hasUsage) {
      const caps = resolveModelCapabilities(
        profile.category,
        apiStyle,
        profile.model,
        profile.reasoningEffortsOverride,
        profile.baseUrl,
        profile.capabilitiesOverride,
      );
      usage = {
        inputTokens,
        outputTokens,
        reasoningTokens,
        estimatedCostUsd: estimateUsageCostUsd(caps, inputTokens, outputTokens),
      };
    }

    const reasoningDurationMs =
      reasoningStartAt !== null
        ? Math.max(100, (reasoningEndAt ?? Date.now()) - reasoningStartAt)
        : undefined;

    return {
      text,
      reasoning,
      reasoningDurationMs,
      reasoningSignature: reasoningSignature || undefined,
      images,
      audios: audios.length > 0 ? audios : undefined,
      toolCalls: assembledToolCalls,
      usage,
      aborted: false,
    };
  } catch (err) {
    if (signal?.aborted) {
      return { text, reasoning, images, toolCalls: [], aborted: true };
    }
    if (timed.didTimeout()) {
      throw new ProviderRequestError(
        `Stream timed out after ${Math.round(timeoutMs / 1000)}s.`,
        "network",
      );
    }
    if (err instanceof ProviderRequestError) {
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new ProviderRequestError(message, "unknown");
  } finally {
    timed.cleanup();
  }
}

/**
 * Multi-step streaming tool-calling loop across all four provider categories (FR-1.7).
 * Supports parallel tool execution, configurable step cap with final synthesis, mid-loop abort,
 * and graceful fallback notification if a custom/local endpoint rejects tool schemas.
 */
export async function runChatWithTools(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  reasoningEffort?: ReasoningEffort;
  tools?: ToolDefinition[];
  executeTool?: ToolExecutor;
  maxSteps?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
  callbacks?: StreamCallbacks & {
    onToolStart?: (call: ToolCall) => void;
    onToolDone?: (call: ToolCall, result: ToolResult) => void;
    onToolFallback?: (reason: string) => void;
  };
}): Promise<StreamResult> {
  const {
    profile,
    apiKey,
    messages,
    reasoningEffort,
    tools = [],
    executeTool,
    maxSteps: rawMaxSteps = 6,
    signal,
    fetchImpl,
    runtime,
    callbacks,
  } = options;

  const maxSteps = clampMaxToolSteps(rawMaxSteps);
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const caps = resolveModelCapabilities(
    profile.category,
    apiStyle,
    profile.model,
    profile.reasoningEffortsOverride,
    profile.baseUrl,
    profile.capabilitiesOverride,
  );

  const conversation: LlmChatMessage[] = [...messages];
  let totalText = "";
  let totalReasoning = "";
  let totalReasoningDurationMs = 0;
  const totalImages: GeneratedImageOutput[] = [];
  let totalInput = 0;
  let totalOutput = 0;
  let totalReasoningTokens = 0;
  let hasUsage = false;
  let toolsEnabled = caps.supportsTools && tools.length > 0 && Boolean(executeTool);
  let includeReasoningSummary = true;

  const buildFinalUsage = (): TokenUsage | undefined =>
    hasUsage
      ? {
          inputTokens: totalInput,
          outputTokens: totalOutput,
          reasoningTokens: totalReasoningTokens > 0 ? totalReasoningTokens : undefined,
          estimatedCostUsd: estimateUsageCostUsd(caps, totalInput, totalOutput),
        }
      : undefined;

  for (let step = 0; step < maxSteps; step += 1) {
    let emittedSeparator = false;
    const stepCallbacks: StreamCallbacks = {
      onReasoningStart: callbacks?.onReasoningStart,
      onReasoningDelta: callbacks?.onReasoningDelta,
      onImageOutput: callbacks?.onImageOutput,
      onTextDelta: (delta) => {
        if (!emittedSeparator && step > 0 && totalText.length > 0 && !totalText.endsWith("\n")) {
          emittedSeparator = true;
          totalText += "\n\n";
          callbacks?.onTextDelta?.("\n\n");
        }
        totalText += delta;
        callbacks?.onTextDelta?.(delta);
      },
    };

    let stepResult: StreamResult;
    try {
      stepResult = await streamChatCompletion({
        profile,
        apiKey,
        messages: conversation,
        reasoningEffort,
        includeReasoningSummary,
        tools: toolsEnabled ? tools : undefined,
        signal,
        fetchImpl,
        runtime,
        callbacks: stepCallbacks,
      });
    } catch (err) {
      // Graceful fallback if an unverified OpenAI org rejects `reasoning.summary: "auto"`
      if (
        includeReasoningSummary &&
        profile.category === "openai" &&
        err instanceof ProviderRequestError &&
        err.code === "bad_request" &&
        /summary|verified|organization/i.test(err.message)
      ) {
        includeReasoningSummary = false;
        stepResult = await streamChatCompletion({
          profile,
          apiKey,
          messages: conversation,
          reasoningEffort,
          includeReasoningSummary: false,
          tools: toolsEnabled ? tools : undefined,
          signal,
          fetchImpl,
          runtime,
          callbacks: stepCallbacks,
        });
      } else if (
        // Graceful fallback if a custom/local model explicitly rejects tool schemas
        toolsEnabled &&
        step === 0 &&
        err instanceof ProviderRequestError &&
        err.code === "bad_request" &&
        /tool|function|schema/i.test(err.message)
      ) {
        toolsEnabled = false;
        callbacks?.onToolFallback?.(err.message);
        stepResult = await streamChatCompletion({
          profile,
          apiKey,
          messages: conversation,
          reasoningEffort,
          includeReasoningSummary,
          signal,
          fetchImpl,
          runtime,
          callbacks: stepCallbacks,
        });
      } else {
        throw err;
      }
    }

    if (stepResult.reasoning) {
      totalReasoning +=
        totalReasoning && !totalReasoning.endsWith("\n") && !stepResult.reasoning.startsWith("\n")
          ? `\n\n${stepResult.reasoning}`
          : stepResult.reasoning;
    }
    if (stepResult.reasoningDurationMs) {
      totalReasoningDurationMs += stepResult.reasoningDurationMs;
    }
    totalImages.push(...stepResult.images);
    if (stepResult.usage) {
      hasUsage = true;
      totalInput += stepResult.usage.inputTokens;
      totalOutput += stepResult.usage.outputTokens;
      totalReasoningTokens += stepResult.usage.reasoningTokens ?? 0;
    }

    if (stepResult.aborted) {
      return {
        text: totalText,
        reasoning: totalReasoning,
        reasoningDurationMs: totalReasoningDurationMs || undefined,
        images: totalImages,
        toolCalls: [],
        usage: buildFinalUsage(),
        aborted: true,
      };
    }

    if (!toolsEnabled || !executeTool || stepResult.toolCalls.length === 0) {
      return {
        text: totalText,
        reasoning: totalReasoning,
        reasoningDurationMs: totalReasoningDurationMs || undefined,
        images: totalImages,
        toolCalls: stepResult.toolCalls,
        usage: buildFinalUsage(),
        aborted: false,
      };
    }

    const assistantParts: LlmChatMessage["parts"] = [];
    if (stepResult.reasoning && stepResult.reasoningSignature) {
      assistantParts.push({
        type: "thinking",
        thinking: stepResult.reasoning,
        signature: stepResult.reasoningSignature,
      });
    }
    if (stepResult.text) {
      assistantParts.push({ type: "text", text: stepResult.text });
    }
    for (const tc of stepResult.toolCalls) {
      assistantParts.push({ type: "tool_call", toolCall: tc });
    }
    conversation.push({ role: "assistant", parts: assistantParts });

    if (signal?.aborted) {
      return {
        text: totalText,
        reasoning: totalReasoning,
        images: totalImages,
        toolCalls: [],
        usage: buildFinalUsage(),
        aborted: true,
      };
    }

    // Execute parallel tool invocations concurrently (FR-1.7)
    const toolResults = await Promise.all(
      stepResult.toolCalls.map(async (tc): Promise<ToolResult> => {
        callbacks?.onToolStart?.(tc);
        let toolRes: ToolResult;
        try {
          toolRes = await executeTool(tc);
        } catch (err) {
          toolRes = {
            toolCallId: tc.id,
            name: tc.name,
            content: redactSecrets(err instanceof Error ? err.message : String(err)),
            isError: true,
          };
        }
        callbacks?.onToolDone?.(tc, toolRes);
        return toolRes;
      }),
    );

    if (signal?.aborted) {
      return {
        text: totalText,
        reasoning: totalReasoning,
        images: totalImages,
        toolCalls: [],
        usage: buildFinalUsage(),
        aborted: true,
      };
    }

    conversation.push({
      role: "user",
      parts: toolResults.map((toolResult) => ({ type: "tool_result", toolResult })),
    });

    // If this was the final allowed tool step, run one tool-less synthesis pass
    if (step === maxSteps - 1) {
      let synthSeparator = false;
      const synthResult = await streamChatCompletion({
        profile,
        apiKey,
        messages: conversation,
        reasoningEffort,
        includeReasoningSummary,
        tools: undefined,
        signal,
        fetchImpl,
        runtime,
        callbacks: {
          onReasoningDelta: callbacks?.onReasoningDelta,
          onImageOutput: callbacks?.onImageOutput,
          onTextDelta: (delta) => {
            if (!synthSeparator && totalText.length > 0 && !totalText.endsWith("\n")) {
              synthSeparator = true;
              totalText += "\n\n";
              callbacks?.onTextDelta?.("\n\n");
            }
            totalText += delta;
            callbacks?.onTextDelta?.(delta);
          },
        },
      });
      if (synthResult.reasoning) {
        totalReasoning +=
          totalReasoning && !totalReasoning.endsWith("\n") && !synthResult.reasoning.startsWith("\n")
            ? `\n\n${synthResult.reasoning}`
            : synthResult.reasoning;
      }
      if (synthResult.reasoningDurationMs) {
        totalReasoningDurationMs += synthResult.reasoningDurationMs;
      }
      totalImages.push(...synthResult.images);
      if (synthResult.usage) {
        hasUsage = true;
        totalInput += synthResult.usage.inputTokens;
        totalOutput += synthResult.usage.outputTokens;
        totalReasoningTokens += synthResult.usage.reasoningTokens ?? 0;
      }
      return {
        text: totalText,
        reasoning: totalReasoning,
        reasoningDurationMs: totalReasoningDurationMs || undefined,
        images: totalImages,
        toolCalls: [],
        usage: buildFinalUsage(),
        aborted: synthResult.aborted,
      };
    }
  }

  return {
    text: totalText,
    reasoning: totalReasoning,
    reasoningDurationMs: totalReasoningDurationMs || undefined,
    images: totalImages,
    toolCalls: [],
    usage: buildFinalUsage(),
    aborted: false,
  };
}

/**
 * Generates dense vector embeddings via the configured Embedding role profile (FR-1.3).
 */
export async function generateEmbeddings(options: {
  profile: ProviderProfile;
  apiKey: string;
  inputs: string[];
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
}): Promise<EmbeddingResult> {
  const { profile, apiKey, inputs, signal, runtime, fetchImpl = runtime?.fetch ?? fetch } = options;
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const timeoutMs = Math.max(5_000, profile.timeoutMs ?? 60_000);
  const built = buildEmbeddingRequest({ profile, apiKey, inputs });
  const timed = createTimedSignal(timeoutMs, signal, runtime);

  try {
    const response = await fetchImpl(built.url, {
      method: "POST",
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal: timed.signal,
    });
    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw classifyHttpError(response.status, errBody);
    }
    const json = (await response.json()) as unknown;
    return parseEmbeddingResponse(apiStyle, profile.model, json);
  } catch (err) {
    if (timed.didTimeout()) {
      throw new ProviderRequestError(
        `Embedding request timed out after ${Math.round(timeoutMs / 1000)}s.`,
        "network",
      );
    }
    if (err instanceof ProviderRequestError) {
      throw err;
    }
    throw new ProviderRequestError(
      redactSecrets(err instanceof Error ? err.message : String(err)),
      "network",
    );
  } finally {
    timed.cleanup();
  }
}

export async function testProviderConnection(options: {
  profile: ProviderProfile;
  apiKey: string;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
}): Promise<ConnectionTestResult> {
  const { profile, apiKey, runtime, fetchImpl = runtime?.fetch ?? fetch } = options;
  const startedAt = Date.now();
  const timeoutMs = Math.min(20_000, Math.max(5_000, profile.timeoutMs ?? 15_000));

  let timed: ReturnType<typeof createTimedSignal> | null = null;

  try {
    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
    );

    // Test embedding profiles directly against the embedding endpoint (FR-1.3 & FR-1.4)
    if (caps.isEmbeddingModel) {
      const result = await generateEmbeddings({
        profile,
        apiKey,
        inputs: ["Prism connection test"],
        fetchImpl,
        runtime,
      });
      const latencyMs = Date.now() - startedAt;
      return {
        profileId: profile.id,
        ok: true,
        latencyMs,
        statusCode: 200,
        message: `Connected to ${profile.model} (${result.dimensions}-dim embeddings, ${latencyMs} ms)`,
      };
    }

    const testEffort: ReasoningEffort | undefined = caps.reasoningEfforts.includes("off")
      ? "off"
      : caps.reasoningEfforts.includes("minimal")
        ? "minimal"
        : caps.reasoningEfforts.includes("low")
          ? "low"
          : undefined;

    const built = buildProviderRequest({
      profile,
      apiKey,
      messages: [{ role: "user", parts: [{ type: "text", text: "Reply with OK." }] }],
      stream: false,
      reasoningEffort: testEffort,
      maxOutputTokens: testEffort && testEffort !== "off" ? 2048 : 64,
    });

    timed = createTimedSignal(timeoutMs, undefined, runtime);

    const response = await fetchImpl(built.url, {
      method: "POST",
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal: timed.signal,
    });
    const latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      const classified = classifyHttpError(response.status, errBody);
      return {
        profileId: profile.id,
        ok: false,
        latencyMs,
        statusCode: response.status,
        message: classified.message,
      };
    }

    return {
      profileId: profile.id,
      ok: true,
      latencyMs,
      statusCode: response.status,
      message: `Connected to ${profile.model} (${latencyMs} ms)`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const message = timed?.didTimeout()
      ? `Connection timed out after ${Math.round(timeoutMs / 1000)}s`
      : redactSecrets(err instanceof Error ? err.message : String(err));
    return {
      profileId: profile.id,
      ok: false,
      latencyMs,
      statusCode: err instanceof ProviderRequestError ? err.statusCode : undefined,
      message,
    };
  } finally {
    timed?.cleanup();
  }
}

/**
 * Queries the provider's live `/models` endpoint so users always see exact models enabled on
 * their API key or local server (OpenAI, Anthropic, Google Gemini, DeepSeek, Ollama, etc.).
 */
export async function fetchProviderModels(options: {
  profile: ProviderProfile;
  apiKey: string;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
}): Promise<ModelsListResult> {
  const { profile, apiKey, runtime, fetchImpl = runtime?.fetch ?? fetch } = options;
  let timed: ReturnType<typeof createTimedSignal> | null = null;

  try {
    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const built = buildListModelsRequest({ profile, apiKey });
    timed = createTimedSignal(15_000, undefined, runtime);

    const response = await fetchImpl(built.url, {
      method: "GET",
      headers: built.headers,
      signal: timed.signal,
    });
    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      const classified = classifyHttpError(response.status, errBody);
      return {
        profileId: profile.id,
        ok: false,
        models: [],
        error: classified.message,
      };
    }
    const json = (await response.json()) as unknown;
    const models = parseListModelsResponse(apiStyle, json);
    return {
      profileId: profile.id,
      ok: true,
      models,
    };
  } catch (err) {
    return {
      profileId: profile.id,
      ok: false,
      models: [],
      error: timed?.didTimeout()
        ? "Timed out fetching model list."
        : redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  } finally {
    timed?.cleanup();
  }
}
