import { describe, expect, it } from "vitest";
import {
  classifyDropSnapshot,
  classifyExternalFile,
  combineAnnotationTextAndComment,
  decodeFileUrlToLocalPath,
  deduplicateExternalFiles,
  deduplicateMediaAttachments,
  extractPageNumberFromText,
  isDuplicateSelection,
  isExternalFileDragTypes,
  isLikelyTextBytes,
  parseZoteroHtmlAnnotations,
  parseZoteroUriTargets,
  resolveAllowedDropEffect,
  shouldBlockLibraryTabSwitchDuringExternalFileDrag,
  stripOuterQuotes,
} from "../../src/core/dropParser";

describe("dropParser — Gecko dropEffect negotiation", () => {
  it("matches effectAllowed strictly so Gecko never silently cancels drops", () => {
    expect(resolveAllowedDropEffect(undefined)).toBe("copy");
    expect(resolveAllowedDropEffect("uninitialized")).toBe("copy");
    expect(resolveAllowedDropEffect("all")).toBe("copy");
    expect(resolveAllowedDropEffect("copy")).toBe("copy");
    expect(resolveAllowedDropEffect("copyMove")).toBe("copy");
    expect(resolveAllowedDropEffect("copyLink")).toBe("copy");
    // Critical Gecko fix: never assign "copy" when drag source only permits "move" or "link"
    expect(resolveAllowedDropEffect("move")).toBe("move");
    expect(resolveAllowedDropEffect("linkMove")).toBe("move");
    expect(resolveAllowedDropEffect("link")).toBe("link");
    expect(resolveAllowedDropEffect("none")).toBe("none");
  });
});

describe("dropParser — external PC file classification & file:// path decoding", () => {
  it("classifies images, PDFs, and text/code/data files even when File.type is empty", () => {
    expect(classifyExternalFile("figure1.png", "")).toEqual({
      category: "image",
      resolvedMime: "image/png",
    });
    expect(classifyExternalFile("photo.JPG", "application/octet-stream")).toEqual({
      category: "image",
      resolvedMime: "image/jpeg",
    });
    expect(classifyExternalFile("supplementary.pdf", "")).toEqual({
      category: "pdf",
      resolvedMime: "application/pdf",
    });
    expect(classifyExternalFile("notes.md", "")).toEqual({
      category: "text",
      resolvedMime: "text/markdown",
    });
    expect(classifyExternalFile("experiment.py", "")).toEqual({
      category: "text",
      resolvedMime: "text/x-python",
    });
    expect(classifyExternalFile("results.csv", "")).toEqual({
      category: "text",
      resolvedMime: "text/csv",
    });
    expect(classifyExternalFile("paper.tex", "")).toEqual({
      category: "text",
      resolvedMime: "application/x-tex",
    });
    expect(classifyExternalFile("refs.bib", "")).toEqual({
      category: "text",
      resolvedMime: "application/x-bibtex",
    });
    expect(classifyExternalFile("README", "")).toEqual({
      category: "text",
      resolvedMime: "text/plain",
    });
    expect(classifyExternalFile("archive.zip", "application/zip")).toEqual({
      category: "binary",
      resolvedMime: "application/zip",
    });
    expect(classifyExternalFile("metrics.xlsx", "")).toEqual({
      category: "binary",
      resolvedMime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    expect(classifyExternalFile("dataset.parquet", "")).toEqual({
      category: "binary",
      resolvedMime: "application/vnd.apache.parquet",
    });
    expect(classifyExternalFile("installer.exe", "application/octet-stream").category).toBe(
      "unsupported",
    );
    expect(isLikelyTextBytes(new TextEncoder().encode("x,y\n1.0,2.5\n"))).toBe(true);
    expect(isLikelyTextBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x14]))).toBe(false);
  });

  it("decodes macOS/Linux and Windows file:// URLs cleanly", () => {
    expect(decodeFileUrlToLocalPath("file:///Users/alice/My%20Paper%20(2024).pdf")).toBe(
      "/Users/alice/My Paper (2024).pdf",
    );
    expect(decodeFileUrlToLocalPath("file:///C:/Users/alice/cache/ABCD1234.png?12345")).toBe(
      "C:/Users/alice/cache/ABCD1234.png",
    );
    expect(decodeFileUrlToLocalPath("file://localhost/tmp/test.txt")).toBe("/tmp/test.txt");
    expect(decodeFileUrlToLocalPath("https://example.com/a.pdf")).toBeNull();
  });
});

