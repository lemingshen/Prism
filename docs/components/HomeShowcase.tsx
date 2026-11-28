import { withBase } from "@rspress/core/runtime";
import type { JSX } from "react";
import { DocScreenshot } from "./DocScreenshot";

declare const __PRISM_VERSION__: string;

export type HomeLang = "en" | "zh-CN" | "zh-HK" | "ja-JP" | "ko-KR";

interface HomeCopy {
  badges: string[];
  heroShotTitle: string;
  heroShotCaption: string;
  heroShotHint: string;
  quickStartEyebrow: string;
  quickStartTitle: string;
  quickStartDesc: string;
  steps: Array<{ num: string; title: string; desc: string }>;
  providersEyebrow: string;
  providersTitle: string;
  providersDesc: string;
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

const COPY: Record<HomeLang, HomeCopy> = {
  en: {
    badges: [
      "Zotero 7–10",
      "BYOK & Local LLMs",
      "Zero Telemetry",
      "6 UI Languages",
      "MIT Open Source",
    ],
    heroShotTitle: "Prism — Zotero Reader & AI Research Workspace",
    heroShotCaption:
      "Ask questions across PDFs, EPUBs, and Web Snapshots with grounded click-to-jump inline citations.",
    heroShotHint:
      "Screenshot placeholder: Full Zotero window with a PDF open alongside the Prism sidebar showing inline citations and hover quote preview.",
    quickStartEyebrow: "Up and Running in 2 Minutes",
    quickStartTitle: "Zero accounts. Zero cloud middlemen.",
    quickStartDesc:
      "Install the plugin once, connect your own API key or local Ollama server, and start reading with verifiable citations.",
    steps: [
      {
        num: "01",
        title: "Install the .xpi in Zotero",
        desc: "Download the latest release from GitHub and install via Tools → Plugins → Install Plugin From File. Future updates install in 1 click inside Prism Settings.",
      },
      {
        num: "02",
        title: "Add an API Key or Local Model",
        desc: "Press Cmd/Ctrl + J to open Prism and connect OpenAI, Claude, Gemini, DeepSeek, OpenRouter, or a local Ollama / LM Studio endpoint. Keys stay OS-encrypted on your device.",
      },
      {
        num: "03",
        title: "Read, Cite, Extract & Write",
        desc: "Chat with one paper or your entire collection, click inline citations to jump straight to exact passages, build extraction matrices, and copy directly to LaTeX or Obsidian.",
      },
    ],
    providersEyebrow: "Model Freedom",
    providersTitle: "Bring any frontier cloud model or private local LLM",
    providersDesc:
      "Route Chat, Fast extraction, Vision, and Embeddings independently—with native prompt caching to cut repeat reading costs.",
    whyEyebrow: "Built for Academic Rigor",
    whyTitle: "Privacy-first architecture researchers can trust",
    whyDesc:
      "Every design decision keeps your unpublished manuscripts, API credentials, and Zotero library strictly under your control.",
    bento: [
      {
        tag: "Security",
        title: "OS-Encrypted Local-Only Keys",
        desc: "API keys and MCP tokens are stored exclusively in Zotero's Login Manager and never synced across devices or exported in settings backups.",
      },
      {
        tag: "Privacy",
        title: "Fail-Closed Local-Only Guardrail",
        desc: "Mark sensitive tags or collections (including nested subcollections) as protected so Prism blocks cloud APIs before any prompt, tool call, or embedding leaves your machine.",
      },
      {
        tag: "Control",
        title: "Preview → Approve → Commit + Undo",
        desc: "Every Zotero write—highlights, notes, metadata fixes, tags, collections—is previewed inline and atomically undoable in one click.",
      },
      {
        tag: "Sync & Updates",
        title: "Native Zotero Sync & SHA-512 Updates",
        desc: "Tree-structured chats sync via standard Zotero Storage / WebDAV or Child Notes, and new Prism releases verify SHA-512 hashes before updating.",
      },
    ],
    ctaTitle: "Turn Zotero into your multimodal AI research studio",
    ctaDesc:
      "Explore the user guide to configure providers, master click-to-jump citations, build extraction matrices, and automate your library safely.",
    ctaPrimary: "Read the Getting Started Guide",
    ctaSecondary: "Download Latest .xpi",
    guidePrefix: "/guide/getting-started",
  },
  "zh-CN": {
    badges: [
      "支持 Zotero 7–10",
      "BYOK 与本地大模型",
      "零遥测追踪",
      "6 种界面语言",
      "MIT 开源协议",
    ],
    heroShotTitle: "Prism — Zotero 阅读器与 AI 科研工作台",
    heroShotCaption:
      "在 PDF、EPUB 与网页快照旁直接对话，点击行内引用角标即可精准跳转并高亮原文段落。",
    heroShotHint:
      "截图占位：展示 Zotero 打开论文 PDF 时的完整界面，右侧 Prism 侧边栏包含行内引用角标与悬停原文预览卡片。",
    quickStartEyebrow: "两分钟快速上手",
    quickStartTitle: "无需注册账号，无任何中转服务器",
    quickStartDesc:
      "安装一次插件，填入你自己的 API 密钥或连接本地 Ollama，即可开启可溯源的 AI 论文精读体验。",
    steps: [
      {
        num: "01",
        title: "在 Zotero 中安装 .xpi",
        desc: "从 GitHub Releases 下载最新版本，通过「工具 → 插件 → 从文件安装插件」完成安装。后续可在 Prism 设置内一键升级。",
      },
      {
        num: "02",
        title: "接入 API 密钥或本地模型",
        desc: "按 Cmd/Ctrl + J 唤起 Prism，配置 OpenAI、Claude、Gemini、DeepSeek、OpenRouter 或本地 Ollama / LM Studio。密钥仅在本机加密保存。",
      },
      {
        num: "03",
        title: "精读、溯源、抽取与写作",
        desc: "支持单篇论文、分类或全库问答，点击引用角标直达原文高亮，生成多论文对比抽取矩阵，并一键复制为 LaTeX 或 Obsidian 格式。",
      },
    ],
    providersEyebrow: "模型自由切换",
    providersTitle: "兼容主流云端前沿模型与私密本地大模型",
    providersDesc:
      "按任务独立路由对话、快速抽取、视觉识图与向量嵌入模型，并自动启用原生 Prompt Caching 大幅降低精读成本。",
    whyEyebrow: "为严谨学术工作流而生",
    whyTitle: "研究人员可以完全信赖的本地优先架构",
    whyDesc:
      "从未发表手稿、API 凭证到 Zotero 文献库，每一项架构设计都确保数据完全掌握在你自己手中。",
    bento: [
      {
        tag: "凭证安全",
        title: "系统级加密的纯本地密钥存储",
        desc: "所有 API 密钥与 MCP 令牌仅保存在本机 Zotero 密码管理器中，绝不跨设备同步，也不会被写入设置备份文件。",
      },
      {
        tag: "隐私护栏",
        title: "默认拦截的纯本地隐私护栏",
        desc: "为涉密标签或文献分类（含子分类）开启保护后，Prism 会在任何对话、工具调用、压缩或向量化前拦截云端请求，并支持一键切至本地模型。",
      },
      {
        tag: "安全可控",
        title: "预览 → 审批 → 执行 + 一键撤销",
        desc: "所有 Zotero 写入操作（批注高亮、笔记、元数据修复、标签与分类整理）均支持行内预览、按工具配置审批策略与原子级撤销。",
      },
      {
        tag: "同步与更新",
        title: "原生 Zotero 同步与 SHA-512 自动更新",
        desc: "树状对话历史复用 Zotero 原生附件/WebDAV 或子笔记同步，新版本在安装前自动校验 SHA-512 完整性哈希。",
      },
    ],
    ctaTitle: "将 Zotero 升级为你的多模态 AI 科研工作室",
    ctaDesc:
      "浏览完整使用指南，快速配置模型路由、精准引用跳转、多论文抽取矩阵与自定义科研技能。",
    ctaPrimary: "阅读快速开始指南",
    ctaSecondary: "下载最新 .xpi",
    guidePrefix: "/zh-CN/guide/getting-started",
  },
  "zh-HK": {
    badges: [
      "支援 Zotero 7–10",
      "BYOK 與本機大模型",
      "零遙測追蹤",
      "6 種介面語言",
      "MIT 開源授權",
    ],
    heroShotTitle: "Prism — Zotero 閱讀器與 AI 科研工作台",
    heroShotCaption:
      "在 PDF、EPUB 及網頁快照旁直接對話，點擊行內引用角標即可精準跳轉並螢光標示原文段落。",
    heroShotHint:
      "截圖佔位：展示 Zotero 開啟論文 PDF 時的完整介面，右側 Prism 側邊欄顯示行內引用角標與懸停原文預覽卡片。",
    quickStartEyebrow: "兩分鐘快速上手",
    quickStartTitle: "無需註冊帳號，零雲端中轉伺服器",
    quickStartDesc:
      "只需安裝一次外掛，填入你自己的 API 金鑰或連線本機 Ollama，即可開啟可溯源的 AI 論文精讀流程。",
    steps: [
      {
        num: "01",
        title: "在 Zotero 中安裝 .xpi",
        desc: "從 GitHub Releases 下載最新版本，透過「工具 → 附加元件 → 從檔案安裝附加元件」完成安裝。日後可在 Prism 設定內一鍵升級。",
      },
      {
        num: "02",
        title: "連接 API 金鑰或本機模型",
        desc: "按 Cmd/Ctrl + J 開啟 Prism，設定 OpenAI、Claude、Gemini、DeepSeek、OpenRouter 或本機 Ollama / LM Studio。金鑰僅於本機加密保存。",
      },
      {
        num: "03",
        title: "精讀、溯源、抽取與寫作",
        desc: "支援單篇論文、分類或全庫問答，點擊引用角標直達原文高亮，建立多論文對比抽取矩陣，並一鍵複製為 LaTeX 或 Obsidian 格式。",
      },
    ],
    providersEyebrow: "自由配搭模型",
    providersTitle: "相容主流雲端前沿模型與私密本機大模型",
    providersDesc:
      "按任務獨立路由對話、快速抽取、視覺辨識與向量嵌入模型，並自動啟用原生 Prompt Caching 大幅節省精讀成本。",
    whyEyebrow: "為嚴謹學術研究而生",
    whyTitle: "研究人員可以完全信賴的本機優先架構",
    whyDesc:
      "從未發表文稿、API 憑證到 Zotero 文獻庫，每項架構設計皆確保資料完全由你掌控。",
    bento: [
      {
        tag: "金鑰安全",
        title: "系統級加密的純本機金鑰儲存",
        desc: "所有 API 金鑰與 MCP 權杖僅存放於本機 Zotero 登入管理員中，絕不跨裝置同步，亦不會寫入設定備份檔。",
      },
      {
        tag: "私隱護欄",
        title: "預設攔截的純本機私隱護欄",
        desc: "為機密標籤或文獻分類（含子分類）開啟保護後，Prism 會在任何對話、工具呼叫、壓縮或向量化前攔截雲端傳送，並支援一鍵切換至本機模型。",
      },
      {
        tag: "安全可控",
        title: "預覽 → 核准 → 執行 + 一鍵復原",
        desc: "所有 Zotero 寫入動作（PDF 標註、筆記、中繼資料修復、標籤與分類整理）均提供行內預覽、細緻核准策略與原子級復原。",
      },
      {
        tag: "同步與更新",
        title: "原生 Zotero 同步與 SHA-512 自動更新",
        desc: "樹狀對話歷史沿用 Zotero 原生附件／WebDAV 或子筆記同步，新版本在安裝前自動驗證 SHA-512 完整性雜湊。",
      },
    ],
    ctaTitle: "將 Zotero 升級為你的多模態 AI 科研工作室",
    ctaDesc:
      "瀏覽完整使用指南，快速設定模型路由、精準引用跳轉、多論文抽取矩陣與自訂科研技能。",
    ctaPrimary: "閱讀快速開始指南",
    ctaSecondary: "下載最新 .xpi",
    guidePrefix: "/zh-HK/guide/getting-started",
  },
  "ja-JP": {
    badges: [
      "Zotero 7–10 対応",
      "BYOK・ローカル LLM",
      "テレメトリゼロ",
      "6 言語 UI 対応",
      "MIT オープンソース",
    ],
    heroShotTitle: "Prism — Zotero リーダー & AI 研究ワークスペース",
    heroShotCaption:
      "PDF・EPUB・Web スナップショットを読みながら質問し、インライン引用バッジから該当箇所へ即座にジャンプできます。",
    heroShotHint:
      "スクリーンショット枠：PDF を開いた Zotero 全体画面と、インライン引用バッジおよびホバープレビューを表示する Prism サイドバー。",
    quickStartEyebrow: "2 分でセットアップ完了",
    quickStartTitle: "アカウント不要。中継サーバーゼロ。",
    quickStartDesc:
      "プラグインをインストールし、ご自身の API キーまたはローカルの Ollama を接続するだけですぐに使い始められます。",
    steps: [
      {
        num: "01",
        title: "Zotero に .xpi をインストール",
        desc: "GitHub Releases から最新版をダウンロードし、「ツール → プラグイン → ファイルからプラグインをインストール」で導入。以後は設定画面から 1 クリックで更新できます。",
      },
      {
        num: "02",
        title: "API キーまたはローカルモデルを接続",
        desc: "Cmd/Ctrl + J で Prism を開き、OpenAI・Claude・Gemini・DeepSeek・OpenRouter またはローカルの Ollama / LM Studio を設定します。",
      },
      {
        num: "03",
        title: "精読・引用ジャンプ・比較抽出・執筆",
        desc: "論文単位・コレクション単位・ライブラリ全体で対話し、引用クリックで原文ハイライトへジャンプ。抽出マトリクス作成や LaTeX / Obsidian 出力もワンクリックです。",
      },
    ],
    providersEyebrow: "モデル選択の自由",
    providersTitle: "最新クラウドモデルから完全ローカル LLM まで自在に活用",
    providersDesc:
      "チャット・高速抽出・ビジョン・埋め込みをタスク別にルーティングし、各社ネイティブの Prompt Caching でコストを最適化します。",
    whyEyebrow: "学術研究のための設計",
    whyTitle: "研究者が安心して使えるローカルファースト設計",
    whyDesc:
      "未公開原稿、API 認証情報、Zotero ライブラリをすべてあなたの手元に留めるよう設計されています。",
    bento: [
      {
        tag: "セキュリティ",
        title: "OS 暗号化によるローカル専用キー保管",
        desc: "API キーと MCP トークンは Zotero のログインマネージャーにのみ保存され、同期や設定バックアップには一切含まれません。",
      },
      {
        tag: "プライバシー",
        title: "フェイルクローズのローカル専用ガードレール",
        desc: "機密タグやコレクション（サブコレクション含む）を保護対象に指定すると、あらゆるクラウド送信を事前に遮断し、ローカルモデルへ 1 クリックで切り替えられます。",
      },
      {
        tag: "安全性",
        title: "プレビュー → 承認 → 実行 ＋ アトミック Undo",
        desc: "PDF 注釈、ノート作成、メタデータ修正、タグ・コレクション整理などすべての書き込みはインラインで確認でき、いつでも元に戻せます。",
      },
      {
        tag: "同期と更新",
        title: "Zotero 標準同期 & SHA-512 検証アップデート",
        desc: "ツリー型チャット履歴は Zotero Storage / WebDAV や子ノートで自然に同期され、更新パッケージは SHA-512 ハッシュ検証後に安全に適用されます。",
      },
    ],
    ctaTitle: "Zotero をマルチモーダル AI 研究スタジオへ",
    ctaDesc:
      "ガイドに沿ってプロバイダー設定、引用ジャンプ、研究抽出マトリクス、MCP 連携まで今すぐ体験してください。",
    ctaPrimary: "はじめにガイドを読む",
    ctaSecondary: "最新 .xpi をダウンロード",
    guidePrefix: "/ja-JP/guide/getting-started",
  },
  "ko-KR": {
    badges: [
      "Zotero 7–10 지원",
      "BYOK & 로컬 LLM",
      "텔레메트리 제로",
      "6개 언어 UI 지원",
      "MIT 오픈소스",
    ],
    heroShotTitle: "Prism — Zotero 리더 & AI 연구 워크스페이스",
    heroShotCaption:
      "PDF, EPUB, 웹 스냅샷 옆에서 바로 질문하고 인라인 인용 배지를 클릭해 원문 구절로 즉시 이동하세요.",
    heroShotHint:
      "스크린샷 자리표시자: PDF가 열린 Zotero 전체 창과 인라인 인용 배지·호버 원문 미리보기가 표시된 Prism 사이드바.",
    quickStartEyebrow: "2분 만에 시작하기",
    quickStartTitle: "계정 불필요. 외부 중계 서버 제로.",
    quickStartDesc:
      "플러그인을 한 번 설치하고 본인의 API 키나 로컬 Ollama를 연결하면 즉시 근거 있는 논문 분석을 시작할 수 있습니다.",
    steps: [
      {
        num: "01",
        title: "Zotero에 .xpi 설치",
        desc: "GitHub Releases에서 최신 버전을 내려받아 「도구 → 플러그인 → 파일에서 플러그인 설치」로 설치하세요. 이후 업데이트는 Prism 설정에서 원클릭으로 완료됩니다.",
      },
      {
        num: "02",
        title: "API 키 또는 로컬 모델 연결",
        desc: "Cmd/Ctrl + J로 Prism을 열고 OpenAI, Claude, Gemini, DeepSeek, OpenRouter 또는 로컬 Ollama / LM Studio를 연결하세요. 키는 기기에만 암호화 저장됩니다.",
      },
      {
        num: "03",
        title: "정독, 원문 점프, 비교 추출 및 집필",
        desc: "단일 논문·컬렉션·전체 라이브러리 범위로 대화하고, 인용 배지 클릭으로 원문 하이라이트로 바로 이동하며, 추출 매트릭스와 LaTeX/Obsidian 복사를 활용하세요.",
      },
    ],
    providersEyebrow: "자유로운 모델 선택",
    providersTitle: "최신 클라우드 모델부터 완전 프라이빗 로컬 LLM까지",
    providersDesc:
      "채팅, 빠른 추출, 비전, 임베딩 모델을 작업별로 독립 라우팅하고 네이티브 Prompt Caching으로 반복 읽기 비용을 절감합니다.",
    whyEyebrow: "엄밀한 학술 워크플로우",
    whyTitle: "연구자가 신뢰할 수 있는 로컬 우선 아키텍처",
    whyDesc:
      "미발표 원고, API 자격 증명, Zotero 라이브러리가 항상 사용자의 통제 아래 머무르도록 설계했습니다.",
    bento: [
      {
        tag: "보안",
        title: "OS 암호화 기반 로컬 전용 키 저장",
        desc: "모든 API 키와 MCP 토큰은 기기 내 Zotero 로그인 관리자에만 저장되며 동기화되거나 설정 백업에 포함되지 않습니다.",
      },
      {
        tag: "프라이버시",
        title: "Fail-Closed 로컬 전용 개인정보 가드레일",
        desc: "민감한 태그나 컬렉션(하위 컬렉션 포함)을 보호하면 모든 클라우드 요청을 사전 차단하고 원클릭으로 로컬 모델로 전환할 수 있습니다.",
      },
      {
        tag: "제어권",
        title: "미리보기 → 승인 → 실행 + 원클릭 실행 취소",
        desc: "PDF 주석, 노트, 메타데이터 수정, 태그 및 컬렉션 정리 등 모든 Zotero 변경은 인라인 미리보기와 원자적 되돌리기를 지원합니다.",
      },
      {
        tag: "동기화 & 업데이트",
        title: "네이티브 Zotero 동기화 & SHA-512 자동 업데이트",
        desc: "트리형 대화 기록은 기존 Zotero Storage / WebDAV 또는 하위 노트로 깔끔하게 동기화되며, 새 버전은 SHA-512 검증 후 안전하게 설치됩니다.",
      },
    ],
    ctaTitle: "Zotero를 멀티모달 AI 연구 스튜디오로 업그레이드하세요",
    ctaDesc:
      "사용자 가이드를 통해 모델 라우팅, 원클릭 원문 인용 점프, 연구 추출 매트릭스, MCP 연동을 바로 시작해 보세요.",
    ctaPrimary: "시작하기 가이드 읽기",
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
  "Ollama (Local)",
  "LM Studio",
  "vLLM",
  "MCP Server & Client",
];

export function HomeShowcase({ lang = "en" }: { lang?: HomeLang }): JSX.Element {
  const c = COPY[lang] ?? COPY.en;
  const version = typeof __PRISM_VERSION__ !== "undefined" ? __PRISM_VERSION__ : "1.2.3";

  return (
    <div className="prism-home-wrap">
      {/* Subtle capability badges */}
      <div className="prism-home-badges" aria-label="Highlights">
        <span className="prism-home-pill">
          <span className="prism-home-pill-dot" aria-hidden="true" />v{version}
        </span>
        {c.badges.map((badge) => (
          <span key={badge} className="prism-home-pill">
            {badge}
          </span>
        ))}
      </div>

      {/* Hero Product Screenshot Showcase */}
      <DocScreenshot
        name="hero-showcase"
        title={c.heroShotTitle}
        caption={c.heroShotCaption}
        hint={c.heroShotHint}
        hero
      />

      {/* 3-Step Quick Start */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.quickStartEyebrow}</span>
          <h2 className="prism-home-section-title">{c.quickStartTitle}</h2>
          <p className="prism-home-section-desc">{c.quickStartDesc}</p>
        </div>
        <div className="prism-steps-grid">
          {c.steps.map((step) => (
            <div key={step.num} className="prism-step-card">
              <span className="prism-step-num">{step.num}</span>
              <h3 className="prism-step-title">{step.title}</h3>
              <p className="prism-step-desc">{step.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Supported Providers & Engines */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.providersEyebrow}</span>
          <h2 className="prism-home-section-title">{c.providersTitle}</h2>
          <p className="prism-home-section-desc">{c.providersDesc}</p>
        </div>
        <div className="prism-providers-strip">
          {PROVIDERS.map((name) => (
            <span key={name} className="prism-provider-chip">
              {name}
            </span>
          ))}
        </div>
      </section>

      {/* Architecture & Privacy Bento */}
      <section className="prism-home-section">
        <div className="prism-home-section-head">
          <span className="prism-home-eyebrow">{c.whyEyebrow}</span>
          <h2 className="prism-home-section-title">{c.whyTitle}</h2>
          <p className="prism-home-section-desc">{c.whyDesc}</p>
        </div>
        <div className="prism-bento-grid">
          {c.bento.map((item) => (
            <div key={item.title} className="prism-bento-card">
              <span className="prism-bento-tag">{item.tag}</span>
              <h3 className="prism-bento-title">{item.title}</h3>
              <p className="prism-bento-desc">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom CTA */}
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
