/**
 * Typora-style seamless WYSIWYG Markdown codec & live transform rules (`FR-3.8`).
 * Provides lossless bidirectional conversion (`Markdown ↔ Typora contenteditable DOM`)
 * and deterministic block/inline auto-conversion triggers as the user types.
 */

import { escapeXml, renderLatexToMathMlHtml } from "./latexMath";
import {
  parseMarkdownBlocks,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from "./parser";

export const ZERO_WIDTH_SPACE = "\u200B";

export type TyporaBlockTrigger =
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6 }
  | { kind: "blockquote" }
  | { kind: "ul" }
  | { kind: "ol" }
  | { kind: "task"; checked: boolean }
  | { kind: "code"; language: string }
  | { kind: "math_block" }
  | { kind: "hr" };

export type TyporaInlineTrigger =
  | { kind: "strong"; matchStart: number; matchEnd: number; text: string }
  | { kind: "em"; matchStart: number; matchEnd: number; text: string }
  | { kind: "del"; matchStart: number; matchEnd: number; text: string }
  | { kind: "code"; matchStart: number; matchEnd: number; text: string }
  | { kind: "math_inline"; matchStart: number; matchEnd: number; latex: string }
  | { kind: "math_block_inline"; matchStart: number; matchEnd: number; latex: string }
  | { kind: "link"; matchStart: number; matchEnd: number; label: string; href: string }
  | { kind: "image"; matchStart: number; matchEnd: number; alt: string; src: string };

/**
 * Minimal structural node interface so `domNodeToMarkdown` runs cleanly both inside
 * Firefox/Gecko DOM and lightweight unit-test DOM stubs without browser globals.
 */
export interface MinimalDomNode {
  nodeType: number;
  nodeName?: string;
  tagName?: string;
  textContent: string | null;
  childNodes: ArrayLike<MinimalDomNode>;
  getAttribute?: (name: string) => string | null;
  checked?: boolean;
  value?: string;
}

function escapeAttr(text: string): string {
  return escapeXml(text).replace(/'/g, "&#39;");
}

function inlineNodesToTyporaHtml(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return escapeXml(node.value);
        case "br":
          return "<br />";
        case "strong":
          return `<strong>${inlineNodesToTyporaHtml(node.children)}</strong>`;
        case "em":
          return `<em>${inlineNodesToTyporaHtml(node.children)}</em>`;
        case "del":
          return `<del>${inlineNodesToTyporaHtml(node.children)}</del>`;
        case "code":
          return `<code class="prism-inline-code">${escapeXml(node.value)}</code>`;
        case "math_inline":
          return renderTyporaInlineMathHtml(node.latex);
        case "link":
          return `<a class="prism-md-link" href="${escapeAttr(node.href)}" data-href="${escapeAttr(node.href)}">${escapeXml(node.label)}</a>`;
        case "image":
          return `<img class="prism-typora-inline-img" src="${escapeAttr(node.src)}" alt="${escapeAttr(node.alt)}" />`;
        case "citation":
          return `[${escapeXml(node.label)}]`;
      }
    })
    .join("");
}

export function renderTyporaInlineMathHtml(latex: string): string {
  const clean = latex.trim();
  return `<span class="prism-typora-math-inline" contenteditable="false" data-typora-math="inline" data-latex="${escapeAttr(clean)}" title="Click to edit LaTeX: ${escapeAttr(clean)}">${renderLatexToMathMlHtml(clean, "inline")}</span>`;
}

export function renderTyporaBlockMathHtml(latex: string): string {
  const clean = latex.trim();
  return `<div class="prism-typora-math-block" contenteditable="false" data-typora-math="block" data-latex="${escapeAttr(clean)}" title="Click to edit LaTeX equation">${renderLatexToMathMlHtml(clean || "\\;", "block")}</div>`;
}

