import type { JSX } from "preact";
import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import {
  computeGroupedComparisonStats,
  computeNiceAxisTicks,
  computeParetoFrontier2D,
  computeSotaTimelineFrontier,
  formatBenchmarkValue,
} from "../../core/benchmarkExplorer";
import type {
  BenchmarkChartMode,
  BenchmarkDataPoint,
  BenchmarkGroupBy,
  BenchmarkGroupedStyle,
} from "../../core/types";
import { FitViewIcon } from "../components/Icons";
import { useI18n } from "../i18nContext";

export interface BenchmarkChartSvgProps {
  chartMode: BenchmarkChartMode;
  groupedStyle: BenchmarkGroupedStyle;
  groupBy: BenchmarkGroupBy;
  points: readonly BenchmarkDataPoint[];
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
  frontierOnly: boolean;
  showLabels: boolean;
  selectedPointId: string | null;
  onSelectPoint: (point: BenchmarkDataPoint) => void;
  onJumpToPdf: (point: BenchmarkDataPoint) => void;
}

const VIEW_W = 920;
const VIEW_H = 490;
const PAD_L = 80;
const PAD_R = 34;
const PAD_T = 26;
const PAD_B = 62;
const PLOT_W = VIEW_W - PAD_L - PAD_R;
const PLOT_H = VIEW_H - PAD_T - PAD_B;

const FAMILY_PALETTE = [
  "#3B82F6",
  "#0D9488",
  "#7C3AED",
  "#D97706",
  "#E11D48",
  "#0284C7",
  "#059669",
  "#9333EA",
];

function hashColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) | 0;
  }
  return FAMILY_PALETTE[Math.abs(h) % FAMILY_PALETTE.length]!;
}

interface PlotNode {
  point: BenchmarkDataPoint;
  xVal: number;
  yVal: number;
  px: number;
  py: number;
  isFrontier: boolean;
  color: string;
}

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
}

