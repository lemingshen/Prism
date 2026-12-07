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
  buildLimitationFocusedPaperExcerpt,
  buildResearchGapsCanvasSeed,
  buildResearchGapsMessages,
  buildResearchGapsProposalDraftMessages,
  computeResearchGapsYearSpan,
  exportResearchGapsToMarkdown,
  parseAndGroundResearchGapsResponse,
  parseResilientResearchGapsJson,
  sanitizeResearchGapsPayload,
  sortPapersChronologically,
  type ResearchGapPaperInput,
} from "../../src/core/researchGaps";
import type { ResearchGapsPayload } from "../../src/core/types";

const PAPER_2022: ResearchGapPaperInput = {
  ref: {
    itemKey: "ITEM_2022",
    attachmentKey: "ATT_2022",
    libraryID: 1,
    title: "StaticPrune: One-Shot Pruning for Edge Federated Learning",
    authorsYear: "Chen et al., 2022",
    shortLabel: "StaticPrune (Chen et al., 2022)",
    year: "2022",
    venue: "MobiCom",
    pageCount: 10,
  },
  abstractText: "StaticPrune compresses global models via channel pruning before edge distribution.",
  pages: [
    {
      pageNumber: 1,
      text: "Introduction. Edge clients suffer from memory constraints when training federated models.",
    },
    {
      pageNumber: 8,
      text: "Limitations and Future Work. StaticPrune suffers from severe accuracy degradation under extreme non-IID label skew and requires fixed static channel masks that cannot adapt across training rounds. Evaluating Byzantine-robust aggregation under hardware heterogeneity remains an open problem.",
    },
    {
      pageNumber: 10,
      text: "References. [1] McMahan et al. 2017. [2] Li et al. 2020. [3] Karimireddy et al. 2020.",
    },
  ],
};

const PAPER_2024: ResearchGapPaperInput = {
  ref: {
    itemKey: "ITEM_2024",
    attachmentKey: "ATT_2024",
    libraryID: 1,
    title: "FedConv: Learning-on-Model Convolutional Compression for Heterogeneous FL",
    authorsYear: "Shen et al., 2024",
    shortLabel: "FedConv (Shen et al., 2024)",
    year: "2024",
    venue: "MobiSys",
    pageCount: 12,
  },
  abstractText:
    "FedConv replaces destructive channel pruning with learnable convolutional compression and transposed dilation.",
  pages: [
    {
      pageNumber: 1,
      text: "Introduction. Unlike static channel pruning, convolutional compression preserves full parameter expressivity.",
    },
    {
      pageNumber: 4,
      text: "Method. FedConv eliminates destructive static channel masks by using learnable 2D convolutional kernels to generate dynamic client-sized sub-models every round.",
    },
    {
      pageNumber: 11,
      text: "Discussion and Limitations. Although FedConv handles heterogeneous memory budgets, server-side Byzantine robustness against malicious compressed updates and theoretical convergence guarantees under partial participation remain unexplored for future work.",
    },
  ],
};

const NEIGHBOR_2026: ResearchGapPaperInput = {
  ref: {
    itemKey: "ITEM_NB_2026",
    attachmentKey: "ATT_NB_2026",
    libraryID: 1,
    title: "ZeroProxyFL: Data-Free Sub-Model Distillation for Heterogeneous Clients",
    authorsYear: "Park et al., 2026",
    shortLabel: "ZeroProxyFL (Park et al., 2026)",
    year: "2026",
    venue: "ICML",
    pageCount: 9,
    isLibraryNeighbor: true,
  },
  abstractText: "Removes auxiliary server-side proxy dataset requirements via synthetic inversion.",
  pages: [
    {
      pageNumber: 5,
      text: "Our synthetic data-free inversion completely eliminates the need for public server-side proxy data during heterogeneous sub-model alignment, while still assuming honest-but-curious clients.",
    },
  ],
};

