import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { isInChatFindAgainShortcut, isInChatFindShortcut } from "../../core/inChatFind";
import { useI18n } from "../i18nContext";
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, SearchIcon } from "./Icons";

export interface InChatFindBarProps {
  query: string;
  caseSensitive: boolean;
  activeIndex: number;
  totalMatches: number;
  focusToken: number;
  isMac: boolean;
  onQueryChange: (next: string) => void;
  onToggleCaseSensitive: () => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

export function InChatFindBar({
  query,
  caseSensitive,
  activeIndex,
  totalMatches,
  focusToken,
  isMac,
  onQueryChange,
  onToggleCaseSensitive,
  onNext,
  onPrev,
  onClose,
}: InChatFindBarProps): JSX.Element {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    try {
      window.focus();
    } catch {
      // Ignore window focus restrictions
    }
    el.focus();
    el.select();
  }, [focusToken]);

  const hasQuery = query.length > 0;
  const noMatches = hasQuery && totalMatches === 0;
  const counterLabel = !hasQuery
    ? ""
    : totalMatches === 0
      ? t("inChatFind.noMatches")
      : `${Math.min(activeIndex + 1, totalMatches)} / ${totalMatches}`;

  return (
    <div
      class={`prism-inchat-find-bar ${noMatches ? "is-empty" : ""}`}
      role="search"
      aria-label={t("inChatFind.ariaLabel")}
    >
      <div class="prism-inchat-find-input-wrap">
        <SearchIcon size={12} class="prism-inchat-find-icon" />
        <input
          ref={inputRef}
          type="text"
          class="prism-inchat-find-input"
          value={query}
          placeholder={t("inChatFind.placeholder")}
          aria-label={t("inChatFind.placeholder")}
          spellcheck={false}
          onInput={(e) => onQueryChange((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            if (isInChatFindShortcut(e, isMac)) {
              e.preventDefault();
              e.stopPropagation();
              inputRef.current?.select();
              return;
            }
            const again = isInChatFindAgainShortcut(e, isMac);
            if (again) {
              e.preventDefault();
              e.stopPropagation();
              if (again === "prev") onPrev();
              else onNext();
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              if (e.shiftKey) {
                onPrev();
              } else {
                onNext();
              }
              return;
            }
            e.stopPropagation();
          }}
        />
        {hasQuery && (
          <span
            class={`prism-inchat-find-count ${noMatches ? "is-zero" : ""}`}
            aria-live="polite"
          >
            {counterLabel}
          </span>
        )}
      </div>

      <div class="prism-inchat-find-actions">
        <button
          type="button"
          class={`prism-inchat-find-btn is-case ${caseSensitive ? "is-active" : ""}`}
          aria-pressed={caseSensitive}
          title={t("inChatFind.matchCase")}
          onClick={onToggleCaseSensitive}
        >
          Aa
        </button>
        <button
          type="button"
          class="prism-inchat-find-btn"
          disabled={totalMatches === 0}
          aria-label={t("inChatFind.previousMatch")}
          title={t("inChatFind.previousMatch")}
          onClick={onPrev}
        >
          <ChevronUpIcon size={12} />
        </button>
        <button
          type="button"
          class="prism-inchat-find-btn"
          disabled={totalMatches === 0}
          aria-label={t("inChatFind.nextMatch")}
          title={t("inChatFind.nextMatch")}
          onClick={onNext}
        >
          <ChevronDownIcon size={12} />
        </button>
        <button
          type="button"
          class="prism-inchat-find-btn"
          aria-label={t("inChatFind.closeFind")}
          title={t("inChatFind.closeFind")}
          onClick={onClose}
        >
          <CloseIcon size={12} />
        </button>
      </div>
    </div>
  );
}
