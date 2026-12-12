import type {
  ApiWireStyle,
  ModelCapabilities,
  ModelCapabilityOverrides,
  NativeServerToolKind,
  OtherApiStyle,
  ProviderCategory,
  ReasoningEffort,
} from "../types";

export const NATIVE_SERVER_TOOL_LABELS: Record<NativeServerToolKind, string> = {
  web_search: "Web Search",
  web_fetch: "Web Fetch",
  code_execution: "Code Execution",
  code_interpreter: "Code Interpreter",
  image_generation: "Image Generation",
  google_search: "Google Search",
  url_context: "URL Context",
};

export interface ProviderCategoryPreset {
  category: ProviderCategory;
  label: string;
  shortLabel: string;
  defaultName: string;
  defaultApiStyle: ApiWireStyle;
  defaultBaseUrl: string;
  defaultModel: string;
  apiKeyRequired: boolean;
  suggestedModels: string[];
  placeholderKey: string;
}

export interface OtherEndpointTemplate {
  id: string;
  label: string;
  apiStyle: OtherApiStyle;
  baseUrl: string;
  model: string;
  apiKeyRequired: boolean;
  suggestedModels: string[];
}

export const PROVIDER_CATEGORY_ORDER: ProviderCategory[] = [
  "openai",
  "claude",
  "google",
  "other",
];

export const PROVIDER_CATEGORY_PRESETS: Record<ProviderCategory, ProviderCategoryPreset> = {
  openai: {
    category: "openai",
    label: "OpenAI Series",
    shortLabel: "OpenAI",
    defaultName: "OpenAI",
    defaultApiStyle: "openai",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-6.2-sol",
    apiKeyRequired: true,
    suggestedModels: [
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "gpt-6.1-terra",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.4",
      "gpt-5.4-mini",
      "o3",
      "o4-mini",
      "text-embedding-3-small",
      "text-embedding-3-large",
    ],
    placeholderKey: "sk-...",
  },
  claude: {
    category: "claude",
    label: "Claude Series",
    shortLabel: "Claude",
    defaultName: "Claude",
    defaultApiStyle: "claude",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-5-5",
    apiKeyRequired: true,
    suggestedModels: [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
      "claude-opus-4-7",
      "claude-sonnet-4-6",
      "claude-opus-4-6",
      "claude-haiku-4-5",
    ],
    placeholderKey: "sk-ant-...",
  },
  google: {
    category: "google",
    label: "Google Series",
    shortLabel: "Google",
    defaultName: "Google Gemini",
    defaultApiStyle: "google",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-3.8-flash",
    apiKeyRequired: true,
    suggestedModels: [
      "gemini-4-argon",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.1-pro-preview",
      "gemini-3.1-flash-image",
      "gemini-2.5-pro",
      "gemini-2.5-flash",
      "gemini-embedding-2",
    ],
    placeholderKey: "AIza...",
  },
  other: {
    category: "other",
    label: "Others (Custom / Proxy / Local)",
    shortLabel: "Others",
    defaultName: "Custom Provider",
    defaultApiStyle: "openai",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    apiKeyRequired: true,
    suggestedModels: ["deepseek-chat", "deepseek-reasoner", "qwen3:8b", "nomic-embed-text"],
    placeholderKey: "API key (optional for local Ollama / LM Studio)",
  },
};

/** Convenience templates inside the "Others" editor (FR-1.1). */
export const OTHER_ENDPOINT_TEMPLATES: OtherEndpointTemplate[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    apiStyle: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-flash",
    apiKeyRequired: true,
    suggestedModels: ["deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    apiStyle: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-sonnet-5-5",
    apiKeyRequired: true,
    suggestedModels: [
      "anthropic/claude-sonnet-5-5",
      "openai/gpt-6.2-sol",
      "google/gemini-3.8-flash",
      "deepseek/deepseek-reasoner",
    ],
  },
  {
    id: "ollama",
    label: "Ollama (Local)",
    apiStyle: "openai",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen3:8b",
    apiKeyRequired: false,
    suggestedModels: ["qwen3:8b", "llama3.2", "deepseek-r1:8b", "nomic-embed-text", "bge-m3"],
  },
  {
    id: "lmstudio",
    label: "LM Studio (Local)",
    apiStyle: "openai",
    baseUrl: "http://localhost:1234/v1",
    model: "local-model",
    apiKeyRequired: false,
    suggestedModels: ["local-model"],
  },
  {
    id: "claude-proxy",
    label: "Claude-Style Proxy",
    apiStyle: "claude",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-5-5",
    apiKeyRequired: true,
    suggestedModels: [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
      "claude-sonnet-4-6",
    ],
  },
];

export const REASONING_EFFORT_LABELS: Record<ReasoningEffort, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
};

export function clampFontSize(size: number): number {
  if (!Number.isFinite(size)) {
    return 13;
  }
  return Math.min(20, Math.max(11, Math.round(size)));
}

export function clampUiFontSize(size: number): number {
  if (!Number.isFinite(size)) {
    return 13;
  }
  return Math.min(20, Math.max(11, Math.round(size)));
}

function titleCaseModelWord(word: string): string {
  if (!word) return "";
  const lower = word.toLowerCase();
  if (lower === "gpt") return "GPT";
  if (lower === "chatgpt") return "ChatGPT";
  if (lower === "deepseek") return "DeepSeek";
  if (lower === "qwen") return "Qwen";
  if (lower === "qwq") return "QwQ";
  if (lower === "llama") return "Llama";
  if (lower === "grok") return "Grok";
  if (lower === "gemini") return "Gemini";
  if (lower === "gemma") return "Gemma";
  if (lower === "mistral") return "Mistral";
  if (lower === "mixtral") return "Mixtral";
  if (lower === "codestral") return "Codestral";
  if (lower === "claude") return "Claude";
  if (lower === "flash-lite") return "Flash-Lite";
  if (/^\d+(\.\d+)?[bm]$/i.test(word)) {
    return word.toUpperCase();
  }
  if (/^[rv]\d+(\.\d+)?$/i.test(word)) {
    return word.toUpperCase();
  }
  if (/^o\d+$/i.test(word)) {
    return lower;
  }
  if (/^\d/.test(word)) {
    return word;
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/**
 * Formats a raw API model ID into a concise, human-friendly display name for the chat composer
 * pill (e.g. `claude-opus-5-5` -> `Opus 5.5`, `gpt-6.2-sol` -> `GPT-6.2 Sol`,
 * `models/gemini-3.8-flash` -> `Gemini 3.8 Flash`).
 */
export function formatCompactModelName(rawModelId: string): string {
  const trimmed = rawModelId.trim();
  if (!trimmed) {
    return "";
  }

  // 1. Strip path/vendor prefix (e.g., `models/`, `anthropic/`, `openai/`, `google/`)
  let id = trimmed.includes("/") ? trimmed.slice(trimmed.lastIndexOf("/") + 1) : trimmed;

  // 2. Strip OpenRouter routing tags (`:free`, `:beta`, `:extended`, `:online`, `:nitro`, `:floor`)
  //    while keeping parameter-size tags like `:8b`, `:14b`, `:70b`, `:latest` handled below.
  id = id.replace(/:(?:free|beta|extended|online|nitro|floor|thinking|exacto)$/i, "");
  id = id.replace(/:latest$/i, "");

  // 3. Strip snapshot date stamps (`-20260929`, `-2025-04-14`, `@20250219`) and `-latest`
  id = id.replace(/[@-]\d{8}$/, "");
  id = id.replace(/-\d{4}-\d{2}-\d{2}$/, "");
  id = id.replace(/-latest$/i, "");
  id = id.replace(/-(?:preview|exp)(?:-\d{2}-\d{2})?$/i, "");

  // 4. Anthropic Claude series -> e.g., `Opus 5.5`, `Sonnet 4.6`, `Haiku 4.5`, `Sonnet 3.7`
  const claudeNew = id.match(
    /^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d+))?(?:-(.+))?$/i,
  );
  if (claudeNew) {
    const family = titleCaseModelWord(claudeNew[1]!);
    const ver = claudeNew[3] ? `${claudeNew[2]}.${claudeNew[3]}` : claudeNew[2]!;
    const suffix = claudeNew[4]
      ? ` ${claudeNew[4].split("-").filter(Boolean).map(titleCaseModelWord).join(" ")}`
      : "";
    return `${family} ${ver}${suffix}`;
  }

  const claudeLegacy = id.match(/^claude-(\d+)(?:[-.](\d+))?-(opus|sonnet|haiku)(?:-(.+))?$/i);
  if (claudeLegacy) {
    const family = titleCaseModelWord(claudeLegacy[3]!);
    const ver = claudeLegacy[2] ? `${claudeLegacy[1]}.${claudeLegacy[2]}` : claudeLegacy[1]!;
    return `${family} ${ver}`;
  }

  // 5. OpenAI GPT / ChatGPT / o-series
  const gptMatch = id.match(/^(chat)?gpt-(\d+(?:\.\d+)?[a-z]?)(?:-(.+))?$/i);
  if (gptMatch) {
    const prefix = gptMatch[1] ? "ChatGPT" : "GPT";
    const ver = gptMatch[2]!;
    const rest = gptMatch[3]
      ? gptMatch[3]
          .split("-")
          .filter((tok) => tok && !/^(?:chat|turbo)$/i.test(tok))
          .map(titleCaseModelWord)
          .join(" ")
      : "";
    return rest ? `${prefix}-${ver} ${rest}` : `${prefix}-${ver}`;
  }

  const oSeriesMatch = id.match(/^(o\d+)(?:-(mini|pro|high|deep-research))?$/i);
  if (oSeriesMatch) {
    const base = oSeriesMatch[1]!.toLowerCase();
    const variant = oSeriesMatch[2] ? `-${oSeriesMatch[2].toLowerCase()}` : "";
    return `${base}${variant}`;
  }

  // 6. Google Gemini / Gemma
  const geminiMatch = id.match(/^(gemini|gemma)-(\d+(?:\.\d+)?)(?:-(.+))?$/i);
  if (geminiMatch) {
    const brand = titleCaseModelWord(geminiMatch[1]!);
    const ver = geminiMatch[2]!;
    const tail = (geminiMatch[3] ?? "")
      .replace(/-it$/i, "")
      .replace(/flash-lite/i, "flash_lite");
    const tokens = tail
      .split("-")
      .filter((t) => t && !/^(?:001|002)$/i.test(t))
      .map((t) => (t === "flash_lite" ? "Flash-Lite" : titleCaseModelWord(t)));
    return tokens.length > 0 ? `${brand} ${ver} ${tokens.join(" ")}` : `${brand} ${ver}`;
  }

  // 7. DeepSeek, Qwen, Llama, Grok, Mistral & generic Ollama / custom IDs
  const normalizedSeparators = id
    .replace(/^(qwen|llama|gemma|phi|mistral)(\d+(?:\.\d+)?)/i, "$1 $2")
    .replace(/:/g, " ")
    .replace(/[-_]+/g, " ")
    .replace(/\binstruct\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalizedSeparators) {
    return trimmed;
  }

  return normalizedSeparators
    .split(" ")
    .filter(Boolean)
    .map(titleCaseModelWord)
    .join(" ");
}

