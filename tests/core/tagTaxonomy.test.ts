import { describe, expect, it } from "vitest";
import { getLocalizedSkillDisplay } from "../../src/core/i18n";
import { getDefaultLibraryActions } from "../../src/core/libraryActions";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import {
  buildSecretFreeSettingsBackup,
  parseSettingsBackup,
} from "../../src/core/settingsBackup";
import { buildSettingsSearchCatalog, searchSettings } from "../../src/core/settingsSearch";
import { BUILTIN_RESEARCH_SKILLS } from "../../src/core/skills";
import {
  analyzeLibraryTagHygiene,
  buildControlledAutoTagMarkdownSummary,
  buildControlledTagPrompt,
  buildStarterAcademicTaxonomyConfig,
  buildTaxonomyFromHarvestedTags,
  countTaxonomyStats,
  findEmbeddingTagSynonymClusters,
  mergeTagTaxonomyConfigs,
  parseAiTagSynonymResponse,
  parseTagTaxonomyText,
  sanitizeTagTaxonomyConfig,
  serializeTagTaxonomyToJson,
  serializeTagTaxonomyToMarkdown,
  serializeTagTaxonomyToYaml,
  singularizeTagLeaf,
  validateControlledTagAssignments,
} from "../../src/core/tagTaxonomy";
import type { TagTaxonomyConfig } from "../../src/core/types";

