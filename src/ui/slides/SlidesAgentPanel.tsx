/**
 * Interactive Deck Studio Agent Panel:
 * - Contextual 1-click Quick Action Chips scoped to the active slide or full deck
 * - Live streaming reasoning trace
 * - Clickable changed-slide chips with Before -> After title diff hints
 * - Per-turn Undo & Privacy Guardrail local retry
 */

import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type {
  CitationAnchor,
  PrismSlideDeck,
  SlideAgentChatMessage,
  SlideAgentToolActivity,
  SlideQualityIssue,
  SlidesPrivacyBlocked,
} from "../../core/types";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  SendIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StopIcon,
  TrashIcon,
  UndoIcon,
} from "../components/Icons";
import { MarkdownRenderer } from "../components/MarkdownRenderer";
import { useI18n } from "../i18nContext";

export interface SlidesAgentPanelProps {
  deck: PrismSlideDeck;
  activeSlideIndex: number;
  activeSlideIssues: SlideQualityIssue[];
  messages: SlideAgentChatMessage[];
  agentInput: string;
  onAgentInputChange: (val: string) => void;
  agentRunning: boolean;
  agentPhase: "reading" | "thinking" | "tooling" | "applying" | null;
  agentDetail: string;
  agentLiveReasoning: string;
  agentLiveTools: SlideAgentToolActivity[];
  agentElapsedSec: number;
  agentPrivacyBlocked: SlidesPrivacyBlocked | null;
  canUndoTurn: (msgId: string) => boolean;
  onSendMessage: (
    message?: string,
    override?: { providerId: string; model: string },
  ) => void;
  onStopAgent: () => void;
  onClearChat: () => void;
  onUndoTurn: (msgId: string) => void;
  onJumpToSlide: (slideIndex: number) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopyText: (text: string) => void;
}

