/**
 * Pure TypeScript Custom Skills (SKILL.md YAML frontmatter) & `/` Slash Command Picker engine
 * (FR-8.5 & Additional Requirement: `/` to mention tools, MCPs, or skills).
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { fuzzyScore } from "./mentions";
import type { PrismSkill, SlashCommandCandidate } from "./types";

export function slugifySkillTrigger(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned || "custom-skill";
}

export const BUILTIN_RESEARCH_SKILLS: PrismSkill[] = [
  {
    id: "builtin-lit-review",
    name: "Literature Review Synthesis",
    slug: "lit-review",
    trigger: "/lit-review",
    description:
      "Synthesize themes, methodologies, consensus, contradictions, and open gaps across papers with clickable citations.",
    instructions: [
      "Conduct a structured academic literature synthesis over the attached or searched papers:",
      "1. Group works into coherent methodological or thematic clusters.",
      "2. Include a compact Markdown comparison table (Paper, Method/Approach, Dataset/Setting, Key Findings, Limitations).",
      "3. Explicitly highlight points of consensus, empirical contradictions, and open research gaps.",
      "4. Ground every claim with clickable page-level citations.",
    ].join("\n"),
    allowedTools: [
      "search_library_metadata",
      "semantic_search_library",
      "search_library_fulltext",
      "read_paper_pages",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-peer-review",
    name: "Peer Review Critique",
    slug: "peer-review",
    trigger: "/peer-review",
    description:
      "Generate a constructive NeurIPS/Nature-style referee report evaluating novelty, rigor, ablations, and threats to validity.",
    instructions: [
      "Write a rigorous, constructive academic peer review of the target paper:",
      "- **Summary & Core Claim**: 2–3 sentences.",
      "- **Strengths**: Concrete methodological, theoretical, or empirical strengths with exact page citations.",
      "- **Weaknesses & Threats to Validity**: Missing baselines, unverified assumptions, statistical/ablation gaps, or reproducibility concerns.",
      "- **Questions for Authors**: Actionable questions that would change your assessment.",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages", "get_paper_annotations"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-annotate-paper",
    name: "Color-Coded PDF Study Guide",
    slug: "annotate-guide",
    trigger: "/annotate-guide",
    description:
      "Propose color-coded native Zotero PDF highlights (yellow=findings, blue=methods, red=limitations) for user approval.",
    instructions: [
      "Read key sections of the active PDF using `read_paper_pages` first so every quote is verbatim.",
      "Then call `propose_pdf_annotations` to prepare a color-coded study batch:",
      "- **Yellow**: Core findings and claims",
      "- **Blue**: Methodology, architecture, and experimental setup",
      "- **Red**: Limitations, failure modes, and assumptions",
      "Attach concise analytical comments and tags (`finding`, `method`, `limitation`) to each highlight.",
    ].join("\n"),
    allowedTools: ["read_paper_pages", "propose_pdf_annotations"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
];

/**
 * Parses a Markdown + YAML frontmatter `SKILL.md` document into a `PrismSkill` (`FR-8.5`).
 * Supports `name`, `description`, `trigger` / `slash`, `allowed-tools` / `allowedTools`
 * (YAML inline array, YAML multiline list, or comma-separated string), and `enabled`.
 */
