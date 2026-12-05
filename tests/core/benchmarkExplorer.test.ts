import { describe, expect, it } from "vitest";
import {
  auditVisibleSliceComparability,
  buildBenchmarkDatasetFromMatrix,
  buildBenchmarkExtractionMessages,
  computeGroupedComparisonStats,
  computeNiceAxisTicks,
  computeParetoFrontier2D,
  computeSotaTimelineFrontier,
  exportBenchmarkToCsv,
  exportBenchmarkToMatplotlibPython,
  exportBenchmarkToPgfplotsTex,
  exportBenchmarkToStandaloneSvg,
  finalizeBenchmarkDataset,
  formatBenchmarkValue,
  harmonizeAndAuditBenchmarkPoints,
  inferHigherIsBetter,
  parseBenchmarkExtractionBatch,
  parseQuantitativeValue,
  selectHighSignalBenchmarkPages,
  type BenchmarkChartExportSpec,
} from "../../src/core/benchmarkExplorer";
import type {
  BenchmarkDataPoint,
  BenchmarkSourcePaperMeta,
  ExtractionTableState,
} from "../../src/core/types";

function makePoint(overrides: Partial<BenchmarkDataPoint> = {}): BenchmarkDataPoint {
  return {
    id: overrides.id ?? "p-1",
    itemKey: overrides.itemKey ?? "ITEM1",
    attachmentKey: overrides.attachmentKey ?? "ATT1",
    paperTitle: overrides.paperTitle ?? "Sample Vision Paper",
    authorsSummary: overrides.authorsSummary ?? "Smith et al. 2024",
    year: overrides.year ?? 2024,
    venue: overrides.venue ?? "CVPR",
    methodName: overrides.methodName ?? "ViT-B/16",
    modelFamily: overrides.modelFamily ?? "ViT",
    dataset: overrides.dataset ?? "ImageNet-1K",
    split: overrides.split,
    metric: overrides.metric ?? "Top-1 Accuracy",
    value: overrides.value ?? 82.4,
    rawValue: overrides.rawValue ?? "82.4%",
    stdDev: overrides.stdDev,
    unit: overrides.unit ?? "%",
    higherIsBetter: overrides.higherIsBetter ?? true,
    secondaryMetrics: overrides.secondaryMetrics ?? {},
    pageNumber: overrides.pageNumber ?? 5,
    tableLabel: overrides.tableLabel ?? "Table 1",
    verbatimSnippet: overrides.verbatimSnippet ?? "ViT-B/16 achieves 82.4% Top-1 accuracy.",
    confidence: overrides.confidence ?? "high",
    unitAmbiguity: overrides.unitAmbiguity,
    splitWarning: overrides.splitWarning,
    excluded: overrides.excluded,
  };
}

