import type { JSX } from "preact";
import type { SavedSideQuestionThread } from "../../core/types";
import { useI18n } from "../i18nContext";
import { ExternalWindowIcon, MessageSquareIcon, SparklesIcon, TrashIcon } from "./Icons";

export interface SideQuestionHighlightPopoverProps {
  thread: SavedSideQuestionThread;
  left: number;
  top: number;
  caretLeft: number;
  width: number;
  below: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpen: (thread: SavedSideQuestionThread) => void;
  onDelete?: (threadId: string) => void;
}

function formatPreviewTurnText(raw: string, maxChars = 420): string {
  const clean = raw.replace(/\r\n?/g, "\n").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Anchored hover card displaying a saved Side Question thread's Q&A history right over
 * the highlighted excerpt inside an assistant reply, with 1-click reopen and delete.
 */
export function SideQuestionHighlightPopover({
  thread,
  left,
  top,
  caretLeft,
  width,
  below,
  onMouseEnter,
  onMouseLeave,
  onOpen,
  onDelete,
}: SideQuestionHighlightPopoverProps): JSX.Element {
  const { t } = useI18n();
  const isExplain = thread.mode === "explain";
  const userTurnCount = thread.turns.filter((turn) => turn.role === "user").length;
  const visibleTurns = thread.turns.filter((turn) => turn.text.trim().length > 0 || Boolean(turn.error));

  return (
    <div
      class={`prism-side-hl-popover ${below ? "is-below" : "is-above"}`}
      role="dialog"
      aria-label={isExplain ? t("sideQuestion.explainTitle") : t("sideQuestion.title")}
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span
        class="prism-citation-popover-caret"
        aria-hidden="true"
        style={{ left: `${caretLeft}px` }}
      />
      <div class="prism-side-hl-pop-head">
        <span class="prism-side-hl-pop-head-left">
          {isExplain ? <SparklesIcon size={12} /> : <MessageSquareIcon size={12} />}
          <span>{isExplain ? t("sideQuestion.explainTitle") : t("sideQuestion.title")}</span>
          {userTurnCount > 0 && <span class="prism-side-hl-pop-count">{userTurnCount}</span>}
        </span>
        <div class="prism-side-hl-pop-actions">
          <button
            type="button"
            class="prism-side-hl-pop-open-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(thread);
            }}
          >
            <ExternalWindowIcon size={11} />
            <span>{t("sideQuestion.openSavedThreadBtn")}</span>
          </button>
          {onDelete && (
            <button
              type="button"
              class="prism-side-hl-pop-del-btn"
              title={t("sideQuestion.deleteThreadTooltip")}
              aria-label={t("sideQuestion.deleteThreadTooltip")}
              onClick={(e) => {
                e.stopPropagation();
                onDelete(thread.id);
              }}
            >
              <TrashIcon size={11} />
            </button>
          )}
        </div>
      </div>

      <div class="prism-side-hl-pop-body">
        {visibleTurns.map((turn) => (
          <div
            key={turn.id}
            class={`prism-side-hl-pop-turn ${turn.role === "user" ? "is-user" : "is-assistant"}`}
          >
            <div>
              {turn.error
                ? turn.error
                : formatPreviewTurnText(turn.text, turn.role === "user" ? 180 : 460)}
            </div>
            {turn.role === "assistant" && turn.model && (
              <div class="prism-side-hl-pop-turn-model">{turn.model}</div>
            )}
          </div>
        ))}
      </div>

      <button
        type="button"
        class="prism-side-hl-pop-foot"
        onClick={(e) => {
          e.stopPropagation();
          onOpen(thread);
        }}
      >
        <span>{t("sideQuestion.hoverOpenHint")}</span>
      </button>
    </div>
  );
}