describe("dropParser — Zotero Reader HTML data-annotation parsing", () => {
  it("parses highlighted annotations dragged from Zotero Reader (URL-encoded JSON)", () => {
    const annJson = encodeURIComponent(
      JSON.stringify({
        attachmentURI: "http://zotero.org/users/123/items/ATT12345",
        annotationKey: "HIGH9999",
        color: "#ffd400",
        pageLabel: "4",
        position: { pageIndex: 3, rects: [[72, 600, 320, 615]] },
      }),
    );
    const html = `<p><span class="highlight" data-annotation="${annJson}">“Federated learning enables collaborative training.”</span> <span class="citation" data-citation="%7B%7D">(Shen et al., 2024, p. 4)</span></p>`;

    const parsed = parseZoteroHtmlAnnotations(html);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      annotationKey: "HIGH9999",
      attachmentKey: "ATT12345",
      annotationType: "highlight",
      text: "Federated learning enables collaborative training.",
      pageLabel: "4",
      pageIndex: 3,
      rects: [[72, 600, 320, 615]],
    });
  });

  it("parses selected area/image annotations dragged from Zotero Reader (<img data-annotation>)", () => {
    const annJson = encodeURIComponent(
      JSON.stringify({
        attachmentURI: "http://zotero.org/users/123/items/ATT12345",
        annotationKey: "AREA5555",
        pageLabel: "2",
        position: { pageIndex: 1, rects: [[40, 300, 290, 520]] },
      }),
    );
    const html = `<p><img data-annotation="${annJson}" data-attachment-key="ATT12345" src="file:///Users/alice/Zotero/cache/library/AREA5555.png" /></p>`;

    const parsed = parseZoteroHtmlAnnotations(html);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      annotationKey: "AREA5555",
      attachmentKey: "ATT12345",
      annotationType: "image",
      pageLabel: "2",
      pageIndex: 1,
      imageFilePath: "/Users/alice/Zotero/cache/library/AREA5555.png",
    });
  });

  it("parses added free-text annotations (`type: 'text'`) and HTML-entity-encoded attributes", () => {
    const rawJson = JSON.stringify({
      attachmentURI: "http://zotero.org/users/123/items/ATT12345",
      annotationKey: "TEXT7777",
      type: "text",
      text: "",
      comment: "Check equation 3 assumption here",
      pageLabel: "6",
      position: { pageIndex: 5, rects: [[100, 400, 250, 420]] },
    }).replace(/"/g, "&quot;");
    const html = `<p><span data-annotation="${rawJson}"></span></p>`;

    const parsed = parseZoteroHtmlAnnotations(html);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.annotationType).toBe("text");
    expect(parsed[0]?.annotationKey).toBe("TEXT7777");
    expect(combineAnnotationTextAndComment(parsed[0]?.text, parsed[0]?.comment)).toBe(
      "Check equation 3 assumption here",
    );
  });

  it("combines annotation text and comment without falling into empty-string nullish bug", () => {
    expect(combineAnnotationTextAndComment("", "Added free text on page 3")).toBe(
      "Added free text on page 3",
    );
    expect(combineAnnotationTextAndComment("   ", "Sticky note body")).toBe("Sticky note body");
    expect(combineAnnotationTextAndComment("Exact quote", "Important insight")).toBe(
      "Exact quote\n[Note: Important insight]",
    );
    expect(combineAnnotationTextAndComment("Same text", "Same text")).toBe("Same text");
    expect(stripOuterQuotes("“Quoted sentence”")).toBe("Quoted sentence");
  });
});

describe("dropParser — zotero:// URI target resolution & full snapshot classification", () => {
  it("prioritizes ?annotation=KEY over parent attachment items/ATTKEY in zotero://open-pdf links", () => {
    const targets = parseZoteroUriTargets(
      "zotero://open-pdf/library/items/ATT12345?page=7&annotation=ANN98765\nzotero://select/library/items/PAPER111\nzotero://select/groups/42/collections/COL22222",
    );
    expect(targets.annotationKeys).toEqual(["ANN98765"]);
    expect(targets.itemKeys).toEqual(["PAPER111"]);
    expect(targets.collectionKeys).toEqual(["COL22222"]);
    expect(targets.pageHint).toBe(7);
  });

  it("classifies selected PDF text drag with automatic page number extraction", () => {
    const res = classifyDropSnapshot({
      types: ["text/plain"],
      dataByType: {
        "text/plain": "“Convolutional compression reduces model size” (Shen et al., 2024, p. 5)",
      },
    });
    expect(res.hasActionablePayload).toBe(true);
    expect(res.plainText).toEqual({
      text: "“Convolutional compression reduces model size” (Shen et al., 2024, p. 5)",
      pageNumber: 5,
    });
    expect(extractPageNumberFromText("see discussion on p. 11")).toBe(11);
  });

  it("classifies Gecko application/x-moz-file external file drops cleanly", () => {
    const res = classifyDropSnapshot({
      types: ["application/x-moz-file", "text/uri-list"],
      dataByType: {
        "text/uri-list": "file:///Users/alice/report.pdf",
      },
      mozFilePaths: ["/Users/alice/report.pdf"],
      hasBrowserFiles: false,
    });
    expect(res.hasActionablePayload).toBe(true);
    expect(res.localFilePaths).toEqual(["/Users/alice/report.pdf"]);
  });

  it("classifies Zotero custom MIME annotation payloads (zotero/annotations, application/x-zotero-annotations)", () => {
    const res = classifyDropSnapshot({
      types: ["application/x-zotero-annotations", "text/plain"],
      dataByType: {
        "application/x-zotero-annotations": JSON.stringify([{ key: "ANN12345", type: "highlight" }]),
        "text/plain": "Some highlighted passage",
      },
    });
    expect(res.hasActionablePayload).toBe(true);
    expect(res.zoteroPayloads).toHaveLength(1);
    expect(res.zoteroPayloads[0]?.mimeType).toBe("application/x-zotero-annotations");
    expect(res.plainText).toBeUndefined();
  });

  it("reports hasActionablePayload=false on empty cross-principal drops so host fallback can trigger", () => {
    const res = classifyDropSnapshot({
      types: [],
      dataByType: {},
      hasBrowserFiles: false,
    });
    expect(res.hasActionablePayload).toBe(false);
  });
});

