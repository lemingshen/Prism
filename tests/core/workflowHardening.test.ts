import { describe, expect, it } from "vitest";
import { getBuiltinReadOperationForTool } from "../../src/core/agentApproval";
import { extractStructuredCitations } from "../../src/core/citations";
import { detectProactiveClarificationCue } from "../../src/core/clarification";
import {
  parseExtractionModelResponseDetailed,
  repairExtractionJson,
} from "../../src/core/extraction";
import { getDefaultLibraryActions } from "../../src/core/libraryActions";
import { normalizeDiscoveredMcpTools } from "../../src/core/mcpProtocol";
import { normalizeToolParametersSchema } from "../../src/core/providers/adapters";
import {
  detectImageGenerationIntent,
  isLightweightRoutineChatTurn,
} from "../../src/core/providers/routing";
import {
  BUILTIN_RESEARCH_SKILLS,
  parseSkillMarkdown,
  serializeSkillToMarkdown,
} from "../../src/core/skills";
import {
  getDefaultPaperStarters,
  getDefaultSynthesisStarters,
} from "../../src/core/starterPrompts";
import type { ResolvedUiLocale } from "../../src/core/i18n";

const ALL_LOCALES: ResolvedUiLocale[] = ["en-US", "en-GB", "zh-CN", "zh-HK", "ja-JP", "ko-KR"];

