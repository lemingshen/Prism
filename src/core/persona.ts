/**
 * Pure TypeScript Research Persona, Per-Collection Instructions, Preferred Response Language,
 * and Academic Selection Translation helpers (Epic 11: FR-11.1, FR-11.2, FR-11.3).
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest and cache-friendly (emits deterministic
 * static prompt blocks so Epic 10 prompt caching stays warm across turns).
 */

import type { ResearchPersonaConfig, ResponseLanguagePreset } from "./types";

export const MAX_GLOBAL_PERSONA_CHARS = 4_000;
export const MAX_COLLECTION_INSTRUCTION_CHARS = 2_500;
export const MAX_CUSTOM_LANGUAGE_CHARS = 80;

export interface ResponseLanguageOption {
  value: ResponseLanguagePreset;
  label: string;
  shortBadge: string;
  promptName: string | null;
}

export const RESPONSE_LANGUAGE_OPTIONS: ResponseLanguageOption[] = [
  { value: "auto", label: "Auto — match my prompt", shortBadge: "Auto", promptName: null },
  { value: "en", label: "English", shortBadge: "EN", promptName: "English" },
  {
    value: "zh-CN",
    label: "简体中文 (Simplified Chinese)",
    shortBadge: "中文",
    promptName: "Simplified Chinese (简体中文)",
  },
  {
    value: "zh-TW",
    label: "繁體中文 (Traditional Chinese)",
    shortBadge: "繁中",
    promptName: "Traditional Chinese (繁體中文)",
  },
  { value: "ja", label: "日本語 (Japanese)", shortBadge: "日本語", promptName: "Japanese (日本語)" },
  { value: "ko", label: "한국어 (Korean)", shortBadge: "한국어", promptName: "Korean (한국어)" },
  { value: "de", label: "Deutsch (German)", shortBadge: "DE", promptName: "German (Deutsch)" },
  { value: "fr", label: "Français (French)", shortBadge: "FR", promptName: "French (Français)" },
  { value: "es", label: "Español (Spanish)", shortBadge: "ES", promptName: "Spanish (Español)" },
  { value: "custom", label: "Custom language…", shortBadge: "Custom", promptName: null },
];

const VALID_LANGUAGE_PRESETS = new Set<ResponseLanguagePreset>(
  RESPONSE_LANGUAGE_OPTIONS.map((o) => o.value),
);

export const DEFAULT_RESEARCH_PERSONA: ResearchPersonaConfig = {
  enabled: true,
  globalInstructions: "",
  collectionInstructions: {},
  responseLanguage: "auto",
  customResponseLanguage: "",
  translationLanguage: "auto",
  customTranslationLanguage: "",
};

/**
 * Safely sanitizes stored or user-supplied Research Persona & Response Language settings.
 */
export function sanitizeResearchPersonaConfig(raw: unknown): ResearchPersonaConfig {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_RESEARCH_PERSONA,
      collectionInstructions: {},
    };
  }
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === "boolean" ? obj.enabled : true;
  const globalInstructions =
    typeof obj.globalInstructions === "string"
      ? obj.globalInstructions.replace(/\r\n?/g, "\n").trim().slice(0, MAX_GLOBAL_PERSONA_CHARS)
      : "";

  const collectionInstructions: Record<string, string> = {};
  if (obj.collectionInstructions && typeof obj.collectionInstructions === "object") {
    for (const [rawKey, rawVal] of Object.entries(
      obj.collectionInstructions as Record<string, unknown>,
    )) {
      const key = rawKey.trim();
      if (!key || typeof rawVal !== "string") continue;
      const cleaned = rawVal.replace(/\r\n?/g, "\n").trim().slice(0, MAX_COLLECTION_INSTRUCTION_CHARS);
      if (cleaned) {
        collectionInstructions[key] = cleaned;
      }
    }
  }

  const rawLang =
    typeof obj.responseLanguage === "string"
      ? (obj.responseLanguage.trim() as ResponseLanguagePreset)
      : "auto";
  const responseLanguage: ResponseLanguagePreset = VALID_LANGUAGE_PRESETS.has(rawLang)
    ? rawLang
    : "auto";

  const customResponseLanguage =
    typeof obj.customResponseLanguage === "string"
      ? obj.customResponseLanguage.replace(/\s+/g, " ").trim().slice(0, MAX_CUSTOM_LANGUAGE_CHARS)
      : "";

  const rawTransLang =
    typeof obj.translationLanguage === "string"
      ? (obj.translationLanguage.trim() as ResponseLanguagePreset)
      : "auto";
  const translationLanguage: ResponseLanguagePreset = VALID_LANGUAGE_PRESETS.has(rawTransLang)
    ? rawTransLang
    : "auto";

  const customTranslationLanguage =
    typeof obj.customTranslationLanguage === "string"
      ? obj.customTranslationLanguage
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, MAX_CUSTOM_LANGUAGE_CHARS)
      : "";

  return {
    enabled,
    globalInstructions,
    collectionInstructions,
    responseLanguage,
    customResponseLanguage,
    translationLanguage,
    customTranslationLanguage,
  };
}

