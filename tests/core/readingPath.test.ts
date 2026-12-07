import { describe, expect, it } from "vitest";
import {
  buildReadingPathMessages,
  exportReadingPathToMarkdown,
  extractBackgroundAndReferencesFromPages,
  parseAndVerifyReadingPathResponse,
  reconcileReadingPathWithLocalLibrary,
  resolveReadingPathLiveProposals,
  sanitizeReadingPathPayload,
  topologicallyOrderReadingPathSteps,
  type ReadingPathLocalLibraryItem,
  type ReadingPathPageInput,
  type ReadingPathTargetPaperMeta,
} from "../../src/core/readingPath";
import { buildReadingPathCanvasSeed } from "../../src/core/researchCanvas";
import type { ExternalWorkRecord } from "../../src/core/citationGraph";
import type { ApprovalProposal, ReadingPathStep } from "../../src/core/types";

const SAMPLE_PAGES: ReadingPathPageInput[] = [
  {
    pageNumber: 1,
    text: [
      "QLoRA-Distill: Efficient Quantized Low-Rank Adaptation for Edge Agents",
      "Abstract",
      "We propose a quantized low-rank distillation pipeline building on Transformer attention [1] and LoRA [2].",
      "1. Introduction",
      "Modern LLMs rely heavily on multi-head self-attention [1] and parameter-efficient fine-tuning via low-rank adapters [2].",
    ].join("\n"),
  },
  {
    pageNumber: 2,
    text: [
      "2. Background and Related Work",
      "Following Vaswani et al. [1], scaled dot-product attention forms the backbone of modern sequence models.",
      "Hu et al. [2] introduced Low-Rank Adaptation (LoRA), freezing pretrained weights while injecting trainable rank decomposition matrices.",
      "Dettmers et al. [3] further introduced 4-bit NormalFloat quantization (QLoRA) to fit 65B models on a single GPU.",
    ].join("\n"),
  },
  {
    pageNumber: 3,
    text: [
      "3. Method",
      "We combine NF4 weight quantization with cross-layer rank sharing.",
    ].join("\n"),
  },
  {
    pageNumber: 4,
    text: [
      "References",
      "[1] A. Vaswani, N. Shazeer, N. Parmar. Attention Is All You Need. Advances in Neural Information Processing Systems, 2017. arXiv:1706.03762.",
      "[2] E. J. Hu, Y. Shen, P. Wallis. LoRA: Low-Rank Adaptation of Large Language Models. ICLR, 2022. doi:10.48550/arXiv.2106.09685.",
      "[3] T. Dettmers, A. Pagnoni, A. Holtzman, L. Zettlemoyer. QLoRA: Efficient Finetuning of Quantized LLMs. NeurIPS, 2023. arXiv:2305.14314.",
      "Appendix A",
      "Additional hyperparameter tables omitted from reference parsing.",
    ].join("\n"),
  },
];

const TARGET_META: ReadingPathTargetPaperMeta = {
  itemKey: "TARGET99",
  attachmentKey: "ATT_TARGET",
  libraryID: 1,
  title: "QLoRA-Distill: Efficient Quantized Low-Rank Adaptation for Edge Agents",
  authors: ["Alice Zhang", "Bob Li"],
  authorsYear: "Zhang & Li · 2025",
  year: 2025,
  venue: "ICML",
  doi: "10.1234/qlora-distill.2025",
  abstractText:
    "We combine NF4 quantized low-rank adapters with distillation for resource-constrained edge agents.",
};

