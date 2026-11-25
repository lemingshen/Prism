import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useI18n } from "../i18nContext";
import { CheckIcon } from "./Icons";

export interface PrismSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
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
 * while maintaining consistent Zotero Light & Dark theming, keyboard navigation,
 * and viewport-clamped placement across all pane and window widths.
 */
export function PrismSelect({
  value,
  options,
  placeholder,
  ariaLabel,
  disabled = false,
  size = "md",
  class: extraClass,
  onChange,
}: PrismSelectProps): JSX.Element {
  const { t } = useI18n();
  const effectivePlaceholder = placeholder ?? t("common.selectPlaceholder");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const computeCoords = useCallback((): MenuCoords | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 640;
    const vh = window.innerHeight || 480;
    const margin = 8;
    const gap = 5;

    const spaceBelow = vh - rect.bottom - margin - gap;
    const spaceAbove = rect.top - margin - gap;
    const openAbove = spaceBelow < 160 && spaceAbove > spaceBelow;
    const availHeight = openAbove ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(110, Math.min(280, Math.floor(availHeight)));

    const desiredWidth = Math.max(rect.width, Math.min(240, vw - margin * 2));
    const width = Math.min(desiredWidth, vw - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
    const top = openAbove ? rect.top - gap : rect.bottom + gap;

    return {
      top,
      left,
      width,
      maxHeight,
      placement: openAbove ? "above" : "below",
    };
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    setCoords(computeCoords());
    const idx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : options.findIndex((o) => !o.disabled));
  }, [open, computeCoords, options, value]);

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
    const itemEl = menuRef.current?.querySelector<HTMLElement>(
      `[data-prism-opt-idx="${activeIndex}"]`,
    );
    itemEl?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const moveActive = (delta: 1 | -1) => {
    if (options.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < options.length; step += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next]?.disabled) {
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
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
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
        const first = options.findIndex((o) => !o.disabled);
        if (first >= 0) setActiveIndex(first);
        break;
      }
      case "End": {
        event.preventDefault();
        for (let i = options.length - 1; i >= 0; i -= 1) {
          if (!options[i]?.disabled) {
            setActiveIndex(i);
            break;
          }
        }
        break;
      }
      case "Enter":
      case " ": {
        event.preventDefault();
        const opt = options[activeIndex];
        if (opt && !opt.disabled) {
          handleSelectOption(opt);
        }
        break;
      }
      case "Tab":
        setOpen(false);
        break;
      default: {
        if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
          const ch = event.key.toLowerCase();
          const start = (activeIndex + 1) % Math.max(1, options.length);
          for (let offset = 0; offset < options.length; offset += 1) {
            const idx = (start + offset) % options.length;
            const opt = options[idx];
            if (opt && !opt.disabled && opt.label.toLowerCase().startsWith(ch)) {
              setActiveIndex(idx);
              break;
            }
          }
        }
      }
    }
  };

  const displayLabel = selectedOption?.label ?? effectivePlaceholder;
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
          {selectedOption?.badge && (
            <span class="prism-select-trigger-badge">{selectedOption.badge}</span>
          )}
        </span>
        <ChevronDownSvg rotated={open} />
      </button>

      {open && coords && (
        <div
          ref={menuRef}
          role="listbox"
          aria-label={ariaLabel ?? t("common.options")}
          class={`prism-select-menu placement-${coords.placement}`}
          style={{
            top: `${coords.top}px`,
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            maxHeight: `${coords.maxHeight}px`,
          }}
          onMouseDown={(e) => {
            // Keep trigger focus stable while clicking options
            e.preventDefault();
          }}
        >
          {options.length === 0 ? (
            <div class="prism-select-empty">{t("common.noOptions")}</div>
          ) : (
            options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === activeIndex;
              return (
                <button
                  key={`${opt.value}-${idx}`}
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
                      <span class="prism-select-opt-label">{opt.label}</span>
                      {opt.badge && <span class="prism-select-opt-badge">{opt.badge}</span>}
                    </span>
                    {opt.description && (
                      <span class="prism-select-opt-desc">{opt.description}</span>
                    )}
                  </span>
                  <span class="prism-select-opt-check" aria-hidden="true">
                    {isSelected && <CheckIcon size={12} />}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
