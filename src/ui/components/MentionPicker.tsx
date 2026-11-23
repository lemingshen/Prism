import type { JSX } from "preact";
import { useMemo } from "preact/hooks";
import type { MentionCandidate, MentionKind } from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import { FileTextIcon, FolderIcon, GlobeIcon, NoteIcon, TagIcon } from "./Icons";

export type MentionFilterTab = "all" | MentionKind;

const FILTER_TABS: Array<{ id: MentionFilterTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "item", label: "Papers" },
  { id: "pdf", label: "PDFs" },
  { id: "note", label: "Notes" },
  { id: "collection", label: "Collections" },
  { id: "tag", label: "Tags" },
];

const KIND_BADGE: Record<MentionKind, string> = {
  item: "Paper",
  pdf: "PDF",
  snapshot: "Web",
  note: "Note",
  collection: "Collection",
  tag: "Tag",
};

function MentionKindIcon({ kind }: { kind: MentionKind }): JSX.Element {
  switch (kind) {
    case "collection":
      return <FolderIcon size={12} />;
    case "tag":
      return <TagIcon size={12} />;
    case "note":
      return <NoteIcon size={12} />;
    case "snapshot":
      return <GlobeIcon size={12} />;
    default:
      return <FileTextIcon size={12} />;
  }
}

export interface MentionPickerProps {
  query: string;
  candidates: MentionCandidate[];
  loading: boolean;
  activeFilter: MentionFilterTab;
  selectedIndex: number;
  onChangeFilter: (tab: MentionFilterTab) => void;
  onHoverIndex: (idx: number) => void;
  onSelect: (candidate: MentionCandidate) => void;
  onClose: () => void;
}

export function MentionPicker({
  query,
  candidates,
  loading,
  activeFilter,
  selectedIndex,
  onChangeFilter,
  onHoverIndex,
  onSelect,
  onClose,
}: MentionPickerProps): JSX.Element {
  const visible = useMemo(() => {
    if (activeFilter === "all") return candidates;
    if (activeFilter === "pdf") {
      return candidates.filter((c) => c.kind === "pdf" || c.kind === "snapshot");
    }
    return candidates.filter((c) => c.kind === activeFilter);
  }, [candidates, activeFilter]);

  return (
    <div
      class="prism-mention-popover"
      role="listbox"
      aria-label="Attach Zotero context via @"
      onMouseDown={(e) => {
        // Keep composer focus intact while interacting with tabs/options
        e.preventDefault();
      }}
    >
      <div class="prism-mention-head">
        <span class="prism-mention-title">
          Attach Context {query ? `· "@${query}"` : ""}
        </span>
        <button
          type="button"
          class="prism-mention-esc"
          title="Close (Esc)"
          onClick={onClose}
        >
          Esc
        </button>
      </div>

      <div class="prism-mention-tabs" role="tablist">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeFilter === tab.id}
            class={`prism-mention-tab ${activeFilter === tab.id ? "is-active" : ""}`}
            onClick={() => onChangeFilter(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div class="prism-mention-list">
        {loading && visible.length === 0 ? (
          <div class="prism-mention-empty">Searching your Zotero library…</div>
        ) : visible.length === 0 ? (
          <div class="prism-mention-empty">
            No matching {activeFilter === "all" ? "items, notes, collections, or tags" : activeFilter}.
          </div>
        ) : (
          visible.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                class={`prism-mention-row ${isSelected ? "is-selected" : ""}`}
                onMouseEnter={() => onHoverIndex(idx)}
                onClick={() => onSelect(item)}
              >
                <span class={`prism-mention-icon kind-${item.kind}`}>
                  <MentionKindIcon kind={item.kind} />
                </span>
                <span class="prism-mention-body">
                  <span class="prism-mention-label">{item.label}</span>
                  {item.subtitle && <span class="prism-mention-sub">{item.subtitle}</span>}
                </span>
                <span class="prism-mention-meta">
                  <span class="prism-mention-kind-tag">{KIND_BADGE[item.kind]}</span>
                  {item.estimatedTokens > 0 && (
                    <span class="prism-mention-tok">~{formatTokenCount(item.estimatedTokens)}</span>
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
