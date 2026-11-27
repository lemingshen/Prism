/**
 * Complete off-the-shelf TipTap v3 (ProseMirror) + Marked v17 + KaTeX + Lowlight (highlight.js)
 * + `he` (HTML5 entities) + `node-emoji` (GFM emoji) real-time WYSIWYG Markdown extension kit.
 *
 * Powers Prism's live Typora-style chat composer so virtually every CommonMark, GFM, academic
 * LaTeX, HTML-inline, HTML-entity, emoji, syntax-highlighted code, table, task-list, and
 * linked-image expression renders immediately as you type or paste — 100% offline inside Zotero.
 */

import {
  Extension,
  InputRule,
  Mark,
  Node as TipTapNode,
  markInputRule,
  markPasteRule,
  mergeAttributes,
  type AnyExtension,
  type Editor,
} from "@tiptap/core";
import type { Mark as ProseMirrorMark } from "@tiptap/pm/model";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import { canSplit } from "@tiptap/pm/transform";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import Highlight from "@tiptap/extension-highlight";
import TipTapImage from "@tiptap/extension-image";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";
import Placeholder from "@tiptap/extension-placeholder";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TableKit } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import Underline from "@tiptap/extension-underline";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { decode as decodeHtmlEntities } from "he";
import { common, createLowlight } from "lowlight";
import { decodeHtmlEntityToken, resolveEmojiShortcode } from "./inlineExtras";
import { PRISM_KATEX_OPTIONS } from "./katexRenderer";

export { decodeHtmlEntityToken, resolveEmojiShortcode };

export const PRISM_LOWLIGHT = createLowlight(common);

const CONTENTFUL_LEAF_NODE_TYPES = new Set([
  "image",
  "inlineMath",
  "blockMath",
  "horizontalRule",
  "table",
]);

/**
 * O(1) fast check for whether a ProseMirror/TipTap document contains any non-whitespace
 * text or non-empty atomic content node (images, math, horizontal rules, tables), avoiding
 * expensive full-document Markdown serialization on every keystroke.
 */
export function hasTipTapDocContent(doc: {
  textContent: string;
  descendants: (callback: (node: { type: { name: string } }) => boolean | void) => void;
}): boolean {
  if (doc.textContent.trim().length > 0) {
    return true;
  }
  let found = false;
  doc.descendants((node) => {
    if (CONTENTFUL_LEAF_NODE_TYPES.has(node.type.name)) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Detects whether a plain-text clipboard string contains real Markdown syntax that should be
 * parsed into live WYSIWYG nodes on paste — including when copied from VS Code / code editors
 * that also attach syntax-colored `text/html`.
 */
export function looksLikeMarkdownText(raw: string): boolean {
  if (!raw || !raw.trim()) return false;
  const text = raw.replace(/\r\n/g, "\n");
  if (/^\s{0,3}#{1,6}\s+\S/m.test(text)) return true; // ATX headings
  if (/^\s*\S[^\n]*\n\s*(?:={3,}|-{3,})\s*$/m.test(text)) return true; // Setext headings
  if (/^\s*(?:```|~~~)/m.test(text)) return true; // Fenced code blocks
  if (/^\s*>\s+\S/m.test(text)) return true; // Blockquotes
  if (/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?\S/m.test(text)) return true; // Lists & task lists
  if (/^\s*\|?.+\|.+\n\s*\|?\s*:?-{2,}:?\s*\|/m.test(text)) return true; // GFM pipe tables
  if (/^\s*(?:---+|\*\*\*+|___+)\s*$/m.test(text)) return true; // Horizontal rules
  if (/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([^\n]+?\\\)/.test(text)) return true; // LaTeX math
  if (/(?:^|[^$\\])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\$)/.test(text)) return true; // Inline $...$ math
  if (/!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\[[^\]]+\]\[[^\]]+\]/.test(text)) return true; // Links/images
  if (/<https?:\/\/[^>\s]+>/.test(text)) return true; // Autolinks
  if (/(?:\*\*|__)[^*\n_]+(?:\*\*|__)|~~[^~\n]+~~|==[^=\n]+==|`[^`\n]+`/.test(text)) return true; // Inline formatting
  if (/<(?:sub|sup|del|s|abbr|mark|kbd|u)\b[^>]*>[\s\S]+?<\/(?:sub|sup|del|s|abbr|mark|kbd|u)>/i.test(text)) {
    return true;
  }
  if (/&(?:copy|trade|reg|times|divide|plusmn|sup2|sup3|frac14|frac34|euro|yen|pound|ordm|laquo|raquo|sect|para|middot|uml|iexcl|brvbar|macr);/i.test(text)) {
    return true;
  }
  if (/:[a-z0-9_+-]{2,32}:/i.test(text)) {
    const m = text.match(/:([a-z0-9_+-]{2,32}):/i);
    if (m?.[1] && resolveEmojiShortcode(m[1])) return true;
  }
  return false;
}

/**
 * Decides whether a paste event carrying `plain` (and optionally `html`) should be parsed as
 * Markdown rather than pasted as raw HTML.
 *
 * Critically fixes pasting from VS Code, Cursor, Sublime, terminals, and code viewers, which
 * populate `text/html` with syntax-colored `<div style="..."><span># Heading</span></div>`
 * wrappers alongside the raw Markdown in `text/plain`.
 */
export function shouldParseClipboardAsMarkdown(plain: string, html: string): boolean {
  if (!plain || !looksLikeMarkdownText(plain)) {
    return false;
  }
  const trimmedHtml = html.trim();
  if (!trimmedHtml) {
    return true;
  }
  // If the clipboard HTML contains genuine semantic rich-text elements (e.g. copied from a rendered
  // webpage, Google Docs, or Zotero Note), preserve rich HTML paste UNLESS it is clearly a code editor
  // dump (VS Code / Monaco / Highlight.js / `<pre>` wrapper) whose visible text still contains raw Markdown.
  const hasSemanticRichHtml =
    /<(?:h[1-6]|table|thead|tbody|tr|th|td|ul|ol|li|blockquote|img|a\s+[^>]*href=|strong|em|sub|sup|del|abbr)\b/i.test(
      trimmedHtml,
    );
  if (!hasSemanticRichHtml) {
    return true;
  }
  // Detect VS Code / GitHub code view HTML wrapping raw markdown lines inside `<pre>` or `<code>`
  const strippedText = decodeHtmlEntities(
      trimmedHtml
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(?:div|p|li|tr|h[1-6])>/gi, "\n")
        .replace(/<[^>]+>/g, ""),
    )
    .replace(/\r\n/g, "\n")
    .trim();
  const normalizedPlain = plain.replace(/\r\n/g, "\n").trim();
  if (strippedText === normalizedPlain && looksLikeMarkdownText(strippedText)) {
    return true;
  }
  return false;
}

/**
 * Normalizes raw Markdown slightly before feeding to `@tiptap/markdown` so constructs like
 * multi-line `\[\n...\n\]`, standalone `$$\n...\n$$` without trailing blanks, or `<!-- ... -->`
 * parse cleanly without altering code blocks.
 */
export function preprocessMarkdownForTipTap(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1]![0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar && trimmed.replace(new RegExp(`^${ch}+`), "").trim() === "") {
        inFence = false;
        fenceChar = "";
      }
      out.push(line);
      continue;
    }

    if (!inFence) {
      // Convert display `\[ ... \]` (single-line or multi-line) into `$$ ... $$` for BlockMath,
      // while never hijacking Markdown-escaped brackets like `\[!IMPORTANT\]` or `\[^1\]: ...`.
      const isEscapedNonMath = (inner: string) =>
        inner.includes("\\]") ||
        /^(?:!(?:NOTE|TIP|HINT|IMPORTANT|WARNING|CAUTION|DANGER|ABSTRACT|SUMMARY|INFO|EXAMPLE|QUESTION|QUOTE)|\^[A-Za-z0-9_.-]+|[ xX]?|\d+(?:\s*[,;]\s*\d+)*)$/i.test(
          inner,
        );
      if (trimmed.startsWith("\\[") && trimmed.endsWith("\\]") && trimmed.length > 4) {
        const inner = trimmed.slice(2, -2).trim();
        if (!isEscapedNonMath(inner)) {
          out.push(`$$${inner}$$`);
          continue;
        }
      }
      if (trimmed === "\\[" || (trimmed.startsWith("\\[") && !trimmed.slice(2).includes("\\]"))) {
        const mathLines: string[] = [];
        const firstRest = trimmed.slice(2).trim();
        if (firstRest) mathLines.push(firstRest);
        let j = i + 1;
        let closed = false;
        while (j < lines.length) {
          const nextTrim = (lines[j] ?? "").trim();
          if (nextTrim.endsWith("\\]")) {
            const before = nextTrim.slice(0, -2).trim();
            if (before) mathLines.push(before);
            closed = true;
            break;
          }
          mathLines.push(lines[j] ?? "");
          j += 1;
        }
        if (closed) {
          out.push(`$$\n${mathLines.join("\n").trim()}\n$$`);
          i = j;
          continue;
        }
      }
    }

    out.push(line);
  }

  return out.join("\n");
}

function unescapeNonCodeInlineMarkdown(line: string): string {
  // Split by inline backtick spans so code spans stay strictly verbatim
  const parts = line.split(/(`+[^`]*`+)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part
        .replace(/\\\[\^([A-Za-z0-9_.-]{1,32})\\\]/g, "[^$1]")
        .replace(/&lt;br\s*\/?&gt;/gi, "<br/>")
        .replace(/&lt;(\/?(?:details(?:\s+open)?|summary))&gt;/gi, "<$1>");
    })
    .join("");
}

/**
 * Cleans up `@tiptap/markdown` serialization artifacts outside fenced code blocks so
 * GitHub/Obsidian callouts (`> [!IMPORTANT]`), footnotes (`[^1]`, `[^1]: ...`), table `<br/>`,
 * `<details><summary>`, and standalone `<svg>...</svg>` blocks round-trip cleanly into both
 * the sent user bubble and the outgoing AI prompt.
 */
export function normalizeComposerMarkdown(raw: string): string {
  const cleaned = raw.replace(/\r\n/g, "\n").replace(/^(&nbsp;|\u00A0)$/gm, "");
  if (cleaned.trim() === "") return "";

  const lines = cleaned.split("\n");
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let inEncodedSvg = false;

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i] ?? "";
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1]![0]!;
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar && trimmed.replace(new RegExp(`^${ch}+`), "").trim() === "") {
        inFence = false;
        fenceChar = "";
      }
      out.push(line);
      continue;
    }

    if (!inFence) {
      // Restore standalone HTML-entity-encoded `<svg>...</svg>` blocks produced by TipTap's text encoder
      if (!inEncodedSvg && /^&lt;svg(?:\s|&gt;)/i.test(trimmed)) {
        inEncodedSvg = true;
      }
      if (inEncodedSvg) {
        line = line
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/&amp;/g, "&")
          .replace(/\\([\\`*_[\]~])/g, "$1");
        if (/<\/svg>\s*$/i.test(line.trim())) {
          inEncodedSvg = false;
        }
        out.push(line);
        continue;
      }

      // Restore GitHub / Obsidian callout headers inside blockquotes: `> \[!IMPORTANT\]` -> `> [!IMPORTANT]`
      line = line.replace(
        /^((?:[ \t]*>[ \t]*)+)\\\[!(NOTE|TIP|HINT|IMPORTANT|WARNING|CAUTION|DANGER|ABSTRACT|SUMMARY|INFO|EXAMPLE|QUESTION|QUOTE)\\\]([+-]?)(?=\s|$)/i,
        "$1[!$2]$3",
      );
      // Restore Markdown footnote definitions at start of line: `\[^1\]:` -> `[^1]:`
      line = line.replace(/^\\\[\^([A-Za-z0-9_.-]{1,32})\\\]:/, "[^$1]:");
      // Restore inline footnote references, `<br/>`, and `<details>`/`<summary>` tags outside code spans
      line = unescapeNonCodeInlineMarkdown(line);
    }

    out.push(line);
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}

function isSafeMarkdownUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("zotero://") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("data:image/")
  );
}

function shortestUnusedBacktickRun(text: string): number {
  const runs = new Set((text.match(/`+/g) || []).map((run) => run.length));
  let length = 1;
  while (runs.has(length)) length += 1;
  return length;
}

/**
 * CommonMark/GFM-compliant inline Code mark with `excludes: ""` so nested marks such as
 * bold inline code (`**GFM `@` Mention:**`), italic inline code, and linked code spans
 * (`[`foo()`](url)`) pass ProseMirror schema validation cleanly without RangeError.
 */
const PrismCode = Mark.create({
  name: "code",
  excludes: "",
  code: true,
  exitable: true,
  parseHTML() {
    return [{ tag: "code" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["code", mergeAttributes(HTMLAttributes), 0];
  },
  markdownTokenName: "codespan",
  parseMarkdown(token, helpers) {
    return helpers.applyMark("code", [
      {
        type: "text",
        text: String(token.text ?? ""),
      },
    ]);
  },
  renderMarkdown(node, helpers, context) {
    if (!node.content) return "";
    const meta = (context?.meta ?? {}) as { markText?: unknown };
    const markText = typeof meta.markText === "string" ? meta.markText : "";
    const fence = "`".repeat(shortestUnusedBacktickRun(markText));
    const padding = markText.startsWith("`") || markText.endsWith("`") ? " " : "";
    return `${fence}${padding}${helpers.renderChildren(node.content)}${padding}${fence}`;
  },
  addCommands() {
    return {
      setCode:
        () =>
        ({ commands }) =>
          commands.setMark(this.name),
      toggleCode:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      unsetCode:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
  addKeyboardShortcuts() {
    return {
      "Mod-e": () => this.editor.commands.toggleCode(),
    };
  },
  addInputRules() {
    return [
      markInputRule({
        find: (text: string) => {
          const match = /`([^`]+)`(?!`)$/.exec(text);
          if (!match) return null;
          if (match.index > 0 && text[match.index - 1] === "`") return null;
          return {
            index: match.index,
            text: match[0],
            replaceWith: match[1] ?? "",
          };
        },
        type: this.type,
      }),
    ];
  },
  addPasteRules() {
    return [
      markPasteRule({
        find: (text: string) => {
          const regex = /`([^`]+)`(?!`)/g;
          const matches: Array<{ index: number; text: string; replaceWith: string }> = [];
          let match: RegExpExecArray | null;
          while ((match = regex.exec(text)) !== null) {
            if (match.index > 0 && text[match.index - 1] === "`") continue;
            matches.push({
              index: match.index,
              text: match[0],
              replaceWith: match[1] ?? "",
            });
          }
          return matches;
        },
        type: this.type,
      }),
    ];
  },
});

const EMPTY_PARAGRAPH_MD = "&nbsp;";
const NBSP_CHAR = "\u00A0";

/**
 * Schema-safe Paragraph node replacing StarterKit's default Paragraph so that standalone
 * inline images (`![Logo](url)`) and linked images (`[![Badge](img)](href)`) always remain
 * wrapped inside a `<p>` block when `PrismImage` is configured with `inline: true`.
 * (Fixes `@tiptap/extension-paragraph`'s default unwrap that produces invalid top-level inline nodes.)
 */
