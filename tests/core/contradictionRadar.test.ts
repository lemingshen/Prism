import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildContradictionDraftPrompts,
  buildContradictionPaperExcerpt,
  buildContradictionRadarPrompts,
  countRadarStances,
  exportContradictionRadarToMarkdown,
  MAX_CONTRADICTION_PAPERS,
  MIN_CONTRADICTION_PAPERS,
  parseAndGroundContradictionRadarResponse,
  sanitizeContradictionRadarReport,
  verifyPositionGrounding,
  type ContradictionPaperEvidenceInput,
} from "../../src/core/contradictionRadar";
import {
  appendNode,
  createEmptyStore,
  mergePaperChatStores,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import { exportLiteratureReviewToDocx } from "../../src/core/extraction";
import { contradictionRadarManager } from "../../src/host/contradictionRadarManager";
import { providerStore } from "../../src/host/providerStore";

function makeSampleEvidences(): ContradictionPaperEvidenceInput[] {
  return [
    {
      meta: {
        itemKey: "PAPER_ALPHA",
        libraryID: 1,
        attachmentKey: "PDF_ALPHA",
        title: "LoRA Rank Scaling in Long-Context Models",
        authorsYear: "Zhang et al., 2024",
        year: "2024",
        doi: "10.1000/alpha",
        hasFullText: true,
      },
      abstractText: "We study low-rank adaptation scaling across long-context benchmarks.",
      pages: [
        {
          pageNumber: 1,
          text: "Introduction. Low-rank adaptation reduces memory cost during fine-tuning of large language models.",
        },
        {
          pageNumber: 6,
          text: "Section 4.2 Results. Increasing LoRA rank beyond r=16 degrades out-of-domain generalization by 3.4 points on small biomedical corpora under 50k tokens.",
        },
      ],
      matrixHints: [
        {
          columnName: "Key Finding",
          value: "Rank > 16 degrades generalization on small corpora",
          pageNumber: 6,
          quoteSnippet: "Increasing LoRA rank beyond r=16 degrades out-of-domain generalization",
        },
      ],
    },
    {
      meta: {
        itemKey: "PAPER_BETA",
        libraryID: 1,
        attachmentKey: "PDF_BETA",
        title: "High-Rank Adapters for Multi-Task Code Reasoning",
        authorsYear: "Patel et al., 2025",
        year: "2025",
        doi: "10.1000/beta",
        hasFullText: true,
      },
      abstractText: "High-rank adapters match full fine-tuning on large multi-task datasets.",
      pages: [
        {
          pageNumber: 1,
          text: "Low-rank adaptation reduces memory cost and training footprint relative to full fine-tuning.",
        },
        {
          pageNumber: 8,
          text: "Across 2M multi-task code examples, raising LoRA rank from r=16 to r=128 monotonically improves pass@1 accuracy by 6.1% with zero overfitting.",
        },
      ],
    },
    {
      meta: {
        itemKey: "PAPER_GAMMA",
        libraryID: 1,
        title: "Parameter-Efficient Fine-Tuning Survey (Abstract Only)",
        authorsYear: "Chen et al., 2024",
        year: "2024",
        hasFullText: false,
      },
      abstractText:
        "Parameter-efficient fine-tuning consistently lowers GPU memory usage by more than 60% compared with full parameter updates across all evaluated transformer families.",
      pages: [],
    },
  ];
}

describe("Epic 19 — Cross-Paper Contradiction & Consensus Radar core engine", () => {
  it("builds bounded paper excerpts with [Page N] markers and matrix hints", () => {
    const evidences = makeSampleEvidences();
    const excerpt = buildContradictionPaperExcerpt(evidences[0]!, 4000);
    expect(excerpt).toContain("[Abstract]");
    expect(excerpt).toContain("[Extracted Matrix Summary]");
    expect(excerpt).toContain("[Page 6]");
    expect(excerpt).toContain("degrades out-of-domain generalization");

    const prompts = buildContradictionRadarPrompts({
      papers: evidences,
      scopeLabel: "Collection: PEFT Scaling",
      focusQuery: "Does higher LoRA rank improve generalization?",
      responseLanguage: "Chinese (Simplified)",
    });
    expect(MIN_CONTRADICTION_PAPERS).toBe(2);
    expect(MAX_CONTRADICTION_PAPERS).toBe(30);
    expect(prompts.systemPrompt).toContain("direct_contradiction");
    expect(prompts.systemPrompt).toContain("conditional_divergence");
    expect(prompts.systemPrompt).toContain("consensus");
    expect(prompts.systemPrompt).toContain("Chinese (Simplified)");
    expect(prompts.userPrompt).toContain('paperItemKey="PAPER_ALPHA"');
    expect(prompts.userPrompt).toContain('paperItemKey="PAPER_BETA"');
    expect(prompts.userPrompt).toContain("Does higher LoRA rank improve generalization?");
  });

  it("verifies verbatim PDF quotes, abstract-only quotes, and rejects hallucinated quotes", () => {
    const [alpha, , gamma] = makeSampleEvidences();

    // 1. Exact PDF page quote match
    const exactAnchor = verifyPositionGrounding(
      alpha!,
      "Increasing LoRA rank beyond r=16 degrades out-of-domain generalization by 3.4 points on small biomedical corpora",
      6,
    );
    expect(exactAnchor).not.toBeNull();
    expect(exactAnchor?.itemKey).toBe("PAPER_ALPHA");
    expect(exactAnchor?.attachmentKey).toBe("PDF_ALPHA");
    expect(exactAnchor?.pageNumber).toBe(6);
    expect(exactAnchor?.pageIndex).toBe(5);
    expect(exactAnchor?.matchConfidence).toBeGreaterThanOrEqual(0.95);

    // 2. Abstract-only paper verification
    const absAnchor = verifyPositionGrounding(
      gamma!,
      "consistently lowers GPU memory usage by more than 60% compared with full parameter updates",
      1,
    );
    expect(absAnchor).not.toBeNull();
    expect(absAnchor?.itemKey).toBe("PAPER_GAMMA");
    expect(absAnchor?.label).toContain("Abstract");

    // 3. Strictly rejects completely hallucinated quote
    const fabricated = verifyPositionGrounding(
      alpha!,
      "Quantum annealing transformers achieve 99.9% accuracy on astrophysics benchmarks without pretraining.",
      6,
    );
    expect(fabricated).toBeNull();
  });

  it("parses JSON synthesis, grounds citations, drops hallucinated claims, and sorts stances", () => {
    const evidences = makeSampleEvidences();
    const llmRaw = [
      "```json",
      JSON.stringify({
        title: "LoRA Rank Scaling & Memory Efficiency Radar",
        themes: [
          {
            theme: "Memory efficiency of low-rank adaptation",
            stance: "consensus",
            rootCause: "Replicated Finding",
            summary:
              "Both full-text and survey studies agree that low-rank adaptation substantially reduces fine-tuning memory footprint.",
            positions: [
              {
                paperIndex: 1,
                paperItemKey: "PAPER_ALPHA",
                stanceLabel: "Lower memory cost",
                claim: "LoRA lowers training memory requirements for LLMs.",
                conditions: "Long-context LLM fine-tuning",
                pageNumber: 1,
                quote: "Low-rank adaptation reduces memory cost during fine-tuning of large language models.",
              },
              {
                paperIndex: 3,
                paperItemKey: "PAPER_GAMMA",
                stanceLabel: "60%+ GPU savings",
                claim: "PEFT lowers GPU memory usage by over 60% versus full updates.",
                conditions: "Survey across transformer families",
                pageNumber: 1,
                quote:
                  "Parameter-efficient fine-tuning consistently lowers GPU memory usage by more than 60% compared with full parameter updates",
              },
            ],
            openQuestions: ["How do memory savings scale with 1M-token KV caches?"],
          },
          {
            theme: "Effect of increasing LoRA rank beyond r=16",
            stance: "direct_contradiction",
            rootCause: "Dataset Scale",
            summary:
              "Zhang et al. observe generalization degradation above r=16 on small biomedical corpora, whereas Patel et al. find monotonic pass@1 gains up to r=128 on 2M code examples.",
            positions: [
              {
                paperIndex: 1,
                paperItemKey: "PAPER_ALPHA",
                stanceLabel: "Degrades above r=16",
                claim: "Raising LoRA rank beyond r=16 harms out-of-domain accuracy by 3.4 points.",
                conditions: "Biomedical corpora < 50k tokens",
                pageNumber: 6,
                quote:
                  "Increasing LoRA rank beyond r=16 degrades out-of-domain generalization by 3.4 points on small biomedical corpora under 50k tokens.",
              },
              {
                paperIndex: 2,
                paperItemKey: "PAPER_BETA",
                stanceLabel: "Improves up to r=128",
                claim: "Higher LoRA rank up to r=128 improves pass@1 accuracy by 6.1%.",
                conditions: "2M multi-task code examples",
                pageNumber: 8,
                quote:
                  "raising LoRA rank from r=16 to r=128 monotonically improves pass@1 accuracy by 6.1% with zero overfitting.",
              },
              {
                paperIndex: 2,
                paperItemKey: "PAPER_BETA",
                stanceLabel: "Hallucinated claim",
                claim: "Claims LoRA requires quantum hardware.",
                pageNumber: 8,
                quote: "Quantum hardware accelerators are mandatory for adapter convergence in 2029.",
              },
              {
                paperItemKey: "NON_EXISTENT_KEY",
                stanceLabel: "Phantom paper",
                claim: "Invented paper should be dropped.",
                pageNumber: 1,
                quote: "Invented quote.",
              },
            ],
            openQuestions: [
              "At what exact token count does higher LoRA rank flip from harmful to beneficial?",
            ],
          },
        ],
      }),
      "```",
    ].join("\n");

    const parsed = parseAndGroundContradictionRadarResponse({
      rawText: llmRaw,
      evidences,
      scopeLabel: "3 selected papers",
      focusQuery: "LoRA rank scaling",
      modelLabel: "Claude · claude-sonnet",
      libraryID: 1,
      now: 1_730_000_000_000,
    });

    expect(parsed).not.toBeNull();
    const { report, markdownSummary, allCitations } = parsed!;

    // Sorted: direct_contradiction FIRST, consensus SECOND
    expect(report.themes.map((t) => t.stance)).toEqual(["direct_contradiction", "consensus"]);
    expect(report.droppedUngroundedCount).toBe(2); // 1 hallucinated quote + 1 phantom paper
    expect(report.themes[0]!.positions).toHaveLength(2);
    expect(report.themes[0]!.positions.every((p) => p.groundingStatus === "verified")).toBe(true);
    expect(report.themes[0]!.positions[0]!.citations[0]!.pageNumber).toBe(6);
    expect(report.themes[0]!.positions[1]!.citations[0]!.pageNumber).toBe(8);

    const counts = countRadarStances(report.themes);
    expect(counts).toEqual({
      total: 2,
      direct_contradiction: 1,
      conditional_divergence: 0,
      consensus: 1,
    });

    // Markdown export + Word OOXML (.docx) export sanity check
    expect(markdownSummary).toContain("# LoRA Rank Scaling & Memory Efficiency Radar");
    expect(markdownSummary).toContain("[Direct Contradiction]");
    expect(markdownSummary).toContain("## Verified Source Passages");
    expect(allCitations.length).toBeGreaterThanOrEqual(4);

    const docxBytes = exportLiteratureReviewToDocx(markdownSummary, {
      title: report.title,
      citations: allCitations,
    });
    expect(docxBytes.byteLength).toBeGreaterThan(200);
    // Standard ZIP/OOXML magic header: "PK\x03\x04"
    expect(docxBytes[0]).toBe(0x50);
    expect(docxBytes[1]).toBe(0x4b);

    // One-click Related Work / Discussion draft prompt & citation catalog
    const draftPrompt = buildContradictionDraftPrompts({
      report,
      kind: "related_work",
      responseLanguage: "English",
    });
    expect(draftPrompt.citationCatalog.length).toBeGreaterThanOrEqual(4);
    expect(draftPrompt.systemPrompt).toContain("Related Work");
    expect(draftPrompt.userPrompt).toContain("[1]");
    expect(draftPrompt.userPrompt).toContain("[2]");

    const discussionPrompt = buildContradictionDraftPrompts({
      report,
      kind: "discussion",
    });
    expect(discussionPrompt.systemPrompt).toContain("Discussion");
  });

  it("persists and merges ChatNode.contradictionRadar (including draftParagraph) across devices", () => {
    const evidences = makeSampleEvidences();
    const parsed = parseAndGroundContradictionRadarResponse({
      rawText: JSON.stringify({
        title: "Synced Radar",
        themes: [
          {
            theme: "Memory savings",
            stance: "consensus",
            summary: "Consistent reduction in training memory.",
            positions: [
              {
                paperItemKey: "PAPER_ALPHA",
                claim: "Low-rank adaptation reduces memory cost.",
                pageNumber: 1,
                quote: "Low-rank adaptation reduces memory cost during fine-tuning of large language models.",
              },
            ],
            openQuestions: [],
          },
        ],
      }),
      evidences,
      scopeLabel: "2 papers",
      now: 1_730_000_000_000,
    });
    expect(parsed).not.toBeNull();
    const baseReport = parsed!.report;

    // Device A creates a session with a radar node
    const storeA = createEmptyStore("PAPER_ALPHA", "paper", 1_730_000_000_000);
    const sessionId = storeA.activeSessionId!;
    const baseSess = storeA.sessions[sessionId]!;
    const userRes = appendNode(baseSess, {
      parentId: null,
      role: "user",
      parts: [{ type: "markdown", text: "/contradictions" }],
      now: 1_730_000_000_000,
    });
    const assistantRes = appendNode(userRes.session, {
      parentId: userRes.node.id,
      role: "assistant",
      parts: [{ type: "markdown", text: parsed!.markdownSummary }],
      citations: parsed!.allCitations,
      contradictionRadar: baseReport,
      now: 1_730_000_000_100,
    });
    const assistantNodeId = assistantRes.node.id;
    storeA.sessions[sessionId] = assistantRes.session;

    // Serialize -> parse round-trip
    const persisted = sanitizeStoreForPersistence(storeA);
    const serialized = JSON.stringify(persisted);
    const rehydrated = parsePaperChatStore(JSON.parse(serialized), "PAPER_ALPHA");
    expect(rehydrated).not.toBeNull();
    const nodeA = rehydrated!.sessions[sessionId]?.nodes[assistantNodeId];
    expect(nodeA?.contradictionRadar?.id).toBe(baseReport.id);
    expect(nodeA?.contradictionRadar?.themes).toHaveLength(1);
    expect(sanitizeContradictionRadarReport(nodeA?.contradictionRadar)?.title).toBe("Synced Radar");

    // Device B generates a draftParagraph on the same node
    const draftReport = {
      ...baseReport,
      updatedAt: baseReport.updatedAt + 5000,
      draftParagraph: {
        kind: "related_work" as const,
        markdown: "Prior work consistently confirms memory reductions under LoRA [1].",
        citations: parsed!.allCitations,
        generatedAt: baseReport.updatedAt + 5000,
        modelLabel: "Claude",
      },
    };
    const storeB = parsePaperChatStore(JSON.parse(serialized), "PAPER_ALPHA");
    expect(storeB).not.toBeNull();
    storeB!.sessions[sessionId]!.nodes[assistantNodeId]!.contradictionRadar = draftReport;
    storeB!.sessions[sessionId]!.updatedAt += 5000;

    // Cross-device merge preserves draftParagraph
    const merged = mergePaperChatStores(rehydrated!, storeB!);
    const mergedNode = merged.sessions[sessionId]?.nodes[assistantNodeId];
    expect(mergedNode?.contradictionRadar?.draftParagraph?.kind).toBe("related_work");
    expect(mergedNode?.contradictionRadar?.draftParagraph?.markdown).toContain("[1]");
  });

  it("includes draftParagraph in exported Markdown when present", () => {
    const evidences = makeSampleEvidences();
    const parsed = parseAndGroundContradictionRadarResponse({
      rawText: JSON.stringify({
        title: "With Draft Export",
        themes: [
          {
            theme: "Memory cost",
            stance: "consensus",
            summary: "Shared reduction.",
            positions: [
              {
                paperItemKey: "PAPER_ALPHA",
                claim: "Reduces memory cost.",
                pageNumber: 1,
                quote: "Low-rank adaptation reduces memory cost during fine-tuning of large language models.",
              },
            ],
          },
        ],
      }),
      evidences,
      scopeLabel: "2 papers",
    });
    expect(parsed).not.toBeNull();
    const withDraft = {
      ...parsed!.report,
      draftParagraph: {
        kind: "discussion" as const,
        markdown: "These findings indicate strong convergence on memory efficiency [1].",
        citations: parsed!.allCitations,
        generatedAt: Date.now(),
      },
    };
    const exported = exportContradictionRadarToMarkdown(withDraft);
    expect(exported.markdown).toContain("## Discussion Paragraph Draft");
    expect(exported.markdown).toContain("strong convergence on memory efficiency [1]");
  });
});

describe("Epic 19 — ContradictionRadarManager Privacy Guardrail (NFR-4)", () => {
  const originalZotero = (globalThis as Record<string, unknown>).Zotero;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalZotero === undefined) {
      delete (globalThis as Record<string, unknown>).Zotero;
    } else {
      (globalThis as Record<string, unknown>).Zotero = originalZotero;
    }
  });

  it("fails closed and blocks cloud synthesis when any selected paper is protected Local-Only", async () => {
    const prefsMap: Record<string, unknown> = {
      "extensions.zotero.prism.privacyGuard": JSON.stringify({
        enabled: true,
        protectedTags: ["Confidential"],
        protectedCollectionKeys: [],
        allowLocalEndpoints: true,
      }),
    };

    const makeMockItem = (key: string, title: string, tags: string[]) => ({
      id: key === "P_CONF" ? 101 : 102,
      key,
      libraryID: 1,
      deleted: false,
      isRegularItem: () => true,
      getField: (f: string) => (f === "title" ? title : ""),
      getTags: () => tags.map((t) => ({ tag: t })),
      hasTag: (t: string) => tags.includes(t),
      getCollections: () => [],
      getCreators: () => [{ lastName: "Doe" }],
    });

    const item1 = makeMockItem("P_CONF", "Unpublished Manuscript", ["Confidential"]);
    const item2 = makeMockItem("P_PUB", "Public Benchmark Paper", []);
    const byKey: Record<string, ReturnType<typeof makeMockItem>> = {
      P_CONF: item1,
      P_PUB: item2,
    };

    (globalThis as Record<string, unknown>).Zotero = {
      Libraries: { userLibraryID: 1 },
      Prefs: {
        get: (k: string) => prefsMap[k],
      },
      Items: {
        getByLibraryAndKey: (_lib: number, key: string) => byKey[key] ?? null,
        getByLibraryAndKeyAsync: async (_lib: number, key: string) => byKey[key] ?? null,
      },
      Collections: {
        getByLibrary: () => [],
        getByLibraryAndKey: () => null,
      },
    };

    const cloudProfile = {
      id: "prov-cloud",
      name: "OpenAI",
      category: "openai" as const,
      apiStyle: "openai" as const,
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4.1",
      apiKeyRequired: true,
    };

    vi.spyOn(providerStore, "listSummaries").mockReturnValue([
      {
        id: cloudProfile.id,
        name: cloudProfile.name,
        category: cloudProfile.category,
        apiStyle: cloudProfile.apiStyle,
        baseUrl: cloudProfile.baseUrl,
        model: cloudProfile.model,
        hasApiKey: true,
        apiKeyRequired: true,
        capabilities: {
          contextWindow: 128_000,
          supportsVision: true,
          supportsImageOutput: false,
          supportsTools: true,
          thinkingStrategy: "none",
          reasoningEfforts: [],
        },
      },
    ]);
    vi.spyOn(providerStore, "getProfile").mockReturnValue(cloudProfile);
    vi.spyOn(providerStore, "getTaskRouting").mockReturnValue({});
    vi.spyOn(providerStore, "getActiveProviderId").mockReturnValue(cloudProfile.id);
    vi.spyOn(providerStore, "resolveApiKey").mockReturnValue("sk-test-secret");

    const fetchSpy = vi.fn();
    const result = await contradictionRadarManager.runRadarAnalysis({} as Window, {
      requestId: "req-privacy-test",
      itemKeys: ["P_CONF", "P_PUB"],
      libraryID: 1,
      runtime: { fetch: fetchSpy as unknown as typeof fetch },
    });

    expect(result.ok).toBe(false);
    expect(result.privacyBlocked).toBeDefined();
    expect(result.privacyBlocked?.providerName).toBe("OpenAI");
    expect(result.privacyBlocked?.matches.length).toBeGreaterThan(0);
    // Zero outbound network calls made when blocked!
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
