import { describe, expect, it } from "vitest";
import {
  analyzePdfPageFromGeometry,
  isGarbledPdfText,
  segmentPdfPageFromGeometry,
  type PdfLayoutTextSpan,
} from "../../src/core/bilingualLayout";
import {
  assembleAlignedBilingualPairs,
  BILINGUAL_CACHE_SCHEMA_VERSION,
  BILINGUAL_ENGINE_CATALOG,
  buildBilingualCacheEntryKey,
  buildBatchedTranslationChunks,
  computePageTextHash,
  DEFAULT_BILINGUAL_READER_CONFIG,
  detectMyMemorySourceLang,
  exportBilingualPagesToHtml,
  exportBilingualPagesToMarkdown,
  extractBingWebSessionParams,
  getBilingualEngineMeta,
  getEngineLangCode,
  parseBilingualCacheFile,
  parseBilingualReaderConfigPref,
  parseBingTranslatorResponse,
  parseDeepLResponse,
  parseGoogleCloudV2Response,
  parseGoogleGtxResponse,
  parseLibreTranslateResponse,
  parseMyMemoryResponse,
  protectMathAndCodeTokens,
  resolveBilingualPrivacyPolicy,
  resolveBilingualTargetLanguage,
  restoreMathAndCodeTokens,
  sanitizeBilingualReaderConfig,
  segmentPdfPageIntoParagraphs,
  serializeBilingualCacheFile,
  splitBatchedTranslationOutput,
  splitLongTextForEngine,
} from "../../src/core/bilingualReader";
import type { BilingualPageTranslation, ResearchPersonaConfig } from "../../src/core/types";

describe("bilingualReader — config & language resolution", () => {
  it("defaults to free zero-key Google Translate engine (non-AI)", () => {
    expect(DEFAULT_BILINGUAL_READER_CONFIG.engine).toBe("google");
    expect(DEFAULT_BILINGUAL_READER_CONFIG.autoTranslate).toBe(true);
    expect(DEFAULT_BILINGUAL_READER_CONFIG.prefetchNextPage).toBe(true);

    const googleMeta = getBilingualEngineMeta("google");
    expect(googleMeta.requiresKey).toBe(false);
    expect(googleMeta.isFreeZeroKey).toBe(true);
    expect(BILINGUAL_ENGINE_CATALOG.some((e) => e.id === "bing" && e.isFreeZeroKey)).toBe(true);
    expect(BILINGUAL_ENGINE_CATALOG.some((e) => e.id === "libretranslate" && !e.requiresKey)).toBe(
      true,
    );
  });

  it("sanitizes corrupted config objects and JSON prefs safely", () => {
    const sanitized = sanitizeBilingualReaderConfig({
      engine: "unknown_engine",
      viewMode: "invalid",
      autoTranslate: false,
      prefetchNextPage: false,
      libreTranslateUrl: "http://127.0.0.1:5050///",
      azureRegion: " eastus ",
    });
    expect(sanitized.engine).toBe("google");
    expect(sanitized.viewMode).toBe("bilingual");
    expect(sanitized.autoTranslate).toBe(false);
    expect(sanitized.prefetchNextPage).toBe(false);
    expect(sanitized.libreTranslateUrl).toBe("http://127.0.0.1:5050");
    expect(sanitized.azureRegion).toBe("eastus");

    expect(parseBilingualReaderConfigPref("{broken json")).toEqual(DEFAULT_BILINGUAL_READER_CONFIG);
  });

  it("resolves target language independently from chat responseLanguage", () => {
    const persona: ResearchPersonaConfig = {
      enabled: true,
      globalInstructions: "",
      responseLanguage: "en",
      translationLanguage: "ja",
      collectionInstructions: {},
    };
    const resolved = resolveBilingualTargetLanguage({
      persona,
      uiLocale: "en-US",
    });
    expect(resolved.code).toBe("ja");

    // Explicit toolbar override wins over persona preference
    const overridden = resolveBilingualTargetLanguage({
      explicitTargetLang: "zh-TW",
      persona,
      uiLocale: "en-US",
    });
    expect(overridden.code).toBe("zh-TW");

    // Custom translation language falls back cleanly by label/keyword
    const customResolved = resolveBilingualTargetLanguage({
      persona: {
        ...persona,
        translationLanguage: "custom",
        customTranslationLanguage: "Korean",
      },
      uiLocale: "en-US",
    });
    expect(customResolved.code).toBe("ko");

    // Auto translation language falls back to UI locale (non-English) or zh-CN for English UI
    const autoFromZhUi = resolveBilingualTargetLanguage({
      persona: { ...persona, translationLanguage: "auto" },
      uiLocale: "zh-CN",
    });
    expect(autoFromZhUi.code).toBe("zh-CN");
  });

  it("maps target language codes correctly for Google, Bing, DeepL, MyMemory, and LibreTranslate", () => {
    const zhCn = resolveBilingualTargetLanguage({ explicitTargetLang: "zh-CN" });
    const zhTw = resolveBilingualTargetLanguage({ explicitTargetLang: "zh-TW" });
    const en = resolveBilingualTargetLanguage({ explicitTargetLang: "en" });
    const ja = resolveBilingualTargetLanguage({ explicitTargetLang: "ja" });

    expect(getEngineLangCode(zhCn, "google")).toBe("zh-CN");
    expect(getEngineLangCode(zhCn, "bing")).toBe("zh-Hans");
    expect(getEngineLangCode(zhTw, "bing")).toBe("zh-Hant");
    expect(getEngineLangCode(zhCn, "deepl")).toBe("ZH-HANS");
    expect(getEngineLangCode(zhTw, "deepl")).toBe("ZH-HANT");
    expect(getEngineLangCode(en, "deepl")).toBe("EN-US");
    expect(getEngineLangCode(zhCn, "libretranslate")).toBe("zh");
    expect(getEngineLangCode(ja, "mymemory")).toBe("ja-JP");
  });
});

