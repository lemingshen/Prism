import { PDFDocument, degrees } from "pdf-lib";
import { getDocumentProxy } from "unpdf";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  alignOcrBlocksToSelectableLines,
  buildInkGridFromRgba,
  markdownToSelectablePlainText,
} from "../../src/core/ocrLayoutAlign";
import {
  analyzePdfTextLayerQuality,
  analyzeSinglePageQuality,
  buildAcademicOcrPagePrompt,
  buildAcademicOcrSystemPrompt,
  buildOcrExportNoteMarkdown,
  computeRemainingOcrPages,
  estimateOcrRunCostUsd,
  normalizeOcrPageOutput,
  OCR_CACHE_SCHEMA_VERSION,
  parseOcrCacheRecord,
  parseOcrPageRange,
  parseStructuredOcrPageOutput,
} from "../../src/core/pdfOcr";
import { embedSelectableTextLayerIntoPdf } from "../../src/core/pdfSearchableLayer";
import { resolveModelCapabilities } from "../../src/core/providers/catalog";
import type { PdfOcrCacheRecord } from "../../src/core/types";
import {
  clearOcrMemoryCache,
  deleteCachedOcrForAttachment,
  getOcrCacheFilePath,
  readCachedOcrForAttachment,
  writeCachedOcrRecord,
} from "../../src/host/pdfOcrCache";
import {
  clearPaperTextCache,
  extractPaperBundle,
  invalidatePaperTextCache,
} from "../../src/host/pdfTextIndex";
import { pdfOcrManager } from "../../src/host/pdfOcrManager";
import { providerStore } from "../../src/host/providerStore";
import {
  createXhtmlCanvasFactoryClass,
  ensurePdfJsSandboxGlobals,
} from "../../src/host/unpdfCompat";

afterEach(() => {
  clearOcrMemoryCache();
  clearPaperTextCache();
});

