/**
 * Pure TypeScript Batch "Paper Triage" Workflow engine (Epic 23: FR-23.4).
 * Handles option sanitization, cost/scope estimation, LLM tag/collection prompt construction,
 * strict JSON response parsing, and Markdown triage summary generation.
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import { resolveCollectionReferences, type LibraryCollectionNode } from "./libraryMutations";
import type {
  PaperTriageItemReport,
  PaperTriageOptions,
  ProposedCollectionRef,
} from "./types";

export const MAX_PAPER_TRIAGE_ITEMS = 20;

export const DEFAULT_PAPER_TRIAGE_OPTIONS: PaperTriageOptions = {
  auditMetadata: true,
  detectScannedPdf: true,
  generateBriefs: true,
  suggestTagsCollections: true,
};

export function sanitizePaperTriageOptions(raw: unknown): PaperTriageOptions {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_PAPER_TRIAGE_OPTIONS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    auditMetadata: obj.auditMetadata !== false,
    detectScannedPdf: obj.detectScannedPdf !== false,
    generateBriefs: obj.generateBriefs !== false,
    suggestTagsCollections: obj.suggestTagsCollections !== false,
  };
}

export function estimatePaperTriageCostLabel(input: {
  itemCount: number;
  briefsToGenerate: number;
  protectedCount: number;
  options: PaperTriageOptions;
  isLocalProvider: boolean;
}): string {
  const { itemCount, briefsToGenerate, protectedCount, options, isLocalProvider } = input;
  const activeCount = Math.max(0, Math.min(MAX_PAPER_TRIAGE_ITEMS, itemCount));
  if (activeCount === 0) return "$0.00";
  const llmEligible = Math.max(0, activeCount - (isLocalProvider ? 0 : protectedCount));
  const briefCalls = options.generateBriefs ? Math.min(briefsToGenerate, llmEligible) : 0;
  const taxonomyCalls = options.suggestTagsCollections && llmEligible > 0 ? 1 : 0;
  const totalCalls = briefCalls + taxonomyCalls;
  if (totalCalls === 0) {
    return isLocalProvider ? "Local ($0.00)" : "$0.00 (no LLM calls)";
  }
  if (isLocalProvider) {
    return `Local · ~${totalCalls} call${totalCalls === 1 ? "" : "s"} ($0.00)`;
  }
  // Fast-tier rough estimate (~$0.001–$0.004 per brief + ~$0.003 for taxonomy batch)
  const lowUsd = briefCalls * 0.001 + taxonomyCalls * 0.002;
  const highUsd = briefCalls * 0.005 + taxonomyCalls * 0.006;
  return `~$${lowUsd.toFixed(3)}–$${highUsd.toFixed(3)} (~${totalCalls} fast LLM call${totalCalls === 1 ? "" : "s"})`;
}

export interface PaperTriageTaxonomyPaperInput {
  itemKey: string;
  title: string;
  authors?: string;
  year?: string;
  venue?: string;
  abstractSnippet?: string;
  existingTags: string[];
  existingCollections: string[];
}

export interface PaperTriageTaxonomySuggestion {
  itemKey: string;
  addTags: string[];
  addCollections: ProposedCollectionRef[];
  reason?: string;
}

export function buildPaperTriageTaxonomyPrompt(input: {
  papers: PaperTriageTaxonomyPaperInput[];
  existingTags: Array<{ name: string; count: number }>;
  existingCollections: Array<{ key: string; name: string; path: string }>;
}): { system: string; user: string } {
  const topTags = input.existingTags
    .slice(0, 80)
    .map((t) => `${t.name} (${t.count})`)
    .join(", ");
  const cols = input.existingCollections
    .slice(0, 80)
    .map((c) => `- ${c.key}: ${c.path || c.name}`)
    .join("\n");

  const system = [
    "You are a Zotero research library curator performing batch paper triage.",
    "Return ONLY valid JSON matching this schema (no prose, no markdown fences if avoidable):",
    '{"items":[{"itemKey":"KEY","addTags":["tag1","tag2"],"collectionKeys":["COLKEY"],"reason":"short rationale"}]}',
    "Rules:",
    "- Reuse existing library tags verbatim whenever semantically appropriate (avoid duplicate synonyms or inconsistent casing).",
    "- Propose 2 to 4 concise, high-signal tags per paper; never repeat tags already on the paper.",
    "- Only assign collectionKeys from the provided existing Zotero collections list (0 to 2 best-fitting collections per paper); do not invent nonexistent collections or repeat collections the paper is already in.",
    "- If no confident collection fits, return an empty array for collectionKeys.",
  ].join("\n");

  const paperBlocks = input.papers.map((p, idx) => {
    const lines = [
      `[${idx + 1}] itemKey: ${p.itemKey}`,
      `Title: ${p.title}`,
    ];
    if (p.authors || p.year || p.venue) {
      lines.push(`Meta: ${[p.authors, p.year, p.venue].filter(Boolean).join(" | ")}`);
    }
    if (p.existingTags.length > 0) {
      lines.push(`Existing tags: ${p.existingTags.join(", ")}`);
    }
    if (p.existingCollections.length > 0) {
      lines.push(`Current collections: ${p.existingCollections.join(", ")}`);
    }
    if (p.abstractSnippet) {
      lines.push(`Abstract: ${p.abstractSnippet.slice(0, 600)}`);
    }
    return lines.join("\n");
  });

  const user = [
    "Existing Zotero tag vocabulary (most frequent first):",
    topTags || "(none yet)",
    "",
    "Existing Zotero collections (key: path):",
    cols || "(none)",
    "",
    "Papers to triage:",
    paperBlocks.join("\n\n"),
  ].join("\n");

  return { system, user };
}

function extractJsonObjectText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parsePaperTriageTaxonomyResponse(input: {
  rawText: string;
  papers: PaperTriageTaxonomyPaperInput[];
  existingTags: Array<{ name: string; count: number }>;
  existingCollections: LibraryCollectionNode[];
}): PaperTriageTaxonomySuggestion[] {
  const jsonStr = extractJsonObjectText(input.rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return [];
  }

  const rawItems: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { items?: unknown }).items)
      ? ((parsed as { items: unknown[] }).items)
      : [];

  const paperByKey = new Map(input.papers.map((p) => [p.itemKey, p]));
  const canonicalTagByLower = new Map(
    input.existingTags.map((t) => [t.name.toLowerCase(), t.name]),
  );

  const suggestions: PaperTriageTaxonomySuggestion[] = [];
  const seenItemKeys = new Set<string>();

  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const itemKey = typeof obj.itemKey === "string" ? obj.itemKey.trim() : "";
    const paper = paperByKey.get(itemKey);
    if (!paper || seenItemKeys.has(itemKey)) continue;
    seenItemKeys.add(itemKey);

    const existingTagLowers = new Set(paper.existingTags.map((t) => t.toLowerCase()));
    const addTags: string[] = [];
    const seenAddLowers = new Set<string>();
    const rawTags = Array.isArray(obj.addTags) ? obj.addTags : [];
    for (const rawTag of rawTags) {
      if (typeof rawTag !== "string") continue;
      const cleaned = rawTag.trim().replace(/^#+/, "");
      if (!cleaned || cleaned.length > 64 || cleaned.startsWith("_ai_")) continue;
      const lower = cleaned.toLowerCase();
      if (existingTagLowers.has(lower) || seenAddLowers.has(lower)) continue;
      seenAddLowers.add(lower);
      addTags.push(canonicalTagByLower.get(lower) ?? cleaned);
      if (addTags.length >= 5) break;
    }

    const rawColRefs = Array.isArray(obj.collectionKeys)
      ? obj.collectionKeys.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : Array.isArray(obj.collections)
        ? obj.collections.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        : [];
    const { matched } = resolveCollectionReferences(rawColRefs, input.existingCollections);
    const existingColSet = new Set(paper.existingCollections.map((c) => c.toLowerCase()));
    const addCollections: ProposedCollectionRef[] = [];
    const seenColKeys = new Set<string>();
    for (const col of matched) {
      if (seenColKeys.has(col.key)) continue;
      if (
        existingColSet.has(col.key.toLowerCase()) ||
        existingColSet.has(col.name.toLowerCase()) ||
        (col.path ? existingColSet.has(col.path.toLowerCase()) : false)
      ) {
        continue;
      }
      seenColKeys.add(col.key);
      addCollections.push({
        key: col.key,
        name: col.name,
        path: col.path,
        isNew: false,
      });
      if (addCollections.length >= 2) break;
    }

    const reason =
      typeof obj.reason === "string" && obj.reason.trim()
        ? obj.reason.trim().slice(0, 220)
        : undefined;

    if (addTags.length > 0 || addCollections.length > 0) {
      suggestions.push({
        itemKey,
        addTags,
        addCollections,
        ...(reason ? { reason } : {}),
      });
    }
  }

  return suggestions;
}

export function buildPaperTriageMarkdownReport(input: {
  reports: PaperTriageItemReport[];
  options: PaperTriageOptions;
  cancelled?: boolean;
  metadataDiffCount: number;
  tagDiffCount: number;
  collectionDiffCount: number;
}): string {
  const { reports, cancelled, metadataDiffCount, tagDiffCount, collectionDiffCount } = input;
  const scannedCount = reports.filter((r) => r.scannedPdfSuspected).length;
  const briefsGenerated = reports.filter((r) => r.briefStatus === "generated").length;
  const briefsSkippedExisting = reports.filter((r) => r.briefStatus === "skipped_existing").length;
  const protectedCount = reports.filter((r) => r.isProtected).length;

  const lines: string[] = [];
  lines.push(
    cancelled
      ? `### Paper Triage (Stopped early — ${reports.length} paper${reports.length === 1 ? "" : "s"} processed)`
      : `### Paper Triage Complete (${reports.length} paper${reports.length === 1 ? "" : "s"})`,
  );
  lines.push("");

  const highlights: string[] = [];
  if (metadataDiffCount > 0) highlights.push(`**${metadataDiffCount}** metadata repair${metadataDiffCount === 1 ? "" : "s"} staged`);
  if (tagDiffCount > 0) highlights.push(`**${tagDiffCount}** tagging update${tagDiffCount === 1 ? "" : "s"} staged`);
  if (collectionDiffCount > 0) highlights.push(`**${collectionDiffCount}** collection assignment${collectionDiffCount === 1 ? "" : "s"} staged`);
  if (briefsGenerated > 0) highlights.push(`**${briefsGenerated}** Prism Brief${briefsGenerated === 1 ? "" : "s"} generated`);
  if (briefsSkippedExisting > 0) highlights.push(`${briefsSkippedExisting} fresh Brief${briefsSkippedExisting === 1 ? "" : "s"} reused`);
  if (scannedCount > 0) highlights.push(`**${scannedCount}** PDF${scannedCount === 1 ? "" : "s"} flagged for Vision OCR`);
  if (protectedCount > 0) highlights.push(`**${protectedCount}** Privacy-protected item${protectedCount === 1 ? "" : "s"} guarded`);

  if (highlights.length > 0) {
    lines.push(highlights.join(" · "));
    lines.push("");
  }

  lines.push("| Paper | Metadata | PDF / OCR | Prism Brief | Tags & Collections |");
  lines.push("| :--- | :--- | :--- | :--- | :--- |");

  for (const r of reports) {
    const safeTitle = r.title.replace(/\|/g, "\\|").slice(0, 56);
    const titleCell = r.isProtected ? `🔒 ${safeTitle}` : safeTitle;
    const metaCell =
      r.metadataChangesCount > 0
        ? `+${r.metadataChangesCount} field${r.metadataChangesCount === 1 ? "" : "s"}${r.metadataSource ? ` (${r.metadataSource})` : ""}`
        : r.isProtected
          ? "Local only (skipped web)"
          : "OK";
    const ocrCell = r.scannedPdfSuspected
      ? `⚠️ Vision OCR suggested${r.ocrHint ? ` (${r.ocrHint})` : ""}`
      : r.ocrHint || "OK";
    const briefCell =
      r.briefStatus === "generated"
        ? "✓ Generated"
        : r.briefStatus === "skipped_existing"
          ? "✓ Fresh"
          : r.briefStatus === "skipped_privacy"
            ? "🔒 Skipped (Privacy)"
            : r.briefStatus === "error"
              ? `⚠️ ${r.briefError?.slice(0, 40) || "Error"}`
              : "—";
    const taxParts: string[] = [];
    if (r.suggestedTags.length > 0) {
      taxParts.push(r.suggestedTags.map((t) => `\`#${t}\``).join(" "));
    }
    if (r.suggestedCollections.length > 0) {
      taxParts.push(r.suggestedCollections.map((c) => `📁 ${c}`).join(", "));
    }
    const taxCell = taxParts.length > 0 ? taxParts.join(" · ") : "—";
    lines.push(`| ${titleCell} | ${metaCell} | ${ocrCell} | ${briefCell} | ${taxCell} |`);
  }

  if (metadataDiffCount + tagDiffCount + collectionDiffCount > 0) {
    lines.push("");
    lines.push(
      "Review the unified **Approve & Apply** card below to commit all selected metadata, tag, and collection updates atomically (with 1-click Undo).",
    );
  } else {
    lines.push("");
    lines.push("No library metadata, tag, or collection mutations were needed.");
  }

  return lines.join("\n");
}
