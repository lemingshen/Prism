import hljs from "highlight.js/lib/common";
import MarkdownIt from "markdown-it";
import type { CitationAnchor } from "../types";
import { resolveEmojiShortcode } from "./inlineExtras";
import { renderLatexWithKatex } from "./katexRenderer";
import { parseMermaidDiagram, sanitizeInlineSvg, type MermaidDiagramSvg } from "./mermaidSvg";

export interface RenderedCodeBlockEntry {
  index: number;
  language: string;
  code: string;
  mermaid: MermaidDiagramSvg | null;
  sanitizedSvg: string | null;
}

export interface RenderedCitationEntry {
  index: number;
  label: string;
  citation?: CitationAnchor;
}

export interface RenderedMarkdownDocument {
  html: string;
  codeBlocks: RenderedCodeBlockEntry[];
  citations: RenderedCitationEntry[];
}

function escapeAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildCitationIndex(citations: CitationAnchor[]): Map<string, CitationAnchor> {
  const map = new Map<string, CitationAnchor>();
  citations.forEach((cit, idx) => {
    map.set(String(idx + 1), cit);
    if (cit.id) map.set(cit.id, cit);
    if (cit.label) map.set(cit.label.toLowerCase(), cit);
  });
  return map;
}

/**
 * Normalizes blank lines that some LLMs insert between GFM table rows while strictly preserving
 * fenced code blocks and math blocks untouched.
 */