const PrismParagraph = TipTapNode.create({
  name: "paragraph",
  priority: 1000,
  group: "block",
  content: "inline*",
  parseHTML() {
    return [{ tag: "p" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["p", mergeAttributes(HTMLAttributes), 0];
  },
  parseMarkdown(token, helpers) {
    const tokens = token.tokens || [];
    const content = helpers.parseInline(tokens);
    if (
      tokens.length === 1 &&
      tokens[0]?.type === "text" &&
      (tokens[0].raw === EMPTY_PARAGRAPH_MD ||
        tokens[0].text === EMPTY_PARAGRAPH_MD ||
        tokens[0].raw === NBSP_CHAR ||
        tokens[0].text === NBSP_CHAR) &&
      content.length === 1 &&
      content[0]?.type === "text" &&
      (content[0].text === EMPTY_PARAGRAPH_MD || content[0].text === NBSP_CHAR)
    ) {
      return helpers.createNode("paragraph", undefined, []);
    }
    return helpers.createNode("paragraph", undefined, content);
  },
  renderMarkdown(node, helpers, ctx) {
    if (!node) return "";
    const content = Array.isArray(node.content) ? node.content : [];
    if (content.length === 0) {
      const prev = ctx?.previousNode;
      const prevContent = Array.isArray(prev?.content) ? prev.content : [];
      return prev?.type === "paragraph" && prevContent.length === 0 ? EMPTY_PARAGRAPH_MD : "";
    }
    return helpers.renderChildren(content);
  },
  addCommands() {
    return {
      setParagraph:
        () =>
        ({ commands }) =>
          commands.setNode(this.name),
    };
  },
  addKeyboardShortcuts() {
    return {
      "Mod-Alt-0": () => this.editor.commands.setParagraph(),
    };
  },
});

/**
 * Extended Image node that ALSO supports clickable linked images (`[![alt](img)](href "title")`)
 * — essential for GitHub shield badges and linked figures in `markdown_sample.md` — plus real-time
 * `![alt](url)` and `[![alt](img)](href)` typing InputRules.
 */
const PrismImage = TipTapImage.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      href: {
        default: null,
        parseHTML: (el) => el.closest("a")?.getAttribute("href") ?? el.getAttribute("data-href") ?? null,
        renderHTML: (attrs) => (attrs.href ? { "data-href": String(attrs.href) } : {}),
      },
      linkTitle: {
        default: null,
        parseHTML: (el) => el.closest("a")?.getAttribute("title") ?? el.getAttribute("data-link-title") ?? null,
        renderHTML: (attrs) => (attrs.linkTitle ? { "data-link-title": String(attrs.linkTitle) } : {}),
      },
    };
  },
  parseHTML() {
    return [
      {
        tag: "a.prism-linked-image-anchor",
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return false;
          const img = el.querySelector("img[src]");
          if (!img) return false;
          const src = img.getAttribute("src") ?? "";
          if (!src || (!this.options.allowBase64 && src.startsWith("data:"))) return false;
          return {
            src,
            alt: img.getAttribute("alt"),
            title: img.getAttribute("title"),
            href: el.getAttribute("href"),
            linkTitle: el.getAttribute("title"),
          };
        },
      },
      {
        tag: this.options.allowBase64 ? "img[src]" : 'img[src]:not([src^="data:"])',
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const href = typeof HTMLAttributes["data-href"] === "string" ? HTMLAttributes["data-href"] : null;
    const linkTitle =
      typeof HTMLAttributes["data-link-title"] === "string"
        ? HTMLAttributes["data-link-title"]
        : undefined;
    const imgAttrs = mergeAttributes(this.options.HTMLAttributes, HTMLAttributes);
    if (href && isSafeMarkdownUrl(href)) {
      return [
        "a",
        {
          href,
          ...(linkTitle ? { title: linkTitle } : {}),
          class: "prism-linked-image-anchor",
          target: "_blank",
          rel: "noopener noreferrer",
        },
        ["img", imgAttrs],
      ];
    }
    return ["img", imgAttrs];
  },
  parseMarkdown(token, helpers) {
    return helpers.createNode("image", {
      src: String(token.href ?? ""),
      title: (token.title as string | null) ?? null,
      alt: String(token.text ?? ""),
    });
  },
  renderMarkdown(node) {
    const src = String(node.attrs?.src ?? "");
    const alt = String(node.attrs?.alt ?? "");
    const title = node.attrs?.title ? ` "${String(node.attrs.title)}"` : "";
    const imgMd = `![${alt}](${src}${title})`;
    const href = node.attrs?.href ? String(node.attrs.href) : "";
    if (href) {
      const linkTitle = node.attrs?.linkTitle ? ` "${String(node.attrs.linkTitle)}"` : "";
      return `[${imgMd}](${href}${linkTitle})`;
    }
    return imgMd;
  },
  addInputRules() {
    return [
      // Linked image: `[![alt](imgUrl)](href "title")`
      new InputRule({
        find: /\[!\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)$/,
        handler: ({ state, range, match }) => {
          const alt = match[1] ?? "";
          const src = match[2] ?? "";
          const title = match[3] ?? null;
          const href = match[4] ?? "";
          const linkTitle = match[5] ?? null;
          if (!src || !isSafeMarkdownUrl(src) || !isSafeMarkdownUrl(href)) return null;
          state.tr.replaceWith(
            range.from,
            range.to,
            this.type.create({ src, alt, title, href, linkTitle }),
          );
        },
      }),
      // Standard image: `![alt](url "title")`
      new InputRule({
        find: /(?:^|[^[])!\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)$/,
        handler: ({ state, range, match }) => {
          const full = match[0] ?? "";
          const alt = match[1] ?? "";
          const src = match[2] ?? "";
          const title = match[3] ?? null;
          if (!src || !isSafeMarkdownUrl(src)) return null;
          const prefixLen = full.startsWith("![") ? 0 : 1;
          state.tr.replaceWith(
            range.from + prefixLen,
            range.to,
            this.type.create({ src, alt, title }),
          );
        },
      }),
    ];
  },
});

/**
 * Companion Markdown tokenizer for linked images (`[![alt](img)](href "title")`),
 * registered under its own `markdownTokenName: "linkedImage"` so `@tiptap/markdown`
 * dispatches it cleanly to `PrismImage` nodes without clashing with plain `"image"` tokens.
 */
const PrismLinkedImage = Extension.create({
  name: "prismLinkedImage",
  markdownTokenName: "linkedImage",
  markdownTokenizer: {
    name: "linkedImage",
    level: "inline",
    start(src: string) {
      return src.indexOf("[![");
    },
    tokenize(src: string) {
      const m = src.match(
        /^\[!\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)/,
      );
      if (!m) return undefined;
      return {
        type: "linkedImage",
        raw: m[0],
        alt: m[1] ?? "",
        src: m[2] ?? "",
        title: m[3] ?? null,
        href: m[4] ?? "",
        linkTitle: m[5] ?? null,
      };
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.createNode("image", {
      src: String(token.src ?? ""),
      alt: String(token.alt ?? ""),
      title: (token.title as string | null) ?? null,
      href: String(token.href ?? ""),
      linkTitle: (token.linkTitle as string | null) ?? null,
    });
  },
});

/**
 * Standard single-dollar (`$E=mc^2$`) and `\(...\)` inline LaTeX input rules and Markdown
 * tokenizer for TipTap's KaTeX-powered `InlineMath` node, rejecting currency values like
 * `$1600`, `$12`, `$1`, and `$10 and $20`.
 */
const PrismInlineMath = InlineMath.extend({
  markdownTokenizer: {
    name: "inlineMath",
    level: "inline",
    start(src: string) {
      let idxDollar = -1;
      for (let i = 0; i < src.length; i += 1) {
        if (src[i] === "$" && src[i - 1] !== "\\") {
          idxDollar = i;
          break;
        }
      }
      const idxParen = src.indexOf("\\(");
      if (idxDollar === -1) return idxParen;
      if (idxParen === -1) return idxDollar;
      return Math.min(idxDollar, idxParen);
    },
    tokenize(src: string) {
      if (src.startsWith("\\(")) {
        const pm = src.match(/^\\\(([^)\n]+?)\\\)/);
        if (pm && pm[1]?.trim()) {
          return {
            type: "inlineMath",
            raw: pm[0],
            latex: pm[1].trim(),
          };
        }
        return undefined;
      }
      if (src.startsWith("$$")) return undefined;
      const match = src.match(/^\$([^$\n]+?)\$(?!\$)/);
      if (!match) return undefined;
      const inner = match[1] ?? "";
      if (!inner || /^\s|\s$/.test(inner)) return undefined;
      if (/^\d[\d,.]*\s+[A-Za-z]/.test(inner)) return undefined;
      return {
        type: "inlineMath",
        raw: match[0],
        latex: inner.trim(),
      };
    },
  },
  addInputRules() {
    return [
      new InputRule({
        find: (text: string) => {
          const dollarRe = /(?:^|[^$\\])\$([^$\n]+?)\$(?!\$)/g;
          let m: RegExpExecArray | null;
          while ((m = dollarRe.exec(text)) !== null) {
            const full = m[0];
            const inner = m[1] ?? "";
            const leadingOffset = full.startsWith("$") ? 0 : 1;
            const matchText = full.slice(leadingOffset);
            const matchIndex = m.index + leadingOffset;
            if (!inner || /^\s|\s$/.test(inner)) continue;
            if (/^\d[\d,.]*\s+[A-Za-z]/.test(inner)) continue;
            return {
              index: matchIndex,
              text: matchText,
              data: { latex: inner.trim() },
            };
          }
          const parenRe = /\\\(([^)\n]+?)\\\)/g;
          const pm = parenRe.exec(text);
          if (pm && pm[1]?.trim()) {
            return {
              index: pm.index,
              text: pm[0],
              data: { latex: pm[1].trim() },
            };
          }
          return null;
        },
        handler: ({ state, range, match }) => {
          const latex = (match.data as { latex?: string } | undefined)?.latex;
          if (!latex) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex }));
        },
      }),
    ];
  },
});

