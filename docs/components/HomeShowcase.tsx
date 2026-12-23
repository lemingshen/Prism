import { useDark, withBase } from "@rspress/core/runtime";
import type { JSX } from "react";
import { useState } from "react";
import { DocScreenshot } from "./DocScreenshot";
import { SupportCard } from "./SupportCard";

declare const __PRISM_DOC_MEDIA__: string[];

export type HomeLang = "en" | "zh-CN" | "zh-HK" | "ja-JP" | "ko-KR";

type CategoryIconKind = "read" | "synthesize" | "verify" | "studios" | "library";
type FeatureIconKind = "models" | "citations" | "matrix" | "studios" | "skills" | "privacy";

interface StageView {
  id: string;
  label: string;
  mediaName: string;
  title: string;
  desc: string;
  link: string;
}

interface StageCategory {
  id: string;
  icon: CategoryIconKind;
  label: string;
  views: StageView[];
}

interface FeatureItem {
  icon: FeatureIconKind;
  title: string;
  desc: string;
  link: string;
}

interface StepItem {
  num: string;
  title: string;
  desc: string;
}

interface PrincipleItem {
  tag: string;
  title: string;
  desc: string;
}

interface HomeCopy {
  heroShotTitle: string;
  heroShotCaption: string;
  metaTraits: string[];
  providersLabel: string;
  tourEyebrow: string;
  tourTitle: string;
  tourDesc: string;
  readGuideLabel: string;
  categories: StageCategory[];
  featuresEyebrow: string;
  featuresTitle: string;
  featuresDesc: string;
  features: FeatureItem[];
  quickStartEyebrow: string;
  quickStartTitle: string;
  quickStartDesc: string;
  steps: StepItem[];
  whyEyebrow: string;
  whyTitle: string;
  whyDesc: string;
  principles: PrincipleItem[];
  ctaTitle: string;
  ctaDesc: string;
  ctaPrimary: string;
  ctaSecondary: string;
  guidePrefix: string;
}

const VIDEO_EXTS = ["mp4", "webm", "mov"] as const;
const IMAGE_EXTS = ["png", "webp", "jpg", "jpeg", "gif", "avif"] as const;
const MEDIA_DIRS = ["/videos", "/images"] as const;

interface ResolvedMedia {
  kind: "video" | "image";
  src: string;
  poster?: string;
}

function findMediaPath(
  fileSet: Set<string>,
  baseName: string,
  exts: readonly string[],
): string | null {
  for (const dir of MEDIA_DIRS) {
    for (const ext of exts) {
      const candidate = `${dir}/${baseName}.${ext}`;
      if (fileSet.has(candidate)) return candidate;
    }
  }
  return null;
}

function resolveStageMedia(name: string, dark: boolean): ResolvedMedia | null {
  const files = typeof __PRISM_DOC_MEDIA__ !== "undefined" ? __PRISM_DOC_MEDIA__ : [];
  if (!Array.isArray(files) || files.length === 0) return null;
  const fileSet = new Set(files);

  const poster =
    (dark ? findMediaPath(fileSet, `${name}-dark`, IMAGE_EXTS) : null) ??
    findMediaPath(fileSet, name, IMAGE_EXTS) ??
    undefined;

  const video =
    (dark ? findMediaPath(fileSet, `${name}-dark`, VIDEO_EXTS) : null) ??
    findMediaPath(fileSet, name, VIDEO_EXTS);

  if (video) return { kind: "video", src: video, poster };
  if (poster) return { kind: "image", src: poster };
  return null;
}