describe("bilingualReader — PDF paragraph segmentation & layout noise removal (FR-37.1)", () => {
  it("strips page numbers and arXiv stamps, rejoins hyphenated wraps, and classifies blocks", () => {
    const rawPage = [
      "arXiv:2405.12345v2 [cs.LG] 14 May 2024",
      "3.1 Scaled Dot-Product Attention",
      "",
      "In this section we intro-",
      "duce a multi-head mecha-",
      "nism for parallel attention [1, 2].",
      "",
      "$$\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V$$",
      "",
      "Figure 2: Overview of the encoder-decoder architecture.",
      "",
      "• First key observation about gradient flow.",
      "4",
    ].join("\n");

    const paras = segmentPdfPageIntoParagraphs(rawPage, 4);
    expect(paras.map((p) => p.kind)).toEqual([
      "heading",
      "paragraph",
      "equation",
      "caption",
      "list_item",
    ]);

    expect(paras[0]?.text).toBe("3.1 Scaled Dot-Product Attention");
    expect(paras[1]?.text).toContain("introduce a multi-head mechanism for parallel attention [1, 2].");
    expect(paras[2]?.skipTranslation).toBe(true);
    expect(paras[2]?.hasMath).toBe(true);
    expect(paras[3]?.text).toMatch(/^Figure 2:/);
    expect(paras[4]?.text).toContain("First key observation");
    // Every paragraph has a clean anchor snippet for PDF Reader jump-to-highlight
    expect(paras[1]?.anchorSnippet.length).toBeGreaterThan(10);
  });

  it("classifies Markdown headings, keeps normal long paragraphs intact while safety-splitting malformed >3200-char blobs, and avoids wrapping plain Unicode equations in $$", () => {
    const longSentence =
      "This experimental evaluation measures cross-domain generalization across heterogeneous academic benchmarks with rigorous ablation baselines. ";
    const normalLongPara = longSentence.repeat(9).trim(); // ~1230 chars -> stays ONE intact paragraph!
    const malformedWall = longSentence.repeat(28).trim(); // ~3800 chars -> triggers 3200-char safety valve
    const rawPage = [
      "## 4. Experimental Setup",
      "",
      normalLongPara,
      "",
      malformedWall,
      "",
      "L = ∑ (y − ŷ) ∈ ℝ",
    ].join("\n");

    const paras = segmentPdfPageIntoParagraphs(rawPage, 5);
    expect(paras[0]?.kind).toBe("heading");
    expect(paras[0]?.text).toBe("4. Experimental Setup");
    const proseBlocks = paras.filter((p) => p.kind === "paragraph");
    // Normal ~1230-char paragraph stays intact as block 1; malformed ~3800-char wall splits into >= 2 blocks
    expect(proseBlocks[0]?.text).toBe(normalLongPara);
    expect(proseBlocks.length).toBeGreaterThanOrEqual(3);
    // Plain Unicode equation (no LaTeX backslash commands) is NOT force-wrapped in $$...$$
    const eqBlock = paras.find((p) => p.kind === "equation");
    expect(eqBlock).toBeDefined();
    const pairs = assembleAlignedBilingualPairs(paras, new Map());
    const eqPair = pairs.find((p) => p.kind === "equation");
    expect(eqPair?.translatedText).toBe("L = ∑ (y − ŷ) ∈ ℝ");
    expect(eqPair?.translatedText.startsWith("$$")).toBe(false);
  });
});

describe("bilingualReader — math & code shielding + restoration (FR-37.1)", () => {
  it("shields inline/display LaTeX, bare commands, code, URLs, and citations and restores after MT mangling", () => {
    const source =
      "Given $x \\in \\mathbb{R}^d$, compute \\alpha_t via `softmax(z)` at https://arxiv.org/abs/1706.03762 [1, 2].";
    const protectedMap = protectMathAndCodeTokens(source);

    expect(protectedMap.tokens.length).toBeGreaterThanOrEqual(5);
    expect(protectedMap.maskedText).not.toContain("\\mathbb{R}^d");
    expect(protectedMap.maskedText).not.toContain("softmax(z)");
    expect(protectedMap.maskedText).not.toContain("https://arxiv.org");

    // Simulate an MT API injecting spaces and lowercasing sentinels
    const simulatedMtOutput = protectedMap.maskedText
      .replace("Given", "给定")
      .replace("compute", "计算")
      .replace("via", "通过")
      .replace("at", "参见")
      .replace(/ZXM0XZ/, "zxm 0 xz")
      .replace(/ZXM1XZ/, "ZXM 1 XZ");

    const restored = restoreMathAndCodeTokens(simulatedMtOutput, protectedMap.tokens);
    expect(restored).toContain("$x \\in \\mathbb{R}^d$");
    expect(restored).toContain("$\\alpha_t$");
    expect(restored).toContain("`softmax(z)`");
    expect(restored).toContain("https://arxiv.org/abs/1706.03762");
    expect(restored).toContain("[1, 2]");
  });

  it("batches translatable paragraphs, skips pure equations, and splits/assembles aligned pairs", () => {
    const rawPage = [
      "1. Introduction",
      "",
      "Large language models exhibit emergent abilities across domains.",
      "",
      "$$L(\\theta) = -\\sum_i \\log p_\\theta(y_i \\mid x_i)$$",
      "",
      "Our experiments validate this hypothesis on three benchmarks.",
    ].join("\n");

    const paras = segmentPdfPageIntoParagraphs(rawPage, 1);
    const chunks = buildBatchedTranslationChunks(paras, 2000);
    expect(chunks.length).toBe(1);
    const firstChunk = chunks[0]!;
    // Pure equation (index 2) is skipped from MT payload
    expect(firstChunk.paragraphIndices).toEqual([0, 1, 3]);
    expect(firstChunk.joinedPayload).toContain("ZXP1XZ");
    expect(firstChunk.joinedPayload).toContain("ZXP2XZ");

    // Tolerate MT adding whitespace/lowercase around ZXP sentinels
    const split = splitBatchedTranslationOutput(
      "1. 引言\n zxp 1 xz \n大语言模型在多个领域展现出涌现能力。\nZXP2XZ\n我们的实验在三个基准上验证了该假设。",
      3,
    );
    expect(split).toEqual([
      "1. 引言",
      "大语言模型在多个领域展现出涌现能力。",
      "我们的实验在三个基准上验证了该假设。",
    ]);

    // Missing delimiter returns null so host falls back cleanly to per-paragraph requests
    expect(splitBatchedTranslationOutput("merged without delimiter", 3)).toBeNull();

    const translatedMap = new Map<number, string>([
      [0, split?.[0] ?? ""],
      [1, split?.[1] ?? ""],
      [3, split?.[2] ?? ""],
    ]);
    const pairs = assembleAlignedBilingualPairs(paras, translatedMap);
    expect(pairs.length).toBe(4);
    expect(pairs[2]?.kind).toBe("equation");
    expect(pairs[2]?.untranslated).toBe(true);
    expect(pairs[2]?.translatedText).toContain("$$");
    expect(pairs[1]?.translatedText).toBe("大语言模型在多个领域展现出涌现能力。");
  });
});

