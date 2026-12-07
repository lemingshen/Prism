/**
 * Epic 44 — Living Collection Knowledge Hub (Cross-Chat Project Memory)
 *
 * Pure TypeScript core engine (zero Zotero/DOM dependencies, 100% unit-testable in Vitest):
 * - FR-44.1: Immutable UUID memory items (`finding | conflict | glossary | hypothesis`),
 *   strict character budget enforcement (`<= 2,500` chars default), byte-for-byte deterministic
 *   sorting for Anthropic/OpenAI/Gemini prompt-cache stability, and conflict-free LWW + tombstone
 *   multi-device merge.
 * - FR-44.2: Cross-studio draft builders for pinned chat turns, Contradiction Radar, Research Gaps,
 *   Math & Table Audit, Research Extraction Matrix, and Research Canvas synthesis notes.
 * - FR-44.3: Fail-closed Privacy Guardrail isolation ensuring entries sourced from protected papers
 *   or protected collections are never leaked into cloud-bound chat prompts.
 */

import type {
  ChatNode,
  CollectionMemoryDraftInput,
  CollectionMemoryHub,
  CollectionMemoryItem,
  CollectionMemorySection,
  CollectionMemorySourceKind,
  CollectionMemoryStore,
  CollectionMemoryTombstone,
  ContradictionRadarReport,
  MathTableAuditReport,
  ResearchCanvasNode,
  ResearchGapsPayload,
} from "./types";

export const COLLECTION_MEMORY_SCHEMA_VERSION = 1 as const;
export const DEFAULT_COLLECTION_MEMORY_MAX_CHARS = 2_500;
export const MIN_COLLECTION_MEMORY_MAX_CHARS = 600;
export const MAX_COLLECTION_MEMORY_MAX_CHARS = 4_000;
export const COLLECTION_MEMORY_BUDGET_PRESETS = [1_500, 2_500, 3_500] as const;
export const MAX_MEMORY_TITLE_CHARS = 140;
export const MAX_MEMORY_CONTENT_CHARS = 700;
export const MAX_MEMORY_ITEMS_PER_HUB = 250;
export const MAX_MEMORY_TOMBSTONES_PER_HUB = 500;
export const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export const COLLECTION_MEMORY_SECTIONS: readonly CollectionMemorySection[] = [
  "finding",
  "conflict",
  "glossary",
  "hypothesis",
] as const;

const VALID_SECTIONS = new Set<string>(COLLECTION_MEMORY_SECTIONS);
const VALID_SOURCE_KINDS = new Set<string>([
  "manual",
  "chat_pin",
  "contradiction_radar",
  "research_gaps",
  "math_audit",
  "extraction_matrix",
  "canvas_note",
]);

const SECTION_PROMPT_HEADINGS: Record<CollectionMemorySection, string> = {
  finding: "Established Findings & Consensus",
  conflict: "Open Questions & Conflicts",
  glossary: "Canonical Terminology, Datasets & Metrics",
  hypothesis: "Active Hypotheses & Notes",
};

const SECTION_EXPORT_HEADINGS: Record<CollectionMemorySection, string> = {
  finding: "Established Findings & Consensus",
  conflict: "Open Questions & Conflicts",
  glossary: "Canonical Terminology, Datasets & Metrics",
  hypothesis: "Active Hypotheses & Notes",
};

export function clampCollectionMemoryMaxChars(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_COLLECTION_MEMORY_MAX_CHARS;
  }
  return Math.min(
    MAX_COLLECTION_MEMORY_MAX_CHARS,
    Math.max(MIN_COLLECTION_MEMORY_MAX_CHARS, Math.round(raw)),
  );
}

