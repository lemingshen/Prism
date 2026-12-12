/**
 * Zotero host provider for `@` mention fuzzy autocomplete and prompt context hydration (FR-3.3).
 * Searches library items, PDF attachments, HTML snapshots, notes, tags, and collections.
 */

import {
  buildClipboardMentionCandidate,
  matchesClipboardMentionQuery,
} from "../core/contextFallback";
import { buildCollectionPaths, getDescendantCollectionKeys } from "../core/libraryMutations";
import { selectBalancedMentionCandidates } from "../core/mentions";
import type { AttachedMentionContext, MentionCandidate } from "../core/types";
import { estimateTokens } from "../core/uiHelpers";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { readOsClipboardSnapshot } from "./clipboardBridge";
import { logger } from "./logger";
import { isZoteroItemBlockedForCloudProvider } from "./privacyGuardHost";

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function summarizeItemMeta(item: Zotero.Item): string {
  const parts: string[] = [];
  try {
    const creators = item.getCreators?.() ?? [];
    if (creators.length > 0) {
      const first = creators[0]?.lastName || creators[0]?.firstName || "";
      if (first) {
        parts.push(creators.length > 1 ? `${first} et al.` : first);
      }
    }
    const date = String(item.getField?.("date") ?? "");
    const year = date.match(/\b(19|20)\d{2}\b/)?.[0];
    if (year) parts.push(year);
  } catch {
    // Ignore metadata read errors
  }
  return parts.join(" · ");
}

function isPrismInternalItem(item: Zotero.Item): boolean {
  try {
    if (
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
      item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
      item.hasTag?.(PRISM_WORKSPACE_TAG) ||
      item.hasTag?.(PRISM_BRIEF_TAG)
    ) {
      return true;
    }
    if (item.isNote?.()) {
      const html = String(item.getNote?.() ?? "");
      if (html.includes('data-prism-chat-store="1"')) {
        return true;
      }
    }
  } catch {
    // Ignore
  }
  return false;
}

