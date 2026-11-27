import { getSchema, type Editor } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { renderMarkdownDocument } from "../../src/core/markdown/markdownItEngine";
import {
  PRISM_LOWLIGHT,
  createPrismTipTapExtensions,
  decodeHtmlEntityToken,
  detectCodeFenceTrigger,
  detectSetextHeadingTrigger,
  hasTipTapDocContent,
  looksLikeMarkdownText,
  normalizeComposerMarkdown,
  parsePipeTableTrigger,
  performMarkdownNewline,
  preprocessMarkdownForTipTap,
  resolveEmojiShortcode,
  shouldParseClipboardAsMarkdown,
} from "../../src/core/markdown/tiptapMarkdownKit";

const SAMPLE_MARKDOWN_FIXTURE = `# Editor.md

![Editor.md Logo](https://pandao.github.io/editor.md/images/logos/editormd-logo-180x180.png)

[![GitHub Stars](https://img.shields.io/github/stars/pandao/editor.md.svg)](https://github.com/pandao/editor.md)
[![GitHub Forks](https://img.shields.io/github/forks/pandao/editor.md.svg)](https://github.com/pandao/editor.md)
[![GitHub Tag](https://img.shields.io/github/tag/pandao/editor.md.svg)](https://github.com/pandao/editor.md)
[![GitHub Release](https://img.shields.io/github/release/pandao/editor.md.svg)](https://github.com/pandao/editor.md)
[![GitHub Issues](https://img.shields.io/github/issues/pandao/editor.md.svg)](https://github.com/pandao/editor.md)
[![Bower Version](https://img.shields.io/bower/v/editor.md.svg)](https://github.com/pandao/editor.md)

## Features

- [Features](#features)
- [Headings](#headings)
- [Tables](#tables)

---

# H1 Header
## H2 Header
### H3 Header
#### H4 Header
##### H5 Header
###### H6 Header

# Heading 1 Link [Heading Link](https://github.com/pandao/editor.md "Heading link")
## Heading 2 Link [Heading Link](https://github.com/pandao/editor.md "Heading link")
### Heading 3 Link [Heading Link](https://github.com/pandao/editor.md "Heading link")
#### Heading 4 Link [Heading Link](https://github.com/pandao/editor.md "Heading link") & [Second Heading Link](https://github.com/pandao/editor.md "Heading link")

H1 Header (Underline)
=====================

H2 Header (Underline)
---------------------

- **Strikethrough:** ~~Strikethrough~~ | <s>Strikethrough (when HTML tag decoding is enabled)</s>
- **Italic:** _Italic_ | _Italic_
- **Bold (Emphasis):** **Emphasis** | **Emphasis**
- **Bold & Italic:** _**Emphasis Italic**_ | _**Emphasis Italic**_
- **Subscript & Superscript:** Subscript: X<sub>2</sub>, Superscript: O<sup>2</sup>
- **Inline Link:** [Links](http://localhost/)
- **Link with Title:** [Links with title](http://localhost/ "link title")
- **Autolink (\`<link>\`):** <https://github.com>
- **Reference Link:** [Reference link][id/name]
- **GFM \`@\` Mention:** @pandao

[id/name]: http://link-url/

The <abbr title="Hyper Text Markup Language">HTML</abbr> specification is maintained by the <abbr title="World Wide Web Consortium">W3C</abbr>.

> Standard blockquote with [Link](http://localhost/).

\`$ npm install marked\`

    <?php
        echo "Hello world!";
    ?>

Preformatted text example:

    | First Header  | Second Header |
    | ------------- | ------------- |
    | Content Cell  | Content Cell  |

\`\`\`javascript
function test() {
  console.log("Hello world!");
}
\`\`\`

\`\`\`html
<!DOCTYPE html>
<html>
  <head><title>Hello world!</title></head>
  <body><h1>Hello world!</h1></body>
</html>
\`\`\`

![Follow your heart](https://pandao.github.io/editor.md/examples/images/4.jpg)

![Xiamen Baicheng Beach](https://pandao.github.io/editor.md/examples/images/8.jpg)

[![Li Jian's Debut Album Cover](https://pandao.github.io/editor.md/examples/images/7.jpg)](https://pandao.github.io/editor.md/examples/images/7.jpg "李健首张专辑《似水流年》封面")

- **A**
  - **B**
  - **C**
- **D**
- **E**
- **F**
- **G**
- **H**
- **I**
- **J**
- **K**
- **L**

1. [Link 1](https://example.com/1) \`c1\`
2. [Link 2](https://example.com/2) \`c2\`
3. [Link 3](https://example.com/3) \`c3\`
4. [Link 4](https://example.com/4) \`c4\`
5. [Link 5](https://example.com/5) \`c5\`
6. [Link 6](https://example.com/6) \`c6\`
7. [Link 7](https://example.com/7) \`c7\`
8. [Link 8](https://example.com/8) \`c8\`
9. [Link 9](https://example.com/9) \`c9\`
10. [Link 10](https://example.com/10) \`c10\`
11. [Link 11](https://example.com/11) \`c11\`
12. [Link 12](https://example.com/12) \`c12\`
13. [Link 13](https://example.com/13) \`c13\`
14. [Link 14](https://example.com/14)
15. [Link 15](https://example.com/15)
16. [Link 16](https://example.com/16)

| First Header | Second Header |
| ------------ | ------------- |
| Content Cell | Content Cell  |

| Function Name | Description                |
| ------------- | -------------------------- |
| \`help()\`      | Display the help window.   |
| \`destroy()\`   | **Destroy your computer!** |

| Item     | Value |
| -------- | ----: |
| Computer | $1600 |
| Phone    |   $12 |
| Pipe     |    $1 |

| Left-Aligned  | Center-Aligned  | Right-Aligned |
| :------------ | :-------------: | ------------: |
| col 3 is      | some wordy text |         $1600 |
| col 2 is      |    centered     |           $12 |
| zebra stripes |    are neat     |            $1 |

&copy; &amp; &uml; &trade; &iexcl; &pound; &lt; &gt; &yen; &euro; &reg; &plusmn; &para; &sect; &brvbar; &macr; &laquo; &raquo; &middot;

X&sup2; Y&sup3; &frac34; &frac14; &times; &divide;

18&ordm;C &quot; &apos;

\\*literal asterisks\\*

- [x] GFM task list 1
- [x] GFM task list 2
- [ ] GFM task list 3
  - [ ] GFM task list 3-1
  - [ ] GFM task list 3-2
  - [ ] GFM task list 3-3
- [ ] GFM task list 4
  - [ ] GFM task list 4-1
  - [ ] GFM task list 4-2

Emoji example: :smiley:

> Blockquotes with emoji :star:

#### Combined GFM Task Lists, Emoji, FontAwesome & Editor.md Icons :editormd-logo-5x:

- [x] :smiley: \`@mentions\`, \`#refs\`, [links](#), **formatting**, and <del>tags</del> supported :editormd-logo:
- [x] List syntax required :editormd-logo-3x:
- [x] :smiley: This is a complete item :smiley:
- [ ] This is an incomplete item [test link](#) :fa-star: @pandao
- [ ] This is an incomplete item :fa-star: :fa-gear:
  - [ ] :smiley: This is an incomplete item [test link](#) :fa-star: :fa-gear:
  - [ ] :smiley: This is :fa-star: :fa-gear: an incomplete item [test link](#)

$$E = mc^2$$

Inline equations: Inline $E = mc^2$ inline, inline $E = mc^2$ inline.

$$\\sqrt{3x - 1} + (1 + x)^2$$

$$\\sin(\\alpha)^{\\theta} = \\sum_{i=0}^{n}(x^i + \\cos(f))$$
`;

