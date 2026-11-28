import type { LlmChatMessage } from "../types";
import { estimateTokens } from "../uiHelpers";

export interface CompactionBudget {
  inputTokens: number;
  effectiveMaxContext: number;
  targetTokens: number;
  targetWords: number;
  maxOutputTokens: number;
  acceptableCeilingTokens: number;
  singleShotInputCharBudget: number;
}

export interface PreparedCompactionTurn {
  roleLabel: string;
  text: string;
  isPriorCheckpoint: boolean;
}

export interface PreparedCompactionTranscript {
  turns: PreparedCompactionTurn[];
  hasPriorCheckpoint: boolean;
  fullText: string;
  estimatedInputTokens: number;
}

const COMPACTED_PREFIX_RE = /^\[Compacted conversation summary from earlier turns\]\s*/i;
const CITATION_MANIFEST_COMMENT_RE = /<!--\s*prism-citations[\s\S]*?-->/gi;
const CITATION_MANIFEST_FENCE_RE = /```(?:prism-citations|json\s+prism-citations)[\s\S]*?```/gi;
const MAX_CODE_BLOCK_CHARS = 1200;

/**
 * Computes the single-paper extracted-text character budget proportional to the
 * active context cap (~45% of `maxContextTokens`, bounded to [6k, 260k] chars).
 * Removing the old 24k-char hard floor ensures small custom caps (e.g. 8k-14k)
 * leave real headroom for multi-turn conversation and compaction savings.
 */
export function computeSinglePaperCharBudget(maxContextTokens?: number): number {
  const effectiveCtx =
    typeof maxContextTokens === "number" && Number.isFinite(maxContextTokens) && maxContextTokens >= 2048
      ? Math.round(maxContextTokens)
      : 128_000;
  return Math.min(260_000, Math.max(6_000, Math.floor(effectiveCtx * 1.8)));
}

/**
 * Computes the effective token budget allocated to the implicit active paper in
 * the context meter (~45% of `maxContextTokens` ceiling), keeping the UI meter
 * aligned with `pdfTextIndex.ts`'s prioritized page budgeting.
 */
export function computeEffectivePaperTokenBudget(
  rawPaperTokens: number,
  maxContextTokens?: number,
): number {
  if (!Number.isFinite(rawPaperTokens) || rawPaperTokens <= 0) {
    return 0;
  }
  const maxPaperTokens = Math.max(1_500, Math.floor(computeSinglePaperCharBudget(maxContextTokens) / 4));
  return Math.min(Math.round(rawPaperTokens), maxPaperTokens);
}

/**
 * Computes an adaptive target compression budget targeting ~80%+ reduction while
 * keeping the resulting checkpoint <= 10% of the active context window (max 1,000 tok).
 */
export function computeCompactionBudget(
  inputTokens: number,
  maxContextTokens?: number,
): CompactionBudget {
  const safeInput = Math.max(1, Math.round(inputTokens));
  const effectiveMaxContext =
    typeof maxContextTokens === "number" &&
    Number.isFinite(maxContextTokens) &&
    maxContextTokens >= 2048
      ? Math.round(maxContextTokens)
      : 128_000;

  const ratioTarget = Math.round(safeInput * 0.18);
  const capCeiling = Math.max(180, Math.min(1_000, Math.floor(effectiveMaxContext * 0.1)));
  const strictUpper = Math.max(110, Math.floor(safeInput * 0.35));
  const targetTokens = Math.max(110, Math.min(ratioTarget, capCeiling, strictUpper));
  const targetWords = Math.max(75, Math.round(targetTokens * 0.72));
  const maxOutputTokens = Math.max(180, Math.min(1_250, Math.round(targetTokens * 1.3)));
  const acceptableCeilingTokens = Math.max(
    targetTokens + 85,
    Math.min(capCeiling + 120, Math.round(safeInput * 0.42)),
  );
  // Reserve 45% of window for system prompt + output + reasoning headroom during compaction
  const singleShotInputCharBudget = Math.min(
    140_000,
    Math.max(8_000, Math.floor(effectiveMaxContext * 0.55 * 4)),
  );

  return {
    inputTokens: safeInput,
    effectiveMaxContext,
    targetTokens,
    targetWords,
    maxOutputTokens,
    acceptableCeilingTokens,
    singleShotInputCharBudget,
  };
}