export function parseResearchPersonaPref(rawJson: string | undefined | null): ResearchPersonaConfig {
  if (!rawJson || !rawJson.trim()) {
    return { ...DEFAULT_RESEARCH_PERSONA, collectionInstructions: {} };
  }
  try {
    return sanitizeResearchPersonaConfig(JSON.parse(rawJson));
  } catch {
    return { ...DEFAULT_RESEARCH_PERSONA, collectionInstructions: {} };
  }
}

export interface ResolvedResponseLanguage {
  isAuto: boolean;
  preset: ResponseLanguagePreset;
  displayLabel: string;
  shortBadge: string;
  promptLanguageName: string | null;
}

export function resolveTargetResponseLanguage(
  config: ResearchPersonaConfig,
): ResolvedResponseLanguage {
  if (config.responseLanguage === "custom") {
    const custom = (config.customResponseLanguage ?? "").trim();
    if (!custom) {
      return {
        isAuto: true,
        preset: "auto",
        displayLabel: "Auto — match my prompt",
        shortBadge: "Auto",
        promptLanguageName: null,
      };
    }
    return {
      isAuto: false,
      preset: "custom",
      displayLabel: custom,
      shortBadge: custom.length > 10 ? `${custom.slice(0, 9).trimEnd()}…` : custom,
      promptLanguageName: custom,
    };
  }

  const found =
    RESPONSE_LANGUAGE_OPTIONS.find((opt) => opt.value === config.responseLanguage) ??
    RESPONSE_LANGUAGE_OPTIONS[0]!;
  return {
    isAuto: found.value === "auto",
    preset: found.value,
    displayLabel: found.label,
    shortBadge: found.shortBadge,
    promptLanguageName: found.promptName,
  };
}

export interface ResolvedTranslationLanguage extends ResolvedResponseLanguage {
  /** True when translation target language inherits Preferred Response Language (`translationLanguage === "auto"`) */
  followsResponseLanguage: boolean;
}

/**
 * Resolves the target language for `/translate` and "Translate with Prism".
 * When `translationLanguage` is `"auto"` (or empty custom), falls back cleanly to `responseLanguage`.
 * Setting `translationLanguage` explicitly never alters regular chat response language.
 */
export function resolveTargetTranslationLanguage(
  config: ResearchPersonaConfig,
): ResolvedTranslationLanguage {
  const preset = config.translationLanguage ?? "auto";
  if (preset === "auto") {
    return {
      ...resolveTargetResponseLanguage(config),
      followsResponseLanguage: true,
    };
  }
  if (preset === "custom") {
    const custom = (config.customTranslationLanguage ?? "").trim();
    if (!custom) {
      return {
        ...resolveTargetResponseLanguage(config),
        followsResponseLanguage: true,
      };
    }
    return {
      isAuto: false,
      preset: "custom",
      displayLabel: custom,
      shortBadge: custom.length > 10 ? `${custom.slice(0, 9).trimEnd()}…` : custom,
      promptLanguageName: custom,
      followsResponseLanguage: false,
    };
  }

  const found =
    RESPONSE_LANGUAGE_OPTIONS.find((opt) => opt.value === preset) ??
    RESPONSE_LANGUAGE_OPTIONS[0]!;
  return {
    isAuto: found.value === "auto",
    preset: found.value,
    displayLabel: found.label,
    shortBadge: found.shortBadge,
    promptLanguageName: found.promptName,
    followsResponseLanguage: found.value === "auto",
  };
}

export interface ResolvedActivePersona {
  /** True when global or matching per-collection custom instructions exist (regardless of enabled toggle) */
  hasConfiguredInstructions: boolean;
  /** True when custom instructions are enabled AND at least one global or matching collection instruction applies */
  hasActiveInstructions: boolean;
  globalText: string | null;
  matchedCollections: Array<{ key: string; name: string; instructions: string }>;
  language: ResolvedResponseLanguage;
}

/**
 * Resolves which custom instructions and language preferences apply to the current paper/collection.
 * Uses deterministic key ordering so generated static system prompts stay cache-stable (FR-10.1/10.2).
 */
