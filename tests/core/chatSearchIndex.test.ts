import { describe, expect, it } from "vitest";
import {
  createEmptyChatSearchIndex,
  getChatSearchStats,
  parseChatSearchIndex,
  removeStoreFromChatSearchIndex,
  searchChatIndex,
  upsertStoreInChatSearchIndex,
} from "../../src/core/chat/searchIndex";
import {
  appendNode,
  createEmptyStore,
  editUserMessageAsBranch,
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
});
