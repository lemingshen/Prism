import { withBase } from "@rspress/core/runtime";
import type { JSX } from "react";
import type { DocLang } from "./DocFlagIcons";
import { DocScreenshot } from "./DocScreenshot";
import { SupportCard } from "./SupportCard";

declare const __PRISM_VERSION__: string;

export type HomeLang = DocLang;

type FeatureIconKey = "models" | "citations" | "matrix" | "skills" | "writing" | "privacy";

interface HomeFeatureItem {
  icon: FeatureIconKey;
  title: string;
  desc: string;
  link: string;
}

interface HomeSpotlightItem {
  mediaName: string;
  eyebrow: string;
  title: string;
  desc: string;
  points: string[];
  link: string;
  linkLabel: string;
  mediaTitle: string;
  mediaHint: string;
}

interface HomeCopy {
  metaLine: string;
  heroShotTitle: string;
  heroShotCaption: string;
  heroShotHint: string;
  providersLabel: string;
  spotlightsEyebrow: string;
  spotlightsTitle: string;
  spotlightsDesc: string;
  spotlights: HomeSpotlightItem[];
  featuresEyebrow: string;
  featuresTitle: string;
  featuresDesc: string;
  features: HomeFeatureItem[];
  quickStartEyebrow: string;
  quickStartTitle: string;
  quickStartDesc: string;
  steps: Array<{ num: string; title: string; desc: string }>;
  whyEyebrow: string;
  whyTitle: string;
  whyDesc: string;
  bento: Array<{ tag: string; title: string; desc: string }>;
  ctaTitle: string;
  ctaDesc: string;
  ctaPrimary: string;
  ctaSecondary: string;
  guidePrefix: string;
}

function FeatureGlyph({ kind }: { kind: FeatureIconKey }): JSX.Element {
  switch (kind) {
    case "models":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4" y="4" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
          <rect
            x="14"
            y="4"
            width="6"
            height="6"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <rect
            x="9"
            y="14"
            width="6"
            height="6"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M7 10V12H17V10M12 12V14"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "citations":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M12 2V5M12 19V22M2 12H5M19 12H22"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
    case "matrix":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect
            x="3.5"
            y="4.5"
            width="17"
            height="15"
            rx="2"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path
            d="M3.5 9.5H20.5M3.5 14.5H20.5M9.5 4.5V19.5M15 9.5V19.5"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      );
    case "skills":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3L14.2 8.8L20 11L14.2 13.2L12 19L9.8 13.2L4 11L9.8 8.8L12 3Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M18.5 16.5L19.3 18.7L21.5 19.5L19.3 20.3L18.5 22.5L17.7 20.3L15.5 19.5L17.7 18.7L18.5 16.5Z"
            fill="currentColor"
          />
        </svg>
      );
    case "writing":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M14 3.5H6.5C5.4 3.5 4.5 4.4 4.5 5.5V18.5C4.5 19.6 5.4 20.5 6.5 20.5H17.5C18.6 20.5 19.5 19.6 19.5 18.5V9L14 3.5Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M14 3.5V9H19.5M8.5 13H15.5M8.5 16.5H13"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "privacy":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3L19 6V11.5C19 16.1 16 19.7 12 21C8 19.7 5 16.1 5 11.5V6L12 3Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
          <path
            d="M9 12L11 14L15.2 9.8"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

