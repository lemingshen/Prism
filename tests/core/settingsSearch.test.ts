import { describe, expect, it } from "vitest";
import {
  SETTINGS_SEARCH_TAB_ORDER,
  buildSettingsSearchCatalog,
  groupSettingsSearchResultsByTab,
  searchSettings,
  splitHighlightSegments,
} from "../../src/core/settingsSearch";
import type {
  ExternalMcpServerSummary,
  PrismSkill,
  ProviderProfileSummary,
} from "../../src/core/types";

const SAMPLE_PROVIDERS: ProviderProfileSummary[] = [
  {
    id: "prov-claude",
    name: "Anthropic Research",
    category: "claude",
    apiStyle: "claude",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-opus-4-6",
    apiKeyRequired: true,
    hasApiKey: true,
    capabilities: {
      contextWindow: 200000,
      supportsTools: true,
      supportsVision: true,
      supportsImageOutput: false,
      thinkingStrategy: "anthropic-adaptive",
      reasoningEfforts: ["off", "medium", "high"],
      isEmbeddingModel: false,
    },
  },
  {
    id: "prov-ollama",
    name: "Local Ollama",
    category: "other",
    apiStyle: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen3:14b",
    apiKeyRequired: false,
    hasApiKey: false,
    capabilities: {
      contextWindow: 32768,
      supportsTools: true,
      supportsVision: false,
      supportsImageOutput: false,
      thinkingStrategy: "none",
      reasoningEfforts: ["off"],
      isEmbeddingModel: false,
    },
  },
];

const SAMPLE_MCP: ExternalMcpServerSummary[] = [
  {
    id: "mcp-s2",
    name: "Semantic Scholar MCP",
    transport: "http",
    enabled: true,
    safetyPolicy: "auto-read",
    url: "http://127.0.0.1:8787/mcp",
    hasAuthToken: false,
    health: "connected",
    tools: [
      {
        name: "lookup_citations",
        qualifiedName: "mcp__s2__lookup_citations",
        description: "Find citing papers",
        inputSchema: { type: "object", properties: {} },
      },
    ],
  },
];

const SAMPLE_SKILLS: PrismSkill[] = [
  {
    id: "skill-translate",
    name: "Academic Translation",
    slug: "translate",
    trigger: "/translate",
    description: "Translate passages while preserving equations and technical terms.",
    category: "reading",
    instructions: "Translate faithfully.",
    enabled: true,
    source: "builtin",
    updatedAt: 1700000000000,
  },
  {
    id: "skill-ablation",
    name: "Ablation Audit",
    slug: "ablation",
    trigger: "/ablation",
    description: "Audit experimental controls and ablation tables.",
    category: "research",
    instructions: "Check ablations.",
    enabled: true,
    source: "user",
    updatedAt: 1700000000000,
  },
];

