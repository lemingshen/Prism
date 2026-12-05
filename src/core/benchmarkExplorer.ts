/**
 * Pure TypeScript Engine for Epic 26 — Live SOTA & Pareto Benchmark Explorer.
 *
 * Responsibilities (zero Zotero / DOM dependencies — 100% unit-testable in Vitest):
 * - FR-26.1: Quantitative Normalization & Unit Harmonization Engine (%, ratio, B/M/K params,
 *   ms/s/us latency, PFLOPs/TFLOPs/GFLOPs/MFLOPs, MB/GB/TB memory, throughput, +/- stdDev)
 * - Exact monotonic SOTA Timeline frontier envelope & 2D Pareto-optimal frontier solver
 *   across all 4 optimization quadrants (`higherIsBetter` true/false on both X and Y)
 * - Grouped Method Comparison statistics (Bar means & Box-and-Whisker quartiles)
 * - FR-26.2: Provenance-backed comparability auditing (unit ambiguity + mixed evaluation splits)
 * - Zero-LLM instant converter from Research Extraction Matrix (`buildBenchmarkDatasetFromMatrix`)
 * - LLM multi-paper benchmark extraction prompt builder & resilient parser
 * - FR-26.3: Publication-grade offline exporters (CSV, Standalone SVG, Python Matplotlib, LaTeX PGFPlots)
 */

import type {
  BenchmarkChartMode,
  BenchmarkComparabilityWarning,
  BenchmarkConfidence,
  BenchmarkDataPoint,
  BenchmarkExplorerDataset,
  BenchmarkGroupBy,
  BenchmarkGroupedStyle,
  BenchmarkSecondaryAxisMeta,
  BenchmarkSecondaryMetricValue,
  BenchmarkSourcePaperMeta,
  ExtractionTableState,
  LlmChatMessage,
} from "./types";

export const MAX_BENCHMARK_PAPERS = 40;

export interface ParsedQuantitativeValue {
  value: number;
  stdDev?: number;
  unit: string;
  canonicalKind:
    | "percent"
    | "ratio"
    | "params_m"
    | "latency_ms"
    | "flops_g"
    | "memory_gb"
    | "throughput"
    | "number";
  rawValue: string;
  unitNote?: string;
}

export interface BenchmarkPaperPagesInput {
  meta: BenchmarkSourcePaperMeta;
  pages: Array<{ pageNumber: number; text: string }>;
}

const LOWER_IS_BETTER_RE =
  /\b(error|err|loss|perplexity|ppl|wer|cer|fid|kid|mae|mse|rmse|mape|latency|delay|runtime|inference\s*time|time|param|params|parameters|flops|gflops|tflops|macs|gmacs|memory|vram|ram|size|footprint|cost|energy|power|watts|joules|eer|bpc|bpb|hallucination|toxicity|regret|distance|divergence|kl|overhead|communication|bytes)\b/i;

const HIGHER_IS_BETTER_RE =
  /\b(acc|accuracy|top-?1|top-?5|f1|bleu|rouge|meteor|cider|spice|auc|auroc|auprc|map|ap|ap50|ap75|psnr|ssim|iou|miou|dice|recall|precision|throughput|fps|tok\/s|tokens\/s|samples\/s|speedup|pass@|win\s*rate|elo|score|r2|r\^2|ndcg|mrr|spearman|pearson|em|exact\s*match|success|reward|return|utility|gain|compression\s*ratio)\b/i;

const PERCENT_METRIC_HINT_RE =
  /\b(acc|accuracy|top-?1|top-?5|f1|recall|precision|auroc|auprc|auc|map|ap|iou|miou|dice|em|exact\s*match|win\s*rate|pass@|error\s*rate|wer|cer|eer|success\s*rate|hit@)\b/i;

