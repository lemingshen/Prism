import { describe, expect, it } from "vitest";
import {
  appendCompactionCheckpoint,
  appendNode,
  buildLlmHistoryFromPath,
  collectReferencedMediaAssetIds,
  createEmptySession,
  createEmptyStore,
  createRegenerateBranch,
  deleteSessionsFromStore,
  editUserMessageAsBranch,
  getActivePath,
  getLatestPostCompactionUsageTokens,
  getNodeMarkdownText,
  getSiblingInfo,
  mergePaperChatStores,
  parsePaperChatStore,
  reconcileStoreProposals,
  renameSessionInStore,
  replaceProposalInStore,
  resolveAutoCompactContextTokens,
  resolveChatMediaExt,
  sanitizeStoreForPersistence,
  shouldAutoCompactBranch,
  sortChatSessions,
  switchBranch,
  toggleSessionPin,
} from "../../src/core/chat/tree";
import {
  clampAutoCompactThresholdPct,
  DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  estimateAutoCompactThresholdPricing,
  MAX_AUTO_COMPACT_THRESHOLD_PCT,
  MIN_AUTO_COMPACT_THRESHOLD_PCT,
} from "../../src/core/providers/catalog";
import type { ApprovalProposal, PaperChatStore } from "../../src/core/types";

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

  it("accounts for implicit paper tokens, attached context, and real post-compaction API usage when triggering auto-compact", () => {
    let session = createEmptySession("paper", "Small Cap Repro", 7000, "sess-small-cap");
    session = appendNode(session, { id: "u1", parentId: null, role: "user", text: "Q1", now: 7001 }).session;
    session = appendNode(session, { id: "a1", parentId: "u1", role: "assistant", text: "A".repeat(2000), now: 7002 }).session;
    session = appendNode(session, { id: "u2", parentId: "a1", role: "user", text: "Q2", now: 7003 }).session;
    session = appendNode(session, { id: "a2", parentId: "u2", role: "assistant", text: "B".repeat(2000), now: 7004 }).session;

    const path = getActivePath(session);
    // Conversation text alone (~1k tokens) is below 82% of 14k,
    // but paper PDF (~9k) + attached (~2.5k) + conversation (~1k) = ~12.5k >= 82% of 14k!
    const totalEstimated = resolveAutoCompactContextTokens({
      activePath: path,
      conversationTokens: 1_000,
      implicitPaperTokens: 9_000,
      attachedTokens: 2_500,
    });
    expect(totalEstimated).toBe(12_500);
    expect(shouldAutoCompactBranch(path, totalEstimated, 14_336)).toBe(true);

    // Real provider API usage (e.g. native PDF 85k inputTokens) triggers when history >= 600 tok
    session.nodes["a2"]!.usage = { inputTokens: 85_200, outputTokens: 800 };
    const pathWithUsage = getActivePath(session);
    expect(getLatestPostCompactionUsageTokens(pathWithUsage)).toBe(86_000);
    expect(
      resolveAutoCompactContextTokens({
        activePath: pathWithUsage,
        conversationTokens: 1_000,
        implicitPaperTokens: 9_000,
      }),
    ).toBe(86_000);

    // Tiny greeting history (< 600 tok) should not be forced to compact solely by static native PDF usage
    expect(
      resolveAutoCompactContextTokens({
        activePath: pathWithUsage,
        conversationTokens: 120,
        implicitPaperTokens: 9_000,
      }),
    ).toBe(9_120);

    // After compaction checkpoint, post-compaction API usage resets to 0 and auto-compact pauses
    const compacted = appendCompactionCheckpoint(session, "a2", "Summary", {
      tokensBefore: 1_000,
      tokensAfter: 200,
      now: 7005,
    });
    const compactedPath = getActivePath(compacted.session);
    expect(getLatestPostCompactionUsageTokens(compactedPath)).toBe(0);
    expect(shouldAutoCompactBranch(compactedPath, 14_000, 14_336)).toBe(false);

    // Cumulative multi-step agent billing (`inputTokens: 602_000` across 13 tools) MUST NOT trigger
    // auto-compact under a 500k threshold when true single-turn `contextTokens` is only ~22k!
    let multiToolSess = createEmptySession("paper", "Multi-Tool 1M Chat", 7500, "sess-multitool");
    multiToolSess = appendNode(multiToolSess, { id: "mu1", parentId: null, role: "user", text: "Q1", now: 7501 }).session;
    multiToolSess = appendNode(multiToolSess, { id: "ma1", parentId: "mu1", role: "assistant", text: "A".repeat(2000), now: 7502 }).session;
    multiToolSess = appendNode(multiToolSess, { id: "mu2", parentId: "ma1", role: "user", text: "Search 3 papers", now: 7503 }).session;
    multiToolSess = appendNode(multiToolSess, {
      id: "ma2",
      parentId: "mu2",
      role: "assistant",
      text: "B".repeat(2000),
      toolActivities: [{ id: "t1", name: "search_academic_papers", status: "done" }],
      usage: { inputTokens: 602_000, outputTokens: 8_200, contextTokens: 22_000 },
      now: 7504,
    }).session;
    const multiToolPath = getActivePath(multiToolSess);
    expect(getLatestPostCompactionUsageTokens(multiToolPath)).toBe(22_000);
    const resolvedWithNewMsg = resolveAutoCompactContextTokens({
      activePath: multiToolPath,
      conversationTokens: 1_200,
      implicitPaperTokens: 18_000,
      attachedTokens: 500,
    });
    expect(resolvedWithNewMsg).toBe(22_500);
    expect(shouldAutoCompactBranch(multiToolPath, resolvedWithNewMsg, 1_000_000, 0.5)).toBe(false);

    // Legacy multi-tool nodes (without `contextTokens`) ignore inflated cumulative `inputTokens`
    multiToolSess.nodes["ma2"]!.usage = { inputTokens: 602_000, outputTokens: 8_200 };
    const legacyMultiToolPath = getActivePath(multiToolSess);
    expect(getLatestPostCompactionUsageTokens(legacyMultiToolPath)).toBe(0);
    const resolvedLegacy = resolveAutoCompactContextTokens({
      activePath: legacyMultiToolPath,
      conversationTokens: 1_200,
      implicitPaperTokens: 18_000,
      attachedTokens: 500,
    });
    expect(resolvedLegacy).toBe(19_700);
    expect(shouldAutoCompactBranch(legacyMultiToolPath, resolvedLegacy, 1_000_000, 0.5)).toBe(false);

    // Single giant exchange (2 messages) whose conversation text itself saturates >= 82% compacts immediately
    let bigSingle = createEmptySession("paper", "Giant Paste", 8000, "sess-giant");
    bigSingle = appendNode(bigSingle, {
      id: "gu1",
      parentId: null,
      role: "user",
      text: "X".repeat(48_000), // ~12k tokens
      now: 8001,
    }).session;
    bigSingle = appendNode(bigSingle, {
      id: "ga1",
      parentId: "gu1",
      role: "assistant",
      text: "Done.",
      now: 8002,
    }).session;
    expect(shouldAutoCompactBranch(getActivePath(bigSingle), 12_500, 14_336)).toBe(true);
  });

  it("honors custom auto-compact thresholds and computes live per-model pricing hints", () => {
    expect(clampAutoCompactThresholdPct(undefined)).toBe(DEFAULT_AUTO_COMPACT_THRESHOLD_PCT);
    expect(clampAutoCompactThresholdPct(Number.NaN)).toBe(DEFAULT_AUTO_COMPACT_THRESHOLD_PCT);
    expect(clampAutoCompactThresholdPct(3)).toBe(MIN_AUTO_COMPACT_THRESHOLD_PCT);
    expect(clampAutoCompactThresholdPct(99)).toBe(MAX_AUTO_COMPACT_THRESHOLD_PCT);
    expect(clampAutoCompactThresholdPct(24.6)).toBe(25);

    // Custom 25% threshold triggers on a 1M model at 260k tokens, whereas default 82% does not
    let session = createEmptySession("paper", "Long 1M Chat", 9000, "sess-threshold");
    session = appendNode(session, { id: "u1", parentId: null, role: "user", text: "Q1", now: 9001 }).session;
    session = appendNode(session, { id: "a1", parentId: "u1", role: "assistant", text: "A1", now: 9002 }).session;
    session = appendNode(session, { id: "u2", parentId: "a1", role: "user", text: "Q2", now: 9003 }).session;
    session = appendNode(session, { id: "a2", parentId: "u2", role: "assistant", text: "A2", now: 9004 }).session;
    const path = getActivePath(session);

    expect(shouldAutoCompactBranch(path, 260_000, 1_000_000)).toBe(false);
    expect(shouldAutoCompactBranch(path, 260_000, 1_000_000, 0.25)).toBe(true);
    expect(shouldAutoCompactBranch(path, 240_000, 1_000_000, 0.25)).toBe(false);
    // Out-of-range ratios clamp safely to [0.10, 0.95]
    expect(shouldAutoCompactBranch(path, 50_000, 1_000_000, 0.01)).toBe(false);
    expect(shouldAutoCompactBranch(path, 105_000, 1_000_000, 0.01)).toBe(true);

    const claudeCaps = {
      contextWindow: 1_000_000,
      supportsVision: true,
      supportsImageOutput: false,
      supportsTools: true,
      thinkingStrategy: "anthropic-budget" as const,
      reasoningEfforts: ["low", "medium", "high"] as ("low" | "medium" | "high")[],
      inputCostPer1M: 3,
      outputCostPer1M: 15,
    };

    // 82% of 1M = 820k -> high spend + >200k long-context warning with 1-click 20% cap suggestion
    const highHint = estimateAutoCompactThresholdPricing({
      thresholdPct: 82,
      effectiveMaxContext: 1_000_000,
      capabilities: claudeCaps,
      baseUrl: "https://api.anthropic.com",
      apiStyle: "claude",
      category: "claude",
      model: "claude-sonnet-4-6",
      enablePromptCaching: true,
    });
    expect(highHint.triggerTokens).toBe(820_000);
    expect(highHint.peakTurnUncachedUsd).toBeCloseTo(2.46, 3);
    expect(highHint.peakTurnCachedUsd).toBeCloseTo(0.5781, 3);
    expect(highHint.compactionCallUsd).toBeCloseTo(0.6006, 3);
    expect(highHint.costTier).toBe("high");
    expect(highHint.above200kLongContext).toBe(true);
    expect(highHint.suggestedUnder200kPct).toBe(20);
    expect(highHint.lowCeilingWarning).toBe(false);

    // Lowering to the suggested 20% (200k) clears the >200k warning and drops cached spend to moderate
    const cappedHint = estimateAutoCompactThresholdPricing({
      thresholdPct: 20,
      effectiveMaxContext: 1_000_000,
      capabilities: claudeCaps,
      baseUrl: "https://api.anthropic.com",
      apiStyle: "claude",
      category: "claude",
      model: "claude-sonnet-4-6",
      enablePromptCaching: true,
    });
    expect(cappedHint.triggerTokens).toBe(200_000);
    expect(cappedHint.above200kLongContext).toBe(false);
    expect(cappedHint.suggestedUnder200kPct).toBeUndefined();
    expect(cappedHint.costTier).toBe("moderate");

    // With prompt caching off, uncached 200k on Sonnet ($0.60/turn) stays high spend
    const uncachedHint = estimateAutoCompactThresholdPricing({
      thresholdPct: 20,
      effectiveMaxContext: 1_000_000,
      capabilities: claudeCaps,
      baseUrl: "https://api.anthropic.com",
      apiStyle: "claude",
      category: "claude",
      model: "claude-sonnet-4-6",
      enablePromptCaching: false,
    });
    expect(uncachedHint.costTier).toBe("high");
    expect(uncachedHint.compactionCallUsd).toBeCloseTo(0.6225, 3);

    // Low ceiling warning triggers at <16k on a >=32k model, but not on tiny 8k models
    const tightHint = estimateAutoCompactThresholdPricing({
      thresholdPct: 10,
      effectiveMaxContext: 128_000,
      capabilities: { ...claudeCaps, contextWindow: 128_000, inputCostPer1M: 0.25, outputCostPer1M: 2 },
      baseUrl: "https://api.openai.com/v1",
      apiStyle: "openai",
      category: "openai",
      model: "gpt-5-mini",
      enablePromptCaching: true,
    });
    expect(tightHint.triggerTokens).toBe(12_800);
    expect(tightHint.costTier).toBe("low");
    expect(tightHint.lowCeilingWarning).toBe(true);

    // Local models always report free ($0) and no cloud long-context pricing surcharge
    const localHint = estimateAutoCompactThresholdPricing({
      thresholdPct: 82,
      effectiveMaxContext: 262_144,
      capabilities: claudeCaps,
      baseUrl: "http://localhost:11434/v1",
      model: "llama3.3:70b",
    });
    expect(localHint.isLocalModel).toBe(true);
    expect(localHint.costTier).toBe("free");
    expect(localHint.peakTurnUncachedUsd).toBe(0);
    expect(localHint.above200kLongContext).toBe(false);

    // Custom unpriced cloud models still provide token budget & >200k guidance
    const unpricedHint = estimateAutoCompactThresholdPricing({
      thresholdPct: 82,
      effectiveMaxContext: 400_000,
      capabilities: { ...claudeCaps, inputCostPer1M: undefined, outputCostPer1M: undefined },
      baseUrl: "https://custom-gateway.example.com/v1",
      model: "my-custom-llm",
    });
    expect(unpricedHint.hasPricing).toBe(false);
    expect(unpricedHint.costTier).toBe("unknown");
    expect(unpricedHint.triggerTokens).toBe(328_000);
    expect(unpricedHint.above200kLongContext).toBe(true);
    expect(unpricedHint.suggestedUnder200kPct).toBe(50);

    // Separate Fast / Cheap compaction route computes compactionCallUsd on the fast model
    const routedFastHint = estimateAutoCompactThresholdPricing({
      thresholdPct: 20,
      effectiveMaxContext: 1_000_000,
      capabilities: { ...claudeCaps, inputCostPer1M: 1.25, outputCostPer1M: 10 },
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiStyle: "google",
      category: "google",
      model: "gemini-2.5-pro",
      enablePromptCaching: true,
      compactionOverride: {
        capabilities: { ...claudeCaps, inputCostPer1M: 0.15, outputCostPer1M: 0.6 },
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiStyle: "google",
        category: "google",
        model: "gemini-2.5-flash",
      },
    });
    expect(routedFastHint.compactionRouteModel).toBe("Gemini 2.5 Flash");
    // 200k * $0.15/1M + 1.5k * $0.60/1M = $0.03 + $0.0009 = $0.0309
    expect(routedFastHint.compactionCallUsd).toBeCloseTo(0.0309, 4);
  });

  it("supports per-paper session pinning, sorting, persistence round-trip, and deterministic cross-device pin merge", () => {
    const sOld = createEmptySession("paper", "Older Key Notes", 1_000, "s-old");
    const sMid = createEmptySession("paper", "Mid Discussion", 2_000, "s-mid");
    const sNew = createEmptySession("paper", "Newest Chat", 3_000, "s-new");

    let store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER_PIN",
      updatedAt: 3_000,
      activeSessionId: "s-new",
      sessions: {
        "s-old": sOld,
        "s-mid": sMid,
        "s-new": sNew,
      },
    };

    // Before pinning: strictly reverse chronological
    expect(sortChatSessions(Object.values(store.sessions)).map((s) => s.id)).toEqual([
      "s-new",
      "s-mid",
      "s-old",
    ]);

    // Pin older chat first, then mid chat -> pinned chats float to top ordered by pinnedAt desc
    store = toggleSessionPin(store, "s-old", 4_000);
    store = toggleSessionPin(store, "s-mid", 5_000);
    expect(sortChatSessions(Object.values(store.sessions)).map((s) => s.id)).toEqual([
      "s-mid",
      "s-old",
      "s-new",
    ]);
    // Original updatedAt of s-old is preserved so unpinning restores natural chronological order
    expect(store.sessions["s-old"]?.updatedAt).toBe(1_000);

    // Persistence round-trip preserves pinned, pinnedAt, and pinUpdatedAt
    const sanitized = sanitizeStoreForPersistence(store);
    const restored = parsePaperChatStore(JSON.parse(JSON.stringify(sanitized)), "PAPER_PIN")!;
    expect(restored.sessions["s-old"]?.pinned).toBe(true);
    expect(restored.sessions["s-old"]?.pinnedAt).toBe(4_000);
    expect(restored.sessions["s-mid"]?.pinned).toBe(true);
    expect(restored.sessions["s-new"]?.pinned).toBeUndefined();

    // Unpinning s-old on remote device later (t=6000) wins over local pin (t=4000) during cross-device merge
    const remoteUnpinned = toggleSessionPin(restored, "s-old", 6_000);
    expect(remoteUnpinned.sessions["s-old"]?.pinned).toBeUndefined();
    const merged = mergePaperChatStores(restored, remoteUnpinned);
    expect(merged.sessions["s-old"]?.pinned).toBeUndefined();
    expect(merged.sessions["s-mid"]?.pinned).toBe(true);
    expect(sortChatSessions(Object.values(merged.sessions)).map((s) => s.id)).toEqual([
      "s-mid",
      "s-new",
      "s-old",
    ]);
  });

  it("never persists transient applying proposal states and reconciles finished or stale applying cards on reload", () => {
    const baseStore = createEmptyStore("__prism_workspace__", "library", 1_000);
    const activeId = baseStore.activeSessionId!;
    const activeSession = baseStore.sessions[activeId]!;

    const applyingProp: ApprovalProposal = {
      id: "prop-import-1",
      kind: "import_paper",
      title: "Import 1 Paper to Zotero",
      summary: "Import 3D-CAVLA into Generalizability",
      status: "applying",
      applyingProgress: "Downloading PDFs (0/1)…",
      items: [],
      createdAt: 1_000,
      updatedAt: 2_000,
    };

    const withMsg = appendNode(activeSession, {
      parentId: null,
      role: "assistant",
      text: "Ready to import.",
      now: 1_500,
    });
    const nodeWithProposal = {
      ...withMsg.node,
      proposals: [applyingProp],
    };
    const storeWithApplying: PaperChatStore = {
      ...baseStore,
      sessions: {
        [activeId]: {
          ...withMsg.session,
          nodes: {
            ...withMsg.session.nodes,
            [nodeWithProposal.id]: nodeWithProposal,
          },
        },
      },
    };

    // 1. sanitizeStoreForPersistence must downgrade transient "applying" -> "pending" and drop applyingProgress
    const sanitized = sanitizeStoreForPersistence(storeWithApplying);
    const savedProp = sanitized.sessions[activeId]?.nodes[nodeWithProposal.id]?.proposals?.[0];
    expect(savedProp?.status).toBe("pending");
    expect(savedProp?.applyingProgress).toBeUndefined();

    // 2. reconcileStoreProposals heals a stale on-disk "applying" card (e.g. from prior session/crash) back to "pending"
    const healed = reconcileStoreProposals(
      storeWithApplying,
      () => ({ live: undefined, inFlight: false }),
      5_000,
    );
    expect(healed.changed).toBe(true);
    expect(healed.needsPersist).toBe(true);
    const healedProp = healed.store.sessions[activeId]?.nodes[nodeWithProposal.id]?.proposals?.[0];
    expect(healedProp?.status).toBe("pending");
    expect(healedProp?.applyingProgress).toBeUndefined();

    // 3. reconcileStoreProposals overlays a finished "committed" result when user switched tabs during import
    const committedProp: ApprovalProposal = {
      ...applyingProp,
      status: "committed",
      applyingProgress: undefined,
      appliedCount: 1,
      updatedAt: 4_000,
    };
    const reconciled = reconcileStoreProposals(
      sanitized,
      (id) => (id === committedProp.id ? { live: committedProp, inFlight: false } : { inFlight: false }),
      5_000,
    );
    expect(reconciled.changed).toBe(true);
    expect(reconciled.needsPersist).toBe(true);
    const finalProp = reconciled.store.sessions[activeId]?.nodes[nodeWithProposal.id]?.proposals?.[0];
    expect(finalProp?.status).toBe("committed");
    expect(finalProp?.appliedCount).toBe(1);

    // 4. replaceProposalInStore updates matching proposal cleanly
    const undoneProp: ApprovalProposal = { ...committedProp, status: "undone", updatedAt: 6_000 };
    const replaced = replaceProposalInStore(reconciled.store, undoneProp, 6_000);
    expect(replaced.changed).toBe(true);
    expect(
      replaced.store.sessions[activeId]?.nodes[nodeWithProposal.id]?.proposals?.[0]?.status,
    ).toBe("undone");
  });

  it("never puts raw image blocks into assistant history turns (keeps user images, summarizes assistant generated images)", () => {
    let session = createEmptySession("paper", "Image Follow-up", 7000, "sess-img");
    session = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Redraw this schematic" },
        { type: "media_ref", assetId: "user-crop", mimeType: "image/png", caption: "User crop" },
      ],
      now: 7001,
    }).session;
    session = appendNode(session, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      parts: [
        { type: "markdown", text: "Here is the blueprint." },
        {
          type: "media_ref",
          assetId: "gen-blueprint",
          mimeType: "image/png",
          caption: "COSMO blueprint",
          model: "gemini-nano-banana-2.1",
          provider: "Google Gemini",
        },
      ],
      now: 7002,
    }).session;
    session = appendNode(session, {
      id: "u2",
      parentId: "a1",
      role: "user",
      text: "Now generate a simple SVG.",
      now: 7003,
    }).session;

    const history = buildLlmHistoryFromPath(getActivePath(session), (assetId) => ({
      mimeType: "image/png",
      dataBase64: assetId === "user-crop" ? "VVNFUg==" : "R0VO",
    }));

    expect(history[0]?.role).toBe("user");
    expect(history[0]?.parts).toContainEqual({
      type: "image",
      mimeType: "image/png",
      dataBase64: "VVNFUg==",
    });

    expect(history[1]?.role).toBe("assistant");
    expect(history[1]?.parts.some((p) => p.type === "image")).toBe(false);
    expect(history[1]?.parts).toContainEqual({
      type: "text",
      text: "[Generated image (Google Gemini · gemini-nano-banana-2.1): COSMO blueprint]",
    });
  });

  it("allows editing or clearing @ mentions and / skills or MCPs on a branched user message without mutating the original branch", () => {
    let session = createEmptySession("library", "Editable chips", 8000, "sess-chips");
    const u1 = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      text: "Compare these papers",
      attachedMentions: [
        {
          id: "item:P1",
          kind: "item",
          key: "P1",
          label: "Paper One",
          estimatedTokens: 1200,
        },
      ],
      attachedCommands: [
        {
          id: "skill:builtin-summarize",
          kind: "skill",
          trigger: "/summarize",
          label: "Summarize Paper",
          skillId: "builtin-summarize",
        },
      ],
      now: 8001,
    });
    session = u1.session;

    // 1. Replace mention and switch from skill to an external MCP server
    const editedSwap = editUserMessageAsBranch(session, "u1", "Check related GitHub repos", {
      attachedMentions: [
        {
          id: "item:P2",
          kind: "item",
          key: "P2",
          label: "Paper Two",
          estimatedTokens: 900,
        },
      ],
      attachedCommands: [
        {
          id: "mcp-server:srv-gh",
          kind: "mcp",
          trigger: "/github",
          label: "GitHub",
          serverId: "srv-gh",
          serverName: "GitHub",
        },
      ],
      now: 8002,
    });
    expect(editedSwap).not.toBeNull();
    expect(editedSwap!.newUserNode.attachedMentions?.map((m) => m.key)).toEqual(["P2"]);
    expect(editedSwap!.newUserNode.attachedCommands?.map((c) => c.serverId)).toEqual(["srv-gh"]);
    // Original sibling branch remains untouched
    expect(editedSwap!.session.nodes["u1"]?.attachedMentions?.map((m) => m.key)).toEqual(["P1"]);
    expect(editedSwap!.session.nodes["u1"]?.attachedCommands?.map((c) => c.trigger)).toEqual([
      "/summarize",
    ]);

    // 2. Explicitly clearing all @ mentions and / commands (empty arrays) removes them cleanly
    const editedClear = editUserMessageAsBranch(editedSwap!.session, "u1", "Plain question", {
      attachedMentions: [],
      attachedCommands: [],
      now: 8003,
    });
    expect(editedClear).not.toBeNull();
    expect(editedClear!.newUserNode.attachedMentions).toBeUndefined();
    expect(editedClear!.newUserNode.attachedCommands).toBeUndefined();
    expect(editedClear!.session.nodes["u1"]?.attachedMentions?.map((m) => m.key)).toEqual(["P1"]);

    // 3. Omitting attachedMentions/attachedCommands preserves original chips
    const editedPreserve = editUserMessageAsBranch(editedClear!.session, "u1", "Keep original", {
      now: 8004,
    });
    expect(editedPreserve!.newUserNode.attachedMentions?.map((m) => m.key)).toEqual(["P1"]);
    expect(editedPreserve!.newUserNode.attachedCommands?.map((c) => c.trigger)).toEqual([
      "/summarize",
    ]);
  });

  it("preserves full multimodal history across model switches (assistant-generated images, uploaded PDFs & text files, historical quotes, clarifications, settled tool outputs, and OpenAI opaque compaction fallback)", () => {
    let session = createEmptySession("paper", "Cross-Model Multimodal", 9000, "sess-mm");

    // Turn 1: User uploads an image + external PDF + external CSV + highlighted quote + @mention
    session = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Analyze the attached figure, PDF appendix, and CSV." },
        { type: "media_ref", assetId: "user-img-1", mimeType: "image/png", caption: "fig1.png" },
        {
          type: "file_ref",
          assetId: "ext-pdf-1",
          name: "appendix.pdf",
          mimeType: "application/pdf",
          kind: "pdf",
          byteSize: 4096,
        },
        {
          type: "file_ref",
          assetId: "ext-csv-1",
          name: "results.csv",
          mimeType: "text/csv",
          kind: "text",
          byteSize: 64,
          textContent: "model,acc\nCosmo,94.2",
        },
      ],
      attachedQuotes: [{ text: "Contrastive fusion improves accuracy by 8%.", pageNumber: 5 }],
      attachedMentions: [
        { id: "item:P_REF", kind: "item", key: "P_REF", label: "Cosmo (2022)", estimatedTokens: 400 },
      ],
      now: 9001,
    }).session;

    // Turn 1 Assistant (e.g. Gemini Image): generates a diagram + resolves clarification + commits MCP & Zotero import proposals
    session = appendNode(session, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      parts: [
        { type: "markdown", text: "Here is the generated architecture diagram and results." },
        {
          type: "media_ref",
          assetId: "gen-img-1",
          mimeType: "image/png",
          caption: "Fusion pipeline diagram",
          provider: "Google Gemini",
          model: "gemini-2.5-flash-image",
        },
      ],
      now: 9002,
    }).session;
    session.nodes["a1"]!.clarifications = [
      {
        id: "clar-1",
        requestId: "req-1",
        title: "Task details",
        questions: [
          {
            id: "q1",
            header: "Project",
            question: "Which project?",
            options: [{ id: "o1", label: "Research" }],
            multiSelect: false,
            allowOther: true,
          },
        ],
        status: "answered",
        answers: [{ questionId: "q1", selectedLabels: ["Research"] }],
        createdAt: 9002,
        updatedAt: 9002,
      },
    ];
    session.nodes["a1"]!.proposals = [
      {
        id: "prop-mcp-1",
        kind: "mcp_tool_call",
        title: "Run External MCP Tool: list_projects",
        summary: "TickTick list_projects",
        status: "committed",
        items: [],
        mcpToolCall: {
          serverId: "srv-tt",
          serverName: "TickTick",
          toolName: "list_projects",
          qualifiedName: "mcp_ticktick__list_projects",
          argumentsJson: "{}",
          parsedArguments: {},
          resultContent: '[{"id":"p1","name":"Research"}]',
        },
        createdAt: 9002,
        updatedAt: 9002,
      },
      {
        id: "prop-imp-1",
        kind: "import_paper",
        title: "Import 1 paper",
        summary: "MoViD",
        status: "committed",
        items: [],
        paperImports: [
          {
            id: "imp-1",
            title: "MoViD",
            authors: ["Xiaomin Ouyang"],
            collections: [],
            selected: true,
            importedItemKey: "ITEM_MOVID",
          },
        ],
        createdAt: 9002,
        updatedAt: 9002,
      },
    ];

    // OpenAI native encrypted compaction checkpoint with placeholder text only (unreadable on Claude/Gemini!)
    const compacted = appendCompactionCheckpoint(
      session,
      "a1",
      "Conversation context compacted natively via OpenAI `/v1/responses/compact` (encrypted server-side context state preserved for continuation).",
      {
        tokensBefore: 40_000,
        tokensAfter: 300,
        method: "native-openai",
        opaqueCompactionPayload: "enc_openai_only_blob",
        now: 9003,
      },
    );
    session = compacted.session;

    // Turn 2: User switches from OpenAI/Gemini to Claude and asks a follow-up inspecting the generated diagram + earlier files
    session = appendNode(session, {
      id: "u2",
      parentId: compacted.checkpointNode.id,
      role: "user",
      text: "Check the labels on the diagram you generated and compare with results.csv.",
      now: 9004,
    }).session;

    // Persistence round-trip preserves `file_ref` and tracks `ext-pdf-1` in referenced media IDs
    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "ITEM_MM",
      updatedAt: 9004,
      activeSessionId: "sess-mm",
      sessions: { "sess-mm": session },
    };
    const sanitized = sanitizeStoreForPersistence(store);
    const reparsed = parsePaperChatStore(JSON.parse(JSON.stringify(sanitized)), "ITEM_MM")!;
    expect(Array.from(collectReferencedMediaAssetIds(reparsed)).sort()).toEqual([
      "ext-csv-1",
      "ext-pdf-1",
      "gen-img-1",
      "user-img-1",
    ]);

    const resolver = (assetId: string) => {
      if (assetId === "user-img-1") return { mimeType: "image/png", dataBase64: "VVNFUl9JTUc=" };
      if (assetId === "gen-img-1") return { mimeType: "image/png", dataBase64: "R0VOX0lNRw==" };
      if (assetId === "ext-pdf-1") return { mimeType: "application/pdf", dataBase64: "JVBERi0xLjQ=" };
      return null;
    };

    // 1. Switching to a non-OpenAI model (`allowOpaqueCompaction: false`) bypasses OpenAI-only encrypted
    //    compaction and replays full multimodal history!
    const nonOpenAiHistory = buildLlmHistoryFromPath(
      getActivePath(reparsed.sessions["sess-mm"]!),
      resolver,
      { allowOpaqueCompaction: false },
    );
    expect(nonOpenAiHistory).toHaveLength(3); // u1, a1, u2 (opaque checkpoint skipped!)

    // Turn 1 user preserves historical quote, @mention, user image, PDF document, and CSV text content
    const u1Parts = nonOpenAiHistory[0]!.parts;
    expect(u1Parts).toContainEqual({ type: "image", mimeType: "image/png", dataBase64: "VVNFUl9JTUc=" });
    expect(u1Parts).toContainEqual({
      type: "pdf_document",
      filename: "appendix.pdf",
      title: "appendix.pdf",
      dataBase64: "JVBERi0xLjQ=",
      cacheControl: false,
    });
    expect(u1Parts.some((p) => p.type === "text" && p.text.includes("Cosmo,94.2"))).toBe(true);
    expect(u1Parts.some((p) => p.type === "text" && p.text.includes("Contrastive fusion"))).toBe(true);
    expect(u1Parts.some((p) => p.type === "text" && p.text.includes("@Cosmo (2022)"))).toBe(true);

    // Turn 1 assistant keeps text caption (no raw assistant image) + clarification answers + MCP output + imported itemKey
    const a1Parts = nonOpenAiHistory[1]!.parts;
    expect(a1Parts.some((p) => p.type === "image")).toBe(false);
    expect(a1Parts.some((p) => p.type === "text" && p.text.includes("Fusion pipeline diagram"))).toBe(true);
    expect(a1Parts.some((p) => p.type === "text" && p.text.includes("Project: Research"))).toBe(true);
    expect(a1Parts.some((p) => p.type === "text" && p.text.includes('[{"id":"p1","name":"Research"}]'))).toBe(true);
    expect(a1Parts.some((p) => p.type === "text" && p.text.includes("ITEM_MOVID"))).toBe(true);

    // Turn 2 user automatically carries over the assistant-generated diagram pixels so ANY vision model can see it!
    const u2Parts = nonOpenAiHistory[2]!.parts;
    expect(u2Parts).toContainEqual({ type: "image", mimeType: "image/png", dataBase64: "R0VOX0lNRw==" });
    expect(
      u2Parts.some((p) => p.type === "text" && p.text.includes("Visual reference — image generated")),
    ).toBe(true);

    // 2. Staying on OpenAI Responses (`allowOpaqueCompaction: true`) still uses native encrypted compaction cleanly
    const openAiHistory = buildLlmHistoryFromPath(
      getActivePath(reparsed.sessions["sess-mm"]!),
      resolver,
      { allowOpaqueCompaction: true },
    );
    expect(openAiHistory[0]?.parts.some((p) => p.type === "compaction")).toBe(true);
  });

  it("propagates session deletion tombstones across devices, computes orphaned media IDs, and allows newer post-delete offline edits to survive", () => {
    let sessA = createEmptySession("paper", "Session A", 1_000, "sess-a");
    sessA = appendNode(sessA, {
      id: "ua",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Keep this" },
        { type: "media_ref", assetId: "img-shared", mimeType: "image/png" },
        { type: "media_ref", assetId: "img-a-only", mimeType: "image/png" },
      ],
      now: 1_001,
    }).session;

    let sessB = createEmptySession("paper", "Session B", 1_000, "sess-b");
    sessB = appendNode(sessB, {
      id: "ub",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Delete this" },
        { type: "media_ref", assetId: "img-shared", mimeType: "image/png" },
        { type: "media_ref", assetId: "img-b-only", mimeType: "image/png" },
        {
          type: "file_ref",
          assetId: "pdf-b-only",
          name: "extra.pdf",
          mimeType: "application/pdf",
          kind: "pdf",
        },
      ],
      now: 1_002,
    }).session;

    const baseStore: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER_SYNC",
      updatedAt: 1_002,
      activeSessionId: "sess-b",
      sessions: { "sess-a": sessA, "sess-b": sessB },
    };

    // Device 1 deletes sess-b at t=2000
    const delResult = deleteSessionsFromStore(baseStore, {
      sessionId: "sess-b",
      defaultScope: "paper",
      now: 2_000,
    });
    expect(delResult.deletedIds).toEqual(["sess-b"]);
    // Shared asset stays referenced by sess-a; only sess-b-exclusive PNG + PDF are marked orphaned
    expect(Array.from(delResult.deletedMediaAssetIds).sort()).toEqual([
      "img-b-only",
      "pdf-b-only",
    ]);
    expect(delResult.store.deletedSessions?.["sess-b"]).toBe(2_000);
    expect(Object.keys(delResult.store.sessions)).toEqual(["sess-a"]);
    expect(delResult.store.activeSessionId).toBe("sess-a");

    // Persistence round-trip preserves deletedSessions tombstones (capped at 200 newest)
    const manyTombstones: Record<string, number> = {};
    for (let i = 0; i < 230; i += 1) {
      manyTombstones[`old-del-${i}`] = 100 + i;
    }
    const sanitizedCap = sanitizeStoreForPersistence({
      ...delResult.store,
      deletedSessions: { ...manyTombstones, "sess-b": 2_000 },
    });
    const reparsedCap = parsePaperChatStore(JSON.parse(JSON.stringify(sanitizedCap)), "PAPER_SYNC")!;
    expect(Object.keys(reparsedCap.deletedSessions ?? {})).toHaveLength(200);
    expect(reparsedCap.deletedSessions?.["sess-b"]).toBe(2_000);

    // Device 2 still has stale sess-b (activity at t=1002 < deletedAt 2000): merge MUST NOT resurrect sess-b!
    const mergedAfterDelete = mergePaperChatStores(baseStore, delResult.store);
    expect(Object.keys(mergedAfterDelete.sessions)).toEqual(["sess-a"]);
    expect(mergedAfterDelete.deletedSessions?.["sess-b"]).toBe(2_000);

    // Reverse argument order produces the exact same non-resurrection result
    const mergedReverse = mergePaperChatStores(delResult.store, baseStore);
    expect(Object.keys(mergedReverse.sessions)).toEqual(["sess-a"]);
    expect(mergedReverse.deletedSessions?.["sess-b"]).toBe(2_000);

    // If Device 2 edited sess-b offline AFTER t=2000 (at t=3000), newer edit survives the older delete
    const editedSessB = appendNode(sessB, {
      id: "ub2",
      parentId: "ub",
      role: "user",
      text: "Newer offline message on Device 2",
      now: 3_000,
    }).session;
    const device2Newer: PaperChatStore = {
      ...baseStore,
      updatedAt: 3_000,
      sessions: { "sess-a": sessA, "sess-b": editedSessB },
    };
    const mergedNewerEdit = mergePaperChatStores(delResult.store, device2Newer);
    expect(Object.keys(mergedNewerEdit.sessions).sort()).toEqual(["sess-a", "sess-b"]);
    expect(mergedNewerEdit.sessions["sess-b"]?.nodes["ub2"]).toBeDefined();

    // Clear all records tombstones for every session and returns all referenced assets
    const clearAll = deleteSessionsFromStore(baseStore, {
      deleteAll: true,
      defaultScope: "paper",
      now: 4_000,
    });
    expect(clearAll.deletedIds.sort()).toEqual(["sess-a", "sess-b"]);
    expect(Array.from(clearAll.deletedMediaAssetIds).sort()).toEqual([
      "img-a-only",
      "img-b-only",
      "img-shared",
      "pdf-b-only",
    ]);
    expect(clearAll.store.deletedSessions).toEqual({ "sess-a": 4_000, "sess-b": 4_000 });
  });

  it("merges explicit session renames via titleUpdatedAt, preserves settled proposals/clarifications, and drops redundant blank placeholders", () => {
    let baseSess = createEmptySession("paper", "New chat", 1_000, "sess-1");
    baseSess = appendNode(baseSess, {
      id: "u1",
      parentId: null,
      role: "user",
      text: "Initial question",
      now: 1_001,
    }).session;
    baseSess = appendNode(baseSess, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      text: "Initial answer",
      now: 1_002,
    }).session;
    baseSess.nodes["a1"]!.proposals = [
      {
        id: "p1",
        kind: "create_annotations",
        title: "Add highlight",
        summary: "Highlight claim",
        status: "pending",
        items: [],
        createdAt: 1_002,
        updatedAt: 1_002,
      },
    ];
    baseSess.nodes["a1"]!.clarifications = [
      {
        id: "c1",
        requestId: "r1",
        title: "Clarify scope",
        questions: [],
        status: "pending",
        answers: [],
        createdAt: 1_002,
        updatedAt: 1_002,
      },
    ];

    const baseStore: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER_RENAME",
      updatedAt: 1_002,
      activeSessionId: "sess-1",
      sessions: { "sess-1": baseSess },
    };

    // Device A explicitly renames session at t=2000 and commits the proposal + answers clarification
    let deviceA = renameSessionInStore(baseStore, "sess-1", "Key Methods & Ablation", 2_000);
    expect(deviceA.sessions["sess-1"]?.titleUpdatedAt).toBe(2_000);
    // Original chronological updatedAt is untouched by rename alone
    expect(deviceA.sessions["sess-1"]?.updatedAt).toBe(1_002);
    deviceA = {
      ...deviceA,
      sessions: {
        ...deviceA.sessions,
        "sess-1": {
          ...deviceA.sessions["sess-1"]!,
          nodes: {
            ...deviceA.sessions["sess-1"]!.nodes,
            a1: {
              ...deviceA.sessions["sess-1"]!.nodes["a1"]!,
              proposals: [
                {
                  ...baseSess.nodes["a1"]!.proposals![0]!,
                  status: "committed",
                  updatedAt: 2_100,
                },
              ],
              clarifications: [
                {
                  ...baseSess.nodes["a1"]!.clarifications![0]!,
                  status: "answered",
                  answers: [{ questionId: "q1", selectedLabels: ["Yes"] }],
                  updatedAt: 2_100,
                },
              ],
              updatedAt: 2_100,
            },
          },
        },
      },
    };

    // Device B adds a new message at t=3000 WITHOUT renaming (still has auto title "Initial question")
    // and also has a blank "New chat" placeholder session created on startup
    const deviceBSess = appendNode(baseSess, {
      id: "u2",
      parentId: "a1",
      role: "user",
      text: "Follow-up on Device B",
      now: 3_000,
    }).session;
    const blankPlaceholder = createEmptySession("paper", "New chat", 2_500, "sess-blank");
    const deviceB: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER_RENAME",
      updatedAt: 3_000,
      activeSessionId: "sess-1",
      sessions: {
        "sess-1": deviceBSess,
        "sess-blank": blankPlaceholder,
      },
    };

    // Merge: Device A's explicit rename wins even though Device B has newer message updatedAt!
    const merged = mergePaperChatStores(deviceA, deviceB);
    expect(merged.sessions["sess-1"]?.title).toBe("Key Methods & Ablation");
    expect(merged.sessions["sess-1"]?.titleUpdatedAt).toBe(2_000);
    // Settled proposal and answered clarification survive even when merged against stale pending ones!
    expect(merged.sessions["sess-1"]?.nodes["a1"]?.proposals?.[0]?.status).toBe("committed");
    expect(merged.sessions["sess-1"]?.nodes["a1"]?.clarifications?.[0]?.status).toBe("answered");
    // Device B's new follow-up node is also preserved!
    expect(merged.sessions["sess-1"]?.nodes["u2"]).toBeDefined();
    // Redundant blank "New chat" placeholder is stripped!
    expect(Object.keys(merged.sessions)).toEqual(["sess-1"]);

    // Persistence round-trip preserves titleUpdatedAt
    const reparsed = parsePaperChatStore(
      JSON.parse(JSON.stringify(sanitizeStoreForPersistence(merged))),
      "PAPER_RENAME",
    )!;
    expect(reparsed.sessions["sess-1"]?.titleUpdatedAt).toBe(2_000);
  });

  it("persists file_ref metadata and capped codeExecution outputs cleanly and formats binary/assistant files for LLM history", () => {
    let session = createEmptySession("paper", "Code Exec Files", 9_000, "sess-code");
    session = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Compute stats from dataset.csv and export workbook" },
        {
          type: "file_ref",
          assetId: "file-in-1",
          name: "dataset.csv",
          mimeType: "text/csv",
          kind: "text",
          byteSize: 12,
          textContent: "x,y\n1,2\n",
          source: "user",
        },
      ],
      now: 9_001,
    }).session;
    session = appendNode(session, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      parts: [
        { type: "markdown", text: "Exported results.xlsx." },
        {
          type: "file_ref",
          assetId: "file-out-1",
          name: "results.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          kind: "binary",
          byteSize: 4096,
          provider: "OpenAI",
          model: "gpt-6.2-sol",
          source: "assistant",
        },
      ],
      now: 9_002,
    }).session;
    session.nodes["a1"]!.toolActivities = [
      {
        id: "ci-1",
        name: "Code Execution",
        status: "done",
        codeExecution: {
          language: "python",
          code: "x = 1\n".repeat(10_000),
          stdout: "ok\n".repeat(10_000),
          stderr: "warn\n".repeat(5_000),
          exitCode: 0,
        },
      },
    ];
    session.nodes["a1"]!.ephemeralFiles = [
      {
        name: "temp.bin",
        mimeType: "application/octet-stream",
        kind: "binary",
        dataBase64: "AAAA",
        byteSize: 3,
      },
    ];

    const store: PaperChatStore = {
      schemaVersion: 1,
      paperItemKey: "PAPER_CODE",
      updatedAt: 9_002,
      activeSessionId: "sess-code",
      sessions: { "sess-code": session },
    };

    const sanitized = sanitizeStoreForPersistence(store);
    const persistedNode = sanitized.sessions["sess-code"]!.nodes["a1"]!;
    expect(persistedNode.ephemeralFiles).toBeUndefined();
    expect(persistedNode.toolActivities?.[0]?.codeExecution?.code?.length).toBeLessThanOrEqual(24_000);
    expect(persistedNode.toolActivities?.[0]?.codeExecution?.stdout?.length).toBeLessThanOrEqual(24_000);
    expect(persistedNode.toolActivities?.[0]?.codeExecution?.stderr?.length).toBeLessThanOrEqual(12_000);
    expect(persistedNode.parts[1]).toMatchObject({
      type: "file_ref",
      assetId: "file-out-1",
      name: "results.xlsx",
      kind: "binary",
      provider: "OpenAI",
      model: "gpt-6.2-sol",
      source: "assistant",
    });

    const referencedIds = Array.from(collectReferencedMediaAssetIds(sanitized)).sort();
    expect(referencedIds).toEqual(["file-in-1", "file-out-1"]);

    const history = buildLlmHistoryFromPath(getActivePath(sanitized.sessions["sess-code"]!));
    expect(
      history[0]?.parts.some((p) => p.type === "text" && p.text.includes("dataset.csv")),
    ).toBe(true);
    expect(
      history[1]?.parts.some(
        (p) => p.type === "text" && p.text.includes("Generated file: results.xlsx"),
      ),
    ).toBe(true);

    // Verify reasoningTokens, errorCode/errorAction, pdf_crop_ref merge, toolActivities merge, and extension resolution
    expect(resolveChatMediaExt("image/png", "Figure 1.2")).toBe("png");
    expect(resolveChatMediaExt("application/octet-stream", "metrics.parquet")).toBe("parquet");
    expect(resolveChatMediaExt("text/x-bibtex", "refs.bib")).toBe("bib");

    const nA = sanitized.sessions["sess-code"]!.nodes["a1"]!;
    nA.usage = { inputTokens: 500, outputTokens: 200, reasoningTokens: 1200, estimatedCostUsd: 0.01 };
    nA.error = "Rate limit";
    nA.errorCode = "rate_limit";
    nA.errorAction = "retry";
    const reparsedFull = parsePaperChatStore(
      JSON.parse(JSON.stringify(sanitizeStoreForPersistence(sanitized))),
      "PAPER_CODE",
    )!;
    const reparsedA = reparsedFull.sessions["sess-code"]!.nodes["a1"]!;
    expect(reparsedA.usage?.reasoningTokens).toBe(1200);
    expect(reparsedA.errorCode).toBe("rate_limit");
    expect(reparsedA.errorAction).toBe("retry");

    // Cross-device merge preserves pdf_crop_ref and merges codeExecution toolActivities
    const localWithCrop: PaperChatStore = JSON.parse(JSON.stringify(reparsedFull));
    const remoteWithCrop: PaperChatStore = JSON.parse(JSON.stringify(reparsedFull));
    localWithCrop.sessions["sess-code"]!.nodes["u1"]!.parts.push({
      type: "pdf_crop_ref",
      attachmentKey: "ATT_PDF",
      pageIndex: 2,
      rect: [10, 20, 100, 200],
      caption: "Figure 3",
    });
    remoteWithCrop.sessions["sess-code"]!.nodes["u1"]!.updatedAt = 9_500;
    remoteWithCrop.sessions["sess-code"]!.nodes["a1"]!.toolActivities = [
      { id: "ci-1", name: "Code Execution", status: "done", codeExecution: { stderr: "minor warn" } },
    ];
    remoteWithCrop.sessions["sess-code"]!.nodes["a1"]!.updatedAt = 9_500;
    const mergedBoth = mergePaperChatStores(localWithCrop, remoteWithCrop);
    expect(
      mergedBoth.sessions["sess-code"]!.nodes["u1"]!.parts.some((p) => p.type === "pdf_crop_ref"),
    ).toBe(true);
    expect(mergedBoth.sessions["sess-code"]!.nodes["a1"]!.toolActivities?.[0]?.codeExecution).toMatchObject({
      language: "python",
      stderr: "minor warn",
      exitCode: 0,
    });
  });
});