export function renderTyporaCodeBlockHtml(language: string, code: string): string {
  const cleanLang = language.trim();
  return [
    `<div class="prism-typora-code-block" data-typora-code="true" data-lang="${escapeAttr(cleanLang)}">`,
    `<div class="prism-typora-code-head" contenteditable="false">`,
    `<input type="text" class="prism-typora-lang-input" value="${escapeAttr(cleanLang)}" placeholder="code" aria-label="Code language" />`,
    `<span class="prism-typora-code-hint">⌘↵ send</span>`,
    `</div>`,
    `<pre class="prism-typora-code-pre"><code class="prism-typora-code-body">${escapeXml(code)}</code></pre>`,
    `</div>`,
  ].join("");
}

function blockNodesToTyporaHtml(blocks: MarkdownBlockNode[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "heading": {
          const tag = `h${block.level}`;
          return `<${tag}>${inlineNodesToTyporaHtml(block.children)}</${tag}>`;
        }
        case "paragraph":
          return `<p>${inlineNodesToTyporaHtml(block.children)}</p>`;
        case "blockquote":
          return `<blockquote>${blockNodesToTyporaHtml(block.blocks)}</blockquote>`;
        case "list": {
          const tag = block.ordered ? "ol" : "ul";
          const itemsHtml = block.items
            .map((item) => {
              const inner = inlineNodesToTyporaHtml(item.children);
              if (typeof item.checked === "boolean") {
                const checkedAttr = item.checked ? ' checked="checked"' : "";
                return `<li class="prism-typora-task-li" data-task="true" data-checked="${item.checked ? "true" : "false"}"><input type="checkbox" class="prism-typora-task-cb" contenteditable="false"${checkedAttr} /><span class="prism-typora-task-text">${inner}</span></li>`;
              }
              return `<li>${inner}</li>`;
            })
            .join("");
          return `<${tag}>${itemsHtml}</${tag}>`;
        }
        case "table": {
          const thead = block.headers
            .map((cell) => `<th>${inlineNodesToTyporaHtml(cell)}</th>`)
            .join("");
          const tbody = block.rows
            .map(
              (row) =>
                `<tr>${row.map((cell) => `<td>${inlineNodesToTyporaHtml(cell)}</td>`).join("")}</tr>`,
            )
            .join("");
          return `<table class="prism-typora-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`;
        }
        case "code":
          return renderTyporaCodeBlockHtml(block.language, block.code);
        case "math_block":
          return renderTyporaBlockMathHtml(block.latex);
        case "hr":
          return `<hr class="prism-typora-hr" />`;
      }
    })
    .join("");
}

/**
 * Converts a Markdown string into clean, directly editable Typora WYSIWYG HTML.
 */
export function markdownToTyporaHtml(markdown: string): string {
  if (!markdown.trim()) {
    return "";
  }
  const blocks = parseMarkdownBlocks(markdown);
  return blockNodesToTyporaHtml(blocks);
}

/**
 * Detects Typora block-level Markdown prefixes at the start of an edited line:
 * - On Space: `# `..`###### `, `> `, `- `, `* `, `+ `, `1. `, `- [ ] `, `- [x] `
 * - On Enter / Shift+Enter (or Space): ```` ```lang ````, `$$`, `---`
 */
