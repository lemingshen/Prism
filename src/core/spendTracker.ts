/**
 * Local Usage & Estimated Spend Tracker Engine (Epic 14: FR-14.1, NFR-6 & NFR-9).
 *
 * - Records strictly lightweight numerical token & cost ledger entries (NEVER stores
 *   prompt text, paper content, citations, or API credentials).
 * - Computes prompt-cache dollar savings alongside provider-accurate cache-adjusted cost.
 * - Aggregates Today, Last 7 Days, and This Month totals + per-provider/model breakdowns
 *   and evaluates the optional Monthly Soft Spend Alert threshold.
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 */

import { estimateUsageCostUsd, type UsageCacheBreakdown } from "./providers/catalog";
import type {
  ModelCapabilities,
  SpendDashboardSnapshot,
  SpendPeriodKey,
  SpendPeriodSummary,
  SpendProviderBreakdown,
  UsageLedgerData,
  UsageLedgerEntry,
  UsageLedgerKind,
} from "./types";

export const USAGE_LEDGER_SCHEMA_VERSION = 1;
export const MAX_USAGE_LEDGER_ENTRIES = 5_000;
export const MAX_MONTHLY_SPEND_ALERT_USD = 100_000;

const VALID_KINDS = new Set<UsageLedgerKind>(["chat", "compaction", "extraction", "embedding"]);

function nonNegInt(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

function nonNegUsd(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Number(n.toFixed(6));
}

function sanitizeLabel(raw: unknown, fallback: string, maxLen = 100): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.replace(/[\r\n\t]+/g, " ").trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

export function clampMonthlySpendAlertUsd(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  const n = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Number(Math.min(MAX_MONTHLY_SPEND_ALERT_USD, n).toFixed(2));
}

export function createEmptyUsageLedger(now = Date.now()): UsageLedgerData {
  return {
    schemaVersion: USAGE_LEDGER_SCHEMA_VERSION,
    updatedAt: now,
    entries: [],
  };
}

/**
 * Strictly sanitizes a single usage ledger entry, discarding any unexpected fields so
 * prompt text, paper content, or secrets can never be persisted (NFR-6).
 */
export function sanitizeUsageLedgerEntry(raw: unknown): UsageLedgerEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const ts = typeof obj.timestamp === "number" && Number.isFinite(obj.timestamp) ? obj.timestamp : 0;
  if (ts <= 0) return null;

  const inputTokens = nonNegInt(obj.inputTokens);
  const outputTokens = nonNegInt(obj.outputTokens);
  const cacheReadTokens = nonNegInt(obj.cacheReadTokens);
  const cacheWriteTokens = nonNegInt(obj.cacheWriteTokens);
  const estimatedCostUsd = nonNegUsd(obj.estimatedCostUsd);
  const cacheSavingsUsd = nonNegUsd(obj.cacheSavingsUsd);

  if (inputTokens === 0 && outputTokens === 0 && estimatedCostUsd === 0) {
    return null;
  }

  const kind: UsageLedgerKind = VALID_KINDS.has(obj.kind as UsageLedgerKind)
    ? (obj.kind as UsageLedgerKind)
    : "chat";

  const entry: UsageLedgerEntry = {
    id: sanitizeLabel(obj.id, `u-${ts}`, 64),
    timestamp: Math.round(ts),
    providerId: sanitizeLabel(obj.providerId, "unknown", 80),
    providerName: sanitizeLabel(obj.providerName, "Provider", 80),
    model: sanitizeLabel(obj.model, "unknown", 120),
    inputTokens,
    outputTokens,
    estimatedCostUsd,
    kind,
  };

  if (cacheReadTokens > 0) entry.cacheReadTokens = cacheReadTokens;
  if (cacheWriteTokens > 0) entry.cacheWriteTokens = cacheWriteTokens;
  if (cacheSavingsUsd > 0) entry.cacheSavingsUsd = cacheSavingsUsd;

  return entry;
}

/**
 * Parses a persisted usage ledger JSON value with strict backward compatibility & field stripping.
 */
