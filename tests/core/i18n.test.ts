import { describe, expect, it } from "vitest";
import {
  createTranslator,
  formatRelativeTime,
  getFreeEngineDescription,
  getLocalizedTaskRoleMeta,
  getReasoningEffortHint,
  getReasoningEffortLabel,
  getSkillCategoryLabel,
  I18N_DICTIONARIES,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  SUPPORTED_UI_LOCALES,
  t,
  UI_LOCALE_META,
  UI_LOCALE_OPTIONS,
  type I18nKey,
} from "../../src/core/i18n";
import {
  getDefaultPaperStarters,
  getDefaultSynthesisStarters,
} from "../../src/core/starterPrompts";

describe("Full 6-Locale UI & Host Localization (FR-13.1 & NFR-9)", () => {
  it("exposes all 6 requested display locales with corresponding country/region flags", () => {
    expect(SUPPORTED_UI_LOCALES).toEqual([
      "en-US",
      "en-GB",
      "zh-CN",
      "zh-HK",
      "ja-JP",
      "ko-KR",
    ]);

    expect(UI_LOCALE_META["en-US"]).toMatchObject({ flag: "🇺🇸", label: "English (US)" });
    expect(UI_LOCALE_META["en-GB"]).toMatchObject({ flag: "🇬🇧", label: "English (UK)" });
    expect(UI_LOCALE_META["zh-CN"]).toMatchObject({
      flag: "🇨🇳",
      label: "Simplified Chinese (CN)",
      nativeLabel: "简体中文",
    });
    expect(UI_LOCALE_META["zh-HK"]).toMatchObject({
      flag: "🇭🇰",
      label: "Traditional Chinese (HK)",
      nativeLabel: "繁體中文",
    });
    expect(UI_LOCALE_META["ja-JP"]).toMatchObject({
      flag: "🇯🇵",
      label: "Japanese (JP)",
      nativeLabel: "日本語",
    });
    expect(UI_LOCALE_META["ko-KR"]).toMatchObject({
      flag: "🇰🇷",
      label: "Korean (South Korea)",
      nativeLabel: "한국어",
    });

    // Auto + 6 explicit locales
    expect(UI_LOCALE_OPTIONS.map((o) => o.value)).toEqual([
      "auto",
      "en-US",
      "en-GB",
      "zh-CN",
      "zh-HK",
      "ja-JP",
      "ko-KR",
    ]);
  });

  it("guarantees exact key completeness, non-empty values, and placeholder parity across all 6 locales", () => {
    const enKeys = Object.keys(I18N_DICTIONARIES["en-US"]).sort();
    expect(enKeys.length).toBeGreaterThan(350);

    for (const locale of SUPPORTED_UI_LOCALES) {
      const dict = I18N_DICTIONARIES[locale];
      const keys = Object.keys(dict).sort();
      expect(keys, `Key mismatch for ${locale}`).toEqual(enKeys);

      for (const key of enKeys as I18nKey[]) {
        const value = dict[key];
        expect(value.trim().length, `Empty value for ${locale}:${key}`).toBeGreaterThan(0);

        const enVars = Array.from(
          I18N_DICTIONARIES["en-US"][key].matchAll(/\{([a-zA-Z0-9_]+)\}/g),
        )
          .map((m) => m[1])
          .sort();
        const locVars = Array.from(value.matchAll(/\{([a-zA-Z0-9_]+)\}/g))
          .map((m) => m[1])
          .sort();
        expect(locVars, `Placeholder mismatch for ${locale}:${key}`).toEqual(enVars);
      }
    }
  });

  it("resolves auto locale from Zotero locale strings and honors explicit overrides for all 6 locales", () => {
    // Auto resolution from Zotero locale strings
    expect(resolveUiLocale("auto", "en-US")).toBe("en-US");
    expect(resolveUiLocale("auto", "en-GB")).toBe("en-GB");
    expect(resolveUiLocale("auto", "en-AU")).toBe("en-GB");
    expect(resolveUiLocale("auto", "en-NZ")).toBe("en-GB");
    expect(resolveUiLocale("auto", "en-IE")).toBe("en-GB");
    expect(resolveUiLocale("auto", "zh-CN")).toBe("zh-CN");
    expect(resolveUiLocale("auto", "zh-Hans")).toBe("zh-CN");
    expect(resolveUiLocale("auto", "zh-SG")).toBe("zh-CN");
    expect(resolveUiLocale("auto", "zh-HK")).toBe("zh-HK");
    expect(resolveUiLocale("auto", "zh-TW")).toBe("zh-HK");
    expect(resolveUiLocale("auto", "zh-MO")).toBe("zh-HK");
    expect(resolveUiLocale("auto", "zh-Hant")).toBe("zh-HK");
    expect(resolveUiLocale("auto", "ja")).toBe("ja-JP");
    expect(resolveUiLocale("auto", "ja-JP")).toBe("ja-JP");
    expect(resolveUiLocale("auto", "ko")).toBe("ko-KR");
    expect(resolveUiLocale("auto", "ko-KR")).toBe("ko-KR");
    expect(resolveUiLocale("auto", "de-DE")).toBe("en-US");
    expect(resolveUiLocale("auto", "")).toBe("en-US");

    // Manual override beats Zotero locale
    for (const locale of SUPPORTED_UI_LOCALES) {
      expect(resolveUiLocale(locale, "de-DE")).toBe(locale);
    }

    // Preference sanitization aliases
    expect(sanitizeUiLocalePreference("en")).toBe("en-US");
    expect(sanitizeUiLocalePreference("en_GB")).toBe("en-GB");
    expect(sanitizeUiLocalePreference("en-uk")).toBe("en-GB");
    expect(sanitizeUiLocalePreference("zh")).toBe("zh-CN");
    expect(sanitizeUiLocalePreference("zh-TW")).toBe("zh-HK");
    expect(sanitizeUiLocalePreference("zh_HK")).toBe("zh-HK");
    expect(sanitizeUiLocalePreference("ja")).toBe("ja-JP");
    expect(sanitizeUiLocalePreference("jp")).toBe("ja-JP");
    expect(sanitizeUiLocalePreference("ko")).toBe("ko-KR");
    expect(sanitizeUiLocalePreference("kr")).toBe("ko-KR");
    expect(sanitizeUiLocalePreference("invalid")).toBe("auto");
  });

  it("interpolates template variables and preserves authentic regional phrasing across all 6 locales", () => {
    expect(t("en-US", "sidebar.paperSessions", { count: 4 })).toBe("Paper Sessions (4)");
    expect(t("en-GB", "welcome.customizeStarters")).toBe("Customise prompts");
    expect(t("zh-CN", "sidebar.paperSessions", { count: 4 })).toBe("当前文献对话（4）");
    expect(t("zh-HK", "settings.windowTitle")).toBe("Prism 設定");
    expect(t("ja-JP", "settings.windowTitle")).toBe("Prism 設定");
    expect(t("ko-KR", "settings.windowTitle")).toBe("Prism 설정");

    const trZh = createTranslator("zh-CN");
    expect(trZh("onboarding.title")).toBe("欢迎使用 Prism");
    expect(trZh("chatSearch.noMatches", { query: "attention" })).toContain("attention");

    const trJa = createTranslator("ja-JP");
    expect(trJa("host.toolbarTooltip", { shortcut: "⌘J" })).toContain("⌘J");

    const trKo = createTranslator("ko-KR");
    expect(trKo("host.noApiKeyError", { name: "Claude" })).toContain("Claude");
  });

  it("provides localized starter prompts, relative timestamps, and helper labels in all 6 locales", () => {
    const now = Date.now();
    for (const locale of SUPPORTED_UI_LOCALES) {
      const paperStarters = getDefaultPaperStarters(locale);
      const synthStarters = getDefaultSynthesisStarters(locale);
      expect(paperStarters.length).toBeGreaterThanOrEqual(4);
      expect(synthStarters.length).toBeGreaterThanOrEqual(3);
      for (const s of [...paperStarters, ...synthStarters]) {
        expect(s.title.trim().length).toBeGreaterThan(0);
        expect(s.prompt.trim().length).toBeGreaterThan(0);
      }

      expect(formatRelativeTime(now - 5_000, locale).length).toBeGreaterThan(0);
      expect(formatRelativeTime(now - 10 * 60_000, locale)).toContain("10");
      expect(formatRelativeTime(now - 3 * 3_600_000, locale)).toContain("3");
      expect(formatRelativeTime(now - 2 * 86_400_000, locale)).toContain("2");

      expect(getReasoningEffortLabel("high", locale).length).toBeGreaterThan(0);
      expect(getReasoningEffortHint("medium", locale).length).toBeGreaterThan(0);
      expect(getLocalizedTaskRoleMeta("chat", locale).label.length).toBeGreaterThan(0);
      expect(getSkillCategoryLabel("research", locale).length).toBeGreaterThan(0);
      expect(getFreeEngineDescription("duckduckgo", locale).length).toBeGreaterThan(0);
    }
  });
});
