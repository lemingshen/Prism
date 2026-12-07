import { describe, expect, it } from "vitest";
import { appendNode, createEmptySession, createEmptyStore } from "../../src/core/chat/tree";
import {
  buildCodeRepoPanelNodeId,
  findLatestCodeBridgeReportInStore,
  isCodeRepoPanelNodeId,
  isEmptyAssistantPlaceholder,
  parseCodeRepoPanelPaperKey,
  pruneEmptyAssistantNode,
  shouldAutoStartCodeRepoAnalysis,
  toggleSidebarWorkspaceMode,
} from "../../src/core/sidebarWorkspace";
import type { ChatNode, CodeBridgeReport } from "../../src/core/types";

function makeReport(overrides: Partial<CodeBridgeReport> = {}): CodeBridgeReport {
  return {
    id: overrides.id ?? "cb-1",
    itemKey: overrides.itemKey ?? "ITEM1",
    paperTitle: overrides.paperTitle ?? "FedConv: A Learning-on-Model Paradigm",
    title: overrides.title ?? "FedConv Code Bridge",
    summary: overrides.summary ?? "Maps paper modules to repo files.",
    repo: {
      host: "github",
      owner: "lemingshen",
      name: "FedConv",
      canonicalId: "github:lemingshen/FedConv",
      url: "https://github.com/lemingshen/FedConv",
      branch: "main",
      discoverySource: "pdf_link",
      fetchedAt: 1000,
      totalTreeFiles: 12,
      indexedFileCount: 6,
      ...(overrides.repo ?? {}),
    },
    mappings: [],
    hyperparams: [],
    matchCount: 3,
    discrepancyCount: 0,
    undocumentedCount: 0,
    reproducibility: {
      verdict: "ready",
      summary: "Complete training and evaluation scripts included.",
      dependencies: ["torch>=2.0"],
      missingArtifacts: [],
      entryCommands: ["python main.py"],
      issues: [],
    },
    files: [],
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
  };
}

