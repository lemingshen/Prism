/**
 * Pure TypeScript core engine for Epic 25 — Paper-to-Slides & Journal Club Studio (`/slides`).
 *
 * Responsibilities:
 * - Locate `Figure N` / `Table N` captions in extracted PDF page text with smart crop heuristics (`FR-25.2`)
 * - Assemble state-of-the-art Assertion-Evidence + Anthropic `pptx` skill generation & single-slide
 *   regeneration prompts (`FR-25.1`, `FR-25.4`)
 * - Parse structured slide deck JSON resiliently, ground citations against real PDF pages via
 *   Prism's 4-pass matcher, and run the automated visual/layout quality audit loop
 * - Export cleanly offline to compilable LaTeX Beamer (`.tex` & `.zip` bundle with `figures/` + `.bib`)
 *   and Marp / Reveal.js Markdown (`.md`) (`FR-25.3`)
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import { buildZipArchive, type ZipEntryInput } from "./extraction";
import { matchQuoteToTextSpans, type TextLayerSpan } from "./pdfHighlightMatch";
import {
  auditAndPolishSlideDeck,
  auditSlideGeometry,
  computeSlideQualityReport,
  estimateSlideSpeakingSeconds,
  resolveEffectiveSlideTheme,
  SLIDE_AUDIENCE_TONES,
  SLIDE_LAYOUT_ORDER,
  SLIDE_PRESETS,
  SLIDE_THEME_ORDER,
  SLIDE_THEMES,
  SLIDE_VISUAL_DENSITIES,
  STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT,
} from "./slideDesignSkill";
import { resolveApiStyle, resolveModelCapabilities } from "./providers/catalog";
import type {
  CitationAnchor,
  LlmChatMessage,
  LlmMessagePart,
  PrismSlideDeck,
  ProviderProfile,
  ReasoningEffort,
  SlideAudienceTone,
  SlideBlueprintItem,
  SlideChartData,
  SlideCropBox,
  SlideDeckAgentActionSummary,
  SlideDeckPlan,
  SlideDeckPreset,
  SlideEvidenceEntry,
  SlideFigureCandidate,
  SlideItem,
  SlideLayoutKind,
  SlideMetricHighlight,
  SlideSourcePaperMeta,
  SlideTableData,
  SlideThemeId,
  SlideTimelineStep,
  SlideVisualDensity,
} from "./types";
import { createUuid } from "./uiHelpers";
import { normalizeExtractedLatex, parseResilientJsonObject } from "./xrayLens";

export interface SlidePaperPagesInput {
  meta: SlideSourcePaperMeta;
  pages: Array<{
    pageNumber: number;
    pageIndex: number;
    sectionTitle?: string;
    text: string;
  }>;
}

const VALID_LAYOUTS = new Set<SlideLayoutKind>(SLIDE_LAYOUT_ORDER);

const FIGURE_CAPTION_RE =
  /^\s*(?:(Figure|Fig\.?|Table|Tab\.?)\s*([A-Z]?\d+(?:\.\d+)?[a-z]?)|(图|圖|表|図|그림|표)\s*([A-Z]?\d+(?:\.\d+)?[a-z]?))\s*[:.\-–—]\s*(.{6,260})/i;

/**
 * Generates a clean Better-BibTeX-style citekey (`vaswani2017attention`) when no explicit
 * Better BibTeX citekey is stored on the Zotero item.
 */
export function buildFallbackCitekey(
  authorsSummary?: string,
  year?: string,
  title?: string,
  fallbackKey = "paper",
): string {
  const firstAuthor = (authorsSummary ?? "")
    .replace(/\bet\s+al\.?/gi, "")
    .split(/[,;&]/)[0]
    ?.trim()
    .split(/\s+/)
    .pop()
    ?.toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const cleanYear = (year ?? "").match(/\b(19|20)\d{2}\b/)?.[0] ?? "";
  const stopWords = new Set(["the", "a", "an", "of", "for", "on", "in", "to", "with", "via", "towards", "using"]);
  const titleWord = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .find((w) => w.length >= 3 && !stopWords.has(w));
  const combined = `${firstAuthor || "ref"}${cleanYear}${titleWord || ""}`.replace(/[^a-zA-Z0-9_-]/g, "");
  return combined.length >= 4 ? combined : fallbackKey.replace(/[^a-zA-Z0-9_-]/g, "") || "paper1";
}

/**
 * Scans extracted PDF text pages across 1–5 source papers to locate `Figure N` and `Table N`
 * captions and estimate clean normalized `[0..1]` default crop regions (`FR-25.2`).
 */
export function detectFigureAndTableCandidatesFromPages(
  papers: readonly SlidePaperPagesInput[],
  maxCandidates = 12,
): SlideFigureCandidate[] {
  const out: SlideFigureCandidate[] = [];
  const seen = new Set<string>();

  for (const paper of papers) {
    for (const page of paper.pages) {
      const lines = page.text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) continue;

      for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
        const line = lines[lineIdx]!;
        const match = line.match(FIGURE_CAPTION_RE);
        if (!match) continue;

        const rawKind = (match[1] ?? match[3] ?? "Figure").trim();
        const num = (match[2] ?? match[4] ?? "").trim();
        const isTable = /^(?:table|tab\.?|表|표)$/i.test(rawKind);
        const normLabel = `${isTable ? "Table" : "Figure"} ${num}`;
        const dedupKey = `${paper.meta.itemKey}:${normLabel.toLowerCase()}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        // Combine caption line with immediate continuation line if short
        let captionText = (match[5] ?? "").trim();
        if (captionText.length < 95 && lineIdx + 1 < lines.length) {
          const nextLine = lines[lineIdx + 1]!;
          if (!FIGURE_CAPTION_RE.test(nextLine) && nextLine.length <= 140) {
            captionText = `${captionText} ${nextLine}`.trim();
          }
        }
        captionText = captionText.replace(/\s+/g, " ").slice(0, 220);

        // Estimate smart normalized crop box based on vertical line position on the page:
        // Academic figures almost always sit ABOVE their caption; tables usually sit BELOW their caption.
        const relY = lines.length > 1 ? lineIdx / (lines.length - 1) : 0.5;
        let cropBox: SlideCropBox;
        if (isTable) {
          const top = Math.max(0.04, Math.min(0.54, relY - 0.04));
          const height = Math.min(0.5, 0.96 - top);
          cropBox = { x: 0.04, y: Number(top.toFixed(3)), w: 0.92, h: Number(Math.max(0.32, height).toFixed(3)) };
        } else {
          // Figure sits above caption line
          const bottom = Math.max(0.38, Math.min(0.95, relY + 0.08));
          const top = Math.max(0.04, bottom - 0.52);
          cropBox = {
            x: 0.04,
            y: Number(top.toFixed(3)),
            w: 0.92,
            h: Number(Math.max(0.34, bottom - top).toFixed(3)),
          };
        }

        out.push({
          id: `fig-${paper.meta.itemKey.slice(0, 6)}-${isTable ? "t" : "f"}${num.replace(/[^a-zA-Z0-9]/g, "")}-p${page.pageNumber}`,
          itemKey: paper.meta.itemKey,
          attachmentKey: paper.meta.attachmentKey,
          paperTitle: paper.meta.title,
          pageNumber: page.pageNumber,
          label: normLabel,
          caption: captionText,
          source: "auto-caption",
          cropBox,
        });

        if (out.length >= maxCandidates) {
          return out;
        }
      }
    }
  }

  return out;
}

function buildPaperContextForSlides(
  papers: readonly SlidePaperPagesInput[],
  maxTotalChars = 48_000,
): string {
  if (papers.length === 0) return "";
  const perPaperBudget = Math.max(5_000, Math.floor(maxTotalChars / papers.length));
  const sections: string[] = [];

  for (const p of papers) {
    const header = [
      `### Paper: "${p.meta.title}"`,
      `itemKey: ${p.meta.itemKey} | citekey: ${p.meta.citekey}${p.meta.authorsSummary ? ` | authors: ${p.meta.authorsSummary}` : ""}${p.meta.year ? ` | year: ${p.meta.year}` : ""}`,
    ].join("\n");

    let used = header.length + 2;
    const pageBlocks: string[] = [];
    for (const page of p.pages) {
      const clean = page.text.replace(/\r\n?/g, "\n").trim();
      if (!clean) continue;
      const pHead = `[Page ${page.pageNumber}${page.sectionTitle ? ` — ${page.sectionTitle}` : ""}]\n`;
      const avail = perPaperBudget - used - pHead.length - 2;
      if (avail < 250) break;
      const slice = clean.length <= avail ? clean : `${clean.slice(0, avail - 1).trimEnd()}…`;
      pageBlocks.push(`${pHead}${slice}`);
      used += pHead.length + slice.length + 2;
    }

    sections.push(`${header}\n\n${pageBlocks.join("\n\n")}`);
  }

  return sections.join("\n\n---\n\n");
}

/**
 * Resolves the highest appropriate reasoning effort and vision capability for Slides Studio
 * multi-pass agentic planning, execution, and self-critique (`preferred`: `"high"` for Deep
 * Studio Agent, `"medium"` for Fast Draft). Never throttles capable models down to `"low"`.
 */
export function resolveSlidesReasoningCapabilities(
  profile: ProviderProfile,
  preferred: ReasoningEffort = "high",
): { reasoningEffort?: ReasoningEffort; supportsVision: boolean } {
  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  const caps = resolveModelCapabilities(
    profile.category,
    apiStyle,
    profile.model,
    profile.reasoningEffortsOverride,
    profile.baseUrl,
    profile.capabilitiesOverride,
  );
  if (preferred === "off") {
    return {
      reasoningEffort: caps.reasoningEfforts?.includes("off") ? "off" : undefined,
      supportsVision: Boolean(caps.supportsVision),
    };
  }
  const supported = (caps.reasoningEfforts ?? []).filter(
    (e): e is Exclude<ReasoningEffort, "off"> => e !== "off",
  );
  let reasoningEffort: ReasoningEffort | undefined;
  if (supported.includes(preferred)) {
    reasoningEffort = preferred;
  } else {
    const order: Array<Exclude<ReasoningEffort, "off">> =
      preferred === "max"
        ? ["max", "high", "medium", "low"]
        : preferred === "high"
          ? ["high", "max", "medium", "low"]
          : preferred === "low"
            ? ["low", "medium", "high"]
            : ["medium", "high", "low"];
    reasoningEffort = order.find((e) => supported.includes(e));
  }
  return { reasoningEffort, supportsVision: Boolean(caps.supportsVision) };
}

/**
 * Converts up to `maxImages` cropped PDF figures into multimodal `ContentPart[]` blocks so
 * Vision-capable models can inspect the actual charts/diagrams during planning and critique.
 */
export function buildSlideFigureVisualParts(
  figures: readonly SlideFigureCandidate[],
  maxImages = 6,
  maxBase64CharsPerImage = 600_000,
): { parts: LlmMessagePart[]; inspectedCount: number } {
  const parts: LlmMessagePart[] = [];
  let inspectedCount = 0;
  for (const fig of figures) {
    if (inspectedCount >= maxImages) break;
    if (!fig.dataUrl) continue;
    const match = fig.dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match?.[1] || !match[2]) continue;
    if (match[2].length > maxBase64CharsPerImage) continue;
    const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
    parts.push({
      type: "text",
      text: `[Visual Exhibit id="${fig.id}" | ${fig.label}, p. ${fig.pageNumber}] ${fig.caption}`,
    });
    parts.push({
      type: "image",
      mimeType,
      dataBase64: match[2],
    });
    inspectedCount += 1;
  }
  return { parts, inspectedCount };
}

interface SharedSlideDeckPromptInput {
  papers: readonly SlidePaperPagesInput[];
  figures: readonly SlideFigureCandidate[];
  preset: SlideDeckPreset;
  theme: SlideThemeId;
  customAccentHex?: string;
  audienceTone?: SlideAudienceTone;
  visualDensity?: SlideVisualDensity;
  targetLanguage?: string;
  customInstructions?: string;
  seedContextSummary?: string;
  attachFigureImages?: boolean;
}

/**
 * Builds the deterministic static System + Source Paper prefix shared verbatim across Pass 1
 * (Planning), Pass 2 (Execution), and Pass 3 (Editorial Critique & Revision) so Anthropic,
 * OpenAI, and Gemini prompt caches stay warm across the full multi-pass agentic workflow.
 */
function buildSharedSlidesPrefixMessages(input: SharedSlideDeckPromptInput): {
  messages: LlmChatMessage[];
  visionInspectedFigures: number;
} {
  const presetSpec = SLIDE_PRESETS[input.preset];
  const themeSpec = resolveEffectiveSlideTheme(input.theme, input.customAccentHex);
  const toneSpec = input.audienceTone ? SLIDE_AUDIENCE_TONES[input.audienceTone] : undefined;
  const densitySpec = input.visualDensity ? SLIDE_VISUAL_DENSITIES[input.visualDensity] : undefined;

  const figureCatalog =
    input.figures.length > 0
      ? input.figures
          .map(
            (f) =>
              `- id: "${f.id}" | ${f.label} (p. ${f.pageNumber}, ${f.source}) — ${f.caption}`,
          )
          .join("\n")
      : "(No figure/table crops detected automatically — use native `chart`, `timeline`, `metrics`, `table`, `equation`, and `two-column` layouts for rich visual variety!)";

  const systemLines = [
    "You are Prism's **Paper-to-Slides & Journal Club Studio Agent** — a senior scientific presentation director, data-visualization designer, and peer reviewer.",
    "You work like a disciplined multi-stage agent: extracting a verified quantitative Evidence Ledger, planning a tight narrative storyboard, crafting publication-grade visual slides (including native vector data charts!), and critically refining weak spots rather than dumping boilerplate.",
    "CRITICAL JSON RULE: Whenever a turn asks for JSON, return ONLY a single valid JSON object (no prose outside the JSON) and escape every LaTeX backslash as a double backslash (`\\\\alpha`, `\\\\frac{a}{b}`, `\\\\mathbb{R}`) so `JSON.parse` succeeds cleanly.",
    "",
    STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT,
    "",
    `## Presentation Format Preset: ${presetSpec.name} (${presetSpec.durationLabel})`,
    `Target slide count: **${presetSpec.targetMinSlides} to ${presetSpec.targetMaxSlides} slides**.`,
    `Pacing: ${presetSpec.pacingGuidance}`,
    "Recommended Narrative Arc:",
    ...presetSpec.narrativeArc,
    "",
    `## Visual Theme Context: ${themeSpec.name} — ${themeSpec.tagline}`,
    ...(toneSpec ? [`## Audience & Voice Calibration (${toneSpec.name}): ${toneSpec.promptDirective}`] : []),
    ...(densitySpec ? [`## Visual Density Budget (${densitySpec.name}): ${densitySpec.promptDirective}`] : []),
  ];

  if (input.targetLanguage?.trim() && input.targetLanguage !== "auto") {
    systemLines.push(
      "",
      `Language Rule: Write all slide prose, plans, and critique notes in **${input.targetLanguage.trim()}**. Keep mathematical symbols, proper model names, and verbatim \`quoteSnippet\` strings in the paper's original language so PDF citation jumping works accurately.`,
    );
  }

  const userLines: string[] = [];
  if (input.customInstructions?.trim()) {
    userLines.push(`## Custom User Focus\n${input.customInstructions.trim()}`, "");
  }
  if (input.seedContextSummary?.trim()) {
    userLines.push(
      `## Pre-Extracted Analysis Seed (from Contradiction Radar / Extraction Matrix)\n${input.seedContextSummary.trim().slice(0, 6_000)}`,
      "",
    );
  }
  userLines.push(
    "## Available Cropped PDF Figures & Tables (Reference these exact `id`s in `split-figure` slides!)",
    figureCatalog,
    "",
    "## Source Paper Full-Text Pages",
    buildPaperContextForSlides(input.papers),
  );

  const userParts: LlmMessagePart[] = [
    { type: "text", text: userLines.join("\n"), cacheControl: true },
  ];
  let visionInspectedFigures = 0;
  if (input.attachFigureImages && input.figures.length > 0) {
    const visual = buildSlideFigureVisualParts(input.figures, 6);
    if (visual.inspectedCount > 0) {
      visionInspectedFigures = visual.inspectedCount;
      userParts.push({
        type: "text",
        text: "\n## Visual Inspection of Cropped PDF Figures & Tables\nInspect these actual cropped visuals carefully to judge clarity, axes, diagrams, and which slides each exhibit belongs on:",
      });
      userParts.push(...visual.parts);
    }
  }

  return {
    messages: [
      { role: "system", parts: [{ type: "text", text: systemLines.join("\n"), cacheControl: true }] },
      { role: "user", parts: userParts },
    ],
    visionInspectedFigures,
  };
}

