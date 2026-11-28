/**
 * Pure TypeScript Structured Research Extraction & Export Pipelines (Epic 9: FR-9.1 & FR-9.2):
 * - Extraction prompt builder & resilient per-cell JSON citation parser
 * - RFC-4180 CSV exporter (UTF-8 BOM for Excel compatibility)
 * - Zero-dependency PKZIP + valid multi-sheet Excel `.xlsx` (SpreadsheetML OOXML) builder
 * - Markdown literature review synthesis builder
 * - Zero-dependency citation-aware Microsoft Word `.docx` (WordprocessingML OOXML) builder
 *   with clickable `zotero://` / web hyperlinks, tables, headings, lists, and References
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { buildZoteroCitationUrl } from "./libraryMutations";
import {
  parseMarkdownBlocks,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from "./markdown/parser";
import type {
  CitationAnchor,
  ExtractionCell,
  ExtractionColumn,
  ExtractionHistorySummary,
  ExtractionPaperItem,
  ExtractionRow,
  ExtractionTableState,
} from "./types";

export const MAX_EXTRACTION_PAPERS = 35;
export const MAX_EXTRACTION_HISTORY = 50;

export const DEFAULT_EXTRACTION_COLUMNS: ExtractionColumn[] = [
  {
    id: "dataset",
    name: "Dataset",
    instruction: "Datasets, benchmarks, or cohorts evaluated in the study.",
  },
  {
    id: "architecture",
    name: "Model Architecture",
    instruction: "Core model, algorithm, or methodological design.",
  },
  {
    id: "baseline",
    name: "Baseline",
    instruction: "Primary baseline methods or control groups compared against.",
  },
  {
    id: "metric",
    name: "Key Metric",
    instruction: "Headline quantitative metrics and results reported.",
  },
  {
    id: "limitations",
    name: "Limitations",
    instruction: "Explicit limitations, assumptions, or threats to validity.",
  },
];

export type ExtractionColumnPresetId = "ml" | "empirical" | "survey";

export const EXTRACTION_COLUMN_PRESETS: Record<ExtractionColumnPresetId, ExtractionColumn[]> = {
  ml: DEFAULT_EXTRACTION_COLUMNS.map((c) => ({ ...c })),
  empirical: [
    {
      id: "research_question",
      name: "Research Question",
      instruction: "Primary hypothesis, objective, or research question investigated.",
    },
    {
      id: "study_design",
      name: "Study Design & Sample",
      instruction: "Experimental design, sample size, cohort characteristics, or setting.",
    },
    {
      id: "intervention",
      name: "Intervention / Method",
      instruction: "Treatment, experimental condition, protocol, or analytical method.",
    },
    {
      id: "findings",
      name: "Primary Findings",
      instruction: "Key statistical results, effect sizes, or empirical outcomes.",
    },
    {
      id: "limitations",
      name: "Limitations",
      instruction: "Threats to validity, biases, sample limits, or caveats reported.",
    },
  ],
  survey: [
    {
      id: "contribution",
      name: "Core Contribution",
      instruction: "Main thesis, novel contribution, or proposed framework.",
    },
    {
      id: "methodology",
      name: "Methodology",
      instruction: "Research approach, analytical framework, or evaluation methodology.",
    },
    {
      id: "evidence",
      name: "Evidence / Scope",
      instruction: "Datasets, case studies, corpus, or empirical evidence analyzed.",
    },
    {
      id: "key_takeaways",
      name: "Key Takeaways",
      instruction: "Major conclusions, comparative insights, or practical implications.",
    },
    {
      id: "open_gaps",
      name: "Open Gaps",
      instruction: "Unresolved challenges, future directions, or noted weaknesses.",
    },
  ],
};

/**
 * Filters library papers in the multi-paper picker by scope (all / Zotero selection /
 * active paper / hierarchical collection), selected-only toggle, and multi-token search query.
 */
