import {
  normalizeBaseUrl,
  PROVIDER_CATEGORY_PRESETS,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import type {
  ApiWireStyle,
  ModelCapabilityOverrides,
  ProviderCategory,
  ProviderProfile,
  ProviderProfileSummary,
  ProviderSaveInput,
  ReasoningEffort,
  TaskRole,
  TaskRoutingConfig,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref, setPref } from "../utils/prefs";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";

const VALID_CATEGORIES = new Set<ProviderCategory>(["openai", "claude", "google", "other"]);
const VALID_ROLES: TaskRole[] = ["chat", "fast", "vision", "embedding"];
const VALID_EFFORTS = new Set<ReasoningEffort>([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);

function sanitizeCapabilityOverrides(
  raw: unknown,
): ModelCapabilityOverrides | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const out: ModelCapabilityOverrides = {};
  if (typeof obj.contextWindow === "number" && Number.isFinite(obj.contextWindow) && obj.contextWindow >= 2048) {
    out.contextWindow = Math.round(obj.contextWindow);
  }
  if (typeof obj.supportsVision === "boolean") {
    out.supportsVision = obj.supportsVision;
  }
  if (typeof obj.supportsImageOutput === "boolean") {
    out.supportsImageOutput = obj.supportsImageOutput;
  }
  if (typeof obj.supportsTools === "boolean") {
    out.supportsTools = obj.supportsTools;
  }
  if (typeof obj.isEmbeddingModel === "boolean") {
    out.isEmbeddingModel = obj.isEmbeddingModel;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

interface LegacyRawProfile extends Partial<ProviderProfile> {
  kind?: string;
}

function migrateCategoryAndStyle(raw: LegacyRawProfile): {
  category: ProviderCategory;
  apiStyle: ApiWireStyle;
} {
  if (typeof raw.category === "string" && VALID_CATEGORIES.has(raw.category as ProviderCategory)) {
    const category = raw.category as ProviderCategory;
    return {
      category,
      apiStyle: resolveApiStyle(category, raw.apiStyle),
    };
  }

  // Backward-compatible migration from pre-refactor `kind` field
  switch (raw.kind) {
    case "openai":
      return { category: "openai", apiStyle: "openai" };
    case "anthropic":
      return { category: "claude", apiStyle: "claude" };
    case "gemini":
      return { category: "google", apiStyle: "google" };
    default:
      return {
        category: "other",
        apiStyle: raw.apiStyle === "claude" ? "claude" : "openai",
      };
  }
}

function sanitizeProfile(raw: LegacyRawProfile): ProviderProfile | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const { category, apiStyle } = migrateCategoryAndStyle(raw);
  const preset = PROVIDER_CATEGORY_PRESETS[category];
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : createUuid();
  const name =
    typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : preset.defaultName;
  const model =
    typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : preset.defaultModel;
  const baseUrl = normalizeBaseUrl(
    typeof raw.baseUrl === "string" ? raw.baseUrl : preset.defaultBaseUrl,
    category,
  );

  const customHeaders: Record<string, string> = {};
  if (raw.customHeaders && typeof raw.customHeaders === "object") {
    for (const [k, v] of Object.entries(raw.customHeaders)) {
      if (k.trim() && typeof v === "string" && v.trim()) {
        customHeaders[k.trim()] = v.trim();
      }
    }
  }

  return {
    id,
    name,
    category,
    apiStyle,
    baseUrl,
    model,
    apiKeyRequired:
      typeof raw.apiKeyRequired === "boolean" ? raw.apiKeyRequired : preset.apiKeyRequired,
    maxContextTokens:
      typeof raw.maxContextTokens === "number" && raw.maxContextTokens >= 2048
        ? Math.round(raw.maxContextTokens)
        : undefined,
    customHeaders: Object.keys(customHeaders).length > 0 ? customHeaders : undefined,
    reasoningEffortsOverride:
      Array.isArray(raw.reasoningEffortsOverride) && raw.reasoningEffortsOverride.length > 0
        ? raw.reasoningEffortsOverride
        : undefined,
    capabilitiesOverride: sanitizeCapabilityOverrides(raw.capabilitiesOverride),
  };
}

function readRawProfiles(): ProviderProfile[] {
  const rawJson = getPref<string>("providers", "[]");
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const profiles = parsed
      .map((entry) => sanitizeProfile(entry as LegacyRawProfile))
      .filter((p): p is ProviderProfile => p !== null);

    // One-time migration: unlock full model context window for profiles previously saved
    // with the old hardcoded 32,000-token default.
    if (!getPref<boolean>("migratedAutoContextWindow", false)) {
      let migrated = false;
      for (const p of profiles) {
        if (p.maxContextTokens === 32_000) {
          p.maxContextTokens = undefined;
          migrated = true;
        }
      }
      if (migrated) {
        writeRawProfiles(profiles);
      }
      setPref("migratedAutoContextWindow", true);
    }

    return profiles;
  } catch (err) {
    logger.error(err, "Failed to parse stored Prism provider profiles");
    return [];
  }
}

function writeRawProfiles(profiles: ProviderProfile[]): void {
  // Never store API keys inside prefs.js (FR-1.2)
  const clean: ProviderProfile[] = profiles.map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    apiStyle: p.apiStyle,
    baseUrl: p.baseUrl,
    model: p.model,
    apiKeyRequired: p.apiKeyRequired,
    maxContextTokens: p.maxContextTokens,
    customHeaders: p.customHeaders,
    reasoningEffortsOverride: p.reasoningEffortsOverride,
    capabilitiesOverride: p.capabilitiesOverride,
  }));
  setPref("providers", JSON.stringify(clean));
}