/**
 * Pass 1 (Deep Reasoning & Narrative Storyboard Planning):
 * Synthesizes the paper's core thesis, audience hook, quantitative findings, visual figure
 * mapping, and slide-by-slide Assertion-Evidence blueprint BEFORE drafting final slides.
 */
export function buildSlideDeckPlanningMessages(
  input: SharedSlideDeckPromptInput,
): { messages: LlmChatMessage[]; visionInspectedFigures: number } {
  const presetSpec = SLIDE_PRESETS[input.preset];
  const { messages, visionInspectedFigures } = buildSharedSlidesPrefixMessages(input);

  const planningDirective = [
    "## PASS 1 — DEEP SCIENTIFIC ANALYSIS & STORYBOARD ARCHITECTURE PLAN",
    `Do NOT draft final slide copy yet. Think deeply about how a top-conference speaker or senior journal-club leader would structure a **${presetSpec.name}** (${presetSpec.targetMinSlides}–${presetSpec.targetMaxSlides} slides) from these source materials:`,
    "1. Distill the **central scientific thesis** (1–2 sharp sentences capturing problem, mechanism, and headline empirical proof) and a memorable **audience hook**.",
    "2. Build a verified **Evidence Ledger** (`evidenceLedger`): extract **6–10 concrete, exact quantitative benchmarks, ablation deltas, core equations, baselines, and honest limitations** with exact `[Page N]` provenance — these numbers will ground every chart, KPI card, and table in Pass 2.",
    "3. Plan your **visual exhibit & data-chart strategy**: decide which cropped PDF figures (`figureRefId`) are truly illuminating, AND identify 1–2 quantitative benchmark/ablation comparisons best rendered as native vector **`chart`** slides (`bar`, `horizontal-bar`, or `line`).",
    "4. Design a **slide-by-slide Storyboard Blueprint** (`slideBlueprints`) covering every slide from `1` to `N`:",
    "   - Enforce strict layout rhythm across all 12 layouts (NEVER schedule the same non-figure layout on two consecutive content slides).",
    "   - Plan specific assertion takeaways (NOT passive topic labels) and list exact `sourcePages` so every claim stays grounded.",
    "",
    "Return ONLY a valid JSON object matching this exact schema:",
    "{",
    '  "thesis": "Sharp 1–2 sentence core scientific thesis",',
    '  "audienceHook": "Compelling 1-sentence opening hook for why the audience should care",',
    '  "keyFindings": ["Verified quantitative result or core insight with exact numbers & [Page N]"],',
    '  "evidenceLedger": [{ "claim": "Specific benchmark or mechanism fact", "metricOrDetail": "Exact number, delta, or formula from paper", "pageNumber": 4, "itemKey": "EXACT_ITEM_KEY" }],',
    '  "figureStrategy": "1–2 sentences explaining how you pair cropped figures, native charts, tables, timelines, and equations across the deck",',
    '  "slideBlueprints": [',
    "    {",
    '      "slideNumber": 1,',
    '      "eyebrow": "01 · MOTIVATION (omit on cover title slide)",',
    '      "layout": "title" | "section" | "bullets" | "split-figure" | "figure-full" | "two-column" | "metrics" | "timeline" | "chart" | "table" | "equation" | "summary",',
    '      "assertionGoal": "Specific declarative takeaway this slide will prove",',
    '      "figureRefId": "Optional exact figure id from Available Cropped Figures when layout is split-figure or figure-full",',
    '      "sourcePages": [1, 3],',
    '      "rationale": "Why this layout & placement strengthens the story arc"',
    "    }",
    "  ]",
    "}",
  ].join("\n");

  const firstUser = messages[1]!;
  return {
    messages: [
      messages[0]!,
      {
        role: "user",
        parts: [...firstUser.parts, { type: "text", text: `\n\n${planningDirective}` }],
      },
    ],
    visionInspectedFigures,
  };
}

/**
 * Resiliently parses Pass 1's `SlideDeckPlan` JSON response.
 */
export function parseSlideDeckPlanResponse(
  rawText: string,
  figures: readonly SlideFigureCandidate[],
): SlideDeckPlan | null {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed) return null;

  const thesis = typeof parsed.thesis === "string" ? parsed.thesis.trim().slice(0, 400) : "";
  const audienceHook =
    typeof parsed.audienceHook === "string" ? parsed.audienceHook.trim().slice(0, 300) : "";
  const keyFindings = Array.isArray(parsed.keyFindings)
    ? parsed.keyFindings
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 220))
        .slice(0, 8)
    : [];
  const evidenceLedger: SlideEvidenceEntry[] | undefined = Array.isArray(parsed.evidenceLedger)
    ? parsed.evidenceLedger
        .map((entry): SlideEvidenceEntry | null => {
          if (!entry || typeof entry !== "object") return null;
          const obj = entry as Record<string, unknown>;
          const claim = typeof obj.claim === "string" ? obj.claim.trim() : "";
          if (!claim) return null;
          const pageNum = Number(obj.pageNumber);
          return {
            claim: claim.slice(0, 220),
            metricOrDetail:
              typeof obj.metricOrDetail === "string" && obj.metricOrDetail.trim()
                ? obj.metricOrDetail.trim().slice(0, 140)
                : undefined,
            pageNumber: Number.isFinite(pageNum) && pageNum >= 1 ? Math.round(pageNum) : undefined,
            itemKey:
              typeof obj.itemKey === "string" && obj.itemKey.trim()
                ? obj.itemKey.trim()
                : undefined,
          };
        })
        .filter((e): e is SlideEvidenceEntry => Boolean(e))
        .slice(0, 12)
    : undefined;
  const figureStrategy =
    typeof parsed.figureStrategy === "string" && parsed.figureStrategy.trim()
      ? parsed.figureStrategy.trim().slice(0, 360)
      : undefined;

  const rawBlueprints = Array.isArray(parsed.slideBlueprints) ? parsed.slideBlueprints : [];
  const slideBlueprints: SlideBlueprintItem[] = [];
  for (let i = 0; i < rawBlueprints.length; i += 1) {
    const bp = rawBlueprints[i];
    if (!bp || typeof bp !== "object") continue;
    const obj = bp as Record<string, unknown>;
    const goal =
      typeof obj.assertionGoal === "string" && obj.assertionGoal.trim()
        ? obj.assertionGoal.trim().slice(0, 220)
        : typeof obj.goal === "string" && obj.goal.trim()
          ? obj.goal.trim().slice(0, 220)
          : "";
    if (!goal) continue;
    const rawLayout = typeof obj.layout === "string" ? obj.layout.trim() : "";
    const layout: SlideLayoutKind = VALID_LAYOUTS.has(rawLayout as SlideLayoutKind)
      ? (rawLayout as SlideLayoutKind)
      : i === 0
        ? "title"
        : "bullets";
    const figureRefId = resolveFigureRefId(obj.figureRefId, figures);
    const sourcePages = Array.isArray(obj.sourcePages)
      ? obj.sourcePages
          .map((n) => Number(n))
          .filter((n) => Number.isFinite(n) && n >= 1)
          .map((n) => Math.round(n))
          .slice(0, 6)
      : undefined;
    slideBlueprints.push({
      slideNumber:
        typeof obj.slideNumber === "number" && Number.isFinite(obj.slideNumber)
          ? Math.max(1, Math.round(obj.slideNumber))
          : slideBlueprints.length + 1,
      eyebrow:
        typeof obj.eyebrow === "string" && obj.eyebrow.trim()
          ? obj.eyebrow.trim().slice(0, 48)
          : undefined,
      layout:
        (layout === "split-figure" || layout === "figure-full") && !figureRefId
          ? "bullets"
          : layout,
      assertionGoal: goal,
      figureRefId,
      sourcePages: sourcePages && sourcePages.length > 0 ? sourcePages : undefined,
      rationale:
        typeof obj.rationale === "string" && obj.rationale.trim()
          ? obj.rationale.trim().slice(0, 200)
          : undefined,
    });
  }

  if (!thesis && slideBlueprints.length === 0) return null;
  return {
    thesis: thesis || slideBlueprints[0]?.assertionGoal || "",
    audienceHook,
    keyFindings,
    evidenceLedger: evidenceLedger && evidenceLedger.length > 0 ? evidenceLedger : undefined,
    figureStrategy,
    slideBlueprints,
  };
}

/**
 * Pass 2 (Grounded Craftsmanship Execution):
 * Builds the prompt bundle for generating a full `PrismSlideDeck` using our state-of-the-art
 * presentation craftsmanship rules (`FR-25.1`), optionally guided by Pass 1's `SlideDeckPlan`
 * and sharing the warm static prefix for prompt caching.
 */
export function buildSlideDeckGenerationMessages(
  input: SharedSlideDeckPromptInput & {
    plan?: SlideDeckPlan | null;
    rawPlanNotes?: string;
  },
): LlmChatMessage[] {
  const { messages } = buildSharedSlidesPrefixMessages(input);

  const schemaLines = [
    "## PASS 2 — EXECUTE PUBLICATION-GRADE SLIDE DECK",
    "Execute the full presentation deck with extraordinary clarity, quantitative rigor, visual restraint, and rich spoken speaker notes.",
    ...(input.plan
      ? [
          "",
          "## Approved Narrative & Storyboard Plan (Execute every slide faithfully)",
          JSON.stringify(input.plan, null, 2),
        ]
      : input.rawPlanNotes?.trim()
        ? ["", "## Narrative Planning Notes", input.rawPlanNotes.trim().slice(0, 4_000)]
        : []),
    "",
    "## Required JSON Schema (Return ONLY this single valid JSON object)",
    "{",
    '  "title": "Compelling deck title (concise, <= 12 words)",',
    '  "subtitle": "Crisp 1-line subtitle stating core contribution or critical focus",',
    '  "authorsLine": "Authors / Lab / Venue line for cover slide",',
    '  "venueYear": "e.g., NeurIPS 2025 or Journal Club Briefing",',
    '  "slides": [',
    "    {",
    '      "layout": "title" | "section" | "bullets" | "split-figure" | "figure-full" | "two-column" | "metrics" | "timeline" | "chart" | "table" | "equation" | "summary",',
    '      "eyebrow": "Tracked section label e.g. 02 · CORE METHOD (omit on cover title slide)",',
    '      "title": "Full-sentence declarative assertion stating this slide takeaway (8–15 words; short 2–6 word act heading on section divider)",',
    '      "subtitle": "Optional concise sub-headline (especially on title, section, or summary slides)",',
    '      "bullets": ["**Bold lead-in:** concise point <= 18 words (3–4 bullets max)"],',
    '      "leftColumnTitle": "For two-column layout: left card heading",',
    '      "leftColumnBullets": ["Concise left item 1", "Concise left item 2"],',
    '      "rightColumnTitle": "For two-column layout: right card heading",',
    '      "rightColumnBullets": ["Concise right item 1", "Concise right item 2"],',
    '      "metrics": [{ "value": "+4.8%", "label": "F1 vs. SOTA", "emphasis": "positive" }],',
    '      "timelineSteps": [{ "stepLabel": "01", "title": "Stage Title", "detail": "Concise 1-line mechanism (for timeline layout, 3–5 stages)" }],',
    '      "chartData": { "chartType": "bar" | "horizontal-bar" | "line", "title": "Chart heading", "yAxisLabel": "BLEU", "unit": "%", "categories": ["Model A", "Model B", "Ours"], "series": [{ "name": "WMT14 En-De", "values": [24.6, 26.4, 28.4], "highlight": true }], "caption": "Verified values from Table 2 (p. 8)" },',
    '      "equationLatex": "Clean standalone KaTeX LaTeX WITHOUT outer $$ (for equation layout)",',
    '      "equationCaption": "1-sentence intuitive reading of the equation",',
    '      "tableData": { "headers": ["Method", "Metric A", "Metric B"], "rows": [["Baseline", "81.2", "42ms"], ["Ours", "86.0", "19ms"]], "highlightRowIndex": 1, "caption": "Main benchmark (Table 2)" },',
    '      "figureRefId": "Exact id from Available Cropped Figures below (for split-figure or figure-full layout)",',
    '      "figureCaptionOverride": "Short clean display caption for the cropped figure",',
    '      "takeawayCallout": "Optional punchy 1-line bottom insight strip",',
    '      "speakerNotes": "2–4 natural spoken sentences for the presenter, including smooth transition & anticipated Q&A detail.",',
    '      "citations": [{ "itemKey": "EXACT_ITEM_KEY", "pageNumber": 4, "quoteSnippet": "Exact 8-22 word verbatim quote from [Page 4]" }]',
    "    }",
    "  ]",
    "}",
  ];

  // Keep static prefix in messages[0] + messages[1] unchanged so prompt caches hit on Pass 2!
  return [
    messages[0]!,
    messages[1]!,
    {
      role: "assistant",
      parts: [
        {
          type: "text",
          text: input.plan
            ? `Storyboard plan ready: ${input.plan.thesis} (${input.plan.slideBlueprints.length} slides planned).`
            : "Source papers and visual figures reviewed. Ready to execute the presentation deck.",
        },
      ],
    },
    {
      role: "user",
      parts: [{ type: "text", text: schemaLines.join("\n") }],
    },
  ];
}

/**
 * Pass 3 (Agentic Editorial Self-Critique & Surgical Revision):
 * Reviews the drafted deck against the paper, storyboard plan, and visual/editorial audit metrics,
 * returning surgical upgrades for any weak slides without bloating output tokens.
 */
