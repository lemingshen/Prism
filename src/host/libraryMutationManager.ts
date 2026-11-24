/**
 * Unified Preview-First Library Mutation & Note Authoring Host Manager (Epic 7: FR-7.1, FR-7.2, FR-7.3).
 *
 * Enforces the two-phase `propose()` -> `commit()` / `undo()` safety contract across ALL
 * mutating Zotero actions (`update_metadata`, `manage_tags`, `assign_collections`,
 * `create_note`, `edit_note`, and delegated `create_annotations`).
 * Every committed write executes atomically inside `Zotero.DB.executeTransaction` and captures
 * a full reverse snapshot for one-click Undo.
 */

import {
  applyNotePatchToHtml,
  computeEffectiveTagChanges,
  computeLineDiff,
  diffMetadataFields,
  findNotePatchOccurrences,
  htmlToReadableNoteText,
  normalizeDoi,
  normalizeVenueName,
  renderMarkdownToZoteroNoteHtml,
} from "../core/libraryMutations";
import type {
  ApprovalProposal,
  CitationAnchor,
  ProposedCollectionDiff,
  ProposedCollectionRef,
  ProposedMcpToolCall,
  ProposedMetadataDiff,
  ProposedPaperImport,
  ProposedTagDiff,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { annotationManager } from "./annotationManager";
import { PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { logger } from "./logger";
import { mcpClientManager } from "./mcpClientManager";
import { formatZoteroError, runTransactionWithTagRetry } from "./zoteroDbHelpers";

interface ExternalMetadataCandidate {
  source: string;
  fields: Record<string, string>;
}

function isInternalItem(item: Zotero.Item): boolean {
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) || item.hasTag?.(PRISM_WORKSPACE_TAG),
    );
  } catch {
    return false;
  }
}

async function fetchJsonViaZoteroHttp(url: string, timeoutMs = 12_000): Promise<unknown> {
  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                method: string,
                u: string,
                opts: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string }>;
            };
          }
        ).HTTP
      : undefined;

  if (zoteroHttp && typeof zoteroHttp.request === "function") {
    const res = await zoteroHttp.request("GET", url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "ZoteroPrism/0.1 (mailto:prism-plugin@users.noreply.github.com)",
      },
      timeout: timeoutMs,
      successCodes: false,
    });
    if (res.status < 200 || res.status >= 300 || !res.responseText) {
      return null;
    }
    return JSON.parse(res.responseText) as unknown;
  }

  const resp = await fetch(url, { headers: { Accept: "application/json" } });
  if (!resp.ok) return null;
  return (await resp.json()) as unknown;
}

/**
 * Queries Crossref (free, zero account needed) to repair missing DOI, abstract, venue,
 * publication year, volume, issue, or pages (`FR-7.2`).
 */
export async function lookupExternalMetadataRepair(input: {
  doi?: string;
  title?: string;
  firstAuthorLastName?: string;
}): Promise<ExternalMetadataCandidate | null> {
  const mergedFields: Record<string, string> = {};
  const sources: string[] = [];

  const cleanDoi = input.doi ? normalizeDoi(input.doi) : "";

  // 1. Crossref lookup by DOI or bibliographic title
  try {
    const crUrl = cleanDoi
      ? `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`
      : input.title
        ? `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(
            `${input.title} ${input.firstAuthorLastName ?? ""}`.trim(),
          )}&rows=1`
        : "";
    if (crUrl) {
      const json = (await fetchJsonViaZoteroHttp(crUrl)) as {
        message?: {
          items?: Array<Record<string, unknown>>;
        } & Record<string, unknown>;
      } | null;
      const work = cleanDoi ? json?.message : json?.message?.items?.[0];
      if (work && typeof work === "object") {
        // Verify title similarity when searching by title so we never corrupt wrong item
        const crTitle = Array.isArray(work.title) ? String(work.title[0] ?? "") : "";
        const titleMatches =
          Boolean(cleanDoi) ||
          (input.title &&
            crTitle &&
            crTitle.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 28) ===
              input.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 28));

        if (titleMatches) {
          sources.push("Crossref");
          if (typeof work.DOI === "string" && work.DOI.trim()) {
            mergedFields.DOI = normalizeDoi(work.DOI);
          }
          const container = Array.isArray(work["container-title"])
            ? String(work["container-title"][0] ?? "").trim()
            : "";
          if (container) mergedFields.publicationTitle = normalizeVenueName(container);
          if (typeof work.volume === "string" && work.volume.trim()) {
            mergedFields.volume = work.volume.trim();
          }
          if (typeof work.issue === "string" && work.issue.trim()) {
            mergedFields.issue = work.issue.trim();
          }
          if (typeof work.page === "string" && work.page.trim()) {
            mergedFields.pages = work.page.trim();
          }
          if (typeof work.publisher === "string" && work.publisher.trim()) {
            mergedFields.publisher = work.publisher.trim();
          }
          const issued = work.issued as { "date-parts"?: number[][] } | undefined;
          const dateParts = issued?.["date-parts"]?.[0];
          if (Array.isArray(dateParts) && dateParts[0]) {
            mergedFields.date = dateParts.join("-");
          }
          if (typeof work.abstract === "string" && work.abstract.trim()) {
            mergedFields.abstractNote = work.abstract.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          }
        }
      }
    }
  } catch (err) {
    logger.debug(`Crossref metadata lookup skipped: ${String(err)}`);
  }

  if (Object.keys(mergedFields).length === 0) {
    return null;
  }

  return {
    source: Array.from(new Set(sources)).join(" + ") || "External lookup",
    fields: mergedFields,
  };
}

function getAllUserCollections(): Array<{ id: number; key: string; name: string }> {
  if (typeof Zotero === "undefined") return [];
  const out: Array<{ id: number; key: string; name: string }> = [];
  try {
    const cols = Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID, true) ?? [];
    for (const c of cols) {
      if (c && !c.deleted) {
        out.push({ id: c.id, key: c.key, name: c.name });
      }
    }
  } catch {
    // Non-fatal
  }
  return out;
}

function resolveCollectionInput(
  rawList: string[] | undefined,
  allCols: Array<{ id: number; key: string; name: string }>,
): ProposedCollectionRef[] {
  const out: ProposedCollectionRef[] = [];
  const seen = new Set<string>();
  for (const raw of rawList ?? []) {
    const cleaned = String(raw ?? "").trim();
    if (!cleaned) continue;
    const match =
      allCols.find((c) => c.key === cleaned) ??
      allCols.find((c) => c.name.toLowerCase() === cleaned.toLowerCase());
    if (match && !seen.has(match.key)) {
      seen.add(match.key);
      out.push({ key: match.key, name: match.name });
    }
  }
  return out;
}

