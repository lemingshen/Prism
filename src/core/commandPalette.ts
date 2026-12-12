/**
 * Pure TypeScript Quick Command Palette (`⌘K` / `Ctrl+K`) search & ranking engine (Epic 23: FR-23.1).
 * Supports fast fuzzy matching across `/` research skills, models & reasoning efforts,
 * standalone Prism tools, recent sessions, and Settings sections.
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import type {
  ReasoningEffort,
  SettingsTabId,
  SlashCommandCandidate,
} from "./types";

export type CommandPaletteCategory =
  | "actions"
  | "skills"
  | "models"
  | "effort"
  | "sessions"
  | "settings";

export type CommandPalettePayload =
  | { kind: "new_chat" }
  | { kind: "open_citation_graph" }
  | { kind: "open_contradiction_radar" }
  | { kind: "open_extraction_matrix" }
  | { kind: "open_vision_ocr" }
  | { kind: "open_highlights_outline" }
  | { kind: "run_xray_lens" }
  | { kind: "open_slides_studio" }
  | { kind: "open_benchmark_explorer" }
  | { kind: "open_field_pulse" }
  | { kind: "open_research_canvas" }
  | { kind: "run_math_audit" }
  | { kind: "run_toy_repro" }
  | { kind: "run_code_bridge" }
  | { kind: "open_deep_research" }
  | { kind: "toggle_bilingual_reader" }
  | { kind: "run_paper_diff" }
  | { kind: "run_research_gaps" }
  | { kind: "run_upgrade_preprints" }
  | { kind: "run_reading_queue" }
  | { kind: "run_guided_read" }
  | { kind: "run_reading_path" }
  | { kind: "run_controlled_auto_tag" }
  | { kind: "attach_clipboard" }
  | { kind: "open_collection_memory" }
  | { kind: "open_diagnostics_report" }
  | { kind: "open_all_history" }
  | { kind: "open_outline" }
  | { kind: "open_settings"; tab?: SettingsTabId; anchorId?: string }
  | { kind: "run_skill"; command: SlashCommandCandidate }
  | { kind: "switch_model"; providerId: string; model: string }
  | { kind: "set_effort"; effort: ReasoningEffort }
  | { kind: "switch_session"; sessionId: string };

export interface CommandPaletteItem {
  id: string;
  category: CommandPaletteCategory;
  title: string;
  subtitle?: string;
  badge?: string;
  keywords?: string[];
  active?: boolean;
  payload: CommandPalettePayload;
}

export interface CommandPaletteSearchResult {
  item: CommandPaletteItem;
  score: number;
  titleMatchIndices: number[];
}

export interface FuzzyMatchResult {
  score: number;
  indices: number[];
}

/**
 * Lightweight, allocation-minimal fuzzy subsequence scorer (< 1 ms for hundreds of items).
 * Rewards exact prefixes, word-boundary starts, and consecutive character runs.
 */
export function fuzzyMatchText(query: string, target: string): FuzzyMatchResult | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { score: 1, indices: [] };
  }
  const t = target.toLowerCase();
  if (!t) return null;

  // Fast exact substring check for strong boost
  const exactIdx = t.indexOf(q);
  if (exactIdx !== -1) {
    const indices: number[] = [];
    for (let i = 0; i < q.length; i += 1) {
      indices.push(exactIdx + i);
    }
    const isStart = exactIdx === 0;
    const isWordBoundary =
      isStart || /[\s/_.:-]/.test(t.charAt(exactIdx - 1));
    const score =
      (isStart ? 120 : isWordBoundary ? 95 : 70) +
      Math.min(25, q.length * 2) -
      Math.min(20, exactIdx * 0.5) -
      Math.min(10, (t.length - q.length) * 0.1);
    return { score, indices };
  }

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  const indices: number[] = [];

  for (let ti = 0; ti < t.length && qi < q.length; ti += 1) {
    if (t.charCodeAt(ti) === q.charCodeAt(qi)) {
      indices.push(ti);
      consecutive += 1;
      const isStart = ti === 0;
      const isBoundary = isStart || /[\s/_.:-]/.test(t.charAt(ti - 1));
      score += 10 + (isStart ? 14 : isBoundary ? 9 : 0) + (consecutive > 1 ? 6 * consecutive : 0);
      qi += 1;
    } else {
      consecutive = 0;
      score -= 0.2;
    }
  }

  if (qi < q.length) {
    return null;
  }

  // Normalize gently by target length so tighter matches rank higher
  score -= Math.min(12, (t.length - q.length) * 0.15);
  return { score: Math.max(1, score), indices };
}

const CATEGORY_ORDER: Record<CommandPaletteCategory, number> = {
  actions: 0,
  skills: 1,
  models: 2,
  effort: 3,
  sessions: 4,
  settings: 5,
};

export function filterCommandPaletteItems(
  items: readonly CommandPaletteItem[],
  query: string,
  maxResults = 48,
): CommandPaletteSearchResult[] {
  const trimmed = query.trim();
  if (!trimmed) {
    return items.slice(0, maxResults).map((item) => ({
      item,
      score: 100 - CATEGORY_ORDER[item.category] * 5 + (item.active ? 2 : 0),
      titleMatchIndices: [],
    }));
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const results: CommandPaletteSearchResult[] = [];

  for (const item of items) {
    const titleMatch = fuzzyMatchText(trimmed, item.title);
    const subMatch = item.subtitle ? fuzzyMatchText(trimmed, item.subtitle) : null;
    const badgeMatch = item.badge ? fuzzyMatchText(trimmed, item.badge) : null;
    let kwScore = 0;
    if (item.keywords) {
      for (const kw of item.keywords) {
        const m = fuzzyMatchText(trimmed, kw);
        if (m && m.score > kwScore) {
          kwScore = m.score;
        }
      }
    }

    let bestScore = Math.max(
      titleMatch ? titleMatch.score * 1.35 : 0,
      subMatch ? subMatch.score * 0.9 : 0,
      badgeMatch ? badgeMatch.score * 0.85 : 0,
      kwScore * 0.95,
    );

    // Multi-word query fallback (e.g. "claude sonnet" or "settings privacy")
    if (bestScore <= 0 && tokens.length > 1) {
      const haystack = [
        item.title,
        item.subtitle ?? "",
        item.badge ?? "",
        ...(item.keywords ?? []),
      ]
        .join(" ")
        .toLowerCase();
      let tokenSum = 0;
      let allMatched = true;
      for (const tok of tokens) {
        const m = fuzzyMatchText(tok, haystack);
        if (!m) {
          allMatched = false;
          break;
        }
        tokenSum += m.score;
      }
      if (allMatched) {
        bestScore = tokenSum / tokens.length;
      }
    }

    if (bestScore > 0) {
      // Slight tie-breaker preference for skills when query starts with `/`
      const slashBoost = trimmed.startsWith("/") && item.category === "skills" ? 30 : 0;
      results.push({
        item,
        score: bestScore + slashBoost - CATEGORY_ORDER[item.category] * 0.5,
        titleMatchIndices: titleMatch?.indices ?? [],
      });
    }
  }

  results.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 0.001) {
      return b.score - a.score;
    }
    return CATEGORY_ORDER[a.item.category] - CATEGORY_ORDER[b.item.category];
  });

  return results.slice(0, maxResults);
}
