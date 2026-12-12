/**
 * Host Zotero Integration for Tag- & Collection-Based Local-Only Privacy Guardrails
 * (Epic 14: FR-14.2 & NFR-8).
 *
 * Inspects Zotero items, parent items, tags, and collection hierarchies (including nested
 * subcollections) before any cloud chat, compaction, extraction, builtin tool read, or
 * semantic embedding call. Enforces strict **fail-closed** behavior whenever metadata
 * cannot be verified cleanly.
 */

import { getDescendantCollectionKeys } from "../core/libraryMutations";
import {
  evaluatePrivacyGuardrail,
  isLocalEndpointUrl,
  isPrivacyGuardActive,
  parsePrivacyGuardPref,
  sanitizePrivacyGuardConfig,
} from "../core/privacyGuard";
import type {
  AttachedMentionContext,
  ChatScope,
  PrivacyGuardConfig,
  PrivacyGuardDecision,
  PrivacyInspectableItem,
  ProviderProfile,
} from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { logger } from "./logger";
import { providerStore } from "./providerStore";

export interface CollectionHierarchyEntry {
  key: string;
  name: string;
  parentKey?: string | null;
}

export function getPrivacyGuardConfig(): PrivacyGuardConfig {
  return parsePrivacyGuardPref(getPref<string>("privacyGuard", "{}"));
}

export function savePrivacyGuardConfig(config: PrivacyGuardConfig): PrivacyGuardConfig {
  const sanitized = sanitizePrivacyGuardConfig(config);
  setPref("privacyGuard", JSON.stringify(sanitized));
  return sanitized;
}

export interface CollectionHierarchyLookupResult {
  collections: CollectionHierarchyEntry[];
  failed: boolean;
  error?: string;
}

/**
 * Lists all Zotero collections with their parent collection keys so protecting a parent
 * folder automatically protects all nested subcollections. Exposes `failed: true` if
 * Zotero's collection table cannot be read so callers can fail closed (`NFR-8`).
 */
export function listLibraryCollectionsWithHierarchyStrict(
  libraryID?: number,
): CollectionHierarchyLookupResult {
  if (typeof Zotero === "undefined") {
    return { collections: [], failed: true, error: "Zotero runtime unavailable." };
  }
  try {
    const libId = libraryID ?? Zotero.Libraries.userLibraryID;
    const cols = Zotero.Collections.getByLibrary(libId, true) ?? [];
    const byId = new Map<number, Zotero.Collection>();
    for (const c of cols) {
      if (c && !c.deleted) byId.set(c.id, c);
    }
    const out: CollectionHierarchyEntry[] = [];
    for (const c of cols) {
      if (!c || c.deleted) continue;
      const parentId = c.parentID;
      const parentCol = typeof parentId === "number" ? byId.get(parentId) : undefined;
      out.push({
        key: c.key,
        name: c.name,
        parentKey: parentCol?.key ?? null,
      });
    }
    return { collections: out, failed: false };
  } catch (err) {
    logger.debug(`listLibraryCollectionsWithHierarchyStrict failed: ${String(err)}`);
    return { collections: [], failed: true, error: String(err) };
  }
}

export function listLibraryCollectionsWithHierarchy(
  libraryID?: number,
): CollectionHierarchyEntry[] {
  return listLibraryCollectionsWithHierarchyStrict(libraryID).collections;
}

/**
 * Lists configured local LLM chat providers (`isLocalEndpointUrl(baseUrl)`) so blocked
 * cloud requests can offer a one-click "Switch to Local Provider & Retry" action.
 */
export function listConfiguredLocalChatProviders(): Array<{
  id: string;
  name: string;
  model: string;
}> {
  const summaries = providerStore.listSummaries();
  const out: Array<{ id: string; name: string; model: string }> = [];
  for (const s of summaries) {
    if (s.capabilities.isEmbeddingModel) continue;
    const profile = providerStore.getProfile(s.id);
    if (!profile) continue;
    if (isLocalEndpointUrl(profile.baseUrl)) {
      out.push({ id: profile.id, name: profile.name, model: profile.model });
    }
  }
  return out;
}

/**
 * Extracts tags & collection keys for a single Zotero item (resolving attachments/notes to
 * their parent regular item). If reading tags or collections throws, marks the item as
 * `metadataAmbiguous: true` so the guardrail fails closed (`NFR-8`).
 */