export function filterExtractionPapers(
  papers: readonly ExtractionPaperItem[],
  options: {
    scopeId?: string;
    query?: string;
    selectedOnly?: boolean;
    selectedKeys?: ReadonlySet<string> | readonly string[];
  },
): ExtractionPaperItem[] {
  const selectedSet =
    options.selectedKeys instanceof Set
      ? options.selectedKeys
      : new Set(options.selectedKeys ?? []);
  const scopeId = (options.scopeId ?? "all").trim() || "all";
  const tokens = (options.query ?? "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return papers.filter((paper) => {
    if (options.selectedOnly && !selectedSet.has(paper.itemKey)) {
      return false;
    }

    if (scopeId === "selected") {
      if (!paper.isZoteroSelected) return false;
    } else if (scopeId === "active") {
      if (!paper.isActivePaper) return false;
    } else if (scopeId.startsWith("col:")) {
      const colKey = scopeId.slice(4);
      if (colKey && !paper.collectionKeys.includes(colKey)) {
        return false;
      }
    }

    if (tokens.length === 0) {
      return true;
    }

    const haystack = [
      paper.title,
      paper.authorsSummary,
      paper.year ?? "",
      paper.venue ?? "",
      paper.tags.join(" "),
    ]
      .join(" ")
      .toLowerCase();

    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * Filters extracted comparison matrix rows across paper metadata and every extracted cell/quote.
 */
export function filterExtractionTableRows(
  rows: readonly ExtractionRow[],
  columns: readonly ExtractionColumn[],
  query: string,
): ExtractionRow[] {
  const tokens = query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) {
    return [...rows];
  }

  return rows.filter((row) => {
    const parts = [
      row.paperTitle,
      row.authorsSummary,
      row.year ?? "",
      row.venue ?? "",
      row.error ?? "",
    ];
    for (const col of columns) {
      const cell = row.cells[col.id];
      if (cell) {
        parts.push(cell.value);
        if (cell.quoteSnippet) parts.push(cell.quoteSnippet);
      }
    }
    const haystack = parts.join(" ").toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * Toggles a paper's selection in the comparison basket while respecting the maximum paper cap.
 */
export function togglePaperSelection(
  selectedKeys: readonly string[],
  itemKey: string,
  maxCount = MAX_EXTRACTION_PAPERS,
): { next: string[]; capped: boolean } {
  if (selectedKeys.includes(itemKey)) {
    return {
      next: selectedKeys.filter((k) => k !== itemKey),
      capped: false,
    };
  }
  if (selectedKeys.length >= maxCount) {
    return {
      next: [...selectedKeys],
      capped: true,
    };
  }
  return {
    next: [...selectedKeys, itemKey],
    capped: false,
  };
}

/**
 * Adds all currently visible paper keys to the comparison basket up to `maxCount`.
 */
export function selectAllVisiblePapers(
  selectedKeys: readonly string[],
  visibleKeys: readonly string[],
  maxCount = MAX_EXTRACTION_PAPERS,
): { next: string[]; addedCount: number; capped: boolean } {
  const seen = new Set(selectedKeys);
  const next = [...selectedKeys];
  let addedCount = 0;
  let capped = false;

  for (const key of visibleKeys) {
    if (seen.has(key)) continue;
    if (next.length >= maxCount) {
      capped = true;
      break;
    }
    seen.add(key);
    next.push(key);
    addedCount += 1;
  }

  return { next, addedCount, capped };
}

/**
 * Builds a concise human-readable label for a custom multi-paper comparison table.
 */
export function buildCustomSelectionLabel(paperTitles: readonly string[]): string {
  const clean = paperTitles.map((t) => t.trim()).filter(Boolean);
  if (clean.length === 0) return "Custom Paper Comparison";
  const shorten = (s: string, maxLen: number) =>
    s.length > maxLen ? `${s.slice(0, maxLen - 1).trimEnd()}…` : s;
  if (clean.length === 1) return shorten(clean[0]!, 48);
  if (clean.length === 2) return `${shorten(clean[0]!, 26)} vs. ${shorten(clean[1]!, 26)}`;
  return `${clean.length} Selected Papers`;
}

// ============================================================================
// Persistent Extraction History Helpers (Pure TypeScript, Zero DOM/Zotero Deps)
// ============================================================================

export interface ExtractionHistoryStoreData {
  version: 1;
  tables: ExtractionTableState[];
  pinnedIds: string[];
}

export function createEmptyExtractionHistoryStore(): ExtractionHistoryStoreData {
  return {
    version: 1,
    tables: [],
    pinnedIds: [],
  };
}

/**
 * Computes a lightweight summary card for an extraction matrix to display in the History list.
 */
export function summarizeExtractionTable(
  table: ExtractionTableState,
  pinned = false,
): ExtractionHistorySummary {
  let citationCount = 0;
  for (const row of table.rows) {
    for (const col of table.columns) {
      if (row.cells[col.id]?.pageNumber) {
        citationCount += 1;
      }
    }
  }
  return {
    id: table.id,
    title: table.title,
    sourceLabel: table.sourceLabel,
    modelLabel: table.modelLabel,
    paperCount: table.rows.length,
    completedCount: table.completedCount,
    columnCount: table.columns.length,
    columnNames: table.columns.map((c) => c.name).filter(Boolean),
    citationCount,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
    pinned,
    running: table.running,
  };
}

/**
 * Sorts extraction history summaries with pinned matrices first, then most recently updated.
 */
export function sortExtractionHistorySummaries(
  summaries: readonly ExtractionHistorySummary[],
): ExtractionHistorySummary[] {
  return [...summaries].sort((a, b) => {
    const aPin = a.pinned ? 1 : 0;
    const bPin = b.pinned ? 1 : 0;
    if (aPin !== bPin) return bPin - aPin;
    return b.updatedAt - a.updatedAt;
  });
}

/**
 * Safely parses persisted `extraction-history.v1.json`, clearing stale `running: true` flags
 * left over from an unexpected crash or window close.
 */
export function parseExtractionHistoryStore(raw: unknown): ExtractionHistoryStoreData {
  if (!raw || typeof raw !== "object") {
    return createEmptyExtractionHistoryStore();
  }
  const obj = raw as Record<string, unknown>;
  const rawTables = Array.isArray(obj.tables) ? obj.tables : [];
  const rawPinned = Array.isArray(obj.pinnedIds) ? obj.pinnedIds : [];

  const tables: ExtractionTableState[] = [];
  const seenIds = new Set<string>();
  for (const entry of rawTables) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id || seenIds.has(id)) continue;
    const columns = Array.isArray(rec.columns)
      ? (rec.columns as ExtractionColumn[]).filter(
          (c) => Boolean(c && typeof c.id === "string" && typeof c.name === "string"),
        )
      : [];
    const rows = Array.isArray(rec.rows)
      ? (rec.rows as ExtractionRow[]).filter(
          (r) => Boolean(r && typeof r.itemKey === "string" && typeof r.paperTitle === "string"),
        )
      : [];
    if (columns.length === 0 || rows.length === 0) continue;

    seenIds.add(id);
    const createdAt =
      typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt)
        ? rec.createdAt
        : Date.now();
    const updatedAt =
      typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt)
        ? rec.updatedAt
        : createdAt;
    tables.push({
      id,
      title: typeof rec.title === "string" && rec.title.trim() ? rec.title.trim() : "Extraction Matrix",
      sourceLabel:
        typeof rec.sourceLabel === "string" && rec.sourceLabel.trim()
          ? rec.sourceLabel.trim()
          : typeof rec.title === "string"
            ? rec.title.trim()
            : "Extraction Matrix",
      modelLabel:
        typeof rec.modelLabel === "string" && rec.modelLabel.trim()
          ? rec.modelLabel.trim()
          : undefined,
      columns,
      rows: rows.map((r) => ({
        ...r,
        status: r.status === "extracting" || r.status === "pending" ? "error" : r.status,
        error:
          r.status === "extracting" || r.status === "pending"
            ? r.error || "Interrupted"
            : r.error,
        cells: r.cells && typeof r.cells === "object" ? r.cells : {},
      })),
      running: false,
      completedCount:
        typeof rec.completedCount === "number" && Number.isFinite(rec.completedCount)
          ? Math.max(0, Math.min(rows.length, rec.completedCount))
          : rows.filter((r) => r.status === "done").length,
      totalCount: rows.length,
      createdAt,
      updatedAt,
    });
    if (tables.length >= MAX_EXTRACTION_HISTORY) break;
  }

  const validIds = new Set(tables.map((t) => t.id));
  const pinnedIds = Array.from(
    new Set(
      rawPinned
        .filter((id): id is string => typeof id === "string" && validIds.has(id.trim()))
        .map((id) => id.trim()),
    ),
  );

  return {
    version: 1,
    tables,
    pinnedIds,
  };
}

/**
 * Inserts or updates a table in extraction history, preserving pinned entries when pruning
 * beyond `maxEntries`.
 */