export function BenchmarkChartSvg({
  chartMode,
  groupedStyle,
  groupBy,
  points,
  datasetName,
  metricName,
  metricUnit,
  higherIsBetter,
  secondaryAxisKey,
  secondaryAxisLabel,
  secondaryAxisUnit,
  secondaryHigherIsBetter,
  logX,
  logY,
  frontierOnly,
  showLabels,
  selectedPointId,
  onSelectPoint,
  onJumpToPdf,
}: BenchmarkChartSvgProps): JSX.Element {
  const { t } = useI18n();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<{
    point: BenchmarkDataPoint;
    isFrontier: boolean;
    px?: number;
    py?: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      if (chartMode === "grouped_comparison") return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      setZoom((prev) => {
        const next = Math.max(1, Math.min(5, Number((prev * factor).toFixed(3))));
        if (next <= 1.01) setPan({ x: 0, y: 0 });
        return next;
      });
    },
    [chartMode],
  );

  const handleMouseDown = useCallback(
    (e: MouseEvent) => {
      if (chartMode === "grouped_comparison" || zoom <= 1.01) return;
      if ((e.target as HTMLElement)?.closest?.(".prism-bench-node-hit")) return;
      dragRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        originX: pan.x,
        originY: pan.y,
      };
    },
    [chartMode, zoom, pan],
  );

  const handleMouseMove = useCallback((e: MouseEvent) => {
    const d = dragRef.current;
    if (!d?.active) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    setPan({
      x: Math.max(-PLOT_W * 0.7, Math.min(PLOT_W * 0.7, d.originX + dx)),
      y: Math.max(-PLOT_H * 0.7, Math.min(PLOT_H * 0.7, d.originY + dy)),
    });
  }, []);

  const handleMouseUp = useCallback(() => {
    if (dragRef.current) dragRef.current.active = false;
  }, []);

  const yAxisTitle = metricUnit ? `${metricName} (${metricUnit})` : metricName;
  const xAxisTitle =
    chartMode === "sota_timeline"
      ? t("benchmark.axis.year")
      : chartMode === "pareto_scatter"
        ? secondaryAxisUnit
          ? `${secondaryAxisLabel} (${secondaryAxisUnit})`
          : secondaryAxisLabel
        : groupBy === "venue"
          ? t("benchmark.groupBy.venue")
          : groupBy === "split"
            ? t("benchmark.groupBy.split")
            : t("benchmark.groupBy.family");

  const sotaData = useMemo(
    () =>
      chartMode === "sota_timeline"
        ? computeSotaTimelineFrontier(points, higherIsBetter)
        : null,
    [chartMode, points, higherIsBetter],
  );

  const paretoData = useMemo(
    () =>
      chartMode === "pareto_scatter"
        ? computeParetoFrontier2D(points, {
            secondaryAxisKey,
            xHigherIsBetter: secondaryHigherIsBetter,
            yHigherIsBetter: higherIsBetter,
          })
        : null,
    [chartMode, points, secondaryAxisKey, secondaryHigherIsBetter, higherIsBetter],
  );

  const groupedBuckets = useMemo(
    () =>
      chartMode === "grouped_comparison"
        ? computeGroupedComparisonStats(points, groupBy, higherIsBetter).slice(0, 12)
        : [],
    [chartMode, points, groupBy, higherIsBetter],
  );

  const applyZoomX = useCallback(
    (rawPx: number) => {
      const center = PAD_L + PLOT_W / 2;
      return center + (rawPx - center) * zoom + pan.x;
    },
    [zoom, pan.x],
  );

  const applyZoomY = useCallback(
    (rawPy: number) => {
      const center = PAD_T + PLOT_H / 2;
      return center + (rawPy - center) * zoom + pan.y;
    },
    [zoom, pan.y],
  );

  const scatterState = useMemo(() => {
    if (chartMode === "grouped_comparison") return null;
    const isTimeline = chartMode === "sota_timeline";
    const basePoints = isTimeline
      ? (sotaData?.plottedPoints ?? []).map((p) => ({
          point: p,
          x: p.year,
          y: p.value,
          isFrontier: sotaData?.frontierIds.has(p.id) ?? false,
        }))
      : (paretoData?.plottedPoints ?? []).map((p) => ({
          point: p.point,
          x: p.x,
          y: p.y,
          isFrontier: p.isPareto,
        }));

    const filtered = frontierOnly ? basePoints.filter((b) => b.isFrontier) : basePoints;
    if (filtered.length === 0) return { empty: true as const };

    const xs = filtered.map((c) => c.x);
    const ys = filtered.map((c) => c.y);
    const useLogX = !isTimeline && logX && xs.every((v) => v > 0);
    const useLogY = logY && ys.every((v) => v > 0);

    let xMin = Math.min(...xs);
    let xMax = Math.max(...xs);
    let yMin = Math.min(...ys);
    let yMax = Math.max(...ys);

    if (useLogX) {
      xMin *= 0.78;
      xMax *= 1.28;
      if (xMax <= xMin * 1.05) {
        xMin *= 0.5;
        xMax *= 2;
      }
    } else if (isTimeline) {
      const span = Math.max(1, xMax - xMin);
      const pad = Math.max(0.45, span * 0.08);
      xMin -= pad;
      xMax += pad;
    } else {
      const dx = xMax - xMin || Math.abs(xMax) * 0.1 || 1;
      xMin -= dx * 0.09;
      xMax += dx * 0.12;
    }

    if (useLogY) {
      yMin *= 0.82;
      yMax *= 1.22;
      if (yMax <= yMin * 1.05) {
        yMin *= 0.5;
        yMax *= 2;
      }
    } else {
      const dy = yMax - yMin || Math.abs(yMax) * 0.1 || 1;
      yMin -= dy * 0.12;
      yMax += dy * 0.16;
    }

    const toPx = (v: number) => {
      const norm = useLogX
        ? (Math.log10(Math.max(1e-12, v)) - Math.log10(xMin)) /
          Math.max(1e-9, Math.log10(xMax) - Math.log10(xMin))
        : (v - xMin) / Math.max(1e-9, xMax - xMin);
      return applyZoomX(PAD_L + norm * PLOT_W);
    };

    const toPy = (v: number) => {
      const norm = useLogY
        ? (Math.log10(Math.max(1e-12, v)) - Math.log10(yMin)) /
          Math.max(1e-9, Math.log10(yMax) - Math.log10(yMin))
        : (v - yMin) / Math.max(1e-9, yMax - yMin);
      return applyZoomY(PAD_T + PLOT_H - norm * PLOT_H);
    };

    const nodes: PlotNode[] = filtered.map((c) => ({
      point: c.point,
      xVal: c.x,
      yVal: c.y,
      px: toPx(c.x),
      py: toPy(c.y),
      isFrontier: c.isFrontier,
      color: c.isFrontier
        ? isTimeline
          ? "var(--prism-bench-sota)"
          : "var(--prism-bench-pareto)"
        : hashColor(c.point.modelFamily || c.point.methodName),
    }));

    // Publication-grade nice ticks (no duplicate years, 1-2-5 log & linear steps)
    const xTickVals = computeNiceAxisTicks(xMin, xMax, {
      isYear: isTimeline,
      isLog: useLogX,
      targetCount: 6,
    });
    const yTickVals = computeNiceAxisTicks(yMin, yMax, {
      isLog: useLogY,
      targetCount: 5,
    });

    const xTicks = xTickVals.map((xv) => ({
      val: xv,
      px: toPx(xv),
      label: isTimeline
        ? String(Math.round(xv))
        : formatBenchmarkValue(xv, secondaryAxisUnit, true),
    }));

    const yTicks = yTickVals.map((yv) => ({
      val: yv,
      py: toPy(yv),
      label: formatBenchmarkValue(yv, metricUnit, true),
    }));

    // Frontier path SVG d-string
    let frontierPath = "";
    let frontierAreaPath = "";
    if (isTimeline && (sotaData?.frontierPoints.length ?? 0) >= 2) {
      const fp = sotaData!.frontierPoints;
      const parts: string[] = [];
      fp.forEach((n, idx) => {
        const x = toPx(n.year);
        const y = toPy(n.value);
        if (idx === 0) {
          parts.push(`M ${x.toFixed(1)} ${y.toFixed(1)}`);
        } else {
          const prevY = toPy(fp[idx - 1]!.value);
          parts.push(`L ${x.toFixed(1)} ${prevY.toFixed(1)} L ${x.toFixed(1)} ${y.toFixed(1)}`);
        }
      });
      frontierPath = parts.join(" ");
      const firstX = toPx(fp[0]!.year);
      const lastX = toPx(fp[fp.length - 1]!.year);
      const baseLine = higherIsBetter ? PAD_T + PLOT_H : PAD_T;
      frontierAreaPath = `${frontierPath} L ${lastX.toFixed(1)} ${baseLine} L ${firstX.toFixed(1)} ${baseLine} Z`;
    } else if (!isTimeline && (paretoData?.frontierPoints.length ?? 0) >= 2) {
      const fp = paretoData!.frontierPoints;
      frontierPath = fp
        .map((p, idx) => `${idx === 0 ? "M" : "L"} ${toPx(p.x).toFixed(1)} ${toPy(p.y).toFixed(1)}`)
        .join(" ");
    }

    // Collision-avoidant label placement (prioritize selected + frontier first)
    const placedBoxes: LabelBox[] = [];
    const labelPlacements = new Map<string, { x: number; y: number; anchor: "start" | "end" }>();
    if (showLabels) {
      const ordered = [...nodes].sort((a, b) => {
        if (a.point.id === selectedPointId) return -1;
        if (b.point.id === selectedPointId) return 1;
        if (a.isFrontier !== b.isFrontier) return a.isFrontier ? -1 : 1;
        return 0;
      });
      for (const n of ordered) {
        if (!n.isFrontier && n.point.id !== selectedPointId && nodes.length > 18) continue;
        const textLen = Math.min(22, n.point.methodName.length);
        const estW = textLen * 6.3 + 10;
        const estH = 16;
        const candidates: Array<{ x: number; y: number; anchor: "start" | "end"; box: LabelBox }> = [
          {
            x: n.px + 10,
            y: n.py - 8,
            anchor: "start",
            box: { x: n.px + 10, y: n.py - 21, w: estW, h: estH },
          },
          {
            x: n.px - 10,
            y: n.py - 8,
            anchor: "end",
            box: { x: n.px - 10 - estW, y: n.py - 21, w: estW, h: estH },
          },
          {
            x: n.px + 10,
            y: n.py + 16,
            anchor: "start",
            box: { x: n.px + 10, y: n.py + 4, w: estW, h: estH },
          },
          {
            x: n.px - 10,
            y: n.py + 16,
            anchor: "end",
            box: { x: n.px - 10 - estW, y: n.py + 4, w: estW, h: estH },
          },
        ];

        for (const cand of candidates) {
          if (
            cand.box.x < PAD_L + 2 ||
            cand.box.x + cand.box.w > VIEW_W - PAD_R + 4 ||
            cand.box.y < PAD_T + 2 ||
            cand.box.y + cand.box.h > PAD_T + PLOT_H
          ) {
            continue;
          }
          if (!placedBoxes.some((b) => boxesOverlap(b, cand.box))) {
            placedBoxes.push(cand.box);
            labelPlacements.set(n.point.id, { x: cand.x, y: cand.y, anchor: cand.anchor });
            break;
          }
        }
      }
    }

    const hasAnyWarn = nodes.some((n) => Boolean(n.point.unitAmbiguity || n.point.splitWarning));

    return {
      empty: false as const,
      isTimeline,
      nodes,
      xTicks,
      yTicks,
      frontierPath,
      frontierAreaPath,
      labelPlacements,
      toPy,
      useLogX,
      useLogY,
      hasAnyWarn,
    };
  }, [
    chartMode,
    sotaData,
    paretoData,
    frontierOnly,
    logX,
    logY,
    applyZoomX,
    applyZoomY,
    secondaryAxisUnit,
    metricUnit,
    higherIsBetter,
    showLabels,
    selectedPointId,
  ]);

  const groupedState = useMemo(() => {
    if (chartMode !== "grouped_comparison") return null;
    if (groupedBuckets.length === 0) return { empty: true as const };

    const allVals = groupedBuckets.flatMap((b) => [b.min, b.max, b.mean]);
    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const span = rawMax - rawMin || Math.abs(rawMax) * 0.1 || 1;
    const yMin = groupedStyle === "bar" && rawMin > 0 ? 0 : rawMin - span * 0.12;
    const yMax = rawMax + span * 0.16;

    const toPy = (v: number) => PAD_T + PLOT_H - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * PLOT_H;
    const yTickVals = computeNiceAxisTicks(yMin, yMax, { targetCount: 5 });
    const yTicks = yTickVals.map((val) => ({
      val,
      py: toPy(val),
      label: formatBenchmarkValue(val, metricUnit, true),
    }));

    return {
      empty: false as const,
      buckets: groupedBuckets,
      yMin,
      yMax,
      toPy,
      yTicks,
    };
  }, [chartMode, groupedBuckets, groupedStyle, metricUnit]);

  const handlePointHover = useCallback(
    (
      e: MouseEvent,
      point: BenchmarkDataPoint,
      isFrontier: boolean,
      px?: number,
      py?: number,
    ) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      setHovered({
        point,
        isFrontier,
        px,
        py,
        clientX: e.clientX - rect.left,
        clientY: e.clientY - rect.top,
      });
    },
    [],
  );

  const optimalCornerBadge = useMemo(() => {
    if (chartMode !== "pareto_scatter") return null;
    const arrow =
      secondaryHigherIsBetter && higherIsBetter
        ? "↗"
        : !secondaryHigherIsBetter && higherIsBetter
          ? "↖"
          : secondaryHigherIsBetter && !higherIsBetter
            ? "↘"
            : "↙";
    const xPos = secondaryHigherIsBetter ? VIEW_W - PAD_R - 10 : PAD_L + 10;
    const yPos = higherIsBetter ? PAD_T + 18 : PAD_T + PLOT_H - 10;
    const anchor = secondaryHigherIsBetter ? "end" : "start";
    return { arrow, xPos, yPos, anchor };
  }, [chartMode, secondaryHigherIsBetter, higherIsBetter]);

  const isEmpty =
    (chartMode !== "grouped_comparison" && (!scatterState || scatterState.empty)) ||
    (chartMode === "grouped_comparison" && (!groupedState || groupedState.empty));

  // Compute smart clamped tooltip position (flips above cursor in lower half)
  const tooltipStyle = useMemo(() => {
    if (!hovered) return undefined;
    const wrapW = wrapRef.current?.clientWidth ?? 680;
    const wrapH = wrapRef.current?.clientHeight ?? 400;
    const tipW = 282;
    const left =
      hovered.clientX + 18 + tipW > wrapW
        ? Math.max(10, hovered.clientX - tipW - 14)
        : Math.max(10, hovered.clientX + 16);
    const placeAbove = hovered.clientY > wrapH * 0.56;
    return placeAbove
      ? { left: `${left}px`, bottom: `${Math.max(10, wrapH - hovered.clientY + 14)}px` }
      : { left: `${left}px`, top: `${Math.max(10, hovered.clientY + 14)}px` };
  }, [hovered]);

  return (
    <div class="prism-bench-chart-shell">
      {/* Crisp Chart Header: Title, Legend & Non-Overlapping Zoom Controls */}
      <div class="prism-bench-chart-header">
        <div class="prism-bench-chart-header-left">
          <span class="prism-bench-chart-title">
            {datasetName}
            <span class="prism-bench-chart-title-sep">·</span>
            {metricName}
          </span>
          <span class="prism-bench-chart-dir-chip">
            {higherIsBetter ? t("benchmark.dir.higherBetter") : t("benchmark.dir.lowerBetter")}
          </span>
        </div>

        <div class="prism-bench-chart-header-right">
          {!isEmpty && (
            <div class="prism-bench-legend" aria-hidden="true">
              {chartMode === "grouped_comparison" ? (
                groupedStyle === "bar" ? (
                  <>
                    <span class="prism-bench-legend-item">
                      <span class="prism-bench-swatch is-bar-mean" />
                      {t("benchmark.legend.mean")}
                    </span>
                    <span class="prism-bench-legend-item">
                      <span class="prism-bench-swatch is-bar-best" />
                      {t("benchmark.legend.best")}
                    </span>
                  </>
                ) : (
                  <span class="prism-bench-legend-item">
                    <span class="prism-bench-swatch is-box" />
                    {t("benchmark.legend.iqr")}
                  </span>
                )
              ) : (
                <>
                  <span class="prism-bench-legend-item">
                    <span
                      class={`prism-bench-swatch is-dot ${chartMode === "pareto_scatter" ? "is-pareto" : "is-sota"}`}
                    />
                    {chartMode === "pareto_scatter"
                      ? t("benchmark.badge.pareto")
                      : t("benchmark.badge.sota")}
                  </span>
                  <span class="prism-bench-legend-item">
                    <span class="prism-bench-swatch is-dot is-other" />
                    {chartMode === "pareto_scatter"
                      ? t("benchmark.legend.dominated")
                      : t("benchmark.legend.other")}
                  </span>
                  {scatterState && !scatterState.empty && scatterState.hasAnyWarn && (
                    <span class="prism-bench-legend-item">
                      <span class="prism-bench-swatch is-dot is-warn" />
                      {t("benchmark.legend.caveat")}
                    </span>
                  )}
                </>
              )}
            </div>
          )}

          {chartMode !== "grouped_comparison" && !isEmpty && (
            <div class="prism-bench-zoom-controls">
              <button
                type="button"
                class="prism-bench-zoom-btn"
                title={t("benchmark.chart.zoomIn")}
                onClick={() => setZoom((z) => Math.min(5, Number((z * 1.25).toFixed(2))))}
              >
                +
              </button>
              <button
                type="button"
                class="prism-bench-zoom-btn"
                title={t("benchmark.chart.zoomOut")}
                onClick={() =>
                  setZoom((z) => {
                    const next = Math.max(1, Number((z / 1.25).toFixed(2)));
                    if (next <= 1.01) setPan({ x: 0, y: 0 });
                    return next;
                  })
                }
              >
                −
              </button>
              {(zoom > 1.01 || pan.x !== 0 || pan.y !== 0) && (
                <button
                  type="button"
                  class="prism-bench-zoom-btn"
                  title={t("benchmark.chart.resetZoom")}
                  onClick={resetView}
                >
                  <FitViewIcon size={12} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Interactive SVG Plot Canvas */}
      <div
        ref={wrapRef}
        class={`prism-bench-chart-wrap ${zoom > 1.01 ? "is-pannable" : ""}`}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          handleMouseUp();
          setHovered(null);
        }}
      >
        {isEmpty ? (
          <div class="prism-bench-chart-empty">
            <div class="prism-bench-chart-empty-title">{t("benchmark.chart.emptyTitle")}</div>
            <div class="prism-bench-chart-empty-desc">
              {chartMode === "pareto_scatter"
                ? t("benchmark.chart.emptyParetoDesc")
                : t("benchmark.chart.emptyFilterDesc")}
            </div>
          </div>
        ) : (
          <svg
            class="prism-bench-svg"
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            role="img"
            aria-label={`${datasetName} — ${metricName}`}
          >
            <defs>
              <clipPath id="prism-bench-plot-clip">
                <rect x={PAD_L - 2} y={PAD_T - 2} width={PLOT_W + 4} height={PLOT_H + 4} />
              </clipPath>
              <linearGradient id="prism-sota-area-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="var(--prism-bench-sota)" stop-opacity="0.18" />
                <stop offset="100%" stop-color="var(--prism-bench-sota)" stop-opacity="0.01" />
              </linearGradient>
            </defs>

            {/* Plot frame */}
            <rect
              x={PAD_L}
              y={PAD_T}
              width={PLOT_W}
              height={PLOT_H}
              rx="6"
              class="prism-bench-plot-bg"
            />

            {/* Scatter / Timeline Rendering */}
            {scatterState && !scatterState.empty && (
              <>
                {/* Horizontal grid & Y tick labels */}
                {scatterState.yTicks.map((tick, idx) => (
                  <g key={`yt-${idx}`}>
                    {tick.py >= PAD_T - 2 && tick.py <= PAD_T + PLOT_H + 2 && (
                      <>
                        <line
                          x1={PAD_L}
                          y1={tick.py}
                          x2={VIEW_W - PAD_R}
                          y2={tick.py}
                          class="prism-bench-grid-line"
                        />
                        <text
                          x={PAD_L - 10}
                          y={tick.py + 4}
                          text-anchor="end"
                          class="prism-bench-tick-text"
                        >
                          {tick.label}
                        </text>
                      </>
                    )}
                  </g>
                ))}

                {/* Vertical grid & X tick labels */}
                {scatterState.xTicks.map((tick, idx) => (
                  <g key={`xt-${idx}`}>
                    {tick.px >= PAD_L - 2 && tick.px <= VIEW_W - PAD_R + 2 && (
                      <>
                        <line
                          x1={tick.px}
                          y1={PAD_T}
                          x2={tick.px}
                          y2={PAD_T + PLOT_H}
                          class="prism-bench-grid-line is-vertical"
                        />
                        <text
                          x={tick.px}
                          y={PAD_T + PLOT_H + 20}
                          text-anchor="middle"
                          class="prism-bench-tick-text"
                        >
                          {tick.label}
                        </text>
                      </>
                    )}
                  </g>
                ))}

                <g clip-path="url(#prism-bench-plot-clip)">
                  {/* Subtle hover crosshair guide lines */}
                  {hovered?.px !== undefined && hovered.py !== undefined && (
                    <g class="prism-bench-crosshair" pointer-events="none">
                      <line
                        x1={PAD_L}
                        y1={hovered.py}
                        x2={VIEW_W - PAD_R}
                        y2={hovered.py}
                      />
                      <line
                        x1={hovered.px}
                        y1={PAD_T}
                        x2={hovered.px}
                        y2={PAD_T + PLOT_H}
                      />
                    </g>
                  )}

                  {/* SOTA subtle shaded envelope */}
                  {scatterState.isTimeline && scatterState.frontierAreaPath && (
                    <path d={scatterState.frontierAreaPath} fill="url(#prism-sota-area-grad)" />
                  )}

                  {/* Frontier step / Pareto curve */}
                  {scatterState.frontierPath && (
                    <path
                      d={scatterState.frontierPath}
                      fill="none"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class={`prism-bench-frontier-line ${scatterState.isTimeline ? "is-sota" : "is-pareto"}`}
                    />
                  )}

                  {/* Optimal direction indicator badge for Pareto */}
                  {optimalCornerBadge && (
                    <text
                      x={optimalCornerBadge.xPos}
                      y={optimalCornerBadge.yPos}
                      text-anchor={optimalCornerBadge.anchor}
                      class="prism-bench-optimal-badge"
                    >
                      {t("benchmark.chart.optimalCorner", { arrow: optimalCornerBadge.arrow })}
                    </text>
                  )}

                  {/* Error bars (± stdDev) */}
                  {scatterState.nodes.map((n) => {
                    if (!n.point.stdDev || scatterState.useLogY) return null;
                    const yHi = scatterState.toPy(n.yVal + n.point.stdDev);
                    const yLo = scatterState.toPy(n.yVal - n.point.stdDev);
                    return (
                      <g key={`err-${n.point.id}`} class="prism-bench-errorbar">
                        <line x1={n.px} y1={yHi} x2={n.px} y2={yLo} stroke={n.color} />
                        <line x1={n.px - 4} y1={yHi} x2={n.px + 4} y2={yHi} stroke={n.color} />
                        <line x1={n.px - 4} y1={yLo} x2={n.px + 4} y2={yLo} stroke={n.color} />
                      </g>
                    );
                  })}

                  {/* Non-frontier points rendered underneath frontier points */}
                  {scatterState.nodes
                    .filter((n) => !n.isFrontier)
                    .map((n) => {
                      const isSel = n.point.id === selectedPointId;
                      const isHov = hovered?.point.id === n.point.id;
                      const hasWarn = Boolean(n.point.unitAmbiguity || n.point.splitWarning);
                      return (
                        <g
                          key={n.point.id}
                          class={`prism-bench-node-hit ${isSel ? "is-selected" : ""}`}
                          onMouseEnter={(e) => handlePointHover(e, n.point, false, n.px, n.py)}
                          onMouseMove={(e) => handlePointHover(e, n.point, false, n.px, n.py)}
                          onMouseLeave={() => setHovered(null)}
                          onClick={() => onSelectPoint(n.point)}
                          onDblClick={() => onJumpToPdf(n.point)}
                        >
                          {isSel && (
                            <circle
                              cx={n.px}
                              cy={n.py}
                              r={12.5}
                              class="prism-bench-selection-ring"
                            />
                          )}
                          <circle
                            cx={n.px}
                            cy={n.py}
                            r={isSel || isHov ? 7.2 : 5.5}
                            fill={n.color}
                            fill-opacity={isSel || isHov ? 0.96 : 0.72}
                            class="prism-bench-dot"
                          />
                          {hasWarn && (
                            <circle
                              cx={n.px + 5.2}
                              cy={n.py - 5.2}
                              r={2.8}
                              class="prism-bench-warn-pip"
                            />
                          )}
                        </g>
                      );
                    })}

                  {/* Frontier points on top */}
                  {scatterState.nodes
                    .filter((n) => n.isFrontier)
                    .map((n) => {
                      const isSel = n.point.id === selectedPointId;
                      const isHov = hovered?.point.id === n.point.id;
                      const hasWarn = Boolean(n.point.unitAmbiguity || n.point.splitWarning);
                      return (
                        <g
                          key={n.point.id}
                          class={`prism-bench-node-hit is-frontier ${isSel ? "is-selected" : ""}`}
                          onMouseEnter={(e) => handlePointHover(e, n.point, true, n.px, n.py)}
                          onMouseMove={(e) => handlePointHover(e, n.point, true, n.px, n.py)}
                          onMouseLeave={() => setHovered(null)}
                          onClick={() => onSelectPoint(n.point)}
                          onDblClick={() => onJumpToPdf(n.point)}
                        >
                          <circle
                            cx={n.px}
                            cy={n.py}
                            r={isSel || isHov ? 14 : 10.5}
                            fill={n.color}
                            fill-opacity={isSel || isHov ? 0.25 : 0.14}
                          />
                          {isSel && (
                            <circle
                              cx={n.px}
                              cy={n.py}
                              r={12.5}
                              class="prism-bench-selection-ring"
                            />
                          )}
                          <circle
                            cx={n.px}
                            cy={n.py}
                            r={isSel || isHov ? 7.8 : 6.7}
                            fill={n.color}
                            class="prism-bench-dot is-frontier"
                          />
                          {hasWarn && (
                            <circle
                              cx={n.px + 6}
                              cy={n.py - 6}
                              r={3}
                              class="prism-bench-warn-pip"
                            />
                          )}
                        </g>
                      );
                    })}

                  {/* Collision-avoidant method labels with halo stroke for crisp contrast */}
                  {showLabels &&
                    scatterState.nodes.map((n) => {
                      const pos = scatterState.labelPlacements.get(n.point.id);
                      if (!pos) return null;
                      const shortName =
                        n.point.methodName.length > 22
                          ? `${n.point.methodName.slice(0, 21)}…`
                          : n.point.methodName;
                      return (
                        <text
                          key={`lbl-${n.point.id}`}
                          x={pos.x}
                          y={pos.y}
                          text-anchor={pos.anchor}
                          class={`prism-bench-node-label ${n.isFrontier ? "is-frontier" : ""} ${n.point.id === selectedPointId ? "is-selected" : ""}`}
                        >
                          {shortName}
                        </text>
                      );
                    })}
                </g>
              </>
            )}

            {/* Grouped Method Comparison (Bar / Box-and-Whisker) */}
            {groupedState && !groupedState.empty && (
              <>
                {groupedState.yTicks.map((tick, idx) => (
                  <g key={`gyt-${idx}`}>
                    {tick.py >= PAD_T - 2 && tick.py <= PAD_T + PLOT_H + 2 && (
                      <>
                        <line
                          x1={PAD_L}
                          y1={tick.py}
                          x2={VIEW_W - PAD_R}
                          y2={tick.py}
                          class="prism-bench-grid-line"
                        />
                        <text
                          x={PAD_L - 10}
                          y={tick.py + 4}
                          text-anchor="end"
                          class="prism-bench-tick-text"
                        >
                          {tick.label}
                        </text>
                      </>
                    )}
                  </g>
                ))}

                {groupedState.buckets.map((bucket, idx) => {
                  const slotW = PLOT_W / Math.max(1, groupedState.buckets.length);
                  const cx = PAD_L + (idx + 0.5) * slotW;
                  const color = hashColor(bucket.group);
                  const shortGroup =
                    bucket.group.length > 15 ? `${bucket.group.slice(0, 14)}…` : bucket.group;

                  return (
                    <g key={bucket.group}>
                      {groupedStyle === "box" ? (
                        <>
                          <line
                            x1={cx}
                            y1={groupedState.toPy(bucket.max)}
                            x2={cx}
                            y2={groupedState.toPy(bucket.min)}
                            stroke={color}
                            stroke-width="1.8"
                          />
                          <line
                            x1={cx - 10}
                            y1={groupedState.toPy(bucket.max)}
                            x2={cx + 10}
                            y2={groupedState.toPy(bucket.max)}
                            stroke={color}
                            stroke-width="1.8"
                          />
                          <line
                            x1={cx - 10}
                            y1={groupedState.toPy(bucket.min)}
                            x2={cx + 10}
                            y2={groupedState.toPy(bucket.min)}
                            stroke={color}
                            stroke-width="1.8"
                          />
                          <rect
                            x={cx - Math.min(24, slotW * 0.25)}
                            y={Math.min(
                              groupedState.toPy(bucket.q1),
                              groupedState.toPy(bucket.q3),
                            )}
                            width={Math.min(48, slotW * 0.5)}
                            height={Math.max(
                              6,
                              Math.abs(
                                groupedState.toPy(bucket.q1) - groupedState.toPy(bucket.q3),
                              ),
                            )}
                            rx="4"
                            fill={color}
                            fill-opacity="0.22"
                            stroke={color}
                            stroke-width="1.8"
                          />
                          <line
                            x1={cx - Math.min(24, slotW * 0.25)}
                            y1={groupedState.toPy(bucket.median)}
                            x2={cx + Math.min(24, slotW * 0.25)}
                            y2={groupedState.toPy(bucket.median)}
                            stroke={color}
                            stroke-width="2.8"
                          />
                          {bucket.points.map((pt, pIdx) => {
                            const jitter =
                              bucket.points.length === 1
                                ? 0
                                : (((pIdx % 5) - 2) / 2.4) * Math.min(16, slotW * 0.16);
                            const px = cx + jitter;
                            const py = groupedState.toPy(pt.value);
                            const isBest = pt.id === bucket.bestPoint.id;
                            const isSel = pt.id === selectedPointId;
                            return (
                              <circle
                                key={pt.id}
                                cx={px}
                                cy={py}
                                r={isSel ? 6.6 : isBest ? 5.6 : 4.4}
                                fill={color}
                                fill-opacity={isBest || isSel ? 1 : 0.72}
                                class={`prism-bench-node-hit prism-bench-dot ${isSel ? "is-selected" : ""}`}
                                onMouseEnter={(e) => handlePointHover(e, pt, isBest)}
                                onMouseMove={(e) => handlePointHover(e, pt, isBest)}
                                onMouseLeave={() => setHovered(null)}
                                onClick={() => onSelectPoint(pt)}
                                onDblClick={() => onJumpToPdf(pt)}
                              />
                            );
                          })}
                        </>
                      ) : (
                        <>
                          {(() => {
                            const bw = Math.min(26, slotW * 0.34);
                            const yBase = PAD_T + PLOT_H;
                            const yMean = groupedState.toPy(bucket.mean);
                            const yBest = groupedState.toPy(bucket.bestPoint.value);
                            const isSel = bucket.bestPoint.id === selectedPointId;
                            return (
                              <>
                                <rect
                                  x={cx - bw - 2}
                                  y={yMean}
                                  width={bw}
                                  height={Math.max(3, yBase - yMean)}
                                  rx="3.5"
                                  fill={color}
                                  fill-opacity="0.34"
                                />
                                <rect
                                  x={cx + 2}
                                  y={yBest}
                                  width={bw}
                                  height={Math.max(3, yBase - yBest)}
                                  rx="3.5"
                                  fill={color}
                                  class={`prism-bench-node-hit ${isSel ? "is-selected" : ""}`}
                                  onMouseEnter={(e) =>
                                    handlePointHover(e, bucket.bestPoint, true)
                                  }
                                  onMouseMove={(e) =>
                                    handlePointHover(e, bucket.bestPoint, true)
                                  }
                                  onMouseLeave={() => setHovered(null)}
                                  onClick={() => onSelectPoint(bucket.bestPoint)}
                                  onDblClick={() => onJumpToPdf(bucket.bestPoint)}
                                />
                                <text
                                  x={cx + 2 + bw / 2}
                                  y={Math.max(PAD_T + 12, yBest - 6)}
                                  text-anchor="middle"
                                  class="prism-bench-bar-val"
                                >
                                  {formatBenchmarkValue(bucket.bestPoint.value, metricUnit, true)}
                                </text>
                              </>
                            );
                          })()}
                        </>
                      )}

                      <text
                        x={cx}
                        y={PAD_T + PLOT_H + 18}
                        text-anchor="middle"
                        class="prism-bench-cat-text"
                      >
                        {shortGroup}
                      </text>
                      <text
                        x={cx}
                        y={PAD_T + PLOT_H + 32}
                        text-anchor="middle"
                        class="prism-bench-cat-sub"
                      >
                        n={bucket.count}
                      </text>
                    </g>
                  );
                })}
              </>
            )}

            {/* Axis Titles */}
            <text
              x={PAD_L + PLOT_W / 2}
              y={VIEW_H - 11}
              text-anchor="middle"
              class="prism-bench-axis-title"
            >
              {xAxisTitle}
              {chartMode === "pareto_scatter" &&
              scatterState &&
              !scatterState.empty &&
              scatterState.useLogX
                ? " [log]"
                : ""}
            </text>
            <text
              x={21}
              y={PAD_T + PLOT_H / 2}
              text-anchor="middle"
              transform={`rotate(-90 21 ${PAD_T + PLOT_H / 2})`}
              class="prism-bench-axis-title"
            >
              {yAxisTitle}
              {higherIsBetter ? " ↑" : " ↓"}
              {chartMode !== "grouped_comparison" &&
              scatterState &&
              !scatterState.empty &&
              scatterState.useLogY
                ? " [log]"
                : ""}
            </text>
          </svg>
        )}

        {/* Rich Smart-Flipped Hover Tooltip */}
        {hovered && tooltipStyle && (
          <div class="prism-bench-tooltip" style={tooltipStyle}>
            <div class="prism-bench-tooltip-head">
              <span class="prism-bench-tooltip-method">{hovered.point.methodName}</span>
              {hovered.isFrontier && (
                <span class="prism-bench-badge is-frontier">
                  {chartMode === "pareto_scatter"
                    ? t("benchmark.badge.pareto")
                    : t("benchmark.badge.sota")}
                </span>
              )}
            </div>
            <div class="prism-bench-tooltip-metric">
              <strong>
                {formatBenchmarkValue(hovered.point.value, hovered.point.unit)}
                {hovered.point.stdDev ? ` ± ${hovered.point.stdDev}` : ""}
              </strong>
              <span class="prism-bench-tooltip-raw">({hovered.point.rawValue})</span>
            </div>
            {hovered.point.split && (
              <div class="prism-bench-tooltip-meta">
                {t("benchmark.field.split")}: <span>{hovered.point.split}</span>
              </div>
            )}
            {Object.keys(hovered.point.secondaryMetrics).length > 0 && (
              <div class="prism-bench-tooltip-secs">
                {Object.entries(hovered.point.secondaryMetrics)
                  .slice(0, 3)
                  .map(([k, v]) => (
                    <span key={k} class="prism-bench-tooltip-sec-pill">
                      {k}: {formatBenchmarkValue(v.value, v.unit, true)}
                    </span>
                  ))}
              </div>
            )}
            <div class="prism-bench-tooltip-paper">
              {hovered.point.authorsSummary}
              {hovered.point.year ? ` (${hovered.point.year})` : ""}
              {hovered.point.venue ? ` · ${hovered.point.venue}` : ""}
            </div>
            {(hovered.point.tableLabel || hovered.point.pageNumber) && (
              <div class="prism-bench-tooltip-prov">
                {hovered.point.tableLabel ?? t("benchmark.provenance.table")}
                {hovered.point.pageNumber ? ` · p. ${hovered.point.pageNumber}` : ""}
              </div>
            )}
            {(hovered.point.unitAmbiguity || hovered.point.splitWarning) && (
              <div class="prism-bench-tooltip-warn">
                {hovered.point.unitAmbiguity || hovered.point.splitWarning}
              </div>
            )}
            <div class="prism-bench-tooltip-hint">{t("benchmark.chart.clickHint")}</div>
          </div>
        )}
      </div>
    </div>
  );
}
