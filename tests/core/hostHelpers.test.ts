import { describe, expect, it } from "vitest";
import {
  clonePdfTextItems,
  getReaderPageInfo,
  getReaderPdfDocument,
  getReaderPdfViewerWindow,
  readPdfPageDimensions,
  type PdfJsPageProxyLike,
  type ZoteroReaderCompat,
} from "../../src/host/readerAccess";
import {
  formatZoteroError,
  isStaleTagForeignKeyError,
  isTransientSqliteError,
} from "../../src/host/zoteroDbHelpers";

describe("Zotero 7–10 reader accessor & DB error/tag-cache helpers", () => {
  it("resolves PDFViewerApplication and pdfDocument from Zotero 7/8 _internalReader._primaryView._iframeWindow", () => {
    const fakePdfDoc = {
      numPages: 12,
      getPage: async () => ({
        getViewport: () => ({ width: 612, height: 792 }),
        getTextContent: async () => ({ items: [] }),
      }),
    };
    const innerViewerWin = {
      wrappedJSObject: {
        PDFViewerApplication: {
          page: 4,
          pagesCount: 12,
          pdfDocument: fakePdfDoc,
        },
      },
    } as unknown as Window;

    const reader: ZoteroReaderCompat = {
      itemID: 1,
      _iframeWindow: {} as unknown as Window, // outer React shell has no PDFViewerApplication
      _internalReader: {
        _primaryView: {
          _iframeWindow: innerViewerWin,
        },
      },
    };

    expect(getReaderPdfViewerWindow(reader)).toBe(innerViewerWin);
    expect(getReaderPdfDocument(reader)).toBe(fakePdfDoc);
    expect(getReaderPageInfo(reader)).toEqual({ currentPage: 4, totalPages: 12 });
  });

  it("reads PDF page dimensions via page.view without failing when cross-compartment getViewport throws", () => {
    // Simulates Gecko Xray throwing `Permission denied to access property "scale"` if getViewport({scale:1}) is called
    const xrayPage: PdfJsPageProxyLike = {
      view: [0, 0, 612, 792],
      getViewport: () => {
        throw new Error('Permission denied to access property "scale"');
      },
      getTextContent: async () => ({ items: [] }),
    };

    expect(readPdfPageDimensions(xrayPage)).toEqual({
      width: 612,
      height: 792,
      viewBox: [0, 0, 612, 792],
    });

    // Also verifies clonePdfTextItems safely clones array-like / TypedArray transforms
    const cloned = clonePdfTextItems({
      0: { str: "FedConv", transform: new Float32Array([10, 0, 0, 10, 72, 650]), width: 42, height: 10, hasEOL: true },
      length: 1,
    });
    expect(cloned).toEqual([
      {
        str: "FedConv",
        transform: [10, 0, 0, 10, 72, 650],
        width: 42,
        height: 10,
        hasEOL: true,
      },
    ]);
  });

  it("extracts readable messages from Gecko SqliteError objects and detects stale itemTags FK errors", () => {
    const fkErr = new Error(
      "Error(s) encountered during statement execution: FOREIGN KEY constraint failed [QUERY: INSERT OR REPLACE INTO itemTags (itemID, tagID, type) VALUES (?, ?, ?)] [PARAMS: 13, 2, 0]",
    );
    expect(isStaleTagForeignKeyError(fkErr)).toBe(true);

    const diskIoErr = {
      errors: [{ result: 10, message: "disk I/O error" }],
      result: 2153971714,
      corruptionChecked: true,
    };
    const formatted = formatZoteroError(diskIoErr);
    expect(formatted).toContain("disk I/O error");
    expect(formatted).toContain("cloud-synced folder");
    expect(isTransientSqliteError(diskIoErr)).toBe(true);
    expect(isTransientSqliteError(new Error("database is locked"))).toBe(true);
    expect(isTransientSqliteError(fkErr)).toBe(false);
  });
});
