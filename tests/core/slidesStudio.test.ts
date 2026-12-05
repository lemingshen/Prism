import { describe, expect, it } from "vitest";
import { getDefaultLibraryActions } from "../../src/core/libraryActions";
import { evaluatePrivacyGuardrail } from "../../src/core/privacyGuard";
import { BUILTIN_RESEARCH_SKILLS } from "../../src/core/skills";
import {
  auditAndPolishSlideDeck,
  auditSlideGeometry,
  computeSlideQualityReport,
  estimateDeckTalkMinutes,
  estimateSlideSpeakingSeconds,
  resolveEffectiveSlideTheme,
  SLIDE_ACCENT_SWATCHES,
  SLIDE_AUDIENCE_TONES,
  SLIDE_LAYOUT_ORDER,
  SLIDE_PRESETS,
  SLIDE_THEME_ORDER,
  SLIDE_THEMES,
  SLIDE_VISUAL_DENSITIES,
  STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT,
} from "../../src/core/slideDesignSkill";
import { exportSlideDeckToPptx } from "../../src/core/slidesPptxExporter";
import {
  applySlideDeckAgentResponse,
  applySlideDeckCritiqueResponse,
  buildFallbackCitekey,
  buildSingleSlideRegenerateMessages,
  buildSlideDeckAgentChatMessages,
  buildSlideDeckCritiqueMessages,
  buildSlideDeckGenerationMessages,
  buildSlideDeckPlanningMessages,
  buildSlideFigureVisualParts,
  detectFigureAndTableCandidatesFromPages,
  exportDeckToBeamerBundleZip,
  exportDeckToBeamerTex,
  exportDeckToMarpMarkdown,
  exportDeckToSpeakerScriptMarkdown,
  parseSingleSlideResponse,
  parseSlideDeckAgentToolCalls,
  parseSlideDeckPlanResponse,
  parseSlideDeckResponse,
  resolveSlidesReasoningCapabilities,
  type SlidePaperPagesInput,
} from "../../src/core/slidesStudio";
import type { PrismSlideDeck, ProviderProfile, SlideFigureCandidate } from "../../src/core/types";

/** Minimal valid 2x2 PNG encoded as a data URL for offline exporter binary verification. */
const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DAwMAAABQABH7A+1gAAAAASUVORK5CYII=";

/** Pure-TS store-mode PKZIP entry extractor (matches `buildZipArchive` output, zero Node imports). */
function readStoreZipEntries(zip: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>();
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder("utf-8");
  let offset = 0;

  while (offset + 30 <= zip.byteLength) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = decoder.decode(zip.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    const data = zip.subarray(dataStart, dataStart + compSize);
    entries.set(name, data);
    offset = dataStart + compSize;
  }
  return entries;
}

function createSamplePapers(): SlidePaperPagesInput[] {
  return [
    {
      meta: {
        itemKey: "PAPER001",
        attachmentKey: "ATT001",
        title: "Attention Is All You Need",
        authorsSummary: "Vaswani et al., 2017",
        year: "2017",
        venue: "NeurIPS 2017",
        citekey: "vaswani2017attention",
        totalPages: 4,
      },
      pages: [
        {
          pageNumber: 1,
          pageIndex: 0,
          text: "Attention Is All You Need. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.",
        },
        {
          pageNumber: 2,
          pageIndex: 1,
          text: "Scaled Dot-Product Attention computes attention weights from queries Q, keys K, and values V.\nFigure 1: The Transformer - model architecture with multi-head self-attention stacks.\nOur encoder and decoder each consist of N = 6 identical layers.",
        },
        {
          pageNumber: 3,
          pageIndex: 2,
          text: "On the WMT 2014 English-to-German translation task, the big Transformer model outperforms the best previously reported models by more than 2.0 BLEU, establishing a new state-of-the-art BLEU score of 28.4.\nTable 1: Maximum path lengths, per-layer complexity and minimum number of sequential operations for different layer types.",
        },
        {
          pageNumber: 4,
          pageIndex: 3,
          text: "Training took only 3.5 days on eight P100 GPUs, a small fraction of the training costs of the best models from the literature.",
        },
      ],
    },
  ];
}

function createSampleFigures(): SlideFigureCandidate[] {
  return [
    {
      id: "fig-1",
      itemKey: "PAPER001",
      attachmentKey: "ATT001",
      paperTitle: "Attention Is All You Need",
      pageNumber: 2,
      label: "Figure 1",
      caption: "Figure 1: The Transformer - model architecture with multi-head self-attention stacks.",
      source: "auto-caption",
      cropBox: { x: 0.06, y: 0.1, w: 0.88, h: 0.48 },
      dataUrl: SAMPLE_PNG_DATA_URL,
      mimeType: "image/png",
      width: 2,
      height: 2,
    },
  ];
}

