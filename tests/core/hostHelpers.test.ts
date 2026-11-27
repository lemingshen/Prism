import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApprovalProposal } from "../../src/core/types";
import { annotationManager } from "../../src/host/annotationManager";
import {
  jumpToCitationAndHighlight,
  projectPdfRectsToViewportBoxes,
} from "../../src/host/pdfJumpAndHighlight";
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
  eraseZoteroItemsPermanently,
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

describe("Zotero permanent item erasure & PDF annotation batch undo", () => {
  const originalZotero = (globalThis as { Zotero?: unknown }).Zotero;

  afterEach(() => {
    if (originalZotero === undefined) {
      delete (globalThis as { Zotero?: unknown }).Zotero;
    } else {
      (globalThis as { Zotero?: unknown }).Zotero = originalZotero;
    }
  });

  it("uses Zotero.Items.erase(ids) instead of non-existent Zotero.Items.eraseTx or trashing", async () => {
    const eraseMock = vi.fn(async () => {});
    const saveTxMock = vi.fn(async () => {});
    (globalThis as { Zotero?: unknown }).Zotero = {
      Items: {
        erase: eraseMock,
        get: () => ({ id: 45, deleted: false, saveTx: saveTxMock }),
      },
    };

    const erased = await eraseZoteroItemsPermanently([45, 46, 45, -1, 0]);
    expect(erased).toEqual([45, 46]);
    expect(eraseMock).toHaveBeenCalledTimes(1);
    expect(eraseMock).toHaveBeenCalledWith([45, 46]);
    expect(saveTxMock).not.toHaveBeenCalled();
  });

  it("falls back to per-item item.eraseTx() via getAsync when batch Zotero.Items.erase is absent", async () => {
    const itemEraseTx = vi.fn(async () => true);
    const saveTxMock = vi.fn(async () => {});
    (globalThis as { Zotero?: unknown }).Zotero = {
      Items: {
        getAsync: vi.fn(async (id: number) => ({
          id,
          deleted: false,
          eraseTx: itemEraseTx,
          saveTx: saveTxMock,
        })),
      },
    };

    const erased = await eraseZoteroItemsPermanently([71, 72]);
    expect(erased).toEqual([71, 72]);
    expect(itemEraseTx).toHaveBeenCalledTimes(2);
    expect(saveTxMock).not.toHaveBeenCalled();
  });

  it("permanently erases annotations (including trashed ones) and unsets them in open PDF readers on undo", async () => {
    const eraseMock = vi.fn(async () => {});
    const targetReaderUnset = vi.fn(async () => {});
    const otherReaderUnset = vi.fn(async () => {});

    const byKey = new Map<string, Record<string, unknown>>([
      [
        "1:ANNKEY1",
        {
          id: 101,
          key: "ANNKEY1",
          parentID: 500,
          parentKey: "PDFATT01",
          deleted: false,
          isAnnotation: () => true,
        },
      ],
      [
        "1:ANNKEY2",
        {
          id: 102,
          key: "ANNKEY2",
          parentID: 500,
          parentKey: "PDFATT01",
          deleted: true, // previously trashed item must STILL be permanently erased
          isAnnotation: () => true,
        },
      ],
    ]);

    const targetReader = {
      itemID: 500,
      annotationItemIDs: [101, 102, 999],
      unsetAnnotations: targetReaderUnset,
    };
    const otherReader = {
      itemID: 600,
      annotationItemIDs: [888],
      unsetAnnotations: otherReaderUnset,
    };

    (globalThis as { Zotero?: unknown }).Zotero = {
      Libraries: { userLibraryID: 1 },
      Items: {
        erase: eraseMock,
        getByLibraryAndKeyAsync: vi.fn(async (libId: number, key: string) => byKey.get(`${libId}:${key}`) ?? false),
        getAsync: vi.fn(async (id: number) => {
          // Simulate stale cross-device ID pointing to a regular paper item — must NOT be erased!
          if (id === 45) {
            return { id: 45, key: "REGULAR1", isAnnotation: () => false };
          }
          return false;
        }),
      },
      Reader: {
        _readers: [targetReader, otherReader],
      },
    };

    const committedProposal: ApprovalProposal = {
      id: "prop-undo-test-1",
      kind: "create_annotations",
      title: "Create 2 PDF Annotations",
      summary: "Test batch",
      status: "committed",
      items: [
        {
          id: "ann-1",
          itemKey: "PAPER001",
          attachmentKey: "PDFATT01",
          libraryID: 1,
          paperTitle: "Test Paper",
          annotationType: "highlight",
          color: "#ffd400",
          colorName: "Yellow",
          pageNumber: 1,
          pageIndex: 0,
          text: "First quote",
          rects: [[72, 600, 300, 615]],
          sortIndex: "00000|000000|00100",
          matchConfidence: 1,
          selected: true,
        },
      ],
      createdAnnotationIds: [45], // stale cross-device ID!
      createdAnnotationKeys: ["ANNKEY1", "ANNKEY2"],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const undone = await annotationManager.undoAnnotationProposal(
      committedProposal.id,
      committedProposal,
    );

    expect(undone?.status).toBe("undone");
    expect(undone?.error).toBeUndefined();
    expect(undone?.createdAnnotationIds).toEqual([]);
    expect(undone?.createdAnnotationKeys).toEqual([]);
    // Must erase the 2 real annotations resolved by key — NOT stale non-annotation ID 45!
    expect(eraseMock).toHaveBeenCalledTimes(1);
    expect(eraseMock).toHaveBeenCalledWith([101, 102]);
    // Must immediately unset those keys in the open reader for attachment 500, and leave other tabs untouched
    expect(targetReader.annotationItemIDs).toEqual([999]);
    expect(targetReaderUnset).toHaveBeenCalledWith(["ANNKEY1", "ANNKEY2"]);
    expect(otherReaderUnset).not.toHaveBeenCalled();
  });

  it("reports an error instead of falsely marking undone when created annotation references are missing", async () => {
    (globalThis as { Zotero?: unknown }).Zotero = {
      Libraries: { userLibraryID: 1 },
      Items: { erase: vi.fn(async () => {}) },
      Reader: { _readers: [] },
    };

    const missingRefsProposal: ApprovalProposal = {
      id: "prop-undo-missing-refs",
      kind: "create_annotations",
      title: "Create 1 PDF Annotation",
      summary: "Missing refs",
      status: "committed",
      items: [],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const res = await annotationManager.undoAnnotationProposal(
      missingRefsProposal.id,
      missingRefsProposal,
    );
    expect(res?.status).toBe("committed");
    expect(res?.error).toContain("No created annotation references");
  });
});

describe("Annotation Preview jump & PDF rect flash highlight", () => {
  const originalZotero = (globalThis as { Zotero?: unknown }).Zotero;

  afterEach(() => {
    if (originalZotero === undefined) {
      delete (globalThis as { Zotero?: unknown }).Zotero;
    } else {
      (globalThis as { Zotero?: unknown }).Zotero = originalZotero;
    }
  });

  it("projects PDF user-space rects into CSS pixel boxes using viewport conversion and viewBox fallback", () => {
    // 1. Viewport convertToViewportRectangle path (scale = 1.5x, page height 792)
    const viaViewport = projectPdfRectsToViewportBoxes(
      [[72, 600, 300, 616]],
      { width: 918, height: 1188 },
      [0, 0, 612, 792],
      {
        width: 918,
        height: 1188,
        convertToViewportRectangle: ([x1, y1, x2, y2]) => [
          x1! * 1.5,
          (792 - y2!) * 1.5,
          x2! * 1.5,
          (792 - y1!) * 1.5,
        ],
      },
    );
    expect(viaViewport).toEqual([
      {
        left: 108,
        top: 264,
        width: 342,
        height: 24,
      },
    ]);

    // 2. Fallback linear viewBox projection when viewport lacks convertToViewportRectangle
    const viaViewBox = projectPdfRectsToViewportBoxes(
      [[0, 396, 306, 792]],
      { width: 612, height: 792 },
      [0, 0, 612, 792],
      null,
    );
    expect(viaViewBox).toEqual([
      {
        left: 0,
        top: 0,
        width: 306,
        height: 396,
      },
    ]);
  });

  it("resolves Group Library papers, navigates using exact PDF position rects, skips closed tabs, and schedules cleanup on host window", async () => {
    const appended: Array<{ className: string; children: Array<{ className: string; style: Record<string, string>; textContent?: string }> }> = [];
    const scrollIntoViewMock = vi.fn();

    const makeEl = (tag: string) => {
      const node: {
        tagName: string;
        id: string;
        className: string;
        textContent: string;
        style: Record<string, string>;
        children: Array<typeof node>;
        appendChild: (child: typeof node) => typeof node;
        remove: () => void;
        scrollIntoView: () => void;
      } = {
        tagName: tag,
        id: "",
        className: "",
        textContent: "",
        style: {},
        children: [],
        appendChild(child) {
          this.children.push(child);
          return child;
        },
        remove: vi.fn(),
        scrollIntoView: scrollIntoViewMock,
      };
      return node;
    };

    const fakeDoc = {
      head: makeEl("head"),
      documentElement: makeEl("html"),
      getElementById: () => null,
      createElement: (tag: string) => makeEl(tag),
      querySelectorAll: () => [],
      querySelector: (selector: string) => (selector.includes('data-page-number="9"') ? fakePageEl : null),
    };

    const fakePageEl = {
      ownerDocument: fakeDoc,
      style: { position: "relative" } as Record<string, string>,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 612, height: 792 }),
      querySelector: (selector: string) => (selector === "canvas" ? {} : null),
      appendChild: (layer: { className: string; children: Array<{ className: string; style: Record<string, string>; textContent?: string }> }) => {
        appended.push(layer);
        return layer;
      },
      scrollIntoView: scrollIntoViewMock,
    };

    const iframeSetTimeout = vi.fn();
    const fakeViewerWin = {
      document: fakeDoc,
      getComputedStyle: () => ({ position: "relative" }),
      setTimeout: iframeSetTimeout,
      PDFViewerApplication: {
        page: 9,
        pagesCount: 12,
        pdfViewer: {
          _pages: Array.from({ length: 12 }, (_, idx) =>
            idx === 8
              ? {
                  pdfPage: { view: [0, 0, 612, 792] },
                  viewport: { width: 612, height: 792, viewBox: [0, 0, 612, 792] },
                }
              : {},
          ),
        },
      },
    };

    const openMock = vi.fn(async () => {});
    const closedNavigateMock = vi.fn(async () => {});
    const liveNavigateMock = vi.fn(async () => {});
    const hostTimers: Array<() => void> = [];
    const fakeHostWin = {
      setTimeout: vi.fn((cb: () => void) => {
        hostTimers.push(cb);
        return hostTimers.length;
      }),
    } as unknown as Window;

    (globalThis as { Zotero?: unknown }).Zotero = {
      Libraries: {
        userLibraryID: 1,
        getAll: () => [{ libraryID: 1 }, { libraryID: 2 }],
      },
      Items: {
        getByLibraryAndKeyAsync: vi.fn(async (libId: number, key: string) => {
          // Paper lives in Group Library 2 (not userLibraryID 1!)
          if (libId === 2 && key === "GRPATT09") {
            return {
              id: 900,
              key: "GRPATT09",
              deleted: false,
              isAttachment: () => true,
              isPDFAttachment: () => true,
              attachmentContentType: "application/pdf",
            };
          }
          return false;
        }),
        get: () => null,
      },
      Reader: {
        open: openMock,
        _readers: [
          {
            itemID: 900,
            _isTabClosed: true,
            navigate: closedNavigateMock,
          },
          {
            itemID: 900,
            _isTabClosed: false,
            navigate: liveNavigateMock,
            _internalReader: {
              _primaryView: {
                _iframeWindow: fakeViewerWin,
              },
            },
          },
        ],
      },
    };

    const ok = await jumpToCitationAndHighlight(fakeHostWin, {
      id: "ann-preview-1",
      itemKey: "GRPPAPER",
      attachmentKey: "GRPATT09",
      // Intentionally omit libraryID to prove Group Library fallback works!
      pageNumber: 9,
      pageIndex: 8,
      quoteSnippet: "attention-based supervised multimodal fusion approach",
      label: "p. 9",
      rects: [[72, 400, 420, 416]],
      highlightColor: "#5fb236",
      matchConfidence: 1,
    });

    expect(ok).toBe(true);
    expect(openMock).toHaveBeenCalledWith(900, {
      position: { pageIndex: 8, rects: [[72, 400, 420, 416]] },
    });
    expect(closedNavigateMock).not.toHaveBeenCalled();
    expect(liveNavigateMock).toHaveBeenCalledWith({
      position: { pageIndex: 8, rects: [[72, 400, 420, 416]] },
    });
    expect(appended).toHaveLength(1);
    const flashLayer = appended[0]!;
    const flashBox = flashLayer.children.find((c) => c.className === "prism-citation-flash-rect");
    const toast = flashLayer.children.find((c) => c.className === "prism-citation-page-toast");
    expect(flashBox?.style.background).toContain("95, 178, 54");
    expect(toast?.textContent).toBe("Preview · p. 9");
    expect(scrollIntoViewMock).toHaveBeenCalled();
    // Cleanup timer must run on hostWin, NOT iframeWin (Xray-safe)
    expect(iframeSetTimeout).not.toHaveBeenCalled();
    expect(hostTimers.length).toBeGreaterThanOrEqual(1);
  });
});

