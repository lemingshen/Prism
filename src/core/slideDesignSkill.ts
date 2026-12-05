/**
 * State-of-the-Art Presentation Design Skill, Geometry Auditor & Editorial Visual System (Epic 25).
 *
 * Distills and operationalizes proven slide-making frameworks & research:
 * 1. Anthropic `pptx` Design Skill (`anthropics/skills`):
 *    - Strict layout diversity (never repeat identical layouts on consecutive slides)
 *    - Generous macro-whitespace (>= 0.5" margins, 0.35" gutters, zero edge-to-edge text walls)
 *    - Crisp typographic scale hierarchy & 60-30-10 color dominance
 * 2. PPTAgent v2 / PPTEval Multi-Dimensional Quality + Visual Geometry Framework:
 *    - Independent Content, Design, and Coherence scores + per-slide actionable diagnostics
 *    - Exact 960×540 (16:9) visual fill-ratio & overflow estimator (`auditSlideGeometry`)
 *    - Speaking-time & talk pacing telemetry against preset presentation budgets
 * 3. Genspark / Gamma / Manus / Academic Assertion-Evidence Standard:
 *    - 12 native layouts including quantitative vector `chart` (`bar`, `horizontal-bar`, `line`),
 *      `timeline`, `metrics`, `section`, `figure-full`, `split-figure`, `two-column`, `table`, `equation`
 *    - 6 publication-grade editorial themes + optional custom brand/university accent harmonization
 *    - Audience Tone & Visual Density calibration
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import type {
  PrismSlideDeck,
  SlideAudienceTone,
  SlideDeckPreset,
  SlideDesignQualityReport,
  SlideGeometryMetrics,
  SlideItem,
  SlideLayoutKind,
  SlideQualityIssue,
  SlideThemeId,
  SlideVisualDensity,
} from "./types";

export interface SlideThemeSpec {
  id: SlideThemeId;
  name: string;
  tagline: string;
  isDark: boolean;
  /** True when Title & Section Divider hero slides use a contrasting dark cover surface */
  darkHeroSlides: boolean;
  /** Primary slide canvas background hex (without `#`) */
  canvasHex: string;
  /** Hero / cover / section divider background hex */
  heroCanvasHex: string;
  /** Elevated structural card surface hex */
  cardHex: string;
  /** Hairline structural border hex */
  borderHex: string;
  /** Primary body & headline ink hex */
  inkHex: string;
  /** Hero slide ink hex */
  heroInkHex: string;
  /** Secondary muted ink hex (captions, citations, eyebrows) */
  mutedHex: string;
  /** Hero muted ink hex */
  heroMutedHex: string;
  /** Single primary deliberate accent hex (60-30-10 rule) */
  accentHex: string;
  /** Soft tinted accent fill for callout strips & highlighted table rows */
  accentSoftHex: string;
  /** Secondary highlight hex for positive metric deltas / ablations */
  highlightHex: string;
  /** Font pairing (safe cross-platform academic editorial fonts) */
  headingFont: string;
  bodyFont: string;
  monoFont: string;
}

export const SLIDE_THEME_ORDER: readonly SlideThemeId[] = [
  "academic-clean",
  "conference-indigo",
  "minimal-dark",
  "nature-editorial",
  "warm-keynote",
  "slate-modern",
] as const;

export const SLIDE_LAYOUT_ORDER: readonly SlideLayoutKind[] = [
  "title",
  "section",
  "bullets",
  "split-figure",
  "figure-full",
  "two-column",
  "metrics",
  "timeline",
  "chart",
  "table",
  "equation",
  "summary",
] as const;

export interface SlideAccentSwatch {
  id: string;
  name: string;
  hex: string | null;
}

export const SLIDE_ACCENT_SWATCHES: readonly SlideAccentSwatch[] = [
  { id: "default", name: "Theme Default", hex: null },
  { id: "oxford-cobalt", name: "Oxford Cobalt", hex: "1D4ED8" },
  { id: "mit-cardinal", name: "Cardinal Red", hex: "B91C1C" },
  { id: "emerald", name: "Botanical Teal", hex: "0F766E" },
  { id: "royal-indigo", name: "Royal Indigo", hex: "4F46E5" },
  { id: "terracotta", name: "Terracotta", hex: "C2410C" },
  { id: "plum", name: "Imperial Plum", hex: "7E22CE" },
  { id: "sky", name: "Luminous Sky", hex: "0284C7" },
] as const;

export const SLIDE_AUDIENCE_TONES: Record<
  SlideAudienceTone,
  { id: SlideAudienceTone; name: string; promptDirective: string }
> = {
  "technical-experts": {
    id: "technical-experts",
    name: "Technical Experts",
    promptDirective:
      "Target PhD researchers and domain specialists: preserve mathematical rigor, exact architecture nuances, hyperparameters, ablations, and statistical bounds.",
  },
  "general-academic": {
    id: "general-academic",
    name: "Broad Academic",
    promptDirective:
      "Target an interdisciplinary academic audience: unpack specialized jargon immediately, highlight intuition alongside key equations, and emphasize broad scientific significance.",
  },
  "executive-pitch": {
    id: "executive-pitch",
    name: "Executive / Pitch",
    promptDirective:
      "Target decision-makers and funding panels: front-load real-world impact, headline KPI gains, cost/latency trade-offs, and crisp strategic takeaways with minimal dense notation.",
  },
  "critical-referee": {
    id: "critical-referee",
    name: "Critical Referee",
    promptDirective:
      "Adopt a sharp, constructive peer-reviewer lens: explicitly separate authors' claims from empirical proof, scrutinize baselines/confounders/failure modes, and craft incisive seminar discussion questions.",
  },
};

export const SLIDE_VISUAL_DENSITIES: Record<
  SlideVisualDensity,
  { id: SlideVisualDensity; name: string; maxBullets: number; promptDirective: string }
> = {
  minimal: {
    id: "minimal",
    name: "Visual & Minimal",
    maxBullets: 3,
    promptDirective:
      "Keynote minimalism: at most 3 ultra-punchy bullets (<= 12 words each) per slide; prioritize `figure-full`, `metrics`, `chart`, `timeline`, and generous whitespace.",
  },
  balanced: {
    id: "balanced",
    name: "Balanced Editorial",
    maxBullets: 4,
    promptDirective:
      "Balanced conference standard: 3–4 crisp bullets (<= 18 words each) alternating smoothly with figures, charts, tables, timelines, KPI cards, and equations.",
  },
  detailed: {
    id: "detailed",
    name: "Detailed Technical",
    maxBullets: 5,
    promptDirective:
      "Information-rich technical workshop depth: up to 4–5 dense quantitative bullets, explicit equations, multi-column comparisons, and thorough benchmark tables while staying readable.",
  },
};