export function inspectZoteroItemSnapshot(
  item: Zotero.Item | null | undefined,
  fallbackKey = "unknown",
  requireCollectionResolution = false,
): PrivacyInspectableItem {
  if (!item || item.deleted) {
    return {
      itemKey: fallbackKey,
      title: fallbackKey,
      metadataAmbiguous: true,
      metadataError: "Referenced Zotero item could not be loaded.",
    };
  }

  try {
    const resolved =
      (item.isAttachment?.() || item.isNote?.()) && item.parentItem && !item.parentItem.deleted
        ? item.parentItem
        : item;
    const title = String(resolved.getField?.("title") ?? resolved.key).trim() || resolved.key;

    if (typeof resolved.getTags !== "function" || typeof resolved.getCollections !== "function") {
      return {
        itemKey: resolved.key,
        title,
        metadataAmbiguous: true,
        metadataError: "Zotero item metadata API unavailable.",
      };
    }

    const rawTags = resolved.getTags() ?? [];
    const tags = rawTags
      .map((entry) => String(entry?.tag ?? "").trim())
      .filter((tag) => Boolean(tag) && !tag.startsWith("_ai_"));

    const collectionKeys: string[] = [];
    for (const colId of resolved.getCollections() ?? []) {
      const col = Zotero.Collections.get(colId);
      if (col && !col.deleted && col.key) {
        collectionKeys.push(col.key);
      } else if (requireCollectionResolution) {
        return {
          itemKey: resolved.key,
          title,
          tags,
          collectionKeys,
          metadataAmbiguous: true,
          metadataError: `Could not verify collection membership for collection ID ${String(colId)}.`,
        };
      }
    }

    return {
      itemKey: resolved.key,
      title,
      tags,
      collectionKeys,
    };
  } catch (err) {
    return {
      itemKey: item.key || fallbackKey,
      title: item.key || fallbackKey,
      metadataAmbiguous: true,
      metadataError: `Failed inspecting item metadata: ${String(err)}`,
    };
  }
}

/**
 * Resolves a set of Zotero item keys (and optional collection keys) and evaluates them
 * against the active Local-Only Privacy Guardrail for a target provider (`FR-14.2` & `NFR-8`).
 */