describe("Epic 25 — State-of-the-Art Slide Design Skill & Built-in Entry Points", () => {
  it("keeps Slides Studio as a standalone studio (not a chat / skill) powered by SOTA assertion-evidence design rules", () => {
    const slidesSkill = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-slides");
    expect(slidesSkill).toBeUndefined();
    expect(STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT).toContain("Assertion-Evidence");
    expect(STATE_OF_THE_ART_SLIDE_DESIGN_SKILL_PROMPT).toContain(
      "NEVER repeat the exact same `layout` on two consecutive content slides",
    );
  });

  it("registers the Create Presentation Slides right-click library action across locales", () => {
    const enActions = getDefaultLibraryActions("en-US");
    const zhActions = getDefaultLibraryActions("zh-CN");
    const enSlide = enActions.find((a) => a.id === "builtin-action-create-slides");
    const zhSlide = zhActions.find((a) => a.id === "builtin-action-create-slides");
    expect(enSlide?.kind).toBe("slides_studio");
    expect(zhSlide?.kind).toBe("slides_studio");
    expect(enSlide?.label).not.toBe(zhSlide?.label);
  });

  it("defines all 6 visual themes, 11 academic layouts, and 3 talk presets", () => {
    expect(Object.keys(SLIDE_THEMES)).toEqual([
      "academic-clean",
      "minimal-dark",
      "conference-indigo",
      "nature-editorial",
      "warm-keynote",
      "slate-modern",
    ]);
    expect(SLIDE_THEME_ORDER).toHaveLength(6);
    expect(SLIDE_ACCENT_SWATCHES).toHaveLength(8);
    expect(Object.keys(SLIDE_AUDIENCE_TONES)).toHaveLength(4);
    expect(Object.keys(SLIDE_VISUAL_DENSITIES)).toHaveLength(3);
    expect(SLIDE_LAYOUT_ORDER).toEqual([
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
    ]);
    expect(Object.keys(SLIDE_PRESETS)).toEqual([
      "group-meeting-5m",
      "conference-talk-15m",
      "journal-club-review",
    ]);
  });

  it("auto-rebalances consecutive bullet slides, moves overflow bullets to speaker notes, and scores quality", () => {
    const rawDeck: PrismSlideDeck = {
      id: "deck-audit",
      title: "Transformer Talk",
      preset: "group-meeting-5m",
      theme: "academic-clean",
      targetLanguage: "English",
      sourcePaperKeys: ["PAPER001"],
      sourcePapers: createSamplePapers().map((p) => p.meta),
      figures: createSampleFigures(),
      slides: [
        {
          id: "s1",
          layout: "title",
          title: "Attention Is All You Need",
          subtitle: "Vaswani et al., NeurIPS 2017",
          speakerNotes: "Welcome everyone to this 5-minute overview.",
          citations: [],
        },
        {
          id: "s2",
          layout: "bullets",
          title: "Recurrence limits parallelization during sequence training across long contexts",
          bullets: [
            "**Bottleneck 1:** Sequential hidden states block batch parallelism.",
            "**Bottleneck 2:** Long-range dependencies decay across O(n) steps.",
            "**Bottleneck 3:** Memory bandwidth limits batch sizes.",
            "**Bottleneck 4:** Training takes weeks on multi-GPU clusters.",
            "**Overflow 5:** Extra detail that belongs in verbal narration.",
            "**Overflow 6:** Another minor implementation note.",
          ],
          metrics: [
            { value: "28.4", label: "WMT En-De BLEU" },
            { value: "3.5d", label: "Training Time" },
            { value: "O(1)", label: "Path Length" },
            { value: "8x", label: "P100 GPUs" },
          ],
          speakerNotes: "Explain why RNNs cannot parallelize.",
          citations: [
            {
              id: "c1",
              pageNumber: 1,
              pageIndex: 0,
              quoteSnippet: "dispensing with recurrence and convolutions entirely",
              itemKey: "PAPER001",
            },
          ],
        },
        {
          id: "s3",
          layout: "bullets",
          title: "Self-attention connects all token positions in constant path length",
          bullets: [
            "**Multi-head:** Projects Q, K, V into 8 parallel subspaces.",
            "**Positional encodings:** Injects sinusoidal order signals.",
          ],
          speakerNotes: "Walk through multi-head attention.",
          citations: [],
        },
        {
          id: "s4",
          layout: "bullets",
          title: "Transformer reaches state-of-the-art translation at lower compute cost",
          bullets: [
            "**Quality:** Beats previous ensembles by 2.0 BLEU.",
            "**Efficiency:** Trains in 3.5 days on 8 P100 GPUs.",
            "**Generalization:** Transfers to English constituency parsing.",
            "**Throughput:** Parallel self-attention saturates GPU tensor cores.",
          ],
          speakerNotes: "Highlight compute savings.",
          citations: [],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    };

    const { deck, report } = auditAndPolishSlideDeck(rawDeck);
    // Overflow bullets (beyond 5) trimmed to 5 and preserved in speaker notes
    expect(deck.slides[1]?.bullets?.length).toBe(5);
    expect(deck.slides[1]?.speakerNotes).toContain("Overflow 6");
    // Metrics capped to 3
    expect(deck.slides[1]?.metrics?.length).toBe(3);
    // 3rd consecutive bullets slide auto-promoted to two-column for visual variety
    expect(deck.slides[3]?.layout).toBe("two-column");
    expect(deck.slides[3]?.leftColumnBullets?.length).toBeGreaterThan(0);
    expect(deck.slides[3]?.rightColumnBullets?.length).toBeGreaterThan(0);
    expect(report.score).toBeGreaterThanOrEqual(70);
    expect(report.score).toBeLessThanOrEqual(100);
  });
});

describe("Epic 25 — PDF Figure/Table Caption Detection & Citekey Helper (FR-25.2)", () => {
  it("detects Figure and Table captions across pages with normalized crop boxes", () => {
    const candidates = detectFigureAndTableCandidatesFromPages(createSamplePapers(), 8);
    expect(candidates.length).toBe(2);
    expect(candidates[0]?.label).toBe("Figure 1");
    expect(candidates[0]?.pageNumber).toBe(2);
    expect(candidates[1]?.label).toBe("Table 1");
    expect(candidates[1]?.pageNumber).toBe(3);
    for (const c of candidates) {
      expect(c.cropBox).toBeDefined();
      expect(c.cropBox!.x).toBeGreaterThanOrEqual(0);
      expect(c.cropBox!.y).toBeGreaterThanOrEqual(0);
      expect(c.cropBox!.w).toBeGreaterThan(0);
      expect(c.cropBox!.h).toBeGreaterThan(0);
      expect(c.cropBox!.x + c.cropBox!.w).toBeLessThanOrEqual(1.001);
      expect(c.cropBox!.y + c.cropBox!.h).toBeLessThanOrEqual(1.001);
    }
  });

  it("derives clean BibTeX-safe fallback citekeys when Better BibTeX is absent", () => {
    expect(
      buildFallbackCitekey("Vaswani et al., 2017", "2017", "Attention Is All You Need"),
    ).toBe("vaswani2017attention");
  });
});

describe("Epic 25 — Slide Deck Generation, Parsing, Citation Grounding & Exporters (FR-25.1 / FR-25.3)", () => {
  const papers = createSamplePapers();
  const figures = createSampleFigures();

  const mockLlmJson = [
    "```json",
    JSON.stringify({
      title: "Transformer: Attention Is All You Need",
      slides: [
        {
          layout: "title",
          eyebrow: "NEURIPS 2017 · JOURNAL CLUB",
          title: "Attention Is All You Need",
          subtitle: "Replacing recurrence with multi-head self-attention for sequence transduction",
          authorsLine: "Vaswani et al. (2017)",
          venueLine: "NeurIPS 2017",
          speakerNotes: "Introduce the Transformer architecture and why it reshaped NLP.",
        },
        {
          layout: "split-figure",
          eyebrow: "01 · ARCHITECTURE",
          title: "Stacked multi-head self-attention eliminates sequential bottlenecks",
          figureRefId: "fig-1",
          figureCaption: "Figure 1: Encoder-decoder Transformer stack (p. 2).",
          bullets: [
            "**Pure attention:** Dispenses with recurrence and convolutions entirely.",
            "**6-layer stack:** Identical encoder and decoder blocks enable full parallelism.",
          ],
          takeawayCallout: "Every token attends directly to every other token in O(1) path length.",
          speakerNotes: "Point to the left figure showing encoder-decoder cross-attention.",
          citations: [
            {
              paperKey: "PAPER001",
              page: 2,
              quote: "encoder and decoder each consist of N = 6 identical layers",
            },
          ],
        },
        {
          layout: "equation",
          eyebrow: "02 · CORE MECHANISM",
          title: "Scaling dot products by sqrt(d_k) stabilizes softmax gradients",
          equationLatex: "\\mathrm{Attention}(Q,K,V)=\\mathrm{softmax}\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V",
          equationCaption: "Prevents dot products from pushing softmax into vanishing-gradient regions.",
          bullets: [
            "**Queries, Keys, Values:** Learned linear projections across 8 parallel heads.",
          ],
          speakerNotes: "Walk through why dividing by sqrt(d_k) matters at large dimension.",
          citations: [
            {
              paperKey: "PAPER001",
              page: 2,
              quote: "Scaled Dot-Product Attention computes attention weights from queries Q",
            },
          ],
        },
        {
          layout: "table",
          eyebrow: "03 · RESULTS",
          title: "Transformer reaches 28.4 BLEU on WMT14 En-De at a fraction of training cost",
          metrics: [
            { value: "28.4", label: "WMT14 En-De BLEU" },
            { value: "+2.0", label: "Gain over Prior SOTA" },
            { value: "3.5d", label: "8x P100 GPU Days" },
          ],
          tableData: {
            headers: ["Model", "En-De BLEU", "Training Cost"],
            rows: [
              ["ByteNet", "23.75", "High"],
              ["GNMT + RL", "24.60", "2.3e19 FLOPs"],
              ["Transformer (big)", "28.40", "3.5 days (8 P100)"],
            ],
            highlightRowIndex: 2,
            caption: "Table 1: Translation quality and compute comparison.",
          },
          speakerNotes: "Compare the highlighted bottom row against earlier RNN ensembles.",
          citations: [
            {
              paperKey: "PAPER001",
              page: 3,
              quote: "establishing a new state-of-the-art BLEU score of 28.4",
            },
          ],
        },
        {
          layout: "summary",
          eyebrow: "04 · DISCUSSION",
          title: "Parallel self-attention unlocks faster training and stronger scaling",
          bullets: [
            "**Key win:** Higher accuracy with dramatically lower wall-clock training time.",
            "**Open question:** Quadratic memory scaling for very long documents.",
          ],
          speakerNotes: "Open the floor for Journal Club discussion on long-context scaling.",
          citations: [
            {
              paperKey: "PAPER001",
              page: 4,
              quote: "Training took only 3.5 days on eight P100 GPUs",
            },
          ],
        },
      ],
    }),
    "```",
  ].join("\n");

  it("builds multi-pass planning, execution, and self-critique prompts sharing a cache-warm static prefix and visual figures", () => {
    const baseInput = {
      papers,
      figures,
      preset: "conference-talk-15m" as const,
      theme: "conference-indigo" as const,
      targetLanguage: "English",
      customInstructions: "Focus on training efficiency.",
      seedContextSummary: "Seeded from extraction matrix.",
      attachFigureImages: true,
    };

    const { messages: planMsgs, visionInspectedFigures } = buildSlideDeckPlanningMessages(baseInput);
    expect(planMsgs.length).toBe(2);
    expect(visionInspectedFigures).toBe(1);
    expect(planMsgs[1]?.parts.some((p) => p.type === "image")).toBe(true);

    const mockPlan = parseSlideDeckPlanResponse(
      JSON.stringify({
        thesis: "Self-attention replaces recurrence to cut training time while raising WMT BLEU.",
        audienceHook: "Sequence models no longer need sequential bottlenecks.",
        keyFindings: ["28.4 BLEU on WMT 2014 EN-DE [Page 3]", "3.5 days on 8 P100 GPUs [Page 4]"],
        figureStrategy: "Place fig-1 on the architecture slide.",
        slideBlueprints: [
          {
            slideNumber: 1,
            layout: "title",
            assertionGoal: "Introduce Attention Is All You Need",
            sourcePages: [1],
          },
          {
            slideNumber: 2,
            eyebrow: "02 · ARCHITECTURE",
            layout: "split-figure",
            assertionGoal: "Stacked self-attention eliminates sequential bottlenecks",
            figureRefId: "Figure 1",
            sourcePages: [2],
          },
        ],
      }),
      figures,
    );
    expect(mockPlan).not.toBeNull();
    expect(mockPlan?.slideBlueprints[1]?.figureRefId).toBe("fig-1");

    const execMsgs = buildSlideDeckGenerationMessages({ ...baseInput, plan: mockPlan });
    expect(execMsgs.length).toBe(4);
    // System prompt prefix is byte-identical across Pass 1 and Pass 2 for warm prompt caching
    expect(execMsgs[0]).toEqual(planMsgs[0]);
    const sysText = execMsgs[0]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") ?? "";
    const userText = execMsgs[1]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") ?? "";
    const execTurnText = execMsgs[3]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") ?? "";
    expect(sysText).toContain("Assertion-Evidence");
    expect(userText).toContain("fig-1");
    expect(userText).toContain("vaswani2017attention");
    expect(userText).toContain("Focus on training efficiency.");
    expect(execTurnText).toContain("Approved Narrative & Storyboard Plan");
    expect(execTurnText).toContain(mockPlan!.thesis);

    // Pass 3 (Editorial Self-Critique & Surgical Revision)
    const draftDeck = parseSlideDeckResponse(mockLlmJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "conference-indigo",
      targetLanguage: "English",
    })!;
    const critiqueMsgs = buildSlideDeckCritiqueMessages({
      ...baseInput,
      draftDeck,
      plan: mockPlan,
    });
    expect(critiqueMsgs.length).toBe(4);
    expect(critiqueMsgs[0]).toEqual(execMsgs[0]);
    expect(critiqueMsgs[1]).toEqual(execMsgs[1]);

    const originalSlide2Id = draftDeck.slides[1]!.id;
    const critApplied = applySlideDeckCritiqueResponse(
      draftDeck,
      JSON.stringify({
        critiqueSummary: "Sharpened architecture headline and strengthened Q&A speaker notes.",
        strengths: ["Strong quantitative table grounding"],
        improvementsMade: ["Tightened Slide 2 headline with explicit parallelism claim"],
        revisedSlides: [
          {
            slideIndex: 1,
            reason: "Make assertion even punchier",
            slide: {
              ...draftDeck.slides[1],
              title: "Pure self-attention removes recurrence and enables full GPU parallelism",
              speakerNotes:
                "Highlight how removing recurrent dependencies lets all positions attend in O(1) sequential operations.",
            },
          },
        ],
      }),
      papers,
    );
    expect(critApplied.revisedSlideNumbers).toEqual([2]);
    expect(critApplied.deck.slides[1]?.id).toBe(originalSlide2Id);
    expect(critApplied.deck.slides[1]?.title).toContain("full GPU parallelism");
    expect(critApplied.deck.slides[1]?.citations.length).toBeGreaterThan(0);
    expect(critApplied.critiqueSummary).toContain("Sharpened architecture headline");

    // Reasoning capability resolver prefers high effort for deep studio agent & medium for fast draft
    const oaiProfile: ProviderProfile = {
      id: "p1",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-6.2-sol",
    };
    const deepCaps = resolveSlidesReasoningCapabilities(oaiProfile, "high");
    expect(deepCaps.reasoningEffort).toBe("high");
    expect(deepCaps.supportsVision).toBe(true);
    const fastCaps = resolveSlidesReasoningCapabilities(oaiProfile, "medium");
    expect(fastCaps.reasoningEffort).toBe("medium");

    // Visual parts builder ignores oversized base64 figures cleanly
    const hugeFig: SlideFigureCandidate = {
      ...figures[0]!,
      id: "fig-huge",
      dataUrl: `data:image/png;base64,${"A".repeat(700_000)}`,
    };
    expect(buildSlideFigureVisualParts([hugeFig], 6).inspectedCount).toBe(0);
  });

  it("parses structured JSON, grounds PDF citations, and runs quality audit", () => {
    const deck = parseSlideDeckResponse(mockLlmJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "academic-clean",
      targetLanguage: "English",
      model: "claude-sonnet-4-6",
      providerName: "Anthropic",
    });
    expect(deck).not.toBeNull();
    expect(deck!.slides.length).toBe(5);
    expect(deck!.slides[1]?.figureRefId).toBe("fig-1");
    expect(deck!.slides[1]?.citations[0]?.pageNumber).toBe(2);
    expect(deck!.slides[1]?.citations[0]?.itemKey).toBe("PAPER001");
    expect(deck!.slides[2]?.equationLatex).toContain("\\mathrm{Attention}");
    expect(deck!.slides[3]?.tableData?.rows.length).toBe(3);
    expect(deck!.qualityReport).toBeDefined();
    expect(deck!.qualityReport!.score).toBeGreaterThanOrEqual(80);
  });

  it("supports single-slide regeneration with context preservation", () => {
    const deck = parseSlideDeckResponse(mockLlmJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "academic-clean",
      targetLanguage: "English",
    })!;

    const regenMsgs = buildSingleSlideRegenerateMessages({
      deck,
      slideIndex: 4,
      instruction: "Turn into a 2-column strengths vs limitations slide",
      papers,
    });
    const regenUserText =
      regenMsgs[1]?.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n") ?? "";
    expect(regenUserText).toContain("strengths vs limitations");

    const updated = parseSingleSlideResponse(
      JSON.stringify({
        layout: "two-column",
        eyebrow: "04 · CRITICAL APPRAISAL",
        title: "Self-attention accelerates training but introduces quadratic context cost",
        leftColumnTitle: "Strengths",
        leftColumnBullets: ["**Parallel:** Trains in 3.5 days."],
        rightColumnTitle: "Limitations",
        rightColumnBullets: ["**Memory:** O(n^2) attention matrix."],
        speakerNotes: "Invite critique on quadratic scaling.",
        citations: [{ paperKey: "PAPER001", page: 4, quote: "Training took only 3.5 days" }],
      }),
      {
        originalSlide: deck.slides[4]!,
        slideIndex: 4,
        figures,
        papers,
      },
    );
    expect(updated).not.toBeNull();
    expect(updated!.id).toBe(deck.slides[4]!.id);
    expect(updated!.layout).toBe("two-column");
    expect(updated!.leftColumnTitle).toBe("Strengths");
    expect(updated!.citations[0]?.pageNumber).toBe(4);
  });

  it("supports multi-turn Deck Studio Agent chat with cache-warm prefix and atomic multi-slide operations", () => {
    const deck = parseSlideDeckResponse(mockLlmJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "academic-clean",
      targetLanguage: "English",
    })!;
    expect(deck.slides.length).toBe(5);

    const turn1 = buildSlideDeckAgentChatMessages({
      deck,
      activeSlideIndex: 1,
      message: "Turn this slide into a two-column comparison and add a limitations slide at the end.",
      history: [],
      papers,
      attachFigureImages: true,
    });
    const turn2 = buildSlideDeckAgentChatMessages({
      deck,
      activeSlideIndex: 3,
      message: "Also switch the theme to Minimal Dark.",
      history: [
        { role: "user", text: "Turn this slide into a two-column comparison." },
        { role: "assistant", text: "Updated Slide 2." },
      ],
      papers,
      attachFigureImages: true,
    });
    // Static system & paper/figure prefix remain byte-identical across turns even when active slide changes
    expect(turn1.visionInspectedFigures).toBe(1);
    expect(turn2.messages[0]).toEqual(turn1.messages[0]);
    expect(turn2.messages[1]).toEqual(turn1.messages[1]);
    expect(turn2.messages.length).toBe(turn1.messages.length + 2);

    const originalSlide2Id = deck.slides[1]!.id;
    const applied = applySlideDeckAgentResponse(
      deck,
      JSON.stringify({
        reply: "Updated Slide 2, added a limitations slide, moved it up, and switched to Minimal Dark.",
        operations: [
          {
            type: "update_slide",
            slideIndex: 1,
            reason: "Clarify architecture strengths vs trade-offs",
            slide: {
              layout: "two-column",
              title: "Self-attention replaces recurrence with parallel dot-product mixing",
              leftColumnTitle: "Benefits",
              leftColumnBullets: ["**Parallel:** Trains across all tokens at once."],
              rightColumnTitle: "Costs",
              rightColumnBullets: ["**Quadratic:** Memory scales with $O(n^2)$."],
              citations: [{ paperKey: "PAPER001", page: 2, quote: "dispensing with recurrence" }],
            },
          },
          {
            type: "add_slide",
            insertAtIndex: 5,
            reason: "Cover open limitations",
            slide: {
              layout: "bullets",
              eyebrow: "05 · LIMITATIONS",
              title: "Quadratic attention memory limits ultra-long sequences",
              bullets: ["**Bottleneck:** Context length scaling dominates GPU VRAM."],
              speakerNotes: "Discuss sparse and linear attention follow-ups.",
              citations: [{ paperKey: "PAPER001", page: 4, quote: "Training took only 3.5 days" }],
            },
          },
          {
            type: "move_slide",
            fromIndex: 5,
            toIndex: 3,
            reason: "Place limitations before final takeaways",
          },
          {
            type: "update_deck_meta",
            theme: "minimal-dark",
            reason: "Switch to dark keynote palette",
          },
        ],
      }),
      papers,
      1,
    );

    expect(applied.changed).toBe(true);
    expect(applied.deck.slides.length).toBe(6);
    expect(applied.deck.theme).toBe("minimal-dark");
    expect(applied.deck.slides[1]?.id).toBe(originalSlide2Id);
    expect(applied.deck.slides[1]?.layout).toBe("two-column");
    expect(applied.deck.slides[1]?.figureRefId).toBeUndefined();
    expect(applied.deck.slides[3]?.title).toContain("Quadratic attention memory");
    expect(applied.deck.slides[3]?.citations[0]?.pageNumber).toBe(4);
    expect(applied.actions.map((a) => a.kind)).toEqual(["updated", "added", "moved", "meta"]);

    // Pure Q&A reply with plain text (no JSON) does not mutate slides
    const qaRes = applySlideDeckAgentResponse(
      applied.deck,
      "Slide 4 matches Table 1 (28.4 BLEU on WMT 2014 EN-DE, p. 3).",
      papers,
      3,
    );
    expect(qaRes.changed).toBe(false);
    expect(qaRes.actions).toEqual([]);
    expect(qaRes.reply).toContain("28.4 BLEU");

    // Delete guard prevents leaving an empty 0-slide deck
    const singleSlideDeck: PrismSlideDeck = {
      ...applied.deck,
      slides: [applied.deck.slides[0]!],
    };
    const delGuard = applySlideDeckAgentResponse(
      singleSlideDeck,
      JSON.stringify({
        reply: "Tried deleting slide 1.",
        operations: [{ type: "delete_slide", slideIndex: 0 }],
      }),
      papers,
      0,
    );
    expect(delGuard.changed).toBe(false);
    expect(delGuard.deck.slides.length).toBe(1);
  });

  it("exports a valid offline OOXML PowerPoint (.pptx) with figures, native tables, and speaker notes", () => {
    const deck = parseSlideDeckResponse(mockLlmJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "minimal-dark",
      targetLanguage: "English",
    })!;

    const pptxBytes = exportSlideDeckToPptx(deck);
    // PKZIP signature `PK\x03\x04`
    expect(pptxBytes[0]).toBe(0x50);
    expect(pptxBytes[1]).toBe(0x4b);
    expect(pptxBytes[2]).toBe(0x03);
    expect(pptxBytes[3]).toBe(0x04);

    const entries = readStoreZipEntries(pptxBytes);
    const dec = new TextDecoder("utf-8");

    expect(entries.has("[Content_Types].xml")).toBe(true);
    expect(entries.has("_rels/.rels")).toBe(true);
    expect(entries.has("ppt/presentation.xml")).toBe(true);
    expect(entries.has("ppt/theme/theme1.xml")).toBe(true);
    expect(entries.has("ppt/theme/theme2.xml")).toBe(true);
    expect(entries.has("ppt/slides/slide1.xml")).toBe(true);
    expect(entries.has("ppt/slides/slide2.xml")).toBe(true);
    expect(entries.has("ppt/slides/slide4.xml")).toBe(true);
    expect(entries.has("ppt/slides/slide5.xml")).toBe(true);

    // Embedded cropped PDF PNG figure uses canonical sequential rId3
    expect(entries.has("ppt/media/image1.png")).toBe(true);
    const slide2Xml = dec.decode(entries.get("ppt/slides/slide2.xml")!);
    expect(slide2Xml).toContain("<p:pic>");
    expect(slide2Xml).toContain('r:embed="rId3"');
    const slide2Rels = dec.decode(entries.get("ppt/slides/_rels/slide2.xml.rels")!);
    expect(slide2Rels).toContain('Id="rId3"');
    expect(slide2Rels).toContain('Target="../media/image1.png"');

    // Native editable OOXML `<a:tbl>` table on slide 4
    const slide4Xml = dec.decode(entries.get("ppt/slides/slide4.xml")!);
    expect(slide4Xml).toContain("<a:tbl>");
    expect(slide4Xml).toContain("<a:tableStyleId>");
    expect(slide4Xml).toContain("Transformer (big)");
    expect(slide4Xml).toContain("28.40");

    // Linked Presenter Speaker Notes + strict PowerPoint OOXML schema invariants
    expect(entries.has("ppt/notesMasters/notesMaster1.xml")).toBe(true);
    expect(entries.has("ppt/notesSlides/notesSlide1.xml")).toBe(true);
    const notes1Xml = dec.decode(entries.get("ppt/notesSlides/notesSlide1.xml")!);
    expect(notes1Xml).toContain("reshaped NLP");
    expect(notes1Xml).toContain('<p:ph type="sldImg"/>');
    expect(notes1Xml).toContain('<p:ph type="body" idx="1"/>');
    const slide1Rels = dec.decode(entries.get("ppt/slides/_rels/slide1.xml.rels")!);
    expect(slide1Rels).toContain("relationships/notesSlide");

    const viewPropsXml = dec.decode(entries.get("ppt/viewProps.xml")!);
    expect(viewPropsXml).not.toContain("<p:normalViewPr/>");
    expect(viewPropsXml).toContain("<p:restoredLeft");
    expect(viewPropsXml).toContain("<p:restoredTop");

    const appXml = dec.decode(entries.get("docProps/app.xml")!);
    expect(appXml.indexOf("<Slides>")).toBeGreaterThan(-1);
    expect(appXml.indexOf("<Slides>")).toBeLessThan(appXml.indexOf("<Application>"));

    const presXml = dec.decode(entries.get("ppt/presentation.xml")!);
    expect(presXml).not.toContain('type="screen16x9"');
    expect(presXml).toContain('<p:sldSz cx="12192000" cy="6858000"/>');
    expect(presXml).toContain('<p:notesSz cx="6858000" cy="9144000"/>');
    expect(presXml).toContain("<p:defaultTextStyle>");

    const slideMasterXml = dec.decode(entries.get("ppt/slideMasters/slideMaster1.xml")!);
    expect(slideMasterXml).toContain("<p:bg>");
    expect(slideMasterXml).toContain("<p:txStyles>");
    expect(slideMasterXml).toContain("<p:titleStyle>");
    expect(slideMasterXml).toContain("<p:bodyStyle>");
    expect(slideMasterXml).toContain("<p:otherStyle>");

    const notesMasterXml = dec.decode(entries.get("ppt/notesMasters/notesMaster1.xml")!);
    expect(notesMasterXml).toContain("<p:notesStyle>");
    expect(notesMasterXml).toContain('<p:ph type="sldImg"/>');
    expect(notesMasterXml).toContain('<p:ph type="body" idx="1"/>');
    const notesMasterRels = dec.decode(
      entries.get("ppt/notesMasters/_rels/notesMaster1.xml.rels")!,
    );
    expect(notesMasterRels).toContain('Target="../theme/theme2.xml"');
    const contentTypesXml = dec.decode(entries.get("[Content_Types].xml")!);
    expect(contentTypesXml).toContain('PartName="/ppt/theme/theme2.xml"');
    const presRelsXml = dec.decode(entries.get("ppt/_rels/presentation.xml.rels")!);
    expect(presRelsXml).not.toContain("relationships/theme");

    // Verify illegal XML 1.0 control characters from extracted PDFs are stripped
    const dirtyDeck = {
      ...deck,
      title: "Dirty\u0000Title\u000CWith\u000BControls",
      slides: deck.slides.map((s, idx) =>
        idx === 0
          ? {
              ...s,
              title: "Slide\u0000One\u000C",
              speakerNotes: "Note\u000CText\u0007Here",
            }
          : s,
      ),
    };
    const sanitizedEntries = readStoreZipEntries(exportSlideDeckToPptx(dirtyDeck));
    const dirtyCore = dec.decode(sanitizedEntries.get("docProps/core.xml")!);
    const dirtySlide1 = dec.decode(sanitizedEntries.get("ppt/slides/slide1.xml")!);
    const dirtyNotes1 = dec.decode(sanitizedEntries.get("ppt/notesSlides/notesSlide1.xml")!);
    const hasIllegalXmlControlChar = (xml: string): boolean => {
      for (let i = 0; i < xml.length; i += 1) {
        const c = xml.charCodeAt(i);
        if (
          (c >= 0x00 && c <= 0x08) ||
          c === 0x0b ||
          c === 0x0c ||
          (c >= 0x0e && c <= 0x1f)
        ) {
          return true;
        }
      }
      return false;
    };
    expect(dirtyCore).toContain("DirtyTitleWithControls");
    expect(hasIllegalXmlControlChar(dirtySlide1)).toBe(false);
    expect(dirtyNotes1).toContain("NoteTextHere");
    expect(hasIllegalXmlControlChar(dirtyNotes1)).toBe(false);
  });

  it("exports compilable LaTeX Beamer (.tex and .zip bundle with .bib and figures/)", () => {
    const deck = parseSlideDeckResponse(mockLlmJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "conference-indigo",
      targetLanguage: "English",
    })!;

    const tex = exportDeckToBeamerTex(deck, { includeFigureFiles: true });
    expect(tex).toContain("\\documentclass[aspectratio=169,11pt]{beamer}");
    expect(tex).toContain("\\begin{frame}");
    expect(tex).toContain("\\includegraphics");
    expect(tex).toContain("\\cite[p.~2]{vaswani2017attention}");
    expect(tex).toContain("\\begin{tabular}");
    expect(tex).toContain("\\note{");

    const zip = exportDeckToBeamerBundleZip(deck);
    const entries = readStoreZipEntries(zip);
    expect(entries.has("slides.tex")).toBe(true);
    expect(entries.has("references.bib")).toBe(true);
    expect(entries.has("figures/figure-1-p2.png")).toBe(true);
    const bib = new TextDecoder("utf-8").decode(entries.get("references.bib")!);
    expect(bib).toContain("@article{vaswani2017attention");

    // Verify single-pass backslash escaping (never `\textbackslash\{\}`) and unique duplicate figure paths
    const trickyDeck: PrismSlideDeck = {
      ...deck,
      figures: [
        ...deck.figures,
        {
          ...deck.figures[0]!,
          id: "fig-dup-crop",
        },
      ],
      slides: deck.slides.map((s, idx) =>
        idx === 1 ? { ...s, bullets: ["Windows path C:\\data & 100% accuracy with $x_1$"] } : s,
      ),
    };
    const trickyTex = exportDeckToBeamerTex(trickyDeck, { includeFigureFiles: true });
    expect(trickyTex).toContain("C:\\textbackslash{}data \\& 100\\% accuracy with $x_1$");
    expect(trickyTex).not.toContain("\\textbackslash\\{\\}");
    const trickyZipEntries = readStoreZipEntries(exportDeckToBeamerBundleZip(trickyDeck));
    expect(trickyZipEntries.has("figures/figure-1-p2.png")).toBe(true);
    expect(trickyZipEntries.has("figures/figure-1-p2-2.png")).toBe(true);
  });

  it("exports Marp / Reveal.js Markdown with embedded theme CSS, math, figures, and speaker notes", () => {
    const deck = parseSlideDeckResponse(mockLlmJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "academic-clean",
      targetLanguage: "English",
    })!;

    const md = exportDeckToMarpMarkdown(deck, { embedFiguresAsDataUrls: true });
    expect(md).toContain("marp: true");
    expect(md).toContain("size: 16:9");
    expect(md).toContain("$$");
    expect(md).toContain("data:image/png;base64,");
    expect(md).toContain("| Model | En-De BLEU | Training Cost |");
    expect(md).toContain("<!--\nPoint to the left figure showing encoder-decoder cross-attention.\n-->");

    // Verify figure caption override starting with the figure label does not duplicate `Figure 1 (p. 2):`
    const deckWithPrefixedOverride: PrismSlideDeck = {
      ...deck,
      slides: deck.slides.map((s, idx) =>
        idx === 1
          ? { ...s, figureCaptionOverride: "Figure 1 (p. 2): Encoder-decoder overview." }
          : s,
      ),
    };
    const md2 = exportDeckToMarpMarkdown(deckWithPrefixedOverride);
    expect(md2).toContain("*Figure 1 (p. 2): Encoder-decoder overview.*");
    expect(md2).not.toContain("Figure 1 (p. 2): Figure 1 (p. 2):");

    // Verify read-only quality scorer does not mutate manual in-progress user slide edits
    const manualSlides = [
      ...deck.slides,
      {
        id: "manual-eq",
        layout: "equation" as const,
        title: "Manual work-in-progress equation slide",
        equationLatex: "",
        speakerNotes: "",
        citations: [],
      },
    ];
    const report = computeSlideQualityReport(manualSlides);
    expect(report.score).toBeGreaterThanOrEqual(40);
    expect(manualSlides[manualSlides.length - 1]!.layout).toBe("equation");
  });
});

