/**
 * Tag- & Collection-Based Local-Only Privacy Guardrail Engine (Epic 14: FR-14.2, NFR-8 & NFR-9).
 *
 * - Canonical `isLocalEndpointUrl()` classifier for local LLM endpoints (Ollama, LM Studio, local vLLM).
 * - Evaluates whether a set of Zotero items / collections may be transmitted to a target LLM or
 *   embedding endpoint under the user's Local-Only Privacy Rules.
 * - Strict **fail-closed** guarantee (NFR-8): when rules are active and targeting a cloud endpoint,
 *   any ambiguous or unreadable item metadata blocks transmission rather than silently sending.
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 */

import type {
  PrivacyGuardConfig,
  PrivacyGuardDecision,
  PrivacyInspectableItem,
  PrivacyMatchDetail,
} from "./types";

export const PRESET_PROTECTED_TAGS = ["confidential", "unpublished", "private"] as const;
export const MAX_PROTECTED_TAGS = 40;
export const MAX_PROTECTED_COLLECTIONS = 60;

export const DEFAULT_PRIVACY_GUARD_CONFIG: PrivacyGuardConfig = {
  enabled: false,
  protectedTags: [],
  protectedCollectionKeys: [],
  blockCloudEmbeddings: true,
};

/**
 * Detects loopback / local-network endpoints (Ollama, LM Studio, local vLLM, local MCP servers).
 * Strictly returns `false` on malformed, empty, or non-HTTP(S) URLs (fail-closed).
 */
export function isLocalEndpointUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return false;
    }
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host === "127.0.0.1" ||
      host.startsWith("127.") ||
      host === "::1" ||
      host === "0.0.0.0"
    );
  } catch {
    return false;
  }
}

export function sanitizePrivacyGuardConfig(raw: unknown): PrivacyGuardConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_PRIVACY_GUARD_CONFIG, protectedTags: [], protectedCollectionKeys: [] };
  }
  const obj = raw as Record<string, unknown>;

  const seenTags = new Set<string>();
  const protectedTags: string[] = [];
  if (Array.isArray(obj.protectedTags)) {
    for (const item of obj.protectedTags) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim().replace(/^#+/, "").trim().slice(0, 64);
      const lower = trimmed.toLowerCase();
      if (!trimmed || seenTags.has(lower)) continue;
      seenTags.add(lower);
      protectedTags.push(trimmed);
      if (protectedTags.length >= MAX_PROTECTED_TAGS) break;
    }
  }

  const seenCols = new Set<string>();
  const protectedCollectionKeys: string[] = [];
  if (Array.isArray(obj.protectedCollectionKeys)) {
    for (const item of obj.protectedCollectionKeys) {
      if (typeof item !== "string") continue;
      const key = item.trim().slice(0, 64);
      if (!key || seenCols.has(key)) continue;
      seenCols.add(key);
      protectedCollectionKeys.push(key);
      if (protectedCollectionKeys.length >= MAX_PROTECTED_COLLECTIONS) break;
    }
  }

  return {
    enabled: Boolean(obj.enabled),
    protectedTags,
    protectedCollectionKeys,
    blockCloudEmbeddings: obj.blockCloudEmbeddings !== false,
  };
}

export function parsePrivacyGuardPref(raw: string | undefined): PrivacyGuardConfig {
  if (!raw || !raw.trim()) {
    return { ...DEFAULT_PRIVACY_GUARD_CONFIG, protectedTags: [], protectedCollectionKeys: [] };
  }
  try {
    return sanitizePrivacyGuardConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PRIVACY_GUARD_CONFIG, protectedTags: [], protectedCollectionKeys: [] };
  }
}

/**
 * Returns true only when the guardrail is enabled AND at least one protected tag or collection is set.
 */
export function isPrivacyGuardActive(config: PrivacyGuardConfig): boolean {
  return (
    Boolean(config.enabled) &&
    (config.protectedTags.length > 0 || config.protectedCollectionKeys.length > 0)
  );
}

/**
 * Expands configured protected collection keys to include all nested descendant subcollections,
 * ensuring that protecting a parent project folder automatically protects its subfolders.
 */
export function expandProtectedCollectionKeys(
  protectedKeys: string[],
  allCollections?: Array<{ key: string; parentKey?: string | null }>,
): Set<string> {
  const result = new Set(protectedKeys.filter(Boolean));
  if (!allCollections || allCollections.length === 0 || result.size === 0) {
    return result;
  }

  const childrenByParent = new Map<string, string[]>();
  for (const col of allCollections) {
    if (col.parentKey) {
      const list = childrenByParent.get(col.parentKey);
      if (list) list.push(col.key);
      else childrenByParent.set(col.parentKey, [col.key]);
    }
  }

  const queue = Array.from(result);
  while (queue.length > 0) {
    const parent = queue.shift()!;
    const children = childrenByParent.get(parent);
    if (!children) continue;
    for (const childKey of children) {
      if (!result.has(childKey)) {
        result.add(childKey);
        queue.push(childKey);
      }
    }
  }

  return result;
}