export function buildSlideDeckCritiqueMessages(
  input: SharedSlideDeckPromptInput & {
    draftDeck: PrismSlideDeck;
    plan?: SlideDeckPlan | null;
  },
): LlmChatMessage[] {
  const { messages } = buildSharedSlidesPrefixMessages(input);
  const preReport = computeSlideQualityReport(input.draftDeck.slides, [], input.preset);

  // Strip base64 image data from deck serialization so the critic inspects pure structure cleanly
  const compactSlides = input.draftDeck.slides.map((s, idx) => {
    const geom = preReport.slideGeometries?.[idx] ?? auditSlideGeometry(s, idx);
    return {
      slideIndex: idx,
      visualFillPct: Math.round(geom.fillRatio * 100),
      geometryStatus: geom.status,
      headlineLines: geom.headlineLines,
      layout: s.layout,
      eyebrow: s.eyebrow,
      title: s.title,
      subtitle: s.subtitle,
      bullets: s.bullets,
      leftColumnTitle: s.leftColumnTitle,
      leftColumnBullets: s.leftColumnBullets,
      rightColumnTitle: s.rightColumnTitle,
      rightColumnBullets: s.rightColumnBullets,
      metrics: s.metrics,
      timelineSteps: s.timelineSteps,
      chartData: s.chartData,
      equationLatex: s.equationLatex,
      equationCaption: s.equationCaption,
      tableData: s.tableData,
      figureRefId: s.figureRefId,
      figureCaptionOverride: s.figureCaptionOverride,
      takeawayCallout: s.takeawayCallout,
      speakerNotes: s.speakerNotes,
      citations: s.citations.map((c) => ({
        itemKey: c.itemKey,
        pageNumber: c.pageNumber,
        quoteSnippet: c.quoteSnippet,
      })),
    };
  });

  const unusedFigures = input.figures.filter(
    (f) => !input.draftDeck.slides.some((s) => s.figureRefId === f.id),
  );

  const critiquePrompt = [
    "## PASS 3 — SENIOR EDITORIAL CRITIQUE & SURGICAL REVISION",
    "Critically audit the drafted deck below like a NeurIPS/Nature presentation coach and peer reviewer. Be genuinely demanding — look for concrete flaws:",
    "1. **Weak or passive headlines:** Rewrite any vague/topic headline into a crisp 8–15 word declarative assertion with the concrete takeaway or metric.",
    "2. **Bullet density & readability:** Split or tighten any wordy bullets (> 18 words) or dense lists (> 4 bullets); upgrade text-heavy quantitative slides into `table` or hero `metrics`.",
    "3. **Visual & layout rhythm:** Fix any consecutive identical non-figure layouts; if high-value cropped figures went unused, incorporate the strongest one(s) cleanly.",
    "4. **Scientific rigor & provenance:** Verify every number, equation, baseline, and limitation against `[Page N]` in the paper; add missing verbatim `citations` (`itemKey`, `pageNumber`, `quoteSnippet`).",
    "5. **Presenter readiness:** Upgrade thin or robotic `speakerNotes` into natural spoken delivery + smooth transition + 1 sharp anticipated Q&A detail.",
    "",
    `## Automated Pre-Audit Diagnostics (PPTEval)`,
    `- Overall: ${preReport.score}/100 (Content ${preReport.contentScore ?? preReport.score} · Design ${preReport.designScore ?? preReport.score} · Coherence ${preReport.coherenceScore ?? preReport.score}) | Est. Talk: ${preReport.estimatedTalkMinutes ?? "?"} min (target ${preReport.targetTalkMinutes ?? "?"} min) | Assertion headlines: ${Math.round(preReport.assertionHeadlineRatio * 100)}% | Figures placed: ${preReport.figureCoverageCount}/${input.figures.length} | Citations: ${Math.round(preReport.citationCoverageRatio * 100)}%`,
    ...(preReport.issues && preReport.issues.length > 0
      ? [
          `- Flagged slide issues to fix: ${preReport.issues
            .slice(0, 6)
            .map((iss) => iss.message)
            .join(" | ")}`,
        ]
      : []),
    unusedFigures.length > 0
      ? `- Unused cropped figures available: ${unusedFigures.map((f) => `${f.id} (${f.label}, p. ${f.pageNumber})`).join(", ")}`
      : "- All available cropped figures have been reviewed.",
    ...(input.plan
      ? ["", "## Original Storyboard Plan Thesis", input.plan.thesis]
      : []),
    "",
    "## Drafted Deck to Review",
    JSON.stringify(
      {
        title: input.draftDeck.title,
        subtitle: input.draftDeck.subtitle,
        slides: compactSlides,
      },
      null,
      2,
    ),
    "",
    "Return ONLY a single valid JSON object matching this exact schema (include in `revisedSlides` ONLY the slides you are meaningfully upgrading — typically 2–6 slides, or `[]` if every slide is already publication-grade):",
    "{",
    '  "critiqueSummary": "Concise 1–2 sentence executive assessment of the draft and what you elevated",',
    '  "strengths": ["2–3 concrete strengths of the deck"],',
    '  "improvementsMade": ["Concrete bullet listing each meaningful upgrade you applied"],',
    '  "revisedTitle": "Optional sharper deck title (omit if current title is already strong)",',
    '  "revisedSubtitle": "Optional sharper subtitle (omit if current subtitle is already strong)",',
    '  "revisedSlides": [',
    "    {",
    '      "slideIndex": 2,',
    '      "reason": "Why this slide was upgraded",',
    '      "slide": { /* full SlideItem JSON with layout, eyebrow, title, bullets/columns/table/equation/figureRefId, metrics, takeawayCallout, speakerNotes, citations */ }',
    "    }",
    "  ]",
    "}",
  ].join("\n");

  return [
    messages[0]!,
    messages[1]!,
    {
      role: "assistant",
      parts: [
        {
          type: "text",
          text: `Drafted ${input.draftDeck.slides.length} slides for "${input.draftDeck.title}". Ready for critical editorial audit and targeted upgrades.`,
        },
      ],
    },
    {
      role: "user",
      parts: [{ type: "text", text: critiquePrompt }],
    },
  ];
}

export interface AppliedSlideCritiqueResult {
  deck: PrismSlideDeck;
  critiqueSummary?: string;
  strengths: string[];
  improvementsMade: string[];
  revisedSlideNumbers: number[];
}

/**
 * Resiliently merges Pass 3's surgical slide upgrades into `baseDeck`, re-grounding all citations
 * against real PDF pages and running the final deterministic visual/layout quality audit.
 */
export function applySlideDeckCritiqueResponse(
  baseDeck: PrismSlideDeck,
  rawCritiqueText: string,
  papers: readonly SlidePaperPagesInput[],
): AppliedSlideCritiqueResult {
  const parsed = parseResilientJsonObject(rawCritiqueText);
  if (!parsed) {
    return {
      deck: baseDeck,
      strengths: [],
      improvementsMade: [],
      revisedSlideNumbers: [],
    };
  }

  const critiqueSummary =
    typeof parsed.critiqueSummary === "string" && parsed.critiqueSummary.trim()
      ? parsed.critiqueSummary.trim().slice(0, 420)
      : undefined;
  const strengths = Array.isArray(parsed.strengths)
    ? parsed.strengths
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 200))
        .slice(0, 5)
    : [];
  const improvementsMade = Array.isArray(parsed.improvementsMade)
    ? parsed.improvementsMade
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 220))
        .slice(0, 8)
    : [];

  const nextSlides = [...baseDeck.slides];
  const revisedSlideNumbers: number[] = [];
  const spanCache = new Map<string, TextLayerSpan[]>();

  const rawRevisions = Array.isArray(parsed.revisedSlides) ? parsed.revisedSlides : [];
  for (const rev of rawRevisions) {
    if (!rev || typeof rev !== "object") continue;
    const rec = rev as Record<string, unknown>;
    const idx = typeof rec.slideIndex === "number" ? Math.round(rec.slideIndex) : -1;
    if (idx < 0 || idx >= nextSlides.length) continue;
    const rawSlide = rec.slide;
    if (!rawSlide || typeof rawSlide !== "object") continue;

    const normalized = normalizeSlideItem(
      rawSlide as Record<string, unknown>,
      idx,
      baseDeck.figures,
      papers,
      spanCache,
    );
    if (!normalized) continue;
    // Preserve stable slide ID and keep existing citations if revised slide omitted them
    const prevSlide = nextSlides[idx]!;
    nextSlides[idx] = {
      ...normalized,
      id: prevSlide.id,
      citations: normalized.citations.length > 0 ? normalized.citations : prevSlide.citations,
    };
    const slideNum = idx + 1;
    if (!revisedSlideNumbers.includes(slideNum)) {
      revisedSlideNumbers.push(slideNum);
    }
  }
  revisedSlideNumbers.sort((a, b) => a - b);

  const revisedTitle =
    typeof parsed.revisedTitle === "string" && parsed.revisedTitle.trim()
      ? parsed.revisedTitle.trim().slice(0, 140)
      : baseDeck.title;
  const revisedSubtitle =
    typeof parsed.revisedSubtitle === "string" && parsed.revisedSubtitle.trim()
      ? parsed.revisedSubtitle.trim().slice(0, 220)
      : baseDeck.subtitle;

  const updatedDeck: PrismSlideDeck = {
    ...baseDeck,
    title: revisedTitle,
    subtitle: revisedSubtitle,
    slides: nextSlides,
    updatedAt: Date.now(),
  };

  const { deck: polishedDeck } = auditAndPolishSlideDeck(updatedDeck);
  return {
    deck: polishedDeck,
    critiqueSummary,
    strengths,
    improvementsMade,
    revisedSlideNumbers,
  };
}

/**
 * Builds messages for regenerating a SINGLE slide cleanly inside Prism Slides Studio (`FR-25.4`),
 * carrying the deck's original Narrative Thesis & Storyboard Plan plus optional visual figure preview.
 */
export function buildSingleSlideRegenerateMessages(input: {
  deck: PrismSlideDeck;
  slideIndex: number;
  instruction: string;
  papers: readonly SlidePaperPagesInput[];
  attachFigureImage?: boolean;
}): LlmChatMessage[] {
  const targetSlide = input.deck.slides[input.slideIndex]!;
  const outline = input.deck.slides
    .map((s, i) => `${i + 1}. [${s.layout}] ${s.title}${i === input.slideIndex ? "  <-- TARGET SLIDE" : ""}`)
    .join("\n");
  const figuresList =
    input.deck.figures.length > 0
      ? input.deck.figures.map((f) => `- id: "${f.id}" | ${f.label} (p. ${f.pageNumber}): ${f.caption}`).join("\n")
      : "(No figures)";
  const plan = input.deck.agentTrace?.plan;
  const matchingBlueprint = plan?.slideBlueprints.find(
    (bp) => bp.slideNumber === input.slideIndex + 1,
  );

  const systemPrompt = [
    "You are refining ONE slide inside Prism Slides Studio with senior editorial care.",
    "Return ONLY a single valid JSON object for the updated `SlideItem` (same schema: `layout`, `eyebrow`, `title`, `subtitle`, `bullets`, `leftColumnTitle`, `leftColumnBullets`, `rightColumnTitle`, `rightColumnBullets`, `metrics`, `timelineSteps`, `equationLatex`, `equationCaption`, `tableData`, `figureRefId`, `figureCaptionOverride`, `takeawayCallout`, `speakerNotes`, `citations`).",
    "Escape LaTeX backslashes as double backslashes (`\\\\`).",
    "",
    STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT,
    input.deck.targetLanguage && input.deck.targetLanguage !== "auto"
      ? `\nKeep slide prose in **${input.deck.targetLanguage}** (verbatim \`quoteSnippet\` in original paper language).`
      : "",
  ].join("\n");

  const userLines = [
    `## User Edit Instruction for Slide ${input.slideIndex + 1}`,
    input.instruction.trim(),
    ...(plan?.thesis
      ? [
          "",
          "## Deck Narrative Thesis & Slide Storyboard Context",
          `- Thesis: ${plan.thesis}`,
          ...(matchingBlueprint
            ? [`- Original Slide Goal: ${matchingBlueprint.assertionGoal}`]
            : []),
        ]
      : []),
    "",
    "## Current Slide JSON",
    JSON.stringify(targetSlide, null, 2),
    "",
    "## Full Deck Outline (for narrative continuity & layout diversity)",
    outline,
    "",
    "## Available Cropped Figures",
    figuresList,
    "",
    "## Source Paper Excerpts",
    buildPaperContextForSlides(input.papers, 20_000),
  ];

  const userParts: LlmMessagePart[] = [{ type: "text", text: userLines.join("\n") }];
  if (input.attachFigureImage && targetSlide.figureRefId) {
    const fig = input.deck.figures.find((f) => f.id === targetSlide.figureRefId);
    if (fig) {
      const vis = buildSlideFigureVisualParts([fig], 1);
      if (vis.inspectedCount > 0) {
        userParts.push(...vis.parts);
      }
    }
  }

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: userParts },
  ];
}

