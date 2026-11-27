/**
 * Pure TypeScript engines for Epic 7 (Safe Library Organization & Note Authoring):
 * - FR-7.1 Diff builders for metadata, tags, collections, and notes
 * - FR-7.2 Venue normalization and metadata audit
 * - FR-7.3 Rich Markdown -> Zotero Note HTML (tables, LaTeX math, embedded images, zotero:// links)
 *   and surgical note patching with multi-occurrence disambiguation + unified line diffs
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { isSafeHttpUrl } from "./externalDiscovery";
import {
  parseMarkdownBlocks,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from "./markdown/parser";
import type {
  CitationAnchor,
  DiffLine,
  MetadataFieldChange,
  NotePatchOccurrence,
  ProposedCollectionRef,
  ProposedImportCollectionTarget,
  SerializedCreator,
} from "./types";

export const METADATA_FIELD_LABELS: Record<string, string> = {
  title: "Title",
  itemType: "Item Type",
  creators: "Authors",
  date: "Date",
  publicationTitle: "Publication / Venue",
  proceedingsTitle: "Proceedings",
  conferenceName: "Conference",
  repository: "Repository",
  bookTitle: "Book Title",
  university: "University",
  institution: "Institution",
  websiteTitle: "Website",
  blogTitle: "Blog",
  DOI: "DOI",
  url: "URL",
  abstractNote: "Abstract",
  volume: "Volume",
  issue: "Issue",
  pages: "Pages",
  numPages: "Pages",
  publisher: "Publisher",
  place: "Place",
  series: "Series",
  ISBN: "ISBN",
  ISSN: "ISSN",
  archiveID: "Archive ID",
  language: "Language",
  shortTitle: "Short Title",
  callNumber: "Call Number",
  rights: "Rights",
  extra: "Extra",
};

/**
 * Returns the primary Zotero venue/container field name for a given Zotero `itemType`.
 */
export function getVenueFieldForItemType(itemType?: string | null): string {
  switch (String(itemType ?? "").trim().toLowerCase()) {
    case "conferencepaper":
      return "proceedingsTitle";
    case "booksection":
      return "bookTitle";
    case "preprint":
      return "repository";
    case "book":
    case "document":
      return "publisher";
    case "thesis":
      return "university";
    case "report":
      return "institution";
    case "webpage":
      return "websiteTitle";
    case "blogpost":
      return "blogTitle";
    default:
      return "publicationTitle";
  }
}

const METADATA_FIELD_ALIASES: Record<string, string> = {
  title: "title",
  date: "date",
  year: "date",
  publicationdate: "date",
  publishdate: "date",
  published: "date",
  doi: "DOI",
  url: "url",
  link: "url",
  uri: "url",
  abstract: "abstractNote",
  abstractnote: "abstractNote",
  summary: "abstractNote",
  volume: "volume",
  vol: "volume",
  issue: "issue",
  number: "issue",
  pages: "pages",
  page: "pages",
  pagerange: "pages",
  numpages: "numPages",
  publisher: "publisher",
  place: "place",
  location: "place",
  series: "series",
  language: "language",
  lang: "language",
  shorttitle: "shortTitle",
  short_title: "shortTitle",
  isbn: "ISBN",
  issn: "ISSN",
  archiveid: "archiveID",
  archive_id: "archiveID",
  arxivid: "archiveID",
  arxiv_id: "archiveID",
  arxiv: "archiveID",
  callnumber: "callNumber",
  call_number: "callNumber",
  rights: "rights",
  extra: "extra",
  repository: "repository",
  booktitle: "bookTitle",
  book_title: "bookTitle",
  university: "university",
  institution: "institution",
  websitetitle: "websiteTitle",
  website_title: "websiteTitle",
  blogtitle: "blogTitle",
  blog_title: "blogTitle",
  conferencename: "conferenceName",
  conference_name: "conferenceName",
  proceedingstitle: "proceedingsTitle",
  proceedings_title: "proceedingsTitle",
  publicationtitle: "publicationTitle",
  publication_title: "publicationTitle",
  itemtype: "itemType",
  item_type: "itemType",
  type: "itemType",
  authors: "creators",
  author: "creators",
  creators: "creators",
  creator: "creators",
};

const VENUE_ALIAS_KEYS = new Set([
  "venue",
  "journal",
  "journaltitle",
  "journal_title",
  "publication",
  "publicationtitle",
  "publication_title",
]);

/**
 * Normalizes LLM-supplied metadata field names (e.g. `doi`, `abstract`, `year`, `venue`, `journal`,
 * `URL`, `page`) into canonical Zotero item field names aware of the target item's `itemType`.
 */
export function normalizeMetadataFieldKey(rawKey: string, itemType?: string | null): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  const compact = lower.replace(/[\s-]+/g, "");
  const venueField = getVenueFieldForItemType(itemType);

  if (VENUE_ALIAS_KEYS.has(lower) || VENUE_ALIAS_KEYS.has(compact)) {
    return venueField;
  }
  if (compact === "proceedings" || compact === "proceedingstitle") {
    return String(itemType ?? "").toLowerCase() === "conferencepaper"
      ? "proceedingsTitle"
      : venueField;
  }
  if (compact === "conference" || compact === "conferencename") {
    return String(itemType ?? "").toLowerCase() === "conferencepaper"
      ? "conferenceName"
      : venueField;
  }
  return METADATA_FIELD_ALIASES[lower] ?? METADATA_FIELD_ALIASES[compact] ?? trimmed;
}

/**
 * Safely coerces a string or finite number metadata value into a trimmed string.
 * Returns `null` for empty strings, non-finite numbers, objects, arrays, or booleans.
 */
export function coerceMetadataFieldValue(raw: unknown): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return String(raw);
  }
  return null;
}

/**
 * Parses a human author name string (supporting `"Jane Smith"`, `"Smith, Jane"`, and
 * single-word/organization names like `"OpenAI"`) into a Zotero creator record.
 */
export function parseCreatorName(raw: string, creatorType = "author"): SerializedCreator | null {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const commaIdx = cleaned.indexOf(",");
  if (commaIdx > 0) {
    const lastName = cleaned.slice(0, commaIdx).trim();
    const firstName = cleaned.slice(commaIdx + 1).trim();
    if (lastName) {
      return firstName
        ? { creatorType, firstName, lastName, fieldMode: 0 }
        : { creatorType, lastName, fieldMode: 1 };
    }
  }
  const parts = cleaned.split(/\s+/);
  if (parts.length === 1) {
    return { creatorType, lastName: parts[0]!, fieldMode: 1 };
  }
  const lastName = parts.pop()!;
  const firstName = parts.join(" ");
  return { creatorType, firstName, lastName, fieldMode: 0 };
}

/**
 * Formats an array of Zotero creators into a readable comma-separated author string for diffs.
 */
export function formatCreatorsDisplay(
  creators: Array<{ firstName?: string; lastName?: string; name?: string }>,
): string {
  return creators
    .map((c) => {
      if (c.name && c.name.trim()) return c.name.trim();
      return [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * Parses `edit_note`'s `occurrenceIndex` argument whether supplied as a number (`1`),
 * a numeric string (`"1"`), or `"all"`.
 */
export function parseEditNoteOccurrenceIndex(raw: unknown): number | "all" | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === "all") return "all";
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
    }
  }
  return undefined;
}

const KNOWN_VENUE_CANONICAL: Record<string, string> = {
  neurips: "Advances in Neural Information Processing Systems (NeurIPS)",
  nips: "Advances in Neural Information Processing Systems (NeurIPS)",
  icml: "International Conference on Machine Learning (ICML)",
  iclr: "International Conference on Learning Representations (ICLR)",
  cvpr: "IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR)",
  iccv: "IEEE/CVF International Conference on Computer Vision (ICCV)",
  eccv: "European Conference on Computer Vision (ECCV)",
  acl: "Annual Meeting of the Association for Computational Linguistics (ACL)",
  emnlp: "Conference on Empirical Methods in Natural Language Processing (EMNLP)",
  naacl: "Conference of the North American Chapter of the ACL (NAACL)",
  aaai: "AAAI Conference on Artificial Intelligence",
  ijcai: "International Joint Conference on Artificial Intelligence (IJCAI)",
  sigir: "ACM SIGIR Conference on Research and Development in Information Retrieval",
  kdd: "ACM SIGKDD Conference on Knowledge Discovery and Data Mining",
  chi: "ACM CHI Conference on Human Factors in Computing Systems",
  www: "The Web Conference (WWW)",
  arxiv: "arXiv",
};

const ACRONYM_TOKENS = new Set([
  "IEEE",
  "ACM",
  "CVF",
  "ACL",
  "NLP",
  "LLM",
  "LLMs",
  "AI",
  "ML",
  "CV",
  "USA",
  "UK",
  "DNA",
  "RNA",
  "GPU",
  "CPU",
  "ICML",
  "ICLR",
  "CVPR",
  "ICCV",
  "ECCV",
  "EMNLP",
  "NAACL",
  "AAAI",
  "IJCAI",
  "SIGIR",
  "KDD",
  "CHI",
  "WWW",
  "NeurIPS",
  "PLOS",
  "PNAS",
  "JMLR",
  "TMLR",
]);

const MINOR_TITLE_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "but",
  "or",
  "for",
  "nor",
  "on",
  "at",
  "to",
  "from",
  "by",
  "of",
  "in",
  "with",
]);

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unescapeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * Normalizes messy venue names (ALL CAPS, bare acronyms, redundant whitespace/punctuation) (`FR-7.2`).
 */
export function normalizeVenueName(rawVenue: string): string {
  const collapsed = rawVenue.replace(/\s+/g, " ").replace(/[.,;:\s]+$/, "").trim();
  if (!collapsed) return "";

  const lower = collapsed.toLowerCase();
  if (KNOWN_VENUE_CANONICAL[lower]) {
    return KNOWN_VENUE_CANONICAL[lower]!;
  }

  // Only rewrite casing if venue is shouting ALL CAPS or completely lowercase
  const isAllUpper = collapsed === collapsed.toUpperCase() && /[A-Z]{4,}/.test(collapsed);
  const isAllLower = collapsed === collapsed.toLowerCase() && /[a-z]{4,}/.test(collapsed);
  if (!isAllUpper && !isAllLower) {
    return collapsed;
  }

  const words = collapsed.split(" ");
  return words
    .map((word, idx) => {
      const upper = word.toUpperCase();
      if (ACRONYM_TOKENS.has(upper)) return upper;
      const lowerW = word.toLowerCase();
      if (idx > 0 && idx < words.length - 1 && MINOR_TITLE_WORDS.has(lowerW)) {
        return lowerW;
      }
      return lowerW.charAt(0).toUpperCase() + lowerW.slice(1);
    })
    .join(" ");
}

/**
 * Normalizes DOI strings by removing leading `https://doi.org/` or `doi:` prefixes.
 */
export function normalizeDoi(rawDoi: string): string {
  return rawDoi
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .trim();
}

/**
 * Computes field-by-field before/after metadata changes without overwriting non-empty fields
 * unless `overwriteExisting` is explicitly true (`FR-7.1` & `FR-7.2`).
 */