export const SLIDE_THEMES: Record<SlideThemeId, SlideThemeSpec> = {
  "academic-clean": {
    id: "academic-clean",
    name: "Academic Clean",
    tagline: "Warm editorial paper, Oxford cobalt accent & crisp hairlines",
    isDark: false,
    darkHeroSlides: false,
    canvasHex: "FAF9F6",
    heroCanvasHex: "F3F2EC",
    cardHex: "FFFFFF",
    borderHex: "E2E4EC",
    inkHex: "161B26",
    heroInkHex: "111827",
    mutedHex: "5B6474",
    heroMutedHex: "4B5563",
    accentHex: "1D4ED8",
    accentSoftHex: "EAF0FE",
    highlightHex: "0F766E",
    headingFont: "Georgia",
    bodyFont: "Calibri",
    monoFont: "Consolas",
  },
  "minimal-dark": {
    id: "minimal-dark",
    name: "Minimal Dark",
    tagline: "Deep obsidian canvas, alabaster ink & luminous sky-cyan accents",
    isDark: true,
    darkHeroSlides: true,
    canvasHex: "0F141F",
    heroCanvasHex: "0A0E17",
    cardHex: "182032",
    borderHex: "2A354D",
    inkHex: "F3F6FB",
    heroInkHex: "FFFFFF",
    mutedHex: "9AA6BC",
    heroMutedHex: "B2BDD2",
    accentHex: "38BDF8",
    accentSoftHex: "162D47",
    highlightHex: "F59E0B",
    headingFont: "Helvetica Neue",
    bodyFont: "Helvetica Neue",
    monoFont: "Menlo",
  },
  "conference-indigo": {
    id: "conference-indigo",
    name: "Conference Indigo",
    tagline: "Midnight navy keynote covers paired with gallery-ivory evidence slides",
    isDark: false,
    darkHeroSlides: true,
    canvasHex: "F8F9FC",
    heroCanvasHex: "131B3A",
    cardHex: "FFFFFF",
    borderHex: "DCE1EE",
    inkHex: "151C33",
    heroInkHex: "F8FAFC",
    mutedHex: "596480",
    heroMutedHex: "C5CFE8",
    accentHex: "4338CA",
    accentSoftHex: "ECEBFF",
    highlightHex: "D97706",
    headingFont: "Helvetica Neue",
    bodyFont: "Calibri",
    monoFont: "Consolas",
  },
  "nature-editorial": {
    id: "nature-editorial",
    name: "Nature Editorial",
    tagline: "Journal-grade gallery ivory, botanical emerald & classic serif display",
    isDark: false,
    darkHeroSlides: true,
    canvasHex: "FBFBF8",
    heroCanvasHex: "0D332D",
    cardHex: "FFFFFF",
    borderHex: "D9E5E1",
    inkHex: "142420",
    heroInkHex: "F4FBF8",
    mutedHex: "526963",
    heroMutedHex: "B5D1C9",
    accentHex: "0F766E",
    accentSoftHex: "E6F5F1",
    highlightHex: "B45309",
    headingFont: "Georgia",
    bodyFont: "Calibri",
    monoFont: "Consolas",
  },
  "warm-keynote": {
    id: "warm-keynote",
    name: "Warm Keynote",
    tagline: "Sandstone parchment canvas with terracotta emphasis & humanist warmth",
    isDark: false,
    darkHeroSlides: false,
    canvasHex: "FAF6F0",
    heroCanvasHex: "F2E9DD",
    cardHex: "FFFDF9",
    borderHex: "E6D9C7",
    inkHex: "261C15",
    heroInkHex: "1E140E",
    mutedHex: "726050",
    heroMutedHex: "5E4D3F",
    accentHex: "C2410C",
    accentSoftHex: "FDEEE6",
    highlightHex: "0E7490",
    headingFont: "Georgia",
    bodyFont: "Helvetica Neue",
    monoFont: "Menlo",
  },
  "slate-modern": {
    id: "slate-modern",
    name: "Slate Modern",
    tagline: "Graphite hero stage, crisp titanium cards & electric violet ML accents",
    isDark: false,
    darkHeroSlides: true,
    canvasHex: "F3F5F9",
    heroCanvasHex: "111827",
    cardHex: "FFFFFF",
    borderHex: "D8DFEC",
    inkHex: "0F172A",
    heroInkHex: "F8FAFC",
    mutedHex: "55637A",
    heroMutedHex: "CBD5E1",
    accentHex: "6366F1",
    accentSoftHex: "EEF0FF",
    highlightHex: "0891B2",
    headingFont: "Helvetica Neue",
    bodyFont: "Helvetica Neue",
    monoFont: "Menlo",
  },
};