function groundSlideCitations(
  rawCitations: unknown,
  papers: readonly SlidePaperPagesInput[],
  spanCache: Map<string, TextLayerSpan[]>,
): CitationAnchor[] {
  if (!Array.isArray(rawCitations)) return [];
  const paperByKey = new Map<string, SlidePaperPagesInput>();
  for (const p of papers) paperByKey.set(p.meta.itemKey, p);
  const defaultPaper = papers[0];

  const out: CitationAnchor[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < rawCitations.length && out.length < 4; i += 1) {
    const raw = rawCitations[i];
    if (!raw || typeof raw !== "object") continue;
    const c = raw as Record<string, unknown>;
    const rawKey =
      typeof c.itemKey === "string"
        ? c.itemKey.trim()
        : typeof c.paperKey === "string"
          ? c.paperKey.trim()
          : "";
    const paper = (rawKey ? paperByKey.get(rawKey) : undefined) ?? defaultPaper;
    if (!paper) continue;

    const rawPage =
      typeof c.pageNumber === "number"
        ? c.pageNumber
        : typeof c.page === "number"
          ? c.page
          : Number.NaN;
    let pageNum = Number.isFinite(rawPage) && rawPage >= 1 ? Math.round(rawPage) : 1;
    const rawQuote =
      typeof c.quoteSnippet === "string"
        ? c.quoteSnippet
        : typeof c.quote === "string"
          ? c.quote
          : "";
    const quote = rawQuote.trim().slice(0, 260);

    // Verify or relocate quote against real PDF pages via Prism's 4-pass matcher
    if (quote.length >= 8 && paper.pages.length > 0) {
      const getSpans = (pg: SlidePaperPagesInput["pages"][number]): TextLayerSpan[] => {
        const ck = `${paper.meta.itemKey}:${pg.pageNumber}`;
        let spans = spanCache.get(ck);
        if (!spans) {
          spans = pg.text
            .split(/\n+/)
            .map((t) => t.trim())
            .filter(Boolean)
            .map((text, index) => ({ index, text }));
          spanCache.set(ck, spans);
        }
        return spans;
      };

      const claimed = paper.pages.find((pg) => pg.pageNumber === pageNum);
      const claimedMatch = claimed ? matchQuoteToTextSpans(quote, getSpans(claimed)) : null;
      if (!claimedMatch || claimedMatch.confidence < 0.55) {
        let bestPg = pageNum;
        let bestConf = 0;
        for (const pg of paper.pages) {
          const m = matchQuoteToTextSpans(quote, getSpans(pg));
          if (m && m.confidence > bestConf && m.confidence >= 0.58) {
            bestConf = m.confidence;
            bestPg = pg.pageNumber;
            if (bestConf >= 0.95) break;
          }
        }
        pageNum = bestPg;
      }
    }

    const dedup = `${paper.meta.itemKey}:${pageNum}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    out.push({
      id: `p${pageNum}`,
      itemKey: paper.meta.itemKey,
      attachmentKey: paper.meta.attachmentKey,
      paperTitle: paper.meta.title,
      authorYear: paper.meta.authorsSummary
        ? paper.meta.year && !paper.meta.authorsSummary.includes(paper.meta.year)
          ? `${paper.meta.authorsSummary} ${paper.meta.year}`
          : paper.meta.authorsSummary
        : paper.meta.year,
      pageNumber: pageNum,
      pageIndex: Math.max(0, pageNum - 1),
      quoteSnippet: quote,
    });
  }

  return out;
}

function resolveFigureRefId(
  rawId: unknown,
  figures: readonly SlideFigureCandidate[],
): string | undefined {
  if (typeof rawId !== "string" || !rawId.trim()) return undefined;
  const clean = rawId.trim();
  if (figures.some((f) => f.id === clean)) return clean;
  const lower = clean.toLowerCase();
  const byLabel = figures.find(
    (f) =>
      f.label.toLowerCase() === lower ||
      lower.includes(f.label.toLowerCase()) ||
      f.id.toLowerCase() === lower,
  );
  return byLabel?.id;
}

function normalizeSlideItem(
  raw: Record<string, unknown>,
  index: number,
  figures: readonly SlideFigureCandidate[],
  papers: readonly SlidePaperPagesInput[],
  spanCache: Map<string, TextLayerSpan[]>,
): SlideItem | null {
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!title) return null;

  const rawLayout = typeof raw.layout === "string" ? raw.layout.trim() : "bullets";
  let layout: SlideLayoutKind = VALID_LAYOUTS.has(rawLayout as SlideLayoutKind)
    ? (rawLayout as SlideLayoutKind)
    : index === 0
      ? "title"
      : "bullets";

  const bullets = Array.isArray(raw.bullets)
    ? raw.bullets
        .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
        .map((b) => b.trim())
    : undefined;

  const leftColumnBullets = Array.isArray(raw.leftColumnBullets)
    ? raw.leftColumnBullets
        .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
        .map((b) => b.trim())
    : undefined;

  const rightColumnBullets = Array.isArray(raw.rightColumnBullets)
    ? raw.rightColumnBullets
        .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
        .map((b) => b.trim())
    : undefined;

  const metrics: SlideMetricHighlight[] | undefined = Array.isArray(raw.metrics)
    ? raw.metrics
        .map((m): SlideMetricHighlight | null => {
          if (!m || typeof m !== "object") return null;
          const obj = m as Record<string, unknown>;
          const val = typeof obj.value === "string" ? obj.value.trim() : String(obj.value ?? "").trim();
          const label = typeof obj.label === "string" ? obj.label.trim() : "";
          if (!val || !label) return null;
          const emph =
            obj.emphasis === "positive" || obj.emphasis === "accent" || obj.emphasis === "neutral"
              ? obj.emphasis
              : "accent";
          return { value: val.slice(0, 28), label: label.slice(0, 64), emphasis: emph };
        })
        .filter((m): m is SlideMetricHighlight => Boolean(m))
        .slice(0, layout === "metrics" ? 4 : 3)
    : undefined;

  const timelineSteps: SlideTimelineStep[] | undefined = Array.isArray(raw.timelineSteps)
    ? raw.timelineSteps
        .map((st, sIdx): SlideTimelineStep | null => {
          if (!st || typeof st !== "object") return null;
          const obj = st as Record<string, unknown>;
          const stTitle = typeof obj.title === "string" ? obj.title.trim() : "";
          if (!stTitle) return null;
          const stepLabel =
            typeof obj.stepLabel === "string" && obj.stepLabel.trim()
              ? obj.stepLabel.trim().slice(0, 24)
              : `0${sIdx + 1}`;
          const detail =
            typeof obj.detail === "string" && obj.detail.trim()
              ? obj.detail.trim().slice(0, 140)
              : undefined;
          return { stepLabel, title: stTitle.slice(0, 72), detail };
        })
        .filter((st): st is SlideTimelineStep => Boolean(st))
        .slice(0, 5)
    : undefined;

  let chartData: SlideChartData | undefined;
  if (raw.chartData && typeof raw.chartData === "object") {
    const cObj = raw.chartData as Record<string, unknown>;
    const categories = Array.isArray(cObj.categories)
      ? cObj.categories.map((c) => String(c ?? "").trim().slice(0, 26)).filter(Boolean).slice(0, 8)
      : [];
    const rawSeries = Array.isArray(cObj.series) ? cObj.series : [];
    const series = rawSeries
      .map((s) => {
        if (!s || typeof s !== "object") return null;
        const sObj = s as Record<string, unknown>;
        const name = typeof sObj.name === "string" && sObj.name.trim() ? sObj.name.trim().slice(0, 28) : "Value";
        const valsRaw = Array.isArray(sObj.values) ? sObj.values : [];
        const values = categories.map((_, cIdx) => {
          const v = Number(valsRaw[cIdx]);
          return Number.isFinite(v) ? Number(v.toFixed(3)) : 0;
        });
        if (values.length === 0) return null;
        return {
          name,
          values,
          highlight: Boolean(sObj.highlight),
        };
      })
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
      .slice(0, 4);

    if (categories.length > 0 && series.length > 0) {
      const ctRaw = typeof cObj.chartType === "string" ? cObj.chartType.trim().toLowerCase() : "bar";
      chartData = {
        chartType:
          ctRaw === "horizontal-bar" || ctRaw === "line" ? ctRaw : "bar",
        title: typeof cObj.title === "string" && cObj.title.trim() ? cObj.title.trim().slice(0, 80) : undefined,
        yAxisLabel:
          typeof cObj.yAxisLabel === "string" && cObj.yAxisLabel.trim()
            ? cObj.yAxisLabel.trim().slice(0, 40)
            : undefined,
        unit: typeof cObj.unit === "string" && cObj.unit.trim() ? cObj.unit.trim().slice(0, 12) : undefined,
        categories,
        series,
        caption:
          typeof cObj.caption === "string" && cObj.caption.trim()
            ? cObj.caption.trim().slice(0, 140)
            : undefined,
      };
    }
  }

  let tableData: SlideTableData | undefined;
  if (raw.tableData && typeof raw.tableData === "object") {
    const tObj = raw.tableData as Record<string, unknown>;
    const headers = Array.isArray(tObj.headers)
      ? tObj.headers.map((h) => String(h ?? "").trim()).filter(Boolean)
      : [];
    const rows = Array.isArray(tObj.rows)
      ? tObj.rows
          .filter((r): r is unknown[] => Array.isArray(r))
          .map((r) => r.map((cell) => String(cell ?? "").trim()))
      : [];
    if (headers.length > 0 && rows.length > 0) {
      tableData = {
        headers,
        rows,
        highlightRowIndex:
          typeof tObj.highlightRowIndex === "number" && Number.isFinite(tObj.highlightRowIndex)
            ? Math.round(tObj.highlightRowIndex)
            : undefined,
        caption: typeof tObj.caption === "string" && tObj.caption.trim() ? tObj.caption.trim() : undefined,
      };
    }
  }

  const rawLatex = typeof raw.equationLatex === "string" ? raw.equationLatex.trim() : "";
  const equationLatex = rawLatex ? normalizeExtractedLatex(rawLatex) : undefined;
  const figureRefId = resolveFigureRefId(raw.figureRefId, figures);

  if (layout === "chart" && !chartData) {
    layout = tableData ? "table" : "bullets";
  }

  if ((layout === "split-figure" || layout === "figure-full") && !figureRefId) {
    layout = leftColumnBullets?.length
      ? "two-column"
      : timelineSteps && timelineSteps.length >= 2
        ? "timeline"
        : chartData
          ? "chart"
          : tableData
            ? "table"
            : "bullets";
  }

  return {
    id:
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id.trim()
        : `slide-${index + 1}-${createUuid().slice(0, 6)}`,
    layout,
    eyebrow: typeof raw.eyebrow === "string" && raw.eyebrow.trim() ? raw.eyebrow.trim().slice(0, 48) : undefined,
    title: title.slice(0, 180),
    subtitle: typeof raw.subtitle === "string" && raw.subtitle.trim() ? raw.subtitle.trim().slice(0, 220) : undefined,
    bullets: bullets && bullets.length > 0 ? bullets : undefined,
    leftColumnTitle:
      typeof raw.leftColumnTitle === "string" && raw.leftColumnTitle.trim()
        ? raw.leftColumnTitle.trim().slice(0, 80)
        : undefined,
    leftColumnBullets: leftColumnBullets && leftColumnBullets.length > 0 ? leftColumnBullets : undefined,
    rightColumnTitle:
      typeof raw.rightColumnTitle === "string" && raw.rightColumnTitle.trim()
        ? raw.rightColumnTitle.trim().slice(0, 80)
        : undefined,
    rightColumnBullets: rightColumnBullets && rightColumnBullets.length > 0 ? rightColumnBullets : undefined,
    metrics: metrics && metrics.length > 0 ? metrics : undefined,
    timelineSteps: timelineSteps && timelineSteps.length > 0 ? timelineSteps : undefined,
    chartData,
    equationLatex,
    equationCaption:
      typeof raw.equationCaption === "string" && raw.equationCaption.trim()
        ? raw.equationCaption.trim().slice(0, 240)
        : undefined,
    tableData,
    figureRefId,
    figureCaptionOverride:
      typeof raw.figureCaptionOverride === "string" && raw.figureCaptionOverride.trim()
        ? raw.figureCaptionOverride.trim().slice(0, 180)
        : undefined,
    takeawayCallout:
      typeof raw.takeawayCallout === "string" && raw.takeawayCallout.trim()
        ? raw.takeawayCallout.trim().slice(0, 200)
        : undefined,
    speakerNotes:
      typeof raw.speakerNotes === "string" && raw.speakerNotes.trim()
        ? raw.speakerNotes.trim().slice(0, 1600)
        : "",
    citations: groundSlideCitations(raw.citations, papers, spanCache),
  };
}

/**
 * Parses the LLM's structured JSON deck response, grounds all citations against the real PDF pages,
 * links cropped figures cleanly, and runs the automated visual/layout quality audit loop.
 */
export function parseSlideDeckResponse(
  rawText: string,
  options: {
    papers: readonly SlidePaperPagesInput[];
    figures: readonly SlideFigureCandidate[];
    preset: SlideDeckPreset;
    theme: SlideThemeId;
    customAccentHex?: string;
    audienceTone?: SlideAudienceTone;
    visualDensity?: SlideVisualDensity;
    targetLanguage?: string;
    model?: string;
    providerName?: string;
  },
): PrismSlideDeck | null {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed || !Array.isArray(parsed.slides) || parsed.slides.length === 0) {
    return null;
  }

  const spanCache = new Map<string, TextLayerSpan[]>();
  const slides: SlideItem[] = [];
  for (let i = 0; i < parsed.slides.length; i += 1) {
    const rawSlide = parsed.slides[i];
    if (!rawSlide || typeof rawSlide !== "object") continue;
    const item = normalizeSlideItem(
      rawSlide as Record<string, unknown>,
      slides.length,
      options.figures,
      options.papers,
      spanCache,
    );
    if (item) slides.push(item);
  }

  if (slides.length === 0) return null;

  const firstPaper = options.papers[0]?.meta;
  const now = Date.now();
  const baseDeck: PrismSlideDeck = {
    id: `deck-${createUuid().slice(0, 10)}`,
    title:
      (typeof parsed.title === "string" && parsed.title.trim()) ||
      slides[0]?.title ||
      firstPaper?.title ||
      "Research Presentation",
    subtitle:
      typeof parsed.subtitle === "string" && parsed.subtitle.trim()
        ? parsed.subtitle.trim()
        : slides[0]?.subtitle,
    authorsLine:
      (typeof parsed.authorsLine === "string" && parsed.authorsLine.trim()) ||
      options.papers
        .map((p) => p.meta.authorsSummary)
        .filter(Boolean)
        .join(" · ") ||
      undefined,
    venueYear:
      (typeof parsed.venueYear === "string" && parsed.venueYear.trim()) ||
      (firstPaper?.venue
        ? firstPaper.year && !firstPaper.venue.includes(firstPaper.year)
          ? `${firstPaper.venue} ${firstPaper.year}`
          : firstPaper.venue
        : firstPaper?.year) ||
      undefined,
    preset: options.preset,
    theme: options.theme,
    customAccentHex: options.customAccentHex,
    audienceTone: options.audienceTone,
    visualDensity: options.visualDensity,
    targetLanguage: options.targetLanguage,
    sourcePaperKeys: options.papers.map((p) => p.meta.itemKey),
    sourcePapers: options.papers.map((p) => p.meta),
    slides,
    figures: [...options.figures],
    model: options.model,
    providerName: options.providerName,
    createdAt: now,
    updatedAt: now,
  };

  return auditAndPolishSlideDeck(baseDeck).deck;
}

/**
 * Parses a single regenerated slide response and preserves its original ID cleanly.
 */
export function parseSingleSlideResponse(
  rawText: string,
  options: {
    originalSlide: SlideItem;
    slideIndex: number;
    figures: readonly SlideFigureCandidate[];
    papers: readonly SlidePaperPagesInput[];
  },
): SlideItem | null {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed) return null;
  const spanCache = new Map<string, TextLayerSpan[]>();
  const normalized = normalizeSlideItem(
    parsed,
    options.slideIndex,
    options.figures,
    options.papers,
    spanCache,
  );
  if (!normalized) return null;
  return {
    ...normalized,
    id: options.originalSlide.id,
  };
}

// ── Multi-Turn Deck Studio Agent (Interactive Chat & Multi-Slide Editing) ────

export interface SlideDeckAgentChatPromptInput {
  deck: PrismSlideDeck;
  activeSlideIndex: number;
  message: string;
  history: ReadonlyArray<{ role: "user" | "assistant"; text: string }>;
  papers: readonly SlidePaperPagesInput[];
  attachFigureImages?: boolean;
}

/**
 * Builds cache-warm multi-turn chat messages for the interactive Deck Studio Agent.
 *
 * `messages[0]` (system) and `messages[1]` (static paper context + cropped figure catalog/images)
 * stay byte-identical across turns on the same deck so provider prompt caches stay warm while the
 * agent reasons over the live deck JSON snapshot and the user's conversational requests.
 */
export function buildSlideDeckAgentChatMessages(
  input: SlideDeckAgentChatPromptInput,
): { messages: LlmChatMessage[]; visionInspectedFigures: number } {
  const themeSpec = SLIDE_THEMES[input.deck.theme] ?? SLIDE_THEMES["academic-clean"];
  const presetSpec = SLIDE_PRESETS[input.deck.preset] ?? SLIDE_PRESETS["conference-talk-15m"];

  const figureCatalog =
    input.deck.figures.length > 0
      ? input.deck.figures
          .map(
            (f) =>
              `- id: "${f.id}" | ${f.label} (p. ${f.pageNumber}, ${f.source}) — ${f.caption}`,
          )
          .join("\n")
      : "(No cropped PDF figures currently extracted.)";

  const systemLines = [
    "You are Prism's **Deck Studio Agent** — an expert scientific presentation director, visual slide designer, and critical peer reviewer embedded directly inside Slides Studio.",
    "You converse with the researcher to inspect, critique, restructure, add, reorder, delete, or refine slides across the entire deck — grounded strictly in the attached source paper(s).",
    "",
    STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT,
    "",
    `## Presentation Format Context: ${presetSpec.name} (${presetSpec.durationLabel})`,
    `Active Theme: ${themeSpec.name} (${input.deck.theme}). Valid theme IDs: ${SLIDE_THEME_ORDER.map((id) => `"${id}"`).join(", ")}.`,
    `Valid Layouts: ${SLIDE_LAYOUT_ORDER.map((l) => `"${l}"`).join(", ")}.`,
    "",
    "## Autonomous Research & Figure-Cropping Tools (Optional Multi-Step Execution)",
    "Before applying final slide edits, you may FIRST call real host tools if you need to:",
    "1. Read exact verbatim text of specific PDF pages not fully visible (e.g., appendices, late benchmark tables):",
    '   `{ "tool": "inspect_pdf_pages", "itemKey": "PAPER_ITEM_KEY", "pages": [8, 9] }`',
    "2. Automatically detect & tightly crop real figures/tables on ANY PDF page so they get added to `deck.figures` and you can embed them via `figureRefId`:",
    '   `{ "tool": "detect_figures_on_page", "itemKey": "PAPER_ITEM_KEY", "pageNumber": 7 }`',
    "3. Visually inspect a rendered high-res PDF page image (for complex plots, diagrams, or dense equations):",
    '   `{ "tool": "render_page_for_vision", "itemKey": "PAPER_ITEM_KEY", "pageNumber": 8 }`',
    'To call tools, return ONLY `{ "toolCalls": [ ...up to 3 tool call objects... ], "thought": "brief reason" }` with NO `operations` yet. After the host executes them and returns the real text/cropped figure IDs/images, emit your final JSON with `reply` + `operations`!',
    "",
    "## Response Contract (STRICT JSON)",
    "Always return ONLY a single valid JSON object (no text outside the JSON, no markdown code fence needed). Escape every LaTeX backslash as a double backslash (`\\\\frac`, `\\\\sum`, `\\\\alpha`) so JSON.parse succeeds.",
    "Final Edit Schema:",
    "{",
    '  "reply": "Clear, concise Markdown explanation of what you changed (or your direct answer if the user asked a question without requesting edits).",',
    '  "focusSlideIndex": 0, // optional 0-based index of the primary slide to focus in the stage after edits',
    '  "operations": [',
    '    // Include ONLY the operations needed. Use [] if the user asked a pure question / feedback request.',
    '    // 1) Update an existing slide (supply full updated fields for that slide; preserve citations & accurate PDF quotes):',
    '    { "type": "update_slide", "slideIndex": 2, "slideId": "optional-id", "reason": "Short summary", "slide": { "layout": "...", "eyebrow": "...", "title": "...", "subtitle": "...", "bullets": [...], "leftColumnTitle": "...", "leftColumnBullets": [...], "rightColumnTitle": "...", "rightColumnBullets": [...], "metrics": [...], "timelineSteps": [{ "stepLabel": "01", "title": "...", "detail": "..." }], "chartData": { "chartType": "bar" | "horizontal-bar" | "line", "title": "...", "yAxisLabel": "...", "unit": "%", "categories": [...], "series": [{ "name": "...", "values": [1, 2], "highlight": true }], "caption": "..." }, "equationLatex": "...", "equationCaption": "...", "tableData": { "headers": [...], "rows": [[...]], "highlightRowIndex": 0, "caption": "..." }, "figureRefId": "fig-id", "figureCaptionOverride": "...", "takeawayCallout": "...", "speakerNotes": "...", "citations": [{ "paperKey": "...", "page": 3, "quote": "verbatim quote" }] } },',
    '    // 2) Insert a new slide at 0-based insertAtIndex (omit to append at end; combine update_slide + add_slide to split dense overflowing slides!):',
    '    { "type": "add_slide", "insertAtIndex": 3, "reason": "Short summary", "slide": { ...complete slide object... } },',
    '    // 3) Delete a slide (never delete the final remaining slide):',
    '    { "type": "delete_slide", "slideIndex": 4, "slideId": "optional-id", "reason": "Short summary" },',
    '    // 4) Reorder a slide from fromIndex to toIndex:',
    '    { "type": "move_slide", "fromIndex": 5, "toIndex": 2, "slideId": "optional-id", "reason": "Short summary" },',
    '    // 5) Update deck metadata, visual theme, or custom accent hex (6-digit hex without #, or "" to reset):',
    '    { "type": "update_deck_meta", "title": "...", "subtitle": "...", "authorsLine": "...", "venueYear": "...", "theme": "nature-editorial", "customAccentHex": "1D4ED8", "reason": "Short summary" }',
    "  ]",
    "}",
    "",
    "Rules:",
    "- When the user says 'this slide' or 'current slide', operate on the `Active Slide` indicated in their message.",
    "- When asked to make deck-wide edits (e.g. shorten all bullets, strengthen all headlines, tighten speaker notes), emit one `update_slide` per affected slide.",
    "- Ground every quantitative claim and citation in the Source Paper text. Never invent numbers.",
    "- Keep `reply` helpful, transparent, and concise — explain what changed and why (use Markdown bullets when summarizing multi-slide adjustments).",
  ];

  if (input.deck.targetLanguage?.trim() && input.deck.targetLanguage !== "auto") {
    systemLines.push(
      `Language Rule: Write slide content in **${input.deck.targetLanguage.trim()}** unless the user explicitly asks to switch language. Respond to the user in the language they wrote their message in. Keep verbatim \`quote\` strings in the paper's original language.`,
    );
  }

  // Static cache-warm paper + figure prefix
  const staticLines = [
    "## Available Cropped PDF Figures & Tables (Reference these exact `id`s in `split-figure` slides)",
    figureCatalog,
    "",
    "## Source Paper Full-Text Pages",
    buildPaperContextForSlides(input.papers, 42_000),
  ];

  const staticParts: LlmMessagePart[] = [
    { type: "text", text: staticLines.join("\n"), cacheControl: true },
  ];

  let visionInspectedFigures = 0;
  if (input.attachFigureImages && input.deck.figures.length > 0) {
    // Keep deterministic figure order across turns so provider prompt caches stay warm
    const visual = buildSlideFigureVisualParts(input.deck.figures, 4);
    if (visual.inspectedCount > 0) {
      visionInspectedFigures = visual.inspectedCount;
      staticParts.push({
        type: "text",
        text: "\n## Visual Preview of Cropped PDF Figures",
      });
      staticParts.push(...visual.parts);
    }
  }

  const messages: LlmChatMessage[] = [
    { role: "system", parts: [{ type: "text", text: systemLines.join("\n"), cacheControl: true }] },
    { role: "user", parts: staticParts },
    {
      role: "assistant",
      parts: [
        {
          type: "text",
          text: "Understood. I have read the source paper(s) and available figures and am ready to inspect or edit the slide deck.",
        },
      ],
    },
  ];

  // Replay recent conversation history (up to 12 prior turns)
  const trimmedHistory = input.history
    .filter((m) => m.text.trim().length > 0)
    .slice(-12);
  for (const turn of trimmedHistory) {
    messages.push({
      role: turn.role,
      parts: [{ type: "text", text: turn.text.slice(0, 3_000) }],
    });
  }

  // Compact snapshot of current deck (strip base64 image dataUrls to keep context crisp)
  const safeActiveIdx = Math.max(0, Math.min(input.deck.slides.length - 1, input.activeSlideIndex));
  const activeSlide = input.deck.slides[safeActiveIdx];
  const liveReport = computeSlideQualityReport(input.deck.slides, [], input.deck.preset);
  const deckSnapshot = {
    title: input.deck.title,
    subtitle: input.deck.subtitle,
    authorsLine: input.deck.authorsLine,
    venueYear: input.deck.venueYear,
    theme: input.deck.theme,
    customAccentHex: input.deck.customAccentHex,
    preset: input.deck.preset,
    qualityScore: liveReport.score,
    contentScore: liveReport.contentScore,
    designScore: liveReport.designScore,
    coherenceScore: liveReport.coherenceScore,
    estimatedTalkMinutes: liveReport.estimatedTalkMinutes,
    targetTalkMinutes: liveReport.targetTalkMinutes,
    sourcePapers: input.deck.sourcePapers.map((p) => ({
      itemKey: p.itemKey,
      title: p.title,
      totalPages: p.totalPages,
    })),
    flaggedIssues: (liveReport.issues ?? []).slice(0, 10).map((iss) => iss.message),
    narrativeThesis: input.deck.agentTrace?.plan?.thesis,
    slides: input.deck.slides.map((s, idx) => {
      const geom = liveReport.slideGeometries?.[idx] ?? auditSlideGeometry(s, idx);
      return {
        slideIndex: idx,
        slideNumber: idx + 1,
        id: s.id,
        visualFillPct: Math.round(geom.fillRatio * 100),
        geometryStatus: geom.status,
        layout: s.layout,
        eyebrow: s.eyebrow,
        title: s.title,
        subtitle: s.subtitle,
        bullets: s.bullets,
        leftColumnTitle: s.leftColumnTitle,
        leftColumnBullets: s.leftColumnBullets,
        rightColumnTitle: s.rightColumnTitle,
        rightColumnBullets: s.rightColumnBullets,
        metrics: s.metrics,
        timelineSteps: s.timelineSteps,
        chartData: s.chartData,
        equationLatex: s.equationLatex,
        equationCaption: s.equationCaption,
        tableData: s.tableData,
        figureRefId: s.figureRefId,
        figureCaptionOverride: s.figureCaptionOverride,
        takeawayCallout: s.takeawayCallout,
        speakerNotes: s.speakerNotes,
        citations: s.citations.map((c) => ({
          paperKey: c.itemKey,
          page: c.pageNumber,
          quote: c.quoteSnippet,
        })),
      };
    }),
  };

  const turnLines = [
    `## Live Deck State (${input.deck.slides.length} slides)`,
    activeSlide
      ? `**Active Slide currently open in user's stage:** Slide ${safeActiveIdx + 1} (slideIndex=${safeActiveIdx}, id="${activeSlide.id}", layout="${activeSlide.layout}", title="${activeSlide.title}")`
      : "No active slide selected.",
    "",
    "```json",
    JSON.stringify(deckSnapshot),
    "```",
    "",
    "## User Request",
    input.message.trim(),
  ];

  messages.push({
    role: "user",
    parts: [{ type: "text", text: turnLines.join("\n") }],
  });

  return { messages, visionInspectedFigures };
}

