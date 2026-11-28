import { describe, expect, it } from "vitest";
import {
  canAutoDrainSessionQueue,
  clearSessionQueue,
  clearStoreQueues,
  DEFAULT_SEND_WHILE_STREAMING_MODE,
  dequeueNextSessionMessage,
  enqueueSessionMessage,
  getSessionQueue,
  moveQueuedMessageUp,
  pauseSessionQueue,
  removeQueuedMessage,
  resumeSessionQueue,
  sanitizeSendWhileStreamingMode,
  summarizeQueuedAttachments,
  type ChatMessageQueuesMap,
  type QueuedChatMessage,
} from "../../src/core/chat/messageQueue";
import { buildSecretFreeSettingsBackup, parseSettingsBackup } from "../../src/core/settingsBackup";
import { buildSettingsSearchCatalog, searchSettings } from "../../src/core/settingsSearch";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";

function makeQueuedMessage(overrides: Partial<QueuedChatMessage> = {}): QueuedChatMessage {
  return {
    id: overrides.id ?? "q-1",
    storeKey: overrides.storeKey ?? "PAPER_A",
    sessionId: overrides.sessionId ?? "sess-1",
    rawText: overrides.rawText ?? "Follow-up question",
    displayText: overrides.displayText ?? "Follow-up question",
    quotes: overrides.quotes ?? [],
    selections: overrides.selections ?? [],
    mentions: overrides.mentions ?? [],
    slashCommands: overrides.slashCommands ?? [],
    attachedCommands: overrides.attachedCommands ?? [],
    images: overrides.images ?? [],
    files: overrides.files ?? [],
    createdAt: overrides.createdAt ?? 1_700_000_000_000,
  };
}

