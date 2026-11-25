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
    model: "deepseek-chat",
    apiKeyRequired: true,
    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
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
      contextWindow: isAdaptive ? 1_000_000 : 200_000,
      supportsVision: true,
      supportsImageOutput: false,
      supportsTools: true,
      supportsNativePdf: true,
      pdfUploadStrategy: "claude-files",
      nativeServerTools: claudeNativeTools,
      isEmbeddingModel: false,
      thinkingStrategy: isAdaptive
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
              : [],
      defaultReasoningEffort: isAdaptive || isManualThinking
        ? isGen5Plus && !isOpus && !isHaiku && !isFable
          ? "high"
          : "medium"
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
      contextWindow: /gemini-1\.5-pro/.test(m) ? 2_097_152 : 1_048_576,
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
    const isGpt54Plus = /^gpt-5\.[4-9]/.test(m);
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
      /(?:image|realtime|audio|transcribe|tts|whisper|moderation|babbage|davinci)/i.test(m);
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
      contextWindow: isGpt6Plus
        ? 1_050_000
        : isGpt54Plus
          ? 1_000_000
          : /^gpt-4\.1/.test(m)
            ? 1_047_576
            : isGpt5
              ? 400_000
              : isOSeries
                ? 200_000
                : 128_000,
      supportsVision: true,
      supportsImageOutput: m.includes("image"),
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
    // category === "other" with apiStyle === "openai" (DeepSeek, OpenRouter, Ollama, Groq, custom)
    const isDeepSeek = url.includes("deepseek") || m.startsWith("deepseek");
    const isOpenRouter = url.includes("openrouter");
    const isDeepSeekReasoner = isDeepSeek && (m.includes("reasoner") || m.includes("r1"));
    const isOpenRouterReasoning =
      isOpenRouter &&
      /(?:claude-(?:3-7|[4-9])|gpt-[5-9]|\/o[134]|gemini-(?:2\.5|[3-9])|deepseek-r1|reasoner|qwq|qwen3)/.test(
        m,
      );
    const isGenericReasoning =
      !isDeepSeek &&
      !isOpenRouter &&
      /(?:^gpt-[5-9]|^o[134](?:$|[-.])|r1|qwq|qwen3|thinking|reasoner)/.test(m);

    const inferredOtherContextWindow = /gemini-1\.5-pro/.test(m)
      ? 2_097_152
      : /gemini-(?:[2-9])/.test(m)
        ? 1_048_576
        : /(?:^|\/)gpt-[6-9]/.test(m)
          ? 1_050_000
          : /(?:^|\/)gpt-4\.1/.test(m)
            ? 1_047_576
            : /(?:^|\/)gpt-5\.[4-9]/.test(m) ||
                /claude-(?:opus|sonnet|haiku|fable|mythos)-(?:[5-9]|4-[6-9])/.test(m)
              ? 1_000_000
              : /(?:^|\/)gpt-5/.test(m)
                ? 400_000
                : /(?:claude-|\/o[134](?:$|[-.]))/.test(m)
                  ? 200_000
                  : isDeepSeek
                    ? 128_000
                    : isOpenRouter
                      ? 200_000
                      : 128_000;

    const isNonToolOther =
      /(?:^|[-/])(?:whisper|tts|dall-e|imagen|moderation|babbage|davinci|ada-002|transcribe|sora)/i.test(
        m,
      );

    caps = {
      contextWindow: inferredOtherContextWindow,
      supportsVision: !isDeepSeek,
      supportsImageOutput: m.includes("image"),
      supportsTools: !isNonToolOther,
      supportsNativePdf: false,
      pdfUploadStrategy: "none",
      nativeServerTools: [],
      isEmbeddingModel: false,
      thinkingStrategy: isDeepSeekReasoner
        ? "deepseek-reasoner"
        : isOpenRouterReasoning
          ? "openrouter-reasoning"
          : isGenericReasoning
            ? "openai-effort"
            : "none",
      reasoningEfforts: isOpenRouterReasoning || isGenericReasoning
        ? ["off", "low", "medium", "high"]
        : [],
      defaultReasoningEffort:
        isOpenRouterReasoning || isGenericReasoning ? "medium" : undefined,
      inputCostPer1M: isDeepSeek ? (isDeepSeekReasoner ? 0.55 : 0.27) : undefined,
      outputCostPer1M: isDeepSeek ? (isDeepSeekReasoner ? 2.19 : 1.1) : undefined,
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
      caps.thinkingStrategy !== "none" && caps.thinkingStrategy !== "deepseek-reasoner"
        ? caps.thinkingStrategy
        : apiStyle === "claude"
          ? "anthropic-adaptive"
          : apiStyle === "google"
            ? "gemini-level"
            : url.includes("openrouter")
              ? "openrouter-reasoning"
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
    if (/(whisper|tts|dall-e|moderation|babbage|davinci|ada-002|audio-preview|realtime)/i.test(lower)) {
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
 * selector popover. Prefers live-fetched SOTA models when available and falls back to the
 * family's built-in curated lineup so all four model families always offer multiple models.
 */
export function resolveSelectorModelsForProfile(
  profile: {
    category: ProviderCategory;
    apiStyle: ApiWireStyle;
    baseUrl?: string;
    model: string;
  },
  liveModels?: string[],
  maxCount = 6,
): string[] {
  const limit = Math.max(1, Math.round(maxCount));
  const dedupeChat = (list: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of list) {
      const id = raw.trim();
      if (!id || seen.has(id) || isLikelyEmbeddingModel(id)) {
        continue;
      }
      seen.add(id);
      out.push(id);
    }
    return out;
  };

  const cleanLive = dedupeChat(liveModels ?? []);
  const cleanPreset = dedupeChat(
    getPresetModelsForProfile(profile.category, profile.apiStyle, profile.baseUrl),
  );

  let combined: string[];
  if (cleanLive.length >= 2) {
    combined = cleanLive;
  } else if (profile.category !== "other") {
    combined = dedupeChat([...cleanLive, ...cleanPreset]);
  } else {
    const normalizedUrl = (profile.baseUrl ?? "").trim().toLowerCase();
    const hasTemplateMatch = OTHER_ENDPOINT_TEMPLATES.some((tpl) =>
      normalizedUrl.includes(tpl.baseUrl.replace(/^https?:\/\//, "").toLowerCase()),
    );
    combined =
      cleanLive.length === 0 || hasTemplateMatch
        ? dedupeChat([...cleanLive, ...cleanPreset])
        : cleanLive;
  }

  const sliced = combined.slice(0, limit);
  const current = profile.model.trim();
  if (current && !isLikelyEmbeddingModel(current) && !sliced.includes(current)) {
    if (sliced.length >= limit) {
      sliced[sliced.length - 1] = current;
    } else {
      sliced.push(current);
    }
  }
  return sliced;
}