export const providerStore = {
  listProfiles(): ProviderProfile[] {
    return readRawProfiles();
  },

  listSummaries(): ProviderProfileSummary[] {
    return readRawProfiles().map((profile) => ({
      ...profile,
      hasApiKey: credentialStore.hasApiKey(profile.id),
      capabilities: resolveModelCapabilities(
        profile.category,
        profile.apiStyle,
        profile.model,
        profile.reasoningEffortsOverride,
        profile.baseUrl,
        profile.capabilitiesOverride,
      ),
    }));
  },

  getProfile(profileId: string): ProviderProfile | null {
    return readRawProfiles().find((p) => p.id === profileId) ?? null;
  },

  getActiveProviderId(): string | null {
    const profiles = readRawProfiles();
    if (profiles.length === 0) {
      return null;
    }
    const stored = getPref<string>("activeProviderId", "");
    if (stored && profiles.some((p) => p.id === stored)) {
      return stored;
    }
    const nonEmbedding = profiles.find((p) => {
      const caps = resolveModelCapabilities(
        p.category,
        p.apiStyle,
        p.model,
        p.reasoningEffortsOverride,
        p.baseUrl,
        p.capabilitiesOverride,
      );
      return !caps.isEmbeddingModel;
    });
    return (nonEmbedding ?? profiles[0])?.id ?? null;
  },

  setActiveProviderId(profileId: string): string | null {
    const profiles = readRawProfiles();
    if (profiles.some((p) => p.id === profileId)) {
      setPref("activeProviderId", profileId);
      return profileId;
    }
    const fallback = profiles[0]?.id ?? "";
    setPref("activeProviderId", fallback);
    return fallback || null;
  },

  getTaskRouting(): TaskRoutingConfig {
    const profiles = readRawProfiles();
    const validIds = new Set(profiles.map((p) => p.id));
    const rawJson = getPref<string>("taskRouting", "{}");
    const routing: TaskRoutingConfig = {};
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        for (const role of VALID_ROLES) {
          const val = parsed[role];
          if (typeof val === "string" && validIds.has(val)) {
            routing[role] = val;
          }
        }
      }
    } catch (err) {
      logger.error(err, "Failed to parse Prism taskRouting preference");
    }
    return routing;
  },

  setTaskRouting(next: TaskRoutingConfig): TaskRoutingConfig {
    const profiles = readRawProfiles();
    const validIds = new Set(profiles.map((p) => p.id));
    const clean: TaskRoutingConfig = {};
    for (const role of VALID_ROLES) {
      const val = next[role];
      if (typeof val === "string" && validIds.has(val)) {
        clean[role] = val;
      }
    }
    setPref("taskRouting", JSON.stringify(clean));
    if (clean.chat) {
      setPref("activeProviderId", clean.chat);
    }
    return clean;
  },

  getEffortByProvider(): Record<string, ReasoningEffort> {
    const profiles = readRawProfiles();
    const validIds = new Set(profiles.map((p) => p.id));
    const rawJson = getPref<string>("effortByProvider", "{}");
    const out: Record<string, ReasoningEffort> = {};
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        for (const [id, val] of Object.entries(parsed)) {
          if (validIds.has(id) && typeof val === "string" && VALID_EFFORTS.has(val as ReasoningEffort)) {
            out[id] = val as ReasoningEffort;
          }
        }
      }
    } catch {
      // Ignore malformed pref
    }
    return out;
  },

  setEffortForProvider(profileId: string, effort: ReasoningEffort): void {
    if (!VALID_EFFORTS.has(effort)) {
      return;
    }
    const current = this.getEffortByProvider();
    current[profileId] = effort;
    setPref("effortByProvider", JSON.stringify(current));
  },

  setModelForProvider(profileId: string, model: string): void {
    const trimmed = model.trim();
    if (!trimmed) return;
    const profiles = readRawProfiles();
    const idx = profiles.findIndex((p) => p.id === profileId);
    if (idx === -1) return;
    profiles[idx] = { ...profiles[idx]!, model: trimmed };
    writeRawProfiles(profiles);
  },

  async saveProfile(input: ProviderSaveInput, setActive = false): Promise<ProviderProfile> {
    const sanitized = sanitizeProfile(input.profile);
    if (!sanitized) {
      throw new Error("Invalid provider profile configuration.");
    }

    const profiles = readRawProfiles();
    const existingIdx = profiles.findIndex((p) => p.id === sanitized.id);
    if (existingIdx >= 0) {
      profiles[existingIdx] = sanitized;
    } else {
      profiles.push(sanitized);
    }
    writeRawProfiles(profiles);

    if (typeof input.apiKey === "string") {
      await credentialStore.setApiKey(sanitized.id, input.apiKey);
    }

    const caps = resolveModelCapabilities(
      sanitized.category,
      sanitized.apiStyle,
      sanitized.model,
      sanitized.reasoningEffortsOverride,
      sanitized.baseUrl,
      sanitized.capabilitiesOverride,
    );

    if (caps.isEmbeddingModel) {
      const routing = this.getTaskRouting();
      if (!routing.embedding) {
        this.setTaskRouting({ ...routing, embedding: sanitized.id });
      }
    } else if (setActive || profiles.length === 1) {
      setPref("activeProviderId", sanitized.id);
    }

    return sanitized;
  },

  deleteProfile(profileId: string): void {
    const profiles = readRawProfiles().filter((p) => p.id !== profileId);
    writeRawProfiles(profiles);
    credentialStore.deleteApiKey(profileId);

    const currentActive = getPref<string>("activeProviderId", "");
    if (currentActive === profileId) {
      setPref("activeProviderId", profiles[0]?.id ?? "");
    }

    const routing = this.getTaskRouting();
    let routingChanged = false;
    for (const role of VALID_ROLES) {
      if (routing[role] === profileId) {
        delete routing[role];
        routingChanged = true;
      }
    }
    if (routingChanged) {
      setPref("taskRouting", JSON.stringify(routing));
    }

    const efforts = this.getEffortByProvider();
    if (profileId in efforts) {
      delete efforts[profileId];
      setPref("effortByProvider", JSON.stringify(efforts));
    }
  },

  resolveApiKey(profileId: string, inlineApiKey?: string): string {
    if (typeof inlineApiKey === "string" && inlineApiKey.trim().length > 0) {
      return inlineApiKey.trim();
    }
    return credentialStore.getApiKey(profileId);
  },

  /**
   * Applies conflict-safe imported provider metadata without touching OS-encrypted local API keys (FR-13.3).
   */
  applyImportedMetadata(
    profiles: ProviderProfile[],
    activeProviderId: string | null,
    taskRouting: TaskRoutingConfig,
    effortByProvider: Record<string, ReasoningEffort>,
  ): void {
    const sanitized = profiles
      .map((p) => sanitizeProfile(p))
      .filter((p): p is ProviderProfile => p !== null);
    writeRawProfiles(sanitized);
    if (activeProviderId && sanitized.some((p) => p.id === activeProviderId)) {
      setPref("activeProviderId", activeProviderId);
    } else if (!getPref<string>("activeProviderId", "") && sanitized[0]) {
      setPref("activeProviderId", sanitized[0].id);
    }
    this.setTaskRouting(taskRouting);
    setPref("effortByProvider", JSON.stringify(effortByProvider));
  },
};
