import type { JSX } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { getLocalizedSkillDisplay } from "../../core/i18n";
import { getPinnedRibbonSkills, resolveSkillAccentColor } from "../../core/skills";
import type { PrismSkill, SkillRibbonLayout } from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CloseIcon,
  EditIcon,
  SparklesIcon,
} from "./Icons";

export interface QuickSkillRibbonProps {
  skills: PrismSkill[];
  visible: boolean;
  layout: SkillRibbonLayout;
  disabled?: boolean;
  onRunSkill: (skill: PrismSkill, options?: { attachOnly?: boolean }) => void;
  onEditSkill: (skill: PrismSkill) => void;
  onToggleVisible: (nextVisible: boolean) => void;
  onToggleLayout: (nextLayout: SkillRibbonLayout) => void;
}

/**
 * Persistent Color-Coded Quick Skill Ribbon rendered cleanly above the composer (`FR-47.1`).
 * - Always accessible during active chats (not only on the empty Welcome screen)
 * - Supports Scrollable single-row vs. Wrapped multi-row layout
 * - Click to run immediately, Shift+Click to attach into composer, Right-click / Alt+Click / hover pencil to edit inline
 */
export function QuickSkillRibbon({
  skills,
  visible,
  layout,
  disabled = false,
  onRunSkill,
  onEditSkill,
  onToggleVisible,
  onToggleLayout,
}: QuickSkillRibbonProps): JSX.Element | null {
  const { t, locale } = useI18n();
  const chipsRef = useRef<HTMLDivElement>(null);
  const pinnedSkills = useMemo(() => getPinnedRibbonSkills(skills), [skills]);

  const handleWheelScroll = (e: WheelEvent) => {
    if (layout !== "scroll") return;
    const el = chipsRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    }
  };

  if (pinnedSkills.length === 0) {
    return null;
  }

  if (!visible) {
    return (
      <div class="prism-skill-ribbon-collapsed">
        <button
          type="button"
          class="prism-skill-ribbon-expand-btn"
          aria-expanded={false}
          title={t("skills.ribbonToggleShow")}
          onClick={() => onToggleVisible(true)}
        >
          <SparklesIcon size={10} />
          <span>{t("skills.ribbonCollapsedLabel", { count: pinnedSkills.length })}</span>
          <ChevronRightIcon size={10} />
        </button>
      </div>
    );
  }

  return (
    <div
      class={`prism-skill-ribbon is-${layout}`}
      role="toolbar"
      aria-label={t("skills.ribbonAria")}
    >
      <div
        ref={chipsRef}
        class="prism-skill-ribbon-chips"
        onWheel={handleWheelScroll}
      >
        {pinnedSkills.map((skill) => {
          const accent = resolveSkillAccentColor(skill);
          const display = getLocalizedSkillDisplay(skill, locale);
          const chipStyle = { "--prism-skill-accent": accent } as Record<string, string>;
          return (
            <div
              key={skill.id}
              class={`prism-skill-ribbon-chip-wrap ${disabled ? "is-disabled" : ""}`}
              style={chipStyle}
            >
              <button
                type="button"
                class="prism-skill-ribbon-chip"
                disabled={disabled}
                title={t("skills.ribbonChipHint", { desc: `${display.name} (${skill.trigger}) — ${display.description}` })}
                onClick={(e) => {
                  if (e.altKey) {
                    e.preventDefault();
                    onEditSkill(skill);
                    return;
                  }
                  onRunSkill(skill, { attachOnly: e.shiftKey });
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onEditSkill(skill);
                }}
              >
                <span
                  class="prism-skill-ribbon-dot"
                  style={{ backgroundColor: accent }}
                  aria-hidden="true"
                />
                <span class="prism-skill-ribbon-label">{display.name}</span>
                {skill.isolated && (
                  <span
                    class="prism-skill-ribbon-iso-dot"
                    title={t("skills.isolatedBadge")}
                    aria-hidden="true"
                  />
                )}
              </button>
              <button
                type="button"
                class="prism-skill-ribbon-edit-btn"
                title={t("skills.ribbonEditBtnAria", { name: display.name })}
                aria-label={t("skills.ribbonEditBtnAria", { name: display.name })}
                onClick={(e) => {
                  e.stopPropagation();
                  onEditSkill(skill);
                }}
              >
                <EditIcon size={9} />
              </button>
            </div>
          );
        })}
      </div>

      <div class="prism-skill-ribbon-controls">
        <button
          type="button"
          class="prism-skill-ribbon-ctrl-btn"
          title={
            layout === "scroll"
              ? t("skills.ribbonLayoutSwitchToWrap")
              : t("skills.ribbonLayoutSwitchToScroll")
          }
          aria-label={
            layout === "scroll"
              ? t("skills.ribbonLayoutSwitchToWrap")
              : t("skills.ribbonLayoutSwitchToScroll")
          }
          aria-pressed={layout === "wrap"}
          onClick={() => onToggleLayout(layout === "scroll" ? "wrap" : "scroll")}
        >
          {layout === "scroll" ? <ChevronDownIcon size={11} /> : <ChevronUpIcon size={11} />}
        </button>
        <button
          type="button"
          class="prism-skill-ribbon-ctrl-btn"
          title={t("skills.ribbonToggleHide")}
          aria-label={t("skills.ribbonToggleHide")}
          aria-expanded={true}
          onClick={() => onToggleVisible(false)}
        >
          <CloseIcon size={10} />
        </button>
      </div>
    </div>
  );
}