function normalizeLooseGfmTables(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inFence = false;
  const isSep = (s: string) =>
    s.includes("|") && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(s);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (!inFence && trimmed === "") {
      const prev = (out[out.length - 1] ?? "").trim();
      const next = (lines[i + 1] ?? "").trim();
      const nextAfter = (lines[i + 2] ?? "").trim();
      // Never merge two distinct tables when `next` is the header of a new table followed by its separator row
      const nextStartsNewTable = next.includes("|") && isSep(nextAfter);
      if (
        !nextStartsNewTable &&
        prev.includes("|") &&
        next.includes("|") &&
        (isSep(next) || isSep(prev) || (prev.startsWith("|") && next.startsWith("|")))
      ) {
        continue;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}

function highlightCodeWithHljs(code: string, language: string): string {
  const lang = language.trim().toLowerCase();
  if (lang && hljs.getLanguage(lang)) {
    try {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch {
      // Fallback to escaped code
    }
  }
  return escapeAttr(code);
}

/**
 * Off-the-shelf `markdown-it` + `KaTeX` + `highlight.js` renderer plugin supporting:
 * - Full CommonMark + GFM (headings H1-H6, bold/italic/strikethrough, tables, task lists,
 *   nested lists, blockquotes, horizontal rules, links, images, fenced/indented code)
 * - Full LaTeX math via KaTeX (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`)
 * - Syntax highlighting via highlight.js + Mermaid/SVG interactive diagram blocks
 * - Interactive grounded Zotero citation chips (`[1]`, `[p. 4]`, `[Smith et al., 2024, p. 4]`)
 */
function createPrismMarkdownIt(): InstanceType<typeof MarkdownIt> {
  const md = new MarkdownIt({
    html: false,
    xhtmlOut: false,
    breaks: true,
    linkify: true,
    typographer: false,
  });

  // Strict link protocol allowlist (allows http, https, zotero, mailto, local anchors, data:image; blocks javascript:, vbscript:, etc.)
  md.validateLink = (url: string): boolean => {
    const trimmed = url.trim().toLowerCase();
    return (
      trimmed.startsWith("https://") ||
      trimmed.startsWith("http://") ||
      trimmed.startsWith("zotero://") ||
      trimmed.startsWith("mailto:") ||
      trimmed.startsWith("#") ||
      trimmed.startsWith("data:image/")
    );
  };

  // Block Math rule: `$$...$$` (single or multi-line, including unclosed streaming block) and `\[...\]`
  md.block.ruler.before(
    "fence",
    "prism_math_block",
    (state, startLine, endLine, silent) => {
      const startPos = state.bMarks[startLine]! + state.tShift[startLine]!;
      const maxPos = state.eMarks[startLine]!;
      const firstLine = state.src.slice(startPos, maxPos).trim();

      let openDelim: "$$" | "\\[" | null = null;
      let closeDelim: "$$" | "\\]" | null = null;
      if (firstLine.startsWith("$$")) {
        openDelim = "$$";
        closeDelim = "$$";
      } else if (firstLine.startsWith("\\[")) {
        openDelim = "\\[";
        closeDelim = "\\]";
      }
      if (!openDelim || !closeDelim) {
        return false;
      }
      if (silent) {
        return true;
      }

      // Single-line display math: `$$ E = mc^2 $$` or `\[ E = mc^2 \]`
      if (firstLine.length > 4 && firstLine.endsWith(closeDelim)) {
        const latex = firstLine.slice(2, -2).trim();
        const token = state.push("prism_math_block", "div", 0);
        token.block = true;
        token.content = latex;
        token.map = [startLine, startLine + 1];
        state.line = startLine + 1;
        return true;
      }

      const mathLines: string[] = [];
      const firstRest = firstLine.slice(2).trim();
      if (firstRest) mathLines.push(firstRest);

      let nextLine = startLine + 1;
      while (nextLine < endLine) {
        const lineStart = state.bMarks[nextLine]! + state.tShift[nextLine]!;
        const lineMax = state.eMarks[nextLine]!;
        const rawLine = state.src.slice(lineStart, lineMax);
        const trimmedLine = rawLine.trim();
        if (trimmedLine.endsWith(closeDelim)) {
          const before = trimmedLine.slice(0, -closeDelim.length).trim();
          if (before) mathLines.push(before);
          nextLine += 1;
          break;
        }
        mathLines.push(rawLine);
        nextLine += 1;
      }

      const token = state.push("prism_math_block", "div", 0);
      token.block = true;
      token.content = mathLines.join("\n").trim();
      token.map = [startLine, nextLine];
      state.line = nextLine;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote", "list"] },
  );

  // Inline Math rule: `$...$` (excluding currency like `$10 and $20`) and `\(...\)`
  md.inline.ruler.before("escape", "prism_math_inline", (state, silent) => {
    const src = state.src;
    const pos = state.pos;
    const max = state.posMax;

    // 1. `\(...\)` inline math
    if (src.charCodeAt(pos) === 0x5c /* \ */ && pos + 1 < max && src.charCodeAt(pos + 1) === 0x28 /* ( */) {
      const end = src.indexOf("\\)", pos + 2);
      if (end > pos + 2 && end < max) {
        if (!silent) {
          const token = state.push("prism_math_inline", "span", 0);
          token.content = src.slice(pos + 2, end).trim();
        }
        state.pos = end + 2;
        return true;
      }
    }

    // 2. `$...$` inline math (skip `$$`, leading space, or escaped `\$`)
    if (src.charCodeAt(pos) === 0x24 /* $ */) {
      if (pos + 1 >= max) return false;
      const nextCh = src.charCodeAt(pos + 1);
      if (nextCh === 0x24 || nextCh === 0x20 || nextCh === 0x09 || nextCh === 0x0a) {
        return false;
      }
      let end = -1;
      for (let j = pos + 1; j < max; j += 1) {
        const ch = src.charCodeAt(j);
        if (ch === 0x5c /* \ */) {
          j += 1;
          continue;
        }
        if (ch === 0x0a) {
          break;
        }
        if (ch === 0x24 /* $ */) {
          const prevCh = src.charCodeAt(j - 1);
          if (prevCh !== 0x20 && prevCh !== 0x09) {
            end = j;
            break;
          }
        }
      }
      if (end > pos + 1) {
        const candidate = src.slice(pos + 1, end);
        // Reject currency pairs like `$10 and $20`
        if (!/^\d[\d,.]*\s+[A-Za-z]/.test(candidate)) {
          if (!silent) {
            const token = state.push("prism_math_inline", "span", 0);
            token.content = candidate.trim();
          }
          state.pos = end + 1;
          return true;
        }
      }
    }

    return false;
  });

  // Safe inline HTML formatting subset (`<sub>`, `<sup>`, `<s>`, `<del>`, `<mark>`, `<u>`, `<kbd>`, `<abbr title="...">`)
  // while keeping `html: false` so `<script>`, `<iframe>`, and event handlers stay 100% escaped/XSS-safe.
  md.inline.ruler.before("html_inline", "prism_safe_html_inline", (state, silent) => {
    const src = state.src;
    const pos = state.pos;
    if (src.charCodeAt(pos) !== 0x3c /* < */) return false;
    const rest = src.slice(pos, state.posMax);

    const abbrMatch = rest.match(
      /^<abbr(?:\s+title=(?:"([^"]*)"|'([^']*)'))?\s*>([\s\S]+?)<\/abbr>/i,
    );
    if (abbrMatch && abbrMatch[3]) {
      if (!silent) {
        const token = state.push("prism_safe_html_inline", "abbr", 0);
        token.meta = {
          tag: "abbr",
          title: abbrMatch[1] ?? abbrMatch[2] ?? "",
          inner: abbrMatch[3],
        };
      }
      state.pos += abbrMatch[0].length;
      return true;
    }

    const tagMatch = rest.match(/^<(sub|sup|del|s|mark|u|kbd)>([\s\S]+?)<\/\1>/i);
    if (tagMatch && tagMatch[1] && tagMatch[2]) {
      if (!silent) {
        const token = state.push("prism_safe_html_inline", tagMatch[1].toLowerCase(), 0);
        token.meta = {
          tag: tagMatch[1].toLowerCase(),
          inner: tagMatch[2],
        };
      }
      state.pos += tagMatch[0].length;
      return true;
    }

    return false;
  });

  // Inline `==highlight==`, `~sub~`, `^sup^`, and `:emoji:` shortcodes
  md.inline.ruler.before("emphasis", "prism_inline_extras", (state, silent) => {
    const src = state.src;
    const pos = state.pos;
    const ch = src.charCodeAt(pos);
    const rest = src.slice(pos, state.posMax);

    // `:emoji:` shortcode
    if (ch === 0x3a /* : */) {
      const m = rest.match(/^:([a-z0-9_+-]{2,32}):/i);
      if (m && m[1]) {
        const emoji = resolveEmojiShortcode(m[1]);
        if (emoji) {
          if (!silent) {
            const token = state.push("text", "", 0);
            token.content = emoji;
          }
          state.pos += m[0].length;
          return true;
        }
      }
      return false;
    }

    // `==highlight==`
    if (ch === 0x3d /* = */ && rest.startsWith("==")) {
      const m = rest.match(/^==(?!\s)([^=\n]*[^=\s\n])==/);
      if (m && m[1]) {
        if (!silent) {
          const token = state.push("prism_safe_html_inline", "mark", 0);
          token.meta = { tag: "mark", inner: m[1] };
        }
        state.pos += m[0].length;
        return true;
      }
      return false;
    }

    // `^sup^` (no inner whitespace so plain expressions like `2^3 + 4^5` stay untouched)
    if (ch === 0x5e /* ^ */) {
      const m = rest.match(/^\^([^\s^]+)\^/);
      if (m && m[1]) {
        if (!silent) {
          const token = state.push("prism_safe_html_inline", "sup", 0);
          token.meta = { tag: "sup", inner: m[1] };
        }
        state.pos += m[0].length;
        return true;
      }
      return false;
    }

    // `~sub~` (no inner whitespace & exclude `~~strikethrough~~`)
    if (ch === 0x7e /* ~ */ && !rest.startsWith("~~")) {
      const m = rest.match(/^~([^\s~]+)~(?!~)/);
      if (m && m[1]) {
        if (!silent) {
          const token = state.push("prism_safe_html_inline", "sub", 0);
          token.meta = { tag: "sub", inner: m[1] };
        }
        state.pos += m[0].length;
        return true;
      }
      return false;
    }

    return false;
  });

  // Inline Citation Chip rule: `[1]`, `[1, 2]`, `[p. 4]`, `[S1]`, `[Smith et al., 2024, p. 4]`
  md.inline.ruler.before("link", "prism_citation", (state, silent) => {
    const src = state.src;
    const pos = state.pos;
    if (src.charCodeAt(pos) !== 0x5b /* [ */) {
      return false;
    }
    const rest = src.slice(pos, state.posMax);
    // Do not hijack Markdown links `[label](url)` or reference links `[label][ref]`
    const closeIdx = rest.indexOf("]");
    if (closeIdx <= 1) return false;
    const afterClose = rest[closeIdx + 1];
    if (afterClose === "(" || afterClose === "[") {
      return false;
    }

    const env = (state.env ?? {}) as {
      citationAnchors?: CitationAnchor[];
      citationIndex?: Map<string, CitationAnchor>;
      collectedCitations?: RenderedCitationEntry[];
    };
    const anchors = env.citationAnchors ?? [];
    const citIndex = env.citationIndex ?? new Map<string, CitationAnchor>();
    const collected = env.collectedCitations;

    const multiNumMatch = anchors.length > 0 ? rest.match(/^\[(\d+(?:\s*,\s*\d+)+)\]/) : null;
    if (multiNumMatch) {
      if (!silent) {
        const parts = multiNumMatch[1]!.split(",").map((s) => s.trim()).filter(Boolean);
        for (const num of parts) {
          const matched = citIndex.get(num) ?? citIndex.get(num.toLowerCase());
          const entryIdx = collected ? collected.length : 0;
          const label = matched?.label ?? num;
          collected?.push({ index: entryIdx, label, citation: matched });
          const token = state.push("prism_citation", "button", 0);
          token.meta = { index: entryIdx, label, grounded: Boolean(matched) };
        }
      }
      state.pos += multiNumMatch[0].length;
      return true;
    }

    const citMatch = rest.match(
      /^\[(\d+|S\d+|pp?\.\s*\d+(?:[-–]\d+)?|[\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+(?:19|20)\d{2}[a-z]?(?:,\s*pp?\.\s*\d+(?:[-–]\d+)?)?)\]/iu,
    );
    if (!citMatch) {
      return false;
    }
    const inner = citMatch[1]!.trim();
    // Avoid hijacking plain numeric array indices (`arr[1]`) when no citation anchors exist
    if (/^\d+$/.test(inner) && anchors.length === 0) {
      return false;
    }
    if (!silent) {
      const lowerInner = inner.toLowerCase();
      const pageNumFromInner = inner.match(/pp?\.\s*(\d+)/i)?.[1];
      const matched =
        citIndex.get(inner) ??
        citIndex.get(lowerInner) ??
        (pageNumFromInner
          ? anchors.find((c) => {
              const samePage = c.pageNumber === Number(pageNumFromInner);
              if (!samePage) return false;
              const surname = inner.match(/^([\p{L}][\p{L}.'-]*)/u)?.[1]?.toLowerCase();
              if (!surname || surname === "p" || surname === "pp") return true;
              return (
                (c.label ?? "").toLowerCase().includes(surname) ||
                (c.paperTitle ?? "").toLowerCase().includes(surname)
              );
            })
          : undefined) ??
        anchors.find((c) => `p. ${c.pageNumber}` === lowerInner);
      const entryIdx = collected ? collected.length : 0;
      const label = matched?.label ?? inner;
      collected?.push({ index: entryIdx, label, citation: matched });
      const token = state.push("prism_citation", "button", 0);
      token.meta = { index: entryIdx, label, grounded: Boolean(matched) };
    }
    state.pos += citMatch[0].length;
    return true;
  });

  // GFM Task List core rule (`- [x] done`, `- [ ] todo`)
  md.core.ruler.after("inline", "prism_task_lists", (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i += 1) {
      const inlineToken = tokens[i];
      const paraOpen = tokens[i - 1];
      const liOpen = tokens[i - 2];
      if (
        inlineToken?.type !== "inline" ||
        paraOpen?.type !== "paragraph_open" ||
        liOpen?.type !== "list_item_open"
      ) {
        continue;
      }
      const children = inlineToken.children;
      if (!children || children.length === 0) continue;
      const first = children[0];
      if (!first || first.type !== "text") continue;
      const match = first.content.match(/^\[([ xX])\]\s+/);
      if (!match) continue;
      const checked = match[1]!.toLowerCase() === "x";
      first.content = first.content.slice(match[0].length);
      liOpen.attrJoin("class", "prism-task-li");
      const cbToken = new state.Token("prism_task_checkbox", "input", 0);
      cbToken.meta = { checked };
      children.unshift(cbToken);
    }
  });

  // Custom renderers for KaTeX math, citations, task checkboxes, links, images, tables, and code blocks
  md.renderer.rules.prism_safe_html_inline = (tokens, idx, _options, env) => {
    const meta = (tokens[idx]?.meta ?? {}) as {
      tag?: string;
      title?: string;
      inner?: string;
    };
    const tag = meta.tag ?? "span";
    const innerHtml = md.renderInline(meta.inner ?? "", env);
    if (tag === "abbr") {
      const titleAttr = meta.title ? ` title="${escapeAttr(meta.title)}"` : "";
      return `<abbr class="prism-abbr"${titleAttr}>${innerHtml}</abbr>`;
    }
    if (tag === "kbd") {
      return `<kbd class="prism-kbd">${innerHtml}</kbd>`;
    }
    return `<${tag}>${innerHtml}</${tag}>`;
  };

  md.renderer.rules.prism_math_block = (tokens, idx) => {
    const latex = tokens[idx]?.content ?? "";
    const rendered = renderLatexWithKatex(latex, "block");
    return `<div class="prism-math-block" title="${escapeAttr(latex)}">${rendered}</div>\n`;
  };

  md.renderer.rules.prism_math_inline = (tokens, idx) => {
    const latex = tokens[idx]?.content ?? "";
    const rendered = renderLatexWithKatex(latex, "inline");
    return `<span class="prism-math-inline" title="${escapeAttr(latex)}">${rendered}</span>`;
  };

  md.renderer.rules.prism_citation = (tokens, idx) => {
    const meta = (tokens[idx]?.meta ?? {}) as { index?: number; label?: string; grounded?: boolean };
    const groundedCls = meta.grounded ? " is-grounded" : "";
    const disabledAttr = meta.grounded ? "" : " disabled";
    return `<button type="button" class="prism-citation-chip${groundedCls}" data-prism-citation-idx="${meta.index ?? 0}"${disabledAttr}>${escapeAttr(meta.label ?? "")}</button>`;
  };

  md.renderer.rules.prism_task_checkbox = (tokens, idx) => {
    const checked = Boolean((tokens[idx]?.meta as { checked?: boolean } | undefined)?.checked);
    return `<input type="checkbox" class="prism-task-check" disabled${checked ? ' checked="checked"' : ""} tabindex="-1" /> `;
  };

  md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]!;
    token.attrJoin("class", "prism-md-link");
    const href = token.attrGet("href") ?? "";
    token.attrSet("data-prism-href", href);
    token.attrSet("title", href);
    return self.renderToken(tokens, idx, options);
  };

  md.renderer.rules.image = (tokens, idx) => {
    const token = tokens[idx]!;
    const src = String(token.attrGet("src") ?? "");
    const alt = String(token.content || "Embedded image");
    if (!src) return "";
    return `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" class="prism-md-inline-image" data-prism-img-src="${escapeAttr(src)}" data-prism-img-alt="${escapeAttr(alt)}" />`;
  };

  md.renderer.rules.code_inline = (tokens, idx) => {
    const code = tokens[idx]?.content ?? "";
    return `<code class="prism-inline-code">${escapeAttr(code)}</code>`;
  };

  md.renderer.rules.table_open = () => `<div class="prism-table-wrap"><table class="prism-md-table">`;
  md.renderer.rules.table_close = () => `</table></div>\n`;

  md.renderer.rules.blockquote_open = () => `<blockquote class="prism-md-blockquote">\n`;

  md.renderer.rules.hr = () => `<hr class="prism-md-hr" />\n`;

  const renderCodeBlockToken = (
    code: string,
    language: string,
    env: { collectedCodeBlocks?: RenderedCodeBlockEntry[] },
  ): string => {
    const cleanCode = code.replace(/\n$/, "");
    const lowerLang = language.trim().toLowerCase();
    const mermaid = lowerLang === "mermaid" ? parseMermaidDiagram(cleanCode) : null;
    const sanitizedSvg = lowerLang === "svg" ? sanitizeInlineSvg(cleanCode) : null;
    const blockIdx = env.collectedCodeBlocks ? env.collectedCodeBlocks.length : 0;
    env.collectedCodeBlocks?.push({
      index: blockIdx,
      language: language.trim(),
      code: cleanCode,
      mermaid,
      sanitizedSvg,
    });

    if (mermaid || sanitizedSvg) {
      // Placeholder mounted interactively in MarkdownRenderer (Mermaid/SVG Preview <-> Source)
      return `<div class="prism-md-diagram-slot" data-prism-code-idx="${blockIdx}"></div>\n`;
    }

    const highlighted = highlightCodeWithHljs(cleanCode, lowerLang);
    const displayLang = escapeAttr(language.trim() || "code");
    return (
      `<div class="prism-code-wrap" data-prism-code-idx="${blockIdx}">` +
      `<div class="prism-code-head">` +
      `<span class="prism-code-lang">${displayLang}</span>` +
      `<div class="prism-code-head-actions">` +
      `<button type="button" class="prism-code-copy" data-prism-copy-idx="${blockIdx}">Copy</button>` +
      `</div>` +
      `</div>` +
      `<pre class="prism-code-block"><code class="hljs">${highlighted}</code></pre>` +
      `</div>\n`
    );
  };

  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const token = tokens[idx]!;
    const lang = token.info.trim().split(/\s+/)[0] ?? "";
    return renderCodeBlockToken(token.content, lang, env as { collectedCodeBlocks?: RenderedCodeBlockEntry[] });
  };

  md.renderer.rules.code_block = (tokens, idx, _options, env) => {
    const token = tokens[idx]!;
    return renderCodeBlockToken(token.content, "", env as { collectedCodeBlocks?: RenderedCodeBlockEntry[] });
  };

  return md;
}

const SHARED_MD_INSTANCE = createPrismMarkdownIt();

/**
 * Renders full GFM Markdown + KaTeX LaTeX math + highlight.js syntax highlighting +
 * Zotero citation chips using the off-the-shelf `markdown-it` engine.
 */
export function renderMarkdownDocument(
  markdown: string,
  citations: CitationAnchor[] = [],
): RenderedMarkdownDocument {
  if (!markdown) {
    return { html: "", codeBlocks: [], citations: [] };
  }

  const normalized = normalizeLooseGfmTables(markdown);
  const collectedCodeBlocks: RenderedCodeBlockEntry[] = [];
  const collectedCitations: RenderedCitationEntry[] = [];
  const env = {
    citationAnchors: citations,
    citationIndex: buildCitationIndex(citations),
    collectedCodeBlocks,
    collectedCitations,
  };

  const html = SHARED_MD_INSTANCE.render(normalized, env);
  return {
    html,
    codeBlocks: collectedCodeBlocks,
    citations: collectedCitations,
  };
}
