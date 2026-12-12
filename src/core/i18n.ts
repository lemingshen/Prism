/**
 * Lightweight, zero-dependency typed UI localization engine for Prism
 * supporting 6 locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`) + `"auto"`
 * (Epic 13: FR-13.1 & NFR-7 — 100% offline bundled, compile-time key parity guarantee).
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 */

import { EN_GB } from "./locales/enGB";
import { EN_US, type I18nKey } from "./locales/enUS";
import { JA_JP } from "./locales/jaJP";
import { KO_KR } from "./locales/koKR";
import { ZH_CN } from "./locales/zhCN";
import { ZH_HK } from "./locales/zhHK";
import { BUILTIN_RESEARCH_SKILLS } from "./skills";
import type {
  FreeSearchEngineId,
  NativeServerToolKind,
  PrismSkill,
  ReasoningEffort,
  ResponseLanguagePreset,
  SkillCategory,
  TaskRole,
} from "./types";

export type { I18nKey };

export type ResolvedUiLocale = "en-US" | "en-GB" | "zh-CN" | "zh-HK" | "ja-JP" | "ko-KR";
export type UiLocalePreference = "auto" | ResolvedUiLocale;

export const SUPPORTED_UI_LOCALES: ResolvedUiLocale[] = [
  "en-US",
  "en-GB",
  "zh-CN",
  "zh-HK",
  "ja-JP",
  "ko-KR",
];

export interface UiLocaleMeta {
  value: ResolvedUiLocale;
  flag: string;
  label: string;
  nativeLabel: string;
  regionTag: string;
}

export const UI_LOCALE_META: Record<ResolvedUiLocale, UiLocaleMeta> = {
  "en-US": {
    value: "en-US",
    flag: "🇺🇸",
    label: "English (US)",
    nativeLabel: "English (US)",
    regionTag: "US",
  },
  "en-GB": {
    value: "en-GB",
    flag: "🇬🇧",
    label: "English (UK)",
    nativeLabel: "English (UK)",
    regionTag: "UK",
  },
  "zh-CN": {
    value: "zh-CN",
    flag: "🇨🇳",
    label: "Simplified Chinese (CN)",
    nativeLabel: "简体中文",
    regionTag: "CN",
  },
  "zh-HK": {
    value: "zh-HK",
    flag: "🇭🇰",
    label: "Traditional Chinese (HK)",
    nativeLabel: "繁體中文",
    regionTag: "HK",
  },
  "ja-JP": {
    value: "ja-JP",
    flag: "🇯🇵",
    label: "Japanese (JP)",
    nativeLabel: "日本語",
    regionTag: "JP",
  },
  "ko-KR": {
    value: "ko-KR",
    flag: "🇰🇷",
    label: "Korean (South Korea)",
    nativeLabel: "한국어",
    regionTag: "KR",
  },
};

export const UI_LOCALE_OPTIONS: Array<{
  value: UiLocalePreference;
  flag: string;
  label: string;
  nativeLabel?: string;
}> = [
  { value: "auto", flag: "🌐", label: "Auto — follow Zotero" },
  { value: "en-US", flag: "🇺🇸", label: "English (US)", nativeLabel: "English (US)" },
  { value: "en-GB", flag: "🇬🇧", label: "English (UK)", nativeLabel: "English (UK)" },
  {
    value: "zh-CN",
    flag: "🇨🇳",
    label: "Simplified Chinese (CN)",
    nativeLabel: "简体中文",
  },
  {
    value: "zh-HK",
    flag: "🇭🇰",
    label: "Traditional Chinese (HK)",
    nativeLabel: "繁體中文",
  },
  {
    value: "ja-JP",
    flag: "🇯🇵",
    label: "Japanese (JP)",
    nativeLabel: "日本語",
  },
  {
    value: "ko-KR",
    flag: "🇰🇷",
    label: "Korean (South Korea)",
    nativeLabel: "한국어",
  },
];