export function buildMentionCandidateFromItem(item: Zotero.Item): MentionCandidate | null {
  if (!item || item.deleted || isPrismInternalItem(item)) {
    return null;
  }

  try {
    if (item.isRegularItem?.()) {
      const title = String(item.getField?.("title") ?? "").trim() || "Untitled item";
      const abstractText = String(item.getField?.("abstractNote") ?? "");
      let hasPdf = false;
      try {
        const attIds = item.getAttachments?.() ?? [];
        for (const attId of attIds) {
          const att = Zotero.Items.get(attId);
          if (att && !att.deleted && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
            hasPdf = true;
            break;
          }
        }
      } catch {
        // Ignore attachment check errors
      }
      const metaSummary = summarizeItemMeta(item);
      const subtitleParts = [
        metaSummary || String(item.itemType ?? "Paper"),
        ...(hasPdf ? ["PDF"] : []),
      ];
      return {
        id: `item:${item.key}`,
        kind: "item",
        key: item.key,
        libraryID: item.libraryID,
        label: title,
        subtitle: subtitleParts.join(" · "),
        estimatedTokens: Math.max(hasPdf ? 650 : 180, estimateTokens(title + " " + abstractText)),
      };
    }

    if (item.isAttachment?.()) {
      const mime = String(item.attachmentContentType ?? "").toLowerCase();
      const filename = String(item.attachmentFilename ?? "").toLowerCase();
      const isPdf = item.isPDFAttachment?.() || mime === "application/pdf" || filename.endsWith(".pdf");
      const isHtml =
        mime.includes("text/html") ||
        mime.includes("application/xhtml") ||
        filename.endsWith(".html") ||
        filename.endsWith(".htm");
      const isImageFile = mime.startsWith("image/") || /\.(?:png|jpe?g|webp|gif|svg)$/i.test(filename);
      const isStoredFile =
        item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_IMPORTED_FILE ||
        item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_FILE;
      if (!isPdf && !isHtml && !isImageFile && !isStoredFile) {
        return null;
      }
      const title =
        String(item.getField?.("title") ?? item.attachmentFilename ?? "").trim() ||
        (isPdf ? "PDF Attachment" : isHtml ? "HTML Snapshot" : "Attached File");
      const parentTitle = item.parentItem
        ? String(item.parentItem.getField?.("title") ?? "").trim()
        : "";
      const kind: MentionCandidate["kind"] = isPdf ? "pdf" : "snapshot";
      const fileTypeHint = isPdf
        ? parentTitle
          ? "PDF"
          : "Standalone PDF"
        : isHtml
          ? "HTML snapshot"
          : isImageFile
            ? "Image file"
            : "File attachment";
      return {
        id: `${kind}:${item.key}`,
        kind,
        key: item.key,
        libraryID: item.libraryID,
        label: title,
        subtitle: parentTitle ? `${parentTitle} · ${fileTypeHint}` : fileTypeHint,
        estimatedTokens: isPdf ? 1200 : isImageFile ? 850 : 900,
      };
    }

    if (item.isNote?.()) {
      const text = stripHtml(String(item.getNote?.() ?? ""));
      const firstLine = text.slice(0, 72).trim() || "Untitled note";
      const parentTitle = item.parentItem
        ? String(item.parentItem.getField?.("title") ?? "").trim()
        : "Standalone note";
      return {
        id: `note:${item.key}`,
        kind: "note",
        key: item.key,
        libraryID: item.libraryID,
        label: firstLine,
        subtitle: parentTitle,
        estimatedTokens: Math.max(60, Math.min(1800, estimateTokens(text))),
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function buildMentionCandidateFromCollection(col: Zotero.Collection): MentionCandidate {
  const pathParts: string[] = [col.name || "Collection"];
  try {
    let parentId = col.parentID;
    let guard = 0;
    while (parentId && guard < 12) {
      const parent = Zotero.Collections.get(parentId);
      if (!parent) break;
      pathParts.unshift(parent.name);
      parentId = parent.parentID;
      guard += 1;
    }
  } catch {
    // Ignore parent resolution failure
  }
  const childCount = typeof col.getChildItems === "function" ? col.getChildItems(true).length : 0;
  return {
    id: `collection:${col.key}`,
    kind: "collection",
    key: col.key,
    libraryID: col.libraryID,
    label: col.name || "Collection",
    subtitle:
      pathParts.length > 1
        ? `${pathParts.slice(0, -1).join(" / ")}${childCount > 0 ? ` · ${childCount} items` : ""}`
        : childCount > 0
          ? `${childCount} items`
          : "Collection filter",
    estimatedTokens: Math.min(600, Math.max(80, childCount * 22)),
  };
}

export interface ClipboardMentionLabels {
  label: string;
  emptySubtitle: string;
  imageSubtitle: string;
  redactedSuffix: string;
}

/**
 * Queries the active Zotero library for `@` mention candidates across items, PDFs,
 * HTML snapshots, notes, collections, tags, and the live OS clipboard (`FR-49.1`).
 */
export async function searchLibraryMentions(
  query: string,
  libraryIDOverride?: number,
  options?: {
    win?: Window | null;
    clipboardLabels?: ClipboardMentionLabels;
  },
): Promise<MentionCandidate[]> {
  const candidates: MentionCandidate[] = [];

  // 0. Dynamic `@clipboard` OS Clipboard candidate (`FR-49.1`):
  // On bare `@` (empty query), only show when clipboard actually holds text or an image
  // so Papers stay uncluttered at #1; when typing `@clip` / `@clipboard`, always show it.
  if (matchesClipboardMentionQuery(query)) {
    try {
      const clip = readOsClipboardSnapshot(options?.win, { includeImage: false });
      const explicitQuery = query.trim().length > 0;
      if (explicitQuery || clip.hasText || clip.hasImage) {
        const labels = options?.clipboardLabels ?? {
          label: "Clipboard",
          emptySubtitle: "OS clipboard (empty)",
          imageSubtitle: "Image on OS clipboard",
          redactedSuffix: "Secrets redacted",
        };
        candidates.push(
          buildClipboardMentionCandidate({
            label: labels.label,
            previewText: clip.previewText,
            estimatedTokens: clip.estimatedTokens,
            hasImage: clip.hasImage,
            secretsRedacted: clip.secretsRedacted,
            redactedCount: clip.redactedCount,
            emptySubtitle: labels.emptySubtitle,
            imageSubtitle: labels.imageSubtitle,
            redactedSuffix: labels.redactedSuffix,
            textContent: clip.text,
          }),
        );
      }
    } catch (err) {
      logger.debug(`Clipboard mention preview skipped: ${String(err)}`);
    }
  }

  if (typeof Zotero === "undefined") {
    return selectBalancedMentionCandidates(candidates, query, { perKindLimit: 24, maxTotal: 96 });
  }

  const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;

  // 1. Collections
  try {
    const collections = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
    for (const col of collections) {
      if (col && !col.deleted) {
        candidates.push(buildMentionCandidateFromCollection(col));
      }
    }
  } catch (err) {
    logger.debug(`Mention search collections skipped: ${String(err)}`);
  }

  // 2. Tags (exclude internal `_ai_*` tags)
  try {
    const tagsApi = Zotero.Tags as unknown as {
      getAll?: (libId: number) => Promise<Array<{ tag?: string } | string>>;
    };
    const rawTags = typeof tagsApi?.getAll === "function" ? await tagsApi.getAll(libraryID) : [];
    const seenTags = new Set<string>();
    for (const entry of rawTags) {
      const tagName = typeof entry === "string" ? entry : String(entry?.tag ?? "");
      if (!tagName || tagName.startsWith("_ai_") || seenTags.has(tagName)) {
        continue;
      }
      seenTags.add(tagName);
      candidates.push({
        id: `tag:${tagName}`,
        kind: "tag",
        key: tagName,
        libraryID,
        label: `#${tagName}`,
        subtitle: "Tag filter",
        estimatedTokens: 120,
      });
      if (seenTags.size >= 250) break;
    }
  } catch (err) {
    logger.debug(`Mention search tags skipped: ${String(err)}`);
  }

  // 3. Regular items, PDF attachments, HTML snapshots, and notes
  // NOTE: `Zotero.Items.getAll(libraryID, onlyTopLevel, includeDeleted, asIDs)` — 4th param MUST be `false`
  // so Zotero returns hydrated `Zotero.Item[]` instead of numeric item IDs!
  try {
    const itemsApi = Zotero.Items as unknown as {
      getAll?: (
        libId: number,
        onlyTopLevel?: boolean,
        includeDeleted?: boolean,
        asIDs?: boolean,
      ) => Promise<Array<Zotero.Item | number>>;
    };
    const rawItems =
      typeof itemsApi?.getAll === "function"
        ? await itemsApi.getAll(libraryID, false, false, false)
        : [];
    const allItems: Zotero.Item[] = [];
    for (const entry of rawItems) {
      if (typeof entry === "number") {
        const resolved = Zotero.Items.get(entry);
        if (resolved) allItems.push(resolved);
      } else if (entry && typeof entry === "object") {
        allItems.push(entry);
      }
    }

    // When query is empty, scan recent items for instant popup (<15ms);
    // when query is non-empty, scan across the full library so older items remain discoverable.
    const trimmedQuery = query.trim().toLowerCase();
    const scanItems =
      !trimmedQuery && allItems.length > 900 ? allItems.slice(allItems.length - 900) : allItems;

    // Collect each regular paper's primary PDF attachment key so we don't list a redundant
    // duplicate child PDF alongside the parent paper (since `@Paper` already attaches metadata + PDF).
    // Standalone PDFs, secondary/supplementary PDFs, and web/file attachments remain directly listed.
    const redundantPrimaryPdfKeys = new Set<string>();
    const paperPdfFilenames = new Map<string, string>();
    for (const item of scanItems) {
      if (!item || item.deleted || !item.isRegularItem?.()) continue;
      try {
        const attIds = item.getAttachments?.() ?? [];
        for (const attId of attIds) {
          const att = Zotero.Items.get(attId);
          if (
            att &&
            !att.deleted &&
            (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")
          ) {
            redundantPrimaryPdfKeys.add(att.key);
            const fname = String(att.attachmentFilename ?? att.getField?.("title") ?? "").toLowerCase();
            if (fname) paperPdfFilenames.set(item.key, fname);
            break;
          }
        }
      } catch {
        // Ignore attachment scan errors
      }
    }

    for (let i = scanItems.length - 1; i >= 0; i -= 1) {
      const item = scanItems[i];
      if (!item || item.isAnnotation?.()) continue;
      if (item.isAttachment?.() && redundantPrimaryPdfKeys.has(item.key)) continue;
      if (trimmedQuery) {
        const quickTitle = String(
          item.getField?.("title") ?? item.attachmentFilename ?? "",
        ).toLowerCase();
        const parentTitle = item.parentItem
          ? String(item.parentItem.getField?.("title") ?? "").toLowerCase()
          : "";
        const attachedPdfName = paperPdfFilenames.get(item.key) ?? "";
        const quickMatch =
          quickTitle.includes(trimmedQuery) ||
          parentTitle.includes(trimmedQuery) ||
          attachedPdfName.includes(trimmedQuery) ||
          item.key.toLowerCase().includes(trimmedQuery) ||
          Boolean(item.isNote?.());
        if (!quickMatch) {
          // Also check first author's last name (on item or parent paper) before skipping
          const authorSource =
            item.isRegularItem?.() || !item.parentItem ? item : item.parentItem;
          const firstAuthor = String(authorSource.getCreators?.()?.[0]?.lastName ?? "").toLowerCase();
          if (!firstAuthor.includes(trimmedQuery)) {
            continue;
          }
        }
      }
      const cand = buildMentionCandidateFromItem(item);
      if (cand) {
        candidates.push(cand);
      }
    }
  } catch (err) {
    logger.debug(`Mention search items skipped: ${String(err)}`);
  }

  return selectBalancedMentionCandidates(candidates, query, { perKindLimit: 24, maxTotal: 96 });
}

async function readAttachmentTextExcerpt(att: Zotero.Item, maxChars = 4200): Promise<string> {
  try {
    const fulltextApi = (
      Zotero as unknown as {
        Fulltext?: {
          getItemCacheFile?: (item: Zotero.Item) => { path?: string } | null;
        };
      }
    ).Fulltext;
    const io = (globalThis as unknown as { IOUtils?: { readUTF8: (p: string) => Promise<string>; exists: (p: string) => Promise<boolean> } }).IOUtils;

    const cacheFile = fulltextApi?.getItemCacheFile?.(att);
    if (cacheFile?.path && io && (await io.exists(cacheFile.path))) {
      const raw = await io.readUTF8(cacheFile.path);
      const cleaned = raw.replace(/\s+/g, " ").trim();
      if (cleaned) return cleaned.slice(0, maxChars);
    }

    // Fallback for HTML snapshots and plain-text / Markdown / JSON / CSV / code file attachments
    const mime = String(att.attachmentContentType ?? "").toLowerCase();
    const filename = String(att.attachmentFilename ?? "").toLowerCase();
    const isReadableTextFile =
      mime.includes("html") ||
      mime.startsWith("text/") ||
      mime === "application/json" ||
      /\.(?:md|markdown|txt|csv|tsv|json|yaml|yml|tex|bib|py|ts|js|html|htm)$/i.test(filename);
    if (isReadableTextFile && typeof att.getFilePathAsync === "function" && io) {
      const filePath = await att.getFilePathAsync();
      if (filePath && (await io.exists(filePath))) {
        const rawText = await io.readUTF8(filePath);
        const cleaned = mime.includes("html") || /\.html?$/i.test(filename)
          ? stripHtml(rawText)
          : rawText.trim();
        if (cleaned) return cleaned.slice(0, maxChars);
      }
    }
  } catch {
    // Non-fatal text read fallback
  }
  return "";
}

/**
 * Hydrates attached `@` mention pills (papers, PDFs, HTML snapshots, notes, collections, tags)
 * into concise structured context blocks for the LLM system prompt (`FR-3.3`).
 */
export async function hydrateMentionsForSystemPrompt(
  mentions: AttachedMentionContext[] | undefined,
  defaultLibraryID?: number,
  providerBaseUrl?: string,
): Promise<string> {
  if (!mentions || mentions.length === 0) {
    return "";
  }

  const hasZotero = typeof Zotero !== "undefined";
  const fallbackLibraryID =
    defaultLibraryID ?? (hasZotero ? Zotero.Libraries.userLibraryID : 1);
  const sections: string[] = [];
  const isBlocked = (item: Zotero.Item | null | undefined): boolean =>
    Boolean(providerBaseUrl && isZoteroItemBlockedForCloudProvider(item, providerBaseUrl));

  const formatItemTagsAndCollections = (item: Zotero.Item, libId: number): string[] => {
    const extra: string[] = [];
    try {
      const tags = (item.getTags?.() ?? [])
        .map((t) => (typeof t === "string" ? t : t.tag))
        .filter((t) => Boolean(t && !t.startsWith("_ai_")));
      if (tags.length > 0) {
        extra.push(`- Existing Tags: ${tags.slice(0, 20).join(", ")}`);
      }
    } catch {
      // ignore
    }
    try {
      const colIds = item.getCollections?.() ?? [];
      if (colIds.length > 0) {
        const allCols = (Zotero.Collections.getByLibrary(libId, true) ?? [])
          .filter((c) => Boolean(c && !c.deleted))
          .map((c) => {
            const p = c.parentID ? Zotero.Collections.get(c.parentID) : false;
            return {
              id: c.id,
              key: c.key,
              name: c.name,
              parentKey: p && typeof p === "object" ? p.key : undefined,
            };
          });
        const built = buildCollectionPaths(allCols);
        const byId = new Map(allCols.map((c) => [c.id, built.find((b) => b.key === c.key)]));
        const labels = colIds
          .map((id) => {
            const info = byId.get(id);
            return info ? `${info.path} [key: ${info.key}]` : null;
          })
          .filter((s): s is string => Boolean(s));
        if (labels.length > 0) {
          extra.push(`- Existing Collections: ${labels.slice(0, 12).join("; ")}`);
        }
      }
    } catch {
      // ignore
    }
    return extra;
  };

  for (const mention of mentions) {
    const libraryID = mention.libraryID ?? fallbackLibraryID;
    try {
      if (mention.kind === "clipboard") {
        const clipText = (mention.textContent ?? "").trim();
        if (clipText) {
          const redactNote = mention.secretsRedacted
            ? "\n*(Note: Credential-like tokens in the user's OS clipboard were locally masked as `[REDACTED]`.)*"
            : "";
          sections.push(`### @Clipboard Context${redactNote}\n${clipText}`);
        }
        continue;
      }

      if (!hasZotero) continue;

      if (mention.kind === "item") {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, mention.key);
        if (!item || isBlocked(item)) continue;
        const lines: string[] = [
          `### @Paper: ${String(item.getField?.("title") ?? mention.label)} (itemKey: ${item.key})`,
        ];
        const meta = summarizeItemMeta(item);
        if (meta) lines.push(`- Metadata: ${meta}`);
        const venue = String(item.getField?.("publicationTitle") ?? "").trim();
        if (venue) lines.push(`- Venue: ${venue}`);
        const doi = String(item.getField?.("DOI") ?? "").trim();
        if (doi) lines.push(`- DOI: ${doi}`);
        lines.push(...formatItemTagsAndCollections(item, libraryID));
        const abs = String(item.getField?.("abstractNote") ?? "").trim();
        if (abs) lines.push(`- Abstract: ${abs.slice(0, 2200)}`);

        const attIds = item.getAttachments?.() ?? [];
        for (const attId of attIds) {
          const att = Zotero.Items.get(attId);
          if (att && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
            const excerpt = await readAttachmentTextExcerpt(att, 2600);
            if (excerpt) {
              lines.push(`- Full-text excerpt: ${excerpt}`);
            }
            break;
          }
        }
        sections.push(lines.join("\n"));
        continue;
      }

      if (mention.kind === "pdf" || mention.kind === "snapshot") {
        const att = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, mention.key);
        if (!att || isBlocked(att)) continue;
        const parent = att.parentItem && att.parentItem.isRegularItem?.() ? att.parentItem : null;
        if (parent && isBlocked(parent)) continue;
        const mime = String(att.attachmentContentType ?? "").toLowerCase();
        const filename = String(att.attachmentFilename ?? "");
        const isImageFile = mime.startsWith("image/") || /\.(?:png|jpe?g|webp|gif|svg)$/i.test(filename);
        const isHtml = mime.includes("html") || /\.html?$/i.test(filename);
        const excerpt = isImageFile ? "" : await readAttachmentTextExcerpt(att, 4200);
        const kindLabel =
          mention.kind === "pdf"
            ? "PDF"
            : isImageFile
              ? "Image File"
              : isHtml
                ? "HTML Snapshot"
                : "File Attachment";
        const parentMeta = parent ? summarizeItemMeta(parent) : "";
        const parentLine = parent
          ? `- Parent Paper: ${String(parent.getField?.("title") ?? "").trim()}${parentMeta ? ` (${parentMeta})` : ""} (itemKey: ${parent.key})`
          : "";
        sections.push(
          [
            `### @${kindLabel}: ${mention.label} (attachmentKey: ${att.key})`,
            ...(parentLine ? [parentLine] : []),
            excerpt
              ? excerpt
              : isImageFile
                ? `(Image attachment "${filename || mention.label}", MIME: ${mime || "image/*"}. Drag or attach the image directly to inspect pixels visually.)`
                : `(No cached full text available yet for "${filename || mention.label}"; call read_paper_pages${parent ? ` with itemKey "${parent.key}"` : ""} or inspect parent paper metadata.)`,
          ].join("\n"),
        );
        continue;
      }

      if (mention.kind === "note") {
        const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, mention.key);
        if (!note || isBlocked(note) || (note.parentItem && isBlocked(note.parentItem))) continue;
        const text = stripHtml(String(note.getNote?.() ?? "")).slice(0, 4200);
        sections.push(`### @Note: ${mention.label} (key: ${note.key})\n${text || "(Empty note)"}`);
        continue;
      }

      if (mention.kind === "collection") {
        const rawCol = Zotero.Collections.getByLibraryAndKey(libraryID, mention.key);
        const allCols = (Zotero.Collections.getByLibrary(libraryID, true) ?? [])
          .filter((c) => Boolean(c && !c.deleted))
          .map((c) => {
            const p = c.parentID ? Zotero.Collections.get(c.parentID) : false;
            return {
              id: c.id,
              key: c.key,
              name: c.name,
              parentKey: p && typeof p === "object" ? p.key : undefined,
            };
          });
        const builtCols = buildCollectionPaths(allCols);
        const colMeta = builtCols.find((c) => c.key === mention.key);
        const descendantKeys = rawCol
          ? getDescendantCollectionKeys(mention.key, allCols)
          : [mention.key];
        const subcolPaths = builtCols
          .filter((c) => c.key !== mention.key && descendantKeys.includes(c.key))
          .map((c) => c.path);

        const seenItemKeys = new Set<string>();
        const childItems: Zotero.Item[] = [];
        for (const ck of descendantKeys) {
          const targetCol = Zotero.Collections.getByLibraryAndKey(libraryID, ck);
          if (!targetCol || typeof targetCol !== "object") continue;
          for (const it of targetCol.getChildItems?.(false) ?? []) {
            if (
              it &&
              !it.deleted &&
              it.isRegularItem?.() &&
              !isPrismInternalItem(it) &&
              !isBlocked(it) &&
              !seenItemKeys.has(it.key)
            ) {
              seenItemKeys.add(it.key);
              childItems.push(it);
            }
          }
        }
        const listLines = childItems.slice(0, 30).map((it: Zotero.Item) => {
          const meta = summarizeItemMeta(it);
          return `- [${it.key}] ${String(it.getField?.("title") ?? "Untitled")}${meta ? ` (${meta})` : ""}`;
        });
        const displayTitle = colMeta?.path || mention.label;
        sections.push(
          [
            `### @Collection Scope Filter: "${displayTitle}" [collectionKey: ${mention.key}] (${childItems.length} paper${childItems.length === 1 ? "" : "s"}${subcolPaths.length > 0 ? ` across ${subcolPaths.length + 1} collections` : ""})`,
            ...(subcolPaths.length > 0
              ? [`- Subcollections included: ${subcolPaths.slice(0, 16).join("; ")}`]
              : []),
            ...listLines,
          ].join("\n"),
        );
        continue;
      }

      if (mention.kind === "tag") {
        const search = new Zotero.Search({ libraryID });
        search.addCondition("tag", "is", mention.key);
        search.addCondition("deleted", "false");
        const ids = await search.search();
        const listLines: string[] = [];
        for (const id of ids.slice(0, 25)) {
          const it = Zotero.Items.get(id);
          if (!it || !it.isRegularItem?.() || isPrismInternalItem(it) || isBlocked(it)) continue;
          const meta = summarizeItemMeta(it);
          listLines.push(
            `- [${it.key}] ${String(it.getField?.("title") ?? "Untitled")}${meta ? ` (${meta})` : ""}`,
          );
        }
        sections.push(
          [
            `### @Tag Scope Filter: #${mention.key} (${listLines.length} matching papers listed)`,
            ...listLines,
          ].join("\n"),
        );
      }
    } catch (err) {
      logger.debug(`Failed hydrating @mention ${mention.id}: ${String(err)}`);
    }
  }

  if (sections.length === 0) {
    return "";
  }
  return `\n\n## User-Attached @Mention Context\n${sections.join("\n\n")}`;
}