const SECONDARY_AXIS_HINTS: Array<{
  key: string;
  label: string;
  unit: string;
  higherIsBetter: boolean;
  suggestLogScale: boolean;
  re: RegExp;
}> = [
  {
    key: "params",
    label: "Parameters",
    unit: "M params",
    higherIsBetter: false,
    suggestLogScale: true,
    re: /\b(param|params|parameters|model\s*size|#params)\b/i,
  },
  {
    key: "latencyMs",
    label: "Latency",
    unit: "ms",
    higherIsBetter: false,
    suggestLogScale: true,
    re: /\b(latency|inference\s*time|runtime|time\s*\(ms\)|delay|ms\/img|ms\/tok)\b/i,
  },
  {
    key: "computeFlops",
    label: "Compute",
    unit: "GFLOPs",
    higherIsBetter: false,
    suggestLogScale: true,
    re: /\b(flops|gflops|tflops|pflops|mflops|macs|gmacs|compute)\b/i,
  },
  {
    key: "memoryGb",
    label: "Memory / VRAM",
    unit: "GB",
    higherIsBetter: false,
    suggestLogScale: true,
    re: /\b(memory|vram|gpu\s*mem|ram|footprint)\b/i,
  },
  {
    key: "throughput",
    label: "Throughput",
    unit: "items/s",
    higherIsBetter: true,
    suggestLogScale: true,
    re: /\b(throughput|fps|tok\/s|tokens\/s|samples\/s|imgs\/s|speed)\b/i,
  },
];

export const BUILTIN_SECONDARY_AXES: Record<string, BenchmarkSecondaryAxisMeta> = {
  year: {
    key: "year",
    label: "Publication Year",
    unit: "",
    higherIsBetter: false,
    suggestLogScale: false,
  },
  params: {
    key: "params",
    label: "Parameters",
    unit: "M params",
    higherIsBetter: false,
    suggestLogScale: true,
  },
  latencyMs: {
    key: "latencyMs",
    label: "Latency",
    unit: "ms",
    higherIsBetter: false,
    suggestLogScale: true,
  },
  computeFlops: {
    key: "computeFlops",
    label: "Compute",
    unit: "GFLOPs",
    higherIsBetter: false,
    suggestLogScale: true,
  },
  memoryGb: {
    key: "memoryGb",
    label: "Memory / VRAM",
    unit: "GB",
    higherIsBetter: false,
    suggestLogScale: true,
  },
  throughput: {
    key: "throughput",
    label: "Throughput",
    unit: "items/s",
    higherIsBetter: true,
    suggestLogScale: true,
  },
};

/**
 * Infers optimization direction (`higherIsBetter`) from metric name semantics.
 */
export function inferHigherIsBetter(metricName: string, unitHint?: string): boolean {
  const combined = `${metricName} ${unitHint ?? ""}`.trim();
  if (!combined) return true;
  if (LOWER_IS_BETTER_RE.test(combined)) {
    // Handle edge case like "error reduction" or "latency speedup"
    if (/\b(speedup|reduction|improvement)\b/i.test(combined)) return true;
    return false;
  }
  if (HIGHER_IS_BETTER_RE.test(combined)) return true;
  return true;
}

/**
 * Cleans markdown formatting & normalizes unicode minus/plus-minus symbols.
 */
function cleanNumericRaw(raw: string): string {
  return raw
    .replace(/\*\*/g, "")
    .replace(/[`_~]/g, "")
    .replace(/−|–|—/g, "-")
    .replace(/\(\s*(?:±|\+\/-)\s*([0-9.]+)\s*\)/g, " ± $1")
    .replace(/±|\+\/-/g, "±")
    .replace(/,/g, "")
    .trim();
}

const EMBEDDED_UNIT_RE =
  /(?:^|[\s(:=])([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(?:±\s*(\d+(?:\.\d+)?|\.\d+))?\s*(%|pflops|tflops|gflops|mflops|flops|gmacs|macs|ms|µs|μs|us|sec|secs|seconds|min|mins|tb|tib|gb|gib|mb|mib|kb|tok\/s|tokens\/s|samples\/s|imgs\/s|fps|pts|dB)(?=$|[\s),;/])/i;

const EMBEDDED_PARAM_RE =
  /(?:^|[\s(:=])([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:±\s*(\d+(?:\.\d+)?|\.\d+))?\s*(T|B|M|K)\s*(?:params?|parameters?)?(?=$|[\s),;/])/i;

const REF_PREFIX_RE = /\b(?:table|fig\.?|figure|sec\.?|section|eq\.?|equation|page|p\.|top-?1|top-?5|bleu-?4|rouge-?[12l]|pass@\d+|hit@\d+|f1)\b/gi;

/**
 * FR-26.1: Quantitative Normalization & Unit Harmonization Parser.
 * Parses percentages, ratios, parameter counts (`7B`, `700M`, `1.2e9`, `125K`),
 * latency (`ms`, `s`, `µs`), FLOPs (`GFLOPs`, `TFLOPs`, `PFLOPs`), memory (`MB`, `GB`, `TB`),
 * throughput (`tok/s`, `FPS`), and `±` error bars into canonical numeric values.
 */
export function parseQuantitativeValue(
  rawInput: string | number | null | undefined,
  metricHint = "",
): ParsedQuantitativeValue | null {
  if (typeof rawInput === "number") {
    if (!Number.isFinite(rawInput)) return null;
    const rawStr = String(rawInput);
    const hintLower = metricHint.toLowerCase();
    if (SECONDARY_AXIS_HINTS[0]!.re.test(hintLower)) {
      if (rawInput >= 1e5) {
        return {
          value: rawInput / 1e6,
          unit: "M params",
          canonicalKind: "params_m",
          rawValue: rawStr,
        };
      }
      return {
        value: rawInput,
        unit: "M params",
        canonicalKind: "params_m",
        rawValue: rawStr,
      };
    }
    if (PERCENT_METRIC_HINT_RE.test(hintLower) && rawInput > 0 && rawInput <= 1) {
      return {
        value: rawInput,
        unit: "ratio",
        canonicalKind: "ratio",
        rawValue: rawStr,
      };
    }
    return {
      value: rawInput,
      unit: "",
      canonicalKind: "number",
      rawValue: rawStr,
    };
  }

  if (typeof rawInput !== "string") return null;
  const original = rawInput.trim();
  if (!original) return null;
  if (/^(n\/a|na|not reported|none|—|-|\?)$/i.test(original)) return null;

  const cleaned = cleanNumericRaw(original);
  const hintLower = metricHint.toLowerCase();

  // Match optional leading ~/<>/+ then number, optional ± stdDev, then trailing unit token
  const numRe =
    /^[~≈<>≤≥\s]*([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(?:±\s*(\d+(?:\.\d+)?|\.\d+))?\s*([a-zA-Z%µμ/°²³^0-9.\- ]*)$/;
  const match = cleaned.match(numRe);
  if (match) {
    const baseNum = Number(match[1]);
    const unitTok = (match[3] ?? "").trim();
    // Reject purely descriptive trailing text unless unit token is short / valid unit
    if (Number.isFinite(baseNum) && unitTok.length <= 24) {
      const stdDev = match[2] ? Number(match[2]) : undefined;
      return normalizeParsedUnit(baseNum, stdDev, unitTok, original, hintLower);
    }
  }

  // Strip structural references ("Table 2", "Top-1", "BLEU-4") so embedded matching never grabs their digits
  const stripped = cleaned.replace(REF_PREFIX_RE, " ");

  // 1) Prefer an explicitly unit-qualified quantitative value inside descriptive cells (e.g. "Achieves 91.4 ± 0.2% on val")
  const unitHit = stripped.match(EMBEDDED_UNIT_RE);
  if (unitHit) {
    const baseNum = Number(unitHit[1]);
    if (Number.isFinite(baseNum)) {
      const stdDev = unitHit[2] ? Number(unitHit[2]) : undefined;
      return normalizeParsedUnit(baseNum, stdDev, (unitHit[3] ?? "").trim(), original, hintLower);
    }
  }

  // 2) Parameter scale token when column hints parameters or explicitly says "params"
  if (/\b(param|params|parameters|model\s*size|#params)\b/i.test(`${hintLower} ${original}`)) {
    const paramHit = stripped.match(EMBEDDED_PARAM_RE);
    if (paramHit) {
      const baseNum = Number(paramHit[1]);
      if (Number.isFinite(baseNum)) {
        const stdDev = paramHit[2] ? Number(paramHit[2]) : undefined;
        return normalizeParsedUnit(baseNum, stdDev, (paramHit[3] ?? "").trim(), original, hintLower);
      }
    }
  }

  // 3) For short numeric-leading annotations like "84.2 (val)" or "0.912 [test]" — avoid model identifiers like "ResNet-50" or "GPT-4"
  const leadingNum = cleaned.match(
    /^[~≈<>≤≥\s]*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:±\s*(\d+(?:\.\d+)?|\.\d+))?\s*(?:\(|\[|$)/,
  );
  if (leadingNum) {
    const baseNum = Number(leadingNum[1]);
    if (Number.isFinite(baseNum)) {
      const stdDev = leadingNum[2] ? Number(leadingNum[2]) : undefined;
      return normalizeParsedUnit(baseNum, stdDev, "", original, hintLower);
    }
  }

  return null;
}

function normalizeParsedUnit(
  baseNum: number,
  stdDev: number | undefined,
  rawUnit: string,
  original: string,
  hintLower: string,
): ParsedQuantitativeValue {
  const u = rawUnit.toLowerCase().replace(/\s+/g, " ").trim();
  const compact = u.replace(/\s+/g, "");

  // 1) Percentages
  if (compact.startsWith("%") || compact === "pct" || compact === "percent") {
    return {
      value: baseNum,
      stdDev: Number.isFinite(stdDev) ? stdDev : undefined,
      unit: "%",
      canonicalKind: "percent",
      rawValue: original,
    };
  }

  // 2) FLOPs / MACs → GFLOPs
  if (/(pflops?|petaflops?)/i.test(compact)) {
    return {
      value: baseNum * 1e6,
      stdDev: stdDev ? stdDev * 1e6 : undefined,
      unit: "GFLOPs",
      canonicalKind: "flops_g",
      rawValue: original,
    };
  }
  if (/(tflops?|teraflops?|tmacs?)/i.test(compact)) {
    return {
      value: baseNum * 1e3,
      stdDev: stdDev ? stdDev * 1e3 : undefined,
      unit: "GFLOPs",
      canonicalKind: "flops_g",
      rawValue: original,
    };
  }
  if (/(gflops?|gigaflops?|gmacs?)/i.test(compact)) {
    return {
      value: baseNum,
      stdDev,
      unit: "GFLOPs",
      canonicalKind: "flops_g",
      rawValue: original,
    };
  }
  if (/(mflops?|megaflops?|mmacs?)/i.test(compact)) {
    return {
      value: baseNum / 1e3,
      stdDev: stdDev ? stdDev / 1e3 : undefined,
      unit: "GFLOPs",
      canonicalKind: "flops_g",
      rawValue: original,
    };
  }
  if (/^(flops?|macs?)$/i.test(compact) || (/\bflops?\b/.test(hintLower) && baseNum >= 1e7)) {
    return {
      value: baseNum / 1e9,
      stdDev: stdDev ? stdDev / 1e9 : undefined,
      unit: "GFLOPs",
      canonicalKind: "flops_g",
      rawValue: original,
    };
  }

  // 3) Memory / VRAM → GB
  if (/^(tb|tib)$/.test(compact)) {
    return {
      value: baseNum * 1024,
      stdDev: stdDev ? stdDev * 1024 : undefined,
      unit: "GB",
      canonicalKind: "memory_gb",
      rawValue: original,
    };
  }
  if (/^(gb|gib)$/.test(compact)) {
    return {
      value: baseNum,
      stdDev,
      unit: "GB",
      canonicalKind: "memory_gb",
      rawValue: original,
    };
  }
  if (/^(mb|mib)$/.test(compact)) {
    return {
      value: baseNum / 1024,
      stdDev: stdDev ? stdDev / 1024 : undefined,
      unit: "GB",
      canonicalKind: "memory_gb",
      rawValue: original,
    };
  }
  if (/^(kb|kib)$/.test(compact)) {
    return {
      value: baseNum / (1024 * 1024),
      stdDev: stdDev ? stdDev / (1024 * 1024) : undefined,
      unit: "GB",
      canonicalKind: "memory_gb",
      rawValue: original,
    };
  }

  // 4) Latency / Runtime → ms
  if (/^(µs|μs|us|microsec|microseconds)$/.test(compact)) {
    return {
      value: baseNum / 1000,
      stdDev: stdDev ? stdDev / 1000 : undefined,
      unit: "ms",
      canonicalKind: "latency_ms",
      rawValue: original,
    };
  }
  if (/^(ms|msec|msecs|milliseconds|ms\/img|ms\/tok|ms\/sample)$/.test(compact)) {
    return {
      value: baseNum,
      stdDev,
      unit: "ms",
      canonicalKind: "latency_ms",
      rawValue: original,
    };
  }
  if (/^(s|sec|secs|second|seconds|s\/img|s\/tok)$/.test(compact)) {
    return {
      value: baseNum * 1000,
      stdDev: stdDev ? stdDev * 1000 : undefined,
      unit: "ms",
      canonicalKind: "latency_ms",
      rawValue: original,
    };
  }
  if (/^(min|mins|minute|minutes)$/.test(compact)) {
    return {
      value: baseNum * 60_000,
      stdDev: stdDev ? stdDev * 60_000 : undefined,
      unit: "ms",
      canonicalKind: "latency_ms",
      rawValue: original,
    };
  }

  // 5) Throughput
  if (/(tok\/s|tokens\/s|token\/s|samples\/s|imgs\/s|images\/s|fps|it\/s|req\/s|qps)/i.test(compact)) {
    const isK = /^k/.test(compact);
    const val = isK ? baseNum * 1000 : baseNum;
    const cleanUnit = rawUnit.replace(/^k\s*/i, "").trim() || "items/s";
    return {
      value: val,
      stdDev: stdDev ? (isK ? stdDev * 1000 : stdDev) : undefined,
      unit: cleanUnit,
      canonicalKind: "throughput",
      rawValue: original,
    };
  }

  // 6) Parameter counts → M params
  const isParamHint = /\b(param|params|parameters|model\s*size|#params)\b/i.test(hintLower);
  if (/^(t|trillion|t\s*params?)$/.test(u) && (isParamHint || u.includes("param"))) {
    return {
      value: baseNum * 1_000_000,
      stdDev: stdDev ? stdDev * 1_000_000 : undefined,
      unit: "M params",
      canonicalKind: "params_m",
      rawValue: original,
    };
  }
  if (/^(b|bn|billion|b\s*params?)$/.test(u)) {
    return {
      value: baseNum * 1000,
      stdDev: stdDev ? stdDev * 1000 : undefined,
      unit: "M params",
      canonicalKind: "params_m",
      rawValue: original,
    };
  }
  if (/^(m|million|m\s*params?)$/.test(u)) {
    return {
      value: baseNum,
      stdDev,
      unit: "M params",
      canonicalKind: "params_m",
      rawValue: original,
    };
  }
  if (/^(k|thousand|k\s*params?)$/.test(u)) {
    if (isParamHint || u.includes("param")) {
      return {
        value: baseNum / 1000,
        stdDev: stdDev ? stdDev / 1000 : undefined,
        unit: "M params",
        canonicalKind: "params_m",
        rawValue: original,
      };
    }
    return {
      value: baseNum * 1000,
      stdDev: stdDev ? stdDev * 1000 : undefined,
      unit: "",
      canonicalKind: "number",
      rawValue: original,
    };
  }
  if (isParamHint && baseNum >= 100_000) {
    // Raw parameter count like `1.2e9` or `7000000000`
    return {
      value: baseNum / 1e6,
      stdDev: stdDev ? stdDev / 1e6 : undefined,
      unit: "M params",
      canonicalKind: "params_m",
      rawValue: original,
      unitNote: "Normalized raw parameter count to M params",
    };
  }
  if (isParamHint) {
    return {
      value: baseNum,
      stdDev,
      unit: "M params",
      canonicalKind: "params_m",
      rawValue: original,
    };
  }

  // 7) Ratio [0..1] vs percentage hint
  if (!compact && PERCENT_METRIC_HINT_RE.test(hintLower) && baseNum > 0 && baseNum <= 1.0) {
    return {
      value: baseNum,
      stdDev,
      unit: "ratio",
      canonicalKind: "ratio",
      rawValue: original,
    };
  }

  return {
    value: baseNum,
    stdDev,
    unit: rawUnit.length <= 14 ? rawUnit : "",
    canonicalKind: "number",
    rawValue: original,
  };
}

/**
 * Formats a canonical numeric value cleanly for chart ticks, badges, and tooltips.
 */
export function formatBenchmarkValue(value: number, unit = "", compact = false): string {
  if (!Number.isFinite(value)) return "—";
  const u = unit.trim();
  if (u === "M params") {
    if (Math.abs(value) >= 1_000_000) {
      return `${trimTrailingZeros((value / 1_000_000).toFixed(2))}T`;
    }
    if (Math.abs(value) >= 1000) {
      return `${trimTrailingZeros((value / 1000).toFixed(value >= 10_000 ? 1 : 2))}B`;
    }
    if (Math.abs(value) < 1 && value !== 0) {
      return `${trimTrailingZeros((value * 1000).toFixed(1))}K`;
    }
    return `${trimTrailingZeros(value.toFixed(value >= 100 ? 0 : 1))}M`;
  }
  if (u === "ms") {
    if (Math.abs(value) >= 1000) {
      return `${trimTrailingZeros((value / 1000).toFixed(2))}s`;
    }
    if (Math.abs(value) < 1 && value !== 0) {
      return `${trimTrailingZeros((value * 1000).toFixed(0))}µs`;
    }
    return `${trimTrailingZeros(value.toFixed(value >= 100 ? 0 : 1))}ms`;
  }
  if (u === "GFLOPs") {
    if (Math.abs(value) >= 1_000_000) {
      return `${trimTrailingZeros((value / 1_000_000).toFixed(2))}P`;
    }
    if (Math.abs(value) >= 1000) {
      return `${trimTrailingZeros((value / 1000).toFixed(2))}T`;
    }
    return compact
      ? `${trimTrailingZeros(value.toFixed(value >= 100 ? 0 : 1))}G`
      : `${trimTrailingZeros(value.toFixed(value >= 100 ? 0 : 1))} GFLOPs`;
  }
  if (u === "GB") {
    if (Math.abs(value) >= 1024) {
      return `${trimTrailingZeros((value / 1024).toFixed(2))}TB`;
    }
    if (Math.abs(value) < 1 && value !== 0) {
      return `${trimTrailingZeros((value * 1024).toFixed(0))}MB`;
    }
    return `${trimTrailingZeros(value.toFixed(1))}GB`;
  }
  if (u === "%") {
    return `${trimTrailingZeros(value.toFixed(Math.abs(value) >= 100 ? 1 : 2))}%`;
  }
  const abs = Math.abs(value);
  const formatted =
    abs >= 1_000_000
      ? `${trimTrailingZeros((value / 1_000_000).toFixed(2))}M`
      : abs >= 10_000
        ? `${trimTrailingZeros((value / 1000).toFixed(1))}K`
        : Number.isInteger(value)
          ? String(value)
          : trimTrailingZeros(value.toFixed(abs < 1 ? 3 : 2));
  return u ? `${formatted} ${u}` : formatted;
}

function trimTrailingZeros(s: string): string {
  return s.replace(/\.0+$/, "").replace(/(\.\d*?[1-9])0+$/, "$1");
}

// ── Unit Harmonization, Canonical Taxonomy & Comparability Auditing ──────────

const DATASET_CANON_ALIASES: Record<string, string> = {
  imagenet1k: "ImageNet-1K",
  in1k: "ImageNet-1K",
  imagenet: "ImageNet-1K",
  cifar10: "CIFAR-10",
  cifar100: "CIFAR-100",
  mscoco: "COCO",
  coco2017: "COCO",
  gsm8k: "GSM8K",
  mmlu: "MMLU",
  mmlupro: "MMLU-Pro",
  humaneval: "HumanEval",
  mbpp: "MBPP",
  wmt14ende: "WMT14 En-De",
  squadv2: "SQuAD v2.0",
};

const METRIC_CANON_ALIASES: Record<string, string> = {
  top1acc: "Top-1 Accuracy",
  top1accuracy: "Top-1 Accuracy",
  top1: "Top-1 Accuracy",
  top5acc: "Top-5 Accuracy",
  top5accuracy: "Top-5 Accuracy",
  acc: "Accuracy",
  accuracy: "Accuracy",
  f1: "F1 Score",
  f1score: "F1 Score",
  bleu4: "BLEU-4",
  bleu: "BLEU",
  fid: "FID",
  wer: "WER",
  ppl: "Perplexity",
  perplexity: "Perplexity",
  miou: "mIoU",
  map: "mAP",
  auroc: "AUROC",
};

function canonicalTaxonomyKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function reconcileTaxonomyNames(
  points: BenchmarkDataPoint[],
  field: "dataset" | "metric",
  aliases: Record<string, string>,
): void {
  const countsByBucket = new Map<string, Map<string, number>>();
  for (const pt of points) {
    const val = pt[field].trim();
    const key = canonicalTaxonomyKey(val);
    if (!key) continue;
    const canon = aliases[key];
    if (canon) {
      pt[field] = canon;
      continue;
    }
    let map = countsByBucket.get(key);
    if (!map) {
      map = new Map<string, number>();
      countsByBucket.set(key, map);
    }
    map.set(val, (map.get(val) ?? 0) + 1);
  }

  // Pick the most frequent display spelling for non-alias buckets (e.g. "ADE20K" vs "ade20k")
  const winnerByBucket = new Map<string, string>();
  for (const [bucket, spellings] of countsByBucket.entries()) {
    let best = "";
    let bestCount = -1;
    for (const [sp, cnt] of spellings.entries()) {
      if (cnt > bestCount || (cnt === bestCount && sp.length < best.length)) {
        best = sp;
        bestCount = cnt;
      }
    }
    if (best) winnerByBucket.set(bucket, best);
  }
  for (const pt of points) {
    const key = canonicalTaxonomyKey(pt[field]);
    const winner = winnerByBucket.get(key);
    if (winner) pt[field] = winner;
  }
}

/**
 * Harmonizes mixed percentage/ratio scales across points sharing `(dataset, metric)`,
 * reconciles cross-batch dataset/metric casing variants, and audits comparability caveats.
 */
export function harmonizeAndAuditBenchmarkPoints(rawPoints: readonly BenchmarkDataPoint[]): {
  points: BenchmarkDataPoint[];
  warnings: BenchmarkComparabilityWarning[];
} {
  const points = rawPoints.map((p) => ({
    ...p,
    dataset: p.dataset.trim() || "Benchmark",
    metric: p.metric.trim() || "Metric",
    secondaryMetrics: { ...p.secondaryMetrics },
  }));

  reconcileTaxonomyNames(points, "dataset", DATASET_CANON_ALIASES);
  reconcileTaxonomyNames(points, "metric", METRIC_CANON_ALIASES);

  const warnings: BenchmarkComparabilityWarning[] = [];

  // Group by dataset + metric
  const bySeries = new Map<string, BenchmarkDataPoint[]>();
  for (const pt of points) {
    const k = `${pt.dataset.toLowerCase()}::${pt.metric.toLowerCase()}`;
    const list = bySeries.get(k) ?? [];
    list.push(pt);
    bySeries.set(k, list);
  }

  let warnSeq = 1;
  for (const group of bySeries.values()) {
    const sample = group[0]!;
    const hasPercentScale = group.some(
      (p) => p.unit === "%" || (PERCENT_METRIC_HINT_RE.test(p.metric) && p.value > 1.5 && p.value <= 100),
    );
    const ratioCandidates = group.filter(
      (p) =>
        p.value > 0 &&
        p.value <= 1.0 &&
        (p.unit === "ratio" || (!p.unit && PERCENT_METRIC_HINT_RE.test(p.metric))),
    );

    if (hasPercentScale && ratioCandidates.length > 0) {
      const affectedIds: string[] = [];
      for (const rc of ratioCandidates) {
        const scaled = Number((rc.value * 100).toFixed(4));
        const note = `Auto-scaled ${rc.rawValue} → ${scaled}% to match percentage scale`;
        rc.value = scaled;
        if (typeof rc.stdDev === "number" && rc.stdDev > 0 && rc.stdDev <= 1) {
          rc.stdDev = Number((rc.stdDev * 100).toFixed(4));
        }
        rc.unit = "%";
        rc.unitAmbiguity = rc.unitAmbiguity ? `${rc.unitAmbiguity}; ${note}` : note;
        affectedIds.push(rc.id);
      }
      warnings.push({
        id: `bwarn-${warnSeq++}`,
        kind: "unit_ambiguity",
        severity: "warn",
        dataset: sample.dataset,
        metric: sample.metric,
        message: `${sample.dataset} · ${sample.metric}: harmonized ${affectedIds.length} ratio value(s) ([0–1]) to percentage points (%). Verify source tables.`,
        affectedPointIds: affectedIds,
      });
    } else if (hasPercentScale) {
      // Ensure unit label is consistently "%" when all values are on 0-100 percent scale
      for (const pt of group) {
        if (!pt.unit && PERCENT_METRIC_HINT_RE.test(pt.metric) && pt.value >= 0 && pt.value <= 100) {
          pt.unit = "%";
        }
      }
    }

    // Check explicit mixed units within the same (dataset, metric)
    const distinctUnits = Array.from(
      new Set(group.map((p) => p.unit.trim().toLowerCase()).filter(Boolean)),
    );
    if (distinctUnits.length > 1) {
      warnings.push({
        id: `bwarn-${warnSeq++}`,
        kind: "unit_ambiguity",
        severity: "warn",
        dataset: sample.dataset,
        metric: sample.metric,
        message: `${sample.dataset} · ${sample.metric}: mixed units detected (${distinctUnits.join(", ")}). Check cells before comparing.`,
        affectedPointIds: group.map((p) => p.id),
      });
    }

    // Check mixed evaluation splits (e.g., zero-shot vs 5-shot, val vs test, FP16 vs INT4)
    const splitMap = new Map<string, BenchmarkDataPoint[]>();
    for (const pt of group) {
      const sp = (pt.split ?? "").trim();
      if (!sp) continue;
      const norm = sp.toLowerCase();
      const arr = splitMap.get(norm) ?? [];
      arr.push(pt);
      splitMap.set(norm, arr);
    }
    if (splitMap.size > 1) {
      const splitLabels = Array.from(splitMap.keys());
      const affectedIds: string[] = [];
      for (const pt of group) {
        const note = `Mixed evaluation splits on ${sample.dataset}: ${splitLabels.join(" vs ")}`;
        pt.splitWarning = note;
        affectedIds.push(pt.id);
      }
      warnings.push({
        id: `bwarn-${warnSeq++}`,
        kind: "mixed_splits",
        severity: "warn",
        dataset: sample.dataset,
        metric: sample.metric,
        message: `${sample.dataset} · ${sample.metric}: combines multiple splits/settings (${splitLabels.join(" vs ")}). Filter by split for strict apples-to-apples comparison.`,
        affectedPointIds: affectedIds,
      });
    }
  }

  // Flag low-confidence extractions transparently
  const lowConf = points.filter((p) => p.confidence === "low");
  if (lowConf.length > 0) {
    warnings.push({
      id: `bwarn-${warnSeq}`,
      kind: "low_confidence",
      severity: "info",
      message: `${lowConf.length} data point(s) marked low-confidence — click them to verify in the source PDF table.`,
      affectedPointIds: lowConf.map((p) => p.id),
    });
  }

  return { points, warnings };
}

/**
 * Dynamically audits comparability warnings on the currently visible, non-excluded chart slice
 * so filtering to a single split or excluding a flagged point immediately resolves the warning.
 */
export function auditVisibleSliceComparability(
  visiblePoints: readonly BenchmarkDataPoint[],
): { warnings: BenchmarkComparabilityWarning[]; mixedSplits: string[] } {
  const active = visiblePoints.filter((p) => !p.excluded);
  if (active.length === 0) return { warnings: [], mixedSplits: [] };

  const warnings: BenchmarkComparabilityWarning[] = [];
  let seq = 1;
  const sample = active[0]!;

  // 1) Mixed splits in active slice
  const splitDisplay = new Map<string, string>();
  for (const pt of active) {
    const sp = (pt.split ?? "").trim();
    if (!sp) continue;
    const norm = sp.toLowerCase();
    if (!splitDisplay.has(norm)) splitDisplay.set(norm, sp);
  }
  const mixedSplits = splitDisplay.size > 1 ? Array.from(splitDisplay.values()) : [];
  if (mixedSplits.length > 1) {
    warnings.push({
      id: `live-warn-${seq++}`,
      kind: "mixed_splits",
      severity: "warn",
      dataset: sample.dataset,
      metric: sample.metric,
      message: `${sample.dataset} · ${sample.metric}: mixes evaluation splits (${mixedSplits.join(" vs ")}). Click a split below to isolate an apples-to-apples frontier.`,
      affectedPointIds: active.filter((p) => Boolean(p.split?.trim())).map((p) => p.id),
    });
  }

  // 2) Unit ambiguities / auto-harmonized ratios or mixed explicit units
  const unitAmbigPts = active.filter((p) => Boolean(p.unitAmbiguity));
  const distinctUnits = Array.from(
    new Set(active.map((p) => p.unit.trim().toLowerCase()).filter(Boolean)),
  );
  if (distinctUnits.length > 1) {
    warnings.push({
      id: `live-warn-${seq++}`,
      kind: "unit_ambiguity",
      severity: "warn",
      dataset: sample.dataset,
      metric: sample.metric,
      message: `${sample.dataset} · ${sample.metric}: mixed units in visible slice (${distinctUnits.join(", ")}). Verify source tables before comparing.`,
      affectedPointIds: active.map((p) => p.id),
    });
  } else if (unitAmbigPts.length > 0) {
    warnings.push({
      id: `live-warn-${seq++}`,
      kind: "unit_ambiguity",
      severity: "warn",
      dataset: sample.dataset,
      metric: sample.metric,
      message: `${unitAmbigPts.length} point(s) underwent automatic unit harmonization (e.g. [0–1] ratio → %). Verify raw table values.`,
      affectedPointIds: unitAmbigPts.map((p) => p.id),
    });
  }

  // 3) Low-confidence extractions still active
  const lowConf = active.filter((p) => p.confidence === "low");
  if (lowConf.length > 0) {
    warnings.push({
      id: `live-warn-${seq}`,
      kind: "low_confidence",
      severity: "info",
      dataset: sample.dataset,
      metric: sample.metric,
      message: `${lowConf.length} active point(s) marked low-confidence — click to verify against the source PDF table.`,
      affectedPointIds: lowConf.map((p) => p.id),
    });
  }

  return { warnings, mixedSplits };
}

/**
 * Generates publication-grade "nice" axis ticks (integer years without duplicates,
 * crisp 1-2-5 powers of 10 on log scales, and Heckbert 1-2-5 linear steps).
 */
export function computeNiceAxisTicks(
  min: number,
  max: number,
  options: { isYear?: boolean; isLog?: boolean; targetCount?: number } = {},
): number[] {
  const target = Math.max(2, options.targetCount ?? 5);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return Number.isFinite(min) ? [min] : [0];
  }

  if (options.isYear) {
    const startYr = Math.ceil(min);
    const endYr = Math.floor(max);
    if (endYr < startYr) return [Math.round((min + max) / 2)];
    const span = endYr - startYr;
    const step = span <= 6 ? 1 : span <= 14 ? 2 : span <= 30 ? 5 : 10;
    const first = step === 1 ? startYr : Math.ceil(startYr / step) * step;
    const ticks: number[] = [];
    for (let yr = first; yr <= endYr; yr += step) {
      ticks.push(yr);
    }
    return ticks.length >= 2 ? ticks : [startYr, endYr];
  }

  if (options.isLog && min > 0 && max > min) {
    const minExp = Math.floor(Math.log10(min));
    const maxExp = Math.ceil(Math.log10(max));
    const decades = maxExp - minExp;
    const multipliers = decades <= 1 ? [1, 2, 5] : decades <= 2 ? [1, 2, 5] : [1];
    const ticks: number[] = [];
    for (let e = minExp; e <= maxExp; e += 1) {
      const base = Math.pow(10, e);
      for (const m of multipliers) {
        const v = base * m;
        if (v >= min * 0.999 && v <= max * 1.001) {
          ticks.push(Number(v.toPrecision(6)));
        }
      }
    }
    if (ticks.length >= 2) return ticks;
    return [min, Math.sqrt(min * max), max];
  }

  // Linear Heckbert 1-2-5 nice step
  const rawStep = (max - min) / Math.max(1, target - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceMult = norm <= 1.5 ? 1 : norm <= 3 ? 2 : norm <= 7 ? 5 : 10;
  const step = niceMult * mag;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-6; v += step) {
    ticks.push(Number(v.toFixed(6)));
    if (ticks.length > 10) break;
  }
  return ticks.length >= 2 ? ticks : [min, (min + max) / 2, max];
}

// ── Exact Frontier & Box-Plot Statistical Engines ────────────────────────────

export interface SotaEnvelopeNode {
  year: number;
  value: number;
  point: BenchmarkDataPoint;
}

export interface SotaTimelineResult {
  plottedPoints: Array<BenchmarkDataPoint & { year: number }>;
  frontierPoints: SotaEnvelopeNode[];
  frontierIds: Set<string>;
  totalDelta?: number;
  firstYear?: number;
  latestYear?: number;
}

/**
 * Computes the monotonic SOTA frontier envelope over Publication Year.
 * Supports both `higherIsBetter: true` (e.g. Accuracy, BLEU) and `false` (e.g. Error, FID, Latency).
 */
export function computeSotaTimelineFrontier(
  points: readonly BenchmarkDataPoint[],
  higherIsBetter: boolean,
): SotaTimelineResult {
  const valid = points.filter(
    (p): p is BenchmarkDataPoint & { year: number } =>
      !p.excluded &&
      typeof p.year === "number" &&
      Number.isFinite(p.year) &&
      p.year >= 1900 &&
      p.year <= 2100 &&
      Number.isFinite(p.value),
  );

  const byYear = new Map<number, Array<BenchmarkDataPoint & { year: number }>>();
  for (const pt of valid) {
    const arr = byYear.get(pt.year) ?? [];
    arr.push(pt);
    byYear.set(pt.year, arr);
  }

  const years = Array.from(byYear.keys()).sort((a, b) => a - b);
  const frontierPoints: SotaEnvelopeNode[] = [];
  const frontierIds = new Set<string>();
  let runningBest: number | null = null;

  for (const yr of years) {
    const candidates = byYear.get(yr)!;
    let bestPt = candidates[0]!;
    for (const c of candidates) {
      if (higherIsBetter ? c.value > bestPt.value : c.value < bestPt.value) {
        bestPt = c;
      }
    }
    const isNewRecord =
      runningBest === null ||
      (higherIsBetter ? bestPt.value > runningBest : bestPt.value < runningBest);
    if (isNewRecord) {
      runningBest = bestPt.value;
      // Include exact ties at the record value in that year
      for (const c of candidates) {
        if (Math.abs(c.value - bestPt.value) <= 1e-9) {
          frontierIds.add(c.id);
        }
      }
      frontierPoints.push({ year: yr, value: bestPt.value, point: bestPt });
    }
  }

  const first = frontierPoints[0];
  const latest = frontierPoints[frontierPoints.length - 1];
  const totalDelta =
    first && latest && frontierPoints.length >= 2
      ? Number((latest.value - first.value).toFixed(4))
      : undefined;

  return {
    plottedPoints: valid,
    frontierPoints,
    frontierIds,
    totalDelta,
    firstYear: years[0],
    latestYear: years[years.length - 1],
  };
}

export interface ParetoPlottedPoint {
  point: BenchmarkDataPoint;
  x: number;
  y: number;
  isPareto: boolean;
}

export interface ParetoFrontier2DResult {
  plottedPoints: ParetoPlottedPoint[];
  frontierPoints: ParetoPlottedPoint[];
  frontierIds: Set<string>;
  dominatedIds: Set<string>;
}

/**
 * Computes exact 2D Pareto-optimal frontier across all 4 optimization directions.
 * Point B dominates point A iff B is at least as good as A on both X and Y,
 * AND strictly better than A on at least one axis.
 */
export function computeParetoFrontier2D(
  points: readonly BenchmarkDataPoint[],
  options: {
    secondaryAxisKey: string;
    xHigherIsBetter: boolean;
    yHigherIsBetter: boolean;
  },
): ParetoFrontier2DResult {
  const { secondaryAxisKey, xHigherIsBetter, yHigherIsBetter } = options;
  const extracted: Array<{ point: BenchmarkDataPoint; x: number; y: number }> = [];

  for (const pt of points) {
    if (pt.excluded || !Number.isFinite(pt.value)) continue;
    const xVal =
      secondaryAxisKey === "year"
        ? pt.year
        : pt.secondaryMetrics[secondaryAxisKey]?.value;
    if (typeof xVal !== "number" || !Number.isFinite(xVal)) continue;
    extracted.push({ point: pt, x: xVal, y: pt.value });
  }

  const EPS = 1e-9;
  const frontierIds = new Set<string>();
  const dominatedIds = new Set<string>();

  for (let i = 0; i < extracted.length; i += 1) {
    const a = extracted[i]!;
    let dominated = false;
    for (let j = 0; j < extracted.length; j += 1) {
      if (i === j) continue;
      const b = extracted[j]!;
      const bAtLeastX = xHigherIsBetter ? b.x >= a.x - EPS : b.x <= a.x + EPS;
      const bAtLeastY = yHigherIsBetter ? b.y >= a.y - EPS : b.y <= a.y + EPS;
      if (!bAtLeastX || !bAtLeastY) continue;
      const bStrictlyX = xHigherIsBetter ? b.x > a.x + EPS : b.x < a.x - EPS;
      const bStrictlyY = yHigherIsBetter ? b.y > a.y + EPS : b.y < a.y - EPS;
      if (bStrictlyX || bStrictlyY) {
        dominated = true;
        break;
      }
    }
    if (dominated) {
      dominatedIds.add(a.point.id);
    } else {
      frontierIds.add(a.point.id);
    }
  }

  const plottedPoints: ParetoPlottedPoint[] = extracted.map((item) => ({
    ...item,
    isPareto: frontierIds.has(item.point.id),
  }));

  const frontierPoints = plottedPoints
    .filter((p) => p.isPareto)
    .sort((a, b) => {
      if (Math.abs(a.x - b.x) > EPS) return a.x - b.x;
      return yHigherIsBetter ? a.y - b.y : b.y - a.y;
    });

  return {
    plottedPoints,
    frontierPoints,
    frontierIds,
    dominatedIds,
  };
}

export interface GroupedComparisonBucket {
  group: string;
  count: number;
  mean: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  bestPoint: BenchmarkDataPoint;
  points: BenchmarkDataPoint[];
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/**
 * Computes per-group bar & box-and-whisker statistics grouped by `modelFamily`, `venue`, or `split`.
 */
export function computeGroupedComparisonStats(
  points: readonly BenchmarkDataPoint[],
  groupBy: BenchmarkGroupBy,
  higherIsBetter: boolean,
): GroupedComparisonBucket[] {
  const valid = points.filter((p) => !p.excluded && Number.isFinite(p.value));
  const groups = new Map<string, BenchmarkDataPoint[]>();

  for (const pt of valid) {
    const rawKey =
      groupBy === "venue"
        ? pt.venue?.trim() || "Unspecified Venue"
        : groupBy === "split"
          ? pt.split?.trim() || "Standard Split"
          : pt.modelFamily?.trim() || inferModelFamilyFromMethod(pt.methodName);
    const list = groups.get(rawKey) ?? [];
    list.push(pt);
    groups.set(rawKey, list);
  }

  const buckets: GroupedComparisonBucket[] = [];
  for (const [group, pts] of groups.entries()) {
    const vals = pts.map((p) => p.value).sort((a, b) => a - b);
    const sum = vals.reduce((acc, v) => acc + v, 0);
    let bestPoint = pts[0]!;
    for (const p of pts) {
      if (higherIsBetter ? p.value > bestPoint.value : p.value < bestPoint.value) {
        bestPoint = p;
      }
    }
    buckets.push({
      group,
      count: pts.length,
      mean: sum / vals.length,
      min: vals[0]!,
      q1: quantile(vals, 0.25),
      median: quantile(vals, 0.5),
      q3: quantile(vals, 0.75),
      max: vals[vals.length - 1]!,
      bestPoint,
      points: pts,
    });
  }

  buckets.sort((a, b) =>
    higherIsBetter ? b.bestPoint.value - a.bestPoint.value : a.bestPoint.value - b.bestPoint.value,
  );
  return buckets;
}

export function inferModelFamilyFromMethod(methodName: string): string {
  const m = methodName.trim();
  if (!m) return "Other";
  if (/\b(transformer|bert|gpt|llama|qwen|mistral|gemma|t5|vit|deit|swin)\b/i.test(m)) {
    const hit = m.match(/\b(Transformer|BERT|GPT|Llama|Qwen|Mistral|Gemma|T5|ViT|DeiT|Swin)\b/i);
    return hit ? hit[1]! : "Transformer";
  }
  if (/\b(cnn|resnet|convnext|efficientnet|mobilenet|vgg|unet)\b/i.test(m)) return "CNN";
  if (/\b(diffusion|ddpm|ldm|dit|sdxl|flux)\b/i.test(m)) return "Diffusion";
  if (/\b(gnn|gcn|gat|graphsage)\b/i.test(m)) return "GNN";
  if (/\b(mamba|ssm|rwkv|hyena|rnn|lstm)\b/i.test(m)) return "SSM / Recurrent";
  if (/\b(rag|agent|cot|react)\b/i.test(m)) return "Agent / RAG";
  const firstToken = m.split(/[\s(\-_:]/)[0] ?? "";
  return firstToken.length >= 2 && firstToken.length <= 18 ? firstToken : "General";
}

// ── Metadata Discovery & Dataset Assembly ────────────────────────────────────

export function finalizeBenchmarkDataset(input: {
  id: string;
  title: string;
  subtitle?: string;
  sourceKind: "matrix" | "llm_extract" | "hybrid";
  sourceLabel?: string;
  sourcePapers: BenchmarkSourcePaperMeta[];
  rawPoints: BenchmarkDataPoint[];
  model?: string;
  providerName?: string;
  createdAt?: number;
}): BenchmarkExplorerDataset {
  const { points, warnings } = harmonizeAndAuditBenchmarkPoints(input.rawPoints);

  // Rank datasets & metrics by frequency
  const datasetCounts = new Map<string, number>();
  const metricCounts = new Map<string, number>();
  const secAxisMap = new Map<string, BenchmarkSecondaryAxisMeta>();
  const secAxisCounts = new Map<string, number>();

  let validYearsCount = 0;
  const uniqueYears = new Set<number>();

  for (const pt of points) {
    datasetCounts.set(pt.dataset, (datasetCounts.get(pt.dataset) ?? 0) + 1);
    metricCounts.set(pt.metric, (metricCounts.get(pt.metric) ?? 0) + 1);
    if (typeof pt.year === "number" && Number.isFinite(pt.year)) {
      validYearsCount += 1;
      uniqueYears.add(pt.year);
    }
    for (const [secKey, secVal] of Object.entries(pt.secondaryMetrics)) {
      secAxisCounts.set(secKey, (secAxisCounts.get(secKey) ?? 0) + 1);
      if (!secAxisMap.has(secKey)) {
        const builtin = BUILTIN_SECONDARY_AXES[secKey];
        secAxisMap.set(
          secKey,
          builtin
            ? { ...builtin, unit: secVal.unit || builtin.unit }
            : {
                key: secKey,
                label: secKey
                  .replace(/([a-z])([A-Z])/g, "$1 $2")
                  .replace(/[_-]+/g, " ")
                  .replace(/\b\w/g, (c) => c.toUpperCase()),
                unit: secVal.unit,
                higherIsBetter: secVal.higherIsBetter,
                suggestLogScale: false,
              },
        );
      }
    }
  }

  const datasets = Array.from(datasetCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([d]) => d);
  const metrics = Array.from(metricCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([m]) => m);

  const secondaryAxes: BenchmarkSecondaryAxisMeta[] = Array.from(secAxisMap.values()).sort(
    (a, b) => (secAxisCounts.get(b.key) ?? 0) - (secAxisCounts.get(a.key) ?? 0),
  );
  if (validYearsCount > 0 && !secondaryAxes.some((a) => a.key === "year")) {
    secondaryAxes.push(BUILTIN_SECONDARY_AXES.year!);
  }

  // Pick optimal default dataset + metric pair with highest point count
  let bestDataset = datasets[0];
  let bestMetric = metrics[0];
  let bestPairCount = -1;
  for (const d of datasets) {
    for (const m of metrics) {
      const cnt = points.filter((p) => p.dataset === d && p.metric === m).length;
      if (cnt > bestPairCount) {
        bestPairCount = cnt;
        bestDataset = d;
        bestMetric = m;
      }
    }
  }

  const primaryNonYearSec = secondaryAxes.find(
    (a) => a.key !== "year" && (secAxisCounts.get(a.key) ?? 0) >= 2,
  );
  const defaultChartMode: BenchmarkChartMode = primaryNonYearSec
    ? "pareto_scatter"
    : uniqueYears.size >= 2
      ? "sota_timeline"
      : "grouped_comparison";

  const now = Date.now();
  return {
    id: input.id,
    title: input.title,
    subtitle: input.subtitle,
    sourceKind: input.sourceKind,
    sourceLabel: input.sourceLabel,
    sourcePaperKeys: input.sourcePapers.map((p) => p.itemKey),
    sourcePapers: input.sourcePapers,
    points,
    datasets,
    metrics,
    secondaryAxes,
    warnings,
    defaultChartMode,
    defaultDataset: bestDataset,
    defaultMetric: bestMetric,
    defaultSecondaryAxis: primaryNonYearSec?.key ?? "year",
    model: input.model,
    providerName: input.providerName,
    createdAt: input.createdAt ?? now,
    updatedAt: now,
  };
}

// ── Zero-LLM Converter from Research Extraction Matrix ───────────────────────

function classifySecondaryColumn(
  colName: string,
): { key: string; label: string; unit: string; higherIsBetter: boolean } | null {
  for (const h of SECONDARY_AXIS_HINTS) {
    if (h.re.test(colName)) {
      return {
        key: h.key,
        label: h.label,
        unit: h.unit,
        higherIsBetter: h.higherIsBetter,
      };
    }
  }
  return null;
}

/**
 * Instantly converts a populated Research Extraction Matrix into a Live SOTA & Pareto
 * Benchmark Explorer dataset with zero LLM calls, preserving every cell's PDF page & quote.
 */
export function buildBenchmarkDatasetFromMatrix(
  table: ExtractionTableState,
  id = `bench-matrix-${Date.now().toString(36)}`,
): BenchmarkExplorerDataset {
  const sourcePapers: BenchmarkSourcePaperMeta[] = table.rows.map((r) => {
    const parsedYear = r.year ? Number.parseInt(r.year, 10) : undefined;
    return {
      itemKey: r.itemKey,
      attachmentKey: r.attachmentKey,
      title: r.paperTitle,
      authorsSummary: r.authorsSummary,
      year: Number.isFinite(parsedYear) ? parsedYear : undefined,
      hasPdf: Boolean(r.attachmentKey),
    };
  });

  // Identify qualitative helper columns (Dataset, Method/Model, Split, Venue)
  const datasetCol = table.columns.find((c) =>
    /\b(dataset|benchmark|task|corpus|eval)/i.test(c.name),
  );
  const methodCol = table.columns.find((c) =>
    /\b(method|model|approach|architecture|system|framework)/i.test(c.name),
  );
  const splitCol = table.columns.find((c) =>
    /\b(split|setting|regime|shot|protocol|eval\s*mode)/i.test(c.name),
  );

  // Scan all columns for parseable quantitative values
  interface NumericColInfo {
    colId: string;
    colName: string;
    secondarySpec: ReturnType<typeof classifySecondaryColumn>;
    parsedByRow: Map<string, ParsedQuantitativeValue>;
  }

  const QUALITATIVE_COL_RE =
    /\b(limitation|caveat|note|summary|contribution|conclusion|question|design|intervention|finding|takeaway|gap|baseline|citation|venue|journal|conference|author|title|url|doi|code|repo|pro|con|future\s*work|weakness|strength)\b/i;

  const numericCols: NumericColInfo[] = [];
  for (const col of table.columns) {
    if (col.id === datasetCol?.id || col.id === methodCol?.id || col.id === splitCol?.id) {
      continue;
    }
    const isLikelyQualitative =
      QUALITATIVE_COL_RE.test(col.name) &&
      !HIGHER_IS_BETTER_RE.test(col.name) &&
      !LOWER_IS_BETTER_RE.test(col.name) &&
      !classifySecondaryColumn(col.name);

    const parsedByRow = new Map<string, ParsedQuantitativeValue>();
    let nonEmptyCells = 0;
    for (const row of table.rows) {
      const cell = row.cells[col.id];
      if (!cell || !cell.value || /^(n\/a|na|—|-|\s*)$/i.test(cell.value)) continue;
      nonEmptyCells += 1;
      const parsed = parseQuantitativeValue(cell.value, col.name);
      if (parsed) {
        parsedByRow.set(row.itemKey, parsed);
      }
    }
    // Skip prose columns where only a stray number matched unless predominantly quantitative
    if (isLikelyQualitative && parsedByRow.size < Math.max(2, Math.ceil(nonEmptyCells * 0.6))) {
      continue;
    }
    if (parsedByRow.size >= 1) {
      numericCols.push({
        colId: col.id,
        colName: col.name,
        secondarySpec: classifySecondaryColumn(col.name),
        parsedByRow,
      });
    }
  }

  // Primary performance metrics vs secondary efficiency metrics
  let primaryCols = numericCols.filter((c) => !c.secondarySpec);
  let secondaryCols = numericCols.filter((c) => Boolean(c.secondarySpec));
  if (primaryCols.length === 0 && numericCols.length > 0) {
    primaryCols = [numericCols[0]!];
    secondaryCols = numericCols.slice(1);
  }

  const rawPoints: BenchmarkDataPoint[] = [];
  let ptSeq = 1;

  for (const row of table.rows) {
    const parsedYear = row.year ? Number.parseInt(row.year, 10) : undefined;
    const datasetName =
      (datasetCol && row.cells[datasetCol.id]?.value?.trim()) ||
      table.sourceLabel ||
      "Benchmark";
    const cleanDataset =
      datasetName.length > 42 ? `${datasetName.slice(0, 40)}…` : datasetName;
    const methodRaw =
      (methodCol && row.cells[methodCol.id]?.value?.trim()) ||
      row.paperTitle.split(/[:—–-]/)[0]?.trim() ||
      row.paperTitle;
    const methodName = methodRaw.length > 44 ? `${methodRaw.slice(0, 42)}…` : methodRaw;
    const splitVal = splitCol ? row.cells[splitCol.id]?.value?.trim() || undefined : undefined;

    // Build shared secondary metrics map for this row
    const rowSecondary: Record<string, BenchmarkSecondaryMetricValue> = {};
    for (const sc of secondaryCols) {
      const pVal = sc.parsedByRow.get(row.itemKey);
      if (!pVal) continue;
      const key = sc.secondarySpec?.key ?? slugifyAxisKey(sc.colName);
      rowSecondary[key] = {
        value: pVal.value,
        rawValue: pVal.rawValue,
        unit: pVal.unit || sc.secondarySpec?.unit || "",
        higherIsBetter: sc.secondarySpec?.higherIsBetter ?? inferHigherIsBetter(sc.colName),
        unitAmbiguity: pVal.unitNote,
      };
    }

    // Also attach other primary numeric columns as optional secondary comparison axes
    for (const pc of primaryCols) {
      const pVal = pc.parsedByRow.get(row.itemKey);
      if (!pVal) continue;
      const cell = row.cells[pc.colId];
      const extraSecondary: Record<string, BenchmarkSecondaryMetricValue> = { ...rowSecondary };
      for (const otherPc of primaryCols) {
        if (otherPc.colId === pc.colId) continue;
        const otherVal = otherPc.parsedByRow.get(row.itemKey);
        if (!otherVal) continue;
        const key = slugifyAxisKey(otherPc.colName);
        if (!extraSecondary[key]) {
          extraSecondary[key] = {
            value: otherVal.value,
            rawValue: otherVal.rawValue,
            unit: otherVal.unit,
            higherIsBetter: inferHigherIsBetter(otherPc.colName, otherVal.unit),
          };
        }
      }

      rawPoints.push({
        id: `bpt-${ptSeq++}`,
        itemKey: row.itemKey,
        attachmentKey: row.attachmentKey,
        paperTitle: row.paperTitle,
        authorsSummary: row.authorsSummary,
        year: Number.isFinite(parsedYear) ? parsedYear : undefined,
        methodName,
        modelFamily: inferModelFamilyFromMethod(methodName),
        dataset: cleanDataset,
        split: splitVal && !/^(n\/a|not reported|-)$/i.test(splitVal) ? splitVal : undefined,
        metric: pc.colName,
        value: pVal.value,
        rawValue: pVal.rawValue,
        stdDev: pVal.stdDev,
        unit: pVal.unit,
        higherIsBetter: inferHigherIsBetter(pc.colName, pVal.unit),
        secondaryMetrics: extraSecondary,
        pageNumber: cell?.pageNumber,
        tableLabel: cell?.pageNumber ? `Matrix · p. ${cell.pageNumber}` : "Extraction Matrix",
        verbatimSnippet: cell?.quoteSnippet || cell?.value,
        confidence: cell?.pageNumber ? "high" : "medium",
        unitAmbiguity: pVal.unitNote,
      });
    }
  }

  return finalizeBenchmarkDataset({
    id,
    title: `${table.sourceLabel || "Extraction Matrix"} — Benchmark Frontier`,
    subtitle: `Converted instantaneously from ${table.rows.length} papers in Research Extraction Matrix`,
    sourceKind: "matrix",
    sourceLabel: table.sourceLabel,
    sourcePapers,
    rawPoints,
  });
}

function slugifyAxisKey(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 28) || "metric"
  );
}

// ── LLM Multi-Paper Quantitative Benchmark Extraction Prompts & Parser ───────

const TABLE_PAGE_SIGNAL_RE =
  /\b(table\s*\d+|experiments?|results?|benchmark|evaluation|ablation|accuracy|bleu|f1|flops|latency|parameters|state-of-the-art|sota)\b/i;

/**
 * Selects the highest-signal results/tables pages per paper so 30–40 page PDFs
 * stay well within context limits without missing quantitative tables.
 */
export function selectHighSignalBenchmarkPages(
  pages: ReadonlyArray<{ pageNumber: number; text: string }>,
  maxPages = 8,
  maxCharsPerPage = 3200,
): Array<{ pageNumber: number; text: string }> {
  if (pages.length <= maxPages) {
    return pages.map((p) => ({
      pageNumber: p.pageNumber,
      text: p.text.slice(0, maxCharsPerPage),
    }));
  }

  const scored = pages.map((p, idx) => {
    let score = 0;
    if (idx === 0) score += 8; // Always include Page 1 (abstract/headline numbers)
    const tableMatches = p.text.match(/\btable\s*\d+/gi);
    if (tableMatches) score += tableMatches.length * 10;
    const pctMatches = p.text.match(/\d+(?:\.\d+)?\s*%/g);
    if (pctMatches) score += Math.min(18, pctMatches.length * 1.6);
    const paramMatches = p.text.match(/\b\d+(?:\.\d+)?\s*(?:[BMK]\b|ms\b|GFLOPs|TFLOPs|GB\b|FPS\b)/gi);
    if (paramMatches) score += Math.min(12, paramMatches.length * 1.5);
    if (TABLE_PAGE_SIGNAL_RE.test(p.text)) score += 4;
    return { page: p, score };
  });

  scored.sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);
  return scored
    .slice(0, maxPages)
    .sort((a, b) => a.page.pageNumber - b.page.pageNumber)
    .map((s) => ({
      pageNumber: s.page.pageNumber,
      text: s.page.text.slice(0, maxCharsPerPage),
    }));
}

export function buildBenchmarkExtractionMessages(input: {
  papers: readonly BenchmarkPaperPagesInput[];
  focusHint?: string;
  existingTaxonomy?: {
    datasets: string[];
    metrics: string[];
  };
}): LlmChatMessage[] {
  const systemPrompt = [
    "You are a rigorous quantitative scientific benchmark extraction engine inside Zotero Prism.",
    "Your goal is to extract strictly grounded, comparable quantitative benchmark results across the provided papers so researchers can plot SOTA timelines, 2D Pareto efficiency frontiers, and grouped comparisons.",
    "",
    "STRICT SCIENTIFIC GROUNDING RULES:",
    "1. NEVER invent, interpolate, or guess numbers. Extract ONLY numbers explicitly printed in the source PDF pages.",
    "2. Prefer the paper's proposed method(s) and headline benchmark configurations (plus key scale variants like Base / Large / 7B / 70B when reported by that paper). Avoid duplicating third-party baseline rows already covered by other papers unless specifically requested.",
    "3. Normalize dataset & metric names consistently across papers in this batch (e.g., use `ImageNet-1K` consistently instead of mixing `ImageNet` and `IN-1K`; use `Top-1 Accuracy` consistently).",
    "4. Always capture exact `rawValue` (e.g., `\"91.4 ± 0.2%\"`, `\"28.4\"`), `unit` (`\"%\"`, `\"ms\"`, `\"BLEU\"`, `\"FID\"`, etc.), `higherIsBetter` boolean, and `split` (e.g., `\"test\"`, `\"val\"`, `\"zero-shot\"`, `\"5-shot\"`, `\"FP16\"`) whenever specified so incomparable splits are flagged.",
    "5. Whenever a paper reports efficiency/cost metrics for the same method (parameter count, latency, FLOPs/MACs, memory/VRAM, throughput), attach them inside `secondaryMetrics` (`params`, `latencyMs`, `computeFlops`, `memoryGb`, `throughput`) as verbatim strings like `\"7.2B\"`, `\"24.5 ms\"`, `\"18.4 GFLOPs\"`.",
    "6. Every data point MUST include `itemKey` (exact key from input), `pageNumber` (1-based integer), `tableLabel` (e.g., `\"Table 2\"` or `\"Abstract\"`), `verbatimSnippet` (short exact quote containing the method & value from that page), and `confidence` (`\"high\"` | `\"medium\"` | `\"low\"`).",
    "",
    "Return ONLY valid JSON matching this exact schema (no prose outside JSON):",
    "{",
    '  "title": "Concise descriptive title for this benchmark comparison",',
    '  "points": [',
    "    {",
    '      "itemKey": "EXACT_ITEM_KEY",',
    '      "methodName": "Short method + variant name (e.g. FedConv-0.75 or ViT-B/16)",',
    '      "modelFamily": "Concise family category (e.g. Transformer, CNN, Diffusion, Pruning, SSM)",',
    '      "dataset": "Consistent benchmark dataset name",',
    '      "split": "Optional split/setting (e.g. test, val, zero-shot, 5-shot, FP16)",',
    '      "metric": "Consistent metric name (e.g. Top-1 Accuracy, F1, BLEU, FID, WER)",',
    '      "rawValue": "Exact printed number with unit or +/- stdDev (e.g. 84.2% or 28.4)",',
    '      "unit": "% | pts | ms | GFLOPs | etc.",',
    '      "higherIsBetter": true,',
    '      "secondaryMetrics": {',
    '        "params": "Optional e.g. 86M or 7B",',
    '        "latencyMs": "Optional e.g. 14.2 ms or 0.45 s",',
    '        "computeFlops": "Optional e.g. 17.6 GFLOPs",',
    '        "memoryGb": "Optional e.g. 12.4 GB",',
    '        "throughput": "Optional e.g. 145 tok/s or 64 FPS"',
    "      },",
    '      "pageNumber": 5,',
    '      "tableLabel": "Table 2",',
    '      "verbatimSnippet": "Short verbatim excerpt from the PDF table/text",',
    '      "confidence": "high"',
    "    }",
    "  ]",
    "}",
  ].join("\n");

  const paperBlocks = input.papers.map((p) => {
    const selected = selectHighSignalBenchmarkPages(p.pages);
    const header = `### Paper itemKey="${p.meta.itemKey}" | Year: ${p.meta.year ?? "Unknown"} | Venue: ${p.meta.venue ?? "Unknown"} | Authors: ${p.meta.authorsSummary}\nTitle: ${p.meta.title}`;
    const body = selected
      .map((pg) => `[Page ${pg.pageNumber}]\n${pg.text}`)
      .join("\n\n");
    return `${header}\n\n${body}`;
  });

  const taxonomyHint =
    input.existingTaxonomy &&
    (input.existingTaxonomy.datasets.length > 0 || input.existingTaxonomy.metrics.length > 0)
      ? [
          "## Canonical Naming Established in Earlier Batches (REUSE EXACTLY WHEN APPLICABLE)",
          input.existingTaxonomy.datasets.length > 0
            ? `- Datasets: ${input.existingTaxonomy.datasets.slice(0, 14).join(", ")}`
            : "",
          input.existingTaxonomy.metrics.length > 0
            ? `- Metrics: ${input.existingTaxonomy.metrics.slice(0, 14).join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";

  const userLines = [
    input.focusHint?.trim()
      ? `## Researcher Focus Instruction\n${input.focusHint.trim()}\n`
      : "",
    taxonomyHint,
    `## Source Papers (${input.papers.length})`,
    paperBlocks.join("\n\n---\n\n"),
    "",
    "Extract up to 6 high-value quantitative benchmark points per paper (focusing on comparable primary benchmarks + efficiency metrics) as strict JSON.",
  ].filter(Boolean);

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: [{ type: "text", text: userLines.join("\n") }] },
  ];
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) return { points: parsed };
    if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
  } catch {
    // Fallback to balanced brace slice
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const sliced = JSON.parse(candidate.slice(start, end + 1));
        if (sliced && typeof sliced === "object") return sliced as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Parses LLM JSON benchmark extraction output into normalized, provenance-grounded points.
 */
export function parseBenchmarkExtractionBatch(
  rawText: string,
  papers: readonly BenchmarkSourcePaperMeta[],
  idPrefix = "bpt",
): { title?: string; points: BenchmarkDataPoint[] } {
  const parsed = extractJsonObject(rawText);
  if (!parsed) return { points: [] };

  const paperMap = new Map<string, BenchmarkSourcePaperMeta>();
  for (const p of papers) {
    paperMap.set(p.itemKey, p);
  }
  const fallbackPaper = papers[0];

  const rawList = Array.isArray(parsed.points) ? parsed.points : [];
  const dedupe = new Set<string>();
  const out: BenchmarkDataPoint[] = [];

  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;

    const itemKeyRaw = typeof obj.itemKey === "string" ? obj.itemKey.trim() : "";
    const meta = paperMap.get(itemKeyRaw) ?? fallbackPaper;
    if (!meta) continue;

    const metric = typeof obj.metric === "string" ? obj.metric.trim() : "";
    const dataset = typeof obj.dataset === "string" ? obj.dataset.trim() : "";
    const rawValInput =
      typeof obj.rawValue === "string" || typeof obj.rawValue === "number"
        ? obj.rawValue
        : typeof obj.value === "string" || typeof obj.value === "number"
          ? obj.value
          : null;
    if (!metric || !dataset || rawValInput === null) continue;

    const unitHint = typeof obj.unit === "string" ? obj.unit.trim() : "";
    const parsedVal = parseQuantitativeValue(
      typeof rawValInput === "number" && unitHint ? `${rawValInput} ${unitHint}` : rawValInput,
      `${metric} ${unitHint}`,
    );
    if (!parsedVal) continue;

    const methodName =
      (typeof obj.methodName === "string" && obj.methodName.trim()) ||
      meta.title.split(/[:—–-]/)[0]?.trim() ||
      meta.title;
    const split =
      typeof obj.split === "string" &&
      obj.split.trim() &&
      !/^(none|null|n\/a|-)$/i.test(obj.split.trim())
        ? obj.split.trim()
        : undefined;

    const dedupeKey = `${meta.itemKey}::${methodName.toLowerCase()}::${dataset.toLowerCase()}::${(split ?? "").toLowerCase()}::${metric.toLowerCase()}`;
    if (dedupe.has(dedupeKey)) continue;
    dedupe.add(dedupeKey);

    const higherIsBetter =
      typeof obj.higherIsBetter === "boolean"
        ? obj.higherIsBetter
        : inferHigherIsBetter(metric, parsedVal.unit || unitHint);

    // Parse secondary metrics cleanly
    const secondaryMetrics: Record<string, BenchmarkSecondaryMetricValue> = {};
    if (obj.secondaryMetrics && typeof obj.secondaryMetrics === "object") {
      const secObj = obj.secondaryMetrics as Record<string, unknown>;
      for (const [secKey, secRaw] of Object.entries(secObj)) {
        if (secRaw === null || secRaw === undefined || secRaw === "") continue;
        const canonKey = canonicalizeSecondaryKey(secKey);
        const builtin = BUILTIN_SECONDARY_AXES[canonKey];
        const parsedSec = parseQuantitativeValue(
          typeof secRaw === "string" || typeof secRaw === "number" ? secRaw : null,
          builtin ? `${builtin.label} ${builtin.unit}` : secKey,
        );
        if (!parsedSec) continue;
        secondaryMetrics[canonKey] = {
          value: parsedSec.value,
          rawValue: parsedSec.rawValue,
          unit: parsedSec.unit || builtin?.unit || "",
          higherIsBetter: builtin?.higherIsBetter ?? inferHigherIsBetter(secKey, parsedSec.unit),
          unitAmbiguity: parsedSec.unitNote,
        };
      }
    }

    const pageNumRaw = Number(obj.pageNumber);
    const pageNumber =
      Number.isFinite(pageNumRaw) && pageNumRaw >= 1 ? Math.round(pageNumRaw) : undefined;
    const confRaw = typeof obj.confidence === "string" ? obj.confidence.trim().toLowerCase() : "";
    const confidence: BenchmarkConfidence =
      confRaw === "high" || confRaw === "medium" || confRaw === "low"
        ? confRaw
        : pageNumber
          ? "high"
          : "medium";

    out.push({
      id: `${idPrefix}-${out.length + 1}`,
      itemKey: meta.itemKey,
      attachmentKey: meta.attachmentKey,
      paperTitle: meta.title,
      authorsSummary: meta.authorsSummary,
      year: meta.year,
      venue: meta.venue,
      tags: meta.tags,
      methodName,
      modelFamily:
        (typeof obj.modelFamily === "string" && obj.modelFamily.trim()) ||
        inferModelFamilyFromMethod(methodName),
      dataset,
      split,
      metric,
      value: parsedVal.value,
      rawValue: parsedVal.rawValue,
      stdDev: parsedVal.stdDev,
      unit: parsedVal.unit || unitHint,
      higherIsBetter,
      secondaryMetrics,
      pageNumber,
      tableLabel:
        typeof obj.tableLabel === "string" && obj.tableLabel.trim()
          ? obj.tableLabel.trim()
          : undefined,
      verbatimSnippet:
        typeof obj.verbatimSnippet === "string" && obj.verbatimSnippet.trim()
          ? obj.verbatimSnippet.trim().slice(0, 260)
          : undefined,
      confidence,
      unitAmbiguity: parsedVal.unitNote,
    });
  }

  return {
    title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : undefined,
    points: out,
  };
}

