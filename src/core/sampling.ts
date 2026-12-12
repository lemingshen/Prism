/**
 * Pure TypeScript Sampling Parameter Sanitization & Provider-Aware Safety Guards (Epic 50: FR-50.1).
 *
 * Ensures optional `temperature`, `top_p`, and `maxOutputTokens` overrides behave cleanly across
 * OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter, and custom/local endpoints:
 * - Automatically omits `temperature` / `top_p` whenever an active reasoning/thinking mode forbids
 *   or rejects sampling parameters (Anthropic extended/adaptive thinking, OpenAI o-series / GPT-5+
 *   reasoning, DeepSeek thinking mode, Gemini thinking modes, OpenRouter reasoning on those families).
 * - Resolves Anthropic's mutual-exclusion constraint (`temperature` and `top_p` cannot both be set)
 *   and `[0, 1]` temperature range safely.
 * - Classifies upstream HTTP 400 sampling rejections for transparent single-field retry without
 *   failing the user's chat turn.
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import type {
  ApiWireStyle,
  ModelCapabilities,
  ProviderProfile,
  ReasoningEffort,
  SamplingParameters,
  SamplingPresetId,
} from "./types";

export const SAMPLING_TEMPERATURE_MIN = 0;
export const SAMPLING_TEMPERATURE_MAX = 2;
export const SAMPLING_TOP_P_MIN = 0;
export const SAMPLING_TOP_P_MAX = 1;
export const SAMPLING_MAX_OUTPUT_MIN = 64;
export const SAMPLING_MAX_OUTPUT_MAX = 256_000;

export const SAMPLING_PRESET_TEMPERATURES: Readonly<
  Record<Exclude<SamplingPresetId, "default">, number>
> = {
  precise: 0.1,
  balanced: 0.7,
  creative: 1.0,
};

export type SamplingFieldName = "temperature" | "topP" | "maxOutputTokens";

export type SamplingBypassReason =
  | "anthropic_thinking"
  | "openai_reasoning"
  | "deepseek_thinking"
  | "gemini_thinking"
  | "openrouter_reasoning";

export interface ResolvedSamplingDecision {
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  /** True when active reasoning/thinking mode automatically bypassed configured `temperature`/`topP`. */
  samplingBypassedByReasoning: boolean;
  /** True when the active model/reasoning state would bypass sampling if any were configured. */
  reasoningDisablesSampling: boolean;
  bypassReason?: SamplingBypassReason;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseFiniteNumber(raw: unknown): number | undefined {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : undefined;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function sanitizeTemperature(raw: unknown): number | undefined {
  const n = parseFiniteNumber(raw);
  if (n === undefined) return undefined;
  const clamped = Math.max(SAMPLING_TEMPERATURE_MIN, Math.min(SAMPLING_TEMPERATURE_MAX, n));
  return round2(clamped);
}

export function sanitizeTopP(raw: unknown): number | undefined {
  const n = parseFiniteNumber(raw);
  if (n === undefined) return undefined;
  const clamped = Math.max(SAMPLING_TOP_P_MIN, Math.min(SAMPLING_TOP_P_MAX, n));
  return round2(clamped);
}

export function sanitizeMaxOutputTokens(raw: unknown): number | undefined {
  const n = parseFiniteNumber(raw);
  if (n === undefined || n <= 0) return undefined;
  return Math.round(Math.max(SAMPLING_MAX_OUTPUT_MIN, Math.min(SAMPLING_MAX_OUTPUT_MAX, n)));
}

export function sanitizeSamplingParameters(raw: unknown): SamplingParameters | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const temperature = sanitizeTemperature(obj.temperature);
  const topP = sanitizeTopP(obj.topP ?? obj.top_p);
  const maxOutputTokens = sanitizeMaxOutputTokens(obj.maxOutputTokens ?? obj.max_output_tokens);
  if (temperature === undefined && topP === undefined && maxOutputTokens === undefined) {
    return undefined;
  }
  return {
    ...(temperature !== undefined ? { temperature } : {}),
    ...(topP !== undefined ? { topP } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
  };
}

export function samplingPresetToParameters(
  preset: SamplingPresetId,
): SamplingParameters | undefined {
  if (preset === "default") return undefined;
  return { temperature: SAMPLING_PRESET_TEMPERATURES[preset] };
}

export function samplingParametersToPresetId(
  sampling?: SamplingParameters,
): SamplingPresetId {
  if (!sampling || typeof sampling.temperature !== "number") return "default";
  const t = Math.round(sampling.temperature * 100) / 100;
  if (t === SAMPLING_PRESET_TEMPERATURES.precise) return "precise";
  if (t === SAMPLING_PRESET_TEMPERATURES.balanced) return "balanced";
  if (t === SAMPLING_PRESET_TEMPERATURES.creative) return "creative";
  return "default";
}

/**
 * Determines whether the active model + reasoning effort configuration forbids or rejects
 * custom `temperature` / `top_p` sampling parameters.
 */
export function checkSamplingBypassedByReasoning(options: {
  profile: Pick<ProviderProfile, "category" | "model" | "baseUrl">;
  capabilities: Pick<ModelCapabilities, "thinkingStrategy">;
  reasoningEffort?: ReasoningEffort;
  apiStyle: ApiWireStyle;
}): { bypassed: boolean; reason?: SamplingBypassReason } {
  const { profile, capabilities, reasoningEffort } = options;
  const strategy = capabilities.thinkingStrategy;
  const lowerModel = (profile.model ?? "").toLowerCase().trim();
  const bareModel = lowerModel.includes("/")
    ? lowerModel.slice(lowerModel.lastIndexOf("/") + 1)
    : lowerModel;
  const isEffortActive = Boolean(reasoningEffort && reasoningEffort !== "off");

  if (strategy === "anthropic-adaptive" || strategy === "anthropic-budget") {
    if (isEffortActive) {
      return { bypassed: true, reason: "anthropic_thinking" };
    }
    return { bypassed: false };
  }

  if (strategy === "openai-effort") {
    const isOpenAiReasoningFamily =
      /^o[134](?:$|[-.])/.test(bareModel) || /^gpt-[5-9]/.test(bareModel);
    if (isOpenAiReasoningFamily) {
      const supportsMaxEffort = /^gpt-[6-9]/.test(bareModel) || /^gpt-5\.[6-9]/.test(bareModel);
      const supportsNoneEffort = !supportsMaxEffort && /^gpt-5\.[1-5]/.test(bareModel);
      // o1/o3/o4 and GPT-5/5.6+/6+ always reason (or fall back to `minimal`) so temperature/top_p
      // is forbidden unless GPT-5.1..5.5 explicitly disables reasoning via `off` (`none`).
      if (isEffortActive || !supportsNoneEffort || !reasoningEffort) {
        return { bypassed: true, reason: "openai_reasoning" };
      }
      return { bypassed: false };
    }
    if (profile.category === "openai" && isEffortActive) {
      return { bypassed: true, reason: "openai_reasoning" };
    }
    return { bypassed: false };
  }

  if (strategy === "deepseek-reasoner") {
    const isAlwaysReasoner = /(?:^|\/)deepseek-(?:reasoner|r1)(?:$|[-_:])/.test(lowerModel);
    if (isEffortActive || (isAlwaysReasoner && !reasoningEffort)) {
      return { bypassed: true, reason: "deepseek_thinking" };
    }
    return { bypassed: false };
  }

  if (strategy === "gemini-level" || strategy === "gemini-budget") {
    if (isEffortActive) {
      return { bypassed: true, reason: "gemini_thinking" };
    }
    return { bypassed: false };
  }

  if (strategy === "openrouter-reasoning") {
    const isStrictReasoningFamily =
      /^o[134](?:$|[-.])/.test(bareModel) ||
      /^gpt-[5-9]/.test(bareModel) ||
      /^claude-/.test(bareModel) ||
      /^deepseek-(?:reasoner|r1)/.test(bareModel);
    if (isEffortActive && isStrictReasoningFamily) {
      return { bypassed: true, reason: "openrouter_reasoning" };
    }
    return { bypassed: false };
  }

  return { bypassed: false };
}

/**
 * Resolves effective sampling parameters for a single provider request by layering:
 *   profile defaults → per-turn sampling override → explicit call-site maxOutputTokens
 * and applying provider-aware reasoning & mutual-exclusion safety guards.
 */
export function resolveEffectiveSamplingParams(options: {
  profile: Pick<
    ProviderProfile,
    "category" | "model" | "baseUrl" | "temperature" | "topP" | "maxOutputTokens"
  >;
  capabilities: Pick<ModelCapabilities, "thinkingStrategy">;
  apiStyle: ApiWireStyle;
  reasoningEffort?: ReasoningEffort;
  turnSampling?: SamplingParameters;
  explicitMaxOutputTokens?: number;
  disabledFields?: ReadonlySet<SamplingFieldName>;
}): ResolvedSamplingDecision {
  const {
    profile,
    capabilities,
    apiStyle,
    reasoningEffort,
    turnSampling,
    explicitMaxOutputTokens,
    disabledFields,
  } = options;

  let temperature = sanitizeTemperature(
    turnSampling?.temperature !== undefined ? turnSampling.temperature : profile.temperature,
  );
  let topP = sanitizeTopP(turnSampling?.topP !== undefined ? turnSampling.topP : profile.topP);
  let maxOutputTokens = sanitizeMaxOutputTokens(
    explicitMaxOutputTokens !== undefined
      ? explicitMaxOutputTokens
      : turnSampling?.maxOutputTokens !== undefined
        ? turnSampling.maxOutputTokens
        : profile.maxOutputTokens,
  );

  const bypassCheck = checkSamplingBypassedByReasoning({
    profile,
    capabilities,
    reasoningEffort,
    apiStyle,
  });

  const hadRequestedSampling = temperature !== undefined || topP !== undefined;
  let samplingBypassedByReasoning = false;
  if (bypassCheck.bypassed) {
    if (hadRequestedSampling) {
      samplingBypassedByReasoning = true;
    }
    temperature = undefined;
    topP = undefined;
  }

  if (disabledFields?.has("temperature")) {
    temperature = undefined;
  }
  if (disabledFields?.has("topP")) {
    topP = undefined;
  }
  if (disabledFields?.has("maxOutputTokens")) {
    maxOutputTokens = undefined;
  }

  // Anthropic Messages API requires temperature in [0, 1] and forbids sending both
  // `temperature` and `top_p` simultaneously on Claude 4+ models.
  if (apiStyle === "claude") {
    if (temperature !== undefined) {
      temperature = round2(Math.min(1, temperature));
      if (topP !== undefined) {
        topP = undefined;
      }
    }
  }

  return {
    ...(temperature !== undefined ? { temperature } : {}),
    ...(topP !== undefined ? { topP } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    samplingBypassedByReasoning,
    reasoningDisablesSampling: bypassCheck.bypassed,
    ...(bypassCheck.reason ? { bypassReason: bypassCheck.reason } : {}),
  };
}

/**
 * Inspects an HTTP 400 error message from an upstream provider and identifies any rejected
 * sampling parameter(s) (`temperature`, `topP`, `maxOutputTokens`) for transparent auto-retry.
 */
export function extractRejectedSamplingFields(errorMessage: string): SamplingFieldName[] {
  const msg = (errorMessage ?? "").trim();
  if (!msg) return [];

  const mentionsRejection =
    /(?:not supported|unsupported|unknown|unrecognized|invalid|not allowed|forbidden|cannot(?:\s+both)?\s+be\s+(?:specified|set|used|modified)|must\s+be|incompatible|does\s+not\s+support|only\s+the\s+default|unexpected|extra\s+inputs)/i.test(
      msg,
    );
  if (!mentionsRejection) return [];

  const fields: SamplingFieldName[] = [];
  if (/\btemperature\b/i.test(msg)) {
    fields.push("temperature");
  }
  if (/\b(?:top_p|topP|top-p)\b/i.test(msg)) {
    fields.push("topP");
  }
  if (/\b(?:max_tokens|max_output_tokens|max_completion_tokens|maxOutputTokens)\b/i.test(msg)) {
    fields.push("maxOutputTokens");
  }
  return fields;
}

export function isSamplingParameterError(errorMessage: string): boolean {
  return extractRejectedSamplingFields(errorMessage).length > 0;
}