export function clampMaxToolSteps(steps: number): number {
  if (!Number.isFinite(steps)) {
    return 6;
  }
  return Math.min(15, Math.max(1, Math.round(steps)));
}

export const DEFAULT_AUTO_COMPACT_THRESHOLD_PCT = 82;
export const MIN_AUTO_COMPACT_THRESHOLD_PCT = 10;
export const MAX_AUTO_COMPACT_THRESHOLD_PCT = 95;
export const AUTO_COMPACT_THRESHOLD_PRESETS = [15, 25, 50, 70, 82] as const;
export const LONG_CONTEXT_PRICING_WARNING_TOKENS = 200_000;
export const LOW_COMPACT_CEILING_WARNING_TOKENS = 16_000;

export function clampAutoCompactThresholdPct(pct: unknown): number {
  if (typeof pct !== "number" || !Number.isFinite(pct)) {
    return DEFAULT_AUTO_COMPACT_THRESHOLD_PCT;
  }
  return Math.min(
    MAX_AUTO_COMPACT_THRESHOLD_PCT,
    Math.max(MIN_AUTO_COMPACT_THRESHOLD_PCT, Math.round(pct)),
  );
}

export type AutoCompactCostTier = "free" | "low" | "moderate" | "high" | "unknown";

export interface AutoCompactThresholdPricingHint {
  thresholdPct: number;
  effectiveMaxContext: number;
  triggerTokens: number;
  isLocalModel: boolean;
  hasPricing: boolean;
  inputCostPer1M?: number;
  outputCostPer1M?: number;
  /** Estimated uncached input cost of a single turn right before compaction triggers */
  peakTurnUncachedUsd?: number;
  /** Estimated warm-cache (~85% prefix hit) input cost right before compaction triggers */
  peakTurnCachedUsd?: number;
  /** Estimated one-time cost of the compaction summary request itself */
  compactionCallUsd?: number;
  /** Optional compact model label when compaction executes on a separate Fast / Cheap route */
  compactionRouteModel?: string;
  /** Cost tier summarizing expected peak turn spend (respecting prompt caching) */
  costTier: AutoCompactCostTier;
  /** True when triggerTokens > 200k on a non-local model (where many APIs apply higher long-context pricing) */
  above200kLongContext: boolean;
  /** Suggested threshold percentage that keeps triggerTokens <= 200k */
  suggestedUnder200kPct?: number;
  /** True when triggerTokens < 16k on a >=32k model (compacts very frequently) */
  lowCeilingWarning: boolean;
}

const COMPACT_PRICE_HINT_CACHE_HIT_RATIO = 0.85;
const COMPACT_SUMMARY_OUTPUT_TOKENS = 1_500;

/**
 * Estimates live token budget and per-turn / compaction-call USD pricing hints for a
 * user-selected auto-compact threshold percentage against the active model's capabilities
 * (and optional Fast / Cheap compaction route when native compaction does not apply).
 */
export function estimateAutoCompactThresholdPricing(params: {
  thresholdPct: number;
  effectiveMaxContext: number;
  capabilities?: ModelCapabilities;
  baseUrl?: string;
  apiStyle?: ApiWireStyle;
  category?: ProviderCategory;
  model?: string;
  enablePromptCaching?: boolean;
  compactionOverride?: {
    capabilities?: ModelCapabilities;
    baseUrl?: string;
    apiStyle?: ApiWireStyle;
    category?: ProviderCategory;
    model?: string;
  };
}): AutoCompactThresholdPricingHint {
  const thresholdPct = clampAutoCompactThresholdPct(params.thresholdPct);
  const effectiveMaxContext =
    Number.isFinite(params.effectiveMaxContext) && params.effectiveMaxContext >= 2_048
      ? Math.round(params.effectiveMaxContext)
      : 128_000;
  const triggerTokens = Math.max(1, Math.round(effectiveMaxContext * (thresholdPct / 100)));
  const isLocalModel = Boolean(params.baseUrl && isLocalEndpointUrl(params.baseUrl));
  const enablePromptCaching = params.enablePromptCaching !== false;
  const lowCeilingWarning =
    effectiveMaxContext >= 32_000 && triggerTokens < LOW_COMPACT_CEILING_WARNING_TOKENS;

  if (isLocalModel) {
    return {
      thresholdPct,
      effectiveMaxContext,
      triggerTokens,
      isLocalModel: true,
      hasPricing: false,
      peakTurnUncachedUsd: 0,
      peakTurnCachedUsd: 0,
      compactionCallUsd: 0,
      costTier: "free",
      above200kLongContext: false,
      lowCeilingWarning,
    };
  }

  const above200kLongContext = triggerTokens > LONG_CONTEXT_PRICING_WARNING_TOKENS;
  const rawSuggested = Math.floor(
    (LONG_CONTEXT_PRICING_WARNING_TOKENS / effectiveMaxContext) * 100,
  );
  const suggestedUnder200kPct =
    above200kLongContext &&
    rawSuggested >= MIN_AUTO_COMPACT_THRESHOLD_PCT &&
    rawSuggested < thresholdPct
      ? rawSuggested
      : undefined;

  const caps = params.capabilities;
  const hasPricing = Boolean(
    caps && typeof caps.inputCostPer1M === "number" && typeof caps.outputCostPer1M === "number",
  );

  if (!hasPricing || !caps) {
    return {
      thresholdPct,
      effectiveMaxContext,
      triggerTokens,
      isLocalModel: false,
      hasPricing: false,
      costTier: "unknown",
      above200kLongContext,
      suggestedUnder200kPct,
      lowCeilingWarning,
    };
  }

  const cacheUsage: UsageCacheBreakdown = {
    cacheReadTokens: Math.round(triggerTokens * COMPACT_PRICE_HINT_CACHE_HIT_RATIO),
    apiStyle: params.apiStyle,
    category: params.category,
    model: params.model,
  };

  const peakTurnUncachedUsd = estimateUsageCostUsd(caps, triggerTokens, 0);
  const peakTurnCachedUsd = estimateUsageCostUsd(caps, triggerTokens, 0, cacheUsage);

  let compactionCallUsd: number | undefined;
  let compactionRouteModel: string | undefined;
  const ov = params.compactionOverride;
  if (ov) {
    compactionRouteModel = ov.model ? formatCompactModelName(ov.model) : undefined;
    if (ov.baseUrl && isLocalEndpointUrl(ov.baseUrl)) {
      compactionCallUsd = 0;
    } else if (
      ov.capabilities &&
      typeof ov.capabilities.inputCostPer1M === "number" &&
      typeof ov.capabilities.outputCostPer1M === "number"
    ) {
      // Separate model route has a cold prefix cache, so estimate uncached input + summary output
      compactionCallUsd = estimateUsageCostUsd(
        ov.capabilities,
        triggerTokens,
        COMPACT_SUMMARY_OUTPUT_TOKENS,
      );
    }
  }
  if (compactionCallUsd === undefined) {
    compactionRouteModel = undefined;
    compactionCallUsd = estimateUsageCostUsd(
      caps,
      triggerTokens,
      COMPACT_SUMMARY_OUTPUT_TOKENS,
      enablePromptCaching ? cacheUsage : undefined,
    );
  }

  const referencePeakUsd =
    enablePromptCaching && typeof peakTurnCachedUsd === "number"
      ? peakTurnCachedUsd
      : (peakTurnUncachedUsd ?? 0);

  const costTier: AutoCompactCostTier =
    above200kLongContext || referencePeakUsd >= 0.25
      ? "high"
      : referencePeakUsd >= 0.05
        ? "moderate"
        : "low";

  return {
    thresholdPct,
    effectiveMaxContext,
    triggerTokens,
    isLocalModel: false,
    hasPricing: true,
    inputCostPer1M: caps.inputCostPer1M,
    outputCostPer1M: caps.outputCostPer1M,
    peakTurnUncachedUsd,
    peakTurnCachedUsd,
    compactionCallUsd,
    compactionRouteModel,
    costTier,
    above200kLongContext,
    suggestedUnder200kPct,
    lowCeilingWarning,
  };
}