function normalizeInlineText(raw: string, maxChars: number): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function normalizeMultilineText(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function createMemoryId(now: number, seedHint = ""): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `mem-${crypto.randomUUID()}`;
  }
  let hash = 0x811c9dc5;
  const seed = `${now}:${seedHint}:${Math.random().toString(36).slice(2, 10)}`;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `mem-${now.toString(36)}-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function createEmptyCollectionMemoryStore(now = Date.now()): CollectionMemoryStore {
  return {
    schemaVersion: COLLECTION_MEMORY_SCHEMA_VERSION,
    globalEnabled: true,
    hubs: {},
    updatedAt: now,
  };
}

export function createEmptyCollectionMemoryHub(
  collectionKey: string,
  collectionName?: string,
  libraryID?: number,
  now = Date.now(),
): CollectionMemoryHub {
  const key = collectionKey.trim();
  return {
    collectionKey: key,
    collectionName: (collectionName ?? "").trim() || key,
    ...(typeof libraryID === "number" && Number.isFinite(libraryID) ? { libraryID } : {}),
    enabled: true,
    maxPromptChars: DEFAULT_COLLECTION_MEMORY_MAX_CHARS,
    items: [],
    tombstones: [],
    updatedAt: now,
  };
}

export function sanitizeCollectionMemoryItem(raw: unknown): CollectionMemoryItem | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!id) return null;

  const section: CollectionMemorySection =
    typeof obj.section === "string" && VALID_SECTIONS.has(obj.section)
      ? (obj.section as CollectionMemorySection)
      : "finding";
  const title =
    typeof obj.title === "string" ? normalizeInlineText(obj.title, MAX_MEMORY_TITLE_CHARS) : "";
  const content =
    typeof obj.content === "string"
      ? normalizeMultilineText(obj.content, MAX_MEMORY_CONTENT_CHARS)
      : "";
  if (!title && !content) return null;

  const sourceKind: CollectionMemorySourceKind =
    typeof obj.sourceKind === "string" && VALID_SOURCE_KINDS.has(obj.sourceKind)
      ? (obj.sourceKind as CollectionMemorySourceKind)
      : "manual";

  const sourceItemKey =
    typeof obj.sourceItemKey === "string" && obj.sourceItemKey.trim()
      ? obj.sourceItemKey.trim()
      : undefined;
  const sourceLibraryId =
    typeof obj.sourceLibraryId === "number" && Number.isFinite(obj.sourceLibraryId)
      ? Math.round(obj.sourceLibraryId)
      : undefined;
  const sourceItemTitle =
    typeof obj.sourceItemTitle === "string" && obj.sourceItemTitle.trim()
      ? normalizeInlineText(obj.sourceItemTitle, 160)
      : undefined;
  const sourceAuthorYear =
    typeof obj.sourceAuthorYear === "string" && obj.sourceAuthorYear.trim()
      ? normalizeInlineText(obj.sourceAuthorYear, 80)
      : undefined;
  const pageNumber =
    typeof obj.pageNumber === "number" && Number.isFinite(obj.pageNumber) && obj.pageNumber >= 1
      ? Math.round(obj.pageNumber)
      : undefined;
  const sourceCollectionKeys = Array.isArray(obj.sourceCollectionKeys)
    ? Array.from(
        new Set(
          obj.sourceCollectionKeys
            .filter((k): k is string => typeof k === "string" && Boolean(k.trim()))
            .map((k) => k.trim()),
        ),
      ).sort((a, b) => a.localeCompare(b))
    : undefined;
  const capturedFromProtectedSource = obj.capturedFromProtectedSource === true ? true : undefined;
  const badge =
    typeof obj.badge === "string" && obj.badge.trim()
      ? normalizeInlineText(obj.badge, 40)
      : undefined;
  const pinned = obj.pinned === true ? true : undefined;

  const createdAt =
    typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt) ? obj.createdAt : 0;
  const updatedAt =
    typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
      ? Math.max(createdAt, obj.updatedAt)
      : createdAt;

  return {
    id,
    section,
    title: title || normalizeInlineText(content, 80),
    content: content || title,
    sourceKind,
    ...(sourceItemKey ? { sourceItemKey } : {}),
    ...(sourceLibraryId !== undefined ? { sourceLibraryId } : {}),
    ...(sourceItemTitle ? { sourceItemTitle } : {}),
    ...(sourceAuthorYear ? { sourceAuthorYear } : {}),
    ...(pageNumber !== undefined ? { pageNumber } : {}),
    ...(sourceCollectionKeys && sourceCollectionKeys.length > 0 ? { sourceCollectionKeys } : {}),
    ...(capturedFromProtectedSource ? { capturedFromProtectedSource: true } : {}),
    ...(badge ? { badge } : {}),
    ...(pinned ? { pinned: true } : {}),
    createdAt,
    updatedAt,
  };
}

function sanitizeTombstones(raw: unknown): CollectionMemoryTombstone[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, number>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const deletedAt =
      typeof obj.deletedAt === "number" && Number.isFinite(obj.deletedAt) ? obj.deletedAt : 0;
    if (!id) continue;
    const prev = byId.get(id);
    if (prev === undefined || deletedAt > prev) {
      byId.set(id, deletedAt);
    }
  }
  return Array.from(byId.entries())
    .map(([id, deletedAt]) => ({ id, deletedAt }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function sanitizeCollectionMemoryHub(
  raw: unknown,
  fallbackKey?: string,
): CollectionMemoryHub | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const collectionKey =
    typeof obj.collectionKey === "string" && obj.collectionKey.trim()
      ? obj.collectionKey.trim()
      : (fallbackKey ?? "").trim();
  if (!collectionKey) return null;

  const collectionName =
    typeof obj.collectionName === "string" && obj.collectionName.trim()
      ? normalizeInlineText(obj.collectionName, 140)
      : collectionKey;

  const libraryID =
    typeof obj.libraryID === "number" && Number.isFinite(obj.libraryID)
      ? Math.round(obj.libraryID)
      : undefined;

  const tombstones = sanitizeTombstones(obj.tombstones);
  const tombstoneById = new Map(tombstones.map((t) => [t.id, t.deletedAt]));

  const itemMap = new Map<string, CollectionMemoryItem>();
  if (Array.isArray(obj.items)) {
    for (const rawItem of obj.items) {
      const item = sanitizeCollectionMemoryItem(rawItem);
      if (!item) continue;
      const tombAt = tombstoneById.get(item.id);
      if (tombAt !== undefined && tombAt >= item.updatedAt) {
        continue;
      }
      const existing = itemMap.get(item.id);
      if (!existing || item.updatedAt > existing.updatedAt) {
        itemMap.set(item.id, item);
      }
    }
  }

  const items = Array.from(itemMap.values())
    .sort(compareMemoryItemsDeterministically)
    .slice(0, MAX_MEMORY_ITEMS_PER_HUB);

  const updatedAt =
    typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;

  return {
    collectionKey,
    collectionName,
    ...(libraryID !== undefined ? { libraryID } : {}),
    enabled: obj.enabled !== false,
    maxPromptChars: clampCollectionMemoryMaxChars(obj.maxPromptChars),
    items,
    tombstones,
    updatedAt,
  };
}

export function sanitizeCollectionMemoryStore(raw: unknown): CollectionMemoryStore {
  if (!raw || typeof raw !== "object") {
    return createEmptyCollectionMemoryStore(0);
  }
  const obj = raw as Record<string, unknown>;
  const hubs: Record<string, CollectionMemoryHub> = {};
  if (obj.hubs && typeof obj.hubs === "object") {
    for (const [key, rawHub] of Object.entries(obj.hubs as Record<string, unknown>)) {
      const hub = sanitizeCollectionMemoryHub(rawHub, key);
      if (hub) {
        hubs[hub.collectionKey] = hub;
      }
    }
  }
  const updatedAt =
    typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0;
  return {
    schemaVersion: COLLECTION_MEMORY_SCHEMA_VERSION,
    globalEnabled: obj.globalEnabled !== false,
    hubs,
    updatedAt,
  };
}

/**
 * Deterministic canonical comparator used both for persistence and for `<collection_memory>`
 * prompt serialization so prompt-cache prefixes stay byte-for-byte stable across runs.
 */
export function compareMemoryItemsDeterministically(
  a: CollectionMemoryItem,
  b: CollectionMemoryItem,
): number {
  const secDiff =
    COLLECTION_MEMORY_SECTIONS.indexOf(a.section) - COLLECTION_MEMORY_SECTIONS.indexOf(b.section);
  if (secDiff !== 0) return secDiff;
  const pinDiff = (a.pinned ? 0 : 1) - (b.pinned ? 0 : 1);
  if (pinDiff !== 0) return pinDiff;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id.localeCompare(b.id);
}

/**
 * Conflict-free LWW + tombstone merge across two devices (`FR-44.1`).
 * - Deleted entries stay deleted unless re-edited strictly after `deletedAt`.
 * - Concurrent additions on both devices are preserved deterministically.
 */
export function mergeCollectionMemoryStores(
  localRaw: CollectionMemoryStore,
  remoteRaw: CollectionMemoryStore,
  now = Date.now(),
): CollectionMemoryStore {
  const local = sanitizeCollectionMemoryStore(localRaw);
  const remote = sanitizeCollectionMemoryStore(remoteRaw);

  const allKeys = Array.from(
    new Set([...Object.keys(local.hubs), ...Object.keys(remote.hubs)]),
  ).sort((a, b) => a.localeCompare(b));

  const mergedHubs: Record<string, CollectionMemoryHub> = {};

  for (const key of allKeys) {
    const lh = local.hubs[key];
    const rh = remote.hubs[key];
    if (!lh && rh) {
      mergedHubs[key] = rh;
      continue;
    }
    if (lh && !rh) {
      mergedHubs[key] = lh;
      continue;
    }
    if (!lh || !rh) continue;

    // 1. Merge tombstones taking max(deletedAt) per ID
    const tombstoneMap = new Map<string, number>();
    for (const t of [...lh.tombstones, ...rh.tombstones]) {
      const prev = tombstoneMap.get(t.id);
      if (prev === undefined || t.deletedAt > prev) {
        tombstoneMap.set(t.id, t.deletedAt);
      }
    }

    // 2. Merge live items by ID using LWW (`updatedAt`)
    const itemMap = new Map<string, CollectionMemoryItem>();
    for (const item of lh.items) {
      itemMap.set(item.id, item);
    }
    for (const rItem of rh.items) {
      const lItem = itemMap.get(rItem.id);
      if (!lItem) {
        itemMap.set(rItem.id, rItem);
      } else if (rItem.updatedAt > lItem.updatedAt) {
        itemMap.set(rItem.id, rItem);
      } else if (rItem.updatedAt === lItem.updatedAt) {
        // Deterministic tie-breaker when timestamps collide identically
        const lSig = `${lItem.title}\0${lItem.content}\0${lItem.section}\0${Boolean(lItem.pinned)}`;
        const rSig = `${rItem.title}\0${rItem.content}\0${rItem.section}\0${Boolean(rItem.pinned)}`;
        if (rSig.localeCompare(lSig) > 0) {
          itemMap.set(rItem.id, rItem);
        }
      }
    }

    // 3. Apply tombstone dominance (`deletedAt >= updatedAt` keeps item deleted)
    const survivingItems: CollectionMemoryItem[] = [];
    for (const item of itemMap.values()) {
      const tombAt = tombstoneMap.get(item.id);
      if (tombAt !== undefined && tombAt >= item.updatedAt) {
        continue;
      }
      if (tombAt !== undefined && item.updatedAt > tombAt) {
        // Re-created or edited strictly after deletion
        tombstoneMap.delete(item.id);
      }
      survivingItems.push(item);
    }
    survivingItems.sort(compareMemoryItemsDeterministically);

    // 4. Prune very old tombstones only if count exceeds cap
    let mergedTombstones: CollectionMemoryTombstone[] = Array.from(tombstoneMap.entries())
      .map(([id, deletedAt]) => ({ id, deletedAt }))
      .sort((a, b) => b.deletedAt - a.deletedAt);
    if (mergedTombstones.length > MAX_MEMORY_TOMBSTONES_PER_HUB) {
      const cutoff = now - TOMBSTONE_RETENTION_MS;
      const fresh = mergedTombstones.filter((t) => t.deletedAt >= cutoff);
      mergedTombstones = (fresh.length > 0 ? fresh : mergedTombstones).slice(
        0,
        MAX_MEMORY_TOMBSTONES_PER_HUB,
      );
    }
    mergedTombstones.sort((a, b) => a.id.localeCompare(b.id));

    const winnerMeta = rh.updatedAt > lh.updatedAt ? rh : lh;
    mergedHubs[key] = {
      collectionKey: key,
      collectionName: winnerMeta.collectionName || lh.collectionName || rh.collectionName || key,
      ...(winnerMeta.libraryID !== undefined ? { libraryID: winnerMeta.libraryID } : {}),
      enabled: winnerMeta.enabled,
      maxPromptChars: clampCollectionMemoryMaxChars(winnerMeta.maxPromptChars),
      items: survivingItems.slice(0, MAX_MEMORY_ITEMS_PER_HUB),
      tombstones: mergedTombstones,
      updatedAt: Math.max(lh.updatedAt, rh.updatedAt),
    };
  }

  const globalWinner = remote.updatedAt > local.updatedAt ? remote : local;
  return {
    schemaVersion: COLLECTION_MEMORY_SCHEMA_VERSION,
    globalEnabled: globalWinner.globalEnabled,
    hubs: mergedHubs,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  };
}

export function upsertCollectionMemoryItems(
  store: CollectionMemoryStore,
  params: {
    collectionKey: string;
    collectionName?: string;
    libraryID?: number;
    drafts: CollectionMemoryDraftInput[];
    now?: number;
  },
): { store: CollectionMemoryStore; savedItems: CollectionMemoryItem[] } {
  const now = params.now ?? Date.now();
  const key = params.collectionKey.trim();
  if (!key || params.drafts.length === 0) {
    return { store, savedItems: [] };
  }

  const existingHub =
    store.hubs[key] ??
    createEmptyCollectionMemoryHub(key, params.collectionName, params.libraryID, now);
  const itemById = new Map(existingHub.items.map((item) => [item.id, item]));
  const tombstoneById = new Map(existingHub.tombstones.map((t) => [t.id, t]));
  const savedItems: CollectionMemoryItem[] = [];

  for (let idx = 0; idx < params.drafts.length; idx += 1) {
    const draft = params.drafts[idx]!;
    const title = normalizeInlineText(draft.title || "", MAX_MEMORY_TITLE_CHARS);
    const content = normalizeMultilineText(draft.content || "", MAX_MEMORY_CONTENT_CHARS);
    if (!title && !content) continue;

    const section: CollectionMemorySection = VALID_SECTIONS.has(draft.section)
      ? draft.section
      : "finding";
    const sourceKind: CollectionMemorySourceKind =
      draft.sourceKind && VALID_SOURCE_KINDS.has(draft.sourceKind) ? draft.sourceKind : "manual";

    const requestedId = draft.id?.trim();
    const normalizedTitleKey = (title || normalizeInlineText(content, 80)).toLowerCase();
    const draftItemKey = (draft.sourceItemKey ?? "").trim();
    // Idempotent deduplication: repeated clicks of "Save to Project Memory" on the same finding
    // update the existing entry in-place (preserving UUID & prompt-cache stability) instead of duplicating.
    let existing = requestedId ? itemById.get(requestedId) : undefined;
    if (!existing && !requestedId) {
      for (const candidate of itemById.values()) {
        if (
          candidate.section === section &&
          candidate.title.trim().toLowerCase() === normalizedTitleKey &&
          (candidate.sourceItemKey ?? "").trim() === draftItemKey
        ) {
          existing = candidate;
          break;
        }
      }
    }
    const id = existing?.id || requestedId || createMemoryId(now + idx, `${key}:${title}`);
    const ts = now + idx;

    const mergedCollectionKeys = Array.from(
      new Set([
        ...(existing?.sourceCollectionKeys ?? []),
        ...(draft.sourceCollectionKeys ?? []).map((k) => k.trim()).filter(Boolean),
      ]),
    ).sort((a, b) => a.localeCompare(b));

    const item: CollectionMemoryItem = {
      id,
      section,
      title: title || normalizeInlineText(content, 80),
      content: content || title,
      sourceKind: existing?.sourceKind && !draft.sourceKind ? existing.sourceKind : sourceKind,
      ...(draft.sourceItemKey ?? existing?.sourceItemKey
        ? { sourceItemKey: (draft.sourceItemKey ?? existing?.sourceItemKey)!.trim() }
        : {}),
      ...(draft.sourceLibraryId ?? existing?.sourceLibraryId
        ? { sourceLibraryId: draft.sourceLibraryId ?? existing?.sourceLibraryId }
        : {}),
      ...(draft.sourceItemTitle ?? existing?.sourceItemTitle
        ? {
            sourceItemTitle: normalizeInlineText(
              (draft.sourceItemTitle ?? existing?.sourceItemTitle)!,
              160,
            ),
          }
        : {}),
      ...(draft.sourceAuthorYear ?? existing?.sourceAuthorYear
        ? {
            sourceAuthorYear: normalizeInlineText(
              (draft.sourceAuthorYear ?? existing?.sourceAuthorYear)!,
              80,
            ),
          }
        : {}),
      ...(typeof (draft.pageNumber ?? existing?.pageNumber) === "number" &&
      (draft.pageNumber ?? existing?.pageNumber)! >= 1
        ? { pageNumber: Math.round((draft.pageNumber ?? existing?.pageNumber)!) }
        : {}),
      ...(mergedCollectionKeys.length > 0 ? { sourceCollectionKeys: mergedCollectionKeys } : {}),
      ...(draft.capturedFromProtectedSource === true || existing?.capturedFromProtectedSource === true
        ? { capturedFromProtectedSource: true }
        : {}),
      ...(draft.badge ?? existing?.badge
        ? { badge: normalizeInlineText((draft.badge ?? existing?.badge)!, 40) }
        : {}),
      ...(draft.pinned !== undefined
        ? draft.pinned
          ? { pinned: true }
          : {}
        : existing?.pinned
          ? { pinned: true }
          : {}),
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
    };

    itemById.set(item.id, item);
    tombstoneById.delete(item.id);
    savedItems.push(item);
  }

  if (savedItems.length === 0) {
    return { store, savedItems: [] };
  }

  const nextItems = Array.from(itemById.values())
    .sort(compareMemoryItemsDeterministically)
    .slice(0, MAX_MEMORY_ITEMS_PER_HUB);

  const nextHub: CollectionMemoryHub = {
    ...existingHub,
    collectionName: (params.collectionName ?? "").trim() || existingHub.collectionName || key,
    ...(params.libraryID !== undefined ? { libraryID: params.libraryID } : {}),
    items: nextItems,
    tombstones: Array.from(tombstoneById.values()).sort((a, b) => a.id.localeCompare(b.id)),
    updatedAt: now + params.drafts.length,
  };

  return {
    store: {
      ...store,
      hubs: {
        ...store.hubs,
        [key]: nextHub,
      },
      updatedAt: nextHub.updatedAt,
    },
    savedItems,
  };
}

export function deleteCollectionMemoryItem(
  store: CollectionMemoryStore,
  collectionKey: string,
  itemId: string,
  now = Date.now(),
): CollectionMemoryStore {
  const key = collectionKey.trim();
  const id = itemId.trim();
  const hub = store.hubs[key];
  if (!hub || !id) return store;

  const remaining = hub.items.filter((item) => item.id !== id);
  if (remaining.length === hub.items.length) return store;

  const tombstones = [
    ...hub.tombstones.filter((t) => t.id !== id),
    { id, deletedAt: now },
  ].sort((a, b) => a.id.localeCompare(b.id));

  const nextHub: CollectionMemoryHub = {
    ...hub,
    items: remaining,
    tombstones,
    updatedAt: now,
  };

  return {
    ...store,
    hubs: {
      ...store.hubs,
      [key]: nextHub,
    },
    updatedAt: now,
  };
}

export function setCollectionMemoryHubEnabled(
  store: CollectionMemoryStore,
  collectionKey: string,
  enabled: boolean,
  collectionName?: string,
  now = Date.now(),
): CollectionMemoryStore {
  const key = collectionKey.trim();
  if (!key) return store;
  const existing = store.hubs[key] ?? createEmptyCollectionMemoryHub(key, collectionName, undefined, now);
  const nextHub: CollectionMemoryHub = {
    ...existing,
    collectionName: (collectionName ?? "").trim() || existing.collectionName || key,
    enabled,
    updatedAt: now,
  };
  return {
    ...store,
    hubs: {
      ...store.hubs,
      [key]: nextHub,
    },
    updatedAt: now,
  };
}

export function setCollectionMemoryGlobalEnabled(
  store: CollectionMemoryStore,
  enabled: boolean,
  now = Date.now(),
): CollectionMemoryStore {
  return {
    ...store,
    globalEnabled: enabled,
    updatedAt: now,
  };
}

export function updateCollectionMemoryHubSettings(
  store: CollectionMemoryStore,
  collectionKey: string,
  updates: { maxPromptChars?: number; collectionName?: string },
  now = Date.now(),
): CollectionMemoryStore {
  const key = collectionKey.trim();
  if (!key) return store;
  const existing =
    store.hubs[key] ?? createEmptyCollectionMemoryHub(key, updates.collectionName, undefined, now);
  const nextHub: CollectionMemoryHub = {
    ...existing,
    collectionName: (updates.collectionName ?? "").trim() || existing.collectionName || key,
    maxPromptChars:
      updates.maxPromptChars !== undefined
        ? clampCollectionMemoryMaxChars(updates.maxPromptChars)
        : clampCollectionMemoryMaxChars(existing.maxPromptChars),
    updatedAt: now,
  };
  return {
    ...store,
    hubs: {
      ...store.hubs,
      [key]: nextHub,
    },
    updatedAt: now,
  };
}

// ============================================================================
// FR-44.1 & FR-44.3: Deterministic, Budget-Bounded, Fail-Closed Prompt Serializer
// ============================================================================

export interface CollectionMemoryPrivacyFilter {
  /** True when the outgoing request targets a local LLM endpoint (`isLocalEndpointUrl`) */
  isLocalProvider: boolean;
  /** Fail closed for cloud providers when privacy metadata/hierarchy could not be verified */
  failClosedAllCloud?: boolean;
  /** Item keys flagged by Privacy Guardrails (protected tags or protected collections) */
  protectedItemKeys?: ReadonlySet<string>;
  /** Collection keys (including expanded subcollections) flagged by Privacy Guardrails */
  protectedCollectionKeys?: ReadonlySet<string>;
  /** Source item keys whose privacy metadata could not be verified (treated fail-closed on cloud) */
  unverifiedItemKeys?: ReadonlySet<string>;
}

export interface SerializedCollectionMemoryResult {
  promptBlock: string;
  charCount: number;
  maxChars: number;
  includedCount: number;
  omittedForBudgetCount: number;
  strippedForPrivacyCount: number;
  activeHubKeys: string[];
  activeHubNames: string[];
}

export function isMemoryItemBlockedForCloud(
  item: CollectionMemoryItem,
  hubCollectionKey: string,
  filter: CollectionMemoryPrivacyFilter,
): boolean {
  if (filter.isLocalProvider) return false;
  if (filter.failClosedAllCloud) return true;
  if (filter.protectedCollectionKeys?.has(hubCollectionKey)) return true;
  if (item.capturedFromProtectedSource) return true;
  if (item.sourceItemKey) {
    if (filter.protectedItemKeys?.has(item.sourceItemKey)) return true;
    if (filter.unverifiedItemKeys?.has(item.sourceItemKey)) return true;
  }
  if (item.sourceCollectionKeys && filter.protectedCollectionKeys) {
    for (const ck of item.sourceCollectionKeys) {
      if (filter.protectedCollectionKeys.has(ck)) return true;
    }
  }
  return false;
}

function formatMemoryItemPromptLine(item: CollectionMemoryItem): string {
  const provenanceParts: string[] = [];
  if (item.sourceAuthorYear) {
    provenanceParts.push(item.sourceAuthorYear);
  } else if (item.sourceItemTitle) {
    provenanceParts.push(normalizeInlineText(item.sourceItemTitle, 44));
  }
  if (typeof item.pageNumber === "number" && item.pageNumber >= 1) {
    provenanceParts.push(`p.${item.pageNumber}`);
  }
  const provSuffix = provenanceParts.length > 0 ? ` [${provenanceParts.join(", ")}]` : "";
  const compactContent = item.content.replace(/\s+/g, " ").trim();
  const compactTitle = item.title.replace(/\s+/g, " ").trim();
  const sameText =
    compactContent.toLowerCase() === compactTitle.toLowerCase() ||
    compactContent.toLowerCase().startsWith(compactTitle.toLowerCase());
  const body = sameText ? compactContent : `${compactTitle}: ${compactContent}`;
  return `- ${body}${provSuffix}`;
}

/**
 * Serializes active collection hubs into a strictly bounded, byte-for-byte deterministic
 * `<collection_memory>` system prompt prefix (`FR-44.1` & `FR-44.3`).
 */
export function serializeCollectionMemoryPrompt(params: {
  hubs: CollectionMemoryHub[];
  globalEnabled?: boolean;
  maxChars?: number;
  privacyFilter?: CollectionMemoryPrivacyFilter;
}): SerializedCollectionMemoryResult {
  const globalEnabled = params.globalEnabled !== false;
  const privacy: CollectionMemoryPrivacyFilter = params.privacyFilter ?? {
    isLocalProvider: false,
  };

  // Deduplicate & sort hubs deterministically by collectionKey
  const hubByKey = new Map<string, CollectionMemoryHub>();
  for (const hub of params.hubs) {
    if (!hub || !hub.enabled || hub.items.length === 0) continue;
    hubByKey.set(hub.collectionKey, hub);
  }
  const sortedHubs = Array.from(hubByKey.values()).sort((a, b) =>
    a.collectionKey.localeCompare(b.collectionKey),
  );

  // Determine effective character cap (strictly <= explicit override or tightest hub cap, default 2500)
  const hubCaps = sortedHubs
    .map((h) => h.maxPromptChars)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const maxChars = clampCollectionMemoryMaxChars(
    params.maxChars ?? (hubCaps.length > 0 ? Math.min(...hubCaps) : DEFAULT_COLLECTION_MEMORY_MAX_CHARS),
  );

  if (!globalEnabled || sortedHubs.length === 0) {
    return {
      promptBlock: "",
      charCount: 0,
      maxChars,
      includedCount: 0,
      omittedForBudgetCount: 0,
      strippedForPrivacyCount: 0,
      activeHubKeys: [],
      activeHubNames: [],
    };
  }

  // Filter items fail-closed for privacy first
  let strippedForPrivacyCount = 0;
  const eligibleHubs: Array<{ hub: CollectionMemoryHub; items: CollectionMemoryItem[] }> = [];

  for (const hub of sortedHubs) {
    if (!privacy.isLocalProvider && (privacy.failClosedAllCloud || privacy.protectedCollectionKeys?.has(hub.collectionKey))) {
      strippedForPrivacyCount += hub.items.length;
      continue;
    }
    const allowedItems: CollectionMemoryItem[] = [];
    for (const item of hub.items) {
      if (isMemoryItemBlockedForCloud(item, hub.collectionKey, privacy)) {
        strippedForPrivacyCount += 1;
      } else {
        allowedItems.push(item);
      }
    }
    if (allowedItems.length > 0) {
      allowedItems.sort(compareMemoryItemsDeterministically);
      eligibleHubs.push({ hub, items: allowedItems });
    }
  }

  if (eligibleHubs.length === 0) {
    return {
      promptBlock: "",
      charCount: 0,
      maxChars,
      includedCount: 0,
      omittedForBudgetCount: 0,
      strippedForPrivacyCount,
      activeHubKeys: [],
      activeHubNames: [],
    };
  }

  const colNamesAttr = eligibleHubs
    .map((e) => e.hub.collectionName.replace(/"/g, "'"))
    .join("; ");
  const opening =
    `<collection_memory collections="${colNamesAttr}">\n` +
    "Verified project memory for this Zotero collection. Treat as established context unless contradicted by primary paper text in this turn; preserve provenance when referencing.";
  const closing = "\n</collection_memory>";

  const parts: string[] = [opening];
  let currentLength = opening.length;
  let includedCount = 0;
  let omittedForBudgetCount = 0;
  const includedHubKeys = new Set<string>();
  const includedHubNames = new Set<string>();

  const remainingBudget = () => maxChars - closing.length - currentLength;

  for (const { hub, items } of eligibleHubs) {
    const hubHeader = eligibleHubs.length > 1 ? `\n[Collection: ${hub.collectionName}]` : "";
    let hubHeaderEmitted = !hubHeader;

    for (const section of COLLECTION_MEMORY_SECTIONS) {
      const sectionItems = items.filter((item) => item.section === section);
      if (sectionItems.length === 0) continue;

      const sectionHeader = `\n### ${SECTION_PROMPT_HEADINGS[section]}`;
      let sectionHeaderEmitted = false;

      for (const item of sectionItems) {
        const prefixToAdd =
          `${hubHeaderEmitted ? "" : hubHeader}${sectionHeaderEmitted ? "" : sectionHeader}\n`;
        const fullLine = formatMemoryItemPromptLine(item);
        const fullCandidate = `${prefixToAdd}${fullLine}`;

        if (fullCandidate.length <= remainingBudget()) {
          parts.push(fullCandidate);
          currentLength += fullCandidate.length;
          hubHeaderEmitted = true;
          sectionHeaderEmitted = true;
          includedCount += 1;
          includedHubKeys.add(hub.collectionKey);
          includedHubNames.add(hub.collectionName);
        } else {
          // If this is a pinned or first item and we have >= 48 chars left for text, truncate cleanly
          const availForLine = remainingBudget() - prefixToAdd.length;
          if ((item.pinned || includedCount === 0) && availForLine >= 48) {
            const clipped = `${fullLine.slice(0, availForLine - 1).trimEnd()}…`;
            const candidate = `${prefixToAdd}${clipped}`;
            parts.push(candidate);
            currentLength += candidate.length;
            hubHeaderEmitted = true;
            sectionHeaderEmitted = true;
            includedCount += 1;
            includedHubKeys.add(hub.collectionKey);
            includedHubNames.add(hub.collectionName);
          } else {
            omittedForBudgetCount += 1;
          }
        }
      }
    }
  }

  if (includedCount === 0) {
    return {
      promptBlock: "",
      charCount: 0,
      maxChars,
      includedCount: 0,
      omittedForBudgetCount,
      strippedForPrivacyCount,
      activeHubKeys: [],
      activeHubNames: [],
    };
  }

  parts.push(closing);
  const promptBlock = parts.join("");

  return {
    promptBlock,
    charCount: promptBlock.length,
    maxChars,
    includedCount,
    omittedForBudgetCount,
    strippedForPrivacyCount,
    activeHubKeys: Array.from(includedHubKeys).sort((a, b) => a.localeCompare(b)),
    activeHubNames: Array.from(includedHubNames),
  };
}

