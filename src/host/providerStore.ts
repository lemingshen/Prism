import {
  isDedicatedImageGenerationModel,
  lookupModelContextWindow,
  normalizeBaseUrl,
  PROVIDER_CATEGORY_PRESETS,
  resolveApiStyle,
  resolveModelCapabilities,
  sanitizeAddedModels,
  sanitizeHiddenModels,
  sanitizeModelContextWindows,
} from "../core/providers/catalog";
import { encodeTaskRouteValue, parseTaskRouteValue } from "../core/providers/routing";
import {
  sanitizeMaxOutputTokens,
  sanitizeTemperature,
  sanitizeTopP,
} from "../core/sampling";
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
const VALID_ROLES: TaskRole[] = ["chat", "fast", "vision", "image_generation", "embedding"];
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
    temperature: sanitizeTemperature(raw.temperature),
    topP: sanitizeTopP(raw.topP),
    maxOutputTokens: sanitizeMaxOutputTokens(raw.maxOutputTokens),
    customHeaders: Object.keys(customHeaders).length > 0 ? customHeaders : undefined,
    reasoningEffortsOverride:
      Array.isArray(raw.reasoningEffortsOverride) && raw.reasoningEffortsOverride.length > 0
        ? raw.reasoningEffortsOverride
        : undefined,
    capabilitiesOverride: sanitizeCapabilityOverrides(raw.capabilitiesOverride),
    modelContextWindows: sanitizeModelContextWindows(raw.modelContextWindows),
    addedModels: sanitizeAddedModels(raw.addedModels),
    hiddenModels: sanitizeHiddenModels(raw.hiddenModels),
  };
}

let cachedRawProvidersJson: string | null = null;
let cachedRawProfiles: ProviderProfile[] = [];
let cachedRawRoutingJson: string | null = null;
let cachedRoutingProfilesRef: ProviderProfile[] | null = null;
let cachedTaskRouting: TaskRoutingConfig = {};
let cachedRawEffortJson: string | null = null;
let cachedEffortProfilesRef: ProviderProfile[] | null = null;
let cachedEffortByProvider: Record<string, ReasoningEffort> = {};
let hasCheckedContextMigration = false;

