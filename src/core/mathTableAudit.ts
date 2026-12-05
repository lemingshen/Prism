/**
 * Pure TypeScript "Math & Table Audit" + One-Click Toy Reproduction Lab (`.ipynb`) engine
 * (Epic 27: `FR-27.1`, `FR-27.2`, `FR-27.3`).
 *
 * - Deterministic local arithmetic, table-average, percentage-delta (relative vs. absolute),
 *   sample-split sum, and proportion/rate verifiers (`FR-27.1`) — zero LLM arithmetic trust required.
 * - Strictly schema-compliant Jupyter Notebook v4 (`nbformat: 4`, `nbformat_minor: 5`) serializer,
 *   validator, and percent-format `.py` script exporter (`FR-27.2`).
 * - Page-grounded citation matching via Prism's `matchQuoteToTextLayerSpans` (`FR-4.3`).
 * - Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import { matchQuoteToTextSpans, type TextLayerSpan } from "./pdfHighlightMatch";
import type {
  CitationAnchor,
  JupyterNotebookCell,
  JupyterNotebookOutput,
  JupyterNotebookV4,
  LlmChatMessage,
  MathAuditCheckCategory,
  MathAuditCheckItem,
  MathAuditCheckStatus,
  MathAuditVerificationSource,
  MathTableAuditReport,
  ToyReproCellSpec,
  ToyReproNotebookPayload,
} from "./types";
import { createUuid } from "./uiHelpers";

export interface MathAuditPageTextInput {
  pageNumber: number;
  text: string;
  sectionTitle?: string;
}

export type StructuredMathAssertion =
  | {
      kind: "column_average";
      id?: string;
      title?: string;
      tableLabel?: string;
      columnLabel?: string;
      values: number[];
      reportedAverage: number;
      tolerance?: number;
      pageNumber?: number;
      quoteSnippet?: string;
    }
  | {
      kind: "percentage_delta";
      id?: string;
      title?: string;
      tableLabel?: string;
      metricLabel?: string;
      baseline: number;
      proposed: number;
      reportedDelta: number;
      mode?: "relative" | "absolute" | "auto";
      tolerance?: number;
      pageNumber?: number;
      quoteSnippet?: string;
    }
  | {
      kind: "sample_sum";
      id?: string;
      title?: string;
      tableLabel?: string;
      splits: Array<{ label: string; count: number }>;
      reportedTotal: number;
      tolerance?: number;
      pageNumber?: number;
      quoteSnippet?: string;
    }
  | {
      kind: "proportion_rate";
      id?: string;
      title?: string;
      tableLabel?: string;
      metricLabel?: string;
      numerator: number;
      denominator: number;
      reportedRate: number;
      isPercent?: boolean;
      tolerance?: number;
      pageNumber?: number;
      quoteSnippet?: string;
    }
  | {
      kind: "f1_score";
      id?: string;
      title?: string;
      tableLabel?: string;
      metricLabel?: string;
      precision: number;
      recall: number;
      reportedF1: number;
      tolerance?: number;
      pageNumber?: number;
      quoteSnippet?: string;
    };

export interface NotebookValidationResult {
  valid: boolean;
  errors: string[];
  cellCount: number;
  markdownCount: number;
  codeCount: number;
}

/* ==========================================================================
 * Number Formatting & Deterministic Precision Helpers
 * ========================================================================== */

function countDecimalPlaces(n: number): number {
  if (!Number.isFinite(n)) return 2;
  const s = String(n).toLowerCase();
  if (s.includes("e-")) {
    const [, exp] = s.split("e-");
    return Math.min(6, Number(exp) || 2);
  }
  const dot = s.indexOf(".");
  if (dot < 0) return 0;
  return Math.min(6, s.length - dot - 1);
}

function inferRoundingTolerance(reported: number, explicitTolerance?: number, minFloor = 0.005): number {
  if (typeof explicitTolerance === "number" && Number.isFinite(explicitTolerance) && explicitTolerance >= 0) {
    return explicitTolerance;
  }
  const decimals = countDecimalPlaces(reported);
  const halfUlp = 0.5 * Math.pow(10, -decimals);
  return Math.max(minFloor, halfUlp + 1e-6);
}

function formatNum(n: number, maxDecimals = 2): string {
  if (!Number.isFinite(n)) return "NaN";
  if (Number.isInteger(n)) return String(n);
  const fixed = n.toFixed(maxDecimals);
  return fixed.replace(/\.?0+$/, "");
}

function formatSigned(n: number, suffix = "", maxDecimals = 2): string {
  const prefix = n > 0 ? "+" : "";
  return `${prefix}${formatNum(n, maxDecimals)}${suffix}`;
}

