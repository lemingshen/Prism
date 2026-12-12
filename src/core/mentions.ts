/**
 * Pure TypeScript `@` mention query detection & fuzzy autocomplete ranking (FR-3.3).
 * Supports library items, PDF attachments, HTML web snapshots, notes, tags, and collections.
 */

import type { MentionCandidate, MentionKind } from "./types";

export interface AtMentionMatch {
  query: string;
  startOffset: number;
  endOffset: number;
}

/**
 * Extracts an active `@query` token immediately preceding the caret.
 * Returns `null` inside email addresses (`user@domain.com`) or across newlines.
 */
export function extractAtMentionQuery(textBeforeCaret: string): AtMentionMatch | null {
  if (!textBeforeCaret) return null;
  const normalized = textBeforeCaret.replace(/\u200B/g, "").replace(/\u00A0/g, " ");
  const atIdx = normalized.lastIndexOf("@");
  if (atIdx === -1) return null;

  // Must be at start of text or preceded by whitespace / opening punctuation (never inside an email)
  if (atIdx > 0) {
    const prev = normalized[atIdx - 1]!;
    if (!/[\s([{"']/.test(prev)) {
      return null;
    }
  }

  const query = normalized.slice(atIdx + 1);
  // Stop matching once user types a newline or an overly long sentence
  if (query.includes("\n") || query.length > 48) {
    return null;
  }
  // If user typed two consecutive spaces after `@query`, assume they moved on to normal prose
  if (/\s{2,}/.test(query)) {
    return null;
  }

  return {
    query,
    startOffset: atIdx,
    endOffset: normalized.length,
  };
}

/**
 * Lightweight fuzzy match score (higher is better; 0 means no match).
 * Ranks exact prefix > word-boundary match > contiguous substring > ordered subsequence.
 */
export function fuzzyScore(target: string, rawQuery: string): number {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return 1;
  const text = target.toLowerCase();
  if (!text) return 0;

  if (text === query) return 120;
  if (text.startsWith(query)) return 100 - Math.min(20, text.length - query.length) * 0.2;

  const subIdx = text.indexOf(query);
  if (subIdx !== -1) {
    const atWordBoundary = subIdx === 0 || /[\s/_.:-]/.test(text[subIdx - 1]!);
    return (atWordBoundary ? 84 : 68) - Math.min(24, subIdx * 0.4);
  }

  // Ordered subsequence match across tokens/characters
  let qPos = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let i = 0; i < text.length && qPos < query.length; i += 1) {
    if (text[i] === query[qPos]) {
      consecutive += 1;
      const isBoundary = i === 0 || /[\s/_.:-]/.test(text[i - 1]!);
      bonus += isBoundary ? 4 : 1;
      if (consecutive > 1) bonus += 2;
      qPos += 1;
    } else {
      consecutive = 0;
    }
  }

  if (qPos < query.length) {
    return 0;
  }

  return Math.max(10, 32 + bonus - Math.min(20, (text.length - query.length) * 0.15));
}

const KIND_PRIORITY: Record<MentionKind, number> = {
  item: 6,
  clipboard: 5,
  pdf: 5,
  note: 4,
  collection: 3,
  tag: 2,
  snapshot: 1,
};

export type MentionFilterTab = "all" | MentionKind;

/**
 * Filters mention candidates for the active `@` picker tab so UI rendering and keyboard
 * selection always index the exact same ordered list.
 * The unified `Papers` (`"item"`) tab includes regular papers as well as standalone/supplementary
 * PDFs and file/snapshot attachments.
 */
export function filterMentionCandidatesByTab(
  candidates: MentionCandidate[],
  activeFilter: MentionFilterTab,
): MentionCandidate[] {
  if (activeFilter === "all") return candidates;
  if (activeFilter === "item") {
    return candidates.filter(
      (c) => c.kind === "item" || c.kind === "pdf" || c.kind === "snapshot",
    );
  }
  if (activeFilter === "pdf") {
    return candidates.filter((c) => c.kind === "pdf" || c.kind === "snapshot");
  }
  return candidates.filter((c) => c.kind === activeFilter);
}

/**
 * Selects a balanced multi-category set of `@` mention candidates so switching tabs
 * (`Papers`, `PDFs`, `Notes`, `Collections`, `Tags`) always displays relevant matches
 * without one abundant category (e.g. Papers) crowding out all other tabs.
 */
export function selectBalancedMentionCandidates(
  candidates: MentionCandidate[],
  query: string,
  options?: { perKindLimit?: number; maxTotal?: number },
): MentionCandidate[] {
  const perKindLimit = options?.perKindLimit ?? 20;
  const maxTotal = options?.maxTotal ?? 90;
  const trimmed = query.trim();

  if (!trimmed) {
    const counts = new Map<MentionKind, number>();
    const sorted = [...candidates].sort((a, b) => KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind]);
    const out: MentionCandidate[] = [];
    for (const item of sorted) {
      const seen = counts.get(item.kind) ?? 0;
      if (seen >= perKindLimit) continue;
      counts.set(item.kind, seen + 1);
      out.push(item);
      if (out.length >= maxTotal) break;
    }
    return out;
  }

  const scored: Array<{ item: MentionCandidate; score: number }> = [];
  for (const item of candidates) {
    const labelScore = fuzzyScore(item.label, trimmed);
    const subScore = item.subtitle ? fuzzyScore(item.subtitle, trimmed) * 0.72 : 0;
    const kindScore = fuzzyScore(item.kind, trimmed) * 0.45;
    const best = Math.max(labelScore, subScore, kindScore);
    if (best > 0) {
      scored.push({
        item,
        score: best + KIND_PRIORITY[item.kind] * 0.35,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));

  const counts = new Map<MentionKind, number>();
  const out: MentionCandidate[] = [];
  for (const entry of scored) {
    const seen = counts.get(entry.item.kind) ?? 0;
    if (seen >= perKindLimit) continue;
    counts.set(entry.item.kind, seen + 1);
    out.push(entry.item);
    if (out.length >= maxTotal) break;
  }
  return out;
}

/**
 * Ranks and filters mention candidates by fuzzy match across label, subtitle, and kind.
 */
export function scoreAndFilterMentions(
  candidates: MentionCandidate[],
  query: string,
  options?: { kindFilter?: MentionKind | "all"; limit?: number },
): MentionCandidate[] {
  const kindFilter = options?.kindFilter ?? "all";
  const limit = options?.limit ?? 18;
  const trimmed = query.trim();

  const filtered =
    kindFilter === "all" ? candidates : candidates.filter((c) => c.kind === kindFilter);

  if (!trimmed) {
    return [...filtered]
      .sort((a, b) => KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind])
      .slice(0, limit);
  }

  const scored: Array<{ item: MentionCandidate; score: number }> = [];
  for (const item of filtered) {
    const labelScore = fuzzyScore(item.label, trimmed);
    const subScore = item.subtitle ? fuzzyScore(item.subtitle, trimmed) * 0.72 : 0;
    const kindScore = fuzzyScore(item.kind, trimmed) * 0.45;
    const best = Math.max(labelScore, subScore, kindScore);
    if (best > 0) {
      scored.push({
        item,
        score: best + KIND_PRIORITY[item.kind] * 0.35,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.slice(0, limit).map((entry) => entry.item);
}