describe("dropParser — duplicate draft attachment prevention", () => {
  it("deduplicates repeated highlighted annotations and selections by key or normalized text + page", () => {
    const existing = [
      { key: "ANN12345", text: "Federated learning enables collaborative training.", pageNumber: 3 },
    ];
    // Exact same highlight dragged again
    expect(
      isDuplicateSelection(existing, {
        text: "Federated   learning\nenables collaborative training.",
        pageNumber: 3,
      }),
    ).toBe(true);
    // Same annotation key dragged again
    expect(
      isDuplicateSelection(existing, {
        key: "ann12345",
        text: "Different formatted string",
        pageNumber: 3,
      }),
    ).toBe(true);
    // Same text on a different page is NOT a duplicate
    expect(
      isDuplicateSelection(existing, {
        text: "Federated learning enables collaborative training.",
        pageNumber: 7,
      }),
    ).toBe(false);
  });

  it("deduplicates repeated cropped area images and external files", () => {
    const existingImgs: Array<{
      mimeType: string;
      dataBase64: string;
      byteSize: number;
      pdfCropRef?: {
        attachmentKey: string;
        pageIndex: number;
        rect: [number, number, number, number];
      };
    }> = [
      {
        mimeType: "image/png",
        dataBase64: "AAAA",
        byteSize: 3,
        pdfCropRef: { attachmentKey: "ATT1", pageIndex: 1, rect: [10, 20, 100, 200] },
      },
    ];
    expect(
      deduplicateMediaAttachments(existingImgs, [
        { mimeType: "image/png", dataBase64: "AAAA", byteSize: 3 },
        { mimeType: "image/png", dataBase64: "BBBB", byteSize: 3 },
      ]),
    ).toHaveLength(1);

    const existingFiles = [
      { kind: "pdf" as const, name: "Notes.pdf", byteSize: 1024, dataBase64: "JVBERi0=" },
    ];
    expect(
      deduplicateExternalFiles(existingFiles, [
        { kind: "pdf" as const, name: "notes.pdf", byteSize: 1024, dataBase64: "JVBERi0=" },
        { kind: "text" as const, name: "readme.md", byteSize: 40, textContent: "# Hi" },
      ]),
    ).toHaveLength(1);
  });

  it("blocks Zotero's auto-switch to Library tab ONLY during external file drags when Prism Reader sidebar is open", () => {
    expect(isExternalFileDragTypes(["Files", "application/x-moz-file"])).toBe(true);
    expect(isExternalFileDragTypes(["zotero/item", "Files"])).toBe(false);
    expect(isExternalFileDragTypes(["text/plain", "text/html"])).toBe(false);

    // Dragging external file while on Reader tab with Prism open -> stay on Reader tab!
    expect(
      shouldBlockLibraryTabSwitchDuringExternalFileDrag({
        targetTabId: "zotero-pane",
        currentTabType: "reader",
        isPrismReaderOpen: true,
        isExternalFileDragActive: true,
        isHoveringTabBar: false,
      }),
    ).toBe(true);

    // Deliberately hovering the Library tab in the top tab bar -> allow switching!
    expect(
      shouldBlockLibraryTabSwitchDuringExternalFileDrag({
        targetTabId: "zotero-pane",
        currentTabType: "reader",
        isPrismReaderOpen: true,
        isExternalFileDragActive: true,
        isHoveringTabBar: true,
      }),
    ).toBe(false);

    // Prism sidebar is closed -> preserve normal Zotero behavior!
    expect(
      shouldBlockLibraryTabSwitchDuringExternalFileDrag({
        targetTabId: "zotero-pane",
        currentTabType: "reader",
        isPrismReaderOpen: false,
        isExternalFileDragActive: true,
        isHoveringTabBar: false,
      }),
    ).toBe(false);

    // Not an external file drag (normal click on Library tab) -> allow switching!
    expect(
      shouldBlockLibraryTabSwitchDuringExternalFileDrag({
        targetTabId: "zotero-pane",
        currentTabType: "reader",
        isPrismReaderOpen: true,
        isExternalFileDragActive: false,
        isHoveringTabBar: false,
      }),
    ).toBe(false);
  });
});

