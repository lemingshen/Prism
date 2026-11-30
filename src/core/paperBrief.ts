/**
 * Pure-TypeScript Persistent "Prism Brief" Core Engine (Epic 16: FR-16.1–FR-16.3).
 *
 * - Structured JSON prompt & tolerant parser (`PrismPaperBrief`: problem, method,
 *   keyResults, limitations, generatedAt, model, language, sourceHash).
 * - Device-independent source-hash fingerprinting for accurate stale-PDF detection across
 *   synced devices without false-positive drift on local disk mtimes.
 * - Zotero Data Sync child-note HTML encoder/decoder (`_ai_prism_brief`) producing both a
 *   human-readable summary card (viewable in Zotero Mobile/Web) and a machine-parseable
 *   JSON payload block for zero-retoken multi-device sync round-trips.
 */

import type { PrismPaperBrief } from "./types";

export const PRISM_BRIEF_SCHEMA_VERSION = 1;
export const PRISM_BRIEF_TAG = "_ai_prism_brief";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unescapeHtml(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function fnv1a32(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export interface BriefSourceFingerprintInput {
  itemKey?: string;
  title?: string;
  abstractNote?: string;
  attachmentKey?: string;
  /** Zotero synced MD5 hash (`attachment.attachmentHash`) when available — 100% identical across devices. */
  attachmentHash?: string;
  /** File byte size fallback when `attachmentHash` is not yet computed. */
  fileSize?: number;
  attachmentFilename?: string;
  /** Optional OCR update timestamp if a scanned PDF gained a Vision OCR layer. */
  ocrUpdatedAt?: number;
}

/**
 * Computes a deterministic, device-independent 64-bit hex content fingerprint (`sourceHash`)
 * representing the paper's underlying PDF / abstract state (`FR-16.3`).
 */
export function computeBriefSourceHash(input: BriefSourceFingerprintInput): string {
  const normTitle = (input.title ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const normAbstract = (input.abstractNote ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const attKey = (input.attachmentKey ?? "").trim();
  const attHash = (input.attachmentHash ?? "").trim().toLowerCase();
  const attSize =
    typeof input.fileSize === "number" && Number.isFinite(input.fileSize) && input.fileSize > 0
      ? String(Math.round(input.fileSize))
      : "";
  const attName = (input.attachmentFilename ?? "").trim().toLowerCase();
  const ocrStamp =
    typeof input.ocrUpdatedAt === "number" &&
    Number.isFinite(input.ocrUpdatedAt) &&
    input.ocrUpdatedAt > 0
      ? String(Math.round(input.ocrUpdatedAt))
      : "";

  // Prefer synced attachment MD5 when present; fall back to size + filename so multi-device
  // downloads with differing disk mtimes never produce false stale-brief warnings.
  const pdfPart = attKey
    ? `pdf:${attKey}:${attHash || `sz=${attSize}:${attName}`}:${ocrStamp}`
    : "nopdf";
  const canonical = `${pdfPart}|t:${normTitle}|a:${normAbstract}`;

  const h1 = fnv1a32(canonical, 0x811c9dc5).toString(16).padStart(8, "0");
  const h2 = fnv1a32(`${canonical}#v1`, 0x01000193).toString(16).padStart(8, "0");
  return `${h1}${h2}`;
}

/**
 * Returns `true` when the underlying PDF/abstract changed since the brief was generated.
 */
export function isBriefStale(
  brief: Pick<PrismPaperBrief, "sourceHash"> | null | undefined,
  currentSourceHash: string,
): boolean {
  if (!brief?.sourceHash || !currentSourceHash) return false;
  return brief.sourceHash !== currentSourceHash;
}

export interface PaperBriefPromptInput {
  paperTitle: string;
  authorsYear?: string;
  venue?: string;
  abstractNote?: string;
  extractedExcerpt: string;
  languageInstruction?: string;
}

/**
 * Builds concise, strictly grounded system + user prompts for the `fast` routed model to
 * synthesize a structured `PrismPaperBrief` JSON object (`FR-16.2`).
 */
export function buildPaperBriefPrompts(input: PaperBriefPromptInput): {
  system: string;
  user: string;
} {
  const systemLines = [
    "You are an expert academic research assistant generating a concise, scannable Prism Brief card for a Zotero library item.",
    "Return ONLY a single valid JSON object with this exact schema (no Markdown code fences, no extra prose before or after):",
    "{",
    '  "problem": "1-2 concise sentences explaining the research gap and core objective.",',
    '  "method": "1-2 concise sentences summarizing the core methodology, model, or experimental design.",',
    '  "keyResults": [',
    '    "Crisp empirical or quantitative takeaway 1 (include concrete numbers/metrics if stated)",',
    '    "Crisp empirical or quantitative takeaway 2",',
    '    "Optional crisp takeaway 3"',
    "  ],",
    '  "limitations": "1 concise sentence describing key caveats, assumptions, or scope limits."',
    "}",
    "Strict rules:",
    "1. Ground EVERY claim and metric strictly in the supplied paper metadata, abstract, and excerpt. Never fabricate numbers or benchmarks.",
    "2. If limitations are not explicitly stated in the provided text, briefly note the evident scope boundary (e.g., evaluated dataset/domain or abstract-only summary).",
    "3. Keep every field crisp and compact so a researcher can scan the entire brief in 10 seconds inside Zotero's narrow Item Info pane.",
    "4. Provide 2 to 3 bullets in `keyResults` (each under ~28 words).",
  ];
  if (input.languageInstruction?.trim()) {
    systemLines.push(`5. Language: ${input.languageInstruction.trim()}`);
  }

  const userParts: string[] = [`Title: ${input.paperTitle || "Untitled Paper"}`];
  if (input.authorsYear?.trim()) {
    userParts.push(`Authors / Year: ${input.authorsYear.trim()}`);
  }
  if (input.venue?.trim()) {
    userParts.push(`Venue: ${input.venue.trim()}`);
  }
  if (input.abstractNote?.trim()) {
    userParts.push(`\nAbstract:\n${input.abstractNote.trim()}`);
  }
  if (input.extractedExcerpt?.trim()) {
    userParts.push(`\nPaper Excerpt:\n${input.extractedExcerpt.trim()}`);
  }
  userParts.push("\nReturn the JSON brief object now.");

  return {
    system: systemLines.join("\n"),
    user: userParts.join("\n"),
  };
}

function cleanSingleField(raw: unknown, maxLen = 600): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function cleanKeyResults(raw: unknown): string[] {
  const items: string[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry !== "string") continue;
      const cleaned = entry
        .replace(/^\s*(?:[-*•–—]|\d+[.)])\s+/, "")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned) items.push(cleaned.slice(0, 320));
    }
  } else if (typeof raw === "string") {
    for (const line of raw.split(/\r?\n/)) {
      const cleaned = line
        .replace(/^\s*(?:[-*•–—]|\d+[.)])\s+/, "")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned) items.push(cleaned.slice(0, 320));
    }
  }
  return items.slice(0, 4);
}