/**
 * Standard double-dollar (`$$...$$`) and `\[...\]` display LaTeX input rules & tokenizer
 * for TipTap's KaTeX-powered `BlockMath` node (supports both single-line and multi-line blocks).
 */
const PrismBlockMath = BlockMath.extend({
  markdownTokenizer: {
    name: "blockMath",
    level: "block",
    start(src: string) {
      return src.indexOf("$$");
    },
    tokenize(src: string) {
      const match = src.match(/^\$\$([\s\S]+?)\$\$(?:\s*(?:\n|$))/);
      if (!match) return undefined;
      const latex = (match[1] ?? "").trim();
      if (!latex) return undefined;
      return {
        type: "blockMath",
        raw: match[0],
        latex,
      };
    },
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$([^$\n]+)\$\$$/,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim();
          if (!latex) return null;
          const { tr } = state;
          const $from = state.doc.resolve(range.from);
          const node = this.type.create({ latex });
          if (
            $from.depth > 0 &&
            $from.parent.isTextblock &&
            range.from === $from.start() &&
            range.to === $from.end() &&
            $from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), this.type)
          ) {
            tr.replaceWith($from.before(), $from.after(), node);
          } else {
            tr.replaceWith(range.from, range.to, node);
          }
        },
      }),
      new InputRule({
        find: /^\\\[([^\n]+)\\\]$/,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim();
          if (!latex) return null;
          const { tr } = state;
          const $from = state.doc.resolve(range.from);
          const node = this.type.create({ latex });
          if (
            $from.depth > 0 &&
            $from.parent.isTextblock &&
            range.from === $from.start() &&
            range.to === $from.end() &&
            $from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), this.type)
          ) {
            tr.replaceWith($from.before(), $from.after(), node);
          } else {
            tr.replaceWith(range.from, range.to, node);
          }
        },
      }),
    ];
  },
});

/**
 * Replaces `[from, to]` with marked text while clearing the newly applied marks from
 * `storedMarks`, so continuing to type right after `X<sub>2</sub>`, `[link](url)`,
 * `<abbr>HTML</abbr>`, `<s>del</s>`, etc. immediately resumes in normal text.
 */
function replaceWithMarkedTextAndExit(
  state: EditorState,
  from: number,
  to: number,
  text: string,
  addedMarks: ProseMirrorMark[],
): void {
  const baseMarks = state.storedMarks ?? state.selection.$from.marks();
  const addedTypes = new Set(addedMarks.map((m) => m.type));
  const preserved = baseMarks.filter((m) => !addedTypes.has(m.type));
  state.tr.replaceWith(from, to, state.schema.text(text, [...preserved, ...addedMarks]));
  state.tr.setStoredMarks(preserved);
}

/**
 * Subscript mark supporting BOTH `<sub>...</sub>` HTML syntax and `~sub~` GFM/Pandoc syntax
 * in both Markdown parsing/serialization and real-time typing.
 */
const PrismSubscript = Subscript.extend({
  markdownTokenName: "prismSub",
  markdownTokenizer: {
    name: "prismSub",
    level: "inline",
    start(src: string) {
      const a = src.toLowerCase().indexOf("<sub>");
      const b = src.indexOf("~");
      if (a === -1) return b;
      if (b === -1) return a;
      return Math.min(a, b);
    },
    tokenize(src: string, _tokens, helpers) {
      const htmlMatch = src.match(/^<sub>([\s\S]+?)<\/sub>/i);
      if (htmlMatch && htmlMatch[1]) {
        return {
          type: "prismSub",
          raw: htmlMatch[0],
          tokens: helpers.inlineTokens(htmlMatch[1]),
        };
      }
      if (!src.startsWith("~~")) {
        const tildeMatch = src.match(/^~([^\s~]+)~(?!~)/);
        if (tildeMatch && tildeMatch[1]) {
          return {
            type: "prismSub",
            raw: tildeMatch[0],
            tokens: helpers.inlineTokens(tildeMatch[1]),
          };
        }
      }
      return undefined;
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark("subscript", helpers.parseInline(token.tokens || []));
  },
  renderMarkdown(node, helpers) {
    return `<sub>${helpers.renderChildren(node)}</sub>`;
  },
  addInputRules() {
    return [
      new InputRule({
        find: /<sub>([^<\n]+)<\/sub>$/i,
        handler: ({ state, range, match }) => {
          const inner = match[1];
          if (!inner) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [this.type.create()]);
        },
      }),
      new InputRule({
        find: /(?:^|[^~])~([^\s~]+)~$/,
        handler: ({ state, range, match }) => {
          const full = match[0] ?? "";
          const inner = match[1];
          if (!inner) return null;
          const prefixLen = full.startsWith("~") ? 0 : 1;
          replaceWithMarkedTextAndExit(state, range.from + prefixLen, range.to, inner, [
            this.type.create(),
          ]);
        },
      }),
    ];
  },
});

/**
 * Superscript mark supporting BOTH `<sup>...</sup>` HTML syntax and `^sup^` syntax
 * in both Markdown parsing/serialization and real-time typing.
 */
const PrismSuperscript = Superscript.extend({
  markdownTokenName: "prismSup",
  markdownTokenizer: {
    name: "prismSup",
    level: "inline",
    start(src: string) {
      const a = src.toLowerCase().indexOf("<sup>");
      const b = src.indexOf("^");
      if (a === -1) return b;
      if (b === -1) return a;
      return Math.min(a, b);
    },
    tokenize(src: string, _tokens, helpers) {
      const htmlMatch = src.match(/^<sup>([\s\S]+?)<\/sup>/i);
      if (htmlMatch && htmlMatch[1]) {
        return {
          type: "prismSup",
          raw: htmlMatch[0],
          tokens: helpers.inlineTokens(htmlMatch[1]),
        };
      }
      const caretMatch = src.match(/^\^([^\s^]+)\^/);
      if (caretMatch && caretMatch[1]) {
        return {
          type: "prismSup",
          raw: caretMatch[0],
          tokens: helpers.inlineTokens(caretMatch[1]),
        };
      }
      return undefined;
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark("superscript", helpers.parseInline(token.tokens || []));
  },
  renderMarkdown(node, helpers) {
    return `<sup>${helpers.renderChildren(node)}</sup>`;
  },
  addInputRules() {
    return [
      new InputRule({
        find: /<sup>([^<\n]+)<\/sup>$/i,
        handler: ({ state, range, match }) => {
          const inner = match[1];
          if (!inner) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [this.type.create()]);
        },
      }),
      new InputRule({
        find: /\^([^\s^]+)\^$/,
        handler: ({ state, range, match }) => {
          const inner = match[1];
          if (!inner) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [this.type.create()]);
        },
      }),
    ];
  },
});

/**
 * Highlight mark supporting BOTH `==highlight==` and `<mark>...</mark>`.
 */
const PrismHighlight = Highlight.extend({
  markdownTokenizer: {
    name: "highlight",
    level: "inline",
    start(src: string) {
      const a = src.indexOf("==");
      const b = src.toLowerCase().indexOf("<mark>");
      if (a === -1) return b;
      if (b === -1) return a;
      return Math.min(a, b);
    },
    tokenize(src: string, _tokens, helpers) {
      const eq = src.match(/^==(?!\s)([^=\n]*[^=\s\n])==/);
      if (eq && eq[1]) {
        return {
          type: "highlight",
          raw: eq[0],
          tokens: helpers.inlineTokens(eq[1]),
        };
      }
      const htmlMatch = src.match(/^<mark>([\s\S]+?)<\/mark>/i);
      if (htmlMatch && htmlMatch[1]) {
        return {
          type: "highlight",
          raw: htmlMatch[0],
          tokens: helpers.inlineTokens(htmlMatch[1]),
        };
      }
      return undefined;
    },
  },
  addInputRules() {
    return [
      ...(this.parent?.() ?? []),
      new InputRule({
        find: /<mark>([^<\n]+)<\/mark>$/i,
        handler: ({ state, range, match }) => {
          const inner = match[1];
          if (!inner) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [this.type.create()]);
        },
      }),
    ];
  },
});