/**
 * Strips hidden citation manifests, redundant blank lines, and oversized raw code/JSON
 * dumps from historical turns before summarizing so the compaction model focuses on
 * high-signal research content rather than echoing boilerplate.
 */
export function cleanMessageTextForCompaction(raw: string): string {
  if (!raw) return "";
  let cleaned = raw
    .replace(CITATION_MANIFEST_COMMENT_RE, "")
    .replace(CITATION_MANIFEST_FENCE_RE, "");

  // Trim oversized fenced code/JSON blocks inside historical turns while keeping head & tail
  cleaned = cleaned.replace(/```[^\n]*\n[\s\S]*?```/g, (block) => {
    if (block.length <= MAX_CODE_BLOCK_CHARS) return block;
    const head = block.slice(0, 600).trimEnd();
    const tail = block.slice(-260).trimStart();
    return `${head}\n... [truncated ${block.length - 860} chars] ...\n${tail}`;
  });

  return cleaned.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Normalizes LLM chat messages into a compact, pre-cleaned transcript ready for
 * single-shot or chunked map-reduce compaction.
 */
export function prepareCompactionTranscript(
  messages: readonly LlmChatMessage[],
): PreparedCompactionTranscript {
  const turns: PreparedCompactionTurn[] = [];
  let hasPriorCheckpoint = false;

  for (const msg of messages) {
    const rawText = msg.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join("\n")
      .trim();
    if (!rawText) continue;

    // Skip synthetic acknowledgment paired with a prior prompt-fallback checkpoint
    if (
      msg.role === "assistant" &&
      rawText === "Understood. Continuing from the compacted context." &&
      hasPriorCheckpoint
    ) {
      continue;
    }

    const isPrior = COMPACTED_PREFIX_RE.test(rawText);
    if (isPrior) {
      hasPriorCheckpoint = true;
    }

    const body = cleanMessageTextForCompaction(
      isPrior ? rawText.replace(COMPACTED_PREFIX_RE, "") : rawText,
    );
    if (!body) continue;

    turns.push({
      roleLabel: isPrior ? "PRIOR_STATE" : msg.role.toUpperCase(),
      text: body,
      isPriorCheckpoint: isPrior,
    });
  }

  const fullText = turns.map((t) => `**${t.roleLabel}:** ${t.text}`).join("\n\n");
  return {
    turns,
    hasPriorCheckpoint,
    fullText,
    estimatedInputTokens: estimateTokens(fullText),
  };
}

/**
 * Splits oversized transcripts into turn-aligned chunks that fit comfortably inside
 * the summarizer's safe single-shot input budget for map-reduce compaction.
 */
export function chunkCompactionTurns(
  turns: readonly PreparedCompactionTurn[],
  maxChunkChars: number,
): string[] {
  const safeMax = Math.max(2_000, Math.round(maxChunkChars));
  const chunks: string[] = [];
  let currentParts: string[] = [];
  let currentLen = 0;

  const flush = () => {
    if (currentParts.length > 0) {
      chunks.push(currentParts.join("\n\n"));
      currentParts = [];
      currentLen = 0;
    }
  };

  for (const turn of turns) {
    const formatted = `**${turn.roleLabel}:** ${turn.text}`;
    if (formatted.length > safeMax) {
      flush();
      // Split an individually huge turn into bounded slices
      for (let offset = 0; offset < formatted.length; offset += safeMax) {
        chunks.push(formatted.slice(offset, offset + safeMax));
      }
      continue;
    }
    const separator = currentParts.length > 0 ? 2 : 0;
    if (currentParts.length > 0 && currentLen + separator + formatted.length > safeMax) {
      flush();
    }
    currentParts.push(formatted);
    currentLen += separator + formatted.length;
  }
  flush();

  return chunks;
}

/**
 * Concise, high-density compaction instructions passed to native compaction APIs
 * (Anthropic `compact_20260112` `instructions` & OpenAI `/responses/compact` `instructions`).
 */
export function buildNativeCompactionInstructions(targetWords: number): string {
  const cap = Math.max(80, Math.round(targetWords));
  const cjkCap = Math.round(cap * 1.6);
  return [
    `Compact this academic research conversation into a dense working-memory state block (HARD LIMIT: <= ${cap} words or ~${cjkCap} CJK chars).`,
    "The active paper (if any) stays attached on future turns, but other discussed papers, notes, or tool results do NOT—do NOT re-summarize general background of the active paper.",
    "Preserve ONLY durable conversation state using terse bullets: (1) papers/items/notes/collections discussed with exact Zotero IDs (`itemKey`, `noteKey`, `collectionKey`) and (Author Year, p. N) refs, (2) verified conclusions, derivations, numbers, user corrections, and preferences/format constraints, (3) completed, rejected, or undone Zotero Approval Card actions & user clarification answers (so rejected proposals are never re-suggested), and (4) open questions or next steps.",
    "No preamble, no filler prose, no repetition.",
  ].join(" ");
}

/**
 * Builds the optimized system prompt for client-side compaction (used when the active
 * provider lacks a native compaction API or is below Anthropic's 50k minimum floor).
 */
export function buildOptimizedCompactionSystemPrompt(options: {
  targetWords: number;
  hasPriorCheckpoint: boolean;
  isChunkStep?: boolean;
}): string {
  const cap = Math.max(70, Math.round(options.targetWords));
  const cjkCap = Math.round(cap * 1.6);
  const lines = [
    `You are a high-compression academic context compactor. HARD LIMIT: <= ${cap} words (or ~${cjkCap} CJK chars).`,
    "The active paper (if any) stays attached on future turns, but other discussed papers, notes, and tool results do NOT—skip general background of the active paper.",
    "Record ONLY conversation-specific working memory in telegraphic bullets using at most 4 short sections:",
    "**Discussed:** papers/topics/figures/equations with exact Zotero IDs (`itemKey`/`noteKey`/`collectionKey`) and `(Author Year, p. N)` refs.",
    "**Established:** terse 1-line findings, derivations, numbers, user corrections, and user preferences/constraints.",
    "**Actions & Decisions:** committed/rejected/undone Zotero Approval Cards and user clarification answers (omit if none).",
    "**Open:** unanswered questions or active next steps (omit section if none).",
    "Rules: zero prose filler, zero greetings, zero meta-commentary; prefer symbols/notation and exact IDs over long explanations.",
  ];
  if (options.hasPriorCheckpoint) {
    lines.push(
      "Merge `PRIOR_STATE` with the newer turns into ONE deduplicated state block—drop superseded or redundant points.",
    );
  }
  if (options.isChunkStep) {
    lines.push("This is one segment of a longer thread; keep only durable facts, IDs, decisions, and citations.");
  }
  return lines.join("\n");
}

/**
 * Builds the second-pass condensation prompt used only when an LLM exceeds the
 * target compression ceiling on pass 1 (e.g. verbose models ignoring soft word limits).
 */
export function buildCondensationPrompt(draftSummary: string, targetWords: number): string {
  const cap = Math.max(70, Math.round(targetWords));
  const cjkCap = Math.round(cap * 1.6);
  return [
    `Tighten the following conversation checkpoint to STRICTLY <= ${cap} words (or ~${cjkCap} CJK chars; aim for ~${Math.round(cap * 0.8)} words).`,
    "Keep exact equations, numbers, Zotero IDs (`itemKey`/`noteKey`/`collectionKey`), page refs `(p. N)`, user corrections/decisions, Approval Card outcomes, and open questions; cut all prose padding and general paper background.",
    "Output ONLY the condensed checkpoint:",
    "",
    draftSummary,
  ].join("\n");
}

/**
 * Deterministic last-resort safety trim if a model still returns a summary larger than
 * the hard ceiling after condensation. Preserves complete lines cleanly without mid-word cuts.
 */
export function enforceHardSummaryCap(summary: string, maxTokens: number): string {
  const trimmed = summary.trim();
  if (!trimmed || estimateTokens(trimmed) <= maxTokens) {
    return trimmed;
  }
  const maxChars = Math.max(240, Math.floor(maxTokens * 4));
  const lines = trimmed.split("\n");
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const add = line.length + (kept.length > 0 ? 1 : 0);
    if (kept.length > 0 && used + add > maxChars) {
      break;
    }
    if (kept.length === 0 && line.length > maxChars) {
      kept.push(`${line.slice(0, maxChars - 1).trimEnd()}…`);
      break;
    }
    kept.push(line);
    used += add;
  }
  return kept.join("\n").trim();
}