export function resolveActivePersonaForContext(
  config: ResearchPersonaConfig,
  activeCollectionKeys: string[],
  collectionNameByKey?: Record<string, string>,
): ResolvedActivePersona {
  const globalText = config.globalInstructions.trim() || null;
  const uniqueKeys = Array.from(
    new Set(activeCollectionKeys.map((k) => k.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));

  const matchedCollections: Array<{ key: string; name: string; instructions: string }> = [];
  for (const key of uniqueKeys) {
    const text = config.collectionInstructions[key]?.trim();
    if (text) {
      matchedCollections.push({
        key,
        name: collectionNameByKey?.[key] || key,
        instructions: text,
      });
    }
  }

  const hasConfiguredInstructions =
    Boolean(globalText) || Object.keys(config.collectionInstructions).length > 0;
  const hasApplicableInstructions = Boolean(globalText) || matchedCollections.length > 0;
  const language = resolveTargetResponseLanguage(config);

  return {
    hasConfiguredInstructions,
    hasActiveInstructions: config.enabled && hasApplicableInstructions,
    globalText,
    matchedCollections,
    language,
  };
}

/**
 * Builds deterministic static system-prompt sections for the user's Research Persona,
 * matching Per-Collection Instructions, and Preferred Response Language (FR-11.1 & FR-11.2).
 */
export function buildPersonaAndLanguageSystemPrompt(
  config: ResearchPersonaConfig,
  activeCollectionKeys: string[],
  collectionNameByKey?: Record<string, string>,
): string {
  const resolved = resolveActivePersonaForContext(config, activeCollectionKeys, collectionNameByKey);
  const lines: string[] = [];

  if (resolved.hasActiveInstructions) {
    lines.push("## User Research Persona & Custom Instructions");
    lines.push(
      "Follow these persistent user preferences unless they conflict with factual accuracy, citation grounding, or Approval Card safety rules:",
    );
    if (resolved.globalText) {
      lines.push(resolved.globalText);
    }
    for (const col of resolved.matchedCollections) {
      lines.push("", `### Collection Instructions (${col.name})`, col.instructions);
    }
  }

  if (!resolved.language.isAuto && resolved.language.promptLanguageName) {
    if (lines.length > 0) {
      lines.push("");
    }
    lines.push("## Preferred Response Language");
    lines.push(
      `Write your explanations, summaries, headings, and commentary in **${resolved.language.promptLanguageName}** (unless the user explicitly requests another language in this turn).`,
    );
    lines.push(
      "Always preserve verbatim paper quotes, mathematical notation/LaTeX equations (`$...$` / `$$...$$`), variable symbols, code/identifiers, and citation markers accurately; keep canonical English technical terms in parentheses where helpful for precision.",
    );
  }

  return lines.join("\n").trim();
}

/**
 * Builds the one-click `/translate` prompt dispatched when the user triggers
 * "Translate with Prism" on a PDF text selection or saved highlight (FR-11.3).
 */
export function buildTranslateSelectionPrompt(config: ResearchPersonaConfig): string {
  const lang = resolveTargetTranslationLanguage(config);
  if (!lang.isAuto && lang.promptLanguageName) {
    return `/translate Translate the attached passage into ${lang.promptLanguageName}, preserving all equations, symbols, citations, and domain terminology.`;
  }
  return "/translate Translate the attached academic passage accurately while preserving all equations, symbols, citations, and domain terminology.";
}

/**
 * Builds the one-click intuitive explanation prompt dispatched when the user triggers
 * "Explain" alongside "Ask Prism" on a PDF text selection or saved highlight.
 * Uses `responseLanguage` (never `translationLanguage`) so `/translate` target language stays independent.
 */
export function buildExplainSelectionPrompt(config: ResearchPersonaConfig): string {
  const lang = resolveTargetResponseLanguage(config);
  const langClause =
    !lang.isAuto && lang.promptLanguageName ? ` in ${lang.promptLanguageName}` : "";
  return (
    `Explain the attached passage${langClause} using easy-to-understand, high-level, and intuitive language. ` +
    "Start with the big-picture core idea in plain words, unpack any jargon or math with a clear everyday mental model or analogy, and briefly note why it matters in this paper."
  );
}

/**
 * Produces a concise human-readable tooltip summary for the sidebar Persona / Language indicator.
 */
export function summarizeActivePersonaTooltip(
  config: ResearchPersonaConfig,
  activeCollectionKeys: string[],
  collectionNameByKey?: Record<string, string>,
): string {
  const resolved = resolveActivePersonaForContext(config, activeCollectionKeys, collectionNameByKey);
  const parts: string[] = [];

  if (resolved.hasConfiguredInstructions) {
    if (!config.enabled) {
      parts.push("Custom persona paused (click to re-enable)");
    } else if (resolved.hasActiveInstructions) {
      const pieces: string[] = [];
      if (resolved.globalText) {
        const preview =
          resolved.globalText.length > 90
            ? `${resolved.globalText.slice(0, 88).trimEnd()}…`
            : resolved.globalText;
        pieces.push(`Global: "${preview}"`);
      }
      if (resolved.matchedCollections.length > 0) {
        pieces.push(
          `Collection (${resolved.matchedCollections.map((c) => c.name).join(", ")})`,
        );
      }
      parts.push(`Persona active — ${pieces.join(" · ")} (click to pause)`);
    } else {
      parts.push("Custom collection persona configured for other collections (click to pause)");
    }
  }

  if (!resolved.language.isAuto) {
    parts.push(`Response language: ${resolved.language.displayLabel}`);
  }

  const transLang = resolveTargetTranslationLanguage(config);
  if (!transLang.followsResponseLanguage && !transLang.isAuto) {
    parts.push(`Translation target: ${transLang.displayLabel}`);
  }

  return parts.join("\n");
}
