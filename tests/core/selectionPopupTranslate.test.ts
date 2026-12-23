import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_BILINGUAL_READER_CONFIG,
  parseBilingualReaderConfigPref,
  sanitizeBilingualReaderConfig,
} from "../../src/core/bilingualReader";
import {
  buildContextAwareAiTranslationMessages,
  buildPopupTranslationCacheKey,
  cleanSelectionForPopupTranslation,
  extractSurroundingExcerpt,
  MAX_POPUP_SELECTION_CHARS,
  mergeTranslationIntoAnnotationComment,
  sanitizeAiTranslationOutput,
} from "../../src/core/selectionPopupTranslate";
import { bilingualReaderManager } from "../../src/host/bilingualReaderManager";

describe("selectionPopupTranslate — pure selection cleaning & comment merging", () => {
  it("rejoins PDF soft-hyphen wraps and collapses mid-line wraps while keeping paragraphs", () => {
    const raw =
      "Deep neural net-\nworks achieve strong generaliza-\ntion across tasks.\n\nSecond para-\ngraph with\u00ad soft hyphen\nand wrapped line.";
    const res = cleanSelectionForPopupTranslation(raw);
    expect(res.skippable).toBe(false);
    expect(res.truncated).toBe(false);
    expect(res.text).toBe(
      "Deep neural networks achieve strong generalization across tasks.\n\nSecond paragraph with soft hyphen and wrapped line.",
    );
  });

  it("preserves intentional compound hyphens before uppercase letters or digits", () => {
    const raw = "Large-scale\nCOVID-\n19 and Vision-\nLanguage models.";
    const res = cleanSelectionForPopupTranslation(raw);
    expect(res.skippable).toBe(false);
    expect(res.text).toBe("Large-scale COVID- 19 and Vision- Language models.");
  });

  it("skips empty, numeric, citation-bracket, punctuation-only, and single ASCII char selections", () => {
    expect(cleanSelectionForPopupTranslation("")).toMatchObject({ skippable: true });
    expect(cleanSelectionForPopupTranslation("   \n\t ")).toMatchObject({ skippable: true });
    expect(cleanSelectionForPopupTranslation("[12]")).toMatchObject({ skippable: true });
    expect(cleanSelectionForPopupTranslation("2024.05")).toMatchObject({ skippable: true });
    expect(cleanSelectionForPopupTranslation("— ( ) ...")).toMatchObject({ skippable: true });
    expect(cleanSelectionForPopupTranslation("a")).toMatchObject({ skippable: true });
    expect(cleanSelectionForPopupTranslation("X")).toMatchObject({ skippable: true });
  });

  it("allows single CJK characters and 2+ character words", () => {
    expect(cleanSelectionForPopupTranslation("猫")).toMatchObject({
      text: "猫",
      skippable: false,
      truncated: false,
    });
    expect(cleanSelectionForPopupTranslation("AI")).toMatchObject({
      text: "AI",
      skippable: false,
      truncated: false,
    });
  });

  it("truncates excessively long selections cleanly at a word boundary", () => {
    const longText = Array.from({ length: 800 }, (_, i) => `word${i}`).join(" ");
    const res = cleanSelectionForPopupTranslation(longText);
    expect(res.skippable).toBe(false);
    expect(res.truncated).toBe(true);
    expect(res.text.length).toBeLessThanOrEqual(MAX_POPUP_SELECTION_CHARS);
    expect(res.text.endsWith(" ")).toBe(false);
  });

  it("builds normalized deterministic popup translation cache keys", () => {
    expect(buildPopupTranslationCacheKey("abc123", "ZH-CN", "Google")).toBe(
      "google|zh-cn|abc123",
    );
  });

  it("merges translations into annotation comments without duplication", () => {
    expect(mergeTranslationIntoAnnotationComment("", "翻译结果")).toEqual({
      nextComment: "翻译结果",
      changed: true,
    });

    expect(mergeTranslationIntoAnnotationComment("Existing note", "翻译结果")).toEqual({
      nextComment: "Existing note\n\n翻译结果",
      changed: true,
    });

    expect(
      mergeTranslationIntoAnnotationComment("Existing note\n\n翻译结果", "翻译结果"),
    ).toEqual({
      nextComment: "Existing note\n\n翻译结果",
      changed: false,
    });

    expect(mergeTranslationIntoAnnotationComment("翻译结果", "  翻译结果  ")).toEqual({
      nextComment: "翻译结果",
      changed: false,
    });
  });
});

