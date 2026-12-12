import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { getLocalizedSkillDisplay, getSkillCategoryLabel, type I18nKey, type ResolvedUiLocale } from "../../core/i18n";
import {
  SKILL_CATEGORY_LABELS,
  SKILL_COLOR_PALETTE,
  SKILL_TEMPLATE_VARIABLES,
  detectUnsafeSkillSyntax,
  normalizeSkillCategory,
  normalizeSkillColor,
  normalizeSkillOutputMode,
  normalizeSkillPosition,
  resolveSkillAccentColor,
  slugifySkillTrigger,
  validateAutoTriggerRule,
} from "../../core/skills";
import type { PrismSkill, SkillCategory, SkillOutputMode } from "../../core/types";
import { createUuid } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import { AlertTriangleIcon, CloseIcon, SparklesIcon, ZapIcon } from "./Icons";
import { PrismSelect } from "./PrismSelect";

export interface SkillEditorModalProps {
  /** Pass an existing skill to edit, or `null` to create a brand-new custom skill */
  skill: PrismSkill | null;
  platform?: "mac" | "win" | "linux";
  onClose: () => void;
  onSave: (skill: PrismSkill) => void;
  /** Optional Save & Run handler (`Cmd/Ctrl + R` — FR-47.1) */
  onSaveAndRun?: (skill: PrismSkill) => void;
}

interface SkillFormState {
  id: string;
  isNew: boolean;
  name: string;
  trigger: string;
  description: string;
  category: SkillCategory;
  allowedToolsText: string;
  disableTools: boolean;
  color: string;
  positionText: string;
  pinnedToRibbon: boolean;
  isolated: boolean;
  autoTrigger: string;
  outputMode: SkillOutputMode;
  fallbackContext: boolean;
  fallbackAllowClipboard: boolean;
  instructions: string;
  enabled: boolean;
  source: "builtin" | "user";
  /** Canonical name/description prior to localization so unchanged built-in fields keep dynamic locale switching */
  canonicalName?: string;
  canonicalDescription?: string;
  initialDisplayName?: string;
  initialDisplayDescription?: string;
}

function buildInitialDraft(skill: PrismSkill | null, locale: ResolvedUiLocale): SkillFormState {
  if (!skill) {
    return {
      id: `skill-${createUuid().slice(0, 8)}`,
      isNew: true,
      name: "",
      trigger: "",
      description: "",
      category: "custom",
      allowedToolsText: "",
      disableTools: false,
      color: "",
      positionText: "",
      pinnedToRibbon: true,
      isolated: false,
      autoTrigger: "",
      outputMode: "chat",
      fallbackContext: false,
      fallbackAllowClipboard: false,
      instructions: "",
      enabled: true,
      source: "user",
    };
  }
  const display = getLocalizedSkillDisplay(skill, locale);
  return {
    id: skill.id,
    isNew: false,
    name: display.name,
    trigger: skill.trigger,
    description: display.description,
    category: normalizeSkillCategory(skill.category, skill.source),
    allowedToolsText: (skill.allowedTools ?? []).join(", "),
    disableTools: Boolean(skill.disableTools),
    color: normalizeSkillColor(skill.color) ?? "",
    positionText: typeof skill.position === "number" ? String(skill.position) : "",
    pinnedToRibbon: Boolean(skill.pinnedToRibbon),
    isolated: Boolean(skill.isolated),
    autoTrigger: skill.autoTrigger ?? "",
    outputMode: normalizeSkillOutputMode(skill.outputMode) ?? "chat",
    fallbackContext: Boolean(skill.fallbackContext || skill.fallbackAllowClipboard),
    fallbackAllowClipboard: Boolean(skill.fallbackAllowClipboard),
    instructions: skill.instructions,
    enabled: skill.enabled,
    source: skill.source,
    canonicalName: skill.name,
    canonicalDescription: skill.description,
    initialDisplayName: display.name,
    initialDisplayDescription: display.description,
  };
}

