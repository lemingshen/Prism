import { describe, expect, it } from "vitest";
import {
  buildGroupedChatHistory,
  createEmptyChatSearchIndex,
  getChatHistoryOverviewStats,
  getChatSearchStats,
  parseChatSearchIndex,
  removeStoreFromChatSearchIndex,
  searchChatIndex,
  upsertStoreInChatSearchIndex,
} from "../../src/core/chat/searchIndex";
import {
  appendNode,
  createEmptySession,
  createEmptyStore,
  editUserMessageAsBranch,
  toggleSessionPin,
} from "../../src/core/chat/tree";
import { WORKSPACE_STORE_KEY } from "../../src/core/types";

describe("Global Chat Search Index & Query Engine (FR-12.4)", () => {
  it("indexes active and historical branch messages across paper and workspace stores", () => {
    const paperStore = createEmptyStore("PAPER_A", "paper", 1_000);
    const sid = paperStore.activeSessionId!;
    let sess = paperStore.sessions[sid]!;

    const u1 = appendNode(sess, {
      parentId: null,
      role: "user",
      text: "Explain the sparse attention bottleneck on long contexts.",
      now: 1_010,
    });
    sess = u1.session;
    const a1 = appendNode(sess, {
      parentId: u1.node.id,
      role: "assistant",
      text: "Quadratic KV-cache memory dominates beyond 32k tokens.",
      now: 1_020,
    });
    sess = a1.session;

    // Create a sibling branch by editing the user message; original branch must remain searchable!
    const branched = editUserMessageAsBranch(
      sess,
      u1.node.id,
      "Compare RoPE scaling with ALiBi positional embeddings.",
      { now: 1_030 },
    );
    expect(branched).not.toBeNull();
    sess = branched!.session;
    const a2 = appendNode(sess, {
      parentId: branched!.newUserNode.id,
      role: "assistant",
      text: "ALiBi extrapolates length smoothly without retraining.",
      now: 1_040,
    });
    sess = a2.session;
    paperStore.sessions[sid] = sess;

    const workspaceStore = createEmptyStore(WORKSPACE_STORE_KEY, "library", 2_000);
    const wsid = workspaceStore.activeSessionId!;
    const wu = appendNode(workspaceStore.sessions[wsid]!, {
      parentId: null,
      role: "user",
      text: "Synthesize federated learning benchmarks across my collection.",
      now: 2_010,
    });
    workspaceStore.sessions[wsid] = wu.session;

    let idx = createEmptyChatSearchIndex(3_000);
    idx = upsertStoreInChatSearchIndex(idx, paperStore, {
      paperTitle: "Long-Context Transformers",
      authorsYear: "Chen et al. 2024",
    });
    idx = upsertStoreInChatSearchIndex(idx, workspaceStore, {
      paperTitle: "Research Workspace",
    });

    const stats = getChatSearchStats(idx);
    expect(stats.storeCount).toBe(2);
    expect(stats.sessionCount).toBe(2);
    expect(stats.messageCount).toBe(5);

    // Search for a term living ONLY on the non-active historical branch!
    const branchHits = searchChatIndex(idx, "KV-cache memory");
    expect(branchHits.length).toBe(1);
    expect(branchHits[0]!.storeKey).toBe("PAPER_A");
    expect(branchHits[0]!.matches[0]!.nodeId).toBe(a1.node.id);
    expect(branchHits[0]!.matches[0]!.isOnActiveBranch).toBe(false);
    expect(branchHits[0]!.matches[0]!.matchLength).toBe("KV-cache memory".length);

    // Scope filtering
    expect(searchChatIndex(idx, "federated", { scopeFilter: "paper" })).toHaveLength(0);
    expect(searchChatIndex(idx, "federated", { scopeFilter: "workspace" })).toHaveLength(1);

    // Serialization round-trip & deletion
    const restored = parseChatSearchIndex(JSON.parse(JSON.stringify(idx)));
    expect(getChatSearchStats(restored).messageCount).toBe(5);

    const pruned = removeStoreFromChatSearchIndex(restored, "PAPER_A");
    expect(getChatSearchStats(pruned).storeCount).toBe(1);
    expect(searchChatIndex(pruned, "KV-cache")).toHaveLength(0);
  });

  it("returns recent sessions across stores when query is empty", () => {
    const s1 = createEmptyStore("P1", "paper", 1_000);
    const id1 = s1.activeSessionId!;
    s1.sessions[id1] = appendNode(s1.sessions[id1]!, {
      parentId: null,
      role: "user",
      text: "Older discussion",
      now: 1_500,
    }).session;

    const s2 = createEmptyStore("P2", "paper", 2_000);
    const id2 = s2.activeSessionId!;
    s2.sessions[id2] = appendNode(s2.sessions[id2]!, {
      parentId: null,
      role: "user",
      text: "Newer discussion",
      now: 5_000,
    }).session;

    let idx = createEmptyChatSearchIndex();
    idx = upsertStoreInChatSearchIndex(idx, s1, { paperTitle: "Paper One" });
    idx = upsertStoreInChatSearchIndex(idx, s2, { paperTitle: "Paper Two" });

    const recent = searchChatIndex(idx, "");
    expect(recent.map((g) => g.storeKey)).toEqual(["P2", "P1"]);
  });

  it("indexes and filters pinned chat histories independently across distinct papers", () => {
    let p1 = createEmptyStore("PAPER_1", "paper", 1_000);
    const id1 = p1.activeSessionId!;
    p1.sessions[id1] = appendNode(p1.sessions[id1]!, {
      parentId: null,
      role: "user",
      text: "Key ablation table notes for paper 1",
      now: 1_500,
    }).session;
    p1 = toggleSessionPin(p1, id1, 6_000);

    const p2 = createEmptyStore("PAPER_2", "paper", 2_000);
    const id2 = p2.activeSessionId!;
    p2.sessions[id2] = appendNode(p2.sessions[id2]!, {
      parentId: null,
      role: "user",
      text: "Unpinned quick question on paper 2",
      now: 5_000,
    }).session;

    let p3 = createEmptyStore("PAPER_3", "paper", 3_000);
    const id3 = p3.activeSessionId!;
    p3.sessions[id3] = appendNode(p3.sessions[id3]!, {
      parentId: null,
      role: "user",
      text: "Pinned derivation summary for paper 3",
      now: 4_000,
    }).session;
    p3 = toggleSessionPin(p3, id3, 7_000);

    let idx = createEmptyChatSearchIndex();
    idx = upsertStoreInChatSearchIndex(idx, p1, { paperTitle: "Paper One" });
    idx = upsertStoreInChatSearchIndex(idx, p2, { paperTitle: "Paper Two" });
    idx = upsertStoreInChatSearchIndex(idx, p3, { paperTitle: "Paper Three" });

    // Round-trip index persistence preserves pinned metadata
    const restored = parseChatSearchIndex(JSON.parse(JSON.stringify(idx)));
    const pinnedOnly = searchChatIndex(restored, "", { scopeFilter: "pinned" });
    expect(pinnedOnly.map((g) => g.storeKey)).toEqual(["PAPER_3", "PAPER_1"]);
    expect(pinnedOnly.every((g) => g.pinned === true)).toBe(true);

    // Querying within pinned scope matches only pinned papers
    const pinnedMatches = searchChatIndex(restored, "ablation", { scopeFilter: "pinned" });
    expect(pinnedMatches).toHaveLength(1);
    expect(pinnedMatches[0]?.storeKey).toBe("PAPER_1");
  });

  it("groups all chat histories strictly into Paper groups vs. Research Workspace with filters, search, and sorting", () => {
    // Paper A: 2 sessions (one pinned, one branched) in a Group Library
    let paperA = createEmptyStore("PAPER_ALPHA", "paper", 1_000);
    const aSess1Id = paperA.activeSessionId!;
    let aSess1 = { ...paperA.sessions[aSess1Id]!, title: "Methods Deep Dive" };
    const a1u = appendNode(aSess1, {
      parentId: null,
      role: "user",
      text: "Walk through the contrastive loss formulation.",
      now: 1_100,
    });
    aSess1 = a1u.session;
    const a1a = appendNode(aSess1, {
      parentId: a1u.node.id,
      role: "assistant",
      text: "It uses an InfoNCE objective with temperature tau=0.07.",
      now: 1_200,
    });
    aSess1 = a1a.session;
    const aBranch = editUserMessageAsBranch(
      aSess1,
      a1u.node.id,
      "Compare InfoNCE against triplet margin loss.",
      { now: 1_300 },
    );
    aSess1 = aBranch!.session;
    paperA.sessions[aSess1Id] = aSess1;

    let aSess2 = createEmptySession("paper", "Pinned Results Summary", 2_000, "a-sess-2");
    aSess2 = appendNode(aSess2, {
      parentId: null,
      role: "user",
      text: "Summarize Table 2 ablation numbers.",
      now: 2_100,
    }).session;
    paperA.sessions[aSess2.id] = aSess2;
    paperA = toggleSessionPin(paperA, aSess2.id, 9_000);

    // Paper B: 1 session with 4 messages (for sort-by-messages & title tests)
    const paperB = createEmptyStore("PAPER_BETA", "paper", 3_000);
    const bSessId = paperB.activeSessionId!;
    let bSess = { ...paperB.sessions[bSessId]!, title: "Alpha Paper Critique" };
    let prevId: string | null = null;
    for (let i = 0; i < 4; i += 1) {
      const appended = appendNode(bSess, {
        parentId: prevId,
        role: i % 2 === 0 ? "user" : "assistant",
        text: `Detailed critique message ${i + 1}`,
        now: 3_100 + i * 100,
      });
      bSess = appended.session;
      prevId = appended.node.id;
    }
    paperB.sessions[bSessId] = bSess;

    // Workspace: 2 sessions (collection + library, one pinned)
    let ws = createEmptyStore(WORKSPACE_STORE_KEY, "collection", 4_000);
    const ws1Id = ws.activeSessionId!;
    let ws1 = { ...ws.sessions[ws1Id]!, title: "VLA Collection Synthesis" };
    ws1 = appendNode(ws1, {
      parentId: null,
      role: "user",
      text: "Synthesize visual-language-action policies across this collection.",
      now: 4_100,
    }).session;
    ws.sessions[ws1Id] = ws1;

    let ws2 = createEmptySession("library", "Library Overview", 5_000, "ws-lib-2");
    ws2 = appendNode(ws2, {
      parentId: null,
      role: "user",
      text: "Find papers discussing temperature scaling across my library.",
      now: 5_100,
    }).session;
    ws.sessions[ws2.id] = ws2;
    ws = toggleSessionPin(ws, ws1Id, 8_000);

    let idx = createEmptyChatSearchIndex(10_000);
    idx = upsertStoreInChatSearchIndex(idx, paperA, {
      paperTitle: "Zeta Contrastive Representation Learning",
      authorsYear: "Li et al. 2024",
      libraryID: 42,
      libraryName: "Robotics Lab Group",
    });
    idx = upsertStoreInChatSearchIndex(idx, paperB, {
      paperTitle: "Alpha Embodied Benchmarks",
      authorsYear: "Kim 2025",
      libraryID: 1,
    });
    idx = upsertStoreInChatSearchIndex(idx, ws, {
      paperTitle: "Research Workspace",
    });

    // Round-trip index persistence keeps libraryID, libraryName, and branchCount
    const restored = parseChatSearchIndex(JSON.parse(JSON.stringify(idx)));
    const stats = getChatHistoryOverviewStats(restored);
    expect(stats.paperCount).toBe(2);
    expect(stats.paperSessionCount).toBe(3);
    expect(stats.workspaceSessionCount).toBe(2);
    expect(stats.pinnedSessionCount).toBe(2);
    expect(stats.totalSessions).toBe(5);
    expect(stats.totalMessages).toBe(10);

    // Default "all" view splits Workspace vs Papers cleanly and pins first within each group
    const allOverview = buildGroupedChatHistory(restored, { filter: "all", sortBy: "recent" });
    expect(allOverview.workspace).not.toBeNull();
    expect(allOverview.workspace?.isWorkspace).toBe(true);
    expect(allOverview.workspace?.sessions.map((s) => s.sessionId)).toEqual([ws1Id, "ws-lib-2"]);
    expect(allOverview.workspace?.sessions[0]?.scope).toBe("collection");
    expect(allOverview.workspace?.sessions[1]?.scope).toBe("library");

    expect(allOverview.papers).toHaveLength(2);
    expect(allOverview.papers.every((g) => !g.isWorkspace)).toBe(true);
    const alphaGroup = allOverview.papers.find((g) => g.storeKey === "PAPER_ALPHA")!;
    expect(alphaGroup.libraryID).toBe(42);
    expect(alphaGroup.libraryName).toBe("Robotics Lab Group");
    expect(alphaGroup.pinnedCount).toBe(1);
    // Pinned session comes first inside Paper A even though Methods Deep Dive also exists
    expect(alphaGroup.sessions[0]?.sessionId).toBe("a-sess-2");
    expect(alphaGroup.sessions[0]?.pinned).toBe(true);
    expect(alphaGroup.sessions[1]?.branchCount).toBe(2);

    // "paper" filter excludes Workspace while keeping global stats intact for sidebar rail counts
    const paperOnly = buildGroupedChatHistory(restored, { filter: "paper" });
    expect(paperOnly.workspace).toBeNull();
    expect(paperOnly.papers).toHaveLength(2);
    expect(paperOnly.stats.workspaceSessionCount).toBe(2);

    // "workspace" filter excludes Papers while keeping global stats intact
    const wsOnly = buildGroupedChatHistory(restored, { filter: "workspace" });
    expect(wsOnly.workspace?.sessionCount).toBe(2);
    expect(wsOnly.papers).toHaveLength(0);
    expect(wsOnly.stats.paperCount).toBe(2);

    // "pinned" filter preserves Workspace vs Paper separation
    const pinnedOnly = buildGroupedChatHistory(restored, { filter: "pinned" });
    expect(pinnedOnly.workspace?.sessions.map((s) => s.sessionId)).toEqual([ws1Id]);
    expect(pinnedOnly.papers).toHaveLength(1);
    expect(pinnedOnly.papers[0]?.storeKey).toBe("PAPER_ALPHA");
    expect(pinnedOnly.papers[0]?.sessions.map((s) => s.sessionId)).toEqual(["a-sess-2"]);

    // Sorting by title sorts paper groups alphabetically
    const byTitle = buildGroupedChatHistory(restored, { filter: "paper", sortBy: "title" });
    expect(byTitle.papers.map((g) => g.storeKey)).toEqual(["PAPER_BETA", "PAPER_ALPHA"]);

    // Sorting by messages puts the store with most messages (Paper A = 4 msgs vs Paper B = 4 msgs tie -> newer)
    const byMessages = buildGroupedChatHistory(restored, { filter: "paper", sortBy: "messages" });
    expect(byMessages.papers).toHaveLength(2);

    // Search matches messages on historical non-active branches and highlights snippet
    const branchSearch = buildGroupedChatHistory(restored, { query: "tau=0.07", filter: "all" });
    expect(branchSearch.workspace).toBeNull();
    expect(branchSearch.papers).toHaveLength(1);
    const hitSession = branchSearch.papers[0]!.sessions[0]!;
    expect(hitSession.sessionId).toBe(aSess1Id);
    expect(hitSession.previewNodeId).toBe(a1a.node.id);
    expect(hitSession.matchIsOnActiveBranch).toBe(false);
    expect(hitSession.matchLength).toBe("tau=0.07".length);
  });

  it("indexes uploaded/generated file names, media captions, and code execution outputs for global search", () => {
    const store = createEmptyStore("PAPER_FILES", "paper", 1_000);
    const sid = store.activeSessionId!;
    let sess = store.sessions[sid]!;
    const u1 = appendNode(sess, {
      parentId: null,
      role: "user",
      parts: [
        {
          type: "file_ref",
          assetId: "f-xlsx",
          name: "ablation_metrics.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          kind: "binary",
          source: "user",
        },
      ],
      now: 1_010,
    });
    sess = u1.session;
    const a1 = appendNode(sess, {
      parentId: u1.node.id,
      role: "assistant",
      parts: [
        { type: "markdown", text: "Computed summary plot." },
        { type: "media_ref", assetId: "img-roc", mimeType: "image/png", caption: "roc_curve_v2.png" },
        {
          type: "file_ref",
          assetId: "f-py",
          name: "fit_curve.py",
          mimeType: "text/x-python",
          kind: "text",
          source: "assistant",
        },
      ],
      toolActivities: [
        {
          id: "ci-idx-1",
          name: "Code Execution",
          status: "done",
          codeExecution: { language: "python", stdout: "AUC_SCORE=0.9812" },
        },
      ],
      now: 1_020,
    });
    sess = a1.session;
    store.sessions[sid] = sess;

    const idx = upsertStoreInChatSearchIndex(createEmptyChatSearchIndex(), store, {
      paperTitle: "File Search Paper",
    });

    expect(searchChatIndex(idx, "ablation_metrics.xlsx")).toHaveLength(1);
    expect(searchChatIndex(idx, "roc_curve_v2.png")).toHaveLength(1);
    expect(searchChatIndex(idx, "fit_curve.py")).toHaveLength(1);
    expect(searchChatIndex(idx, "AUC_SCORE=0.9812")).toHaveLength(1);
  });
});
