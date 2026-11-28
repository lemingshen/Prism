/**
 * Pure TypeScript Customizable Empty-State Starter Prompts engine (Epic 13: FR-13.4).
 * Localized default starters for all 6 supported Prism display locales.
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import type { ResolvedUiLocale } from "./i18n";
import type { StarterPromptItem } from "./types";

export const MAX_STARTER_PROMPTS = 12;
export const MAX_STARTER_TITLE_CHARS = 80;
export const MAX_STARTER_PROMPT_CHARS = 600;

export const DEFAULT_STARTER_PROMPTS_EN: StarterPromptItem[] = [
  {
    id: "default-summarize",
    title: "Summarize key contributions",
    prompt:
      "/summarize Summarize the core research question, methodology, and main findings of this paper with page citations.",
    skillId: "builtin-summarize",
  },
  {
    id: "default-critique",
    title: "Critique methods & limitations",
    prompt:
      "/peer-review Critically evaluate the methodology, assumptions, experimental controls, and limitations of this study.",
    skillId: "builtin-peer-review",
  },
  {
    id: "default-results",
    title: "Extract results & metrics",
    prompt:
      "Extract all key quantitative results, baselines, datasets, and ablation metrics reported in this paper.",
  },
  {
    id: "default-explain",
    title: "Explain current page",
    prompt:
      "/explain Explain the key concepts, figures, or equations on the page I am currently reading.",
    skillId: "builtin-explain",
  },
];

export const DEFAULT_STARTER_PROMPTS_EN_GB: StarterPromptItem[] = [
  {
    id: "default-summarize",
    title: "Summarise key contributions",
    prompt:
      "/summarize Summarise the core research question, methodology, and main findings of this paper with page citations.",
    skillId: "builtin-summarize",
  },
  ...DEFAULT_STARTER_PROMPTS_EN.slice(1),
];

export const DEFAULT_STARTER_PROMPTS_ZH: StarterPromptItem[] = [
  {
    id: "default-summarize",
    title: "总结核心贡献与结论",
    prompt:
      "/summarize 请总结这篇文献的核心研究问题、方法设计与主要实验结论，并附页码引用。",
    skillId: "builtin-summarize",
  },
  {
    id: "default-critique",
    title: "评估方法局限与不足",
    prompt:
      "/peer-review 请批判性评估这篇论文的方法假设、实验对照设置及主要局限性。",
    skillId: "builtin-peer-review",
  },
  {
    id: "default-results",
    title: "提取定量指标与实验结果",
    prompt: "提取这篇文献中报告的关键定量结果、对比基线、数据集与消融实验数据。",
  },
  {
    id: "default-explain",
    title: "精讲当前阅读页",
    prompt: "/explain 请结合上下文详细解释我当前阅读页面中的核心概念、图表或数学公式。",
    skillId: "builtin-explain",
  },
];

export const DEFAULT_STARTER_PROMPTS_ZH_HK: StarterPromptItem[] = [
  {
    id: "default-summarize",
    title: "總結核心貢獻與結論",
    prompt:
      "/summarize 請總結這篇文獻的核心研究問題、方法設計與主要實驗結論，並附頁碼引用。",
    skillId: "builtin-summarize",
  },
  {
    id: "default-critique",
    title: "評估方法局限與不足",
    prompt:
      "/peer-review 請批判性評估這篇論文的方法假設、實驗對照設置及主要局限性。",
    skillId: "builtin-peer-review",
  },
  {
    id: "default-results",
    title: "擷取定量指標與實驗結果",
    prompt: "擷取這篇文獻中報告的關鍵定量結果、對比基線、資料集與消融實驗數據。",
  },
  {
    id: "default-explain",
    title: "精講目前閱讀頁",
    prompt: "/explain 請結合上下文詳細解釋我目前閱讀頁面中的核心概念、圖表或數學公式。",
    skillId: "builtin-explain",
  },
];

export const DEFAULT_STARTER_PROMPTS_JA: StarterPromptItem[] = [
  {
    id: "default-summarize",
    title: "主要な貢献と結論を要約",
    prompt:
      "/summarize この論文の核心となる研究課題・手法・主な実験結果をページ引用付きで要約してください。",
    skillId: "builtin-summarize",
  },
  {
    id: "default-critique",
    title: "手法と限界を批判的に評価",
    prompt:
      "/peer-review この研究の方法論・前提仮定・実験統制・主な限界点を批判的に評価してください。",
    skillId: "builtin-peer-review",
  },
  {
    id: "default-results",
    title: "定量結果と評価指標を抽出",
    prompt:
      "この論文で報告されている主要な定量結果・ベースライン・データセット・アブレーション結果を抽出してください。",
  },
  {
    id: "default-explain",
    title: "現在のページを解説",
    prompt:
      "/explain 今読んでいるページにある重要な概念・図表・数式を文脈に沿って分かりやすく解説してください。",
    skillId: "builtin-explain",
  },
];

export const DEFAULT_STARTER_PROMPTS_KO: StarterPromptItem[] = [
  {
    id: "default-summarize",
    title: "핵심 기여 및 결론 요약",
    prompt:
      "/summarize 이 논문의 핵심 연구 질문, 방법론 및 주요 실험 결과를 페이지 인용과 함께 요약해 주세요.",
    skillId: "builtin-summarize",
  },
  {
    id: "default-critique",
    title: "방법론 및 한계점 비평",
    prompt:
      "/peer-review 이 연구의 방법론, 가정, 실험 대조군 설계 및 주요 한계점을 비판적으로 평가해 주세요.",
    skillId: "builtin-peer-review",
  },
  {
    id: "default-results",
    title: "정량적 결과 및 지표 추출",
    prompt:
      "이 논문에서 보고된 핵심 정량 결과, 베이스라인, 데이터셋 및 어블레이션 지표를 모두 추출해 주세요.",
  },
  {
    id: "default-explain",
    title: "현재 페이지 상세 설명",
    prompt:
      "/explain 지금 읽고 있는 페이지의 핵심 개념, 그림, 표 또는 수식을 맥락에 맞게 자세히 설명해 주세요.",
    skillId: "builtin-explain",
  },
];

export const DEFAULT_SYNTHESIS_STARTERS_EN: StarterPromptItem[] = [
  {
    id: "synth-compare",
    title: "Compare methodologies & limitations",
    prompt:
      "/compare Compare the methodologies, experimental setups, and key limitations across these papers with per-paper citations.",
    skillId: "builtin-compare",
  },
  {
    id: "synth-consensus",
    title: "Find consensus vs. contradictions",
    prompt:
      "Where do the papers in this scope agree, and where do their results or assumptions contradict each other? Cite exact passages.",
  },
  {
    id: "synth-findings",
    title: "Synthesize key findings",
    prompt:
      "/lit-review Synthesize the main empirical findings and open research gaps across these papers with clickable per-paper citations.",
    skillId: "builtin-lit-review",
  },
  {
    id: "synth-verify",
    title: "Verify claim against library",
    prompt:
      "Does my library support or contradict the main claim of the current paper? Provide cited evidence from each relevant paper.",
  },
];

export const DEFAULT_SYNTHESIS_STARTERS_EN_GB: StarterPromptItem[] = [
  ...DEFAULT_SYNTHESIS_STARTERS_EN.slice(0, 2),
  {
    id: "synth-findings",
    title: "Synthesise key findings",
    prompt:
      "/lit-review Synthesise the main empirical findings and open research gaps across these papers with clickable per-paper citations.",
    skillId: "builtin-lit-review",
  },
  DEFAULT_SYNTHESIS_STARTERS_EN[3]!,
];

export const DEFAULT_SYNTHESIS_STARTERS_ZH: StarterPromptItem[] = [
  {
    id: "synth-compare",
    title: "对比各篇方法与局限",
    prompt:
      "/compare 请对比这些文献的研究方法、实验设置与主要局限性，并附逐篇页码引用。",
    skillId: "builtin-compare",
  },
  {
    id: "synth-consensus",
    title: "梳理共识与分歧",
    prompt: "这些文献在哪些结论上达成共识，在哪些结果或假设上存在分歧？请引用具体段落。",
  },
  {
    id: "synth-findings",
    title: "综合主要发现与研究空白",
    prompt:
      "/lit-review 请综合这些文献的核心实证发现与尚未解决的研究空白，并附可点击的逐篇引用。",
    skillId: "builtin-lit-review",
  },
  {
    id: "synth-verify",
    title: "对照文献库核查论点",
    prompt: "我的文献库是否支持或反驳当前论文的主要论点？请给出相关文献的引用证据。",
  },
];

export const DEFAULT_SYNTHESIS_STARTERS_ZH_HK: StarterPromptItem[] = [
  {
    id: "synth-compare",
    title: "對比各篇方法與局限",
    prompt:
      "/compare 請對比這些文獻的研究方法、實驗設置與主要局限性，並附逐篇頁碼引用。",
    skillId: "builtin-compare",
  },
  {
    id: "synth-consensus",
    title: "梳理共識與分歧",
    prompt: "這些文獻在哪些結論上達成共識，在哪些結果或假設上存在分歧？請引用具體段落。",
  },
  {
    id: "synth-findings",
    title: "綜合主要發現與研究空白",
    prompt:
      "/lit-review 請綜合這些文獻的核心實證發現與尚未解決的研究空白，並附可點擊的逐篇引用。",
    skillId: "builtin-lit-review",
  },
  {
    id: "synth-verify",
    title: "對照文獻庫核實論點",
    prompt: "我的文獻庫是否支持或反駁目前論文的主要論點？請提供相關文獻的引用證據。",
  },
];

export const DEFAULT_SYNTHESIS_STARTERS_JA: StarterPromptItem[] = [
  {
    id: "synth-compare",
    title: "各論文の手法と限界を比較",
    prompt:
      "/compare これらの論文の研究手法・実験設定・主な限界点を論文ごとのページ引用付きで比較してください。",
    skillId: "builtin-compare",
  },
  {
    id: "synth-consensus",
    title: "合意点と矛盾点を整理",
    prompt:
      "対象範囲の論文間で一致している知見と、結果や前提が矛盾している箇所を具体的な引用付きで整理してください。",
  },
  {
    id: "synth-findings",
    title: "主要な知見と研究課題を統合",
    prompt:
      "/lit-review これらの論文の主要な実証的知見と残された研究ギャップを、論文別の引用リンク付きで統合してください。",
    skillId: "builtin-lit-review",
  },
  {
    id: "synth-verify",
    title: "ライブラリ全体で主張を検証",
    prompt:
      "私の Zotero ライブラリは現在の論文の主要な主張を支持していますか、それとも反証していますか？関連論文の根拠を示してください。",
  },
];

export const DEFAULT_SYNTHESIS_STARTERS_KO: StarterPromptItem[] = [
  {
    id: "synth-compare",
    title: "논문별 방법론과 한계 비교",
    prompt:
      "/compare 이 논문들의 연구 방법론, 실험 설정 및 주요 한계점을 논문별 페이지 인용과 함께 비교해 주세요.",
    skillId: "builtin-compare",
  },
  {
    id: "synth-consensus",
    title: "합의점과 상반된 결과 파악",
    prompt:
      "이 범위의 논문들이 어떤 결론에서 일치하며, 어떤 결과나 가정에서 서로 상충하는지 정확한 구절 인용과 함께 정리해 주세요.",
  },
  {
    id: "synth-findings",
    title: "핵심 발견 및 연구 공백 종합",
    prompt:
      "/lit-review 이 논문들의 주요 실증적 발견과 미해결 연구 공백을 논문별 클릭 가능한 인용과 함께 종합해 주세요.",
    skillId: "builtin-lit-review",
  },
  {
    id: "synth-verify",
    title: "내 라이브러리 기준으로 주장 검증",
    prompt:
      "내 Zotero 라이브러리가 현재 논문의 핵심 주장을 지지하나요, 반박하나요? 관련 논문의 인용 근거를 제시해 주세요.",
  },
];

const PAPER_STARTERS_BY_LOCALE: Record<ResolvedUiLocale, StarterPromptItem[]> = {
  "en-US": DEFAULT_STARTER_PROMPTS_EN,
  "en-GB": DEFAULT_STARTER_PROMPTS_EN_GB,
  "zh-CN": DEFAULT_STARTER_PROMPTS_ZH,
  "zh-HK": DEFAULT_STARTER_PROMPTS_ZH_HK,
  "ja-JP": DEFAULT_STARTER_PROMPTS_JA,
  "ko-KR": DEFAULT_STARTER_PROMPTS_KO,
};

const SYNTHESIS_STARTERS_BY_LOCALE: Record<ResolvedUiLocale, StarterPromptItem[]> = {
  "en-US": DEFAULT_SYNTHESIS_STARTERS_EN,
  "en-GB": DEFAULT_SYNTHESIS_STARTERS_EN_GB,
  "zh-CN": DEFAULT_SYNTHESIS_STARTERS_ZH,
  "zh-HK": DEFAULT_SYNTHESIS_STARTERS_ZH_HK,
  "ja-JP": DEFAULT_SYNTHESIS_STARTERS_JA,
  "ko-KR": DEFAULT_SYNTHESIS_STARTERS_KO,
};

export function getDefaultPaperStarters(locale: ResolvedUiLocale): StarterPromptItem[] {
  const list = PAPER_STARTERS_BY_LOCALE[locale] ?? DEFAULT_STARTER_PROMPTS_EN;
  return list.map((item) => ({ ...item }));
}

export function getDefaultSynthesisStarters(locale: ResolvedUiLocale): StarterPromptItem[] {
  const list = SYNTHESIS_STARTERS_BY_LOCALE[locale] ?? DEFAULT_SYNTHESIS_STARTERS_EN;
  return list.map((item) => ({ ...item }));
}

export function sanitizeStarterPrompts(raw: unknown): StarterPromptItem[] {
  if (!Array.isArray(raw)) return [];
  const out: StarterPromptItem[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.length && out.length < MAX_STARTER_PROMPTS; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const title =
      typeof obj.title === "string"
        ? obj.title.replace(/\s+/g, " ").trim().slice(0, MAX_STARTER_TITLE_CHARS)
        : "";
    const prompt =
      typeof obj.prompt === "string"
        ? obj.prompt.replace(/\r\n?/g, "\n").trim().slice(0, MAX_STARTER_PROMPT_CHARS)
        : "";
    if (!title || !prompt) continue;

    let id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `starter-${i + 1}`;
    while (seenIds.has(id)) {
      id = `${id}-${out.length + 1}`;
    }
    seenIds.add(id);

    out.push({
      id,
      title,
      prompt,
      skillId:
        typeof obj.skillId === "string" && obj.skillId.trim() ? obj.skillId.trim() : undefined,
    });
  }

  return out;
}

export function parseStarterPromptsPref(rawJson: string | undefined | null): StarterPromptItem[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    return sanitizeStarterPrompts(JSON.parse(rawJson));
  } catch {
    return [];
  }
}

export function resolveEffectivePaperStarters(
  customPrompts: StarterPromptItem[],
  locale: ResolvedUiLocale,
): StarterPromptItem[] {
  return customPrompts.length > 0 ? customPrompts : getDefaultPaperStarters(locale);
}
