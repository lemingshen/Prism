import type { EvidenceSource } from "../core/citations";
import { isLocalEndpointUrl, isPrivacyGuardActive } from "../core/privacyGuard";
import type {
  AnnotationKind,
  ApprovalProposal,
  ReadingContextSnapshot,
  ToolCall,
  ToolDefinition,
  ToolResult,
} from "../core/types";
import { annotationManager, type ProposeAnnotationSpec } from "./annotationManager";
import { PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import {
  fetchWebUrlContent,
  runAcademicPaperSearch,
  runWebSearch,
} from "./externalDiscovery";
import { libraryMutationManager } from "./libraryMutationManager";
import { searchStructuredLibrary } from "./librarySearch";
import { mcpClientManager } from "./mcpClientManager";
import { renderPaperPageImages } from "./pdfCropCapture";
import {
  extractPaperBundle,
  formatAuthorYear,
  selectRelevantPagesFromBundle,
} from "./pdfTextIndex";
import {
  getPrivacyGuardConfig,
  isZoteroItemBlockedForCloudProvider,
  listLibraryCollectionsWithHierarchyStrict,
  type CollectionHierarchyLookupResult,
} from "./privacyGuardHost";
import { semanticIndexManager } from "./semanticIndexManager";
import { skillsManager } from "./skillsManager";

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
      "Read full page-numbered text (with paragraph breaks preserved) from the active paper or any paper by Zotero itemKey so you can inspect complete sections, count paragraphs, and quote verbatim passages with exact page numbers.",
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
          description: "Optional 1-based end page number (max 8 pages per call).",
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
    name: "view_paper_pages",
    description:
      "Render up to 4 PDF pages of the active paper (or any paper by Zotero itemKey) as high-clarity images so you can visually inspect figures, charts, diagrams, multi-column tables, visual layout, and complex equations directly.",
    parameters: {
      type: "object",
      properties: {
        itemKey: {
          type: "string",
          description: "Optional Zotero itemKey of the paper to view. Defaults to the currently active paper.",
        },
        pages: {
          type: "array",
          items: { type: "integer" },
          description: "1-based PDF page numbers to visually inspect (max 4 pages per call, e.g. [2, 7]).",
        },
      },
      required: ["pages"],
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
  {
    name: "search_library_metadata",
    description:
      "Structured metadata search over the user's Zotero library via Zotero.Search (filter by title, creators/authors, year range, venue/journal, DOI, tag, collection, or keywords). Combine with `semantic_search_library` and `read_paper_pages` in multi-step hybrid retrieval.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "General keywords to match across title, abstract, authors, venue, and tags.",
        },
        title: {
          type: "string",
          description: "Substring to match in the paper title.",
        },
        creator: {
          type: "string",
          description: "Author/creator surname or name.",
        },
        yearFrom: {
          type: "integer",
          description: "Minimum publication year (inclusive, e.g. 2022).",
        },
        yearTo: {
          type: "integer",
          description: "Maximum publication year (inclusive, e.g. 2026).",
        },
        venue: {
          type: "string",
          description: "Journal, conference, or proceedings venue name.",
        },
        doi: {
          type: "string",
          description: "Exact or partial DOI.",
        },
        tag: {
          type: "string",
          description: "Filter by Zotero item tag.",
        },
        collectionKey: {
          type: "string",
          description: "Optional Zotero collectionKey to restrict search.",
        },
        limit: {
          type: "integer",
          description: "Maximum number of matching papers (default 12, max 30).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_library_fulltext",
    description:
      "Search Zotero's built-in full-text PDF index (`Zotero.Fulltext` / `attachmentContent`) across the entire library or a collection for exact phrases, metrics, equations, or methods, returning page-numbered excerpts ready for citation.",
    parameters: {
      type: "object",
      properties: {
        fulltextQuery: {
          type: "string",
          description: "Exact phrase or terms to search inside indexed PDF full texts.",
        },
        creator: {
          type: "string",
          description: "Optional author surname filter.",
        },
        yearFrom: {
          type: "integer",
          description: "Optional minimum publication year.",
        },
        yearTo: {
          type: "integer",
          description: "Optional maximum publication year.",
        },
        tag: {
          type: "string",
          description: "Optional tag filter.",
        },
        collectionKey: {
          type: "string",
          description: "Optional Zotero collectionKey filter.",
        },
        limit: {
          type: "integer",
          description: "Maximum number of matching papers (default 10, max 20).",
        },
      },
      required: ["fulltextQuery"],
      additionalProperties: false,
    },
  },
  {
    name: "semantic_search_library",
    description:
      "Hybrid local semantic vector + lexical search over the user's Zotero library (Tier 1: titles, abstracts, notes, annotations; Tier 2: indexed full-text PDF chunks). Ideal for conceptual discovery, finding supporting/contradicting papers, and cross-paper synthesis.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Natural-language concept, research claim, or question to retrieve semantically similar passages.",
        },
        tier: {
          type: "string",
          enum: ["all", "tier1", "tier2"],
          description: "Search across all tiers (default), only Tier 1 summaries, or only Tier 2 PDF chunks.",
        },
        collectionKey: {
          type: "string",
          description: "Optional Zotero collectionKey filter.",
        },
        tag: {
          type: "string",
          description: "Optional tag filter.",
        },
        yearFrom: {
          type: "integer",
          description: "Optional minimum publication year.",
        },
        yearTo: {
          type: "integer",
          description: "Optional maximum publication year.",
        },
        limit: {
          type: "integer",
          description: "Maximum number of semantic hits (default 10, max 25).",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "list_library_taxonomy",
    description:
      "List existing Zotero collections (keys, names, counts) and existing library tags (names, counts) so you can auto-tag papers using the user's taxonomy or assign papers to existing collections.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "inspect_library_metadata_issues",
    description:
      "Audit one or more papers (or a collection) for missing DOIs, missing abstracts, missing dates/venues, or inconsistent venue formatting, optionally querying Crossref for authoritative repair candidates.",
    parameters: {
      type: "object",
      properties: {
        itemKeys: {
          type: "array",
          items: { type: "string" },
          description: "Optional Zotero itemKeys to inspect (defaults to active paper if neither itemKeys nor collectionKey is given).",
        },
        collectionKey: {
          type: "string",
          description: "Optional Zotero collectionKey to audit.",
        },
        lookupExternal: {
          type: "boolean",
          description: "When true, queries Crossref to fetch missing DOIs, abstracts, and formatted venues.",
        },
        limit: {
          type: "integer",
          description: "Maximum papers to audit (default 10, max 20).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "update_metadata",
    description:
      "Propose metadata repairs or edits (venue normalization, missing DOIs/abstracts/dates/pages via Crossref or explicit field values). Preview-First: renders an inline Approval Card diff and writes NOTHING until user approves.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Short human-readable summary of the metadata repairs.",
        },
        updates: {
          type: "array",
          description: "List of items and metadata fields to update.",
          items: {
            type: "object",
            properties: {
              itemKey: {
                type: "string",
                description: "Zotero itemKey (defaults to active paper if omitted).",
              },
              autoLookupExternal: {
                type: "boolean",
                description: "Automatically fetch missing DOI/abstract/venue/date from Crossref and normalize venue formatting.",
              },
              overwriteExisting: {
                type: "boolean",
                description: "Allow overwriting already-populated fields (default false for external lookup, true for explicit fields).",
              },
              fields: {
                type: "object",
                description: "Explicit Zotero field map (e.g. title, date, publicationTitle, DOI, abstractNote, volume, issue, pages, publisher).",
              },
            },
            additionalProperties: false,
          },
        },
      },
      required: ["updates"],
      additionalProperties: false,
    },
  },
  {
    name: "manage_tags",
    description:
      "Propose adding or removing tags on one or more Zotero papers based on the user's taxonomy or existing library tags. Preview-First: renders an inline Approval Card diff and writes NOTHING until user approves.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Brief explanation of this tagging batch.",
        },
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              itemKey: {
                type: "string",
                description: "Zotero itemKey (defaults to active paper if omitted).",
              },
              addTags: {
                type: "array",
                items: { type: "string" },
                description: "Tags to add.",
              },
              removeTags: {
                type: "array",
                items: { type: "string" },
                description: "Existing tags to remove.",
              },
              reason: {
                type: "string",
                description: "Optional rationale shown on the approval card.",
              },
            },
            additionalProperties: false,
          },
        },
      },
      required: ["changes"],
      additionalProperties: false,
    },
  },
  {
    name: "assign_collections",
    description:
      "Propose adding or removing papers in existing Zotero collections (by collectionKey or exact collection name from `list_library_taxonomy`). Preview-First: renders an inline Approval Card diff and writes NOTHING until user approves.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Brief explanation of the collection assignments.",
        },
        assignments: {
          type: "array",
          items: {
            type: "object",
            properties: {
              itemKey: {
                type: "string",
                description: "Zotero itemKey (defaults to active paper if omitted).",
              },
              addCollections: {
                type: "array",
                items: { type: "string" },
                description: "Collection keys or exact collection names to add the paper to.",
              },
              removeCollections: {
                type: "array",
                items: { type: "string" },
                description: "Collection keys or exact collection names to remove the paper from.",
              },
              reason: {
                type: "string",
                description: "Optional rationale shown on the approval card.",
              },
            },
            additionalProperties: false,
          },
        },
      },
      required: ["assignments"],
      additionalProperties: false,
    },
  },
  {
    name: "create_note",
    description:
      "Propose creating a rich Zotero child note or standalone note from Markdown (preserves tables, LaTeX math, and zotero:// links). Preview-First: renders an inline Approval Card and writes NOTHING until user approves.",
    parameters: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "Note title.",
        },
        markdown: {
          type: "string",
          description: "Rich Markdown note body (supports headings, lists, tables, $LaTeX$, and citations).",
        },
        parentItemKey: {
          type: "string",
          description: "Optional parent paper itemKey for a child note (defaults to active paper unless standalone=true).",
        },
        standalone: {
          type: "boolean",
          description: "Set true to create a standalone top-level Zotero note instead of a child note.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tags for the new note.",
        },
        summary: {
          type: "string",
          description: "Short summary shown on the Approval Card.",
        },
      },
      required: ["title", "markdown"],
      additionalProperties: false,
    },
  },
  {
    name: "read_note_content",
    description:
      "Read the exact text and HTML of an existing Zotero note by its `noteKey` (discover keys via `get_paper_notes`) before proposing a surgical `edit_note` patch.",
    parameters: {
      type: "object",
      properties: {
        noteKey: {
          type: "string",
          description: "Zotero key of the note item to read.",
        },
      },
      required: ["noteKey"],
      additionalProperties: false,
    },
  },
  {
    name: "edit_note",
    description:
      "Propose a surgical find-and-replace edit on an existing Zotero note with an inline diff preview and disambiguation UI if `findText` matches multiple locations. Preview-First: writes NOTHING until user approves.",
    parameters: {
      type: "object",
      properties: {
        noteKey: {
          type: "string",
          description: "Zotero key of the existing note to patch.",
        },
        findText: {
          type: "string",
          description: "Exact verbatim substring from the note (obtained via `read_note_content`) to replace.",
        },
        replaceText: {
          type: "string",
          description: "Replacement text or HTML snippet.",
        },
        occurrenceIndex: {
          type: "string",
          description: "Optional 0-based match index as string (e.g. '0', '1') when `findText` appears multiple times, or 'all'.",
        },
        summary: {
          type: "string",
          description: "Short description of this edit shown on the Approval Card.",
        },
      },
      required: ["noteKey", "findText", "replaceText"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_import_paper",
    description:
      "Propose importing one or more externally discovered scholarly papers (from web search, arXiv, or DOI) into the user's Zotero library WITH their full-text PDFs and content-based Zotero collection(s). Always classify each paper into appropriate collection(s) based on its actual research topic/content (preferring matching existing collections or nested subcollections, supporting multiple collections via `collections`, and only proposing a clean reusable new collection or `'Existing Parent / New Subcategory'` when no existing collection fits) and provide `openAccessPdfUrl` whenever a direct PDF link is known. Preview-First: renders an Approval Card and writes NOTHING until the user clicks Approve.",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Short summary of papers to import and how they are categorized." },
        papers: {
          type: "array",
          items: {
            type: "object",
            properties: {
              doi: { type: "string", description: "DOI of the paper (if known)." },
              title: { type: "string", description: "Paper title." },
              authors: { type: "array", items: { type: "string" } },
              year: { type: "integer" },
              venue: { type: "string" },
              abstractText: { type: "string", description: "Brief abstract or summary of the paper's content." },
              url: { type: "string", description: "Paper landing page or arXiv URL." },
              openAccessPdfUrl: {
                type: "string",
                description:
                  "Direct full-text research PAPER PDF download URL when known (e.g. https://arxiv.org/pdf/2403.02727.pdf, https://openreview.net/pdf?id=..., ACL/PMLR/CVF/publisher OA paper PDF). NEVER pass links to presentation slides, posters, talk decks, or supplementary appendices. Prism verifies and attaches the paper PDF to Zotero on approval.",
              },
              collections: {
                type: "array",
                items: { type: "string" },
                description:
                  "One or more target Zotero collections chosen from the paper's content: pass existing collection keys, exact names, full hierarchical paths (e.g. 'AIoT / Sensing'), or—only if no existing collection fits—a clean reusable new category name or `'Existing Parent / New Subcategory'`.",
              },
              collectionKey: {
                type: "string",
                description: "Primary existing Zotero collectionKey where this paper belongs.",
              },
              collectionName: {
                type: "string",
                description:
                  "Primary target Zotero collection name or path (matches an existing collection case-insensitively, or proposes creating a new reusable collection if none fits).",
              },
              parentCollectionKey: {
                type: "string",
                description:
                  "Optional existing parent collectionKey if proposing a new nested subcollection.",
              },
              reason: {
                type: "string",
                description:
                  "Concise 1-sentence reason explaining why this paper is relevant and why the proposed collection(s) match its content.",
              },
            },
            additionalProperties: false,
          },
        },
      },
      required: ["papers"],
      additionalProperties: false,
    },
  },
  {
    name: "fetch_web_url",
    description:
      "Fetch a public http(s) web URL pasted or requested by the user and extract its clean readable article text.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Public http:// or https:// URL to fetch." },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "web_search",
    description:
      "Run a live web or scholarly search using Prism's free off-the-shelf multi-engine search stack (DuckDuckGo, Wikipedia, OpenAlex, arXiv, Crossref, Semantic Scholar, PubMed) or the user's configured BYOK/SearXNG provider. Use directly whenever the user asks for up-to-date web facts, documentation, or external literature.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query." },
        engine: {
          type: "string",
          enum: [
            "auto",
            "web",
            "academic",
            "duckduckgo",
            "wikipedia",
            "openalex",
            "arxiv",
            "crossref",
            "semantic_scholar",
            "pubmed",
          ],
          description:
            "Search routing mode or specific free engine (default 'auto' blends web & academic engines automatically).",
        },
        yearFrom: {
          type: "integer",
          description: "Optional earliest publication year filter for scholarly results (e.g. 2023).",
        },
        limit: { type: "integer", description: "Maximum search results (default 6, max 12)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "search_academic_papers",
    description:
      "Search free open scholarly databases (OpenAlex, arXiv, Crossref, Semantic Scholar, and PubMed) in parallel with zero API key. Returns verified titles, authors, years, venues, DOIs, citation counts, abstracts, and direct open-access PDF URLs ready for `propose_import_paper`.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Academic paper search query (topic, title, author, or DOI)." },
        sources: {
          type: "array",
          items: {
            type: "string",
            enum: ["openalex", "arxiv", "crossref", "semantic_scholar", "pubmed"],
          },
          description: "Optional subset of scholarly databases to query (defaults to best auto-selected engines).",
        },
        yearFrom: {
          type: "integer",
          description: "Optional earliest publication year filter (e.g. 2022).",
        },
        limit: { type: "integer", description: "Maximum merged papers to return (default 6, max 12)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "load_skill",
    description:
      "Load the full instructions of an enabled Prism research skill by its slug or name when a user request matches a specialized workflow.",
    parameters: {
      type: "object",
      properties: {
        slugOrName: { type: "string", description: "Skill slug (e.g. 'lit-review') or name." },
      },
      required: ["slugOrName"],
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
  /** Snapshot of the reading context captured when the chat turn began so background turns stay bound to their paper even if the user switches tabs/collections. */
  pinnedContext?: ReadingContextSnapshot;
  /** Target LLM provider base URL for enforcing Local-Only Privacy Guardrails on tool reads (FR-14.2). */
  providerBaseUrl?: string;
  onEvidenceDiscovered?: (sources: Omit<EvidenceSource, "sourceId">[]) => void;
  onProposalCreated?: (proposal: ApprovalProposal) => void;
}

const PRIVACY_TOOL_BLOCK_MESSAGE =
  "Blocked by Local-Only Privacy Guardrail: this item matches a protected tag or collection and cannot be sent to a cloud LLM. Switch to a local provider (e.g., Ollama or LM Studio) to access it.";

export async function executeBuiltinZoteroTool(
  win: Window,
  call: ToolCall,
  options?: BuiltinToolRuntimeOptions,
): Promise<ToolResult> {
  const context = options?.pinnedContext ?? detectReadingContext(win);
  const libraryId = context.libraryID ?? Zotero.Libraries.userLibraryID;
  const privacyConfig = getPrivacyGuardConfig();
  const providerBaseUrl = options?.providerBaseUrl ?? "";
  const enforceCloudPrivacy =
    Boolean(providerBaseUrl) &&
    isPrivacyGuardActive(privacyConfig) &&
    !isLocalEndpointUrl(providerBaseUrl);
  let cachedHierarchy: CollectionHierarchyLookupResult | undefined;
  const getHierarchy = (): CollectionHierarchyLookupResult => {
    if (!cachedHierarchy) {
      cachedHierarchy = listLibraryCollectionsWithHierarchyStrict(libraryId);
    }
    return cachedHierarchy;
  };
  const isItemProtected = (item: Zotero.Item | null | undefined): boolean => {
    if (!enforceCloudPrivacy) return false;
    const h = getHierarchy();
    return isZoteroItemBlockedForCloudProvider(item, providerBaseUrl, {
      config: privacyConfig,
      allCollections: h.collections,
      hierarchyFailed: h.failed,
    });
  };
  const isItemKeyProtected = async (itemKey: string | null | undefined): Promise<boolean> => {
    if (!enforceCloudPrivacy) return false;
    const key = typeof itemKey === "string" ? itemKey.trim() : "";
    if (!key) return true; // Fail closed (NFR-8)
    try {
      const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, key);
      return isItemProtected(it || null);
    } catch {
      return true; // Fail closed (NFR-8)
    }
  };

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
    if (isItemProtected(item)) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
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
    if (isItemProtected(item)) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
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

    const requestedPages: number[] = [];
    if (startPage !== undefined) {
      const upper = Math.min(startPage + 7, endPage ?? startPage + 2);
      for (let p = startPage; p <= upper; p += 1) {
        requestedPages.push(p);
      }
    }

    const bundle = await extractPaperBundle(
      win,
      item,
      startPage ?? context.currentPage,
      requestedPages.length > 0 ? requestedPages : undefined,
    );
    let selectedPages: typeof bundle.pages;

    if (startPage !== undefined) {
      const upper = Math.min(startPage + 7, endPage ?? startPage + 2);
      selectedPages = bundle.pages.filter((p) => p.pageNumber >= startPage && p.pageNumber <= upper);
    } else if (query) {
      selectedPages = selectRelevantPagesFromBundle(bundle, query, { maxPages: 6 });
    } else {
      selectedPages = bundle.pages.slice(0, 6);
    }

    options?.onEvidenceDiscovered?.(
      selectedPages.map((p) => ({
        itemKey: bundle.itemKey,
        attachmentKey: bundle.attachmentKey,
        paperTitle: bundle.paperTitle,
        authorYear: bundle.authorYear,
        pageNumber: p.pageNumber,
        pageIndex: p.pageIndex,
        excerpt: p.text.slice(0, 8000),
      })),
    );

    const perPageLimit = 12000;
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        itemKey: bundle.itemKey,
        attachmentKey: bundle.attachmentKey,
        paperTitle: bundle.paperTitle,
        authorYear: bundle.authorYear,
        totalPages: bundle.totalPages ?? bundle.pages.length,
        totalExtractedPages: bundle.pages.length,
        extractionSource: bundle.extractionSource ?? "pdfjs",
        pages: selectedPages.map((p) => ({
          pageNumber: p.pageNumber,
          charCount: p.text.length,
          truncated: p.text.length > perPageLimit,
          text: p.text.slice(0, perPageLimit),
        })),
      }),
    };
  }

  if (call.name === "view_paper_pages") {
    const targetKey =
      typeof call.parsedArguments.itemKey === "string" && call.parsedArguments.itemKey.trim()
        ? call.parsedArguments.itemKey.trim()
        : context.itemKey;
    if (!targetKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "No active paper or itemKey provided." }),
        isError: true,
      };
    }

    const rawPages = Array.isArray(call.parsedArguments.pages)
      ? call.parsedArguments.pages.map((p) => Number(p))
      : typeof call.parsedArguments.page === "number"
        ? [call.parsedArguments.page]
        : [];
    if (rawPages.length === 0) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "Specify at least one 1-based page number in `pages`." }),
        isError: true,
      };
    }

    if (await isItemKeyProtected(targetKey)) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
      };
    }

    const result = await renderPaperPageImages(win, targetKey, rawPages, libraryId);
    if (result.error || result.rendered.length === 0) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          error:
            result.error ??
            `Could not render page image(s) for "${result.paperTitle || targetKey}".`,
          totalPages: result.totalPages,
        }),
        isError: true,
      };
    }

    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        itemKey: targetKey,
        paperTitle: result.paperTitle,
        totalPages: result.totalPages,
        renderedPages: result.rendered.map((r) => r.pageNumber),
        note: `Attached ${result.rendered.length} rendered PDF page image(s) in page order (${result.rendered.map((r) => `p.${r.pageNumber}`).join(", ")}). Inspect all figures, charts, tables, and equations directly from these images.`,
      }),
      images: result.rendered.map((r) => r.image),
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
          asIDs?: boolean,
        ) => Promise<Zotero.Item[]>;
      };
      pool =
        typeof itemsApi?.getAll === "function"
          ? await itemsApi.getAll(libraryId, true, false, false)
          : [];
    }

    const terms = query
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const ranked = pool
      .filter(
        (it) =>
          it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it) && !isItemProtected(it),
      )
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
    if (isItemProtected(item)) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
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
    if (isItemProtected(att)) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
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
      libraryID: libraryId,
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

    const exactMatchedCount = proposed.proposal.items.filter((it) => it.matchConfidence >= 0.5).length;
    const fallbackCount = proposed.proposal.items.length - exactMatchedCount;
    options?.onProposalCreated?.(proposed.proposal);
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        status: "pending_user_approval",
        proposalId: proposed.proposal.id,
        proposedCount: proposed.proposal.items.length,
        exactMatchedCount,
        fallbackCount,
        note:
          fallbackCount > 0
            ? `An inline Approval Card has been shown to the user (${exactMatchedCount}/${proposed.proposal.items.length} exact PDF text matches; ${fallbackCount} fell back to page anchors because the quote did not verbatim-match the PDF text layer). Nothing has been written to Zotero yet—inform the user they can review, approve, or undo the batch directly in the card.`
            : "An inline Approval Card has been shown to the user. Nothing has been written to Zotero yet—inform the user they can review, approve, or undo the batch directly in the card.",
      }),
    };
  }

  if (call.name === "search_annotations") {
    const rawType = typeof call.parsedArguments.annotationType === "string"
      ? call.parsedArguments.annotationType
      : "all";
    const { results: rawResults } = await annotationManager.searchLibraryAnnotations({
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
    const results = [];
    for (const r of rawResults) {
      if (!(await isItemKeyProtected(r.itemKey))) {
        results.push(r);
      }
    }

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

  if (call.name === "search_library_metadata") {
    const rawHits = await searchStructuredLibrary(win, {
      query: typeof call.parsedArguments.query === "string" ? call.parsedArguments.query : undefined,
      title: typeof call.parsedArguments.title === "string" ? call.parsedArguments.title : undefined,
      creator:
        typeof call.parsedArguments.creator === "string" ? call.parsedArguments.creator : undefined,
      yearFrom:
        typeof call.parsedArguments.yearFrom === "number"
          ? call.parsedArguments.yearFrom
          : undefined,
      yearTo:
        typeof call.parsedArguments.yearTo === "number" ? call.parsedArguments.yearTo : undefined,
      venue: typeof call.parsedArguments.venue === "string" ? call.parsedArguments.venue : undefined,
      doi: typeof call.parsedArguments.doi === "string" ? call.parsedArguments.doi : undefined,
      tag: typeof call.parsedArguments.tag === "string" ? call.parsedArguments.tag : undefined,
      collectionKey:
        typeof call.parsedArguments.collectionKey === "string"
          ? call.parsedArguments.collectionKey
          : undefined,
      limit: Math.min(30, Math.max(1, Number(call.parsedArguments.limit) || 12)),
    });
    const hits = [];
    for (const h of rawHits) {
      if (!(await isItemKeyProtected(h.itemKey))) {
        hits.push(h);
      }
    }

    options?.onEvidenceDiscovered?.(
      hits.slice(0, 10).map((h) => ({
        itemKey: h.itemKey,
        attachmentKey: h.attachmentKey,
        paperTitle: h.title,
        authorYear: h.authorYear,
        pageNumber: 1,
        pageIndex: 0,
        excerpt: [
          h.title,
          h.venue ? `Venue: ${h.venue}` : "",
          h.abstractSnippet,
        ]
          .filter(Boolean)
          .join(" — "),
      })),
    );

    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        count: hits.length,
        papers: hits,
      }),
    };
  }

  if (call.name === "search_library_fulltext") {
    const fulltextQuery = String(call.parsedArguments.fulltextQuery ?? "").trim();
    if (!fulltextQuery) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "Provide a non-empty `fulltextQuery`." }),
        isError: true,
      };
    }

    const rawHits = await searchStructuredLibrary(win, {
      fulltextQuery,
      creator:
        typeof call.parsedArguments.creator === "string" ? call.parsedArguments.creator : undefined,
      yearFrom:
        typeof call.parsedArguments.yearFrom === "number"
          ? call.parsedArguments.yearFrom
          : undefined,
      yearTo:
        typeof call.parsedArguments.yearTo === "number" ? call.parsedArguments.yearTo : undefined,
      tag: typeof call.parsedArguments.tag === "string" ? call.parsedArguments.tag : undefined,
      collectionKey:
        typeof call.parsedArguments.collectionKey === "string"
          ? call.parsedArguments.collectionKey
          : undefined,
      limit: Math.min(20, Math.max(1, Number(call.parsedArguments.limit) || 10)),
    });
    const hits = [];
    for (const h of rawHits) {
      if (!(await isItemKeyProtected(h.itemKey))) {
        hits.push(h);
      }
    }

    const discovered: Omit<EvidenceSource, "sourceId">[] = [];
    for (const h of hits.slice(0, 10)) {
      for (const snip of (h.fulltextSnippets ?? []).slice(0, 2)) {
        discovered.push({
          itemKey: h.itemKey,
          attachmentKey: h.attachmentKey,
          paperTitle: h.title,
          authorYear: h.authorYear,
          pageNumber: snip.pageNumber,
          pageIndex: Math.max(0, snip.pageNumber - 1),
          excerpt: snip.snippet,
        });
      }
    }
    if (discovered.length > 0) {
      options?.onEvidenceDiscovered?.(discovered);
    }

    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        count: hits.length,
        papers: hits,
      }),
    };
  }

  if (call.name === "semantic_search_library") {
    const query = String(call.parsedArguments.query ?? "").trim();
    if (!query) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "Provide a non-empty `query` for semantic search." }),
        isError: true,
      };
    }

    const rawTier =
      call.parsedArguments.tier === "tier1" || call.parsedArguments.tier === "tier2"
        ? call.parsedArguments.tier
        : "all";

    const res = await semanticIndexManager.hybridSearch(query, {
      tier: rawTier,
      collectionKey:
        typeof call.parsedArguments.collectionKey === "string"
          ? call.parsedArguments.collectionKey
          : undefined,
      tag: typeof call.parsedArguments.tag === "string" ? call.parsedArguments.tag : undefined,
      yearFrom:
        typeof call.parsedArguments.yearFrom === "number"
          ? call.parsedArguments.yearFrom
          : undefined,
      yearTo:
        typeof call.parsedArguments.yearTo === "number" ? call.parsedArguments.yearTo : undefined,
      limit: Math.min(25, Math.max(1, Number(call.parsedArguments.limit) || 10)),
    });
    const filteredHits = [];
    for (const h of res.hits) {
      if (!(await isItemKeyProtected(h.itemKey))) {
        filteredHits.push(h);
      }
    }

    if (filteredHits.length > 0) {
      options?.onEvidenceDiscovered?.(
        filteredHits.slice(0, 12).map((h) => ({
          itemKey: h.itemKey,
          attachmentKey: h.attachmentKey,
          paperTitle: h.paperTitle,
          authorYear: h.authorsSummary
            ? `${h.authorsSummary.split(",")[0]?.split(" ").pop() ?? ""}${h.year ? ` ${h.year}` : ""}`.trim()
            : h.year,
          pageNumber: h.pageNumber ?? 1,
          pageIndex: Math.max(0, (h.pageNumber ?? 1) - 1),
          excerpt: h.snippet,
        })),
      );
    }

    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        mode: res.mode,
        embeddingModel: res.embeddingModel,
        indexedPapers: res.indexedPapers,
        note: res.note,
        count: filteredHits.length,
        hits: filteredHits,
      }),
    };
  }

  if (call.name === "list_library_taxonomy") {
    const taxonomy = await libraryMutationManager.getLibraryTaxonomy();
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify(taxonomy),
    };
  }

  if (call.name === "inspect_library_metadata_issues") {
    const rawKeys = Array.isArray(call.parsedArguments.itemKeys)
      ? call.parsedArguments.itemKeys.map(String).filter(Boolean)
      : undefined;
    const collectionKey =
      typeof call.parsedArguments.collectionKey === "string" &&
      call.parsedArguments.collectionKey.trim()
        ? call.parsedArguments.collectionKey.trim()
        : undefined;
    const itemKeys = rawKeys?.length
      ? rawKeys
      : !collectionKey && context.itemKey
        ? [context.itemKey]
        : undefined;

    const report = await libraryMutationManager.inspectMetadataIssues({
      itemKeys,
      collectionKey,
      lookupExternal: Boolean(call.parsedArguments.lookupExternal),
      limit: Number(call.parsedArguments.limit) || 10,
    });
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({ count: report.length, items: report }),
    };
  }

  if (call.name === "update_metadata") {
    const rawUpdates = Array.isArray(call.parsedArguments.updates)
      ? (call.parsedArguments.updates as Array<{
          itemKey?: string;
          fields?: Record<string, string>;
          autoLookupExternal?: boolean;
          overwriteExisting?: boolean;
        }>)
      : [];
    const normalizedUpdates = rawUpdates
      .map((u) => ({
        itemKey: (typeof u.itemKey === "string" && u.itemKey.trim()) || context.itemKey || "",
        fields: u.fields,
        autoLookupExternal: u.autoLookupExternal,
        overwriteExisting: u.overwriteExisting,
      }))
      .filter((u) => Boolean(u.itemKey));

    const proposed = await libraryMutationManager.proposeUpdateMetadata({
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
      updates: normalizedUpdates,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create metadata proposal." }),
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
        affectedItems: proposed.proposal.metadataDiffs?.length ?? 0,
        note: "An inline Metadata Diff Approval Card has been shown to the user. Nothing has been modified yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "manage_tags") {
    const rawChanges = Array.isArray(call.parsedArguments.changes)
      ? (call.parsedArguments.changes as Array<{
          itemKey?: string;
          addTags?: string[];
          removeTags?: string[];
          reason?: string;
        }>)
      : [];
    const normalized = rawChanges
      .map((c) => ({
        itemKey: (typeof c.itemKey === "string" && c.itemKey.trim()) || context.itemKey || "",
        addTags: Array.isArray(c.addTags) ? c.addTags.map(String) : undefined,
        removeTags: Array.isArray(c.removeTags) ? c.removeTags.map(String) : undefined,
        reason: typeof c.reason === "string" ? c.reason : undefined,
      }))
      .filter((c) => Boolean(c.itemKey));

    const proposed = await libraryMutationManager.proposeManageTags({
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
      changes: normalized,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create tag proposal." }),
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
        affectedItems: proposed.proposal.tagDiffs?.length ?? 0,
        note: "An inline Tag Approval Card has been shown to the user. Nothing has been modified yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "assign_collections") {
    const rawAssignments = Array.isArray(call.parsedArguments.assignments)
      ? (call.parsedArguments.assignments as Array<{
          itemKey?: string;
          addCollections?: string[];
          removeCollections?: string[];
          reason?: string;
        }>)
      : [];
    const normalized = rawAssignments
      .map((a) => ({
        itemKey: (typeof a.itemKey === "string" && a.itemKey.trim()) || context.itemKey || "",
        addCollections: Array.isArray(a.addCollections) ? a.addCollections.map(String) : undefined,
        removeCollections: Array.isArray(a.removeCollections)
          ? a.removeCollections.map(String)
          : undefined,
        reason: typeof a.reason === "string" ? a.reason : undefined,
      }))
      .filter((a) => Boolean(a.itemKey));

    const proposed = await libraryMutationManager.proposeAssignCollections({
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
      assignments: normalized,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          error: proposed.error ?? "Failed to create collection assignment proposal.",
        }),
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
        affectedItems: proposed.proposal.collectionDiffs?.length ?? 0,
        note: "An inline Collection Assignment Approval Card has been shown to the user. Nothing has been modified yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "create_note") {
    const standalone = Boolean(call.parsedArguments.standalone);
    const parentItemKey = standalone
      ? undefined
      : (typeof call.parsedArguments.parentItemKey === "string" &&
          call.parsedArguments.parentItemKey.trim()) ||
        context.itemKey ||
        undefined;
    const proposed = await libraryMutationManager.proposeCreateNote({
      title: String(call.parsedArguments.title ?? "Prism Note"),
      markdown: String(call.parsedArguments.markdown ?? ""),
      parentItemKey,
      standalone,
      tags: Array.isArray(call.parsedArguments.tags)
        ? call.parsedArguments.tags.map(String)
        : undefined,
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create note proposal." }),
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
        standalone: proposed.proposal.noteCreate?.standalone,
        note: "An inline Create Note Approval Card has been shown to the user. Nothing has been written yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "read_note_content") {
    const noteKey = String(call.parsedArguments.noteKey ?? "").trim();
    const note = noteKey ? await libraryMutationManager.readNoteByKey(noteKey) : null;
    if (!note) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: `Note "${noteKey}" not found.` }),
        isError: true,
      };
    }
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        noteKey: note.noteKey,
        title: note.title,
        parentItemKey: note.parentItemKey,
        parentPaperTitle: note.parentPaperTitle,
        tags: note.tags,
        text: note.text.slice(0, 6000),
      }),
    };
  }

  if (call.name === "edit_note") {
    const occurrenceArg = call.parsedArguments.occurrenceIndex;
    const occurrenceIndex: number | "all" | undefined =
      occurrenceArg === "all"
        ? "all"
        : typeof occurrenceArg === "number"
          ? Math.floor(occurrenceArg)
          : undefined;

    const proposed = await libraryMutationManager.proposeEditNote({
      noteKey: String(call.parsedArguments.noteKey ?? "").trim(),
      findText: String(call.parsedArguments.findText ?? ""),
      replaceText: String(call.parsedArguments.replaceText ?? ""),
      occurrenceIndex,
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create note edit proposal." }),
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
        matchCount: proposed.proposal.noteEdit?.occurrences.length ?? 0,
        note: "An inline Surgical Note Edit Diff Card has been shown to the user (with occurrence disambiguation if multiple matches exist). Nothing has been modified yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "propose_import_paper") {
    const rawPapers = Array.isArray(call.parsedArguments.papers)
      ? (call.parsedArguments.papers as Array<{
          doi?: string;
          title?: string;
          authors?: string[];
          year?: number;
          venue?: string;
          abstractText?: string;
          url?: string;
          openAccessPdfUrl?: string;
          collections?: string[];
          collectionKey?: string;
          collectionName?: string;
          parentCollectionKey?: string;
          reason?: string;
        }>)
      : [];
    const proposed = await libraryMutationManager.proposeImportPapers({
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
      papers: rawPapers,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create import proposal." }),
        isError: true,
      };
    }
    options?.onProposalCreated?.(proposed.proposal);
    const pdfReadyCount = (proposed.proposal.paperImports ?? []).filter(
      (p) => p.pdfImportStatus === "available",
    ).length;
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        status: "pending_user_approval",
        proposalId: proposed.proposal.id,
        paperCount: proposed.proposal.paperImports?.length ?? 0,
        pdfReadyCount,
        note: "An inline Paper Import Approval Card has been shown to the user (with proposed collections and automatic PDF download upon approval). Nothing has been added to Zotero yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "fetch_web_url") {
    const res = await fetchWebUrlContent(String(call.parsedArguments.url ?? ""));
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify(res),
      isError: !res.ok,
    };
  }

  if (call.name === "web_search") {
    const res = await runWebSearch(String(call.parsedArguments.query ?? ""), {
      engine: typeof call.parsedArguments.engine === "string" ? call.parsedArguments.engine : undefined,
      yearFrom:
        typeof call.parsedArguments.yearFrom === "number" ? call.parsedArguments.yearFrom : undefined,
      limit: typeof call.parsedArguments.limit === "number" ? call.parsedArguments.limit : undefined,
    });
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        provider: res.provider,
        enginesUsed: res.enginesUsed ?? [],
        count: res.hits.length,
        error: res.error,
        hits: res.hits,
      }),
      isError: Boolean(res.error && res.hits.length === 0),
    };
  }

  if (call.name === "search_academic_papers") {
    const rawSources = Array.isArray(call.parsedArguments.sources)
      ? call.parsedArguments.sources.map(String)
      : undefined;
    const res = await runAcademicPaperSearch(String(call.parsedArguments.query ?? ""), {
      sources: rawSources,
      yearFrom:
        typeof call.parsedArguments.yearFrom === "number" ? call.parsedArguments.yearFrom : undefined,
      limit: typeof call.parsedArguments.limit === "number" ? call.parsedArguments.limit : undefined,
    });
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        provider: res.provider,
        enginesUsed: res.enginesUsed ?? [],
        count: res.hits.length,
        error: res.error,
        papers: res.hits,
      }),
      isError: Boolean(res.error && res.hits.length === 0),
    };
  }

  if (call.name === "load_skill") {
    const query = String(call.parsedArguments.slugOrName ?? "")
      .trim()
      .toLowerCase()
      .replace(/^\/+/, "");
    const skills = await skillsManager.listSkills();
    const matched = skills.find(
      (s) =>
        s.enabled &&
        (s.slug.toLowerCase() === query ||
          s.name.toLowerCase() === query ||
          s.name.toLowerCase().includes(query)),
    );
    if (!matched) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          error: `Enabled skill "${query}" not found.`,
          availableSkills: skills
            .filter((s) => s.enabled)
            .map((s) => ({ trigger: s.trigger, name: s.name })),
        }),
        isError: true,
      };
    }
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        name: matched.name,
        trigger: matched.trigger,
        description: matched.description,
        allowedTools: matched.allowedTools,
        instructions: matched.instructions,
      }),
    };
  }

  // Dynamic dispatch for user-added Outbound External MCP Server tools (FR-8.4)
  const externalMcp = mcpClientManager.resolveQualifiedTool(call.name);
  if (externalMcp) {
    const { server, tool } = externalMcp;
    if (mcpClientManager.requiresUserApproval(server, tool)) {
      const proposal = libraryMutationManager.proposeMcpToolCall({
        serverId: server.id,
        serverName: server.name,
        toolName: tool.name,
        qualifiedName: tool.qualifiedName,
        description: tool.description,
        argumentsJson: call.argumentsJson,
        parsedArguments: call.parsedArguments,
      });
      options?.onProposalCreated?.(proposal);
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          status: "pending_user_approval",
          proposalId: proposal.id,
          serverName: server.name,
          toolName: tool.name,
          note: `External MCP tool "${tool.name}" on "${server.name}" requires explicit user approval under its "${server.safetyPolicy}" policy. An inline Approval Card has been presented to the user.`,
        }),
      };
    }

    const exec = await mcpClientManager.executeToolDirect(
      server.id,
      tool.name,
      call.parsedArguments,
    );
    return {
      toolCallId: call.id,
      name: call.name,
      content: exec.text,
      isError: exec.isError,
    };
  }

  return {
    toolCallId: call.id,
    name: call.name,
    content: JSON.stringify({ error: `Unknown tool "${call.name}"` }),
    isError: true,
  };
}
