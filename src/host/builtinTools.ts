import {
  getBuiltinReadOperationForTool,
  parseAgentApprovalPolicyPref,
  shouldAutoExecuteOperation,
} from "../core/agentApproval";
import type { EvidenceSource } from "../core/citations";
import {
  formatClarificationToolResult,
  parseClarificationToolArgs,
} from "../core/clarification";
import {
  buildCollectionPaths,
  getDescendantCollectionKeys,
  getVenueFieldForItemType,
  parseEditNoteOccurrenceIndex,
  resolveCollectionReferences,
} from "../core/libraryMutations";
import { isLocalEndpointUrl, isPrivacyGuardActive } from "../core/privacyGuard";
import { parseResearchPersonaPref, resolveTargetTranslationLanguage } from "../core/persona";
import type {
  AgentApprovalOperation,
  AgentApprovalPolicyConfig,
  AnnotationKind,
  ApprovalProposal,
  ClarificationAnswer,
  ClarificationQuestion,
  ReadingContextSnapshot,
  ToolCall,
  ToolDefinition,
  ToolResult,
} from "../core/types";
import { getPref } from "../utils/prefs";
import { annotationManager, type ProposeAnnotationSpec } from "./annotationManager";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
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
import { resolveSkillTemplateVariables } from "../core/skills";
import { collectSkillTemplateContext } from "./skillContextResolver";
import { skillsManager } from "./skillsManager";
import { tagTaxonomyManager } from "./tagTaxonomyManager";

/**
 * Built-in read-only Zotero tools enabled for all LLMs via FR-1.7 & Epic 4 (FR-4.1 / FR-4.4).
 * Additional Zotero tools, external MCP servers, and custom skills plug into this same registry.
 */