describe("messageQueue core engine", () => {
  it("defaults send-while-streaming mode to queue and sanitizes unknown values", () => {
    expect(DEFAULT_SEND_WHILE_STREAMING_MODE).toBe("queue");
    expect(sanitizeSendWhileStreamingMode(undefined)).toBe("queue");
    expect(sanitizeSendWhileStreamingMode("")).toBe("queue");
    expect(sanitizeSendWhileStreamingMode("invalid")).toBe("queue");
    expect(sanitizeSendWhileStreamingMode("queue")).toBe("queue");
    expect(sanitizeSendWhileStreamingMode("send_now")).toBe("send_now");
  });

  it("enqueues and dequeues messages in FIFO order scoped per store and session", () => {
    let queues: ChatMessageQueuesMap = {};
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "q-1", rawText: "First" }));
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "q-2", rawText: "Second" }));
    queues = enqueueSessionMessage(
      queues,
      makeQueuedMessage({ id: "q-other", storeKey: "PAPER_B", sessionId: "sess-9", rawText: "Other" }),
    );

    expect(getSessionQueue(queues, "PAPER_A", "sess-1").items.map((m) => m.id)).toEqual([
      "q-1",
      "q-2",
    ]);
    expect(getSessionQueue(queues, "PAPER_B", "sess-9").items.map((m) => m.id)).toEqual([
      "q-other",
    ]);

    const firstOut = dequeueNextSessionMessage(queues, "PAPER_A", "sess-1");
    expect(firstOut.item?.id).toBe("q-1");
    expect(getSessionQueue(firstOut.nextQueues, "PAPER_A", "sess-1").items.map((m) => m.id)).toEqual([
      "q-2",
    ]);

    const secondOut = dequeueNextSessionMessage(firstOut.nextQueues, "PAPER_A", "sess-1");
    expect(secondOut.item?.id).toBe("q-2");
    expect(getSessionQueue(secondOut.nextQueues, "PAPER_A", "sess-1").items).toEqual([]);
    // Unrelated paper queue stays intact
    expect(getSessionQueue(secondOut.nextQueues, "PAPER_B", "sess-9").items.map((m) => m.id)).toEqual([
      "q-other",
    ]);
  });

  it("supports removing, moving up, and clearing queued items cleanly", () => {
    let queues: ChatMessageQueuesMap = {};
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "q-1" }));
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "q-2" }));
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "q-3" }));

    queues = moveQueuedMessageUp(queues, "PAPER_A", "sess-1", "q-3");
    expect(getSessionQueue(queues, "PAPER_A", "sess-1").items.map((m) => m.id)).toEqual([
      "q-1",
      "q-3",
      "q-2",
    ]);

    // Moving index 0 up is a no-op
    const unchanged = moveQueuedMessageUp(queues, "PAPER_A", "sess-1", "q-1");
    expect(unchanged).toBe(queues);

    const { removed, nextQueues } = removeQueuedMessage(queues, "PAPER_A", "sess-1", "q-3");
    expect(removed?.id).toBe("q-3");
    expect(getSessionQueue(nextQueues, "PAPER_A", "sess-1").items.map((m) => m.id)).toEqual([
      "q-1",
      "q-2",
    ]);

    const cleared = clearSessionQueue(nextQueues, "PAPER_A", "sess-1");
    expect(getSessionQueue(cleared, "PAPER_A", "sess-1").items).toEqual([]);
  });

  it("clears all session queues belonging to a store without affecting other stores", () => {
    let queues: ChatMessageQueuesMap = {};
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "a1", storeKey: "PAPER_A", sessionId: "s1" }));
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "a2", storeKey: "PAPER_A", sessionId: "s2" }));
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "b1", storeKey: "PAPER_B", sessionId: "s1" }));

    const next = clearStoreQueues(queues, "PAPER_A");
    expect(getSessionQueue(next, "PAPER_A", "s1").items).toEqual([]);
    expect(getSessionQueue(next, "PAPER_A", "s2").items).toEqual([]);
    expect(getSessionQueue(next, "PAPER_B", "s1").items.map((m) => m.id)).toEqual(["b1"]);
  });

  it("pauses on stop/error/privacy and gates auto-drain appropriately", () => {
    let queues: ChatMessageQueuesMap = {};
    queues = enqueueSessionMessage(queues, makeQueuedMessage({ id: "q-1" }));

    expect(
      canAutoDrainSessionQueue({
        queueState: getSessionQueue(queues, "PAPER_A", "sess-1"),
        isStreaming: true,
        isCompacting: false,
        storeReady: true,
        hasActiveProvider: true,
        hasActiveSession: true,
      }),
    ).toBe(false);

    expect(
      canAutoDrainSessionQueue({
        queueState: getSessionQueue(queues, "PAPER_A", "sess-1"),
        isStreaming: false,
        isCompacting: false,
        storeReady: true,
        hasActiveProvider: true,
        hasActiveSession: true,
        shouldDeferForAutoCompact: true,
      }),
    ).toBe(false);

    expect(
      canAutoDrainSessionQueue({
        queueState: getSessionQueue(queues, "PAPER_A", "sess-1"),
        isStreaming: false,
        isCompacting: false,
        storeReady: true,
        hasActiveProvider: true,
        hasActiveSession: true,
      }),
    ).toBe(true);

    const paused = pauseSessionQueue(queues, "PAPER_A", "sess-1", "stopped");
    expect(getSessionQueue(paused, "PAPER_A", "sess-1").pausedReason).toBe("stopped");
    expect(
      canAutoDrainSessionQueue({
        queueState: getSessionQueue(paused, "PAPER_A", "sess-1"),
        isStreaming: false,
        isCompacting: false,
        storeReady: true,
        hasActiveProvider: true,
        hasActiveSession: true,
      }),
    ).toBe(false);

    const resumed = resumeSessionQueue(paused, "PAPER_A", "sess-1");
    expect(getSessionQueue(resumed, "PAPER_A", "sess-1").pausedReason).toBeNull();
    expect(
      canAutoDrainSessionQueue({
        queueState: getSessionQueue(resumed, "PAPER_A", "sess-1"),
        isStreaming: false,
        isCompacting: false,
        storeReady: true,
        hasActiveProvider: true,
        hasActiveSession: true,
      }),
    ).toBe(true);
  });

  it("summarizes queued attachment metadata accurately", () => {
    const item = makeQueuedMessage({
      quotes: [{ text: "Quote A", pageNumber: 3 }],
      mentions: [
        { id: "m1", kind: "item", key: "ITEM1", label: "Paper 1", estimatedTokens: 400 },
        { id: "m2", kind: "note", key: "NOTE1", label: "Note 1", estimatedTokens: 120 },
      ],
      attachedCommands: [
        { id: "cmd1", kind: "skill", trigger: "/critique", label: "Critique" },
      ],
      images: [
        {
          id: "img-1",
          mimeType: "image/png",
          dataBase64: "AAAA",
          dataUrl: "data:image/png;base64,AAAA",
          name: "fig1.png",
          byteSize: 128,
        },
      ],
      files: [
        {
          id: "file-1",
          name: "notes.md",
          mimeType: "text/markdown",
          kind: "text",
          byteSize: 256,
          estimatedTokens: 64,
          textContent: "# Hi",
        },
      ],
    });

    expect(summarizeQueuedAttachments(item)).toEqual({
      quotesCount: 1,
      mentionsCount: 2,
      commandsCount: 1,
      imagesCount: 1,
      filesCount: 1,
      totalCount: 6,
    });
  });

  it("preserves sendWhileStreamingMode in settings backup & finds it in settings search", () => {
    const backup = buildSecretFreeSettingsBackup({
      version: "1.1.0",
      providers: [],
      activeProviderId: null,
      taskRouting: {},
      effortByProvider: {},
      preferences: {
        storageMode: "attachment",
        fontSize: 13,
        uiFontSize: 13,
        toggleShortcut: "Accel+J",
        maxToolSteps: 6,
        showCostEstimates: true,
        autoCompactEnabled: true,
        sendWhileStreamingMode: "send_now",
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        uiLocale: "auto",
      },
      researchPersona: DEFAULT_RESEARCH_PERSONA,
      starterPrompts: [],
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    expect(backup.preferences.sendWhileStreamingMode).toBe("send_now");
    const parsed = parseSettingsBackup(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.preferences.sendWhileStreamingMode).toBe("send_now");
    }

    const catalog = buildSettingsSearchCatalog({
      locale: "en-US",
      providers: [],
      externalMcpServers: [],
      skills: [],
    });
    const hits = searchSettings(catalog, "queue");
    expect(hits.some((h) => h.entry.id === "general-send-mode")).toBe(true);
    const sendNowHits = searchSettings(catalog, "send now");
    expect(sendNowHits.some((h) => h.entry.id === "general-send-mode")).toBe(true);
  });
});
