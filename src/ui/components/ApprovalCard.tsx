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
import {
  CheckIcon,
  EditIcon,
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
      return {
        allIds: list.map((it) => it.id),
        initialSelected: list.filter((it) => it.selected !== false).map((it) => it.id),
      };
    }
    case "assign_collections": {
      const list = proposal.collectionDiffs ?? [];
      return {
        allIds: list.map((it) => it.id),
        initialSelected: list.filter((it) => it.selected !== false).map((it) => it.id),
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
}: ApprovalCardProps): JSX.Element {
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
    ? "Applying…"
    : isCommitted
      ? `Applied (${appliedDisplayCount})`
      : isRejected
        ? "Rejected"
        : isUndone
          ? "Undone"
          : "Pending approval";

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
      case "create_note":
        return <NoteIcon size={13} />;
      case "edit_note":
        return <EditIcon size={13} />;
      case "import_paper":
        return <GlobeIcon size={13} />;
      case "mcp_tool_call":
        return <ZapIcon size={13} />;
    }
  };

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
              {selectedCount} / {allIds.length} selected
            </span>
          </label>
        ) : (
          <span class="prism-approval-count">
            {isCommitted
              ? "Changes saved atomically in Zotero"
              : proposal.kind === "edit_note" && (proposal.noteEdit?.occurrences.length ?? 0) > 1
                ? `${proposal.noteEdit!.occurrences.length} matches found — choose target`
                : "Preview before writing to Zotero"}
          </span>
        )}
        <button type="button" class="prism-link-btn" onClick={() => setExpanded((v) => !v)}>
          {expanded ? "Hide preview" : "Show preview"}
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
                      {item.annotationType === "underline" ? "Underline" : "Highlight"}
                    </span>
                    <span class="prism-approval-page">p. {item.pageNumber}</span>
                    <span
                      class={`prism-approval-conf ${exactMatch ? "is-exact" : "is-fallback"}`}
                      title={
                        exactMatch
                          ? `Matched PDF text layer (${Math.round(item.matchConfidence * 100)}%)`
                          : "Could not find exact text span; will place page-top anchor"
                      }
                    >
                      {exactMatch ? "Exact" : "Page fallback"}
                    </span>
                    <button
                      type="button"
                      class="prism-approval-preview-btn"
                      title={`Jump to p. ${item.pageNumber} in Zotero PDF Reader`}
                      onClick={() => onPreviewAnnotation(item)}
                    >
                      <EyeIcon size={11} />
                      <span>Preview</span>
                    </button>
                  </div>

                  <div class="prism-approval-quote">“{item.text}”</div>

                  {item.comment && (
                    <div class="prism-approval-comment">
                      <span class="prism-approval-comment-label">Note:</span> {item.comment}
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

          {/* 2. Metadata Diffs (FR-7.1 & FR-7.2) */}
          {proposal.kind === "update_metadata" &&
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
                            {ch.before ? ch.before.slice(0, 140) : "(empty)"}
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

          {/* 3. Tag Management Diffs (FR-7.1 & FR-7.2) */}
          {proposal.kind === "manage_tags" &&
            (proposal.tagDiffs ?? []).map((diff) => {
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

          {/* 4. Collection Assignment Diffs (FR-7.1 & FR-7.2) */}
          {proposal.kind === "assign_collections" &&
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
                    {diff.addCollections.map((c) => (
                      <span key={`add-${c.key}`} class="prism-diff-pill is-add">
                        <FolderIcon size={10} />+ {c.name}
                      </span>
                    ))}
                    {diff.removeCollections.map((c) => (
                      <span key={`rem-${c.key}`} class="prism-diff-pill is-del">
                        <FolderIcon size={10} />− {c.name}
                      </span>
                    ))}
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
                  {proposal.noteCreate.standalone ? "Standalone Note" : "Child Note"}
                </span>
                <span class="prism-diff-paper-title">{proposal.noteCreate.title}</span>
              </div>
              {proposal.noteCreate.parentPaperTitle && !proposal.noteCreate.standalone && (
                <div class="prism-diff-reason">
                  Parent paper: {proposal.noteCreate.parentPaperTitle}
                </div>
              )}
              <pre class="prism-note-preview-md">
                {proposal.noteCreate.markdown.slice(0, 900)}
                {proposal.noteCreate.markdown.length > 900 ? "\n…" : ""}
              </pre>
              {proposal.noteCreate.tags && proposal.noteCreate.tags.length > 0 && (
                <div class="prism-approval-tags">
                  {proposal.noteCreate.tags.map((t) => (
                    <span key={t} class="prism-approval-tag">
                      <TagIcon size={9} />
                      <span>{t}</span>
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
                <span class="prism-approval-type-pill">Surgical Patch</span>
                <span class="prism-diff-paper-title">{proposal.noteEdit.noteTitle}</span>
              </div>

              {proposal.noteEdit.occurrences.length > 1 && isEditable && (
                <div class="prism-disambig-box">
                  <div class="prism-disambig-head">
                    Multiple matches ({proposal.noteEdit.occurrences.length}) — choose which
                    occurrence to replace:
                  </div>
                  <div class="prism-disambig-options">
                    {proposal.noteEdit.occurrences.map((occ) => (
                      <button
                        key={occ.index}
                        type="button"
                        class={`prism-disambig-btn ${occurrenceChoice === occ.index ? "is-active" : ""}`}
                        onClick={() => setOccurrenceChoice(occ.index)}
                      >
                        <span class="prism-disambig-idx">Match #{occ.index + 1}</span>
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
                        Replace all ({proposal.noteEdit.occurrences.length})
                      </span>
                    </button>
                  </div>
                </div>
              )}

              <div class="prism-unified-diff" role="region" aria-label="Note patch diff">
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
                  </div>
                  <div class="prism-diff-reason">
                    {[
                      paper.authors.slice(0, 3).join(", ") + (paper.authors.length > 3 ? " et al." : ""),
                      paper.venue,
                      typeof paper.citedByCount === "number" ? `${paper.citedByCount} citations` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {(paper.collectionName || paper.collectionKey) && (
                    <div class="prism-approval-tags">
                      <span class="prism-approval-tag">
                        <FolderIcon size={10} />
                        <span>
                          {paper.isNewCollection
                            ? `+ New collection: ${paper.collectionName}`
                            : (paper.collectionName ?? paper.collectionKey)}
                        </span>
                      </span>
                    </div>
                  )}
                  {paper.reason && <div class="prism-diff-reason">{paper.reason}</div>}
                  {paper.doi ? (
                    <div class="prism-diff-reason">DOI: {paper.doi}</div>
                  ) : paper.url ? (
                    <div class="prism-diff-reason">{paper.url}</div>
                  ) : null}
                </div>
              );
            })}

          {/* 8. External MCP Tool Call Approval Gate (FR-8.4) */}
          {proposal.kind === "mcp_tool_call" && proposal.mcpToolCall && (
            <div class="prism-approval-item prism-diff-card">
              <div class="prism-approval-item-top">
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
                  <span class="prism-approval-comment-label">Output:</span>{" "}
                  {proposal.mcpToolCall.resultContent.slice(0, 500)}
                  {proposal.mcpToolCall.resultContent.length > 500 ? "…" : ""}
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
                    ? `Re-apply (${selectedCount})`
                    : "Re-apply"
                  : hasChecklist
                    ? `Approve & Apply (${selectedCount})`
                    : "Approve & Apply"}
              </span>
            </button>
            {proposal.status === "pending" && (
              <button
                type="button"
                class="prism-btn-mini"
                disabled={disabled}
                onClick={() => onReject(proposal.id, proposal)}
              >
                Reject
              </button>
            )}
          </>
        )}

        {isApplying && <span class="prism-approval-status-note">Applying changes to Zotero…</span>}

        {isCommitted && (
          <>
            <span class="prism-approval-status-note is-ok">
              <CheckIcon size={12} />
              <span>
                {proposal.kind === "mcp_tool_call" ? "Executed via MCP" : "Committed to Zotero"}
              </span>
            </span>
            {proposal.kind !== "mcp_tool_call" && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                disabled={disabled}
                title="Atomically revert every change applied by this action"
                onClick={() => onUndo(proposal.id, proposal)}
              >
                <UndoIcon size={11} />
                <span>Undo</span>
              </button>
            )}
          </>
        )}

        {isRejected && (
          <span class="prism-approval-status-note">
            Proposal dismissed — no changes written to Zotero.
          </span>
        )}
      </div>
    </section>
  );
}
