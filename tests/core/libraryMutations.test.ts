import { describe, expect, it } from "vitest";
import {
  applyNotePatchToHtml,
  buildZoteroCitationUrl,
  computeEffectiveTagChanges,
  computeLineDiff,
  diffMetadataFields,
  findNotePatchOccurrences,
  htmlToReadableNoteText,
  normalizeDoi,
  normalizeVenueName,
  renderMarkdownToZoteroNoteHtml,
} from "../../src/core/libraryMutations";

describe("Metadata normalization & repair diffs (FR-7.1 & FR-7.2)", () => {
  it("normalizes conference acronyms, ALL CAPS venues, and DOIs", () => {
    expect(normalizeVenueName("neurips")).toContain("NeurIPS");
    expect(normalizeVenueName("ICML")).toContain("ICML");
    expect(normalizeVenueName("IEEE TRANSACTIONS ON NEURAL NETWORKS.")).toBe(
      "IEEE Transactions on Neural Networks",
    );
    expect(normalizeVenueName("Nature Machine Intelligence")).toBe("Nature Machine Intelligence");
    expect(normalizeDoi("https://doi.org/10.1145/12345.67890")).toBe("10.1145/12345.67890");
    expect(normalizeDoi("doi: 10.1000/xyz")).toBe("10.1000/xyz");
  });

  it("computes minimal before/after metadata diffs without clobbering existing fields by default", () => {
    const changes = diffMetadataFields(
      {
        title: "Existing Title",
        DOI: "",
        abstractNote: "",
        publicationTitle: "neurips",
      },
      {
        title: "Different Title",
        DOI: "https://doi.org/10.48550/arXiv.1706.03762",
        abstractNote: "We propose the Transformer.",
        publicationTitle: "neurips",
      },
      { overwriteExisting: false },
    );

    expect(changes.map((c) => c.field)).toEqual(["DOI", "abstractNote", "publicationTitle"]);
    expect(changes[0]!.after).toBe("10.48550/arXiv.1706.03762");
    expect(changes[2]!.after).toContain("NeurIPS");
  });

  it("deduplicates and computes effective tag additions & removals case-insensitively", () => {
    const res = computeEffectiveTagChanges(
      ["Deep Learning", "NLP"],
      ["#nlp", "Transformers", "transformers"],
      ["deep learning", "nonexistent"],
    );
    expect(res.addTags).toEqual(["Transformers"]);
    expect(res.removeTags).toEqual(["Deep Learning"]);
  });
});

