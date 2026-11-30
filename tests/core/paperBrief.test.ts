import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPaperBriefPrompts,
  computeBriefSourceHash,
  decodeBriefFromNoteHtml,
  encodeBriefToNoteHtml,
  formatBriefAsPlainText,
  isBriefStale,
  parsePaperBriefRecord,
  parsePaperBriefResponse,
  pickNewestPaperBrief,
  PRISM_BRIEF_SCHEMA_VERSION,
  PRISM_BRIEF_TAG,
} from "../../src/core/paperBrief";
import { resolveModelCapabilities } from "../../src/core/providers/catalog";
import { buildSecretFreeSettingsBackup, parseSettingsBackup } from "../../src/core/settingsBackup";
import type { PrismPaperBrief } from "../../src/core/types";
import { itemPaneBriefSection } from "../../src/host/itemPaneBriefSection";
import { paperBriefManager } from "../../src/host/paperBriefManager";
import { providerStore } from "../../src/host/providerStore";

afterEach(() => {
  itemPaneBriefSection.unregister();
  paperBriefManager.destroy();
});

describe("Epic 16 — FR-16.2: Prism Brief JSON Schema & Prompt Builder", () => {
  it("parses strict JSON, fenced JSON, trailing-comma JSON, and snake_case LLM brief outputs", () => {
    const fenced = [
      "Here is the structured summary:",
      "```json",
      "{",
      '  "problem": "Recurrent sequence models limit parallelization on long sequences.",',
      '  "method": "Replaces recurrence entirely with multi-head scaled dot-product self-attention.",',
      '  "key_results": [',
      '    "- Achieves 28.4 BLEU on WMT 2014 EN-DE (+2.0 BLEU over prior best).",',
      '    "2. Trains in 3.5 days on 8 P100 GPUs at a fraction of prior compute.",',
      "  ],",
      '  "limitations": "Quadratic O(n^2) memory complexity with respect to sequence length.",',
      "}",
      "```",
    ].join("\n");

    const parsed = parsePaperBriefResponse(fenced, {
      itemKey: "PAPER_ATTN",
      model: "gpt-5-mini",
      providerName: "OpenAI",
      language: "en",
      sourceHash: "abc123def4560000",
      generatedAt: 1_760_000_000_000,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(PRISM_BRIEF_SCHEMA_VERSION);
    expect(parsed?.problem).toContain("Recurrent sequence models");
    expect(parsed?.method).toContain("multi-head scaled dot-product");
    expect(parsed?.keyResults).toEqual([
      "Achieves 28.4 BLEU on WMT 2014 EN-DE (+2.0 BLEU over prior best).",
      "Trains in 3.5 days on 8 P100 GPUs at a fraction of prior compute.",
    ]);
    expect(parsed?.limitations).toContain("Quadratic");
    expect(parsed?.model).toBe("gpt-5-mini");
    expect(parsed?.sourceHash).toBe("abc123def4560000");

    // Rejects garbage / non-JSON responses cleanly
    expect(
      parsePaperBriefResponse("Sorry, I cannot summarize this.", {
        itemKey: "PAPER_ATTN",
        model: "gpt-5-mini",
        language: "en",
        sourceHash: "abc123def4560000",
      }),
    ).toBeNull();

    // Handles <think> blocks + unescaped LaTeX backslashes inside JSON strings
    const latexAndThink = [
      "<think>Analyzing paper metrics...</think>",
      '{',
      '  "problem": "Standard attention scales as \\mathcal{O}(n^2) with \\alpha-decay.",',
      '  "method": "Introduces linear kernel \\phi(x) with \\log(n) memory.",',
      '  "keyResults": ["Improves perplexity by 1.4 on WikiText-103"],',
      '  "limitations": "Tested only up to 16k tokens."',
      '}',
    ].join("\n").replace(/\\\\/g, "\\");
    const parsedLatex = parsePaperBriefResponse(latexAndThink, {
      itemKey: "PAPER_LATEX",
      model: "deepseek-r1",
      language: "en",
      sourceHash: "1122334455667788",
    });
    expect(parsedLatex?.problem).toContain("\\mathcal{O}(n^2)");
    expect(parsedLatex?.method).toContain("\\phi(x)");
    expect(parsedLatex?.keyResults).toEqual(["Improves perplexity by 1.4 on WikiText-103"]);

    // Falls back gracefully when a model outputs labeled Markdown headings instead of JSON
    const markdownFallback = [
      "**Problem:** Clients hold heterogeneous clinical data across hospitals.",
      "**Method:** FedConv learns convolutional client adapters without sharing raw records.",
      "**Key Results:**",
      "- Improves macro-F1 by +6.4% across 4 non-IID benchmarks",
      "- Cuts communication rounds by 2.3x",
      "**Limitations:** Assumes synchronous client participation per round.",
    ].join("\n");
    const parsedMd = parsePaperBriefResponse(markdownFallback, {
      itemKey: "PAPER_MD",
      model: "qwen3:8b",
      language: "en",
      sourceHash: "9988776655443322",
    });
    expect(parsedMd?.problem).toContain("heterogeneous clinical data");
    expect(parsedMd?.method).toContain("FedConv");
    expect(parsedMd?.keyResults).toHaveLength(2);
    expect(parsedMd?.limitations).toContain("synchronous");
  });

  it("builds grounded prompts honoring user response language and formats clean copyable text", () => {
    const prompts = buildPaperBriefPrompts({
      paperTitle: "Attention Is All You Need",
      authorsYear: "Vaswani et al., 2017",
      venue: "NeurIPS",
      abstractNote: "We propose a new simple network architecture, the Transformer.",
      extractedExcerpt: "[Page 1]\nThe dominant sequence transduction models...",
      languageInstruction: "Write ALL JSON field values in Simplified Chinese (简体中文).",
    });
    expect(prompts.system).toContain('"keyResults"');
    expect(prompts.system).toContain("Simplified Chinese");
    expect(prompts.user).toContain("Attention Is All You Need");
    expect(prompts.user).toContain("NeurIPS");

    const brief: PrismPaperBrief = {
      version: 1,
      itemKey: "PAPER_1",
      problem: "Gap statement.",
      method: "Method statement.",
      keyResults: ["Result A (+5.2%)", "Result B (2x faster)"],
      limitations: "Evaluated on English datasets only.",
      generatedAt: 1_760_000_000_000,
      model: "gpt-5-mini",
      language: "en",
      sourceHash: "deadbeef12345678",
    };
    const copied = formatBriefAsPlainText(brief, {
      paperTitle: "Sample Paper",
      problem: "Problem",
      method: "Method",
      keyResults: "Key Results",
      limitations: "Limitations",
    });
    expect(copied).toContain("# Sample Paper");
    expect(copied).toContain("**Problem:** Gap statement.");
    expect(copied).toContain("- Result A (+5.2%)");
    expect(copied).toContain("**Limitations:** Evaluated on English datasets only.");
  });
});

describe("Epic 16 — FR-16.3: Stale-Hash Detection & Multi-Device Sync Note Round-Trip", () => {
  it("computes device-independent sourceHash and accurately detects PDF or abstract updates", () => {
    const baseHash = computeBriefSourceHash({
      itemKey: "ITEM_1",
      title: "Transformer Architecture",
      abstractNote: "Original abstract.",
      attachmentKey: "ATT_1",
      attachmentHash: "a1b2c3d4e5f6",
    });
    // Same synced MD5 hash on Device B yields the exact same sourceHash (no false stale badge)
    const deviceBHash = computeBriefSourceHash({
      itemKey: "ITEM_1",
      title: "Transformer Architecture",
      abstractNote: "Original abstract.",
      attachmentKey: "ATT_1",
      attachmentHash: "A1B2C3D4E5F6",
      fileSize: 999_999,
    });
    expect(deviceBHash).toBe(baseHash);
    expect(isBriefStale({ sourceHash: baseHash }, deviceBHash)).toBe(false);

    // Replacing PDF changes attachmentHash -> immediately marks brief stale
    const updatedPdfHash = computeBriefSourceHash({
      itemKey: "ITEM_1",
      title: "Transformer Architecture",
      abstractNote: "Original abstract.",
      attachmentKey: "ATT_1",
      attachmentHash: "ff0011223344",
    });
    expect(updatedPdfHash).not.toBe(baseHash);
    expect(isBriefStale({ sourceHash: baseHash }, updatedPdfHash)).toBe(true);

    // Completing Vision OCR on a scanned PDF also updates sourceHash so brief can refresh
    const postOcrHash = computeBriefSourceHash({
      itemKey: "ITEM_1",
      title: "Transformer Architecture",
      abstractNote: "Original abstract.",
      attachmentKey: "ATT_1",
      attachmentHash: "a1b2c3d4e5f6",
      ocrUpdatedAt: 1_760_000_500_000,
    });
    expect(isBriefStale({ sourceHash: baseHash }, postOcrHash)).toBe(true);
  });

  it("round-trips PrismPaperBrief through Zotero child-note HTML cleanly with Unicode & HTML escaping", () => {
    const original: PrismPaperBrief = {
      version: 1,
      itemKey: "PAPER_CJK",
      problem: '解决多模态长文档中 <formula> & "引文" 检索失真问题。',
      method: "提出层次化语义索引与视觉 OCR 联合框架。",
      keyResults: ["Recall@5 提升 +14.2%", "端到端延迟降低至 < 45ms"],
      limitations: "仅在中文与英文科技文献数据集上验证。",
      generatedAt: 1_760_123_456_789,
      model: "claude-haiku-4-5",
      providerName: "Claude",
      language: "zh-CN",
      sourceHash: "0123456789abcdef",
    };

    const html = encodeBriefToNoteHtml(original, "多模态检索与公式解析");
    expect(html).toContain('data-prism-brief="1"');
    expect(html).toContain('data-prism-brief-payload="1"');
    expect(html).toContain("<li>Recall@5 提升 +14.2%</li>");

    const decoded = decodeBriefFromNoteHtml(html, "FALLBACK");
    expect(decoded).toEqual(original);
    expect(parsePaperBriefRecord(decoded)).toEqual(original);

    // Deterministic newest selection across concurrent offline synced copies
    const older: PrismPaperBrief = { ...original, generatedAt: 1_760_000_000_000, problem: "Old" };
    const newer: PrismPaperBrief = { ...original, generatedAt: 1_760_999_999_999, problem: "New" };
    expect(pickNewestPaperBrief([older, newer, null])?.problem).toBe("New");
  });

  it("round-trips Item Pane Brief preferences inside secret-free settings backups", () => {
    const backup = buildSecretFreeSettingsBackup({
      version: "1.5.0",
      providers: [],
      activeProviderId: null,
      taskRouting: {},
      effortByProvider: {},
      preferences: {
        storageMode: "attachment",
        fontSize: 13,
        uiFontSize: 13,
        toggleShortcut: "Mod+Shift+P",
        maxToolSteps: 6,
        showCostEstimates: true,
        autoCompactEnabled: true,
        enableItemPaneBrief: false,
        autoGenerateBriefOnSelect: true,
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        uiLocale: "auto",
      },
      researchPersona: {
        enabled: true,
        globalInstructions: "",
        collectionInstructions: {},
        responseLanguage: "auto",
        customResponseLanguage: "",
        translationLanguage: "auto",
        customTranslationLanguage: "",
      },
      starterPrompts: [],
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    const parsed = parseSettingsBackup(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.preferences.enableItemPaneBrief).toBe(false);
      expect(parsed.backup.preferences.autoGenerateBriefOnSelect).toBe(true);
    }
  });
});

describe("Epic 16 — Host Brief Persistence, PrivacyGuard Blocking & ItemPaneManager Lifecycle", () => {
  it("blocks cloud auto-generation on protected papers and offers local model fallback (AC-2)", async () => {
    const prevZotero = (globalThis as Record<string, unknown>).Zotero;
    const listSpy = vi.spyOn(providerStore, "listSummaries").mockReturnValue([
      {
        id: "cloud-openai",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5-mini",
        hasApiKey: true,
        apiKeyRequired: true,
        capabilities: resolveModelCapabilities("openai", "openai", "gpt-5-mini"),
      },
      {
        id: "local-ollama",
        name: "Ollama",
        category: "other",
        apiStyle: "openai",
        baseUrl: "http://localhost:11434/v1",
        model: "qwen3:8b",
        hasApiKey: false,
        apiKeyRequired: false,
        capabilities: resolveModelCapabilities(
          "other",
          "openai",
          "qwen3:8b",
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
          model: "gpt-5-mini",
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
          model: "qwen3:8b",
          apiKeyRequired: false,
        };
      }
      return null;
    });
    const routingSpy = vi.spyOn(providerStore, "getTaskRouting").mockReturnValue({
      fast: "cloud-openai::gpt-5-mini",
    });
    const activeSpy = vi
      .spyOn(providerStore, "getActiveProviderId")
      .mockReturnValue("cloud-openai");
    const keySpy = vi.spyOn(providerStore, "resolveApiKey").mockReturnValue("sk-test");

    const mockPaper = {
      id: 701,
      key: "PAPER_SECRET",
      libraryID: 1,
      deleted: false,
      isRegularItem: () => true,
      isAttachment: () => false,
      getAttachments: () => [],
      getNotes: () => [],
      getField: (f: string) =>
        f === "title" ? "Unpublished Grant Proposal" : f === "abstractNote" ? "Top secret." : "",
      getTags: () => [{ tag: "Confidential" }],
      getCollections: () => [],
      hasTag: (tg: string) => tg === "Confidential",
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
      Items: { get: () => false },
    };

    const fetchNeverCalled = vi.fn();
    try {
      const res = await paperBriefManager.generateBrief({} as Window, mockPaper as never, {
        autoTrigger: true,
        runtime: { fetch: fetchNeverCalled },
      });
      expect(res.ok).toBe(false);
      expect(res.skippedAutoDueToPrivacy).toBe(true);
      expect(fetchNeverCalled).not.toHaveBeenCalled();
      expect(res.privacyBlocked?.providerName).toBe("OpenAI");
      expect(res.privacyBlocked?.localOptions).toEqual([
        { profileId: "local-ollama", providerName: "Ollama", model: "qwen3:8b" },
      ]);
    } finally {
      listSpy.mockRestore();
      getProfSpy.mockRestore();
      routingSpy.mockRestore();
      activeSpy.mockRestore();
      keySpy.mockRestore();
      (globalThis as Record<string, unknown>).Zotero = prevZotero;
    }
  });

  it("saves synced _ai_prism_brief child note, reloads across restarts with zero API calls, and registers ItemPaneManager cleanly", async () => {
    const prevZotero = (globalThis as Record<string, unknown>).Zotero;
    const prevIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    const prevPathUtils = (globalThis as Record<string, unknown>).PathUtils;

    const noteItems = new Map<
      number,
      {
        id: number;
        libraryID: number;
        parentID: number;
        deleted: boolean;
        html: string;
        tags: Set<string>;
        isNote: () => boolean;
        setNote: (h: string) => void;
        getNote: () => string;
        addTag: (t: string) => void;
        hasTag: (t: string) => boolean;
        save: () => Promise<number>;
      }
    >();
    let nextNoteId = 900;
    const childNoteIds: number[] = [];
    const diskStore = new Map<string, string>();
    const registeredSections = new Map<string, Record<string, unknown>>();
    const unregisterSection = vi.fn((key: string) => {
      registeredSections.delete(key);
      return true;
    });

    (globalThis as Record<string, unknown>).PathUtils = {
      join: (...parts: string[]) => parts.join("/"),
    };
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: vi.fn(async (p: string) => diskStore.has(p)),
      readUTF8: vi.fn(async (p: string) => diskStore.get(p) ?? ""),
      writeUTF8: vi.fn(async (p: string, d: string) => {
        diskStore.set(p, d);
        return d.length;
      }),
      makeDirectory: vi.fn(async () => {}),
    };

    class MockZoteroItem {
      id = 0;
      libraryID = 1;
      parentID = 0;
      deleted = false;
      html = "";
      tags = new Set<string>();
      constructor(public itemType: string) {}
      isNote() {
        return this.itemType === "note";
      }
      setNote(h: string) {
        this.html = h;
      }
      getNote() {
        return this.html;
      }
      addTag(t: string) {
        this.tags.add(t);
      }
      hasTag(t: string) {
        return this.tags.has(t);
      }
      async save() {
        if (!this.id) {
          this.id = nextNoteId++;
          childNoteIds.push(this.id);
        }
        noteItems.set(this.id, this);
        return this.id;
      }
    }

    let enableBriefPref = true;
    const mockPaper = {
      id: 801,
      key: "PAPER_SYNC",
      libraryID: 1,
      deleted: false,
      isRegularItem: () => true,
      isAttachment: () => false,
      getAttachments: () => [],
      getNotes: () => [...childNoteIds],
      getField: (f: string) => (f === "title" ? "Synced Brief Paper" : "Concise abstract."),
      hasTag: () => false,
    };

    (globalThis as Record<string, unknown>).Zotero = {
      locale: "en-US",
      Profile: { dir: "/zotero/profile" },
      Prefs: {
        get: (key: string) => {
          if (key.endsWith("enableItemPaneBrief")) return enableBriefPref;
          if (key.endsWith("autoGenerateBriefOnSelect")) return false;
          return undefined;
        },
        registerObserver: () => Symbol("obs"),
        unregisterObserver: () => {},
      },
      DB: {
        executeTransaction: async (fn: () => Promise<void>) => fn(),
      },
      Libraries: { userLibraryID: 1, get: () => ({ editable: true }) },
      Item: MockZoteroItem,
      Items: {
        get: (id: number) => noteItems.get(id) ?? false,
      },
      ItemPaneManager: {
        registerSection: vi.fn((opts: Record<string, unknown>) => {
          const id = String(opts.paneID);
          registeredSections.set(id, opts);
          return id;
        }),
        unregisterSection,
      },
    };

    try {
      const sourceHash = await paperBriefManager.computeCurrentSourceHash(mockPaper as never);
      const savedBrief: PrismPaperBrief = {
        version: 1,
        itemKey: "PAPER_SYNC",
        problem: "Long library triage takes too much time.",
        method: "Generates persistent structured briefs in Zotero Item Info pane.",
        keyResults: ["Zero repeat tokens on revisit", "Instant cross-device sync via child notes"],
        limitations: "Requires an LLM model configured in Settings.",
        generatedAt: 1_760_500_000_000,
        model: "gpt-5-mini",
        providerName: "OpenAI",
        language: "en",
        sourceHash,
      };

      await paperBriefManager.saveBrief(mockPaper as never, savedBrief);
      expect(childNoteIds).toHaveLength(1);
      expect(noteItems.get(childNoteIds[0]!)?.hasTag(PRISM_BRIEF_TAG)).toBe(true);

      // Simulate restart by destroying in-memory cache; brief reloads cleanly from synced child note
      paperBriefManager.destroy();
      const loaded = await paperBriefManager.loadCachedBrief(mockPaper as never);
      expect(loaded.brief?.problem).toBe(savedBrief.problem);
      expect(loaded.isStale).toBe(false);

      // Verify ItemPaneManager registration, enabled toggle, summary preview, and clean teardown
      const sectionId = itemPaneBriefSection.register("prism@lemingshen.github.io", {
        getModelsByProvider: () => ({}),
        getProviderRuntime: () => undefined,
        openFollowUpInPrism: vi.fn(),
        openSettingsProviders: vi.fn(),
      });
      expect(sectionId).toBe("prism-paper-brief");

      const section = registeredSections.get("prism-paper-brief") as {
        onItemChange: (args: {
          item: unknown;
          setEnabled: (v: boolean) => void;
          setSectionSummary: (s: string) => void;
        }) => void;
      };
      const setEnabled = vi.fn();
      const setSectionSummary = vi.fn();
      section.onItemChange({ item: mockPaper, setEnabled, setSectionSummary });
      expect(setEnabled).toHaveBeenCalledWith(true);
      expect(setSectionSummary).toHaveBeenCalledWith("Long library triage takes too much time.");

      // Master toggle disables the section cleanly
      enableBriefPref = false;
      setEnabled.mockClear();
      section.onItemChange({ item: mockPaper, setEnabled, setSectionSummary });
      expect(setEnabled).toHaveBeenCalledWith(false);

      itemPaneBriefSection.unregister();
      expect(unregisterSection).toHaveBeenCalledWith("prism-paper-brief");
    } finally {
      (globalThis as Record<string, unknown>).Zotero = prevZotero;
      (globalThis as Record<string, unknown>).IOUtils = prevIOUtils;
      (globalThis as Record<string, unknown>).PathUtils = prevPathUtils;
    }
  });
});