describe("benchmarkExplorer quantitative parsing & normalization (FR-26.1)", () => {
  it("infers optimization direction accurately for higher- and lower-is-better metrics", () => {
    expect(inferHigherIsBetter("Top-1 Accuracy", "%")).toBe(true);
    expect(inferHigherIsBetter("F1 Score")).toBe(true);
    expect(inferHigherIsBetter("BLEU-4")).toBe(true);
    expect(inferHigherIsBetter("Throughput", "tok/s")).toBe(true);

    expect(inferHigherIsBetter("Latency", "ms")).toBe(false);
    expect(inferHigherIsBetter("WER", "%")).toBe(false);
    expect(inferHigherIsBetter("FID")).toBe(false);
    expect(inferHigherIsBetter("Perplexity")).toBe(false);
    expect(inferHigherIsBetter("Parameters", "M")).toBe(false);
    expect(inferHigherIsBetter("Compute FLOPs", "GFLOPs")).toBe(false);
    expect(inferHigherIsBetter("Error Rate", "%")).toBe(false);
  });

  it("parses percentages, stdDev, parameter scales, latencies, FLOPs, and memory into canonical units", () => {
    const pct = parseQuantitativeValue("84.2 ± 0.3%", "Top-1 Accuracy");
    expect(pct).not.toBeNull();
    expect(pct!.value).toBeCloseTo(84.2, 4);
    expect(pct!.stdDev).toBeCloseTo(0.3, 4);
    expect(pct!.unit).toBe("%");

    // Parenthesized stdDev and prose-embedded unit value (ignoring Table 2 / Top-1 digits)
    const paren = parseQuantitativeValue("84.2 (±0.3)%", "Top-1 Accuracy");
    expect(paren!.value).toBeCloseTo(84.2, 4);
    expect(paren!.stdDev).toBeCloseTo(0.3, 4);

    const proseMetric = parseQuantitativeValue("Table 2: Top-1 reaches 91.4 ± 0.2% on val", "Accuracy");
    expect(proseMetric!.value).toBeCloseTo(91.4, 4);
    expect(proseMetric!.stdDev).toBeCloseTo(0.2, 4);

    // Must NOT misparse model identifier numbers as quantitative metrics
    expect(parseQuantitativeValue("ResNet-50", "Baseline")).toBeNull();
    expect(parseQuantitativeValue("GPT-4 and Llama-3", "Baseline")).toBeNull();

    const params7b = parseQuantitativeValue("7B", "Parameters");
    expect(params7b!.value).toBeCloseTo(7000, 4);
    expect(params7b!.unit).toBe("M params");

    const params700m = parseQuantitativeValue("700M", "Parameters");
    expect(params700m!.value).toBeCloseTo(700, 4);
    expect(params700m!.unit).toBe("M params");

    const params125k = parseQuantitativeValue("125K", "Parameters");
    expect(params125k!.value).toBeCloseTo(0.125, 4);
    expect(params125k!.unit).toBe("M params");

    const latSec = parseQuantitativeValue("0.45 s", "Inference Latency");
    expect(latSec!.value).toBeCloseTo(450, 4);
    expect(latSec!.unit).toBe("ms");

    const latUs = parseQuantitativeValue("500 µs", "Inference Latency");
    expect(latUs!.value).toBeCloseTo(0.5, 4);
    expect(latUs!.unit).toBe("ms");

    const flopsT = parseQuantitativeValue("1.5 TFLOPs", "Compute");
    expect(flopsT!.value).toBeCloseTo(1500, 4);
    expect(flopsT!.unit).toBe("GFLOPs");

    const memMb = parseQuantitativeValue("512 MB", "VRAM Memory");
    expect(memMb!.value).toBeCloseTo(0.5, 4);
    expect(memMb!.unit).toBe("GB");

    expect(parseQuantitativeValue("N/A", "Accuracy")).toBeNull();
    expect(parseQuantitativeValue("—", "Accuracy")).toBeNull();
  });

  it("harmonizes mixed 0..1 ratios vs % and surfaces comparability warnings (FR-26.2)", () => {
    const pts = [
      makePoint({
        id: "p1",
        methodName: "Model A",
        value: 84.5,
        rawValue: "84.5%",
        unit: "%",
        split: "zero-shot",
      }),
      makePoint({
        id: "p2",
        methodName: "Model B",
        value: 0.872,
        rawValue: "0.872",
        unit: "",
        split: "5-shot",
      }),
      makePoint({
        id: "p3",
        methodName: "Model C",
        value: 89.0,
        rawValue: "89.0%",
        unit: "%",
        split: "5-shot",
        confidence: "low",
      }),
    ];

    const { points, warnings } = harmonizeAndAuditBenchmarkPoints(pts);
    const p2 = points.find((p) => p.id === "p2")!;
    expect(p2.value).toBeCloseTo(87.2, 4);
    expect(p2.unit).toBe("%");
    expect(p2.unitAmbiguity).toBeTruthy();

    expect(warnings.some((w) => w.kind === "unit_ambiguity")).toBe(true);
    expect(warnings.some((w) => w.kind === "mixed_splits")).toBe(true);
    expect(warnings.some((w) => w.kind === "low_confidence")).toBe(true);
  });

  it("formats compact and full benchmark values cleanly", () => {
    expect(formatBenchmarkValue(86.42, "%")).toBe("86.42%");
    expect(formatBenchmarkValue(7000, "M params", true)).toBe("7B");
    expect(formatBenchmarkValue(1200, "ms", true)).toBe("1.2s");
    expect(formatBenchmarkValue(1500, "GFLOPs", true)).toBe("1.5T");
  });

  it("reconciles cross-batch dataset/metric taxonomy aliases and clears mixed_splits dynamically when filtered", () => {
    const pts = [
      makePoint({ id: "p1", dataset: "IN-1K", metric: "top-1 acc", split: "zero-shot", value: 81.2 }),
      makePoint({ id: "p2", dataset: "imagenet 1k", metric: "Top-1 Accuracy", split: "5-shot", value: 86.5 }),
    ];
    const { points } = harmonizeAndAuditBenchmarkPoints(pts);
    expect(points[0]!.dataset).toBe("ImageNet-1K");
    expect(points[1]!.dataset).toBe("ImageNet-1K");
    expect(points[0]!.metric).toBe("Top-1 Accuracy");
    expect(points[1]!.metric).toBe("Top-1 Accuracy");

    // Full slice has mixed_splits warning
    const fullAudit = auditVisibleSliceComparability(points);
    expect(fullAudit.mixedSplits.sort()).toEqual(["5-shot", "zero-shot"]);
    expect(fullAudit.warnings.some((w) => w.kind === "mixed_splits")).toBe(true);

    // Filtering to a single split immediately resolves the mixed_splits warning!
    const isolatedAudit = auditVisibleSliceComparability(
      points.filter((p) => p.split === "zero-shot"),
    );
    expect(isolatedAudit.mixedSplits).toEqual([]);
    expect(isolatedAudit.warnings.some((w) => w.kind === "mixed_splits")).toBe(false);
  });

  it("generates crisp deduplicated integer year ticks and 1-2-5 nice linear/log ticks", () => {
    const yrTicks = computeNiceAxisTicks(2021.55, 2024.45, { isYear: true });
    expect(yrTicks).toEqual([2022, 2023, 2024]);

    const logTicks = computeNiceAxisTicks(8, 1200, { isLog: true });
    expect(logTicks).toContain(10);
    expect(logTicks).toContain(100);
    expect(logTicks).toContain(1000);

    const linTicks = computeNiceAxisTicks(71.2, 91.8, { targetCount: 5 });
    expect(linTicks.every((v) => v % 5 === 0)).toBe(true);
  });
});

