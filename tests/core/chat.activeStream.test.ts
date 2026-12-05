import { describe, expect, it } from "vitest";
import {
  applyCompletedStreamToStore,
  applyFailedStreamToStore,
  computeActiveStreamElapsedMs,
  materializeEphemeralMediaOnStore,
  overlayActiveStreamOnStore,
  toActiveStreamSnapshot,
  upsertToolActivity,
  type ActiveStreamState,
} from "../../src/core/chat/activeStream";
import {
  appendNode,
  createEmptyStore,
  getNodeMarkdownText,
  mergePaperChatStores,
  preserveExistingMediaRefsInStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";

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
    expect(node.reasoningDurationMs).toBe(5_000);
    expect(node.toolActivities?.[0]?.status).toBe("error");
  });

  it("materializes generated images with stable assetId & model attribution without race-condition loss or duplication", () => {
    const { store, sessionId, assistantNodeId } = setupStoreWithPendingTurn();
    const imgPayload = {
      assetId: "img-fixed123456",
      mimeType: "image/png",
      dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      caption: "Pipeline Architecture",
      provider: "OpenAI",
      model: "gpt-image-1.5",
    };

    const activeRun: ActiveStreamState = {
      requestId: "req-img-1",
      storeKey: "PAPER_A",
      sessionId,
      assistantNodeId,
      scope: "paper",
      model: "claude-sonnet-5-5",
      text: "Here is the pipeline diagram.",
      reasoning: "",
      isReasoningActive: false,
      accumulatedReasoningMs: 0,
      activeReasoningSegmentStartAt: null,
      toolActivities: [
        { id: "call-1", name: "generate_image", status: "done", summary: "OpenAI · gpt-image-1.5" },
      ],
      proposals: [],
      ephemeralImages: [imgPayload],
      ephemeralAudios: [],
    };

    // 1. UI completes stream and materializes ephemeral image into media_ref + pendingMedia
    const completed = applyCompletedStreamToStore(store, activeRun, {
      finalText: "Here is the pipeline diagram.",
      model: "claude-sonnet-5-5",
    })!;
    const uiMat = materializeEphemeralMediaOnStore(completed);
    expect(uiMat.mutated).toBe(true);
    expect(uiMat.pendingMedia).toHaveLength(1);
    expect(uiMat.pendingMedia[0]?.assetId).toBe("img-fixed123456");
    expect(uiMat.pendingMedia[0]?.model).toBe("gpt-image-1.5");
    expect(uiMat.pendingMedia[0]?.provider).toBe("OpenAI");

    // 2. Host background save runs right after UI already saved (must NOT duplicate or drop media_ref)
    const hostCompleted = applyCompletedStreamToStore(uiMat.store, activeRun, {
      finalText: "Here is the pipeline diagram.",
      model: "claude-sonnet-5-5",
    })!;
    const hostMat = materializeEphemeralMediaOnStore(hostCompleted);
    const sanitized = sanitizeStoreForPersistence(hostMat.store, { stripMediaBinaryMeta: true });
    const finalNode = sanitized.sessions[sessionId]!.nodes[assistantNodeId]!;

    const mediaRefs = finalNode.parts.filter((p) => p.type === "media_ref");
    expect(mediaRefs).toHaveLength(1);
    expect(mediaRefs[0]).toMatchObject({
      type: "media_ref",
      assetId: "img-fixed123456",
      mimeType: "image/png",
      caption: "Pipeline Architecture",
      provider: "OpenAI",
      model: "gpt-image-1.5",
    });
    expect(finalNode.ephemeralImages).toBeUndefined();

    // 3. Even if a stale snapshot without media_ref arrives concurrently, preserveExistingMediaRefsInStore
    //    and mergePaperChatStores both retain the media_ref safely
    const preserved = preserveExistingMediaRefsInStore(store, sanitized);
    expect(
      preserved.sessions[sessionId]!.nodes[assistantNodeId]!.parts.filter(
        (p) => p.type === "media_ref",
      ),
    ).toHaveLength(1);

    const merged = mergePaperChatStores(
      { ...store, updatedAt: sanitized.updatedAt + 10 },
      sanitized,
    );
    expect(
      merged.sessions[sessionId]!.nodes[assistantNodeId]!.parts.filter(
        (p) => p.type === "media_ref",
      ),
    ).toHaveLength(1);
  });

  it("merges codeExecution details in toolActivities and materializes ephemeralFiles into synced file_ref parts without duplication", () => {
    const { store, sessionId, assistantNodeId } = setupStoreWithPendingTurn();

    let activities = upsertToolActivity([], {
      id: "ci-1",
      name: "Code Execution",
      status: "running",
      codeExecution: { language: "python", code: "print(42)" },
    });
    activities = upsertToolActivity(activities, {
      id: "ci-1",
      name: "Code Execution",
      status: "done",
      codeExecution: { stdout: "42\n", exitCode: 0 },
    });
    expect(activities).toEqual([
      {
        id: "ci-1",
        name: "Code Execution",
        status: "done",
        codeExecution: {
          language: "python",
          code: "print(42)",
          stdout: "42\n",
          exitCode: 0,
        },
      },
    ]);

    const csvFile = {
      assetId: "file-csv-1",
      name: "summary.csv",
      mimeType: "text/csv",
      kind: "text" as const,
      dataBase64: "YSxiCjEsMgo=",
      byteSize: 8,
      textContent: "a,b\n1,2\n",
      provider: "OpenAI",
      model: "gpt-6.2-sol",
    };
    const xlsxFile = {
      assetId: "file-xlsx-2",
      name: "results.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      kind: "binary" as const,
      dataBase64: "UEsDBAoAAAAAA",
      byteSize: 10,
      provider: "OpenAI",
      model: "gpt-6.2-sol",
    };

    const activeRun: ActiveStreamState = {
      requestId: "req-file-1",
      storeKey: "PAPER_A",
      sessionId,
      assistantNodeId,
      scope: "paper",
      model: "gpt-6.2-sol",
      text: "Exported summary.csv and results.xlsx.",
      reasoning: "",
      isReasoningActive: false,
      accumulatedReasoningMs: 0,
      activeReasoningSegmentStartAt: null,
      toolActivities: activities,
      proposals: [],
      ephemeralImages: [],
      ephemeralFiles: [csvFile, xlsxFile],
      ephemeralAudios: [],
    };

    const overlaid = overlayActiveStreamOnStore(store, activeRun, 5_000);
    expect(overlaid.sessions[sessionId]!.nodes[assistantNodeId]!.ephemeralFiles).toHaveLength(2);

    const completed = applyCompletedStreamToStore(store, activeRun, {
      finalText: "Exported summary.csv and results.xlsx.",
      model: "gpt-6.2-sol",
    })!;
    const mat1 = materializeEphemeralMediaOnStore(completed);
    expect(mat1.mutated).toBe(true);
    expect(mat1.pendingMedia).toHaveLength(2);
    expect(mat1.newDataUrls["file-csv-1"]).toBe("data:text/csv;base64,YSxiCjEsMgo=");
    expect(mat1.newDataUrls["file-xlsx-2"]).toBe(
      "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,UEsDBAoAAAAAA",
    );

    // Second pass after host background save must not duplicate file_ref entries
    const completed2 = applyCompletedStreamToStore(mat1.store, activeRun, {
      finalText: "Exported summary.csv and results.xlsx.",
      model: "gpt-6.2-sol",
    })!;
    const mat2 = materializeEphemeralMediaOnStore(completed2);
    const sanitized = sanitizeStoreForPersistence(mat2.store, { stripMediaBinaryMeta: true });
    const finalNode = sanitized.sessions[sessionId]!.nodes[assistantNodeId]!;

    expect(finalNode.ephemeralFiles).toBeUndefined();
    const fileRefs = finalNode.parts.filter((p) => p.type === "file_ref");
    expect(fileRefs).toHaveLength(2);
    expect(fileRefs[0]).toMatchObject({
      type: "file_ref",
      assetId: "file-csv-1",
      name: "summary.csv",
      mimeType: "text/csv",
      kind: "text",
      textContent: "a,b\n1,2\n",
      provider: "OpenAI",
      model: "gpt-6.2-sol",
      source: "assistant",
    });
    expect(fileRefs[1]).toMatchObject({
      type: "file_ref",
      assetId: "file-xlsx-2",
      name: "results.xlsx",
      kind: "binary",
      source: "assistant",
    });
  });
});