export function detectBlockPrefixTrigger(
  rawLine: string,
  triggerKey: "space" | "enter",
): TyporaBlockTrigger | null {
  const clean = rawLine.replace(/\u200B/g, "").replace(/\u00A0/g, " ");

  if (triggerKey === "space") {
    const hMatch = clean.match(/^(#{1,6})\s$/);
    if (hMatch) {
      return { kind: "heading", level: hMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6 };
    }
    if (/^>\s$/.test(clean)) {
      return { kind: "blockquote" };
    }
    const taskMatch = clean.match(/^[-*+]\s+\[([ xX])\]\s$/);
    if (taskMatch) {
      return { kind: "task", checked: taskMatch[1]!.toLowerCase() === "x" };
    }
    if (/^[-*+]\s$/.test(clean)) {
      return { kind: "ul" };
    }
    if (/^\d+\.\s$/.test(clean)) {
      return { kind: "ol" };
    }
    const fenceSpace = clean.match(/^```([a-zA-Z0-9_+-]+)\s$/);
    if (fenceSpace) {
      return { kind: "code", language: fenceSpace[1]! };
    }
    if (/^(?:---|\*\*\*|___)\s$/.test(clean)) {
      return { kind: "hr" };
    }
    return null;
  }

  // Triggered on Enter / Shift+Enter
  const trimmed = clean.trim();
  const fenceEnter = trimmed.match(/^```([a-zA-Z0-9_+-]*)$/);
  if (fenceEnter) {
    return { kind: "code", language: fenceEnter[1] ?? "" };
  }
  if (trimmed === "$$") {
    return { kind: "math_block" };
  }
  if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
    return { kind: "hr" };
  }
  return null;
}

/**
 * Detects completed Typora inline Markdown syntax immediately preceding the caret
 * inside a text node (zero false triggers on partial `**bold*` or currency `$10 and $20`).
 */
export function detectInlineTrigger(textBeforeCaret: string): TyporaInlineTrigger | null {
  const text = textBeforeCaret.replace(/\u200B/g, "");
  if (text.length < 3) return null;

  const lastChar = text[text.length - 1];

  // Bold `**text**` or Italic `*text*`
  if (lastChar === "*") {
    const boldMatch = text.match(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/);
    if (boldMatch && typeof boldMatch.index === "number") {
      return {
        kind: "strong",
        matchStart: boldMatch.index,
        matchEnd: text.length,
        text: boldMatch[1]!,
      };
    }
    // Only trigger italic when the opening `*` is NOT preceded by another `*` (protects `**bold*`)
    const emMatch = text.match(/(^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/);
    if (emMatch && typeof emMatch.index === "number") {
      const prefixLen = emMatch[1]!.length;
      return {
        kind: "em",
        matchStart: emMatch.index + prefixLen,
        matchEnd: text.length,
        text: emMatch[2]!,
      };
    }
    return null;
  }

  // Strikethrough `~~text~~`
  if (lastChar === "~") {
    const delMatch = text.match(/~~([^~\s](?:[^~]*[^~\s])?)~~$/);
    if (delMatch && typeof delMatch.index === "number") {
      return {
        kind: "del",
        matchStart: delMatch.index,
        matchEnd: text.length,
        text: delMatch[1]!,
      };
    }
    return null;
  }

  // Inline code `` `code` `` (not triple backtick fence)
  if (lastChar === "`") {
    const codeMatch = text.match(/(^|[^`])`([^`]+)`$/);
    if (codeMatch && typeof codeMatch.index === "number") {
      const prefixLen = codeMatch[1]!.length;
      return {
        kind: "code",
        matchStart: codeMatch.index + prefixLen,
        matchEnd: text.length,
        text: codeMatch[2]!,
      };
    }
    return null;
  }

  // Display math `$$latex$$` or Inline math `$latex$`
  if (lastChar === "$") {
    const blockMath = text.match(/\$\$([^$]+)\$\$$/);
    if (blockMath && typeof blockMath.index === "number" && blockMath[1]!.trim()) {
      return {
        kind: "math_block_inline",
        matchStart: blockMath.index,
        matchEnd: text.length,
        latex: blockMath[1]!.trim(),
      };
    }
    // Only trigger inline `$...$` when opening `$` is NOT preceded by `$` (protects `$$...$`)
    const inlineMath = text.match(/(^|[^$\\])\$([^$\s](?:[^$]*[^$\s])?)\$$/);
    if (inlineMath && typeof inlineMath.index === "number") {
      const candidate = inlineMath[2]!;
      // Reject obvious currency pairs like "$10 and $20"
      if (!/^\d[\d,.]*\s+\w/.test(candidate)) {
        const prefixLen = inlineMath[1]!.length;
        return {
          kind: "math_inline",
          matchStart: inlineMath.index + prefixLen,
          matchEnd: text.length,
          latex: candidate.trim(),
        };
      }
    }
    return null;
  }

  // LaTeX `\(...\)`, Markdown image `![alt](https://...)`, or safe link `[label](https://...)`
  if (lastChar === ")") {
    const parenMath = text.match(/\\\(([^)]+)\\\)$/);
    if (parenMath && typeof parenMath.index === "number" && parenMath[1]!.trim()) {
      return {
        kind: "math_inline",
        matchStart: parenMath.index,
        matchEnd: text.length,
        latex: parenMath[1]!.trim(),
      };
    }
    const imgMatch = text.match(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/);
    if (imgMatch && typeof imgMatch.index === "number") {
      return {
        kind: "image",
        matchStart: imgMatch.index,
        matchEnd: text.length,
        alt: imgMatch[1] ?? "",
        src: imgMatch[2]!,
      };
    }
    const linkMatch = text.match(/(^|[^!])\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (linkMatch && typeof linkMatch.index === "number") {
      const prefixLen = linkMatch[1]!.length;
      return {
        kind: "link",
        matchStart: linkMatch.index + prefixLen,
        matchEnd: text.length,
        label: linkMatch[2]!,
        href: linkMatch[3]!,
      };
    }
  }

  // Display math `\[...\]`
  if (lastChar === "]") {
    const bracketMath = text.match(/\\\[([^\]]+)\\\]$/);
    if (bracketMath && typeof bracketMath.index === "number" && bracketMath[1]!.trim()) {
      return {
        kind: "math_block_inline",
        matchStart: bracketMath.index,
        matchEnd: text.length,
        latex: bracketMath[1]!.trim(),
      };
    }
  }

  return null;
}

function cleanText(raw: string): string {
  return raw.replace(/\u200B/g, "").replace(/\u00A0/g, " ");
}

function getTag(node: MinimalDomNode): string {
  return (node.tagName ?? node.nodeName ?? "").toUpperCase();
}

function childList(node: MinimalDomNode): MinimalDomNode[] {
  const out: MinimalDomNode[] = [];
  for (let i = 0; i < node.childNodes.length; i += 1) {
    const child = node.childNodes[i];
    if (child) out.push(child);
  }
  return out;
}

function findDescendantByAttr(
  node: MinimalDomNode,
  predicate: (el: MinimalDomNode) => boolean,
): MinimalDomNode | null {
  for (const child of childList(node)) {
    if (child.nodeType === 1) {
      if (predicate(child)) return child;
      const deep = findDescendantByAttr(child, predicate);
      if (deep) return deep;
    }
  }
  return null;
}

function serializeInlineChildren(node: MinimalDomNode): string {
  const children = childList(node);
  let out = "";

  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!;
    if (child.nodeType === 3) {
      out += cleanText(child.textContent ?? "");
      continue;
    }
    if (child.nodeType !== 1) continue;

    const tag = getTag(child);
    const mathKind = child.getAttribute?.("data-typora-math");
    if (mathKind === "inline") {
      const latex = (child.getAttribute?.("data-latex") ?? "").trim();
      if (latex) out += `$${latex}$`;
      continue;
    }
    if (mathKind === "block") {
      const latex = (child.getAttribute?.("data-latex") ?? "").trim();
      if (latex) out += `\n$$\n${latex}\n$$\n`;
      continue;
    }

    if (tag === "BR") {
      // Ignore a trailing Gecko sentinel `<br>` at the end of a block element
      const isLast = i === children.length - 1;
      if (!isLast) {
        out += "\n";
      }
      continue;
    }
    if (tag === "INPUT") {
      continue;
    }
    if (tag === "STRONG" || tag === "B") {
      const inner = serializeInlineChildren(child);
      if (inner) out += `**${inner}**`;
      continue;
    }
    if (tag === "EM" || tag === "I") {
      const inner = serializeInlineChildren(child);
      if (inner) out += `*${inner}*`;
      continue;
    }
    if (tag === "DEL" || tag === "S" || tag === "STRIKE") {
      const inner = serializeInlineChildren(child);
      if (inner) out += `~~${inner}~~`;
      continue;
    }
    if (tag === "CODE") {
      const inner = cleanText(child.textContent ?? "");
      if (inner) out += `\`${inner}\``;
      continue;
    }
    if (tag === "A") {
      const label = serializeInlineChildren(child) || cleanText(child.textContent ?? "");
      const href = child.getAttribute?.("data-href") ?? child.getAttribute?.("href") ?? "";
      if (/^https?:\/\//i.test(href)) {
        out += `[${label || href}](${href})`;
      } else {
        out += label;
      }
      continue;
    }
    if (tag === "IMG") {
      const src = child.getAttribute?.("src") ?? "";
      const alt = child.getAttribute?.("alt") ?? "";
      if (/^https?:\/\//i.test(src)) {
        out += `![${alt}](${src})`;
      }
      continue;
    }
    out += serializeInlineChildren(child);
  }

  return out;
}

function serializeTable(tableEl: MinimalDomNode): string {
  const rows: string[][] = [];
  const collectRows = (container: MinimalDomNode) => {
    for (const child of childList(container)) {
      if (child.nodeType !== 1) continue;
      const tag = getTag(child);
      if (tag === "THEAD" || tag === "TBODY" || tag === "TFOOT") {
        collectRows(child);
      } else if (tag === "TR") {
        const cells: string[] = [];
        for (const cell of childList(child)) {
          if (cell.nodeType === 1 && (getTag(cell) === "TH" || getTag(cell) === "TD")) {
            cells.push(serializeInlineChildren(cell).replace(/\n+/g, " ").trim());
          }
        }
        if (cells.length > 0) rows.push(cells);
      }
    }
  };
  collectRows(tableEl);
  if (rows.length === 0) return "";
  const colCount = Math.max(...rows.map((r) => r.length));
  const formatRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, idx) => (r[idx] ?? "").replace(/\|/g, "\\|")).join(" | ")} |`;
  const header = formatRow(rows[0]!);
  const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = rows.slice(1).map(formatRow);
  return [header, sep, ...body].join("\n");
}

function serializeBlockNode(node: MinimalDomNode): string | null {
  if (node.nodeType === 3) {
    const text = cleanText(node.textContent ?? "");
    return text.length > 0 ? text : null;
  }
  if (node.nodeType !== 1) return null;

  const tag = getTag(node);

  // Code block widget
  if (node.getAttribute?.("data-typora-code") === "true") {
    const langInput = findDescendantByAttr(
      node,
      (el) => getTag(el) === "INPUT" && (el.getAttribute?.("class") ?? "").includes("prism-typora-lang-input"),
    );
    const lang = cleanText(langInput?.value ?? node.getAttribute?.("data-lang") ?? "").trim();
    const codeEl =
      findDescendantByAttr(node, (el) => getTag(el) === "CODE") ??
      findDescendantByAttr(node, (el) => getTag(el) === "PRE");
    const rawCode = cleanText(codeEl?.textContent ?? "").replace(/\n$/, "");
    return `\`\`\`${lang}\n${rawCode}\n\`\`\``;
  }

  // Display math widget
  if (node.getAttribute?.("data-typora-math") === "block") {
    const latex = (node.getAttribute?.("data-latex") ?? "").trim();
    return latex ? `$$\n${latex}\n$$` : null;
  }

  // Inline math placed directly at root
  if (node.getAttribute?.("data-typora-math") === "inline") {
    const latex = (node.getAttribute?.("data-latex") ?? "").trim();
    return latex ? `$${latex}$` : null;
  }

  if (/^H[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const inner = serializeInlineChildren(node).trim();
    return inner ? `${"#".repeat(level)} ${inner}` : null;
  }

  if (tag === "HR") {
    return "---";
  }

  if (tag === "BLOCKQUOTE") {
    const innerBlocks = serializeBlockList(node);
    if (!innerBlocks) return null;
    return innerBlocks
      .split("\n")
      .map((line) => (line ? `> ${line}` : ">"))
      .join("\n");
  }

  if (tag === "UL" || tag === "OL") {
    const ordered = tag === "OL";
    const lines: string[] = [];
    let num = 1;
    for (const child of childList(node)) {
      if (child.nodeType !== 1 || getTag(child) !== "LI") continue;
      const isTask = child.getAttribute?.("data-task") === "true";
      const text = serializeInlineChildren(child).trim();
      if (isTask) {
        const cb = findDescendantByAttr(child, (el) => getTag(el) === "INPUT");
        const isChecked =
          typeof cb?.checked === "boolean"
            ? cb.checked
            : child.getAttribute?.("data-checked") === "true";
        lines.push(`- [${isChecked ? "x" : " "}] ${text}`);
      } else if (ordered) {
        lines.push(`${num}. ${text}`);
        num += 1;
      } else {
        lines.push(`- ${text}`);
      }
    }
    return lines.length > 0 ? lines.join("\n") : null;
  }

  if (tag === "TABLE") {
    const mdTable = serializeTable(node);
    return mdTable || null;
  }

  if (tag === "PRE") {
    const rawCode = cleanText(node.textContent ?? "").replace(/\n$/, "");
    return `\`\`\`\n${rawCode}\n\`\`\``;
  }

  if (tag === "P" || tag === "DIV") {
    const inner = serializeInlineChildren(node);
    return inner.replace(/\s+$/g, "") ? inner : null;
  }

  if (tag === "BR") {
    return null;
  }

  const fallback = serializeInlineChildren(node);
  return fallback.length > 0 ? fallback : null;
}

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "BLOCKQUOTE",
  "UL",
  "OL",
  "TABLE",
  "PRE",
  "HR",
]);

