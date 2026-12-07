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
  buildCompactPaperDiffContext,
  buildPaperDiffCanvasSeed,
  buildPaperDiffMessages,
  exportPaperDiffToLatex,
  exportPaperDiffToMarkdown,
  mapDiffRelationshipToCanvasEdge,
  parseAndGroundPaperDiffResponse,
  parseResilientPaperDiffJson,
  resolvePaperDiffOrder,
  sanitizePaperDiffPayload,
  type PaperDiffPaperInput,
} from "../../src/core/paperDiff";
import type { PaperDiffPayload } from "../../src/core/types";

const BASE_PAPER: PaperDiffPaperInput = {
  ref: {
    itemKey: "ITEM_BASE_A",
    attachmentKey: "ATT_A",
    libraryID: 1,
    title: "FedAvg: Communication-Efficient Learning of Deep Networks",
    authorsYear: "McMahan et al., 2017",
    shortLabel: "McMahan et al. (2017)",
    year: "2017",
    venue: "AISTATS",
    pageCount: 5,
  },
  abstractText: "We present FederatedAveraging (FedAvg) for decentralized learning across clients.",
  pages: [
    {
      pageNumber: 1,
      text: "Introduction. Federated learning trains a shared global model via iterative local SGD and server averaging.",
    },
    {
      pageNumber: 3,
      text: "Method. In FedAvg, all clients receive the identical full global model w_t and perform weighted averaging w_{t+1} = sum_k (n_k / n) w_{t+1}^k.",
    },
    {
      pageNumber: 5,
      text: "Experiments on CIFAR-10 and MNIST report 78.4% test accuracy under IID partitions with 100 clients.",
    },
  ],
};

const TARGET_PAPER: PaperDiffPaperInput = {
  ref: {
    itemKey: "ITEM_TARGET_B",
    attachmentKey: "ATT_B",
    libraryID: 1,
    title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Learning",
    authorsYear: "Shen et al., 2024",
    shortLabel: "Shen et al. (2024)",
    year: "2024",
    venue: "MobiSys",
    pageCount: 8,
  },
  abstractText:
    "FedConv introduces convolutional compression and transposed convolutional dilation to serve heterogeneous clients.",
  pages: [
    {
      pageNumber: 2,
      text: "Unlike homogeneous FedAvg, resource-constrained edge clients cannot host the full server model.",
    },
    {
      pageNumber: 4,
      text: "Convolutional Compression compresses server weights W using learnable 2D kernels K_c to generate heterogeneous sub-models without pruning loss.",
    },
    {
      pageNumber: 6,
      text: "In aggregation, transposed convolutional dilation reconstructs full-size models before weighted fusion: W_{t+1} = sum_k alpha_k D_k(W_k).",
    },
    {
      pageNumber: 8,
      text: "On CIFAR-10 and HAR under non-IID heterogeneity, FedConv achieves 86.2% accuracy (+7.8% over FedAvg) while requiring extra server-side proxy data for pre-training.",
    },
  ],
};

