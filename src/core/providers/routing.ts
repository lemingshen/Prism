import type {
  AttachedSlashCommand,
  ChatScope,
  LlmChatMessage,
  ModelCapabilities,
  ProviderProfile,
  ProviderProfileSummary,
  TaskRole,
  TaskRoutingConfig,
} from "../types";
import {
  isDedicatedImageGenerationModel,
  isFastLightweightModel,
  isLikelyEmbeddingModel,
  isLocalEndpointUrl,
  isModelImageGenerationCapable,
  lookupModelContextWindow,
  MAX_RECENT_FETCHED_MODELS,
  resolveApiStyle,
  resolveModelCapabilities,
} from "./catalog";

export interface TaskRoleMeta {
  role: TaskRole;
  label: string;
  description: string;
}

export const TASK_ROLE_ORDER: TaskRole[] = [
  "chat",
  "fast",
  "vision",
  "image_generation",
  "embedding",
];

export const TASK_ROLE_META: Record<TaskRole, TaskRoleMeta> = {
  chat: {
    role: "chat",
    label: "Chat / Reasoning",
    description: "Primary Q&A, literature synthesis, and agent tool orchestration.",
  },
  fast: {
    role: "fast",
    label: "Fast / Cheap",
    description: "Context compaction, translations, tagging, metadata cleanup, and bulk extraction.",
  },
  vision: {
    role: "vision",
    label: "Vision / Multimodal",
    description: "Cropped PDF figures, equations, charts, and pasted screenshots.",
  },
  image_generation: {
    role: "image_generation",
    label: "Image Generation",
    description:
      "Scientific diagrams, schematics, figures, and illustrations generated directly in chat.",
  },
  embedding: {
    role: "embedding",
    label: "Embedding",
    description: "Local Ollama (nomic-embed-text, bge-m3) or BYOK embedding API for semantic search.",
  },
};

const ROUTE_TARGET_SEP = "::";

export interface ParsedTaskRouteValue {
  profileId: string;
  /** Specific model ID on the provider; omitted for legacy profile-only routes. */
  model?: string;
}

/**
 * Encodes a provider profile + optional specific model into a backward-compatible
 * `TaskRoutingConfig` value (`"profileId"` or `"profileId::modelId"`).
 */
export function encodeTaskRouteValue(profileId: string, model?: string): string {
  const cleanId = profileId.trim();
  const cleanModel = model?.trim();
  if (!cleanId) return "";
  return cleanModel ? `${cleanId}${ROUTE_TARGET_SEP}${cleanModel}` : cleanId;
}

/**
 * Parses either a legacy `"profileId"` or composite `"profileId::modelId"` route value.
 */
export function parseTaskRouteValue(raw?: string | null): ParsedTaskRouteValue | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const sepIdx = trimmed.indexOf(ROUTE_TARGET_SEP);
  if (sepIdx === -1) {
    return { profileId: trimmed };
  }
  const profileId = trimmed.slice(0, sepIdx).trim();
  const model = trimmed.slice(sepIdx + ROUTE_TARGET_SEP.length).trim();
  if (!profileId) return null;
  return model ? { profileId, model } : { profileId };
}

/**
 * Applies a concrete model ID override to a `ProviderProfileSummary`, recomputing its capabilities
 * for that exact model (preserving custom capability overrides only when the model matches the
 * profile's primary model).
 */
export function materializeSummaryWithModel(
  profile: ProviderProfileSummary,
  modelOverride?: string,
): ProviderProfileSummary {
  const targetModel = modelOverride?.trim();
  if (!targetModel || targetModel === profile.model) {
    return profile;
  }
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  return {
    ...profile,
    model: targetModel,
    capabilities: resolveModelCapabilities(
      profile.category,
      apiStyle,
      targetModel,
      undefined,
      profile.baseUrl,
      undefined,
      lookupModelContextWindow(profile.modelContextWindows, targetModel),
    ),
  };
}

/**
 * Applies a concrete model ID override to a host `ProviderProfile`.
 */
export function materializeProfileWithModel(
  profile: ProviderProfile,
  modelOverride?: string,
): ProviderProfile {
  const targetModel = modelOverride?.trim();
  if (!targetModel || targetModel === profile.model) {
    return profile;
  }
  return {
    ...profile,
    model: targetModel,
    // Clear primary-model-specific overrides when targeting a different active model on the same provider
    capabilitiesOverride: undefined,
    reasoningEffortsOverride: undefined,
  };
}

