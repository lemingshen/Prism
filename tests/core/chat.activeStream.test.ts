import { describe, expect, it } from "vitest";
import {
  applyCompletedStreamToStore,
  applyFailedStreamToStore,
  computeActiveStreamElapsedMs,
  overlayActiveStreamOnStore,
  toActiveStreamSnapshot,
  upsertToolActivity,
  type ActiveStreamState,
} from "../../src/core/chat/activeStream";
import { appendNode, createEmptyStore, getNodeMarkdownText } from "../../src/core/chat/tree";

describe("Background active stream persistence and re-attachment", () => {
  function setupStoreWithPendingTurn() {
    const base = createEmptyStore("PAPER_A", "paper", 100);
    const session = base.sessions[base.activeSessionId!]!;
    const u = appendNode(session, {
      parentId: null,
      role: "user",
      text: "Analyze this paper's methodology",
      now: 101,
    });
    const a = appendNode(u.session, {
      parentId: u.node.id,
      role: "assistant",
      text: "",
      model: "claude-sonnet-5-5",
      reasoningEffort: "max",
      now: 102,
    });
    const store = {
      ...base,
      updatedAt: 102,
      sessions: { [a.session.id]: a.session },
    };
    return { store, sessionId: a.session.id, assistantNodeId: a.node.id };
  }

  it("overlays live background reasoning, tools, and elapsed timing when switching back mid-stream", () => {
    const { store, sessionId, assistantNodeId } = setupStoreWithPendingTurn();

    const activeRun: ActiveStreamState = {
      requestId: "req-1",
      storeKey: "PAPER_A",
      sessionId,
      assistantNodeId,
      scope: "paper",
      model: "claude-sonnet-5-5",
      reasoningEffort: "max",
      text: "Preliminary methodology findings...",
      reasoning: "Step 1: reading pages 1-6.\n\nStep 2: verifying ablations.",
      isReasoningActive: true,
      accumulatedReasoningMs: 14_200,
      activeReasoningSegmentStartAt: 10_000,
      toolActivities: upsertToolActivity(
        [{ id: "srv-1", name: "Web Search", status: "running" }],
        { id: "srv-result", name: "Web Search", status: "done", summary: "3 sources" },
      ),
      proposals: [],
      ephemeralImages: [],
      ephemeralAudios: [],
    };

    const hydrated = overlayActiveStreamOnStore(store, activeRun, 15_000);
    const node = hydrated.sessions[sessionId]!.nodes[assistantNodeId]!;

    expect(getNodeMarkdownText(node)).toBe("Preliminary methodology findings...");
    expect(node.reasoning).toContain("Step 2: verifying ablations.");
    expect(node.toolActivities).toEqual([
      { id: "srv-1", name: "Web Search", status: "done", summary: "3 sources" },
    ]);

    const snapshot = toActiveStreamSnapshot(activeRun);
    expect(computeActiveStreamElapsedMs(snapshot, 15_000)).toBe(19_200);
  });

  it("persists completed background stream output onto the paper store even while user is viewing another tab", () => {
    const { store, sessionId, assistantNodeId } = setupStoreWithPendingTurn();

    const activeRun: ActiveStreamState = {
      requestId: "req-2",
      storeKey: "PAPER_A",
      sessionId,
      assistantNodeId,
      scope: "paper",
      model: "claude-sonnet-5-5",
      reasoningEffort: "max",
      text: "Draft",
      reasoning: "Deep reasoning trace",
      isReasoningActive: false,
      accumulatedReasoningMs: 95_000,
      activeReasoningSegmentStartAt: null,
      toolActivities: [
        { id: "t-1", name: "read_paper_pages", status: "done" },
        { id: "t-2", name: "Web Search", status: "running" },
      ],
      proposals: [],
      ephemeralImages: [],
      ephemeralAudios: [],
    };

    const completed = applyCompletedStreamToStore(
      store,
      activeRun,
      {
        finalText: "Final 15-paragraph methodology analysis.",
        model: "claude-sonnet-5-5",
        reasoningDurationMs: 95_400,
        usage: { inputTokens: 12_000, outputTokens: 3_200 },
      },
      200_000,
    );

    expect(completed).not.toBeNull();
    const node = completed!.sessions[sessionId]!.nodes[assistantNodeId]!;
    expect(getNodeMarkdownText(node)).toBe("Final 15-paragraph methodology analysis.");
    expect(node.reasoning).toBe("Deep reasoning trace");
    expect(node.reasoningDurationMs).toBe(95_400);
    expect(node.toolActivities).toEqual([
      { id: "t-1", name: "read_paper_pages", status: "done" },
      { id: "t-2", name: "Web Search", status: "done" },
    ]);
  });

  it("persists background stream errors cleanly and marks running tools as errored", () => {
    const { store, sessionId, assistantNodeId } = setupStoreWithPendingTurn();
    const activeRun: ActiveStreamState = {
      requestId: "req-3",
      storeKey: "PAPER_A",
      sessionId,
      assistantNodeId,
      scope: "paper",
      model: "claude-sonnet-5-5",
      text: "Partial",
      reasoning: "Some thought",
      isReasoningActive: false,
      accumulatedReasoningMs: 5_000,
      activeReasoningSegmentStartAt: null,
      toolActivities: [{ id: "t-1", name: "read_paper_pages", status: "running" }],
      proposals: [],
      ephemeralImages: [],
      ephemeralAudios: [],
    };

    const failed = applyFailedStreamToStore(store, activeRun, {
      error: "Rate limit exceeded",
      code: "rate_limit",
      action: "retry",
    });

    expect(failed).not.toBeNull();
    const node = failed!.sessions[sessionId]!.nodes[assistantNodeId]!;
    expect(node.error).toBe("Rate limit exceeded");
    expect(node.errorCode).toBe("rate_limit");
    expect(node.toolActivities?.[0]?.status).toBe("error");
  });
});
