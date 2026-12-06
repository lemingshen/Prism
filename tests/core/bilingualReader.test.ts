import { describe, expect, it } from "vitest";
import {
  assembleAlignedBilingualPairs,
  BILINGUAL_ENGINE_CATALOG,
  buildBilingualCacheEntryKey,
  buildBatchedTranslationChunks,
  computePageTextHash,
  DEFAULT_BILINGUAL_READER_CONFIG,
  detectMyMemorySourceLang,
  exportBilingualPagesToHtml,
  exportBilingualPagesToMarkdown,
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

  it("classifies Markdown headings, splits oversized dense blocks, and avoids wrapping plain Unicode equations in $$", () => {
    const longSentence =
      "This experimental evaluation measures cross-domain generalization across heterogeneous academic benchmarks with rigorous ablation baselines. ";
    const denseBlock = longSentence.repeat(10).trim();
    const rawPage = [
      "## 4. Experimental Setup",
      "",
      denseBlock,
      "",
      "L = ∑ (y − ŷ) ∈ ℝ",
    ].join("\n");

    const paras = segmentPdfPageIntoParagraphs(rawPage, 5);
    expect(paras[0]?.kind).toBe("heading");
    expect(paras[0]?.text).toBe("4. Experimental Setup");
    // Oversized dense block (~1300 chars) split into 2 scannable paragraphs
    const proseBlocks = paras.filter((p) => p.kind === "paragraph");
    expect(proseBlocks.length).toBeGreaterThanOrEqual(2);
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
      schemaVersion: 1,
      attachmentKey: "ATT123",
      updatedAt: 1700000000000,
      entries: { [key]: samplePage },
    });
    const parsed = parseBilingualCacheFile(json);
    expect(parsed).not.toBeNull();
    expect(parsed?.attachmentKey).toBe("ATT123");
    expect(parsed?.entries[key]?.paragraphs[0]?.translatedText).toBe("你好世界。");
    expect(parseBilingualCacheFile("not-json")).toBeNull();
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