describe("Epic 48 — Controlled-Vocabulary Tag Taxonomy & Hygiene Engine", () => {
  it("sanitizes taxonomy configs, strips internal _ai_ tags, and deduplicates case-insensitively", () => {
    const clean = sanitizeTagTaxonomyConfig({
      strictMode: true,
      maxTagsPerPaper: 99,
      facets: [
        {
          id: "facet-method",
          name: "Method",
          prefix: "method",
          selectionMode: "single",
          maxSelections: 5,
          tags: [
            { tag: "federated-learning", aliases: ["FL", "fl", "FedAvg", "method/federated-learning"] },
            { tag: "method/Federated-Learning" }, // duplicate
            { tag: "_ai_internal" },
          ],
        },
      ],
    });

    expect(clean.strictMode).toBe(true);
    expect(clean.maxTagsPerPaper).toBe(20);
    expect(clean.facets).toHaveLength(1);
    expect(clean.facets[0]!.prefix).toBe("method/");
    expect(clean.facets[0]!.selectionMode).toBe("single");
    expect(clean.facets[0]!.maxSelections).toBe(1);
    expect(clean.facets[0]!.tags).toHaveLength(1);
    expect(clean.facets[0]!.tags[0]!.tag).toBe("method/federated-learning");
    expect(clean.facets[0]!.tags[0]!.aliases).toEqual(["FL", "FedAvg"]);
  });

  it("bootstraps facets from harvested Zotero tags (Zero-LLM) grouping by namespace prefix", () => {
    const harvested = [
      { name: "method/federated-learning", count: 14 },
      { name: "method/diffusion", count: 9 },
      { name: "status/to-read", count: 22 },
      { name: "privacy", count: 7 },
    ];
    const tax = buildTaxonomyFromHarvestedTags(harvested, { groupByPrefix: true });
    expect(tax.facets.map((f) => f.prefix ?? f.name)).toEqual(["method/", "status/", "General"]);
    const methodFacet = tax.facets.find((f) => f.prefix === "method/");
    expect(methodFacet?.tags.map((t) => t.tag)).toEqual([
      "method/federated-learning",
      "method/diffusion",
    ]);

    // Importing into an explicit target facet appends with prefix normalization
    const updated = buildTaxonomyFromHarvestedTags([{ name: "rag", count: 5 }], {
      existingConfig: tax,
      targetFacetId: methodFacet!.id,
    });
    expect(updated.facets.find((f) => f.id === methodFacet!.id)?.tags.map((t) => t.tag)).toContain(
      "method/rag",
    );
  });

  it("round-trips structured taxonomy losslessly across JSON, YAML, and Markdown", () => {
    const starter = buildStarterAcademicTaxonomyConfig();
    starter.strictMode = true;
    starter.maxTagsPerPaper = 7;

    // 1. JSON round-trip
    const jsonText = serializeTagTaxonomyToJson(starter);
    const parsedJson = parseTagTaxonomyText(jsonText);
    expect(parsedJson.ok).toBe(true);
    if (parsedJson.ok) {
      expect(parsedJson.format).toBe("json");
      expect(parsedJson.config.strictMode).toBe(true);
      expect(parsedJson.config.maxTagsPerPaper).toBe(7);
      expect(countTaxonomyStats(parsedJson.config)).toEqual(countTaxonomyStats(starter));
    }

    // 2. YAML round-trip
    const yamlText = serializeTagTaxonomyToYaml(starter);
    const parsedYaml = parseTagTaxonomyText(yamlText);
    expect(parsedYaml.ok).toBe(true);
    if (parsedYaml.ok) {
      expect(parsedYaml.format).toBe("yaml");
      expect(parsedYaml.config.strictMode).toBe(true);
      expect(parsedYaml.config.maxTagsPerPaper).toBe(7);
      expect(parsedYaml.config.facets).toHaveLength(starter.facets.length);
      const methodFacet = parsedYaml.config.facets.find((f) => f.prefix === "method/");
      const flTag = methodFacet?.tags.find((t) => t.tag === "method/federated-learning");
      expect(flTag?.aliases).toEqual(["FL", "FedAvg", "FedProx"]);
      expect(parsedYaml.config.facets.find((f) => f.prefix === "status/")?.selectionMode).toBe(
        "single",
      );
    }

    // 3. Markdown round-trip
    const mdText = serializeTagTaxonomyToMarkdown(starter);
    const parsedMd = parseTagTaxonomyText(mdText);
    expect(parsedMd.ok).toBe(true);
    if (parsedMd.ok) {
      expect(parsedMd.format).toBe("markdown");
      expect(parsedMd.config.strictMode).toBe(true);
      expect(parsedMd.config.maxTagsPerPaper).toBe(7);
      expect(parsedMd.config.facets).toHaveLength(starter.facets.length);
      const methodFacet = parsedMd.config.facets.find((f) => f.prefix === "method/");
      const flTag = methodFacet?.tags.find((t) => t.tag === "method/federated-learning");
      expect(flTag?.aliases).toEqual(["FL", "FedAvg", "FedProx"]);
      expect(parsedMd.config.facets.find((f) => f.prefix === "status/")?.selectionMode).toBe(
        "single",
      );
    }
  });

  it("merges two taxonomy configs without duplicating facets, tags, or aliases", () => {
    const a = buildStarterAcademicTaxonomyConfig();
    const b: TagTaxonomyConfig = {
      strictMode: false,
      facets: [
        {
          id: "custom-method",
          name: "Method",
          prefix: "method/",
          selectionMode: "multi",
          maxSelections: 3,
          tags: [
            { tag: "method/federated-learning", aliases: ["FedSGD"] },
            { tag: "method/lora", description: "Low-rank adaptation", aliases: ["LoRA"] },
          ],
        },
      ],
    };
    const merged = mergeTagTaxonomyConfigs(a, b);
    const methodFacet = merged.facets.find((f) => f.prefix === "method/")!;
    expect(methodFacet.tags.some((t) => t.tag === "method/lora")).toBe(true);
    const fl = methodFacet.tags.find((t) => t.tag === "method/federated-learning")!;
    expect(fl.aliases).toContain("FedAvg");
    expect(fl.aliases).toContain("FedSGD");
  });

  describe("FR-48.2 — validateControlledTagAssignments", () => {
    const baseTaxonomy: TagTaxonomyConfig = {
      strictMode: false,
      maxTagsPerPaper: 6,
      facets: [
        {
          id: "facet-method",
          name: "Method",
          prefix: "method/",
          selectionMode: "multi",
          maxSelections: 2,
          color: "#8b5cf6",
          tags: [
            { tag: "method/federated-learning", aliases: ["FL", "FedAvg"] },
            { tag: "method/transformer", aliases: ["Self-Attention"] },
            { tag: "method/diffusion" },
          ],
        },
        {
          id: "facet-status",
          name: "Status",
          prefix: "status/",
          selectionMode: "single",
          maxSelections: 1,
          color: "#f59e0b",
          tags: [
            { tag: "status/to-read" },
            { tag: "status/key-reference", aliases: ["seminal"] },
          ],
        },
      ],
    };

    const papers = [
      {
        itemKey: "PAPER1",
        title: "FedConv: Heterogeneous Federated Learning",
        abstractSnippet: "We propose heterogeneous convolutional federated learning across edge clients.",
        existingTags: ["method/diffusion"],
      },
    ];

    it("maps synonyms, enforces single-select & multi-select limits, skips existing tags, and leaves new candidates unchecked", () => {
      const prompt = buildControlledTagPrompt({ papers, taxonomy: baseTaxonomy });
      expect(prompt.system).toContain("FLEXIBLE MODE");
      expect(prompt.user).toContain("method/federated-learning");

      const modelJson = JSON.stringify({
        items: [
          {
            itemKey: "PAPER1",
            tags: [
              { tag: "FedAvg", facet: "Method", evidence: "Uses FedAvg-style client aggregation." },
              { tag: "method/transformer", facet: "Method", evidence: "Attention projection layer." },
              { tag: "method/diffusion", facet: "Method", evidence: "Already present — should skip." },
              { tag: "status/to-read", facet: "Status", evidence: "Unread paper." },
              { tag: "seminal", facet: "Status", evidence: "Second single-select tag — must be dropped." },
              { tag: "edge-heterogeneity", facet: "Method", evidence: "Novel concept outside taxonomy." },
            ],
          },
        ],
      });

      const validated = validateControlledTagAssignments({
        rawText: "```json\n" + modelJson + "\n```",
        papers,
        taxonomy: baseTaxonomy,
      });

      expect(validated.results).toHaveLength(1);
      const res = validated.results[0]!;
      // PAPER1 already has `method/diffusion` (1 of 2 allowed in Method), so only 1 new Method tag is permitted!
      // Canonical (`method/transformer`) beats Synonym (`FedAvg` -> `method/federated-learning`) for the remaining Method slot.
      expect(res.controlledTags.map((t) => t.tag)).toEqual([
        "method/transformer",
        "status/to-read",
        "edge-heterogeneity",
      ]);

      const canonTag = res.controlledTags[0]!;
      expect(canonTag.matchKind).toBe("canonical");
      expect(canonTag.selected).toBe(true);
      expect(canonTag.evidence).toContain("Attention");

      const statusTag = res.controlledTags[1]!;
      expect(statusTag.matchKind).toBe("canonical");
      expect(statusTag.selected).toBe(true);

      const newCand = res.controlledTags[2]!;
      expect(newCand.matchKind).toBe("new_candidate");
      expect(newCand.selected).toBe(false); // MUST be unchecked by default!

      const summary = buildControlledAutoTagMarkdownSummary({
        stats: validated.stats,
        strictMode: false,
        modelLabel: "gpt-4o-mini",
      });
      expect(summary).toContain("new candidate");
    });

    it("resolves synonym mappings with mappedFrom metadata and strictly drops unknown tags in Strict Mode", () => {
      const strictTax: TagTaxonomyConfig = { ...baseTaxonomy, strictMode: true };
      const freshPaper = [
        {
          itemKey: "PAPER2",
          title: "Communication-Efficient FL",
          existingTags: [],
        },
      ];
      const modelJson = JSON.stringify({
        items: [
          {
            itemKey: "PAPER2",
            tags: [
              { tag: "FL", facet: "Method", evidence: "Title mentions FL." },
              { tag: "brand-new-invented-tag", facet: "Method", evidence: "Out of taxonomy." },
            ],
          },
        ],
      });

      const validated = validateControlledTagAssignments({
        rawText: modelJson,
        papers: freshPaper,
        taxonomy: strictTax,
      });

      expect(validated.stats.synonymCount).toBe(1);
      expect(validated.stats.newCandidateCount).toBe(0);
      expect(validated.stats.droppedStrictCount).toBe(1);

      const tag = validated.results[0]!.controlledTags[0]!;
      expect(tag.tag).toBe("method/federated-learning");
      expect(tag.matchKind).toBe("synonym");
      expect(tag.mappedFrom).toBe("FL");
      expect(tag.selected).toBe(true);
    });

    it("handles case-mismatched/duplicate itemKeys and root-level single-paper tags from small/fast models", () => {
      const singlePaper = [
        {
          itemKey: "AB12CD34",
          title: "Attention Is All You Need",
          existingTags: [],
        },
      ];

      // Root-level `{ tags: [...] }` without `items` wrapper
      const rootFallback = validateControlledTagAssignments({
        rawText: JSON.stringify({
          tags: [{ tag: "Self-Attention", facet: "Method", evidence: "Introduces Transformer." }],
        }),
        papers: singlePaper,
        taxonomy: baseTaxonomy,
      });
      expect(rootFallback.results).toHaveLength(1);
      expect(rootFallback.results[0]!.controlledTags[0]!.tag).toBe("method/transformer");

      // Duplicate & lowercased itemKey entries merged into 1 single paper card
      const dupMerged = validateControlledTagAssignments({
        rawText: JSON.stringify({
          items: [
            { itemKey: "ab12cd34", tags: [{ tag: "method/transformer", evidence: "Part 1" }] },
            { itemKey: "AB12CD34", tags: [{ tag: "status/to-read", evidence: "Part 2" }] },
          ],
        }),
        papers: singlePaper,
        taxonomy: baseTaxonomy,
      });
      expect(dupMerged.results).toHaveLength(1);
      expect(dupMerged.results[0]!.addTags).toEqual(["method/transformer", "status/to-read"]);
    });
  });

  describe("FR-48.3 — Offline Tag Hygiene Analyzer & Optional AI Semantic Helpers", () => {
    it("detects case/punctuation variants, singular/plural duplicates, taxonomy aliases, orphans, and unmapped tags without false positives", () => {
      const taxonomy = buildStarterAcademicTaxonomyConfig();
      const harvested = [
        { name: "deep-learning", count: 12 },
        { name: "Deep Learning", count: 5 },
        { name: "deep_learning", count: 2 },
        { name: "transformer", count: 10 },
        { name: "transformers", count: 3 },
        { name: "matrix", count: 4 },
        { name: "matrices", count: 2 },
        { name: "FL", count: 8 }, // matches taxonomy alias -> method/federated-learning
        { name: "method/federated-learning", count: 6 },
        { name: "bias", count: 5 }, // should NOT singularize to "bia"
        { name: "biases", count: 2 }, // SHOULD singularize to "bias"
        { name: "status", count: 4 }, // should NOT singularize to "statu"
        { name: "one-off-typo-tag", count: 1 }, // orphan
      ];

      expect(singularizeTagLeaf("bias")).toBe("bias");
      expect(singularizeTagLeaf("biases")).toBe("bias");
      expect(singularizeTagLeaf("status")).toBe("status");
      expect(singularizeTagLeaf("statuses")).toBe("status");
      expect(singularizeTagLeaf("transformers")).toBe("transformer");
      expect(singularizeTagLeaf("studies")).toBe("study");
      expect(singularizeTagLeaf("matrices")).toBe("matrix");

      const report = analyzeLibraryTagHygiene(harvested, taxonomy, 1);
      expect(report.totalTags).toBe(harvested.length);

      // 1. Taxonomy alias merge (`FL` -> `method/federated-learning`)
      const aliasMerge = report.mergeSuggestions.find((m) => m.reason === "taxonomy_alias");
      expect(aliasMerge).toBeDefined();
      expect(aliasMerge?.targetTag).toBe("method/federated-learning");
      expect(aliasMerge?.sourceTags.map((s) => s.name)).toEqual(["FL"]);
      expect(aliasMerge?.affectedItemEstimate).toBe(8);

      // 2. Case/punctuation variants (`Deep Learning` + `deep_learning` -> `deep-learning`)
      const caseMerge = report.mergeSuggestions.find((m) => m.reason === "case_punctuation");
      expect(caseMerge).toBeDefined();
      expect(caseMerge?.targetTag).toBe("deep-learning");
      expect(caseMerge?.sourceTags.map((s) => s.name).sort()).toEqual([
        "Deep Learning",
        "deep_learning",
      ]);
      expect(caseMerge?.affectedItemEstimate).toBe(7);

      // 3. Singular/plural duplicates (`transformers` -> `transformer`, `matrices` -> `matrix`, `biases` -> `bias`)
      const pluralMerges = report.mergeSuggestions.filter((m) => m.reason === "singular_plural");
      expect(pluralMerges).toHaveLength(3);
      expect(pluralMerges.some((m) => m.targetTag === "transformer" && m.sourceTags[0]!.name === "transformers")).toBe(true);
      expect(pluralMerges.some((m) => m.targetTag === "matrix" && m.sourceTags[0]!.name === "matrices")).toBe(true);
      expect(pluralMerges.some((m) => m.targetTag === "bias" && m.sourceTags[0]!.name === "biases")).toBe(true);

      // 4. Orphan single-use tag
      expect(report.orphanTags.some((o) => o.name === "one-off-typo-tag" && !o.inTaxonomy)).toBe(
        true,
      );

      // 5. Unmapped tags & coverage %
      expect(report.unmappedTags.some((u) => u.name === "deep-learning")).toBe(true);
      expect(report.unmappedTags.some((u) => u.name === "method/federated-learning")).toBe(false);
      expect(report.taxonomyCoveragePct).toBeGreaterThan(0);
    });

    it("parses Fast-LLM semantic synonym suggestions and clusters local embedding vectors", () => {
      const taxonomy = buildStarterAcademicTaxonomyConfig();
      const tags = [
        { name: "LLM", count: 14 },
        { name: "Large Language Models", count: 6 },
        { name: "Vision Transformer", count: 4 },
      ];

      const aiMerges = parseAiTagSynonymResponse({
        rawText: JSON.stringify({
          merges: [
            {
              targetTag: "LLM",
              sourceTags: ["Large Language Models", "Hallucinated-Nonexistent-Tag"],
              confidence: 0.94,
              rationale: "Abbreviation and expanded form of the same concept.",
            },
          ],
        }),
        harvestedTags: tags,
        taxonomy,
      });
      expect(aiMerges).toHaveLength(1);
      expect(aiMerges[0]!.targetTag).toBe("LLM");
      expect(aiMerges[0]!.sourceTags.map((s) => s.name)).toEqual(["Large Language Models"]);
      expect(aiMerges[0]!.selected).toBe(true);

      const embMerges = findEmbeddingTagSynonymClusters({
        tagVectors: [
          { name: "LLM", vector: [1, 0, 0] },
          { name: "Large Language Models", vector: [0.98, 0.19, 0] },
          { name: "Vision Transformer", vector: [0, 0, 1] },
        ],
        harvestedTags: tags,
        taxonomy,
        minSimilarity: 0.86,
      });
      expect(embMerges).toHaveLength(1);
      expect(embMerges[0]!.targetTag).toBe("LLM");
      expect(embMerges[0]!.sourceTags[0]!.name).toBe("Large Language Models");
    });
  });

  describe("Integration: Skill, Library Action, Settings Backup & Search", () => {
    it("registers /controlled-tag skill localized in all 6 locales and Controlled Auto-Tag library action", () => {
      const skill = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-controlled-tag");
      expect(skill).toBeDefined();
      expect(skill?.trigger).toBe("/controlled-tag");

      for (const locale of ["en-US", "en-GB", "zh-CN", "zh-HK", "ja-JP", "ko-KR"] as const) {
        const display = getLocalizedSkillDisplay(skill!, locale);
        expect(display.name.trim().length).toBeGreaterThan(2);
        expect(display.description.trim().length).toBeGreaterThan(10);

        const actions = getDefaultLibraryActions(locale);
        const action = actions.find((a) => a.id === "builtin-action-controlled-auto-tag");
        expect(action).toBeDefined();
        expect(action?.kind).toBe("controlled_auto_tag");
      }
    });

    it("round-trips tagTaxonomy inside Secret-Free Settings Backup and indexes it in Settings Search", () => {
      const starter = buildStarterAcademicTaxonomyConfig();
      const backup = buildSecretFreeSettingsBackup({
        version: "2.2.1",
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
        tagTaxonomy: starter,
        inboundMcpMode: "disabled",
        externalMcpServers: [],
        allSkills: [],
      });

      const parsed = parseSettingsBackup(JSON.stringify(backup));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.backup.tagTaxonomy?.facets).toHaveLength(starter.facets.length);
        expect(countTaxonomyStats(parsed.backup.tagTaxonomy!)).toEqual(countTaxonomyStats(starter));
      }

      const catalog = buildSettingsSearchCatalog({ locale: "en-US" });
      const hits = searchSettings(catalog, "tag taxonomy hygiene");
      expect(hits.some((h) => h.entry.anchorId === "general-tag-taxonomy")).toBe(true);
    });
  });
});