/**
 * Underline mark supporting `<u>...</u>` in both Markdown parsing and real-time typing.
 */
const PrismUnderline = Underline.extend({
  markdownTokenName: "prismUnderline",
  markdownTokenizer: {
    name: "prismUnderline",
    level: "inline",
    start(src: string) {
      return src.toLowerCase().indexOf("<u>");
    },
    tokenize(src: string, _tokens, helpers) {
      const m = src.match(/^<u>([\s\S]+?)<\/u>/i);
      if (!m || !m[1]) return undefined;
      return {
        type: "prismUnderline",
        raw: m[0],
        tokens: helpers.inlineTokens(m[1]),
      };
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark("underline", helpers.parseInline(token.tokens || []));
  },
  renderMarkdown(node, helpers) {
    return `<u>${helpers.renderChildren(node)}</u>`;
  },
  addInputRules() {
    return [
      new InputRule({
        find: /<u>([^<\n]+)<\/u>$/i,
        handler: ({ state, range, match }) => {
          const inner = match[1];
          if (!inner) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [this.type.create()]);
        },
      }),
    ];
  },
});

/**
 * HTML `<abbr title="...">...</abbr>` mark with dotted underline and native hover tooltip.
 */
const PrismAbbr = Mark.create({
  name: "abbr",
  inclusive: false,
  addAttributes() {
    return {
      title: {
        default: null,
        parseHTML: (el) => el.getAttribute("title"),
        renderHTML: (attrs) => (attrs.title ? { title: String(attrs.title) } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: "abbr" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["abbr", mergeAttributes({ class: "prism-abbr" }, HTMLAttributes), 0];
  },
  markdownTokenName: "prismAbbr",
  markdownTokenizer: {
    name: "prismAbbr",
    level: "inline",
    start(src: string) {
      return src.toLowerCase().indexOf("<abbr");
    },
    tokenize(src: string, _tokens, helpers) {
      const m = src.match(/^<abbr(?:\s+title=(?:"([^"]*)"|'([^']*)'))?\s*>([\s\S]+?)<\/abbr>/i);
      if (!m || !m[3]) return undefined;
      return {
        type: "prismAbbr",
        raw: m[0],
        title: m[1] ?? m[2] ?? null,
        tokens: helpers.inlineTokens(m[3]),
      };
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark("abbr", helpers.parseInline(token.tokens || []), {
      title: (token.title as string | null) ?? null,
    });
  },
  renderMarkdown(node, helpers) {
    const title = node.attrs?.title ? ` title="${String(node.attrs.title).replace(/"/g, "&quot;")}"` : "";
    return `<abbr${title}>${helpers.renderChildren(node)}</abbr>`;
  },
  addInputRules() {
    return [
      new InputRule({
        find: /<abbr(?:\s+title=(?:"([^"]*)"|'([^']*)'))?\s*>([^<\n]+)<\/abbr>$/i,
        handler: ({ state, range, match }) => {
          const title = match[1] ?? match[2] ?? null;
          const inner = match[3];
          if (!inner) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [
            this.type.create({ title }),
          ]);
        },
      }),
    ];
  },
});

/**
 * HTML `<kbd>...</kbd>` keycap mark.
 */
const PrismKbd = Mark.create({
  name: "kbd",
  inclusive: false,
  parseHTML() {
    return [{ tag: "kbd" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["kbd", mergeAttributes({ class: "prism-kbd" }, HTMLAttributes), 0];
  },
  markdownTokenName: "prismKbd",
  markdownTokenizer: {
    name: "prismKbd",
    level: "inline",
    start(src: string) {
      return src.toLowerCase().indexOf("<kbd>");
    },
    tokenize(src: string, _tokens, helpers) {
      const m = src.match(/^<kbd>([\s\S]+?)<\/kbd>/i);
      if (!m || !m[1]) return undefined;
      return {
        type: "prismKbd",
        raw: m[0],
        tokens: helpers.inlineTokens(m[1]),
      };
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark("kbd", helpers.parseInline(token.tokens || []));
  },
  renderMarkdown(node, helpers) {
    return `<kbd>${helpers.renderChildren(node)}</kbd>`;
  },
  addInputRules() {
    return [
      new InputRule({
        find: /<kbd>([^<\n]+)<\/kbd>$/i,
        handler: ({ state, range, match }) => {
          const inner = match[1];
          if (!inner) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [this.type.create()]);
        },
      }),
    ];
  },
});

/**
 * HTML `<s>...</s>` and `<del>...</del>` strikethrough tokenizer + live typing InputRules
 * (augments StarterKit's `~~...~~` Strike mark so HTML strike tags render identically!).
 */
const PrismHtmlStrike = Extension.create({
  name: "prismHtmlStrike",
  markdownTokenName: "prismHtmlStrike",
  markdownTokenizer: {
    name: "prismHtmlStrike",
    level: "inline",
    start(src: string) {
      const sIdx = src.toLowerCase().indexOf("<s>");
      const dIdx = src.toLowerCase().indexOf("<del>");
      if (sIdx === -1) return dIdx;
      if (dIdx === -1) return sIdx;
      return Math.min(sIdx, dIdx);
    },
    tokenize(src: string, _tokens, helpers) {
      const m = src.match(/^<(s|del)>([\s\S]+?)<\/\1>/i);
      if (!m || !m[2]) return undefined;
      return {
        type: "prismHtmlStrike",
        raw: m[0],
        tokens: helpers.inlineTokens(m[2]),
      };
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.applyMark("strike", helpers.parseInline(token.tokens || []));
  },
  addInputRules() {
    return [
      new InputRule({
        find: /<(s|del)>([^<\n]+)<\/\1>$/i,
        handler: ({ state, range, match }) => {
          const inner = match[2];
          const strikeMark = state.schema.marks.strike;
          if (!inner || !strikeMark) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [strikeMark.create()]);
        },
      }),
    ];
  },
});

/**
 * HTML5 named/numeric entity decoder (`&copy;`, `&sup2;`, `&frac34;`, `&times;`, `&divide;`, `&ordm;`, etc.)
 * powered by off-the-shelf `he` — both during Markdown parsing and live as you type.
 */
const PrismHtmlEntities = Extension.create({
  name: "prismHtmlEntities",
  markdownTokenName: "prismHtmlEntity",
  markdownTokenizer: {
    name: "prismHtmlEntity",
    level: "inline",
    start(src: string) {
      return src.indexOf("&");
    },
    tokenize(src: string) {
      const m = src.match(/^&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i);
      if (!m) return undefined;
      const decoded = decodeHtmlEntityToken(m[0]);
      if (!decoded) return undefined;
      return {
        type: "prismHtmlEntity",
        raw: m[0],
        decoded,
      };
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.createTextNode(String(token.decoded ?? token.raw ?? ""));
  },
  addInputRules() {
    return [
      new InputRule({
        find: /&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});$/i,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name === "codeBlock") return null;
          const decoded = decodeHtmlEntityToken(match[0] ?? "");
          if (!decoded) return null;
          state.tr.replaceWith(range.from, range.to, state.schema.text(decoded));
        },
      }),
    ];
  },
});

/**
 * GFM & Editor.md `:emoji:` shortcode renderer powered by off-the-shelf `node-emoji` —
 * works both on Markdown paste/load AND live as you type `:smiley:`, `:star:`, `:fa-star:`, etc.
 */
const PrismEmoji = Extension.create({
  name: "prismEmoji",
  markdownTokenName: "prismEmoji",
  markdownTokenizer: {
    name: "prismEmoji",
    level: "inline",
    start(src: string) {
      return src.indexOf(":");
    },
    tokenize(src: string) {
      const m = src.match(/^:([a-z0-9_+-]{2,32}):/i);
      if (!m || !m[1]) return undefined;
      const emoji = resolveEmojiShortcode(m[1]);
      if (!emoji) return undefined;
      return {
        type: "prismEmoji",
        raw: m[0],
        emoji,
      };
    },
  },
  parseMarkdown(token, helpers) {
    return helpers.createTextNode(String(token.emoji ?? token.raw ?? ""));
  },
  addInputRules() {
    return [
      new InputRule({
        find: /:([a-z0-9_+-]{2,32}):$/i,
        handler: ({ state, range, match }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.parent.type.name === "codeBlock") return null;
          const emoji = resolveEmojiShortcode(match[1] ?? "");
          if (!emoji) return null;
          state.tr.replaceWith(range.from, range.to, state.schema.text(emoji));
        },
      }),
    ];
  },
});

/**
 * Detects a Setext-style underline heading (`===` for H1, `---` for H2) typed right beneath
 * a non-empty paragraph line.
 */
export function detectSetextHeadingTrigger(
  previousLine: string,
  underlineLine: string,
): 1 | 2 | null {
  const prev = previousLine.trim();
  const under = underlineLine.trim();
  if (!prev || prev.includes("|")) return null;
  if (/^={3,}$/.test(under)) return 1;
  if (/^-{3,}$/.test(under)) return 2;
  return null;
}

/**
 * Parses a GFM pipe table header + separator row (e.g. `| A | B |\n| :--- | ---: |`) into
 * structured column titles and alignments for live table creation as you type.
 */
export function parsePipeTableTrigger(
  headerLine: string,
  separatorLine: string,
): { headers: string[]; alignments: Array<"left" | "center" | "right" | null> } | null {
  const splitRow = (line: string): string[] | null => {
    const trimmed = line.trim();
    if (!trimmed.includes("|")) return null;
    const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
    const cells = stripped.split("|").map((c) => c.trim());
    return cells.length >= 2 ? cells : null;
  };
  const headers = splitRow(headerLine);
  const seps = splitRow(separatorLine);
  if (!headers || !seps || headers.length !== seps.length) {
    return null;
  }
  const alignments: Array<"left" | "center" | "right" | null> = [];
  for (const sep of seps) {
    if (!/^:?-{2,}:?$/.test(sep)) {
      return null;
    }
    const left = sep.startsWith(":");
    const right = sep.endsWith(":");
    if (left && right) alignments.push("center");
    else if (right) alignments.push("right");
    else if (left) alignments.push("left");
    else alignments.push(null);
  }
  return { headers, alignments };
}

/**
 * Extra Typora-grade live Markdown InputRules for constructs that TipTap's default StarterKit
 * doesn't convert while typing:
 * - Inline links: `[label](url)` and `[label](url "title")`
 * - Autolinks: `<https://github.com>`
 * - Combined bold + italic: `***text***`, `_**text**_`, `**_text_**`
 * - Horizontal rules: `---`, `***`, `___` + Space
 */
const PrismLiveTypingRules = Extension.create({
  name: "prismLiveTypingRules",
  addInputRules() {
    return [
      // Inline Markdown link: `[label](url "optional title")` (not image `![...]`)
      new InputRule({
        find: /(?:^|[^!])\[([^\]\n]+)\]\(([^\s)\n]+)(?:\s+"([^"\n]*)")?\)$/,
        handler: ({ state, range, match }) => {
          const full = match[0] ?? "";
          const label = match[1] ?? "";
          const href = match[2] ?? "";
          const title = match[3] ?? null;
          const linkMark = state.schema.marks.link;
          if (!label || !href || !linkMark || !isSafeMarkdownUrl(href)) return null;
          const prefixLen = full.startsWith("[") ? 0 : 1;
          replaceWithMarkedTextAndExit(state, range.from + prefixLen, range.to, label, [
            linkMark.create({ href, title }),
          ]);
        },
      }),
      // Angle-bracket autolink: `<https://github.com>`
      new InputRule({
        find: /<(https?:\/\/[^>\s]+)>$/i,
        handler: ({ state, range, match }) => {
          const href = match[1] ?? "";
          const linkMark = state.schema.marks.link;
          if (!href || !linkMark) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, href, [
            linkMark.create({ href }),
          ]);
        },
      }),
      // Combined bold + italic: `***text***`, `_**text**_`, `**_text_**`
      new InputRule({
        find: /(?:\*\*\*([^*\n]+?)\*\*\*|_\*\*([^*\n]+?)\*\*_|\*\*_([^_\n]+?)_\*\*)$/,
        handler: ({ state, range, match }) => {
          const inner = match[1] ?? match[2] ?? match[3];
          const bold = state.schema.marks.bold;
          const italic = state.schema.marks.italic;
          if (!inner || !bold || !italic) return null;
          replaceWithMarkedTextAndExit(state, range.from, range.to, inner, [
            bold.create(),
            italic.create(),
          ]);
        },
      }),
      // Horizontal rule via `--- `, `*** `, `___ ` on an otherwise empty paragraph
      new InputRule({
        find: /^(?:---|___|\*\*\*)\s$/,
        handler: ({ state, range }) => {
          const hr = state.schema.nodes.horizontalRule;
          if (!hr) return null;
          const $from = state.doc.resolve(range.from);
          if ($from.depth > 0 && $from.parent.isTextblock && range.from === $from.start()) {
            state.tr.replaceWith($from.before(), $from.after(), hr.create());
          }
        },
      }),
    ];
  },
});