export const MIN_MODEL_CONTEXT_WINDOW = 2_048;
export const MAX_MODEL_CONTEXT_WINDOW = 20_000_000;

/**
 * Normalizes a candidate API-reported or user-configured context window into a valid integer
 * token count, returning `undefined` for missing/out-of-range values.
 */
export function sanitizeContextWindowValue(raw: unknown): number | undefined {
  let num: number | undefined;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        num = parsed;
      }
    }
  }
  if (num === undefined) return undefined;
  const rounded = Math.round(num);
  if (rounded < MIN_MODEL_CONTEXT_WINDOW || rounded > MAX_MODEL_CONTEXT_WINDOW) {
    return undefined;
  }
  return rounded;
}

/**
 * Sanitizes a persisted map of live API-reported model context windows (`modelId -> tokens`).
 */
export function sanitizeModelContextWindows(
  raw: unknown,
): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const out: Record<string, number> = {};
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim().replace(/^models\//, "").slice(0, 120);
    if (!key) continue;
    const valid = sanitizeContextWindowValue(rawVal);
    if (valid === undefined) continue;
    out[key] = valid;
    count += 1;
    if (count >= 200) break;
  }
  return count > 0 ? out : undefined;
}

/**
 * Looks up a live API-reported context window for `model` in a `modelContextWindows` map
 * (exact match, `models/`-stripped match, or case-insensitive match).
 */