function serializeBlockList(root: MinimalDomNode): string {
  const children = childList(root);
  const blocks: string[] = [];
  let inlineBuffer = "";

  const flushInline = () => {
    if (inlineBuffer.replace(/\s+/g, "").length > 0 || inlineBuffer.includes("\n")) {
      blocks.push(inlineBuffer.replace(/^\n+|\n+$/g, ""));
    }
    inlineBuffer = "";
  };

  for (const child of children) {
    const isElement = child.nodeType === 1;
    const tag = isElement ? getTag(child) : "";
    const isBlockWidget =
      isElement &&
      (BLOCK_TAGS.has(tag) ||
        child.getAttribute?.("data-typora-code") === "true" ||
        child.getAttribute?.("data-typora-math") === "block");

    if (isBlockWidget) {
      flushInline();
      const serialized = serializeBlockNode(child);
      if (serialized !== null) {
        blocks.push(serialized);
      }
    } else if (isElement && tag === "BR") {
      inlineBuffer += "\n";
    } else if (child.nodeType === 3) {
      inlineBuffer += cleanText(child.textContent ?? "");
    } else if (isElement) {
      // Inline element directly inside root (e.g. `<strong>`, `<em>`, inline math)
      const wrapper: MinimalDomNode = {
        nodeType: 1,
        tagName: "SPAN",
        textContent: child.textContent,
        childNodes: [child],
      };
      inlineBuffer += serializeInlineChildren(wrapper);
    }
  }
  flushInline();

  return blocks.filter((b) => b.length > 0).join("\n\n");
}

/**
 * Serializes a Typora `contenteditable` DOM tree back into normalized GFM + LaTeX Markdown.
 */
export function domNodeToMarkdown(root: MinimalDomNode): string {
  return serializeBlockList(root).replace(/\n{3,}/g, "\n\n").trimEnd();
}
