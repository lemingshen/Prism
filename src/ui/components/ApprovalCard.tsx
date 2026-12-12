import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  applyNotePatchToHtml,
  computeLineDiff,
  htmlToReadableNoteText,
} from "../../core/libraryMutations";
import type {
  ApprovalProposal,
  DiffLine,
  ProposedPdfAnnotationItem,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BookIcon,
  CheckIcon,
  ClipboardCheckIcon,
  EditIcon,
  ExternalWindowIcon,
  EyeIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  HighlighterIcon,
  NoteIcon,
  ShieldCheckIcon,
  TagIcon,
  UndoIcon,
  ZapIcon,
} from "./Icons";

interface ApprovalCardProps {
  proposal: ApprovalProposal;
  disabled?: boolean;
  onApprove: (
    proposalId: string,
    selectedItemIds: string[],
    proposal: ApprovalProposal,
    selectedOccurrenceIndex?: number | "all",
  ) => void;
  onReject: (proposalId: string, proposal: ApprovalProposal) => void;
  onUndo: (proposalId: string, proposal: ApprovalProposal) => void;
  onPreviewAnnotation: (item: ProposedPdfAnnotationItem) => void;
  onOpenImportedPaper?: (target: {
    itemKey: string;
    attachmentKey?: string;
    libraryID?: number;
  }) => void;
}

function getSelectableIds(proposal: ApprovalProposal): { allIds: string[]; initialSelected: string[] } {
  switch (proposal.kind) {
    case "create_annotations":
      return {
        allIds: proposal.items.map((it) => it.id),
        initialSelected: proposal.items.filter((it) => it.selected !== false).map((it) => it.id),
      };
    case "update_metadata": {
      const list = proposal.metadataDiffs ?? [];
      return {
        allIds: list.map((it) => it.id),
        initialSelected: list.filter((it) => it.selected !== false).map((it) => it.id),
      };
    }
    case "manage_tags": {
      const list = proposal.tagDiffs ?? [];
      const allIds: string[] = [];
      const initialSelected: string[] = [];
      for (const diff of list) {
        if (diff.controlledTags && diff.controlledTags.length > 0) {
          for (const ct of diff.controlledTags) {
            allIds.push(ct.id);
            if (ct.selected !== false) {
              initialSelected.push(ct.id);
            }
          }
        } else {
          allIds.push(diff.id);
          if (diff.selected !== false) {
            initialSelected.push(diff.id);
          }
        }
      }
      return { allIds, initialSelected };
    }
    case "assign_collections": {
      const list = proposal.collectionDiffs ?? [];
      return {
        allIds: list.map((it) => it.id),
        initialSelected: list.filter((it) => it.selected !== false).map((it) => it.id),
      };
    }
    case "batch_triage": {
      const meta = proposal.metadataDiffs ?? [];
      const tags = proposal.tagDiffs ?? [];
      const cols = proposal.collectionDiffs ?? [];
      return {
        allIds: [...meta.map((it) => it.id), ...tags.map((it) => it.id), ...cols.map((it) => it.id)],
        initialSelected: [
          ...meta.filter((it) => it.selected !== false).map((it) => it.id),
          ...tags.filter((it) => it.selected !== false).map((it) => it.id),
          ...cols.filter((it) => it.selected !== false).map((it) => it.id),
        ],
      };
    }
    case "import_paper": {
      const list = proposal.paperImports ?? [];
      return {
        allIds: list.map((it) => it.id),
        initialSelected: list.filter((it) => it.selected !== false).map((it) => it.id),
      };
    }
    default:
      return { allIds: [], initialSelected: [] };
  }
}

