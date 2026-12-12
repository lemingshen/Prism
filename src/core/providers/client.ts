import {
  buildCondensationPrompt,
  buildNativeCompactionInstructions,
  buildOptimizedCompactionSystemPrompt,
  chunkCompactionTurns,
  computeCompactionBudget,
  enforceHardSummaryCap,
  prepareCompactionTranscript,
} from "../chat/compaction";
import { redactSecrets } from "../redact";
import {
  extractRejectedSamplingFields,
  isSamplingParameterError,
  type SamplingFieldName,
} from "../sampling";
import { estimateTokens } from "../uiHelpers";
import { canonicalizeWebSourceUrl, extractArxivIdFromUrl } from "../webSourceUrl";
import type {
  CompactionMethod,
  ConnectionTestResult,
  EmbeddingResult,
  GeneratedAudioOutput,
  GeneratedFileOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  ModelsListResult,
  NativeServerToolKind,
  ProviderErrorAction,
  ProviderErrorCode,
  ProviderProfile,
  ProviderWebGroundingSpan,
  ProviderWebSource,
  ReasoningEffort,
  SamplingParameters,
  StreamStatusPhase,
  TokenUsage,
  ToolActivityRecord,
  ToolCall,
  ToolDefinition,
  ToolResult,
} from "../types";
import {
  buildClaudeNativeCompactRequest,
  buildEmbeddingRequest,
  buildImageGenerationRequest,
  buildListModelsRequest,
  buildOpenAiNativeCompactRequest,
  buildProviderRequest,
  extractClaudeCodeExecutionFiles,
  extractOpenAiContainerFiles,
  parseClaudeNativeCompactResponse,
  parseEmbeddingResponse,
  parseImageGenerationResponse,
  parseListModelsResponseWithMetadata,
  parseOpenAiNativeCompactPayload,
  parseProviderSseEvent,
  resolveEffectiveNativeServerTools,
  safeParseToolArguments,
  type ProviderGeneratedFileRef,
} from "./adapters";
import { downloadProviderGeneratedArtifacts } from "./fileUpload";
import {
  clampMaxToolSteps,
  estimateUsageCostUsd,
  isLocalEndpointUrl,
  lookupModelContextWindow,
  resolveApiStyle,
  resolveEffectiveContextTokens,
  resolveModelCapabilities,
} from "./catalog";
import { parseSseStream, SseIdleTimeoutError } from "./sse";

export { canonicalizeWebSourceUrl };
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

export interface StreamDiagnosticEvent {
  kind: "headers" | "first_chunk" | "step_complete" | "retry";
  step?: number;
  attempt?: number;
  elapsedMs: number;
  payloadBytes?: number;
  toolCount?: number;
  toolCallsCount?: number;
  reason?: string;
}

export interface StreamCallbacks {
  onTextDelta?: (delta: string) => void;
  onReasoningStart?: () => void;
  onReasoningEnd?: () => void;
  onReasoningDelta?: (delta: string) => void;
  onStreamPhase?: (phase: StreamStatusPhase | null) => void;
  onDiagnostic?: (event: StreamDiagnosticEvent) => void;
  onImageOutput?: (image: GeneratedImageOutput) => void;
  onAudioOutput?: (audio: GeneratedAudioOutput) => void;
  onFileOutput?: (file: GeneratedFileOutput) => void;
  onServerToolActivity?: (activity: ToolActivityRecord) => void;
}