describe("Epic 25 — Fail-Closed Privacy Guardrail Compatibility (NFR-2)", () => {
  it("blocks cloud endpoints for Local-Only papers while allowing loopback Ollama", () => {
    const config = {
      enabled: true,
      protectedTags: ["local-only"],
      protectedCollectionKeys: [],
      blockCloudEmbeddings: true,
    };
    const items = [
      {
        itemKey: "PAPER001",
        title: "Confidential Preprint",
        tags: ["local-only"],
        collectionKeys: [],
      },
    ];

    const cloudDecision = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "https://api.openai.com/v1",
      items,
    });
    expect(cloudDecision.allowed).toBe(false);

    const localDecision = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "http://127.0.0.1:11434/v1",
      items,
    });
    expect(localDecision.allowed).toBe(true);
  });
});

describe("Epic 25 — Standalone Slides Studio Overhaul (11 Layouts, 6 Themes, PPTEval & Pacing)", () => {
  const papers = createSamplePapers();
  const figures = createSampleFigures();

  const richLayoutsJson = JSON.stringify({
    title: "Transformer Architecture & Efficiency",
    subtitle: "Attention replaces recurrence for parallel sequence modeling",
    authorsLine: "Vaswani et al.",
    venueYear: "NeurIPS 2017",
    slides: [
      {
        layout: "title",
        title: "Attention Is All You Need",
        subtitle: "Dispensing with recurrence and convolutions entirely",
        speakerNotes: "Good morning everyone. Today we examine the Transformer architecture.",
        citations: [],
      },
      {
        layout: "section",
        eyebrow: "PART 01 · ARCHITECTURE",
        title: "How Self-Attention Replaces Recurrence",
        subtitle: "End-to-end parallel encoding without sequential bottlenecks",
        speakerNotes: "Let us begin with the core architectural pipeline.",
        citations: [],
      },
      {
        layout: "timeline",
        eyebrow: "02 · METHOD PIPELINE",
        title: "Four sequential stages map input tokens directly to contextual representations",
        timelineSteps: [
          { stepLabel: "01", title: "Token + Sinusoidal Pos", detail: "Embeds tokens with positional waves" },
          { stepLabel: "02", title: "Multi-Head Self-Attention", detail: "Computes parallel QKV interactions" },
          { stepLabel: "03", title: "Feed-Forward & LayerNorm", detail: "Applies residual position-wise MLP" },
          { stepLabel: "04", title: "Masked Cross-Attention", detail: "Decodes target sequence autoregressively" },
        ],
        bullets: ["**Stack depth:** Both encoder and decoder comprise N = 6 identical layers."],
        speakerNotes: "Walk left-to-right across the four Transformer blocks, highlighting that every token attends in O(1) sequential operations.",
        citations: [{ itemKey: "PAPER001", pageNumber: 2, quoteSnippet: "Our encoder and decoder each consist of N = 6 identical layers." }],
      },
      {
        layout: "figure-full",
        eyebrow: "03 · SYSTEM EXHIBIT",
        title: "Multi-head encoder-decoder stacks keep path lengths constant across all positions",
        figureRefId: "fig-1",
        figureCaptionOverride: "Figure 1 (p. 2): Full Transformer architecture diagram.",
        takeawayCallout: "Constant O(1) path length unlocks long-range dependencies.",
        speakerNotes: "Here is the complete architecture figure from page 2 of the paper.",
        citations: [{ itemKey: "PAPER001", pageNumber: 2, quoteSnippet: "Figure 1: The Transformer - model architecture with multi-head self-attention stacks." }],
      },
      {
        layout: "metrics",
        eyebrow: "04 · HEADLINE IMPACT",
        title: "Transformer achieves 28.4 BLEU on WMT14 En-De in only 3.5 training days",
        metrics: [
          { value: "28.4", label: "WMT14 En-De BLEU (SOTA)", emphasis: "positive" },
          { value: "+2.0", label: "BLEU gain over prior best", emphasis: "positive" },
          { value: "3.5 days", label: "Training on 8× P100 GPUs", emphasis: "accent" },
        ],
        bullets: ["**Compute efficiency:** Small fraction of prior recurrent ensemble training cost."],
        speakerNotes: "Focus on the three headline numbers: 28.4 BLEU, +2.0 over prior best, and just 3.5 days on 8 P100 GPUs.",
        citations: [{ itemKey: "PAPER001", pageNumber: 3, quoteSnippet: "establishing a new state-of-the-art BLEU score of 28.4." }],
      },
      {
        layout: "summary",
        eyebrow: "05 · TAKEAWAYS",
        title: "Self-attention establishes a faster, more parallel foundation for sequence modeling",
        bullets: [
          "**Parallelism:** Removes recurrent sequential bottleneck completely.",
          "**Accuracy:** Sets new WMT14 translation state of the art.",
        ],
        speakerNotes: "To wrap up, attention gives us both higher translation quality and faster training. Happy to take questions.",
        citations: [{ itemKey: "PAPER001", pageNumber: 4, quoteSnippet: "Training took only 3.5 days on eight P100 GPUs" }],
      },
    ],
  });

  it("parses and exports all 4 new layouts (section, timeline, figure-full, metrics) across .pptx, Beamer, Marp, and Speaker Script", () => {
    const deck = parseSlideDeckResponse(richLayoutsJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "nature-editorial",
      targetLanguage: "English",
    })!;

    expect(deck).not.toBeNull();
    expect(deck.theme).toBe("nature-editorial");
    expect(deck.slides.map((s) => s.layout)).toEqual([
      "title",
      "section",
      "timeline",
      "figure-full",
      "metrics",
      "summary",
    ]);
    expect(deck.slides[2]!.timelineSteps).toHaveLength(4);
    expect(deck.slides[3]!.figureRefId).toBe("fig-1");
    expect(deck.slides[4]!.metrics).toHaveLength(3);

    // 1) Offline PowerPoint (.pptx) verification
    const pptxBytes = exportSlideDeckToPptx(deck);
    const entries = readStoreZipEntries(pptxBytes);
    expect(entries.has("ppt/slides/slide2.xml")).toBe(true);
    expect(entries.has("ppt/slides/slide3.xml")).toBe(true);
    expect(entries.has("ppt/slides/slide4.xml")).toBe(true);
    expect(entries.has("ppt/slides/slide5.xml")).toBe(true);
    expect(entries.has("ppt/media/image1.png")).toBe(true);

    const decoder = new TextDecoder("utf-8");
    const sectionXml = decoder.decode(entries.get("ppt/slides/slide2.xml")!);
    expect(sectionXml).toContain("How Self-Attention Replaces Recurrence");
    expect(sectionXml).toContain("0D332D"); // nature-editorial dark hero canvas

    const timelineXml = decoder.decode(entries.get("ppt/slides/slide3.xml")!);
    expect(timelineXml).toContain("TimelineStep1");
    expect(timelineXml).toContain("Multi-Head Self-Attention");

    const fullFigXml = decoder.decode(entries.get("ppt/slides/slide4.xml")!);
    expect(fullFigXml).toContain("FullFigureCardBg");
    expect(fullFigXml).toContain("<p:pic>");

    const metricsXml = decoder.decode(entries.get("ppt/slides/slide5.xml")!);
    expect(metricsXml).toContain("HeroMetricCard1");
    expect(metricsXml).toContain("28.4");

    // 2) LaTeX Beamer verification
    const tex = exportDeckToBeamerTex(deck, { includeFigureFiles: true });
    expect(tex).toContain("How Self-Attention Replaces Recurrence");
    expect(tex).toContain("Multi-Head Self-Attention");
    expect(tex).toContain("0.92\\textwidth");
    expect(tex).toContain("28.4");

    // 3) Marp Markdown verification
    const marp = exportDeckToMarpMarkdown(deck, { embedFiguresAsDataUrls: true });
    expect(marp).toContain("# How Self-Attention Replaces Recurrence");
    expect(marp).toContain("1. **[01] Token + Sinusoidal Pos**");
    expect(marp).toContain("![h:430 Figure 1](data:image/png;base64,");
    expect(marp).toContain("> ### 28.4 — WMT14 En-De BLEU (SOTA)");

    // 4) Timed Presenter Talk Script verification
    const script = exportDeckToSpeakerScriptMarkdown(deck);
    expect(script).toContain("# Presenter Talk Script:");
    expect(script).toContain("[00:00 –");
    expect(script).toContain("Walk left-to-right across the four Transformer blocks");
    expect(script).toContain("Vaswani et al., 2017 (p. 3)");
  });

  it("computes PPTEval Content/Design/Coherence subscores, actionable diagnostics, and speaking-time pacing", () => {
    const deck = parseSlideDeckResponse(richLayoutsJson, {
      papers,
      figures,
      preset: "group-meeting-5m",
      theme: "slate-modern",
      targetLanguage: "English",
    })!;
    const cleanReport = computeSlideQualityReport(deck.slides, [], "group-meeting-5m");
    expect(cleanReport.contentScore).toBeGreaterThanOrEqual(85);
    expect(cleanReport.designScore).toBeGreaterThanOrEqual(85);
    expect(cleanReport.coherenceScore).toBeGreaterThanOrEqual(75);
    expect(cleanReport.targetTalkMinutes).toBe(5);
    expect(cleanReport.estimatedTalkMinutes).toBeGreaterThan(0);

    // Verify speaking time works for both English & CJK notes and visual fallback
    const cjkSecs = estimateSlideSpeakingSeconds({
      id: "cjk-1",
      layout: "bullets",
      title: "中文断言式标题展示核心发现",
      speakerNotes: "大家好，今天我们重点介绍这篇论文在多模态注意力机制上的核心突破，并通过消融实验验证了每一项设计对推理延迟与准确率的实际影响。",
      citations: [],
    });
    expect(cjkSecs).toBeGreaterThanOrEqual(15);
    expect(estimateDeckTalkMinutes(deck.slides)).toBeGreaterThan(0);

    // Verify diagnostic detection flags passive headlines, missing figures, empty timeline, and missing notes
    const flawedReport = computeSlideQualityReport(
      [
        {
          id: "bad-1",
          layout: "bullets",
          title: "Results",
          bullets: ["One", "Two", "Three", "Four", "Five", "Six"],
          speakerNotes: "",
          citations: [],
        },
        {
          id: "bad-2",
          layout: "figure-full",
          title: "Architecture diagram shows end-to-end flow clearly",
          speakerNotes: "Explaining the figure in detail for thirty seconds.",
          citations: [],
        },
        {
          id: "bad-3",
          layout: "timeline",
          title: "Pipeline converts raw input into structured output",
          timelineSteps: [],
          speakerNotes: "Explaining each stage clearly.",
          citations: [],
        },
      ],
      [],
      "conference-talk-15m",
    );
    const codes = (flawedReport.issues ?? []).map((i) => i.code);
    expect(codes).toContain("generic_headline");
    expect(codes).toContain("dense_bullets");
    expect(codes).toContain("missing_figure");
    expect(codes).toContain("missing_timeline");
    expect(codes).toContain("missing_notes");
    expect(codes).toContain("missing_citation");
    for (const iss of flawedReport.issues ?? []) {
      expect(iss.suggestedPrompt.length).toBeGreaterThan(10);
    }
  });

  it("lets Deck Studio Agent switch to new themes, update timeline slides, and record before/after title diffs", () => {
    const deck = parseSlideDeckResponse(richLayoutsJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "academic-clean",
      targetLanguage: "English",
    })!;

    const agentResponse = JSON.stringify({
      reply: "Switched deck to Warm Keynote and tightened Slide 3's headline.",
      focusSlideIndex: 2,
      operations: [
        {
          type: "update_deck_meta",
          theme: "warm-keynote",
          reason: "Apply warm editorial theme",
        },
        {
          type: "update_slide",
          slideIndex: 2,
          reason: "Sharper pipeline assertion",
          slide: {
            layout: "timeline",
            title: "Four parallel Transformer stages eliminate sequential RNN bottlenecks",
            timelineSteps: [
              { stepLabel: "01", title: "Positional Encoding", detail: "Sinusoidal order signals" },
              { stepLabel: "02", title: "Multi-Head Attention", detail: "Parallel global mixing" },
              { stepLabel: "03", title: "Residual FFN", detail: "Per-token nonlinear projection" },
            ],
          },
        },
      ],
    });

    const applied = applySlideDeckAgentResponse(deck, agentResponse, papers, 2);
    expect(applied.changed).toBe(true);
    expect(applied.deck.theme).toBe("warm-keynote");
    expect(applied.deck.slides[2]!.timelineSteps).toHaveLength(3);
    const slideAction = applied.actions.find((a) => a.kind === "updated");
    expect(slideAction?.beforeTitle).toContain("Four sequential stages");
    expect(slideAction?.afterTitle).toContain("Four parallel Transformer stages");

    // Verify reasoning effort override resolution
    const profile: ProviderProfile = {
      id: "p1",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.4",
      apiKeyRequired: true,
    };
    const lowCap = resolveSlidesReasoningCapabilities(profile, "low");
    expect(lowCap.reasoningEffort).toBe("low");
    const highCap = resolveSlidesReasoningCapabilities(profile, "high");
    expect(highCap.reasoningEffort).toBe("high");
  });
});