export function ApprovalCard({
  proposal,
  disabled = false,
  onApprove,
  onReject,
  onUndo,
  onPreviewAnnotation,
  onOpenImportedPaper,
}: ApprovalCardProps): JSX.Element {
  const { t } = useI18n();
  const { allIds, initialSelected } = useMemo(() => getSelectableIds(proposal), [proposal]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set(initialSelected));
  const [occurrenceChoice, setOccurrenceChoice] = useState<number | "all">(
    () => proposal.noteEdit?.selectedOccurrenceIndex ?? 0,
  );
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    setSelectedIds(new Set(initialSelected));
  }, [proposal.id, proposal.status, initialSelected]);

  useEffect(() => {
    if (proposal.noteEdit) {
      setOccurrenceChoice(proposal.noteEdit.selectedOccurrenceIndex);
    }
  }, [proposal.id, proposal.noteEdit]);

  const isEditable = proposal.status === "pending" || proposal.status === "undone";
  const isApplying = proposal.status === "applying";
  const isCommitted = proposal.status === "committed";
  const isRejected = proposal.status === "rejected";
  const isUndone = proposal.status === "undone";

  const importedPaperTargets = useMemo(() => {
    const map = new Map<
      string,
      { itemKey: string; attachmentKey?: string; libraryID?: number; hasPdf: boolean }
    >();
    if (!isCommitted || proposal.kind !== "import_paper") return map;
    const papers = proposal.paperImports ?? [];
    const fallbackKeys =
      proposal.undoSnapshot?.kind === "import_paper"
        ? proposal.undoSnapshot.createdItemKeys
        : [];
    let fallbackIdx = 0;
    for (const paper of papers) {
      const wasImported = paper.selected !== false;
      if (!wasImported) continue;
      const itemKey = paper.importedItemKey || fallbackKeys[fallbackIdx] || "";
      fallbackIdx += 1;
      if (!itemKey) continue;
      map.set(paper.id, {
        itemKey,
        attachmentKey: paper.importedAttachmentKey,
        libraryID: proposal.libraryID,
        hasPdf: Boolean(paper.importedAttachmentKey || paper.pdfImportStatus === "attached"),
      });
    }
    return map;
  }, [isCommitted, proposal]);
  const singleImportedTarget =
    importedPaperTargets.size === 1 ? Array.from(importedPaperTargets.values())[0] : undefined;

  const hasChecklist = allIds.length > 0;
  const selectedCount = useMemo(
    () => allIds.filter((id) => selectedIds.has(id)).length,
    [allIds, selectedIds],
  );
  const allSelected = hasChecklist && selectedCount === allIds.length;

  // Live recomputed unified diff when user switches disambiguation occurrence on `edit_note`
  const liveDiffLines: DiffLine[] = useMemo(() => {
    const edit = proposal.noteEdit;
    if (!edit) return [];
    if (occurrenceChoice === edit.selectedOccurrenceIndex) {
      return edit.diffLines;
    }
    const patched = applyNotePatchToHtml(
      edit.beforeHtml,
      edit.findText,
      edit.replaceText,
      occurrenceChoice,
    );
    if (!patched.ok) return edit.diffLines;
    return computeLineDiff(
      htmlToReadableNoteText(edit.beforeHtml),
      htmlToReadableNoteText(patched.patchedHtml),
      2,
    );
  }, [proposal.noteEdit, occurrenceChoice]);

  const toggleItem = (id: string) => {
    if (!isEditable || disabled) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (!isEditable || disabled) return;
    setSelectedIds(allSelected ? new Set() : new Set(allIds));
  };

  const appliedDisplayCount =
    proposal.kind === "create_annotations"
      ? (proposal.createdAnnotationKeys?.length ?? selectedCount)
      : (proposal.appliedCount ?? (hasChecklist ? selectedCount : 1));

  const statusLabel = isApplying
    ? t("approval.applying")
    : isCommitted
      ? proposal.autoApplied
        ? t("approval.autoApplied", { count: appliedDisplayCount })
        : t("approval.committed", { count: appliedDisplayCount })
      : isRejected
        ? t("approval.rejected")
        : isUndone
          ? t("approval.undone")
          : t("approval.pending");

  const renderKindIcon = () => {
    if (isCommitted) return <ShieldCheckIcon size={13} />;
    switch (proposal.kind) {
      case "create_annotations":
        return <HighlighterIcon size={13} />;
      case "update_metadata":
        return <FileTextIcon size={13} />;
      case "manage_tags":
        return <TagIcon size={13} />;
      case "assign_collections":
        return <FolderIcon size={13} />;
      case "batch_triage":
        return <ClipboardCheckIcon size={13} />;
      case "create_note":
        return <NoteIcon size={13} />;
      case "edit_note":
        return <EditIcon size={13} />;
      case "import_paper":
        return <GlobeIcon size={13} />;
      case "attach_file":
        return <FileTextIcon size={13} />;
      case "read_tool_call":
        return proposal.readToolCall?.operation === "web_lookup" ? (
          <GlobeIcon size={13} />
        ) : (
          <BookIcon size={13} />
        );
      case "mcp_tool_call":
        return <ZapIcon size={13} />;
    }
  };

  const isReadAction =
    proposal.kind === "read_tool_call" ||
    (proposal.kind === "mcp_tool_call" && Boolean(proposal.mcpToolCall?.readOnlyHint));
  const isNonZoteroWrite =
    proposal.kind === "mcp_tool_call" || proposal.kind === "read_tool_call";

  const approveDisabled = disabled || (hasChecklist && selectedCount === 0);

  return (
    <section class={`prism-approval-card status-${proposal.status}`} aria-label={proposal.title}>
      <div class="prism-approval-head">
        <div class="prism-approval-head-left">
          <span class="prism-approval-icon">{renderKindIcon()}</span>
          <div class="prism-approval-titles">
            <span class="prism-approval-title">{proposal.title}</span>
            <span class="prism-approval-summary">{proposal.summary}</span>
          </div>
        </div>
        <span class={`prism-approval-badge status-${proposal.status}`}>{statusLabel}</span>
      </div>

      <div class="prism-approval-toolbar">
        {hasChecklist && isEditable ? (
          <label class="prism-approval-select-all">
            <input type="checkbox" checked={allSelected} disabled={disabled} onChange={toggleAll} />
            <span>
              {t("approval.selectedCount", { selected: selectedCount, total: allIds.length })}
            </span>
          </label>
        ) : (
          <span class="prism-approval-count">
            {isCommitted
              ? proposal.kind === "mcp_tool_call"
                ? t("approval.executedMcp")
                : proposal.kind === "read_tool_call"
                  ? t("approval.executedRead")
                  : t("approval.savedAtomically")
              : proposal.kind === "edit_note" && (proposal.noteEdit?.occurrences.length ?? 0) > 1
                ? t("approval.multipleMatchesToolbar", {
                    count: proposal.noteEdit!.occurrences.length,
                  })
                : proposal.kind === "mcp_tool_call"
                  ? t("approval.previewMcp")
                  : proposal.kind === "read_tool_call"
                    ? t("approval.previewRead")
                    : t("approval.previewBeforeWrite")}
          </span>
        )}
        <button type="button" class="prism-link-btn" onClick={() => setExpanded((v) => !v)}>
          {expanded ? t("approval.hidePreview") : t("approval.showPreview")}
        </button>
      </div>

      {expanded && (
        <div class="prism-approval-list">
          {/* 1. Native PDF Annotations (FR-5.1) */}
          {proposal.kind === "create_annotations" &&
            proposal.items.map((item) => {
              const isChecked = selectedIds.has(item.id);
              const exactMatch = item.matchConfidence >= 0.5;
              return (
                <div
                  key={item.id}
                  class={`prism-approval-item ${isChecked ? "is-selected" : "is-deselected"}`}
                  style={{ borderLeftColor: item.color }}
                >
                  <div class="prism-approval-item-top">
                    {isEditable && (
                      <input
                        type="checkbox"
                        class="prism-approval-checkbox"
                        checked={isChecked}
                        disabled={disabled}
                        aria-label={`Select highlight on page ${item.pageNumber}`}
                        onChange={() => toggleItem(item.id)}
                      />
                    )}
                    <span
                      class="prism-color-swatch"
                      style={{ backgroundColor: item.color }}
                      title={item.colorName}
                    />
                    <span class="prism-approval-color-name">{item.colorName}</span>
                    <span class="prism-approval-type-pill">
                      {item.annotationType === "underline"
                        ? t("annSearch.typeUnderline")
                        : t("annSearch.typeHighlight")}
                    </span>
                    <span class="prism-approval-page">p. {item.pageNumber}</span>
                    <span
                      class={`prism-approval-conf ${exactMatch ? "is-exact" : "is-fallback"}`}
                      title={
                        exactMatch
                          ? t("approval.exactTooltip", {
                              pct: Math.round(item.matchConfidence * 100),
                            })
                          : t("approval.pageFallbackTooltip")
                      }
                    >
                      {exactMatch ? t("approval.exact") : t("approval.pageFallback")}
                    </span>
                    <button
                      type="button"
                      class="prism-approval-preview-btn"
                      title={t("approval.previewJumpTooltip", { page: item.pageNumber })}
                      onClick={() => onPreviewAnnotation(item)}
                    >
                      <EyeIcon size={11} />
                      <span>{t("common.preview")}</span>
                    </button>
                  </div>

                  <div class="prism-approval-quote">“{item.text}”</div>

                  {item.comment && (
                    <div class="prism-approval-comment">
                      <span class="prism-approval-comment-label">{t("annSearch.noteLabel")}</span>{" "}
                      {item.comment}
                    </div>
                  )}

                  {item.tags && item.tags.length > 0 && (
                    <div class="prism-approval-tags">
                      {item.tags.map((tag) => (
                        <span key={tag} class="prism-approval-tag">
                          <TagIcon size={9} />
                          <span>{tag}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

          {/* 2. Metadata Diffs (FR-7.1, FR-7.2 & FR-23.4 unified batch_triage) */}
          {(proposal.kind === "update_metadata" || proposal.kind === "batch_triage") &&
            (proposal.metadataDiffs?.length ?? 0) > 0 &&
            proposal.kind === "batch_triage" && (
              <div class="prism-triage-approval-section-label">
                <FileTextIcon size={11} />
                <span>{t("triage.sectionMetadata", { count: proposal.metadataDiffs?.length ?? 0 })}</span>
              </div>
            )}
          {(proposal.kind === "update_metadata" || proposal.kind === "batch_triage") &&
            (proposal.metadataDiffs ?? []).map((diff) => {
              const isChecked = selectedIds.has(diff.id);
              return (
                <div
                  key={diff.id}
                  class={`prism-approval-item prism-diff-card ${isChecked ? "is-selected" : "is-deselected"}`}
                >
                  <div class="prism-approval-item-top">
                    {isEditable && (
                      <input
                        type="checkbox"
                        class="prism-approval-checkbox"
                        checked={isChecked}
                        disabled={disabled}
                        aria-label={`Select metadata update for ${diff.paperTitle}`}
                        onChange={() => toggleItem(diff.id)}
                      />
                    )}
                    <span class="prism-diff-paper-title" title={diff.paperTitle}>
                      {diff.paperTitle}
                    </span>
                    {diff.source && <span class="prism-approval-type-pill">{diff.source}</span>}
                  </div>
                  <div class="prism-meta-diff-rows">
                    {diff.changes.map((ch) => (
                      <div key={ch.field} class="prism-meta-diff-row">
                        <span class="prism-meta-field-name">{ch.label}</span>
                        <div class="prism-meta-field-vals">
                          <span class="prism-meta-before">
                            {ch.before ? ch.before.slice(0, 140) : t("approval.emptyValue")}
                          </span>
                          <span class="prism-meta-arrow">→</span>
                          <span class="prism-meta-after">
                            {ch.after.slice(0, 180)}
                            {ch.after.length > 180 ? "…" : ""}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

          {/* 3. Tag Management Diffs (FR-7.1, FR-7.2, FR-23.4 & FR-48.2 Controlled Taxonomy) */}
          {(proposal.kind === "manage_tags" || proposal.kind === "batch_triage") &&
            (proposal.tagDiffs?.length ?? 0) > 0 &&
            proposal.kind === "batch_triage" && (
              <div class="prism-triage-approval-section-label">
                <TagIcon size={11} />
                <span>{t("triage.sectionTags", { count: proposal.tagDiffs?.length ?? 0 })}</span>
              </div>
            )}
          {proposal.kind === "manage_tags" &&
            (proposal.tagDiffs ?? []).some((d) => (d.controlledTags?.length ?? 0) > 0) && (() => {
              const allCt = (proposal.tagDiffs ?? []).flatMap((d) => d.controlledTags ?? []);
              const canonCount = allCt.filter((c) => c.matchKind === "canonical").length;
              const synCount = allCt.filter((c) => c.matchKind === "synonym").length;
              const newCount = allCt.filter((c) => c.matchKind === "new_candidate").length;
              return (
                <div class="prism-ctag-legend">
                  {canonCount > 0 && (
                    <span class="prism-ctag-badge is-canonical">
                      {t("tagTaxonomy.badgeCanonical")} · {canonCount}
                    </span>
                  )}
                  {synCount > 0 && (
                    <span class="prism-ctag-badge is-synonym">
                      {t("tagTaxonomy.badgeSynonym")} · {synCount}
                    </span>
                  )}
                  {newCount > 0 && (
                    <span class="prism-ctag-badge is-new_candidate">
                      {t("tagTaxonomy.badgeNewCandidate")} · {newCount}
                    </span>
                  )}
                </div>
              );
            })()}
          {(proposal.kind === "manage_tags" || proposal.kind === "batch_triage") &&
            (proposal.tagDiffs ?? []).map((diff) => {
              const controlled = diff.controlledTags;
              if (proposal.kind === "manage_tags" && controlled && controlled.length > 0) {
                const tagIds = controlled.map((ct) => ct.id);
                const checkedTagCount = tagIds.filter((id) => selectedIds.has(id)).length;
                const paperAllChecked = checkedTagCount === tagIds.length;
                const paperAnyChecked = checkedTagCount > 0;
                const togglePaperTags = () => {
                  if (!isEditable || disabled) return;
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    if (paperAllChecked) {
                      for (const id of tagIds) next.delete(id);
                    } else {
                      for (const id of tagIds) next.add(id);
                    }
                    return next;
                  });
                };

                // Group controlled tags by facet, keeping Proposed New Tags last
                const facetGroups = new Map<
                  string,
                  { label: string; color?: string; isProposed: boolean; items: typeof controlled }
                >();
                for (const ct of controlled) {
                  const key = ct.facetId || "__ungrouped__";
                  const existingGroup = facetGroups.get(key);
                  if (existingGroup) {
                    existingGroup.items.push(ct);
                  } else {
                    facetGroups.set(key, {
                      label:
                        ct.matchKind === "new_candidate"
                          ? t("tagTaxonomy.proposedNewSection")
                          : ct.facetLabel || t("tagTaxonomy.ungroupedFacet"),
                      color: ct.facetColor,
                      isProposed: ct.matchKind === "new_candidate",
                      items: [ct],
                    });
                  }
                }
                const orderedGroups = Array.from(facetGroups.entries()).sort(
                  ([, a], [, b]) => Number(a.isProposed) - Number(b.isProposed),
                );

                return (
                  <div
                    key={diff.id}
                    class={`prism-approval-item prism-diff-card prism-ctag-paper-card ${paperAnyChecked ? "is-selected" : "is-deselected"}`}
                  >
                    <div class="prism-approval-item-top">
                      {isEditable && (
                        <input
                          type="checkbox"
                          class="prism-approval-checkbox"
                          checked={paperAllChecked}
                          ref={(el) => {
                            if (el) el.indeterminate = paperAnyChecked && !paperAllChecked;
                          }}
                          disabled={disabled}
                          aria-label={`Select all tag changes for ${diff.paperTitle}`}
                          onChange={togglePaperTags}
                        />
                      )}
                      <span class="prism-diff-paper-title" title={diff.paperTitle}>
                        {diff.paperTitle}
                      </span>
                      <span class="prism-ctag-paper-count">
                        {checkedTagCount}/{tagIds.length}
                      </span>
                    </div>

                    <div class="prism-ctag-facet-groups">
                      {orderedGroups.map(([groupKey, group]) => (
                        <div
                          key={groupKey}
                          class={`prism-ctag-facet-group ${group.isProposed ? "is-proposed" : ""}`}
                        >
                          <div class="prism-ctag-facet-label">
                            <span
                              class="prism-taxonomy-facet-dot"
                              style={{ backgroundColor: group.color || "#6366f1" }}
                            />
                            <span>{group.label}</span>
                          </div>
                          <div class="prism-ctag-rows">
                            {group.items.map((ct) => {
                              const tagChecked = selectedIds.has(ct.id);
                              return (
                                <div
                                  key={ct.id}
                                  class={`prism-ctag-row ${tagChecked ? "is-checked" : "is-unchecked"} ${isEditable && !disabled ? "is-clickable" : ""}`}
                                  onClick={() => {
                                    if (isEditable && !disabled) toggleItem(ct.id);
                                  }}
                                >
                                  <div class="prism-ctag-row-top">
                                    {isEditable && (
                                      <input
                                        type="checkbox"
                                        class="prism-approval-checkbox"
                                        checked={tagChecked}
                                        disabled={disabled}
                                        aria-label={`Select tag ${ct.tag}`}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={() => toggleItem(ct.id)}
                                      />
                                    )}
                                    <span class={`prism-diff-pill is-add is-match-${ct.matchKind}`}>
                                      + {ct.tag}
                                    </span>
                                    <span class={`prism-ctag-badge is-${ct.matchKind}`}>
                                      {ct.matchKind === "canonical"
                                        ? t("tagTaxonomy.badgeCanonical")
                                        : ct.matchKind === "synonym"
                                          ? ct.mappedFrom
                                            ? t("tagTaxonomy.badgeSynonymFrom", {
                                                from: ct.mappedFrom,
                                              })
                                            : t("tagTaxonomy.badgeSynonym")
                                          : t("tagTaxonomy.badgeNewCandidateShort")}
                                    </span>
                                  </div>
                                  {ct.evidence && (
                                    <div class="prism-ctag-evidence">{ct.evidence}</div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    {diff.removeTags.length > 0 && (
                      <div class="prism-approval-tags">
                        {diff.removeTags.map((rm) => (
                          <span key={`rem-${rm}`} class="prism-diff-pill is-del">
                            − {rm}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              const isChecked = selectedIds.has(diff.id);
              return (
                <div
                  key={diff.id}
                  class={`prism-approval-item prism-diff-card ${isChecked ? "is-selected" : "is-deselected"}`}
                >
                  <div class="prism-approval-item-top">
                    {isEditable && (
                      <input
                        type="checkbox"
                        class="prism-approval-checkbox"
                        checked={isChecked}
                        disabled={disabled}
                        aria-label={`Select tag changes for ${diff.paperTitle}`}
                        onChange={() => toggleItem(diff.id)}
                      />
                    )}
                    <span class="prism-diff-paper-title" title={diff.paperTitle}>
                      {diff.paperTitle}
                    </span>
                  </div>
                  <div class="prism-approval-tags">
                    {diff.addTags.map((t) => (
                      <span key={`add-${t}`} class="prism-diff-pill is-add">
                        + {t}
                      </span>
                    ))}
                    {diff.removeTags.map((t) => (
                      <span key={`rem-${t}`} class="prism-diff-pill is-del">
                        − {t}
                      </span>
                    ))}
                  </div>
                  {diff.reason && <div class="prism-diff-reason">{diff.reason}</div>}
                </div>
              );
            })}

          {/* 4. Collection Assignment Diffs (FR-7.1, FR-7.2 & FR-23.4 unified batch_triage) */}
          {(proposal.kind === "assign_collections" || proposal.kind === "batch_triage") &&
            (proposal.collectionDiffs?.length ?? 0) > 0 &&
            proposal.kind === "batch_triage" && (
              <div class="prism-triage-approval-section-label">
                <FolderIcon size={11} />
                <span>
                  {t("triage.sectionCollections", {
                    count: proposal.collectionDiffs?.length ?? 0,
                  })}
                </span>
              </div>
            )}
          {(proposal.kind === "assign_collections" || proposal.kind === "batch_triage") &&
            (proposal.collectionDiffs ?? []).map((diff) => {
              const isChecked = selectedIds.has(diff.id);
              return (
                <div
                  key={diff.id}
                  class={`prism-approval-item prism-diff-card ${isChecked ? "is-selected" : "is-deselected"}`}
                >
                  <div class="prism-approval-item-top">
                    {isEditable && (
                      <input
                        type="checkbox"
                        class="prism-approval-checkbox"
                        checked={isChecked}
                        disabled={disabled}
                        aria-label={`Select collection changes for ${diff.paperTitle}`}
                        onChange={() => toggleItem(diff.id)}
                      />
                    )}
                    <span class="prism-diff-paper-title" title={diff.paperTitle}>
                      {diff.paperTitle}
                    </span>
                  </div>
                  <div class="prism-approval-tags">
                    {diff.addCollections.map((c) => {
                      const label = c.path || c.name;
                      return (
                        <span
                          key={`add-${c.key}`}
                          class={`prism-diff-pill is-add ${c.isNew ? "is-new-col" : ""}`}
                          title={
                            c.isNew
                              ? t("approval.newCollectionTooltip", { name: label })
                              : t("approval.existingCollectionTooltip", { name: label })
                          }
                        >
                          <FolderIcon size={10} />
                          {c.isNew ? t("approval.newCollectionPrefix", { name: label }) : `+ ${label}`}
                        </span>
                      );
                    })}
                    {diff.removeCollections.map((c) => {
                      const label = c.path || c.name;
                      return (
                        <span key={`rem-${c.key}`} class="prism-diff-pill is-del">
                          <FolderIcon size={10} />− {label}
                        </span>
                      );
                    })}
                  </div>
                  {diff.reason && <div class="prism-diff-reason">{diff.reason}</div>}
                </div>
              );
            })}

          {/* 5. Create Note Preview (FR-7.1 & FR-7.3) */}
          {proposal.kind === "create_note" && proposal.noteCreate && (
            <div class="prism-approval-item prism-diff-card">
              <div class="prism-approval-item-top">
                <span class="prism-approval-type-pill">
                  {proposal.noteCreate.standalone ? t("msg.standaloneNote") : t("msg.childNote")}
                </span>
                <span class="prism-diff-paper-title">{proposal.noteCreate.title}</span>
              </div>
              {proposal.noteCreate.parentPaperTitle && !proposal.noteCreate.standalone && (
                <div class="prism-diff-reason">
                  {t("approval.parentPaper", { title: proposal.noteCreate.parentPaperTitle })}
                </div>
              )}
              <pre class="prism-note-preview-md">
                {proposal.noteCreate.markdown.slice(0, 900)}
                {proposal.noteCreate.markdown.length > 900 ? "\n…" : ""}
              </pre>
              {proposal.noteCreate.tags && proposal.noteCreate.tags.length > 0 && (
                <div class="prism-approval-tags">
                  {proposal.noteCreate.tags.map((tg) => (
                    <span key={tg} class="prism-approval-tag">
                      <TagIcon size={9} />
                      <span>{tg}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 6. Surgical Note Edit with Disambiguation UI & Unified Diff (FR-7.1 & FR-7.3) */}
          {proposal.kind === "edit_note" && proposal.noteEdit && (
            <div class="prism-approval-item prism-diff-card">
              <div class="prism-approval-item-top">
                <span class="prism-approval-type-pill">{t("approval.surgicalPatch")}</span>
                <span class="prism-diff-paper-title">{proposal.noteEdit.noteTitle}</span>
              </div>

              {proposal.noteEdit.occurrences.length > 1 && isEditable && (
                <div class="prism-disambig-box">
                  <div class="prism-disambig-head">
                    {t("approval.multipleMatchesPrompt", {
                      count: proposal.noteEdit.occurrences.length,
                    })}
                  </div>
                  <div class="prism-disambig-options">
                    {proposal.noteEdit.occurrences.map((occ) => (
                      <button
                        key={occ.index}
                        type="button"
                        class={`prism-disambig-btn ${occurrenceChoice === occ.index ? "is-active" : ""}`}
                        onClick={() => setOccurrenceChoice(occ.index)}
                      >
                        <span class="prism-disambig-idx">
                          {t("approval.matchNum", { num: occ.index + 1 })}
                        </span>
                        <span class="prism-disambig-ctx">
                          {occ.beforeContext}
                          <mark>{occ.matchedText.slice(0, 60)}</mark>
                          {occ.afterContext}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      class={`prism-disambig-btn ${occurrenceChoice === "all" ? "is-active" : ""}`}
                      onClick={() => setOccurrenceChoice("all")}
                    >
                      <span class="prism-disambig-idx">
                        {t("approval.replaceAll", {
                          count: proposal.noteEdit.occurrences.length,
                        })}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              <div
                class="prism-unified-diff"
                role="region"
                aria-label={t("approval.notePatchDiffAria")}
              >
                {liveDiffLines.map((line, idx) => (
                  <div key={idx} class={`prism-diff-line type-${line.type}`}>
                    <span class="prism-diff-sign">
                      {line.type === "del" ? "−" : line.type === "add" ? "+" : " "}
                    </span>
                    <span class="prism-diff-text">{line.text || " "}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 7. Web Search / DOI Paper Import (FR-8.1) */}
          {proposal.kind === "import_paper" &&
            (proposal.paperImports ?? []).map((paper) => {
              const isChecked = selectedIds.has(paper.id);
              const openTarget = importedPaperTargets.get(paper.id);
              return (
                <div
                  key={paper.id}
                  class={`prism-approval-item prism-diff-card ${isChecked ? "is-selected" : "is-deselected"}`}
                >
                  <div class="prism-approval-item-top">
                    {isEditable && (
                      <input
                        type="checkbox"
                        class="prism-approval-checkbox"
                        checked={isChecked}
                        disabled={disabled}
                        aria-label={`Select paper ${paper.title}`}
                        onChange={() => toggleItem(paper.id)}
                      />
                    )}
                    <span class="prism-diff-paper-title" title={paper.title}>
                      {paper.title}
                    </span>
                    {paper.year && <span class="prism-approval-type-pill">{paper.year}</span>}
                    {openTarget && onOpenImportedPaper && (
                      <button
                        type="button"
                        class="prism-approval-preview-btn prism-approval-open-btn"
                        title={t("approval.openPaperTooltip")}
                        onClick={() =>
                          onOpenImportedPaper({
                            itemKey: openTarget.itemKey,
                            attachmentKey: openTarget.attachmentKey,
                            libraryID: openTarget.libraryID,
                          })
                        }
                      >
                        <ExternalWindowIcon size={11} />
                        <span>
                          {openTarget.hasPdf
                            ? t("approval.openPaperPdf")
                            : t("approval.openPaper")}
                        </span>
                      </button>
                    )}
                  </div>
                  <div class="prism-diff-reason">
                    {[
                      paper.authors.slice(0, 3).join(", ") + (paper.authors.length > 3 ? " et al." : ""),
                      paper.venue,
                      typeof paper.citedByCount === "number"
                        ? t("approval.citationsSuffix", { count: paper.citedByCount })
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {(() => {
                    const colList =
                      paper.collections && paper.collections.length > 0
                        ? paper.collections
                        : paper.collectionName || paper.collectionKey
                          ? [
                              {
                                key: paper.collectionKey,
                                name: paper.collectionName ?? paper.collectionKey ?? "",
                                path: paper.collectionName ?? paper.collectionKey,
                                isNew: paper.isNewCollection,
                              },
                            ]
                          : [];
                    const hasPdfBadge = Boolean(paper.pdfImportStatus || paper.openAccessPdfUrl);
                    if (colList.length === 0 && !hasPdfBadge) return null;
                    const pdfStatus =
                      paper.pdfImportStatus ??
                      (paper.openAccessPdfUrl ? "available" : "lookup_on_import");
                    return (
                      <div class="prism-approval-tags">
                        {colList.map((col, idx) => {
                          const label = col.path || col.name;
                          return (
                            <span
                              key={`${col.key ?? label}-${idx}`}
                              class={`prism-approval-tag ${col.isNew ? "is-new-col" : ""}`}
                              title={
                                col.isNew
                                  ? t("approval.newCollectionTooltip", { name: label })
                                  : t("approval.existingCollectionTooltip", { name: label })
                              }
                            >
                              <FolderIcon size={10} />
                              <span>
                                {col.isNew
                                  ? t("approval.newCollectionPrefix", { name: label })
                                  : label}
                              </span>
                            </span>
                          );
                        })}
                        {hasPdfBadge && (
                          <span
                            class={`prism-approval-tag ${
                              pdfStatus === "attached"
                                ? "is-pdf-ok"
                                : pdfStatus === "available"
                                  ? "is-pdf-ready"
                                  : pdfStatus === "unavailable"
                                    ? "is-pdf-missing"
                                    : ""
                            }`}
                            title={paper.pdfImportDetail ?? t("approval.pdfStatusTooltip")}
                          >
                            <FileTextIcon size={10} />
                            <span>
                              {pdfStatus === "attached"
                                ? t("approval.pdfAttached")
                                : pdfStatus === "available"
                                  ? t("approval.pdfReady")
                                  : pdfStatus === "unavailable"
                                    ? t("approval.pdfUnavailable")
                                    : t("approval.pdfAutoFind")}
                            </span>
                          </span>
                        )}
                      </div>
                    );
                  })()}
                  {paper.reason && <div class="prism-diff-reason">{paper.reason}</div>}
                  {paper.doi ? (
                    <div class="prism-diff-reason">DOI: {paper.doi}</div>
                  ) : paper.url ? (
                    <div class="prism-diff-reason">{paper.url}</div>
                  ) : null}
                </div>
              );
            })}

          {/* 7b. Save Generated File as Zotero Attachment (FR-14.2) */}
          {proposal.kind === "attach_file" && proposal.fileAttach && (
            <div class="prism-approval-item prism-diff-card">
              <div class="prism-approval-item-top">
                <span class="prism-approval-type-pill">
                  {(
                    proposal.fileAttach.filename.includes(".")
                      ? proposal.fileAttach.filename.split(".").pop() || "FILE"
                      : "FILE"
                  )
                    .toUpperCase()
                    .slice(0, 6)}
                </span>
                <span class="prism-diff-paper-title" title={proposal.fileAttach.filename}>
                  {proposal.fileAttach.filename}
                </span>
                <span class="prism-approval-type-pill">
                  {proposal.fileAttach.byteSize >= 1024 * 1024
                    ? `${(proposal.fileAttach.byteSize / (1024 * 1024)).toFixed(1)} MB`
                    : proposal.fileAttach.byteSize >= 1024
                      ? `${Math.max(1, Math.round(proposal.fileAttach.byteSize / 1024))} KB`
                      : `${proposal.fileAttach.byteSize} B`}
                </span>
                {isCommitted &&
                  onOpenImportedPaper &&
                  (proposal.fileAttach.createdParentItemKey ||
                    proposal.fileAttach.targetItemKey) && (
                    <button
                      type="button"
                      class="prism-approval-preview-btn prism-approval-open-btn"
                      title={t("approval.openAttachment")}
                      onClick={() =>
                        onOpenImportedPaper({
                          itemKey:
                            proposal.fileAttach!.createdParentItemKey ??
                            proposal.fileAttach!.targetItemKey!,
                          attachmentKey: proposal.fileAttach!.attachedItemKey,
                          libraryID: proposal.libraryID,
                        })
                      }
                    >
                      <ExternalWindowIcon size={11} />
                      <span>{t("approval.openAttachment")}</span>
                    </button>
                  )}
              </div>
              <div class="prism-diff-reason">
                {proposal.fileAttach.standalone || !proposal.fileAttach.targetPaperTitle
                  ? t("approval.attachFileStandalone")
                  : t("approval.attachFileTarget", {
                      title: proposal.fileAttach.targetPaperTitle,
                    })}
                {proposal.fileAttach.mimeType ? ` · ${proposal.fileAttach.mimeType}` : ""}
              </div>
              {proposal.fileAttach.tag && (
                <div class="prism-approval-tags">
                  <span class="prism-approval-tag">
                    <TagIcon size={10} />
                    <span>{proposal.fileAttach.tag}</span>
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 8. External MCP Tool Call Approval Gate (FR-8.4) */}
          {proposal.kind === "mcp_tool_call" && proposal.mcpToolCall && (
            <div class="prism-approval-item prism-diff-card">
              <div class="prism-approval-item-top">
                {typeof proposal.mcpToolCall.readOnlyHint === "boolean" && (
                  <span
                    class={`prism-perm-badge ${
                      proposal.mcpToolCall.readOnlyHint ? "is-read" : "is-write"
                    }`}
                  >
                    {proposal.mcpToolCall.readOnlyHint
                      ? t("approval.categoryRead")
                      : t("approval.categoryWrite")}
                  </span>
                )}
                <span class="prism-approval-type-pill">
                  MCP · {proposal.mcpToolCall.serverName}
                </span>
                <span class="prism-diff-paper-title">
                  <code>{proposal.mcpToolCall.toolName}</code>
                </span>
              </div>
              {proposal.mcpToolCall.description && (
                <div class="prism-diff-reason">{proposal.mcpToolCall.description}</div>
              )}
              <pre class="prism-note-preview-md">
                {JSON.stringify(proposal.mcpToolCall.parsedArguments, null, 2)}
              </pre>
              {proposal.mcpToolCall.resultContent && (
                <div class="prism-approval-comment">
                  <span class="prism-approval-comment-label">{t("approval.outputLabel")}</span>{" "}
                  {proposal.mcpToolCall.resultContent.slice(0, 500)}
                  {proposal.mcpToolCall.resultContent.length > 500 ? "…" : ""}
                </div>
              )}
            </div>
          )}

          {/* 9. Built-in Read Tool Call Approval Gate */}
          {proposal.kind === "read_tool_call" && proposal.readToolCall && (
            <div class="prism-approval-item prism-diff-card">
              <div class="prism-approval-item-top">
                <span class="prism-perm-badge is-read">{t("approval.categoryRead")}</span>
                <span class="prism-approval-type-pill">
                  {proposal.readToolCall.operation === "web_lookup"
                    ? t("settings.agentOp.web_lookup")
                    : t("settings.agentOp.read_library")}
                </span>
                <span class="prism-diff-paper-title">
                  <code>{proposal.readToolCall.toolName}</code>
                </span>
              </div>
              {proposal.readToolCall.description && (
                <div class="prism-diff-reason">{proposal.readToolCall.description}</div>
              )}
              <pre class="prism-note-preview-md">
                {JSON.stringify(proposal.readToolCall.parsedArguments, null, 2)}
              </pre>
              {proposal.readToolCall.resultPreview && (
                <div class="prism-approval-comment">
                  <span class="prism-approval-comment-label">{t("approval.outputLabel")}</span>{" "}
                  {proposal.readToolCall.resultPreview.slice(0, 500)}
                  {proposal.readToolCall.resultPreview.length > 500 ? "…" : ""}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {proposal.error && (
        <div class="prism-approval-error" role="alert">
          {proposal.error}
        </div>
      )}

      <div class="prism-approval-footer">
        {isEditable && (
          <>
            <button
              type="button"
              class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
              disabled={approveDisabled}
              onClick={() =>
                onApprove(
                  proposal.id,
                  Array.from(selectedIds),
                  proposal,
                  proposal.kind === "edit_note" ? occurrenceChoice : undefined,
                )
              }
            >
              <CheckIcon size={12} />
              <span>
                {isUndone
                  ? hasChecklist
                    ? t("approval.reapplyCount", { count: selectedCount })
                    : t("approval.reapply")
                  : hasChecklist
                    ? t("approval.approveCount", { count: selectedCount })
                    : isReadAction
                      ? t("approval.approveRun")
                      : t("approval.approve")}
              </span>
            </button>
            {proposal.status === "pending" && (
              <button
                type="button"
                class="prism-btn-mini"
                disabled={disabled}
                onClick={() => onReject(proposal.id, proposal)}
              >
                {t("approval.reject")}
              </button>
            )}
          </>
        )}

        {isApplying && (
          <span class="prism-approval-status-note">
            {proposal.applyingProgress ||
              (proposal.kind === "import_paper"
                ? t("approval.applyingImport")
                : t("approval.applyingChanges"))}
          </span>
        )}

        {isCommitted && (
          <>
            <span class="prism-approval-status-note is-ok">
              <CheckIcon size={12} />
              <span>
                {proposal.kind === "mcp_tool_call"
                  ? t("approval.executedMcp")
                  : proposal.kind === "read_tool_call"
                    ? t("approval.executedRead")
                    : proposal.autoApplied
                      ? t("approval.autoAppliedZotero")
                      : t("approval.committedZotero")}
              </span>
            </span>
            {singleImportedTarget && !expanded && onOpenImportedPaper && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon prism-approval-open-btn"
                title={t("approval.openPaperTooltip")}
                onClick={() =>
                  onOpenImportedPaper({
                    itemKey: singleImportedTarget.itemKey,
                    attachmentKey: singleImportedTarget.attachmentKey,
                    libraryID: singleImportedTarget.libraryID,
                  })
                }
              >
                <ExternalWindowIcon size={11} />
                <span>
                  {singleImportedTarget.hasPdf
                    ? t("approval.openPaperPdf")
                    : t("approval.openPaper")}
                </span>
              </button>
            )}
            {!isNonZoteroWrite && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                disabled={disabled}
                title={t("approval.undoTooltip")}
                onClick={() => onUndo(proposal.id, proposal)}
              >
                <UndoIcon size={11} />
                <span>{t("approval.undo")}</span>
              </button>
            )}
          </>
        )}

        {isRejected && (
          <span class="prism-approval-status-note">
            {isNonZoteroWrite ? t("approval.rejectedReadNote") : t("approval.rejectedNote")}
          </span>
        )}
      </div>
    </section>
  );
}
