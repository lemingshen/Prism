import { describe, expect, it } from "vitest";
import { getLocalizedSkillDisplay, SUPPORTED_UI_LOCALES } from "../../src/core/i18n";
import {
  buildSecretFreeSettingsBackup,
  parseSettingsBackup,
} from "../../src/core/settingsBackup";
import {
  BUILTIN_RESEARCH_SKILLS,
  detectUnsafeSkillSyntax,
  extractReferencedTemplateVariables,
  filterSlashPickerCommands,
  getPinnedRibbonSkills,
  isSafeAutoTriggerRegex,
  matchAutoTriggerSkills,
  normalizeSkillColor,
  normalizeSkillOutputMode,
  normalizeSkillPosition,
  parseSkillMarkdown,
  resolveSkillTemplateVariables,
  serializeSkillToMarkdown,
  SKILL_COLOR_PALETTE,
  SKILL_TEMPLATE_VARIABLES,
  sortSkillsByPosition,
  validateAutoTriggerRule,
} from "../../src/core/skills";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import type { PrismSkill, SlashCommandCandidate } from "../../src/core/types";
import { BUILTIN_ZOTERO_TOOLS } from "../../src/host/builtinTools";

describe("Epic 47 — Programmable Skills 2.0", () => {
  describe("FR-47.1 & FR-47.2: Extended SKILL.md YAML frontmatter, colors, and ordering", () => {
    it("parses and round-trips color, position, pinnedToRibbon, isolated, autoTrigger, and outputMode", () => {
      const md = [
        "---",
        'name: "Related Work Synthesizer"',
        "trigger: /related-work-custom",
        'description: "Draft cohesive related-work paragraphs."',
        "category: write",
        'color: "#4f46e5"',
        "position: 3",
        "pinnedToRibbon: true",
        "isolated: true",
        'autoTrigger: "/^(related work|写一段综述)/i"',
        "outputMode: note_insert",
        "allowed-tools: [get_active_paper_metadata, read_paper_pages]",
        "---",
        "",
        "Synthesize {{selected_items_json}} for {{user_input | general audience}}.",
      ].join("\n");

      const parsed = parseSkillMarkdown(md, { id: "skill-epic47" });
      expect(parsed.color).toBe("#4F46E5");
      expect(parsed.position).toBe(3);
      expect(parsed.pinnedToRibbon).toBe(true);
      expect(parsed.isolated).toBe(true);
      expect(parsed.autoTrigger).toBe("/^(related work|写一段综述)/i");
      expect(parsed.outputMode).toBe("note_insert");
      expect(parsed.allowedTools).toEqual(["get_active_paper_metadata", "read_paper_pages"]);

      const serialized = serializeSkillToMarkdown(parsed);
      const roundTripped = parseSkillMarkdown(serialized, { id: "skill-epic47" });
      expect(roundTripped.color).toBe("#4F46E5");
      expect(roundTripped.position).toBe(3);
      expect(roundTripped.pinnedToRibbon).toBe(true);
      expect(roundTripped.isolated).toBe(true);
      expect(roundTripped.autoTrigger).toBe("/^(related work|写一段综述)/i");
      expect(roundTripped.outputMode).toBe("note_insert");
    });

    it("normalizes valid hex colors and rejects CSS-injection strings", () => {
      expect(normalizeSkillColor("#abc")).toBe("#AABBCC");
      expect(normalizeSkillColor("#0d9488")).toBe("#0D9488");
      expect(normalizeSkillColor("red; background:url(x)")).toBeUndefined();
      expect(normalizeSkillColor("expression(alert(1))")).toBeUndefined();
      expect(normalizeSkillColor("#12345")).toBeUndefined();
      expect(SKILL_COLOR_PALETTE.length).toBeGreaterThanOrEqual(8);
      for (const swatch of SKILL_COLOR_PALETTE) {
        expect(normalizeSkillColor(swatch.hex)).toBe(swatch.hex);
      }

      expect(normalizeSkillPosition("12")).toBe(12);
      expect(normalizeSkillPosition(-5)).toBe(0);
      expect(normalizeSkillPosition(99999)).toBe(9999);
      expect(normalizeSkillOutputMode("note-replace")).toBe("note_replace");
      expect(normalizeSkillOutputMode("invalid")).toBeUndefined();
    });

    it("sorts skills and pinned Quick Skill Ribbon chips deterministically by position", () => {
      const makeSkill = (overrides: Partial<PrismSkill>): PrismSkill => ({
        id: "s",
        name: "Skill",
        slug: "skill",
        trigger: "/skill",
        description: "Desc",
        instructions: "Do task",
        enabled: true,
        source: "user",
        updatedAt: 10,
        ...overrides,
      });

      const list: PrismSkill[] = [
        makeSkill({ id: "c", name: "Gamma", slug: "gamma", position: 10, pinnedToRibbon: true }),
        makeSkill({ id: "a", name: "Alpha", slug: "alpha", position: 2, pinnedToRibbon: true }),
        makeSkill({
          id: "disabled",
          name: "Disabled",
          slug: "disabled",
          position: 1,
          pinnedToRibbon: true,
          enabled: false,
        }),
        makeSkill({ id: "b", name: "Beta", slug: "beta", position: 5, pinnedToRibbon: false }),
        makeSkill({ id: "unranked", name: "Unranked", slug: "unranked", pinnedToRibbon: true }),
      ];

      expect(sortSkillsByPosition(list).map((s) => s.id)).toEqual([
        "disabled",
        "a",
        "b",
        "c",
        "unranked",
      ]);
      expect(getPinnedRibbonSkills(list).map((s) => s.id)).toEqual(["a", "c", "unranked"]);
    });
  });

  describe("FR-47.2: Safe declarative template variables (zero eval / zero Function)", () => {
    it("resolves all 11 supported variables deterministically with fallback handling and character budgets", () => {
      expect(SKILL_TEMPLATE_VARIABLES.map((v) => v.name)).toEqual([
        "user_input",
        "locale",
        "active_paper_meta",
        "pdf_selection",
        "selected_annotations",
        "all_annotations",
        "selected_items_json",
        "note_selection",
        "note_before_cursor",
        "clipboard",
        "last_reply",
      ]);

      const template = [
        "Input: {{user_input}}",
        "Locale: {{locale}}",
        "Meta: {{active_paper_meta}}",
        "Sel: {{pdf_selection | No PDF selection}}",
        "SelectedAnn: {{selected_annotations}}",
        "AllAnn: {{all_annotations}}",
        "Items: {{selected_items_json}}",
        "NoteSel: {{note_selection | (empty note selection)}}",
        "NoteBefore: {{note_before_cursor}}",
        "Clip: {{clipboard}}",
        "Last: {{last_reply}}",
      ].join("\n");

      expect(extractReferencedTemplateVariables(template)).toHaveLength(11);

      const resolved = resolveSkillTemplateVariables(
        template,
        {
          user_input: "Focus on ablations",
          locale: "zh-CN",
          active_paper_meta: "Title: Attention Is All You Need",
          pdf_selection: "",
          selected_annotations: "[p. 3] Highlight A",
          all_annotations: "[p. 3] Highlight A\n[p. 5] Highlight B",
          selected_items_json: '[{"title":"Paper A"}]',
          note_selection: undefined,
          note_before_cursor: "## Draft Intro\nPrior paragraph.",
          clipboard: "Authorization: Bearer sk-1234567890abcdef and equation x^2",
          last_reply: "Previous assistant answer.",
        },
        { maxCharsOverrides: { last_reply: 16 } },
      );

      expect(resolved.text).toContain("Input: Focus on ablations");
      expect(resolved.text).toContain("Locale: zh-CN");
      expect(resolved.text).toContain("Meta: Title: Attention Is All You Need");
      expect(resolved.text).toContain("Sel: No PDF selection");
      expect(resolved.text).toContain("NoteSel: (empty note selection)");
      expect(resolved.text).toContain("Previous assista\n…[truncated]");
      expect(resolved.truncatedVariables).toEqual(["last_reply"]);

      // Clipboard MUST be scrubbed of secrets locally
      expect(resolved.clipboardRedacted).toBe(true);
      expect(resolved.text).not.toContain("sk-1234567890abcdef");
      expect(resolved.text).toContain("[REDACTED]");
      expect(resolved.text).toContain("equation x^2");
    });

    it("explicitly detects and strips JS code-execution syntax without evaluating anything", () => {
      const dangerous = [
        "Run ${Zotero.Items.get(1)} and ${alert(1)}",
        "Also {{eval('2+2')}} and {{Function('return 1')()}} and {{Zotero.Prefs.get('x')}}",
        "Legitimate var: {{user_input}} and harmless LaTeX {\\mathbf{x}}.",
      ].join("\n");

      const findings = detectUnsafeSkillSyntax(dangerous);
      expect(findings.length).toBeGreaterThanOrEqual(4);
      expect(findings.some((f) => f.includes("${Zotero.Items.get(1)}"))).toBe(true);
      expect(findings.some((f) => f.includes("{{eval('2+2')}}"))).toBe(true);

      const resolved = resolveSkillTemplateVariables(dangerous, {
        user_input: "Safe request",
      });
      expect(resolved.rejectedExpressions.length).toBeGreaterThanOrEqual(4);
      expect(resolved.text).not.toContain("Zotero.Items");
      expect(resolved.text).not.toContain("eval(");
      expect(resolved.text).not.toContain("Function(");
      expect(resolved.text).toContain("Legitimate var: Safe request");
      expect(resolved.text).toContain("{\\mathbf{x}}");
    });
  });

  describe("FR-47.3: Safe keyword & bounded regex auto-trigger engine", () => {
    it("accepts safe regexes and keywords, and rejects ReDoS / unsafe patterns", () => {
      expect(isSafeAutoTriggerRegex("^(related work|写一段综述)", "i").safe).toBe(true);
      expect(isSafeAutoTriggerRegex("\\b(ablation|hyperparameter)s?\\b", "iu").safe).toBe(true);

      // ReDoS / catastrophic backtracking & unsafe constructs must be rejected
      expect(isSafeAutoTriggerRegex("(a+)+", "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("([a-z]+)*", "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("(a|aa)+", "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("(.*)+", "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("(foo)\\1", "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("(?<=foo)bar", "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("a{1,200}", "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("a".repeat(170), "i").safe).toBe(false);
      expect(isSafeAutoTriggerRegex("related work", "g").safe).toBe(false);

      expect(validateAutoTriggerRule("related work, 写综述")).toEqual({
        valid: true,
        kind: "keywords",
        phrases: ["related work", "写综述"],
        normalized: "related work, 写综述",
      });
      expect(validateAutoTriggerRule("/(a+)+/i").valid).toBe(false);
      expect(validateAutoTriggerRule("x").valid).toBe(false);
    });

    it("matches auto-trigger rules cleanly, respects dismissal, and skips explicit `/` commands", () => {
      const skills: PrismSkill[] = [
        {
          id: "s-kw",
          name: "Bib Helper",
          slug: "bib-helper",
          trigger: "/bib-helper",
          description: "Bib",
          instructions: "Check bib",
          autoTrigger: "bib, 参考文献",
          position: 2,
          enabled: true,
          source: "user",
          updatedAt: 10,
        },
        {
          id: "s-re",
          name: "Related Work",
          slug: "rw",
          trigger: "/rw",
          description: "RW",
          instructions: "Draft RW",
          autoTrigger: "/^(draft related work|写一段综述)/i",
          position: 1,
          enabled: true,
          source: "user",
          updatedAt: 10,
        },
      ];

      // Regex match
      expect(matchAutoTriggerSkills("Draft related work for these 3 papers", skills).map((s) => s.id)).toEqual([
        "s-re",
      ]);
      expect(matchAutoTriggerSkills("写一段综述对比这些方法", skills).map((s) => s.id)).toEqual(["s-re"]);

      // Keyword word-boundary match ("bib" matches "check bib", NOT "library")
      expect(matchAutoTriggerSkills("Please check my bib entries", skills).map((s) => s.id)).toEqual([
        "s-kw",
      ]);
      expect(matchAutoTriggerSkills("Search my Zotero library", skills)).toEqual([]);
      expect(matchAutoTriggerSkills("检查参考文献格式", skills).map((s) => s.id)).toEqual(["s-kw"]);

      // Dismissed skill is skipped
      expect(
        matchAutoTriggerSkills("Draft related work", skills, new Set(["s-re"])),
      ).toEqual([]);

      // Explicit `/` slash typing never auto-triggers
      expect(matchAutoTriggerSkills("/rw draft related work", skills)).toEqual([]);
    });

    it("preserves the `/` slash picker invariant (only Skills and server-level External MCPs)", () => {
      const candidates: SlashCommandCandidate[] = [
        {
          id: "skill:builtin-related-work-draft",
          kind: "skill",
          trigger: "/related-work-draft",
          label: "Draft Related Work",
          description: "Draft",
          badge: "Write",
          skillId: "builtin-related-work-draft",
          color: "#4F46E5",
        },
        {
          id: "tool:research_canvas",
          kind: "tool",
          trigger: "/canvas",
          label: "Research Canvas",
          description: "Canvas",
          badge: "Canvas",
          toolName: "research_canvas",
        },
        {
          id: "mcp-server:srv-1",
          kind: "mcp",
          trigger: "/arxiv-mcp",
          label: "arXiv MCP",
          description: "MCP",
          badge: "MCP",
          serverId: "srv-1",
          serverName: "arXiv MCP",
        },
      ];
      expect(filterSlashPickerCommands(candidates).map((c) => c.id)).toEqual([
        "skill:builtin-related-work-draft",
        "mcp-server:srv-1",
      ]);
    });
  });

  describe("FR-47.4: 5 new built-in research skills & 6-locale localization + backup parity", () => {
    it("ships all 5 Epic 47 built-in skills with valid tools, colors, and 6-locale display names", () => {
      const validToolNames = new Set(BUILTIN_ZOTERO_TOOLS.map((t) => t.name));
      const requiredSlugs = [
        "related-work-draft",
        "experiment-details",
        "ask-clipboard",
        "journal-venue",
        "analyze-annotations",
      ];

      for (const slug of requiredSlugs) {
        const skill = BUILTIN_RESEARCH_SKILLS.find((s) => s.slug === slug);
        expect(skill, `Missing built-in skill /${slug}`).toBeDefined();
        expect(skill!.trigger).toBe(`/${slug}`);
        expect(normalizeSkillColor(skill!.color)).toBe(skill!.color);
        for (const toolName of skill!.allowedTools ?? []) {
          expect(validToolNames.has(toolName), `Invalid tool "${toolName}" on /${slug}`).toBe(true);
        }
        // Zero unsafe syntax in built-ins
        expect(detectUnsafeSkillSyntax(skill!.instructions)).toEqual([]);

        // Localized display in all 6 locales
        for (const locale of SUPPORTED_UI_LOCALES) {
          const localized = getLocalizedSkillDisplay(skill!, locale);
          expect(localized.name.trim().length).toBeGreaterThan(2);
          expect(localized.description.trim().length).toBeGreaterThan(10);
        }
        expect(getLocalizedSkillDisplay(skill!, "zh-CN").name).not.toBe(
          getLocalizedSkillDisplay(skill!, "en-US").name,
        );
      }

      // Editing color/pin/instructions on a built-in skill keeps localized name & description,
      // while explicitly renaming overrides only the edited field cleanly
      const summarize = BUILTIN_RESEARCH_SKILLS.find((s) => s.slug === "summarize")!;
      const colorEdited = { ...summarize, color: "#E11D48", updatedAt: Date.now() };
      expect(getLocalizedSkillDisplay(colorEdited, "zh-CN").name).toBe("论文精读总结");
      const renamed = { ...summarize, name: "My Custom Summary", updatedAt: Date.now() };
      expect(getLocalizedSkillDisplay(renamed, "zh-CN").name).toBe("My Custom Summary");

      // Starter Quick Skill Ribbon has sensible default pinned skills
      const pinnedDefaults = getPinnedRibbonSkills(BUILTIN_RESEARCH_SKILLS);
      expect(pinnedDefaults.length).toBeGreaterThanOrEqual(5);
    });

    it("round-trips Epic 47 skill metadata and ribbon preferences in secret-free settings backup", () => {
      const customSkill: PrismSkill = {
        id: "skill-custom-47",
        name: "My Isolated Audit",
        slug: "my-isolated-audit",
        trigger: "/my-isolated-audit",
        description: "Audits clipboard text.",
        category: "custom",
        instructions: "Inspect {{clipboard}}",
        color: "#E11D48",
        position: 2,
        pinnedToRibbon: true,
        isolated: true,
        autoTrigger: "audit snippet, /check-clip",
        outputMode: "note_replace",
        enabled: true,
        source: "user",
        updatedAt: 123456,
      };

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
          toggleShortcut: "Ctrl+Shift+P",
          maxToolSteps: 6,
          showCostEstimates: true,
          autoCompactEnabled: true,
          autoCompactThresholdPct: 75,
          skillRibbonVisible: false,
          skillRibbonLayout: "wrap",
          enableProviderNativeTools: true,
          enablePromptCaching: true,
          uiLocale: "auto",
        },
        researchPersona: DEFAULT_RESEARCH_PERSONA,
        starterPrompts: [],
        inboundMcpMode: "disabled",
        externalMcpServers: [],
        allSkills: [customSkill],
      });

      const parsed = parseSettingsBackup(JSON.stringify(backup));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.backup.preferences.skillRibbonVisible).toBe(false);
      expect(parsed.backup.preferences.skillRibbonLayout).toBe("wrap");
      expect(parsed.backup.ecosystem.userSkills[0]).toMatchObject({
        id: "skill-custom-47",
        color: "#E11D48",
        position: 2,
        pinnedToRibbon: true,
        isolated: true,
        autoTrigger: "audit snippet, /check-clip",
        outputMode: "note_replace",
      });
    });
  });
});
