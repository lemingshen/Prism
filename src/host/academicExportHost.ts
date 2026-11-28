/**
 * Host helper resolving Zotero bibliographic metadata & Better BibTeX citekeys
 * for LaTeX / Obsidian / BibTeX copy actions (Epic 12: FR-12.2).
 */

import {
  formatBibTeXCollection,
  formatMarkdownWithAcademicCitations,
  resolveCitekeyFromAnchor,
  resolveCitekeysForItems,
  type AcademicCreator,
  type AcademicItemMetadata,
} from "../core/academicExport";
import type { AcademicCopyFormat, CitationAnchor } from "../core/types";

interface BetterBibTeXCompat {
  KeyManager?: {
    get?: (itemID: number) => { citationKey?: string; citekey?: string } | null | undefined;
  };
}

interface ItemLookupRequest {
  key: string;
  libraryID?: number;
}

function readBetterBibTeXKey(item: Zotero.Item): string | undefined {
  try {
    const bbt = (Zotero as unknown as { BetterBibTeX?: BetterBibTeXCompat }).BetterBibTeX;
    const entry = bbt?.KeyManager?.get?.(item.id);
    const key = entry?.citationKey || entry?.citekey;
    return typeof key === "string" && key.trim() ? key.trim() : undefined;
  } catch {
    return undefined;
  }
}

function readSafeField(item: Zotero.Item, field: string): string | undefined {
  try {
    const val = String(item.getField?.(field) ?? "").trim();
    return val || undefined;
  } catch {
    return undefined;
  }
}

function readCreators(item: Zotero.Item): AcademicCreator[] {
  try {
    return (item.getCreators?.() ?? []).map((c) => {
      const raw = c as unknown as {
        firstName?: string;
        lastName?: string;
        name?: string;
        creatorTypeID?: number;
        creatorType?: string;
      };
      let creatorType = raw.creatorType;
      if (!creatorType && typeof raw.creatorTypeID === "number") {
        try {
          creatorType = Zotero.CreatorTypes.getName(raw.creatorTypeID) || undefined;
        } catch {
          creatorType = undefined;
        }
      }
      return {
        firstName: raw.firstName || undefined,
        lastName: raw.lastName || undefined,
        name: raw.name || undefined,
        creatorType,
      };
    });
  } catch {
    return [];
  }
}

function collectCandidateLibraryIDs(preferredLibID?: number, fallbackLibID?: number): number[] {
  const libs: number[] = [];
  const pushUnique = (id?: number) => {
    if (typeof id === "number" && Number.isFinite(id) && !libs.includes(id)) {
      libs.push(id);
    }
  };

  pushUnique(preferredLibID);
  pushUnique(fallbackLibID);
  if (typeof Zotero !== "undefined") {
    try {
      pushUnique(Zotero.Libraries.userLibraryID);
    } catch {
      // ignore
    }
    try {
      const allLibs =
        (
          Zotero.Libraries as unknown as {
            getAll?: () => Array<{ libraryID: number }>;
          }
        ).getAll?.() ?? [];
      for (const lib of allLibs) {
        pushUnique(lib.libraryID);
      }
    } catch {
      // Fallback to preferred + user library
    }
  }
  return libs;
}

async function resolveZoteroItemAcrossLibraries(
  key: string,
  preferredLibID?: number,
  fallbackLibID?: number,
): Promise<Zotero.Item | null> {
  if (typeof Zotero === "undefined") return null;
  const candidateLibs = collectCandidateLibraryIDs(preferredLibID, fallbackLibID);
  for (const libId of candidateLibs) {
    try {
      const raw = await Zotero.Items.getByLibraryAndKeyAsync(libId, key);
      if (raw && !raw.deleted) {
        const resolved = raw.isAttachment?.() && raw.parentItem ? raw.parentItem : raw;
        if (resolved && !resolved.deleted) {
          return resolved;
        }
      }
    } catch {
      // Try next library
    }
  }
  return null;
}

async function resolveAcademicItemMetadata(
  requests: ItemLookupRequest[],
  defaultLibraryID?: number,
): Promise<{
  items: AcademicItemMetadata[];
  /** Maps any requested key (including attachment keys) -> canonical parent `item.key` */
  aliasToCanonicalKey: Record<string, string>;
}> {
  if (typeof Zotero === "undefined") {
    return { items: [], aliasToCanonicalKey: {} };
  }

  const seenReqKeys = new Set<string>();
  const dedupedReqs: ItemLookupRequest[] = [];
  for (const req of requests) {
    const cleanKey = req.key.trim();
    if (!cleanKey) continue;
    const sig = `${cleanKey.toLowerCase()}|${req.libraryID ?? ""}`;
    if (seenReqKeys.has(sig)) continue;
    seenReqKeys.add(sig);
    dedupedReqs.push({ key: cleanKey, libraryID: req.libraryID });
  }

  const items: AcademicItemMetadata[] = [];
  const seenCanonicalKeys = new Set<string>();
  const aliasToCanonicalKey: Record<string, string> = {};

  for (const req of dedupedReqs) {
    try {
      const item = await resolveZoteroItemAcrossLibraries(
        req.key,
        req.libraryID,
        defaultLibraryID,
      );
      if (!item) continue;

      aliasToCanonicalKey[req.key] = item.key;
      aliasToCanonicalKey[item.key] = item.key;

      if (seenCanonicalKeys.has(item.key)) continue;
      seenCanonicalKeys.add(item.key);

      let itemType = "document";
      try {
        itemType =
          typeof item.itemType === "string"
            ? item.itemType
            : Zotero.ItemTypes.getName(item.itemTypeID) || "document";
      } catch {
        itemType = "document";
      }

      items.push({
        itemKey: item.key,
        itemType,
        title: readSafeField(item, "title") ?? "Untitled",
        creators: readCreators(item),
        date: readSafeField(item, "date"),
        publicationTitle: readSafeField(item, "publicationTitle"),
        proceedingsTitle: readSafeField(item, "proceedingsTitle"),
        conferenceName: readSafeField(item, "conferenceName"),
        bookTitle: readSafeField(item, "bookTitle"),
        publisher: readSafeField(item, "publisher"),
        volume: readSafeField(item, "volume"),
        issue: readSafeField(item, "issue"),
        pages: readSafeField(item, "pages"),
        doi: readSafeField(item, "DOI"),
        url: readSafeField(item, "url"),
        isbn: readSafeField(item, "ISBN"),
        issn: readSafeField(item, "ISSN"),
        archiveID: readSafeField(item, "archiveID"),
        extra: readSafeField(item, "extra"),
        citationKeyField: readSafeField(item, "citationKey"),
        betterBibTeXKey: readBetterBibTeXKey(item),
      });
    } catch {
      // Skip unresolved item key
    }
  }

  return { items, aliasToCanonicalKey };
}