describe("bilingualReader — dedicated non-AI Translation API parsers", () => {
  it("parses Google GTX, clients5, Bing/Azure v3, DeepL v2, Google Cloud v2, MyMemory, and LibreTranslate responses", () => {
    expect(
      parseGoogleGtxResponse([
        [
          ["你好，", "Hello, ", null, null, 1],
          ["世界！", "world!", null, null, 1],
        ],
        null,
        "en",
      ]),
    ).toBe("你好，世界！");

    expect(parseGoogleGtxResponse(["你好世界"])).toBe("你好世界");

    expect(
      parseBingTranslatorResponse([
        { translations: [{ text: "第一段", to: "zh-Hans" }] },
        { translations: [{ text: "第二段", to: "zh-Hans" }] },
      ]),
    ).toEqual(["第一段", "第二段"]);

    expect(
      parseDeepLResponse({
        translations: [{ text: "Paragraph A" }, { text: "Paragraph B" }],
      }),
    ).toEqual(["Paragraph A", "Paragraph B"]);

    expect(
      parseGoogleCloudV2Response({
        data: {
          translations: [{ translatedText: "段落一" }, { translatedText: "段落二" }],
        },
      }),
    ).toEqual(["段落一", "段落二"]);

    expect(
      parseMyMemoryResponse({ responseStatus: 200, responseData: { translatedText: "  翻译结果  " } }),
    ).toBe("翻译结果");
    // Reject HTTP-200 quota warning payloads & non-200 responseStatus
    expect(
      parseMyMemoryResponse({
        responseStatus: 429,
        responseData: { translatedText: "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS" },
      }),
    ).toBe("");
    expect(
      parseMyMemoryResponse({
        responseStatus: 200,
        responseData: { translatedText: "PLEASE SELECT TWO DISTINCT LANGUAGES" },
      }),
    ).toBe("");
    // Smart MyMemory source language detection prevents en|en-US errors
    expect(detectMyMemorySourceLang("这是一篇中文学术论文。", "en-US")).toBe("zh-CN");
    expect(detectMyMemorySourceLang("これは日本語の論文です。", "en-US")).toBe("ja-JP");
    expect(detectMyMemorySourceLang("이것은 한국어 논문입니다.", "en-US")).toBe("ko-KR");
    expect(detectMyMemorySourceLang("Bonjour le monde", "en-US")).toBe("autodetect");
    expect(detectMyMemorySourceLang("Attention is all you need.", "zh-CN")).toBe("en-US");

    expect(parseLibreTranslateResponse({ translatedText: "本地离线翻译" })).toBe("本地离线翻译");
  });
});

describe("bilingualReader — deterministic disk cache & fail-closed privacy guardrails (FR-37.2 & FR-37.3)", () => {
  it("produces stable hashes, cache keys, and round-trips cache JSON cleanly", () => {
    const h1 = computePageTextHash("Hello   world\r\nline 2");
    const h2 = computePageTextHash("Hello world\nline 2");
    expect(h1).toBe(h2);
    expect(computePageTextHash("Different text")).not.toBe(h1);

    const key = buildBilingualCacheEntryKey(3, "zh-CN", "google", h1);
    expect(key).toBe(`p3|zh-cn|google|${h1}`);
    expect(buildBilingualCacheEntryKey(3, "zh-cn", "google", h1)).toBe(key);

    const samplePage: BilingualPageTranslation = {
      attachmentKey: "ATT123",
      pageNumber: 3,
      totalPages: 12,
      targetLang: "zh-CN",
      targetLangLabel: "简体中文 (Simplified Chinese)",
      engine: "google",
      engineLabel: "Google Translate (Free)",
      textHash: h1,
      paragraphs: [
        {
          id: "p3-0",
          index: 0,
          kind: "paragraph",
          sourceText: "Hello world.",
          translatedText: "你好世界。",
          anchorSnippet: "Hello world.",
          hasMath: false,
        },
      ],
      translatedAt: 1700000000000,
      cachedPageNumbers: [3],
      fromCache: false,
    };

    const json = serializeBilingualCacheFile({
      schemaVersion: BILINGUAL_CACHE_SCHEMA_VERSION,
      attachmentKey: "ATT123",
      updatedAt: 1700000000000,
      entries: { [key]: samplePage },
    });
    const parsed = parseBilingualCacheFile(json);
    expect(parsed).not.toBeNull();
    expect(parsed?.attachmentKey).toBe("ATT123");
    expect(parsed?.entries[key]?.paragraphs[0]?.translatedText).toBe("你好世界。");
    expect(parseBilingualCacheFile("not-json")).toBeNull();
    // Stale v1 cache files from older segmentation must be cleanly invalidated
    expect(
      parseBilingualCacheFile(
        JSON.stringify({ schemaVersion: 1, attachmentKey: "ATT123", updatedAt: 1, entries: {} }),
      ),
    ).toBeNull();
  });

  it("blocks cloud MT APIs on protected PDFs and permits only local loopback LibreTranslate or explicit local_llm", () => {
    // Non-protected PDF allows cloud Google/Bing/DeepL
    expect(
      resolveBilingualPrivacyPolicy({
        requestedEngine: "google",
        isProtectedPdf: false,
      }).allowed,
    ).toBe(true);

    // Protected PDF blocks Google Translate, Bing, DeepL, and remote LibreTranslate
    const blockedGoogle = resolveBilingualPrivacyPolicy({
      requestedEngine: "google",
      isProtectedPdf: true,
      protectedReasons: ["Protected tag #confidential"],
    });
    expect(blockedGoogle.allowed).toBe(false);
    expect(blockedGoogle.blockedCloudTranslation).toBe(true);
    expect(blockedGoogle.reasons).toContain("Protected tag #confidential");

    const blockedRemoteLibre = resolveBilingualPrivacyPolicy({
      requestedEngine: "libretranslate",
      libreTranslateUrl: "https://libretranslate.com",
      isProtectedPdf: true,
    });
    expect(blockedRemoteLibre.allowed).toBe(false);

    // Local loopback LibreTranslate IS allowed on protected PDFs
    const allowedLocalLibre = resolveBilingualPrivacyPolicy({
      requestedEngine: "libretranslate",
      libreTranslateUrl: "http://127.0.0.1:5000",
      isProtectedPdf: true,
    });
    expect(allowedLocalLibre.allowed).toBe(true);
    expect(allowedLocalLibre.routedToLocalLibreTranslate).toBe(true);

    // Explicit local_llm fallback IS allowed on protected PDFs
    const allowedLocalLlm = resolveBilingualPrivacyPolicy({
      requestedEngine: "local_llm",
      isProtectedPdf: true,
    });
    expect(allowedLocalLlm.allowed).toBe(true);

    // Fail-closed when privacy metadata lookup itself failed
    const failClosed = resolveBilingualPrivacyPolicy({
      requestedEngine: "bing",
      isProtectedPdf: false,
      privacyCheckFailed: true,
    });
    expect(failClosed.allowed).toBe(false);
    expect(failClosed.blockedCloudTranslation).toBe(true);
  });
});