function cleanShortString(v: unknown, maxLen = 400): string {
  if (typeof v !== "string") return "";
  const trimmed = v.replace(/\r\n/g, "\n").trim();
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1).trimEnd()}…` : trimmed;
}

function finiteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const cleaned = v
      .replace(/[\u2212\u2012\u2013\u2014]/g, "-")
      .replace(/[,%\s]/g, "")
      .replace(/^\+/, "");
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/* ==========================================================================
 * FR-27.1: Deterministic Local Arithmetic & Table Verifiers
 * ========================================================================== */

/**
 * Verifies a reported table column or row arithmetic mean against individual cell values.
 */
export function verifyTableColumnAverage(input: {
  id?: string;
  title?: string;
  tableLabel?: string;
  columnLabel?: string;
  values: number[];
  reportedAverage: number;
  tolerance?: number;
  pageNumber?: number;
  quoteSnippet?: string;
}): MathAuditCheckItem {
  const validValues = input.values.filter((v) => typeof v === "number" && Number.isFinite(v));
  const id = input.id?.trim() || `chk-avg-${createUuid().slice(0, 8)}`;
  const labelPrefix = [input.tableLabel, input.columnLabel].filter(Boolean).join(" — ");
  const title =
    input.title?.trim() ||
    (labelPrefix ? `${labelPrefix} average` : `Table column average (${validValues.length} values)`);

  if (validValues.length === 0) {
    return {
      id,
      title,
      category: "column_average",
      status: "warning",
      tableLabel: input.tableLabel,
      reportedValue: formatNum(input.reportedAverage, 3),
      explanation: "No finite numeric row values were supplied to verify this average.",
      verificationSource: "deterministic",
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
    };
  }

  const sum = validValues.reduce((acc, v) => acc + v, 0);
  const expected = sum / validValues.length;
  const diff = Math.abs(expected - input.reportedAverage);
  const tol = inferRoundingTolerance(input.reportedAverage, input.tolerance, 0.05);
  const warnTol = tol * 2.0;

  let status: MathAuditCheckStatus;
  if (diff <= tol) {
    status = "pass";
  } else if (diff <= warnTol) {
    status = "warning";
  } else {
    status = "discrepancy";
  }

  const dec = Math.max(2, countDecimalPlaces(input.reportedAverage));
  const reportedStr = formatNum(input.reportedAverage, dec);
  const expectedStr = formatNum(expected, dec);
  const signedDiff = input.reportedAverage - expected;
  const formula = `mean([${validValues.map((v) => formatNum(v, 3)).join(", ")}]) = ${formatNum(sum, 4)} / ${validValues.length} = ${formatNum(expected, 4)}`;

  const explanation =
    status === "pass"
      ? `${labelPrefix || "Column"} average matches across ${validValues.length} rows within ±${formatNum(tol, 3)} rounding (reported ${reportedStr}, computed ${expectedStr}).`
      : status === "warning"
        ? `${labelPrefix || "Column"} average differs slightly beyond standard rounding (reported ${reportedStr} vs. computed ${expectedStr}, Δ = ${formatSigned(signedDiff, "", 3)} across ${validValues.length} rows).`
        : `${labelPrefix || "Column"} reports average ${reportedStr}, but the exact mean of the ${validValues.length} listed values is ${expectedStr} (discrepancy ${formatSigned(signedDiff, "", 3)}).`;

  return {
    id,
    title,
    category: "column_average",
    status,
    tableLabel: input.tableLabel,
    reportedValue: reportedStr,
    expectedValue: expectedStr,
    deltaSummary:
      status === "pass"
        ? `Within ±${formatNum(tol, 3)} rounding`
        : `Δ ${formatSigned(signedDiff, "", 3)} (reported ${reportedStr} vs. expected ${expectedStr})`,
    formula,
    explanation,
    verificationSource: "deterministic",
    pageNumber: input.pageNumber,
    quoteSnippet: input.quoteSnippet,
    verified: false,
  };
}

/**
 * Verifies a reported relative percentage gain or absolute point gain between baseline and proposed scores.
 * Explicitly catches the common academic pitfall of conflating relative `%` gain with absolute point delta
 * (e.g., claiming `+4.2%` relative gain on `71.2 -> 73.5`, where actual relative gain is `+3.23%` and
 * absolute gain is `+2.3 pts`).
 */
export function verifyPercentageDelta(input: {
  id?: string;
  title?: string;
  tableLabel?: string;
  metricLabel?: string;
  baseline: number;
  proposed: number;
  reportedDelta: number;
  mode?: "relative" | "absolute" | "auto";
  tolerance?: number;
  pageNumber?: number;
  quoteSnippet?: string;
}): MathAuditCheckItem {
  const id = input.id?.trim() || `chk-pct-${createUuid().slice(0, 8)}`;
  const mode = input.mode ?? "relative";
  const labelPrefix = [input.tableLabel, input.metricLabel].filter(Boolean).join(" — ");
  const title =
    input.title?.trim() ||
    (labelPrefix
      ? `${labelPrefix} (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)})`
      : `Percentage delta (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)})`);

  if (!Number.isFinite(input.baseline) || !Number.isFinite(input.proposed) || !Number.isFinite(input.reportedDelta)) {
    return {
      id,
      title,
      category: "percentage_delta",
      status: "warning",
      tableLabel: input.tableLabel,
      explanation: "Non-finite numeric inputs prevented percentage delta verification.",
      verificationSource: "deterministic",
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
    };
  }

  const absDelta = input.proposed - input.baseline;
  const hasRelative = Math.abs(input.baseline) > 1e-12;
  const relPct = hasRelative ? (absDelta / Math.abs(input.baseline)) * 100 : Number.NaN;
  const tol = inferRoundingTolerance(input.reportedDelta, input.tolerance, 0.15);

  if (mode === "absolute") {
    const diff = Math.abs(input.reportedDelta - absDelta);
    const status: MathAuditCheckStatus =
      diff <= tol ? "pass" : diff <= tol * 2 ? "warning" : "discrepancy";
    const relNote = hasRelative ? ` (relative ${formatSigned(relPct, "%", 2)})` : "";
    return {
      id,
      title,
      category: "percentage_delta",
      status,
      tableLabel: input.tableLabel,
      reportedValue: `${formatSigned(input.reportedDelta, " pts", 2)}`,
      expectedValue: `${formatSigned(absDelta, " pts", 2)}`,
      deltaSummary:
        status === "pass"
          ? `Exact absolute delta matches (${formatSigned(absDelta, " pts", 2)})`
          : `Claimed ${formatSigned(input.reportedDelta, " pts", 2)} vs. actual ${formatSigned(absDelta, " pts", 2)}${relNote}`,
      formula: `${formatNum(input.proposed, 3)} - ${formatNum(input.baseline, 3)} = ${formatSigned(absDelta, "", 3)}`,
      explanation:
        status === "pass"
          ? `${labelPrefix || "Metric"} absolute change (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)}) matches ${formatSigned(absDelta, " pts", 2)}${relNote}.`
          : `${labelPrefix || "Metric"} claims ${formatSigned(input.reportedDelta, " pts", 2)} change (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)}), but actual absolute difference is ${formatSigned(absDelta, " pts", 2)}${relNote}.`,
      verificationSource: "deterministic",
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
    };
  }

  if (!hasRelative) {
    return {
      id,
      title,
      category: "percentage_delta",
      status: "warning",
      tableLabel: input.tableLabel,
      reportedValue: `${formatSigned(input.reportedDelta, "%", 2)}`,
      expectedValue: `${formatSigned(absDelta, " pts", 2)}`,
      explanation: "Baseline is 0, so a relative percentage gain is undefined (division by zero).",
      verificationSource: "deterministic",
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
    };
  }

  const relDiff = Math.abs(input.reportedDelta - relPct);
  const absDiff = Math.abs(input.reportedDelta - absDelta);
  // Papers often express lower-is-better reductions as a positive magnitude (e.g., "20% error reduction" for 12.5 -> 10.0)
  const isUnsignedReductionMatch =
    relPct < 0 && input.reportedDelta > 0 && Math.abs(input.reportedDelta - Math.abs(relPct)) <= tol;

  if (mode === "auto") {
    if (relDiff <= tol || isUnsignedReductionMatch) {
      return {
        id,
        title,
        category: "percentage_delta",
        status: "pass",
        tableLabel: input.tableLabel,
        reportedValue: isUnsignedReductionMatch
          ? `${formatNum(input.reportedDelta, 2)}% reduction`
          : `${formatSigned(input.reportedDelta, "%", 2)}`,
        expectedValue: `${formatSigned(relPct, "%", 2)}`,
        deltaSummary: `Matches relative change (${formatSigned(relPct, "%", 2)}; absolute ${formatSigned(absDelta, " pts", 2)})`,
        formula: `(${formatNum(input.proposed, 3)} - ${formatNum(input.baseline, 3)}) / ${formatNum(Math.abs(input.baseline), 3)} × 100 = ${formatSigned(relPct, "%", 2)}`,
        explanation: `${labelPrefix || "Metric"} (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)}) matches relative change ${formatSigned(relPct, "%", 2)} within ±${formatNum(tol, 2)}%.`,
        verificationSource: "deterministic",
        pageNumber: input.pageNumber,
        quoteSnippet: input.quoteSnippet,
        verified: false,
      };
    }
    if (absDiff <= tol) {
      return {
        id,
        title,
        category: "percentage_delta",
        status: "warning",
        tableLabel: input.tableLabel,
        reportedValue: `${formatSigned(input.reportedDelta, "%", 2)}`,
        expectedValue: `${formatSigned(relPct, "%", 2)} rel / ${formatSigned(absDelta, " pts", 2)} abs`,
        deltaSummary: `Reported figure equals absolute pts (${formatSigned(absDelta, " pts", 2)}), not relative % (${formatSigned(relPct, "%", 2)})`,
        formula: `abs: ${formatSigned(absDelta, " pts", 2)} | rel: (${formatNum(input.proposed, 2)} - ${formatNum(input.baseline, 2)}) / ${formatNum(input.baseline, 2)} × 100 = ${formatSigned(relPct, "%", 2)}`,
        explanation: `${labelPrefix || "Metric"} (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)}) reports ${formatSigned(input.reportedDelta, "%", 2)}, which matches the absolute point gain (${formatSigned(absDelta, " pts", 2)}) rather than the relative percentage gain (${formatSigned(relPct, "%", 2)}).`,
        verificationSource: "deterministic",
        pageNumber: input.pageNumber,
        quoteSnippet: input.quoteSnippet,
        verified: false,
      };
    }
  }

  // mode === "relative" or neither matched in auto
  let status: MathAuditCheckStatus;
  if (relDiff <= tol || isUnsignedReductionMatch) {
    status = "pass";
  } else if (relDiff <= tol * 1.75) {
    status = "warning";
  } else {
    status = "discrepancy";
  }

  const confusedWithAbs =
    status !== "pass" &&
    (absDiff <= Math.max(0.15, tol) ||
      (absDelta < 0 && input.reportedDelta > 0 && Math.abs(input.reportedDelta - Math.abs(absDelta)) <= Math.max(0.15, tol)));
  const explanation =
    status === "pass"
      ? `${labelPrefix || "Metric"} relative change (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)}) matches ${formatSigned(relPct, "%", 2)} (absolute ${formatSigned(absDelta, " pts", 2)}).`
      : confusedWithAbs
        ? `${labelPrefix || "Metric"} claims ${formatSigned(input.reportedDelta, "%", 2)} relative change (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)}), which is actually the absolute point change (${formatSigned(absDelta, " pts", 2)}); true relative change is ${formatSigned(relPct, "%", 2)}.`
        : `${labelPrefix || "Metric"} claims ${formatSigned(input.reportedDelta, "%", 2)} relative change over baseline (${formatNum(input.baseline, 2)} → ${formatNum(input.proposed, 2)}), but actual relative change is ${formatSigned(relPct, "%", 2)} (absolute ${formatSigned(absDelta, " pts", 2)}).`;

  return {
    id,
    title,
    category: "percentage_delta",
    status,
    tableLabel: input.tableLabel,
    reportedValue: `${formatSigned(input.reportedDelta, "%", 2)} rel`,
    expectedValue: `${formatSigned(relPct, "%", 2)} rel (${formatSigned(absDelta, " pts", 2)} abs)`,
    deltaSummary:
      status === "pass"
        ? `Matches within ±${formatNum(tol, 2)}%`
        : `Off by ${formatSigned(input.reportedDelta - relPct, "%", 2)} relative (actual ${formatSigned(relPct, "%", 2)}, abs ${formatSigned(absDelta, " pts", 2)})`,
    formula: `(${formatNum(input.proposed, 3)} - ${formatNum(input.baseline, 3)}) / ${formatNum(Math.abs(input.baseline), 3)} × 100 = ${formatSigned(relPct, "%", 2)}`,
    explanation,
    verificationSource: "deterministic",
    pageNumber: input.pageNumber,
    quoteSnippet: input.quoteSnippet,
    verified: false,
  };
}

/**
 * Verifies that dataset splits or subgroup counts/percentages sum to the reported total `N`.
 */
export function verifySampleSplitSum(input: {
  id?: string;
  title?: string;
  tableLabel?: string;
  splits: Array<{ label: string; count: number }>;
  reportedTotal: number;
  tolerance?: number;
  pageNumber?: number;
  quoteSnippet?: string;
}): MathAuditCheckItem {
  const id = input.id?.trim() || `chk-sum-${createUuid().slice(0, 8)}`;
  const validSplits = input.splits.filter(
    (s) => s && typeof s.count === "number" && Number.isFinite(s.count),
  );
  const title =
    input.title?.trim() ||
    (input.tableLabel
      ? `${input.tableLabel} split sum vs. reported N = ${formatNum(input.reportedTotal, 2)}`
      : `Sample split sum vs. reported N = ${formatNum(input.reportedTotal, 2)}`);

  if (validSplits.length === 0) {
    return {
      id,
      title,
      category: "sample_sum",
      status: "warning",
      tableLabel: input.tableLabel,
      reportedValue: formatNum(input.reportedTotal, 2),
      explanation: "No valid split counts were extracted to verify total sample size.",
      verificationSource: "deterministic",
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
    };
  }

  const computedSum = validSplits.reduce((acc, s) => acc + s.count, 0);
  const diff = Math.abs(computedSum - input.reportedTotal);
  const isIntegerCounts =
    Number.isInteger(input.reportedTotal) && validSplits.every((s) => Number.isInteger(s.count));
  const tol =
    typeof input.tolerance === "number" && Number.isFinite(input.tolerance)
      ? input.tolerance
      : isIntegerCounts
        ? 0
        : inferRoundingTolerance(input.reportedTotal, undefined, 0.2);

  let status: MathAuditCheckStatus;
  if (diff <= tol) {
    status = "pass";
  } else if (!isIntegerCounts && diff <= Math.max(tol * 2.5, 0.5)) {
    status = "warning";
  } else {
    status = "discrepancy";
  }

  const signedDiff = computedSum - input.reportedTotal;
  const breakdown = validSplits.map((s) => `${s.label || "part"} (${formatNum(s.count, 2)})`).join(" + ");
  const formula = `${validSplits.map((s) => formatNum(s.count, 2)).join(" + ")} = ${formatNum(computedSum, 2)}`;

  const explanation =
    status === "pass"
      ? `Split sum matches reported total N = ${formatNum(input.reportedTotal, 2)} (${breakdown}).`
      : `Splits (${breakdown}) sum to ${formatNum(computedSum, 2)}, which disagrees with reported total ${formatNum(input.reportedTotal, 2)} (Δ = ${formatSigned(signedDiff, "", 2)}).`;

  return {
    id,
    title,
    category: "sample_sum",
    status,
    tableLabel: input.tableLabel,
    reportedValue: formatNum(input.reportedTotal, 2),
    expectedValue: formatNum(computedSum, 2),
    deltaSummary:
      status === "pass"
        ? `Exact match (N = ${formatNum(computedSum, 2)})`
        : `Sum ${formatNum(computedSum, 2)} vs. reported ${formatNum(input.reportedTotal, 2)} (Δ ${formatSigned(signedDiff, "", 2)})`,
    formula,
    explanation,
    verificationSource: "deterministic",
    pageNumber: input.pageNumber,
    quoteSnippet: input.quoteSnippet,
    verified: false,
  };
}

/**
 * Verifies a reported proportion or percentage (`numerator / denominator`).
 */
export function verifyProportionRate(input: {
  id?: string;
  title?: string;
  tableLabel?: string;
  metricLabel?: string;
  numerator: number;
  denominator: number;
  reportedRate: number;
  isPercent?: boolean;
  tolerance?: number;
  pageNumber?: number;
  quoteSnippet?: string;
}): MathAuditCheckItem {
  const id = input.id?.trim() || `chk-prop-${createUuid().slice(0, 8)}`;
  const isPercent = input.isPercent !== false;
  const suffix = isPercent ? "%" : "";
  const labelPrefix = [input.tableLabel, input.metricLabel].filter(Boolean).join(" — ");
  const title =
    input.title?.trim() ||
    (labelPrefix
      ? `${labelPrefix} (${formatNum(input.numerator, 2)} / ${formatNum(input.denominator, 2)})`
      : `Rate verification (${formatNum(input.numerator, 2)} / ${formatNum(input.denominator, 2)})`);

  if (!Number.isFinite(input.denominator) || Math.abs(input.denominator) < 1e-12) {
    return {
      id,
      title,
      category: "proportion_rate",
      status: "warning",
      tableLabel: input.tableLabel,
      explanation: "Denominator is zero or invalid; cannot compute proportion.",
      verificationSource: "deterministic",
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
    };
  }

  const expected = (input.numerator / input.denominator) * (isPercent ? 100 : 1);
  const diff = Math.abs(expected - input.reportedRate);
  const tol = isPercent
    ? inferRoundingTolerance(input.reportedRate, input.tolerance, 0.1)
    : typeof input.tolerance === "number" && Number.isFinite(input.tolerance) && input.tolerance >= 0
      ? input.tolerance
      : 0.005;
  const status: MathAuditCheckStatus =
    diff <= tol ? "pass" : diff <= tol * 2 ? "warning" : "discrepancy";

  const dec = Math.max(2, countDecimalPlaces(input.reportedRate));
  const signedDiff = input.reportedRate - expected;

  return {
    id,
    title,
    category: "proportion_rate",
    status,
    tableLabel: input.tableLabel,
    reportedValue: `${formatNum(input.reportedRate, dec)}${suffix}`,
    expectedValue: `${formatNum(expected, dec)}${suffix}`,
    deltaSummary:
      status === "pass"
        ? `Matches within ±${formatNum(tol, 3)}${suffix}`
        : `Δ ${formatSigned(signedDiff, suffix, 3)}`,
    formula: `${formatNum(input.numerator, 3)} / ${formatNum(input.denominator, 3)}${isPercent ? " × 100" : ""} = ${formatNum(expected, dec)}${suffix}`,
    explanation:
      status === "pass"
        ? `${labelPrefix || "Proportion"} matches ${formatNum(expected, dec)}${suffix} (${formatNum(input.numerator, 2)} / ${formatNum(input.denominator, 2)}).`
        : `${labelPrefix || "Proportion"} reports ${formatNum(input.reportedRate, dec)}${suffix}, whereas ${formatNum(input.numerator, 2)} / ${formatNum(input.denominator, 2)} equals ${formatNum(expected, dec)}${suffix} (Δ = ${formatSigned(signedDiff, suffix, 3)}).`,
    verificationSource: "deterministic",
    pageNumber: input.pageNumber,
    quoteSnippet: input.quoteSnippet,
    verified: false,
  };
}

/**
 * Verifies a reported harmonic mean F1 score against reported Precision and Recall (`2*P*R / (P+R)`),
 * supporting both `0..1` and `0..100` percentage scales automatically.
 */
export function verifyF1Score(input: {
  id?: string;
  title?: string;
  tableLabel?: string;
  metricLabel?: string;
  precision: number;
  recall: number;
  reportedF1: number;
  tolerance?: number;
  pageNumber?: number;
  quoteSnippet?: string;
}): MathAuditCheckItem {
  const id = input.id?.trim() || `chk-f1-${createUuid().slice(0, 8)}`;
  const labelPrefix = [input.tableLabel, input.metricLabel].filter(Boolean).join(" — ");
  const title =
    input.title?.trim() ||
    (labelPrefix ? `${labelPrefix} F1 consistency` : "Precision / Recall / F1 consistency");

  const p = input.precision;
  const r = input.recall;
  const rep = input.reportedF1;
  if (!Number.isFinite(p) || !Number.isFinite(r) || !Number.isFinite(rep) || p + r <= 0) {
    return {
      id,
      title,
      category: "f1_score",
      status: "warning",
      tableLabel: input.tableLabel,
      explanation: "Precision + Recall is zero or non-finite; cannot compute F1 harmonic mean.",
      verificationSource: "deterministic",
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
    };
  }

  const isPercentScale = Math.max(p, r, rep) > 1.05;
  const expected = (2 * p * r) / (p + r);
  const diff = Math.abs(expected - rep);
  const tol = isPercentScale
    ? inferRoundingTolerance(rep, input.tolerance, 0.1)
    : typeof input.tolerance === "number" && Number.isFinite(input.tolerance) && input.tolerance >= 0
      ? input.tolerance
      : 0.005;
  const status: MathAuditCheckStatus =
    diff <= tol ? "pass" : diff <= tol * 2 ? "warning" : "discrepancy";
  const dec = Math.max(isPercentScale ? 2 : 3, countDecimalPlaces(rep));
  const suffix = isPercentScale ? "%" : "";
  const signedDiff = rep - expected;

  return {
    id,
    title,
    category: "f1_score",
    status,
    tableLabel: input.tableLabel,
    reportedValue: `${formatNum(rep, dec)}${suffix}`,
    expectedValue: `${formatNum(expected, dec)}${suffix}`,
    deltaSummary:
      status === "pass"
        ? `Matches 2PR/(P+R) within ±${formatNum(tol, 3)}${suffix}`
        : `Δ ${formatSigned(signedDiff, suffix, 3)} vs. harmonic mean`,
    formula: `2 × ${formatNum(p, 3)} × ${formatNum(r, 3)} / (${formatNum(p, 3)} + ${formatNum(r, 3)}) = ${formatNum(expected, dec)}${suffix}`,
    explanation:
      status === "pass"
        ? `${labelPrefix || "F1"} (${formatNum(rep, dec)}${suffix}) is consistent with Precision ${formatNum(p, 3)}${suffix} and Recall ${formatNum(r, 3)}${suffix}.`
        : `${labelPrefix || "F1"} reports ${formatNum(rep, dec)}${suffix}, but the harmonic mean of Precision ${formatNum(p, 3)}${suffix} and Recall ${formatNum(r, 3)}${suffix} is ${formatNum(expected, dec)}${suffix} (Δ = ${formatSigned(signedDiff, suffix, 3)}).`,
    verificationSource: "deterministic",
    pageNumber: input.pageNumber,
    quoteSnippet: input.quoteSnippet,
    verified: false,
  };
}

/**
 * Runs deterministic TypeScript arithmetic verification over a list of structured table/sample assertions.
 */
export function auditStructuredTableAssertions(
  assertions: readonly StructuredMathAssertion[],
): MathAuditCheckItem[] {
  const results: MathAuditCheckItem[] = [];
  for (const a of assertions) {
    if (!a || typeof a !== "object") continue;
    switch (a.kind) {
      case "column_average":
        results.push(verifyTableColumnAverage(a));
        break;
      case "percentage_delta":
        results.push(verifyPercentageDelta(a));
        break;
      case "sample_sum":
        results.push(verifySampleSplitSum(a));
        break;
      case "proportion_rate":
        results.push(verifyProportionRate(a));
        break;
      case "f1_score":
        results.push(verifyF1Score(a));
        break;
    }
  }
  return results;
}

/**
 * Generates a standalone, cleanly runnable Python 3 verification script reproducing
 * the extracted quantitative audit checks locally (no internet or external packages required).
 */
export function generateAuditVerificationPythonScript(input: {
  paperTitle: string;
  assertions?: readonly StructuredMathAssertion[];
  checks?: readonly MathAuditCheckItem[];
}): string {
  const lines: string[] = [
    `"""`,
    `Prism Math & Table Audit — Local Verification Script`,
    `Paper: ${input.paperTitle.replace(/"""/g, "'''")}`,
    `Run locally with: python3 audit_verification.py`,
    `"""`,
    `import math`,
    ``,
    `results = []`,
    ``,
    `def record(label: str, reported: float, expected: float, tol: float, note: str = "") -> None:`,
    `    diff = reported - expected`,
    `    status = "PASS" if abs(diff) <= tol else ("WARN" if abs(diff) <= tol * 2 else "DISCREPANCY")`,
    `    results.append((status, label, reported, expected, diff, note))`,
    `    print(f"[{status:11s}] {label}: reported={reported:.4g}, expected={expected:.4g}, delta={diff:+.4g} {note}")`,
    ``,
  ];

  const assertions = input.assertions ?? [];
  if (assertions.length > 0) {
    assertions.forEach((a, idx) => {
      const safeLabel = JSON.stringify(a.title || a.tableLabel || `Check ${idx + 1}`);
      if (a.kind === "column_average") {
        const vals = a.values.filter((n) => Number.isFinite(n));
        if (vals.length > 0) {
          const tol = inferRoundingTolerance(a.reportedAverage, a.tolerance, 0.05);
          lines.push(`# Check ${idx + 1}: Column / Row Average`);
          lines.push(`vals_${idx + 1} = [${vals.join(", ")}]`);
          lines.push(`expected_${idx + 1} = sum(vals_${idx + 1}) / len(vals_${idx + 1})`);
          lines.push(`record(${safeLabel}, ${a.reportedAverage}, expected_${idx + 1}, ${tol}, "(mean)")`);
          lines.push(``);
        }
      } else if (a.kind === "percentage_delta") {
        const tol = inferRoundingTolerance(a.reportedDelta, a.tolerance, 0.15);
        lines.push(`# Check ${idx + 1}: Percentage Delta (${a.mode ?? "relative"})`);
        lines.push(`base_${idx + 1}, prop_${idx + 1} = ${a.baseline}, ${a.proposed}`);
        lines.push(`abs_delta_${idx + 1} = prop_${idx + 1} - base_${idx + 1}`);
        if (a.mode === "absolute") {
          lines.push(`record(${safeLabel}, ${a.reportedDelta}, abs_delta_${idx + 1}, ${tol}, "(abs pts)")`);
        } else {
          lines.push(`rel_pct_${idx + 1} = (abs_delta_${idx + 1} / abs(base_${idx + 1})) * 100.0`);
          lines.push(
            `record(${safeLabel}, ${a.reportedDelta}, rel_pct_${idx + 1}, ${tol}, f"(rel %, abs={abs_delta_${idx + 1}:+.3g})")`,
          );
        }
        lines.push(``);
      } else if (a.kind === "sample_sum") {
        const counts = a.splits.map((s) => s.count).filter((n) => Number.isFinite(n));
        if (counts.length > 0) {
          const tol = typeof a.tolerance === "number" ? a.tolerance : 0;
          lines.push(`# Check ${idx + 1}: Sample Split Sum`);
          lines.push(`splits_${idx + 1} = [${counts.join(", ")}]`);
          lines.push(`record(${safeLabel}, ${a.reportedTotal}, sum(splits_${idx + 1}), ${tol}, "(total N)")`);
          lines.push(``);
        }
      } else if (a.kind === "proportion_rate") {
        const isPercent = a.isPercent !== false;
        const tol = inferRoundingTolerance(a.reportedRate, a.tolerance, isPercent ? 0.1 : 0.005);
        lines.push(`# Check ${idx + 1}: Proportion / Rate`);
        lines.push(
          `expected_${idx + 1} = (${a.numerator} / ${a.denominator})${isPercent ? " * 100.0" : ""}`,
        );
        lines.push(`record(${safeLabel}, ${a.reportedRate}, expected_${idx + 1}, ${tol}, "(rate)")`);
        lines.push(``);
      } else if (a.kind === "f1_score") {
        const isPercent = Math.max(a.precision, a.recall, a.reportedF1) > 1.05;
        const tol = inferRoundingTolerance(a.reportedF1, a.tolerance, isPercent ? 0.1 : 0.005);
        lines.push(`# Check ${idx + 1}: Precision / Recall / F1 Harmonic Mean`);
        lines.push(`p_${idx + 1}, r_${idx + 1} = ${a.precision}, ${a.recall}`);
        lines.push(`expected_${idx + 1} = (2.0 * p_${idx + 1} * r_${idx + 1}) / (p_${idx + 1} + r_${idx + 1})`);
        lines.push(`record(${safeLabel}, ${a.reportedF1}, expected_${idx + 1}, ${tol}, "(F1)")`);
        lines.push(``);
      }
    });
  } else if (input.checks && input.checks.length > 0) {
    lines.push(`# Summary of extracted checks (no raw numeric tuples supplied; review formulas below)`);
    for (const c of input.checks) {
      lines.push(`print(${JSON.stringify(`[${c.status.toUpperCase()}] ${c.title}: ${c.explanation}`)})`);
    }
    lines.push(``);
  } else {
    lines.push(`print("No structured numerical assertions extracted.")`);
    lines.push(``);
  }

  lines.push(`passed = sum(1 for r in results if r[0] == "PASS")`);
  lines.push(`warned = sum(1 for r in results if r[0] == "WARN")`);
  lines.push(`flagged = sum(1 for r in results if r[0] == "DISCREPANCY")`);
  lines.push(`print(f"\\nAudit complete: {passed} verified, {warned} warnings, {flagged} discrepancies.")`);

  return lines.join("\n");
}

/* ==========================================================================
 * Paper Quantitative Context Extractor
 * ========================================================================== */

/**
 * Selects the highest-value quantitative pages (tables, results, datasets/splits, equations,
 * algorithms) while preserving page numbers for strict grounding.
 */
export function extractQuantitativePaperContext(
  pages: readonly MathAuditPageTextInput[],
  options?: {
    maxChars?: number;
    focusHint?: string;
    preferAlgorithms?: boolean;
  },
): { contextText: string; includedPages: number[] } {
  const maxChars = options?.maxChars ?? 32_000;
  const focusTokens = (options?.focusHint ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length >= 3);

  const scored = pages
    .filter((p) => p.text && p.text.trim().length > 0)
    .map((p) => {
      const txt = p.text;
      let score = 0;

      // Always keep page 1 (title/abstract/main headline metrics)
      if (p.pageNumber === 1) score += 28;

      const tableMatches = txt.match(/\b(?:Table|Tab\.)\s*\d+/gi)?.length ?? 0;
      score += Math.min(45, tableMatches * 15);

      const percentMatches = txt.match(/\d+(?:\.\d+)?\s*%/g)?.length ?? 0;
      score += Math.min(30, percentMatches * 3);

      const plusMinusMatches = txt.match(/(?:±|\+\/-|\+\s*\d|-\s*\d)/g)?.length ?? 0;
      score += Math.min(18, plusMinusMatches * 2);

      const sampleMatches =
        txt.match(/\b(?:N\s*=\s*\d|train|validation|val|test|split|dataset|participants|patients|samples|subjects)\b/gi)
          ?.length ?? 0;
      score += Math.min(20, sampleMatches * 3);

      const eqMatches =
        txt.match(/\b(?:Algorithm\s*\d|Eq\.|Equation|Theorem|Lemma|Proposition|Loss|Objective|argmin|argmax)\b/gi)
          ?.length ?? 0;
      score += Math.min(options?.preferAlgorithms ? 50 : 25, eqMatches * (options?.preferAlgorithms ? 12 : 5));

      if (options?.preferAlgorithms) {
        const mathSymMatches = txt.match(/[=∑∏∫∇λθαβγσμ∈≤≥≈]/g)?.length ?? 0;
        score += Math.min(35, mathSymMatches * 2);
      }

      if (p.sectionTitle) {
        const sec = p.sectionTitle.toLowerCase();
        if (/(experiment|result|eval|ablation|table|benchmark|dataset|data)/i.test(sec)) {
          score += 20;
        }
        if (options?.preferAlgorithms && /(method|approach|model|algorithm|formulation|theory|preliminar)/i.test(sec)) {
          score += 28;
        }
      }

      if (focusTokens.length > 0) {
        const lower = txt.toLowerCase();
        for (const tok of focusTokens) {
          if (lower.includes(tok)) score += 16;
        }
      }

      return { page: p, score };
    });

  // Sort by score descending, pick within budget, then restore page order
  scored.sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);
  const chosen: MathAuditPageTextInput[] = [];
  let used = 0;

  for (const entry of scored) {
    const header = `[Page ${entry.page.pageNumber}${entry.page.sectionTitle ? ` — ${entry.page.sectionTitle}` : ""}]\n`;
    const body = entry.page.text.trim();
    const blockLen = header.length + body.length + 2;
    if (used + blockLen <= maxChars) {
      chosen.push(entry.page);
      used += blockLen;
    } else if (maxChars - used > 900) {
      const remaining = maxChars - used - header.length - 4;
      chosen.push({
        ...entry.page,
        text: `${body.slice(0, remaining).trimEnd()}…`,
      });
      break;
    }
  }

  chosen.sort((a, b) => a.pageNumber - b.pageNumber);
  return {
    contextText: chosen
      .map(
        (p) =>
          `[Page ${p.pageNumber}${p.sectionTitle ? ` — ${p.sectionTitle}` : ""}]\n${p.text.trim()}`,
      )
      .join("\n\n"),
    includedPages: chosen.map((p) => p.pageNumber),
  };
}

/* ==========================================================================
 * Resilient JSON Extraction & PDF Citation Grounding Helpers
 * ========================================================================== */

function stripMarkdownJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  return trimmed;
}

export function parseResilientJsonObject(raw: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== "string") return null;
  const candidates: string[] = [];
  const stripped = stripMarkdownJsonFences(raw);
  candidates.push(stripped);

  // Extract outermost JSON object block (handles prose before/after JSON or code execution output)
  const firstBrace = stripped.indexOf("{");
  const lastBrace = stripped.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(stripped.slice(firstBrace, lastBrace + 1));
  }
  const rawFirst = raw.indexOf("{");
  const rawLast = raw.lastIndexOf("}");
  if (rawFirst >= 0 && rawLast > rawFirst) {
    candidates.push(raw.slice(rawFirst, rawLast + 1));
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try repairing unescaped LaTeX backslashes inside JSON strings
      try {
        const repaired = cand.replace(
          /\\(?!["\\/bfnrtu])/g,
          "\\\\",
        );
        const parsed = JSON.parse(repaired) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Continue trying candidates
      }
    }
  }
  return null;
}

function pageTextToSpans(text: string): TextLayerSpan[] {
  const lines = text.split(/\r?\n/);
  const spans: TextLayerSpan[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim()) {
      spans.push({ index: i, text: line });
    }
  }
  return spans;
}

function groundPageQuote(input: {
  pageNumber?: number;
  quoteSnippet?: string;
  pages: readonly MathAuditPageTextInput[];
  pageSpansCache: Map<number, TextLayerSpan[]>;
  itemKey?: string;
  attachmentKey?: string;
  paperTitle: string;
  authorsYear?: string;
}): {
  pageNumber?: number;
  quoteSnippet?: string;
  verified: boolean;
  citation?: CitationAnchor;
} {
  const snippet = cleanShortString(input.quoteSnippet, 260);
  const pageByNum = new Map<number, MathAuditPageTextInput>();
  for (const p of input.pages) {
    pageByNum.set(p.pageNumber, p);
  }

  const getSpans = (p: MathAuditPageTextInput): TextLayerSpan[] => {
    let cached = input.pageSpansCache.get(p.pageNumber);
    if (!cached) {
      cached = pageTextToSpans(p.text);
      input.pageSpansCache.set(p.pageNumber, cached);
    }
    return cached;
  };

  const makeCitation = (
    pageNum: number | undefined,
    quote: string | undefined,
    sectionTitle?: string,
  ): CitationAnchor | undefined => {
    if (!pageNum || pageNum < 1 || !input.itemKey) return undefined;
    return {
      id: `p${pageNum}`,
      itemKey: input.itemKey,
      attachmentKey: input.attachmentKey,
      paperTitle: input.paperTitle,
      authorYear: input.authorsYear,
      pageNumber: pageNum,
      pageIndex: Math.max(0, pageNum - 1),
      quoteSnippet: quote ?? "",
      sectionTitle,
    };
  };

  if (snippet.length >= 6 && input.pages.length > 0) {
    // Pass A: Declared page first
    if (input.pageNumber && pageByNum.has(input.pageNumber)) {
      const target = pageByNum.get(input.pageNumber)!;
      const m = matchQuoteToTextSpans(snippet, getSpans(target));
      if (m && m.confidence >= 0.55) {
        return {
          pageNumber: target.pageNumber,
          quoteSnippet: snippet,
          verified: true,
          citation: makeCitation(target.pageNumber, snippet, target.sectionTitle),
        };
      }
    }

    // Pass B: Search all pages for best match
    let bestPage: MathAuditPageTextInput | null = null;
    let bestConf = 0;
    for (const p of input.pages) {
      const m = matchQuoteToTextSpans(snippet, getSpans(p));
      if (m && m.confidence > bestConf) {
        bestConf = m.confidence;
        bestPage = p;
      }
    }
    if (bestPage && bestConf >= 0.6) {
      return {
        pageNumber: bestPage.pageNumber,
        quoteSnippet: snippet,
        verified: true,
        citation: makeCitation(bestPage.pageNumber, snippet, bestPage.sectionTitle),
      };
    }
  }

  const fallbackPage =
    input.pageNumber && pageByNum.has(input.pageNumber) ? input.pageNumber : undefined;
  return {
    pageNumber: fallbackPage,
    quoteSnippet: snippet || undefined,
    verified: false,
    citation: makeCitation(
      fallbackPage,
      snippet || undefined,
      fallbackPage ? pageByNum.get(fallbackPage)?.sectionTitle : undefined,
    ),
  };
}

/* ==========================================================================
 * FR-27.1: Math & Table Audit Prompt Builder + Parser
 * ========================================================================== */

export function buildMathAuditMessages(input: {
  paperTitle: string;
  authorsYear?: string;
  contextText: string;
  focusHint?: string;
  useCodeExecution: boolean;
  responseLanguageInstruction?: string;
}): LlmChatMessage[] {
  const execInstruction = input.useCodeExecution
    ? [
        "CODE EXECUTION SANDBOX IS ENABLED:",
        "- First, write and EXECUTE a Python verification script in your Code Execution sandbox to double-check every extracted column/row average, claimed relative/absolute percentage gain, dataset split sum (`train + val + test == N`), proportion/rate, and equation consistency.",
        "- Base your final JSON `checks` on the exact printed Python arithmetic outputs (never guess mental math).",
        "- Include the clean Python script you executed in `verificationScript`.",
      ].join("\n")
    : [
        "OFFLINE / LOCAL VERIFIER MODE:",
        "- Extract the exact raw numbers into the `assertions` array below — Prism's deterministic local arithmetic engine will cross-verify every column average, percentage delta, sample split sum, and proportion/rate with exact floating-point math.",
        "- Also provide a clean, self-contained Python 3 verification script in `verificationScript` so the researcher can re-run the checks locally.",
      ].join("\n");

  const systemLines = [
    "You are Prism's **Math & Table Audit** specialist — a rigorous quantitative peer reviewer.",
    "Audit the paper's tables, sample counts, percentage gain claims, ratios/rates, and key quantitative equations.",
    execInstruction,
    "",
    "Return ONLY a single valid JSON object (no prose outside the JSON; markdown ```json fence is optional).",
    "CRITICAL JSON RULE: Escape every backslash inside JSON strings as `\\\\`.",
    "",
    "Required JSON schema:",
    "{",
    '  "title": "Concise audit headline (e.g., Math & Table Audit: <Short Paper Title>)",',
    '  "summary": "2-3 sentence executive summary highlighting verified results and any flagged numerical discrepancies.",',
    '  "assertions": [',
    '    { "kind": "column_average", "title": "Table 2 Mean Accuracy", "tableLabel": "Table 2", "columnLabel": "Avg.", "values": [71.2, 74.0, 69.8], "reportedAverage": 71.7, "pageNumber": 5, "quoteSnippet": "exact verbatim 6-22 word snippet from [Page 5]" },',
    '    { "kind": "percentage_delta", "title": "Table 3 Relative Gain over Baseline", "tableLabel": "Table 3", "metricLabel": "F1", "baseline": 71.2, "proposed": 73.5, "reportedDelta": 4.2, "mode": "relative", "pageNumber": 6, "quoteSnippet": "exact verbatim snippet from [Page 6]" },',
    '    { "kind": "sample_sum", "title": "Dataset Split Totals", "tableLabel": "Section 4.1", "splits": [{"label": "Train", "count": 1000}, {"label": "Val", "count": 200}, {"label": "Test", "count": 220}], "reportedTotal": 1420, "pageNumber": 4, "quoteSnippet": "exact verbatim snippet from [Page 4]" },',
    '    { "kind": "proportion_rate", "title": "Success Rate", "tableLabel": "Table 1", "metricLabel": "Success", "numerator": 42, "denominator": 50, "reportedRate": 84.0, "isPercent": true, "pageNumber": 5, "quoteSnippet": "exact verbatim snippet from [Page 5]" },',
    '    { "kind": "f1_score", "title": "Table 2 F1 Consistency", "tableLabel": "Table 2", "metricLabel": "NER F1", "precision": 82.4, "recall": 78.6, "reportedF1": 80.5, "pageNumber": 5, "quoteSnippet": "exact verbatim snippet from [Page 5]" }',
    "  ],",
    '  "checks": [',
    "    {",
    '      "title": "Short check title",',
    '      "category": "column_average" | "percentage_delta" | "sample_sum" | "proportion_rate" | "f1_score" | "statistical_consistency" | "equation_check" | "unit_consistency" | "other",',
    '      "status": "pass" | "warning" | "discrepancy",',
    '      "tableLabel": "Table 2 / Eq. (4) / Section 3.1",',
    '      "reportedValue": "Short reported value or compact expression (ideally <= 60 chars, e.g., +4.2% rel or 74.2%)",',
    '      "expectedValue": "Short recomputed value or compact expression (ideally <= 60 chars, e.g., +3.23% rel or 71.85%)",',
    '      "deltaSummary": "Concise difference or rounding note",',
    '      "formula": "Exact arithmetic formula checked",',
    '      "explanation": "Clear 1-2 sentence audit finding (put full reasoning here, not inside reportedValue/expectedValue)",',
    '      "pageNumber": 5,',
    '      "quoteSnippet": "Exact verbatim 6-24 word snippet from [Page N] supporting this number"',
    "    }",
    "  ],",
    '  "verificationScript": "Self-contained Python 3 script reproducing every check"',
    "}",
    "",
    "Strict Audit Standards:",
    "1. NEVER invent numbers not present in the paper text. Only audit claims explicitly supported by numbers in `[Page N]`.",
    "2. Distinguish clearly between **relative percentage gain** `((new - base) / |base|) * 100` and **absolute percentage points** `new - base`. Flag when prose claims relative `%` gain while reporting absolute points or miscalculating.",
    "3. Respect published rounding precision (e.g., 1-decimal table rows averaged to 1 decimal can round by ±0.05) — mark genuine rounding matches as `pass`, borderline rounding anomalies as `warning`, and clear arithmetic/sum/percentage errors as `discrepancy`.",
    "4. Aim for 4–12 high-signal checks spanning tables, headline gains, dataset splits, and key equations.",
  ];

  if (input.responseLanguageInstruction) {
    systemLines.push("", input.responseLanguageInstruction);
  }

  const userLines = [
    `Paper: ${input.paperTitle}${input.authorsYear ? ` (${input.authorsYear})` : ""}`,
  ];
  if (input.focusHint) {
    userLines.push(`User Audit Focus: ${input.focusHint}`);
  }
  userLines.push(
    "",
    "Extracted paper pages (with `[Page N]` markers):",
    input.contextText,
  );

  return [
    { role: "system", parts: [{ type: "text", text: systemLines.join("\n") }] },
    { role: "user", parts: [{ type: "text", text: userLines.join("\n") }] },
  ];
}

function parseStructuredAssertions(rawList: unknown): StructuredMathAssertion[] {
  if (!Array.isArray(rawList)) return [];
  const out: StructuredMathAssertion[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const kind = o.kind;
    const pageNumber = finiteNumber(o.pageNumber);
    const base = {
      title: cleanShortString(o.title, 180) || undefined,
      tableLabel: cleanShortString(o.tableLabel, 80) || undefined,
      pageNumber: pageNumber && pageNumber >= 1 ? Math.floor(pageNumber) : undefined,
      quoteSnippet: cleanShortString(o.quoteSnippet, 260) || undefined,
      tolerance: finiteNumber(o.tolerance) ?? undefined,
    };

    if (kind === "column_average") {
      const vals = Array.isArray(o.values)
        ? o.values.map(finiteNumber).filter((n): n is number => n !== null)
        : [];
      const rep = finiteNumber(o.reportedAverage);
      if (vals.length >= 2 && rep !== null) {
        out.push({
          kind: "column_average",
          ...base,
          columnLabel: cleanShortString(o.columnLabel, 80) || undefined,
          values: vals,
          reportedAverage: rep,
        });
      }
    } else if (kind === "percentage_delta") {
      const baseline = finiteNumber(o.baseline);
      const proposed = finiteNumber(o.proposed);
      const reportedDelta = finiteNumber(o.reportedDelta);
      if (baseline !== null && proposed !== null && reportedDelta !== null) {
        const mode =
          o.mode === "absolute" || o.mode === "relative" || o.mode === "auto"
            ? o.mode
            : "relative";
        out.push({
          kind: "percentage_delta",
          ...base,
          metricLabel: cleanShortString(o.metricLabel, 80) || undefined,
          baseline,
          proposed,
          reportedDelta,
          mode,
        });
      }
    } else if (kind === "sample_sum") {
      const splits = Array.isArray(o.splits)
        ? o.splits
            .map((s) => {
              if (!s || typeof s !== "object") return null;
              const so = s as Record<string, unknown>;
              const count = finiteNumber(so.count);
              if (count === null) return null;
              return { label: cleanShortString(so.label, 60) || "Part", count };
            })
            .filter((s): s is { label: string; count: number } => s !== null)
        : [];
      const repTotal = finiteNumber(o.reportedTotal);
      if (splits.length >= 2 && repTotal !== null) {
        out.push({
          kind: "sample_sum",
          ...base,
          splits,
          reportedTotal: repTotal,
        });
      }
    } else if (kind === "proportion_rate") {
      const num = finiteNumber(o.numerator);
      const den = finiteNumber(o.denominator);
      const rep = finiteNumber(o.reportedRate);
      if (num !== null && den !== null && rep !== null && Math.abs(den) > 1e-12) {
        out.push({
          kind: "proportion_rate",
          ...base,
          metricLabel: cleanShortString(o.metricLabel, 80) || undefined,
          numerator: num,
          denominator: den,
          reportedRate: rep,
          isPercent: o.isPercent !== false,
        });
      }
    } else if (kind === "f1_score") {
      const prec = finiteNumber(o.precision);
      const rec = finiteNumber(o.recall);
      const repF1 = finiteNumber(o.reportedF1);
      if (prec !== null && rec !== null && repF1 !== null && prec + rec > 0) {
        out.push({
          kind: "f1_score",
          ...base,
          metricLabel: cleanShortString(o.metricLabel, 80) || undefined,
          precision: prec,
          recall: rec,
          reportedF1: repF1,
        });
      }
    }
  }
  return out;
}

const VALID_AUDIT_CATEGORIES = new Set<MathAuditCheckCategory>([
  "column_average",
  "percentage_delta",
  "sample_sum",
  "proportion_rate",
  "f1_score",
  "statistical_consistency",
  "equation_check",
  "unit_consistency",
  "other",
]);

function normalizeAuditCategory(v: unknown): MathAuditCheckCategory {
  return typeof v === "string" && VALID_AUDIT_CATEGORIES.has(v as MathAuditCheckCategory)
    ? (v as MathAuditCheckCategory)
    : "other";
}

function normalizeAuditStatus(v: unknown): MathAuditCheckStatus {
  if (v === "pass" || v === "warning" || v === "discrepancy") return v;
  if (typeof v === "string") {
    const low = v.toLowerCase();
    if (low.includes("discrep") || low.includes("fail") || low.includes("error")) return "discrepancy";
    if (low.includes("warn") || low.includes("minor") || low.includes("round")) return "warning";
  }
  return "pass";
}

function normalizeTitleKey(title: string, tableLabel?: string): string {
  return `${(tableLabel ?? "").toLowerCase()}|${title.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
}

/**
 * Parses the LLM/sandbox Math & Table Audit JSON output, runs Prism's deterministic arithmetic
 * engine over all extracted `assertions`, reconciles any discrepancies, grounds `[p. N]` citations
 * against real PDF pages, and returns a complete `MathTableAuditReport`.
 */
export function parseAndGroundMathAuditResponse(
  rawText: string,
  options: {
    pages: readonly MathAuditPageTextInput[];
    itemKey?: string;
    attachmentKey?: string;
    libraryID?: number;
    paperTitle: string;
    authorsYear?: string;
    sandboxExecuted: boolean;
    sandboxExitCode?: number;
    sandboxStdout?: string;
    sandboxStderr?: string;
    sandboxCodeFallback?: string;
    sandboxProvider?: string;
    privacyLocalOnly?: boolean;
    model?: string;
  },
): { report: MathTableAuditReport; citations: CitationAnchor[]; markdownSummary: string } | null {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed) return null;

  const assertions = parseStructuredAssertions(parsed.assertions);
  const deterministicChecks = auditStructuredTableAssertions(assertions);

  const rawChecks = Array.isArray(parsed.checks) ? parsed.checks : [];
  const llmChecks: MathAuditCheckItem[] = [];
  const defaultSource: MathAuditVerificationSource = options.sandboxExecuted ? "sandbox" : "llm";

  for (let i = 0; i < rawChecks.length; i += 1) {
    const item = rawChecks[i];
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const title = cleanShortString(o.title, 220);
    const explanation = cleanShortString(o.explanation, 900);
    if (!title && !explanation) continue;
    const pageNum = finiteNumber(o.pageNumber);
    llmChecks.push({
      id: cleanShortString(o.id, 48) || `chk-llm-${i + 1}-${createUuid().slice(0, 6)}`,
      title: title || `Check ${i + 1}`,
      category: normalizeAuditCategory(o.category),
      status: normalizeAuditStatus(o.status),
      tableLabel: cleanShortString(o.tableLabel, 80) || undefined,
      reportedValue: cleanShortString(o.reportedValue, 260) || undefined,
      expectedValue: cleanShortString(o.expectedValue, 260) || undefined,
      deltaSummary: cleanShortString(o.deltaSummary, 260) || undefined,
      formula: cleanShortString(o.formula, 360) || undefined,
      explanation: explanation || title,
      verificationSource: defaultSource,
      pageNumber: pageNum && pageNum >= 1 ? Math.floor(pageNum) : undefined,
      quoteSnippet: cleanShortString(o.quoteSnippet, 260) || undefined,
      verified: false,
    });
  }

  // Reconcile deterministic checks with LLM checks:
  // Deterministic math ALWAYS wins on exact numeric assertions; keep non-overlapping LLM checks too.
  const mergedChecks: MathAuditCheckItem[] = [];
  const detByKey = new Map<string, MathAuditCheckItem>();
  for (const dc of deterministicChecks) {
    mergedChecks.push(dc);
    detByKey.set(normalizeTitleKey(dc.title, dc.tableLabel), dc);
  }

  for (const lc of llmChecks) {
    const key = normalizeTitleKey(lc.title, lc.tableLabel);
    const existing = detByKey.get(key);
    if (existing) {
      // Enrich deterministic check with quoteSnippet/pageNumber if missing
      if (!existing.pageNumber && lc.pageNumber) existing.pageNumber = lc.pageNumber;
      if (!existing.quoteSnippet && lc.quoteSnippet) existing.quoteSnippet = lc.quoteSnippet;
      continue;
    }
    // Fuzzy overlap avoidance for same table + same category + same reported value
    const nearDuplicate = deterministicChecks.some(
      (dc) =>
        dc.category === lc.category &&
        (dc.tableLabel ?? "").toLowerCase() === (lc.tableLabel ?? "").toLowerCase() &&
        Boolean(dc.reportedValue && lc.reportedValue) &&
        dc.reportedValue!.replace(/\s+/g, "") === lc.reportedValue!.replace(/\s+/g, ""),
    );
    if (!nearDuplicate) {
      mergedChecks.push(lc);
    }
  }

  // Sort discrepancies first, then warnings, then verified checks
  const statusRank: Record<MathAuditCheckStatus, number> = {
    discrepancy: 0,
    warning: 1,
    pass: 2,
  };
  mergedChecks.sort((a, b) => statusRank[a.status] - statusRank[b.status]);

  // Ground every check's pageNumber + quoteSnippet against real PDF pages
  const pageSpansCache = new Map<number, TextLayerSpan[]>();
  const citations: CitationAnchor[] = [];
  const seenCitKeys = new Set<string>();
  let citCounter = 1;

  const groundedChecks = mergedChecks.map((chk) => {
    const g = groundPageQuote({
      pageNumber: chk.pageNumber,
      quoteSnippet: chk.quoteSnippet,
      pages: options.pages,
      pageSpansCache,
      itemKey: options.itemKey,
      attachmentKey: options.attachmentKey,
      paperTitle: options.paperTitle,
      authorsYear: options.authorsYear,
    });
    let registeredCit: CitationAnchor | undefined;
    if (g.citation) {
      const cKey = `${g.citation.itemKey}:${g.citation.pageNumber}:${(g.citation.quoteSnippet ?? "").slice(0, 48)}`;
      const existing = citations.find(
        (c) => `${c.itemKey}:${c.pageNumber}:${(c.quoteSnippet ?? "").slice(0, 48)}` === cKey,
      );
      if (existing) {
        registeredCit = existing;
      } else if (!seenCitKeys.has(cKey)) {
        seenCitKeys.add(cKey);
        registeredCit = { ...g.citation, id: String(citCounter) };
        citCounter += 1;
        citations.push(registeredCit);
      }
    }
    return {
      ...chk,
      pageNumber: g.pageNumber ?? chk.pageNumber,
      quoteSnippet: g.quoteSnippet ?? chk.quoteSnippet,
      verified: g.verified,
      citation: registeredCit,
    };
  });

  const passCount = groundedChecks.filter((c) => c.status === "pass").length;
  const warningCount = groundedChecks.filter((c) => c.status === "warning").length;
  const discrepancyCount = groundedChecks.filter((c) => c.status === "discrepancy").length;

  const rawScript = typeof parsed.verificationScript === "string" ? parsed.verificationScript.trim() : "";
  const fallbackSandboxCode = options.sandboxCodeFallback?.trim() || "";
  const verificationScript =
    rawScript.length >= 24
      ? rawScript
      : fallbackSandboxCode.length >= 24
        ? fallbackSandboxCode
        : generateAuditVerificationPythonScript({
            paperTitle: options.paperTitle,
            assertions,
            checks: groundedChecks,
          });

  const now = Date.now();
  const summaryRaw = cleanShortString(parsed.summary, 1000);
  const autoSummary =
    discrepancyCount > 0
      ? `Audited ${groundedChecks.length} quantitative checks: ${passCount} verified, ${warningCount} warnings, and ${discrepancyCount} flagged discrepancies requiring closer inspection.`
      : `Audited ${groundedChecks.length} quantitative checks: ${passCount} verified and ${warningCount} minor rounding warnings with zero major numerical discrepancies detected.`;

  const report: MathTableAuditReport = {
    id: `audit-${createUuid().slice(0, 10)}`,
    itemKey: options.itemKey,
    attachmentKey: options.attachmentKey,
    libraryID: options.libraryID,
    paperTitle: options.paperTitle,
    authorsYear: options.authorsYear,
    title: cleanShortString(parsed.title, 200) || `Math & Table Audit: ${options.paperTitle}`,
    summary: summaryRaw || autoSummary,
    checks: groundedChecks,
    passCount,
    warningCount,
    discrepancyCount,
    verificationScript,
    sandboxExecuted: options.sandboxExecuted,
    ...(typeof options.sandboxExitCode === "number" ? { sandboxExitCode: options.sandboxExitCode } : {}),
    ...(options.sandboxStdout ? { sandboxStdout: options.sandboxStdout.slice(0, 8_000) } : {}),
    ...(options.sandboxStderr ? { sandboxStderr: options.sandboxStderr.slice(0, 4_000) } : {}),
    ...(options.sandboxProvider ? { sandboxProvider: options.sandboxProvider } : {}),
    ...(options.privacyLocalOnly ? { privacyLocalOnly: true } : {}),
    ...(options.model ? { model: options.model } : {}),
    createdAt: now,
    updatedAt: now,
  };

  return {
    report,
    citations,
    markdownSummary: exportMathAuditToMarkdown(report),
  };
}

/**
 * Exports a `MathTableAuditReport` as clean archival Markdown (for clipboard / `.md` export / chat fallback).
 */
export function exportMathAuditToMarkdown(report: MathTableAuditReport): string {
  const lines: string[] = [
    `# ${report.title}`,
    ``,
    `**Paper:** ${report.paperTitle}${report.authorsYear ? ` (${report.authorsYear})` : ""}`,
    `**Summary:** ${report.passCount} Verified · ${report.warningCount} Warnings · ${report.discrepancyCount} Flagged Discrepancies · Mode: ${report.sandboxExecuted ? "Code Execution Sandbox" : "Local Deterministic Verifier"}`,
    ``,
    report.summary,
    ``,
  ];

  const groups: Array<{ status: MathAuditCheckStatus; heading: string; icon: string }> = [
    { status: "discrepancy", heading: "## Flagged Discrepancies", icon: "❌" },
    { status: "warning", heading: "## Warnings & Rounding Notes", icon: "⚠️" },
    { status: "pass", heading: "## Verified Checks", icon: "✅" },
  ];

  for (const grp of groups) {
    const items = report.checks.filter((c) => c.status === grp.status);
    if (items.length === 0) continue;
    lines.push(grp.heading, ``);
    for (const c of items) {
      const pageTag = c.pageNumber ? ` [p. ${c.pageNumber}]` : "";
      const loc = c.tableLabel ? `**${c.tableLabel}** — ` : "";
      lines.push(`- ${grp.icon} ${loc}**${c.title}**${pageTag}`);
      lines.push(`  - ${c.explanation}`);
      if (c.reportedValue || c.expectedValue) {
        lines.push(
          `  - Reported: \`${c.reportedValue ?? "—"}\` | Expected: \`${c.expectedValue ?? "—"}\`${c.deltaSummary ? ` (${c.deltaSummary})` : ""}`,
        );
      }
      if (c.formula) {
        lines.push(`  - Formula: \`${c.formula}\``);
      }
    }
    lines.push(``);
  }

  if (report.verificationScript.trim()) {
    lines.push(`## Verification Python Script`, ``, "```python", report.verificationScript.trim(), "```", ``);
  }

  return lines.join("\n").trim();
}

export function sanitizeMathTableAuditReport(raw: unknown): MathTableAuditReport | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.paperTitle !== "string" || !Array.isArray(o.checks)) {
    return undefined;
  }
  const checks: MathAuditCheckItem[] = [];
  for (const item of o.checks) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    if (typeof c.id !== "string" || typeof c.title !== "string") continue;
    checks.push({
      id: c.id,
      title: c.title,
      category: normalizeAuditCategory(c.category),
      status: normalizeAuditStatus(c.status),
      ...(typeof c.tableLabel === "string" ? { tableLabel: c.tableLabel } : {}),
      ...(typeof c.reportedValue === "string" ? { reportedValue: c.reportedValue } : {}),
      ...(typeof c.expectedValue === "string" ? { expectedValue: c.expectedValue } : {}),
      ...(typeof c.deltaSummary === "string" ? { deltaSummary: c.deltaSummary } : {}),
      ...(typeof c.formula === "string" ? { formula: c.formula } : {}),
      explanation: typeof c.explanation === "string" ? c.explanation : "",
      verificationSource:
        c.verificationSource === "sandbox" ||
        c.verificationSource === "deterministic" ||
        c.verificationSource === "llm"
          ? c.verificationSource
          : "llm",
      ...(typeof c.pageNumber === "number" && Number.isFinite(c.pageNumber)
        ? { pageNumber: Math.floor(c.pageNumber) }
        : {}),
      ...(typeof c.quoteSnippet === "string" ? { quoteSnippet: c.quoteSnippet } : {}),
      verified: Boolean(c.verified),
      ...(c.citation && typeof c.citation === "object" ? { citation: c.citation as CitationAnchor } : {}),
    });
  }

  const now = Date.now();
  return {
    id: o.id,
    ...(typeof o.itemKey === "string" ? { itemKey: o.itemKey } : {}),
    ...(typeof o.attachmentKey === "string" ? { attachmentKey: o.attachmentKey } : {}),
    ...(typeof o.libraryID === "number" && Number.isFinite(o.libraryID) ? { libraryID: o.libraryID } : {}),
    paperTitle: o.paperTitle,
    ...(typeof o.authorsYear === "string" ? { authorsYear: o.authorsYear } : {}),
    title: typeof o.title === "string" ? o.title : `Math & Table Audit: ${o.paperTitle}`,
    summary: typeof o.summary === "string" ? o.summary : "",
    checks,
    passCount: checks.filter((c) => c.status === "pass").length,
    warningCount: checks.filter((c) => c.status === "warning").length,
    discrepancyCount: checks.filter((c) => c.status === "discrepancy").length,
    verificationScript: typeof o.verificationScript === "string" ? o.verificationScript : "",
    sandboxExecuted: Boolean(o.sandboxExecuted),
    ...(typeof o.sandboxExitCode === "number" ? { sandboxExitCode: o.sandboxExitCode } : {}),
    ...(typeof o.sandboxStdout === "string" ? { sandboxStdout: o.sandboxStdout.slice(0, 8_000) } : {}),
    ...(typeof o.sandboxStderr === "string" ? { sandboxStderr: o.sandboxStderr.slice(0, 4_000) } : {}),
    ...(typeof o.sandboxProvider === "string" ? { sandboxProvider: o.sandboxProvider } : {}),
    ...(o.privacyLocalOnly ? { privacyLocalOnly: true } : {}),
    ...(typeof o.model === "string" ? { model: o.model } : {}),
    createdAt: typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : now,
    updatedAt: typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : now,
  };
}

/* ==========================================================================
 * FR-27.2: Valid Jupyter Notebook v4 (`.ipynb`) Builder & Validator
 * ========================================================================== */

/**
 * Splits multi-line cell source text into exact Jupyter `nbformat: 4` source line arrays:
 * every line except the final line ends with `"\n"`.
 */
export function normalizeNotebookSourceLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!normalized) return [];
  const rawLines = normalized.split("\n");
  return rawLines.map((line, idx) => (idx < rawLines.length - 1 ? `${line}\n` : line));
}

function makeNotebookCellId(seed: string, index: number): string {
  const slug = seed.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16);
  const base = slug.length >= 4 ? `${slug}-${index + 1}` : `prism-cell-${index + 1}`;
  return base.slice(0, 64);
}

/**
 * Builds a clean filename slug `<paper-slug>-toy-repro.ipynb`.
 */
export function buildToyReproFilename(paperTitle: string, targetFocus?: string): string {
  const raw = `${paperTitle} ${targetFocus ?? ""}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const trimmed = raw.slice(0, 44).replace(/-+$/, "") || "paper";
  return `${trimmed}-toy-repro.ipynb`;
}

/**
 * Serializes `ToyReproCellSpec[]` into a strictly valid Jupyter Notebook v4 (`nbformat: 4`,
 * `nbformat_minor: 5`) JSON object compatible with JupyterLab, Jupyter Notebook, VS Code, and Colab.
 */
export function buildJupyterNotebookV4(input: {
  paperTitle: string;
  authorsYear?: string;
  title: string;
  summary?: string;
  targetFocus?: string;
  dependencies?: string[];
  cells: readonly ToyReproCellSpec[];
  sandboxValidated?: boolean;
  sandboxStdout?: string;
  sandboxStderr?: string;
  sandboxPlotPngs?: Array<{ mimeType: string; dataBase64: string; caption?: string }>;
}): JupyterNotebookV4 {
  const nbCells: JupyterNotebookCell[] = [];

  // Prepend a clean paper-metadata header Markdown cell if the first cell isn't already a title header
  const firstIsTitleHeader =
    input.cells.length > 0 &&
    input.cells[0]!.kind === "markdown" &&
    /^#\s+/.test(input.cells[0]!.content.trim());

  if (!firstIsTitleHeader) {
    const headerLines = [
      `# ${input.title}`,
      ``,
      `> **Paper:** ${input.paperTitle}${input.authorsYear ? ` (${input.authorsYear})` : ""}`,
    ];
    if (input.targetFocus) {
      headerLines.push(`> **Target:** ${input.targetFocus}`);
    }
    if (input.dependencies && input.dependencies.length > 0) {
      headerLines.push(`> **Dependencies:** \`${input.dependencies.join("`, `")}\``);
    }
    if (input.summary) {
      headerLines.push(``, input.summary);
    }
    nbCells.push({
      id: makeNotebookCellId("prism-header", 0),
      cell_type: "markdown",
      metadata: { prism_role: "header" },
      source: normalizeNotebookSourceLines(headerLines.join("\n")),
    });
  }

  let execCount = 1;
  const lastCodeIndex = (() => {
    for (let i = input.cells.length - 1; i >= 0; i -= 1) {
      if (input.cells[i]!.kind === "code") return i;
    }
    return -1;
  })();

  input.cells.forEach((spec, idx) => {
    const cellIdx = nbCells.length;
    if (spec.kind === "markdown") {
      const refTag =
        spec.paperRef || spec.pageNumber
          ? `\n\n*Reference: ${[spec.paperRef, spec.pageNumber ? `p. ${spec.pageNumber}` : ""].filter(Boolean).join(" · ")}*`
          : "";
      const body = spec.content.trim();
      const needsRefFooter = Boolean(refTag) && !body.includes(spec.paperRef ?? "___none___");
      nbCells.push({
        id: makeNotebookCellId(spec.id || `md-${idx}`, cellIdx),
        cell_type: "markdown",
        metadata: {
          prism_title: spec.title,
          ...(spec.paperRef ? { prism_paper_ref: spec.paperRef } : {}),
          ...(spec.pageNumber ? { prism_page: spec.pageNumber } : {}),
        },
        source: normalizeNotebookSourceLines(`${body}${needsRefFooter ? refTag : ""}`),
      });
    } else {
      const outputs: JupyterNotebookOutput[] = [];
      const cellStdout =
        spec.stdout?.trim() ||
        (idx === lastCodeIndex && input.sandboxValidated && input.sandboxStdout?.trim()
          ? input.sandboxStdout.trim()
          : "");
      if (cellStdout) {
        outputs.push({
          output_type: "stream",
          name: "stdout",
          text: normalizeNotebookSourceLines(cellStdout),
        });
      }
      if (idx === lastCodeIndex && input.sandboxStderr?.trim()) {
        outputs.push({
          output_type: "stream",
          name: "stderr",
          text: normalizeNotebookSourceLines(input.sandboxStderr.trim()),
        });
      }
      if (idx === lastCodeIndex && input.sandboxValidated && input.sandboxPlotPngs?.length) {
        for (const plot of input.sandboxPlotPngs.slice(0, 2)) {
          // Keep embedded display_data images bounded (~450 KB base64 max) so .ipynb remains lightweight
          if (plot.dataBase64 && plot.dataBase64.length <= 450_000) {
            const mime = plot.mimeType === "image/jpeg" ? "image/jpeg" : "image/png";
            outputs.push({
              output_type: "display_data",
              data: {
                [mime]: plot.dataBase64,
                "text/plain": [plot.caption ? `<Figure: ${plot.caption}>` : "<Figure>"],
              },
              metadata: {},
            });
          }
        }
      }
      const headerComment =
        spec.paperRef || spec.pageNumber
          ? `# ${spec.title} (${[spec.paperRef, spec.pageNumber ? `p. ${spec.pageNumber}` : ""].filter(Boolean).join(" · ")})\n`
          : "";
      const codeBody = spec.content.replace(/\r\n/g, "\n").trim();
      const fullCode =
        headerComment && !codeBody.startsWith("#") ? `${headerComment}${codeBody}` : codeBody;

      nbCells.push({
        id: makeNotebookCellId(spec.id || `code-${idx}`, cellIdx),
        cell_type: "code",
        execution_count: input.sandboxValidated ? execCount : null,
        metadata: {
          prism_title: spec.title,
          ...(spec.paperRef ? { prism_paper_ref: spec.paperRef } : {}),
          ...(spec.pageNumber ? { prism_page: spec.pageNumber } : {}),
        },
        source: normalizeNotebookSourceLines(fullCode),
        outputs,
      });
      if (input.sandboxValidated) execCount += 1;
    }
  });

  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: {
        display_name: "Python 3 (ipykernel)",
        language: "python",
        name: "python3",
      },
      language_info: {
        name: "python",
        version: "3.11",
        mimetype: "text/x-python",
        file_extension: ".py",
      },
      prism: {
        generator: "zotero-prism-toy-repro-lab",
        paperTitle: input.paperTitle,
        ...(input.authorsYear ? { authorsYear: input.authorsYear } : {}),
        sandboxValidated: Boolean(input.sandboxValidated),
      },
    },
    cells: nbCells,
  };
}

/**
 * Validates that a JSON string or parsed object conforms strictly to the Jupyter Notebook v4 schema
 * (`nbformat: 4`, `nbformat_minor >= 0`, valid `metadata.kernelspec`, valid `cells` array).
 */
export function validateJupyterNotebookV4(input: string | unknown): NotebookValidationResult {
  const errors: string[] = [];
  let obj: unknown = input;

  if (typeof input === "string") {
    try {
      obj = JSON.parse(input) as unknown;
    } catch (err) {
      return {
        valid: false,
        errors: [`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`],
        cellCount: 0,
        markdownCount: 0,
        codeCount: 0,
      };
    }
  }

  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return {
      valid: false,
      errors: ["Notebook root must be a JSON object."],
      cellCount: 0,
      markdownCount: 0,
      codeCount: 0,
    };
  }

  const root = obj as Record<string, unknown>;
  if (root.nbformat !== 4) {
    errors.push(`nbformat must be 4 (got ${String(root.nbformat)}).`);
  }
  if (typeof root.nbformat_minor !== "number" || !Number.isInteger(root.nbformat_minor) || root.nbformat_minor < 0) {
    errors.push(`nbformat_minor must be a non-negative integer.`);
  }

  if (!root.metadata || typeof root.metadata !== "object" || Array.isArray(root.metadata)) {
    errors.push("metadata must be an object.");
  } else {
    const meta = root.metadata as Record<string, unknown>;
    if (!meta.kernelspec || typeof meta.kernelspec !== "object") {
      errors.push("metadata.kernelspec is required.");
    } else {
      const ks = meta.kernelspec as Record<string, unknown>;
      if (typeof ks.name !== "string" || !ks.name.trim()) errors.push("metadata.kernelspec.name is required.");
      if (typeof ks.display_name !== "string" || !ks.display_name.trim()) {
        errors.push("metadata.kernelspec.display_name is required.");
      }
      if (typeof ks.language !== "string" || !ks.language.trim()) {
        errors.push("metadata.kernelspec.language is required.");
      }
    }
  }

  if (!Array.isArray(root.cells)) {
    return {
      valid: false,
      errors: [...errors, "cells must be an array."],
      cellCount: 0,
      markdownCount: 0,
      codeCount: 0,
    };
  }

  if (root.cells.length === 0) {
    errors.push("Notebook must contain at least one cell.");
  }

  let markdownCount = 0;
  let codeCount = 0;
  const seenIds = new Set<string>();

  root.cells.forEach((rawCell, idx) => {
    if (!rawCell || typeof rawCell !== "object" || Array.isArray(rawCell)) {
      errors.push(`cells[${idx}] must be an object.`);
      return;
    }
    const c = rawCell as Record<string, unknown>;
    if (c.cell_type !== "markdown" && c.cell_type !== "code" && c.cell_type !== "raw") {
      errors.push(`cells[${idx}].cell_type is invalid: ${String(c.cell_type)}.`);
    } else if (c.cell_type === "markdown") {
      markdownCount += 1;
    } else if (c.cell_type === "code") {
      codeCount += 1;
    }

    if (root.nbformat_minor === 5) {
      if (typeof c.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(c.id)) {
        errors.push(`cells[${idx}].id must be a valid 1-64 char nbformat 4.5 identifier.`);
      } else if (seenIds.has(c.id)) {
        errors.push(`cells[${idx}].id "${c.id}" is duplicated.`);
      } else {
        seenIds.add(c.id);
      }
    }

    if (!c.metadata || typeof c.metadata !== "object" || Array.isArray(c.metadata)) {
      errors.push(`cells[${idx}].metadata must be an object.`);
    }

    if (!Array.isArray(c.source) || !c.source.every((line) => typeof line === "string")) {
      errors.push(`cells[${idx}].source must be an array of strings.`);
    }

    if (c.cell_type === "code") {
      if (!Array.isArray(c.outputs)) {
        errors.push(`code cell cells[${idx}] must include an outputs array.`);
      }
      if (c.execution_count !== null && typeof c.execution_count !== "number") {
        errors.push(`code cell cells[${idx}].execution_count must be number or null.`);
      }
    }
  });

  if (codeCount === 0) {
    errors.push("Toy Reproduction Lab notebook should contain at least one executable code cell.");
  }

  return {
    valid: errors.length === 0,
    errors,
    cellCount: root.cells.length,
    markdownCount,
    codeCount,
  };
}

/**
 * Exports a `JupyterNotebookV4` into a clean `# %%` percent-format Python script runnable directly
 * via `python3 script.py` or interactively in VS Code / Spyder / Jupytext.
 */
export function exportNotebookToPythonScript(notebook: JupyterNotebookV4): string {
  const parts: string[] = [];
  for (const cell of notebook.cells) {
    const text = cell.source.join("").trimEnd();
    if (cell.cell_type === "markdown") {
      const commented = text
        .split("\n")
        .map((line) => (line.trim() ? `# ${line}` : `#`))
        .join("\n");
      parts.push(`# %% [markdown]\n${commented}`);
    } else {
      parts.push(`# %%\n${text}`);
    }
  }
  return `${parts.join("\n\n")}\n`;
}

/* ==========================================================================
 * FR-27.2 & FR-27.3: Toy Reproduction Lab Prompt Builders & Grounder
 * ========================================================================== */

export function buildToyReproMessages(input: {
  paperTitle: string;
  authorsYear?: string;
  contextText: string;
  focusHint?: string;
  seedEquationLatex?: string;
  responseLanguageInstruction?: string;
}): LlmChatMessage[] {
  const systemLines = [
    "You are Prism's **Toy Reproduction Lab** engineer — an expert scientific ML/mathematics programmer.",
    "Synthesize a clean, self-contained, immediately runnable **Jupyter Notebook (`.ipynb`)** that faithfully implements the paper's core equation, loss function, or algorithm on **synthetic toy data**.",
    "",
    "Return ONLY a single valid JSON object (no prose outside the JSON; markdown ```json fence is optional).",
    "CRITICAL JSON RULE: Escape every backslash inside JSON strings as `\\\\` (especially inside LaTeX math like `\\\\alpha`, `\\\\sum`, `\\\\frac{a}{b}`, and Python escapes like `\\\\n`).",
    "",
    "Required JSON schema:",
    "{",
    '  "title": "Concise notebook title (e.g., Toy Reproduction: Scaled Dot-Product Attention)",',
    '  "targetFocus": "Specific equation/algorithm implemented (e.g., Eq. (1) & Algorithm 1)",',
    '  "summary": "2-sentence overview of what the toy experiment reproduces and verifies on synthetic data.",',
    '  "dependencies": ["numpy", "matplotlib"],',
    '  "cells": [',
    "    {",
    '      "kind": "markdown",',
    '      "title": "Overview & Core Equation",',
    '      "paperRef": "Eq. (4)",',
    '      "pageNumber": 3,',
    '      "quoteSnippet": "Exact verbatim 6-22 word snippet from [Page 3]",',
    '      "content": "## 1. Paper Formulation\\n\\nExplain the math with KaTeX (`$...$` / `$$...$$`) and map variables to the paper."',
    "    },",
    "    {",
    '      "kind": "code",',
    '      "title": "Synthetic Data & Core Implementation",',
    '      "paperRef": "Algorithm 1",',
    '      "pageNumber": 4,',
    '      "quoteSnippet": "Exact verbatim snippet from [Page 4]",',
    '      "content": "import numpy as np\\n..."',
    "    }",
    "  ]",
    "}",
    "",
    "Strict Engineering Requirements:",
    "1. **100% Self-Contained & Fast (< 3 seconds):** Use ONLY Python standard library + `numpy` + `matplotlib` (use `scipy` only if truly essential; NEVER require PyTorch/TensorFlow/CUDA/HuggingFace/external downloads).",
    "2. **Deterministic Synthetic Data:** Always fix a random seed (`rng = np.random.default_rng(42)`) so results are 100% reproducible.",
    "3. **Line-by-Line Paper Traceability:** Alternate Markdown cells (explaining `Eq. (X)` / `Algorithm 1` with KaTeX math) and clean, commented Code cells mapping every symbol and step back to the paper.",
    "4. **Built-in Sanity Assertions & Verification Printout:** Include explicit `assert` checks (shape checks, gradient/convergence/invariance/bound checks) and clear `print(...)` summary outputs proving the implementation behaves as claimed in the paper.",
    "5. **Clean Sanity-Check Plot:** Include a compact final `matplotlib` code cell plotting the key convergence curve, sensitivity sweep, or toy comparison (calling `plt.tight_layout()` and `plt.savefig('toy_repro_sanity.png', dpi=140)` plus `plt.show()`).",
    "6. **4 to 8 cells total** — concise, pedagogical, bug-free Python 3 code.",
  ];

  if (input.responseLanguageInstruction) {
    systemLines.push("", input.responseLanguageInstruction);
  }

  const userLines = [
    `Paper: ${input.paperTitle}${input.authorsYear ? ` (${input.authorsYear})` : ""}`,
  ];
  if (input.focusHint) {
    userLines.push(`Requested Focus / Equation / Algorithm: ${input.focusHint}`);
  }
  if (input.seedEquationLatex) {
    userLines.push(`Target Equation LaTeX (from X-Ray Lens): $$${input.seedEquationLatex}$$`);
  }
  userLines.push(
    "",
    "Extracted paper pages (with `[Page N]` markers):",
    input.contextText,
  );

  return [
    { role: "system", parts: [{ type: "text", text: systemLines.join("\n") }] },
    { role: "user", parts: [{ type: "text", text: userLines.join("\n") }] },
  ];
}

/**
 * Constructs a focused prompt asking the cloud Code Execution sandbox to execute the synthesized
 * toy script verbatim and report exit status, stdout/stderr, and any fixed code cells if an error occurs (`FR-27.3`).
 */
export function buildToyReproSandboxValidationMessages(input: {
  paperTitle: string;
  targetFocus: string;
  pythonScript: string;
}): LlmChatMessage[] {
  return [
    {
      role: "system",
      parts: [
        {
          type: "text",
          text: [
            "You are Prism's **Toy Reproduction Sandbox Validator**.",
            "Execute the provided Python 3 toy reproduction script in your Code Execution sandbox.",
            "- If the script executes cleanly (exit code 0), verify the printed sanity checks and save any matplotlib figure so Prism can capture the plot inline.",
            "- If the script raises a runtime/syntax/import error, fix the bug, re-run until it exits with code 0, and return the repaired full Python script in `repairedPython` (keeping the `# %%` cell markers intact).",
            "",
            "After running the code in the sandbox, return ONLY a valid JSON object:",
            "{",
            '  "exitCode": 0,',
            '  "stdout": "Concise captured stdout output",',
            '  "stderr": "",',
            '  "repaired": false,',
            '  "repairedPython": "Only include when repaired=true; full fixed script preserving `# %%` markers"',
            "}",
          ].join("\n"),
        },
      ],
    },
    {
      role: "user",
      parts: [
        {
          type: "text",
          text: [
            `Paper: ${input.paperTitle}`,
            `Target: ${input.targetFocus}`,
            "",
            "Run and validate this self-contained toy reproduction script in Code Execution:",
            "```python",
            input.pythonScript,
            "```",
          ].join("\n"),
        },
      ],
    },
  ];
}

/**
 * Parses a repaired `# %%`-delimited Python script back into updated code cell contents
 * while preserving the original Markdown cells & paper citation anchors.
 */
export function applyRepairedPythonToCells(
  originalCells: readonly ToyReproCellSpec[],
  repairedPython: string,
): ToyReproCellSpec[] {
  const blocks = repairedPython
    .replace(/\r\n/g, "\n")
    .split(/^#\s*%%\s*(?:\[markdown\])?\s*$/gm)
    .map((b) => b.trim())
    .filter(Boolean);

  // Separate code blocks (blocks that aren't purely `#`-commented markdown)
  const codeBlocks = blocks.filter((blk) => {
    const nonEmptyLines = blk.split("\n").filter((l) => l.trim().length > 0);
    return nonEmptyLines.some((l) => !l.trim().startsWith("#"));
  });

  const codeCellCount = originalCells.filter((c) => c.kind === "code").length;
  if (codeBlocks.length === codeCellCount && codeCellCount > 0) {
    let codeCursor = 0;
    return originalCells.map((cell) => {
      if (cell.kind !== "code") return cell;
      const nextContent = codeBlocks[codeCursor]!;
      codeCursor += 1;
      return { ...cell, content: nextContent };
    });
  }

  // Fallback: keep all markdown cells and consolidate repaired executable code into the primary code cell
  const firstCodeIdx = originalCells.findIndex((c) => c.kind === "code");
  if (firstCodeIdx < 0) {
    return [
      ...originalCells,
      {
        id: `code-repaired-${createUuid().slice(0, 6)}`,
        kind: "code",
        title: "Validated Toy Implementation",
        content: repairedPython.trim(),
      },
    ];
  }
  return originalCells
    .filter((c, idx) => c.kind === "markdown" || idx === firstCodeIdx)
    .map((c, idx) =>
      c.kind === "code" && idx === firstCodeIdx ? { ...c, content: repairedPython.trim() } : c,
    );
}

/**
 * Parses the LLM's Toy Reproduction Lab JSON, grounds page references against real PDF pages,
 * compiles a strictly schema-valid `nbformat: 4` `.ipynb` file + `.py` script, and returns
 * the complete `ToyReproNotebookPayload`.
 */
export function parseAndGroundToyReproResponse(
  rawText: string,
  options: {
    pages: readonly MathAuditPageTextInput[];
    itemKey?: string;
    attachmentKey?: string;
    libraryID?: number;
    paperTitle: string;
    authorsYear?: string;
    focusHint?: string;
    privacyLocalOnly?: boolean;
    model?: string;
  },
): { payload: ToyReproNotebookPayload; citations: CitationAnchor[]; markdownSummary: string } | null {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed) return null;

  const rawCells = Array.isArray(parsed.cells) ? parsed.cells : [];
  const pageSpansCache = new Map<number, TextLayerSpan[]>();
  const citations: CitationAnchor[] = [];
  const seenCitKeys = new Set<string>();
  let citCounter = 1;

  const cells: ToyReproCellSpec[] = [];
  for (let i = 0; i < rawCells.length; i += 1) {
    const item = rawCells[i];
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const kind: "markdown" | "code" = o.kind === "markdown" || o.cell_type === "markdown" ? "markdown" : "code";
    const content = typeof o.content === "string" ? o.content.replace(/\r\n/g, "\n").trim() : "";
    if (!content) continue;
    const pageNum = finiteNumber(o.pageNumber);
    const quoteSnippet = cleanShortString(o.quoteSnippet, 260) || undefined;

    const g = groundPageQuote({
      pageNumber: pageNum && pageNum >= 1 ? Math.floor(pageNum) : undefined,
      quoteSnippet,
      pages: options.pages,
      pageSpansCache,
      itemKey: options.itemKey,
      attachmentKey: options.attachmentKey,
      paperTitle: options.paperTitle,
      authorsYear: options.authorsYear,
    });

    let registeredCit: CitationAnchor | undefined;
    if (g.citation) {
      const cKey = `${g.citation.itemKey}:${g.citation.pageNumber}:${(g.citation.quoteSnippet ?? "").slice(0, 48)}`;
      const existing = citations.find(
        (c) => `${c.itemKey}:${c.pageNumber}:${(c.quoteSnippet ?? "").slice(0, 48)}` === cKey,
      );
      if (existing) {
        registeredCit = existing;
      } else if (!seenCitKeys.has(cKey)) {
        seenCitKeys.add(cKey);
        registeredCit = { ...g.citation, id: String(citCounter) };
        citCounter += 1;
        citations.push(registeredCit);
      }
    }

    cells.push({
      id: cleanShortString(o.id, 48) || `cell-${i + 1}-${createUuid().slice(0, 6)}`,
      kind,
      title:
        cleanShortString(o.title, 160) ||
        (kind === "markdown" ? `Notes ${i + 1}` : `Code Block ${i + 1}`),
      paperRef: cleanShortString(o.paperRef, 80) || undefined,
      pageNumber: g.pageNumber ?? (pageNum && pageNum >= 1 ? Math.floor(pageNum) : undefined),
      quoteSnippet: g.quoteSnippet ?? quoteSnippet,
      verified: g.verified,
      citation: registeredCit,
      content,
    });
  }

  if (!cells.some((c) => c.kind === "code")) {
    return null;
  }

  const title =
    cleanShortString(parsed.title, 180) || `Toy Reproduction Lab: ${options.paperTitle}`;
  const targetFocus =
    cleanShortString(parsed.targetFocus, 160) || options.focusHint || "Core Paper Method";
  const summary =
    cleanShortString(parsed.summary, 600) ||
    `Self-contained synthetic-data Jupyter notebook reproducing ${targetFocus}.`;
  const dependencies = Array.isArray(parsed.dependencies)
    ? parsed.dependencies
        .filter((d): d is string => typeof d === "string" && d.trim().length > 0)
        .map((d) => d.trim())
        .slice(0, 12)
    : ["numpy", "matplotlib"];

  const notebook = buildJupyterNotebookV4({
    paperTitle: options.paperTitle,
    authorsYear: options.authorsYear,
    title,
    summary,
    targetFocus,
    dependencies,
    cells,
    sandboxValidated: false,
  });
  const notebookJson = JSON.stringify(notebook, null, 2);
  const pythonScript = exportNotebookToPythonScript(notebook);
  const filename = buildToyReproFilename(options.paperTitle, targetFocus);
  const now = Date.now();

  const payload: ToyReproNotebookPayload = {
    id: `toy-${createUuid().slice(0, 10)}`,
    itemKey: options.itemKey,
    attachmentKey: options.attachmentKey,
    libraryID: options.libraryID,
    paperTitle: options.paperTitle,
    authorsYear: options.authorsYear,
    title,
    summary,
    targetFocus,
    filename,
    byteSize: new TextEncoder().encode(notebookJson).byteLength,
    dependencies: dependencies.length > 0 ? dependencies : ["numpy", "matplotlib"],
    cells,
    notebookJson,
    pythonScript,
    sandboxValidated: false,
    citations,
    ...(options.privacyLocalOnly ? { privacyLocalOnly: true } : {}),
    ...(options.model ? { model: options.model } : {}),
    createdAt: now,
    updatedAt: now,
  };

  return {
    payload,
    citations,
    markdownSummary: exportToyReproSummaryMarkdown(payload),
  };
}

/**
 * Rebuilds the `.ipynb` JSON and `.py` script after cloud Code Execution sandbox validation
 * (incorporating captured stdout/stderr and any auto-repaired Python code).
 */
export function attachSandboxValidationToToyRepro(
  payload: ToyReproNotebookPayload,
  validation: {
    validated: boolean;
    exitCode?: number;
    stdout?: string;
    stderr?: string;
    providerName?: string;
    repairedPython?: string;
    repairAttempts?: number;
    plotImages?: Array<{ mimeType: string; dataBase64: string; caption?: string }>;
  },
): ToyReproNotebookPayload {
  const nextCells =
    validation.repairedPython && validation.repairedPython.trim().length > 20
      ? applyRepairedPythonToCells(payload.cells, validation.repairedPython)
      : payload.cells;

  const notebook = buildJupyterNotebookV4({
    paperTitle: payload.paperTitle,
    authorsYear: payload.authorsYear,
    title: payload.title,
    summary: payload.summary,
    targetFocus: payload.targetFocus,
    dependencies: payload.dependencies,
    cells: nextCells,
    sandboxValidated: validation.validated,
    sandboxStdout: validation.stdout,
    sandboxStderr: validation.stderr,
    sandboxPlotPngs: validation.plotImages,
  });

  const notebookJson = JSON.stringify(notebook, null, 2);
  const pythonScript = exportNotebookToPythonScript(notebook);

  return {
    ...payload,
    cells: nextCells,
    notebookJson,
    pythonScript,
    byteSize: new TextEncoder().encode(notebookJson).byteLength,
    sandboxValidated: validation.validated,
    ...(typeof validation.exitCode === "number" ? { sandboxExitCode: validation.exitCode } : {}),
    ...(validation.stdout ? { sandboxStdout: validation.stdout.slice(0, 8_000) } : {}),
    ...(validation.stderr ? { sandboxStderr: validation.stderr.slice(0, 4_000) } : {}),
    ...(validation.providerName ? { sandboxProvider: validation.providerName } : {}),
    ...(typeof validation.repairAttempts === "number"
      ? { sandboxRepairAttempts: validation.repairAttempts }
      : {}),
    updatedAt: Date.now(),
  };
}

export function exportToyReproSummaryMarkdown(payload: ToyReproNotebookPayload): string {
  const mdCount = payload.cells.filter((c) => c.kind === "markdown").length;
  const codeCount = payload.cells.filter((c) => c.kind === "code").length;
  const status = payload.sandboxValidated
    ? `Sandbox Verified (exit ${payload.sandboxExitCode ?? 0})`
    : payload.privacyLocalOnly
      ? "Offline Local Notebook (Privacy Guardrail)"
      : "Self-Contained Notebook (.ipynb v4)";

  const lines = [
    `# ${payload.title}`,
    ``,
    `**Paper:** ${payload.paperTitle}${payload.authorsYear ? ` (${payload.authorsYear})` : ""}`,
    `**Target:** ${payload.targetFocus} · **File:** \`${payload.filename}\` (${mdCount} Markdown + ${codeCount} Code cells · ${status})`,
    ``,
    payload.summary,
  ];
  if (payload.sandboxStdout?.trim()) {
    lines.push(``, `### Sandbox Verification Output`, "```text", payload.sandboxStdout.trim(), "```");
  }
  return lines.join("\n").trim();
}

export function sanitizeToyReproPayload(raw: unknown): ToyReproNotebookPayload | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.id !== "string" ||
    typeof o.paperTitle !== "string" ||
    typeof o.filename !== "string" ||
    typeof o.notebookJson !== "string" ||
    !Array.isArray(o.cells)
  ) {
    return undefined;
  }

  const cells: ToyReproCellSpec[] = [];
  for (const rawCell of o.cells) {
    if (!rawCell || typeof rawCell !== "object") continue;
    const c = rawCell as Record<string, unknown>;
    if (typeof c.id !== "string" || typeof c.content !== "string") continue;
    cells.push({
      id: c.id,
      kind: c.kind === "markdown" ? "markdown" : "code",
      title: typeof c.title === "string" ? c.title : "Cell",
      ...(typeof c.paperRef === "string" ? { paperRef: c.paperRef } : {}),
      ...(typeof c.pageNumber === "number" && Number.isFinite(c.pageNumber)
        ? { pageNumber: Math.floor(c.pageNumber) }
        : {}),
      ...(typeof c.quoteSnippet === "string" ? { quoteSnippet: c.quoteSnippet } : {}),
      ...(typeof c.verified === "boolean" ? { verified: c.verified } : {}),
      ...(c.citation && typeof c.citation === "object" ? { citation: c.citation as CitationAnchor } : {}),
      content: c.content,
      ...(typeof c.stdout === "string" ? { stdout: c.stdout.slice(0, 4_000) } : {}),
    });
  }

  const now = Date.now();
  return {
    id: o.id,
    ...(typeof o.itemKey === "string" ? { itemKey: o.itemKey } : {}),
    ...(typeof o.attachmentKey === "string" ? { attachmentKey: o.attachmentKey } : {}),
    ...(typeof o.libraryID === "number" && Number.isFinite(o.libraryID) ? { libraryID: o.libraryID } : {}),
    paperTitle: o.paperTitle,
    ...(typeof o.authorsYear === "string" ? { authorsYear: o.authorsYear } : {}),
    title: typeof o.title === "string" ? o.title : `Toy Reproduction Lab: ${o.paperTitle}`,
    summary: typeof o.summary === "string" ? o.summary : "",
    targetFocus: typeof o.targetFocus === "string" ? o.targetFocus : "Core Paper Method",
    filename: o.filename,
    byteSize:
      typeof o.byteSize === "number" && Number.isFinite(o.byteSize)
        ? o.byteSize
        : new TextEncoder().encode(o.notebookJson).byteLength,
    dependencies: Array.isArray(o.dependencies)
      ? o.dependencies.filter((d): d is string => typeof d === "string")
      : ["numpy", "matplotlib"],
    cells,
    notebookJson: o.notebookJson,
    pythonScript: typeof o.pythonScript === "string" ? o.pythonScript : "",
    sandboxValidated: Boolean(o.sandboxValidated),
    ...(typeof o.sandboxExitCode === "number" ? { sandboxExitCode: o.sandboxExitCode } : {}),
    ...(typeof o.sandboxStdout === "string" ? { sandboxStdout: o.sandboxStdout.slice(0, 8_000) } : {}),
    ...(typeof o.sandboxStderr === "string" ? { sandboxStderr: o.sandboxStderr.slice(0, 4_000) } : {}),
    ...(typeof o.sandboxProvider === "string" ? { sandboxProvider: o.sandboxProvider } : {}),
    ...(typeof o.sandboxRepairAttempts === "number"
      ? { sandboxRepairAttempts: o.sandboxRepairAttempts }
      : {}),
    ...(Array.isArray(o.citations) ? { citations: o.citations as CitationAnchor[] } : {}),
    ...(o.privacyLocalOnly ? { privacyLocalOnly: true } : {}),
    ...(typeof o.model === "string" ? { model: o.model } : {}),
    createdAt: typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : now,
    updatedAt: typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : now,
  };
}
