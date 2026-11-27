/**
 * Offline parsers for structured multimodal visuals emitted by diverse AI models:
 * - JSON chart specs (Chart.js, Vega-Lite, generic `{ type, labels, datasets/series }`)
 * - Delimited CSV / TSV data tables
 * - ASCII / Unicode box-drawing flowcharts & architecture diagrams
 */

export interface ChartDataset {
  label: string;
  values: number[];
  points?: Array<{ x: number; y: number; label?: string }>;
  color: string;
}

export interface ChartVisualSpec {
  chartType: "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";
  title?: string;
  xLabel?: string;
  yLabel?: string;
  labels: string[];
  datasets: ChartDataset[];
}

export interface DelimitedTableSpec {
  delimiter: "," | "\t";
  headers: string[];
  rows: string[][];
}

const CHART_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#ef4444",
  "#84cc16",
];

function normalizeChartType(raw: unknown): ChartVisualSpec["chartType"] | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  if (lower === "bar" || lower === "column" || lower === "histogram") return "bar";
  if (lower === "line") return "line";
  if (lower === "area") return "area";
  if (lower === "pie") return "pie";
  if (lower === "doughnut" || lower === "donut") return "doughnut";
  if (lower === "scatter" || lower === "point") return "scatter";
  return null;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val.trim().replace(/%$/, ""));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function pickColor(raw: unknown, idx: number): string {
  if (typeof raw === "string" && /^#[0-9a-f]{3,8}$/i.test(raw.trim())) {
    return raw.trim();
  }
  return CHART_PALETTE[idx % CHART_PALETTE.length]!;
}

/**
 * Parses structured JSON chart specifications (Chart.js, Vega-Lite, or simplified model JSON)
 * into a unified declarative SVG chart spec.
 */