export const BUILTIN_ZOTERO_TOOLS: ToolDefinition[] = [
  {
    name: "get_active_paper_metadata",
    description:
      "Retrieve bibliographic metadata (title, itemType, creators, year, venue, DOI, abstract, tags, collections, current reader page) for the paper currently open or selected in Zotero (or a specific paper by `itemKey`).",
    parameters: {
      type: "object",
      properties: {
        itemKey: {
          type: "string",
          description: "Optional Zotero itemKey of a specific paper. Defaults to the currently active paper.",
        },
      },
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
      "Retrieve existing PDF highlights, comments, and annotations on the currently active paper (or specified `itemKey`).",
    parameters: {
      type: "object",
      properties: {
        itemKey: {
          type: "string",
          description: "Optional Zotero itemKey of the paper. Defaults to the currently active paper.",
        },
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
      "List existing Zotero collections (keys, names, full hierarchical paths, item counts) and existing library tags (names, counts) so you can auto-tag papers using the user's taxonomy or assign papers to collections accurately.",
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
          description: "Optional Zotero collectionKey (or collection path/name) to audit.",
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
      "Propose metadata repairs or edits (title, date, venue/publicationTitle/proceedingsTitle/repository, DOI, abstractNote, volume, issue, pages, publisher, url, authors, or itemType, via Crossref auto-lookup or explicit values). Preview-First: renders an inline Approval Card diff and writes NOTHING until user approves.",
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
              itemType: {
                type: "string",
                description: "Optional Zotero regular item type to convert the item to (e.g. 'journalArticle', 'conferencePaper', 'preprint', 'book', 'bookSection', 'thesis', 'report').",
              },
              authors: {
                type: "array",
                items: { type: "string" },
                description: "Optional ordered list of author full names (e.g. ['Jane Smith', 'Alex Doe']) to replace item creators.",
              },
              fields: {
                type: "object",
                description: "Explicit Zotero field map (e.g. title, date, publicationTitle, proceedingsTitle, conferenceName, repository, DOI, url, abstractNote, volume, issue, pages, publisher, language, shortTitle, extra).",
                additionalProperties: { type: "string" },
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
      "Propose adding or removing papers in Zotero collections by collectionKey, full hierarchical path (e.g. 'AIoT / Sensing'), or exact collection name from `list_library_taxonomy`. Optionally set `createIfMissing: true` when the user explicitly wants to create a new collection (supports `'Existing Parent / New Child'`). Preview-First: renders an inline Approval Card diff and writes NOTHING until user approves.",
    parameters: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Brief explanation of the collection assignments.",
        },
        createIfMissing: {
          type: "boolean",
          description: "Set true ONLY when the user wants to create new collection(s) if an entry in `addCollections` does not exist yet.",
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
                description: "Collection keys, hierarchical paths (e.g. 'Parent / Child'), or exact collection names to add the paper to.",
              },
              removeCollections: {
                type: "array",
                items: { type: "string" },
                description: "Collection keys, hierarchical paths, or exact collection names to remove the paper from.",
              },
              createIfMissing: {
                type: "boolean",
                description: "Optional per-item override to create missing collections in `addCollections`.",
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
  {
    name: "ask_user_questions",
    description:
      "Proactively render 1 to 6 interactive multiple-choice clarification cards directly in the chat window BEFORE executing or staging any action/write tool (built-in or external MCP) or open-ended deliverable whenever meaningful parameters, destination/containers, timing/schedule, tags/labels, priority, scope, or candidate disambiguation were not specified by the user. Follow Discover → Clarify → Act: first call available read-only discovery tools (Prism automatically pauses for approval when needed and resumes with the real output) to inspect the user's real existing groups/lists/collections/tags/items, then populate these options with real choices rather than guessing or leaving fields blank with 'tell me later'. An Approval Card only confirms final execution and is NEVER a substitute for `ask_user_questions` when parameters are missing. The UI automatically appends a custom 'Other' input to every question (never add 'Other' manually), and NEVER output clarifying questions as plain text instead of calling this tool. Skip only for pure factual/reading questions, read-only queries, or actions where the user already specified all meaningful parameters.",
    parameters: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description:
            "Optional concise heading for the clarification card (e.g. 'Before I organize these papers').",
        },
        questions: {
          type: "array",
          description: "Ordered list of 1 to 6 clarifying questions for the user to answer.",
          items: {
            type: "object",
            properties: {
              header: {
                type: "string",
                description:
                  "Short 1-3 word label shown on the question tab/pill (e.g. 'Scope', 'Output format', 'Collection').",
              },
              question: {
                type: "string",
                description:
                  "Clear, concise question text ending with '?' (do not include 'select all that apply' — the UI shows that automatically).",
              },
              multiSelect: {
                type: "boolean",
                description:
                  "Set true if the user can select multiple options; false (default) for single-choice.",
              },
              allowOther: {
                type: "boolean",
                description:
                  "Whether to include the automatic custom 'Other...' text option (default true).",
              },
              options: {
                type: "array",
                description:
                  "2 to 6 distinct answer choices. Put the best default first and mark it with `recommended: true` when applicable.",
                items: {
                  type: "object",
                  properties: {
                    label: {
                      type: "string",
                      description: "Concise choice label (1-8 words, unnumbered).",
                    },
                    description: {
                      type: "string",
                      description: "Optional brief explanation of this choice or its trade-off.",
                    },
                    recommended: {
                      type: "boolean",
                      description: "Set true on the recommended default choice if one exists.",
                    },
                  },
                  required: ["label"],
                  additionalProperties: false,
                },
              },
            },
            required: ["question", "options"],
            additionalProperties: false,
          },
        },
      },
      required: ["questions"],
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

function safeReadZoteroField(item: Zotero.Item, field: string): string {
  try {
    return String(item.getField?.(field) ?? "").trim();
  } catch {
    return "";
  }
}

function parsePositiveIntArg(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    const n = Number.parseInt(raw.trim(), 10);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

function normalizeStringArrayArg(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const out = raw.map((x) => String(x ?? "").trim()).filter(Boolean);
    return out.length > 0 ? out : undefined;
  }
  if (typeof raw === "string" && raw.trim()) {
    return [raw.trim()];
  }
  return undefined;
}

async function hydrateItemsByIdsLocal(ids: number[]): Promise<Zotero.Item[]> {
  const unique = Array.from(
    new Set(ids.filter((id) => typeof id === "number" && Number.isInteger(id) && id > 0)),
  );
  if (unique.length === 0) return [];
  const itemsApi = Zotero.Items as unknown as {
    getAsync?: (itemIds: number | number[]) => Promise<Zotero.Item | Zotero.Item[] | false>;
    get?: (itemId: number) => Zotero.Item | false | undefined;
  };
  if (typeof itemsApi.getAsync === "function") {
    try {
      const loaded = await itemsApi.getAsync(unique);
      if (Array.isArray(loaded)) {
        return loaded.filter((it): it is Zotero.Item => Boolean(it && typeof it === "object"));
      }
    } catch {
      // Fall back to synchronous get
    }
  }
  return unique
    .map((id) => itemsApi.get?.(id))
    .filter((it): it is Zotero.Item => Boolean(it && typeof it === "object"));
}

function getLibraryCollectionsWithPaths(libraryId: number): Array<{
  id: number;
  key: string;
  name: string;
  path: string;
  parentKey?: string;
}> {
  try {
    const rawCols = (Zotero.Collections.getByLibrary(libraryId, true) ?? [])
      .filter((c) => Boolean(c && !c.deleted))
      .map((c) => {
        const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
        return {
          id: c.id,
          key: c.key,
          name: c.name,
          parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
        };
      });
    return buildCollectionPaths(rawCols).map((c) => ({
      id: c.id ?? 0,
      key: c.key,
      name: c.name,
      path: c.path,
      parentKey: c.parentKey,
    }));
  } catch {
    return [];
  }
}

function isInternalItem(item: Zotero.Item): boolean {
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
        item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
        item.hasTag?.(PRISM_WORKSPACE_TAG) ||
        item.hasTag?.(PRISM_BRIEF_TAG),
    );
  } catch {
    return false;
  }
}

/**
 * Dynamically attached tool when an Image Generation model/route is available.
 * Lets any tool-capable Chat/Reasoning model (Claude, GPT, Gemini, DeepSeek, etc.)
 * ground a detailed visual prompt in the paper and delegate rendering to the user's
 * configured Image Generation route.
 */
export const GENERATE_IMAGE_TOOL: ToolDefinition = {
  name: "generate_image",
  description:
    "Generate a clean visual image, scientific schematic, architecture diagram, or illustration using the user's configured Image Generation model. Use this whenever the user asks to generate, draw, illustrate, visualize, or create an image or diagram. Ground the prompt accurately in the paper's concepts and labels.",
  parameters: {
    type: "object",
    properties: {
      prompt: {
        type: "string",
        description:
          "Detailed visual prompt describing layout, scientific components, labels, visual style, and color palette.",
      },
      aspectRatio: {
        type: "string",
        enum: ["1:1", "16:9", "4:3", "3:4", "9:16"],
        description:
          "Optional aspect ratio (default 1:1; use 16:9 or 4:3 for architecture diagrams/flowcharts).",
      },
      caption: {
        type: "string",
        description: "Optional concise caption displayed beneath the generated image.",
      },
    },
    required: ["prompt"],
    additionalProperties: false,
  },
};

export interface BuiltinToolRuntimeOptions {
  /** Snapshot of the reading context captured when the chat turn began so background turns stay bound to their paper even if the user switches tabs/collections. */
  pinnedContext?: ReadingContextSnapshot;
  /** Target LLM provider base URL for enforcing Local-Only Privacy Guardrails on tool reads (FR-14.2). */
  providerBaseUrl?: string;
  /** Per-operation approval policy overriding persisted user preferences when provided. */
  agentApprovalPolicy?: Partial<AgentApprovalPolicyConfig>;
  onEvidenceDiscovered?: (sources: Omit<EvidenceSource, "sourceId">[]) => void;
  onProposalCreated?: (proposal: ApprovalProposal) => void;
  /**
   * Pauses the active tool turn while an inline Approval Card awaits user Approve / Reject
   * (or stream abort), returning the settled proposal so the agent immediately receives the
   * real execution outcome and continues automatically without manual "continue".
   */
  onAwaitProposalApproval?: (proposal: ApprovalProposal) => Promise<ApprovalProposal | null>;
  /** Pauses the active tool turn to present interactive clarification questions in chat and awaits the user's selections. */
  onRequestClarification?: (input: {
    title: string;
    questions: ClarificationQuestion[];
  }) => Promise<{
    id: string;
    status: "answered" | "skipped" | "cancelled";
    answers: ClarificationAnswer[];
  }>;
  /** Called after an auto-approved operation commits directly to Zotero so host UI context refreshes. */
  onLibraryMutated?: () => void;
  onGenerateImage?: (args: {
    prompt: string;
    aspectRatio?: string;
    caption?: string;
  }) => Promise<{
    ok: boolean;
    model?: string;
    provider?: string;
    text?: string;
    revisedPrompt?: string;
    imageCount?: number;
    error?: string;
  }>;
}

type StagedProposalFinalStatus =
  | "auto_applied"
  | "approved_and_applied"
  | "rejected_by_user"
  | "pending_user_approval"
  | "cancelled";

function computeCommittedAppliedCount(proposal: ApprovalProposal): number {
  return proposal.kind === "create_annotations"
    ? (proposal.createdAnnotationKeys?.length ?? proposal.items.length)
    : (proposal.appliedCount ?? 1);
}

async function awaitUserDecisionForProposal(
  proposal: ApprovalProposal,
  options?: BuiltinToolRuntimeOptions,
  autoApplyError?: string,
): Promise<{
  proposal: ApprovalProposal;
  status: StagedProposalFinalStatus;
  autoApplied: boolean;
  wasInteractiveHumanStep: boolean;
  appliedCount: number;
  autoApplyError?: string;
}> {
  if (!options?.onAwaitProposalApproval) {
    return {
      proposal,
      status: "pending_user_approval",
      autoApplied: false,
      wasInteractiveHumanStep: false,
      appliedCount: 0,
      ...(autoApplyError ? { autoApplyError } : {}),
    };
  }
  const decided = await options.onAwaitProposalApproval(proposal);
  if (decided && decided.status === "committed") {
    return {
      proposal: decided,
      status: "approved_and_applied",
      autoApplied: false,
      wasInteractiveHumanStep: true,
      appliedCount: computeCommittedAppliedCount(decided),
      ...(autoApplyError ? { autoApplyError } : {}),
    };
  }
  if (decided && decided.status === "rejected") {
    return {
      proposal: decided,
      status: "rejected_by_user",
      autoApplied: false,
      wasInteractiveHumanStep: true,
      appliedCount: 0,
      ...(autoApplyError ? { autoApplyError } : {}),
    };
  }
  return {
    proposal: decided ?? proposal,
    status: "cancelled",
    autoApplied: false,
    wasInteractiveHumanStep: false,
    appliedCount: 0,
    ...(autoApplyError ? { autoApplyError } : {}),
  };
}

async function finalizeStagedProposal(
  proposal: ApprovalProposal,
  operation: AgentApprovalOperation,
  libraryId: number,
  options?: BuiltinToolRuntimeOptions,
): Promise<{
  proposal: ApprovalProposal;
  status: StagedProposalFinalStatus;
  autoApplied: boolean;
  wasInteractiveHumanStep: boolean;
  appliedCount: number;
  autoApplyError?: string;
}> {
  const effectivePolicy =
    options?.agentApprovalPolicy ??
    parseAgentApprovalPolicyPref(getPref<string>("agentApprovalPolicy", ""));

  if (!shouldAutoExecuteOperation(effectivePolicy, operation)) {
    options?.onProposalCreated?.(proposal);
    return awaitUserDecisionForProposal(proposal, options);
  }

  options?.onProposalCreated?.({
    ...proposal,
    status: "applying",
    autoApplied: true,
    updatedAt: Date.now(),
  });

  try {
    const committed = await libraryMutationManager.commitProposal(proposal.id, {
      libraryID: libraryId,
      fallbackProposal: proposal,
      onProgress: (progressProposal) => {
        options?.onProposalCreated?.({ ...progressProposal, autoApplied: true });
      },
    });
    if (committed && committed.status === "committed") {
      const finalCommitted: ApprovalProposal = {
        ...committed,
        autoApplied: true,
        updatedAt: Date.now(),
      };
      options?.onProposalCreated?.(finalCommitted);
      options?.onLibraryMutated?.();
      return {
        proposal: finalCommitted,
        status: "auto_applied",
        autoApplied: true,
        wasInteractiveHumanStep: false,
        appliedCount: computeCommittedAppliedCount(finalCommitted),
      };
    }
    const errMsg = committed?.error || "Failed to auto-apply changes to Zotero.";
    const fallbackPending: ApprovalProposal = {
      ...(committed ?? proposal),
      status: "pending",
      autoApplied: false,
      applyingProgress: undefined,
      error: errMsg,
      updatedAt: Date.now(),
    };
    options?.onProposalCreated?.(fallbackPending);
    return awaitUserDecisionForProposal(fallbackPending, options, errMsg);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const fallbackPending: ApprovalProposal = {
      ...proposal,
      status: "pending",
      autoApplied: false,
      applyingProgress: undefined,
      error: errMsg,
      updatedAt: Date.now(),
    };
    options?.onProposalCreated?.(fallbackPending);
    return awaitUserDecisionForProposal(fallbackPending, options, errMsg);
  }
}

const PRIVACY_TOOL_BLOCK_MESSAGE =
  "Blocked by Local-Only Privacy Guardrail: this item matches a protected tag or collection and cannot be sent to a cloud LLM. Switch to a local provider (e.g., Ollama or LM Studio) to access it.";

function summarizeReadToolOutput(result: ToolResult): string {
  const raw = (result.content ?? "").trim();
  if (!raw) {
    return result.images?.length ? `Loaded ${result.images.length} page image(s).` : "Completed.";
  }
  return raw.length > 500 ? `${raw.slice(0, 500)}…` : raw;
}

export async function executeBuiltinZoteroTool(
  win: Window,
  call: ToolCall,
  options?: BuiltinToolRuntimeOptions,
): Promise<ToolResult> {
  if (call.name === "ask_user_questions") {
    const parsed = parseClarificationToolArgs(call.parsedArguments);
    if (!parsed.ok) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: parsed.error }),
        isError: true,
      };
    }
    if (!options?.onRequestClarification) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          error:
            "Interactive clarification UI is unavailable in this context. Ask the user directly in your text reply.",
        }),
        isError: true,
      };
    }
    const resolution = await options.onRequestClarification({
      title: parsed.title,
      questions: parsed.questions,
    });
    return {
      toolCallId: call.id,
      name: call.name,
      wasInteractiveHumanStep:
        resolution.status === "answered" || resolution.status === "skipped",
      content: formatClarificationToolResult(
        {
          id: resolution.id,
          title: parsed.title,
          questions: parsed.questions,
        },
        {
          status: resolution.status,
          answers: resolution.answers,
        },
      ),
    };
  }

  const readOp = getBuiltinReadOperationForTool(call.name, call.parsedArguments);
  if (readOp) {
    const effectivePolicy =
      options?.agentApprovalPolicy ??
      parseAgentApprovalPolicyPref(getPref<string>("agentApprovalPolicy", ""));
    if (!shouldAutoExecuteOperation(effectivePolicy, readOp)) {
      const toolDef =
        call.name === GENERATE_IMAGE_TOOL.name
          ? GENERATE_IMAGE_TOOL
          : BUILTIN_ZOTERO_TOOLS.find((t) => t.name === call.name);
      const proposal = libraryMutationManager.proposeReadToolCall({
        operation: readOp,
        toolName: call.name,
        description: toolDef?.description,
        argumentsJson: call.argumentsJson,
        parsedArguments: call.parsedArguments,
      });
      options?.onProposalCreated?.(proposal);
      const decision = await awaitUserDecisionForProposal(proposal, options);
      if (decision.status === "pending_user_approval") {
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({
            status: "pending_user_approval",
            proposalId: proposal.id,
            toolName: call.name,
            category: "read",
            operation: readOp,
            note: `Read action "${call.name}" requires user approval under the current Read permissions setting. An inline Approval Card has been presented to the user.`,
          }),
        };
      }
      if (decision.status === "rejected_by_user") {
        return {
          toolCallId: call.id,
          name: call.name,
          wasInteractiveHumanStep: true,
          content: JSON.stringify({
            status: "rejected_by_user",
            proposalId: decision.proposal.id,
            toolName: call.name,
            category: "read",
            operation: readOp,
            note: `The user declined read action "${call.name}". Do not retry it without asking; acknowledge the decision or continue without this data.`,
          }),
        };
      }
      if (decision.status === "cancelled") {
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({
            status: "cancelled",
            proposalId: proposal.id,
            toolName: call.name,
            category: "read",
            operation: readOp,
            note: `Approval for read action "${call.name}" was cancelled before execution.`,
          }),
        };
      }
      const res = await runBuiltinZoteroToolBody(win, call, options);
      const updated = libraryMutationManager.recordReadToolResult(
        decision.proposal.id,
        summarizeReadToolOutput(res),
        res.isError,
      );
      if (updated) {
        options?.onProposalCreated?.(updated);
      }
      return {
        ...res,
        wasInteractiveHumanStep: true,
      };
    }
  }

  return runBuiltinZoteroToolBody(win, call, options);
}