export function lookupModelContextWindow(
  modelContextWindows: Record<string, number> | undefined,
  model: string,
): number | undefined {
  if (!modelContextWindows) return undefined;
  const trimmed = model.trim();
  if (!trimmed) return undefined;
  const stripped = trimmed.replace(/^models\//, "");

  const direct =
    sanitizeContextWindowValue(modelContextWindows[trimmed]) ??
    sanitizeContextWindowValue(modelContextWindows[stripped]);
  if (direct !== undefined) {
    return direct;
  }

  const lowerTarget = stripped.toLowerCase();
  for (const [key, val] of Object.entries(modelContextWindows)) {
    if (key.trim().replace(/^models\//, "").toLowerCase() === lowerTarget) {
      return sanitizeContextWindowValue(val);
    }
  }
  return undefined;
}

/**
 * Parses an explicit context-window size suffix embedded in a model ID (e.g., `moonshot-v1-32k`,
 * `qwen2.5-1m`, `glm-4-9b-chat-1m`, `custom-200k`), avoiding confusion with parameter counts (`7b`, `135m`).
 */
export function parseExplicitModelContextSuffix(model: string): number | undefined {
  const m = model.trim().toLowerCase();
  if (!m) return undefined;

  // Match explicit million-token context tags like `-1m`, `-2m`, `-10m` (not parameter counts like `135m`)
  const millionMatch = m.match(/(?:^|[-_/:.])(1|2|4|10)m(?:$|[-_/:.])/);
  if (millionMatch?.[1]) {
    return Number(millionMatch[1]) * 1_000_000;
  }

  const kiloMatch = m.match(
    /(?:^|[-_/:.])(4|8|16|24|32|48|64|100|128|131|160|192|200|256|262|300|400|500|512)k(?:$|[-_/:.])/,
  );
  if (kiloMatch?.[1]) {
    const k = Number(kiloMatch[1]);
    const exactPow2: Record<number, number> = {
      4: 4_096,
      8: 8_192,
      16: 16_384,
      32: 32_768,
      64: 65_536,
      131: 131_072,
      256: 262_144,
      262: 262_144,
      512: 524_288,
    };
    return exactPow2[k] ?? k * 1_000;
  }
  return undefined;
}

/**
 * Infers the official default context window for a model ID when the upstream `/models`
 * API does not publish an explicit `context_length` / `inputTokenLimit` field.
 */
export function inferModelFamilyContextWindow(
  model: string,
  options?: {
    category?: ProviderCategory;
    apiStyle?: ApiWireStyle;
    baseUrl?: string;
  },
): number {
  const m = model.trim().toLowerCase().replace(/^models\//, "");
  const url = (options?.baseUrl ?? "").toLowerCase();
  const apiStyle = options?.apiStyle;

  if (m) {
    // 1. Explicit context-length suffix in model ID (e.g. moonshot-v1-32k, qwen2.5-1m)
    const explicit = parseExplicitModelContextSuffix(m);
    if (explicit !== undefined) {
      return explicit;
    }

    // 2. Google Gemini / Gemma
    if (/gemini-1\.5-pro/.test(m)) return 2_097_152;
    if (/gemini-(?:1\.5-flash|[2-9])/.test(m)) return 1_048_576;
    if (/gemma-[3-9]/.test(m)) return 128_000;
    if (/gemma-2/.test(m)) return 8_192;

    // 3. OpenAI GPT / o-series
    if (/(?:^|\/)gpt-[6-9]/.test(m)) return 1_050_000;
    if (/(?:^|\/)gpt-4\.1/.test(m)) return 1_047_576;
    if (/(?:^|\/)gpt-5\.[4-9]/.test(m)) return 1_000_000;
    if (/(?:^|\/)gpt-5/.test(m)) return 400_000;
    if (/(?:^|\/)o[134](?:$|[-.])/.test(m)) return 200_000;
    if (/(?:^|\/)(?:gpt-4o|gpt-4-turbo|chatgpt-4o)/.test(m)) return 128_000;
    if (/(?:^|\/)gpt-3\.5/.test(m)) return 16_385;

    // 4. Anthropic Claude (supports both `-` and `.` version separators like `4-6` and `4.6`)
    if (
      /claude-(?:opus|sonnet|haiku|fable|mythos)-[5-9]/.test(m) ||
      /claude-[5-9]/.test(m) ||
      /claude-(?:opus|sonnet|haiku|fable)-4[.-][6-9]/.test(m) ||
      /claude-4[.-][6-9]/.test(m)
    ) {
      return 1_000_000;
    }
    if (/claude-/.test(m)) return 200_000;

    // 5. DeepSeek (V4 / V4.1 / Flash / Pro generation = 1M; V3 / R1 / legacy chat & reasoner = 128k)
    if (m.includes("deepseek") || url.includes("deepseek")) {
      if (/(?:^|[-_/.])(?:v[4-9]|flash|vlash)(?:$|[-_/.0-9])/.test(m)) {
        return 1_000_000;
      }
      return 128_000;
    }

    // 6. Alibaba Qwen
    if (/qwen-?long|qwen-?[4-9]|qwen-?3\.[5-9]/.test(m)) return 1_000_000;
    if (/qwen-?3/.test(m)) {
      if (/(?:max|coder|plus|235b|480b)/.test(m)) return 262_144;
      return 131_072;
    }
    if (/qwen-?2\.5/.test(m)) return 131_072;

    // 7. Moonshot / Kimi
    if (/kimi-?k[3-9]/.test(m)) return 1_048_576;
    if (/kimi-?k2\.[5-9]|kimi-?k2-thinking/.test(m)) return 262_144;
    if (/kimi-?k2|moonshot/.test(m)) return 131_072;

    // 8. Zhipu / Z.ai GLM
    if (/glm-?4-long|glm-?5\.[2-9]|glm-?[6-9]/.test(m)) return 1_000_000;
    if (/glm-?5|glm-?4\.[5-9]/.test(m)) return 200_000;
    if (/glm-?4/.test(m)) return 128_000;

    // 9. xAI Grok
    if (/grok-?4-fast|grok-?4\.2/.test(m)) return 2_000_000;
    if (/grok-?4\.[6-9]|grok-?[5-9]/.test(m)) return 500_000;
    if (/grok-?4/.test(m)) return 256_000;
    if (/grok-?3/.test(m)) return 131_072;

    // 10. Meta Llama
    if (/llama-?4[-_.]?scout/.test(m)) return 10_000_000;
    if (/llama-?4/.test(m)) return 1_000_000;
    if (/llama-?3\.[1-9]/.test(m)) return 131_072;
    if (/llama-?3(?![.])/.test(m)) return 8_192;

    // 11. Mistral & MiniMax
    if (/mistral-large-?3|codestral|devstral/.test(m)) return 256_000;
    if (/minimax-?m1/.test(m)) return 1_000_000;
    if (/minimax-?m2/.test(m)) return 200_000;
  }

  if (apiStyle === "google") return 1_048_576;
  if (apiStyle === "claude") return 200_000;
  if (url.includes("openrouter")) return 200_000;
  return 128_000;
}

/**
 * Resolves the active prompt context budget: defaults to the model's full supported
 * `contextWindow` unless the user explicitly sets a custom cap (`maxContextTokens >= 2048`).
 */
export function resolveEffectiveContextTokens(
  maxContextTokens: number | undefined,
  modelContextWindow: number,
): number {
  const modelMax =
    Number.isFinite(modelContextWindow) && modelContextWindow >= 2048
      ? Math.round(modelContextWindow)
      : 128_000;
  if (typeof maxContextTokens === "number" && Number.isFinite(maxContextTokens) && maxContextTokens >= 2048) {
    return Math.round(maxContextTokens);
  }
  return modelMax;
}

export function isLikelyEmbeddingModel(model: string): boolean {
  const m = model.trim().toLowerCase();
  return (
    m.includes("embed") ||
    /(?:^|\/)(?:bge-|e5-|gte-|jina-embeddings|voyage-)/.test(m)
  );
}

/**
 * Returns true when a model ID identifies a dedicated image-generation model
 * (e.g., `gpt-image-1.5`, `dall-e-3`, `imagen-4.0-generate-001`, `gemini-2.5-flash-image`,
 * `nano-banana`, `flux-*`, `sdxl-*`).
 */
export function isDedicatedImageGenerationModel(model: string): boolean {
  const m = model.trim().toLowerCase();
  if (!m) return false;
  return (
    /(?:^|[-/])gpt-image(?:[-.]|$)/.test(m) ||
    /(?:^|[-/])dall-e(?:[-.]|$)/.test(m) ||
    /(?:^|[-/])imagen(?:[-.]|$)/.test(m) ||
    /(?:^|[-/])flux(?:[-.]|$)/.test(m) ||
    /(?:^|[-/])sdxl(?:[-.]|$)/.test(m) ||
    m.includes("stable-diffusion") ||
    m.includes("image-generation") ||
    m.includes("image-preview") ||
    m.includes("flash-image") ||
    m.includes("pro-image") ||
    /(?:^|[-/])gemini-[^/]*-image(?:[-.]|$)/.test(m) ||
    m.includes("nano-banana") ||
    /(?:^|[-/])banana(?:[-.]|$)/.test(m) ||
    /(?:^|[-/])seedream(?:[-.]|$)/.test(m) ||
    /(?:^|[-/])recraft(?:[-.]|$)/.test(m) ||
    /(?:^|[-/])ideogram(?:[-.]|$)/.test(m)
  );
}

/**
 * Returns true when a model can generate images either natively/directly (dedicated image model
 * or `supportsImageOutput`) or through a built-in server-side `image_generation` tool.
 */
export function isModelImageGenerationCapable(
  model: string,
  caps: ModelCapabilities,
): boolean {
  if (caps.isEmbeddingModel) return false;
  if (caps.supportsImageOutput) return true;
  if (caps.nativeServerTools?.includes("image_generation")) return true;
  return isDedicatedImageGenerationModel(model);
}

/**
 * Returns true when a model is a lightweight, low-latency / low-cost tier suitable for
 * Fast / Cheap routing (Flash, Lite, Mini, Nano, Haiku, DeepSeek-Chat, small local models).
 */
export function isFastLightweightModel(
  model: string,
  caps?: ModelCapabilities,
): boolean {
  if (caps?.isEmbeddingModel) return false;
  if (isDedicatedImageGenerationModel(model)) return false;
  const m = model.trim().toLowerCase();
  if (!m) return false;
  if (
    /(?:^|[-/_.])(?:flash|lite|mini|nano|haiku|instant|fast|small|turbo|luna|deepseek-chat)(?:$|[-/_.])/.test(
      m,
    )
  ) {
    return true;
  }
  if (typeof caps?.inputCostPer1M === "number" && caps.inputCostPer1M <= 0.85) {
    return true;
  }
  return false;
}

export function resolveApiStyle(
  category: ProviderCategory,
  preferredStyle?: ApiWireStyle,
): ApiWireStyle {
  if (category === "openai") return "openai";
  if (category === "claude") return "claude";
  if (category === "google") return "google";
  return preferredStyle === "claude" ? "claude" : "openai";
}

/**
 * Infers capabilities (tool calling enabled across all categories, reasoning effort options,
 * multimodal support, embedding detection, and approximate token pricing) from category,
 * wire style, and model ID, then applies any user-configured capability overrides (FR-1.1).
 */
export function resolveModelCapabilities(
  category: ProviderCategory,
  apiStyle: ApiWireStyle,
  model: string,
  reasoningEffortsOverride?: ReasoningEffort[],
  baseUrl?: string,
  capabilitiesOverride?: ModelCapabilityOverrides,
  apiContextWindow?: number,
): ModelCapabilities {
  const m = model.trim().toLowerCase();
  const url = (baseUrl ?? "").toLowerCase();
  const detectedEmbedding = isLikelyEmbeddingModel(m);
  let caps: ModelCapabilities;

  if (detectedEmbedding) {
    caps = {
      contextWindow: 8_192,
      supportsVision: false,
      supportsImageOutput: false,
      supportsTools: false,
      nativeServerTools: [],
      isEmbeddingModel: true,
      thinkingStrategy: "none",
      reasoningEfforts: [],
      inputCostPer1M: m.includes("text-embedding-3-small")
        ? 0.02
        : m.includes("text-embedding-3-large")
          ? 0.13
          : undefined,
      outputCostPer1M: 0,
    };
  } else if (apiStyle === "claude") {
    const isGen5Plus =
      /claude-(?:opus|sonnet|haiku|fable|mythos)-[5-9]/.test(m) || /claude-[5-9]/.test(m);
    const isAdaptive =
      isGen5Plus ||
      /claude-(?:opus|sonnet|haiku|fable)-(?:4-[6-9])/.test(m) ||
      /claude-4\.[6-9]/.test(m);
    const isManualThinking =
      !isAdaptive &&
      (/claude-3-7/.test(m) ||
        /claude-(?:opus|sonnet|haiku)-4(?:[-.]|$)/.test(m) ||
        /claude-4/.test(m));
    const isDeepSeekClaudeCompat =
      category === "other" &&
      !isAdaptive &&
      !isManualThinking &&
      (url.includes("deepseek") || /(?:^|\/)deepseek/.test(m));
    const isDeepSeekClaudeReasonerOnly =
      isDeepSeekClaudeCompat &&
      (m.includes("reasoner") || /(?:^|[-_/.:])r1(?:$|[-_/.:])/.test(m));
    const isOtherClaudeCompatReasoning =
      category === "other" &&
      !isAdaptive &&
      !isManualThinking &&
      !isDeepSeekClaudeCompat &&
      /(?:kimi-?k(?:2\.[5-9]|2-thinking|[3-9])|glm-?(?:4\.[5-9]|[5-9]|z1)|minimax-?m[1-9]|qwen-?[3-9]|qwq|(?:^|[-_/:])(?:thinking|reasoner|reasoning|r1)(?:$|[-_/:.]))/.test(
        m,
      );
    const isOpus = m.includes("opus");
    const isFable = m.includes("fable") || m.includes("mythos");
    const isHaiku = m.includes("haiku");
    const isAlwaysOnThinking = isGen5Plus && (isOpus || isFable);
    const isOfficialClaude = category === "claude";
    const supportsFullClaudeServerTools =
      isOfficialClaude && (isGen5Plus || isAdaptive || isManualThinking);
    const supportsBasicClaudeWebSearch =
      isOfficialClaude &&
      !supportsFullClaudeServerTools &&
      /claude-3-5-(?:sonnet|haiku)/.test(m);
    const claudeNativeTools: NativeServerToolKind[] = supportsFullClaudeServerTools
      ? ["web_search", "web_fetch", "code_execution"]
      : supportsBasicClaudeWebSearch
        ? ["web_search"]
        : [];

    caps = {
      contextWindow: inferModelFamilyContextWindow(m, { category, apiStyle, baseUrl }),
      supportsVision: true,
      supportsImageOutput: false,
      supportsTools: true,
      supportsNativePdf: true,
      pdfUploadStrategy: "claude-files",
      nativeServerTools: claudeNativeTools,
      isEmbeddingModel: false,
      thinkingStrategy:
        isAdaptive || isDeepSeekClaudeCompat || isOtherClaudeCompatReasoning
          ? "anthropic-adaptive"
          : isManualThinking
            ? "anthropic-budget"
            : "none",
      reasoningEfforts: isAlwaysOnThinking
        ? ["low", "medium", "high", "xhigh", "max"]
        : isGen5Plus
          ? isHaiku
            ? ["off", "low", "medium", "high"]
            : ["off", "low", "medium", "high", "xhigh", "max"]
          : isAdaptive
            ? isOpus
              ? ["off", "low", "medium", "high", "max"]
              : ["off", "low", "medium", "high"]
            : isManualThinking
              ? ["off", "low", "medium", "high"]
              : isDeepSeekClaudeCompat
                ? isDeepSeekClaudeReasonerOnly
                  ? ["low", "high", "max"]
                  : ["off", "low", "high", "max"]
                : isOtherClaudeCompatReasoning
                  ? ["off", "low", "medium", "high"]
                  : [],
      defaultReasoningEffort: isAdaptive || isManualThinking
        ? isGen5Plus && !isOpus && !isHaiku && !isFable
          ? "high"
          : "medium"
        : isDeepSeekClaudeCompat
          ? /(?:^|\/)deepseek-chat(?:$|[-_:])/.test(m)
            ? "off"
            : "high"
          : isOtherClaudeCompatReasoning
            ? "medium"
            : undefined,
      inputCostPer1M: isGen5Plus
        ? isOpus
          ? 4
          : isHaiku
            ? 0.1
            : 2
        : isOpus
          ? 15
          : isHaiku
            ? 0.8
            : 3,
      outputCostPer1M: isGen5Plus
        ? isOpus
          ? 20
          : isHaiku
            ? 0.5
            : 10
        : isOpus
          ? 75
          : isHaiku
            ? 4
            : 15,
    };
  } else if (apiStyle === "google") {
    const isGen4Plus = /gemini-[4-9]/.test(m);
    const isGen3 = /gemini-3/.test(m);
    const isGen25 = /gemini-2\.5/.test(m);
    const isGen20 = /gemini-2\.0/.test(m);
    const isFlash = m.includes("flash");
    const isLite = m.includes("lite");
    const isGen3Minimal =
      isGen3 &&
      (isLite || /gemini-3(?:\.0)?-flash/.test(m) || /gemini-3\.6-flash/.test(m));
    const isGen3ProOnlyLowHigh = /gemini-3(?:\.0)?-pro/.test(m);
    const isImageModel = m.includes("image") || m.includes("banana") || /\bimagen\b/.test(m);
    const isNonToolGoogleModel = isImageModel || /\baqa\b/.test(m);
    const googleNativeTools: NativeServerToolKind[] =
      category === "google" && !isNonToolGoogleModel
        ? isGen4Plus || isGen3 || isGen25
          ? ["google_search", "url_context", "code_execution"]
          : isGen20
            ? ["google_search", "code_execution"]
            : []
        : [];

    caps = {
      contextWindow: inferModelFamilyContextWindow(m, { category, apiStyle, baseUrl }),
      supportsVision: true,
      supportsImageOutput: isImageModel,
      supportsTools: !isNonToolGoogleModel,
      supportsNativePdf: !isImageModel && !isNonToolGoogleModel,
      pdfUploadStrategy: !isImageModel && !isNonToolGoogleModel ? "gemini-files" : "none",
      nativeServerTools: googleNativeTools,
      isEmbeddingModel: false,
      thinkingStrategy: isGen4Plus || isGen3 ? "gemini-level" : isGen25 ? "gemini-budget" : "none",
      reasoningEfforts: isGen4Plus
        ? ["low", "medium", "high"]
        : isGen3
          ? isGen3Minimal
            ? ["minimal", "low", "medium", "high"]
            : isGen3ProOnlyLowHigh
              ? ["low", "high"]
              : ["low", "medium", "high"]
          : isGen25
            ? isFlash
              ? ["off", "low", "medium", "high"]
              : ["low", "medium", "high"]
            : [],
      defaultReasoningEffort:
        isGen4Plus || isGen3 || isGen25 ? (isLite ? "minimal" : "medium") : undefined,
      inputCostPer1M: isGen4Plus
        ? 2.0
        : isLite
          ? 0.15
          : /gemini-3\.8/.test(m)
            ? 0.75
            : /gemini-3\.6/.test(m)
              ? 1.5
              : isFlash
                ? 0.3
                : 1.25,
      outputCostPer1M: isGen4Plus
        ? 10.0
        : isLite
          ? 0.6
          : /gemini-3\.8/.test(m)
            ? 3.75
            : /gemini-3\.6/.test(m)
              ? 7.5
              : isFlash
                ? 2.5
                : 10,
    };
  } else if (category === "openai") {
    const isGpt6Plus = /^gpt-[6-9]/.test(m);
    const isGpt56Plus = /^gpt-5\.[6-9]/.test(m);
    const isGpt52Plus = /^gpt-5\.[2-9]/.test(m);
    const isGpt51 = /^gpt-5\.1/.test(m);
    const isGpt5 = /^gpt-5/.test(m);
    const isOSeries = /^o[134](?:$|[-.])/.test(m);
    const isAstra = m.includes("astra");
    const isSol = m.includes("sol");
    const isTerra = m.includes("terra");
    const isLuna = m.includes("luna");
    const isMini = m.includes("mini") || m.includes("nano");
    const isSpecializedNonChat =
      /(?:image|dall-e|realtime|audio|transcribe|tts|whisper|moderation|babbage|davinci)/i.test(m);
    const isImageModel = isDedicatedImageGenerationModel(m) || m.includes("image");
    const supportsOpenAiBuiltins =
      !isSpecializedNonChat &&
      (/^(?:gpt-[456789]|o[34](?:$|[-.])|chatgpt-)/.test(m));
    const supportsOpenAiImageTool =
      supportsOpenAiBuiltins && /^(?:gpt-(?:4\.1|4o|5|6|7|8|9)|o3(?:$|[-.]))/.test(m);
    const openAiNativeTools: NativeServerToolKind[] = supportsOpenAiBuiltins
      ? supportsOpenAiImageTool
        ? ["web_search", "code_interpreter", "image_generation"]
        : ["web_search", "code_interpreter"]
      : [];

    caps = {
      contextWindow: inferModelFamilyContextWindow(m, { category, apiStyle, baseUrl }),
      supportsVision: true,
      supportsImageOutput: isImageModel,
      supportsTools: !isSpecializedNonChat && !/^o1-(?:mini|preview)$/i.test(m),
      supportsNativePdf: !isSpecializedNonChat && supportsOpenAiBuiltins,
      pdfUploadStrategy: !isSpecializedNonChat && supportsOpenAiBuiltins ? "openai-files" : "none",
      nativeServerTools: openAiNativeTools,
      isEmbeddingModel: false,
      thinkingStrategy: isGpt6Plus || isGpt5 || isOSeries ? "openai-effort" : "none",
      reasoningEfforts: isGpt6Plus || isGpt56Plus
        ? ["low", "medium", "high", "xhigh", "max"]
        : isGpt52Plus
          ? ["off", "low", "medium", "high", "xhigh"]
          : isGpt51
            ? ["off", "low", "medium", "high"]
            : isGpt5
              ? ["minimal", "low", "medium", "high"]
              : isOSeries
                ? ["low", "medium", "high"]
                : [],
      defaultReasoningEffort: isGpt6Plus || isGpt5 || isOSeries ? "medium" : undefined,
      inputCostPer1M: isGpt6Plus
        ? isAstra
          ? 8
          : isLuna
            ? 0.1
            : isTerra
              ? 1
              : isSol
                ? 2
                : 2
        : isMini
          ? 0.4
          : 2.5,
      outputCostPer1M: isGpt6Plus
        ? isAstra
          ? 40
          : isLuna
            ? 0.5
            : isTerra
              ? 5
              : isSol
                ? 10
                : 10
        : isMini
          ? 1.6
          : 10,
    };
  } else {
    // category === "other" with apiStyle === "openai" (DeepSeek, OpenRouter, xAI, Qwen, Kimi, GLM, MiniMax, Groq, Ollama, custom)
    const isOpenRouter = url.includes("openrouter");
    const isDeepSeek =
      !isOpenRouter && (url.includes("deepseek") || /(?:^|\/)deepseek/.test(m));
    const isDeepSeekReasonerOnly =
      isDeepSeek && (m.includes("reasoner") || /(?:^|[-_/.:])r1(?:$|[-_/.:])/.test(m));
    const isDeepSeekLegacyChat = isDeepSeek && /(?:^|\/)deepseek-chat(?:$|[-_:])/.test(m);

    const isImageOther = isDedicatedImageGenerationModel(m) || m.includes("image");
    const isNonToolOther =
      isImageOther ||
      /(?:^|[-/])(?:whisper|tts|dall-e|imagen|moderation|babbage|davinci|ada-002|transcribe|sora)/i.test(
        m,
      );

    const isDeepSeekReasoningCapable = isDeepSeek && !isNonToolOther;
    const isOpenRouterReasoning =
      isOpenRouter &&
      !isNonToolOther &&
      /(?:claude-(?:3[.-]7|[4-9])|claude-(?:opus|sonnet|haiku|fable|mythos)-(?:3[.-]7|[4-9])|gpt-[5-9]|(?:^|\/)o[134](?:$|[-.])|gpt-oss|gemini-(?:2\.5|[3-9])|deepseek-(?:r1|reasoner|v3\.[1-9]|v[4-9]|flash|vlash|chat)|grok-(?:3-mini|[4-9])|qwq|qwen-?[3-9]|qwen-?(?:plus|max|flash|long)|kimi-?k(?:2\.[5-9]|2-thinking|[3-9])|glm-?(?:4\.[5-9]|[5-9]|z1)|minimax-?m[1-9]|magistral|doubao-?seed|seed-?thinking|(?:^|[-_/:])(?:r1|thinking|reasoner|reasoning)(?:$|[-_/:.]))/.test(
        m,
      );
    const isGenericReasoning =
      !isDeepSeek &&
      !isOpenRouter &&
      !isNonToolOther &&
      /(?:(?:^|\/)(?:gpt-[5-9]|o[134](?:$|[-.])|gpt-oss|claude-(?:3[.-]7|[4-9])|claude-(?:opus|sonnet|haiku|fable|mythos)-(?:3[.-]7|[4-9])|gemini-(?:2\.5|[3-9])|grok-(?:3-mini|[4-9])|qwq|qwen-?[3-9]|qwen-?(?:plus|max|flash)|kimi-?k(?:2\.[5-9]|2-thinking|[3-9])|glm-?(?:4\.[5-9]|[5-9]|z1)|minimax-?m[1-9]|magistral|doubao-?seed|seed-?thinking)|(?:^|[-_/:])(?:r1|thinking|reasoner|reasoning|cot)(?:$|[-_/:.]))/.test(
        m,
      );
    const isGenericExtendedEffort =
      isGenericReasoning &&
      /(?:^|\/)(?:gpt-[6-9]|gpt-5\.[6-9]|claude-(?:opus|sonnet|fable|mythos)-[5-9]|claude-[5-9])/.test(
        m,
      );

    const inferredOtherContextWindow = inferModelFamilyContextWindow(m, {
      category,
      apiStyle,
      baseUrl,
    });
    const isDeepSeekVision =
      isDeepSeek && /(?:^|[-_/.])(?:flash|vlash|vl\d*|vision)(?:$|[-_/.0-9])/.test(m);

    caps = {
      contextWindow: inferredOtherContextWindow,
      supportsVision: !isDeepSeek || isDeepSeekVision,
      supportsImageOutput: isImageOther,
      supportsTools: !isNonToolOther,
      supportsNativePdf: false,
      pdfUploadStrategy: "none",
      nativeServerTools: [],
      isEmbeddingModel: false,
      thinkingStrategy: isDeepSeekReasoningCapable
        ? "deepseek-reasoner"
        : isOpenRouterReasoning
          ? "openrouter-reasoning"
          : isGenericReasoning
            ? "openai-effort"
            : "none",
      reasoningEfforts: isDeepSeekReasoningCapable
        ? isDeepSeekReasonerOnly
          ? ["low", "high", "max"]
          : ["off", "low", "high", "max"]
        : isOpenRouterReasoning
          ? ["off", "low", "medium", "high", "xhigh"]
          : isGenericExtendedEffort
            ? ["off", "low", "medium", "high", "xhigh", "max"]
            : isGenericReasoning
              ? ["off", "low", "medium", "high"]
              : [],
      defaultReasoningEffort: isDeepSeekReasoningCapable
        ? isDeepSeekLegacyChat
          ? "off"
          : "high"
        : isOpenRouterReasoning || isGenericReasoning
          ? "medium"
          : undefined,
      inputCostPer1M: isDeepSeek ? (isDeepSeekReasonerOnly ? 0.55 : 0.27) : undefined,
      outputCostPer1M: isDeepSeek ? (isDeepSeekReasonerOnly ? 2.19 : 1.1) : undefined,
    };
  }

  const sanitizedApiContextWindow = sanitizeContextWindowValue(apiContextWindow);
  if (sanitizedApiContextWindow !== undefined) {
    caps = {
      ...caps,
      contextWindow: sanitizedApiContextWindow,
    };
  }

  if (capabilitiesOverride) {
    caps = {
      ...caps,
      ...(typeof capabilitiesOverride.contextWindow === "number" &&
      capabilitiesOverride.contextWindow >= 2048
        ? { contextWindow: Math.round(capabilitiesOverride.contextWindow) }
        : {}),
      ...(typeof capabilitiesOverride.supportsVision === "boolean"
        ? { supportsVision: capabilitiesOverride.supportsVision }
        : {}),
      ...(typeof capabilitiesOverride.supportsImageOutput === "boolean"
        ? { supportsImageOutput: capabilitiesOverride.supportsImageOutput }
        : {}),
      ...(typeof capabilitiesOverride.supportsTools === "boolean"
        ? { supportsTools: capabilitiesOverride.supportsTools }
        : {}),
      ...(typeof capabilitiesOverride.isEmbeddingModel === "boolean"
        ? { isEmbeddingModel: capabilitiesOverride.isEmbeddingModel }
        : {}),
    };
  }

  if (reasoningEffortsOverride && reasoningEffortsOverride.length > 0) {
    const fallbackStrategy =
      caps.thinkingStrategy !== "none"
        ? caps.thinkingStrategy
        : apiStyle === "claude"
          ? "anthropic-adaptive"
          : apiStyle === "google"
            ? "gemini-level"
            : url.includes("openrouter")
              ? "openrouter-reasoning"
              : url.includes("deepseek") || /(?:^|\/)deepseek/.test(m)
                ? "deepseek-reasoner"
                : "openai-effort";
    caps = {
      ...caps,
      thinkingStrategy: fallbackStrategy,
      reasoningEfforts: reasoningEffortsOverride,
      defaultReasoningEffort: caps.defaultReasoningEffort ?? reasoningEffortsOverride[0],
    };
  }

  return caps;
}

export interface UsageCacheBreakdown {
  apiStyle?: ApiWireStyle;
  category?: ProviderCategory;
  model?: string;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/**
 * Estimates USD turn cost from model pricing, applying provider-accurate cache-read discounts
 * and cache-write multipliers when prompt/context caching tokens are reported (FR-10.4).
 *
 * Expects `inputTokens` to represent total prompt tokens processed (including cached tokens).
 */
export function estimateUsageCostUsd(
  caps: ModelCapabilities,
  inputTokens: number,
  outputTokens: number,
  cacheUsage?: UsageCacheBreakdown,
): number | undefined {
  if (typeof caps.inputCostPer1M !== "number" || typeof caps.outputCostPer1M !== "number") {
    return undefined;
  }

  const totalInput = Math.max(0, inputTokens);
  const totalOutput = Math.max(0, outputTokens);
  const rawCacheRead = Math.max(0, cacheUsage?.cacheReadTokens ?? 0);
  const rawCacheWrite = Math.max(0, cacheUsage?.cacheWriteTokens ?? 0);

  // Clamp cache sub-counts so they never exceed totalInput even if an upstream reports odd totals
  const cacheRead = Math.min(totalInput, rawCacheRead);
  const cacheWrite = Math.min(Math.max(0, totalInput - cacheRead), rawCacheWrite);
  const uncachedInput = Math.max(0, totalInput - cacheRead - cacheWrite);

  const apiStyle = cacheUsage?.apiStyle;
  const category = cacheUsage?.category;
  const lowerModel = (cacheUsage?.model ?? "").toLowerCase();

  let cacheReadMultiplier = 0.25;
  let cacheWriteMultiplier = 1.0;

  if (apiStyle === "claude" || category === "claude") {
    // Anthropic ephemeral 5-minute prompt cache: 0.10x read (90% off), 1.25x write
    cacheReadMultiplier = 0.1;
    cacheWriteMultiplier = 1.25;
  } else if (apiStyle === "google" || category === "google") {
    // Gemini 2.5 / 3.x / 4.x implicit & explicit context caching: 0.10x read (90% off), no write surcharge
    cacheReadMultiplier = 0.1;
    cacheWriteMultiplier = 1.0;
  } else if (category === "openai") {
    // OpenAI GPT-5 / GPT-6+: 0.10x read (90% off); GPT-4.1 / GPT-4o / o-series: 0.25x read (75% off)
    cacheReadMultiplier = /^gpt-[5-9]/.test(lowerModel) ? 0.1 : 0.25;
    cacheWriteMultiplier = 1.0;
  } else if (lowerModel.startsWith("deepseek")) {
    // DeepSeek context cache hit: 0.10x read (90% off)
    cacheReadMultiplier = 0.1;
    cacheWriteMultiplier = 1.0;
  }

  const effectiveInputTokens =
    uncachedInput + cacheRead * cacheReadMultiplier + cacheWrite * cacheWriteMultiplier;
  const cost =
    (effectiveInputTokens / 1_000_000) * caps.inputCostPer1M +
    (totalOutput / 1_000_000) * caps.outputCostPer1M;
  return Number(cost.toFixed(6));
}

/**
 * Generates a deterministic, opaque, secret-free cache routing key (<= 64 ASCII chars)
 * using dual 32-bit FNV-1a hashes so OpenAI `prompt_cache_key` and Gemini cache display names
 * never expose paper titles, Zotero item keys, or API credentials (FR-10.2, NFR-6).
 */
export function buildPromptCacheKey(seed: string, prefix = "prism-v1"): string {
  const input = seed.trim();
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i & 0xff) << 8);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `${prefix}-${hex1}${hex2}`.slice(0, 64);
}

/**
 * Returns true when a Google Gemini model supports explicit `POST /v1beta/cachedContents`
 * resources (Gemini 2.5 and Gemini 3.x chat models). Gemini 4 models use automatic implicit
 * caching only and explicitly disallow `cachedContents`.
 */
export function supportsGeminiExplicitCaching(model: string): boolean {
  const m = model.trim().toLowerCase().replace(/^models\//, "");
  if (!m) return false;
  if (/^gemini-[4-9]/.test(m)) return false;
  if (/(?:image|banana|imagen|embed|aqa|tts|live|audio)/i.test(m)) return false;
  return /^gemini-(?:2\.5|3(?:\.\d+)?)/.test(m);
}

export function normalizeBaseUrl(baseUrl: string, category: ProviderCategory): string {
  // Official first-party categories always target their official API endpoint.
  // Users who need a custom gateway/proxy select "Others" (OpenAI-style or Claude-style).
  if (category !== "other") {
    return PROVIDER_CATEGORY_PRESETS[category].defaultBaseUrl;
  }
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return trimmed || PROVIDER_CATEGORY_PRESETS.other.defaultBaseUrl;
}

/**
 * Returns true when an endpoint targets a local / LAN offline-capable server
 * (e.g., Ollama, LM Studio, vLLM on localhost, 127.0.0.1, ::1, *.local, or RFC1918 LAN) (`NFR-3`).
 */
export function isLocalEndpointUrl(baseUrl: string): boolean {
  const trimmed = baseUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local") ||
      host.endsWith(".localhost")
    ) {
      return true;
    }
    if (/^127\.\d+\.\d+\.\d+$/.test(host)) return true;
    if (/^10\.\d+\.\d+\.\d+$/.test(host)) return true;
    if (/^192\.168\.\d+\.\d+$/.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(host)) return true;
    return false;
  } catch {
    return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(trimmed);
  }
}

export const MAX_RECENT_FETCHED_MODELS = 5;

export interface FetchedModelEntry {
  id: string;
  /** Release timestamp in Unix milliseconds when supplied by the provider API */
  createdAtMs?: number;
}

/**
 * Normalizes provider-supplied creation/release timestamps (`created` Unix seconds/ms,
 * `created_at` / `createTime` / `modified_at` ISO strings) into Unix milliseconds.
 */
export function parseModelReleaseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    // Unix seconds (< 1e12) vs Unix milliseconds (>= 1e12)
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (/^\d{9,13}$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

/**
 * Ranks live-fetched model IDs so flagship SOTA chat/reasoning models appear first,
 * followed by current-gen models, embeddings, and legacy models.
 */
export function sortModelsBySotaPriority(
  models: string[],
  category?: ProviderCategory,
): string[] {
  const presetOrder = category ? PROVIDER_CATEGORY_PRESETS[category].suggestedModels : [];
  const presetRank = new Map<string, number>();
  presetOrder.forEach((m, idx) => presetRank.set(m.toLowerCase(), idx));

  const scoreModel = (id: string): number => {
    const lower = id.toLowerCase();
    const exactPreset = presetRank.get(lower);
    if (typeof exactPreset === "number") {
      return 1000 - exactPreset * 10;
    }

    // Demote legacy / non-chat utility artifacts
    if (
      /(whisper|tts|dall-e|gpt-image|imagen|moderation|babbage|davinci|ada-002|audio-preview|realtime)/i.test(
        lower,
      )
    ) {
      return -200;
    }
    if (/(embed|embedding|bge-|nomic-embed)/i.test(lower)) {
      return 50;
    }

    // Prioritize flagship frontier generations dynamically
    let score = 200;
    const versionMatch = lower.match(/(?:gpt|gemini|claude|deepseek|qwen|llama)[-_a-z]*?(\d+(?:\.\d+)?)/);
    if (versionMatch?.[1]) {
      score += Math.min(400, Math.round(parseFloat(versionMatch[1]) * 45));
    }
    if (/(opus|pro|astra|sol|argon|reasoner|o3|o4|sonnet-5|sonnet-4|r1)/i.test(lower)) {
      score += 120;
    } else if (/(flash|mini|haiku|chat|turbo)/i.test(lower)) {
      score += 70;
    }
    // Prefer non-dated aliases over dated snapshots when scores tie
    if (/-\d{4}-\d{2}-\d{2}$|-\d{8}$/.test(lower)) {
      score -= 15;
    }
    return score;
  };

  return [...models].sort((a, b) => {
    const diff = scoreModel(b) - scoreModel(a);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
}

/**
 * Sorts fetched model entries with the most recently released models first.
 * When the endpoint returns real release timestamps (`created`, `created_at`, etc.)
 * that differentiate entries, orders strictly by newest release timestamp first
 * (breaking ties via SOTA generation priority). Otherwise falls back to SOTA generation
 * priority so providers without timestamps (e.g., Google Gemini) still surface their
 * newest generations first.
 */
export function sortModelsByReleaseRecency(
  entries: FetchedModelEntry[],
  category?: ProviderCategory,
): string[] {
  if (entries.length <= 1) {
    return entries.map((e) => e.id);
  }
  const sotaOrder = sortModelsBySotaPriority(
    entries.map((e) => e.id),
    category,
  );
  const sotaRank = new Map<string, number>();
  sotaOrder.forEach((id, idx) => sotaRank.set(id, idx));

  const distinctTimestamps = new Set(
    entries
      .map((e) => e.createdAtMs)
      .filter((ts): ts is number => typeof ts === "number" && Number.isFinite(ts) && ts > 0),
  );

  // Only sort by timestamp when the endpoint supplies meaningful differentiating release timestamps
  if (distinctTimestamps.size < 2) {
    return sotaOrder;
  }

  return [...entries]
    .sort((a, b) => {
      const tsA = a.createdAtMs ?? 0;
      const tsB = b.createdAtMs ?? 0;
      if (tsB !== tsA) {
        return tsB - tsA;
      }
      return (sotaRank.get(a.id) ?? 0) - (sotaRank.get(b.id) ?? 0);
    })
    .map((e) => e.id);
}

/**
 * Sanitizes a user-maintained list of manually added model IDs on a provider profile.
 */
export function sanitizeAddedModels(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, 120);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 50) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Sanitizes a user-maintained list of hidden/removed fetched model IDs on a provider profile.
 */
export function sanitizeHiddenModels(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, 120);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 100) break;
  }
  return out.length > 0 ? out : undefined;
}