export async function evaluatePrivacyForZoteroTargets(params: {
  profile: ProviderProfile;
  itemKeys?: Array<string | null | undefined>;
  /** Optional per-item `{ itemKey, libraryID }` overrides (e.g. group-library `@mentions`) */
  itemKeyTargets?: Array<{ itemKey: string; libraryID?: number }>;
  items?: Zotero.Item[];
  touchedCollectionKeys?: Array<string | null | undefined>;
  libraryID?: number;
  configOverride?: PrivacyGuardConfig;
}): Promise<{
  decision: PrivacyGuardDecision;
  localProviders: Array<{ id: string; name: string; model: string }>;
}> {
  const config = params.configOverride ?? getPrivacyGuardConfig();
  const isLocal = isLocalEndpointUrl(params.profile.baseUrl);
  if (!isPrivacyGuardActive(config) || isLocal) {
    return {
      decision: { allowed: true, isLocalEndpoint: isLocal, matches: [] },
      localProviders: [],
    };
  }

  const libId =
    params.libraryID ??
    (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
  const needsCollectionCheck = config.protectedCollectionKeys.length > 0;
  const hierarchyLookup = listLibraryCollectionsWithHierarchyStrict(libId);
  const allCollections = hierarchyLookup.collections;

  const inspectable: PrivacyInspectableItem[] = [];
  const inspectionErrors: Array<{ itemKey: string; reason: string }> = [];
  if (needsCollectionCheck && hierarchyLookup.failed) {
    inspectionErrors.push({
      itemKey: "library:collections",
      reason:
        hierarchyLookup.error ||
        "Could not verify Zotero collection hierarchy for local-only privacy rules.",
    });
  }
  const seenKeys = new Set<string>();

  for (const item of params.items ?? []) {
    if (!item || item.deleted) continue;
    const snap = inspectZoteroItemSnapshot(item, item.key, needsCollectionCheck);
    if (!seenKeys.has(snap.itemKey)) {
      seenKeys.add(snap.itemKey);
      inspectable.push(snap);
    }
  }

  const keyTargets: Array<{ itemKey: string; libraryID: number }> = [];
  for (const rawKey of params.itemKeys ?? []) {
    const key = typeof rawKey === "string" ? rawKey.trim() : "";
    if (key) keyTargets.push({ itemKey: key, libraryID: libId });
  }
  for (const target of params.itemKeyTargets ?? []) {
    const key = typeof target.itemKey === "string" ? target.itemKey.trim() : "";
    if (key) keyTargets.push({ itemKey: key, libraryID: target.libraryID ?? libId });
  }

  for (const { itemKey: key, libraryID: targetLibId } of keyTargets) {
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    try {
      if (typeof Zotero === "undefined") {
        inspectionErrors.push({ itemKey: key, reason: "Zotero runtime unavailable." });
        continue;
      }
      const item = await Zotero.Items.getByLibraryAndKeyAsync(targetLibId, key);
      if (!item || item.deleted) {
        // Fail closed when a referenced item key cannot be inspected (NFR-8)
        inspectionErrors.push({
          itemKey: key,
          reason: "Could not verify privacy tags/collections for referenced item.",
        });
        continue;
      }
      const snap = inspectZoteroItemSnapshot(item, key, needsCollectionCheck);
      inspectable.push(snap);
    } catch (err) {
      inspectionErrors.push({
        itemKey: key,
        reason: `Metadata lookup error: ${String(err)}`,
      });
    }
  }

  const touchedCollectionKeys: string[] = [];
  for (const rawColKey of params.touchedCollectionKeys ?? []) {
    const ck = typeof rawColKey === "string" ? rawColKey.trim() : "";
    if (!ck) continue;
    const expanded = getDescendantCollectionKeys(
      ck,
      allCollections.map((c) => ({
        key: c.key,
        name: c.name,
        parentKey: c.parentKey ?? undefined,
      })),
    );
    for (const descKey of expanded) {
      if (!touchedCollectionKeys.includes(descKey)) {
        touchedCollectionKeys.push(descKey);
      }
    }
  }

  // Also inspect child items of any directly touched collections so a paper tagged
  // `confidential` inside an otherwise unprotected collection still blocks cloud send!
  if (typeof Zotero !== "undefined") {
    for (const colKey of touchedCollectionKeys) {
      try {
        const col = Zotero.Collections.getByLibraryAndKey(libId, colKey);
        if (!col || typeof col !== "object") {
          inspectionErrors.push({
            itemKey: `collection:${colKey}`,
            reason: "Could not verify privacy metadata for referenced collection.",
          });
          continue;
        }
        const childItems = col.getChildItems?.(false) ?? [];
        for (const child of childItems) {
          if (!child || child.deleted || !child.isRegularItem?.()) continue;
          if (seenKeys.has(child.key)) continue;
          seenKeys.add(child.key);
          inspectable.push(inspectZoteroItemSnapshot(child, child.key, needsCollectionCheck));
        }
      } catch (err) {
        inspectionErrors.push({
          itemKey: `collection:${colKey}`,
          reason: `Collection metadata inspection failed: ${String(err)}`,
        });
      }
    }
  }

  const decision = evaluatePrivacyGuardrail({
    config,
    providerBaseUrl: params.profile.baseUrl,
    items: inspectable,
    touchedCollectionKeys,
    allCollections,
    inspectionErrors,
  });

  return {
    decision,
    localProviders: decision.allowed ? [] : listConfiguredLocalChatProviders(),
  };
}

/**
 * Evaluates a full chat turn (active paper, active collection, `@` mentions, and
 * attached selection quotes) before any PDF reading or network request occurs.
 */
export async function evaluateChatPrivacyForProvider(params: {
  profile: ProviderProfile;
  scope: ChatScope;
  includeActivePaper: boolean;
  activeContextSource?: string | null;
  activeItemKey?: string | null;
  activeAttachmentKey?: string | null;
  activeCollectionKey?: string | null;
  attachedMentions?: AttachedMentionContext[];
  attachedQuotes?: Array<{ text: string; pageNumber?: number; itemKey?: string }>;
  /** Additional Zotero items inspected by active skill template variables (e.g. `{{selected_items_json}}`, `{{note_selection}}`) */
  extraItemKeyTargets?: Array<{ itemKey: string; libraryID?: number }>;
  libraryID?: number;
}): Promise<{
  decision: PrivacyGuardDecision;
  localProviders: Array<{ id: string; name: string; model: string }>;
}> {
  const itemKeys: string[] = [];
  const itemKeyTargets: Array<{ itemKey: string; libraryID?: number }> = [];
  const touchedCollectionKeys: string[] = [];

  if (params.includeActivePaper && (params.scope === "paper" || params.activeItemKey || params.activeAttachmentKey)) {
    if (params.activeItemKey) {
      itemKeys.push(params.activeItemKey);
    } else if (params.activeAttachmentKey) {
      itemKeys.push(params.activeAttachmentKey);
    } else if (params.scope === "paper" && params.activeContextSource === "reader") {
      // Fail closed (NFR-8) when reader is active but active paper key could not be resolved
      const config = getPrivacyGuardConfig();
      if (isPrivacyGuardActive(config) && !isLocalEndpointUrl(params.profile.baseUrl)) {
        return {
          decision: {
            allowed: false,
            isLocalEndpoint: false,
            reason: "metadata_ambiguous",
            matches: [
              {
                itemKey: "active-reader",
                title: "Active Reader Document",
                matchedTags: [],
                matchedCollectionKeys: [],
                ambiguous: true,
                reason: "Could not resolve Zotero item key for the active reader document.",
              },
            ],
          },
          localProviders: listConfiguredLocalChatProviders(),
        };
      }
    }
  }
  if (params.scope === "collection" && params.activeCollectionKey) {
    touchedCollectionKeys.push(params.activeCollectionKey);
  }

  for (const quote of params.attachedQuotes ?? []) {
    if (quote.itemKey) itemKeys.push(quote.itemKey);
  }
  for (const target of params.extraItemKeyTargets ?? []) {
    if (target.itemKey) {
      itemKeyTargets.push({ itemKey: target.itemKey, libraryID: target.libraryID });
    }
  }

  const extraItems: Zotero.Item[] = [];
  for (const mention of params.attachedMentions ?? []) {
    if (mention.kind === "collection") {
      touchedCollectionKeys.push(mention.key);
    } else if (
      mention.kind === "item" ||
      mention.kind === "pdf" ||
      mention.kind === "snapshot" ||
      mention.kind === "note"
    ) {
      itemKeyTargets.push({ itemKey: mention.key, libraryID: mention.libraryID });
    } else if (mention.kind === "tag") {
      // If user explicitly @-mentions a protected tag itself, block immediately;
      // otherwise also inspect items carrying this tag so co-tagged protected items cannot leak.
      const config = getPrivacyGuardConfig();
      const lowerTag = mention.key.trim().toLowerCase();
      if (isPrivacyGuardActive(config) && !isLocalEndpointUrl(params.profile.baseUrl)) {
        if (config.protectedTags.some((pt) => pt.trim().toLowerCase() === lowerTag)) {
          return {
            decision: {
              allowed: false,
              isLocalEndpoint: false,
              reason: "protected_item",
              matches: [
                {
                  itemKey: `tag:${mention.key}`,
                  title: `#${mention.key}`,
                  matchedTags: [mention.key],
                  matchedCollectionKeys: [],
                },
              ],
            },
            localProviders: listConfiguredLocalChatProviders(),
          };
        }
        if (typeof Zotero !== "undefined") {
          try {
            const tagLibId = mention.libraryID ?? params.libraryID ?? Zotero.Libraries.userLibraryID;
            const search = new Zotero.Search({ libraryID: tagLibId });
            search.addCondition("tag", "is", mention.key);
            search.addCondition("deleted", "false");
            const ids = await search.search();
            for (const id of ids.slice(0, 25)) {
              const it = Zotero.Items.get(id);
              if (it && !it.deleted && it.isRegularItem?.()) {
                extraItems.push(it);
              }
            }
          } catch {
            // Non-fatal: mention hydration & evidence catalog also enforce per-item filtering
          }
        }
      }
    }
  }

  return evaluatePrivacyForZoteroTargets({
    profile: params.profile,
    itemKeys,
    itemKeyTargets,
    items: extraItems.length > 0 ? extraItems : undefined,
    touchedCollectionKeys,
    libraryID: params.libraryID,
  });
}

/**
 * Synchronous check for whether a single Zotero item is blocked from being sent to a cloud
 * embedding provider or returned to a cloud LLM via builtin tools (`FR-14.2` & `NFR-8`).
 * Fails closed if the item's tags/collections cannot be verified.
 */
export function isZoteroItemBlockedForCloudProvider(
  item: Zotero.Item | null | undefined,
  providerBaseUrl: string,
  options?: {
    config?: PrivacyGuardConfig;
    allCollections?: CollectionHierarchyEntry[];
    hierarchyFailed?: boolean;
    forEmbedding?: boolean;
  },
): boolean {
  const config = options?.config ?? getPrivacyGuardConfig();
  if (!isPrivacyGuardActive(config)) return false;
  if (options?.forEmbedding && !config.blockCloudEmbeddings) return false;
  if (isLocalEndpointUrl(providerBaseUrl)) return false;

  const needsCollectionCheck = config.protectedCollectionKeys.length > 0;
  if (needsCollectionCheck && options?.hierarchyFailed) {
    return true; // Fail closed when protected collections cannot be verified (NFR-8)
  }

  const snap = inspectZoteroItemSnapshot(item, "unknown", needsCollectionCheck);
  const decision = evaluatePrivacyGuardrail({
    config,
    providerBaseUrl,
    items: [snap],
    allCollections: options?.allCollections,
  });
  return !decision.allowed;
}