export interface ActiveRoutableModelOption {
  /** Composite `"profileId::modelId"` value stored in `TaskRoutingConfig` */
  value: string;
  profileId: string;
  providerName: string;
  category: ProviderProfileSummary["category"];
  apiStyle: ProviderProfileSummary["apiStyle"];
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyRequired: boolean;
  isPrimaryModel: boolean;
  capabilities: ModelCapabilities;
  /** Whether this model is a strong natural fit for the requested role */
  recommendedForRole: boolean;
  /** Whether this model has a clear capability mismatch for the requested role */
  mismatchReason?: "non-embedding" | "no-vision" | "no-image-gen" | "embedding-on-chat";
}

function isRoleRecommended(
  role: TaskRole,
  model: string,
  caps: ModelCapabilities,
): boolean {
  switch (role) {
    case "embedding":
      return Boolean(caps.isEmbeddingModel);
    case "image_generation":
      return isModelImageGenerationCapable(model, caps);
    case "vision":
      return (
        !caps.isEmbeddingModel &&
        !isDedicatedImageGenerationModel(model) &&
        Boolean(caps.supportsVision)
      );
    case "fast":
      return isFastLightweightModel(model, caps);
    case "chat":
      return !caps.isEmbeddingModel && !isDedicatedImageGenerationModel(model);
  }
}

function getRoleMismatchReason(
  role: TaskRole,
  model: string,
  caps: ModelCapabilities,
): ActiveRoutableModelOption["mismatchReason"] {
  if (role === "embedding") {
    return caps.isEmbeddingModel ? undefined : "non-embedding";
  }
  if (caps.isEmbeddingModel) {
    return "embedding-on-chat";
  }
  if (role === "vision") {
    return caps.supportsVision ? undefined : "no-vision";
  }
  if (role === "image_generation") {
    return isModelImageGenerationCapable(model, caps) ? undefined : "no-image-gen";
  }
  return undefined;
}

/**
 * Collects ALL active models across all configured provider profiles for a given `TaskRole`.
 * Strictly honors fetched-only rules: only includes each provider's configured primary `model`,
 * its live-fetched models (top 5 recent + any role-specialized models returned by `/models`),
 * and explicitly user-added `addedModels`. Never injects hardcoded/unfetched presets.
 *
 * Results are ordered with best-fit models for `role` first, while still allowing the user to
 * select any active model across any configured provider.
 */
