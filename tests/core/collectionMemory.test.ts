import { describe, expect, it } from "vitest";
import {
  buildMemoryDraftFromCanvasNote,
  buildMemoryDraftFromChatNode,
  buildMemoryDraftsFromContradictionRadar,
  buildMemoryDraftsFromExtractionMatrix,
  buildMemoryDraftsFromMathAudit,
  buildMemoryDraftsFromResearchGaps,
  createEmptyCollectionMemoryStore,
  DEFAULT_COLLECTION_MEMORY_MAX_CHARS,
  deleteCollectionMemoryItem,
  exportCollectionMemoryToMarkdown,
  exportCollectionMemoryToZoteroNoteHtml,
  mergeCollectionMemoryStores,
  resolveActiveCollectionMemoryIndicator,
  serializeCollectionMemoryPrompt,
  setCollectionMemoryGlobalEnabled,
  setCollectionMemoryHubEnabled,
  upsertCollectionMemoryItems,
} from "../../src/core/collectionMemory";
import type {
  ChatNode,
  CollectionMemoryHub,
  ContradictionRadarReport,
  MathTableAuditReport,
  ResearchCanvasNode,
  ResearchGapsPayload,
} from "../../src/core/types";

describe("Epic 44 — Living Collection Knowledge Hub (FR-44.1, FR-44.2, FR-44.3)", () => {
  it("serializes <collection_memory> byte-for-byte deterministically and strictly obeys the character budget (FR-44.1)", () => {
    let store = createEmptyCollectionMemoryStore(1_000);
    store = upsertCollectionMemoryItems(store, {
      collectionKey: "COL_B",
      collectionName: "Diffusion Models",
      now: 1_000,
      drafts: [
        {
          id: "m-b2",
          section: "hypothesis",
          title: "DDIM steps tradeoff",
          content: "25 steps match 1000-step DDPM FID on CIFAR-10.",
          sourceAuthorYear: "Song et al., 2021",
          pageNumber: 5,
        },
        {
          id: "m-b1",
          section: "finding",
          title: "Classifier-free guidance",
          content: "Improves FID/IS frontier without an external classifier.",
          sourceAuthorYear: "Ho & Salimans, 2022",
          pageNumber: 3,
          pinned: true,
        },
      ],
    }).store;

    store = upsertCollectionMemoryItems(store, {
      collectionKey: "COL_A",
      collectionName: "Federated Learning",
      now: 2_000,
      drafts: [
        {
          id: "m-a1",
          section: "conflict",
          title: "FedAvg under severe non-IID",
          content: "Diverges when Dirichlet alpha < 0.1 across 100 clients.",
          sourceAuthorYear: "Li et al., 2020",
          pageNumber: 7,
          pinned: true,
        },
        {
          id: "m-a2",
          section: "glossary",
          title: "Dirichlet(alpha)",
          content: "Standard label-skew partition protocol across clients.",
        },
      ],
    }).store;

    const hubA = store.hubs["COL_A"]!;
    const hubB = store.hubs["COL_B"]!;
    const reversedHubB: CollectionMemoryHub = {
      ...hubB,
      items: [...hubB.items].reverse(),
    };

    const run1 = serializeCollectionMemoryPrompt({
      hubs: [hubA, hubB],
      privacyFilter: { isLocalProvider: true },
    });
    const run2 = serializeCollectionMemoryPrompt({
      hubs: [reversedHubB, hubA],
      privacyFilter: { isLocalProvider: true },
    });

    expect(run1.promptBlock).toBe(run2.promptBlock);
    expect(run1.promptBlock).toContain("<collection_memory");
    expect(run1.promptBlock).toContain("</collection_memory>");
    expect(run1.charCount).toBe(run1.promptBlock.length);
    expect(run1.charCount).toBeLessThanOrEqual(DEFAULT_COLLECTION_MEMORY_MAX_CHARS);
    expect(run1.includedCount).toBe(4);
    expect(run1.activeHubKeys).toEqual(["COL_A", "COL_B"]);

    // Strict budget enforcement with many verbose items: pinned items survive, output <= cap
    let bigStore = createEmptyCollectionMemoryStore(3_000);
    bigStore = upsertCollectionMemoryItems(bigStore, {
      collectionKey: "COL_BIG",
      collectionName: "Huge Review",
      now: 3_000,
      drafts: [
        ...Array.from({ length: 18 }, (_, i) => ({
          id: `unpinned-${i}`,
          section: "finding" as const,
          title: `Routine finding #${i + 1}`,
          content: `Detailed observation ${"x".repeat(220)} #${i + 1}`,
        })),
        {
          id: "pinned-must-keep",
          section: "finding" as const,
          title: "Critical Pinned Consensus",
          content: "This pinned fact must always appear before unpinned entries.",
          pinned: true,
        },
      ],
    }).store;

    const bounded = serializeCollectionMemoryPrompt({
      hubs: [bigStore.hubs["COL_BIG"]!],
      maxChars: 900,
      privacyFilter: { isLocalProvider: true },
    });
    expect(bounded.promptBlock.length).toBeLessThanOrEqual(900);
    expect(bounded.promptBlock).toContain("Critical Pinned Consensus");
    expect(bounded.omittedForBudgetCount).toBeGreaterThan(0);

    // Pausing globally or per-collection disables prompt injection
    const pausedGlobal = serializeCollectionMemoryPrompt({
      hubs: [hubA],
      globalEnabled: false,
      privacyFilter: { isLocalProvider: true },
    });
    expect(pausedGlobal.promptBlock).toBe("");

    const disabledStore = setCollectionMemoryHubEnabled(store, "COL_A", false, "Federated Learning");
    const pausedHub = serializeCollectionMemoryPrompt({
      hubs: [disabledStore.hubs["COL_A"]!],
      privacyFilter: { isLocalProvider: true },
    });
    expect(pausedHub.promptBlock).toBe("");
  });

  it("merges concurrent multi-device edits conflict-free without resurrecting deleted entries (FR-44.1)", () => {
    const base = upsertCollectionMemoryItems(createEmptyCollectionMemoryStore(1_000), {
      collectionKey: "COL_SYNC",
      collectionName: "Sync Project",
      now: 1_000,
      drafts: [
        { id: "shared-1", section: "finding", title: "Original", content: "v1" },
        { id: "to-delete", section: "conflict", title: "Obsolete conflict", content: "resolved" },
      ],
    }).store;

    // Device A edits shared-1 and adds a new item while still holding stale "to-delete"
    const deviceA = upsertCollectionMemoryItems(base, {
      collectionKey: "COL_SYNC",
      now: 2_000,
      drafts: [
        { id: "shared-1", section: "finding", title: "Updated on A", content: "v2 from A" },
        { id: "only-a", section: "glossary", title: "Term A", content: "Added on Device A" },
      ],
    }).store;

    // Device B deletes "to-delete" at t=2500 and adds "only-b"
    let deviceB = deleteCollectionMemoryItem(base, "COL_SYNC", "to-delete", 2_500);
    deviceB = upsertCollectionMemoryItems(deviceB, {
      collectionKey: "COL_SYNC",
      now: 2_600,
      drafts: [{ id: "only-b", section: "hypothesis", title: "Hyp B", content: "Added on B" }],
    }).store;

    const mergedAB = mergeCollectionMemoryStores(deviceA, deviceB, 3_000);
    const mergedBA = mergeCollectionMemoryStores(deviceB, deviceA, 3_000);

    const idsAB = mergedAB.hubs["COL_SYNC"]!.items.map((i) => i.id).sort();
    const idsBA = mergedBA.hubs["COL_SYNC"]!.items.map((i) => i.id).sort();

    // Commutative, preserves both devices' additions, LWW edit wins, deleted item never resurrected
    expect(idsAB).toEqual(["only-a", "only-b", "shared-1"]);
    expect(idsBA).toEqual(["only-a", "only-b", "shared-1"]);
    expect(mergedAB.hubs["COL_SYNC"]!.items.find((i) => i.id === "shared-1")?.title).toBe(
      "Updated on A",
    );
    expect(mergedAB.hubs["COL_SYNC"]!.tombstones.some((t) => t.id === "to-delete")).toBe(true);
  });

  it("enforces fail-closed Privacy Guardrail isolation so protected facts never leak to cloud models (FR-44.3)", () => {
    let store = createEmptyCollectionMemoryStore(5_000);
    // Unprotected collection containing both a public-paper fact and a protected-paper fact
    store = upsertCollectionMemoryItems(store, {
      collectionKey: "COL_PUBLIC",
      collectionName: "Public Survey",
      now: 5_000,
      drafts: [
        {
          id: "pub-1",
          section: "finding",
          title: "Public benchmark result",
          content: "ResNet-50 achieves 76.1% ImageNet top-1.",
          sourceItemKey: "ITEM_PUBLIC",
        },
        {
          id: "secret-by-key",
          section: "finding",
          title: "Unpublished confidential ablation",
          content: "Our private clinical cohort shows 94.2% AUC.",
          sourceItemKey: "ITEM_CONFIDENTIAL",
        },
        {
          id: "secret-by-stamp",
          section: "hypothesis",
          title: "Stamped protected hypothesis",
          content: "Internal drug candidate X outperformed baseline.",
          capturedFromProtectedSource: true,
        },
        {
          id: "secret-by-unverified",
          section: "conflict",
          title: "Unverified item source",
          content: "Item could not be loaded during live privacy check.",
          sourceItemKey: "ITEM_MISSING",
        },
      ],
    }).store;

    // Protected collection hub
    store = upsertCollectionMemoryItems(store, {
      collectionKey: "COL_SECRET",
      collectionName: "Confidential Grants",
      now: 5_100,
      drafts: [
        {
          id: "col-secret-1",
          section: "finding",
          title: "Grant internal claim",
          content: "Never send to cloud.",
        },
      ],
    }).store;

    // 1. Cloud provider: strips protected item, stamped item, unverified item, and protected hub
    const cloudRes = serializeCollectionMemoryPrompt({
      hubs: [store.hubs["COL_PUBLIC"]!, store.hubs["COL_SECRET"]!],
      privacyFilter: {
        isLocalProvider: false,
        protectedItemKeys: new Set(["ITEM_CONFIDENTIAL"]),
        protectedCollectionKeys: new Set(["COL_SECRET"]),
        unverifiedItemKeys: new Set(["ITEM_MISSING"]),
      },
    });
    expect(cloudRes.includedCount).toBe(1);
    expect(cloudRes.strippedForPrivacyCount).toBe(4);
    expect(cloudRes.promptBlock).toContain("Public benchmark result");
    expect(cloudRes.promptBlock).not.toContain("Unpublished confidential ablation");
    expect(cloudRes.promptBlock).not.toContain("Stamped protected hypothesis");
    expect(cloudRes.promptBlock).not.toContain("Unverified item source");
    expect(cloudRes.promptBlock).not.toContain("Grant internal claim");

    // 2. Cloud fail-closed when collection hierarchy lookup fails -> 0 items sent
    const failClosedRes = serializeCollectionMemoryPrompt({
      hubs: [store.hubs["COL_PUBLIC"]!],
      privacyFilter: {
        isLocalProvider: false,
        failClosedAllCloud: true,
      },
    });
    expect(failClosedRes.promptBlock).toBe("");
    expect(failClosedRes.includedCount).toBe(0);
    expect(failClosedRes.strippedForPrivacyCount).toBe(4);

    // 3. Local provider (Ollama / LM Studio): all 5 items allowed offline
    const localRes = serializeCollectionMemoryPrompt({
      hubs: [store.hubs["COL_PUBLIC"]!, store.hubs["COL_SECRET"]!],
      privacyFilter: {
        isLocalProvider: true,
        protectedItemKeys: new Set(["ITEM_CONFIDENTIAL"]),
        protectedCollectionKeys: new Set(["COL_SECRET"]),
      },
    });
    expect(localRes.includedCount).toBe(5);
    expect(localRes.strippedForPrivacyCount).toBe(0);
    expect(localRes.promptBlock).toContain("Unpublished confidential ablation");
    expect(localRes.promptBlock).toContain("Grant internal claim");
  });

  it("builds cross-studio drafts, resolves Context Bar indicator, and exports Markdown/Obsidian/Zotero Note (FR-44.2)", () => {
    const chatNode: ChatNode = {
      id: "n1",
      parentId: null,
      role: "assistant",
      parts: [{ type: "markdown", text: "**LoRA rank 8 suffices** for downstream instruction tuning." }],
      childrenIds: [],
      activeChildIndex: 0,
      createdAt: 100,
      updatedAt: 100,
      pinned: true,
      citations: [
        {
          id: "c1",
          itemKey: "PAPER1",
          libraryID: 1,
          pageNumber: 5,
          pageIndex: 4,
          quoteSnippet: "r=8 matches full fine-tuning",
          paperTitle: "LoRA",
          authorYear: "Hu et al., 2022",
        },
      ],
    };
    const chatDraft = buildMemoryDraftFromChatNode(chatNode);
    expect(chatDraft.section).toBe("finding");
    expect(chatDraft.sourceKind).toBe("chat_pin");
    expect(chatDraft.sourceItemKey).toBe("PAPER1");
    expect(chatDraft.pageNumber).toBe(5);
    expect(chatDraft.pinned).toBe(true);

    const radarReport: ContradictionRadarReport = {
      id: "rad-1",
      title: "Radar",
      scopeLabel: "Survey",
      papers: [],
      themes: [
        {
          id: "t1",
          theme: "BatchNorm vs LayerNorm in FL",
          stance: "direct_contradiction",
          summary: "Paper A prefers FedBN while Paper B shows GroupNorm outperforms.",
          rootCause: "Feature shift severity",
          positions: [
            {
              id: "p1",
              paperItemKey: "P_A",
              paperTitle: "FedBN",
              authorsYear: "Li et al., 2021",
              claim: "Local BN helps.",
              citations: [],
              groundingStatus: "verified",
            },
          ],
          openQuestions: [],
        },
        {
          id: "t2",
          theme: "Communication compression saves bandwidth",
          stance: "consensus",
          summary: "All papers agree gradient quantization cuts uplink cost >4x.",
          positions: [],
          openQuestions: [],
        },
      ],
      droppedUngroundedCount: 0,
      createdAt: 100,
      updatedAt: 100,
    };
    const radarDrafts = buildMemoryDraftsFromContradictionRadar(radarReport);
    expect(radarDrafts).toHaveLength(2);
    expect(radarDrafts[0]!.section).toBe("conflict");
    expect(radarDrafts[0]!.sourceItemKey).toBe("P_A");
    expect(radarDrafts[1]!.section).toBe("finding");

    const gapsPayload: ResearchGapsPayload = {
      id: "gap-1",
      title: "Gaps",
      scopeLabel: "Survey",
      papers: [],
      libraryNeighborCount: 2,
      themes: [
        {
          id: "g1",
          title: "Long-horizon forgetting in streaming FL",
          status: "still_open",
          novelty: "high",
          summary: "No method bounds drift beyond 500 rounds.",
          limitationEvidence: [
            {
              itemKey: "P_G",
              paperShortLabel: "Chen et al. 2024",
              pageNumber: 9,
              quote: "we leave long horizons to future work",
              verified: true,
            },
          ],
          resolutions: [],
          candidateHypotheses: ["Periodic replay anchors bound drift sublinearly."],
          validationChecklist: [],
        },
      ],
      stillOpenCount: 1,
      partiallyAddressedCount: 0,
      alreadySolvedCount: 0,
      verifiedAnchorCount: 1,
      totalAnchorCount: 1,
      createdAt: 100,
      updatedAt: 100,
    };
    const gapDrafts = buildMemoryDraftsFromResearchGaps(gapsPayload);
    expect(gapDrafts.map((d) => d.section)).toEqual(["conflict", "hypothesis"]);
    expect(gapDrafts[0]!.pageNumber).toBe(9);

    const mathReport: MathTableAuditReport = {
      id: "audit-1",
      itemKey: "P_M",
      paperTitle: "Benchmark Paper",
      authorsYear: "Wang et al., 2025",
      title: "Math Audit",
      summary: "1 discrepancy",
      checks: [
        {
          id: "ck1",
          title: "Table 2 Average F1",
          category: "column_average",
          status: "discrepancy",
          tableLabel: "Table 2",
          reportedValue: "84.2",
          expectedValue: "81.9",
          explanation: "Mean of row entries is 81.9, not 84.2.",
          verificationSource: "deterministic",
          pageNumber: 6,
          verified: true,
        },
      ],
      passCount: 0,
      warningCount: 0,
      discrepancyCount: 1,
      verificationScript: "",
      sandboxExecuted: false,
      createdAt: 100,
      updatedAt: 100,
    };
    const mathDrafts = buildMemoryDraftsFromMathAudit(mathReport);
    expect(mathDrafts).toHaveLength(1);
    expect(mathDrafts[0]!.section).toBe("conflict");
    expect(mathDrafts[0]!.content).toContain("84.2 → Computed: 81.9");

    const canvasNode: ResearchCanvasNode = {
      id: "cn1",
      kind: "note",
      x: 0,
      y: 0,
      width: 240,
      height: 160,
      title: "Synthesis Takeaway",
      markdown: "Combining LoRA with quantization cuts VRAM by 65%.",
      createdAt: 100,
      updatedAt: 100,
    };
    const canvasDraft = buildMemoryDraftFromCanvasNote(canvasNode);
    expect(canvasDraft.sourceKind).toBe("canvas_note");

    const matrixDrafts = buildMemoryDraftsFromExtractionMatrix({
      templateName: "Efficiency Matrix",
      columns: [
        { id: "c1", label: "Dataset" },
        { id: "c2", label: "Top-1" },
      ],
      rows: [
        {
          itemKey: "P1",
          title: "Paper One",
          authorsSummary: "Kim",
          year: "2024",
          values: { c1: "ImageNet", c2: "85.1%" },
        },
      ],
    });
    expect(matrixDrafts[0]!.section).toBe("glossary");
    expect(matrixDrafts[1]!.section).toBe("finding");

    // Context Bar indicator visibility & pause behavior
    let store = upsertCollectionMemoryItems(createEmptyCollectionMemoryStore(100), {
      collectionKey: "COL1",
      collectionName: "Vision",
      now: 100,
      drafts: [chatDraft],
    }).store;

    const indWithPaperInCol = resolveActiveCollectionMemoryIndicator(store, ["COL1"], null, {
      COL1: "Vision",
    });
    expect(indWithPaperInCol.showPill).toBe(true);
    expect(indWithPaperInCol.isInjecting).toBe(true);
    expect(indWithPaperInCol.totalItemCount).toBe(1);

    const indUnrelatedPaper = resolveActiveCollectionMemoryIndicator(store, ["COL_EMPTY"], null, {
      COL_EMPTY: "Other",
    });
    expect(indUnrelatedPaper.showPill).toBe(false);

    const indViewingEmptyCol = resolveActiveCollectionMemoryIndicator(store, [], "COL_EMPTY", {
      COL_EMPTY: "Other",
    });
    expect(indViewingEmptyCol.showPill).toBe(true);
    expect(indViewingEmptyCol.totalItemCount).toBe(0);

    store = setCollectionMemoryGlobalEnabled(store, false, 200);
    const indPaused = resolveActiveCollectionMemoryIndicator(store, ["COL1"], null);
    expect(indPaused.isInjecting).toBe(false);

    // Export formats
    const hub = store.hubs["COL1"]!;
    const obsidianMd = exportCollectionMemoryToMarkdown(hub, {
      obsidianFrontmatter: true,
      now: new Date("2026-12-07T00:00:00Z"),
    });
    expect(obsidianMd).toContain("zotero_collection_key: \"COL1\"");
    expect(obsidianMd).toContain("zotero://select/library/items/PAPER1");
    expect(obsidianMd).toContain("## Established Findings & Consensus");

    const noteHtml = exportCollectionMemoryToZoteroNoteHtml(hub);
    expect(noteHtml).toContain("<h1>Vision — Collection Knowledge Hub</h1>");
    expect(noteHtml).toContain("Hu et al., 2022, p. 5");

    // Idempotent deduplication: re-saving the same finding updates in-place & preserves UUID
    const firstId = store.hubs["COL1"]!.items[0]!.id;
    const deduped = upsertCollectionMemoryItems(store, {
      collectionKey: "COL1",
      collectionName: "Vision",
      now: 500,
      drafts: [
        {
          ...chatDraft,
          content: "Updated elaboration for LoRA rank 8.",
        },
      ],
    });
    expect(deduped.store.hubs["COL1"]!.items).toHaveLength(1);
    expect(deduped.store.hubs["COL1"]!.items[0]!.id).toBe(firstId);
    expect(deduped.store.hubs["COL1"]!.items[0]!.content).toBe(
      "Updated elaboration for LoRA rank 8.",
    );

    // Per-theme single-finding extraction from Contradiction Radar & Research Gaps
    const singleRadar = buildMemoryDraftsFromContradictionRadar(radarReport, "t2");
    expect(singleRadar).toHaveLength(1);
    expect(singleRadar[0]!.section).toBe("finding");
    expect(singleRadar[0]!.title).toContain("Communication compression");

    const singleGap = buildMemoryDraftsFromResearchGaps(gapsPayload, "g1");
    expect(singleGap).toHaveLength(1);
    expect(singleGap[0]!.section).toBe("conflict");
  });
});