export function parseChartSpec(source: string): ChartVisualSpec | null {
  const trimmed = source.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;

  // 1. Vega-Lite spec: `{ mark: "bar"|"line"|"point"|"arc", data: { values: [...] }, encoding: { x, y, color } }`
  const markRaw =
    typeof obj.mark === "string"
      ? obj.mark
      : obj.mark && typeof obj.mark === "object"
        ? (obj.mark as { type?: unknown }).type
        : undefined;
  const dataObj =
    obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : null;

  if (markRaw && dataObj && Array.isArray(dataObj.values)) {
    const markStr = String(markRaw).toLowerCase();
    const chartType: ChartVisualSpec["chartType"] =
      markStr === "arc"
        ? "pie"
        : normalizeChartType(markStr) ?? "bar";
    const encoding =
      obj.encoding && typeof obj.encoding === "object"
        ? (obj.encoding as Record<string, { field?: string; title?: string }>)
        : {};
    const values = dataObj.values.filter(
      (v): v is Record<string, unknown> => Boolean(v && typeof v === "object"),
    );
    if (values.length === 0) return null;

    const sampleKeys = Object.keys(values[0]!);
    const xField =
      encoding.x?.field ?? encoding.theta?.field ?? encoding.color?.field ?? sampleKeys[0];
    const yField =
      encoding.y?.field ??
      encoding.theta?.field ??
      sampleKeys.find((k) => k !== xField && toFiniteNumber(values[0]![k]) !== null);
    const seriesField =
      chartType !== "pie" && encoding.color?.field && encoding.color.field !== xField
        ? encoding.color.field
        : undefined;
    if (!xField || !yField) return null;

    const title =
      typeof obj.title === "string"
        ? obj.title.trim()
        : obj.title && typeof obj.title === "object" && typeof (obj.title as { text?: unknown }).text === "string"
          ? ((obj.title as { text: string }).text).trim()
          : undefined;

    if (chartType === "scatter") {
      const points: Array<{ x: number; y: number; label?: string }> = [];
      for (const row of values) {
        const xv = toFiniteNumber(row[xField]);
        const yv = toFiniteNumber(row[yField]);
        if (xv !== null && yv !== null) {
          points.push({ x: xv, y: yv });
        }
      }
      if (points.length === 0) return null;
      return {
        chartType: "scatter",
        title,
        xLabel: encoding.x?.title ?? xField,
        yLabel: encoding.y?.title ?? yField,
        labels: [],
        datasets: [{ label: yField, values: points.map((p) => p.y), points, color: CHART_PALETTE[0]! }],
      };
    }

    if (seriesField) {
      const labels: string[] = [];
      const seriesMap = new Map<string, Map<string, number>>();
      for (const row of values) {
        const lbl = String(row[xField] ?? "").trim();
        const ser = String(row[seriesField] ?? "Series").trim();
        const num = toFiniteNumber(row[yField]);
        if (!lbl || num === null) continue;
        if (!labels.includes(lbl)) labels.push(lbl);
        let bucket = seriesMap.get(ser);
        if (!bucket) {
          bucket = new Map();
          seriesMap.set(ser, bucket);
        }
        bucket.set(lbl, num);
      }
      const datasets: ChartDataset[] = Array.from(seriesMap.entries()).map(([name, bucket], idx) => ({
        label: name,
        values: labels.map((l) => bucket.get(l) ?? 0),
        color: CHART_PALETTE[idx % CHART_PALETTE.length]!,
      }));
      if (labels.length === 0 || datasets.length === 0) return null;
      return {
        chartType,
        title,
        xLabel: encoding.x?.title ?? xField,
        yLabel: encoding.y?.title ?? yField,
        labels,
        datasets,
      };
    }

    const labels: string[] = [];
    const nums: number[] = [];
    for (const row of values) {
      const lbl = String(row[xField] ?? "").trim();
      const num = toFiniteNumber(row[yField]);
      if (!lbl || num === null) continue;
      labels.push(lbl);
      nums.push(num);
    }
    if (labels.length === 0) return null;
    return {
      chartType,
      title,
      xLabel: encoding.x?.title ?? xField,
      yLabel: encoding.y?.title ?? yField,
      labels,
      datasets: [{ label: encoding.y?.title ?? yField, values: nums, color: CHART_PALETTE[0]! }],
    };
  }

  // 2. Chart.js / generic chart spec: `{ type/chartType, title?, data: { labels, datasets } }` or top-level `{ type, labels, datasets/series }`
  const chartType = normalizeChartType(obj.type ?? obj.chartType);
  if (!chartType) return null;

  const container =
    dataObj && (Array.isArray(dataObj.datasets) || Array.isArray(dataObj.series) || Array.isArray(dataObj.labels))
      ? dataObj
      : obj;

  const rawLabels = Array.isArray(container.labels)
    ? container.labels.map((l) => String(l ?? "").trim())
    : Array.isArray(container.categories)
      ? container.categories.map((l) => String(l ?? "").trim())
      : [];

  const rawDatasets = Array.isArray(container.datasets)
    ? container.datasets
    : Array.isArray(container.series)
      ? container.series
      : Array.isArray(container.values)
        ? [{ label: typeof obj.title === "string" ? obj.title : "Value", data: container.values }]
        : null;

  if (!rawDatasets || rawDatasets.length === 0) return null;

  const datasets: ChartDataset[] = [];
  for (let i = 0; i < rawDatasets.length; i += 1) {
    const ds = rawDatasets[i];
    if (!ds || typeof ds !== "object") continue;
    const rec = ds as Record<string, unknown>;
    const rawArr = Array.isArray(rec.data)
      ? rec.data
      : Array.isArray(rec.values)
        ? rec.values
        : null;
    if (!rawArr || rawArr.length === 0) continue;

    const label =
      typeof rec.label === "string"
        ? rec.label.trim()
        : typeof rec.name === "string"
          ? rec.name.trim()
          : `Series ${i + 1}`;
    const color = pickColor(
      typeof rec.borderColor === "string"
        ? rec.borderColor
        : typeof rec.backgroundColor === "string"
          ? rec.backgroundColor
          : rec.color,
      i,
    );

    if (chartType === "scatter") {
      const points: Array<{ x: number; y: number; label?: string }> = [];
      for (const item of rawArr) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const p = item as Record<string, unknown>;
          const xv = toFiniteNumber(p.x);
          const yv = toFiniteNumber(p.y);
          if (xv !== null && yv !== null) {
            points.push({ x: xv, y: yv, label: typeof p.label === "string" ? p.label : undefined });
          }
        } else if (Array.isArray(item) && item.length >= 2) {
          const xv = toFiniteNumber(item[0]);
          const yv = toFiniteNumber(item[1]);
          if (xv !== null && yv !== null) {
            points.push({ x: xv, y: yv });
          }
        }
      }
      if (points.length > 0) {
        datasets.push({ label, values: points.map((p) => p.y), points, color });
      }
      continue;
    }

    const nums = rawArr.map((v) => toFiniteNumber(v) ?? 0);
    if (nums.length > 0) {
      datasets.push({ label, values: nums, color });
    }
  }

  if (datasets.length === 0) return null;

  const maxLen = Math.max(rawLabels.length, ...datasets.map((d) => d.values.length));
  const labels = [...rawLabels];
  for (let i = labels.length; i < maxLen; i += 1) {
    labels.push(`${i + 1}`);
  }

  const optionsObj =
    obj.options && typeof obj.options === "object"
      ? (obj.options as Record<string, unknown>)
      : null;
  const pluginsObj =
    optionsObj?.plugins && typeof optionsObj.plugins === "object"
      ? (optionsObj.plugins as Record<string, unknown>)
      : null;
  const pluginTitle =
    pluginsObj?.title && typeof pluginsObj.title === "object"
      ? (pluginsObj.title as { text?: unknown }).text
      : undefined;

  const title =
    typeof obj.title === "string" && obj.title.trim()
      ? obj.title.trim()
      : typeof pluginTitle === "string" && pluginTitle.trim()
        ? pluginTitle.trim()
        : undefined;

  return {
    chartType,
    title,
    xLabel: typeof obj.xLabel === "string" ? obj.xLabel.trim() : undefined,
    yLabel: typeof obj.yLabel === "string" ? obj.yLabel.trim() : undefined,
    labels,
    datasets,
  };
}