describe("bilingualReader — selection popup auto-translate config defaults", () => {
  it("enables text selection popup auto-translate by default and keeps annotation popup opt-in", () => {
    expect(DEFAULT_BILINGUAL_READER_CONFIG.selectionPopupAutoTranslate).toBe(true);
    expect(DEFAULT_BILINGUAL_READER_CONFIG.annotationPopupAutoTranslate).toBe(false);
  });

  it("persists and sanitizes popup auto-translate booleans cleanly", () => {
    const offBoth = sanitizeBilingualReaderConfig({
      selectionPopupAutoTranslate: false,
      annotationPopupAutoTranslate: true,
    });
    expect(offBoth.selectionPopupAutoTranslate).toBe(false);
    expect(offBoth.annotationPopupAutoTranslate).toBe(true);

    const parsed = parseBilingualReaderConfigPref(
      JSON.stringify({
        engine: "bing",
        selectionPopupAutoTranslate: false,
        annotationPopupAutoTranslate: true,
      }),
    );
    expect(parsed.engine).toBe("bing");
    expect(parsed.selectionPopupAutoTranslate).toBe(false);
    expect(parsed.annotationPopupAutoTranslate).toBe(true);
  });
});

describe("bilingualReaderManager.translateSelectionSnippet", () => {
  const originalFetch = globalThis.fetch;
  const originalZotero = (globalThis as unknown as { Zotero?: unknown }).Zotero;

  const installMockZotero = (
    prefsMap: Record<string, string | number | boolean> = {},
    itemsByKey: Record<string, Record<string, unknown>> = {},
  ) => {
    (globalThis as unknown as { Zotero: unknown }).Zotero = {
      Prefs: {
        get: (key: string) => prefsMap[key],
        set: (key: string, val: string | number | boolean) => {
          prefsMap[key] = val;
        },
        clear: (key: string) => {
          delete prefsMap[key];
        },
      },
      Libraries: { userLibraryID: 1 },
      Items: {
        getByLibraryAndKey: (_libId: number, key: string) => itemsByKey[key] ?? false,
      },
      Collections: {
        get: () => null,
        getByLibrary: () => [],
      },
    };
  };

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalZotero === undefined) {
      delete (globalThis as unknown as { Zotero?: unknown }).Zotero;
    } else {
      (globalThis as unknown as { Zotero?: unknown }).Zotero = originalZotero;
    }
    vi.restoreAllMocks();
  });

  it("translates via Google GTX, shields math/code spans, and serves subsequent calls from LRU cache", async () => {
    installMockZotero();
    const fetchMock = vi.fn().mockImplementation(async (_input: unknown, init?: RequestInit) => {
      const params = new URLSearchParams(String(init?.body ?? ""));
      const q = params.get("q") ?? "";
      // Echo translated prose while preserving masked math/code tokens
      const translated = q.replace("The loss is", "损失函数为");
      return new Response(JSON.stringify([[[translated, q]]]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as typeof globalThis.fetch;

    const first = await bilingualReaderManager.translateSelectionSnippet({
      text: "The loss is $L = x^2$ in `train.py`.",
      targetLang: "zh-CN",
      engine: "google",
      forceRetranslate: true,
    });

    expect(first.ok).toBe(true);
    expect(first.fromCache).toBe(false);
    expect(first.engine).toBe("google");
    expect(first.translatedText).toContain("损失函数为");
    expect(first.translatedText).toContain("$L = x^2$");
    expect(first.translatedText).toContain("`train.py`");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call hits in-memory LRU cache without another network request
    const cached = await bilingualReaderManager.translateSelectionSnippet({
      text: "The loss is $L = x^2$ in `train.py`.",
      targetLang: "zh-CN",
      engine: "google",
    });

    expect(cached.ok).toBe(true);
    expect(cached.fromCache).toBe(true);
    expect(cached.translatedText).toBe(first.translatedText);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fails over seamlessly from Google GTX to Bing Web Translator when Google errors", async () => {
    installMockZotero();
    let bingCalls = 0;
    const fetchMock = vi.fn().mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes("translate.googleapis.com") || url.includes("clients5.google.com")) {
        return new Response("Too Many Requests", { status: 429 });
      }
      if (url.includes("bing.com/translator")) {
        return new Response(
          '<script>IG:"AB8436F906DF427AA3033A41F0A51BC2",foo</script><div data-iid="translator.5023"></div>' +
            '<script>var params_AbusePreventionHelper = [1796552296624,"AbCdEfGhIjKlMnOpQrStUvWxYz012345",3600000];</script>',
          { status: 200, headers: { "Content-Type": "text/html" } },
        );
      }
      if (url.includes("ttranslatev3")) {
        bingCalls += 1;
        return new Response(JSON.stringify([{ translations: [{ text: "无缝切换译文" }] }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });
    globalThis.fetch = fetchMock as typeof globalThis.fetch;

    const res = await bilingualReaderManager.translateSelectionSnippet({
      text: "Seamless failover test sentence.",
      targetLang: "zh-CN",
      engine: "google",
      forceRetranslate: true,
    });

    expect(res.ok).toBe(true);
    expect(res.engine).toBe("bing");
    expect(res.fallbackUsed).toBe("Bing");
    expect(res.translatedText).toBe("无缝切换译文");
    expect(bingCalls).toBe(1);
  });

  it("blocks cloud popup translation fail-closed on protected PDFs under Local-Only Privacy Guardrail", async () => {
    installMockZotero(
      {
        "extensions.zotero.prism.privacyGuard": JSON.stringify({
          enabled: true,
          protectedTags: ["confidential"],
          protectedCollectionKeys: [],
        }),
      },
      {
        CONF1234: {
          key: "CONF1234",
          libraryID: 1,
          deleted: false,
          getField: (f: string) => (f === "title" ? "Confidential Manuscript" : ""),
          getTags: () => [{ tag: "confidential" }],
          getCollections: () => [],
        },
      },
    );
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof globalThis.fetch;

    const res = await bilingualReaderManager.translateSelectionSnippet({
      text: "Unpublished clinical trial results.",
      itemKey: "CONF1234",
      libraryID: 1,
      targetLang: "zh-CN",
      engine: "google",
      forceRetranslate: true,
    });

    expect(res.ok).toBe(false);
    expect(res.privacyBlocked).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("selectionPopupTranslate — AI-enhanced context-aware translation helpers & manager", () => {
  const originalFetch = globalThis.fetch;
  const originalZotero = (globalThis as unknown as { Zotero?: unknown }).Zotero;

  const installMockZotero = (
    prefsMap: Record<string, string | number | boolean> = {},
    itemsByKey: Record<string, Record<string, unknown>> = {},
  ) => {
    (globalThis as unknown as { Zotero: unknown }).Zotero = {
      Prefs: {
        get: (key: string) => prefsMap[key],
        set: (key: string, val: string | number | boolean) => {
          prefsMap[key] = val;
        },
        clear: (key: string) => {
          delete prefsMap[key];
        },
      },
      Libraries: { userLibraryID: 1 },
      Items: {
        getByLibraryAndKey: (_libId: number, key: string) => itemsByKey[key] ?? false,
      },
      Collections: {
        get: () => null,
        getByLibrary: () => [],
      },
    };
  };

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalZotero === undefined) {
      delete (globalThis as unknown as { Zotero?: unknown }).Zotero;
    } else {
      (globalThis as unknown as { Zotero?: unknown }).Zotero = originalZotero;
    }
    vi.restoreAllMocks();
  });

  it("extracts a centered surrounding excerpt around the selected text on long pages", () => {
    const prefix = "Intro background. ".repeat(120);
    const target = "FedConv uses heterogeneous client-side convolutional compression.";
    const suffix = "Following experimental evaluation details. ".repeat(120);
    const excerpt = extractSurroundingExcerpt(`${prefix}${target} ${suffix}`, target, 320);

    expect(excerpt).toContain(target);
    expect(excerpt.startsWith("…")).toBe(true);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(330);
  });

  it("builds strict translation-only messages grounded in paper metadata and page context", () => {
    const { systemPrompt, userPrompt } = buildContextAwareAiTranslationMessages({
      selectedText: "We vary the sample ratio from 1% to 25%.",
      targetLangLabel: "Simplified Chinese (简体中文)",
      paperContext: {
        title: "FedConv: A Learning-on-Model Paradigm",
        authors: "Shen et al.",
        year: "2024",
        abstract: "Federated learning on heterogeneous devices faces memory bottlenecks.",
        pageNumber: 8,
        surroundingPageText:
          "Section 5.3. We vary the sample ratio from 1% to 25%. Beyond the turning point, overfitting occurs.",
      },
    });

    expect(systemPrompt).toContain("Output ONLY the translated text");
    expect(systemPrompt).toContain("Simplified Chinese");
    expect(userPrompt).toContain("<paper_context>");
    expect(userPrompt).toContain("Title: FedConv: A Learning-on-Model Paradigm");
    expect(userPrompt).toContain("Citation: Shen et al. 2024");
    expect(userPrompt).toContain("Surrounding excerpt (Page 8):");
    expect(userPrompt).toContain("<selected_text>\nWe vary the sample ratio from 1% to 25%.\n</selected_text>");
  });

  it("sanitizes accidental outer markdown fences or XML wrapper tags", () => {
    expect(sanitizeAiTranslationOutput("```text\n我们调整了采样比例。\n```")).toBe(
      "我们调整了采样比例。",
    );
    expect(sanitizeAiTranslationOutput("<translation>我们调整了采样比例。</translation>")).toBe(
      "我们调整了采样比例。",
    );
    expect(sanitizeAiTranslationOutput("保留 $L = x^2$ 公式。")).toBe("保留 $L = x^2$ 公式。");
  });

  it("returns noAiProvider when no chatting AI profile is configured", async () => {
    installMockZotero({
      "extensions.zotero.prism.providers": "[]",
    });

    const res = await bilingualReaderManager.translateSelectionWithAiContext({
      text: "Sample academic sentence.",
      targetLang: "zh-CN",
    });

    expect(res.ok).toBe(false);
    expect(res.noAiProvider).toBe(true);
  });

  it("streams AI-enhanced translation using paper context via active chat AI and caches result", async () => {
    const profile = {
      id: "openai-test",
      name: "OpenAI Test",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKeyRequired: false,
    };
    installMockZotero(
      {
        "extensions.zotero.prism.providers": JSON.stringify([profile]),
        "extensions.zotero.prism.activeProviderId": "openai-test",
      },
      {
        PAPER001: {
          key: "PAPER001",
          libraryID: 1,
          deleted: false,
          getField: (f: string) =>
            f === "title"
              ? "FedConv: A Learning-on-Model Paradigm"
              : f === "abstractNote"
                ? "Heterogeneous federated learning via convolutional compression."
                : f === "date"
                  ? "2024"
                  : "",
          getCreators: () => [{ lastName: "Shen" }],
          getTags: () => [],
          getCollections: () => [],
        },
      },
    );

    let capturedBody = "";
    const fetchMock = vi.fn().mockImplementation(async (_url: unknown, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "");
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: "我们将" } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: { content: "采样比例从 1% 调整至 25%。" } }] })}\n\n`,
        `data: [DONE]\n\n`,
      ].join("");
      return new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    });
    globalThis.fetch = fetchMock as typeof globalThis.fetch;

    const deltas: string[] = [];
    const first = await bilingualReaderManager.translateSelectionWithAiContext({
      text: "We vary the sample ratio from 1% to 25%.",
      itemKey: "PAPER001",
      libraryID: 1,
      targetLang: "zh-CN",
      forceRetranslate: true,
      onTextDelta: (acc) => deltas.push(acc),
    });

    expect(first.ok).toBe(true);
    expect(first.aiEnhanced).toBe(true);
    expect(first.fromCache).toBe(false);
    expect(first.translatedText).toBe("我们将采样比例从 1% 调整至 25%。");
    expect(deltas.length).toBeGreaterThan(0);
    expect(capturedBody).toContain("FedConv: A Learning-on-Model Paradigm");
    expect(capturedBody).toContain("Heterogeneous federated learning");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Subsequent toggle back hits LRU cache with zero extra tokens
    const cached = await bilingualReaderManager.translateSelectionWithAiContext({
      text: "We vary the sample ratio from 1% to 25%.",
      itemKey: "PAPER001",
      libraryID: 1,
      targetLang: "zh-CN",
    });
    expect(cached.ok).toBe(true);
    expect(cached.aiEnhanced).toBe(true);
    expect(cached.fromCache).toBe(true);
    expect(cached.translatedText).toBe(first.translatedText);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks cloud AI-enhanced popup translation fail-closed on protected PDFs", async () => {
    const cloudProfile = {
      id: "openai-cloud",
      name: "OpenAI Cloud",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o",
      apiKeyRequired: false,
    };
    installMockZotero(
      {
        "extensions.zotero.prism.providers": JSON.stringify([cloudProfile]),
        "extensions.zotero.prism.activeProviderId": "openai-cloud",
        "extensions.zotero.prism.privacyGuard": JSON.stringify({
          enabled: true,
          protectedTags: ["confidential"],
          protectedCollectionKeys: [],
        }),
      },
      {
        CONF9999: {
          key: "CONF9999",
          libraryID: 1,
          deleted: false,
          getField: (f: string) => (f === "title" ? "Confidential Study" : ""),
          getCreators: () => [],
          getTags: () => [{ tag: "confidential" }],
          getCollections: () => [],
        },
      },
    );

    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as typeof globalThis.fetch;

    const res = await bilingualReaderManager.translateSelectionWithAiContext({
      text: "Proprietary clinical cohort data.",
      itemKey: "CONF9999",
      libraryID: 1,
      targetLang: "zh-CN",
      forceRetranslate: true,
    });

    expect(res.ok).toBe(false);
    expect(res.privacyBlocked).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