export interface ParsedSlideAgentToolCall {
  tool: "inspect_pdf_pages" | "detect_figures_on_page" | "render_page_for_vision";
  itemKey: string;
  pages?: number[];
  pageNumber?: number;
}

/**
 * Extracts optional autonomous host tool calls from an intermediate Deck Studio Agent turn.
 * Returns an empty array when the model emitted final `operations` / `reply` instead.
 */
export function parseSlideDeckAgentToolCalls(
  rawText: string,
  defaultItemKey?: string,
): ParsedSlideAgentToolCall[] {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed || !Array.isArray(parsed.toolCalls) || parsed.toolCalls.length === 0) {
    return [];
  }
  // If the model already included final operations alongside toolCalls, execute edits directly
  if (Array.isArray(parsed.operations) && parsed.operations.length > 0) {
    return [];
  }
  const out: ParsedSlideAgentToolCall[] = [];
  for (const raw of parsed.toolCalls.slice(0, 3)) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const tool = typeof obj.tool === "string" ? obj.tool.trim() : "";
    const itemKey =
      (typeof obj.itemKey === "string" && obj.itemKey.trim()) || defaultItemKey || "";
    if (!itemKey) continue;
    if (tool === "inspect_pdf_pages") {
      const pages = Array.isArray(obj.pages)
        ? obj.pages
            .map((p) => Math.min(80, Math.round(Number(p))))
            .filter((p) => Number.isFinite(p) && p >= 1)
            .slice(0, 5)
        : typeof obj.pageNumber === "number" && obj.pageNumber >= 1
          ? [Math.min(80, Math.round(obj.pageNumber))]
          : [];
      if (pages.length > 0) {
        out.push({ tool: "inspect_pdf_pages", itemKey, pages });
      }
    } else if (tool === "detect_figures_on_page" || tool === "render_page_for_vision") {
      const pn = Math.min(
        80,
        Math.round(Number(obj.pageNumber ?? (Array.isArray(obj.pages) ? obj.pages[0] : 0))),
      );
      if (Number.isFinite(pn) && pn >= 1) {
        out.push({ tool, itemKey, pageNumber: pn });
      }
    }
  }
  return out;
}

export interface SlideDeckAgentApplyResult {
  reply: string;
  deck: PrismSlideDeck;
  actions: SlideDeckAgentActionSummary[];
  focusSlideIndex?: number;
  changed: boolean;
}

/**
 * Parses and atomically applies the Deck Studio Agent's structured JSON operations to a deck:
 * supports updating, adding, deleting, reordering slides, updating deck metadata/theme, or
 * answering pure Q&A without mutating slides. Re-grounds PDF citations and re-audits quality.
 */
