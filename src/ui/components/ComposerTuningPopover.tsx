import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import {
  checkSamplingBypassedByReasoning,
  SAMPLING_PRESET_TEMPERATURES,
} from "../../core/sampling";
import type {
  ProviderProfileSummary,
  ReasoningEffort,
  SamplingPresetId,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import { SlidersIcon } from "./Icons";

interface ComposerTuningPopoverProps {
  open: boolean;
  disabled?: boolean;
  activeProvider: ProviderProfileSummary | null;
  activeReasoningEffort?: ReasoningEffort;
  samplingPreset: SamplingPresetId;
  singleTurnIsolated: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onChangeSamplingPreset: (preset: SamplingPresetId) => void;
  onToggleSingleTurnIsolated: (enabled: boolean) => void;
  onOpenProviderSettings: () => void;
}

const PRESET_ORDER: readonly SamplingPresetId[] = ["default", "precise", "balanced", "creative"];

export function ComposerTuningPopover({
  open,
  disabled,
  activeProvider,
  activeReasoningEffort,
  samplingPreset,
  singleTurnIsolated,
  onToggleOpen,
  onClose,
  onChangeSamplingPreset,
  onToggleSingleTurnIsolated,
  onOpenProviderSettings,
}: ComposerTuningPopoverProps): JSX.Element {
  const { t } = useI18n();
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (wrapRef.current && target && !wrapRef.current.contains(target)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  const bypassCheck = activeProvider
    ? checkSamplingBypassedByReasoning({
        profile: activeProvider,
        capabilities: activeProvider.capabilities,
        reasoningEffort: activeReasoningEffort,
        apiStyle: activeProvider.apiStyle,
      })
    : { bypassed: false };

  const hasProfileSampling = Boolean(
    activeProvider &&
      (typeof activeProvider.temperature === "number" ||
        typeof activeProvider.topP === "number" ||
        typeof activeProvider.maxOutputTokens === "number"),
  );

  const hasActiveOverride = samplingPreset !== "default" || singleTurnIsolated;

  const profileDefaultsSummary = activeProvider
    ? [
        typeof activeProvider.temperature === "number"
          ? `T=${activeProvider.temperature}`
          : null,
        typeof activeProvider.topP === "number" ? `P=${activeProvider.topP}` : null,
        typeof activeProvider.maxOutputTokens === "number"
          ? `Max=${activeProvider.maxOutputTokens}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  const presetLabel = (id: SamplingPresetId): string => {
    switch (id) {
      case "precise":
        return t("sampling.presetPrecise");
      case "balanced":
        return t("sampling.presetBalanced");
      case "creative":
        return t("sampling.presetCreative");
      default:
        return t("sampling.presetDefault");
    }
  };

  return (
    <div ref={wrapRef} class="prism-tuning-menu-wrap">
      <button
        type="button"
        class={`prism-composer-tool-btn prism-tuning-btn ${
          open || hasActiveOverride ? "is-active" : ""
        }`}
        title={
          bypassCheck.bypassed && (samplingPreset !== "default" || hasProfileSampling)
            ? t("sampling.bypassedByReasoningTooltip")
            : t("sampling.tuningButtonTooltip")
        }
        aria-label={t("sampling.tuningButtonAria")}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={onToggleOpen}
      >
        <SlidersIcon size={13} />
        {hasActiveOverride && <span class="prism-tuning-active-dot" aria-hidden="true" />}
      </button>

      {open && (
        <div
          class="prism-tuning-popover"
          role="dialog"
          aria-label={t("sampling.popoverAria")}
        >
          <div class="prism-tuning-section">
            <div class="prism-tuning-section-head">
              <span class="prism-tuning-title">{t("sampling.sectionTitle")}</span>
              <span class="prism-tuning-sub">{t("sampling.perTurnLabel")}</span>
            </div>

            <div class="prism-tuning-preset-grid" role="radiogroup" aria-label={t("sampling.sectionTitle")}>
              {PRESET_ORDER.map((presetId) => {
                const isSelected = samplingPreset === presetId;
                const valText =
                  presetId === "default"
                    ? hasProfileSampling
                      ? t("sampling.profileShort")
                      : t("sampling.autoShort")
                    : SAMPLING_PRESET_TEMPERATURES[presetId].toFixed(1);
                return (
                  <button
                    key={presetId}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    class={`prism-tuning-preset-btn ${isSelected ? "is-active" : ""}`}
                    onClick={() => onChangeSamplingPreset(presetId)}
                  >
                    <span>{presetLabel(presetId)}</span>
                    <span class="prism-tuning-preset-val">{valText}</span>
                  </button>
                );
              })}
            </div>

            {hasProfileSampling && profileDefaultsSummary && (
              <div class="prism-tuning-profile-hint">
                {t("sampling.profileDefaultsHint", { summary: profileDefaultsSummary })}
              </div>
            )}

            {bypassCheck.bypassed && (
              <div
                class="prism-tuning-bypass-note"
                title={t("sampling.bypassedByReasoningTooltip")}
              >
                {t("sampling.bypassedByReasoningNotice")}
              </div>
            )}
          </div>

          <div class="prism-tuning-divider" />

          <div class="prism-tuning-section">
            <label class="prism-tuning-switch-row">
              <span class="prism-tuning-switch-copy">
                <span class="prism-tuning-switch-title">{t("isolated.toggleTitle")}</span>
                <span class="prism-tuning-switch-desc">{t("isolated.toggleDesc")}</span>
              </span>
              <span class="prism-toggle-switch">
                <input
                  type="checkbox"
                  checked={singleTurnIsolated}
                  onChange={(e) =>
                    onToggleSingleTurnIsolated((e.currentTarget as HTMLInputElement).checked)
                  }
                />
                <span class="prism-toggle-track" aria-hidden="true" />
              </span>
            </label>
          </div>

          <div class="prism-tuning-divider" />

          <div class="prism-tuning-footer">
            <button
              type="button"
              class="prism-inline-link"
              onClick={() => {
                onClose();
                onOpenProviderSettings();
              }}
            >
              {t("sampling.openProfileSettings")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