export function parseUsageLedger(raw: unknown): UsageLedgerData {
  if (!raw || typeof raw !== "object") {
    return createEmptyUsageLedger();
  }
  const obj = raw as Record<string, unknown>;
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
  const entries: UsageLedgerEntry[] = [];
  for (const item of rawEntries) {
    const clean = sanitizeUsageLedgerEntry(item);
    if (clean) entries.push(clean);
  }
  const trimmed =
    entries.length > MAX_USAGE_LEDGER_ENTRIES
      ? entries.slice(entries.length - MAX_USAGE_LEDGER_ENTRIES)
      : entries;

  return {
    schemaVersion: USAGE_LEDGER_SCHEMA_VERSION,
    updatedAt:
      typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
        ? Math.round(obj.updatedAt)
        : Date.now(),
    entries: trimmed,
  };
}

/**
 * Calculates the exact USD saved via provider-native prompt/context caching by comparing
 * full uncached input billing against the cache-adjusted cost (`FR-10.4` & `FR-14.1`).
 */
export function calculateCacheSavingsUsd(
  caps: ModelCapabilities,
  inputTokens: number,
  outputTokens: number,
  cacheUsage?: UsageCacheBreakdown,
): number {
  const cacheRead = Math.max(0, cacheUsage?.cacheReadTokens ?? 0);
  if (cacheRead <= 0) return 0;
  const uncachedCost = estimateUsageCostUsd(caps, inputTokens, outputTokens);
  const actualCost = estimateUsageCostUsd(caps, inputTokens, outputTokens, cacheUsage);
  if (typeof uncachedCost !== "number" || typeof actualCost !== "number") {
    return 0;
  }
  const saved = uncachedCost - actualCost;
  return saved > 0 ? Number(saved.toFixed(6)) : 0;
}

export interface BuildUsageLedgerEntryInput {
  id?: string;
  timestamp?: number;
  providerId: string;
  providerName: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimatedCostUsd?: number;
  cacheSavingsUsd?: number;
  kind?: UsageLedgerKind;
  /** Optional capability pricing used to compute cost & cache savings when not precomputed */
  capabilities?: ModelCapabilities;
  cacheBreakdown?: UsageCacheBreakdown;
}

/**
 * Builds a strictly secret-free, content-free `UsageLedgerEntry` from turn telemetry.
 */