export function applySlideDeckAgentResponse(
  deck: PrismSlideDeck,
  rawText: string,
  papers: readonly SlidePaperPagesInput[],
  activeSlideIndex: number,
): SlideDeckAgentApplyResult {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed) {
    const cleanReply = rawText.trim() || "No changes applied.";
    return {
      reply: cleanReply,
      deck,
      actions: [],
      changed: false,
    };
  }

  const reply =
    typeof parsed.reply === "string" && parsed.reply.trim()
      ? parsed.reply.trim()
      : typeof parsed.message === "string" && parsed.message.trim()
        ? parsed.message.trim()
        : "";

  const spanCache = new Map<string, TextLayerSpan[]>();
  let nextSlides: SlideItem[] = deck.slides.map((s) => ({ ...s }));
  const initialIdByIndex = deck.slides.map((s) => s.id);
  const actions: SlideDeckAgentActionSummary[] = [];

  let nextTitle = deck.title;
  let nextSubtitle = deck.subtitle;
  let nextAuthorsLine = deck.authorsLine;
  let nextVenueYear = deck.venueYear;
  let nextTheme: SlideThemeId = deck.theme;
  let nextCustomAccentHex = deck.customAccentHex;
  let firstTouchedSlideId: string | undefined;
  let changed = false;

  const resolveCurrentIndex = (op: Record<string, unknown>): number => {
    if (typeof op.slideId === "string" && op.slideId.trim()) {
      const byId = nextSlides.findIndex((s) => s.id === op.slideId);
      if (byId >= 0) return byId;
    }
    const rawIdx =
      typeof op.slideIndex === "number" && Number.isFinite(op.slideIndex)
        ? Math.round(op.slideIndex)
        : typeof op.slideNumber === "number" && Number.isFinite(op.slideNumber)
          ? Math.round(op.slideNumber) - 1
          : -1;
    if (rawIdx >= 0 && rawIdx < initialIdByIndex.length) {
      const origId = initialIdByIndex[rawIdx];
      const byOrigId = nextSlides.findIndex((s) => s.id === origId);
      if (byOrigId >= 0) return byOrigId;
    }
    if (rawIdx >= 0 && rawIdx < nextSlides.length) return rawIdx;
    return -1;
  };

  const rawOps = Array.isArray(parsed.operations) ? parsed.operations : [];
  for (const rawOp of rawOps) {
    if (!rawOp || typeof rawOp !== "object") continue;
    const op = rawOp as Record<string, unknown>;
    const type = typeof op.type === "string" ? op.type.trim().toLowerCase() : "";
    const reason =
      typeof op.reason === "string" && op.reason.trim() ? op.reason.trim().slice(0, 140) : undefined;

    if (type === "update_slide" && op.slide && typeof op.slide === "object") {
      const idx = resolveCurrentIndex(op);
      if (idx < 0) continue;
      const existing = nextSlides[idx]!;
      const patch = op.slide as Record<string, unknown>;
      // Merge existing fields underneath partial patch so omitted properties survive cleanly
      const mergedRaw: Record<string, unknown> = {
        ...existing,
        ...patch,
        id: existing.id,
        title:
          typeof patch.title === "string" && patch.title.trim() ? patch.title : existing.title,
      };
      // If layout changed explicitly, drop stale mutually-exclusive fields not supplied in the patch
      const nextLayoutRaw =
        typeof patch.layout === "string" ? patch.layout.trim() : existing.layout;
      if (nextLayoutRaw !== existing.layout) {
        if (nextLayoutRaw !== "equation" && !("equationLatex" in patch)) {
          delete mergedRaw.equationLatex;
          delete mergedRaw.equationCaption;
        }
        if (nextLayoutRaw !== "table" && !("tableData" in patch)) {
          delete mergedRaw.tableData;
        }
        if (nextLayoutRaw !== "two-column" && !("leftColumnBullets" in patch)) {
          delete mergedRaw.leftColumnTitle;
          delete mergedRaw.leftColumnBullets;
          delete mergedRaw.rightColumnTitle;
          delete mergedRaw.rightColumnBullets;
        }
        if (
          nextLayoutRaw !== "split-figure" &&
          nextLayoutRaw !== "figure-full" &&
          !("figureRefId" in patch)
        ) {
          delete mergedRaw.figureRefId;
          delete mergedRaw.figureCaptionOverride;
        }
        if (nextLayoutRaw !== "timeline" && !("timelineSteps" in patch)) {
          delete mergedRaw.timelineSteps;
        }
        if (nextLayoutRaw !== "chart" && !("chartData" in patch)) {
          delete mergedRaw.chartData;
        }
      }
      const normalized = normalizeSlideItem(mergedRaw, idx, deck.figures, papers, spanCache);
      if (!normalized) continue;
      const preservedCitations =
        Array.isArray(patch.citations) && normalized.citations.length > 0
          ? normalized.citations
          : existing.citations;
      const finalSlide: SlideItem = {
        ...normalized,
        id: existing.id,
        citations: preservedCitations,
      };
      nextSlides[idx] = finalSlide;
      if (idx === 0 && finalSlide.layout === "title") {
        nextTitle = finalSlide.title;
        if (finalSlide.subtitle) nextSubtitle = finalSlide.subtitle;
      }
      changed = true;
      if (!firstTouchedSlideId) firstTouchedSlideId = finalSlide.id;
      actions.push({
        kind: "updated",
        slideNumber: idx + 1,
        slideId: finalSlide.id,
        label: `Slide ${idx + 1}`,
        reason,
        beforeTitle: existing.title,
        afterTitle: finalSlide.title,
      });
    } else if (type === "add_slide" && op.slide && typeof op.slide === "object") {
      const rawInsert =
        typeof op.insertAtIndex === "number" && Number.isFinite(op.insertAtIndex)
          ? Math.round(op.insertAtIndex)
          : nextSlides.length;
      const insertIdx = Math.max(0, Math.min(nextSlides.length, rawInsert));
      const slideObj = { ...(op.slide as Record<string, unknown>) };
      delete slideObj.id; // Always mint a fresh stable ID for newly added slides
      const normalized = normalizeSlideItem(slideObj, insertIdx, deck.figures, papers, spanCache);
      if (!normalized) continue;
      nextSlides.splice(insertIdx, 0, normalized);
      changed = true;
      if (!firstTouchedSlideId) firstTouchedSlideId = normalized.id;
      actions.push({
        kind: "added",
        slideNumber: insertIdx + 1,
        slideId: normalized.id,
        label: `Slide ${insertIdx + 1}`,
        reason,
      });
    } else if (type === "delete_slide") {
      if (nextSlides.length <= 1) continue; // Keep at least 1 slide
      const idx = resolveCurrentIndex(op);
      if (idx < 0) continue;
      const [removed] = nextSlides.splice(idx, 1);
      if (!removed) continue;
      changed = true;
      actions.push({
        kind: "deleted",
        slideNumber: idx + 1,
        label: `Slide ${idx + 1}`,
        reason,
      });
    } else if (type === "move_slide") {
      const fromIdx =
        typeof op.slideId === "string" && op.slideId.trim()
          ? nextSlides.findIndex((s) => s.id === op.slideId)
          : typeof op.fromIndex === "number" && Number.isFinite(op.fromIndex)
            ? (() => {
                const fi = Math.round(op.fromIndex);
                if (fi >= 0 && fi < initialIdByIndex.length) {
                  const found = nextSlides.findIndex((s) => s.id === initialIdByIndex[fi]);
                  if (found >= 0) return found;
                }
                return fi >= 0 && fi < nextSlides.length ? fi : -1;
              })()
            : -1;
      const rawTo =
        typeof op.toIndex === "number" && Number.isFinite(op.toIndex) ? Math.round(op.toIndex) : -1;
      if (fromIdx < 0 || rawTo < 0 || nextSlides.length < 2) continue;
      const toIdx = Math.max(0, Math.min(nextSlides.length - 1, rawTo));
      if (fromIdx === toIdx) continue;
      const [moved] = nextSlides.splice(fromIdx, 1);
      if (!moved) continue;
      nextSlides.splice(toIdx, 0, moved);
      changed = true;
      if (!firstTouchedSlideId) firstTouchedSlideId = moved.id;
      actions.push({
        kind: "moved",
        slideNumber: toIdx + 1,
        slideId: moved.id,
        label: `Slide ${fromIdx + 1} → ${toIdx + 1}`,
        reason,
      });
    } else if (type === "update_deck_meta") {
      const metaChangedParts: string[] = [];
      if (typeof op.title === "string" && op.title.trim()) {
        nextTitle = op.title.trim().slice(0, 180);
        if (nextSlides[0]?.layout === "title") {
          nextSlides[0] = { ...nextSlides[0]!, title: nextTitle };
        }
        metaChangedParts.push("Title");
      }
      if (typeof op.subtitle === "string") {
        nextSubtitle = op.subtitle.trim().slice(0, 220) || undefined;
        if (nextSlides[0]?.layout === "title") {
          nextSlides[0] = { ...nextSlides[0]!, subtitle: nextSubtitle };
        }
        metaChangedParts.push("Subtitle");
      }
      if (typeof op.authorsLine === "string") {
        nextAuthorsLine = op.authorsLine.trim().slice(0, 220) || undefined;
        metaChangedParts.push("Authors");
      }
      if (typeof op.venueYear === "string") {
        nextVenueYear = op.venueYear.trim().slice(0, 120) || undefined;
        metaChangedParts.push("Venue");
      }
      if (typeof op.theme === "string" && op.theme.trim() in SLIDE_THEMES) {
        nextTheme = op.theme.trim() as SlideThemeId;
        metaChangedParts.push(SLIDE_THEMES[nextTheme].name);
      }
      if (typeof op.customAccentHex === "string") {
        const cleanedHex = op.customAccentHex.replace(/^#/, "").trim().toUpperCase();
        if (!cleanedHex) {
          nextCustomAccentHex = undefined;
          metaChangedParts.push("Default Accent");
        } else if (/^[0-9A-F]{6}$/.test(cleanedHex)) {
          nextCustomAccentHex = cleanedHex;
          metaChangedParts.push(`Accent #${cleanedHex}`);
        }
      }
      if (metaChangedParts.length > 0) {
        changed = true;
        actions.push({
          kind: "meta",
          label: metaChangedParts.join(" · "),
          reason,
        });
      }
    }
  }

  // Fallback: if the agent returned a full replacement `slides` array with no `operations`
  if (actions.length === 0 && Array.isArray(parsed.slides) && parsed.slides.length > 0) {
    const replaced: SlideItem[] = [];
    for (let i = 0; i < parsed.slides.length; i += 1) {
      const rawSlide = parsed.slides[i];
      if (!rawSlide || typeof rawSlide !== "object") continue;
      const normalized = normalizeSlideItem(
        rawSlide as Record<string, unknown>,
        i,
        deck.figures,
        papers,
        spanCache,
      );
      if (normalized) replaced.push(normalized);
    }
    if (replaced.length > 0) {
      nextSlides = replaced;
      changed = true;
      firstTouchedSlideId = replaced[0]!.id;
      actions.push({
        kind: "updated",
        slideNumber: 1,
        slideId: replaced[0]!.id,
        label: `Rebuilt ${replaced.length} slides`,
      });
    }
  }

  // Refresh final slide numbers on action chips after any inserts/deletes/moves
  for (const act of actions) {
    if (act.slideId) {
      const finalIdx = nextSlides.findIndex((s) => s.id === act.slideId);
      if (finalIdx >= 0) {
        act.slideNumber = finalIdx + 1;
        if (act.kind === "updated" || act.kind === "added") {
          act.label = `Slide ${finalIdx + 1}`;
        }
      }
    }
  }

  let focusSlideIndex: number | undefined;
  if (typeof parsed.focusSlideIndex === "number" && Number.isFinite(parsed.focusSlideIndex)) {
    focusSlideIndex = Math.max(0, Math.min(nextSlides.length - 1, Math.round(parsed.focusSlideIndex)));
  } else if (firstTouchedSlideId) {
    const idx = nextSlides.findIndex((s) => s.id === firstTouchedSlideId);
    if (idx >= 0) focusSlideIndex = idx;
  } else if (changed) {
    focusSlideIndex = Math.max(0, Math.min(nextSlides.length - 1, activeSlideIndex));
  }

  let finalDeck: PrismSlideDeck = deck;
  if (changed) {
    const updatedDeck: PrismSlideDeck = {
      ...deck,
      title: nextTitle,
      subtitle: nextSubtitle,
      authorsLine: nextAuthorsLine,
      venueYear: nextVenueYear,
      theme: nextTheme,
      customAccentHex: nextCustomAccentHex,
      slides: nextSlides,
      updatedAt: Date.now(),
    };
    const audited = auditAndPolishSlideDeck(updatedDeck);
    finalDeck = audited.deck;
  }

  const finalReply =
    reply ||
    (actions.length > 0
      ? `Updated the deck (${actions.map((a) => a.label).join(", ")}).`
      : "No slide changes were needed.");

  return {
    reply: finalReply,
    deck: finalDeck,
    actions,
    focusSlideIndex,
    changed,
  };
}

// ── Native Offline Exporters: LaTeX Beamer (.tex / .zip) & Marp (.md) ─────────

const LATEX_ESCAPE_MAP: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "&": "\\&",
  "%": "\\%",
  $: "\\$",
  "#": "\\#",
  _: "\\_",
  "{": "\\{",
  "}": "\\}",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

function escapeLatexText(raw: string): string {
  // Preserve inline $...$ math segments untouched while single-pass escaping prose characters
  // cleanly so inserted braces in `\textbackslash{}` are never double-escaped.
  const segments = raw.split(/(\$[^$\n]+\$)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1 && seg.startsWith("$") && seg.endsWith("$")) {
        return seg;
      }
      return seg
        .replace(/[\\&%$#_{}~^]/g, (ch) => LATEX_ESCAPE_MAP[ch] ?? ch)
        .replace(/\*\*([^*]+)\*\*/g, "\\textbf{$1}")
        .replace(/\*([^*]+)\*/g, "\\textit{$1}");
    })
    .join("");
}

function decodeBase64Bytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function buildUniqueFigurePathMap(
  figures: readonly SlideFigureCandidate[],
): Map<string, { fig: SlideFigureCandidate; path: string }> {
  const map = new Map<string, { fig: SlideFigureCandidate; path: string }>();
  const usedPaths = new Set<string>();
  figures.forEach((fig, idx) => {
    const ext =
      (fig.mimeType ?? "").includes("jpeg") || (fig.dataUrl ?? "").startsWith("data:image/jpeg")
        ? "jpg"
        : "png";
    const slug = fig.label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const base = `figures/${slug || `figure-${idx + 1}`}-p${fig.pageNumber}`;
    let candidate = `${base}.${ext}`;
    let dup = 2;
    while (usedPaths.has(candidate)) {
      candidate = `${base}-${dup}.${ext}`;
      dup += 1;
    }
    usedPaths.add(candidate);
    map.set(fig.id, { fig, path: candidate });
  });
  return map;
}

function formatFigureDisplayCaption(
  fig: SlideFigureCandidate,
  override?: string,
): string {
  const raw = (override ?? "").trim();
  if (raw) {
    if (raw.toLowerCase().startsWith(fig.label.toLowerCase())) {
      return raw;
    }
    return `${fig.label} (p. ${fig.pageNumber}): ${raw}`;
  }
  return `${fig.label} (p. ${fig.pageNumber}): ${fig.caption}`;
}

function formatSlideBeamerCitations(
  slide: SlideItem,
  deck: PrismSlideDeck,
): string {
  const citekeys = new Map<string, string>();
  for (const p of deck.sourcePapers) {
    citekeys.set(p.itemKey, p.citekey);
  }
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const cit of slide.citations) {
    const ck = citekeys.get(cit.itemKey) ?? deck.sourcePapers[0]?.citekey;
    const tag = ck ? `\\cite[p.~${cit.pageNumber}]{${ck}}` : `p.~${cit.pageNumber}`;
    if (!seen.has(tag)) {
      seen.add(tag);
      parts.push(tag);
    }
  }
  return parts.join(" ");
}

/**
 * Generates clean, compilable LaTeX Beamer (`.tex`) source matching the chosen editorial theme,
 * with `booktabs` tables, KaTeX-compatible math, `\cite{citekey}`, `\includegraphics`, and
 * presenter `\note{}` (`FR-25.3`).
 */
