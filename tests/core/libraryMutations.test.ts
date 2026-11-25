import { describe, expect, it } from "vitest";
import {
  applyNotePatchToHtml,
  buildCollectionPaths,
  buildSafePdfBaseName,
  buildZoteroCitationUrl,
  computeEffectiveTagChanges,
  computeLineDiff,
  deriveCandidatePdfUrls,
  diffMetadataFields,
  extractArxivPdfFromAtomXml,
  extractBytesFromHttpResponse,
  extractPdfUrlsFromHtml,
  findNotePatchOccurrences,
  htmlToReadableNoteText,
  inspectDownloadedPdfIsPaper,
  isLikelyNonPaperPdfUrl,
  isValidPdfBuffer,
  normalizeDoi,
  normalizeVenueName,
  parseEuropePmcPdfUrls,
  parseSemanticScholarPdfUrls,
  renderMarkdownToZoteroNoteHtml,
  resolvePaperImportCollections,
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

describe("Paper import content-based collection routing & PDF resolution (FR-8.1)", () => {
  const SAMPLE_COLLECTIONS = [
    { id: 1, key: "COL_AIOT", name: "AIoT" },
    { id: 2, key: "COL_SENS", name: "Human Activity Sensing", parentKey: "COL_AIOT" },
    { id: 3, key: "COL_LLM", name: "LLM Agents & Code Generation" },
    { id: 4, key: "COL_FL", name: "Federated Learning" },
  ];

  it("builds hierarchical collection paths and resolves existing, multi-collection, nested new, and content-fallback collections", () => {
    const paths = buildCollectionPaths(SAMPLE_COLLECTIONS);
    expect(paths.map((c) => c.path)).toEqual([
      "AIoT",
      "AIoT / Human Activity Sensing",
      "Federated Learning",
      "LLM Agents & Code Generation",
    ]);

    // Multi-collection assignment mixing full path + existing key + nested new subcollection
    const multi = resolvePaperImportCollections(
      {
        collections: [
          "AIoT / Human Activity Sensing",
          "COL_LLM",
          "AIoT / TinyML Compilers",
        ],
        title: "HARGPT: Are LLMs Zero-Shot Human Activity Recognizers?",
      },
      SAMPLE_COLLECTIONS,
    );
    expect(multi).toEqual([
      {
        key: "COL_SENS",
        name: "Human Activity Sensing",
        path: "AIoT / Human Activity Sensing",
        parentKey: "COL_AIOT",
        isNew: false,
      },
      {
        key: "COL_LLM",
        name: "LLM Agents & Code Generation",
        path: "LLM Agents & Code Generation",
        parentKey: undefined,
        isNew: false,
      },
      {
        name: "TinyML Compilers",
        path: "AIoT / TinyML Compilers",
        parentKey: "COL_AIOT",
        isNew: true,
      },
    ]);

    // Fallback content-based matching when agent omits explicit collection fields
    const fallback = resolvePaperImportCollections(
      {
        title: "HARGPT: Are LLMs Zero-Shot Human Activity Recognizers?",
        abstractText: "We evaluate large language models on IMU human activity sensing in AIoT.",
      },
      SAMPLE_COLLECTIONS,
    );
    expect(fallback.length).toBeGreaterThan(0);
    expect(fallback[0]!.key).toBe("COL_SENS");
    expect(fallback[0]!.isNew).toBe(false);
  });

  it("derives direct PDF URLs across arXiv, OpenReview, ACL, ACM, CVF, NeurIPS, PMLR, bioRxiv, and PMC", () => {
    expect(
      deriveCandidatePdfUrls({
        doi: "10.48550/arXiv.2403.02727",
        url: "https://arxiv.org/abs/2403.02727",
      }),
    ).toEqual(["https://arxiv.org/pdf/2403.02727.pdf"]);

    expect(
      deriveCandidatePdfUrls({
        doi: "10.1145/3715014.3722064",
        url: "https://dl.acm.org/doi/10.1145/3715014.3722064",
      }),
    ).toEqual(["https://dl.acm.org/doi/pdf/10.1145/3715014.3722064"]);

    expect(
      deriveCandidatePdfUrls({
        doi: "10.1186/s13677-026-00875-9",
        url: "https://link.springer.com/article/10.1186/s13677-026-00875-9",
      }),
    ).toEqual(["https://link.springer.com/content/pdf/10.1186/s13677-026-00875-9.pdf"]);

    expect(
      deriveCandidatePdfUrls({
        url: "https://openreview.net/forum?id=Tn7w1e2s0s",
      }),
    ).toEqual(["https://openreview.net/pdf?id=Tn7w1e2s0s"]);

    expect(
      deriveCandidatePdfUrls({
        url: "https://aclanthology.org/2024.acl-long.123/",
      }),
    ).toEqual(["https://aclanthology.org/2024.acl-long.123.pdf"]);

    expect(
      deriveCandidatePdfUrls({
        url: "https://proceedings.mlr.press/v202/smith23a.html",
      }),
    ).toEqual(["https://proceedings.mlr.press/v202/smith23a/smith23a.pdf"]);

    expect(
      deriveCandidatePdfUrls({
        url: "https://proceedings.neurips.cc/paper_files/paper/2024/hash/abcdef0123-Abstract-Conference.html",
      }),
    ).toEqual([
      "https://proceedings.neurips.cc/paper_files/paper/2024/file/abcdef0123-Paper-Conference.pdf",
    ]);
  });

  it("extracts PDF URLs from publisher HTML meta tags, matches arXiv Atom XML strictly, and validates binary PDF buffers", () => {
    const html = `
      <html><head>
        <meta content="/papers/2025/sensys-auto-iot.pdf" name="citation_pdf_url">
        <link rel="alternate" type="application/pdf" href="https://cdn.example.org/alt.pdf">
      </head><body></body></html>
    `;
    expect(extractPdfUrlsFromHtml(html, "https://example.org/articles/1")).toEqual([
      "https://example.org/papers/2025/sensys-auto-iot.pdf",
      "https://cdn.example.org/alt.pdf",
    ]);

    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>http://arxiv.org/abs/2403.02727v2</id>
          <title>HARGPT: Are LLMs Zero-Shot Human Activity Recognizers?</title>
        </entry>
      </feed>`;
    expect(
      extractArxivPdfFromAtomXml(
        atomXml,
        "HARGPT: Are LLMs Zero-Shot Human Activity Recognizers?",
      ),
    ).toBe("https://arxiv.org/pdf/2403.02727v2.pdf");
    expect(
      extractArxivPdfFromAtomXml(atomXml, "Completely Unrelated Quantum Gravity Paper"),
    ).toBeNull();

    // Valid PDF binary >= 1024 bytes
    const validPdf = new Uint8Array(2048);
    validPdf.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37], 0);
    expect(isValidPdfBuffer(validPdf)).toBe(true);

    // Paywall HTML page masquerading as 200 OK must be rejected
    const fakeHtml = new TextEncoder().encode(`<!DOCTYPE html><html><body>${"Sign in ".repeat(200)}</body></html>`);
    expect(isValidPdfBuffer(fakeHtml)).toBe(false);

    expect(
      buildSafePdfBaseName("HARGPT: Are LLMs Zero-Shot Human Activity Recognizers?", "Sijie Ji", 2024),
    ).toBe("Ji - 2024 - HARGPT Are LLMs Zero-Shot Human Activity Recognizers");

    // Cross-compartment ArrayBuffer simulation (reproduces Gecko Zotero.HTTP.request cross-compartment response)
    const rawBacking = new Uint8Array(2048);
    rawBacking.set([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37], 0);
    const crossRealmBuf = {
      [Symbol.toStringTag]: "ArrayBuffer",
      byteLength: rawBacking.byteLength,
    };
    expect(crossRealmBuf instanceof ArrayBuffer).toBe(false);
    const FakeRemoteUint8Array = function FakeRemoteUint8Array(buf: unknown) {
      return buf === crossRealmBuf ? rawBacking : new Uint8Array(0);
    } as unknown as typeof Uint8Array;
    const extracted = extractBytesFromHttpResponse(crossRealmBuf, FakeRemoteUint8Array);
    expect(extracted).toBeInstanceOf(Uint8Array);
    expect(extracted ? isValidPdfBuffer(extracted) : false).toBe(true);

    // Semantic Scholar & Europe PMC open-access PDF parsers
    expect(
      parseSemanticScholarPdfUrls({
        title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
        externalIds: { ArXiv: "2404.01234" },
        openAccessPdf: { url: "https://dl.acm.org/doi/pdf/10.1145/3643832.3661860" },
      }),
    ).toEqual([
      "https://arxiv.org/pdf/2404.01234.pdf",
      "https://dl.acm.org/doi/pdf/10.1145/3643832.3661860",
    ]);

    expect(
      parseSemanticScholarPdfUrls(
        {
          data: [
            { title: "Wrong Unrelated Paper", externalIds: { ArXiv: "2001.00001" } },
            {
              title: "FedRAS: A Dual-Strategy Framework for Federated Learning",
              openAccessPdf: { url: "https://link.springer.com/content/pdf/10.1186/s13677-026-00875-9.pdf" },
            },
          ],
        },
        "FedRAS: a dual-strategy framework for federated learning",
      ),
    ).toEqual(["https://link.springer.com/content/pdf/10.1186/s13677-026-00875-9.pdf"]);

    expect(
      parseEuropePmcPdfUrls({
        resultList: {
          result: [
            {
              pmcid: "PMC1234567",
              fullTextUrlList: {
                fullTextUrl: [
                  {
                    documentStyle: "pdf",
                    availabilityCode: "OA",
                    url: "https://europepmc.org/articles/PMC1234567?pdf=render",
                  },
                ],
              },
            },
          ],
        },
      }),
    ).toEqual([
      "https://europepmc.org/articles/PMC1234567?pdf=render",
      "https://europepmc.org/backend/ptpmcrender.fcgi?accid=PMC1234567&blobtype=pdf",
    ]);
  });

  it("rejects slides, posters, and supplementary PDFs both by URL/HTML labels and by PDF metadata/page geometry while accepting real papers", () => {
    // 1. Pre-download URL filtering
    expect(isLikelyNonPaperPdfUrl("https://www.usenix.org/system/files/nsdi24_slides-smith.pdf")).toBe(true);
    expect(isLikelyNonPaperPdfUrl("https://conf.org/2025/cvpr25_poster.pdf")).toBe(true);
    expect(isLikelyNonPaperPdfUrl("https://speakerdeck.com/author/fedconv-talk")).toBe(true);
    expect(isLikelyNonPaperPdfUrl("https://example.edu/files/paper_supplementary.pdf")).toBe(true);
    expect(isLikelyNonPaperPdfUrl("https://openreview.net/pdf?id=Tn7w1e2s0s")).toBe(false);
    expect(isLikelyNonPaperPdfUrl("https://arxiv.org/pdf/2403.02727.pdf")).toBe(false);

    // Title-aware exception: a real paper literally about posters or slides is NOT rejected by URL token
    expect(
      isLikelyNonPaperPdfUrl(
        "https://example.edu/papers/posterlayout_2024.pdf",
        "PosterLayout: A New Benchmark for Graphic Poster Generation",
      ),
    ).toBe(false);

    // 2. HTML conference page with Slides, Poster, and Paper PDF links keeps ONLY the Paper PDF
    const confHtml = `
      <html><body>
        <a href="/files/nsdi25-slides.pdf">Download Slides (PDF)</a>
        <a href="/files/nsdi25-deck.pdf">Presentation Slides</a>
        <a href="/files/nsdi25-poster.pdf">Conference Poster</a>
        <a href="/files/nsdi25-camera-ready.pdf">Full Paper PDF</a>
      </body></html>
    `;
    expect(extractPdfUrlsFromHtml(confHtml, "https://www.usenix.org/conference/nsdi25/paper")).toEqual([
      "https://www.usenix.org/files/nsdi25-camera-ready.pdf",
    ]);

    const makeMockPdf = (body: string): Uint8Array => {
      const padded = `%PDF-1.7\n${body}\n${" ".repeat(1200)}%%EOF`;
      return new TextEncoder().encode(padded);
    };

    // 3. Real portrait LaTeX paper (Letter 612x792) -> accepted
    const realPaper = makeMockPdf(
      "1 0 obj << /Creator (LaTeX with hyperref) /Producer (pdfTeX-1.40.25) >> endobj\n" +
        "2 0 obj << /Type /Pages /Count 12 /MediaBox [0 0 612 792] >> endobj",
    );
    expect(inspectDownloadedPdfIsPaper(realPaper, { expectedTitle: "FedConv" }).isPaper).toBe(true);

    // 4. PowerPoint slides with UTF-16BE /Creator -> rejected
    const pptUtf16Hex = "FEFF0050006F0077006500720050006F0069006E0074"; // "PowerPoint"
    const pptSlides = makeMockPdf(
      `1 0 obj << /Creator <${pptUtf16Hex}> >> endobj\n2 0 obj << /MediaBox [0 0 960 540] >> endobj`,
    );
    expect(inspectDownloadedPdfIsPaper(pptSlides).isPaper).toBe(false);

    // 5. Stripped 16:9 Google Slides (landscape MediaBox 720x405, generic Skia producer) -> rejected
    const googleSlides = makeMockPdf(
      "1 0 obj << /Producer (Skia/PDF m128) >> endobj\n" +
        "2 0 obj << /Type /Page /MediaBox [0 0 720 405] >> endobj\n" +
        "3 0 obj << /Type /Page /MediaBox [0 0 720 405] >> endobj",
    );
    expect(inspectDownloadedPdfIsPaper(googleSlides).isPaper).toBe(false);

    // 6. LaTeX Beamer 4:3 slides (/PageMode /FullScreen + landscape 362.8x272.1) -> rejected
    const beamerSlides = makeMockPdf(
      "1 0 obj << /Type /Catalog /PageMode /FullScreen >> endobj\n" +
        "2 0 obj << /Type /Page /MediaBox [0 0 362.835 272.126] >> endobj",
    );
    expect(inspectDownloadedPdfIsPaper(beamerSlides).isPaper).toBe(false);

    // 7. Single-sheet A0 conference poster (2384x3370 pt) -> rejected
    const posterPdf = makeMockPdf(
      "1 0 obj << /Type /Pages /Count 1 >> endobj\n" +
        "2 0 obj << /Type /Page /MediaBox [0 0 2384 3370] >> endobj",
    );
    expect(inspectDownloadedPdfIsPaper(posterPdf).isPaper).toBe(false);
  });
});