function CategoryGlyph({ kind }: { kind: CategoryIconKind }): JSX.Element {
  switch (kind) {
    case "read":
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17.5H6.5A2.5 2.5 0 0 0 4 23V5.5Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path
            d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v17.5h5.5A2.5 2.5 0 0 1 20 23V5.5Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "synthesize":
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="6" cy="6" r="2.5" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="18" cy="6" r="2.5" stroke="currentColor" strokeWidth="1.7" />
          <circle cx="12" cy="18" r="2.5" stroke="currentColor" strokeWidth="1.7" />
          <path
            d="M8.2 7.2L11 15.6M15.8 7.2L13 15.6M8.5 6h7"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
    case "verify":
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M8.5 8L4.5 12L8.5 16M15.5 8L19.5 12L15.5 16M13.5 5.5L10.5 18.5"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "studios":
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.7" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.7" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.7" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" stroke="currentColor" strokeWidth="1.7" />
        </svg>
      );
    case "library":
      return (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3.5L14.2 9L20 11.2L14.2 13.4L12 19L9.8 13.4L4 11.2L9.8 9L12 3.5Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

function FeatureGlyph({ kind }: { kind: FeatureIconKind }): JSX.Element {
  switch (kind) {
    case "models":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3L20 7.5V16.5L12 21L4 16.5V7.5L12 3Z" stroke="currentColor" strokeWidth="1.55" />
          <path d="M12 12L20 7.5M12 12V21M12 12L4 7.5" stroke="currentColor" strokeWidth="1.55" />
        </svg>
      );
    case "citations":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="4" y="3.5" width="16" height="17" rx="2.5" stroke="currentColor" strokeWidth="1.55" />
          <path
            d="M8 8.5H16M8 12.5H13.5M8 16.5H11.5"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
          />
          <circle cx="16.2" cy="15.8" r="1.6" fill="currentColor" />
        </svg>
      );
    case "matrix":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" stroke="currentColor" strokeWidth="1.55" />
          <path d="M3.5 9.5H20.5M9.5 9.5V19.5M15 9.5V19.5" stroke="currentColor" strokeWidth="1.55" />
        </svg>
      );
    case "studios":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3.5" y="4" width="17" height="12.5" rx="2" stroke="currentColor" strokeWidth="1.55" />
          <path
            d="M8.5 20H15.5M12 16.5V20M7.5 11.5L10.5 8.5L13 11L16.5 7.5"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "skills":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M14.5 4.5L9.5 19.5M6.5 9L3.5 12L6.5 15M17.5 9L20.5 12L17.5 15"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "privacy":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 3.5L19 6.5V11.8C19 16.1 16 19.6 12 20.8C8 19.6 5 16.1 5 11.8V6.5L12 3.5Z"
            stroke="currentColor"
            strokeWidth="1.55"
          />
          <path
            d="M9.2 12.1L11.2 14.1L15 10.2"
            stroke="currentColor"
            strokeWidth="1.55"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

const COPY: Record<HomeLang, HomeCopy> = {
  en: {
    heroShotTitle: "Zotero Reader · Prism",
    heroShotCaption:
      "Ask grounded questions beside any PDF, EPUB, or snapshot — click any citation badge to jump straight to the highlighted passage.",
    metaTraits: ["BYOK & Local LLMs", "Zero Accounts", "Zero Telemetry", "MIT Open Source"],
    providersLabel: "Works with any frontier or local model",
    tourEyebrow: "Workspace Tour",
    tourTitle: "Built for every stage of scholarly work",
    tourDesc: "Explore five focused workflows — all native to Zotero, without leaving your library.",
    readGuideLabel: "Read guide",
    categories: [
      {
        id: "read",
        icon: "read",
        label: "Read & Cite",
        views: [
          {
            id: "citations",
            label: "Inline Citations",
            mediaName: "citations-hover-jump",
            title: "Every claim linked directly to the exact PDF passage",
            desc: "Hover numbered citation badges to preview verbatim quotes, or click to jump straight to a flashing highlight in Zotero Reader.",
            link: "/guide/reading-and-chat",
          },
          {
            id: "bilingual",
            label: "Bilingual Read",
            mediaName: "bilingual-read",
            title: "Page-synced bilingual reading beside your PDF",
            desc: "Read full academic pages side-by-side with KaTeX formula protection, zero-token engines, and click-to-highlight jumps.",
            link: "/guide/bilingual-read",
          },
          {
            id: "popup-translate",
            label: "Popup Translate",
            mediaName: "ai-translation",
            title: "Instant Reader popup translation with 1-click AI Enhance",
            desc: "Select any text in Zotero Reader for automatic 0-token popup translation, or click ✦ AI Enhance to stream a paper-context-aware translation inline.",
            link: "/guide/bilingual-read",
          },
          {
            id: "guided",
            label: "Guided Skim",
            mediaName: "guide-read",
            title: "Five-highlight roadmaps tailored to how you read",
            desc: "Turn dense papers into an actionable Must-Read guide with color-coded Zotero PDF highlights and one-click Undo.",
            link: "/guide/guided-read",
          },
        ],
      },
      {
        id: "synthesize",
        icon: "synthesize",
        label: "Synthesize",
        views: [
          {
            id: "deep-research",
            label: "Deep Research",
            mediaName: "deep-research",
            title: "Autonomous reviews across your library and the web",
            desc: "Plan multi-step literature investigations that unite local Zotero PDFs with live OpenAlex, arXiv, and PubMed search.",
            link: "/guide/deep-research",
          },
          {
            id: "matrix",
            label: "Extraction Matrix",
            mediaName: "extraction-matrix",
            title: "Turn dozens of papers into a structured evidence table",
            desc: "Extract methods, datasets, and metrics across collections with clickable page proof and CSV, Excel, or LaTeX export.",
            link: "/guide/synthesis-and-writing",
          },
          {
            id: "graph",
            label: "Citation Graph",
            mediaName: "citation-graph",
            title: "See citation clusters, consensus, and contradictions",
            desc: "Map seminal references and cross-paper conflicts visually, and import missing open-access papers straight into Zotero.",
            link: "/guide/synthesis-and-writing",
          },
        ],
      },
      {
        id: "verify",
        icon: "verify",
        label: "Verify & Code",
        views: [
          {
            id: "diff",
            label: "Paper Diff",
            mediaName: "paper-diff",
            title: "Pinpoint what truly changed between two papers",
            desc: "Compare architectures, KaTeX equations, baselines, and metric deltas side-by-side with dual PDF jump links.",
            link: "/guide/paper-diff",
          },
          {
            id: "code-bridge",
            label: "Paper ↔ Code",
            mediaName: "code-bridge",
            title: "Map equations to official source lines & catch drift",
            desc: "Discover official GitHub or Hugging Face repositories and audit paper hyperparameters directly against the codebase.",
            link: "/guide/code-bridge",
          },
          {
            id: "toy-lab",
            label: "Math & Toy Lab",
            mediaName: "toy-repro-lab",
            title: "Audit table math or run synthetic toy notebooks",
            desc: "Verify reported averages and gains deterministically, or generate a sandbox-tested Jupyter Notebook (.ipynb) in one click.",
            link: "/guide/math-audit-and-toy-lab",
          },
        ],
      },
      {
        id: "studios",
        icon: "studios",
        label: "Studios & Canvas",
        views: [
          {
            id: "canvas",
            label: "Research Canvas",
            mediaName: "research-canvas",
            title: "Think spatially across papers, quotes, and figures",
            desc: "Organize paper cards, live PDF highlights, and KaTeX notes on a 60fps whiteboard synced via Zotero and Obsidian .canvas.",
            link: "/guide/research-canvas",
          },
          {
            id: "slides",
            label: "Slides Studio",
            mediaName: "slides-studio-workspace",
            title: "Transform papers into visual journal-club slide decks",
            desc: "Auto-crop paper figures, refine layouts with an interactive Studio Agent, and export offline to .pptx, Beamer, or Marp.",
            link: "/guide/slides-studio",
          },
          {
            id: "pulse",
            label: "Field Pulse",
            mediaName: "field-pulse",
            title: "A personalized zero-key radar for new papers",
            desc: "Track newly published work citing your collections across OpenAlex, arXiv, and PubMed — with one-click Zotero import.",
            link: "/guide/field-pulse",
          },
        ],
      },
      {
        id: "library",
        icon: "library",
        label: "Library & Skills",
        views: [
          {
            id: "skills",
            label: "Skills & Undo",
            mediaName: "skills-and-approval-card",
            title: "Reusable / skills and MCP with inline Preview & Undo",
            desc: "Launch custom SKILL.md workflows or external MCP tools where every Zotero edit previews first and reverses atomically.",
            link: "/guide/skills-and-mcp",
          },
          {
            id: "memory",
            label: "Project Memory",
            mediaName: "knowledge-hub",
            title: "Persistent research memory across every collection",
            desc: "Capture key findings, notation, and open questions in a synced Knowledge Hub that informs future chats automatically.",
            link: "/guide/collection-memory",
          },
          {
            id: "taxonomy",
            label: "Library Hygiene",
            mediaName: "tag-taxonomy",
            title: "Normalize tags and upgrade arXiv preprints cleanly",
            desc: "Merge messy tag variants, clean metadata, and upgrade preprints to published journal versions with full Undo safety.",
            link: "/guide/library-hygiene",
          },
        ],
      },
    ],
    featuresEyebrow: "Capabilities",
    featuresTitle: "Quiet depth, seamlessly integrated",
    featuresDesc: "Everything stays inside Zotero — fast, verifiable, and strictly under your control.",
    features: [
      {
        icon: "models",
        title: "Any Model, Local or Cloud",
        desc: "Connect OpenAI, Claude, Gemini, DeepSeek, OpenRouter, Ollama, or LM Studio with smart task routing.",
        link: "/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "Verifiable Reading & X-Ray",
        desc: "Click-to-jump citations, scanned PDF OCR, figure cropping, bilingual reading, and equation X-Ray.",
        link: "/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "Multi-Paper Synthesis",
        desc: "Deep Research, extraction matrices, citation graphs, contradiction radar, and structured Paper Diff.",
        link: "/guide/deep-research",
      },
      {
        icon: "studios",
        title: "Visual Studios & Writing",
        desc: "Research Canvas, Paper-to-Slides (.pptx / Beamer), and one-click Overleaf LaTeX, Obsidian, or BibTeX copy.",
        link: "/guide/slides-studio",
      },
      {
        icon: "skills",
        title: "Skills, Memory & MCP",
        desc: "Quick Skill Ribbon, bidirectional MCP, per-collection Project Memory, and 25 right-click Prism Actions.",
        link: "/guide/skills-and-mcp",
      },
      {
        icon: "privacy",
        title: "Local-First Privacy",
        desc: "OS-encrypted keys, fail-closed cloud blocking for confidential items, and atomic Undo on every edit.",
        link: "/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "Quick Start",
    quickStartTitle: "From install to cited answers in two minutes",
    quickStartDesc: "No accounts. No proxy servers. Just Zotero and your model.",
    steps: [
      {
        num: "01",
        title: "Install the .xpi",
        desc: "Download the latest release and add it via Zotero's Tools → Plugins.",
      },
      {
        num: "02",
        title: "Connect a Model",
        desc: "Press Cmd/Ctrl + J and add a cloud API key or local Ollama / LM Studio server.",
      },
      {
        num: "03",
        title: "Read, Verify & Write",
        desc: "Ask questions with clickable page proof, compare papers, and export clean citations.",
      },
    ],
    whyEyebrow: "Trust & Architecture",
    whyTitle: "Designed for real academic rigor",
    whyDesc: "Built for unpublished manuscripts, grant drafts, and decade-long libraries.",
    principles: [
      {
        tag: "Credentials",
        title: "OS-Encrypted Local Storage",
        desc: "API keys and MCP tokens stay exclusively in Zotero's Login Manager — never synced or exported.",
      },
      {
        tag: "Guardrail",
        title: "Fail-Closed Privacy",
        desc: "Protected tags and collections block cloud calls before data ever leaves your computer.",
      },
      {
        tag: "Safety",
        title: "Preview, Approve & Undo",
        desc: "Highlights, notes, tags, and metadata fixes preview inline and stay atomically reversible.",
      },
      {
        tag: "Sync",
        title: "Native Zotero Sync",
        desc: "Chats, briefs, and canvases sync through Zotero Storage or WebDAV with SHA-512 verified updates.",
      },
    ],
    ctaTitle: "Bring calm, verifiable AI to your Zotero library",
    ctaDesc: "Follow the quick guide to connect your first model and start reading with page-level proof.",
    ctaPrimary: "Get Started",
    ctaSecondary: "Download Latest .xpi",
    guidePrefix: "/guide/getting-started",
  },
  "zh-CN": {
    heroShotTitle: "Zotero 阅读器 · Prism",
    heroShotCaption: "在 PDF、EPUB 与网页快照旁直接对话，点击任意引用角标即可精准跳转并闪烁高亮原文。",
    metaTraits: ["自带密钥与本地模型", "零账号", "零遥测", "MIT 开源"],
    providersLabel: "无缝兼容主流云端与本地大模型",
    tourEyebrow: "核心场景",
    tourTitle: "覆盖科研阅读与写作的每一个环节",
    tourDesc: "五大原生科研工作流，无需离开 Zotero，轻点标签即可预览。",
    readGuideLabel: "阅读指南",
    categories: [
      {
        id: "read",
        icon: "read",
        label: "精读与溯源",
        views: [
          {
            id: "citations",
            label: "行内引用跳转",
            mediaName: "citations-hover-jump",
            title: "每一条结论，一点直达原文段落",
            desc: "悬停数字角标即时预览原句，点击直达 Zotero 阅读器对应页码并闪烁高亮。",
            link: "/zh-CN/guide/reading-and-chat",
          },
          {
            id: "bilingual",
            label: "双语伴读",
            mediaName: "bilingual-read",
            title: "与 PDF 页码同步的双语对照阅读",
            desc: "保护 KaTeX 公式与学术排版，支持零 Token 免费引擎整页对照与点击回跳原文。",
            link: "/zh-CN/guide/bilingual-read",
          },
          {
            id: "popup-translate",
            label: "划词即译",
            mediaName: "ai-translation",
            title: "阅读器划词自动翻译与一键 ✦ AI 增强",
            desc: "在 Zotero 阅读器选中文本即自动显示零 Token 译文，点击 ✦ AI 增强可结合论文上下文在弹窗内实时精翻。",
            link: "/zh-CN/guide/bilingual-read",
          },
          {
            id: "guided",
            label: "导读与速览",
            mediaName: "guide-read",
            title: "按研究角色定制必读路线与 5 色高亮",
            desc: "一键提炼论文核心脉络并写入 5 条结构化 PDF 高亮，随时原子撤销。",
            link: "/zh-CN/guide/guided-read",
          },
        ],
      },
      {
        id: "synthesize",
        icon: "synthesize",
        label: "跨文献综合",
        views: [
          {
            id: "deep-research",
            label: "深度调研",
            mediaName: "deep-research",
            title: "打通本地文献库与学术全网的自主调研",
            desc: "自动规划多步检索，结合本地 Zotero PDF 与 OpenAlex、arXiv、PubMed 输出带引用综述。",
            link: "/zh-CN/guide/deep-research",
          },
          {
            id: "matrix",
            label: "科研抽取矩阵",
            mediaName: "extraction-matrix",
            title: "将数十篇论文提炼为结构化证据对比表",
            desc: "批量抽取方法、数据集与实验指标，保留页码溯源，支持 CSV、Excel 与 LaTeX 导出。",
            link: "/zh-CN/guide/synthesis-and-writing",
          },
          {
            id: "graph",
            label: "引文图谱",
            mediaName: "citation-graph",
            title: "洞察引文聚类、学术共识与结论分歧",
            desc: "可视化探索关键文献脉络与跨论文矛盾，缺失的开放获取论文一键导入 Zotero。",
            link: "/zh-CN/guide/synthesis-and-writing",
          },
        ],
      },
      {
        id: "verify",
        icon: "verify",
        label: "验证与代码",
        views: [
          {
            id: "diff",
            label: "论文对比",
            mediaName: "paper-diff",
            title: "精准定位两篇论文的实质差异",
            desc: "并排对比方法、KaTeX 公式、基线设置与指标变化，附带双篇 PDF 页码跳转。",
            link: "/zh-CN/guide/paper-diff",
          },
          {
            id: "code-bridge",
            label: "论文 ↔ 代码",
            mediaName: "code-bridge",
            title: "公式直连官方源码行，排查超参偏差",
            desc: "自动发现 GitHub 与 Hugging Face 仓库，将论文设定与代码实现逐项核对。",
            link: "/zh-CN/guide/code-bridge",
          },
          {
            id: "toy-lab",
            label: "数值审计与复现",
            mediaName: "toy-repro-lab",
            title: "核查表格数值，或一键生成可运行 Notebook",
            desc: "离线精确验算表格均值与增幅，或在沙箱中生成验证通过的 .ipynb 最小复现脚本。",
            link: "/zh-CN/guide/math-audit-and-toy-lab",
          },
        ],
      },
      {
        id: "studios",
        icon: "studios",
        label: "工作台与画布",
        views: [
          {
            id: "canvas",
            label: "科研画布",
            mediaName: "research-canvas",
            title: "在无限白板上空间化梳理文献与摘录",
            desc: "自由排布论文卡片、PDF 高亮与 KaTeX 笔记，原生同步并兼容 Obsidian .canvas。",
            link: "/zh-CN/guide/research-canvas",
          },
          {
            id: "slides",
            label: "论文转幻灯片",
            mediaName: "slides-studio-workspace",
            title: "一键把论文变成组会级演示文稿",
            desc: "自动裁剪论文图表并由内置智能体打磨排版，离线导出 .pptx、Beamer 或 Marp。",
            link: "/zh-CN/guide/slides-studio",
          },
          {
            id: "pulse",
            label: "每周前沿雷达",
            mediaName: "field-pulse",
            title: "贴合你研究方向的零密钥新文雷达",
            desc: "持续追踪引用你核心文献的新论文，跨 OpenAlex、arXiv 与 PubMed 一键入库。",
            link: "/zh-CN/guide/field-pulse",
          },
        ],
      },
      {
        id: "library",
        icon: "library",
        label: "技能与文献库",
        views: [
          {
            id: "skills",
            label: "技能与安全撤销",
            mediaName: "skills-and-approval-card",
            title: "可复用 / 技能与 MCP，先预览后写入",
            desc: "一键调用 SKILL.md 工作流与外部 MCP 工具，所有 Zotero 修改均可预览与原子撤销。",
            link: "/zh-CN/guide/skills-and-mcp",
          },
          {
            id: "memory",
            label: "项目记忆中心",
            mediaName: "knowledge-hub",
            title: "沉淀跨会话的分类知识记忆",
            desc: "将核心结论、符号约定与待解问题保存在分类知识中心，后续对话自动承接上下文。",
            link: "/zh-CN/guide/collection-memory",
          },
          {
            id: "taxonomy",
            label: "文献库治理",
            mediaName: "tag-taxonomy",
            title: "规范标签体系并自动升级预印本",
            desc: "合并杂乱标签、补全题录，并将 arXiv 预印本安全升级为正式发表版本。",
            link: "/zh-CN/guide/library-hygiene",
          },
        ],
      },
    ],
    featuresEyebrow: "核心能力",
    featuresTitle: "克制而深厚，原生融入 Zotero",
    featuresDesc: "所有能力均在你的本地文献库内完成，专注、可溯源且完全可控。",
    features: [
      {
        icon: "models",
        title: "任意云端与本地模型",
        desc: "自由接入 OpenAI、Claude、Gemini、DeepSeek、OpenRouter、Ollama 与 LM Studio。",
        link: "/zh-CN/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "可溯源精读与透视",
        desc: "行内引用跳转、扫描 PDF OCR、框选图表识图、双语伴读与公式 X-Ray。",
        link: "/zh-CN/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "跨论文深度综合",
        desc: "自主深度调研、抽取矩阵、引文图谱、矛盾雷达与结构化论文对比。",
        link: "/zh-CN/guide/deep-research",
      },
      {
        icon: "studios",
        title: "可视化工作台与写作",
        desc: "科研画布、论文转幻灯片，以及 Overleaf LaTeX、Obsidian 与 BibTeX 一键复制。",
        link: "/zh-CN/guide/slides-studio",
      },
      {
        icon: "skills",
        title: "技能、记忆与 MCP",
        desc: "快捷技能栏、双向 MCP、分类项目记忆与 25 项右键 Prism Actions。",
        link: "/zh-CN/guide/skills-and-mcp",
      },
      {
        icon: "privacy",
        title: "本地优先与严格隐私",
        desc: "系统级密钥加密、涉密文献 Fail-Closed 断网保护，以及全链路原子撤销。",
        link: "/zh-CN/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "快速开始",
    quickStartTitle: "两分钟内，从安装到获得带引用的回答",
    quickStartDesc: "无需注册账号，无需第三方中转，只需 Zotero 与你选择的模型。",
    steps: [
      {
        num: "01",
        title: "安装 .xpi 插件",
        desc: "下载最新版，在 Zotero「工具 → 插件」中一键安装，后续可在设置内自动更新。",
      },
      {
        num: "02",
        title: "连接云端或本地模型",
        desc: "按 Cmd/Ctrl + J 打开 Prism，填入 API 密钥或本地 Ollama / LM Studio 地址。",
      },
      {
        num: "03",
        title: "精读、验证与写作",
        desc: "开始带原文页码跳转的提问、跨篇对比分析，并一键导出规范学术引用。",
      },
    ],
    whyEyebrow: "信任与架构",
    whyTitle: "面向严谨科研的本地优先架构",
    whyDesc: "为未发表手稿、基金申报书与长期积累的文献库保驾护航。",
    principles: [
      {
        tag: "凭据安全",
        title: "系统级加密，绝不外泄",
        desc: "API 密钥与 MCP 令牌仅存在本机 Zotero 登录管理器中，永不同步或导出。",
      },
      {
        tag: "隐私护栏",
        title: "Fail-Closed 涉密隔离",
        desc: "受保护的标签与分类会在数据离机前拦截所有云端请求，并支持一键切回本地模型。",
      },
      {
        tag: "操作安全",
        title: "先预览、后审批、可撤销",
        desc: "高亮、笔记、标签与题录修改均行内预览确认，随时一键原子回退。",
      },
      {
        tag: "原生同步",
        title: "Zotero 同步与 SHA-512 校验",
        desc: "会话、速览与画布随 Zotero Storage / WebDAV 原生同步，更新包全程校验。",
      },
    ],
    ctaTitle: "为你的 Zotero 带来沉静、可验证的 AI 体验",
    ctaDesc: "阅读简明指南，几分钟内配置模型并开启可溯源的科研工作流。",
    ctaPrimary: "快速开始",
    ctaSecondary: "下载最新 .xpi",
    guidePrefix: "/zh-CN/guide/getting-started",
  },
  "zh-HK": {
    heroShotTitle: "Zotero 閱讀器 · Prism",
    heroShotCaption: "在 PDF、EPUB 與網頁快照旁直接對話，點擊任意引用角標即可精準跳轉並閃爍高亮原文。",
    metaTraits: ["自備金鑰與本機模型", "零帳號", "零遙測", "MIT 開源"],
    providersLabel: "無縫相容主流雲端與本機大模型",
    tourEyebrow: "核心場景",
    tourTitle: "涵蓋科研閱讀與寫作的每一個環節",
    tourDesc: "五大原生科研工作流，無需離開 Zotero，輕點分頁即可預覽。",
    readGuideLabel: "閱讀指南",
    categories: [
      {
        id: "read",
        icon: "read",
        label: "精讀與溯源",
        views: [
          {
            id: "citations",
            label: "行內引用跳轉",
            mediaName: "citations-hover-jump",
            title: "每一條結論，一點直達原文段落",
            desc: "懸停數字角標即時預覽原句，點擊直達 Zotero 閱讀器對應頁碼並閃爍高亮。",
            link: "/zh-HK/guide/reading-and-chat",
          },
          {
            id: "bilingual",
            label: "雙語伴讀",
            mediaName: "bilingual-read",
            title: "與 PDF 頁碼同步的雙語對照閱讀",
            desc: "保護 KaTeX 公式與學術排版，支援零 Token 免費引擎整頁對照與點擊回跳原文。",
            link: "/zh-HK/guide/bilingual-read",
          },
          {
            id: "popup-translate",
            label: "劃詞即譯",
            mediaName: "ai-translation",
            title: "閱讀器劃詞自動翻譯與一鍵 ✦ AI 增強",
            desc: "在 Zotero 閱讀器選取文字即自動顯示零 Token 譯文，點擊 ✦ AI 增強可結合論文上下文於彈窗內即時精譯。",
            link: "/zh-HK/guide/bilingual-read",
          },
          {
            id: "guided",
            label: "導讀與速覽",
            mediaName: "guide-read",
            title: "按研究角色訂製必讀路線與 5 色高亮",
            desc: "一鍵提煉論文核心脈絡並寫入 5 條結構化 PDF 高亮，隨時原子復原。",
            link: "/zh-HK/guide/guided-read",
          },
        ],
      },
      {
        id: "synthesize",
        icon: "synthesize",
        label: "跨文獻綜合",
        views: [
          {
            id: "deep-research",
            label: "深度調研",
            mediaName: "deep-research",
            title: "打通本機文獻庫與學術全網的自主調研",
            desc: "自動規劃多步檢索，結合本機 Zotero PDF 與 OpenAlex、arXiv、PubMed 輸出帶引用綜述。",
            link: "/zh-HK/guide/deep-research",
          },
          {
            id: "matrix",
            label: "科研擷取矩陣",
            mediaName: "extraction-matrix",
            title: "將數十篇論文提煉為結構化證據對比表",
            desc: "批次擷取方法、資料集與實驗指標，保留頁碼溯源，支援 CSV、Excel 與 LaTeX 匯出。",
            link: "/zh-HK/guide/synthesis-and-writing",
          },
          {
            id: "graph",
            label: "引文圖譜",
            mediaName: "citation-graph",
            title: "洞察引文聚類、學術共識與結論分歧",
            desc: "視覺化探索關鍵文獻脈絡與跨論文矛盾，缺失的開放取用論文一鍵匯入 Zotero。",
            link: "/zh-HK/guide/synthesis-and-writing",
          },
        ],
      },
      {
        id: "verify",
        icon: "verify",
        label: "驗證與程式碼",
        views: [
          {
            id: "diff",
            label: "論文對比",
            mediaName: "paper-diff",
            title: "精準定位兩篇論文的實質差異",
            desc: "並排對比方法、KaTeX 公式、基線設定與指標變化，附帶雙篇 PDF 頁碼跳轉。",
            link: "/zh-HK/guide/paper-diff",
          },
          {
            id: "code-bridge",
            label: "論文 ↔ 程式碼",
            mediaName: "code-bridge",
            title: "公式直連官方原始碼行，排查超參偏差",
            desc: "自動發掘 GitHub 與 Hugging Face 儲存庫，將論文設定與程式碼實作逐項核對。",
            link: "/zh-HK/guide/code-bridge",
          },
          {
            id: "toy-lab",
            label: "數值審計與復現",
            mediaName: "toy-repro-lab",
            title: "核查表格數值，或一鍵產生可執行 Notebook",
            desc: "離線精確驗算表格均值與增幅，或在沙箱中產生驗證通過的 .ipynb 最小復現腳本。",
            link: "/zh-HK/guide/math-audit-and-toy-lab",
          },
        ],
      },
      {
        id: "studios",
        icon: "studios",
        label: "工作台與畫布",
        views: [
          {
            id: "canvas",
            label: "科研畫布",
            mediaName: "research-canvas",
            title: "在無限白板上空間化梳理文獻與摘錄",
            desc: "自由排布論文卡片、PDF 高亮與 KaTeX 筆記，原生同步並相容 Obsidian .canvas。",
            link: "/zh-HK/guide/research-canvas",
          },
          {
            id: "slides",
            label: "論文轉投影片",
            mediaName: "slides-studio-workspace",
            title: "一鍵將論文變成研討會級簡報",
            desc: "自動裁切論文圖表並由內建智能體優化排版，離線匯出 .pptx、Beamer 或 Marp。",
            link: "/zh-HK/guide/slides-studio",
          },
          {
            id: "pulse",
            label: "每週前沿雷達",
            mediaName: "field-pulse",
            title: "貼合你研究方向的零金鑰新文雷達",
            desc: "持續追蹤引用你核心文獻的新論文，跨 OpenAlex、arXiv 與 PubMed 一鍵入庫。",
            link: "/zh-HK/guide/field-pulse",
          },
        ],
      },
      {
        id: "library",
        icon: "library",
        label: "技能與文獻庫",
        views: [
          {
            id: "skills",
            label: "技能與安全復原",
            mediaName: "skills-and-approval-card",
            title: "可重複使用 / 技能與 MCP，先預覽後寫入",
            desc: "一鍵呼叫 SKILL.md 工作流與外部 MCP 工具，所有 Zotero 修改皆可預覽與原子復原。",
            link: "/zh-HK/guide/skills-and-mcp",
          },
          {
            id: "memory",
            label: "專案記憶中心",
            mediaName: "knowledge-hub",
            title: "沉澱跨對話的分類知識記憶",
            desc: "將核心結論、符號約定與待解問題儲存在分類知識中心，後續對話自動承接脈絡。",
            link: "/zh-HK/guide/collection-memory",
          },
          {
            id: "taxonomy",
            label: "文獻庫治理",
            mediaName: "tag-taxonomy",
            title: "規範標籤體系並自動升級預印本",
            desc: "合併雜亂標籤、補全書目，並將 arXiv 預印本安全升級為正式發表版本。",
            link: "/zh-HK/guide/library-hygiene",
          },
        ],
      },
    ],
    featuresEyebrow: "核心能力",
    featuresTitle: "克制而深厚，原生融入 Zotero",
    featuresDesc: "所有能力均在你的本機文獻庫內完成，專注、可溯源且完全可控。",
    features: [
      {
        icon: "models",
        title: "任意雲端與本機模型",
        desc: "自由連線 OpenAI、Claude、Gemini、DeepSeek、OpenRouter、Ollama 與 LM Studio。",
        link: "/zh-HK/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "可溯源精讀與透視",
        desc: "行內引用跳轉、掃描 PDF OCR、框選圖表識圖、雙語伴讀與公式 X-Ray。",
        link: "/zh-HK/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "跨論文深度綜合",
        desc: "自主深度調研、擷取矩陣、引文圖譜、矛盾雷達與結構化論文對比。",
        link: "/zh-HK/guide/deep-research",
      },
      {
        icon: "studios",
        title: "視覺化工作台與寫作",
        desc: "科研畫布、論文轉投影片，以及 Overleaf LaTeX、Obsidian 與 BibTeX 一鍵複製。",
        link: "/zh-HK/guide/slides-studio",
      },
      {
        icon: "skills",
        title: "技能、記憶與 MCP",
        desc: "快捷技能列、雙向 MCP、分類專案記憶與 25 項右鍵 Prism Actions。",
        link: "/zh-HK/guide/skills-and-mcp",
      },
      {
        icon: "privacy",
        title: "本機優先與嚴格私隱",
        desc: "系統級金鑰加密、涉密文獻 Fail-Closed 斷網保護，以及全鏈路原子復原。",
        link: "/zh-HK/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "快速開始",
    quickStartTitle: "兩分鐘內，從安裝到獲得帶引用的回答",
    quickStartDesc: "無需註冊帳號，無需第三方中轉，只需 Zotero 與你選擇的模型。",
    steps: [
      {
        num: "01",
        title: "安裝 .xpi 外掛",
        desc: "下載最新版，在 Zotero「工具 → 附加元件」中一鍵安裝，後續可在設定內自動更新。",
      },
      {
        num: "02",
        title: "連線雲端或本機模型",
        desc: "按 Cmd/Ctrl + J 開啟 Prism，填入 API 金鑰或本機 Ollama / LM Studio 位址。",
      },
      {
        num: "03",
        title: "精讀、驗證與寫作",
        desc: "開始帶原文頁碼跳轉的提問、跨篇對比分析，並一鍵匯出規範學術引用。",
      },
    ],
    whyEyebrow: "信任與架構",
    whyTitle: "面向嚴謹科研的本機優先架構",
    whyDesc: "為未發表手稿、經費申請書與長期累積的文獻庫保駕護航。",
    principles: [
      {
        tag: "憑證安全",
        title: "系統級加密，絕不外洩",
        desc: "API 金鑰與 MCP 權杖僅存於本機 Zotero 登入管理員中，永不同步或匯出。",
      },
      {
        tag: "私隱護欄",
        title: "Fail-Closed 涉密隔離",
        desc: "受保護的標籤與分類會在資料離機前攔截所有雲端請求，並支援一鍵切回本機模型。",
      },
      {
        tag: "操作安全",
        title: "先預覽、後審批、可復原",
        desc: "高亮、筆記、標籤與書目修改均行內預覽確認，隨時一鍵原子回退。",
      },
      {
        tag: "原生同步",
        title: "Zotero 同步與 SHA-512 校驗",
        desc: "對話、速覽與畫布隨 Zotero Storage / WebDAV 原生同步，更新包全程校驗。",
      },
    ],
    ctaTitle: "為你的 Zotero 帶來沉靜、可驗證的 AI 體驗",
    ctaDesc: "閱讀簡明指南，幾分鐘內設定模型並開啟可溯源的科研工作流。",
    ctaPrimary: "快速開始",
    ctaSecondary: "下載最新 .xpi",
    guidePrefix: "/zh-HK/guide/getting-started",
  },
  "ja-JP": {
    heroShotTitle: "Zotero リーダー · Prism",
    heroShotCaption:
      "PDF・EPUB・スナップショットの隣でそのまま対話。番号付き引用バッジをクリックすると原文の該当箇所へジャンプしハイライト表示します。",
    metaTraits: ["BYOK & ローカル LLM", "アカウント不要", "テレメトリゼロ", "MIT オープンソース"],
    providersLabel: "主要クラウドモデルからローカル推論まで対応",
    tourEyebrow: "ワークスペースツアー",
    tourTitle: "研究のあらゆる工程を、ひとつの静かな画面で",
    tourDesc: "Zotero を離れずに使える 5 つの研究ワークフローをタブで切り替えられます。",
    readGuideLabel: "ガイドを読む",
    categories: [
      {
        id: "read",
        icon: "read",
        label: "精読と引用",
        views: [
          {
            id: "citations",
            label: "インライン引用",
            mediaName: "citations-hover-jump",
            title: "すべての根拠を PDF 原文へ直接リンク",
            desc: "引用番号にホバーして原文をプレビュー、クリックで Zotero リーダーの該当ページへジャンプします。",
            link: "/ja-JP/guide/reading-and-chat",
          },
          {
            id: "bilingual",
            label: "バイリンガル読解",
            mediaName: "bilingual-read",
            title: "PDF とページ同期する対訳リーダー",
            desc: "KaTeX 数式を保護しながらトークン不要の無料エンジンで整頁並列翻訳し、クリックで原文へジャンプできます。",
            link: "/ja-JP/guide/bilingual-read",
          },
          {
            id: "popup-translate",
            label: "選択ポップアップ翻訳",
            mediaName: "ai-translation",
            title: "リーダー選択ポップアップ自動翻訳＆✦ AI 強化",
            desc: "テキスト選択で即座に 0 トークン翻訳を表示。✦ AI 強化をクリックすると論文文脈を踏まえた高精度翻訳をポップアップ内でライブ表示します。",
            link: "/ja-JP/guide/bilingual-read",
          },
          {
            id: "guided",
            label: "ガイド付きスキム",
            mediaName: "guide-read",
            title: "立場に合わせた必読ロードマップと 5 色ハイライト",
            desc: "重要箇所を 5 つの構造化ハイライトとして PDF に書き込み、いつでもワンクリックで戻せます。",
            link: "/ja-JP/guide/guided-read",
          },
        ],
      },
      {
        id: "synthesize",
        icon: "synthesize",
        label: "横断統合",
        views: [
          {
            id: "deep-research",
            label: "ディープリサーチ",
            mediaName: "deep-research",
            title: "蔵書 PDF と学術検索を結ぶ自律調査",
            desc: "手元の Zotero 論文と OpenAlex・arXiv・PubMed を横断し、引用付きレビューを自動構成します。",
            link: "/ja-JP/guide/deep-research",
          },
          {
            id: "matrix",
            label: "研究抽出マトリクス",
            mediaName: "extraction-matrix",
            title: "複数論文の手法と結果を構造化テーブルへ",
            desc: "ページ根拠付きで比較表を作成し、CSV・Excel・LaTeX 形式へそのまま書き出せます。",
            link: "/ja-JP/guide/synthesis-and-writing",
          },
          {
            id: "graph",
            label: "引用グラフ",
            mediaName: "citation-graph",
            title: "引用クラスターと合意・矛盾を俯瞰する",
            desc: "重要文献の関係性や結論の食い違いを可視化し、未収蔵の OA 論文をワンクリックで追加できます。",
            link: "/ja-JP/guide/synthesis-and-writing",
          },
        ],
      },
      {
        id: "verify",
        icon: "verify",
        label: "検証とコード",
        views: [
          {
            id: "diff",
            label: "論文差分比較",
            mediaName: "paper-diff",
            title: "2 本の論文の本質的な違いをピンポイント特定",
            desc: "手法・KaTeX 数式・ベースライン・定量指標の差分を両論文への PDF ジャンプ付きで比較。",
            link: "/ja-JP/guide/paper-diff",
          },
          {
            id: "code-bridge",
            label: "論文 ↔ コード",
            mediaName: "code-bridge",
            title: "数式を公式リポジトリの実装行へ紐付け",
            desc: "GitHub や Hugging Face の公式コードを自動検出し、論文と実装のハイパーパラメータ差異を監査。",
            link: "/ja-JP/guide/code-bridge",
          },
          {
            id: "toy-lab",
            label: "数値監査 & 再現ラボ",
            mediaName: "toy-repro-lab",
            title: "表の数値を検証し、動く Notebook を自動生成",
            desc: "平均値や改善率をオフラインで検算し、サンドボックス検証済みの .ipynb をワンクリック作成。",
            link: "/ja-JP/guide/math-audit-and-toy-lab",
          },
        ],
      },
      {
        id: "studios",
        icon: "studios",
        label: "スタジオ & キャンバス",
        views: [
          {
            id: "canvas",
            label: "リサーチキャンバス",
            mediaName: "research-canvas",
            title: "論文・引用・図表を無限ホワイトボードで整理",
            desc: "PDF ハイライトや KaTeX メモを 60fps で空間配置。Zotero 同期と Obsidian .canvas に対応。",
            link: "/ja-JP/guide/research-canvas",
          },
          {
            id: "slides",
            label: "スライドスタジオ",
            mediaName: "slides-studio-workspace",
            title: "論文から輪読会向けのスライドを自動構築",
            desc: "図表の自動切り抜きとエージェント推敲を経て、.pptx・Beamer・Marp へオフライン出力。",
            link: "/ja-JP/guide/slides-studio",
          },
          {
            id: "pulse",
            label: "週間フィールドパルス",
            mediaName: "field-pulse",
            title: "コレクションに最適化した API キー不要の新着レーダー",
            desc: "手元の文献を引用する最新論文を OpenAlex・arXiv・PubMed から追跡し、即座に Zotero へ登録。",
            link: "/ja-JP/guide/field-pulse",
          },
        ],
      },
      {
        id: "library",
        icon: "library",
        label: "スキル & ライブラリ",
        views: [
          {
            id: "skills",
            label: "スキル & 安全な取消",
            mediaName: "skills-and-approval-card",
            title: "再利用できる / スキルと MCP を承認・Undo 付きで",
            desc: "SKILL.md や外部 MCP を実行し、すべての Zotero 変更をインラインプレビューと原子 Undo で保護。",
            link: "/ja-JP/guide/skills-and-mcp",
          },
          {
            id: "memory",
            label: "プロジェクト記憶",
            mediaName: "knowledge-hub",
            title: "コレクション単位で蓄積される研究メモリ",
            desc: "重要な知見・記号定義・未解決課題を同期ハブに蓄積し、次のチャットへ自然に引き継ぎます。",
            link: "/ja-JP/guide/collection-memory",
          },
          {
            id: "taxonomy",
            label: "ライブラリ整備",
            mediaName: "tag-taxonomy",
            title: "タグ体系の正規化とプレプリント自動昇格",
            desc: "表記揺れタグの統合や書誌補完、arXiv から正式掲載版への更新を安全に行えます。",
            link: "/ja-JP/guide/library-hygiene",
          },
        ],
      },
    ],
    featuresEyebrow: "主な機能",
    featuresTitle: "静かな操作感と、研究に耐える深さ",
    featuresDesc: "すべてを Zotero の内側で完結させ、集中と検証可能性を守ります。",
    features: [
      {
        icon: "models",
        title: "クラウドもローカルも自由に",
        desc: "OpenAI・Claude・Gemini・DeepSeek・OpenRouter・Ollama・LM Studio を用途別にルーティング。",
        link: "/ja-JP/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "検証できる精読体験",
        desc: "クリック移動引用、スキャン PDF OCR、図表クロップ、対訳リーダー、数式 X-Ray を統合。",
        link: "/ja-JP/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "多論文の横断統合",
        desc: "ディープリサーチ、抽出マトリクス、引用グラフ、矛盾レーダー、論文差分比較を一貫提供。",
        link: "/ja-JP/guide/deep-research",
      },
      {
        icon: "studios",
        title: "スタジオ & 学術出力",
        desc: "リサーチキャンバス、スライド生成、Overleaf LaTeX・Obsidian・BibTeX ワンクリック出力。",
        link: "/ja-JP/guide/slides-studio",
      },
      {
        icon: "skills",
        title: "スキル・記憶・MCP",
        desc: "クイックスキルリボン、双方向 MCP、プロジェクト記憶、25 種の右クリック Prism Actions。",
        link: "/ja-JP/guide/skills-and-mcp",
      },
      {
        icon: "privacy",
        title: "ローカルファースト設計",
        desc: "OS 暗号化キー保管、機密タグの Fail-Closed 保護、全編集の原子 Undo を標準搭載。",
        link: "/ja-JP/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "クイックスタート",
    quickStartTitle: "インストールから引用付き回答まで 2 分",
    quickStartDesc: "アカウント登録も中継サーバーも不要。Zotero とお好みのモデルだけで始められます。",
    steps: [
      {
        num: "01",
        title: ".xpi をインストール",
        desc: "最新リリースを取得し、Zotero の「ツール → プラグイン」から追加します。",
      },
      {
        num: "02",
        title: "モデルを接続",
        desc: "Cmd/Ctrl + J で Prism を開き、API キーまたはローカルの Ollama / LM Studio を設定。",
      },
      {
        num: "03",
        title: "精読・検証・執筆へ",
        desc: "原文ジャンプ付きで質問し、複数論文を比較してそのまま LaTeX や Obsidian へ出力。",
      },
    ],
    whyEyebrow: "信頼と設計",
    whyTitle: "未公開原稿にも安心して使える設計",
    whyDesc: "研究費申請書や長期ライブラリを、ベンダーロックインなしで守ります。",
    principles: [
      {
        tag: "認証情報",
        title: "OS 暗号化ローカル保管",
        desc: "API キーと MCP トークンは Zotero ログインマネージャのみに保存され、同期・出力されません。",
      },
      {
        tag: "ガードレール",
        title: "Fail-Closed 機密保護",
        desc: "保護タグ・コレクションの外部送信を端末内で遮断し、ローカルモデルへ即座に切り替え可能。",
      },
      {
        tag: "安全性",
        title: "プレビュー・承認・Undo",
        desc: "ハイライトやノート、書誌・タグ編集はすべて事前確認でき、いつでも元に戻せます。",
      },
      {
        tag: "同期と更新",
        title: "Zotero ネイティブ同期",
        desc: "チャット・ブリーフ・キャンバスは Zotero Storage / WebDAV で同期し、SHA-512 で更新検証。",
      },
    ],
    ctaTitle: "静かで検証可能な AI を、あなたの Zotero へ",
    ctaDesc: "ガイドに沿ってモデルを接続し、原文に裏付けられた研究フローを始めましょう。",
    ctaPrimary: "はじめる",
    ctaSecondary: "最新 .xpi をダウンロード",
    guidePrefix: "/ja-JP/guide/getting-started",
  },
  "ko-KR": {
    heroShotTitle: "Zotero 리더 · Prism",
    heroShotCaption:
      "PDF·EPUB·웹 스냅샷 옆에서 바로 대화하고, 인라인 인용 배지를 클릭해 원문 하이라이트로 즉시 이동하세요.",
    metaTraits: ["BYOK & 로컬 LLM", "계정 불필요", "텔레메트리 제로", "MIT 오픈소스"],
    providersLabel: "주요 클라우드 모델과 로컬 추론 엔진 모두 지원",
    tourEyebrow: "워크스페이스 둘러보기",
    tourTitle: "연구의 모든 흐름을 한곳에서 간결하게",
    tourDesc: "Zotero를 벗어나지 않고 활용하는 다섯 가지 핵심 연구 워크플로를 탭으로 살펴보세요.",
    readGuideLabel: "가이드 보기",
    categories: [
      {
        id: "read",
        icon: "read",
        label: "정독 및 인용",
        views: [
          {
            id: "citations",
            label: "인라인 인용 점프",
            mediaName: "citations-hover-jump",
            title: "모든 근거가 PDF 원문 문장으로 바로 연결",
            desc: "숫자 배지에 마우스를 올려 원문을 미리 보고, 클릭하면 Zotero 리더 해당 페이지로 즉시 이동합니다.",
            link: "/ko-KR/guide/reading-and-chat",
          },
          {
            id: "bilingual",
            label: "이중언어 읽기",
            mediaName: "bilingual-read",
            title: "PDF 페이지와 동기화되는 대역 번역 리더",
            desc: "KaTeX 수식을 안전하게 보호하며 무료 제로 토큰 엔진으로 전체 페이지를 나란히 읽고 원문으로 점프합니다.",
            link: "/ko-KR/guide/bilingual-read",
          },
          {
            id: "popup-translate",
            label: "팝업 자동 번역",
            mediaName: "ai-translation",
            title: "리더 선택 팝업 자동 번역 & 원클릭 ✦ AI 향상",
            desc: "Zotero 리더에서 텍스트를 드래그하면 0 토큰 번역이 자동 표시되며, ✦ AI 향상을 누르면 논문 맥락을 반영한 AI 번역이 팝업에 실시간 스트리밍됩니다.",
            link: "/ko-KR/guide/bilingual-read",
          },
          {
            id: "guided",
            label: "가이드 스킴",
            mediaName: "guide-read",
            title: "연구자 역할에 맞춘 필독 로드맵과 5색 하이라이트",
            desc: "핵심 구간 5곳을 PDF 하이라이트로 자동 표시하고, 언제든 원클릭으로 되돌릴 수 있습니다.",
            link: "/ko-KR/guide/guided-read",
          },
        ],
      },
      {
        id: "synthesize",
        icon: "synthesize",
        label: "교차 종합",
        views: [
          {
            id: "deep-research",
            label: "딥 리서치",
            mediaName: "deep-research",
            title: "내 라이브러리와 학술 웹을 잇는 자율 문헌 조사",
            desc: "로컬 Zotero PDF와 OpenAlex·arXiv·PubMed 검색을 결합해 인용이 달린 종합 보고서를 작성합니다.",
            link: "/ko-KR/guide/deep-research",
          },
          {
            id: "matrix",
            label: "추출 매트릭스",
            mediaName: "extraction-matrix",
            title: "수십 편 논문을 구조화된 비교표로 정리",
            desc: "방법론·데이터셋·성능 지표를 페이지 근거와 함께 추출하고 CSV·Excel·LaTeX로 내보냅니다.",
            link: "/ko-KR/guide/synthesis-and-writing",
          },
          {
            id: "graph",
            label: "인용 그래프",
            mediaName: "citation-graph",
            title: "인용 클러스터와 연구 합의·모순을 한눈에",
            desc: "핵심 문헌 흐름과 논문 간 상충 결과를 시각화하고, 누락된 OA 논문을 Zotero로 바로 가져옵니다.",
            link: "/ko-KR/guide/synthesis-and-writing",
          },
        ],
      },
      {
        id: "verify",
        icon: "verify",
        label: "검증 및 코드",
        views: [
          {
            id: "diff",
            label: "논문 비교",
            mediaName: "paper-diff",
            title: "두 논문 사이의 실질적 차이를 정확히 포착",
            desc: "구조·KaTeX 수식·베이스라인·정량 지표를 이중 PDF 점프와 함께 나란히 비교합니다.",
            link: "/ko-KR/guide/paper-diff",
          },
          {
            id: "code-bridge",
            label: "논문 ↔ 코드",
            mediaName: "code-bridge",
            title: "수식을 공식 저장소 코드 줄에 직접 매핑",
            desc: "GitHub·Hugging Face 공식 코드를 자동 탐색해 논문과 코드 간 하이퍼파라미터 차이를 점검합니다.",
            link: "/ko-KR/guide/code-bridge",
          },
          {
            id: "toy-lab",
            label: "수치 감사 & 재현 랩",
            mediaName: "toy-repro-lab",
            title: "표 수치를 검산하고 실행 가능한 노트북 생성",
            desc: "평균과 향상률을 오프라인으로 검증하고, 샌드박스 검증된 .ipynb 재현 노트북을 원클릭 생성합니다.",
            link: "/ko-KR/guide/math-audit-and-toy-lab",
          },
        ],
      },
      {
        id: "studios",
        icon: "studios",
        label: "스튜디오 & 캔버스",
        views: [
          {
            id: "canvas",
            label: "리서치 캔버스",
            mediaName: "research-canvas",
            title: "논문·인용·그림을 무한 화이트보드에 공간 배치",
            desc: "PDF 하이라이트와 KaTeX 메모를 60fps 보드에서 연결하고 Zotero 및 Obsidian .canvas와 동기화합니다.",
            link: "/ko-KR/guide/research-canvas",
          },
          {
            id: "slides",
            label: "슬라이드 스튜디오",
            mediaName: "slides-studio-workspace",
            title: "논문을 저널 클럽 발표 슬라이드로 자동 변환",
            desc: "그림을 자동 크롭하고 에이전트와 레이아웃을 다듬은 뒤 .pptx·Beamer·Marp로 오프라인 내보냅니다.",
            link: "/ko-KR/guide/slides-studio",
          },
          {
            id: "pulse",
            label: "주간 분야 펄스",
            mediaName: "field-pulse",
            title: "내 컬렉션에 맞춘 API 키 없는 최신 논문 레이더",
            desc: "내 핵심 문헌을 인용하는 새 논문을 OpenAlex·arXiv·PubMed에서 추적하고 원클릭으로 가져옵니다.",
            link: "/ko-KR/guide/field-pulse",
          },
        ],
      },
      {
        id: "library",
        icon: "library",
        label: "스킬 & 라이브러리",
        views: [
          {
            id: "skills",
            label: "스킬 & 안전한 실행취소",
            mediaName: "skills-and-approval-card",
            title: "재사용 가능한 / 스킬과 MCP, 미리보기 후 적용",
            desc: "SKILL.md 워크플로와 외부 MCP를 실행하며 모든 Zotero 변경을 인라인 승인 및 원자 Undo로 보호합니다.",
            link: "/ko-KR/guide/skills-and-mcp",
          },
          {
            id: "memory",
            label: "프로젝트 메모리",
            mediaName: "knowledge-hub",
            title: "컬렉션마다 이어지는 지속형 연구 지식 허브",
            desc: "핵심 발견과 기호 약속, 남은 질문을 동기화 허브에 정리해 다음 대화에서도 맥락을 유지합니다.",
            link: "/ko-KR/guide/collection-memory",
          },
          {
            id: "taxonomy",
            label: "라이브러리 정리",
            mediaName: "tag-taxonomy",
            title: "태그 체계를 정규화하고 프리프린트를 자동 업그레이드",
            desc: "유사 태그를 정리하고 arXiv 프리프린트를 정식 출판본으로 안전하게 업그레이드합니다.",
            link: "/ko-KR/guide/library-hygiene",
          },
        ],
      },
    ],
    featuresEyebrow: "핵심 기능",
    featuresTitle: "간결한 화면, 깊이 있는 연구 도구",
    featuresDesc: "모든 기능이 Zotero 안에서 자연스럽게 동작하며 완전히 통제할 수 있습니다.",
    features: [
      {
        icon: "models",
        title: "클라우드와 로컬 모델 자유 연결",
        desc: "OpenAI·Claude·Gemini·DeepSeek·OpenRouter·Ollama·LM Studio를 작업별로 라우팅합니다.",
        link: "/ko-KR/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "검증 가능한 정독과 X-Ray",
        desc: "클릭 점프 인용, 스캔 PDF OCR, 그림 크롭, 이중언어 리더, 수식 X-Ray를 제공합니다.",
        link: "/ko-KR/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "다중 논문 종합 분석",
        desc: "딥 리서치, 추출 매트릭스, 인용 그래프, 모순 레이더, 구조화 논문 비교를 지원합니다.",
        link: "/ko-KR/guide/deep-research",
      },
      {
        icon: "studios",
        title: "시각 스튜디오와 학술 집필",
        desc: "리서치 캔버스, 슬라이드 생성, Overleaf LaTeX·Obsidian·BibTeX 원클릭 복사를 제공합니다.",
        link: "/ko-KR/guide/slides-studio",
      },
      {
        icon: "skills",
        title: "스킬·메모리·MCP 자동화",
        desc: "빠른 스킬 리본, 양방향 MCP, 컬렉션 프로젝트 메모리, 25가지 우클릭 Prism Actions.",
        link: "/ko-KR/guide/skills-and-mcp",
      },
      {
        icon: "privacy",
        title: "로컬 우선 프라이버시",
        desc: "OS 암호화 키 저장, 기밀 항목 Fail-Closed 차단, 모든 편집의 원자적 실행 취소를 보장합니다.",
        link: "/ko-KR/guide/privacy-and-sync",
      },
    ],
    quickStartEyebrow: "빠른 시작",
    quickStartTitle: "설치부터 인용 근거 답변까지 단 2분",
    quickStartDesc: "회원가입도 중계 서버도 없이 Zotero와 원하는 모델만으로 바로 시작하세요.",
    steps: [
      {
        num: "01",
        title: ".xpi 설치",
        desc: "최신 릴리스를 받아 Zotero 「도구 → 플러그인」에서 추가하세요.",
      },
      {
        num: "02",
        title: "모델 연결",
        desc: "Cmd/Ctrl + J로 Prism을 열고 API 키 또는 로컬 Ollama / LM Studio를 연결하세요.",
      },
      {
        num: "03",
        title: "정독·검증·집필",
        desc: "원문 점프 인용과 함께 질문하고 논문을 비교해 LaTeX나 Obsidian으로 복사하세요.",
      },
    ],
    whyEyebrow: "신뢰와 아키텍처",
    whyTitle: "엄격한 학술 연구를 위한 로컬 우선 설계",
    whyDesc: "미발표 원고와 연구비 제안서, 장기 라이브러리를 안전하게 지킵니다.",
    principles: [
      {
        tag: "자격 증명",
        title: "OS 암호화 로컬 보관",
        desc: "API 키와 MCP 토큰은 기기 내 Zotero 로그인 관리자에만 저장되며 동기화되지 않습니다.",
      },
      {
        tag: "가드레일",
        title: "Fail-Closed 기밀 보호",
        desc: "보호된 태그·컬렉션은 데이터가 기기를 떠나기 전 클라우드 호출을 차단합니다.",
      },
      {
        tag: "안전성",
        title: "미리보기·승인·Undo",
        desc: "하이라이트, 노트, 태그 및 서지 수정은 인라인 미리보기 후 원자적으로 되돌릴 수 있습니다.",
      },
      {
        tag: "동기화",
        title: "네이티브 Zotero 동기화",
        desc: "대화·브리프·캔버스가 Zotero Storage / WebDAV로 동기화되며 SHA-512로 업데이트를 검증합니다.",
      },
    ],
    ctaTitle: "차분하고 검증 가능한 AI를 Zotero에 더해보세요",
    ctaDesc: "가이드를 따라 첫 모델을 연결하고 원문 근거가 살아있는 연구를 시작하세요.",
    ctaPrimary: "시작하기",
    ctaSecondary: "최신 .xpi 다운로드",
    guidePrefix: "/ko-KR/guide/getting-started",
  },
};

const PROVIDERS = [
  "OpenAI",
  "Claude",
  "Gemini",
  "DeepSeek",
  "OpenRouter",
  "Ollama",
  "LM Studio",
  "vLLM",
  "MCP",
];

function StageMediaViewport({
  view,
  dark,
}: {
  view: StageView;
  dark: boolean;
}): JSX.Element {
  const media = resolveStageMedia(view.mediaName, dark);

  return (
    <div className="prism-stage-viewport">
      <div key={view.id} className="prism-stage-frame">
        {media?.kind === "video" ? (
          <video
            className="prism-stage-media"
            src={withBase(media.src)}
            poster={media.poster ? withBase(media.poster) : undefined}
            autoPlay
            muted
            loop
            playsInline
            disablePictureInPicture
            disableRemotePlayback
            aria-label={view.title}
          />
        ) : media?.kind === "image" ? (
          <img
            className="prism-stage-media"
            src={withBase(media.src)}
            alt={view.title}
            loading="lazy"
          />
        ) : null}
      </div>
    </div>
  );
}

export function HomeShowcase({ lang = "en" }: { lang?: HomeLang }): JSX.Element {
  const c = COPY[lang] ?? COPY.en;
  const dark = useDark();
  const [activeTabIdx, setActiveTabIdx] = useState(0);
  const [activeViewIdx, setActiveViewIdx] = useState(0);

  const safeTabIdx = activeTabIdx < c.categories.length ? activeTabIdx : 0;
  const activeCategory = c.categories[safeTabIdx];
  const safeViewIdx = activeViewIdx < activeCategory.views.length ? activeViewIdx : 0;
  const activeView = activeCategory.views[safeViewIdx];

  const handleSelectTab = (idx: number): void => {
    setActiveTabIdx(idx);
    setActiveViewIdx(0);
  };

  return (
    <div className="prism-home-wrap">
      {/* Elevated Hero Product Preview */}
      <div className="prism-hero-stage">
        <DocScreenshot
          name="hero-showcase"
          title={c.heroShotTitle}
          caption={c.heroShotCaption}
          hero
          allowVideo
        />
      </div>

      {/* Quiet Traits & Providers Strip */}
      <div className="prism-providers-bar">
        <div className="prism-traits-row">
          {c.metaTraits.map((trait, idx) => (
            <span key={trait} className="prism-trait-item">
              {trait}
              {idx < c.metaTraits.length - 1 ? (
                <span className="prism-provider-sep" aria-hidden="true">
                  ·
                </span>
              ) : null}
            </span>
          ))}
        </div>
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

      {/* Interactive Editorial Product Tour */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.tourEyebrow}</span>
          <h2 className="prism-home-section-title">{c.tourTitle}</h2>
          <p className="prism-home-section-desc">{c.tourDesc}</p>
        </div>

        <div className="prism-tour-tabs-wrap">
          <div className="prism-tour-tabs" role="tablist" aria-label={c.tourTitle}>
            {c.categories.map((cat, idx) => {
              const isSelected = idx === safeTabIdx;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`prism-tour-tab${isSelected ? " is-active" : ""}`}
                  onClick={() => handleSelectTab(idx)}
                >
                  <CategoryGlyph kind={cat.icon} />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="prism-stage-card" role="tabpanel" aria-label={activeCategory.label}>
          <div className="prism-stage-top">
            <div className="prism-stage-pills" role="tablist" aria-label={activeCategory.label}>
              {activeCategory.views.map((view, vIdx) => {
                const isSelected = vIdx === safeViewIdx;
                return (
                  <button
                    key={view.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`prism-stage-pill${isSelected ? " is-active" : ""}`}
                    onClick={() => setActiveViewIdx(vIdx)}
                  >
                    {view.label}
                  </button>
                );
              })}
            </div>

            <a className="prism-stage-guide-link" href={withBase(activeView.link)}>
              <span>{c.readGuideLabel}</span>
              <span aria-hidden="true">→</span>
            </a>
          </div>

          <div className="prism-stage-copy">
            <h3 className="prism-stage-title">{activeView.title}</h3>
            <p className="prism-stage-desc">{activeView.desc}</p>
          </div>

          <StageMediaViewport view={activeView} dark={dark} />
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
              <div className="prism-hairline-top">
                <span className="prism-hairline-icon">
                  <FeatureGlyph kind={feat.icon} />
                </span>
                <span className="prism-hairline-arrow" aria-hidden="true">
                  →
                </span>
              </div>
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
          {c.principles.map((item) => (
            <div key={item.title} className="prism-bento-cell">
              <span className="prism-bento-eyebrow">{item.tag}</span>
              <h3 className="prism-bento-title">{item.title}</h3>
              <p className="prism-bento-desc">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Support Prism — Buy Me a Coffee & Aifadian Card + QR Codes */}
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