export function SlidesAgentPanel(props: SlidesAgentPanelProps): JSX.Element {
  const {
    deck,
    activeSlideIndex,
    activeSlideIssues,
    messages,
    agentInput,
    onAgentInputChange,
    agentRunning,
    agentPhase,
    agentDetail,
    agentLiveReasoning,
    agentLiveTools,
    agentElapsedSec,
    agentPrivacyBlocked,
    canUndoTurn,
    onSendMessage,
    onStopAgent,
    onClearChat,
    onUndoTurn,
    onJumpToSlide,
    onJumpToCitation,
    onOpenUrl,
    onCopyText,
  } = props;
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [expandedReasoningIds, setExpandedReasoningIds] = useState<Record<string, boolean>>({});
  const [liveReasoningExpanded, setLiveReasoningExpanded] = useState(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, agentRunning, agentLiveReasoning]);

  const slideNum = activeSlideIndex + 1;
  const totalDeckIssues = deck.qualityReport?.issues?.length ?? 0;

  const quickChips: Array<{ id: string; label: string; prompt: string }> = [
    ...(activeSlideIssues.length > 0
      ? [
          {
            id: "fix-active",
            label: t("slides.agentQuickFixSlide", { num: slideNum }),
            prompt: activeSlideIssues[0]!.suggestedPrompt,
          },
        ]
      : []),
    {
      id: "tighten",
      label: t("slides.agentQuickTighten"),
      prompt: `Tighten Slide ${slideNum} for 3-second scannability (3–4 crisp bullets with bold lead-ins) and keep technical details in Speaker Notes.`,
    },
    {
      id: "chart",
      label: t("slides.agentQuickChart"),
      prompt: `Turn the quantitative numbers relevant to Slide ${slideNum} into a crisp native data chart slide (\`layout: "chart"\`) using verified numbers from the source paper (inspect PDF pages first if needed).`,
    },
    {
      id: "visual",
      label: t("slides.agentQuickVisual"),
      prompt: `Upgrade Slide ${slideNum}'s visual design: consider switching to a stronger layout (such as chart, timeline, metrics, two-column, table, or auto-cropping a real figure from the PDF with detect_figures_on_page).`,
    },
    {
      id: "notes",
      label: t("slides.agentQuickNotes"),
      prompt: `Write natural, presenter-ready speaker notes for Slide ${slideNum} with a smooth transition and 1 anticipated audience Q&A question + answer.`,
    },
    {
      id: "polish-all",
      label:
        totalDeckIssues > 0
          ? t("slides.agentQuickPolishAll", { count: totalDeckIssues })
          : t("slides.agentQuickPolishDeck"),
      prompt:
        totalDeckIssues > 0
          ? `Audit and fix the top visual balance, overflow, assertion-headline, and citation quality issues across the entire deck (${totalDeckIssues} flagged), keeping every number verified against the source paper.`
          : `Perform a senior editorial polish across the entire deck: sharpen assertion headlines, improve layout variety (adding a native chart or timeline if helpful), balance visual whitespace, and verify citations against the source paper.`,
    },
  ];

  return (
    <div class="prism-slides-agent-pane">
      <div class="prism-slides-agent-subbar">
        <span class="prism-slides-agent-scope-pill">
          {t("slides.agentViewingSlide", { num: slideNum })}
        </span>
        {messages.length > 0 && !agentRunning && (
          <button
            type="button"
            class="prism-slides-agent-clear-btn"
            onClick={onClearChat}
            title={t("slides.agentClearChatBtn")}
          >
            <TrashIcon size={11} />
            <span>{t("slides.agentClearChatBtn")}</span>
          </button>
        )}
      </div>

      <div class="prism-slides-agent-scroll" ref={scrollRef}>
        {messages.length === 0 && !agentRunning ? (
          <div class="prism-slides-agent-empty">
            <div class="prism-slides-agent-empty-icon">
              <SparklesIcon size={18} />
            </div>
            <div class="prism-slides-agent-empty-title">{t("slides.agentEmptyTitle")}</div>
            <p class="prism-slides-agent-empty-desc">{t("slides.agentEmptyDesc")}</p>
            <div class="prism-slides-agent-starters">
              {[
                t("slides.agentStarterImproveSlide", { num: slideNum }),
                t("slides.agentStarterTightenDeck"),
                t("slides.agentStarterAddLimitations"),
                t("slides.agentStarterAuditNumbers"),
              ].map((starter, idx) => (
                <button
                  key={idx}
                  type="button"
                  class="prism-slides-agent-starter-btn"
                  onClick={() => onSendMessage(starter)}
                >
                  <SparklesIcon size={11} />
                  <span>{starter}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div class="prism-slides-agent-messages">
            {messages.map((msg) => {
              const isExpanded = Boolean(expandedReasoningIds[msg.id]);
              const hasUndo = msg.role === "assistant" && !msg.undone && canUndoTurn(msg.id);
              return (
                <div
                  key={msg.id}
                  class={`prism-slides-agent-msg is-${msg.role}${msg.error ? " is-error" : ""}`}
                >
                  {msg.role === "user" ? (
                    <>
                      {msg.activeSlideNumber && (
                        <div class="prism-slides-agent-msg-scope">
                          {t("slides.agentViewingSlide", { num: msg.activeSlideNumber })}
                        </div>
                      )}
                      <div class="prism-slides-agent-user-bubble">{msg.text}</div>
                    </>
                  ) : (
                    <>
                      {msg.reasoning && (
                        <div class="prism-slides-agent-reasoning-card">
                          <button
                            type="button"
                            class="prism-slides-agent-reasoning-toggle"
                            onClick={() =>
                              setExpandedReasoningIds((prev) => ({
                                ...prev,
                                [msg.id]: !prev[msg.id],
                              }))
                            }
                          >
                            <SparklesIcon size={11} />
                            <span>{t("slides.agentReasoningLabel")}</span>
                            {isExpanded ? (
                              <ChevronDownIcon size={11} />
                            ) : (
                              <ChevronRightIcon size={11} />
                            )}
                          </button>
                          {isExpanded && (
                            <div class="prism-slides-agent-reasoning-body">{msg.reasoning}</div>
                          )}
                        </div>
                      )}

                      {msg.toolActivities && msg.toolActivities.length > 0 && (
                        <div class="prism-slides-agent-tools-list">
                          {msg.toolActivities.map((ta) => (
                            <span
                              key={ta.id}
                              class={`prism-slides-agent-tool-pill is-${ta.status}`}
                            >
                              <CheckIcon size={10} />
                              <span>{ta.label}</span>
                              {ta.detail && <span class="is-dim">· {ta.detail}</span>}
                            </span>
                          ))}
                        </div>
                      )}

                      <div class="prism-slides-agent-reply-body">
                        <MarkdownRenderer
                          content={msg.text}
                          onJumpToCitation={onJumpToCitation}
                          onOpenUrl={onOpenUrl}
                          onCopy={onCopyText}
                        />
                      </div>

                      {msg.actions && msg.actions.length > 0 && (
                        <div class="prism-slides-agent-actions-list">
                          {msg.actions.map((act, idx) => {
                            const targetIdx = act.slideId
                              ? deck.slides.findIndex((s) => s.id === act.slideId)
                              : typeof act.slideNumber === "number"
                                ? act.slideNumber - 1
                                : -1;
                            const canJump = targetIdx >= 0 && targetIdx < deck.slides.length;
                            const diffTip =
                              act.beforeTitle &&
                              act.afterTitle &&
                              act.beforeTitle !== act.afterTitle
                                ? `${act.beforeTitle} → ${act.afterTitle}`
                                : act.reason || act.label;
                            return canJump ? (
                              <button
                                key={idx}
                                type="button"
                                class={`prism-slides-agent-action-chip is-${act.kind}`}
                                title={diffTip}
                                onClick={() => onJumpToSlide(targetIdx)}
                              >
                                <span>
                                  {act.kind === "added"
                                    ? `+ ${act.label}`
                                    : act.kind === "moved"
                                      ? `↕ ${act.label}`
                                      : `✓ ${act.label}`}
                                </span>
                                {act.reason && (
                                  <span class="prism-slides-agent-action-reason">
                                    · {act.reason.slice(0, 34)}
                                  </span>
                                )}
                              </button>
                            ) : (
                              <span
                                key={idx}
                                class={`prism-slides-agent-action-chip is-${act.kind}`}
                                title={diffTip}
                              >
                                {act.kind === "deleted" ? `− ${act.label}` : `★ ${act.label}`}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {(hasUndo || msg.undone || msg.durationMs) && (
                        <div class="prism-slides-agent-msg-foot">
                          {msg.durationMs ? (
                            <span class="prism-slides-agent-msg-time">
                              {(msg.durationMs / 1000).toFixed(1)}s
                            </span>
                          ) : (
                            <span />
                          )}
                          {hasUndo && (
                            <button
                              type="button"
                              class="prism-slides-agent-undo-btn"
                              onClick={() => onUndoTurn(msg.id)}
                            >
                              <UndoIcon size={11} />
                              <span>{t("slides.agentUndoTurnBtn")}</span>
                            </button>
                          )}
                          {msg.undone && (
                            <span class="prism-slides-agent-undone-badge">
                              {t("slides.agentUndoneBadge")}
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}

            {agentRunning && (
              <div class="prism-slides-agent-live-card">
                <div class="prism-slides-agent-live-head">
                  <span class="prism-slides-agent-live-dot" />
                  <span class="prism-slides-agent-live-status">
                    {agentPhase === "reading"
                      ? t("slides.agentPhaseReading")
                      : agentPhase === "tooling"
                        ? t("slides.agentPhaseTooling")
                        : agentPhase === "applying"
                          ? t("slides.agentPhaseApplying")
                          : t("slides.agentPhaseThinking")}
                  </span>
                  <span class="prism-slides-agent-live-timer">{agentElapsedSec}s</span>
                </div>
                {agentDetail && <div class="prism-slides-agent-live-detail">{agentDetail}</div>}
                {agentLiveTools.length > 0 && (
                  <div class="prism-slides-agent-tools-list">
                    {agentLiveTools.map((ta) => (
                      <span key={ta.id} class={`prism-slides-agent-tool-pill is-${ta.status}`}>
                        {ta.status === "done" ? (
                          <CheckIcon size={10} />
                        ) : (
                          <span class="prism-slides-step-pulse" />
                        )}
                        <span>{ta.label}</span>
                        {ta.detail && <span class="is-dim">· {ta.detail}</span>}
                      </span>
                    ))}
                  </div>
                )}
                {agentLiveReasoning && (
                  <div class="prism-slides-agent-reasoning-card is-live">
                    <button
                      type="button"
                      class="prism-slides-agent-reasoning-toggle"
                      onClick={() => setLiveReasoningExpanded((v) => !v)}
                    >
                      <SparklesIcon size={11} />
                      <span>{t("slides.agentReasoningLabel")}</span>
                      {liveReasoningExpanded ? (
                        <ChevronDownIcon size={11} />
                      ) : (
                        <ChevronRightIcon size={11} />
                      )}
                    </button>
                    {liveReasoningExpanded && (
                      <div class="prism-slides-agent-reasoning-body">
                        {agentLiveReasoning.slice(-900)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {agentPrivacyBlocked && (
          <div class="prism-slides-agent-privacy-card">
            <div class="prism-slides-agent-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("slides.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-slides-agent-privacy-desc">
              {t("slides.privacyBlockedDesc", {
                provider: `${agentPrivacyBlocked.providerName} (${agentPrivacyBlocked.model})`,
              })}
            </p>
            <div class="prism-slides-agent-privacy-btns">
              {agentPrivacyBlocked.localProviders.map((lp) => (
                <button
                  key={lp.id}
                  type="button"
                  class="prism-preview-btn is-sm is-primary"
                  onClick={() => {
                    const lastUser = [...messages].reverse().find((m) => m.role === "user");
                    onSendMessage(lastUser?.text || agentInput, {
                      providerId: lp.id,
                      model: lp.model,
                    });
                  }}
                >
                  {t("slides.retryLocalBtn", { provider: `${lp.name} · ${lp.model}` })}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Contextual 1-Click Action Chips */}
      {!agentRunning && (
        <div class="prism-slides-agent-quickbar">
          {quickChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              class="prism-slides-agent-quickchip"
              onClick={() => onSendMessage(chip.prompt)}
            >
              <SparklesIcon size={10} />
              <span>{chip.label}</span>
            </button>
          ))}
        </div>
      )}

      <div class="prism-slides-agent-composer">
        <textarea
          class="prism-slides-agent-input"
          rows={2}
          value={agentInput}
          disabled={agentRunning}
          placeholder={t("slides.agentInputPlaceholder", { num: slideNum })}
          onInput={(e) => onAgentInputChange((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              if (!agentRunning && agentInput.trim()) {
                onSendMessage();
              }
            }
          }}
        />
        <div class="prism-slides-agent-composer-foot">
          <span class="prism-slides-agent-hint">{t("slides.agentComposerHint")}</span>
          {agentRunning ? (
            <button
              type="button"
              class="prism-slides-agent-send-btn is-stop"
              onClick={onStopAgent}
            >
              <StopIcon size={12} />
              <span>{t("slides.agentStopBtn")}</span>
            </button>
          ) : (
            <button
              type="button"
              class="prism-slides-agent-send-btn"
              disabled={!agentInput.trim()}
              onClick={() => onSendMessage()}
            >
              <SendIcon size={12} />
              <span>{t("slides.agentSendBtn")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