const SUPPORTED_SET = new Set<string>(SUPPORTED_UI_LOCALES);

export function sanitizeUiLocalePreference(raw: unknown): UiLocalePreference {
  if (raw === "auto") return "auto";
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (SUPPORTED_SET.has(trimmed)) {
      return trimmed as ResolvedUiLocale;
    }
    const lower = trimmed.toLowerCase().replace(/_/g, "-");
    if (lower === "en-gb" || lower === "en-uk" || lower === "en-au" || lower === "en-nz") {
      return "en-GB";
    }
    if (lower === "en" || lower === "en-us") return "en-US";
    if (
      lower === "zh-hk" ||
      lower === "zh-mo" ||
      lower === "zh-tw" ||
      lower === "zh-hant" ||
      lower.startsWith("zh-hant-")
    ) {
      return "zh-HK";
    }
    if (
      lower === "zh" ||
      lower === "zh-cn" ||
      lower === "zh-sg" ||
      lower === "zh-hans" ||
      lower.startsWith("zh-hans-")
    ) {
      return "zh-CN";
    }
    if (lower === "ja" || lower === "ja-jp" || lower === "jp") return "ja-JP";
    if (lower === "ko" || lower === "ko-kr" || lower === "kr") return "ko-KR";
  }
  return "auto";
}

export function resolveUiLocale(
  preference: UiLocalePreference,
  zoteroLocale?: string | null,
): ResolvedUiLocale {
  if (preference !== "auto" && SUPPORTED_SET.has(preference)) {
    return preference;
  }

  const candidate = (zoteroLocale ?? "").trim().toLowerCase().replace(/_/g, "-");
  if (!candidate) return "en-US";

  if (
    candidate.startsWith("zh-hk") ||
    candidate.startsWith("zh-mo") ||
    candidate.startsWith("zh-tw") ||
    candidate.startsWith("zh-hant")
  ) {
    return "zh-HK";
  }
  if (
    candidate === "zh" ||
    candidate.startsWith("zh-cn") ||
    candidate.startsWith("zh-hans") ||
    candidate.startsWith("zh-sg")
  ) {
    return "zh-CN";
  }
  if (candidate === "ja" || candidate.startsWith("ja-")) {
    return "ja-JP";
  }
  if (candidate === "ko" || candidate.startsWith("ko-")) {
    return "ko-KR";
  }
  if (
    candidate.startsWith("en-gb") ||
    candidate.startsWith("en-uk") ||
    candidate.startsWith("en-au") ||
    candidate.startsWith("en-nz") ||
    candidate.startsWith("en-ie")
  ) {
    return "en-GB";
  }
  return "en-US";
}

export const I18N_DICTIONARIES: Record<ResolvedUiLocale, Record<I18nKey, string>> = {
  "en-US": EN_US,
  "en-GB": EN_GB,
  "zh-CN": ZH_CN,
  "zh-HK": ZH_HK,
  "ja-JP": JA_JP,
  "ko-KR": KO_KR,
};

export function t(
  locale: ResolvedUiLocale,
  key: I18nKey,
  vars?: Record<string, string | number>,
): string {
  const dict = I18N_DICTIONARIES[locale] ?? EN_US;
  let template = dict[key] ?? EN_US[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    }
  }
  return template;
}

export type TranslatorFn = (key: I18nKey, vars?: Record<string, string | number>) => string;

export function createTranslator(locale: ResolvedUiLocale): TranslatorFn {
  return (key, vars) => t(locale, key, vars);
}

