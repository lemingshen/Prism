import type { JSX } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import type { I18nKey } from "../../core/i18n";
import { filterMentionCandidatesByTab, type MentionFilterTab } from "../../core/mentions";
import type { MentionCandidate, MentionKind } from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import {
  BookIcon,
  ClipboardIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  NoteIcon,
  SearchIcon,
  TagIcon,
} from "./Icons";

export type { MentionFilterTab };

const FILTER_TABS: Array<{
  id: MentionFilterTab;
  labelKey: I18nKey;
  emptyKey: I18nKey;
  hintKey: I18nKey;
  tooltipKey: I18nKey;
}> = [
  {
    id: "all",
    labelKey: "picker.tabAll",
    emptyKey: "picker.emptyAll",
    hintKey: "picker.hintAll",
    tooltipKey: "picker.tipAll",
  },
  {
    id: "item",
    labelKey: "picker.tabPapers",
    emptyKey: "picker.emptyPapers",
    hintKey: "picker.hintPapers",
    tooltipKey: "picker.tipPapers",
  },
  {
    id: "note",
    labelKey: "picker.tabNotes",
    emptyKey: "picker.emptyNotes",
    hintKey: "picker.hintNotes",
    tooltipKey: "picker.tipNotes",
  },
  {
    id: "collection",
    labelKey: "picker.tabCollections",
    emptyKey: "picker.emptyCollections",
    hintKey: "picker.hintCollections",
    tooltipKey: "picker.tipCollections",
  },
  {
    id: "tag",
    labelKey: "picker.tabTags",
    emptyKey: "picker.emptyTags",
    hintKey: "picker.hintTags",
    tooltipKey: "picker.tipTags",
  },
];

const KIND_BADGE_KEYS: Record<MentionKind, I18nKey> = {
  item: "picker.kindPaper",
  pdf: "picker.kindPdf",
  snapshot: "picker.kindFile",
  note: "picker.kindNote",
  collection: "picker.kindCollection",
  tag: "picker.kindTag",
  clipboard: "picker.kindClipboard",
};

function MentionKindIcon({ kind }: { kind: MentionKind }): JSX.Element {
  switch (kind) {
    case "clipboard":
      return <ClipboardIcon size={13} />;
    case "item":
      return <BookIcon size={13} />;
    case "collection":
      return <FolderIcon size={13} />;
    case "tag":
      return <TagIcon size={13} />;
    case "note":
      return <NoteIcon size={13} />;
    case "snapshot":
      return <GlobeIcon size={13} />;
    default:
      return <FileTextIcon size={13} />;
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
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(
    () => filterMentionCandidatesByTab(candidates, activeFilter),
    [candidates, activeFilter],
  );

  const tabCounts = useMemo(() => {
    const counts: Record<MentionFilterTab, number> = {
      all: candidates.length,
      item: 0,
      pdf: 0,
      snapshot: 0,
      note: 0,
      collection: 0,
      tag: 0,
      clipboard: 0,
    };
    for (const c of candidates) {
      if (c.kind === "item" || c.kind === "pdf" || c.kind === "snapshot") {
        counts.item += 1;
      } else {
        counts[c.kind] += 1;
      }
    }
    return counts;
  }, [candidates]);

  const activeTabMeta = useMemo(
    () => FILTER_TABS.find((t) => t.id === activeFilter) ?? FILTER_TABS[0]!,
    [activeFilter],
  );

  // Keep keyboard-selected row smoothly visible inside the scrollable list
  useEffect(() => {
    const listEl = listRef.current;
    if (!listEl) return;
    const selectedEl = listEl.querySelector<HTMLElement>('[aria-selected="true"]');
    selectedEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, activeFilter, visible.length]);

  return (
    <div
      class="prism-mention-popover"
      role="listbox"
      aria-label={t("picker.mentionAria")}
      onMouseDown={(e) => {
        // Keep composer focus intact while interacting with tabs/options
        e.preventDefault();
      }}
    >
      <div class="prism-mention-head">
        <div class="prism-mention-head-left">
          <span class="prism-mention-sigil" aria-hidden="true">
            @
          </span>
          <span class="prism-mention-title">{t("picker.mentionTitle")}</span>
          {query ? <code class="prism-mention-query-pill">{query}</code> : null}
        </div>
        <button
          type="button"
          class="prism-mention-esc"
          title={t("picker.closeEsc")}
          onClick={onClose}
        >
          Esc
        </button>
      </div>

      <div class="prism-mention-tabs" role="tablist" aria-label={t("picker.filterObjectsAria")}>
        {FILTER_TABS.map((tab) => {
          const count = tabCounts[tab.id] ?? 0;
          const isActive = activeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              title={t(tab.tooltipKey)}
              class={`prism-mention-tab ${isActive ? "is-active" : ""} ${
                !isActive && count === 0 && !loading ? "is-muted" : ""
              }`}
              onClick={() => onChangeFilter(tab.id)}
            >
              <span>{t(tab.labelKey)}</span>
              {!loading && count > 0 && (
                <span class="prism-mention-tab-count">{count}</span>
              )}
            </button>
          );
        })}
      </div>

      <div ref={listRef} class="prism-mention-list">
        {loading && visible.length === 0 ? (
          <div class="prism-mention-empty">
            <span class="prism-mention-empty-icon" aria-hidden="true">
              <SearchIcon size={14} />
            </span>
            <span>{t("picker.searchingLibrary")}</span>
          </div>
        ) : visible.length === 0 ? (
          <div class="prism-mention-empty">
            <span class="prism-mention-empty-icon" aria-hidden="true">
              <SearchIcon size={14} />
            </span>
            <span>
              {query
                ? t("picker.emptyMatching", { items: t(activeTabMeta.emptyKey), query })
                : t("picker.emptyLibrary", { items: t(activeTabMeta.emptyKey) })}
            </span>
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
                  <span class={`prism-mention-kind-tag kind-${item.kind}`}>
                    {t(KIND_BADGE_KEYS[item.kind])}
                  </span>
                  {item.estimatedTokens > 0 && (
                    <span class="prism-mention-tok">~{formatTokenCount(item.estimatedTokens)}</span>
                  )}
                </span>
              </button>
            );
          })
        )}
      </div>

      <div class="prism-mention-foot">
        <span class="prism-mention-foot-hint">{t(activeTabMeta.hintKey)}</span>
        <span class="prism-mention-foot-keys" aria-hidden="true">
          <kbd>↑↓</kbd>
          <kbd>↵</kbd>
        </span>
      </div>
    </div>
  );
}