export function diffMetadataFields(
  currentFields: Record<string, string>,
  proposedFields: Record<string, string>,
  options?: { overwriteExisting?: boolean },
): MetadataFieldChange[] {
  const changes: MetadataFieldChange[] = [];
  const overwrite = Boolean(options?.overwriteExisting);

  for (const [field, rawNext] of Object.entries(proposedFields)) {
    const before = String(currentFields[field] ?? "").trim();
    let after = String(rawNext ?? "").trim();
    if (!after) continue;
    if (field === "DOI") {
      after = normalizeDoi(after);
    } else if (
      field === "publicationTitle" ||
      field === "proceedingsTitle" ||
      field === "conferenceName" ||
      field === "repository"
    ) {
      after = normalizeVenueName(after);
    }
    if (before && !overwrite && before === after) continue;
    // Only auto-normalize existing non-empty venue fields when overwriteExisting is false;
    // never silently clobber an existing DOI on a title-based external lookup.
    if (
      before &&
      !overwrite &&
      field !== "publicationTitle" &&
      field !== "proceedingsTitle" &&
      field !== "conferenceName" &&
      field !== "repository"
    ) {
      continue;
    }
    if (before === after) continue;

    changes.push({
      field,
      label: METADATA_FIELD_LABELS[field] ?? field,
      before,
      after,
    });
  }

  return changes;
}

/**
 * Computes effective deduplicated tag additions and removals against an item's existing tags (`FR-7.2`).
 */
export function computeEffectiveTagChanges(
  existingTags: string[],
  addTags: string[] = [],
  removeTags: string[] = [],
): { addTags: string[]; removeTags: string[] } {
  const existingLower = new Map<string, string>();
  for (const t of existingTags) {
    const clean = t.trim();
    if (clean) existingLower.set(clean.toLowerCase(), clean);
  }

  const effectiveRemove: string[] = [];
  const removeLowerSet = new Set<string>();
  for (const raw of removeTags) {
    const clean = raw.trim().replace(/^#/, "");
    if (!clean) continue;
    const matchedExisting = existingLower.get(clean.toLowerCase());
    if (matchedExisting && !removeLowerSet.has(clean.toLowerCase())) {
      removeLowerSet.add(clean.toLowerCase());
      effectiveRemove.push(matchedExisting);
    }
  }

  const effectiveAdd: string[] = [];
  const addLowerSet = new Set<string>();
  for (const raw of addTags) {
    const clean = raw.trim().replace(/^#/, "");
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (existingLower.has(lower) || removeLowerSet.has(lower) || addLowerSet.has(lower)) continue;
    addLowerSet.add(lower);
    effectiveAdd.push(clean);
  }

  return { addTags: effectiveAdd, removeTags: effectiveRemove };
}

/**
 * Builds an official `zotero://` link for a citation anchor (`FR-7.3`):
 * uses `zotero://open-pdf/library/items/<attachmentKey>?page=<N>` when a PDF attachmentKey
 * is known, or `zotero://select/library/items/<itemKey>` otherwise.
 */
export function buildZoteroCitationUrl(citation: CitationAnchor): string {
  if (citation.attachmentKey) {
    const page = Math.max(1, Math.round(citation.pageNumber || 1));
    return `zotero://open-pdf/library/items/${encodeURIComponent(citation.attachmentKey)}?page=${page}`;
  }
  return `zotero://select/library/items/${encodeURIComponent(citation.itemKey)}`;
}

function renderInlineNodesToZoteroHtml(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((tok) => {
      switch (tok.type) {
        case "text":
          return escapeHtml(tok.value);
        case "br":
          return "<br/>";
        case "strong":
          return `<strong>${renderInlineNodesToZoteroHtml(tok.children)}</strong>`;
        case "em":
          return `<em>${renderInlineNodesToZoteroHtml(tok.children)}</em>`;
        case "del":
          return `<del>${renderInlineNodesToZoteroHtml(tok.children)}</del>`;
        case "code":
          return `<code>${escapeHtml(tok.value)}</code>`;
        case "math_inline":
          // Zotero 7–10 TinyMCE note editor recognizes `<span class="math">$...$</span>` natively!
          return `<span class="math">$${escapeHtml(tok.latex)}$</span>`;
        case "link": {
          const safeHref = /^(https?:\/\/|zotero:\/\/|mailto:)/i.test(tok.href) ? tok.href : "#";
          return `<a href="${escapeHtml(safeHref)}">${escapeHtml(tok.label)}</a>`;
        }
        case "image": {
          const safeSrc = /^(data:image\/|https?:\/\/)/i.test(tok.src) ? tok.src : "";
          if (!safeSrc) return escapeHtml(tok.alt || "[Image]");
          return `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(tok.alt)}" style="max-width:100%;height:auto;" />`;
        }
        case "citation": {
          if (tok.citation) {
            const href = buildZoteroCitationUrl(tok.citation);
            const title = tok.citation.paperTitle
              ? `${tok.citation.paperTitle} (p. ${tok.citation.pageNumber})`
              : `Page ${tok.citation.pageNumber}`;
            return `<a href="${escapeHtml(href)}" title="${escapeHtml(title)}">${escapeHtml(tok.label)}</a>`;
          }
          return `<span>${escapeHtml(tok.label)}</span>`;
        }
      }
    })
    .join("");
}

function renderBlocksToZoteroHtml(blocks: MarkdownBlockNode[]): string {
  const out: string[] = [];

  for (const block of blocks) {
    switch (block.type) {
      case "heading": {
        const level = Math.min(6, Math.max(1, block.level));
        out.push(`<h${level}>${renderInlineNodesToZoteroHtml(block.children)}</h${level}>`);
        break;
      }
      case "paragraph": {
        out.push(`<p>${renderInlineNodesToZoteroHtml(block.children)}</p>`);
        break;
      }
      case "math_block": {
        out.push(`<p class="math">$$${escapeHtml(block.latex)}$$</p>`);
        break;
      }
      case "code": {
        const langAttr = block.language ? ` class="language-${escapeHtml(block.language)}"` : "";
        out.push(`<pre><code${langAttr}>${escapeHtml(block.code)}</code></pre>`);
        break;
      }
      case "blockquote": {
        out.push(`<blockquote>${renderBlocksToZoteroHtml(block.blocks)}</blockquote>`);
        break;
      }
      case "list": {
        const tag = block.ordered ? "ol" : "ul";
        const itemsHtml = block.items
          .map((item) => {
            const prefix =
              typeof item.checked === "boolean" ? (item.checked ? "☑ " : "☐ ") : "";
            return `<li>${prefix}${renderInlineNodesToZoteroHtml(item.children)}</li>`;
          })
          .join("");
        out.push(`<${tag}>${itemsHtml}</${tag}>`);
        break;
      }
      case "table": {
        const ths = block.headers
          .map((cellNodes, i) => {
            const align = block.alignments[i];
            const style = align ? ` style="text-align:${align};"` : "";
            return `<th${style}>${renderInlineNodesToZoteroHtml(cellNodes)}</th>`;
          })
          .join("");
        const trs = block.rows
          .map((row) => {
            const tds = row
              .map((cellNodes, i) => {
                const align = block.alignments[i];
                const style = align ? ` style="text-align:${align};"` : "";
                return `<td${style}>${renderInlineNodesToZoteroHtml(cellNodes)}</td>`;
              })
              .join("");
            return `<tr>${tds}</tr>`;
          })
          .join("");
        out.push(`<table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`);
        break;
      }
      case "hr": {
        out.push("<hr/>");
        break;
      }
    }
  }

  return out.join("\n");
}

/**
 * Converts Markdown (with GFM tables, LaTeX math, embedded images, and `zotero://` citation links)
 * into rich, clean Zotero Note HTML (`FR-7.3`).
 */
export function renderMarkdownToZoteroNoteHtml(
  markdown: string,
  options?: {
    title?: string;
    citations?: CitationAnchor[];
    images?: Array<{ src: string; alt?: string }>;
  },
): string {
  const citations = options?.citations ?? [];
  const blocks = parseMarkdownBlocks(markdown, citations);
  const parts: string[] = [];

  const trimmedTitle = options?.title?.trim();
  const startsWithHeading = blocks[0]?.type === "heading";
  if (trimmedTitle && !startsWithHeading) {
    parts.push(`<h1>${escapeHtml(trimmedTitle)}</h1>`);
  }

  parts.push(renderBlocksToZoteroHtml(blocks));

  if (options?.images && options.images.length > 0) {
    for (const img of options.images) {
      if (!/^data:image\//i.test(img.src)) continue;
      const alt = img.alt?.trim() || "Embedded figure";
      parts.push(
        `<p><img src="${escapeHtml(img.src)}" alt="${escapeHtml(alt)}" style="max-width:100%;height:auto;" /></p>`,
      );
    }
  }

  if (citations.length > 0) {
    const refsHtml = citations
      .map((cit, idx) => {
        const href = buildZoteroCitationUrl(cit);
        const label = cit.label ?? `[${idx + 1}]`;
        const title = cit.paperTitle ?? `Item ${cit.itemKey}`;
        const quote = cit.quoteSnippet ? ` — “${escapeHtml(cit.quoteSnippet.slice(0, 180))}”` : "";
        return `<li><a href="${escapeHtml(href)}">${escapeHtml(label)} ${escapeHtml(title)}, p. ${cit.pageNumber}</a>${quote}</li>`;
      })
      .join("");
    parts.push(`<hr/><h3>References</h3><ol>${refsHtml}</ol>`);
  }

  return `<div data-schema-version="9">\n${parts.filter(Boolean).join("\n")}\n</div>`;
}

/**
 * Converts Zotero Note HTML into clean line-structured readable text for agent reading & diff previews.
 */
export function htmlToReadableNoteText(html: string): string {
  return unescapeHtmlEntities(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|pre)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<td[^>]*>/gi, " | ")
      .replace(/<th[^>]*>/gi, " | ")
      .replace(/<[^>]+>/g, "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  );
}

interface HtmlTextSpanMatch {
  start: number;
  end: number;
  rawMatched: string;
}

/**
 * Finds all occurrences of `findText` in a Zotero note HTML string (`FR-7.3`).
 * First attempts exact literal matches inside HTML; if none found, maps plain-text characters
 * across HTML tags/entities so agents can pass human-readable text even when words contain
 * `<strong>`/`<em>` formatting!
 */
function locateHtmlMatches(noteHtml: string, findText: string): HtmlTextSpanMatch[] {
  const needle = findText;
  if (!needle) return [];

  // Strategy 1: Exact substring match in HTML
  const direct: HtmlTextSpanMatch[] = [];
  let searchFrom = 0;
  while (searchFrom < noteHtml.length) {
    const idx = noteHtml.indexOf(needle, searchFrom);
    if (idx === -1) break;
    direct.push({ start: idx, end: idx + needle.length, rawMatched: needle });
    searchFrom = idx + Math.max(1, needle.length);
  }
  if (direct.length > 0) {
    return direct;
  }

  // Strategy 2: Visible-text projection across HTML tags (handles inline tags & HTML entities)
  let plain = "";
  const charToHtmlStart: number[] = [];
  const charToHtmlEnd: number[] = [];

  let i = 0;
  while (i < noteHtml.length) {
    const ch = noteHtml[i]!;
    if (ch === "<") {
      const close = noteHtml.indexOf(">", i);
      if (close === -1) break;
      const tag = noteHtml.slice(i, close + 1);
      if (/^<br\s*\/?>$/i.test(tag) || /^<\/(p|div|h[1-6]|li|tr|blockquote)>$/i.test(tag)) {
        if (plain.length > 0 && !plain.endsWith("\n")) {
          plain += "\n";
          charToHtmlStart.push(i);
          charToHtmlEnd.push(close + 1);
        }
      }
      i = close + 1;
      continue;
    }
    if (ch === "&") {
      const semi = noteHtml.indexOf(";", i);
      if (semi !== -1 && semi - i <= 8) {
        const entity = noteHtml.slice(i, semi + 1);
        const decoded = unescapeHtmlEntities(entity);
        for (const dch of decoded) {
          plain += dch;
          charToHtmlStart.push(i);
          charToHtmlEnd.push(semi + 1);
        }
        i = semi + 1;
        continue;
      }
    }
    plain += ch;
    charToHtmlStart.push(i);
    charToHtmlEnd.push(i + 1);
    i += 1;
  }

  const normalizedNeedle = needle.trim();
  if (!normalizedNeedle) return [];

  const projected: HtmlTextSpanMatch[] = [];
  let cursor = 0;
  while (cursor < plain.length) {
    const pos = plain.indexOf(normalizedNeedle, cursor);
    if (pos === -1) break;
    const htmlStart = charToHtmlStart[pos];
    const htmlEnd = charToHtmlEnd[pos + normalizedNeedle.length - 1];
    if (htmlStart !== undefined && htmlEnd !== undefined) {
      projected.push({
        start: htmlStart,
        end: htmlEnd,
        rawMatched: noteHtml.slice(htmlStart, htmlEnd),
      });
    }
    cursor = pos + Math.max(1, normalizedNeedle.length);
  }
  return projected;
}

/**
 * Returns all disambiguation occurrences for a surgical `edit_note` target (`FR-7.3`).
 */
export function findNotePatchOccurrences(
  noteHtml: string,
  findText: string,
): NotePatchOccurrence[] {
  const matches = locateHtmlMatches(noteHtml, findText);
  return matches.map((m, index) => {
    const beforeRaw = noteHtml.slice(Math.max(0, m.start - 90), m.start);
    const afterRaw = noteHtml.slice(m.end, Math.min(noteHtml.length, m.end + 90));
    const beforeContext = htmlToReadableNoteText(beforeRaw).slice(-55);
    const afterContext = htmlToReadableNoteText(afterRaw).slice(0, 55);
    return {
      index,
      beforeContext: beforeContext ? `…${beforeContext}` : "",
      matchedText: htmlToReadableNoteText(m.rawMatched) || findText,
      afterContext: afterContext ? `${afterContext}…` : "",
    };
  });
}

const ALLOWED_NOTE_HTML_TAGS = new Set([
  "p",
  "div",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "code",
  "pre",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "a",
  "span",
  "br",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "blockquote",
  "sup",
  "sub",
]);

function sanitizeNoteReplacementHtml(html: string): string {
  // Strip dangerous container elements completely
  const stripped = html
    .replace(/<(script|style|iframe|object|embed|svg|math|form)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed|svg|math|form|img|input)\b[^>]*\/?>/gi, "");
  // Keep only allowlisted formatting tags with safe href/class attributes
  return stripped.replace(/<(\/?)([a-zA-Z0-9]+)([^>]*)>/g, (_m, slash: string, rawTag: string, attrs: string) => {
    const tag = rawTag.toLowerCase();
    if (!ALLOWED_NOTE_HTML_TAGS.has(tag)) return "";
    if (slash) return `</${tag}>`;
    if (tag === "br" || tag === "hr") return `<${tag}/>`;
    if (tag === "a") {
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const href = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? "").trim();
      if (/^(?:https?:\/\/|zotero:\/\/|mailto:)/i.test(href)) {
        return `<a href="${escapeHtml(href)}">`;
      }
      return "<a>";
    }
    if (tag === "span" || tag === "p") {
      const clsMatch = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const cls = (clsMatch?.[1] ?? clsMatch?.[2] ?? "").trim();
      if (cls === "math") return `<${tag} class="math">`;
    }
    return `<${tag}>`;
  });
}

function formatReplacementForHtml(replaceText: string, rawMatched: string): string {
  // If replacement contains intentional formatting HTML tags, sanitize strictly before inserting
  if (/<(p|div|strong|em|code|ul|ol|li|h[1-6]|a|span|br|table|blockquote)\b/i.test(replaceText)) {
    return sanitizeNoteReplacementHtml(replaceText);
  }
  // If replacement is multiline Markdown paragraphs and matched whole block, preserve line breaks
  if (replaceText.includes("\n") && !rawMatched.includes("<")) {
    return escapeHtml(replaceText).replace(/\n/g, "<br/>");
  }
  return escapeHtml(replaceText).replace(/\n/g, "<br/>");
}

/**
 * Rebalances any inline HTML tags that were opened or closed exclusively inside `rawMatched`
 * so replacing text spanning `<strong>...</strong>` boundaries never emits broken unbalanced HTML.
 */
function balanceMatchedHtmlBoundaries(rawMatched: string, replacementHtml: string): string {
  const voidTags = new Set(["br", "hr", "img", "input", "meta", "link"]);
  const unmatchedCloses: string[] = [];
  const openStack: Array<{ name: string; fullTag: string }> = [];
  const tagRe = /<(\/?)([a-zA-Z0-9]+)(?:\s[^>]*)?(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(rawMatched)) !== null) {
    const isClose = m[1] === "/";
    const name = m[2]!.toLowerCase();
    const isSelfClosing = m[3] === "/" || voidTags.has(name);
    if (isSelfClosing) continue;
    if (!isClose) {
      openStack.push({ name, fullTag: m[0] });
    } else {
      const lastOpenIdx = openStack.map((o) => o.name).lastIndexOf(name);
      if (lastOpenIdx !== -1) {
        openStack.splice(lastOpenIdx, 1);
      } else {
        unmatchedCloses.push(name);
      }
    }
  }
  const closingPrefix = unmatchedCloses.map((name) => `</${name}>`).join("");
  const reopeningSuffix = openStack.map((o) => o.fullTag).join("");
  return `${replacementHtml}${closingPrefix}${reopeningSuffix}`;
}

