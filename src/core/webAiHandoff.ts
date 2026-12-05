/**
 * One-Click "Send to Web AI" Browser Handoff Engine (Epic 22 — FR-22.3).
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 * Allows subscription users (ChatGPT Plus, Claude Pro, Google AI Pro, or a custom
 * Web AI URL) to copy a structured paper/selection prompt, optionally reveal the
 * local PDF for 1-drag upload, and open their real default browser cleanly.
 */

import type { WebAiHandoffConfig, WebAiTargetId } from "./types";

export const DEFAULT_WEB_AI_HANDOFF_CONFIG: WebAiHandoffConfig = {
  enabled: true,
  revealPdfInFinder: true,
  customName: "",
  customUrl: "",
};

const MAX_URL_QUERY_PROMPT_CHARS = 1_800;
const DEFAULT_MAX_ABSTRACT_CHARS = 1_200;

export interface WebAiHandoffPaper {
  itemKey?: string;
  title: string;
  authors?: string[];
  year?: string | number;
  venue?: string;
  doi?: string;
  url?: string;
  abstractText?: string;
}

export interface WebAiHandoffPromptInput {
  papers: WebAiHandoffPaper[];
  selectedText?: string;
  pageNumber?: number | null;
  userPrompt?: string;
  maxAbstractChars?: number;
}

export interface BuiltWebAiTargetUrl {
  url: string;
  queryPrefilled: boolean;
  truncatedForUrl: boolean;
  clipboardRecommended: boolean;
}

/**
 * Validates and normalizes an optional custom Web AI URL (`http://` or `https://`).
 */
export function normalizeCustomWebAiUrl(raw?: string | null): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  try {
    // Allow `{prompt}` placeholder inside query string or path while validating origin
    const probe = trimmed.replace(/\{prompt\}/gi, "test");
    const parsed = new URL(probe);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return "";
    }
    return trimmed;
  } catch {
    return "";
  }
}

export function sanitizeWebAiHandoffConfig(raw: unknown): WebAiHandoffConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_WEB_AI_HANDOFF_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const enabled =
    typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_WEB_AI_HANDOFF_CONFIG.enabled;
  const revealPdfInFinder =
    typeof obj.revealPdfInFinder === "boolean"
      ? obj.revealPdfInFinder
      : DEFAULT_WEB_AI_HANDOFF_CONFIG.revealPdfInFinder;
  const customName =
    typeof obj.customName === "string" ? obj.customName.trim().slice(0, 48) : "";
  const customUrl = normalizeCustomWebAiUrl(
    typeof obj.customUrl === "string" ? obj.customUrl : "",
  );
  return {
    enabled,
    revealPdfInFinder,
    customName,
    customUrl,
  };
}