export function detectCodeFenceTrigger(line: string): { language: string | null } | null {
  const m = line.trim().match(/^(?:`{3,}|~{3,})([a-z0-9_+#.-]*)$/i);
  if (!m) return null;
  const lang = (m[1] ?? "").trim().toLowerCase();
  return { language: lang || null };
}

/**
 * Exits a `codeBlock` cleanly into a fresh normal `paragraph` if the user typed a closing
 * fence (` ``` ` or `~~~`) on the last line and pressed Enter / Shift+Enter.
 */
export function tryExitCodeBlockOnClosingFence(editor: Editor): boolean {
  const { state } = editor;
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.parent.type.name !== "codeBlock") return false;
  const isAtEnd = $from.parentOffset === $from.parent.content.size;
  if (!isAtEnd) return false;
  const fullText = $from.parent.textContent;
  const lines = fullText.split("\n");
  const lastLine = (lines[lines.length - 1] ?? "").trim();
  if (!/^(?:`{3,}|~{3,})$/.test(lastLine)) return false;

  const deleteLen = lastLine.length + (lines.length > 1 ? 1 : 0);
  const delFrom = Math.max($from.start(), $from.pos - deleteLen);
  return editor
    .chain()
    .command(({ tr }) => {
      if (delFrom < $from.pos) {
        tr.delete(delFrom, $from.pos);
      }
      return true;
    })
    .exitCode()
    .run();
}

/**
 * Converts live-typed block Markdown structures when pressing Shift+Enter or Enter:
 * - Opening code fences (` ```javascript `, ` ~~~python `, ` ``` `) -> syntax-highlighted CodeBlock
 * - Horizontal rules (`---`, `***`, `___`) -> `<hr>` + fresh normal paragraph
 * - GFM pipe tables (`| A | B |\n| :--- | ---: |`) -> aligned Table with caret in first body cell
 * - Setext underline headings (`Title\n===` or `Title\n---`) -> H1 / H2 + fresh normal paragraph
 * - Single- or multi-line display LaTeX (`$$\n...\n$$`, `\[\n...\n\]`) -> KaTeX BlockMath + paragraph
 */
export function tryLiveBlockTransformOnNewline(editor: Editor): boolean {
  const { state } = editor;
  const { selection, schema } = state;
  if (!selection.empty) return false;
  const $from = selection.$from;
  if ($from.parent.type.name !== "paragraph") return false;

  const paraFrom = $from.depth > 0 ? $from.before() : $from.start();
  const paraTo = $from.depth > 0 ? $from.after() : $from.end();
  const textInPara = $from.parent.textBetween(0, $from.parent.content.size, "\n");
  const trimmedPara = textInPara.trim();

  const insertAlignedTable = (
    replaceFrom: number,
    replaceTo: number,
    headers: string[],
    alignments: Array<"left" | "center" | "right" | null>,
  ): boolean => {
    const tableType = schema.nodes.table;
    const rowType = schema.nodes.tableRow;
    const headerType = schema.nodes.tableHeader;
    const cellType = schema.nodes.tableCell;
    const paraType = schema.nodes.paragraph;
    if (!tableType || !rowType || !headerType || !cellType || !paraType) return false;

    const headerCells = headers.map((text, idx) =>
      headerType.create(
        { align: alignments[idx] ?? null },
        paraType.create(null, text ? schema.text(text) : undefined),
      ),
    );
    const bodyCells = headers.map((_text, idx) =>
      cellType.create({ align: alignments[idx] ?? null }, paraType.create()),
    );
    const tableNode = tableType.create(null, [
      rowType.create(null, headerCells),
      rowType.create(null, bodyCells),
    ]);
    editor.view.dispatch(state.tr.replaceWith(replaceFrom, replaceTo, tableNode));
    let firstBodyCellPos: number | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (pos >= replaceFrom && node.type.name === "tableCell" && firstBodyCellPos === null) {
        firstBodyCellPos = pos + 2;
        return false;
      }
      return true;
    });
    if (firstBodyCellPos !== null) {
      editor.commands.setTextSelection(firstBodyCellPos);
    }
    return true;
  };

  const replaceWithSetextHeading = (
    replaceFrom: number,
    replaceTo: number,
    titleText: string,
    level: 1 | 2,
  ): boolean => {
    const headingType = schema.nodes.heading;
    const paraType = schema.nodes.paragraph;
    if (!headingType || !paraType) return false;
    const headingNode = headingType.create(
      { level },
      titleText ? schema.text(titleText) : undefined,
    );
    const trailingPara = paraType.create();
    const tr = state.tr.replaceWith(replaceFrom, replaceTo, [headingNode, trailingPara]);
    tr.setSelection(TextSelection.create(tr.doc, replaceFrom + headingNode.nodeSize + 1));
    tr.setStoredMarks([]);
    editor.view.dispatch(tr.scrollIntoView());
    return true;
  };

  const replaceWithBlockMath = (replaceFrom: number, replaceTo: number, latex: string): boolean => {
    const blockMathType = schema.nodes.blockMath;
    const paraType = schema.nodes.paragraph;
    if (!latex || !blockMathType || !paraType) return false;
    const mathNode = blockMathType.create({ latex });
    const trailingPara = paraType.create();
    const tr = state.tr.replaceWith(replaceFrom, replaceTo, [mathNode, trailingPara]);
    tr.setSelection(TextSelection.create(tr.doc, replaceFrom + mathNode.nodeSize + 1));
    tr.setStoredMarks([]);
    editor.view.dispatch(tr.scrollIntoView());
    return true;
  };

  // 1. Opening fenced code block (` ```javascript `, ` ~~~python `, ` ``` `)
  const fenceTrigger = detectCodeFenceTrigger(trimmedPara);
  if (fenceTrigger) {
    const codeBlockType = schema.nodes.codeBlock;
    if (codeBlockType) {
      const codeNode = codeBlockType.create({ language: fenceTrigger.language });
      const tr = state.tr.replaceWith(paraFrom, paraTo, codeNode);
      tr.setSelection(TextSelection.create(tr.doc, paraFrom + 1));
      editor.view.dispatch(tr.scrollIntoView());
      return true;
    }
  }

  // 2. Single-line display math (`$$E = mc^2$$` or `\[E = mc^2\]`)
  if (
    (trimmedPara.startsWith("$$") && trimmedPara.endsWith("$$") && trimmedPara.length > 4) ||
    (trimmedPara.startsWith("\\[") && trimmedPara.endsWith("\\]") && trimmedPara.length > 4)
  ) {
    const latex = trimmedPara.slice(2, -2).trim();
    if (replaceWithBlockMath(paraFrom, paraTo, latex)) {
      return true;
    }
  }

  // 3. HardBreak-separated lines inside one paragraph (e.g. pasted soft breaks)
  const linesInPara = textInPara.split("\n");
  if (linesInPara.length >= 2) {
    const firstTrim = (linesInPara[0] ?? "").trim();
    const lastTrim = (linesInPara[linesInPara.length - 1] ?? "").trim();
    if (
      (firstTrim.startsWith("$$") && lastTrim.endsWith("$$")) ||
      (firstTrim.startsWith("\\[") && lastTrim.endsWith("\\]"))
    ) {
      const latex = linesInPara
        .join("\n")
        .trim()
        .replace(/^(?:\$\$|\\\[)/, "")
        .replace(/(?:\$\$|\\\])$/, "")
        .trim();
      if (replaceWithBlockMath(paraFrom, paraTo, latex)) {
        return true;
      }
    }

    if (linesInPara.length === 2) {
      const tableTrigger = parsePipeTableTrigger(linesInPara[0] ?? "", linesInPara[1] ?? "");
      if (tableTrigger) {
        return insertAlignedTable(paraFrom, paraTo, tableTrigger.headers, tableTrigger.alignments);
      }
      const setextLevel = detectSetextHeadingTrigger(linesInPara[0] ?? "", linesInPara[1] ?? "");
      if (setextLevel) {
        return replaceWithSetextHeading(paraFrom, paraTo, (linesInPara[0] ?? "").trim(), setextLevel);
      }
    }
  }

  // 4. Multi-paragraph constructs in `doc` (pipe tables, Setext headings, multi-line `$$`/`\[` math)
  if ($from.depth === 1) {
    const curIndex = $from.index(0);

    // 4a. Closing multi-paragraph `$$` or `\]` math block
    if (trimmedPara.endsWith("$$") || trimmedPara.endsWith("\\]")) {
      const expectedOpen = trimmedPara.endsWith("$$") ? "$$" : "\\[";
      const expectedClose = trimmedPara.endsWith("$$") ? "$$" : "\\]";
      let openIdx = -1;
      let openFrom = paraFrom;
      let scanFrom = paraFrom;
      for (let idx = curIndex - 1; idx >= 0 && curIndex - idx <= 20; idx -= 1) {
        const sibling = state.doc.child(idx);
        scanFrom -= sibling.nodeSize;
        if (sibling.type.name !== "paragraph") break;
        const sibTrim = sibling.textContent.trim();
        if (sibTrim.startsWith(expectedOpen)) {
          openIdx = idx;
          openFrom = scanFrom;
          break;
        }
      }
      if (openIdx >= 0) {
        const parts: string[] = [];
        for (let idx = openIdx; idx <= curIndex; idx += 1) {
          parts.push(state.doc.child(idx).textContent);
        }
        const combined = parts.join("\n").trim();
        const latex = combined
          .slice(expectedOpen.length, combined.length - expectedClose.length)
          .trim();
        if (replaceWithBlockMath(openFrom, paraTo, latex)) {
          return true;
        }
      }
    }

    // 4b. Previous sibling paragraph + current paragraph -> Pipe Table or Setext Heading
    if (curIndex > 0) {
      const prevNode = state.doc.child(curIndex - 1);
      if (prevNode.type.name === "paragraph") {
        const prevFrom = paraFrom - prevNode.nodeSize;
        const prevText = prevNode.textContent;
        const curText = $from.parent.textContent;
        const tableTrigger = parsePipeTableTrigger(prevText, curText);
        if (tableTrigger) {
          return insertAlignedTable(prevFrom, paraTo, tableTrigger.headers, tableTrigger.alignments);
        }
        const setextLevel = detectSetextHeadingTrigger(prevText, curText);
        if (setextLevel) {
          return replaceWithSetextHeading(prevFrom, paraTo, prevText.trim(), setextLevel);
        }
      }
    }
  }

  // 5. Standalone horizontal rule (`---`, `***`, `___`)
  if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmedPara)) {
    const hrType = schema.nodes.horizontalRule;
    const paraType = schema.nodes.paragraph;
    if (hrType && paraType) {
      const hrNode = hrType.create();
      const trailingPara = paraType.create();
      const tr = state.tr.replaceWith(paraFrom, paraTo, [hrNode, trailingPara]);
      tr.setSelection(TextSelection.create(tr.doc, paraFrom + hrNode.nodeSize + 1));
      tr.setStoredMarks([]);
      editor.view.dispatch(tr.scrollIntoView());
      return true;
    }
  }

  return false;
}

/**
 * Typora-grade Markdown newline handler for `Shift+Enter` (because plain `Enter` sends the chat):
 * - Exits headings (`# Title` + Shift+Enter) into a fresh normal **paragraph** (never carries H1–H6 style!)
 * - Splits or exits bullet lists, ordered lists, task lists, and empty blockquotes cleanly
 * - Inserts newlines inside code blocks and exits on closing ` ``` ` / `~~~` or triple-newline
 * - Converts live-typed code fences, pipe tables, Setext headings, horizontal rules, and multi-line math
 * - Splits normal paragraphs cleanly with `keepMarks: false` so block Markdown (`# `, `- `, `> `, etc.) works on every line
 */
export function performMarkdownNewline(editor: Editor): boolean {
  const { state } = editor;
  const { selection, schema } = state;
  const { $from } = selection;

  // 1. Inside a code block: exit on closing fence or triple-newline, otherwise insert `\n`
  if ($from.parent.type.name === "codeBlock") {
    if (tryExitCodeBlockOnClosingFence(editor)) {
      return true;
    }
    const isAtEnd = selection.empty && $from.parentOffset === $from.parent.content.size;
    if (isAtEnd && $from.parent.textContent.endsWith("\n\n")) {
      return editor
        .chain()
        .command(({ tr }) => {
          tr.delete($from.pos - 2, $from.pos);
          return true;
        })
        .exitCode()
        .run();
    }
    return editor.commands.newlineInCode();
  }

  // 2. Live multi-line / block Markdown transforms (` ```js `, pipe tables, Setext, `$$`, `---`)
  if (tryLiveBlockTransformOnNewline(editor)) {
    return true;
  }

  // 3. Inside a heading (H1–H6): always transition the next line into normal paragraph text!
  if ($from.parent.type.name === "heading") {
    const paraType = schema.nodes.paragraph;
    if (!paraType) {
      return editor.commands.splitBlock({ keepMarks: false });
    }
    // Empty heading -> convert directly to normal paragraph
    if (selection.empty && $from.parent.content.size === 0) {
      return editor.commands.setParagraph();
    }
    // Cursor at very start of a non-empty heading -> insert empty paragraph above, keep heading intact
    if (selection.empty && $from.parentOffset === 0) {
      const tr = state.tr.insert($from.before(), paraType.create());
      editor.view.dispatch(tr.scrollIntoView());
      return true;
    }
    // Cursor at end or middle of heading -> split so line 2 is ALWAYS a normal paragraph with cleared marks
    const tr = state.tr;
    if (!selection.empty) {
      tr.deleteSelection();
    }
    const splitPos = tr.selection.$from.pos;
    if (canSplit(tr.doc, splitPos, 1, [{ type: paraType }])) {
      tr.split(splitPos, 1, [{ type: paraType }]);
      tr.setStoredMarks([]);
      editor.view.dispatch(tr.scrollIntoView());
      return true;
    }
    return editor.commands.splitBlock({ keepMarks: false });
  }

  // 4. Inside a task item or bullet/ordered list item -> split to next item or exit empty item to normal paragraph
  if (editor.isActive("taskItem") && editor.commands.splitListItem("taskItem")) {
    return true;
  }
  if (editor.isActive("listItem") && editor.commands.splitListItem("listItem")) {
    return true;
  }

  // 5. Standard ProseMirror Enter chain (createParagraphNear -> liftEmptyBlock for blockquote -> splitBlock w/ clean marks)
  return editor.commands.first(({ commands }) => [
    () => commands.createParagraphNear(),
    () => commands.liftEmptyBlock(),
    () => commands.splitBlock({ keepMarks: false }),
  ]);
}

export interface CreatePrismTipTapExtensionsOptions {
  placeholderGetter?: () => string;
  onClickInlineMath?: (latex: string, pos: number) => void;
  onClickBlockMath?: (latex: string, pos: number) => void;
  includePlaceholder?: boolean;
}

/**
 * Preserves `<details>`, `<summary>...</summary>`, `</details>`, and standalone `<svg>...</svg>`
 * lines as editable composer text instead of letting browser DOMParser strip unknown HTML tags
 * when Markdown prompts are pasted into the live TipTap composer.
 */
const PrismPreservedHtmlBlocks = Extension.create({
  name: "prismPreservedHtmlBlocks",
  markdownTokenName: "prismPreservedHtml",
  markdownTokenizer: {
    name: "prismPreservedHtml",
    level: "block",
    start(src: string) {
      const m = src.match(/<(?:details(?:\s+open)?|\/details|summary|svg(?:\s|>))/i);
      return m?.index ?? -1;
    },
    tokenize(src: string) {
      const tagMatch = src.match(
        /^(?:<details(?:\s+open)?\s*>|<\/details>|<summary>[^\n]*<\/summary>)[ \t]*(?:\n|$)/i,
      );
      if (tagMatch) {
        return {
          type: "prismPreservedHtml",
          raw: tagMatch[0],
          text: tagMatch[0].trim(),
        };
      }
      const svgMatch = src.match(/^<svg(?:\s[^>]*)?>[\s\S]*?<\/svg>[ \t]*(?:\n|$)/i);
      if (svgMatch) {
        return {
          type: "prismPreservedHtml",
          raw: svgMatch[0],
          text: svgMatch[0].trim(),
        };
      }
      return undefined;
    },
  },
  parseMarkdown(token, helpers) {
    const rawText = String(token.text ?? token.raw ?? "").trim();
    if (!rawText) return [];
    const lines = rawText.split("\n");
    if (lines.length <= 1) {
      return helpers.createNode("paragraph", undefined, [helpers.createTextNode(rawText)]);
    }
    const content: Array<ReturnType<typeof helpers.createTextNode> | ReturnType<typeof helpers.createNode>> = [];
    lines.forEach((ln, idx) => {
      if (idx > 0) content.push(helpers.createNode("hardBreak"));
      if (ln) content.push(helpers.createTextNode(ln));
    });
    return helpers.createNode("paragraph", undefined, content);
  },
});

/**
 * Builds the complete TipTap v3 real-time Markdown extension suite.
 * Used identically by `MarkdownComposer` (browser) and unit tests (`MarkdownManager`).
 */
export function createPrismTipTapExtensions(
  options: CreatePrismTipTapExtensionsOptions = {},
): AnyExtension[] {
  const extensions: AnyExtension[] = [
    StarterKit.configure({
      paragraph: false,
      code: false,
      codeBlock: false,
      underline: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: {
        openOnClick: false,
        autolink: true,
      },
    }),
    PrismParagraph,
    PrismCode,
    CodeBlockLowlight.configure({
      lowlight: PRISM_LOWLIGHT,
      defaultLanguage: "plaintext",
    }),
    Markdown.configure({
      markedOptions: {
        gfm: true,
        breaks: true,
      },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({
      table: { resizable: false },
    }),
    PrismImage.configure({
      inline: true,
      allowBase64: true,
    }),
    PrismLinkedImage,
    PrismSubscript,
    PrismSuperscript,
    PrismHighlight,
    PrismUnderline,
    PrismAbbr,
    PrismKbd,
    PrismHtmlStrike,
    PrismHtmlEntities,
    PrismEmoji,
    PrismPreservedHtmlBlocks,
    PrismLiveTypingRules,
    PrismInlineMath.configure({
      katexOptions: { ...PRISM_KATEX_OPTIONS, displayMode: false },
      ...(options.onClickInlineMath
        ? {
            onClick: (node, pos) => {
              options.onClickInlineMath?.(String(node.attrs.latex ?? ""), pos);
            },
          }
        : {}),
    }),
    PrismBlockMath.configure({
      katexOptions: { ...PRISM_KATEX_OPTIONS, displayMode: true },
      ...(options.onClickBlockMath
        ? {
            onClick: (node, pos) => {
              options.onClickBlockMath?.(String(node.attrs.latex ?? ""), pos);
            },
          }
        : {}),
    }),
  ];

  if (options.includePlaceholder !== false) {
    extensions.push(
      Placeholder.configure({
        placeholder: () => options.placeholderGetter?.() ?? "",
      }),
    );
  }

  return extensions;
}
