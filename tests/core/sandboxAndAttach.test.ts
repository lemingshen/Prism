import { afterEach, describe, expect, it, vi } from "vitest";
import {
  appendNode,
  attachProposalToNodeInStore,
  buildLlmHistoryFromPath,
  collectBranchSandboxFiles,
  createEmptyStore,
  getActivePath,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import { evaluatePrivacyGuardrail } from "../../src/core/privacyGuard";
import { buildProviderRequest } from "../../src/core/providers/adapters";
import { runChatWithTools, type FetchLike } from "../../src/core/providers/client";
import {
  ANTHROPIC_FILES_BETA,
  buildMultipartFormData,
  clearUploadedFileCache,
  computeBytesSha256Hex,
  prepareProviderSandboxFiles,
  SANDBOX_UPLOAD_MAX_BYTES,
  SANDBOX_UPLOAD_MAX_FILES,
  sanitizeGeneralUploadFilename,
} from "../../src/core/providers/fileUpload";
import type { ApprovalProposal, ProviderProfile } from "../../src/core/types";
import { libraryMutationManager } from "../../src/host/libraryMutationManager";

const OPENAI_PROFILE: ProviderProfile = {
  id: "openai-main",
  name: "OpenAI",
  category: "openai",
  apiStyle: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-5.4",
  apiKeyRequired: true,
};

const CLAUDE_PROFILE: ProviderProfile = {
  id: "claude-main",
  name: "Claude",
  category: "claude",
  apiStyle: "claude",
  baseUrl: "https://api.anthropic.com/v1",
  model: "claude-sonnet-4-6",
  apiKeyRequired: true,
};

function createSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

afterEach(() => {
  clearUploadedFileCache();
});

describe("Epic 14 — FR-14.1: Provider Sandbox File Upload & SHA-256 Cache", () => {
  it("preserves original data file extensions and computes canonical SHA-256 hex digests", async () => {
    expect(sanitizeGeneralUploadFilename("../folder/experiment results.xlsx")).toBe(
      "experiment_results.xlsx",
    );
    expect(sanitizeGeneralUploadFilename("dataset.parquet")).toBe("dataset.parquet");

    const bytes = new TextEncoder().encode("abc");
    const digest = await computeBytesSha256Hex(bytes);
    expect(digest).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

    const mp = buildMultipartFormData({
      fields: [{ name: "purpose", value: "user_data" }],
      file: {
        fieldName: "file",
        filename: "metrics.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes,
        preserveExtension: true,
      },
      boundary: "TestBound",
    });
    const decoded = new TextDecoder().decode(mp.body);
    expect(decoded).toContain('filename="metrics.xlsx"');
    expect(decoded).not.toContain('filename="metrics.xlsx.pdf"');
    expect(decoded).toContain('name="purpose"\r\n\r\nuser_data');
    expect(decoded).toContain(
      "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  });

  it("uploads data files to OpenAI /v1/files with purpose=user_data and reuses SHA-256 cache on follow-up turns", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; bodyText: string }> = [];
    const fetchMock: FetchLike = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const bodyBytes = init?.body as Uint8Array;
      calls.push({
        url: String(url),
        headers,
        bodyText: new TextDecoder().decode(bodyBytes),
      });
      return new Response(JSON.stringify({ id: `file-oa-${calls.length}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const rawBytes = new TextEncoder().encode("colA,colB\n1,2\n3,4\n");
    const onUploadStart = vi.fn();

    const first = await prepareProviderSandboxFiles({
      profile: OPENAI_PROFILE,
      apiKey: "sk-test",
      provider: "openai",
      files: [
        {
          assetId: "asset-csv-1",
          filename: "measurements.csv",
          mimeType: "text/csv",
          bytes: rawBytes,
        },
      ],
      fetchImpl: fetchMock,
      onUploadStart,
    });

    expect(first.mounted).toHaveLength(1);
    expect(first.mounted[0]?.fileId).toBe("file-oa-1");
    expect(first.mounted[0]?.cacheHit).toBe(false);
    expect(onUploadStart).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.openai.com/v1/files");
    expect(calls[0]?.headers.Authorization).toBe("Bearer sk-test");
    expect(calls[0]?.bodyText).toContain('name="purpose"\r\n\r\nuser_data');
    expect(calls[0]?.bodyText).toContain('filename="measurements.csv"');

    // Second turn with identical bytes hits SHA-256 cache — zero network calls & no onUploadStart
    const onUploadStartSecond = vi.fn();
    const second = await prepareProviderSandboxFiles({
      profile: OPENAI_PROFILE,
      apiKey: "sk-test",
      provider: "openai",
      files: [
        {
          assetId: "asset-csv-reused",
          filename: "measurements.csv",
          mimeType: "text/csv",
          bytes: rawBytes,
        },
      ],
      fetchImpl: fetchMock,
      onUploadStart: onUploadStartSecond,
    });

    expect(second.mounted).toHaveLength(1);
    expect(second.mounted[0]?.fileId).toBe("file-oa-1");
    expect(second.mounted[0]?.cacheHit).toBe(true);
    expect(onUploadStartSecond).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("uploads binary files to Anthropic /v1/files with files-api beta header and enforces 15 MB / 10 file caps", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; bodyText: string }> = [];
    const fetchMock: FetchLike = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url: String(url),
        headers,
        bodyText: new TextDecoder().decode(init?.body as Uint8Array),
      });
      return new Response(JSON.stringify({ id: `file_ant_${calls.length}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const manyFiles = Array.from({ length: SANDBOX_UPLOAD_MAX_FILES + 2 }, (_, idx) => ({
      assetId: `a-${idx}`,
      filename: `batch_${idx}.parquet`,
      mimeType: "application/octet-stream",
      bytes: new TextEncoder().encode(`PAR1-payload-${idx}`),
    }));
    // Add an oversized file at index 0
    manyFiles.unshift({
      assetId: "too-big",
      filename: "huge.zip",
      mimeType: "application/zip",
      bytes: new Uint8Array(SANDBOX_UPLOAD_MAX_BYTES + 16),
    });

    const result = await prepareProviderSandboxFiles({
      profile: CLAUDE_PROFILE,
      apiKey: "sk-ant-test",
      provider: "anthropic",
      files: manyFiles,
      fetchImpl: fetchMock,
    });

    expect(result.skippedOversized).toEqual(["huge.zip"]);
    expect(result.mounted).toHaveLength(SANDBOX_UPLOAD_MAX_FILES);
    expect(calls).toHaveLength(SANDBOX_UPLOAD_MAX_FILES);
    expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/files");
    expect(calls[0]?.headers["anthropic-beta"]).toContain(ANTHROPIC_FILES_BETA);
    expect(calls[0]?.headers["x-api-key"]).toBe("sk-ant-test");
    expect(calls[0]?.bodyText).toContain('filename="batch_0.parquet"');
  });

  it("negative-caches unavailable /v1/files proxies (HTTP 404) so follow-ups do not stall", async () => {
    let fetchCount = 0;
    const fetchMock: FetchLike = async () => {
      fetchCount += 1;
      return new Response("Not Found", { status: 404 });
    };
    const file = {
      assetId: "a1",
      filename: "table.csv",
      mimeType: "text/csv",
      bytes: new TextEncoder().encode("a,b\n1,2"),
    };

    const r1 = await prepareProviderSandboxFiles({
      profile: CLAUDE_PROFILE,
      apiKey: "sk-ant-test",
      provider: "anthropic",
      files: [file],
      fetchImpl: fetchMock,
    });
    expect(r1.mounted).toHaveLength(0);
    expect(r1.endpointUnavailableReason).toBe("HTTP 404");
    expect(fetchCount).toBe(1);

    const r2 = await prepareProviderSandboxFiles({
      profile: CLAUDE_PROFILE,
      apiKey: "sk-ant-test",
      provider: "anthropic",
      files: [file],
      fetchImpl: fetchMock,
    });
    expect(r2.mounted).toHaveLength(0);
    expect(r2.endpointUnavailableReason).toBe("HTTP 404");
    expect(fetchCount).toBe(1);
  });
});

describe("Epic 14 — FR-14.1: Provider Wire Serialization & HTTP 400 Sandbox Fallback", () => {
  it("mounts OpenAI file_ids into code_interpreter.container.file_ids", () => {
    const built = buildProviderRequest({
      profile: OPENAI_PROFILE,
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Compute column means" }] }],
      stream: true,
      enableNativeTools: true,
      openAiContainerFileIds: ["file-111", "file-222"],
    });

    const tools = built.body.tools as Array<Record<string, unknown>>;
    const ci = tools.find((t) => t.type === "code_interpreter");
    expect(ci).toEqual({
      type: "code_interpreter",
      container: { type: "auto", file_ids: ["file-111", "file-222"] },
    });
  });

  it("emits Anthropic container_upload blocks and merges files-api-2025-04-14 beta header", () => {
    const built = buildProviderRequest({
      profile: {
        ...CLAUDE_PROFILE,
        customHeaders: { "anthropic-beta": "interleaved-thinking-2025-05-14" },
      },
      apiKey: "sk-ant-test",
      messages: [
        {
          role: "user",
          parts: [
            {
              type: "sandbox_file",
              fileId: "file_ant_999",
              filename: "results.xlsx",
              mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            },
            { type: "text", text: "Run Wilcoxon test on results.xlsx" },
          ],
        },
      ],
      stream: true,
      enableNativeTools: true,
      enablePromptCaching: true,
    });

    expect(built.headers["anthropic-beta"]).toContain(ANTHROPIC_FILES_BETA);
    expect(built.headers["anthropic-beta"]).toContain("interleaved-thinking-2025-05-14");
    const msgs = built.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>;
    expect(msgs[0]?.content[0]).toEqual({
      type: "container_upload",
      file_id: "file_ant_999",
    });
  });

  it("gracefully retries OpenAI Responses without container.file_ids on HTTP 400 while preserving code_interpreter", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchMock: FetchLike = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      sentBodies.push(parsed);
      if (sentBodies.length === 1) {
        return new Response(
          JSON.stringify({
            error: { message: "Invalid parameter: container.file_ids not supported by proxy" },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return createSseResponse([
        'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Fallback succeeded"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n',
      ]);
    };

    const res = await runChatWithTools({
      profile: OPENAI_PROFILE,
      apiKey: "sk-test",
      messages: [{ role: "user", parts: [{ type: "text", text: "Analyze uploaded csv" }] }],
      enableNativeTools: true,
      openAiContainerFileIds: ["file-bad-proxy"],
      fetchImpl: fetchMock,
    });

    expect(res.text).toBe("Fallback succeeded");
    expect(sentBodies).toHaveLength(2);
    const firstTools = sentBodies[0]!.tools as Array<Record<string, unknown>>;
    const secondTools = sentBodies[1]!.tools as Array<Record<string, unknown>>;
    expect(firstTools.find((t) => t.type === "code_interpreter")).toEqual({
      type: "code_interpreter",
      container: { type: "auto", file_ids: ["file-bad-proxy"] },
    });
    // Retry stripped ONLY file_ids and kept code_interpreter itself intact!
    expect(secondTools.find((t) => t.type === "code_interpreter")).toEqual({
      type: "code_interpreter",
      container: { type: "auto" },
    });
  });

  it("gracefully retries Anthropic Messages without container_upload blocks on HTTP 400 while preserving code_execution", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchMock: FetchLike = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      sentBodies.push(parsed);
      if (sentBodies.length === 1) {
        return new Response(
          JSON.stringify({
            error: { message: "messages.0.content.0: unsupported block type container_upload" },
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      return createSseResponse([
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Claude fallback ok"}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]);
    };

    const res = await runChatWithTools({
      profile: CLAUDE_PROFILE,
      apiKey: "sk-ant-test",
      messages: [
        {
          role: "user",
          parts: [
            {
              type: "sandbox_file",
              fileId: "file_ant_1",
              filename: "data.xlsx",
              mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            },
            { type: "text", text: "Summarize data.xlsx" },
          ],
        },
      ],
      enableNativeTools: true,
      fetchImpl: fetchMock,
    });

    expect(res.text).toBe("Claude fallback ok");
    expect(sentBodies).toHaveLength(2);
    const firstMsgs = sentBodies[0]!.messages as Array<{ content: Array<Record<string, unknown>> }>;
    const secondMsgs = sentBodies[1]!.messages as Array<{ content: Array<Record<string, unknown>> }>;
    expect(firstMsgs[0]?.content.some((b) => b.type === "container_upload")).toBe(true);
    expect(secondMsgs[0]?.content.some((b) => b.type === "container_upload")).toBe(false);
    // Code execution tool remained intact!
    const secondTools = sentBodies[1]!.tools as Array<Record<string, unknown>>;
    expect(secondTools.some((t) => t.type === "code_execution_20250825")).toBe(true);
  });
});

describe("Epic 14 — FR-14.3: Multi-Turn Dataset Continuity on Active Branch", () => {
  it("resolves prior user-uploaded and assistant-generated data files, deduplicating regenerated names and ignoring sibling branches", () => {
    const store = createEmptyStore("PAPER_1", "paper");
    const sid = store.activeSessionId!;
    let session = store.sessions[sid]!;

    // Turn 1: user uploads raw.csv
    const t1User = appendNode(session, {
      parentId: null,
      role: "user",
      parts: [
        { type: "markdown", text: "Clean raw.csv and save results.xlsx" },
        {
          type: "file_ref",
          assetId: "asset-raw-csv",
          name: "raw.csv",
          mimeType: "text/csv",
          kind: "text",
          byteSize: 120,
          textContent: "x,y\n1,2",
          source: "user",
        },
      ],
    });
    session = t1User.session;

    // Turn 1 Assistant (Branch A — active): generates results.xlsx v1
    const t1Asst = appendNode(session, {
      parentId: t1User.node.id,
      role: "assistant",
      parts: [
        { type: "markdown", text: "Generated results.xlsx." },
        {
          type: "file_ref",
          assetId: "asset-xlsx-v1",
          name: "results.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          kind: "binary",
          byteSize: 2048,
          source: "assistant",
        },
      ],
    });
    session = t1Asst.session;

    // Sibling branch (inactive) with another file that must NOT leak onto active branch
    const siblingBranch = appendNode(session, {
      parentId: t1User.node.id,
      role: "assistant",
      parts: [
        { type: "markdown", text: "Other branch" },
        {
          type: "file_ref",
          assetId: "asset-other-branch",
          name: "other_branch.parquet",
          mimeType: "application/octet-stream",
          kind: "binary",
          byteSize: 4096,
          source: "assistant",
        },
      ],
    });
    // Switch active child back to branch A (t1Asst)
    session = {
      ...siblingBranch.session,
      activeLeafId: t1Asst.node.id,
      nodes: {
        ...siblingBranch.session.nodes,
        [t1User.node.id]: {
          ...siblingBranch.session.nodes[t1User.node.id]!,
          activeChildIndex: 0,
        },
      },
    };

    // Turn 2: Assistant regenerates a newer results.xlsx v2 on active branch
    const t2User = appendNode(session, {
      parentId: t1Asst.node.id,
      role: "user",
      parts: [{ type: "markdown", text: "Re-export with normalized columns" }],
    });
    session = t2User.session;
    const t2Asst = appendNode(session, {
      parentId: t2User.node.id,
      role: "assistant",
      parts: [
        { type: "markdown", text: "Updated results.xlsx." },
        {
          type: "file_ref",
          assetId: "asset-xlsx-v2",
          name: "results.xlsx",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          kind: "binary",
          byteSize: 3072,
          source: "assistant",
        },
      ],
    });
    session = t2Asst.session;

    // Turn 3: Follow-up prompt referencing earlier files
    const t3User = appendNode(session, {
      parentId: t2Asst.node.id,
      role: "user",
      parts: [{ type: "markdown", text: "Now run a Wilcoxon test on results.xlsx" }],
    });
    session = t3User.session;

    const path = getActivePath(session);
    const mediaDataUrls: Record<string, string> = {
      "asset-raw-csv": "data:text/csv;base64,eCx5CjEsMg==",
      "asset-xlsx-v1": "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,UEsDBHYx",
      "asset-xlsx-v2": "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,UEsDBHYy",
      "asset-other-branch": "data:application/octet-stream;base64,UEFSMQ==",
    };

    const candidates = collectBranchSandboxFiles(path, mediaDataUrls);
    expect(candidates.map((c) => c.name)).toEqual(["raw.csv", "results.xlsx"]);
    expect(candidates[0]?.source).toBe("user");
    expect(candidates[1]?.assetId).toBe("asset-xlsx-v2");
    expect(candidates[1]?.dataBase64).toBe("UEsDBHYy");
    expect(candidates[1]?.source).toBe("assistant");
  });
});

describe("Epic 14 — FR-14.2: Save-to-Zotero File Attachments, Sync & Atomic Undo", () => {
  it("attaches, summarizes, and sanitizes attach_file proposals cleanly in PaperChatStore", () => {
    const baseStore = createEmptyStore("PAPER_1", "paper");
    const sid = baseStore.activeSessionId!;
    const u = appendNode(baseStore.sessions[sid]!, {
      parentId: null,
      role: "user",
      parts: [{ type: "markdown", text: "Build metrics.xlsx" }],
    });
    const a = appendNode(u.session, {
      parentId: u.node.id,
      role: "assistant",
      parts: [{ type: "markdown", text: "Here is metrics.xlsx." }],
    });
    const store = {
      ...baseStore,
      sessions: {
        ...baseStore.sessions,
        [sid]: a.session,
      },
    };

    const proposal: ApprovalProposal = {
      id: "prop-attach-1",
      kind: "attach_file",
      title: "Save File to Zotero: metrics.xlsx",
      summary: 'Attach "metrics.xlsx" (4 KB) to "Attention Is All You Need".',
      status: "committed",
      items: [],
      fileAttach: {
        filename: "metrics.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        byteSize: 4096,
        assetId: "asset-metrics",
        targetItemKey: "PAPER_1",
        targetPaperTitle: "Attention Is All You Need",
        standalone: false,
        tag: "Prism Generated",
        attachedItemKey: "ATT_KEY_1",
      },
      undoSnapshot: {
        kind: "attach_file",
        createdAttachmentId: 901,
        createdAttachmentKey: "ATT_KEY_1",
      },
      createdAt: 100,
      updatedAt: 100,
    };

    const attached = attachProposalToNodeInStore(store, sid, a.node.id, proposal, 200);
    expect(attached.changed).toBe(true);

    // Build history and verify settled proposal context summary includes attachment key
    const path = getActivePath(attached.store.sessions[sid]!);
    const llmMsgs = buildLlmHistoryFromPath(path);
    const assistantText = llmMsgs
      .filter((m) => m.role === "assistant")
      .flatMap((m) => m.parts)
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join("\n");
    expect(assistantText).toContain('Attach file "metrics.xlsx"');
    expect(assistantText).toContain("ATT_KEY_1");

    // Persistence sanitization resets transient `"applying"` status back to `"pending"`
    const applyingAttached = attachProposalToNodeInStore(
      attached.store,
      sid,
      a.node.id,
      { ...proposal, status: "applying", applyingProgress: "Importing..." },
      300,
    );
    const persisted = sanitizeStoreForPersistence(applyingAttached.store);
    const savedProp = persisted.sessions[sid]?.nodes[a.node.id]?.proposals?.[0];
    expect(savedProp?.status).toBe("pending");
    expect(savedProp?.applyingProgress).toBeUndefined();
    expect(savedProp?.fileAttach?.filename).toBe("metrics.xlsx");
  });

  it("commits child attachment with 2-arg Zotero File Sync updateSyncStates and erases cleanly on Undo", async () => {
    const prevZotero = (globalThis as Record<string, unknown>).Zotero;
    const prevIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    const prevPathUtils = (globalThis as Record<string, unknown>).PathUtils;

    const writtenFiles = new Map<string, Uint8Array>();
    const removedPaths: string[] = [];
    const updateSyncStatesCalls: Array<{ items: unknown[]; syncState: unknown }> = [];
    const erasedIds: number[] = [];
    const createdTags: string[] = [];
    let importedOpts: Record<string, unknown> | null = null;
    let updateSyncedCalledWith: boolean | undefined;

    const mockParentPaper = {
      id: 42,
      key: "PAPER42",
      libraryID: 1,
      deleted: false,
      isRegularItem: () => true,
      getField: (f: string) => (f === "title" ? "Neural Scaling Laws" : ""),
      getTags: () => [],
      isEditable: () => true,
    };

    const mockCreatedAttachment = {
      id: 777,
      key: "ATT777",
      libraryID: 1,
      deleted: false,
      addTag: (tag: string) => createdTags.push(tag),
      saveTx: vi.fn(async () => 777),
      updateSynced: vi.fn(async (synced: boolean) => {
        updateSyncedCalledWith = synced;
      }),
    };

    (globalThis as Record<string, unknown>).IOUtils = {
      makeDirectory: vi.fn(async () => {}),
      write: vi.fn(async (p: string, data: Uint8Array) => {
        writtenFiles.set(p, data);
        return data.byteLength;
      }),
      remove: vi.fn(async (p: string) => {
        removedPaths.push(p);
      }),
    };
    (globalThis as Record<string, unknown>).PathUtils = {
      join: (...parts: string[]) => parts.join("/"),
    };
    (globalThis as Record<string, unknown>).Zotero = {
      Libraries: {
        userLibraryID: 1,
        get: () => ({ editable: true }),
      },
      getTempDirectory: () => ({ path: "/tmp/zotero-test" }),
      Items: {
        getByLibraryAndKeyAsync: vi.fn(async (_lib: number, key: string) =>
          key === "PAPER42" ? mockParentPaper : key === "ATT777" ? mockCreatedAttachment : false,
        ),
        erase: vi.fn(async (ids: number[]) => {
          erasedIds.push(...ids);
        }),
      },
      Attachments: {
        importFromFile: vi.fn(async (opts: Record<string, unknown>) => {
          importedOpts = opts;
          return mockCreatedAttachment;
        }),
      },
      Sync: {
        Storage: {
          Local: {
            SYNC_STATE_TO_UPLOAD: 0,
            updateSyncStates: vi.fn(async (items: unknown[], syncState: unknown) => {
              updateSyncStatesCalls.push({ items, syncState });
            }),
          },
        },
      },
    };

    try {
      const bytes = new TextEncoder().encode("PK\x03\x04excel-bytes");
      const staged = await libraryMutationManager.proposeAttachFile({
        filename: "metrics.xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        bytes,
        assetId: "asset-xlsx-1",
        targetItemKey: "PAPER42",
        standalone: false,
        libraryID: 1,
      });

      expect(staged.error).toBeUndefined();
      expect(staged.proposal?.kind).toBe("attach_file");
      expect(staged.proposal?.status).toBe("pending");
      expect(staged.proposal?.fileAttach?.targetPaperTitle).toBe("Neural Scaling Laws");

      const committed = await libraryMutationManager.commitProposal(staged.proposal!.id, {
        libraryID: 1,
      });
      expect(committed?.status).toBe("committed");
      expect(committed?.fileAttach?.attachedItemKey).toBe("ATT777");
      expect(committed?.undoSnapshot).toEqual({
        kind: "attach_file",
        createdAttachmentId: 777,
        createdAttachmentKey: "ATT777",
      });
      expect((importedOpts as Record<string, unknown> | null)?.parentItemID).toBe(42);
      expect((importedOpts as Record<string, unknown> | null)?.title).toBe("metrics.xlsx");
      expect(String((importedOpts as Record<string, unknown> | null)?.file)).toMatch(/\/metrics\.xlsx$/);
      expect(createdTags).toContain("Prism Generated");
      // Verify exact 2-arg Zotero File Sync updateSyncStates([att], uploadState)
      expect(updateSyncStatesCalls).toHaveLength(1);
      expect(updateSyncStatesCalls[0]?.items).toEqual([mockCreatedAttachment]);
      expect(updateSyncStatesCalls[0]?.syncState).toBe(0);
      expect(updateSyncedCalledWith).toBe(false);
      // Temp directory cleaned up
      expect(removedPaths.length).toBeGreaterThan(0);

      // Atomic Undo erases the created attachment permanently
      const undone = await libraryMutationManager.undoProposal(committed!.id, committed!, 1);
      expect(undone?.status).toBe("undone");
      expect(undone?.fileAttach?.attachedItemKey).toBeUndefined();
      expect(erasedIds).toContain(777);
    } finally {
      (globalThis as Record<string, unknown>).Zotero = prevZotero;
      (globalThis as Record<string, unknown>).IOUtils = prevIOUtils;
      (globalThis as Record<string, unknown>).PathUtils = prevPathUtils;
    }
  });

  it("commits standalone Workspace document + child attachment and erases both on Undo", async () => {
    const prevZotero = (globalThis as Record<string, unknown>).Zotero;
    const prevIOUtils = (globalThis as Record<string, unknown>).IOUtils;
    const prevPathUtils = (globalThis as Record<string, unknown>).PathUtils;

    const erasedIds: number[] = [];
    const createdDocFields: Record<string, string> = {};
    const createdDocTags: string[] = [];

    class MockZoteroItem {
      public id = 888;
      public key = "DOC888";
      public libraryID = 1;
      public itemType: string;
      public constructor(itemType: string) {
        this.itemType = itemType;
      }
      public setField(k: string, v: string) {
        createdDocFields[k] = v;
      }
      public addTag(tag: string) {
        createdDocTags.push(tag);
      }
      public async saveTx() {
        return this.id;
      }
    }

    const mockChildAtt = {
      id: 889,
      key: "ATT889",
      libraryID: 1,
      deleted: false,
      addTag: vi.fn(),
      saveTx: vi.fn(async () => 889),
      updateSynced: vi.fn(async () => {}),
    };

    (globalThis as Record<string, unknown>).IOUtils = {
      makeDirectory: vi.fn(async () => {}),
      write: vi.fn(async () => 16),
      remove: vi.fn(async () => {}),
    };
    (globalThis as Record<string, unknown>).PathUtils = {
      join: (...parts: string[]) => parts.join("/"),
    };
    (globalThis as Record<string, unknown>).Zotero = {
      Item: MockZoteroItem,
      Libraries: { userLibraryID: 1, get: () => ({ editable: true }) },
      getTempDirectory: () => ({ path: "/tmp/zotero-test" }),
      Items: {
        getByLibraryAndKeyAsync: vi.fn(async () => false),
        erase: vi.fn(async (ids: number[]) => {
          erasedIds.push(...ids);
        }),
      },
      Attachments: {
        importFromFile: vi.fn(async () => mockChildAtt),
      },
      Sync: {
        Storage: {
          Local: {
            SYNC_STATE_TO_UPLOAD: 0,
            updateSyncStates: vi.fn(async () => {}),
          },
        },
      },
    };

    try {
      const staged = await libraryMutationManager.proposeAttachFile({
        filename: "summary_report.csv",
        mimeType: "text/csv",
        bytes: new TextEncoder().encode("a,b\n1,2\n"),
        standalone: true,
        libraryID: 1,
      });
      expect(staged.proposal?.fileAttach?.standalone).toBe(true);

      const committed = await libraryMutationManager.commitProposal(staged.proposal!.id, {
        libraryID: 1,
      });
      expect(committed?.status).toBe("committed");
      expect(committed?.fileAttach?.attachedItemKey).toBe("ATT889");
      expect(committed?.fileAttach?.createdParentItemKey).toBe("DOC888");
      expect(createdDocFields.title).toBe("summary_report");
      expect(createdDocTags).toContain("Prism Generated");

      const undone = await libraryMutationManager.undoProposal(committed!.id, committed!, 1);
      expect(undone?.status).toBe("undone");
      expect(erasedIds).toEqual([889, 888]);
    } finally {
      (globalThis as Record<string, unknown>).Zotero = prevZotero;
      (globalThis as Record<string, unknown>).IOUtils = prevIOUtils;
      (globalThis as Record<string, unknown>).PathUtils = prevPathUtils;
    }
  });

  it("blocks cloud sandbox uploads on privacy-guarded papers while permitting local Ollama profiles", () => {
    const cloudDecision = evaluatePrivacyGuardrail({
      config: {
        enabled: true,
        protectedTags: ["Confidential"],
        protectedCollectionKeys: [],
        blockCloudEmbeddings: true,
      },
      providerBaseUrl: OPENAI_PROFILE.baseUrl,
      items: [
        {
          itemKey: "SECRET_1",
          title: "Unpublished Clinical Trial",
          tags: ["Confidential"],
          collectionKeys: [],
        },
      ],
    });
    expect(cloudDecision.allowed).toBe(false);

    const localDecision = evaluatePrivacyGuardrail({
      config: {
        enabled: true,
        protectedTags: ["Confidential"],
        protectedCollectionKeys: [],
        blockCloudEmbeddings: true,
      },
      providerBaseUrl: "http://localhost:11434/v1",
      items: [
        {
          itemKey: "SECRET_1",
          title: "Unpublished Clinical Trial",
          tags: ["Confidential"],
          collectionKeys: [],
        },
      ],
    });
    expect(localDecision.allowed).toBe(true);
  });
});