export interface ProviderEditorModelsState {
  defaultRecentModels: string[];
  visibleModels: string[];
  availableToAddModels: string[];
  isCustomized: boolean;
}

/**
 * Resolves the curated visible model chips and remaining addable live-fetched models
 * for the Provider Settings editor. Removing a fetched top-5 model hides it without
 * auto-backfilling unwanted older models, and returns it to `availableToAddModels` so
 * it can be re-added at any time.
 */
export function resolveProviderEditorModels(
  liveModels: string[],
  addedModels: string[],
  hiddenModels: string[],
  maxRecentCount = MAX_RECENT_FETCHED_MODELS,
): ProviderEditorModelsState {
  const limit = Math.max(1, Math.round(maxRecentCount));
  const cleanLive: string[] = [];
  const liveSeen = new Set<string>();
  for (const raw of liveModels) {
    const id = raw.trim();
    if (!id || liveSeen.has(id)) continue;
    liveSeen.add(id);
    cleanLive.push(id);
  }

  const defaultRecentModels = cleanLive.slice(0, limit);
  const defaultRecentSet = new Set(defaultRecentModels);
  const hiddenSet = new Set(hiddenModels.map((m) => m.trim()).filter(Boolean));

  const visibleModels: string[] = [];
  const visibleSet = new Set<string>();

  for (const m of defaultRecentModels) {
    if (hiddenSet.has(m)) continue;
    visibleSet.add(m);
    visibleModels.push(m);
  }

  for (const raw of addedModels) {
    const id = raw.trim();
    if (!id || visibleSet.has(id) || hiddenSet.has(id)) continue;
    visibleSet.add(id);
    visibleModels.push(id);
  }

  const availableToAddModels = cleanLive.filter((m) => !visibleSet.has(m));
  const hasEffectiveHidden = defaultRecentModels.some((m) => hiddenSet.has(m));
  const hasEffectiveAdded = addedModels.some((raw) => {
    const id = raw.trim();
    return Boolean(id && !defaultRecentSet.has(id) && !hiddenSet.has(id));
  });

  return {
    defaultRecentModels,
    visibleModels,
    availableToAddModels,
    isCustomized: hasEffectiveHidden || hasEffectiveAdded,
  };
}

