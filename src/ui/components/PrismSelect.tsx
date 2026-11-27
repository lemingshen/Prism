import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useI18n } from "../i18nContext";
import { CheckIcon, CloseIcon, SearchIcon } from "./Icons";

export interface PrismSelectOption {
  value: string;
  label: string;
  /** Optional concise label shown inside the closed trigger button */
  triggerLabel?: string;
  /** Optional badge shown inside the closed trigger button (defaults to `badge` when omitted) */
  triggerBadge?: string;
  description?: string;
  badge?: string;
  /** Optional section header grouping consecutive options inside the dropdown menu */
  group?: string;
  /** Extra search text matched when menu filtering is enabled */
  searchText?: string;
  icon?: JSX.Element;
  disabled?: boolean;
}

export interface PrismSelectProps {
  value: string;
  options: PrismSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  /** Show an inline filter input at the top of the menu (defaults to auto when >= 10 options) */
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Minimum menu width in px before viewport clamping */
  minMenuWidth?: number;
  class?: string;
  onChange: (value: string) => void;
}

interface MenuCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  placement: "below" | "above";
}

function ChevronDownSvg({ rotated }: { rotated: boolean }): JSX.Element {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      class={`prism-select-chevron ${rotated ? "is-open" : ""}`}
    >
      <path
        d="M4 6.25L8 10.25L12 6.25"
        stroke="currentColor"
        stroke-width="1.65"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

/**
 * Custom accessible combobox/dropdown replacing native HTML `<select>` elements.
 * Eliminates Gecko/Zotero `chrome://` window native `<select>` popup rendering glitches
 * while maintaining consistent Zotero Light & Dark theming, provider grouping, optional
 * instant search filtering, keyboard navigation, and viewport-clamped placement.
 */
export function PrismSelect({
  value,
  options,
  placeholder,
  ariaLabel,
  disabled = false,
  size = "md",
  searchable,
  searchPlaceholder,
  minMenuWidth = 240,
  class: extraClass,
  onChange,
}: PrismSelectProps): JSX.Element {
  const { t } = useI18n();
  const effectivePlaceholder = placeholder ?? t("common.selectPlaceholder");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [filterQuery, setFilterQuery] = useState<string>("");
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const showSearch = searchable ?? options.length >= 10;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const visibleOptions = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return options;
    const tokens = q.split(/\s+/).filter(Boolean);
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.description ?? ""} ${opt.group ?? ""} ${opt.badge ?? ""} ${opt.searchText ?? ""}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [options, filterQuery]);

  const computeCoords = useCallback((): MenuCoords | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 640;
    const vh = window.innerHeight || 480;
    const margin = 10;
    const gap = 5;

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const openAbove = spaceBelow < 210 && spaceAbove > spaceBelow;
    const availHeight = openAbove ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(140, Math.min(340, Math.floor(availHeight)));

    const desiredWidth = Math.max(rect.width, Math.min(minMenuWidth, vw - margin * 2));
    const width = Math.min(desiredWidth, vw - margin * 2);
    // Align to right edge of trigger when menu is wider than trigger and near right viewport edge
    const rawLeft =
      rect.left + width > vw - margin
        ? Math.max(margin, rect.right - width)
        : rect.left;
    const left = Math.max(margin, Math.min(rawLeft, vw - width - margin));
    const top = openAbove ? rect.top - gap : rect.bottom + gap;

    return {
      top,
      left,
      width,
      maxHeight,
      placement: openAbove ? "above" : "below",
    };
  }, [minMenuWidth]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      setFilterQuery("");
      return;
    }
    setCoords(computeCoords());
    const idx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : options.findIndex((o) => !o.disabled));
  }, [open, computeCoords, options, value]);

  useEffect(() => {
    if (!open) return;
    if (showSearch) {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    const idx = visibleOptions.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : visibleOptions.findIndex((o) => !o.disabled));
  }, [filterQuery, open, visibleOptions, value]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleReposition = (event: Event) => {
      if (event.type === "scroll" && menuRef.current?.contains(event.target as Node | null)) {
        return;
      }
      const next = computeCoords();
      if (next) setCoords(next);
    };

    const handleWindowBlur = () => setOpen(false);

    document.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [open, computeCoords]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const itemEl = listRef.current?.querySelector<HTMLElement>(
      `[data-prism-opt-idx="${activeIndex}"]`,
    );
    itemEl?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const moveActive = (delta: 1 | -1) => {
    if (visibleOptions.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < visibleOptions.length; step += 1) {
      next = (next + delta + visibleOptions.length) % visibleOptions.length;
      if (!visibleOptions[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleSelectOption = (opt: PrismSelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }

    switch (event.key) {
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        break;
      case "ArrowDown":
        event.preventDefault();
        moveActive(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveActive(-1);
        break;
      case "Home": {
        event.preventDefault();
        const first = visibleOptions.findIndex((o) => !o.disabled);
        if (first >= 0) setActiveIndex(first);
        break;
      }
      case "End": {
        event.preventDefault();
        for (let i = visibleOptions.length - 1; i >= 0; i -= 1) {
          if (!visibleOptions[i]?.disabled) {
            setActiveIndex(i);
            break;
          }
        }
        break;
      }
      case "Enter": {
        event.preventDefault();
        const opt = visibleOptions[activeIndex];
        if (opt && !opt.disabled) {
          handleSelectOption(opt);
        }
        break;
      }
      case " ": {
        // Allow typing spaces inside the filter search input
        if (document.activeElement === searchInputRef.current) {
          return;
        }
        event.preventDefault();
        const opt = visibleOptions[activeIndex];
        if (opt && !opt.disabled) {
          handleSelectOption(opt);
        }
        break;
      }
      case "Tab":
        setOpen(false);
        break;
      default: {
        if (
          !showSearch &&
          event.key.length === 1 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey
        ) {
          const ch = event.key.toLowerCase();
          const start = (activeIndex + 1) % Math.max(1, visibleOptions.length);
          for (let offset = 0; offset < visibleOptions.length; offset += 1) {
            const idx = (start + offset) % visibleOptions.length;
            const opt = visibleOptions[idx];
            if (opt && !opt.disabled && opt.label.toLowerCase().startsWith(ch)) {
              setActiveIndex(idx);
              break;
            }
          }
        }
      }
    }
  };

  const displayLabel = selectedOption
    ? (selectedOption.triggerLabel ?? selectedOption.label)
    : effectivePlaceholder;
  const displayTriggerBadge = selectedOption
    ? (selectedOption.triggerBadge !== undefined
        ? selectedOption.triggerBadge
        : selectedOption.badge)
    : undefined;
  const isPlaceholder = !selectedOption || selectedOption.value === "";

  return (
    <div class={`prism-select-wrap size-${size} ${extraClass ?? ""}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        class={`prism-select-trigger ${open ? "is-open" : ""} ${isPlaceholder ? "is-placeholder" : ""}`}
        title={
          selectedOption
            ? selectedOption.description
              ? `${selectedOption.label} — ${selectedOption.description}`
              : selectedOption.label
            : effectivePlaceholder
        }
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
      >
        <span class="prism-select-value-col">
          {selectedOption?.icon && (
            <span class="prism-select-icon" aria-hidden="true">
              {selectedOption.icon}
            </span>
          )}
          <span class="prism-select-label">{displayLabel}</span>
          {displayTriggerBadge && (
            <span class="prism-select-trigger-badge">{displayTriggerBadge}</span>
          )}
        </span>
        <ChevronDownSvg rotated={open} />
      </button>

      {open && coords && (
        <div
          ref={menuRef}
          class={`prism-select-menu placement-${coords.placement}`}
          style={{
            top: `${coords.top}px`,
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            maxHeight: `${coords.maxHeight}px`,
          }}
        >
          {showSearch && (
            <div class="prism-select-search-bar">
              <SearchIcon size={12} class="prism-select-search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                class="prism-select-search-input"
                value={filterQuery}
                placeholder={searchPlaceholder ?? t("common.searchPlaceholder")}
                aria-label={searchPlaceholder ?? t("common.searchPlaceholder")}
                onInput={(e) => setFilterQuery((e.currentTarget as HTMLInputElement).value)}
                onKeyDown={handleKeyDown}
              />
              {filterQuery && (
                <button
                  type="button"
                  class="prism-select-search-clear"
                  title={t("common.clear")}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setFilterQuery("");
                    searchInputRef.current?.focus();
                  }}
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </div>
          )}

          <div
            ref={listRef}
            role="listbox"
            aria-label={ariaLabel ?? t("common.options")}
            class="prism-select-list"
            onMouseDown={(e) => {
              // Keep trigger/search focus stable while clicking options
              e.preventDefault();
            }}
          >
            {visibleOptions.length === 0 ? (
              <div class="prism-select-empty">{t("common.noOptions")}</div>
            ) : (
              visibleOptions.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === activeIndex;
                const prevGroup = idx > 0 ? visibleOptions[idx - 1]?.group : undefined;
                const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);
                const showDividerAfterAuto =
                  idx > 0 && !visibleOptions[idx - 1]?.group && Boolean(opt.group);

                return (
                  <div key={`${opt.value}-${idx}`} class="prism-select-item-slot">
                    {showDividerAfterAuto && <div class="prism-select-divider" />}
                    {showGroupHeader && (
                      <div class="prism-select-group-label" role="presentation">
                        {opt.group}
                      </div>
                    )}
                    <button
                      type="button"
                      role="option"
                      data-prism-opt-idx={idx}
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      class={`prism-select-option ${isSelected ? "is-selected" : ""} ${
                        isHighlighted ? "is-highlighted" : ""
                      }`}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIndex(idx);
                      }}
                      onClick={() => handleSelectOption(opt)}
                    >
                      <span class="prism-select-opt-main">
                        <span class="prism-select-opt-row">
                          {opt.icon && (
                            <span class="prism-select-icon" aria-hidden="true">
                              {opt.icon}
                            </span>
                          )}
                          <span class="prism-select-opt-label" title={opt.label}>
                            {opt.label}
                          </span>
                          {opt.badge && <span class="prism-select-opt-badge">{opt.badge}</span>}
                        </span>
                        {opt.description && (
                          <span class="prism-select-opt-desc" title={opt.description}>
                            {opt.description}
                          </span>
                        )}
                      </span>
                      <span class="prism-select-opt-check" aria-hidden="true">
                        {isSelected && <CheckIcon size={12} />}
                      </span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