describe("benchmarkExplorer SOTA timeline, 2D Pareto frontier & grouped stats", () => {
  it("computes monotonic SOTA timeline frontier for both higher- and lower-is-better", () => {
    const pts = [
      makePoint({ id: "a", year: 2020, value: 76.0, methodName: "ResNet-50" }),
      makePoint({ id: "b", year: 2021, value: 74.5, methodName: "Baseline-21" }), // not SOTA
      makePoint({ id: "c", year: 2021, value: 81.2, methodName: "ViT-B" }),
      makePoint({ id: "d", year: 2022, value: 80.9, methodName: "Swin-S" }), // below 81.2
      makePoint({ id: "e", year: 2023, value: 86.4, methodName: "EVA-02" }),
      makePoint({ id: "f", year: 2024, value: 92.0, methodName: "Excluded", excluded: true }),
    ];

    const sotaHi = computeSotaTimelineFrontier(pts, true);
    expect(sotaHi.frontierPoints.map((n) => n.point.id)).toEqual(["a", "c", "e"]);
    expect(sotaHi.totalDelta).toBeCloseTo(10.4, 4);
    expect(sotaHi.frontierIds.has("f")).toBe(false);

    // Lower is better (e.g. FID or WER)
    const errPts = [
      makePoint({ id: "e1", year: 2020, value: 14.2, higherIsBetter: false }),
      makePoint({ id: "e2", year: 2021, value: 15.0, higherIsBetter: false }),
      makePoint({ id: "e3", year: 2022, value: 9.8, higherIsBetter: false }),
      makePoint({ id: "e4", year: 2024, value: 6.1, higherIsBetter: false }),
    ];
    const sotaLo = computeSotaTimelineFrontier(errPts, false);
    expect(sotaLo.frontierPoints.map((n) => n.point.id)).toEqual(["e1", "e3", "e4"]);
    expect(sotaLo.totalDelta).toBeCloseTo(-8.1, 4);
  });

  it("computes exact 2D Pareto-optimal frontier across all 4 quadrant optimization directions", () => {
    const mk = (id: string, x: number, y: number) =>
      makePoint({
        id,
        methodName: id,
        value: y,
        secondaryMetrics: {
          params: { value: x, rawValue: `${x}M`, unit: "M", higherIsBetter: false },
        },
      });

    const pts = [
      mk("tiny-low", 10, 72),
      mk("mid-good", 50, 82),
      mk("mid-dom", 60, 80), // dominated by mid-good when min X, max Y
      mk("big-best", 200, 88),
      mk("big-bad", 220, 70),
    ];

    // Quadrant 1: Min X (smaller params), Max Y (higher accuracy)
    const q1 = computeParetoFrontier2D(pts, {
      secondaryAxisKey: "params",
      xHigherIsBetter: false,
      yHigherIsBetter: true,
    });
    expect(Array.from(q1.frontierIds).sort()).toEqual(["big-best", "mid-good", "tiny-low"]);
    expect(q1.dominatedIds.has("mid-dom")).toBe(true);
    expect(q1.dominatedIds.has("big-bad")).toBe(true);

    // Quadrant 2: Max X, Max Y
    const q2 = computeParetoFrontier2D(pts, {
      secondaryAxisKey: "params",
      xHigherIsBetter: true,
      yHigherIsBetter: true,
    });
    expect(Array.from(q2.frontierIds).sort()).toEqual(["big-bad", "big-best"]);

    // Quadrant 3: Min X, Min Y
    const q3 = computeParetoFrontier2D(pts, {
      secondaryAxisKey: "params",
      xHigherIsBetter: false,
      yHigherIsBetter: false,
    });
    expect(Array.from(q3.frontierIds).sort()).toEqual(["big-bad", "tiny-low"]);

    // Quadrant 4: Max X, Min Y
    const q4 = computeParetoFrontier2D(pts, {
      secondaryAxisKey: "params",
      xHigherIsBetter: true,
      yHigherIsBetter: false,
    });
    expect(Array.from(q4.frontierIds)).toEqual(["big-bad"]);
  });

  it("computes grouped comparison statistics (mean, quartiles, bestPoint) by modelFamily, venue, and split", () => {
    const pts = [
      makePoint({ id: "1", modelFamily: "ViT", venue: "CVPR", split: "test", value: 80 }),
      makePoint({ id: "2", modelFamily: "ViT", venue: "ICCV", split: "test", value: 84 }),
      makePoint({ id: "3", modelFamily: "ViT", venue: "CVPR", split: "val", value: 88 }),
      makePoint({ id: "4", modelFamily: "CNN", venue: "CVPR", split: "test", value: 78 }),
      makePoint({ id: "5", modelFamily: "CNN", venue: "NeurIPS", split: "val", value: 82 }),
    ];

    const byFamily = computeGroupedComparisonStats(pts, "modelFamily", true);
    expect(byFamily).toHaveLength(2);
    expect(byFamily[0]!.group).toBe("ViT");
    expect(byFamily[0]!.mean).toBeCloseTo(84, 4);
    expect(byFamily[0]!.median).toBeCloseTo(84, 4);
    expect(byFamily[0]!.min).toBe(80);
    expect(byFamily[0]!.max).toBe(88);
    expect(byFamily[0]!.bestPoint.id).toBe("3");

    const byVenue = computeGroupedComparisonStats(pts, "venue", true);
    expect(byVenue.map((b) => b.group)).toContain("CVPR");
    expect(byVenue.map((b) => b.group)).toContain("NeurIPS");

    const bySplit = computeGroupedComparisonStats(pts, "split", true);
    expect(bySplit.map((b) => b.group).sort()).toEqual(["test", "val"]);
  });
});

