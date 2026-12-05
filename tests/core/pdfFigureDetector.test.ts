import { describe, expect, it } from "vitest";
import {
  analyzePageTextLayout,
  detectAccurateFiguresOnPage,
  extractGraphicPrimitivesFromOperatorList,
  type GrayscalePageMask,
  type Matrix2D,
  type PdfTextSpanInput,
} from "../../src/core/pdfFigureDetector";

// Standard US Letter 612 × 792 viewport transform (PDF bottom-left -> top-left canvas)
const PAGE_W = 612;
const PAGE_H = 792;
const LETTER_VP: Matrix2D = [1, 0, 0, -1, 0, PAGE_H];

/** Helper: creates a PDF text span positioned in intuitive top-left normalized `[0..1]` coords. */
function spanAt(x: number, y: number, w: number, h: number, str: string): PdfTextSpanInput {
  const fontH = h * PAGE_H;
  const pdfX = x * PAGE_W;
  const pdfY = PAGE_H - (y + h) * PAGE_H + fontH * 0.12;
  return {
    str,
    transform: [fontH, 0, 0, fontH, pdfX, pdfY],
    width: w * PAGE_W,
    height: fontH,
  };
}

/** Helper: converts a top-left normalized `[0..1]` box into PDF user-space `[minX, minY, maxX, maxY]`. */
function pdfRect(x: number, y: number, w: number, h: number): [number, number, number, number] {
  const minX = x * PAGE_W;
  const maxX = (x + w) * PAGE_W;
  const maxY = PAGE_H - y * PAGE_H;
  const minY = PAGE_H - (y + h) * PAGE_H;
  return [minX, minY, maxX, maxY];
}

/** Helper: emits a PDF.js raster image op sequence (`save`, `transform`, `paintImageXObject`, `restore`). */
function pushRasterOps(
  fnArray: number[],
  argsArray: unknown[],
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  const [minX, minY, maxX, maxY] = pdfRect(x, y, w, h);
  fnArray.push(10, 12, 85, 11);
  argsArray.push(
    [],
    [maxX - minX, 0, 0, maxY - minY, minX, minY],
    ["img_obj", 400, 300],
    [],
  );
}

/** Helper: emits a PDF.js v5 painted `constructPath` op (`args[0] = paintOp`, `args[2] = minMax`). */
function pushVectorOps(
  fnArray: number[],
  argsArray: unknown[],
  x: number,
  y: number,
  w: number,
  h: number,
  paintOp = 20, // OPS.stroke
): void {
  fnArray.push(91);
  argsArray.push([paintOp, [], pdfRect(x, y, w, h)]);
}

/** Helper: creates a white grayscale pixel mask with dark ink painted inside given normalized rects. */
function buildPixelMask(
  width: number,
  height: number,
  inkRects: Array<{ x: number; y: number; w: number; h: number }>,
): GrayscalePageMask {
  const lum = new Uint8Array(width * height);
  lum.fill(255);
  for (const r of inkRects) {
    const x0 = Math.max(0, Math.floor(r.x * width));
    const y0 = Math.max(0, Math.floor(r.y * height));
    const x1 = Math.min(width - 1, Math.ceil((r.x + r.w) * width));
    const y1 = Math.min(height - 1, Math.ceil((r.y + r.h) * height));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        lum[y * width + x] = 40;
      }
    }
  }
  return { width, height, luminance: lum };
}

