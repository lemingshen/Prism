/**
 * Host helper resolving Zotero bibliographic metadata & Better BibTeX citekeys
 * for LaTeX / Obsidian / BibTeX copy actions (Epic 12: FR-12.2).
 */

import {
  formatBibTeXCollection,
  formatMarkdownWithAcademicCitations,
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

async function resolveAcademicItemMetadata(
  itemKeys: string[],
  libraryID?: number,
): Promise<AcademicItemMetadata[]> {
  if (typeof Zotero === "undefined") return [];
  const targetLib = libraryID ?? Zotero.Libraries.userLibraryID;
  const uniqueKeys = Array.from(new Set(itemKeys.map((k) => k.trim()).filter(Boolean)));
  const items: AcademicItemMetadata[] = [];

  for (const key of uniqueKeys) {
    try {
      const raw = await Zotero.Items.getByLibraryAndKeyAsync(targetLib, key);
      if (!raw || raw.deleted) continue;
      const item = raw.isAttachment?.() && raw.parentItem ? raw.parentItem : raw;
      if (!item || item.deleted) continue;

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

  return items;
}

export async function buildAcademicCopyPayload(input: {
  format: AcademicCopyFormat;
  markdown: string;
  citations?: CitationAnchor[];
  fallbackItemKeys?: string[];
  libraryID?: number;
}): Promise<{ ok: boolean; text: string; message: string }> {
  const citations = input.citations ?? [];
  const allItemKeys = [
    ...citations.map((c) => c.itemKey),
    ...(input.fallbackItemKeys ?? []),
  ].filter(Boolean);

  const itemMetas = await resolveAcademicItemMetadata(allItemKeys, input.libraryID);
  const citekeyMap = resolveCitekeysForItems(itemMetas);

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

  const fallbackItemKey =
    input.fallbackItemKeys?.[0] ?? (itemMetas.length === 1 ? itemMetas[0]!.itemKey : undefined);
  const formatted = formatMarkdownWithAcademicCitations(
    input.markdown,
    citations,
    citekeyMap,
    input.format,
    { fallbackItemKey },
  );

  const label = input.format === "latex" ? "LaTeX / Overleaf" : "Obsidian / Pandoc";
  const suffix =
    formatted.convertedCount > 0
      ? ` (${formatted.convertedCount} citation${formatted.convertedCount === 1 ? "" : "s"} formatted)`
      : "";
  return {
    ok: true,
    text: formatted.text,
    message: `Copied for ${label}${suffix}.`,
  };
}
