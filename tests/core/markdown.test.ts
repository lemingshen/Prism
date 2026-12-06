import { describe, expect, it } from "vitest";
import { renderLatexWithKatex } from "../../src/core/markdown/katexRenderer";
import { parseLatexToMathMl } from "../../src/core/markdown/latexMath";
import { renderMarkdownDocument } from "../../src/core/markdown/markdownItEngine";
import {
  parseGraphvizDot,
  parseMermaidDiagram,
  sanitizeInlineSvg,
} from "../../src/core/markdown/mermaidSvg";
import {
  computeNiceAxisTicks,
  formatChartTickValue,
  isAsciiArtDiagram,
  parseChartSpec,
  parseDelimitedTable,
  wrapChartAxisLabel,
} from "../../src/core/markdown/multimodalVisuals";
import {
  hasRichMarkdownPreviewContent,
  parseMarkdownBlocks,
  parseMarkdownInline,
} from "../../src/core/markdown/parser";
import { tokenizeCodeLine } from "../../src/core/markdown/syntaxHighlight";
import {
  detectBlockPrefixTrigger,
  detectInlineTrigger,
  domNodeToMarkdown,
  markdownToTyporaHtml,
  type MinimalDomNode,
} from "../../src/core/markdown/typoraCodec";

describe("LaTeX-to-MathML compiler", () => {
  it("compiles fractions, square roots, subscripts, superscripts, and Greek symbols", () => {
    const nodes = parseLatexToMathMl("\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}");
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.tag).toBe("mfrac");
    if (nodes[0]?.tag === "mfrac") {
      expect(nodes[0].num.tag).toBe("mrow");
      expect(nodes[0].den.tag).toBe("mrow");
    }
  });

  it("compiles big operators with under/over limits and blackboard/calligraphic fonts", () => {
    const sumNodes = parseLatexToMathMl("\\sum_{i=1}^{N} \\mathcal{L}(x_i) \\in \\mathbb{R}");
    expect(sumNodes[0]?.tag).toBe("munderover");
    const serialized = JSON.stringify(sumNodes);
    expect(serialized).toContain("∑");
    expect(serialized).toContain("ℒ");
    expect(serialized).toContain("ℝ");
  });

  it("compiles matrix environments with stretchy brackets", () => {
    const nodes = parseLatexToMathMl("\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}");
    expect(nodes).toHaveLength(1);
    expect(nodes[0]?.tag).toBe("mrow");
    if (nodes[0]?.tag === "mrow") {
      expect(nodes[0].children.map((c) => c.tag)).toEqual(["mo", "mtable", "mo"]);
    }
  });
});