export interface StreamResult {
  text: string;
  reasoning: string;
  reasoningDurationMs?: number;
  reasoningSignature?: string;
  /** Verbatim per-block signed thinking items for lossless Anthropic tool continuation */
  thinkingBlocks?: Array<{ thinking: string; signature: string }>;
  /** Exact verbatim Anthropic content blocks in original index order (thinking, redacted_thinking, text, server_tool_use, *_tool_result, tool_use) */
  rawAnthropicContent?: Array<Record<string, unknown>>;
  /** Exact verbatim OpenAI Responses API output items for stateless (`store: false`) encrypted reasoning & tool continuation */
  rawOpenAiOutputItems?: Array<Record<string, unknown>>;
  /** Exact verbatim Google Gemini `candidates[0].content.parts` preserving all `thoughtSignature`s and code execution blocks */
  rawGeminiParts?: Array<Record<string, unknown>>;
  /** Exact upstream reasoning fields emitted by OpenAI-compatible Chat Completions (DeepSeek/Kimi `reasoning_content`, OpenRouter `reasoning_details`) */
  openAiChatReasoning?: {
    reasoningContent?: string;
    reasoning?: string;
    reasoningDetails?: Array<Record<string, unknown>>;
  };
  images: GeneratedImageOutput[];
  audios?: GeneratedAudioOutput[];
  files?: GeneratedFileOutput[];
  toolCalls: ToolCall[];
  webSources?: ProviderWebSource[];
  webGroundingSpans?: ProviderWebGroundingSpan[];
  stopReason?: string;
  usage?: TokenUsage;
  aborted: boolean;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ProviderRuntime {
  fetch?: FetchLike;
  AbortController?: typeof AbortController;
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
  if (status === 408) {
    return new ProviderRequestError(
      `Request timed out on the upstream server (HTTP 408). Click Retry to try again${suffix}`,
      "network",
      status,
      "retry",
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
      /(?:(?:reasoning[_ ]?effort|reasoning|thinking|thinking_budget|thinkingLevel|budget_tokens)[^.\n]{0,80}(?:not supported|unsupported|unknown|unrecognized|invalid|not allowed|must be one of|expected one of)|(?:unsupported|unknown|unrecognized|invalid|unexpected)[^.\n]{0,60}(?:reasoning[_ ]?effort|thinking|thinking_budget|thinkingLevel|budget_tokens)|does not support[^.\n]{0,40}(?:reasoning|thinking))/i.test(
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
    // Detect unsupported sampling parameters (`temperature`, `top_p`, `max_output_tokens`) (FR-50.1)
    if (isSamplingParameterError(detail)) {
      return new ProviderRequestError(
        `Sampling parameter not supported by this model/endpoint (HTTP ${status})${suffix}`,
        "unsupported_sampling",
        status,
        "retry",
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
 * Classifies network/transport failures into actionable offline or local-server errors (`NFR-3`).
 */
export function classifyNetworkError(
  err: unknown,
  url: string,
  options?: { navigatorOnline?: boolean },
): ProviderRequestError {
  const isLocal = isLocalEndpointUrl(url);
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

const TRANSIENT_STREAM_ERROR_RE =
  /error in input stream|input stream|body stream|stream (?:closed|aborted|reset|interrupted|ended)|premature close|unexpected (?:eof|end of)|terminated|socket hang up|econnreset|epipe|etimedout|networkerror|network error|failed to fetch|load failed|ns_error_net_|ns_error_connection_|http\/2|protocol error|internal_error|broken pipe/i;

export function isTransientStreamTransportError(err: unknown): boolean {
  if (err instanceof SseIdleTimeoutError) return true;
  const rawMsg = err instanceof Error ? err.message : String(err);
  return TRANSIENT_STREAM_ERROR_RE.test(rawMsg);
}

/**
 * Classifies mid-stream `ReadableStream` / transport drops (e.g. Gecko's
 * `TypeError: Error in input stream` when an upstream proxy or HTTP/2 connection resets
 * during long reasoning streams) into a clear, retryable `ProviderRequestError`.
 */
export function classifyStreamReadError(
  err: unknown,
  url: string,
  options?: { navigatorOnline?: boolean },
): ProviderRequestError {
  if (err instanceof SseIdleTimeoutError) {
    return new ProviderRequestError(err.message, "network", undefined, "retry");
  }
  const rawMsg = redactSecrets(err instanceof Error ? err.message : String(err));
  const onlineFlag =
    typeof options?.navigatorOnline === "boolean"
      ? options.navigatorOnline
      : typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
        ? navigator.onLine
        : true;
  if (
    !onlineFlag ||
    /NS_ERROR_OFFLINE|ERR_INTERNET_DISCONNECTED|offline|network is unreachable/i.test(rawMsg)
  ) {
    return classifyNetworkError(err, url, { navigatorOnline: false });
  }
  let hostLabel = url;
  try {
    hostLabel = new URL(url).host || url;
  } catch {
    // Keep raw URL fallback
  }
  return new ProviderRequestError(
    `Connection interrupted while streaming from ${hostLabel} (${rawMsg}). This typically happens when the upstream server or proxy drops a long-running stream — click Retry to try again.`,
    "network",
    undefined,
    "retry",
  );
}

function classifyStreamEventError(rawMessage: string): ProviderRequestError {
  const detail = redactSecrets(rawMessage).trim() || "Provider reported a stream error.";
  if (/rate[_ ]?limit|too many requests|quota|429/i.test(detail)) {
    return new ProviderRequestError(detail, "rate_limit", 429, "retry");
  }
  if (
    /context[_ ]length|maximum context|too many tokens|prompt is too long|token limit/i.test(detail)
  ) {
    return new ProviderRequestError(detail, "context_length", 400, "compact");
  }
  if (
    /overloaded|temporarily unavailable|server error|internal[_ ]?error|api[_ ]?error|upstream|bad gateway|gateway timeout|service unavailable|timed? ?out|connection|reset|502|503|504|520|522|524|529|try again/i.test(
      detail,
    )
  ) {
    return new ProviderRequestError(detail, "network", undefined, "retry");
  }
  return new ProviderRequestError(detail, "unknown", undefined, "retry");
}

const TRANSIENT_RETRYABLE_STATUS_CODES = new Set([408, 500, 502, 503, 504, 520, 522, 524, 529]);

/**
 * Returns true when an error represents a transient network/stream interruption or upstream
 * 5xx/408/Cloudflare gateway hiccup that is safe to retry automatically with backoff.
 */
export function isTransientRetryableProviderError(err: unknown): boolean {
  return (
    err instanceof ProviderRequestError &&
    err.action === "retry" &&
    (err.code === "network" ||
      (typeof err.statusCode === "number" && TRANSIENT_RETRYABLE_STATUS_CODES.has(err.statusCode)))
  );
}

function computeTransientBackoffMs(baseDelayMs: number, retryNumber: number): number {
  if (baseDelayMs <= 0) return 0;
  return Math.min(10_000, Math.round(baseDelayMs * Math.pow(2, Math.max(0, retryNumber - 1))));
}

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => {
      clearTimeout(timer);
      finish();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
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

const ARXIV_TITLE_PREFIX_RE =
  /^\[?\s*(?:arxiv\s*:\s*)?(\d{4}\.\d{4,5})(?:v\d+)?\s*\]?(?:\s+|[:\-–—|]|$)/i;
const LEADING_SOURCE_NOISE_RES = [
  /^\[?\s*(?:arxiv\s*:\s*)?\d{4}\.\d{4,5}(?:v\d+)?\s*\]?\s*[:\-–—|]?\s+/i,
  /^(?:\[?pdf\]?|quick\s+review|paper\s+review|paper\s+summary|brief\s+review|summary\s+of|review\s+of|notes?\s+on)\s*[:\-–—|]?\s+/i,
];
const SITE_SUFFIX_HINT_RE =
  /\b(?:arxiv|openreview|github|flower|baselines|medium|towards|blog|scholar|ieee|acm|springer|nature|science|neurips|icml|iclr|cvpr|aaai|acl|emnlp|proceedings|docs|documentation|pdf|wikipedia|hugging\s*face|papers\s+with\s+code|researchgate|sciencedirect|semanticscholar|review|summary)\b/i;
const DISTINCT_WORK_SUFFIX_RE =
  /^(?:part\s+(?:2|3|4|ii|iii|iv)|ii|iii|iv|v\d+|revisited|extended|a\s+survey|survey|erratum|corrigendum|rebuttal|comment\s+on|reply\s+to|addendum|supplement)\b/i;
const HAS_CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;

function extractArxivIdFromTitle(title: string): string | null {
  const m = title.trim().match(ARXIV_TITLE_PREFIX_RE);
  return m?.[1] ? m[1].toLowerCase() : null;
}

function stripWebSourceTitleNoise(title: string): string {
  let clean = title.trim().replace(/\s+/g, " ");
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false;
    for (const re of LEADING_SOURCE_NOISE_RES) {
      const next = clean.replace(re, "").trim();
      if (next.length > 0 && next !== clean) {
        clean = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  const pipeMatch = clean.match(/^(.+?)\s+(?:\||::|—|–)\s+[^|]+$/);
  if (pipeMatch?.[1] && pipeMatch[1].trim().length >= 20) {
    clean = pipeMatch[1].trim();
  }
  const dashMatch = clean.match(/^(.+?)\s+-\s+(.+)$/);
  if (
    dashMatch?.[1] &&
    dashMatch[2] &&
    (dashMatch[1].trim().length >= 30 ||
      (dashMatch[1].trim().length >= 18 && SITE_SUFFIX_HINT_RE.test(dashMatch[2])))
  ) {
    clean = dashMatch[1].trim();
  }
  return clean.replace(/\s*(?:\.{3}|…)\s*$/, "").trim();
}

function normalizeAlnumSpaces(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function scoreWebSourceUrl(url: string, cited?: boolean): number {
  let score = 5;
  const lower = url.toLowerCase();
  const isPdf = /\/pdf(?:\/|\?|$)|\.pdf(?:[?#]|$)/i.test(lower);
  if (
    !isPdf &&
    /(?:^|\/\/)(?:(?:dx\.)?doi\.org|arxiv\.org\/abs\/|openreview\.net\/forum|aclanthology\.org\/|dl\.acm\.org|ieeexplore\.ieee\.org|proceedings\.neurips\.cc|proceedings\.mlr\.press|openaccess\.thecvf\.com|link\.springer\.com|nature\.com|science\.org|pubmed\.ncbi\.nlm\.nih\.gov|pmc\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov\/pmc|usenix\.org|ndss-symposium\.org|iclr\.cc|icml\.cc|aaai\.org)/i.test(
      lower,
    )
  ) {
    score = 40;
  } else if (
    /(?:^|\/\/)(?:(?:www\.)?semanticscholar\.org|scholar\.google\.|arxiv\.org\/html\/|ar5iv\.labs\.arxiv\.org|huggingface\.co\/papers|github\.com)/i.test(
      lower,
    )
  ) {
    score = 25;
  } else if (isPdf) {
    score = 15;
  }
  if (cited) {
    score += 10;
  }
  return score;
}

function scoreWebSourceTitle(rawTitle: string, url: string): number {
  const trimmed = rawTitle.trim();
  if (!trimmed) return -100;
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    // Malformed URL — keep empty host fallback
  }
  if (host && trimmed.toLowerCase() === host) {
    return -30;
  }
  const clean = stripWebSourceTitleNoise(trimmed);
  let score = Math.min(clean.length, 130) / 2;
  if (LEADING_SOURCE_NOISE_RES.some((re) => re.test(trimmed))) {
    score -= 25;
  }
  if (/\s+(?:\||::|—|–|-)\s+[^|-]+$/.test(trimmed) && clean.length < trimmed.length - 4) {
    score -= 15;
  }
  return score;
}

interface IndexedWebSource {
  source: ProviderWebSource;
  canonicalUrl: string;
  arxivId: string | null;
  cleanTitle: string;
  normTitle: string;
  wordCount: number;
  isBareHost: boolean;
  urlScore: number;
  titleScore: number;
}

function indexWebSource(src: ProviderWebSource): IndexedWebSource {
  const canonicalUrl = canonicalizeWebSourceUrl(src.url);
  const arxivId = extractArxivIdFromUrl(src.url) ?? extractArxivIdFromTitle(src.title);
  const cleanTitle = stripWebSourceTitleNoise(src.title);
  const normTitle = normalizeAlnumSpaces(cleanTitle);
  const wordCount = normTitle ? normTitle.split(" ").length : 0;
  let isBareHost = false;
  try {
    const host = new URL(src.url).hostname.replace(/^www\./i, "").toLowerCase();
    isBareHost = src.title.trim().toLowerCase() === host;
  } catch {
    // Malformed URL — leave as false
  }
  return {
    source: src,
    canonicalUrl,
    arxivId,
    cleanTitle,
    normTitle,
    wordCount,
    isBareHost,
    urlScore: scoreWebSourceUrl(src.url, src.cited),
    titleScore: scoreWebSourceTitle(src.title, src.url),
  };
}

function isSameWebSource(a: IndexedWebSource, b: IndexedWebSource): boolean {
  if (a.canonicalUrl === b.canonicalUrl) {
    return true;
  }
  if (a.arxivId && b.arxivId && a.arxivId === b.arxivId) {
    return true;
  }
  if (a.isBareHost || b.isBareHost || a.normTitle.length < 16 || b.normTitle.length < 16) {
    return false;
  }
  if (a.normTitle === b.normTitle) {
    return true;
  }
  const [short, long] =
    a.normTitle.length <= b.normTitle.length ? [a, b] : [b, a];
  const isSubstantialPrefix =
    short.normTitle.length >= 32 &&
    (short.wordCount >= 4 || (HAS_CJK_RE.test(short.normTitle) && short.normTitle.length >= 12));
  if (!isSubstantialPrefix || !long.normTitle.startsWith(`${short.normTitle} `)) {
    return false;
  }
  const remainder = long.normTitle.slice(short.normTitle.length + 1);
  if (DISTINCT_WORK_SUFFIX_RE.test(remainder)) {
    return false;
  }
  // Avoid merging "Title" with "Title: A Survey" / "Title: Subtitle" when the shorter title
  // ended right at a colon boundary in the longer title.
  if (!short.cleanTitle.includes(":")) {
    const colonIdx = long.cleanTitle.indexOf(":");
    if (colonIdx > 0) {
      const beforeColonNorm = normalizeAlnumSpaces(long.cleanTitle.slice(0, colonIdx));
      if (beforeColonNorm === short.normTitle) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Collapses duplicate mirrors of the same paper or web page (arXiv abs/pdf, OpenReview,
 * Semantic Scholar, publisher pages, blog reviews, and truncated titles) into one canonical
 * entry while preserving `cited: true` and choosing the cleanest title and landing URL.
 */
export function deduplicateWebSources(sources: ProviderWebSource[]): ProviderWebSource[] {
  const entries: IndexedWebSource[] = [];
  for (const raw of sources) {
    const candidate = indexWebSource(raw);
    const matchIdx = entries.findIndex((existing) => isSameWebSource(existing, candidate));
    if (matchIdx === -1) {
      entries.push(candidate);
      continue;
    }
    const existing = entries[matchIdx]!;
    const mergedCited = Boolean(existing.source.cited || candidate.source.cited);
    const pickCandidateUrl = candidate.urlScore > existing.urlScore;
    const pickCandidateTitle = candidate.titleScore > existing.titleScore;
    const bestUrl = pickCandidateUrl ? candidate.source.url : existing.source.url;
    const bestTitle = pickCandidateTitle ? candidate.source.title : existing.source.title;
    const mergedSource: ProviderWebSource = mergedCited
      ? { title: bestTitle, url: bestUrl, cited: true }
      : { title: bestTitle, url: bestUrl };
    const mergedIndexed = indexWebSource(mergedSource);
    // Preserve richer metadata across the merged group so later mirrors still match
    mergedIndexed.arxivId = existing.arxivId ?? candidate.arxivId;
    if (candidate.normTitle.length > existing.normTitle.length && !candidate.isBareHost) {
      mergedIndexed.cleanTitle = candidate.cleanTitle;
      mergedIndexed.normTitle = candidate.normTitle;
      mergedIndexed.wordCount = candidate.wordCount;
    } else if (existing.normTitle.length > mergedIndexed.normTitle.length && !existing.isBareHost) {
      mergedIndexed.cleanTitle = existing.cleanTitle;
      mergedIndexed.normTitle = existing.normTitle;
      mergedIndexed.wordCount = existing.wordCount;
    }
    mergedIndexed.urlScore = Math.max(existing.urlScore, candidate.urlScore);
    mergedIndexed.titleScore = Math.max(existing.titleScore, candidate.titleScore);
    entries[matchIdx] = mergedIndexed;
  }
  return entries.map((e) => e.source);
}

function appendUniqueWebSources(
  target: ProviderWebSource[],
  incoming: ProviderWebSource[],
): void {
  if (incoming.length === 0) return;
  const merged = deduplicateWebSources([...target, ...incoming]);
  target.splice(0, target.length, ...merged);
}

function isPlainGeminiTextPart(part: Record<string, unknown>): boolean {
  return (
    typeof part.text === "string" &&
    !part.functionCall &&
    !part.executableCode &&
    !part.codeExecutionResult &&
    !part.inlineData
  );
}

function mergeGeminiRawParts(
  acc: Array<Record<string, unknown>>,
  incoming: Array<Record<string, unknown>>,
): void {
  for (const raw of incoming) {
    const part: Record<string, unknown> = { ...raw };
    const prev = acc[acc.length - 1];
    if (
      prev &&
      isPlainGeminiTextPart(prev) &&
      isPlainGeminiTextPart(part) &&
      Boolean(prev.thought) === Boolean(part.thought) &&
      !prev.thoughtSignature
    ) {
      prev.text = `${String(prev.text ?? "")}${String(part.text ?? "")}`;
      if (typeof part.thoughtSignature === "string" && part.thoughtSignature.length > 0) {
        prev.thoughtSignature = part.thoughtSignature;
      }
    } else {
      acc.push(part);
    }
  }
}

function sanitizeOpenAiOutputItemsForStatelessReplay(
  items: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const raw of items) {
    const itemType = typeof raw.type === "string" ? raw.type : "";
    if (itemType === "reasoning") {
      // With `store: false`, only replay reasoning items that carry `encrypted_content`;
      // replaying a bare `rs_...` ID without encrypted payload causes HTTP 404/400.
      if (typeof raw.encrypted_content === "string" && raw.encrypted_content.length > 0) {
        out.push({ ...raw });
      }
      continue;
    }
    if (itemType === "image_generation_call") {
      // Avoid echoing megabytes of base64 image output back into the next prompt input
      continue;
    }
    out.push({ ...raw });
  }
  return out;
}

function mergeOpenRouterReasoningDetails(
  acc: Array<Record<string, unknown>>,
  incoming: Array<Record<string, unknown>>,
): void {
  for (const raw of incoming) {
    const type = typeof raw.type === "string" ? raw.type : "";
    const id = typeof raw.id === "string" && raw.id ? raw.id : undefined;
    const index = typeof raw.index === "number" ? raw.index : undefined;
    const existing = acc.find(
      (item) =>
        item.type === type &&
        ((id !== undefined && item.id === id) ||
          (id === undefined && index !== undefined && item.index === index)),
    );
    if (!existing) {
      acc.push({ ...raw });
      continue;
    }
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v !== "string") {
        if (v !== undefined) existing[k] = v;
        continue;
      }
      if (k === "text" || k === "summary" || k === "signature") {
        existing[k] = `${typeof existing[k] === "string" ? existing[k] : ""}${v}`;
      } else if (k === "data") {
        if (existing[k] !== v) {
          existing[k] = `${typeof existing[k] === "string" ? existing[k] : ""}${v}`;
        }
      } else {
        existing[k] = v;
      }
    }
  }
}

export async function streamChatCompletion(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  reasoningEffort?: ReasoningEffort;
  includeReasoningSummary?: boolean;
  includeEncryptedReasoning?: boolean;
  includeCodeInterpreterOutputs?: boolean;
  tools?: ToolDefinition[];
  enableNativeTools?: boolean;
  disabledNativeTools?: ReadonlySet<NativeServerToolKind>;
  disableToolCalls?: boolean;
  enablePromptCaching?: boolean;
  promptCacheKey?: string;
  geminiCachedContent?: string;
  openAiContainerFileIds?: string[];
  sampling?: SamplingParameters;
  disabledSamplingFields?: ReadonlySet<SamplingFieldName>;
  maxOutputTokens?: number;
  /** Optional ceiling (ms) waiting for initial HTTP response headers before throwing a retryable timeout error. */
  firstByteTimeoutMs?: number;
  /** Optional ceiling (ms) with zero bytes received on the SSE stream before throwing a retryable timeout error. */
  streamIdleTimeoutMs?: number;
  /** Optional automatic retry count on transient mid-stream drops before visible prose/media is streamed to live callbacks (default `0`). */
  maxTransientRetries?: number;
  /** Base backoff delay (ms) before automatic transient retries when `maxTransientRetries > 0` (default `1200`). */
  retryBaseDelayMs?: number;
  /** Optional hook invoked before an internal transient retry so callers can clear uncommitted attempt reasoning. */
  onAttemptReset?: () => void;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
  callbacks?: StreamCallbacks;
}): Promise<StreamResult> {
  const maxRetries =
    typeof options.maxTransientRetries === "number" && Number.isFinite(options.maxTransientRetries)
      ? Math.max(0, Math.min(4, Math.floor(options.maxTransientRetries)))
      : 0;
  if (maxRetries === 0) {
    try {
      return await streamChatCompletionOnce(options);
    } catch (err) {
      if (
        !options.disabledSamplingFields &&
        err instanceof ProviderRequestError &&
        (err.code === "unsupported_sampling" || err.code === "bad_request")
      ) {
        const rejected = extractRejectedSamplingFields(err.message);
        if (rejected.length > 0) {
          return streamChatCompletionOnce({
            ...options,
            disabledSamplingFields: new Set(rejected),
          });
        }
      }
      throw err;
    }
  }

  const baseDelayMs =
    typeof options.retryBaseDelayMs === "number" && Number.isFinite(options.retryBaseDelayMs)
      ? Math.max(0, options.retryBaseDelayMs)
      : 1200;
  const { callbacks, onAttemptReset, signal } = options;
  const localDisabledSampling = new Set<SamplingFieldName>(options.disabledSamplingFields ?? []);
  let samplingStripRetries = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let emittedVisibleToSubscriber = false;
    let emittedReasoning = false;
    const attemptStartedAt = Date.now();
    const wrappedCallbacks: StreamCallbacks | undefined = callbacks
      ? {
          ...callbacks,
          onReasoningDelta: callbacks.onReasoningDelta
            ? (delta) => {
                if (delta) emittedReasoning = true;
                callbacks.onReasoningDelta?.(delta);
              }
            : undefined,
          onTextDelta: callbacks.onTextDelta
            ? (delta) => {
                if (delta) emittedVisibleToSubscriber = true;
                callbacks.onTextDelta?.(delta);
              }
            : undefined,
          onImageOutput: callbacks.onImageOutput
            ? (img) => {
                emittedVisibleToSubscriber = true;
                callbacks.onImageOutput?.(img);
              }
            : undefined,
          onAudioOutput: callbacks.onAudioOutput
            ? (audio) => {
                emittedVisibleToSubscriber = true;
                callbacks.onAudioOutput?.(audio);
              }
            : undefined,
          onFileOutput: callbacks.onFileOutput
            ? (file) => {
                emittedVisibleToSubscriber = true;
                callbacks.onFileOutput?.(file);
              }
            : undefined,
        }
      : undefined;

    try {
      return await streamChatCompletionOnce({
        ...options,
        disabledSamplingFields:
          localDisabledSampling.size > 0 ? localDisabledSampling : options.disabledSamplingFields,
        callbacks: wrappedCallbacks,
      });
    } catch (err) {
      if (
        !signal?.aborted &&
        !emittedVisibleToSubscriber &&
        samplingStripRetries < 2 &&
        err instanceof ProviderRequestError &&
        (err.code === "unsupported_sampling" || err.code === "bad_request")
      ) {
        const rejected = extractRejectedSamplingFields(err.message).filter(
          (f) => !localDisabledSampling.has(f),
        );
        if (rejected.length > 0) {
          for (const f of rejected) localDisabledSampling.add(f);
          samplingStripRetries += 1;
          attempt -= 1;
          callbacks?.onDiagnostic?.({
            kind: "retry",
            elapsedMs: Date.now() - attemptStartedAt,
            reason: `sampling_param_rejected:${rejected.join(",")}`,
          });
          continue;
        }
      }
      if (
        attempt < maxRetries &&
        !signal?.aborted &&
        !emittedVisibleToSubscriber &&
        isTransientRetryableProviderError(err)
      ) {
        const retryNumber = attempt + 1;
        callbacks?.onDiagnostic?.({
          kind: "retry",
          attempt: retryNumber,
          elapsedMs: Date.now() - attemptStartedAt,
          reason: `direct_transient_stream_drop_${retryNumber}`,
        });
        if (emittedReasoning) {
          onAttemptReset?.();
        }
        callbacks?.onStreamPhase?.("connecting_model");
        await sleepAbortable(computeTransientBackoffMs(baseDelayMs, retryNumber), signal);
        if (signal?.aborted) {
          return { text: "", reasoning: "", images: [], toolCalls: [], aborted: true };
        }
        continue;
      }
      throw err;
    }
  }

  return streamChatCompletionOnce(options);
}

async function streamChatCompletionOnce(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  reasoningEffort?: ReasoningEffort;
  includeReasoningSummary?: boolean;
  includeEncryptedReasoning?: boolean;
  includeCodeInterpreterOutputs?: boolean;
  tools?: ToolDefinition[];
  enableNativeTools?: boolean;
  disabledNativeTools?: ReadonlySet<NativeServerToolKind>;
  disableToolCalls?: boolean;
  enablePromptCaching?: boolean;
  promptCacheKey?: string;
  geminiCachedContent?: string;
  openAiContainerFileIds?: string[];
  sampling?: SamplingParameters;
  disabledSamplingFields?: ReadonlySet<SamplingFieldName>;
  maxOutputTokens?: number;
  firstByteTimeoutMs?: number;
  streamIdleTimeoutMs?: number;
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
    includeEncryptedReasoning = true,
    includeCodeInterpreterOutputs = true,
    tools,
    enableNativeTools = false,
    disabledNativeTools,
    disableToolCalls = false,
    enablePromptCaching,
    promptCacheKey,
    geminiCachedContent,
    openAiContainerFileIds,
    sampling,
    disabledSamplingFields,
    maxOutputTokens,
    firstByteTimeoutMs,
    streamIdleTimeoutMs,
    signal,
    callbacks,
    runtime,
    fetchImpl = runtime?.fetch ?? fetch,
  } = options;

  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const built = buildProviderRequest({
    profile,
    apiKey,
    messages,
    stream: true,
    reasoningEffort,
    includeReasoningSummary,
    includeEncryptedReasoning,
    includeCodeInterpreterOutputs,
    tools,
    enableNativeTools,
    disabledNativeTools,
    disableToolCalls,
    enablePromptCaching,
    promptCacheKey,
    geminiCachedContent,
    openAiContainerFileIds,
    sampling,
    disabledSamplingFields,
    maxOutputTokens,
  });

  let text = "";
  let reasoning = "";
  let reasoningSignature = "";
  const thinkingBlocksMap = new Map<number, { thinking: string; signature: string }>();
  const rawAnthropicBlocks = new Map<number, Record<string, unknown>>();
  const rawAnthropicInputJson = new Map<number, string>();
  const rawOpenAiOutputItemsMap = new Map<number, Record<string, unknown>>();
  let openAiCompletedOutput: Array<Record<string, unknown>> | null = null;
  const rawGeminiParts: Array<Record<string, unknown>> = [];
  let openAiReasoningContent: string | undefined;
  let openAiReasoningFieldText: string | undefined;
  const openAiReasoningDetails: Array<Record<string, unknown>> = [];
  const activeReasoningBlockIndices = new Set<number>();
  let lastReasoningBlockIdx: number | null = null;
  let accumulatedReasoningMs = 0;
  let activeReasoningSegmentStartAt: number | null = null;
  let hadReasoning = false;

  const startReasoningSegment = () => {
    hadReasoning = true;
    if (activeReasoningSegmentStartAt === null) {
      activeReasoningSegmentStartAt = Date.now();
      callbacks?.onReasoningStart?.();
    }
  };

  const closeReasoningSegment = () => {
    if (activeReasoningSegmentStartAt !== null) {
      accumulatedReasoningMs += Math.max(0, Date.now() - activeReasoningSegmentStartAt);
      activeReasoningSegmentStartAt = null;
      callbacks?.onReasoningEnd?.();
    }
  };

  const computeTotalReasoningMs = (): number | undefined => {
    closeReasoningSegment();
    return hadReasoning ? Math.max(100, accumulatedReasoningMs) : undefined;
  };
  const images: GeneratedImageOutput[] = [];
  const audios: GeneratedAudioOutput[] = [];
  const files: GeneratedFileOutput[] = [];
  const pendingGeneratedFiles: ProviderGeneratedFileRef[] = [];
  const openAiCodeInterpreterContainerIds = new Set<string>();
  const webSources: ProviderWebSource[] = [];
  const webGroundingSpans: ProviderWebGroundingSpan[] = [];
  const completedToolCalls: ToolCall[] = [];
  const pendingToolCalls = new Map<number, { id: string; name: string; argumentsJson: string }>();
  const toolCallRawIndexToSlot = new Map<number, number>();
  const serverToolIndices = new Set<number>();

  let inputTokens = 0;
  let initialInputTokens: number | undefined;
  let outputTokens = 0;
  let reasoningTokens: number | undefined;
  let cacheReadTokens: number | undefined;
  let cacheWriteTokens: number | undefined;
  let hasUsage = false;
  let stopReason: string | undefined;
  let receivedTerminalDone = false;
  const openAnthropicBlockIndices = new Set<number>();
  const seenServerToolIds = new Set<string>();

  // Preserve NFR-3 invariant: never wrap `fetchImpl` in an artificial timeout AbortSignal by default
  // (deep `max`-effort reasoning and large PDFs can legitimately run long); honor opt-in `firstByteTimeoutMs`
  // when explicitly provided, and guard stalled open SSE streams with a generous byte-level idle timeout.
  const effectiveFirstByteTimeoutMs =
    typeof firstByteTimeoutMs === "number" && Number.isFinite(firstByteTimeoutMs) && firstByteTimeoutMs > 0
      ? firstByteTimeoutMs
      : 0;
  const isDeepReasoningEffort =
    reasoningEffort === "high" || reasoningEffort === "xhigh" || reasoningEffort === "max";
  const effectiveIdleTimeoutMs =
    typeof streamIdleTimeoutMs === "number"
      ? streamIdleTimeoutMs
      : isLocalEndpointUrl(built.url)
        ? 0
        : isDeepReasoningEffort
          ? 300_000
          : 180_000;

  const serializedBody = JSON.stringify(built.body);
  const requestStartedAt = Date.now();
  let sawFirstChunk = false;
  let notifiedPreparingTools = false;
  let inStreamRead = false;

  const AbortCtor =
    runtime?.AbortController ?? (typeof AbortController === "function" ? AbortController : undefined);
  let headerTimer: ReturnType<typeof setTimeout> | null = null;
  let fetchAbortCtrl: AbortController | null = null;
  let timedOutWaitingHeaders = false;
  let onParentAbort: (() => void) | null = null;

  try {
    let response: Response;
    callbacks?.onStreamPhase?.("connecting_model");
    try {
      let fetchSignal: AbortSignal | undefined = signal;
      if (effectiveFirstByteTimeoutMs > 0 && AbortCtor) {
        fetchAbortCtrl = new AbortCtor();
        fetchSignal = fetchAbortCtrl.signal;
        if (signal) {
          if (signal.aborted) {
            fetchAbortCtrl.abort();
          } else {
            onParentAbort = () => {
              try {
                fetchAbortCtrl?.abort();
              } catch {
                // Ignore cross-compartment abort errors
              }
            };
            signal.addEventListener("abort", onParentAbort, { once: true });
          }
        }
        headerTimer = setTimeout(() => {
          timedOutWaitingHeaders = true;
          try {
            fetchAbortCtrl?.abort();
          } catch {
            // Ignore abort errors
          }
        }, effectiveFirstByteTimeoutMs);
      }

      response = await fetchImpl(built.url, {
        method: "POST",
        headers: built.headers,
        body: serializedBody,
        signal: fetchSignal,
      });
    } catch (err) {
      if (signal?.aborted) {
        return { text, reasoning, images, toolCalls: [], aborted: true };
      }
      if (timedOutWaitingHeaders) {
        throw new ProviderRequestError(
          `Request timed out waiting for a response from ${built.url} after ${Math.max(1, Math.round(effectiveFirstByteTimeoutMs / 1000))}s. Click Retry or switch models.`,
          "network",
          undefined,
          "retry",
        );
      }
      throw classifyNetworkError(err, built.url);
    } finally {
      if (headerTimer !== null) {
        clearTimeout(headerTimer);
        headerTimer = null;
      }
    }

    callbacks?.onDiagnostic?.({
      kind: "headers",
      elapsedMs: Date.now() - requestStartedAt,
      payloadBytes: serializedBody.length,
      toolCount: tools?.length ?? 0,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      const retryAfter = response.headers?.get?.("retry-after");
      throw classifyHttpError(response.status, errBody, retryAfter);
    }

    if (!response.body) {
      throw new ProviderRequestError(
        "Provider returned an empty response stream.",
        "network",
        undefined,
        "retry",
      );
    }

    inStreamRead = true;
    try {
      for await (const evt of parseSseStream(response.body, {
        idleTimeoutMs: effectiveIdleTimeoutMs,
        signal,
      })) {
        if (signal?.aborted) {
          return {
            text,
            reasoning,
            reasoningDurationMs: computeTotalReasoningMs(),
            images,
            toolCalls: [],
            aborted: true,
          };
        }

        const chunk = parseProviderSseEvent(apiStyle, evt);
        if (!chunk) {
          continue;
        }
        if (!sawFirstChunk) {
          sawFirstChunk = true;
          callbacks?.onDiagnostic?.({
            kind: "first_chunk",
            elapsedMs: Date.now() - requestStartedAt,
            payloadBytes: serializedBody.length,
            toolCount: tools?.length ?? 0,
          });
        }
        if (chunk.streamError) {
          inStreamRead = false;
          throw classifyStreamEventError(chunk.streamError);
        }

        // Lossless Anthropic block recorder: preserves exact index order and every block type
        // (thinking, redacted_thinking, text + citations, server_tool_use, *_tool_result, tool_use)
        if (chunk.anthropicBlockStart) {
          openAnthropicBlockIndices.add(chunk.anthropicBlockStart.index);
          rawAnthropicBlocks.set(chunk.anthropicBlockStart.index, {
            ...chunk.anthropicBlockStart.block,
          });
        }
        if (typeof chunk.stoppedBlockIndex === "number") {
          openAnthropicBlockIndices.delete(chunk.stoppedBlockIndex);
        }
      if (chunk.anthropicBlockDelta) {
        const { index: bIdx, delta } = chunk.anthropicBlockDelta;
        const deltaType = typeof delta.type === "string" ? delta.type : "";
        let blk = rawAnthropicBlocks.get(bIdx);
        if (!blk) {
          if (deltaType === "thinking_delta" || deltaType === "signature_delta") {
            blk = { type: "thinking", thinking: "", signature: "" };
          } else if (deltaType === "text_delta" || deltaType === "citations_delta") {
            blk = { type: "text", text: "" };
          }
          if (blk) rawAnthropicBlocks.set(bIdx, blk);
        }
        if (blk) {
          if (deltaType === "thinking_delta" && typeof delta.thinking === "string") {
            blk.thinking = `${typeof blk.thinking === "string" ? blk.thinking : ""}${delta.thinking}`;
          } else if (deltaType === "signature_delta" && typeof delta.signature === "string") {
            blk.signature = `${typeof blk.signature === "string" ? blk.signature : ""}${delta.signature}`;
          } else if (deltaType === "text_delta" && typeof delta.text === "string") {
            blk.text = `${typeof blk.text === "string" ? blk.text : ""}${delta.text}`;
          } else if (deltaType === "citations_delta" && delta.citation) {
            const existingCitations = Array.isArray(blk.citations) ? blk.citations : [];
            blk.citations = [...existingCitations, delta.citation];
          } else if (deltaType === "input_json_delta" && typeof delta.partial_json === "string") {
            rawAnthropicInputJson.set(
              bIdx,
              `${rawAnthropicInputJson.get(bIdx) ?? ""}${delta.partial_json}`,
            );
          }
        }
      }

      // Lossless Google Gemini parts recorder (preserves all thoughtSignatures & code execution parts)
      if (chunk.geminiRawParts && chunk.geminiRawParts.length > 0) {
        mergeGeminiRawParts(rawGeminiParts, chunk.geminiRawParts);
      }

      // Lossless OpenAI Responses API output items recorder (preserves encrypted reasoning & tool order)
      if (chunk.openAiOutputItem) {
        rawOpenAiOutputItemsMap.set(chunk.openAiOutputItem.index, chunk.openAiOutputItem.item);
      }
      if (chunk.openAiCompletedOutput && chunk.openAiCompletedOutput.length > 0) {
        openAiCompletedOutput = chunk.openAiCompletedOutput;
      }

      // Lossless OpenAI-compatible Chat Completions reasoning fields (DeepSeek/Kimi/OpenRouter)
      if (chunk.openAiReasoningField === "reasoning_content" && chunk.reasoningDelta) {
        openAiReasoningContent = `${openAiReasoningContent ?? ""}${chunk.reasoningDelta}`;
      } else if (chunk.openAiReasoningField === "reasoning" && chunk.reasoningDelta) {
        openAiReasoningFieldText = `${openAiReasoningFieldText ?? ""}${chunk.reasoningDelta}`;
      }
      if (chunk.openAiReasoningDetailsDelta && chunk.openAiReasoningDetailsDelta.length > 0) {
        mergeOpenRouterReasoningDetails(openAiReasoningDetails, chunk.openAiReasoningDetailsDelta);
      }

      if (typeof chunk.serverToolBlockIndex === "number") {
        serverToolIndices.add(chunk.serverToolBlockIndex);
      }
      if (chunk.serverToolActivities) {
        for (const activity of chunk.serverToolActivities) {
          if (activity.id) {
            seenServerToolIds.add(activity.id);
          }
          if (activity.status === "running") {
            closeReasoningSegment();
          }
          callbacks?.onServerToolActivity?.(activity);
        }
      }
      if (chunk.webSources) {
        appendUniqueWebSources(webSources, chunk.webSources);
      }
      if (chunk.webGroundingSpans && chunk.webGroundingSpans.length > 0) {
        for (const span of chunk.webGroundingSpans) {
          if (span.endIndex === -1) {
            if (text.length > 0) {
              webGroundingSpans.push({ ...span, endIndex: text.length });
            }
          } else {
            webGroundingSpans.push(span);
          }
        }
      }
      if (chunk.reasoningStarted) {
        startReasoningSegment();
        if (typeof chunk.reasoningBlockIndex === "number") {
          activeReasoningBlockIndices.add(chunk.reasoningBlockIndex);
          if (
            lastReasoningBlockIdx !== null &&
            chunk.reasoningBlockIndex !== lastReasoningBlockIdx &&
            reasoning.length > 0 &&
            !reasoning.endsWith("\n")
          ) {
            reasoning += "\n\n";
            callbacks?.onReasoningDelta?.("\n\n");
          }
          lastReasoningBlockIdx = chunk.reasoningBlockIndex;
          if (!thinkingBlocksMap.has(chunk.reasoningBlockIndex)) {
            thinkingBlocksMap.set(chunk.reasoningBlockIndex, { thinking: "", signature: "" });
          }
        }
      }
      if (chunk.reasoningDelta) {
        startReasoningSegment();
        if (typeof chunk.reasoningBlockIndex === "number") {
          activeReasoningBlockIndices.add(chunk.reasoningBlockIndex);
          const entry = thinkingBlocksMap.get(chunk.reasoningBlockIndex) ?? {
            thinking: "",
            signature: "",
          };
          entry.thinking += chunk.reasoningDelta;
          thinkingBlocksMap.set(chunk.reasoningBlockIndex, entry);
        }
        reasoning += chunk.reasoningDelta;
        callbacks?.onReasoningDelta?.(chunk.reasoningDelta);
      }
      if (chunk.reasoningEnded) {
        closeReasoningSegment();
      }
      if (
        typeof chunk.stoppedBlockIndex === "number" &&
        activeReasoningBlockIndices.has(chunk.stoppedBlockIndex)
      ) {
        activeReasoningBlockIndices.delete(chunk.stoppedBlockIndex);
        closeReasoningSegment();
      }
      if (
        apiStyle === "claude" &&
        typeof chunk.stoppedBlockIndex === "number" &&
        serverToolIndices.has(chunk.stoppedBlockIndex)
      ) {
        const blk = rawAnthropicBlocks.get(chunk.stoppedBlockIndex);
        const rawJson = rawAnthropicInputJson.get(chunk.stoppedBlockIndex);
        if (blk && blk.type === "server_tool_use" && rawJson?.trim()) {
          const toolName = String(blk.name ?? "").toLowerCase();
          if (
            toolName.includes("code_execution") ||
            toolName.includes("bash") ||
            toolName.includes("text_editor")
          ) {
            const parsedInput = safeParseToolArguments(rawJson);
            const codeStr =
              typeof parsedInput.command === "string" && parsedInput.command.trim()
                ? parsedInput.command
                : typeof parsedInput.code === "string" && parsedInput.code.trim()
                  ? parsedInput.code
                  : typeof parsedInput.file_text === "string" && parsedInput.file_text.trim()
                    ? parsedInput.file_text
                    : undefined;
            if (codeStr) {
              const lang = toolName.includes("bash")
                ? "bash"
                : toolName.includes("text_editor")
                  ? "text"
                  : "python";
              callbacks?.onServerToolActivity?.({
                id: String(blk.id || `claude-srv-${chunk.stoppedBlockIndex}`),
                name: "Code Execution",
                status: "running",
                summary: codeStr.trim().slice(0, 140),
                codeExecution: {
                  language: lang,
                  code: codeStr.slice(0, 24_000),
                },
              });
            }
          }
        }
      }
      if (chunk.reasoningSignatureDelta) {
        if (typeof chunk.reasoningBlockIndex === "number") {
          const entry = thinkingBlocksMap.get(chunk.reasoningBlockIndex) ?? {
            thinking: "",
            signature: "",
          };
          entry.signature += chunk.reasoningSignatureDelta;
          thinkingBlocksMap.set(chunk.reasoningBlockIndex, entry);
        }
        reasoningSignature += chunk.reasoningSignatureDelta;
      }
      if (chunk.textDelta) {
        closeReasoningSegment();
        text += chunk.textDelta;
        callbacks?.onTextDelta?.(chunk.textDelta);
      }
      if (chunk.image) {
        images.push(chunk.image);
        callbacks?.onImageOutput?.(chunk.image);
      }
      if (chunk.extraImages && chunk.extraImages.length > 0) {
        for (const extraImg of chunk.extraImages) {
          images.push(extraImg);
          callbacks?.onImageOutput?.(extraImg);
        }
      }
      if (chunk.generatedFiles && chunk.generatedFiles.length > 0) {
        pendingGeneratedFiles.push(...chunk.generatedFiles);
      }
      if (chunk.openAiCodeInterpreterContainerId) {
        openAiCodeInterpreterContainerIds.add(chunk.openAiCodeInterpreterContainerId);
      }
      if (chunk.audio) {
        audios.push(chunk.audio);
        callbacks?.onAudioOutput?.(chunk.audio);
      }
      if (chunk.files && chunk.files.length > 0) {
        for (const f of chunk.files) {
          files.push(f);
          callbacks?.onFileOutput?.(f);
        }
      }
      if (chunk.completedToolCalls) {
        closeReasoningSegment();
        completedToolCalls.push(...chunk.completedToolCalls);
      }
      if (chunk.toolCallDeltas) {
        closeReasoningSegment();
        for (const delta of chunk.toolCallDeltas) {
          // Never treat server-side tool input_json_delta (e.g. Claude server_tool_use) as a client tool call
          if (serverToolIndices.has(delta.index)) {
            continue;
          }
          if (!notifiedPreparingTools) {
            notifiedPreparingTools = true;
            callbacks?.onStreamPhase?.("preparing_tools");
          }
          if (delta.argumentsFull !== undefined) {
            // Authoritative finalization (e.g., OpenAI Responses `output_item.done` / `function_call_arguments.done`)
            const existing = pendingToolCalls.get(delta.index) ?? {
              id: delta.id ?? `tool-${delta.index}`,
              name: "",
              argumentsJson: "",
            };
            if (delta.id) existing.id = delta.id;
            if (delta.name) existing.name = delta.name;
            existing.argumentsJson = delta.argumentsFull;
            pendingToolCalls.set(delta.index, existing);
            continue;
          }

          let slotIdx = toolCallRawIndexToSlot.get(delta.index) ?? delta.index;
          let existing = pendingToolCalls.get(slotIdx);
          // Some OpenAI-compatible servers (Ollama/vLLM/proxies) omit `tool_calls[i].index`,
          // causing multiple distinct parallel tool calls to arrive on index 0 with different IDs.
          if (
            existing &&
            delta.id &&
            !existing.id.startsWith("tool-") &&
            delta.id !== existing.id
          ) {
            let nextSlot = 0;
            for (const key of pendingToolCalls.keys()) {
              if (key >= nextSlot) nextSlot = key + 1;
            }
            slotIdx = nextSlot;
            toolCallRawIndexToSlot.set(delta.index, slotIdx);
            existing = undefined;
          }
          if (!existing) {
            existing = {
              id: delta.id ?? `tool-${slotIdx}`,
              name: "",
              argumentsJson: "",
            };
          } else if (delta.id) {
            existing.id = delta.id;
          }
          if (delta.name) {
            if (!existing.name) {
              existing.name = delta.name;
            } else if (delta.name === existing.name) {
              // Ignore repeated full tool names emitted on every chunk by Ollama/LiteLLM
            } else if (delta.name.startsWith(existing.name)) {
              existing.name = delta.name;
            } else {
              existing.name += delta.name;
            }
          }
          if (delta.argumentsDelta) existing.argumentsJson += delta.argumentsDelta;
          pendingToolCalls.set(slotIdx, existing);
        }
      }
      if (chunk.stopReason) {
        stopReason = chunk.stopReason;
      }
      if (chunk.usage) {
        hasUsage = true;
        if (typeof chunk.usage.inputTokens === "number") {
          if (initialInputTokens === undefined && chunk.usage.inputTokens > 0) {
            initialInputTokens = chunk.usage.inputTokens;
          }
          inputTokens = chunk.usage.inputTokens;
        }
        if (typeof chunk.usage.outputTokens === "number") {
          outputTokens = chunk.usage.outputTokens;
        }
        if (typeof chunk.usage.reasoningTokens === "number") {
          reasoningTokens = chunk.usage.reasoningTokens;
        }
        if (typeof chunk.usage.cacheReadTokens === "number") {
          cacheReadTokens = chunk.usage.cacheReadTokens;
        }
        if (typeof chunk.usage.cacheWriteTokens === "number") {
          cacheWriteTokens = chunk.usage.cacheWriteTokens;
        }
      }
      if (chunk.done) {
        receivedTerminalDone = true;
        break;
      }
    }
    } catch (streamErr) {
      // Gecko/Firefox HTTP/2 frequently throws `TypeError: Error in input stream` when an
      // upstream proxy/CDN sends RST_STREAM or closes the socket right after flushing the final
      // terminal stop event (`message_delta` with `stop_reason`, OpenAI `finish_reason`, or
      // Gemini `finishReason`) before `message_stop` / `[DONE]`. Accept as clean completion
      // whenever all content blocks closed and a terminal stop reason already arrived.
      const isCleanTerminalStopReason =
        typeof stopReason === "string" &&
        /^(?:end_turn|tool_use|pause_turn|max_tokens|stop_sequence|stop|tool_calls|length|function_call|STOP|MAX_TOKENS)$/i.test(
          stopReason,
        );
      const hasNonEmptyPendingTools = Array.from(pendingToolCalls.values()).some(
        (entry) => entry.name.trim().length > 0,
      );
      const hasAssembledPayload =
        text.length > 0 ||
        completedToolCalls.length > 0 ||
        hasNonEmptyPendingTools ||
        rawAnthropicBlocks.size > 0 ||
        rawOpenAiOutputItemsMap.size > 0 ||
        rawGeminiParts.length > 0 ||
        images.length > 0 ||
        audios.length > 0 ||
        files.length > 0;
      const canRecoverTrailingEof =
        !signal?.aborted &&
        isTransientStreamTransportError(streamErr) &&
        (receivedTerminalDone ||
          (isCleanTerminalStopReason &&
            (apiStyle !== "claude" || openAnthropicBlockIndices.size === 0) &&
            hasAssembledPayload));
      if (!canRecoverTrailingEof) {
        throw streamErr;
      }
      callbacks?.onDiagnostic?.({
        kind: "retry",
        elapsedMs: Date.now() - requestStartedAt,
        reason: `trailing_eof_recovered:${stopReason ?? "done"}`,
      });
    }
    inStreamRead = false;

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
        lookupModelContextWindow(profile.modelContextWindows, profile.model),
      );
      const singleTurnBaseInputTokens =
        apiStyle === "claude" && initialInputTokens && initialInputTokens > 0
          ? initialInputTokens
          : profile.category === "openai" && seenServerToolIds.size > 0 && inputTokens > 0
            ? Math.round(inputTokens / (seenServerToolIds.size + 1))
            : inputTokens;
      const singleTurnContextTokens =
        singleTurnBaseInputTokens > 0
          ? singleTurnBaseInputTokens + Math.max(0, estimateTokens(text))
          : undefined;
      usage = {
        inputTokens,
        outputTokens,
        reasoningTokens,
        ...(cacheReadTokens && cacheReadTokens > 0 ? { cacheReadTokens } : {}),
        ...(cacheWriteTokens && cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
        ...(singleTurnContextTokens ? { contextTokens: singleTurnContextTokens } : {}),
        estimatedCostUsd: estimateUsageCostUsd(caps, inputTokens, outputTokens, {
          apiStyle,
          category: profile.category,
          model: profile.model,
          cacheReadTokens,
          cacheWriteTokens,
        }),
      };
    }

    const reasoningDurationMs = computeTotalReasoningMs();

    const signedThinkingBlocks = Array.from(thinkingBlocksMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([, block]) => block)
      .filter((block) => block.signature.length > 0);

    const assembledAnthropicContent: Array<Record<string, unknown>> = [];
    if (apiStyle === "claude" && rawAnthropicBlocks.size > 0) {
      for (const [idx, rawBlock] of Array.from(rawAnthropicBlocks.entries()).sort(
        ([a], [b]) => a - b,
      )) {
        const block: Record<string, unknown> = { ...rawBlock };
        const rawJson = rawAnthropicInputJson.get(idx);
        if (typeof rawJson === "string" && rawJson.trim().length > 0) {
          block.input = safeParseToolArguments(rawJson);
        }
        if (block.type === "thinking") {
          const sig = typeof block.signature === "string" ? block.signature : "";
          if (!sig) continue;
          block.thinking = typeof block.thinking === "string" ? block.thinking : "";
          block.signature = sig;
          assembledAnthropicContent.push(block);
        } else if (block.type === "redacted_thinking") {
          if (typeof block.data === "string" && block.data.length > 0) {
            assembledAnthropicContent.push(block);
          }
        } else if (block.type === "text") {
          const txt = typeof block.text === "string" ? block.text : "";
          const hasCitations = Array.isArray(block.citations) && block.citations.length > 0;
          if (txt.length > 0 || hasCitations) {
            assembledAnthropicContent.push(block);
          }
        } else {
          assembledAnthropicContent.push(block);
        }
      }
    }

    const rawOpenAiOutputItems =
      profile.category === "openai"
        ? sanitizeOpenAiOutputItemsForStatelessReplay(
            openAiCompletedOutput ??
              Array.from(rawOpenAiOutputItemsMap.entries())
                .sort(([a], [b]) => a - b)
                .map(([, item]) => item),
          )
        : [];

    // Safety net: if an OpenAI Responses proxy buffered tool calls only in `response.completed`
    // without streaming `output_item.added`/`output_item.done`, recover them from `rawOpenAiOutputItems`.
    if (
      profile.category === "openai" &&
      assembledToolCalls.length === 0 &&
      rawOpenAiOutputItems.length > 0
    ) {
      let recoveredIdx = 0;
      for (const item of rawOpenAiOutputItems) {
        if (item.type !== "function_call") continue;
        const name = typeof item.name === "string" ? item.name.trim() : "";
        if (!name) continue;
        const callId =
          (typeof item.call_id === "string" && item.call_id) ||
          (typeof item.id === "string" && item.id) ||
          `oai-call-${recoveredIdx}`;
        const rawArgs =
          typeof item.arguments === "string"
            ? item.arguments
            : item.arguments && typeof item.arguments === "object"
              ? JSON.stringify(item.arguments)
              : "";
        assembledToolCalls.push({
          id: callId,
          name,
          argumentsJson: rawArgs,
          parsedArguments: safeParseToolArguments(rawArgs),
        });
        recoveredIdx += 1;
      }
    }

    const hasOpenAiChatReasoning =
      openAiReasoningContent !== undefined ||
      openAiReasoningFieldText !== undefined ||
      openAiReasoningDetails.length > 0;

    // Collect any container-generated image files from Anthropic Code Execution or
    // OpenAI Responses Code Interpreter (including safety-net scan over completed output items)
    // and download them as inline `GeneratedImageOutput` artifacts so plots render directly in chat.
    if (apiStyle === "claude" && assembledAnthropicContent.length > 0) {
      for (const blk of assembledAnthropicContent) {
        const bType = typeof blk.type === "string" ? blk.type : "";
        if (bType.endsWith("_tool_result") || bType === "server_tool_result") {
          pendingGeneratedFiles.push(...extractClaudeCodeExecutionFiles(blk.content));
        }
      }
    } else if (profile.category === "openai") {
      const scanItems =
        openAiCompletedOutput ??
        Array.from(rawOpenAiOutputItemsMap.entries())
          .sort(([a], [b]) => a - b)
          .map(([, item]) => item);
      if (scanItems.length > 0) {
        const extracted = extractOpenAiContainerFiles(scanItems);
        if (extracted.files.length > 0) {
          pendingGeneratedFiles.push(...extracted.files);
        }
        for (const cid of extracted.containerIds) {
          openAiCodeInterpreterContainerIds.add(cid);
        }
      }
    }

    const containersToProbe =
      profile.category === "openai"
        ? Array.from(openAiCodeInterpreterContainerIds)
        : [];
    if (
      !signal?.aborted &&
      (pendingGeneratedFiles.length > 0 || containersToProbe.length > 0)
    ) {
      const downloaded = await downloadProviderGeneratedArtifacts({
        profile,
        apiKey,
        files: pendingGeneratedFiles,
        openAiContainerIdsToProbe: containersToProbe,
        fetchImpl,
        signal,
        abortControllerCtor: AbortCtor,
      });
      for (const img of downloaded.images) {
        images.push(img);
        callbacks?.onImageOutput?.(img);
      }
      for (const file of downloaded.files) {
        files.push(file);
        callbacks?.onFileOutput?.(file);
      }
    }

    callbacks?.onDiagnostic?.({
      kind: "step_complete",
      elapsedMs: Date.now() - requestStartedAt,
      payloadBytes: serializedBody.length,
      toolCount: tools?.length ?? 0,
      toolCallsCount: assembledToolCalls.length,
    });

    return {
      text,
      reasoning,
      reasoningDurationMs,
      reasoningSignature: reasoningSignature || undefined,
      thinkingBlocks: signedThinkingBlocks.length > 0 ? signedThinkingBlocks : undefined,
      rawAnthropicContent:
        assembledAnthropicContent.length > 0 ? assembledAnthropicContent : undefined,
      rawOpenAiOutputItems: rawOpenAiOutputItems.length > 0 ? rawOpenAiOutputItems : undefined,
      rawGeminiParts:
        apiStyle === "google" && rawGeminiParts.length > 0 ? rawGeminiParts : undefined,
      openAiChatReasoning: hasOpenAiChatReasoning
        ? {
            ...(openAiReasoningContent !== undefined
              ? { reasoningContent: openAiReasoningContent }
              : {}),
            ...(openAiReasoningFieldText !== undefined
              ? { reasoning: openAiReasoningFieldText }
              : {}),
            ...(openAiReasoningDetails.length > 0
              ? { reasoningDetails: openAiReasoningDetails }
              : {}),
          }
        : undefined,
      images,
      audios: audios.length > 0 ? audios : undefined,
      files: files.length > 0 ? files : undefined,
      toolCalls: assembledToolCalls,
      webSources: webSources.length > 0 ? webSources : undefined,
      webGroundingSpans: webGroundingSpans.length > 0 ? webGroundingSpans : undefined,
      ...(stopReason ? { stopReason } : {}),
      usage,
      aborted: false,
    };
  } catch (err) {
    if (signal?.aborted) {
      return {
        text,
        reasoning,
        reasoningDurationMs: computeTotalReasoningMs(),
        images,
        toolCalls: [],
        aborted: true,
      };
    }
    if (err instanceof SseIdleTimeoutError) {
      throw new ProviderRequestError(err.message, "network", undefined, "retry");
    }
    if (err instanceof ProviderRequestError) {
      throw err;
    }
    if (inStreamRead || isTransientStreamTransportError(err)) {
      throw classifyStreamReadError(err, built.url);
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new ProviderRequestError(message, "unknown", undefined, "retry");
  } finally {
    if (headerTimer !== null) {
      clearTimeout(headerTimer);
    }
    if (onParentAbort && signal) {
      signal.removeEventListener("abort", onParentAbort);
    }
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
  /** Optional per-turn sampling override (`temperature`, `topP`, `maxOutputTokens`, FR-50.1) */
  sampling?: SamplingParameters;
  tools?: ToolDefinition[];
  /** Optional dynamic provider for tools activated mid-turn (e.g., via `load_mcp_tools`). */
  getExtraTools?: () => ToolDefinition[];
  executeTool?: ToolExecutor;
  enableNativeTools?: boolean;
  initialDisabledNativeTools?: NativeServerToolKind[];
  enablePromptCaching?: boolean;
  promptCacheKey?: string;
  geminiCachedContent?: string;
  openAiContainerFileIds?: string[];
  onGeminiCacheInvalidated?: () => void;
  onSandboxFileMountRejected?: (reason: string, isNotFound: boolean) => void;
  maxSteps?: number;
  /** Base backoff delay (ms) before automatically retrying a transient mid-stream transport drop. */
  retryBaseDelayMs?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
  callbacks?: StreamCallbacks & {
    onToolStart?: (call: ToolCall) => void;
    onToolDone?: (call: ToolCall, result: ToolResult) => void;
    onToolFallback?: (reason: string) => void;
    /** Invoked before auto-retrying a dropped attempt so UI/host can reset truncated attempt reasoning and uncommitted server-tool activities cleanly. */
    onAttemptReset?: (
      committedReasoning: string,
      reset?: { removeToolActivityIds?: string[] },
    ) => void;
  };
}): Promise<StreamResult> {
  const {
    profile,
    apiKey,
    messages,
    reasoningEffort,
    sampling,
    tools = [],
    getExtraTools,
    executeTool,
    enableNativeTools = true,
    initialDisabledNativeTools,
    enablePromptCaching = true,
    promptCacheKey,
    geminiCachedContent,
    openAiContainerFileIds,
    onGeminiCacheInvalidated,
    onSandboxFileMountRejected,
    maxSteps: rawMaxSteps = 6,
    retryBaseDelayMs = 1200,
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
    lookupModelContextWindow(profile.modelContextWindows, profile.model),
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
  const totalAudios: GeneratedAudioOutput[] = [];
  const totalFiles: GeneratedFileOutput[] = [];
  const totalWebSources: ProviderWebSource[] = [];
  const totalWebGroundingSpans: ProviderWebGroundingSpan[] = [];
  let totalInput = 0;
  let totalOutput = 0;
  let totalReasoningTokens = 0;
  let totalCacheReadTokens = 0;
  let totalCacheWriteTokens = 0;
  let firstStepBaseInputTokens: number | undefined;
  let hasUsage = false;
  let toolsEnabled = caps.supportsTools && tools.length > 0 && Boolean(executeTool);
  let externalMcpToolsDisabled = false;
  let nativeToolsEnabled = enableNativeTools;
  const getActiveTools = (): ToolDefinition[] | undefined => {
    if (!toolsEnabled) return undefined;
    const extra = getExtraTools?.() ?? [];
    const merged: ToolDefinition[] = [];
    const seenNames = new Set<string>();
    for (const tool of [...tools, ...extra]) {
      if (externalMcpToolsDisabled && tool.name.startsWith("mcp_")) continue;
      if (seenNames.has(tool.name)) continue;
      seenNames.add(tool.name);
      merged.push(tool);
    }
    return merged.length > 0 ? merged : undefined;
  };
  const disabledNativeTools = new Set<NativeServerToolKind>(initialDisabledNativeTools ?? []);
  let promptCachingEnabled = enablePromptCaching;
  let activePromptCacheKey = promptCacheKey;
  let activeGeminiCachedContent = enablePromptCaching ? geminiCachedContent : undefined;
  let activeOpenAiContainerFileIds =
    openAiContainerFileIds && openAiContainerFileIds.length > 0
      ? [...openAiContainerFileIds]
      : undefined;
  let includeReasoningSummary = true;
  let includeEncryptedReasoning = true;
  let includeCodeInterpreterOutputs = true;
  let effectiveReasoningEffort: ReasoningEffort | undefined = reasoningEffort;
  const disabledSamplingFields = new Set<SamplingFieldName>();

  const buildFinalUsage = (): TokenUsage | undefined => {
    if (!hasUsage) return undefined;
    const finalContextTokens =
      firstStepBaseInputTokens && firstStepBaseInputTokens > 0
        ? firstStepBaseInputTokens + Math.max(0, estimateTokens(totalText))
        : undefined;
    return {
      inputTokens: totalInput,
      outputTokens: totalOutput,
      reasoningTokens: totalReasoningTokens > 0 ? totalReasoningTokens : undefined,
      ...(totalCacheReadTokens > 0 ? { cacheReadTokens: totalCacheReadTokens } : {}),
      ...(totalCacheWriteTokens > 0 ? { cacheWriteTokens: totalCacheWriteTokens } : {}),
      ...(finalContextTokens ? { contextTokens: finalContextTokens } : {}),
      estimatedCostUsd: estimateUsageCostUsd(caps, totalInput, totalOutput, {
        apiStyle,
        category: profile.category,
        model: profile.model,
        cacheReadTokens: totalCacheReadTokens,
        cacheWriteTokens: totalCacheWriteTokens,
      }),
    };
  };

  let effectiveMaxSteps = maxSteps;
  let interactiveStepCreditsUsed = 0;
  const MAX_INTERACTIVE_STEP_CREDITS = 8;
  const MAX_TRANSIENT_STREAM_RETRIES = 3;
  const committedServerToolIds = new Set<string>();
  let executedClientToolCount = 0;

  const hasVisibleOutput = (): boolean =>
    totalText.trim().length > 0 ||
    totalImages.length > 0 ||
    totalAudios.length > 0 ||
    totalFiles.length > 0;

  const mergeStreamMetadata = (sub: StreamResult): void => {
    if (sub.reasoning) {
      totalReasoning +=
        totalReasoning && !totalReasoning.endsWith("\n") && !sub.reasoning.startsWith("\n")
          ? `\n\n${sub.reasoning}`
          : sub.reasoning;
    }
    if (sub.reasoningDurationMs) {
      totalReasoningDurationMs += sub.reasoningDurationMs;
    }
    totalImages.push(...sub.images);
    if (sub.audios) {
      totalAudios.push(...sub.audios);
    }
    if (sub.files) {
      totalFiles.push(...sub.files);
    }
    if (sub.webSources) {
      appendUniqueWebSources(totalWebSources, sub.webSources);
    }
    if (sub.webGroundingSpans && sub.webGroundingSpans.length > 0) {
      const baseOffset = Math.max(0, totalText.length - sub.text.length);
      for (const span of sub.webGroundingSpans) {
        totalWebGroundingSpans.push(
          !span.segmentText && typeof span.endIndex === "number" && baseOffset > 0
            ? { ...span, endIndex: span.endIndex + baseOffset }
            : span,
        );
      }
    }
    if (sub.usage) {
      hasUsage = true;
      totalInput += sub.usage.inputTokens;
      totalOutput += sub.usage.outputTokens;
      totalReasoningTokens += sub.usage.reasoningTokens ?? 0;
      totalCacheReadTokens += sub.usage.cacheReadTokens ?? 0;
      totalCacheWriteTokens += sub.usage.cacheWriteTokens ?? 0;
    }
  };

  const flattenConversationForPlainTextSynthesis = (
    sourceMessages: LlmChatMessage[],
    nudgeText: string,
  ): LlmChatMessage[] => {
    const flattened: LlmChatMessage[] = [];
    const gatheredToolLines: string[] = [];
    let toolCharsRemaining = 60_000;

    for (const msg of sourceMessages) {
      if (msg.role === "system") {
        flattened.push(msg);
        continue;
      }

      const keptParts: LlmChatMessage["parts"] = [];
      for (const part of msg.parts) {
        if (
          part.type === "text" ||
          part.type === "image" ||
          part.type === "pdf_document" ||
          part.type === "compaction"
        ) {
          keptParts.push(part);
        } else if (part.type === "tool_result") {
          if (toolCharsRemaining > 200) {
            const rawContent = part.toolResult.content.trim();
            const snippet =
              rawContent.length > Math.min(8_000, toolCharsRemaining)
                ? `${rawContent.slice(0, Math.min(8_000, toolCharsRemaining))}…[truncated]`
                : rawContent;
            const entry = `### Tool Result: ${part.toolResult.name}${part.toolResult.isError ? " (error)" : ""}\n${snippet}`;
            gatheredToolLines.push(entry);
            toolCharsRemaining -= entry.length;
          }
          if (part.toolResult.images && part.toolResult.images.length > 0) {
            for (const img of part.toolResult.images) {
              keptParts.push({
                type: "image",
                mimeType: img.mimeType,
                dataBase64: img.dataBase64,
              });
            }
          }
        } else if (part.type === "raw_gemini_part") {
          const textVal =
            typeof part.part.text === "string" && !part.part.thought ? part.part.text.trim() : "";
          if (textVal) {
            keptParts.push({ type: "text", text: textVal });
          }
        } else if (part.type === "raw_anthropic_block") {
          if (
            part.block.type === "text" &&
            typeof part.block.text === "string" &&
            part.block.text.trim()
          ) {
            keptParts.push({ type: "text", text: part.block.text });
          }
        } else if (part.type === "raw_openai_output_item") {
          if (part.item.type === "message" && Array.isArray(part.item.content)) {
            const chunks: string[] = [];
            for (const c of part.item.content) {
              if (
                c &&
                typeof c === "object" &&
                typeof (c as { text?: unknown }).text === "string"
              ) {
                chunks.push(String((c as { text: string }).text));
              }
            }
            const joined = chunks.join("\n").trim();
            if (joined) {
              keptParts.push({ type: "text", text: joined });
            }
          }
        }
      }

      if (keptParts.length > 0) {
        flattened.push({ role: msg.role, parts: keptParts });
      }
    }

    const synthesisUserParts: LlmChatMessage["parts"] = [];
    if (gatheredToolLines.length > 0) {
      synthesisUserParts.push({
        type: "text",
        text: `[Gathered Tool Results]\n${gatheredToolLines.join("\n\n")}\n\n${nudgeText}`,
      });
    } else {
      synthesisUserParts.push({ type: "text", text: nudgeText });
    }
    flattened.push({ role: "user", parts: synthesisUserParts });
    return flattened;
  };

  const resolveRecoveryReasoningEffort = (
    tier: 1 | 2,
    stopReason?: string,
  ): ReasoningEffort | undefined => {
    const supported = caps.reasoningEfforts ?? [];
    if (tier === 2) {
      if (supported.includes("off")) return "off";
      if (supported.includes("minimal")) return "minimal";
      if (supported.includes("low")) return "low";
      return undefined;
    }
    const hitTokenLimit = /^(?:max_tokens|length)$/i.test(stopReason ?? "");
    const isHeavy =
      effectiveReasoningEffort === "high" ||
      effectiveReasoningEffort === "xhigh" ||
      effectiveReasoningEffort === "max";
    if (hitTokenLimit || isHeavy) {
      if (supported.includes("low")) return "low";
      if (supported.includes("minimal")) return "minimal";
      if (supported.includes("medium") && effectiveReasoningEffort !== "medium") {
        return "medium";
      }
      if (supported.includes("off")) return "off";
    }
    return effectiveReasoningEffort;
  };

  const runSynthesisPassWithRetry = async (opts: {
    stepIndex: number;
    initialWithToolsChoiceNone: boolean;
    allowNoToolsFallback: boolean;
    messagesOverride?: LlmChatMessage[];
    reasoningEffortOverride?: ReasoningEffort;
    hasReasoningEffortOverride?: boolean;
    enableNativeToolsOverride?: boolean;
  }): Promise<StreamResult> => {
    let withChoiceNone = opts.initialWithToolsChoiceNone;
    let triedWithoutTools = false;
    let synthTransientRetries = 0;
    let synthReasoningEffort = opts.hasReasoningEffortOverride
      ? opts.reasoningEffortOverride
      : effectiveReasoningEffort;
    const synthMessages = opts.messagesOverride ?? conversation;

    for (let attempt = 0; attempt <= MAX_TRANSIENT_STREAM_RETRIES + 2; attempt += 1) {
      let synthSeparator = false;
      let synthReasoningSeparator = false;
      const synthFlags = {
        visible: false,
        reasoning: false,
        serverToolIds: new Set<string>(),
      };
      const attemptStartAt = Date.now();
      try {
        const res = await streamChatCompletion({
          profile,
          apiKey,
          messages: synthMessages,
          reasoningEffort: synthReasoningEffort,
          includeReasoningSummary,
          includeEncryptedReasoning,
          includeCodeInterpreterOutputs,
          tools: withChoiceNone ? getActiveTools() : undefined,
          enableNativeTools:
            opts.enableNativeToolsOverride !== undefined
              ? opts.enableNativeToolsOverride
              : withChoiceNone
                ? nativeToolsEnabled
                : false,
          disabledNativeTools: withChoiceNone ? disabledNativeTools : undefined,
          disableToolCalls: withChoiceNone,
          enablePromptCaching: promptCachingEnabled,
          promptCacheKey: activePromptCacheKey,
          geminiCachedContent: activeGeminiCachedContent,
          openAiContainerFileIds: activeOpenAiContainerFileIds,
          sampling,
          disabledSamplingFields,
          signal,
          fetchImpl,
          runtime,
          callbacks: {
            onReasoningStart: callbacks?.onReasoningStart,
            onReasoningEnd: callbacks?.onReasoningEnd,
            onStreamPhase: callbacks?.onStreamPhase,
            onDiagnostic: callbacks?.onDiagnostic
              ? (evt) => callbacks.onDiagnostic?.({ ...evt, step: opts.stepIndex })
              : undefined,
            onReasoningDelta: (delta) => {
              if (!delta) return;
              synthFlags.reasoning = true;
              if (
                !synthReasoningSeparator &&
                totalReasoning.length > 0 &&
                !totalReasoning.endsWith("\n") &&
                !delta.startsWith("\n")
              ) {
                callbacks?.onReasoningDelta?.("\n\n");
              }
              synthReasoningSeparator = true;
              callbacks?.onReasoningDelta?.(delta);
            },
            onImageOutput: (img) => {
              synthFlags.visible = true;
              callbacks?.onImageOutput?.(img);
            },
            onAudioOutput: (audio) => {
              synthFlags.visible = true;
              callbacks?.onAudioOutput?.(audio);
            },
            onFileOutput: (file) => {
              synthFlags.visible = true;
              callbacks?.onFileOutput?.(file);
            },
            onServerToolActivity: (act) => {
              if (act.id && !committedServerToolIds.has(act.id)) {
                synthFlags.serverToolIds.add(act.id);
              }
              callbacks?.onServerToolActivity?.(act);
            },
            onTextDelta: (delta) => {
              if (!delta) return;
              synthFlags.visible = true;
              if (
                !synthSeparator &&
                totalText.length > 0 &&
                !totalText.endsWith("\n") &&
                !delta.startsWith("\n")
              ) {
                totalText += "\n\n";
                callbacks?.onTextDelta?.("\n\n");
              }
              synthSeparator = true;
              totalText += delta;
              callbacks?.onTextDelta?.(delta);
            },
          },
        });
        for (const id of synthFlags.serverToolIds) {
          committedServerToolIds.add(id);
        }
        return res;
      } catch (err) {
        if (
          synthReasoningEffort &&
          !synthFlags.visible &&
          err instanceof ProviderRequestError &&
          err.code === "unsupported_reasoning"
        ) {
          synthReasoningEffort = undefined;
          callbacks?.onDiagnostic?.({
            kind: "retry",
            step: opts.stepIndex,
            attempt: attempt + 1,
            elapsedMs: Date.now() - attemptStartAt,
            reason: "synthesis_unsupported_reasoning_disabled",
          });
          continue;
        }
        if (
          !synthFlags.visible &&
          err instanceof ProviderRequestError &&
          (err.code === "unsupported_sampling" || err.code === "bad_request")
        ) {
          const rejectedFields = extractRejectedSamplingFields(err.message);
          const newlyDisabled = rejectedFields.filter((f) => !disabledSamplingFields.has(f));
          if (newlyDisabled.length > 0) {
            for (const f of newlyDisabled) {
              disabledSamplingFields.add(f);
            }
            callbacks?.onDiagnostic?.({
              kind: "retry",
              step: opts.stepIndex,
              attempt: attempt + 1,
              elapsedMs: Date.now() - attemptStartAt,
              reason: `synthesis_sampling_param_rejected:${newlyDisabled.join(",")}`,
            });
            continue;
          }
        }
        const canRetryWithoutTools =
          opts.allowNoToolsFallback &&
          withChoiceNone &&
          !triedWithoutTools &&
          apiStyle !== "claude" &&
          !synthFlags.visible &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request";
        if (canRetryWithoutTools) {
          triedWithoutTools = true;
          withChoiceNone = false;
          callbacks?.onDiagnostic?.({
            kind: "retry",
            step: opts.stepIndex,
            attempt: attempt + 1,
            elapsedMs: Date.now() - attemptStartAt,
            reason: "synthesis_without_tools_fallback",
          });
          continue;
        }
        if (
          isTransientRetryableProviderError(err) &&
          !signal?.aborted &&
          !synthFlags.visible &&
          synthTransientRetries < MAX_TRANSIENT_STREAM_RETRIES
        ) {
          synthTransientRetries += 1;
          callbacks?.onDiagnostic?.({
            kind: "retry",
            step: opts.stepIndex,
            attempt: attempt + 1,
            elapsedMs: Date.now() - attemptStartAt,
            reason: `synthesis_transient_stream_drop_${synthTransientRetries}`,
          });
          const removeToolActivityIds = Array.from(synthFlags.serverToolIds);
          if (synthFlags.reasoning || removeToolActivityIds.length > 0) {
            callbacks?.onAttemptReset?.(
              totalReasoning,
              removeToolActivityIds.length > 0 ? { removeToolActivityIds } : undefined,
            );
          }
          callbacks?.onStreamPhase?.("connecting_model");
          await sleepAbortable(
            computeTransientBackoffMs(retryBaseDelayMs, synthTransientRetries),
            signal,
          );
          if (signal?.aborted) {
            return {
              text: "",
              reasoning: "",
              images: [],
              toolCalls: [],
              aborted: true,
            };
          }
          continue;
        }
        throw err;
      }
    }
    return { text: "", reasoning: "", images: [], toolCalls: [], aborted: Boolean(signal?.aborted) };
  };

  /**
   * Safety net against silent empty assistant bubbles: reasoning models (especially Gemini / Claude /
   * OpenAI / DeepSeek on High/Max effort after multi-step tool loops) can occasionally finish a turn
   * with only hidden thought tokens (`STOP`, `MAX_TOKENS`, `MALFORMED_FUNCTION_CALL`, etc.) and zero
   * visible prose. Automatically runs up to two escalating synthesis retries (stepping down reasoning
   * effort and falling back to a clean tool-free transcript) before surfacing a clear retryable error.
   */
  const ensureVisibleFinalResponse = async (
    initialStopReason: string | undefined,
    nextStepIndex: number,
  ): Promise<{ aborted: boolean }> => {
    if (signal?.aborted || hasVisibleOutput()) {
      return { aborted: Boolean(signal?.aborted) };
    }

    let latestStopReason = initialStopReason;
    const hasToolHistory =
      executedClientToolCount > 0 ||
      conversation.some((m) =>
        m.parts.some(
          (p) =>
            p.type === "tool_call" ||
            p.type === "tool_result" ||
            p.type === "raw_gemini_part" ||
            p.type === "raw_anthropic_block" ||
            p.type === "raw_openai_output_item",
        ),
      );
    const keepToolsWithChoiceNone =
      hasToolHistory &&
      (apiStyle === "claude" ||
        apiStyle === "google" ||
        profile.category === "openai" ||
        !isLocalEndpointUrl(profile.baseUrl));

    const recoveryNudge = hasToolHistory
      ? "Your previous step did not include a visible answer for the user. Do not call any more tools; write your complete final response clearly in Markdown using the evidence and tool results gathered above."
      : "Your previous step produced no visible answer text. Please write your complete final response directly to the user's request above.";

    // Recovery Attempt 1: protocol-preserving synthesis retry with native tools disabled and stepped-down effort
    try {
      callbacks?.onStreamPhase?.("connecting_model");
      callbacks?.onDiagnostic?.({
        kind: "retry",
        step: nextStepIndex,
        attempt: 1,
        elapsedMs: 0,
        reason: `empty_response_recovery_1:${latestStopReason ?? "empty"}`,
      });
      const recoveryMessages1: LlmChatMessage[] = [
        ...conversation,
        { role: "user", parts: [{ type: "text", text: recoveryNudge }] },
      ];
      const rec1 = await runSynthesisPassWithRetry({
        stepIndex: nextStepIndex,
        initialWithToolsChoiceNone: keepToolsWithChoiceNone,
        allowNoToolsFallback: true,
        messagesOverride: recoveryMessages1,
        reasoningEffortOverride: resolveRecoveryReasoningEffort(1, latestStopReason),
        hasReasoningEffortOverride: true,
        enableNativeToolsOverride: false,
      });
      mergeStreamMetadata(rec1);
      if (rec1.stopReason) latestStopReason = rec1.stopReason;
      if (rec1.aborted || signal?.aborted) {
        return { aborted: true };
      }
      if (hasVisibleOutput()) {
        return { aborted: false };
      }
    } catch (rec1Err) {
      if (signal?.aborted) {
        return { aborted: true };
      }
      // If Tier 1 failed with a protocol/bad_request error (e.g. strict tool history mismatch),
      // proceed directly to Tier 2's clean plain-text tool-free synthesis; rethrow auth/rate/network errors.
      if (
        !(rec1Err instanceof ProviderRequestError) ||
        (rec1Err.code !== "bad_request" && rec1Err.code !== "unsupported_reasoning")
      ) {
        throw rec1Err;
      }
    }

    // Recovery Attempt 2: clean tool-free plain-text synthesis at lowest/off reasoning effort
    callbacks?.onStreamPhase?.("connecting_model");
    callbacks?.onDiagnostic?.({
      kind: "retry",
      step: nextStepIndex + 1,
      attempt: 2,
      elapsedMs: 0,
      reason: `empty_response_recovery_2:${latestStopReason ?? "empty"}`,
    });
    const flattenedMessages = flattenConversationForPlainTextSynthesis(
      conversation,
      hasToolHistory
        ? "Present your complete, direct final answer in Markdown to the user's request based on the gathered tool results above."
        : "Present your complete, direct final answer in Markdown to the user's request above.",
    );
    const rec2 = await runSynthesisPassWithRetry({
      stepIndex: nextStepIndex + 1,
      initialWithToolsChoiceNone: false,
      allowNoToolsFallback: false,
      messagesOverride: flattenedMessages,
      reasoningEffortOverride: resolveRecoveryReasoningEffort(2, latestStopReason),
      hasReasoningEffortOverride: true,
      enableNativeToolsOverride: false,
    });
    mergeStreamMetadata(rec2);
    if (rec2.stopReason) latestStopReason = rec2.stopReason;
    if (rec2.aborted || signal?.aborted) {
      return { aborted: true };
    }
    if (hasVisibleOutput()) {
      return { aborted: false };
    }

    const reasonHint = latestStopReason ? ` (finish reason: ${latestStopReason})` : "";
    throw new ProviderRequestError(
      `The model finished thinking without generating a visible response${reasonHint}. Click Retry or try lowering Reasoning Effort.`,
      "unknown",
      undefined,
      "retry",
    );
  };

  for (let step = 0; step < effectiveMaxSteps; step += 1) {
    let emittedSeparator = false;
    let emittedReasoningSeparator = false;
    const attemptFlags = {
      visible: false,
      reasoning: false,
      serverToolIds: new Set<string>(),
    };
    const stepCallbacks: StreamCallbacks = {
      onReasoningStart: callbacks?.onReasoningStart,
      onReasoningEnd: callbacks?.onReasoningEnd,
      onStreamPhase: callbacks?.onStreamPhase,
      onDiagnostic: callbacks?.onDiagnostic
        ? (evt) => callbacks.onDiagnostic?.({ ...evt, step })
        : undefined,
      onReasoningDelta: (delta) => {
        if (!delta) return;
        attemptFlags.reasoning = true;
        if (
          !emittedReasoningSeparator &&
          step > 0 &&
          totalReasoning.length > 0 &&
          !totalReasoning.endsWith("\n") &&
          !delta.startsWith("\n")
        ) {
          callbacks?.onReasoningDelta?.("\n\n");
        }
        emittedReasoningSeparator = true;
        callbacks?.onReasoningDelta?.(delta);
      },
      onImageOutput: (img) => {
        attemptFlags.visible = true;
        callbacks?.onImageOutput?.(img);
      },
      onAudioOutput: (audio) => {
        attemptFlags.visible = true;
        callbacks?.onAudioOutput?.(audio);
      },
      onFileOutput: (file) => {
        attemptFlags.visible = true;
        callbacks?.onFileOutput?.(file);
      },
      onServerToolActivity: (act) => {
        // Provider server tools (web_search, web_fetch, code_execution) are intermediate tool
        // steps, NOT final visible answer prose — never let them block transient stream retries.
        // Track newly created IDs so an abandoned attempt can be cleanly rolled back via onAttemptReset.
        if (act.id && !committedServerToolIds.has(act.id)) {
          attemptFlags.serverToolIds.add(act.id);
        }
        callbacks?.onServerToolActivity?.(act);
      },
      onTextDelta: (delta) => {
        if (!delta) return;
        attemptFlags.visible = true;
        if (
          !emittedSeparator &&
          step > 0 &&
          totalText.length > 0 &&
          !totalText.endsWith("\n") &&
          !delta.startsWith("\n")
        ) {
          totalText += "\n\n";
          callbacks?.onTextDelta?.("\n\n");
        }
        emittedSeparator = true;
        totalText += delta;
        callbacks?.onTextDelta?.(delta);
      },
    };

    let stepResult: StreamResult | undefined;
    let lastAttemptErr: unknown;
    let nativeFallbackRetries = 0;
    let transientStreamRetries = 0;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      attemptFlags.visible = false;
      attemptFlags.reasoning = false;
      attemptFlags.serverToolIds.clear();
      const attemptStartAt = Date.now();
      const logRetry = (reason: string) => {
        callbacks?.onDiagnostic?.({
          kind: "retry",
          step,
          attempt: attempt + 1,
          elapsedMs: Date.now() - attemptStartAt,
          reason,
        });
      };
      try {
        stepResult = await streamChatCompletion({
          profile,
          apiKey,
          messages: conversation,
          reasoningEffort: effectiveReasoningEffort,
          includeReasoningSummary,
          includeEncryptedReasoning,
          includeCodeInterpreterOutputs,
          tools: getActiveTools(),
          enableNativeTools: nativeToolsEnabled,
          disabledNativeTools,
          enablePromptCaching: promptCachingEnabled,
          promptCacheKey: activePromptCacheKey,
          geminiCachedContent: activeGeminiCachedContent,
          openAiContainerFileIds: activeOpenAiContainerFileIds,
          sampling,
          disabledSamplingFields,
          signal,
          fetchImpl,
          runtime,
          callbacks: stepCallbacks,
        });
        break;
      } catch (err) {
        lastAttemptErr = err;
        // 0a. Graceful fallback if an explicit Gemini CachedContent expired or was rejected
        if (
          activeGeminiCachedContent &&
          apiStyle === "google" &&
          err instanceof ProviderRequestError &&
          (err.code === "not_found" ||
            err.code === "bad_request" ||
            /cached[_ ]?content|cache/i.test(err.message))
        ) {
          logRetry("gemini_cache_invalidated");
          activeGeminiCachedContent = undefined;
          onGeminiCacheInvalidated?.();
          continue;
        }

        // 0b. Graceful fallback if a Claude-style proxy rejects `cache_control` markers (FR-10.1)
        if (
          promptCachingEnabled &&
          apiStyle === "claude" &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request" &&
          /cache_control|ephemeral|prompt[_ ]?cach/i.test(err.message)
        ) {
          logRetry("claude_cache_control_rejected");
          promptCachingEnabled = false;
          continue;
        }

        // 0c. Graceful fallback if an OpenAI tier/endpoint rejects `prompt_cache_key` (FR-10.2)
        if (
          activePromptCacheKey &&
          profile.category === "openai" &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request" &&
          /prompt_cache_key/i.test(err.message)
        ) {
          logRetry("openai_prompt_cache_key_rejected");
          activePromptCacheKey = undefined;
          continue;
        }

        // 1a. Graceful fallback if an endpoint/tier rejects `include: ["reasoning.encrypted_content"]` or `code_interpreter_call.outputs`
        if (
          includeCodeInterpreterOutputs &&
          profile.category === "openai" &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request" &&
          /code_interpreter_call\.outputs/i.test(err.message)
        ) {
          logRetry("openai_code_interpreter_outputs_include_rejected");
          includeCodeInterpreterOutputs = false;
          continue;
        }
        if (
          includeEncryptedReasoning &&
          effectiveReasoningEffort &&
          effectiveReasoningEffort !== "off" &&
          profile.category === "openai" &&
          err instanceof ProviderRequestError &&
          (err.code === "bad_request" || err.code === "unsupported_reasoning") &&
          /encrypted_content|include/i.test(err.message)
        ) {
          logRetry("openai_encrypted_reasoning_rejected");
          includeEncryptedReasoning = false;
          continue;
        }

        // 1b. Graceful fallback if an unverified OpenAI org rejects `reasoning.summary: "auto"`
        if (
          includeReasoningSummary &&
          effectiveReasoningEffort &&
          effectiveReasoningEffort !== "off" &&
          profile.category === "openai" &&
          err instanceof ProviderRequestError &&
          (err.code === "bad_request" || err.code === "unsupported_reasoning") &&
          /summary|verified/i.test(err.message)
        ) {
          logRetry("openai_reasoning_summary_rejected");
          includeReasoningSummary = false;
          continue;
        }

        // 2. Graceful fallback if a model/proxy rejects reasoning effort parameters (`NFR-3`),
        //    including `"off"` when serialized as `reasoning_effort: "none"` or `thinking: { type: "disabled" }`.
        if (
          effectiveReasoningEffort &&
          err instanceof ProviderRequestError &&
          err.code === "unsupported_reasoning"
        ) {
          logRetry("unsupported_reasoning_disabled");
          effectiveReasoningEffort = undefined;
          includeReasoningSummary = false;
          continue;
        }

        // 2a. Transparent auto-retry if a provider/model rejects `temperature`, `top_p`, or
        //     `max_output_tokens` (FR-50.1): strip only the rejected sampling field(s) and retry.
        if (
          err instanceof ProviderRequestError &&
          (err.code === "unsupported_sampling" || err.code === "bad_request")
        ) {
          const rejectedFields = extractRejectedSamplingFields(err.message);
          const newlyDisabled = rejectedFields.filter((f) => !disabledSamplingFields.has(f));
          if (newlyDisabled.length > 0) {
            for (const f of newlyDisabled) {
              disabledSamplingFields.add(f);
            }
            logRetry(`sampling_param_rejected:${newlyDisabled.join(",")}`);
            continue;
          }
        }

        // 2b. Graceful fallback if a provider/proxy rejects sandbox container file mounts
        //     (`container_upload` on Claude or `container.file_ids` on OpenAI Responses, FR-14.1).
        //     Strip ONLY the sandbox container mounts while keeping `code_interpreter` / `code_execution`
        //     and text metadata intact!
        const hasSandboxMounts =
          Boolean(activeOpenAiContainerFileIds && activeOpenAiContainerFileIds.length > 0) ||
          conversation.some((m) => m.parts.some((p) => p.type === "sandbox_file"));
        if (
          hasSandboxMounts &&
          err instanceof ProviderRequestError &&
          (err.code === "bad_request" || err.code === "not_found") &&
          /container_upload|file_ids|file_id|files-api|container.*file|invalid.*file|no such file|file.*not found|unsupported.*block|unknown.*type/i.test(
            err.message,
          )
        ) {
          logRetry("sandbox_file_mounts_rejected");
          const isNotFound =
            err.code === "not_found" ||
            /no such file|file\b[^\n]{0,48}\b(?:not found|expired|deleted|does not exist)|invalid.*file[_ -]?id/i.test(
              err.message,
            );
          onSandboxFileMountRejected?.(err.message, isNotFound);
          activeOpenAiContainerFileIds = undefined;
          for (let i = 0; i < conversation.length; i += 1) {
            if (conversation[i]!.parts.some((p) => p.type === "sandbox_file")) {
              conversation[i] = {
                ...conversation[i]!,
                parts: conversation[i]!.parts.filter((p) => p.type !== "sandbox_file"),
              };
            }
          }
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
          nativeFallbackRetries < 3 &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request" &&
          /tool|function|web[_ -]?search|web[_ -]?fetch|code[_ -]?execution|code[_ -]?interpreter|image[_ -]?generation|google[_ -]?search|url[_ -]?context|container|beta|grounding|unsupported|not supported/i.test(
            err.message,
          )
        ) {
          nativeFallbackRetries += 1;
          const specificallyRejected = extractRejectedNativeTools(err.message, activeNative);
          if (specificallyRejected.length > 0 && specificallyRejected.length < activeNative.length) {
            logRetry(`native_tool_rejected:${specificallyRejected.join(",")}`);
            for (const kind of specificallyRejected) {
              disabledNativeTools.add(kind);
            }
          } else {
            logRetry("all_native_tools_disabled");
            nativeToolsEnabled = false;
          }
          continue;
        }

        // 4. Graceful fallback if client tool schemas are rejected:
        //    First isolate and drop external MCP (`mcp_*`) tools so built-in Zotero tools keep working;
        //    only disable all client tools if built-in tools themselves are rejected by a custom/local model.
        if (
          toolsEnabled &&
          step === 0 &&
          err instanceof ProviderRequestError &&
          err.code === "bad_request" &&
          /tool|function|schema/i.test(err.message)
        ) {
          const currentTools = getActiveTools() ?? [];
          const hasExternalMcp = currentTools.some((t) => t.name.startsWith("mcp_"));
          const hasBuiltInTools = currentTools.some((t) => !t.name.startsWith("mcp_"));
          if (!externalMcpToolsDisabled && hasExternalMcp && hasBuiltInTools) {
            logRetry("external_mcp_tools_disabled");
            externalMcpToolsDisabled = true;
            continue;
          }
          logRetry("all_client_tools_disabled");
          toolsEnabled = false;
          nativeToolsEnabled = false;
          callbacks?.onToolFallback?.(err.message);
          continue;
        }

        // 5. Automatic transient mid-stream / upstream drop recovery (e.g., Gecko
        //    `TypeError: Error in input stream` during long reasoning or server-tool loops,
        //    idle reset, or HTTP 408/500/502/503/504/520/522/524/529).
        //    Safe to retry transparently whenever this attempt emitted NO visible answer prose/media yet.
        if (
          isTransientRetryableProviderError(err) &&
          !signal?.aborted &&
          !attemptFlags.visible &&
          transientStreamRetries < MAX_TRANSIENT_STREAM_RETRIES
        ) {
          transientStreamRetries += 1;
          logRetry(`transient_stream_drop_${transientStreamRetries}`);
          const removeToolActivityIds = Array.from(attemptFlags.serverToolIds);
          if (attemptFlags.reasoning || removeToolActivityIds.length > 0) {
            callbacks?.onAttemptReset?.(
              totalReasoning,
              removeToolActivityIds.length > 0 ? { removeToolActivityIds } : undefined,
            );
          }
          emittedSeparator = false;
          emittedReasoningSeparator = false;
          callbacks?.onStreamPhase?.("connecting_model");
          await sleepAbortable(
            computeTransientBackoffMs(retryBaseDelayMs, transientStreamRetries),
            signal,
          );
          if (signal?.aborted) {
            return {
              text: totalText,
              reasoning: totalReasoning,
              reasoningDurationMs: totalReasoningDurationMs || undefined,
              images: totalImages,
              audios: totalAudios.length > 0 ? totalAudios : undefined,
              files: totalFiles.length > 0 ? totalFiles : undefined,
              webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
              toolCalls: [],
              usage: buildFinalUsage(),
              aborted: true,
            };
          }
          continue;
        }

        throw err;
      }
    }

    if (!stepResult) {
      throw lastAttemptErr instanceof Error
        ? lastAttemptErr
        : new Error("Chat tool step failed after exhausting fallback retries.");
    }

    for (const id of attemptFlags.serverToolIds) {
      committedServerToolIds.add(id);
    }

    if (step === 0 && stepResult.usage) {
      const step0Base =
        typeof stepResult.usage.contextTokens === "number" && stepResult.usage.contextTokens > 0
          ? Math.max(0, stepResult.usage.contextTokens - Math.max(0, estimateTokens(stepResult.text)))
          : stepResult.usage.inputTokens;
      if (step0Base > 0) {
        firstStepBaseInputTokens = step0Base;
      }
    }
    mergeStreamMetadata(stepResult);

    if (stepResult.aborted) {
      return {
        text: totalText,
        reasoning: totalReasoning,
        reasoningDurationMs: totalReasoningDurationMs || undefined,
        images: totalImages,
        audios: totalAudios.length > 0 ? totalAudios : undefined,
        files: totalFiles.length > 0 ? totalFiles : undefined,
        webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
        webGroundingSpans: totalWebGroundingSpans.length > 0 ? totalWebGroundingSpans : undefined,
        toolCalls: [],
        usage: buildFinalUsage(),
        aborted: true,
      };
    }

    // Handle Anthropic server-tool loop continuation (`stop_reason === "pause_turn"`):
    // When Claude hits its internal per-request server-tool turn limit (e.g. many web_search
    // calls), Anthropic returns `stop_reason: "pause_turn"` with no client tool_use blocks and
    // expects the exact assistant content blocks echoed back with no new user message.
    if (
      apiStyle === "claude" &&
      stepResult.stopReason === "pause_turn" &&
      stepResult.toolCalls.length === 0 &&
      stepResult.rawAnthropicContent &&
      stepResult.rawAnthropicContent.length > 0
    ) {
      const pauseParts: LlmChatMessage["parts"] = stepResult.rawAnthropicContent.map((block) => ({
        type: "raw_anthropic_block" as const,
        block,
      }));
      const lastMsg = conversation[conversation.length - 1];
      if (lastMsg && lastMsg.role === "assistant") {
        lastMsg.parts = [...lastMsg.parts, ...pauseParts];
      } else {
        conversation.push({ role: "assistant", parts: pauseParts });
      }
      if (step < effectiveMaxSteps - 1) {
        continue;
      }
      const synthResult = await runSynthesisPassWithRetry({
        stepIndex: step + 1,
        initialWithToolsChoiceNone: true,
        allowNoToolsFallback: false,
      });
      mergeStreamMetadata(synthResult);
      const recovery = synthResult.aborted
        ? { aborted: true }
        : await ensureVisibleFinalResponse(synthResult.stopReason ?? stepResult.stopReason, step + 2);
      return {
        text: totalText,
        reasoning: totalReasoning,
        reasoningDurationMs: totalReasoningDurationMs || undefined,
        images: totalImages,
        audios: totalAudios.length > 0 ? totalAudios : undefined,
        files: totalFiles.length > 0 ? totalFiles : undefined,
        webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
        webGroundingSpans: totalWebGroundingSpans.length > 0 ? totalWebGroundingSpans : undefined,
        toolCalls: [],
        usage: buildFinalUsage(),
        aborted: recovery.aborted,
      };
    }

    if (!toolsEnabled || !executeTool || stepResult.toolCalls.length === 0) {
      const recovery = await ensureVisibleFinalResponse(stepResult.stopReason, step + 1);
      return {
        text: totalText,
        reasoning: totalReasoning,
        reasoningDurationMs: totalReasoningDurationMs || undefined,
        images: totalImages,
        audios: totalAudios.length > 0 ? totalAudios : undefined,
        files: totalFiles.length > 0 ? totalFiles : undefined,
        webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
        webGroundingSpans: totalWebGroundingSpans.length > 0 ? totalWebGroundingSpans : undefined,
        toolCalls: stepResult.toolCalls,
        usage: buildFinalUsage(),
        aborted: recovery.aborted,
      };
    }

    const assistantParts: LlmChatMessage["parts"] = [];
    if (
      apiStyle === "claude" &&
      stepResult.rawAnthropicContent &&
      stepResult.rawAnthropicContent.length > 0
    ) {
      // 1. Anthropic / Claude: echo exact content blocks verbatim in original index order
      //    (thinking incl. empty-text signed, redacted_thinking, text + citations, server_tool_use, *_tool_result, tool_use).
      for (const block of stepResult.rawAnthropicContent) {
        assistantParts.push({ type: "raw_anthropic_block", block });
      }
    } else if (
      profile.category === "openai" &&
      stepResult.rawOpenAiOutputItems &&
      stepResult.rawOpenAiOutputItems.some((item) => item.type === "function_call")
    ) {
      // 2. OpenAI Responses API (`store: false`): echo exact output items verbatim in chronological
      //    order (reasoning with encrypted_content, web_search_call, code_interpreter_call, message, function_call).
      for (const item of stepResult.rawOpenAiOutputItems) {
        assistantParts.push({ type: "raw_openai_output_item", item });
      }
    } else if (
      apiStyle === "google" &&
      stepResult.rawGeminiParts &&
      stepResult.rawGeminiParts.some((part) => Boolean(part.functionCall))
    ) {
      // 3. Google Gemini: echo exact candidate parts verbatim in original order so every
      //    thoughtSignature (on thought, text, or functionCall parts) and code execution block is preserved.
      for (const part of stepResult.rawGeminiParts) {
        assistantParts.push({ type: "raw_gemini_part", part });
      }
    } else {
      // 4. OpenAI-compatible Chat Completions (DeepSeek, Kimi, Qwen, GLM, OpenRouter, Ollama, LM Studio) & fallbacks
      if (stepResult.openAiChatReasoning) {
        assistantParts.push({
          type: "openai_chat_reasoning",
          ...stepResult.openAiChatReasoning,
        });
      }
      if (stepResult.thinkingBlocks && stepResult.thinkingBlocks.length > 0) {
        for (const block of stepResult.thinkingBlocks) {
          assistantParts.push({
            type: "thinking",
            thinking: block.thinking,
            signature: block.signature,
          });
        }
      } else if (stepResult.reasoning && stepResult.reasoningSignature) {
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
    }
    conversation.push({ role: "assistant", parts: assistantParts });

    if (signal?.aborted) {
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

    // Execute parallel tool invocations with a bounded concurrency pool (max 3) so simultaneous
    // heavy local Zotero tools never starve Gecko's main thread across concurrent agent chats.
    const toolCalls = stepResult.toolCalls;
    executedClientToolCount += toolCalls.length;
    const toolResults: ToolResult[] = new Array(toolCalls.length);
    const maxToolConcurrency = Math.min(3, Math.max(1, toolCalls.length));
    let nextToolIdx = 0;
    const runToolWorker = async () => {
      while (nextToolIdx < toolCalls.length) {
        const idx = nextToolIdx++;
        const tc = toolCalls[idx]!;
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
        toolResults[idx] = toolRes;
      }
    };
    await Promise.all(Array.from({ length: maxToolConcurrency }, () => runToolWorker()));

    if (signal?.aborted) {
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

    conversation.push({
      role: "user",
      parts: toolResults.map((toolResult) => ({ type: "tool_result", toolResult })),
    });

    // Human-in-the-loop checkpoints (user clarification answers or inline Approval Card grants/rejections)
    // should not prematurely consume the autonomous `maxSteps` budget and force the user to type "continue".
    const hadInteractiveHumanStep = toolResults.some((tr) => tr.wasInteractiveHumanStep === true);
    if (hadInteractiveHumanStep && interactiveStepCreditsUsed < MAX_INTERACTIVE_STEP_CREDITS) {
      interactiveStepCreditsUsed += 1;
      effectiveMaxSteps += 1;
    }

    // If this was the final allowed tool step, run one synthesis pass with tool calling disabled.
    // Cloud providers (Claude, OpenAI, Gemini, DeepSeek, OpenRouter) require `tools` to stay
    // defined when prior tool-call messages are in history (using `tool_choice: none` / `mode: NONE`),
    // while local Ollama/LM Studio endpoints expect a clean tool-less synthesis pass.
    if (step === effectiveMaxSteps - 1) {
      const keepToolsWithChoiceNone =
        apiStyle === "claude" ||
        apiStyle === "google" ||
        profile.category === "openai" ||
        !isLocalEndpointUrl(profile.baseUrl);
      const synthResult = await runSynthesisPassWithRetry({
        stepIndex: step + 1,
        initialWithToolsChoiceNone: keepToolsWithChoiceNone,
        allowNoToolsFallback: true,
      });
      mergeStreamMetadata(synthResult);
      const recovery = synthResult.aborted
        ? { aborted: true }
        : await ensureVisibleFinalResponse(synthResult.stopReason ?? stepResult.stopReason, step + 2);
      return {
        text: totalText,
        reasoning: totalReasoning,
        reasoningDurationMs: totalReasoningDurationMs || undefined,
        images: totalImages,
        audios: totalAudios.length > 0 ? totalAudios : undefined,
        files: totalFiles.length > 0 ? totalFiles : undefined,
        webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
        webGroundingSpans: totalWebGroundingSpans.length > 0 ? totalWebGroundingSpans : undefined,
        toolCalls: [],
        usage: buildFinalUsage(),
        aborted: recovery.aborted,
      };
    }
  }

  return {
    text: totalText,
    reasoning: totalReasoning,
    reasoningDurationMs: totalReasoningDurationMs || undefined,
    images: totalImages,
    audios: totalAudios.length > 0 ? totalAudios : undefined,
    files: totalFiles.length > 0 ? totalFiles : undefined,
    webSources: totalWebSources.length > 0 ? totalWebSources : undefined,
    webGroundingSpans: totalWebGroundingSpans.length > 0 ? totalWebGroundingSpans : undefined,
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
  const built = buildEmbeddingRequest({ profile, apiKey, inputs });

  try {
    const response = await fetchImpl(built.url, {
      method: "POST",
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal,
    });
    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw classifyHttpError(response.status, errBody);
    }
    const json = (await response.json()) as unknown;
    return parseEmbeddingResponse(apiStyle, profile.model, json);
  } catch (err) {
    if (err instanceof ProviderRequestError) {
      throw err;
    }
    throw new ProviderRequestError(
      redactSecrets(err instanceof Error ? err.message : String(err)),
      "network",
    );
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

  try {
    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
      lookupModelContextWindow(profile.modelContextWindows, profile.model),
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

    const probeDisabledSampling = new Set<SamplingFieldName>(["temperature", "topP"]);
    let built = buildProviderRequest({
      profile,
      apiKey,
      messages: [{ role: "user", parts: [{ type: "text", text: "Reply with OK." }] }],
      stream: false,
      reasoningEffort: testEffort,
      disabledSamplingFields: probeDisabledSampling,
      maxOutputTokens: testEffort && testEffort !== "off" ? 2048 : 64,
    });

    let response = await fetchImpl(built.url, {
      method: "POST",
      headers: built.headers,
      body: JSON.stringify(built.body),
    });
    let latencyMs = Date.now() - startedAt;

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      const classified = classifyHttpError(response.status, errBody);
      // If a proxy or older endpoint rejects the probe's reasoning_effort parameter, retry once without it
      if (testEffort && classified.code === "unsupported_reasoning") {
        built = buildProviderRequest({
          profile,
          apiKey,
          messages: [{ role: "user", parts: [{ type: "text", text: "Reply with OK." }] }],
          stream: false,
          disabledSamplingFields: probeDisabledSampling,
          maxOutputTokens: 64,
        });
        response = await fetchImpl(built.url, {
          method: "POST",
          headers: built.headers,
          body: JSON.stringify(built.body),
        });
        latencyMs = Date.now() - startedAt;
        if (!response.ok) {
          const retryErrBody = await response.text().catch(() => "");
          const retryClassified = classifyHttpError(response.status, retryErrBody);
          return {
            profileId: profile.id,
            ok: false,
            latencyMs,
            statusCode: response.status,
            message: retryClassified.message,
          };
        }
      } else {
        return {
          profileId: profile.id,
          ok: false,
          latencyMs,
          statusCode: response.status,
          message: classified.message,
        };
      }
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
    const message = redactSecrets(err instanceof Error ? err.message : String(err));
    return {
      profileId: profile.id,
      ok: false,
      latencyMs,
      statusCode: err instanceof ProviderRequestError ? err.statusCode : undefined,
      message,
    };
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
  if (profile.apiKeyRequired !== false && !apiKey.trim()) {
    return {
      profileId: profile.id,
      ok: false,
      models: [],
      error: "Enter an API key first to fetch available models.",
    };
  }

  try {
    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const built = buildListModelsRequest({ profile, apiKey });

    const response = await fetchImpl(built.url, {
      method: "GET",
      headers: built.headers,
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
    const { models, modelContextWindows } = parseListModelsResponseWithMetadata(
      apiStyle,
      json,
      profile.category,
    );
    return {
      profileId: profile.id,
      ok: true,
      models,
      ...(Object.keys(modelContextWindows).length > 0 ? { modelContextWindows } : {}),
    };
  } catch (err) {
    return {
      profileId: profile.id,
      ok: false,
      models: [],
      error: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

export interface CompactionResult {
  summary: string;
  opaqueCompactionPayload?: string;
  /** Provider-reported compacted token count when available (e.g. OpenAI /responses/compact) */
  reportedTokensAfter?: number;
  model: string;
  method: CompactionMethod;
  aborted: boolean;
}

/**
 * Compacts a long conversation prioritizing the provider's inherent native compaction API:
 * 1. OpenAI Responses API `POST /v1/responses/compact` (any history length)
 * 2. Anthropic Messages API `compact-2026-01-12` Context Management (when history >= 45k tokens,
 *    respecting Anthropic's 50,000-token API floor, with tight academic compaction `instructions`)
 * 3. High-compression optimized academic compaction engine (pre-cleaned transcript, adaptive
 *    target budget, chunked map-reduce for oversized histories, and automatic condensation pass)
 *    for unsupported providers/endpoints (DeepSeek, Gemini, Ollama, OpenRouter) and short Claude threads.
 */
export async function compactConversationWithProvider(options: {
  profile: ProviderProfile;
  apiKey: string;
  messages: LlmChatMessage[];
  maxContextTokens?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
}): Promise<CompactionResult> {
  const {
    profile,
    apiKey,
    messages,
    maxContextTokens,
    signal,
    runtime,
    fetchImpl = runtime?.fetch ?? fetch,
  } = options;

  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const caps = resolveModelCapabilities(
    profile.category,
    apiStyle,
    profile.model,
    profile.reasoningEffortsOverride,
    profile.baseUrl,
    profile.capabilitiesOverride,
    lookupModelContextWindow(profile.modelContextWindows, profile.model),
  );
  const effectiveCap = resolveEffectiveContextTokens(
    maxContextTokens ?? profile.maxContextTokens,
    caps.contextWindow,
  );

  const estimatedHistoryChars = messages.reduce(
    (sum, m) =>
      sum +
      m.parts.reduce((ps, p) => ps + (p.type === "text" ? p.text.length : 0), 0),
    0,
  );
  const approxInputTokens = Math.max(1, Math.ceil(estimatedHistoryChars / 4));
  const prepared = prepareCompactionTranscript(messages);
  const budget = computeCompactionBudget(
    Math.max(approxInputTokens, prepared.estimatedInputTokens),
    effectiveCap,
  );
  const nativeInstructions = buildNativeCompactionInstructions(budget.targetWords);

  // 1. Prioritize OpenAI's inherent `/responses/compact` API when using official OpenAI series
  if (profile.category === "openai") {
    try {
      const built = buildOpenAiNativeCompactRequest({
        profile,
        apiKey,
        messages,
        instructions: nativeInstructions,
      });
      const resp = await fetchImpl(built.url, {
        method: "POST",
        headers: built.headers,
        body: JSON.stringify(built.body),
        signal,
      });
      if (resp.ok) {
        const json = (await resp.json().catch(() => null)) as unknown;
        const parsed = parseOpenAiNativeCompactPayload(json);
        if (parsed?.summary) {
          return {
            summary: parsed.summary,
            opaqueCompactionPayload: parsed.encryptedContent,
            reportedTokensAfter: parsed.reportedOutputTokens,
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
      // Fall through cleanly to optimized compaction when `/responses/compact` is unavailable
    }
  }

  // 2. Prioritize Anthropic's inherent Context Management Compaction (`compact-2026-01-12`) for Claude series.
  //    Anthropic enforces a 50,000-token minimum trigger; skip calling it on short histories to avoid
  //    paying for a no-op request before running the optimized client-side compactor.
  if (profile.category === "claude" && approxInputTokens >= 45_000) {
    try {
      const built = buildClaudeNativeCompactRequest({
        profile,
        apiKey,
        messages,
        instructions: nativeInstructions,
        maxOutputTokens: Math.max(512, budget.maxOutputTokens),
      });
      const resp = await fetchImpl(built.url, {
        method: "POST",
        headers: built.headers,
        body: JSON.stringify(built.body),
        signal,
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
      // Fall through cleanly to optimized compaction when native beta compaction is unavailable
    }
  }

  // 3. Optimized multi-stage academic compaction engine (telegraphic format, adaptive token budget,
  //    hierarchical chunked map-reduce for oversized histories, and automatic condensation pass).
  const compactEffort = caps.reasoningEfforts.includes("off")
    ? "off"
    : caps.reasoningEfforts.includes("low")
      ? "low"
      : undefined;

  const lowerModel = profile.model.toLowerCase();
  const lowerUrl = (profile.baseUrl ?? "").toLowerCase();
  // Models that emit implicit `reasoning_content` (e.g. DeepSeek Flash / Reasoner, R1, QwQ)
  // count thinking + answer tokens together under `max_tokens`, so keep headroom to avoid empty outputs
  // even if an upstream proxy ignores `reasoning_effort: "none"`.
  const mayEmitImplicitReasoning =
    caps.thinkingStrategy === "deepseek-reasoner" ||
    lowerModel.startsWith("deepseek") ||
    lowerUrl.includes("deepseek") ||
    (compactEffort !== "off" && /(?:reasoner|r1|qwq|thinking)/i.test(lowerModel));

  const runCompactPass = async (
    systemText: string,
    userText: string,
    maxOutTokens: number,
  ): Promise<{ text: string; aborted: boolean }> => {
    const safeMaxOut = mayEmitImplicitReasoning ? Math.max(2048, maxOutTokens) : maxOutTokens;
    const passMessages: LlmChatMessage[] = [
      { role: "system", parts: [{ type: "text", text: systemText }] },
      { role: "user", parts: [{ type: "text", text: userText }] },
    ];
    const compactDisabledSampling = new Set<SamplingFieldName>(["temperature", "topP"]);
    let res = await streamChatCompletion({
      profile,
      apiKey,
      messages: passMessages,
      reasoningEffort: compactEffort,
      disabledSamplingFields: compactDisabledSampling,
      maxOutputTokens: safeMaxOut,
      maxTransientRetries: 2,
      signal,
      fetchImpl,
      runtime,
    });
    if (res.aborted) {
      return { text: "", aborted: true };
    }
    // Safety retry if an unrecognized thinking model consumed the entire tight cap on hidden reasoning
    if (!res.text.trim() && safeMaxOut < 2048) {
      res = await streamChatCompletion({
        profile,
        apiKey,
        messages: passMessages,
        reasoningEffort: compactEffort,
        disabledSamplingFields: compactDisabledSampling,
        maxOutputTokens: 2048,
        maxTransientRetries: 2,
        signal,
        fetchImpl,
        runtime,
      });
      if (res.aborted) {
        return { text: "", aborted: true };
      }
    }
    return { text: res.text.trim(), aborted: false };
  };

  let summary = "";
  const needsChunkedMapReduce =
    prepared.fullText.length > budget.singleShotInputCharBudget && prepared.turns.length > 1;

  if (needsChunkedMapReduce) {
    const chunks = chunkCompactionTurns(prepared.turns, budget.singleShotInputCharBudget);
    const perChunkWords = Math.max(85, Math.round(budget.targetWords / Math.min(chunks.length, 3)));
    const perChunkMaxOut = Math.max(200, Math.round(perChunkWords * 1.6));
    const partialSummaries: string[] = [];

    for (let i = 0; i < chunks.length; i += 1) {
      const chunkSys = buildOptimizedCompactionSystemPrompt({
        targetWords: perChunkWords,
        hasPriorCheckpoint: i === 0 && prepared.hasPriorCheckpoint,
        isChunkStep: true,
      });
      const chunkRes = await runCompactPass(
        chunkSys,
        `Compact segment ${i + 1}/${chunks.length} of this research conversation:\n\n${chunks[i]!}`,
        perChunkMaxOut,
      );
      if (chunkRes.aborted) {
        return { summary: "", model: profile.model, method: "prompt-fallback", aborted: true };
      }
      if (chunkRes.text) {
        partialSummaries.push(`### Segment ${i + 1}\n${chunkRes.text}`);
      }
    }

    if (partialSummaries.length === 1) {
      summary = partialSummaries[0]!.replace(/^### Segment 1\n/, "").trim();
    } else if (partialSummaries.length > 1) {
      const mergeSys = buildOptimizedCompactionSystemPrompt({
        targetWords: budget.targetWords,
        hasPriorCheckpoint: true,
      });
      const mergedRes = await runCompactPass(
        mergeSys,
        `Merge these segment checkpoints into ONE unified, deduplicated working-memory state block:\n\n${partialSummaries.join("\n\n")}`,
        budget.maxOutputTokens,
      );
      if (mergedRes.aborted) {
        return { summary: "", model: profile.model, method: "prompt-fallback", aborted: true };
      }
      summary = mergedRes.text;
    }
  } else {
    const systemPrompt = buildOptimizedCompactionSystemPrompt({
      targetWords: budget.targetWords,
      hasPriorCheckpoint: prepared.hasPriorCheckpoint,
    });
    const pass1 = await runCompactPass(
      systemPrompt,
      `Compact this conversation into the telegraphic working-memory checkpoint:\n\n${prepared.fullText}`,
      budget.maxOutputTokens,
    );
    if (pass1.aborted) {
      return { summary: "", model: profile.model, method: "prompt-fallback", aborted: true };
    }
    summary = pass1.text;
  }

  if (!summary) {
    throw new ProviderRequestError("Model returned an empty compaction summary.", "unknown");
  }

  // Compression verification: if a verbose model ignored the target word ceiling on a substantial
  // conversation (>= 500 tokens), run one fast condensation pass to guarantee strong token savings.
  const pass1Tokens = estimateTokens(summary);
  if (budget.inputTokens >= 500 && pass1Tokens > budget.acceptableCeilingTokens) {
    try {
      const tightenSys = buildOptimizedCompactionSystemPrompt({
        targetWords: budget.targetWords,
        hasPriorCheckpoint: true,
      });
      const pass2 = await runCompactPass(
        tightenSys,
        buildCondensationPrompt(summary, budget.targetWords),
        Math.max(180, Math.round(budget.targetTokens * 1.15)),
      );
      if (pass2.aborted) {
        return { summary: "", model: profile.model, method: "prompt-fallback", aborted: true };
      }
      if (pass2.text && estimateTokens(pass2.text) < pass1Tokens) {
        summary = pass2.text;
      }
    } catch {
      if (signal?.aborted) {
        return { summary: "", model: profile.model, method: "prompt-fallback", aborted: true };
      }
      // Keep pass-1 summary if optional tightening fails
    }

    // Last-resort deterministic line-safe cap so compaction always delivers real context savings
    const hardCapTokens = Math.max(
      budget.targetTokens + 120,
      Math.round(budget.inputTokens * 0.48),
    );
    if (estimateTokens(summary) > hardCapTokens) {
      summary = enforceHardSummaryCap(summary, hardCapTokens);
    }
  }

  return {
    summary,
    model: profile.model,
    method: "prompt-fallback",
    aborted: false,
  };
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export interface ImageGenerationResult {
  images: GeneratedImageOutput[];
  text?: string;
  revisedPrompt?: string;
  model: string;
}

/**
 * Generates one or more images using the user's routed Image Generation provider & model
 * across Google Imagen, Google Gemini native image output, OpenAI Responses / Images API,
 * OpenRouter image modalities, and OpenAI-compatible image servers.
 */
export async function generateImageWithProvider(options: {
  profile: ProviderProfile;
  apiKey: string;
  prompt: string;
  aspectRatio?: string;
  caption?: string;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  runtime?: ProviderRuntime;
}): Promise<ImageGenerationResult> {
  const {
    profile,
    apiKey,
    prompt,
    aspectRatio,
    caption,
    signal,
    runtime,
    fetchImpl = runtime?.fetch ?? fetch,
  } = options;

  const cleanPrompt = prompt.trim();
  if (!cleanPrompt) {
    throw new ProviderRequestError("Image generation prompt cannot be empty.", "bad_request");
  }
  if (profile.apiKeyRequired !== false && !apiKey.trim()) {
    throw new ProviderRequestError(
      `No API key saved for image generation provider "${profile.name}".`,
      "auth",
      401,
      "settings",
    );
  }

  const built = buildImageGenerationRequest({
    profile,
    apiKey,
    prompt: cleanPrompt,
    aspectRatio,
  });

  let response: Response;
  try {
    response = await fetchImpl(built.url, {
      method: "POST",
      headers: built.headers,
      body: JSON.stringify(built.body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    throw new ProviderRequestError(
      `Image generation network error (${profile.name}): ${
        err instanceof Error ? err.message : String(err)
      }`,
      "network",
      undefined,
      "retry",
    );
  }

  if (!response.ok) {
    const rawErr = await response.text().catch(() => "");
    throw classifyHttpError(response.status, rawErr, response.headers.get("retry-after"));
  }

  const json = (await response.json()) as unknown;
  const parsed = parseImageGenerationResponse(built.protocol, json);
  const images: GeneratedImageOutput[] = parsed.images.map((img) => ({
    mimeType: img.mimeType,
    dataBase64: img.dataBase64,
    ...(img.caption ? { caption: img.caption } : {}),
    provider: profile.name,
    model: profile.model,
  }));

  // Download URL-based image results (e.g. OpenAI-compatible servers that ignore b64_json)
  if (images.length === 0 && parsed.imageUrls.length > 0) {
    for (const url of parsed.imageUrls.slice(0, 2)) {
      try {
        const imgResp = await fetchImpl(url, { method: "GET", signal });
        if (!imgResp.ok) continue;
        const mimeType =
          imgResp.headers.get("content-type")?.split(";")[0]?.trim() || "image/png";
        const buf = await imgResp.arrayBuffer();
        const dataBase64 = uint8ArrayToBase64(new Uint8Array(buf));
        if (dataBase64) {
          images.push({
            mimeType,
            dataBase64,
            provider: profile.name,
            model: profile.model,
          });
        }
      } catch {
        // Skip failed URL download
      }
    }
  }

  const effectiveRevisedPrompt = caption?.trim() || parsed.revisedPrompt;

  if (images.length === 0) {
    throw new ProviderRequestError(
      `Model "${profile.model}" returned no image data. Assign an image-generation model in Settings → Model Routing.`,
      "unknown",
      undefined,
      "settings",
    );
  }

  return {
    images,
    text: parsed.text,
    revisedPrompt: effectiveRevisedPrompt,
    model: profile.model,
  };
}
