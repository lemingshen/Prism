import { withBase } from "@rspress/core/runtime";
import type { JSX } from "react";
import { DOC_LOCALES, DocFlagIcon, type DocLang } from "./DocFlagIcons";
import { DocScreenshot } from "./DocScreenshot";

declare const __PRISM_VERSION__: string;

export type HomeLang = DocLang;

type FeatureIconKey = "models" | "citations" | "matrix" | "skills" | "writing" | "privacy";

interface HomeFeatureItem {
  icon: FeatureIconKey;
  title: string;
  desc: string;
  link: string;
}

interface HomeCopy {
  metaLine: string;
  langBarLabel: string;
  heroShotTitle: string;
  heroShotCaption: string;
  heroShotHint: string;
  featuresEyebrow: string;
  featuresTitle: string;
  featuresDesc: string;
  features: HomeFeatureItem[];
  providersLabel: string;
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
    langBarLabel: "Choose documentation language",
    heroShotTitle: "Zotero Reader · Prism Workspace",
    heroShotCaption:
      "Read PDFs, EPUBs, and Web Snapshots alongside Prism with grounded click-to-jump inline citations.",
    heroShotHint:
      "Full Zotero window with an open PDF and the Prism sidebar showing numbered citations and a hover quote preview.",
    featuresEyebrow: "Capabilities",
    featuresTitle: "Everything you need to read, verify, and write",
    featuresDesc:
      "Thoughtfully integrated into Zotero's native library and reader without leaving your research flow.",
    features: [
      {
        icon: "models",
        title: "BYOK & Local Models",
        desc: "Connect OpenAI, Claude, Gemini, DeepSeek, OpenRouter, or local Ollama and LM Studio with task routing and prompt caching.",
        link: "/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "Click-to-Jump Citations",
        desc: "Inline numbered badges with hover quote previews and flashing highlights across PDF, EPUB, and Web Snapshots.",
        link: "/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "Research Extraction Matrix",
        desc: "Compare papers in a dedicated window with citation-backed cells and export to Excel, Word, CSV, Markdown, or Zotero Notes.",
        link: "/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "Prism Actions & / Skills",
        desc: "Customize Library right-click workflows and run 20+ portable SKILL.md commands alongside bidirectional MCP tools.",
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
    providersLabel: "Works seamlessly with",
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
        desc: "API keys and MCP tokens live exclusively in Zotero's Login Manager—never synced across devices and never included in settings backups.",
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
        desc: "Tree chats sync via Zotero Storage / WebDAV or Child Notes, and every release verifies its SHA-512 integrity hash before installing.",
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
    langBarLabel: "选择文档语言",
    heroShotTitle: "Zotero 阅读器 · Prism 科研工作台",
    heroShotCaption: "在 PDF、EPUB 与网页快照旁直接对话，点击行内引用角标精准跳转并高亮原文。",
    heroShotHint: "展示 Zotero 打开论文 PDF 的完整界面，右侧 Prism 侧边栏包含行内引用角标与悬停预览卡片。",
    featuresEyebrow: "核心能力",
    featuresTitle: "精读、溯源、抽取与写作，一气呵成",
    featuresDesc: "原生融入 Zotero 文献库与阅读器，不打断你的科研思考节奏。",
    features: [
      {
        icon: "models",
        title: "BYOK 与本地大模型",
        desc: "自由接入 OpenAI、Claude、Gemini、DeepSeek、OpenRouter 或本地 Ollama / LM Studio，支持任务路由与 Prompt 缓存。",
        link: "/zh-CN/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "点击跳转精准引用",
        desc: "行内数字引用角标支持悬停查看逐字摘录，点击直达 PDF、EPUB 或网页快照原文并闪烁高亮。",
        link: "/zh-CN/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "独立科研抽取矩阵",
        desc: "在专用窗口跨论文生成带引用页码的结构化对比表，一键导出 Excel、Word、CSV、Markdown 或 Zotero 笔记。",
        link: "/zh-CN/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "自定义右键与 / 技能",
        desc: "自由定制文献库右键 Prism Actions 菜单，畅用 20+ 可移植 SKILL.md 命令与双向 MCP 工具。",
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
    providersLabel: "无缝兼容主流模型与本地引擎",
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
        desc: "API 密钥与 MCP 令牌仅保存在本机 Zotero 密码管理器中，绝不跨设备同步，也不包含在设置备份里。",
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
        desc: "树状对话复用 Zotero 附件/WebDAV 或子笔记同步，每次版本更新均在安装前校验 SHA-512 完整性。",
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
    langBarLabel: "選擇文件語言",
    heroShotTitle: "Zotero 閱讀器 · Prism 科研工作台",
    heroShotCaption: "在 PDF、EPUB 及網頁快照旁直接對話，點擊行內引用角標精準跳轉並高亮原文。",
    heroShotHint: "展示 Zotero 開啟論文 PDF 的完整介面，右側 Prism 側邊欄包含行內引用角標與懸停預覽卡片。",
    featuresEyebrow: "核心能力",
    featuresTitle: "精讀、溯源、抽取與寫作，一氣呵成",
    featuresDesc: "原生融入 Zotero 文獻庫與閱讀器，絕不打斷你的研究節奏。",
    features: [
      {
        icon: "models",
        title: "BYOK 與本機大模型",
        desc: "自由連接 OpenAI、Claude、Gemini、DeepSeek、OpenRouter 或本機 Ollama / LM Studio，支援任務路由與 Prompt 快取。",
        link: "/zh-HK/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "點擊跳轉精準引用",
        desc: "行內數字引用角標支援懸停檢視逐字摘錄，點擊直達 PDF、EPUB 或網頁快照原文並閃爍標示。",
        link: "/zh-HK/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "獨立科研抽取矩陣",
        desc: "於專用視窗跨論文建立附帶頁碼引用的對比表，一鍵匯出 Excel、Word、CSV、Markdown 或 Zotero 筆記。",
        link: "/zh-HK/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "自訂右鍵與 / 技能",
        desc: "自由訂製文獻庫右鍵 Prism Actions 選單，靈活呼叫 20+ 可移植 SKILL.md 指令與雙向 MCP 工具。",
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
    providersLabel: "無縫相容主流模型與本機引擎",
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
        desc: "API 金鑰與 MCP 權杖僅存於本機 Zotero 登入管理員，絕不跨裝置同步，亦不會寫入設定備份。",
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
        desc: "樹狀對話沿用 Zotero 附件／WebDAV 或子筆記同步，每次更新皆於安裝前驗證 SHA-512 完整性雜湊。",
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
    langBarLabel: "ドキュメントの言語を選択",
    heroShotTitle: "Zotero リーダー · Prism ワークスペース",
    heroShotCaption:
      "PDF・EPUB・Web スナップショットを読みながら対話し、インライン引用から原文へ即座にジャンプ。",
    heroShotHint:
      "PDF を開いた Zotero 全体画面と、インライン引用バッジおよびホバープレビューを表示する Prism サイドバー。",
    featuresEyebrow: "主な機能",
    featuresTitle: "読む・確かめる・書くを、ひとつの静かな体験に",
    featuresDesc: "Zotero のライブラリとリーダーへ自然に溶け込み、研究の集中を妨げません。",
    features: [
      {
        icon: "models",
        title: "BYOK とローカルモデル",
        desc: "OpenAI・Claude・Gemini・DeepSeek・OpenRouter や Ollama / LM Studio に直接接続。タスク別ルーティングとキャッシュに対応。",
        link: "/ja-JP/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "クリックで原文ジャンプ引用",
        desc: "番号付きインラインバッジにホバーで原文抜粋を表示し、クリックで PDF・EPUB・スナップショットの該当箇所を強調表示します。",
        link: "/ja-JP/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "研究抽出マトリクス",
        desc: "専用ウィンドウで複数論文を比較抽出し、引用付きセルのまま Excel・Word・CSV・Markdown・Zotero ノートへ出力。",
        link: "/ja-JP/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "Prism Actions と / スキル",
        desc: "右クリックアクションを自由に編集でき、20 種以上の SKILL.md ワークフローや双方向 MCP ツールも連携可能です。",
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
    providersLabel: "主要クラウドモデル・ローカル推論エンジンに対応",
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
        desc: "API キーと MCP トークンは Zotero ログインマネージャーのみに保存され、同期や設定バックアップには一切含まれません。",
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
        desc: "ツリー履歴は Zotero Storage / WebDAV または子ノートで自然に同期し、アップデートは SHA-512 検証後に適用されます。",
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
    langBarLabel: "문서 언어 선택",
    heroShotTitle: "Zotero 리더 · Prism 워크스페이스",
    heroShotCaption:
      "PDF, EPUB, 웹 스냅샷 옆에서 바로 대화하고 인라인 인용 배지를 클릭해 원문으로 즉시 이동하세요.",
    heroShotHint:
      "PDF가 열린 Zotero 전체 창과 인라인 인용 배지·호버 미리보기가 표시된 Prism 사이드바.",
    featuresEyebrow: "핵심 기능",
    featuresTitle: "읽기, 검증, 정리, 집필을 하나의 간결한 흐름으로",
    featuresDesc: "Zotero 라이브러리와 리더에 자연스럽게 녹아들어 연구 몰입을 지켜줍니다.",
    features: [
      {
        icon: "models",
        title: "BYOK & 로컬 모델",
        desc: "OpenAI, Claude, Gemini, DeepSeek, OpenRouter는 물론 로컬 Ollama / LM Studio까지 작업 라우팅과 프롬프트 캐싱으로 연결합니다.",
        link: "/ko-KR/guide/providers-and-models",
      },
      {
        icon: "citations",
        title: "원문 점프 인라인 인용",
        desc: "번호 배지에 마우스를 올려 원문 발췌를 확인하고 클릭 시 PDF·EPUB·웹 스냅샷의 해당 구절로 깜빡이며 이동합니다.",
        link: "/ko-KR/guide/reading-and-chat",
      },
      {
        icon: "matrix",
        title: "연구 추출 매트릭스",
        desc: "전용 창에서 여러 논문을 근거 인용과 함께 구조화해 비교하고 Excel, Word, CSV, Markdown, Zotero 노트로 내보냅니다.",
        link: "/ko-KR/guide/synthesis-and-writing",
      },
      {
        icon: "skills",
        title: "Prism Actions & / 스킬",
        desc: "라이브러리 우클릭 메뉴를 맞춤 구성하고 20개 이상의 SKILL.md 워크플로와 양방향 MCP 도구를 실행하세요.",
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
    providersLabel: "주요 클라우드 모델 및 로컬 엔진 완벽 지원",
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
        desc: "API 키와 MCP 토큰은 기기 내 Zotero 로그인 관리자에만 저장되며 동기화되거나 백업 파일에 포함되지 않습니다.",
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
        desc: "트리형 대화는 Zotero Storage / WebDAV 또는 하위 노트로 동기화되며 모든 업데이트는 SHA-512 검증 후 설치됩니다.",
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
      {/* Whisper-quiet metadata line & Flag Language Switcher */}
      <div className="prism-home-meta-block">
        <div className="prism-home-meta-line">
          <span className="prism-home-ver-tag">v{version}</span>
          <span>{c.metaLine}</span>
        </div>

        <nav className="prism-lang-bar" aria-label={c.langBarLabel}>
          {DOC_LOCALES.map((item) => {
            const isActive = item.lang === lang;
            return isActive ? (
              <span key={item.lang} className="prism-lang-pill is-active" aria-current="page">
                <DocFlagIcon lang={item.lang} width={16} height={11} />
                <span>{item.shortLabel}</span>
              </span>
            ) : (
              <a
                key={item.lang}
                className="prism-lang-pill"
                href={withBase(item.path)}
                hrefLang={item.lang}
              >
                <DocFlagIcon lang={item.lang} width={16} height={11} />
                <span>{item.shortLabel}</span>
              </a>
            );
          })}
        </nav>
      </div>

      {/* Hero Product Showcase */}
      <DocScreenshot
        name="hero-showcase"
        title={c.heroShotTitle}
        caption={c.heroShotCaption}
        hint={c.heroShotHint}
        hero
      />

      {/* Quiet Typographic Provider Bar */}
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