export interface EvaluatePrivacyGuardrailInput {
  config: PrivacyGuardConfig;
  providerBaseUrl: string;
  items?: PrivacyInspectableItem[];
  touchedCollectionKeys?: string[];
  allCollections?: Array<{ key: string; name?: string; parentKey?: string | null }>;
  /** Any errors encountered while resolving referenced item/collection metadata -> fail closed (NFR-8) */
  inspectionErrors?: Array<{ itemKey: string; reason: string }>;
}

/**
 * Evaluates whether sending the touched items/collections to `providerBaseUrl` is allowed
 * under the configured Local-Only Privacy Guardrail (`FR-14.2` & `NFR-8`).
 */
export function evaluatePrivacyGuardrail(
  input: EvaluatePrivacyGuardrailInput,
): PrivacyGuardDecision {
  const isLocalEndpoint = isLocalEndpointUrl(input.providerBaseUrl);
  if (!isPrivacyGuardActive(input.config)) {
    return { allowed: true, isLocalEndpoint, matches: [] };
  }
  if (isLocalEndpoint) {
    return { allowed: true, isLocalEndpoint: true, matches: [] };
  }

  const tagSet = new Set(input.config.protectedTags.map((t) => t.trim().toLowerCase()).filter(Boolean));
  const canonicalTagByLower = new Map<string, string>();
  for (const t of input.config.protectedTags) {
    canonicalTagByLower.set(t.trim().toLowerCase(), t.trim());
  }

  const expandedColKeys = expandProtectedCollectionKeys(
    input.config.protectedCollectionKeys,
    input.allCollections,
  );
  const colNameByKey = new Map<string, string>();
  for (const col of input.allCollections ?? []) {
    if (col.key && col.name) colNameByKey.set(col.key, col.name);
  }

  const matches: PrivacyMatchDetail[] = [];
  let hasProtectedItemMatch = false;
  let hasProtectedCollectionMatch = false;
  let hasAmbiguousMetadata = false;

  // 1. Check directly touched collections (e.g. collection scope, @collection mention, extraction source)
  for (const colKey of input.touchedCollectionKeys ?? []) {
    if (!colKey) continue;
    if (expandedColKeys.has(colKey)) {
      hasProtectedCollectionMatch = true;
      const colName = colNameByKey.get(colKey) ?? colKey;
      matches.push({
        itemKey: `collection:${colKey}`,
        title: colName,
        matchedTags: [],
        matchedCollectionKeys: [colKey],
        matchedCollectionNames: [colName],
      });
    }
  }

  // 2. Check all inspected Zotero items
  for (const item of input.items ?? []) {
    if (item.metadataAmbiguous) {
      hasAmbiguousMetadata = true;
      matches.push({
        itemKey: item.itemKey,
        title: item.title?.trim() || item.itemKey,
        matchedTags: [],
        matchedCollectionKeys: [],
        ambiguous: true,
        reason: item.metadataError || "Item tags or collections could not be verified.",
      });
      continue;
    }

    const matchedTags: string[] = [];
    const seenMatchedTags = new Set<string>();
    for (const rawTag of item.tags ?? []) {
      const lower = rawTag.trim().toLowerCase();
      if (lower && tagSet.has(lower) && !seenMatchedTags.has(lower)) {
        seenMatchedTags.add(lower);
        matchedTags.push(canonicalTagByLower.get(lower) ?? rawTag.trim());
      }
    }

    const matchedCollectionKeys: string[] = [];
    const matchedCollectionNames: string[] = [];
    for (const ck of item.collectionKeys ?? []) {
      if (ck && expandedColKeys.has(ck) && !matchedCollectionKeys.includes(ck)) {
        matchedCollectionKeys.push(ck);
        matchedCollectionNames.push(colNameByKey.get(ck) ?? ck);
      }
    }

    if (matchedTags.length > 0 || matchedCollectionKeys.length > 0) {
      hasProtectedItemMatch = true;
      matches.push({
        itemKey: item.itemKey,
        title: item.title?.trim() || item.itemKey,
        matchedTags,
        matchedCollectionKeys,
        matchedCollectionNames: matchedCollectionNames.length > 0 ? matchedCollectionNames : undefined,
      });
    }
  }

  // 3. Fail-closed on any metadata inspection failure (NFR-8)
  for (const err of input.inspectionErrors ?? []) {
    hasAmbiguousMetadata = true;
    matches.push({
      itemKey: err.itemKey,
      title: err.itemKey,
      matchedTags: [],
      matchedCollectionKeys: [],
      ambiguous: true,
      reason: err.reason || "Item metadata inspection failed.",
    });
  }

  if (matches.length === 0) {
    return { allowed: true, isLocalEndpoint: false, matches: [] };
  }

  const reason: PrivacyGuardDecision["reason"] = hasProtectedItemMatch
    ? "protected_item"
    : hasProtectedCollectionMatch
      ? "protected_collection"
      : hasAmbiguousMetadata
        ? "metadata_ambiguous"
        : "protected_item";

  return {
    allowed: false,
    isLocalEndpoint: false,
    reason,
    matches,
  };
}