function readRawProfiles(): ProviderProfile[] {
  const rawJson = getPref<string>("providers", "[]");
  if (rawJson === cachedRawProvidersJson) {
    return cachedRawProfiles.slice();
  }
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) {
      cachedRawProvidersJson = rawJson;
      cachedRawProfiles = [];
      return [];
    }
    const profiles = parsed
      .map((entry) => sanitizeProfile(entry as LegacyRawProfile))
      .filter((p): p is ProviderProfile => p !== null);

    // One-time migration: unlock full model context window for profiles previously saved
    // with the old hardcoded 32,000-token default.
    if (!hasCheckedContextMigration) {
      hasCheckedContextMigration = true;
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
        try {
          setPref("migratedAutoContextWindow", true);
        } catch {
          // Ignore in read-only test mocks
        }
      }
    }

    cachedRawProvidersJson = rawJson;
    cachedRawProfiles = profiles;
    return profiles.slice();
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
    temperature: sanitizeTemperature(p.temperature),
    topP: sanitizeTopP(p.topP),
    maxOutputTokens: sanitizeMaxOutputTokens(p.maxOutputTokens),
    customHeaders: p.customHeaders,
    reasoningEffortsOverride: p.reasoningEffortsOverride,
    capabilitiesOverride: p.capabilitiesOverride,
    modelContextWindows: sanitizeModelContextWindows(p.modelContextWindows),
    addedModels: sanitizeAddedModels(p.addedModels),
    hiddenModels: sanitizeHiddenModels(p.hiddenModels),
  }));
  const serialized = JSON.stringify(clean);
  setPref("providers", serialized);
  cachedRawProvidersJson = serialized;
  cachedRawProfiles = clean;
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
        lookupModelContextWindow(profile.modelContextWindows, profile.model),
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
        lookupModelContextWindow(p.modelContextWindows, p.model),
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
    const rawJson = getPref<string>("taskRouting", "{}");
    if (rawJson === cachedRawRoutingJson && cachedRoutingProfilesRef === cachedRawProfiles) {
      return { ...cachedTaskRouting };
    }
    const validIds = new Set(profiles.map((p) => p.id));
    const routing: TaskRoutingConfig = {};
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        for (const role of VALID_ROLES) {
          const val = parsed[role];
          if (typeof val !== "string") continue;
          const target = parseTaskRouteValue(val);
          if (target && validIds.has(target.profileId)) {
            routing[role] = encodeTaskRouteValue(target.profileId, target.model);
          }
        }
      }
    } catch (err) {
      logger.error(err, "Failed to parse Prism taskRouting preference");
    }
    cachedRawRoutingJson = rawJson;
    cachedRoutingProfilesRef = cachedRawProfiles;
    cachedTaskRouting = routing;
    return { ...routing };
  },

  setTaskRouting(next: TaskRoutingConfig): TaskRoutingConfig {
    const profiles = readRawProfiles();
    const validIds = new Set(profiles.map((p) => p.id));
    const clean: TaskRoutingConfig = {};
    for (const role of VALID_ROLES) {
      const val = next[role];
      if (typeof val !== "string") continue;
      const target = parseTaskRouteValue(val);
      if (target && validIds.has(target.profileId)) {
        clean[role] = encodeTaskRouteValue(target.profileId, target.model);
      }
    }
    setPref("taskRouting", JSON.stringify(clean));
    if (clean.chat) {
      const chatTarget = parseTaskRouteValue(clean.chat);
      if (chatTarget) {
        setPref("activeProviderId", chatTarget.profileId);
        if (chatTarget.model) {
          this.setModelForProvider(chatTarget.profileId, chatTarget.model);
        }
      }
    }
    return clean;
  },

  getCachedModelsByProvider(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    try {
      const raw = getPref<string>("cachedModelsByProvider", "{}");
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object") return out;
      const validIds = new Set(readRawProfiles().map((p) => p.id));
      for (const [id, list] of Object.entries(parsed as Record<string, unknown>)) {
        if (!validIds.has(id) || !Array.isArray(list)) continue;
        const cleaned = list
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .slice(0, 100);
        if (cleaned.length > 0) {
          out[id] = cleaned;
        }
      }
    } catch {
      // Ignore malformed cache pref
    }
    return out;
  },

  getEffortByProvider(): Record<string, ReasoningEffort> {
    const profiles = readRawProfiles();
    const rawJson = getPref<string>("effortByProvider", "{}");
    if (rawJson === cachedRawEffortJson && cachedEffortProfilesRef === cachedRawProfiles) {
      return { ...cachedEffortByProvider };
    }
    const validIds = new Set(profiles.map((p) => p.id));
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
    cachedRawEffortJson = rawJson;
    cachedEffortProfilesRef = cachedRawProfiles;
    cachedEffortByProvider = out;
    return { ...out };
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

  mergeModelContextWindows(
    profileId: string,
    incoming: Record<string, number> | undefined,
  ): boolean {
    const cleaned = sanitizeModelContextWindows(incoming);
    if (!cleaned) return false;
    const profiles = readRawProfiles();
    const idx = profiles.findIndex((p) => p.id === profileId);
    if (idx === -1) return false;
    const current = profiles[idx]!.modelContextWindows ?? {};
    let changed = false;
    const merged: Record<string, number> = { ...current };
    for (const [modelId, tokens] of Object.entries(cleaned)) {
      if (merged[modelId] !== tokens) {
        merged[modelId] = tokens;
        changed = true;
      }
    }
    if (!changed) return false;
    profiles[idx] = {
      ...profiles[idx]!,
      modelContextWindows: sanitizeModelContextWindows(merged),
    };
    writeRawProfiles(profiles);
    return true;
  },

  async saveProfile(input: ProviderSaveInput, setActive = false): Promise<ProviderProfile> {
    const sanitized = sanitizeProfile(input.profile);
    if (!sanitized) {
      throw new Error("Invalid provider profile configuration.");
    }

    const profiles = readRawProfiles();
    const existingIdx = profiles.findIndex((p) => p.id === sanitized.id);
    if (existingIdx >= 0) {
      const existing = profiles[existingIdx]!;
      const mergedModelContextWindows = sanitizeModelContextWindows({
        ...(existing.modelContextWindows ?? {}),
        ...(sanitized.modelContextWindows ?? {}),
      });
      sanitized.modelContextWindows = mergedModelContextWindows;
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
      lookupModelContextWindow(sanitized.modelContextWindows, sanitized.model),
    );

    if (caps.isEmbeddingModel) {
      const routing = this.getTaskRouting();
      if (!routing.embedding) {
        this.setTaskRouting({
          ...routing,
          embedding: encodeTaskRouteValue(sanitized.id, sanitized.model),
        });
      }
    } else if (isDedicatedImageGenerationModel(sanitized.model)) {
      const routing = this.getTaskRouting();
      if (!routing.image_generation) {
        this.setTaskRouting({
          ...routing,
          image_generation: encodeTaskRouteValue(sanitized.id, sanitized.model),
        });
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
      const parsed = parseTaskRouteValue(routing[role]);
      if (parsed?.profileId === profileId) {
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
