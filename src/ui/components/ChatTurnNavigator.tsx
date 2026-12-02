import type { JSX, RefObject } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  resolveActiveTurnIdFromPositions,
  type ChatTurnNavItem,
  type TurnOffsetEntry,
} from "../../core/chat/turnNavigation";
import { useI18n } from "../i18nContext";

interface ChatTurnNavigatorProps {
  items: ChatTurnNavItem[];
  scrollContainerRef: RefObject<HTMLElement | null>;
  onJumpToTurn: (nodeId: string) => void;
}

const CLOSE_DELAY_MS = 140;
const CLICK_LOCK_MS = 480;

function ChatTurnNavigatorImpl({
  items,
  scrollContainerRef,
  onJumpToTurn,
}: ChatTurnNavigatorProps): JSX.Element | null {
  const { t } = useI18n();
  const [activeId, setActiveId] = useState<string | null>(() =>
    items.length > 0 ? items[items.length - 1]!.id : null,
  );
  const [isOpen, setIsOpen] = useState(false);

  const navRef = useRef<HTMLElement>(null);
  const popoverListRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const clickLockUntilRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  const cancelScheduledClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const openPopover = useCallback(() => {
    cancelScheduledClose();
    setIsOpen(true);
  }, [cancelScheduledClose]);

  const scheduleClosePopover = useCallback(() => {
    cancelScheduledClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setIsOpen(false);
    }, CLOSE_DELAY_MS);
  }, [cancelScheduledClose]);

  const syncActiveTurn = useCallback(
    (force = false) => {
      if (items.length < 2) return;
      if (!force && Date.now() < clickLockUntilRef.current) return;
      const container = scrollContainerRef.current;
      if (!container || container.clientHeight === 0) return;

      const containerRect = container.getBoundingClientRect();
      const entries: TurnOffsetEntry[] = [];
      for (const item of items) {
        const escaped =
          typeof CSS !== "undefined" && typeof CSS.escape === "function"
            ? CSS.escape(item.id)
            : item.id.replace(/["\\]/g, "\\$&");
        const el = container.querySelector<HTMLElement>(`[data-node-id="${escaped}"]`);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        entries.push({
          id: item.id,
          top: rect.top - containerRect.top + container.scrollTop,
        });
      }

      const nextActive = resolveActiveTurnIdFromPositions(
        entries,
        container.scrollTop,
        container.clientHeight,
        container.scrollHeight,
      );
      if (nextActive) {
        setActiveId((prev) => (prev === nextActive ? prev : nextActive));
      }
    },
    [items, scrollContainerRef],
  );

  // Sync active turn on scroll, container resize, and active path updates
  useEffect(() => {
    if (items.length < 2) {
      setIsOpen(false);
      return;
    }

    const container = scrollContainerRef.current;
    if (!container) return;

    const scheduleSync = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        syncActiveTurn(false);
      });
    };

    // Initial measurement after DOM commit
    const initRaf = window.requestAnimationFrame(() => {
      syncActiveTurn(true);
    });

    container.addEventListener("scroll", scheduleSync, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleSync);
      resizeObserver.observe(container);
    }

    return () => {
      window.cancelAnimationFrame(initRaf);
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      container.removeEventListener("scroll", scheduleSync);
      resizeObserver?.disconnect();
    };
  }, [items, scrollContainerRef, syncActiveTurn]);

  // Keep active row visible inside the popover list when opened
  useEffect(() => {
    if (!isOpen || !activeId) return;
    const listEl = popoverListRef.current;
    if (!listEl) return;
    const activeBtn = listEl.querySelector<HTMLElement>('[aria-current="location"]');
    if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
      activeBtn.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen, activeId]);

  useEffect(() => {
    return () => {
      cancelScheduledClose();
    };
  }, [cancelScheduledClose]);

  if (items.length < 2) {
    return null;
  }

  const effectiveActiveId =
    activeId && items.some((it) => it.id === activeId)
      ? activeId
      : items[items.length - 1]!.id;

  const handleSelectTurn = (nodeId: string) => {
    clickLockUntilRef.current = Date.now() + CLICK_LOCK_MS;
    setActiveId(nodeId);
    onJumpToTurn(nodeId);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      cancelScheduledClose();
      setIsOpen(false);
    }
  };

  const handleBlur = (event: FocusEvent) => {
    const nextFocused = event.relatedTarget as Node | null;
    if (!nextFocused || !navRef.current?.contains(nextFocused)) {
      scheduleClosePopover();
    }
  };

  return (
    <nav
      ref={navRef}
      class={`prism-chat-nav ${isOpen ? "is-open" : ""}`}
      aria-label={t("chatNav.aria")}
      onMouseEnter={openPopover}
      onMouseLeave={scheduleClosePopover}
      onFocusIn={openPopover}
      onFocusOut={handleBlur}
      onKeyDown={handleKeyDown}
    >
      {isOpen && (
        <div
          class="prism-chat-nav-popover"
          role="region"
          aria-label={t("chatNav.aria")}
        >
          <div ref={popoverListRef} class="prism-chat-nav-popover-list">
            {items.map((item) => {
              const isActive = item.id === effectiveActiveId;
              return (
                <button
                  key={item.id}
                  type="button"
                  class={`prism-chat-nav-item ${isActive ? "is-active" : ""}`}
                  aria-current={isActive ? "location" : undefined}
                  title={item.fullText}
                  onClick={() => handleSelectTurn(item.id)}
                >
                  <span class="prism-chat-nav-item-text">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div class="prism-chat-nav-rail">
        {items.map((item) => {
          const isActive = item.id === effectiveActiveId;
          return (
            <button
              key={item.id}
              type="button"
              class={`prism-chat-nav-tick-btn ${isActive ? "is-active" : ""}`}
              aria-label={t("chatNav.jumpToTurn", {
                index: item.turnIndex,
                label: item.label,
              })}
              aria-current={isActive ? "location" : undefined}
              title={item.fullText}
              onClick={() => handleSelectTurn(item.id)}
            >
              <span class="prism-chat-nav-tick" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export const ChatTurnNavigator = memo(ChatTurnNavigatorImpl);