async function runBuiltinZoteroToolBody(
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

  if (call.name === "generate_image") {
    const args = call.parsedArguments ?? {};
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    const aspectRatio =
      typeof args.aspectRatio === "string" ? args.aspectRatio.trim() : undefined;
    const caption = typeof args.caption === "string" ? args.caption.trim() : undefined;
    if (!prompt) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "Missing required `prompt` argument for generate_image." }),
        isError: true,
      };
    }
    if (!options?.onGenerateImage) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          error:
            "No Image Generation model is currently configured. Assign an image-generation model in Prism Settings → Model Routing.",
        }),
        isError: true,
      };
    }
    const genRes = await options.onGenerateImage({ prompt, aspectRatio, caption });
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify(
        genRes.ok
          ? {
              status: "generated",
              imageCount: genRes.imageCount ?? 1,
              provider: genRes.provider,
              model: genRes.model,
              ...(genRes.revisedPrompt ? { revisedPrompt: genRes.revisedPrompt } : {}),
              ...(genRes.text ? { modelNote: genRes.text } : {}),
              note: `The generated image has already been rendered inline in the user's chat bubble. Briefly summarize or explain it and explicitly state that it was generated using ${genRes.model ?? "the configured image model"}${genRes.provider ? ` (${genRes.provider})` : ""}, without attempting to embed raw base64 or fake markdown image links.`,
            }
          : { error: genRes.error ?? "Image generation failed." },
      ),
      isError: !genRes.ok,
    };
  }

  if (call.name === "get_active_paper_metadata") {
    const targetKey =
      typeof call.parsedArguments.itemKey === "string" && call.parsedArguments.itemKey.trim()
        ? call.parsedArguments.itemKey.trim()
        : context.itemKey;
    if (!targetKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: "No active paper selected or open in Zotero." }),
      };
    }
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, targetKey);
    if (!item || item.deleted) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: `Paper item "${targetKey}" not found in library.` }),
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
    const venueField = getVenueFieldForItemType(item.itemType);
    const allCols = getLibraryCollectionsWithPaths(item.libraryID || libraryId);
    const colById = new Map(allCols.map((c) => [c.id, c]));
    const itemCollections = (item.getCollections?.() ?? [])
      .map((cid) => {
        const matched = colById.get(cid);
        if (matched) {
          return { key: matched.key, name: matched.name, path: matched.path };
        }
        const raw = Zotero.Collections.get(cid);
        if (raw && typeof raw === "object" && !raw.deleted) {
          return { key: raw.key, name: raw.name, path: raw.name };
        }
        return null;
      })
      .filter((c): c is { key: string; name: string; path: string } => Boolean(c));

    const venueValue =
      safeReadZoteroField(item, venueField) ||
      safeReadZoteroField(item, "publicationTitle") ||
      safeReadZoteroField(item, "proceedingsTitle") ||
      safeReadZoteroField(item, "conferenceName") ||
      safeReadZoteroField(item, "repository");

    const payload = {
      itemKey: item.key,
      libraryID: item.libraryID || libraryId,
      itemType: item.itemType,
      title: safeReadZoteroField(item, "title"),
      authorYear: formatAuthorYear(item),
      creators: (item.getCreators?.() ?? []).map((c) =>
        [c.firstName, c.lastName].filter(Boolean).join(" ").trim(),
      ),
      date: safeReadZoteroField(item, "date"),
      venueField,
      venue: venueValue,
      publicationTitle: safeReadZoteroField(item, "publicationTitle"),
      ...(safeReadZoteroField(item, "proceedingsTitle")
        ? { proceedingsTitle: safeReadZoteroField(item, "proceedingsTitle") }
        : {}),
      ...(safeReadZoteroField(item, "conferenceName")
        ? { conferenceName: safeReadZoteroField(item, "conferenceName") }
        : {}),
      ...(safeReadZoteroField(item, "repository")
        ? { repository: safeReadZoteroField(item, "repository") }
        : {}),
      DOI: safeReadZoteroField(item, "DOI"),
      url: safeReadZoteroField(item, "url"),
      ...(safeReadZoteroField(item, "volume") ? { volume: safeReadZoteroField(item, "volume") } : {}),
      ...(safeReadZoteroField(item, "issue") ? { issue: safeReadZoteroField(item, "issue") } : {}),
      ...(safeReadZoteroField(item, "pages") ? { pages: safeReadZoteroField(item, "pages") } : {}),
      ...(safeReadZoteroField(item, "publisher")
        ? { publisher: safeReadZoteroField(item, "publisher") }
        : {}),
      abstract: safeReadZoteroField(item, "abstractNote"),
      tags: (item.getTags?.() ?? [])
        .map((t) => t.tag)
        .filter((t) => Boolean(t) && !t.startsWith("_ai_")),
      collections: itemCollections,
      ...(targetKey === context.itemKey
        ? { currentPage: context.currentPage, totalPages: context.totalPages }
        : {}),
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

    const startPage = parsePositiveIntArg(call.parsedArguments.startPage);
    const endPage = parsePositiveIntArg(call.parsedArguments.endPage);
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
        citationReminder: `Cite claims from these pages inline as [1], [2], ... and include them in the hidden <!--prism-citations [...] --> JSON at the end with itemKey="${bundle.itemKey}"${bundle.authorYear ? `, authorYear="${bundle.authorYear}"` : ""}, pageNumber, and a 10-35 word verbatim quoteSnippet.`,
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
      const allCols = getLibraryCollectionsWithPaths(libraryId);
      let rawCol = Zotero.Collections.getByLibraryAndKey(libraryId, collectionKey);
      if (!rawCol || typeof rawCol !== "object") {
        const { matched } = resolveCollectionReferences([collectionKey], allCols);
        if (matched[0]?.key) {
          rawCol = Zotero.Collections.getByLibraryAndKey(libraryId, matched[0].key);
        }
      }
      if (rawCol && typeof rawCol === "object") {
        const descendantKeys = getDescendantCollectionKeys(rawCol.key, allCols);
        const byItemKey = new Map<string, Zotero.Item>();
        for (const ck of descendantKeys) {
          const targetCol = Zotero.Collections.getByLibraryAndKey(libraryId, ck);
          if (!targetCol || typeof targetCol !== "object") continue;
          for (const it of targetCol.getChildItems?.(false) ?? []) {
            if (it && !it.deleted && !byItemKey.has(it.key)) {
              byItemKey.set(it.key, it);
            }
          }
        }
        pool = Array.from(byItemKey.values());
      } else {
        pool = [];
      }
    } else if (tag) {
      const search = new Zotero.Search({ libraryID: libraryId });
      search.addCondition("tag", "is", tag);
      search.addCondition("deleted", "false");
      const ids = await search.search();
      pool = await hydrateItemsByIdsLocal(ids);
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

    const scored: Array<{ item: Zotero.Item; score: number }> = [];
    let scannedPool = 0;
    for (const it of pool) {
      if (
        !it ||
        it.deleted ||
        !it.isRegularItem?.() ||
        isInternalItem(it) ||
        isItemProtected(it)
      ) {
        continue;
      }
      const title = String(it.getField?.("title") ?? "");
      const abs = String(it.getField?.("abstractNote") ?? "");
      const ay = formatAuthorYear(it) ?? "";
      const tags = (it.getTags?.() ?? []).map((t) => t.tag).join(" ");
      const titleLower = title.toLowerCase();
      const hay = `${titleLower} ${ay} ${tags} ${abs}`.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (titleLower.includes(t)) score += 3;
        else if (hay.includes(t)) score += 1;
      }
      if (terms.length === 0 || score > 0) {
        scored.push({ item: it, score });
      }
      scannedPool += 1;
      if (scannedPool % 150 === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    const ranked = scored.sort((a, b) => b.score - a.score).slice(0, limit);

    const discoveredEvidence: Omit<EvidenceSource, "sourceId">[] = [];
    const results = [];
    for (const entry of ranked) {
      const bundle = await extractPaperBundle(win, entry.item, undefined, undefined, {
        skipPdf2Md: true,
        maxPages: 12,
      });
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
    const loadable = item as Zotero.Item & { loadDataType?: (type: string) => Promise<void> };
    if (typeof loadable.loadDataType === "function") {
      await loadable.loadDataType("childItems").catch(() => {});
    }
    const noteIds = (item.getNotes?.(false) ?? []).slice(0, maxNotes);
    const hydratedNotes = await hydrateItemsByIdsLocal(noteIds);
    const notes = hydratedNotes
      .filter((n) => {
        if (!n || n.deleted || isInternalItem(n)) return false;
        return !String(n.getNote?.() ?? "").includes('data-prism-chat-store="1"');
      })
      .map((n) => {
        const html = String(n.getNote?.() ?? "");
        const text = stripHtml(html).slice(0, 4000);
        const title =
          String((n as unknown as { getNoteTitle?: () => string }).getNoteTitle?.() ?? "").trim() ||
          text.slice(0, 80) ||
          "Untitled Note";
        return {
          noteKey: n.key,
          key: n.key,
          title,
          tags: (n.getTags?.() ?? [])
            .map((t) => t.tag)
            .filter((t) => Boolean(t) && !t.startsWith("_ai_")),
          text,
        };
      });
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({ count: notes.length, notes }),
    };
  }

  if (call.name === "get_paper_annotations") {
    const requestedItemKey =
      typeof call.parsedArguments.itemKey === "string" && call.parsedArguments.itemKey.trim()
        ? call.parsedArguments.itemKey.trim()
        : undefined;
    const targetItemKey = requestedItemKey || context.itemKey || undefined;
    const targetAttachmentKey =
      !requestedItemKey || requestedItemKey === context.itemKey
        ? (context.attachmentKey ?? undefined)
        : undefined;
    if (!targetItemKey && !targetAttachmentKey) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          annotations: [],
          message: "No active paper or itemKey provided.",
        }),
      };
    }
    if (await isItemKeyProtected(targetItemKey ?? targetAttachmentKey)) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
      };
    }
    const maxAnn = Math.min(80, Math.max(1, Number(call.parsedArguments.maxAnnotations) || 30));
    const { results } = await annotationManager.searchPaperAnnotations(
      win,
      {
        itemKey: targetItemKey,
        attachmentKey: targetAttachmentKey,
        libraryID: libraryId,
        limit: maxAnn,
      },
      libraryId,
    );
    const annotations = results.slice(0, maxAnn).map((ann) => ({
      key: ann.annotationKey,
      type: ann.annotationType,
      color: ann.colorName,
      colorHex: ann.color,
      pageNumber: ann.pageNumber,
      pageLabel: String(ann.pageNumber),
      text: ann.text,
      comment: ann.comment,
      tags: ann.tags,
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
    if (await isItemKeyProtected(targetKey)) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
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
    const finalized = await finalizeStagedProposal(
      proposed.proposal,
      "create_annotations",
      libraryId,
      options,
    );
    const applied =
      finalized.status === "auto_applied" || finalized.status === "approved_and_applied";
    const skippedCount = applied
      ? Math.max(0, proposed.proposal.items.length - finalized.appliedCount)
      : 0;
    return {
      toolCallId: call.id,
      name: call.name,
      ...(finalized.wasInteractiveHumanStep ? { wasInteractiveHumanStep: true } : {}),
      content: JSON.stringify({
        status: finalized.status,
        proposalId: finalized.proposal.id,
        proposedCount: proposed.proposal.items.length,
        ...(applied ? { appliedCount: finalized.appliedCount } : {}),
        ...(skippedCount > 0 ? { skippedCount } : {}),
        ...(finalized.autoApplyError ? { autoApplyError: finalized.autoApplyError } : {}),
        exactMatchedCount,
        fallbackCount,
        note:
          finalized.status === "auto_applied"
            ? `Auto-applied ${finalized.appliedCount} PDF annotation(s) directly to Zotero per the user's Agent Approval settings (${exactMatchedCount}/${proposed.proposal.items.length} exact PDF text matches). An inline card with one-click Undo is shown to the user.`
            : finalized.status === "approved_and_applied"
              ? `User approved and applied ${finalized.appliedCount} PDF annotation(s) to Zotero (${exactMatchedCount}/${proposed.proposal.items.length} exact PDF text matches). Continue your workflow or confirm concisely.`
              : finalized.status === "rejected_by_user"
                ? "The user rejected the annotation proposal; no annotations were written to Zotero."
                : finalized.status === "cancelled"
                  ? "Annotation approval was cancelled before applying."
                  : fallbackCount > 0
                    ? `An inline Approval Card has been shown to the user (${exactMatchedCount}/${proposed.proposal.items.length} exact PDF text matches; ${fallbackCount} fell back to page anchors because the quote did not verbatim-match the PDF text layer). Nothing has been written to Zotero yet—inform the user they can review, approve, or undo the batch directly in the card.`
                    : "An inline Approval Card has been shown to the user. Nothing has been written to Zotero yet—inform the user they can review, approve, or undo the batch directly in the card.",
      }),
    };
  }

  if (call.name === "search_annotations") {
    const rawType = typeof call.parsedArguments.annotationType === "string"
      ? call.parsedArguments.annotationType
      : "all";
    const { results: rawResults } = await annotationManager.searchLibraryAnnotations(
      {
        text: typeof call.parsedArguments.text === "string" ? call.parsedArguments.text : undefined,
        comment:
          typeof call.parsedArguments.comment === "string"
            ? call.parsedArguments.comment
            : undefined,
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
      },
      libraryId,
    );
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
    const rawHits = await searchStructuredLibrary(
      win,
      {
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
      },
      libraryId,
    );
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

    const rawHits = await searchStructuredLibrary(
      win,
      {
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
      },
      libraryId,
    );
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

    const rawCollectionRef =
      typeof call.parsedArguments.collectionKey === "string"
        ? call.parsedArguments.collectionKey.trim()
        : "";
    let resolvedCollectionKey = rawCollectionRef || undefined;
    let resolvedCollectionKeys: string[] | undefined;
    if (rawCollectionRef) {
      const cols = getLibraryCollectionsWithPaths(libraryId);
      const { matched } = resolveCollectionReferences([rawCollectionRef], cols);
      if (matched[0]?.key) {
        resolvedCollectionKey = matched[0].key;
        resolvedCollectionKeys = getDescendantCollectionKeys(matched[0].key, cols);
      }
    }

    const res = await semanticIndexManager.hybridSearch(query, {
      tier: rawTier,
      collectionKey: resolvedCollectionKey,
      collectionKeys: resolvedCollectionKeys,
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
    const taxonomy = await libraryMutationManager.getLibraryTaxonomy(libraryId);
    const controlledTaxonomy = tagTaxonomyManager.loadConfig();
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        ...taxonomy,
        ...(controlledTaxonomy.facets.length > 0 ? { controlledTaxonomy } : {}),
      }),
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

    if (itemKeys && itemKeys.length === 1 && (await isItemKeyProtected(itemKeys[0]))) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
      };
    }

    const report = await libraryMutationManager.inspectMetadataIssues({
      itemKeys,
      collectionKey,
      lookupExternal: Boolean(call.parsedArguments.lookupExternal),
      limit: Number(call.parsedArguments.limit) || 10,
      libraryID: libraryId,
      excludeItemPredicate: isItemProtected,
    });
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({ count: report.length, items: report }),
    };
  }

  if (call.name === "update_metadata") {
    const args = call.parsedArguments ?? {};
    type RawUpdateSpec = {
      itemKey?: string;
      fields?: Record<string, unknown>;
      authors?: string[];
      itemType?: string;
      autoLookupExternal?: boolean;
      overwriteExisting?: boolean;
    };
    const rawUpdates: RawUpdateSpec[] = Array.isArray(args.updates)
      ? (args.updates as RawUpdateSpec[])
      : args.fields || args.authors || args.itemType || args.autoLookupExternal
        ? [
            {
              itemKey: typeof args.itemKey === "string" ? args.itemKey : undefined,
              fields:
                args.fields && typeof args.fields === "object"
                  ? (args.fields as Record<string, unknown>)
                  : undefined,
              authors: normalizeStringArrayArg(args.authors),
              itemType: typeof args.itemType === "string" ? args.itemType : undefined,
              autoLookupExternal: Boolean(args.autoLookupExternal),
              overwriteExisting:
                typeof args.overwriteExisting === "boolean" ? args.overwriteExisting : undefined,
            },
          ]
        : [];
    const normalizedUpdates = rawUpdates
      .map((u) => ({
        itemKey: (typeof u.itemKey === "string" && u.itemKey.trim()) || context.itemKey || "",
        fields: u.fields,
        authors: normalizeStringArrayArg(u.authors),
        itemType: typeof u.itemType === "string" ? u.itemType : undefined,
        autoLookupExternal: u.autoLookupExternal,
        overwriteExisting: u.overwriteExisting,
      }))
      .filter((u) => Boolean(u.itemKey));

    for (const u of normalizedUpdates) {
      if (await isItemKeyProtected(u.itemKey)) {
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
          isError: true,
        };
      }
    }

    const proposed = await libraryMutationManager.proposeUpdateMetadata({
      summary: typeof args.summary === "string" ? args.summary : undefined,
      libraryID: libraryId,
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
    const finalized = await finalizeStagedProposal(
      proposed.proposal,
      "update_metadata",
      libraryId,
      options,
    );
    const applied =
      finalized.status === "auto_applied" || finalized.status === "approved_and_applied";
    const metaDiffs = finalized.proposal.metadataDiffs ?? [];
    const appliedItemKeys = applied
      ? metaDiffs.filter((d) => d.selected !== false).map((d) => d.itemKey)
      : [];
    const skippedItemKeys = applied
      ? metaDiffs.filter((d) => d.selected === false).map((d) => d.itemKey)
      : [];
    return {
      toolCallId: call.id,
      name: call.name,
      ...(finalized.wasInteractiveHumanStep ? { wasInteractiveHumanStep: true } : {}),
      content: JSON.stringify({
        status: finalized.status,
        proposalId: finalized.proposal.id,
        affectedItems: metaDiffs.length,
        ...(applied ? { appliedCount: finalized.appliedCount } : {}),
        ...(appliedItemKeys.length > 0 ? { appliedItemKeys } : {}),
        ...(skippedItemKeys.length > 0 ? { skippedItemKeys } : {}),
        ...(finalized.autoApplyError ? { autoApplyError: finalized.autoApplyError } : {}),
        ...(proposed.skippedUnsupportedFields?.length
          ? { skippedUnsupportedFields: proposed.skippedUnsupportedFields }
          : {}),
        note:
          finalized.status === "auto_applied"
            ? `Auto-applied metadata updates to ${finalized.appliedCount} item(s) in Zotero per the user's Agent Approval settings. An inline summary card with one-click Undo is shown to the user.`
            : finalized.status === "approved_and_applied"
              ? `User approved and applied metadata updates to ${finalized.appliedCount} item(s) in Zotero. Continue your workflow or confirm concisely.`
              : finalized.status === "rejected_by_user"
                ? "The user rejected the metadata update proposal; no fields were modified."
                : finalized.status === "cancelled"
                  ? "Metadata update approval was cancelled before applying."
                  : "An inline Metadata Diff Approval Card has been shown to the user. Nothing has been modified yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "manage_tags") {
    const args = call.parsedArguments ?? {};
    type RawTagChange = {
      itemKey?: string;
      addTags?: unknown;
      removeTags?: unknown;
      reason?: string;
    };
    const rawChanges: RawTagChange[] = Array.isArray(args.changes)
      ? (args.changes as RawTagChange[])
      : args.addTags || args.removeTags
        ? [
            {
              itemKey: typeof args.itemKey === "string" ? args.itemKey : undefined,
              addTags: args.addTags,
              removeTags: args.removeTags,
              reason: typeof args.reason === "string" ? args.reason : undefined,
            },
          ]
        : [];
    const normalized = rawChanges
      .map((c) => ({
        itemKey: (typeof c.itemKey === "string" && c.itemKey.trim()) || context.itemKey || "",
        addTags: normalizeStringArrayArg(c.addTags),
        removeTags: normalizeStringArrayArg(c.removeTags),
        reason: typeof c.reason === "string" ? c.reason : undefined,
      }))
      .filter((c) => Boolean(c.itemKey));

    for (const c of normalized) {
      if (await isItemKeyProtected(c.itemKey)) {
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
          isError: true,
        };
      }
    }

    const proposed = await libraryMutationManager.proposeManageTags({
      summary: typeof args.summary === "string" ? args.summary : undefined,
      libraryID: libraryId,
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
    const finalized = await finalizeStagedProposal(
      proposed.proposal,
      "manage_tags",
      libraryId,
      options,
    );
    const applied =
      finalized.status === "auto_applied" || finalized.status === "approved_and_applied";
    const tagDiffs = finalized.proposal.tagDiffs ?? [];
    const appliedItemKeys = applied
      ? tagDiffs.filter((d) => d.selected !== false).map((d) => d.itemKey)
      : [];
    const skippedItemKeys = applied
      ? tagDiffs.filter((d) => d.selected === false).map((d) => d.itemKey)
      : [];
    return {
      toolCallId: call.id,
      name: call.name,
      ...(finalized.wasInteractiveHumanStep ? { wasInteractiveHumanStep: true } : {}),
      content: JSON.stringify({
        status: finalized.status,
        proposalId: finalized.proposal.id,
        affectedItems: tagDiffs.length,
        ...(applied ? { appliedCount: finalized.appliedCount } : {}),
        ...(appliedItemKeys.length > 0 ? { appliedItemKeys } : {}),
        ...(skippedItemKeys.length > 0 ? { skippedItemKeys } : {}),
        ...(finalized.autoApplyError ? { autoApplyError: finalized.autoApplyError } : {}),
        note:
          finalized.status === "auto_applied"
            ? `Auto-applied tag updates to ${finalized.appliedCount} item(s) in Zotero per the user's Agent Approval settings. An inline summary card with one-click Undo is shown to the user.`
            : finalized.status === "approved_and_applied"
              ? `User approved and applied tag updates to ${finalized.appliedCount} item(s) in Zotero. Continue your workflow or confirm concisely.`
              : finalized.status === "rejected_by_user"
                ? "The user rejected the tag update proposal; no tags were modified."
                : finalized.status === "cancelled"
                  ? "Tag update approval was cancelled before applying."
                  : "An inline Tag Approval Card has been shown to the user. Nothing has been modified yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "assign_collections") {
    const args = call.parsedArguments ?? {};
    type RawAssignment = {
      itemKey?: string;
      addCollections?: unknown;
      removeCollections?: unknown;
      createIfMissing?: boolean;
      reason?: string;
    };
    const rawAssignments: RawAssignment[] = Array.isArray(args.assignments)
      ? (args.assignments as RawAssignment[])
      : args.addCollections || args.removeCollections
        ? [
            {
              itemKey: typeof args.itemKey === "string" ? args.itemKey : undefined,
              addCollections: args.addCollections,
              removeCollections: args.removeCollections,
              createIfMissing: Boolean(args.createIfMissing),
              reason: typeof args.reason === "string" ? args.reason : undefined,
            },
          ]
        : [];
    const normalized = rawAssignments
      .map((a) => ({
        itemKey: (typeof a.itemKey === "string" && a.itemKey.trim()) || context.itemKey || "",
        addCollections: normalizeStringArrayArg(a.addCollections),
        removeCollections: normalizeStringArrayArg(a.removeCollections),
        createIfMissing:
          typeof a.createIfMissing === "boolean" ? a.createIfMissing : undefined,
        reason: typeof a.reason === "string" ? a.reason : undefined,
      }))
      .filter((a) => Boolean(a.itemKey));

    for (const a of normalized) {
      if (await isItemKeyProtected(a.itemKey)) {
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
          isError: true,
        };
      }
    }

    const proposed = await libraryMutationManager.proposeAssignCollections({
      summary: typeof args.summary === "string" ? args.summary : undefined,
      libraryID: libraryId,
      createIfMissing: Boolean(args.createIfMissing),
      assignments: normalized,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({
          error: proposed.error ?? "Failed to create collection assignment proposal.",
          ...(proposed.unresolvedCollections?.length
            ? { unresolvedCollections: proposed.unresolvedCollections }
            : {}),
        }),
        isError: true,
      };
    }
    const finalized = await finalizeStagedProposal(
      proposed.proposal,
      "assign_collections",
      libraryId,
      options,
    );
    const applied =
      finalized.status === "auto_applied" || finalized.status === "approved_and_applied";
    const colDiffs = finalized.proposal.collectionDiffs ?? [];
    const appliedItemKeys = applied
      ? colDiffs.filter((d) => d.selected !== false).map((d) => d.itemKey)
      : [];
    const skippedItemKeys = applied
      ? colDiffs.filter((d) => d.selected === false).map((d) => d.itemKey)
      : [];
    return {
      toolCallId: call.id,
      name: call.name,
      ...(finalized.wasInteractiveHumanStep ? { wasInteractiveHumanStep: true } : {}),
      content: JSON.stringify({
        status: finalized.status,
        proposalId: finalized.proposal.id,
        affectedItems: colDiffs.length,
        ...(applied ? { appliedCount: finalized.appliedCount } : {}),
        ...(appliedItemKeys.length > 0 ? { appliedItemKeys } : {}),
        ...(skippedItemKeys.length > 0 ? { skippedItemKeys } : {}),
        ...(finalized.autoApplyError ? { autoApplyError: finalized.autoApplyError } : {}),
        ...(proposed.unresolvedCollections?.length
          ? { unresolvedCollections: proposed.unresolvedCollections }
          : {}),
        note:
          finalized.status === "auto_applied"
            ? `Auto-applied collection assignments to ${finalized.appliedCount} item(s) in Zotero per the user's Agent Approval settings. An inline summary card with one-click Undo is shown to the user.`
            : finalized.status === "approved_and_applied"
              ? `User approved and applied collection assignments to ${finalized.appliedCount} item(s) in Zotero. Continue your workflow or confirm concisely.`
              : finalized.status === "rejected_by_user"
                ? "The user rejected the collection assignment proposal; no collections were changed."
                : finalized.status === "cancelled"
                  ? "Collection assignment approval was cancelled before applying."
                  : "An inline Collection Assignment Approval Card has been shown to the user. Nothing has been modified yet until the user clicks Approve.",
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
    if (parentItemKey && (await isItemKeyProtected(parentItemKey))) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
        isError: true,
      };
    }
    const proposed = await libraryMutationManager.proposeCreateNote({
      title: String(call.parsedArguments.title ?? "Prism Note"),
      markdown: String(call.parsedArguments.markdown ?? ""),
      parentItemKey,
      standalone,
      tags: normalizeStringArrayArg(call.parsedArguments.tags),
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
      libraryID: libraryId,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create note proposal." }),
        isError: true,
      };
    }
    const finalized = await finalizeStagedProposal(
      proposed.proposal,
      "create_note",
      libraryId,
      options,
    );
    const applied =
      finalized.status === "auto_applied" || finalized.status === "approved_and_applied";
    const createdNoteKey =
      applied && finalized.proposal.undoSnapshot?.kind === "create_note"
        ? finalized.proposal.undoSnapshot.createdNoteKey
        : undefined;
    return {
      toolCallId: call.id,
      name: call.name,
      ...(finalized.wasInteractiveHumanStep ? { wasInteractiveHumanStep: true } : {}),
      content: JSON.stringify({
        status: finalized.status,
        proposalId: finalized.proposal.id,
        standalone: finalized.proposal.noteCreate?.standalone,
        ...(applied ? { appliedCount: finalized.appliedCount } : {}),
        ...(createdNoteKey ? { createdNoteKey } : {}),
        ...(finalized.autoApplyError ? { autoApplyError: finalized.autoApplyError } : {}),
        note:
          finalized.status === "auto_applied"
            ? "Auto-created the Zotero note per the user's Agent Approval settings. An inline summary card with one-click Undo is shown to the user."
            : finalized.status === "approved_and_applied"
              ? "User approved and created the Zotero note. Continue your workflow or confirm concisely."
              : finalized.status === "rejected_by_user"
                ? "The user rejected creating the note; nothing was written to Zotero."
                : finalized.status === "cancelled"
                  ? "Create note approval was cancelled before applying."
                  : "An inline Create Note Approval Card has been shown to the user. Nothing has been written yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "read_note_content") {
    const noteKey = String(call.parsedArguments.noteKey ?? "").trim();
    const note = noteKey ? await libraryMutationManager.readNoteByKey(noteKey, libraryId) : null;
    if (!note) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: `Note "${noteKey}" not found.` }),
        isError: true,
      };
    }
    if (
      (await isItemKeyProtected(note.noteKey)) ||
      (note.parentItemKey && (await isItemKeyProtected(note.parentItemKey)))
    ) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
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
    const occurrenceIndex = parseEditNoteOccurrenceIndex(call.parsedArguments.occurrenceIndex);
    const targetNoteKey = String(call.parsedArguments.noteKey ?? "").trim();
    if (enforceCloudPrivacy && targetNoteKey) {
      const noteInfo = await libraryMutationManager.readNoteByKey(targetNoteKey, libraryId);
      if (
        (await isItemKeyProtected(targetNoteKey)) ||
        (noteInfo?.parentItemKey && (await isItemKeyProtected(noteInfo.parentItemKey)))
      ) {
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
          isError: true,
        };
      }
    }

    const proposed = await libraryMutationManager.proposeEditNote({
      noteKey: targetNoteKey,
      findText: String(call.parsedArguments.findText ?? ""),
      replaceText: String(call.parsedArguments.replaceText ?? ""),
      occurrenceIndex,
      summary: typeof call.parsedArguments.summary === "string" ? call.parsedArguments.summary : undefined,
      libraryID: libraryId,
    });
    if (proposed.error || !proposed.proposal) {
      return {
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify({ error: proposed.error ?? "Failed to create note edit proposal." }),
        isError: true,
      };
    }
    const finalized = await finalizeStagedProposal(
      proposed.proposal,
      "edit_note",
      libraryId,
      options,
    );
    const applied =
      finalized.status === "auto_applied" || finalized.status === "approved_and_applied";
    return {
      toolCallId: call.id,
      name: call.name,
      ...(finalized.wasInteractiveHumanStep ? { wasInteractiveHumanStep: true } : {}),
      content: JSON.stringify({
        status: finalized.status,
        proposalId: finalized.proposal.id,
        matchCount: finalized.proposal.noteEdit?.occurrences.length ?? 0,
        ...(applied ? { appliedCount: finalized.appliedCount } : {}),
        ...(applied && finalized.proposal.noteEdit?.selectedOccurrenceIndex !== undefined
          ? { appliedOccurrenceIndex: finalized.proposal.noteEdit.selectedOccurrenceIndex }
          : {}),
        ...(finalized.autoApplyError ? { autoApplyError: finalized.autoApplyError } : {}),
        note:
          finalized.status === "auto_applied"
            ? "Auto-applied the note edit in Zotero per the user's Agent Approval settings. An inline diff card with one-click Undo is shown to the user."
            : finalized.status === "approved_and_applied"
              ? `User approved and applied the note edit (${finalized.appliedCount} replacement(s)). Continue your workflow or confirm concisely.`
              : finalized.status === "rejected_by_user"
                ? "The user rejected the note edit proposal; the note was not modified."
                : finalized.status === "cancelled"
                  ? "Note edit approval was cancelled before applying."
                  : "An inline Surgical Note Edit Diff Card has been shown to the user (with occurrence disambiguation if multiple matches exist). Nothing has been modified yet until the user clicks Approve.",
      }),
    };
  }

  if (call.name === "propose_import_paper") {
    const rawPapers = Array.isArray(call.parsedArguments.papers)
      ? (call.parsedArguments.papers as Array<{
          doi?: string;
          title?: string;
          authors?: string[];
          year?: number | string;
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
      libraryID: libraryId,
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
    const finalized = await finalizeStagedProposal(
      proposed.proposal,
      "import_paper",
      libraryId,
      options,
    );
    const applied =
      finalized.status === "auto_applied" || finalized.status === "approved_and_applied";
    const pdfReadyCount = (finalized.proposal.paperImports ?? []).filter(
      (p) => p.pdfImportStatus === "available" || p.pdfImportStatus === "attached",
    ).length;
    const importedPapers = applied
      ? (finalized.proposal.paperImports ?? [])
          .filter((p) => p.selected !== false && p.importedItemKey)
          .map((p) => ({
            title: p.title,
            itemKey: p.importedItemKey,
            ...(p.importedAttachmentKey ? { attachmentKey: p.importedAttachmentKey } : {}),
            ...(p.pdfImportStatus ? { pdfImportStatus: p.pdfImportStatus } : {}),
          }))
      : [];
    const skippedTitles = applied
      ? (finalized.proposal.paperImports ?? [])
          .filter((p) => p.selected === false)
          .map((p) => p.title)
      : [];
    return {
      toolCallId: call.id,
      name: call.name,
      ...(finalized.wasInteractiveHumanStep ? { wasInteractiveHumanStep: true } : {}),
      content: JSON.stringify({
        status: finalized.status,
        proposalId: finalized.proposal.id,
        paperCount: finalized.proposal.paperImports?.length ?? 0,
        ...(applied ? { appliedCount: finalized.appliedCount } : {}),
        ...(importedPapers.length > 0 ? { importedPapers } : {}),
        ...(skippedTitles.length > 0 ? { skippedTitles } : {}),
        ...(finalized.autoApplyError ? { autoApplyError: finalized.autoApplyError } : {}),
        pdfReadyCount,
        note:
          finalized.status === "auto_applied"
            ? `Auto-imported ${finalized.appliedCount} paper(s) into Zotero (with collection filing and open-access PDF attachment) per the user's Agent Approval settings. An inline summary card with one-click Undo is shown to the user.`
            : finalized.status === "approved_and_applied"
              ? `User approved and imported ${finalized.appliedCount} paper(s) into Zotero. Use the returned \`importedPapers\` item keys if further steps are requested, or confirm concisely.`
              : finalized.status === "rejected_by_user"
                ? "The user rejected the paper import proposal; nothing was added to Zotero."
                : finalized.status === "cancelled"
                  ? "Paper import approval was cancelled before importing."
                  : "An inline Paper Import Approval Card has been shown to the user (with proposed collections and automatic PDF download upon approval). Nothing has been added to Zotero yet until the user clicks Approve.",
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
    let configuredTargetTranslationLanguage: string | undefined;
    if (
      matched.id === "builtin-translate" ||
      matched.slug === "translate" ||
      matched.id === "builtin-polish" ||
      matched.slug === "polish"
    ) {
      const personaCfg = parseResearchPersonaPref(getPref<string>("researchPersona", ""));
      const resolvedLang = resolveTargetTranslationLanguage(personaCfg);
      if (!resolvedLang.isAuto && resolvedLang.promptLanguageName) {
        configuredTargetTranslationLanguage = resolvedLang.promptLanguageName;
      }
    }
    const personaCfgForSkill = parseResearchPersonaPref(getPref<string>("researchPersona", ""));
    const resolvedLocaleForSkill =
      personaCfgForSkill.responseLanguage === "custom" &&
      personaCfgForSkill.customResponseLanguage?.trim()
        ? personaCfgForSkill.customResponseLanguage.trim()
        : personaCfgForSkill.responseLanguage !== "auto"
          ? personaCfgForSkill.responseLanguage
          : "en-US";
    let resolvedInstructions: string;
    try {
      const tplCtx = await collectSkillTemplateContext({
        win,
        activeSkills: [matched],
        context,
        localeLabel: resolvedLocaleForSkill,
        lastUserText: "",
        messages: [],
        attachedQuotes: [],
      });
      let blockedByPrivacy = false;
      if (enforceCloudPrivacy && tplCtx.privacyItemTargets.length > 0) {
        for (const target of tplCtx.privacyItemTargets) {
          if (await isItemKeyProtected(target.itemKey)) {
            blockedByPrivacy = true;
            break;
          }
        }
      }
      const safeValues = blockedByPrivacy
        ? {
            locale: tplCtx.values.locale,
            clipboard: tplCtx.values.clipboard,
          }
        : tplCtx.values;
      resolvedInstructions = resolveSkillTemplateVariables(
        matched.instructions,
        safeValues,
      ).text;
    } catch {
      resolvedInstructions = matched.instructions;
    }
    return {
      toolCallId: call.id,
      name: call.name,
      content: JSON.stringify({
        name: matched.name,
        trigger: matched.trigger,
        description: matched.description,
        allowedTools: matched.allowedTools,
        ...(matched.outputMode && matched.outputMode !== "chat"
          ? { outputMode: matched.outputMode }
          : {}),
        ...(configuredTargetTranslationLanguage
          ? { configuredTargetTranslationLanguage }
          : {}),
        instructions: resolvedInstructions,
      }),
    };
  }

  // Dynamic dispatch for user-added Outbound External MCP Server tools (FR-8.4)
  const externalMcp = mcpClientManager.resolveQualifiedTool(call.name);
  if (externalMcp) {
    const { server, tool } = externalMcp;
    // Local-Only Privacy Guardrail: block non-local remote HTTP MCP calls when the active paper is protected
    if (
      server.transport === "http" &&
      server.url &&
      !isLocalEndpointUrl(server.url) &&
      isPrivacyGuardActive(privacyConfig) &&
      context.itemKey
    ) {
      try {
        const activeIt = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, context.itemKey);
        const h = getHierarchy();
        if (
          isZoteroItemBlockedForCloudProvider(activeIt || null, server.url, {
            config: privacyConfig,
            allCollections: h.collections,
            hierarchyFailed: h.failed,
          })
        ) {
          return {
            toolCallId: call.id,
            name: call.name,
            content: JSON.stringify({
              error: `Blocked remote MCP server "${server.name}" because the active Zotero item is protected by Local-Only Privacy rules.`,
            }),
            isError: true,
          };
        }
      } catch {
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({ error: PRIVACY_TOOL_BLOCK_MESSAGE }),
          isError: true,
        };
      }
    }
    if (mcpClientManager.requiresUserApproval(server, tool)) {
      const proposal = libraryMutationManager.proposeMcpToolCall({
        serverId: server.id,
        serverName: server.name,
        toolName: tool.name,
        qualifiedName: tool.qualifiedName,
        description: tool.description,
        readOnlyHint: Boolean(tool.readOnlyHint),
        argumentsJson: call.argumentsJson,
        parsedArguments: call.parsedArguments,
      });
      options?.onProposalCreated?.(proposal);
      if (options?.onAwaitProposalApproval) {
        const decided = await options.onAwaitProposalApproval(proposal);
        if (decided && decided.status === "committed") {
          const resultText = decided.mcpToolCall?.resultContent?.trim();
          return {
            toolCallId: call.id,
            name: call.name,
            wasInteractiveHumanStep: true,
            content:
              resultText ||
              JSON.stringify({
                status: "approved_and_executed",
                proposalId: decided.id,
                serverName: server.name,
                toolName: tool.name,
              }),
            isError: Boolean(decided.mcpToolCall?.isError),
            ...(decided.mcpToolCall?.oauthReconnect
              ? { oauthReconnect: decided.mcpToolCall.oauthReconnect }
              : {}),
          };
        }
        if (decided && decided.status === "rejected") {
          return {
            toolCallId: call.id,
            name: call.name,
            wasInteractiveHumanStep: true,
            content: JSON.stringify({
              status: "rejected_by_user",
              proposalId: decided.id,
              serverName: server.name,
              toolName: tool.name,
              note: `The user rejected executing external MCP tool "${tool.name}" on "${server.name}". Do not retry it without asking; acknowledge the decision or continue without it.`,
            }),
          };
        }
        return {
          toolCallId: call.id,
          name: call.name,
          content: JSON.stringify({
            status: "cancelled",
            proposalId: proposal.id,
            serverName: server.name,
            toolName: tool.name,
            note: `Approval for external MCP tool "${tool.name}" on "${server.name}" was cancelled before execution.`,
          }),
        };
      }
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
      ...(exec.oauthReconnect ? { oauthReconnect: exec.oauthReconnect } : {}),
    };
  }

  return {
    toolCallId: call.id,
    name: call.name,
    content: JSON.stringify({ error: `Unknown tool "${call.name}"` }),
    isError: true,
  };
}
