import { describe, expect, it } from "vitest";
import {
  applyClustersToBoard,
  buildCanvasClusterLlmPrompt,
  buildCanvasSynthesisPrompt,
  buildContradictionRadarCanvasSeed,
  clusterCanvasPapersLocal,
  computeEdgeGeometry,
  computeFitViewport,
  computeFrameBoundsForNodes,
  computeLiveConnectCurvePath,
  computeNodeSnap,
  createCanvasEdge,
  createCanvasHistory,
  createEmptyCanvasBoard,
  createEmptyCanvasStore,
  createFigureNode,
  createFrameNode,
  createNoteNode,
  createPaperNode,
  createQuoteNode,
  exportCanvasToJsonCanvas1,
  exportCanvasToMarkdownOutline,
  exportCanvasToSvg,
  findNodesInsideFrame,
  getActiveCanvasEdges,
  getActiveCanvasNodes,
  getNodesInMarquee,
  getVisibleCanvasEdges,
  getVisibleCanvasNodes,
  importCanvasFromJsonCanvas1,
  layoutNodesGrid,
  layoutNodesTimeline,
  mergeCanvasBoards,
  mergeCanvasStores,
  parseCanvasClusterLlmLabels,
  pushCanvasHistory,
  redoCanvasHistory,
  sanitizeCanvasStore,
  searchCanvasNodes,
  undoCanvasHistory,
} from "../../src/core/researchCanvas";
import type { ContradictionRadarReport, ResearchCanvasNode } from "../../src/core/types";