export function formatRelativeTime(ts: number, locale: ResolvedUiLocale): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return t(locale, "time.justNow");
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return t(locale, "time.minutesAgo", { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t(locale, "time.hoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t(locale, "time.daysAgo", { n: days });
  try {
    return new Date(ts).toLocaleDateString(locale, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

export function getReasoningEffortLabel(
  effort: ReasoningEffort,
  locale: ResolvedUiLocale,
): string {
  return t(locale, `effort.${effort}` as I18nKey);
}

export function getReasoningEffortHint(
  effort: ReasoningEffort,
  locale: ResolvedUiLocale,
): string {
  return t(locale, `effort.hint.${effort}` as I18nKey);
}

export function getNativeServerToolLabel(
  kind: NativeServerToolKind,
  locale: ResolvedUiLocale,
): string {
  return t(locale, `providers.native.${kind}` as I18nKey);
}

export function getLocalizedTaskRoleMeta(
  role: TaskRole,
  locale: ResolvedUiLocale,
): { label: string; description: string } {
  const keyMap: Record<TaskRole, { label: I18nKey; desc: I18nKey }> = {
    chat: { label: "providers.role.chat.label", desc: "providers.role.chat.desc" },
    fast: { label: "providers.role.fast.label", desc: "providers.role.fast.desc" },
    vision: { label: "providers.role.vision.label", desc: "providers.role.vision.desc" },
    image_generation: {
      label: "providers.role.image_generation.label",
      desc: "providers.role.image_generation.desc",
    },
    embedding: { label: "providers.role.embedding.label", desc: "providers.role.embedding.desc" },
  };
  const keys = keyMap[role];
  return { label: t(locale, keys.label), description: t(locale, keys.desc) };
}

export function getSkillCategoryLabel(
  category: "all" | SkillCategory,
  locale: ResolvedUiLocale,
): string {
  return t(locale, `skills.cat.${category}` as I18nKey);
}

const LOCALIZED_BUILTIN_SKILL_SLUGS = new Set<string>([
  "summarize",
  "translate",
  "controlled-tag",
  "related-work-draft",
  "experiment-details",
  "ask-clipboard",
  "journal-venue",
  "analyze-annotations",
]);

const CANONICAL_BUILTIN_BY_SLUG = new Map(
  BUILTIN_RESEARCH_SKILLS.map((s) => [s.slug, { name: s.name, description: s.description }]),
);

/**
 * Returns the localized display name & description for built-in skills across
 * all 6 UI locales (`FR-47.4`), comparing name and description independently against
 * canonical defaults so changing a built-in skill's color, pin, position, or autoTrigger
 * never reverts its localized title back to English.
 */
export function getLocalizedSkillDisplay(
  skill: Pick<PrismSkill, "slug" | "name" | "description" | "source" | "updatedAt">,
  locale: ResolvedUiLocale,
): { name: string; description: string } {
  if (skill.source === "builtin" && LOCALIZED_BUILTIN_SKILL_SLUGS.has(skill.slug)) {
    const canonical = CANONICAL_BUILTIN_BY_SLUG.get(skill.slug);
    const useLocalizedName =
      skill.updatedAt === 1 || (canonical !== undefined && skill.name === canonical.name);
    const useLocalizedDesc =
      skill.updatedAt === 1 ||
      (canonical !== undefined && skill.description === canonical.description);
    return {
      name: useLocalizedName
        ? t(locale, `skills.builtin.${skill.slug}.name` as I18nKey)
        : skill.name,
      description: useLocalizedDesc
        ? t(locale, `skills.builtin.${skill.slug}.desc` as I18nKey)
        : skill.description,
    };
  }
  return { name: skill.name, description: skill.description };
}

export function getFreeEngineDescription(
  engineId: FreeSearchEngineId,
  locale: ResolvedUiLocale,
): string {
  return t(locale, `mcp.eng.${engineId}` as I18nKey);
}

export function getLocalizedResponseLanguageLabel(
  preset: ResponseLanguagePreset,
  fallbackLabel: string,
  locale: ResolvedUiLocale,
): string {
  if (preset === "auto") return t(locale, "persona.langAuto");
  if (preset === "custom") return t(locale, "persona.langCustom");
  return fallbackLabel;
}