export interface ProviderModelCurationState {
  liveModels: string[];
  addedModels: string[];
  hiddenModels: string[];
  currentModel: string;
}

export interface ProviderModelCurationResult {
  addedModels: string[];
  hiddenModels: string[];
  model: string;
}

/**
 * Adds (or un-hides) a model ID in the Provider Settings curated list.
 * Keeps `currentModel` intact unless it is currently empty or `forceSelect` is true.
 */
export function addModelToProviderCuration(
  rawModelId: string,
  state: ProviderModelCurationState,
  options?: { forceSelect?: boolean; maxRecentCount?: number },
): ProviderModelCurationResult {
  const cleaned = rawModelId.trim().slice(0, 120);
  if (!cleaned) {
    return {
      addedModels: state.addedModels,
      hiddenModels: state.hiddenModels,
      model: state.currentModel,
    };
  }

  const limit = Math.max(1, Math.round(options?.maxRecentCount ?? MAX_RECENT_FETCHED_MODELS));
  const defaultRecent = state.liveModels
    .map((m) => m.trim())
    .filter(Boolean)
    .slice(0, limit);

  const nextHidden = state.hiddenModels.filter((m) => m.trim() !== cleaned);
  let nextAdded: string[];
  if (defaultRecent.includes(cleaned)) {
    // Un-hiding restores it directly into the default recent slots without duplicating in addedModels
    nextAdded = state.addedModels.filter((m) => m.trim() !== cleaned);
  } else if (state.addedModels.some((m) => m.trim() === cleaned)) {
    nextAdded = state.addedModels;
  } else {
    nextAdded = [...state.addedModels, cleaned].slice(0, 50);
  }

  const shouldSelect = Boolean(options?.forceSelect) || !state.currentModel.trim();
  return {
    addedModels: nextAdded,
    hiddenModels: nextHidden,
    model: shouldSelect ? cleaned : state.currentModel,
  };
}