describe("Research Canvas pure-TS engine (Epic 31)", () => {
  it("creates all 5 node types, directional edges, and filters tombstones cleanly", () => {
    const now = 1_700_000_000_000;
    const board = createEmptyCanvasBoard("FedML Synthesis", { now });
    const paper = createPaperNode({
      id: "p1",
      x: 100,
      y: 100,
      itemKey: "ITEM0001",
      attachmentKey: "ATT00001",
      title: "FedConv: Learning-on-Model Federated Learning",
      authors: ["Leming Shen", "Qiang Yang"],
      year: 2024,
      venue: "MobiSys",
      tags: ["Federated Learning", "Heterogeneity"],
      now,
    });
    const quote = createQuoteNode({
      id: "q1",
      x: 450,
      y: 120,
      quoteText: "Heterogeneous client architectures degrade standard FedAvg aggregation.",
      itemKey: "ITEM0001",
      attachmentKey: "ATT00001",
      pageNumber: 3,
      paperTitle: paper.title,
      authorYear: "Shen et al., 2024",
      now,
    });
    const fig = createFigureNode({
      id: "f1",
      x: 100,
      y: 360,
      caption: "Figure 2: Convolutional model dilation pipeline",
      itemKey: "ITEM0001",
      attachmentKey: "ATT00001",
      pageNumber: 5,
      now,
    });
    const note = createNoteNode({
      id: "n1",
      x: 450,
      y: 360,
      title: "Core Hypothesis",
      markdown: "Combine dilated weights via $\\mathcal{L}_{\\text{KD}}$.",
      now,
    });
    const frame = createFrameNode({
      id: "fr1",
      x: 60,
      y: 60,
      width: 760,
      height: 580,
      frameLabel: "Model Heterogeneity",
      frameKind: "group",
      now,
    });
    const edge = createCanvasEdge({
      id: "e1",
      fromNode: paper.id,
      toNode: quote.id,
      relation: "supports",
      now,
    });

    board.nodes = [frame, paper, quote, fig, note];
    board.edges = [edge];

    expect(getActiveCanvasNodes(board)).toHaveLength(5);
    expect(getActiveCanvasEdges(board)).toHaveLength(1);
    expect(findNodesInsideFrame(frame, board.nodes).map((n) => n.id)).toEqual([
      "p1",
      "q1",
      "f1",
      "n1",
    ]);

    // Soft-delete quote -> dangling edge is filtered automatically
    board.nodes = board.nodes.map((n) =>
      n.id === "q1" ? { ...n, deletedAt: now + 100, updatedAt: now + 100 } : n,
    );
    expect(getActiveCanvasNodes(board)).toHaveLength(4);
    expect(getActiveCanvasEdges(board)).toHaveLength(0);
  });

  it("supports bounded undo and redo snapshots without mutating viewport", () => {
    const board0 = createEmptyCanvasBoard("History Board", { now: 1000 });
    board0.viewport = { panX: 120, panY: 90, zoom: 1.25 };
    let history = createCanvasHistory(10);

    const n1 = createNoteNode({ id: "n1", x: 50, y: 50, markdown: "First", now: 1001 });
    history = pushCanvasHistory(history, board0);
    const board1 = { ...board0, nodes: [n1], updatedAt: 1001 };

    const n2 = createNoteNode({ id: "n2", x: 350, y: 50, markdown: "Second", now: 1002 });
    history = pushCanvasHistory(history, board1);
    const board2 = { ...board1, nodes: [n1, n2], updatedAt: 1002 };

    const u1 = undoCanvasHistory(history, board2, 1003);
    expect(u1).not.toBeNull();
    expect(u1!.board.nodes).toHaveLength(1);
    expect(u1!.board.viewport).toEqual({ panX: 120, panY: 90, zoom: 1.25 });

    const r1 = redoCanvasHistory(u1!.history, u1!.board, 1004);
    expect(r1).not.toBeNull();
    expect(r1!.board.nodes).toHaveLength(2);
  });

  it("culls 140 cards and 260 edges to only viewport-visible items (FR-31.2 performance)", () => {
    const nodes: ResearchCanvasNode[] = [];
    for (let i = 0; i < 140; i++) {
      const col = i % 14;
      const row = Math.floor(i / 14);
      nodes.push(
        createPaperNode({
          id: `node-${i}`,
          x: col * 360,
          y: row * 250,
          itemKey: `KEY${i}`,
          title: `Paper #${i}`,
          year: 2018 + (i % 8),
        }),
      );
    }
    const edges = [];
    for (let i = 0; i < 260; i++) {
      const from = nodes[i % 139]!;
      const to = nodes[(i + 1) % 140]!;
      if (from.id !== to.id) {
        edges.push(createCanvasEdge({ id: `edge-${i}`, fromNode: from.id, toNode: to.id }));
      }
    }

    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const viewport = { panX: 0, panY: 0, zoom: 1 };
    const container = { width: 1000, height: 700 };

    const visNodes = getVisibleCanvasNodes(nodes, viewport, container, 160);
    const visEdges = getVisibleCanvasEdges(edges, nodeMap, viewport, container, 160);

    expect(visNodes.length).toBeGreaterThan(0);
    expect(visNodes.length).toBeLessThan(30);
    expect(visEdges.length).toBeLessThan(visNodes.length * 4);
  });

  it("computes alignment snap guides, marquee selection, edge curves, and fit viewport", () => {
    const a = createNoteNode({ id: "a", x: 100, y: 100, width: 260, height: 160, markdown: "A" });
    const b = createNoteNode({ id: "b", x: 520, y: 120, width: 260, height: 160, markdown: "B" });

    // Moving near `a.x = 100` within 7px snaps left edge cleanly
    const snap = computeNodeSnap({ x: 105, y: 340, width: 260, height: 160 }, [a, b], 7);
    expect(snap.x).toBe(100);
    expect(snap.guides.some((g) => g.orientation === "vertical" && g.position === 100)).toBe(true);

    // Marquee covering only `a`
    expect(getNodesInMarquee([a, b], { x: 80, y: 80, width: 300, height: 220 })).toEqual(["a"]);

    // Auto edge geometry routes from right of `a` to left of `b`
    const edge = createCanvasEdge({ fromNode: "a", toNode: "b", relation: "extends" });
    const geom = computeEdgeGeometry(a, b, edge);
    expect(geom.resolvedFromSide).toBe("right");
    expect(geom.resolvedToSide).toBe("left");
    expect(geom.pathD.startsWith("M ")).toBe(true);

    const frameBounds = computeFrameBoundsForNodes([a, b]);
    expect(frameBounds.x).toBeLessThan(a.x);
    expect(frameBounds.width).toBeGreaterThan(b.x + b.width - a.x);

    const fit = computeFitViewport([a, b], 1200, 800);
    expect(fit.zoom).toBeGreaterThan(0.2);
    expect(fit.zoom).toBeLessThanOrEqual(1.15);
  });

  it("auto-layouts grid/timeline and clusters papers via semantic vectors or offline TF-IDF", () => {
    const p1 = createPaperNode({
      id: "p1",
      x: 0,
      y: 0,
      itemKey: "K1",
      title: "Federated Learning with Heterogeneous Vision Models",
      tags: ["Federated Learning"],
      year: 2022,
    });
    const p2 = createPaperNode({
      id: "p2",
      x: 0,
      y: 0,
      itemKey: "K2",
      title: "Communication-Efficient Federated Optimization",
      tags: ["Federated Learning"],
      year: 2024,
    });
    const p3 = createPaperNode({
      id: "p3",
      x: 0,
      y: 0,
      itemKey: "K3",
      title: "Diffusion Transformers for Protein Structure Design",
      tags: ["Diffusion", "Biology"],
      year: 2023,
    });
    const p4 = createPaperNode({
      id: "p4",
      x: 0,
      y: 0,
      itemKey: "K4",
      title: "Denoising Diffusion Models in Structural Biology",
      tags: ["Diffusion", "Biology"],
      year: 2025,
    });

    const timeline = layoutNodesTimeline([p4, p1, p3, p2]);
    const xById = new Map(timeline.map((n) => [n.id, n.x]));
    expect(xById.get("p1")!).toBeLessThan(xById.get("p3")!);
    expect(xById.get("p3")!).toBeLessThan(xById.get("p2")!);
    expect(xById.get("p2")!).toBeLessThan(xById.get("p4")!);

    const grid = layoutNodesGrid([p1, p2, p3, p4], { columns: 2 });
    expect(grid[0]!.x).toBe(grid[2]!.x);
    expect(grid[1]!.y).toBe(grid[0]!.y);

    // Tier 1 semantic vector clustering
    const vecs = new Map<string, number[]>([
      ["K1", [1, 0, 0]],
      ["K2", [0.98, 0.05, 0]],
      ["K3", [0, 1, 0]],
      ["K4", [0.02, 0.99, 0]],
    ]);
    const semResult = clusterCanvasPapersLocal([p1, p2, p3, p4], vecs, 2);
    expect(semResult.usedSemanticVectors).toBe(true);
    expect(semResult.clusters).toHaveLength(2);
    const sets = semResult.clusters.map((c) => c.nodeIds.slice().sort().join(",")).sort();
    expect(sets).toEqual(["p1,p2", "p3,p4"]);

    // Offline TF-IDF fallback + LLM label parser + applyClustersToBoard
    const tfidfResult = clusterCanvasPapersLocal([p1, p2, p3, p4], undefined, 2);
    expect(tfidfResult.usedSemanticVectors).toBe(false);
    expect(tfidfResult.clusters.length).toBe(2);

    const prompt = buildCanvasClusterLlmPrompt(tfidfResult.clusters, [p1, p2, p3, p4], "English");
    expect(prompt.user).toContain("cluster-1");
    const relabeled = parseCanvasClusterLlmLabels(
      '```json\n{"clusters":[{"id":"cluster-1","label":"Federated Optimization","subtitle":"Heterogeneous & efficient FL"}]}\n```',
      tfidfResult.clusters,
    );
    expect(relabeled.find((c) => c.id === "cluster-1")?.label).toBe("Federated Optimization");

    const board = createEmptyCanvasBoard("Cluster Test");
    board.nodes = [p1, p2, p3, p4];
    const applied = applyClustersToBoard(board, relabeled);
    expect(applied.nodes.filter((n) => n.kind === "frame" && !n.deletedAt)).toHaveLength(2);
  });

  it("merges concurrent multi-device board edits deterministically with tombstones (FR-31.1)", () => {
    const baseStore = createEmptyCanvasStore("Shared Board", 1000);
    const boardId = baseStore.activeBoardId;
    const sharedNode = createNoteNode({
      id: "node-shared",
      x: 100,
      y: 100,
      markdown: "Initial",
      now: 1000,
    });
    const toDeleteNode = createNoteNode({
      id: "node-delete",
      x: 200,
      y: 200,
      markdown: "Obsolete",
      now: 1000,
    });
    baseStore.boards[0]!.nodes = [sharedNode, toDeleteNode];

    // Device A moves sharedNode at t=2000 and adds node-a
    const storeA = sanitizeCanvasStore(JSON.parse(JSON.stringify(baseStore)));
    storeA.boards[0]!.nodes = [
      { ...sharedNode, x: 320, markdown: "Edited on Laptop", updatedAt: 2000 },
      toDeleteNode,
      createNoteNode({ id: "node-a", x: 500, y: 100, markdown: "Laptop Only", now: 2100 }),
    ];
    storeA.boards[0]!.updatedAt = 2100;

    // Device B soft-deletes toDeleteNode at t=2500 and adds node-b
    const storeB = sanitizeCanvasStore(JSON.parse(JSON.stringify(baseStore)));
    storeB.boards[0]!.nodes = [
      { ...sharedNode, x: 180, markdown: "Older Desktop Edit", updatedAt: 1500 },
      { ...toDeleteNode, deletedAt: 2500, updatedAt: 2500 },
      createNoteNode({ id: "node-b", x: 600, y: 300, markdown: "Desktop Only", now: 2200 }),
    ];
    storeB.boards[0]!.updatedAt = 2500;

    const ab = mergeCanvasStores(storeA, storeB);
    const ba = mergeCanvasStores(storeB, storeA);

    const boardAB = ab.store.boards.find((b) => b.id === boardId)!;
    const boardBA = ba.store.boards.find((b) => b.id === boardId)!;

    // Identical node state regardless of merge direction
    expect(boardAB.nodes).toEqual(boardBA.nodes);
    const active = getActiveCanvasNodes(boardAB);
    expect(active.map((n) => n.id).sort()).toEqual(["node-a", "node-b", "node-shared"]);
    expect(active.find((n) => n.id === "node-shared")?.markdown).toBe("Edited on Laptop");

    // Verify conflict counting on board merge
    const boardMerge = mergeCanvasBoards(storeA.boards[0]!, storeB.boards[0]!);
    expect(boardMerge.conflictCount).toBeGreaterThanOrEqual(2);
  });

  it("exports and imports Obsidian JSON Canvas 1.0 (.canvas) losslessly, plus SVG & Markdown", () => {
    const board = createEmptyCanvasBoard("Vision Transformers Map");
    const paper = createPaperNode({
      id: "p-vit",
      x: 100,
      y: 120,
      itemKey: "VIT12345",
      attachmentKey: "PDF12345",
      title: "An Image is Worth 16x16 Words",
      authors: ["Alexey Dosovitskiy"],
      year: 2021,
      venue: "ICLR",
      tags: ["ViT", "Vision"],
      brief: {
        version: 1,
        itemKey: "VIT12345",
        problem: "Pure Transformers applied to image patches match CNNs at scale.",
        method: "Split image into 16x16 patches with linear embeddings.",
        keyResults: ["Outperforms ResNet when pre-trained on JFT-300M"],
        limitations: "Needs large pre-training datasets",
        model: "gpt-5-mini",
        sourceHash: "abc123",
        generatedAt: 1700000000000,
        language: "en",
      },
    });
    const quote = createQuoteNode({
      id: "q-vit",
      x: 480,
      y: 120,
      quoteText: "Transformers lack some of the inductive biases inherent to CNNs.",
      itemKey: "VIT12345",
      attachmentKey: "PDF12345",
      pageNumber: 2,
      authorYear: "Dosovitskiy et al., 2021",
    });
    const frame = createFrameNode({
      id: "fr-vit",
      x: 60,
      y: 60,
      width: 760,
      height: 300,
      frameLabel: "Foundational Backbones",
      frameKind: "cluster",
      color: "blue",
    });
    const edge = createCanvasEdge({
      id: "e-vit",
      fromNode: paper.id,
      toNode: quote.id,
      relation: "supports",
      label: "supports",
    });
    board.nodes = [frame, paper, quote];
    board.edges = [edge];

    // 1. JSON Canvas 1.0 export matches Obsidian spec + embeds live zotero:// URIs
    const exported = exportCanvasToJsonCanvas1(board);
    expect(exported.nodes).toHaveLength(3);
    expect(exported.edges).toHaveLength(1);
    const exportedGroup = exported.nodes.find((n) => n.id === "fr-vit")!;
    expect(exportedGroup.type).toBe("group");
    expect(exportedGroup.label).toBe("Foundational Backbones");
    const exportedQuote = exported.nodes.find((n) => n.id === "q-vit")!;
    expect(exportedQuote.type).toBe("text");
    expect(exportedQuote.text).toContain("zotero://open-pdf/library/items/PDF12345?page=2");

    // 2. Round-trip import restores full Prism metadata & brief losslessly
    const roundTripped = importCanvasFromJsonCanvas1(JSON.stringify(exported));
    expect(roundTripped.name).toBe("Vision Transformers Map");
    const restoredPaper = roundTripped.nodes.find((n) => n.id === "p-vit")!;
    expect(restoredPaper.kind).toBe("paper");
    expect(restoredPaper.itemKey).toBe("VIT12345");
    expect(restoredPaper.brief?.problem).toContain("Pure Transformers");
    expect(roundTripped.edges[0]?.relation).toBe("supports");

    // 3. Vanilla Obsidian .canvas without prismMeta imports cleanly with live Zotero link parsing
    const obsidianJson = JSON.stringify({
      nodes: [
        { id: "g1", type: "group", x: 0, y: 0, width: 500, height: 300, label: "Obsidian Group", color: "4" },
        {
          id: "t1",
          type: "text",
          x: 40,
          y: 60,
          width: 300,
          height: 160,
          text: "> Key empirical quote\n\n[Source](zotero://open-pdf/library/items/ATT99999?page=7)",
          color: "2",
        },
      ],
      edges: [],
    });
    const importedVanilla = importCanvasFromJsonCanvas1(obsidianJson, "From Obsidian");
    expect(importedVanilla.name).toBe("From Obsidian");
    expect(importedVanilla.nodes.find((n) => n.id === "g1")?.kind).toBe("frame");
    const importedQuote = importedVanilla.nodes.find((n) => n.id === "t1")!;
    expect(importedQuote.kind).toBe("quote");
    expect(importedQuote.attachmentKey).toBe("ATT99999");
    expect(importedQuote.pageNumber).toBe(7);

    // 4. SVG & Markdown Outline exports
    const svg = exportCanvasToSvg(board, { darkMode: true });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("Foundational Backbones");
    expect(svg).toContain("marker-end=");

    const md = exportCanvasToMarkdownOutline(board);
    expect(md).toContain("# Vision Transformers Map");
    expect(md).toContain("## Foundational Backbones");
    expect(md).toContain("## Semantic Connections");
    expect(md).toContain("zotero://open-pdf/library/items/PDF12345?page=2");

    // 5. Synthesis prompt builder
    const synth = buildCanvasSynthesisPrompt(board.nodes, board.edges, "related_work", "English");
    expect(synth.user).toContain("An Image is Worth 16x16 Words");
    expect(synth.user).toContain("[supports]");
  });

  it("seeds a structured Contradiction Canvas from a ContradictionRadarReport", () => {
    const report: ContradictionRadarReport = {
      id: "rep-1",
      title: "Batch Norm vs Layer Norm Tension",
      scopeLabel: "Norm Study",
      papers: [
        { itemKey: "P1", title: "Paper Alpha", authorsYear: "Alpha 2023", year: "2023", hasFullText: true },
        { itemKey: "P2", title: "Paper Beta", authorsYear: "Beta 2024", year: "2024", hasFullText: true },
      ],
      themes: [
        {
          id: "th-1",
          theme: "Small-batch stability",
          stance: "direct_contradiction",
          summary: "Conflicting findings on small batches.",
          rootCause: "Batch size regime differs",
          positions: [
            {
              id: "pos-1",
              paperItemKey: "P1",
              paperTitle: "Paper Alpha",
              authorsYear: "Alpha 2023",
              stanceLabel: "Favors BN",
              claim: "BN remains stable down to batch size 4.",
              citations: [
                {
                  id: "c1",
                  itemKey: "P1",
                  attachmentKey: "ATT1",
                  pageNumber: 6,
                  pageIndex: 5,
                  quoteSnippet: "BN converged reliably at batch size 4.",
                },
              ],
              groundingStatus: "verified",
            },
            {
              id: "pos-2",
              paperItemKey: "P2",
              paperTitle: "Paper Beta",
              authorsYear: "Beta 2024",
              stanceLabel: "Favors LN",
              claim: "BN collapses below batch size 8.",
              citations: [
                {
                  id: "c2",
                  itemKey: "P2",
                  attachmentKey: "ATT2",
                  pageNumber: 9,
                  pageIndex: 8,
                  quoteSnippet: "BatchNorm accuracy dropped by 14% below batch size 8.",
                },
              ],
              groundingStatus: "verified",
            },
          ],
          openQuestions: [],
        },
      ],
      droppedUngroundedCount: 0,
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };

    const seed = buildContradictionRadarCanvasSeed(report);
    expect(seed.nodes.filter((n) => n.kind === "paper")).toHaveLength(2);
    expect(seed.nodes.filter((n) => n.kind === "quote")).toHaveLength(2);
    expect(seed.nodes.filter((n) => n.kind === "frame" && n.frameKind === "contradiction")).toHaveLength(1);
    expect(seed.edges.some((e) => e.relation === "refutes")).toBe(true);
  });

  it("computes smooth live connect curves, quick-find matches, and preserves subset cluster origin", () => {
    const curve = computeLiveConnectCurvePath(200, 150, "right", 520, 310);
    expect(curve.startsWith("M 200 150 C ")).toBe(true);
    expect(curve.endsWith("520 310")).toBe(true);

    const pLeft = createPaperNode({
      id: "left-1",
      x: 80,
      y: 80,
      itemKey: "L1",
      title: "Unclustered Baseline Paper",
    });
    const pRightA = createPaperNode({
      id: "right-a",
      x: 1200,
      y: 600,
      itemKey: "R1",
      title: "Sparse Attention Kernel",
    });
    const pRightB = createPaperNode({
      id: "right-b",
      x: 1550,
      y: 600,
      itemKey: "R2",
      title: "Flash Attention CUDA",
    });
    const board = createEmptyCanvasBoard("Subset Cluster");
    board.nodes = [pLeft, pRightA, pRightB];

    // Quick-find searches titles/metadata cleanly
    expect(searchCanvasNodes(board.nodes, "attention").map((n) => n.id)).toEqual([
      "right-a",
      "right-b",
    ]);

    // Clustering only the right subset keeps frames near x=1200 instead of overlapping x=80
    const clustered = applyClustersToBoard(board, [
      { id: "c1", label: "Attention Kernels", color: "teal", nodeIds: ["right-a", "right-b"] },
    ]);
    const frame = clustered.nodes.find((n) => n.kind === "frame" && !n.deletedAt)!;
    expect(frame.x).toBeGreaterThanOrEqual(1100);
    expect(clustered.nodes.find((n) => n.id === "left-1")?.x).toBe(80);
  });
});
