/**
 * Pure TypeScript Pinned / Favorite Models Strip engine (Epic 23: FR-23.2).
 * Allows users to star up to 4 favorite model routes (providerId + model) with
 * automatic Local / Fast / Reasoning / Vision badges for 1-click quick switching.
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import { isLocalEndpointUrl } from "./privacyGuard";
import { resolveApiStyle, resolveModelCapabilities } from "./providers/catalog";
import type { PinnedModelBadge, PinnedModelRoute, ProviderProfile } from "./types";

export const MAX_PINNED_MODELS = 4;

const VALID_BADGES = new Set<PinnedModelBadge>(["local", "fast", "reasoning", "vision"]);

export function makePinnedModelId(providerId: string, model: string): string {
  return `${providerId.trim()}::${model.trim()}`;
}

export function inferPinnedModelBadge(
  profile: Pick<
    ProviderProfile,
    "category" | "apiStyle" | "baseUrl" | "reasoningEffortsOverride" | "capabilitiesOverride"
  >,
  model: string,
): PinnedModelBadge | undefined {
  if (isLocalEndpointUrl(profile.baseUrl)) {
    return "local";
  }
  const normalized = model.trim().toLowerCase();
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const caps = resolveModelCapabilities(
    profile.category,
    apiStyle,
    model,
    profile.reasoningEffortsOverride,
    profile.baseUrl,
    profile.capabilitiesOverride,
  );

  // Fast / lightweight variants take precedence for the "Fast" badge unless explicitly reasoning-first
  const isExplicitReasoning =
    /\b(o1|o3|o4|r1|qwq|reasoner|thinking)\b/i.test(normalized) ||
    /(?:opus|pro|gpt-5(?:\.\d+)?(?:-pro)?|claude-(?:opus|sonnet)-4)/i.test(normalized);
  const isFastName =
    /(?:mini|nano|flash|haiku|lite|fast|instant|turbo|small|8b|7b|4b|3b)/i.test(normalized);

  if (isFastName && !/\b(o3-mini|o4-mini|r1)\b/i.test(normalized)) {
    return "fast";
  }
  if (isExplicitReasoning || (caps.reasoningEfforts && caps.reasoningEfforts.length > 0)) {
    return "reasoning";
  }
  if (caps.supportsVision) {
    return "vision";
  }
  return undefined;
}

export function sanitizePinnedModels(raw: unknown): PinnedModelRoute[] {
  if (!Array.isArray(raw)) return [];
  const out: PinnedModelRoute[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const providerId = typeof obj.providerId === "string" ? obj.providerId.trim() : "";
    const model = typeof obj.model === "string" ? obj.model.trim() : "";
    if (!providerId || !model) continue;
    const id = makePinnedModelId(providerId, model);
    if (seen.has(id)) continue;
    seen.add(id);
    const label =
      typeof obj.label === "string" && obj.label.trim()
        ? obj.label.trim().slice(0, 48)
        : undefined;
    const badge = VALID_BADGES.has(obj.badge as PinnedModelBadge)
      ? (obj.badge as PinnedModelBadge)
      : undefined;
    out.push({
      id,
      providerId,
      model,
      ...(label ? { label } : {}),
      ...(badge ? { badge } : {}),
    });
    if (out.length >= MAX_PINNED_MODELS) break;
  }
  return out;
}

export function parsePinnedModelsPref(raw: string | undefined | null): PinnedModelRoute[] {
  if (!raw || typeof raw !== "string" || !raw.trim()) return [];
  try {
    return sanitizePinnedModels(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function isModelRoutePinned(
  pinned: readonly PinnedModelRoute[],
  providerId: string,
  model: string,
): boolean {
  const id = makePinnedModelId(providerId, model);
  return pinned.some((entry) => entry.id === id);
}

export function togglePinnedModelRoute(
  current: readonly PinnedModelRoute[],
  target: {
    providerId: string;
    model: string;
    label?: string;
    badge?: PinnedModelBadge;
  },
): {
  next: PinnedModelRoute[];
  toggled: "added" | "removed" | "limit_reached";
} {
  const providerId = target.providerId.trim();
  const model = target.model.trim();
  if (!providerId || !model) {
    return { next: sanitizePinnedModels(current), toggled: "removed" };
  }
  const clean = sanitizePinnedModels(current);
  const id = makePinnedModelId(providerId, model);
  const existingIdx = clean.findIndex((p) => p.id === id);
  if (existingIdx >= 0) {
    const next = [...clean.slice(0, existingIdx), ...clean.slice(existingIdx + 1)];
    return { next, toggled: "removed" };
  }
  if (clean.length >= MAX_PINNED_MODELS) {
    return { next: clean, toggled: "limit_reached" };
  }
  const entry: PinnedModelRoute = {
    id,
    providerId,
    model,
    ...(target.label?.trim() ? { label: target.label.trim().slice(0, 48) } : {}),
    ...(target.badge && VALID_BADGES.has(target.badge) ? { badge: target.badge } : {}),
  };
  return { next: [...clean, entry], toggled: "added" };
}

export function reconcilePinnedModelsWithProviders(
  pinned: readonly PinnedModelRoute[],
  providers: readonly ProviderProfile[],
): PinnedModelRoute[] {
  const byId = new Map(providers.map((p) => [p.id, p]));
  const result: PinnedModelRoute[] = [];
  for (const entry of sanitizePinnedModels(pinned)) {
    const profile = byId.get(entry.providerId);
    if (!profile) continue;
    const badge = entry.badge ?? inferPinnedModelBadge(profile, entry.model);
    result.push({
      ...entry,
      ...(badge ? { badge } : {}),
    });
  }
  return result;
}