function stripThinkTags(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
    .trim();
}

/**
 * Repairs common LLM JSON formatting glitches inside double-quoted strings:
 * - Unescaped LaTeX backslashes (e.g. `\alpha`, `\mathcal{O}`, `\frac`)
 * - Raw literal newlines/tabs inside string literals
 * - Trailing commas before `}` or `]`
 */
function repairLlmJson(candidate: string): string {
  let out = "";
  let inString = false;
  let i = 0;
  while (i < candidate.length) {
    const ch = candidate[i]!;
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = false;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "\\") {
      const next = candidate[i + 1];
      if (next === undefined) {
        out += "\\\\";
        i += 1;
        continue;
      }
      if (next === "u" && /^[0-9a-fA-F]{4}/.test(candidate.slice(i + 2, i + 6))) {
        out += candidate.slice(i, i + 6);
        i += 6;
        continue;
      }
      if ('"\\/bfnrt'.includes(next)) {
        out += ch + next;
        i += 2;
        continue;
      }
      // Invalid JSON escape (typically LaTeX like \alpha, \mathcal, \log) -> double the backslash
      out += "\\\\" + next;
      i += 2;
      continue;
    }
    if (ch === "\n") {
      out += "\\n";
      i += 1;
      continue;
    }
    if (ch === "\r") {
      i += 1;
      continue;
    }
    if (ch === "\t") {
      out += "\\t";
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  let text = stripThinkTags(raw.replace(/\r\n?/g, "\n")).trim();
  if (!text) return null;

  // Unwrap ```json ... ``` fence if present
  const fenced = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      try {
        const parsed = JSON.parse(repairLlmJson(candidate)) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
    return null;
  };

  const direct = tryParse(text);
  if (direct) return direct;

  // Locate balanced `{ ... }` substring inside conversational wrapping
  const startIdx = text.indexOf("{");
  const endIdx = text.lastIndexOf("}");
  if (startIdx >= 0 && endIdx > startIdx) {
    return tryParse(text.slice(startIdx, endIdx + 1));
  }
  return null;
}

const MARKDOWN_SECTION_PATTERNS: Array<{
  field: "problem" | "method" | "keyResults" | "limitations";
  re: RegExp;
}> = [
  {
    field: "problem",
    re: /^(?:#{1,4}\s*|\*{1,2})?(?:problem|research\s+problem|objective|research\s+gap|研究问题|研究問題|研究課題|연구\s*문제)\s*(?:\*{1,2})?\s*[:：]?\s*(.*)$/i,
  },
  {
    field: "method",
    re: /^(?:#{1,4}\s*|\*{1,2})?(?:method|methodology|approach|核心方法|方法|手法|핵심\s*방법)\s*(?:\*{1,2})?\s*[:：]?\s*(.*)$/i,
  },
  {
    field: "keyResults",
    re: /^(?:#{1,4}\s*|\*{1,2})?(?:key\s+results?|results?|findings?|takeaways?|关键结果|關鍵結果|主要结果|主な結果|주요\s*결과)\s*(?:\*{1,2})?\s*[:：]?\s*(.*)$/i,
  },
  {
    field: "limitations",
    re: /^(?:#{1,4}\s*|\*{1,2})?(?:limitations?|caveats?|scope\s+limits?|局限性|局限|限界(?:・注意点)?|한계점?)\s*(?:\*{1,2})?\s*[:：]?\s*(.*)$/i,
  },
];

/**
 * Fallback parser when a model returns structured Markdown headings/labels instead of JSON.
 */
function parseMarkdownBriefFallback(
  raw: string,
): { problem: string; method: string; keyResults: string[]; limitations: string } | null {
  const cleaned = stripThinkTags(raw.replace(/\r\n?/g, "\n")).trim();
  if (!cleaned) return null;

  const buckets: Record<"problem" | "method" | "keyResults" | "limitations", string[]> = {
    problem: [],
    method: [],
    keyResults: [],
    limitations: [],
  };
  let active: "problem" | "method" | "keyResults" | "limitations" | null = null;
  let matchedSectionCount = 0;

  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine.trim();
    if (!line || /^```/.test(line)) continue;

    let matchedHeader = false;
    for (const pat of MARKDOWN_SECTION_PATTERNS) {
      const m = line.match(pat.re);
      if (m) {
        if (active !== pat.field) {
          matchedSectionCount += 1;
        }
        active = pat.field;
        const inlineRest = (m[1] ?? "").replace(/^\*{1,2}\s*/, "").trim();
        if (inlineRest) {
          buckets[pat.field].push(inlineRest);
        }
        matchedHeader = true;
        break;
      }
    }
    if (!matchedHeader && active) {
      buckets[active].push(line);
    }
  }

  if (matchedSectionCount < 2) return null;

  const problem = cleanSingleField(buckets.problem.join(" "));
  const method = cleanSingleField(buckets.method.join(" "));
  const keyResults = cleanKeyResults(buckets.keyResults);
  const limitations = cleanSingleField(buckets.limitations.join(" "));
  if (!problem && !method && keyResults.length === 0) return null;
  return { problem, method, keyResults, limitations };
}

/**
 * Parses a raw LLM JSON (or structured Markdown fallback) response into a validated
 * `PrismPaperBrief` object (`FR-16.2`).
 */
export function parsePaperBriefResponse(
  rawText: string,
  meta: {
    itemKey: string;
    model: string;
    providerName?: string;
    language: string;
    sourceHash: string;
    generatedAt?: number;
  },
): PrismPaperBrief | null {
  const obj = extractFirstJsonObject(rawText);
  const extracted = obj
    ? {
        problem: cleanSingleField(obj.problem ?? obj.research_problem ?? obj.objective),
        method: cleanSingleField(obj.method ?? obj.methodology ?? obj.approach),
        keyResults: cleanKeyResults(
          obj.keyResults ?? obj.key_results ?? obj.results ?? obj.findings ?? obj.takeaways,
        ),
        limitations: cleanSingleField(obj.limitations ?? obj.limitation ?? obj.caveats),
      }
    : parseMarkdownBriefFallback(rawText);

  if (!extracted) return null;
  const { problem, method, keyResults, limitations } = extracted;

  if (!problem && !method && keyResults.length === 0) {
    return null;
  }

  return {
    version: PRISM_BRIEF_SCHEMA_VERSION,
    itemKey: meta.itemKey,
    problem,
    method,
    keyResults,
    limitations,
    generatedAt:
      typeof meta.generatedAt === "number" && Number.isFinite(meta.generatedAt)
        ? Math.round(meta.generatedAt)
        : Date.now(),
    model: meta.model.trim() || "unknown",
    ...(meta.providerName?.trim() ? { providerName: meta.providerName.trim() } : {}),
    language: meta.language.trim() || "auto",
    sourceHash: meta.sourceHash.trim(),
  };
}

/**
 * Validates and normalizes a persisted `PrismPaperBrief` JSON record loaded from cache or
 * synced Zotero child notes.
 */
export function parsePaperBriefRecord(
  raw: unknown,
  fallbackItemKey?: string,
): PrismPaperBrief | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== PRISM_BRIEF_SCHEMA_VERSION) return null;

  const itemKey =
    typeof obj.itemKey === "string" && obj.itemKey.trim()
      ? obj.itemKey.trim()
      : (fallbackItemKey ?? "").trim();
  if (!itemKey) return null;

  const problem = cleanSingleField(obj.problem);
  const method = cleanSingleField(obj.method);
  const keyResults = cleanKeyResults(obj.keyResults);
  const limitations = cleanSingleField(obj.limitations);
  if (!problem && !method && keyResults.length === 0) return null;

  const generatedAt =
    typeof obj.generatedAt === "number" && Number.isFinite(obj.generatedAt) && obj.generatedAt > 0
      ? Math.round(obj.generatedAt)
      : Date.now();
  const model = typeof obj.model === "string" && obj.model.trim() ? obj.model.trim() : "unknown";
  const providerName =
    typeof obj.providerName === "string" && obj.providerName.trim()
      ? obj.providerName.trim()
      : undefined;
  const language =
    typeof obj.language === "string" && obj.language.trim() ? obj.language.trim() : "auto";
  const sourceHash = typeof obj.sourceHash === "string" ? obj.sourceHash.trim() : "";

  return {
    version: PRISM_BRIEF_SCHEMA_VERSION,
    itemKey,
    problem,
    method,
    keyResults,
    limitations,
    generatedAt,
    model,
    ...(providerName ? { providerName } : {}),
    language,
    sourceHash,
  };
}

/**
 * Encodes a `PrismPaperBrief` into a lightweight Zotero Data-Sync child note HTML document
 * containing both a readable HTML summary (for Zotero Mobile/Web) and a hidden JSON payload
 * block (`data-prism-brief-payload="1"`) for zero-retoken multi-device sync (`FR-16.3`).
 */
export function encodeBriefToNoteHtml(brief: PrismPaperBrief, paperTitle?: string): string {
  const payload = escapeHtml(JSON.stringify(brief));
  const heading = paperTitle?.trim()
    ? `Prism Brief — ${paperTitle.trim()}`
    : `Prism Brief (${brief.itemKey})`;
  const modelLabel = brief.providerName ? `${brief.providerName} · ${brief.model}` : brief.model;

  const sections: string[] = [
    `<div data-prism-brief="1" data-prism-schema="${PRISM_BRIEF_SCHEMA_VERSION}" data-prism-item="${escapeHtml(brief.itemKey)}" data-prism-rev="${brief.generatedAt}">`,
    `<h3>${escapeHtml(heading)}</h3>`,
  ];
  if (brief.problem) {
    sections.push(`<p><strong>Problem:</strong> ${escapeHtml(brief.problem)}</p>`);
  }
  if (brief.method) {
    sections.push(`<p><strong>Method:</strong> ${escapeHtml(brief.method)}</p>`);
  }
  if (brief.keyResults.length > 0) {
    const lis = brief.keyResults.map((r) => `<li>${escapeHtml(r)}</li>`).join("");
    sections.push(`<p><strong>Key Results:</strong></p><ul>${lis}</ul>`);
  }
  if (brief.limitations) {
    sections.push(`<p><strong>Limitations:</strong> ${escapeHtml(brief.limitations)}</p>`);
  }
  sections.push(
    `<p><em>Generated with ${escapeHtml(modelLabel)} · ${escapeHtml(new Date(brief.generatedAt).toISOString())}</em></p>`,
    `<pre data-prism-brief-payload="1" style="display:none;white-space:pre-wrap;">${payload}</pre>`,
    `</div>`,
  );

  return sections.join("\n");
}

/**
 * Decodes a `PrismPaperBrief` from a synced `_ai_prism_brief` Zotero child note HTML string.
 */
export function decodeBriefFromNoteHtml(
  html: string,
  fallbackItemKey?: string,
): PrismPaperBrief | null {
  if (!html || !html.includes("data-prism-brief-payload")) {
    return null;
  }
  const match = html.match(/<pre[^>]*data-prism-brief-payload="1"[^>]*>([\s\S]*?)<\/pre>/i);
  if (!match || typeof match[1] !== "string") {
    return null;
  }
  try {
    const parsed = JSON.parse(unescapeHtml(match[1])) as unknown;
    return parsePaperBriefRecord(parsed, fallbackItemKey);
  } catch {
    return null;
  }
}

/**
 * Picks the freshest valid brief when multiple synced copies exist (e.g. concurrent offline edits).
 */
export function pickNewestPaperBrief(
  briefs: ReadonlyArray<PrismPaperBrief | null | undefined>,
): PrismPaperBrief | null {
  let best: PrismPaperBrief | null = null;
  for (const b of briefs) {
    if (!b) continue;
    if (!best || b.generatedAt > best.generatedAt) {
      best = b;
    }
  }
  return best;
}

/**
 * Formats a `PrismPaperBrief` into clean, paste-ready Markdown / plain text for the Copy button.
 */
export function formatBriefAsPlainText(
  brief: PrismPaperBrief,
  labels: {
    paperTitle?: string;
    problem: string;
    method: string;
    keyResults: string;
    limitations: string;
  },
): string {
  const lines: string[] = [];
  if (labels.paperTitle?.trim()) {
    lines.push(`# ${labels.paperTitle.trim()}`, "");
  }
  if (brief.problem) {
    lines.push(`**${labels.problem}:** ${brief.problem}`);
  }
  if (brief.method) {
    lines.push(`**${labels.method}:** ${brief.method}`);
  }
  if (brief.keyResults.length > 0) {
    lines.push(`**${labels.keyResults}:**`);
    for (const item of brief.keyResults) {
      lines.push(`- ${item}`);
    }
  }
  if (brief.limitations) {
    lines.push(`**${labels.limitations}:** ${brief.limitations}`);
  }
  return lines.join("\n");
}
