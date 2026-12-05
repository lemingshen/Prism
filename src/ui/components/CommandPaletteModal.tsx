import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  filterCommandPaletteItems,
  type CommandPaletteCategory,
  type CommandPaletteItem,
  type CommandPaletteSearchResult,
} from "../../core/commandPalette";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  CloseIcon,
  CommandIcon,
  HistoryIcon,
  NetworkIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  ZapIcon,
} from "./Icons";

interface CommandPaletteModalProps {
  open: boolean;
  items: CommandPaletteItem[];
  isMac: boolean;
  onClose: () => void;
  onSelect: (item: CommandPaletteItem) => void;
}

function renderHighlightedTitle(title: string, indices: number[]): JSX.Element {
  if (!indices || indices.length === 0) {
    return <span>{title}</span>;
  }
  const indexSet = new Set(indices);
  const segments: Array<{ text: string; match: boolean }> = [];
  for (let i = 0; i < title.length; i += 1) {
    const isMatch = indexSet.has(i);
    const last = segments[segments.length - 1];
    if (last && last.match === isMatch) {
      last.text += title[i];
    } else {
      segments.push({ text: title[i]!, match: isMatch });
    }
  }
  return (
    <span>
      {segments.map((seg, idx) =>
        seg.match ? (
          <mark key={idx} class="prism-cmd-match">
            {seg.text}
          </mark>
        ) : (
          <span key={idx}>{seg.text}</span>
        ),
      )}
    </span>
  );
}

export function CommandPaletteModal({
  open,
  items,
  isMac,
  onClose,
  onSelect,
}: CommandPaletteModalProps): JSX.Element | null {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => filterCommandPaletteItems(items, query, 50), [items, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(".prism-cmd-item.is-selected");
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, results.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) =>
          results.length > 0 ? (prev - 1 + results.length) % results.length : 0,
        );
        return;
      }
      if (event.key === "Enter") {
        const chosen = results[activeIndex]?.item;
        if (chosen) {
          event.preventDefault();
          onSelect(chosen);
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, results, activeIndex, onClose, onSelect]);

  if (!open) return null;

  const categoryLabels: Record<CommandPaletteCategory, string> = {
    actions: t("cmdPalette.groupActions"),
    skills: t("cmdPalette.groupSkills"),
    models: t("cmdPalette.groupModels"),
    effort: t("cmdPalette.groupEffort"),
    sessions: t("cmdPalette.groupSessions"),
    settings: t("cmdPalette.groupSettings"),
  };

  const renderCategoryIcon = (category: CommandPaletteCategory) => {
    switch (category) {
      case "actions":
        return <NetworkIcon size={12} />;
      case "skills":
        return <SparklesIcon size={12} />;
      case "models":
        return <ZapIcon size={12} />;
      case "effort":
        return <ZapIcon size={12} />;
      case "sessions":
        return <HistoryIcon size={12} />;
      case "settings":
        return <SettingsIcon size={12} />;
    }
  };

  // Group results preserving ranked order while showing group headings on transitions
  let lastCategory: CommandPaletteCategory | null = null;

  return (
    <div
      class="prism-cmd-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        class="prism-cmd-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("cmdPalette.ariaLabel")}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div class="prism-cmd-input-row">
          <SearchIcon size={14} class="prism-cmd-search-icon" />
          <input
            ref={inputRef}
            type="text"
            class="prism-cmd-input"
            value={query}
            placeholder={t("cmdPalette.placeholder")}
            aria-label={t("cmdPalette.placeholder")}
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          />
          <kbd class="prism-cmd-kbd-hint">{isMac ? "⌘K" : "Ctrl+K"}</kbd>
          <button
            type="button"
            class="prism-icon-btn prism-cmd-close-btn"
            title={t("common.close")}
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <CloseIcon size={13} />
          </button>
        </div>

        <div ref={listRef} class="prism-cmd-list" role="listbox">
          {results.length === 0 ? (
            <div class="prism-cmd-empty">{t("cmdPalette.empty", { query })}</div>
          ) : (
            results.map((entry: CommandPaletteSearchResult, idx: number) => {
              const showHeading = !query.trim() && entry.item.category !== lastCategory;
              lastCategory = entry.item.category;
              const isSelected = idx === activeIndex;
              return (
                <div key={entry.item.id}>
                  {showHeading && (
                    <div class="prism-cmd-group-heading">
                      {categoryLabels[entry.item.category]}
                    </div>
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    class={`prism-cmd-item ${isSelected ? "is-selected" : ""}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => {
                      onSelect(entry.item);
                      onClose();
                    }}
                  >
                    <span class="prism-cmd-item-icon">{renderCategoryIcon(entry.item.category)}</span>
                    <span class="prism-cmd-item-main">
                      <span class="prism-cmd-item-title">
                        {renderHighlightedTitle(entry.item.title, entry.titleMatchIndices)}
                      </span>
                      {entry.item.subtitle && (
                        <span class="prism-cmd-item-sub">{entry.item.subtitle}</span>
                      )}
                    </span>
                    <span class="prism-cmd-item-right">
                      {entry.item.badge && <span class="prism-cmd-badge">{entry.item.badge}</span>}
                      {entry.item.active && (
                        <span class="prism-cmd-active-check" aria-label="Active">
                          <CheckIcon size={12} />
                        </span>
                      )}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div class="prism-cmd-footer">
          <span class="prism-cmd-footer-hint">
            <CommandIcon size={11} />
            <span>{t("cmdPalette.footerNav")}</span>
          </span>
          <span class="prism-cmd-footer-count">
            {t("cmdPalette.resultsCount", { count: results.length })}
          </span>
        </div>
      </div>
    </div>
  );
}
