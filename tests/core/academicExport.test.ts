import { describe, expect, it } from "vitest";
import {
  extractExtraCitationKey,
  formatBibTeXCollection,
  formatBibTeXEntry,
  formatMarkdownToPlainText,
  formatMarkdownWithAcademicCitations,
  resolveCitekey,
  resolveCitekeyFromAnchor,
  resolveCitekeysForItems,
  type AcademicItemMetadata,
} from "../../src/core/academicExport";
import type { CitationAnchor } from "../../src/core/types";

describe("Academic Citekey Resolution, LaTeX/Obsidian Copy & BibTeX Export (FR-12.2)", () => {
  it("resolves citekeys with Better BibTeX > native citationKey > Extra > deterministic fallback priority", () => {
    const base: AcademicItemMetadata = {
      itemKey: "ITEM001",
      itemType: "conferencePaper",
      title: "HeteroFL: Computation and Communication Efficient Federated Learning",
      creators: [
        { firstName: "Enmao", lastName: "Diao", creatorType: "author" },
        { firstName: "Jie", lastName: "Ding", creatorType: "author" },
      ],
      date: "2021-05-03",
    };

    expect(resolveCitekey(base)).toBe("diao2021heterofl");

    expect(
      resolveCitekey({
        ...base,
        extra: "arXiv:2010.01264\nCitation Key: customExtraKey2021",
      }),
    ).toBe("customExtraKey2021");

    expect(
      resolveCitekey({
        ...base,
        extra: "Citation Key: customExtraKey2021",
        citationKeyField: "zoteroNativeKey2021",
      }),
    ).toBe("zoteroNativeKey2021");

    expect(
      resolveCitekey({
        ...base,
        citationKeyField: "zoteroNativeKey2021",
        betterBibTeXKey: "bbtKey2021",
      }),
    ).toBe("bbtKey2021");
  });

  it("skips leading stop words, strips diacritics, and deduplicates colliding citekeys", () => {
    const itemA: AcademicItemMetadata = {
      itemKey: "K1",
      title: "The Attention Mechanism in Transformers",
      creators: [{ firstName: "José", lastName: "Müller" }],
      date: "2024",
    };
    const itemB: AcademicItemMetadata = {
      itemKey: "K2",
      title: "On Attention Scaling Laws",
      creators: [{ firstName: "Jose", lastName: "Muller" }],
      date: "2024",
    };

    const map = resolveCitekeysForItems([itemA, itemB]);
    expect(map.K1).toBe("muller2024attention");
    expect(map.K2).toBe("muller2024attentionb");
    expect(extractExtraCitationKey("Citation Key:  shen2025prism  ")).toBe("shen2025prism");

    expect(
      resolveCitekeyFromAnchor({
        id: "14",
        itemKey: "MISSING1",
        pageNumber: 8,
        pageIndex: 7,
        quoteSnippet: "Low-level actions at deployment.",
        authorYear: "Fan et al. 2026",
        paperTitle: "XR-1: Towards Versatile Vision-Language-Action Models",
      }),
    ).toBe("fan2026xr");
  });

  it("converts full Markdown into genuine compilable LaTeX / Overleaf while protecting math and code", () => {
    const citations: CitationAnchor[] = [
      {
        id: "1",
        itemKey: "P1",
        pageNumber: 4,
        pageIndex: 3,
        quoteSnippet: "HeteroFL trains local models of varying widths.",
        label: "p. 4",
      },
      {
        id: "2",
        itemKey: "P2",
        pageNumber: 7,
        pageIndex: 6,
        quoteSnippet: "Split learning partitions layers across clients.",
        label: "Gupta 2018, p. 7",
      },
    ];
    const citekeys = { P1: "diao2021heterofl", P2: "gupta2018split" };

    const md = [
      "# Main Findings",
      "",
      "## Scaling & Efficiency",
      "",
      "**Heterogeneous models** scale smoothly [1] and achieve *95% accuracy* ($100 budget) vs. `snake_case_var` and split learning [Gupta 2018, p. 7].",
      "Both studies agree on bandwidth savings [1, 2] and ~~legacy sync~~ methods.",
      "Keep math $x[1] + y[2] = \\sum_{i=1}^n w_i$ and display $$A[1] = B[2]$$ untouched.",
      "Keep inline code `arr[1]` and [markdown links](https://example.com/a#sec) formatted as LaTeX.",
      "",
      "- First point with **bold & *italic*** [1]",
      "  - Nested detail at 50% cost",
      "- Second point",
      "",
      "1. Step one",
      "2. Step two",
      "",
      "> [!NOTE] Key Takeaway",
      "> Speed improves by 2x → 4x.",
      "",
      "| Method | Accuracy | Latency |",
      "| :--- | :---: | ---: |",
      "| HeteroFL [1] | 94.5% | 12 ms |",
      "| SplitNN [2] | 91.2% | 18 ms |",
      "",
      "```python",
      "val = items[1] + items[2]",
      "```",
    ].join("\n");

    const latex = formatMarkdownWithAcademicCitations(md, citations, citekeys, "latex");
    expect(latex.convertedCount).toBe(7);

    // Headings converted to LaTeX sections
    expect(latex.text).toContain("\\section{Main Findings}");
    expect(latex.text).toContain("\\subsection{Scaling \\& Efficiency}");

    // Inline styling & prose escaping
    expect(latex.text).toContain("\\textbf{Heterogeneous models}");
    expect(latex.text).toContain("\\emph{95\\% accuracy}");
    expect(latex.text).toContain("(\\$100 budget)");
    expect(latex.text).toContain("\\texttt{snake\\_case\\_var}");
    expect(latex.text).toContain("\\sout{legacy sync}");
    expect(latex.text).toContain("\\textbf{bold \\& \\emph{italic}}");

    // Citations converted accurately
    expect(latex.text).toContain("\\cite[p.~4]{diao2021heterofl}");
    expect(latex.text).toContain("\\cite[p.~7]{gupta2018split}");

    // Math and code protected & converted to proper LaTeX
    expect(latex.text).toContain("$x[1] + y[2] = \\sum_{i=1}^n w_i$");
    expect(latex.text).toContain("\\[A[1] = B[2]\\]");
    expect(latex.text).not.toContain("$$A[1] = B[2]$$");
    expect(latex.text).toContain("\\texttt{arr[1]}");
    expect(latex.text).toContain("\\href{https://example.com/a\\#sec}{markdown links}");
    expect(latex.text).toContain("% python\n\\begin{verbatim}\nval = items[1] + items[2]\n\\end{verbatim}");

    // Nested lists
    expect(latex.text).toContain("\\begin{itemize}");
    expect(latex.text).toContain("\\item First point");
    expect(latex.text).toContain("\\item Nested detail at 50\\% cost");
    expect(latex.text).toContain("\\end{itemize}");
    expect(latex.text).toContain("\\begin{enumerate}");
    expect(latex.text).toContain("\\item Step one");
    expect(latex.text).toContain("\\end{enumerate}");

    // Callout / blockquote & Unicode math arrow
    expect(latex.text).toContain("\\begin{quote}");
    expect(latex.text).toContain("\\textbf{Note: Key Takeaway}");
    expect(latex.text).toContain("2x $\\rightarrow$ 4x.");

    // GFM table converted to LaTeX tabular with alignments
    expect(latex.text).toContain("\\begin{tabular}{lcr}");
    expect(latex.text).toContain("\\textbf{Method} & \\textbf{Accuracy} & \\textbf{Latency} \\\\");
    expect(latex.text).toContain("HeteroFL \\cite[p.~4]{diao2021heterofl} & 94.5\\% & 12 ms \\\\");
    expect(latex.text).toContain("\\end{tabular}");

    // No leaked raw Markdown syntax
    expect(latex.text).not.toContain("# Main Findings");
    expect(latex.text).not.toContain("**Heterogeneous models**");
    expect(latex.text).not.toContain("```python");
  });

  it("converts citations, math delimiters, and collapsible details into Obsidian / Pandoc format", () => {
    const citations: CitationAnchor[] = [
      { id: "1", itemKey: "P1", pageNumber: 4, pageIndex: 3, quoteSnippet: "q1" },
      { id: "2", itemKey: "P2", pageNumber: 9, pageIndex: 8, quoteSnippet: "q2" },
    ];
    const citekeys = { P1: "diao2021heterofl", P2: "smith2023fed" };
    const md = [
      "Prior work showed gains [1] and verified robustness [1, 2].",
      "Inline math \\( \\theta_t + x[1] \\) and display:",
      "\\[",
      "L = \\sum_{i=1}^n w_i x[2]",
      "\\]",
      "Keep code `\\(not_math\\) arr[1]` intact.",
      "<details><summary>Thought process</summary>",
      "Checked equation on [1].",
      "</details>",
    ].join("\n");

    const obs = formatMarkdownWithAcademicCitations(md, citations, citekeys, "obsidian");
    expect(obs.text).toContain(
      "Prior work showed gains [@diao2021heterofl, p. 4] and verified robustness [@diao2021heterofl, p. 4; @smith2023fed, p. 9].",
    );
    expect(obs.text).toContain("Inline math $\\theta_t + x[1]$ and display:");
    expect(obs.text).toContain("$$\nL = \\sum_{i=1}^n w_i x[2]\n$$");
    expect(obs.text).toContain("`\\(not_math\\) arr[1]`");
    expect(obs.text).toContain("> [!note]- Thought process\n> Checked equation on [@diao2021heterofl, p. 4].");
  });

  it("matches all Prism inline citation styles (1-based index, non-numeric id, Page N, Fig+page, author-year, parenthetical, adjacent non-citation)", () => {
    const citations: CitationAnchor[] = [
      {
        id: "c1",
        itemKey: "PAPER_XR1",
        attachmentKey: "ATT_XR1",
        pageNumber: 8,
        pageIndex: 7,
        quoteSnippet: "Low-level actions at deployment.",
        authorYear: "Fan et al. 2026",
        paperTitle: "XR-1",
        label: "p. 8",
      },
      {
        id: "c2",
        itemKey: "PAPER_RTC",
        pageNumber: 3,
        pageIndex: 2,
        quoteSnippet: "Action chunking in real time.",
        authorYear: "Black et al. 2025",
        paperTitle: "Real-Time Execution of Action Chunking",
        label: "Black et al. 2025, p. 3",
      },
    ];
    // Simulate attachment-key or case-differing citekey lookup
    const citekeys = { paper_xr1: "fan2026xr1", PAPER_RTC: "black2025realtime" };

    const md =
      "[Note] Deployment details [1], page ref [Page 8], figure ref [Fig. 2, p.8], author ref [Black et al., 2025, p. 3], parenthetical (p. 8), and adjacent [1][2].";

    const obs = formatMarkdownWithAcademicCitations(md, citations, citekeys, "obsidian");
    expect(obs.text).toBe(
      "[Note] Deployment details [@fan2026xr1, p. 8], page ref [@fan2026xr1, p. 8], figure ref [@fan2026xr1, p. 8], author ref [@black2025realtime, p. 3], parenthetical [@fan2026xr1, p. 8], and adjacent [@fan2026xr1, p. 8; @black2025realtime, p. 3].",
    );

    const latex = formatMarkdownWithAcademicCitations(md, citations, citekeys, "latex");
    expect(latex.text).toContain("[Note] Deployment details \\cite[p.~8]{fan2026xr1}");
    expect(latex.text).toContain("author ref \\cite[p.~3]{black2025realtime}");
    expect(latex.text).toContain("adjacent \\cite[p.~8]{fan2026xr1}\\cite[p.~3]{black2025realtime}.");
  });

  it("strips Markdown cleanly to plain text without corrupting snake_case identifiers or tables", () => {
    const md = [
      "## Summary",
      "**Key metric**: `action_chunking_horizon` = 16 with _italic_ and snake_case_name.",
      "",
      "| Model | Score |",
      "|---|---|",
      "| XR-1 | 94.2% |",
      "",
      "- Item one",
      "- [x] Checked task",
    ].join("\n");

    const plain = formatMarkdownToPlainText(md);
    expect(plain).toContain("Summary");
    expect(plain).toContain("Key metric: action_chunking_horizon = 16 with italic and snake_case_name.");
    expect(plain).toContain("Model\tScore\nXR-1\t94.2%");
    expect(plain).not.toContain("|---|");
    expect(plain).toContain("• Item one");
    expect(plain).toContain("[x] Checked task");
  });

  it("generates clean escaped BibTeX entries with venue, DOI, pages, and arXiv fields", () => {
    const item: AcademicItemMetadata = {
      itemKey: "P1",
      itemType: "conferencePaper",
      title: "HeteroFL: Computation & Communication_Efficient Learning",
      creators: [
        { firstName: "Enmao", lastName: "Diao" },
        { firstName: "Jie", lastName: "Ding" },
      ],
      proceedingsTitle: "ICLR 2021",
      date: "2021",
      pages: "1–12",
      doi: "https://doi.org/10.48550/arXiv.2010.01264",
      archiveID: "arXiv:2010.01264",
    };

    const entry = formatBibTeXEntry(item);
    expect(entry).toContain("@inproceedings{diao2021heterofl,");
    expect(entry).toContain("author = {Diao, Enmao and Ding, Jie}");
    expect(entry).toContain("title = {{HeteroFL: Computation \\& Communication\\_Efficient Learning}}");
    expect(entry).toContain("booktitle = {ICLR 2021}");
    expect(entry).toContain("pages = {1--12}");
    expect(entry).toContain("doi = {10.48550/arXiv.2010.01264}");
    expect(entry).toContain("eprint = {2010.01264}");
    expect(entry).toContain("archivePrefix = {arXiv}");

    const collection = formatBibTeXCollection([item, item]);
    expect(collection.match(/@inproceedings/g)?.length).toBe(1);
  });
});