export async function buildAcademicCopyPayload(input: {
  format: AcademicCopyFormat;
  markdown: string;
  citations?: CitationAnchor[];
  fallbackItemKeys?: string[];
  libraryID?: number;
}): Promise<{ ok: boolean; text: string; message: string }> {
  const citations = input.citations ?? [];
  const lookupRequests: ItemLookupRequest[] = [];

  for (const cit of citations) {
    if (cit.itemKey?.trim()) {
      lookupRequests.push({ key: cit.itemKey.trim(), libraryID: cit.libraryID });
    }
    if (cit.attachmentKey?.trim()) {
      lookupRequests.push({ key: cit.attachmentKey.trim(), libraryID: cit.libraryID });
    }
  }
  for (const fallbackKey of input.fallbackItemKeys ?? []) {
    if (fallbackKey?.trim()) {
      lookupRequests.push({ key: fallbackKey.trim(), libraryID: input.libraryID });
    }
  }

  const { items: itemMetas, aliasToCanonicalKey } = await resolveAcademicItemMetadata(
    lookupRequests,
    input.libraryID,
  );
  const citekeyMap = resolveCitekeysForItems(itemMetas);

  // Propagate canonical citekeys to every alias (e.g. attachment keys stored on citations)
  for (const [alias, canonicalKey] of Object.entries(aliasToCanonicalKey)) {
    const resolvedKey = citekeyMap[canonicalKey];
    if (resolvedKey && !citekeyMap[alias]) {
      citekeyMap[alias] = resolvedKey;
    }
  }

  // Also link citation `attachmentKey` <-> `itemKey` if one resolved and the other did not
  for (const cit of citations) {
    const byItem = cit.itemKey ? citekeyMap[cit.itemKey] : undefined;
    const byAtt = cit.attachmentKey ? citekeyMap[cit.attachmentKey] : undefined;
    if (byAtt && cit.itemKey && !byItem) {
      citekeyMap[cit.itemKey] = byAtt;
    } else if (byItem && cit.attachmentKey && !byAtt) {
      citekeyMap[cit.attachmentKey] = byItem;
    }
  }

  if (input.format === "bibtex") {
    if (itemMetas.length === 0) {
      return {
        ok: false,
        text: "",
        message: "No Zotero items found to export as BibTeX.",
      };
    }
    const bib = formatBibTeXCollection(itemMetas, citekeyMap);
    return {
      ok: true,
      text: bib,
      message: `Copied ${itemMetas.length} BibTeX ${itemMetas.length === 1 ? "entry" : "entries"} to clipboard.`,
    };
  }

  // Last-resort deterministic fallback from citation metadata if a cited item was deleted/unindexed
  const usedKeysLower = new Set(Object.values(citekeyMap).map((k) => k.toLowerCase()));
  for (const cit of citations) {
    if (!cit.itemKey || citekeyMap[cit.itemKey]) continue;
    const base = resolveCitekeyFromAnchor(cit);
    let candidate = base;
    let suffixIdx = 1;
    while (usedKeysLower.has(candidate.toLowerCase())) {
      candidate =
        suffixIdx <= 25
          ? `${base}${String.fromCharCode(97 + suffixIdx)}`
          : `${base}_${suffixIdx + 1}`;
      suffixIdx += 1;
    }
    usedKeysLower.add(candidate.toLowerCase());
    citekeyMap[cit.itemKey] = candidate;
  }

  const rawFallbackKey = input.fallbackItemKeys?.find((k) => Boolean(k?.trim()));
  const canonicalFallbackKey = rawFallbackKey
    ? (aliasToCanonicalKey[rawFallbackKey] ?? rawFallbackKey)
    : itemMetas.length === 1
      ? itemMetas[0]!.itemKey
      : undefined;

  const formatted = formatMarkdownWithAcademicCitations(
    input.markdown,
    citations,
    citekeyMap,
    input.format,
    { fallbackItemKey: canonicalFallbackKey },
  );

  const label = input.format === "latex" ? "LaTeX / Overleaf" : "Obsidian / Pandoc";
  const suffix =
    formatted.convertedCount > 0
      ? ` (${formatted.convertedCount} citation${formatted.convertedCount === 1 ? "" : "s"} formatted)`
      : "";
  return {
    ok: true,
    text: formatted.text,
    message: `Copied as ${label}${suffix}.`,
  };
}