export function collectActiveModelsForRouting(
  role: TaskRole,
  profiles: ProviderProfileSummary[],
  modelsByProvider?: Record<string, string[]>,
  currentRawValue?: string,
): ActiveRoutableModelOption[] {
  const parsedCurrent = parseTaskRouteValue(currentRawValue);
  const options: ActiveRoutableModelOption[] = [];

  for (const profile of profiles) {
    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const liveModels = modelsByProvider?.[profile.id] ?? [];
    const hiddenSet = new Set(
      (profile.hiddenModels ?? []).map((m) => m.trim()).filter(Boolean),
    );
    const seen = new Set<string>();
    const modelIds: string[] = [];

    const pushModel = (rawId: string | undefined) => {
      const id = rawId?.trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      modelIds.push(id);
    };

    // 1. Always include the provider's configured primary model
    pushModel(profile.model);

    // 2. Include explicitly user-added models (`+ Add model`) unless hidden
    for (const added of profile.addedModels ?? []) {
      const trimmed = added.trim();
      if (trimmed && !hiddenSet.has(trimmed)) {
        pushModel(trimmed);
      }
    }

    // 3. Include the top recent live-fetched non-embedding models (honoring user removals)
    let recentChatConsidered = 0;
    const liveChatSeen = new Set<string>();
    for (const liveId of liveModels) {
      const id = liveId.trim();
      if (!id || liveChatSeen.has(id) || isLikelyEmbeddingModel(id)) continue;
      liveChatSeen.add(id);
      recentChatConsidered += 1;
      if (!hiddenSet.has(id)) {
        pushModel(id);
      }
      if (recentChatConsidered >= MAX_RECENT_FETCHED_MODELS) {
        break;
      }
    }

    // 4. For specialized roles, also surface matching live-fetched models from this provider's
    //    live `/models` catalog even if they fall outside the top-5 chat lineup (unless hidden)!
    for (const liveId of liveModels) {
      const id = liveId.trim();
      if (!id || seen.has(id) || hiddenSet.has(id)) continue;
      if (role === "embedding" && isLikelyEmbeddingModel(id)) {
        pushModel(id);
      } else if (role === "image_generation") {
        const liveCaps = resolveModelCapabilities(
          profile.category,
          apiStyle,
          id,
          undefined,
          profile.baseUrl,
          undefined,
          lookupModelContextWindow(profile.modelContextWindows, id),
        );
        if (isModelImageGenerationCapable(id, liveCaps)) {
          pushModel(id);
        }
      } else if (role === "fast") {
        const liveCaps = resolveModelCapabilities(
          profile.category,
          apiStyle,
          id,
          undefined,
          profile.baseUrl,
          undefined,
          lookupModelContextWindow(profile.modelContextWindows, id),
        );
        if (isFastLightweightModel(id, liveCaps)) {
          pushModel(id);
        }
      }
    }

    // 5. Always preserve a currently saved routed model so the select never loses its value
    if (parsedCurrent && parsedCurrent.profileId === profile.id && parsedCurrent.model) {
      pushModel(parsedCurrent.model);
    }

    for (const modelId of modelIds) {
      const isPrimary = modelId === profile.model;
      const materialized = isPrimary
        ? profile
        : materializeSummaryWithModel(profile, modelId);
      const caps = materialized.capabilities;

      // Skip embedding-only models on non-embedding roles unless it is the currently assigned value
      const isAssignedHere =
        parsedCurrent?.profileId === profile.id &&
        (parsedCurrent.model ? parsedCurrent.model === modelId : isPrimary);
      if (role !== "embedding" && caps.isEmbeddingModel && !isAssignedHere) {
        continue;
      }
      // On embedding role, Claude official API has no embeddings endpoint
      if (role === "embedding" && profile.apiStyle === "claude" && !isAssignedHere) {
        continue;
      }

      options.push({
        value: encodeTaskRouteValue(profile.id, modelId),
        profileId: profile.id,
        providerName: profile.name,
        category: profile.category,
        apiStyle,
        baseUrl: profile.baseUrl,
        model: modelId,
        hasApiKey: profile.hasApiKey,
        apiKeyRequired: profile.apiKeyRequired !== false,
        isPrimaryModel: isPrimary,
        capabilities: caps,
        recommendedForRole: isRoleRecommended(role, modelId, caps),
        mismatchReason: getRoleMismatchReason(role, modelId, caps),
      });
    }
  }

  // Sort: usable credentials first, recommended role fit first, dedicated image models prioritized
  // for image_generation, then preserve provider / recency order cleanly.
  return options.sort((a, b) => {
    const aUsable = a.hasApiKey || !a.apiKeyRequired ? 1 : 0;
    const bUsable = b.hasApiKey || !b.apiKeyRequired ? 1 : 0;
    if (bUsable !== aUsable) return bUsable - aUsable;

    const aRec = a.recommendedForRole ? 1 : 0;
    const bRec = b.recommendedForRole ? 1 : 0;
    if (bRec !== aRec) return bRec - aRec;

    if (role === "image_generation") {
      const aDedicated = isDedicatedImageGenerationModel(a.model) ? 1 : 0;
      const bDedicated = isDedicatedImageGenerationModel(b.model) ? 1 : 0;
      if (bDedicated !== aDedicated) return bDedicated - aDedicated;
    }

    const aMismatch = a.mismatchReason ? 1 : 0;
    const bMismatch = b.mismatchReason ? 1 : 0;
    if (aMismatch !== bMismatch) return aMismatch - bMismatch;

    return 0;
  });
}

export interface ResolvedTaskProvider {
  profile: ProviderProfileSummary | null;
  source:
    | "routed"
    | "active"
    | "vision-fallback"
    | "image-gen-auto"
    | "embedding-auto"
    | "none";
}

function resolveRawRouteEntry(
  raw: string | undefined,
  profiles: ProviderProfileSummary[],
): ProviderProfileSummary | null {
  const parsed = parseTaskRouteValue(raw);
  if (!parsed) return null;
  const base = profiles.find((p) => p.id === parsed.profileId) ?? null;
  if (!base) return null;
  return materializeSummaryWithModel(base, parsed.model);
}

/**
 * Resolves the concrete provider profile (with exact active `model` materialized) to use for a
 * specialized task role (`chat`, `fast`, `vision`, `image_generation`, `embedding`).
 */