function canonicalizeSecondaryKey(rawKey: string): string {
  const k = rawKey.trim();
  if (/^(params?|parameters|model_?size)$/i.test(k)) return "params";
  if (/^(latency(_?ms)?|runtime|inference_?time)$/i.test(k)) return "latencyMs";
  if (/^(compute_?flops|flops|gflops|tflops|macs)$/i.test(k)) return "computeFlops";
  if (/^(memory(_?gb)?|vram|ram)$/i.test(k)) return "memoryGb";
  if (/^(throughput|fps|tokens_?per_?sec|speed)$/i.test(k)) return "throughput";
  return k;
}

// ── Publication-Grade Exporters (FR-26.3: CSV, Matplotlib, PGFPlots, SVG) ────

export interface BenchmarkChartExportSpec {
  title: string;
  chartMode: BenchmarkChartMode;
  groupedStyle: BenchmarkGroupedStyle;
  groupBy: BenchmarkGroupBy;
  datasetName: string;
  metricName: string;
  metricUnit: string;
  higherIsBetter: boolean;
  secondaryAxisKey: string;
  secondaryAxisLabel: string;
  secondaryAxisUnit: string;
  secondaryHigherIsBetter: boolean;
  logX: boolean;
  logY: boolean;
  showLabels: boolean;
  points: readonly BenchmarkDataPoint[];
  theme?: "light" | "dark";
}

