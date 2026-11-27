import { describe, expect, it } from "vitest";
import {
  applyNotePatchToHtml,
  buildCollectionPaths,
  buildSafePdfBaseName,
  buildZoteroCitationUrl,
  coerceMetadataFieldValue,
  computeEffectiveTagChanges,
  computeLineDiff,
  deriveCandidatePdfUrls,
  diffMetadataFields,
  extractArxivPdfFromAtomXml,
  extractBytesFromHttpResponse,
  extractPdfUrlsFromHtml,
  findNotePatchOccurrences,
  formatCollectionHierarchyTree,
  formatCreatorsDisplay,
  getDescendantCollectionKeys,
  getVenueFieldForItemType,
  htmlToReadableNoteText,
  inspectDownloadedPdfIsPaper,
  isLikelyNonPaperPdfUrl,
  isValidPdfBuffer,
  normalizeDoi,
  normalizeMetadataFieldKey,
  normalizeVenueName,
  parseCreatorName,
  parseEditNoteOccurrenceIndex,
  parseEuropePmcPdfUrls,
  parseSemanticScholarPdfUrls,
  renderMarkdownToZoteroNoteHtml,
  resolveCollectionReferences,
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

describe("Paper-tool field normalization, creator parsing, collection routing, and occurrence parsing", () => {
  it("resolves type-specific venue fields and normalizes common LLM metadata aliases & numeric values", () => {
    expect(getVenueFieldForItemType("conferencePaper")).toBe("proceedingsTitle");
    expect(getVenueFieldForItemType("preprint")).toBe("repository");
    expect(getVenueFieldForItemType("bookSection")).toBe("bookTitle");
    expect(getVenueFieldForItemType("thesis")).toBe("university");
    expect(getVenueFieldForItemType("report")).toBe("institution");
    expect(getVenueFieldForItemType("webpage")).toBe("websiteTitle");
    expect(getVenueFieldForItemType("blogPost")).toBe("blogTitle");
    expect(getVenueFieldForItemType("journalArticle")).toBe("publicationTitle");

    expect(normalizeMetadataFieldKey("doi", "journalArticle")).toBe("DOI");
    expect(normalizeMetadataFieldKey("abstract", "journalArticle")).toBe("abstractNote");
    expect(normalizeMetadataFieldKey("year", "journalArticle")).toBe("date");
    expect(normalizeMetadataFieldKey("URL", "preprint")).toBe("url");
    expect(normalizeMetadataFieldKey("page", "conferencePaper")).toBe("pages");
    expect(normalizeMetadataFieldKey("venue", "preprint")).toBe("repository");
    expect(normalizeMetadataFieldKey("journal", "conferencePaper")).toBe("proceedingsTitle");
    expect(normalizeMetadataFieldKey("conference", "conferencePaper")).toBe("conferenceName");
    expect(normalizeMetadataFieldKey("arxivId", "preprint")).toBe("archiveID");
    expect(normalizeMetadataFieldKey("authors", "journalArticle")).toBe("creators");
    expect(normalizeMetadataFieldKey("item_type", "preprint")).toBe("itemType");

    expect(coerceMetadataFieldValue(2025)).toBe("2025");
    expect(coerceMetadataFieldValue("  12  ")).toBe("12");
    expect(coerceMetadataFieldValue("")).toBeNull();
    expect(coerceMetadataFieldValue(Number.NaN)).toBeNull();
    expect(coerceMetadataFieldValue({ nested: true })).toBeNull();
  });

  it("parses First Last, Last Comma First, and single-name organization creators cleanly", () => {
    const c1 = parseCreatorName("Jane Q. Smith");
    const c2 = parseCreatorName("Doe, Alice");
    const c3 = parseCreatorName("OpenAI");
    expect(c1).toEqual({
      creatorType: "author",
      firstName: "Jane Q.",
      lastName: "Smith",
      fieldMode: 0,
    });
    expect(c2).toEqual({
      creatorType: "author",
      firstName: "Alice",
      lastName: "Doe",
      fieldMode: 0,
    });
    expect(c3).toEqual({
      creatorType: "author",
      lastName: "OpenAI",
      fieldMode: 1,
    });
    expect(formatCreatorsDisplay([c1!, c2!, c3!])).toBe("Jane Q. Smith, Alice Doe, OpenAI");
  });

  it("parses edit_note occurrenceIndex from numbers, numeric strings, and 'all'", () => {
    expect(parseEditNoteOccurrenceIndex("0")).toBe(0);
    expect(parseEditNoteOccurrenceIndex("2")).toBe(2);
    expect(parseEditNoteOccurrenceIndex(1)).toBe(1);
    expect(parseEditNoteOccurrenceIndex("all")).toBe("all");
    expect(parseEditNoteOccurrenceIndex("ALL")).toBe("all");
    expect(parseEditNoteOccurrenceIndex("-1")).toBeUndefined();
    expect(parseEditNoteOccurrenceIndex("abc")).toBeUndefined();
    expect(parseEditNoteOccurrenceIndex(undefined)).toBeUndefined();
  });

  it("resolves collection references by key, hierarchical path, and leaf name, and supports createIfMissing", () => {
    const cols = [
      { id: 1, key: "COL_ROOT", name: "Embodied AI" },
      { id: 2, key: "COL_VLA", name: "VLA", parentKey: "COL_ROOT" },
      { id: 3, key: "COL_GEN", name: "Generalizability", parentKey: "COL_VLA" },
      { id: 4, key: "COL_OTHER", name: "Generalizability" },
    ];

    // Hierarchical path disambiguates duplicate leaf names
    const existingRes = resolveCollectionReferences(
      ["Embodied AI / VLA / Generalizability", "Embodied AI > VLA", "Unknown Folder"],
      cols,
      { createIfMissing: false },
    );
    expect(existingRes.matched.map((m) => ({ key: m.key, path: m.path, isNew: m.isNew }))).toEqual([
      { key: "COL_GEN", path: "Embodied AI / VLA / Generalizability", isNew: false },
      { key: "COL_VLA", path: "Embodied AI / VLA", isNew: false },
    ]);
    expect(existingRes.unresolved).toEqual(["Unknown Folder"]);

    // createIfMissing stages nested new subcollections under existing parents without turning opaque keys into folders
    const createRes = resolveCollectionReferences(
      ["Embodied AI / VLA / Benchmarks", "Fresh Topic", "ABCD1234"],
      cols,
      { createIfMissing: true },
    );
    expect(createRes.matched).toEqual([
      {
        key: "new:COL_VLA:benchmarks",
        name: "Benchmarks",
        path: "Embodied AI / VLA / Benchmarks",
        parentKey: "COL_VLA",
        isNew: true,
      },
      {
        key: "new::fresh topic",
        name: "Fresh Topic",
        path: "Fresh Topic",
        isNew: true,
      },
    ]);
    expect(createRes.unresolved).toEqual(["ABCD1234"]);
  });

  it("preserves '/' inside collection names (e.g. 'Self/Un Supervised Learning'), walks deep hierarchies, creates multi-level nested chains without flat duplicates, and formats indented trees + descendants", () => {
    const cols = [
      { id: 1, key: "C_AI", name: "01 AI & ML Fundamentals", itemCount: 1 },
      { id: 2, key: "C_LP", name: "Learning Paradigms", parentKey: "C_AI", itemCount: 0 },
      { id: 3, key: "C_SU", name: "Self/Un Supervised Learning", parentKey: "C_LP", itemCount: 4 },
      { id: 4, key: "C_CL", name: "Continual Learning", parentKey: "C_LP", itemCount: 2 },
      { id: 5, key: "C_OT1", name: "Others", parentKey: "C_AI", itemCount: 3 },
      { id: 6, key: "C_LLM", name: "02 LLMs", itemCount: 5 },
      { id: 7, key: "C_OT2", name: "Others", parentKey: "C_LLM", itemCount: 1 },
    ];

    // 1. Exact full path with internal `/` inside leaf name resolves to EXISTING collection (NOT a new flat top-level folder!)
    const spacedRes = resolveCollectionReferences(
      ["01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning"],
      cols,
      { createIfMissing: true },
    );
    expect(spacedRes.matched).toEqual([
      {
        key: "C_SU",
        name: "Self/Un Supervised Learning",
        path: "01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning",
        parentKey: "C_LP",
        isNew: false,
      },
    ]);

    // 2. Unspaced path separators AND angle separators also resolve cleanly to the exact subcollection
    const unspacedRes = resolveCollectionReferences(
      [
        "01 AI & ML Fundamentals/Learning Paradigms/Self/Un Supervised Learning",
        "01 AI & ML Fundamentals > Learning Paradigms > Self/Un Supervised Learning",
        "Learning Paradigms / Self/Un Supervised Learning",
      ],
      cols,
      { createIfMissing: true },
    );
    expect(unspacedRes.matched).toHaveLength(1);
    expect(unspacedRes.matched[0]?.key).toBe("C_SU");
    expect(unspacedRes.matched[0]?.isNew).toBe(false);

    // 3. Paper import collection resolution NEVER creates a flat top-level `"01 AI & ML Fundamentals / ... / Self/Un Supervised Learning"`
    const importTargets = resolvePaperImportCollections(
      {
        collections: ["01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning"],
        title: "Contrastive Fusion Learning",
      },
      cols,
    );
    expect(importTargets).toEqual([
      {
        key: "C_SU",
        name: "Self/Un Supervised Learning",
        path: "01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning",
        parentKey: "C_LP",
        isNew: false,
      },
    ]);

    // 4. Creating a new child under a parent whose own name contains `/`, AND multi-level missing chains
    const nestedNew = resolveCollectionReferences(
      [
        "01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning / Contrastive",
        "01 AI & ML Fundamentals / New Group / Vision/Language",
        "03 Robotics / Manipulation",
      ],
      cols,
      { createIfMissing: true },
    );
    expect(nestedNew.matched).toEqual([
      {
        key: "new:C_SU:contrastive",
        name: "Contrastive",
        path: "01 AI & ML Fundamentals / Learning Paradigms / Self/Un Supervised Learning / Contrastive",
        parentKey: "C_SU",
        isNew: true,
      },
      {
        key: "new:C_AI:new group / vision/language",
        name: "Vision/Language",
        path: "01 AI & ML Fundamentals / New Group / Vision/Language",
        parentKey: "C_AI",
        createChain: ["New Group", "Vision/Language"],
        isNew: true,
      },
      {
        key: "new::03 robotics / manipulation",
        name: "Manipulation",
        path: "03 Robotics / Manipulation",
        createChain: ["03 Robotics", "Manipulation"],
        isNew: true,
      },
    ]);

    // 5. Descendant key expansion covers all nested children & grandchildren
    expect(getDescendantCollectionKeys("C_AI", cols).sort()).toEqual([
      "C_AI",
      "C_CL",
      "C_LP",
      "C_OT1",
      "C_SU",
    ]);

    // 6. Indented hierarchy tree renders parent-before-child with direct + recursive totals
    const tree = formatCollectionHierarchyTree(buildCollectionPaths(cols), 50);
    expect(tree.omittedCount).toBe(0);
    expect(tree.lines[0]).toBe("- 01 AI & ML Fundamentals [collectionKey: C_AI, 1 direct / 10 total]");
    expect(tree.lines[1]).toBe("  - Learning Paradigms [collectionKey: C_LP, 0 direct / 6 total]");
    expect(tree.lines[2]).toBe("    - Continual Learning [collectionKey: C_CL, 2 papers]");
    expect(tree.lines[3]).toBe("    - Self/Un Supervised Learning [collectionKey: C_SU, 4 papers]");
  });
});
