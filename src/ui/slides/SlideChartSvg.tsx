/**
 * Offline Publication-Grade Pure-SVG Quantitative Chart Renderer for Slides Studio.
 * Supports `bar` (single & grouped), `horizontal-bar`, and `line` charts harmonized
 * dynamically with the active slide theme & custom accent color (zero external CDNs).
 */

import type { JSX } from "preact";
import type { SlideChartData } from "../../core/types";

export interface SlideChartSvgProps {
  data: SlideChartData;
  compact?: boolean;
}

const SERIES_COLORS = [
  "var(--slide-accent)",
  "var(--slide-accent2)",
  "#64748B",
  "#94A3B8",
];

function fmtVal(n: number, unit?: string): string {
  const rounded = Number.isInteger(n) ? String(n) : Number(n.toFixed(2)).toString();
  return unit ? `${rounded}${unit}` : rounded;
}

export function SlideChartSvg({ data, compact = false }: SlideChartSvgProps): JSX.Element {
  const { chartType, title, yAxisLabel, unit, categories, series, caption } = data;
  const validCats = categories.slice(0, 8);
  const validSeries = series.slice(0, 4);
  const allVals = validSeries.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
  const rawMax = Math.max(0, ...allVals);
  const rawMin = Math.min(0, ...allVals);
  const maxVal = rawMax > 0 ? rawMax * 1.14 : 10;
  const minVal = rawMin < 0 ? rawMin * 1.1 : 0;
  const span = Math.max(1e-6, maxVal - minVal);

  const getSeriesColor = (sIdx: number): string => {
    const s = validSeries[sIdx];
    if (s?.highlight) return "var(--slide-accent)";
    if (validSeries.some((x) => x.highlight)) {
      const nonHiIdx = validSeries
        .slice(0, sIdx)
        .filter((x) => !x.highlight).length;
      const nonHiPalette = ["var(--slide-muted)", "var(--slide-accent2)", "#94A3B8", "#64748B"];
      return nonHiPalette[nonHiIdx % nonHiPalette.length]!;
    }
    return SERIES_COLORS[sIdx % SERIES_COLORS.length]!;
  };

  const vbW = compact ? 470 : 760;
  const vbH = compact ? 252 : 272;

  return (
    <div class="prism-slide-chart-card">
      {(title || yAxisLabel) && (
        <div class="prism-slide-chart-header">
          {title && <span class="prism-slide-chart-title">{title}</span>}
          {yAxisLabel && <span class="prism-slide-chart-axis-lbl">{yAxisLabel}</span>}
        </div>
      )}

      <div class="prism-slide-chart-svg-wrap">
        {chartType === "horizontal-bar" ? (
          <svg
            viewBox={`0 0 ${vbW} ${vbH}`}
            class="prism-slide-chart-svg"
            role="img"
            aria-label={title || "Horizontal bar chart"}
          >
            {(() => {
              const labelW = Math.round(vbW * 0.28);
              const valW = 68;
              const trackW = Math.max(120, vbW - labelW - valW - 18);
              const padY = 12;
              const usableH = vbH - padY * 2;
              const rowH = usableH / Math.max(1, validCats.length);
              const primary = validSeries.find((s) => s.highlight) ?? validSeries[0];
              const bestVal = primary ? Math.max(...primary.values) : 0;

              return validCats.map((cat, cIdx) => {
                const val = primary?.values[cIdx] ?? 0;
                const isBest = val === bestVal && bestVal > 0;
                const y = padY + cIdx * rowH;
                const barH = Math.min(26, Math.max(12, rowH * 0.56));
                const barY = y + (rowH - barH) / 2;
                const barW = Math.max(6, (Math.max(0, val) / maxVal) * trackW);
                const color = isBest ? "var(--slide-accent)" : "var(--slide-accent2)";

                return (
                  <g key={cIdx}>
                    <text
                      x={labelW - 10}
                      y={y + rowH / 2 + 4}
                      text-anchor="end"
                      font-size="12"
                      font-weight={isBest ? "700" : "500"}
                      fill={isBest ? "var(--slide-ink)" : "var(--slide-muted)"}
                    >
                      {cat.length > 18 ? `${cat.slice(0, 17)}…` : cat}
                    </text>
                    <rect
                      x={labelW}
                      y={barY}
                      width={trackW}
                      height={barH}
                      rx="5"
                      fill="var(--slide-border)"
                      opacity="0.38"
                    />
                    <rect
                      x={labelW}
                      y={barY}
                      width={barW}
                      height={barH}
                      rx="5"
                      fill={color}
                      opacity={isBest ? "1" : "0.72"}
                    />
                    <text
                      x={labelW + barW + 8}
                      y={y + rowH / 2 + 4}
                      text-anchor="start"
                      font-size="12"
                      font-weight={isBest ? "750" : "600"}
                      fill={isBest ? "var(--slide-accent)" : "var(--slide-ink)"}
                    >
                      {fmtVal(val, unit)}
                    </text>
                  </g>
                );
              });
            })()}
          </svg>
        ) : chartType === "line" ? (
          <svg
            viewBox={`0 0 ${vbW} ${vbH}`}
            class="prism-slide-chart-svg"
            role="img"
            aria-label={title || "Line chart"}
          >
            {(() => {
              const padL = 48;
              const padR = 24;
              const padT = 24;
              const padB = 34;
              const plotW = vbW - padL - padR;
              const plotH = vbH - padT - padB;
              const ticks = 4;
              const stepX =
                validCats.length > 1 ? plotW / (validCats.length - 1) : plotW / 2;
              const yOf = (v: number) => padT + plotH - ((v - minVal) / span) * plotH;

              return (
                <>
                  {Array.from({ length: ticks + 1 }).map((_, tIdx) => {
                    const frac = tIdx / ticks;
                    const tv = minVal + span * (1 - frac);
                    const y = padT + plotH * frac;
                    return (
                      <g key={`grid-${tIdx}`}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={vbW - padR}
                          y2={y}
                          stroke="var(--slide-border)"
                          stroke-dasharray={tIdx === ticks ? undefined : "3 3"}
                          stroke-width="1"
                        />
                        <text
                          x={padL - 8}
                          y={y + 4}
                          text-anchor="end"
                          font-size="10.5"
                          fill="var(--slide-muted)"
                        >
                          {fmtVal(Number(tv.toFixed(1)))}
                        </text>
                      </g>
                    );
                  })}

                  {validSeries.map((s, sIdx) => {
                    const color = getSeriesColor(sIdx);
                    const pts = validCats.map((_, cIdx) => {
                      const x =
                        validCats.length > 1 ? padL + cIdx * stepX : padL + plotW / 2;
                      const y = yOf(s.values[cIdx] ?? 0);
                      return { x, y, val: s.values[cIdx] ?? 0 };
                    });
                    const polyPts = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
                    const areaPts = `${padL},${padT + plotH} ${polyPts} ${pts[pts.length - 1]!.x.toFixed(1)},${padT + plotH}`;

                    return (
                      <g key={`series-${sIdx}`}>
                        {(s.highlight || sIdx === 0) && (
                          <polygon points={areaPts} fill={color} opacity="0.11" />
                        )}
                        <polyline
                          points={polyPts}
                          fill="none"
                          stroke={color}
                          stroke-width={s.highlight || validSeries.length === 1 ? "3" : "2.2"}
                          stroke-linejoin="round"
                          stroke-linecap="round"
                        />
                        {pts.map((p, pIdx) => (
                          <g key={`pt-${sIdx}-${pIdx}`}>
                            <circle
                              cx={p.x}
                              cy={p.y}
                              r={s.highlight || validSeries.length === 1 ? "4.8" : "3.8"}
                              fill={color}
                              stroke="var(--slide-card-bg)"
                              stroke-width="2"
                            />
                            {(validSeries.length <= 2 || s.highlight) && (
                              <text
                                x={p.x}
                                y={p.y - 9}
                                text-anchor="middle"
                                font-size="10.5"
                                font-weight={s.highlight ? "750" : "600"}
                                fill={s.highlight ? color : "var(--slide-ink)"}
                              >
                                {fmtVal(p.val, unit)}
                              </text>
                            )}
                          </g>
                        ))}
                      </g>
                    );
                  })}

                  {validCats.map((cat, cIdx) => {
                    const x =
                      validCats.length > 1 ? padL + cIdx * stepX : padL + plotW / 2;
                    return (
                      <text
                        key={`cat-${cIdx}`}
                        x={x}
                        y={vbH - 10}
                        text-anchor="middle"
                        font-size="11"
                        font-weight="600"
                        fill="var(--slide-muted)"
                      >
                        {cat.length > 14 ? `${cat.slice(0, 13)}…` : cat}
                      </text>
                    );
                  })}
                </>
              );
            })()}
          </svg>
        ) : (
          /* Vertical Single & Grouped Bar Chart */
          <svg
            viewBox={`0 0 ${vbW} ${vbH}`}
            class="prism-slide-chart-svg"
            role="img"
            aria-label={title || "Bar chart"}
          >
            {(() => {
              const padL = 44;
              const padR = 16;
              const padT = 26;
              const padB = 36;
              const plotW = vbW - padL - padR;
              const plotH = vbH - padT - padB;
              const ticks = 4;
              const groupW = plotW / Math.max(1, validCats.length);
              const groupInnerPad = Math.min(20, groupW * 0.18);
              const barSlotW =
                (groupW - groupInnerPad * 2) / Math.max(1, validSeries.length);
              const barGap = validSeries.length > 1 ? 4 : 0;
              const singleSeriesBest =
                validSeries.length === 1 ? Math.max(...validSeries[0]!.values) : null;

              return (
                <>
                  {Array.from({ length: ticks + 1 }).map((_, tIdx) => {
                    const frac = tIdx / ticks;
                    const tv = maxVal * (1 - frac);
                    const y = padT + plotH * frac;
                    return (
                      <g key={`bg-${tIdx}`}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={vbW - padR}
                          y2={y}
                          stroke="var(--slide-border)"
                          stroke-dasharray={tIdx === ticks ? undefined : "3 3"}
                          stroke-width="1"
                        />
                        <text
                          x={padL - 8}
                          y={y + 4}
                          text-anchor="end"
                          font-size="10.5"
                          fill="var(--slide-muted)"
                        >
                          {fmtVal(Number(tv.toFixed(1)))}
                        </text>
                      </g>
                    );
                  })}

                  {validCats.map((cat, cIdx) => {
                    const gx = padL + cIdx * groupW;
                    return (
                      <g key={`grp-${cIdx}`}>
                        {validSeries.map((s, sIdx) => {
                          const val = s.values[cIdx] ?? 0;
                          const h = Math.max(4, (Math.max(0, val) / maxVal) * plotH);
                          const bw = Math.max(10, Math.min(54, barSlotW - barGap));
                          const offsetCenter = (barSlotW - bw) / 2;
                          const bx = gx + groupInnerPad + sIdx * barSlotW + offsetCenter;
                          const by = padT + plotH - h;
                          const isSingleBest =
                            singleSeriesBest !== null &&
                            val === singleSeriesBest &&
                            singleSeriesBest > 0;
                          const color =
                            validSeries.length === 1
                              ? isSingleBest
                                ? "var(--slide-accent)"
                                : "var(--slide-accent2)"
                              : getSeriesColor(sIdx);
                          const isHi = isSingleBest || s.highlight;

                          return (
                            <g key={`bar-${cIdx}-${sIdx}`}>
                              <rect
                                x={bx}
                                y={by}
                                width={bw}
                                height={h}
                                rx="4"
                                fill={color}
                                opacity={isHi ? "1" : "0.74"}
                              />
                              <text
                                x={bx + bw / 2}
                                y={Math.max(13, by - 6)}
                                text-anchor="middle"
                                font-size={validSeries.length >= 3 || validCats.length >= 6 ? "9.5" : "11"}
                                font-weight={isHi ? "750" : "600"}
                                fill={isHi ? color : "var(--slide-ink)"}
                              >
                                {fmtVal(val, unit)}
                              </text>
                            </g>
                          );
                        })}

                        <text
                          x={gx + groupW / 2}
                          y={vbH - 12}
                          text-anchor="middle"
                          font-size={validCats.length >= 6 ? "10" : "11.5"}
                          font-weight="600"
                          fill="var(--slide-muted)"
                        >
                          {cat.length > 15 ? `${cat.slice(0, 14)}…` : cat}
                        </text>
                      </g>
                    );
                  })}
                </>
              );
            })()}
          </svg>
        )}
      </div>

      {validSeries.length > 1 && (
        <div class="prism-slide-chart-legend">
          {validSeries.map((s, sIdx) => (
            <span key={sIdx} class="prism-slide-chart-legend-item">
              <span
                class="prism-slide-chart-legend-dot"
                style={{ background: getSeriesColor(sIdx) }}
              />
              <span>{s.name}</span>
            </span>
          ))}
        </div>
      )}

      {caption && <div class="prism-slide-chart-cap">{caption}</div>}
    </div>
  );
}
