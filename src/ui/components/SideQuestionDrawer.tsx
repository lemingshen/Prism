import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { getReasoningEffortLabel } from "../../core/i18n";
import type {
  ApprovalProposal,
  CitationAnchor,
  ClarificationAnswer,
  ClarificationRequest,
  GeneratedFileOutput,
  GeneratedImageOutput,
  McpOAuthReconnectInfo,
  SideQuestionContinueMode,
  SideQuestionExchangeTurn,
  SideQuestionMode,
  SideQuestionPrivacyBlocked,
  StreamStatusPhase,
  ToolActivityRecord,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import { ApprovalCard } from "./ApprovalCard";
import { ClarificationCard } from "./ClarificationCard";
import {
  ArrowDownIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  GitBranchIcon,
  MessageSquareIcon,
  NoteIcon,
  PlusIcon,
  QuoteIcon,
  SendIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StopIcon,
  TrashIcon,
  ZapIcon,
} from "./Icons";
import { MarkdownRenderer } from "./MarkdownRenderer";
import {
  ChatFileCard,
  CodeExecutionCard,
  ThinkingDisclosure,
  type DisplayFileItem,
} from "./MessageBubble";

interface SideQuestionDrawerProps {
  selectedText: string;
  mode?: SideQuestionMode;
  turns: SideQuestionExchangeTurn[];
  streamingText: string;
  streamingReasoning: string;
  isReasoningStreaming: boolean;
  streamingStatusPhase: StreamStatusPhase | null;
  streamingToolActivities: ToolActivityRecord[];
  streamingProposals: ApprovalProposal[];
  streamingClarifications: ClarificationRequest[];
  streamingImages: GeneratedImageOutput[];
  streamingFiles: GeneratedFileOutput[];
  isStreaming: boolean;
  privacyBlocked: SideQuestionPrivacyBlocked | null;
  mcpOAuthPendingIds?: Record<string, boolean>;
  onAsk: (question: string, override?: { providerId: string; model: string }) => void;
  onStop: () => void;
  onCopy: (text: string) => void;
  onContinue: (mode: SideQuestionContinueMode, pendingDraft?: string) => void;
  canDeleteSavedThread?: boolean;
  onDeleteSavedThread?: () => void;
  onClose: () => void;
  onOpenUrl: (url: string) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenSettings: () => void;
  onOpenImage?: (
    src: string,
    alt: string,
    meta?: {
      model?: string;
      provider?: string;
      rawSvg?: string;
      kind?: "svg" | "diagram" | "image";
      sourceElement?: HTMLElement | null;
    },
  ) => void;
  onSaveImageToNote?: (src: string, alt: string) => void;
  onDownloadImage?: (src: string, alt: string) => void;
  onDownloadFile?: (file: {
    assetId?: string;
    filename: string;
    mimeType: string;
    dataUrl?: string;
    textContent?: string;
  }) => void;
  onSaveFileToZotero?: (file: {
    nodeId: string;
    assetId?: string;
    filename: string;
    mimeType: string;
    byteSize?: number;
    dataUrl?: string;
    textContent?: string;
  }) => void;
  onApproveProposal?: (
    proposalId: string,
    selectedItemIds: string[],
    proposal: ApprovalProposal,
    selectedOccurrenceIndex?: number | "all",
  ) => void;
  onRejectProposal?: (proposalId: string, proposal: ApprovalProposal) => void;
  onUndoProposal?: (proposalId: string, proposal: ApprovalProposal) => void;
  onSubmitClarification?: (
    clarificationId: string,
    answers: ClarificationAnswer[],
    skipped?: boolean,
  ) => void;
  onOpenImportedPaper?: (target: {
    itemKey: string;
    attachmentKey?: string;
    libraryID?: number;
  }) => void;
  onReconnectMcpOAuth?: (serverId: string, nodeId: string) => void;
  onCancelMcpOAuth?: (serverId: string) => void;
  onSaveTurnToMemory?: (turn: SideQuestionExchangeTurn) => void;
}

function collectOAuthTargets(
  toolActivities?: ToolActivityRecord[],
  proposals?: ApprovalProposal[],
): McpOAuthReconnectInfo[] {
  const out: McpOAuthReconnectInfo[] = [];
  const seen = new Set<string>();
  for (const act of toolActivities ?? []) {
    const info = act.oauthReconnect;
    if (info && info.serverId && !seen.has(info.serverId)) {
      seen.add(info.serverId);
      out.push(info);
    }
  }
  for (const prop of proposals ?? []) {
    const info = prop.mcpToolCall?.oauthReconnect;
    if (info && info.serverId && !seen.has(info.serverId)) {
      seen.add(info.serverId);
      out.push(info);
    }
  }
  return out;
}

export function SideQuestionDrawer({
  selectedText,
  mode = "question",
  turns,
  streamingText,
  streamingReasoning,
  isReasoningStreaming,
  streamingStatusPhase,
  streamingToolActivities,
  streamingProposals,
  streamingClarifications,
  streamingImages,
  streamingFiles,
  isStreaming,
  privacyBlocked,
  mcpOAuthPendingIds,
  onAsk,
  onStop,
  onCopy,
  onContinue,
  canDeleteSavedThread = false,
  onDeleteSavedThread,
  onClose,
  onOpenUrl,
  onJumpToCitation,
  onOpenSettings,
  onOpenImage,
  onSaveImageToNote,
  onDownloadImage,
  onDownloadFile,
  onSaveFileToZotero,
  onApproveProposal,
  onRejectProposal,
  onUndoProposal,
  onSubmitClarification,
  onOpenImportedPaper,
  onReconnectMcpOAuth,
  onCancelMcpOAuth,
  onSaveTurnToMemory,
}: SideQuestionDrawerProps): JSX.Element {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [continueMenuOpen, setContinueMenuOpen] = useState(false);
  const continueMenuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!continueMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && continueMenuRef.current?.contains(target)) return;
      setContinueMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [continueMenuOpen]);

  useEffect(() => {
    if (isStreaming) {
      setContinueMenuOpen(false);
    }
  }, [isStreaming]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [selectedText]);

  // Smoothly auto-scroll while streaming or when new agent cards/turns appear
  const scrollSignature = `${turns.length}:${streamingText.length}:${streamingReasoning.length}:${streamingToolActivities.length}:${streamingProposals.length}:${streamingClarifications.length}:${streamingImages.length}:${streamingFiles.length}:${streamingStatusPhase ?? ""}:${isStreaming ? 1 : 0}`;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [scrollSignature]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest(".prism-clarification-card, .prism-approval-card")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (continueMenuOpen) {
        setContinueMenuOpen(false);
        return;
      }
      if (isStreaming) {
        onStop();
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [continueMenuOpen, isStreaming, onStop, onClose]);

  const completedAssistantTurns = useMemo(
    () =>
      turns.filter(
        (turn) =>
          turn.role === "assistant" &&
          !turn.error &&
          (turn.text.trim().length > 0 ||
            (turn.proposals && turn.proposals.length > 0) ||
            (turn.ephemeralImages && turn.ephemeralImages.length > 0) ||
            (turn.ephemeralFiles && turn.ephemeralFiles.length > 0)),
      ),
    [turns],
  );
  const canPromote = !isStreaming && completedAssistantTurns.length > 0;
  const lastUserQuestion = [...turns].reverse().find((tr) => tr.role === "user")?.text ?? "";
  const isLongQuote = selectedText.length > 180 || selectedText.includes("\n");

  const submitDraft = () => {
    const clean = draft.trim();
    if (!clean || isStreaming) return;
    setDraft("");
    onAsk(clean);
  };

  const isExplainMode = mode === "explain";
  const drawerTitle = isExplainMode ? t("sideQuestion.explainTitle") : t("sideQuestion.title");

  const renderAssistantAgentBody = (params: {
    turnKey: string;
    text: string;
    reasoning?: string;
    reasoningTokens?: number;
    reasoningDurationMs?: number;
    toolActivities?: ToolActivityRecord[];
    proposals?: ApprovalProposal[];
    clarifications?: ClarificationRequest[];
    images?: GeneratedImageOutput[];
    files?: GeneratedFileOutput[];
    citations?: CitationAnchor[];
    liveStreaming: boolean;
    thinkingActive: boolean;
    statusPhase?: StreamStatusPhase | null;
  }) => {
    const {
      turnKey,
      text,
      reasoning,
      reasoningTokens,
      reasoningDurationMs,
      toolActivities,
      proposals,
      clarifications,
      images,
      files,
      citations,
      liveStreaming,
      thinkingActive,
      statusPhase,
    } = params;

    const hasToolActivities = Boolean(toolActivities && toolActivities.length > 0);
    const hasActivePhase = liveStreaming && Boolean(statusPhase);
    const hasThinkingDisclosure =
      thinkingActive ||
      hasActivePhase ||
      hasToolActivities ||
      Boolean(reasoning && reasoning.trim().length > 0) ||
      Boolean(reasoningTokens && reasoningTokens > 0);

    const codeExecActivities = (toolActivities ?? []).filter((act) =>
      Boolean(
        act.codeExecution &&
          (act.codeExecution.code?.trim() ||
            act.codeExecution.stdout?.trim() ||
            act.codeExecution.stderr?.trim()),
      ),
    );
    const oauthReconnectTargets = collectOAuthTargets(toolActivities, proposals);
    const displayFiles: DisplayFileItem[] = (files ?? []).map((f, idx) => ({
      key: f.assetId ?? `side-file-${idx}-${f.name}`,
      assetId: f.assetId,
      name: f.name,
      mimeType: f.mimeType,
      kind: f.kind,
      byteSize: f.byteSize,
      dataUrl: f.dataBase64 ? `data:${f.mimeType};base64,${f.dataBase64}` : undefined,
      textContent: f.textContent,
      model: f.model,
      provider: f.provider,
      source: "assistant",
    }));

    const hasPendingClarification = Boolean(clarifications?.some((c) => c.status === "pending"));
    const hasPendingApproval = Boolean(proposals?.some((p) => p.status === "pending"));

    return (
      <>
        {hasThinkingDisclosure && (
          <ThinkingDisclosure
            reasoning={reasoning}
            reasoningTokens={reasoningTokens}
            reasoningDurationMs={reasoningDurationMs}
            toolActivities={toolActivities}
            isStreaming={liveStreaming}
            isThinkingActive={thinkingActive}
            streamStatusPhase={statusPhase}
            hasPendingClarification={hasPendingClarification}
            hasPendingApproval={hasPendingApproval}
            onCopy={onCopy}
            onOpenUrl={onOpenUrl}
            onOpenImage={onOpenImage}
            onJumpToCitation={onJumpToCitation}
          />
        )}

        {codeExecActivities.length > 0 && (
          <div class="prism-code-exec-stack">
            {codeExecActivities.map((act) => (
              <CodeExecutionCard key={act.id} activity={act} onCopy={onCopy} />
            ))}
          </div>
        )}

        {oauthReconnectTargets.length > 0 && onReconnectMcpOAuth && (
          <div class="prism-mcp-reconnect-stack">
            {oauthReconnectTargets.map((target) => {
              const isPending = Boolean(mcpOAuthPendingIds?.[target.serverId]);
              return (
                <div key={target.serverId} class="prism-mcp-reconnect-card">
                  <div class="prism-mcp-reconnect-info">
                    <span class="prism-mcp-reconnect-icon" aria-hidden="true">
                      <ShieldCheckIcon size={13} />
                    </span>
                    <div class="prism-mcp-reconnect-copy">
                      <span class="prism-mcp-reconnect-title">
                        {t("mcp.chatReconnectTitle", { server: target.serverName })}
                      </span>
                      <span class="prism-mcp-reconnect-desc">
                        {isPending
                          ? t("mcp.oauthWaiting")
                          : t("mcp.chatReconnectDesc", { server: target.serverName })}
                      </span>
                    </div>
                  </div>
                  <div class="prism-mcp-reconnect-actions">
                    {isPending && onCancelMcpOAuth ? (
                      <button
                        type="button"
                        class="prism-btn-mini"
                        onClick={() => onCancelMcpOAuth(target.serverId)}
                      >
                        {t("common.cancel")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        class="prism-btn-mini prism-btn-mini-primary"
                        disabled={isPending}
                        onClick={() => onReconnectMcpOAuth(target.serverId, turnKey)}
                      >
                        {t("mcp.chatReconnectBtn")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {text ? (
          <MarkdownRenderer
            content={text}
            citations={citations}
            isStreaming={liveStreaming}
            onCopy={onCopy}
            onOpenUrl={onOpenUrl}
            onJumpToCitation={onJumpToCitation}
            onOpenImage={onOpenImage}
            onDownloadImage={onDownloadImage}
            onSaveImageToNote={onSaveImageToNote}
          />
        ) : (
          liveStreaming &&
          !hasThinkingDisclosure &&
          codeExecActivities.length === 0 &&
          (!images || images.length === 0) &&
          displayFiles.length === 0 &&
          (!proposals || proposals.length === 0) &&
          (!clarifications || clarifications.length === 0) && (
            <span class="prism-side-thinking-dots">{t("sideQuestion.thinking")}</span>
          )
        )}

        {images && images.length > 0 && (
          <div class="prism-output-images">
            {images.map((img, idx) => {
              const src = `data:${img.mimeType};base64,${img.dataBase64}`;
              const alt = img.caption?.trim() || `Generated output ${idx + 1}`;
              return (
                <div key={img.assetId || idx} class="prism-output-image-card">
                  <img
                    class="prism-output-image"
                    src={src}
                    alt={alt}
                    title={t("composer.zoomImage", { name: alt })}
                    onClick={(e) =>
                      onOpenImage?.(src, alt, {
                        model: img.model,
                        provider: img.provider,
                        sourceElement: e.currentTarget,
                      })
                    }
                  />
                  <div class="prism-output-image-bar">
                    {img.model ? (
                      <span
                        class="prism-output-image-model"
                        title={img.provider ? `${img.provider} · ${img.model}` : img.model}
                      >
                        <SparklesIcon size={11} />
                        <span>
                          {t("msg.generatedWithModel", {
                            model: img.provider ? `${img.provider} · ${img.model}` : img.model,
                          })}
                        </span>
                      </span>
                    ) : (
                      <span class="prism-output-image-spacer" />
                    )}
                    <div class="prism-output-image-actions">
                      {onSaveImageToNote && src.startsWith("data:image/") && (
                        <button
                          type="button"
                          class="prism-img-bar-btn"
                          title={t("msg.saveImageToNote")}
                          onClick={() => onSaveImageToNote(src, alt)}
                        >
                          <NoteIcon size={11} />
                          <span>{t("msg.saveToNote")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        class="prism-img-bar-btn"
                        title={t("msg.downloadImage")}
                        onClick={() => {
                          if (onDownloadImage) {
                            onDownloadImage(src, alt);
                            return;
                          }
                          const a = document.createElement("a");
                          a.href = src;
                          a.download = `${alt.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-image"}.png`;
                          a.click();
                        }}
                      >
                        <DownloadIcon size={11} />
                        <span>{t("common.save")}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {displayFiles.length > 0 && (
          <div class="prism-output-files">
            {displayFiles.map((file) => (
              <ChatFileCard
                key={file.key}
                nodeId={turnKey}
                file={file}
                onCopy={onCopy}
                onDownloadFile={onDownloadFile}
                onSaveFileToZotero={onSaveFileToZotero}
              />
            ))}
          </div>
        )}

        {((clarifications && clarifications.length > 0) ||
          (proposals && proposals.length > 0)) && (
          <div class="prism-proposals-stack">
            {[
              ...(clarifications ?? []).map((clarification, idx) => ({
                kind: "clarification" as const,
                createdAt: clarification.createdAt ?? 0,
                order: idx,
                clarification,
              })),
              ...(proposals ?? []).map((proposal, idx) => ({
                kind: "proposal" as const,
                createdAt: proposal.createdAt ?? 0,
                order: 10_000 + idx,
                proposal,
              })),
            ]
              .sort((a, b) => a.createdAt - b.createdAt || a.order - b.order)
              .map((entry) =>
                entry.kind === "clarification" ? (
                  <ClarificationCard
                    key={entry.clarification.id}
                    clarification={entry.clarification}
                    onSubmit={(clarificationId, answers, skipped) =>
                      onSubmitClarification?.(clarificationId, answers, skipped)
                    }
                  />
                ) : (
                  <ApprovalCard
                    key={entry.proposal.id}
                    proposal={entry.proposal}
                    disabled={liveStreaming && entry.proposal.status !== "pending"}
                    onApprove={(id, selectedIds, prop, occIdx) =>
                      onApproveProposal?.(id, selectedIds, prop, occIdx)
                    }
                    onReject={(id, prop) => onRejectProposal?.(id, prop)}
                    onUndo={(id, prop) => onUndoProposal?.(id, prop)}
                    onPreviewAnnotation={(item) =>
                      onJumpToCitation({
                        id: item.id,
                        itemKey: item.itemKey,
                        libraryID: item.libraryID,
                        attachmentKey: item.attachmentKey,
                        pageNumber: item.pageNumber,
                        pageIndex: item.pageIndex,
                        quoteSnippet: item.text,
                        paperTitle: item.paperTitle,
                        label: `p. ${item.pageNumber}`,
                        rects: item.rects,
                        highlightColor: item.color,
                        matchConfidence: item.matchConfidence,
                      })
                    }
                    onOpenImportedPaper={onOpenImportedPaper}
                  />
                ),
              )}
          </div>
        )}

        {liveStreaming && !hasPendingClarification && !hasPendingApproval && text && (
          <span class="prism-stream-cursor" aria-hidden="true" />
        )}
      </>
    );
  };

  return (
    <section
      class={`prism-side-drawer ${drawerExpanded ? "is-expanded" : ""}`}
      role="dialog"
      aria-modal="false"
      aria-label={drawerTitle}
    >
      <header class="prism-side-drawer-head">
        <div class="prism-side-drawer-head-left">
          <span class="prism-side-drawer-icon">
            {isExplainMode ? <SparklesIcon size={13} /> : <MessageSquareIcon size={13} />}
          </span>
          <span class="prism-side-drawer-title">{drawerTitle}</span>
          <span
            class="prism-side-drawer-badge is-agent"
            title={t("sideQuestion.agentTooltip")}
          >
            <ZapIcon size={10} />
            <span>{t("sideQuestion.agentBadge")}</span>
          </span>
        </div>
        <div class="prism-side-drawer-head-actions">
          {!isStreaming && (
            <div ref={continueMenuRef} class="prism-side-continue-wrap">
              <button
                type="button"
                class="prism-side-promote-btn"
                title={t("sideQuestion.continueMenuTooltip")}
                aria-haspopup="menu"
                aria-expanded={continueMenuOpen}
                onClick={() => setContinueMenuOpen((open) => !open)}
              >
                <ArrowDownIcon size={11} />
                <span>{t("sideQuestion.continueBtn")}</span>
                <ChevronDownIcon size={10} />
              </button>
              {continueMenuOpen && (
                <div class="prism-side-continue-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    class="prism-side-continue-item"
                    disabled={!canPromote}
                    onClick={() => {
                      const pending = draft.trim();
                      setContinueMenuOpen(false);
                      setDraft("");
                      onContinue("current", pending || undefined);
                    }}
                  >
                    <span class="prism-side-continue-item-icon">
                      <ArrowDownIcon size={12} />
                    </span>
                    <span class="prism-side-continue-item-copy">
                      <span class="prism-side-continue-item-title">
                        {t("sideQuestion.continueCurrentTitle")}
                      </span>
                      <span class="prism-side-continue-item-desc">
                        {t("sideQuestion.continueCurrentDesc")}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    class="prism-side-continue-item"
                    onClick={() => {
                      const pending = draft.trim();
                      setContinueMenuOpen(false);
                      setDraft("");
                      onContinue("new_clean", pending || undefined);
                    }}
                  >
                    <span class="prism-side-continue-item-icon is-clean">
                      <PlusIcon size={12} />
                    </span>
                    <span class="prism-side-continue-item-copy">
                      <span class="prism-side-continue-item-title">
                        {t("sideQuestion.continueNewCleanTitle")}
                      </span>
                      <span class="prism-side-continue-item-desc">
                        {t("sideQuestion.continueNewCleanDesc")}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    class="prism-side-continue-item"
                    disabled={!canPromote}
                    onClick={() => {
                      const pending = draft.trim();
                      setContinueMenuOpen(false);
                      setDraft("");
                      onContinue("new_side_only", pending || undefined);
                    }}
                  >
                    <span class="prism-side-continue-item-icon is-branch">
                      <GitBranchIcon size={12} />
                    </span>
                    <span class="prism-side-continue-item-copy">
                      <span class="prism-side-continue-item-title">
                        {t("sideQuestion.continueNewSideOnlyTitle")}
                      </span>
                      <span class="prism-side-continue-item-desc">
                        {t("sideQuestion.continueNewSideOnlyDesc")}
                      </span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
          {canDeleteSavedThread && onDeleteSavedThread && !isStreaming && (
            <button
              type="button"
              class="prism-icon-btn prism-side-del-btn"
              title={t("sideQuestion.deleteThreadTooltip")}
              aria-label={t("sideQuestion.deleteThreadTooltip")}
              onClick={onDeleteSavedThread}
            >
              <TrashIcon size={12} />
            </button>
          )}
          <button
            type="button"
            class="prism-icon-btn prism-side-expand-btn"
            title={drawerExpanded ? t("sideQuestion.compactDrawer") : t("sideQuestion.expandDrawer")}
            aria-label={
              drawerExpanded ? t("sideQuestion.compactDrawer") : t("sideQuestion.expandDrawer")
            }
            onClick={() => setDrawerExpanded((v) => !v)}
          >
            {drawerExpanded ? <ChevronDownIcon size={13} /> : <ChevronUpIcon size={13} />}
          </button>
          <button
            type="button"
            class="prism-icon-btn prism-side-close-btn"
            title={t("common.close")}
            aria-label={t("common.close")}
            onClick={() => {
              if (isStreaming) onStop();
              onClose();
            }}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      </header>

      <div class={`prism-side-quote-box ${quoteExpanded ? "is-expanded" : ""}`}>
        <div class="prism-side-quote-icon" aria-hidden="true">
          <QuoteIcon size={11} />
        </div>
        <div class="prism-side-quote-content">
          <MarkdownRenderer
            content={
              quoteExpanded || !isLongQuote
                ? selectedText
                : `${selectedText.slice(0, 176).trimEnd()}…`
            }
            onCopy={onCopy}
            onOpenUrl={onOpenUrl}
            onJumpToCitation={onJumpToCitation}
          />
          {isLongQuote && (
            <button
              type="button"
              class="prism-side-quote-toggle"
              onClick={() => setQuoteExpanded((v) => !v)}
            >
              {quoteExpanded ? t("sideQuestion.showLess") : t("sideQuestion.showFullQuote")}
            </button>
          )}
        </div>
      </div>

      <div ref={scrollRef} class="prism-side-thread">
        {turns.length === 0 && !isStreaming && !privacyBlocked && (
          <div class="prism-side-empty-hint">{t("sideQuestion.emptyHint")}</div>
        )}

        {turns.map((turn) => (
          <div
            key={turn.id}
            class={`prism-side-turn ${turn.role === "user" ? "is-user" : "is-assistant"}`}
          >
            {turn.role === "user" ? (
              <div class="prism-side-user-bubble">{turn.text}</div>
            ) : (
              <div class="prism-side-assistant-bubble">
                {turn.error ? (
                  <div class="prism-side-error-text">{turn.error}</div>
                ) : (
                  <>
                    {renderAssistantAgentBody({
                      turnKey: turn.id,
                      text: turn.text,
                      reasoning: turn.reasoning,
                      reasoningTokens: turn.usage?.reasoningTokens,
                      reasoningDurationMs: turn.reasoningDurationMs,
                      toolActivities: turn.toolActivities,
                      proposals: turn.proposals,
                      clarifications: turn.clarifications,
                      images: turn.ephemeralImages,
                      files: turn.ephemeralFiles,
                      citations: turn.citations,
                      liveStreaming: false,
                      thinkingActive: false,
                      statusPhase: null,
                    })}
                    <div class="prism-side-turn-actions">
                      {turn.model && <span class="prism-side-turn-model">{turn.model}</span>}
                      {turn.reasoningEffort && turn.reasoningEffort !== "off" && (
                        <span class="prism-side-turn-effort">
                          {getReasoningEffortLabel(turn.reasoningEffort, locale)}
                        </span>
                      )}
                      {onSaveTurnToMemory && turn.text.trim().length > 0 && (
                        <button
                          type="button"
                          class="prism-side-copy-btn"
                          title={t("memory.saveToMemoryTooltip")}
                          onClick={() => onSaveTurnToMemory(turn)}
                        >
                          <BookmarkIcon size={11} />
                          <span>{t("memory.saveToMemoryShort")}</span>
                        </button>
                      )}
                      {turn.text.trim().length > 0 && (
                        <button
                          type="button"
                          class="prism-side-copy-btn"
                          title={copiedId === turn.id ? t("common.copied") : t("common.copy")}
                          onClick={() => {
                            onCopy(turn.text);
                            setCopiedId(turn.id);
                            window.setTimeout(() => {
                              setCopiedId((cur) => (cur === turn.id ? null : cur));
                            }, 1500);
                          }}
                        >
                          {copiedId === turn.id ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                          <span>{copiedId === turn.id ? t("common.copied") : t("common.copy")}</span>
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ))}

        {isStreaming && (
          <div class="prism-side-turn is-assistant is-streaming">
            <div class="prism-side-assistant-bubble">
              {renderAssistantAgentBody({
                turnKey: "side-live-stream",
                text: streamingText,
                reasoning: streamingReasoning,
                toolActivities: streamingToolActivities,
                proposals: streamingProposals,
                clarifications: streamingClarifications,
                images: streamingImages,
                files: streamingFiles,
                liveStreaming: true,
                thinkingActive: isReasoningStreaming,
                statusPhase: streamingStatusPhase,
              })}
            </div>
          </div>
        )}

        {privacyBlocked && (
          <div class="prism-side-privacy-card">
            <div class="prism-side-privacy-head">
              <ShieldCheckIcon size={13} />
              <span>
                {t("sideQuestion.privacyBlockedTitle", { provider: privacyBlocked.providerName })}
              </span>
            </div>
            <div class="prism-side-privacy-desc">{t("sideQuestion.privacyBlockedDesc")}</div>
            <div class="prism-side-privacy-actions">
              {privacyBlocked.localProviders.length > 0 ? (
                privacyBlocked.localProviders.slice(0, 3).map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn prism-btn-primary prism-side-local-btn"
                    onClick={() => {
                      const retryQ = lastUserQuestion || draft.trim();
                      if (retryQ) {
                        onAsk(retryQ, { providerId: lp.id, model: lp.model });
                      }
                    }}
                  >
                    {t("sideQuestion.useLocalBtn", { name: lp.name })}
                  </button>
                ))
              ) : (
                <button
                  type="button"
                  class="prism-btn prism-btn-ghost prism-side-local-btn"
                  onClick={onOpenSettings}
                >
                  {t("sideQuestion.addLocalBtn")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <div class="prism-side-composer">
        <textarea
          ref={inputRef}
          class="prism-side-input"
          rows={1}
          value={draft}
          disabled={isStreaming}
          placeholder={
            turns.length > 0
              ? t("sideQuestion.followUpPlaceholder")
              : t("sideQuestion.inputPlaceholder")
          }
          onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submitDraft();
            }
          }}
        />
        {isStreaming ? (
          <button
            type="button"
            class="prism-side-send-btn is-stop"
            title={t("composer.stopHint")}
            aria-label={t("composer.stopHint")}
            onClick={onStop}
          >
            <StopIcon size={12} />
          </button>
        ) : (
          <button
            type="button"
            class="prism-side-send-btn"
            disabled={!draft.trim()}
            title={t("composer.sendHint")}
            aria-label={t("composer.sendHint")}
            onClick={submitDraft}
          >
            <SendIcon size={12} />
          </button>
        )}
      </div>
    </section>
  );
}