function getVenueFieldForItem(item: Zotero.Item): string {
  const itemType = String(item.itemType ?? "").toLowerCase();
  if (itemType === "conferencepaper") return "proceedingsTitle";
  if (itemType === "booksection") return "bookTitle";
  return "publicationTitle";
}

function readItemEditableFields(item: Zotero.Item, fieldNames: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of fieldNames) {
    try {
      result[field] = String(item.getField?.(field) ?? "").trim();
    } catch {
      result[field] = "";
    }
  }
  return result;
}

async function runAtomicZoteroTransaction(fn: () => Promise<void>): Promise<void> {
  const dbApi = Zotero.DB as unknown as {
    executeTransaction?: (cb: () => Promise<void>) => Promise<void>;
  };
  if (typeof dbApi?.executeTransaction === "function") {
    await dbApi.executeTransaction(fn);
  } else {
    await fn();
  }
}

async function saveItemInsideTx(item: Zotero.Item): Promise<void> {
  const dbApi = Zotero.DB as unknown as { executeTransaction?: unknown };
  const saveable = item as Zotero.Item & { save?: () => Promise<number> };
  if (typeof dbApi?.executeTransaction === "function" && typeof saveable.save === "function") {
    await saveable.save();
  } else {
    await item.saveTx();
  }
}

class LibraryMutationManager {
  private readonly proposals = new Map<string, ApprovalProposal>();

  public getProposal(id: string): ApprovalProposal | undefined {
    return this.proposals.get(id);
  }

  /**
   * Lists existing library tags & collections so the agent can auto-tag papers using the user's
   * taxonomy and assign existing collections accurately (`FR-7.2`).
   */
  public async getLibraryTaxonomy(): Promise<{
    collections: Array<{ key: string; name: string; parentKey?: string; itemCount: number }>;
    tags: Array<{ name: string; count: number }>;
  }> {
    if (typeof Zotero === "undefined") {
      return { collections: [], tags: [] };
    }
    const libraryID = Zotero.Libraries.userLibraryID;
    const collections: Array<{ key: string; name: string; parentKey?: string; itemCount: number }> = [];
    try {
      const cols = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
      for (const col of cols) {
        if (!col || col.deleted) continue;
        const parentCol = col.parentID ? Zotero.Collections.get(col.parentID) : false;
        const children = (col.getChildItems?.(false) ?? []).filter(
          (it) => it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it),
        );
        collections.push({
          key: col.key,
          name: col.name,
          parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
          itemCount: children.length,
        });
      }
    } catch {
      // Non-fatal
    }

