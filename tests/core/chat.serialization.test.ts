import { describe, expect, it } from "vitest";
import {
  decodeStoreFromNoteHtmlParts,
  encodeStoreToNoteHtmlParts,
  exportSessionToMarkdown,
  exportSessionToZoteroNoteHtml,
} from "../../src/core/chat/serialization";
import {
  appendNode,
  createEmptySession,
  createEmptyStore,
  createRegenerateBranch,
} from "../../src/core/chat/tree";

describe("Epic 2 Note chunking (<180K chars) & Markdown/Note export (FR-2.1, FR-2.4, FR-2.7)", () => {
  it("round-trips a store through single and multi-part chained Zotero notes under size limit", () => {
    const store = createEmptyStore("ABCD1234", "paper", 1000);
    const sid = store.activeSessionId!;
    let session = store.sessions[sid]!;

    // Populate a large multi-turn conversation so multi-part chunking triggers cleanly
    let parentId: string | null = null;
    for (let i = 0; i < 6; i += 1) {
      const res = appendNode(session, {
        id: `n-${i}`,
        parentId,
        role: i % 2 === 0 ? "user" : "assistant",
        parts: [
          {
            type: "markdown",
            text: `Turn ${i}: ` + "Analysis of attention weights & <equations> \"quoted\". ".repeat(60),
          },
          ...(i === 1
            ? [
                {
                  type: "pdf_crop_ref" as const,
                  attachmentKey: "PDF1",
                  pageIndex: 3,
                  rect: [10, 20, 300, 400] as [number, number, number, number],
                  caption: "Figure 2",
                },
              ]
            : []),
        ],
        now: 1000 + i,
      });
      session = res.session;
      parentId = res.node.id;
    }
    store.sessions[sid] = session;

    // Force small maxNoteChars (6,000) to verify multi-part chaining, entity-safe splitting, and out-of-order decoding
    const encodedParts = encodeStoreToNoteHtmlParts(store, {
      paperTitle: "Attention Is All You Need",
      maxNoteChars: 6_000,
    });
    expect(encodedParts.length).toBeGreaterThan(2);
    for (const part of encodedParts) {
      expect(part.html.length).toBeLessThanOrEqual(6_000);
    }

    // Reverse part order to ensure decoder sorts by `data-prism-part`
    const decoded = decodeStoreFromNoteHtmlParts(
      [...encodedParts].reverse().map((p) => p.html),
      "ABCD1234",
    );
    expect(decoded).not.toBeNull();
    expect(decoded?.paperItemKey).toBe("ABCD1234");
    expect(Object.keys(decoded!.sessions[sid]!.nodes)).toHaveLength(6);
    expect(decoded?.sessions[sid]?.nodes["n-1"]?.parts[1]).toEqual({
      type: "pdf_crop_ref",
      attachmentKey: "PDF1",
      pageIndex: 3,
      rect: [10, 20, 300, 400],
      caption: "Figure 2",
    });
  });

  it("exports active branch and full branching tree to Markdown and Zotero Note HTML (FR-2.7)", () => {
    let session = createEmptySession("paper", "Methodology Review", 1000, "sess-exp");
    session = appendNode(session, {
      id: "u1",
      parentId: null,
      role: "user",
      text: "Summarize the ablation study.",
      attachedQuotes: [{ text: "Removing positional encodings drops BLEU by 1.2.", pageNumber: 6 }],
      attachedMentions: [
        {
          id: "item:PAPER_A",
          kind: "item",
          key: "PAPER_A",
          label: "Attention Is All You Need",
          subtitle: "Vaswani et al. (2017)",
          estimatedTokens: 3200,
        },
      ],
      attachedCommands: [
        {
          id: "skill:critique",
          kind: "skill",
          trigger: "/critique",
          label: "Critique Methodology",
          badge: "Reading",
          skillId: "critique",
        },
        {
          id: "mcp:mcp__semantic_scholar__search",
          kind: "mcp",
          trigger: "/mcp__semantic_scholar__search",
          label: "search",
          badge: "MCP · Semantic Scholar",
          toolName: "mcp__semantic_scholar__search",
          serverName: "Semantic Scholar",
        },
      ],
      now: 1001,
    }).session;
    session = appendNode(session, {
      id: "a1",
      parentId: "u1",
      role: "assistant",
      text: "First draft summary.",
      model: "gpt-6.2-sol",
      reasoning: "Checking Table 3 numbers.",
      reasoningEffort: "medium",
      now: 1002,
    }).session;

    const regen = createRegenerateBranch(session, "a1", {
      model: "claude-sonnet-5-5",
      now: 1003,
    })!;
    session = regen.session;
    session.nodes[regen.newAssistantNode.id]!.parts = [
      { type: "markdown", text: "Second refined summary." },
    ];

    const activeMd = exportSessionToMarkdown(session, {
      exportScope: "active-branch",
      paperTitle: "Transformer Paper",
    });
    expect(activeMd).toContain("# Methodology Review");
    expect(activeMd).toContain("Transformer Paper");
    expect(activeMd).toContain("@Attention Is All You Need");
    expect(activeMd).toContain("/critique");
    expect(activeMd).toContain("/mcp__semantic_scholar__search (Semantic Scholar)");
    expect(activeMd).toContain("Second refined summary.");
    expect(activeMd).not.toContain("First draft summary.");

    // Attached @ mentions & / commands (skills + MCPs) persist cleanly through sanitize + parse round-trip
    const encodedParts = encodeStoreToNoteHtmlParts({
      schemaVersion: 1,
      paperItemKey: "PAPER_MAIN",
      updatedAt: 2000,
      activeSessionId: session.id,
      sessions: { [session.id]: session },
    });
    const decoded = decodeStoreFromNoteHtmlParts(
      encodedParts.map((p) => p.html),
      "PAPER_MAIN",
    );
    expect(decoded?.sessions[session.id]?.nodes["u1"]?.attachedMentions).toEqual([
      {
        id: "item:PAPER_A",
        kind: "item",
        key: "PAPER_A",
        label: "Attention Is All You Need",
        subtitle: "Vaswani et al. (2017)",
        estimatedTokens: 3200,
      },
    ]);
    expect(decoded?.sessions[session.id]?.nodes["u1"]?.attachedCommands).toEqual([
      {
        id: "skill:critique",
        kind: "skill",
        trigger: "/critique",
        label: "Critique Methodology",
        badge: "Reading",
        skillId: "critique",
      },
      {
        id: "mcp:mcp__semantic_scholar__search",
        kind: "mcp",
        trigger: "/mcp__semantic_scholar__search",
        label: "search",
        badge: "MCP · Semantic Scholar",
        toolName: "mcp__semantic_scholar__search",
        serverName: "Semantic Scholar",
      },
    ]);

    const fullMd = exportSessionToMarkdown(session, {
      exportScope: "full-session",
      paperTitle: "Transformer Paper",
    });
    expect(fullMd).toContain("First draft summary.");
    expect(fullMd).toContain("Second refined summary.");
    expect(fullMd).toContain("[Branch 1]");
    expect(fullMd).toContain("[Branch 2]");

    const noteHtml = exportSessionToZoteroNoteHtml(session, {
      exportScope: "active-branch",
      paperTitle: "Transformer Paper",
    });
    expect(noteHtml).toContain('data-prism-export="1"');
    expect(noteHtml).toContain("<h1>Methodology Review</h1>");
    expect(noteHtml).toContain("<blockquote>");
    expect(noteHtml).toContain("Second refined summary.");
  });

  it("decodes and deterministically merges duplicate multi-part note chains created offline on two devices", () => {
    // Device A writes a multi-part note chain at rev=1000
    let sessA = createEmptySession("paper", "Device A Analysis", 1_000, "sess-a");
    for (let i = 0; i < 4; i += 1) {
      sessA = appendNode(sessA, {
        id: `a-${i}`,
        parentId: i === 0 ? null : `a-${i - 1}`,
        role: i % 2 === 0 ? "user" : "assistant",
        text: `Device A turn ${i}: ` + "Transformer attention weights details. ".repeat(40),
        now: 1_000 + i,
      }).session;
    }
    const storeA = {
      schemaVersion: 1 as const,
      paperItemKey: "PAPER_DUP_NOTE",
      updatedAt: 1_500,
      activeSessionId: "sess-a",
      sessions: { "sess-a": sessA },
    };

    // Device B (offline) writes a DIFFERENT multi-part note chain at rev=2000
    let sessB = createEmptySession("paper", "Device B Critique", 2_000, "sess-b");
    for (let i = 0; i < 4; i += 1) {
      sessB = appendNode(sessB, {
        id: `b-${i}`,
        parentId: i === 0 ? null : `b-${i - 1}`,
        role: i % 2 === 0 ? "user" : "assistant",
        text: `Device B turn ${i}: ` + "Ablation study variance analysis. ".repeat(40),
        now: 2_000 + i,
      }).session;
    }
    const storeB = {
      schemaVersion: 1 as const,
      paperItemKey: "PAPER_DUP_NOTE",
      updatedAt: 2_500,
      activeSessionId: "sess-b",
      sessions: { "sess-b": sessB },
    };

    const partsA = encodeStoreToNoteHtmlParts(storeA, { maxNoteChars: 4_000 });
    const partsB = encodeStoreToNoteHtmlParts(storeB, { maxNoteChars: 4_000 });
    expect(partsA.length).toBeGreaterThan(1);
    expect(partsB.length).toBeGreaterThan(1);
    expect(partsA[0]!.html).toContain('data-prism-rev="1500"');
    expect(partsB[0]!.html).toContain('data-prism-rev="2500"');

    // Interleave all parts from BOTH chains (simulating Zotero Sync delivering duplicate child notes!)
    const interleavedHtmls: string[] = [];
    const maxLen = Math.max(partsA.length, partsB.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (partsB[i]) interleavedHtmls.push(partsB[i]!.html);
      if (partsA[i]) interleavedHtmls.push(partsA[i]!.html);
    }

    const decoded = decodeStoreFromNoteHtmlParts(interleavedHtmls, "PAPER_DUP_NOTE");
    expect(decoded).not.toBeNull();
    expect(Object.keys(decoded!.sessions).sort()).toEqual(["sess-a", "sess-b"]);
    expect(Object.keys(decoded!.sessions["sess-a"]!.nodes)).toHaveLength(4);
    expect(Object.keys(decoded!.sessions["sess-b"]!.nodes)).toHaveLength(4);
  });
});
