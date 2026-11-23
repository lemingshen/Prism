import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ApprovalProposal, ProposedPdfAnnotationItem } from "../../core/types";
import { CheckIcon, EyeIcon, HighlighterIcon, ShieldCheckIcon, TagIcon, UndoIcon } from "./Icons";

interface ApprovalCardProps {
  proposal: ApprovalProposal;
  disabled?: boolean;
  onApprove: (proposalId: string, selectedItemIds: string[], proposal: ApprovalProposal) => void;
  onReject: (proposalId: string, proposal: ApprovalProposal) => void;
  onUndo: (proposalId: string, proposal: ApprovalProposal) => void;
  onPreviewAnnotation: (item: ProposedPdfAnnotationItem) => void;
}

export function ApprovalCard({
  proposal,
  disabled = false,
  onApprove,
  onReject,
  onUndo,
  onPreviewAnnotation,
}: ApprovalCardProps): JSX.Element {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(proposal.items.filter((it) => it.selected !== false).map((it) => it.id)),
  );
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    setSelectedIds(
      new Set(proposal.items.filter((it) => it.selected !== false).map((it) => it.id)),
    );
  }, [proposal.id, proposal.status, proposal.items]);

  const isEditable = proposal.status === "pending" || proposal.status === "undone";
  const isApplying = proposal.status === "applying";
  const isCommitted = proposal.status === "committed";
  const isRejected = proposal.status === "rejected";
  const isUndone = proposal.status === "undone";

  const selectedCount = useMemo(
    () => proposal.items.filter((it) => selectedIds.has(it.id)).length,
    [proposal.items, selectedIds],
  );
  const allSelected = selectedCount === proposal.items.length && proposal.items.length > 0;

  const toggleItem = (id: string) => {
    if (!isEditable || disabled) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (!isEditable || disabled) return;
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(proposal.items.map((it) => it.id)));
    }
  };

  const statusLabel = isApplying
    ? "Applying…"
    : isCommitted
      ? `Applied (${proposal.createdAnnotationKeys?.length ?? selectedCount})`
      : isRejected
        ? "Rejected"
        : isUndone
          ? "Undone"
          : "Pending approval";

  return (
    <section
      class={`prism-approval-card status-${proposal.status}`}
      aria-label={proposal.title}
    >
      <div class="prism-approval-head">
        <div class="prism-approval-head-left">
          <span class="prism-approval-icon">
            {isCommitted ? <ShieldCheckIcon size={13} /> : <HighlighterIcon size={13} />}
          </span>
          <div class="prism-approval-titles">
            <span class="prism-approval-title">{proposal.title}</span>
            <span class="prism-approval-summary">{proposal.summary}</span>
          </div>
        </div>
        <span class={`prism-approval-badge status-${proposal.status}`}>{statusLabel}</span>
      </div>

      <div class="prism-approval-toolbar">
        {isEditable ? (
          <label class="prism-approval-select-all">
            <input
              type="checkbox"
              checked={allSelected}
              disabled={disabled}
              onChange={toggleAll}
            />
            <span>
              {selectedCount} / {proposal.items.length} selected
            </span>
          </label>
        ) : (
          <span class="prism-approval-count">
            {isCommitted
              ? `${proposal.createdAnnotationKeys?.length ?? selectedCount} native Zotero annotation${
                  (proposal.createdAnnotationKeys?.length ?? selectedCount) === 1 ? "" : "s"
                } written`
              : `${proposal.items.length} proposed item${proposal.items.length === 1 ? "" : "s"}`}
          </span>
        )}
        <button
          type="button"
          class="prism-link-btn"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Hide preview" : "Show preview"}
        </button>
      </div>

      {expanded && (
        <div class="prism-approval-list">
          {proposal.items.map((item) => {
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
              disabled={disabled || selectedCount === 0}
              onClick={() => onApprove(proposal.id, Array.from(selectedIds), proposal)}
            >
              <CheckIcon size={12} />
              <span>
                {isUndone
                  ? `Re-apply (${selectedCount})`
                  : `Approve & Apply (${selectedCount})`}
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

        {isApplying && (
          <span class="prism-approval-status-note">Writing annotations to Zotero…</span>
        )}

        {isCommitted && (
          <>
            <span class="prism-approval-status-note is-ok">
              <CheckIcon size={12} />
              <span>Synced to Zotero PDF Reader</span>
            </span>
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              disabled={disabled}
              title="Atomically erase every annotation created by this batch"
              onClick={() => onUndo(proposal.id, proposal)}
            >
              <UndoIcon size={11} />
              <span>Undo Batch</span>
            </button>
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