const LOCAL_LIBRARY: ReadingPathLocalLibraryItem[] = [
  {
    itemKey: "LIB_ATTN",
    libraryID: 1,
    title: "Attention Is All You Need",
    authors: ["Ashish Vaswani", "Noam Shazeer"],
    year: 2017,
    venue: "NeurIPS",
    arxivId: "1706.03762",
    tags: ["transformers"],
    attachmentKey: "PDF_ATTN",
    hasPdf: true,
    hasBrief: true,
    briefOneLiner: "Introduces multi-head self-attention replacing recurrence.",
    briefCoreQuestion: "Can sequence transduction rely solely on attention without RNNs?",
    briefKeyMethod: "Scaled dot-product multi-head self-attention with positional encodings.",
    briefMainFindings: ["28.4 BLEU on WMT 2014 English-to-German"],
  },
  {
    itemKey: "LIB_LORA",
    libraryID: 1,
    title: "LoRA: Low-Rank Adaptation of Large Language Models",
    authors: ["Edward J. Hu", "Yelong Shen"],
    year: 2022,
    venue: "ICLR",
    doi: "10.48550/arXiv.2106.09685",
    tags: ["peft"],
    attachmentKey: "PDF_LORA",
    hasPdf: true,
    hasBrief: false,
  },
  {
    itemKey: "TARGET99",
    libraryID: 1,
    title: TARGET_META.title,
    authors: TARGET_META.authors ?? [],
    year: 2025,
    doi: TARGET_META.doi,
    tags: [],
    attachmentKey: "ATT_TARGET",
    hasPdf: true,
  },
];

const EXTERNAL_REFS: ExternalWorkRecord[] = [
  {
    openAlexId: "W3",
    source: "openalex",
    title: "QLoRA: Efficient Finetuning of Quantized LLMs",
    authors: ["Tim Dettmers", "Artidoro Pagnoni", "Ari Holtzman", "Luke Zettlemoyer"],
    year: 2023,
    venue: "NeurIPS",
    doi: "10.48550/arXiv.2305.14314",
    arxivId: "2305.14314",
    citationCount: 4200,
    openAccessPdfUrl: "https://arxiv.org/pdf/2305.14314.pdf",
    url: "https://arxiv.org/abs/2305.14314",
  },
];

