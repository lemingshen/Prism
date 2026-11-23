import { describe, expect, it } from "vitest";
import {
  buildTier1DocumentText,
  chunkPdfPagesForTier2,
  cosineSimilarity,
  createEmptySemanticIndex,
  filterAndRankStructuredItems,
  hashTextContent,
  normalizeVector,
  parseLocalSemanticIndex,
  reciprocalRankFusion,
  searchSemanticIndex,
  type StructuredItemRecord,
} from "../../src/core/semanticIndex";

describe("Semantic vector primitives & change hashing (FR-6.2 & FR-6.3)", () => {
  it("produces deterministic content hashes that detect edits cleanly", () => {
    const a = hashTextContent("Attention Is All You Need");
    const b = hashTextContent("Attention Is All You Need");
    const c = hashTextContent("Attention Is All You Need!");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(16);
  });

  it("L2-normalizes vectors and computes accurate cosine similarity with mismatch safety", () => {
    const u = normalizeVector([3, 4, 0]);
    expect(u[0]).toBeCloseTo(0.6, 4);
    expect(u[1]).toBeCloseTo(0.8, 4);
    expect(cosineSimilarity(u, u)).toBeCloseTo(1, 4);
    expect(cosineSimilarity(u, normalizeVector([-4, 3, 0]))).toBeCloseTo(0, 4);
    expect(cosineSimilarity(u, [1, 0])).toBe(0);
    expect(cosineSimilarity([], [])).toBe(0);
  });

  it("builds rich Tier 1 documents combining metadata, abstract, notes, and annotations", () => {
    const doc = buildTier1DocumentText({
      title: "FlashAttention: Fast and Memory-Efficient Exact Attention",
      authorsSummary: "Tri Dao, Daniel Fu",
      year: "2022",
      venue: "NeurIPS",
      tags: ["gpu", "attention"],
      abstractText: "IO-aware exact attention algorithm using tiling in SRAM.",
      notes: ["Reduces HBM accesses quadratically."],
      annotations: [{ pageNumber: 4, text: "Tiling avoids materializing N x N matrix.", comment: "Key trick" }],
    });

    expect(doc).toContain("Title: FlashAttention");
    expect(doc).toContain("Authors: Tri Dao, Daniel Fu | Year: 2022 | Venue: NeurIPS");
    expect(doc).toContain("Tags: gpu, attention");
    expect(doc).toContain("Notes: Reduces HBM accesses quadratically.");
    expect(doc).toContain("[p.4] Tiling avoids materializing N x N matrix. — Key trick");
  });

  it("chunks multi-page PDF text into overlapping Tier 2 chunks preserving page numbers", () => {
    const longPage =
      "Sentence one explains the encoder stack in detail. ".repeat(35) +
      "\n\n" +
      "Sentence two describes the decoder cross-attention layer. ".repeat(35);

    const chunks = chunkPdfPagesForTier2(
      [
        { pageNumber: 1, text: "Short abstract on page one with enough length to be indexed cleanly." },
        { pageNumber: 2, text: longPage },
      ],
      { targetChunkChars: 600, overlapChars: 120 },
    );

    expect(chunks.length).toBeGreaterThanOrEqual(4);
    expect(chunks[0]!.pageNumber).toBe(1);
    expect(chunks[0]!.chunkIndex).toBe(0);
    const p2Chunks = chunks.filter((c) => c.pageNumber === 2);
    expect(p2Chunks.length).toBeGreaterThanOrEqual(3);
    expect(p2Chunks[0]!.contentHash).not.toBe(p2Chunks[1]!.contentHash);
  });
});