describe("Pre-release Prompt, Skill, Schema & Agent Workflow Integrity", () => {
  it("ensures every default starter prompt across all 6 locales references a valid built-in skill & trigger", () => {
    const skillIds = new Set(BUILTIN_RESEARCH_SKILLS.map((s) => s.id));
    const skillTriggers = new Set(BUILTIN_RESEARCH_SKILLS.map((s) => s.trigger.toLowerCase()));

    for (const locale of ALL_LOCALES) {
      const allStarters = [
        ...getDefaultPaperStarters(locale),
        ...getDefaultSynthesisStarters(locale),
      ];
      for (const starter of allStarters) {
        if (starter.skillId) {
          expect(skillIds.has(starter.skillId), `${locale} starter ${starter.id} -> ${starter.skillId}`).toBe(true);
        }
        const slashMatch = starter.prompt.trim().match(/^(\/[a-z0-9][a-z0-9_-]*)\b/i);
        if (slashMatch?.[1]) {
          expect(
            skillTriggers.has(slashMatch[1].toLowerCase()),
            `${locale} starter ${starter.id} trigger ${slashMatch[1]}`,
          ).toBe(true);
        }
      }
    }
  });

  it("ensures every built-in Library Action references valid skills and does not false-trigger proactive clarification", () => {
    const skillIds = new Set(BUILTIN_RESEARCH_SKILLS.map((s) => s.id));
    for (const locale of ALL_LOCALES) {
      const actions = getDefaultLibraryActions(locale);
      for (const action of actions) {
        if (action.skillId) {
          expect(skillIds.has(action.skillId), `${locale} action ${action.id}`).toBe(true);
        }
        const cue = detectProactiveClarificationCue(action.prompt, {
          hasAttachedMentions: true,
          hasExplicitSkill: Boolean(action.skillId),
        });
        expect(cue, `${locale} action ${action.id} should not trigger clarification`).toBeNull();
      }
    }
  });

  it("classifies dynamic read/web/image approval operations accurately", () => {
    expect(getBuiltinReadOperationForTool("inspect_library_metadata_issues")).toBe("read_library");
    expect(
      getBuiltinReadOperationForTool("inspect_library_metadata_issues", { lookupExternal: true }),
    ).toBe("web_lookup");
    expect(getBuiltinReadOperationForTool("generate_image")).toBe("web_lookup");
    expect(getBuiltinReadOperationForTool("load_skill")).toBe("read_library");
  });

  it("enforces validPages, preserves valid JSON \\n/\\t escapes, and matches CJK column names in extraction", () => {
    const repaired = repairExtractionJson('{"a":"Line 1\\nLine 2\\tEnd","b":"Uses \\beta and \\pi_0"}');
    const parsed = JSON.parse(repaired) as { a: string; b: string };
    expect(parsed.a).toBe("Line 1\nLine 2\tEnd");
    expect(parsed.b).toBe("Uses \\beta and \\pi_0");

    const res = parseExtractionModelResponseDetailed(
      '{"cells":{"数据集":{"value":"LIBERO-10","pageNumber":99,"quoteSnippet":"LIBERO benchmark"}}}',
      [{ id: "col_ds", name: "数据集", instruction: "Extract dataset" }],
      { itemKey: "ITEM1", validPages: new Set([1, 2, 3, 4, 5]) },
    );
    expect(res.parsedOk).toBe(true);
    expect(res.cells.col_ds?.value).toBe("LIBERO-10");
    expect(res.cells.col_ds?.pageNumber).toBeUndefined();
  });

  it("parses string pageNumber, multi-citation [1, 2] fallback, and suppresses numeric hijacking on translate turns", () => {
    const catalog = [
      {
        sourceId: "S1",
        itemKey: "P1",
        pageNumber: 4,
        pageIndex: 3,
        paperTitle: "Paper One",
        excerpt: "Action chunking executes smoothly in real time.",
      },
      {
        sourceId: "S2",
        itemKey: "P1",
        pageNumber: 7,
        pageIndex: 6,
        paperTitle: "Paper One",
        excerpt: "Latency drops by 4x on Jetson Orin.",
      },
    ];

    const withStringPage = extractStructuredCitations(
      'Real-time control [1].\n<!--prism-citations\n[{"id":"1","itemKey":"P1","pageNumber":"4","quoteSnippet":"Action chunking executes smoothly"}]\n-->',
      catalog,
    );
    expect(withStringPage.citations[0]?.pageNumber).toBe(4);

    const multiFallback = extractStructuredCitations(
      "Both latency and chunking improve [1, 2].",
      catalog,
    );
    expect(multiFallback.citations.map((c) => c.id)).toEqual(["1", "2"]);

    const translated = extractStructuredCitations(
      "正如文献 [1] 和 [2] 所示，该方法具有优势。",
      catalog,
      { disableNumericFallback: true },
    );
    expect(translated.citations).toHaveLength(0);
  });

  it("does not hijack Mermaid/SVG diagram requests into raster image generation or downgrade MCP requests to fast", () => {
    expect(detectImageGenerationIntent("Create a Mermaid flowchart of the training pipeline")).toBe(
      false,
    );
    expect(detectImageGenerationIntent("Draw an SVG architecture diagram")).toBe(false);
    expect(detectImageGenerationIntent("Generate a high-resolution scientific illustration")).toBe(
      true,
    );

    expect(
      isLightweightRoutineChatTurn({
        userPromptText: "translate this summary and add to Notion",
        hasExplicitMcpOrToolRequest: true,
        hasImages: false,
        scope: "paper",
      }),
    ).toBe(false);
  });

  it("sanitizes complex MCP JSON schemas ($defs/$ref, nullable type arrays, tuple items, orphan required) and deduplicates tool names", () => {
    const normalized = normalizeToolParametersSchema({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      $defs: {
        Tag: { type: ["string", "null"], description: "Tag value" },
      },
      type: "object",
      properties: {
        tags: { type: "array" },
        pair: { type: "array", items: [{ type: "string" }, { type: "number" }] },
        primaryTag: { $ref: "#/$defs/Tag" },
      },
      required: ["tags", "nonexistent_orphan"],
    });

    const props = normalized.properties as Record<string, Record<string, unknown>>;
    expect(props.tags?.items).toEqual({ type: "string" });
    expect(props.pair?.items).toEqual({ anyOf: [{ type: "string" }, { type: "number" }] });
    expect(props.primaryTag).toEqual({ type: "string", description: "Tag value" });
    expect(normalized.required).toEqual(["tags"]);

    const tools = normalizeDiscoveredMcpTools("srv", [
      { name: "files.read", description: "Dot read" },
      { name: "files_read", description: "Underscore read" },
    ]);
    expect(tools).toHaveLength(2);
    expect(tools[0]!.qualifiedName).not.toBe(tools[1]!.qualifiedName);
    expect(tools[1]!.qualifiedName.length).toBeLessThanOrEqual(64);
  });

  it("round-trips quoted YAML metadata in SKILL.md without accumulating escape backslashes", () => {
    const serialized = serializeSkillToMarkdown({
      id: "custom-quote-test",
      name: 'Analyze "Edge" Cases',
      slug: "edge-cases",
      trigger: "/edge-cases",
      description: 'Check "quoted" behavior',
      category: "custom",
      instructions: "Inspect edge cases.",
      enabled: true,
      source: "user",
      updatedAt: 1,
    });
    const parsed = parseSkillMarkdown(serialized);
    expect(parsed?.name).toBe('Analyze "Edge" Cases');
    expect(parsed?.description).toBe('Check "quoted" behavior');
  });
});