describe("Epic 42 — Prerequisite Reading Path Builder (/reading-path)", () => {
  it("extracts Background/Related Work excerpts and parses structured PDF references before Appendix", () => {
    const extracted = extractBackgroundAndReferencesFromPages(SAMPLE_PAGES);
    expect(extracted.referencesStartPage).toBe(4);
    expect(extracted.references.length).toBe(3);
    expect(extracted.references[0]?.refIndex).toBe(1);
    expect(extracted.references[0]?.arxivId).toBe("1706.03762");
    expect(extracted.references[0]?.year).toBe(2017);
    expect(extracted.references[1]?.doi).toBe("10.48550/arxiv.2106.09685");
    expect(extracted.references[2]?.arxivId).toBe("2305.14314");
    expect(extracted.backgroundPages.some((p) => p.pageNumber === 2)).toBe(true);
    // Appendix text must not be parsed as a reference
    expect(
      extracted.references.some((r) => r.rawText.toLowerCase().includes("hyperparameter")),
    ).toBe(false);
  });

  it("topologically orders prerequisites from Level 1 -> Level 2 -> Level 3 and breaks cycles cleanly", () => {
    const baseStep = (
      overrides: Partial<Omit<ReadingPathStep, "stepNumber">> & { id: string },
    ): Omit<ReadingPathStep, "stepNumber"> => ({
      level: 1,
      conceptTitle: overrides.id,
      paperTitle: overrides.id,
      whatToLearn: "Learn core idea",
      prerequisiteIds: [],
      relationToNext: "inspired_by",
      ownership: "missing",
      ...overrides,
    });

    // Deliberately provide steps out-of-order + include a same-level cycle (l2a <-> l2b) + invalid higher->lower back-edge
    const ordered = topologicallyOrderReadingPathSteps(
      [
        baseStep({
          id: "l2b",
          level: 2,
          year: 2023,
          prerequisiteIds: ["l2a", "l1b"],
          relationToNext: "extends",
        }),
        baseStep({
          id: "l2a",
          level: 2,
          year: 2022,
          prerequisiteIds: ["l1a", "l2b"], // cycle back to l2b
          relationToNext: "extends",
        }),
        baseStep({
          id: "l1b",
          level: 1,
          year: 2019,
          prerequisiteIds: ["l2a"], // invalid higher-level prereq — must be stripped
        }),
        baseStep({
          id: "l1a",
          level: 1,
          year: 2017,
          prerequisiteIds: [],
        }),
      ],
      baseStep({
        id: "target",
        level: 3,
        year: 2025,
        isTargetPaper: true,
        ownership: "in_library",
      }),
    );

    expect(ordered.map((s) => s.id)).toEqual(["l1a", "l1b", "l2a", "l2b", "target"]);
    expect(ordered.map((s) => s.stepNumber)).toEqual([1, 2, 3, 4, 5]);

    // Verify strict topological invariant: every prerequisiteId has a strictly lower index
    const indexById = new Map(ordered.map((s, i) => [s.id, i]));
    for (let i = 0; i < ordered.length; i += 1) {
      for (const depId of ordered[i]!.prerequisiteIds) {
        expect(indexById.get(depId)!).toBeLessThan(i);
      }
    }
    // Target paper depends on Level 2 precursors
    const target = ordered[ordered.length - 1]!;
    expect(target.isTargetPaper).toBe(true);
    expect(target.prerequisiteIds).toContain("l2a");
    expect(target.prerequisiteIds).toContain("l2b");
  });

  it("matches owned Zotero library items vs. missing OA candidates, verifies [p. N] citations, and excludes duplicate target", () => {
    const extracted = extractBackgroundAndReferencesFromPages(SAMPLE_PAGES);
    const llmJson = JSON.stringify({
      overview:
        "Start with Transformer self-attention, then learn LoRA rank adapters and 4-bit QLoRA quantization before diving into QLoRA-Distill.",
      targetReadyNote:
        "You now understand attention, low-rank adapters, and NF4 quantization, so QLoRA-Distill's cross-layer rank sharing will be crystal clear.",
      steps: [
        {
          id: "s3",
          level: 2,
          conceptTitle: "4-Bit NormalFloat Quantization (QLoRA)",
          paperTitle: "QLoRA: Efficient Finetuning of Quantized LLMs",
          authors: ["Tim Dettmers"],
          year: 2023,
          refIndex: 3,
          whatToLearn:
            "Focus on NF4 quantization, double quantization, and paged optimizers for memory-bounded finetuning.",
          whyNeeded: "QLoRA-Distill directly extends QLoRA's 4-bit quantized adapters.",
          citedOnPage: 2,
          citedQuote: "introduced 4-bit NormalFloat quantization (QLoRA)",
          prerequisiteIds: ["s2"],
          relationToNext: "extends",
          estimatedMinutes: 30,
        },
        {
          id: "s1",
          level: 1,
          conceptTitle: "Multi-Head Self-Attention",
          paperTitle: "Attention Is All You Need",
          authors: ["Ashish Vaswani"],
          year: 2017,
          refIndex: 1,
          whatToLearn:
            "Grasp scaled dot-product attention QK^T/sqrt(d_k) and how projection matrices W_Q, W_K, W_V operate.",
          whyNeeded: "Low-rank adapters inject updates into the Transformer attention projections.",
          citedOnPage: 2,
          citedQuote: "scaled dot-product attention forms the backbone",
          prerequisiteIds: [],
          relationToNext: "inspired_by",
          estimatedMinutes: 25,
        },
        {
          id: "s2",
          level: 2,
          conceptTitle: "Low-Rank Adaptation (LoRA)",
          paperTitle: "LoRA: Low-Rank Adaptation of Large Language Models",
          authors: ["Edward J. Hu"],
          year: 2022,
          refIndex: 2,
          whatToLearn:
            "Learn how frozen weight updates are factorized into low-rank matrices A and B with zero inference latency.",
          whyNeeded: "Direct parameter-efficient fine-tuning mechanism extended here.",
          citedOnPage: 2,
          citedQuote: "freezing pretrained weights while injecting trainable rank decomposition",
          prerequisiteIds: ["s1"],
          relationToNext: "extends",
          estimatedMinutes: 20,
        },
        {
          id: "s4-concept",
          level: 1,
          conceptTitle: "Singular Value Decomposition & Matrix Rank",
          paperTitle: "Singular Value Decomposition & Matrix Rank",
          isConceptOnly: true,
          whatToLearn:
            "Review low-rank matrix approximation and why rank-r factorizations compress linear transformations.",
          prerequisiteIds: [],
          relationToNext: "inspired_by",
          estimatedMinutes: 15,
        },
        // Duplicate target paper returned by LLM — must be deduplicated cleanly
        {
          id: "dup-target",
          level: 3,
          paperTitle: TARGET_META.title,
          whatToLearn: "Duplicate target note",
          isTargetPaper: true,
        },
      ],
    });

    const payload = parseAndVerifyReadingPathResponse(llmJson, {
      id: "rp-test-1",
      target: TARGET_META,
      pages: SAMPLE_PAGES,
      extracted,
      localLibraryItems: LOCAL_LIBRARY,
      externalReferences: EXTERNAL_REFS,
      offlineMode: false,
      privacyProtected: false,
      now: 1700000000000,
    });

    // 4 prerequisites + 1 Target Paper = 5 steps
    expect(payload.steps.length).toBe(5);
    expect(payload.inLibraryCount).toBe(2); // Attention + LoRA
    expect(payload.missingCount).toBe(1); // QLoRA
    expect(payload.missingOaCount).toBe(1); // QLoRA OA PDF
    expect(payload.conceptOnlyCount).toBe(1); // SVD concept
    expect(payload.totalEstimatedMinutes).toBe(90);

    const attnStep = payload.steps.find((s) => s.id === "s1")!;
    expect(attnStep.ownership).toBe("in_library");
    expect(attnStep.itemKey).toBe("LIB_ATTN");
    expect(attnStep.hasPdf).toBe(true);
    expect(attnStep.hasBrief).toBe(true);
    expect(attnStep.briefCoreQuestion).toContain("attention");
    expect(attnStep.citedOnPage).toBe(2);
    expect(attnStep.citedPageVerified).toBe(true);

    const loraStep = payload.steps.find((s) => s.id === "s2")!;
    expect(loraStep.ownership).toBe("in_library");
    expect(loraStep.itemKey).toBe("LIB_LORA");

    const qloraStep = payload.steps.find((s) => s.id === "s3")!;
    expect(qloraStep.ownership).toBe("missing");
    expect(qloraStep.openAccessPdfUrl).toBe("https://arxiv.org/pdf/2305.14314.pdf");
    expect(qloraStep.citationCount).toBe(4200);
    expect(qloraStep.stepNumber).toBeGreaterThan(loraStep.stepNumber);

    const targetStep = payload.steps[payload.steps.length - 1]!;
    expect(targetStep.isTargetPaper).toBe(true);
    expect(targetStep.level).toBe(3);

    // Build Research Canvas seed (`FR-42.3`)
    const canvasSeed = buildReadingPathCanvasSeed(payload);
    expect(canvasSeed.boardTitle).toContain("Reading Path:");
    const frameNodes = canvasSeed.nodes.filter((n) => n.kind === "frame");
    const paperNodes = canvasSeed.nodes.filter((n) => n.kind === "paper");
    const noteNodes = canvasSeed.nodes.filter((n) => n.kind === "note");
    expect(frameNodes.length).toBe(3); // Level 1, Level 2, Level 3 frames
    expect(paperNodes.length).toBe(3); // LIB_ATTN, LIB_LORA, TARGET99
    expect(noteNodes.length).toBe(2); // Missing QLoRA + Concept SVD
    expect(canvasSeed.edges.length).toBeGreaterThanOrEqual(3);
    expect(canvasSeed.edges.some((e) => e.relation === "inspired_by")).toBe(true);
    expect(canvasSeed.edges.some((e) => e.relation === "extends")).toBe(true);

    // Left-to-right monotonic column layout check
    const l1Frame = frameNodes.find((f) => f.frameLabel?.includes("Level 1"))!;
    const l2Frame = frameNodes.find((f) => f.frameLabel?.includes("Level 2"))!;
    const l3Frame = frameNodes.find((f) => f.frameLabel?.includes("Level 3"))!;
    expect(l1Frame.x).toBeLessThan(l2Frame.x);
    expect(l2Frame.x).toBeLessThan(l3Frame.x);

    // Sanitization & Markdown export round-trip
    const sanitized = sanitizeReadingPathPayload(JSON.parse(JSON.stringify(payload)));
    expect(sanitized).not.toBeNull();
    expect(sanitized?.steps.length).toBe(5);
    const md = exportReadingPathToMarkdown(sanitized!);
    expect(md).toContain("## Level 1 — Core Foundations");
    expect(md).toContain("## Level 2 — Direct Precursors");
    expect(md).toContain("## Level 3 — Target Paper");
    expect(md).toContain("[In Zotero Library]");
    expect(md).toContain("[Missing · OA PDF]");
  });

  it("supports offline/privacy-protected deterministic fallback with zero external OpenAlex works", () => {
    const extracted = extractBackgroundAndReferencesFromPages(SAMPLE_PAGES);
    const promptMsgs = buildReadingPathMessages({
      target: TARGET_META,
      extracted,
      externalReferences: EXTERNAL_REFS,
      localLibraryMatches: LOCAL_LIBRARY.filter((i) => i.itemKey !== TARGET_META.itemKey),
      offlineMode: true,
      personaContext: undefined,
    });
    const userPart = promptMsgs[1]?.parts[0];
    const userText = userPart && userPart.type === "text" ? userPart.text : "";
    // Prompt must NOT include OpenAlex section when offlineMode=true
    expect(userText).not.toContain("OpenAlex");
    expect(userText).toContain("IN LIBRARY itemKey=LIB_ATTN");

    // Malformed LLM output gracefully falls back to parsed PDF references matched against local library
    const fallbackPayload = parseAndVerifyReadingPathResponse("not valid json at all", {
      id: "rp-offline-1",
      target: TARGET_META,
      pages: SAMPLE_PAGES,
      extracted,
      localLibraryItems: LOCAL_LIBRARY,
      externalReferences: [],
      offlineMode: true,
      privacyProtected: true,
    });
    expect(fallbackPayload.offlineMode).toBe(true);
    expect(fallbackPayload.privacyProtected).toBe(true);
    expect(fallbackPayload.openAlexEnrichedCount).toBe(0);
    expect(fallbackPayload.steps.length).toBeGreaterThanOrEqual(3);
    expect(fallbackPayload.inLibraryCount).toBeGreaterThanOrEqual(1);
  });

  it("re-matches OpenAlex-enriched steps against local library and live-upgrades committed import proposals", () => {
    const payload = parseAndVerifyReadingPathResponse(
      JSON.stringify({
        overview: "Test ladder",
        steps: [
          {
            id: "s1",
            level: 1,
            conceptTitle: "Self-Attention",
            paperTitle: "Transformer Attention Architecture", // paraphrased title that doesn't match initially
            year: 2017,
            whatToLearn: "Study multi-head self-attention.",
            prerequisiteIds: [],
          },
          {
            id: "s2",
            level: 2,
            conceptTitle: "QLoRA",
            paperTitle: "QLoRA: Efficient Finetuning of Quantized LLMs",
            year: 2023,
            arxivId: "2305.14314",
            whatToLearn: "Study 4-bit NormalFloat quantization.",
            prerequisiteIds: ["s1"],
          },
        ],
      }),
      {
        id: "rp-sync-1",
        target: TARGET_META,
        pages: [],
        extracted: { backgroundPages: [], references: [] },
        localLibraryItems: LOCAL_LIBRARY,
        externalReferences: [],
        offlineMode: false,
        privacyProtected: false,
      },
    );

    // Initially s1 didn't match Zotero by its paraphrased title
    expect(payload.steps[0]?.ownership).toBe("missing");
    expect(payload.inLibraryCount).toBe(0);
    expect(payload.missingCount).toBe(2);

    // Simulate OpenAlex discovering s1's canonical arXiv ID -> reconcile must promote it to in_library!
    payload.steps[0]!.arxivId = "1706.03762";
    reconcileReadingPathWithLocalLibrary(payload, LOCAL_LIBRARY);
    expect(payload.steps[0]?.ownership).toBe("in_library");
    expect(payload.steps[0]?.itemKey).toBe("LIB_ATTN");
    expect(payload.inLibraryCount).toBe(1);
    expect(payload.missingCount).toBe(1);

    // Pending import proposal marks s2 as pending without altering ownership yet
    const pendingProposal: ApprovalProposal = {
      id: "prop-pending",
      kind: "import_paper",
      title: "Import QLoRA",
      summary: "Import QLoRA",
      status: "pending",
      libraryID: 1,
      items: [],
      paperImports: [
        {
          id: "imp-1",
          title: "QLoRA: Efficient Finetuning of Quantized LLMs",
          authors: ["Tim Dettmers"],
          year: 2023,
          openAccessPdfUrl: "https://arxiv.org/pdf/2305.14314.pdf",
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };
    const pendingState = resolveReadingPathLiveProposals(payload, [pendingProposal]);
    expect(pendingState.pendingStepIds.has("s2")).toBe(true);
    expect(pendingState.livePayload.missingCount).toBe(1);

    // Committed import proposal upgrades s2 live to in_library with importedItemKey + importedAttachmentKey!
    const committedProposal: ApprovalProposal = {
      ...pendingProposal,
      id: "prop-done",
      status: "committed",
      paperImports: [
        {
          ...pendingProposal.paperImports![0]!,
          importedItemKey: "NEW_QLORA_KEY",
          importedAttachmentKey: "NEW_QLORA_PDF",
          pdfImportStatus: "attached",
        },
      ],
    };
    const committedState = resolveReadingPathLiveProposals(payload, [committedProposal]);
    expect(committedState.newlyImportedStepIds.has("s2")).toBe(true);
    expect(committedState.livePayload.inLibraryCount).toBe(2);
    expect(committedState.livePayload.missingCount).toBe(0);
    const upgradedS2 = committedState.livePayload.steps.find((s) => s.id === "s2")!;
    expect(upgradedS2.ownership).toBe("in_library");
    expect(upgradedS2.itemKey).toBe("NEW_QLORA_KEY");
    expect(upgradedS2.attachmentKey).toBe("NEW_QLORA_PDF");
    expect(upgradedS2.hasPdf).toBe(true);
  });

  it("handles spaced-caps R E F E R E N C E S headings and offline local-library lexical fallback", () => {
    const spacedPages: ReadingPathPageInput[] = [
      { pageNumber: 1, text: "1. Introduction\nWe extend LoRA adaptation." },
      {
        pageNumber: 2,
        text: "R E F E R E N C E S\n[1] E. J. Hu, Y. Shen. LoRA: Low-Rank Adaptation of Large Language Models. ICLR, 2022.",
      },
    ];
    const extracted = extractBackgroundAndReferencesFromPages(spacedPages);
    expect(extracted.referencesStartPage).toBe(2);
    expect(extracted.references.length).toBe(1);
    expect(extracted.references[0]?.title).toContain("LoRA");

    // Even with zero PDF pages and malformed LLM output, falls back lexically to local Zotero items
    const lexicalFallback = parseAndVerifyReadingPathResponse("bad json", {
      id: "rp-lex-1",
      target: TARGET_META,
      pages: [],
      extracted: { backgroundPages: [], references: [] },
      localLibraryItems: LOCAL_LIBRARY,
      externalReferences: [],
      offlineMode: true,
      privacyProtected: true,
    });
    expect(lexicalFallback.steps.some((s) => s.itemKey === "LIB_LORA")).toBe(true);
  });
});