/**
 * Applies a targeted surgical patch to `noteHtml` at the selected occurrence index (or `"all"`) (`FR-7.3`).
 */
export function applyNotePatchToHtml(
  noteHtml: string,
  findText: string,
  replaceText: string,
  occurrenceChoice: number | "all" = 0,
): { ok: boolean; patchedHtml: string; replacedCount: number } {
  const matches = locateHtmlMatches(noteHtml, findText);
  if (matches.length === 0) {
    return { ok: false, patchedHtml: noteHtml, replacedCount: 0 };
  }

  const targetIndices: number[] =
    occurrenceChoice === "all"
      ? matches.map((_, idx) => idx)
      : occurrenceChoice >= 0 && occurrenceChoice < matches.length
        ? [occurrenceChoice]
        : [0];

  // Apply replacements from right to left so earlier offsets remain exact
  let result = noteHtml;
  const sortedDesc = [...targetIndices].sort((a, b) => b - a);
  for (const idx of sortedDesc) {
    const m = matches[idx]!;
    const replacementHtml = formatReplacementForHtml(replaceText, m.rawMatched);
    const balanced = balanceMatchedHtmlBoundaries(m.rawMatched, replacementHtml);
    result = result.slice(0, m.start) + balanced + result.slice(m.end);
  }

  return {
    ok: true,
    patchedHtml: result,
    replacedCount: sortedDesc.length,
  };
}

/**
 * Computes a compact unified line diff for inline Approval Card rendering (`FR-7.1` & `FR-7.3`).
 */
export function computeLineDiff(beforeText: string, afterText: string, contextRadius = 2): DiffLine[] {
  const a = beforeText.split("\n");
  const b = afterText.split("\n");
  const m = a.length;
  const n = b.length;

  // Bounded LCS table (notes are well within a few hundred lines)
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i]![j] = dp[i + 1]![j + 1]! + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
  }

  const raw: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      raw.push({ type: "ctx", text: a[i]! });
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      raw.push({ type: "del", text: a[i]! });
      i += 1;
    } else {
      raw.push({ type: "add", text: b[j]! });
      j += 1;
    }
  }
  while (i < m) {
    raw.push({ type: "del", text: a[i]! });
    i += 1;
  }
  while (j < n) {
    raw.push({ type: "add", text: b[j]! });
    j += 1;
  }

  // Keep only changed lines plus `contextRadius` surrounding context lines
  const keep = new Array<boolean>(raw.length).fill(false);
  raw.forEach((line, idx) => {
    if (line.type !== "ctx") {
      for (
        let k = Math.max(0, idx - contextRadius);
        k <= Math.min(raw.length - 1, idx + contextRadius);
        k += 1
      ) {
        keep[k] = true;
      }
    }
  });

  const compacted: DiffLine[] = [];
  let skipped = false;
  raw.forEach((line, idx) => {
    if (keep[idx]) {
      if (skipped && compacted.length > 0) {
        compacted.push({ type: "ctx", text: "···" });
      }
      skipped = false;
      compacted.push(line);
    } else {
      skipped = true;
    }
  });

  return compacted.slice(0, 80);
}

/* -------------------------------------------------------------------------- */
/* Paper Import: Content-Based Collection Routing & Direct PDF Resolution     */
/* -------------------------------------------------------------------------- */

export interface LibraryCollectionNode {
  id?: number;
  key: string;
  name: string;
  parentKey?: string;
  itemCount?: number;
}

export interface LibraryCollectionWithPath extends LibraryCollectionNode {
  path: string;
}

/**
 * Builds full hierarchical `"Parent / Child"` display paths for every Zotero collection,
 * safely guarding against cycles and sorting alphabetically by path.
 */
