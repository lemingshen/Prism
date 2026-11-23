import type { EvidenceSource } from "../core/citations";
import type {
  AnnotationKind,
  ApprovalProposal,
  ToolCall,
  ToolDefinition,
  ToolResult,
} from "../core/types";
import { annotationManager, type ProposeAnnotationSpec } from "./annotationManager";
import { PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import {
  extractPaperBundle,
  formatAuthorYear,
  selectRelevantPagesFromBundle,
} from "./pdfTextIndex";

/**
 * Built-in read-only Zotero tools enabled for all LLMs via FR-1.7 & Epic 4 (FR-4.1 / FR-4.4).
 * Additional Zotero tools, external MCP servers, and custom skills plug into this same registry.
 */
export const BUILTIN_ZOTERO_TOOLS: ToolDefinition[] = [
  {
    name: "get_active_paper_metadata",
    description:
      "Retrieve bibliographic metadata (title, creators, year, venue, DOI, abstract, tags, current reader page) for the paper currently open or selected in Zotero.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "read_paper_pages",
    description:
      "Read page-numbered text passages from the active paper (or any paper by Zotero itemKey) so you can answer with exact page numbers and verbatim quotes for traceable citations.",
    parameters: {
      type: "object",
      properties: {
        itemKey: {
          type: "string",
          description: "Optional Zotero itemKey of the paper to read. Defaults to the currently active paper.",
        },
        startPage: {
          type: "integer",
          description: "Optional 1-based start page number.",
        },
        endPage: {
          type: "integer",
          description: "Optional 1-based end page number (max 6 pages per call).",
        },
        query: {
          type: "string",
          description: "Optional search terms to retrieve the most relevant pages from this paper.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_library_papers",
    description:
      "Search the user's Zotero library (or a specific collection/tag) for papers matching a topic or claim to support cross-paper comparison and synthesis with per-paper citations.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Topic, method, or keywords to match across paper titles, abstracts, and authors.",
        },
        collectionKey: {
          type: "string",
          description: "Optional Zotero collectionKey to restrict search.",
        },
        tag: {
          type: "string",
          description: "Optional tag name to restrict search.",
        },
        limit: {
          type: "integer",
          description: "Maximum number of papers to return (default 6, max 12).",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "get_paper_notes",
    description:
      "Retrieve existing Zotero child notes attached to the currently active paper item (or specified itemKey).",
    parameters: {
      type: "object",
      properties: {
        itemKey: {
          type: "string",
          description: "Optional Zotero itemKey. Defaults to the currently active paper.",
        },
        maxNotes: {
          type: "integer",
          description: "Maximum number of notes to return (default 10).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_paper_annotations",
    description:
      "Retrieve existing PDF highlights, comments, and annotations on the currently active paper's PDF attachment.",
    parameters: {
      type: "object",
      properties: {
        maxAnnotations: {
          type: "integer",
          description: "Maximum number of annotations to return (default 30).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "propose_pdf_annotations",
    description:
      "Propose native Zotero PDF highlights or underlines on a paper (Preview-First: renders an Approval Card in chat and writes NOTHING until the user explicitly clicks Approve). Always read the target pages first so `quoteText` matches the exact verbatim text in the PDF.",
    parameters: {
      type: "object",
      properties: {
        itemKey: {
          type: "string",
          description: "Optional Zotero itemKey of the paper to annotate. Defaults to the currently active paper.",
        },
        summary: {
          type: "string",
          description: "Brief description of this annotation batch (e.g. 'Highlight findings in yellow, methods in blue, limitations in red').",
        },
        annotations: {
          type: "array",
          description: "List of PDF highlights/underlines to propose for user approval.",
          items: {
            type: "object",
            properties: {
              pageNumber: {
                type: "integer",
                description: "1-based PDF page number where the verbatim quote appears.",
              },
              quoteText: {
                type: "string",
                description: "Exact verbatim sentence or phrase from the PDF page to highlight.",
              },
              color: {
                type: "string",
                description: "Zotero color name or hex: yellow, red, green, blue, purple, magenta, orange, gray.",
              },
              type: {
                type: "string",
                enum: ["highlight", "underline"],
                description: "Annotation style (default highlight).",
              },
              comment: {
                type: "string",
                description: "Optional analytical comment attached to this highlight.",
              },
              tags: {
                type: "array",
                items: { type: "string" },
                description: "Optional tags for this annotation (e.g. ['finding', 'methodology', 'limitation']).",
              },
            },
            required: ["pageNumber", "quoteText", "color"],
            additionalProperties: false,
          },
        },
      },
      required: ["annotations"],
      additionalProperties: false,
    },
  },
  {
    name: "search_annotations",
    description:
      "Search PDF highlights, underlines, image crops, and note annotations across the entire Zotero library by highlighted text, comment body, tag, highlight color, annotation type, parent paper author, collection, or date range.",
    parameters: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Keywords to search in highlighted text, comments, paper titles, or tags.",
        },
        comment: {
          type: "string",
          description: "Specific text to match in the annotation comment body.",
        },
        tag: {
          type: "string",
          description: "Filter by annotation tag name.",
        },
        color: {
          type: "string",
          description: "Filter by highlight color name (yellow, red, green, blue, purple, magenta, orange, gray) or hex.",
        },
        annotationType: {
          type: "string",
          enum: ["all", "highlight", "underline", "image", "note", "ink"],
          description: "Filter by annotation type.",
        },
        author: {
          type: "string",
          description: "Filter by parent paper author surname or name.",
        },
        collectionKey: {
          type: "string",
          description: "Filter by parent Zotero collection key.",
        },
        dateFrom: {
          type: "string",
          description: "Filter annotations modified on or after this ISO date (YYYY-MM-DD).",
        },
        dateTo: {
          type: "string",
          description: "Filter annotations modified on or before this ISO date (YYYY-MM-DD).",
        },
        limit: {
          type: "integer",
          description: "Maximum number of annotations to return (default 25, max 80).",
        },
      },
      additionalProperties: false,
    },
  },
];

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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

export interface BuiltinToolRuntimeOptions {
  onEvidenceDiscovered?: (sources: Omit<EvidenceSource, "sourceId">[]) => void;
  onProposalCreated?: (proposal: ApprovalProposal) => void;
}

export async function executeBuiltinZoteroTool(
  win: Window,
  call: ToolCall,
  options?: BuiltinToolRuntimeOptions,
): Promise<ToolResult> {
  const context = detectReadingContext(win);
  const libraryId = Zotero.Libraries.userLibraryID;

  if (call.name === "get_active_paper_metadata") {
    if (!context.itemKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "No active paper selected or open in Zotero." }),
      };
    }
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, context.itemKey);
    if (!item) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "Paper item not found in library." }),
      };
    }
    const payload = {
      itemKey: item.key,
      itemType: item.itemType,
      title: String(item.getField?.("title") ?? ""),
      authorYear: formatAuthorYear(item),
      creators: (item.getCreators?.() ?? []).map((c) =>
        [c.firstName, c.lastName].filter(Boolean).join(" ").trim(),
      ),
      date: String(item.getField?.("date") ?? ""),
      publicationTitle: String(item.getField?.("publicationTitle") ?? ""),
      DOI: String(item.getField?.("DOI") ?? ""),
      url: String(item.getField?.("url") ?? ""),
      abstract: String(item.getField?.("abstractNote") ?? ""),
      tags: (item.getTags?.() ?? []).map((t) => t.tag),
      currentPage: context.currentPage,
      totalPages: context.totalPages,
    };
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify(payload),
    };
  }

  if (call.name === "read_paper_pages") {
    const targetKey =
      typeof call.parsedArguments.itemKey === "string" && call.parsedArguments.itemKey.trim()
        ? call.parsedArguments.itemKey.trim()
        : context.itemKey;
    if (!targetKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "No active paper or itemKey provided." }),
      };
    }

    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, targetKey);
    if (!item || item.deleted) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: `Paper item "${targetKey}" not found.` }),
      };
    }

    const startPage =
      typeof call.parsedArguments.startPage === "number" && call.parsedArguments.startPage > 0
        ? Math.floor(call.parsedArguments.startPage)
        : undefined;
    const endPage =
      typeof call.parsedArguments.endPage === "number" && call.parsedArguments.endPage > 0
        ? Math.floor(call.parsedArguments.endPage)
        : undefined;
    const query =
      typeof call.parsedArguments.query === "string" ? call.parsedArguments.query.trim() : "";

    const bundle = await extractPaperBundle(win, item, startPage ?? context.currentPage);
    let selectedPages: typeof bundle.pages;

    if (startPage !== undefined) {
      const upper = Math.min(startPage + 5, endPage ?? startPage + 2);
      selectedPages = bundle.pages.filter((p) => p.pageNumber >= startPage && p.pageNumber <= upper);
    } else if (query) {
      selectedPages = selectRelevantPagesFromBundle(bundle, query, { maxPages: 4 });
    } else {
      selectedPages = bundle.pages.slice(0, 4);
    }

    options?.onEvidenceDiscovered?.(
      selectedPages.map((p) => ({
        itemKey: bundle.itemKey,
        attachmentKey: bundle.attachmentKey,
        paperTitle: bundle.paperTitle,
        authorYear: bundle.authorYear,
        pageNumber: p.pageNumber,
        pageIndex: p.pageIndex,
        excerpt: p.text.slice(0, 1600),
      })),
    );

    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        itemKey: bundle.itemKey,
        attachmentKey: bundle.attachmentKey,
        paperTitle: bundle.paperTitle,
        authorYear: bundle.authorYear,
        totalExtractedPages: bundle.pages.length,
        pages: selectedPages.map((p) => ({
          pageNumber: p.pageNumber,
          text: p.text.slice(0, 2200),
        })),
      }),
    };
  }

  if (call.name === "search_library_papers") {
    const query = String(call.parsedArguments.query ?? "").trim();
    const collectionKey =
      typeof call.parsedArguments.collectionKey === "string"
        ? call.parsedArguments.collectionKey.trim()
        : "";
    const tag =
      typeof call.parsedArguments.tag === "string" ? call.parsedArguments.tag.trim() : "";
    const limit = Math.min(12, Math.max(1, Number(call.parsedArguments.limit) || 6));

    let pool: Zotero.Item[];
    if (collectionKey) {
      const rawCol = Zotero.Collections.getByLibraryAndKey(libraryId, collectionKey);
      pool = rawCol && typeof rawCol === "object" ? (rawCol.getChildItems?.(false) ?? []) : [];
    } else if (tag) {
      const search = new Zotero.Search({ libraryID: libraryId });
      search.addCondition("tag", "is", tag);
      search.addCondition("deleted", "false");
      const ids = await search.search();
      pool = ids
        .map((id) => Zotero.Items.get(id))
        .filter((it): it is Zotero.Item => Boolean(it));
    } else {
      const itemsApi = Zotero.Items as unknown as {
        getAll?: (
          libId: number,
          onlyTopLevel?: boolean,
          includeDeleted?: boolean,
          excludeAnnotations?: boolean,
        ) => Promise<Zotero.Item[]>;
      };
      pool =
        typeof itemsApi?.getAll === "function"
          ? await itemsApi.getAll(libraryId, true, false, true)
          : [];
    }

    const terms = query
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const ranked = pool
      .filter((it) => it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it))
      .map((it) => {
        const title = String(it.getField?.("title") ?? "");
        const abs = String(it.getField?.("abstractNote") ?? "");
        const ay = formatAuthorYear(it) ?? "";
        const tags = (it.getTags?.() ?? []).map((t) => t.tag).join(" ");
        const hay = `${title} ${ay} ${tags} ${abs}`.toLowerCase();
        let score = 0;
        for (const t of terms) {
          if (title.toLowerCase().includes(t)) score += 3;
          else if (hay.includes(t)) score += 1;
        }
        return { item: it, score };
      })
      .filter((entry) => terms.length === 0 || entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    const discoveredEvidence: Omit<EvidenceSource, "sourceId">[] = [];
    const results = [];
    for (const entry of ranked) {
      const bundle = await extractPaperBundle(win, entry.item);
      const bestPages = selectRelevantPagesFromBundle(bundle, query, { maxPages: 1 });
      const topPage = bestPages[0];
      if (topPage) {
        discoveredEvidence.push({
          itemKey: bundle.itemKey,
          attachmentKey: bundle.attachmentKey,
          paperTitle: bundle.paperTitle,
          authorYear: bundle.authorYear,
          pageNumber: topPage.pageNumber,
          pageIndex: topPage.pageIndex,
          excerpt: topPage.text.slice(0, 1200),
        });
      }
      results.push({
        itemKey: bundle.itemKey,
        attachmentKey: bundle.attachmentKey,
        title: bundle.paperTitle,
        authorYear: bundle.authorYear,
        matchedPage: topPage?.pageNumber ?? 1,
        excerpt: topPage?.text.slice(0, 700) ?? "",
      });
    }

    if (discoveredEvidence.length > 0) {
      options?.onEvidenceDiscovered?.(discoveredEvidence);
    }

    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({ count: results.length, papers: results }),
    };
  }

  if (call.name === "get_paper_notes") {
    const targetKey =
      typeof call.parsedArguments.itemKey === "string" && call.parsedArguments.itemKey.trim()
        ? call.parsedArguments.itemKey.trim()
        : context.itemKey;
    if (!targetKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ notes: [], message: "No active paper selected." }),
      };
    }
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, targetKey);
    if (!item || !item.isRegularItem?.()) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ notes: [] }),
      };
    }
    const maxNotes = Math.min(25, Math.max(1, Number(call.parsedArguments.maxNotes) || 10));
    const noteIds = (item.getNotes?.() ?? []).slice(0, maxNotes);
    const notes = noteIds
      .map((id) => Zotero.Items.get(id))
      .filter((n): n is Zotero.Item => Boolean(n && !isInternalItem(n)))
      .map((n) => ({
        key: n.key,
        text: stripHtml(String(n.getNote?.() ?? "")).slice(0, 4000),
      }));
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({ count: notes.length, notes }),
    };
  }

  if (call.name === "get_paper_annotations") {
    const attKey = context.attachmentKey;
    if (!attKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ annotations: [], message: "No PDF attachment found for active paper." }),
      };
    }
    const att = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, attKey);
    if (!att || !att.isAttachment?.()) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ annotations: [] }),
      };
    }
    const maxAnn = Math.min(80, Math.max(1, Number(call.parsedArguments.maxAnnotations) || 30));
    const rawAnns = (att.getAnnotations?.() ?? []).slice(0, maxAnn);
    const annotations = rawAnns.map((ann) => ({
      key: ann.key,
      type: ann.annotationType,
      color: ann.annotationColor,
      pageLabel: ann.annotationPageLabel,
      text: ann.annotationText,
      comment: ann.annotationComment,
    }));
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({ count: annotations.length, annotations }),
    };
  }

  if (call.name === "propose_pdf_annotations") {
    const targetKey =
      typeof call.parsedArguments.itemKey === "string" && call.parsedArguments.itemKey.trim()
        ? call.parsedArguments.itemKey.trim()
        : context.itemKey;
    if (!targetKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "No active paper or itemKey specified for annotation." }),
        isError: true,
      };
    }

    const rawList = Array.isArray(call.parsedArguments.annotations)
      ? (call.parsedArguments.annotations as ProposeAnnotationSpec[])
      : [];
    const summary =
      typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined;

    const proposed = await annotationManager.proposePdfAnnotations(win, {
      itemKey: targetKey,
      summary,
      annotations: rawList,
    });

    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create annotation proposal." }),
        isError: true,
      };
    }

    options?.onProposalCreated?.(proposed.proposal);
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        status: "pending_user_approval",
        proposalId: proposed.proposal.id,
        proposedCount: proposed.proposal.items.length,
        exactMatchedCount: proposed.proposal.items.filter((it) => it.matchConfidence >= 0.5).length,
        note: "An inline Approval Card has been shown to the user. Nothing has been written to Zotero yet—inform the user they can review, approve, or undo the batch directly in the card.",
      }),
    };
  }

  if (call.name === "search_annotations") {
    const rawType = typeof call.parsedArguments.annotationType === "string"
      ? call.parsedArguments.annotationType
      : "all";
    const { results } = await annotationManager.searchLibraryAnnotations({
      text: typeof call.parsedArguments.text === "string" ? call.parsedArguments.text : undefined,
      comment:
        typeof call.parsedArguments.comment === "string" ? call.parsedArguments.comment : undefined,
      tag: typeof call.parsedArguments.tag === "string" ? call.parsedArguments.tag : undefined,
      color: typeof call.parsedArguments.color === "string" ? call.parsedArguments.color : undefined,
      annotationType: rawType as "all" | AnnotationKind,
      author:
        typeof call.parsedArguments.author === "string" ? call.parsedArguments.author : undefined,
      collectionKey:
        typeof call.parsedArguments.collectionKey === "string"
          ? call.parsedArguments.collectionKey
          : undefined,
      dateFrom:
        typeof call.parsedArguments.dateFrom === "string"
          ? call.parsedArguments.dateFrom
          : undefined,
      dateTo:
        typeof call.parsedArguments.dateTo === "string" ? call.parsedArguments.dateTo : undefined,
      limit: Math.min(80, Math.max(1, Number(call.parsedArguments.limit) || 25)),
    });

    options?.onEvidenceDiscovered?.(
      results.slice(0, 12).map((r) => ({
        itemKey: r.itemKey,
        attachmentKey: r.attachmentKey,
        paperTitle: r.paperTitle,
        authorYear: r.authorsSummary
          ? `${r.authorsSummary.split(",")[0]?.split(" ").pop() ?? ""}${r.year ? ` ${r.year}` : ""}`.trim()
          : r.year,
        pageNumber: r.pageNumber,
        pageIndex: r.pageIndex,
        excerpt: [r.text, r.comment ? `Comment: ${r.comment}` : ""].filter(Boolean).join(" — "),
      })),
    );

    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        count: results.length,
        annotations: results.map((r) => ({
          annotationKey: r.annotationKey,
          itemKey: r.itemKey,
          paperTitle: r.paperTitle,
          authors: r.authorsSummary,
          type: r.annotationType,
          color: r.colorName,
          pageNumber: r.pageNumber,
          text: r.text.slice(0, 360),
          comment: r.comment.slice(0, 260),
          tags: r.tags,
          dateModified: r.dateModified,
        })),
      }),
    };
  }

  return {
    toolCallId: call.id,
    name: call.name,
    content: JSON.stringify({ error: `Unknown tool "${call.name}"` }),
    isError: true,
  };
}