describe("Prism TipTap v3 real-time Markdown kit (full markdown_sample.md coverage)", () => {
  const extensions = createPrismTipTapExtensions({ includePlaceholder: false });
  const schema = getSchema(extensions);
  const manager = new MarkdownManager({
    extensions,
    markedOptions: { gfm: true, breaks: true },
  });

  it("parses the ENTIRE markdown_sample.md into a valid ProseMirror document with zero unrendered constructs", () => {
    const sample = SAMPLE_MARKDOWN_FIXTURE;
    const parsed = manager.parse(preprocessMarkdownForTipTap(sample));
    const pmDoc = schema.nodeFromJSON(parsed);
    expect(() => pmDoc.check()).not.toThrow();

    const nodeCounts: Record<string, number> = {};
    const markCounts: Record<string, number> = {};
    const images: Array<{ src: string; alt: string; href: string | null; linkTitle: string | null }> = [];
    const codeBlocks: Array<{ lang: string | null; text: string }> = [];
    const maths: Array<{ type: string; latex: string }> = [];
    const alignedCells: Array<{ align: string | null; text: string }> = [];
    const headings: Array<{ level: number; text: string }> = [];
    const abbrs: Array<{ title: string | null; text: string }> = [];
    const suspiciousRaw: string[] = [];

    pmDoc.descendants((node, _pos, parent) => {
      nodeCounts[node.type.name] = (nodeCounts[node.type.name] ?? 0) + 1;
      for (const m of node.marks) {
        markCounts[m.type.name] = (markCounts[m.type.name] ?? 0) + 1;
        if (m.type.name === "abbr" && node.isText) {
          abbrs.push({ title: (m.attrs.title as string | null) ?? null, text: node.text ?? "" });
        }
      }
      if (node.type.name === "heading") {
        headings.push({ level: Number(node.attrs.level), text: node.textContent });
      }
      if (node.type.name === "image") {
        images.push({
          src: String(node.attrs.src ?? ""),
          alt: String(node.attrs.alt ?? ""),
          href: (node.attrs.href as string | null) ?? null,
          linkTitle: (node.attrs.linkTitle as string | null) ?? null,
        });
      }
      if (node.type.name === "codeBlock") {
        codeBlocks.push({
          lang: (node.attrs.language as string | null) ?? null,
          text: node.textContent,
        });
      }
      if (node.type.name === "inlineMath" || node.type.name === "blockMath") {
        maths.push({ type: node.type.name, latex: String(node.attrs.latex ?? "") });
      }
      if (node.type.name === "tableHeader" || node.type.name === "tableCell") {
        alignedCells.push({
          align: (node.attrs.align as string | null) ?? null,
          text: node.textContent,
        });
      }
      if (node.isText && node.text && parent?.type.name !== "codeBlock") {
        const isCode = node.marks.some((m) => m.type.name === "code");
        if (!isCode) {
          if (/<\/?(?:sub|sup|s|del|abbr|mark|u|kbd)\b/i.test(node.text)) {
            suspiciousRaw.push(`html:${node.text}`);
          }
          if (/&(?:copy|sup2|sup3|frac34|frac14|times|divide|ordm|trade|reg|euro|yen|pound|laquo|raquo|plusmn|para|sect|brvbar|macr|middot|uml|iexcl);/i.test(node.text)) {
            suspiciousRaw.push(`entity:${node.text}`);
          }
          if (/:(?:smiley|star|fa-star|fa-gear|editormd-logo(?:-?\dx)?):/i.test(node.text)) {
            suspiciousRaw.push(`emoji:${node.text}`);
          }
          if (/\[!\[/.test(node.text)) {
            suspiciousRaw.push(`linkedImg:${node.text}`);
          }
        }
      }
      return true;
    });

    // Zero raw unrendered HTML tags, entities, emoji shortcodes, or linked image syntax
    expect(suspiciousRaw).toEqual([]);

    // All 6 heading levels (ATX H1-H6 + Setext H1/H2 underline headings)
    for (const lvl of [1, 2, 3, 4, 5, 6]) {
      expect(headings.some((h) => h.level === lvl)).toBe(true);
    }
    expect(headings.some((h) => h.level === 1 && h.text === "H1 Header (Underline)")).toBe(true);
    expect(headings.some((h) => h.level === 2 && h.text === "H2 Header (Underline)")).toBe(true);

    // All 10 images (3 standalone + 6 GitHub badge linked images + 1 album cover linked image with title)
    expect(images).toHaveLength(10);
    expect(images.filter((i) => i.href === "https://github.com/pandao/editor.md")).toHaveLength(6);
    const album = images.find((i) => i.alt === "Li Jian's Debut Album Cover");
    expect(album?.href).toBe("https://pandao.github.io/editor.md/examples/images/7.jpg");
    expect(album?.linkTitle).toBe("李健首张专辑《似水流年》封面");

    // Inline rich marks: bold, italic, strike (~~ + <s> + <del>), code, link, sub, sup, abbr
    expect(markCounts.bold).toBeGreaterThanOrEqual(20);
    expect(markCounts.italic).toBeGreaterThanOrEqual(4);
    expect(markCounts.strike).toBeGreaterThanOrEqual(3);
    expect(markCounts.code).toBeGreaterThanOrEqual(15);
    expect(markCounts.link).toBeGreaterThanOrEqual(30);
    expect(markCounts.subscript).toBe(1);
    expect(markCounts.superscript).toBe(1);
    expect(abbrs).toEqual([
      { title: "Hyper Text Markup Language", text: "HTML" },
      { title: "World Wide Web Consortium", text: "W3C" },
    ]);

    // Code blocks (2 indented + javascript + html) with Lowlight language registry ready
    expect(codeBlocks).toHaveLength(4);
    expect(codeBlocks.some((c) => c.lang === "javascript" && c.text.includes("function test()"))).toBe(true);
    expect(codeBlocks.some((c) => c.lang === "html" && c.text.includes("<!DOCTYPE html>"))).toBe(true);
    expect(PRISM_LOWLIGHT.registered("javascript")).toBe(true);
    expect(PRISM_LOWLIGHT.registered("html")).toBe(true);
    expect(PRISM_LOWLIGHT.registered("php")).toBe(true);

    // GFM tables with column alignments & currency values ($1600, $12, $1) kept as plain text
    expect(nodeCounts.table).toBe(4);
    expect(alignedCells.some((c) => c.text === "Left-Aligned" && c.align === "left")).toBe(true);
    expect(alignedCells.some((c) => c.text === "Center-Aligned" && c.align === "center")).toBe(true);
    expect(alignedCells.some((c) => c.text === "Right-Aligned" && c.align === "right")).toBe(true);
    expect(alignedCells.some((c) => c.text === "$1600" && c.align === "right")).toBe(true);
    expect(alignedCells.some((c) => c.text === "$12" && c.align === "right")).toBe(true);
    expect(alignedCells.some((c) => c.text === "$1" && c.align === "right")).toBe(true);

    // HTML5 entities decoded cleanly into real Unicode symbols
    const fullText = pmDoc.textContent;
    expect(fullText).toContain("© & ¨ ™ ¡ £ < > ¥ € ® ± ¶ § ¦ ¯ « » ·");
    expect(fullText).toContain("X² Y³ ¾ ¼ × ÷");
    expect(fullText).toContain("18ºC \" '");
    // Escaped asterisks
    expect(fullText).toContain("*literal asterisks*");

    // Nested GFM task lists + emoji shortcodes
    expect(nodeCounts.taskList).toBeGreaterThanOrEqual(4);
    expect(nodeCounts.taskItem).toBe(16);
    expect(fullText).toContain("Emoji example: 😃");
    expect(fullText).toContain("Blockquotes with emoji ⭐");
    expect(fullText).toContain("★");
    expect(fullText).toContain("⚙");
    expect(fullText).toContain("📝");

    // KaTeX inline & display equations (3 display + 2 inline; zero false currency matches)
    expect(maths.filter((m) => m.type === "blockMath")).toEqual([
      { type: "blockMath", latex: "E = mc^2" },
      { type: "blockMath", latex: "\\sqrt{3x - 1} + (1 + x)^2" },
      { type: "blockMath", latex: "\\sin(\\alpha)^{\\theta} = \\sum_{i=0}^{n}(x^i + \\cos(f))" },
    ]);
    expect(maths.filter((m) => m.type === "inlineMath")).toEqual([
      { type: "inlineMath", latex: "E = mc^2" },
      { type: "inlineMath", latex: "E = mc^2" },
    ]);

    // Round-trip serialization re-parses into a valid ProseMirror document too
    const serialized = manager.serialize(pmDoc.toJSON());
    expect(serialized).toContain("[![GitHub Stars](https://img.shields.io/github/stars/pandao/editor.md.svg)](https://github.com/pandao/editor.md)");
    expect(serialized).toContain("<sub>2</sub>");
    expect(serialized).toContain("<sup>2</sup>");
    expect(serialized).toContain('<abbr title="Hyper Text Markup Language">HTML</abbr>');
    const reparsed = schema.nodeFromJSON(manager.parse(preprocessMarkdownForTipTap(serialized)));
    expect(() => reparsed.check()).not.toThrow();
  });

  it("handles highlight, underline, kbd, tilde/caret sub/sup, and \\[...\\] / \\(...\\) math", () => {
    const md = [
      "Press <kbd>Cmd</kbd>+<kbd>K</kbd>, see ==important==, <u>underlined</u>, H~2~O, O^2^, and \\(\\alpha + \\beta\\).",
      "",
      "\\[",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "\\]",
    ].join("\n");
    const doc = schema.nodeFromJSON(manager.parse(preprocessMarkdownForTipTap(md)));
    expect(() => doc.check()).not.toThrow();
    const json = JSON.stringify(doc.toJSON());
    expect(json).toContain('"type":"kbd"');
    expect(json).toContain('"type":"highlight"');
    expect(json).toContain('"type":"underline"');
    expect(json).toContain('"type":"subscript"');
    expect(json).toContain('"type":"superscript"');
    expect(json).toContain('"type":"inlineMath"');
    expect(json).toContain('"type":"blockMath"');
  });

  it("does not turn plain arithmetic carets or approximate tildes into sup/sub", () => {
    const md = "Compute 2^3 + 4^5 in ~5 to ~10 minutes for $10 and $20.";
    const doc = schema.nodeFromJSON(manager.parse(preprocessMarkdownForTipTap(md)));
    const json = JSON.stringify(doc.toJSON());
    expect(json).not.toContain('"type":"superscript"');
    expect(json).not.toContain('"type":"subscript"');
    expect(json).not.toContain('"type":"inlineMath"');
  });
});

describe("Clipboard Markdown paste detection (VS Code, browsers, plain text)", () => {
  it("parses Markdown copied from VS Code even when syntax-colored text/html is attached", () => {
    const plain = "# Editor.md\n\n- **Bold** item\n- [x] Task :smiley:";
    const vscodeHtml =
      '<div style="color:#d4d4d4;background:#1e1e1e;font-family:Menlo"><div><span style="color:#569cd6"># Editor.md</span></div><br><div><span>- **Bold** item</span></div><div><span>- [x] Task :smiley:</span></div></div>';
    expect(shouldParseClipboardAsMarkdown(plain, vscodeHtml)).toBe(true);
  });

  it("parses Markdown copied from GitHub raw/code view wrapped in <pre><code>", () => {
    const plain = "## Heading\n\n| A | B |\n|---|---|\n| 1 | 2 |";
    const ghHtml = `<pre><code>${plain}</code></pre>`;
    expect(shouldParseClipboardAsMarkdown(plain, ghHtml)).toBe(true);
  });

  it("preserves true semantic rich HTML copied from rendered webpages or Zotero notes", () => {
    const plain = "Rendered title\nSome text";
    const richHtml = "<h1>Rendered title</h1><p>Some <strong>text</strong></p>";
    expect(shouldParseClipboardAsMarkdown(plain, richHtml)).toBe(false);
  });

  it("recognizes diverse Markdown constructs in looksLikeMarkdownText", () => {
    expect(looksLikeMarkdownText("Plain sentence with no formatting")).toBe(false);
    expect(looksLikeMarkdownText("# Heading")).toBe(true);
    expect(looksLikeMarkdownText("Subscript X<sub>2</sub>")).toBe(true);
    expect(looksLikeMarkdownText("Copyright &copy; 2026")).toBe(true);
    expect(looksLikeMarkdownText("Hello :smiley:")).toBe(true);
    expect(looksLikeMarkdownText("Inline $E = mc^2$")).toBe(true);
  });
});

describe("Live pipe-table, Setext heading, emoji, and HTML entity helpers", () => {
  it("parses GFM pipe table header + alignment separator rows", () => {
    expect(parsePipeTableTrigger("| Left | Center | Right |", "| :--- | :---: | ---: |")).toEqual({
      headers: ["Left", "Center", "Right"],
      alignments: ["left", "center", "right"],
    });
    expect(parsePipeTableTrigger("Col 1 | Col 2", "--- | ---")).toEqual({
      headers: ["Col 1", "Col 2"],
      alignments: [null, null],
    });
    expect(parsePipeTableTrigger("| Only One |", "| --- |")).toBeNull();
    expect(parsePipeTableTrigger("| A | B |", "| not-a-sep | --- |")).toBeNull();
  });

  it("detects Setext H1 (`===`) and H2 (`---`) underline headings", () => {
    expect(detectSetextHeadingTrigger("H1 Header", "====")).toBe(1);
    expect(detectSetextHeadingTrigger("H2 Header", "----")).toBe(2);
    expect(detectSetextHeadingTrigger("", "====")).toBeNull();
    expect(detectSetextHeadingTrigger("| A | B |", "----")).toBeNull();
  });

  it("resolves standard GFM emoji & Editor.md/FontAwesome shortcodes", () => {
    expect(resolveEmojiShortcode("smiley")).toBe("😃");
    expect(resolveEmojiShortcode(":star:")).toBe("⭐");
    expect(resolveEmojiShortcode("fa-star")).toBe("★");
    expect(resolveEmojiShortcode("fa-gear")).toBe("⚙");
    expect(resolveEmojiShortcode("editormd-logo-5x")).toBe("📝");
    expect(resolveEmojiShortcode("not_a_real_shortcode_xyz")).toBeNull();
  });

  it("decodes HTML5 named and numeric entities", () => {
    expect(decodeHtmlEntityToken("&copy;")).toBe("©");
    expect(decodeHtmlEntityToken("&sup2;")).toBe("²");
    expect(decodeHtmlEntityToken("&frac34;")).toBe("¾");
    expect(decodeHtmlEntityToken("&ordm;")).toBe("º");
    expect(decodeHtmlEntityToken("&#x1F600;")).toBe("😀");
    expect(decodeHtmlEntityToken("&notanentityxyz;")).toBeNull();
  });
});

describe("Sent-message markdown-it renderer parity & XSS safety on markdown_sample.md", () => {
  it("renders markdown_sample.md inline HTML formatting, entities, emoji, links, tables, and KaTeX cleanly", () => {
    const sample = SAMPLE_MARKDOWN_FIXTURE;
    const rendered = renderMarkdownDocument(sample);
    expect(rendered.html).toContain("<sub>2</sub>");
    expect(rendered.html).toContain("<sup>2</sup>");
    expect(rendered.html).toContain('<abbr class="prism-abbr" title="Hyper Text Markup Language">HTML</abbr>');
    expect(rendered.html).toContain("<s>Strikethrough (when HTML tag decoding is enabled)</s>");
    expect(rendered.html).toContain("<del>tags</del>");
    expect(rendered.html).toContain("©");
    expect(rendered.html).toContain("X²");
    expect(rendered.html).toContain("18ºC");
    expect(rendered.html).toContain("😃");
    expect(rendered.html).toContain("⭐");
    expect(rendered.html).toContain("★");
    expect(rendered.html).toContain("⚙");
    expect(rendered.html).toContain('style="text-align:center"');
    expect(rendered.html).toContain('style="text-align:right"');
    expect(rendered.html).toContain('data-prism-href="#features"');
    expect(rendered.html).toContain("katex");
  });

  it("blocks dangerous HTML tags and event handlers (XSS protection)", () => {
    const rendered = renderMarkdownDocument(
      'Safe <sub>2</sub> and <script>alert(1)</script> and <img src=x onerror="alert(1)"> and [bad](javascript:alert(1))',
    );
    expect(rendered.html).toContain("<sub>2</sub>");
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain("<img");
    expect(rendered.html).not.toContain("<a ");
    expect(rendered.html).toContain("&lt;script&gt;");
  });
});

describe("Live Shift+Enter Markdown newline & block transitions", () => {
  const extensions = createPrismTipTapExtensions({ includePlaceholder: false });
  const schema = getSchema(extensions);

  /** Lightweight headless harness backed by a real ProseMirror EditorState */
  function createHarness(docJson: Record<string, unknown>, cursorPos?: number) {
    const doc = schema.nodeFromJSON(docJson);
    let state = EditorState.create({
      schema,
      doc,
      selection:
        cursorPos !== undefined
          ? TextSelection.create(doc, cursorPos)
          : TextSelection.atEnd(doc),
    });

    const dispatch = (tr: Transaction) => {
      state = state.apply(tr);
    };

    const fakeEditor = {
      get state() {
        return state;
      },
      view: { dispatch },
      isActive: (name: string) => {
        const $from = state.selection.$from;
        for (let d = $from.depth; d >= 0; d -= 1) {
          if ($from.node(d).type.name === name) return true;
        }
        return false;
      },
      commands: {
        setParagraph: () => {
          const { $from } = state.selection;
          const paraType = schema.nodes.paragraph!;
          dispatch(state.tr.setBlockType($from.before(), $from.after(), paraType));
          return true;
        },
        setTextSelection: (pos: number) => {
          dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));
          return true;
        },
        newlineInCode: () => {
          dispatch(state.tr.insertText("\n"));
          return true;
        },
        exitCode: () => {
          const { $from } = state.selection;
          const para = schema.nodes.paragraph!.create();
          const after = $from.after();
          const tr = state.tr.insert(after, para);
          tr.setSelection(TextSelection.create(tr.doc, after + 1));
          dispatch(tr);
          return true;
        },
        splitListItem: () => false,
        splitBlock: () => {
          const pos = state.selection.$from.pos;
          const tr = state.tr.split(pos, 1, [{ type: schema.nodes.paragraph! }]);
          tr.setStoredMarks([]);
          dispatch(tr);
          return true;
        },
        createParagraphNear: () => false,
        liftEmptyBlock: () => false,
        first: (
          fn: (ctx: {
            commands: {
              createParagraphNear: () => boolean;
              liftEmptyBlock: () => boolean;
              splitBlock: () => boolean;
            };
          }) => Array<() => boolean>,
        ) => {
          for (const step of fn({ commands: fakeEditor.commands })) {
            if (step()) return true;
          }
          return false;
        },
      },
      chain: () => {
        let pendingTr = state.tr;
        const chainObj = {
          command: (cb: (ctx: { tr: Transaction }) => boolean) => {
            cb({ tr: pendingTr });
            return chainObj;
          },
          exitCode: () => {
            dispatch(pendingTr);
            pendingTr = state.tr;
            fakeEditor.commands.exitCode();
            return chainObj;
          },
          run: () => true,
        };
        return chainObj;
      },
    } as unknown as Editor;

    return {
      editor: fakeEditor,
      getState: () => state,
    };
  }

  it("exits `# test title` heading into a normal paragraph on Shift+Enter (end, middle, start, and empty)", () => {
    // 1. At end of `# test title`: line 2 MUST be normal paragraph text, NOT heading 1!
    const endCase = createHarness({
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "test title" }] },
      ],
    });
    expect(performMarkdownNewline(endCase.editor)).toBe(true);
    const endDoc = endCase.getState().doc;
    expect(endDoc.childCount).toBe(2);
    expect(endDoc.child(0).type.name).toBe("heading");
    expect(endDoc.child(0).textContent).toBe("test title");
    expect(endDoc.child(1).type.name).toBe("paragraph");
    expect(endDoc.child(1).textContent).toBe("");
    expect(endCase.getState().selection.$from.parent.type.name).toBe("paragraph");

    // 2. In middle of `# test| title`: splits into H1 `"test"` + normal paragraph `" title"`
    const midCase = createHarness(
      {
        type: "doc",
        content: [
          { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "test title" }] },
        ],
      },
      5,
    );
    expect(performMarkdownNewline(midCase.editor)).toBe(true);
    expect(midCase.getState().doc.child(0).type.name).toBe("heading");
    expect(midCase.getState().doc.child(0).textContent).toBe("test");
    expect(midCase.getState().doc.child(1).type.name).toBe("paragraph");
    expect(midCase.getState().doc.child(1).textContent).toBe(" title");

    // 3. At very start of `|# test title`: inserts blank paragraph above and preserves heading
    const startCase = createHarness(
      {
        type: "doc",
        content: [
          { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "test title" }] },
        ],
      },
      1,
    );
    expect(performMarkdownNewline(startCase.editor)).toBe(true);
    expect(startCase.getState().doc.child(0).type.name).toBe("paragraph");
    expect(startCase.getState().doc.child(1).type.name).toBe("heading");
    expect(startCase.getState().doc.child(1).textContent).toBe("test title");

    // 4. Empty heading `# |` converts directly back into normal paragraph
    const emptyCase = createHarness({
      type: "doc",
      content: [{ type: "heading", attrs: { level: 2 } }],
    });
    expect(performMarkdownNewline(emptyCase.editor)).toBe(true);
    expect(emptyCase.getState().doc.child(0).type.name).toBe("paragraph");
  });

  it("opens fenced code blocks on ```lang + Shift+Enter and exits on closing ```", () => {
    expect(detectCodeFenceTrigger("```javascript")).toEqual({ language: "javascript" });
    expect(detectCodeFenceTrigger("~~~")).toEqual({ language: null });
    expect(detectCodeFenceTrigger("plain text")).toBeNull();

    const openCase = createHarness({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "```javascript" }] }],
    });
    expect(performMarkdownNewline(openCase.editor)).toBe(true);
    expect(openCase.getState().doc.child(0).type.name).toBe("codeBlock");
    expect(openCase.getState().doc.child(0).attrs.language).toBe("javascript");

    const closeCase = createHarness({
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "javascript" },
          content: [{ type: "text", text: 'console.log("hi");\n```' }],
        },
      ],
    });
    expect(performMarkdownNewline(closeCase.editor)).toBe(true);
    expect(closeCase.getState().doc.childCount).toBe(2);
    expect(closeCase.getState().doc.child(0).textContent).toBe('console.log("hi");');
    expect(closeCase.getState().doc.child(1).type.name).toBe("paragraph");
  });

  it("converts live-typed multi-paragraph pipe tables, Setext headings, horizontal rules, and $$ math blocks on Shift+Enter", () => {
    // Pipe table across two paragraphs
    const tableCase = createHarness({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "| Left | Right |" }] },
        { type: "paragraph", content: [{ type: "text", text: "| :--- | ---: |" }] },
      ],
    });
    expect(performMarkdownNewline(tableCase.editor)).toBe(true);
    const tbl = tableCase.getState().doc.child(0);
    expect(tbl.type.name).toBe("table");
    expect(tbl.child(0).child(0).attrs.align).toBe("left");
    expect(tbl.child(0).child(1).attrs.align).toBe("right");
    expect(tableCase.getState().selection.$from.parent.type.name).toBe("paragraph");

    // Setext H1 heading across two paragraphs
    const setextCase = createHarness({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "My Title" }] },
        { type: "paragraph", content: [{ type: "text", text: "====" }] },
      ],
    });
    expect(performMarkdownNewline(setextCase.editor)).toBe(true);
    expect(setextCase.getState().doc.child(0).type.name).toBe("heading");
    expect(setextCase.getState().doc.child(0).attrs.level).toBe(1);
    expect(setextCase.getState().doc.child(1).type.name).toBe("paragraph");

    // Multi-paragraph `$$` display math block
    const mathCase = createHarness({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "$$" }] },
        { type: "paragraph", content: [{ type: "text", text: "E = mc^2" }] },
        { type: "paragraph", content: [{ type: "text", text: "$$" }] },
      ],
    });
    expect(performMarkdownNewline(mathCase.editor)).toBe(true);
    expect(mathCase.getState().doc.child(0).type.name).toBe("blockMath");
    expect(mathCase.getState().doc.child(0).attrs.latex).toBe("E = mc^2");
    expect(mathCase.getState().doc.child(1).type.name).toBe("paragraph");

    // Standalone horizontal rule (`***`)
    const hrCase = createHarness({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "***" }] }],
    });
    expect(performMarkdownNewline(hrCase.editor)).toBe(true);
    expect(hrCase.getState().doc.child(0).type.name).toBe("horizontalRule");
    expect(hrCase.getState().doc.child(1).type.name).toBe("paragraph");
  });

  it("round-trips callouts, footnotes, <details>, table <br/>, and standalone <svg> cleanly through TipTap composer", () => {
    const mgr = new MarkdownManager({
      extensions: createPrismTipTapExtensions({ includePlaceholder: false }),
    });
    const input = [
      "> [!IMPORTANT] Core Insight",
      "> Quality-guided attention fuses modalities using $\\beta_j = (1 - \\lambda)\\beta_{\\text{Attn}}$[^1].",
      "",
      "> [!TIP]+ Expandable Reading Tip",
      "> Click the **Copy table** button below.",
      "",
      "<details>",
      "<summary>Show contrastive loss formula</summary>",
      "",
      "$$",
      "\\mathcal{L}_{\\text{cont}} = -\\frac{1}{|P(i)|}",
      "$$",
      "",
      "</details>",
      "",
      "| Stage | Key Operations |",
      "| :--- | :--- |",
      "| Stage 1 | Unlabeled pretraining<br/>Feature augmentation |",
      "",
      '<svg viewBox="0 0 120 40" width="120" height="40" xmlns="http://www.w3.org/2000/svg">',
      '  <rect x="4" y="4" width="112" height="32" rx="6" fill="#2563eb" />',
      "</svg>",
      "",
      "[^1]: Evaluated across depth camera, mmWave radar, and IMU benchmarks.",
    ].join("\n");

    const parsed = mgr.parse(preprocessMarkdownForTipTap(input));
    const serialized = normalizeComposerMarkdown(mgr.serialize(parsed));
    const rendered = renderMarkdownDocument(serialized);

    expect(rendered.html).not.toContain("katex-error");
    expect(rendered.html).toContain('class="prism-md-callout is-important"');
    expect(rendered.html).toContain('class="prism-md-callout is-tip is-foldable"');
    expect(rendered.html).toContain('class="prism-md-details"');
    expect(rendered.html).toContain("Show contrastive loss formula");
    expect(rendered.html).toMatch(/Unlabeled pretraining<br\s*\/?>\s*Feature augmentation/);
    expect(rendered.html).toContain('class="prism-fn-ref"');
    expect(rendered.html).toContain('class="prism-footnotes"');
    expect(rendered.codeBlocks.some((b) => Boolean(b.sanitizedSvg))).toBe(true);
  });

  it("detects non-empty TipTap documents in O(1) for text and atomic nodes without Markdown serialization", () => {
    const emptyDoc = schema.nodeFromJSON({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
    expect(hasTipTapDocContent(emptyDoc)).toBe(false);

    const whitespaceDoc = schema.nodeFromJSON({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "   \t  " }] }],
    });
    expect(hasTipTapDocContent(whitespaceDoc)).toBe(false);

    const textDoc = schema.nodeFromJSON({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hello Prism" }] }],
    });
    expect(hasTipTapDocContent(textDoc)).toBe(true);

    const inlineMathDoc = schema.nodeFromJSON({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "inlineMath", attrs: { latex: "E = mc^2" } }] },
      ],
    });
    expect(hasTipTapDocContent(inlineMathDoc)).toBe(true);

    const blockMathDoc = schema.nodeFromJSON({
      type: "doc",
      content: [{ type: "blockMath", attrs: { latex: "\\alpha + \\beta" } }],
    });
    expect(hasTipTapDocContent(blockMathDoc)).toBe(true);

    const hrDoc = schema.nodeFromJSON({
      type: "doc",
      content: [{ type: "horizontalRule" }],
    });
    expect(hasTipTapDocContent(hrDoc)).toBe(true);

    const imageDoc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "image", attrs: { src: "https://example.com/fig.png", alt: "fig" } }],
        },
      ],
    });
    expect(hasTipTapDocContent(imageDoc)).toBe(true);

    const emptyTableDoc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [{ type: "tableHeader", content: [{ type: "paragraph" }] }],
            },
          ],
        },
      ],
    });
    expect(hasTipTapDocContent(emptyTableDoc)).toBe(true);
  });
});