const COPY: Record<HomeLang, HomeCopy> = {
  en: {
    metaLine: "Zotero 7–10  ·  BYOK & Local LLMs  ·  Zero Telemetry  ·  MIT",
    heroShotTitle: "Zotero Reader · Prism Workspace",
    heroShotCaption:
      "Read PDFs, EPUBs, and Web Snapshots alongside Prism with grounded click-to-jump inline citations.",
    heroShotHint:
      "Drop a full Zotero + Prism screenshot or a short 10–15s walkthrough clip showing Prism embedded next to a PDF.",
    providersLabel: "Works seamlessly with",
    spotlightsEyebrow: "In Action",
    spotlightsTitle: "Designed for every stage of your literature workflow",
    spotlightsDesc:
      "From deep reading and cross-paper extraction to manuscript writing and library hygiene.",
    spotlights: [
      {
        mediaName: "citations-hover-jump",
        eyebrow: "Grounded Reading",
        title: "Verify every claim with one click",
        desc: "Compact green numbered badges sit right inside assistant prose for Zotero library passages (hover for quote, click to jump & flash-highlight), while external web and arXiv citations appear as distinct inline link-chain icon chips synced with the bottom Sources list.",
        points: [
          "Works across PDF, EPUB, and HTML Web Snapshots — plus Automatic Vision OCR that embeds selectable Unicode text into scanned PDFs",
          "Persistent Prism Brief card right in Zotero's Item Info Pane & Crop-to-Chat for figures and equations",
          "Interactive Equation & Figure X-Ray Lens (/xray): clickable KaTeX symbol definitions, numbered figure pins & verified [p. N] PDF jumps",
          "Highlight any assistant reply or PDF passage to Quote, get an instant high-level intuitive Explain, or open an ephemeral Side Question drawer",
          "Page-Synced Bilingual PDF Companion (/bilingual-read): zero-AI-token Google / Bing / DeepL / local LibreTranslate APIs, geometry-aware academic paragraph segmentation, KaTeX math protection & click-to-highlight PDF jumps alongside Chat and Code Repo",
        ],
        link: "/guide/reading-and-chat",
        linkLabel: "Explore Reading & Citations →",
        mediaTitle: "Inline Citations & Flashing PDF Jump",
        mediaHint:
          "Record hovering an inline citation badge and clicking it to jump and flash-highlight the exact passage in Zotero.",
      },
      {
        mediaName: "bilingual-read",
        eyebrow: "Bilingual Reading",
        title: "Read papers synchronously in two languages — with zero AI tokens",
        desc: "Toggle the Bilingual pill in the Context Bar to turn Prism into a scroll-synced academic PDF translator powered by free zero-key Google / Bing / MyMemory, BYOK DeepL / Azure / Google Cloud, or 100% offline local LibreTranslate.",
        points: [
          "Geometry-aware academic segmentation strips headers, footers, figure labels, Algorithm blocks & broken-CMap gibberish while isolating captions and stitching cross-column paragraphs cleanly",
          "Shields inline/display LaTeX for offline KaTeX rendering, caches pages locally (< 10 ms revisit), and lets you click any translated paragraph to highlight the original PDF passage",
          "Lives in a unified 3-mode sidebar alongside Chat and Code Repo — background tasks stay alive across switches, and PDF Reader selections auto-return to Chat",
        ],
        link: "/guide/bilingual-read",
        linkLabel: "Explore Bilingual PDF Companion →",
        mediaTitle: "Prism — Page-Synced Bilingual PDF Companion (/bilingual-read)",
        mediaHint:
          "Dedicated Bilingual PDF Reading Companion showing active Context Bar Bilingual & Code Repo pills, compact toolbar, isolated figure caption, and paragraph-aligned academic translations.",
      },
      {
        mediaName: "deep-research",
        eyebrow: "Autonomous Deep Research",
        title: "Hybrid Zotero PDF + academic web surveys with verifiable evidence",
        desc: "Launch /deep-research from Studios ▾ or any collection to plan editable sub-questions, deep-read your local Zotero PDFs alongside OpenAlex, arXiv, Semantic Scholar, PubMed & Crossref, and synthesize a publication-grade report.",
        points: [
          "3 scopes (Zotero Library Only, Selected Collections + Web, Entire Library + Web) & 3 formats (Literature Survey, Method Comparison, Grant Brief) with editable 4–7 sub-question plans",
          "Interactive Report with green [N] Zotero PDF jumps & circular web chips, filterable Evidence Ledger, and Discovered Papers with atomic 1-click Batch Import (+ Undo)",
          "Exports to Overleaf LaTeX, Cited .bib, Obsidian, Word .docx & Research Canvas — with fail-closed Privacy Guardrails locking protected runs to local LLM + Library Only",
        ],
        link: "/guide/deep-research",
        linkLabel: "Explore Autonomous Deep Research →",
        mediaTitle: "Prism — Hybrid Zotero + Web Autonomous Deep Research (/deep-research)",
        mediaHint:
          "Autonomous Deep Research report card with Studios ▾ menu, 3-column KPIs, Report / Evidence Ledger / Discovered Papers tabs, green PDF citation badges, and web link chips.",
      },
      {
        mediaName: "citation-graph",
        eyebrow: "Citation Graph",
        title: "Explore references, citations & co-citation clusters visually",
        desc: "Seed the dedicated Citation & Related-Work Graph window with 1–10 papers or any collection to map foundational references, forward citations, and missing literature—without paid graph subscriptions.",
        points: [
          "Citation Flow (References ← Seed → Cited By via Dagre), Force Cluster & Timeline (d3-force) on an offline Cytoscape.js canvas with color-coded arrows",
          "Bidirectional OpenAlex + Crossref + OpenCitations + Semantic Scholar backfill (7-day cache) or 100% offline Local Library mode enforced by Privacy Guardrails",
          "Split References & Cited By Inspector with cached Prism Briefs, marquee lasso selection, and 1-click Compare, Matrix, or atomic OA PDF Import",
        ],
        link: "/guide/synthesis-and-writing",
        linkLabel: "Explore Citation Graph →",
        mediaTitle: "Prism Citation & Related-Work Graph",
        mediaHint:
          "Interactive Citation & Related-Work Graph window showing seed, in-library, and missing nodes with the paper Inspector.",
      },
      {
        mediaName: "contradiction-radar",
        eyebrow: "Contradiction Radar",
        title: "Surface consensus & conflicts backed by verbatim quotes",
        desc: "Analyze 2–30 papers or an entire collection to separate Direct Contradictions, Conditional Divergences, and Consensus—with every claim audited against real PDF text.",
        points: [
          "Strict verbatim verification drops ungrounded claims and shows a 100% grounded audit badge",
          "Side-by-side paper positions with experimental conditions, open questions & clickable page-jump chips",
          "One-click Related Work & Discussion paragraph drafts with LaTeX, Obsidian, BibTeX & Word (.docx) export",
        ],
        link: "/guide/synthesis-and-writing",
        linkLabel: "Explore Contradiction Radar →",
        mediaTitle: "Cross-Paper Contradiction & Consensus Radar",
        mediaHint:
          "Contradiction & Consensus Radar cards showing stance tabs, grounding badge, side-by-side positions, and page-jump chips.",
      },
      {
        mediaName: "extraction-matrix",
        eyebrow: "Multi-Paper Synthesis",
        title: "Turn dozens of papers into a structured matrix",
        desc: "Launch the dedicated Research Extraction Matrix window to pull custom columns across up to 35 papers—with clickable page citations in every cell, direct Contradiction Radar handoff, and instant offline exports.",
        points: [
          "Library-wide paper picker, reusable column templates & pop-out Large View",
          "Saved matrix history plus 1-click Detect Contradictions handoff straight from extracted rows",
          "One-click export to Excel (.xlsx), Word (.docx), CSV, Markdown, or Zotero Notes",
        ],
        link: "/guide/synthesis-and-writing",
        linkLabel: "Explore Extraction Matrix →",
        mediaTitle: "Standalone Research Extraction Matrix",
        mediaHint:
          "Record or capture the standalone Extraction Matrix window extracting custom columns with clickable page badges.",
      },
      {
        mediaName: "slides-studio-figure-detect",
        eyebrow: "Slides Studio",
        title: "Turn papers into presentation-ready 16:9 decks",
        desc: "Launch the standalone Paper-to-Slides & Journal Club Studio (from Zotero's Tools menu or sidebar) to search 1–5 papers, calibrate Audience Tone & Density, optionally edit a Storyboard Plan, and craft 960×540 WYSIWYG decks across 12 layouts (incl. native Vector Charts) & 6 themes + 8 custom accents—with an autonomous tool-using Deck Agent.",
        points: [
          "Standalone Studio Hub with Zotero library search, Audience Tone & Visual Density calibration, Plan-First Storyboard review, and searchable Saved Decks Library",
          "12 academic layouts (incl. Native Vector Bar/Line Charts, Timelines, KPI Dashboards & Full Exhibits), 6 themes + 8 brand accents, 960×540 WYSIWYG scaling, Outline rail, Grid Sorter & Undo/Redo",
          "Autonomous tool-using Deck Agent (inspect PDF pages, auto-crop figures & inspect with Vision), PPTEval visual-balance telemetry, Presenter View timer, and offline OMML .pptx / Beamer / Marp / Talk Script exports",
        ],
        link: "/guide/slides-studio",
        linkLabel: "Explore Paper-to-Slides Studio →",
        mediaTitle: "Prism Paper-to-Slides & Journal Club Studio",
        mediaHint:
          "Three-pane Slides Studio workspace showing the 16:9 canvas, auto-cropped figures, speaker notes, and Agent / Content / Figures tabs.",
      },
      {
        mediaName: "toy-repro-lab",
        eyebrow: "Math Audit & Toy Lab",
        title: "Verify paper numbers & run synthetic toy notebooks in one click",
        desc: "Audit reported table averages, relative vs. absolute % gains, split sums, and F1 harmonic mean with /audit-numbers, or generate a sandbox-validated nbformat: 4 Jupyter Notebook (.ipynb) implementing the paper's core equation or algorithm via /toy-repro.",
        points: [
          "Dual-layer verification: provider Code Execution sandbox + offline deterministic arithmetic engine with clickable [p. N] PDF jumps",
          "Interactive 3-column KPI scoreboard, adaptive Reported → Computed diff rows, and live 5-stage progress feedback",
          "Strict nbformat: 4 .ipynb packaging with automatic sandbox auto-repair, inline & embedded PNG sanity-check plots, cell preview, and atomic Save to Zotero",
        ],
        link: "/guide/math-audit-and-toy-lab",
        linkLabel: "Explore Math Audit & Toy Lab →",
        mediaTitle: "One-Click Toy Reproduction Lab (/toy-repro .ipynb)",
        mediaHint:
          "Toy Reproduction Lab card with Sandbox Verified status, nbformat v4 .ipynb actions, inline matplotlib sanity-check plots, and verified stdout.",
      },
      {
        mediaName: "field-pulse",
        eyebrow: "Weekly Field Pulse",
        title: "Personalized zero-key new-paper radar for your collections",
        desc: "Watch 1–5 Zotero collections to discover newly published papers citing your core references or matching your Tier 1 semantic centroid across OpenAlex, arXiv, Semantic Scholar, and PubMed—with zero API keys and fail-closed Privacy Guardrail exclusion.",
        points: [
          "Multi-signal personalization: local TF-IDF + highlight fingerprints, Rocchio-adapted Tier 1 centroids, focus presets & 4-slider weights, Boost/Muted topics, Followed Authors & Preferred Venues",
          "Forward-citation radar ('Cites your library'), full-library deduplication, live per-source telemetry, transparent score breakdowns & reason-weighted Dismiss memory",
          "Atomic single or batch Import to Zotero with OA PDF resolution, auto-filing into matched collections & strictly opt-in weekly checks (off by default)",
        ],
        link: "/guide/field-pulse",
        linkLabel: "Explore Weekly Field Pulse →",
        mediaTitle: "Prism — Weekly Field Pulse (/pulse)",
        mediaHint:
          "Two-pane Weekly Field Pulse studio showing watched collections, personalization presets/topics, live zero-key source status pills, and ranked digest cards citing your library.",
      },
      {
        mediaName: "research-canvas",
        eyebrow: "Research Canvas",
        title: "Think spatially across papers, live PDF quotes & figures",
        desc: "Arrange Paper cards (with cached Prism Briefs), live-linked PDF highlights, figure crops, Markdown + KaTeX sticky notes, and Group/Cluster/Contradiction frames on a 60fps infinite whiteboard natively synced via Zotero and lossless-compatible with Obsidian .canvas.",
        points: [
          "Slide-over Zotero Library drawer with 'On board' deduplication badges, direct Zotero drag-and-drop, curved directional semantic arrows, ⌘F Quick-Find & interactive Minimap",
          "AI Auto-Cluster (Tier 1 semantic vectors or offline TF-IDF) & Synthesize Selected Region (Draft on Canvas or Open in Chat) protected by fail-closed Privacy Guardrails",
          "Conflict-free Zotero Workspace sync (_ai_canvas_store), lossless Obsidian .canvas (JSON Canvas 1.0) import/export with zotero:// deep links, plus offline SVG & Markdown outlines",
        ],
        link: "/guide/research-canvas",
        linkLabel: "Explore Research Canvas →",
        mediaTitle: "Prism — Spatial Research Canvas (/canvas)",
        mediaHint:
          "Standalone 60fps Research Canvas window showing the Zotero Library drawer with On board badges, Paper cards with Open PDF links, KaTeX notes, a dashed Theme Group frame, and Minimap.",
      },
      {
        mediaName: "code-bridge",
        eyebrow: "Paper ↔ Code Companion",
        title: "Map equations to official source lines & catch config drift",
        desc: "Automatically discover official GitHub, GitLab, Hugging Face, Codeberg & Bitbucket repositories—even when hidden in PDF hyperlinks or project pages—and explore equations, source lines, and Paper vs. Code hyperparameters inside a dedicated Code Repo sidebar panel without cluttering Chat.",
        points: [
          "Dedicated Code Repo workspace alongside Chat & Bilingual Read: instant cached report reuse, zero chat clutter, background-safe switching, and automatic return to Chat on PDF Reader actions",
          "Deep local-first discovery (PDF clickable link annotations, PDF text, child notes) + zero-key project-page, Hugging Face Papers & arXiv fallbacks with live Context Bar 'Code Repo' pill",
          "Verified Equation & Algorithm ↔ Source Line mappings ([p. N] PDF jumps + remote #L links), deterministic + LLM Hyperparameter Audit, offline Code Explorer, Reproducibility checklist & fail-closed Privacy Guardrails",
        ],
        link: "/guide/code-bridge",
        linkLabel: "Explore Paper ↔ Code Companion →",
        mediaTitle: "Prism — Paper ↔ Code Repository Companion (/code-bridge)",
        mediaHint:
          "Interactive Code Bridge card with Context Bar Code Repo pill, 3-column Hyperparameter Audit KPIs, verified [p. N] PDF jump, and line-numbered source snippet.",
      },
      {
        mediaName: "library-prism-actions",
        eyebrow: "Library & Writing",
        title: "Right-click workflows & publication-ready copy",
        desc: "Trigger 17 customizable Prism Actions straight from Zotero's Library menu—including Paper-to-Slides Studio, SOTA Benchmark Explorer, Math & Table Audit, Toy Reproduction Lab (.ipynb), Batch Paper Triage, Citation Graph, and Contradiction Radar—and copy any response as Overleaf LaTeX, Obsidian / Pandoc, or Cited BibTeX.",
        points: [
          "Paper-to-Slides & Journal Club Studio: Deep Studio Agent (planning, vision & self-critique) + built-in Agent chat with Undo & native OMML .pptx / Beamer / Marp exports",
          "Quick Command Palette (⌘K / Ctrl+K), up to 4 starred favorite model pills & Chat Outline with pinned findings",
          "Batch Paper Triage (1–20 imports) in one atomic Approval Card + /highlights-outline with clickable zotero:// links",
          "Automatic Better BibTeX citekey detection & independent /translate target language",
        ],
        link: "/guide/synthesis-and-writing",
        linkLabel: "Explore Prism Actions & Export →",
        mediaTitle: "Prism Actions & Academic Copy Formats",
        mediaHint:
          "Capture or record right-clicking a Zotero library item (Prism Actions ▸) or copying as LaTeX / Obsidian.",
      },
      {
        mediaName: "skills-and-approval-card",
        eyebrow: "Safe Automation",
        title: "Reusable / skills with Preview, Approve & Undo",
        desc: "Run 20+ built-in SKILL.md workflows or connect external MCP servers—every highlight, note, metadata fix, tag, or collection edit previews inline and stays atomically undoable.",
        points: [
          "Per-tool approval policy: Ask approval or Auto-execute",
          "Built-in zero-key academic search across OpenAlex, arXiv, Crossref, PubMed & more",
          "Fail-closed Local-Only Privacy Guardrail for confidential tags & collections",
        ],
        link: "/guide/skills-and-mcp",
        linkLabel: "Explore Skills, Tools & MCP →",
        mediaTitle: "Slash Skills & Inline Approval Card",
        mediaHint:
          "Record triggering a / skill or approving & undoing a proposed Zotero annotation/tag edit inline.",
      },
    ],
    featuresEyebrow: "Capabilities",
    featuresTitle: "Everything you need to read, verify, and write",
    featuresDesc:
      "Thoughtfully integrated into Zotero's native library and reader without leaving your research flow.",
    features: [
      {
        icon: "models",
        title: "BYOK, Local Models & Code Exec",
        desc: "Connect OpenAI, Claude, Gemini, DeepSeek, OpenRouter, or local Ollama and LM Studio with task routing, prompt caching, and native sandbox code execution.",
        link: "/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "X-Ray, Code Bridge, Audit & Toy Lab",
        desc: "Decode equations & figures with X-Ray overlays, map paper equations to official GitHub / GitLab / Hugging Face / Codeberg / Bitbucket source lines & audit config mismatches (/code-bridge), verify table math (/audit-numbers), and generate synthetic Jupyter notebooks (/toy-repro .ipynb).",
        link: "/guide/code-bridge",
      },
      {
        icon: "matrix",
        title: "Deep Research, Graph, Canvas & Field Pulse",
        desc: "Run Hybrid Zotero + Academic Web Deep Research (/deep-research) with editable plans, Evidence Ledgers & batch import, explore citation graphs, map live quotes on the 60fps Research Canvas (/canvas), plot SOTA/Pareto frontiers, and track new papers with Weekly Field Pulse (/pulse).",
        link: "/guide/deep-research",
      },
      {
        icon: "skills",
        title: "Prism Actions & / Skills",
        desc: "Customize Library right-click workflows, run 25 SKILL.md commands, connect MCP servers from Quick Templates with OAuth 2.1 & in-chat reconnect, or send papers to ChatGPT/Claude/Gemini web.",
        link: "/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "Slides Studio, LaTeX & BibTeX",
        desc: "Turn papers into assertion-evidence slides via a multi-pass Deep Studio Agent (planning, figure vision & self-critique) with offline .pptx / Beamer / Marp exports, or copy Overleaf LaTeX, Obsidian, and .bib.",
        link: "/guide/slides-studio",
      },
      {
        icon: "privacy",
        title: "Fail-Closed Privacy & Undo",
        desc: "Keep keys OS-encrypted locally, block cloud calls on confidential tags or collections, and undo any Zotero write atomically.",
        link: "/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "Quick Start",
    quickStartTitle: "From install to cited answers in two minutes",
    quickStartDesc: "No account sign-up. No cloud middleman. Just Zotero and your chosen model.",
    steps: [
      {
        num: "01",
        title: "Install the .xpi",
        desc: "Download the latest release and install via Zotero's Tools → Plugins. Future versions update in one click inside Prism Settings.",
      },
      {
        num: "02",
        title: "Connect a Key or Ollama",
        desc: "Press Cmd/Ctrl + J to open Prism and add any cloud API key or local loopback server. Credentials stay OS-encrypted on your machine.",
      },
      {
        num: "03",
        title: "Read, Extract & Cite",
        desc: "Ask grounded questions across papers, crop figures directly into chat, build comparison matrices, and paste clean citations into LaTeX or Obsidian.",
      },
    ],
    whyEyebrow: "Architecture",
    whyTitle: "Local-first rigor researchers can trust",
    whyDesc:
      "Built for unpublished manuscripts, grant drafts, and long-term libraries without vendor lock-in.",
    bento: [
      {
        tag: "Credentials",
        title: "OS-Encrypted Local-Only Storage",
        desc: "API keys, MCP bearer tokens, and OAuth 2.1 access/refresh tokens live exclusively in Zotero's Login Manager—never synced across devices and never included in settings backups.",
      },
      {
        tag: "Guardrail",
        title: "Fail-Closed Confidential Protection",
        desc: "Protect tags or collections (including nested subcollections) so Prism blocks cloud requests before anything leaves your computer, with one-click local fallback.",
      },
      {
        tag: "Safety",
        title: "Preview → Approve → Commit + Undo",
        desc: "Highlights, notes, metadata updates, tags, and collections are previewed inline before writing and remain atomically undoable.",
      },
      {
        tag: "Sync & Updates",
        title: "Native Zotero Sync & SHA-512 Verification",
        desc: "Tree chats, uploaded/generated files, and Prism Briefs sync natively via Zotero Storage / WebDAV or Data Sync, with multilingual changelogs and SHA-512 verified updates.",
      },
    ],
    ctaTitle: "Bring calm, verifiable AI to your Zotero library",
    ctaDesc:
      "Read the concise user guide to configure models, master click-to-jump citations, and customize Prism for your field.",
    ctaPrimary: "Get Started",
    ctaSecondary: "Download Latest .xpi",
    guidePrefix: "/guide/getting-started",
  },
  "zh-CN": {
    metaLine: "Zotero 7–10  ·  BYOK 与本地大模型  ·  零遥测  ·  MIT 开源",
    heroShotTitle: "Zotero 阅读器 · Prism 科研工作台",
    heroShotCaption: "在 PDF、EPUB 与网页快照旁直接对话，点击行内引用角标精准跳转并高亮原文。",
    heroShotHint: "可放入 Zotero + Prism 完整界面截图，或一段 10–15 秒的精读演示视频。",
    providersLabel: "无缝兼容主流模型与本地引擎",
    spotlightsEyebrow: "实战演示",
    spotlightsTitle: "覆盖科研文献阅读与写作的每一个环节",
    spotlightsDesc: "从单篇深度精读、跨论文证据抽取，到论文写作导出与文献库自动化整理。",
    spotlights: [
      {
        mediaName: "citations-hover-jump",
        eyebrow: "可溯源精读",
        title: "每一条结论，一点直达原文",
        desc: "Zotero 文献引文以绿色数字角标直接嵌入正文（悬停预览原文，点击直达闪烁高亮），外部网页与 arXiv 来源则以独立圆形链接图标就地标注并与底部 Sources 列表悬停联动。",
        points: [
          "完整支持 PDF、EPUB 与网页快照，内置自动视觉 OCR 并可将可选中 Unicode 文本层直接嵌入扫描版 PDF",
          "Zotero 文献信息面板原生内置同步的 Prism 速览卡片，并支持框选图表与公式识图",
          "交互式公式与图表 X-Ray 透视镜（/xray）：可点击 KaTeX 符号溯源、编号图表锚点与核验 PDF 页码跳转",
          "选中 AI 回复或 PDF 文本即可一键「引用」、通俗直观「解释」，或开启独立临时「旁白提问」浮窗",
          "页同步双语 PDF 阅读伴侣（/bilingual-read）：默认零 AI Token 的 Google / Bing / DeepL / 本地 LibreTranslate API、几何感知学术分段、KaTeX 公式保护与点击段落回跳 PDF，与对话及代码仓库三模式无冲突切换",
        ],
        link: "/zh-CN/guide/reading-and-chat",
        linkLabel: "探索精读与引用跳转 →",
        mediaTitle: "行内引用角标与 PDF 闪烁高亮跳转",
        mediaHint: "可录制悬停引用角标查看摘录并点击跳转到 PDF 闪烁高亮的短片，或放入对应截图。",
      },
      {
        mediaName: "bilingual-read",
        eyebrow: "双语伴读",
        title: "零 AI Token 同步双语精读，学术排版精准分段",
        desc: "点击上下文栏「双语」胶囊即可开启随 PDF 翻页自动同步的翻译伴侣，默认采用免密钥 Google / 必应 / MyMemory 专用翻译 API，也支持 DeepL / Azure / Google Cloud 与 100% 离线本地 LibreTranslate。",
        points: [
          "几何感知学术分段精准过滤页眉页脚、图内标签、算法伪代码与乱码，严格隔离图注并自动拼接跨栏续段",
          "离线 KaTeX 公式保护、本地毫秒级磁盘缓存与下一页预取，点击任意译文段落即可回跳并闪烁高亮 PDF 原文",
          "与普通对话、独立代码仓库组成三模式无冲突侧边栏：切屏后台不中断，PDF 划词提问自动切回对话",
        ],
        link: "/zh-CN/guide/bilingual-read",
        linkLabel: "探索页同步双语阅读伴侣 →",
        mediaTitle: "Prism — 页同步双语 PDF 阅读伴侣（/bilingual-read）",
        mediaHint:
          "展示上下文栏双语与代码仓库胶囊、简洁工具栏、独立图注与精准分段学术双语对照的侧边栏伴读视图。",
      },
      {
        mediaName: "deep-research",
        eyebrow: "自主深度研究",
        title: "融合私有 Zotero PDF 与开放学术网络的自主深度调研",
        desc: "从 Studios ▾ 或任意分类启动 /deep-research：编辑子问题计划，联合检索本地语义索引与 OpenAlex / arXiv / Semantic Scholar / PubMed / Crossref，逐页深读本地 PDF 并产出带可核验证据台账的长篇综述。",
        points: [
          "支持 3 种检索范围（纯本地文献库 / 指定分类+网络 / 全库+网络）与 3 种体裁（技术文献综述 / 方法横向对比 / 基金简报），运行前可自由编辑 4–7 个子问题",
          "交互式报告内置绿色 [N] Zotero PDF 页码跳转与圆形网页来源角标、可筛选证据台账，以及去重后的一键批量导入（含原子审批 + 撤销）",
          "支持 Overleaf LaTeX / 引用 .bib / Obsidian / Word .docx 与发送至研究白板，命中隐私护栏时自动锁定本地模型与零外网检索",
        ],
        link: "/zh-CN/guide/deep-research",
        linkLabel: "探索自主深度研究 →",
        mediaTitle: "Prism — 混合 Zotero + 学术网络自主深度研究（/deep-research）",
        mediaHint:
          "展示 Studios ▾ 菜单、3 列研究指标、报告/证据台账/新论文标签页、绿色 PDF 引用角标与对比表格的深度研究卡片。",
      },
      {
        mediaName: "citation-graph",
        eyebrow: "引文图谱",
        title: "可视化探索参考文献、后续引用与共被引集群",
        desc: "从 1–10 篇种子论文或整个分类启动独立引文与相关文献图谱窗口，直观梳理奠基工作、最新跟进与尚未入库的遗漏文献——零付费订阅。",
        points: [
          "引文脉络（Dagre 左参考文献 ← 种子 → 右施引文献）、力导向聚类与年份时间轴（d3-force）三布局，基于离线 Cytoscape.js 彩色方向箭头渲染",
          "免密钥 OpenAlex + Crossref + OpenCitations + Semantic Scholar 双向补全（7 天缓存），涉密文献由隐私护栏自动切换 100% 离线本地库模式",
          "详情面板分栏展示「参考文献」与「施引文献」及已缓存 Prism 速览，支持套索多选与一键对比、加入矩阵或撤销导入 OA PDF",
        ],
        link: "/zh-CN/guide/synthesis-and-writing",
        linkLabel: "探索引文图谱 →",
        mediaTitle: "Prism 引文与相关文献图谱",
        mediaHint: "独立引文与相关文献图谱窗口，展示种子节点、库内已有与未入库文献以及右侧详情面板。",
      },
      {
        mediaName: "contradiction-radar",
        eyebrow: "共识与矛盾雷达",
        title: "跨论文识别共识与分歧，每条论断逐字核验",
        desc: "一键综合分析 2–30 篇论文或整个分类文件夹，精准区分直接矛盾、条件分歧与达成共识——所有立场均经 PDF 原文严格核验。",
        points: [
          "确定性逐字核验自动剔除无原文依据论断，顶部透明显示 100% 依据核验徽标",
          "并排展示各论文立场、实验条件、待解研究问题与可点击 p. N 原文跳页徽标",
          "一键起草 Related Work / Discussion 段落，支持 LaTeX、Obsidian、BibTeX 与 Word (.docx) 导出",
        ],
        link: "/zh-CN/guide/synthesis-and-writing",
        linkLabel: "探索共识与矛盾雷达 →",
        mediaTitle: "跨论文共识与矛盾雷达",
        mediaHint: "跨论文共识与矛盾雷达卡片，展示立场标签页、核验徽标、并排论据卡片与页码跳转按钮。",
      },
      {
        mediaName: "extraction-matrix",
        eyebrow: "多论文综述",
        title: "将数十篇文献一键沉淀为结构化对比矩阵",
        desc: "在独立的科研抽取矩阵窗口中跨多达 35 篇论文批量抽取自定义维度——每个单元格附带可点击页码溯源，并可直连矛盾雷达或离线导出。",
        points: [
          "全库论文选择器、自由定制列模板与大屏独立阅览视图",
          "自动保存矩阵历史，并可一键将已抽取文献送入「检测矛盾与共识」",
          "一键导出 Excel (.xlsx)、Word (.docx)、CSV、Markdown 或 Zotero 笔记",
        ],
        link: "/zh-CN/guide/synthesis-and-writing",
        linkLabel: "探索科研抽取矩阵 →",
        mediaTitle: "独立科研抽取矩阵窗口",
        mediaHint: "可录制在独立矩阵窗口中选择论文、抽取对比列并导出表格的演示视频或截图。",
      },
      {
        mediaName: "slides-studio-figure-detect",
        eyebrow: "幻灯片工作室",
        title: "将论文直接转化为可直接上台汇报的 16:9 学术演示文稿",
        desc: "从 Zotero「工具」菜单或侧边栏直接打开独立的论文转幻灯片与组会汇报工作室：支持文库搜索选论文、受众风格与密度校准、交互式分镜审阅、12 种学术版式（含原生矢量数据图表）与 6 套主题 + 8 种品牌强调色、960×540 真所见即所得画布，以及可自主调用 PDF 工具的内置智能体。",
        points: [
          "独立工作室主页：内置 Zotero 文库搜索、受众语气与信息密度校准、交互式「先规划后生成」分镜审阅及可搜索文稿库",
          "12 种学术版式（含原生柱状/折线数据图表、流程时间线、KPI 看板与全宽大图）、6 套主题 + 8 种强调色、960×540 真比例缩放、大纲/缩略图切换、网格排序与全局撤销/重做",
          "自主工具调用型智能体（深读指定 PDF 页、自动裁图、Vision 审阅）、PPTEval 溢出/平衡诊断、计时演讲者视图及 100% 离线原生 OMML .pptx / Beamer / Marp / 逐字稿导出",
        ],
        link: "/zh-CN/guide/slides-studio",
        linkLabel: "探索论文转幻灯片工作室 →",
        mediaTitle: "Prism 论文转幻灯片与组会汇报工作室",
        mediaHint: "三栏幻灯片工作室界面，展示 16:9 画布、自动裁切图表、演讲备注与 Agent / 内容 / 图表面板。",
      },
      {
        mediaName: "toy-repro-lab",
        eyebrow: "数值核查与复现实验",
        title: "一键审计论文数据并生成可运行的合成数据复现实验",
        desc: "使用 /audit-numbers 自动核查表格均值、相对与绝对百分比增幅、样本划分总和及 F1 调和均值；或使用 /toy-repro 一键生成沙箱验跑、严格符合 nbformat: 4 的自包含 Jupyter Notebook（.ipynb）。",
        points: [
          "云端代码执行沙箱 + 本地确定性算术引擎双层校验，每条发现均附可点击 [p. N] PDF 原文跳转",
          "交互式三列 KPI 仪表盘、自适应「论文声称 → 实算结果」对照条与实时 5 阶段动效进度条",
          "严格 nbformat: 4 规范打包，支持沙箱自动试跑与自修复、内嵌 PNG 检验图、逐格预览及原子化保存到 Zotero",
        ],
        link: "/zh-CN/guide/math-audit-and-toy-lab",
        linkLabel: "探索数值核查与复现实验 →",
        mediaTitle: "一键玩具复现实验（/toy-repro .ipynb）",
        mediaHint: "展示沙箱验证通过状态、nbformat v4 .ipynb 操作条、内联 Matplotlib 检验图与完整沙箱输出。",
      },
      {
        mediaName: "field-pulse",
        eyebrow: "每周前沿动态",
        title: "面向关注分类的零密钥个性化新论文雷达",
        desc: "勾选 1–5 个 Zotero 分类即可自动构建本地研究指纹与 Tier 1 语义中心向量，零 API 密钥扫描 OpenAlex、arXiv、Semantic Scholar 与 PubMed，第一时间捕捉引用你核心文献或高度契合研究方向的新论文，并严格遵循隐私护栏。",
        points: [
          "多信号深度个性化：本地 TF-IDF 与高亮指纹、Rocchio 在线偏好向量自适应、4 种聚焦预设与自定义权重滑块、加权/屏蔽主题、关注学者与偏好期刊",
          "前向引文追踪（「引用你的文献库」）、全库自动去重、多数据源实时状态徽标、透明匹配度拆解与按原因区分的忽略记忆",
          "单篇/批量原子化导入 Zotero（自动获取 OA PDF 并归入匹配分类），以及默认严格关闭的可选定期后台扫描",
        ],
        link: "/zh-CN/guide/field-pulse",
        linkLabel: "探索每周前沿动态 →",
        mediaTitle: "Prism — 每周前沿动态（/pulse）",
        mediaHint: "双栏前沿动态工作室，展示关注分类、个性化预设与主题词、多源状态胶囊以及引用你文献库的高匹配推荐卡片。",
      },
      {
        mediaName: "research-canvas",
        eyebrow: "空间研究白板",
        title: "在无限 60fps 二维白板上编排论文、PDF 引文与假设",
        desc: "在 Zotero 原生无限缩放画布上自由排布文献卡片（可展开 Prism 简报）、实时联动 PDF 高亮引文、图表裁剪、Markdown + KaTeX 便签与分组框——原生无冲突同步，并无损兼容 Obsidian .canvas。",
        points: [
          "侧边 Zotero 文献抽屉（带「已在白板」防重定位徽章）、支持跨窗口直接拖放、平滑贝塞尔语义关系箭头、⌘F 画板速查与交互式缩略图",
          "AI 自动聚类（优先本地 Tier 1 语义向量，零依赖自动降级 TF-IDF）与选中区域综合（白板内直接生成草稿或一键送入工作区对话），全流程受失败关闭隐私护栏保护",
          "Zotero 工作区无冲突同步（_ai_canvas_store）、无损 Obsidian .canvas（JSON Canvas 1.0）双向导入导出（保留 zotero:// 跳转），及离线 SVG 与 Markdown 大纲导出",
        ],
        link: "/zh-CN/guide/research-canvas",
        linkLabel: "探索空间研究白板 →",
        mediaTitle: "Prism — 空间研究白板（/canvas）",
        mediaHint: "独立 60fps 研究白板窗口，展示侧边 Zotero 文献抽屉与已在白板徽章、带打开 PDF 按钮的文献卡片、KaTeX 公式便签、分组框与右下角缩略图。",
      },
      {
        mediaName: "code-bridge",
        eyebrow: "论文 ↔ 代码伴侣",
        title: "将论文公式映射至官方源码行号，自动审计超参偏差",
        desc: "免 API Key 自动发现官方 GitHub、GitLab、Hugging Face、Codeberg 与 Bitbucket 仓库（即便隐藏在 PDF 超链接或项目主页中），在独立代码仓库侧边栏工作区中完成源码映射与超参数核查，不污染普通对话。",
        points: [
          "独立代码仓库工作区，与普通对话和双语阅读三模式无缝切换：复用缓存报告秒开、后台任务不断流，划词问 Prism 自动切回对话",
          "本地优先深度发现（PDF 可点击超链接标注、正文与子笔记）+ 项目主页 / Hugging Face Papers / arXiv 兜底，上下文栏自动浮现「代码仓库」胶囊",
          "经行号校验的公式 ↔ 源码映射（[p. N] PDF 跳转 + 远端 #L 行链）、确定性 + 大模型超参审计看板、离线代码浏览器、可复现性清单与本地隐私护栏",
        ],
        link: "/zh-CN/guide/code-bridge",
        linkLabel: "探索论文 ↔ 代码伴侣 →",
        mediaTitle: "Prism — 论文 ↔ 代码仓库伴侣（/code-bridge）",
        mediaHint: "展示上下文栏代码仓库胶囊、3 列超参数审计看板、验证行号源码片段与 PDF 页码跳转的交互式 Code Bridge 卡片。",
      },
      {
        mediaName: "library-prism-actions",
        eyebrow: "文献库与写作",
        title: "自定义右键工作流与出版级学术复制",
        desc: "在 Zotero 文献库右键菜单一键启动 17 个内置科研工作流（含论文转幻灯片工作室、SOTA 基准前沿、数学与表格核查、一键复现实验 .ipynb、批量整理所选文献、引文图谱与共识分歧分析），并可将回复直接复制为 Overleaf 可编译 LaTeX、Obsidian / Pandoc 或已引用 BibTeX。",
        points: [
          "论文转幻灯片与组会汇报工作室：深度工作室 Agent（规划、图表视觉与自审打磨）+ 内置多轮对话改稿与撤销，离线导出原生公式 .pptx / Beamer / Marp",
          "⌘K / Ctrl+K 快捷命令面板、最多 4 个常用固定模型切换栏，以及带收藏结论的对话大纲",
          "1–20 篇新导入文献批量整理（统一原子审批卡片 + 撤回）与保留 zotero:// 链接的 /highlights-outline",
          "跨个人库与群组库自动识别 Better BibTeX 引用键，支持独立 /translate 目标语言",
        ],
        link: "/zh-CN/guide/synthesis-and-writing",
        linkLabel: "探索右键动作与写作导出 →",
        mediaTitle: "Prism Actions 与学术写作复制",
        mediaHint: "可录制右键文献展开 Prism Actions ▸ 或一键复制 LaTeX / Obsidian 的演示视频或截图。",
      },
      {
        mediaName: "skills-and-approval-card",
        eyebrow: "安全可控自动化",
        title: "可复用 / 技能，所有写入先预览、后审批、可撤销",
        desc: "运行 20+ 内置 SKILL.md 科研命令或接入外部 MCP 服务——每条 PDF 批注、笔记、元数据修复、标签与分类修改都会行内展示差异并支持原子撤销。",
        points: [
          "按工具类型精细配置「询问审批」或「自动执行」",
          "内置免密钥多引擎学术检索（OpenAlex、arXiv、Crossref、PubMed 等）",
          "为涉密标签与分类开启默认拦截的纯本地隐私护栏",
        ],
        link: "/zh-CN/guide/skills-and-mcp",
        linkLabel: "探索技能、工具与 MCP →",
        mediaTitle: "斜杠技能与行内审批卡片",
        mediaHint: "可录制调用 / 技能或在审批卡片中确认写入与一键撤销的短片或截图。",
      },
    ],
    featuresEyebrow: "核心能力",
    featuresTitle: "精读、溯源、抽取与写作，一气呵成",
    featuresDesc: "原生融入 Zotero 文献库与阅读器，不打断你的科研思考节奏。",
    features: [
      {
        icon: "models",
        title: "BYOK、本地模型与代码执行",
        desc: "自由接入 OpenAI、Claude、Gemini、DeepSeek、OpenRouter 或本地 Ollama / LM Studio，支持任务路由、Prompt 缓存与原生代码执行沙盒。",
        link: "/zh-CN/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "X-Ray、代码伴侣、数值核查与复现实验",
        desc: "公式与图表 X-Ray 透视、官方 GitHub / GitLab / Hugging Face / Codeberg / Bitbucket 公式源码行号映射与超参差异审计（/code-bridge）、表格算术审计（/audit-numbers）及一键生成沙箱验跑的合成数据复现 Jupyter Notebook（/toy-repro .ipynb）。",
        link: "/zh-CN/guide/code-bridge",
      },
      {
        icon: "matrix",
        title: "深度研究、图谱、白板与每周前沿雷达",
        desc: "运行混合 Zotero + 开放学术库的自主深度研究（/deep-research，含可编辑计划、证据台账与一键批量导入）、探索引文网络、在 60fps 空间研究白板（/canvas）编排引文、绘制 SOTA/帕累托前沿，并通过「每周前沿动态」（/pulse）追踪新论文。",
        link: "/zh-CN/guide/deep-research",
      },
      {
        icon: "skills",
        title: "自定义右键与 / 技能",
        desc: "自由定制文献库右键 Prism Actions 菜单，畅用 25 项内置 SKILL.md 命令、快捷模板 + OAuth 2.1 对话内自动重连双向 MCP，或一键发送论文至 ChatGPT/Claude/Gemini 网页端。",
        link: "/zh-CN/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "幻灯片工作室、LaTeX 与 BibTeX",
        desc: "通过多阶段深度工作室 Agent（故事板规划、图表视觉理解与自审打磨）将论文生成论断-证据幻灯片并离线导出 .pptx / Beamer / Marp，或一键复制 Overleaf LaTeX、Obsidian 与 .bib。",
        link: "/zh-CN/guide/slides-studio",
      },
      {
        icon: "privacy",
        title: "纯本地隐私护栏与撤销",
        desc: "密钥仅在本机加密保存，涉密标签与分类自动拦截云端请求，所有 Zotero 写入均可先预览后一键撤销。",
        link: "/zh-CN/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "快速上手",
    quickStartTitle: "两分钟从安装到精准溯源精读",
    quickStartDesc: "无需注册账号，无任何云端中转，只需 Zotero 与你选择的模型。",
    steps: [
      {
        num: "01",
        title: "安装 .xpi 插件",
        desc: "下载最新安装包并通过「工具 → 插件」导入 Zotero。后续版本可在 Prism 设置内一键升级。",
      },
      {
        num: "02",
        title: "连接 API 密钥或 Ollama",
        desc: "按 Cmd/Ctrl + J 打开 Prism，填入云端密钥或本地服务地址，凭证仅在操作系统本地加密保存。",
      },
      {
        num: "03",
        title: "精读、抽取与学术写作",
        desc: "跨论文提问并点击角标直达原文、框选图表识图、生成抽取对比矩阵，并直接复制为 LaTeX 或 Obsidian。",
      },
    ],
    whyEyebrow: "架构设计",
    whyTitle: "值得学术工作者完全信赖的本地优先架构",
    whyDesc: "专为未发表手稿、基金标书与长期个人文献库打造，无任何平台锁定。",
    bento: [
      {
        tag: "凭证安全",
        title: "系统级加密的纯本地存储",
        desc: "API 密钥、MCP Bearer 令牌与 OAuth 2.1 访问/刷新令牌仅保存在本机 Zotero 密码管理器中，绝不跨设备同步，也不包含在设置备份里。",
      },
      {
        tag: "隐私护栏",
        title: "默认拦截的涉密文献保护",
        desc: "保护指定标签或文献分类（含子分类），在数据离开本机前拦截所有云端请求，并支持一键切至本地模型。",
      },
      {
        tag: "安全可控",
        title: "预览 → 审批 → 执行 + 撤销",
        desc: "高亮批注、笔记、元数据更新、标签与分类调整均先展示行内差异，提交后仍可一键原子撤销。",
      },
      {
        tag: "同步与更新",
        title: "原生 Zotero 同步与 SHA-512 校验",
        desc: "树状对话、上传/生成文件与 Prism 速览原生复用 Zotero 存储/WebDAV 或数据同步，每次升级均附带多语言更新日志与 SHA-512 校验。",
      },
    ],
    ctaTitle: "为你的 Zotero 注入安静、可溯源的 AI 科研力量",
    ctaDesc: "浏览简洁清晰的用户指南，快速配置模型路由、掌握精准引用与个性化科研工作流。",
    ctaPrimary: "开始使用",
    ctaSecondary: "下载最新 .xpi",
    guidePrefix: "/zh-CN/guide/getting-started",
  },
  "zh-HK": {
    metaLine: "Zotero 7–10  ·  BYOK 與本機大模型  ·  零遙測  ·  MIT 開源",
    heroShotTitle: "Zotero 閱讀器 · Prism 科研工作台",
    heroShotCaption: "在 PDF、EPUB 及網頁快照旁直接對話，點擊行內引用角標精準跳轉並高亮原文。",
    heroShotHint: "可放入 Zotero + Prism 完整介面截圖，或一段 10–15 秒的精讀示範影片。",
    providersLabel: "無縫相容主流模型與本機引擎",
    spotlightsEyebrow: "實戰示範",
    spotlightsTitle: "涵蓋學術閱讀、抽取與寫作的每個步驟",
    spotlightsDesc: "從單篇深度精讀、跨論文證據抽取，到論文寫作匯出與文獻庫自動化整理。",
    spotlights: [
      {
        mediaName: "citations-hover-jump",
        eyebrow: "可溯源精讀",
        title: "每項論點，一點直達原文",
        desc: "Zotero 文獻引文以綠色數字角標直接嵌入正文（懸停預覽原文，點擊直達閃爍標示），外部網頁與 arXiv 來源則以獨立圓形連結圖示就地標註並與底部 Sources 清單懸停聯動。",
        points: [
          "完整支援 PDF、EPUB 與網頁快照，內建自動視覺 OCR 並可將可選取 Unicode 文字層直接嵌入掃描版 PDF",
          "Zotero 文獻資訊面板原生內建同步的 Prism 速覽卡片，並支援框選圖表與公式辨識",
          "互動式公式與圖表 X-Ray 透視鏡（/xray）：可點擊 KaTeX 符號溯源、編號圖表錨點與核驗 PDF 頁碼跳轉",
          "選取 AI 回覆或 PDF 文字即可一鍵「引用」、通俗直觀「解釋」，或開啟獨立暫存「旁白提問」浮窗",
          "頁同步雙語 PDF 閱讀伴侶（/bilingual-read）：預設零 AI Token 的 Google / Bing / DeepL / 本機 LibreTranslate API、幾何感知學術分段、KaTeX 公式保護與點擊段落回跳 PDF，與對話及程式碼倉庫三模式無衝突切換",
        ],
        link: "/zh-HK/guide/reading-and-chat",
        linkLabel: "探索精讀與引用跳轉 →",
        mediaTitle: "行內引用角標與 PDF 閃爍高亮跳轉",
        mediaHint: "可錄製懸停引用角標檢視摘錄並點擊跳轉至 PDF 高亮的短片，或放入對應截圖。",
      },
      {
        mediaName: "bilingual-read",
        eyebrow: "雙語伴讀",
        title: "零 AI Token 同步雙語精讀，學術排版精準分段",
        desc: "點擊上下文欄「雙語」膠囊即可開啟隨 PDF 翻頁自動同步的翻譯伴侶，預設採用免金鑰 Google / Bing / MyMemory 專用翻譯 API，亦支援 DeepL / Azure / Google Cloud 與 100% 離線本機 LibreTranslate。",
        points: [
          "幾何感知學術分段精準過濾頁首頁尾、圖內標籤、演算法偽程式碼與亂碼，嚴格隔離圖註並自動拼接跨欄續段",
          "離線 KaTeX 公式保護、本機毫秒級磁碟快取與下一頁預取，點擊任意譯文段落即可跳回並閃爍高亮 PDF 原文",
          "與普通對話、獨立程式碼倉庫組成三模式無衝突側邊欄：切換視圖背景不中斷，PDF 劃詞提問自動切回對話",
        ],
        link: "/zh-HK/guide/bilingual-read",
        linkLabel: "探索頁同步雙語閱讀伴侶 →",
        mediaTitle: "Prism — 頁同步雙語 PDF 閱讀伴侶（/bilingual-read）",
        mediaHint:
          "展示上下文欄雙語與程式碼倉庫膠囊、精簡工具列、獨立圖註與精準分段學術雙語對照的側邊欄伴讀視圖。",
      },
      {
        mediaName: "deep-research",
        eyebrow: "自主深度研究",
        title: "融合私有 Zotero PDF 與開放學術網絡的自主深度調研",
        desc: "從 Studios ▾ 或任意分類啟動 /deep-research：編輯子問題計劃，聯合檢索本機語義索引與 OpenAlex / arXiv / Semantic Scholar / PubMed / Crossref，逐頁深讀本機 PDF 並產出附可核驗證據台帳的長篇綜述。",
        points: [
          "支援 3 種檢索範圍（純本機文獻庫 / 指定分類+網絡 / 全庫+網絡）與 3 種體裁（技術文獻綜述 / 方法橫向對比 / 基金簡報），執行前可編輯 4–7 個子問題",
          "互動式報告內建綠色 [N] Zotero PDF 頁碼跳轉與圓形網頁來源圖示、可篩選證據台帳，以及去重後的一鍵批次匯入（含原子審批 + 復原）",
          "支援 Overleaf LaTeX / 引用 .bib / Obsidian / Word .docx 與傳送至研究白板，命中私隱護欄時自動鎖定本機模型與零外網檢索",
        ],
        link: "/zh-HK/guide/deep-research",
        linkLabel: "探索自主深度研究 →",
        mediaTitle: "Prism — 混合 Zotero + 學術網絡自主深度研究（/deep-research）",
        mediaHint:
          "展示 Studios ▾ 選單、3 欄研究指標、報告/證據台帳/新論文分頁、綠色 PDF 引用角標與對比表格的深度研究卡片。",
      },
      {
        mediaName: "citation-graph",
        eyebrow: "引文圖譜",
        title: "視覺化探索參考文獻、後續引用與共被引叢集",
        desc: "從 1–10 篇種子論文或整個分類啟動獨立引文與相關文獻圖譜視窗，一眼梳理奠基文獻、最新跟進與尚未入庫的候選論文——零付費訂閱。",
        points: [
          "引文脈絡（Dagre 左參考文獻 ← 種子 → 右施引文獻）、力導向聚類與年份時間軸（d3-force）三佈局，基於離線 Cytoscape.js 彩色方向箭頭渲染",
          "免金鑰 OpenAlex + Crossref + OpenCitations + Semantic Scholar 雙向補全（7 天快取），機密文獻由私隱護欄自動切換 100% 離線本機庫模式",
          "詳情面板分欄顯示「參考文獻」與「施引文獻」及快取 Prism 速覽，支援套索多選與一鍵對比、加入矩陣或復原匯入 OA PDF",
        ],
        link: "/zh-HK/guide/synthesis-and-writing",
        linkLabel: "探索引文圖譜 →",
        mediaTitle: "Prism 引文與相關文獻圖譜",
        mediaHint: "獨立引文與相關文獻圖譜視窗，展示種子節點、庫內已有與未入庫文獻及右側詳情面板。",
      },
      {
        mediaName: "contradiction-radar",
        eyebrow: "共識與矛盾雷達",
        title: "跨論文識別共識與分歧，每項論斷逐字核驗",
        desc: "一鍵綜合分析 2–30 篇論文或整個分類資料夾，精準劃分直接矛盾、條件分歧與達成共識——所有立場均經 PDF 原文嚴格核驗。",
        points: [
          "確定性逐字核驗自動剔除無原文依據論斷，頂部透明顯示 100% 依據核驗徽章",
          "並排對照各論文立場、實驗條件、待解研究問題與可點擊 p. N 原文跳轉徽章",
          "一鍵起草 Related Work / Discussion 段落，支援 LaTeX、Obsidian、BibTeX 與 Word (.docx) 匯出",
        ],
        link: "/zh-HK/guide/synthesis-and-writing",
        linkLabel: "探索共識與矛盾雷達 →",
        mediaTitle: "跨論文共識與矛盾雷達",
        mediaHint: "跨論文共識與矛盾雷達卡片，展示立場分頁、核驗徽章、並排論據卡片與頁碼跳轉按鈕。",
      },
      {
        mediaName: "extraction-matrix",
        eyebrow: "多論文綜述",
        title: "將數十篇文獻一鍵沉澱為結構化對比矩陣",
        desc: "於獨立科研抽取矩陣視窗跨多達 35 篇論文批次抽取自訂維度——每個儲存格附帶可點擊頁碼溯源，並可直連矛盾雷達或離線匯出。",
        points: [
          "全庫論文選擇器、彈性自訂欄位範本與大螢幕獨立閱覽檢視",
          "自動儲存矩陣歷史，並支援一鍵將已擷取論文送往「偵測矛盾與共識」",
          "一鍵匯出 Excel (.xlsx)、Word (.docx)、CSV、Markdown 或 Zotero 筆記",
        ],
        link: "/zh-HK/guide/synthesis-and-writing",
        linkLabel: "探索科研抽取矩陣 →",
        mediaTitle: "獨立科研抽取矩陣視窗",
        mediaHint: "可錄製在獨立矩陣視窗選擇論文、抽取自訂欄並匯出表格的示範影片或截圖。",
      },
      {
        mediaName: "slides-studio-figure-detect",
        eyebrow: "簡報工作室",
        title: "將論文直接轉化為可直接上台報告的 16:9 學術簡報",
        desc: "從 Zotero「工具」選單或側邊欄直接開啟獨立的論文轉簡報與組會報告工作室：內建文庫搜尋選論文、受眾風格與密度校準、互動式分鏡審閱、12 種學術版式（含原生向量數據圖表）與 6 套主題 + 8 種品牌強調色、960×540 真所見即所得畫布，以及可自主呼叫 PDF 工具的內建智能體。",
        points: [
          "獨立工作室主頁：內建 Zotero 文庫搜尋、受眾語氣與資訊密度校準、互動式「先規劃後建構」分鏡審閱及可搜尋簡報庫",
          "12 種學術版式（含原生柱狀／折線數據圖表、流程時間線、KPI 儀表板與全寬大圖）、6 套主題 + 8 種強調色、960×540 真比例縮放、大綱／縮圖切換、格線排序與全域復原／重做",
          "自主工具呼叫型智能體（深讀指定 PDF 頁、自動裁圖、Vision 審閱）、PPTEval 溢出／平衡診斷、計時講者檢視及 100% 離線原生 OMML .pptx / Beamer / Marp / 講稿匯出",
        ],
        link: "/zh-HK/guide/slides-studio",
        linkLabel: "探索論文轉簡報工作室 →",
        mediaTitle: "Prism 論文轉簡報與組會報告工作室",
        mediaHint: "三欄簡報工作室介面，展示 16:9 畫布、自動裁切圖表、講者備註與 Agent / 內容 / 圖表面板。",
      },
      {
        mediaName: "toy-repro-lab",
        eyebrow: "數值核查與複現實驗",
        title: "一鍵審計論文數據並生成可執行的合成資料複現實驗",
        desc: "使用 /audit-numbers 自動核查表格均值、相對與絕對百分比增幅、樣本劃分總和及 F1 調和均值；或使用 /toy-repro 一鍵生成沙盒驗跑、嚴格符合 nbformat: 4 的自包含 Jupyter Notebook（.ipynb）。",
        points: [
          "雲端程式碼執行沙盒 + 本機確定性算術引擎雙層校驗，每項發現均附可點擊 [p. N] PDF 原文跳轉",
          "互動式三欄 KPI 計分板、自適應「論文聲稱 → 實算結果」對照列與即時 5 階段動效進度條",
          "嚴格 nbformat: 4 規範封裝，支援沙盒自動試跑與自修復、內嵌 PNG 檢驗圖、逐格預覽及原子化儲存至 Zotero",
        ],
        link: "/zh-HK/guide/math-audit-and-toy-lab",
        linkLabel: "探索數值核查與複現實驗 →",
        mediaTitle: "一鍵玩具複現實驗（/toy-repro .ipynb）",
        mediaHint: "展示沙盒驗證通過狀態、nbformat v4 .ipynb 操作列、內嵌 Matplotlib 檢驗圖與完整沙盒輸出。",
      },
      {
        mediaName: "field-pulse",
        eyebrow: "每週前沿動態",
        title: "面向追蹤分類的零金鑰個人化新論文雷達",
        desc: "勾選 1–5 個 Zotero 分類即可自動建立本機研究指紋與 Tier 1 語意中心向量，零 API 金鑰掃描 OpenAlex、arXiv、Semantic Scholar 與 PubMed，即時發掘引用你核心文獻或高度契合研究方向的新論文，並嚴格遵守私隱護欄。",
        points: [
          "多訊號深度個人化：本機 TF-IDF 與醒目標示指紋、Rocchio 線上偏好向量自適應、4 種聚焦預設與自訂權重滑桿、加權／屏蔽主題、追蹤學者與偏好期刊",
          "前向引文追蹤（「引用你的文獻庫」）、全庫自動去重、多資料源即時狀態膠囊、透明配對拆解與按原因區分的略過記憶",
          "單篇／批次原子化匯入 Zotero（自動擷取 OA PDF 並歸入配對分類），以及預設嚴格關閉的可選定期背景掃描",
        ],
        link: "/zh-HK/guide/field-pulse",
        linkLabel: "探索每週前沿動態 →",
        mediaTitle: "Prism — 每週前沿動態（/pulse）",
        mediaHint: "雙欄前沿動態工作室，展示追蹤分類、個人化預設與主題詞、多源狀態膠囊及引用你文獻庫的高配對推薦卡片。",
      },
      {
        mediaName: "research-canvas",
        eyebrow: "空間研究白板",
        title: "於 60fps 無限二維白板空間化編排論文、引文與假設",
        desc: "在 Zotero 原生無限縮放畫布上自由佈局文獻卡片（可展開 Prism 簡報）、即時聯動 PDF 醒目標示引文、圖表裁剪、Markdown + KaTeX 便條與分組框——支援多裝置無衝突同步，並無損相容 Obsidian .canvas。",
        points: [
          "側邊 Zotero 文獻抽屜（附「已在白板」防重定位徽章）、支援跨視窗直接拖放、平滑貝茲語義關係箭頭、⌘F 畫板速查與互動縮圖導覽",
          "AI 自動聚類（優先運用 Tier 1 語意索引向量，離線自動降級 TF-IDF）與選取區域綜合（於白板生成草稿或開啟工作區對話），嚴格套用本機私隱護欄",
          "Zotero 工作區無衝突同步（_ai_canvas_store）、無損 Obsidian .canvas（JSON Canvas 1.0）雙向匯入匯出（保留 zotero:// 跳轉），及離線 SVG 與 Markdown 大綱",
        ],
        link: "/zh-HK/guide/research-canvas",
        linkLabel: "探索空間研究白板 →",
        mediaTitle: "Prism — 空間研究白板（/canvas）",
        mediaHint: "獨立 60fps 研究白板視窗，展示側邊 Zotero 文獻抽屜與已在白板徽章、附開啟 PDF 按鈕的文獻卡片、KaTeX 便條、分組框與縮圖導覽。",
      },
      {
        mediaName: "code-bridge",
        eyebrow: "論文 ↔ 程式碼伴侶",
        title: "將論文公式映射至官方源碼行號，自動審計超參偏差",
        desc: "免 API Key 自動發現官方 GitHub、GitLab、Hugging Face、Codeberg 與 Bitbucket 倉庫（即使隱藏於 PDF 超連結或專案主頁），於獨立程式碼倉庫側邊欄工作區完成源碼映射與超參數核查，不污染普通對話。",
        points: [
          "獨立程式碼倉庫工作區，與普通對話及雙語閱讀三模式無縫切換：快取報告秒開、背景任務不中斷，PDF 劃詞提問自動切回對話",
          "本機優先深度發現（PDF 可點擊超連結標註、正文與子筆記）+ 專案主頁 / Hugging Face Papers / arXiv 備援，上下文欄自動顯示「程式碼倉庫」膠囊",
          "經行號校驗的公式 ↔ 源碼映射（[p. N] PDF 跳轉 + 遠端 #L 行鏈）、確定性 + 大模型超參審計看板、離線程式碼瀏覽器、可重現性清單與本機私隱護欄",
        ],
        link: "/zh-HK/guide/code-bridge",
        linkLabel: "探索論文 ↔ 程式碼伴侶 →",
        mediaTitle: "Prism — 論文 ↔ 程式碼倉庫伴侶（/code-bridge）",
        mediaHint: "展示上下文欄程式碼倉庫膠囊、3 欄超參數審計看板、驗證行號源碼片段與 PDF 頁碼跳轉的互動式 Code Bridge 卡片。",
      },
      {
        mediaName: "library-prism-actions",
        eyebrow: "文獻庫與寫作",
        title: "自訂右鍵工作流與出版級學術複製",
        desc: "於 Zotero 文獻庫右鍵選單一鍵啟動 17 個內建科研工作流（含論文轉簡報工作室、SOTA 基準前沿、數學與表格核查、一鍵複現實驗 .ipynb、批次整理所選文獻、引文圖譜與共識分歧分析），並將回覆直接複製為 Overleaf 可編譯 LaTeX、Obsidian / Pandoc 或已引用 BibTeX。",
        points: [
          "論文轉簡報與組會報告工作室：深度工作室 Agent（規劃、圖表視覺與自審打磨）+ 內建多輪對話改稿與復原，離線匯出原生公式 .pptx / Beamer / Marp",
          "⌘K / Ctrl+K 快捷指令面板、最多 4 個常用釘選模型切換列，以及附收藏結論的對話大綱",
          "1–20 篇新匯入文獻批次整理（統一原子審批卡片 + 復原）與保留 zotero:// 連結的 /highlights-outline",
          "跨個人庫與群組庫自動偵測 Better BibTeX 引用鍵，支援獨立 /translate 目標語言",
        ],
        link: "/zh-HK/guide/synthesis-and-writing",
        linkLabel: "探索右鍵動作與寫作匯出 →",
        mediaTitle: "Prism Actions 與學術寫作複製",
        mediaHint: "可錄製右鍵文獻展開 Prism Actions ▸ 或一鍵複製 LaTeX / Obsidian 的示範影片或截圖。",
      },
      {
        mediaName: "skills-and-approval-card",
        eyebrow: "安全可控自動化",
        title: "可重用 / 技能，所有寫入先預覽、後核准、可復原",
        desc: "執行 20+ 內建 SKILL.md 科研指令或連接外部 MCP 伺服器——每筆 PDF 標註、筆記、中繼資料修復、標籤與分類修改皆會行內預覽並支援原子復原。",
        points: [
          "按工具類別細緻設定「詢問核准」或「自動執行」",
          "內建免金鑰多引擎學術搜尋（OpenAlex、arXiv、Crossref、PubMed 等）",
          "為機密標籤與分類啟用預設攔截的純本機私隱護欄",
        ],
        link: "/zh-HK/guide/skills-and-mcp",
        linkLabel: "探索技能、工具與 MCP →",
        mediaTitle: "斜線技能與行內核准卡片",
        mediaHint: "可錄製呼叫 / 技能或在核准卡片中確認寫入與一鍵復原的短片或截圖。",
      },
    ],
    featuresEyebrow: "核心能力",
    featuresTitle: "精讀、溯源、抽取與寫作，一氣呵成",
    featuresDesc: "原生融入 Zotero 文獻庫與閱讀器，絕不打斷你的研究節奏。",
    features: [
      {
        icon: "models",
        title: "BYOK、本機模型與程式碼執行",
        desc: "自由連接 OpenAI、Claude、Gemini、DeepSeek、OpenRouter 或本機 Ollama / LM Studio，支援任務路由、Prompt 快取與原生程式碼執行沙盒。",
        link: "/zh-HK/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "X-Ray、程式碼伴侶、數值核查與複現實驗",
        desc: "公式與圖表 X-Ray 透視、官方 GitHub / GitLab / Hugging Face / Codeberg / Bitbucket 公式源碼行號映射與超參差異審計（/code-bridge）、表格算術審計（/audit-numbers）及一鍵生成沙盒驗跑的合成資料複現 Jupyter Notebook（/toy-repro .ipynb）。",
        link: "/zh-HK/guide/code-bridge",
      },
      {
        icon: "matrix",
        title: "深度研究、圖譜、白板與每週前沿雷達",
        desc: "執行混合 Zotero + 開放學術庫的自主深度研究（/deep-research，附可編輯計劃、證據台帳與一鍵批次匯入）、探索引文網絡、在 60fps 空間研究白板（/canvas）編排引文、繪製 SOTA／帕累托前沿，並透過「每週前沿動態」（/pulse）追蹤新論文。",
        link: "/zh-HK/guide/deep-research",
      },
      {
        icon: "skills",
        title: "自訂右鍵與 / 技能",
        desc: "自由訂製文獻庫右鍵 Prism Actions 選單，靈活呼叫 25 項內建 SKILL.md 指令、快速範本 + OAuth 2.1 對話內重連雙向 MCP，或一鍵傳送論文至 ChatGPT/Claude/Gemini 網頁版。",
        link: "/zh-HK/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "簡報工作室、LaTeX 與 BibTeX",
        desc: "透過多階段深度工作室 Agent（故事板規劃、圖表視覺理解與自審打磨）將論文轉化為論斷-證據簡報並離線匯出 .pptx / Beamer / Marp，或一鍵複製 Overleaf LaTeX、Obsidian 與 .bib。",
        link: "/zh-HK/guide/slides-studio",
      },
      {
        icon: "privacy",
        title: "純本機私隱護欄與復原",
        desc: "金鑰僅於本機加密儲存，機密標籤與分類自動攔截雲端請求，所有 Zotero 寫入皆可先預覽後一鍵復原。",
        link: "/zh-HK/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "快速上手",
    quickStartTitle: "兩分鐘由安裝到精準溯源精讀",
    quickStartDesc: "無需註冊帳號，零雲端中轉，只需 Zotero 與你挑選的模型。",
    steps: [
      {
        num: "01",
        title: "安裝 .xpi 外掛",
        desc: "下載最新版本並透過「工具 → 附加元件」匯入 Zotero。日後更新可於 Prism 設定內一鍵完成。",
      },
      {
        num: "02",
        title: "連接 API 金鑰或 Ollama",
        desc: "按 Cmd/Ctrl + J 開啟 Prism，輸入雲端金鑰或本機伺服器位址，憑證僅於本機作業系統加密保存。",
      },
      {
        num: "03",
        title: "精讀、抽取與學術寫作",
        desc: "跨論文提問並點擊角標直達原文、框選圖表辨識、建立抽取對比矩陣，並直接複製為 LaTeX 或 Obsidian。",
      },
    ],
    whyEyebrow: "架構設計",
    whyTitle: "值得研究人員完全信賴的本機優先架構",
    whyDesc: "專為未發表文稿、研究計劃書與長期個人文獻庫設計，零平台鎖定。",
    bento: [
      {
        tag: "金鑰安全",
        title: "系統級加密的純本機儲存",
        desc: "API 金鑰、MCP Bearer 權杖與 OAuth 2.1 存取/重新整理權杖僅存於本機 Zotero 登入管理員，絕不跨裝置同步，亦不會寫入設定備份。",
      },
      {
        tag: "私隱護欄",
        title: "預設攔截的機密文獻保護",
        desc: "保護指定標籤或文獻分類（含子分類），於資料離開電腦前攔截一切雲端請求，並支援一鍵切換至本機模型。",
      },
      {
        tag: "安全可控",
        title: "預覽 → 核准 → 執行 + 復原",
        desc: "標註高亮、筆記、中繼資料更新、標籤與分類調整均先顯示行內差異，提交後亦可一鍵原子復原。",
      },
      {
        tag: "同步與更新",
        title: "原生 Zotero 同步與 SHA-512 驗證",
        desc: "樹狀對話、上傳／產生檔案與 Prism 速覽原生沿用 Zotero 儲存／WebDAV 或資料同步，每次升級皆提供多語言更新日誌與 SHA-512 驗證。",
      },
    ],
    ctaTitle: "為你的 Zotero 注入沉靜、可溯源的 AI 科研體驗",
    ctaDesc: "瀏覽簡潔清晰的使用指南，快速設定模型路由、掌握精準引用與個人化科研工作流。",
    ctaPrimary: "開始使用",
    ctaSecondary: "下載最新 .xpi",
    guidePrefix: "/zh-HK/guide/getting-started",
  },
  "ja-JP": {
    metaLine: "Zotero 7–10  ·  BYOK & ローカル LLM  ·  テレメトリゼロ  ·  MIT",
    heroShotTitle: "Zotero リーダー · Prism ワークスペース",
    heroShotCaption:
      "PDF・EPUB・Web スナップショットを読みながら対話し、インライン引用から原文へ即座にジャンプ。",
    heroShotHint:
      "Zotero＋Prism 全体スクリーンショット、または 10〜15 秒の短いデモ動画（.mp4 / .webm）を配置できます。",
    providersLabel: "主要クラウドモデル・ローカル推論エンジンに対応",
    spotlightsEyebrow: "機能ハイライト",
    spotlightsTitle: "文献調査から論文執筆までの全工程を静かに加速",
    spotlightsDesc: "精読・引用確認・複数論文の構造化抽出・執筆出力・ライブラリ整理をひとつに。",
    spotlights: [
      {
        mediaName: "citations-hover-jump",
        eyebrow: "根拠付き精読",
        title: "すべての主張を 1 クリックで原文検証",
        desc: "Zotero 文献の引用は緑色の番号バッジ（ホバーで原文抜粋、クリックで点滅ジャンプ）として表示され、外部 Web・arXiv ソースは区別しやすい丸型リンクアイコンで該当文の直後に付き、下部 Sources 一覧とホバー連動します。",
        points: [
          "PDF・EPUB・Web スナップショット対応に加え、自動 Vision OCR がスキャン PDF に選択可能な Unicode テキスト層を直接埋め込み",
          "Zotero 項目情報ペイン常駐の Prism ブリーフカード＆図表・数式の Crop-to-Chat に対応",
          "インタラクティブ数式・図表 X-Ray レンズ（/xray）：KaTeX 記号分解・番号ピン＆検証済み PDF ジャンプ",
          "AI 回答や PDF 本文を選択すると「引用」、直感的な「解説」、一時スレッド「サイド質問」を即座に実行",
          "ページ同期バイリンガル PDF コンパニオン（/bilingual-read）：AI トークン不要の Google / Bing / DeepL / ローカル LibreTranslate API・ジオメトリ認識段落分割・KaTeX 数式保護・PDF 逆引きハイライト（チャット・コードと競合せず切替）",
        ],
        link: "/ja-JP/guide/reading-and-chat",
        linkLabel: "読解と引用ジャンプを見る →",
        mediaTitle: "インライン引用 & PDF フラッシュジャンプ",
        mediaHint: "引用バッジをホバー・クリックして PDF 該当箇所へジャンプする短い動画またはスクリーンショット。",
      },
      {
        mediaName: "bilingual-read",
        eyebrow: "バイリンガル精読",
        title: "AI トークン消費ゼロでページ同期対訳・正確な学術段落分割",
        desc: "コンテキストバーの「対訳」ピルを押すだけで、PDF ページ移動に自動追従する対訳コンパニオンを起動。キー不要の Google / Bing / MyMemory のほか DeepL / Azure / Google Cloud・完全オフライン LibreTranslate に対応します。",
        points: [
          "ジオメトリ認識レイアウト解析でヘッダー・フッター・図内ラベル・擬似コード・文字化けを除外し、図キャプション分離＆段またぎ段落を自然結合",
          "オフライン KaTeX 数式保護・ローカル即時キャッシュ・次ページ先読みを備え、訳文段落クリックで PDF 原文へジャンプ＆ハイライト",
          "チャット・専用コードパネルと並ぶ統合 3 モード設計：切替中もバックグラウンド処理を維持し、PDF 選択操作で自動チャット復帰",
        ],
        link: "/ja-JP/guide/bilingual-read",
        linkLabel: "バイリンガル PDF コンパニオンを見る →",
        mediaTitle: "Prism — ページ同期バイリンガル PDF コンパニオン（/bilingual-read）",
        mediaHint:
          "コンテキストバーの対訳・コードピル、コンパクトツールバー、独立した図キャプション、段落単位の学術対訳を表示。",
      },
      {
        mediaName: "deep-research",
        eyebrow: "自律ディープリサーチ",
        title: "ローカル Zotero PDF × 学術 Web を統合する自律文献調査",
        desc: "Studios ▾ またはコレクションから /deep-research を起動。編集可能なサブクエスチョン計画に基づき、ローカル意味検索と OpenAlex / arXiv / Semantic Scholar / PubMed / Crossref を横断して根拠付きサーベイを生成します。",
        points: [
          "3 種の検索範囲（Zotero のみ／選択コレクション＋Web／全ライブラリ＋Web）と 3 形式（サーベイ・手法比較・研究計画要旨）、実行前に 4〜7 問を編集可能",
          "緑色の [N] PDF ジャンプと円形 Web チップ付きレポート、絞り込み可能なエビデンス台帳、重複除外済み新規論文の Undo 付き一括インポートを搭載",
          "Overleaf LaTeX・引用 .bib・Obsidian・Word .docx 出力＆リサーチキャンバス連携に加え、保護論文ではローカル LLM＋外部通信遮断を自動強制",
        ],
        link: "/ja-JP/guide/deep-research",
        linkLabel: "自律ディープリサーチを見る →",
        mediaTitle: "Prism — ハイブリッド Zotero + 学術 Web 自律ディープリサーチ（/deep-research）",
        mediaHint:
          "Studios ▾ メニュー、3 列 KPI、レポート／エビデンス台帳／発見論文タブ、緑色 PDF 引用バッジと比較表を表示。",
      },
      {
        mediaName: "citation-graph",
        eyebrow: "引用グラフ",
        title: "参考文献・被引用・共引用クラスターを視覚的に探索",
        desc: "1〜10 本のシード論文やコレクションから専用の引用・関連論文グラフを起動。重要先行研究・後続引用・未所蔵論文を無料かつ直感的に俯瞰できます。",
        points: [
          "引用フロー（Dagre で左に参考文献 ← 起点 → 右に被引用）・力学クラスター・年表（d3-force）の 3 レイアウトをオフライン Cytoscape.js＋色分け矢印で描画",
          "無料 OpenAlex + Crossref + OpenCitations + Semantic Scholar の双方向補完（7 日キャッシュ）、機密論文時はプライバシー保護で 100% オフラインへ自動切替",
          "インスペクターで参考文献と被引用論文を分けて表示し、キャッシュ済みブリーフ確認から比較・マトリクス・Undo 付き OA PDF インポートへ即接続",
        ],
        link: "/ja-JP/guide/synthesis-and-writing",
        linkLabel: "引用グラフを見る →",
        mediaTitle: "Prism 引用・関連論文グラフ",
        mediaHint: "起点・所蔵済み・未登録ノードと右側インスペクターを表示した引用グラフウィンドウ。",
      },
      {
        mediaName: "contradiction-radar",
        eyebrow: "矛盾・合意レーダー",
        title: "複数論文の合意と対立を原文逐語検証付きで可視化",
        desc: "2〜30 本の論文やコレクション全体を統合分析し、直接矛盾・条件付き相違・合意を整理。すべての主張を PDF 原文に対して厳密に照合します。",
        points: [
          "厳密な原文監査により根拠のない主張を自動除外し、100% 原文検証済みバッジを表示",
          "各論文の立場・実験条件・未解決課題・クリック可能な p. N 原文ジャンプを並列表示",
          "ワンクリックで Related Work / Discussion を下書きし、LaTeX・Obsidian・BibTeX・Word (.docx) へ出力",
        ],
        link: "/ja-JP/guide/synthesis-and-writing",
        linkLabel: "矛盾・合意レーダーを見る →",
        mediaTitle: "論文横断の矛盾・合意レーダー",
        mediaHint: "立場タブ・原文検証バッジ・並列比較カード・ページジャンプ付きレーダーカード。",
      },
      {
        mediaName: "extraction-matrix",
        eyebrow: "複数論文の統合",
        title: "数十本の論文を構造化比較マトリクスへ",
        desc: "専用の研究抽出マトリクスウィンドウで最大 35 論文から任意の列を一括抽出。各セルにページ引用リンクが付き、矛盾レーダー連携やオフライン出力も自在です。",
        points: [
          "ライブラリ横断ピッカー・カスタム列プリセット・フルスクリーン大画面ビュー",
          "履歴保存に加え、抽出した論文からワンクリックで「矛盾と合意を検出」へ連携",
          "Excel (.xlsx)・Word (.docx)・CSV・Markdown・Zotero ノートへ 1 クリック出力",
        ],
        link: "/ja-JP/guide/synthesis-and-writing",
        linkLabel: "研究抽出マトリクスを見る →",
        mediaTitle: "研究抽出マトリクス専用ウィンドウ",
        mediaHint: "専用ウィンドウで複数論文を比較抽出しエクスポートするデモ動画またはスクリーンショット。",
      },
      {
        mediaName: "slides-studio-figure-detect",
        eyebrow: "スライドスタジオ",
        title: "論文からそのまま発表できる 16:9 学術スライドを生成",
        desc: "Zotero の「ツール」メニューやサイドバーから独立型スライドスタジオを起動。ライブラリ検索、聴衆トーン＆密度調整、ストーリーボード事前承認、12 レイアウト（ネイティブ SVG／ベクターグラフ含む）＆6 テーマ＋8 アクセント色、960×540 WYSIWYG 描画、自律 PDF ツール実行エージェントまで統合しています。",
        points: [
          "独立スタジオホーム：Zotero ライブラリ検索・聴衆トーン＆情報密度調整・事前ストーリーボード編集・保存済みデッキ検索を統合",
          "12 レイアウト（棒・横棒・折れ線グラフ、タイムライン、KPI、全幅図表）・6 テーマ＋8 アクセント色・960×540 WYSIWYG 縮小表示・アウトライン切替・グリッド並べ替え・グローバル Undo/Redo",
          "自律ツール実行エージェント（PDF 指定ページ精読・図表自動検出・Vision 確認）、PPTEval 充填率／はみ出し診断、タイマー付き発表者モード、100% オフライン OMML .pptx / Beamer / Marp / 台本出力",
        ],
        link: "/ja-JP/guide/slides-studio",
        linkLabel: "論文スライドスタジオを見る →",
        mediaTitle: "Prism 論文スライド & 輪講スタジオ",
        mediaHint: "16:9 キャンバス、自動クロップ図表、スピーカーノート、Agent / Content / Figures パネルを備えた 3 ペイン画面。",
      },
      {
        mediaName: "toy-repro-lab",
        eyebrow: "数値監査 & トイ再現ラボ",
        title: "論文の数値を自動検証し、合成データ再現ノートブックを即座に生成",
        desc: "/audit-numbers で表の平均・相対/絶対パーセント改善幅・分割合計・F1 調和平均を監査し、/toy-repro で論文の核心数式やアルゴリズムを実装したサンドボックス検証済み Jupyter Notebook（.ipynb）を生成します。",
        points: [
          "クラウドコード実行サンドボックス ＋ ローカル決定論的算術エンジンの 2 層検証とクリック可能な [p. N] PDF ジャンプ",
          "クリック可能な 3 列 KPI スコアボード、アダプティブ「論文記載 → 再計算」行、ライブ 5 段階アニメーション進捗カード",
          "厳密な nbformat: 4 準拠、サンドボックス自動修復、埋め込み PNG 検証プロット、セル別プレビュー、Zotero への原子的保存に対応",
        ],
        link: "/ja-JP/guide/math-audit-and-toy-lab",
        linkLabel: "数値監査 & トイ再現ラボを見る →",
        mediaTitle: "ワンクリック・トイ再現ラボ（/toy-repro .ipynb）",
        mediaHint: "Sandbox Verified バッジ、nbformat v4 .ipynb アクション、インライン Matplotlib プロット、実行ログを表示。",
      },
      {
        mediaName: "field-pulse",
        eyebrow: "ウィークリー分野パルス",
        title: "コレクションに最適化した API キー不要の新着論文レーダー",
        desc: "1〜5 件の Zotero コレクションを登録するだけでローカル研究指紋と Tier 1 意味重心ベクトルを生成。OpenAlex・arXiv・Semantic Scholar・PubMed から自分の参考文献を引用した新着論文や高適合論文を自動で捉えます。",
        points: [
          "多信号パーソナライズ：ローカル TF-IDF＋ハイライト指紋、Rocchio 嗜好適応、4 プリセット＆重みスライダー、重視／ミュート語句、フォロー著者・優先会場",
          "被引用ウォッチ（Cites your library）、ライブラリ全体の重複除外、ソース別取得ステータス、透明なスコア内訳、理由別の非表示学習",
          "OA PDF 自動取得＆一致コレクション振り分け付きの原子的 Zotero インポート、および既定オフのオプトイン定期チェック",
        ],
        link: "/ja-JP/guide/field-pulse",
        linkLabel: "ウィークリー分野パルスを見る →",
        mediaTitle: "Prism — ウィークリー分野パルス（/pulse）",
        mediaHint: "追跡コレクション・パーソナライズ設定・無料 4 ソースの取得状況・被引用バッジ付き新着カードを備えた 2 ペイン画面。",
      },
      {
        mediaName: "research-canvas",
        eyebrow: "リサーチキャンバス",
        title: "論文・PDF 引用・図表を 60fps 無限ボード上で空間整理",
        desc: "Zotero ネイティブの 60fps 無限 2D ホワイトボードに論文カード（Prism ブリーフ展開対応）、ライブ PDF 引用、図表クロップ、Markdown + KaTeX メモ、グループ／矛盾フレームを自在に配置。Zotero 同期と Obsidian .canvas 完全互換を備えます。",
        points: [
          "「配置済み」重複防止バッジ付き Zotero ライブラリドロワー、直接ドラッグ＆ドロップ、曲線ベジェ意味矢印、⌘F クイック検索＆操作可能なミニマップ",
          "AI 自動クラスタリング（Tier 1 意味ベクトルまたはオフライン TF-IDF）と選択領域統合（キャンバス生成／チャット送信）をフェイルクローズ保護下で実行",
          "Zotero ワークスペース競合自動マージ同期（_ai_canvas_store）、zotero:// リンク付き Obsidian .canvas 無損失入出力、オフライン SVG・Markdown 出力",
        ],
        link: "/ja-JP/guide/research-canvas",
        linkLabel: "空間リサーチキャンバスを見る →",
        mediaTitle: "Prism — 空間リサーチキャンバス（/canvas）",
        mediaHint: "配置済みバッジ付きライブラリドロワー、PDF を開くボタン付き論文カード、KaTeX メモ、テーマグループ枠、ミニマップを表示する独立キャンバス画面。",
      },
      {
        mediaName: "code-bridge",
        eyebrow: "論文 ↔ コード連携",
        title: "数式を公式ソース行へ対応付け、設定値の食い違いを監査",
        desc: "PDF の隠しハイパーリンクやプロジェクトページも含め、GitHub・GitLab・Hugging Face・Codeberg・Bitbucket の公式リポジトリを API キー不要で自動検出し、チャット履歴を汚さない専用「コード」サイドバーパネルで論文とコードを照合します。",
        points: [
          "チャット・対訳と並ぶ専用コードパネル：キャッシュ済みレポートを即時再利用、切替中もバックグラウンド処理を継続し、PDF 選択操作で自動チャット復帰",
          "ローカル優先の多層検出（PDF リンク注釈・本文・子ノート）＋プロジェクトページ／HF Papers／arXiv 補完でコンテキストバーに「コード」バッジを自動表示",
          "検証済み [p. N] PDF ジャンプ＋リモート #L 行リンクの数式対応付け、決定論パーサー＋LLM のハイパーパラメータ監査、オフラインコード閲覧＆プライバシー保護",
        ],
        link: "/ja-JP/guide/code-bridge",
        linkLabel: "論文 ↔ コード連携を見る →",
        mediaTitle: "Prism — 論文 ↔ コードリポジトリ連携（/code-bridge）",
        mediaHint: "コンテキストバーのコードバッジ、3 列ハイパーパラメータ監査 KPI、検証済み行番号スニペットと PDF ジャンプを備えた Code Bridge カード。",
      },
      {
        mediaName: "library-prism-actions",
        eyebrow: "ライブラリ＆執筆",
        title: "右クリックアクション＆そのまま貼れる学術形式コピー",
        desc: "Zotero ライブラリの右クリックから 17 種の Prism Actions（論文スライドスタジオ・SOTA ベンチマーク・数式/表データ監査・トイ再現ラボ .ipynb・論文一括トリアージ・引用グラフ・合意と矛盾の検出を含む）を実行。回答は Overleaf 用 LaTeX、Obsidian / Pandoc、引用済み BibTeX でコピーできます。",
        points: [
          "論文スライド & 輪講スタジオ：Deep Studio Agent（計画・図表視覚・自己批評）＋内蔵エージェントチャット（Undo 付き）＆ネイティブ数式 .pptx / Beamer / Marp 出力",
          "⌘K / Ctrl+K コマンドパレット・最大 4 件のお気に入りモデルバー・ピン留め知見付きチャットアウトライン",
          "1〜20 件の新規論文を一括トリアージ（統合承認カード＋一括 Undo）＆ zotero:// リンク付き /highlights-outline",
          "個人・グループライブラリ双方で Better BibTeX citekey 自動検出＆独立した /translate 翻訳先言語",
        ],
        link: "/ja-JP/guide/synthesis-and-writing",
        linkLabel: "Prism Actions と執筆出力を見る →",
        mediaTitle: "Prism Actions & 学術執筆コピー",
        mediaHint: "右クリックの Prism Actions ▸ 展開や LaTeX / Obsidian コピーのデモ動画またはスクリーンショット。",
      },
      {
        mediaName: "skills-and-approval-card",
        eyebrow: "安全な自動化",
        title: "再利用可能な / スキルと、プレビュー・承認・Undo",
        desc: "20 種以上の組み込み SKILL.md ワークフローや外部 MCP ツールを実行。注釈・ノート・メタデータ・タグ・コレクション変更は必ず事前確認でき、1 クリックで Undo 可能です。",
        points: [
          "ツール種別ごとに「承認を求める」/「自動実行」を個別制御",
          "OpenAlex・arXiv・Crossref・PubMed 等を横断するキー不要の学術検索",
          "機密タグ・コレクションを守るフェイルクローズのローカル専用プライバシーガードレール",
        ],
        link: "/ja-JP/guide/skills-and-mcp",
        linkLabel: "スキル・ツール・MCP を見る →",
        mediaTitle: "スラッシュスキル & インライン承認カード",
        mediaHint: "/ スキル実行や承認カードでの適用・Undo 操作を収めた動画またはスクリーンショット。",
      },
    ],
    featuresEyebrow: "主な機能",
    featuresTitle: "読む・確かめる・書くを、ひとつの静かな体験に",
    featuresDesc: "Zotero のライブラリとリーダーへ自然に溶け込み、研究の集中を妨げません。",
    features: [
      {
        icon: "models",
        title: "BYOK・ローカル & コード実行",
        desc: "OpenAI・Claude・Gemini・DeepSeek・OpenRouter や Ollama / LM Studio に直接接続。タスク別ルーティング、キャッシュ、サンドボックス実行に対応。",
        link: "/ja-JP/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "X-Ray・コード連携・数値監査 & トイ再現",
        desc: "数式・図表の X-Ray 解析に加え、公式 GitHub / GitLab / Hugging Face / Codeberg / Bitbucket のソース行対応付けとハイパーパラメータ差分監査（/code-bridge）、表の算術監査（/audit-numbers）、検証済み Jupyter Notebook 生成（/toy-repro .ipynb）を搭載。",
        link: "/ja-JP/guide/code-bridge",
      },
      {
        icon: "matrix",
        title: "ディープリサーチ・グラフ・キャンバス & 分野パルス",
        desc: "ハイブリッド Zotero + 学術 Web 自律ディープリサーチ（/deep-research：編集可能プラン・エビデンス台帳・一括インポート対応）をはじめ、引用グラフ・60fps 研究キャンバス（/canvas）・SOTA 探索・新着論文レーダー（/pulse）を搭載。",
        link: "/ja-JP/guide/deep-research",
      },
      {
        icon: "skills",
        title: "Prism Actions と / スキル",
        desc: "右クリックアクションを自由に編集でき、25 種の SKILL.md、クイックテンプレート＋会話内 OAuth 再接続対応 MCP、さらに ChatGPT/Claude/Gemini Web へのワンクリック送信も備えています。",
        link: "/ja-JP/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "スライドスタジオ・LaTeX・BibTeX",
        desc: "多段階 Deep Studio Agent（ストーリーボード計画・図表の視覚理解・自己批評リファイン）で論文を主張-証拠型スライドへ変換し、.pptx / Beamer / Marp や LaTeX・Obsidian・.bib へ出力。",
        link: "/ja-JP/guide/slides-studio",
      },
      {
        icon: "privacy",
        title: "フェイルクローズ保護 & Undo",
        desc: "キーは OS 暗号化でローカルのみ保管。機密タグ・コレクションのクラウド送信を遮断し、すべての変更を安全に Undo できます。",
        link: "/ja-JP/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "クイックスタート",
    quickStartTitle: "2 分でセットアップして、根拠付き読解へ",
    quickStartDesc: "アカウント登録も中継サーバーも不要。Zotero とお好みのモデルだけで完結します。",
    steps: [
      {
        num: "01",
        title: ".xpi をインストール",
        desc: "最新リリースを入手し、Zotero の「ツール → プラグイン」から導入。次回以降は設定画面から 1 クリックで更新できます。",
      },
      {
        num: "02",
        title: "API キーまたは Ollama を接続",
        desc: "Cmd/Ctrl + J で Prism を開き、API キーやローカルサーバーを設定。認証情報は端末の OS 暗号化ストレージのみに保存されます。",
      },
      {
        num: "03",
        title: "精読・抽出・執筆へ",
        desc: "複数論文を横断して質問し、図表クロップや比較マトリクス作成、LaTeX / Obsidian への貼り付けまで一貫して行えます。",
      },
    ],
    whyEyebrow: "アーキテクチャ",
    whyTitle: "研究者が信頼できるローカルファースト設計",
    whyDesc: "未公開論文・申請書・長期ライブラリをベンダーロックインなしで安全に守ります。",
    bento: [
      {
        tag: "認証情報",
        title: "OS 暗号化ローカル専用ストレージ",
        desc: "API キー、MCP Bearer トークン、OAuth 2.1 アクセス/リフレッシュトークンは Zotero ログインマネージャーのみに保存され、同期や設定バックアップには一切含まれません。",
      },
      {
        tag: "ガードレール",
        title: "フェイルクローズの機密保護",
        desc: "タグやコレクション（サブコレクション含む）を保護指定するとクラウド送信を事前遮断し、1 クリックでローカルモデルへ切り替えられます。",
      },
      {
        tag: "安全性",
        title: "プレビュー → 承認 → 実行 ＋ Undo",
        desc: "注釈・ノート・メタデータ更新・タグ・コレクション変更はすべて事前確認でき、いつでもアトミックに元へ戻せます。",
      },
      {
        tag: "同期と更新",
        title: "Zotero 標準同期 & SHA-512 検証",
        desc: "ツリー履歴・添付ファイル・Prism ブリーフは Zotero 同期で自然に連携し、多言語リリースノートと SHA-512 検証後に安全に更新されます。",
      },
    ],
    ctaTitle: "静かで検証可能な AI を、あなたの Zotero へ",
    ctaDesc: "ガイドを読んでモデル設定、引用ジャンプ、研究ワークフローのカスタマイズを始めましょう。",
    ctaPrimary: "はじめる",
    ctaSecondary: "最新 .xpi をダウンロード",
    guidePrefix: "/ja-JP/guide/getting-started",
  },
  "ko-KR": {
    metaLine: "Zotero 7–10  ·  BYOK & 로컬 LLM  ·  텔레메트리 제로  ·  MIT",
    heroShotTitle: "Zotero 리더 · Prism 워크스페이스",
    heroShotCaption:
      "PDF, EPUB, 웹 스냅샷 옆에서 바로 대화하고 인라인 인용 배지를 클릭해 원문으로 즉시 이동하세요.",
    heroShotHint:
      "Zotero + Prism 전체 스크린샷 또는 10~15초짜리 짧은 데모 영상(.mp4 / .webm)을 넣어 보세요.",
    providersLabel: "주요 클라우드 모델 및 로컬 엔진 완벽 지원",
    spotlightsEyebrow: "실제 워크플로",
    spotlightsTitle: "문헌 탐색부터 논문 집필까지 모든 단계를 매끄럽게",
    spotlightsDesc: "심층 정독, 원문 검증, 다중 논문 비교 추출, 집필 내보내기, 라이브러리 정리를 한 곳에서.",
    spotlights: [
      {
        mediaName: "citations-hover-jump",
        eyebrow: "근거 기반 정독",
        title: "모든 주장을 클릭 한 번으로 원문 검증",
        desc: "Zotero 문헌 인용은 초록색 번호 배지(호버로 원문 미리보기, 클릭으로 깜빡임 점프)로, 외부 웹·arXiv 출처는 한눈에 구분되는 원형 링크 아이콘 칩으로 해당 문장 옆에 표시되며 하단 Sources 목록과 호버 연동됩니다.",
        points: [
          "PDF·EPUB·웹 스냅샷 지원은 물론, 자동 Vision OCR이 스캔 PDF에 선택 가능한 Unicode 텍스트 레이어를 직접 삽입",
          "Zotero 항목 정보 패널에 상주하는 Prism 브리프 카드 및 그래프·수식 Crop-to-Chat 지원",
          "대화형 수식·그림 X-Ray 렌즈(/xray): 클릭 가능한 KaTeX 기호 정의, 번호 그림 핀 및 검증된 PDF 점프",
          "AI 답변이나 PDF 텍스트를 선택해 「인용」, 쉽고 직관적인 「설명」, 임시 「사이드 질문」 창을 즉시 실행",
          "페이지 동기화 이중 언어 PDF 읽기 도우미(/bilingual-read): AI 토큰 0 Google / Bing / DeepL / 로컬 LibreTranslate 번역 API, 기하학 기반 문단 분할, KaTeX 수식 보호 및 문단 클릭 PDF 이동(채팅·코드 저장소와 깔끔하게 전환)",
        ],
        link: "/ko-KR/guide/reading-and-chat",
        linkLabel: "정독 및 인용 점프 살펴보기 →",
        mediaTitle: "인라인 인용 배지 & PDF 깜빡임 점프",
        mediaHint: "인용 배지를 호버하고 클릭해 PDF 해당 문장으로 점프하는 짧은 영상 또는 스크린샷.",
      },
      {
        mediaName: "bilingual-read",
        eyebrow: "이중 언어 정독",
        title: "AI 토큰 0으로 페이지 동기화 대조 번역·정확한 학술 문단 분할",
        desc: "컨텍스트 바의 ‘이중 언어’ 배지를 클릭해 PDF 페이지에 실시간 동기화되는 대조 번역 뷰를 여세요. 무료 무키 Google / Bing / MyMemory는 물론 DeepL / Azure / Google Cloud와 100% 오프라인 로컬 LibreTranslate를 지원합니다.",
        points: [
          "기하학 기반 학술 문단 분할로 머리글·바닥글·그림 라벨·의사코드·깨진 폰트를 제거하고 그림 캡션 분리 및 다단 연속 문단 자동 연결",
          "오프라인 KaTeX 수식 보호·로컬 밀리초 디스크 캐시·다음 페이지 미리 가져오기, 번역 문단 클릭 시 PDF 원문 하이라이트 이동 지원",
          "채팅·전용 코드 저장소와 나란히 전환되는 통합 3모드 사이드바: 백그라운드 작업 유지 및 PDF 텍스트 선택 시 자동 채팅 복귀",
        ],
        link: "/ko-KR/guide/bilingual-read",
        linkLabel: "이중 언어 PDF 도우미 살펴보기 →",
        mediaTitle: "Prism — 페이지 동기화 이중 언어 PDF 도우미 (/bilingual-read)",
        mediaHint:
          "컨텍스트 바의 이중 언어·코드 저장소 배지, 간결한 툴바, 분리된 그림 캡션, 문단별 학술 대조 번역을 보여줍니다.",
      },
      {
        mediaName: "deep-research",
        eyebrow: "자율 딥 리서치",
        title: "로컬 Zotero PDF와 오픈 학술 웹을 결합한 자율 문헌 조사",
        desc: "Studios ▾ 또는 컬렉션에서 /deep-research를 실행하세요. 편집 가능한 세부 질문 계획으로 로컬 시맨틱 인덱스와 OpenAlex · arXiv · Semantic Scholar · PubMed · Crossref를 교차 탐색해 검증 가능한 보고서를 작성합니다.",
        points: [
          "3가지 범위(Zotero 전용 / 선택 컬렉션+웹 / 전체 라이브러리+웹)와 3가지 형식(문헌 서베이 · 방법 비교 · 연구비 브리프), 실행 전 4~7개 세부 질문 편집 지원",
          "초록색 [N] PDF 점프와 원형 웹 링크 칩이 담긴 보고서, 필터링 가능한 근거 원장, 중복 제거된 신규 논문의 원클릭 일괄 가져오기(+ Undo) 제공",
          "Overleaf LaTeX · 인용 .bib · Obsidian · Word .docx 내보내기 및 리서치 캔버스 전송, 보호 논문 시 로컬 LLM + 라이브러리 전용 자동 잠금",
        ],
        link: "/ko-KR/guide/deep-research",
        linkLabel: "자율 딥 리서치 살펴보기 →",
        mediaTitle: "Prism — 하이브리드 Zotero + 학술 웹 자율 딥 리서치 (/deep-research)",
        mediaHint:
          "Studios ▾ 메뉴, 3열 KPI, 보고서/근거 원장/발견 논문 탭, 초록색 PDF 인용 배지와 비교표를 보여줍니다.",
      },
      {
        mediaName: "citation-graph",
        eyebrow: "인용 그래프",
        title: "참고문헌·후속 인용·동시인용 클러스터를 한눈에 탐색",
        desc: "1~10편의 시드 논문이나 컬렉션으로 전용 인용 및 관련 논문 그래프 창을 열어 핵심 선행 연구, 후속 인용, 미보유 문헌을 유료 구독 없이 탐색하세요.",
        points: [
          "인용 흐름(Dagre: 좌측 참고문헌 ← 시드 → 우측 후속 인용), 포스 클러스터, 연도 타임라인(d3-force) 3종 레이아웃과 오프라인 Cytoscape.js 색상 화살표",
          "무키 OpenAlex + Crossref + OpenCitations + Semantic Scholar 양방향 보완(7일 캐시) 및 개인정보 가드레일 자동 연동 100% 오프라인 로컬 모드",
          "참고문헌·후속 인용 분리 인스펙터와 캐시된 브리프 확인, 올가미 다중 선택 및 원클릭 비교·매트릭스·Undo 지원 OA PDF 가져오기",
        ],
        link: "/ko-KR/guide/synthesis-and-writing",
        linkLabel: "인용 그래프 살펴보기 →",
        mediaTitle: "Prism 인용 및 관련 논문 그래프",
        mediaHint: "시드·보유·미보유 노드와 상세 인스펙터가 표시된 인터랙티브 인용 그래프 창.",
      },
      {
        mediaName: "contradiction-radar",
        eyebrow: "모순·합의 레이더",
        title: "원문 검증으로 다중 논문의 합의와 충돌을 정확히 포착",
        desc: "2~30편의 논문 또는 전체 컬렉션을 종합 분석해 직접 모순·조건부 차이·합의를 구조화하며, 모든 주장을 실제 PDF 원문과 대조 검증합니다.",
        points: [
          "엄격한 원문 검증 감사로 근거 없는 주장을 자동 제외하고 100% 원문 검증 배지 표시",
          "논문별 입장·실험 조건·열린 연구 질문과 클릭 가능한 p. N 페이지 점프 배지를 나란히 비교",
          "원클릭 Related Work / Discussion 초안 작성 및 LaTeX·Obsidian·BibTeX·Word (.docx) 내보내기",
        ],
        link: "/ko-KR/guide/synthesis-and-writing",
        linkLabel: "모순·합의 레이더 살펴보기 →",
        mediaTitle: "교차 논문 모순·합의 레이더",
        mediaHint: "입장 필터 탭, 100% 원문 검증 배지, 나란히 비교 카드 및 페이지 점프 배지 화면.",
      },
      {
        mediaName: "extraction-matrix",
        eyebrow: "다중 논문 종합",
        title: "수십 편 논문을 한눈에 비교하는 추출 매트릭스",
        desc: "전용 연구 추출 매트릭스 창에서 최대 35편 논문의 핵심 항목을 사용자 지정 열로 추출하세요. 모든 셀의 페이지 인용, 모순 레이더 연동, 오프라인 내보내기를 지원합니다.",
        points: [
          "전체 라이브러리 논문 선택기, 사용자 지정 열 템플릿 및 독립 크게 보기 창",
          "매트릭스 기록 저장 및 추출된 행에서 바로 「모순 및 합의 탐지」 실행",
          "Excel (.xlsx), Word (.docx), CSV, Markdown, Zotero 노트로 원클릭 내보내기",
        ],
        link: "/ko-KR/guide/synthesis-and-writing",
        linkLabel: "연구 추출 매트릭스 살펴보기 →",
        mediaTitle: "전용 연구 추출 매트릭스 창",
        mediaHint: "전용 추출 매트릭스 창에서 열을 추출하고 표를 내보내는 영상 또는 스크린샷.",
      },
      {
        mediaName: "slides-studio-figure-detect",
        eyebrow: "슬라이드 스튜디오",
        title: "논문을 바로 발표 가능한 16:9 학술 프레젠테이션으로",
        desc: "Zotero 도구 메뉴나 사이드바에서 독립형 논문 슬라이드 스튜디오를 바로 열어보세요. 라이브러리 검색, 청중 톤·시각 밀도 설정, 스토리보드 사전 승인, 12종 레이아웃(네이티브 벡터 데이터 차트 포함)·6종 테마+8종 강조색, 960×540 WYSIWYG 캔버스, 자율 PDF 도구 실행 에이전트까지 한곳에서 제공합니다.",
        points: [
          "독립 스튜디오 허브: 스튜디오 내 Zotero 논문 검색, 청중 톤·시각 밀도 보정, 사전 스토리보드 편집 및 검색 가능한 저장된 덱 라이브러리",
          "12종 레이아웃(막대·가로 막대·선 차트, 파이프라인, KPI, 전면 그림), 6종 테마+8종 브랜드 강조색, 960×540 WYSIWYG 비율 스케일링, 개요/슬라이드 전환, 그리드 정렬 및 전역 Undo/Redo",
          "자율 도구 실행 에이전트(PDF 페이지 정독·그림 자동 크롭·Vision 검사), PPTEval 시각 균형·오버플로 진단, 발표자 타이머 뷰, 100% 오프라인 OMML .pptx / Beamer / Marp / 발표 대본 내보내기",
        ],
        link: "/ko-KR/guide/slides-studio",
        linkLabel: "논문 슬라이드 스튜디오 살펴보기 →",
        mediaTitle: "Prism 논문 슬라이드 & 저널 클럽 스튜디오",
        mediaHint: "16:9 캔버스, 자동 크롭 그림, 발표자 노트, Agent / Content / Figures 패널이 표시된 3패널 스튜디오 화면.",
      },
      {
        mediaName: "toy-repro-lab",
        eyebrow: "수치 감사 & 토이 재현",
        title: "논문 수치를 자동 검증하고 합성 데이터 재현 노트북을 원클릭 생성",
        desc: "/audit-numbers로 표 평균·상대/절대 % 향상폭·분할 합계·F1 조화평균을 감사하고, /toy-repro로 논문의 핵심 수식이나 알고리즘을 구현한 샌드박스 검증 nbformat: 4 Jupyter Notebook(.ipynb)을 즉시 생성합니다.",
        points: [
          "클라우드 코드 실행 샌드박스 + 로컬 결정론적 산술 엔진 이중 검증 및 클릭 가능한 [p. N] PDF 점프",
          "클릭형 3열 KPI 스코어보드, 적응형 논문 기재 → 계산 결과 비교 행 및 실시간 5단계 애니메이션 진행 카드",
          "엄격한 nbformat: 4 규격, 샌드박스 자동 수정, 내장 PNG 검증 플롯, 셀별 미리보기 및 원자적 Zotero 저장 지원",
        ],
        link: "/ko-KR/guide/math-audit-and-toy-lab",
        linkLabel: "수치 감사 & 토이 재현 살펴보기 →",
        mediaTitle: "원클릭 토이 재현 실습 (/toy-repro .ipynb)",
        mediaHint: "Sandbox Verified 상태, nbformat v4 .ipynb 작업, 인라인 Matplotlib 검증 플롯 및 실행 로그 표시.",
      },
      {
        mediaName: "field-pulse",
        eyebrow: "주간 분야 펄스",
        title: "내 컬렉션에 맞춘 API 키 없는 맞춤형 신규 논문 레이더",
        desc: "1–5개의 Zotero 컬렉션을 추적 목록에 추가하면 로컬 연구 지문과 Tier 1 시맨틱 중심 벡터를 자동 생성합니다. API 키 없이 OpenAlex·arXiv·Semantic Scholar·PubMed에서 내 논문을 인용하거나 연구 주제에 꼭 맞는 최신 논문을 발견하세요.",
        points: [
          "다중 신호 개인화: 로컬 TF-IDF·하이라이트 지문, Rocchio 온라인 취향 적응, 4종 초점 프리셋·가중치 슬라이더, 강조/제외 주제, 팔로우 저자 및 선호 학회",
          "내 라이브러리 피인용 알림(Cites your library), 전체 라이브러리 중복 제거, 소스별 실시간 상태 배지, 투명한 점수 분해 및 사유 기반 숨김 학습",
          "OA PDF 자동 연결 및 일치 컬렉션 분류를 지원하는 원자적 Zotero 가져오기와 기본 꺼짐 선택형 주간 자동 스캔",
        ],
        link: "/ko-KR/guide/field-pulse",
        linkLabel: "주간 분야 펄스 살펴보기 →",
        mediaTitle: "Prism — 주간 분야 펄스 (/pulse)",
        mediaHint: "추적 컬렉션, 개인화 제어 레일, 무료 4대 소스 상태 및 내 라이브러리 피인용 배지가 표시된 2패널 스튜디오 화면.",
      },
      {
        mediaName: "research-canvas",
        eyebrow: "리서치 캔버스",
        title: "논문·실시간 PDF 인용·그림을 60fps 무한 보드에서 공간 배치",
        desc: "Zotero 네이티브 60fps 무한 2D 화이트보드 위에 논문 카드(Prism 브리프 펼치기 지원), 실시간 PDF 하이라이트 인용, 그림 크롭, Markdown + KaTeX 메모, 테마/상충 프레임을 자유롭게 배치하고 Zotero 동기화 및 Obsidian .canvas와 무손실 연동하세요.",
        points: [
          "‘배치됨(On board)’ 중복 방지 배지가 있는 Zotero 라이브러리 서랍, 직접 드래그 앤 드롭, 곡선 베지어 의미 화살표, ⌘F 빠른 찾기 및 인터랙티브 미니맵",
          "AI 자동 클러스터링(Tier 1 시맨틱 벡터 또는 오프라인 TF-IDF) 및 선택 영역 통합(캔버스 초안 생성 / 채팅에서 열기)에 fail-closed 개인정보 가드레일 적용",
          "Zotero 워크스페이스 무충돌 동기화(_ai_canvas_store), zotero:// 딥링크 보존 Obsidian .canvas 무손실 입출력 및 오프라인 SVG·Markdown 개요 내보내기",
        ],
        link: "/ko-KR/guide/research-canvas",
        linkLabel: "공간 리서치 캔버스 살펴보기 →",
        mediaTitle: "Prism — 공간 리서치 캔버스 (/canvas)",
        mediaHint: "On board 배지 라이브러리 서랍, Open PDF 논문 카드, KaTeX 메모, 점선 테마 그룹 프레임 및 미니맵이 표시된 60fps 리서치 캔버스 창.",
      },
      {
        mediaName: "code-bridge",
        eyebrow: "논문 ↔ 코드 브리지",
        title: "논문 수식을 공식 소스 줄에 매핑하고 설정값 차이를 감사",
        desc: "PDF 하이퍼링크나 프로젝트 페이지에 숨겨진 링크까지 포함해 공식 GitHub·GitLab·Hugging Face·Codeberg·Bitbucket 저장소를 API 키 없이 자동 탐지하고, 일반 채팅을 어지럽히지 않는 전용 코드 저장소 사이드바 패널에서 논문과 코드를 대조합니다.",
        points: [
          "채팅·이중 언어와 나란히 전환되는 전용 코드 저장소 워크스페이스: 캐시된 리포트 즉시 재사용, 백그라운드 작업 유지, PDF 선택 액션 시 자동 채팅 복귀",
          "로컬 우선 다층 탐지(PDF 링크 주석·본문·하위 노트) + 프로젝트 페이지·HF Papers·arXiv 폴백으로 컨텍스트 바에 ‘코드 저장소’ 배지 자동 표시",
          "검증된 [p. N] PDF 점프와 원격 #L 줄 링크의 수식 매핑, 결정론적 파서 + LLM 하이퍼파라미터 감사, 오프라인 코드 탐색기, 재현성 체크리스트 및 프라이버시 보호",
        ],
        link: "/ko-KR/guide/code-bridge",
        linkLabel: "논문 ↔ 코드 컴패니언 살펴보기 →",
        mediaTitle: "Prism — 논문 ↔ 코드 저장소 컴패니언 (/code-bridge)",
        mediaHint: "컨텍스트 바 코드 저장소 배지, 3열 하이퍼파라미터 감사 KPI, 검증된 줄 번호 코드 스니펫 및 PDF 점프가 담긴 Code Bridge 카드.",
      },
      {
        mediaName: "library-prism-actions",
        eyebrow: "라이브러리 & 집필",
        title: "맞춤형 우클릭 액션 & 원고 바로 붙여넣기",
        desc: "Zotero 라이브러리 우클릭에서 17가지 맞춤형 Prism Actions(논문 슬라이드 스튜디오·SOTA 벤치마크 탐색기·수식/표 수치 감사·토이 재현 실습 .ipynb·논문 일괄 정리·인용 그래프·합의 및 모순 분석 포함)를 실행하고, 답변을 Overleaf용 LaTeX, Obsidian / Pandoc, 인용된 BibTeX로 즉시 복사하세요.",
        points: [
          "논문 슬라이드 & 저널 클럽 스튜디오: Deep Studio Agent(기획·그림 시각·자기 비평) + 내장 에이전트 채팅(Undo 지원) 및 네이티브 수식 .pptx / Beamer / Marp 내보내기",
          "⌘K / Ctrl+K 빠른 명령 팔레트, 최대 4개 즐겨찾기 모델 바, 핵심 결론 고정 대화 개요 제공",
          "신규 논문 1–20편 일괄 정리(단일 통합 승인 카드 + Undo) 및 zotero:// 링크 유지 /highlights-outline",
          "개인·그룹 라이브러리 Better BibTeX citekey 자동 감지 및 독립된 /translate 번역 대상 언어",
        ],
        link: "/ko-KR/guide/synthesis-and-writing",
        linkLabel: "Prism Actions 및 내보내기 살펴보기 →",
        mediaTitle: "Prism Actions & 학술 집필 복사",
        mediaHint: "라이브러리 우클릭(Prism Actions ▸) 또는 LaTeX / Obsidian 복사 메뉴 영상·스크린샷.",
      },
      {
        mediaName: "skills-and-approval-card",
        eyebrow: "안전한 자동화",
        title: "재사용 가능한 / 스킬과 미리보기 · 승인 · Undo",
        desc: "20개 이상의 내장 SKILL.md 워크플로와 외부 MCP 서버를 실행하세요. 모든 하이라이트, 노트, 메타데이터, 태그, 컬렉션 수정은 인라인 미리보기와 원자적 실행 취소를 지원합니다.",
        points: [
          "도구 유형별 「승인 요청」 또는 「자동 실행」 세부 정책",
          "OpenAlex, arXiv, Crossref, PubMed 등을 아우르는 무키 무료 학술 검색",
          "민감한 태그와 컬렉션을 지키는 Fail-Closed 로컬 전용 개인정보 가드레일",
        ],
        link: "/ko-KR/guide/skills-and-mcp",
        linkLabel: "스킬 · 도구 · MCP 살펴보기 →",
        mediaTitle: "슬래시 스킬 & 인라인 승인 카드",
        mediaHint: "/ 스킬 실행이나 승인 카드에서 적용 및 Undo를 보여주는 짧은 영상 또는 스크린샷.",
      },
    ],
    featuresEyebrow: "핵심 기능",
    featuresTitle: "읽기, 검증, 정리, 집필을 하나의 간결한 흐름으로",
    featuresDesc: "Zotero 라이브러리와 리더에 자연스럽게 녹아들어 연구 몰입을 지켜줍니다.",
    features: [
      {
        icon: "models",
        title: "BYOK · 로컬 모델 & 코드 실행",
        desc: "OpenAI, Claude, Gemini, DeepSeek, OpenRouter 및 로컬 Ollama / LM Studio를 작업 라우팅·캐싱·네이티브 샌드박스 코드 실행과 함께 연결합니다.",
        link: "/ko-KR/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "X-Ray · 코드 브리지 · 수치 감사 & 토이 재현",
        desc: "수식·그림 X-Ray 분석, 공식 GitHub / GitLab / Hugging Face / Codeberg / Bitbucket 소스 줄 매핑 및 하이퍼파라미터 차이 감사(/code-bridge), 표 수치 감사(/audit-numbers), 샌드박스 검증 Jupyter Notebook 생성(/toy-repro .ipynb)을 제공합니다.",
        link: "/ko-KR/guide/code-bridge",
      },
      {
        icon: "matrix",
        title: "딥 리서치 · 그래프 · 캔버스 & 주간 분야 펄스",
        desc: "편집 가능한 연구 계획·근거 원장·일괄 가져오기를 지원하는 하이브리드 자율 딥 리서치(/deep-research), 인용 네트워크, 60fps 공간 리서치 캔버스(/canvas), SOTA/파레토 프론티어, 주간 분야 펄스(/pulse)를 제공합니다.",
        link: "/ko-KR/guide/deep-research",
      },
      {
        icon: "skills",
        title: "Prism Actions & / 스킬",
        desc: "라이브러리 우클릭 메뉴를 맞춤 구성하고 25개의 SKILL.md, 빠른 템플릿 및 채팅 내 OAuth 재연결을 지원하는 양방향 MCP, ChatGPT/Claude/Gemini 웹 원클릭 전달을 활용하세요.",
        link: "/ko-KR/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "슬라이드 스튜디오 · LaTeX · BibTeX",
        desc: "다단계 Deep Studio Agent(기획·그림 시각 이해·자기 비평 개선)로 논문을 주장-근거 슬라이드로 만들고 .pptx / Beamer / Marp 내보내기 또는 LaTeX·Obsidian·.bib 원클릭 복사를 지원합니다.",
        link: "/ko-KR/guide/slides-studio",
      },
      {
        icon: "privacy",
        title: "Fail-Closed 보호 & 실행 취소",
        desc: "키는 기기에만 OS 암호화 저장되며, 민감한 태그·컬렉션의 클라우드 전송을 차단하고 모든 쓰기를 안전하게 되돌립니다.",
        link: "/ko-KR/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "빠른 시작",
    quickStartTitle: "설치부터 원문 근거 답변까지 단 2분",
    quickStartDesc: "회원가입도 외부 중계 서버도 필요 없습니다. Zotero와 원하는 모델만 있으면 됩니다.",
    steps: [
      {
        num: "01",
        title: ".xpi 설치",
        desc: "최신 릴리스를 받아 Zotero 「도구 → 플러그인」에서 설치하세요. 이후 버전은 Prism 설정에서 원클릭으로 업데이트됩니다.",
      },
      {
        num: "02",
        title: "API 키 또는 Ollama 연결",
        desc: "Cmd/Ctrl + J로 Prism을 열고 클라우드 키나 로컬 서버를 추가하세요. 자격 증명은 기기 OS에 암호화 보관됩니다.",
      },
      {
        num: "03",
        title: "정독, 추출 및 집필",
        desc: "여러 논문에 걸쳐 근거 있게 질문하고, 그림 크롭·비교 매트릭스·LaTeX/Obsidian 복사까지 한 번에 활용하세요.",
      },
    ],
    whyEyebrow: "아키텍처",
    whyTitle: "연구자가 안심할 수 있는 로컬 우선 설계",
    whyDesc: "미발표 원고와 연구비 제안서, 장기 라이브러리를 플랫폼 종속 없이 안전하게 보호합니다.",
    bento: [
      {
        tag: "자격 증명",
        title: "OS 암호화 로컬 전용 저장소",
        desc: "API 키, MCP Bearer 토큰, OAuth 2.1 액세스/리프레시 토큰은 기기 내 Zotero 로그인 관리자에만 저장되며 동기화되거나 백업 파일에 포함되지 않습니다.",
      },
      {
        tag: "가드레일",
        title: "Fail-Closed 기밀 보호",
        desc: "태그나 컬렉션(하위 컬렉션 포함)을 보호하면 데이터가 기기를 떠나기 전 모든 클라우드 요청을 차단하고 로컬 모델로 원클릭 전환합니다.",
      },
      {
        tag: "안전성",
        title: "미리보기 → 승인 → 실행 + Undo",
        desc: "하이라이트, 노트, 메타데이터 수정, 태그·컬렉션 정리는 모두 인라인 미리보기 후 적용되며 언제든 원자적으로 되돌릴 수 있습니다.",
      },
      {
        tag: "동기화 & 업데이트",
        title: "네이티브 Zotero 동기화 & SHA-512 검증",
        desc: "트리형 대화·첨부 파일·Prism 브리프가 Zotero Storage / WebDAV 또는 데이터 동기화로 연동되며, 다국어 변경 이력과 SHA-512 검증 후 업데이트됩니다.",
      },
    ],
    ctaTitle: "차분하고 검증 가능한 AI를 Zotero에 더해보세요",
    ctaDesc: "가이드를 통해 모델 구성, 원문 인용 점프, 나만의 연구 워크플로를 바로 시작해 보세요.",
    ctaPrimary: "시작하기",
    ctaSecondary: "최신 .xpi 다운로드",
    guidePrefix: "/ko-KR/guide/getting-started",
  },
};

const PROVIDERS = [
  "OpenAI",
  "Anthropic Claude",
  "Google Gemini",
  "DeepSeek",
  "OpenRouter",
  "Ollama",
  "LM Studio",
  "vLLM",
  "MCP",
];

export function HomeShowcase({ lang = "en" }: { lang?: HomeLang }): JSX.Element {
  const c = COPY[lang] ?? COPY.en;
  const version = typeof __PRISM_VERSION__ !== "undefined" ? __PRISM_VERSION__ : "1.2.3";

  return (
    <div className="prism-home-wrap">
      {/* Whisper-quiet metadata line */}
      <div className="prism-home-meta-block">
        <div className="prism-home-meta-line">
          <span className="prism-home-ver-tag">v{version}</span>
          <span>{c.metaLine}</span>
        </div>
      </div>

      {/* Hero Product Showcase (Screenshot or Video Demo) */}
      <DocScreenshot
        name="hero-showcase"
        title={c.heroShotTitle}
        caption={c.heroShotCaption}
        hint={c.heroShotHint}
        hero
        allowVideo
      />

      {/* Quiet Typographic Providers Bar */}
      <div className="prism-providers-bar">
        <span className="prism-providers-label">{c.providersLabel}</span>
        <div className="prism-providers-list">
          {PROVIDERS.map((name, idx) => (
            <span key={name} className="prism-provider-word">
              {name}
              {idx < PROVIDERS.length - 1 ? (
                <span className="prism-provider-sep" aria-hidden="true">
                  ·
                </span>
              ) : null}
            </span>
          ))}
        </div>
      </div>

      {/* Alternating Visual & Video Feature Spotlights */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.spotlightsEyebrow}</span>
          <h2 className="prism-home-section-title">{c.spotlightsTitle}</h2>
          <p className="prism-home-section-desc">{c.spotlightsDesc}</p>
        </div>

        <div className="prism-spotlights">
          {c.spotlights.map((item, idx) => (
            <div
              key={item.mediaName}
              className={`prism-spotlight-row${idx % 2 === 1 ? " is-reversed" : ""}`}
            >
              <div className="prism-spotlight-copy">
                <span className="prism-spotlight-eyebrow">{item.eyebrow}</span>
                <h3 className="prism-spotlight-title">{item.title}</h3>
                <p className="prism-spotlight-desc">{item.desc}</p>
                <ul className="prism-spotlight-points">
                  {item.points.map((pt) => (
                    <li key={pt}>{pt}</li>
                  ))}
                </ul>
                <a className="prism-spotlight-link" href={withBase(item.link)}>
                  {item.linkLabel}
                </a>
              </div>
              <div className="prism-spotlight-media">
                <DocScreenshot
                  name={item.mediaName}
                  title={item.mediaTitle}
                  caption={item.title}
                  hint={item.mediaHint}
                  allowVideo
                  compact
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Minimalist 3x2 Hairline Capabilities Grid */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.featuresEyebrow}</span>
          <h2 className="prism-home-section-title">{c.featuresTitle}</h2>
          <p className="prism-home-section-desc">{c.featuresDesc}</p>
        </div>

        <div className="prism-hairline-grid">
          {c.features.map((feat) => (
            <a key={feat.title} className="prism-hairline-cell" href={withBase(feat.link)}>
              <span className="prism-hairline-icon">
                <FeatureGlyph kind={feat.icon} />
              </span>
              <h3 className="prism-hairline-title">{feat.title}</h3>
              <p className="prism-hairline-desc">{feat.desc}</p>
            </a>
          ))}
        </div>
      </section>

      {/* Airy 3-Step Horizontal Rules */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.quickStartEyebrow}</span>
          <h2 className="prism-home-section-title">{c.quickStartTitle}</h2>
          <p className="prism-home-section-desc">{c.quickStartDesc}</p>
        </div>

        <div className="prism-steps-minimal">
          {c.steps.map((step) => (
            <div key={step.num} className="prism-step-col">
              <span className="prism-step-index">{step.num}</span>
              <h3 className="prism-step-title">{step.title}</h3>
              <p className="prism-step-desc">{step.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Quiet 2x2 Architecture & Privacy Pillars */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.whyEyebrow}</span>
          <h2 className="prism-home-section-title">{c.whyTitle}</h2>
          <p className="prism-home-section-desc">{c.whyDesc}</p>
        </div>

        <div className="prism-bento-minimal">
          {c.bento.map((item) => (
            <div key={item.title} className="prism-bento-cell">
              <span className="prism-bento-eyebrow">{item.tag}</span>
              <h3 className="prism-bento-title">{item.title}</h3>
              <p className="prism-bento-desc">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Support Prism — Buy Me a Coffee Card + QR Code */}
      <section className="prism-home-section">
        <SupportCard lang={lang} />
      </section>

      {/* Understated Editorial CTA */}
      <section className="prism-home-cta">
        <h2 className="prism-home-cta-title">{c.ctaTitle}</h2>
        <p className="prism-home-cta-desc">{c.ctaDesc}</p>
        <div className="prism-home-cta-actions">
          <a className="prism-cta-btn prism-cta-btn-primary" href={withBase(c.guidePrefix)}>
            {c.ctaPrimary}
          </a>
          <a
            className="prism-cta-btn prism-cta-btn-secondary"
            href="https://github.com/lemingshen/Prism/releases/latest"
            target="_blank"
            rel="noreferrer"
          >
            {c.ctaSecondary}
          </a>
        </div>
      </section>
    </div>
  );
}
