import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { getNodeMarkdownText, type SiblingInfo } from "../../core/chat/tree";
import { getReasoningEffortLabel } from "../../core/i18n";
import type {
  AcademicCopyFormat,
  ApprovalProposal,
  ChatNode,
  CitationAnchor,
  ToolActivityRecord,
} from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import { ApprovalCard } from "./ApprovalCard";
import {
  BookIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  FileTextIcon,
  MoreHorizontalIcon,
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
  isStreaming?: boolean;
  isReasoningStreaming?: boolean;
  initialReasoningElapsedMs?: number;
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
  onExportReplyMarkdown?: (input: { title: string; markdown: string }) => void;
  onCopyAcademicFormat?: (input: {
    format: AcademicCopyFormat;
    markdown: string;
    citations?: CitationAnchor[];
  }) => void;
}

function stripMarkdownToPlainText(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function deriveReplyTitle(content: string, fallback: string): string {
  return (
    content
      .replace(/^#+\s*/m, "")
      .split("\n")[0]
      ?.replace(/[*_`[\]]/g, "")
      .trim()
      .slice(0, 64) || fallback
  );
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
  const { t } = useI18n();
  if (siblingInfo.total <= 1) {
    return null;
  }
  return (
    <div class="prism-branch-nav" aria-label={t("msg.switchBranchAria")}>
      <button
        type="button"
        class="prism-branch-btn"
        disabled={disabled || siblingInfo.index <= 0}
        title={t("msg.prevBranch")}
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
        title={t("msg.nextBranch")}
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
  initialElapsedMs,
  toolActivities,
  isStreaming,
  isThinkingActive,
  onCopy,
  onOpenUrl,
  onOpenImage,
  onJumpToCitation,
}: {
  reasoning?: string;
  reasoningTokens?: number;
  reasoningDurationMs?: number;
  initialElapsedMs?: number;
  toolActivities?: ToolActivityRecord[];
  isStreaming: boolean;
  isThinkingActive: boolean;
  onCopy: (text: string) => void;
  onOpenUrl: (url: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
}): JSX.Element {
  const { t } = useI18n();
  const hasText = Boolean(reasoning && reasoning.trim().length > 0);
  const tools = toolActivities ?? [];
  const hasTools = tools.length > 0;
  const hasExpandableContent = hasText || hasTools;
  const runningTools = isStreaming ? tools.filter((t) => t.status === "running") : [];
  const hasRunningTools = runningTools.length > 0;
  const isLive = isThinkingActive || hasRunningTools;
  const [expanded, setExpanded] = useState<boolean>(false);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(initialElapsedMs ?? 0);
  const [copiedThoughts, setCopiedThoughts] = useState(false);
  const accumulatedMsRef = useRef<number>(initialElapsedMs ?? 0);
  const segmentStartRef = useRef<number | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);

  // Sync upward if re-attaching to a live background stream whose timer was already running
  useEffect(() => {
    if (typeof initialElapsedMs === "number" && initialElapsedMs > accumulatedMsRef.current) {
      accumulatedMsRef.current = initialElapsedMs;
      if (segmentStartRef.current !== null) {
        segmentStartRef.current = Date.now();
      }
      setLiveElapsedMs(initialElapsedMs);
    }
  }, [initialElapsedMs]);

  // Collapsed by default (both while streaming and once finished); user can expand/collapse anytime
  const isExpanded = expanded && hasExpandableContent;

  // Smooth cumulative elapsed timer across multiple thinking steps & interleaved tool rounds
  useEffect(() => {
    if (!isThinkingActive) {
      if (segmentStartRef.current !== null) {
        accumulatedMsRef.current += Math.max(0, Date.now() - segmentStartRef.current);
        segmentStartRef.current = null;
        setLiveElapsedMs(accumulatedMsRef.current);
      }
      return;
    }
    if (segmentStartRef.current === null) {
      segmentStartRef.current = Date.now();
    }
    const tick = () => {
      if (segmentStartRef.current !== null) {
        setLiveElapsedMs(
          accumulatedMsRef.current + Math.max(0, Date.now() - segmentStartRef.current),
        );
      }
    };
    tick();
    const timer = setInterval(tick, 100);
    return () => {
      clearInterval(timer);
      if (segmentStartRef.current !== null) {
        accumulatedMsRef.current += Math.max(0, Date.now() - segmentStartRef.current);
        segmentStartRef.current = null;
      }
    };
  }, [isThinkingActive]);

  // Smooth auto-scroll inside the live reasoning viewport when expanded during streaming
  useEffect(() => {
    if (isLive && isExpanded && bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = bodyScrollRef.current.scrollHeight;
    }
  }, [reasoning, tools.length, isLive, isExpanded]);

  const activeStepHeading =
    isThinkingActive && reasoning ? extractLatestReasoningHeading(reasoning) : null;
  const latestRunningTool = runningTools[runningTools.length - 1];
  const displayDurationMs = isThinkingActive
    ? liveElapsedMs
    : (reasoningDurationMs ?? (liveElapsedMs > 0 ? liveElapsedMs : undefined));

  const summaryMetaParts: string[] = [];
  if (displayDurationMs && displayDurationMs >= 100) {
    summaryMetaParts.push(formatDurationSeconds(displayDurationMs));
  }
  if (hasTools) {
    summaryMetaParts.push(
      tools.length === 1
        ? t("msg.toolsMetaOne")
        : t("msg.toolsMeta", { count: tools.length }),
    );
  }
  if (!isLive && reasoningTokens && reasoningTokens > 0) {
    summaryMetaParts.push(`${formatTokenCount(reasoningTokens)} tok`);
  }

  const headerTitle = isThinkingActive
    ? activeStepHeading
      ? t("msg.thinkingStep", { step: activeStepHeading })
      : t("msg.thinking")
    : hasRunningTools && latestRunningTool
      ? t("msg.runningTool", { name: latestRunningTool.name })
      : displayDurationMs && displayDurationMs >= 100
        ? t("msg.thoughtFor", { duration: formatDurationSeconds(displayDurationMs) })
        : hasTools && !hasText
          ? tools.length === 1
            ? t("msg.usedToolsOne")
            : t("msg.usedTools", { count: tools.length })
          : t("msg.thoughtProcess");

  return (
    <div
      class={`prism-thinking-card ${isLive ? "is-live" : "is-done"} ${
        isExpanded ? "is-expanded" : ""
      }`}
    >
      <button
        type="button"
        class="prism-thinking-header"
        aria-expanded={hasExpandableContent ? isExpanded : undefined}
        disabled={!hasExpandableContent && !isLive}
        title={
          hasExpandableContent
            ? isExpanded
              ? t("msg.hideReasoning")
              : t("msg.showReasoning")
            : reasoningTokens
              ? t("msg.internalReasoningHint")
              : t("msg.modelReasoningHint")
        }
        onClick={() => {
          if (hasExpandableContent) {
            setExpanded((prev) => !prev);
          }
        }}
      >
        <span class={`prism-think-orb ${isLive ? "is-active" : ""}`}>
          <SparklesIcon size={12} />
        </span>

        <span class="prism-thinking-label-col">
          <span class={`prism-thinking-title ${isLive ? "prism-shimmer-text" : ""}`}>
            {headerTitle}
          </span>
        </span>

        {summaryMetaParts.length > 0 && (
          <span class="prism-thinking-meta">{summaryMetaParts.join(" · ")}</span>
        )}

        {hasExpandableContent && (
          <span class={`prism-thinking-chevron ${isExpanded ? "is-open" : ""}`} aria-hidden="true">
            <ChevronRightIcon size={12} />
          </span>
        )}
      </button>

      {hasExpandableContent && (
        <div class={`prism-thinking-collapse ${isExpanded ? "is-open" : ""}`}>
          <div class="prism-thinking-collapse-inner">
            <div
              ref={bodyScrollRef}
              class={`prism-thinking-viewport ${isLive ? "is-streaming" : ""}`}
            >
              {hasTools && (
                <div class={`prism-thinking-tools ${hasText ? "has-reasoning" : ""}`}>
                  <div class="prism-thinking-tools-label">
                    {t("msg.toolCalls", { count: tools.length })}
                  </div>
                  <div class="prism-tool-row">
                    {tools.map((act) => (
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
                </div>
              )}

              {hasText && (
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
              )}
            </div>

            {!isLive && hasText && (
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
                  <span>
                    {copiedThoughts ? t("msg.copiedReasoning") : t("msg.copyReasoning")}
                  </span>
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
  isStreaming = false,
  isReasoningStreaming = false,
  initialReasoningElapsedMs,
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
  onExportReplyMarkdown,
  onCopyAcademicFormat,
}: MessageBubbleProps): JSX.Element {
  const { t, locale } = useI18n();
  const content = getNodeMarkdownText(node);
  const [copied, setCopied] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [activeSubmenu, setActiveSubmenu] = useState<
    "copy-academic" | "save-note" | "export" | null
  >(null);
  const [moreMenuCoords, setMoreMenuCoords] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    placement: "bottom" | "top";
    submenuSide: "left" | "right" | "inline";
  } | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const [compactionExpanded, setCompactionExpanded] = useState(false);
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(content);
  const [editImages, setEditImages] = useState<DraftMediaAttachment[]>([]);

  const closeMoreMenu = useCallback(() => {
    setMoreMenuOpen(false);
    setActiveSubmenu(null);
  }, []);

  const updateMoreMenuCoords = useCallback(() => {
    const trigger = moreTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 8;
    const menuWidth = 196;
    const submenuWidth = 186;
    const estMenuHeight = 164;

    const spaceBelow = vh - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const placement: "bottom" | "top" =
      spaceBelow >= estMenuHeight || spaceBelow >= spaceAbove ? "bottom" : "top";
    const top = placement === "bottom" ? Math.max(margin, rect.bottom + 5) : undefined;
    const bottom = placement === "top" ? Math.max(margin, vh - rect.top + 5) : undefined;

    const preferredLeft = Math.min(
      Math.max(margin, rect.left),
      Math.max(margin, vw - menuWidth - margin),
    );

    let submenuSide: "left" | "right" | "inline" = "inline";
    if (vw >= menuWidth + submenuWidth + 28) {
      if (preferredLeft - submenuWidth - 6 >= margin) {
        submenuSide = "left";
      } else if (preferredLeft + menuWidth + submenuWidth + 6 <= vw - margin) {
        submenuSide = "right";
      }
    }

    setMoreMenuCoords({ top, bottom, left: preferredLeft, placement, submenuSide });
  }, []);

  useLayoutEffect(() => {
    if (!moreMenuOpen) {
      setMoreMenuCoords(null);
      return;
    }
    updateMoreMenuCoords();
  }, [moreMenuOpen, updateMoreMenuCoords]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (moreTriggerRef.current?.contains(target) || moreMenuRef.current?.contains(target)) {
        return;
      }
      closeMoreMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMoreMenu();
        moreTriggerRef.current?.focus();
      }
    };
    const onViewportChange = () => closeMoreMenu();

    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [moreMenuOpen, closeMoreMenu]);

  const handleCopy = () => {
    onCopy(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const handleCopyPlainText = () => {
    onCopy(stripMarkdownToPlainText(content));
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
    closeMoreMenu();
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
        ? t("msg.compactionOpenai")
        : node.compactionMethod === "native-claude"
          ? t("msg.compactionClaude")
          : null;
    const savingsLabel =
      before > 0
        ? `~${formatTokenCount(before)} → ~${formatTokenCount(after)} tok`
        : t("msg.compactionCheckpoint");

    return (
      <article class="prism-compaction-card">
        <button
          type="button"
          class="prism-compaction-toggle"
          onClick={() => setCompactionExpanded((v) => !v)}
        >
          <span class="prism-compaction-badge">{t("msg.contextCompacted")}</span>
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
              placeholder={t("composer.editPlaceholder")}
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
              <span class="prism-inline-edit-hint">{t("msg.editHint")}</span>
              <div class="prism-inline-edit-btns">
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => {
                    setIsEditing(false);
                    setEditImages([]);
                  }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs"
                  disabled={!canConfirmEdit}
                  title={t("composer.submitBranchTooltip")}
                  onClick={handleConfirmEdit}
                >
                  {t("common.send")}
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
                    title={t("composer.zoomImage", { name: img.alt })}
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
                  title={t("msg.editBranch")}
                  onClick={handleStartEdit}
                >
                  <EditIcon size={12} />
                  <span>{t("common.edit")}</span>
                </button>
              )}
              {content && (
                <button
                  type="button"
                  class="prism-action-btn"
                  title={t("composer.copyMessage")}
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
  const hasToolActivities = Boolean(node.toolActivities && node.toolActivities.length > 0);
  const isThinkingActive =
    isStreaming &&
    (isReasoningStreaming || (!content && !hasToolActivities && expectsReasoning));
  const hasThinkingDisclosure =
    isThinkingActive ||
    hasToolActivities ||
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
            {getReasoningEffortLabel(node.reasoningEffort, locale)}
          </span>
        )}
      </div>

      <div class="prism-assistant-body">
        {hasThinkingDisclosure && (
          <ThinkingDisclosure
            reasoning={node.reasoning}
            reasoningTokens={node.usage?.reasoningTokens}
            reasoningDurationMs={node.reasoningDurationMs}
            initialElapsedMs={initialReasoningElapsedMs}
            toolActivities={node.toolActivities}
            isStreaming={isStreaming}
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
          !hasThinkingDisclosure && (
            <span class="prism-waiting-label">{t("msg.connecting")}</span>
          )
        )}

        {displayImageUrls.length > 0 && (
          <div class="prism-output-images">
            {displayImageUrls.map((img, idx) => (
              <div key={idx} class="prism-output-image-card">
                <img
                  class="prism-output-image"
                  src={img.src}
                  alt={img.alt}
                  title={t("composer.zoomImage", { name: img.alt })}
                  onClick={() => onOpenImage?.(img.src, img.alt)}
                />
                <div class="prism-output-image-bar">
                  {onSaveImageToNote && img.src.startsWith("data:image/") && (
                    <button
                      type="button"
                      class="prism-img-bar-btn"
                      title={t("msg.saveImageToNote")}
                      onClick={() => onSaveImageToNote(img.src, img.alt)}
                    >
                      <NoteIcon size={11} />
                      <span>{t("msg.saveToNote")}</span>
                    </button>
                  )}
                  <a
                    href={img.src}
                    download={`${img.alt.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-image"}.png`}
                    class="prism-img-bar-btn"
                    title={t("msg.downloadImage")}
                  >
                    <DownloadIcon size={11} />
                    <span>{t("common.save")}</span>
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
                    ? t("msg.citationsMultiPaper", { count, papers: uniquePapers })
                    : count === 1
                      ? t("msg.citationsOne")
                      : t("msg.citationsCount", { count });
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
                    title={
                      cit.paperTitle
                        ? t("msg.jumpToPageInPaper", {
                            page: cit.pageNumber,
                            paper: cit.paperTitle,
                          })
                        : t("msg.jumpToPage", { page: cit.pageNumber })
                    }
                    onClick={() => onJumpToCitation(cit)}
                  >
                    <div class="prism-source-card-head">
                      <span class="prism-source-chip">{cit.label ?? cit.id}</span>
                      <span class="prism-source-title">
                        {cit.paperTitle ?? `${t("scope.itemBadge")} ${cit.itemKey}`}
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
                    {t("msg.compactNow")}
                  </button>
                )}
              {(node.errorAction === "switch-local" || node.errorCode === "offline") &&
                onSwitchToLocalProvider && (
                  <button
                    type="button"
                    class="prism-inline-link"
                    onClick={onSwitchToLocalProvider}
                  >
                    {t("msg.switchLocal")}
                  </button>
                )}
              {(node.errorAction === "retry" ||
                node.errorCode === "rate_limit" ||
                node.errorCode === "network") &&
                onRegenerate && (
                  <button type="button" class="prism-inline-link" onClick={onRegenerate}>
                    {t("msg.retryRequest")}
                  </button>
                )}
              {onOpenSettings && (
                <button type="button" class="prism-inline-link" onClick={onOpenSettings}>
                  {t("msg.checkSettings")}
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
                class={`prism-msg-icon-btn ${copied ? "is-copied" : ""}`}
                onClick={handleCopy}
                title={copied ? t("common.copied") : t("msg.copyResponse")}
                aria-label={copied ? t("common.copied") : t("msg.copyResponse")}
              >
                {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
              </button>
            )}
            {onRegenerate && (
              <button
                type="button"
                class="prism-msg-icon-btn"
                disabled={disabledActions}
                onClick={onRegenerate}
                title={t("msg.retryBranch")}
                aria-label={t("msg.retryAria")}
              >
                <RefreshIcon size={13} />
              </button>
            )}
            {content &&
              (onSaveReplyAsNote ||
                onExportReplyDocx ||
                onExportReplyMarkdown ||
                onCopyAcademicFormat) && (
              <div class="prism-more-menu-wrap">
                <button
                  ref={moreTriggerRef}
                  type="button"
                  class={`prism-msg-icon-btn ${moreMenuOpen ? "is-active" : ""}`}
                  disabled={disabledActions}
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  aria-label={t("msg.moreActions")}
                  title={t("msg.moreActions")}
                  onClick={() => {
                    setMoreMenuOpen((prev) => {
                      const next = !prev;
                      if (!next) setActiveSubmenu(null);
                      return next;
                    });
                  }}
                >
                  <MoreHorizontalIcon size={14} />
                </button>

                {moreMenuOpen && moreMenuCoords && (
                  <div
                    ref={moreMenuRef}
                    role="menu"
                    aria-label={t("msg.responseActionsAria")}
                    class={`prism-more-menu placement-${moreMenuCoords.placement}`}
                    style={{
                      top: moreMenuCoords.top !== undefined ? `${moreMenuCoords.top}px` : undefined,
                      bottom:
                        moreMenuCoords.bottom !== undefined
                          ? `${moreMenuCoords.bottom}px`
                          : undefined,
                      left: `${moreMenuCoords.left}px`,
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      class="prism-more-item"
                      onMouseEnter={() => {
                        if (moreMenuCoords.submenuSide !== "inline") setActiveSubmenu(null);
                      }}
                      onClick={() => {
                        handleCopy();
                        closeMoreMenu();
                      }}
                    >
                      <CopyIcon size={13} class="prism-more-item-icon" />
                      <span class="prism-more-item-label">{t("common.copy")}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      class="prism-more-item"
                      onMouseEnter={() => {
                        if (moreMenuCoords.submenuSide !== "inline") setActiveSubmenu(null);
                      }}
                      onClick={handleCopyPlainText}
                    >
                      <FileTextIcon size={13} class="prism-more-item-icon" />
                      <span class="prism-more-item-label">{t("msg.copyPlain")}</span>
                    </button>

                    {onCopyAcademicFormat && (
                      <div
                        class="prism-more-sub-wrap"
                        onMouseEnter={() => {
                          if (moreMenuCoords.submenuSide !== "inline") {
                            setActiveSubmenu("copy-academic");
                          }
                        }}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          aria-haspopup="menu"
                          aria-expanded={activeSubmenu === "copy-academic"}
                          class={`prism-more-item ${activeSubmenu === "copy-academic" ? "is-open" : ""}`}
                          onClick={() =>
                            setActiveSubmenu((curr) =>
                              curr === "copy-academic" ? null : "copy-academic",
                            )
                          }
                        >
                          <CodeIcon size={13} class="prism-more-item-icon" />
                          <span class="prism-more-item-label">{t("msg.copyForWriting")}</span>
                          <ChevronRightIcon
                            size={11}
                            class={`prism-more-item-chevron ${
                              moreMenuCoords.submenuSide === "inline" &&
                              activeSubmenu === "copy-academic"
                                ? "is-rotated"
                                : ""
                            }`}
                          />
                        </button>

                        {activeSubmenu === "copy-academic" && (
                          <div
                            role="menu"
                            aria-label={t("msg.copyAcademicAria")}
                            class={`prism-more-submenu side-${moreMenuCoords.submenuSide}`}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              class="prism-more-item"
                              onClick={() => {
                                closeMoreMenu();
                                onCopyAcademicFormat({
                                  format: "latex",
                                  markdown: content,
                                  citations: node.citations,
                                });
                              }}
                            >
                              <CodeIcon size={13} class="prism-more-item-icon" />
                              <span class="prism-more-item-text">
                                <span class="prism-more-item-label">{t("msg.latexTitle")}</span>
                                <span class="prism-more-item-desc">{t("msg.latexDesc")}</span>
                              </span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              class="prism-more-item"
                              onClick={() => {
                                closeMoreMenu();
                                onCopyAcademicFormat({
                                  format: "obsidian",
                                  markdown: content,
                                  citations: node.citations,
                                });
                              }}
                            >
                              <FileTextIcon size={13} class="prism-more-item-icon" />
                              <span class="prism-more-item-text">
                                <span class="prism-more-item-label">{t("msg.obsidianTitle")}</span>
                                <span class="prism-more-item-desc">{t("msg.obsidianDesc")}</span>
                              </span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              class="prism-more-item"
                              onClick={() => {
                                closeMoreMenu();
                                onCopyAcademicFormat({
                                  format: "bibtex",
                                  markdown: content,
                                  citations: node.citations,
                                });
                              }}
                            >
                              <BookIcon size={13} class="prism-more-item-icon" />
                              <span class="prism-more-item-text">
                                <span class="prism-more-item-label">{t("msg.bibtexTitle")}</span>
                                <span class="prism-more-item-desc">{t("msg.bibtexDesc")}</span>
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {(onSaveReplyAsNote || onExportReplyDocx || onExportReplyMarkdown) && (
                      <div class="prism-more-sep" role="separator" />
                    )}

                    {onSaveReplyAsNote && (
                      <div
                        class="prism-more-sub-wrap"
                        onMouseEnter={() => {
                          if (hasActivePaper && moreMenuCoords.submenuSide !== "inline") {
                            setActiveSubmenu("save-note");
                          }
                        }}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          aria-haspopup={hasActivePaper ? "menu" : undefined}
                          aria-expanded={hasActivePaper ? activeSubmenu === "save-note" : undefined}
                          class={`prism-more-item ${activeSubmenu === "save-note" ? "is-open" : ""}`}
                          onClick={() => {
                            if (!hasActivePaper) {
                              closeMoreMenu();
                              onSaveReplyAsNote({
                                title: deriveReplyTitle(content, t("msg.fallbackResearchNote")),
                                markdown: content,
                                standalone: true,
                                citations: node.citations,
                                images: displayImageUrls.filter((img) =>
                                  img.src.startsWith("data:image/"),
                                ),
                              });
                            } else {
                              setActiveSubmenu((curr) =>
                                curr === "save-note" ? null : "save-note",
                              );
                            }
                          }}
                        >
                          <NoteIcon size={13} class="prism-more-item-icon" />
                          <span class="prism-more-item-label">{t("msg.saveAsNote")}</span>
                          {hasActivePaper && (
                            <ChevronRightIcon
                              size={11}
                              class={`prism-more-item-chevron ${
                                moreMenuCoords.submenuSide === "inline" &&
                                activeSubmenu === "save-note"
                                  ? "is-rotated"
                                  : ""
                              }`}
                            />
                          )}
                        </button>

                        {hasActivePaper && activeSubmenu === "save-note" && (
                          <div
                            role="menu"
                            aria-label={t("msg.saveAsNoteAria")}
                            class={`prism-more-submenu side-${moreMenuCoords.submenuSide}`}
                          >
                            <button
                              type="button"
                              role="menuitem"
                              class="prism-more-item"
                              onClick={() => {
                                closeMoreMenu();
                                onSaveReplyAsNote({
                                  title: deriveReplyTitle(content, t("msg.fallbackPaperNote")),
                                  markdown: content,
                                  standalone: false,
                                  citations: node.citations,
                                  images: displayImageUrls.filter((img) =>
                                    img.src.startsWith("data:image/"),
                                  ),
                                });
                              }}
                            >
                              <NoteIcon size={13} class="prism-more-item-icon" />
                              <span class="prism-more-item-text">
                                <span class="prism-more-item-label">{t("msg.childNote")}</span>
                                <span class="prism-more-item-desc">{t("msg.childNoteDesc")}</span>
                              </span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              class="prism-more-item"
                              onClick={() => {
                                closeMoreMenu();
                                onSaveReplyAsNote({
                                  title: deriveReplyTitle(content, t("msg.fallbackSynthesisNote")),
                                  markdown: content,
                                  standalone: true,
                                  citations: node.citations,
                                  images: displayImageUrls.filter((img) =>
                                    img.src.startsWith("data:image/"),
                                  ),
                                });
                              }}
                            >
                              <NoteIcon size={13} class="prism-more-item-icon" />
                              <span class="prism-more-item-text">
                                <span class="prism-more-item-label">{t("msg.standaloneNote")}</span>
                                <span class="prism-more-item-desc">
                                  {t("msg.standaloneNoteDesc")}
                                </span>
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {(onExportReplyDocx || onExportReplyMarkdown) && (
                      <div
                        class="prism-more-sub-wrap"
                        onMouseEnter={() => {
                          if (moreMenuCoords.submenuSide !== "inline") {
                            setActiveSubmenu("export");
                          }
                        }}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          aria-haspopup="menu"
                          aria-expanded={activeSubmenu === "export"}
                          class={`prism-more-item ${activeSubmenu === "export" ? "is-open" : ""}`}
                          onClick={() =>
                            setActiveSubmenu((curr) => (curr === "export" ? null : "export"))
                          }
                        >
                          <DownloadIcon size={13} class="prism-more-item-icon" />
                          <span class="prism-more-item-label">{t("common.export")}</span>
                          <ChevronRightIcon
                            size={11}
                            class={`prism-more-item-chevron ${
                              moreMenuCoords.submenuSide === "inline" &&
                              activeSubmenu === "export"
                                ? "is-rotated"
                                : ""
                            }`}
                          />
                        </button>

                        {activeSubmenu === "export" && (
                          <div
                            role="menu"
                            aria-label={t("msg.exportFormatsAria")}
                            class={`prism-more-submenu side-${moreMenuCoords.submenuSide}`}
                          >
                            {onExportReplyDocx && (
                              <button
                                type="button"
                                role="menuitem"
                                class="prism-more-item"
                                onClick={() => {
                                  closeMoreMenu();
                                  onExportReplyDocx({
                                    title: deriveReplyTitle(content, t("msg.fallbackReview")),
                                    markdown: content,
                                    citations: node.citations,
                                  });
                                }}
                              >
                                <FileTextIcon size={13} class="prism-more-item-icon" />
                                <span class="prism-more-item-label">{t("msg.exportWord")}</span>
                              </button>
                            )}
                            {onExportReplyMarkdown && (
                              <button
                                type="button"
                                role="menuitem"
                                class="prism-more-item"
                                onClick={() => {
                                  closeMoreMenu();
                                  onExportReplyMarkdown({
                                    title: deriveReplyTitle(content, t("msg.fallbackResponse")),
                                    markdown: content,
                                  });
                                }}
                              >
                                <DownloadIcon size={13} class="prism-more-item-icon" />
                                <span class="prism-more-item-label">{t("msg.exportMarkdown")}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          {showCostEstimates && node.usage && (() => {
            const detailParts: string[] = [];
            if (node.usage.cacheReadTokens && node.usage.cacheReadTokens > 0) {
              detailParts.push(
                t("msg.tokenCached", { count: formatTokenCount(node.usage.cacheReadTokens) }),
              );
            }
            if (node.usage.reasoningTokens && node.usage.reasoningTokens > 0) {
              detailParts.push(
                t("msg.tokenThink", { count: formatTokenCount(node.usage.reasoningTokens) }),
              );
            }
            const tooltipParts = [
              t("msg.tokenInput", { count: node.usage.inputTokens }),
              t("msg.tokenOutput", { count: node.usage.outputTokens }),
            ];
            if (node.usage.cacheReadTokens && node.usage.cacheReadTokens > 0) {
              tooltipParts.push(t("msg.tokenCachedFull", { count: node.usage.cacheReadTokens }));
            }
            if (node.usage.cacheWriteTokens && node.usage.cacheWriteTokens > 0) {
              tooltipParts.push(t("msg.tokenCacheWrite", { count: node.usage.cacheWriteTokens }));
            }
            if (node.usage.reasoningTokens && node.usage.reasoningTokens > 0) {
              tooltipParts.push(t("msg.tokenThinking", { count: node.usage.reasoningTokens }));
            }
            return (
              <span class="prism-usage-pill" title={tooltipParts.join(" · ")}>
                {formatTokenCount(node.usage.inputTokens + node.usage.outputTokens)} tok
                {detailParts.length > 0 ? ` (${detailParts.join(" · ")})` : ""}
                {costLabel ? ` · ${costLabel}` : ""}
              </span>
            );
          })()}
        </div>
      )}
    </article>
  );
}