export function resolveProviderForTask(
  role: TaskRole,
  profiles: ProviderProfileSummary[],
  activeProviderId: string | null,
  routing: TaskRoutingConfig,
  modelsByProvider?: Record<string, string[]>,
): ResolvedTaskProvider {
  if (profiles.length === 0) {
    return { profile: null, source: "none" };
  }

  const byId = (id?: string | null) =>
    id ? (profiles.find((p) => p.id === id) ?? null) : null;

  const routed = resolveRawRouteEntry(routing[role], profiles);
  if (routed) {
    return { profile: routed, source: "routed" };
  }

  const usableProfiles = profiles.filter((p) => p.hasApiKey || p.apiKeyRequired === false);
  const pool = usableProfiles.length > 0 ? usableProfiles : profiles;
  const nonEmbeddingProfiles = pool.filter((p) => !p.capabilities.isEmbeddingModel);
  const chatCapableProfiles = nonEmbeddingProfiles.filter(
    (p) => !isDedicatedImageGenerationModel(p.model),
  );
  const activeChat =
    byId(activeProviderId) ??
    resolveRawRouteEntry(routing.chat, profiles) ??
    chatCapableProfiles[0] ??
    nonEmbeddingProfiles[0] ??
    pool[0] ??
    null;

  if (role === "embedding") {
    const autoEmbedProfile = pool.find((p) => p.capabilities.isEmbeddingModel) ?? null;
    if (autoEmbedProfile) {
      return { profile: autoEmbedProfile, source: "embedding-auto" };
    }
    // Also check live-fetched embedding models on any usable non-Claude provider
    if (modelsByProvider) {
      for (const p of pool) {
        if (p.apiStyle === "claude") continue;
        const embedModel = (modelsByProvider[p.id] ?? []).find((m) => isLikelyEmbeddingModel(m));
        if (embedModel) {
          return {
            profile: materializeSummaryWithModel(p, embedModel),
            source: "embedding-auto",
          };
        }
      }
    }
    return { profile: null, source: "none" };
  }

  if (role === "image_generation") {
    // 1. Prefer a dedicated image-generation model configured or live-fetched on any usable provider
    const dedicatedProfile =
      nonEmbeddingProfiles.find((p) => isDedicatedImageGenerationModel(p.model)) ?? null;
    if (dedicatedProfile) {
      return { profile: dedicatedProfile, source: "image-gen-auto" };
    }
    if (modelsByProvider) {
      for (const p of pool) {
        const candidateModel = (modelsByProvider[p.id] ?? []).find((m) =>
          isDedicatedImageGenerationModel(m),
        );
        if (candidateModel) {
          return {
            profile: materializeSummaryWithModel(p, candidateModel),
            source: "image-gen-auto",
          };
        }
      }
    }
    // 2. Otherwise check active chat model or any other image-generation-capable model (e.g. OpenAI Responses)
    if (activeChat && isModelImageGenerationCapable(activeChat.model, activeChat.capabilities)) {
      return { profile: activeChat, source: "active" };
    }
    const capableProfile =
      nonEmbeddingProfiles.find((p) => isModelImageGenerationCapable(p.model, p.capabilities)) ??
      null;
    if (capableProfile) {
      return { profile: capableProfile, source: "image-gen-auto" };
    }
    return { profile: null, source: "none" };
  }

  if (role === "vision") {
    if (
      activeChat &&
      activeChat.capabilities.supportsVision &&
      !isDedicatedImageGenerationModel(activeChat.model)
    ) {
      return { profile: activeChat, source: "active" };
    }
    const visionCandidate =
      chatCapableProfiles.find((p) => p.capabilities.supportsVision) ??
      nonEmbeddingProfiles.find((p) => p.capabilities.supportsVision) ??
      null;
    if (visionCandidate) {
      return { profile: visionCandidate, source: "vision-fallback" };
    }
    return activeChat ? { profile: activeChat, source: "active" } : { profile: null, source: "none" };
  }

  if (role === "chat") {
    if (
      activeChat &&
      !activeChat.capabilities.isEmbeddingModel &&
      !isDedicatedImageGenerationModel(activeChat.model)
    ) {
      return { profile: activeChat, source: "active" };
    }
    const fallbackChat = chatCapableProfiles[0] ?? nonEmbeddingProfiles[0] ?? activeChat;
    return fallbackChat
      ? { profile: fallbackChat, source: "active" }
      : { profile: null, source: "none" };
  }

  // "fast" falls back to active chat profile when not explicitly routed
  return activeChat ? { profile: activeChat, source: "active" } : { profile: null, source: "none" };
}

export function messagesContainImages(messages: LlmChatMessage[]): boolean {
  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.type === "image") {
        return true;
      }
    }
  }
  return false;
}

/**
 * Detects whether the user is explicitly asking to generate, draw, illustrate, or render an image,
 * diagram, schematic, poster, or artwork (multilingual EN/ZH/JA/KO), without false-triggering on
 * analytical questions about existing paper figures ("explain Figure 3", "summarize the diagram").
 */
