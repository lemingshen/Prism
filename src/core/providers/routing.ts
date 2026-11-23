import type {
  LlmChatMessage,
  ProviderProfileSummary,
  TaskRole,
  TaskRoutingConfig,
} from "../types";

export interface TaskRoleMeta {
  role: TaskRole;
  label: string;
  description: string;
}

export const TASK_ROLE_ORDER: TaskRole[] = ["chat", "fast", "vision", "embedding"];

export const TASK_ROLE_META: Record<TaskRole, TaskRoleMeta> = {
  chat: {
    role: "chat",
    label: "Chat / Reasoning",
    description: "Primary Q&A, literature synthesis, and agent tool orchestration.",
  },
  fast: {
    role: "fast",
    label: "Fast / Cheap",
    description: "Context compaction, tagging, metadata cleanup, and bulk extraction.",
  },
  vision: {
    role: "vision",
    label: "Vision / Multimodal",
    description: "Cropped PDF figures, equations, pasted screenshots, and image outputs.",
  },
  embedding: {
    role: "embedding",
    label: "Embedding",
    description: "Local Ollama (nomic-embed-text, bge-m3) or BYOK embedding API for semantic search.",
  },
};

export interface ResolvedTaskProvider {
  profile: ProviderProfileSummary | null;
  source: "routed" | "active" | "vision-fallback" | "embedding-auto" | "none";
}

/**
 * Resolves the concrete provider profile to use for a specialized task role (FR-1.3).
 */
export function resolveProviderForTask(
  role: TaskRole,
  profiles: ProviderProfileSummary[],
  activeProviderId: string | null,
  routing: TaskRoutingConfig,
): ResolvedTaskProvider {
  if (profiles.length === 0) {
    return { profile: null, source: "none" };
  }

  const byId = (id?: string | null) =>
    id ? profiles.find((p) => p.id === id) ?? null : null;

  const routed = byId(routing[role]);
  if (routed) {
    return { profile: routed, source: "routed" };
  }

  const nonEmbeddingProfiles = profiles.filter((p) => !p.capabilities.isEmbeddingModel);
  const activeChat =
    byId(activeProviderId) ??
    byId(routing.chat) ??
    nonEmbeddingProfiles[0] ??
    profiles[0] ??
    null;

  if (role === "embedding") {
    const autoEmbed = profiles.find((p) => p.capabilities.isEmbeddingModel) ?? null;
    return autoEmbed
      ? { profile: autoEmbed, source: "embedding-auto" }
      : { profile: null, source: "none" };
  }

  if (role === "vision") {
    if (activeChat && activeChat.capabilities.supportsVision) {
      return { profile: activeChat, source: "active" };
    }
    const visionCandidate =
      nonEmbeddingProfiles.find((p) => p.capabilities.supportsVision) ?? null;
    if (visionCandidate) {
      return { profile: visionCandidate, source: "vision-fallback" };
    }
    return activeChat ? { profile: activeChat, source: "active" } : { profile: null, source: "none" };
  }

  // "chat" and "fast" fall back to the active chat profile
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
