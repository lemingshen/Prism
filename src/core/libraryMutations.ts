/**
 * Pure TypeScript engines for Epic 7 (Safe Library Organization & Note Authoring):
 * - FR-7.1 Diff builders for metadata, tags, collections, and notes
 * - FR-7.2 Venue normalization and metadata audit
 * - FR-7.3 Rich Markdown -> Zotero Note HTML (tables, LaTeX math, embedded images, zotero:// links)
 *   and surgical note patching with multi-occurrence disambiguation + unified line diffs
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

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
} from "./types";

export const METADATA_FIELD_LABELS: Record<string, string> = {
  title: "Title",
  date: "Date",
  publicationTitle: "Publication / Venue",
  proceedingsTitle: "Proceedings",
  conferenceName: "Conference",
  DOI: "DOI",
  url: "URL",
  abstractNote: "Abstract",
  volume: "Volume",
  issue: "Issue",
  pages: "Pages",
  publisher: "Publisher",
  language: "Language",
  shortTitle: "Short Title",
};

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
    } else if (field === "publicationTitle" || field === "proceedingsTitle" || field === "conferenceName") {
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
      field !== "conferenceName"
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
