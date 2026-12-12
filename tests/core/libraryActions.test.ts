import { describe, expect, it } from "vitest";
import {
  getDefaultLibraryActions,
  isLibraryActionVisibleForSelection,
  MAX_LIBRARY_ACTIONS,
  parseLibraryActionsPref,
  renderLibraryActionPrompt,
  resolveEffectiveLibraryActions,
  sanitizeLibraryActionsConfig,
  serializeLibraryActionsPref,
} from "../../src/core/libraryActions";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import { buildSecretFreeSettingsBackup, parseSettingsBackup } from "../../src/core/settingsBackup";
import { buildSettingsSearchCatalog, searchSettings } from "../../src/core/settingsSearch";

describe("libraryActions core engine", () => {
  it("provides all curated Beaver-equivalent default actions localized across all 6 locales", () => {
    const enUS = getDefaultLibraryActions("en-US");
    expect(enUS.map((a) => a.label)).toEqual([
      "Summarize",
      "How does this fit into my library?",
      "Find similar papers",
      "Controlled Auto-Tag",
      "Auto-tag",
      "Sort into collections",
      "Fix metadata",
      "Write a literature review",
      "Create a research table",
      "Open Citation Graph",
      "Create Presentation Slides",
      "Build SOTA Benchmark Explorer",
      "Compare selected papers",
      "Find Consensus & Contradictions",
      "Triage Selected Papers",
      "Highlights to Research Outline",
      "Audit Paper Math & Tables",
      "Toy Reproduction Lab (.ipynb)",
      "Explore Official Code Repo",
      "Run Deep Research (/deep-research)",
      "Diff Papers (What's New?)",
      "Find Open Research Gaps (/research-gaps)",
      "Check Published Venues for Preprints",
      "Prioritize Reading Queue (/reading-queue)",
      "Guided Paper Skim (/guide-read)",
      "Prerequisite Reading Path (/reading-path)",
    ]);

    const auditNumbers = enUS.find((a) => a.id === "builtin-action-audit-numbers");
    expect(auditNumbers?.kind).toBe("audit_numbers");
    expect(auditNumbers?.selectionScope).toBe("single");

    const toyRepro = enUS.find((a) => a.id === "builtin-action-toy-repro");
    expect(toyRepro?.kind).toBe("toy_repro");
    expect(toyRepro?.selectionScope).toBe("single");

    const codeBridge = enUS.find((a) => a.id === "builtin-action-code-bridge");
    expect(codeBridge?.kind).toBe("code_bridge");
    expect(codeBridge?.selectionScope).toBe("single");

    const deepResearch = enUS.find((a) => a.id === "builtin-action-deep-research");
    expect(deepResearch?.kind).toBe("deep_research");
    expect(deepResearch?.selectionScope).toBe("any");

    const paperDiff = enUS.find((a) => a.id === "builtin-action-paper-diff");
    expect(paperDiff?.kind).toBe("paper_diff");
    expect(paperDiff?.selectionScope).toBe("multi");

    const researchGaps = enUS.find((a) => a.id === "builtin-action-research-gaps");
    expect(researchGaps?.kind).toBe("research_gaps");
    expect(researchGaps?.selectionScope).toBe("multi");

    const upgradePreprints = enUS.find((a) => a.id === "builtin-action-upgrade-preprints");
    expect(upgradePreprints?.kind).toBe("upgrade_preprints");
    expect(upgradePreprints?.selectionScope).toBe("any");

    const readingQueue = enUS.find((a) => a.id === "builtin-action-reading-queue");
    expect(readingQueue?.kind).toBe("reading_queue");
    expect(readingQueue?.selectionScope).toBe("any");

    const guidedRead = enUS.find((a) => a.id === "builtin-action-guided-read");
    expect(guidedRead?.kind).toBe("guided_read");
    expect(guidedRead?.selectionScope).toBe("single");

    const readingPath = enUS.find((a) => a.id === "builtin-action-reading-path");
    expect(readingPath?.kind).toBe("reading_path");
    expect(readingPath?.selectionScope).toBe("single");

    const researchTable = enUS.find((a) => a.id === "builtin-action-research-table");
    expect(researchTable?.kind).toBe("extraction_matrix");
    expect(researchTable?.selectionScope).toBe("any");

    const citationGraph = enUS.find((a) => a.id === "builtin-action-citation-graph");
    expect(citationGraph?.kind).toBe("citation_graph");
    expect(citationGraph?.selectionScope).toBe("any");

    const createSlides = enUS.find((a) => a.id === "builtin-action-create-slides");
    expect(createSlides?.kind).toBe("slides_studio");
    expect(createSlides?.selectionScope).toBe("any");

    const benchmarkExplorer = enUS.find((a) => a.id === "builtin-action-benchmark-explorer");
    expect(benchmarkExplorer?.kind).toBe("benchmark_explorer");
    expect(benchmarkExplorer?.selectionScope).toBe("any");

    const compare = enUS.find((a) => a.id === "builtin-action-compare");
    expect(compare?.selectionScope).toBe("multi");

    const contradictions = enUS.find((a) => a.id === "builtin-action-contradictions");
    expect(contradictions?.kind).toBe("contradiction_radar");
    expect(contradictions?.selectionScope).toBe("multi");

    for (const loc of ["en-US", "en-GB", "zh-CN", "zh-HK", "ja-JP", "ko-KR"] as const) {
      const defaults = getDefaultLibraryActions(loc);
      expect(defaults.length).toBe(enUS.length);
      for (const act of defaults) {
        expect(act.label.trim().length).toBeGreaterThan(0);
        if (act.kind === "prompt") {
          expect(act.prompt.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("distinguishes uncustomized defaults from explicitly customized empty or edited lists", () => {
    const uncustomized = parseLibraryActionsPref("");
    expect(uncustomized.customized).toBe(false);
    expect(resolveEffectiveLibraryActions(uncustomized, "zh-CN")[0]?.label).toBe("总结论文");

    // Explicitly removing all actions preserves empty list instead of resurrecting defaults
    const emptyCustomRaw = serializeLibraryActionsPref({ customized: true, actions: [] });
    const parsedEmpty = parseLibraryActionsPref(emptyCustomRaw);
    expect(parsedEmpty.customized).toBe(true);
    expect(resolveEffectiveLibraryActions(parsedEmpty, "en-US")).toEqual([]);

    // Resetting clears the pref back to empty string
    expect(serializeLibraryActionsPref({ customized: false, actions: [] })).toBe("");
  });

  it("sanitizes, deduplicates IDs, drops invalid entries, and caps list length", () => {
    const rawList = [
      { id: "dup", label: "  My Custom Action  ", kind: "prompt", prompt: "Analyze this" },
      { id: "dup", label: "Duplicate ID Action", kind: "prompt", prompt: "Second prompt" },
      { id: "empty-prompt", label: "Invalid prompt action", kind: "prompt", prompt: "   " },
      { id: "matrix-1", label: "Matrix", kind: "extraction_matrix", prompt: "ignored" },
      ...Array.from({ length: 35 }, (_, i) => ({
        id: `extra-${i}`,
        label: `Extra ${i}`,
        kind: "prompt",
        prompt: `Prompt ${i}`,
      })),
    ];

    const config = sanitizeLibraryActionsConfig({ customized: true, actions: rawList });
    expect(config.customized).toBe(true);
    expect(config.actions.length).toBe(MAX_LIBRARY_ACTIONS);
    expect(config.actions[0]?.label).toBe("My Custom Action");
    expect(config.actions[1]?.id).toBe("dup-2");
    expect(config.actions.some((a) => a.id === "empty-prompt")).toBe(false);
    const matrix = config.actions.find((a) => a.id === "matrix-1");
    expect(matrix?.kind).toBe("extraction_matrix");
    expect(matrix?.prompt).toBe("");
  });

  it("evaluates selection visibility rules for single, multi, any, and disabled actions", () => {
    expect(isLibraryActionVisibleForSelection({ enabled: false, selectionScope: "any" }, 1)).toBe(
      false,
    );
    expect(isLibraryActionVisibleForSelection({ enabled: true, selectionScope: "any" }, 0)).toBe(
      false,
    );
    expect(isLibraryActionVisibleForSelection({ enabled: true, selectionScope: "any" }, 1)).toBe(
      true,
    );
    expect(isLibraryActionVisibleForSelection({ enabled: true, selectionScope: "single" }, 1)).toBe(
      true,
    );
    expect(isLibraryActionVisibleForSelection({ enabled: true, selectionScope: "single" }, 2)).toBe(
      false,
    );
    expect(isLibraryActionVisibleForSelection({ enabled: true, selectionScope: "multi" }, 1)).toBe(
      false,
    );
    expect(isLibraryActionVisibleForSelection({ enabled: true, selectionScope: "multi" }, 3)).toBe(
      true,
    );
  });

  it("expands optional prompt placeholders while keeping plain text intact", () => {
    expect(
      renderLibraryActionPrompt("Review {{title}} by {{authors}} ({{year}}) [{{count}}]", {
        title: "Real-Time Chunking",
        authors: "Black et al.",
        year: "2025",
        count: 1,
      }),
    ).toBe("Review Real-Time Chunking by Black et al. (2025) [1]");

    expect(
      renderLibraryActionPrompt("Summarize key takeaways.", { count: 2 }),
    ).toBe("Summarize key takeaways.");
  });

  it("preserves customized libraryActions in settings backup and indexes them in settings search", () => {
    const customConfig = {
      customized: true,
      actions: [
        {
          id: "custom-1",
          label: "Extract hardware specs",
          kind: "prompt" as const,
          prompt: "List robot hardware, sensors, and control frequency.",
          selectionScope: "any" as const,
          sendImmediately: true,
          enabled: true,
          source: "user" as const,
        },
      ],
    };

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
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        uiLocale: "auto",
      },
      researchPersona: DEFAULT_RESEARCH_PERSONA,
      starterPrompts: [],
      libraryActions: customConfig,
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    const parsed = parseSettingsBackup(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.libraryActions?.customized).toBe(true);
      expect(parsed.backup.libraryActions?.actions[0]?.label).toBe("Extract hardware specs");
    }

    const catalog = buildSettingsSearchCatalog({
      locale: "en-US",
      providers: [],
      externalMcpServers: [],
      skills: [],
    });
    const hits = searchSettings(catalog, "right click");
    expect(hits.some((h) => h.entry.id === "general-library-actions")).toBe(true);
  });
});