/**
 * Removes any visible model ID (either fetched top-5 or user-added) from the curated list.
 * If the removed model was the active `currentModel`, selects the nearest remaining visible model.
 */
export function removeModelFromProviderCuration(
  rawModelId: string,
  state: ProviderModelCurationState,
  options?: { maxRecentCount?: number },
): ProviderModelCurationResult {
  const cleaned = rawModelId.trim();
  if (!cleaned) {
    return {
      addedModels: state.addedModels,
      hiddenModels: state.hiddenModels,
      model: state.currentModel,
    };
  }

  const limit = Math.max(1, Math.round(options?.maxRecentCount ?? MAX_RECENT_FETCHED_MODELS));
  const before = resolveProviderEditorModels(
    state.liveModels,
    state.addedModels,
    state.hiddenModels,
    limit,
  );
  const removedIdx = before.visibleModels.indexOf(cleaned);

  const nextAdded = state.addedModels.filter((m) => m.trim() !== cleaned);
  const shouldHide =
    before.defaultRecentModels.includes(cleaned) &&
    !state.hiddenModels.some((m) => m.trim() === cleaned);
  const nextHidden = shouldHide
    ? [...state.hiddenModels, cleaned].slice(0, 100)
    : state.hiddenModels;

  let nextModel = state.currentModel;
  if (state.currentModel.trim() === cleaned) {
    const after = resolveProviderEditorModels(state.liveModels, nextAdded, nextHidden, limit);
    if (after.visibleModels.length > 0) {
      const fallbackIdx =
        removedIdx >= 0
          ? Math.min(removedIdx, after.visibleModels.length - 1)
          : 0;
      nextModel = after.visibleModels[fallbackIdx] ?? "";
    } else {
      nextModel = "";
    }
  }

  return {
    addedModels: nextAdded,
    hiddenModels: nextHidden,
    model: nextModel,
  };
}

