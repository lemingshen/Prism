import { describe, expect, it } from "vitest";
import {
  buildExplainSelectionPrompt,
  buildPersonaAndLanguageSystemPrompt,
  buildTranslateSelectionPrompt,
  DEFAULT_RESEARCH_PERSONA,
  MAX_COLLECTION_INSTRUCTION_CHARS,
  MAX_CUSTOM_LANGUAGE_CHARS,
  MAX_GLOBAL_PERSONA_CHARS,
  parseResearchPersonaPref,
  resolveActivePersonaForContext,
  resolveTargetResponseLanguage,
  resolveTargetTranslationLanguage,
  sanitizeResearchPersonaConfig,
  summarizeActivePersonaTooltip,
} from "../../src/core/persona";
import { BUILTIN_RESEARCH_SKILLS, extractExplicitSlashInvocations } from "../../src/core/skills";
import { BUILTIN_ZOTERO_TOOLS } from "../../src/host/builtinTools";
import type { ResearchPersonaConfig } from "../../src/core/types";

describe("Research Persona, Response Language & Academic Translation (Epic 11)", () => {
  it("sanitizes and clamps persisted persona preferences safely", () => {
    const oversizedGlobal = "x".repeat(MAX_GLOBAL_PERSONA_CHARS + 200);
    const oversizedCol = "y".repeat(MAX_COLLECTION_INSTRUCTION_CHARS + 100);
    const oversizedLang = "z".repeat(MAX_CUSTOM_LANGUAGE_CHARS + 50);

    const sanitized = sanitizeResearchPersonaConfig({
      enabled: false,
      globalInstructions: `  ${oversizedGlobal}\r\n  `,
      collectionInstructions: {
        " COL_A ": `  ${oversizedCol}  `,
        COL_EMPTY: "   ",
        "": "ignored",
      },
      responseLanguage: "custom",
      customResponseLanguage: `  ${oversizedLang}  `,
    });

    expect(sanitized.enabled).toBe(false);
    expect(sanitized.globalInstructions.length).toBe(MAX_GLOBAL_PERSONA_CHARS);
    expect(Object.keys(sanitized.collectionInstructions)).toEqual(["COL_A"]);
    expect(sanitized.collectionInstructions.COL_A?.length).toBe(MAX_COLLECTION_INSTRUCTION_CHARS);
    expect(sanitized.responseLanguage).toBe("custom");
    expect((sanitized.customResponseLanguage ?? "").length).toBe(MAX_CUSTOM_LANGUAGE_CHARS);
  });

  it("falls back cleanly to defaults on malformed or empty preference JSON", () => {
    expect(parseResearchPersonaPref("")).toEqual(DEFAULT_RESEARCH_PERSONA);
    expect(parseResearchPersonaPref("{not valid json")).toEqual(DEFAULT_RESEARCH_PERSONA);
    expect(
      sanitizeResearchPersonaConfig({
        responseLanguage: "unknown-lang",
      }).responseLanguage,
    ).toBe("auto");
  });

  it("resolves preset and custom response languages accurately", () => {
    const zh = resolveTargetResponseLanguage({
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "zh-CN",
    });
    expect(zh.isAuto).toBe(false);
    expect(zh.shortBadge).toBe("中文");
    expect(zh.promptLanguageName).toContain("Simplified Chinese");

    const custom = resolveTargetResponseLanguage({
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "custom",
      customResponseLanguage: "Korean (한국어)",
    });
    expect(custom.isAuto).toBe(false);
    expect(custom.promptLanguageName).toBe("Korean (한국어)");

    // Empty custom language falls back to auto
    const emptyCustom = resolveTargetResponseLanguage({
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "custom",
      customResponseLanguage: "   ",
    });
    expect(emptyCustom.isAuto).toBe(true);
    expect(emptyCustom.promptLanguageName).toBeNull();
  });

  it("supports an independent target translation language without changing regular chat response language", () => {
    // Default (`translationLanguage: "auto"`) follows responseLanguage
    const followCfg: ResearchPersonaConfig = {
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "ja",
      translationLanguage: "auto",
    };
    const followRes = resolveTargetTranslationLanguage(followCfg);
    expect(followRes.followsResponseLanguage).toBe(true);
    expect(followRes.promptLanguageName).toContain("Japanese");

    // Dedicated translationLanguage overrides /translate while leaving normal chat response language untouched
    const splitCfg: ResearchPersonaConfig = {
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "auto",
      translationLanguage: "zh-CN",
    };
    const splitTrans = resolveTargetTranslationLanguage(splitCfg);
    expect(splitTrans.followsResponseLanguage).toBe(false);
    expect(splitTrans.promptLanguageName).toContain("Simplified Chinese");
    expect(buildTranslateSelectionPrompt(splitCfg)).toContain("Simplified Chinese");
    expect(buildPersonaAndLanguageSystemPrompt(splitCfg, [])).not.toContain(
      "## Preferred Response Language",
    );

    // Custom translation language works independently from custom response language
    const customTransCfg = sanitizeResearchPersonaConfig({
      responseLanguage: "en",
      translationLanguage: "custom",
      customTranslationLanguage: "  Academic Korean (한국어)  ",
    });
    expect(resolveTargetResponseLanguage(customTransCfg).promptLanguageName).toBe("English");
    expect(resolveTargetTranslationLanguage(customTransCfg).promptLanguageName).toBe(
      "Academic Korean (한국어)",
    );
    expect(buildTranslateSelectionPrompt(customTransCfg)).toContain("Academic Korean (한국어)");
    expect(summarizeActivePersonaTooltip(customTransCfg, [])).toContain(
      "Translation target: Academic Korean (한국어)",
    );
  });

  it("builds deterministic, cache-friendly persona and per-collection system prompt blocks", () => {
    const cfg: ResearchPersonaConfig = {
      enabled: true,
      globalInstructions: "Always evaluate statistical power and sample sizes.",
      collectionInstructions: {
        COL_B: "Focus on fMRI preprocessing pipelines.",
        COL_A: "Highlight ablations and latency tradeoffs.",
        COL_UNRELATED: "Should not appear for this paper.",
      },
      responseLanguage: "zh-CN",
      customResponseLanguage: "",
    };

    const names = {
      COL_A: "ML / Efficiency",
      COL_B: "Neuroimaging",
      COL_UNRELATED: "Other",
    };

    // Pass collection keys in two different orders; output must be byte-identical for prompt cache stability
    const p1 = buildPersonaAndLanguageSystemPrompt(cfg, ["COL_B", "COL_A", "COL_B"], names);
    const p2 = buildPersonaAndLanguageSystemPrompt(cfg, ["COL_A", "COL_B"], names);

    expect(p1).toBe(p2);
    expect(p1).toContain("## User Research Persona & Custom Instructions");
    expect(p1).toContain("Always evaluate statistical power and sample sizes.");
    expect(p1).toContain("### Collection Instructions (ML / Efficiency)");
    expect(p1).toContain("Highlight ablations and latency tradeoffs.");
    expect(p1).toContain("### Collection Instructions (Neuroimaging)");
    expect(p1).not.toContain("Should not appear for this paper.");
    expect(p1).toContain("## Preferred Response Language");
    expect(p1).toContain("Simplified Chinese");
    expect(p1).toContain("verbatim paper quotes");
  });

  it("pauses custom persona instructions when enabled=false while preserving preferred response language", () => {
    const cfg: ResearchPersonaConfig = {
      enabled: false,
      globalInstructions: "Be concise and skeptical.",
      collectionInstructions: { COL_1: "Check clinical trial registry IDs." },
      responseLanguage: "ja",
      customResponseLanguage: "",
    };

    const resolved = resolveActivePersonaForContext(cfg, ["COL_1"]);
    expect(resolved.hasConfiguredInstructions).toBe(true);
    expect(resolved.hasActiveInstructions).toBe(false);

    const prompt = buildPersonaAndLanguageSystemPrompt(cfg, ["COL_1"]);
    expect(prompt).not.toContain("Be concise and skeptical.");
    expect(prompt).not.toContain("Check clinical trial registry IDs.");
    expect(prompt).toContain("## Preferred Response Language");
    expect(prompt).toContain("Japanese");

    const tooltip = summarizeActivePersonaTooltip(cfg, ["COL_1"]);
    expect(tooltip).toContain("Custom persona paused");
    expect(tooltip).toContain("Response language:");
  });

  it("builds /translate selection prompts that activate the built-in /translate skill", () => {
    const translateSkill = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-translate");
    expect(translateSkill).toBeDefined();
    expect(translateSkill?.trigger).toBe("/translate");
    expect(translateSkill?.category).toBe("reading");
    expect(translateSkill?.enabled).toBe(true);

    const validToolNames = new Set(BUILTIN_ZOTERO_TOOLS.map((t) => t.name));
    for (const toolName of translateSkill?.allowedTools ?? []) {
      expect(validToolNames.has(toolName)).toBe(true);
    }

    const autoPrompt = buildTranslateSelectionPrompt(DEFAULT_RESEARCH_PERSONA);
    expect(autoPrompt.startsWith("/translate ")).toBe(true);

    const zhPrompt = buildTranslateSelectionPrompt({
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "zh-CN",
    });
    expect(zhPrompt).toContain("Simplified Chinese");

    const explicit = extractExplicitSlashInvocations(zhPrompt, BUILTIN_RESEARCH_SKILLS, []);
    expect(explicit.matchedSkillIds).toContain("builtin-translate");
  });

  it("builds intuitive high-level Explain selection prompts honoring responseLanguage independently of translationLanguage", () => {
    const autoPrompt = buildExplainSelectionPrompt(DEFAULT_RESEARCH_PERSONA);
    expect(autoPrompt).toContain("easy-to-understand, high-level, and intuitive language");
    expect(autoPrompt).toContain("big-picture core idea");
    expect(autoPrompt).toContain("mental model or analogy");
    // Does not invoke technical step-by-step /explain skill or /translate skill
    expect(autoPrompt.startsWith("/")).toBe(false);

    // Must respect responseLanguage and remain unaffected by independent translationLanguage
    const zhRespWithJaTranslate = buildExplainSelectionPrompt({
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "zh-CN",
      translationLanguage: "ja",
    });
    expect(zhRespWithJaTranslate).toContain("Simplified Chinese");
    expect(zhRespWithJaTranslate).not.toContain("Japanese");

    const autoRespWithJaTranslate = buildExplainSelectionPrompt({
      ...DEFAULT_RESEARCH_PERSONA,
      responseLanguage: "auto",
      translationLanguage: "ja",
    });
    expect(autoRespWithJaTranslate).not.toContain("Japanese");
  });
});