describe("Rich Zotero Note authoring & surgical note editing (FR-7.3)", () => {
  it("renders GFM tables, LaTeX math, embedded images, and clickable zotero:// citation links", () => {
    const citations = [
      {
        id: "1",
        itemKey: "PAPER_KEY_1",
        attachmentKey: "PDF_KEY_1",
        pageNumber: 4,
        pageIndex: 3,
        quoteSnippet: "Scaled dot-product attention uses 1/sqrt(d_k).",
        paperTitle: "Attention Is All You Need",
      },
    ];

    expect(buildZoteroCitationUrl(citations[0]!)).toBe(
      "zotero://open-pdf/library/items/PDF_KEY_1?page=4",
    );
    expect(
      buildZoteroCitationUrl({ ...citations[0]!, attachmentKey: undefined }),
    ).toBe("zotero://select/library/items/PAPER_KEY_1");

    const md = [
      "Key finding [1] uses $\\alpha = 0.5$.",
      "",
      "$$E = mc^2$$",
      "",
      "| Model | BLEU |",
      "| --- | --- |",
      "| Transformer | 28.4 |",
    ].join("\n");

    const html = renderMarkdownToZoteroNoteHtml(md, {
      title: "Synthesis Summary",
      citations,
      images: [{ src: "data:image/png;base64,iVBORw0KGgo=", alt: "Ablation plot" }],
    });

    expect(html).toContain("<h1>Synthesis Summary</h1>");
    expect(html).toContain('href="zotero://open-pdf/library/items/PDF_KEY_1?page=4"');
    expect(html).toContain('<span class="math">$\\alpha = 0.5$</span>');
    expect(html).toContain('<p class="math">$$E = mc^2$$</p>');
    expect(html).toContain("<table><thead><tr><th>Model</th><th>BLEU</th></tr></thead>");
    expect(html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="Ablation plot"');
    expect(html).toContain("<h3>References</h3>");
  });

  it("finds multiple occurrences for disambiguation and patches only the chosen occurrence or all", () => {
    const noteHtml =
      "<div><p>First section mentions <strong>baseline</strong> accuracy.</p><p>Second section compares baseline latency.</p></div>";

    const occurrences = findNotePatchOccurrences(noteHtml, "baseline");
    expect(occurrences).toHaveLength(2);
    expect(occurrences[0]!.afterContext).toContain("accuracy");
    expect(occurrences[1]!.afterContext).toContain("latency");

    // Patch ONLY occurrence #2 (index 1)
    const patchSecond = applyNotePatchToHtml(noteHtml, "baseline", "strong baseline", 1);
    expect(patchSecond.ok).toBe(true);
    expect(patchSecond.replacedCount).toBe(1);
    expect(patchSecond.patchedHtml).toContain("<strong>baseline</strong> accuracy");
    expect(patchSecond.patchedHtml).toContain("compares strong baseline latency");

    // Patch ALL occurrences
    const patchAll = applyNotePatchToHtml(noteHtml, "baseline", "reference", "all");
    expect(patchAll.replacedCount).toBe(2);
    expect(htmlToReadableNoteText(patchAll.patchedHtml)).not.toContain("baseline");
  });

  it("matches plain text even when wrapped in inline HTML formatting tags and computes line diffs", () => {
    const noteHtml = "<p>The <strong>key limitation</strong> is memory cost.</p>";
    const patched = applyNotePatchToHtml(
      noteHtml,
      "key limitation is memory",
      "primary bottleneck is VRAM",
      0,
    );
    expect(patched.ok).toBe(true);
    expect(htmlToReadableNoteText(patched.patchedHtml)).toContain(
      "The primary bottleneck is VRAM cost.",
    );

    const diff = computeLineDiff(
      "Line 1\nOld finding here\nLine 3",
      "Line 1\nUpdated finding here\nLine 3",
    );
    expect(diff.some((d) => d.type === "del" && d.text === "Old finding here")).toBe(true);
    expect(diff.some((d) => d.type === "add" && d.text === "Updated finding here")).toBe(true);
    expect(diff.some((d) => d.type === "ctx" && d.text === "Line 1")).toBe(true);
  });

  it("balances split inline tags across surgical patch boundaries, strips unsafe HTML, and protects existing DOIs", () => {
    const noteHtml = "<p>The <strong>key limitation</strong> is memory cost.</p>";
    const patched = applyNotePatchToHtml(
      noteHtml,
      "limitation is memory",
      "<em>bottleneck</em> <script>alert(1)</script>is VRAM",
      0,
    );
    expect(patched.ok).toBe(true);
    expect(patched.patchedHtml).not.toContain("<script>");
    // Split <strong> tag across the patch boundary must stay balanced with a matching closing </strong>
    const openStrongCount = (patched.patchedHtml.match(/<strong>/g) ?? []).length;
    const closeStrongCount = (patched.patchedHtml.match(/<\/strong>/g) ?? []).length;
    expect(openStrongCount).toBeGreaterThan(0);
    expect(closeStrongCount).toBe(openStrongCount);
    expect(patched.patchedHtml).toContain("<em>bottleneck</em>");

    // Existing DOI must NOT be clobbered when overwriteExisting is false
    const doiChanges = diffMetadataFields(
      { DOI: "10.1145/existing.doi", proceedingsTitle: "icml" },
      { DOI: "10.1145/other.doi", proceedingsTitle: "icml" },
      { overwriteExisting: false },
    );
    expect(doiChanges.map((c) => c.field)).toEqual(["proceedingsTitle"]);
  });
});