export function parseWebAiHandoffPref(raw?: string | null): WebAiHandoffConfig {
  if (!raw || typeof raw !== "string") {
    return { ...DEFAULT_WEB_AI_HANDOFF_CONFIG };
  }
  try {
    return sanitizeWebAiHandoffConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_WEB_AI_HANDOFF_CONFIG };
  }
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(20, maxChars - 1)).trimEnd()}…`;
}

/**
 * Formats a clean, self-contained Markdown prompt bundle for ChatGPT / Claude / Gemini / Custom Web AI.
 */
export function buildWebAiHandoffPrompt(input: WebAiHandoffPromptInput): string {
  const papers = (input.papers ?? []).slice(0, 8);
  const selectedText = String(input.selectedText ?? "").trim();
  const userPrompt = String(input.userPrompt ?? "").trim();
  const maxAbstract = Math.max(200, input.maxAbstractChars ?? DEFAULT_MAX_ABSTRACT_CHARS);

  const lines: string[] = [];

  if (papers.length === 1) {
    const p = papers[0]!;
    lines.push(`# Paper Context`);
    lines.push(`- **Title:** ${p.title}`);
    if (p.authors && p.authors.length > 0) {
      const authorList =
        p.authors.length > 6
          ? `${p.authors.slice(0, 6).join(", ")} et al.`
          : p.authors.join(", ");
      lines.push(`- **Authors:** ${authorList}`);
    }
    const metaBits: string[] = [];
    if (p.year) metaBits.push(String(p.year));
    if (p.venue) metaBits.push(p.venue);
    if (metaBits.length > 0) {
      lines.push(`- **Published:** ${metaBits.join(" · ")}`);
    }
    if (p.doi) lines.push(`- **DOI:** https://doi.org/${p.doi.replace(/^https?:\/\/doi\.org\//i, "")}`);
    else if (p.url) lines.push(`- **URL:** ${p.url}`);
    if (p.abstractText && p.abstractText.trim()) {
      lines.push(``);
      lines.push(`## Abstract`);
      lines.push(truncateText(p.abstractText, maxAbstract));
    }
  } else if (papers.length > 1) {
    lines.push(`# Papers Context (${papers.length} papers from Zotero)`);
    for (let i = 0; i < papers.length; i += 1) {
      const p = papers[i]!;
      const authorShort =
        p.authors && p.authors.length > 0
          ? p.authors.length > 2
            ? `${p.authors[0]} et al.`
            : p.authors.join(", ")
          : "";
      const meta = [authorShort, p.year ? String(p.year) : "", p.venue ?? ""]
        .filter(Boolean)
        .join(" · ");
      lines.push(`${i + 1}. **${p.title}**${meta ? ` (${meta})` : ""}`);
      if (p.doi) {
        lines.push(`   - DOI: https://doi.org/${p.doi.replace(/^https?:\/\/doi\.org\//i, "")}`);
      }
      if (p.abstractText && p.abstractText.trim()) {
        lines.push(`   - Abstract: ${truncateText(p.abstractText, Math.min(480, maxAbstract))}`);
      }
    }
  }

  if (selectedText) {
    lines.push(``);
    const pageSuffix =
      typeof input.pageNumber === "number" && input.pageNumber > 0
        ? ` (Page ${input.pageNumber})`
        : "";
    lines.push(`## Selected Passage${pageSuffix}`);
    lines.push(`> ${selectedText.replace(/\r?\n/g, "\n> ")}`);
  }

  lines.push(``);
  if (userPrompt) {
    lines.push(`## Request`);
    lines.push(userPrompt);
  } else if (selectedText) {
    lines.push(`## Request`);
    lines.push(
      `Please explain this passage clearly in context of the paper, clarifying key technical terms, assumptions, and implications.`,
    );
  } else if (papers.length > 1) {
    lines.push(`## Request`);
    lines.push(
      `Please compare these papers across their core research problems, methodologies, key findings, and limitations.`,
    );
  } else {
    lines.push(`## Request`);
    lines.push(
      `Please help me analyze this paper (core problem, method, key results, and limitations). I can also upload the PDF if needed.`,
    );
  }

  return lines.join("\n").trim();
}

function clampPromptForQueryParam(prompt: string): { text: string; truncated: boolean } {
  if (prompt.length <= MAX_URL_QUERY_PROMPT_CHARS) {
    return { text: prompt, truncated: false };
  }
  const clipped = `${prompt.slice(0, MAX_URL_QUERY_PROMPT_CHARS - 60).trimEnd()}\n\n[Full context copied to clipboard — paste if needed]`;
  return { text: clipped, truncated: true };
}

/**
 * Resolves the browser destination URL for ChatGPT, Claude, Gemini, or a Custom Web AI.
 */
export function buildWebAiTargetUrl(
  target: WebAiTargetId,
  prompt: string,
  customUrl?: string,
): BuiltWebAiTargetUrl | null {
  const { text: clamped, truncated } = clampPromptForQueryParam(prompt);
  const encoded = encodeURIComponent(clamped);

  switch (target) {
    case "chatgpt":
      return {
        url: `https://chatgpt.com/?q=${encoded}`,
        queryPrefilled: true,
        truncatedForUrl: truncated,
        clipboardRecommended: truncated,
      };
    case "claude":
      return {
        url: `https://claude.ai/new?q=${encoded}`,
        queryPrefilled: true,
        truncatedForUrl: truncated,
        clipboardRecommended: truncated,
      };
    case "gemini":
      return {
        url: "https://gemini.google.com/app",
        queryPrefilled: false,
        truncatedForUrl: false,
        clipboardRecommended: true,
      };
    case "custom": {
      const normalized = normalizeCustomWebAiUrl(customUrl);
      if (!normalized) return null;
      if (/\{prompt\}/i.test(normalized)) {
        return {
          url: normalized.replace(/\{prompt\}/gi, encoded),
          queryPrefilled: true,
          truncatedForUrl: truncated,
          clipboardRecommended: truncated,
        };
      }
      return {
        url: normalized,
        queryPrefilled: false,
        truncatedForUrl: false,
        clipboardRecommended: true,
      };
    }
    default:
      return null;
  }
}

export function getWebAiTargetLabel(target: WebAiTargetId, customName?: string): string {
  switch (target) {
    case "chatgpt":
      return "ChatGPT";
    case "claude":
      return "Claude";
    case "gemini":
      return "Gemini";
    case "custom":
      return customName?.trim() || "Custom Web AI";
  }
}