export function upsertExtractionHistory(
  store: ExtractionHistoryStoreData,
  table: ExtractionTableState,
  maxEntries = MAX_EXTRACTION_HISTORY,
): ExtractionHistoryStoreData {
  if (!table.id || table.rows.length === 0) {
    return store;
  }
  const cloned: ExtractionTableState = {
    ...table,
    columns: table.columns.map((c) => ({ ...c })),
    rows: table.rows.map((r) => ({ ...r, cells: { ...r.cells } })),
  };
  const withoutExisting = store.tables.filter((t) => t.id !== cloned.id);
  const combined = [cloned, ...withoutExisting].sort((a, b) => b.updatedAt - a.updatedAt);

  const pinnedSet = new Set(store.pinnedIds);
  let trimmed = combined;
  if (combined.length > maxEntries) {
    const pinned = combined.filter((t) => pinnedSet.has(t.id));
    const unpinned = combined.filter((t) => !pinnedSet.has(t.id));
    const unpinnedBudget = Math.max(0, maxEntries - pinned.length);
    trimmed = [...pinned, ...unpinned.slice(0, unpinnedBudget)].sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
  }

  const survivingIds = new Set(trimmed.map((t) => t.id));
  return {
    version: 1,
    tables: trimmed,
    pinnedIds: store.pinnedIds.filter((id) => survivingIds.has(id)),
  };
}

export function renameExtractionHistoryEntry(
  store: ExtractionHistoryStoreData,
  id: string,
  rawTitle: string,
): { store: ExtractionHistoryStoreData; updated?: ExtractionTableState } {
  const cleanTitle = rawTitle.trim().slice(0, 120);
  if (!cleanTitle) {
    return { store };
  }
  let updated: ExtractionTableState | undefined;
  const tables = store.tables.map((t) => {
    if (t.id !== id) return t;
    updated = {
      ...t,
      title: cleanTitle,
      sourceLabel: cleanTitle,
      updatedAt: Date.now(),
    };
    return updated;
  });
  return {
    store: { ...store, tables },
    updated,
  };
}

export function togglePinExtractionHistoryEntry(
  store: ExtractionHistoryStoreData,
  id: string,
): ExtractionHistoryStoreData {
  if (!store.tables.some((t) => t.id === id)) {
    return store;
  }
  const exists = store.pinnedIds.includes(id);
  return {
    ...store,
    pinnedIds: exists ? store.pinnedIds.filter((p) => p !== id) : [...store.pinnedIds, id],
  };
}

export function deleteExtractionHistoryEntry(
  store: ExtractionHistoryStoreData,
  id: string,
): ExtractionHistoryStoreData {
  return {
    ...store,
    tables: store.tables.filter((t) => t.id !== id),
    pinnedIds: store.pinnedIds.filter((p) => p !== id),
  };
}

export function filterExtractionHistorySummaries(
  summaries: readonly ExtractionHistorySummary[],
  query: string,
): ExtractionHistorySummary[] {
  const tokens = query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) {
    return [...summaries];
  }
  return summaries.filter((item) => {
    const haystack = [item.title, item.sourceLabel, item.columnNames.join(" ")]
      .join(" ")
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

// eslint-disable-next-line no-control-regex
const XML_ILLEGAL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function escapeXml(raw: string): string {
  return raw
    .replace(XML_ILLEGAL_CHARS_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ============================================================================
// Pure Minimal PKZIP Archive Builder (STORE method 0 + IEEE 802.3 CRC-32)
// Produces 100% standard `.xlsx` and `.docx` binaries with zero dependencies.
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();

export interface ZipEntryInput {
  path: string;
  data: Uint8Array | string;
}

export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.path);
    const dataBytes =
      typeof entry.data === "string" ? textEncoder.encode(entry.data) : entry.data;
    const crc = computeCrc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE (0)
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x5421, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  for (const part of centralParts) centralDirSize += part.length;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, centralDirOffset, true);
  ev.setUint16(20, 0, true);

  const totalLength = centralDirOffset + centralDirSize + eocd.length;
  const archive = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of localParts) {
    archive.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    archive.set(part, pos);
    pos += part.length;
  }
  archive.set(eocd, pos);
  return archive;
}

// ============================================================================
// FR-9.1 Smart Context-Aware Page Selection, Extraction Prompt & JSON Parser
// ============================================================================

export interface ExtractionPageInput {
  pageNumber: number;
  text: string;
}

const EXTRACTION_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "what",
  "how",
  "why",
  "does",
  "are",
  "can",
  "you",
  "about",
  "paper",
  "papers",
  "study",
  "used",
  "using",
  "extract",
  "reported",
  "primary",
  "core",
  "key",
]);

function tokenizeExtractionQuery(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !EXTRACTION_STOP_WORDS.has(w));
}

function isLikelyReferencesOnlyPage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const lines = trimmed.split(/\n+/);
  const startsWithRefs = /^(?:#+\s*)?(?:references|bibliography)\b/i.test(trimmed.slice(0, 120));
  const citationLines = lines.filter((line) =>
    /^(?:\[\d+\]|\d+\.\s+[A-Z]|.+?\(\d{4}\)|.*(?:arXiv|Proceedings of|IEEE|NeurIPS|ICML|ICLR|CVPR|ACL)\b)/i.test(
      line.trim(),
    ),
  ).length;
  return startsWithRefs || (lines.length >= 8 && citationLines / lines.length >= 0.65);
}

/**
 * Selects pages for structured matrix extraction using the active model's context window:
 * - Includes ALL pages in order whenever the paper fits cleanly inside the context budget
 *   (typical 8–22 page arXiv/conference papers are read cover-to-cover so Experiments and
 *   Limitations are never missed).
 * - For very long monographs/theses, prioritizes Pages 1–2 (Abstract/Intro), Conclusion &
 *   Limitations pages, and top column-query-matched pages while deprioritizing pure
 *   bibliography pages.
 */
