import type { JSX } from "preact";
import type { SlashCommandCandidate } from "../../core/types";
import { CloseIcon, CodeIcon, GlobeIcon, SparklesIcon, ZapIcon } from "./Icons";

export type SlashFilterTab = "all" | "skill" | "mcp" | "tool";

interface SlashPickerProps {
  query: string;
  candidates: SlashCommandCandidate[];
  activeFilter: SlashFilterTab;
  selectedIndex: number;
  onChangeFilter: (tab: SlashFilterTab) => void;
  onHoverIndex: (idx: number) => void;
  onSelect: (cmd: SlashCommandCandidate) => void;
  onClose: () => void;
}

const SLASH_TABS: Array<{ id: SlashFilterTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "skill", label: "Skills" },
  { id: "mcp", label: "MCP" },
  { id: "tool", label: "Tools" },
];

export function SlashPicker({
  query,
  candidates,
  activeFilter,
  selectedIndex,
  onChangeFilter,
  onHoverIndex,
  onSelect,
  onClose,
}: SlashPickerProps): JSX.Element {
  return (
    <div
      class="prism-mention-popover prism-slash-picker"
      role="listbox"
      aria-label="Invoke skill, tool, or MCP"
      onMouseDown={(e) => {
        e.preventDefault();
      }}
    >
      <div class="prism-mention-head">
        <span class="prism-mention-title">
          / {query ? `“${query}”` : "Skills, Tools & MCP"}
        </span>
        <button
          type="button"
          class="prism-mention-esc"
          title="Close slash picker (Esc)"
          onMouseDown={(e) => {
            e.preventDefault();
            onClose();
          }}
        >
          <CloseIcon size={11} />
        </button>
      </div>

      <div class="prism-mention-tabs" role="tablist">
        {SLASH_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeFilter === tab.id}
            class={`prism-mention-tab ${activeFilter === tab.id ? "is-active" : ""}`}
            onMouseDown={(e) => {
              e.preventDefault();
              onChangeFilter(tab.id);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div class="prism-mention-list">
        {candidates.length === 0 ? (
          <div class="prism-mention-empty">
            No matching skills, MCP tools, or Zotero tools. Manage them in Settings.
          </div>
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
              <span class={`prism-mention-icon kind-slash-${item.kind}`}>
                {item.kind === "skill" ? (
                  <SparklesIcon size={12} />
                ) : item.kind === "mcp" ? (
                  <GlobeIcon size={12} />
                ) : (
                  <ZapIcon size={12} />
                )}
              </span>
              <span class="prism-mention-body">
                <span class="prism-mention-label">
                  <code>{item.trigger}</code>
                  {item.kind === "skill" && (
                    <span class="prism-slash-human-name"> · {item.label}</span>
                  )}
                </span>
                <span class="prism-mention-sub">{item.description}</span>
              </span>
              <span class="prism-mention-meta">
                <span class="prism-mention-kind-tag">{item.badge}</span>
                {item.kind === "tool" && <CodeIcon size={10} />}
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
