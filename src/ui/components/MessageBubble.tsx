import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { getNodeMarkdownText, type SiblingInfo } from "../../core/chat/tree";
import { REASONING_EFFORT_LABELS } from "../../core/providers/catalog";
import type { ApprovalProposal, ChatNode, CitationAnchor } from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import { ApprovalCard } from "./ApprovalCard";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  NoteIcon,
  PrismIcon,
  QuoteIcon,
  RefreshIcon,
  SparklesIcon,
} from "./Icons";
import { MarkdownComposer, type DraftMediaAttachment } from "./MarkdownComposer";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface MessageBubbleProps {
  node: ChatNode;
  siblingInfo: SiblingInfo;
  mediaDataUrls?: Record<string, string>;
  liveMarkdownInput?: boolean;
  isStreaming?: boolean;
  isReasoningStreaming?: boolean;
  disabledActions?: boolean;
  showCostEstimates?: boolean;
  onCopy: (text: string) => void;
  onOpenUrl: (url: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
  onSaveImageToNote?: (src: string, alt: string) => void;
  onSwitchBranch: (delta: -1 | 1) => void;
  onEditUserMessage?: (newText: string, addedImages?: DraftMediaAttachment[]) => void;
  onRegenerate?: () => void;
  onOpenSettings?: () => void;
  onCompactContext?: () => void;
  onSwitchToLocalProvider?: () => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onApproveProposal?: (
    proposalId: string,
    selectedItemIds: string[],
    proposal: ApprovalProposal,
    selectedOccurrenceIndex?: number | "all",
  ) => void;
  onRejectProposal?: (proposalId: string, proposal: ApprovalProposal) => void;
  onUndoProposal?: (proposalId: string, proposal: ApprovalProposal) => void;
  hasActivePaper?: boolean;
  onSaveReplyAsNote?: (input: {
    title: string;
    markdown: string;
    standalone: boolean;
    citations?: CitationAnchor[];
    images?: Array<{ src: string; alt?: string }>;
  }) => void;
  onExportReplyDocx?: (input: {
    title: string;
    markdown: string;
    citations?: CitationAnchor[];
  }) => void;
}

function BranchSwitcher({
  siblingInfo,
  disabled,
  onSwitch,
}: {
  siblingInfo: SiblingInfo;
  disabled?: boolean;
  onSwitch: (delta: -1 | 1) => void;
}): JSX.Element | null {
  if (siblingInfo.total <= 1) {
    return null;
  }
  return (
    <div class="prism-branch-nav" aria-label="Switch message branch">
      <button
        type="button"
        class="prism-branch-btn"
        disabled={disabled || siblingInfo.index <= 0}
        title="Previous branch"
        onClick={() => onSwitch(-1)}
      >
        <ChevronLeftIcon size={11} />
      </button>
      <span class="prism-branch-counter">
        {siblingInfo.index + 1} / {siblingInfo.total}
      </span>
      <button
        type="button"
        class="prism-branch-btn"
        disabled={disabled || siblingInfo.index >= siblingInfo.total - 1}
        title="Next branch"
        onClick={() => onSwitch(1)}
      >
        <ChevronRightIcon size={11} />
      </button>
    </div>
  );
}

function formatDurationSeconds(ms: number): string {
  const sec = Math.max(0.1, ms / 1000);
  if (sec < 10) return `${sec.toFixed(1)}s`;
  return `${Math.round(sec)}s`;
}

/**
 * Extracts the latest Markdown step heading (e.g. `**Analyzing ablation results**` or `### Step`)
 * from streaming reasoning text so the live header mirrors ChatGPT / Gemini / Claude.
 */
function extractLatestReasoningHeading(reasoning: string): string | null {
  const trimmed = reasoning.trim();
  if (!trimmed) return null;
  let lastHeading: string | null = null;
  const lines = trimmed.split("\n");
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const boldLine = line.match(/^\*\*([^*]{3,80})\*\*$/);
    if (boldLine?.[1]) {
      lastHeading = boldLine[1].trim();
      continue;
    }
    const mdHead = line.match(/^#{1,4}\s+(.{3,80})$/);
    if (mdHead?.[1]) {
      lastHeading = mdHead[1].replace(/\*\*/g, "").trim();
    }
  }
  return lastHeading;
}

function ThinkingDisclosure({
  reasoning,
  reasoningTokens,
  reasoningDurationMs,
  isThinkingActive,
  onCopy,
  onOpenUrl,
  onOpenImage,
  onJumpToCitation,
}: {
  reasoning?: string;
  reasoningTokens?: number;
  reasoningDurationMs?: number;
  isThinkingActive: boolean;
  onCopy: (text: string) => void;
  onOpenUrl: (url: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
}): JSX.Element {
  const hasText = Boolean(reasoning && reasoning.trim().length > 0);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(0);
  const [copiedThoughts, setCopiedThoughts] = useState(false);
  const startRef = useRef<number | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);

  // Collapsed by default (both while streaming and once finished); user can expand/collapse anytime
  const isExpanded = expanded && hasText;

  // Smooth live elapsed timer while the model is thinking
  useEffect(() => {
    if (!isThinkingActive) {
      startRef.current = null;
      return;
    }
    if (startRef.current === null) {
      startRef.current = Date.now();
      setLiveElapsedMs(0);
    }
    const timer = setInterval(() => {
      if (startRef.current !== null) {
        setLiveElapsedMs(Date.now() - startRef.current);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [isThinkingActive]);

  // Smooth auto-scroll inside the live reasoning viewport when expanded during streaming
  useEffect(() => {
    if (isThinkingActive && isExpanded && bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = bodyScrollRef.current.scrollHeight;
    }
  }, [reasoning, isThinkingActive, isExpanded]);

  const activeStepHeading =
    isThinkingActive && reasoning ? extractLatestReasoningHeading(reasoning) : null;
  const displayDurationMs = isThinkingActive
    ? liveElapsedMs
    : (reasoningDurationMs ?? (liveElapsedMs > 0 ? liveElapsedMs : undefined));

  const summaryMetaParts: string[] = [];
  if (displayDurationMs && displayDurationMs >= 100) {
    summaryMetaParts.push(formatDurationSeconds(displayDurationMs));
  }
  if (!isThinkingActive && reasoningTokens && reasoningTokens > 0) {
    summaryMetaParts.push(`${formatTokenCount(reasoningTokens)} tok`);
  }

  return (
    <div
      class={`prism-thinking-card ${isThinkingActive ? "is-live" : "is-done"} ${
        isExpanded ? "is-expanded" : ""
      }`}
    >
      <button
        type="button"
        class="prism-thinking-header"
        aria-expanded={hasText ? isExpanded : undefined}
        disabled={!hasText && !isThinkingActive}
        title={
          hasText
            ? isExpanded
              ? "Hide reasoning process"
              : "Show full reasoning process"
            : reasoningTokens
              ? "Model completed internal reasoning (verify your OpenAI organization to unlock detailed summary text)"
              : "Model is reasoning…"
        }
        onClick={() => {
          if (hasText) {
            setExpanded((prev) => !prev);
          }
        }}
      >
        <span class={`prism-think-orb ${isThinkingActive ? "is-active" : ""}`}>
          <SparklesIcon size={12} />
        </span>

        <span class="prism-thinking-label-col">
          <span class={`prism-thinking-title ${isThinkingActive ? "prism-shimmer-text" : ""}`}>
            {isThinkingActive
              ? activeStepHeading
                ? `Thinking · ${activeStepHeading}`
                : "Thinking…"
              : displayDurationMs && displayDurationMs >= 100
                ? `Thought for ${formatDurationSeconds(displayDurationMs)}`
                : "Thought process"}
          </span>
        </span>

        {summaryMetaParts.length > 0 && (
          <span class="prism-thinking-meta">
            {isThinkingActive ? formatDurationSeconds(liveElapsedMs) : summaryMetaParts.join(" · ")}
          </span>
        )}

        {hasText && (
          <span class={`prism-thinking-chevron ${isExpanded ? "is-open" : ""}`} aria-hidden="true">
            <ChevronRightIcon size={12} />
          </span>
        )}
      </button>

      {hasText && (
        <div class={`prism-thinking-collapse ${isExpanded ? "is-open" : ""}`}>
          <div class="prism-thinking-collapse-inner">
            <div
              ref={bodyScrollRef}
              class={`prism-thinking-viewport ${isThinkingActive ? "is-streaming" : ""}`}
            >
              <div class="prism-thinking-timeline">
                <MarkdownRenderer
                  content={reasoning!}
                  onJumpToCitation={onJumpToCitation}
                  onOpenUrl={onOpenUrl}
                  onCopy={onCopy}
                  onOpenImage={onOpenImage}
                />
                {isThinkingActive && <span class="prism-thinking-caret" aria-hidden="true" />}
              </div>
            </div>

            {!isThinkingActive && (
              <div class="prism-thinking-footer">
                <button
                  type="button"
                  class="prism-thinking-copy-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCopy(reasoning!);
                    setCopiedThoughts(true);
                    setTimeout(() => setCopiedThoughts(false), 1400);
                  }}
                >
                  {copiedThoughts ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                  <span>{copiedThoughts ? "Copied reasoning" : "Copy reasoning"}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function formatCost(usd?: number): string | null {
  if (typeof usd !== "number" || usd <= 0) return null;
  if (usd < 0.0001) return "<$0.0001";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}

export function MessageBubble({
  node,
  siblingInfo,
  mediaDataUrls,
  liveMarkdownInput = true,
  isStreaming = false,
  isReasoningStreaming = false,
  disabledActions = false,
  showCostEstimates = true,
  onCopy,
  onOpenUrl,
  onOpenImage,
  onSaveImageToNote,
  onSwitchBranch,
  onEditUserMessage,
  onRegenerate,
  onOpenSettings,
  onCompactContext,
  onSwitchToLocalProvider,
  onJumpToCitation,
  onApproveProposal,
  onRejectProposal,
  onUndoProposal,
  hasActivePaper = false,
  onSaveReplyAsNote,
  onExportReplyDocx,
}: MessageBubbleProps): JSX.Element {
  const content = getNodeMarkdownText(node);
  const [copied, setCopied] = useState(false);
  const [showSaveNoteMenu, setShowSaveNoteMenu] = useState(false);
  const [compactionExpanded, setCompactionExpanded] = useState(false);
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(content);
  const [editImages, setEditImages] = useState<DraftMediaAttachment[]>([]);

  const handleCopy = () => {
    onCopy(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleStartEdit = () => {
    setEditText(content);
    setEditImages([]);
    setIsEditing(true);
  };

  if (node.kind === "compaction") {
    const before = node.compactedTokensBefore ?? 0;
    const after = node.compactedTokensAfter ?? 0;
    const methodTag =
      node.compactionMethod === "native-openai"
        ? "OpenAI Native"
        : node.compactionMethod === "native-claude"
          ? "Claude Native"
          : null;
    const savingsLabel =
      before > 0 ? `~${formatTokenCount(before)} → ~${formatTokenCount(after)} tok` : "Checkpoint";

    return (
      <article class="prism-compaction-card">
        <button
          type="button"
          class="prism-compaction-toggle"
          onClick={() => setCompactionExpanded((v) => !v)}
        >
          <span class="prism-compaction-badge">Context Compacted</span>
          {methodTag && <span class="prism-compaction-method">{methodTag}</span>}
          <span class="prism-compaction-meta">{savingsLabel}</span>
          <span class="prism-thinking-chevron">{compactionExpanded ? "▾" : "▸"}</span>
        </button>
        {compactionExpanded && (
          <div class="prism-compaction-body">
            <MarkdownRenderer
              content={content}
              citations={node.citations}
              onJumpToCitation={onJumpToCitation}
              onOpenUrl={onOpenUrl}
              onCopy={onCopy}
              onOpenImage={onOpenImage}
            />
          </div>
        )}
      </article>
    );
  }

  const displayImageUrls: Array<{ src: string; alt: string }> = [];
  const displayAudioUrls: Array<{ src: string; label: string; transcript?: string }> = [];
  if (node.ephemeralImages) {
    node.ephemeralImages.forEach((img, idx) => {
      displayImageUrls.push({
        src: `data:${img.mimeType};base64,${img.dataBase64}`,
        alt: `Generated output ${idx + 1}`,
      });
    });
  }
  if (node.ephemeralAudios) {
    node.ephemeralAudios.forEach((aud, idx) => {
      displayAudioUrls.push({
        src: `data:${aud.mimeType};base64,${aud.dataBase64}`,
        label: `Audio response ${idx + 1}`,
        transcript: aud.transcript,
      });
    });
  }
  for (const part of node.parts) {
    if (part.type === "media_ref") {
      const hydrated = mediaDataUrls?.[part.assetId];
      if (hydrated) {
        if (part.mimeType.toLowerCase().startsWith("audio/")) {
          displayAudioUrls.push({
            src: hydrated,
            label: part.caption ?? `Audio ${part.assetId}`,
          });
        } else {
          displayImageUrls.push({
            src: hydrated,
            alt: part.caption ?? `Attachment ${part.assetId}`,
          });
        }
      }
    }
  }

  const canConfirmEdit =
    editText.trim().length > 0 || editImages.length > 0 || displayImageUrls.length > 0;

  const handleConfirmEdit = () => {
    const trimmed = editText.trim();
    if (!canConfirmEdit) {
      return;
    }
    const added = editImages;
    setIsEditing(false);
    setEditImages([]);
    onEditUserMessage?.(trimmed, added.length > 0 ? added : undefined);
  };

  if (node.role === "user") {
    return (
      <article class="prism-msg prism-msg-user">
        {node.attachedQuotes && node.attachedQuotes.length > 0 && (
          <div class="prism-user-quotes">
            {node.attachedQuotes.map((quote, idx) => (
              <div key={idx} class="prism-user-quote">
                <QuoteIcon size={12} class="prism-quote-icon" />
                <span class="prism-quote-text">
                  {quote.pageNumber ? `[p. ${quote.pageNumber}] ` : ""}
                  {quote.text}
                </span>
              </div>
            ))}
          </div>
        )}

        {isEditing ? (
          <div class="prism-inline-edit-box">
            <MarkdownComposer
              value={editText}
              placeholder="Edit your prompt (supports Markdown, $LaTeX$, paste/drop images)…"
              liveMode={liveMarkdownInput}
              images={editImages}
              maxHeightPx={180}
              resizable
              resizeDirection="bottom"
              autoFocus
              onChange={setEditText}
              onSubmit={handleConfirmEdit}
              onEscape={() => {
                setIsEditing(false);
                setEditImages([]);
              }}
              onAddImages={(items) => setEditImages((prev) => [...prev, ...items])}
              onRemoveImage={(id) => setEditImages((prev) => prev.filter((item) => item.id !== id))}
              onOpenImage={onOpenImage}
              onOpenUrl={onOpenUrl}
              onCopy={onCopy}
              onJumpToCitation={onJumpToCitation}
            />
            <div class="prism-inline-edit-actions">
              <span class="prism-inline-edit-hint">New branch · original kept</span>
              <div class="prism-inline-edit-btns">
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => {
                    setIsEditing(false);
                    setEditImages([]);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs"
                  disabled={!canConfirmEdit}
                  title="Submit edited prompt as a new sibling branch"
                  onClick={handleConfirmEdit}
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {content && (
              <div class="prism-user-bubble">
                <MarkdownRenderer
                  content={content}
                  citations={node.citations}
                  onJumpToCitation={onJumpToCitation}
                  onOpenUrl={onOpenUrl}
                  onCopy={onCopy}
                  onOpenImage={onOpenImage}
                />
              </div>
            )}
            {displayImageUrls.length > 0 && (
              <div class="prism-output-images is-user-media">
                {displayImageUrls.map((img, idx) => (
                  <img
                    key={idx}
                    class="prism-output-image"
                    src={img.src}
                    alt={img.alt}
                    title={`Click to zoom · ${img.alt}`}
                    onClick={() => onOpenImage?.(img.src, img.alt)}
                  />
                ))}
              </div>
            )}
            <div class="prism-user-actions">
              <BranchSwitcher
                siblingInfo={siblingInfo}
                disabled={disabledActions}
                onSwitch={onSwitchBranch}
              />
              {onEditUserMessage && !disabledActions && (
                <button
                  type="button"
                  class="prism-action-btn"
                  title="Edit message into a new branch"
                  onClick={handleStartEdit}
                >
                  <EditIcon size={12} />
                  <span>Edit</span>
                </button>
              )}
              {content && (
                <button
                  type="button"
                  class="prism-action-btn"
                  title="Copy message"
                  onClick={handleCopy}
                >
                  {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                </button>
              )}
            </div>
          </>
        )}
      </article>
    );
  }

  const expectsReasoning = Boolean(node.reasoningEffort && node.reasoningEffort !== "off");
  const isThinkingActive =
    isStreaming && !content && (isReasoningStreaming || Boolean(node.reasoning) || expectsReasoning);
  const hasThinkingDisclosure =
    isThinkingActive ||
    Boolean(node.reasoning && node.reasoning.trim().length > 0) ||
    Boolean(node.usage?.reasoningTokens && node.usage.reasoningTokens > 0);
  const costLabel = formatCost(node.usage?.estimatedCostUsd);

  return (
    <article class="prism-msg prism-msg-assistant">
      <div class="prism-assistant-head">
        <span class="prism-assistant-avatar">
          <PrismIcon size={12} />
        </span>
        <span class="prism-assistant-name">Prism</span>
        {node.model && <span class="prism-assistant-model">{node.model}</span>}
        {node.reasoningEffort && node.reasoningEffort !== "off" && (
          <span class="prism-effort-badge">
            {REASONING_EFFORT_LABELS[node.reasoningEffort]}
          </span>
        )}
      </div>

      <div class="prism-assistant-body">
        {node.toolActivities && node.toolActivities.length > 0 && (
          <div class="prism-tool-row">
            {node.toolActivities.map((act) => (
              <span
                key={act.id}
                class={`prism-tool-chip status-${act.status}`}
                title={act.summary ?? act.name}
              >
                <span class="prism-tool-name">{act.name}</span>
                <span>
                  {act.status === "running" ? "…" : act.status === "done" ? "✓" : "✕"}
                </span>
              </span>
            ))}
          </div>
        )}

        {hasThinkingDisclosure && (
          <ThinkingDisclosure
            reasoning={node.reasoning}
            reasoningTokens={node.usage?.reasoningTokens}
            reasoningDurationMs={node.reasoningDurationMs}
            isThinkingActive={isThinkingActive}
            onCopy={onCopy}
            onOpenUrl={onOpenUrl}
            onOpenImage={onOpenImage}
            onJumpToCitation={onJumpToCitation}
          />
        )}

        {content ? (
          <MarkdownRenderer
            content={content}
            citations={node.citations}
            onJumpToCitation={onJumpToCitation}
            onOpenUrl={onOpenUrl}
            onCopy={onCopy}
            onOpenImage={onOpenImage}
          />
        ) : (
          isStreaming &&
          !hasThinkingDisclosure && <span class="prism-waiting-label">Connecting…</span>
        )}

        {displayImageUrls.length > 0 && (
          <div class="prism-output-images">
            {displayImageUrls.map((img, idx) => (
              <div key={idx} class="prism-output-image-card">
                <img
                  class="prism-output-image"
                  src={img.src}
                  alt={img.alt}
                  title={`Click to zoom · ${img.alt}`}
                  onClick={() => onOpenImage?.(img.src, img.alt)}
                />
                <div class="prism-output-image-bar">
                  {onSaveImageToNote && img.src.startsWith("data:image/") && (
                    <button
                      type="button"
                      class="prism-img-bar-btn"
                      title="Save image to Zotero Note"
                      onClick={() => onSaveImageToNote(img.src, img.alt)}
                    >
                      <NoteIcon size={11} />
                      <span>Save to Note</span>
                    </button>
                  )}
                  <a
                    href={img.src}
                    download={`${img.alt.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-image"}.png`}
                    class="prism-img-bar-btn"
                    title="Download image"
                  >
                    <DownloadIcon size={11} />
                    <span>Save</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}

        {displayAudioUrls.length > 0 && (
          <div class="prism-output-audios">
            {displayAudioUrls.map((aud, idx) => (
              <div key={idx} class="prism-audio-card">
                <audio controls class="prism-output-audio" src={aud.src} />
                {aud.transcript && <p class="prism-audio-transcript">{aud.transcript}</p>}
              </div>
            ))}
          </div>
        )}

        {node.proposals && node.proposals.length > 0 && (
          <div class="prism-proposals-stack">
            {node.proposals.map((proposal) => (
              <ApprovalCard
                key={proposal.id}
                proposal={proposal}
                disabled={isStreaming}
                onApprove={(id, selectedIds, prop, occIdx) =>
                  onApproveProposal?.(id, selectedIds, prop, occIdx)
                }
                onReject={(id, prop) => onRejectProposal?.(id, prop)}
                onUndo={(id, prop) => onUndoProposal?.(id, prop)}
                onPreviewAnnotation={(item) =>
                  onJumpToCitation({
                    id: item.id,
                    itemKey: item.itemKey,
                    attachmentKey: item.attachmentKey,
                    pageNumber: item.pageNumber,
                    pageIndex: item.pageIndex,
                    quoteSnippet: item.text,
                    paperTitle: item.paperTitle,
                    label: `p. ${item.pageNumber}`,
                  })
                }
              />
            ))}
          </div>
        )}

        {!isStreaming && node.citations && node.citations.length > 0 && (
          <div class="prism-sources-panel">
            <button
              type="button"
              class="prism-sources-toggle"
              aria-expanded={sourcesExpanded}
              onClick={() => setSourcesExpanded((v) => !v)}
            >
              <QuoteIcon size={11} class="prism-sources-icon" />
              <span class="prism-sources-summary">
                {(() => {
                  const uniquePapers = new Set(node.citations.map((c) => c.itemKey)).size;
                  const count = node.citations.length;
                  return uniquePapers > 1
                    ? `${count} citations · ${uniquePapers} papers`
                    : `${count} ${count === 1 ? "citation" : "citations"}`;
                })()}
              </span>
              <span class={`prism-thinking-chevron ${sourcesExpanded ? "is-open" : ""}`}>
                <ChevronRightIcon size={11} />
              </span>
            </button>

            {sourcesExpanded && (
              <div class="prism-sources-list">
                {node.citations.map((cit, idx) => (
                  <button
                    key={`${cit.id}-${idx}`}
                    type="button"
                    class="prism-source-card"
                    title={`Jump to p. ${cit.pageNumber}${cit.paperTitle ? ` in ${cit.paperTitle}` : ""}`}
                    onClick={() => onJumpToCitation(cit)}
                  >
                    <div class="prism-source-card-head">
                      <span class="prism-source-chip">{cit.label ?? cit.id}</span>
                      <span class="prism-source-title">
                        {cit.paperTitle ?? `Item ${cit.itemKey}`}
                      </span>
                      <span class="prism-source-page">p. {cit.pageNumber}</span>
                    </div>
                    {cit.quoteSnippet && (
                      <div class="prism-source-quote">“{cit.quoteSnippet}”</div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {isStreaming && <span class="prism-stream-cursor" aria-hidden="true" />}

        {node.error && (
          <div class="prism-error-banner">
            <span>{node.error}</span>
            <div class="prism-error-actions">
              {(node.errorAction === "compact" || node.errorCode === "context_length") &&
                onCompactContext && (
                  <button type="button" class="prism-inline-link" onClick={onCompactContext}>
                    Compact Context Now
                  </button>
                )}
              {(node.errorAction === "switch-local" || node.errorCode === "offline") &&
                onSwitchToLocalProvider && (
                  <button
                    type="button"
                    class="prism-inline-link"
                    onClick={onSwitchToLocalProvider}
                  >
                    Switch to Local LLM
                  </button>
                )}
              {(node.errorAction === "retry" ||
                node.errorCode === "rate_limit" ||
                node.errorCode === "network") &&
                onRegenerate && (
                  <button type="button" class="prism-inline-link" onClick={onRegenerate}>
                    Retry Request
                  </button>
                )}
              {onOpenSettings && (
                <button type="button" class="prism-inline-link" onClick={onOpenSettings}>
                  Check Provider Settings
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {!isStreaming && (
        <div class="prism-msg-actions">
          <div class="prism-msg-actions-left">
            <BranchSwitcher
              siblingInfo={siblingInfo}
              disabled={disabledActions}
              onSwitch={onSwitchBranch}
            />
            {content && (
              <button
                type="button"
                class="prism-action-btn"
                onClick={handleCopy}
                title="Copy response"
              >
                {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>
            )}
            {content && onSaveReplyAsNote && (
              <div class="prism-save-note-wrap">
                <button
                  type="button"
                  class="prism-action-btn"
                  disabled={disabledActions}
                  title="Save reply as Zotero Note (preserves Markdown, tables, LaTeX, images & zotero:// links)"
                  onClick={() => {
                    const defaultTitle =
                      content
                        .replace(/^#+\s*/m, "")
                        .split("\n")[0]
                        ?.replace(/[*_`[\]]/g, "")
                        .trim()
                        .slice(0, 64) || "Prism Research Note";
                    if (!hasActivePaper) {
                      onSaveReplyAsNote({
                        title: defaultTitle,
                        markdown: content,
                        standalone: true,
                        citations: node.citations,
                        images: displayImageUrls.filter((img) => img.src.startsWith("data:image/")),
                      });
                    } else {
                      setShowSaveNoteMenu((v) => !v);
                    }
                  }}
                >
                  <NoteIcon size={12} />
                  <span>Save Note</span>
                </button>
                {showSaveNoteMenu && (
                  <div class="prism-save-note-popover" role="menu">
                    <button
                      type="button"
                      class="prism-popover-option"
                      onClick={() => {
                        const defaultTitle =
                          content
                            .replace(/^#+\s*/m, "")
                            .split("\n")[0]
                            ?.replace(/[*_`[\]]/g, "")
                            .trim()
                            .slice(0, 64) || "Prism Paper Note";
                        setShowSaveNoteMenu(false);
                        onSaveReplyAsNote({
                          title: defaultTitle,
                          markdown: content,
                          standalone: false,
                          citations: node.citations,
                          images: displayImageUrls.filter((img) =>
                            img.src.startsWith("data:image/"),
                          ),
                        });
                      }}
                    >
                      <span class="prism-popover-opt-name">Child Note</span>
                      <span class="prism-popover-opt-model">Attach under active paper</span>
                    </button>
                    <button
                      type="button"
                      class="prism-popover-option"
                      onClick={() => {
                        const defaultTitle =
                          content
                            .replace(/^#+\s*/m, "")
                            .split("\n")[0]
                            ?.replace(/[*_`[\]]/g, "")
                            .trim()
                            .slice(0, 64) || "Prism Synthesis Note";
                        setShowSaveNoteMenu(false);
                        onSaveReplyAsNote({
                          title: defaultTitle,
                          markdown: content,
                          standalone: true,
                          citations: node.citations,
                          images: displayImageUrls.filter((img) =>
                            img.src.startsWith("data:image/"),
                          ),
                        });
                      }}
                    >
                      <span class="prism-popover-opt-name">Standalone Note</span>
                      <span class="prism-popover-opt-model">Top-level Zotero library note</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {content && onExportReplyDocx && (
              <button
                type="button"
                class="prism-action-btn"
                disabled={disabledActions}
                title="Export reply as citation-aware Word (.docx) with clickable zotero:// links"
                onClick={() => {
                  const defaultTitle =
                    content
                      .replace(/^#+\s*/m, "")
                      .split("\n")[0]
                      ?.replace(/[*_`[\]]/g, "")
                      .trim()
                      .slice(0, 64) || "Prism Literature Review";
                  onExportReplyDocx({
                    title: defaultTitle,
                    markdown: content,
                    citations: node.citations,
                  });
                }}
              >
                <DownloadIcon size={12} />
                <span>DOCX</span>
              </button>
            )}
            {onRegenerate && (
              <button
                type="button"
                class="prism-action-btn"
                disabled={disabledActions}
                onClick={onRegenerate}
                title="Regenerate into a new branch (keeps this answer)"
              >
                <RefreshIcon size={12} />
                <span>Retry</span>
              </button>
            )}
          </div>
          {showCostEstimates && node.usage && (
            <span
              class="prism-usage-pill"
              title={`Input: ${node.usage.inputTokens} tok · Output: ${node.usage.outputTokens} tok${
                node.usage.reasoningTokens ? ` · Thinking: ${node.usage.reasoningTokens} tok` : ""
              }`}
            >
              {formatTokenCount(node.usage.inputTokens + node.usage.outputTokens)} tok
              {node.usage.reasoningTokens && node.usage.reasoningTokens > 0
                ? ` (${formatTokenCount(node.usage.reasoningTokens)} think)`
                : ""}
              {costLabel ? ` · ${costLabel}` : ""}
            </span>
          )}
        </div>
      )}
    </article>
  );
}