describe("bilingualReader — 100% offline Markdown & HTML exports", () => {
  it("exports side-by-side Markdown and standalone HTML safely with HTML escaping", () => {
    const page: BilingualPageTranslation = {
      attachmentKey: "ATT9",
      paperTitle: "Attention <Is> All You Need",
      pageNumber: 2,
      totalPages: 15,
      targetLang: "zh-CN",
      targetLangLabel: "简体中文 (Simplified Chinese)",
      engine: "bing",
      engineLabel: "Bing Translator (Free)",
      textHash: "deadbeef",
      paragraphs: [
        {
          id: "p2-0",
          index: 0,
          kind: "heading",
          sourceText: "2 Background",
          translatedText: "2 研究背景",
          anchorSnippet: "2 Background",
          hasMath: false,
        },
        {
          id: "p2-1",
          index: 1,
          kind: "paragraph",
          sourceText: "Recurrent models factor computation along symbol positions.",
          translatedText: "循环模型沿符号位置分解计算。",
          anchorSnippet: "Recurrent models factor computation",
          hasMath: false,
        },
        {
          id: "p2-2",
          index: 2,
          kind: "equation",
          sourceText: "h_t = f(h_{t-1}, x_t)",
          translatedText: "$$h_t = f(h_{t-1}, x_t)$$",
          anchorSnippet: "h_t = f",
          hasMath: true,
          untranslated: true,
        },
      ],
      translatedAt: 1700000000000,
      cachedPageNumbers: [2],
      fromCache: true,
    };

    const md = exportBilingualPagesToMarkdown([page]);
    expect(md).toContain("# Attention <Is> All You Need — Bilingual Reading Copy");
    expect(md).toContain("## Page 2");
    expect(md).toContain("### 2 研究背景");
    expect(md).toContain("**Original:** Recurrent models factor computation");
    expect(md).toContain("**Translation:** 循环模型沿符号位置分解计算。");
    expect(md).toContain("$$h_t = f(h_{t-1}, x_t)$$");

    const html = exportBilingualPagesToHtml([page]);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Attention &lt;Is&gt; All You Need");
    expect(html).toContain("循环模型沿符号位置分解计算。");
    expect(html).not.toContain("<script");
  });
});

// Helper to create synthetic PDF.js text spans in standard Letter (612×792) bottom-left coordinates
// from intuitive top-down normalized `[0..1]` positions.
function makeSpan(
  str: string,
  normX0: number,
  normYTop: number,
  normW: number,
  fontPt = 9.5,
  fontName = "g_body",
): PdfLayoutTextSpan {
  const pageW = 612;
  const pageH = 792;
  const tx = normX0 * pageW;
  const ty = pageH - normYTop * pageH - fontPt;
  return {
    str,
    transform: [fontPt, 0, 0, fontPt, tx, ty],
    width: normW * pageW,
    height: fontPt,
    fontName,
  };
}

