/**
 * Pure TypeScript Interactive Agent Clarification Questions engine.
 * Normalizes LLM `ask_user_questions` tool arguments, validates user selections,
 * and formats structured ToolResult payloads for seamless mid-turn continuation.
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import type {
  ClarificationAnswer,
  ClarificationOption,
  ClarificationQuestion,
  ClarificationRequest,
} from "./types";

const MAX_QUESTIONS = 6;
const MAX_OPTIONS_PER_QUESTION = 8;

const RECOMMENDED_PREFIX_RE = /^\s*(?:\(recommended\)|\[recommended\]|recommended:)\s*/i;
const RECOMMENDED_SUFFIX_RE = /\s*(?:\(recommended\)|\[recommended\]|—\s*recommended)\s*$/i;
const REDUNDANT_OTHER_LABEL_RE = /^(?:other|something else|custom|其他|其它|その他|기타)(?:\s*\.{1,3}|\s*…|\s*\(.*\))?$/i;

function cleanOptionLabel(raw: string): { label: string; recommended: boolean } {
  const trimmed = raw.trim();
  const hasPrefix = RECOMMENDED_PREFIX_RE.test(trimmed);
  const hasSuffix = RECOMMENDED_SUFFIX_RE.test(trimmed);
  const cleaned = trimmed
    .replace(RECOMMENDED_PREFIX_RE, "")
    .replace(RECOMMENDED_SUFFIX_RE, "")
    .trim();
  return {
    label: cleaned || trimmed,
    recommended: hasPrefix || hasSuffix,
  };
}