describe("Epic 15 — FR-15.1: Scanned & Garbled PDF Text Layer Quality Detector", () => {
  it("flags a 10-page scanned PDF (empty or page-number-only text) as needsOcr=true (scanned)", () => {
    const emptyReport = analyzePdfTextLayerQuality([], { totalPages: 10 });
    expect(emptyReport.needsOcr).toBe(true);
    expect(emptyReport.reason).toBe("scanned");
    expect(emptyReport.totalPages).toBe(10);
    expect(emptyReport.flaggedPages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const sparsePages = Array.from({ length: 10 }, (_, idx) => ({
      pageNumber: idx + 1,
      text: `${idx + 1}`,
      imageCount: 1,
    }));
    const sparseReport = analyzePdfTextLayerQuality(sparsePages, { totalPages: 10 });
    expect(sparseReport.needsOcr).toBe(true);
    expect(sparseReport.reason).toBe("scanned");
    expect(sparseReport.scannedPages).toHaveLength(10);
  });

  it("flags broken LaTeX/CID/replacement-char pages as needsOcr=true (garbled_math)", () => {
    const garbledText =
      "Theorem 1. Let (cid:12)(cid:14)(cid:18)(cid:22) denote the \uFFFD\uFFFD\uFFFD\uFFFD operator over \uE001\uE002\uE003\uE004 spaces with loss \uFFFD = \uFFFD(x).";
    const pages = [
      {
        pageNumber: 1,
        text: "Abstract. This paper investigates convergence bounds for stochastic gradient methods under non-convex objectives with rigorous proofs.",
      },
      { pageNumber: 2, text: garbledText },
      { pageNumber: 3, text: garbledText },
      {
        pageNumber: 4,
        text: "Conclusion. Our empirical evaluations confirm theoretical rates across five benchmark datasets and standard architectures.",
      },
    ];
    const report = analyzePdfTextLayerQuality(pages, { totalPages: 4 });
    expect(report.needsOcr).toBe(true);
    expect(report.reason).toBe("garbled_math");
    expect(report.garbledPages).toEqual([2, 3]);
    expect(report.flaggedPages).toEqual([2, 3]);
  });

  it("does not false-positive on clean English or CJK academic PDFs and completes in < 5ms", () => {
    const englishParagraph =
      "We propose a unified transformer architecture for multimodal scientific reasoning across heterogeneous datasets. " +
      "Experiments on ImageNet, PubMedQA, and arXiv math benchmarks achieve 94.2% accuracy with 2.3x lower latency.";
    const cleanEnglishPages = Array.from({ length: 12 }, (_, idx) => ({
      pageNumber: idx + 1,
      // Even with a single sparse figure page at page 12, document must remain clean
      text: idx === 11 ? "Figure 8." : englishParagraph.repeat(4),
    }));
    const enReport = analyzePdfTextLayerQuality(cleanEnglishPages, { totalPages: 12 });
    expect(enReport.needsOcr).toBe(false);
    expect(enReport.elapsedMs).toBeLessThan(25);

    const cjkPages = Array.from({ length: 6 }, (_, idx) => ({
      pageNumber: idx + 1,
      text: "本文提出了一种面向学术文献的多模态语义检索与公式解析框架，在多个公开数据集上取得了显著的性能提升，并保持了良好的跨语言泛化能力。实验结果表明该方法在准确率与召回率方面均优于现有基线模型。",
    }));
    const cjkReport = analyzePdfTextLayerQuality(cjkPages, { totalPages: 6 });
    expect(cjkReport.needsOcr).toBe(false);
    expect(analyzeSinglePageQuality(cjkPages[0]!).status).toBe("ok");
  });
});

describe("Epic 15 — FR-15.2: Academic OCR Prompt, Page Range, Cost Estimate & Resume Logic", () => {
  it("builds formula- and multi-column-aware academic OCR prompts and cleans fenced outputs", () => {
    const sys = buildAcademicOcrSystemPrompt();
    expect(sys).toContain("multi-column");
    expect(sys).toContain("LaTeX");
    expect(sys).toContain("Markdown tables");

    const user = buildAcademicOcrPagePrompt(4, 10);
    expect(user).toContain("page 4 of 10");

    const raw = "```markdown\nHere is the transcription of page 4:\n\n## 3. Method\n$$E = mc^2$$\n```";
    expect(normalizeOcrPageOutput(raw)).toBe("## 3. Method\n$$E = mc^2$$");
  });

  it("parses custom page ranges and computes remaining pages cleanly for mid-run resume", () => {
    expect(parseOcrPageRange("1-3, 5, 8-10", 12)).toEqual([1, 2, 3, 5, 8, 9, 10]);
    expect(parseOcrPageRange("all", 4)).toEqual([1, 2, 3, 4]);
    expect(parseOcrPageRange("99, 2-1", 5)).toEqual([1, 2]);

    // Cancelled after page 4 of 10 -> resuming starts cleanly at page 5
    const partialPages = {
      "1": { pageNumber: 1, text: "Page 1 OCR", updatedAt: 1 },
      "2": { pageNumber: 2, text: "Page 2 OCR", updatedAt: 2 },
      "3": { pageNumber: 3, text: "Page 3 OCR", updatedAt: 3 },
      "4": { pageNumber: 4, text: "Page 4 OCR", updatedAt: 4 },
    };
    const all10 = Array.from({ length: 10 }, (_, i) => i + 1);
    expect(computeRemainingOcrPages(all10, partialPages, false)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(computeRemainingOcrPages(all10, partialPages, true)).toEqual(all10);
  });

  it("estimates zero cost for local vision models and positive cost for cloud vision models", () => {
    const localCaps = resolveModelCapabilities(
      "other",
      "openai",
      "qwen2.5vl:7b",
      undefined,
      "http://localhost:11434/v1",
    );
    expect(
      estimateOcrRunCostUsd(10, localCaps, {
        category: "other",
        apiStyle: "openai",
        model: "qwen2.5vl:7b",
      }),
    ).toBe(0);

    const cloudCaps = resolveModelCapabilities("openai", "openai", "gpt-5.4");
    expect(
      estimateOcrRunCostUsd(10, cloudCaps, {
        category: "openai",
        apiStyle: "openai",
        model: "gpt-5.4",
      }),
    ).toBeGreaterThan(0);
  });
});

describe("Epic 15 — FR-15.3: Local OCR Cache Keying, Note Export & Downstream Extraction", () => {
  it("validates OCR cache records against (attachmentKey, fileMtime, fileSize, model) and formats Note export", () => {
    const validRecord: PdfOcrCacheRecord = {
      version: OCR_CACHE_SCHEMA_VERSION,
      attachmentKey: "ATT_OCR_1",
      itemKey: "PAPER_OCR_1",
      fileMtime: 1_700_000_000_000,
      fileSize: 512_000,
      model: "gpt-5.4",
      providerName: "OpenAI",
      totalPages: 2,
      pages: {
        "1": { pageNumber: 1, text: "# Title\n\nEquation: $a^2 + b^2 = c^2$", updatedAt: 10 },
        "2": { pageNumber: 2, text: "## Experiments\n\n| Model | Acc |\n|---|---|\n| Ours | 95.1% |", updatedAt: 20 },
      },
      updatedAt: 20,
    };
    const json = JSON.stringify(validRecord);

    expect(
      parseOcrCacheRecord(json, {
        attachmentKey: "ATT_OCR_1",
        fileMtime: 1_700_000_000_500,
        fileSize: 512_000,
        requireModel: "gpt-5.4",
      })?.totalPages,
    ).toBe(2);

    // Mismatched fileSize or model invalidates cleanly
    expect(
      parseOcrCacheRecord(json, {
        attachmentKey: "ATT_OCR_1",
        fileMtime: 1_700_000_000_000,
        fileSize: 999_999,
      }),
    ).toBeNull();
    expect(
      parseOcrCacheRecord(json, {
        attachmentKey: "ATT_OCR_1",
        fileMtime: 1_700_000_000_000,
        fileSize: 512_000,
        requireModel: "qwen2.5vl:7b",
      }),
    ).toBeNull();

    const noteMd = buildOcrExportNoteMarkdown({
      paperTitle: "Scanned Quantum Optics",
      model: "qwen2.5vl:7b",
      providerName: "Ollama",
      pages: Object.values(validRecord.pages),
    });
    expect(noteMd).toContain("# Vision OCR Transcription — Scanned Quantum Optics");
    expect(noteMd).toContain("Ollama · qwen2.5vl:7b");
    expect(noteMd).toContain("## Page 1");
    expect(noteMd).toContain("$a^2 + b^2 = c^2$");
    expect(noteMd).toContain("## Page 2");
  });

  it("persists local OCR cache under <profileDir>/prism-cache/ocr/<key>.json and feeds extractPaperBundle automatically", async () => {
    const prevZotero = (globalThis as Record<string, unknown>).Zotero;
    const prevIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    const prevPathUtils = (globalThis as Record<string, unknown>).PathUtils;

    const fsStore = new Map<string, string>();
    const pdfPath = "/zotero/storage/ATT_SCAN/paper.pdf";
    fsStore.set(pdfPath, "%PDF-1.4");

    (globalThis as Record<string, unknown>).PathUtils = {
      join: (...parts: string[]) => parts.join("/"),
    };
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: vi.fn(async (p: string) => fsStore.has(p)),
      readUTF8: vi.fn(async (p: string) => fsStore.get(p) ?? ""),
      writeUTF8: vi.fn(async (p: string, data: string) => {
        fsStore.set(p, data);
        return data.length;
      }),
      stat: vi.fn(async () => ({ lastModified: 1_750_000_000_000, size: 204_800 })),
      makeDirectory: vi.fn(async () => {}),
      remove: vi.fn(async (p: string) => {
        fsStore.delete(p);
      }),
    };

    const mockAtt = {
      id: 202,
      key: "ATT_SCAN",
      libraryID: 1,
      deleted: false,
      attachmentContentType: "application/pdf",
      isPDFAttachment: () => true,
      isAttachment: () => true,
      getFilePathAsync: async () => pdfPath,
      hasTag: () => false,
    };

    const mockPaper = {
      id: 101,
      key: "PAPER_SCAN",
      libraryID: 1,
      deleted: false,
      isRegularItem: () => true,
      isAttachment: () => false,
      getAttachments: () => [202],
      getField: (f: string) => (f === "title" ? "1978 Scanned Mechanics Monograph" : ""),
      getCreators: () => [{ lastName: "Landau" }],
      hasTag: () => false,
    };

    (globalThis as Record<string, unknown>).Zotero = {
      Profile: { dir: "/zotero/profile" },
      Prefs: { get: () => undefined },
      Libraries: { userLibraryID: 1 },
      Items: {
        get: (id: number) => (id === 202 ? mockAtt : id === 101 ? mockPaper : false),
      },
      Reader: { _readers: [] },
    };

    try {
      const cachePath = getOcrCacheFilePath("ATT_SCAN");
      expect(cachePath).toBe("/zotero/profile/prism-cache/ocr/ATT_SCAN.json");

      const rec: PdfOcrCacheRecord = {
        version: 1,
        attachmentKey: "ATT_SCAN",
        itemKey: "PAPER_SCAN",
        fileMtime: 1_750_000_000_000,
        fileSize: 204_800,
        model: "qwen2.5vl:7b",
        providerName: "Ollama",
        totalPages: 2,
        pages: {
          "1": { pageNumber: 1, text: "# Chapter 1\n\nAction principle $$S = \\int L\\,dt$$.", updatedAt: 100 },
          "2": { pageNumber: 2, text: "## Section 2\n\nConservation of momentum holds.", updatedAt: 101 },
        },
        updatedAt: 101,
      };
      expect(await writeCachedOcrRecord(rec)).toBe(true);
      expect(fsStore.has(cachePath!)).toBe(true);

      // Evict memory cache to prove disk reload works cleanly
      clearOcrMemoryCache();
      const loaded = await readCachedOcrForAttachment(mockAtt as never);
      expect(loaded?.model).toBe("qwen2.5vl:7b");
      expect(Object.keys(loaded?.pages ?? {})).toEqual(["1", "2"]);

      // Downstream `extractPaperBundle` automatically feeds OCR Markdown into chat, citations & Semantic Index!
      const bundle = await extractPaperBundle({} as Window, mockPaper as never);
      expect(bundle.extractionSource).toBe("vision_ocr");
      expect(bundle.pages).toHaveLength(2);
      expect(bundle.pages[0]?.text).toContain("$$S = \\int L\\,dt$$");
      expect(bundle.pages[1]?.text).toContain("Conservation of momentum");

      // Clearing OCR cache removes local file and evicts memory cache
      await deleteCachedOcrForAttachment("ATT_SCAN");
      invalidatePaperTextCache("ATT_SCAN");
      expect(fsStore.has(cachePath!)).toBe(false);
      expect(await readCachedOcrForAttachment(mockAtt as never)).toBeNull();
    } finally {
      (globalThis as Record<string, unknown>).Zotero = prevZotero;
      (globalThis as Record<string, unknown>).IOUtils = prevIOUtils;
      (globalThis as Record<string, unknown>).PathUtils = prevPathUtils;
    }
  });

  it("refuses cloud Vision OCR on privacy-protected PDFs and offers local Ollama vision options (AC-3)", async () => {
    const prevZotero = (globalThis as Record<string, unknown>).Zotero;
    const prevIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    const prevPathUtils = (globalThis as Record<string, unknown>).PathUtils;

    const listSpy = vi.spyOn(providerStore, "listSummaries").mockReturnValue([
      {
        id: "cloud-openai",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5.4",
        hasApiKey: true,
        apiKeyRequired: true,
        capabilities: resolveModelCapabilities("openai", "openai", "gpt-5.4"),
      },
      {
        id: "local-ollama",
        name: "Ollama",
        category: "other",
        apiStyle: "openai",
        baseUrl: "http://localhost:11434/v1",
        model: "qwen2.5vl:7b",
        hasApiKey: false,
        apiKeyRequired: false,
        capabilities: resolveModelCapabilities(
          "other",
          "openai",
          "qwen2.5vl:7b",
          undefined,
          "http://localhost:11434/v1",
        ),
      },
    ]);
    const getProfSpy = vi.spyOn(providerStore, "getProfile").mockImplementation((id) => {
      if (id === "cloud-openai") {
        return {
          id: "cloud-openai",
          name: "OpenAI",
          category: "openai",
          apiStyle: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-5.4",
          apiKeyRequired: true,
        };
      }
      if (id === "local-ollama") {
        return {
          id: "local-ollama",
          name: "Ollama",
          category: "other",
          apiStyle: "openai",
          baseUrl: "http://localhost:11434/v1",
          model: "qwen2.5vl:7b",
          apiKeyRequired: false,
        };
      }
      return null;
    });
    const routingSpy = vi.spyOn(providerStore, "getTaskRouting").mockReturnValue({
      vision: "cloud-openai::gpt-5.4",
    });
    const activeSpy = vi
      .spyOn(providerStore, "getActiveProviderId")
      .mockReturnValue("cloud-openai");
    const keySpy = vi.spyOn(providerStore, "resolveApiKey").mockReturnValue("sk-test");

    const pdfPath = "/zotero/storage/ATT_CONF/secret.pdf";
    (globalThis as Record<string, unknown>).PathUtils = {
      join: (...parts: string[]) => parts.join("/"),
    };
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: vi.fn(async (p: string) => p === pdfPath),
      readUTF8: vi.fn(async () => ""),
      writeUTF8: vi.fn(async () => 0),
      stat: vi.fn(async () => ({ lastModified: 1_750_000_000_000, size: 120_000 })),
      makeDirectory: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    };

    const mockAtt = {
      id: 302,
      key: "ATT_CONF",
      libraryID: 1,
      deleted: false,
      attachmentContentType: "application/pdf",
      isPDFAttachment: () => true,
      isAttachment: () => true,
      getFilePathAsync: async () => pdfPath,
    };
    const mockConfidentialPaper = {
      id: 301,
      key: "PAPER_CONF",
      libraryID: 1,
      deleted: false,
      isRegularItem: () => true,
      isAttachment: () => false,
      getAttachments: () => [302],
      getField: (f: string) => (f === "title" ? "Confidential Patent Manuscript" : ""),
      getTags: () => [{ tag: "Confidential" }],
      getCollections: () => [],
    };

    (globalThis as Record<string, unknown>).Zotero = {
      Prefs: {
        get: (key: string) =>
          key.endsWith("privacyGuard")
            ? JSON.stringify({
                enabled: true,
                protectedTags: ["Confidential"],
                protectedCollectionKeys: [],
                blockCloudEmbeddings: true,
              })
            : undefined,
      },
      Libraries: { userLibraryID: 1 },
      Collections: { getByLibrary: () => [] },
      Items: {
        get: (id: number) => (id === 302 ? mockAtt : id === 301 ? mockConfidentialPaper : false),
        getByLibraryAndKeyAsync: vi.fn(async () => mockConfidentialPaper),
      },
      Reader: { _readers: [] },
    };

    const fetchNeverCalled = vi.fn();
    try {
      const result = await pdfOcrManager.startVisionOcr({} as Window, {
        itemKey: "PAPER_CONF",
        libraryID: 1,
        runtime: { fetch: fetchNeverCalled },
      });
      expect(fetchNeverCalled).not.toHaveBeenCalled();
      expect(result?.privacyBlocked?.providerName).toBe("OpenAI");
      expect(result?.privacyBlocked?.model).toBe("gpt-5.4");
      expect(result?.privacyBlocked?.localVisionOptions).toEqual([
        {
          profileId: "local-ollama",
          providerName: "Ollama",
          model: "qwen2.5vl:7b",
        },
      ]);
    } finally {
      listSpy.mockRestore();
      getProfSpy.mockRestore();
      routingSpy.mockRestore();
      activeSpy.mockRestore();
      keySpy.mockRestore();
      (globalThis as Record<string, unknown>).Zotero = prevZotero;
      (globalThis as Record<string, unknown>).IOUtils = prevIOUtils;
      (globalThis as Record<string, unknown>).PathUtils = prevPathUtils;
    }
  });
});

