import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  clampCollectionMemoryMaxChars,
  COLLECTION_MEMORY_BUDGET_PRESETS,
  COLLECTION_MEMORY_SECTIONS,
  compareMemoryItemsDeterministically,
  DEFAULT_COLLECTION_MEMORY_MAX_CHARS,
  MAX_MEMORY_CONTENT_CHARS,
  MAX_MEMORY_TITLE_CHARS,
  serializeCollectionMemoryPrompt,
} from "../../core/collectionMemory";
import type {
  CollectionMemoryDraftInput,
  CollectionMemoryExportFormat,
  CollectionMemoryItem,
  CollectionMemorySection,
  CollectionMemorySourceKind,
  CollectionMemoryStore,
  LibraryCollectionOption,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  FileTextIcon,
  NoteIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldCheckIcon,
  StarIcon,
  TrashIcon,
} from "./Icons";
import { PrismSelect, type PrismSelectOption } from "./PrismSelect";

export interface CollectionMemoryDrawerProps {
  open: boolean;
  store: CollectionMemoryStore;
  libraryCollections: LibraryCollectionOption[];
  initialCollectionKey?: string | null;
  initialDrafts?: CollectionMemoryDraftInput[] | null;
  activePaperCollectionKeys?: string[];
  onClose: () => void;
  onSync: () => void;
  onUpsertItems: (
    collectionKey: string,
    collectionName: string | undefined,
    items: CollectionMemoryDraftInput[],
  ) => void;
  onDeleteItem: (collectionKey: string, itemId: string) => void;
  onToggleHubEnabled: (
    collectionKey: string,
    enabled: boolean,
    collectionName?: string,
  ) => void;
  onToggleGlobalEnabled: (enabled: boolean) => void;
  onUpdateHubSettings?: (
    collectionKey: string,
    updates: { maxPromptChars?: number; collectionName?: string },
  ) => void;
  onExportHub: (collectionKey: string, format: CollectionMemoryExportFormat) => void;
  onJumpToSource?: (target: {
    itemKey: string;
    libraryID?: number;
    pageNumber?: number;
  }) => void;
}

type SectionFilter = "all" | CollectionMemorySection;

const SOURCE_KIND_I18N: Record<CollectionMemorySourceKind, string> = {
  manual: "memory.source.manual",
  chat_pin: "memory.source.chatPin",
  contradiction_radar: "memory.source.contradictionRadar",
  research_gaps: "memory.source.researchGaps",
  math_audit: "memory.source.mathAudit",
  extraction_matrix: "memory.source.extractionMatrix",
  canvas_note: "memory.source.canvasNote",
};