describe("benchmarkExplorer Matrix converter, LLM parser & offline exporters (FR-26.3)", () => {
  it("converts a Research Extraction Matrix instantaneously (zero LLM) preserving PDF provenance", () => {
    const table: ExtractionTableState = {
      id: "ext-1",
      title: "Vision Backbones",
      sourceLabel: "ImageNet Survey",
      columns: [
        { id: "c-ds", name: "Dataset", instruction: "" },
        { id: "c-meth", name: "Method", instruction: "" },
        { id: "c-acc", name: "Top-1 Accuracy", instruction: "" },
        { id: "c-par", name: "Parameters", instruction: "" },
        { id: "c-lat", name: "Latency", instruction: "" },
        { id: "c-base", name: "Baseline", instruction: "" },
        { id: "c-lim", name: "Limitations", instruction: "" },
      ],
      rows: [
        {
          itemKey: "K1",
          attachmentKey: "A1",
          paperTitle: "ConvNeXt: A ConvNet for the 2020s",
          authorsSummary: "Liu et al. 2022",
          year: "2022",
          status: "done",
          cells: {
            "c-ds": { columnId: "c-ds", itemKey: "K1", value: "ImageNet-1K" },
            "c-meth": { columnId: "c-meth", itemKey: "K1", value: "ConvNeXt-B" },
            "c-acc": {
              columnId: "c-acc",
              itemKey: "K1",
              value: "83.8%",
              pageNumber: 6,
              quoteSnippet: "ConvNeXt-B reaches 83.8%",
            },
            "c-par": { columnId: "c-par", itemKey: "K1", value: "89M", pageNumber: 6 },
            "c-lat": { columnId: "c-lat", itemKey: "K1", value: "14.2 ms", pageNumber: 7 },
            "c-base": { columnId: "c-base", itemKey: "K1", value: "ResNet-50" },
            "c-lim": { columnId: "c-lim", itemKey: "K1", value: "Requires 300 epochs of pretraining." },
          },
        },
        {
          itemKey: "K2",
          attachmentKey: "A2",
          paperTitle: "Swin Transformer",
          authorsSummary: "Liu et al. 2021",
          year: "2021",
          status: "done",
          cells: {
            "c-ds": { columnId: "c-ds", itemKey: "K2", value: "ImageNet-1K" },
            "c-meth": { columnId: "c-meth", itemKey: "K2", value: "Swin-B" },
            "c-acc": {
              columnId: "c-acc",
              itemKey: "K2",
              value: "83.5%",
              pageNumber: 5,
              quoteSnippet: "Swin-B gets 83.5% top-1",
            },
            "c-par": { columnId: "c-par", itemKey: "K2", value: "88M", pageNumber: 5 },
            "c-lat": { columnId: "c-lat", itemKey: "K2", value: "18.5 ms", pageNumber: 5 },
            "c-base": { columnId: "c-base", itemKey: "K2", value: "ViT-B/16" },
            "c-lim": { columnId: "c-lim", itemKey: "K2", value: "Shifted window overhead on mobile." },
          },
        },
      ],
      running: false,
      completedCount: 2,
      totalCount: 2,
      createdAt: 1000,
      updatedAt: 2000,
    };

    const ds = buildBenchmarkDatasetFromMatrix(table, "bench-test-1");
    expect(ds.sourceKind).toBe("matrix");
    expect(ds.points).toHaveLength(2);
    expect(ds.datasets).toEqual(["ImageNet-1K"]);
    expect(ds.metrics).toEqual(["Top-1 Accuracy"]);
    expect(ds.defaultChartMode).toBe("pareto_scatter");
    expect(ds.points[0]!.pageNumber).toBe(6);
    expect(ds.points[0]!.verbatimSnippet).toContain("83.8%");
    expect(ds.points[0]!.secondaryMetrics.params?.value).toBe(89);
    expect(ds.points[0]!.secondaryMetrics.latencyMs?.value).toBeCloseTo(14.2, 4);
  });

  it("selects high-signal table pages, builds grounded LLM prompts, and parses JSON batches", () => {
    const pages = Array.from({ length: 14 }, (_, idx) => ({
      pageNumber: idx + 1,
      text:
        idx === 0
          ? "Abstract: We propose FastNet achieving 85.1%."
          : idx === 6
            ? "Table 2: Main Benchmark Results on ImageNet-1K: 85.1% 86.2% 87.3% with 45M params and 12.1 ms latency."
            : "Background prose without quantitative tables.",
    }));

    const selected = selectHighSignalBenchmarkPages(pages, 4);
    expect(selected.map((p) => p.pageNumber)).toContain(1);
    expect(selected.map((p) => p.pageNumber)).toContain(7);

    const meta: BenchmarkSourcePaperMeta = {
      itemKey: "PAPER_X",
      attachmentKey: "ATT_X",
      title: "FastNet: Efficient Vision Backbone",
      authorsSummary: "Chen et al. 2025",
      year: 2025,
      venue: "ICLR",
      hasPdf: true,
    };

    const msgs = buildBenchmarkExtractionMessages({
      papers: [{ meta, pages }],
      focusHint: "ImageNet-1K Top-1 vs latency",
      existingTaxonomy: { datasets: ["ImageNet-1K"], metrics: ["Top-1 Accuracy"] },
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[1]!.parts[0]!.type === "text" && msgs[1]!.parts[0]!.text).toContain("PAPER_X");
    expect(msgs[1]!.parts[0]!.type === "text" && msgs[1]!.parts[0]!.text).toContain("Canonical Naming");

    const rawLlm = [
      "```json",
      JSON.stringify({
        title: "FastNet vs Baselines",
        points: [
          {
            itemKey: "PAPER_X",
            methodName: "FastNet-B",
            modelFamily: "CNN",
            dataset: "ImageNet-1K",
            split: "val",
            metric: "Top-1 Accuracy",
            rawValue: "85.1 ± 0.1%",
            unit: "%",
            higherIsBetter: true,
            secondaryMetrics: {
              params: "45M",
              latency: "12.1 ms",
              flops: "9.4 GFLOPs",
            },
            pageNumber: 7,
            tableLabel: "Table 2",
            verbatimSnippet: "FastNet-B achieves 85.1 ± 0.1% at 12.1 ms.",
            confidence: "high",
          },
          // Duplicate should be deduped
          {
            itemKey: "PAPER_X",
            methodName: "FastNet-B",
            dataset: "ImageNet-1K",
            split: "val",
            metric: "Top-1 Accuracy",
            rawValue: "85.1%",
            unit: "%",
            pageNumber: 7,
          },
        ],
      }),
      "```",
    ].join("\n");

    const parsed = parseBenchmarkExtractionBatch(rawLlm, [meta], "bpt-test");
    expect(parsed.title).toBe("FastNet vs Baselines");
    expect(parsed.points).toHaveLength(1);
    expect(parsed.points[0]!.secondaryMetrics.params?.value).toBe(45);
    expect(parsed.points[0]!.secondaryMetrics.latencyMs?.value).toBeCloseTo(12.1, 4);
    expect(parsed.points[0]!.secondaryMetrics.computeFlops?.value).toBeCloseTo(9.4, 4);
  });

  it("exports valid CSV, Python Matplotlib, LaTeX PGFPlots, and standalone SVG across all chart modes", () => {
    const pts = [
      makePoint({
        id: "p1",
        year: 2022,
        methodName: "ConvNeXt-B",
        value: 83.8,
        secondaryMetrics: {
          params: { value: 89, rawValue: "89M", unit: "M", higherIsBetter: false },
        },
      }),
      makePoint({
        id: "p2",
        year: 2024,
        methodName: "ViT_Large & Co%",
        value: 87.4,
        secondaryMetrics: {
          params: { value: 304, rawValue: "304M", unit: "M", higherIsBetter: false },
        },
      }),
    ];

    const ds = finalizeBenchmarkDataset({
      id: "bench-exp",
      title: "ImageNet Frontier",
      sourceKind: "llm_extract",
      sourcePapers: [
        {
          itemKey: "ITEM1",
          title: "Sample",
          authorsSummary: "Smith et al.",
          hasPdf: true,
        },
      ],
      rawPoints: pts,
    });

    const csv = exportBenchmarkToCsv(ds.points, ds.secondaryAxes, new Set(["p2"]));
    expect(csv).toContain("Normalized Value");
    expect(csv).toContain("Zotero Item Key");
    expect(csv).toContain("ConvNeXt-B");

    const modes: Array<BenchmarkChartExportSpec["chartMode"]> = [
      "sota_timeline",
      "pareto_scatter",
      "grouped_comparison",
    ];

    for (const mode of modes) {
      const spec: BenchmarkChartExportSpec = {
        title: ds.title,
        chartMode: mode,
        groupedStyle: mode === "grouped_comparison" ? "box" : "bar",
        groupBy: "modelFamily",
        datasetName: "ImageNet-1K",
        metricName: "Top-1 Accuracy",
        metricUnit: "%",
        higherIsBetter: true,
        secondaryAxisKey: "params",
        secondaryAxisLabel: "Parameters",
        secondaryAxisUnit: "M",
        secondaryHigherIsBetter: false,
        logX: mode === "pareto_scatter",
        logY: false,
        showLabels: true,
        points: ds.points,
        theme: "dark",
      };

      const py = exportBenchmarkToMatplotlibPython(spec);
      expect(py).toContain("import matplotlib.pyplot as plt");
      expect(py).toContain("ImageNet-1K");

      const tex = exportBenchmarkToPgfplotsTex(spec);
      expect(tex).toContain("\\begin{tikzpicture}");
      expect(tex).toContain("\\end{tikzpicture}");
      if (mode !== "grouped_comparison") {
        expect(tex).toContain("ViT\\_Large \\& Co\\%"); // Special LaTeX chars escaped in node label!
      }

      const svg = exportBenchmarkToStandaloneSvg(spec);
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      expect(svg).toContain("ImageNet-1K");
    }
  });
});
