import { renderMarkdownToZoteroNoteHtml } from "../libraryMutations";
import type { ChatExportScope, ChatNode, ChatSession, CitationAnchor, PaperChatStore } from "../types";
import { exportPaperDiffToMarkdown } from "../paperDiff";
import { exportResearchGapsToMarkdown } from "../researchGaps";
import {
  exportPreprintUpgradesToMarkdown,
  exportReadingQueueToMarkdown,
} from "../libraryHygiene";
import { exportGuidedReadToMarkdown } from "../guidedRead";
import { exportReadingPathToMarkdown } from "../readingPath";
import { exportXRayPayloadToMarkdown } from "../xrayLens";
import {
  getActivePath,
  getNodeMarkdownText,
  mergePaperChatStores,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "./tree";

/**
 * Zotero enforces a hard 250,000-character per-note sync limit.
 * Roll over into chained part notes well below that threshold (FR-2.4).
 */
export const NOTE_CHAR_LIMIT = 180_000;
const NOTE_HEADER_RESERVE = 2_400;

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
const HTML_UNESCAPE_MAP: Record<string, string> = {
  "&quot;": '"',
  "&gt;": ">",
  "&lt;": "<",
  "&amp;": "&",
};

function escapeHtml(raw: string): string {
  return raw.replace(/[&<>"]/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function unescapeHtml(raw: string): string {
  return raw.replace(/&(?:quot|gt|lt|amp);/g, (ent) => HTML_UNESCAPE_MAP[ent] ?? ent);
}

export interface EncodedNotePart {
  partIndex: number;
  totalParts: number;
  html: string;
}

/**
 * Encodes a `PaperChatStore` into one or more chained Zotero child note HTML payloads
 * guaranteed to stay under `NOTE_CHAR_LIMIT` (180,000 chars) each (FR-2.1 & FR-2.4).
 */
export function encodeStoreToNoteHtmlParts(
  store: PaperChatStore,
  options?: { paperTitle?: string; maxNoteChars?: number },
): EncodedNotePart[] {
  const cleanStore = sanitizeStoreForPersistence(store, { stripMediaBinaryMeta: true });
  const rawJson = JSON.stringify(cleanStore);
  const escapedPayload = escapeHtml(rawJson);

  const maxChars = Math.max(4_000, options?.maxNoteChars ?? NOTE_CHAR_LIMIT);
  const maxChunkLen = Math.max(1_000, maxChars - NOTE_HEADER_RESERVE);

  const chunks: string[] = [];
  if (escapedPayload.length <= maxChunkLen) {
    chunks.push(escapedPayload);
  } else {
    let cursor = 0;
    while (cursor < escapedPayload.length) {
      let end = Math.min(escapedPayload.length, cursor + maxChunkLen);
      // Avoid splitting mid HTML entity (e.g. &quot;)
      if (end < escapedPayload.length) {
        const lastAmp = escapedPayload.lastIndexOf("&", end - 1);
        if (lastAmp >= end - 7 && escapedPayload.indexOf(";", lastAmp) >= end) {
          end = lastAmp;
        }
      }
      chunks.push(escapedPayload.slice(cursor, end));
      cursor = end;
    }
  }

  const sessionCount = Object.keys(cleanStore.sessions).length;
  const totalNodes = Object.values(cleanStore.sessions).reduce(
    (sum, s) => sum + Object.keys(s.nodes).length,
    0,
  );
  const titleLine = options?.paperTitle
    ? `Prism Chat Store — ${options.paperTitle}`
    : `Prism Chat Store (${cleanStore.paperItemKey})`;

  return chunks.map((chunk, idx) => {
    const partIndex = idx + 1;
    const totalParts = chunks.length;
    const partSuffix = totalParts > 1 ? ` (Part ${partIndex}/${totalParts})` : "";
    const sessionSummary =
      partIndex === 1
        ? `<p>Sessions: ${sessionCount} · Messages: ${totalNodes} · Updated: ${new Date(cleanStore.updatedAt).toISOString()}</p>`
        : `<p>Continuation chunk ${partIndex} of ${totalParts}.</p>`;

    const html = [
      `<div data-prism-chat-store="1" data-prism-schema="1" data-prism-part="${partIndex}" data-prism-total="${totalParts}" data-prism-rev="${cleanStore.updatedAt}" data-prism-item="${escapeHtml(cleanStore.paperItemKey)}">`,
      `<h3>${escapeHtml(titleLine + partSuffix)}</h3>`,
      sessionSummary,
      `<pre data-prism-payload="1" style="display:none;white-space:pre-wrap;">${chunk}</pre>`,
      `</div>`,
    ].join("\n");

    return { partIndex, totalParts, html };
  });
}

/**
 * Decodes single or chained Zotero child note HTML documents back into a `PaperChatStore` (FR-2.1 & FR-2.4).
 * When concurrent offline edits across devices produced duplicate note chains (e.g., two `part="1"`
 * notes on the same parent item), decodes each chain independently and merges them deterministically
 * via `mergePaperChatStores` instead of corrupting the JSON stream.
 */
export function decodeStoreFromNoteHtmlParts(
  htmlParts: string[],
  fallbackPaperItemKey: string,
): PaperChatStore | null {
  const parsedChunks: Array<{ part: number; total: number; rev: string; payload: string }> = [];

  for (const html of htmlParts) {
    if (!html || !html.includes("data-prism-payload")) {
      continue;
    }
    const markerIdx = html.indexOf('data-prism-payload="1"');
    if (markerIdx === -1) {
      continue;
    }
    const payloadOpenEnd = html.indexOf(">", markerIdx);
    if (payloadOpenEnd === -1) {
      continue;
    }
    const payloadCloseIdx = html.indexOf("</pre>", payloadOpenEnd + 1);
    if (payloadCloseIdx === -1) {
      continue;
    }
    const headerSlice = html.slice(0, payloadOpenEnd);
    const partMatch = headerSlice.match(/data-prism-part="(\d+)"/);
    const totalMatch = headerSlice.match(/data-prism-total="(\d+)"/);
    const revMatch = headerSlice.match(/data-prism-rev="([^"]+)"/);
    parsedChunks.push({
      part: partMatch ? Number(partMatch[1]) : 1,
      total: totalMatch ? Number(totalMatch[1]) : 1,
      rev: revMatch?.[1] ?? "",
      payload: html.slice(payloadOpenEnd + 1, payloadCloseIdx),
    });
  }

  if (parsedChunks.length === 0) {
    return null;
  }

  const decodeChain = (
    chain: Array<{ part: number; total: number; rev: string; payload: string }>,
  ): PaperChatStore | null => {
    const sorted = [...chain].sort((a, b) => a.part - b.part);
    const rawJson = unescapeHtml(sorted.map((c) => c.payload).join(""));
    try {
      return parsePaperChatStore(JSON.parse(rawJson) as unknown, fallbackPaperItemKey);
    } catch {
      return null;
    }
  };

  // Fast path: no duplicate part indices -> single clean note chain
  const seenParts = new Set<number>();
  let hasDuplicatePart = false;
  for (const chunk of parsedChunks) {
    if (seenParts.has(chunk.part)) {
      hasDuplicatePart = true;
      break;
    }
    seenParts.add(chunk.part);
  }
  if (!hasDuplicatePart) {
    return decodeChain(parsedChunks);
  }

  // Multi-device conflict path: separate concurrent note chains cleanly and merge them
  const chains: Array<Array<{ part: number; total: number; rev: string; payload: string }>> = [];
  const byRevAndTotal = new Map<
    string,
    Array<{ part: number; total: number; rev: string; payload: string }>
  >();

  for (const chunk of parsedChunks) {
    if (chunk.total <= 1) {
      chains.push([chunk]);
      continue;
    }
    const groupKey = `${chunk.rev}|${chunk.total}`;
    const existing = byRevAndTotal.get(groupKey);
    if (existing && !existing.some((c) => c.part === chunk.part)) {
      existing.push(chunk);
    } else if (!existing) {
      const next = [chunk];
      byRevAndTotal.set(groupKey, next);
      chains.push(next);
    } else {
      // Another duplicate chain with identical rev/total: start a fresh bucket
      chains.push([chunk]);
    }
  }

  let merged: PaperChatStore | null = null;
  for (const chain of chains) {
    const decoded = decodeChain(chain);
    if (!decoded) continue;
    merged = merged ? mergePaperChatStores(merged, decoded) : decoded;
  }
  return merged;
}

function formatNodeMarkdown(node: ChatNode, branchTag?: string): string {
  const lines: string[] = [];
  const text = getNodeMarkdownText(node).trim();

  if (node.kind === "compaction") {
    lines.push(`### Context Compaction Checkpoint${branchTag ? ` ${branchTag}` : ""}`);
    lines.push("");
    lines.push(text);
    return lines.join("\n");
  }

  const roleHeading = node.role === "user" ? "User" : "Prism";
  const meta: string[] = [];
  if (node.model) meta.push(node.model);
  if (node.reasoningEffort && node.reasoningEffort !== "off") {
    meta.push(`reasoning: ${node.reasoningEffort}`);
  }
  const metaSuffix = meta.length > 0 ? ` (${meta.join(" · ")})` : "";
  const branchSuffix = branchTag ? ` ${branchTag}` : "";

  lines.push(`### ${roleHeading}${metaSuffix}${branchSuffix}`);
  lines.push("");

  if (node.attachedCommands && node.attachedCommands.length > 0) {
    const cmdList = node.attachedCommands
      .map((c) => (c.kind === "mcp" && c.serverName ? `${c.trigger} (${c.serverName})` : c.trigger))
      .join(" · ");
    lines.push(`*Commands: ${cmdList}*`, "");
  }

  if (node.attachedMentions && node.attachedMentions.length > 0) {
    const mentionList = node.attachedMentions.map((m) => `@${m.label}`).join(" · ");
    lines.push(`*Attached context: ${mentionList}*`, "");
  }

  if (node.attachedQuotes && node.attachedQuotes.length > 0) {
    for (const q of node.attachedQuotes) {
      const pageTag = q.pageNumber ? ` *(p. ${q.pageNumber})*` : "";
      lines.push(`> ${q.text.replace(/\n/g, "\n> ")}${pageTag}`);
    }
    lines.push("");
  }

  if (node.reasoning) {
    lines.push("<details>");
    lines.push("<summary>Thought process</summary>");
    lines.push("");
    lines.push(node.reasoning.trim());
    lines.push("");
    lines.push("</details>");
    lines.push("");
  }

  const codeExecActivities = (node.toolActivities ?? []).filter((act) =>
    Boolean(
      act.codeExecution &&
        (act.codeExecution.code?.trim() ||
          act.codeExecution.stdout?.trim() ||
          act.codeExecution.stderr?.trim()),
    ),
  );
  for (const act of codeExecActivities) {
    const ce = act.codeExecution!;
    const lang = ce.language || "text";
    const statusSuffix =
      typeof ce.exitCode === "number" && ce.exitCode !== 0 ? ` (exit ${ce.exitCode})` : "";
    lines.push(`<details>`);
    lines.push(`<summary>${act.name || "Code Execution"}${statusSuffix}</summary>`);
    lines.push("");
    if (ce.code?.trim()) {
      lines.push(`\`\`\`${lang}`);
      lines.push(ce.code.trim());
      lines.push("```");
      lines.push("");
    }
    if (ce.stdout?.trim()) {
      lines.push("**Output:**");
      lines.push("```text");
      lines.push(ce.stdout.trim());
      lines.push("```");
      lines.push("");
    }
    if (ce.stderr?.trim()) {
      lines.push("**Error:**");
      lines.push("```text");
      lines.push(ce.stderr.trim());
      lines.push("```");
      lines.push("");
    }
    lines.push("</details>");
    lines.push("");
  }

  if (text) {
    lines.push(text);
  }

  const xrayParts = node.parts.filter((p) => p.type === "xray_card");
  for (const xp of xrayParts) {
    if (xp.type === "xray_card") {
      const xrayMd = exportXRayPayloadToMarkdown(xp.payload);
      if (xrayMd && (!text || !text.includes(xp.payload.title))) {
        if (text) lines.push("");
        lines.push(xrayMd);
      }
    }
  }

  const diffParts = node.parts.filter((p) => p.type === "paper_diff_card");
  for (const dp of diffParts) {
    if (dp.type === "paper_diff_card") {
      const diffMd = exportPaperDiffToMarkdown(dp.payload);
      if (diffMd && (!text || !text.includes(dp.payload.coreDelta))) {
        if (text) lines.push("");
        lines.push(diffMd);
      }
    }
  }

  const gapParts = node.parts.filter((p) => p.type === "research_gaps_card");
  for (const gp of gapParts) {
    if (gp.type === "research_gaps_card") {
      const gapMd = exportResearchGapsToMarkdown(gp.payload).markdown;
      if (gapMd && (!text || !text.includes(gp.payload.title))) {
        if (text) lines.push("");
        lines.push(gapMd);
      }
    }
  }

  const preprintParts = node.parts.filter((p) => p.type === "preprint_upgrade_card");
  for (const pp of preprintParts) {
    if (pp.type === "preprint_upgrade_card") {
      const upMd = exportPreprintUpgradesToMarkdown(pp.payload);
      if (upMd && (!text || !text.includes(pp.payload.title))) {
        if (text) lines.push("");
        lines.push(upMd);
      }
    }
  }

  const queueParts = node.parts.filter((p) => p.type === "reading_queue_card");
  for (const qp of queueParts) {
    if (qp.type === "reading_queue_card") {
      const rqMd = exportReadingQueueToMarkdown(qp.payload);
      if (rqMd && (!text || !text.includes(qp.payload.title))) {
        if (text) lines.push("");
        lines.push(rqMd);
      }
    }
  }

  const guidedParts = node.parts.filter((p) => p.type === "guided_read_card");
  for (const gp of guidedParts) {
    if (gp.type === "guided_read_card") {
      const grMd = exportGuidedReadToMarkdown(gp.payload);
      if (grMd && (!text || !text.includes(gp.payload.paperTitle))) {
        if (text) lines.push("");
        lines.push(grMd);
      }
    }
  }

  const readingPathParts = node.parts.filter((p) => p.type === "reading_path_card");
  for (const rp of readingPathParts) {
    if (rp.type === "reading_path_card") {
      const rpMd = exportReadingPathToMarkdown(rp.payload);
      if (rpMd && (!text || !text.includes(rp.payload.targetTitle))) {
        if (text) lines.push("");
        lines.push(rpMd);
      }
    }
  }

  const mediaParts = node.parts.filter(
    (p) => p.type === "media_ref" || p.type === "pdf_crop_ref" || p.type === "file_ref",
  );
  for (const mp of mediaParts) {
    if (mp.type === "media_ref") {
      const modelTag = mp.model
        ? ` — generated with ${mp.provider ? `${mp.provider} · ` : ""}${mp.model}`
        : "";
      lines.push("", `*[Attached media: ${mp.caption ?? mp.assetId} (${mp.mimeType})${modelTag}]*`);
    } else if (mp.type === "pdf_crop_ref") {
      lines.push("", `*[PDF figure crop: p. ${mp.pageIndex + 1}${mp.caption ? ` — ${mp.caption}` : ""}]*`);
    } else if (mp.type === "file_ref") {
      const label = mp.source === "assistant" ? "Generated file" : "Attached file";
      const modelTag = mp.model
        ? ` — generated with ${mp.provider ? `${mp.provider} · ` : ""}${mp.model}`
        : "";
      lines.push("", `*[${label}: ${mp.name} (${mp.mimeType})${modelTag}]*`);
    }
  }

  return lines.join("\n");
}

/**
 * Exports either the active branch or the full branching session tree to clean Markdown (FR-2.7).
 */
export function exportSessionToMarkdown(
  session: ChatSession,
  options: { exportScope: ChatExportScope; paperTitle?: string },
): string {
  const lines: string[] = [];
  lines.push(`# ${session.title}`);
  lines.push("");
  if (options.paperTitle) {
    lines.push(`- **Paper:** ${options.paperTitle}`);
  }
  lines.push(`- **Scope:** ${session.scope}`);
  lines.push(
    `- **Exported:** ${new Date().toISOString()} (${options.exportScope === "active-branch" ? "Active branch" : "Full conversation tree"})`,
  );
  lines.push("");
  lines.push("---");
  lines.push("");

  if (options.exportScope === "active-branch") {
    const path = getActivePath(session);
    for (const node of path) {
      lines.push(formatNodeMarkdown(node));
      lines.push("");
    }
    return lines.join("\n").trim() + "\n";
  }

  // Full tree DFS traversal with clear branch numbering
  const visited = new Set<string>();
  const walk = (nodeId: string, branchLabel: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const node = session.nodes[nodeId];
    if (!node) return;
    lines.push(formatNodeMarkdown(node, branchLabel ? `[Branch ${branchLabel}]` : undefined));
    lines.push("");
    if (node.childrenIds.length === 1) {
      walk(node.childrenIds[0]!, branchLabel);
    } else {
      node.childrenIds.forEach((childId, idx) => {
        const nextLabel = branchLabel ? `${branchLabel}.${idx + 1}` : `${idx + 1}`;
        walk(childId, nextLabel);
      });
    }
  };

  if (session.rootNodeIds.length === 1) {
    walk(session.rootNodeIds[0]!, "");
  } else {
    session.rootNodeIds.forEach((rootId, idx) => {
      walk(rootId, `${idx + 1}`);
    });
  }

  return lines.join("\n").trim() + "\n";
}

/**
 * Exports a session into a clean, readable Zotero Note HTML body (FR-2.7).
 * Uses `renderMarkdownToZoteroNoteHtml` so bold, tables, LaTeX math, reasoning quotes,
 * and `zotero://` citation links render natively inside Zotero's note editor.
 */
export function exportSessionToZoteroNoteHtml(
  session: ChatSession,
  options: { exportScope: ChatExportScope; paperTitle?: string },
): string {
  const markdown = exportSessionToMarkdown(session, options).replace(
    /<details>\s*<summary>Thought process<\/summary>\s*([\s\S]*?)\s*<\/details>/gi,
    (_m, inner: string) => {
      const quoted = inner
        .trim()
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
      return `> **Thought process**\n>\n${quoted}`;
    },
  );

  // Collect all unique citations from the exported session so Zotero notes preserve clickable links
  const citations: CitationAnchor[] = [];
  const seen = new Set<string>();
  const sourceNodes =
    options.exportScope === "active-branch" ? getActivePath(session) : Object.values(session.nodes);
  for (const node of sourceNodes) {
    for (const cit of node.citations ?? []) {
      const key = `${cit.itemKey}:${cit.pageNumber}:${cit.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        citations.push(cit);
      }
    }
  }

  const noteHtml = renderMarkdownToZoteroNoteHtml(markdown, {
    title: session.title,
    citations: citations.length > 0 ? citations : undefined,
  });
  return noteHtml.replace('<div data-schema-version="9">', '<div data-schema-version="9" data-prism-export="1">');
}