function sanitizeHex6(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.replace(/^#/, "").trim().toUpperCase();
  return /^[0-9A-F]{6}$/.test(clean) ? clean : null;
}

function blendHex(hexA: string, hexB: string, weightA: number): string {
  const parse = (h: string) => [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
  const a = parse(hexA);
  const b = parse(hexB);
  const w = Math.max(0, Math.min(1, weightA));
  const toByte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return (
    toByte(a[0]! * w + b[0]! * (1 - w)) +
    toByte(a[1]! * w + b[1]! * (1 - w)) +
    toByte(a[2]! * w + b[2]! * (1 - w))
  );
}

/**
 * Resolves the effective `SlideThemeSpec`, harmonizing any user-selected `customAccentHex`
 * (recomputing a matching `accentSoftHex` tinted against the canvas) across Canvas, SVG charts,
 * PowerPoint `.pptx`, Beamer, and Marp.
 */
export function resolveEffectiveSlideTheme(
  themeId: SlideThemeId,
  customAccentHex?: string | null,
): SlideThemeSpec {
  const base = SLIDE_THEMES[themeId] ?? SLIDE_THEMES["academic-clean"];
  const override = sanitizeHex6(customAccentHex);
  if (!override || override === base.accentHex.toUpperCase()) {
    return base;
  }
  const softHex = blendHex(override, base.canvasHex, base.isDark ? 0.24 : 0.12);
  return {
    ...base,
    accentHex: override,
    accentSoftHex: softHex,
  };
}

export interface SlidePresetSpec {
  id: SlideDeckPreset;
  name: string;
  targetMinSlides: number;
  targetMaxSlides: number;
  targetMinutes: number;
  durationLabel: string;
  narrativeArc: string[];
  pacingGuidance: string;
}

export const SLIDE_PRESETS: Record<SlideDeckPreset, SlidePresetSpec> = {
  "group-meeting-5m": {
    id: "group-meeting-5m",
    name: "5-Min Group Meeting",
    targetMinSlides: 6,
    targetMaxSlides: 8,
    targetMinutes: 5,
    durationLabel: "5 min · 6–8 slides",
    narrativeArc: [
      "1. Cover (`title`): Paper title, authors/venue, and a 1-sentence hook stating why this paper matters.",
      "2. Motivation & Gap (`two-column` or `metrics`): The exact bottleneck prior work leaves unsolved.",
      "3. Core Pipeline / Method (`timeline` or `split-figure`): How the proposed mechanism works step-by-step.",
      "4. Key Architecture / Evidence Figure (`split-figure` or `figure-full`): Real cropped PDF figure paired with concise insights.",
      "5. Main Quantitative Results (`chart` or `table`): Visual benchmark bar/line chart or highlighted comparison matrix vs. strongest baseline.",
      "6. Takeaway & Lab Relevance (`summary`): 3 sharp takeaways + 1 concrete limitation or idea to test in our lab.",
    ],
    pacingGuidance:
      "Fast, crisp lab briefing (~45s per slide). Eliminate background fluff; front-load the core insight, key figure, and headline chart/table.",
  },
  "conference-talk-15m": {
    id: "conference-talk-15m",
    name: "15-Min Conference Talk",
    targetMinSlides: 12,
    targetMaxSlides: 16,
    targetMinutes: 15,
    durationLabel: "15 min · 12–16 slides",
    narrativeArc: [
      "1. Cover (`title`): Full title, authors, venue/year, and compelling keynote subtitle.",
      "2. Real-World Hook & Motivation (`metrics` or `bullets` with KPI stats): Why this problem matters right now.",
      "3. Prior Limitations (`two-column`): Contrast prior paradigm vs. the core failure mode.",
      "4. Act Divider (`section`): Clean transition into the Method section.",
      "5. Method Pipeline (`timeline`): 3–5 clear workflow stages showing the end-to-end architecture.",
      "6. Architecture / System Figure (`split-figure` or `figure-full`): Cropped system diagram from the PDF with guided callouts.",
      "7. Key Mathematical Mechanism (`equation`): Focal equation in clean KaTeX + intuitive term roles.",
      "8. Experimental Setup & Benchmarks (`two-column` or `bullets`): Datasets, baselines, metrics, and compute.",
      "9. Main Quantitative Comparison (`chart`): Crisp vector bar/line chart plotting verified headline benchmark results vs. baselines.",
      "10. Full Benchmark Table (`table`): Clean multi-metric matrix highlighting the proposed method's winning row.",
      "11. Visual / Qualitative Results (`split-figure` or `figure-full`): Cropped results plot or qualitative figure from the PDF.",
      "12. Ablations & Impact (`metrics` or `chart`): Headline delta cards or ablation chart proving what drives the gain.",
      "13. Limitations & Failure Modes (`two-column`): Honest scope boundaries and trade-offs.",
      "14. Conclusion & Open Directions (`summary`): 3 memorable takeaways + citation footer & Q&A anchor.",
    ],
    pacingGuidance:
      "Conference oral cadence (~60–75s per slide). Use 1–2 bold `section` dividers and alternate `timeline`, `split-figure`, `figure-full`, `chart`, `metrics`, `equation`, and `table` slides for visual rhythm.",
  },
  "journal-club-review": {
    id: "journal-club-review",
    name: "Journal Club Critical Review",
    targetMinSlides: 10,
    targetMaxSlides: 12,
    targetMinutes: 20,
    durationLabel: "10–12 slides · Critical Lens",
    narrativeArc: [
      "1. Cover (`title`): Paper title, authors/venue, and neutral framing of the central claim.",
      "2. Executive Summary & Core Claim (`metrics` or `bullets`): What the authors claim to prove with headline figures.",
      "3. Study / Method Pipeline (`timeline` or `split-figure`): How the authors set up the study or system.",
      "4. Key Theoretical / Technical Mechanism (`equation` or `split-figure`): Core model, loss, or identification strategy.",
      "5. Headline Empirical Evidence (`chart` or `table`): Visual comparison of main numbers reported + exact baselines tested.",
      "6. Key Figure Deep-Dive (`figure-full` or `split-figure`): Inspecting the central PDF figure closely.",
      "7. Major Strengths (`two-column` or `bullets`): Methodological rigor, novelty, and convincing validations.",
      "8. Methodological Weaknesses & Confounders (`two-column`): Missing baselines, dataset leakage, hidden assumptions, or statistical caveats.",
      "9. Claims vs. Evidence Audit (`table`): Mapping strong claims against what the tables actually demonstrate.",
      "10. Reproducibility & Practical Adoption (`bullets`): Code/data availability, compute budget, and transferability.",
      "11. Open Discussion Questions (`summary`): 3–4 sharp seminar questions to spark lively journal-club debate.",
    ],
    pacingGuidance:
      "Constructive, sharp referee tone (~90s/slide including Q&A discussion). Separate what the authors claim from what the evidence proves, citing exact PDF pages for every critique.",
  },
};

/**
 * State-of-the-art Presentation Craftsmanship Rules injected into Slides Studio planning,
 * execution, self-critique, single-slide refinement, and Deck Studio Agent prompts.
 */
export const STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT = [
  "## State-of-the-Art Presentation Craftsmanship Rules (Anthropic `pptx` Skill + PPTAgent/PPTEval + Genspark/Gamma Data Visualization + Assertion-Evidence Standard)",
  "1. **Assertion-Evidence Headlines (NON-NEGOTIABLE):** Never write passive topic titles like 'Introduction', 'Method', 'Results', or 'Experiments'. Every content slide's `title` MUST be a complete, scannable declarative assertion (8–15 words, <= 2 lines on a 960×540 stage) stating the slide's concrete takeaway with specific numbers when available (e.g., 'Sparse gated attention cuts KV-cache memory 3.4× at iso-perplexity'). Put the short section signpost in `eyebrow` instead (e.g., '02 · CORE METHOD'). Exception: `section` divider slides use a crisp 2–6 word act title + concise subtitle.",
  "2. **Anti-Bullet-Wall Scannability & 16:9 Stage Balance:**",
  "   - Keep every `bullets` array to **3–4 crisp bullets max** (NEVER > 5 bullets), and keep each bullet concise (**<= 16–18 words**, bolding a short 2–4 word lead-in like `**Key bottleneck:** ...`).",
  "   - Target **50%–85% vertical stage fill** so every slide breathes with generous whitespace and never overflows or looks half-empty.",
  "   - NEVER write narrative paragraphs on slides. Move detailed derivations, verbal transitions, exact hyperparameters, and anticipated Q&A answers into `speakerNotes` (3–4 natural spoken sentences per slide).",
  "3. **Rich Layout Diversity Across 12 Publication-Grade Academic Layouts:**",
  "   - NEVER repeat the exact same `layout` on two consecutive content slides. Choose the exact visual structure that best conveys the evidence:",
  "     * `title`: Cover slide (Slide 1 only).",
  "     * `section`: Dramatic chapter / act divider (`eyebrow` like 'PART 02 · METHOD', crisp title, optional subtitle; 0 for 5-min talks, 1–2 for 15-min talks).",
  "     * `chart`: **Native Quantitative Vector Chart** (`chartData: { chartType: 'bar' | 'horizontal-bar' | 'line', yAxisLabel, unit, categories, series: [{ name, values, highlight }] }`) + 2–3 key takeaway bullets. USE THIS WHENEVER the paper reports numeric benchmark comparisons, ablation bars, or scaling curves — a crisp chart beats a wall of text every time!",
  "     * `split-figure`: Cropped PDF figure on the left + 3–4 concise analytical bullets on the right.",
  "     * `figure-full`: Full-width high-resolution exhibit for wide architecture diagrams or multi-panel plots (`figureRefId` + short caption + optional `takeawayCallout`).",
  "     * `timeline`: Structured horizontal 3–5 stage method pipeline / experimental protocol / chronological workflow (`timelineSteps: [{ stepLabel, title, detail }]`).",
  "     * `metrics`: Hero quantitative KPI dashboard (2–4 bold `metrics` cards prominently centered + optional 2–3 supporting takeaways).",
  "     * `two-column`: Side-by-side comparison (prior vs. ours, strengths vs. limitations, theoretical vs. empirical).",
  "     * `table`: Compact quantitative benchmark matrix (<= 5 cols × <= 5 rows, setting `highlightRowIndex` on the winning/proposed row).",
  "     * `equation`: Focal mathematical formulation (`equationLatex` in clean KaTeX + `equationCaption` + 2–3 intuitive term-role bullets).",
  "     * `bullets`: Focused insight list (best paired with 2–3 top `metrics` cards so it never looks like a bare text wall).",
  "     * `summary`: Final synthesis / takeaways / seminar discussion questions.",
  "4. **Hero Quantitative Metrics & Visual Restraint:**",
  "   - Surface headline numbers prominently in `metrics` (`{ value: '+4.8%', label: 'F1 over baseline', emphasis: 'positive' }`) or a native `chart` rather than burying headline results inside prose.",
  "   - Keep tables and chart labels crisp and readable (short method names <= 18 chars, clean numbers with units).",
  "5. **Strict Academic Grounding & Provenance:**",
  "   - Ground every factual claim, chart number, table value, equation, timeline stage, and figure in the provided PDF pages (`[Page N]`). Attach `citations` (`{ itemKey, pageNumber, quoteSnippet }`) with exact verbatim short quotes copied from the paper.",
  "   - NEVER fabricate numbers, baselines, chart data points, or figure labels; only plot exact values reported in the paper.",
].join("\n");

const GENERIC_TOPIC_TITLE_RE =
  /^(?:introduction|background|motivation|related work|method(?:ology)?|approach|architecture|model|experiments?|results?|evaluation|discussion|limitations?|conclusion|summary|overview|takeaways?|appendix|references|q&a|引言|背景|方法|实验|实验结果|结果|讨论|局限性|总结|结论|概要|背景と課題|手法|実験結果|結論|서론|배경|방법론|실험 결과|결론)$/i;

export function isAssertionHeadline(title: string): boolean {
  const clean = title.trim().replace(/[:.!?。！？]+$/, "");
  if (!clean) return false;
  if (GENERIC_TOPIC_TITLE_RE.test(clean)) return false;
  const hasCjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(clean);
  if (hasCjk) return clean.length >= 8;
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  return wordCount >= 4;
}

/**
 * Estimates realistic speaking duration (in seconds) for a single slide based on its
 * `speakerNotes` word/CJK count (~135 wpm English / ~240 cpm CJK), falling back to
 * visual content density when speaker notes are sparse.
 */
export function estimateSlideSpeakingSeconds(slide: SlideItem): number {
  const notes = (slide.speakerNotes || "").trim();
  if (notes.length >= 12) {
    const cjkChars = (notes.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
    const latinWords = notes
      .replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, " ")
      .split(/\s+/)
      .filter(Boolean).length;
    const secs = Math.round(latinWords / 2.25 + cjkChars / 4.0);
    return Math.max(slide.layout === "section" ? 8 : 15, Math.min(240, secs));
  }

  switch (slide.layout) {
    case "title":
      return 20;
    case "section":
      return 12;
    case "figure-full":
      return 50;
    case "chart":
      return 55;
    case "equation":
      return 65;
    case "table":
      return 55 + Math.min(25, (slide.tableData?.rows.length ?? 0) * 5);
    case "timeline":
      return 40 + Math.min(35, (slide.timelineSteps?.length ?? 3) * 10);
    case "metrics":
      return 40 + Math.min(20, (slide.metrics?.length ?? 2) * 8);
    case "two-column":
      return 50;
    case "split-figure":
      return 55;
    case "summary":
      return 45;
    default:
      return 35 + Math.min(30, (slide.bullets?.length ?? 3) * 8);
  }
}

export function estimateDeckTalkMinutes(slides: readonly SlideItem[]): number {
  const totalSeconds = slides.reduce((acc, s) => acc + estimateSlideSpeakingSeconds(s), 0);
  return Number((totalSeconds / 60).toFixed(1));
}

function estimateWrappedLines(text: string, charsPerLine: number): number {
  const clean = text.replace(/\*\*/g, "").trim();
  if (!clean) return 0;
  // CJK characters are roughly ~1.7× wider than average Latin glyphs
  const cjk = (clean.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const effectiveLen = clean.length + cjk * 0.7;
  return Math.max(1, Math.ceil(effectiveLen / Math.max(10, charsPerLine)));
}

function countVisibleSlideWords(slide: SlideItem): number {
  const parts: string[] = [
    slide.title,
    slide.subtitle ?? "",
    ...(slide.bullets ?? []),
    ...(slide.leftColumnBullets ?? []),
    ...(slide.rightColumnBullets ?? []),
    ...(slide.timelineSteps ?? []).flatMap((s) => [s.title, s.detail ?? ""]),
    ...(slide.metrics ?? []).flatMap((m) => [m.value, m.label]),
    slide.takeawayCallout ?? "",
  ];
  const joined = parts.join(" ").trim();
  if (!joined) return 0;
  const cjk = (joined.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
  const latin = joined
    .replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  return latin + Math.round(cjk / 2);
}

/**
 * Deterministic 960×540 (16:9) visual stage geometry & overflow estimator.
 * Computes how much of the slide's available content height (`~428px` after margins/footer)
 * is occupied so Prism catches real visual crowding, 3-line wrapped headlines, and sparse
 * half-empty slides before exporting to `.pptx`.
 */
export function auditSlideGeometry(slide: SlideItem, slideIndex: number): SlideGeometryMetrics {
  const wordCount = countVisibleSlideWords(slide);

  if (slide.layout === "title" || slide.layout === "section") {
    const headlineLines = estimateWrappedLines(slide.title, 34);
    const fillRatio = Number(Math.min(0.88, 0.45 + headlineLines * 0.1 + (slide.subtitle ? 0.12 : 0)).toFixed(2));
    return {
      slideId: slide.id,
      slideIndex,
      fillRatio,
      status: headlineLines >= 4 ? "dense" : "optimal",
      headlineLines,
      wordCount,
    };
  }

  const availPx = 432; // 540px total minus top/bottom padding & citation footer
  const headlineLines = estimateWrappedLines(slide.title, 54);
  let usedPx = 0;

  if (slide.eyebrow) usedPx += 18;
  usedPx += headlineLines * 29 + 14;

  // Top KPI strip on non-`metrics` slides
  if (slide.layout !== "metrics" && slide.metrics && slide.metrics.length > 0) {
    usedPx += 78;
  }

  if (slide.layout === "figure-full") {
    usedPx += slide.figureRefId ? 280 : 120;
  } else if (slide.layout === "split-figure") {
    const bulletLines = (slide.bullets ?? []).reduce(
      (sum, b) => sum + estimateWrappedLines(b, 38) + 0.45,
      0,
    );
    usedPx += Math.max(slide.figureRefId ? 240 : 110, bulletLines * 22 + 24);
  } else if (slide.layout === "chart") {
    const hasBullets = (slide.bullets?.length ?? 0) > 0;
    const bulletLines = (slide.bullets ?? []).reduce(
      (sum, b) => sum + estimateWrappedLines(b, 38) + 0.4,
      0,
    );
    const chartBlock = slide.chartData && slide.chartData.categories.length > 0 ? 255 : 100;
    usedPx += hasBullets ? Math.max(chartBlock, bulletLines * 22 + 24) : chartBlock;
  } else if (slide.layout === "two-column") {
    const leftLines =
      (slide.leftColumnTitle ? 1.5 : 0) +
      (slide.leftColumnBullets ?? []).reduce(
        (sum, b) => sum + estimateWrappedLines(b, 36) + 0.45,
        0,
      );
    const rightLines =
      (slide.rightColumnTitle ? 1.5 : 0) +
      (slide.rightColumnBullets ?? []).reduce(
        (sum, b) => sum + estimateWrappedLines(b, 36) + 0.45,
        0,
      );
    usedPx += Math.max(leftLines, rightLines) * 23 + 38;
  } else if (slide.layout === "table") {
    const rows = slide.tableData?.rows.length ?? 0;
    usedPx += rows > 0 ? 44 + rows * 38 + (slide.tableData?.caption ? 24 : 0) : 90;
  } else if (slide.layout === "equation") {
    const eqHeight = slide.equationLatex ? 115 + (slide.equationCaption ? 26 : 0) : 60;
    const bulletLines = (slide.bullets ?? []).reduce(
      (sum, b) => sum + estimateWrappedLines(b, 74) + 0.45,
      0,
    );
    usedPx += eqHeight + bulletLines * 23 + 16;
  } else if (slide.layout === "timeline") {
    const steps = slide.timelineSteps ?? [];
    const maxStepLines = steps.reduce(
      (mx, st) =>
        Math.max(
          mx,
          estimateWrappedLines(st.title, 18) + estimateWrappedLines(st.detail ?? "", 22),
        ),
      0,
    );
    const stepCardH = steps.length > 0 ? Math.max(135, 58 + maxStepLines * 19) : 80;
    const bulletLines = (slide.bullets ?? []).slice(0, 3).reduce(
      (sum, b) => sum + estimateWrappedLines(b, 76) + 0.35,
      0,
    );
    usedPx += stepCardH + (bulletLines > 0 ? bulletLines * 21 + 18 : 0);
  } else if (slide.layout === "metrics") {
    const cardsH = (slide.metrics?.length ?? 0) > 0 ? 158 : 70;
    const bulletLines = (slide.bullets ?? []).slice(0, 3).reduce(
      (sum, b) => sum + estimateWrappedLines(b, 76) + 0.35,
      0,
    );
    usedPx += cardsH + (bulletLines > 0 ? bulletLines * 21 + 18 : 0);
  } else {
    // bullets / summary
    const bulletLines = (slide.bullets ?? []).reduce(
      (sum, b) => sum + estimateWrappedLines(b, 74) + 0.5,
      0,
    );
    usedPx += bulletLines * 24 + (slide.layout === "summary" ? 36 : 12);
  }

  if (slide.takeawayCallout) {
    usedPx += 44 + (estimateWrappedLines(slide.takeawayCallout, 80) - 1) * 18;
  }

  const fillRatio = Number((usedPx / availPx).toFixed(2));
  const status: SlideGeometryMetrics["status"] =
    fillRatio > 1.04
      ? "overflow"
      : fillRatio > 0.91
        ? "dense"
        : fillRatio < 0.34
          ? "sparse"
          : "optimal";

  return {
    slideId: slide.id,
    slideIndex,
    fillRatio,
    status,
    headlineLines,
    wordCount,
  };
}

function trimBulletForScannability(bullet: string, maxChars = 155): string {
  const cleaned = bullet
    .replace(/^[-•*]\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  const slice = cleaned.slice(0, maxChars);
  const boundary = Math.max(slice.lastIndexOf("; "), slice.lastIndexOf(", "), slice.lastIndexOf(" "));
  if (boundary >= maxChars * 0.65) {
    return `${slice.slice(0, boundary).trimEnd()}…`;
  }
  return `${slice.trimEnd()}…`;
}

/**
 * Computes a transparent, read-only PPTEval + 16:9 Geometry quality report without mutating slides.
 */
export function computeSlideQualityReport(
  slides: readonly SlideItem[],
  autoPolishNotes: string[] = [],
  preset?: SlideDeckPreset,
): SlideDesignQualityReport {
  const contentSlides = slides.filter((s) => s.layout !== "title" && s.layout !== "section");
  const assertionCount = contentSlides.filter((s) => isAssertionHeadline(s.title)).length;
  const assertionHeadlineRatio =
    contentSlides.length > 0 ? assertionCount / contentSlides.length : 1;

  const slideGeometries: SlideGeometryMetrics[] = slides.map((s, idx) =>
    auditSlideGeometry(s, idx),
  );
  const issues: SlideQualityIssue[] = [];
  let consecutiveRepeats = 0;

  slides.forEach((slide, idx) => {
    const slideNum = idx + 1;
    const isStructural = slide.layout === "title" || slide.layout === "section";
    const geom = slideGeometries[idx]!;

    if (!isStructural && !isAssertionHeadline(slide.title)) {
      issues.push({
        id: `issue-${slide.id}-headline`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "warn",
        category: "content",
        code: "generic_headline",
        message: `Slide ${slideNum}: passive or short headline ("${slide.title.slice(0, 36)}") — rewrite as a full-sentence assertion.`,
        suggestedPrompt: `Rewrite Slide ${slideNum}'s headline into a crisp full-sentence Assertion-Evidence takeaway stating the main finding, keeping the section label in the eyebrow.`,
      });
    }

    if (geom.status === "overflow") {
      issues.push({
        id: `issue-${slide.id}-overflow`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "warn",
        category: "design",
        code: "overflow_risk",
        message: `Slide ${slideNum}: high visual overflow risk (${Math.round(geom.fillRatio * 100)}% stage fill) — tighten copy or split into 2 slides.`,
        suggestedPrompt: `Slide ${slideNum} has high visual overflow risk (${Math.round(geom.fillRatio * 100)}% fill). Tighten bullets/headline for comfortable 16:9 whitespace (moving details to Speaker Notes) OR split it cleanly into two focused slides.`,
      });
    } else if (!isStructural && geom.status === "sparse") {
      issues.push({
        id: `issue-${slide.id}-sparse`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "info",
        category: "design",
        code: "underfilled_slide",
        message: `Slide ${slideNum}: feels visually sparse (${Math.round(geom.fillRatio * 100)}% stage fill) — enrich with concrete evidence, KPI metrics, or a chart/figure.`,
        suggestedPrompt: `Enrich Slide ${slideNum} with verified quantitative evidence from the source paper (e.g., KPI metrics, a chart, or concrete comparison points) so the 16:9 stage feels visually balanced.`,
      });
    }

    if ((slide.bullets?.length ?? 0) > 5) {
      issues.push({
        id: `issue-${slide.id}-dense`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "warn",
        category: "design",
        code: "dense_bullets",
        message: `Slide ${slideNum}: ${slide.bullets!.length} bullets exceed the 4-bullet scannability budget.`,
        suggestedPrompt: `Tighten Slide ${slideNum} to 3–4 crisp scannable bullets (<= 18 words each) and move extra detail into Speaker Notes.`,
      });
    } else if ((slide.bullets ?? []).some((b) => b.length > 180)) {
      issues.push({
        id: `issue-${slide.id}-long`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "info",
        category: "design",
        code: "long_bullets",
        message: `Slide ${slideNum}: one or more bullets are long (>180 chars) and risk visual clutter.`,
        suggestedPrompt: `Condense the bullets on Slide ${slideNum} for 3-second scannability with bold 2–3 word lead-ins, preserving technical nuance in Speaker Notes.`,
      });
    }

    if (!isStructural && slide.citations.length === 0) {
      issues.push({
        id: `issue-${slide.id}-cite`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "info",
        category: "content",
        code: "missing_citation",
        message: `Slide ${slideNum}: missing exact PDF page citation provenance.`,
        suggestedPrompt: `Verify Slide ${slideNum}'s claims against the source paper and attach exact [Page N] citations with verbatim short quotes.`,
      });
    }

    if (slide.layout !== "section" && (slide.speakerNotes || "").trim().length < 24) {
      issues.push({
        id: `issue-${slide.id}-notes`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "info",
        category: "coherence",
        code: "missing_notes",
        message: `Slide ${slideNum}: speaker notes are brief or missing.`,
        suggestedPrompt: `Write natural, presenter-ready speaker notes (3–4 spoken sentences + 1 anticipated Q&A note) for Slide ${slideNum}.`,
      });
    }

    if ((slide.layout === "split-figure" || slide.layout === "figure-full") && !slide.figureRefId) {
      issues.push({
        id: `issue-${slide.id}-fig`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "warn",
        category: "design",
        code: "missing_figure",
        message: `Slide ${slideNum}: uses ${slide.layout} layout without an assigned figure.`,
        suggestedPrompt: `Assign or auto-detect the best matching PDF figure for Slide ${slideNum}, or switch it to a more fitting visual layout (such as chart, timeline, two-column, or metrics).`,
      });
    }

    if (slide.layout === "timeline" && (slide.timelineSteps?.length ?? 0) < 2) {
      issues.push({
        id: `issue-${slide.id}-timeline`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "warn",
        category: "design",
        code: "missing_timeline",
        message: `Slide ${slideNum}: timeline layout needs at least 2 ordered pipeline steps.`,
        suggestedPrompt: `Populate Slide ${slideNum} with 3–4 structured pipeline stages (stepLabel, title, concise detail) grounded in the paper's method.`,
      });
    }

    if (slide.layout === "metrics" && (slide.metrics?.length ?? 0) < 2) {
      issues.push({
        id: `issue-${slide.id}-metrics`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "warn",
        category: "design",
        code: "missing_metrics",
        message: `Slide ${slideNum}: metrics dashboard needs 2–4 quantitative KPI cards.`,
        suggestedPrompt: `Extract 3 exact headline quantitative metrics from the paper for Slide ${slideNum}'s KPI dashboard cards.`,
      });
    }

    if (
      slide.layout === "chart" &&
      (!slide.chartData ||
        slide.chartData.categories.length === 0 ||
        slide.chartData.series.length === 0)
    ) {
      issues.push({
        id: `issue-${slide.id}-chart`,
        slideIndex: idx,
        slideId: slide.id,
        severity: "warn",
        category: "design",
        code: "missing_chart",
        message: `Slide ${slideNum}: chart layout is missing quantitative series data.`,
        suggestedPrompt: `Populate Slide ${slideNum}'s chartData with exact benchmark or ablation numbers verified from the source paper.`,
      });
    }

    if (idx > 0) {
      const prev = slides[idx - 1]!;
      const currIsContent = !isStructural;
      const prevIsContent = prev.layout !== "title" && prev.layout !== "section";
      if (
        currIsContent &&
        prevIsContent &&
        prev.layout === slide.layout &&
        slide.layout !== "split-figure" &&
        slide.layout !== "figure-full"
      ) {
        consecutiveRepeats += 1;
        issues.push({
          id: `issue-${slide.id}-repeat`,
          slideIndex: idx,
          slideId: slide.id,
          severity: "info",
          category: "design",
          code: "repeated_layout",
          message: `Slide ${slideNum}: repeats the "${slide.layout}" layout from Slide ${slideNum - 1}.`,
          suggestedPrompt: `Redesign Slide ${slideNum} using a distinct visual layout (such as chart, two-column, timeline, metrics, or table) to avoid consecutive layout repetition with Slide ${slideNum - 1}.`,
        });
      }
    }
  });

  const layoutDiversityPassed = consecutiveRepeats <= 1;
  const bloatedSlides = contentSlides.filter(
    (s) =>
      (s.bullets?.length ?? 0) > 5 ||
      (s.bullets ?? []).some((b) => b.length > 180),
  );
  const scannabilityPassed = bloatedSlides.length === 0;

  const figureCoverageCount = slides.filter((s) => Boolean(s.figureRefId)).length;
  const visualRichCount = slides.filter(
    (s) =>
      Boolean(s.figureRefId) ||
      s.layout === "chart" ||
      s.layout === "timeline" ||
      s.layout === "metrics" ||
      s.layout === "table" ||
      s.layout === "equation",
  ).length;
  const citedSlides = contentSlides.filter((s) => s.citations.length > 0).length;
  const citationCoverageRatio =
    contentSlides.length > 0 ? citedSlides / contentSlides.length : 1;

  const notesReadySlides = slides.filter(
    (s) => s.layout === "section" || (s.speakerNotes || "").trim().length >= 24,
  ).length;
  const notesRatio = slides.length > 0 ? notesReadySlides / slides.length : 1;

  const distinctLayouts = new Set(contentSlides.map((s) => s.layout)).size;
  const overflowCount = slideGeometries.filter((g) => g.status === "overflow").length;
  const estimatedTalkMinutes = estimateDeckTalkMinutes(slides);
  const targetTalkMinutes = preset ? SLIDE_PRESETS[preset]?.targetMinutes : undefined;

  const contentScore = Math.max(
    40,
    Math.min(100, Math.round(50 + assertionHeadlineRatio * 32 + citationCoverageRatio * 18)),
  );

  const brokenVisualSlots = issues.filter(
    (i) =>
      i.code === "missing_figure" ||
      i.code === "missing_timeline" ||
      i.code === "missing_metrics" ||
      i.code === "missing_chart",
  ).length;
  const designScore = Math.max(
    40,
    Math.min(
      100,
      Math.round(
        48 +
          (layoutDiversityPassed ? 16 : 7) +
          (scannabilityPassed ? 14 : 6) +
          Math.min(12, distinctLayouts * 3) +
          Math.min(10, visualRichCount * 2.5) -
          brokenVisualSlots * 6 -
          overflowCount * 5,
      ),
    ),
  );

  const hasOpeningCover = slides[0]?.layout === "title";
  const hasClosingSummary = slides.length >= 2 && slides[slides.length - 1]?.layout === "summary";
  let pacingBonus = 10;
  if (targetTalkMinutes && slides.length > 0) {
    const ratio = estimatedTalkMinutes / targetTalkMinutes;
    if (ratio >= 0.7 && ratio <= 1.35) pacingBonus = 16;
    else if (ratio >= 0.5 && ratio <= 1.6) pacingBonus = 11;
    else pacingBonus = 5;
  }
  const coherenceScore = Math.max(
    40,
    Math.min(
      100,
      Math.round(
        52 +
          notesRatio * 22 +
          (hasOpeningCover ? 5 : 0) +
          (hasClosingSummary ? 5 : 0) +
          pacingBonus,
      ),
    ),
  );

  const score = Math.max(
    40,
    Math.min(100, Math.round(contentScore * 0.4 + designScore * 0.35 + coherenceScore * 0.25)),
  );

  return {
    score,
    contentScore,
    designScore,
    coherenceScore,
    estimatedTalkMinutes,
    targetTalkMinutes,
    slideGeometries,
    issues: issues.slice(0, 28),
    assertionHeadlineRatio: Number(assertionHeadlineRatio.toFixed(2)),
    layoutDiversityPassed,
    scannabilityPassed,
    figureCoverageCount,
    citationCoverageRatio: Number(citationCoverageRatio.toFixed(2)),
    autoPolishNotes,
  };
}

/**
 * Automated post-generation visual/layout quality audit & auto-polish loop.
 */
export function auditAndPolishSlideDeck(deck: PrismSlideDeck): {
  deck: PrismSlideDeck;
  report: SlideDesignQualityReport;
} {
  const autoPolishNotes: string[] = [];
  const validFigureIds = new Set(deck.figures.map((f) => f.id));

  const polishedSlides: SlideItem[] = deck.slides.map((raw, idx) => {
    const slide: SlideItem = { ...raw };

    if (slide.figureRefId && !validFigureIds.has(slide.figureRefId)) {
      slide.figureRefId = undefined;
      if (slide.layout === "split-figure" || slide.layout === "figure-full") {
        slide.layout = slide.leftColumnBullets?.length ? "two-column" : "bullets";
        autoPolishNotes.push(`Slide ${idx + 1}: switched missing figure slide to ${slide.layout}.`);
      }
    }

    if (slide.bullets && slide.bullets.length > 0) {
      const origLen = slide.bullets.length;
      const trimmed = slide.bullets
        .map((b) => trimBulletForScannability(b, 160))
        .filter(Boolean)
        .slice(0, 5);
      if (origLen > 5) {
        const overflow = slide.bullets.slice(5).join(" ");
        slide.speakerNotes = [slide.speakerNotes, `Additional details: ${overflow}`]
          .filter(Boolean)
          .join("\n\n");
        autoPolishNotes.push(
          `Slide ${idx + 1}: moved ${origLen - 5} overflow bullet(s) into Speaker Notes to preserve whitespace.`,
        );
      }
      slide.bullets = trimmed;
    }

    if (slide.leftColumnBullets) {
      slide.leftColumnBullets = slide.leftColumnBullets
        .map((b) => trimBulletForScannability(b, 130))
        .filter(Boolean)
        .slice(0, 4);
    }
    if (slide.rightColumnBullets) {
      slide.rightColumnBullets = slide.rightColumnBullets
        .map((b) => trimBulletForScannability(b, 130))
        .filter(Boolean)
        .slice(0, 4);
    }

    const maxMetrics = slide.layout === "metrics" ? 4 : 3;
    if (slide.metrics && slide.metrics.length > maxMetrics) {
      slide.metrics = slide.metrics.slice(0, maxMetrics);
    }

    if (slide.timelineSteps && slide.timelineSteps.length > 0) {
      slide.timelineSteps = slide.timelineSteps
        .map((step, sIdx) => ({
          stepLabel: (step.stepLabel || `0${sIdx + 1}`).trim().slice(0, 24),
          title: (step.title || "").trim().slice(0, 64),
          detail: step.detail ? trimBulletForScannability(step.detail, 115) : undefined,
        }))
        .filter((s) => s.title.length > 0)
        .slice(0, 5);
    }

    if (slide.chartData) {
      const categories = slide.chartData.categories
        .map((c) => String(c ?? "").trim().slice(0, 26))
        .filter(Boolean)
        .slice(0, 8);
      const series = slide.chartData.series
        .map((s) => ({
          name: String(s.name ?? "Series").trim().slice(0, 28) || "Series",
          values: categories.map((_, cIdx) => {
            const n = Number(s.values[cIdx]);
            return Number.isFinite(n) ? Number(n.toFixed(3)) : 0;
          }),
          highlight: Boolean(s.highlight),
        }))
        .filter((s) => s.values.length > 0)
        .slice(0, 4);
      if (categories.length > 0 && series.length > 0) {
        const ct = slide.chartData.chartType;
        slide.chartData = {
          chartType: ct === "horizontal-bar" || ct === "line" ? ct : "bar",
          title: slide.chartData.title?.trim().slice(0, 80) || undefined,
          yAxisLabel: slide.chartData.yAxisLabel?.trim().slice(0, 40) || undefined,
          unit: slide.chartData.unit?.trim().slice(0, 12) || undefined,
          categories,
          series,
          caption: slide.chartData.caption?.trim().slice(0, 140) || undefined,
        };
      } else {
        slide.chartData = undefined;
      }
    }

    if (slide.tableData) {
      const headers = slide.tableData.headers.slice(0, 6);
      const rows = slide.tableData.rows.slice(0, 6).map((r) =>
        headers.map((_, cIdx) => (r[cIdx] ?? "—").slice(0, 64)),
      );
      slide.tableData = {
        ...slide.tableData,
        headers,
        rows,
        highlightRowIndex:
          typeof slide.tableData.highlightRowIndex === "number" &&
          slide.tableData.highlightRowIndex >= 0 &&
          slide.tableData.highlightRowIndex < rows.length
            ? slide.tableData.highlightRowIndex
            : undefined,
      };
    }

    if (slide.layout === "equation" && !slide.equationLatex?.trim()) {
      slide.layout = "bullets";
    }
    if (slide.layout === "table" && (!slide.tableData || slide.tableData.headers.length === 0)) {
      slide.layout = "bullets";
    }
    if (slide.layout === "chart" && !slide.chartData) {
      slide.layout = slide.tableData ? "table" : "bullets";
    }
    if (slide.layout === "timeline" && (!slide.timelineSteps || slide.timelineSteps.length < 2)) {
      if (slide.bullets && slide.bullets.length >= 2) {
        slide.timelineSteps = slide.bullets.slice(0, 4).map((b, sIdx) => {
          const split = b.split(/[:—–-]\s+/);
          const hasSplit = split.length >= 2 && (split[0]?.length ?? 0) <= 44;
          return {
            stepLabel: `0${sIdx + 1}`,
            title: (hasSplit ? split[0]! : b).replace(/\*\*/g, "").slice(0, 56),
            detail: hasSplit ? split.slice(1).join(": ").slice(0, 110) : undefined,
          };
        });
      } else {
        slide.layout = "bullets";
      }
    }
    if (slide.layout === "metrics" && (!slide.metrics || slide.metrics.length === 0)) {
      slide.layout = "bullets";
    }

    return slide;
  });

  // Break consecutive duplicate `bullets` layouts into balanced `two-column`
  for (let i = 1; i < polishedSlides.length; i += 1) {
    const prev = polishedSlides[i - 1]!;
    const curr = polishedSlides[i]!;
    if (
      prev.layout === "bullets" &&
      curr.layout === "bullets" &&
      (curr.bullets?.length ?? 0) >= 4
    ) {
      const mid = Math.ceil(curr.bullets!.length / 2);
      curr.layout = "two-column";
      curr.leftColumnTitle = curr.leftColumnTitle || "Key Mechanisms";
      curr.leftColumnBullets = curr.bullets!.slice(0, mid);
      curr.rightColumnTitle = curr.rightColumnTitle || "Implications & Details";
      curr.rightColumnBullets = curr.bullets!.slice(mid);
      autoPolishNotes.push(
        `Slide ${i + 1}: rebalanced consecutive bullet list into a two-column visual grid for layout diversity.`,
      );
    }
  }

  const report = computeSlideQualityReport(polishedSlides, autoPolishNotes, deck.preset);

  return {
    deck: {
      ...deck,
      slides: polishedSlides,
      qualityReport: report,
    },
    report,
  };
}
