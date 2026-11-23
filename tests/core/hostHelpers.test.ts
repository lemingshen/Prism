import { describe, expect, it } from "vitest";
import {
  getReaderPageInfo,
  getReaderPdfDocument,
  getReaderPdfViewerWindow,
  type ZoteroReaderCompat,
} from "../../src/host/readerAccess";
import {
  formatZoteroError,
  isStaleTagForeignKeyError,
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
  });
});
