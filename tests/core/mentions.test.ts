import { describe, expect, it } from "vitest";
import {
  extractAtMentionQuery,
  filterMentionCandidatesByTab,
  fuzzyScore,
  scoreAndFilterMentions,
  selectBalancedMentionCandidates,
} from "../../src/core/mentions";
import type { MentionCandidate } from "../../src/core/types";

describe("`@` mention query detection (FR-3.3)", () => {
  it("extracts `@query` at start of input or after whitespace", () => {
    expect(extractAtMentionQuery("@")).toEqual({ query: "", startOffset: 0, endOffset: 1 });
    expect(extractAtMentionQuery("@fed")).toEqual({ query: "fed", startOffset: 0, endOffset: 4 });
    expect(extractAtMentionQuery("Compare this with @HeteroFL")).toEqual({
      query: "HeteroFL",
      startOffset: 18,
      endOffset: 27,
    });
    expect(extractAtMentionQuery("See (@note1")).toEqual({
      query: "note1",
      startOffset: 5,
      endOffset: 11,
    });
  });

  it("ignores emails, newlines, and finished multi-space prose", () => {
    expect(extractAtMentionQuery("email user@example.com")).toBeNull();
    expect(extractAtMentionQuery("@fed\nnext line")).toBeNull();
    expect(extractAtMentionQuery("@fed  more text")).toBeNull();
  });
});

describe("`@` mention fuzzy ranking (FR-3.3)", () => {
  const candidates: MentionCandidate[] = [
    {
      id: "item:AAA",
      kind: "item",
      key: "AAA",
      label: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
      subtitle: "Shen et al. · 2024",
      estimatedTokens: 900,
    },
    {
      id: "pdf:BBB",
      kind: "pdf",
      key: "BBB",
      label: "HeteroFL_ICLR2021.pdf",
      subtitle: "HeteroFL: Computation and Communication Efficient Federated Learning",
      estimatedTokens: 1200,
    },
    {
      id: "note:CCC",
      kind: "note",
      key: "CCC",
      label: "Ablation study observations on FedConv",
      subtitle: "FedConv",
      estimatedTokens: 320,
    },
    {
      id: "collection:DDD",
      kind: "collection",
      key: "DDD",
      label: "Federated Learning",
      subtitle: "12 items",
      estimatedTokens: 260,
    },
    {
      id: "tag:EEE",
      kind: "tag",
      key: "federated",
      label: "#federated",
      subtitle: "Tag filter",
      estimatedTokens: 120,
    },
    {
      id: "snapshot:FFF",
      kind: "snapshot",
      key: "FFF",
      label: "PyTorch Distributed Docs",
      subtitle: "HTML web snapshot",
      estimatedTokens: 850,
    },
  ];

  it("ranks prefix and word-boundary matches above loose subsequences", () => {
    expect(fuzzyScore("FedConv", "fed")).toBeGreaterThan(fuzzyScore("Federated", "fedc"));
    const results = scoreAndFilterMentions(candidates, "fedconv");
    expect(results[0]?.id).toBe("item:AAA");
    expect(results.some((r) => r.id === "note:CCC")).toBe(true);
  });

  it("supports fuzzy subsequence queries and category filtering", () => {
    const sub = scoreAndFilterMentions(candidates, "htfl");
    expect(sub[0]?.id).toBe("pdf:BBB");

    const onlyNotes = scoreAndFilterMentions(candidates, "", { kindFilter: "note" });
    expect(onlyNotes).toHaveLength(1);
    expect(onlyNotes[0]?.id).toBe("note:CCC");

    const onlyTags = scoreAndFilterMentions(candidates, "fed", { kindFilter: "tag" });
    expect(onlyTags).toHaveLength(1);
    expect(onlyTags[0]?.key).toBe("federated");
  });

  it("keeps balanced per-category quotas so abundant papers never crowd out PDFs, notes, collections, or tags", () => {
    const manyPapers: MentionCandidate[] = Array.from({ length: 40 }, (_, i) => ({
      id: `item:P${i}`,
      kind: "item",
      key: `P${i}`,
      label: `Paper ${i}: Federated Learning`,
      subtitle: "Author et al. · 2025 · PDF",
      estimatedTokens: 650,
    }));
    const combined = [...manyPapers, ...candidates];

    const balancedEmpty = selectBalancedMentionCandidates(combined, "", {
      perKindLimit: 10,
      maxTotal: 60,
    });
    // Unified Papers tab includes regular items (10) + standalone PDFs (1) + file snapshots (1)
    expect(filterMentionCandidatesByTab(balancedEmpty, "item")).toHaveLength(12);
    expect(filterMentionCandidatesByTab(balancedEmpty, "note")).toHaveLength(1);
    expect(filterMentionCandidatesByTab(balancedEmpty, "collection")).toHaveLength(1);
    expect(filterMentionCandidatesByTab(balancedEmpty, "tag")).toHaveLength(1);

    const balancedQuery = selectBalancedMentionCandidates(combined, "federated", {
      perKindLimit: 5,
      maxTotal: 30,
    });
    // Unified Papers tab includes 5 matching papers + 1 matching PDF attachment
    expect(filterMentionCandidatesByTab(balancedQuery, "item")).toHaveLength(6);
    expect(filterMentionCandidatesByTab(balancedQuery, "collection")).toHaveLength(1);
    expect(filterMentionCandidatesByTab(balancedQuery, "tag")).toHaveLength(1);
  });
});