describe("settingsSearch", () => {
  it("covers all 8 Settings tabs in the static catalog", () => {
    const catalog = buildSettingsSearchCatalog({ locale: "en-US" });
    const coveredTabs = new Set(catalog.map((e) => e.tab));
    for (const tab of SETTINGS_SEARCH_TAB_ORDER) {
      expect(coveredTabs.has(tab)).toBe(true);
    }
    expect(catalog.length).toBeGreaterThanOrEqual(25);
  });

  it("returns empty results for blank or whitespace-only queries", () => {
    const catalog = buildSettingsSearchCatalog({ locale: "en-US" });
    expect(searchSettings(catalog, "")).toEqual([]);
    expect(searchSettings(catalog, "   \t  ")).toEqual([]);
  });

  it("finds specific settings by title, keyword, and multi-token query", () => {
    const catalog = buildSettingsSearchCatalog({ locale: "en-US" });

    const translateMatches = searchSettings(catalog, "translation");
    expect(translateMatches.length).toBeGreaterThan(0);
    expect(translateMatches[0]?.entry.anchorId).toBe("general-translation-lang");
    expect(translateMatches[0]?.entry.tab).toBe("general");

    const privacyMatches = searchSettings(catalog, "confidential tag");
    expect(privacyMatches.length).toBeGreaterThan(0);
    expect(privacyMatches[0]?.entry.anchorId).toBe("usage-privacy-tags");
    expect(privacyMatches[0]?.entry.tab).toBe("usage");

    const shortcutMatches = searchSettings(catalog, "hotkey");
    expect(shortcutMatches.some((r) => r.entry.anchorId === "general-shortcut")).toBe(true);

    const feedbackMatches = searchSettings(catalog, "bug report");
    expect(feedbackMatches.some((r) => r.entry.anchorId === "feedback-form")).toBe(true);

    const approvalMatches = searchSettings(catalog, "auto-approve");
    expect(approvalMatches.some((r) => r.entry.anchorId === "general-agent-approval")).toBe(true);
    expect(
      searchSettings(catalog, "assign collection").some(
        (r) => r.entry.anchorId === "general-agent-approval",
      ),
    ).toBe(true);
  });

  it("supports both localized and English keyword queries in non-English locales", () => {
    const zhCatalog = buildSettingsSearchCatalog({ locale: "zh-CN" });

    const byChinese = searchSettings(zhCatalog, "翻译");
    expect(byChinese.some((r) => r.entry.anchorId === "general-translation-lang")).toBe(true);

    const byEnglishAlias = searchSettings(zhCatalog, "font size");
    expect(byEnglishAlias.some((r) => r.entry.anchorId === "general-chat-font")).toBe(true);
    expect(byEnglishAlias.some((r) => r.entry.anchorId === "general-ui-font")).toBe(true);

    const jaCatalog = buildSettingsSearchCatalog({ locale: "ja-JP" });
    const byJapanese = searchSettings(jaCatalog, "プライバシー");
    expect(byJapanese.some((r) => r.entry.tab === "usage")).toBe(true);
  });

  it("indexes dynamic configured providers, external MCP servers, and skills", () => {
    const catalog = buildSettingsSearchCatalog({
      locale: "en-US",
      providers: SAMPLE_PROVIDERS,
      externalMcpServers: SAMPLE_MCP,
      skills: SAMPLE_SKILLS,
    });

    const modelHits = searchSettings(catalog, "qwen3");
    expect(modelHits.length).toBe(1);
    expect(modelHits[0]?.entry.kind).toBe("provider");
    expect(modelHits[0]?.entry.anchorId).toBe("provider-prov-ollama");

    const mcpToolHits = searchSettings(catalog, "lookup_citations");
    expect(mcpToolHits.length).toBe(1);
    expect(mcpToolHits[0]?.entry.kind).toBe("mcp");
    expect(mcpToolHits[0]?.entry.anchorId).toBe("mcp-mcp-s2");

    const skillHits = searchSettings(catalog, "/ablation");
    expect(skillHits.length).toBe(1);
    expect(skillHits[0]?.entry.kind).toBe("skill");
    expect(skillHits[0]?.entry.anchorId).toBe("skill-skill-ablation");
  });

  it("groups search results by tab ordered by highest top relevance", () => {
    const catalog = buildSettingsSearchCatalog({
      locale: "en-US",
      providers: SAMPLE_PROVIDERS,
      externalMcpServers: SAMPLE_MCP,
      skills: SAMPLE_SKILLS,
    });

    const results = searchSettings(catalog, "semantic");
    const groups = groupSettingsSearchResultsByTab(results);
    expect(groups.length).toBeGreaterThanOrEqual(2);
    // Verify each group's results belong exclusively to that group's tab
    for (const g of groups) {
      expect(g.results.every((r) => r.entry.tab === g.tab)).toBe(true);
    }
    // Verify groups are sorted by best result score descending
    for (let i = 1; i < groups.length; i += 1) {
      expect(groups[i - 1]!.results[0]!.score).toBeGreaterThanOrEqual(
        groups[i]!.results[0]!.score,
      );
    }
  });

  it("splits highlight segments cleanly for safe JSX rendering", () => {
    const segments = splitHighlightSegments("Target Translation Language (/translate)", "trans lang");
    expect(segments.map((s) => s.text).join("")).toBe("Target Translation Language (/translate)");
    expect(segments.filter((s) => s.matched).map((s) => s.text)).toEqual([
      "Trans",
      "Lang",
      "trans",
    ]);

    expect(splitHighlightSegments("Chat Font Size", "")).toEqual([
      { text: "Chat Font Size", matched: false },
    ]);
  });
});
