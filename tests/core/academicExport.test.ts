import { describe, expect, it } from "vitest";
import {
  extractExtraCitationKey,
  formatBibTeXCollection,
  formatBibTeXEntry,
  formatMarkdownWithAcademicCitations,
  resolveCitekey,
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
  });

  it("converts inline citations to LaTeX / Overleaf while protecting LaTeX math, code blocks, and links", () => {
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
      "Heterogeneous models scale smoothly [1] and compare favorably against split learning [Gupta 2018, p. 7].",
      "Both studies agree on bandwidth savings [1, 2].",
      "Keep math $x[1] + y[2] = \\sum_{i=1}^n w_i$ and display $$A[1] = B[2]$$ untouched.",
      "Keep inline code `arr[1]` and [markdown links](https://example.com) untouched.",
      "```python",
      "val = items[1] + items[2]",
      "```",
    ].join("\n");

    const latex = formatMarkdownWithAcademicCitations(md, citations, citekeys, "latex");
    expect(latex.convertedCount).toBe(4);
    expect(latex.text).toContain("\\cite[p.~4]{diao2021heterofl}");
    expect(latex.text).toContain("\\cite[p.~7]{gupta2018split}");
    expect(latex.text).toContain("$x[1] + y[2] = \\sum_{i=1}^n w_i$");
    expect(latex.text).toContain("$$A[1] = B[2]$$");
    expect(latex.text).toContain("`arr[1]`");
    expect(latex.text).toContain("[markdown links](https://example.com)");
    expect(latex.text).toContain("val = items[1] + items[2]");
  });

  it("converts inline citations to Obsidian / Pandoc format cleanly", () => {
    const citations: CitationAnchor[] = [
      { id: "1", itemKey: "P1", pageNumber: 4, pageIndex: 3, quoteSnippet: "q1" },
      { id: "2", itemKey: "P2", pageNumber: 9, pageIndex: 8, quoteSnippet: "q2" },
    ];
    const citekeys = { P1: "diao2021heterofl", P2: "smith2023fed" };
    const md = "Prior work showed gains [1] and verified robustness [1, 2].";

    const obs = formatMarkdownWithAcademicCitations(md, citations, citekeys, "obsidian");
    expect(obs.text).toBe(
      "Prior work showed gains [@diao2021heterofl, p. 4] and verified robustness [@diao2021heterofl, p. 4; @smith2023fed, p. 9].",
    );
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