export function detectImageGenerationIntent(prompt: string): boolean {
  const text = prompt.trim();
  if (!text) return false;

  // Exclude explicit analytical/reading verbs targeting existing paper figures
  const lower = text.toLowerCase();
  if (
    /^(?:explain|describe|analyze|analyse|summarize|summarise|read|inspect|look at|what (?:is|does)|interpret)\b/i.test(
      lower,
    ) &&
    !/\b(?:generate|create|draw|render|make|paint|sketch|produce|design)\b/i.test(lower)
  ) {
    return false;
  }

  // Never hijack explicit text/code diagram formats (Prism natively renders Mermaid, DOT, SVG, charts)
  if (
    /\b(?:mermaid|graphviz|dot\s+graph|svg|ascii|tikz|latex|plantuml|chart\s+json|markdown\s+table)\b/i.test(
      text,
    )
  ) {
    return false;
  }

  // English image generation intent
  if (
    /\b(?:generate|create|draw|render|paint|sketch|illustrate|produce|make|design)\s+(?:a|an|me\s+a|me\s+an|the|some|new|clean|high[- ]resolution|scientific|visual)?\s*(?:[\w-]+\s+){0,3}(?:image|picture|photo|photograph|illustration|diagram|schematic|blueprint|flowchart|mind[- ]?map|mockup|architecture\s+diagram|graphical\s+abstract|figure|infographic|poster|artwork|visual(?:ization)?|icon|logo|chart)\b/i.test(
      text,
    )
  ) {
    return true;
  }
  if (/\b(?:text[- ]to[- ]image|image\s+generation|generate\s+visuals?)\b/i.test(text)) {
    return true;
  }

  // Chinese (Simplified & Traditional)
  if (
    /(?:生成|画|畫|绘制|繪製|创作|創作|制作|製作|设计|設計)(?:一张|一張|一幅|一个|一個|几张|幾張|新的)?[^\n。！？!?]{0,16}(?:图|圖|图片|圖片|插图|插圖|示意图|示意圖|架构图|架構圖|流程图|流程圖|海报|海報|配图|配圖|视觉图|視覺圖|摘要图|摘要圖)/.test(
      text,
    )
  ) {
    return true;
  }

  // Japanese
  if (
    /(?:画像|イラスト|図解|ダイアグラム|模式図|アーキテクチャ図|インフォグラフィック|ポスター)[^\n。！？!?]{0,12}(?:生成|作成|描い|作って|出力)/.test(
      text,
    )
  ) {
    return true;
  }

  // Korean
  if (
    /(?:이미지|그림|일러스트|다이어그램|도식|아키텍처\s*도|인포그래픽|포스터)[^\n.!?]{0,12}(?:생성|그려|만들어|제작)/.test(
      text,
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Detects whether the user is asking to visually inspect a figure, chart, plot, table layout,
 * or equation inside the paper so text-only active models can auto-upgrade to a Vision model.
 */
export function detectVisualInspectionIntent(prompt: string): boolean {
  const text = prompt.trim();
  if (!text) return false;
  if (
    /\b(?:look\s+at|inspect|examine|read|interpret|describe|explain|check|zoom\s+into|see)\s+(?:the\s+)?(?:fig(?:ure)?\.?\s*\d*|chart|plot|graph|diagram|heatmap|screenshot|visual|architecture\s+figure|table\s+\d+|equation\s+\d+)\b/i.test(
      text,
    )
  ) {
    return true;
  }
  if (
    /(?:看|查看|检查|檢查|分析|解读|解讀|解释|解釋)[^\n。！？!?]{0,10}(?:图\s*\d+|圖\s*\d+|表\s*\d+|公式\s*\d+|figure\s*\d+|fig\.?\s*\d+|图表|圖表|截图|截圖|公式图|架构图|架構圖)/i.test(
      text,
    )
  ) {
    return true;
  }
  if (/(?:図\s*\d+|グラフ|チャート|スクリーンショット).{0,10}(?:見て|確認|解説|分析)/.test(text)) {
    return true;
  }
  if (/(?:그림\s*\d+|차트|그래프|스크린샷).{0,10}(?:보|확인|설명|분석)/.test(text)) {
    return true;
  }
  return false;
}

const DEEP_REASONING_SIGNAL_RE =
  /\b(?:compar(?:e|ison)|synthesi[sz]e|literature\s+review|critique|evaluat(?:e|ion)|ablation|prove|proof|deriv(?:e|ation)|theorem|lemma|methodology|architecture|implement|refactor|debug|write\s+(?:a|an)\s+(?:section|paper|draft|related\s+work|proposal)|annotate|highlight|extract\s+table|deep\s+dive|in[- ]depth|thorough(?:ly)?|step[- ]by[- ]step|limitations?|future\s+work|reproduc(?:e|ibility))\b/i;

const DEEP_REASONING_CJK_RE =
  /(?:深入|详细|詳細|全面|对比|對比|比较|比較|综述|綜述|批判|推导|推導|证明|證明|消融|方法论|方法論|架构|架構|标注|標註|高亮|写一段|寫一段|文献综述|文獻綜述|比較分析|詳しく|比較|徹底|심층|비교|종합|증명)/;

const LIGHTWEIGHT_TASK_SIGNAL_RE =
  /\b(?:translat(?:e|ion)|bibtex|apa\s+citation|mla\s+citation|format\s+citation|cite\s+as|what\s+does\s+[\w-]+\s+stand\s+for|define\s+[\w-]+|tl;?dr|one[- ]sentence\s+summary|brief(?:ly)?\s+summarize|list\s+keywords|suggest\s+tags|clean\s+up\s+(?:metadata|title|grammar)|proofread|fix\s+(?:typos|grammar))\b/i;

const LIGHTWEIGHT_TASK_CJK_RE =
  /(?:翻译|翻譯|译成|譯成|翻成|一句话总结|一句話總結|简短总结|簡短總結|提取关键词|提取關鍵詞|推荐标签|推薦標籤|润色|潤色|生成\s*bibtex|翻訳|一言で|要約して|번역|한\s*문장|키워드)/i;

/**
 * Determines whether a chat turn is a lightweight routine task (translation, brief glossary,
 * citation formatting, quick tagging/TL;DR) suitable for automatic Fast / Cheap routing.
 */
export function isLightweightRoutineChatTurn(input: {
  userPromptText: string;
  attachedCommands?: AttachedSlashCommand[];
  activeSkillIds?: string[];
  hasExplicitMcpOrToolRequest?: boolean;
  hasImages: boolean;
  attachedMentionsCount?: number;
  scope: ChatScope;
}): boolean {
  if (input.hasImages) return false;
  if (input.hasExplicitMcpOrToolRequest) return false;
  if ((input.attachedMentionsCount ?? 0) > 1) return false;

  const commands = input.attachedCommands ?? [];
  const skillIds = input.activeSkillIds ?? [];
  if (commands.some((c) => c.kind === "mcp" || c.kind === "tool")) {
    return false;
  }
  const hasTranslateCmd =
    commands.some(
      (c) => c.trigger.toLowerCase() === "/translate" || c.id === "builtin-translate",
    ) ||
    (skillIds.length > 0 && skillIds.every((id) => id === "builtin-translate")) ||
    /^\/translate\b/i.test(input.userPromptText.trim());
  if (hasTranslateCmd) {
    return true;
  }
  // Other slash commands (/compare, /peer-review, /lit-review, /annotate-guide, custom skills, MCP tools) need primary Chat model
  if (commands.length > 0 || skillIds.length > 0) {
    return false;
  }

  const trimmed = input.userPromptText.trim();
  if (!trimmed || trimmed.length > 340) {
    return false;
  }
  if (detectImageGenerationIntent(trimmed)) {
    return false;
  }
  if (DEEP_REASONING_SIGNAL_RE.test(trimmed) || DEEP_REASONING_CJK_RE.test(trimmed)) {
    return false;
  }
  if (LIGHTWEIGHT_TASK_SIGNAL_RE.test(trimmed) || LIGHTWEIGHT_TASK_CJK_RE.test(trimmed)) {
    return true;
  }
  return false;
}

export type ChatTurnRouteReason =
  | "user-selected"
  | "vision-image-input"
  | "vision-figure-request"
  | "image-generation-direct"
  | "fast-lightweight-task"
  | "long-context-upgrade"
  | "embedding-safety-fallback"
  | "image-only-safety-fallback";

export interface ChatTurnAutoRouteInput {
  profiles: ProviderProfileSummary[];
  modelsByProvider?: Record<string, string[]>;
  selectedProviderId: string | null;
  routing: TaskRoutingConfig;
  autoTaskRouting: boolean;
  messages: LlmChatMessage[];
  userPromptText: string;
  attachedCommands?: AttachedSlashCommand[];
  activeSkillIds?: string[];
  hasExplicitMcpOrToolRequest?: boolean;
  attachedMentionsCount?: number;
  estimatedContextTokens?: number;
  scope: ChatScope;
}

export interface ChatTurnAutoRouteDecision {
  profile: ProviderProfileSummary | null;
  role: TaskRole;
  didReroute: boolean;
  reason: ChatTurnRouteReason;
  /** Resolved image-generation target available to the agent's `generate_image` tool */
  imageGenTarget: ProviderProfileSummary | null;
  /** True when the user's message asks to generate/draw/create an image or diagram */
  wantsImageGeneration: boolean;
}

function isSameProviderAndModel(
  a: ProviderProfileSummary | null,
  b: ProviderProfileSummary | null,
): boolean {
  if (!a || !b) return false;
  return a.id === b.id && a.model === b.model;
}

/**
 * Context- and requirement-aware automatic model router for every chat turn.
 * Honors explicit user routes, protects against incompatible models (embedding / image-only /
 * text-only on vision), routes lightweight routine tasks to Fast when configured, upgrades
 * oversized contexts within the same privacy boundary (local vs cloud), and resolves the
 * active Image Generation model for both tool-based and direct image generation.
 */
export function selectAutoRouteForChatTurn(
  input: ChatTurnAutoRouteInput,
): ChatTurnAutoRouteDecision {
  const {
    profiles,
    modelsByProvider,
    selectedProviderId,
    routing,
    autoTaskRouting,
    messages,
    userPromptText,
    attachedCommands,
    activeSkillIds,
    hasExplicitMcpOrToolRequest = false,
    attachedMentionsCount = 0,
    estimatedContextTokens = 0,
    scope,
  } = input;

  const selectedProfile =
    (selectedProviderId ? profiles.find((p) => p.id === selectedProviderId) : undefined) ??
    resolveProviderForTask("chat", profiles, selectedProviderId, routing, modelsByProvider).profile;

  const imageGenResolved = resolveProviderForTask(
    "image_generation",
    profiles,
    selectedProfile?.id ?? selectedProviderId,
    routing,
    modelsByProvider,
  );
  // Always honor an explicit user-assigned Image Generation route (unless it's an embedding model);
  // for Auto routes, require verified image-generation capability.
  const imageGenTarget =
    imageGenResolved.profile &&
    !imageGenResolved.profile.capabilities.isEmbeddingModel &&
    (imageGenResolved.source === "routed" ||
      isModelImageGenerationCapable(
        imageGenResolved.profile.model,
        imageGenResolved.profile.capabilities,
      ))
      ? imageGenResolved.profile
      : null;

  const wantsImageGeneration = detectImageGenerationIntent(userPromptText);
  const hasImages = messagesContainImages(messages);
  const wantsFigureInspection = !hasImages && detectVisualInspectionIntent(userPromptText);

  if (!selectedProfile) {
    return {
      profile: null,
      role: "chat",
      didReroute: false,
      reason: "user-selected",
      imageGenTarget,
      wantsImageGeneration,
    };
  }

  // 1. Safety guard: selected model is an embedding model -> route to Chat
  if (selectedProfile.capabilities.isEmbeddingModel) {
    const chatResolved = resolveProviderForTask(
      "chat",
      profiles,
      null,
      routing,
      modelsByProvider,
    );
    if (chatResolved.profile && !chatResolved.profile.capabilities.isEmbeddingModel) {
      return {
        profile: chatResolved.profile,
        role: "chat",
        didReroute: !isSameProviderAndModel(selectedProfile, chatResolved.profile),
        reason: "embedding-safety-fallback",
        imageGenTarget,
        wantsImageGeneration,
      };
    }
  }

  // 2. Safety guard: selected model is a dedicated image-only model (e.g. gpt-image-1.5 / imagen-4)
  if (isDedicatedImageGenerationModel(selectedProfile.model)) {
    if (wantsImageGeneration || !autoTaskRouting) {
      return {
        profile: selectedProfile,
        role: "image_generation",
        didReroute: false,
        reason: "image-generation-direct",
        imageGenTarget: selectedProfile,
        wantsImageGeneration: true,
      };
    }
    const chatResolved = resolveProviderForTask(
      "chat",
      profiles,
      null,
      routing,
      modelsByProvider,
    );
    if (
      chatResolved.profile &&
      !isDedicatedImageGenerationModel(chatResolved.profile.model) &&
      !chatResolved.profile.capabilities.isEmbeddingModel
    ) {
      return {
        profile: chatResolved.profile,
        role: "chat",
        didReroute: !isSameProviderAndModel(selectedProfile, chatResolved.profile),
        reason: "image-only-safety-fallback",
        imageGenTarget,
        wantsImageGeneration,
      };
    }
  }

  // 3. Direct image generation route when user asks for an image and active chat model lacks tool calling
  if (
    autoTaskRouting &&
    wantsImageGeneration &&
    imageGenTarget &&
    !selectedProfile.capabilities.supportsTools
  ) {
    return {
      profile: imageGenTarget,
      role: "image_generation",
      didReroute: !isSameProviderAndModel(selectedProfile, imageGenTarget),
      reason: "image-generation-direct",
      imageGenTarget,
      wantsImageGeneration: true,
    };
  }

  // 4. Multimodal / Vision routing when conversation includes images or user asks to inspect PDF figures
  if (hasImages) {
    const explicitVisionAssigned = Boolean(routing.vision);
    if (explicitVisionAssigned || !selectedProfile.capabilities.supportsVision) {
      const visionResolved = resolveProviderForTask(
        "vision",
        profiles,
        selectedProfile.id,
        routing,
        modelsByProvider,
      );
      if (visionResolved.profile && visionResolved.profile.capabilities.supportsVision) {
        return {
          profile: visionResolved.profile,
          role: "vision",
          didReroute: !isSameProviderAndModel(selectedProfile, visionResolved.profile),
          reason: "vision-image-input",
          imageGenTarget,
          wantsImageGeneration,
        };
      }
    }
  } else if (autoTaskRouting && wantsFigureInspection && !selectedProfile.capabilities.supportsVision) {
    const visionResolved = resolveProviderForTask(
      "vision",
      profiles,
      selectedProfile.id,
      routing,
      modelsByProvider,
    );
    if (visionResolved.profile && visionResolved.profile.capabilities.supportsVision) {
      return {
        profile: visionResolved.profile,
        role: "vision",
        didReroute: !isSameProviderAndModel(selectedProfile, visionResolved.profile),
        reason: "vision-figure-request",
        imageGenTarget,
        wantsImageGeneration,
      };
    }
  }

  // 5. Fast / Cheap auto-routing for lightweight routine tasks (only when user configured a Fast route)
  if (
    autoTaskRouting &&
    Boolean(routing.fast) &&
    isLightweightRoutineChatTurn({
      userPromptText,
      attachedCommands,
      activeSkillIds,
      hasExplicitMcpOrToolRequest,
      hasImages,
      attachedMentionsCount,
      scope,
    })
  ) {
    const fastResolved = resolveProviderForTask(
      "fast",
      profiles,
      selectedProfile.id,
      routing,
      modelsByProvider,
    );
    const likelyNeedsZoteroTools =
      /\b(?:suggest\s+tags|clean\s+up\s+(?:metadata|title)|bibtex)\b/i.test(userPromptText) ||
      /(?:推荐标签|推薦標籤|生成\s*bibtex)/i.test(userPromptText);
    if (
      fastResolved.profile &&
      !fastResolved.profile.capabilities.isEmbeddingModel &&
      !isDedicatedImageGenerationModel(fastResolved.profile.model) &&
      (!likelyNeedsZoteroTools || fastResolved.profile.capabilities.supportsTools)
    ) {
      const fitsContext =
        estimatedContextTokens <= 0 ||
        estimatedContextTokens <= fastResolved.profile.capabilities.contextWindow * 0.85;
      if (fitsContext) {
        return {
          profile: fastResolved.profile,
          role: "fast",
          didReroute: !isSameProviderAndModel(selectedProfile, fastResolved.profile),
          reason: "fast-lightweight-task",
          imageGenTarget,
          wantsImageGeneration,
        };
      }
    }
  }

  // 6. Context-window overflow guard: upgrade to a larger-context active model within the same
  //    privacy boundary (never silently switching from a local endpoint to a cloud endpoint!)
  if (
    autoTaskRouting &&
    estimatedContextTokens > 0 &&
    estimatedContextTokens > selectedProfile.capabilities.contextWindow * 0.9
  ) {
    const selectedIsLocal = isLocalEndpointUrl(selectedProfile.baseUrl);
    const candidates: ProviderProfileSummary[] = [];
    for (const roleCandidate of ["chat", "vision", "fast"] as const) {
      const resolved = resolveRawRouteEntry(routing[roleCandidate], profiles);
      if (resolved) candidates.push(resolved);
    }
    for (const p of profiles) {
      candidates.push(p);
    }
    const upgrade = candidates
      .filter((c) => {
        if (c.capabilities.isEmbeddingModel || isDedicatedImageGenerationModel(c.model)) {
          return false;
        }
        if (!(c.hasApiKey || c.apiKeyRequired === false)) return false;
        if (selectedIsLocal && !isLocalEndpointUrl(c.baseUrl)) return false;
        if (hasImages && !c.capabilities.supportsVision) return false;
        return c.capabilities.contextWindow > selectedProfile.capabilities.contextWindow;
      })
      .sort((a, b) => b.capabilities.contextWindow - a.capabilities.contextWindow)[0];

    if (upgrade && upgrade.capabilities.contextWindow >= estimatedContextTokens * 0.95) {
      return {
        profile: upgrade,
        role: "chat",
        didReroute: !isSameProviderAndModel(selectedProfile, upgrade),
        reason: "long-context-upgrade",
        imageGenTarget,
        wantsImageGeneration,
      };
    }
  }

  return {
    profile: selectedProfile,
    role: "chat",
    didReroute: false,
    reason: "user-selected",
    imageGenTarget,
    wantsImageGeneration,
  };
}