describe("Epic 25 — Round 2 SOTA Slides Studio (Native Vector Charts, Geometry Audit, Custom Accents & Autonomous Tools)", () => {
  const papers = createSamplePapers();
  const figures = createSampleFigures();

  it("parses and exports native vector chart slides (bar, horizontal-bar, line) + custom brand accent across .pptx, Beamer, and Marp", () => {
    const chartDeckJson = JSON.stringify({
      title: "Transformer Quantitative Benchmarks",
      subtitle: "Verified BLEU scaling across architectures",
      authorsLine: "Vaswani et al.",
      venueYear: "NeurIPS 2017",
      slides: [
        {
          layout: "title",
          title: "Transformer Quantitative Benchmarks",
          subtitle: "Verified empirical gains on WMT 2014",
          speakerNotes: "Today we review quantitative WMT 2014 benchmark charts.",
          citations: [],
        },
        {
          layout: "chart",
          eyebrow: "01 · WMT14 EN-DE",
          title: "Transformer (big) outperforms prior neural ensembles by +2.0 BLEU",
          chartData: {
            chartType: "bar",
            title: "WMT 2014 En-De Translation Quality",
            yAxisLabel: "BLEU Score",
            unit: "",
            categories: ["ByteNet", "ConvS2S", "Transformer (base)", "Transformer (big)"],
            series: [
              { name: "Published BLEU", values: [23.75, 25.16, 27.3, 28.4], highlight: true },
            ],
            caption: "Source: Table 1 (p. 3)",
          },
          bullets: [
            "**+2.0 BLEU margin:** Clear gain over the strongest convolutional ensemble.",
            "**3.5 training days:** Achieved at a fraction of recurrent compute cost.",
          ],
          takeawayCallout: "Pure self-attention improves both accuracy and training throughput.",
          speakerNotes: "Walk through each bar from ByteNet up to Transformer big at 28.4 BLEU.",
          citations: [
            { itemKey: "PAPER001", pageNumber: 3, quoteSnippet: "Transformer (big) achieves 28.4 BLEU" },
          ],
        },
        {
          layout: "chart",
          eyebrow: "02 · EFFICIENCY RANKING",
          title: "Horizontal ranking highlights grouped multi-series accuracy gains",
          chartData: {
            chartType: "horizontal-bar",
            title: "Grouped Architecture Comparison",
            unit: "%",
            categories: ["RNMT", "ConvS2S", "Transformer"],
            series: [
              { name: "Base", values: [72.1, 76.4, 84.2] },
              { name: "Big (Ours)", values: [75.8, 79.9, 89.6], highlight: true },
            ],
            caption: "Normalized benchmark score (%)",
          },
          speakerNotes: "Compare Base vs Big variants across model families.",
          citations: [{ itemKey: "PAPER001", pageNumber: 3, quoteSnippet: "Table 1" }],
        },
      ],
    });

    const customAccentHex = "991B1B"; // Crimson University accent
    const deck = parseSlideDeckResponse(chartDeckJson, {
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "academic-clean",
      customAccentHex,
      audienceTone: "executive-pitch",
      visualDensity: "minimal",
      targetLanguage: "English",
    })!;

    expect(deck).not.toBeNull();
    expect(deck.customAccentHex).toBe("991B1B");
    expect(deck.audienceTone).toBe("executive-pitch");
    expect(deck.visualDensity).toBe("minimal");
    expect(deck.slides[1]!.layout).toBe("chart");
    expect(deck.slides[1]!.chartData?.categories).toHaveLength(4);
    expect(deck.slides[1]!.chartData?.series[0]?.values).toEqual([23.75, 25.16, 27.3, 28.4]);

    // Theme resolver harmonizes accentHex + blends custom accentSoftHex
    const resolvedTheme = resolveEffectiveSlideTheme("academic-clean", customAccentHex);
    expect(resolvedTheme.accentHex).toBe("991B1B");
    expect(resolvedTheme.accentSoftHex).not.toBe(SLIDE_THEMES["academic-clean"].accentSoftHex);

    // 1) Offline PowerPoint (.pptx) exports native vector chart shapes + custom crimson accent
    const pptxBytes = exportSlideDeckToPptx(deck);
    const entries = readStoreZipEntries(pptxBytes);
    const dec = new TextDecoder("utf-8");
    const chartSlideXml = dec.decode(entries.get("ppt/slides/slide2.xml")!);
    expect(chartSlideXml).toContain("ChartCardBg");
    expect(chartSlideXml).toContain("ChartBarVal_");
    expect(chartSlideXml).toContain("28.4");
    expect(chartSlideXml).toContain("991B1B");
    const hbarSlideXml = dec.decode(entries.get("ppt/slides/slide3.xml")!);
    expect(hbarSlideXml).toContain("ChartCat1");
    expect(hbarSlideXml).toContain("89.6%");

    // 2) Beamer (.tex) exports custom crimson color & booktabs chart table
    const tex = exportDeckToBeamerTex(deck);
    expect(tex).toContain("\\definecolor{prismAccent}{HTML}{991B1B}");
    expect(tex).toContain("WMT 2014 En-De Translation Quality");
    expect(tex).toContain("28.4");

    // 3) Marp (.md) exports custom crimson CSS & structured markdown table
    const marp = exportDeckToMarpMarkdown(deck);
    expect(marp).toContain("border-left: 4px solid #991B1B;");
    expect(marp).toContain("| Category | Published BLEU |");
    expect(marp).toContain("| Transformer (big) | **28.4** |");
  });

  it("audits deterministic 960x540 visual geometry (optimal / overflow / sparse) and flags missing charts", () => {
    const balancedGeom = auditSlideGeometry(
      {
        id: "g-ok",
        layout: "bullets",
        title: "Self-attention reduces maximum path length between tokens to O(1)",
        bullets: [
          "**Constant path:** Every token attends directly to every other token.",
          "**Full parallelism:** Eliminates sequential recurrent hidden-state dependencies.",
          "**Faster convergence:** Trains in 3.5 days on eight P100 GPUs.",
        ],
        takeawayCallout: "Parallel attention accelerates both training and long-range modeling.",
        speakerNotes: "Explain why O(1) path length matters.",
        citations: [{ id: "c1", itemKey: "PAPER001", pageNumber: 2, pageIndex: 1, quoteSnippet: "O(1)" }],
      },
      1,
    );
    expect(balancedGeom.status).toBe("optimal");
    expect(balancedGeom.fillRatio).toBeGreaterThanOrEqual(0.42);
    expect(balancedGeom.fillRatio).toBeLessThanOrEqual(0.95);

    const overflowSlide = {
      id: "g-over",
      layout: "bullets" as const,
      title:
        "An excessively verbose multi-clause academic slide title that wraps across three full lines on a widescreen slide canvas and leaves far too little vertical breathing room",
      metrics: [
        { value: "28.4", label: "WMT14 En-De" },
        { value: "41.8", label: "WMT14 En-Fr" },
      ],
      bullets: [
        "**Bullet one:** A very long dense sentence describing architectural details, hyperparameter settings, dropout schedules, warmup steps, and Adam beta constants across multiple lines of prose.",
        "**Bullet two:** Another exhaustive paragraph comparing convolutional receptive fields against recurrent gating mechanisms and multi-head scaled dot-product projections across all six encoder layers.",
        "**Bullet three:** Additional ablation metrics spanning label smoothing, beam search width, length penalty tuning, checkpoint averaging, and single-model versus ensemble evaluations.",
        "**Bullet four:** Detailed throughput benchmarks across eight NVIDIA P100 GPUs with byte-pair encoding vocabulary sizes and shared embedding projection weights.",
        "**Bullet five:** Extra overflow analysis covering English constituency parsing generalization under both semi-supervised and WSJ-only training regimes.",
      ],
      takeawayCallout:
        "A long multi-line takeaway callout box adding even more vertical height to an already overflowing canvas.",
      speakerNotes: "Verbose slide.",
      citations: [],
    };
    const overGeom = auditSlideGeometry(overflowSlide, 2);
    expect(overGeom.status).toBe("overflow");
    expect(overGeom.fillRatio).toBeGreaterThan(0.95);

    const sparseSlide = {
      id: "g-sparse",
      layout: "bullets" as const,
      title: "Sparse slide with almost no visual body content",
      bullets: ["Short."],
      speakerNotes: "Needs richer visual structure.",
      citations: [],
    };
    const sparseGeom = auditSlideGeometry(sparseSlide, 3);
    expect(sparseGeom.status).toBe("sparse");

    const missingChartSlide = {
      id: "g-nochart",
      layout: "chart" as const,
      title: "Chart slide missing structured numeric series",
      speakerNotes: "Needs chartData.",
      citations: [],
    };

    const report = computeSlideQualityReport(
      [overflowSlide, sparseSlide, missingChartSlide],
      [],
      "conference-talk-15m",
    );
    expect(report.slideGeometries).toHaveLength(3);
    const issueCodes = (report.issues ?? []).map((i) => i.code);
    expect(issueCodes).toContain("overflow_risk");
    expect(issueCodes).toContain("underfilled_slide");
    expect(issueCodes).toContain("missing_chart");
  });

  it("parses Pass 1 evidenceLedger, injects audienceTone/visualDensity prompts, parses autonomous agent toolCalls, and applies customAccentHex", () => {
    // 1) Audience tone & visual density calibration in planning prompt
    const planMsgs = buildSlideDeckPlanningMessages({
      papers,
      figures,
      preset: "conference-talk-15m",
      theme: "academic-clean",
      customAccentHex: "047857",
      audienceTone: "critical-referee",
      visualDensity: "minimal",
      targetLanguage: "English",
    });
    const combinedPrompt = planMsgs.messages
      .flatMap((m) => m.parts)
      .map((p) => (p.type === "text" ? p.text : ""))
      .join("\n");
    expect(combinedPrompt).toContain("Critical Referee");
    expect(combinedPrompt).toContain("Visual & Minimal");
    expect(combinedPrompt).toContain("evidenceLedger");

    // 2) Structured evidenceLedger parsing in Pass 1 plan response
    const parsedPlan = parseSlideDeckPlanResponse(
      JSON.stringify({
        thesis: "Pure self-attention achieves superior translation quality in less training time.",
        audienceHook: "What if sequence modeling needed zero recurrence?",
        keyFindings: ["28.4 BLEU on WMT14 En-De"],
        evidenceLedger: [
          {
            claim: "Transformer (big) sets 28.4 BLEU on WMT14 En-De",
            metricOrDetail: "28.4 BLEU (+2.0)",
            itemKey: "PAPER001",
            pageNumber: 3,
          },
        ],
        slideBlueprints: [
          {
            slideNumber: 1,
            layout: "title",
            section: "Cover",
            assertionGoal: "Attention Is All You Need",
            visualStrategy: "Hero cover",
          },
          {
            slideNumber: 2,
            layout: "chart",
            section: "Results",
            assertionGoal: "Transformer beats baselines by +2.0 BLEU",
            visualStrategy: "Bar chart from Table 1",
          },
        ],
      }),
      figures,
    );
    expect(parsedPlan).not.toBeNull();
    expect(parsedPlan!.evidenceLedger).toHaveLength(1);
    expect(parsedPlan!.evidenceLedger![0]!.metricOrDetail).toBe("28.4 BLEU (+2.0)");
    expect(parsedPlan!.evidenceLedger![0]!.pageNumber).toBe(3);

    // 3) Autonomous Deck Studio Agent tool call parser
    const toolCalls = parseSlideDeckAgentToolCalls(
      JSON.stringify({
        toolCalls: [
          { tool: "inspect_pdf_pages", itemKey: "PAPER001", pages: [6, 7, 999] },
          { tool: "detect_figures_on_page", pageNumber: 4 },
          { tool: "render_page_for_vision", itemKey: "PAPER001", pageNumber: 2 },
        ],
      }),
      "PAPER001",
    );
    expect(toolCalls).toHaveLength(3);
    expect(toolCalls[0]).toEqual({
      tool: "inspect_pdf_pages",
      itemKey: "PAPER001",
      pages: [6, 7, 80],
    });
    expect(toolCalls[1]).toEqual({
      tool: "detect_figures_on_page",
      itemKey: "PAPER001",
      pageNumber: 4,
    });
    expect(toolCalls[2]).toEqual({
      tool: "render_page_for_vision",
      itemKey: "PAPER001",
      pageNumber: 2,
    });

    // If `operations` are already emitted in the same JSON, toolCalls are ignored so the loop terminates cleanly
    const finishedCalls = parseSlideDeckAgentToolCalls(
      JSON.stringify({
        reply: "Done.",
        toolCalls: [{ tool: "inspect_pdf_pages", pages: [5] }],
        operations: [{ type: "update_deck_meta", customAccentHex: "6D28D9" }],
      }),
      "PAPER001",
    );
    expect(finishedCalls).toEqual([]);

    // 4) Deck Agent applies customAccentHex and chart slide updates
    const baseDeck = parseSlideDeckResponse(
      JSON.stringify({
        title: "Transformer Talk",
        slides: [
          { layout: "title", title: "Attention Is All You Need", speakerNotes: "Intro." },
          { layout: "bullets", title: "Background", bullets: ["RNNs are sequential."], speakerNotes: "Context." },
          { layout: "bullets", title: "Method", bullets: ["Self-attention mixes tokens."], speakerNotes: "Method." },
          { layout: "bullets", title: "Ablation", bullets: ["Multi-head matters."], speakerNotes: "Ablation." },
          { layout: "bullets", title: "Results", bullets: ["Transformer reaches 28.4 BLEU."], speakerNotes: "Results." },
        ],
      }),
      {
        papers,
        figures,
        preset: "conference-talk-15m",
        theme: "academic-clean",
        targetLanguage: "English",
      },
    )!;
    const agentOut = applySlideDeckAgentResponse(
      baseDeck,
      JSON.stringify({
        reply: "Applied royal violet accent and converted Slide 5 to a native bar chart.",
        focusSlideIndex: 4,
        operations: [
          { type: "update_deck_meta", customAccentHex: "#6D28D9", reason: "Apply violet accent" },
          {
            type: "update_slide",
            slideIndex: 4,
            reason: "Visualize BLEU results as vector chart",
            slide: {
              layout: "chart",
              title: "Transformer reaches 28.4 BLEU while training in 3.5 days",
              chartData: {
                chartType: "bar",
                title: "WMT14 En-De BLEU",
                categories: ["ByteNet", "ConvS2S", "Transformer (big)"],
                series: [{ name: "BLEU", values: [23.75, 25.16, 28.4], highlight: true }],
              },
            },
          },
        ],
      }),
      papers,
      4,
    );
    expect(agentOut.changed).toBe(true);
    expect(agentOut.deck.customAccentHex).toBe("6D28D9");
    expect(agentOut.deck.slides[4]!.layout).toBe("chart");
    expect(agentOut.deck.slides[4]!.chartData?.series[0]?.values[2]).toBe(28.4);
  });
});
