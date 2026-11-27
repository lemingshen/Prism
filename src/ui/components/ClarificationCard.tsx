import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type {
  ClarificationAnswer,
  ClarificationQuestion,
  ClarificationRequest,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HelpCircleIcon,
} from "./Icons";

interface ClarificationCardProps {
  clarification: ClarificationRequest;
  onSubmit: (
    clarificationId: string,
    answers: ClarificationAnswer[],
    skipped?: boolean,
  ) => void;
}

interface DraftQuestionAnswer {
  selectedLabels: string[];
  otherSelected: boolean;
  otherText: string;
}

function createInitialDrafts(questions: ClarificationQuestion[]): Record<string, DraftQuestionAnswer> {
  const map: Record<string, DraftQuestionAnswer> = {};
  for (const q of questions) {
    map[q.id] = {
      selectedLabels: [],
      otherSelected: false,
      otherText: "",
    };
  }
  return map;
}

function isDraftAnswered(draft: DraftQuestionAnswer | undefined): boolean {
  if (!draft) return false;
  if (draft.selectedLabels.length > 0) return true;
  if (draft.otherSelected && draft.otherText.trim().length > 0) return true;
  return false;
}

export function ClarificationCard({
  clarification,
  onSubmit,
}: ClarificationCardProps): JSX.Element {
  const { t } = useI18n();
  const questions = clarification.questions;
  const [activeIdx, setActiveIdx] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, DraftQuestionAnswer>>(() =>
    createInitialDrafts(questions),
  );
  const [submitting, setSubmitting] = useState(false);
  const [summaryExpanded, setSummaryExpanded] = useState(true);
  const otherInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDrafts(createInitialDrafts(questions));
    setActiveIdx(0);
    setSubmitting(false);
  }, [clarification.id]);

  useEffect(() => {
    if (clarification.status !== "pending") {
      setSubmitting(false);
    }
  }, [clarification.status]);

  const safeIdx = Math.min(activeIdx, Math.max(0, questions.length - 1));
  const activeQuestion = questions[safeIdx];
  const activeDraft = activeQuestion ? drafts[activeQuestion.id] : undefined;

  const { answeredCount, allAnswered } = useMemo(() => {
    let count = 0;
    for (const q of questions) {
      if (isDraftAnswered(drafts[q.id])) {
        count += 1;
      }
    }
    return {
      answeredCount: count,
      allAnswered: questions.length > 0 && count === questions.length,
    };
  }, [questions, drafts]);

  const buildPayloadAnswers = (): ClarificationAnswer[] =>
    questions.map((q) => {
      const d = drafts[q.id];
      const otherText =
        d?.otherSelected && d.otherText.trim() ? d.otherText.trim() : undefined;
      return {
        questionId: q.id,
        selectedLabels: !q.multiSelect && otherText ? [] : [...(d?.selectedLabels ?? [])],
        ...(otherText ? { otherText } : {}),
      };
    });

  const handleSelectOption = (q: ClarificationQuestion, label: string) => {
    if (clarification.status !== "pending" || submitting) return;
    setDrafts((prev) => {
      const curr = prev[q.id] ?? { selectedLabels: [], otherSelected: false, otherText: "" };
      if (q.multiSelect) {
        const exists = curr.selectedLabels.includes(label);
        const nextLabels = exists
          ? curr.selectedLabels.filter((l) => l !== label)
          : [...curr.selectedLabels, label];
        return {
          ...prev,
          [q.id]: { ...curr, selectedLabels: nextLabels },
        };
      }
      return {
        ...prev,
        [q.id]: {
          ...curr,
          selectedLabels: [label],
          otherSelected: false,
        },
      };
    });
  };

  const handleToggleOther = (q: ClarificationQuestion) => {
    if (clarification.status !== "pending" || submitting) return;
    setDrafts((prev) => {
      const curr = prev[q.id] ?? { selectedLabels: [], otherSelected: false, otherText: "" };
      if (q.multiSelect) {
        const nextOther = !curr.otherSelected;
        return {
          ...prev,
          [q.id]: { ...curr, otherSelected: nextOther },
        };
      }
      return {
        ...prev,
        [q.id]: {
          ...curr,
          selectedLabels: [],
          otherSelected: true,
        },
      };
    });
    setTimeout(() => otherInputRef.current?.focus(), 20);
  };

  const handleOtherTextChange = (q: ClarificationQuestion, value: string) => {
    if (clarification.status !== "pending" || submitting) return;
    setDrafts((prev) => {
      const curr = prev[q.id] ?? { selectedLabels: [], otherSelected: true, otherText: "" };
      return {
        ...prev,
        [q.id]: {
          ...curr,
          selectedLabels: q.multiSelect ? curr.selectedLabels : [],
          otherSelected: true,
          otherText: value,
        },
      };
    });
  };

  const handleSubmit = () => {
    if (clarification.status !== "pending" || submitting || !allAnswered) return;
    setSubmitting(true);
    onSubmit(clarification.id, buildPayloadAnswers(), false);
  };

  const handleSkip = () => {
    if (clarification.status !== "pending" || submitting) return;
    setSubmitting(true);
    onSubmit(clarification.id, [], true);
  };

  const isPending = clarification.status === "pending";
  const isAnswered = clarification.status === "answered";
  const isSkipped = clarification.status === "skipped";
  const isCancelled = clarification.status === "cancelled";

  const titleText = clarification.title || t("clarify.defaultTitle");

  const statusBadgeText = isPending
    ? questions.length > 1
      ? t("clarify.progress", { answered: answeredCount, total: questions.length })
      : t("clarify.awaiting")
    : isAnswered
      ? t("clarify.statusAnswered")
      : isSkipped
        ? t("clarify.statusSkipped")
        : t("clarify.statusCancelled");

  const answersByQuestionId = useMemo(() => {
    const map = new Map<string, ClarificationAnswer>();
    for (const ans of clarification.answers ?? []) {
      map.set(ans.questionId, ans);
    }
    return map;
  }, [clarification.answers]);

  return (
    <section
      class={`prism-clarify-card status-${clarification.status}`}
      aria-label={titleText}
    >
      <div class="prism-clarify-head">
        <div class="prism-clarify-head-left">
          <span class="prism-clarify-icon" aria-hidden="true">
            {isAnswered ? <CheckIcon size={12} /> : <HelpCircleIcon size={13} />}
          </span>
          <div class="prism-clarify-titles">
            <span class="prism-clarify-title">{titleText}</span>
            {isPending && questions.length > 1 && (
              <span class="prism-clarify-subtitle">
                {t("clarify.stepCounter", { current: safeIdx + 1, total: questions.length })}
              </span>
            )}
          </div>
        </div>
        <div class="prism-clarify-head-right">
          <span class={`prism-clarify-badge status-${clarification.status}`}>
            {statusBadgeText}
          </span>
          {isAnswered && (
            <button
              type="button"
              class="prism-btn-mini prism-clarify-toggle"
              aria-expanded={summaryExpanded}
              onClick={() => setSummaryExpanded((prev) => !prev)}
            >
              {summaryExpanded ? t("clarify.hide") : t("clarify.show")}
            </button>
          )}
        </div>
      </div>

      {isPending && activeQuestion && (
        <div class="prism-clarify-body">
          {questions.length > 1 && (
            <div class="prism-clarify-tabs" role="tablist" aria-label={t("clarify.questionsAria")}>
              {questions.map((q, idx) => {
                const answered = isDraftAnswered(drafts[q.id]);
                const active = idx === safeIdx;
                return (
                  <button
                    key={q.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    class={`prism-clarify-tab ${active ? "is-active" : ""} ${
                      answered ? "is-answered" : ""
                    }`}
                    onClick={() => setActiveIdx(idx)}
                  >
                    <span class="prism-clarify-tab-num">
                      {answered ? <CheckIcon size={10} /> : idx + 1}
                    </span>
                    <span class="prism-clarify-tab-label">{q.header}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div class="prism-clarify-question-block">
            <div class="prism-clarify-question-row">
              <div class="prism-clarify-question-text">{activeQuestion.question}</div>
              <span class="prism-clarify-mode-hint">
                {activeQuestion.multiSelect ? t("clarify.multiHint") : t("clarify.singleHint")}
              </span>
            </div>

            <div
              class="prism-clarify-options"
              role={activeQuestion.multiSelect ? "group" : "radiogroup"}
              aria-label={activeQuestion.question}
            >
              {activeQuestion.options.map((opt, oIdx) => {
                const selected = Boolean(activeDraft?.selectedLabels.includes(opt.label));
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role={activeQuestion.multiSelect ? "checkbox" : "radio"}
                    aria-checked={selected}
                    disabled={submitting}
                    class={`prism-clarify-option ${selected ? "is-selected" : ""}`}
                    onClick={() => handleSelectOption(activeQuestion, opt.label)}
                  >
                    <span
                      class={`prism-clarify-opt-index ${
                        activeQuestion.multiSelect ? "is-multi" : ""
                      } ${selected ? "is-selected" : ""}`}
                      aria-hidden="true"
                    >
                      {selected ? <CheckIcon size={10} /> : oIdx + 1}
                    </span>
                    <span class="prism-clarify-opt-content">
                      <span class="prism-clarify-opt-top">
                        <span class="prism-clarify-opt-label">{opt.label}</span>
                        {opt.recommended && (
                          <span class="prism-clarify-rec-pill">{t("clarify.recommended")}</span>
                        )}
                      </span>
                      {opt.description && (
                        <span class="prism-clarify-opt-desc">{opt.description}</span>
                      )}
                    </span>
                  </button>
                );
              })}

              {activeQuestion.allowOther !== false && (
                <div
                  class={`prism-clarify-other-wrap ${
                    activeDraft?.otherSelected ? "is-selected" : ""
                  }`}
                >
                  <button
                    type="button"
                    role={activeQuestion.multiSelect ? "checkbox" : "radio"}
                    aria-checked={Boolean(activeDraft?.otherSelected)}
                    disabled={submitting}
                    class={`prism-clarify-option prism-clarify-other-btn ${
                      activeDraft?.otherSelected ? "is-selected" : ""
                    }`}
                    onClick={() => handleToggleOther(activeQuestion)}
                  >
                    <span
                      class={`prism-clarify-opt-index ${
                        activeQuestion.multiSelect ? "is-multi" : ""
                      } ${activeDraft?.otherSelected ? "is-selected" : ""}`}
                      aria-hidden="true"
                    >
                      {activeDraft?.otherSelected ? (
                        <CheckIcon size={10} />
                      ) : (
                        activeQuestion.options.length + 1
                      )}
                    </span>
                    <span class="prism-clarify-opt-content">
                      <span class="prism-clarify-opt-top">
                        <span class="prism-clarify-opt-label">{t("clarify.otherLabel")}</span>
                      </span>
                      {!activeDraft?.otherSelected && (
                        <span class="prism-clarify-opt-desc">{t("clarify.otherHint")}</span>
                      )}
                    </span>
                  </button>

                  {activeDraft?.otherSelected && (
                    <div class="prism-clarify-other-input-row">
                      <input
                        ref={otherInputRef}
                        type="text"
                        class="prism-clarify-other-input"
                        value={activeDraft.otherText}
                        disabled={submitting}
                        placeholder={t("clarify.otherPlaceholder")}
                        onInput={(e) =>
                          handleOtherTextChange(
                            activeQuestion,
                            (e.currentTarget as HTMLInputElement).value,
                          )
                        }
                        onKeyDown={(e) => {
                          if (
                            e.key === "ArrowLeft" ||
                            e.key === "ArrowRight" ||
                            e.key === "ArrowUp" ||
                            e.key === "ArrowDown"
                          ) {
                            e.stopPropagation();
                          } else if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (allAnswered) {
                              handleSubmit();
                            } else if (safeIdx < questions.length - 1) {
                              setActiveIdx(safeIdx + 1);
                            }
                          }
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {isAnswered && summaryExpanded && (
        <div class="prism-clarify-summary-list">
          {questions.map((q, idx) => {
            const ans = answersByQuestionId.get(q.id);
            const chosen: string[] = [...(ans?.selectedLabels ?? [])];
            if (ans?.otherText) chosen.push(ans.otherText);
            return (
              <div key={q.id} class="prism-clarify-summary-item">
                <div class="prism-clarify-summary-q">
                  {questions.length > 1 ? `${idx + 1}. ` : ""}
                  {q.question}
                </div>
                <div class="prism-clarify-summary-chips">
                  {chosen.length > 0 ? (
                    chosen.map((val, cIdx) => (
                      <span key={cIdx} class="prism-clarify-answer-chip">
                        <CheckIcon size={10} />
                        <span>{val}</span>
                      </span>
                    ))
                  ) : (
                    <span class="prism-clarify-answer-empty">—</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isPending && (
        <div class="prism-clarify-footer">
          <button
            type="button"
            class="prism-btn-mini"
            disabled={submitting}
            title={t("clarify.skipTooltip")}
            onClick={handleSkip}
          >
            {t("clarify.skip")}
          </button>

          <div class="prism-clarify-footer-right">
            {questions.length > 1 && safeIdx > 0 && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                disabled={submitting}
                onClick={() => setActiveIdx((i) => Math.max(0, i - 1))}
              >
                <ChevronLeftIcon size={11} />
                <span>{t("clarify.back")}</span>
              </button>
            )}

            {questions.length > 1 && safeIdx < questions.length - 1 && !allAnswered ? (
              <button
                type="button"
                class={`prism-btn-xs prism-btn-inline-icon ${
                  isDraftAnswered(activeDraft) ? "prism-btn-primary" : "prism-btn-mini"
                }`}
                disabled={submitting}
                onClick={() => setActiveIdx((i) => Math.min(questions.length - 1, i + 1))}
              >
                <span>{t("clarify.next")}</span>
                <ChevronRightIcon size={11} />
              </button>
            ) : (
              <button
                type="button"
                class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
                disabled={submitting || !allAnswered}
                title={allAnswered ? undefined : t("clarify.answerAllHint")}
                onClick={handleSubmit}
              >
                <CheckIcon size={12} />
                <span>
                  {questions.length > 1
                    ? t("clarify.submitCount", { answered: answeredCount, total: questions.length })
                    : t("clarify.submit")}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {(isSkipped || isCancelled) && (
        <div class="prism-clarify-footer is-resolved">
          <span class="prism-clarify-status-note">
            {isSkipped ? t("clarify.skippedNote") : t("clarify.cancelledNote")}
          </span>
        </div>
      )}
    </section>
  );
}
