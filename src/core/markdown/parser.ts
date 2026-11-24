import type { CitationAnchor } from "../types";

export type MarkdownInlineNode =
  | { type: "text"; value: string }
  | { type: "br" }
  | { type: "strong"; children: MarkdownInlineNode[] }
  | { type: "em"; children: MarkdownInlineNode[] }
  | { type: "del"; children: MarkdownInlineNode[] }
  | { type: "code"; value: string }
  | { type: "math_inline"; latex: string }
  | { type: "link"; label: string; href: string }
  | { type: "image"; alt: string; src: string }
  | { type: "citation"; label: string; citation?: CitationAnchor };

export type MarkdownBlockNode =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: MarkdownInlineNode[] }
  | { type: "paragraph"; children: MarkdownInlineNode[] }
  | { type: "code"; language: string; code: string }
  | { type: "math_block"; latex: string }
  | { type: "blockquote"; blocks: MarkdownBlockNode[] }
  | { type: "list"; ordered: boolean; items: Array<{ checked?: boolean; children: MarkdownInlineNode[] }> }
  | {
      type: "table";
      headers: MarkdownInlineNode[][];
      alignments: Array<"left" | "center" | "right" | null>;
      rows: MarkdownInlineNode[][][];
    }
  | { type: "hr" };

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
 * Parses inline GFM Markdown, LaTeX math (`$...$` and `\(...\)`), safe links/images,
 * and interactive citation tokens (`[1]`, `[p. 4]`).
 */
export function parseMarkdownInline(
  input: string,
  citations: CitationAnchor[] = [],
  depth = 0,
): MarkdownInlineNode[] {
  if (!input) return [];
  const citIndex = buildCitationIndex(citations);
  const out: MarkdownInlineNode[] = [];
  let i = 0;

  const pushText = (txt: string) => {
    if (!txt) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === "text") {
      prev.value += txt;
    } else {
      out.push({ type: "text", value: txt });
    }
  };

  while (i < input.length) {
    const rest = input.slice(i);

    // Preserve explicit single newlines inside chat paragraphs as line breaks
    if (rest[0] === "\n") {
      out.push({ type: "br" });
      i += 1;
      continue;
    }

    // Escaped literal dollar `\$`
    if (rest.startsWith("\\$")) {
      pushText("$");
      i += 2;
      continue;
    }

    // Inline code `` `...` ``
    if (rest[0] === "`") {
      const end = rest.indexOf("`", 1);
      if (end > 1) {
        out.push({ type: "code", value: rest.slice(1, end) });
        i += end + 1;
        continue;
      }
    }

    // Inline math `\(...\)`
    if (rest.startsWith("\\(")) {
      const end = rest.indexOf("\\)", 2);
      if (end > 2) {
        out.push({ type: "math_inline", latex: rest.slice(2, end).trim() });
        i += end + 2;
        continue;
      }
    }

    // Inline math `$...$` (not `$$`, not followed by whitespace, not preceded by digit/currency)
    if (rest[0] === "$" && rest[1] !== "$" && rest[1] !== " ") {
      let end = -1;
      for (let j = 1; j < rest.length; j += 1) {
        if (rest[j] === "\\" && j + 1 < rest.length) {
          j += 1;
          continue;
        }
        if (rest[j] === "$" && rest[j - 1] !== " ") {
          end = j;
          break;
        }
      }
      if (end > 1) {
        const candidate = rest.slice(1, end);
        // Reject obvious currency pairs like "$10 and $20"
        if (!/^\d[\d,.]*\s+\w/.test(candidate)) {
          out.push({ type: "math_inline", latex: candidate.trim() });
          i += end + 1;
          continue;
        }
      }
    }

    // Inline image `![alt](https://... | data:image/...)`
    if (rest.startsWith("![")) {
      const imgMatch = rest.match(
        /^!\[([^\]]*)\]\(((?:https?:\/\/|data:image\/(?:png|jpeg|jpg|webp|gif);base64,)[^\s)]+)\)/i,
      );
      if (imgMatch) {
        out.push({ type: "image", alt: imgMatch[1] ?? "", src: imgMatch[2]! });
        i += imgMatch[0].length;
        continue;
      }
    }

    // Safe Markdown link `[label](https://... | zotero://...)`
    if (rest[0] === "[") {
      const linkMatch = rest.match(/^\[([^\]]+)\]\(((?:https?:\/\/|zotero:\/\/)[^\s)]+)\)/i);
      if (linkMatch) {
        out.push({ type: "link", label: linkMatch[1]!, href: linkMatch[2]! });
        i += linkMatch[0].length;
        continue;
      }

      // Citation chips: `[1]`, `[1, 2]`, `[p. 4]`, `[pp. 4-5]`, `[S1]`, `[Author 2025, p. 4]`, `[张 2024, p. 4]`
      const multiNumMatch = citations.length > 0 ? rest.match(/^\[(\d+(?:\s*,\s*\d+)+)\]/) : null;
      if (multiNumMatch) {
        const parts = multiNumMatch[1]!.split(",").map((s) => s.trim()).filter(Boolean);
        for (const num of parts) {
          const matched = citIndex.get(num) ?? citIndex.get(num.toLowerCase());
          out.push({
            type: "citation",
            label: matched?.label ?? num,
            citation: matched,
          });
        }
        i += multiNumMatch[0].length;
        continue;
      }

      const citMatch = rest.match(
        /^\[(\d+|S\d+|pp?\.\s*\d+(?:[-–]\d+)?|[\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+(?:19|20)\d{2}[a-z]?(?:,\s*pp?\.\s*\d+(?:[-–]\d+)?)?)\]/iu,
      );
      if (citMatch) {
        const inner = citMatch[1]!.trim();
        // Do not hijack bare `[1]` (e.g. `arr[1]`) when no citation anchors exist
        if (/^\d+$/.test(inner) && citations.length === 0) {
          pushText(rest[0]!);
          i += 1;
          continue;
        }
        const lowerInner = inner.toLowerCase();
        const pageNumFromInner = inner.match(/pp?\.\s*(\d+)/i)?.[1];
        const matched =
          citIndex.get(inner) ??
          citIndex.get(lowerInner) ??
          (pageNumFromInner
            ? citations.find((c) => {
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
          citations.find((c) => `p. ${c.pageNumber}` === lowerInner);
        out.push({
          type: "citation",
          label: matched?.label ?? inner,
          citation: matched,
        });
        i += citMatch[0].length;
        continue;
      }
    }

    // Bold `**...**`
    if (depth < 4 && rest.startsWith("**")) {
      const end = rest.indexOf("**", 2);
      if (end > 2) {
        out.push({
          type: "strong",
          children: parseMarkdownInline(rest.slice(2, end), citations, depth + 1),
        });
        i += end + 2;
        continue;
      }
    }

    // Strikethrough `~~...~~`
    if (depth < 4 && rest.startsWith("~~")) {
      const end = rest.indexOf("~~", 2);
      if (end > 2) {
        out.push({
          type: "del",
          children: parseMarkdownInline(rest.slice(2, end), citations, depth + 1),
        });
        i += end + 2;
        continue;
      }
    }

    // Italic `*...*`
    if (depth < 4 && rest[0] === "*" && rest[1] !== "*" && rest[1] !== " ") {
      const end = rest.indexOf("*", 1);
      if (end > 1 && rest[end - 1] !== " ") {
        out.push({
          type: "em",
          children: parseMarkdownInline(rest.slice(1, end), citations, depth + 1),
        });
        i += end + 1;
        continue;
      }
    }

    pushText(rest[0]!);
    i += 1;
  }

  return out;
}

function splitTableRow(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function parseTableAlignments(line: string): Array<"left" | "center" | "right" | null> | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|") || !/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed)) {
    return null;
  }
  return splitTableRow(trimmed).map((seg) => {
    const left = seg.startsWith(":");
    const right = seg.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return null;
  });
}

