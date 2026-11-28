import type { JSX } from "preact";
import { useMemo } from "preact/hooks";
import type { ResolvedUiLocale } from "../../core/i18n";
import type { LocalizedReleaseNotes, ReleaseNotesLocaleKey } from "../../core/types";
import {
  parseReleaseNotesEntries,
  parseReleaseNotesInline,
  type ReleaseNotesSectionKind,
  resolveLocalizedReleaseNotes,
} from "../../core/updateChecker";
import { useI18n } from "../i18nContext";

interface ReleaseChangelogBoxProps {
  releaseNotes?: LocalizedReleaseNotes;
  version?: string;
  locale: ResolvedUiLocale;
  compact?: boolean;
}

const FALLBACK_LOCALE_LABELS: Record<ReleaseNotesLocaleKey, string> = {
  en: "English",
  "zh-CN": "简体中文",
  "zh-HK": "繁體中文",
  "ja-JP": "日本語",
  "ko-KR": "한국어",
};

function renderInlineSpans(text: string): JSX.Element[] {
  const spans = parseReleaseNotesInline(text);
  return spans.map((span, idx) => {
    if (span.type === "strong") {
      return <strong key={idx}>{span.text}</strong>;
    }
    if (span.type === "code") {
      return (
        <code key={idx} class="prism-changelog-code">
          {span.text}
        </code>
      );
    }
    return <span key={idx}>{span.text}</span>;
  });
}

export function ReleaseChangelogBox({
  releaseNotes,
  version,
  locale,
  compact = false,
}: ReleaseChangelogBoxProps): JSX.Element | null {
  const { t: tr } = useI18n();

  const resolved = useMemo(
    () => resolveLocalizedReleaseNotes(releaseNotes, locale),
    [releaseNotes, locale],
  );

  const sections = useMemo(
    () => (resolved ? parseReleaseNotesEntries(resolved.markdown) : []),
    [resolved],
  );

  if (!resolved || sections.length === 0) {
    return null;
  }

  const getBadgeLabel = (kind: ReleaseNotesSectionKind, heading?: string): string | null => {
    switch (kind) {
      case "added":
        return tr("updates.changelogAdded");
      case "fixed":
        return tr("updates.changelogFixed");
      case "changed":
        return tr("updates.changelogChanged");
      default:
        return heading || null;
    }
  };

  const fallbackPillLabel = resolved.isFallback
    ? resolved.localeKey === "en"
      ? tr("updates.changelogFallbackHint")
      : FALLBACK_LOCALE_LABELS[resolved.localeKey]
    : null;

  return (
    <section
      class={`prism-changelog-box${compact ? " is-compact" : ""}`}
      aria-label={version ? tr("updates.changelogTitle", { version }) : undefined}
    >
      <div class="prism-changelog-header">
        <span class="prism-changelog-title">
          {version ? tr("updates.changelogTitle", { version }) : tr("updates.viewReleaseBtn")}
        </span>
        {fallbackPillLabel && (
          <span class="prism-changelog-fallback-pill">{fallbackPillLabel}</span>
        )}
      </div>

      <div class="prism-changelog-scroll">
        {sections.map((section, sIdx) => {
          const badge = getBadgeLabel(section.kind, section.heading);
          return (
            <div key={sIdx} class="prism-changelog-section">
              {badge && (
                <div class="prism-changelog-section-head">
                  <span class={`prism-changelog-badge is-${section.kind}`}>{badge}</span>
                </div>
              )}
              <ul class="prism-changelog-list">
                {section.items.map((item, iIdx) => (
                  <li key={iIdx} class="prism-changelog-item">
                    {renderInlineSpans(item)}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