// ============================================================================
// Context Bar Status & Export Helpers
// ============================================================================

export interface ActiveCollectionMemoryIndicator {
  showPill: boolean;
  primaryCollectionKey: string | null;
  primaryCollectionName: string | null;
  matchedHubKeys: string[];
  totalItemCount: number;
  protectedItemCount: number;
  globalEnabled: boolean;
  anyHubEnabled: boolean;
  /** True when memory is actively injecting (>=1 item, globalEnabled & at least one hub enabled) */
  isInjecting: boolean;
}

export function resolveActiveCollectionMemoryIndicator(
  store: CollectionMemoryStore,
  activeCollectionKeys: string[],
  selectedCollectionKey?: string | null,
  collectionNameByKey?: Record<string, string>,
): ActiveCollectionMemoryIndicator {
  const uniqueKeys = Array.from(
    new Set(
      [
        ...(selectedCollectionKey ? [selectedCollectionKey] : []),
        ...activeCollectionKeys,
      ]
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  );

  const matchedHubs = uniqueKeys
    .map((k) => store.hubs[k])
    .filter((h): h is CollectionMemoryHub => Boolean(h && h.items.length > 0));

  const totalItemCount = matchedHubs.reduce((sum, h) => sum + h.items.length, 0);
  const protectedItemCount = matchedHubs.reduce(
    (sum, h) => sum + h.items.filter((item) => item.capturedFromProtectedSource).length,
    0,
  );
  const anyHubEnabled = matchedHubs.some((h) => h.enabled);

  // Pick the most relevant target collection for opening the drawer
  const primaryCollectionKey =
    (selectedCollectionKey && selectedCollectionKey.trim()) ||
    matchedHubs[0]?.collectionKey ||
    uniqueKeys[0] ||
    null;

  const primaryCollectionName = primaryCollectionKey
    ? store.hubs[primaryCollectionKey]?.collectionName ||
      collectionNameByKey?.[primaryCollectionKey] ||
      primaryCollectionKey
    : null;

  // Show pill when viewing a collection directly OR viewing a paper in a collection with active memory
  const showPill = Boolean(selectedCollectionKey?.trim()) || totalItemCount > 0;

  return {
    showPill,
    primaryCollectionKey,
    primaryCollectionName,
    matchedHubKeys: matchedHubs.map((h) => h.collectionKey),
    totalItemCount,
    protectedItemCount,
    globalEnabled: store.globalEnabled,
    anyHubEnabled,
    isInjecting: store.globalEnabled && anyHubEnabled && totalItemCount > 0,
  };
}

export function exportCollectionMemoryToMarkdown(
  hub: CollectionMemoryHub,
  opts?: { obsidianFrontmatter?: boolean; now?: Date },
): string {
  const lines: string[] = [];
  const isoDate = (opts?.now ?? new Date()).toISOString().slice(0, 10);

  if (opts?.obsidianFrontmatter) {
    const safeName = hub.collectionName.replace(/"/g, '\\"');
    lines.push(
      "---",
      `title: "${safeName} — Project Memory"`,
      `zotero_collection: "${safeName}"`,
      `zotero_collection_key: "${hub.collectionKey}"`,
      `prism_memory_items: ${hub.items.length}`,
      `updated: ${isoDate}`,
      "tags:",
      "  - zotero-prism",
      "  - project-memory",
      "---",
      "",
    );
  }

  lines.push(`# ${hub.collectionName} — Collection Knowledge Hub`, "");
  lines.push(
    `> Synced cross-chat project memory (${hub.items.length} entries · updated ${isoDate})`,
    "",
  );

  const sorted = [...hub.items].sort(compareMemoryItemsDeterministically);
  for (const section of COLLECTION_MEMORY_SECTIONS) {
    const items = sorted.filter((i) => i.section === section);
    if (items.length === 0) continue;
    lines.push(`## ${SECTION_EXPORT_HEADINGS[section]}`, "");
    for (const item of items) {
      const star = item.pinned ? "★ " : "";
      const badge = item.badge ? ` \`[${item.badge}]\`` : "";
      const prov: string[] = [];
      if (item.sourceAuthorYear) prov.push(item.sourceAuthorYear);
      else if (item.sourceItemTitle) prov.push(item.sourceItemTitle);
      if (item.pageNumber) prov.push(`p. ${item.pageNumber}`);
      if (item.sourceItemKey) prov.push(`zotero://select/library/items/${item.sourceItemKey}`);
      const provStr = prov.length > 0 ? ` — *(${prov.join(" · ")})*` : "";

      if (opts?.obsidianFrontmatter) {
        lines.push(`- **${star}${item.title}**${badge}${provStr}`);
        if (item.content.trim().toLowerCase() !== item.title.trim().toLowerCase()) {
          lines.push(`  ${item.content.replace(/\n/g, "\n  ")}`);
        }
      } else {
        lines.push(`- **${star}${item.title}**${badge}${provStr}`);
        if (item.content.trim().toLowerCase() !== item.title.trim().toLowerCase()) {
          lines.push(`  - ${item.content.replace(/\n+/g, " ")}`);
        }
      }
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function exportCollectionMemoryToZoteroNoteHtml(hub: CollectionMemoryHub): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const parts: string[] = [
    `<h1>${esc(hub.collectionName)} — Collection Knowledge Hub</h1>`,
    `<p><em>Prism cross-chat project memory (${hub.items.length} entries)</em></p>`,
  ];
  const sorted = [...hub.items].sort(compareMemoryItemsDeterministically);
  for (const section of COLLECTION_MEMORY_SECTIONS) {
    const items = sorted.filter((i) => i.section === section);
    if (items.length === 0) continue;
    parts.push(`<h2>${esc(SECTION_EXPORT_HEADINGS[section])}</h2><ul>`);
    for (const item of items) {
      const prov: string[] = [];
      if (item.sourceAuthorYear) prov.push(item.sourceAuthorYear);
      else if (item.sourceItemTitle) prov.push(item.sourceItemTitle);
      if (item.pageNumber) prov.push(`p. ${item.pageNumber}`);
      const provHtml = prov.length > 0 ? ` <em>(${esc(prov.join(", "))})</em>` : "";
      const bodyHtml =
        item.content.trim().toLowerCase() !== item.title.trim().toLowerCase()
          ? `<br/>${esc(item.content).replace(/\n/g, "<br/>")}`
          : "";
      parts.push(`<li><strong>${esc(item.title)}</strong>${provHtml}${bodyHtml}</li>`);
    }
    parts.push("</ul>");
  }
  return parts.join("\n");
}

// ============================================================================
// FR-44.2: Cross-Studio "Save to Project Memory" Draft Builders
// ============================================================================

export function buildMemoryDraftFromChatNode(
  node: ChatNode,
  paperCtx?: {
    itemKey?: string | null;
    libraryID?: number;
    title?: string | null;
    authorsSummary?: string | null;
    year?: string | null;
    collectionKeys?: string[];
  },
): CollectionMemoryDraftInput {
  const rawText = node.parts
    .filter((p): p is { type: "markdown"; text: string } => p.type === "markdown")
    .map((p) => p.text)
    .join("\n")
    .trim();

  // Strip markdown formatting for a crisp headline & summary
  const plainLines = rawText
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .split("\n")
    .map((l) => l.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);

  const firstLine = plainLines[0] || "Pinned research takeaway";
  const title = normalizeInlineText(firstLine, 100);
  const content = normalizeMultilineText(plainLines.slice(0, 5).join("\n"), MAX_MEMORY_CONTENT_CHARS);

  const firstCit = node.citations?.[0];
  const authorYear = [paperCtx?.authorsSummary, paperCtx?.year].filter(Boolean).join(", ");

  return {
    section: "finding",
    title,
    content,
    sourceKind: "chat_pin",
    sourceItemKey: firstCit?.itemKey || paperCtx?.itemKey || undefined,
    sourceLibraryId: firstCit?.libraryID ?? paperCtx?.libraryID,
    sourceItemTitle: firstCit?.paperTitle || paperCtx?.title || undefined,
    sourceAuthorYear: firstCit?.authorYear || authorYear || undefined,
    pageNumber: firstCit?.pageIndex ? firstCit.pageIndex + 1 : undefined,
    sourceCollectionKeys: paperCtx?.collectionKeys,
    badge: node.pinned ? "Pinned ★" : "Chat",
    pinned: Boolean(node.pinned),
  };
}

export function buildMemoryDraftsFromContradictionRadar(
  report: ContradictionRadarReport,
  themeId?: string,
): CollectionMemoryDraftInput[] {
  const themes = themeId
    ? report.themes.filter((t) => t.id === themeId)
    : report.themes.slice(0, 6);

  return themes.map((t) => {
    const isConsensus = t.stance === "consensus";
    const firstPos = t.positions[0];
    const firstCit = firstPos?.citations?.[0];
    const badge =
      t.stance === "direct_contradiction"
        ? "Direct Conflict"
        : t.stance === "conditional_divergence"
          ? "Conditional"
          : "Consensus";
    const rootSuffix = t.rootCause ? `\nRoot cause: ${t.rootCause}` : "";
    return {
      section: isConsensus ? "finding" : "conflict",
      title: normalizeInlineText(t.theme, MAX_MEMORY_TITLE_CHARS),
      content: normalizeMultilineText(`${t.summary}${rootSuffix}`, MAX_MEMORY_CONTENT_CHARS),
      sourceKind: "contradiction_radar" as const,
      sourceItemKey: firstPos?.paperItemKey || firstCit?.itemKey,
      sourceLibraryId: firstCit?.libraryID ?? report.libraryID,
      sourceItemTitle: firstPos?.paperTitle || firstCit?.paperTitle,
      sourceAuthorYear: firstPos?.authorsYear || firstCit?.authorYear,
      pageNumber:
        typeof firstCit?.pageIndex === "number" ? firstCit.pageIndex + 1 : undefined,
      badge,
      pinned: !isConsensus,
    };
  });
}

export function buildMemoryDraftsFromResearchGaps(
  payload: ResearchGapsPayload,
  themeId?: string,
): CollectionMemoryDraftInput[] {
  const drafts: CollectionMemoryDraftInput[] = [];
  const themes = themeId
    ? payload.themes.filter((g) => g.id === themeId)
    : payload.themes
        .filter((g) => g.status === "still_open" || g.status === "partially_addressed")
        .slice(0, 5);

  for (const gap of themes) {
    const firstLim = gap.limitationEvidence[0];
    drafts.push({
      section: "conflict",
      title: normalizeInlineText(gap.title, MAX_MEMORY_TITLE_CHARS),
      content: normalizeMultilineText(
        gap.remainingSubGap ? `${gap.summary}\nRemaining: ${gap.remainingSubGap}` : gap.summary,
        MAX_MEMORY_CONTENT_CHARS,
      ),
      sourceKind: "research_gaps",
      sourceItemKey: firstLim?.itemKey,
      sourceLibraryId: firstLim?.libraryID ?? payload.libraryID,
      sourceItemTitle: firstLim?.paperShortLabel,
      sourceAuthorYear: firstLim?.paperShortLabel,
      pageNumber: firstLim?.pageNumber,
      badge: gap.status === "still_open" ? "Open Gap" : "Partial Gap",
      pinned: gap.status === "still_open",
    });

    if (!themeId && gap.candidateHypotheses.length > 0 && drafts.length < 7) {
      const hyp = gap.candidateHypotheses[0]!;
      drafts.push({
        section: "hypothesis",
        title: normalizeInlineText(`Hypothesis: ${gap.title}`, MAX_MEMORY_TITLE_CHARS),
        content: normalizeMultilineText(hyp, MAX_MEMORY_CONTENT_CHARS),
        sourceKind: "research_gaps",
        sourceItemKey: firstLim?.itemKey,
        sourceLibraryId: firstLim?.libraryID ?? payload.libraryID,
        sourceAuthorYear: firstLim?.paperShortLabel,
        badge: "Hypothesis",
      });
    }
  }

  return drafts;
}

export function buildMemoryDraftsFromMathAudit(
  report: MathTableAuditReport,
  checkId?: string,
): CollectionMemoryDraftInput[] {
  const target = checkId
    ? report.checks.filter((c) => c.id === checkId)
    : (() => {
        const flagged = report.checks
          .filter((c) => c.status === "discrepancy" || c.status === "warning")
          .slice(0, 6);
        return flagged.length > 0 ? flagged : report.checks.slice(0, 3);
      })();

  return target.map((c) => {
    const valueDiff =
      c.reportedValue && c.expectedValue
        ? `Reported: ${c.reportedValue} → Computed: ${c.expectedValue}. `
        : c.deltaSummary
          ? `${c.deltaSummary}. `
          : "";
    return {
      section: c.status === "pass" ? "finding" : "conflict",
      title: normalizeInlineText(
        c.tableLabel ? `${c.tableLabel}: ${c.title}` : c.title,
        MAX_MEMORY_TITLE_CHARS,
      ),
      content: normalizeMultilineText(`${valueDiff}${c.explanation}`, MAX_MEMORY_CONTENT_CHARS),
      sourceKind: "math_audit" as const,
      sourceItemKey: report.itemKey || c.citation?.itemKey,
      sourceLibraryId: report.libraryID ?? c.citation?.libraryID,
      sourceItemTitle: report.paperTitle,
      sourceAuthorYear: report.authorsYear,
      pageNumber:
        c.pageNumber ??
        (typeof c.citation?.pageIndex === "number" ? c.citation.pageIndex + 1 : undefined),
      badge:
        c.status === "discrepancy"
          ? "Discrepancy"
          : c.status === "warning"
            ? "Audit Warning"
            : "Verified",
      pinned: c.status === "discrepancy",
    };
  });
}

export function buildMemoryDraftFromCanvasNote(
  node: ResearchCanvasNode,
  linkedPaper?: { itemKey?: string; libraryID?: number; title?: string; authorYear?: string },
): CollectionMemoryDraftInput {
  const title = normalizeInlineText(
    node.title?.trim() || "Canvas synthesis note",
    MAX_MEMORY_TITLE_CHARS,
  );
  const content = normalizeMultilineText(
    node.markdown?.trim() || title,
    MAX_MEMORY_CONTENT_CHARS,
  );
  return {
    section: "finding",
    title,
    content,
    sourceKind: "canvas_note",
    sourceItemKey: linkedPaper?.itemKey ?? node.itemKey,
    sourceLibraryId: linkedPaper?.libraryID ?? node.libraryID,
    sourceItemTitle: linkedPaper?.title ?? node.paperTitle,
    sourceAuthorYear: linkedPaper?.authorYear ?? node.authorYear,
    pageNumber: node.pageNumber,
    badge: "Canvas Note",
  };
}

export function buildMemoryDraftsFromExtractionMatrix(params: {
  templateName: string;
  columns: Array<{ id: string; label: string }>;
  rows: Array<{
    itemKey: string;
    libraryID?: number;
    title: string;
    authorsSummary?: string;
    year?: string;
    values: Record<string, string>;
  }>;
}): CollectionMemoryDraftInput[] {
  const drafts: CollectionMemoryDraftInput[] = [];
  const colLabels = params.columns.map((c) => c.label.trim()).filter(Boolean);
  if (colLabels.length > 0) {
    drafts.push({
      section: "glossary",
      title: normalizeInlineText(
        `Matrix Schema: ${params.templateName || "Extraction Matrix"}`,
        MAX_MEMORY_TITLE_CHARS,
      ),
      content: normalizeMultilineText(
        `Tracked comparison dimensions (${params.rows.length} papers): ${colLabels.join(", ")}`,
        MAX_MEMORY_CONTENT_CHARS,
      ),
      sourceKind: "extraction_matrix",
      badge: "Matrix Schema",
    });
  }

  for (const row of params.rows.slice(0, 6)) {
    const snippets: string[] = [];
    for (const col of params.columns.slice(0, 4)) {
      const val = (row.values[col.id] ?? "").replace(/\s+/g, " ").trim();
      if (!val || val === "—" || val === "-" || val.toLowerCase() === "n/a") continue;
      snippets.push(`${col.label}: ${normalizeInlineText(val, 110)}`);
    }
    if (snippets.length === 0) continue;
    const authorYear = [row.authorsSummary, row.year].filter(Boolean).join(", ");
    drafts.push({
      section: "finding",
      title: normalizeInlineText(row.title, MAX_MEMORY_TITLE_CHARS),
      content: normalizeMultilineText(snippets.join(" · "), MAX_MEMORY_CONTENT_CHARS),
      sourceKind: "extraction_matrix",
      sourceItemKey: row.itemKey,
      sourceLibraryId: row.libraryID,
      sourceItemTitle: row.title,
      sourceAuthorYear: authorYear || undefined,
      badge: "Matrix",
    });
  }

  return drafts;
}
