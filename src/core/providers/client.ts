import { redactSecrets } from "../redact";
import type {
  CompactionMethod,
  ConnectionTestResult,
  EmbeddingResult,
  GeneratedAudioOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  ModelsListResult,
  NativeServerToolKind,
  ProviderErrorAction,
  ProviderErrorCode,
  ProviderProfile,
  ProviderWebSource,
  ReasoningEffort,
  TokenUsage,
  ToolActivityRecord,
  ToolCall,
  ToolDefinition,
  ToolResult,
} from "../types";
import {
  buildClaudeNativeCompactRequest,
  buildEmbeddingRequest,
  buildListModelsRequest,
  buildOpenAiNativeCompactRequest,
  buildProviderRequest,
  parseClaudeNativeCompactResponse,
  parseEmbeddingResponse,
  parseListModelsResponse,
  parseOpenAiNativeCompactPayload,
  parseProviderSseEvent,
  resolveEffectiveNativeServerTools,
  safeParseToolArguments,
} from "./adapters";
import {
  clampMaxToolSteps,
  estimateUsageCostUsd,
  isLocalEndpointUrl,
  resolveApiStyle,
  resolveModelCapabilities,
} from "./catalog";
import { parseSseStream } from "./sse";

export type { ProviderErrorAction, ProviderErrorCode };

export class ProviderRequestError extends Error {
  public readonly code: ProviderErrorCode;
  public readonly statusCode?: number;
  public readonly action?: ProviderErrorAction;

  constructor(
    message: string,
    code: ProviderErrorCode,
    statusCode?: number,
    action?: ProviderErrorAction,
  ) {
    super(redactSecrets(message));
    this.name = "ProviderRequestError";
    this.code = code;
    this.statusCode = statusCode;
    this.action = action;
  }
}

export interface StreamCallbacks {
  onTextDelta?: (delta: string) => void;
  onReasoningStart?: () => void;
  onReasoningDelta?: (delta: string) => void;
  onImageOutput?: (image: GeneratedImageOutput) => void;
  onAudioOutput?: (audio: GeneratedAudioOutput) => void;
  onServerToolActivity?: (activity: ToolActivityRecord) => void;
}