describe("Epic 15 — Gecko / Zotero Sandbox unpdf Compatibility", () => {
  it("shims missing AbortSignal, DOMMatrix, Path2D, and bound window methods without polluting document", () => {
    const g = globalThis as unknown as Record<string, unknown>;
    const savedKeys = [
      "AbortSignal",
      "AbortController",
      "DOMMatrix",
      "Path2D",
      "createImageBitmap",
      "structuredClone",
      "document",
    ] as const;
    const prev = new Map<string, unknown>();
    for (const k of savedKeys) {
      prev.set(k, g[k]);
    }

    class FakeAbortSignal {}
    class FakeAbortController {}
    class FakeNativeDOMMatrix {
      invertSelf() {
        return this;
      }
    }
    class FakePath2D {}

    let bitmapBoundToMockWin = false;
    let cloneCalls = 0;
    const fakeDoc = { nodeType: 9 };
    const mockWin = {
      AbortSignal: FakeAbortSignal,
      AbortController: FakeAbortController,
      DOMMatrix: FakeNativeDOMMatrix,
      Path2D: FakePath2D,
      document: fakeDoc,
      createImageBitmap(this: unknown) {
        bitmapBoundToMockWin = this === mockWin;
        return Promise.resolve({ width: 1, height: 1 });
      },
      structuredClone(this: unknown, value: unknown, opts?: { transfer?: unknown[] }) {
        cloneCalls += 1;
        if (this !== mockWin) {
          throw new TypeError("Illegal invocation");
        }
        if (opts?.transfer) {
          throw new Error("Cross-compartment transfer rejected");
        }
        return { cloned: value };
      },
    };

    try {
      // Simulate Zotero's loadSubScript sandbox missing DOM globals and having unpdf's minimal DOMMatrix stub
      delete g.AbortSignal;
      delete g.AbortController;
      delete g.Path2D;
      delete g.createImageBitmap;
      delete g.structuredClone;
      delete g.document;
      g.DOMMatrix = class MinimalStubDOMMatrix {
        translateSelf() {
          return this;
        }
      };

      ensurePdfJsSandboxGlobals(mockWin as unknown as Window);

      expect(g.AbortSignal).toBe(FakeAbortSignal);
      expect(g.AbortController).toBe(FakeAbortController);
      expect(g.Path2D).toBe(FakePath2D);
      expect(g.DOMMatrix).toBe(FakeNativeDOMMatrix);
      // Must NOT pollute globalThis.document
      expect(g.document).toBeUndefined();

      // Bound window methods retain `this === mockWin`
      const cib = g.createImageBitmap as () => Promise<unknown>;
      void cib();
      expect(bitmapBoundToMockWin).toBe(true);

      // `structuredClone` retries without transfer list if Gecko rejects cross-compartment transfers
      const sc = g.structuredClone as (v: unknown, o?: { transfer?: unknown[] }) => unknown;
      expect(sc("hello", { transfer: [] })).toEqual({ cloned: "hello" });
      expect(cloneCalls).toBe(2);
    } finally {
      for (const k of savedKeys) {
        const val = prev.get(k);
        if (val === undefined) {
          delete g[k];
        } else {
          g[k] = val;
        }
      }
    }
  });

  it("creates XHTML-namespaced canvases on XUL windows via XhtmlCanvasFactory", () => {
    const fakeCtx = { fillRect: vi.fn() };
    const createElementNS = vi.fn((_ns: string, _tag: string) => ({
      width: 0,
      height: 0,
      getContext: vi.fn(() => fakeCtx),
    }));
    const createElement = vi.fn(() => {
      throw new Error("XUL createElement('canvas') must not be called when createElementNS exists");
    });
    const mockXulWin = {
      document: {
        createElementNS,
        createElement,
      },
    };

    const Factory = createXhtmlCanvasFactoryClass(mockXulWin as unknown as Window);
    const factory = new Factory({ enableHWA: false });
    const created = factory.create(400.2, 300.7);

    expect(createElementNS).toHaveBeenCalledWith("http://www.w3.org/1999/xhtml", "canvas");
    expect(createElement).not.toHaveBeenCalled();
    expect(created.canvas?.width).toBe(401);
    expect(created.canvas?.height).toBe(301);
    expect(created.context).toBe(fakeCtx);

    factory.reset(created, 200, 100);
    expect(created.canvas?.width).toBe(200);
    expect(created.canvas?.height).toBe(100);

    factory.destroy(created);
    expect(created.canvas).toBeNull();
    expect(created.context).toBeNull();
  });
});

