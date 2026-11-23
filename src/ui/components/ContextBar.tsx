import type { JSX } from "preact";
import type { AttachedContextItem, ChatScope, ReadingContextSnapshot } from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import {
  CloseIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  ImageIcon,
  NoteIcon,
  QuoteIcon,
  TagIcon,
} from "./Icons";

interface ScopeHeaderProps {
  scope: ChatScope;
  context: ReadingContextSnapshot;
  isSynthesisMode?: boolean;
  onScopeChange: (scope: ChatScope) => void;
}

const SCOPE_OPTIONS: Array<{ value: ChatScope; label: string }> = [
  { value: "paper", label: "This Paper" },
  { value: "collection", label: "Collection" },
  { value: "library", label: "Library" },
];

export function ScopeHeader({
  scope,
  context,
  isSynthesisMode = false,
  onScopeChange,
}: ScopeHeaderProps): JSX.Element {
  const hasPaper = Boolean(context.title);
  const metaParts = [context.authorsSummary, context.year].filter(Boolean);

  return (
    <div class="prism-context-strip">
      <div class="prism-scope-tabs" role="tablist" aria-label="Chat scope">
        {SCOPE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={scope === opt.value}
            class={`prism-scope-tab ${scope === opt.value ? "is-active" : ""}`}
            onClick={() => onScopeChange(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div class="prism-active-target">
        {scope === "paper" ? (
          hasPaper ? (
            <div class="prism-target-compact">
              <FileTextIcon size={13} class="prism-target-icon" />
              <div class="prism-target-text-col">
                <span class="prism-target-title" title={context.title ?? undefined}>
                  {context.title}
                </span>
                {metaParts.length > 0 && (
                  <span class="prism-target-subtitle">{metaParts.join(" · ")}</span>
                )}
              </div>
              {isSynthesisMode ? (
                <span class="prism-synthesis-badge" title="Cross-paper comparative synthesis active">
                  Synthesis
                </span>
              ) : context.currentPage ? (
                <span class="prism-page-badge">
                  p.{context.currentPage}
                  {context.totalPages ? `/${context.totalPages}` : ""}
                </span>
              ) : (
                <span class="prism-source-badge">
                  {context.source === "reader" ? "PDF" : "Item"}
                </span>
              )}
            </div>
          ) : (
            <div class="prism-target-empty">
              Select a paper or open a PDF to bind chat history automatically.
            </div>
          )
        ) : scope === "collection" ? (
          <div class="prism-target-compact">
            <span class="prism-target-title">
              {context.collectionName
                ? `Collection: ${context.collectionName}`
                : "Current Collection"}
            </span>
            <span class="prism-synthesis-badge" title="Cross-paper synthesis with per-paper citations">
              Synthesis
            </span>
          </div>
        ) : (
          <div class="prism-target-compact">
            <span class="prism-target-title">Entire Zotero Library</span>
            <span class="prism-synthesis-badge" title="Cross-paper synthesis across your library">
              Synthesis
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

interface ContextBudgetBarProps {
  items: AttachedContextItem[];
  conversationTokens: number;
  maxContextTokens: number;
  sessionTokens?: number;
  sessionCostUsd?: number;
  showCostEstimates?: boolean;
  canCompact: boolean;
  isCompacting: boolean;
  onCompact: () => void;
  onAbortCompact: () => void;
  onRemove: (id: string) => void;
}

export function ContextBudgetBar({
  items,
  conversationTokens,
  maxContextTokens,
  sessionTokens = 0,
  sessionCostUsd = 0,
  showCostEstimates = true,
  canCompact,
  isCompacting,
  onCompact,
  onAbortCompact,
  onRemove,
}: ContextBudgetBarProps): JSX.Element | null {
  if (items.length === 0 && !canCompact && !isCompacting && sessionTokens === 0) {
    return null;
  }

  const attachedTokens = items.reduce((sum, item) => sum + item.estimatedTokens, 0);
  const totalTokens = attachedTokens + conversationTokens;
  const ratio = maxContextTokens > 0 ? totalTokens / maxContextTokens : 0;
  const progressPct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const budgetClass = ratio > 0.85 ? "is-high" : ratio > 0.6 ? "is-medium" : "";
  const isOverBudget = maxContextTokens > 0 && totalTokens > maxContextTokens;

  const costLabel =
    showCostEstimates && sessionCostUsd > 0
      ? `$${sessionCostUsd < 0.01 ? sessionCostUsd.toFixed(4) : sessionCostUsd.toFixed(3)}`
      : null;

  return (
    <div class="prism-budget-wrap">
      {isOverBudget && (
        <div class="prism-budget-warn">
          <span>
            Prompt (~{formatTokenCount(totalTokens)}) exceeds {formatTokenCount(maxContextTokens)}{" "}
            cap.
          </span>
          {canCompact && !isCompacting && (
            <button type="button" class="prism-inline-link" onClick={onCompact}>
              Compact
            </button>
          )}
        </div>
      )}

      {items.length > 0 && (
        <div class="prism-pills-row">
          {items.map((item) => (
            <span
              key={item.id}
              class={`prism-context-pill kind-${item.kind}`}
              title={item.detail ?? item.label}
            >
              {item.kind === "selection" ? (
                <QuoteIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "collection" ? (
                <FolderIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "tag" ? (
                <TagIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "note" ? (
                <NoteIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "snapshot" ? (
                <GlobeIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "media" ? (
                <ImageIcon size={11} class="prism-pill-icon" />
              ) : (
                <FileTextIcon size={11} class="prism-pill-icon" />
              )}
              <span class="prism-pill-label">{item.label}</span>
              {item.estimatedTokens > 0 && (
                <span class="prism-pill-tokens">~{formatTokenCount(item.estimatedTokens)}</span>
              )}
              {item.removable && (
                <button
                  type="button"
                  class="prism-pill-remove"
                  aria-label={`Remove ${item.label}`}
                  onClick={() => onRemove(item.id)}
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      <div class="prism-budget-status-row">
        <div class="prism-budget-meter-group">
          <div class="prism-budget-track" aria-hidden="true">
            <div
              class={`prism-budget-fill ${budgetClass}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <span
            class={`prism-budget-total ${budgetClass}`}
            title="Estimated prompt context budget vs model cap"
          >
            {formatTokenCount(totalTokens)}/{formatTokenCount(maxContextTokens)}
          </span>
          {showCostEstimates && sessionTokens > 0 && (
            <span
              class="prism-session-spend"
              title={`Total session tokens: ${sessionTokens}${costLabel ? ` · Est. cost: ${costLabel}` : ""}`}
            >
              · {costLabel ?? `${formatTokenCount(sessionTokens)} tok`}
            </span>
          )}
        </div>

        <div class="prism-budget-right">
          {isCompacting ? (
            <button
              type="button"
              class="prism-compact-btn is-cancelling"
              title="Cancel compaction"
              onClick={onAbortCompact}
            >
              Cancel…
            </button>
          ) : (
            canCompact && (
              <button
                type="button"
                class="prism-compact-btn"
                title="Summarize earlier conversation turns into a non-destructive checkpoint"
                onClick={onCompact}
              >
                Compact
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
