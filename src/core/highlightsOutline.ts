/**
 * Pure TypeScript Collection Highlights -> Structured Research Outline engine (Epic 23: FR-23.5).
 * Builds & parses `zotero://open-pdf/...` deep links (for both personal and group libraries)
 * and formats the structured thematic clustering & contradiction-detection prompt over the
 * user's own saved Zotero PDF highlights, underlines, and margin comments.
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import type { CollectedHighlightRecord } from "./types";

export const MAX_OUTLINE_HIGHLIGHTS = 120;

export interface ZoteroOpenPdfUriParts {
  libraryType: "user" | "group";
  groupID?: number;
  attachmentKey: string;
  pageNumber?: number;
  annotationKey?: string;
}

/**
 * Constructs a standard clickable Zotero Reader deep link:
 * - Personal library: `zotero://open-pdf/library/items/<attachmentKey>?page=<n>&annotation=<annKey>`
 * - Group library:    `zotero://open-pdf/groups/<groupID>/items/<attachmentKey>?page=<n>&annotation=<annKey>`
 */
export function buildZoteroOpenPdfUri(input: {
  attachmentKey: string;
  pageNumber?: number;
  annotationKey?: string;
  libraryType?: "user" | "group";
  groupID?: number;
}): string {
  const attKey = input.attachmentKey.trim();
  const base =
    input.libraryType === "group" && typeof input.groupID === "number" && input.groupID > 0
      ? `zotero://open-pdf/groups/${Math.floor(input.groupID)}/items/${encodeURIComponent(attKey)}`
      : `zotero://open-pdf/library/items/${encodeURIComponent(attKey)}`;

  const params: string[] = [];
  if (typeof input.pageNumber === "number" && Number.isFinite(input.pageNumber)) {
    params.push(`page=${Math.max(1, Math.floor(input.pageNumber))}`);
  }
  const annKey = input.annotationKey?.trim();
  if (annKey) {
    params.push(`annotation=${encodeURIComponent(annKey)}`);
  }
  return params.length > 0 ? `${base}?${params.join("&")}` : base;
}

/**
 * Parses a `zotero://open-pdf/...` deep link back into structured components so Prism's host
 * can open the exact PDF attachment, jump to the target page, and focus/highlight the annotation.
 */