export function CollectionMemoryDrawer({
  open,
  store,
  libraryCollections,
  initialCollectionKey,
  initialDrafts,
  activePaperCollectionKeys = [],
  onClose,
  onSync,
  onUpsertItems,
  onDeleteItem,
  onToggleHubEnabled,
  onToggleGlobalEnabled,
  onUpdateHubSettings,
  onExportHub,
  onJumpToSource,
}: CollectionMemoryDrawerProps): JSX.Element | null {
  const { t } = useI18n();
  const [selectedKey, setSelectedKey] = useState<string>("");
  const [sectionFilter, setSectionFilter] = useState<SectionFilter>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [showBudgetInspector, setShowBudgetInspector] = useState<boolean>(false);

  // Single-item Add / draft composer state
  const [composerOpen, setComposerOpen] = useState<boolean>(false);
  const [draftSection, setDraftSection] = useState<CollectionMemorySection>("finding");
  const [draftTitle, setDraftTitle] = useState<string>("");
  const [draftContent, setDraftContent] = useState<string>("");
  const [draftMeta, setDraftMeta] = useState<Omit<
    CollectionMemoryDraftInput,
    "section" | "title" | "content"
  > | null>(null);

  // Multi-item batch draft review queue (from Contradiction Radar, Research Gaps, Math Audit, Matrix)
  const [batchDrafts, setBatchDrafts] = useState<CollectionMemoryDraftInput[]>([]);
  const [batchSelectedIdx, setBatchSelectedIdx] = useState<Record<number, boolean>>({});

  // Inline item edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSection, setEditSection] = useState<CollectionMemorySection>("finding");
  const [editTitle, setEditTitle] = useState<string>("");
  const [editContent, setEditContent] = useState<string>("");

  const backdropDownTargetRef = useRef<EventTarget | null>(null);

  // Build unified collection options (current paper's collections first, then populated hubs, then alphabetical)
  const collectionOptions = useMemo<PrismSelectOption[]>(() => {
    const map = new Map<string, { label: string; count: number; isCurrent: boolean }>();
    const activeSet = new Set(activePaperCollectionKeys);

    for (const col of libraryCollections) {
      const hub = store.hubs[col.key];
      map.set(col.key, {
        label: col.path || col.name || col.key,
        count: hub?.items.length ?? 0,
        isCurrent: activeSet.has(col.key),
      });
    }
    for (const hub of Object.values(store.hubs)) {
      if (!map.has(hub.collectionKey)) {
        map.set(hub.collectionKey, {
          label: hub.collectionName || hub.collectionKey,
          count: hub.items.length,
          isCurrent: activeSet.has(hub.collectionKey),
        });
      }
    }

    return Array.from(map.entries())
      .sort((a, b) => {
        if (a[1].isCurrent !== b[1].isCurrent) return a[1].isCurrent ? -1 : 1;
        if ((a[1].count > 0) !== (b[1].count > 0)) return a[1].count > 0 ? -1 : 1;
        return a[1].label.localeCompare(b[1].label);
      })
      .map(([key, info]) => ({
        value: key,
        label: info.count > 0 ? `${info.label} (${info.count})` : info.label,
      }));
  }, [libraryCollections, store.hubs, activePaperCollectionKeys]);

  // Synchronize selected collection and prefilled draft(s) when opening
  useEffect(() => {
    if (!open) return;
    const preferred =
      (initialCollectionKey && initialCollectionKey.trim()) ||
      activePaperCollectionKeys.find((k) => (store.hubs[k]?.items.length ?? 0) > 0) ||
      activePaperCollectionKeys[0] ||
      Object.values(store.hubs).find((h) => h.items.length > 0)?.collectionKey ||
      collectionOptions[0]?.value ||
      "";
    setSelectedKey(preferred);
    setEditingId(null);
    setShowBudgetInspector(false);

    const drafts = (initialDrafts ?? []).filter(Boolean);
    if (drafts.length === 1) {
      const only = drafts[0]!;
      setBatchDrafts([]);
      setBatchSelectedIdx({});
      setComposerOpen(true);
      setDraftSection(only.section);
      setDraftTitle(only.title);
      setDraftContent(only.content);
      setDraftMeta({
        id: only.id,
        sourceKind: only.sourceKind,
        sourceItemKey: only.sourceItemKey,
        sourceLibraryId: only.sourceLibraryId,
        sourceItemTitle: only.sourceItemTitle,
        sourceAuthorYear: only.sourceAuthorYear,
        pageNumber: only.pageNumber,
        sourceCollectionKeys: only.sourceCollectionKeys,
        capturedFromProtectedSource: only.capturedFromProtectedSource,
        badge: only.badge,
        pinned: only.pinned,
      });
    } else if (drafts.length > 1) {
      setComposerOpen(false);
      setDraftTitle("");
      setDraftContent("");
      setDraftMeta(null);
      setBatchDrafts(drafts);
      const sel: Record<number, boolean> = {};
      drafts.forEach((_, idx) => {
        sel[idx] = true;
      });
      setBatchSelectedIdx(sel);
    } else {
      setBatchDrafts([]);
      setBatchSelectedIdx({});
      setComposerOpen(false);
      setDraftTitle("");
      setDraftContent("");
      setDraftMeta(null);
    }
  }, [open, initialCollectionKey, initialDrafts]);

  // Auto-select first collection if options hydrate asynchronously while drawer is open
  useEffect(() => {
    if (open && !selectedKey && collectionOptions.length > 0) {
      setSelectedKey(collectionOptions[0]!.value);
    }
  }, [open, selectedKey, collectionOptions]);

  // Escape closes any open PrismSelect menu first, then inline editors, then closes the drawer
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector(".prism-select-menu")) return;
      e.preventDefault();
      e.stopPropagation();
      if (editingId) {
        setEditingId(null);
        return;
      }
      if (composerOpen) {
        setComposerOpen(false);
        return;
      }
      if (batchDrafts.length > 0) {
        setBatchDrafts([]);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, editingId, composerOpen, batchDrafts.length, onClose]);

  const selectedCollectionName = useMemo(() => {
    if (!selectedKey) return "";
    const libMatch = libraryCollections.find((c) => c.key === selectedKey);
    return (
      libMatch?.name ||
      store.hubs[selectedKey]?.collectionName ||
      libMatch?.path ||
      selectedKey
    );
  }, [selectedKey, libraryCollections, store.hubs]);

  const activeHub = selectedKey ? store.hubs[selectedKey] ?? null : null;
  const hubEnabled = activeHub ? activeHub.enabled : true;
  const maxPromptChars = clampCollectionMemoryMaxChars(
    activeHub?.maxPromptChars ?? DEFAULT_COLLECTION_MEMORY_MAX_CHARS,
  );

  const sortedItems = useMemo(() => {
    if (!activeHub) return [];
    return [...activeHub.items].sort(compareMemoryItemsDeterministically);
  }, [activeHub]);

  const sectionCounts = useMemo(() => {
    const counts: Record<CollectionMemorySection, number> = {
      finding: 0,
      conflict: 0,
      glossary: 0,
      hypothesis: 0,
    };
    for (const item of sortedItems) {
      counts[item.section] += 1;
    }
    return counts;
  }, [sortedItems]);

  const protectedCount = useMemo(
    () => sortedItems.filter((i) => i.capturedFromProtectedSource).length,
    [sortedItems],
  );

  const serializedPreview = useMemo(() => {
    if (!activeHub || activeHub.items.length === 0) {
      return {
        promptBlock: "",
        charCount: 0,
        maxChars: maxPromptChars,
        includedCount: 0,
        omittedForBudgetCount: 0,
      };
    }
    return serializeCollectionMemoryPrompt({
      hubs: [{ ...activeHub, enabled: true }],
      globalEnabled: true,
      maxChars: maxPromptChars,
      privacyFilter: { isLocalProvider: true },
    });
  }, [activeHub, maxPromptChars]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedItems.filter((item) => {
      if (sectionFilter !== "all" && item.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q) ||
        (item.sourceAuthorYear?.toLowerCase().includes(q) ?? false) ||
        (item.sourceItemTitle?.toLowerCase().includes(q) ?? false) ||
        (item.badge?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [sortedItems, sectionFilter, searchQuery]);

  if (!open) return null;

  const sectionLabel = (sec: CollectionMemorySection): string => {
    switch (sec) {
      case "finding":
        return t("memory.section.finding");
      case "conflict":
        return t("memory.section.conflict");
      case "glossary":
        return t("memory.section.glossary");
      case "hypothesis":
        return t("memory.section.hypothesis");
    }
  };

  const sectionShortLabel = (sec: CollectionMemorySection): string => {
    switch (sec) {
      case "finding":
        return t("memory.sectionShort.finding");
      case "conflict":
        return t("memory.sectionShort.conflict");
      case "glossary":
        return t("memory.sectionShort.glossary");
      case "hypothesis":
        return t("memory.sectionShort.hypothesis");
    }
  };

  const sectionSelectOptions: PrismSelectOption[] = COLLECTION_MEMORY_SECTIONS.map((sec) => ({
    value: sec,
    label: sectionLabel(sec),
  }));

  const handleSaveNewDraft = () => {
    if (!selectedKey) return;
    const title = draftTitle.trim();
    const content = draftContent.trim();
    if (!title && !content) return;
    onUpsertItems(selectedKey, selectedCollectionName, [
      {
        ...(draftMeta ?? {}),
        section: draftSection,
        title: title || content.slice(0, 80),
        content: content || title,
        sourceKind: draftMeta?.sourceKind ?? "manual",
      },
    ]);
    setComposerOpen(false);
    setDraftTitle("");
    setDraftContent("");
    setDraftMeta(null);
  };

  const selectedBatchDrafts = batchDrafts.filter((_, idx) => batchSelectedIdx[idx] !== false);

  const handleSaveBatchDrafts = () => {
    if (!selectedKey || selectedBatchDrafts.length === 0) return;
    onUpsertItems(selectedKey, selectedCollectionName, selectedBatchDrafts);
    setBatchDrafts([]);
    setBatchSelectedIdx({});
  };

  const handleStartEdit = (item: CollectionMemoryItem) => {
    setEditingId(item.id);
    setEditSection(item.section);
    setEditTitle(item.title);
    setEditContent(item.content);
  };

  const handleCommitEdit = (item: CollectionMemoryItem) => {
    if (!selectedKey) return;
    const title = editTitle.trim();
    const content = editContent.trim();
    if (!title && !content) return;
    onUpsertItems(selectedKey, selectedCollectionName, [
      {
        id: item.id,
        section: editSection,
        title: title || content.slice(0, 80),
        content: content || title,
        sourceKind: item.sourceKind,
        sourceItemKey: item.sourceItemKey,
        sourceLibraryId: item.sourceLibraryId,
        sourceItemTitle: item.sourceItemTitle,
        sourceAuthorYear: item.sourceAuthorYear,
        pageNumber: item.pageNumber,
        sourceCollectionKeys: item.sourceCollectionKeys,
        capturedFromProtectedSource: item.capturedFromProtectedSource,
        badge: item.badge,
        pinned: item.pinned,
      },
    ]);
    setEditingId(null);
  };

  const handleToggleItemPin = (item: CollectionMemoryItem) => {
    if (!selectedKey) return;
    onUpsertItems(selectedKey, selectedCollectionName, [
      {
        id: item.id,
        section: item.section,
        title: item.title,
        content: item.content,
        sourceKind: item.sourceKind,
        sourceItemKey: item.sourceItemKey,
        sourceLibraryId: item.sourceLibraryId,
        sourceItemTitle: item.sourceItemTitle,
        sourceAuthorYear: item.sourceAuthorYear,
        pageNumber: item.pageNumber,
        sourceCollectionKeys: item.sourceCollectionKeys,
        capturedFromProtectedSource: item.capturedFromProtectedSource,
        badge: item.badge,
        pinned: !item.pinned,
      },
    ]);
  };

  const budgetPct = Math.min(
    100,
    Math.round((serializedPreview.charCount / Math.max(1, maxPromptChars)) * 100),
  );
  const isInjectingNow = store.globalEnabled && hubEnabled && sortedItems.length > 0;

  return (
    <div
      class="prism-memory-backdrop"
      onMouseDown={(e) => {
        backdropDownTargetRef.current = e.target;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropDownTargetRef.current === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        class="prism-memory-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("memory.hubTitle")}
      >
        <div class="prism-memory-header">
          <div class="prism-memory-header-main">
            <span class="prism-memory-icon-box" aria-hidden="true">
              <BookmarkIcon size={14} />
            </span>
            <div class="prism-memory-header-copy">
              <div class="prism-memory-title">{t("memory.hubTitle")}</div>
              <div class="prism-memory-subtitle">{t("memory.hubSubtitle")}</div>
            </div>
          </div>
          <div class="prism-memory-header-actions">
            <button
              type="button"
              class="prism-icon-btn"
              title={t("memory.syncTooltip")}
              aria-label={t("memory.syncTooltip")}
              onClick={onSync}
            >
              <RefreshIcon size={13} />
            </button>
            <button
              type="button"
              class="prism-icon-btn"
              title={t("common.close")}
              aria-label={t("common.close")}
              onClick={onClose}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        </div>

        <div class="prism-memory-controls">
          <div class="prism-memory-col-row">
            <div class="prism-field prism-memory-col-select">
              {collectionOptions.length > 0 ? (
                <PrismSelect
                  value={selectedKey}
                  options={collectionOptions}
                  placeholder={t("memory.selectCollectionPh")}
                  ariaLabel={t("memory.selectCollectionPh")}
                  onChange={(val) => {
                    setSelectedKey(val);
                    setEditingId(null);
                  }}
                />
              ) : (
                <div class="prism-memory-no-collections">{t("memory.noCollections")}</div>
              )}
            </div>
            <button
              type="button"
              class="prism-btn-primary prism-memory-add-btn"
              disabled={!selectedKey}
              onClick={() => {
                setBatchDrafts([]);
                setComposerOpen((v) => !v);
                setDraftMeta(null);
              }}
            >
              <PlusIcon size={12} />
              <span>{t("memory.addEntry")}</span>
            </button>
          </div>

          {selectedKey && (
            <div class="prism-memory-status-strip">
              <div class="prism-memory-status-left">
                <button
                  type="button"
                  class={`prism-memory-toggle-pill ${isInjectingNow ? "is-active" : "is-paused"}`}
                  title={t("memory.toggleHubTooltip")}
                  onClick={() =>
                    onToggleHubEnabled(selectedKey, !hubEnabled, selectedCollectionName)
                  }
                >
                  <span class="prism-memory-status-dot" aria-hidden="true" />
                  <span>
                    {!store.globalEnabled
                      ? t("memory.statusGlobalPaused")
                      : !hubEnabled
                        ? t("memory.statusCollectionPaused")
                        : t("memory.statusInjecting")}
                  </span>
                </button>
                {!store.globalEnabled && (
                  <button
                    type="button"
                    class="prism-inline-link"
                    onClick={() => onToggleGlobalEnabled(true)}
                  >
                    {t("memory.resumeAll")}
                  </button>
                )}
                {protectedCount > 0 && (
                  <span class="prism-memory-privacy-pill" title={t("memory.protectedTooltip")}>
                    <ShieldCheckIcon size={11} />
                    <span>{t("memory.protectedCount", { count: protectedCount })}</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                class={`prism-memory-budget-btn ${showBudgetInspector ? "is-open" : ""}`}
                title={t("memory.budgetInspectorTooltip")}
                aria-expanded={showBudgetInspector}
                onClick={() => setShowBudgetInspector((v) => !v)}
              >
                <span class="prism-memory-budget-track" aria-hidden="true">
                  <span
                    class={`prism-memory-budget-fill ${budgetPct >= 95 ? "is-full" : ""}`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </span>
                <span class="prism-memory-budget-text">
                  {t("memory.budgetChars", {
                    used: serializedPreview.charCount,
                    max: maxPromptChars,
                  })}
                </span>
                {showBudgetInspector ? (
                  <ChevronDownIcon size={10} />
                ) : (
                  <ChevronRightIcon size={10} />
                )}
              </button>
            </div>
          )}

          {selectedKey && showBudgetInspector && (
            <div class="prism-memory-inspector">
              <div class="prism-memory-inspector-row">
                <span class="prism-memory-inspector-label">{t("memory.promptCapLabel")}</span>
                <div class="prism-memory-cap-chips">
                  {COLLECTION_MEMORY_BUDGET_PRESETS.map((cap) => (
                    <button
                      key={cap}
                      type="button"
                      class={`prism-memory-cap-chip ${maxPromptChars === cap ? "is-active" : ""}`}
                      onClick={() =>
                        onUpdateHubSettings?.(selectedKey, {
                          maxPromptChars: cap,
                          collectionName: selectedCollectionName,
                        })
                      }
                    >
                      {cap === DEFAULT_COLLECTION_MEMORY_MAX_CHARS
                        ? t("memory.capDefaultPreset", { count: cap })
                        : `${cap}`}
                    </button>
                  ))}
                </div>
              </div>
              {serializedPreview.promptBlock ? (
                <pre class="prism-memory-preview-pre">{serializedPreview.promptBlock}</pre>
              ) : (
                <div class="prism-memory-preview-empty">{t("memory.previewEmpty")}</div>
              )}
            </div>
          )}

          {serializedPreview.omittedForBudgetCount > 0 && (
            <div class="prism-memory-budget-notice">
              {t("memory.budgetOmittedNotice", {
                count: serializedPreview.omittedForBudgetCount,
              })}
            </div>
          )}

          <div class="prism-memory-filter-bar">
            <div class="prism-memory-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={sectionFilter === "all"}
                class={`prism-memory-tab ${sectionFilter === "all" ? "is-active" : ""}`}
                onClick={() => setSectionFilter("all")}
              >
                {t("memory.filterAll", { count: sortedItems.length })}
              </button>
              {COLLECTION_MEMORY_SECTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  role="tab"
                  aria-selected={sectionFilter === sec}
                  class={`prism-memory-tab sec-${sec} ${sectionFilter === sec ? "is-active" : ""}`}
                  onClick={() => setSectionFilter(sec)}
                >
                  <span class={`prism-memory-sec-dot sec-${sec}`} aria-hidden="true" />
                  <span>{sectionShortLabel(sec)}</span>
                  {sectionCounts[sec] > 0 && (
                    <span class="prism-memory-tab-count">{sectionCounts[sec]}</span>
                  )}
                </button>
              ))}
            </div>

            {sortedItems.length > 0 && (
              <div class="prism-memory-search-wrap">
                <SearchIcon size={12} class="prism-memory-search-icon" />
                <input
                  type="text"
                  class="prism-memory-search-input"
                  placeholder={t("memory.searchPh")}
                  value={searchQuery}
                  onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
            )}
          </div>
        </div>

        <div class="prism-memory-body">
          {batchDrafts.length > 0 && (
            <div class="prism-memory-batch-card">
              <div class="prism-memory-batch-head">
                <div class="prism-memory-batch-title">
                  {t("memory.batchReviewTitle", {
                    selected: selectedBatchDrafts.length,
                    total: batchDrafts.length,
                  })}
                </div>
                <div class="prism-memory-batch-sub">
                  {selectedCollectionName
                    ? t("memory.batchTargetCollection", { name: selectedCollectionName })
                    : t("memory.noCollectionSelectedTitle")}
                </div>
              </div>
              <div class="prism-memory-batch-list">
                {batchDrafts.map((draft, idx) => {
                  const checked = batchSelectedIdx[idx] !== false;
                  return (
                    <label
                      key={`${draft.title}-${idx}`}
                      class={`prism-memory-batch-row ${checked ? "is-checked" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setBatchSelectedIdx((prev) => ({
                            ...prev,
                            [idx]: (e.currentTarget as HTMLInputElement).checked,
                          }))
                        }
                      />
                      <span class="prism-memory-batch-copy">
                        <span class="prism-memory-batch-item-head">
                          <span
                            class={`prism-memory-sec-dot sec-${draft.section}`}
                            aria-hidden="true"
                          />
                          <span class="prism-memory-batch-item-title">{draft.title}</span>
                          {draft.badge && (
                            <span class="prism-memory-source-tag">{draft.badge}</span>
                          )}
                        </span>
                        {draft.content &&
                          draft.content.trim().toLowerCase() !==
                            draft.title.trim().toLowerCase() && (
                            <span class="prism-memory-batch-item-desc">{draft.content}</span>
                          )}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div class="prism-memory-composer-foot">
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => {
                    setBatchDrafts([]);
                    setBatchSelectedIdx({});
                  }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  class="prism-btn-primary"
                  disabled={!selectedKey || selectedBatchDrafts.length === 0}
                  onClick={handleSaveBatchDrafts}
                >
                  <CheckIcon size={12} />
                  <span>
                    {t("memory.batchSaveBtn", { count: selectedBatchDrafts.length })}
                  </span>
                </button>
              </div>
            </div>
          )}

          {composerOpen && selectedKey && (
            <div class="prism-memory-composer">
              <div class="prism-memory-composer-row">
                <div class="prism-field prism-memory-composer-sec">
                  <PrismSelect
                    value={draftSection}
                    options={sectionSelectOptions}
                    ariaLabel={t("memory.sectionFieldLabel")}
                    onChange={(v) => setDraftSection(v as CollectionMemorySection)}
                  />
                </div>
                {draftMeta?.sourceAuthorYear && (
                  <span class="prism-memory-prov-pill">
                    <FileTextIcon size={10} />
                    <span>
                      {draftMeta.sourceAuthorYear}
                      {draftMeta.pageNumber ? ` · p.${draftMeta.pageNumber}` : ""}
                    </span>
                  </span>
                )}
              </div>
              <input
                type="text"
                class="prism-memory-input"
                maxLength={MAX_MEMORY_TITLE_CHARS}
                placeholder={t("memory.titlePh")}
                value={draftTitle}
                onInput={(e) => setDraftTitle((e.currentTarget as HTMLInputElement).value)}
              />
              <textarea
                class="prism-memory-textarea"
                rows={3}
                maxLength={MAX_MEMORY_CONTENT_CHARS}
                placeholder={t("memory.contentPh")}
                value={draftContent}
                onInput={(e) => setDraftContent((e.currentTarget as HTMLTextAreaElement).value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    handleSaveNewDraft();
                  }
                }}
              />
              <div class="prism-memory-composer-foot">
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => {
                    setComposerOpen(false);
                    setDraftMeta(null);
                  }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  class="prism-btn-primary"
                  disabled={!draftTitle.trim() && !draftContent.trim()}
                  onClick={handleSaveNewDraft}
                >
                  <CheckIcon size={12} />
                  <span>{t("memory.saveEntry")}</span>
                </button>
              </div>
            </div>
          )}

          {!selectedKey ? (
            <div class="prism-memory-empty">
              <p class="prism-memory-empty-title">{t("memory.noCollectionSelectedTitle")}</p>
              <p class="prism-memory-empty-desc">{t("memory.noCollectionSelectedDesc")}</p>
            </div>
          ) : filteredItems.length === 0 ? (
            batchDrafts.length === 0 && (
              <div class="prism-memory-empty">
                <p class="prism-memory-empty-title">
                  {sortedItems.length === 0
                    ? t("memory.emptyHubTitle")
                    : t("memory.noSearchMatch")}
                </p>
                <p class="prism-memory-empty-desc">
                  {sortedItems.length === 0
                    ? t("memory.emptyHubDesc")
                    : t("memory.noSearchMatchDesc")}
                </p>
              </div>
            )
          ) : (
            <div class="prism-memory-sections">
              {COLLECTION_MEMORY_SECTIONS.map((sec) => {
                const secItems = filteredItems.filter((i) => i.section === sec);
                if (secItems.length === 0) return null;
                return (
                  <section key={sec} class="prism-memory-section-group">
                    <div class="prism-memory-section-head">
                      <span class={`prism-memory-sec-dot sec-${sec}`} aria-hidden="true" />
                      <span class="prism-memory-section-name">{sectionLabel(sec)}</span>
                      <span class="prism-memory-section-count">{secItems.length}</span>
                    </div>
                    <div class="prism-memory-item-list">
                      {secItems.map((item) => {
                        const isEditing = editingId === item.id;
                        const sourceLabel = t(
                          SOURCE_KIND_I18N[item.sourceKind] as Parameters<typeof t>[0],
                        );
                        return (
                          <article
                            key={item.id}
                            class={`prism-memory-item sec-${item.section} ${item.pinned ? "is-pinned" : ""}`}
                          >
                            {isEditing ? (
                              <div class="prism-memory-edit-box">
                                <div class="prism-field">
                                  <PrismSelect
                                    value={editSection}
                                    options={sectionSelectOptions}
                                    ariaLabel={t("memory.sectionFieldLabel")}
                                    onChange={(v) =>
                                      setEditSection(v as CollectionMemorySection)
                                    }
                                  />
                                </div>
                                <input
                                  type="text"
                                  class="prism-memory-input"
                                  maxLength={MAX_MEMORY_TITLE_CHARS}
                                  value={editTitle}
                                  onInput={(e) =>
                                    setEditTitle((e.currentTarget as HTMLInputElement).value)
                                  }
                                />
                                <textarea
                                  class="prism-memory-textarea"
                                  rows={3}
                                  maxLength={MAX_MEMORY_CONTENT_CHARS}
                                  value={editContent}
                                  onInput={(e) =>
                                    setEditContent((e.currentTarget as HTMLTextAreaElement).value)
                                  }
                                  onKeyDown={(e) => {
                                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                      e.preventDefault();
                                      handleCommitEdit(item);
                                    }
                                  }}
                                />
                                <div class="prism-memory-composer-foot">
                                  <button
                                    type="button"
                                    class="prism-btn-secondary"
                                    onClick={() => setEditingId(null)}
                                  >
                                    {t("common.cancel")}
                                  </button>
                                  <button
                                    type="button"
                                    class="prism-btn-primary"
                                    onClick={() => handleCommitEdit(item)}
                                  >
                                    <CheckIcon size={12} />
                                    <span>{t("common.save")}</span>
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div class="prism-memory-item-top">
                                  <div class="prism-memory-item-title">{item.title}</div>
                                  <div class="prism-memory-item-actions">
                                    <button
                                      type="button"
                                      class={`prism-memory-item-btn ${item.pinned ? "is-pinned" : ""}`}
                                      title={
                                        item.pinned
                                          ? t("memory.unpinPriority")
                                          : t("memory.pinPriority")
                                      }
                                      onClick={() => handleToggleItemPin(item)}
                                    >
                                      <StarIcon size={11} filled={Boolean(item.pinned)} />
                                    </button>
                                    <button
                                      type="button"
                                      class="prism-memory-item-btn"
                                      title={t("common.edit")}
                                      onClick={() => handleStartEdit(item)}
                                    >
                                      <EditIcon size={11} />
                                    </button>
                                    <button
                                      type="button"
                                      class="prism-memory-item-btn is-danger"
                                      title={t("common.delete")}
                                      onClick={() => onDeleteItem(selectedKey, item.id)}
                                    >
                                      <TrashIcon size={11} />
                                    </button>
                                  </div>
                                </div>

                                {item.content.trim().toLowerCase() !==
                                  item.title.trim().toLowerCase() && (
                                  <div class="prism-memory-item-body">{item.content}</div>
                                )}

                                <div class="prism-memory-item-meta">
                                  <span class="prism-memory-source-tag">
                                    {item.badge || sourceLabel}
                                  </span>
                                  {item.capturedFromProtectedSource && (
                                    <span
                                      class="prism-memory-local-badge"
                                      title={t("memory.protectedTooltip")}
                                    >
                                      <ShieldCheckIcon size={10} />
                                      <span>{t("memory.localOnlyTag")}</span>
                                    </span>
                                  )}
                                  {item.sourceItemKey && onJumpToSource ? (
                                    <button
                                      type="button"
                                      class="prism-memory-prov-btn"
                                      title={item.sourceItemTitle || item.sourceAuthorYear}
                                      onClick={() => {
                                        onJumpToSource({
                                          itemKey: item.sourceItemKey!,
                                          libraryID: item.sourceLibraryId,
                                          pageNumber: item.pageNumber,
                                        });
                                        onClose();
                                      }}
                                    >
                                      <FileTextIcon size={10} />
                                      <span>
                                        {item.sourceAuthorYear ||
                                          item.sourceItemTitle ||
                                          item.sourceItemKey}
                                        {item.pageNumber ? ` · p.${item.pageNumber}` : ""}
                                      </span>
                                    </button>
                                  ) : (
                                    (item.sourceAuthorYear || item.sourceItemTitle) && (
                                      <span class="prism-memory-prov-pill">
                                        <FileTextIcon size={10} />
                                        <span>
                                          {item.sourceAuthorYear || item.sourceItemTitle}
                                          {item.pageNumber ? ` · p.${item.pageNumber}` : ""}
                                        </span>
                                      </span>
                                    )
                                  )}
                                </div>
                              </>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>

        {selectedKey && sortedItems.length > 0 && (
          <div class="prism-memory-footer">
            <span class="prism-memory-footer-label">{t("memory.exportLabel")}</span>
            <div class="prism-memory-footer-actions">
              <button
                type="button"
                class="prism-memory-export-btn"
                onClick={() => onExportHub(selectedKey, "markdown")}
              >
                <DownloadIcon size={11} />
                <span>Markdown</span>
              </button>
              <button
                type="button"
                class="prism-memory-export-btn"
                onClick={() => onExportHub(selectedKey, "obsidian")}
              >
                <DownloadIcon size={11} />
                <span>Obsidian</span>
              </button>
              <button
                type="button"
                class="prism-memory-export-btn"
                onClick={() => onExportHub(selectedKey, "zotero_note")}
              >
                <NoteIcon size={11} />
                <span>{t("memory.exportZoteroNote")}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
