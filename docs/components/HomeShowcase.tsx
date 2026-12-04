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
        desc: "Compact numbered badges sit right inside assistant prose—hover to preview the verbatim quote and page number, or click to jump straight into Zotero with a multi-pulse flashing highlight.",
        points: [
          "Works across PDF, EPUB, and HTML Web Snapshots — plus Automatic Vision OCR that embeds selectable Unicode text into scanned PDFs",
          "Persistent Prism Brief card right in Zotero's Item Info Pane & Crop-to-Chat for figures and equations",
          "Queue follow-up prompts while streaming without losing your train of thought",
        ],
        link: "/guide/reading-and-chat",
        linkLabel: "Explore Reading & Citations →",
        mediaTitle: "Inline Citations & Flashing PDF Jump",
        mediaHint:
          "Record hovering an inline citation badge and clicking it to jump and flash-highlight the exact passage in Zotero.",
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
        mediaName: "library-prism-actions",
        eyebrow: "Library & Writing",
        title: "Right-click workflows & publication-ready copy",
        desc: "Trigger 11 customizable Prism Actions straight from Zotero's Library menu—including Open Citation Graph and Find Consensus & Contradictions—and copy any response as Overleaf LaTeX, Obsidian / Pandoc, or Cited BibTeX.",
        points: [
          "Add, edit, reorder, or bind custom Library actions to any / skill",
          "Automatic Better BibTeX citekey detection across personal & group libraries",
          "Independent /translate target language for effortless bilingual reading",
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
        title: "Citations, Vision OCR & Briefs",
        desc: "Click-to-jump inline badges across PDF/EPUB/Snapshots, automatic selectable-text Vision OCR for scanned PDFs, and synced Item Info Pane Prism Briefs.",
        link: "/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "Citation Graph, Radar & Matrix",
        desc: "Explore interactive citation networks, detect verbatim-grounded contradictions & consensus, and build structured extraction matrices with offline exports.",
        link: "/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "Prism Actions & / Skills",
        desc: "Customize Library right-click workflows and run 23 built-in SKILL.md commands alongside bidirectional MCP with OAuth 2.1 browser sign-in.",
        link: "/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "LaTeX, Obsidian & BibTeX",
        desc: "Copy answers directly as Overleaf-ready LaTeX, Obsidian / Pandoc citations, or Better BibTeX-backed .bib entries.",
        link: "/guide/synthesis-and-writing",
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
        desc: "紧凑的数字引用角标直接嵌入回复正文中——悬停即可预览作者年份、页码与逐字摘录，点击立即跳转至 Zotero 阅读器并触发多脉冲闪烁高亮。",
        points: [
          "完整支持 PDF、EPUB 与网页快照，内置自动视觉 OCR 并可将可选中 Unicode 文本层直接嵌入扫描版 PDF",
          "Zotero 文献信息面板原生内置同步的 Prism 速览卡片，并支持框选图表与公式识图",
          "流式回复期间随时在队列托盘中追加追问，不打断思路",
        ],
        link: "/zh-CN/guide/reading-and-chat",
        linkLabel: "探索精读与引用跳转 →",
        mediaTitle: "行内引用角标与 PDF 闪烁高亮跳转",
        mediaHint: "可录制悬停引用角标查看摘录并点击跳转到 PDF 闪烁高亮的短片，或放入对应截图。",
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
        mediaName: "library-prism-actions",
        eyebrow: "文献库与写作",
        title: "自定义右键工作流与出版级学术复制",
        desc: "在 Zotero 文献库右键菜单一键启动 11 个内置科研工作流（含打开引文图谱与查找共识与分歧），并可将回复直接复制为 Overleaf 可编译 LaTeX、Obsidian / Pandoc 或已引用 BibTeX。",
        points: [
          "在通用设置中自由新增、编辑、排序或绑定自定义右键动作到 / 技能",
          "跨个人库与群组库自动识别 Better BibTeX 引用键",
          "独立的 /translate 目标语言设置，轻松实现中英双语精读",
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
        title: "引用跳转、视觉 OCR 与速览",
        desc: "跨 PDF/EPUB/快照点击跳转原文，自动视觉 OCR 生成可选中 PDF 文本层，并在文献信息面板常驻同步的 Prism 速览卡片。",
        link: "/zh-CN/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "引文图谱、矛盾雷达与矩阵",
        desc: "探索交互式引文与共被引网络、识别经原文逐字核验的跨论文共识与矛盾，并构建离线可导出的科研抽取矩阵。",
        link: "/zh-CN/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "自定义右键与 / 技能",
        desc: "自由定制文献库右键 Prism Actions 菜单，畅用 23 项内置 SKILL.md 命令与支持 OAuth 2.1 浏览器授权绑定的双向 MCP 工具。",
        link: "/zh-CN/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "LaTeX、Obsidian 与 BibTeX",
        desc: "一键复制为 Overleaf 可编译 LaTeX、Obsidian / Pandoc 引用格式，或自动匹配 Better BibTeX 的 .bib 条目。",
        link: "/zh-CN/guide/synthesis-and-writing",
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
        desc: "緊湊的數字引用角標直接嵌入回覆正文——懸停即可預覽作者年份、頁碼與逐字摘錄，點擊即時跳轉至 Zotero 閱讀器並觸發多脈衝閃爍標示。",
        points: [
          "完整支援 PDF、EPUB 與網頁快照，內建自動視覺 OCR 並可將可選取 Unicode 文字層直接嵌入掃描版 PDF",
          "Zotero 文獻資訊面板原生內建同步的 Prism 速覽卡片，並支援框選圖表與公式辨識",
          "串流回覆期間隨時於佇列托盤追加追問，不打斷思路",
        ],
        link: "/zh-HK/guide/reading-and-chat",
        linkLabel: "探索精讀與引用跳轉 →",
        mediaTitle: "行內引用角標與 PDF 閃爍高亮跳轉",
        mediaHint: "可錄製懸停引用角標檢視摘錄並點擊跳轉至 PDF 高亮的短片，或放入對應截圖。",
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
        mediaName: "library-prism-actions",
        eyebrow: "文獻庫與寫作",
        title: "自訂右鍵工作流與出版級學術複製",
        desc: "於 Zotero 文獻庫右鍵選單一鍵啟動 11 個內建科研工作流（含開啟引文圖譜與尋找共識與分歧），並將回覆直接複製為 Overleaf 可編譯 LaTeX、Obsidian / Pandoc 或已引用 BibTeX。",
        points: [
          "於一般設定自由新增、編輯、排序或綁定自訂右鍵動作至 / 技能",
          "跨個人庫與群組庫自動偵測 Better BibTeX 引用鍵",
          "獨立的 /translate 目標語言設定，輕鬆實現雙語精讀",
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
        title: "引用跳轉、視覺 OCR 與速覽",
        desc: "跨 PDF/EPUB/快照點擊跳轉原文，自動視覺 OCR 嵌入可選取 PDF 文字層，並於文獻資訊面板常駐同步的 Prism 速覽。",
        link: "/zh-HK/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "引文圖譜、矛盾雷達與矩陣",
        desc: "探索互動式引文與共被引網絡、識別經原文逐字核驗的跨論文共識與矛盾，並建立離線可匯出的科研抽取矩陣。",
        link: "/zh-HK/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "自訂右鍵與 / 技能",
        desc: "自由訂製文獻庫右鍵 Prism Actions 選單，靈活呼叫 23 項內建 SKILL.md 指令與支援 OAuth 2.1 瀏覽器授權綁定的雙向 MCP 工具。",
        link: "/zh-HK/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "LaTeX、Obsidian 與 BibTeX",
        desc: "一鍵複製為 Overleaf 可編譯 LaTeX、Obsidian / Pandoc 引用格式，或自動匹配 Better BibTeX 的 .bib 條目。",
        link: "/zh-HK/guide/synthesis-and-writing",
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
        desc: "回答内の番号バッジにホバーすると著者・年・ページ番号と原文抜粋を表示。クリックすると Zotero リーダーの該当箇所へフラッシュ強調付きで即座にジャンプします。",
        points: [
          "PDF・EPUB・Web スナップショット対応に加え、自動 Vision OCR がスキャン PDF に選択可能な Unicode テキスト層を直接埋め込み",
          "Zotero 項目情報ペイン常駐の Prism ブリーフカード＆図表・数式の Crop-to-Chat に対応",
          "ストリーミング中でもキュートレイに追加質問を積んで思考を途切れさせない",
        ],
        link: "/ja-JP/guide/reading-and-chat",
        linkLabel: "読解と引用ジャンプを見る →",
        mediaTitle: "インライン引用 & PDF フラッシュジャンプ",
        mediaHint: "引用バッジをホバー・クリックして PDF 該当箇所へジャンプする短い動画またはスクリーンショット。",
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
        mediaName: "library-prism-actions",
        eyebrow: "ライブラリ＆執筆",
        title: "右クリックアクション＆そのまま貼れる学術形式コピー",
        desc: "Zotero ライブラリの右クリックから 11 種のカスタマイズ可能な Prism Actions（引用グラフ・合意と矛盾の検出を含む）を実行。回答は Overleaf 用 LaTeX、Obsidian / Pandoc、引用済み BibTeX でコピーできます。",
        points: [
          "一般設定からアクションの追加・編集・並べ替え・/ スキル紐づけが可能",
          "個人・グループライブラリ双方で Better BibTeX citekey を自動検出",
          "通常チャットとは独立した /translate 翻訳先言語で快適なバイリンガル読解",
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
        title: "引用ジャンプ・OCR & ブリーフ",
        desc: "PDF/EPUB/スナップショットへのフラッシュ引用ジャンプ、スキャン PDF の選択可能テキスト Vision OCR、項目情報ペインの Prism ブリーフを搭載。",
        link: "/ja-JP/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "引用グラフ・矛盾レーダー・マトリクス",
        desc: "対話型引用ネットワーク探索、PDF 原文検証付きの矛盾・合意レーダー、オフライン出力対応の研究抽出マトリクスを統合提供。",
        link: "/ja-JP/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "Prism Actions と / スキル",
        desc: "右クリックアクションを自由に編集でき、23 種の組み込み SKILL.md ワークフローや OAuth 2.1 ブラウザ認証対応の双方向 MCP ツールも連携可能です。",
        link: "/ja-JP/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "LaTeX・Obsidian・BibTeX",
        desc: "Overleaf 向け LaTeX、Obsidian / Pandoc 引用形式、Better BibTeX 連携済みの .bib エントリをワンクリックでコピー。",
        link: "/ja-JP/guide/synthesis-and-writing",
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
        desc: "답변 본문 속 깔끔한 번호 배지에 마우스를 올리면 저자·연도·페이지와 원문 발췌가 뜨고, 클릭하면 Zotero 리더의 해당 구절로 깜빡이는 하이라이트와 함께 바로 이동합니다.",
        points: [
          "PDF·EPUB·웹 스냅샷 지원은 물론, 자동 Vision OCR이 스캔 PDF에 선택 가능한 Unicode 텍스트 레이어를 직접 삽입",
          "Zotero 항목 정보 패널에 상주하는 Prism 브리프 카드 및 그래프·수식 Crop-to-Chat 지원",
          "스트리밍 중에도 대기열 트레이에 후속 질문을 쌓아 사고 흐름 유지",
        ],
        link: "/ko-KR/guide/reading-and-chat",
        linkLabel: "정독 및 인용 점프 살펴보기 →",
        mediaTitle: "인라인 인용 배지 & PDF 깜빡임 점프",
        mediaHint: "인용 배지를 호버하고 클릭해 PDF 해당 문장으로 점프하는 짧은 영상 또는 스크린샷.",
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
        mediaName: "library-prism-actions",
        eyebrow: "라이브러리 & 집필",
        title: "맞춤형 우클릭 액션 & 원고 바로 붙여넣기",
        desc: "Zotero 라이브러리 우클릭에서 11가지 맞춤형 Prism Actions(인용 그래프 열기·합의점 및 모순점 찾기 포함)를 실행하고, 답변을 Overleaf용 LaTeX, Obsidian / Pandoc, 인용된 BibTeX 형식으로 즉시 복사하세요.",
        points: [
          "일반 설정에서 우클릭 액션 추가·편집·정렬 및 / 스킬 연결 지원",
          "개인·그룹 라이브러리 모두에서 Better BibTeX citekey 자동 감지",
          "일반 채팅 언어와 독립된 /translate 대상 언어로 매끄러운 이중 언어 정독",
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
        title: "인용 점프 · Vision OCR & 브리프",
        desc: "PDF·EPUB·스냅샷 깜빡임 점프 인용, 스캔 PDF용 선택 가능 텍스트 Vision OCR, 항목 정보 패널의 동기화 Prism 브리프를 제공합니다.",
        link: "/ko-KR/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "인용 그래프 · 모순 레이더 · 매트릭스",
        desc: "인터랙티브 인용 네트워크 탐색, 원문 PDF 검증 기반 모순·합의 레이더, 오프라인 내보내기 지원 연구 추출 매트릭스를 제공합니다.",
        link: "/ko-KR/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "Prism Actions & / 스킬",
        desc: "라이브러리 우클릭 메뉴를 맞춤 구성하고 23개의 내장 SKILL.md 워크플로와 OAuth 2.1 브라우저 로그인을 지원하는 양방향 MCP 도구를 실행하세요.",
        link: "/ko-KR/guide/skills-and-mcp",
      },
      {
        icon: "writing",
        title: "LaTeX, Obsidian & BibTeX",
        desc: "Overleaf용 LaTeX, Obsidian / Pandoc 인용, Better BibTeX 연동 .bib 항목을 원클릭으로 바로 복사합니다.",
        link: "/ko-KR/guide/synthesis-and-writing",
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