export interface StreamResult {
  text: string;
  reasoning: string;
  reasoningDurationMs?: number;
  reasoningSignature?: string;
  images: GeneratedImageOutput[];
  audios?: GeneratedAudioOutput[];
  toolCalls: ToolCall[];
  webSources?: ProviderWebSource[];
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

export function classifyHttpError(
  status: number,
  rawBody: string,
  retryAfterHeader?: string | null,
): ProviderRequestError {
  const detail = redactSecrets(extractApiErrorMessage(rawBody));
  const suffix = detail ? `: ${detail}` : "";

  if (status === 401 || status === 403) {
    return new ProviderRequestError(
      `Authentication failed (HTTP ${status}). Verify your API key and account permissions in Prism Settings${suffix}`,
      "auth",
      status,
      "settings",
    );
  }
  if (status === 429) {
    const retrySec = retryAfterHeader ? Number.parseFloat(retryAfterHeader) : NaN;
    const retryHint =
      Number.isFinite(retrySec) && retrySec > 0
        ? ` Retry after ~${Math.ceil(retrySec)}s.`
        : " Wait briefly or switch to a different model/profile.";
    return new ProviderRequestError(
      `Rate limit or quota exceeded (HTTP 429).${retryHint}${suffix}`,
      "rate_limit",
      status,
      "retry",
    );
  }
  if (status === 404) {
    return new ProviderRequestError(
      `Endpoint or model not found (HTTP 404). Verify Base URL and model name in Prism Settings${suffix}`,
      "not_found",
      status,
      "settings",
    );
  }
  if (status >= 400 && status < 500) {
    // Detect context window overflow so UI can offer one-click Compact (NFR-3)
    if (
      /context[_ ]length|maximum context|too many tokens|prompt is too long|token limit|exceeds the maximum/i.test(
        detail,
      )
    ) {
      return new ProviderRequestError(
        `Context limit reached (HTTP ${status}). Compact this conversation or detach context pills to continue${suffix}`,
        "context_length",
        status,
        "compact",
      );
    }
    // Detect unsupported multimodal inputs (e.g., image sent to text-only model) (NFR-3),
    // taking care NOT to misclassify native `image_generation` tool rejections as vision errors.
    if (
      !/image[_ -]?generation/i.test(detail) &&
      /(?:image|vision|multimodal|audio|input_image|image_url)[^.\n]{0,60}(?:not supported|unsupported|invalid|cannot|only text)|does not support (?:image|vision|audio)/i.test(
        detail,
      )
    ) {
      return new ProviderRequestError(
        `Model does not support this modality (HTTP ${status}). Assign a Vision-capable model under Settings → Model Routing or remove attached media${suffix}`,
        "unsupported_modality",
        status,
        "settings",
      );
    }
    // Detect unsupported reasoning / thinking parameters (NFR-3)
    if (
      /(?:reasoning[_ ]effort|thinking|thinking_budget|thinkingLevel|budget_tokens)[^.\n]{0,80}(?:not supported|unsupported|unknown|unrecognized|invalid|not allowed)/i.test(
        detail,
      )
    ) {
      return new ProviderRequestError(
        `Reasoning effort option not supported by this model/endpoint (HTTP ${status}). Set Reasoning Effort to Off or adjust capability overrides${suffix}`,
        "unsupported_reasoning",
        status,
        "settings",
      );
    }
    return new ProviderRequestError(
      `Request rejected (HTTP ${status})${suffix}`,
      "bad_request",
      status,
      "settings",
    );
  }
  return new ProviderRequestError(
    `Provider server error (HTTP ${status}). The upstream service may be temporarily unavailable${suffix}`,
    "unknown",
    status,
    "retry",
  );
}

/**
 * Classifies network/transport failures into actionable offline, local-server, or timeout errors (`NFR-3`).
 */
export function classifyNetworkError(
  err: unknown,
  url: string,
  options?: { timedOut?: boolean; timeoutMs?: number; navigatorOnline?: boolean },
): ProviderRequestError {
  const isLocal = isLocalEndpointUrl(url);
  if (options?.timedOut) {
    const secs = Math.round((options.timeoutMs ?? 90_000) / 1000);
    return new ProviderRequestError(
      isLocal
        ? `Local model server at ${url} timed out after ${secs}s. Large local models may still be loading into RAM/VRAM—increase timeout in Settings or retry.`
        : `Request timed out after ${secs}s. Check your connection or increase timeout in Settings.`,
      "network",
      undefined,
      "retry",
    );
  }

  const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err));
  const onlineFlag =
    typeof options?.navigatorOnline === "boolean"
      ? options.navigatorOnline
      : typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
        ? navigator.onLine
        : true;

  if (isLocal) {
    return new ProviderRequestError(
      `Could not connect to local LLM server (${url}). Make sure Ollama or LM Studio is running locally and listening on this port (${rawMsg}).`,
      "network",
      undefined,
      "settings",
    );
  }

  if (
    !onlineFlag ||
    /NS_ERROR_OFFLINE|ERR_INTERNET_DISCONNECTED|offline|network is unreachable|ENOTFOUND|DNS/i.test(
      rawMsg,
    )
  ) {
    return new ProviderRequestError(
      `You appear to be offline and cannot reach ${url}. Reconnect to the internet or switch to a local Ollama / LM Studio profile for 100% offline operation.`,
      "offline",
      undefined,
      "switch-local",
    );
  }

  return new ProviderRequestError(
    `Network error reaching ${url}: ${rawMsg}`,
    "network",
    undefined,
    "retry",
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

function extractRejectedNativeTools(
  errMessage: string,
  activeNativeTools: NativeServerToolKind[],
): NativeServerToolKind[] {
  const rejected: NativeServerToolKind[] = [];
  const patterns: Array<[NativeServerToolKind, RegExp]> = [
    ["image_generation", /image[_ -]?generation/i],
    ["code_interpreter", /code[_ -]?interpreter|\bcontainer\b/i],
    ["code_execution", /code[_ -]?execution/i],
    ["web_fetch", /web[_ -]?fetch/i],
    ["url_context", /url[_ -]?context/i],
    ["web_search", /web[_ -]?search/i],
    ["google_search", /google[_ -]?search/i],
  ];
  for (const [kind, re] of patterns) {
    if (activeNativeTools.includes(kind) && re.test(errMessage)) {
      rejected.push(kind);
    }
  }
  return rejected;
}

function appendUniqueWebSources(
  target: ProviderWebSource[],
  incoming: ProviderWebSource[],
): void {
  const seen = new Set(target.map((s) => s.url));
  for (const src of incoming) {
    if (!seen.has(src.url)) {
      seen.add(src.url);
      target.push(src);
    }
  }
}

export async function streamChatCompletion(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  reasoningEffort?: ReasoningEffort;
  includeReasoningSummary?: boolean;
  tools?: ToolDefinition[];
  enableNativeTools?: boolean;
  disabledNativeTools?: ReadonlySet<NativeServerToolKind>;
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
    enableNativeTools = false,
    disabledNativeTools,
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
    enableNativeTools,
    disabledNativeTools,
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
  const webSources: ProviderWebSource[] = [];
  const completedToolCalls: ToolCall[] = [];
  const pendingToolCalls = new Map<number, { id: string; name: string; argumentsJson: string }>();
  const serverToolIndices = new Set<number>();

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
      throw classifyNetworkError(err, built.url, {
        timedOut: timed.didTimeout(),
        timeoutMs,
      });
    }

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      const retryAfter = response.headers?.get?.("retry-after");
      throw classifyHttpError(response.status, errBody, retryAfter);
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

      if (typeof chunk.serverToolBlockIndex === "number") {
        serverToolIndices.add(chunk.serverToolBlockIndex);
      }
      if (chunk.serverToolActivities) {
        for (const activity of chunk.serverToolActivities) {
          callbacks?.onServerToolActivity?.(activity);
        }
      }
      if (chunk.webSources) {
        appendUniqueWebSources(webSources, chunk.webSources);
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
          // Never treat server-side tool input_json_delta (e.g. Claude server_tool_use) as a client tool call
          if (serverToolIndices.has(delta.index)) {
            continue;
          }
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
      webSources: webSources.length > 0 ? webSources : undefined,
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
 * Enables provider-native built-in server tools (web search, web fetch, code execution,
 * image generation) by default on official OpenAI, Claude, and Google Gemini models, with
 * automatic graceful fallback if a model/tier rejects a specific server tool or schema.
 */
export async function runChatWithTools(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  reasoningEffort?: ReasoningEffort;
  tools?: ToolDefinition[];
  executeTool?: ToolExecutor;
  enableNativeTools?: boolean;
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
    enableNativeTools = true,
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

  const hasImageInputs = messages.some((m) => m.parts.some((p) => p.type === "image"));
  if (hasImageInputs && !caps.supportsVision) {
    throw new ProviderRequestError(
      `The selected model "${profile.model}" does not support image/vision inputs. Assign a Vision-capable model under Settings → Model Routing (or enable Vision in Custom Capabilities) to analyze images or PDF figure crops.`,
      "unsupported_modality",
      400,
      "settings",
    );
  }

  const conversation: LlmChatMessage[] = [...messages];
  let totalText = "";
  let totalReasoning = "";
  let totalReasoningDurationMs = 0;
  const totalImages: GeneratedImageOutput[] = [];
  const totalWebSources: ProviderWebSource[] = [];
  let totalInput = 0;
  let totalOutput = 0;
  let totalReasoningTokens = 0;
  let hasUsage = false;
  let toolsEnabled = caps.supportsTools && tools.length > 0 && Boolean(executeTool);
  let nativeToolsEnabled = enableNativeTools;
  const disabledNativeTools = new Set<NativeServerToolKind>();
  let includeReasoningSummary = true;
  let effectiveReasoningEffort: ReasoningEffort | undefined = reasoningEffort;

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
      onAudioOutput: callbacks?.onAudioOutput,
      onServerToolActivity: callbacks?.onServerToolActivity,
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

    let stepResult!: StreamResult;
    let nativeFallbackRetries = 0;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        stepResult = await streamChatCompletion({
          profile,
          apiKey,
          messages: conversation,
          reasoningEffort: effectiveReasoningEffort,
          includeReasoningSummary,
          tools: toolsEnabled ? tools : undefined,
          enableNativeTools: nativeToolsEnabled,
          disabledNativeTools,
          signal,
          fetchImpl,
          runtime,
          callbacks: stepCallbacks,
        });
        break;
      } catch (err) {
        // 1. Graceful fallback if an unverified OpenAI org rejects `reasoning.summary: "auto"`
        if (
          includeReasoningSummary &&
          effectiveReasoningEffort &&
          effectiveReasoningEffort !== "off" &&
          profile.category === "openai" &&
          err instanceof ProviderRequestError &&
          (err.code === "bad_request" || err.code === "unsupported_reasoning") &&
          /summary|verified/i.test(err.message)
        ) {
          includeReasoningSummary = false;
          continue;
        }

        // 2. Graceful fallback if a model/proxy rejects reasoning effort parameters (`NFR-3`)
        if (
          effectiveReasoningEffort &&
          effectiveReasoningEffort !== "off" &&
          err instanceof ProviderRequestError &&
          err.code === "unsupported_reasoning"
        ) {
          effectiveReasoningEffort = undefined;
          includeReasoningSummary = false;
          continue;
        }

        // 3. Graceful fallback if a provider/model/tier rejects one or more built-in server tools
        //    (e.g., Gemini 2.5 disallowing built-in tools + function calling, or an OpenAI/Claude
        //    tier rejecting image_generation or code_execution). Preserves Zotero client tools!
        const activeNative = resolveEffectiveNativeServerTools(
          profile,
          caps,
          nativeToolsEnabled,
          disabledNativeTools,
        );
        if (
          activeNative.length > 0 &&
          nativeFallbackRetries < 2 &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request" &&
          /tool|function|web[_ -]?search|web[_ -]?fetch|code[_ -]?execution|code[_ -]?interpreter|image[_ -]?generation|google[_ -]?search|url[_ -]?context|container|beta|grounding|unsupported|not supported/i.test(
            err.message,
          )
        ) {
          nativeFallbackRetries += 1;
          const specificallyRejected = extractRejectedNativeTools(err.message, activeNative);
          if (specificallyRejected.length > 0 && specificallyRejected.length < activeNative.length) {
            for (const kind of specificallyRejected) {
              disabledNativeTools.add(kind);
            }
          } else {
            nativeToolsEnabled = false;
          }
          continue;
        }

        // 4. Graceful fallback if a custom/local model explicitly rejects client tool schemas
        if (
          toolsEnabled &&
          step === 0 &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request" &&
          /tool|function|schema/i.test(err.message)
        ) {
          toolsEnabled = false;
          nativeToolsEnabled = false;
          callbacks?.onToolFallback?.(err.message);
          continue;
        }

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
    if (stepResult.webSources) {
      appendUniqueWebSources(totalWebSources, stepResult.webSources);
    }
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
        webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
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
        webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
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
        reasoningEffort: effectiveReasoningEffort,
        includeReasoningSummary,
        tools: undefined,
        enableNativeTools: false,
        signal,
        fetchImpl,
        runtime,
        callbacks: {
          onReasoningDelta: callbacks?.onReasoningDelta,
          onImageOutput: callbacks?.onImageOutput,
          onAudioOutput: callbacks?.onAudioOutput,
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
      if (synthResult.webSources) {
        appendUniqueWebSources(totalWebSources, synthResult.webSources);
      }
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
        webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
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
    webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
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
    const models = parseListModelsResponse(apiStyle, json, profile.category);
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

export interface CompactionResult {
  summary: string;
  opaqueCompactionPayload?: string;
  model: string;
  method: CompactionMethod;
  aborted: boolean;
}

/**
 * Compacts a long conversation prioritizing the provider's inherent native compaction API:
 * 1. OpenAI Responses API `POST /v1/responses/compact`
 * 2. Anthropic Messages API `compact-2026-01-12` Context Management
 * 3. Graceful structured-prompt summarization fallback for unsupported models/endpoints.
 */
export async function compactConversationWithProvider(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
}): Promise<CompactionResult> {
  const { profile, apiKey, messages, signal, runtime, fetchImpl = runtime?.fetch ?? fetch } = options;
  const timeoutMs = Math.max(15_000, profile.timeoutMs ?? 60_000);

  // 1. Prioritize OpenAI's inherent `/responses/compact` API when using official OpenAI series
  if (profile.category === "openai") {
    const timed = createTimedSignal(timeoutMs, signal, runtime);
    try {
      const built = buildOpenAiNativeCompactRequest({ profile, apiKey, messages });
      const resp = await fetchImpl(built.url, {
        method: "POST",
        headers: built.headers,
        body: JSON.stringify(built.body),
        signal: timed.signal,
      });
      if (resp.ok) {
        const json = (await resp.json().catch(() => null)) as unknown;
        const parsed = parseOpenAiNativeCompactPayload(json);
        if (parsed?.summary) {
          return {
            summary: parsed.summary,
            opaqueCompactionPayload: parsed.encryptedContent,
            model: profile.model,
            method: "native-openai",
            aborted: false,
          };
        }
      }
    } catch {
      if (signal?.aborted) {
        return { summary: "", model: profile.model, method: "native-openai", aborted: true };
      }
      // Fall through cleanly to prompt fallback when `/responses/compact` is unavailable
    } finally {
      timed.cleanup();
    }
  }

  // 2. Prioritize Anthropic's inherent Context Management Compaction (`compact-2026-01-12`) for Claude series
  if (profile.category === "claude") {
    const timed = createTimedSignal(timeoutMs, signal, runtime);
    try {
      const built = buildClaudeNativeCompactRequest({ profile, apiKey, messages });
      const resp = await fetchImpl(built.url, {
        method: "POST",
        headers: built.headers,
        body: JSON.stringify(built.body),
        signal: timed.signal,
      });
      if (resp.ok) {
        const json = (await resp.json().catch(() => null)) as unknown;
        const nativeSummary = parseClaudeNativeCompactResponse(json);
        if (nativeSummary) {
          return {
            summary: nativeSummary,
            model: profile.model,
            method: "native-claude",
            aborted: false,
          };
        }
      }
    } catch {
      if (signal?.aborted) {
        return { summary: "", model: profile.model, method: "native-claude", aborted: true };
      }
      // Fall through cleanly to prompt fallback when native beta compaction is unavailable
    } finally {
      timed.cleanup();
    }
  }

  // 3. Fallback: structured academic summarization prompt
  const compactPrompt: LlmChatMessage = {
    role: "system",
    parts: [
      {
        type: "text",
        text: [
          "You are compacting an ongoing academic paper Q&A conversation to save context window tokens.",
          "Produce a concise, structured Markdown summary preserving:",
          "1. Paper concepts, equations, terminology, and findings already discussed.",
          "2. Key answers, conclusions, and any page numbers or citations referenced.",
          "3. Open questions or active lines of inquiry.",
          "Be dense and accurate—omit pleasantries and repetition.",
        ].join("\n"),
      },
    ],
  };

  const transcriptText = messages
    .map((m) => {
      const body = m.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("\n")
        .trim();
      return body ? `**${m.role.toUpperCase()}:** ${body}` : "";
    })
    .filter(Boolean)
    .join("\n\n");

  const userPrompt: LlmChatMessage = {
    role: "user",
    parts: [
      {
        type: "text",
        text: `Compact the following conversation into a concise continuation summary:\n\n${transcriptText}`,
      },
    ],
  };

  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const caps = resolveModelCapabilities(
    profile.category,
    apiStyle,
    profile.model,
    profile.reasoningEffortsOverride,
    profile.baseUrl,
    profile.capabilitiesOverride,
  );
  const compactEffort = caps.reasoningEfforts.includes("off")
    ? "off"
    : caps.reasoningEfforts.includes("low")
      ? "low"
      : undefined;

  const result = await streamChatCompletion({
    profile,
    apiKey,
    messages: [compactPrompt, userPrompt],
    reasoningEffort: compactEffort,
    maxOutputTokens: 2048,
    signal,
    fetchImpl,
    runtime,
  });

  if (result.aborted) {
    return {
      summary: "",
      model: profile.model,
      method: "prompt-fallback",
      aborted: true,
    };
  }

  const summary = result.text.trim();
  if (!summary) {
    throw new ProviderRequestError("Model returned an empty compaction summary.", "unknown");
  }

  return {
    summary,
    model: profile.model,
    method: "prompt-fallback",
    aborted: false,
  };
}
