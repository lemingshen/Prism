import { describe, expect, it } from "vitest";
import {
  buildDeepResearchPlanMessages,
  buildDeepResearchSynthesisMessages,
  buildPartialCancelledDeepResearchReport,
  createFallbackDeepResearchSubQuestions,
  DEFAULT_DEEP_RESEARCH_BUDGET,
  deduplicateExternalPapersAgainstLibrary,
  exportDeepResearchToMarkdown,
  finalizeDeepResearchReport,
  identifyGapSubQuestions,
  mergeDeepResearchEvidence,
  parseDeepResearchCheckpoint,
  parseDeepResearchPlanResponse,
  refreshSubQuestionEvidenceCounts,
  resolveDeepResearchEffectivePrivacy,
  sanitizeDeepResearchReport,
  sanitizeUserEditedSubQuestions,
  selectBestPdfExcerptForSubQuestion,
  serializeDeepResearchCheckpoint,
  type DeepResearchCheckpoint,
} from "../../src/core/deepResearch";
import type {
  DeepResearchEvidenceItem,
  DeepResearchExternalPaperCandidate,
  DeepResearchPlan,
} from "../../src/core/types";

describe("Epic 36 — Hybrid Zotero + Web Autonomous Deep Research (/deep-research)", () => {
  describe("FR-36.3 Strict Privacy Guardrail Isolation", () => {
    it("blocks cloud LLMs fail-closed when any scoped collection or matched item is protected", () => {
      const res = resolveDeepResearchEffectivePrivacy({
        requestedScope: "collections_plus_web",
        isLocalLlm: false,
        protectedMatches: [
          {
            itemKey: "CONF01",
            title: "Unpublished Drug Discovery Assay",
            reason: "Tagged confidential",
          },
        ],
      });

      expect(res.allowed).toBe(false);
      expect(res.blockedCloudLlm).toBe(true);
      expect(res.effectiveScope).toBe("library_only");
      expect(res.allowExternalWeb).toBe(false);
      expect(res.privacyLockedToLocal).toBe(true);
      expect(res.privacyReasons).toContain("Tagged confidential");
    });

    it("locks local LLM runs to Zotero Library Only and disables all external web search when protected items are in scope", () => {
      const res = resolveDeepResearchEffectivePrivacy({
        requestedScope: "library_plus_web",
        isLocalLlm: true,
        protectedMatches: [
          {
            itemKey: "NDA99",
            title: "Proprietary Architecture Draft",
            reason: "Collection NDA is protected",
          },
        ],
      });

      expect(res.allowed).toBe(true);
      expect(res.blockedCloudLlm).toBe(false);
      expect(res.effectiveScope).toBe("library_only");
      expect(res.allowExternalWeb).toBe(false);
      expect(res.privacyLockedToLocal).toBe(true);
      expect(res.privacyReasons).toContain("Collection NDA is protected");
    });

    it("fails closed when privacy metadata inspection fails", () => {
      const cloudRes = resolveDeepResearchEffectivePrivacy({
        requestedScope: "library_plus_web",
        isLocalLlm: false,
        protectedMatches: [],
        privacyCheckFailed: true,
      });
      expect(cloudRes.allowed).toBe(false);
      expect(cloudRes.allowExternalWeb).toBe(false);

      const localRes = resolveDeepResearchEffectivePrivacy({
        requestedScope: "library_plus_web",
        isLocalLlm: true,
        protectedMatches: [],
        privacyCheckFailed: true,
      });
      expect(localRes.allowed).toBe(true);
      expect(localRes.effectiveScope).toBe("library_only");
      expect(localRes.allowExternalWeb).toBe(false);
      expect(localRes.privacyLockedToLocal).toBe(true);
    });

    it("never permits external web queries when requestedScope is library_only", () => {
      const res = resolveDeepResearchEffectivePrivacy({
        requestedScope: "library_only",
        isLocalLlm: false,
        protectedMatches: [],
      });

      expect(res.allowed).toBe(true);
      expect(res.effectiveScope).toBe("library_only");
      expect(res.allowExternalWeb).toBe(false);
      expect(res.privacyLockedToLocal).toBe(false);
    });

    it("allows hybrid web search when no protected items are matched", () => {
      const res = resolveDeepResearchEffectivePrivacy({
        requestedScope: "collections_plus_web",
        isLocalLlm: false,
        protectedMatches: [],
      });

      expect(res.allowed).toBe(true);
      expect(res.effectiveScope).toBe("collections_plus_web");
      expect(res.allowExternalWeb).toBe(true);
      expect(res.privacyLockedToLocal).toBe(false);
    });
  });

  describe("FR-36.1 Plan Decomposition, Budget Guard & User Edit Sanitization", () => {
    it("parses JSON sub-questions cleanly and caps at maxSubQuestions", () => {
      const rawJson = [
        "```json",
        JSON.stringify({
          subQuestions: Array.from({ length: 10 }, (_, idx) => ({
            question: `What architectural trade-off #${idx + 1} governs test-time scaling?`,
            searchQueries: [
              `test-time scaling tradeoff ${idx + 1}`,
              `verifier decoding ${idx + 1}`,
              `extra ignored query ${idx + 1}`,
            ],
          })),
        }),
        "```",
      ].join("\n");

      const parsed = parseDeepResearchPlanResponse(
        rawJson,
        "Test-Time Scaling for Reasoning LLMs",
        "survey",
      );

      expect(parsed.length).toBe(DEFAULT_DEEP_RESEARCH_BUDGET.maxSubQuestions);
      expect(parsed[0]!.id).toBe("sq-1");
      expect(parsed[0]!.searchQueries.length).toBe(2);
    });

    it("falls back to structured format-specific sub-questions on malformed model output", () => {
      const fallback = parseDeepResearchPlanResponse(
        "Sorry, I could not format JSON.",
        "Federated Heterogeneous Model Learning",
        "grant_brief",
      );

      expect(fallback.length).toBeGreaterThanOrEqual(4);
      expect(fallback[0]!.question).toContain("Federated Heterogeneous Model Learning");
      expect(fallback[0]!.searchQueries.length).toBeGreaterThan(0);
    });

    it("sanitizes user-edited sub-questions while preserving order and enforcing budget cap", () => {
      const edited = sanitizeUserEditedSubQuestions(
        [
          { id: "a", question: "   ", searchQueries: [], status: "pending", evidenceCount: 0 },
          {
            id: "b",
            question: "How do process reward models compare to majority voting?",
            searchQueries: ["process reward model majority voting"],
            status: "pending",
            evidenceCount: 0,
          },
          {
            id: "c",
            question: "What are the latency overheads on math benchmarks?",
            searchQueries: [],
            status: "pending",
            evidenceCount: 0,
          },
        ],
        "Test-Time Compute",
        "comparison",
      );

      expect(edited.length).toBe(2);
      expect(edited[0]!.id).toBe("b");
      expect(edited[1]!.searchQueries.length).toBe(1);
    });

    it("builds plan messages referencing format and scope constraints", () => {
      const msgs = buildDeepResearchPlanMessages({
        topic: "Offline RL Safety",
        scope: "library_only",
        format: "comparison",
        collectionNames: ["RL Safety"],
        seedTitles: ["Conservative Q-Learning"],
      });

      expect(msgs.length).toBe(2);
      expect(msgs[0]!.parts[0]!.type === "text" && msgs[0]!.parts[0]!.text).toContain(
        "Method Comparison Report",
      );
      expect(msgs[0]!.parts[0]!.type === "text" && msgs[0]!.parts[0]!.text).toContain(
        "no external web search",
      );
      expect(msgs[1]!.parts[0]!.type === "text" && msgs[1]!.parts[0]!.text).toContain(
        "Conservative Q-Learning",
      );
    });
  });

  describe("Evidence Ledger Provenance Merging, Gap Check & Deduplication", () => {
    it("merges provenance-tagged evidence, preserves zotero_pdf priority, and unions subQuestionIds", () => {
      const zoteroEv: DeepResearchEvidenceItem = {
        id: "ev-z-1",
        origin: "zotero_pdf",
        subQuestionIds: ["sq-1"],
        title: "FedConv: Learning-on-Model Paradigm",
        authorsYear: "Shen et al., 2024",
        itemKey: "ITEM01",
        pageNumber: 4,
        quoteSnippet: "Convolutional compression cuts client payload by 42%.",
        keyFinding: "42% communication savings.",
        verified: true,
        alreadyInZotero: true,
      };
      const zoteroDuplicateSamePage: DeepResearchEvidenceItem = {
        ...zoteroEv,
        id: "ev-z-1-dup",
        subQuestionIds: ["sq-2"],
        quoteSnippet: "Convolutional compression cuts client payload by 42% on heterogeneous edge nodes.",
      };
      const webEv: DeepResearchEvidenceItem = {
        id: "ev-w-1",
        origin: "web_paper",
        subQuestionIds: ["sq-1"],
        title: "Adaptive Width Federated Learning",
        authorsYear: "Kim et al., 2025",
        doi: "10.1234/adaptive.2025",
        url: "https://arxiv.org/abs/2501.01234",
        quoteSnippet: "Dynamic width selection improves non-IID convergence.",
        keyFinding: "Dynamic width selection improves non-IID convergence.",
        verified: true,
        alreadyInZotero: false,
      };

      const merged = mergeDeepResearchEvidence([webEv], [zoteroEv, zoteroDuplicateSamePage], 10);

      expect(merged.length).toBe(2);
      expect(merged[0]!.origin).toBe("zotero_pdf");
      expect(merged[0]!.subQuestionIds).toEqual(["sq-1", "sq-2"]);
      expect(merged[0]!.quoteSnippet).toContain("heterogeneous edge nodes");
      expect(merged[1]!.origin).toBe("web_paper");
    });

    it("detects sparse sub-questions for gap check and refreshes status badges", () => {
      const sqs = createFallbackDeepResearchSubQuestions("Diffusion Policies", "comparison");
      const ledger: DeepResearchEvidenceItem[] = [
        {
          id: "e1",
          origin: "zotero_pdf",
          subQuestionIds: ["sq-1"],
          title: "Paper A",
          itemKey: "A1",
          pageNumber: 2,
          quoteSnippet: "Quote A",
          keyFinding: "Finding A",
          verified: true,
        },
        {
          id: "e2",
          origin: "web_paper",
          subQuestionIds: ["sq-1"],
          title: "Paper B",
          url: "https://arxiv.org/abs/2405.00001",
          quoteSnippet: "Quote B",
          keyFinding: "Finding B",
          verified: true,
        },
        {
          id: "e3",
          origin: "web_paper",
          subQuestionIds: ["sq-2"],
          title: "Paper C",
          url: "https://arxiv.org/abs/2405.00002",
          quoteSnippet: "Quote C",
          keyFinding: "Finding C",
          verified: true,
        },
      ];

      const gaps = identifyGapSubQuestions(sqs, ledger, 2);
      expect(gaps.map((g) => g.id)).toEqual(["sq-2", "sq-3", "sq-4"]);

      const refreshed = refreshSubQuestionEvidenceCounts(sqs, ledger, new Set(["sq-2"]));
      expect(refreshed.find((s) => s.id === "sq-1")?.status).toBe("answered");
      expect(refreshed.find((s) => s.id === "sq-2")?.status).toBe("gap_filled");
      expect(refreshed.find((s) => s.id === "sq-3")?.status).toBe("partial");
    });

    it("deduplicates discovered external papers against Zotero library by DOI, arXiv ID, and fuzzy title", () => {
      const candidates: DeepResearchExternalPaperCandidate[] = [
        {
          id: "c1",
          title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
          authors: ["Leming Shen"],
          doi: "https://doi.org/10.1145/3643832.3661875",
          alreadyInZotero: false,
        },
        {
          id: "c2",
          title: "Duplicate By ArXiv ID",
          authors: ["Alice Smith"],
          url: "https://arxiv.org/abs/2401.12345v2",
          alreadyInZotero: false,
        },
        {
          id: "c3",
          title: "Speculative Action Chunk Verification with Pre Commit Observations",
          authors: ["Bob Lee"],
          alreadyInZotero: false,
        },
        {
          id: "c4",
          title: "Brand New Unseen Benchmark Study on Edge Vision Transformers",
          authors: ["Carol Wu"],
          doi: "10.5555/brandnew.2026",
          url: "https://arxiv.org/abs/2601.99999",
          openAccessPdfUrl: "https://arxiv.org/pdf/2601.99999.pdf",
          alreadyInZotero: false,
        },
      ];

      const holdings = [
        {
          itemKey: "Z1",
          title: "FedConv",
          doi: "10.1145/3643832.3661875",
        },
        {
          itemKey: "Z2",
          title: "Some Other Title",
          arxivId: "2401.12345",
        },
        {
          itemKey: "Z3",
          title: "Speculative Action-Chunk Verification with Pre-Commit Observations",
        },
      ];

      const deduped = deduplicateExternalPapersAgainstLibrary(candidates, holdings);
      expect(deduped.length).toBe(4);
      expect(deduped.find((d) => d.id === "c1")?.alreadyInZotero).toBe(true);
      expect(deduped.find((d) => d.id === "c2")?.alreadyInZotero).toBe(true);
      expect(deduped.find((d) => d.id === "c3")?.alreadyInZotero).toBe(true);
      expect(deduped.find((d) => d.id === "c4")?.alreadyInZotero).toBe(false);
    });
  });

  describe("Citation Grounding, Partial Cancellation & Deterministic Checkpointing", () => {
    const samplePlan: DeepResearchPlan = {
      id: "dr-plan-test",
      topic: "Heterogeneous Federated Learning",
      scope: "library_plus_web",
      effectiveScope: "library_plus_web",
      format: "survey",
      collectionKeys: ["COL_B", "COL_A"],
      collectionNames: ["Edge AI", "FL"],
      subQuestions: createFallbackDeepResearchSubQuestions("Heterogeneous Federated Learning", "survey"),
      privacyLockedToLocal: false,
      createdAt: 1_700_000_000_000,
    };

    const sampleLedger: DeepResearchEvidenceItem[] = [
      {
        id: "ev-z-1",
        origin: "zotero_pdf",
        subQuestionIds: ["sq-1"],
        title: "FedConv",
        authorsYear: "Shen et al., 2024",
        itemKey: "ZITEM1",
        attachmentKey: "ZATT1",
        libraryID: 1,
        pageNumber: 6,
        quoteSnippet: "FedConv achieves 4.1% higher accuracy under extreme heterogeneity.",
        keyFinding: "4.1% higher accuracy under extreme heterogeneity.",
        verified: true,
        alreadyInZotero: true,
      },
      {
        id: "ev-w-1",
        origin: "web_paper",
        subQuestionIds: ["sq-2"],
        title: "FjORD: Ordered Dropout for FL",
        authorsYear: "Horvath et al., 2021",
        url: "https://arxiv.org/abs/2102.13451",
        quoteSnippet: "Ordered dropout nests submodels dynamically.",
        keyFinding: "Ordered dropout nests submodels dynamically.",
        verified: true,
        alreadyInZotero: false,
      },
    ];

    it("grounds Zotero [N] citations and aligns external web links with Sources footer", () => {
      const synth = buildDeepResearchSynthesisMessages({
        topic: samplePlan.topic,
        format: samplePlan.format,
        effectiveScope: samplePlan.effectiveScope,
        subQuestions: samplePlan.subQuestions,
        evidenceLedger: sampleLedger,
      });

      const rawMarkdown = [
        "# Survey of Heterogeneous Federated Learning",
        "",
        "Local library evidence shows FedConv boosts accuracy by 4.1% under extreme heterogeneity [1].",
        'Meanwhile, FjORD introduced nested ordered dropout for variable client capacity [↗](https://arxiv.org/abs/2102.13451 "FjORD").',
      ].join("\n");

      const finalized = finalizeDeepResearchReport({
        id: "dr-final-1",
        plan: samplePlan,
        rawReportMarkdown: rawMarkdown,
        subQuestions: samplePlan.subQuestions,
        evidenceLedger: sampleLedger,
        zoteroEvidenceByNumber: synth.zoteroEvidenceByNumber,
        zoteroEvidenceSources: synth.zoteroEvidenceSources,
        webEvidenceSources: synth.webEvidenceSources,
        discoveredExternalPapers: [
          {
            id: "ext-1",
            title: "FjORD: Ordered Dropout for FL",
            authors: ["Samuel Horvath"],
            year: 2021,
            url: "https://arxiv.org/abs/2102.13451",
            alreadyInZotero: false,
          },
        ],
        trace: [],
        zoteroPaperCount: 1,
        webPaperCount: 1,
        pdfsReadCount: 1,
        followUpRoundRan: false,
        libraryID: 1,
      });

      expect(finalized.citations.length).toBe(1);
      expect(finalized.citations[0]!.label).toBe("1");
      expect(finalized.citations[0]!.itemKey).toBe("ZITEM1");
      expect(finalized.citations[0]!.pageNumber).toBe(6);
      expect(finalized.report.status).toBe("completed");
      expect(finalized.report.reportMarkdown).toContain("**Sources:**");
      expect(finalized.report.reportMarkdown).toContain("https://arxiv.org/abs/2102.13451");

      const mdExport = exportDeepResearchToMarkdown(finalized.report);
      expect(mdExport).toContain("Newly Discovered External Papers");
      expect(mdExport).toContain("FjORD: Ordered Dropout for FL");
    });

    it("grounds multi-citation brackets [1, 2], preserves 1:1 Zotero ledger citation numbers, and retains up to 20 web sources", () => {
      const twoZoteroLedger: DeepResearchEvidenceItem[] = [
        sampleLedger[1]!, // Put web_paper first to verify label uses Zotero index (1, 2), not mixed array index!
        sampleLedger[0]!,
        {
          id: "ev-z-2",
          origin: "zotero_pdf",
          subQuestionIds: ["sq-2"],
          title: "HeteroFL",
          authorsYear: "Diao et al., 2021",
          itemKey: "ZITEM2",
          libraryID: 1,
          pageNumber: 3,
          quoteSnippet: "Static sub-networks allow heterogeneous client widths.",
          keyFinding: "Static sub-networks allow heterogeneous client widths.",
          verified: true,
          alreadyInZotero: true,
        },
      ];

      const synth = buildDeepResearchSynthesisMessages({
        topic: samplePlan.topic,
        format: samplePlan.format,
        effectiveScope: samplePlan.effectiveScope,
        subQuestions: samplePlan.subQuestions,
        evidenceLedger: twoZoteroLedger,
      });

      const webSources14 = Array.from({ length: 14 }, (_, idx) => ({
        title: `Web Study ${idx + 1}`,
        url: `https://arxiv.org/abs/2501.${String(idx + 1).padStart(5, "0")}`,
        cited: true,
      }));

      const finalized = finalizeDeepResearchReport({
        id: "dr-multi-cit",
        plan: samplePlan,
        rawReportMarkdown: "Both methods support heterogeneous clients [1, 2].",
        subQuestions: samplePlan.subQuestions,
        evidenceLedger: twoZoteroLedger,
        zoteroEvidenceByNumber: synth.zoteroEvidenceByNumber,
        zoteroEvidenceSources: synth.zoteroEvidenceSources,
        webEvidenceSources: webSources14,
        discoveredExternalPapers: [],
        trace: [],
        zoteroPaperCount: 2,
        webPaperCount: 14,
        pdfsReadCount: 2,
        followUpRoundRan: false,
        libraryID: 1,
      });

      expect(finalized.citations.map((c) => c.label)).toEqual(["1", "2"]);
      expect(finalized.citations[1]!.itemKey).toBe("ZITEM2");
      const ledgerZ1 = finalized.report.evidenceLedger.find((e) => e.id === "ev-z-1");
      const ledgerZ2 = finalized.report.evidenceLedger.find((e) => e.id === "ev-z-2");
      expect(ledgerZ1?.citation?.label).toBe("1");
      expect(ledgerZ2?.citation?.label).toBe("2");
      expect(finalized.report.reportMarkdown).toContain("Web Study 14");
    });

    it("preserves partial Evidence Ledger cleanly when cancelled mid-run (FR-36.2)", () => {
      const partial = buildPartialCancelledDeepResearchReport({
        id: "dr-partial-1",
        plan: samplePlan,
        subQuestions: samplePlan.subQuestions,
        evidenceLedger: sampleLedger,
        discoveredExternalPapers: [
          {
            id: "ext-1",
            title: "FjORD: Ordered Dropout for FL",
            authors: ["Samuel Horvath"],
            url: "https://arxiv.org/abs/2102.13451",
            alreadyInZotero: false,
          },
        ],
        trace: [
          {
            id: "tr-1",
            stage: "retrieving_library",
            label: "Searching Zotero library",
            status: "done",
            timestamp: 1_700_000_001_000,
          },
        ],
        zoteroPaperCount: 1,
        webPaperCount: 1,
        pdfsReadCount: 1,
        followUpRoundRan: false,
        libraryID: 1,
      });

      expect(partial.report.status).toBe("partial_cancelled");
      expect(partial.report.evidenceLedger.length).toBe(2);
      expect(partial.report.discoveredExternalPapers.length).toBe(1);
      expect(partial.citations.length).toBe(1);
      expect(partial.citations[0]!.itemKey).toBe("ZITEM1");
      expect(partial.report.reportMarkdown).toContain("Run stopped early.");
    });

    it("serializes checkpoints deterministically regardless of insertion order and round-trips", () => {
      const ckA: DeepResearchCheckpoint = {
        schemaVersion: 1,
        savedAt: 1_700_000_100_000,
        plan: samplePlan,
        stage: "gap_check",
        subQuestions: samplePlan.subQuestions,
        evidenceLedger: [sampleLedger[1]!, sampleLedger[0]!],
        discoveredExternalPapers: [
          { id: "ext-2", title: "Paper Two", authors: [], alreadyInZotero: false },
          { id: "ext-1", title: "Paper One", authors: [], alreadyInZotero: false },
        ],
        trace: [],
        zoteroPaperCount: 1,
        webPaperCount: 2,
        pdfsReadCount: 1,
        followUpRoundRan: false,
      };
      const ckB: DeepResearchCheckpoint = {
        ...ckA,
        plan: { ...samplePlan, collectionKeys: ["COL_A", "COL_B"] },
        evidenceLedger: [sampleLedger[0]!, sampleLedger[1]!],
        discoveredExternalPapers: [
          { id: "ext-1", title: "Paper One", authors: [], alreadyInZotero: false },
          { id: "ext-2", title: "Paper Two", authors: [], alreadyInZotero: false },
        ],
      };

      const jsonA = serializeDeepResearchCheckpoint(ckA);
      const jsonB = serializeDeepResearchCheckpoint(ckB);
      expect(jsonA).toBe(jsonB);

      const restored = parseDeepResearchCheckpoint(jsonA);
      expect(restored).not.toBeNull();
      expect(restored?.plan.collectionKeys).toEqual(["COL_A", "COL_B"]);
      expect(restored?.evidenceLedger.map((e) => e.id)).toEqual(["ev-w-1", "ev-z-1"]);
    });

    it("sanitizes DeepResearchReport safely for PaperChatStore persistence", () => {
      const partial = buildPartialCancelledDeepResearchReport({
        id: "dr-san-1",
        plan: samplePlan,
        subQuestions: samplePlan.subQuestions,
        evidenceLedger: sampleLedger,
        discoveredExternalPapers: [],
        trace: [],
        zoteroPaperCount: 1,
        webPaperCount: 1,
        pdfsReadCount: 1,
        followUpRoundRan: false,
      });

      const clean = sanitizeDeepResearchReport(partial.report);
      expect(clean).toBeDefined();
      expect(clean?.id).toBe("dr-san-1");
      expect(clean?.status).toBe("partial_cancelled");
      expect(sanitizeDeepResearchReport({ invalid: true })).toBeUndefined();
    });

    it("selects the best matching page excerpt for deep PDF reading", () => {
      const excerpt = selectBestPdfExcerptForSubQuestion(
        [
          { pageNumber: 1, text: "Introduction to general machine learning methods." },
          {
            pageNumber: 5,
            text: "Our verifier-guided decoding algorithm improves MATH accuracy by 11.4% with 4x fewer samples.",
          },
        ],
        "verifier-guided decoding MATH accuracy",
      );

      expect(excerpt).not.toBeNull();
      expect(excerpt?.pageNumber).toBe(5);
      expect(excerpt?.quoteSnippet).toContain("11.4%");
    });
  });
});
