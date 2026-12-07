import { EN_US, type I18nKey } from "./enUS";

/**
 * English (UK) localization dictionary — inherits EN_US with authentic British English
 * spelling and academic phrasing across the plugin.
 */
export const EN_GB: Record<I18nKey, string> = {
  ...EN_US,
  "scope.compactTooltip":
    "Summarise earlier conversation turns into a non-destructive checkpoint",
  "welcome.synthesisDesc":
    "Compare methods, evaluate claims, and synthesise findings across papers with clickable per-paper citations.",
  "welcome.customizeStarters": "Customise prompts",
  "msg.internalReasoningHint":
    "Model completed internal reasoning (verify your OpenAI organisation to unlock detailed summary text)",
  "annSearch.colorGroupAria": "Filter by highlight colour",
  "annSearch.allColors": "All colours",
  "extraction.emptyHint":
    "Choose a collection or selected papers, customise columns above, and click Extract to build a citation-backed research matrix.",
  "settings.startersHint":
    "Customise, reorder, or pin favourite /skills shown on a new chat screen.",
  "settings.previewUserMsg": "Summarise Equation (3) on page 4.",
  "settings.autoCompactDesc":
    "Automatically summarises long branches, prioritising native OpenAI / Claude compaction APIs.",
  "settings.nav.generalSub":
    "Configure interface language, research persona, starter prompts, typography, backup, and sync.",
  "mcp.mode.approval.desc":
    "Routes mutating calls (notes, tags) to a Zotero confirmation dialogue.",
  "mcp.providerTavilyDesc": "AI-optimised research web search (falls back to free engines)",
  "skills.exportTooltip": "Export SKILL.md via Save dialogue",
  "skills.cat.organize": "Organise",
  "host.prefsIntro":
    "Configure your local or cloud LLM providers (BYOK), storage sync mode, and reading assistant defaults.",
  "memory.pinPriority": "Prioritise in prompt budget",
};