function normalizeHeader(rawHeader: unknown, questionText: string, index: number): string {
  if (typeof rawHeader === "string" && rawHeader.trim()) {
    return rawHeader.trim().slice(0, 28);
  }
  const compact = questionText
    .replace(/[?!？。.,:;()[\]{}"'`]+/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join(" ");
  if (compact.length >= 2 && compact.length <= 24) {
    return compact;
  }
  return `Q${index + 1}`;
}

export type ParsedClarificationArgs =
  | {
      ok: true;
      title: string;
      questions: ClarificationQuestion[];
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Defensively parses `ask_user_questions` tool arguments from any LLM provider
 * (Claude, OpenAI, Gemini, DeepSeek, Ollama) into normalized `ClarificationQuestion[]`.
 */
export function parseClarificationToolArgs(
  rawArgs: Record<string, unknown>,
): ParsedClarificationArgs {
  const rawList = Array.isArray(rawArgs.questions) ? rawArgs.questions : [];
  if (rawList.length === 0) {
    return {
      ok: false,
      error: "ask_user_questions requires a non-empty `questions` array (1 to 6 questions).",
    };
  }

  const questions: ClarificationQuestion[] = [];
  for (let qIdx = 0; qIdx < Math.min(rawList.length, MAX_QUESTIONS); qIdx += 1) {
    const rawQ = rawList[qIdx];
    if (!rawQ || typeof rawQ !== "object") continue;
    const qObj = rawQ as Record<string, unknown>;
    const rawText =
      typeof qObj.question === "string"
        ? qObj.question
        : typeof qObj.prompt === "string"
          ? qObj.prompt
          : typeof qObj.text === "string"
            ? qObj.text
            : "";
    const questionText = rawText.trim();
    if (!questionText) continue;

    const multiSelect = Boolean(
      qObj.multiSelect === true ||
        qObj.is_multi_select === true ||
        qObj.multi_select === true,
    );
    const allowOther =
      qObj.allowOther === false || qObj.allow_other === false ? false : true;

    const rawOptions = Array.isArray(qObj.options) ? qObj.options : [];
    const options: ClarificationOption[] = [];
    const seenLabels = new Set<string>();

    for (let oIdx = 0; oIdx < rawOptions.length && options.length < MAX_OPTIONS_PER_QUESTION; oIdx += 1) {
      const rawOpt = rawOptions[oIdx];
      let rawLabel = "";
      let description: string | undefined;
      let explicitRecommended = false;

      if (typeof rawOpt === "string") {
        rawLabel = rawOpt;
      } else if (rawOpt && typeof rawOpt === "object") {
        const oObj = rawOpt as Record<string, unknown>;
        rawLabel =
          typeof oObj.label === "string"
            ? oObj.label
            : typeof oObj.title === "string"
              ? oObj.title
              : typeof oObj.text === "string"
                ? oObj.text
                : "";
        if (typeof oObj.description === "string" && oObj.description.trim()) {
          description = oObj.description.trim().slice(0, 180);
        }
        explicitRecommended = Boolean(oObj.recommended === true);
      }

      if (!rawLabel.trim()) continue;
      const { label, recommended: parsedRec } = cleanOptionLabel(rawLabel);
      if (!label) continue;
      if (allowOther && REDUNDANT_OTHER_LABEL_RE.test(label)) {
        continue;
      }
      const dedupeKey = label.toLowerCase();
      if (seenLabels.has(dedupeKey)) continue;
      seenLabels.add(dedupeKey);

      options.push({
        id: `q${questions.length + 1}-opt${options.length + 1}`,
        label: label.slice(0, 120),
        ...(description ? { description } : {}),
        ...(explicitRecommended || parsedRec ? { recommended: true } : {}),
      });
    }

    if (options.length < 2) {
      return {
        ok: false,
        error: `Question "${questionText.slice(0, 60)}" must include at least 2 distinct choices in \`options\`.`,
      };
    }

    // Keep at most one recommended badge on single-select questions
    if (!multiSelect) {
      let sawRecommended = false;
      for (const opt of options) {
        if (opt.recommended) {
          if (sawRecommended) {
            delete opt.recommended;
          } else {
            sawRecommended = true;
          }
        }
      }
    }

    questions.push({
      id: typeof qObj.id === "string" && qObj.id.trim() ? qObj.id.trim() : `q${questions.length + 1}`,
      header: normalizeHeader(qObj.header, questionText, questions.length),
      question: questionText.slice(0, 320),
      options,
      multiSelect,
      allowOther,
    });
  }

  if (questions.length === 0) {
    return {
      ok: false,
      error: "ask_user_questions received no valid questions.",
    };
  }

  const rawTitle = typeof rawArgs.title === "string" ? rawArgs.title.trim() : "";
  return {
    ok: true,
    title: rawTitle ? rawTitle.slice(0, 100) : "",
    questions,
  };
}

/**
 * Validates and normalizes submitted user answers against the original `ClarificationRequest`.
 */
export function normalizeClarificationAnswers(
  request: Pick<ClarificationRequest, "questions">,
  rawAnswers: ClarificationAnswer[],
): {
  answers: ClarificationAnswer[];
  answeredCount: number;
  allAnswered: boolean;
  unansweredIds: string[];
} {
  const byId = new Map<string, ClarificationAnswer>();
  for (const ans of rawAnswers) {
    if (ans && typeof ans.questionId === "string") {
      byId.set(ans.questionId, ans);
    }
  }

  const normalized: ClarificationAnswer[] = [];
  const unansweredIds: string[] = [];

  for (const q of request.questions) {
    const raw = byId.get(q.id);
    const validOptionSet = new Set(q.options.map((o) => o.label));
    const selectedLabels: string[] = [];
    const seen = new Set<string>();
    for (const lbl of raw?.selectedLabels ?? []) {
      const trimmed = String(lbl ?? "").trim();
      if (!trimmed || seen.has(trimmed) || !validOptionSet.has(trimmed)) continue;
      seen.add(trimmed);
      selectedLabels.push(trimmed);
      if (!q.multiSelect) break;
    }

    const otherText =
      q.allowOther !== false && typeof raw?.otherText === "string" && raw.otherText.trim()
        ? raw.otherText.trim().slice(0, 1000)
        : undefined;

    // On single-select, custom "Other" text supersedes a preset label if both somehow passed
    const finalSelected = !q.multiSelect && otherText ? [] : selectedLabels;

    const isAnswered = finalSelected.length > 0 || Boolean(otherText);
    if (!isAnswered) {
      unansweredIds.push(q.id);
    }
    normalized.push({
      questionId: q.id,
      selectedLabels: finalSelected,
      ...(otherText ? { otherText } : {}),
    });
  }

  const answeredCount = request.questions.length - unansweredIds.length;
  return {
    answers: normalized,
    answeredCount,
    allAnswered: unansweredIds.length === 0,
    unansweredIds,
  };
}

/**
 * Formats the resolved clarification result as clean JSON returned directly to the LLM tool call.
 */
export function formatClarificationToolResult(
  request: Pick<ClarificationRequest, "id" | "title" | "questions">,
  resolution: {
    status: "answered" | "skipped" | "cancelled";
    answers?: ClarificationAnswer[];
  },
): string {
  if (resolution.status === "skipped") {
    return JSON.stringify({
      status: "skipped",
      note: "The user skipped the clarification questions. Proceed using your recommended defaults and clearly state the assumptions you chose.",
    });
  }
  if (resolution.status === "cancelled") {
    return JSON.stringify({
      status: "cancelled",
      note: "The clarification prompt was cancelled before the user answered.",
    });
  }

  const { answers } = normalizeClarificationAnswers(request, resolution.answers ?? []);
  const byId = new Map(answers.map((a) => [a.questionId, a]));

  const formattedAnswers = request.questions.map((q) => {
    const ans = byId.get(q.id);
    const chosen: string[] = [...(ans?.selectedLabels ?? [])];
    if (ans?.otherText) {
      chosen.push(ans.otherText);
    }
    return {
      questionId: q.id,
      header: q.header,
      question: q.question,
      selected: q.multiSelect ? chosen : (chosen[0] ?? null),
      ...(ans?.otherText ? { customAnswer: ans.otherText } : {}),
    };
  });

  return JSON.stringify({
    status: "answered",
    answers: formattedAnswers,
    instruction:
      "The user has confirmed their preferences above. Proceed immediately to fulfill their request without repeating these questions.",
  });
}

/**
 * Concise summary text for tool-activity tooltips or persisted badges.
 */
export function buildClarificationSummary(
  request: Pick<ClarificationRequest, "title" | "questions" | "status">,
): string {
  const count = request.questions.length;
  const label = request.title || `${count} clarification question${count === 1 ? "" : "s"}`;
  if (request.status === "answered") return `${label} — answered`;
  if (request.status === "skipped") return `${label} — skipped`;
  if (request.status === "cancelled") return `${label} — cancelled`;
  return `${label} — awaiting user response`;
}

export type ClarificationCueCategory =
  | "underspecified_external_action"
  | "underspecified_action"
  | "underspecified_organization"
  | "underspecified_deliverable";

export interface ProactiveClarificationCue {
  category: ClarificationCueCategory;
  reason: string;
  guidance: string;
}

const PURE_READ_OR_FACTUAL_START_RE =
  /^(?:what\s+(?:is|are|was|were|does|do)|who\s+|when\s+|where\s+|why\s+|how\s+(?:does|do|is|are|did|many|much)|explain|define|translate|quote|copy|repeat|proofread|fix\s+grammar|summarize\s+(?:page|p\.|section|sec\.|paragraph|abstract|figure|table)|list\b|show\b|get\b|view\b|read\b|check\b|display\b|tell\s+me\b|什么是|解释|翻译|列出|查看|显示|看看|查询|总结第|概括第|第\s*\d+\s*页|一覧|表示|説明|翻訳|목록|보여|설명|번역)/i;

const GENERAL_ACTION_VERB_RE =
  /(?:\b(?:create|add|make|new|schedule|book|plan|set\s+up|remind|update|edit|modify|change|move|delete|remove|send|post|publish|submit|log|record|save|sync|export|import|annotate|highlight|underline|mark\s*up|assign|file|tag|label|organize|reorganize|clean\s*up|tidy|sort|categorize|classify|restructure|audit)\b|创建|新建|建立|添加|加一个|安排|预约|设置|提醒|更新|修改|编辑|移动|删除|移除|发送|发布|提交|记录|保存|同步|导出|导入|批注|标注|高亮|划重点|分配|归类|整理|清理|规范|重排|重构|作成|追加|登録|予定|更新|編集|移動|削除|送信|投稿|保存|同期|整理|注釈|ハイライト|생성|만들|추가|등록|예약|업데이트|수정|이동|삭제|전송|게시|저장|동기화|정리|주석|하이라이트)/i;

const ORGANIZATION_VERB_RE =
  /(?:\b(?:organize|reorganize|clean\s*up|tidy|sort|categorize|classify|restructure|audit)\b|清理|归类|歸類|规范|規範|重排|重构|重構|(?:整理|分類|정리|분류)(?=[^\n]{0,16}(?:文献|文獻|论文|論文|标签|標籤|分类|分類|文件夹|資料夾|库|庫|ライブラリ|コレクション|タグ|라이브러리|컬렉션|태그|논문)))/i;

const DELIVERABLE_RE =
  /(?:\b(?:write|draft|create|generate|prepare|compose|make|build)\b.*\b(?:literature\s+review|related\s+work|survey|research\s+note|reading\s+note|synthesis|report|outline|study\s+plan|reading\s+plan|proposal|summary\s+note)\b|(?:写|寫|撰写|撰寫|生成|起草|做|整理).*(?:文献综述|文獻綜述|综述|綜述|相关工作|相關工作|研究笔记|研究筆記|阅读笔记|閱讀筆記|报告|報告|大纲|大綱|阅读计划|閱讀計劃|学习计划|學習計劃)|(?:文献レビュー|サーベイ|研究ノート|読書計画).*(?:書|作成)|(?:문헌\s*고찰|리뷰|서베이|연구\s*노트|독서\s*계획).*(?:작성|써|만들))/i;

const BROAD_COMPARE_RE =
  /(?:\b(?:compare|contrast|benchmark)\b.*\b(?:related|other|similar)\s+(?:papers?|works?|methods?|studies)\b|(?:对比|比较).*(?:相关|其他|类似).*(?:论文|文献|方法|工作))/i;

const SPECIFIC_SINGLE_ITEM_TARGET_RE =
  /(?:\b10\.\d{4,9}\/|\barxiv[:/\s]+\d{4}\.\d{4,5}\b|\b(?:import|add|save)\s+(?:the\s+paper\s+)?["“'《][^"”'》]{2,120}["”'》]|\bimport\s+(?:this\s+paper|[A-Z][A-Za-z0-9-]{2,}(?:\s+[A-Z0-9][A-Za-z0-9-]*){0,5})\s+(?:into|to)\b|导入(?:这篇|《[^》]+》|[A-Za-z0-9-]{3,}))/i;

const SINGLE_ITEM_EXPLICIT_ZOTERO_OP_RE =
  /(?:\b(?:assign|move|put)\s+(?:this\s+paper|it|this\s+item)\s+(?:to|into)\s+(?:the\s+)?\S+|\b(?:add|remove)\s+(?:the\s+)?tag\s+\S+\s+(?:to|from)\s+(?:this\s+paper|it)|\btag\s+(?:this\s+paper|it)\s+(?:with|as)\s+\S+|(?:把|将)(?:这篇|当前)(?:论文|文献)(?:放进|加入|分配到)\S+|(?:给|为)(?:这篇|当前)(?:论文|文献)(?:加上|添加|打上)\S+标签)/i;

const EXPLICIT_ANNOTATION_DETAIL_RE =
  /(?:\b(?:page|pages|p\.|pp\.|section|sec\.|paragraph|yellow|red|blue|green|purple|orange|magenta|gray|grey|methodology|limitations?|findings?|contributions?|results?|equations?|abstract|introduction|conclusion)\b|第\s*\d+\s*[页节段]|黄色|红色|蓝色|绿色|紫色|橙色|方法部分|实验部分|局限性|结论部分)/i;

const BROAD_DISCOVERY_IMPORT_RE =
  /(?:\b(?:find|search|discover|recommend|look\s+for)\b.*\b(?:related|follow[- ]?up|recent|newest|latest|important|key|seminal|similar)\s+(?:papers?|works?|studies|articles?)\b|(?:找|搜|搜索|检索|查找|推荐).*(?:相关|后续|最新|近期|重要|经典|类似).*(?:论文|文献|研究))/i;

/**
 * Counts how many distinct concrete parameter dimensions the user already supplied
 * (dates/times, explicit containers/folders/lists, explicit tags/labels, priority/color,
 * explicit counts/lengths/sections, or explicit quoted identifiers).
 */
function countExplicitParameterSignals(text: string): number {
  let count = 0;
  // Date / time / schedule
  if (
    /(?:\b(?:today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|next\s+week|this\s+weekend|20\d{2}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}:\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm)|due\s+(?:on|by|at)\s+\S+)\b|今天|明天|后天|今晚|下周|周末|\d{1,2}月\d{1,2}[日号]|\d{1,2}点)/i.test(
      text,
    )
  ) {
    count += 1;
  }
  // Explicit container / list / project / folder / collection / repo / channel
  if (
    /(?:\b(?:in|into|to|under)\s+(?:the\s+)?["“']?[\w/-]+["”']?\s+(?:list|project|folder|group|collection|board|database|calendar|repo|channel|notebook|inbox)\b|\b(?:list|project|folder|group|collection|repo|channel)\s*[:=]\s*\S+|放到\S+(?:清单|项目|分组|文件夹|分类))/i.test(
      text,
    )
  ) {
    count += 1;
  }
  // Explicit tags / labels (must include an actual value after `tag:` / `tags:` / `#tag`, never bare plural `tags`)
  if (
    /(?:#[a-zA-Z0-9_-]{2,}|\b(?:with\s+)?(?:tags?|labels?)\b\s*(?:[:=]\s*|\s+["“'[]+)(?!(?:and|or|to|on|in|of|for|from|with|my|the|this|these|all)\b)[a-zA-Z0-9_#/-]+|\bwith\s+tags?\s+(?!(?:and|or|to|on|in|of|for|from|my|the|this|these|all)\b)[a-zA-Z0-9_#/-]+|标签[为是：:]\S+)/i.test(
      text,
    )
  ) {
    count += 1;
  }
  // Explicit priority / color
  if (
    /(?:\b(?:high|medium|low|urgent|none)\s+priority\b|\bpriority\s*[:=]?\s*(?:high|medium|low|urgent|\d)\b|\bin\s+(?:yellow|red|blue|green|purple|orange|magenta|gray|grey)\b|高优先级|中优先级|低优先级|紧急|用?(?:黄色|红色|蓝色|绿色|紫色|橙色))/i.test(
      text,
    )
  ) {
    count += 1;
  }
  // Explicit count / length / timeframe range
  if (
    /(?:\b\d+\s*(?:words?|pages?|bullets?|sections?|papers?|items?|minutes?|mins?|hours?|hrs?)\b|\b(?:20\d{2}\s*[-–—~]\s*20\d{2}|since\s+20\d{2}|after\s+20\d{2}|from\s+20\d{2})\b|(?:近\s*\d+\s*年|\d+\s*篇|\d+\s*字|分为\s*\d+\s*个?部分))/i.test(
      text,
    )
  ) {
    count += 1;
  }
  return count;
}

/**
 * General, domain-agnostic detector for underspecified action, external MCP, organization,
 * or deliverable requests where the agent should follow **Discover → Clarify → Act**:
 * inspect existing options via read-only tools first, then proactively call `ask_user_questions`
 * for meaningful unspecified parameters BEFORE calling or staging any write/action tool.
 *
 * Returns `null` for pure factual/reading queries, read-only listings, or already well-specified prompts.
 */
export function detectProactiveClarificationCue(
  promptText: string,
  options?: {
    hasAttachedMentions?: boolean;
    hasDisablingSkill?: boolean;
    hasExplicitSkill?: boolean;
    hasExplicitMcpServer?: boolean;
  },
): ProactiveClarificationCue | null {
  if (options?.hasDisablingSkill) return null;
  const rawTrimmed = promptText.trim();
  if (!rawTrimmed || rawTrimmed.length > 260) return null;

  // Strip leading `/skill-slug` triggers so structured one-click skills/actions aren't
  // misclassified by keywords inside the slash trigger itself (e.g. `/sort-collections`, `/tidy-up`).
  const trimmed = rawTrimmed.replace(/^(?:\/[a-z0-9][a-z0-9_-]*\s+)+/i, "").trim();
  if (!trimmed) return null;

  // When an explicit workflow skill (e.g. Library Action or slash command) is invoked with
  // substantive instructions and no external MCP server, execute the skill directly instead
  // of blocking one-click actions with redundant clarification cards.
  if (options?.hasExplicitSkill && !options?.hasExplicitMcpServer && trimmed.length >= 24) {
    return null;
  }

  // Multi-line bullet/numbered specifications already express the user's criteria
  const constraintLines = trimmed.split("\n").filter((l) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(l));
  if (constraintLines.length >= 2) return null;

  const hasActionVerb = GENERAL_ACTION_VERB_RE.test(trimmed);

  // Pure reading, explanation, translation, or read-only listing queries never need clarification upfront
  if (PURE_READ_OR_FACTUAL_START_RE.test(trimmed) && !hasActionVerb) {
    return null;
  }

  const paramSignals = countExplicitParameterSignals(trimmed);
  // If the user already specified 2+ concrete parameters (e.g. destination + schedule/tags/priority), act directly
  if (paramSignals >= 2) {
    return null;
  }

  // 1. General External MCP write/create/modify action (domain-agnostic: TickTick, Notion, GitHub, Calendar, etc.)
  if (options?.hasExplicitMcpServer && hasActionVerb) {
    return {
      category: "underspecified_external_action",
      reason:
        "external MCP action requested without specifying key destination, schedule, categorization, or configuration parameters",
      guidance:
        "FIRST check the invoked MCP server's read-only discovery tools (even if approval-gated—Prism pauses for the user's click and automatically resumes this turn with the real tool output) to inspect the user's real existing containers/groups/projects/tags/items rather than inventing values. Next, inspect the target write tool's schema for meaningful unspecified parameters (such as container/group/project/list, timing/due date/reminder, tags/labels, priority, or format) and proactively call `ask_user_questions` with 1–4 concise multiple-choice questions populated with those real discovered options BEFORE calling or staging the write tool.",
    };
  }

  // 2. General broad organization / cleanup / restructuring
  if (
    ORGANIZATION_VERB_RE.test(trimmed) &&
    !SINGLE_ITEM_EXPLICIT_ZOTERO_OP_RE.test(trimmed) &&
    paramSignals === 0
  ) {
    return {
      category: "underspecified_organization",
      reason: "broad organization or cleanup request without specified scope or taxonomy rules",
      guidance:
        "FIRST inspect existing collections, tags, or structure with read-only tools if not already in context. Then proactively call `ask_user_questions` with 2–3 concise multiple-choice questions to confirm scope, whether to reuse existing categories or create new ones, and which changes to apply BEFORE staging or applying mutations.",
    };
  }

  // 3. General open-ended writing / synthesis deliverable
  if (DELIVERABLE_RE.test(trimmed) && paramSignals === 0) {
    return {
      category: "underspecified_deliverable",
      reason: "open-ended deliverable request without specified scope, structure, or depth",
      guidance:
        "Proactively call `ask_user_questions` with 2–3 concise multiple-choice questions to confirm scope, key angles/sections, target depth/format, and whether to save the output (e.g. as a note) BEFORE drafting the full response.",
    };
  }

  // 4. General open-ended comparison without attached targets or axes
  if (
    BROAD_COMPARE_RE.test(trimmed) &&
    !options?.hasAttachedMentions &&
    !/\b(?:vs\.?|versus|metrics?|datasets?|tables?)\b/i.test(trimmed)
  ) {
    return {
      category: "underspecified_deliverable",
      reason: "broad cross-item comparison without specified targets or comparison axes",
      guidance:
        "Proactively call `ask_user_questions` with 1–2 concise multiple-choice questions to confirm which papers/sources to compare against and which comparison axes matter most.",
    };
  }

  // 5. General underspecified action (create/schedule/annotate/import/export/send/save) across ANY tool
  if (hasActionVerb) {
    if (SPECIFIC_SINGLE_ITEM_TARGET_RE.test(trimmed)) return null;
    if (SINGLE_ITEM_EXPLICIT_ZOTERO_OP_RE.test(trimmed)) return null;

    // Specific single-paper annotation with page/section/color/focus already specified
    const isAnnotate =
      /(?:\b(?:annotate|highlight|underline|mark\s*up)\b|批注|标注|高亮|划重点|注釈|ハイライト|주석|하이라이트)/i.test(
        trimmed,
      );
    if (isAnnotate && EXPLICIT_ANNOTATION_DETAIL_RE.test(trimmed)) {
      return null;
    }

    // Broad web discovery + import
    const isImportAction =
      /(?:\b(?:import|add\s+to\s+(?:my\s+)?library|save\s+to\s+zotero)\b|导入|收录|インポート|가져오)/i.test(
        trimmed,
      );
    if (isImportAction && !BROAD_DISCOVERY_IMPORT_RE.test(trimmed)) {
      return null;
    }

    // Only fire for genuine create/schedule/annotate/send/post/export/save/broad-import intents
    const isGeneralUnderspecifiedWrite =
      isAnnotate ||
      BROAD_DISCOVERY_IMPORT_RE.test(trimmed) ||
      /(?:\b(?:create|add|schedule|book|plan|remind|send|post|publish|export|log|sync)\b|创建|新建|建立|添加|加一个|安排|预约|提醒|发送|发布|导出|记录|同步|作成|追加|登録|予定|送信|投稿|생성|만들|추가|등록|예약|전송|게시)/i.test(
        trimmed,
      );

    if (isGeneralUnderspecifiedWrite && paramSignals === 0) {
      return {
        category: "underspecified_action",
        reason:
          "action or creation request omits meaningful preferences, destination, timing, or scope parameters",
        guidance:
          "Follow Discover → Clarify → Act: FIRST check any relevant read-only discovery tools (across built-in tools or enabled MCP servers) to inspect real existing options/containers/tags, then inspect the target action tool's schema for important unspecified parameters and proactively call `ask_user_questions` with 1–4 concise multiple-choice questions BEFORE calling or staging the write/action tool.",
      };
    }
  }

  return null;
}

/**
 * Formats a concise, general per-turn prompt directive enforcing Discover → Clarify → Act.
 */
export function buildProactiveClarificationPromptHint(cue: ProactiveClarificationCue): string {
  return [
    "## Proactive Discover → Clarify → Act Check",
    `This turn appears to be an underspecified request (${cue.reason}).`,
    `Unless these choices were already clearly answered earlier in this conversation: ${cue.guidance}`,
    "Do NOT guess missing preferences, do NOT leave important fields blank with 'tell me later', and do NOT stage an incomplete Approval Card instead of calling `ask_user_questions`.",
  ].join("\n");
}