describe("sidebarWorkspace", () => {
  describe("toggleSidebarWorkspaceMode", () => {
    it("switches cleanly between chat, bilingual, and code_repo without conflicts", () => {
      expect(toggleSidebarWorkspaceMode("chat", "bilingual")).toBe("bilingual");
      expect(toggleSidebarWorkspaceMode("bilingual", "bilingual")).toBe("chat");
      expect(toggleSidebarWorkspaceMode("bilingual", "code_repo")).toBe("code_repo");
      expect(toggleSidebarWorkspaceMode("code_repo", "bilingual")).toBe("bilingual");
      expect(toggleSidebarWorkspaceMode("code_repo", "code_repo")).toBe("chat");
      expect(toggleSidebarWorkspaceMode("chat", "code_repo")).toBe("code_repo");
    });
  });

  describe("shouldAutoStartCodeRepoAnalysis", () => {
    it("never auto-starts when opened from the top Context Bar pill (autoStart: false)", () => {
      expect(
        shouldAutoStartCodeRepoAnalysis({
          autoStart: false,
          requestedRepoUrl: "https://github.com/lemingshen/FedConv",
          hasExistingReport: false,
          isLoading: false,
          hasTargetContext: true,
        }),
      ).toBe(false);
    });

    it("starts on explicit launch when unanalyzed or focusHint/forceRefresh/new repo is given, and reuses cache otherwise", () => {
      // Explicit command (/code-bridge) on unanalyzed paper -> start
      expect(
        shouldAutoStartCodeRepoAnalysis({
          requestedRepoUrl: "https://github.com/lemingshen/FedConv",
          hasExistingReport: false,
          isLoading: false,
          hasTargetContext: true,
        }),
      ).toBe(true);

      // Cached report already exists for the same repo -> reuse without re-running
      expect(
        shouldAutoStartCodeRepoAnalysis({
          requestedRepoUrl: "https://github.com/lemingshen/FedConv/",
          existingReportUrl: "https://github.com/lemingshen/fedconv",
          hasExistingReport: true,
          isLoading: false,
          hasTargetContext: true,
        }),
      ).toBe(false);

      // Explicit handoff with focusHint -> run
      expect(
        shouldAutoStartCodeRepoAnalysis({
          focusHint: "Eq. (5)",
          hasExistingReport: true,
          isLoading: false,
          hasTargetContext: true,
        }),
      ).toBe(true);

      // Already loading -> never duplicate
      expect(
        shouldAutoStartCodeRepoAnalysis({
          hasExistingReport: false,
          isLoading: true,
          hasTargetContext: true,
        }),
      ).toBe(false);
    });
  });

  describe("Code Repo panel synthetic node IDs", () => {
    it("builds, recognizes, and parses paper keys cleanly", () => {
      const id = buildCodeRepoPanelNodeId("PAPER42");
      expect(isCodeRepoPanelNodeId(id)).toBe(true);
      expect(parseCodeRepoPanelPaperKey(id)).toBe("PAPER42");

      const wsId = buildCodeRepoPanelNodeId("");
      expect(isCodeRepoPanelNodeId(wsId)).toBe(true);
      expect(parseCodeRepoPanelPaperKey(wsId)).toBe("__workspace__");

      expect(isCodeRepoPanelNodeId("regular-uuid-123")).toBe(false);
      expect(parseCodeRepoPanelPaperKey("regular-uuid-123")).toBeNull();
      expect(parseCodeRepoPanelPaperKey(undefined)).toBeNull();
    });
  });

  describe("isEmptyAssistantPlaceholder & pruneEmptyAssistantNode", () => {
    const baseNode = (overrides: Partial<ChatNode> = {}): ChatNode => ({
      id: "a1",
      parentId: "u1",
      childrenIds: [],
      activeChildIndex: 0,
      role: "assistant",
      parts: [{ type: "markdown", text: "" }],
      createdAt: 100,
      updatedAt: 100,
      ...overrides,
    });

    it("detects empty assistant placeholders while preserving any meaningful content", () => {
      expect(isEmptyAssistantPlaceholder(baseNode())).toBe(true);
      expect(isEmptyAssistantPlaceholder(baseNode({ parts: [{ type: "markdown", text: "  \n " }] }))).toBe(true);
      expect(
        isEmptyAssistantPlaceholder(
          baseNode({
            toolActivities: [
              { id: "t1", name: "read_pdf", status: "error", summary: "Cancelled by user" },
            ],
          }),
        ),
      ).toBe(true);

      // Never treat user messages or non-empty assistant bubbles as empty placeholders
      expect(isEmptyAssistantPlaceholder(baseNode({ role: "user" }))).toBe(false);
      expect(isEmptyAssistantPlaceholder(baseNode({ parts: [{ type: "markdown", text: "Hello" }] }))).toBe(false);
      expect(isEmptyAssistantPlaceholder(baseNode({ reasoning: "Thinking..." }))).toBe(false);
      expect(isEmptyAssistantPlaceholder(baseNode({ error: "Network error" }))).toBe(false);
      expect(isEmptyAssistantPlaceholder(baseNode({ codeBridge: makeReport() }))).toBe(false);
      expect(
        isEmptyAssistantPlaceholder(
          baseNode({
            toolActivities: [{ id: "t1", name: "read_pdf", status: "done", summary: "Read p.1" }],
          }),
        ),
      ).toBe(false);
      expect(
        isEmptyAssistantPlaceholder(
          baseNode({
            ephemeralImages: [{ mimeType: "image/png", dataBase64: "abc", caption: "plot" }],
          }),
        ),
      ).toBe(false);
    });

    it("prunes an empty cancelled assistant bubble and restores activeLeafId to the parent user turn", () => {
      const sess0 = createEmptySession("paper");
      const { session: sess1, node: userNode } = appendNode(sess0, {
        parentId: null,
        role: "user",
        text: "/translate Translate this passage",
        now: 100,
      });
      const { session: sess2, node: emptyAssistant } = appendNode(sess1, {
        parentId: userNode.id,
        role: "assistant",
        text: "",
        now: 101,
      });

      const res = pruneEmptyAssistantNode(sess2, emptyAssistant.id);
      expect(res.pruned).toBe(true);
      expect(res.session.nodes[emptyAssistant.id]).toBeUndefined();
      expect(res.session.nodes[userNode.id]).toBeDefined();
      expect(res.session.nodes[userNode.id]!.childrenIds).toEqual([]);
      expect(res.session.activeLeafId).toBe(userNode.id);
    });

    it("falls back activeLeafId to a surviving sibling reply when pruning a cancelled regeneration", () => {
      const sess0 = createEmptySession("paper");
      const { session: sess1, node: userNode } = appendNode(sess0, {
        parentId: null,
        role: "user",
        text: "Explain Theorem 1",
        now: 100,
      });
      const { session: sess2, node: reply1 } = appendNode(sess1, {
        parentId: userNode.id,
        role: "assistant",
        text: "Theorem 1 establishes convergence...",
        now: 101,
      });
      const { session: sess3, node: cancelledRegen } = appendNode(sess2, {
        parentId: userNode.id,
        role: "assistant",
        text: "",
        now: 102,
      });

      const res = pruneEmptyAssistantNode(sess3, cancelledRegen.id);
      expect(res.pruned).toBe(true);
      expect(res.session.nodes[reply1.id]).toBeDefined();
      expect(res.session.nodes[userNode.id]!.childrenIds).toEqual([reply1.id]);
      expect(res.session.activeLeafId).toBe(reply1.id);
    });

    it("refuses to prune assistant bubbles that already have text or child follow-ups", () => {
      const sess0 = createEmptySession("paper");
      const { session: sess1, node: userNode } = appendNode(sess0, {
        parentId: null,
        role: "user",
        text: "Summarize",
        now: 100,
      });
      const { session: sess2, node: partialReply } = appendNode(sess1, {
        parentId: userNode.id,
        role: "assistant",
        text: "Partial answer before stop",
        now: 101,
      });

      const res = pruneEmptyAssistantNode(sess2, partialReply.id);
      expect(res.pruned).toBe(false);
      expect(res.session.nodes[partialReply.id]).toBeDefined();
    });
  });

  describe("findLatestCodeBridgeReportInStore", () => {
    it("reuses the newest CodeBridgeReport and prefers a matching repoUrl", () => {
      const store = createEmptyStore("ITEM1");
      const sess1 = createEmptySession("paper");
      const { session: s1b, node: n1 } = appendNode(sess1, {
        parentId: null,
        role: "assistant",
        text: "",
        now: 100,
      });
      const olderOfficial = makeReport({
        id: "cb-official",
        updatedAt: 200,
        repo: {
          host: "github",
          owner: "lemingshen",
          name: "FedConv",
          canonicalId: "github:lemingshen/FedConv",
          url: "https://github.com/lemingshen/FedConv",
          branch: "main",
          discoverySource: "pdf_link",
          fetchedAt: 200,
          totalTreeFiles: 10,
          indexedFileCount: 5,
        },
      });
      s1b.nodes[n1.id]!.codeBridge = olderOfficial;

      const sess2 = createEmptySession("paper");
      const { session: s2b, node: n2 } = appendNode(sess2, {
        parentId: null,
        role: "assistant",
        text: "",
        now: 300,
      });
      const newerFork = makeReport({
        id: "cb-fork",
        updatedAt: 500,
        repo: {
          host: "github",
          owner: "someone",
          name: "FedConv-fork",
          canonicalId: "github:someone/FedConv-fork",
          url: "https://github.com/someone/FedConv-fork",
          branch: "main",
          discoverySource: "user",
          fetchedAt: 500,
          totalTreeFiles: 8,
          indexedFileCount: 4,
        },
      });
      s2b.nodes[n2.id]!.codeBridge = newerFork;

      store.sessions[s1b.id] = s1b;
      store.sessions[s2b.id] = s2b;

      expect(findLatestCodeBridgeReportInStore(store)?.id).toBe("cb-fork");
      expect(
        findLatestCodeBridgeReportInStore(store, "https://github.com/lemingshen/fedconv/")?.id,
      ).toBe("cb-official");
    });
  });
});