export function selectExtractionPagesForPaper<T extends ExtractionPageInput>(
  pages: readonly T[],
  columnQuery: string,
  options?: {
    contextWindowTokens?: number;
    maxCharsPerPage?: number;
  },
): T[] {
  if (pages.length === 0) return [];
  const ctx = Math.max(4_096, options?.contextWindowTokens ?? 128_000);
  const perPageCap = options?.maxCharsPerPage ?? 6_000;

  // Budget ~25–35% of context window for paper text (capped cleanly for speed & cost)
  const charBudget =
    ctx >= 96_000 ? 68_000 : ctx >= 48_000 ? 48_000 : ctx >= 24_000 ? 32_000 : 18_000;
  const maxPages = ctx >= 96_000 ? 22 : ctx >= 48_000 ? 14 : ctx >= 24_000 ? 10 : 6;

  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const totalChars = sorted.reduce((sum, p) => sum + Math.min(p.text.length, perPageCap), 0);

  if (sorted.length <= maxPages && totalChars <= charBudget) {
    return sorted;
  }

  const chosen = new Map<number, T>();
  let usedChars = 0;

  const tryAdd = (page: T | undefined): boolean => {
    if (!page || chosen.has(page.pageNumber)) return false;
    const len = Math.min(page.text.length, perPageCap);
    if (chosen.size > 0 && (chosen.size >= maxPages || usedChars + len > charBudget)) {
      return false;
    }
    chosen.set(page.pageNumber, page);
    usedChars += len;
    return true;
  };

  // 1. Always preserve Front Matter (Pages 1–2: Title, Abstract, Intro)
  tryAdd(sorted[0]);
  tryAdd(sorted[1]);

  // 2. Preserve the strongest Conclusion / Limitations page (often near the end of main body)
  const bodyPages = sorted.filter((p) => !isLikelyReferencesOnlyPage(p.text));
  const conclusionCandidate = [...bodyPages]
    .reverse()
    .find((p) =>
      /\b(?:limitations?|conclusion|concluding remarks|discussion|threats to validity|future work)\b/i.test(
        p.text,
      ),
    );
  tryAdd(conclusionCandidate ?? bodyPages[bodyPages.length - 1]);

  // 3. Fill remaining budget with highest column-query-relevant pages (deprioritizing pure references)
  const queryTerms = tokenizeExtractionQuery(columnQuery);
  const scored = sorted
    .filter((p) => !chosen.has(p.pageNumber))
    .map((p) => {
      const lower = p.text.toLowerCase();
      let score = 0;
      let uniqueHits = 0;
      for (const term of queryTerms) {
        if (lower.includes(term)) {
          uniqueHits += 1;
          let count = 0;
          let idx = 0;
          while (count < 4 && (idx = lower.indexOf(term, idx)) !== -1) {
            count += 1;
            idx += term.length;
          }
          score += 1 + Math.log1p(count);
        }
      }
      score += uniqueHits * 1.4;
      if (isLikelyReferencesOnlyPage(p.text)) {
        score -= 10;
      }
      return { page: p, score };
    })
    .sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);

  for (const entry of scored) {
    if (chosen.size >= maxPages) break;
    tryAdd(entry.page);
  }

  return Array.from(chosen.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}

export function buildExtractionPromptForPaper(input: {
  paperTitle: string;
  authorsSummary?: string;
  year?: string;
  venue?: string;
  pages: Array<{ pageNumber: number; text: string }>;
  columns: ExtractionColumn[];
  maxCharsPerPage?: number;
  strictRetry?: boolean;
  responseLanguageInstruction?: string;
}): { system: string; user: string } {
  const perPageCap = input.maxCharsPerPage ?? 6000;
  const colSpecs = input.columns
    .map((c) => `- "${c.id}" (${c.name}): ${c.instruction || c.name}`)
    .join("\n");
  const sampleColId = input.columns[0]?.id || "dataset";
  const schemaExample = JSON.stringify({
    cells: {
      [sampleColId]: {
        value: "concise factual summary",
        pageNumber: 1,
        quoteSnippet: "verbatim supporting quote",
      },
    },
  });

  const system = [
    "You are a meticulous systematic-review data extraction assistant.",
    "Extract crisp, scannable, factual entries (<= 45 words per cell: compact phrases or 1–2 short sentences, never long paragraphs) for each requested column strictly from the provided paper excerpts.",
    "For every reported cell, include the exact 1-based integer `pageNumber` (matching `--- PAGE N ---`) and a short verbatim `quoteSnippet` (<= 160 chars) copied from that page.",
    'If a field is genuinely not reported anywhere in the provided excerpts, set `value` to "Not reported" and omit `pageNumber` and `quoteSnippet`.',
    "Keep reasoning brief and return ONLY a single valid JSON object (no prose before or after, no trailing commas).",
    "Use valid JSON string escaping (double any backslash in math/LaTeX, e.g., \\\\pi_0).",
    input.responseLanguageInstruction ? input.responseLanguageInstruction : "",
    "Required JSON schema (use the exact column IDs listed in the user message):",
    schemaExample,
    input.strictRetry
      ? "IMPORTANT: Your previous attempt did not yield valid JSON. Output ONLY the compact raw JSON object starting with `{` and ending with `}` immediately."
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const pageBlocks = input.pages
    .map((p) => `--- PAGE ${p.pageNumber} ---\n${p.text.slice(0, perPageCap)}`)
    .join("\n\n");

  const user = [
    `Paper: ${input.paperTitle}`,
    input.authorsSummary ? `Authors: ${input.authorsSummary}` : "",
    input.year ? `Year: ${input.year}` : "",
    input.venue ? `Venue: ${input.venue}` : "",
    "",
    "Columns to extract (use each quoted ID verbatim as the key inside `cells`):",
    colSpecs,
    "",
    "Paper excerpts:",
    pageBlocks,
  ]
    .filter(Boolean)
    .join("\n");

  return { system, user };
}

function normalizeColumnKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
}

function isNotReportedCellText(raw: string): boolean {
  const norm = raw.trim().toLowerCase();
  return (
    !norm ||
    norm === "not reported" ||
    norm === "n/a" ||
    norm === "na" ||
    norm === "none reported" ||
    norm === "not specified" ||
    norm === "not mentioned" ||
    norm === "—" ||
    norm === "-"
  );
}

/**
 * Repairs common LLM JSON formatting glitches inside structured extraction responses:
 * - Unescaped LaTeX backslashes inside string literals (e.g. `\pi_0`, `\alpha`, `\text{...}`)
 * - Literal unescaped newlines/tabs inside JSON strings
 * - Trailing commas before `}` or `]`
 */