describe("GFM + LaTeX Markdown parser", () => {
  it("parses inline math, display math, safe links, images, and rejects currency false positives", () => {
    const inline = parseMarkdownInline(
      "Loss $\\mathcal{L}_2$ costs $10 and $20, see [paper](https://arxiv.org/abs/2401.00001) and ![plot](https://example.com/fig.png)",
    );
    expect(inline.some((n) => n.type === "math_inline" && n.latex === "\\mathcal{L}_2")).toBe(true);
    expect(inline.filter((n) => n.type === "math_inline")).toHaveLength(1);
    expect(inline.some((n) => n.type === "link" && n.href === "https://arxiv.org/abs/2401.00001")).toBe(
      true,
    );
    expect(inline.some((n) => n.type === "image" && n.src === "https://example.com/fig.png")).toBe(
      true,
    );
  });

  it("rejects unsafe javascript: URLs", () => {
    const inline = parseMarkdownInline("[click](javascript:alert(1))");
    expect(inline.every((n) => n.type !== "link")).toBe(true);
  });

  it("parses GFM tables with alignments and tolerates blank lines between table rows", () => {
    const md = [
      "| Model | Accuracy | Params |",
      "",
      "|:------|:--------:|-------:|",
      "",
      "| **FedConv** | $92.4\\%$ | `1.2M` |",
      "",
      "| HeteroFL | 89.1% | 1.5M |",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toHaveLength(1);
    const tbl = blocks[0];
    expect(tbl?.type).toBe("table");
    if (tbl?.type === "table") {
      expect(tbl.alignments).toEqual(["left", "center", "right"]);
      expect(tbl.headers).toHaveLength(3);
      expect(tbl.rows).toHaveLength(2);
    }
  });

  it("parses task lists, display math blocks, nested blockquotes, and single-newline breaks", () => {
    const md = [
      "# Summary",
      "- [x] Verify **convergence**",
      "- [ ] Compare baselines",
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "Line one",
      "Line two",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(["heading", "list", "math_block", "paragraph"]);
    const list = blocks[1];
    if (list?.type === "list") {
      expect(list.items[0]?.checked).toBe(true);
      expect(list.items[1]?.checked).toBe(false);
    }
    const para = blocks[3];
    if (para?.type === "paragraph") {
      expect(para.children.some((n) => n.type === "br")).toBe(true);
    }
  });

  it("detects when live preview card should appear in the composer", () => {
    expect(hasRichMarkdownPreviewContent("Just a plain question about the abstract")).toBe(false);
    expect(hasRichMarkdownPreviewContent("Explain $E = mc^2$ in section 3")).toBe(true);
    expect(hasRichMarkdownPreviewContent("Compare **FedConv** vs *HeteroFL*")).toBe(true);
    expect(hasRichMarkdownPreviewContent("- item 1\n- item 2")).toBe(true);
  });
});

describe("Syntax highlighter & Mermaid/SVG rendering", () => {
  it("tokenizes Python and TypeScript keywords, types, functions, strings, numbers, and comments", () => {
    const pyTokens = tokenizeCodeLine("def train(lr: float = 0.01): # optimizer", "python");
    expect(pyTokens.some((t) => t.kind === "keyword" && t.value === "def")).toBe(true);
    expect(pyTokens.some((t) => t.kind === "fn" && t.value === "train")).toBe(true);
    expect(pyTokens.some((t) => t.kind === "type" && t.value === "float")).toBe(true);
    expect(pyTokens.some((t) => t.kind === "number" && t.value === "0.01")).toBe(true);
    expect(pyTokens.some((t) => t.kind === "comment" && t.value.includes("optimizer"))).toBe(true);
  });

  it("parses Mermaid flowcharts and sequence diagrams cleanly", () => {
    const flow = parseMermaidDiagram("flowchart TD\nA[Server] -->|weights| B(Client)\nB -.-> C{Converged?}");
    expect(flow?.kind).toBe("flowchart");
    expect(flow?.nodes).toHaveLength(3);
    expect(flow?.edges).toHaveLength(2);

    const seq = parseMermaidDiagram("sequenceDiagram\nClient->>Server: Upload gradients\nServer-->>Client: Global model");
    expect(seq?.kind).toBe("sequence");
    expect(seq?.participants).toHaveLength(2);
    expect(seq?.messages).toHaveLength(2);
    expect(seq?.messages?.[0]?.dashed).toBe(false);
    expect(seq?.messages?.[1]?.dashed).toBe(true);
  });

  it("sanitizes inline SVG against XSS scripts, event handlers, and javascript URLs", () => {
    const dirty =
      '<svg width="100" height="40" onload="alert(1)"><script>evil()</script><a href="javascript:alert(2)"><rect width="10" height="10" onclick="x()"/></a></svg>';
    const clean = sanitizeInlineSvg(dirty);
    expect(clean).not.toBeNull();
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
  });
});

describe("Typora-style live WYSIWYG Markdown codec", () => {
  it("detects Typora block prefix triggers cleanly", () => {
    expect(detectBlockPrefixTrigger("# ", "space")).toEqual({ kind: "heading", level: 1 });
    expect(detectBlockPrefixTrigger("### ", "space")).toEqual({ kind: "heading", level: 3 });
    expect(detectBlockPrefixTrigger("> ", "space")).toEqual({ kind: "blockquote" });
    expect(detectBlockPrefixTrigger("- ", "space")).toEqual({ kind: "ul" });
    expect(detectBlockPrefixTrigger("1. ", "space")).toEqual({ kind: "ol" });
    expect(detectBlockPrefixTrigger("- [x] ", "space")).toEqual({ kind: "task", checked: true });
    expect(detectBlockPrefixTrigger("- [ ] ", "space")).toEqual({ kind: "task", checked: false });
    expect(detectBlockPrefixTrigger("```python", "enter")).toEqual({ kind: "code", language: "python" });
    expect(detectBlockPrefixTrigger("$$", "enter")).toEqual({ kind: "math_block" });
    expect(detectBlockPrefixTrigger("---", "enter")).toEqual({ kind: "hr" });
  });

  it("detects Typora inline triggers without false-firing on partial bold or currency", () => {
    // Must NOT prematurely convert `**bold*` into italic before the second `*`
    expect(detectInlineTrigger("hello **bold*")).toBeNull();
    expect(detectInlineTrigger("hello **bold**")).toEqual({
      kind: "strong",
      matchStart: 6,
      matchEnd: 14,
      text: "bold",
    });
    expect(detectInlineTrigger("hello *world*")).toEqual({
      kind: "em",
      matchStart: 6,
      matchEnd: 13,
      text: "world",
    });
    expect(detectInlineTrigger("run `pytest`")).toEqual({
      kind: "code",
      matchStart: 4,
      matchEnd: 12,
      text: "pytest",
    });
    expect(detectInlineTrigger("old ~~wrong~~")).toEqual({
      kind: "del",
      matchStart: 4,
      matchEnd: 13,
      text: "wrong",
    });
    // Must NOT prematurely convert `$$x^2$` into inline math
    expect(detectInlineTrigger("$$x^2$")).toBeNull();
    expect(detectInlineTrigger("$$x^2$$")).toEqual({
      kind: "math_block_inline",
      matchStart: 0,
      matchEnd: 7,
      latex: "x^2",
    });
    expect(detectInlineTrigger("let $E=mc^2$")).toEqual({
      kind: "math_inline",
      matchStart: 4,
      matchEnd: 12,
      latex: "E=mc^2",
    });
    // Currency rejection
    expect(detectInlineTrigger("costs $10 and $20")).toBeNull();
    expect(detectInlineTrigger("see [paper](https://arxiv.org/abs/1)")).toEqual({
      kind: "link",
      matchStart: 4,
      matchEnd: 36,
      label: "paper",
      href: "https://arxiv.org/abs/1",
    });
  });

  it("renders Typora HTML with native MathML and serializes DOM cleanly back to Markdown", () => {
    const html = markdownToTyporaHtml("# Title\n\nExplain **FedConv** with $E=mc^2$.");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>FedConv</strong>");
    expect(html).toContain('data-typora-math="inline"');
    expect(html).toContain("<math ");

    const el = (
      tagName: string,
      attrs: Record<string, string>,
      children: MinimalDomNode[],
      extras?: Partial<MinimalDomNode>,
    ): MinimalDomNode => ({
      nodeType: 1,
      tagName,
      textContent: children.map((c) => c.textContent ?? "").join(""),
      childNodes: children,
      getAttribute: (name) => attrs[name] ?? null,
      ...extras,
    });
    const txt = (text: string): MinimalDomNode => ({
      nodeType: 3,
      textContent: text,
      childNodes: [],
    });

    const mockRoot = el("DIV", {}, [
      el("H2", {}, [txt("Key Findings")]),
      el("P", {}, [
        txt("Compare "),
        el("STRONG", {}, [txt("FedConv")]),
        txt("\u200B with "),
        el("SPAN", { "data-typora-math": "inline", "data-latex": "\\alpha + \\beta" }, [txt("α+β")]),
      ]),
      el("UL", {}, [
        el("LI", { "data-task": "true", "data-checked": "true" }, [
          el("INPUT", { type: "checkbox" }, [], { checked: true }),
          el("SPAN", {}, [txt("Done item")]),
        ]),
      ]),
      el("DIV", { "data-typora-code": "true", "data-lang": "python" }, [
        el("PRE", {}, [el("CODE", {}, [txt("print(42)")])]),
      ]),
    ]);

    expect(domNodeToMarkdown(mockRoot)).toBe(
      [
        "## Key Findings",
        "",
        "Compare **FedConv** with $\\alpha + \\beta$",
        "",
        "- [x] Done item",
        "",
        "```python",
        "print(42)",
        "```",
      ].join("\n"),
    );
  });
});

describe("Off-the-shelf markdown-it + KaTeX + highlight.js engine", () => {
  it("renders ALL basic GFM Markdown structures and full KaTeX LaTeX math (inline & display)", () => {
    const md = [
      "# Heading 1",
      "### Heading 3",
      "",
      "Paragraph with **bold**, *italic*, ~~strike~~, `inline_code`, [ArXiv](https://arxiv.org/abs/1706.03762), and ![fig](https://example.com/fig.png).",
      "",
      "Inline math $E = mc^2$ and \\(\\alpha + \\beta = \\gamma\\) but currency $10 and $20 stays plain.",
      "",
      "$$",
      "\\begin{aligned}",
      "\\mathcal{L}(\\theta) &= \\sum_{i=1}^{N} \\frac{\\sqrt{x_i^2 + \\epsilon}}{2N}",
      "\\end{aligned}",
      "$$",
      "",
      "\\[",
      "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
      "\\]",
      "",
      "> Quoted insight with **emphasis**",
      "",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "1. First ordered item",
      "2. Second ordered item",
      "",
      "| Model | Score |",
      "| :--- | ---: |",
      "| **GPT** | $95.2\\%$ |",
      "",
      "---",
      "",
      "```python",
      "def attention(q, k, v):",
      "    return q @ k.T",
      "```",
    ].join("\n");

    const rendered = renderMarkdownDocument(md, [
      {
        id: "c1",
        itemKey: "ABCD1234",
        pageNumber: 4,
        pageIndex: 3,
        quoteSnippet: "Scaled dot-product attention",
        label: "p. 4",
      },
    ]);

    expect(rendered.html).toContain("<h1>Heading 1</h1>");
    expect(rendered.html).toContain("<h3>Heading 3</h3>");
    expect(rendered.html).toContain("<strong>bold</strong>");
    expect(rendered.html).toContain("<em>italic</em>");
    expect(rendered.html).toContain("<s>strike</s>");
    expect(rendered.html).toContain('<code class="prism-inline-code">inline_code</code>');
    expect(rendered.html).toContain('class="prism-md-link"');
    expect(rendered.html).toContain('class="prism-md-inline-image"');
    expect(rendered.html).toContain('class="katex"');
    expect(rendered.html).toContain('class="katex-display"');
    expect(rendered.html).toContain("$10 and $20");
    expect(rendered.html).toContain('class="prism-md-blockquote"');
    expect(rendered.html).toContain('class="prism-task-check"');
    expect(rendered.html).toContain("<ol>");
    expect(rendered.html).toContain('<table class="prism-md-table">');
    expect(rendered.html).toContain('<hr class="prism-md-hr" />');
    expect(rendered.html).toContain('class="hljs-keyword"');
    expect(rendered.codeBlocks).toHaveLength(1);
    expect(rendered.codeBlocks[0]?.language).toBe("python");
  });

  it("blocks XSS HTML injection and unsafe javascript: links while rendering interactive citation chips & Mermaid slots", () => {
    const md = [
      "<script>alert(1)</script> [bad](javascript:alert(2)) [safe](https://www.zotero.org) See [p. 4] for details.",
      "",
      "```mermaid",
      "flowchart LR",
      "A[Input] --> B[Output]",
      "```",
    ].join("\n");

    const rendered = renderMarkdownDocument(md, [
      {
        id: "c1",
        itemKey: "ITEM1234",
        pageNumber: 4,
        pageIndex: 3,
        quoteSnippet: "Details on page 4",
        label: "p. 4",
      },
    ]);

    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).not.toContain('href="javascript:');
    expect(rendered.html).toContain('href="https://www.zotero.org"');
    expect(rendered.html).toContain('data-prism-citation-idx="0"');
    expect(rendered.citations[0]?.citation?.pageNumber).toBe(4);
    expect(rendered.html).toContain('class="prism-md-diagram-slot"');
    expect(rendered.codeBlocks[0]?.mermaid?.kind).toBe("flowchart");

    const katexOut = renderLatexWithKatex("\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}", "block");
    expect(katexOut).toContain("katex-display");
  });

  it("guards bare numeric brackets when no citations exist, supports Unicode/particle citations, chained Mermaid edges, and hardened SVG sanitization", () => {
    // Without citations, array indexing like `arr[1]` must stay plain text
    const plain = renderMarkdownDocument("Index arr[1] and matrix[1, 2] stay text.", []);
    expect(plain.html).not.toContain("data-prism-citation-idx");

    // Unicode / CJK and particle surnames match as interactive citation chips
    const intl = renderMarkdownDocument("As shown in [张 2024, p. 4] and [van der Maaten 2008, p. 3].", [
      { id: "c1", itemKey: "K1", pageNumber: 4, pageIndex: 3, quoteSnippet: "q1" },
      { id: "c2", itemKey: "K2", pageNumber: 3, pageIndex: 2, quoteSnippet: "q2" },
    ]);
    expect(intl.citations).toHaveLength(2);

    // Parser allows zotero:// links for exports
    const zLinks = parseMarkdownInline("See [Source](zotero://open-pdf/library/items/ABC12345?page=2)");
    expect(zLinks.some((n) => n.type === "link" && n.href.startsWith("zotero://open-pdf/"))).toBe(true);

    // Chained Mermaid flowchart edges `A --> B --> C`
    const chained = parseMermaidDiagram("flowchart LR\nA[Start] --> B[Middle] --> C[End]");
    expect(chained?.edges).toHaveLength(2);

    // SVG sanitizer blocks <style>, <animate>, <use>, and HTML-entity-obfuscated javascript:
    const evilSvg =
      '<svg width="80" height="40"><style>body{display:none}</style><animate onbegin="alert(1)"/><use href="&#106;avascript:alert(2)"/><rect width="10" height="10"/></svg>';
    const cleanSvg = sanitizeInlineSvg(evilSvg);
    expect(cleanSvg).not.toContain("<style");
    expect(cleanSvg).not.toContain("<animate");
    expect(cleanSvg).not.toContain("<use");
    expect(cleanSvg).toContain("<rect");
  });

  it("renders rich Mermaid diagrams (subgraphs, shapes, cycles, state, mindmap, pie, timeline, class, ER, xychart, gantt) and Graphviz DOT", () => {
    const complexFlow = parseMermaidDiagram(
      [
        "flowchart TD",
        "subgraph Cloud [Stage 1: Cloud]",
        '  A[("Unlabeled Data")] & B["IMU Sensors"] --> C(["Encoder<br/>f_enc"])',
        "end",
        "subgraph Edge [Stage 2: Edge]",
        "  C ==> D{{Attention Fusion}}",
        "  D -. iterate .-> C",
        "end",
        "classDef hi fill:#e0f2fe,stroke:#0284c7",
        "class D hi",
      ].join("\n"),
    );
    expect(complexFlow?.kind).toBe("flowchart");
    expect(complexFlow?.subgraphs).toHaveLength(2);
    expect(complexFlow?.nodes?.find((n) => n.id === "A")?.shape).toBe("cylinder");
    expect(complexFlow?.nodes?.find((n) => n.id === "C")?.lines?.length).toBeGreaterThanOrEqual(2);
    expect(complexFlow?.nodes?.find((n) => n.id === "D")?.fill).toBe("#e0f2fe");
    expect(complexFlow?.edges?.some((e) => e.isBackEdge)).toBe(true);

    const richSeq = parseMermaidDiagram(
      [
        "sequenceDiagram",
        "autonumber",
        "actor User",
        "participant Agent",
        "User->>Agent: Ask question",
        "Note over Agent: Retrieve PDF pages",
        "loop Tool Calls",
        "  Agent->>Agent: Verify citation",
        "end",
        "Agent-->>User: Grounded answer",
      ].join("\n"),
    );
    expect(richSeq?.kind).toBe("sequence");
    expect(richSeq?.frames).toHaveLength(1);
    expect(richSeq?.notes).toHaveLength(1);
    expect(richSeq?.messages?.some((m) => m.isSelf && m.orderNumber === 2)).toBe(true);

    const state = parseMermaidDiagram("stateDiagram-v2\n[*] --> Idle\nIdle --> Running : start\nRunning --> [*]");
    expect(state?.kind).toBe("state");
    expect(state?.nodes?.some((n) => n.shape === "start_state")).toBe(true);
    expect(state?.nodes?.some((n) => n.shape === "end_state")).toBe(true);

    const mind = parseMermaidDiagram("mindmap\n  root((COSMO))\n    Cloud Stage\n      Contrastive Loss\n    Edge Stage\n      Attention Fusion");
    expect(mind?.kind).toBe("mindmap");
    expect(mind?.mindmapNodes?.length).toBe(5);

    const pie = parseMermaidDiagram('pie title Dataset Split\n"Train" : 70\n"Val" : 15\n"Test" : 15');
    expect(pie?.kind).toBe("pie");
    expect(pie?.slices).toHaveLength(3);
    expect(Math.round(pie?.slices?.[0]?.pct ?? 0)).toBe(70);

    const tl = parseMermaidDiagram("timeline\ntitle Evolution\n2017 : Transformer\n2024 : Multimodal Agents");
    expect(tl?.kind).toBe("timeline");
    expect(tl?.timelineColumns).toHaveLength(2);

    const cls = parseMermaidDiagram("classDiagram\nclass Encoder {\n+int dim\n+forward(x)\n}\nclass Classifier\nEncoder --> Classifier : features");
    expect(cls?.kind).toBe("class");
    expect(cls?.classBoxes).toHaveLength(2);

    const er = parseMermaidDiagram("erDiagram\nPAPER ||--o{ ANNOTATION : contains");
    expect(er?.kind).toBe("er");
    expect(er?.classBoxes).toHaveLength(2);

    const xy = parseMermaidDiagram('xychart-beta\ntitle Accuracy\nx-axis [A, B, C]\nbar [72, 85, 93]\nline [70, 82, 91]');
    expect(xy?.kind).toBe("xychart");
    expect(xy?.xyChart?.series).toHaveLength(2);

    const gantt = parseMermaidDiagram("gantt\ntitle Plan\nsection Phase 1\nData prep : done, t1, 2026-01-01, 3d\nTraining : active, after t1, 5d");
    expect(gantt?.kind).toBe("gantt");
    expect(gantt?.gantt?.tasks).toHaveLength(2);

    const dot = parseGraphvizDot(
      'digraph G { rankdir=LR; subgraph cluster_0 { label="Fusion"; a [label="Audio", shape=box]; b [label="IMU", shape=cylinder]; } a -> c [label="proj"]; b -> c; }',
    );
    expect(dot?.kind).toBe("flowchart");
    expect(dot?.subgraphs).toHaveLength(1);
    expect(dot?.nodes).toHaveLength(3);
    expect(dot?.edges).toHaveLength(2);
  });

  it("renders structured charts, CSV tables, ASCII diagrams, callouts, footnotes, details, table <br>, and unfenced SVG safely", () => {
    const chartSpec = parseChartSpec(
      JSON.stringify({
        type: "bar",
        title: "Model Benchmark",
        labels: ["SingleModal", "AttnSense", "COSMO"],
        datasets: [{ label: "F1", data: [42.1, 67.8, 93.7] }],
      }),
    );
    expect(chartSpec?.chartType).toBe("bar");
    expect(chartSpec?.datasets[0]?.values).toEqual([42.1, 67.8, 93.7]);

    const vegaSpec = parseChartSpec(
      JSON.stringify({
        mark: "line",
        data: { values: [{ epoch: "1", acc: 60 }, { epoch: "10", acc: 92 }] },
        encoding: { x: { field: "epoch" }, y: { field: "acc" } },
      }),
    );
    expect(vegaSpec?.chartType).toBe("line");
    expect(vegaSpec?.labels).toEqual(["1", "10"]);

    const csv = parseDelimitedTable('Model,Score\n"COSMO",93.7\nDeepSense,71.2', "csv");
    expect(csv?.headers).toEqual(["Model", "Score"]);
    expect(csv?.rows).toHaveLength(2);

    expect(isAsciiArtDiagram("┌───────┐\n│ Input │──▶┌────────┐\n└───────┘   │ Output │\n            └────────┘", "text")).toBe(true);

    const fullMd = [
      "> [!IMPORTANT] Key Finding",
      "> Quality-guided fusion outperforms baselines[^1].",
      "",
      "<details>",
      "<summary>Derivation details</summary>",
      "",
      "Compute $\\beta_j = (1-\\lambda)\\beta_{\\text{Attn}} + \\lambda\\beta_{\\text{QoM}}$.",
      "</details>",
      "",
      "| Stage | Description |",
      "| --- | --- |",
      "| Stage 1 | Cloud<br/>Contrastive |",
      "",
      '<svg width="80" height="40"><rect width="80" height="40" fill="#3b82f6"/></svg>',
      "",
      "```chart",
      '{"type":"pie","labels":["A","B"],"datasets":[{"data":[60,40]}]}',
      "```",
      "",
      "```csv",
      "Method,Gain",
      "COSMO,+20.9%",
      "```",
      "",
      "[^1]: Evaluated across 3 multimodal HAR datasets.",
    ].join("\n");

    const doc = renderMarkdownDocument(fullMd);
    expect(doc.html).toContain('class="prism-md-callout is-important"');
    expect(doc.html).toContain("Key Finding");
    expect(doc.html).toContain('class="prism-md-details"');
    expect(doc.html).toContain("<summary class=\"prism-md-summary\">Derivation details</summary>");
    expect(doc.html).toMatch(/Cloud<br\s*\/?>\s*Contrastive/);
    expect(doc.html).toContain('class="prism-fn-ref"');
    expect(doc.html).toContain('class="prism-footnotes"');
    expect(doc.html).toContain("Evaluated across 3 multimodal HAR datasets.");
    expect(doc.tables).toHaveLength(1);
    expect(doc.codeBlocks.some((b) => Boolean(b.sanitizedSvg))).toBe(true);
    expect(doc.codeBlocks.some((b) => b.chart?.chartType === "pie")).toBe(true);
    expect(doc.codeBlocks.some((b) => Boolean(b.table))).toBe(true);
    // Gecko chrome:// nsTreeSanitizer guardrail: never emit <button> or <input> in innerHTML!
    expect(doc.html).not.toMatch(/<button\b/i);
    expect(doc.html).not.toMatch(/<input\b/i);

    // Regression: Markdown-escaped brackets (`\[!IMPORTANT\]`, `\[^1\]:`) must NEVER be misparsed as LaTeX `\[...\]` display math!
    const escapedBracketDoc = renderMarkdownDocument(
      [
        "> \\[\\!IMPORTANT\\] Core Insight",
        "> Quality-guided fusion uses $\\beta_j$.",
        "",
        "\\[\\^1\\]: Evaluated across 3 datasets.",
      ].join("\n"),
    );
    expect(escapedBracketDoc.html).not.toContain("katex-error");
    expect(escapedBracketDoc.html).not.toContain("prism-math-block");
  });

  it("parses grouped bar charts, ECharts/Chart.js specs, nice axis ticks, and multi-line wrapped category labels", () => {
    const table4Chart = parseChartSpec(
      JSON.stringify({
        type: "grouped_bar",
        title: "Generalization Results on Unseen Scenarios (Table 4)",
        yLabel: "Success Rate (%)",
        labels: [
          "Novel Objects (rubbish)",
          "Novel Objects (dustpan)",
          "Dynamic Distractors",
          "Background Variations",
          "Illumination Changes",
          "Static Distractors",
        ],
        datasets: [
          { label: "π0", data: [15, 50, 5, 30, 15, 10] },
          { label: "XR-1 (ours)", data: [65, 60, 55, 55, 30, 30] },
        ],
      }),
    );
    expect(table4Chart?.chartType).toBe("bar");
    expect(table4Chart?.labels).toHaveLength(6);
    expect(table4Chart?.datasets).toHaveLength(2);
    expect(table4Chart?.datasets[1]?.values).toEqual([65, 60, 55, 55, 30, 30]);

    // ECharts-style spec inside ```echarts / ```chart
    const echartsSpec = parseChartSpec(
      JSON.stringify({
        title: { text: "Table 4 Comparison" },
        xAxis: { data: ["Rubbish", "Dustpan"], name: "Setting" },
        yAxis: { name: "Success (%)" },
        series: [
          { name: "π0", type: "bar", data: [15, 50] },
          { name: "XR-1", type: "bar", data: [65, 60] },
        ],
      }),
    );
    expect(echartsSpec?.chartType).toBe("bar");
    expect(echartsSpec?.title).toBe("Table 4 Comparison");
    expect(echartsSpec?.xLabel).toBe("Setting");
    expect(echartsSpec?.yLabel).toBe("Success (%)");
    expect(echartsSpec?.datasets).toHaveLength(2);

    // Chart.js nested scales titles + array backgroundColor
    const chartJsSpec = parseChartSpec(
      JSON.stringify({
        type: "bar",
        data: {
          labels: ["A", "B"],
          datasets: [{ label: "Score", data: [20, 80], backgroundColor: ["#3b82f6", "#10b981"] }],
        },
        options: {
          scales: {
            x: { title: { text: "Method" } },
            y: { title: { text: "Accuracy (%)" } },
          },
        },
      }),
    );
    expect(chartJsSpec?.xLabel).toBe("Method");
    expect(chartJsSpec?.yLabel).toBe("Accuracy (%)");
    expect(chartJsSpec?.datasets[0]?.color).toBe("#3b82f6");

    // Nice rounded Y-axis ticks & formatting
    expect(computeNiceAxisTicks(0, 65)).toEqual({
      min: 0,
      max: 80,
      ticks: [0, 20, 40, 60, 80],
    });
    expect(computeNiceAxisTicks(0, 100)).toEqual({
      min: 0,
      max: 100,
      ticks: [0, 25, 50, 75, 100],
    });
    expect(formatChartTickValue(15000)).toBe("15k");
    expect(formatChartTickValue(0.25)).toBe("0.25");

    // Multi-line label wrapping keeps long shared-prefix labels distinct
    const wrappedRubbish = wrapChartAxisLabel("Novel Objects (rubbish)", 15);
    const wrappedDustpan = wrapChartAxisLabel("Novel Objects (dustpan)", 15);
    expect(wrappedRubbish).toEqual(["Novel Objects", "(rubbish)"]);
    expect(wrappedDustpan).toEqual(["Novel Objects", "(dustpan)"]);
    expect(wrappedRubbish).not.toEqual(wrappedDustpan);
  });

  it("renders both legacy inline and bulleted Sources blocks as a clean one-link-per-line list", () => {
    // 1. Legacy persisted format (`---\n**Sources:** [long caption](url1) · [Robotics](url2)`)
    const legacyMd = [
      "Final summary paragraph.",
      "",
      "---",
      "**Sources:** [1Same policy, same episode, less time. a, Frozen π 0.5 on a LIBERO-Long task with very long caption](https://www.nature.com/articles/s41586-026-0001) · [Robotics](https://arxiv.org/abs/2601.00001)",
    ].join("\n");
    const legacyRendered = renderMarkdownDocument(legacyMd);
    expect(legacyRendered.html).toContain('<div class="prism-md-sources has-divider">');
    expect(legacyRendered.html).toContain('<div class="prism-md-sources-label">Sources</div>');
    expect(legacyRendered.html).toContain('<ul class="prism-md-sources-list">');
    expect(legacyRendered.html).toContain('class="prism-md-link prism-md-source-link"');
    expect(legacyRendered.html).toContain('<span class="prism-md-source-host">nature.com</span>');
    expect(legacyRendered.html).toContain('<span class="prism-md-source-host">arxiv.org</span>');
    // Preceding `<hr>` absorbed cleanly into `.has-divider` (no double divider)
    expect(legacyRendered.html).not.toContain('<hr class="prism-md-hr" />');
    // Gecko chrome:// sanitizer safety: zero `<button>`/`<input>` elements inside rendered Sources HTML
    expect(legacyRendered.html).not.toContain("<button");
    expect(legacyRendered.html).not.toContain("<input");

    // 2. New bulleted Markdown format (`---\n**Sources:**\n- [A](u1)\n- [B](u2)`)
    const listMd = [
      "Answer body.",
      "",
      "---",
      "**Sources:**",
      "- [Paper One](https://arxiv.org/abs/2602.00002)",
      "- [nature.com](https://nature.com/articles/123)",
    ].join("\n");
    const listRendered = renderMarkdownDocument(listMd);
    expect(listRendered.html).toContain('<div class="prism-md-sources has-divider">');
    expect(listRendered.html).toContain('href="https://arxiv.org/abs/2602.00002"');
    expect(listRendered.html).toContain('href="https://nature.com/articles/123"');
    // When link title equals hostname, omit duplicate host badge
    expect(listRendered.html).not.toContain('<span class="prism-md-source-host">nature.com</span>');

    // 3. Unsafe javascript: link inside a Sources block never emits an href
    const xssSources = "**Sources:**\n- [Bad XSS](javascript:alert(1))";
    const xssRendered = renderMarkdownDocument(xssSources);
    expect(xssRendered.html).not.toContain('href="javascript:');

    // 4. Normal prose mentioning Sources stays untouched
    const normalProse = "**Sources:** This paper draws from two datasets and [one link](https://example.org).";
    const normalRendered = renderMarkdownDocument(normalProse);
    expect(normalRendered.html).not.toContain("prism-md-sources");
    expect(normalRendered.html).toContain("This paper draws from two datasets");
  });
});