export function buildCollectionPaths(
  collections: LibraryCollectionNode[],
): LibraryCollectionWithPath[] {
  const byKey = new Map<string, LibraryCollectionNode>();
  for (const col of collections) {
    if (col.key) byKey.set(col.key, col);
  }

  const resolvePath = (col: LibraryCollectionNode): string => {
    const segments: string[] = [col.name.trim()];
    const visited = new Set<string>([col.key]);
    let curParentKey = col.parentKey;
    let depth = 0;
    while (curParentKey && depth < 12 && !visited.has(curParentKey)) {
      visited.add(curParentKey);
      const parent = byKey.get(curParentKey);
      if (!parent) break;
      segments.unshift(parent.name.trim());
      curParentKey = parent.parentKey;
      depth += 1;
    }
    return segments.filter(Boolean).join(" / ");
  };

  return collections
    .map((col) => ({
      ...col,
      path: resolvePath(col) || col.name,
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

const COLLECTION_MATCH_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "over",
  "under",
  "using",
  "based",
  "via",
  "paper",
  "papers",
  "study",
  "approach",
  "method",
  "methods",
  "system",
  "systems",
  "model",
  "models",
  "framework",
  "towards",
  "toward",
  "new",
  "novel",
  "efficient",
  "learning",
  "deep",
  "neural",
  "network",
  "networks",
  "data",
  "analysis",
  "review",
  "survey",
  "general",
  "misc",
  "other",
  "read",
  "reading",
  "todo",
  "inbox",
]);

function tokenizeCategoryText(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !COLLECTION_MATCH_STOP_WORDS.has(tok));
}

/**
 * Fallback content-based matcher that scores a paper's title/abstract/venue against existing
 * Zotero collection names and hierarchical paths when the agent omits explicit collections.
 */
export function suggestCollectionsFromPaperContent(
  paper: { title?: string; abstractText?: string; venue?: string },
  collections: LibraryCollectionWithPath[],
  maxSuggestions = 2,
): ProposedImportCollectionTarget[] {
  if (collections.length === 0) return [];
  const titleTokens = new Set(tokenizeCategoryText(paper.title ?? ""));
  const bodyTokens = new Set(
    tokenizeCategoryText(`${paper.abstractText ?? ""} ${paper.venue ?? ""}`),
  );
  if (titleTokens.size === 0 && bodyTokens.size === 0) return [];

  const scored: Array<{ col: LibraryCollectionWithPath; score: number }> = [];
  for (const col of collections) {
    const colTokens = tokenizeCategoryText(col.path);
    if (colTokens.length === 0) continue;
    let hits = 0;
    let weighted = 0;
    for (const tok of new Set(colTokens)) {
      if (titleTokens.has(tok)) {
        hits += 1;
        weighted += 3;
      } else if (bodyTokens.has(tok)) {
        hits += 1;
        weighted += 1.5;
      }
    }
    if (hits === 0) continue;
    const coverage = hits / Math.max(1, new Set(colTokens).size);
    const totalScore = weighted + coverage * 2;
    if (totalScore >= 3) {
      scored.push({ col, score: totalScore });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.col.path.localeCompare(b.col.path));
  return scored.slice(0, maxSuggestions).map(({ col }) => ({
    key: col.key,
    name: col.name,
    path: col.path,
    parentKey: col.parentKey,
    isNew: false,
  }));
}

/**
 * Splits a hierarchical collection path string on explicit path delimiters:
 * - Spaced slash (`" / "`), or angle arrows (`">"`, `"›"`, spaced or unspaced).
 * Preserves unspaced slashes inside a collection's own name (e.g. `"Self/Un Supervised Learning"`,
 * `"AI/ML"`, `"Vision/Language"`).
 */
export function splitCollectionPathSegments(raw: string): string[] {
  return raw
    .trim()
    .split(/\s+\/\s+|\s*(?:>|›)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Returns `rootKey` plus all descendant subcollection keys (breadth-first, cycle-safe).
 */
export function getDescendantCollectionKeys(
  rootKey: string,
  collections: LibraryCollectionNode[],
): string[] {
  const trimmed = rootKey.trim();
  if (!trimmed) return [];
  const childrenByParent = new Map<string, string[]>();
  for (const col of collections) {
    if (!col.key || !col.parentKey) continue;
    const bucket = childrenByParent.get(col.parentKey) ?? [];
    bucket.push(col.key);
    childrenByParent.set(col.parentKey, bucket);
  }
  const visited = new Set<string>([trimmed]);
  const queue: string[] = [trimmed];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const childKey of childrenByParent.get(cur) ?? []) {
      if (!visited.has(childKey)) {
        visited.add(childKey);
        queue.push(childKey);
      }
    }
  }
  return Array.from(visited);
}

/**
 * Formats Zotero collections as a true indented hierarchical tree (parent before children,
 * sorted alphabetically at each sibling level) with both direct and recursive paper counts
 * so AI models accurately see parent-child nesting and `collectionKey`s.
 */
export function formatCollectionHierarchyTree(
  collections: LibraryCollectionWithPath[],
  maxItems = 250,
): { lines: string[]; omittedCount: number } {
  if (collections.length === 0) {
    return { lines: [], omittedCount: 0 };
  }
  const byKey = new Map<string, LibraryCollectionWithPath>();
  const childrenByParent = new Map<string, LibraryCollectionWithPath[]>();
  for (const col of collections) {
    byKey.set(col.key, col);
  }
  const roots: LibraryCollectionWithPath[] = [];
  for (const col of collections) {
    if (col.parentKey && byKey.has(col.parentKey) && col.parentKey !== col.key) {
      const bucket = childrenByParent.get(col.parentKey) ?? [];
      bucket.push(col);
      childrenByParent.set(col.parentKey, bucket);
    } else {
      roots.push(col);
    }
  }

  const sortSiblings = (list: LibraryCollectionWithPath[]) =>
    list.sort((a, b) => a.name.localeCompare(b.name));
  sortSiblings(roots);
  for (const bucket of childrenByParent.values()) {
    sortSiblings(bucket);
  }

  const totalCountMemo = new Map<string, number>();
  const computeTotalCount = (key: string, stack = new Set<string>()): number => {
    const cached = totalCountMemo.get(key);
    if (cached !== undefined) return cached;
    if (stack.has(key)) return 0;
    stack.add(key);
    const col = byKey.get(key);
    let total = typeof col?.itemCount === "number" ? col.itemCount : 0;
    for (const child of childrenByParent.get(key) ?? []) {
      total += computeTotalCount(child.key, stack);
    }
    stack.delete(key);
    totalCountMemo.set(key, total);
    return total;
  };

  const ordered: Array<{ col: LibraryCollectionWithPath; depth: number; hasChildren: boolean }> = [];
  const visited = new Set<string>();
  const visit = (col: LibraryCollectionWithPath, depth: number) => {
    if (visited.has(col.key) || depth > 12) return;
    visited.add(col.key);
    const children = childrenByParent.get(col.key) ?? [];
    ordered.push({ col, depth, hasChildren: children.length > 0 });
    for (const child of children) {
      visit(child, depth + 1);
    }
  };
  for (const r of roots) visit(r, 0);
  // Catch any orphaned cycle nodes
  for (const col of collections) {
    if (!visited.has(col.key)) visit(col, 0);
  }

  const visible = ordered.slice(0, maxItems);
  const lines = visible.map(({ col, depth, hasChildren }) => {
    const indent = "  ".repeat(depth);
    const direct = typeof col.itemCount === "number" ? col.itemCount : undefined;
    const total = direct !== undefined ? computeTotalCount(col.key) : undefined;
    const countLabel =
      direct !== undefined
        ? hasChildren && total !== undefined && total !== direct
          ? `, ${direct} direct / ${total} total`
          : `, ${direct} paper${direct === 1 ? "" : "s"}`
        : "";
    return `${indent}- ${col.name} [collectionKey: ${col.key}${countLabel}]`;
  });

  return {
    lines,
    omittedCount: Math.max(0, ordered.length - visible.length),
  };
}

interface TreeWalkResult {
  exact?: LibraryCollectionWithPath;
  longestAncestor?: LibraryCollectionWithPath;
  remainingTail: string;
}

/**
 * Walks an existing Zotero collection tree greedily from root (or `startParentKey`) against a raw
 * path string, handling BOTH spaced (`"A / B / Self/Un"`) and unspaced (`"A/B/Self/Un"`) separators
 * while keeping internal `/` characters inside collection names completely intact.
 */
function walkExistingCollectionTree(
  raw: string,
  allCols: LibraryCollectionWithPath[],
  startParentKey?: string,
): TreeWalkResult {
  const byKey = new Map(allCols.map((c) => [c.key, c]));
  const childrenByParent = new Map<string, LibraryCollectionWithPath[]>();
  for (const col of allCols) {
    const pKey =
      col.parentKey && byKey.has(col.parentKey) && col.parentKey !== col.key ? col.parentKey : "";
    const bucket = childrenByParent.get(pKey) ?? [];
    bucket.push(col);
    childrenByParent.set(pKey, bucket);
  }
  for (const bucket of childrenByParent.values()) {
    bucket.sort((a, b) => b.name.length - a.name.length || a.name.localeCompare(b.name));
  }

  const delimLeadRe = /^\s*(?:\/|>|›)\s*/;

  const search = (
    remaining: string,
    parentKey: string,
    depth: number,
  ): TreeWalkResult => {
    const trimmed = remaining.trim();
    if (!trimmed || depth > 12) {
      return { remainingTail: trimmed };
    }
    const lowerRem = trimmed.toLowerCase();
    const children = childrenByParent.get(parentKey) ?? [];
    let bestAncestor: LibraryCollectionWithPath | undefined;
    let bestTail = trimmed;
    let bestDepthConsumed = -1;

    for (const child of children) {
      const childName = child.name.trim();
      if (!childName) continue;
      const lowerName = childName.toLowerCase();
      if (!lowerRem.startsWith(lowerName)) continue;

      const afterName = trimmed.slice(childName.length);
      if (afterName.trim() === "") {
        return { exact: child, longestAncestor: child, remainingTail: "" };
      }

      const delimMatch = afterName.match(delimLeadRe);
      if (!delimMatch) continue;
      const nextTail = afterName.slice(delimMatch[0].length).trim();
      if (!nextTail) {
        return { exact: child, longestAncestor: child, remainingTail: "" };
      }

      const sub = search(nextTail, child.key, depth + 1);
      if (sub.exact) {
        return sub;
      }
      if (sub.longestAncestor) {
        const subConsumed = trimmed.length - sub.remainingTail.length;
        if (subConsumed > bestDepthConsumed) {
          bestDepthConsumed = subConsumed;
          bestAncestor = sub.longestAncestor;
          bestTail = sub.remainingTail;
        }
      } else {
        const consumed = trimmed.length - nextTail.length;
        if (consumed > bestDepthConsumed) {
          bestDepthConsumed = consumed;
          bestAncestor = child;
          bestTail = nextTail;
        }
      }
    }

    return {
      ...(bestAncestor ? { longestAncestor: bestAncestor } : {}),
      remainingTail: bestTail,
    };
  };

  return search(raw, startParentKey ?? "", 0);
}

interface CollectionLookupContext {
  allCols: LibraryCollectionWithPath[];
  byKey: Map<string, LibraryCollectionWithPath>;
  byLowerKey: Map<string, LibraryCollectionWithPath>;
  byLowerPath: Map<string, LibraryCollectionWithPath>;
  byLowerName: Map<string, LibraryCollectionWithPath[]>;
}

function createCollectionLookupContext(
  allColsRaw: LibraryCollectionNode[],
): CollectionLookupContext {
  const allCols = buildCollectionPaths(allColsRaw);
  const byKey = new Map(allCols.map((c) => [c.key, c]));
  const byLowerKey = new Map(allCols.map((c) => [c.key.toLowerCase(), c]));
  const byLowerPath = new Map(
    allCols.map((c) => [c.path.replace(/\s+/g, " ").trim().toLowerCase(), c]),
  );
  const byLowerName = new Map<string, LibraryCollectionWithPath[]>();
  for (const col of allCols) {
    const key = col.name.trim().toLowerCase();
    const bucket = byLowerName.get(key) ?? [];
    bucket.push(col);
    byLowerName.set(key, bucket);
  }
  return { allCols, byKey, byLowerKey, byLowerPath, byLowerName };
}

function matchExistingCollection(
  raw: string,
  ctx: CollectionLookupContext,
  explicitParent?: LibraryCollectionWithPath,
): LibraryCollectionWithPath | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  // 1. Direct exact collectionKey match (case-exact, then case-insensitive for 8-char Zotero keys)
  const directKey = ctx.byKey.get(trimmed);
  if (directKey) return directKey;
  if (/^[A-Za-z0-9]{8}$/.test(trimmed)) {
    const ciKey = ctx.byLowerKey.get(trimmed.toLowerCase());
    if (ciKey) return ciKey;
  }

  // 2. Exact full display path BEFORE any delimiter splitting (preserves `/` inside names like `Self/Un Supervised Learning`)
  const collapsedLower = trimmed.replace(/\s+/g, " ").toLowerCase();
  const exactPath = ctx.byLowerPath.get(collapsedLower);
  if (exactPath) return exactPath;

  // 3. Spaced-delimiter normalized path (`" / "`, `">"`, `"›"` without splitting unspaced `Self/Un`)
  const spacedSegs = splitCollectionPathSegments(trimmed);
  if (spacedSegs.length >= 2) {
    const spacedNorm = spacedSegs.join(" / ").replace(/\s+/g, " ").toLowerCase();
    const spacedMatch = ctx.byLowerPath.get(spacedNorm);
    if (spacedMatch) return spacedMatch;
  }

  // 4. Tree-aware greedy prefix walk (handles even unspaced `"Parent/Child/Self/Un Supervised Learning"`)
  const rootWalk = walkExistingCollectionTree(trimmed, ctx.allCols);
  if (rootWalk.exact) return rootWalk.exact;
  if (explicitParent) {
    const parentWalk = walkExistingCollectionTree(trimmed, ctx.allCols, explicitParent.key);
    if (parentWalk.exact) return parentWalk.exact;
  }

  // 5. Exact leaf name match (preferring explicitParent when given, then top-level)
  const nameMatches = ctx.byLowerName.get(collapsedLower);
  if (nameMatches && nameMatches.length > 0) {
    if (explicitParent) {
      const underParent = nameMatches.find((c) => c.parentKey === explicitParent.key);
      if (underParent) return underParent;
    }
    const topLevel = nameMatches.find((c) => !c.parentKey);
    return topLevel ?? nameMatches[0];
  }

  // 6. Unique relative path suffix match (e.g. `"Learning Paradigms / Self/Un Supervised Learning"`)
  if (spacedSegs.length >= 2) {
    const suffixNeedle = ` / ${spacedSegs.join(" / ").replace(/\s+/g, " ").toLowerCase()}`;
    const suffixMatches = ctx.allCols.filter((c) =>
      c.path.replace(/\s+/g, " ").toLowerCase().endsWith(suffixNeedle),
    );
    if (suffixMatches.length === 1) {
      return suffixMatches[0];
    }
  }

  return undefined;
}

function planMissingCollectionChain(
  cleaned: string,
  ctx: CollectionLookupContext,
  explicitParent?: LibraryCollectionWithPath,
): {
  name: string;
  path: string;
  parentKey?: string;
  createChain: string[];
} {
  // 1. Walk the existing tree first to anchor on the deepest existing ancestor (even when ancestor names contain `/`)
  const walk = walkExistingCollectionTree(cleaned, ctx.allCols);
  if (walk.longestAncestor && walk.remainingTail) {
    const tailSegs = splitCollectionPathSegments(walk.remainingTail)
      .map((s) => s.slice(0, 80))
      .filter(Boolean);
    if (tailSegs.length > 0) {
      return {
        name: tailSegs[tailSegs.length - 1]!,
        path: `${walk.longestAncestor.path} / ${tailSegs.join(" / ")}`,
        parentKey: walk.longestAncestor.key,
        createChain: tailSegs,
      };
    }
  }

  if (explicitParent) {
    const subWalk = walkExistingCollectionTree(cleaned, ctx.allCols, explicitParent.key);
    const anchor = subWalk.longestAncestor ?? explicitParent;
    const tailText = subWalk.longestAncestor ? subWalk.remainingTail : cleaned;
    const tailSegs = splitCollectionPathSegments(tailText)
      .map((s) => s.slice(0, 80))
      .filter(Boolean);
    const chain = tailSegs.length > 0 ? tailSegs : [cleaned.slice(0, 80)];
    return {
      name: chain[chain.length - 1]!,
      path: `${anchor.path} / ${chain.join(" / ")}`,
      parentKey: anchor.key,
      createChain: chain,
    };
  }

  // 2. Spaced hierarchical path where an intermediate prefix matches an existing parent (e.g. relative suffix parent)
  const spacedSegs = splitCollectionPathSegments(cleaned)
    .map((s) => s.slice(0, 80))
    .filter(Boolean);
  if (spacedSegs.length >= 2) {
    for (let splitAt = spacedSegs.length - 1; splitAt >= 1; splitAt -= 1) {
      const prefixCandidate = spacedSegs.slice(0, splitAt).join(" / ");
      const matchedParent = matchExistingCollection(prefixCandidate, ctx);
      if (matchedParent) {
        const tailSegs = spacedSegs.slice(splitAt);
        return {
          name: tailSegs[tailSegs.length - 1]!,
          path: `${matchedParent.path} / ${tailSegs.join(" / ")}`,
          parentKey: matchedParent.key,
          createChain: tailSegs,
        };
      }
    }
    // All segments are new: create genuine nested hierarchy instead of a single flat "A / B" name
    return {
      name: spacedSegs[spacedSegs.length - 1]!,
      path: spacedSegs.join(" / "),
      createChain: spacedSegs,
    };
  }

  const singleName = cleaned.slice(0, 80);
  return {
    name: singleName,
    path: singleName,
    createChain: [singleName],
  };
}

/**
 * Resolves one or more requested collection targets (keys, exact names, `"Parent / Child"`
 * paths, or `"Existing Parent / New Subcollection"` specs) against the user's Zotero taxonomy,
 * preserving internal `/` inside collection names and supporting multi-level nested creation.
 * Falls back to content-based matching if no collections were explicitly supplied.
 */
export function resolvePaperImportCollections(
  input: {
    collections?: string[];
    collectionKey?: string;
    collectionName?: string;
    parentCollectionKey?: string;
    title?: string;
    abstractText?: string;
    venue?: string;
  },
  allColsRaw: LibraryCollectionNode[],
): ProposedImportCollectionTarget[] {
  const ctx = createCollectionLookupContext(allColsRaw);
  const explicitParent = input.parentCollectionKey?.trim()
    ? ctx.byKey.get(input.parentCollectionKey.trim())
    : undefined;

  const rawEntries: string[] = [];
  if (Array.isArray(input.collections)) {
    for (const c of input.collections) {
      const cleaned = String(c ?? "").trim();
      if (cleaned) rawEntries.push(cleaned);
    }
  }
  const singleKey = input.collectionKey?.trim();
  const singleName = input.collectionName?.trim();
  if (singleKey) rawEntries.push(singleKey);
  if (singleName) rawEntries.push(singleName);

  const resolved: ProposedImportCollectionTarget[] = [];
  const seenDedupKeys = new Set<string>();

  const pushTarget = (target: ProposedImportCollectionTarget) => {
    const dedupKey = target.key
      ? `key:${target.key}`
      : `new:${target.parentKey ?? ""}:${(target.createChain ?? [target.name]).join(" / ").toLowerCase()}`;
    if (seenDedupKeys.has(dedupKey)) return;
    seenDedupKeys.add(dedupKey);
    resolved.push(target);
  };

  // If both singleKey and singleName refer to the same existing collection, avoid creating a duplicate
  const resolvedSingleKeyCol = singleKey ? ctx.byKey.get(singleKey) : undefined;

  for (const raw of rawEntries) {
    // Skip redundant singleName when singleKey already matched an existing collection with same name or path
    if (
      resolvedSingleKeyCol &&
      raw === singleName &&
      (resolvedSingleKeyCol.name.toLowerCase() === raw.toLowerCase() ||
        resolvedSingleKeyCol.path.toLowerCase() === raw.toLowerCase())
    ) {
      continue;
    }
    const existing = matchExistingCollection(raw, ctx, explicitParent);
    if (existing) {
      pushTarget({
        key: existing.key,
        name: existing.name,
        path: existing.path,
        parentKey: existing.parentKey,
        isNew: false,
      });
      continue;
    }

    // If raw looks like an opaque Zotero key that wasn't found (e.g. from collectionKey), skip creating a garbage collection named after a key
    if (raw === singleKey && /^[A-Z0-9]{8}$/.test(raw)) {
      continue;
    }

    const planned = planMissingCollectionChain(raw, ctx, explicitParent);
    pushTarget({
      name: planned.name,
      path: planned.path,
      ...(planned.parentKey ? { parentKey: planned.parentKey } : {}),
      ...(planned.createChain.length > 1 ? { createChain: planned.createChain } : {}),
      isNew: true,
    });
  }

  if (resolved.length === 0) {
    return suggestCollectionsFromPaperContent(input, ctx.allCols, 2);
  }

  return resolved.slice(0, 4);
}

/**
 * Resolves requested Zotero collection identifiers (collection keys, full `"Parent / Child"` paths
 * with `/`, `>`, or `›` separators, or leaf collection names) against a library's taxonomy for
 * `assign_collections` and search tools. Preserves `/` characters inside collection names
 * (e.g. `"Self/Un Supervised Learning"`).
 *
 * When `options.createIfMissing` is true, unrecognized names or multi-level `"Existing Parent / New Child / Leaf"`
 * paths are returned with `isNew: true` and `createChain` so the Approval Card can preview and atomically
 * create every missing level with the right `parentID` on Approve; otherwise unrecognized inputs are listed
 * in `unresolved` for explicit error reporting.
 */
export function resolveCollectionReferences(
  rawList: string[] | undefined,
  allColsRaw: LibraryCollectionNode[],
  options?: { createIfMissing?: boolean },
): { matched: ProposedCollectionRef[]; unresolved: string[] } {
  const ctx = createCollectionLookupContext(allColsRaw);
  const matched: ProposedCollectionRef[] = [];
  const unresolved: string[] = [];
  const seenDedup = new Set<string>();

  for (const raw of rawList ?? []) {
    const cleaned = String(raw ?? "").trim();
    if (!cleaned) continue;

    const existing = matchExistingCollection(cleaned, ctx);
    if (existing) {
      const dedup = `key:${existing.key}`;
      if (!seenDedup.has(dedup)) {
        seenDedup.add(dedup);
        matched.push({
          key: existing.key,
          name: existing.name,
          path: existing.path,
          parentKey: existing.parentKey,
          isNew: false,
        });
      }
      continue;
    }

    if (options?.createIfMissing && !/^[A-Z0-9]{8}$/.test(cleaned)) {
      const planned = planMissingCollectionChain(cleaned, ctx);
      const dedup = `new:${planned.parentKey ?? ""}:${planned.createChain.join(" / ").toLowerCase()}`;
      if (!seenDedup.has(dedup)) {
        seenDedup.add(dedup);
        matched.push({
          key: dedup,
          name: planned.name,
          path: planned.path,
          ...(planned.parentKey ? { parentKey: planned.parentKey } : {}),
          ...(planned.createChain.length > 1 ? { createChain: planned.createChain } : {}),
          isNew: true,
        });
      }
      continue;
    }

    unresolved.push(cleaned);
  }

  return { matched, unresolved };
}

const NON_PAPER_SLIDE_HOSTS_RE =
  /(?:^|\.)(?:speakerdeck\.com|slideshare\.net|prezi\.com|pitch\.com|slides\.com|canva\.com)$/i;

const NON_PAPER_URL_RULES: Array<{ label: string; token: string; re: RegExp }> = [
  {
    label: "slides",
    token: "slide",
    re: /(?:^|[/_.-])(?:slides?|slide[-_]?deck|pptx?|beamer)(?:[/_.-]|\d|$)/i,
  },
  {
    label: "presentation",
    token: "presentation",
    re: /(?:^|[/_.-])presentations?(?:[/_.-]|\d|$)/i,
  },
  {
    label: "keynote",
    token: "keynote",
    re: /(?:^|[/_.-])keynotes?(?:[/_.-]|\d|$)/i,
  },
  {
    label: "talk deck",
    token: "talk",
    re: /(?:\/talks?\/|[_.-]talk(?:s)?\.pdf(?:[?#]|$))/i,
  },
  {
    label: "lecture slides",
    token: "lecture",
    re: /(?:\/lectures?\/|[_.-]lecture(?:[-_]?\d+)?\.pdf(?:[?#]|$))/i,
  },
  {
    label: "poster",
    token: "poster",
    re: /(?:^|[/_.-])posters?(?:[/_.-]|\d|$)/i,
  },
  {
    label: "supplementary material",
    token: "supplement",
    re: /(?:^|[/_.-])(?:supp(?:lement(?:al|ary)?)?|appendix)(?:[/_.-]|\d|$)/i,
  },
  {
    label: "rebuttal",
    token: "rebuttal",
    re: /(?:^|[/_.-])rebuttal(?:s)?(?:[/_.-]|\d|$)/i,
  },
  {
    label: "non-paper handout/form",
    token: "handout",
    re: /(?:^|[/_.-])(?:brochure|flyer|cfp|call[-_]?for[-_]?papers|copyright|handout|syllabus|cheat[-_]?sheet|cover[-_]?page|erratum|corrigendum)(?:[/_.-]|\d|$)/i,
  },
];

/**
 * Pre-download URL classifier that detects presentation slides, posters, talk decks,
 * supplementary appendices, brochures, and forms before downloading. Respects `expectedTitle`
 * so a real paper *about* posters or slides (e.g., "SlideGen") isn't falsely rejected by URL keywords.
 */
export function getNonPaperUrlReason(rawUrl: string, expectedTitle?: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    NON_PAPER_SLIDE_HOSTS_RE.test(host) ||
    (host === "docs.google.com" && /^\/presentation\b/i.test(parsed.pathname))
  ) {
    return `slide-hosting domain (${host})`;
  }

  // Inspect only pathname + query (never hostname, so domains like openreview.net aren't misread)
  let pathAndQuery = `${parsed.pathname}${parsed.search}`;
  try {
    pathAndQuery = decodeURIComponent(pathAndQuery);
  } catch {
    // Keep raw pathAndQuery if percent-encoding is malformed
  }
  const titleLower = (expectedTitle ?? "").toLowerCase();

  for (const rule of NON_PAPER_URL_RULES) {
    if (rule.re.test(pathAndQuery)) {
      if (titleLower && titleLower.includes(rule.token)) {
        continue;
      }
      return rule.label;
    }
  }
  return null;
}

export function isLikelyNonPaperPdfUrl(rawUrl: string, expectedTitle?: string): boolean {
  return getNonPaperUrlReason(rawUrl, expectedTitle) !== null;
}

/**
 * Normalizes a known paper landing URL (e.g. arXiv `/abs/`, OpenReview `/forum`, ACL Anthology,
 * CVF, NeurIPS, PMLR, bioRxiv, ACM DL) into direct candidate PDF URLs, filtering out non-paper
 * artifacts such as slides or posters.
 */
export function deriveCandidatePdfUrls(input: {
  doi?: string;
  url?: string;
  openAccessPdfUrl?: string;
  title?: string;
}): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();

  const add = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!isSafeHttpUrl(trimmed)) return;
    if (isLikelyNonPaperPdfUrl(trimmed, input.title)) return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    candidates.push(trimmed);
  };

  const deriveFromSingleUrl = (rawUrl?: string): string[] => {
    if (!rawUrl) return [];
    const u = rawUrl.trim();
    const out: string[] = [];

    // Direct PDF URL
    if (/\.pdf(?:[?#]|$)/i.test(u)) {
      out.push(u);
    }

    // arXiv (abs, html, pdf, ar5iv)
    const arxivMatch = u.match(
      /(?:arxiv\.org\/(?:abs|pdf|html)|ar5iv\.labs\.arxiv\.org\/html)\/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?)(?:\.pdf)?(?:[/?#]|$)/i,
    );
    if (arxivMatch?.[1]) {
      out.push(`https://arxiv.org/pdf/${arxivMatch[1]}.pdf`);
    }

    // OpenReview forum -> pdf
    const orMatch = u.match(/openreview\.net\/(?:forum|pdf)\?[^#]*\bid=([A-Za-z0-9_-]+)/i);
    if (orMatch?.[1]) {
      out.push(`https://openreview.net/pdf?id=${encodeURIComponent(orMatch[1])}`);
    }

    // ACL Anthology
    const aclMatch = u.match(/aclanthology\.org\/([A-Za-z0-9._-]+?)(?:\.pdf)?\/?(?:[?#]|$)/i);
    if (aclMatch?.[1] && !/^(?:venues|events|people|volumes|sigs)$/i.test(aclMatch[1])) {
      out.push(`https://aclanthology.org/${aclMatch[1]}.pdf`);
    }

    // CVF Open Access
    const cvfMatch = u.match(
      /^(https?:\/\/openaccess\.thecvf\.com\/content\/[^?#]+?)\/html\/([^/?#]+)\.html(?:[?#]|$)/i,
    );
    if (cvfMatch?.[1] && cvfMatch[2]) {
      out.push(`${cvfMatch[1]}/papers/${cvfMatch[2]}.pdf`);
    }

    // NeurIPS Proceedings
    const neuripsMatch = u.match(
      /^(https?:\/\/(?:proceedings|papers)\.(?:neurips|nips)\.cc\/paper_files\/paper\/\d{4})\/hash\/([a-f0-9]+)-Abstract(-Conference|-Datasets_and_Benchmarks)?\.html/i,
    );
    if (neuripsMatch?.[1] && neuripsMatch[2]) {
      out.push(`${neuripsMatch[1]}/file/${neuripsMatch[2]}-Paper${neuripsMatch[3] ?? ""}.pdf`);
    }

    // PMLR
    const pmlrMatch = u.match(
      /^(https?:\/\/proceedings\.mlr\.press\/v\d+)\/([A-Za-z0-9_-]+)\.html(?:[?#]|$)/i,
    );
    if (pmlrMatch?.[1] && pmlrMatch[2]) {
      out.push(`${pmlrMatch[1]}/${pmlrMatch[2]}/${pmlrMatch[2]}.pdf`);
    }

    // bioRxiv / medRxiv
    const rxivMatch = u.match(
      /^(https?:\/\/(?:www\.)?(?:bio|med)rxiv\.org\/content\/10\.1101\/[0-9.]+(?:v\d+)?)(?:\.full(?:\.pdf)?)?(?:[/?#]|$)/i,
    );
    if (rxivMatch?.[1]) {
      out.push(`${rxivMatch[1]}.full.pdf`);
    }

    // PMC
    const pmcMatch = u.match(
      /^(https?:\/\/(?:pmc\.ncbi\.nlm\.nih\.gov|www\.ncbi\.nlm\.nih\.gov\/pmc)\/articles\/PMC\d+)/i,
    );
    if (pmcMatch?.[1]) {
      out.push(`${pmcMatch[1]}/pdf/`);
    }

    // ACM DL landing URL
    const acmUrlMatch = u.match(/dl\.acm\.org\/doi\/(?:abs\/|fullHtml\/|epdf\/|pdf\/)?(10\.1145\/[^\s?#]+)/i);
    if (acmUrlMatch?.[1]) {
      out.push(`https://dl.acm.org/doi/pdf/${acmUrlMatch[1]}`);
    }

    // Springer / SpringerOpen / BMC landing URL
    const springerUrlMatch = u.match(
      /link\.springer\.com\/(?:article|chapter)\/(10\.\d{4,9}\/[^\s?#]+)/i,
    );
    if (springerUrlMatch?.[1]) {
      out.push(`https://link.springer.com/content/pdf/${springerUrlMatch[1]}.pdf`);
    }

    // Nature / Scientific Reports / Nature Communications
    const natureUrlMatch = u.match(
      /^(https?:\/\/(?:www\.)?nature\.com\/articles\/[A-Za-z0-9._-]+?)(?:\.pdf)?(?:[?#]|$)/i,
    );
    if (natureUrlMatch?.[1]) {
      out.push(`${natureUrlMatch[1]}.pdf`);
    }

    // MDPI open-access articles
    const mdpiUrlMatch = u.match(
      /^(https?:\/\/(?:www\.)?mdpi\.com\/\d{4}-\d{3}[\dX]\/\d+\/\d+\/\d+)(?:\/pdf)?\/?(?:[?#]|$)/i,
    );
    if (mdpiUrlMatch?.[1]) {
      out.push(`${mdpiUrlMatch[1]}/pdf`);
    }

    return out;
  };

  // 1. Explicit openAccessPdfUrl (auto-normalized if it was an arXiv /abs/ or OpenReview /forum link)
  if (input.openAccessPdfUrl) {
    const derivedFromOa = deriveFromSingleUrl(input.openAccessPdfUrl);
    for (const u of derivedFromOa) add(u);
    add(input.openAccessPdfUrl);
  }

  // 2. Derived from primary paper URL
  if (input.url) {
    for (const u of deriveFromSingleUrl(input.url)) add(u);
  }

  // 3. Derived from DOI (arXiv, SpringerOpen/BMC, Nature OA, PLOS, ACM, bioRxiv)
  if (input.doi) {
    const cleanDoi = normalizeDoi(input.doi);
    const arxivDoiMatch = cleanDoi.match(/^10\.48550\/arxiv\.(\d{4}\.\d{4,5}(?:v\d+)?)$/i);
    if (arxivDoiMatch?.[1]) {
      add(`https://arxiv.org/pdf/${arxivDoiMatch[1]}.pdf`);
    }
    if (/^10\.1186\//i.test(cleanDoi)) {
      add(`https://link.springer.com/content/pdf/${cleanDoi}.pdf`);
    }
    const natureDoiMatch = cleanDoi.match(/^10\.1038\/([A-Za-z0-9._-]+)$/i);
    if (natureDoiMatch?.[1]) {
      add(`https://www.nature.com/articles/${natureDoiMatch[1]}.pdf`);
    }
    if (/^10\.1371\/journal\./i.test(cleanDoi)) {
      add(`https://journals.plos.org/plosone/article/file?id=${encodeURIComponent(cleanDoi)}&type=printable`);
    }
    if (/^10\.1145\//i.test(cleanDoi)) {
      add(`https://dl.acm.org/doi/pdf/${cleanDoi}`);
    }
    const rxivDoiMatch = cleanDoi.match(/^10\.1101\/(\d{4}\.\d{2}\.\d{2}\.\d+)$/);
    if (rxivDoiMatch?.[1]) {
      add(`https://www.biorxiv.org/content/10.1101/${rxivDoiMatch[1]}.full.pdf`);
    }
  }

  return candidates;
}

const NON_PAPER_ANCHOR_LABEL_RE =
  /\b(?:slides?|slide\s*deck|presentation|keynote|talk\s*pdf|lecture|poster|supplement(?:al|ary)?|appendix|rebuttal|brochure|flyer|copyright|license|handout|syllabus|erratum|corrigendum)\b/i;
const PAPER_ANCHOR_BOOST_RE =
  /\b(?:paper|full[\s-]*text|article|manuscript|preprint|camera[\s-]*ready|download\s+pdf|pdf)\b/i;

/**
 * Extracts direct research-paper PDF URLs advertised in an academic landing page's HTML
 * (`<meta name="citation_pdf_url">`, `<link rel="alternate" type="application/pdf">`, and
 * paper PDF anchors), filtering out slides, posters, supplements, and forms.
 */
export function extractPdfUrlsFromHtml(
  html: string,
  baseUrl: string,
  expectedTitle?: string,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const pushResolved = (rawHref: string | undefined, target: string[] = out) => {
    if (!rawHref) return;
    const cleaned = unescapeHtmlEntities(rawHref).trim();
    if (!cleaned) return;
    try {
      const resolved = new URL(cleaned, baseUrl).toString();
      if (
        isSafeHttpUrl(resolved) &&
        !isLikelyNonPaperPdfUrl(resolved, expectedTitle) &&
        !seen.has(resolved)
      ) {
        seen.add(resolved);
        target.push(resolved);
      }
    } catch {
      // Ignore malformed href
    }
  };

  // 1. High-confidence Google Scholar / Highwire Press meta tags (both attribute orders)
  const metaTagRe = /<meta\b([^>]+)>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaTagRe.exec(html)) !== null) {
    const attrs = m[1] ?? "";
    const nameMatch = attrs.match(/\b(?:name|property)\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const name = (nameMatch?.[1] ?? nameMatch?.[2] ?? "").trim().toLowerCase();
    if (
      name === "citation_pdf_url" ||
      name === "eprints.document_url" ||
      name === "wkhealth_pdf_url"
    ) {
      const contentMatch = attrs.match(/\bcontent\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      pushResolved(contentMatch?.[1] ?? contentMatch?.[2]);
    }
  }

  // 2. `<link rel="alternate" type="application/pdf" href="...">`
  const linkTagRe = /<link\b([^>]+)>/gi;
  while ((m = linkTagRe.exec(html)) !== null) {
    const attrs = m[1] ?? "";
    if (/\btype\s*=\s*(?:"application\/pdf"|'application\/pdf')/i.test(attrs)) {
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      pushResolved(hrefMatch?.[1] ?? hrefMatch?.[2]);
    }
  }

  // 3. Explicit `.pdf` anchor links — filter out slides/posters/supplements by visible text & attributes,
  //    and prioritize anchors clearly labeled as the paper/full-text PDF.
  const boostedAnchors: string[] = [];
  const otherAnchors: string[] = [];
  const anchorRe = /<a\b([^>]*\bhref\s*=\s*(?:"([^"]+\.pdf(?:[?#][^"]*)?)"|'([^']+\.pdf(?:[?#][^"]*)?)')[^>]*)>([\s\S]*?)<\/a>/gi;
  while ((m = anchorRe.exec(html)) !== null && boostedAnchors.length + otherAnchors.length < 8) {
    const attrs = m[1] ?? "";
    const href = m[2] ?? m[3];
    const innerText = unescapeHtmlEntities((m[4] ?? "").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    const attrTitleMatch = attrs.match(/\b(?:title|aria-label)\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const labelText = `${innerText} ${attrTitleMatch?.[1] ?? attrTitleMatch?.[2] ?? ""}`.trim();
    if (labelText && NON_PAPER_ANCHOR_LABEL_RE.test(labelText)) {
      continue;
    }
    if (labelText && PAPER_ANCHOR_BOOST_RE.test(labelText)) {
      pushResolved(href, boostedAnchors);
    } else {
      pushResolved(href, otherAnchors);
    }
  }

  return [...out, ...boostedAnchors, ...otherAnchors].slice(0, 6);
}

/**
 * Parses an arXiv Atom XML search response and returns the direct PDF URL ONLY when an entry's
 * title closely matches `expectedTitle` (preventing false-positive PDF attachments).
 */
export function extractArxivPdfFromAtomXml(xml: string, expectedTitle: string): string | null {
  const normExpected = expectedTitle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (normExpected.length < 8) return null;
  const expectedWords = normExpected.split(" ").filter((w) => w.length >= 2);
  if (expectedWords.length === 0) return null;
  const expectedSet = new Set(expectedWords);

  const entryRe = /<entry\b[\s\S]*?<\/entry>/gi;
  let m: RegExpExecArray | null;
  while ((m = entryRe.exec(xml)) !== null) {
    const entry = m[0];
    const titleMatch = entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const idMatch = entry.match(/<id[^>]*>([\s\S]*?)<\/id>/i);
    if (!titleMatch?.[1] || !idMatch?.[1]) continue;
    const rawEntryTitle = unescapeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim();
    const normEntry = rawEntryTitle
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    if (!normEntry) continue;

    let matches = normEntry === normExpected;
    if (!matches) {
      const entryWords = normEntry.split(" ").filter((w) => w.length >= 2);
      const entrySet = new Set(entryWords);
      let shared = 0;
      for (const w of expectedSet) {
        if (entrySet.has(w)) shared += 1;
      }
      const precision = shared / Math.max(1, entrySet.size);
      const recall = shared / Math.max(1, expectedSet.size);
      matches = precision >= 0.85 && recall >= 0.85;
    }

    if (matches) {
      const idStr = idMatch[1].trim();
      const arxivIdMatch = idStr.match(
        /arxiv\.org\/abs\/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7}(?:v\d+)?)/i,
      );
      if (arxivIdMatch?.[1]) {
        return `https://arxiv.org/pdf/${arxivIdMatch[1]}.pdf`;
      }
    }
  }
  return null;
}

/**
 * Verifies that a downloaded binary buffer is a real PDF (`%PDF-` header within the first 1 KB
 * and non-HTML payload) so paywall/CAPTCHA HTML pages are never attached as corrupt PDFs.
 */
export function isValidPdfBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 1024) return false;
  const headerLen = Math.min(bytes.byteLength, 1024);
  let leadingText = "";
  for (let i = 0; i < Math.min(headerLen, 64); i += 1) {
    leadingText += String.fromCharCode(bytes[i]!);
  }
  if (/^\s*(?:<!doctype\s+html|<html\b|<head\b|<script\b)/i.test(leadingText)) {
    return false;
  }
  // Search for `%PDF-` (0x25 0x50 0x44 0x46 0x2D) inside first 1024 bytes
  for (let i = 0; i <= headerLen - 5; i += 1) {
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Generates a clean, cross-platform filesystem-safe PDF basename for Zotero stored attachments.
 */
export function buildSafePdfBaseName(
  title: string,
  firstAuthor?: string,
  year?: number,
): string {
  const authorSurname = firstAuthor?.trim().split(/\s+/).pop()?.replace(/[^A-Za-z0-9\u4e00-\u9fff-]/g, "") ?? "";
  const cleanTitle = title
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 72)
    .replace(/[. ]+$/, "")
    .trim();
  const parts = [authorSurname, year ? String(year) : "", cleanTitle].filter(Boolean);
  const combined = parts.join(" - ").slice(0, 100).replace(/[. ]+$/, "").trim();
  return combined || "Imported Paper";
}

function titlesCloselyMatch(candidateTitle: string, expectedTitle: string): boolean {
  const normExpected = expectedTitle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  const normCand = candidateTitle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!normExpected || !normCand) return false;
  if (normCand === normExpected) return true;
  const expectedWords = normExpected.split(" ").filter((w) => w.length >= 2);
  const candWords = normCand.split(" ").filter((w) => w.length >= 2);
  if (expectedWords.length === 0 || candWords.length === 0) return false;
  const expectedSet = new Set(expectedWords);
  const candSet = new Set(candWords);
  let shared = 0;
  for (const w of expectedSet) {
    if (candSet.has(w)) shared += 1;
  }
  return shared / expectedSet.size >= 0.85 && shared / candSet.size >= 0.85;
}

/**
 * Extracts verified open-access PDF URLs (direct `openAccessPdf.url` AND `externalIds.ArXiv`)
 * from Semantic Scholar Graph API responses (`/paper/DOI:...` or `/paper/search`).
 */
export function parseSemanticScholarPdfUrls(
  json: unknown,
  expectedTitle?: string,
): string[] {
  if (!json || typeof json !== "object") return [];
  const root = json as {
    title?: string;
    openAccessPdf?: { url?: string | null } | null;
    externalIds?: { ArXiv?: string | null } | null;
    data?: Array<{
      title?: string;
      openAccessPdf?: { url?: string | null } | null;
      externalIds?: { ArXiv?: string | null } | null;
    }>;
  };

  const candidates = Array.isArray(root.data) ? root.data : [root];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string | null) => {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (
      isSafeHttpUrl(trimmed) &&
      !isLikelyNonPaperPdfUrl(trimmed, expectedTitle) &&
      !seen.has(trimmed)
    ) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  };

  for (const entry of candidates) {
    if (!entry || typeof entry !== "object") continue;
    // When parsing search results (`data[]`), strictly verify title match so we never attach the wrong paper
    if (Array.isArray(root.data) && expectedTitle) {
      if (!entry.title || !titlesCloselyMatch(entry.title, expectedTitle)) {
        continue;
      }
    }
    const arxivId = entry.externalIds?.ArXiv?.trim();
    if (arxivId && /^(?:\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7})$/i.test(arxivId)) {
      add(`https://arxiv.org/pdf/${arxivId}.pdf`);
    }
    const oaUrl = entry.openAccessPdf?.url?.trim();
    if (oaUrl) {
      for (const derived of deriveCandidatePdfUrls({ openAccessPdfUrl: oaUrl })) {
        add(derived);
      }
      add(oaUrl);
    }
  }
  return out;
}

/**
 * Extracts open-access PDF URLs from Europe PMC REST API responses.
 */
export function parseEuropePmcPdfUrls(json: unknown): string[] {
  if (!json || typeof json !== "object") return [];
  const results = (
    json as {
      resultList?: {
        result?: Array<{
          pmcid?: string;
          fullTextUrlList?: {
            fullTextUrl?: Array<{
              documentStyle?: string;
              availabilityCode?: string;
              availability?: string;
              url?: string;
            }>;
          };
        }>;
      };
    }
  ).resultList?.result;
  if (!Array.isArray(results)) return [];

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (isSafeHttpUrl(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  };

  for (const item of results.slice(0, 2)) {
    const urls = item?.fullTextUrlList?.fullTextUrl ?? [];
    for (const entry of urls) {
      const style = String(entry?.documentStyle ?? "").toLowerCase();
      const avail = `${entry?.availabilityCode ?? ""} ${entry?.availability ?? ""}`.toLowerCase();
      if (style === "pdf" && (avail.includes("oa") || avail.includes("open") || avail.includes("free"))) {
        add(entry?.url);
      }
    }
    if (typeof item?.pmcid === "string" && /^PMC\d+$/i.test(item.pmcid.trim())) {
      add(`https://europepmc.org/backend/ptpmcrender.fcgi?accid=${item.pmcid.trim()}&blobtype=pdf`);
    }
  }
  return out;
}

/**
 * Safely converts a binary HTTP response (`ArrayBuffer` or `TypedArray`, including
 * cross-compartment Gecko `ArrayBuffer`s returned by `Zotero.HTTP.request`) into a
 * local-compartment `Uint8Array` so `isValidPdfBuffer()` and `IOUtils.write()` never fail
 * due to cross-realm `instanceof ArrayBuffer === false`.
 */
export function extractBytesFromHttpResponse(
  raw: unknown,
  remoteUint8ArrayCtor?: typeof Uint8Array,
): Uint8Array | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw instanceof Uint8Array) {
    return raw;
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }

  const tag = Object.prototype.toString.call(raw);
  const maybeBuf = raw as {
    byteLength?: number;
    buffer?: unknown;
    byteOffset?: number;
    length?: number;
    [idx: number]: number;
  };

  if (
    tag === "[object ArrayBuffer]" ||
    (typeof maybeBuf.byteLength === "number" && !("buffer" in maybeBuf))
  ) {
    const byteLen = maybeBuf.byteLength ?? 0;
    if (byteLen <= 0) return null;
    try {
      const view = new Uint8Array(raw as ArrayBuffer);
      if (view.byteLength === byteLen) {
        const localCopy = new Uint8Array(byteLen);
        localCopy.set(view);
        return localCopy;
      }
    } catch {
      // Fall through to remote Uint8Array constructor
    }
    if (remoteUint8ArrayCtor) {
      try {
        const remoteView = new remoteUint8ArrayCtor(raw as ArrayBuffer);
        const localCopy = new Uint8Array(remoteView.length);
        localCopy.set(remoteView);
        return localCopy;
      } catch {
        // Fall through
      }
    }
    return null;
  }

  if (
    /^\[object (?:Uint8Array|Int8Array|Uint8ClampedArray|DataView)\]$/.test(tag) ||
    typeof maybeBuf.length === "number"
  ) {
    const len =
      typeof maybeBuf.length === "number" ? maybeBuf.length : (maybeBuf.byteLength ?? 0);
    if (len <= 0) return null;
    try {
      const localCopy = new Uint8Array(len);
      localCopy.set(raw as ArrayLike<number>);
      return localCopy;
    } catch {
      const localCopy = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) {
        localCopy[i] = maybeBuf[i] ?? 0;
      }
      return localCopy;
    }
  }

  return null;
}

const SLIDE_CREATOR_RE =
  /\b(?:powerpoint|keynote|google\s+slides|libreoffice\s+impress|openoffice\s+impress|beamer|slidev|reveal\.js|marp|prezi|pitch\.com|slides\.com)\b/i;

const NON_PAPER_PDF_TITLE_RULES: Array<{ label: string; token: string; re: RegExp }> = [
  { label: "slides", token: "slide", re: /\b(?:slides?|slide\s*deck)\b/i },
  { label: "presentation", token: "presentation", re: /\bpresentation\b/i },
  { label: "keynote", token: "keynote", re: /\bkeynote\b/i },
  { label: "poster", token: "poster", re: /\bposter\b/i },
  { label: "lecture notes", token: "lecture", re: /\blecture\s*(?:notes?|slides?|\d+)\b/i },
  {
    label: "supplementary material",
    token: "supplement",
    re: /\bsupplement(?:al|ary)\s+(?:material|information|appendix|figures?|tables?)\b/i,
  },
  { label: "rebuttal", token: "rebuttal", re: /\brebuttal\b/i },
  { label: "handout/syllabus", token: "syllabus", re: /\b(?:syllabus|handout|erratum|corrigendum)\b/i },
];

function decodeBytesLatin1Slice(bytes: Uint8Array, start: number, end: number): string {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.byteLength, end);
  if (safeEnd <= safeStart) return "";
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = safeStart; i < safeEnd; i += step) {
    const slice = bytes.subarray(i, Math.min(safeEnd, i + step));
    chunks.push(String.fromCharCode(...slice));
  }
  return chunks.join("");
}

function decodePdfStringValue(literal?: string, hex?: string): string {
  if (typeof literal === "string") {
    return literal
      .replace(/\\([()\\])/g, "$1")
      .replace(/\\[0-7]{1,3}/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  if (typeof hex === "string") {
    const cleanHex = hex.replace(/\s+/g, "");
    if (cleanHex.length < 2) return "";
    // UTF-16BE BOM (`FEFF`) — commonly emitted by PowerPoint & Keynote
    if (/^feff/i.test(cleanHex)) {
      let decoded = "";
      for (let i = 4; i + 3 < cleanHex.length; i += 4) {
        const code = Number.parseInt(cleanHex.slice(i, i + 4), 16);
        if (Number.isFinite(code) && code >= 32) {
          decoded += String.fromCharCode(code);
        }
      }
      return decoded.replace(/\s+/g, " ").trim();
    }
    let decoded = "";
    for (let i = 0; i + 1 < cleanHex.length; i += 2) {
      const code = Number.parseInt(cleanHex.slice(i, i + 2), 16);
      if (Number.isFinite(code) && code >= 32 && code < 127) {
        decoded += String.fromCharCode(code);
      }
    }
    return decoded.replace(/\s+/g, " ").trim();
  }
  return "";
}

function extractPdfInfoValues(pdfText: string, key: "Creator" | "Producer" | "Title"): string[] {
  const values: string[] = [];
  const re = new RegExp(`/${key}\\s*(?:\\(([^)]{1,300})\\)|<([0-9a-fA-F\\s]{2,600})>)`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(pdfText)) !== null && values.length < 4) {
    const decoded = decodePdfStringValue(m[1], m[2]);
    if (decoded) values.push(decoded);
  }
  if (key === "Creator") {
    const xmp = pdfText.match(/<xmp:CreatorTool[^>]*>([\s\S]{1,200}?)<\/xmp:CreatorTool>/i);
    if (xmp?.[1]) values.push(unescapeHtmlEntities(xmp[1]).trim());
  } else if (key === "Producer") {
    const xmp = pdfText.match(/<pdf:Producer[^>]*>([\s\S]{1,200}?)<\/pdf:Producer>/i);
    if (xmp?.[1]) values.push(unescapeHtmlEntities(xmp[1]).trim());
  } else if (key === "Title") {
    const xmp = pdfText.match(
      /<dc:title[^>]*>[\s\S]{0,120}?<rdf:li[^>]*>([\s\S]{1,240}?)<\/rdf:li>/i,
    );
    if (xmp?.[1]) values.push(unescapeHtmlEntities(xmp[1]).trim());
  }
  return values;
}

/**
 * Inspects a downloaded PDF's structural metadata and page geometry to confirm it is a
 * scholarly paper rather than presentation slides (PowerPoint, Keynote, Google Slides,
 * Beamer, 16:9 / 4:3 landscape decks), a conference poster, or supplementary/handout files.
 */
export function inspectDownloadedPdfIsPaper(
  bytes: Uint8Array,
  options?: { expectedTitle?: string; url?: string },
): { isPaper: boolean; reason?: string } {
  if (!isValidPdfBuffer(bytes)) {
    return { isPaper: false, reason: "Downloaded file is not a valid PDF" };
  }
  if (options?.url) {
    const urlReason = getNonPaperUrlReason(options.url, options.expectedTitle);
    if (urlReason) {
      return { isPaper: false, reason: `Skipped non-paper PDF URL (${urlReason})` };
    }
  }

  // Scan head + tail (up to 256 KB each) so multi-MB papers inspect in < 2ms
  const WINDOW_BYTES = 262_144;
  const pdfText =
    bytes.byteLength <= WINDOW_BYTES * 2
      ? decodeBytesLatin1Slice(bytes, 0, bytes.byteLength)
      : `${decodeBytesLatin1Slice(bytes, 0, WINDOW_BYTES)}\n${decodeBytesLatin1Slice(bytes, bytes.byteLength - WINDOW_BYTES, bytes.byteLength)}`;

  // 1. Authoring software check (PowerPoint, Keynote, Google Slides, Impress, Beamer, etc.)
  const creatorValues = [
    ...extractPdfInfoValues(pdfText, "Creator"),
    ...extractPdfInfoValues(pdfText, "Producer"),
  ];
  for (const val of creatorValues) {
    const match = val.match(SLIDE_CREATOR_RE);
    if (match?.[0]) {
      return {
        isPaper: false,
        reason: `Skipped presentation slides (created with ${match[0]})`,
      };
    }
  }

  // 2. Full-screen presentation mode in PDF catalog (set by Beamer/Keynote/PowerPoint decks)
  if (/\/PageMode\s*\/FullScreen\b/.test(pdfText)) {
    return {
      isPaper: false,
      reason: "Skipped presentation deck (/PageMode /FullScreen)",
    };
  }

  // 3. Embedded PDF Title metadata check (respecting expectedTitle)
  const expectedLower = (options?.expectedTitle ?? "").toLowerCase();
  const titleValues = extractPdfInfoValues(pdfText, "Title");
  for (const pdfTitle of titleValues) {
    for (const rule of NON_PAPER_PDF_TITLE_RULES) {
      if (rule.re.test(pdfTitle)) {
        if (expectedLower && expectedLower.includes(rule.token)) {
          continue;
        }
        return {
          isPaper: false,
          reason: `Skipped non-paper PDF (${rule.label} in PDF title)`,
        };
      }
    }
  }

  // 4. Page geometry check (`/MediaBox` + local `/Rotate` for landscape slide decks & giant posters)
  const mediaBoxRe =
    /\/MediaBox\s*\[\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\]/g;
  const boxes: Array<{ w: number; h: number }> = [];
  let mb: RegExpExecArray | null;
  while ((mb = mediaBoxRe.exec(pdfText)) !== null && boxes.length < 40) {
    const rawW = Math.abs(Number(mb[3]) - Number(mb[1]));
    const rawH = Math.abs(Number(mb[4]) - Number(mb[2]));
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW < 200 || rawH < 150) {
      continue;
    }
    const localWindow = pdfText.slice(Math.max(0, mb.index - 180), mb.index + mb[0].length + 180);
    const rotMatch = localWindow.match(/\/Rotate\s+(90|270)\b/);
    const w = rotMatch ? rawH : rawW;
    const h = rotMatch ? rawW : rawH;
    boxes.push({ w, h });
  }

  if (boxes.length > 0) {
    const landscapeCount = boxes.filter((b) => b.w / b.h >= 1.15).length;
    if (landscapeCount / boxes.length >= 0.75) {
      return {
        isPaper: false,
        reason: "Skipped landscape PDF (likely presentation slides, not a portrait paper)",
      };
    }

    // Detect oversized single-sheet conference posters (A0/A1/36x48in >= 1400 pt)
    let maxDeclaredPages = 0;
    const countRe = /\/Count\s+(\d+)\b/g;
    let cm: RegExpExecArray | null;
    while ((cm = countRe.exec(pdfText)) !== null) {
      const n = Number(cm[1]);
      if (Number.isFinite(n) && n > maxDeclaredPages && n < 10_000) {
        maxDeclaredPages = n;
      }
    }
    const estimatedPages = maxDeclaredPages > 0 ? maxDeclaredPages : boxes.length;
    if (estimatedPages <= 2 && boxes.every((b) => Math.max(b.w, b.h) >= 1400)) {
      return {
        isPaper: false,
        reason: "Skipped oversized single-sheet PDF (likely a conference poster)",
      };
    }
  }

  return { isPaper: true };
}