export function repairExtractionJson(raw: string): string {
  let out = "";
  let inString = false;
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i]!;
    if (!inString) {
      if (ch === '"') {
        inString = true;
      }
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

    if (ch === "\r") {
      i += 1;
      continue;
    }
    if (ch === "\n") {
      out += "\\n";
      i += 1;
      continue;
    }
    if (ch === "\t") {
      out += "\\t";
      i += 1;
      continue;
    }

    if (ch === "\\") {
      const next = raw[i + 1];
      if (next === undefined) {
        out += "\\\\";
        i += 1;
        continue;
      }
      // Valid JSON escape sequences: \" \\ \/ \b \f \n \r \t \uXXXX
      const isSimpleValid =
        next === '"' ||
        next === "\\" ||
        next === "/" ||
        next === "b" ||
        next === "f" ||
        next === "n" ||
        next === "r" ||
        next === "t";
      const isValidUnicode =
        next === "u" && /^[0-9a-fA-F]{4}/.test(raw.slice(i + 2, i + 6));
      // Guard against LaTeX macros that start with valid JSON escape letters (`\beta`, `\frac`, `\nabla`, `\rho`, `\tau`, `\text`, etc.)
      // without corrupting valid JSON string escapes like `\nLine` or `\tValue`.
      const looksLikeLatexWord =
        (next === "b" || next === "f" || next === "n" || next === "r" || next === "t") &&
        /^\\(?:beta|binom|bm|bf|boldsymbol|bar|begin|big|Big|frac|forall|flat|nabla|neq|ne|nu|norm|not|ni|rho|rightarrow|Rightarrow|rangle|rceil|rfloor|rm|ref|tau|text|texttt|textbf|textit|textrm|theta|Theta|times|tilde|to|top|triangle)\b/.test(
          raw.slice(i, i + 16),
        );

      if ((isSimpleValid && !looksLikeLatexWord) || isValidUnicode) {
        out += ch + next;
        i += 2;
      } else {
        // Double the backslash so LaTeX (`\pi_0`, `\beta`, `\frac`, `\text`) parses cleanly
        out += "\\\\" + next;
        i += 2;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  // Strip trailing commas before closing braces/brackets
  return out.replace(/,\s*([}\]])/g, "$1");
}

function tryParseRootObject(candidate: string): Record<string, unknown> | null {
  const attempts = [candidate, repairExtractionJson(candidate)];
  for (const text of attempts) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const root = parsed as Record<string, unknown>;
        if (root.cells && typeof root.cells === "object" && !Array.isArray(root.cells)) {
          return root.cells as Record<string, unknown>;
        }
        return root;
      }
    } catch {
      // Try next strategy
    }
  }
  return null;
}

/**
 * Rescues individually completed `"colKey": { ... }` objects from a truncated JSON response
 * when the model was cut off mid-stream before closing the outer JSON object.
 */
function recoverPartialColumnEntries(
  raw: string,
  columns: ExtractionColumn[],
): Record<string, unknown> | null {
  const repaired = repairExtractionJson(raw);
  const recovered: Record<string, unknown> = {};
  let found = 0;

  for (const col of columns) {
    const candidateKeys = Array.from(
      new Set([col.id, col.name, col.id.toLowerCase(), col.name.toLowerCase()]),
    ).filter(Boolean);
    for (const key of candidateKeys) {
      const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const keyRe = new RegExp(`"${escaped}"\\s*:\\s*\\{`, "i");
      const match = keyRe.exec(repaired);
      if (!match) continue;
      const braceStart = match.index + match[0].length - 1;
      let depth = 0;
      let inStr = false;
      let esc = false;
      let braceEnd = -1;
      for (let i = braceStart; i < repaired.length; i += 1) {
        const c = repaired[i]!;
        if (inStr) {
          if (esc) {
            esc = false;
          } else if (c === "\\") {
            esc = true;
          } else if (c === '"') {
            inStr = false;
          }
          continue;
        }
        if (c === '"') {
          inStr = true;
        } else if (c === "{") {
          depth += 1;
        } else if (c === "}") {
          depth -= 1;
          if (depth === 0) {
            braceEnd = i;
            break;
          }
        }
      }
      if (braceEnd > braceStart) {
        const slice = repaired.slice(braceStart, braceEnd + 1);
        try {
          const parsedCell = JSON.parse(slice) as unknown;
          if (parsedCell && typeof parsedCell === "object") {
            recovered[col.id] = parsedCell;
            found += 1;
            break;
          }
        } catch {
          // Skip malformed partial slice
        }
      }
    }
  }

  return found > 0 ? recovered : null;
}

export interface ParsedExtractionResponseResult {
  cells: Record<string, ExtractionCell>;
  /** True when at least one requested column was successfully parsed from structured JSON */
  parsedOk: boolean;
  /** Number of requested columns found in the model's JSON payload */
  matchedColumns: number;
  /** True when partial recovery salvaged entries from truncated JSON */
  recoveredFromPartial: boolean;
  /** True when the model produced no visible text at all */
  emptyResponse: boolean;
}

/**
 * Resilient structured JSON parser for matrix extraction responses with detailed status so
 * empty/unparseable responses are never silently misreported as `✓ Done` with all "Not reported".
 */