export function parseZoteroOpenPdfUri(url: string): ZoteroOpenPdfUriParts | null {
  const trimmed = url.trim();
  if (!/^zotero:\/\/open-pdf\//i.test(trimmed)) {
    return null;
  }
  const match = trimmed.match(
    /^zotero:\/\/open-pdf\/(?:(library)|groups\/(\d+))\/items\/([A-Za-z0-9_-]+)(?:\?([^#]*))?/i,
  );
  if (!match) return null;

  const isLibrary = Boolean(match[1]);
  const groupIdRaw = match[2];
  const attachmentKey = decodeURIComponent(match[3] || "").trim();
  if (!attachmentKey) return null;

  const queryStr = match[4] || "";
  let pageNumber: number | undefined;
  let annotationKey: string | undefined;

  if (queryStr) {
    for (const pair of queryStr.split("&")) {
      if (!pair) continue;
      const eq = pair.indexOf("=");
      const k = (eq >= 0 ? pair.slice(0, eq) : pair).trim().toLowerCase();
      const v = eq >= 0 ? decodeURIComponent(pair.slice(eq + 1)).trim() : "";
      if (k === "page") {
        const parsed = Number.parseInt(v, 10);
        if (Number.isFinite(parsed) && parsed >= 1) {
          pageNumber = parsed;
        }
      } else if (k === "annotation" && v) {
        annotationKey = v;
      }
    }
  }

  return {
    libraryType: isLibrary ? "user" : "group",
    ...(groupIdRaw ? { groupID: Number.parseInt(groupIdRaw, 10) } : {}),
    attachmentKey,
    ...(pageNumber !== undefined ? { pageNumber } : {}),
    ...(annotationKey ? { annotationKey } : {}),
  };
}

/**
 * Maps Zotero's hex highlight colors to human-readable semantic color labels.
 */
export function normalizeAnnotationColorName(hex?: string): string | undefined {
  const clean = (hex || "").trim().toLowerCase();
  if (!clean) return undefined;
  const MAP: Record<string, string> = {
    "#ffd400": "yellow",
    "#ff6666": "red",
    "#5fb236": "green",
    "#2ea8e5": "blue",
    "#a28ae5": "purple",
    "#e56eee": "magenta",
    "#f19837": "orange",
    "#aaaaaa": "gray",
  };
  return MAP[clean] ?? clean;
}

/**
 * Builds the `/highlights-outline` prompt containing the user's gathered Zotero highlights,
 * underlines, and margin notes with exact `zotero://open-pdf/...` links preserved verbatim.
 */
export function formatHighlightsOutlinePrompt(input: {
  sourceLabel: string;
  highlights: CollectedHighlightRecord[];
  maxHighlights?: number;
}): { prompt: string; includedCount: number; paperCount: number } {
  const cap = Math.max(1, Math.min(MAX_OUTLINE_HIGHLIGHTS, input.maxHighlights ?? MAX_OUTLINE_HIGHLIGHTS));
  const selected = input.highlights.slice(0, cap);
  const uniquePapers = new Set(selected.map((h) => h.paperItemKey));

  const lines: string[] = [
    `/highlights-outline Build a structured research outline synthesized strictly from my ${selected.length} saved Zotero PDF highlights, underlines, and margin comments across ${uniquePapers.size} paper${uniquePapers.size === 1 ? "" : "s"} (${input.sourceLabel}).`,
    "",
    "Requirements:",
    "1. Cluster my highlights thematically under clear headings: **1. Research Questions & Framing**, **2. Methods & Experimental Designs**, **3. Key Empirical Findings**, **4. Limitations & Open Critiques**, plus any domain sub-themes that emerge.",
    "2. Include a dedicated section **5. Contradictions & Tensions Among Your Highlights** explicitly flagging where two highlighted passages disagree, conflict, or show conditional divergence across papers.",
    "3. **Mandatory deep links:** On EVERY bullet point, preserve the exact clickable Markdown link provided for that highlight (for example `([Author Year, p. N](zotero://open-pdf/...))`) verbatim without altering the URL or parameters.",
    "4. Distinguish clearly between quoted paper passages and my own margin comments (`[My Note]`).",
    "5. Keep the Markdown clean and immediately ready to export to a Zotero Note, Obsidian Markdown, or LaTeX.",
    "",
    "---",
    "### Saved Zotero Highlights & Margin Comments",
  ];

  for (let i = 0; i < selected.length; i += 1) {
    const h = selected[i]!;
    const metaBits = [
      `${h.authorsYear} — "${h.paperTitle}"`,
      `p. ${h.pageNumber}`,
      h.annotationType !== "highlight" ? h.annotationType : undefined,
      h.colorName ? `color:${h.colorName}` : undefined,
      h.tags && h.tags.length > 0 ? `tags:${h.tags.join(",")}` : undefined,
    ].filter(Boolean);
    lines.push(
      `${i + 1}. [${metaBits.join(" | ")}] Link: [${h.authorsYear}, p. ${h.pageNumber}](${h.deepLink})`,
    );
    if (h.text.trim()) {
      lines.push(`   Quote: "${h.text.trim().replace(/\s+/g, " ").slice(0, 600)}"`);
    }
    if (h.comment?.trim()) {
      lines.push(`   My Note: ${h.comment.trim().replace(/\s+/g, " ").slice(0, 400)}`);
    }
  }

  return {
    prompt: lines.join("\n"),
    includedCount: selected.length,
    paperCount: uniquePapers.size,
  };
}