describe("Automatic Multi-Signal PDF Figure & Table Recognition (FR-25.2)", () => {
  it("accurately separates full-width, left-column, right-column figures and booktabs tables in 2-column papers", () => {
    const fnArray: number[] = [];
    const argsArray: unknown[] = [];

    // Full-page background fill & non-painting clip rect (must be ignored!)
    pushVectorOps(fnArray, argsArray, 0, 0, 1, 1, 22);
    pushVectorOps(fnArray, argsArray, 0.05, 0.05, 0.9, 0.9, 29); // OPS.clip (non-painting)

    // 1. Full-width top-of-page architecture diagram (Figure 1): x=0.10..0.90, y=0.07..0.27
    pushRasterOps(fnArray, argsArray, 0.1, 0.07, 0.8, 0.2);

    // 2. Left-column raster plot (Figure 2): x=0.09..0.46, y=0.52..0.71
    pushRasterOps(fnArray, argsArray, 0.09, 0.52, 0.37, 0.19);

    // 3. Right-column vector diagram (Figure 3): two connected vector boxes x=0.54..0.90, y=0.53..0.69
    pushVectorOps(fnArray, argsArray, 0.54, 0.53, 0.16, 0.16, 20);
    pushVectorOps(fnArray, argsArray, 0.72, 0.53, 0.18, 0.16, 22);

    // 4. Right-column booktabs Table 1 below caption at y=0.80: rules at y=0.835, 0.86, 0.92 + shaded header
    pushVectorOps(fnArray, argsArray, 0.54, 0.835, 0.37, 0.002, 20);
    pushVectorOps(fnArray, argsArray, 0.54, 0.837, 0.37, 0.022, 22); // shaded header
    pushVectorOps(fnArray, argsArray, 0.54, 0.86, 0.37, 0.002, 20);
    pushVectorOps(fnArray, argsArray, 0.54, 0.92, 0.37, 0.002, 20);

    const spans: PdfTextSpanInput[] = [
      // Caption for Figure 1 (full-width below Figure 1)
      spanAt(0.1, 0.285, 0.8, 0.014, "Figure 1: System architecture overview across remote LLM synthesis and edge sensors."),

      // Left-column prose paragraph (y=0.33..0.48) — includes an in-text reference that must NOT be misclassified as a caption!
      spanAt(0.08, 0.34, 0.39, 0.013, "Figure 2 shows how our iterative execution loop improves sensor accuracy."),
      spanAt(0.08, 0.365, 0.39, 0.013, "We evaluate four diverse Internet of Things sensing benchmarks in detail."),
      spanAt(0.08, 0.39, 0.39, 0.013, "Each benchmark runs locally on constrained hardware without streaming raw audio."),
      spanAt(0.08, 0.415, 0.39, 0.013, "The compiler validates generated scripts and returns structured error traces."),
      spanAt(0.08, 0.44, 0.39, 0.013, "Experimental measurements confirm consistent latency reductions across tasks."),

      // Right-column prose paragraph (y=0.34..0.48) — hard upper barrier for Figure 3!
      spanAt(0.53, 0.34, 0.39, 0.013, "Prior approaches require extensive manual calibration for every deployment."),
      spanAt(0.53, 0.365, 0.39, 0.013, "In contrast, our pipeline retrieves domain formulas directly from documentation."),
      spanAt(0.53, 0.39, 0.39, 0.013, "This separation keeps sensitive wearable telemetry entirely on device memory."),
      spanAt(0.53, 0.415, 0.39, 0.013, "Furthermore, the refinement stage replaces brittle heuristics with DSP filters."),
      spanAt(0.53, 0.44, 0.39, 0.013, "We analyze ablation trade-offs in the following evaluation subsection carefully."),

      // Internal axis label inside Figure 3 (short, should be absorbed!)
      spanAt(0.65, 0.7, 0.14, 0.01, "Latency (ms)"),

      // Caption for Figure 2 (left column)
      spanAt(0.08, 0.725, 0.39, 0.013, "Figure 2: Held-out F1 across refinement iterations on ECG peak detection."),

      // Caption for Figure 3 (right column)
      spanAt(0.53, 0.725, 0.39, 0.013, "Figure 3: Execution feedback agent architecture and tool call sequence."),

      // Left-column prose below Figure 2
      spanAt(0.08, 0.78, 0.39, 0.013, "Additional discussion of edge deployment constraints and memory budgets follows."),
      spanAt(0.08, 0.805, 0.39, 0.013, "Power consumption remains well below the continuous wearable monitoring cap."),

      // Right-column Table 1 caption ABOVE table + tabular cells
      spanAt(0.53, 0.805, 0.39, 0.013, "Table 1: Quantitative comparison across IoT benchmarks."),
      spanAt(0.55, 0.84, 0.34, 0.011, "Method        ECG F1     Latency"),
      spanAt(0.55, 0.87, 0.34, 0.011, "Baseline      0.89       42 ms"),
      spanAt(0.55, 0.895, 0.34, 0.011, "AutoIOT       0.94       19 ms"),
    ];

    const primitives = extractGraphicPrimitivesFromOperatorList(
      { fnArray, argsArray },
      LETTER_VP,
      PAGE_W,
      PAGE_H,
    );
    const layout = analyzePageTextLayout(spans, LETTER_VP, PAGE_W, PAGE_H);

    expect(layout.isTwoColumn).toBe(true);
    expect(layout.gutterX).toBeGreaterThan(0.47);
    expect(layout.gutterX).toBeLessThan(0.53);
    // In-text prose "Figure 2 shows..." must NOT produce a duplicate caption!
    expect(layout.captions.map((c) => c.label)).toEqual([
      "Figure 1",
      "Figure 2",
      "Figure 3",
      "Table 1",
    ]);

    const detected = detectAccurateFiguresOnPage({ primitives, layout });
    expect(detected.length).toBe(4);

    const fig1 = detected.find((d) => d.label === "Figure 1")!;
    const fig2 = detected.find((d) => d.label === "Figure 2")!;
    const fig3 = detected.find((d) => d.label === "Figure 3")!;
    const tab1 = detected.find((d) => d.label === "Table 1")!;

    // Figure 1: full-width top diagram, never bleeds into its caption at y=0.285
    expect(fig1.cropBox.x).toBeLessThan(0.11);
    expect(fig1.cropBox.x + fig1.cropBox.w).toBeGreaterThan(0.89);
    expect(fig1.cropBox.y).toBeGreaterThan(0.04);
    expect(fig1.cropBox.y + fig1.cropBox.h).toBeLessThanOrEqual(0.285);

    // Figure 2: strictly LEFT column only — never leaks across gutter into right column or prose above!
    expect(fig2.cropBox.x).toBeGreaterThan(0.06);
    expect(fig2.cropBox.x + fig2.cropBox.w).toBeLessThan(0.49);
    expect(fig2.cropBox.y).toBeGreaterThan(0.48);
    expect(fig2.cropBox.y + fig2.cropBox.h).toBeLessThanOrEqual(0.725);

    // Figure 3: strictly RIGHT column only — includes internal "Latency (ms)" label, excludes prose above!
    expect(fig3.cropBox.x).toBeGreaterThan(0.51);
    expect(fig3.cropBox.x + fig3.cropBox.w).toBeGreaterThan(0.89);
    expect(fig3.cropBox.y).toBeGreaterThan(0.49);
    expect(fig3.cropBox.y + fig3.cropBox.h).toBeGreaterThan(0.705);
    expect(fig3.cropBox.y + fig3.cropBox.h).toBeLessThanOrEqual(0.725);

    // Table 1: strictly RIGHT column below its caption, capturing ALL rows from toprule (0.835) to bottomrule (0.92)!
    expect(tab1.isTable).toBe(true);
    expect(tab1.cropBox.x).toBeGreaterThan(0.51);
    expect(tab1.cropBox.y).toBeGreaterThanOrEqual(0.818);
    expect(tab1.cropBox.y + tab1.cropBox.h).toBeGreaterThan(0.92);
  });

  it("chains multi-panel subfigures (a)/(b) inside a Form XObject and absorbs sub-labels cleanly", () => {
    const fnArray: number[] = [];
    const argsArray: unknown[] = [];

    // Form XObject translated to right-shift origin slightly, containing two side-by-side panels
    fnArray.push(74); // paintFormXObjectBegin
    argsArray.push([[1, 0, 0, 1, 0, 0], pdfRect(0.08, 0.1, 0.84, 0.3)]);
    pushRasterOps(fnArray, argsArray, 0.1, 0.12, 0.36, 0.22); // panel (a)
    pushRasterOps(fnArray, argsArray, 0.54, 0.12, 0.36, 0.22); // panel (b)
    fnArray.push(75); // paintFormXObjectEnd
    argsArray.push([]);

    const spans: PdfTextSpanInput[] = [
      spanAt(0.24, 0.35, 0.08, 0.012, "(a) Train"),
      spanAt(0.68, 0.35, 0.08, 0.012, "(b) Test"),
      spanAt(0.1, 0.385, 0.8, 0.013, "Figure 4: Training and held-out generalization curves."),
      spanAt(0.1, 0.44, 0.8, 0.013, "Single column body paragraph explaining the experimental convergence rate in detail."),
    ];

    const primitives = extractGraphicPrimitivesFromOperatorList(
      { fnArray, argsArray },
      LETTER_VP,
      PAGE_W,
      PAGE_H,
    );
    const layout = analyzePageTextLayout(spans, LETTER_VP, PAGE_W, PAGE_H);
    const detected = detectAccurateFiguresOnPage({ primitives, layout });

    expect(detected.length).toBe(1);
    const fig4 = detected[0]!;
    expect(fig4.label).toBe("Figure 4");
    // Must span BOTH panel (a) and panel (b) plus their "(a) Train" / "(b) Test" labels
    expect(fig4.cropBox.x).toBeLessThan(0.11);
    expect(fig4.cropBox.x + fig4.cropBox.w).toBeGreaterThan(0.89);
    expect(fig4.cropBox.y).toBeLessThan(0.125);
    expect(fig4.cropBox.y + fig4.cropBox.h).toBeGreaterThan(0.36);
    expect(fig4.cropBox.y + fig4.cropBox.h).toBeLessThanOrEqual(0.385);
  });

  it("falls back to prose-masked canvas pixel segmentation when no PDF graphic primitives exist", () => {
    const spans: PdfTextSpanInput[] = [
      // Body prose above figure at y=0.12..0.24
      spanAt(0.1, 0.12, 0.8, 0.013, "First body paragraph discussing baseline architectures and motivation in depth."),
      spanAt(0.1, 0.15, 0.8, 0.013, "Second line of body prose sitting cleanly above the visual figure region."),
      spanAt(0.1, 0.18, 0.8, 0.013, "Third line of body prose forming the hard upper boundary for pixel scanning."),
      // Caption below figure at y=0.56
      spanAt(0.1, 0.56, 0.8, 0.013, "Figure 5: Rendered diagram captured purely from pixel ink segmentation."),
    ];

    const layout = analyzePageTextLayout(spans, LETTER_VP, PAGE_W, PAGE_H);
    // Paint dark pixels for the body prose, the figure (x=0.22..0.78, y=0.28..0.52), AND the caption
    const pixelMask = buildPixelMask(300, 400, [
      { x: 0.1, y: 0.12, w: 0.8, h: 0.08 }, // body prose (must be masked out!)
      { x: 0.22, y: 0.28, w: 0.56, h: 0.24 }, // actual visual figure!
      { x: 0.1, y: 0.56, w: 0.8, h: 0.02 }, // caption (must be masked out!)
    ]);

    const detected = detectAccurateFiguresOnPage({
      primitives: [],
      layout,
      pixelMask,
    });

    expect(detected.length).toBe(1);
    const fig5 = detected[0]!;
    expect(fig5.detectionSource).toBe("pixel+caption");
    // Tightly matches the visual ink rectangle (0.22..0.78, 0.28..0.52) with small padding, zero prose bleed!
    expect(fig5.cropBox.x).toBeGreaterThan(0.19);
    expect(fig5.cropBox.x).toBeLessThan(0.23);
    expect(fig5.cropBox.x + fig5.cropBox.w).toBeGreaterThan(0.77);
    expect(fig5.cropBox.x + fig5.cropBox.w).toBeLessThan(0.81);
    expect(fig5.cropBox.y).toBeGreaterThan(0.25);
    expect(fig5.cropBox.y).toBeLessThan(0.29);
    expect(fig5.cropBox.y + fig5.cropBox.h).toBeGreaterThan(0.51);
    expect(fig5.cropBox.y + fig5.cropBox.h).toBeLessThan(0.56);
  });

  it("discovers prominent standalone uncaptioned visual figures when requested", () => {
    const fnArray: number[] = [];
    const argsArray: unknown[] = [];
    // Big uncaptioned teaser graphic
    pushRasterOps(fnArray, argsArray, 0.15, 0.2, 0.7, 0.35);
    // Tiny decorative badge (should be ignored)
    pushRasterOps(fnArray, argsArray, 0.05, 0.05, 0.012, 0.012);

    const primitives = extractGraphicPrimitivesFromOperatorList(
      { fnArray, argsArray },
      LETTER_VP,
      PAGE_W,
      PAGE_H,
    );
    const layout = analyzePageTextLayout([], LETTER_VP, PAGE_W, PAGE_H);
    const detected = detectAccurateFiguresOnPage({
      primitives,
      layout,
      includeStandaloneUncaptioned: true,
    });

    expect(detected.length).toBe(1);
    expect(detected[0]!.detectionSource).toBe("standalone-graphics");
    expect(detected[0]!.cropBox.x).toBeLessThan(0.16);
    expect(detected[0]!.cropBox.w).toBeGreaterThan(0.68);
  });
});
