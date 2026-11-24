import { describe, expect, it } from "vitest";
import {
  appendCompactionCheckpoint,
  appendNode,
  buildLlmHistoryFromPath,
  collectReferencedMediaAssetIds,
  createEmptySession,
  createEmptyStore,
  createRegenerateBranch,
  editUserMessageAsBranch,
  getActivePath,
  getNodeMarkdownText,
  getSiblingInfo,
  mergePaperChatStores,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
  shouldAutoCompactBranch,
  switchBranch,
} from "../../src/core/chat/tree";
import type { PaperChatStore } from "../../src/core/types";

describe("Epic 2 conversation tree engine (FR-2.2, FR-2.3, FR-2.6, FR-2.8)", () => {
  it("supports non-destructive user edits, assistant regenerations, and branch navigation restoring remembered descendants", () => {
    let session = createEmptySession("paper", "New chat", 1000, "sess-1");

    // Turn 1: U1 -> A1
    const r1 = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      text: "Explain Equation (3).",
      now: 1001,
    });
    session = r1.session;
    expect(session.title).toBe("Explain Equation (3).");

    const r2 = appendNode(session, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      text: "Answer 1 (GPT)",
      model: "gpt-6.2-sol",
      now: 1002,
    });
    session = r2.session;

    // Follow-up under A1: U2 -> A2
    session = appendNode(session, {
      id: "u2",
      parentId: "a1",
      role: "user",
      text: "Give an example.",
      now: 1003,
    }).session;
    session = appendNode(session, {
      id: "a2",
      parentId: "u2",
      role: "assistant",
      text: "Example under Answer 1.",
      now: 1004,
    }).session;

    // Regenerate A1 -> creates sibling A1_b without erasing A1 or its subtree (U2 -> A2)
    const regen = createRegenerateBranch(session, "a1", {
      model: "claude-sonnet-5-5",
      reasoningEffort: "high",
      now: 1005,
    });
    expect(regen).not.toBeNull();
    session = regen!.session;
    const a1bId = regen!.newAssistantNode.id;

    expect(regen!.promptPath.map((n) => n.id)).toEqual(["u1"]);
    expect(getActivePath(session).map((n) => n.id)).toEqual(["u1", a1bId]);
    expect(getSiblingInfo(session, a1bId)).toEqual({
      siblingIds: ["a1", a1bId],
      index: 1,
      total: 2,
    });

    // Switch back to previous branch (A1) -> restores remembered descendant path U2 -> A2!
    session = switchBranch(session, a1bId, { delta: -1 });
    expect(getActivePath(session).map((n) => n.id)).toEqual(["u1", "a1", "u2", "a2"]);

    // Edit root user message U1 -> creates new sibling root U1_edited without deleting original tree
    const edited = editUserMessageAsBranch(session, "u1", "Explain Equation (4) instead.", {
      now: 1010,
    });
    expect(edited).not.toBeNull();
    session = edited!.session;
    const u1EditedId = edited!.newUserNode.id;

    expect(getSiblingInfo(session, u1EditedId)).toEqual({
      siblingIds: ["u1", u1EditedId],
      index: 1,
      total: 2,
    });
    expect(getActivePath(session).map((n) => n.id)).toEqual([u1EditedId]);

    // Switching root back to index 0 restores the entire U1 -> A1 -> U2 -> A2 path!
    session = switchBranch(session, u1EditedId, { delta: -1 });
    expect(getActivePath(session).map((n) => n.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  it("handles non-destructive context compaction checkpoints inside the tree (FR-2.8)", () => {
    let session = createEmptySession("paper", "Compaction Test", 2000, "sess-c");
    session = appendNode(session, { id: "u1", parentId: null, role: "user", text: "Q1", now: 2001 }).session;
    session = appendNode(session, { id: "a1", parentId: "u1", role: "assistant", text: "A1", now: 2002 }).session;
    session = appendNode(session, { id: "u2", parentId: "a1", role: "user", text: "Q2", now: 2003 }).session;
    session = appendNode(session, { id: "a2", parentId: "u2", role: "assistant", text: "A2", now: 2004 }).session;

    const compacted = appendCompactionCheckpoint(session, "a2", "Summary of Q1/A1 and Q2/A2.", {
      tokensBefore: 12000,
      tokensAfter: 350,
      model: "gemini-3.8-flash",
      now: 2005,
    });
    session = compacted.session;

    // Follow-up turn after compaction checkpoint
    session = appendNode(session, {
      id: "u3",
      parentId: compacted.checkpointNode.id,
      role: "user",
      text: "Follow-up Q3",
      now: 2006,
    }).session;

    const path = getActivePath(session);
    // Earlier messages remain fully intact in the scrollable tree!
    expect(path.map((n) => n.id)).toEqual(["u1", "a1", "u2", "a2", compacted.checkpointNode.id, "u3"]);

    // LLM prompt history begins from the compaction summary + messages after it
    const llmHistory = buildLlmHistoryFromPath(path);
    expect(llmHistory).toHaveLength(3);
    expect(llmHistory[0]?.role).toBe("user");
    expect(llmHistory[0]?.parts[0]).toEqual({
      type: "text",
      text: "[Compacted conversation summary from earlier turns]\nSummary of Q1/A1 and Q2/A2.",
    });
    expect(llmHistory[1]?.role).toBe("assistant");
    expect(llmHistory[2]).toEqual({
      role: "user",
      parts: [{ type: "text", text: "Follow-up Q3" }],
    });
  });

  it("deterministically merges divergent offline cross-device tree edits with zero data loss (FR-2.6)", () => {
    // Shared baseline before devices go offline
    let baseSession = createEmptySession("paper", "Shared Paper", 1000, "sess-shared");
    baseSession = appendNode(baseSession, {
      id: "u1",
      parentId: null,
      role: "user",
      text: "What is the main claim?",
      now: 1001,
    }).session;
    baseSession = appendNode(baseSession, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      text: "Base answer.",
      now: 1002,
    }).session;

    // Device A adds follow-up under a1
    const deviceASess = appendNode(baseSession, {
      id: "u2-mac",
      parentId: "a1",
      role: "user",
      text: "Mac follow-up question",
      now: 2000,
    }).session;
    const storeA: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER123",
      updatedAt: 2000,
      activeSessionId: "sess-shared",
      sessions: { "sess-shared": deviceASess },
    };

    // Device B (offline) adds a DIFFERENT follow-up under a1 + creates a brand-new session
    const deviceBSess = appendNode(baseSession, {
      id: "u2-win",
      parentId: "a1",
      role: "user",
      text: "Windows follow-up question",
      now: 3000,
    }).session;
    const extraSession = appendNode(
      createEmptySession("paper", "Ablation Analysis", 2500, "sess-win-only"),
      { id: "u-abl", parentId: null, role: "user", text: "Check Table 2", now: 2501 },
    ).session;
    const storeB: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER123",
      updatedAt: 3000,
      activeSessionId: "sess-shared",
      sessions: {
        "sess-shared": deviceBSess,
        "sess-win-only": extraSession,
      },
    };

    const merged = mergePaperChatStores(storeA, storeB);
    expect(Object.keys(merged.sessions).sort()).toEqual(["sess-shared", "sess-win-only"]);

    const mergedShared = merged.sessions["sess-shared"]!;
    // Both devices' sibling branches under `a1` are preserved!
    expect(mergedShared.nodes["a1"]?.childrenIds).toEqual(["u2-mac", "u2-win"]);
    // Most recently updated leaf (`u2-win`, t=3000) is active
    expect(mergedShared.activeLeafId).toBe("u2-win");
    expect(getActivePath(mergedShared).map((n) => n.id)).toEqual(["u1", "a1", "u2-win"]);
  });

  it("strips raw base64 blobs and ephemeral images before persistence (FR-2.4) and parses cleanly", () => {
    const store = createEmptyStore("ITEM99", "paper", 5000);
    const sid = store.activeSessionId!;
    const bigBase64 = "A".repeat(400);
    const { session } = appendNode(store.sessions[sid]!, {
      id: "n1",
      parentId: null,
      role: "assistant",
      parts: [
        { type: "markdown", text: `Here is ![img](data:image/png;base64,${bigBase64})` },
        { type: "media_ref", assetId: "img-1", mimeType: "image/png", caption: "Figure 1", byteSize: 4096 },
      ],
      now: 5001,
    });
    session.nodes["n1"]!.ephemeralImages = [{ mimeType: "image/png", dataBase64: bigBase64 }];
    store.sessions[sid] = session;

    const sanitized = sanitizeStoreForPersistence(store);
    const persistedJson = JSON.stringify(sanitized);
    expect(persistedJson).not.toContain(bigBase64);
    expect(sanitized.sessions[sid]?.nodes["n1"]?.ephemeralImages).toBeUndefined();
    expect(getNodeMarkdownText(sanitized.sessions[sid]!.nodes["n1"]!)).toContain(
      "[omitted-inline-image]",
    );

    const parsed = parsePaperChatStore(JSON.parse(persistedJson), "ITEM99");
    expect(parsed?.paperItemKey).toBe("ITEM99");
    expect(parsed?.sessions[sid]?.nodes["n1"]?.parts).toHaveLength(2);
  });

  it("evaluates auto-compact thresholds, preserves compactionMethod, and hydrates multimodal media_ref parts", () => {
    let session = createEmptySession("paper", "Long Thread", 1000, "sess-auto");
    session = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Analyze Figure 2" },
        { type: "media_ref", assetId: "img-fig2", mimeType: "image/png", caption: "Figure 2" },
      ],
      now: 1001,
    }).session;
    session = appendNode(session, { id: "a1", parentId: "u1", role: "assistant", text: "A1", now: 1002 }).session;
    session = appendNode(session, { id: "u2", parentId: "a1", role: "user", text: "Q2", now: 1003 }).session;
    session = appendNode(session, { id: "a2", parentId: "u2", role: "assistant", text: "A2", now: 1004 }).session;

    const path = getActivePath(session);
    expect(shouldAutoCompactBranch(path, 28_000, 32_000)).toBe(true);
    expect(shouldAutoCompactBranch(path, 10_000, 32_000)).toBe(false);

    // Multimodal media_ref hydration into LLM image content part
    const history = buildLlmHistoryFromPath(path, (assetId) =>
      assetId === "img-fig2" ? { mimeType: "image/png", dataBase64: "QUJD" } : null,
    );
    expect(history[0]?.parts).toEqual([
      { type: "text", text: "Analyze Figure 2" },
      { type: "image", mimeType: "image/png", dataBase64: "QUJD" },
    ]);

    // After compaction checkpoint, auto-compact should pause until >= 4 new turns accumulate
    const compacted = appendCompactionCheckpoint(session, "a2", "Native summary", {
      tokensBefore: 28_000,
      tokensAfter: 500,
      model: "gpt-6.2-sol",
      method: "native-openai",
      now: 1005,
    });
    expect(compacted.checkpointNode.compactionMethod).toBe("native-openai");
    expect(shouldAutoCompactBranch(getActivePath(compacted.session), 28_000, 32_000)).toBe(false);

    // Referenced media asset collection for orphan cleanup upon session deletion
    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "ITEM1",
      updatedAt: 1005,
      activeSessionId: "sess-auto",
      sessions: { "sess-auto": compacted.session },
    };
    expect(Array.from(collectReferencedMediaAssetIds(store))).toEqual(["img-fig2"]);
  });

  it("round-trips proposals, compactionMethod, opaqueCompactionPayload, and treats audio media_ref safely", () => {
    let session = createEmptySession("paper", "Proposal & Audio", 6000, "sess-pa");
    const u1 = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      text: "Highlight key findings",
      now: 6001,
    });
    session = u1.session;
    const a1 = appendNode(session, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      parts: [
        { type: "markdown", text: "Prepared proposal and audio summary." },
        { type: "media_ref", assetId: "aud-1", mimeType: "audio/mpeg", caption: "Audio overview" },
      ],
      now: 6002,
    });
    session = a1.session;
    session.nodes["a1"]!.proposals = [
      {
        id: "prop-1",
        kind: "create_annotations",
        title: "Create 1 PDF Annotation",
        summary: "Highlight main claim",
        status: "pending",
        items: [],
        createdAt: 6002,
        updatedAt: 6002,
      },
    ];
    const comp = appendCompactionCheckpoint(session, "a1", "Encrypted checkpoint", {
      tokensBefore: 40_000,
      tokensAfter: 200,
      method: "native-openai",
      opaqueCompactionPayload: "enc_opaque_payload_123",
      now: 6003,
    });
    session = comp.session;

    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER_PA",
      updatedAt: 6003,
      activeSessionId: "sess-pa",
      sessions: { "sess-pa": session },
    };

    const sanitized = sanitizeStoreForPersistence(store);
    const reparsed = parsePaperChatStore(JSON.parse(JSON.stringify(sanitized)), "PAPER_PA");
    expect(reparsed?.sessions["sess-pa"]?.nodes["a1"]?.proposals).toHaveLength(1);
    expect(reparsed?.sessions["sess-pa"]?.nodes["a1"]?.proposals?.[0]?.id).toBe("prop-1");
    expect(reparsed?.sessions["sess-pa"]?.nodes[comp.checkpointNode.id]?.compactionMethod).toBe(
      "native-openai",
    );
    expect(
      reparsed?.sessions["sess-pa"]?.nodes[comp.checkpointNode.id]?.opaqueCompactionPayload,
    ).toBe("enc_opaque_payload_123");

    // Audio media_ref must NOT be sent as type:"image"
    const history = buildLlmHistoryFromPath([session.nodes["u1"]!, session.nodes["a1"]!], (id) =>
      id === "aud-1" ? { mimeType: "audio/mpeg", dataBase64: "SUQz" } : null,
    );
    const assistantParts = history[1]?.parts ?? [];
    expect(assistantParts.some((p) => p.type === "image")).toBe(false);
    expect(
      assistantParts.some((p) => p.type === "text" && p.text.includes("[Audio: Audio overview]")),
    ).toBe(true);
  });
});
