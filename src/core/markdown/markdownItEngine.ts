import hljs from "highlight.js/lib/common";
import MarkdownIt from "markdown-it";
import { canonicalizeWebSourceUrl } from "../webSourceUrl";
import type { CitationAnchor } from "../types";
import { resolveEmojiShortcode } from "./inlineExtras";
import { renderLatexWithKatex } from "./katexRenderer";
import {
  parseGraphvizDot,
  parseMermaidDiagram,
  sanitizeInlineSvg,
  type MermaidDiagramSvg,
} from "./mermaidSvg";
import {
  isAsciiArtDiagram,
  parseChartSpec,
  parseDelimitedTable,
  type ChartVisualSpec,
  type DelimitedTableSpec,
} from "./multimodalVisuals";

export interface RenderedCodeBlockEntry {
  index: number;
  language: string;
  code: string;
  mermaid: MermaidDiagramSvg | null;
  sanitizedSvg: string | null;
  chart?: ChartVisualSpec | null;
  table?: DelimitedTableSpec | null;
  isAsciiDiagram?: boolean;
  visualLabel?: string;
}

export interface RenderedTableEntry {
  index: number;
  markdown: string;
  tsv: string;
}

export interface RenderedCitationEntry {
  index: number;
  label: string;
  citation?: CitationAnchor;
}

export interface RenderedWebSourceEntry {
  index: number;
  href: string;
  title: string;
  host?: string;
  /** Matching 1-based row number in the message's `SOURCES` block when present */
  sourceNumber?: number;
}

export interface RenderedMarkdownDocument {
  html: string;
  codeBlocks: RenderedCodeBlockEntry[];
  citations: RenderedCitationEntry[];
  webSources: RenderedWebSourceEntry[];
  tables: RenderedTableEntry[];
}

function escapeAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildCitationIndex(citations: CitationAnchor[]): {
  index: Map<string, CitationAnchor>;
  badgeNumbers: Map<CitationAnchor, string>;
} {
  const index = new Map<string, CitationAnchor>();
  const badgeNumbers = new Map<CitationAnchor, string>();
  const usedBadges = new Set<string>();
  let nextSeq = 1;

  citations.forEach((cit, idx) => {
    let badge: string;
    const trimmedId = (cit.id ?? "").trim();
    if (/^\d{1,2}$/.test(trimmedId) && !usedBadges.has(trimmedId)) {
      badge = trimmedId;
    } else {
      while (usedBadges.has(String(nextSeq))) {
        nextSeq += 1;
      }
      badge = String(nextSeq);
      nextSeq += 1;
    }
    usedBadges.add(badge);
    badgeNumbers.set(cit, badge);

    index.set(String(idx + 1), cit);
    if (trimmedId) {
      index.set(trimmedId, cit);
      index.set(trimmedId.toLowerCase(), cit);
    }
    if (cit.label) index.set(cit.label.toLowerCase(), cit);
  });
  return { index, badgeNumbers };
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
    if (!inFence && trimmed.startsWith("|") && line.includes("](")) {
      // Escape unescaped pipes inside Markdown links on GFM table rows (e.g. `"BLOG | Samsung Research"`)
      // so `markdown-it`'s table cell splitter never truncates links inside table cells.
      out.push(
        line.replace(
          /\[([^\]\n]+)\]\(((?:https?:\/\/|zotero:\/\/)[^)\s]+)(?:\s+"([^"\n]*)")?\)/g,
          (_full, label: string, url: string, title?: string) => {
            const safeLabel = label.replace(/\\?\|/g, "\\|");
            const safeUrl = url.replace(/\|/g, "%7C");
            if (typeof title === "string") {
              const safeTitle = title.replace(/\s*\|\s*/g, " · ");
              return `[${safeLabel}](${safeUrl} "${safeTitle}")`;
            }
            return `[${safeLabel}](${safeUrl})`;
          },
        ),
      );
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

/**
 * Extracts Markdown footnote definitions (`[^id]: text`, including indented continuation lines)
 * outside fenced code blocks so inline `[^id]` references resolve cleanly without false-firing
 * inside code spans.
 */
function extractMarkdownFootnotes(markdown: string): {
  body: string;
  defs: Map<string, string>;
} {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const defs = new Map<string, string>();
  const kept: string[] = [];
  let inFence = false;
  let activeFnId: string | null = null;
  let activeFnLines: string[] = [];

  const flushActive = () => {
    if (activeFnId) {
      defs.set(activeFnId, activeFnLines.join("\n").trim());
      activeFnId = null;
      activeFnLines = [];
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      flushActive();
      inFence = !inFence;
      kept.push(line);
      continue;
    }
    if (!inFence) {
      const defMatch = line.match(/^\[\^([A-Za-z0-9_.-]{1,32})\]:\s*(.*)$/);
      if (defMatch?.[1]) {
        flushActive();
        activeFnId = defMatch[1];
        activeFnLines = [defMatch[2] ?? ""];
        continue;
      }
      if (activeFnId) {
        if (/^(?: {2,4}|\t)/.test(line)) {
          activeFnLines.push(line.replace(/^(?: {2,4}|\t)/, ""));
          continue;
        }
        if (trimmed === "" && i + 1 < lines.length && /^(?: {2,4}|\t)/.test(lines[i + 1] ?? "")) {
          activeFnLines.push("");
          continue;
        }
        flushActive();
      }
    }
    kept.push(line);
  }
  flushActive();
  return { body: kept.join("\n"), defs };
}

function getMermaidVisualLabel(mermaid: MermaidDiagramSvg, sourceLang: string): string {
  if (sourceLang === "dot" || sourceLang === "graphviz") {
    return "Graphviz DOT";
  }
  const map: Record<MermaidDiagramSvg["kind"], string> = {
    flowchart: "Mermaid · Flowchart",
    sequence: "Mermaid · Sequence",
    state: "Mermaid · State",
    mindmap: "Mermaid · Mindmap",
    pie: "Mermaid · Pie",
    timeline: "Mermaid · Timeline",
    class: "Mermaid · Class",
    er: "Mermaid · ER",
    xychart: "Mermaid · XY Chart",
    gantt: "Mermaid · Gantt",
  };
  return map[mermaid.kind] ?? "Mermaid Diagram";
}

function getChartVisualLabel(chart: ChartVisualSpec): string {
  const map: Record<ChartVisualSpec["chartType"], string> = {
    bar: "Bar Chart",
    line: "Line Chart",
    area: "Area Chart",
    pie: "Pie Chart",
    doughnut: "Donut Chart",
    scatter: "Scatter Plot",
  };
  return map[chart.chartType] ?? "Chart";
}

const CALLOUT_META: Record<string, { label: string; badge: string; tone: string }> = {
  note: { label: "Note", badge: "i", tone: "note" },
  info: { label: "Info", badge: "i", tone: "note" },
  abstract: { label: "Abstract", badge: "≡", tone: "note" },
  summary: { label: "Summary", badge: "≡", tone: "note" },
  tip: { label: "Tip", badge: "✦", tone: "tip" },
  hint: { label: "Hint", badge: "✦", tone: "tip" },
  important: { label: "Important", badge: "!", tone: "important" },
  warning: { label: "Warning", badge: "▲", tone: "warning" },
  caution: { label: "Caution", badge: "!", tone: "caution" },
  danger: { label: "Danger", badge: "!", tone: "caution" },
  example: { label: "Example", badge: "◈", tone: "important" },
  question: { label: "Question", badge: "?", tone: "tip" },
  quote: { label: "Quote", badge: "”", tone: "quote" },
};

const HLJS_LRU_MAX = 256;
const hljsHighlightCache = new Map<string, string>();