describe("Epic 39: Verified Research Gap & Novelty Finder (/research-gaps)", () => {
  it("sorts papers chronologically oldest -> newest and computes year span", () => {
    const sorted = sortPapersChronologically([
      { id: "c", year: "2025" },
      { id: "nodate" },
      { id: "a", year: "2021-03" },
      { id: "b", year: "2023" },
    ]);
    expect(sorted.map((x) => x.id)).toEqual(["a", "b", "c", "nodate"]);
    expect(computeResearchGapsYearSpan(sorted)).toBe("2021–2025");
    expect(computeResearchGapsYearSpan([{ year: "2024" }])).toBe("2024");
    expect(computeResearchGapsYearSpan([{}])).toBeUndefined();
  });

  it("prioritizes Limitations & Future Work pages over pure References pages", () => {
    const excerpt = buildLimitationFocusedPaperExcerpt(PAPER_2022, "P1", 1200);
    expect(excerpt).toContain("[P1] itemKey=ITEM_2022");
    expect(excerpt).toContain("[p. 8]");
    expect(excerpt).toContain("Byzantine-robust aggregation");

    const messages = buildResearchGapsMessages({
      scopeLabel: "Federated Learning",
      targetPapers: [PAPER_2024, PAPER_2022],
      neighborPapers: [NEIGHBOR_2026],
      focusQuery: "Focus on security & deployment overhead",
      responseLanguageInstruction: "Respond in English.",
    });
    expect(messages).toHaveLength(2);
    const sysText = messages[0]?.parts[0]?.type === "text" ? messages[0].parts[0].text : "";
    const userText = messages[1]?.parts[0]?.type === "text" ? messages[1].parts[0].text : "";
    expect(sysText).toContain("PHASE 1");
    expect(sysText).toContain("PHASE 2");
    // Chronological order puts 2022 (P1) before 2024 (P2)
    expect(userText.indexOf("ITEM_2022")).toBeLessThan(userText.indexOf("ITEM_2024"));
    expect(userText).toContain("LIBRARY NEIGHBOR");
    expect(userText).toContain("ITEM_NB_2026");
  });

  it("parses JSON resiliently from fenced markdown blocks", () => {
    const parsed = parseResilientResearchGapsJson(
      'Analysis:\n```json\n{"title":"Gaps","themes":[]}\n```',
    );
    expect(parsed?.title).toBe("Gaps");
    expect(parseResilientResearchGapsJson("plain invalid text")).toBeNull();
  });

  it("separates still-open vs partially-addressed vs already-solved gaps with verbatim PDF grounding and page auto-correction", () => {
    const rawLlm = JSON.stringify({
      title: "Open Gaps in Heterogeneous Federated Learning",
      themes: [
        {
          title: "Static Destructive Channel Masking",
          status: "already_solved",
          novelty: "low",
          summary: "Earlier pruning-based methods relied on fixed destructive channel masks.",
          limitationEvidence: [
            {
              itemKey: "ITEM_2022",
              // Wrong claimed page 1 -> should auto-correct to page 8!
              pageNumber: 1,
              quote: "requires fixed static channel masks that cannot adapt across training rounds",
              note: "Fixed channel masks hurt convergence.",
            },
          ],
          resolutions: [
            {
              itemKey: "ITEM_2024",
              // Wrong claimed page 1 -> should auto-correct to page 4!
              pageNumber: 1,
              quote: "FedConv eliminates destructive static channel masks by using learnable 2D convolutional kernels",
              howAddressed: "Replaces static pruning with learnable dynamic convolutional compression.",
            },
          ],
          candidateHypotheses: [],
          validationChecklist: [],
        },
        {
          title: "Byzantine-Robust Aggregation Under Hardware Heterogeneity",
          status: "still_open",
          novelty: "high",
          summary:
            "Both 2022 and 2024 methods assume honest clients; no heterogeneous sub-model method handles adversarial compressed updates.",
          limitationEvidence: [
            {
              itemKey: "ITEM_2022",
              pageNumber: 8,
              quote: "Evaluating Byzantine-robust aggregation under hardware heterogeneity remains an open problem",
            },
            {
              itemKey: "ITEM_2024",
              pageNumber: 11,
              quote: "server-side Byzantine robustness against malicious compressed updates",
            },
          ],
          resolutions: [],
          candidateHypotheses: [
            "Dilated gradient-space median filtering detects poisoned sub-models without full-model decompression.",
          ],
          validationChecklist: [
            "Evaluate against label-flipping and sign-flipping attacks on CIFAR-10 non-IID.",
          ],
        },
        {
          title: "Server-Side Proxy Data Dependency",
          status: "partially_addressed",
          novelty: "medium",
          summary: "Proxy-free alignment removes public dataset needs but still assumes honest clients.",
          remainingSubGap: "Data-free alignment has not been verified under malicious clients.",
          limitationEvidence: [
            {
              itemKey: "ITEM_2024",
              pageNumber: 11,
              quote: "hallucinated non-existent sentence not found in pdf",
            },
          ],
          resolutions: [
            {
              itemKey: "ITEM_NB_2026",
              pageNumber: 5,
              quote: "eliminates the need for public server-side proxy data during heterogeneous sub-model alignment",
              howAddressed: "Uses synthetic data-free inversion on the server.",
            },
          ],
          candidateHypotheses: ["Combine robust synthetic inversion with norm clipping."],
          validationChecklist: ["Compare accuracy with and without public proxy datasets."],
        },
      ],
    });

    const { payload, citations } = parseAndGroundResearchGapsResponse({
      id: "gaps-test-1",
      rawText: rawLlm,
      scopeLabel: "Heterogeneous FL",
      libraryID: 1,
      targetPapers: [PAPER_2024, PAPER_2022],
      neighborPapers: [NEIGHBOR_2026],
      model: "claude-opus-4-6",
      now: 1700000000000,
    });

    // Sorted: still_open -> partially_addressed -> already_solved
    expect(payload.themes.map((t) => t.status)).toEqual([
      "still_open",
      "partially_addressed",
      "already_solved",
    ]);
    expect(payload.stillOpenCount).toBe(1);
    expect(payload.partiallyAddressedCount).toBe(1);
    expect(payload.alreadySolvedCount).toBe(1);
    expect(payload.libraryNeighborCount).toBe(1);
    expect(payload.yearSpan).toBe("2022–2026");

    // Page auto-correction on both limitation & resolution!
    const solvedTheme = payload.themes[2]!;
    expect(solvedTheme.limitationEvidence[0]?.pageNumber).toBe(8);
    expect(solvedTheme.limitationEvidence[0]?.verified).toBe(true);
    expect(solvedTheme.resolutions[0]?.pageNumber).toBe(4);
    expect(solvedTheme.resolutions[0]?.verified).toBe(true);

    // Library neighbor resolution properly tagged
    const partialTheme = payload.themes[1]!;
    expect(partialTheme.resolutions[0]?.isLibraryNeighbor).toBe(true);
    expect(partialTheme.resolutions[0]?.verified).toBe(true);
    // Hallucinated limitation quote flagged as unverified
    expect(partialTheme.limitationEvidence[0]?.verified).toBe(false);

    expect(payload.totalAnchorCount).toBe(6);
    expect(payload.verifiedAnchorCount).toBe(5);
    expect(citations.every((c) => c.pageIndex === c.pageNumber - 1)).toBe(true);
  });

  it("downgrades unsupported already_solved claims lacking valid resolution anchors to still_open", () => {
    const { payload } = parseAndGroundResearchGapsResponse({
      id: "gaps-guard-1",
      rawText: JSON.stringify({
        title: "Consistency Guard",
        themes: [
          {
            title: "Unsupported Solved Claim",
            status: "already_solved",
            novelty: "high",
            summary: "Claimed solved without citing any real paper in the library.",
            limitationEvidence: [
              {
                itemKey: "ITEM_2022",
                pageNumber: 8,
                quote: "Evaluating Byzantine-robust aggregation under hardware heterogeneity remains an open problem",
              },
            ],
            resolutions: [{ itemKey: "NONEXISTENT_KEY", pageNumber: 1, quote: "fake" }],
          },
        ],
      }),
      scopeLabel: "Guard Test",
      targetPapers: [PAPER_2022, PAPER_2024],
    });
    expect(payload.themes[0]?.status).toBe("still_open");
    expect(payload.stillOpenCount).toBe(1);
    expect(payload.alreadySolvedCount).toBe(0);
  });

  it("rejects inverted temporal resolutions (older paper solving newer limitation) and self-resolution tautologies", () => {
    const { payload } = parseAndGroundResearchGapsResponse({
      id: "gaps-temporal-guard",
      rawText: JSON.stringify({
        title: "Temporal Direction Guard",
        themes: [
          {
            title: "2024 Limitation Falsely Marked Solved by 2022 Paper",
            status: "already_solved",
            novelty: "high",
            summary: "2024 limitation cannot be resolved by a 2022 paper.",
            limitationEvidence: [
              {
                itemKey: "ITEM_2024",
                pageNumber: 11,
                quote: "server-side Byzantine robustness against malicious compressed updates",
              },
            ],
            resolutions: [
              {
                itemKey: "ITEM_2022",
                pageNumber: 1,
                quote: "Edge clients suffer from memory constraints when training federated models.",
                howAddressed: "Anachronistic claim from an older paper.",
              },
              {
                itemKey: "ITEM_2024",
                pageNumber: 4,
                quote: "FedConv eliminates destructive static channel masks",
                howAddressed: "Self-resolution tautology.",
              },
            ],
          },
        ],
      }),
      scopeLabel: "Temporal Guard",
      targetPapers: [PAPER_2022, PAPER_2024],
    });
    expect(payload.themes[0]?.resolutions).toHaveLength(0);
    expect(payload.themes[0]?.status).toBe("still_open");
  });

  it("preserves newer proposalDraft across conflict-free cross-device merge and separates Canvas limitation vs resolution keys", () => {
    const basePayload: ResearchGapsPayload = {
      id: "gaps-merge-draft",
      title: "Merge Draft Check",
      scopeLabel: "Collection: FL",
      libraryID: 1,
      yearSpan: "2022–2026",
      papers: [PAPER_2022.ref, NEIGHBOR_2026.ref],
      libraryNeighborCount: 1,
      themes: [
        {
          id: "gap-p1",
          title: "Proxy Data Dependency",
          status: "partially_addressed",
          novelty: "medium",
          summary: "Synthetic inversion removes public data need but assumes honest clients.",
          remainingSubGap: "Adversarial robustness under synthetic inversion.",
          limitationEvidence: [
            {
              itemKey: "ITEM_2022",
              libraryID: 1,
              paperShortLabel: PAPER_2022.ref.shortLabel,
              year: "2022",
              pageNumber: 8,
              quote: "requires fixed static channel masks",
              verified: true,
            },
          ],
          resolutions: [
            {
              itemKey: "ITEM_NB_2026",
              libraryID: 1,
              paperShortLabel: NEIGHBOR_2026.ref.shortLabel,
              year: "2026",
              pageNumber: 5,
              quote: "eliminates the need for public server-side proxy data",
              verified: true,
              howAddressed: "Uses synthetic data-free inversion.",
              isLibraryNeighbor: true,
            },
          ],
          candidateHypotheses: ["Test adversarial synthetic inversion."],
          validationChecklist: ["Run label-flip benchmark."],
        },
      ],
      stillOpenCount: 0,
      partiallyAddressedCount: 1,
      alreadySolvedCount: 0,
      verifiedAnchorCount: 2,
      totalAnchorCount: 2,
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };

    const seed = buildResearchGapsCanvasSeed(basePayload);
    expect(seed.researchGapNotes?.[0]?.linkedItemKeys).toEqual(["ITEM_2022"]);
    expect(seed.researchGapNotes?.[0]?.resolutionItemKeys).toEqual(["ITEM_NB_2026"]);

    // Device A has card with no draft; Device B drafted Proposal Motivation
    const storeA = createEmptyStore("__workspace__", "library", 1700000000100);
    const sessA0 = createEmptySession("library", "Gaps", 1700000000000);
    const { session: sessA1, node: uNode } = appendNode(sessA0, {
      parentId: null,
      role: "user",
      parts: [{ type: "markdown", text: "/research-gaps" }],
      now: 1700000000001,
    });
    const { session: sessA2, node: aNode } = appendNode(sessA1, {
      parentId: uNode.id,
      role: "assistant",
      parts: [{ type: "research_gaps_card", payload: basePayload }],
      now: 1700000000100,
    });
    storeA.sessions[sessA2.id] = sessA2;
    storeA.activeSessionId = sessA2.id;

    const payloadWithDraft: ResearchGapsPayload = {
      ...basePayload,
      updatedAt: 1700000000050,
      proposalDraft: {
        markdown: "Recent advances [1] address proxy needs yet leave robustness open.",
        citations: [],
        generatedAt: 1700000000050,
        model: "Local · qwen3",
      },
    };
    const storeB = createEmptyStore("__workspace__", "library", 1700000000050);
    storeB.sessions[sessA2.id] = {
      ...sessA2,
      updatedAt: 1700000000050,
      nodes: {
        ...sessA2.nodes,
        [aNode.id]: {
          ...aNode,
          parts: [{ type: "research_gaps_card", payload: payloadWithDraft }],
          updatedAt: 1700000000050,
        },
      },
    };
    storeB.activeSessionId = sessA2.id;

    const merged = mergePaperChatStores(storeA, storeB);
    const mergedPart = merged.sessions[sessA2.id]?.nodes[aNode.id]?.parts.find(
      (p) => p.type === "research_gaps_card",
    );
    expect(mergedPart?.type).toBe("research_gaps_card");
    if (mergedPart?.type === "research_gaps_card") {
      expect(mergedPart.payload.proposalDraft?.markdown).toContain("Recent advances [1]");
    }
  });

  it("exports Markdown, Proposal Motivation prompts, Research Canvas seeds, and round-trips through PaperChatStore", () => {
    const validPayload: ResearchGapsPayload = {
      id: "gaps-store-1",
      title: "Open Gaps in Heterogeneous FL",
      scopeLabel: "Collection: FL",
      libraryID: 1,
      yearSpan: "2022–2024",
      papers: [PAPER_2022.ref, PAPER_2024.ref],
      libraryNeighborCount: 0,
      themes: [
        {
          id: "gap-1",
          title: "Byzantine-Robust Heterogeneous Aggregation",
          status: "still_open",
          novelty: "high",
          summary: "No existing heterogeneous sub-model FL method resists malicious updates.",
          limitationEvidence: [
            {
              itemKey: "ITEM_2022",
              attachmentKey: "ATT_2022",
              libraryID: 1,
              paperShortLabel: PAPER_2022.ref.shortLabel,
              year: "2022",
              pageNumber: 8,
              quote: "Evaluating Byzantine-robust aggregation under hardware heterogeneity remains an open problem",
              verified: true,
            },
          ],
          resolutions: [],
          candidateHypotheses: ["Norm-bounded dilated median aggregation improves robustness."],
          validationChecklist: ["Test label-flipping attacks on CIFAR-10."],
        },
      ],
      stillOpenCount: 1,
      partiallyAddressedCount: 0,
      alreadySolvedCount: 0,
      verifiedAnchorCount: 1,
      totalAnchorCount: 1,
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };

    expect(sanitizeResearchGapsPayload(null)).toBeNull();
    expect(sanitizeResearchGapsPayload({ id: "x" })).toBeNull();

    const { markdown, citations } = exportResearchGapsToMarkdown(validPayload);
    expect(markdown).toContain("## Open Gaps in Heterogeneous FL");
    expect(markdown).toContain("[Verified Still Open]");
    expect(markdown).toContain("Candidate Research Hypotheses");
    expect(citations).toHaveLength(1);

    const draftReq = buildResearchGapsProposalDraftMessages({ payload: validPayload });
    expect(draftReq.messages).toHaveLength(2);
    expect(draftReq.citations).toHaveLength(1);

    const seed = buildResearchGapsCanvasSeed(validPayload);
    expect(seed.source).toBe("research_gaps");
    expect(seed.itemKeys).toEqual(["ITEM_2022"]);
    expect(seed.researchGapNotes).toHaveLength(1);
    expect(seed.researchGapNotes?.[0]?.color).toBe("green");
    expect(seed.researchGapNotes?.[0]?.linkedItemKeys).toEqual(["ITEM_2022"]);

    // PaperChatStore persistence + conflict-free sync merge + LLM history + outline + export
    const store = createEmptyStore("__workspace__", "library", 1700000000000);
    const sess0 = createEmptySession("library", "Research Gaps Session", 1700000000000);
    const { session: sess1, node: userNode } = appendNode(sess0, {
      parentId: null,
      role: "user",
      parts: [{ type: "markdown", text: "/research-gaps" }],
      now: 1700000000001,
    });
    const { session: sess2, node: asstNode } = appendNode(sess1, {
      parentId: userNode.id,
      role: "assistant",
      parts: [{ type: "research_gaps_card", payload: validPayload }],
      now: 1700000000002,
    });
    store.sessions[sess2.id] = sess2;
    store.activeSessionId = sess2.id;

    const sanitized = sanitizeStoreForPersistence(store);
    const parsed = parsePaperChatStore(JSON.parse(JSON.stringify(sanitized)), "__workspace__");
    expect(parsed).not.toBeNull();
    const restored = parsed?.sessions[sess2.id]?.nodes[asstNode.id];
    expect(restored?.parts[0]?.type).toBe("research_gaps_card");

    const remoteStore = createEmptyStore("__workspace__", "library", 1700000000010);
    remoteStore.sessions[sess2.id] = {
      ...sess2,
      updatedAt: 1700000000010,
      nodes: {
        ...sess2.nodes,
        [asstNode.id]: {
          ...asstNode,
          parts: [{ type: "markdown", text: "Remote summary" }],
          updatedAt: 1700000000010,
        },
      },
    };
    remoteStore.activeSessionId = sess2.id;
    const merged = mergePaperChatStores(store, remoteStore);
    expect(
      merged.sessions[sess2.id]?.nodes[asstNode.id]?.parts.some(
        (p) => p.type === "research_gaps_card",
      ),
    ).toBe(true);

    const history = buildLlmHistoryFromPath([userNode, asstNode]);
    const histText = history[1]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") ?? "";
    expect(histText).toContain("Byzantine-Robust Heterogeneous Aggregation");

    const outline = extractChatOutlineItems([userNode, { ...asstNode, pinned: true }]);
    expect(outline.some((o) => o.snippet.includes("Open Gaps in Heterogeneous FL"))).toBe(true);

    const exportedMd = exportSessionToMarkdown(sess2, { exportScope: "active-branch" });
    expect(exportedMd).toContain("## Open Gaps in Heterogeneous FL");
  });
});