/**
 * Full GitHub-Flavored Markdown + LaTeX display math block parser (`FR-3.7`).
 * Safe for incremental streaming (gracefully renders unclosed fences or `$$` blocks in progress).
 */
export function parseMarkdownBlocks(
  markdown: string,
  citations: CitationAnchor[] = [],
): MarkdownBlockNode[] {
  const blocks: MarkdownBlockNode[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    // Fenced code / mermaid / svg blocks
    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language, code: codeLines.join("\n") });
      continue;
    }

    // Display math block `$$ ... $$` (single-line or multi-line)
    if (trimmed.startsWith("$$")) {
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        blocks.push({ type: "math_block", latex: trimmed.slice(2, -2).trim() });
        index += 1;
        continue;
      }
      const mathLines: string[] = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) mathLines.push(firstRest);
      index += 1;
      while (index < lines.length) {
        const cur = (lines[index] ?? "").trim();
        if (cur.endsWith("$$")) {
          const before = cur.slice(0, -2).trim();
          if (before) mathLines.push(before);
          index += 1;
          break;
        }
        mathLines.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push({ type: "math_block", latex: mathLines.join("\n").trim() });
      continue;
    }

    // Display math block `\[ ... \]`
    if (trimmed.startsWith("\\[")) {
      if (trimmed.endsWith("\\]") && trimmed.length > 4) {
        blocks.push({ type: "math_block", latex: trimmed.slice(2, -2).trim() });
        index += 1;
        continue;
      }
      const mathLines: string[] = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) mathLines.push(firstRest);
      index += 1;
      while (index < lines.length) {
        const cur = (lines[index] ?? "").trim();
        if (cur.endsWith("\\]")) {
          const before = cur.slice(0, -2).trim();
          if (before) mathLines.push(before);
          index += 1;
          break;
        }
        mathLines.push(lines[index] ?? "");
        index += 1;
      }
      blocks.push({ type: "math_block", latex: mathLines.join("\n").trim() });
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    // GFM Table (also tolerates an optional blank line between header, separator, and rows emitted by some LLMs)
    if (trimmed.includes("|")) {
      let sepIdx = index + 1;
      if (sepIdx < lines.length && (lines[sepIdx] ?? "").trim() === "") {
        sepIdx += 1;
      }
      const alignments = sepIdx < lines.length ? parseTableAlignments(lines[sepIdx] ?? "") : null;
      if (alignments) {
        const headerCells = splitTableRow(line);
        index = sepIdx + 1;
        const bodyRows: MarkdownInlineNode[][][] = [];
        while (index < lines.length) {
          const rowLine = (lines[index] ?? "").trim();
          if (!rowLine) {
            const peekNext = (lines[index + 1] ?? "").trim();
            if (peekNext.startsWith("|") && peekNext.indexOf("|", 1) > 0) {
              index += 1;
              continue;
            }
            break;
          }
          if (!rowLine.includes("|")) break;
          const cells = splitTableRow(rowLine);
          bodyRows.push(
            headerCells.map((_, cIdx) => parseMarkdownInline(cells[cIdx] ?? "", citations)),
          );
          index += 1;
        }
        blocks.push({
          type: "table",
          headers: headerCells.map((h) => parseMarkdownInline(h, citations)),
          alignments,
          rows: bodyRows,
        });
        continue;
      }
    }

    // Headings h1–h6
    const hMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      blocks.push({
        type: "heading",
        level: hMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6,
        children: parseMarkdownInline(hMatch[2]!.trim(), citations),
      });
      index += 1;
      continue;
    }

    // Blockquotes (supports nested markdown blocks)
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index] ?? "")) {
        quoteLines.push((lines[index] ?? "").replace(/^\s*>\s?/, ""));
        index += 1;
      }
      blocks.push({
        type: "blockquote",
        blocks: parseMarkdownBlocks(quoteLines.join("\n"), citations),
      });
      continue;
    }

    // Unordered & Task Lists (`- [ ]`, `- [x]`, `- item`, `* item`)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: Array<{ checked?: boolean; children: MarkdownInlineNode[] }> = [];
      while (index < lines.length && /^\s*[-*+]\s+/.test(lines[index] ?? "")) {
        const rawItem = (lines[index] ?? "").replace(/^\s*[-*+]\s+/, "");
        const taskMatch = rawItem.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          items.push({
            checked: taskMatch[1]!.toLowerCase() === "x",
            children: parseMarkdownInline(taskMatch[2]!, citations),
          });
        } else {
          items.push({ children: parseMarkdownInline(rawItem, citations) });
        }
        index += 1;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    // Ordered Lists (`1. item`)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: Array<{ checked?: boolean; children: MarkdownInlineNode[] }> = [];
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index] ?? "")) {
        const rawItem = (lines[index] ?? "").replace(/^\s*\d+\.\s+/, "");
        items.push({ children: parseMarkdownInline(rawItem, citations) });
        index += 1;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    // Paragraph (join contiguous plain lines until a block boundary)
    const paraLines: string[] = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index] ?? "";
      const nextTrim = next.trim();
      if (
        !nextTrim ||
        nextTrim.startsWith("```") ||
        nextTrim.startsWith("$$") ||
        nextTrim.startsWith("\\[") ||
        /^(?:---+|\*\*\*+|___+)$/.test(nextTrim) ||
        /^#{1,6}\s+/.test(next) ||
        /^\s*>\s?/.test(next) ||
        /^\s*[-*+]\s+/.test(next) ||
        /^\s*\d+\.\s+/.test(next) ||
        (nextTrim.includes("|") &&
          index + 1 < lines.length &&
          parseTableAlignments(lines[index + 1] ?? "") !== null)
      ) {
        break;
      }
      paraLines.push(next);
      index += 1;
    }
    blocks.push({
      type: "paragraph",
      children: parseMarkdownInline(paraLines.join("\n"), citations),
    });
  }

  return blocks;
}

/**
 * Checks whether a draft string contains rich structural syntax (LaTeX math, tables,
 * headings, lists, blockquotes, fenced code, or links) that benefits from live rich preview.
 */
export function hasRichMarkdownPreviewContent(draft: string): boolean {
  const trimmed = draft.trim();
  if (!trimmed) return false;
  return (
    /(?:\$\$|\\\(|\\\[|\\begin\{|\$[^$\s][^$]*\$)/.test(trimmed) ||
    /```/.test(trimmed) ||
    /^#{1,6}\s+/m.test(trimmed) ||
    /^\|.+\|\s*\n\s*\|?\s*:?-{2,}/m.test(trimmed) ||
    /^\s*>\s+/m.test(trimmed) ||
    /^\s*(?:[-*+]|\d+\.)\s+/m.test(trimmed) ||
    /\*\*[^*]+\*\*|\*[^*\s][^*]*\*|~~[^~]+~~|`[^`]+`|!?\[[^\]]*\]\(https?:\/\//.test(trimmed)
  );
}