function csvEscape(v: string | number | boolean | undefined): string {
  const s = v === undefined || v === null ? "" : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Exports filtered benchmark data points with full normalization, frontier status, and PDF provenance.
 */
export function exportBenchmarkToCsv(
  points: readonly BenchmarkDataPoint[],
  secondaryAxes: readonly BenchmarkSecondaryAxisMeta[],
  frontierIds: ReadonlySet<string>,
): string {
  const nonYearSec = secondaryAxes.filter((a) => a.key !== "year");
  const headers = [
    "Method",
    "Model Family",
    "Paper Title",
    "Authors",
    "Year",
    "Venue",
    "Dataset",
    "Split",
    "Metric",
    "Normalized Value",
    "StdDev",
    "Unit",
    "Raw Value",
    "Higher Is Better",
    "On Frontier",
    ...nonYearSec.map((a) => `${a.label}${a.unit ? ` (${a.unit})` : ""}`),
    "Page",
    "Table",
    "Confidence",
    "Unit Note",
    "Split Warning",
    "Verbatim Quote",
    "Zotero Item Key",
  ];

  const lines = [headers.map(csvEscape).join(",")];
  for (const p of points) {
    const row = [
      p.methodName,
      p.modelFamily ?? "",
      p.paperTitle,
      p.authorsSummary,
      p.year ?? "",
      p.venue ?? "",
      p.dataset,
      p.split ?? "",
      p.metric,
      p.value,
      p.stdDev ?? "",
      p.unit,
      p.rawValue,
      p.higherIsBetter ? "true" : "false",
      frontierIds.has(p.id) ? "true" : "false",
      ...nonYearSec.map((a) => p.secondaryMetrics[a.key]?.value ?? ""),
      p.pageNumber ?? "",
      p.tableLabel ?? "",
      p.confidence,
      p.unitAmbiguity ?? "",
      p.splitWarning ?? "",
      p.verbatimSnippet ?? "",
      p.itemKey,
    ];
    lines.push(row.map(csvEscape).join(","));
  }
  return lines.join("\n");
}

function pyStr(s: string): string {
  return JSON.stringify(s);
}

/**
 * Generates a self-contained, publication-ready Python Matplotlib script reproducing the active view.
 */
export function exportBenchmarkToMatplotlibPython(spec: BenchmarkChartExportSpec): string {
  const yLabel = spec.metricUnit ? `${spec.metricName} (${spec.metricUnit})` : spec.metricName;
  const xLabel =
    spec.chartMode === "sota_timeline"
      ? "Publication Year"
      : spec.secondaryAxisUnit
        ? `${spec.secondaryAxisLabel} (${spec.secondaryAxisUnit})`
        : spec.secondaryAxisLabel;

  const lines: string[] = [
    "# Generated offline by Prism Live SOTA & Pareto Benchmark Explorer",
    "import matplotlib.pyplot as plt",
    "import numpy as np",
    "",
    'plt.rcParams.update({"font.size": 11, "axes.spines.top": False, "axes.spines.right": False})',
    "fig, ax = plt.subplots(figsize=(8.8, 5.2), dpi=160)",
    "",
  ];

  if (spec.chartMode === "sota_timeline") {
    const res = computeSotaTimelineFrontier(spec.points, spec.higherIsBetter);
    const otherPts = res.plottedPoints.filter((p) => !res.frontierIds.has(p.id));
    const frontPts = res.frontierPoints;

    lines.push(
      `other_x = [${otherPts.map((p) => p.year).join(", ")}]`,
      `other_y = [${otherPts.map((p) => p.value).join(", ")}]`,
      `other_labels = [${otherPts.map((p) => pyStr(p.methodName)).join(", ")}]`,
      "",
      `sota_x = [${frontPts.map((n) => n.year).join(", ")}]`,
      `sota_y = [${frontPts.map((n) => n.value).join(", ")}]`,
      `sota_labels = [${frontPts.map((n) => pyStr(n.point.methodName)).join(", ")}]`,
      "",
      'if other_x:',
      '    ax.scatter(other_x, other_y, s=58, color="#64748B", alpha=0.72, label="Other methods", zorder=3)',
      'if sota_x:',
      '    ax.step(sota_x, sota_y, where="post", color="#2563EB", linewidth=2.2, linestyle="--", alpha=0.85, zorder=4)',
      '    ax.scatter(sota_x, sota_y, s=96, color="#2563EB", edgecolor="white", linewidth=1.4, label="SOTA Frontier", zorder=5)',
      '    for x, y, lbl in zip(sota_x, sota_y, sota_labels):',
      '        ax.annotate(lbl, (x, y), xytext=(5, 6), textcoords="offset points", fontsize=9, fontweight="bold", color="#1E3A8A")',
    );
  } else if (spec.chartMode === "pareto_scatter") {
    const res = computeParetoFrontier2D(spec.points, {
      secondaryAxisKey: spec.secondaryAxisKey,
      xHigherIsBetter: spec.secondaryHigherIsBetter,
      yHigherIsBetter: spec.higherIsBetter,
    });
    const dom = res.plottedPoints.filter((p) => !p.isPareto);
    const front = res.frontierPoints;

    lines.push(
      `dom_x = [${dom.map((p) => p.x).join(", ")}]`,
      `dom_y = [${dom.map((p) => p.y).join(", ")}]`,
      `dom_labels = [${dom.map((p) => pyStr(p.point.methodName)).join(", ")}]`,
      "",
      `pareto_x = [${front.map((p) => p.x).join(", ")}]`,
      `pareto_y = [${front.map((p) => p.y).join(", ")}]`,
      `pareto_labels = [${front.map((p) => pyStr(p.point.methodName)).join(", ")}]`,
      "",
      'if dom_x:',
      '    ax.scatter(dom_x, dom_y, s=58, color="#64748B", alpha=0.68, label="Dominated", zorder=3)',
      'if pareto_x:',
      '    ax.plot(pareto_x, pareto_y, color="#0D9488", linewidth=2.2, linestyle="--", zorder=4)',
      '    ax.scatter(pareto_x, pareto_y, s=98, color="#0D9488", edgecolor="white", linewidth=1.4, label="Pareto Frontier", zorder=5)',
      '    for x, y, lbl in zip(pareto_x, pareto_y, pareto_labels):',
      '        ax.annotate(lbl, (x, y), xytext=(6, 5), textcoords="offset points", fontsize=9, fontweight="bold", color="#115E59")',
    );
    if (spec.logX) lines.push('ax.set_xscale("log")');
  } else {
    const buckets = computeGroupedComparisonStats(
      spec.points,
      spec.groupBy,
      spec.higherIsBetter,
    );
    lines.push(`groups = [${buckets.map((b) => pyStr(b.group)).join(", ")}]`);
    if (spec.groupedStyle === "box") {
      lines.push(
        `group_data = [${buckets.map((b) => `[${b.points.map((p) => p.value).join(", ")}]`).join(", ")}]`,
        'bp = ax.boxplot(group_data, labels=groups, patch_artist=True, widths=0.52)',
        'for patch in bp["boxes"]:',
        '    patch.set(facecolor="#DBEAFE", edgecolor="#2563EB", linewidth=1.4)',
        'for med in bp["medians"]:',
        '    med.set(color="#1D4ED8", linewidth=2.0)',
      );
    } else {
      lines.push(
        `means = [${buckets.map((b) => Number(b.mean.toFixed(4))).join(", ")}]`,
        `bests = [${buckets.map((b) => Number(b.bestPoint.value.toFixed(4))).join(", ")}]`,
        "x = np.arange(len(groups))",
        'ax.bar(x - 0.18, means, width=0.35, color="#93C5FD", label="Group Mean")',
        'ax.bar(x + 0.18, bests, width=0.35, color="#2563EB", label="Group Best")',
        "ax.set_xticks(x)",
        "ax.set_xticklabels(groups, rotation=15, ha='right')",
      );
    }
  }

  if (spec.logY) lines.push('ax.set_yscale("log")');
  lines.push(
    "",
    `ax.set_title(${pyStr(`${spec.datasetName} — ${spec.metricName}`)}, fontweight="bold", pad=12)`,
    `ax.set_xlabel(${pyStr(spec.chartMode === "grouped_comparison" ? spec.groupBy : xLabel)})`,
    `ax.set_ylabel(${pyStr(yLabel)})`,
    'ax.grid(True, linestyle=":", alpha=0.45)',
    "ax.legend(frameon=False)",
    "plt.tight_layout()",
    'plt.savefig("benchmark_frontier.png", dpi=300)',
    "plt.show()",
  );
  return lines.join("\n");
}

function texEscape(s: string): string {
  return s
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

/**
 * Generates publication-ready LaTeX `pgfplots` code for Overleaf / NeurIPS / ICML / Nature papers.
 */
export function exportBenchmarkToPgfplotsTex(spec: BenchmarkChartExportSpec): string {
  const yLabel = texEscape(
    spec.metricUnit ? `${spec.metricName} (${spec.metricUnit})` : spec.metricName,
  );
  const xLabel = texEscape(
    spec.chartMode === "sota_timeline"
      ? "Publication Year"
      : spec.secondaryAxisUnit
        ? `${spec.secondaryAxisLabel} (${spec.secondaryAxisUnit})`
        : spec.secondaryAxisLabel,
  );
  const titleTex = texEscape(`${spec.datasetName} — ${spec.metricName}`);

  const lines: string[] = [
    "% Generated offline by Prism Live SOTA & Pareto Benchmark Explorer",
    "% Requires: \\usepackage{pgfplots} \\pgfplotsset{compat=1.18}",
    "\\begin{tikzpicture}",
  ];

  if (spec.chartMode === "sota_timeline") {
    const res = computeSotaTimelineFrontier(spec.points, spec.higherIsBetter);
    const otherPts = res.plottedPoints.filter((p) => !res.frontierIds.has(p.id));
    lines.push(
      "  \\begin{axis}[",
      "    width=12cm, height=7.2cm,",
      `    title={${titleTex}},`,
      `    xlabel={${xLabel}},`,
      `    ylabel={${yLabel}},`,
      spec.logY ? "    ymode=log," : "",
      "    grid=major, grid style={dotted, gray!45},",
      "    legend pos=north west, legend style={draw=none, fill=white, fill opacity=0.85},",
      "  ]",
    );
    if (otherPts.length > 0) {
      lines.push(
        "    \\addplot[only marks, mark=*, mark size=2.4pt, color=gray!75] coordinates {",
        ...otherPts.map((p) => `      (${p.year}, ${p.value}) % ${p.methodName}`),
        "    };",
        "    \\addlegendentry{Other methods}",
      );
    }
    if (res.frontierPoints.length > 0) {
      lines.push(
        "    \\addplot[const plot, thick, dashed, color=blue!75!black, mark=*, mark options={solid, fill=blue!75!black, scale=1.2}] coordinates {",
        ...res.frontierPoints.map((n) => `      (${n.year}, ${n.value}) % ${n.point.methodName}`),
        "    };",
        "    \\addlegendentry{SOTA Frontier}",
      );
      if (spec.showLabels) {
        for (const n of res.frontierPoints) {
          lines.push(
            `    \\node[anchor=south west, font=\\scriptsize\\bfseries, text=blue!65!black] at (axis cs:${n.year},${n.value}) {${texEscape(n.point.methodName)}};`,
          );
        }
      }
    }
    lines.push("  \\end{axis}");
  } else if (spec.chartMode === "pareto_scatter") {
    const res = computeParetoFrontier2D(spec.points, {
      secondaryAxisKey: spec.secondaryAxisKey,
      xHigherIsBetter: spec.secondaryHigherIsBetter,
      yHigherIsBetter: spec.higherIsBetter,
    });
    const dom = res.plottedPoints.filter((p) => !p.isPareto);
    lines.push(
      "  \\begin{axis}[",
      "    width=12cm, height=7.2cm,",
      `    title={${titleTex}},`,
      `    xlabel={${xLabel}},`,
      `    ylabel={${yLabel}},`,
      spec.logX ? "    xmode=log," : "",
      spec.logY ? "    ymode=log," : "",
      "    grid=major, grid style={dotted, gray!45},",
      "    legend pos=south east, legend style={draw=none, fill=white, fill opacity=0.85},",
      "  ]",
    );
    if (dom.length > 0) {
      lines.push(
        "    \\addplot[only marks, mark=*, mark size=2.3pt, color=gray!70] coordinates {",
        ...dom.map((p) => `      (${p.x}, ${p.y}) % ${p.point.methodName}`),
        "    };",
        "    \\addlegendentry{Dominated}",
      );
    }
    if (res.frontierPoints.length > 0) {
      lines.push(
        "    \\addplot[thick, dashed, color=teal!80!black, mark=*, mark options={solid, fill=teal!80!black, scale=1.25}] coordinates {",
        ...res.frontierPoints.map((p) => `      (${p.x}, ${p.y}) % ${p.point.methodName}`),
        "    };",
        "    \\addlegendentry{Pareto Frontier}",
      );
      if (spec.showLabels) {
        for (const p of res.frontierPoints) {
          lines.push(
            `    \\node[anchor=south west, font=\\scriptsize\\bfseries, text=teal!70!black] at (axis cs:${p.x},${p.y}) {${texEscape(p.point.methodName)}};`,
          );
        }
      }
    }
    lines.push("  \\end{axis}");
  } else {
    const buckets = computeGroupedComparisonStats(
      spec.points,
      spec.groupBy,
      spec.higherIsBetter,
    );
    const coords = buckets.map((b) => texEscape(b.group)).join(",");
    lines.push(
      "  \\begin{axis}[",
      "    ybar=4pt, bar width=12pt,",
      "    width=12.5cm, height=7.2cm,",
      `    title={${titleTex}},`,
      `    ylabel={${yLabel}},`,
      `    symbolic x coords={${coords || "Group"}},`,
      "    xtick=data, x tick label style={rotate=20, anchor=east, font=\\scriptsize},",
      "    grid=major, grid style={dotted, gray!45},",
      "    legend pos=north east, legend style={draw=none},",
      "  ]",
      "    \\addplot[fill=blue!30, draw=blue!65] coordinates {",
      ...buckets.map((b) => `      (${texEscape(b.group)}, ${Number(b.mean.toFixed(4))})`),
      "    };",
      "    \\addlegendentry{Mean}",
      "    \\addplot[fill=blue!75!black, draw=blue!85!black] coordinates {",
      ...buckets.map((b) => `      (${texEscape(b.group)}, ${Number(b.bestPoint.value.toFixed(4))})`),
      "    };",
      "    \\addlegendentry{Best}",
      "  \\end{axis}",
    );
  }

  lines.push("\\end{tikzpicture}");
  return lines.filter((l) => l !== "").join("\n");
}

function xmlEsc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates a completely self-contained, zero-CDN publication-grade SVG string
 * (suitable for direct `.svg` export and Canvas2D high-DPI `.png` rasterization).
 */
export function exportBenchmarkToStandaloneSvg(spec: BenchmarkChartExportSpec): string {
  const isDark = spec.theme === "dark";
  const bg = isDark ? "#141821" : "#FFFFFF";
  const plotBg = isDark ? "#1B212E" : "#FAFBFD";
  const ink = isDark ? "#F1F5F9" : "#0F172A";
  const muted = isDark ? "#94A3B8" : "#475569";
  const grid = isDark ? "#2A3447" : "#E2E8F0";
  const accent = spec.chartMode === "pareto_scatter" ? "#0D9488" : "#2563EB";
  const secondary = isDark ? "#94A3B8" : "#64748B";
  const fontStack = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

  const W = 920;
  const H = 560;
  const padL = 82;
  const padR = 40;
  const padT = 68;
  const padB = 74;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yLabel = spec.metricUnit ? `${spec.metricName} (${spec.metricUnit})` : spec.metricName;
  const xLabel =
    spec.chartMode === "sota_timeline"
      ? "Publication Year"
      : spec.chartMode === "pareto_scatter"
        ? spec.secondaryAxisUnit
          ? `${spec.secondaryAxisLabel} (${spec.secondaryAxisUnit})`
          : spec.secondaryAxisLabel
        : spec.groupBy === "venue"
          ? "Venue"
          : spec.groupBy === "split"
            ? "Evaluation Split"
            : "Model Family";

  const body: string[] = [
    `<rect width="${W}" height="${H}" rx="10" fill="${bg}" />`,
    `<text x="${padL}" y="29" font-family="${fontStack}" font-size="16" font-weight="700" fill="${ink}">${xmlEsc(`${spec.datasetName} — ${spec.metricName}`)}</text>`,
    `<text x="${padL}" y="47" font-family="${fontStack}" font-size="11.5" fill="${muted}">${xmlEsc(spec.title)} · ${spec.higherIsBetter ? "Higher is better ↑" : "Lower is better ↓"}</text>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" rx="6" fill="${plotBg}" stroke="${grid}" stroke-width="1" />`,
  ];

  // Top-right compact legend
  if (spec.chartMode === "grouped_comparison") {
    if (spec.groupedStyle === "bar") {
      body.push(
        `<rect x="${W - padR - 178}" y="22" width="10" height="10" rx="2" fill="${accent}" fill-opacity="0.38" />`,
        `<text x="${W - padR - 163}" y="31" font-family="${fontStack}" font-size="11" fill="${muted}">Group Mean</text>`,
        `<rect x="${W - padR - 86}" y="22" width="10" height="10" rx="2" fill="${accent}" />`,
        `<text x="${W - padR - 71}" y="31" font-family="${fontStack}" font-size="11" font-weight="600" fill="${ink}">Group Best</text>`,
      );
    }
  } else {
    const frontLbl = spec.chartMode === "pareto_scatter" ? "Pareto Frontier" : "SOTA Frontier";
    body.push(
      `<circle cx="${W - padR - 208}" cy="27" r="5" fill="${accent}" />`,
      `<text x="${W - padR - 198}" y="31" font-family="${fontStack}" font-size="11" font-weight="600" fill="${ink}">${frontLbl}</text>`,
      `<circle cx="${W - padR - 92}" cy="27" r="4.5" fill="${secondary}" fill-opacity="0.72" />`,
      `<text x="${W - padR - 82}" y="31" font-family="${fontStack}" font-size="11" fill="${muted}">${spec.chartMode === "pareto_scatter" ? "Dominated" : "Other"}</text>`,
    );
  }

  const tx = (v: number, min: number, max: number, useLog: boolean) => {
    if (useLog && min > 0 && max > min && v > 0) {
      const lMin = Math.log10(min);
      const lMax = Math.log10(max);
      return padL + ((Math.log10(v) - lMin) / Math.max(1e-9, lMax - lMin)) * plotW;
    }
    return padL + ((v - min) / Math.max(1e-9, max - min)) * plotW;
  };
  const ty = (v: number, min: number, max: number, useLog: boolean) => {
    if (useLog && min > 0 && max > min && v > 0) {
      const lMin = Math.log10(min);
      const lMax = Math.log10(max);
      return padT + plotH - ((Math.log10(v) - lMin) / Math.max(1e-9, lMax - lMin)) * plotH;
    }
    return padT + plotH - ((v - min) / Math.max(1e-9, max - min)) * plotH;
  };

  if (spec.chartMode === "grouped_comparison") {
    const buckets = computeGroupedComparisonStats(
      spec.points,
      spec.groupBy,
      spec.higherIsBetter,
    ).slice(0, 12);
    const allVals = buckets.flatMap((b) => [b.min, b.max, b.mean]);
    const rawMin = allVals.length ? Math.min(...allVals) : 0;
    const rawMax = allVals.length ? Math.max(...allVals) : 100;
    const span = rawMax - rawMin || Math.abs(rawMax) * 0.1 || 1;
    const yMin = spec.groupedStyle === "bar" && rawMin > 0 ? 0 : rawMin - span * 0.12;
    const yMax = rawMax + span * 0.14;

    const yTickVals = computeNiceAxisTicks(yMin, yMax, { targetCount: 5 });
    for (const val of yTickVals) {
      const y = ty(val, yMin, yMax, false);
      if (y < padT - 2 || y > padT + plotH + 2) continue;
      body.push(
        `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${grid}" stroke-dasharray="3 3" />`,
        `<text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="${fontStack}" font-size="10.5" fill="${muted}">${xmlEsc(formatBenchmarkValue(val, spec.metricUnit, true))}</text>`,
      );
    }

    const slotW = plotW / Math.max(1, buckets.length);
    buckets.forEach((b, idx) => {
      const cx = padL + (idx + 0.5) * slotW;
      if (spec.groupedStyle === "box") {
        const yMinPx = ty(b.min, yMin, yMax, false);
        const yMaxPx = ty(b.max, yMin, yMax, false);
        const yQ1 = ty(b.q1, yMin, yMax, false);
        const yQ3 = ty(b.q3, yMin, yMax, false);
        const yMed = ty(b.median, yMin, yMax, false);
        const boxW = Math.min(44, slotW * 0.48);
        body.push(
          `<line x1="${cx.toFixed(1)}" y1="${yMaxPx.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yMinPx.toFixed(1)}" stroke="${accent}" stroke-width="1.6" />`,
          `<line x1="${(cx - 9).toFixed(1)}" y1="${yMaxPx.toFixed(1)}" x2="${(cx + 9).toFixed(1)}" y2="${yMaxPx.toFixed(1)}" stroke="${accent}" stroke-width="1.6" />`,
          `<line x1="${(cx - 9).toFixed(1)}" y1="${yMinPx.toFixed(1)}" x2="${(cx + 9).toFixed(1)}" y2="${yMinPx.toFixed(1)}" stroke="${accent}" stroke-width="1.6" />`,
          `<rect x="${(cx - boxW / 2).toFixed(1)}" y="${Math.min(yQ1, yQ3).toFixed(1)}" width="${boxW.toFixed(1)}" height="${Math.max(5, Math.abs(yQ1 - yQ3)).toFixed(1)}" rx="4" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="1.8" />`,
          `<line x1="${(cx - boxW / 2).toFixed(1)}" y1="${yMed.toFixed(1)}" x2="${(cx + boxW / 2).toFixed(1)}" y2="${yMed.toFixed(1)}" stroke="${accent}" stroke-width="2.6" />`,
        );
      } else {
        const bw = Math.min(30, slotW * 0.34);
        const yMean = ty(b.mean, yMin, yMax, false);
        const yBest = ty(b.bestPoint.value, yMin, yMax, false);
        const yBase = padT + plotH;
        body.push(
          `<rect x="${(cx - bw - 2).toFixed(1)}" y="${yMean.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(3, yBase - yMean).toFixed(1)}" rx="3" fill="${accent}" fill-opacity="0.38" />`,
          `<rect x="${(cx + 2).toFixed(1)}" y="${yBest.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(3, yBase - yBest).toFixed(1)}" rx="3" fill="${accent}" />`,
          `<text x="${(cx + 2 + bw / 2).toFixed(1)}" y="${Math.max(padT + 12, yBest - 6).toFixed(1)}" text-anchor="middle" font-family="${fontStack}" font-size="10" font-weight="700" fill="${accent}">${xmlEsc(formatBenchmarkValue(b.bestPoint.value, spec.metricUnit, true))}</text>`,
        );
      }
      const lbl = b.group.length > 15 ? `${b.group.slice(0, 14)}…` : b.group;
      body.push(
        `<text x="${cx.toFixed(1)}" y="${(padT + plotH + 18).toFixed(1)}" text-anchor="middle" font-family="${fontStack}" font-size="10.5" font-weight="600" fill="${ink}">${xmlEsc(lbl)}</text>`,
        `<text x="${cx.toFixed(1)}" y="${(padT + plotH + 31).toFixed(1)}" text-anchor="middle" font-family="${fontStack}" font-size="9.5" fill="${muted}">n=${b.count}</text>`,
      );
    });
  } else {
    const isTimeline = spec.chartMode === "sota_timeline";
    const sota = isTimeline ? computeSotaTimelineFrontier(spec.points, spec.higherIsBetter) : null;
    const pareto = !isTimeline
      ? computeParetoFrontier2D(spec.points, {
          secondaryAxisKey: spec.secondaryAxisKey,
          xHigherIsBetter: spec.secondaryHigherIsBetter,
          yHigherIsBetter: spec.higherIsBetter,
        })
      : null;

    const coords = isTimeline
      ? sota!.plottedPoints.map((p) => ({
          point: p,
          x: p.year,
          y: p.value,
          isFrontier: sota!.frontierIds.has(p.id),
        }))
      : pareto!.plottedPoints.map((p) => ({
          point: p.point,
          x: p.x,
          y: p.y,
          isFrontier: p.isPareto,
        }));

    const xs = coords.map((c) => c.x);
    const ys = coords.map((c) => c.y);
    const useLogX = !isTimeline && spec.logX && xs.every((v) => v > 0);
    const useLogY = spec.logY && ys.every((v) => v > 0);

    let xMin = xs.length ? Math.min(...xs) : 0;
    let xMax = xs.length ? Math.max(...xs) : 10;
    let yMin = ys.length ? Math.min(...ys) : 0;
    let yMax = ys.length ? Math.max(...ys) : 100;

    if (useLogX) {
      xMin *= 0.78;
      xMax *= 1.28;
    } else {
      const dx = xMax - xMin || (isTimeline ? 2 : 1);
      xMin -= dx * 0.09;
      xMax += dx * 0.11;
    }
    if (useLogY) {
      yMin *= 0.82;
      yMax *= 1.22;
    } else {
      const dy = yMax - yMin || 1;
      yMin -= dy * 0.11;
      yMax += dy * 0.15;
    }

    const yTickVals = computeNiceAxisTicks(yMin, yMax, { isLog: useLogY, targetCount: 5 });
    for (const yVal of yTickVals) {
      const y = ty(yVal, yMin, yMax, useLogY);
      if (y < padT - 2 || y > padT + plotH + 2) continue;
      body.push(
        `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${grid}" stroke-dasharray="3 3" />`,
        `<text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-family="${fontStack}" font-size="10.5" fill="${muted}">${xmlEsc(formatBenchmarkValue(yVal, spec.metricUnit, true))}</text>`,
      );
    }

    const xTickVals = computeNiceAxisTicks(xMin, xMax, {
      isYear: isTimeline,
      isLog: useLogX,
      targetCount: 5,
    });
    for (const xVal of xTickVals) {
      const x = tx(xVal, xMin, xMax, useLogX);
      if (x < padL - 2 || x > W - padR + 2) continue;
      const xTickLbl = isTimeline
        ? String(Math.round(xVal))
        : formatBenchmarkValue(xVal, spec.secondaryAxisUnit, true);
      body.push(
        `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="${grid}" stroke-dasharray="3 3" opacity="0.65" />`,
        `<text x="${x.toFixed(1)}" y="${(padT + plotH + 18).toFixed(1)}" text-anchor="middle" font-family="${fontStack}" font-size="10.5" fill="${muted}">${xmlEsc(xTickLbl)}</text>`,
      );
    }

    // Optimal corner direction indicator for Pareto scatter
    if (!isTimeline) {
      const arrow =
        spec.secondaryHigherIsBetter && spec.higherIsBetter
          ? "↗"
          : !spec.secondaryHigherIsBetter && spec.higherIsBetter
            ? "↖"
            : spec.secondaryHigherIsBetter && !spec.higherIsBetter
              ? "↘"
              : "↙";
      const ox = spec.secondaryHigherIsBetter ? W - padR - 10 : padL + 10;
      const oy = spec.higherIsBetter ? padT + 18 : padT + plotH - 10;
      const oAnchor = spec.secondaryHigherIsBetter ? "end" : "start";
      body.push(
        `<text x="${ox}" y="${oy}" text-anchor="${oAnchor}" font-family="${fontStack}" font-size="10.5" font-weight="700" fill="${accent}" opacity="0.88">Better ${arrow}</text>`,
      );
    }

    // Frontier curve (step line for SOTA timeline, smooth polyline for Pareto)
    if (isTimeline && sota!.frontierPoints.length >= 2) {
      const pathParts: string[] = [];
      sota!.frontierPoints.forEach((n, idx) => {
        const px = tx(n.year, xMin, xMax, false);
        const py = ty(n.value, yMin, yMax, useLogY);
        if (idx === 0) {
          pathParts.push(`M ${px.toFixed(1)} ${py.toFixed(1)}`);
        } else {
          const prevY = ty(sota!.frontierPoints[idx - 1]!.value, yMin, yMax, useLogY);
          pathParts.push(`L ${px.toFixed(1)} ${prevY.toFixed(1)} L ${px.toFixed(1)} ${py.toFixed(1)}`);
        }
      });
      body.push(
        `<path d="${pathParts.join(" ")}" fill="none" stroke="${accent}" stroke-width="2.4" stroke-dasharray="6 4" />`,
      );
    } else if (!isTimeline && pareto!.frontierPoints.length >= 2) {
      const ptsStr = pareto!.frontierPoints
        .map((p) => `${tx(p.x, xMin, xMax, useLogX).toFixed(1)},${ty(p.y, yMin, yMax, useLogY).toFixed(1)}`)
        .join(" ");
      body.push(
        `<polyline points="${ptsStr}" fill="none" stroke="${accent}" stroke-width="2.4" stroke-dasharray="6 4" />`,
      );
    }

    // Error bars (± stdDev) + Points & frontier labels
    for (const c of coords) {
      const cx = tx(c.x, xMin, xMax, useLogX);
      const cy = ty(c.y, yMin, yMax, useLogY);
      const fill = c.isFrontier ? accent : secondary;
      if (c.point.stdDev && !useLogY) {
        const yHi = ty(c.y + c.point.stdDev, yMin, yMax, false);
        const yLo = ty(c.y - c.point.stdDev, yMin, yMax, false);
        body.push(
          `<line x1="${cx.toFixed(1)}" y1="${yHi.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${yLo.toFixed(1)}" stroke="${fill}" stroke-width="1.3" opacity="0.65" />`,
          `<line x1="${(cx - 3.5).toFixed(1)}" y1="${yHi.toFixed(1)}" x2="${(cx + 3.5).toFixed(1)}" y2="${yHi.toFixed(1)}" stroke="${fill}" stroke-width="1.3" opacity="0.65" />`,
          `<line x1="${(cx - 3.5).toFixed(1)}" y1="${yLo.toFixed(1)}" x2="${(cx + 3.5).toFixed(1)}" y2="${yLo.toFixed(1)}" stroke="${fill}" stroke-width="1.3" opacity="0.65" />`,
        );
      }
      if (c.isFrontier) {
        body.push(
          `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10.5" fill="${fill}" fill-opacity="0.16" />`,
        );
      }
      const r = c.isFrontier ? 6.5 : 4.8;
      body.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${fill}" fill-opacity="${c.isFrontier ? "1" : "0.7"}" stroke="${bg}" stroke-width="1.6" />`,
      );
      if (spec.showLabels && (c.isFrontier || coords.length <= 16)) {
        const lbl = c.point.methodName.length > 22 ? `${c.point.methodName.slice(0, 21)}…` : c.point.methodName;
        body.push(
          `<text x="${(cx + 9).toFixed(1)}" y="${(cy - 6).toFixed(1)}" font-family="${fontStack}" font-size="${c.isFrontier ? "10.5" : "9.5"}" font-weight="${c.isFrontier ? "700" : "500"}" fill="${c.isFrontier ? ink : muted}">${xmlEsc(lbl)}</text>`,
        );
      }
    }
  }

  // Axis captions
  body.push(
    `<text x="${(padL + plotW / 2).toFixed(1)}" y="${H - 18}" text-anchor="middle" font-family="${fontStack}" font-size="12" font-weight="600" fill="${ink}">${xmlEsc(xLabel)}${spec.chartMode === "pareto_scatter" && spec.logX ? " [log]" : ""}</text>`,
    `<text x="20" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 20 ${(padT + plotH / 2).toFixed(1)})" font-family="${fontStack}" font-size="12" font-weight="600" fill="${ink}">${xmlEsc(yLabel)}${spec.higherIsBetter ? " ↑" : " ↓"}${spec.logY ? " [log]" : ""}</text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${body.join("")}</svg>`;
}
