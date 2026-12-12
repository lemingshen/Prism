/**
 * Pure TypeScript Customizable Zotero Library Item Right-Click Actions engine.
 * Models Beaver-style quick actions inside a clean "Prism Actions ▸" submenu, backed natively
 * by Prism's research skills, Approval Card mutations, and Research Extraction Matrix.
 * Supports full Add / Edit / Remove / Reorder / Enable-Disable / Reset-to-Defaults in Settings.
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import type { ResolvedUiLocale } from "./i18n";
import type {
  LibraryActionKind,
  LibraryActionSelectionScope,
  LibraryContextAction,
  LibraryContextActionsConfig,
} from "./types";

export const MAX_LIBRARY_ACTIONS = 30;
export const MAX_LIBRARY_ACTION_LABEL_CHARS = 72;
export const MAX_LIBRARY_ACTION_PROMPT_CHARS = 1200;

export const DEFAULT_LIBRARY_ACTIONS_CONFIG: LibraryContextActionsConfig = {
  customized: false,
  actions: [],
};

const VALID_KINDS = new Set<LibraryActionKind>([
  "prompt",
  "extraction_matrix",
  "citation_graph",
  "contradiction_radar",
  "paper_triage",
  "slides_studio",
  "benchmark_explorer",
  "audit_numbers",
  "toy_repro",
  "code_bridge",
  "deep_research",
  "paper_diff",
  "research_gaps",
  "upgrade_preprints",
  "reading_queue",
  "guided_read",
  "reading_path",
  "controlled_auto_tag",
]);
const VALID_SCOPES = new Set<LibraryActionSelectionScope>(["any", "single", "multi"]);

interface BuiltinActionSpec {
  id: string;
  kind: LibraryActionKind;
  skillId?: string;
  selectionScope: LibraryActionSelectionScope;
  sendImmediately: boolean;
  labels: Record<ResolvedUiLocale, string>;
  prompts: Record<ResolvedUiLocale, string>;
}

const BUILTIN_ACTION_SPECS: BuiltinActionSpec[] = [
  {
    id: "builtin-action-summarize",
    kind: "prompt",
    skillId: "builtin-summarize",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Summarize",
      "en-GB": "Summarise",
      "zh-CN": "总结论文",
      "zh-HK": "總結論文",
      "ja-JP": "論文を要約",
      "ko-KR": "논문 요약",
    },
    prompts: {
      "en-US":
        "/summarize Summarize the core research question, methodology, key quantitative results, and limitations of the selected paper(s) with clickable page citations.",
      "en-GB":
        "/summarize Summarise the core research question, methodology, key quantitative results, and limitations of the selected paper(s) with clickable page citations.",
      "zh-CN":
        "/summarize 请总结所选文献的核心研究问题、研究方法、主要定量实验结果及局限性，并附可点击的页码引用。",
      "zh-HK":
        "/summarize 請總結所選文獻的核心研究問題、研究方法、主要定量實驗結果及局限性，並附可點擊的頁碼引用。",
      "ja-JP":
        "/summarize 選択した論文の核心となる研究課題・手法・主要な定量結果・限界点を、クリック可能なページ引用付きで要約してください。",
      "ko-KR":
        "/summarize 선택한 논문의 핵심 연구 질문, 방법론, 주요 정량 결과 및 한계점을 클릭 가능한 페이지 인용과 함께 요약해 주세요.",
    },
  },
  {
    id: "builtin-action-fit-library",
    kind: "prompt",
    skillId: "builtin-relate",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "How does this fit into my library?",
      "en-GB": "How does this fit into my library?",
      "zh-CN": "它与我的文献库有何关联？",
      "zh-HK": "它與我的文獻庫有何關聯？",
      "ja-JP": "ライブラリ内での位置づけを分析",
      "ko-KR": "내 라이브러리와의 연관성 분석",
    },
    prompts: {
      "en-US":
        "/relate Situate the selected paper(s) within my existing Zotero library: identify closely related papers, agreements, contradictions, reusable methods or datasets, and suggest the best-fitting collection(s) with clickable citations.",
      "en-GB":
        "/relate Situate the selected paper(s) within my existing Zotero library: identify closely related papers, agreements, contradictions, reusable methods or datasets, and suggest the best-fitting collection(s) with clickable citations.",
      "zh-CN":
        "/relate 请结合我现有的 Zotero 文献库分析所选文献的位置：找出最相关的已有文献、观点共识与分歧、可复用的方法或数据集，并推荐最合适的分类，附可点击引用。",
      "zh-HK":
        "/relate 請結合我現有的 Zotero 文獻庫分析所選文獻的位置：找出最相關的已有文獻、觀點共識與分歧、可複用的方法或資料集，並推薦最合適的分類，附可點擊引用。",
      "ja-JP":
        "/relate 選択した論文を既存の Zotero ライブラリ全体の中で位置づけ、関連論文・一致点や矛盾点・再利用可能な手法やデータセットを挙げ、最適なコレクション候補を引用付きで提案してください。",
      "ko-KR":
        "/relate 선택한 논문이 기존 Zotero 라이브러리에서 어떤 위치를 차지하는지 분석하고, 관련 논문·합의/모순점·재사용 가능한 방법론/데이터셋 및 적합한 컬렉션을 인용과 함께 제안해 주세요.",
    },
  },
  {
    id: "builtin-action-find-similar",
    kind: "prompt",
    skillId: "builtin-discover",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Find similar papers",
      "en-GB": "Find similar papers",
      "zh-CN": "查找相似文献",
      "zh-HK": "尋找相似文獻",
      "ja-JP": "類似論文を探す",
      "ko-KR": "유사한 논문 찾기",
    },
    prompts: {
      "en-US":
        "/discover Find closely related, foundational, and recent follow-up papers both inside my Zotero library and online (arXiv, OpenAlex, Semantic Scholar, Crossref) for the selected paper(s), clearly separating local holdings from external candidates I can import.",
      "en-GB":
        "/discover Find closely related, foundational, and recent follow-up papers both inside my Zotero library and online (arXiv, OpenAlex, Semantic Scholar, Crossref) for the selected paper(s), clearly separating local holdings from external candidates I can import.",
      "zh-CN":
        "/discover 请为所选文献在我的 Zotero 文献库及在线学术数据库中查找高度相关的奠基性文献与最新后续研究，清晰区分库内已有文献与可一键导入的外部候选文献。",
      "zh-HK":
        "/discover 請為所選文獻在我的 Zotero 文獻庫及線上學術資料庫中尋找高度相關的奠基性文獻與最新後續研究，清晰區分庫內已有文獻與可一鍵匯入的外部候選文獻。",
      "ja-JP":
        "/discover 選択した論文に関連する重要な先行研究・類似研究・最新の後続研究を Zotero ライブラリ内およびオンライン学術データベースから検索し、既存の所蔵論文とインポート可能な外部候補に分けて整理してください。",
      "ko-KR":
        "/discover 선택한 논문과 밀접한 선행 연구·유사 논문·최신 후속 연구를 내 Zotero 라이브러리와 온라인 학술 데이터베이스에서 찾아, 기존 보유 논문과 가져올 수 있는 외부 후보로 구분해 정리해 주세요.",
    },
  },
  {
    id: "builtin-action-controlled-auto-tag",
    kind: "controlled_auto_tag",
    skillId: "builtin-controlled-tag",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Controlled Auto-Tag",
      "en-GB": "Controlled Auto-Tag",
      "zh-CN": "规范词表自动打标",
      "zh-HK": "規範詞表自動標籤",
      "ja-JP": "統制語彙で自動タグ付け",
      "ko-KR": "통제 어휘 자동 태그",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-auto-tag",
    kind: "prompt",
    skillId: "builtin-auto-tag",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Auto-tag",
      "en-GB": "Auto-tag",
      "zh-CN": "智能打标签",
      "zh-HK": "智能加標籤",
      "ja-JP": "自動タグ付け",
      "ko-KR": "자동 태그 지정",
    },
    prompts: {
      "en-US":
        "/auto-tag Inspect the selected paper(s) and my existing Zotero tag vocabulary, then propose 2–5 consistent, high-signal tags per paper via an Approval Card (reusing existing tags wherever possible).",
      "en-GB":
        "/auto-tag Inspect the selected paper(s) and my existing Zotero tag vocabulary, then propose 2–5 consistent, high-signal tags per paper via an Approval Card (reusing existing tags wherever possible).",
      "zh-CN":
        "/auto-tag 请检查所选文献与我现有的 Zotero 标签体系，优先复用已有标签，为每篇文献提议 2–5 个精准一致的标签，并通过审批卡片供我确认。",
      "zh-HK":
        "/auto-tag 請檢查所選文獻與我現有的 Zotero 標籤體系，優先複用已有標籤，為每篇文獻提議 2–5 個精準一致的標籤，並透過審批卡片供我確認。",
      "ja-JP":
        "/auto-tag 選択した論文と既存の Zotero タグ一覧を確認し、既存タグを優先的に再利用しながら各論文に 2〜5 個の的確なタグを承認カードで提案してください。",
      "ko-KR":
        "/auto-tag 선택한 논문과 기존 Zotero 태그 목록을 확인한 뒤, 기존 태그를 최대한 재사용하여 논문당 2~5개의 일관된 핵심 태그를 승인 카드로 제안해 주세요.",
    },
  },
  {
    id: "builtin-action-sort-collections",
    kind: "prompt",
    skillId: "builtin-sort-collections",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Sort into collections",
      "en-GB": "Sort into collections",
      "zh-CN": "归类到分类文件夹",
      "zh-HK": "歸類至分類資料夾",
      "ja-JP": "コレクションに分類",
      "ko-KR": "컬렉션으로 자동 분류",
    },
    prompts: {
      "en-US":
        "/sort-collections Inspect my existing Zotero collection hierarchy and propose the best-fitting collection(s) for the selected paper(s) with concise rationale via an Approval Card.",
      "en-GB":
        "/sort-collections Inspect my existing Zotero collection hierarchy and propose the best-fitting collection(s) for the selected paper(s) with concise rationale via an Approval Card.",
      "zh-CN":
        "/sort-collections 请查看我现有的 Zotero 分类层级结构，为所选文献推荐最匹配的分类文件夹并附上简明理由，通过审批卡片供我确认。",
      "zh-HK":
        "/sort-collections 請查看我現有的 Zotero 分類層級結構，為所選文獻推薦最匹配的分類資料夾並附上簡明理由，透過審批卡片供我確認。",
      "ja-JP":
        "/sort-collections 既存の Zotero コレクション階層を確認し、選択した論文に最適なコレクション候補を簡潔な理由とともに承認カードで提案してください。",
      "ko-KR":
        "/sort-collections 기존 Zotero 컬렉션 계층을 확인하고, 선택한 논문에 가장 적합한 컬렉션을 간략한 근거와 함께 승인 카드로 제안해 주세요.",
    },
  },
  {
    id: "builtin-action-fix-metadata",
    kind: "prompt",
    skillId: "builtin-tidy-up",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Fix metadata",
      "en-GB": "Fix metadata",
      "zh-CN": "修复文献元数据",
      "zh-HK": "修復文獻中繼資料",
      "ja-JP": "メタデータを修正",
      "ko-KR": "메타데이터 수정",
    },
    prompts: {
      "en-US":
        "/tidy-up Audit the bibliographic metadata of the selected paper(s) (DOI, title casing, authors, venue, publication year, abstract, and preprint-to-published upgrades) against Crossref/OpenAlex and the PDF header, then propose verified metadata fixes via an Approval Card.",
      "en-GB":
        "/tidy-up Audit the bibliographic metadata of the selected paper(s) (DOI, title casing, authors, venue, publication year, abstract, and preprint-to-published upgrades) against Crossref/OpenAlex and the PDF header, then propose verified metadata fixes via an Approval Card.",
      "zh-CN":
        "/tidy-up 请核查所选文献的书目元数据（DOI、标题大小写、作者、期刊/会议、年份、摘要及预印本正式发表版本），结合 Crossref/OpenAlex 与 PDF 首页信息，通过审批卡片提议经过验证的修复项。",
      "zh-HK":
        "/tidy-up 請核查所選文獻的書目中繼資料（DOI、標題大小寫、作者、期刊/會議、年份、摘要及預印本正式發表版本），結合 Crossref/OpenAlex 與 PDF 首頁資訊，透過審批卡片提議經驗證的修復項目。",
      "ja-JP":
        "/tidy-up 選択した論文の書誌メタデータ（DOI・タイトル表記・著者・掲載誌/会議・年・抄録・プレプリントから正式出版への更新）を Crossref/OpenAlex と PDF 先頭ページで検証し、承認カードで修正案を提案してください。",
      "ko-KR":
        "/tidy-up 선택한 논문의 서지 메타데이터(DOI, 제목 표기, 저자, 학회/저널, 연도, 초록, 프리프린트의 정식 출판 버전)를 Crossref/OpenAlex 및 PDF 첫 페이지와 대조해 검증된 수정안을 승인 카드로 제안해 주세요.",
    },
  },
  {
    id: "builtin-action-lit-review",
    kind: "prompt",
    skillId: "builtin-lit-review",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Write a literature review",
      "en-GB": "Write a literature review",
      "zh-CN": "撰写文献综述",
      "zh-HK": "撰寫文獻綜述",
      "ja-JP": "文献レビューを作成",
      "ko-KR": "문헌 리뷰 작성",
    },
    prompts: {
      "en-US":
        "/lit-review Write a structured, thematic academic literature review grounded in the selected paper(s) and closely related works in my library, synthesizing themes, methods, consensus, contradictions, and open research gaps with clickable citations.",
      "en-GB":
        "/lit-review Write a structured, thematic academic literature review grounded in the selected paper(s) and closely related works in my library, synthesising themes, methods, consensus, contradictions, and open research gaps with clickable citations.",
      "zh-CN":
        "/lit-review 请围绕所选文献及库内相关研究撰写一份结构化的主题式文献综述，归纳研究脉络、方法范式、共识与分歧以及未解研究空白，并附可点击的文献引用。",
      "zh-HK":
        "/lit-review 請圍繞所選文獻及庫內相關研究撰寫一份結構化的主題式文獻綜述，歸納研究脈絡、方法範式、共識與分歧以及未解研究空白，並附可點擊的文獻引用。",
      "ja-JP":
        "/lit-review 選択した論文およびライブラリ内の関連研究に基づき、テーマ・手法・合意点・矛盾点・残された研究課題を統合した構造的な文献レビューを、クリック可能な引用付きで作成してください。",
      "ko-KR":
        "/lit-review 선택한 논문과 라이브러리 내 관련 연구를 바탕으로 주제별 흐름, 방법론, 합의점·모순점 및 미해결 연구 공백을 종합한 구조적 문헌 리뷰를 클릭 가능한 인용과 함께 작성해 주세요.",
    },
  },
  {
    id: "builtin-action-research-table",
    kind: "extraction_matrix",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Create a research table",
      "en-GB": "Create a research table",
      "zh-CN": "创建研究对比表",
      "zh-HK": "建立研究對比表",
      "ja-JP": "研究比較テーブルを作成",
      "ko-KR": "연구 비교표 만들기",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-citation-graph",
    kind: "citation_graph",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Open Citation Graph",
      "en-GB": "Open Citation Graph",
      "zh-CN": "打开引文与相关文献图谱",
      "zh-HK": "開啟引文與相關文獻圖譜",
      "ja-JP": "引用・関連論文グラフを開く",
      "ko-KR": "인용 및 관련 논문 그래프 열기",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-create-slides",
    kind: "slides_studio",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Create Presentation Slides",
      "en-GB": "Create Presentation Slides",
      "zh-CN": "生成演示幻灯片 (Slides Studio)",
      "zh-HK": "建立簡報投影片 (Slides Studio)",
      "ja-JP": "プレゼン資料を作成 (Slides Studio)",
      "ko-KR": "프레젠테이션 슬라이드 만들기",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-benchmark-explorer",
    kind: "benchmark_explorer",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Build SOTA Benchmark Explorer",
      "en-GB": "Build SOTA Benchmark Explorer",
      "zh-CN": "绘制 SOTA 与帕累托基准前沿",
      "zh-HK": "繪製 SOTA 與帕累托基準前沿",
      "ja-JP": "SOTA・パレートベンチマークを構築",
      "ko-KR": "SOTA 및 파레토 벤치마크 탐색기 열기",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-compare",
    kind: "prompt",
    skillId: "builtin-compare",
    selectionScope: "multi",
    sendImmediately: true,
    labels: {
      "en-US": "Compare selected papers",
      "en-GB": "Compare selected papers",
      "zh-CN": "对比所选论文",
      "zh-HK": "對比所選論文",
      "ja-JP": "選択した論文を比較",
      "ko-KR": "선택한 논문 비교",
    },
    prompts: {
      "en-US":
        "/compare Compare these selected papers across research questions, methodology, datasets/benchmarks, key quantitative results, and limitations with per-paper page citations.",
      "en-GB":
        "/compare Compare these selected papers across research questions, methodology, datasets/benchmarks, key quantitative results, and limitations with per-paper page citations.",
      "zh-CN":
        "/compare 请从研究问题、方法架构、数据集与基准、核心定量结果及局限性等方面全面对比所选论文，并附逐篇页码引用。",
      "zh-HK":
        "/compare 請從研究問題、方法架構、資料集與基準、核心定量結果及局限性等方面全面對比所選論文，並附逐篇頁碼引用。",
      "ja-JP":
        "/compare 選択した複数の論文を、研究課題・手法・データセット/ベンチマーク・主要な定量結果・限界点の観点から論文ごとのページ引用付きで比較してください。",
      "ko-KR":
        "/compare 선택한 논문들을 연구 질문, 방법론, 데이터셋/벤치마크, 핵심 정량 결과 및 한계점 기준으로 논문별 페이지 인용과 함께 비교해 주세요.",
    },
  },
  {
    id: "builtin-action-contradictions",
    kind: "contradiction_radar",
    selectionScope: "multi",
    sendImmediately: true,
    labels: {
      "en-US": "Find Consensus & Contradictions",
      "en-GB": "Find Consensus & Contradictions",
      "zh-CN": "查找共识与分歧",
      "zh-HK": "尋找共識與分歧",
      "ja-JP": "合意点と矛盾点を検出",
      "ko-KR": "합의점 및 모순점 찾기",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-paper-triage",
    kind: "paper_triage",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Triage Selected Papers",
      "en-GB": "Triage Selected Papers",
      "zh-CN": "批量整理所选文献",
      "zh-HK": "批次整理所選文獻",
      "ja-JP": "選択論文を一括トリアージ",
      "ko-KR": "선택한 논문 일괄 정리",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-highlights-outline",
    kind: "prompt",
    skillId: "builtin-highlights-outline",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Highlights to Research Outline",
      "en-GB": "Highlights to Research Outline",
      "zh-CN": "高亮批注生成研究大纲",
      "zh-HK": "高亮批註生成研究大綱",
      "ja-JP": "ハイライトから研究アウトラインを作成",
      "ko-KR": "하이라이트로 연구 개요 생성",
    },
    prompts: {
      "en-US":
        "/highlights-outline Cluster my saved Zotero PDF highlights, underlines, and margin comments from the selected paper(s) into a structured thematic research outline, flagging contradictions and preserving clickable zotero://open-pdf links.",
      "en-GB":
        "/highlights-outline Cluster my saved Zotero PDF highlights, underlines, and margin comments from the selected paper(s) into a structured thematic research outline, flagging contradictions and preserving clickable zotero://open-pdf links.",
      "zh-CN":
        "/highlights-outline 请将所选文献中我保存的 Zotero PDF 高亮、下划线和批注按研究主题聚类成结构化研究大纲，标注高亮之间的观点分歧，并保留可点击的 zotero://open-pdf 跳转链接。",
      "zh-HK":
        "/highlights-outline 請將所選文獻中我儲存的 Zotero PDF 高亮、底線與批註按研究主題聚類為結構化研究大綱，標註高亮之間的觀點分歧，並保留可點擊的 zotero://open-pdf 跳轉連結。",
      "ja-JP":
        "/highlights-outline 選択した論文に保存されている Zotero PDF のハイライト・下線・コメントをテーマ別の構造化研究アウトラインにまとめ、ハイライト間の矛盾点を指摘し、クリック可能な zotero://open-pdf リンクを保持してください。",
      "ko-KR":
        "/highlights-outline 선택한 논문에 저장된 Zotero PDF 하이라이트·밑줄·메모를 주제별 구조화 연구 개요로 정리하고, 하이라이트 간 모순점을 표시하며 클릭 가능한 zotero://open-pdf 링크를 유지해 주세요.",
    },
  },
  {
    id: "builtin-action-audit-numbers",
    kind: "audit_numbers",
    selectionScope: "single",
    sendImmediately: true,
    labels: {
      "en-US": "Audit Paper Math & Tables",
      "en-GB": "Audit Paper Math & Tables",
      "zh-CN": "核查论文数学与表格数据",
      "zh-HK": "核查論文數學與表格數據",
      "ja-JP": "論文の数式・表データを監査",
      "ko-KR": "논문 수식·표 수치 감사",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-toy-repro",
    kind: "toy_repro",
    selectionScope: "single",
    sendImmediately: true,
    labels: {
      "en-US": "Toy Reproduction Lab (.ipynb)",
      "en-GB": "Toy Reproduction Lab (.ipynb)",
      "zh-CN": "一键生成复现实验 (.ipynb)",
      "zh-HK": "一鍵生成複現實驗 (.ipynb)",
      "ja-JP": "トイ再現ラボ (.ipynb) を生成",
      "ko-KR": "토이 재현 실습 (.ipynb) 생성",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-code-bridge",
    kind: "code_bridge",
    selectionScope: "single",
    sendImmediately: true,
    labels: {
      "en-US": "Explore Official Code Repo",
      "en-GB": "Explore Official Code Repo",
      "zh-CN": "探索官方代码仓库 (/code-bridge)",
      "zh-HK": "探索官方程式碼倉庫 (/code-bridge)",
      "ja-JP": "公式コードリポジトリを解析",
      "ko-KR": "공식 코드 저장소 탐색 (/code-bridge)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-deep-research",
    kind: "deep_research",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Run Deep Research (/deep-research)",
      "en-GB": "Run Deep Research (/deep-research)",
      "zh-CN": "启动深度调研 (/deep-research)",
      "zh-HK": "啟動深度調研 (/deep-research)",
      "ja-JP": "ディープリサーチを実行 (/deep-research)",
      "ko-KR": "딥 리서치 실행 (/deep-research)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-paper-diff",
    kind: "paper_diff",
    selectionScope: "multi",
    sendImmediately: true,
    labels: {
      "en-US": "Diff Papers (What's New?)",
      "en-GB": "Diff Papers (What's New?)",
      "zh-CN": "论文差异对比：新在哪里？(/diff)",
      "zh-HK": "論文差異對比：新在哪裡？(/diff)",
      "ja-JP": "論文差分を比較：何が新しい？(/diff)",
      "ko-KR": "논문 차이점 비교: 무엇이 새로운가? (/diff)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-research-gaps",
    kind: "research_gaps",
    selectionScope: "multi",
    sendImmediately: true,
    labels: {
      "en-US": "Find Open Research Gaps (/research-gaps)",
      "en-GB": "Find Open Research Gaps (/research-gaps)",
      "zh-CN": "挖掘开放研究空白 (/research-gaps)",
      "zh-HK": "發掘開放研究空白 (/research-gaps)",
      "ja-JP": "未解決の研究ギャップを探索 (/research-gaps)",
      "ko-KR": "열린 연구 격차 탐색 (/research-gaps)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-upgrade-preprints",
    kind: "upgrade_preprints",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Check Published Venues for Preprints",
      "en-GB": "Check Published Venues for Preprints",
      "zh-CN": "检测预印本已发表版本 (/upgrade-preprints)",
      "zh-HK": "檢測預印本已發表版本 (/upgrade-preprints)",
      "ja-JP": "プレプリントの出版先を検出 (/upgrade-preprints)",
      "ko-KR": "프리프린트 정식 출판 버전 확인 (/upgrade-preprints)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-reading-queue",
    kind: "reading_queue",
    selectionScope: "any",
    sendImmediately: true,
    labels: {
      "en-US": "Prioritize Reading Queue (/reading-queue)",
      "en-GB": "Prioritize Reading Queue (/reading-queue)",
      "zh-CN": "智能阅读队列排序 (/reading-queue)",
      "zh-HK": "智能閱讀佇列排序 (/reading-queue)",
      "ja-JP": "スマート読書キューを作成 (/reading-queue)",
      "ko-KR": "스마트 읽기 대기열 우선순위 (/reading-queue)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-guided-read",
    kind: "guided_read",
    selectionScope: "single",
    sendImmediately: true,
    labels: {
      "en-US": "Guided Paper Skim (/guide-read)",
      "en-GB": "Guided Paper Skim (/guide-read)",
      "zh-CN": "论文引导式速读与高亮 (/guide-read)",
      "zh-HK": "論文引導式速讀與高亮 (/guide-read)",
      "ja-JP": "ガイド付き論文スキム (/guide-read)",
      "ko-KR": "가이드 논문 스킴 및 하이라이트 (/guide-read)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
  {
    id: "builtin-action-reading-path",
    kind: "reading_path",
    selectionScope: "single",
    sendImmediately: true,
    labels: {
      "en-US": "Prerequisite Reading Path (/reading-path)",
      "en-GB": "Prerequisite Reading Path (/reading-path)",
      "zh-CN": "前置知识阅读路径 (/reading-path)",
      "zh-HK": "前置知識閱讀路徑 (/reading-path)",
      "ja-JP": "前提知識リーディングパス (/reading-path)",
      "ko-KR": "선수 지식 읽기 경로 (/reading-path)",
    },
    prompts: {
      "en-US": "",
      "en-GB": "",
      "zh-CN": "",
      "zh-HK": "",
      "ja-JP": "",
      "ko-KR": "",
    },
  },
];

export function getDefaultLibraryActions(locale: ResolvedUiLocale = "en-US"): LibraryContextAction[] {
  return BUILTIN_ACTION_SPECS.map((spec) => ({
    id: spec.id,
    label: spec.labels[locale] ?? spec.labels["en-US"],
    kind: spec.kind,
    prompt: spec.prompts[locale] ?? spec.prompts["en-US"],
    ...(spec.skillId ? { skillId: spec.skillId } : {}),
    selectionScope: spec.selectionScope,
    sendImmediately: spec.sendImmediately,
    enabled: true,
    source: "builtin",
  }));
}

export function sanitizeLibraryAction(raw: unknown, index = 0): LibraryContextAction | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const label =
    typeof obj.label === "string"
      ? obj.label.trim().replace(/\s+/g, " ").slice(0, MAX_LIBRARY_ACTION_LABEL_CHARS)
      : "";
  if (!label) {
    return null;
  }
  const kind: LibraryActionKind = VALID_KINDS.has(obj.kind as LibraryActionKind)
    ? (obj.kind as LibraryActionKind)
    : "prompt";
  const prompt =
    kind === "extraction_matrix" ||
    kind === "citation_graph" ||
    kind === "contradiction_radar" ||
    kind === "paper_triage" ||
    kind === "slides_studio" ||
    kind === "benchmark_explorer" ||
    kind === "audit_numbers" ||
    kind === "toy_repro" ||
    kind === "code_bridge" ||
    kind === "deep_research" ||
    kind === "paper_diff" ||
    kind === "research_gaps" ||
    kind === "upgrade_preprints" ||
    kind === "reading_queue" ||
    kind === "guided_read" ||
    kind === "reading_path" ||
    kind === "controlled_auto_tag"
      ? ""
      : typeof obj.prompt === "string"
        ? obj.prompt.trim().slice(0, MAX_LIBRARY_ACTION_PROMPT_CHARS)
        : "";
  if (kind === "prompt" && !prompt) {
    return null;
  }
  const selectionScope: LibraryActionSelectionScope = VALID_SCOPES.has(
    obj.selectionScope as LibraryActionSelectionScope,
  )
    ? (obj.selectionScope as LibraryActionSelectionScope)
    : "any";
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? obj.id.trim().slice(0, 80)
      : `library-action-${index + 1}`;
  const skillId =
    kind === "prompt" && typeof obj.skillId === "string" && obj.skillId.trim()
      ? obj.skillId.trim().slice(0, 80)
      : undefined;
  const source: "builtin" | "user" = obj.source === "builtin" ? "builtin" : "user";

  return {
    id,
    label,
    kind,
    prompt,
    ...(skillId ? { skillId } : {}),
    selectionScope,
    sendImmediately: obj.sendImmediately !== false,
    enabled: obj.enabled !== false,
    source,
  };
}

export function sanitizeLibraryActions(raw: unknown): LibraryContextAction[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seenIds = new Set<string>();
  const out: LibraryContextAction[] = [];
  for (let i = 0; i < raw.length && out.length < MAX_LIBRARY_ACTIONS; i += 1) {
    const clean = sanitizeLibraryAction(raw[i], i);
    if (!clean) continue;
    let uniqueId = clean.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${clean.id}-${suffix}`;
      suffix += 1;
    }
    seenIds.add(uniqueId);
    out.push(uniqueId === clean.id ? clean : { ...clean, id: uniqueId });
  }
  return out;
}

export function sanitizeLibraryActionsConfig(raw: unknown): LibraryContextActionsConfig {
  if (!raw) {
    return { customized: false, actions: [] };
  }
  if (Array.isArray(raw)) {
    const actions = sanitizeLibraryActions(raw);
    return { customized: actions.length > 0, actions };
  }
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const customized = Boolean(obj.customized);
    if (!customized) {
      return { customized: false, actions: [] };
    }
    return {
      customized: true,
      actions: sanitizeLibraryActions(obj.actions),
    };
  }
  return { customized: false, actions: [] };
}

export function parseLibraryActionsPref(raw: string | undefined | null): LibraryContextActionsConfig {
  if (!raw || typeof raw !== "string" || !raw.trim()) {
    return { customized: false, actions: [] };
  }
  try {
    return sanitizeLibraryActionsConfig(JSON.parse(raw));
  } catch {
    return { customized: false, actions: [] };
  }
}

export function serializeLibraryActionsPref(config: LibraryContextActionsConfig): string {
  const clean = sanitizeLibraryActionsConfig(config);
  if (!clean.customized) {
    return "";
  }
  return JSON.stringify({
    version: 1,
    customized: true,
    actions: clean.actions,
  });
}

export function resolveEffectiveLibraryActions(
  config: LibraryContextActionsConfig | undefined | null,
  locale: ResolvedUiLocale = "en-US",
): LibraryContextAction[] {
  if (config?.customized) {
    return sanitizeLibraryActions(config.actions);
  }
  return getDefaultLibraryActions(locale);
}

export function isLibraryActionVisibleForSelection(
  action: Pick<LibraryContextAction, "enabled" | "selectionScope">,
  selectedCount: number,
): boolean {
  if (!action.enabled || selectedCount <= 0) {
    return false;
  }
  if (action.selectionScope === "single") {
    return selectedCount === 1;
  }
  if (action.selectionScope === "multi") {
    return selectedCount >= 2;
  }
  return true;
}

export interface LibraryActionPromptTemplateContext {
  title?: string;
  authors?: string;
  year?: string;
  count: number;
}

/**
 * Expands optional `{{title}}`, `{{authors}}`, `{{year}}`, and `{{count}}` placeholders
 * in user-defined or built-in action prompts while leaving plain prose untouched.
 */
export function renderLibraryActionPrompt(
  template: string,
  context: LibraryActionPromptTemplateContext,
): string {
  const cleanTemplate = template.trim();
  if (!cleanTemplate) return "";
  const title = context.title?.trim() || (context.count > 1 ? `${context.count} selected papers` : "this paper");
  const authors = context.authors?.trim() || "the authors";
  const year = context.year?.trim() || "";
  return cleanTemplate
    .replace(/\{\{\s*title\s*\}\}/gi, title)
    .replace(/\{\{\s*authors\s*\}\}/gi, authors)
    .replace(/\{\{\s*year\s*\}\}/gi, year)
    .replace(/\{\{\s*count\s*\}\}/gi, String(Math.max(1, context.count)));
}
