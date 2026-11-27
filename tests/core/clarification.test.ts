import { describe, expect, it } from "vitest";
import {
  applyCompletedStreamToStore,
  overlayActiveStreamOnStore,
  upsertClarificationList,
  type ActiveStreamState,
} from "../../src/core/chat/activeStream";
import {
  appendNode,
  createEmptySession,
  createEmptyStore,
  parsePaperChatStore,
  replaceClarificationInStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import {
  buildClarificationSummary,
  buildProactiveClarificationPromptHint,
  detectProactiveClarificationCue,
  formatClarificationToolResult,
  normalizeClarificationAnswers,
  parseClarificationToolArgs,
} from "../../src/core/clarification";
import type { ClarificationRequest } from "../../src/core/types";
import { BUILTIN_ZOTERO_TOOLS, executeBuiltinZoteroTool } from "../../src/host/builtinTools";

describe("Interactive Agent Clarification Questions (ask_user_questions)", () => {
  it("normalizes structured and string options, strips (Recommended) markers, deduplicates, and drops redundant Other options", () => {
    const parsed = parseClarificationToolArgs({
      title: "Before I organize these papers",
      questions: [
        {
          header: "Scope",
          question: "Which papers should I include?",
          options: [
            {
              label: "(Recommended) Current collection only",
              description: "Only the 12 papers in Federated Learning",
            },
            { label: "Entire Zotero library", description: "Search every collection" },
            { label: "Other..." },
          ],
        },
        {
          header: "Focus",
          question: "Which aspects should I highlight?",
          is_multi_select: true,
          options: ["Methodology (Recommended)", "Benchmarks", "Limitations", "Benchmarks"],
        },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.title).toBe("Before I organize these papers");
    expect(parsed.questions).toHaveLength(2);

    const [q1, q2] = parsed.questions;
    expect(q1!.header).toBe("Scope");
    expect(q1!.multiSelect).toBe(false);
    expect(q1!.allowOther).toBe(true);
    expect(q1!.options).toHaveLength(2);
    expect(q1!.options[0]!.label).toBe("Current collection only");
    expect(q1!.options[0]!.recommended).toBe(true);
    expect(q1!.options[0]!.description).toContain("Federated Learning");

    expect(q2!.multiSelect).toBe(true);
    expect(q2!.options.map((o) => o.label)).toEqual(["Methodology", "Benchmarks", "Limitations"]);
    expect(q2!.options[0]!.recommended).toBe(true);
  });

  it("rejects empty questions or questions with fewer than 2 distinct choices", () => {
    expect(parseClarificationToolArgs({ questions: [] }).ok).toBe(false);
    expect(
      parseClarificationToolArgs({
        questions: [{ question: "Proceed?", options: [{ label: "Only one" }] }],
      }).ok,
    ).toBe(false);
  });

  it("validates single-select, multi-select, and custom Other answers and formats structured JSON tool output", () => {
    const parsed = parseClarificationToolArgs({
      title: "Clarify review",
      questions: [
        {
          id: "scope",
          header: "Scope",
          question: "Which papers?",
          options: [
            { label: "Active paper", recommended: true },
            { label: "Whole collection" },
          ],
        },
        {
          id: "sections",
          header: "Sections",
          question: "Which sections?",
          multiSelect: true,
          options: [{ label: "Methods" }, { label: "Results" }, { label: "Limitations" }],
        },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const partial = normalizeClarificationAnswers(parsed, [
      { questionId: "scope", selectedLabels: ["Active paper"] },
    ]);
    expect(partial.allAnswered).toBe(false);
    expect(partial.answeredCount).toBe(1);
    expect(partial.unansweredIds).toEqual(["sections"]);

    const full = normalizeClarificationAnswers(parsed, [
      { questionId: "scope", selectedLabels: ["Active paper"], otherText: "Top 5 cited papers" },
      { questionId: "sections", selectedLabels: ["Methods", "Limitations", "InvalidOption"] },
    ]);
    expect(full.allAnswered).toBe(true);
    // Single-select custom Other text supersedes preset choice
    expect(full.answers[0]).toEqual({
      questionId: "scope",
      selectedLabels: [],
      otherText: "Top 5 cited papers",
    });
    // Invalid option labels are stripped
    expect(full.answers[1]).toEqual({
      questionId: "sections",
      selectedLabels: ["Methods", "Limitations"],
    });

    const jsonOut = JSON.parse(
      formatClarificationToolResult(
        { id: "clarify-1", title: parsed.title, questions: parsed.questions },
        { status: "answered", answers: full.answers },
      ),
    ) as { status: string; answers: Array<{ questionId: string; selected: unknown }> };
    expect(jsonOut.status).toBe("answered");
    expect(jsonOut.answers[0]?.selected).toBe("Top 5 cited papers");
    expect(jsonOut.answers[1]?.selected).toEqual(["Methods", "Limitations"]);

    const skippedOut = JSON.parse(
      formatClarificationToolResult(
        { id: "clarify-1", title: parsed.title, questions: parsed.questions },
        { status: "skipped" },
      ),
    ) as { status: string; note: string };
    expect(skippedOut.status).toBe("skipped");
    expect(skippedOut.note).toContain("recommended defaults");
  });

  it("overlays live pending clarifications across tab switches and never persists stuck pending cards", () => {
    const baseStore = createEmptyStore("ITEM1");
    const sess = createEmptySession("paper", "Test", 1000);
    const { session: s1, node: uNode } = appendNode(sess, {
      parentId: null,
      role: "user",
      text: "Organize my library",
      now: 1000,
    });
    const { session: s2, node: aNode } = appendNode(s1, {
      parentId: uNode.id,
      role: "assistant",
      text: "",
      now: 1001,
    });
    const store = {
      ...baseStore,
      activeSessionId: s2.id,
      sessions: { [s2.id]: s2 },
    };

    const pendingClar: ClarificationRequest = {
      id: "clarify-abc",
      requestId: "req-1",
      title: "Choose organization style",
      questions: [
        {
          id: "q1",
          header: "Style",
          question: "How should papers be grouped?",
          options: [
            { id: "q1-opt1", label: "By methodology", recommended: true },
            { id: "q1-opt2", label: "By application domain" },
          ],
          multiSelect: false,
          allowOther: true,
        },
      ],
      status: "pending",
      createdAt: 1002,
      updatedAt: 1002,
    };

    const stream: ActiveStreamState = {
      requestId: "req-1",
      storeKey: "ITEM1",
      sessionId: s2.id,
      assistantNodeId: aNode.id,
      scope: "paper",
      model: "claude-sonnet-5-5",
      text: "",
      reasoning: "",
      isReasoningActive: false,
      accumulatedReasoningMs: 0,
      activeReasoningSegmentStartAt: null,
      toolActivities: [],
      proposals: [],
      clarifications: upsertClarificationList([], pendingClar),
      ephemeralImages: [],
      ephemeralAudios: [],
    };

    // Live overlay preserves pending clarification when returning to the paper tab
    const overlaid = overlayActiveStreamOnStore(store, stream, 1005);
    expect(overlaid.sessions[s2.id]!.nodes[aNode.id]!.clarifications?.[0]?.status).toBe("pending");

    // Serialization never writes a stuck "pending" clarification to disk
    const serialized = sanitizeStoreForPersistence(overlaid);
    const reparsed = parsePaperChatStore(serialized, "ITEM1");
    expect(reparsed).not.toBeNull();
    expect(reparsed!.sessions[s2.id]!.nodes[aNode.id]!.clarifications?.[0]?.status).toBe(
      "cancelled",
    );

    // Answering via replaceClarificationInStore updates and persists answered state cleanly
    const answeredClar: ClarificationRequest = {
      ...pendingClar,
      status: "answered",
      answers: [{ questionId: "q1", selectedLabels: ["By methodology"] }],
      updatedAt: 1010,
    };
    const { store: updatedStore, changed } = replaceClarificationInStore(overlaid, answeredClar);
    expect(changed).toBe(true);
    expect(updatedStore.sessions[s2.id]!.nodes[aNode.id]!.clarifications?.[0]?.status).toBe(
      "answered",
    );
    expect(buildClarificationSummary(answeredClar)).toContain("answered");

    // Completing stream preserves answered clarifications while cancelling any stray pending ones
    stream.clarifications = upsertClarificationList(stream.clarifications, answeredClar);
    const completed = applyCompletedStreamToStore(
      updatedStore,
      stream,
      { finalText: "Done!", model: "claude-sonnet-5-5" },
      1020,
    );
    expect(completed?.sessions[s2.id]!.nodes[aNode.id]!.clarifications?.[0]?.status).toBe("answered");
  });

  it("registers ask_user_questions in BUILTIN_ZOTERO_TOOLS and executes pause/resume cleanly", async () => {
    const def = BUILTIN_ZOTERO_TOOLS.find((t) => t.name === "ask_user_questions");
    expect(def).toBeDefined();

    const fakeWin = {} as unknown as Window;
    const res = await executeBuiltinZoteroTool(
      fakeWin,
      {
        id: "call-clarify-1",
        name: "ask_user_questions",
        argumentsJson: "{}",
        parsedArguments: {
          title: "Annotation focus",
          questions: [
            {
              header: "Focus",
              question: "What should I highlight?",
              options: [
                { label: "Key findings & claims", recommended: true },
                { label: "Methodology & equations" },
              ],
            },
          ],
        },
      },
      {
        onRequestClarification: async ({ questions }) => ({
          id: "clarify-live-1",
          status: "answered",
          answers: [{ questionId: questions[0]!.id, selectedLabels: ["Methodology & equations"] }],
        }),
      },
    );

    expect(res.isError).toBeUndefined();
    const body = JSON.parse(res.content) as {
      status: string;
      answers: Array<{ selected: string }>;
    };
    expect(body.status).toBe("answered");
    expect(body.answers[0]?.selected).toBe("Methodology & equations");
  });

  it("proactively triggers general Discover → Clarify → Act cues across arbitrary MCP actions, built-in actions, organization, and deliverables while staying silent on factual, read-only, or fully-specified prompts", () => {
    // General external MCP write/create actions across ANY service (TickTick, Notion, GitHub, Calendar, etc.)
    const mcpTaskCue = detectProactiveClarificationCue(
      "Can you please create a task about reading this paper?",
      { hasExplicitMcpServer: true },
    );
    expect(mcpTaskCue?.category).toBe("underspecified_external_action");
    expect(buildProactiveClarificationPromptHint(mcpTaskCue!)).toContain("Discover → Clarify → Act");
    expect(buildProactiveClarificationPromptHint(mcpTaskCue!)).toContain("ask_user_questions");

    expect(
      detectProactiveClarificationCue("Save a summary page for this paper to Notion", {
        hasExplicitMcpServer: true,
      })?.category,
    ).toBe("underspecified_external_action");
    expect(
      detectProactiveClarificationCue("Schedule a reading block for this paper", {
        hasExplicitMcpServer: true,
      })?.category,
    ).toBe("underspecified_external_action");
    expect(
      detectProactiveClarificationCue("Create an issue for this follow-up idea", {
        hasExplicitMcpServer: true,
      })?.category,
    ).toBe("underspecified_external_action");

    // Even without an explicitly attached MCP pill, general underspecified actions/organization/deliverables trigger
    expect(
      detectProactiveClarificationCue("Can you please create a task about reading this paper?")
        ?.category,
    ).toBe("underspecified_action");
    expect(
      detectProactiveClarificationCue("Organize my Zotero library and clean up tags")?.category,
    ).toBe("underspecified_organization");
    expect(detectProactiveClarificationCue("帮我整理一下文献库和分类标签")?.category).toBe(
      "underspecified_organization",
    );
    expect(detectProactiveClarificationCue("Write a literature review on this topic")?.category).toBe(
      "underspecified_deliverable",
    );
    expect(detectProactiveClarificationCue("帮我写一篇相关工作的文献综述")?.category).toBe(
      "underspecified_deliverable",
    );
    expect(detectProactiveClarificationCue("Annotate this paper")?.category).toBe(
      "underspecified_action",
    );
    expect(detectProactiveClarificationCue("帮我批注这篇论文")?.category).toBe(
      "underspecified_action",
    );
    expect(
      detectProactiveClarificationCue("Find recent related papers online and import them")?.category,
    ).toBe("underspecified_action");
    expect(detectProactiveClarificationCue("帮我搜一些最新的相关论文并导入")?.category).toBe(
      "underspecified_action",
    );
    expect(
      detectProactiveClarificationCue("Compare this with related papers in my library")?.category,
    ).toBe("underspecified_deliverable");

    // Read-only queries, factual QA, and already-specified actions must NOT trigger interruptions
    expect(
      detectProactiveClarificationCue("List my upcoming tasks", { hasExplicitMcpServer: true }),
    ).toBeNull();
    expect(
      detectProactiveClarificationCue(
        "Create a task in Research list due tomorrow with tag #reading and high priority",
        { hasExplicitMcpServer: true },
      ),
    ).toBeNull();
    expect(detectProactiveClarificationCue("What dataset does Table 2 use?")).toBeNull();
    expect(detectProactiveClarificationCue("Summarize page 3 of this paper")).toBeNull();
    expect(detectProactiveClarificationCue("Translate the abstract to Chinese")).toBeNull();
    expect(
      detectProactiveClarificationCue("Highlight the limitations on page 9 in red"),
    ).toBeNull();
    expect(
      detectProactiveClarificationCue("Please import MoViD into my library and assign a collection"),
    ).toBeNull();
    expect(
      detectProactiveClarificationCue(
        'Import "Attention Is All You Need" (arXiv:1706.03762) into Transformers',
      ),
    ).toBeNull();
    expect(
      detectProactiveClarificationCue("Assign this paper to the Federated Learning collection"),
    ).toBeNull();
    expect(
      detectProactiveClarificationCue("Compare this with related papers", {
        hasAttachedMentions: true,
      }),
    ).toBeNull();
    expect(
      detectProactiveClarificationCue("Organize my library", { hasDisablingSkill: true }),
    ).toBeNull();
  });
});
