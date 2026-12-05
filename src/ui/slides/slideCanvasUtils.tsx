/**
 * Shared canvas, theme, layout, pacing, and rich-text utilities for Prism Slides Studio.
 */

import katex from "katex";
import type { JSX } from "preact";
import {
  estimateSlideSpeakingSeconds,
  resolveEffectiveSlideTheme,
} from "../../core/slideDesignSkill";
import type {
  SlideDeckPreset,
  SlideItem,
  SlideLayoutKind,
  SlideThemeId,
} from "../../core/types";

export const LANGUAGE_OPTIONS = [
  { value: "auto", label: "Auto (Follow Prism Persona)" },
  { value: "English", label: "English" },
  { value: "Simplified Chinese", label: "简体中文 (Simplified Chinese)" },
  { value: "Traditional Chinese", label: "繁體中文 (Traditional Chinese)" },
  { value: "Japanese", label: "日本語 (Japanese)" },
  { value: "Korean", label: "한국어 (Korean)" },
  { value: "German", label: "Deutsch (German)" },
  { value: "French", label: "Français (French)" },
  { value: "Spanish", label: "Español (Spanish)" },
] as const;

export const LAYOUT_META: Record<
  SlideLayoutKind,
  { label: string; shortLabel: string; description: string }
> = {
  title: {
    label: "Cover Title",
    shortLabel: "Cover",
    description: "Hero cover slide with title, subtitle, authors & venue",
  },
  section: {
    label: "Section Divider",
    shortLabel: "Section",
    description: "Bold chapter / act transition slide",
  },
  bullets: {
    label: "Key Points",
    shortLabel: "Bullets",
    description: "Scannable assertion points with optional KPI strip",
  },
  "split-figure": {
    label: "Split Figure",
    shortLabel: "Split Fig",
    description: "Cropped PDF figure paired with analytical callouts",
  },
  "figure-full": {
    label: "Full Exhibit",
    shortLabel: "Full Fig",
    description: "Full-width high-resolution diagram or multi-panel plot",
  },
  "two-column": {
    label: "Two-Column",
    shortLabel: "2-Col",
    description: "Side-by-side comparison cards",
  },
  metrics: {
    label: "KPI Metrics",
    shortLabel: "Metrics",
    description: "Hero quantitative dashboard cards + takeaways",
  },
  timeline: {
    label: "Pipeline / Flow",
    shortLabel: "Timeline",
    description: "3–5 sequential method or workflow stages",
  },
  chart: {
    label: "Data Chart",
    shortLabel: "Chart",
    description: "Native quantitative Bar, Horizontal Bar, or Line chart",
  },
  table: {
    label: "Data Table",
    shortLabel: "Table",
    description: "Compact benchmark matrix with winning row highlight",
  },
  equation: {
    label: "Focal Equation",
    shortLabel: "Equation",
    description: "Display KaTeX formula with intuition callouts",
  },
  summary: {
    label: "Takeaways",
    shortLabel: "Summary",
    description: "Closing synthesis & seminar discussion points",
  },
};

export function buildThemeCssVars(
  themeId: SlideThemeId,
  customAccentHex?: string | null,
): Record<string, string> {
  const spec = resolveEffectiveSlideTheme(themeId, customAccentHex);
  const bodyStack = `"${spec.bodyFont}", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const headStack =
    spec.headingFont === "Georgia"
      ? `Georgia, "Times New Roman", "Noto Serif", serif`
      : `"${spec.headingFont}", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  return {
    "--slide-bg": `#${spec.canvasHex}`,
    "--slide-hero-bg": `#${spec.heroCanvasHex}`,
    "--slide-card-bg": `#${spec.cardHex}`,
    "--slide-border": `#${spec.borderHex}`,
    "--slide-ink": `#${spec.inkHex}`,
    "--slide-hero-ink": `#${spec.heroInkHex}`,
    "--slide-muted": `#${spec.mutedHex}`,
    "--slide-hero-muted": `#${spec.heroMutedHex}`,
    "--slide-accent": `#${spec.accentHex}`,
    "--slide-accent-soft": `#${spec.accentSoftHex}`,
    "--slide-accent2": `#${spec.highlightHex}`,
    "--slide-font-head": headStack,
    "--slide-font-body": bodyStack,
  };
}

export function renderLatexHtml(latex: string, displayMode = true): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
  } catch {
    return latex;
  }
}

/**
 * Renders bold (`**text**`), inline code (`` `code` ``), and inline math (`$...$`) safely into
 * Preact nodes with zero `<button>`/`<input>` HTML injection (Gecko sanitizer-safe).
 */
export function renderRichSlideText(text: string): Array<string | JSX.Element> {
  const tokens = text.split(/(\*\*[^*]+\*\*|\$[^$\n]+\$|`[^`\n]+`)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return <strong key={idx}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code key={idx} class="prism-slide-inline-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith("$") && tok.endsWith("$") && tok.length > 2) {
      return (
        <span
          key={idx}
          class="prism-slide-inline-math"
          dangerouslySetInnerHTML={{ __html: renderLatexHtml(tok.slice(1, -1), false) }}
        />
      );
    }
    return tok;
  });
}

export function formatSecondsCompact(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) return `${safe}s`;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

export function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  try {
    return new Date(ts).toLocaleDateString();
  } catch {
    return "";
  }
}

export function getSlideSpeakingBadge(slide: SlideItem): string {
  return `~${formatSecondsCompact(estimateSlideSpeakingSeconds(slide))}`;
}

export function countNotesWords(notes: string): number {
  const trimmed = notes.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const latin = trimmed
    .replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return latin + cjk;
}

export function getPresetShortBadge(preset: SlideDeckPreset): string {
  switch (preset) {
    case "group-meeting-5m":
      return "5m Lab";
    case "conference-talk-15m":
      return "15m Conf";
    case "journal-club-review":
      return "Journal Club";
  }
}
