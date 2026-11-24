/**
 * Zotero host manager for Epic 5:
 * - FR-5.1 Native AI PDF Annotation Writer (Preview -> Approve -> Commit -> Undo Batch)
 * - FR-5.2 Library-Wide Multi-Facet Annotation Search (Zotero 8+ native conditions + Zotero 7 fallback)
 */

import {
  buildZoteroSortIndex,
  computePdfRectsFromTextItems,
  filterAndRankAnnotations,
  normalizeAnnotationColor,
  type PdfTextItemLike,
} from "../core/annotations";
import type {
  AnnotationKind,
  AnnotationSearchQuery,
  AnnotationSearchResult,
  ApprovalProposal,
  ProposedPdfAnnotationItem,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { logger } from "./logger";
import { formatAuthorYear } from "./pdfTextIndex";
import {
  getReaderPdfDocument,
  type PdfJsDocumentProxyLike,
  type ZoteroReaderCompat,
} from "./readerAccess";
import { formatZoteroError, runTransactionWithTagRetry } from "./zoteroDbHelpers";

export interface ProposeAnnotationSpec {
  pageNumber: number;
  quoteText: string;
  color?: string;
  type?: "highlight" | "underline";
  comment?: string;
  tags?: string[];
}

function sleep(win: Window, ms: number): Promise<void> {
  return new Promise((resolve) => {
    win.setTimeout(resolve, ms);
  });
}

function findReaderByAttachmentId(attachmentId: number): ZoteroReaderCompat | null {
  try {
    const readerApi = Zotero.Reader as unknown as { _readers?: ZoteroReaderCompat[] };
    for (const r of readerApi?._readers ?? []) {
      if (r?.itemID === attachmentId) return r;
    }
  } catch {
    // Non-fatal
  }
  return null;
}

async function resolvePdfAttachment(
  itemKey: string,
  libraryIDOverride?: number,
): Promise<{ paper: Zotero.Item; attachment: Zotero.Item } | null> {
  const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
  const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
  if (!item || item.deleted) return null;

  if (item.isAttachment?.()) {
    const parent = item.parentItem && item.parentItem.isRegularItem?.() ? item.parentItem : item;
    return { paper: parent, attachment: item };
  }

  const attIds = item.getAttachments?.() ?? [];
  for (const id of attIds) {
    const att = Zotero.Items.get(id);
    if (att && !att.deleted && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
      return { paper: item, attachment: att };
    }
  }
  return null;
}

async function ensurePdfDocumentLoaded(
  win: Window,
  attachment: Zotero.Item,
): Promise<PdfJsDocumentProxyLike | null> {
  let reader = findReaderByAttachmentId(attachment.id);
  let pdfDoc = getReaderPdfDocument(reader);
  if (!pdfDoc) {
    try {
      if (!reader) {
        await Zotero.Reader.open(attachment.id);
      }
    } catch {
      return null;
    }
    for (let attempt = 0; attempt < 25; attempt += 1) {
      reader = findReaderByAttachmentId(attachment.id);
      if (reader?._initPromise) {
        await Promise.race([reader._initPromise.catch(() => {}), sleep(win, 180)]);
      }
      pdfDoc = getReaderPdfDocument(reader);
      if (pdfDoc) {
        break;
      }
      await sleep(win, 120);
    }
  }
  return pdfDoc;
}

function normalizeAnnotationKind(raw: string | undefined): AnnotationKind {
  switch ((raw ?? "").toLowerCase()) {
    case "underline":
      return "underline";
    case "image":
      return "image";
    case "note":
      return "note";
    case "ink":
      return "ink";
    default:
      return "highlight";
  }
}

function parseAnnotationPageIndex(ann: Zotero.Item): { pageIndex: number; pageNumber: number } {
  try {
    const rawPos = String(
      (ann as unknown as { annotationPosition?: string }).annotationPosition ?? "",
    );
    if (rawPos) {
      const parsed = JSON.parse(rawPos) as { pageIndex?: number };
      if (typeof parsed.pageIndex === "number" && parsed.pageIndex >= 0) {
        return { pageIndex: parsed.pageIndex, pageNumber: parsed.pageIndex + 1 };
      }
    }
  } catch {
    // Fallback to annotationPageLabel
  }
  const labelNum = Number.parseInt(String(ann.annotationPageLabel ?? ""), 10);
  if (Number.isFinite(labelNum) && labelNum > 0) {
    return { pageIndex: labelNum - 1, pageNumber: labelNum };
  }
  return { pageIndex: 0, pageNumber: 1 };
}

function summarizePaperAuthors(paper: Zotero.Item): string {
  try {
    const creators = paper.getCreators?.() ?? [];
    return creators
      .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
      .filter(Boolean)
      .join(", ");
  } catch {
    return "";
  }
}

function getPaperCollectionKeys(paper: Zotero.Item): string[] {
  try {
    const colIds = paper.getCollections?.() ?? [];
    const keys: string[] = [];
    for (const id of colIds) {
      const col = Zotero.Collections.get(id);
      if (col && !col.deleted) {
        keys.push(col.key);
      }
    }
    return keys;
  } catch {
    return [];
  }
}

class AnnotationManager {
  private readonly proposals = new Map<string, ApprovalProposal>();

  public getProposal(proposalId: string): ApprovalProposal | undefined {
    return this.proposals.get(proposalId);
  }

  /**
   * Phase 1 (`propose()`): Resolves PDF.js text-layer spans and computes exact Zotero native
   * `annotationPosition` JSON rects without writing anything to the Zotero database (`FR-5.1`).
   */
  public async proposePdfAnnotations(
    win: Window,
    input: {
      itemKey: string;
      libraryID?: number;
      summary?: string;
      annotations: ProposeAnnotationSpec[];
    },
  ): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") {
      return { error: "Zotero host is unavailable." };
    }
    if (!input.annotations || input.annotations.length === 0) {
      return { error: "No annotations were specified to propose." };
    }

    const resolved = await resolvePdfAttachment(input.itemKey, input.libraryID);
    if (!resolved) {
      return {
        error: "Could not find a PDF attachment for this paper to annotate.",
      };
    }

    const { paper, attachment } = resolved;
    const paperTitle = String(paper.getField?.("title") ?? "Untitled paper").trim();
    const pdfDoc = await ensurePdfDocumentLoaded(win, attachment);
    const numPages = Math.max(1, Number(pdfDoc?.numPages ?? 1));

    // Cache fetched page text contents within this batch proposal
    const pageCache = new Map<number, { items: PdfTextItemLike[]; height: number }>();
    const loadPage = async (pageNum: number) => {
      if (pageNum < 1 || pageNum > numPages || !pdfDoc?.getPage) return null;
      const existing = pageCache.get(pageNum);
      if (existing) return existing;
      try {
        const page = await pdfDoc.getPage(pageNum);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const entry = {
          items: (tc.items ?? []) as PdfTextItemLike[],
          height: vp.height || 792,
        };
        pageCache.set(pageNum, entry);
        return entry;
      } catch {
        return null;
      }
    };

    const proposedItems: ProposedPdfAnnotationItem[] = [];

    for (const spec of input.annotations.slice(0, 30)) {
      const quoteText = String(spec.quoteText ?? "").trim();
      if (!quoteText) continue;

      const requestedPage = Math.max(1, Math.min(numPages, Math.round(Number(spec.pageNumber) || 1)));
      const { hex, name: colorName } = normalizeAnnotationColor(spec.color);
      const annotationType: "highlight" | "underline" =
        spec.type === "underline" ? "underline" : "highlight";
      const cleanTags = Array.isArray(spec.tags)
        ? spec.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
        : undefined;

      // Try requested page first, then neighboring ±1 pages, then expand across the document (handles printed vs PDF page offset!)
      const candidatePages: number[] = [requestedPage];
      if (requestedPage > 1) candidatePages.push(requestedPage - 1);
      if (requestedPage < numPages) candidatePages.push(requestedPage + 1);
      const maxScanPages = Math.min(numPages, 40);
      for (let p = 1; p <= maxScanPages; p += 1) {
        if (!candidatePages.includes(p)) {
          candidatePages.push(p);
        }
      }

      let matchedPageNum = requestedPage;
      let matchedRects: Array<[number, number, number, number]> | null = null;
      let sortIndex = buildZoteroSortIndex(requestedPage - 1, 0, 100);
      let confidence = 0;

      for (const pNum of candidatePages) {
        const pageData = await loadPage(pNum);
        if (!pageData) continue;
        const computed = computePdfRectsFromTextItems(
          quoteText,
          pageData.items,
          pNum - 1,
          pageData.height,
        );
        if (computed && computed.rects.length > 0) {
          matchedPageNum = pNum;
          matchedRects = computed.rects;
          sortIndex = computed.sortIndex;
          confidence = computed.confidence;
          break;
        }
      }

      if (!matchedRects) {
        // Fallback page-top anchor when PDF lacks a matching text layer (clearly marked low confidence)
        matchedRects = [[72, 700, 520, 718]];
        sortIndex = buildZoteroSortIndex(matchedPageNum - 1, 0, 74);
        confidence = 0.2;
      }

      proposedItems.push({
        id: `ann-${createUuid().slice(0, 10)}`,
        itemKey: paper.key,
        attachmentKey: attachment.key,
        libraryID: attachment.libraryID,
        paperTitle,
        annotationType,
        color: hex,
        colorName,
        pageNumber: matchedPageNum,
        pageIndex: Math.max(0, matchedPageNum - 1),
        text: quoteText,
        comment: spec.comment?.trim() || undefined,
        tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
        rects: matchedRects,
        sortIndex,
        matchConfidence: confidence,
        selected: true,
      });
    }

    if (proposedItems.length === 0) {
      return { error: "No valid annotation quotes could be prepared." };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "create_annotations",
      title: `Create ${proposedItems.length} PDF ${proposedItems.length === 1 ? "Annotation" : "Annotations"}`,
      summary:
        input.summary?.trim() ||
        `Add ${proposedItems.length} native Zotero highlight${proposedItems.length === 1 ? "" : "s"} to "${paperTitle}"`,
      status: "pending",
      items: proposedItems,
      createdAt: now,
      updatedAt: now,
    };

    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 2 (`commit()`): Executes ONLY after explicit user approval on the Approval Card.
   * Writes real native Zotero `annotation` items atomically inside `Zotero.DB.executeTransaction`
   * and captures created item IDs for one-click Undo Batch (`FR-5.1` & `FR-7.1`).
   */
  public async commitAnnotationProposal(
    proposalId: string,
    selectedItemIds?: string[],
    fallbackProposal?: ApprovalProposal,
  ): Promise<ApprovalProposal | null> {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) {
      return null;
    }

    const selectedSet = selectedItemIds ? new Set(selectedItemIds) : null;
    const toCreate = existing.items.filter((it) =>
      selectedSet ? selectedSet.has(it.id) : it.selected !== false,
    );

    if (toCreate.length === 0) {
      const updated: ApprovalProposal = {
        ...existing,
        status: "pending",
        error: "Select at least one annotation before approving.",
        updatedAt: Date.now(),
      };
      this.proposals.set(updated.id, updated);
      return updated;
    }

    const defaultLibraryID = Zotero.Libraries.userLibraryID;
    const createdIds: number[] = [];
    const createdKeys: string[] = [];

    try {
      // Pre-resolve attachment items outside transaction
      const attByKey = new Map<string, Zotero.Item>();
      for (const item of toCreate) {
        const itemLibId = item.libraryID ?? defaultLibraryID;
        const mapKey = `${itemLibId}:${item.attachmentKey}`;
        if (!attByKey.has(mapKey)) {
          const att = await Zotero.Items.getByLibraryAndKeyAsync(itemLibId, item.attachmentKey);
          if (!att || att.deleted) {
            throw new Error(`PDF attachment "${item.attachmentKey}" not found in Zotero library.`);
          }
          attByKey.set(mapKey, att);
        }
      }

      const allTags = toCreate.flatMap((it) => it.tags ?? []);
      const dbApi = Zotero.DB as unknown as {
        executeTransaction?: (fn: () => Promise<void>) => Promise<void>;
      };

      const writeBatch = async () => {
        createdIds.length = 0;
        createdKeys.length = 0;
        for (const item of toCreate) {
          const itemLibId = item.libraryID ?? defaultLibraryID;
          const att = attByKey.get(`${itemLibId}:${item.attachmentKey}`);
          if (!att) continue;

          const ann = new Zotero.Item("annotation") as Zotero.Item & {
            parentID?: number;
            annotationType?: string;
            annotationColor?: string;
            annotationText?: string;
            annotationComment?: string;
            annotationPageLabel?: string;
            annotationSortIndex?: string;
            annotationPosition?: string;
            save?: (opts?: { skipSelect?: boolean }) => Promise<number>;
          };

          ann.libraryID = att.libraryID || itemLibId;
          ann.parentID = att.id;
          ann.annotationType = item.annotationType;
          ann.annotationColor = item.color;
          ann.annotationText = item.text;
          ann.annotationComment = item.comment ?? "";
          ann.annotationPageLabel = String(item.pageNumber);
          ann.annotationSortIndex = item.sortIndex;
          ann.annotationPosition = JSON.stringify({
            pageIndex: item.pageIndex,
            rects: item.rects,
          });

          for (const tag of item.tags ?? []) {
            ann.addTag?.(tag);
          }

          if (typeof dbApi?.executeTransaction === "function" && typeof ann.save === "function") {
            await ann.save({ skipSelect: true });
          } else {
            await ann.saveTx();
          }

          createdIds.push(ann.id);
          createdKeys.push(ann.key);
        }
      };

      await runTransactionWithTagRetry(allTags, writeBatch);

      const updated: ApprovalProposal = {
        ...existing,
        status: "committed",
        items: existing.items.map((it) => ({
          ...it,
          selected: selectedSet ? selectedSet.has(it.id) : it.selected !== false,
        })),
        createdAnnotationIds: createdIds,
        createdAnnotationKeys: createdKeys,
        error: undefined,
        updatedAt: Date.now(),
      };
      this.proposals.set(updated.id, updated);
      logger.debug(`Committed Prism annotation batch ${updated.id} (${createdIds.length} items)`);
      return updated;
    } catch (err) {
      logger.error(err, `Failed committing annotation proposal ${proposalId}`);
      const failed: ApprovalProposal = {
        ...existing,
        status: "pending",
        error: formatZoteroError(err),
        updatedAt: Date.now(),
      };
      this.proposals.set(failed.id, failed);
      return failed;
    }
  }

  public rejectAnnotationProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
  ): ApprovalProposal | null {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) return null;
    const updated: ApprovalProposal = {
      ...existing,
      status: "rejected",
      error: undefined,
      updatedAt: Date.now(),
    };
    this.proposals.set(updated.id, updated);
    return updated;
  }

  /**
   * One-click atomic Undo Batch: permanently removes the exact annotations written by `commit()`.
   */
  public async undoAnnotationProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
  ): Promise<ApprovalProposal | null> {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) return null;

    const libraryID = existing.items[0]?.libraryID ?? Zotero.Libraries.userLibraryID;
    const idsToErase = new Set<number>(existing.createdAnnotationIds ?? []);

    if (idsToErase.size === 0 && existing.createdAnnotationKeys?.length) {
      for (const key of existing.createdAnnotationKeys) {
        try {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
          if (item && !item.deleted) idsToErase.add(item.id);
        } catch {
          // Ignore already deleted items
        }
      }
    }

    try {
      const eraseList = Array.from(idsToErase);
      if (eraseList.length > 0) {
        const itemsApi = Zotero.Items as unknown as {
          eraseTx?: (ids: number[]) => Promise<void>;
        };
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

      const updated: ApprovalProposal = {
        ...existing,
        status: "undone",
        createdAnnotationIds: [],
        createdAnnotationKeys: [],
        error: undefined,
        updatedAt: Date.now(),
      };
      this.proposals.set(updated.id, updated);
      logger.debug(`Undid Prism annotation batch ${updated.id} (${eraseList.length} erased)`);
      return updated;
    } catch (err) {
      logger.error(err, `Failed undoing annotation proposal ${proposalId}`);
      const errored: ApprovalProposal = {
        ...existing,
        error: formatZoteroError(err),
        updatedAt: Date.now(),
      };
      this.proposals.set(errored.id, errored);
      return errored;
    }
  }

  /**
   * Library-wide multi-facet annotation search (`FR-5.2`).
   * Leverages Zotero 8+ native `Zotero.Search` annotation conditions where supported,
   * with seamless Zotero 7 fallback and full multi-dimension filtering.
   */
  public async searchLibraryAnnotations(
    query: AnnotationSearchQuery,
    libraryIDOverride?: number,
  ): Promise<{
    results: AnnotationSearchResult[];
    collections: Array<{ key: string; name: string }>;
    tags: string[];
  }> {
    if (typeof Zotero === "undefined") {
      return { results: [], collections: [], tags: [] };
    }

    const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
    const annotationItems: Zotero.Item[] = [];

    // Path A: Try Zotero 8+ native `Zotero.Search` with `itemType = "annotation"`
    let usedNativeSearch = false;
    try {
      const search = new Zotero.Search({ libraryID });
      search.addCondition("itemType", "is", "annotation");
      search.addCondition("deleted", "false");
      if (query.tag?.trim()) {
        search.addCondition("tag", "contains", query.tag.trim().replace(/^#/, ""));
      }
      const ids = await search.search();
      if (ids.length > 0 || Boolean(query.tag?.trim())) {
        const itemsApi = Zotero.Items as unknown as {
          getAsync?: (itemIds: number[]) => Promise<Zotero.Item[]>;
        };
        const hydrated =
          typeof itemsApi.getAsync === "function" && ids.length > 0
            ? await itemsApi.getAsync(ids)
            : ids
                .map((id) => Zotero.Items.get(id))
                .filter((it): it is Zotero.Item => Boolean(it));
        for (const it of hydrated) {
          if (it && !it.deleted && it.isAnnotation?.()) {
            annotationItems.push(it);
          }
        }
        usedNativeSearch = ids.length > 0;
      }
    } catch (err) {
      logger.debug(`Native annotation search fallback triggered: ${formatZoteroError(err)}`);
    }

    // Path B: Universal fallback across Zotero 7–10 via `Zotero.Items.getAll`
    if (!usedNativeSearch) {
      try {
        const itemsApi = Zotero.Items as unknown as {
          getAll?: (
            libId: number,
            onlyTopLevel?: boolean,
            includeDeleted?: boolean,
            excludeAnnotations?: boolean,
          ) => Promise<Zotero.Item[]>;
        };
        const all =
          typeof itemsApi.getAll === "function"
            ? await itemsApi.getAll(libraryID, false, false, false)
            : [];
        for (const it of all) {
          if (it && !it.deleted && it.isAnnotation?.()) {
            annotationItems.push(it);
          }
        }
      } catch (err) {
        logger.error(err, "Fallback annotation library scan failed");
      }
    }

    // Hydrate annotation records with parent PDF + grandparent paper metadata
    const records: AnnotationSearchResult[] = [];
    const seenTags = new Set<string>();

    for (const ann of annotationItems) {
      try {
        const attachment = ann.parentItem;
        if (!attachment || attachment.deleted) continue;
        const paper =
          attachment.parentItem && attachment.parentItem.isRegularItem?.()
            ? attachment.parentItem
            : attachment;
        if (!paper || paper.deleted) continue;

        const { pageIndex, pageNumber } = parseAnnotationPageIndex(ann);
        const rawColor = String(ann.annotationColor ?? "#ffd400");
        const { hex, name: colorName } = normalizeAnnotationColor(rawColor);
        const tags = (ann.getTags?.() ?? [])
          .map((t) => t.tag)
          .filter((t) => Boolean(t) && !t.startsWith("_ai_"));
        for (const t of tags) seenTags.add(t);

        const rawDate = String(
          (ann as unknown as { dateModified?: string; dateAdded?: string }).dateModified ??
            (ann as unknown as { dateAdded?: string }).dateAdded ??
            "",
        );
        const authorYear = formatAuthorYear(paper);
        const yearMatch = authorYear?.match(/\b(19|20)\d{2}\b/)?.[0];

        records.push({
          annotationKey: ann.key,
          itemKey: paper.key,
          attachmentKey: attachment.key,
          paperTitle: String(paper.getField?.("title") ?? attachment.attachmentFilename ?? "Untitled"),
          authorsSummary: summarizePaperAuthors(paper) || (authorYear ?? ""),
          year: yearMatch,
          collectionKeys: getPaperCollectionKeys(paper),
          annotationType: normalizeAnnotationKind(ann.annotationType),
          color: hex,
          colorName,
          pageNumber,
          pageIndex,
          text: String(ann.annotationText ?? "").trim(),
          comment: String(ann.annotationComment ?? "").trim(),
          tags,
          dateModified: rawDate,
        });
      } catch {
        // Skip malformed annotation
      }
    }

    const collections: Array<{ key: string; name: string }> = [];
    try {
      const cols = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
      for (const col of cols) {
        if (col && !col.deleted) {
          collections.push({ key: col.key, name: col.name });
        }
      }
    } catch {
      // Non-fatal
    }

    return {
      results: filterAndRankAnnotations(records, query),
      collections,
      tags: Array.from(seenTags).sort((a, b) => a.localeCompare(b)),
    };
  }

  public destroy(): void {
    this.proposals.clear();
  }
}

export const annotationManager = new AnnotationManager();