export function exportDeckToBeamerTex(
  deck: PrismSlideDeck,
  options?: { includeFigureFiles?: boolean },
): string {
  const theme = resolveEffectiveSlideTheme(deck.theme, deck.customAccentHex);
  const figById = buildUniqueFigurePathMap(deck.figures);
  const coverSlide = deck.slides[0]?.layout === "title" ? deck.slides[0] : undefined;
  const coverTitle = coverSlide?.title || deck.title;
  const coverSubtitle = coverSlide?.subtitle || deck.subtitle;

  const lines: string[] = [
    "% Generated offline by Prism Slides Studio (zotero-prism)",
    "% Compile with pdflatex, xelatex, or lualatex",
    "\\documentclass[aspectratio=169,11pt]{beamer}",
    "\\usepackage[T1]{fontenc}",
    "\\usepackage[utf8]{inputenc}",
    "\\usepackage{amsmath,amssymb,amsfonts}",
    "\\usepackage{booktabs}",
    "\\usepackage{graphicx}",
    "\\usepackage{xcolor}",
    "\\usepackage{hyperref}",
    "",
    `\\definecolor{prismBg}{HTML}{${theme.canvasHex}}`,
    `\\definecolor{prismHeroBg}{HTML}{${theme.heroCanvasHex}}`,
    `\\definecolor{prismInk}{HTML}{${theme.inkHex}}`,
    `\\definecolor{prismHeroInk}{HTML}{${theme.heroInkHex}}`,
    `\\definecolor{prismMuted}{HTML}{${theme.mutedHex}}`,
    `\\definecolor{prismAccent}{HTML}{${theme.accentHex}}`,
    `\\definecolor{prismSoft}{HTML}{${theme.accentSoftHex}}`,
    `\\definecolor{prismHighlight}{HTML}{${theme.highlightHex}}`,
    "",
    "\\usetheme{default}",
    "\\setbeamertemplate{navigation symbols}{}",
    "\\setbeamercolor{background canvas}{bg=prismBg}",
    "\\setbeamercolor{normal text}{fg=prismInk}",
    "\\setbeamercolor{frametitle}{fg=prismInk}",
    "\\setbeamercolor{structure}{fg=prismAccent}",
    "\\setbeamercolor{item}{fg=prismAccent}",
    "\\setbeamerfont{frametitle}{series=\\bfseries,size=\\Large}",
    "\\setbeamertemplate{footline}[frame number]",
    "",
    `\\title{${escapeLatexText(coverTitle)}}`,
    ...(coverSubtitle ? [`\\subtitle{${escapeLatexText(coverSubtitle)}}`] : []),
    ...(deck.authorsLine ? [`\\author{${escapeLatexText(deck.authorsLine)}}`] : []),
    ...(deck.venueYear ? [`\\date{${escapeLatexText(deck.venueYear)}}`] : []),
    "",
    "\\begin{document}",
    "",
  ];

  deck.slides.forEach((slide, idx) => {
    if (slide.layout === "title" && idx === 0) {
      lines.push("{");
      lines.push("\\setbeamercolor{background canvas}{bg=prismHeroBg}");
      lines.push("\\setbeamercolor{normal text}{fg=prismHeroInk}\\usebeamercolor[fg]{normal text}");
      lines.push("\\setbeamercolor{title}{fg=prismHeroInk}");
      lines.push("\\setbeamercolor{subtitle}{fg=prismMuted}");
      lines.push("\\begin{frame}[plain]");
      lines.push("  \\titlepage");
      if (slide.speakerNotes.trim()) {
        lines.push(`  \\note{${escapeLatexText(slide.speakerNotes.trim())}}`);
      }
      lines.push("\\end{frame}");
      lines.push("}", "");
      return;
    }

    if (slide.layout === "section") {
      lines.push("{");
      if (theme.darkHeroSlides) {
        lines.push("\\setbeamercolor{background canvas}{bg=prismHeroBg}");
        lines.push("\\setbeamercolor{normal text}{fg=prismHeroInk}\\usebeamercolor[fg]{normal text}");
      }
      lines.push("\\begin{frame}[plain]");
      lines.push("  \\vfill");
      if (slide.eyebrow) {
        lines.push(`  {\\small\\bfseries\\color{prismAccent} ${escapeLatexText(slide.eyebrow.toUpperCase())}}\\par\\vspace{0.6em}`);
      }
      lines.push(`  {\\Huge\\bfseries ${escapeLatexText(slide.title)}}\\par`);
      if (slide.subtitle) {
        lines.push(`  \\vspace{0.7em}{\\large\\color{prismMuted} ${escapeLatexText(slide.subtitle)}}\\par`);
      }
      lines.push("  \\vfill");
      if (slide.speakerNotes.trim()) {
        lines.push(`  \\note{${escapeLatexText(slide.speakerNotes.trim())}}`);
      }
      lines.push("\\end{frame}");
      lines.push("}", "");
      return;
    }

    lines.push(`\\begin{frame}{${escapeLatexText(slide.title)}}`);
    if (slide.eyebrow) {
      lines.push(`  {\\footnotesize\\bfseries\\color{prismAccent} ${escapeLatexText(slide.eyebrow.toUpperCase())}}\\par\\vspace{0.35em}`);
    }

    // Optional KPI metric strip (for non-metrics layouts; `metrics` layout renders hero KPI cards below)
    if (slide.layout !== "metrics" && slide.metrics && slide.metrics.length > 0) {
      lines.push("  \\begin{columns}[T]");
      const colW = (0.94 / slide.metrics.length).toFixed(2);
      for (const m of slide.metrics) {
        lines.push(`    \\begin{column}{${colW}\\textwidth}`);
        lines.push(
          `      {\\Large\\bfseries\\color{prismAccent} ${escapeLatexText(m.value)}}\\\\ {\\scriptsize\\color{prismMuted} ${escapeLatexText(m.label)}}`,
        );
        lines.push("    \\end{column}");
      }
      lines.push("  \\end{columns}", "  \\vspace{0.5em}");
    }

    if (slide.layout === "figure-full" && slide.figureRefId && figById.has(slide.figureRefId)) {
      const entry = figById.get(slide.figureRefId)!;
      lines.push("  \\begin{center}");
      if (options?.includeFigureFiles !== false) {
        lines.push(
          `    \\includegraphics[width=0.92\\textwidth,height=0.64\\textheight,keepaspectratio]{${entry.path}}`,
        );
      } else {
        lines.push(`    \\fbox{\\parbox{0.88\\linewidth}{\\centering\\vspace{3em}${escapeLatexText(entry.fig.label)} (p.~${entry.fig.pageNumber})\\vspace{3em}}}`);
      }
      const cap = slide.figureCaptionOverride || entry.fig.caption;
      if (cap) {
        lines.push(`    \\par\\vspace{0.3em}{\\scriptsize\\color{prismMuted} ${escapeLatexText(cap)}}`);
      }
      lines.push("  \\end{center}");
    } else if (slide.layout === "timeline" && slide.timelineSteps && slide.timelineSteps.length > 0) {
      lines.push("  \\begin{columns}[T,totalwidth=\\textwidth]");
      const colW = (0.95 / slide.timelineSteps.length).toFixed(2);
      slide.timelineSteps.forEach((step, sIdx) => {
        lines.push(`    \\begin{column}{${colW}\\textwidth}`);
        lines.push(
          `      {\\scriptsize\\bfseries\\color{prismAccent} ${escapeLatexText(step.stepLabel || `0${sIdx + 1}`)}} \\\\`,
        );
        lines.push(`      {\\small\\bfseries ${escapeLatexText(step.title)}}`);
        if (step.detail) {
          lines.push(`      \\par\\vspace{0.25em}{\\scriptsize\\color{prismMuted} ${escapeLatexText(step.detail)}}`);
        }
        lines.push("    \\end{column}");
      });
      lines.push("  \\end{columns}");
      if (slide.bullets && slide.bullets.length > 0) {
        lines.push("  \\vspace{0.6em}\\begin{itemize}");
        for (const b of slide.bullets) lines.push(`    \\item ${escapeLatexText(b)}`);
        lines.push("  \\end{itemize}");
      }
    } else if (
      slide.layout === "chart" &&
      slide.chartData &&
      slide.chartData.categories.length > 0 &&
      slide.chartData.series.length > 0
    ) {
      const cd = slide.chartData;
      const unit = cd.unit ?? "";
      const colSpec = `l${cd.series.map(() => "c").join("")}`;
      if (cd.title) {
        lines.push(`  \\textbf{${escapeLatexText(cd.title)}}${cd.yAxisLabel ? ` {\\scriptsize\\color{prismMuted}(${escapeLatexText(cd.yAxisLabel)})}` : ""}\\par\\vspace{0.35em}`);
      }
      lines.push("  \\centering\\small");
      lines.push(`  \\begin{tabular}{${colSpec}}`);
      lines.push("    \\toprule");
      lines.push(
        `    \\textbf{Category} & ${cd.series.map((s) => `\\textbf{${escapeLatexText(s.name)}}`).join(" & ")} \\\\`,
      );
      lines.push("    \\midrule");
      cd.categories.forEach((cat, cIdx) => {
        const vals = cd.series.map((s) => {
          const formatted = escapeLatexText(`${s.values[cIdx] ?? 0}${unit}`);
          return s.highlight ? `\\textbf{\\color{prismAccent} ${formatted}}` : formatted;
        });
        lines.push(`    ${escapeLatexText(cat)} & ${vals.join(" & ")} \\\\`);
      });
      lines.push("    \\bottomrule");
      lines.push("  \\end{tabular}");
      if (cd.caption) {
        lines.push(`  \\par\\vspace{0.28em}{\\scriptsize\\color{prismMuted} ${escapeLatexText(cd.caption)}}`);
      }
      if (slide.bullets && slide.bullets.length > 0) {
        lines.push("  \\par\\raggedright\\vspace{0.45em}\\begin{itemize}");
        for (const b of slide.bullets) lines.push(`    \\item ${escapeLatexText(b)}`);
        lines.push("  \\end{itemize}");
      }
    } else if (slide.layout === "metrics" && slide.metrics && slide.metrics.length > 0) {
      lines.push("  \\vspace{0.4em}\\begin{columns}[T,totalwidth=\\textwidth]");
      const colW = (0.94 / slide.metrics.length).toFixed(2);
      for (const m of slide.metrics) {
        const colName = m.emphasis === "positive" ? "prismHighlight" : "prismAccent";
        lines.push(`    \\begin{column}{${colW}\\textwidth}`);
        lines.push(`      \\centering{\\Huge\\bfseries\\color{${colName}} ${escapeLatexText(m.value)}}\\\\ \\vspace{0.3em}{\\footnotesize\\color{prismMuted} ${escapeLatexText(m.label)}}`);
        lines.push("    \\end{column}");
      }
      lines.push("  \\end{columns}");
      if (slide.bullets && slide.bullets.length > 0) {
        lines.push("  \\vspace{0.8em}\\begin{itemize}");
        for (const b of slide.bullets) lines.push(`    \\item ${escapeLatexText(b)}`);
        lines.push("  \\end{itemize}");
      }
    } else if (slide.layout === "split-figure" && slide.figureRefId && figById.has(slide.figureRefId)) {
      const entry = figById.get(slide.figureRefId)!;
      lines.push("  \\begin{columns}[T,totalwidth=\\textwidth]");
      lines.push("    \\begin{column}{0.54\\textwidth}");
      if (options?.includeFigureFiles !== false) {
        lines.push(
          `      \\includegraphics[width=\\linewidth,height=0.58\\textheight,keepaspectratio]{${entry.path}}`,
        );
      } else {
        lines.push(`      \\fbox{\\parbox{0.92\\linewidth}{\\centering\\vspace{2em}${escapeLatexText(entry.fig.label)} (p.~${entry.fig.pageNumber})\\vspace{2em}}}`);
      }
      const cap = slide.figureCaptionOverride || entry.fig.caption;
      if (cap) {
        lines.push(`      \\par\\vspace{0.25em}{\\scriptsize\\color{prismMuted} ${escapeLatexText(cap)}}`);
      }
      lines.push("    \\end{column}");
      lines.push("    \\begin{column}{0.43\\textwidth}");
      if (slide.bullets && slide.bullets.length > 0) {
        lines.push("      \\begin{itemize}");
        for (const b of slide.bullets) {
          lines.push(`        \\item ${escapeLatexText(b)}`);
        }
        lines.push("      \\end{itemize}");
      }
      lines.push("    \\end{column}");
      lines.push("  \\end{columns}");
    } else if (slide.layout === "two-column") {
      lines.push("  \\begin{columns}[T,totalwidth=\\textwidth]");
      lines.push("    \\begin{column}{0.47\\textwidth}");
      if (slide.leftColumnTitle) {
        lines.push(`      \\textbf{\\color{prismAccent} ${escapeLatexText(slide.leftColumnTitle)}}\\par\\vspace{0.3em}`);
      }
      if (slide.leftColumnBullets && slide.leftColumnBullets.length > 0) {
        lines.push("      \\begin{itemize}");
        for (const b of slide.leftColumnBullets) lines.push(`        \\item ${escapeLatexText(b)}`);
        lines.push("      \\end{itemize}");
      }
      lines.push("    \\end{column}");
      lines.push("    \\begin{column}{0.47\\textwidth}");
      if (slide.rightColumnTitle) {
        lines.push(`      \\textbf{\\color{prismAccent} ${escapeLatexText(slide.rightColumnTitle)}}\\par\\vspace{0.3em}`);
      }
      if (slide.rightColumnBullets && slide.rightColumnBullets.length > 0) {
        lines.push("      \\begin{itemize}");
        for (const b of slide.rightColumnBullets) lines.push(`        \\item ${escapeLatexText(b)}`);
        lines.push("      \\end{itemize}");
      }
      lines.push("    \\end{column}");
      lines.push("  \\end{columns}");
    } else if (slide.layout === "table" && slide.tableData && slide.tableData.headers.length > 0) {
      const colSpec = slide.tableData.headers.map((_, i) => (i === 0 ? "l" : "c")).join("");
      lines.push("  \\centering\\small");
      lines.push(`  \\begin{tabular}{${colSpec}}`);
      lines.push("    \\toprule");
      lines.push(
        `    ${slide.tableData.headers.map((h) => `\\textbf{${escapeLatexText(h)}}`).join(" & ")} \\\\`,
      );
      lines.push("    \\midrule");
      slide.tableData.rows.forEach((row, rIdx) => {
        const isHi = slide.tableData?.highlightRowIndex === rIdx;
        const formattedCells = slide.tableData!.headers.map((_, cIdx) => {
          const val = escapeLatexText(row[cIdx] ?? "—");
          return isHi ? `\\textbf{\\color{prismAccent} ${val}}` : val;
        });
        lines.push(`    ${formattedCells.join(" & ")} \\\\`);
      });
      lines.push("    \\bottomrule");
      lines.push("  \\end{tabular}");
      if (slide.tableData.caption) {
        lines.push(`  \\par\\vspace{0.35em}{\\scriptsize\\color{prismMuted} ${escapeLatexText(slide.tableData.caption)}}`);
      }
    } else if (slide.layout === "equation" && slide.equationLatex) {
      lines.push("  \\[");
      lines.push(`    ${slide.equationLatex}`);
      lines.push("  \\]");
      if (slide.equationCaption) {
        lines.push(`  \\par\\centering{\\small\\color{prismMuted} ${escapeLatexText(slide.equationCaption)}}\\par\\vspace{0.4em}\\raggedright`);
      }
      if (slide.bullets && slide.bullets.length > 0) {
        lines.push("  \\begin{itemize}");
        for (const b of slide.bullets) lines.push(`    \\item ${escapeLatexText(b)}`);
        lines.push("  \\end{itemize}");
      }
    } else if (slide.bullets && slide.bullets.length > 0) {
      lines.push("  \\begin{itemize}");
      for (const b of slide.bullets) lines.push(`    \\item ${escapeLatexText(b)}`);
      lines.push("  \\end{itemize}");
    }

    if (slide.takeawayCallout) {
      lines.push(
        `  \\vfill\\par{\\footnotesize\\bfseries\\color{prismHighlight} Takeaway:} {\\footnotesize ${escapeLatexText(slide.takeawayCallout)}}`,
      );
    }

    const citeStr = formatSlideBeamerCitations(slide, deck);
    if (citeStr) {
      lines.push(`  \\par\\vspace{0.25em}\\hfill{\\tiny\\color{prismMuted} ${citeStr}}`);
    }
    if (slide.speakerNotes.trim()) {
      lines.push(`  \\note{${escapeLatexText(slide.speakerNotes.trim())}}`);
    }
    lines.push("\\end{frame}", "");
  });

  if (deck.sourcePapers.length > 0) {
    lines.push("\\begin{frame}{References}");
    lines.push("  \\begin{thebibliography}{9}");
    for (const p of deck.sourcePapers) {
      const meta = [p.authorsSummary, p.year ? `(${p.year})` : "", p.title, p.venue]
        .filter(Boolean)
        .join(". ");
      lines.push(`    \\bibitem{${p.citekey}} ${escapeLatexText(meta)}`);
    }
    lines.push("  \\end{thebibliography}");
    lines.push("\\end{frame}", "");
  }

  lines.push("\\end{document}", "");
  return lines.join("\n");
}