function parseDelimitedLine(line: string, delimiter: "," | "\t"): string[] {
  if (delimiter === "\t") {
    return line.split("\t").map((cell) => cell.trim());
  }
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Parses fenced `csv` or `tsv` data blocks into structured tables for interactive preview.
 */
export function parseDelimitedTable(
  source: string,
  language: string,
): DelimitedTableSpec | null {
  const lines = source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;

  const delimiter: "," | "\t" = language.toLowerCase() === "tsv" ? "\t" : ",";
  const headers = parseDelimitedLine(lines[0]!, delimiter);
  if (headers.length < 2) return null;

  const rows: string[][] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseDelimitedLine(lines[i]!, delimiter);
    if (cols.length === 0) continue;
    while (cols.length < headers.length) cols.push("");
    rows.push(cols.slice(0, headers.length));
  }
  if (rows.length === 0) return null;
  return { delimiter, headers, rows };
}

/**
 * Detects ASCII / Unicode box-drawing flowcharts, trees, or architecture diagrams inside
 * plain text or untagged code fences so they render in a crisp diagram stage without wrapping.
 */
export function isAsciiArtDiagram(code: string, language: string): boolean {
  const lang = language.trim().toLowerCase();
  if (lang && !["ascii", "text", "plaintext", "txt", "diagram", "tree", "box"].includes(lang)) {
    return false;
  }
  if (lang === "ascii" || lang === "diagram" || lang === "tree") {
    return code.trim().length > 0;
  }
  const lines = code.split("\n");
  if (lines.length < 3) return false;

  const unicodeBoxMatches = code.match(/[┌┐└┘├┤┬┴┼─│═║╔╗╚╝╠╣╦╩╬╭╮╰╯▼▲◄►↓↑→←]/g);
  if (unicodeBoxMatches && unicodeBoxMatches.length >= 6) {
    return true;
  }
  const hasAsciiBoxes = /\+[-=]{2,}\+/.test(code) && /\|[^|\n]+\|/.test(code);
  const hasAsciiArrows = /--+[>]|[<]--+|\|\s*\n\s*[vV]/.test(code);
  return hasAsciiBoxes && hasAsciiArrows;
}