describe("Paper-scoped annotation search (manual + AI + embedded + Group Library)", () => {
  const originalZotero = (globalThis as { Zotero?: unknown }).Zotero;

  afterEach(() => {
    if (originalZotero === undefined) {
      delete (globalThis as { Zotero?: unknown }).Zotero;
    } else {
      (globalThis as { Zotero?: unknown }).Zotero = originalZotero;
    }
  });

  it("loads SQLite, attachment-cached, and live embedded annotations strictly for the opened Group Library paper", async () => {
    const paperItem = {
      id: 200,
      key: "GRP_PAPER",
      libraryID: 2,
      deleted: false,
      isRegularItem: () => true,
      isAttachment: () => false,
      getField: (f: string) => (f === "title" ? "Multimodal Fusion Paper" : ""),
      getCreators: () => [{ firstName: "Jane", lastName: "Doe" }],
      getCollections: () => [],
      getAttachments: () => [201],
    };

    const pdfAttachment = {
      id: 201,
      key: "GRP_PDF",
      libraryID: 2,
      parentKey: "GRP_PAPER",
      parentItem: paperItem,
      deleted: false,
      isAttachment: () => true,
      isPDFAttachment: () => true,
      attachmentContentType: "application/pdf",
      attachmentFilename: "fusion.pdf",
      getAnnotations: () => [
        // Source B: cached annotation on attachment (e.g. freshly created AI highlight)
        {
          id: 302,
          key: "AI_ANN_KEY",
          libraryID: 2,
          parentID: 201,
          deleted: false,
          isAnnotation: () => true,
          annotationType: "highlight",
          annotationColor: "#5fb236",
          annotationText: "AttnSense assigns weights dynamically",
          annotationComment: "AI-created baseline note",
          annotationPageLabel: "9",
          annotationSortIndex: "00008|000100|00200",
          annotationPosition: JSON.stringify({
            pageIndex: 8,
            rects: [[72, 410, 420, 426]],
          }),
          getTags: () => [{ tag: "baseline" }],
          dateModified: "2026-11-26T14:00:00Z",
        },
      ],
    };

    // Source A: SQLite manual annotation where `ann.parentItem` is NOT synchronously cached
    // AND `getTags()` throws UnloadedDataException — must NOT be silently dropped!
    const manualSqlAnn = {
      id: 301,
      key: "MANUAL_ANN_KEY",
      libraryID: 2,
      parentID: 201,
      parentItem: false,
      deleted: false,
      isAnnotation: () => true,
      annotationType: "highlight",
      annotationColor: "#ffd400",
      annotationText: "Manual highlight from page 2",
      annotationComment: "Important insight",
      annotationPageLabel: "2",
      annotationSortIndex: "00001|000050|00100",
      annotationPosition: JSON.stringify({
        pageIndex: 1,
        rects: [[60, 500, 350, 514]],
      }),
      getTags: () => {
        throw new Error("UnloadedDataException");
      },
      dateModified: "2026-11-25T10:00:00Z",
    };

    const itemsById = new Map<number, unknown>([
      [200, paperItem],
      [201, pdfAttachment],
      [301, manualSqlAnn],
    ]);

    (globalThis as { Zotero?: unknown }).Zotero = {
      Libraries: {
        userLibraryID: 1,
        getAll: () => [{ libraryID: 1 }, { libraryID: 2 }],
      },
      DB: {
        columnQueryAsync: vi.fn(async (_sql: string, params: unknown[]) => {
          // Only return annotations for parent attachment 201 (ignores other papers completely!)
          return params[0] === 201 ? [301] : [];
        }),
      },
      Items: {
        getByLibraryAndKeyAsync: vi.fn(async (libId: number, key: string) => {
          if (libId === 2 && key === "GRP_PAPER") return paperItem;
          if (libId === 2 && key === "GRP_PDF") return pdfAttachment;
          return false;
        }),
        getAsync: vi.fn(async (ids: number | number[]) => {
          if (Array.isArray(ids)) {
            return ids.map((id) => itemsById.get(id)).filter(Boolean);
          }
          return itemsById.get(ids) ?? false;
        }),
        get: (id: number) => itemsById.get(id) ?? false,
      },
      Reader: {
        _readers: [
          {
            itemID: 201,
            _internalReader: {
              _state: {
                annotations: [
                  // Duplicate of AI_ANN_KEY must be deduplicated
                  { id: "AI_ANN_KEY", type: "highlight", text: "dup", position: { pageIndex: 8 } },
                  // Source C: Embedded/read-only PDF annotation not in SQLite
                  {
                    id: "EMBEDDED_PDF_ANN",
                    type: "underline",
                    color: "#2ea8e5",
                    text: "Embedded annotation saved inside PDF",
                    comment: "From external PDF viewer",
                    sortIndex: "00004|000010|00050",
                    readOnly: true,
                    position: { pageIndex: 4, rects: [[80, 300, 400, 312]] },
                    tags: [{ name: "external" }],
                  },
                ],
              },
            },
          },
        ],
      },
    };

    const { results, tags } = await annotationManager.searchPaperAnnotations(undefined, {
      itemKey: "GRP_PAPER",
      limit: 500,
    });

    // All 3 annotations (manual SQLite + cached AI + live embedded) returned in page reading order!
    expect(results.map((r) => r.annotationKey)).toEqual([
      "MANUAL_ANN_KEY",
      "EMBEDDED_PDF_ANN",
      "AI_ANN_KEY",
    ]);
    expect(results[0]?.libraryID).toBe(2);
    expect(results[0]?.rects).toEqual([[60, 500, 350, 514]]);
    expect(results[1]?.isExternal).toBe(true);
    expect(results[2]?.rects).toEqual([[72, 410, 420, 426]]);
    expect(tags).toEqual(["baseline", "external"]);
  });
});