/**
 * Resets provider model curation back to the default latest fetched models.
 */
export function resetProviderModelCuration(
  liveModels: string[],
  currentModel: string,
): ProviderModelCurationResult {
  const cleanFirst = liveModels.map((m) => m.trim()).find(Boolean) ?? "";
  return {
    addedModels: [],
    hiddenModels: [],
    model: currentModel.trim() || cleanFirst,
  };
}

/**
 * Returns the built-in curated model lineup for a provider family (OpenAI, Claude, Google,
 * or matching "Others" endpoint template such as DeepSeek, OpenRouter, Ollama, LM Studio).
 */
export function getPresetModelsForProfile(
  category: ProviderCategory,
  apiStyle: ApiWireStyle,
  baseUrl?: string,
): string[] {
  if (category !== "other") {
    return PROVIDER_CATEGORY_PRESETS[category].suggestedModels;
  }
  const normalizedUrl = (baseUrl ?? "").trim().toLowerCase();
  const matchedTemplate = OTHER_ENDPOINT_TEMPLATES.find((tpl) =>
    normalizedUrl.includes(tpl.baseUrl.replace(/^https?:\/\//, "").toLowerCase()),
  );
  if (matchedTemplate) {
    return matchedTemplate.suggestedModels;
  }
  if (apiStyle === "claude") {
    return PROVIDER_CATEGORY_PRESETS.claude.suggestedModels;
  }
  return PROVIDER_CATEGORY_PRESETS.other.suggestedModels;
}

/**
 * Resolves the selectable chat models shown for a provider family inside the sidebar model
 * selector popover. Presents at most the 5 most recently released live-fetched chat models
 * plus any additional models explicitly added by the user in Settings (`profile.addedModels`).
 * Never injects unfetched or hardcoded preset model names.
 */
export function resolveSelectorModelsForProfile(
  profile: {
    category: ProviderCategory;
    apiStyle: ApiWireStyle;
    baseUrl?: string;
    model: string;
    addedModels?: string[];
    hiddenModels?: string[];
  },
  liveModels?: string[],
  maxRecentCount = MAX_RECENT_FETCHED_MODELS,
): string[] {
  const limit = Math.max(1, Math.round(maxRecentCount));
  const hiddenSet = new Set(
    (profile.hiddenModels ?? []).map((m) => m.trim()).filter(Boolean),
  );
  const seen = new Set<string>();
  const out: string[] = [];

  if (Array.isArray(liveModels) && liveModels.length > 0) {
    const liveSeen = new Set<string>();
    let recentConsidered = 0;
    for (const raw of liveModels) {
      const id = raw.trim();
      if (!id || liveSeen.has(id) || isLikelyEmbeddingModel(id)) {
        continue;
      }
      liveSeen.add(id);
      recentConsidered += 1;
      if (!hiddenSet.has(id)) {
        seen.add(id);
        out.push(id);
      }
      if (recentConsidered >= limit) {
        break;
      }
    }
  }

  if (Array.isArray(profile.addedModels) && profile.addedModels.length > 0) {
    for (const raw of profile.addedModels) {
      const id = raw.trim();
      if (!id || seen.has(id) || hiddenSet.has(id) || isLikelyEmbeddingModel(id)) {
        continue;
      }
      seen.add(id);
      out.push(id);
    }
  }

  return out;
}