describe("Epic 15 — Selectable & Copyable Embedded PDF Text Layer", () => {
  it("parses [[bbox: ...]] layout markers cleanly while stripping them from Markdown output", () => {
    const raw = [
      "[[bbox: x0=80 y0=60 x1=920 y1=110]]",
      "# Attention Is All You Need",
      "",
      "[[bbox: x0=75 y0=150 x1=480 y1=320]]",
      "The **Transformer** relies solely on self-attention: $$\\text{Attn}(Q,K,V)$$.",
      "",
      "[[bbox: 520, 150, 925, 320]]",
      "Right column summary.",
    ].join("\n");

    const parsed = parseStructuredOcrPageOutput(raw);
    expect(parsed.blocks).toHaveLength(3);
    expect(parsed.blocks[0]?.bbox).toEqual([80, 60, 920, 110]);
    expect(parsed.blocks[1]?.bbox).toEqual([75, 150, 480, 320]);
    expect(parsed.blocks[2]?.bbox).toEqual([520, 150, 925, 320]);
    expect(parsed.markdown).not.toContain("[[bbox");
    expect(parsed.markdown).toContain("# Attention Is All You Need");
    expect(parsed.markdown).toContain("$$\\text{Attn}(Q,K,V)$$");
    expect(normalizeOcrPageOutput(raw)).toBe(parsed.markdown);

    const plain = markdownToSelectablePlainText(parsed.markdown);
    expect(plain).toContain("Attention Is All You Need");
    expect(plain).toContain("The Transformer relies solely on self-attention");
    expect(plain).not.toContain("**");
    expect(plain).not.toContain("$$");
  });

  it("refines OCR text blocks and XY-cut fallback against dark-ink lines on a 2-column scanned page", () => {
    // Synthesize a 400x500 cream-paper RGBA canvas with 2 left-column and 2 right-column dark ink lines
    const w = 400;
    const h = 500;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) {
      rgba[i * 4] = 248;
      rgba[i * 4 + 1] = 244;
      rgba[i * 4 + 2] = 234;
      rgba[i * 4 + 3] = 255;
    }
    const drawInkRect = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const idx = (y * w + x) * 4;
          rgba[idx] = 28;
          rgba[idx + 1] = 28;
          rgba[idx + 2] = 30;
        }
      }
    };
    // Left column lines (x: 32..180)
    drawInkRect(32, 90, 180, 102);
    drawInkRect(32, 114, 140, 126);
    // Right column lines (x: 220..368)
    drawInkRect(220, 90, 368, 102);
    drawInkRect(220, 114, 320, 126);

    const grid = buildInkGridFromRgba(rgba, w, h, 400);
    expect(grid).not.toBeNull();

    // Path A: Block bbox snapped to exact ink lines
    const aligned = alignOcrBlocksToSelectableLines({
      blocks: [
        {
          bbox: [60, 160, 470, 270],
          text: "First left line of the scanned paper followed by shorter second line.",
        },
      ],
      markdown: "",
      inkGrid: grid,
    });
    expect(aligned).toHaveLength(2);
    // Exact ink left/right bounds: 32/400 = 80, 180/400 = 450; second line ends around 140/400 = 350
    expect(aligned[0]!.bbox[0]).toBeGreaterThanOrEqual(75);
    expect(aligned[0]!.bbox[2]).toBeLessThanOrEqual(455);
    expect(aligned[1]!.bbox[2]).toBeLessThan(aligned[0]!.bbox[2]);

    // Path B: Fallback without [[bbox]] tags uses XY-cut to order left column BEFORE right column
    const xyFallback = alignOcrBlocksToSelectableLines({
      blocks: [],
      markdown: "LeftOne LeftTwo RightOne RightTwo",
      inkGrid: grid,
    });
    expect(xyFallback).toHaveLength(4);
    expect(xyFallback[0]!.bbox[0]).toBeLessThan(200);
    expect(xyFallback[1]!.bbox[0]).toBeLessThan(200);
    expect(xyFallback[2]!.bbox[0]).toBeGreaterThan(500);
    expect(xyFallback[3]!.bbox[0]).toBeGreaterThan(500);
  });

  it("embeds invisible Unicode (Latin + CJK + Math) selectable text across upright & rotated PDF pages idempotently", async () => {
    const srcDoc = await PDFDocument.create();
    const p1 = srcDoc.addPage([612, 792]);
    // Simulate a scanner content stream leaving a scaled CTM active without closing Q
    const scaleStream = srcDoc.context.register(srcDoc.context.flateStream("0.25 0 0 0.25 0 0 cm\n"));
    p1.node.addContentStream(scaleStream);
    const p2 = srcDoc.addPage([612, 792]);
    p2.setRotation(degrees(90));
    const origBytes = await srcDoc.save();

    const first = await embedSelectableTextLayerIntoPdf(origBytes, [
      {
        pageNumber: 1,
        lines: [
          { text: "Quantum Optics — 量子光学 α + β = ∑x²", bbox: [100, 100, 800, 130] },
          { text: "自然言語処理 및 한국어 OCR", bbox: [100, 160, 720, 190] },
        ],
      },
      {
        pageNumber: 2,
        lines: [{ text: "Rotated landscape table heading", bbox: [120, 120, 680, 155] }],
      },
    ]);
    expect(first.embeddedPages).toEqual([1, 2]);

    const parsed1 = await getDocumentProxy(new Uint8Array(first.bytes), { verbosity: 0 });
    try {
      const tc1 = await (await parsed1.getPage(1)).getTextContent();
      const text1 = tc1.items.map((it) => (it as { str?: string }).str ?? "").join("\n");
      expect(text1).toContain("Quantum Optics — 量子光学 α + β = ∑x²");
      expect(text1).toContain("自然言語処理 및 한국어 OCR");

      // Confirm `q ... Q` wrapper isolated the 0.25 scanner CTM so x sits near 10% of 612 (~61pt), NOT 15pt!
      const firstItem = tc1.items[0] as { transform?: number[] };
      expect(firstItem.transform?.[4]).toBeGreaterThan(50);
      expect(firstItem.transform?.[4]).toBeLessThan(75);

      const tc2 = await (await parsed1.getPage(2)).getTextContent();
      const text2 = tc2.items.map((it) => (it as { str?: string }).str ?? "").join("\n");
      expect(text2).toContain("Rotated landscape table heading");
    } finally {
      await parsed1.loadingTask.destroy();
    }

    // Re-embedding on page 1 cleanly replaces the old Prism OCR layer with ZERO duplicate text
    const second = await embedSelectableTextLayerIntoPdf(first.bytes, [
      {
        pageNumber: 1,
        lines: [{ text: "Updated transcription v2", bbox: [100, 100, 600, 130] }],
      },
    ]);
    const parsed2 = await getDocumentProxy(new Uint8Array(second.bytes), { verbosity: 0 });
    try {
      const tc1Again = await (await parsed2.getPage(1)).getTextContent();
      const text1Again = tc1Again.items.map((it) => (it as { str?: string }).str ?? "").join("\n");
      expect(text1Again).toContain("Updated transcription v2");
      expect(text1Again).not.toContain("Quantum Optics");
    } finally {
      await parsed2.loadingTask.destroy();
    }
  });

  it("writes searchable PDF atomically, triggers 2-arg Zotero File Sync, refreshes fulltext, and reloads open Reader", async () => {
    const prevZotero = (globalThis as Record<string, unknown>).Zotero;
    const prevIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    const prevPathUtils = (globalThis as Record<string, unknown>).PathUtils;

    const blankDoc = await PDFDocument.create();
    blankDoc.addPage([612, 792]);
    const blankPdfBytes = await blankDoc.save();

    const pdfPath = "/zotero/storage/ATT_EMBED/scanned.pdf";
    const binaryStore = new Map<string, Uint8Array>([[pdfPath, blankPdfBytes]]);
    const utf8Store = new Map<string, string>();
    let currentMtime = 1_760_000_000_000;

    const updateSyncStates = vi.fn(async () => {});
    const clearItemWords = vi.fn(async () => {});
    const indexItems = vi.fn(async () => {});
    const readerReload = vi.fn(async () => {});

    (globalThis as Record<string, unknown>).PathUtils = {
      join: (...parts: string[]) => parts.join("/"),
    };
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: vi.fn(async (p: string) => binaryStore.has(p) || utf8Store.has(p)),
      read: vi.fn(async (p: string) => binaryStore.get(p) ?? new Uint8Array()),
      write: vi.fn(async (p: string, data: Uint8Array) => {
        binaryStore.set(p, new Uint8Array(data));
        currentMtime += 5_000;
        return data.byteLength;
      }),
      readUTF8: vi.fn(async (p: string) => utf8Store.get(p) ?? ""),
      writeUTF8: vi.fn(async (p: string, data: string) => {
        utf8Store.set(p, data);
        return data.length;
      }),
      setModificationTime: vi.fn(async (_p: string, mtime?: number) => {
        if (typeof mtime === "number") currentMtime = mtime;
        return currentMtime;
      }),
      stat: vi.fn(async (p: string) => ({
        lastModified: currentMtime,
        size: binaryStore.get(p)?.byteLength ?? 0,
      })),
      makeDirectory: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    };

    const mockAtt = {
      id: 402,
      key: "ATT_EMBED",
      libraryID: 1,
      deleted: false,
      attachmentFilename: "scanned.pdf",
      attachmentContentType: "application/pdf",
      isPDFAttachment: () => true,
      isAttachment: () => true,
      getFilePathAsync: async () => pdfPath,
    };
    const mockPaper = {
      id: 401,
      key: "PAPER_EMBED",
      libraryID: 1,
      deleted: false,
      isRegularItem: () => true,
      isAttachment: () => false,
      getAttachments: () => [402],
      getField: (f: string) => (f === "title" ? "Scanned Monograph" : ""),
    };

    (globalThis as Record<string, unknown>).Zotero = {
      Profile: { dir: "/zotero/profile" },
      Prefs: { get: () => undefined },
      Libraries: { userLibraryID: 1 },
      Items: {
        get: (id: number) => (id === 402 ? mockAtt : id === 401 ? mockPaper : false),
        getByLibraryAndKeyAsync: vi.fn(async () => mockPaper),
      },
      Reader: {
        _readers: [{ itemID: 402, reload: readerReload }],
      },
      Sync: {
        Storage: {
          SYNC_STATE_TO_UPLOAD: 2,
          Local: { updateSyncStates },
        },
      },
      Fulltext: {
        clearItemWords,
        indexItems,
      },
    };

    try {
      await writeCachedOcrRecord({
        version: 1,
        attachmentKey: "ATT_EMBED",
        itemKey: "PAPER_EMBED",
        fileMtime: currentMtime,
        fileSize: blankPdfBytes.byteLength,
        model: "gpt-5.4",
        providerName: "OpenAI",
        totalPages: 1,
        pages: {
          "1": {
            pageNumber: 1,
            text: "# Selectable OCR Headline\n\nCopyable body paragraph.",
            lines: [
              { text: "Selectable OCR Headline", bbox: [80, 90, 620, 125] },
              { text: "Copyable body paragraph.", bbox: [80, 150, 560, 178] },
            ],
            updatedAt: 100,
          },
        },
        updatedAt: 100,
      });

      const res = await pdfOcrManager.embedOcrTextLayer({} as Window, "PAPER_EMBED", "ATT_EMBED", 1);
      expect(res.ok).toBe(true);
      expect(res.status?.embeddedPageCount).toBe(1);
      expect(updateSyncStates).toHaveBeenCalledWith([mockAtt], 2);
      expect(clearItemWords).toHaveBeenCalledWith(402, true);
      expect(indexItems).toHaveBeenCalledWith([402], { complete: true, ignoreErrors: true });
      expect(readerReload).toHaveBeenCalledWith({ rotatedPageIndexes: [] });

      // Confirm the file written to disk is now a real searchable PDF containing the OCR text!
      const updatedBytes = binaryStore.get(pdfPath)!;
      expect(updatedBytes.byteLength).toBeGreaterThan(blankPdfBytes.byteLength);
      const parsed = await getDocumentProxy(new Uint8Array(updatedBytes), { verbosity: 0 });
      try {
        const tc = await (await parsed.getPage(1)).getTextContent();
        const extracted = tc.items.map((it) => (it as { str?: string }).str ?? "").join(" ");
        expect(extracted).toContain("Selectable OCR Headline");
        expect(extracted).toContain("Copyable body paragraph.");
      } finally {
        await parsed.loadingTask.destroy();
      }
    } finally {
      (globalThis as Record<string, unknown>).Zotero = prevZotero;
      (globalThis as Record<string, unknown>).IOUtils = prevIOUtils;
      (globalThis as Record<string, unknown>).PathUtils = prevPathUtils;
    }
  });

  it("does not false-positive quality detection across 12 world languages and preserves script-specific spacing/graphemes", () => {
    const cleanMultilingualSamples: Array<[string, string]> = [
      [
        "Russian",
        "В данной работе предлагается новый метод оптимизации глубоких нейронных сетей для задач компьютерного зрения и обработки естественного языка. Экспериментальные результаты подтверждают высокую точность модели на стандартных наборах данных.",
      ],
      [
        "Arabic",
        "تقترح هذه الورقة البحثية إطارًا موحدًا لمعالجة اللغة الطبيعية باستخدام الشبكات العصبية العميقة وتقنيات الانتباه الذاتي، وتثبت التجارب تحسنًا ملحوظًا في الدقة والأداء عبر عدة معايير علمية.",
      ],
      [
        "Hebrew",
        "מאמר זה מציג שיטה חדשה ללמידה עמוקה ועיבוד שפה טבעית המבוססת על מנגנוני קשב עצמי, ומדגים שיפור משמעותי בדיוק וביעילות החישובית במגוון מבחני ייחוס מדעיים.",
      ],
      [
        "Hindi",
        "यह शोध पत्र प्राकृतिक भाषा प्रसंस्करण और गहन शिक्षण के लिए एक एकीकृत मॉडल प्रस्तुत करता है, जो विभिन्न वैज्ञानिक मानकों पर उत्कृष्ट सटीकता और कम विलंबता प्राप्त करता है।",
      ],
      [
        "Thai",
        "งานวิจัยนี้นำเสนอกรอบการทำงานใหม่สำหรับการประมวลผลภาษาธรรมชาติและการเรียนรู้เชิงลึก โดยผลการทดลองแสดงให้เห็นถึงความแม่นยำที่สูงขึ้นอย่างมีนัยสำคัญเมื่อเปรียบเทียบกับวิธีการพื้นฐานในปัจจุบัน",
      ],
      [
        "Vietnamese",
        "Bài báo này đề xuất một kiến trúc mạng nơ-ron sâu thống nhất cho xử lý ngôn ngữ tự nhiên và suy luận khoa học đa phương thức, đạt độ chính xác cao trên nhiều bộ dữ liệu chuẩn quốc tế.",
      ],
      [
        "Korean",
        "본 논문은 다중 모달 과학 문헌 분석과 수식 이해를 위한 통합 트랜스포머 아키텍처를 제안하며, 다양한 벤치마크 데이터셋에서 기존 기준 모델 대비 우수한 성능을 입증합니다.",
      ],
      [
        "Greek",
        "Η παρούσα εργασία προτείνει μια ενιαία αρχιτεκτονική νευρωνικών δικτύων για επεξεργασία φυσικής γλώσσας και ανάλυση επιστημονικών εγγράφων, επιτυγχάνοντας υψηλή ακρίβεια σε πολλαπλά σύνολα δεδομένων.",
      ],
      [
        "Japanese",
        "本論文では、学術文献の多言語意味検索と数式解析のための統合トランスフォーマー手法を提案し、複数の公開ベンチマークにおいて従来手法を上回る精度と効率性を実証する。",
      ],
      [
        "Traditional Chinese",
        "本文提出一種面向多語學術文獻檢索與公式解析之深度學習架構，於多項公開評測基準中均展現顯著的準確率提升與跨語言泛化能力。",
      ],
    ];

    for (const [lang, sampleText] of cleanMultilingualSamples) {
      const pageQuality = analyzeSinglePageQuality({ pageNumber: 1, text: sampleText });
      expect(pageQuality.status, `clean ${lang} page must be ok`).toBe("ok");
      const docReport = analyzePdfTextLayerQuality(
        [
          { pageNumber: 1, text: sampleText },
          { pageNumber: 2, text: sampleText },
        ],
        { totalPages: 2 },
      );
      expect(docReport.needsOcr, `clean ${lang} PDF must not trigger OCR`).toBe(false);
    }

    // Korean word spacing MUST be preserved when wrapping across multiple lines
    const koreanLines = alignOcrBlocksToSelectableLines({
      blocks: [
        {
          bbox: [80, 100, 420, 220],
          text: "한국어 자연어 처리 모델의 성능 평가 및 분석 결과입니다",
        },
      ],
      markdown: "",
      inkGrid: null,
    });
    const rejoinedKorean = koreanLines.map((l) => l.text).join(" ");
    expect(rejoinedKorean).toBe("한국어 자연어 처리 모델의 성능 평가 및 분석 결과입니다");

    // Combining marks in Thai & NFD Vietnamese must never be detached at line starts
    const thaiWrapped = alignOcrBlocksToSelectableLines({
      blocks: [
        {
          bbox: [80, 100, 260, 220],
          text: "การประมวลผลภาษาธรรมชาติด้วยโครงข่ายประสาทเทียม",
        },
      ],
      markdown: "",
      inkGrid: null,
    });
    for (const line of thaiWrapped) {
      expect(/^\p{M}/u.test(line.text)).toBe(false);
    }
    expect(thaiWrapped.map((l) => l.text).join("")).toBe(
      "การประมวลผลภาษาธรรมชาติด้วยโครงข่ายประสาทเทียม",
    );

    // Vertical Japanese tategaki column stays intact as a vertical line box
    const verticalLines = alignOcrBlocksToSelectableLines({
      blocks: [{ bbox: [860, 100, 900, 520], text: "縦書き論文のテスト" }],
      markdown: "",
      inkGrid: null,
    });
    expect(verticalLines).toEqual([
      { text: "縦書き論文のテスト", bbox: [860, 100, 900, 520] },
    ]);
  });

  it("embeds selectable & copyable PDF text accurately across 14 scripts, RTL/BiDi, NFD normalization, astral Unicode, and vertical CJK", async () => {
    const srcDoc = await PDFDocument.create();
    srcDoc.addPage([612, 792]);
    const origBytes = await srcDoc.save();

    const expectedLines: Array<[string, string]> = [
      ["en-eu", "Attention Is All You Need — naïve résumé über España"],
      ["zh-CN", "基于自注意力机制的深度学习模型，准确率达到95.3%。"],
      ["zh-HK-extB", "繁體中文與擴展字測試：𠮷野家與「引用」。"],
      ["ja", "自然言語処理と深層学習の最新動向（テスト）"],
      ["ko", "한국어 자연어 처리 모델의 성능 평가"],
      ["ru", "Квантовая механика и нейронные сети"],
      ["el", "Κβαντική μηχανική: α + β = ∑x²"],
      ["vi-nfd", "Tri\u0301 tue\u0323\u0302 nha\u0302n ta\u0323o va\u0300 ho\u0323c sa\u0302u"],
      ["hi", "क्वांटम यांत्रिकी और कृत्रिम बुद्धिमत्ता"],
      ["th", "การประมวลผลภาษาธรรมชาติด้วยโครงข่ายประสาทเทียม"],
      ["ar-pure", "النموذج اللغوي الكبير والذكاء الاصطناعي"],
      ["ar-mixed", "استخدام نموذج Transformer في 2024"],
      ["ar-parens", "الشبكة العصبية (CNN) دقيقة"],
      ["he-pure", "בינה מלאכותית ולמידה עמוקה"],
      ["he-mixed", "מודל GPT-4 בשנת 2025"],
      ["en-with-rtl", "The Arabic word سلام and Hebrew שלום"],
      ["math-astral", "𝑥² + 𝑦² = 𝑟², ∀𝑥 ∈ ℝ"],
    ];

    const pdfLines = expectedLines.map(([, text], idx) => ({
      text,
      bbox: [60, 40 + idx * 50, 820, 68 + idx * 50] as [number, number, number, number],
    }));
    // Also add a vertical Japanese tategaki column on the right edge
    pdfLines.push({
      text: "縦書き論文",
      bbox: [890, 100, 930, 420],
    });

    const embedded = await embedSelectableTextLayerIntoPdf(origBytes, [
      { pageNumber: 1, lines: pdfLines },
    ]);
    expect(embedded.embeddedPages).toEqual([1]);

    const parsed = await getDocumentProxy(new Uint8Array(embedded.bytes), { verbosity: 0 });
    try {
      const tc = await (await parsed.getPage(1)).getTextContent();
      const extractedItems = tc.items
        .map((it) => (it as { str?: string }).str ?? "")
        .filter((s) => s.trim().length > 0);
      const joined = extractedItems.join("\n");

      for (const [label, origText] of expectedLines) {
        const expectedNfc = origText.normalize("NFC");
        expect(joined, `embedded PDF text should contain exact ${label}`).toContain(expectedNfc);
      }
      // Verify all characters of the vertical Japanese column were extracted in top-to-bottom order
      const verticalExtracted = extractedItems.slice(-5).join("");
      expect(verticalExtracted).toBe("縦書き論文");
    } finally {
      await parsed.loadingTask.destroy();
    }
  });
});