export function parseSkillMarkdown(
  rawMarkdown: string,
  options?: { id?: string; source?: "builtin" | "user" },
): PrismSkill {
  const normalized = rawMarkdown.replace(/\r\n?/g, "\n").trim();
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);

  const meta: Record<string, string | string[]> = {};
  let body = normalized;

  if (fmMatch) {
    const fmLines = fmMatch[1]!.split("\n");
    body = fmMatch[2]!.trim();
    let currentListKey: string | null = null;

    for (const rawLine of fmLines) {
      const listItem = rawLine.match(/^\s*-\s+(.+)$/);
      if (listItem && currentListKey) {
        const existing = Array.isArray(meta[currentListKey])
          ? (meta[currentListKey] as string[])
          : [];
        existing.push(listItem[1]!.trim().replace(/^["']|["']$/g, ""));
        meta[currentListKey] = existing;
        continue;
      }

      const kv = rawLine.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) {
        currentListKey = null;
        continue;
      }
      const key = kv[1]!.trim().toLowerCase();
      const val = kv[2]!.trim();
      if (!val) {
        meta[key] = [];
        currentListKey = key;
      } else if (val.startsWith("[") && val.endsWith("]")) {
        meta[key] = val
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
        currentListKey = null;
      } else {
        meta[key] = val.replace(/^["']|["']$/g, "");
        currentListKey = null;
      }
    }
  }

  const headingFallback = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const rawName =
    (typeof meta.name === "string" && meta.name.trim()) || headingFallback || "Custom Skill";
  const rawSlug =
    (typeof meta.trigger === "string" && meta.trigger.trim()) ||
    (typeof meta.slash === "string" && meta.slash.trim()) ||
    rawName;
  const slug = slugifySkillTrigger(rawSlug);
  const trigger = `/${slug}`;
  const description =
    (typeof meta.description === "string" && meta.description.trim()) ||
    body.replace(/^#.*$/gm, "").trim().split("\n")[0]?.slice(0, 140) ||
    "Custom research skill";

  const rawAllowed = meta["allowed-tools"] ?? meta.allowedtools;
  let allowedTools: string[] | undefined;
  if (Array.isArray(rawAllowed)) {
    allowedTools = rawAllowed.map((s) => s.trim()).filter(Boolean);
  } else if (typeof rawAllowed === "string" && rawAllowed.trim()) {
    allowedTools = rawAllowed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (allowedTools && allowedTools.length === 0) {
    allowedTools = undefined;
  }

  const enabled =
    typeof meta.enabled === "string" ? meta.enabled.toLowerCase() !== "false" : true;

  return {
    id: options?.id ?? `skill-${slug}-${Date.now().toString(36)}`,
    name: rawName,
    slug,
    trigger,
    description,
    instructions: body || `Apply the "${rawName}" workflow carefully.`,
    allowedTools,
    enabled,
    source: options?.source ?? "user",
    updatedAt: Date.now(),
  };
}

/**
 * Serializes a `PrismSkill` back into standard `SKILL.md` Markdown + YAML frontmatter (`FR-8.5`).
 */
export function serializeSkillToMarkdown(skill: PrismSkill): string {
  const fm: string[] = [
    "---",
    `name: "${skill.name.replace(/"/g, '\\"')}"`,
    `trigger: ${skill.trigger}`,
    `description: "${skill.description.replace(/"/g, '\\"')}"`,
  ];
  if (skill.allowedTools && skill.allowedTools.length > 0) {
    fm.push(`allowed-tools: [${skill.allowedTools.join(", ")}]`);
  }
  if (!skill.enabled) {
    fm.push("enabled: false");
  }
  fm.push("---", "", skill.instructions.trim(), "");
  return fm.join("\n");
}

export interface SlashCommandMatch {
  query: string;
  startOffset: number;
  endOffset: number;
}

/**
 * Detects an active `/query` trigger immediately preceding the caret for `/` Skills, Tools, and MCPs.
 * Ignores URLs (`https://...`), mid-word slashes (`input/output`), and newlines.
 */
export function extractSlashCommandQuery(textBeforeCaret: string): SlashCommandMatch | null {
  if (!textBeforeCaret) return null;
  const normalized = textBeforeCaret.replace(/\u200B/g, "").replace(/\u00A0/g, " ");
  const slashIdx = normalized.lastIndexOf("/");
  if (slashIdx === -1) return null;

  // Must be at start of line/input or preceded by whitespace (never inside URLs or a/b ratios)
  if (slashIdx > 0) {
    const prev = normalized[slashIdx - 1]!;
    if (!/[\s([{"']/.test(prev)) {
      return null;
    }
  }

  const query = normalized.slice(slashIdx + 1);
  if (query.includes("\n") || query.includes(" ") || query.length > 44) {
    return null;
  }

  return {
    query,
    startOffset: slashIdx,
    endOffset: normalized.length,
  };
}

const SLASH_KIND_PRIORITY: Record<SlashCommandCandidate["kind"], number> = {
  skill: 5,
  mcp: 4,
  tool: 3,
};

/**
 * Ranks `/` slash command candidates (Skills, External MCP tools, Built-in Zotero tools).
 */
export function scoreAndFilterSlashCommands(
  candidates: SlashCommandCandidate[],
  query: string,
  limit = 16,
): SlashCommandCandidate[] {
  const trimmed = query.trim().replace(/^\/+/, "");
  if (!trimmed) {
    return [...candidates]
      .sort(
        (a, b) =>
          SLASH_KIND_PRIORITY[b.kind] - SLASH_KIND_PRIORITY[a.kind] ||
          a.trigger.localeCompare(b.trigger),
      )
      .slice(0, limit);
  }

  const scored: Array<{ item: SlashCommandCandidate; score: number }> = [];
  for (const item of candidates) {
    const trigScore = fuzzyScore(item.trigger.replace(/^\/+/, ""), trimmed) * 1.15;
    const labelScore = fuzzyScore(item.label, trimmed);
    const descScore = fuzzyScore(item.description, trimmed) * 0.65;
    const badgeScore = fuzzyScore(item.badge, trimmed) * 0.5;
    const best = Math.max(trigScore, labelScore, descScore, badgeScore);
    if (best > 0) {
      scored.push({
        item,
        score: best + SLASH_KIND_PRIORITY[item.kind] * 0.4,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.trigger.localeCompare(b.item.trigger));
  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Extracts explicitly invoked `/skill-slug` or `/tool_name` directives from a submitted user message.
 */
export function extractExplicitSlashInvocations(
  promptText: string,
  skills: PrismSkill[],
  knownToolNames: string[],
): { matchedSkillIds: string[]; matchedToolNames: string[] } {
  const tokens = Array.from(promptText.matchAll(/(?:^|\s)\/([a-zA-Z0-9_-]{2,64})\b/g)).map((m) =>
    m[1]!.toLowerCase(),
  );
  if (tokens.length === 0) {
    return { matchedSkillIds: [], matchedToolNames: [] };
  }
  const tokenSet = new Set(tokens);
  const matchedSkillIds = skills
    .filter((s) => s.enabled && tokenSet.has(s.slug.toLowerCase()))
    .map((s) => s.id);
  const matchedToolNames = knownToolNames.filter((t) => tokenSet.has(t.toLowerCase()));
  return { matchedSkillIds, matchedToolNames };
}