describe("Epic 38: Visual Paper-to-Paper Diff & Delta Reader", () => {
  it("resolves chronological Base (A) -> Target (B) order and preserves input order on ties", () => {
    const ordered = resolvePaperDiffOrder(
      { itemKey: "newer", year: "2024" },
      { itemKey: "older", year: "2017" },
    );
    expect(ordered.base.itemKey).toBe("older");
    expect(ordered.target.itemKey).toBe("newer");
    expect(ordered.swappedByYear).toBe(true);

    const alreadyOrdered = resolvePaperDiffOrder(
      { itemKey: "older", year: "2019-05-01" },
      { itemKey: "newer", year: "2023" },
    );
    expect(alreadyOrdered.base.itemKey).toBe("older");
    expect(alreadyOrdered.target.itemKey).toBe("newer");
    expect(alreadyOrdered.swappedByYear).toBe(false);

    const tied = resolvePaperDiffOrder(
      { itemKey: "first", year: "2024" },
      { itemKey: "second", year: "2024" },
    );
    expect(tied.base.itemKey).toBe("first");
    expect(tied.target.itemKey).toBe("second");
    expect(tied.swappedByYear).toBe(false);

    const missingYear = resolvePaperDiffOrder(
      { itemKey: "first" },
      { itemKey: "second", year: "2021" },
    );
    expect(missingYear.base.itemKey).toBe("first");
    expect(missingYear.swappedByYear).toBe(false);
  });

  it("builds compact budgeted PDF contexts and structured LlmChatMessage prompts", () => {
    const ctx = buildCompactPaperDiffContext(BASE_PAPER, 4000);
    expect(ctx).toContain("FedAvg");
    expect(ctx).toContain("[p. 3]");
    expect(ctx).toContain("weighted averaging");

    const messages = buildPaperDiffMessages({
      basePaper: BASE_PAPER,
      targetPaper: TARGET_PAPER,
      focusHint: "Focus on aggregation rules and compute overhead",
      responseLanguageInstruction: "Respond in Simplified Chinese.",
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[1]?.role).toBe("user");
    const sysText = messages[0]?.parts[0]?.type === "text" ? messages[0].parts[0].text : "";
    const userText = messages[1]?.parts[0]?.type === "text" ? messages[1].parts[0].text : "";
    expect(sysText).toContain("JSON SCHEMA");
    expect(sysText).toContain("Chinese");
    expect(userText).toContain("BASE PAPER (A)");
    expect(userText).toContain("TARGET PAPER (B)");
    expect(userText).toContain("Focus on aggregation rules");
  });

  it("parses JSON resiliently from fenced markdown and surrounding prose", () => {
    const fenced = 'Here is the diff:\n```json\n{"coreDelta": "Swaps averaging for dilation.", "relationship": "outperforms"}\n```';
    const parsed = parseResilientPaperDiffJson(fenced);
    expect(parsed?.coreDelta).toBe("Swaps averaging for dilation.");
    expect(parsed?.relationship).toBe("outperforms");

    expect(parseResilientPaperDiffJson("not valid json at all")).toBeNull();
  });

  it("grounds anchors independently across BOTH PDFs and corrects misstated page numbers", () => {
    const rawLlmOutput = JSON.stringify({
      coreDelta:
        "Replaces homogeneous full-model averaging with learnable convolutional compression and transposed dilation for heterogeneous edge clients.",
      unchangedFoundation:
        "Iterative decentralized client SGD with periodic server-side global model aggregation.",
      relationship: "extends",
      methodChanges: [
        {
          aspect: "Model Heterogeneity Handling",
          kind: "replaced",
          baseApproach: "Broadcasts the identical full global model to every client.",
          targetApproach:
            "Compresses server weights via learnable 2D convolutional kernels into client-sized sub-models.",
          whyItMatters: "Avoids pruning loss while supporting low-memory edge devices.",
          // Deliberately claim wrong page 1 for Base A -> should auto-correct to page 3!
          basePage: 1,
          baseQuote: "all clients receive the identical full global model",
          // Deliberately claim wrong page 2 for Target B -> should auto-correct to page 4!
          targetPage: 2,
          targetQuote: "Compresses server weights W using learnable 2D kernels",
        },
      ],
      equationDeltas: [
        {
          label: "Server Aggregation Objective",
          baseLatex: "w_{t+1} = \\sum_k \\frac{n_k}{n} w_{t+1}^k",
          targetLatex: "W_{t+1} = \\sum_k \\alpha_k D_k(W_k)",
          changedPart: "Adds transposed convolutional dilation operator D_k before weighted fusion",
          explanation: "Aligns heterogeneous sub-model tensor shapes before averaging.",
          basePage: 3,
          baseQuote: "weighted averaging w_{t+1}",
          targetPage: 6,
          targetQuote: "transposed convolutional dilation reconstructs full-size models",
        },
      ],
      experimentOverlap: {
        sharedDatasets: ["CIFAR-10"],
        newDatasetsInTarget: ["HAR"],
        droppedDatasetsFromBase: ["MNIST"],
        metricChanges: ["Evaluates non-IID heterogeneous client memory budgets instead of IID only."],
        fairRerunVerdict: "partial_rerun",
        fairRerunDetail: "Re-runs FedAvg on CIFAR-10 under heterogeneous splits, but drops MNIST.",
        basePage: 5,
        baseQuote: "Experiments on CIFAR-10 and MNIST report 78.4%",
        targetPage: 8,
        targetQuote: "On CIFAR-10 and HAR under non-IID heterogeneity",
      },
      quantitativeDeltas: [
        {
          metric: "Test Accuracy",
          benchmark: "CIFAR-10",
          baseValue: "78.4%",
          targetValue: "86.2%",
          deltaText: "+7.8%",
          direction: "improved",
          tradeoffOrCaveat: "Requires server-side proxy dataset for convolutional pre-training.",
          basePage: 5,
          baseQuote: "report 78.4% test accuracy",
          targetPage: 8,
          targetQuote: "FedConv achieves 86.2% accuracy",
        },
      ],
      caveats: [
        {
          kind: "data",
          summary: "Requires server-side proxy dataset",
          detail: "Server needs auxiliary public data to pre-train compression kernels.",
          // Unverifiable quote should be kept as unverified (verified: false)
          targetPage: 8,
          targetQuote: "completely hallucinated sentence not found anywhere in pdf",
        },
      ],
    });

    const { payload, citations } = parseAndGroundPaperDiffResponse({
      id: "diff-test-1",
      rawText: rawLlmOutput,
      basePaper: BASE_PAPER,
      targetPaper: TARGET_PAPER,
      model: "gpt-5.2",
      now: 1700000000000,
    });

    expect(payload.id).toBe("diff-test-1");
    expect(payload.relationship).toBe("extends");
    expect(payload.methodChanges).toHaveLength(1);
    // Page auto-correction on BOTH Paper A and Paper B!
    expect(payload.methodChanges[0]?.baseAnchor?.pageNumber).toBe(3);
    expect(payload.methodChanges[0]?.baseAnchor?.verified).toBe(true);
    expect(payload.methodChanges[0]?.baseAnchor?.itemKey).toBe("ITEM_BASE_A");
    expect(payload.methodChanges[0]?.targetAnchor?.pageNumber).toBe(4);
    expect(payload.methodChanges[0]?.targetAnchor?.verified).toBe(true);
    expect(payload.methodChanges[0]?.targetAnchor?.itemKey).toBe("ITEM_TARGET_B");

    // Hallucinated caveat quote flagged as unverified
    expect(payload.caveats[0]?.targetAnchor?.verified).toBe(false);
    expect(payload.totalAnchorCount).toBe(9);
    expect(payload.verifiedAnchorCount).toBe(8);

    // CitationAnchors populated for BOTH papers with 0-based pageIndex
    expect(citations.some((c) => c.itemKey === "ITEM_BASE_A" && c.pageIndex === 2)).toBe(true);
    expect(citations.some((c) => c.itemKey === "ITEM_TARGET_B" && c.pageIndex === 3)).toBe(true);
    expect(citations.every((c) => c.quoteSnippet.length > 0 && c.pageIndex === c.pageNumber - 1)).toBe(
      true,
    );
  });

  it("exports clean Markdown, LaTeX, and Research Canvas delta seed payloads", () => {
    const { payload } = parseAndGroundPaperDiffResponse({
      id: "diff-export-1",
      rawText: JSON.stringify({
        coreDelta: "Introduces convolutional compression for heterogeneous FL.",
        relationship: "outperforms",
        methodChanges: [
          {
            aspect: "Compression",
            kind: "added",
            baseApproach: "None",
            targetApproach: "Learnable 2D convolutions",
            whyItMatters: "Matches heterogeneous budgets",
            basePage: 3,
            baseQuote: "all clients receive the identical full global model",
            targetPage: 4,
            targetQuote: "Convolutional Compression compresses server weights",
          },
        ],
        equationDeltas: [
          {
            label: "Aggregation",
            baseLatex: "w_{t+1} = \\sum_k p_k w_k",
            targetLatex: "W_{t+1} = \\sum_k \\alpha_k D_k(W_k)",
            changedPart: "Adds D_k",
            explanation: "Restores tensor dimensions",
          },
        ],
        experimentOverlap: {
          sharedDatasets: ["CIFAR-10"],
          newDatasetsInTarget: ["HAR"],
          droppedDatasetsFromBase: ["MNIST"],
          metricChanges: [],
          fairRerunVerdict: "identical_rerun",
          fairRerunDetail: "Same random seeds and client count.",
        },
        quantitativeDeltas: [
          {
            metric: "Accuracy",
            benchmark: "CIFAR-10",
            baseValue: "78.4%",
            targetValue: "86.2%",
            deltaText: "+7.8%",
            direction: "improved",
          },
        ],
        caveats: [],
      }),
      basePaper: BASE_PAPER,
      targetPaper: TARGET_PAPER,
    });

    const md = exportPaperDiffToMarkdown(payload);
    expect(md).toContain("## Paper Diff:");
    expect(md).toContain("[A · p. 3]");
    expect(md).toContain("[B · p. 4]");
    expect(md).toContain("CIFAR-10");
    expect(md).toContain("+7.8%");

    const tex = exportPaperDiffToLatex(payload);
    expect(tex).toContain("\\subsection*{Technical Delta:");
    expect(tex).toContain("\\begin{equation*}");
    expect(tex).toContain("\\begin{tabular}");
    expect(tex).toContain("CIFAR-10");
    expect(tex).toContain("86.2\\%");

    expect(mapDiffRelationshipToCanvasEdge("outperforms")).toBe("outperforms");
    expect(mapDiffRelationshipToCanvasEdge("refutes")).toBe("refutes");
    expect(mapDiffRelationshipToCanvasEdge("replaces")).toBe("extends");
    expect(mapDiffRelationshipToCanvasEdge("complements")).toBe("inspired_by");

    const seed = buildPaperDiffCanvasSeed(payload);
    expect(seed.source).toBe("paper_diff");
    expect(seed.itemKeys).toEqual(["ITEM_BASE_A", "ITEM_TARGET_B"]);
    expect(seed.graphEdges).toHaveLength(1);
    expect(seed.graphEdges?.[0]?.fromItemKey).toBe("ITEM_TARGET_B");
    expect(seed.graphEdges?.[0]?.toItemKey).toBe("ITEM_BASE_A");
    expect(seed.graphEdges?.[0]?.relation).toBe("outperforms");
    expect(seed.paperDiffNote?.markdown).toContain("**Core Delta:**");
    expect(seed.paperDiffNote?.markdown).toContain("+7.8%");
  });

  it("sanitizes payloads and round-trips paper_diff_card through PaperChatStore & exports", () => {
    expect(sanitizePaperDiffPayload(null)).toBeNull();
    expect(sanitizePaperDiffPayload({ id: "x" })).toBeNull();

    const validPayload: PaperDiffPayload = {
      id: "diff-store-1",
      basePaper: BASE_PAPER.ref,
      targetPaper: TARGET_PAPER.ref,
      coreDelta: "Adds learned convolutional compression for heterogeneous clients.",
      relationship: "extends",
      methodChanges: [],
      equationDeltas: [],
      experimentOverlap: {
        sharedDatasets: ["CIFAR-10"],
        newDatasetsInTarget: ["HAR"],
        droppedDatasetsFromBase: [],
        metricChanges: [],
        fairRerunVerdict: "identical_rerun",
        fairRerunDetail: "Re-ran under identical hardware and dataset splits.",
      },
      quantitativeDeltas: [],
      caveats: [],
      verifiedAnchorCount: 0,
      totalAnchorCount: 0,
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };

    const store = createEmptyStore("__workspace__", "library", 1700000000000);
    const sess0 = createEmptySession("library", "Paper Diff Session", 1700000000000);
    const { session: sess1, node: userNode } = appendNode(sess0, {
      parentId: null,
      role: "user",
      parts: [{ type: "markdown", text: "/diff compare FedAvg and FedConv" }],
      now: 1700000000001,
    });
    const { session: sess2, node: asstNode } = appendNode(sess1, {
      parentId: userNode.id,
      role: "assistant",
      parts: [{ type: "paper_diff_card", payload: validPayload }],
      now: 1700000000002,
    });
    store.sessions[sess2.id] = sess2;
    store.activeSessionId = sess2.id;

    // Persistence round-trip
    const sanitized = sanitizeStoreForPersistence(store);
    const parsed = parsePaperChatStore(JSON.parse(JSON.stringify(sanitized)), "__workspace__");
    expect(parsed).not.toBeNull();
    const restoredNode = parsed?.sessions[sess2.id]?.nodes[asstNode.id];
    expect(restoredNode?.parts[0]?.type).toBe("paper_diff_card");
    if (restoredNode?.parts[0]?.type === "paper_diff_card") {
      expect(restoredNode.parts[0].payload.coreDelta).toBe(validPayload.coreDelta);
    }

    // Sync merge preserves paper_diff_card even when a remote peer only carries markdown
    const remoteStore = createEmptyStore("__workspace__", "library", 1700000000010);
    remoteStore.sessions[sess2.id] = {
      ...sess2,
      updatedAt: 1700000000010,
      nodes: {
        ...sess2.nodes,
        [asstNode.id]: {
          ...asstNode,
          parts: [{ type: "markdown", text: "Updated note" }],
          updatedAt: 1700000000010,
        },
      },
    };
    remoteStore.activeSessionId = sess2.id;
    const mergedStore = mergePaperChatStores(store, remoteStore);
    const mergedAsst = mergedStore.sessions[sess2.id]?.nodes[asstNode.id];
    expect(mergedAsst?.parts.some((p) => p.type === "paper_diff_card")).toBe(true);

    // LLM history serializes paper_diff_card as readable diff summary for follow-ups
    const history = buildLlmHistoryFromPath([userNode, asstNode]);
    const asstHistText =
      history[1]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") ?? "";
    expect(asstHistText).toContain("Adds learned convolutional compression");

    // Outline summary & session Markdown export include diff summary
    const outline = extractChatOutlineItems([userNode, { ...asstNode, pinned: true }]);
    expect(outline.some((o) => o.snippet.includes("Diff: McMahan et al."))).toBe(true);
    const exportedMd = exportSessionToMarkdown(sess2, { exportScope: "active-branch" });
    expect(exportedMd).toContain("## Paper Diff:");
  });
});