describe("bilingualLayout — geometry-aware academic PDF segmentation", () => {
  it("cleanly separates MobiSys two-column captions, indented zero-parskip paragraphs, bullets, headings, and strips headers/footers/diagram labels", () => {
    const spans: PdfLayoutTextSpan[] = [
      // Top running header (y ~ 0.055)
      makeSpan("MOBISYS '24, June 3–7, 2024, Minato-ku, Tokyo, Japan", 0.08, 0.055, 0.28, 7.5, "g_small"),
      makeSpan(
        "Leming Shen, Qiang Yang, Kaiyan Cui, Yuanqing Zheng, Xiao-Yong Wei, Jianwei Liu, Jinsong Han",
        0.48,
        0.055,
        0.44,
        7.5,
        "g_small",
      ),

      // Figure 1 internal diagram labels in Left Column (y ~ 0.14 .. 0.44)
      makeSpan("Global Model", 0.34, 0.24, 0.09, 8.0, "g_fig"),
      makeSpan("Mobile Applications", 0.25, 0.33, 0.14, 8.2, "g_fig_bold"),
      makeSpan("- Voice Assistant", 0.27, 0.36, 0.11, 7.5, "g_fig"),
      makeSpan("- Health Monitoring", 0.27, 0.385, 0.12, 7.5, "g_fig"),
      makeSpan("- Image Classification", 0.27, 0.41, 0.13, 7.5, "g_fig"),
      makeSpan("- Activity Recognition", 0.27, 0.435, 0.13, 7.5, "g_fig"),

      // Figure 1 Caption (bold, centered in left column, y ~ 0.485)
      makeSpan("Figure 1: Heterogeneous models in federated learning.", 0.11, 0.485, 0.34, 9.2, "g_bold"),

      // Left Column Body Paragraph 1 right below caption (flush left x0=0.08, colRight=0.475)
      makeSpan("(TC) to transform heterogeneous client models into large models", 0.08, 0.515, 0.395, 9.5, "g_body"),
      makeSpan("that have the same size as the global model. Then, the server as-", 0.08, 0.533, 0.395, 9.5, "g_body"),
      makeSpan("signs different learned weight vectors to these dilated models and", 0.08, 0.551, 0.395, 9.5, "g_body"),
      makeSpan("aggregates them. Therefore, our system does not incur extra", 0.08, 0.569, 0.395, 9.5, "g_body"),
      makeSpan("overhead for resource-constrained clients.", 0.08, 0.587, 0.25, 9.5, "g_body"),

      // Left Column Body Paragraph 2 (ZERO extra vertical gap, first-line indented x0=0.098!)
      makeSpan("To deliver a practical system, we address three key technical", 0.098, 0.605, 0.377, 9.5, "g_body"),
      makeSpan("challenges: 1) How to learn the parameters of heterogeneous sub-", 0.08, 0.623, 0.395, 9.5, "g_body"),
      makeSpan("models via convolution while retaining prediction capability?", 0.08, 0.641, 0.37, 9.5, "g_body"),

      // Right Column Top continuation paragraph (x0=0.525, colRight=0.92)
      makeSpan("preserve its crucial information, without imposing extra", 0.525, 0.105, 0.395, 9.5, "g_body"),
      makeSpan("burden on resource-constrained mobile clients.", 0.525, 0.123, 0.28, 9.5, "g_body"),

      // Right Column Bullet 1
      makeSpan("• FedConv handles heterogeneous models with new technolo-", 0.532, 0.146, 0.388, 9.5, "g_body"),
      makeSpan("gies. Specifically, we propose a convolutional compression", 0.542, 0.164, 0.378, 9.5, "g_body"),
      makeSpan("module to compress the global model cleanly.", 0.542, 0.182, 0.28, 9.5, "g_body"),

      // Right Column Bullet 2
      makeSpan("• We evaluate FedConv based on Flower and conduct compre-", 0.532, 0.205, 0.388, 9.5, "g_body"),
      makeSpan("hensive evaluations with heterogeneous mobile devices.", 0.542, 0.223, 0.35, 9.5, "g_body"),

      // Right Column Section Heading
      makeSpan("2 MOTIVATION", 0.525, 0.262, 0.13, 10.5, "g_bold"),
      makeSpan("In this section, we underscore the necessity of model heteroge-", 0.525, 0.286, 0.395, 9.5, "g_body"),
      makeSpan("neity-aware FL systems and analyze prior work.", 0.525, 0.304, 0.29, 9.5, "g_body"),

      // Right Column Subsection Heading
      makeSpan("2.1 Necessity of Heterogeneous Models", 0.525, 0.34, 0.26, 9.8, "g_bold"),
      makeSpan("In a conventional FL system, all clients typically share the same", 0.525, 0.362, 0.395, 9.5, "g_body"),
      makeSpan("model architecture across heterogeneous edge devices.", 0.525, 0.38, 0.33, 9.5, "g_body"),

      // Bottom ACM copyright footer & page number (y ~ 0.87..0.95)
      makeSpan("© 2024 Copyright held by the owner/author(s). Publication rights licensed to ACM.", 0.08, 0.87, 0.38, 7.2, "g_small"),
      makeSpan("ACM ISBN 978-x-xxxx-xxxx-x/24/06... $15.00", 0.08, 0.885, 0.25, 7.2, "g_small"),
      makeSpan("https://doi.org/10.1145/3643832.3661880", 0.08, 0.90, 0.24, 7.2, "g_small"),
      makeSpan("399", 0.49, 0.945, 0.02, 8.5, "g_small"),
    ];

    const paras = segmentPdfPageFromGeometry({
      spans,
      pageWidth: 612,
      pageHeight: 792,
      pageNumber: 2,
    });

    const allJoined = paras.map((p) => p.text).join("\n");

    // 1. Running headers, diagram labels, copyright block, and page number MUST be completely absent
    expect(allJoined).not.toContain("MOBISYS");
    expect(allJoined).not.toContain("Leming Shen");
    expect(allJoined).not.toContain("Global Model");
    expect(allJoined).not.toContain("Mobile Applications");
    expect(allJoined).not.toContain("Voice Assistant");
    expect(allJoined).not.toContain("Health Monitoring");
    expect(allJoined).not.toContain("Image Classification");
    expect(allJoined).not.toContain("Activity Recognition");
    expect(allJoined).not.toContain("ACM ISBN");
    expect(allJoined).not.toContain("doi.org");
    expect(allJoined).not.toContain("399");

    // 2. Exact paragraph structure & true Left-Column -> Right-Column reading order
    expect(paras.map((p) => p.kind)).toEqual([
      "caption",    // Figure 1
      "paragraph",  // (TC) to transform...
      "paragraph",  // To deliver a practical system...
      "paragraph",  // preserve its crucial information...
      "list_item",  // • FedConv handles...
      "list_item",  // • We evaluate FedConv...
      "heading",    // 2 MOTIVATION
      "paragraph",  // In this section...
      "heading",    // 2.1 Necessity of Heterogeneous Models
      "paragraph",  // In a conventional FL system...
    ]);

    expect(paras[0]?.text).toBe("Figure 1: Heterogeneous models in federated learning.");
    expect(paras[1]?.text).toMatch(/^\(TC\) to transform heterogeneous client models/);
    expect(paras[1]?.text).toContain("assigns different learned");
    expect(paras[1]?.text).not.toContain("To deliver a practical system");
    expect(paras[2]?.text).toMatch(/^To deliver a practical system/);
    expect(paras[2]?.text).toContain("sub-models via convolution");
    expect(paras[4]?.text).toContain("technologies. Specifically");
    expect(paras[6]?.text).toBe("2 MOTIVATION");
    expect(paras[8]?.text).toBe("2.1 Necessity of Heterogeneous Models");
  });

  it("strips rotated arXiv margin stamps, review line numbers, and table cell scraps while isolating multi-line captions", () => {
    const spans: PdfLayoutTextSpan[] = [
      // Vertically rotated 90-degree arXiv stamp in left margin
      {
        str: "arXiv:2405.12345v2 [cs.LG] 14 May 2024",
        transform: [0, 10, -10, 0, 18, 300],
        width: 220,
        height: 10,
        fontName: "g_small",
      },
      // Review-draft margin line numbers outside contentLeft (~0.12)
      makeSpan("001", 0.05, 0.14, 0.02, 8.5, "g_small"),
      makeSpan("002", 0.05, 0.16, 0.02, 8.5, "g_small"),
      makeSpan("003", 0.05, 0.18, 0.02, 8.5, "g_small"),

      // Single-column body prose
      makeSpan("We compare all baselines under identical training budgets across five benchmarks.", 0.12, 0.14, 0.76, 10, "g_body"),
      makeSpan("Each model is trained for 200 epochs with cosine learning rate scheduling.", 0.12, 0.16, 0.72, 10, "g_body"),

      // Table caption + numeric table scraps beneath it
      makeSpan("Table 1: Accuracy (%) and latency (ms) across edge devices.", 0.14, 0.24, 0.65, 9.2, "g_bold"),
      makeSpan("Method", 0.16, 0.27, 0.10, 8.5, "g_small"),
      makeSpan("CIFAR-10", 0.42, 0.27, 0.12, 8.5, "g_small"),
      makeSpan("Latency", 0.68, 0.27, 0.10, 8.5, "g_small"),
      makeSpan("FedAvg", 0.16, 0.29, 0.10, 8.5, "g_small"),
      makeSpan("78.4%", 0.42, 0.29, 0.08, 8.5, "g_small"),
      makeSpan("42.1 ms", 0.68, 0.29, 0.09, 8.5, "g_small"),
      makeSpan("FedConv", 0.16, 0.31, 0.10, 8.5, "g_small"),
      makeSpan("89.2%", 0.42, 0.31, 0.08, 8.5, "g_small"),
      makeSpan("18.6 ms", 0.68, 0.31, 0.09, 8.5, "g_small"),

      // Body prose resuming below the table
      makeSpan("As shown in Table 1, our method reduces inference latency by more than half.", 0.12, 0.37, 0.76, 10, "g_body"),
      makeSpan("Moreover, accuracy improves consistently across every non-IID partition.", 0.12, 0.39, 0.70, 10, "g_body"),
    ];

    const paras = segmentPdfPageFromGeometry({
      spans,
      pageWidth: 612,
      pageHeight: 792,
      pageNumber: 6,
    });

    const joined = paras.map((p) => p.text).join("\n");
    expect(joined).not.toContain("arXiv:2405");
    expect(joined).not.toContain("001");
    expect(joined).not.toContain("78.4%");
    expect(joined).not.toContain("42.1 ms");

    expect(paras.map((p) => p.kind)).toEqual(["paragraph", "caption", "paragraph"]);
    expect(paras[1]?.text).toBe("Table 1: Accuracy (%) and latency (ms) across edge devices.");
    expect(paras[2]?.text).toMatch(/^As shown in Table 1,/);
  });

  it("also separates caption from body prose and strips ACM headers/footers in text-only fallback mode", () => {
    const rawFallback = [
      "MOBISYS '24, June 3–7, 2024, Minato-ku, Tokyo, Japan",
      "Leming Shen, Qiang Yang, Kaiyan Cui, Yuanqing Zheng, Xiao-Yong Wei, Jianwei Liu, Jinsong Han",
      "Figure 1: Heterogeneous models in federated learning.",
      "(TC) to transform heterogeneous client models into large models that have the same size.",
      "© 2024 Copyright held by the owner/author(s). Publication rights licensed to ACM.",
      "ACM ISBN 978-x-xxxx-xxxx-x/24/06... $15.00",
      "https://doi.org/10.1145/3643832.3661880",
      "399",
    ].join("\n");

    const paras = segmentPdfPageIntoParagraphs(rawFallback, 2);
    expect(paras.map((p) => p.kind)).toEqual(["caption", "paragraph"]);
    expect(paras[0]?.text).toBe("Figure 1: Heterogeneous models in federated learning.");
    expect(paras[1]?.text).toMatch(/^\(TC\) to transform heterogeneous client models/);
  });

  it("detects broken PDF ToUnicode CMap gibberish without false-flagging real multilingual academic text", () => {
    const garbledSamples = [
      "ĝ>ŽĐÁű øðÄ?ßŸÓ",
      "õŶɪðÁű ^ğajĝø ,ĠíĝaŽÖĢŶĞŽŻEúŚ?ɪɛ",
      "ŧĞŠÓŚīĢÉĵĝaŁÓĞ",
      "ÖÖøĢÓÁĥiŽŶ",
      "^ŽđŧivŽÉĞÙE ŽŶįwÁõaʌĞīĞðe",
      "ŽŶįŽúŻɪsŽŶŶŽ ŻwðÀČEŽŽ",
      "’űŽðÀčDŽÉĞű",
      "(cid:42)(cid:19)(cid:88)",
      "/g12 /g45 /g99",
    ];
    for (const s of garbledSamples) {
      expect(isGarbledPdfText(s), `Expected garbled: ${s}`).toBe(true);
    }

    const legitimateMultilingual = [
      "Fig. 4 illustrates the architecture of FedConv, consisting of three main modules.",
      "L'évaluation des réseaux de neurones convolutifs améliore la précision générale.",
      "Überblick über neuronale Netze für räumliche Daten und Optimierungsverfahren.",
      "Evaluación de modelos heterogéneos con información privada en dispositivos móviles.",
      "Ocena wydajności sieci neuronowych z różnorodnymi modelami na urządzeniach brzegowych.",
      "Öğrenme algoritmalarının dağıtılmış cihazlarda değerlendirilmesi ve hızlandırılması.",
      "Đánh giá mô hình học máy phân tán trên thiết bị di động với độ chính xác cao.",
      "联邦学习中的异构模型压缩与转置卷积膨胀方法研究。",
      "異種モデルを統合するフェデレーテッドラーニングの枠組み。",
      "이기종 모델을 위한 연합 학습 프레임워크 아키텍처 평가.",
      "Оценка производительности распределённых нейронных сетей.",
      "$$\\text{Attention}(Q, K, V) = \\text{softmax}(QK^T / \\sqrt{d_k})V$$",
    ];
    for (const s of legitimateMultilingual) {
      expect(isGarbledPdfText(s), `Expected clean text: ${s}`).toBe(false);
    }
  });

  it("cleanly handles Page 4 full-width Figure 4 with broken CMap labels, keeps 'Fig. 4 illustrates...' as prose, and merges inline superscripts", () => {
    const spans: PdfLayoutTextSpan[] = [
      // Running header
      makeSpan("MOBISYS '24, June 3–7, 2024, Minato-ku, Tokyo, Japan", 0.08, 0.055, 0.28, 7.5, "g_small"),
      makeSpan(
        "Leming Shen, Qiang Yang, Kaiyan Cui, Yuanqing Zheng, Xiao-Yong Wei, Jianwei Liu, Jinsong Han",
        0.48,
        0.055,
        0.44,
        7.5,
        "g_small",
      ),
      // Broken-CMap embedded diagram labels inside full-width Figure 4
      makeSpan("õŶɪðÁű ^ğajĝø ,ĠíĝaŽÖĢŶĞŽŻEúŚ?ɪɛ", 0.16, 0.14, 0.18, 7.5, "g_bad"),
      makeSpan("ŧĞŠÓŚīĢÉĵĝaŁÓĞ", 0.38, 0.16, 0.14, 7.5, "g_bad"),
      makeSpan("ÖÖøĢÓÁĥiŽŶ", 0.65, 0.18, 0.10, 7.5, "g_bad"),
      makeSpan("^ŽđŧivŽÉĞÙE ŽŶįwÁõaʌĞīĞðe", 0.34, 0.28, 0.20, 7.5, "g_bad"),
      // Clean bold 9.5pt diagram titles inside Figure 4 (MUST NOT impersonate headings or break figure exclusion!)
      makeSpan("Convolutional Compression", 0.30, 0.11, 0.18, 9.5, "g_fig_bold"),
      makeSpan("Heterogeneous Clients", 0.68, 0.11, 0.16, 9.5, "g_fig_bold"),
      makeSpan("Transposed Convolutional Dilation", 0.28, 0.41, 0.24, 9.5, "g_fig_bold"),
      makeSpan("Shrinkage Ratios", 0.44, 0.24, 0.11, 7.5, "g_fig"),
      // Full-width centered Figure 4 caption
      makeSpan("Figure 4: Framework architecture of FedConv.", 0.34, 0.455, 0.32, 9.2, "g_bold"),

      // Left column: Section 3 heading + prose starting with "Fig. 4 illustrates..."
      makeSpan("3 FRAMEWORK OVERVIEW", 0.08, 0.495, 0.22, 10.5, "g_bold"),
      makeSpan("Fig. 4 illustrates the architecture of FedConv, consisting of three", 0.08, 0.52, 0.395, 9.5, "g_body"),
      makeSpan("main modules: convolutional compression (§ 4.1), transposed convo-", 0.08, 0.538, 0.395, 9.5, "g_body"),
      makeSpan("lutional dilation (§ 4.2), and weighted average aggregation (§ 4.3).", 0.08, 0.556, 0.38, 9.5, "g_body"),

      // Left column Paragraph 2 (indented)
      makeSpan("The server first initializes a global model with an estimated mem-", 0.098, 0.574, 0.377, 9.5, "g_body"),
      makeSpan("ory requirement and records a set of shrinkage ratios (SR).", 0.08, 0.592, 0.36, 9.5, "g_body"),

      // Right column prose with inline superscript `budgets²` (small shifted span!)
      makeSpan("the server first broadcasts the size of the global model to all the", 0.525, 0.495, 0.395, 9.5, "g_body"),
      makeSpan("clients. Then, each client determines an appropriate SR for its", 0.525, 0.513, 0.395, 9.5, "g_body"),
      makeSpan("budgets", 0.525, 0.531, 0.045, 9.5, "g_body"),
      makeSpan("2", 0.571, 0.526, 0.006, 6.2, "g_body"),
      makeSpan("(e.g., GPU memory, network bandwidth) cleanly.", 0.581, 0.531, 0.28, 9.5, "g_body"),
    ];

    const res = analyzePdfPageFromGeometry({
      spans,
      pageWidth: 612,
      pageHeight: 792,
      pageNumber: 4,
    });

    expect(res.droppedGarbledLines).toBe(4);
    const allText = res.paragraphs.map((p) => p.text).join("\n");
    expect(allText).not.toContain("ŧĞŠÓŚīĢÉĵĝaŁÓĞ");
    expect(allText).not.toContain("Convolutional Compression");
    expect(allText).not.toContain("Heterogeneous Clients");
    expect(allText).not.toContain("Transposed Convolutional Dilation");
    expect(allText).not.toContain("Shrinkage Ratios");

    expect(res.paragraphs.map((p) => p.kind)).toEqual([
      "caption",   // Figure 4: Framework architecture of FedConv.
      "heading",   // 3 FRAMEWORK OVERVIEW
      "paragraph", // Fig. 4 illustrates... (MUST be prose, NOT caption!)
      "paragraph", // The server first initializes...
      "paragraph", // the server first broadcasts... with inline `budgets 2 (e.g., ...)`
    ]);
    expect(res.paragraphs[2]?.text).toMatch(/^Fig\. 4 illustrates the architecture of FedConv/);
    expect(res.paragraphs[4]?.text).toContain("budgets");
    expect(res.paragraphs[4]?.text).toContain("GPU memory");
  });

  it("handles fullwidth CJK sentinels, avoids currency false-math shielding, and decodes MyMemory HTML entities", () => {
    // Currency pairs must NOT be shielded as inline LaTeX math
    const currencyText = "Training costs $5 per GPU and saves $12 per run with $x > 0$.";
    const shielded = protectMathAndCodeTokens(currencyText);
    expect(shielded.tokens).toEqual(["$x > 0$"]);
    expect(shielded.maskedText).toContain("$5 per GPU and saves $12");

    // Fullwidth CJK digits/letters in restored sentinels
    const restoredCjk = restoreMathAndCodeTokens("当 ＺＸＭ０ＸＺ 时结果最优。", shielded.tokens);
    expect(restoredCjk).toBe("当 $x > 0$ 时结果最优。");

    // Fullwidth CJK batch separator recovery
    const splitCjk = splitBatchedTranslationOutput("第一段。\nＺＸＰ１ＸＺ\n第二段。", 2);
    expect(splitCjk).toEqual(["第一段。", "第二段。"]);

    // MyMemory HTML entity decoding & query-limit rejection
    expect(
      parseMyMemoryResponse({
        responseStatus: 200,
        responseData: { translatedText: "It&#39;s &quot;fast&quot; &amp; clean" },
      }),
    ).toBe('It\'s "fast" & clean');
    expect(
      parseMyMemoryResponse({
        responseStatus: 200,
        responseData: { translatedText: "QUERY LENGTH LIMIT EXCEEDED. MAX ALLOWED QUERY : 500 CHARS" },
      }),
    ).toBe("");

    // Google Translate clients5 mirror tuple `[["translated", "en"]]` must NOT append "en"
    expect(parseGoogleGtxResponse([["图 4 展示了 FedConv 的架构。", "en"]])).toBe(
      "图 4 展示了 FedConv 的架构。",
    );
    expect(parseGoogleGtxResponse(["图 4 展示了 FedConv 的架构。", "en"])).toBe(
      "图 4 展示了 FedConv 的架构。",
    );

    // Live Bing Web Translator HTML session parameter extraction
    const mockBingHtml =
      '<script>IG:"AB8436F906DF427AA3033A41F0A51BC2",foo</script><div data-iid="translator.5023"></div>' +
      '<script>var params_AbusePreventionHelper = [1796552296624,"AbCdEfGhIjKlMnOpQrStUvWxYz012345",3600000];</script>';
    expect(extractBingWebSessionParams(mockBingHtml)).toEqual({
      ig: "AB8436F906DF427AA3033A41F0A51BC2",
      iid: "translator.5023",
      key: "1796552296624",
      token: "AbCdEfGhIjKlMnOpQrStUvWxYz012345",
      ttlMs: 1_800_000,
    });

    // Long paragraph chunking for Bing (920 chars) & MyMemory (420 chars)
    const longPara = Array.from(
      { length: 12 },
      (_, i) => `Sentence ${i + 1} evaluates heterogeneous federated learning under tight memory budgets.`,
    ).join(" ");
    const myMemoryChunks = splitLongTextForEngine(longPara, 420);
    expect(myMemoryChunks.length).toBeGreaterThanOrEqual(3);
    expect(myMemoryChunks.every((c) => c.length <= 420)).toBe(true);
    expect(myMemoryChunks.join(" ")).toBe(longPara);

    // Short 2-3 char mojibake caught without flagging legitimate short European words
    expect(isGarbledPdfText("ĝ>Ž")).toBe(true);
    expect(isGarbledPdfText("ɪɛ")).toBe(true);
    expect(isGarbledPdfText("już")).toBe(false);
    expect(isGarbledPdfText("dağ")).toBe(false);
  });

  it("strips odd-page italic running titles and keeps 2-column order even under a huge full-width top figure", () => {
    const spans: PdfLayoutTextSpan[] = [
      // Odd-page distinct-font running paper title near top with large header gap
      makeSpan("FedConv: A Learning-on-Model Paradigm for Heterogeneous Clients", 0.20, 0.068, 0.60, 9.2, "g_italic"),
      // Full-width top figure caption spanning 65% of page
      makeSpan("Figure 5: Layer-wise parameter matrix reshaping.", 0.30, 0.66, 0.40, 9.2, "g_bold"),
      // Only 3 body lines in Left column & 3 body lines in Right column below Figure 5!
      makeSpan("Left col line one explains how each convolutional kernel is reshaped", 0.08, 0.72, 0.395, 9.5, "g_body"),
      makeSpan("into a compact representation before client-side local training runs", 0.08, 0.74, 0.395, 9.5, "g_body"),
      makeSpan("on memory-constrained smartphones.", 0.08, 0.76, 0.26, 9.5, "g_body"),
      makeSpan("Right col line one describes how the server applies transposed", 0.525, 0.72, 0.395, 9.5, "g_body"),
      makeSpan("convolutional dilation to recover uniform sub-model dimensions", 0.525, 0.74, 0.395, 9.5, "g_body"),
      makeSpan("prior to weighted average aggregation.", 0.525, 0.76, 0.28, 9.5, "g_body"),
    ];

    const paras = segmentPdfPageFromGeometry({
      spans,
      pageWidth: 612,
      pageHeight: 792,
      pageNumber: 5,
    });

    expect(paras.map((p) => p.kind)).toEqual(["caption", "paragraph", "paragraph"]);
    expect(paras[0]?.text).toBe("Figure 5: Layer-wise parameter matrix reshaping.");
    expect(paras[1]?.text).toMatch(/^Left col line one.*smartphones\.$/);
    expect(paras[2]?.text).toMatch(/^Right col line one.*aggregation\.$/);
  });

  it("never chops long real paragraphs at 950 chars, never merges across column gutters into right-col headings, stitches cross-column sentences, and preserves compound hyphens", () => {
    const spans: PdfLayoutTextSpan[] = [
      // Left column: 1,100+ char single paragraph (NO indent, NO gap) ending mid-sentence across gutter
      makeSpan("Previous solutions that generate heterogeneous models include knowledge", 0.085, 0.14, 0.395, 9.0, "g_body"),
      makeSpan("distillation, parameter sharing, and channel-level pruning across edge", 0.085, 0.155, 0.395, 9.0, "g_body"),
      makeSpan("devices. However, they suffer from severe information loss due to re-", 0.085, 0.170, 0.395, 9.0, "g_body"),
      makeSpan("moving entire channels or filters in the global model. Moreover, to de-", 0.085, 0.185, 0.395, 9.0, "g_body"),
      makeSpan("termine the pruning structure, clients must first receive the large", 0.085, 0.200, 0.395, 9.0, "g_body"),
      makeSpan("global model from the server and perform pruning locally, which raises", 0.085, 0.215, 0.395, 9.0, "g_body"),
      makeSpan("compute overhead significantly on memory-constrained smartphones and", 0.085, 0.230, 0.395, 9.0, "g_body"),
      makeSpan("embedded IoT sensors deployed across diverse network environments with", 0.085, 0.245, 0.395, 9.0, "g_body"),
      makeSpan("tight communication budgets and limited battery capacity during multi-", 0.085, 0.260, 0.395, 9.0, "g_body"),
      makeSpan("round federated training in real-world international deployments today.", 0.085, 0.275, 0.395, 9.0, "g_body"),
      makeSpan("In addition, existing works rely on static submodel extraction without", 0.085, 0.290, 0.395, 9.0, "g_body"),
      makeSpan("adapting to dynamic runtime capacity changes during local optimization,", 0.085, 0.305, 0.395, 9.0, "g_body"),
      makeSpan("which degrades overall convergence speed and model accuracy markedly.", 0.085, 0.320, 0.395, 9.0, "g_body"),
      makeSpan("Finally, these schemes still incur substantial latency overhead on clients.", 0.085, 0.335, 0.395, 9.0, "g_body"),

      // Left column Paragraph 2 (first-line indented + compound hyphen `learning-on-model` + incomplete at bottom!)
      makeSpan("Ideally, the heterogeneous sub-models should retain the infor-", 0.102, 0.350, 0.378, 9.0, "g_body"),
      makeSpan("mation of the global model based on a new learning-", 0.085, 0.365, 0.395, 9.0, "g_body"),
      makeSpan("on-model paradigm in Fed-", 0.085, 0.380, 0.395, 9.0, "g_body"),
      makeSpan("Conv that supports inter-", 0.085, 0.395, 0.395, 9.0, "g_body"),
      makeSpan("national edge deploy-", 0.085, 0.410, 0.395, 9.0, "g_body"),

      // Right column: top continues `deploy-` -> `ment`, then sits at EXACT SAME Y as Left Col with a 12pt heading!
      makeSpan("ment seamlessly across heterogeneous clients without extra overhead.", 0.518, 0.14, 0.395, 9.0, "g_body"),
      makeSpan("2 BACKGROUND & MOTIVATION", 0.518, 0.185, 0.24, 11.5, "g_bold"),
      makeSpan("We next analyze the fundamental bottlenecks of existing frameworks", 0.518, 0.210, 0.395, 9.0, "g_body"),
      makeSpan("and motivate our convolutional compression approach in full detail.", 0.518, 0.225, 0.395, 9.0, "g_body"),
      makeSpan("LSAR(Wi) = ρi · ∥Wi − Wfi∥2", 0.545, 0.260, 0.20, 9.0, "g_math"),
      makeSpan("(7)", 0.885, 0.260, 0.025, 9.0, "g_body"),
      makeSpan("where ρi denotes the pruning rate for client i.", 0.518, 0.295, 0.35, 9.0, "g_body"),

      // Page 1 ACM Reference Format & email lines (must be stripped!)
      makeSpan("{alice,bob}@university.edu", 0.28, 0.095, 0.20, 8.0, "g_small"),
      makeSpan("ACM Reference Format:", 0.085, 0.78, 0.16, 7.5, "g_small"),
      makeSpan("Alice et al. 2025. Paper Title. https://doi.org/10.1145/1234567.8901234", 0.085, 0.798, 0.38, 7.5, "g_small"),
    ];

    const paras = segmentPdfPageFromGeometry({
      spans,
      pageWidth: 612,
      pageHeight: 792,
      pageNumber: 1,
    });

    const allJoined = paras.map((p) => p.text).join("\n");
    expect(allJoined).not.toContain("@university.edu");
    expect(allJoined).not.toContain("ACM Reference Format");
    expect(allJoined).not.toContain("doi.org");

    expect(paras.map((p) => p.kind)).toEqual([
      "paragraph", // Entire 1,000+ char Paragraph 1 kept intact as ONE paragraph!
      "paragraph", // Paragraph 2 stitched seamlessly across Left -> Right column!
      "heading",   // 2 BACKGROUND & MOTIVATION (never merged across gutter into Left Col!)
      "paragraph", // We next analyze...
      "equation",  // LSAR(Wi) = ... (7) coalesced cleanly into ONE equation block!
      "paragraph", // where ρi denotes...
    ]);

    expect(paras[0]?.text.length).toBeGreaterThan(950);
    expect(paras[0]?.text).toMatch(/^Previous solutions.*overhead on clients\.$/);
    expect(paras[1]?.text).toContain("learning-on-model");
    expect(paras[1]?.text).toContain("FedConv");
    expect(paras[1]?.text).toContain("international");
    expect(paras[1]?.text).toContain("deployment seamlessly across heterogeneous clients");
    expect(paras[2]?.text).toBe("2 BACKGROUND & MOTIVATION");
    expect(paras[4]?.text).toContain("(7)");
  });

  it("persists sanitized Bilingual targetLang in config and excludes Algorithm pseudocode blocks cleanly", () => {
    const cfg = sanitizeBilingualReaderConfig({
      engine: "bing",
      targetLang: "zh-CN",
      autoTranslate: true,
    });
    expect(cfg.targetLang).toBe("zh-CN");
    const badCfg = sanitizeBilingualReaderConfig({
      targetLang: "javascript:alert(1)",
    });
    expect(badCfg.targetLang).toBeUndefined();

    const spans: PdfLayoutTextSpan[] = [
      makeSpan("Algorithm 1: Convolutional compression", 0.12, 0.14, 0.40, 9.2, "g_bold"),
      makeSpan("Input : Global round r, pre-training epochs ep", 0.12, 0.17, 0.45, 8.5, "g_small"),
      makeSpan("1 /* Configuration initialization */", 0.12, 0.19, 0.38, 8.5, "g_small"),
      makeSpan("2 if r == 1 then", 0.12, 0.21, 0.20, 8.5, "g_small"),
      makeSpan("3 Conv_i(r) ← Initialize_Conv(SR_i);", 0.14, 0.23, 0.35, 8.5, "g_small"),
      makeSpan("4 return P_i;", 0.12, 0.25, 0.18, 8.5, "g_small"),
      makeSpan("After executing Algorithm 1 on the server, every client receives a compact", 0.12, 0.31, 0.76, 10.0, "g_body"),
      makeSpan("sub-model that matches its exact memory and compute budget without overhead.", 0.12, 0.33, 0.74, 10.0, "g_body"),
    ];
    const paras = segmentPdfPageFromGeometry({
      spans,
      pageWidth: 612,
      pageHeight: 792,
      pageNumber: 6,
    });
    expect(paras.map((p) => p.kind)).toEqual(["caption", "paragraph"]);
    expect(paras[0]?.text).toBe("Algorithm 1: Convolutional compression");
    expect(paras[1]?.text).toMatch(/^After executing Algorithm 1 on the server/);
  });
});
