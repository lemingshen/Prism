import { describe, expect, it } from "vitest";
import { exportSessionToMarkdown } from "../../src/core/chat/serialization";
import {
  appendNode,
  buildLlmHistoryFromPath,
  createEmptySession,
  createEmptyStore,
  extractChatOutlineItems,
  mergePaperChatStores,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import {
  buildGuidedReadMessages,
  exportGuidedReadToMarkdown,
  extractPdfSectionOutline,
  GUIDED_READ_ROLE_DEFS,
  parseAndVerifyGuidedReadResponse,
  sanitizeGuidedReadPayload,
  verifyQuoteAgainstPdfPages,
  type GuidedReadPageInput,
  type GuidedReadPaperMeta,
} from "../../src/core/guidedRead";

const SAMPLE_PAPER: GuidedReadPaperMeta = {
  itemKey: "ITEM_GR_1",
  attachmentKey: "ATT_GR_1",
  libraryID: 1,
  title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
  authorsYear: "Shen et al., 2024",
  venue: "ACM MobiSys 2024",
  hasPdf: true,
};

const SAMPLE_PAGES: GuidedReadPageInput[] = [
  {
    pageNumber: 1,
    text: [
      "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
      "Abstract",
      "Existing federated learning frameworks struggle when edge devices possess severely heterogeneous memory and compute budgets.",
      "1. Introduction",
      "We propose FedConv, a learning-on-model paradigm that dynamically compresses convolutional weights into client-specific submodels without sacrificing accuracy.",
      "Figure 1: System architecture overview across mobile clients.",
    ].join("\n"),
  },
  {
    pageNumber: 2,
    text: [
      "2. Related Work",
      "Prior submodel extraction methods rely on static width pruning or fixed layer dropping, which degrades representation quality on non-IID data.",
      "3. Methodology",
      "Our trans-convolutional aggregation operator projects heterogeneous client updates back into a shared high-capacity server model via learnable dilated kernels.",
    ].join("\n"),
  },
  {
    pageNumber: 3,
    text: [
      "4. Experimental Setup",
      "We evaluate FedConv across four image and audio benchmarks including CIFAR-100, FEMNIST, and SpeechCommands on 120 Raspberry Pi and Jetson Nano edge devices.",
      "Table 1: 92.4 88.1 79.3 64.0 55.2",
      "4.2 Main Results",
      "FedConv achieves up to 3.4x faster convergence and 6.8% higher top-1 accuracy compared to HeteroFL and FjORD under extreme resource heterogeneity.",
    ].join("\n"),
  },
  {
    pageNumber: 4,
    text: [
      "5. Limitations and Future Work",
      "A key limitation of our current design is that trans-convolutional parameter alignment assumes convolutional layers and requires adaptation for pure transformer blocks.",
      "6. Conclusion",
      "FedConv demonstrates that learning directly on model parameters unlocks practical heterogeneous federated learning at the edge.",
      "Appendix A: Hyperparameters",
      "We train each local client for 5 epochs with SGD momentum 0.9 and cosine learning rate decay.",
    ].join("\n"),
  },
];

describe("Epic 41: Guided Paper Skim & Auto-Highlight Roadmap (/guide-read)", () => {
  it("extracts deterministic academic section outlines while ignoring figure/table captions and numeric rows", () => {
    const outline = extractPdfSectionOutline(SAMPLE_PAGES);
    const headings = outline.map((s) => s.heading);
    expect(headings).toContain("Abstract");
    expect(headings).toContain("1. Introduction");
    expect(headings).toContain("2. Related Work");
    expect(headings).toContain("3. Methodology");
    expect(headings).toContain("4. Experimental Setup");
    expect(headings).toContain("4.2 Main Results");
    expect(headings).toContain("5. Limitations and Future Work");
    expect(headings).toContain("Appendix A: Hyperparameters");

    // Must not mistake Figure/Table captions or numeric rows for sections
    expect(headings.some((h) => h.startsWith("Figure 1"))).toBe(false);
    expect(headings.some((h) => h.startsWith("Table 1"))).toBe(false);

    const intro = outline.find((s) => s.heading === "1. Introduction");
    expect(intro?.pageNumber).toBe(1);
    expect(intro?.openingSnippet).toContain("FedConv");

    const appendix = outline.find((s) => s.heading === "Appendix A: Hyperparameters");
    expect(appendix?.pageNumber).toBe(4);
  });

  it("handles IEEE inline Abstract, skips numbered References pollution while keeping Appendix, and dehyphenates line-wrapped quotes", () => {
    const ieeePages: GuidedReadPageInput[] = [
      {
        pageNumber: 1,
        text: [
          "Abstract—We introduce an ultra-fast edge compiler that dynamically com-",
          "presses transformer weights across mobile NPUs.",
          "I. INTRODUCTION",
          "Mobile accelerators have limited on-chip SRAM.",
        ].join("\n"),
      },
      {
        pageNumber: 2,
        text: [
          "II. SYSTEM DESIGN",
          "Our kernel fusion pipeline eliminates intermediate memory copies.",
          "References",
          "12. Attention Is All You Need",
          "13. Deep Residual Learning for Image Recognition",
          "Appendix A: Additional Proofs",
          "Theorem 1 guarantees bounded quantization error under 4-bit weights.",
        ].join("\n"),
      },
    ];

    const outline = extractPdfSectionOutline(ieeePages);
    const headings = outline.map((s) => s.heading);
    expect(headings).toContain("Abstract");
    expect(headings).toContain("I. INTRODUCTION");
    expect(headings).toContain("II. SYSTEM DESIGN");
    expect(headings).toContain("References");
    expect(headings).toContain("Appendix A: Additional Proofs");
    // Numbered bibliography entries inside References must never pollute the section outline
    expect(headings.some((h) => h.includes("Attention Is All You Need"))).toBe(false);
    expect(headings.some((h) => h.includes("Deep Residual Learning"))).toBe(false);

    // Hyphenated line wrap (`com-\npress`) verifies via 4-pass matcher and returns clean dehyphenated text
    const wrapCheck = verifyQuoteAgainstPdfPages(
      "We introduce an ultra-fast edge compiler that dynamically compresses transformer weights across mobile NPUs.",
      1,
      ieeePages,
    );
    expect(wrapCheck.verified).toBe(true);
    expect(wrapCheck.matchedText).toContain("compresses");
    expect(wrapCheck.matchedText).not.toContain("com- press");
  });

  it("injects active Research Persona, focus angle, outline, and verbatim quote rules into prompts", () => {
    const outline = extractPdfSectionOutline(SAMPLE_PAGES);
    const msgs = buildGuidedReadMessages({
      paper: SAMPLE_PAPER,
      pages: SAMPLE_PAGES,
      outline,
      personaText: "Focus on edge deployment latency, memory footprint, and transformer compatibility.",
      focusAngle: "10-minute systems review",
      targetLanguageName: "Simplified Chinese (简体中文)",
    });

    expect(msgs).toHaveLength(2);
    const sys = msgs[0]!.parts[0]!.type === "text" ? msgs[0]!.parts[0]!.text : "";
    const usr = msgs[1]!.parts[0]!.type === "text" ? msgs[1]!.parts[0]!.text : "";
    expect(sys).toContain("100% VERBATIM");
    expect(sys).toContain("Simplified Chinese");
    expect(usr).toContain("ACTIVE RESEARCH PERSONA");
    expect(usr).toContain("edge deployment latency");
    expect(usr).toContain("10-minute systems review");
    expect(usr).toContain("3. Methodology");
  });

  it("strictly validates all 5 color-coded highlights via 4-pass PDF matcher and auto-corrects misstated pages", () => {
    // Direct 4-pass check: quote actually sits on page 4 even when page 2 is claimed
    const wrongPageCheck = verifyQuoteAgainstPdfPages(
      "A key limitation of our current design is that trans-convolutional parameter alignment assumes convolutional layers and requires adaptation for pure transformer blocks.",
      2,
      SAMPLE_PAGES,
    );
    expect(wrongPageCheck.verified).toBe(true);
    expect(wrongPageCheck.pageNumber).toBe(4);
    expect(wrongPageCheck.pageCorrected).toBe(true);
    expect(wrongPageCheck.confidence).toBeGreaterThanOrEqual(0.9);

    // Hallucinated quote fails verification cleanly
    const fakeCheck = verifyQuoteAgainstPdfPages(
      "Our quantum photonic accelerator achieves 99.9% accuracy on ImageNet-22K with zero energy consumption.",
      3,
      SAMPLE_PAGES,
    );
    expect(fakeCheck.verified).toBe(false);

    const outline = extractPdfSectionOutline(SAMPLE_PAGES);
    const llmJson = JSON.stringify({
      tldr: "FedConv introduces a learning-on-model paradigm for heterogeneous edge clients, achieving 3.4x faster convergence.",
      sections: [
        {
          heading: "1. Introduction",
          priority: "must_read",
          pageNumber: 1,
          endPageNumber: 1,
          estimatedMinutes: 2,
          takeaway: "Frames edge device heterogeneity and motivates learning-on-model compression.",
          whyPriority: "Directly aligns with your edge systems focus.",
          anchorQuote: "We propose FedConv, a learning-on-model paradigm that dynamically compresses",
        },
        {
          heading: "2. Related Work",
          priority: "skim",
          pageNumber: 2,
          estimatedMinutes: 1,
          takeaway: "Contrasts static width pruning and layer dropping baselines.",
          anchorQuote: "Prior submodel extraction methods rely on static width pruning",
        },
        {
          heading: "3. Methodology",
          priority: "must_read",
          pageNumber: 2,
          estimatedMinutes: 4,
          takeaway: "Details the trans-convolutional aggregation operator with dilated kernels.",
          anchorQuote: "Our trans-convolutional aggregation operator projects heterogeneous client updates",
        },
        {
          heading: "4.2 Main Results",
          priority: "must_read",
          pageNumber: 3,
          estimatedMinutes: 3,
          takeaway: "Reports 3.4x faster convergence and +6.8% accuracy over HeteroFL/FjORD.",
          anchorQuote: "FedConv achieves up to 3.4x faster convergence and 6.8% higher top-1 accuracy",
        },
        {
          heading: "Appendix A: Hyperparameters",
          priority: "skip",
          pageNumber: 4,
          estimatedMinutes: 1,
          takeaway: "Reference training hyperparameters (SGD, 5 local epochs).",
          anchorQuote: "We train each local client for 5 epochs with SGD momentum 0.9",
        },
      ],
      keyPassages: [
        // Intentionally shuffled order + wrong claimed page on main_limitation to test canonical sorting & auto-correction
        {
          role: "main_limitation",
          pageNumber: 2, // Actually on page 4!
          quote:
            "A key limitation of our current design is that trans-convolutional parameter alignment assumes convolutional layers and requires adaptation for pure transformer blocks.",
          comment: "Convolutional assumption limits drop-in transformer use.",
        },
        {
          role: "core_claim",
          pageNumber: 1,
          quote:
            "We propose FedConv, a learning-on-model paradigm that dynamically compresses convolutional weights into client-specific submodels without sacrificing accuracy.",
          comment: "Core paradigm shift from static pruning to learning-on-model.",
        },
        {
          role: "key_method",
          pageNumber: 2,
          quote:
            "Our trans-convolutional aggregation operator projects heterogeneous client updates back into a shared high-capacity server model via learnable dilated kernels.",
          comment: "Central aggregation mechanism enabling heterogeneous fusion.",
        },
        {
          role: "headline_result",
          pageNumber: 3,
          quote:
            "FedConv achieves up to 3.4x faster convergence and 6.8% higher top-1 accuracy compared to HeteroFL and FjORD under extreme resource heterogeneity.",
          comment: "Strongest headline convergence & accuracy improvement.",
        },
        {
          role: "experimental_setup",
          pageNumber: 3,
          quote:
            "We evaluate FedConv across four image and audio benchmarks including CIFAR-100, FEMNIST, and SpeechCommands on 120 Raspberry Pi and Jetson Nano edge devices.",
          comment: "Real 120-device hardware testbed across 4 datasets.",
        },
      ],
    });

    const { payload, citations } = parseAndVerifyGuidedReadResponse({
      id: "gr-test-1",
      rawText: llmJson,
      paper: SAMPLE_PAPER,
      pages: SAMPLE_PAGES,
      outline,
      personaActive: true,
      personaSummary: "Edge systems researcher",
      now: 1700000000000,
    });

    expect(payload.verifiedSectionsCount).toBe(5);
    expect(payload.verifiedPassagesCount).toBe(5);
    expect(payload.totalPassagesCount).toBe(5);
    expect(payload.personaActive).toBe(true);
    expect(payload.mustReadMinutes).toBe(9);

    // Canonical 5-color order: Yellow -> Blue -> Green -> Red -> Purple
    expect(payload.keyPassages.map((k) => k.role)).toEqual(GUIDED_READ_ROLE_DEFS.map((d) => d.role));
    expect(payload.keyPassages.map((k) => k.colorHex)).toEqual([
      "#ffd400",
      "#2ea8e5",
      "#5fb236",
      "#ff6666",
      "#a28ae5",
    ]);

    // Limitation passage must have been auto-corrected from page 2 -> page 4!
    const lim = payload.keyPassages.find((k) => k.role === "main_limitation");
    expect(lim?.pageNumber).toBe(4);
    expect(lim?.pageCorrected).toBe(true);
    expect(lim?.verified).toBe(true);

    // Every section and key passage has a grounded CitationAnchor for click-to-jump
    expect(citations.length).toBe(10);
    expect(citations.every((c) => c.itemKey === SAMPLE_PAPER.itemKey && c.pageNumber >= 1)).toBe(true);
  });

  it("falls back cleanly to deterministic outline on malformed LLM output and round-trips through PaperChatStore sync", () => {
    const outline = extractPdfSectionOutline(SAMPLE_PAGES);
    const { payload } = parseAndVerifyGuidedReadResponse({
      id: "gr-fallback-1",
      rawText: "not valid json at all",
      paper: SAMPLE_PAPER,
      pages: SAMPLE_PAGES,
      outline,
      personaActive: false,
      now: 1700000000000,
    });

    expect(payload.sections.length).toBeGreaterThanOrEqual(4);
    expect(payload.verifiedSectionsCount).toBe(payload.sections.length);
    expect(sanitizeGuidedReadPayload(null)).toBeNull();

    const md = exportGuidedReadToMarkdown(payload);
    expect(md).toContain("Guided Paper Skim Roadmap");
    expect(md).toContain("3. Methodology");

    const store = createEmptyStore(SAMPLE_PAPER.itemKey, "paper", 1700000000000);
    const s0 = createEmptySession("paper", "Guided Skim", 1700000000000);
    const { session: s1, node: u1 } = appendNode(s0, {
      parentId: null,
      role: "user",
      parts: [{ type: "markdown", text: "/guide-read" }],
      now: 1700000000001,
    });
    const { session: s2, node: a1 } = appendNode(s1, {
      parentId: u1.id,
      role: "assistant",
      parts: [{ type: "guided_read_card", payload }],
      now: 1700000000002,
    });
    store.sessions[s2.id] = s2;
    store.activeSessionId = s2.id;

    const parsed = parsePaperChatStore(
      JSON.parse(JSON.stringify(sanitizeStoreForPersistence(store))),
      SAMPLE_PAPER.itemKey,
    );
    expect(parsed?.sessions[s2.id]?.nodes[a1.id]?.parts[0]?.type).toBe("guided_read_card");

    const merged = mergePaperChatStores(store, parsed!);
    expect(
      merged.sessions[s2.id]?.nodes[a1.id]?.parts.some((p) => p.type === "guided_read_card"),
    ).toBe(true);

    const hist = buildLlmHistoryFromPath([u1, a1]);
    const histText = hist.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n");
    expect(histText).toContain("Guided Paper Skim Roadmap");

    const outlineItems = extractChatOutlineItems([u1, { ...a1, pinned: true }]);
    expect(outlineItems.some((o) => o.snippet.includes("Guided Skim"))).toBe(true);

    const exported = exportSessionToMarkdown(s2, { exportScope: "active-branch" });
    expect(exported).toContain("Guided Paper Skim Roadmap");
  });
});
