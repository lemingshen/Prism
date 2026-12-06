import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { SlashCommandCandidate } from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BenchmarkIcon,
  CalculatorAuditIcon,
  CanvasIcon,
  CloseIcon,
  FieldPulseIcon,
  FlaskNotebookIcon,
  GlobeIcon,
  NetworkIcon,
  RadarIcon,
  SparklesIcon,
} from "./Icons";

interface SlashPickerProps {
  query: string;
  candidates: SlashCommandCandidate[];
  selectedIndex: number;
  onHoverIndex: (idx: number) => void;
  onSelect: (cmd: SlashCommandCandidate) => void;
  onClose: () => void;
}

export function SlashPicker({
  query,
  candidates,
  selectedIndex,
  onHoverIndex,
  onSelect,
  onClose,
}: SlashPickerProps): JSX.Element {
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const listEl = listRef.current;
    if (!listEl) return;
    const selectedEl = listEl.querySelector<HTMLElement>('[aria-selected="true"]');
    selectedEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, candidates.length]);

  return (
    <div
      class="prism-mention-popover prism-slash-picker"
      role="listbox"
      aria-label={t("picker.slashAria")}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
    >
      <div class="prism-mention-head">
        <div class="prism-mention-head-left">
          <span class="prism-mention-sigil" aria-hidden="true">
            /
          </span>
          <span class="prism-mention-title">{t("picker.slashTitle")}</span>
          {query ? <code class="prism-mention-query-pill">{query}</code> : null}
        </div>
        <button
          type="button"
          class="prism-mention-esc"
          title={t("picker.slashClose")}
          onMouseDown={(e) => {
            e.preventDefault();
            onClose();
          }}
        >
          <CloseIcon size={11} />
        </button>
      </div>

      <div ref={listRef} class="prism-mention-list">
        {candidates.length === 0 ? (
          <div class="prism-mention-empty">{t("picker.slashEmpty")}</div>
        ) : (
          candidates.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === selectedIndex}
              class={`prism-mention-row ${idx === selectedIndex ? "is-selected" : ""}`}
              onMouseEnter={() => onHoverIndex(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
            >
              <span
                class={`prism-mention-icon ${
                  item.kind === "mcp" ? "kind-slash-mcp" : "kind-slash-skill"
                }`}
              >
                {item.kind === "mcp" ? (
                  <GlobeIcon size={12} />
                ) : item.toolName === "math_audit" ? (
                  <CalculatorAuditIcon size={12} />
                ) : item.toolName === "toy_repro" ? (
                  <FlaskNotebookIcon size={12} />
                ) : item.toolName === "benchmark_explorer" ? (
                  <BenchmarkIcon size={12} />
                ) : item.toolName === "field_pulse" ? (
                  <FieldPulseIcon size={12} />
                ) : item.toolName === "research_canvas" ? (
                  <CanvasIcon size={12} />
                ) : item.toolName === "contradiction_radar" ? (
                  <RadarIcon size={12} />
                ) : item.toolName === "citation_graph" ? (
                  <NetworkIcon size={12} />
                ) : (
                  <SparklesIcon size={12} />
                )}
              </span>
              <span class="prism-mention-body">
                <span class="prism-mention-label">
                  <code>{item.trigger}</code>
                  <span class="prism-slash-human-name"> · {item.label}</span>
                </span>
                <span class="prism-mention-sub">{item.description}</span>
              </span>
              <span class="prism-mention-meta">
                <span class="prism-mention-kind-tag">{item.badge}</span>
              </span>
            </button>
          ))
        )}
      </div>

      <div class="prism-mention-foot">
        <span class="prism-mention-foot-hint">
          {candidates.length === 1
            ? t("picker.slashAvailableOne")
            : t("picker.slashAvailable", { count: candidates.length })}
        </span>
        <span class="prism-mention-foot-keys" aria-hidden="true">
          <kbd>↑↓</kbd>
          <kbd>↵</kbd>
        </span>
      </div>
    </div>
  );
}