export function buildUsageLedgerEntry(input: BuildUsageLedgerEntryInput): UsageLedgerEntry | null {
  const ts =
    typeof input.timestamp === "number" && Number.isFinite(input.timestamp) && input.timestamp > 0
      ? Math.round(input.timestamp)
      : Date.now();
  const inTok = nonNegInt(input.inputTokens);
  const outTok = nonNegInt(input.outputTokens);
  const cacheRead = nonNegInt(input.cacheReadTokens);
  const cacheWrite = nonNegInt(input.cacheWriteTokens);

  let estimatedCostUsd =
    typeof input.estimatedCostUsd === "number" && Number.isFinite(input.estimatedCostUsd)
      ? nonNegUsd(input.estimatedCostUsd)
      : 0;
  let cacheSavingsUsd =
    typeof input.cacheSavingsUsd === "number" && Number.isFinite(input.cacheSavingsUsd)
      ? nonNegUsd(input.cacheSavingsUsd)
      : 0;

  if (input.capabilities) {
    const breakdown: UsageCacheBreakdown = {
      ...input.cacheBreakdown,
      model: input.cacheBreakdown?.model ?? input.model,
      cacheReadTokens: cacheRead || input.cacheBreakdown?.cacheReadTokens,
      cacheWriteTokens: cacheWrite || input.cacheBreakdown?.cacheWriteTokens,
    };
    if (input.estimatedCostUsd === undefined) {
      estimatedCostUsd =
        estimateUsageCostUsd(input.capabilities, inTok, outTok, breakdown) ?? 0;
    }
    if (input.cacheSavingsUsd === undefined) {
      cacheSavingsUsd = calculateCacheSavingsUsd(input.capabilities, inTok, outTok, breakdown);
    }
  }

  return sanitizeUsageLedgerEntry({
    id: input.id || `u-${ts}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: ts,
    providerId: input.providerId,
    providerName: input.providerName,
    model: input.model,
    inputTokens: inTok,
    outputTokens: outTok,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    estimatedCostUsd,
    cacheSavingsUsd,
    kind: input.kind ?? "chat",
  });
}

export function appendUsageLedgerEntry(
  ledger: UsageLedgerData,
  entry: UsageLedgerEntry,
  maxEntries = MAX_USAGE_LEDGER_ENTRIES,
): UsageLedgerData {
  const limit = Math.max(1, Math.round(maxEntries));
  const nextEntries = [...ledger.entries, entry];
  const trimmed =
    nextEntries.length > limit ? nextEntries.slice(nextEntries.length - limit) : nextEntries;
  return {
    schemaVersion: USAGE_LEDGER_SCHEMA_VERSION,
    updatedAt: Math.max(ledger.updatedAt, entry.timestamp),
    entries: trimmed,
  };
}

function summarizePeriod(
  period: SpendPeriodKey,
  entries: UsageLedgerEntry[],
  windowStartMs: number,
  windowEndMs: number,
): SpendPeriodSummary {
  let requests = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let estimatedCostUsd = 0;
  let cacheSavingsUsd = 0;

  const grouped = new Map<string, SpendProviderBreakdown>();

  for (const e of entries) {
    if (e.timestamp < windowStartMs || e.timestamp > windowEndMs) continue;
    requests += 1;
    inputTokens += e.inputTokens;
    outputTokens += e.outputTokens;
    cacheReadTokens += e.cacheReadTokens ?? 0;
    cacheWriteTokens += e.cacheWriteTokens ?? 0;
    estimatedCostUsd += e.estimatedCostUsd;
    cacheSavingsUsd += e.cacheSavingsUsd ?? 0;

    const key = `${e.providerId}::${e.model}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.requests += 1;
      existing.inputTokens += e.inputTokens;
      existing.outputTokens += e.outputTokens;
      existing.cacheReadTokens += e.cacheReadTokens ?? 0;
      existing.cacheWriteTokens += e.cacheWriteTokens ?? 0;
      existing.estimatedCostUsd = Number((existing.estimatedCostUsd + e.estimatedCostUsd).toFixed(6));
      existing.cacheSavingsUsd = Number(
        (existing.cacheSavingsUsd + (e.cacheSavingsUsd ?? 0)).toFixed(6),
      );
      if (e.providerName) existing.providerName = e.providerName;
    } else {
      grouped.set(key, {
        providerId: e.providerId,
        providerName: e.providerName,
        model: e.model,
        requests: 1,
        inputTokens: e.inputTokens,
        outputTokens: e.outputTokens,
        cacheReadTokens: e.cacheReadTokens ?? 0,
        cacheWriteTokens: e.cacheWriteTokens ?? 0,
        estimatedCostUsd: Number(e.estimatedCostUsd.toFixed(6)),
        cacheSavingsUsd: Number((e.cacheSavingsUsd ?? 0).toFixed(6)),
      });
    }
  }

  const byModel = Array.from(grouped.values()).sort((a, b) => {
    if (b.estimatedCostUsd !== a.estimatedCostUsd) {
      return b.estimatedCostUsd - a.estimatedCostUsd;
    }
    if (b.requests !== a.requests) {
      return b.requests - a.requests;
    }
    return a.model.localeCompare(b.model);
  });

  return {
    period,
    requests,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    cacheSavingsUsd: Number(cacheSavingsUsd.toFixed(6)),
    byModel,
  };
}

/**
 * Aggregates Today (local midnight), Last 7 Days (rolling 7×24h), and This Month
 * (1st of local month) usage summaries + monthly soft spend alert trigger state (`FR-14.1`).
 */
export function summarizeUsageLedger(
  ledger: UsageLedgerData,
  options?: { now?: Date; monthlyAlertUsd?: number },
): SpendDashboardSnapshot {
  const nowDate = options?.now ?? new Date();
  const nowMs = nowDate.getTime();

  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
    0,
    0,
    0,
    0,
  ).getTime();

  const startOfLast7Days = nowMs - 7 * 24 * 60 * 60 * 1000;

  const startOfMonth = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    1,
    0,
    0,
    0,
    0,
  ).getTime();

  const today = summarizePeriod("today", ledger.entries, startOfToday, nowMs);
  const week = summarizePeriod("week", ledger.entries, startOfLast7Days, nowMs);
  const month = summarizePeriod("month", ledger.entries, startOfMonth, nowMs);

  const monthlyAlertUsd = clampMonthlySpendAlertUsd(options?.monthlyAlertUsd ?? 0);
  const alertTriggered = monthlyAlertUsd > 0 && month.estimatedCostUsd >= monthlyAlertUsd;

  return {
    today,
    week,
    month,
    totalEntries: ledger.entries.length,
    monthlyAlertUsd,
    alertTriggered,
    updatedAt: ledger.updatedAt,
  };
}

/**
 * Formats a USD amount cleanly for dashboard KPIs and banners (e.g., `$0.00`, `$0.014`, `$12.45`).
 */
export function formatSpendUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}