export function SkillEditorModal({
  skill,
  platform = "mac",
  onClose,
  onSave,
  onSaveAndRun,
}: SkillEditorModalProps): JSX.Element {
  const { t, locale } = useI18n();
  const [draft, setDraft] = useState<SkillFormState>(() => buildInitialDraft(skill, locale));
  const [customColorInput, setCustomColorInput] = useState<string>(
    () => normalizeSkillColor(skill?.color) ?? "",
  );
  const nameInputRef = useRef<HTMLInputElement>(null);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const next = buildInitialDraft(skill, locale);
    setDraft(next);
    setCustomColorInput(next.color);
    nameInputRef.current?.focus();
  }, [skill?.id, locale]);

  const autoTriggerCheck = useMemo(
    () => validateAutoTriggerRule(draft.autoTrigger),
    [draft.autoTrigger],
  );
  const unsafeExpressions = useMemo(
    () => detectUnsafeSkillSyntax(draft.instructions),
    [draft.instructions],
  );

  const canSubmit = Boolean(
    draft.name.trim() && draft.instructions.trim() && autoTriggerCheck.valid,
  );

  const buildSkillPayload = useCallback((): PrismSkill | null => {
    if (!draft.name.trim() || !draft.instructions.trim()) return null;
    const rule = validateAutoTriggerRule(draft.autoTrigger);
    if (!rule.valid) return null;

    const slug = slugifySkillTrigger(draft.trigger || draft.name);
    const allowedTools = draft.allowedToolsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const color = normalizeSkillColor(draft.color);
    const position = normalizeSkillPosition(draft.positionText);
    const trimmedName = draft.name.trim();
    const trimmedDesc = draft.description.trim();
    const savedName =
      draft.source === "builtin" &&
      draft.canonicalName &&
      trimmedName === draft.initialDisplayName
        ? draft.canonicalName
        : trimmedName || "Custom Skill";
    const savedDescription =
      draft.source === "builtin" &&
      draft.canonicalDescription &&
      trimmedDesc === draft.initialDisplayDescription
        ? draft.canonicalDescription
        : trimmedDesc || "Custom research skill";

    return {
      id: draft.id,
      name: savedName,
      slug,
      trigger: `/${slug}`,
      description: savedDescription,
      category: draft.category,
      instructions: draft.instructions.trim() || "Follow user request carefully.",
      allowedTools: !draft.disableTools && allowedTools.length > 0 ? allowedTools : undefined,
      ...(draft.disableTools ? { disableTools: true } : {}),
      ...(color ? { color } : {}),
      ...(typeof position === "number" ? { position } : {}),
      ...(draft.pinnedToRibbon ? { pinnedToRibbon: true } : { pinnedToRibbon: false }),
      ...(draft.isolated ? { isolated: true } : {}),
      ...(rule.kind !== "none" ? { autoTrigger: rule.normalized } : {}),
      ...(draft.outputMode !== "chat" ? { outputMode: draft.outputMode } : {}),
      ...(draft.fallbackContext || draft.fallbackAllowClipboard ? { fallbackContext: true } : {}),
      ...(draft.fallbackContext && draft.fallbackAllowClipboard
        ? { fallbackAllowClipboard: true }
        : {}),
      enabled: draft.enabled,
      source: draft.source,
      updatedAt: Date.now(),
    };
  }, [draft]);

  const triggerSave = useCallback(() => {
    const payload = buildSkillPayload();
    if (!payload) return;
    onSave(payload);
  }, [buildSkillPayload, onSave]);

  const triggerSaveAndRun = useCallback(() => {
    const payload = buildSkillPayload();
    if (!payload) return;
    if (onSaveAndRun) {
      onSaveAndRun(payload);
    } else {
      onSave(payload);
    }
  }, [buildSkillPayload, onSave, onSaveAndRun]);

  // Modal keyboard shortcuts: Esc (respecting open PrismSelect first), Cmd/Ctrl+S, Cmd/Ctrl+R
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        if (document.querySelector(".prism-select-menu")) return;
        event.preventDefault();
        onClose();
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey) return;
      const lower = event.key.toLowerCase();
      if (lower === "s") {
        event.preventDefault();
        triggerSave();
      } else if (lower === "r" && onSaveAndRun) {
        event.preventDefault();
        triggerSaveAndRun();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, onSaveAndRun, triggerSave, triggerSaveAndRun]);

  const insertVariableToken = (token: string) => {
    const el = instructionsRef.current;
    if (!el) {
      setDraft((prev) => ({
        ...prev,
        instructions: prev.instructions ? `${prev.instructions}\n${token}` : token,
      }));
      return;
    }
    const start = el.selectionStart ?? draft.instructions.length;
    const end = el.selectionEnd ?? start;
    const nextText =
      draft.instructions.slice(0, start) + token + draft.instructions.slice(end);
    setDraft((prev) => ({ ...prev, instructions: nextText }));
    window.requestAnimationFrame(() => {
      el.focus();
      const nextPos = start + token.length;
      el.setSelectionRange(nextPos, nextPos);
    });
  };

  const previewTrigger =
    draft.trigger.trim() || draft.name.trim()
      ? `/${slugifySkillTrigger(draft.trigger || draft.name)}`
      : null;

  const effectiveAccent = resolveSkillAccentColor({
    color: draft.color || undefined,
    category: draft.category,
    source: draft.source,
  });

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    triggerSave();
  };

  return (
    <div
      class="prism-settings-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        class="prism-settings-modal prism-skill-editor-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prism-skill-editor-title"
      >
        <div class="prism-settings-modal-head">
          <div class="prism-settings-modal-head-main">
            <span
              class="prism-settings-modal-icon"
              style={{
                borderColor: effectiveAccent,
                color: effectiveAccent,
              }}
              aria-hidden="true"
            >
              <SparklesIcon size={14} />
            </span>
            <h2 id="prism-skill-editor-title" class="prism-settings-modal-title">
              {draft.isNew ? t("skills.newModalTitle") : t("skills.editModalTitle")}
            </h2>
            {previewTrigger && (
              <code class="prism-skill-trig-code">
                <span
                  class="prism-skill-color-dot"
                  style={{ backgroundColor: effectiveAccent }}
                  aria-hidden="true"
                />
                {previewTrigger}
              </code>
            )}
            <span class={`prism-skill-pill ${draft.source === "user" ? "is-custom" : ""}`}>
              {draft.source === "builtin" ? t("common.builtin") : t("common.custom")}
            </span>
          </div>
          <button
            type="button"
            class="prism-settings-modal-close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <form class="prism-settings-modal-form" onSubmit={handleSubmit}>
          <div class="prism-settings-modal-body">
            <div class="prism-eco-grid">
              <label class="prism-field">
                <span class="prism-field-label">{t("skills.skillName")}</span>
                <input
                  ref={nameInputRef}
                  type="text"
                  class="prism-input"
                  required
                  placeholder={t("skills.skillNamePh")}
                  value={draft.name}
                  onInput={(e) =>
                    setDraft({
                      ...draft,
                      name: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
              </label>
              <label class="prism-field">
                <span class="prism-field-label">{t("skills.slashTrigger")}</span>
                <input
                  type="text"
                  class="prism-input prism-input-mono"
                  placeholder="/review-matrix"
                  value={draft.trigger}
                  onInput={(e) =>
                    setDraft({
                      ...draft,
                      trigger: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
              </label>
            </div>

            <label class="prism-field">
              <span class="prism-field-label">{t("skills.description")}</span>
              <input
                type="text"
                class="prism-input"
                placeholder={t("skills.descriptionPh")}
                value={draft.description}
                onInput={(e) =>
                  setDraft({
                    ...draft,
                    description: (e.currentTarget as HTMLInputElement).value,
                  })
                }
              />
            </label>

            <div class="prism-eco-grid">
              <div class="prism-field">
                <span class="prism-field-label">{t("skills.category")}</span>
                <PrismSelect
                  value={draft.category}
                  ariaLabel={t("skills.category")}
                  options={(Object.keys(SKILL_CATEGORY_LABELS) as SkillCategory[]).map((cat) => ({
                    value: cat,
                    label: getSkillCategoryLabel(cat, locale),
                  }))}
                  onChange={(val) =>
                    setDraft({
                      ...draft,
                      category: val as SkillCategory,
                    })
                  }
                />
              </div>
              <div class="prism-field">
                <span class="prism-field-label">{t("skills.outputModeLabel")}</span>
                <PrismSelect
                  value={draft.outputMode}
                  ariaLabel={t("skills.outputModeLabel")}
                  options={[
                    { value: "chat", label: t("skills.outputModeChat") },
                    { value: "note_insert", label: t("skills.outputModeNoteInsert") },
                    { value: "note_replace", label: t("skills.outputModeNoteReplace") },
                  ]}
                  onChange={(val) =>
                    setDraft({
                      ...draft,
                      outputMode: (normalizeSkillOutputMode(val) ?? "chat") as SkillOutputMode,
                    })
                  }
                />
              </div>
            </div>

            {/* Color swatch palette + Position rank */}
            <div class="prism-eco-grid">
              <div class="prism-field">
                <span class="prism-field-label">{t("skills.colorLabel")}</span>
                <div class="prism-skill-color-row">
                  {SKILL_COLOR_PALETTE.map((swatch) => {
                    const active = draft.color.toUpperCase() === swatch.hex;
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        class={`prism-skill-swatch ${active ? "is-active" : ""}`}
                        style={{ backgroundColor: swatch.hex }}
                        title={`${swatch.name} (${swatch.hex})`}
                        aria-label={`${swatch.name} ${swatch.hex}`}
                        aria-pressed={active}
                        onClick={() => {
                          setDraft({ ...draft, color: swatch.hex });
                          setCustomColorInput(swatch.hex);
                        }}
                      />
                    );
                  })}
                  <input
                    type="text"
                    class={`prism-input prism-input-mono prism-skill-hex-input ${
                      customColorInput.trim() && !normalizeSkillColor(customColorInput)
                        ? "is-invalid"
                        : ""
                    }`}
                    aria-label={t("skills.colorLabel")}
                    placeholder={t("skills.colorCustomPh")}
                    maxLength={7}
                    value={customColorInput}
                    onInput={(e) => {
                      const val = (e.currentTarget as HTMLInputElement).value;
                      setCustomColorInput(val);
                      const normalized = normalizeSkillColor(val);
                      if (normalized) {
                        setDraft((prev) => ({ ...prev, color: normalized }));
                      } else if (!val.trim()) {
                        setDraft((prev) => ({ ...prev, color: "" }));
                      }
                    }}
                  />
                  {draft.color && (
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => {
                        setDraft({ ...draft, color: "" });
                        setCustomColorInput("");
                      }}
                    >
                      {t("skills.colorClear")}
                    </button>
                  )}
                </div>
              </div>

              <label class="prism-field">
                <span class="prism-field-label">{t("skills.positionLabel")}</span>
                <input
                  type="number"
                  class="prism-input"
                  min={0}
                  max={9999}
                  placeholder={t("skills.positionPh")}
                  value={draft.positionText}
                  onInput={(e) =>
                    setDraft({
                      ...draft,
                      positionText: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
              </label>
            </div>

            {/* Recommended Tools & Auto-Trigger */}
            <div class="prism-eco-grid">
              <label class="prism-field">
                <span class="prism-field-label">{t("skills.recTools")}</span>
                <input
                  type="text"
                  class="prism-input prism-input-mono"
                  disabled={draft.disableTools}
                  placeholder={
                    draft.disableTools
                      ? t("skills.recToolsDisabledPh")
                      : "read_paper_pages, semantic_search_library, create_note"
                  }
                  value={draft.allowedToolsText}
                  onInput={(e) =>
                    setDraft({
                      ...draft,
                      allowedToolsText: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
              </label>

              <label class="prism-field">
                <div class="prism-field-label-row">
                  <span class="prism-field-label">{t("skills.autoTriggerLabel")}</span>
                  {draft.autoTrigger.trim() && (
                    <span
                      class={`prism-skill-trigger-status ${
                        autoTriggerCheck.valid ? "is-ok" : "is-err"
                      }`}
                    >
                      {autoTriggerCheck.valid
                        ? autoTriggerCheck.kind === "regex"
                          ? t("skills.autoTriggerValidRegex")
                          : autoTriggerCheck.kind === "keywords"
                            ? t("skills.autoTriggerValidKeywords", {
                                count: autoTriggerCheck.phrases.length,
                              })
                            : ""
                        : t("skills.autoTriggerInvalid", { reason: autoTriggerCheck.reason })}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  class={`prism-input prism-input-mono ${
                    !autoTriggerCheck.valid ? "is-invalid" : ""
                  }`}
                  placeholder={t("skills.autoTriggerPh")}
                  value={draft.autoTrigger}
                  onInput={(e) =>
                    setDraft({
                      ...draft,
                      autoTrigger: (e.currentTarget as HTMLInputElement).value,
                    })
                  }
                />
                <span class="prism-field-hint">{t("skills.autoTriggerHint")}</span>
              </label>
            </div>

            {/* Compact Execution Toggles */}
            <div class="prism-modal-option-row prism-skill-toggles-grid">
              <label class="prism-toggle-inline">
                <span class="prism-toggle-switch is-sm">
                  <input
                    type="checkbox"
                    checked={draft.pinnedToRibbon}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        pinnedToRibbon: (e.currentTarget as HTMLInputElement).checked,
                      })
                    }
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
                <span>{t("skills.pinToRibbonToggle")}</span>
              </label>

              <label class="prism-toggle-inline">
                <span class="prism-toggle-switch is-sm">
                  <input
                    type="checkbox"
                    checked={draft.isolated}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        isolated: (e.currentTarget as HTMLInputElement).checked,
                      })
                    }
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
                <span>{t("skills.isolatedToggle")}</span>
              </label>

              <label class="prism-toggle-inline">
                <span class="prism-toggle-switch is-sm">
                  <input
                    type="checkbox"
                    checked={draft.disableTools}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        disableTools: (e.currentTarget as HTMLInputElement).checked,
                      })
                    }
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
                <span>{t("skills.noToolsToggle")}</span>
              </label>

              <label class="prism-toggle-inline" title={t("skills.fallbackContextHint")}>
                <span class="prism-toggle-switch is-sm">
                  <input
                    type="checkbox"
                    checked={draft.fallbackContext}
                    onChange={(e) => {
                      const next = (e.currentTarget as HTMLInputElement).checked;
                      setDraft({
                        ...draft,
                        fallbackContext: next,
                        ...(next ? {} : { fallbackAllowClipboard: false }),
                      });
                    }}
                  />
                  <span class="prism-toggle-track" aria-hidden="true" />
                </span>
                <span>{t("skills.fallbackContextToggle")}</span>
              </label>

              {draft.fallbackContext && (
                <label class="prism-toggle-inline" title={t("skills.fallbackClipboardHint")}>
                  <span class="prism-toggle-switch is-sm">
                    <input
                      type="checkbox"
                      checked={draft.fallbackAllowClipboard}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          fallbackAllowClipboard: (e.currentTarget as HTMLInputElement).checked,
                        })
                      }
                    />
                    <span class="prism-toggle-track" aria-hidden="true" />
                  </span>
                  <span>{t("skills.fallbackClipboardToggle")}</span>
                </label>
              )}
            </div>

            {/* Safe Declarative Context Variables Picker + Instructions */}
            <div class="prism-field">
              <div class="prism-field-label-row">
                <span class="prism-field-label">{t("skills.instructionsLabel")}</span>
                <span class="prism-field-hint">{t("skills.instructionsHint")}</span>
              </div>

              <div class="prism-skill-vars-bar" aria-label={t("skills.templateVarsLabel")}>
                <span class="prism-skill-vars-label">{t("skills.templateVarsLabel")}</span>
                <div class="prism-skill-vars-chips">
                  {SKILL_TEMPLATE_VARIABLES.map((spec) => (
                    <button
                      key={spec.name}
                      type="button"
                      class="prism-skill-var-chip"
                      title={t(`skills.var.${spec.name}` as I18nKey)}
                      onClick={() => insertVariableToken(spec.token)}
                    >
                      <code>{spec.token}</code>
                    </button>
                  ))}
                </div>
              </div>

              {unsafeExpressions.length > 0 && (
                <div class="prism-skill-unsafe-warn" role="alert">
                  <AlertTriangleIcon size={13} />
                  <span>
                    {t("skills.unsafeSyntaxWarn", { expr: unsafeExpressions.slice(0, 2).join(", ") })}
                  </span>
                </div>
              )}

              <textarea
                ref={instructionsRef}
                class="prism-input prism-input-area prism-input-mono prism-skill-instructions-area"
                rows={8}
                required
                placeholder={t("skills.instructionsPh")}
                value={draft.instructions}
                onInput={(e) =>
                  setDraft({
                    ...draft,
                    instructions: (e.currentTarget as HTMLTextAreaElement).value,
                  })
                }
              />
            </div>
          </div>

          <div class="prism-settings-modal-foot">
            <span class="prism-settings-modal-foot-hint">
              {onSaveAndRun
                ? platform === "mac"
                  ? t("skills.shortcutHintMac")
                  : t("skills.shortcutHintOther")
                : t("skills.escHint")}
            </span>
            <div class="prism-settings-modal-foot-actions">
              <button type="button" class="prism-btn-secondary" onClick={onClose}>
                {t("common.cancel")}
              </button>
              {onSaveAndRun && (
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  disabled={!canSubmit}
                  onClick={triggerSaveAndRun}
                >
                  <ZapIcon size={12} />
                  <span>{t("skills.saveAndRunBtn")}</span>
                </button>
              )}
              <button type="submit" class="prism-btn-primary" disabled={!canSubmit}>
                {t("skills.saveSkillBtn")}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