/**
 * Exports a ready-to-compile Beamer `.zip` bundle containing `slides.tex`, `references.bib`, and
 * cropped `figures/*.png` assets (`FR-25.3`).
 */
export function exportDeckToBeamerBundleZip(deck: PrismSlideDeck): Uint8Array {
  const entries: ZipEntryInput[] = [];
  const tex = exportDeckToBeamerTex(deck, { includeFigureFiles: true });
  entries.push({ path: "slides.tex", data: tex });

  const sanitizeBibField = (val: string) =>
    val.replace(/[{}]/g, "").replace(/([&%])/g, "\\$1").replace(/\s+/g, " ").trim();
  const bibLines = deck.sourcePapers.map((p) => {
    return [
      `@article{${p.citekey},`,
      `  title = {${sanitizeBibField(p.title)}},`,
      ...(p.authorsSummary ? [`  author = {${sanitizeBibField(p.authorsSummary)}},`] : []),
      ...(p.year ? [`  year = {${p.year}},`] : []),
      ...(p.venue ? [`  journal = {${sanitizeBibField(p.venue)}},`] : []),
      "}",
    ].join("\n");
  });
  entries.push({ path: "references.bib", data: `${bibLines.join("\n\n")}\n` });

  const figMap = buildUniqueFigurePathMap(deck.figures);
  for (const { fig, path } of figMap.values()) {
    if (!fig.dataUrl) continue;
    const match = fig.dataUrl.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,([\s\S]+)$/);
    if (!match?.[1]) continue;
    try {
      const bytes = decodeBase64Bytes(match[1]);
      if (bytes.length > 0) {
        entries.push({ path, data: bytes });
      }
    } catch {
      // Skip malformed figure base64 safely
    }
  }

  return buildZipArchive(entries);
}

/**
 * Exports a `PrismSlideDeck` to clean Marp / Reveal.js Markdown (`.md`) with embedded editorial
 * theme CSS, KaTeX math, tables, cropped figures, citation footers, and speaker notes (`FR-25.3`).
 */
export function exportDeckToMarpMarkdown(
  deck: PrismSlideDeck,
  options?: { embedFiguresAsDataUrls?: boolean },
): string {
  const theme = resolveEffectiveSlideTheme(deck.theme, deck.customAccentHex);
  const figById = buildUniqueFigurePathMap(deck.figures);

  const out: string[] = [
    "---",
    "marp: true",
    "size: 16:9",
    "paginate: true",
    "math: katex",
    `title: "${deck.title.replace(/\r?\n/g, " ").replace(/"/g, '\\"')}"`,
    "style: |",
    "  section {",
    `    background-color: #${theme.canvasHex};`,
    `    color: #${theme.inkHex};`,
    `    font-family: "${theme.bodyFont}", -apple-system, BlinkMacSystemFont, sans-serif;`,
    "    padding: 52px 68px;",
    "    font-size: 24px;",
    "  }",
    `  h1, h2 { color: #${theme.inkHex}; font-family: "${theme.headingFont}", Georgia, serif; letter-spacing: -0.02em; }`,
    `  blockquote { border-left: 4px solid #${theme.accentHex}; background: #${theme.accentSoftHex}; padding: 12px 18px; border-radius: 6px; }`,
    `  table th { background: #${theme.accentSoftHex}; color: #${theme.inkHex}; }`,
    `  footer { color: #${theme.mutedHex}; font-size: 14px; }`,
    "---",
    "",
  ];

  deck.slides.forEach((slide, idx) => {
    if (idx > 0) out.push("", "---", "");

    if (slide.layout === "title" && idx === 0) {
      if (theme.darkHeroSlides) {
        out.push(`<!-- _backgroundColor: #${theme.heroCanvasHex} -->`);
        out.push(`<!-- _color: #${theme.heroInkHex} -->`);
      }
      out.push(`# ${slide.title}`, "");
      if (slide.subtitle || deck.subtitle) {
        out.push(`### ${slide.subtitle || deck.subtitle}`, "");
      }
      const meta = [deck.authorsLine, deck.venueYear].filter(Boolean).join(" · ");
      if (meta) out.push(`*${meta}*`, "");
    } else if (slide.layout === "section") {
      if (theme.darkHeroSlides) {
        out.push(`<!-- _backgroundColor: #${theme.heroCanvasHex} -->`);
        out.push(`<!-- _color: #${theme.heroInkHex} -->`);
      }
      if (slide.eyebrow) {
        out.push(`###### ${slide.eyebrow.toUpperCase()}`, "");
      }
      out.push(`# ${slide.title}`, "");
      if (slide.subtitle) {
        out.push(`### ${slide.subtitle}`, "");
      }
    } else {
      if (slide.eyebrow) {
        out.push(`###### ${slide.eyebrow.toUpperCase()}`, "");
      }
      out.push(`## ${slide.title}`, "");

      if (slide.layout !== "metrics" && slide.metrics && slide.metrics.length > 0) {
        const line = slide.metrics.map((m) => `**${m.value}** (${m.label})`).join("  ·  ");
        out.push(`> ${line}`, "");
      }

      if (slide.layout === "figure-full" && slide.figureRefId && figById.has(slide.figureRefId)) {
        const entry = figById.get(slide.figureRefId)!;
        const imgSrc =
          options?.embedFiguresAsDataUrls && entry.fig.dataUrl ? entry.fig.dataUrl : entry.path;
        out.push(`![h:430 ${entry.fig.label}](${imgSrc})`, "");
        const cap = formatFigureDisplayCaption(entry.fig, slide.figureCaptionOverride);
        if (cap) out.push(`*${cap}*`, "");
      } else if (slide.layout === "timeline" && slide.timelineSteps && slide.timelineSteps.length > 0) {
        slide.timelineSteps.forEach((step, sIdx) => {
          const badge = step.stepLabel || `0${sIdx + 1}`;
          out.push(
            `${sIdx + 1}. **[${badge}] ${step.title}**${step.detail ? ` — ${step.detail}` : ""}`,
          );
        });
        out.push("");
        if (slide.bullets && slide.bullets.length > 0) {
          for (const b of slide.bullets) out.push(`- ${b}`);
          out.push("");
        }
      } else if (
        slide.layout === "chart" &&
        slide.chartData &&
        slide.chartData.categories.length > 0 &&
        slide.chartData.series.length > 0
      ) {
        const cd = slide.chartData;
        const unit = cd.unit ?? "";
        if (cd.title) out.push(`### ${cd.title}${cd.yAxisLabel ? ` (${cd.yAxisLabel})` : ""}`, "");
        out.push(`| Category | ${cd.series.map((s) => s.name).join(" | ")} |`);
        out.push(`| --- | ${cd.series.map(() => "---").join(" | ")} |`);
        cd.categories.forEach((cat, cIdx) => {
          const cells = cd.series.map((s) => {
            const v = `${s.values[cIdx] ?? 0}${unit}`;
            return s.highlight ? `**${v}**` : v;
          });
          out.push(`| ${cat.replace(/\|/g, "\\|")} | ${cells.join(" | ")} |`);
        });
        if (cd.caption) out.push("", `*${cd.caption}*`);
        out.push("");
        if (slide.bullets && slide.bullets.length > 0) {
          for (const b of slide.bullets) out.push(`- ${b}`);
          out.push("");
        }
      } else if (slide.layout === "metrics" && slide.metrics && slide.metrics.length > 0) {
        for (const m of slide.metrics) {
          out.push(`> ### ${m.value} — ${m.label}`);
        }
        out.push("");
        if (slide.bullets && slide.bullets.length > 0) {
          for (const b of slide.bullets) out.push(`- ${b}`);
          out.push("");
        }
      } else if (slide.layout === "split-figure" && slide.figureRefId && figById.has(slide.figureRefId)) {
        const entry = figById.get(slide.figureRefId)!;
        const imgSrc =
          options?.embedFiguresAsDataUrls && entry.fig.dataUrl ? entry.fig.dataUrl : entry.path;
        out.push(`![h:360 ${entry.fig.label}](${imgSrc})`, "");
        const cap = formatFigureDisplayCaption(entry.fig, slide.figureCaptionOverride);
        if (cap) out.push(`*${cap}*`, "");
        if (slide.bullets) {
          for (const b of slide.bullets) out.push(`- ${b}`);
          out.push("");
        }
      } else if (slide.layout === "two-column") {
        if (slide.leftColumnTitle) out.push(`### ${slide.leftColumnTitle}`);
        for (const b of slide.leftColumnBullets ?? []) out.push(`- ${b}`);
        out.push("");
        if (slide.rightColumnTitle) out.push(`### ${slide.rightColumnTitle}`);
        for (const b of slide.rightColumnBullets ?? []) out.push(`- ${b}`);
        out.push("");
      } else if (slide.layout === "table" && slide.tableData && slide.tableData.headers.length > 0) {
        out.push(`| ${slide.tableData.headers.join(" | ")} |`);
        out.push(`| ${slide.tableData.headers.map(() => "---").join(" | ")} |`);
        slide.tableData.rows.forEach((row, rIdx) => {
          const isHi = slide.tableData?.highlightRowIndex === rIdx;
          const cells = slide.tableData!.headers.map((_, cIdx) => {
            const val = (row[cIdx] ?? "—").replace(/\|/g, "\\|");
            return isHi ? `**${val}**` : val;
          });
          out.push(`| ${cells.join(" | ")} |`);
        });
        if (slide.tableData.caption) out.push("", `*${slide.tableData.caption}*`);
        out.push("");
      } else if (slide.layout === "equation" && slide.equationLatex) {
        out.push("$$", slide.equationLatex, "$$", "");
        if (slide.equationCaption) out.push(`*${slide.equationCaption}*`, "");
        for (const b of slide.bullets ?? []) out.push(`- ${b}`);
        out.push("");
      } else if (slide.bullets && slide.bullets.length > 0) {
        for (const b of slide.bullets) out.push(`- ${b}`);
        out.push("");
      }

      if (slide.takeawayCallout) {
        out.push(`> **Takeaway:** ${slide.takeawayCallout}`, "");
      }

      if (slide.citations.length > 0) {
        const footer = slide.citations
          .map((c) => `${c.authorYear || c.paperTitle}, p. ${c.pageNumber}`)
          .join(" · ");
        out.push(`<!-- _footer: "${footer.replace(/"/g, "'")}" -->`);
      }
    }

    if (slide.speakerNotes.trim()) {
      out.push("", "<!--", slide.speakerNotes.trim(), "-->");
    }
  });

  return `${out.join("\n").trim()}\n`;
}

/**
 * Exports a clean, timed Presenter Talk Script (`.md`) with cumulative timecodes,
 * slide headlines, key talking points, and grounded PDF citation cues for rehearsal.
 */
export function exportDeckToSpeakerScriptMarkdown(deck: PrismSlideDeck): string {
  const presetSpec = SLIDE_PRESETS[deck.preset] ?? SLIDE_PRESETS["conference-talk-15m"];
  const fmtClock = (totalSec: number): string => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  let runningSec = 0;
  const totalSec = deck.slides.reduce((acc, s) => acc + estimateSlideSpeakingSeconds(s), 0);
  const lines: string[] = [
    `# Presenter Talk Script: ${deck.title}`,
    "",
    `- **Format:** ${presetSpec.name} (Target: ${presetSpec.targetMinutes} min · Estimated: ${(totalSec / 60).toFixed(1)} min)`,
    ...(deck.authorsLine ? [`- **Authors:** ${deck.authorsLine}`] : []),
    ...(deck.venueYear ? [`- **Venue:** ${deck.venueYear}`] : []),
    `- **Slides:** ${deck.slides.length}`,
    "",
    "---",
    "",
  ];

  deck.slides.forEach((slide, idx) => {
    const durSec = estimateSlideSpeakingSeconds(slide);
    const startClock = fmtClock(runningSec);
    runningSec += durSec;
    const endClock = fmtClock(runningSec);

    lines.push(
      `## Slide ${idx + 1} · [${startClock} – ${endClock}] (~${durSec}s) — ${slide.title}`,
    );
    if (slide.eyebrow) {
      lines.push(`*Section: ${slide.eyebrow} · Layout: ${slide.layout}*`);
    } else {
      lines.push(`*Layout: ${slide.layout}*`);
    }
    lines.push("");

    if (slide.speakerNotes.trim()) {
      lines.push(slide.speakerNotes.trim());
    } else if (slide.bullets && slide.bullets.length > 0) {
      lines.push("*Talking points:*");
      for (const b of slide.bullets) lines.push(`- ${b}`);
    } else {
      lines.push("*(No speaker notes written yet.)*");
    }

    if (slide.takeawayCallout) {
      lines.push("", `> **Key Takeaway:** ${slide.takeawayCallout}`);
    }

    if (slide.citations.length > 0) {
      const refs = slide.citations
        .map((c) => `${c.authorYear || c.paperTitle} (p. ${c.pageNumber})`)
        .join("; ");
      lines.push("", `**References:** ${refs}`);
    }
    lines.push("", "---", "");
  });

  return `${lines.join("\n").trim()}\n`;
}