function highlightCodeWithHljs(code: string, language: string): string {
  const lang = language.trim().toLowerCase();
  if (lang && hljs.getLanguage(lang)) {
    const cacheable = code.length <= 64_000;
    const cacheKey = cacheable ? `${lang}\0${code}` : "";
    if (cacheable) {
      const cached = hljsHighlightCache.get(cacheKey);
      if (cached !== undefined) {
        hljsHighlightCache.delete(cacheKey);
        hljsHighlightCache.set(cacheKey, cached);
        return cached;
      }
    }
    try {
      const highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
      if (cacheable) {
        if (hljsHighlightCache.size >= HLJS_LRU_MAX) {
          const oldestKey = hljsHighlightCache.keys().next().value;
          if (oldestKey !== undefined) {
            hljsHighlightCache.delete(oldestKey);
          }
        }
        hljsHighlightCache.set(cacheKey, highlighted);
      }
      return highlighted;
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

      const isEscapedNonMathBracket = (inner: string): boolean =>
        inner.includes("\\]") ||
        /^(?:!(?:NOTE|TIP|HINT|IMPORTANT|WARNING|CAUTION|DANGER|ABSTRACT|SUMMARY|INFO|EXAMPLE|QUESTION|QUOTE)|\^[A-Za-z0-9_.-]+|[ xX]?|\d+(?:\s*[,;]\s*\d+)*)$/i.test(
          inner,
        );

      // Single-line display math: `$$ E = mc^2 $$` or `\[ E = mc^2 \]`
      if (firstLine.length > 4 && firstLine.endsWith(closeDelim)) {
        const latex = firstLine.slice(2, -2).trim();
        if (openDelim === "\\[" && isEscapedNonMathBracket(latex)) {
          return false;
        }
        if (silent) {
          return true;
        }
        const token = state.push("prism_math_block", "div", 0);
        token.block = true;
        token.content = latex;
        token.map = [startLine, startLine + 1];
        state.line = startLine + 1;
        return true;
      }

      // Never treat Markdown-escaped brackets like `\[!IMPORTANT\] Title` or `\[^1\]: note`
      // (where `\]` already closes on the first line) as the start of a multi-line `\[` math block.
      if (openDelim === "\\[" && firstLine.slice(2).includes("\\]")) {
        return false;
      }

      const mathLines: string[] = [];
      const firstRest = firstLine.slice(2).trim();
      if (firstRest) mathLines.push(firstRest);

      let nextLine = startLine + 1;
      let foundClose = false;
      while (nextLine < endLine) {
        const lineStart = state.bMarks[nextLine]! + state.tShift[nextLine]!;
        const lineMax = state.eMarks[nextLine]!;
        const rawLine = state.src.slice(lineStart, lineMax);
        const trimmedLine = rawLine.trim();
        if (trimmedLine.endsWith(closeDelim)) {
          const before = trimmedLine.slice(0, -closeDelim.length).trim();
          if (before) mathLines.push(before);
          nextLine += 1;
          foundClose = true;
          break;
        }
        mathLines.push(rawLine);
        nextLine += 1;
      }

      // Only allow an unclosed `\[` block while streaming if `\[` stands alone on its opening line.
      if (openDelim === "\\[" && !foundClose && firstLine !== "\\[") {
        return false;
      }
      if (silent) {
        return true;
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

  // Safe collapsible `<details><summary>...</summary>...</details>` block rule (keeps `html: false` XSS-safe)
  md.block.ruler.before(
    "html_block",
    "prism_details_block",
    (state, startLine, endLine, silent) => {
      const startPos = state.bMarks[startLine]! + state.tShift[startLine]!;
      const maxPos = state.eMarks[startLine]!;
      const firstLine = state.src.slice(startPos, maxPos).trim();
      const openMatch = firstLine.match(/^<details(\s+open)?\s*>$/i);
      if (!openMatch) return false;

      let nextLine = startLine + 1;
      let depth = 1;
      const innerLines: string[] = [];
      let closed = false;
      while (nextLine < endLine) {
        const lStart = state.bMarks[nextLine]! + state.tShift[nextLine]!;
        const lMax = state.eMarks[nextLine]!;
        const raw = state.src.slice(lStart, lMax);
        const trimmed = raw.trim();
        if (/^<details(?:\s+open)?\s*>$/i.test(trimmed)) {
          depth += 1;
        } else if (/^<\/details>$/i.test(trimmed)) {
          depth -= 1;
          if (depth === 0) {
            closed = true;
            nextLine += 1;
            break;
          }
        }
        innerLines.push(raw);
        nextLine += 1;
      }
      if (!closed) return false;
      if (silent) return true;

      let summary = "Details";
      const joined = innerLines.join("\n").trim();
      const sumMatch = joined.match(/^<summary>([\s\S]*?)<\/summary>\s*/i);
      let bodyMd = joined;
      if (sumMatch) {
        summary = sumMatch[1]!.trim() || "Details";
        bodyMd = joined.slice(sumMatch[0].length).trim();
      }

      const token = state.push("prism_details_block", "details", 0);
      token.block = true;
      token.meta = { open: Boolean(openMatch[1]), summary, bodyMd };
      token.map = [startLine, nextLine];
      state.line = nextLine;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote"] },
  );

  // Standalone unfenced `<svg ...>...</svg>` block rule (promotes raw model SVG into interactive sanitized visual slot)
  md.block.ruler.before(
    "html_block",
    "prism_raw_svg_block",
    (state, startLine, endLine, silent) => {
      const startPos = state.bMarks[startLine]! + state.tShift[startLine]!;
      const maxPos = state.eMarks[startLine]!;
      const firstLine = state.src.slice(startPos, maxPos).trim();
      if (!/^<svg(?:\s|>)/i.test(firstLine)) return false;

      const svgLines: string[] = [state.src.slice(startPos, maxPos)];
      let nextLine = startLine + 1;
      let foundClose = /<\/svg>\s*$/i.test(firstLine);
      while (!foundClose && nextLine < endLine) {
        const lStart = state.bMarks[nextLine]! + state.tShift[nextLine]!;
        const lMax = state.eMarks[nextLine]!;
        const raw = state.src.slice(lStart, lMax);
        svgLines.push(raw);
        if (/<\/svg>\s*$/i.test(raw.trim())) {
          foundClose = true;
        }
        nextLine += 1;
      }
      if (!foundClose) return false;
      const rawSvg = svgLines.join("\n").trim();
      const sanitizedSvg = sanitizeInlineSvg(rawSvg);
      if (!sanitizedSvg) return false;
      if (silent) return true;

      const token = state.push("prism_raw_svg_block", "div", 0);
      token.block = true;
      token.content = rawSvg;
      token.meta = { sanitizedSvg };
      token.map = [startLine, nextLine];
      state.line = nextLine;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote"] },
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

  // Safe inline HTML formatting subset (`<br>`, `<sub>`, `<sup>`, `<s>`, `<del>`, `<mark>`, `<u>`, `<kbd>`, `<abbr title="...">`)
  // while keeping `html: false` so `<script>`, `<iframe>`, and event handlers stay 100% escaped/XSS-safe.
  md.inline.ruler.before("html_inline", "prism_safe_html_inline", (state, silent) => {
    const src = state.src;
    const pos = state.pos;
    if (src.charCodeAt(pos) !== 0x3c /* < */) return false;
    const rest = src.slice(pos, state.posMax);

    const brMatch = rest.match(/^<br\s*\/?>/i);
    if (brMatch) {
      if (!silent) {
        state.push("hardbreak", "br", 0);
      }
      state.pos += brMatch[0].length;
      return true;
    }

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

  // Inline Citation Chip rule: `[1]`, `[1][2]`, `[1, 2]`, `[p. 4]`, `[S1]`, `[Smith et al., 2024, p. 4]`
  md.inline.ruler.before("link", "prism_citation", (state, silent) => {
    const src = state.src;
    const pos = state.pos;
    if (src.charCodeAt(pos) !== 0x5b /* [ */) {
      return false;
    }
    const rest = src.slice(pos, state.posMax);
    const closeIdx = rest.indexOf("]");
    if (closeIdx <= 1) return false;
    const afterClose = rest[closeIdx + 1];
    // Never hijack standard Markdown links `[label](url)`
    if (afterClose === "(") {
      return false;
    }

    const env = (state.env ?? {}) as {
      citationAnchors?: CitationAnchor[];
      citationIndex?: Map<string, CitationAnchor>;
      citationBadges?: Map<CitationAnchor, string>;
      collectedCitations?: RenderedCitationEntry[];
    };
    const anchors = env.citationAnchors ?? [];
    const citIndex = env.citationIndex ?? new Map<string, CitationAnchor>();
    const citBadges = env.citationBadges ?? new Map<CitationAnchor, string>();
    const collected = env.collectedCitations;

    // Allow adjacent citations like `[1][2]` while still leaving Markdown reference links `[label][ref]` intact
    if (afterClose === "[") {
      const nextSlice = rest.slice(closeIdx + 1);
      const isAdjacentCitation =
        anchors.length > 0 && /^\[(?:\d+(?:\s*[,;]\s*\d+)*|S\d+|pp?\.\s*\d+)/i.test(nextSlice);
      if (!isAdjacentCitation) {
        return false;
      }
    }

    const getCompactBadgeLabel = (matched: CitationAnchor | undefined, fallback: string): string => {
      if (!matched) return fallback;
      const mapped = citBadges.get(matched);
      if (mapped) return mapped;
      const anchorIdx = anchors.indexOf(matched);
      return anchorIdx >= 0 ? String(anchorIdx + 1) : fallback;
    };

    const multiNumMatch = anchors.length > 0 ? rest.match(/^\[(\d+(?:\s*[,;]\s*\d+)+)\]/) : null;
    if (multiNumMatch) {
      const parts = multiNumMatch[1]!
        .split(/[,;]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const matchedParts = parts.map((num) => ({
        num,
        matched: citIndex.get(num) ?? citIndex.get(num.toLowerCase()),
      }));
      // Only turn `[a, b]` into citation chips if every item resolves to a grounded anchor;
      // otherwise leave genuine non-citation brackets like `[1, 2]` untouched as plain text.
      if (matchedParts.every((p) => Boolean(p.matched))) {
        if (!silent) {
          for (const { num, matched } of matchedParts) {
            const entryIdx = collected ? collected.length : 0;
            const label = getCompactBadgeLabel(matched, num);
            const ariaHint = matched
              ? `${matched.authorYear || matched.paperTitle || "Citation"}, Page ${matched.pageNumber}`
              : `Citation ${label}`;
            collected?.push({ index: entryIdx, label, citation: matched });
            const token = state.push("prism_citation", "button", 0);
            token.meta = { index: entryIdx, label, grounded: Boolean(matched), ariaHint };
          }
        }
        state.pos += multiNumMatch[0].length;
        return true;
      }
      return false;
    }

    const citMatch = rest.match(
      /^\[(\d+|S\d+|(?:(?:fig(?:ure)?|sec(?:tion)?|table|eq(?:uation)?|alg(?:orithm)?|appendix)\s*[\w.-]+,\s*)?(?:pp?\.?|pages?)\s*\d+(?:[-–]\d+)?|[\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+(?:19|20)\d{2}[a-z]?(?:,\s*(?:pp?\.?|pages?)\s*\d+(?:[-–]\d+)?)?)\]/iu,
    );
    if (!citMatch) {
      return false;
    }
    const inner = citMatch[1]!.trim();
    const lowerInner = inner.toLowerCase();
    const pageNumFromInner = inner.match(/(?:pp?\.?|pages?)\s*(\d+)/i)?.[1];
    const matched =
      citIndex.get(inner) ??
      citIndex.get(lowerInner) ??
      (pageNumFromInner
        ? (anchors.find((c) => {
            const samePage = c.pageNumber === Number(pageNumFromInner);
            if (!samePage) return false;
            const surname = inner.match(/^([\p{L}][\p{L}.'-]*)/u)?.[1]?.toLowerCase();
            if (!surname || surname === "p" || surname === "pp") return true;
            return (
              (c.authorYear ?? "").toLowerCase().includes(surname) ||
              (c.label ?? "").toLowerCase().includes(surname) ||
              (c.paperTitle ?? "").toLowerCase().includes(surname)
            );
          }) ?? anchors.find((c) => c.pageNumber === Number(pageNumFromInner)))
        : undefined) ??
      anchors.find((c) => `p. ${c.pageNumber}` === lowerInner);

    // Never render ungrounded plain brackets (e.g. bibliography refs `[42]` or array indices)
    // as dead, dimmed unclickable green chips — keep them as normal text unless grounded!
    if (!matched) {
      return false;
    }
    if (!silent) {
      const entryIdx = collected ? collected.length : 0;
      const label = getCompactBadgeLabel(matched, inner);
      const ariaHint = `${matched.authorYear || matched.paperTitle || "Citation"}, Page ${matched.pageNumber}`;
      collected?.push({ index: entryIdx, label, citation: matched });
      const token = state.push("prism_citation", "button", 0);
      token.meta = { index: entryIdx, label, grounded: true, ariaHint };
    }
    state.pos += citMatch[0].length;
    return true;
  });

  // Inline Footnote reference rule (`[^id]` resolving against definitions extracted in `env.footnoteDefs`)
  md.inline.ruler.before("prism_citation", "prism_footnote_ref", (state, silent) => {
    const src = state.src;
    const pos = state.pos;
    if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5e) {
      return false;
    }
    const rest = src.slice(pos, state.posMax);
    const m = rest.match(/^\[\^([A-Za-z0-9_.-]{1,32})\]/);
    if (!m?.[1]) return false;
    const env = (state.env ?? {}) as {
      footnoteDefs?: Map<string, string>;
      footnoteOrder?: string[];
    };
    const defText = env.footnoteDefs?.get(m[1]);
    if (defText === undefined) return false;

    if (!silent) {
      const order = env.footnoteOrder ?? [];
      let num = order.indexOf(m[1]) + 1;
      if (num === 0) {
        order.push(m[1]);
        num = order.length;
      }
      const token = state.push("prism_footnote_ref", "sup", 0);
      token.meta = { id: m[1], num, preview: defText.replace(/\s+/g, " ").slice(0, 180) };
    }
    state.pos += m[0].length;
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

  // GitHub / Obsidian Callout Admonitions core rule (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, etc.)
  md.core.ruler.after("prism_task_lists", "prism_callouts", (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length - 2; i += 1) {
      const bqOpen = tokens[i];
      const pOpen = tokens[i + 1];
      const inlineTok = tokens[i + 2];
      if (
        bqOpen?.type !== "blockquote_open" ||
        pOpen?.type !== "paragraph_open" ||
        inlineTok?.type !== "inline" ||
        !inlineTok.children?.length
      ) {
        continue;
      }

      const firstChild = inlineTok.children[0];
      if (!firstChild || firstChild.type !== "text") continue;
      const calloutMatch = firstChild.content.match(
        /^\[!(NOTE|TIP|HINT|IMPORTANT|WARNING|CAUTION|DANGER|ABSTRACT|SUMMARY|INFO|EXAMPLE|QUESTION|QUOTE)\]([+-])?(?:[ \t]+([^\n]+))?/i,
      );
      if (!calloutMatch?.[1]) continue;

      const rawType = calloutMatch[1].toLowerCase();
      const foldFlag = calloutMatch[2] ?? "";
      const metaInfo = CALLOUT_META[rawType] ?? CALLOUT_META.note!;
      const customTitle = calloutMatch[3]?.trim() ?? "";

      // Strip the `[!TYPE] Title` prefix from the first inline child (and any immediate softbreak/hardbreak)
      const remainder = firstChild.content.slice(calloutMatch[0].length).replace(/^\n/, "");
      firstChild.content = remainder;
      if (!firstChild.content) {
        inlineTok.children.shift();
        if (
          inlineTok.children[0]?.type === "softbreak" ||
          inlineTok.children[0]?.type === "hardbreak"
        ) {
          inlineTok.children.shift();
        }
      }

      // Find matching `blockquote_close` respecting nested blockquotes
      let depth = 1;
      let closeIdx = -1;
      for (let j = i + 1; j < tokens.length; j += 1) {
        if (tokens[j]?.type === "blockquote_open") depth += 1;
        else if (tokens[j]?.type === "blockquote_close") {
          depth -= 1;
          if (depth === 0) {
            closeIdx = j;
            break;
          }
        }
      }
      if (closeIdx < 0) continue;

      bqOpen.type = "prism_callout_open";
      bqOpen.meta = {
        tone: metaInfo.tone,
        badge: metaInfo.badge,
        title: customTitle || metaInfo.label,
        foldable: foldFlag === "+" || foldFlag === "-",
        open: foldFlag !== "-",
      };
      tokens[closeIdx]!.type = "prism_callout_close";
      tokens[closeIdx]!.meta = { foldable: foldFlag === "+" || foldFlag === "-" };
    }
  });

  // Collect structured Markdown/TSV data for every GFM table so users can copy any table with 1 click
  md.core.ruler.after("prism_callouts", "prism_collect_tables", (state) => {
    const env = (state.env ?? {}) as { collectedTables?: RenderedTableEntry[] };
    if (!env.collectedTables) return;
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i]?.type !== "table_open") continue;
      let closeIdx = i + 1;
      while (closeIdx < tokens.length && tokens[closeIdx]?.type !== "table_close") {
        closeIdx += 1;
      }
      const rows: string[][] = [];
      let currentRow: string[] | null = null;
      let inCell = false;
      let cellParts: string[] = [];
      for (let j = i + 1; j < closeIdx; j += 1) {
        const tok = tokens[j]!;
        if (tok.type === "tr_open") {
          currentRow = [];
        } else if (tok.type === "tr_close" && currentRow) {
          rows.push(currentRow);
          currentRow = null;
        } else if (tok.type === "th_open" || tok.type === "td_open") {
          inCell = true;
          cellParts = [];
        } else if ((tok.type === "th_close" || tok.type === "td_close") && inCell) {
          currentRow?.push(cellParts.join("").replace(/\s+/g, " ").trim());
          inCell = false;
        } else if (inCell && tok.type === "inline") {
          cellParts.push(tok.content);
        }
      }
      if (rows.length > 0) {
        const tableIdx = env.collectedTables.length;
        const header = rows[0]!;
        const mdLines = [
          `| ${header.join(" | ")} |`,
          `| ${header.map(() => "---").join(" | ")} |`,
          ...rows.slice(1).map((r) => `| ${r.join(" | ")} |`),
        ];
        const tsv = rows.map((r) => r.join("\t")).join("\n");
        env.collectedTables.push({ index: tableIdx, markdown: mdLines.join("\n"), tsv });
        tokens[i]!.meta = { tableIdx };
      }
    }
  });

  type MdToken = ReturnType<typeof md.parse>[number];

interface ExtractedSourceLink {
  title: string;
  href: string;
  host?: string;
}

const SOURCES_LABEL_RE =
  /^(?:web\s+sources?|sources?|references?|citations?|参考来源|參考來源|来源|來源|出典|参考文献|참고\s*자료|출처)\s*[:：]?$/i;

const SOURCES_INLINE_PREFIX_RE =
  /^(web\s+sources?|sources?|references?|参考来源|參考來源|来源|來源|出典|출처)\s*[:：]\s*/i;

function extractSourceHost(href: string): string | undefined {
  if (!/^https?:\/\//i.test(href)) return undefined;
  try {
    const host = new URL(href).hostname.replace(/^www\./i, "").trim();
    return host || undefined;
  } catch {
    return undefined;
  }
}

function isAllowedSourceHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  return /^(?:https?:\/\/|zotero:\/\/)/i.test(trimmed);
}

/**
 * Extracts a clean list of `{ title, href }` entries from inline tokens when every
 * non-separator token is a markdown link (e.g. `[A](u1) · [B](u2)` or a single `[A](u1)`).
 */
function extractPureSourceLinksFromInlineChildren(
  children: MdToken[],
  startIdx = 0,
): ExtractedSourceLink[] | null {
  const links: ExtractedSourceLink[] = [];
  let i = startIdx;
  while (i < children.length) {
    const tok = children[i]!;
    if (tok.type === "softbreak" || tok.type === "hardbreak") {
      i += 1;
      continue;
    }
    if (tok.type === "text") {
      // Only allow trivial link separators (`·`, `•`, `|`, `,`, `;`, `/`, `-`, whitespace)
      if (!/^[\s·•|,;/\-—–]*$/.test(tok.content)) {
        return null;
      }
      i += 1;
      continue;
    }
    if (tok.type === "link_open") {
      const href = String(tok.attrGet("href") ?? "").trim();
      let closeIdx = i + 1;
      const parts: string[] = [];
      while (closeIdx < children.length && children[closeIdx]?.type !== "link_close") {
        const inner = children[closeIdx]!;
        if (inner.type === "text" || inner.type === "code_inline") {
          parts.push(inner.content);
        } else if (inner.type === "softbreak" || inner.type === "hardbreak") {
          parts.push(" ");
        }
        closeIdx += 1;
      }
      if (closeIdx >= children.length) return null;
      if (isAllowedSourceHref(href)) {
        const title = parts.join("").replace(/\s+/g, " ").trim() || href;
        const host = extractSourceHost(href);
        links.push({ title, href, host });
      }
      i = closeIdx + 1;
      continue;
    }
    // Non-link inline content (prose, math, image, etc.) -> keep normal markdown rendering
    return null;
  }
  return links.length > 0 ? links : null;
}

/**
 * Recognizes an inline `**Sources:** [A](url1) · [B](url2)` paragraph (legacy & model-emitted)
 * or a standalone `**Sources:**` label paragraph.
 */
function parseSourcesParagraph(inlineTok: MdToken): {
  label: string;
  inlineLinks: ExtractedSourceLink[] | null;
  isLabelOnly: boolean;
} | null {
  const children = inlineTok.children;
  if (!children || children.length === 0) return null;

  let start = 0;
  while (
    start < children.length &&
    children[start]?.type === "text" &&
    children[start]!.content.trim() === ""
  ) {
    start += 1;
  }
  if (start >= children.length) return null;

  // Case 1: Bold label `**Sources:**` or `**Sources**:`
  if (children[start]?.type === "strong_open") {
    let closeStrong = start + 1;
    const labelParts: string[] = [];
    while (closeStrong < children.length && children[closeStrong]?.type !== "strong_close") {
      const inner = children[closeStrong]!;
      if (inner.type === "text" || inner.type === "code_inline") {
        labelParts.push(inner.content);
      } else {
        return null;
      }
      closeStrong += 1;
    }
    if (closeStrong >= children.length) return null;
    const rawLabel = labelParts.join("").trim();
    if (!SOURCES_LABEL_RE.test(rawLabel)) return null;
    const label = rawLabel.replace(/[:：]+$/, "").trim();
    let idx = closeStrong + 1;
    // Skip optional trailing colon/whitespace text token right after `</strong>`
    while (idx < children.length) {
      const next = children[idx]!;
      if (next.type === "text" && /^[\s:：]*$/.test(next.content)) {
        idx += 1;
        continue;
      }
      if (next.type === "softbreak" || next.type === "hardbreak") {
        idx += 1;
        continue;
      }
      break;
    }
    if (idx >= children.length) {
      return { label, inlineLinks: null, isLabelOnly: true };
    }
    const links = extractPureSourceLinksFromInlineChildren(children, idx);
    return links ? { label, inlineLinks: links, isLabelOnly: false } : null;
  }

  // Case 2: Plain text `Sources: [A](u1) · [B](u2)` or standalone `Sources:`
  if (children[start]?.type === "text") {
    const firstText = children[start]!.content.trim();
    if (start === children.length - 1 && SOURCES_LABEL_RE.test(firstText) && /[:：]$/.test(firstText)) {
      return {
        label: firstText.replace(/[:：]+$/, "").trim(),
        inlineLinks: null,
        isLabelOnly: true,
      };
    }
    const m = children[start]!.content.match(SOURCES_INLINE_PREFIX_RE);
    if (m?.[1]) {
      const rest = children[start]!.content.slice(m[0].length);
      if (rest && !/^[\s·•|,;/\-—–]*$/.test(rest)) return null;
      const links = extractPureSourceLinksFromInlineChildren(children, start + 1);
      if (links) {
        return {
          label: m[1].trim(),
          inlineLinks: links,
          isLabelOnly: false,
        };
      }
    }
  }

  return null;
}

  // Convert `Sources:` blocks (both inline `**Sources:** [A](u1) · [B](u2)` and bullet/numbered
  // lists under `**Sources:**` / `### Sources`) into a compact single-line-per-source list.
  md.core.ruler.after("prism_collect_tables", "prism_sources_list", (state) => {
    const tokens = state.tokens;
    const out: MdToken[] = [];

    const extractListSources = (
      listStartIdx: number,
    ): { links: ExtractedSourceLink[]; listEndIdx: number } | null => {
      const openType = tokens[listStartIdx]?.type;
      const closeType =
        openType === "bullet_list_open"
          ? "bullet_list_close"
          : openType === "ordered_list_open"
            ? "ordered_list_close"
            : null;
      if (!closeType) return null;

      let depth = 1;
      let listEndIdx = -1;
      for (let j = listStartIdx + 1; j < tokens.length; j += 1) {
        if (tokens[j]?.type === openType) depth += 1;
        else if (tokens[j]?.type === closeType) {
          depth -= 1;
          if (depth === 0) {
            listEndIdx = j;
            break;
          }
        }
      }
      if (listEndIdx < 0) return null;

      const links: ExtractedSourceLink[] = [];
      let k = listStartIdx + 1;
      while (k < listEndIdx) {
        if (tokens[k]?.type !== "list_item_open") return null;
        let itemEnd = k + 1;
        let itemDepth = 1;
        while (itemEnd < listEndIdx) {
          if (tokens[itemEnd]?.type === "list_item_open") itemDepth += 1;
          else if (tokens[itemEnd]?.type === "list_item_close") {
            itemDepth -= 1;
            if (itemDepth === 0) break;
          }
          itemEnd += 1;
        }
        // Expect simple list item: list_item_open -> paragraph_open -> inline -> paragraph_close -> list_item_close
        if (
          itemEnd - k !== 4 ||
          tokens[k + 1]?.type !== "paragraph_open" ||
          tokens[k + 2]?.type !== "inline" ||
          tokens[k + 3]?.type !== "paragraph_close"
        ) {
          return null;
        }
        const itemChildren = tokens[k + 2]?.children ?? [];
        const itemLinks = extractPureSourceLinksFromInlineChildren(itemChildren, 0);
        if (!itemLinks || itemLinks.length === 0) return null;
        links.push(...itemLinks);
        k = itemEnd + 1;
      }

      return links.length > 0 ? { links, listEndIdx } : null;
    };

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]!;

      // Pattern 1: Heading like `### Sources` followed by a pure-link list
      if (
        tok.type === "heading_open" &&
        tokens[i + 1]?.type === "inline" &&
        tokens[i + 2]?.type === "heading_close" &&
        SOURCES_LABEL_RE.test(tokens[i + 1]!.content.trim())
      ) {
        const listInfo = extractListSources(i + 3);
        if (listInfo) {
          const hadHr = out.length > 0 && out[out.length - 1]?.type === "hr";
          if (hadHr) out.pop();
          const blockTok = new state.Token("prism_sources_block", "div", 0);
          blockTok.meta = {
            label: tokens[i + 1]!.content.trim().replace(/[:：]+$/, ""),
            links: listInfo.links,
            withDivider: hadHr,
          };
          out.push(blockTok);
          i = listInfo.listEndIdx;
          continue;
        }
      }

      // Pattern 2: Paragraph starting with `**Sources:**` (either inline links OR followed by pure-link list)
      if (
        tok.type === "paragraph_open" &&
        tokens[i + 1]?.type === "inline" &&
        tokens[i + 2]?.type === "paragraph_close"
      ) {
        const parsed = parseSourcesParagraph(tokens[i + 1]!);
        if (parsed) {
          if (parsed.inlineLinks && parsed.inlineLinks.length > 0) {
            const hadHr = out.length > 0 && out[out.length - 1]?.type === "hr";
            if (hadHr) out.pop();
            const blockTok = new state.Token("prism_sources_block", "div", 0);
            blockTok.meta = {
              label: parsed.label,
              links: parsed.inlineLinks,
              withDivider: hadHr,
            };
            out.push(blockTok);
            i += 2;
            continue;
          }
          if (parsed.isLabelOnly) {
            const listInfo = extractListSources(i + 3);
            if (listInfo) {
              const hadHr = out.length > 0 && out[out.length - 1]?.type === "hr";
              if (hadHr) out.pop();
              const blockTok = new state.Token("prism_sources_block", "div", 0);
              blockTok.meta = {
                label: parsed.label,
                links: listInfo.links,
                withDivider: hadHr,
              };
              out.push(blockTok);
              i = listInfo.listEndIdx;
              continue;
            }
          }
        }
      }

      out.push(tok);
    }

    state.tokens = out;
  });

  // Compact inline web-source link labels rendered as distinct circular link-chain icon chips
  // (e.g., `[↗](url)`, `[🔗](url)`, `[source](url)`, `[link](url)`, `[1](url)`, `[W1](url)`).
  // Parenthesized domain-only citation links emitted by OpenAI Web Search (e.g.
  // `([research.samsung.com](https://research.samsung.com/...))`, `([flower.ai](...))`) are also
  // upgraded to circular link-chain icon chips with their parentheses unwrapped.
  // Normal descriptive links like `[PACT-VLA](url)` remain standard underlined text links.
  const INLINE_WEB_SOURCE_LABEL_RE =
    /^(?:↗|🔗|🌐|source|src|link|web|ref|w\d{1,2}|s\d{1,2}|\d{1,2})$/i;

  const isDomainOnlySourceLabel = (labelText: string, href: string): boolean => {
    const cleanLabel = labelText
      .trim()
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\/+$/, "");
    if (!cleanLabel || /\s/.test(cleanLabel) || !cleanLabel.includes(".")) return false;
    const host = extractSourceHost(href)?.toLowerCase();
    if (!host) return false;
    return cleanLabel === host || host.endsWith(`.${cleanLabel}`) || cleanLabel.endsWith(`.${host}`);
  };

  // Convert compact inline web-source links (and standalone `[W1]`/`[W2]` refs bound to a
  // `SOURCES` block) into Gecko-sanitizer-safe `<span class="prism-web-source-chip ...">` chips.
  md.core.ruler.after("prism_sources_list", "prism_web_source_chips", (state) => {
    const env = (state.env ?? {}) as {
      collectedWebSources?: RenderedWebSourceEntry[];
    };
    const collected = env.collectedWebSources;
    if (!collected) return;

    // 1. Index every source listed in any `prism_sources_block` so inline icon chips inherit
    //    their full human title and matching 1-based `sourceNumber`.
    const sourcesByCanonUrl = new Map<
      string,
      { title: string; href: string; host?: string; sourceNumber: number }
    >();
    const sourcesByNumber = new Map<
      number,
      { title: string; href: string; host?: string; sourceNumber: number }
    >();
    let runningSourceNum = 1;
    for (const tok of state.tokens) {
      if (tok.type !== "prism_sources_block") continue;
      const links = (
        tok.meta as { links?: Array<{ title: string; href: string; host?: string }> } | undefined
      )?.links;
      if (!links) continue;
      for (const item of links) {
        const entry = {
          title: item.title,
          href: item.href,
          host: item.host ?? extractSourceHost(item.href),
          sourceNumber: runningSourceNum,
        };
        sourcesByNumber.set(runningSourceNum, entry);
        const canon = canonicalizeWebSourceUrl(item.href);
        if (!sourcesByCanonUrl.has(canon)) {
          sourcesByCanonUrl.set(canon, entry);
        }
        runningSourceNum += 1;
      }
    }

    const pushWebSourceToken = (
      target: MdToken[],
      href: string,
      rawTitle?: string,
      explicitSourceNum?: number,
    ) => {
      const canon = canonicalizeWebSourceUrl(href);
      // Deduplicate consecutive identical inline web-source chips separated only by whitespace
      let lookBack = target.length - 1;
      while (
        lookBack >= 0 &&
        target[lookBack]?.type === "text" &&
        /^[\s,;]*$/.test(target[lookBack]!.content)
      ) {
        lookBack -= 1;
      }
      if (lookBack >= 0 && target[lookBack]?.type === "prism_web_source") {
        const prevHref = String((target[lookBack]!.meta as { href?: string } | undefined)?.href ?? "");
        if (prevHref && canonicalizeWebSourceUrl(prevHref) === canon) {
          return;
        }
      }

      const fromList = sourcesByCanonUrl.get(canon);
      const host = fromList?.host ?? extractSourceHost(href);
      const cleanedTitle = (rawTitle ?? "").replace(/\s+/g, " ").trim();
      const title =
        (cleanedTitle &&
        !INLINE_WEB_SOURCE_LABEL_RE.test(cleanedTitle) &&
        !isDomainOnlySourceLabel(cleanedTitle, href)
          ? cleanedTitle
          : "") ||
        fromList?.title ||
        host ||
        href;
      const sourceNumber = explicitSourceNum ?? fromList?.sourceNumber;
      const entryIdx = collected.length;
      collected.push({
        index: entryIdx,
        href,
        title,
        host,
        sourceNumber,
      });
      const chipTok = new state.Token("prism_web_source", "span", 0);
      chipTok.meta = {
        index: entryIdx,
        href,
        title,
        host,
        sourceNumber,
      };
      target.push(chipTok);
    };

    // 2. Scan inline token streams and upgrade compact source links, parenthesized domain citations
    //    `([domain.tld](url))`, and standalone `[W1]` markers.
    for (const blockTok of state.tokens) {
      if (blockTok.type !== "inline" || !blockTok.children || blockTok.children.length === 0) {
        continue;
      }
      const children = blockTok.children;
      const nextChildren: MdToken[] = [];
      let changed = false;

      for (let i = 0; i < children.length; i += 1) {
        const tok = children[i]!;

        // Pattern A: Compact Markdown link `[↗](https://... "Optional Title")`, `[source](url)`, `[1](url)`,
        // OR parenthesized domain-only citation `([research.samsung.com](https://research.samsung.com/...))`
        if (tok.type === "link_open") {
          const href = String(tok.attrGet("href") ?? "").trim();
          const titleAttr = String(tok.attrGet("title") ?? "").trim();
          let closeIdx = i + 1;
          const labelParts: string[] = [];
          let simpleTextOnly = true;
          while (closeIdx < children.length && children[closeIdx]?.type !== "link_close") {
            const inner = children[closeIdx]!;
            if (inner.type === "text" || inner.type === "code_inline") {
              labelParts.push(inner.content);
            } else {
              simpleTextOnly = false;
            }
            closeIdx += 1;
          }
          const labelText = labelParts.join("").trim();
          const prevOut = nextChildren[nextChildren.length - 1];
          const nextIn = children[closeIdx + 1];
          const isEnclosedInParens =
            prevOut?.type === "text" &&
            nextIn?.type === "text" &&
            prevOut.content.endsWith("(") &&
            nextIn.content.startsWith(")");
          // Also handle comma/semicolon-separated domain citations inside parentheses: `([a.com](u1), [b.com](u2))`
          const prevIsChipSep =
            prevOut?.type === "text" &&
            /^[,;]\s*$/.test(prevOut.content) &&
            nextChildren[nextChildren.length - 2]?.type === "prism_web_source";
          const isDomainCitation =
            isDomainOnlySourceLabel(labelText, href) &&
            (isEnclosedInParens ||
              (prevOut?.type === "text" &&
                prevOut.content.endsWith("(") &&
                nextIn?.type === "text" &&
                /^[,;]\s*$/.test(nextIn.content)) ||
              (prevIsChipSep &&
                nextIn?.type === "text" &&
                (nextIn.content.startsWith(")") || /^[,;]\s*$/.test(nextIn.content))));

          if (
            simpleTextOnly &&
            closeIdx < children.length &&
            /^https?:\/\//i.test(href) &&
            (INLINE_WEB_SOURCE_LABEL_RE.test(labelText) || isDomainCitation)
          ) {
            if (isEnclosedInParens && prevOut && nextIn) {
              prevOut.content = prevOut.content.slice(0, -1);
              nextIn.content = nextIn.content.slice(1);
            } else if (isDomainCitation) {
              if (prevOut?.type === "text" && prevOut.content.endsWith("(")) {
                prevOut.content = prevOut.content.slice(0, -1);
              } else if (prevIsChipSep && prevOut) {
                prevOut.content = "";
              }
              if (nextIn?.type === "text" && nextIn.content.startsWith(")")) {
                nextIn.content = nextIn.content.slice(1);
              }
            }
            pushWebSourceToken(nextChildren, href, titleAttr || undefined);
            changed = true;
            i = closeIdx;
            continue;
          }
        }

        // Pattern B: Standalone `[W1]`, `[W2]` text refs when a `SOURCES` list exists in the document
        if (tok.type === "text" && sourcesByNumber.size > 0 && /\[W\d{1,2}\]/i.test(tok.content)) {
          const text = tok.content;
          const re = /\[W(\d{1,2})\]/gi;
          let lastPos = 0;
          let matchedAny = false;
          let m: RegExpExecArray | null;
          while ((m = re.exec(text)) !== null) {
            const num = Number(m[1]);
            const resolved = sourcesByNumber.get(num);
            if (!resolved) continue;
            if (m.index > lastPos) {
              const tTok = new state.Token("text", "", 0);
              tTok.content = text.slice(lastPos, m.index);
              nextChildren.push(tTok);
            }
            pushWebSourceToken(nextChildren, resolved.href, resolved.title, num);
            lastPos = m.index + m[0].length;
            matchedAny = true;
            changed = true;
          }
          if (matchedAny) {
            if (lastPos < text.length) {
              const tailTok = new state.Token("text", "", 0);
              tailTok.content = text.slice(lastPos);
              nextChildren.push(tailTok);
            }
            continue;
          }
        }

        nextChildren.push(tok);
      }

      if (changed) {
        blockTok.children = nextChildren;
      }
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
    const meta = (tokens[idx]?.meta ?? {}) as {
      index?: number;
      label?: string;
      grounded?: boolean;
      ariaHint?: string;
    };
    const citIdx = meta.index ?? 0;
    const groundedCls = meta.grounded ? " is-grounded" : " is-disabled";
    const tabIdxAttr = meta.grounded ? ' tabindex="0"' : "";
    const ariaAttr = meta.ariaHint ? ` aria-label="${escapeAttr(meta.ariaHint)}"` : "";
    // Use `<span>` + class-encoded index (`prism-cit-idx-N`) instead of `<button>` so Gecko's
    // privileged `chrome://` `innerHTML` sanitizer (`nsTreeSanitizer`, which drops form elements
    // like `<button>`/`<input>` and strips `data-*` attributes) never deletes inline citation chips!
    return `<span class="prism-citation-chip${groundedCls} prism-cit-idx-${citIdx}" data-prism-citation-idx="${citIdx}" role="button"${tabIdxAttr}${ariaAttr}>${escapeAttr(meta.label ?? "")}</span>`;
  };

  md.renderer.rules.prism_web_source = (tokens, idx) => {
    const meta = (tokens[idx]?.meta ?? {}) as {
      index?: number;
      href?: string;
      title?: string;
      host?: string;
      sourceNumber?: number;
    };
    const wIdx = meta.index ?? 0;
    const titleStr = meta.title || meta.host || meta.href || "Web Source";
    const hostSuffix =
      meta.host && meta.host.toLowerCase() !== titleStr.toLowerCase() ? ` (${meta.host})` : "";
    const tooltip = `${titleStr}${hostSuffix}`;
    const srcNumCls = meta.sourceNumber ? ` prism-wsrc-num-${meta.sourceNumber}` : "";
    // Gecko chrome:// nsTreeSanitizer guardrail: emit a plain `<span>` with class-encoded index
    // (zero `<button>`, `<input>`, or `<svg>` inside `innerHTML`); the link-chain icon is drawn
    // via CSS `::before` mask-image and ARIA/dataset attributes are hydrated in `useLayoutEffect`.
    return `<span class="prism-web-source-chip prism-wsrc-idx-${wIdx}${srcNumCls}" data-prism-wsrc-idx="${wIdx}" role="button" tabindex="0" title="${escapeAttr(tooltip)}" aria-label="${escapeAttr(tooltip)}"></span>`;
  };

  md.renderer.rules.prism_task_checkbox = (tokens, idx) => {
    const checked = Boolean((tokens[idx]?.meta as { checked?: boolean } | undefined)?.checked);
    return `<span class="prism-task-check${checked ? " is-checked" : ""}" aria-hidden="true">${checked ? "✓" : ""}</span> `;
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

  md.renderer.rules.prism_footnote_ref = (tokens, idx) => {
    const meta = (tokens[idx]?.meta ?? {}) as { id?: string; num?: number; preview?: string };
    const num = meta.num ?? 1;
    const titleAttr = meta.preview ? ` title="${escapeAttr(meta.preview)}"` : "";
    return `<sup class="prism-fn-ref"${titleAttr}><span>${num}</span></sup>`;
  };

  md.renderer.rules.prism_callout_open = (tokens, idx) => {
    const meta = (tokens[idx]?.meta ?? {}) as {
      tone?: string;
      badge?: string;
      title?: string;
      foldable?: boolean;
      open?: boolean;
    };
    const tone = escapeAttr(meta.tone ?? "note");
    const badge = escapeAttr(meta.badge ?? "i");
    const title = escapeAttr(meta.title ?? "Note");
    if (meta.foldable) {
      const openAttr = meta.open ? " open" : "";
      return (
        `<details class="prism-md-callout is-${tone} is-foldable"${openAttr}>` +
        `<summary class="prism-md-callout-title"><span class="prism-md-callout-badge" aria-hidden="true">${badge}</span><span>${title}</span></summary>` +
        `<div class="prism-md-callout-body">\n`
      );
    }
    return (
      `<div class="prism-md-callout is-${tone}">` +
      `<div class="prism-md-callout-title"><span class="prism-md-callout-badge" aria-hidden="true">${badge}</span><span>${title}</span></div>` +
      `<div class="prism-md-callout-body">\n`
    );
  };

  md.renderer.rules.prism_callout_close = (tokens, idx) => {
    const meta = (tokens[idx]?.meta ?? {}) as { foldable?: boolean };
    return meta.foldable ? `</div></details>\n` : `</div></div>\n`;
  };

  md.renderer.rules.prism_details_block = (tokens, idx, _options, env) => {
    const meta = (tokens[idx]?.meta ?? {}) as {
      open?: boolean;
      summary?: string;
      bodyMd?: string;
    };
    const openAttr = meta.open ? " open" : "";
    const summaryHtml = md.renderInline(meta.summary ?? "Details", env);
    const bodyHtml = meta.bodyMd ? md.render(meta.bodyMd, env) : "";
    return (
      `<details class="prism-md-details"${openAttr}>` +
      `<summary class="prism-md-summary">${summaryHtml}</summary>` +
      `<div class="prism-md-details-body">${bodyHtml}</div>` +
      `</details>\n`
    );
  };

  md.renderer.rules.prism_raw_svg_block = (tokens, idx, _options, env) => {
    const token = tokens[idx]!;
    const sanitizedSvg = (token.meta as { sanitizedSvg?: string } | undefined)?.sanitizedSvg ?? null;
    const typedEnv = env as { collectedCodeBlocks?: RenderedCodeBlockEntry[] };
    const blockIdx = typedEnv.collectedCodeBlocks ? typedEnv.collectedCodeBlocks.length : 0;
    typedEnv.collectedCodeBlocks?.push({
      index: blockIdx,
      language: "svg",
      code: token.content,
      mermaid: null,
      sanitizedSvg,
      visualLabel: "SVG Diagram",
    });
    return `<div class="prism-md-diagram-slot" data-prism-code-idx="${blockIdx}"></div>\n`;
  };

  md.renderer.rules.table_open = (tokens, idx) => {
    const tableIdx = (tokens[idx]?.meta as { tableIdx?: number } | undefined)?.tableIdx;
    const copyBar =
      typeof tableIdx === "number"
        ? `<div class="prism-table-bar"><span class="prism-table-copy prism-tbl-idx-${tableIdx}" data-prism-table-idx="${tableIdx}" role="button" tabindex="0">Copy</span></div>`
        : "";
    return `<div class="prism-table-wrap">${copyBar}<div class="prism-table-scroll"><table class="prism-md-table">`;
  };
  md.renderer.rules.table_close = () => `</table></div></div>\n`;

  md.renderer.rules.blockquote_open = () => `<blockquote class="prism-md-blockquote">\n`;

  md.renderer.rules.hr = () => `<hr class="prism-md-hr" />\n`;

  md.renderer.rules.prism_sources_block = (tokens, idx) => {
    const meta = (tokens[idx]?.meta ?? {}) as {
      label?: string;
      links?: Array<{ title: string; href: string; host?: string }>;
      withDivider?: boolean;
    };
    const label = escapeAttr(meta.label || "Sources");
    const links = meta.links ?? [];
    if (links.length === 0) return "";
    const dividerCls = meta.withDivider ? " has-divider" : "";
    const itemsHtml = links
      .map((item, itemIdx) => {
        const safeHref = escapeAttr(item.href);
        const safeTitle = escapeAttr(item.title);
        const tooltip = escapeAttr(
          item.title !== item.href ? `${item.title}\n${item.href}` : item.href,
        );
        const showHost =
          Boolean(item.host) && item.host!.toLowerCase() !== item.title.trim().toLowerCase();
        const hostHtml = showHost
          ? `<span class="prism-md-source-host">${escapeAttr(item.host!)}</span>`
          : "";
        return (
          `<li class="prism-md-source-item prism-md-src-num-${itemIdx + 1}">` +
          `<span class="prism-md-source-num" aria-hidden="true">${itemIdx + 1}</span>` +
          `<a class="prism-md-link prism-md-source-link" href="${safeHref}" data-prism-href="${safeHref}" title="${tooltip}">${safeTitle}</a>` +
          hostHtml +
          `</li>`
        );
      })
      .join("");
    return (
      `<div class="prism-md-sources${dividerCls}">` +
      `<div class="prism-md-sources-label">${label}</div>` +
      `<ul class="prism-md-sources-list">${itemsHtml}</ul>` +
      `</div>\n`
    );
  };

  const renderCodeBlockToken = (
    code: string,
    language: string,
    env: {
      collectedCodeBlocks?: RenderedCodeBlockEntry[];
      isStreaming?: boolean;
      hasUnclosedTrailingFence?: boolean;
    },
    isTrailingToken = false,
  ): string => {
    const cleanCode = code.replace(/\n$/, "");
    const lowerLang = language.trim().toLowerCase();

    let mermaid: MermaidDiagramSvg | null = null;
    let sanitizedSvg: string | null = null;
    let chart: ChartVisualSpec | null = null;
    let table: DelimitedTableSpec | null = null;
    let isAsciiDiagram = false;
    let visualLabel: string | undefined;

    // While actively streaming an unclosed fence at the tail of the message, skip expensive
    // Mermaid/DOT/SVG/Chart/CSV/ASCII parsers until the closing fence arrives.
    const skipVisualParse = Boolean(
      env.isStreaming && env.hasUnclosedTrailingFence && isTrailingToken,
    );

    if (!skipVisualParse) {
      if (lowerLang === "mermaid") {
        mermaid = parseMermaidDiagram(cleanCode);
        if (mermaid) visualLabel = getMermaidVisualLabel(mermaid, lowerLang);
      } else if (lowerLang === "dot" || lowerLang === "graphviz") {
        mermaid = parseGraphvizDot(cleanCode);
        if (mermaid) visualLabel = "Graphviz DOT";
      } else if (lowerLang === "svg" || (lowerLang === "xml" && /^<svg[\s>]/i.test(cleanCode.trim()))) {
        sanitizedSvg = sanitizeInlineSvg(cleanCode);
        if (sanitizedSvg) visualLabel = "SVG Diagram";
      } else if (
        ["chart", "chartjs", "vega-lite", "vega", "plot", "echarts", "json"].includes(lowerLang)
      ) {
        chart = parseChartSpec(cleanCode);
        if (chart) visualLabel = getChartVisualLabel(chart);
      } else if (lowerLang === "csv" || lowerLang === "tsv") {
        table = parseDelimitedTable(cleanCode, lowerLang);
        if (table) visualLabel = lowerLang.toUpperCase() + " Table";
      } else if (isAsciiArtDiagram(cleanCode, lowerLang)) {
        isAsciiDiagram = true;
        visualLabel = "ASCII Diagram";
      }
    }

    const blockIdx = env.collectedCodeBlocks ? env.collectedCodeBlocks.length : 0;
    env.collectedCodeBlocks?.push({
      index: blockIdx,
      language: language.trim(),
      code: cleanCode,
      mermaid,
      sanitizedSvg,
      chart,
      table,
      isAsciiDiagram,
      visualLabel,
    });

    if (mermaid || sanitizedSvg || chart || table || isAsciiDiagram) {
      // Placeholder mounted interactively in MarkdownRenderer (Preview <-> Source, Zoom, Download, Save to Note)
      return `<div class="prism-md-diagram-slot" data-prism-code-idx="${blockIdx}"></div>\n`;
    }

    const highlighted = highlightCodeWithHljs(cleanCode, lowerLang);
    const displayLang = escapeAttr(language.trim() || "code");
    return (
      `<div class="prism-code-wrap prism-code-idx-${blockIdx}" data-prism-code-idx="${blockIdx}">` +
      `<div class="prism-code-head">` +
      `<span class="prism-code-lang">${displayLang}</span>` +
      `<div class="prism-code-head-actions">` +
      `<span class="prism-code-copy prism-copy-idx-${blockIdx}" data-prism-copy-idx="${blockIdx}" role="button" tabindex="0">Copy</span>` +
      `</div>` +
      `</div>` +
      `<pre class="prism-code-block"><code class="hljs">${highlighted}</code></pre>` +
      `</div>\n`
    );
  };

  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const token = tokens[idx]!;
    const lang = token.info.trim().split(/\s+/)[0] ?? "";
    const isTrailingToken = idx === tokens.length - 1;
    return renderCodeBlockToken(
      token.content,
      lang,
      env as {
        collectedCodeBlocks?: RenderedCodeBlockEntry[];
        isStreaming?: boolean;
        hasUnclosedTrailingFence?: boolean;
      },
      isTrailingToken,
    );
  };

  md.renderer.rules.code_block = (tokens, idx, _options, env) => {
    const token = tokens[idx]!;
    const isTrailingToken = idx === tokens.length - 1;
    return renderCodeBlockToken(
      token.content,
      "",
      env as {
        collectedCodeBlocks?: RenderedCodeBlockEntry[];
        isStreaming?: boolean;
        hasUnclosedTrailingFence?: boolean;
      },
      isTrailingToken,
    );
  };

  return md;
}

const SHARED_MD_INSTANCE = createPrismMarkdownIt();

export interface RenderMarkdownOptions {
  isStreaming?: boolean;
}

export interface StreamingMarkdownSplit {
  settled: string[];
  tail: string;
  hasUnclosedFence: boolean;
}

function matchOpeningFence(trimmedLine: string): { char: "`" | "~"; len: number } | null {
  const m = trimmedLine.match(/^(`{3,}|~{3,})(.*)$/);
  if (!m?.[1]) return null;
  const char = m[1][0] as "`" | "~";
  // Backtick info strings cannot contain backticks in CommonMark
  if (char === "`" && (m[2] ?? "").includes("`")) return null;
  return { char, len: m[1].length };
}

function isClosingFence(trimmedLine: string, fence: { char: "`" | "~"; len: number }): boolean {
  const re = fence.char === "`" ? /^`{3,}\s*$/ : /^~{3,}\s*$/;
  if (!re.test(trimmedLine)) return false;
  return trimmedLine.trim().length >= fence.len;
}

function hasUnclosedFenceInMarkdown(markdown: string): boolean {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let fence: { char: "`" | "~"; len: number } | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (fence) {
      if (isClosingFence(trimmed, fence)) {
        fence = null;
      }
      continue;
    }
    const opened = matchOpeningFence(trimmed);
    if (opened) {
      fence = opened;
    }
  }
  return fence !== null;
}

/**
 * Splits a streaming Markdown message into immutable completed top-level blocks (`settled`)
 * and the actively growing final block (`tail`) so the UI only re-parses and re-hydrates
 * the final block on each streaming token delta.
 *
 * Falls back safely to `{ settled: [], tail: markdown }` whenever reference-style links or
 * footnote definitions are present, and never splits inside open fences, display math blocks,
 * `<details>`, `<svg>`, loose lists, blockquotes, or tables.
 */
export function splitStreamingMarkdownBlocks(markdown: string): StreamingMarkdownSplit {
  if (!markdown) {
    return { settled: [], tail: "", hasUnclosedFence: false };
  }
  const normalized = markdown.replace(/\r\n/g, "\n");
  // Footnote or link reference definitions can resolve across blocks — keep whole document intact.
  if (/^\[\^?[A-Za-z0-9_.-]{1,64}\]:/m.test(normalized)) {
    return {
      settled: [],
      tail: normalized,
      hasUnclosedFence: hasUnclosedFenceInMarkdown(normalized),
    };
  }

  const lines = normalized.split("\n");
  const settled: string[] = [];
  let blockStart = 0;
  let hasContentInBlock = false;
  let fence: { char: "`" | "~"; len: number } | null = null;
  let mathDelim: "$$" | "\\]" | null = null;
  let detailsDepth = 0;
  let inSvg = false;

  const findNextNonBlankLine = (fromIndex: number): string | null => {
    for (let j = fromIndex; j < lines.length; j += 1) {
      const l = lines[j] ?? "";
      if (l.trim() !== "") return l;
    }
    return null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (fence) {
      hasContentInBlock = true;
      if (isClosingFence(trimmed, fence)) {
        fence = null;
      }
      continue;
    }

    if (mathDelim) {
      hasContentInBlock = true;
      if (trimmed.endsWith(mathDelim)) {
        mathDelim = null;
      }
      continue;
    }

    if (inSvg) {
      hasContentInBlock = true;
      if (/<\/svg>/i.test(trimmed)) {
        inSvg = false;
      }
      continue;
    }

    const openedFence = matchOpeningFence(trimmed);
    if (openedFence) {
      fence = openedFence;
      hasContentInBlock = true;
      continue;
    }

    if (trimmed.startsWith("$$")) {
      hasContentInBlock = true;
      if (!(trimmed.length > 4 && trimmed.endsWith("$$"))) {
        mathDelim = "$$";
      }
      continue;
    }

    if (trimmed === "\\[" || (trimmed.startsWith("\\[") && !trimmed.slice(2).includes("\\]"))) {
      hasContentInBlock = true;
      if (!(trimmed.length > 4 && trimmed.endsWith("\\]"))) {
        mathDelim = "\\]";
      }
      continue;
    }

    if (/^<details(?:\s+open)?\s*>$/i.test(trimmed)) {
      detailsDepth += 1;
      hasContentInBlock = true;
      continue;
    }
    if (/^<\/details>$/i.test(trimmed)) {
      detailsDepth = Math.max(0, detailsDepth - 1);
      hasContentInBlock = true;
      continue;
    }

    if (/^<svg[\s>]/i.test(trimmed)) {
      hasContentInBlock = true;
      if (!/<\/svg>/i.test(trimmed)) {
        inSvg = true;
      }
      continue;
    }

    if (trimmed === "") {
      if (detailsDepth === 0 && hasContentInBlock) {
        const nextLine = findNextNonBlankLine(i + 1);
        if (nextLine !== null) {
          const nextTrimmed = nextLine.trim();
          const unsafeBoundary =
            /^(?: {2,}|\t)/.test(nextLine) ||
            nextTrimmed.startsWith(">") ||
            /^(?:[-*+]|\d+[.)])\s/.test(nextTrimmed) ||
            nextTrimmed.includes("|") ||
            /^<\/details>$/i.test(nextTrimmed);
          if (!unsafeBoundary) {
            const chunk = lines.slice(blockStart, i).join("\n").trim();
            if (chunk) {
              settled.push(chunk);
            }
            blockStart = i + 1;
            hasContentInBlock = false;
          }
        }
      }
      continue;
    }

    hasContentInBlock = true;
  }

  const tail = lines.slice(blockStart).join("\n").trimStart();
  return {
    settled,
    tail,
    hasUnclosedFence: fence !== null,
  };
}

const MARKDOWN_DOC_LRU_MAX = 160;
const markdownDocCache = new Map<
  string,
  { citations: CitationAnchor[]; doc: RenderedMarkdownDocument }
>();

export function clearMarkdownDocumentCache(): void {
  markdownDocCache.clear();
  hljsHighlightCache.clear();
}

function areCitationsEqual(a: CitationAnchor[], b: CitationAnchor[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i]!;
    const cb = b[i]!;
    if (ca === cb) continue;
    if (
      ca.id !== cb.id ||
      ca.itemKey !== cb.itemKey ||
      ca.attachmentKey !== cb.attachmentKey ||
      ca.libraryID !== cb.libraryID ||
      ca.pageNumber !== cb.pageNumber ||
      ca.pageIndex !== cb.pageIndex ||
      ca.label !== cb.label ||
      ca.authorYear !== cb.authorYear ||
      ca.paperTitle !== cb.paperTitle ||
      ca.sectionTitle !== cb.sectionTitle ||
      ca.quoteSnippet !== cb.quoteSnippet ||
      (ca.rects?.length ?? 0) !== (cb.rects?.length ?? 0)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Renders full GFM Markdown + KaTeX LaTeX math + highlight.js syntax highlighting +
 * Zotero citation chips using the off-the-shelf `markdown-it` engine.
 */
export function renderMarkdownDocument(
  markdown: string,
  citations: CitationAnchor[] = [],
  options?: RenderMarkdownOptions,
): RenderedMarkdownDocument {
  if (!markdown) {
    return { html: "", codeBlocks: [], citations: [], webSources: [], tables: [] };
  }

  const isStreaming = Boolean(options?.isStreaming);
  const canCache = !isStreaming && markdown.length <= 120_000;
  if (canCache) {
    const cached = markdownDocCache.get(markdown);
    if (cached && areCitationsEqual(cached.citations, citations)) {
      markdownDocCache.delete(markdown);
      markdownDocCache.set(markdown, cached);
      return cached.doc;
    }
  }

  const { body: withoutFootnoteDefs, defs: footnoteDefs } = extractMarkdownFootnotes(markdown);
  const normalized = normalizeLooseGfmTables(withoutFootnoteDefs);
  const collectedCodeBlocks: RenderedCodeBlockEntry[] = [];
  const collectedCitations: RenderedCitationEntry[] = [];
  const collectedWebSources: RenderedWebSourceEntry[] = [];
  const collectedTables: RenderedTableEntry[] = [];
  const footnoteOrder: string[] = [];
  const { index: citationIndex, badgeNumbers: citationBadges } = buildCitationIndex(citations);
  const env = {
    citationAnchors: citations,
    citationIndex,
    citationBadges,
    collectedCodeBlocks,
    collectedCitations,
    collectedWebSources,
    collectedTables,
    footnoteDefs,
    footnoteOrder,
    isStreaming,
    hasUnclosedTrailingFence: isStreaming ? hasUnclosedFenceInMarkdown(normalized) : false,
  };

  let html = SHARED_MD_INSTANCE.render(normalized, env);

  if (footnoteOrder.length > 0) {
    const fnItems = footnoteOrder
      .map((id, idx) => {
        const rawDef = footnoteDefs.get(id) ?? "";
        const renderedDef = SHARED_MD_INSTANCE.renderInline(rawDef, env);
        return `<li class="prism-fn-item"><span class="prism-fn-num">${idx + 1}.</span><span class="prism-fn-text">${renderedDef}</span></li>`;
      })
      .join("");
    html += `<section class="prism-footnotes" aria-label="Footnotes"><ol class="prism-fn-list">${fnItems}</ol></section>\n`;
  }

  const result: RenderedMarkdownDocument = {
    html,
    codeBlocks: collectedCodeBlocks,
    citations: collectedCitations,
    webSources: collectedWebSources,
    tables: collectedTables,
  };

  if (canCache) {
    if (markdownDocCache.size >= MARKDOWN_DOC_LRU_MAX) {
      const oldestKey = markdownDocCache.keys().next().value;
      if (oldestKey !== undefined) {
        markdownDocCache.delete(oldestKey);
      }
    }
    markdownDocCache.set(markdown, { citations, doc: result });
  }

  return result;
}