export function parseExtractionModelResponseDetailed(
  rawText: string,
  columns: ExtractionColumn[],
  meta: { itemKey: string; attachmentKey?: string; validPages?: ReadonlySet<number> },
): ParsedExtractionResponseResult {
  const out: Record<string, ExtractionCell> = {};
  // Strip any leaked `<think>...</think>`, `<thought>...</thought>`, or `<reasoning>...</reasoning>` blocks
  // (including unclosed trailing blocks from truncated reasoning models)
  const stripped = rawText
    .replace(/<(?:think|thought|reasoning)>[\s\S]*?<\/(?:think|thought|reasoning)>/gi, "")
    .replace(/<(?:think|thought|reasoning)>[\s\S]*$/gi, "")
    .trim();

  if (!stripped) {
    for (const col of columns) {
      out[col.id] = {
        columnId: col.id,
        value: "Not reported",
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
      };
    }
    return {
      cells: out,
      parsedOk: false,
      matchedColumns: 0,
      recoveredFromPartial: false,
      emptyResponse: true,
    };
  }

  // Extract JSON candidate from fenced ```json ... ``` or outermost `{ ... }`
  const fencedMatch = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidateJson =
    fencedMatch?.[1]?.trim() ??
    (() => {
      const first = stripped.indexOf("{");
      const last = stripped.lastIndexOf("}");
      return first !== -1 && last > first ? stripped.slice(first, last + 1) : stripped;
    })();

  let parsedObj = tryParseRootObject(candidateJson);
  let recoveredFromPartial = false;

  if (!parsedObj && fencedMatch?.[1]) {
    // Also try outermost `{ ... }` across full response in case a prose fence came first
    const first = stripped.indexOf("{");
    const last = stripped.lastIndexOf("}");
    if (first !== -1 && last > first) {
      parsedObj = tryParseRootObject(stripped.slice(first, last + 1));
    }
  }

  if (!parsedObj) {
    parsedObj = recoverPartialColumnEntries(stripped, columns);
    if (parsedObj) {
      recoveredFromPartial = true;
    }
  }

  // Build normalized lookup table so minor casing/slug drift (`Model Architecture` / `model_architecture`) still matches
  const normalizedEntries = new Map<string, unknown>();
  if (parsedObj) {
    for (const [k, v] of Object.entries(parsedObj)) {
      normalizedEntries.set(k, v);
      normalizedEntries.set(k.toLowerCase(), v);
      const norm = normalizeColumnKey(k);
      if (norm && !normalizedEntries.has(norm)) {
        normalizedEntries.set(norm, v);
      }
    }
  }

  let matchedColumns = 0;

  for (const col of columns) {
    const rawEntry =
      parsedObj?.[col.id] ??
      parsedObj?.[col.name] ??
      normalizedEntries.get(col.id.toLowerCase()) ??
      normalizedEntries.get(col.name.toLowerCase()) ??
      normalizedEntries.get(normalizeColumnKey(col.id)) ??
      normalizedEntries.get(normalizeColumnKey(col.name));

    if (typeof rawEntry === "string") {
      matchedColumns += 1;
      const val = rawEntry.trim() || "Not reported";
      out[col.id] = {
        columnId: col.id,
        value: val,
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
      };
    } else if (rawEntry && typeof rawEntry === "object" && !Array.isArray(rawEntry)) {
      matchedColumns += 1;
      const obj = rawEntry as Record<string, unknown>;
      const rawVal = obj.value ?? obj.text ?? obj.summary ?? obj.answer ?? "";
      const val =
        (Array.isArray(rawVal)
          ? rawVal.map((v) => String(v ?? "").trim()).filter(Boolean).join("; ")
          : String(rawVal ?? "").trim()) || "Not reported";
      const notReported = isNotReportedCellText(val);
      const rawPage = obj.pageNumber ?? obj.page ?? obj.page_number;
      const pageNum = typeof rawPage === "string"
        ? Number(rawPage.replace(/[^\d]/g, ""))
        : Number(rawPage);
      const roundedPage =
        !notReported && Number.isFinite(pageNum) && pageNum > 0 ? Math.round(pageNum) : undefined;
      const validPageNum =
        roundedPage !== undefined && (!meta.validPages || meta.validPages.has(roundedPage))
          ? roundedPage
          : undefined;
      const rawQuote =
        typeof obj.quoteSnippet === "string"
          ? obj.quoteSnippet
          : typeof obj.quote === "string"
            ? obj.quote
            : typeof obj.quote_snippet === "string"
              ? obj.quote_snippet
              : undefined;
      const cleanQuote =
        !notReported && rawQuote ? rawQuote.trim().replace(/^["“]+|["”]+$/g, "").trim() : undefined;

      out[col.id] = {
        columnId: col.id,
        value: val,
        pageNumber: validPageNum,
        quoteSnippet: cleanQuote || undefined,
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
      };
    } else {
      out[col.id] = {
        columnId: col.id,
        value: "Not reported",
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
      };
    }
  }

  return {
    cells: out,
    parsedOk: Boolean(parsedObj) && matchedColumns > 0,
    matchedColumns,
    recoveredFromPartial,
    emptyResponse: false,
  };
}

export function parseExtractionModelResponse(
  rawText: string,
  columns: ExtractionColumn[],
  meta: { itemKey: string; attachmentKey?: string },
): Record<string, ExtractionCell> {
  return parseExtractionModelResponseDetailed(rawText, columns, meta).cells;
}

// ============================================================================
// FR-9.2 Export Pipeline A: RFC-4180 CSV
// ============================================================================