describe("Hybrid vector + lexical RRF semantic search (FR-6.2 & FR-6.4)", () => {
  it("fuses vector and lexical rankings with Reciprocal Rank Fusion", () => {
    const fused = reciprocalRankFusion(["A", "B", "C"], ["B", "C", "A"], 40);
    // B is rank 2 + rank 1 => highest fused score
    expect(fused.get("B")!).toBeGreaterThan(fused.get("A")!);
    expect(fused.get("B")!).toBeGreaterThan(fused.get("C")!);
  });

  it("retrieves and filters Tier 1 & Tier 2 chunks by vector similarity, collection, tag, and year", () => {
    const index = createEmptySemanticIndex("embed-1", "nomic-embed-text", 3);
    index.chunks["P1:t1"] = {
      id: "P1:t1",
      itemKey: "P1",
      attachmentKey: "ATT1",
      tier: "tier1",
      paperTitle: "FlashAttention",
      authorsSummary: "Tri Dao",
      year: "2022",
      venue: "NeurIPS",
      tags: ["hardware", "attention"],
      collectionKeys: ["COL_SYS"],
      text: "IO-aware exact attention tiling in fast GPU SRAM memory.",
      contentHash: "h1",
      vector: normalizeVector([0.95, 0.25, 0.05]),
      updatedAt: 1000,
    };
    index.chunks["P1:p4:c0"] = {
      id: "P1:p4:c0",
      itemKey: "P1",
      attachmentKey: "ATT1",
      tier: "tier2",
      pageNumber: 4,
      paperTitle: "FlashAttention",
      authorsSummary: "Tri Dao",
      year: "2022",
      venue: "NeurIPS",
      tags: ["hardware", "attention"],
      collectionKeys: ["COL_SYS"],
      text: "Algorithm 1 loads blocks Q, K, V from HBM into on-chip SRAM.",
      contentHash: "h2",
      vector: normalizeVector([0.98, 0.18, 0.02]),
      updatedAt: 1000,
    };
    index.chunks["P2:t1"] = {
      id: "P2:t1",
      itemKey: "P2",
      attachmentKey: "ATT2",
      tier: "tier1",
      paperTitle: "CRISPR Base Editing Review",
      authorsSummary: "David Liu",
      year: "2020",
      venue: "Nature",
      tags: ["biology"],
      collectionKeys: ["COL_BIO"],
      text: "Programmable single-base genome editing without double-strand breaks.",
      contentHash: "h3",
      vector: normalizeVector([0.05, 0.1, 0.99]),
      updatedAt: 1000,
    };

    const hits = searchSemanticIndex(index, "GPU SRAM tiling attention", [1, 0.2, 0], {
      limit: 5,
    });
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0]!.itemKey).toBe("P1");
    expect(hits[0]!.vectorScore).toBeGreaterThan(0.95);

    const tier2Only = searchSemanticIndex(index, "HBM blocks", [1, 0.2, 0], {
      tier: "tier2",
    });
    expect(tier2Only.map((h) => h.chunkId)).toEqual(["P1:p4:c0"]);
    expect(tier2Only[0]!.pageNumber).toBe(4);

    const bioCol = searchSemanticIndex(index, "genome editing", null, {
      collectionKey: "COL_BIO",
      yearFrom: 2019,
      yearTo: 2021,
    });
    expect(bioCol.map((h) => h.itemKey)).toEqual(["P2"]);
  });

  it("defensively parses persisted local semantic index JSON", () => {
    expect(parseLocalSemanticIndex(null).chunks).toEqual({});
    expect(parseLocalSemanticIndex({ schemaVersion: 99 }).chunks).toEqual({});

    const index = createEmptySemanticIndex("prof-1", "bge-m3", 2);
    index.chunks["X:p2:c0"] = {
      id: "X:p2:c0",
      itemKey: "X",
      tier: "tier2",
      pageNumber: 2,
      paperTitle: "Sample",
      authorsSummary: "Alice",
      tags: ["ml"],
      collectionKeys: ["C1"],
      text: "Sample body chunk",
      contentHash: "abc",
      vector: [0.6, 0.8],
      updatedAt: 42,
    };
    const reparsed = parseLocalSemanticIndex(JSON.parse(JSON.stringify(index)));
    expect(reparsed.embeddingModel).toBe("bge-m3");
    expect(reparsed.tier2IndexedItemKeys).toEqual(["X"]);
    expect(reparsed.chunks["X:p2:c0"]!.pageNumber).toBe(2);
  });
});

describe("Structured metadata & full-text search ranking (FR-6.1)", () => {
  const library: StructuredItemRecord[] = [
    {
      itemKey: "K1",
      attachmentKey: "A1",
      title: "LoRA: Low-Rank Adaptation of Large Language Models",
      authorsSummary: "Edward Hu, Yelong Shen",
      authorYear: "Hu 2021",
      year: "2021",
      venue: "ICLR",
      doi: "10.48550/arXiv.2106.09685",
      tags: ["peft", "llm"],
      collectionKeys: ["COL_LLM"],
      abstractText: "Injects trainable rank decomposition matrices into Transformer layers.",
      fulltextSnippets: [{ pageNumber: 3, snippet: "We use rank r = 4 and alpha = 16." }],
    },
    {
      itemKey: "K2",
      attachmentKey: "A2",
      title: "QLoRA: Efficient Finetuning of Quantized LLMs",
      authorsSummary: "Tim Dettmers, Artidoro Pagnoni",
      authorYear: "Dettmers 2023",
      year: "2023",
      venue: "NeurIPS",
      doi: "10.48550/arXiv.2305.14314",
      tags: ["quantization", "peft"],
      collectionKeys: ["COL_LLM"],
      abstractText: "Backpropagates gradients through a frozen 4-bit NormalFloat quantized model.",
      fulltextSnippets: [{ pageNumber: 5, snippet: "NF4 is information-theoretically optimal." }],
    },
  ];

  it("filters accurately by DOI, creator, venue, year range, tag, collection, and fulltextQuery", () => {
    expect(
      filterAndRankStructuredItems(library, { doi: "https://doi.org/10.48550/arXiv.2305.14314" }).map(
        (h) => h.itemKey,
      ),
    ).toEqual(["K2"]);

    expect(
      filterAndRankStructuredItems(library, { creator: "dettmers", venue: "neurips" }).map(
        (h) => h.itemKey,
      ),
    ).toEqual(["K2"]);

    expect(
      filterAndRankStructuredItems(library, { yearFrom: 2020, yearTo: 2022, tag: "#peft" }).map(
        (h) => h.itemKey,
      ),
    ).toEqual(["K1"]);

    const ftHits = filterAndRankStructuredItems(library, {
      fulltextQuery: "NormalFloat NF4",
      collectionKey: "COL_LLM",
    });
    expect(ftHits.map((h) => h.itemKey)).toEqual(["K2"]);
    expect(ftHits[0]!.matchReasons).toContain("PDF full-text match");
  });
});