    const tagCounts = new Map<string, number>();
    try {
      const itemsApi = Zotero.Items as unknown as {
        getAll?: (
          libId: number,
          onlyTopLevel?: boolean,
          includeDeleted?: boolean,
          excludeAnnotations?: boolean,
        ) => Promise<Zotero.Item[]>;
      };
      const allTop =
        typeof itemsApi.getAll === "function"
          ? await itemsApi.getAll(libraryID, true, false, true)
          : [];
      for (const it of allTop) {
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalItem(it)) continue;
        for (const t of it.getTags?.() ?? []) {
          if (!t.tag || t.tag.startsWith("_ai_")) continue;
          tagCounts.set(t.tag, (tagCounts.get(t.tag) ?? 0) + 1);
        }
      }
    } catch {
      // Non-fatal
    }

    const tags = Array.from(tagCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 120);

    return { collections, tags };
  }

  /**
   * Audits papers for missing DOIs, abstracts, dates, or inconsistent venue formatting,
   * optionally querying Crossref for repair suggestions (`FR-7.2`).
   */
  public async inspectMetadataIssues(input: {
    itemKeys?: string[];
    collectionKey?: string;
    lookupExternal?: boolean;
    limit?: number;
  }): Promise<
    Array<{
      itemKey: string;
      title: string;
      issues: string[];
      current: Record<string, string>;
      suggested?: { source: string; fields: Record<string, string> };
    }>
  > {
    if (typeof Zotero === "undefined") return [];
    const libraryID = Zotero.Libraries.userLibraryID;
    const limit = Math.min(20, Math.max(1, input.limit ?? 10));
    const items: Zotero.Item[] = [];

    if (input.itemKeys && input.itemKeys.length > 0) {
      for (const key of input.itemKeys.slice(0, limit)) {
        const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
        if (it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it)) {
          items.push(it);
        }
      }
    } else if (input.collectionKey) {
      const col = Zotero.Collections.getByLibraryAndKey(libraryID, input.collectionKey);
      if (col && typeof col === "object") {
        for (const it of (col.getChildItems?.(false) ?? []).slice(0, limit * 2)) {
          if (it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it)) {
            items.push(it);
          }
        }
      }
    }

    const report = [];

    for (const item of items.slice(0, limit)) {
      const venueField = getVenueFieldForItem(item);
      const fieldsToAudit = ["title", "date", venueField, "DOI", "abstractNote", "volume", "issue", "pages"];
      const current = readItemEditableFields(item, fieldsToAudit);
      const issues: string[] = [];
      if (!current.DOI) issues.push("Missing DOI");
      if (!current.abstractNote) issues.push("Missing abstract");
      if (!current.date) issues.push("Missing publication date");
      const currentVenue = current[venueField] ?? "";
      if (!currentVenue) {
        issues.push(`Missing venue / ${venueField}`);
      } else {
        const normalizedVenue = normalizeVenueName(currentVenue);
        if (normalizedVenue !== currentVenue) {
          issues.push(`Inconsistent venue formatting ("${currentVenue}" → "${normalizedVenue}")`);
        }
      }

      let suggested: { source: string; fields: Record<string, string> } | undefined;
      if (input.lookupExternal && issues.length > 0) {
        const creators = item.getCreators?.() ?? [];
        const ext = await lookupExternalMetadataRepair({
          doi: current.DOI || undefined,
          title: current.title || undefined,
          firstAuthorLastName: creators[0]?.lastName || undefined,
        });
        if (ext) {
          const mappedFields = { ...ext.fields };
          if (mappedFields.publicationTitle && venueField !== "publicationTitle") {
            mappedFields[venueField] = mappedFields.publicationTitle;
            delete mappedFields.publicationTitle;
          }
          suggested = { source: ext.source, fields: mappedFields };
        }
      }

      report.push({
        itemKey: item.key,
        title: current.title || "Untitled",
        issues,
        current,
        suggested,
      });
    }

    return report;
  }

  /**
   * Phase 1 (`propose()`): `update_metadata` (`FR-7.1` & `FR-7.2`).
   */
  public async proposeUpdateMetadata(input: {
    summary?: string;
    updates: Array<{
      itemKey: string;
      fields?: Record<string, string>;
      autoLookupExternal?: boolean;
      overwriteExisting?: boolean;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = Zotero.Libraries.userLibraryID;
    const diffs: ProposedMetadataDiff[] = [];

    for (const spec of input.updates.slice(0, 25)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;

      const paperTitle = String(item.getField?.("title") ?? "Untitled").trim();
      const venueField = getVenueFieldForItem(item);
      const mergedProposed: Record<string, string> = {};
      const sources: string[] = [];

      if (spec.autoLookupExternal) {
        const creators = item.getCreators?.() ?? [];
        const ext = await lookupExternalMetadataRepair({
          doi: String(item.getField?.("DOI") ?? "").trim() || undefined,
          title: paperTitle,
          firstAuthorLastName: creators[0]?.lastName || undefined,
        });
        if (ext) {
          Object.assign(mergedProposed, ext.fields);
          if (mergedProposed.publicationTitle && venueField !== "publicationTitle") {
            mergedProposed[venueField] = mergedProposed.publicationTitle;
            delete mergedProposed.publicationTitle;
          }
          sources.push(ext.source);
        }
        // Also normalize existing venue even if external lookup found nothing new
        let existingVenue = "";
        try {
          existingVenue = String(item.getField?.(venueField) ?? "").trim();
        } catch {
          // Non-fatal: venueField may not apply to this itemType
        }
        if (existingVenue && !mergedProposed[venueField]) {
          const norm = normalizeVenueName(existingVenue);
          if (norm !== existingVenue) {
            mergedProposed[venueField] = norm;
            sources.push("Normalized");
          }
        }
      }

      if (spec.fields && typeof spec.fields === "object") {
        for (const [k, v] of Object.entries(spec.fields)) {
          if (typeof v === "string" && v.trim()) {
            const targetKey = k === "publicationTitle" ? venueField : k;
            mergedProposed[targetKey] = v.trim();
          }
        }
        if (sources.length === 0) sources.push("Proposed");
      }

      const candidateKeys = Object.keys(mergedProposed);
      if (candidateKeys.length === 0) continue;

      const currentFields = readItemEditableFields(item, candidateKeys);
      const changes = diffMetadataFields(currentFields, mergedProposed, {
        overwriteExisting: spec.overwriteExisting ?? Boolean(spec.fields),
      });
      if (changes.length === 0) continue;

      diffs.push({
        id: `meta-${createUuid().slice(0, 10)}`,
        itemKey: item.key,
        paperTitle,
        source: sources.join(" · ") || undefined,
        changes,
        selected: true,
      });
    }

    if (diffs.length === 0) {
      return { error: "No metadata differences were found to apply." };
    }

    const totalFields = diffs.reduce((acc, d) => acc + d.changes.length, 0);
    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "update_metadata",
      title: `Update Metadata (${diffs.length} ${diffs.length === 1 ? "item" : "items"}, ${totalFields} ${totalFields === 1 ? "field" : "fields"})`,
      summary:
        input.summary?.trim() ||
        `Review and apply ${totalFields} metadata update${totalFields === 1 ? "" : "s"} across ${diffs.length} paper${diffs.length === 1 ? "" : "s"}.`,
      status: "pending",
      items: [],
      metadataDiffs: diffs,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `manage_tags` (`FR-7.1` & `FR-7.2`).
   */
  public async proposeManageTags(input: {
    summary?: string;
    changes: Array<{
      itemKey: string;
      addTags?: string[];
      removeTags?: string[];
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = Zotero.Libraries.userLibraryID;
    const diffs: ProposedTagDiff[] = [];

    for (const spec of input.changes.slice(0, 30)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || isInternalItem(item)) continue;
      const existingTags = (item.getTags?.() ?? [])
        .map((t) => t.tag)
        .filter((t) => Boolean(t) && !t.startsWith("_ai_"));
      const effective = computeEffectiveTagChanges(existingTags, spec.addTags, spec.removeTags);
      if (effective.addTags.length === 0 && effective.removeTags.length === 0) continue;

      diffs.push({
        id: `tag-${createUuid().slice(0, 10)}`,
        itemKey: item.key,
        paperTitle: String(item.getField?.("title") ?? "Untitled").trim(),
        existingTags,
        addTags: effective.addTags,
        removeTags: effective.removeTags,
        reason: spec.reason?.trim() || undefined,
        selected: true,
      });
    }

    if (diffs.length === 0) {
      return { error: "All requested tags are already in the desired state." };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "manage_tags",
      title: `Update Tags (${diffs.length} ${diffs.length === 1 ? "paper" : "papers"})`,
      summary:
        input.summary?.trim() ||
        `Apply tag additions/removals across ${diffs.length} Zotero item${diffs.length === 1 ? "" : "s"}.`,
      status: "pending",
      items: [],
      tagDiffs: diffs,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `assign_collections` (`FR-7.1` & `FR-7.2`).
   */
  public async proposeAssignCollections(input: {
    summary?: string;
    assignments: Array<{
      itemKey: string;
      addCollections?: string[];
      removeCollections?: string[];
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = Zotero.Libraries.userLibraryID;
    const allCols = getAllUserCollections();
    const diffs: ProposedCollectionDiff[] = [];

    for (const spec of input.assignments.slice(0, 30)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;

      const existingColKeys = new Set<string>();
      for (const cid of item.getCollections?.() ?? []) {
        const col = Zotero.Collections.get(cid);
        if (col && !col.deleted) existingColKeys.add(col.key);
      }

      const addRefs = resolveCollectionInput(spec.addCollections, allCols).filter(
        (c) => !existingColKeys.has(c.key),
      );
      const removeRefs = resolveCollectionInput(spec.removeCollections, allCols).filter((c) =>
        existingColKeys.has(c.key),
      );
      if (addRefs.length === 0 && removeRefs.length === 0) continue;

      diffs.push({
        id: `col-${createUuid().slice(0, 10)}`,
        itemKey: item.key,
        paperTitle: String(item.getField?.("title") ?? "Untitled").trim(),
        addCollections: addRefs,
        removeCollections: removeRefs,
        reason: spec.reason?.trim() || undefined,
        selected: true,
      });
    }

    if (diffs.length === 0) {
      return {
        error:
          "No effective collection changes found (verify collection keys/names with `list_library_taxonomy`).",
      };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "assign_collections",
      title: `Assign Collections (${diffs.length} ${diffs.length === 1 ? "paper" : "papers"})`,
      summary:
        input.summary?.trim() ||
        `Update collection membership for ${diffs.length} Zotero paper${diffs.length === 1 ? "" : "s"}.`,
      status: "pending",
      items: [],
      collectionDiffs: diffs,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `create_note` (`FR-7.1` & `FR-7.3`).
   */
  public async proposeCreateNote(input: {
    title: string;
    markdown: string;
    parentItemKey?: string;
    standalone?: boolean;
    tags?: string[];
    citations?: CitationAnchor[];
    images?: Array<{ src: string; alt?: string }>;
    summary?: string;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const markdown = input.markdown.trim();
    if (!markdown) return { error: "Note Markdown content cannot be empty." };

    const libraryID = Zotero.Libraries.userLibraryID;
    let parentKey: string | undefined;
    let parentTitle: string | undefined;
    if (!input.standalone && input.parentItemKey) {
      const parent = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, input.parentItemKey);
      if (parent && !parent.deleted && !isInternalItem(parent)) {
        const regular = parent.isAttachment?.() && parent.parentItem ? parent.parentItem : parent;
        parentKey = regular.key;
        parentTitle = String(regular.getField?.("title") ?? "Untitled paper").trim();
      }
    }

    const standalone = Boolean(input.standalone || !parentKey);
    const title = input.title.trim() || (parentTitle ? `Notes: ${parentTitle}` : "Prism Research Note");
    const htmlPreview = renderMarkdownToZoteroNoteHtml(markdown, {
      title,
      citations: input.citations,
      images: input.images,
    });
    const cleanTags = (input.tags ?? [])
      .map((t) => t.trim().replace(/^#/, ""))
      .filter((t) => Boolean(t) && !t.startsWith("_ai_"));

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "create_note",
      title: standalone ? `Create Standalone Note` : `Create Child Note`,
      summary:
        input.summary?.trim() ||
        (standalone
          ? `Create standalone Zotero note "${title}".`
          : `Attach child note "${title}" under "${parentTitle}".`),
      status: "pending",
      items: [],
      noteCreate: {
        title,
        parentItemKey: parentKey,
        parentPaperTitle: parentTitle,
        standalone,
        markdown,
        htmlPreview,
        tags: cleanTags.length > 0 ? cleanTags : undefined,
        citationCount: input.citations?.length ?? 0,
        imageCount: input.images?.length ?? 0,
      },
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Direct user-initiated "Save Reply as Note" action from the message toolbar (`FR-7.3`):
   * preserves Markdown formatting, comparison tables, LaTeX math, embedded images, and
   * `zotero://` citation links.
   */
  public async saveReplyAsZoteroNote(input: {
    title: string;
    markdown: string;
    parentItemKey?: string | null;
    standalone: boolean;
    citations?: CitationAnchor[];
    images?: Array<{ src: string; alt?: string }>;
    tags?: string[];
  }): Promise<{ ok: boolean; message: string; noteKey?: string }> {
    const images = input.images;
    let markdown = input.markdown;
    let omittedImages = false;

    let proposed = await this.proposeCreateNote({
      title: input.title,
      markdown,
      parentItemKey: input.parentItemKey ?? undefined,
      standalone: input.standalone,
      citations: input.citations,
      images,
      tags: input.tags ?? ["Prism Note"],
    });
    if (
      proposed.proposal?.noteCreate &&
      proposed.proposal.noteCreate.htmlPreview.length > 230_000
    ) {
      if (images && images.length > 0) {
        omittedImages = true;
        markdown = `${markdown.trim()}\n\n> *Note: Embedded images were omitted to stay within Zotero's 250 KB note sync limit.*`;
        proposed = await this.proposeCreateNote({
          title: input.title,
          markdown,
          parentItemKey: input.parentItemKey ?? undefined,
          standalone: input.standalone,
          citations: input.citations,
          tags: input.tags ?? ["Prism Note"],
        });
      }
      if (
        proposed.proposal?.noteCreate &&
        proposed.proposal.noteCreate.htmlPreview.length > 230_000
      ) {
        return {
          ok: false,
          message:
            "This reply exceeds Zotero's 250 KB Note sync limit. Export to Markdown or DOCX instead.",
        };
      }
    }
    if (proposed.error || !proposed.proposal) {
      return { ok: false, message: proposed.error ?? "Could not prepare Zotero note." };
    }
    const committed = await this.commitProposal(proposed.proposal.id, {});
    if (!committed || committed.status !== "committed") {
      return { ok: false, message: committed?.error ?? "Failed saving Zotero note." };
    }
    const noteKey =
      committed.undoSnapshot?.kind === "create_note"
        ? committed.undoSnapshot.createdNoteKey
        : undefined;
    const suffix = omittedImages ? " (embedded images omitted to fit Zotero's 250 KB sync cap)" : "";
    return {
      ok: true,
      noteKey,
      message: committed.noteCreate?.standalone
        ? `Saved standalone Zotero note "${committed.noteCreate.title}"${suffix}.`
        : `Saved child Zotero note "${committed.noteCreate?.title ?? input.title}"${suffix}.`,
    };
  }

  /**
   * Reads a Zotero note cleanly so the agent can inspect its exact text before calling `edit_note` (`FR-7.3`).
   */
  public async readNoteByKey(noteKey: string): Promise<{
    noteKey: string;
    title: string;
    parentItemKey?: string;
    parentPaperTitle?: string;
    text: string;
    html: string;
    tags: string[];
  } | null> {
    if (typeof Zotero === "undefined") return null;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, noteKey);
    if (!item || item.deleted || !item.isNote?.() || isInternalItem(item)) {
      return null;
    }
    const html = String(item.getNote?.() ?? "");
    const text = htmlToReadableNoteText(html);
    const title =
      String((item as unknown as { getNoteTitle?: () => string }).getNoteTitle?.() ?? "").trim() ||
      text.split("\n")[0]?.slice(0, 80) ||
      "Untitled Note";
    const parent = item.parentItem && !item.parentItem.deleted ? item.parentItem : null;
    return {
      noteKey: item.key,
      title,
      parentItemKey: parent?.key,
      parentPaperTitle: parent ? String(parent.getField?.("title") ?? "").trim() : undefined,
      text,
      html,
      tags: (item.getTags?.() ?? [])
        .map((t) => t.tag)
        .filter((t) => Boolean(t) && !t.startsWith("_ai_")),
    };
  }

  /**
   * Phase 1 (`propose()`): `edit_note` surgical patch with inline diff & multi-occurrence
   * disambiguation (`FR-7.1` & `FR-7.3`).
   */
  public async proposeEditNote(input: {
    noteKey: string;
    findText: string;
    replaceText: string;
    occurrenceIndex?: number | "all";
    summary?: string;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    const noteInfo = await this.readNoteByKey(input.noteKey);
    if (!noteInfo) {
      return { error: `Zotero note "${input.noteKey}" was not found or is not editable.` };
    }
    const findText = input.findText;
    if (!findText.trim()) {
      return { error: "`findText` must be a non-empty excerpt present in the note." };
    }

    const occurrences = findNotePatchOccurrences(noteInfo.html, findText);
    if (occurrences.length === 0) {
      return {
        error: `Could not find "${findText.slice(0, 80)}" inside note "${noteInfo.title}". Call \`read_note_content\` first to copy the exact target text.`,
      };
    }

    const chosen: number | "all" =
      input.occurrenceIndex === "all"
        ? "all"
        : typeof input.occurrenceIndex === "number" &&
            input.occurrenceIndex >= 0 &&
            input.occurrenceIndex < occurrences.length
          ? input.occurrenceIndex
          : 0;

    const patched = applyNotePatchToHtml(noteInfo.html, findText, input.replaceText, chosen);
    if (!patched.ok) {
      return { error: "Failed to construct surgical note patch preview." };
    }

    const beforeText = htmlToReadableNoteText(noteInfo.html);
    const afterText = htmlToReadableNoteText(patched.patchedHtml);
    const diffLines = computeLineDiff(beforeText, afterText, 2);

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "edit_note",
      title: `Edit Note: ${noteInfo.title.slice(0, 42)}`,
      summary:
        input.summary?.trim() ||
        (occurrences.length > 1
          ? `Found ${occurrences.length} matching occurrences in "${noteInfo.title}" — select which match to patch before approving.`
          : `Apply surgical edit to note "${noteInfo.title}".`),
      status: "pending",
      items: [],
      noteEdit: {
        noteKey: noteInfo.noteKey,
        noteTitle: noteInfo.title,
        parentItemKey: noteInfo.parentItemKey,
        parentPaperTitle: noteInfo.parentPaperTitle,
        findText,
        replaceText: input.replaceText,
        occurrences,
        selectedOccurrenceIndex: chosen,
        beforeHtml: noteInfo.html,
        afterHtml: patched.patchedHtml,
        diffLines,
      },
      createdAt: now,
      updatedAt: now,
    };

    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `import_paper` — prepares discovered web-search / arXiv / DOI papers
   * with target collection classification for explicit user approval prior to writing (`FR-8.1`).
   */
  public async proposeImportPapers(input: {
    summary?: string;
    papers: Array<{
      doi?: string;
      title?: string;
      authors?: string[];
      year?: number;
      venue?: string;
      abstractText?: string;
      url?: string;
      openAccessPdfUrl?: string;
      collectionKey?: string;
      collectionName?: string;
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = Zotero.Libraries.userLibraryID;
    const allCols = getAllUserCollections();
    const imports: ProposedPaperImport[] = [];
    const seenNormalizedTitles = new Set<string>();
    let skippedDuplicateCount = 0;

    const normalizeTitleKey = (raw: string): string =>
      raw
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
        .trim();

    for (const spec of input.papers.slice(0, 10)) {
      const title = spec.title?.trim() ?? "";
      const authors = Array.isArray(spec.authors) ? spec.authors.map(String).filter(Boolean) : [];
      let year = spec.year;
      let venue = spec.venue?.trim();
      let abstractText = spec.abstractText?.trim();
      const url = spec.url?.trim();
      const openAccessPdfUrl = spec.openAccessPdfUrl?.trim();
      let doi = spec.doi ? normalizeDoi(spec.doi) : undefined;

      // Auto-derive canonical arXiv DOI from arXiv landing/PDF URLs when DOI was omitted
      if (!doi && url) {
        const arxivMatch = url.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?/i);
        if (arxivMatch?.[1]) {
          doi = `10.48550/arXiv.${arxivMatch[1]}`;
        }
      }

      // Lightweight Crossref enrichment if web-search metadata is missing DOI, venue, year, or abstract
      if ((doi || title) && (!doi || !venue || !year || !abstractText)) {
        try {
          const repair = await lookupExternalMetadataRepair({
            doi,
            title: title || undefined,
            firstAuthorLastName: authors[0]?.split(/\s+/).pop(),
          });
          if (repair?.fields) {
            doi = doi || repair.fields.DOI;
            venue = venue || repair.fields.publicationTitle;
            abstractText = abstractText || repair.fields.abstractNote;
            if (!year && repair.fields.date) {
              const yMatch = repair.fields.date.match(/\b(19|20)\d{2}\b/);
              if (yMatch?.[0]) year = Number(yMatch[0]);
            }
          }
        } catch {
          // Non-fatal: web-search metadata alone is still valid for import
        }
      }

      if (!title && !doi) continue;

      const titleNorm = title ? normalizeTitleKey(title) : "";
      if (titleNorm && seenNormalizedTitles.has(titleNorm)) {
        continue;
      }

      // Skip papers already in the user's library (matched by DOI or exact title)
      let alreadyInLibrary = false;
      if (doi) {
        try {
          const dupSearch = new Zotero.Search({ libraryID });
          dupSearch.addCondition("DOI", "is", doi);
          dupSearch.addCondition("deleted", "false");
          const existingIds = await dupSearch.search();
          if (existingIds.length > 0) {
            alreadyInLibrary = true;
          }
        } catch {
          // Non-fatal duplicate check
        }
      }
      if (!alreadyInLibrary && title && title.length >= 12) {
        try {
          const titleSearch = new Zotero.Search({ libraryID });
          titleSearch.addCondition("title", "is", title);
          titleSearch.addCondition("deleted", "false");
          const existingIds = await titleSearch.search();
          if (existingIds.length > 0) {
            alreadyInLibrary = true;
          }
        } catch {
          // Non-fatal duplicate check
        }
      }
      if (alreadyInLibrary) {
        skippedDuplicateCount += 1;
        continue;
      }

      if (titleNorm) {
        seenNormalizedTitles.add(titleNorm);
      }

      const rawColCandidates = [spec.collectionKey?.trim(), spec.collectionName?.trim()].filter(
        (v): v is string => Boolean(v),
      );
      const resolvedCol =
        rawColCandidates.length > 0
          ? resolveCollectionInput(rawColCandidates, allCols)[0]
          : undefined;
      const requestedNewColName =
        !resolvedCol && spec.collectionName?.trim()
          ? spec.collectionName.trim().slice(0, 80)
          : undefined;

      imports.push({
        id: `imp-${createUuid().slice(0, 10)}`,
        doi,
        title: title || `DOI: ${doi}`,
        authors,
        year,
        venue,
        abstractText: abstractText?.slice(0, 1500),
        url: url || (doi ? `https://doi.org/${doi}` : undefined),
        openAccessPdfUrl,
        collectionKey: resolvedCol?.key,
        collectionName: resolvedCol?.name ?? requestedNewColName,
        isNewCollection: Boolean(requestedNewColName),
        reason: spec.reason?.trim()?.slice(0, 240) || undefined,
        selected: true,
      });
    }

    if (imports.length === 0) {
      return {
        error:
          skippedDuplicateCount > 0
            ? `All ${skippedDuplicateCount} requested paper(s) are already in your Zotero library.`
            : "No valid paper title, URL, or DOI provided to import.",
      };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "import_paper",
      title: `Import ${imports.length} ${imports.length === 1 ? "Paper" : "Papers"} to Zotero`,
      summary:
        input.summary?.trim() ||
        `Create ${imports.length} new bibliographic item${imports.length === 1 ? "" : "s"} in your Zotero library.`,
      status: "pending",
      items: [],
      paperImports: imports,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `mcp_tool_call` — gates external MCP server calls through Prism's
   * inline Approval Card whenever required by the server's safety policy (`FR-8.4`).
   */
  public proposeMcpToolCall(spec: ProposedMcpToolCall): ApprovalProposal {
    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "mcp_tool_call",
      title: `Run External MCP Tool: ${spec.toolName}`,
      summary: `Server "${spec.serverName}" requested permission to execute \`${spec.toolName}\`.`,
      status: "pending",
      items: [],
      mcpToolCall: spec,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return proposal;
  }

  /**
   * Unified Phase 2 (`commit()`): Executes ONLY after explicit user approval on the Approval Card,
   * atomically inside `Zotero.DB.executeTransaction`, capturing reverse state for Undo (`FR-7.1`).
   */
  public async commitProposal(
    proposalId: string,
    options: {
      selectedItemIds?: string[];
      selectedOccurrenceIndex?: number | "all";
      fallbackProposal?: ApprovalProposal;
    },
  ): Promise<ApprovalProposal | null> {
    const existing = this.proposals.get(proposalId) ?? options.fallbackProposal;
    if (!existing) {
      // May live in annotationManager
      return annotationManager.commitAnnotationProposal(
        proposalId,
        options.selectedItemIds,
        options.fallbackProposal,
      );
    }

    if (existing.kind === "create_annotations") {
      return annotationManager.commitAnnotationProposal(
        proposalId,
        options.selectedItemIds,
        existing,
      );
    }

    const libraryID = Zotero.Libraries.userLibraryID;
    const selectedSet = options.selectedItemIds ? new Set(options.selectedItemIds) : null;

    try {
      if (existing.kind === "update_metadata") {
        const targets = (existing.metadataDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one metadata update before approving.");
        }

        const resolvedItems: Array<{ diff: ProposedMetadataDiff; item: Zotero.Item }> = [];
        for (const diff of targets) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
          if (item && !item.deleted) resolvedItems.push({ diff, item });
        }

        const previousItems: Array<{ itemKey: string; previousFields: Record<string, string> }> = [];
        let changedFieldCount = 0;

        await runAtomicZoteroTransaction(async () => {
          for (const { diff, item } of resolvedItems) {
            const prevFields: Record<string, string> = {};
            for (const ch of diff.changes) {
              try {
                prevFields[ch.field] = String(item.getField?.(ch.field) ?? "");
                item.setField(ch.field, ch.after);
                changedFieldCount += 1;
              } catch (err) {
                logger.debug(`Skipped unsupported Zotero field "${ch.field}": ${String(err)}`);
              }
            }
            previousItems.push({ itemKey: item.key, previousFields: prevFields });
            await saveItemInsideTx(item);
          }
        });

        return this.storeUpdated({
          ...existing,
          status: "committed",
          metadataDiffs: (existing.metadataDiffs ?? []).map((d) => ({
            ...d,
            selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
          })),
          undoSnapshot: { kind: "update_metadata", items: previousItems },
          appliedCount: changedFieldCount,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "manage_tags") {
        const targets = (existing.tagDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one paper before approving.");
        }

        const undoItems: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }> = [];
        const allAddedTags = targets.flatMap((diff) => diff.addTags);

        await runTransactionWithTagRetry(allAddedTags, async () => {
          undoItems.length = 0;
          for (const diff of targets) {
            // Re-fetch fresh Zotero.Item inside retry closure so rolled-back mutations never linger
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
            if (!item || item.deleted) continue;
            const added: string[] = [];
            const removed: string[] = [];
            for (const t of diff.addTags) {
              if (!item.hasTag?.(t)) {
                item.addTag(t);
                added.push(t);
              }
            }
            for (const t of diff.removeTags) {
              if (item.hasTag?.(t)) {
                item.removeTag(t);
                removed.push(t);
              }
            }
            undoItems.push({ itemKey: item.key, addedTags: added, removedTags: removed });
            await saveItemInsideTx(item);
          }
        });

        return this.storeUpdated({
          ...existing,
          status: "committed",
          tagDiffs: (existing.tagDiffs ?? []).map((d) => ({
            ...d,
            selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
          })),
          undoSnapshot: { kind: "manage_tags", items: undoItems },
          appliedCount: undoItems.length,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "assign_collections") {
        const targets = (existing.collectionDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one paper before approving.");
        }

        const resolvedItems: Array<{ diff: ProposedCollectionDiff; item: Zotero.Item }> = [];
        for (const diff of targets) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
          if (item && !item.deleted) resolvedItems.push({ diff, item });
        }

        const undoItems: Array<{ itemKey: string; addedKeys: string[]; removedKeys: string[] }> = [];

        await runAtomicZoteroTransaction(async () => {
          for (const { diff, item } of resolvedItems) {
            const addedKeys: string[] = [];
            const removedKeys: string[] = [];
            for (const c of diff.addCollections) {
              item.addToCollection(c.key);
              addedKeys.push(c.key);
            }
            for (const c of diff.removeCollections) {
              item.removeFromCollection(c.key);
              removedKeys.push(c.key);
            }
            undoItems.push({ itemKey: item.key, addedKeys, removedKeys });
            await saveItemInsideTx(item);
          }
        });

        return this.storeUpdated({
          ...existing,
          status: "committed",
          collectionDiffs: (existing.collectionDiffs ?? []).map((d) => ({
            ...d,
            selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
          })),
          undoSnapshot: { kind: "assign_collections", items: undoItems },
          appliedCount: undoItems.length,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "create_note" && existing.noteCreate) {
        const spec = existing.noteCreate;
        let createdNoteId: number | undefined;
        let createdNoteKey: string | undefined;

        await runTransactionWithTagRetry(spec.tags ?? [], async () => {
          const note = new Zotero.Item("note");
          note.libraryID = libraryID;
          if (!spec.standalone && spec.parentItemKey) {
            note.parentKey = spec.parentItemKey;
          }
          note.setNote(spec.htmlPreview);
          for (const tag of spec.tags ?? []) {
            note.addTag(tag);
          }
          await saveItemInsideTx(note);
          createdNoteId = note.id;
          createdNoteKey = note.key;
        });

        return this.storeUpdated({
          ...existing,
          status: "committed",
          undoSnapshot: { kind: "create_note", createdNoteId, createdNoteKey },
          appliedCount: 1,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "edit_note" && existing.noteEdit) {
        const edit = existing.noteEdit;
        const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, edit.noteKey);
        if (!note || note.deleted || !note.isNote?.()) {
          return this.failPending(existing, `Note "${edit.noteKey}" could not be found.`);
        }

        const currentHtml = String(note.getNote?.() ?? "");
        const chosen = options.selectedOccurrenceIndex ?? edit.selectedOccurrenceIndex;
        const patched = applyNotePatchToHtml(currentHtml, edit.findText, edit.replaceText, chosen);
        if (!patched.ok) {
          return this.failPending(
            existing,
            "Target text was modified since preview. Re-read the note and generate a fresh edit.",
          );
        }

        await runAtomicZoteroTransaction(async () => {
          note.setNote(patched.patchedHtml);
          await saveItemInsideTx(note);
        });

        const updatedDiffLines = computeLineDiff(
          htmlToReadableNoteText(currentHtml),
          htmlToReadableNoteText(patched.patchedHtml),
          2,
        );

        return this.storeUpdated({
          ...existing,
          status: "committed",
          noteEdit: {
            ...edit,
            selectedOccurrenceIndex: chosen,
            beforeHtml: currentHtml,
            afterHtml: patched.patchedHtml,
            diffLines: updatedDiffLines,
          },
          undoSnapshot: {
            kind: "edit_note",
            noteKey: note.key,
            previousHtml: currentHtml,
          },
          appliedCount: patched.replacedCount,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "import_paper") {
        const targets = (existing.paperImports ?? []).filter((p) =>
          selectedSet ? selectedSet.has(p.id) : p.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one paper to import.");
        }

        const createdIds: number[] = [];
        const createdKeys: string[] = [];
        const createdCollectionIds: number[] = [];
        const createdCollectionKeys: string[] = [];
        const existingCols = getAllUserCollections();
        const newlyCreatedColByLowerName = new Map<string, string>();

        await runAtomicZoteroTransaction(async () => {
          for (const spec of targets) {
            let targetCollectionKey = spec.collectionKey;
            if (!targetCollectionKey && spec.collectionName?.trim()) {
              const lower = spec.collectionName.trim().toLowerCase();
              const matchedExisting = existingCols.find((c) => c.name.toLowerCase() === lower);
              if (matchedExisting) {
                targetCollectionKey = matchedExisting.key;
              } else if (newlyCreatedColByLowerName.has(lower)) {
                targetCollectionKey = newlyCreatedColByLowerName.get(lower);
              } else if (typeof Zotero.Collection === "function") {
                const col = new Zotero.Collection({
                  libraryID,
                  name: spec.collectionName.trim(),
                } as never);
                col.name = spec.collectionName.trim();
                await saveItemInsideTx(col as unknown as Zotero.Item);
                targetCollectionKey = col.key;
                newlyCreatedColByLowerName.set(lower, col.key);
                createdCollectionIds.push(col.id);
                createdCollectionKeys.push(col.key);
              }
            }

            const venueStr = spec.venue ? normalizeVenueName(spec.venue) : "";
            const isPreprint =
              (!venueStr || /\barxiv\b|\bbiorxiv\b|\bmedrxiv\b|\bpreprint\b/i.test(venueStr)) &&
              Boolean(
                spec.url?.match(/arxiv\.org|biorxiv\.org|medrxiv\.org/i) ||
                  spec.doi?.toLowerCase().startsWith("10.48550/arxiv"),
              );
            const isConference =
              !isPreprint &&
              /\b(?:proceedings|conference|symposium|workshop|neurips|icml|iclr|cvpr|iccv|eccv|acl|emnlp|naacl|aaai|ijcai|ccs|sp|usenix|ndss|chi|uist|sigcomm|sosp|osdi|icse|fse|ase|kdd|www|sigir)\b/i.test(
                venueStr,
              );
            const itemType = isPreprint
              ? "preprint"
              : isConference
                ? "conferencePaper"
                : "journalArticle";

            const item = new Zotero.Item(itemType);
            item.libraryID = libraryID;
            item.setField("title", spec.title);
            if (spec.doi) {
              try {
                item.setField("DOI", spec.doi);
              } catch {
                // Skip if item type omits DOI field
              }
            }
            if (spec.year) item.setField("date", String(spec.year));
            if (venueStr) {
              const venueField =
                itemType === "conferencePaper"
                  ? "proceedingsTitle"
                  : itemType === "preprint"
                    ? "repository"
                    : "publicationTitle";
              try {
                item.setField(venueField, venueStr);
              } catch {
                try {
                  item.setField("publicationTitle", venueStr);
                } catch {
                  // Ignore unsupported venue field
                }
              }
            }
            if (spec.abstractText) item.setField("abstractNote", spec.abstractText);
            if (spec.url || spec.openAccessPdfUrl) {
              item.setField("url", spec.url || spec.openAccessPdfUrl || "");
            }
            if (spec.authors.length > 0 && typeof item.setCreators === "function") {
              item.setCreators(
                spec.authors.map((full) => {
                  const parts = full.trim().split(/\s+/);
                  const lastName = parts.pop() || full;
                  const firstName = parts.join(" ");
                  return { creatorType: "author", firstName, lastName };
                }),
              );
            }
            if (targetCollectionKey) {
              item.addToCollection(targetCollectionKey);
            }
            await saveItemInsideTx(item);
            createdIds.push(item.id);
            createdKeys.push(item.key);
          }
        });

        return this.storeUpdated({
          ...existing,
          status: "committed",
          paperImports: (existing.paperImports ?? []).map((p) => ({
            ...p,
            selected: selectedSet ? selectedSet.has(p.id) : p.selected !== false,
          })),
          undoSnapshot: {
            kind: "import_paper",
            createdItemIds: createdIds,
            createdItemKeys: createdKeys,
            createdCollectionIds:
              createdCollectionIds.length > 0 ? createdCollectionIds : undefined,
            createdCollectionKeys:
              createdCollectionKeys.length > 0 ? createdCollectionKeys : undefined,
          },
          appliedCount: createdIds.length,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "mcp_tool_call" && existing.mcpToolCall) {
        const spec = existing.mcpToolCall;
        const exec = await mcpClientManager.executeToolDirect(
          spec.serverId,
          spec.toolName,
          spec.parsedArguments,
        );
        return this.storeUpdated({
          ...existing,
          status: "committed",
          mcpToolCall: {
            ...spec,
            resultContent: exec.text,
            isError: exec.isError,
          },
          appliedCount: 1,
          error: exec.isError ? exec.text : undefined,
          updatedAt: Date.now(),
        });
      }

      return existing;
    } catch (err) {
      logger.error(err, `Failed committing Prism proposal ${proposalId}`);
      return this.failPending(existing, formatZoteroError(err));
    }
  }

  public rejectProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
  ): ApprovalProposal | null {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) {
      return annotationManager.rejectAnnotationProposal(proposalId, fallbackProposal);
    }
    if (existing.kind === "create_annotations") {
      return annotationManager.rejectAnnotationProposal(proposalId, existing);
    }
    return this.storeUpdated({
      ...existing,
      status: "rejected",
      error: undefined,
      updatedAt: Date.now(),
    });
  }

  /**
   * Unified one-click atomic Undo for every committed mutation kind (`FR-7.1`).
   */
  public async undoProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
  ): Promise<ApprovalProposal | null> {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) {
      return annotationManager.undoAnnotationProposal(proposalId, fallbackProposal);
    }
    if (existing.kind === "create_annotations") {
      return annotationManager.undoAnnotationProposal(proposalId, existing);
    }

    const snap = existing.undoSnapshot;
    if (!snap) {
      return this.storeUpdated({
        ...existing,
        error: "Undo snapshot is unavailable for this action.",
        updatedAt: Date.now(),
      });
    }

    const libraryID = Zotero.Libraries.userLibraryID;

    try {
      if (snap.kind === "update_metadata") {
        const resolved: Array<{ item: Zotero.Item; previousFields: Record<string, string> }> = [];
        for (const entry of snap.items) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, entry.itemKey);
          if (item && !item.deleted) resolved.push({ item, previousFields: entry.previousFields });
        }
        await runAtomicZoteroTransaction(async () => {
          for (const { item, previousFields } of resolved) {
            for (const [field, val] of Object.entries(previousFields)) {
              try {
                item.setField(field, val);
              } catch {
                // Skip non-applicable field
              }
            }
            await saveItemInsideTx(item);
          }
        });
      } else if (snap.kind === "manage_tags") {
        const restoredTags = snap.items.flatMap((entry) => entry.removedTags);
        await runTransactionWithTagRetry(restoredTags, async () => {
          for (const entry of snap.items) {
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, entry.itemKey);
            if (!item || item.deleted) continue;
            for (const t of entry.addedTags) item.removeTag(t);
            for (const t of entry.removedTags) item.addTag(t);
            await saveItemInsideTx(item);
          }
        });
      } else if (snap.kind === "assign_collections") {
        const resolved: Array<{ item: Zotero.Item; addedKeys: string[]; removedKeys: string[] }> = [];
        for (const entry of snap.items) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, entry.itemKey);
          if (item && !item.deleted) resolved.push({ item, ...entry });
        }
        await runAtomicZoteroTransaction(async () => {
          for (const { item, addedKeys, removedKeys } of resolved) {
            for (const k of addedKeys) item.removeFromCollection(k);
            for (const k of removedKeys) item.addToCollection(k);
            await saveItemInsideTx(item);
          }
        });
      } else if (snap.kind === "create_note") {
        let targetId = snap.createdNoteId;
        if (!targetId && snap.createdNoteKey) {
          const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, snap.createdNoteKey);
          if (note && !note.deleted) targetId = note.id;
        }
        if (targetId) {
          const itemsApi = Zotero.Items as unknown as {
            eraseTx?: (ids: number[]) => Promise<void>;
          };
          if (typeof itemsApi.eraseTx === "function") {
            await itemsApi.eraseTx([targetId]);
          } else {
            const note = Zotero.Items.get(targetId);
            if (note && !note.deleted) {
              note.deleted = true;
              await note.saveTx();
            }
          }
        }
      } else if (snap.kind === "edit_note") {
        const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, snap.noteKey);
        if (note && !note.deleted && note.isNote?.()) {
          await runAtomicZoteroTransaction(async () => {
            note.setNote(snap.previousHtml);
            await saveItemInsideTx(note);
          });
        }
      } else if (snap.kind === "import_paper") {
        const idsToErase = new Set<number>(snap.createdItemIds ?? []);
        if (idsToErase.size === 0) {
          for (const k of snap.createdItemKeys ?? []) {
            const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, k);
            if (it && !it.deleted) idsToErase.add(it.id);
          }
        }
        const eraseList = Array.from(idsToErase);
        if (eraseList.length > 0) {
          const itemsApi = Zotero.Items as unknown as { eraseTx?: (ids: number[]) => Promise<void> };
          if (typeof itemsApi.eraseTx === "function") {
            await itemsApi.eraseTx(eraseList);
          } else {
            for (const id of eraseList) {
              const it = Zotero.Items.get(id);
              if (it && !it.deleted) {
                it.deleted = true;
                await it.saveTx();
              }
            }
          }
        }
        // Also remove any brand-new collections created solely by this import batch
        const colIds = new Set<number>(snap.createdCollectionIds ?? []);
        if (colIds.size === 0) {
          for (const k of snap.createdCollectionKeys ?? []) {
            const col = Zotero.Collections.getByLibraryAndKey(libraryID, k);
            if (col && typeof col === "object" && !col.deleted) {
              colIds.add(col.id);
            }
          }
        }
        for (const cid of colIds) {
          try {
            const col = Zotero.Collections.get(cid);
            if (col && typeof col === "object" && !col.deleted) {
              await col.eraseTx?.();
            }
          } catch {
            // Non-fatal collection cleanup error
          }
        }
      }

      return this.storeUpdated({
        ...existing,
        status: "undone",
        undoSnapshot: undefined,
        error: undefined,
        updatedAt: Date.now(),
      });
    } catch (err) {
      logger.error(err, `Failed undoing Prism proposal ${proposalId}`);
      return this.storeUpdated({
        ...existing,
        error: formatZoteroError(err),
        updatedAt: Date.now(),
      });
    }
  }

  private failPending(proposal: ApprovalProposal, message: string): ApprovalProposal {
    return this.storeUpdated({
      ...proposal,
      status: "pending",
      error: message,
      updatedAt: Date.now(),
    });
  }

  private storeUpdated(proposal: ApprovalProposal): ApprovalProposal {
    this.proposals.set(proposal.id, proposal);
    return proposal;
  }

  public destroy(): void {
    this.proposals.clear();
  }
}

export const libraryMutationManager = new LibraryMutationManager();
