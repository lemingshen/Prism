import type { JSX } from "preact";
import { useMemo } from "preact/hooks";
import type { ResolvedUiLocale } from "../../core/i18n";
import type {
  LocalizedReleaseNotes,
  ReleaseNotesLocaleKey,
  VersionedReleaseNotesEntry,
} from "../../core/types";
import {
  parseReleaseNotesEntries,
  parseReleaseNotesInline,
  type ReleaseNotesSection,
  type ReleaseNotesSectionKind,
  resolveLocalizedReleaseNotes,
} from "../../core/updateChecker";
import { useI18n } from "../i18nContext";

interface ReleaseChangelogBoxProps {
  releaseNotes?: LocalizedReleaseNotes;
  releaseHistory?: VersionedReleaseNotesEntry[];
  currentVersion?: string;
  version?: string;
  locale: ResolvedUiLocale;
  compact?: boolean;
}

interface ResolvedVersionBlock {
  version: string;
  sections: ReleaseNotesSection[];
  localeKey: ReleaseNotesLocaleKey;
  isFallback: boolean;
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
  releaseHistory,
  currentVersion,
  version,
  locale,
  compact = false,
}: ReleaseChangelogBoxProps): JSX.Element | null {
  const { t: tr } = useI18n();

  const versionBlocks = useMemo<ResolvedVersionBlock[]>(() => {
    const rawEntries: VersionedReleaseNotesEntry[] =
      releaseHistory && releaseHistory.length > 0
        ? releaseHistory
        : releaseNotes
          ? [{ version: version ?? "", notes: releaseNotes }]
          : [];

    const blocks: ResolvedVersionBlock[] = [];
    for (const entry of rawEntries) {
      const resolved = resolveLocalizedReleaseNotes(entry.notes, locale);
      if (!resolved) continue;
      const sections = parseReleaseNotesEntries(resolved.markdown);
      if (sections.length === 0) continue;
      blocks.push({
        version: entry.version,
        sections,
        localeKey: resolved.localeKey,
        isFallback: resolved.isFallback,
      });
    }
    return blocks;
  }, [releaseHistory, releaseNotes, version, locale]);

  if (versionBlocks.length === 0) {
    return null;
  }

  const isMultiVersion = versionBlocks.length > 1;
  const fallbackBlock = versionBlocks.find((b) => b.isFallback);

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

  const fallbackPillLabel = fallbackBlock
    ? fallbackBlock.localeKey === "en"
      ? tr("updates.changelogFallbackHint")
      : FALLBACK_LOCALE_LABELS[fallbackBlock.localeKey]
    : null;

  const headerTitle =
    isMultiVersion && currentVersion && version
      ? tr("updates.changelogRangeTitle", { from: currentVersion, to: version })
      : version
        ? tr("updates.changelogTitle", { version })
        : tr("updates.viewReleaseBtn");

  return (
    <section
      class={`prism-changelog-box${compact ? " is-compact" : ""}${isMultiVersion ? " is-multi" : ""}`}
      aria-label={headerTitle}
    >
      <div class="prism-changelog-header">
        <span class="prism-changelog-title">{headerTitle}</span>
        <div class="prism-changelog-header-pills">
          {isMultiVersion && (
            <span class="prism-changelog-count-pill">
              {tr("updates.changelogVersionCount", { count: versionBlocks.length })}
            </span>
          )}
          {fallbackPillLabel && (
            <span class="prism-changelog-fallback-pill">{fallbackPillLabel}</span>
          )}
        </div>
      </div>

      <div class="prism-changelog-scroll">
        {versionBlocks.map((block, vIdx) => (
          <div
            key={block.version || vIdx}
            class={isMultiVersion ? "prism-changelog-version-block" : "prism-changelog-single-block"}
          >
            {isMultiVersion && block.version && (
              <div class="prism-changelog-version-head">
                <span class="prism-changelog-version-pill">v{block.version}</span>
                {vIdx === 0 && (
                  <span class="prism-changelog-latest-tag">{tr("updates.changelogLatestTag")}</span>
                )}
                <span class="prism-changelog-version-rule" aria-hidden="true" />
              </div>
            )}
            {block.sections.map((section, sIdx) => {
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
        ))}
      </div>
    </section>
  );
}