function escapeCsvField(raw: string): string {
  const s = String(raw ?? "");
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportExtractionTableToCsv(table: ExtractionTableState): string {
  const headers = [
    "Paper",
    "Authors",
    "Year",
    "Venue",
    "DOI",
    ...table.columns.map((c) => c.name),
  ];

  const lines: string[] = [headers.map(escapeCsvField).join(",")];

  for (const row of table.rows) {
    const values = [
      row.paperTitle,
      row.authorsSummary,
      row.year ?? "",
      row.venue ?? "",
      row.doi ?? "",
      ...table.columns.map((col) => {
        const cell = row.cells[col.id];
        if (!cell) return "";
        const pageTag = cell.pageNumber ? ` [p. ${cell.pageNumber}]` : "";
        return `${cell.value}${pageTag}`;
      }),
    ];
    lines.push(values.map(escapeCsvField).join(","));
  }

  // UTF-8 BOM ensures Excel opens Unicode/CJK research titles seamlessly
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

// ============================================================================
// FR-9.2 Export Pipeline B: Native Multi-Sheet Excel `.xlsx` (OOXML)
// ============================================================================

function excelColLetter(zeroBasedCol: number): string {
  let n = zeroBasedCol + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function buildWorksheetXml(
  rows: string[][],
  colWidths: number[],
): string {
  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`,
    )
    .join("");

  const rowsXml = rows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const styleIdx = rIdx === 0 ? 1 : 2;
      const cellsXml = cells
        .map((val, cIdx) => {
          const ref = `${excelColLetter(cIdx)}${rowNum}`;
          return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join("");

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    "</worksheet>"
  );
}

/**
 * Generates a valid two-sheet Excel `.xlsx` binary (`Extraction Matrix` + `Cell Citations`) (`FR-9.2`).
 */
export function exportExtractionTableToXlsx(table: ExtractionTableState): Uint8Array {
  const matrixRows: string[][] = [
    ["Paper", "Authors", "Year", "Venue", "DOI", ...table.columns.map((c) => c.name)],
  ];
  const citationRows: string[][] = [
    ["Paper", "Column", "Extracted Value", "Page", "Supporting Quote", "Zotero Link"],
  ];

  for (const row of table.rows) {
    matrixRows.push([
      row.paperTitle,
      row.authorsSummary,
      row.year ?? "",
      row.venue ?? "",
      row.doi ?? "",
      ...table.columns.map((col) => {
        const cell = row.cells[col.id];
        if (!cell) return "";
        return cell.pageNumber ? `${cell.value} [p. ${cell.pageNumber}]` : cell.value;
      }),
    ]);

    for (const col of table.columns) {
      const cell = row.cells[col.id];
      if (!cell || (!cell.pageNumber && !cell.quoteSnippet)) continue;
      const zoteroUrl = buildZoteroCitationUrl({
        id: `${row.itemKey}-${col.id}`,
        itemKey: row.itemKey,
        attachmentKey: row.attachmentKey,
        pageNumber: cell.pageNumber ?? 1,
        pageIndex: Math.max(0, (cell.pageNumber ?? 1) - 1),
        quoteSnippet: cell.quoteSnippet ?? "",
      });
      citationRows.push([
        row.paperTitle,
        col.name,
        cell.value,
        cell.pageNumber ? String(cell.pageNumber) : "",
        cell.quoteSnippet ?? "",
        zoteroUrl,
      ]);
    }
  }

  const sheet1Xml = buildWorksheetXml(matrixRows, [
    36,
    24,
    8,
    22,
    24,
    ...table.columns.map(() => 32),
  ]);
  const sheet2Xml = buildWorksheetXml(citationRows, [32, 18, 32, 8, 48, 44]);

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/></font>' +
    "</fonts>" +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF9"/><bgColor indexed="64"/></patternFill></fill>' +
    "</fills>" +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    "</cellXfs>" +
    "</styleSheet>";

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    "<sheets>" +
    '<sheet name="Extraction Matrix" sheetId="1" r:id="rId1"/>' +
    '<sheet name="Cell Citations" sheetId="2" r:id="rId2"/>' +
    "</sheets>" +
    "</workbook>";

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    "</Types>";

  return buildZipArchive([
    { path: "[Content_Types].xml", data: contentTypesXml },
    { path: "_rels/.rels", data: rootRelsXml },
    { path: "xl/workbook.xml", data: workbookXml },
    { path: "xl/_rels/workbook.xml.rels", data: workbookRelsXml },
    { path: "xl/styles.xml", data: stylesXml },
    { path: "xl/worksheets/sheet1.xml", data: sheet1Xml },
    { path: "xl/worksheets/sheet2.xml", data: sheet2Xml },
  ]);
}

// ============================================================================
// FR-9.2 Export Pipeline C: Structured Markdown Synthesis Draft
// ============================================================================

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function exportExtractionTableToMarkdown(table: ExtractionTableState): {
  markdown: string;
  citations: CitationAnchor[];
} {
  const citations: CitationAnchor[] = [];
  const lines: string[] = [
    `# ${table.title}`,
    "",
    `- **Source:** ${table.sourceLabel}`,
    `- **Papers:** ${table.rows.length}`,
    `- **Generated:** ${new Date(table.updatedAt).toISOString().slice(0, 10)}`,
    "",
    "## Comparison Matrix",
    "",
  ];

  const headerCols = ["Paper", ...table.columns.map((c) => c.name)];
  lines.push(`| ${headerCols.map(escapeMdCell).join(" | ")} |`);
  lines.push(`| ${headerCols.map(() => "---").join(" | ")} |`);

  for (const row of table.rows) {
    const paperCell = `${row.paperTitle}${row.year ? ` (${row.year})` : ""}`;
    const cells = table.columns.map((col) => {
      const cell = row.cells[col.id];
      if (!cell) return "—";
      if (cell.pageNumber || cell.quoteSnippet) {
        const citIdx = citations.length + 1;
        citations.push({
          id: String(citIdx),
          itemKey: row.itemKey,
          attachmentKey: row.attachmentKey,
          pageNumber: cell.pageNumber ?? 1,
          pageIndex: Math.max(0, (cell.pageNumber ?? 1) - 1),
          quoteSnippet: cell.quoteSnippet ?? cell.value,
          paperTitle: row.paperTitle,
          label: `[${citIdx}]`,
        });
        const pageSuffix = cell.pageNumber ? ` (p. ${cell.pageNumber})` : "";
        return `${escapeMdCell(cell.value)}${pageSuffix} [${citIdx}]`;
      }
      return escapeMdCell(cell.value);
    });
    lines.push(`| ${[escapeMdCell(paperCell), ...cells].join(" | ")} |`);
  }

  if (citations.length > 0) {
    lines.push("", "## Evidence & Citations", "");
    citations.forEach((cit, idx) => {
      const href = buildZoteroCitationUrl(cit);
      lines.push(
        `${idx + 1}. **[${cit.paperTitle ?? cit.itemKey}, p. ${cit.pageNumber}](${href})** — “${cit.quoteSnippet}”`,
      );
    });
  }

  return { markdown: lines.join("\n") + "\n", citations };
}

// ============================================================================
// FR-9.2 Export Pipeline D: Citation-Aware Word `.docx` (WordprocessingML OOXML)
// ============================================================================

interface DocxRelCollector {
  nextId: number;
  rels: Array<{ id: string; target: string }>;
  addExternalLink: (url: string) => string;
}

function createRelCollector(): DocxRelCollector {
  const rels: Array<{ id: string; target: string }> = [];
  let nextId = 2; // rId1 reserved for styles.xml
  return {
    get nextId() {
      return nextId;
    },
    rels,
    addExternalLink(url: string) {
      const existing = rels.find((r) => r.target === url);
      if (existing) return existing.id;
      const id = `rId${nextId++}`;
      rels.push({ id, target: url });
      return id;
    },
  };
}

function renderRunXml(
  text: string,
  opts?: { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; linkStyle?: boolean },
): string {
  const rPr: string[] = [];
  if (opts?.bold) rPr.push("<w:b/>");
  if (opts?.italic) rPr.push("<w:i/>");
  if (opts?.strike) rPr.push("<w:strike/>");
  if (opts?.code) {
    rPr.push('<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>');
    rPr.push('<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>');
  }
  if (opts?.linkStyle) {
    rPr.push('<w:color w:val="1D4ED8"/>');
    rPr.push('<w:u w:val="single"/>');
  }
  const rPrXml = rPr.length > 0 ? `<w:rPr>${rPr.join("")}</w:rPr>` : "";
  return `<w:r>${rPrXml}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function renderInlineNodesToDocxRuns(
  nodes: MarkdownInlineNode[],
  rels: DocxRelCollector,
  inherit: { bold?: boolean; italic?: boolean; strike?: boolean } = {},
): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return renderRunXml(node.value, inherit);
        case "br":
          return "<w:r><w:br/></w:r>";
        case "strong":
          return renderInlineNodesToDocxRuns(node.children, rels, { ...inherit, bold: true });
        case "em":
          return renderInlineNodesToDocxRuns(node.children, rels, { ...inherit, italic: true });
        case "del":
          return renderInlineNodesToDocxRuns(node.children, rels, { ...inherit, strike: true });
        case "code":
          return renderRunXml(node.value, { ...inherit, code: true });
        case "math_inline":
          return renderRunXml(`$${node.latex}$`, { ...inherit, italic: true });
        case "link": {
          if (/^(https?:\/\/|zotero:\/\/|mailto:)/i.test(node.href)) {
            const rid = rels.addExternalLink(node.href);
            return `<w:hyperlink r:id="${rid}">${renderRunXml(node.label, { ...inherit, linkStyle: true })}</w:hyperlink>`;
          }
          return renderRunXml(node.label, inherit);
        }
        case "image":
          return renderRunXml(`[Figure: ${node.alt || "Embedded image"}]`, { italic: true });
        case "citation": {
          if (node.citation) {
            const href = buildZoteroCitationUrl(node.citation);
            const rid = rels.addExternalLink(href);
            const display = node.label.startsWith("[") ? node.label : `[${node.label}]`;
            return `<w:hyperlink r:id="${rid}">${renderRunXml(display, { ...inherit, bold: true, linkStyle: true })}</w:hyperlink>`;
          }
          return renderRunXml(node.label, { ...inherit, bold: true });
        }
      }
    })
    .join("");
}

function renderBlocksToDocxXml(blocks: MarkdownBlockNode[], rels: DocxRelCollector): string {
  const parts: string[] = [];

  for (const block of blocks) {
    switch (block.type) {
      case "heading": {
        const level = Math.min(3, Math.max(1, block.level));
        const runs = renderInlineNodesToDocxRuns(block.children, rels, { bold: true });
        parts.push(`<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>${runs}</w:p>`);
        break;
      }
      case "paragraph": {
        const runs = renderInlineNodesToDocxRuns(block.children, rels);
        parts.push(`<w:p>${runs}</w:p>`);
        break;
      }
      case "math_block": {
        parts.push(
          `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${renderRunXml(`$$${block.latex}$$`, { italic: true })}</w:p>`,
        );
        break;
      }
      case "code": {
        const lines = block.code.split("\n");
        const runs = lines
          .map((line, i) => (i > 0 ? `<w:r><w:br/></w:r>` : "") + renderRunXml(line, { code: true }))
          .join("");
        parts.push(`<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:pPr>${runs}</w:p>`);
        break;
      }
      case "blockquote": {
        const inner = renderBlocksToDocxXml(block.blocks, rels);
        parts.push(inner);
        break;
      }
      case "list": {
        block.items.forEach((item, idx) => {
          const bullet = block.ordered
            ? `${idx + 1}. `
            : typeof item.checked === "boolean"
              ? item.checked
                ? "☑ "
                : "☐ "
              : "• ";
          const runs =
            renderRunXml(bullet, { bold: true }) + renderInlineNodesToDocxRuns(item.children, rels);
          parts.push(`<w:p><w:pPr><w:ind w:left="360"/></w:pPr>${runs}</w:p>`);
        });
        break;
      }
      case "table": {
        const borderXml =
          '<w:tblBorders>' +
          '<w:top w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:left w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:right w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/>' +
          '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/>' +
          "</w:tblBorders>";

        const headerCells = block.headers
          .map(
            (cellNodes) =>
              `<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="E8EEF9"/></w:tcPr><w:p>${renderInlineNodesToDocxRuns(
                cellNodes,
                rels,
                { bold: true },
              )}</w:p></w:tc>`,
          )
          .join("");
        const bodyRows = block.rows
          .map(
            (row) =>
              `<w:tr>${row
                .map(
                  (cellNodes) =>
                    `<w:tc><w:p>${renderInlineNodesToDocxRuns(cellNodes, rels)}</w:p></w:tc>`,
                )
                .join("")}</w:tr>`,
          )
          .join("");

        parts.push(
          `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borderXml}</w:tblPr><w:tr>${headerCells}</w:tr>${bodyRows}</w:tbl>`,
        );
        break;
      }
      case "hr": {
        parts.push(
          '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D1D5DB"/></w:pBdr></w:pPr></w:p>',
        );
        break;
      }
    }
  }

  return parts.join("");
}

/**
 * Generates a valid, citation-aware Microsoft Word `.docx` binary from Markdown + CitationAnchors (`FR-9.2`).
 */
export function exportLiteratureReviewToDocx(
  markdown: string,
  options?: { title?: string; citations?: CitationAnchor[] },
): Uint8Array {
  const citations = options?.citations ?? [];
  const blocks = parseMarkdownBlocks(markdown, citations);
  const rels = createRelCollector();

  const bodyParts: string[] = [];
  const trimmedTitle = options?.title?.trim();
  const startsWithHeading = blocks[0]?.type === "heading";
  if (trimmedTitle && !startsWithHeading) {
    bodyParts.push(
      `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${renderRunXml(trimmedTitle, { bold: true })}</w:p>`,
    );
  }

  bodyParts.push(renderBlocksToDocxXml(blocks, rels));

  if (citations.length > 0 && !/##\s+(?:References|Evidence & Citations)/i.test(markdown)) {
    bodyParts.push(
      `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>${renderRunXml("References", { bold: true })}</w:p>`,
    );
    citations.forEach((cit, idx) => {
      const href = buildZoteroCitationUrl(cit);
      const rid = rels.addExternalLink(href);
      const label = `${idx + 1}. ${cit.paperTitle ?? `Item ${cit.itemKey}`}, p. ${cit.pageNumber}`;
      const quote = cit.quoteSnippet ? ` — “${cit.quoteSnippet.slice(0, 220)}”` : "";
      bodyParts.push(
        `<w:p><w:hyperlink r:id="${rid}">${renderRunXml(label, { bold: true, linkStyle: true })}</w:hyperlink>${renderRunXml(quote)}</w:p>`,
      );
    });
  }

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<w:body>${bodyParts.join("")}<w:sectPr/></w:body>` +
    "</w:document>";

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="111827"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1F2937"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/><w:color w:val="374151"/></w:rPr></w:style>' +
    "</w:styles>";

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    rels.rels
      .map(
        (rel) =>
          `<Relationship Id="${rel.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(rel.target)}" TargetMode="External"/>`,
      )
      .join("") +
    "</Relationships>";

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    "</Relationships>";

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    "</Types>";

  return buildZipArchive([
    { path: "[Content_Types].xml", data: contentTypesXml },
    { path: "_rels/.rels", data: rootRelsXml },
    { path: "word/document.xml", data: documentXml },
    { path: "word/_rels/document.xml.rels", data: docRelsXml },
    { path: "word/styles.xml", data: stylesXml },
  ]);
}
