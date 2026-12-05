import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type {
  CitationAnchor,
  SideQuestionExchangeTurn,
  SideQuestionMode,
  SideQuestionPrivacyBlocked,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  ArrowDownIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  MessageSquareIcon,
  QuoteIcon,
  SendIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StopIcon,
} from "./Icons";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface SideQuestionDrawerProps {
  selectedText: string;
  mode?: SideQuestionMode;
  turns: SideQuestionExchangeTurn[];
  streamingText: string;
  isStreaming: boolean;
  privacyBlocked: SideQuestionPrivacyBlocked | null;
  onAsk: (question: string, override?: { providerId: string; model: string }) => void;
  onStop: () => void;
  onCopy: (text: string) => void;
  onPromoteToMainChat: () => void;
  onClose: () => void;
  onOpenUrl: (url: string) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenSettings: () => void;
}

export function SideQuestionDrawer({
  selectedText,
  mode = "question",
  turns,
  streamingText,
  isStreaming,
  privacyBlocked,
  onAsk,
  onStop,
  onCopy,
  onPromoteToMainChat,
  onClose,
  onOpenUrl,
  onJumpToCitation,
  onOpenSettings,
}: SideQuestionDrawerProps): JSX.Element {
  const { t } = useI18n();
  const [draft, setDraft] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [selectedText]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [turns.length, streamingText, isStreaming]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (isStreaming) {
        onStop();
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isStreaming, onStop, onClose]);

  const completedAssistantTurns = turns.filter(
    (turn) => turn.role === "assistant" && turn.text.trim().length > 0 && !turn.error,
  );
  const canPromote = !isStreaming && completedAssistantTurns.length > 0;
  const lastUserQuestion = [...turns].reverse().find((tr) => tr.role === "user")?.text ?? "";
  const isLongQuote = selectedText.length > 180 || selectedText.includes("\n");

  const submitDraft = () => {
    const clean = draft.trim();
    if (!clean || isStreaming) return;
    setDraft("");
    onAsk(clean);
  };

  const isExplainMode = mode === "explain";
  const drawerTitle = isExplainMode ? t("sideQuestion.explainTitle") : t("sideQuestion.title");

  return (
    <section
      class="prism-side-drawer"
      role="dialog"
      aria-modal="false"
      aria-label={drawerTitle}
    >
      <header class="prism-side-drawer-head">
        <div class="prism-side-drawer-head-left">
          <span class="prism-side-drawer-icon">
            {isExplainMode ? <SparklesIcon size={13} /> : <MessageSquareIcon size={13} />}
          </span>
          <span class="prism-side-drawer-title">{drawerTitle}</span>
          <span class="prism-side-drawer-badge" title={t("sideQuestion.ephemeralTooltip")}>
            {t("sideQuestion.ephemeralBadge")}
          </span>
        </div>
        <div class="prism-side-drawer-head-actions">
          {canPromote && (
            <button
              type="button"
              class="prism-side-promote-btn"
              title={t("sideQuestion.promoteTooltip")}
              onClick={onPromoteToMainChat}
            >
              <ArrowDownIcon size={11} />
              <span>{t("sideQuestion.promoteBtn")}</span>
            </button>
          )}
          <button
            type="button"
            class="prism-icon-btn prism-side-close-btn"
            title={t("common.close")}
            aria-label={t("common.close")}
            onClick={() => {
              if (isStreaming) onStop();
              onClose();
            }}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      </header>

      <div class={`prism-side-quote-box ${quoteExpanded ? "is-expanded" : ""}`}>
        <div class="prism-side-quote-icon" aria-hidden="true">
          <QuoteIcon size={11} />
        </div>
        <div class="prism-side-quote-content">
          <MarkdownRenderer
            content={
              quoteExpanded || !isLongQuote
                ? selectedText
                : `${selectedText.slice(0, 176).trimEnd()}…`
            }
            onCopy={onCopy}
            onOpenUrl={onOpenUrl}
            onJumpToCitation={onJumpToCitation}
          />
          {isLongQuote && (
            <button
              type="button"
              class="prism-side-quote-toggle"
              onClick={() => setQuoteExpanded((v) => !v)}
            >
              {quoteExpanded ? t("sideQuestion.showLess") : t("sideQuestion.showFullQuote")}
            </button>
          )}
        </div>
      </div>

      <div ref={scrollRef} class="prism-side-thread">
        {turns.length === 0 && !isStreaming && !privacyBlocked && (
          <div class="prism-side-empty-hint">{t("sideQuestion.emptyHint")}</div>
        )}

        {turns.map((turn) => (
          <div
            key={turn.id}
            class={`prism-side-turn ${turn.role === "user" ? "is-user" : "is-assistant"}`}
          >
            {turn.role === "user" ? (
              <div class="prism-side-user-bubble">{turn.text}</div>
            ) : (
              <div class="prism-side-assistant-bubble">
                {turn.error ? (
                  <div class="prism-side-error-text">{turn.error}</div>
                ) : (
                  <>
                    <MarkdownRenderer
                      content={turn.text}
                      citations={turn.citations}
                      onCopy={onCopy}
                      onOpenUrl={onOpenUrl}
                      onJumpToCitation={onJumpToCitation}
                    />
                    <div class="prism-side-turn-actions">
                      {turn.model && <span class="prism-side-turn-model">{turn.model}</span>}
                      <button
                        type="button"
                        class="prism-side-copy-btn"
                        title={copiedId === turn.id ? t("common.copied") : t("common.copy")}
                        onClick={() => {
                          onCopy(turn.text);
                          setCopiedId(turn.id);
                          window.setTimeout(() => {
                            setCopiedId((cur) => (cur === turn.id ? null : cur));
                          }, 1500);
                        }}
                      >
                        {copiedId === turn.id ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                        <span>{copiedId === turn.id ? t("common.copied") : t("common.copy")}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ))}

        {isStreaming && (
          <div class="prism-side-turn is-assistant is-streaming">
            <div class="prism-side-assistant-bubble">
              {streamingText ? (
                <MarkdownRenderer
                  content={streamingText}
                  isStreaming
                  onCopy={onCopy}
                  onOpenUrl={onOpenUrl}
                  onJumpToCitation={onJumpToCitation}
                />
              ) : (
                <span class="prism-side-thinking-dots">{t("sideQuestion.thinking")}</span>
              )}
            </div>
          </div>
        )}

        {privacyBlocked && (
          <div class="prism-side-privacy-card">
            <div class="prism-side-privacy-head">
              <ShieldCheckIcon size={13} />
              <span>{t("sideQuestion.privacyBlockedTitle", { provider: privacyBlocked.providerName })}</span>
            </div>
            <div class="prism-side-privacy-desc">{t("sideQuestion.privacyBlockedDesc")}</div>
            <div class="prism-side-privacy-actions">
              {privacyBlocked.localProviders.length > 0 ? (
                privacyBlocked.localProviders.slice(0, 3).map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn prism-btn-primary prism-side-local-btn"
                    onClick={() => {
                      const retryQ = lastUserQuestion || draft.trim();
                      if (retryQ) {
                        onAsk(retryQ, { providerId: lp.id, model: lp.model });
                      }
                    }}
                  >
                    {t("sideQuestion.useLocalBtn", { name: lp.name })}
                  </button>
                ))
              ) : (
                <button
                  type="button"
                  class="prism-btn prism-btn-ghost prism-side-local-btn"
                  onClick={onOpenSettings}
                >
                  {t("sideQuestion.addLocalBtn")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div class="prism-side-composer">
        <textarea
          ref={inputRef}
          class="prism-side-input"
          rows={1}
          value={draft}
          disabled={isStreaming}
          placeholder={
            turns.length > 0
              ? t("sideQuestion.followUpPlaceholder")
              : t("sideQuestion.inputPlaceholder")
          }
          onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submitDraft();
            }
          }}
        />
        {isStreaming ? (
          <button
            type="button"
            class="prism-side-send-btn is-stop"
            title={t("composer.stopHint")}
            aria-label={t("composer.stopHint")}
            onClick={onStop}
          >
            <StopIcon size={12} />
          </button>
        ) : (
          <button
            type="button"
            class="prism-side-send-btn"
            disabled={!draft.trim()}
            title={t("composer.sendHint")}
            aria-label={t("composer.sendHint")}
            onClick={submitDraft}
          >
            <SendIcon size={12} />
          </button>
        )}
      </div>
    </section>
  );
}
