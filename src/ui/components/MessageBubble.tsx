import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatMarkdownToPlainText } from "../../core/academicExport";
import { getNodeMarkdownText, type SiblingInfo } from "../../core/chat/tree";
import { getReasoningEffortLabel } from "../../core/i18n";
import { isDedicatedImageGenerationModel } from "../../core/providers/catalog";
import type {
  AcademicCopyFormat,
  ApprovalProposal,
  AttachedMentionContext,
  AttachedSlashCommand,
  ChatNode,
  CitationAnchor,
  ClarificationAnswer,
  CodeBridgeExportFormat,
  CodeBridgePrivacyBlocked,
  CodeBridgeProgressPhase,
  CodeBridgeReport,
  ContradictionDraftKind,
  ContradictionRadarExportFormat,
  ContradictionRadarReport,
  DeepResearchExportFormat,
  DeepResearchExternalPaperCandidate,
  DeepResearchPrivacyBlocked,
  DeepResearchReport,
  DeepResearchStage,
  DeepResearchSubQuestion,
  DeepResearchTraceStep,
  MathAuditPrivacyBlocked,
  MathAuditProgressPhase,
  MathTableAuditExportFormat,
  MathTableAuditReport,
  McpOAuthReconnectInfo,
  MentionCandidate,
  PaperDiffPayload,
  PaperDiffPrivacyBlocked,
  PaperDiffProgressPhase,
  PreprintUpgradeProgressPhase,
  GuidedReadPrivacyBlocked,
  GuidedReadProgressPhase,
  ReadingPathPayload,
  ReadingPathPrivacyBlocked,
  ReadingPathProgressPhase,
  ReadingPathStep,
  SavedSideQuestionThread,
  ReadingQueueItem,
  ReadingQueueProgressPhase,
  ResearchGapsExportFormat,
  ResearchGapsPayload,
  ResearchGapsPrivacyBlocked,
  ResearchGapsProgressPhase,
  SlashCommandCandidate,
  StreamStatusPhase,
  ToolActivityRecord,
  ToyReproExportFormat,
  ToyReproNotebookPayload,
  ToyReproProgressPhase,
  XRayAnalysisPayload,
  XRayPrivacyBlocked,
  XRayProgressPhase,
} from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import { ApprovalCard } from "./ApprovalCard";
import { ClarificationCard } from "./ClarificationCard";
import { CodeBridgeCard } from "./CodeBridgeCard";
import { ContradictionRadarCard } from "./ContradictionRadarCard";
import { DeepResearchCard } from "./DeepResearchCard";
import {
  ArrowUpCircleIcon,
  BookIcon,
  CalculatorAuditIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardIcon,
  CloseIcon,
  CodeIcon,
  CompassGapIcon,
  CopyIcon,
  DeepResearchIcon,
  DownloadIcon,
  BookmarkIcon,
  EditIcon,
  ExternalWindowIcon,
  EyeIcon,
  FileTextIcon,
  FlaskNotebookIcon,
  FolderIcon,
  GitBranchIcon,
  GitCompareIcon,
  GlobeIcon,
  ListOrderedIcon,
  MoreHorizontalIcon,
  NoteIcon,
  PrismIcon,
  QuoteIcon,
  RadarIcon,
  RefreshIcon,
  RouteIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StarIcon,
  StopIcon,
  TagIcon,
  XRayLensIcon,
} from "./Icons";
import { GuidedReadCard } from "./GuidedReadCard";
import { ReadingPathCard } from "./ReadingPathCard";
import { MathAuditCard } from "./MathAuditCard";
import { PaperDiffCard } from "./PaperDiffCard";
import { PreprintUpgradeCard } from "./PreprintUpgradeCard";
import { ReadingQueueCard } from "./ReadingQueueCard";
import { ResearchGapsCard } from "./ResearchGapsCard";
import { ToyReproLabCard } from "./ToyReproLabCard";
import { XRayLensCard } from "./XRayLensCard";
import {
  MarkdownComposer,
  type ComposerFocusHandle,
  type DraftMediaAttachment,
} from "./MarkdownComposer";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface MessageBubbleProps {
  node: ChatNode;
  siblingInfo: SiblingInfo;
  mediaDataUrls?: Record<string, string>;
  isStreaming?: boolean;
  isReasoningStreaming?: boolean;
  streamStatusPhase?: StreamStatusPhase | null;
  initialReasoningElapsedMs?: number;
  disabledActions?: boolean;
  showCostEstimates?: boolean;
  onCopy: (text: string) => void;
  onOpenUrl: (url: string) => void;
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
  onSwitchBranch: (nodeId: string, delta: -1 | 1) => void;
  onEditUserMessage?: (
    nodeId: string,
    newText: string,
    addedImages?: DraftMediaAttachment[],
    options?: {
      attachedMentions?: AttachedMentionContext[];
      attachedCommands?: AttachedSlashCommand[];
    },
  ) => void;
  mentionCandidates?: MentionCandidate[];
  mentionLoading?: boolean;
  onSearchMentions?: (query: string) => void;
  slashCommands?: SlashCommandCandidate[];
  onRegenerate?: (nodeId: string) => void;
  onOpenSettings?: () => void;
  onCompactContext?: () => void;
  onSwitchToLocalProvider?: () => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenImportedPaper?: (target: {
    itemKey: string;
    attachmentKey?: string;
    libraryID?: number;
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
    fallbackItemKeys?: string[];
  }) => void;
  radarProgress?: {
    requestId: string;
    phase: "resolving" | "extracting" | "synthesizing" | "grounding" | "done";
    completed: number;
    total: number;
    detail?: string;
  } | null;
  radarDraftingKind?: ContradictionDraftKind | null;
  radarDraftError?: string | null;
  onDraftContradictionParagraph?: (
    nodeId: string,
    report: ContradictionRadarReport,
    kind: ContradictionDraftKind,
  ) => void;
  onExportContradictionRadar?: (
    report: ContradictionRadarReport,
    format: ContradictionRadarExportFormat,
  ) => void;
  onCreateSlidesFromRadar?: (report: ContradictionRadarReport) => void;
  onSendRadarToCanvas?: (report: ContradictionRadarReport) => void;
  onCancelContradictionRadar?: (requestId: string, nodeId: string) => void;
  mcpOAuthPendingIds?: Record<string, boolean>;
  onReconnectMcpOAuth?: (serverId: string, nodeId: string) => void;
  onCancelMcpOAuth?: (serverId: string) => void;
  onTogglePinNode?: (nodeId: string) => void;
  onOpenSideQuestionThread?: (nodeId: string, thread: SavedSideQuestionThread) => void;
  onDeleteSideQuestionThread?: (nodeId: string, threadId: string) => void;
  onSaveNodeToMemory?: (node: ChatNode) => void;
  onSaveRadarToMemory?: (report: ContradictionRadarReport, themeId?: string) => void;
  onSaveResearchGapsToMemory?: (payload: ResearchGapsPayload, themeId?: string) => void;
  onSaveMathAuditToMemory?: (report: MathTableAuditReport) => void;
  onJumpToNode?: (nodeId: string) => void;
  xrayProgress?: {
    requestId: string;
    phase: XRayProgressPhase;
    detail?: string;
  } | null;
  xrayPrivacyBlocked?: XRayPrivacyBlocked | null;
  onCancelXRay?: (requestId: string, nodeId: string) => void;
  onRetryXRayWithLocalProvider?: (nodeId: string, providerId: string, model?: string) => void;
  onExpandXRay?: (payload: XRayAnalysisPayload, imageSrc?: string) => void;
  onSendXRayToCanvas?: (payload: XRayAnalysisPayload, imageSrc?: string) => void;
  onSimulateXRayInPython?: (prompt: string) => void;
  onLaunchToyReproFromXRay?: (payload: XRayAnalysisPayload) => void;
  onLaunchCodeBridgeFromXRay?: (payload: XRayAnalysisPayload) => void;
  onLaunchReadingPathFromXRay?: (payload: XRayAnalysisPayload) => void;
  mathAuditProgress?: {
    requestId: string;
    phase: MathAuditProgressPhase;
    detail?: string;
  } | null;
  mathAuditPrivacyBlocked?: MathAuditPrivacyBlocked | null;
  onCancelMathAudit?: (requestId: string, nodeId: string) => void;
  onRetryMathAuditWithLocalProvider?: (nodeId: string, providerId: string, model?: string) => void;
  onExportMathAudit?: (report: MathTableAuditReport, format: MathTableAuditExportFormat) => void;
  onLaunchToyReproFromAudit?: (report: MathTableAuditReport) => void;
  onLaunchCodeBridgeFromAudit?: (report: MathTableAuditReport) => void;
  toyReproProgress?: {
    requestId: string;
    phase: ToyReproProgressPhase;
    detail?: string;
  } | null;
  toyReproPrivacyBlocked?: MathAuditPrivacyBlocked | null;
  toyReproSavingToZotero?: boolean;
  onCancelToyRepro?: (requestId: string, nodeId: string) => void;
  onRetryToyReproWithLocalProvider?: (nodeId: string, providerId: string, model?: string) => void;
  onExportToyRepro?: (payload: ToyReproNotebookPayload, format: ToyReproExportFormat) => void;
  onSaveToyReproToZotero?: (nodeId: string, payload: ToyReproNotebookPayload) => void;
  codeBridgeProgress?: {
    requestId: string;
    phase: CodeBridgeProgressPhase;
    detail?: string;
  } | null;
  codeBridgePrivacyBlocked?: CodeBridgePrivacyBlocked | null;
  onCancelCodeBridge?: (requestId: string, nodeId: string) => void;
  onRetryCodeBridgeWithLocal?: (
    nodeId: string,
    providerId?: string,
    model?: string,
    localCodeSnippet?: string,
  ) => void;
  onExportCodeBridge?: (report: CodeBridgeReport, format: CodeBridgeExportFormat) => void;
  onAskCodeBridgeFollowUp?: (prompt: string) => void;
  onLaunchToyReproFromCodeBridge?: (
    focusHint: string,
    seedEquationLatex?: string,
    target?: { itemKey?: string; libraryID?: number },
  ) => void;
  onRunAlternateCodeBridgeRepo?: (
    repoUrl: string,
    forceRefresh?: boolean,
    target?: { itemKey?: string; libraryID?: number },
  ) => void;
  deepResearchProgress?: {
    requestId: string;
    stage: DeepResearchStage;
    detail?: string;
    trace: DeepResearchTraceStep[];
    subQuestions: DeepResearchSubQuestion[];
    zoteroPaperCount: number;
    webPaperCount: number;
    pdfsReadCount: number;
    evidenceCount: number;
    privacyLockedToLocal: boolean;
    startedAt?: number;
    cancelling?: boolean;
  } | null;
  deepResearchPrivacyBlocked?: DeepResearchPrivacyBlocked | null;
  deepResearchImportPending?: boolean;
  onCancelDeepResearch?: (requestId: string, nodeId: string) => void;
  onRetryDeepResearchWithLocal?: (nodeId: string, providerId: string, model?: string) => void;
  onDeepResearchProposeImport?: (
    nodeId: string,
    papers: DeepResearchExternalPaperCandidate[],
    targetCollectionKey?: string,
    libraryID?: number,
  ) => void;
  onDeepResearchExport?: (
    report: DeepResearchReport,
    citations: CitationAnchor[] | undefined,
    format: DeepResearchExportFormat,
  ) => void;
  onDeepResearchSendToCanvas?: (itemKeys: string[], title: string, libraryID?: number) => void;
  paperDiffProgress?: {
    requestId: string;
    phase: PaperDiffProgressPhase;
    detail?: string;
  } | null;
  paperDiffPrivacyBlocked?: PaperDiffPrivacyBlocked | null;
  onCancelPaperDiff?: (requestId: string, nodeId: string) => void;
  onRetryPaperDiffWithLocal?: (nodeId: string, providerId: string, model?: string) => void;
  onSwapPaperDiff?: (payload: PaperDiffPayload) => void;
  onSendPaperDiffToCanvas?: (payload: PaperDiffPayload) => void;
  onAskPaperDiffFollowUp?: (prompt: string) => void;
  researchGapsProgress?: {
    requestId: string;
    phase: ResearchGapsProgressPhase;
    completed?: number;
    total?: number;
    detail?: string;
  } | null;
  researchGapsPrivacyBlocked?: ResearchGapsPrivacyBlocked | null;
  researchGapsDrafting?: boolean;
  researchGapsDraftError?: string | null;
  onCancelResearchGaps?: (requestId: string, nodeId: string) => void;
  onRetryResearchGapsWithLocal?: (nodeId: string, providerId: string, model?: string) => void;
  onDraftResearchGapsProposal?: (nodeId: string, payload: ResearchGapsPayload) => void;
  onExportResearchGaps?: (payload: ResearchGapsPayload, format: ResearchGapsExportFormat) => void;
  onSendResearchGapsToCanvas?: (payload: ResearchGapsPayload) => void;
  onAskResearchGapsFollowUp?: (prompt: string) => void;
  onLaunchResearchGapsFromRadar?: (report: ContradictionRadarReport) => void;
  preprintUpgradeProgress?: {
    requestId: string;
    phase: PreprintUpgradeProgressPhase;
    completed?: number;
    total?: number;
    detail?: string;
  } | null;
  preprintUpgradeProposing?: boolean;
  preprintUpgradeProposeError?: string | null;
  onCancelPreprintUpgrade?: (requestId: string, nodeId: string) => void;
  onProposePreprintUpgrades?: (
    nodeId: string,
    libraryID: number | undefined,
    selectedItems: Array<{
      itemKey: string;
      itemType?: string;
      fields: Record<string, string>;
    }>,
  ) => void;
  readingQueueProgress?: {
    requestId: string;
    phase: ReadingQueueProgressPhase;
    completed?: number;
    total?: number;
    detail?: string;
  } | null;
  readingQueueBriefGeneratingByKey?: Record<string, boolean>;
  readingQueueBriefErrorByKey?: Record<string, string>;
  onCancelReadingQueue?: (requestId: string, nodeId: string) => void;
  onGenerateReadingQueueBrief?: (nodeId: string, item: ReadingQueueItem) => void;
  onStartGuidedSkimFromQueue?: (item: ReadingQueueItem) => void;
  guidedReadProgress?: {
    requestId: string;
    phase: GuidedReadProgressPhase;
    detail?: string;
  } | null;
  guidedReadPrivacyBlocked?: GuidedReadPrivacyBlocked | null;
  guidedReadProposingHighlights?: boolean;
  guidedReadProposeError?: string | null;
  onCancelGuidedRead?: (requestId: string, nodeId: string) => void;
  onRetryGuidedReadWithLocal?: (nodeId: string, providerId: string, model?: string) => void;
  onProposeGuidedReadHighlights?: (
    nodeId: string,
    itemKey: string,
    libraryID: number | undefined,
    passages: Array<{
      pageNumber: number;
      quoteText: string;
      color: string;
      comment: string;
      tags?: string[];
    }>,
  ) => void;
  readingPathProgress?: {
    requestId: string;
    phase: ReadingPathProgressPhase;
    detail?: string;
  } | null;
  readingPathPrivacyBlocked?: ReadingPathPrivacyBlocked | null;
  readingPathProposingImport?: boolean;
  readingPathProposeImportError?: string | null;
  readingPathBriefLoadingByKey?: Record<string, boolean>;
  readingPathBriefErrorByKey?: Record<string, string>;
  onCancelReadingPath?: (requestId: string, nodeId: string) => void;
  onRetryReadingPathWithLocal?: (nodeId: string, providerId: string, model?: string) => void;
  onProposeReadingPathImport?: (
    nodeId: string,
    libraryID: number | undefined,
    steps: ReadingPathStep[],
  ) => void;
  onOpenReadingPathBrief?: (nodeId: string, itemKey: string, libraryID?: number) => void;
  onSendReadingPathToCanvas?: (payload: ReadingPathPayload) => void;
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

function formatLabElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${String(rem).padStart(2, "0")}s`;
}

export function LabProgressCard({
  kind,
  title,
  detail,
  steps,
  activeIndex,
  onCancel,
}: {
  kind:
    | "audit"
    | "toy"
    | "code"
    | "diff"
    | "gaps"
    | "preprint"
    | "queue"
    | "guided"
    | "readingpath";
  title: string;
  detail?: string;
  steps: ReadonlyArray<{ key: string; label: string }>;
  activeIndex: number;
  onCancel?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div
      class={`prism-lab-progress-card is-kind-${kind}`}
      role="status"
      aria-live="polite"
    >
      <div class="prism-lab-progress-beam" aria-hidden="true" />
      <div class="prism-lab-progress-head">
        <span class="prism-lab-orbit-badge" aria-hidden="true">
          <span class="prism-lab-orbit-ring" />
          <span class="prism-lab-orbit-glyph">
            {kind === "audit" ? (
              <CalculatorAuditIcon size={14} />
            ) : kind === "code" ? (
              <GitBranchIcon size={14} />
            ) : kind === "diff" ? (
              <GitCompareIcon size={14} />
            ) : kind === "gaps" ? (
              <CompassGapIcon size={14} />
            ) : kind === "preprint" ? (
              <ArrowUpCircleIcon size={14} />
            ) : kind === "queue" ? (
              <ListOrderedIcon size={14} />
            ) : kind === "guided" ? (
              <CompassGapIcon size={14} />
            ) : kind === "readingpath" ? (
              <RouteIcon size={14} />
            ) : (
              <FlaskNotebookIcon size={14} />
            )}
          </span>
        </span>
        <div class="prism-lab-progress-text">
          <div class="prism-lab-progress-title-row">
            <span class="prism-lab-progress-title">{title}</span>
          </div>
          <div class="prism-lab-progress-meta-row">
            <span class="prism-lab-live-dot" aria-hidden="true" />
            <span class="prism-lab-elapsed-pill">{formatLabElapsed(elapsedSec)}</span>
            {detail && (
              <>
                <span class="prism-lab-meta-sep" aria-hidden="true">
                  ·
                </span>
                <span class="prism-lab-progress-detail" title={detail}>
                  {detail}
                </span>
              </>
            )}
          </div>
        </div>
        {onCancel && (
          <button type="button" class="prism-btn-mini" onClick={onCancel}>
            {t("common.cancel")}
          </button>
        )}
      </div>

      <div class="prism-lab-stepper">
        {steps.map((step, sIdx) => {
          const stateCls =
            sIdx < activeIndex ? "is-done" : sIdx === activeIndex ? "is-active" : "";
          return (
            <div key={step.key} class={`prism-lab-step-col ${stateCls}`}>
              <div class={`prism-lab-step-seg ${stateCls}`}>
                {sIdx === activeIndex && <span class="prism-lab-step-flow" aria-hidden="true" />}
              </div>
              <span class="prism-lab-step-label">{step.label}</span>
            </div>
          );
        })}
      </div>

      <div class="prism-lab-skeleton-preview" aria-hidden="true">
        <div class="prism-lab-skeleton-row">
          <span class="prism-lab-skeleton-pill" />
          <span class="prism-lab-skeleton-line is-long" />
        </div>
        <div class="prism-lab-skeleton-row">
          <span class="prism-lab-skeleton-pill is-alt" />
          <span class="prism-lab-skeleton-line is-med" />
        </div>
      </div>
    </div>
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
  if (!reasoning) return null;
  // Scan only the tail window backwards so long reasoning traces stay O(1) during streaming.
  const windowText = reasoning.length > 2500 ? reasoning.slice(-2500) : reasoning;
  const lines = windowText.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = (lines[i] ?? "").trim();
    if (!line) continue;
    const boldLine = line.match(/^\*\*([^*]{3,80})\*\*$/);
    if (boldLine?.[1]) {
      return boldLine[1].trim();
    }
    const mdHead = line.match(/^#{1,4}\s+(.{3,80})$/);
    if (mdHead?.[1]) {
      return mdHead[1].replace(/\*\*/g, "").trim();
    }
  }
  return null;
}

export function ThinkingDisclosure({
  reasoning,
  reasoningTokens,
  reasoningDurationMs,
  initialElapsedMs,
  toolActivities,
  isStreaming,
  isThinkingActive,
  streamStatusPhase,
  hasPendingClarification,
  hasPendingApproval,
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
  streamStatusPhase?: StreamStatusPhase | null;
  hasPendingClarification?: boolean;
  hasPendingApproval?: boolean;
  onCopy: (text: string) => void;
  onOpenUrl: (url: string) => void;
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
  onJumpToCitation: (citation: CitationAnchor) => void;
}): JSX.Element {
  const { t } = useI18n();
  const hasText = Boolean(reasoning && reasoning.trim().length > 0);
  const tools = toolActivities ?? [];
  const hasTools = tools.length > 0;
  const hasExpandableContent = hasText || hasTools;
  const runningTools = isStreaming ? tools.filter((t) => t.status === "running") : [];
  const hasRunningTools = runningTools.length > 0;
  const isPhaseActive =
    isStreaming &&
    Boolean(streamStatusPhase) &&
    !isThinkingActive &&
    !hasRunningTools &&
    !hasPendingClarification &&
    !hasPendingApproval;
  const isContinuingAfterTools =
    isStreaming &&
    !isThinkingActive &&
    !isPhaseActive &&
    !hasRunningTools &&
    !hasPendingClarification &&
    !hasPendingApproval &&
    hasTools;
  const isLive = isThinkingActive || isPhaseActive || hasRunningTools || isContinuingAfterTools;
  const [expanded, setExpanded] = useState<boolean>(false);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number>(initialElapsedMs ?? 0);
  const [phaseElapsedMs, setPhaseElapsedMs] = useState<number>(0);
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

  // Smooth cumulative elapsed timer strictly covering actual reasoning segments (never inflated by pre-flight/HTTP wait)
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
        const nextMs =
          accumulatedMsRef.current + Math.max(0, Date.now() - segmentStartRef.current);
        setLiveElapsedMs((prev) =>
          formatDurationSeconds(prev) === formatDurationSeconds(nextMs) ? prev : nextMs,
        );
      }
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => {
      clearInterval(timer);
      if (segmentStartRef.current !== null) {
        accumulatedMsRef.current += Math.max(0, Date.now() - segmentStartRef.current);
        segmentStartRef.current = null;
      }
    };
  }, [isThinkingActive]);

  // Separate live per-phase wait timer (resets on each phase transition; never mixed into saved thinking time)
  useEffect(() => {
    if (!isPhaseActive || !streamStatusPhase) {
      setPhaseElapsedMs(0);
      return;
    }
    const startedAt = Date.now();
    setPhaseElapsedMs(0);
    const timer = setInterval(() => {
      setPhaseElapsedMs(Math.max(0, Date.now() - startedAt));
    }, 500);
    return () => clearInterval(timer);
  }, [isPhaseActive, streamStatusPhase]);

  // Smooth auto-scroll inside the live reasoning viewport when expanded during streaming
  useEffect(() => {
    if (isLive && isExpanded && bodyScrollRef.current) {
      bodyScrollRef.current.scrollTop = bodyScrollRef.current.scrollHeight;
    }
  }, [reasoning, tools.length, isLive, isExpanded]);

  const activeStepHeading = useMemo(
    () => (isThinkingActive && reasoning ? extractLatestReasoningHeading(reasoning) : null),
    [isThinkingActive, reasoning],
  );
  const latestRunningTool = runningTools[runningTools.length - 1];
  const displayDurationMs = isThinkingActive
    ? liveElapsedMs
    : (reasoningDurationMs ?? (liveElapsedMs > 0 ? liveElapsedMs : undefined));

  const phaseLabel =
    streamStatusPhase === "uploading_pdf"
      ? t("msg.phaseUploadingPdf")
      : streamStatusPhase === "uploading_files"
        ? t("msg.phaseUploadingFiles")
        : streamStatusPhase === "discovering_mcp"
          ? t("msg.phaseDiscoveringMcp")
          : streamStatusPhase === "connecting_model"
            ? t("msg.phaseConnectingModel")
            : streamStatusPhase === "preparing_tools"
              ? t("msg.phasePreparingTools")
              : streamStatusPhase === "preparing_context"
                ? t("msg.phasePreparingContext")
                : null;

  const summaryMetaParts: string[] = [];
  if (isPhaseActive) {
    if (phaseElapsedMs >= 1000) {
      summaryMetaParts.push(formatDurationSeconds(phaseElapsedMs));
    }
  } else if (displayDurationMs && displayDurationMs >= 100) {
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
    : isStreaming && hasPendingClarification
      ? t("clarify.waitingHeader")
      : isStreaming && hasPendingApproval
        ? t("approval.waitingHeader")
        : hasRunningTools && latestRunningTool
          ? latestRunningTool.name === "ask_user_questions"
            ? t("clarify.waitingHeader")
            : t("msg.runningTool", { name: latestRunningTool.name })
          : isPhaseActive && phaseLabel
            ? phaseLabel
            : isContinuingAfterTools
              ? t("msg.continuing")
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
          {isExpanded && (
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
                      {tools.map((act) => {
                        const isAutoRoute = act.name.startsWith("auto_route:");
                        const displayLabel = isAutoRoute
                          ? act.summary
                            ? t("msg.autoRoutedTool", { target: act.summary })
                            : act.name
                          : act.name === "generate_image" && act.summary
                            ? `${t("providers.native.image_generation")} · ${act.summary}`
                            : act.name;
                        return (
                          <span
                            key={act.id}
                            class={`prism-tool-chip status-${act.status} ${isAutoRoute ? "is-route" : ""}`}
                            title={act.summary ?? act.name}
                          >
                            <span class="prism-tool-name">{displayLabel}</span>
                            <span>
                              {act.status === "running" ? "…" : act.status === "done" ? "✓" : "✕"}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {hasText && (
                  <div class="prism-thinking-timeline">
                    <MarkdownRenderer
                      content={reasoning!}
                      isStreaming={isThinkingActive}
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
          )}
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

export interface DisplayFileItem {
  key: string;
  assetId?: string;
  name: string;
  mimeType: string;
  kind: "pdf" | "text" | "binary";
  byteSize?: number;
  dataUrl?: string;
  textContent?: string;
  model?: string;
  provider?: string;
  source?: "user" | "assistant";
}

function formatFileByteSize(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileBadgeInfo(
  name: string,
  mimeType: string,
  kind: "pdf" | "text" | "binary",
): { label: string; tone: "pdf" | "data" | "code" | "archive" | "default" } {
  const dotMatch = name.trim().match(/\.([a-zA-Z0-9]{1,8})$/);
  let ext = dotMatch?.[1]?.toLowerCase() ?? "";
  const lowerMime = mimeType.toLowerCase();
  if (!ext) {
    if (lowerMime.includes("pdf") || kind === "pdf") ext = "pdf";
    else if (lowerMime.includes("csv")) ext = "csv";
    else if (lowerMime.includes("tab-separated")) ext = "tsv";
    else if (lowerMime.includes("json")) ext = "json";
    else if (lowerMime.includes("markdown")) ext = "md";
    else if (lowerMime.includes("python")) ext = "py";
    else if (lowerMime.includes("html")) ext = "html";
    else if (lowerMime.includes("xml")) ext = "xml";
    else if (lowerMime.includes("spreadsheet") || lowerMime.includes("excel")) ext = "xlsx";
    else if (lowerMime.includes("wordprocessingml") || lowerMime.includes("msword")) ext = "docx";
    else if (lowerMime.includes("presentationml") || lowerMime.includes("powerpoint")) ext = "pptx";
    else if (lowerMime.includes("zip")) ext = "zip";
    else if (lowerMime.startsWith("text/")) ext = "txt";
  }

  let tone: "pdf" | "data" | "code" | "archive" | "default" = "default";
  if (ext === "pdf" || kind === "pdf") {
    tone = "pdf";
  } else if (
    ["csv", "tsv", "xls", "xlsx", "ods", "parquet", "feather", "h5", "hdf5", "npy", "npz"].includes(
      ext,
    )
  ) {
    tone = "data";
  } else if (
    [
      "py",
      "js",
      "ts",
      "tsx",
      "jsx",
      "json",
      "jsonl",
      "html",
      "htm",
      "xml",
      "yaml",
      "yml",
      "toml",
      "tex",
      "bib",
      "sql",
      "r",
      "sh",
      "bash",
      "css",
      "scss",
      "md",
      "txt",
      "log",
      "c",
      "cpp",
      "h",
      "rs",
      "go",
      "java",
      "ipynb",
    ].includes(ext)
  ) {
    tone = "code";
  } else if (["zip", "tar", "gz", "tgz", "7z", "rar", "bz2", "xz"].includes(ext)) {
    tone = "archive";
  }

  const label = (ext || (kind === "pdf" ? "pdf" : kind === "text" ? "txt" : "file"))
    .toUpperCase()
    .slice(0, 5);
  return { label, tone };
}

function decodeTextFromDataUrl(dataUrl?: string): string | undefined {
  if (!dataUrl || !dataUrl.startsWith("data:")) return undefined;
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return undefined;
  const header = dataUrl.slice(5, commaIdx).toLowerCase();
  const body = dataUrl.slice(commaIdx + 1);
  if (!body) return undefined;
  if (!header.includes(";base64")) {
    try {
      return decodeURIComponent(body);
    } catch {
      return undefined;
    }
  }
  // Guard UI thread against decoding multi-megabyte text blobs synchronously
  if (body.length > 350_000) return undefined;
  try {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return undefined;
  }
}

export const CodeExecutionCard = memo(function CodeExecutionCard({
  activity,
  onCopy,
}: {
  activity: ToolActivityRecord;
  onCopy: (text: string) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const detail = activity.codeExecution;
  const codeText = detail?.code?.trim() ?? "";
  const stdoutText = detail?.stdout?.trim() ?? "";
  const stderrText = detail?.stderr?.trim() ?? "";
  const hasCode = codeText.length > 0;
  const hasStdout = stdoutText.length > 0;
  const hasStderr = stderrText.length > 0;
  const [showCode, setShowCode] = useState(!hasStdout && !hasStderr && hasCode);
  const [copiedKey, setCopiedKey] = useState<"code" | "stdout" | "stderr" | null>(null);

  if (!detail || (!hasCode && !hasStdout && !hasStderr)) {
    return null;
  }

  const isError =
    activity.status === "error" ||
    (typeof detail.exitCode === "number" && detail.exitCode !== 0) ||
    Boolean(detail.outcome && detail.outcome !== "OUTCOME_OK");

  const statusClass =
    activity.status === "running" ? "is-running" : isError ? "is-error" : "is-done";
  const statusLabel =
    activity.status === "running"
      ? "…"
      : typeof detail.exitCode === "number"
        ? detail.exitCode === 0
          ? "✓"
          : t("msg.codeExecExitCode", { code: detail.exitCode })
        : isError
          ? "✕"
          : "✓";

  const hasVisibleBody = (showCode && hasCode) || hasStdout || hasStderr;

  const handleCopyText = (section: "code" | "stdout" | "stderr", value: string) => {
    onCopy(value);
    setCopiedKey(section);
    setTimeout(() => setCopiedKey((prev) => (prev === section ? null : prev)), 1400);
  };

  return (
    <div
      class={`prism-code-exec-card status-${isError ? "error" : activity.status} ${
        hasVisibleBody ? "has-body" : ""
      }`}
    >
      <div class="prism-code-exec-head">
        <div class="prism-code-exec-title-group">
          <span class="prism-code-exec-icon" aria-hidden="true">
            <CodeIcon size={12} />
          </span>
          <span class="prism-code-exec-title">{activity.name || t("msg.codeExecTitle")}</span>
          {detail.language && <span class="prism-code-exec-lang">{detail.language}</span>}
          <span class={`prism-code-exec-status ${statusClass}`}>{statusLabel}</span>
        </div>
        {hasCode && (
          <div class="prism-code-exec-actions">
            <button
              type="button"
              class="prism-img-bar-btn"
              onClick={() => setShowCode((v) => !v)}
            >
              <span>{showCode ? t("msg.codeExecHideCode") : t("msg.codeExecShowCode")}</span>
            </button>
            <button
              type="button"
              class="prism-img-bar-btn"
              title={t("common.copy")}
              onClick={() => handleCopyText("code", detail.code!)}
            >
              {copiedKey === "code" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            </button>
          </div>
        )}
      </div>

      {showCode && hasCode && (
        <div class="prism-code-exec-section">
          <pre class="prism-code-exec-pre">
            <code>{detail.code}</code>
          </pre>
        </div>
      )}

      {hasStdout && (
        <div class="prism-code-exec-section">
          <div class="prism-code-exec-subbar">
            <span>{t("msg.codeExecOutput")}</span>
            <button
              type="button"
              class="prism-img-bar-btn"
              title={t("common.copy")}
              onClick={() => handleCopyText("stdout", detail.stdout!)}
            >
              {copiedKey === "stdout" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            </button>
          </div>
          <pre class="prism-code-exec-pre">{detail.stdout}</pre>
        </div>
      )}

      {hasStderr && (
        <div class="prism-code-exec-section">
          <div class="prism-code-exec-subbar is-error">
            <span>{t("msg.codeExecError")}</span>
            <button
              type="button"
              class="prism-img-bar-btn"
              title={t("common.copy")}
              onClick={() => handleCopyText("stderr", detail.stderr!)}
            >
              {copiedKey === "stderr" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            </button>
          </div>
          <pre class="prism-code-exec-pre is-stderr">{detail.stderr}</pre>
        </div>
      )}
    </div>
  );
});

export const ChatFileCard = memo(function ChatFileCard({
  nodeId,
  file,
  onCopy,
  onDownloadFile,
  onSaveFileToZotero,
}: {
  nodeId: string;
  file: DisplayFileItem;
  onCopy: (text: string) => void;
  onDownloadFile?: MessageBubbleProps["onDownloadFile"];
  onSaveFileToZotero?: MessageBubbleProps["onSaveFileToZotero"];
}): JSX.Element {
  const { t } = useI18n();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [copiedFile, setCopiedFile] = useState(false);

  const canDecodeTextPreview = Boolean(
    file.kind === "text" &&
      file.dataUrl &&
      file.dataUrl.startsWith("data:") &&
      file.dataUrl.length <= 480_000,
  );
  const canPreview = Boolean(
    (file.textContent !== undefined && file.textContent.length > 0) || canDecodeTextPreview,
  );
  const previewText = useMemo(() => {
    if (file.textContent !== undefined) return file.textContent;
    if (!previewOpen || !canDecodeTextPreview) return undefined;
    return decodeTextFromDataUrl(file.dataUrl);
  }, [file.textContent, file.dataUrl, previewOpen, canDecodeTextPreview]);

  const resolveTextForAction = (): string | undefined => {
    if (file.textContent !== undefined) return file.textContent;
    if (previewText !== undefined) return previewText;
    if (canDecodeTextPreview) return decodeTextFromDataUrl(file.dataUrl);
    return undefined;
  };

  const canSave = Boolean(file.dataUrl || file.textContent !== undefined || file.assetId);
  const badge = getFileBadgeInfo(file.name, file.mimeType, file.kind);
  const sizeLabel = formatFileByteSize(file.byteSize);
  const modelLabel = file.model
    ? file.provider
      ? `${file.provider} · ${file.model}`
      : file.model
    : "";

  const handleSave = () => {
    if (!canSave) return;
    const resolvedText = resolveTextForAction();
    if (onDownloadFile) {
      onDownloadFile({
        assetId: file.assetId,
        filename: file.name,
        mimeType: file.mimeType,
        dataUrl: file.dataUrl,
        textContent: resolvedText,
      });
      return;
    }
    const href =
      file.dataUrl ||
      (resolvedText !== undefined
        ? `data:${file.mimeType || "text/plain"};charset=utf-8,${encodeURIComponent(resolvedText)}`
        : "");
    if (!href) return;
    const a = document.createElement("a");
    a.href = href;
    a.download = file.name || "prism-output.txt";
    a.click();
  };

  const canSaveToZotero = Boolean(canSave && file.source === "assistant" && onSaveFileToZotero);
  const showFooterBar = Boolean(modelLabel || canSaveToZotero);
  const subParts = [sizeLabel, file.mimeType && !sizeLabel ? file.mimeType : ""].filter(Boolean);

  return (
    <div class={`prism-file-card ${showFooterBar ? "has-footer" : ""}`}>
      <div class="prism-file-card-head">
        <span class={`prism-file-ext-badge tone-${badge.tone}`} aria-hidden="true">
          {badge.label}
        </span>
        <div class="prism-file-card-meta">
          <span class="prism-file-card-name" title={file.name}>
            {file.name}
          </span>
          {subParts.length > 0 && (
            <div class="prism-file-card-sub">
              <span>{subParts.join(" · ")}</span>
            </div>
          )}
        </div>
        {(canPreview || (!showFooterBar && canSave)) && (
          <div class="prism-file-card-actions">
            {canPreview && (
              <button
                type="button"
                class={`prism-img-bar-btn ${previewOpen ? "is-active" : ""}`}
                title={previewOpen ? t("msg.hideFilePreview") : t("msg.previewFile")}
                onClick={() => setPreviewOpen((v) => !v)}
              >
                <EyeIcon size={11} />
                <span>{previewOpen ? t("msg.hideFilePreview") : t("msg.previewFile")}</span>
              </button>
            )}
            {canPreview && (
              <button
                type="button"
                class="prism-img-bar-btn"
                title={t("msg.copyFileContent")}
                onClick={() => {
                  const text = resolveTextForAction();
                  if (!text) return;
                  onCopy(text);
                  setCopiedFile(true);
                  setTimeout(() => setCopiedFile(false), 1400);
                }}
              >
                {copiedFile ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
              </button>
            )}
            {!showFooterBar && canSave && (
              <button
                type="button"
                class="prism-img-bar-btn"
                title={t("msg.downloadFile")}
                onClick={handleSave}
              >
                <DownloadIcon size={11} />
                <span>{t("common.save")}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {previewOpen && previewText && previewText.length > 0 && (
        <div class="prism-file-preview-wrap">
          <pre class="prism-file-preview-pre">
            {previewText.length > 24_000
              ? `${previewText.slice(0, 24_000)}\n…`
              : previewText}
          </pre>
        </div>
      )}

      {showFooterBar && (
        <div class="prism-output-image-bar prism-file-card-bar">
          {modelLabel ? (
            <span class="prism-output-image-model" title={modelLabel}>
              <SparklesIcon size={11} />
              <span>{t("msg.generatedWithModel", { model: modelLabel })}</span>
            </span>
          ) : (
            <span class="prism-output-image-spacer" />
          )}
          <div class="prism-output-image-actions">
            {canSaveToZotero && onSaveFileToZotero && (
              <button
                type="button"
                class="prism-img-bar-btn"
                title={t("msg.saveFileToZoteroTooltip")}
                onClick={() =>
                  onSaveFileToZotero({
                    nodeId,
                    assetId: file.assetId,
                    filename: file.name,
                    mimeType: file.mimeType,
                    byteSize: file.byteSize,
                    dataUrl: file.dataUrl,
                    textContent: resolveTextForAction(),
                  })
                }
              >
                <FolderIcon size={11} />
                <span>{t("msg.saveFileToZotero")}</span>
              </button>
            )}
            {canSave && (
              <button
                type="button"
                class="prism-img-bar-btn"
                title={t("msg.downloadFile")}
                onClick={handleSave}
              >
                <DownloadIcon size={11} />
                <span>{t("common.save")}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

function MessageBubbleImpl({
  node,
  siblingInfo,
  mediaDataUrls,
  isStreaming = false,
  isReasoningStreaming = false,
  streamStatusPhase = null,
  initialReasoningElapsedMs,
  disabledActions = false,
  showCostEstimates = true,
  onCopy,
  onOpenUrl,
  onOpenImage,
  onSaveImageToNote,
  onDownloadImage,
  onDownloadFile,
  onSaveFileToZotero,
  onSwitchBranch,
  onEditUserMessage,
  mentionCandidates = [],
  mentionLoading = false,
  onSearchMentions,
  slashCommands = [],
  onRegenerate,
  onOpenSettings,
  onCompactContext,
  onSwitchToLocalProvider,
  onJumpToCitation,
  onOpenImportedPaper,
  onApproveProposal,
  onRejectProposal,
  onUndoProposal,
  onSubmitClarification,
  hasActivePaper = false,
  onSaveReplyAsNote,
  onExportReplyDocx,
  onExportReplyMarkdown,
  onCopyAcademicFormat,
  radarProgress = null,
  radarDraftingKind = null,
  radarDraftError = null,
  onDraftContradictionParagraph,
  onExportContradictionRadar,
  onCreateSlidesFromRadar,
  onSendRadarToCanvas,
  onCancelContradictionRadar,
  mcpOAuthPendingIds,
  onReconnectMcpOAuth,
  onCancelMcpOAuth,
  onTogglePinNode,
  onOpenSideQuestionThread,
  onDeleteSideQuestionThread,
  onSaveNodeToMemory,
  onSaveRadarToMemory,
  onSaveResearchGapsToMemory,
  onSaveMathAuditToMemory,
  onJumpToNode,
  xrayProgress = null,
  xrayPrivacyBlocked = null,
  onCancelXRay,
  onRetryXRayWithLocalProvider,
  onExpandXRay,
  onSendXRayToCanvas,
  onSimulateXRayInPython,
  onLaunchToyReproFromXRay,
  onLaunchCodeBridgeFromXRay,
  onLaunchReadingPathFromXRay,
  mathAuditProgress = null,
  mathAuditPrivacyBlocked = null,
  onCancelMathAudit,
  onRetryMathAuditWithLocalProvider,
  onExportMathAudit,
  onLaunchToyReproFromAudit,
  onLaunchCodeBridgeFromAudit,
  toyReproProgress = null,
  toyReproPrivacyBlocked = null,
  toyReproSavingToZotero = false,
  onCancelToyRepro,
  onRetryToyReproWithLocalProvider,
  onExportToyRepro,
  onSaveToyReproToZotero,
  codeBridgeProgress = null,
  codeBridgePrivacyBlocked = null,
  onCancelCodeBridge,
  onRetryCodeBridgeWithLocal,
  onExportCodeBridge,
  onAskCodeBridgeFollowUp,
  onLaunchToyReproFromCodeBridge,
  onRunAlternateCodeBridgeRepo,
  deepResearchProgress = null,
  deepResearchPrivacyBlocked = null,
  deepResearchImportPending = false,
  onCancelDeepResearch,
  onRetryDeepResearchWithLocal,
  onDeepResearchProposeImport,
  onDeepResearchExport,
  onDeepResearchSendToCanvas,
  paperDiffProgress = null,
  paperDiffPrivacyBlocked = null,
  onCancelPaperDiff,
  onRetryPaperDiffWithLocal,
  onSwapPaperDiff,
  onSendPaperDiffToCanvas,
  onAskPaperDiffFollowUp,
  researchGapsProgress = null,
  researchGapsPrivacyBlocked = null,
  researchGapsDrafting = false,
  researchGapsDraftError = null,
  onCancelResearchGaps,
  onRetryResearchGapsWithLocal,
  onDraftResearchGapsProposal,
  onExportResearchGaps,
  onSendResearchGapsToCanvas,
  onAskResearchGapsFollowUp,
  onLaunchResearchGapsFromRadar,
  preprintUpgradeProgress = null,
  preprintUpgradeProposing = false,
  preprintUpgradeProposeError = null,
  onCancelPreprintUpgrade,
  onProposePreprintUpgrades,
  readingQueueProgress = null,
  readingQueueBriefGeneratingByKey,
  readingQueueBriefErrorByKey,
  onCancelReadingQueue,
  onGenerateReadingQueueBrief,
  onStartGuidedSkimFromQueue,
  guidedReadProgress = null,
  guidedReadPrivacyBlocked = null,
  guidedReadProposingHighlights = false,
  guidedReadProposeError = null,
  onCancelGuidedRead,
  onRetryGuidedReadWithLocal,
  onProposeGuidedReadHighlights,
  readingPathProgress = null,
  readingPathPrivacyBlocked = null,
  readingPathProposingImport = false,
  readingPathProposeImportError = null,
  readingPathBriefLoadingByKey,
  readingPathBriefErrorByKey,
  onCancelReadingPath,
  onRetryReadingPathWithLocal,
  onProposeReadingPathImport,
  onOpenReadingPathBrief,
  onSendReadingPathToCanvas,
}: MessageBubbleProps): JSX.Element {
  const { t, locale } = useI18n();
  const content = getNodeMarkdownText(node);
  const [copied, setCopied] = useState(false);
  const [localCodeDraft, setLocalCodeDraft] = useState("");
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
  const [drElapsedSec, setDrElapsedSec] = useState(0);
  useEffect(() => {
    if (!deepResearchProgress) {
      setDrElapsedSec(0);
      return;
    }
    const base = deepResearchProgress.startedAt ?? Date.now();
    const tick = () => setDrElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [deepResearchProgress?.requestId, deepResearchProgress?.startedAt]);
  const [isEditing, setIsEditing] = useState(false);
  const [editInitialText, setEditInitialText] = useState(content);
  const [editHasText, setEditHasText] = useState(content.trim().length > 0);
  const editComposerRef = useRef<ComposerFocusHandle | null>(null);
  const [editImages, setEditImages] = useState<DraftMediaAttachment[]>([]);
  const [editMentions, setEditMentions] = useState<AttachedMentionContext[]>([]);
  const [editCommands, setEditCommands] = useState<AttachedSlashCommand[]>([]);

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
    onCopy(formatMarkdownToPlainText(content));
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
    closeMoreMenu();
  };

  const handleStartEdit = () => {
    setEditInitialText(content);
    setEditHasText(content.trim().length > 0);
    setEditImages([]);
    setEditMentions(node.attachedMentions ? [...node.attachedMentions] : []);
    setEditCommands(node.attachedCommands ? [...node.attachedCommands] : []);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditImages([]);
    setEditMentions([]);
    setEditCommands([]);
  };

  const handleSelectEditMention = (candidate: MentionCandidate) => {
    if (candidate.kind === "clipboard" && !candidate.textContent?.trim()) {
      return;
    }
    setEditMentions((prev) =>
      prev.some((m) => m.id === candidate.id) ? prev : [...prev, candidate],
    );
  };

  const handleSelectEditSlashCommand = (cmd: SlashCommandCandidate) => {
    if (cmd.kind !== "skill" && cmd.kind !== "mcp" && cmd.kind !== "tool") return;
    setEditCommands((prev) =>
      prev.some((c) => c.id === cmd.id)
        ? prev
        : [
            ...prev,
            {
              id: cmd.id,
              kind: cmd.kind,
              trigger: cmd.trigger,
              label: cmd.label,
              badge: cmd.badge,
              skillId: cmd.skillId,
              toolName: cmd.toolName,
              serverId: cmd.serverId,
              serverName: cmd.serverName,
            },
          ],
    );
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

  // Legacy fallback for older saved images that lacked `part.model`:
  // 1) Check if this turn recorded a `generate_image` tool call with an explicit target summary (`Provider · model`).
  // 2) Only fall back to `node.model` when `node.model` itself is an image-generation model (never blame Claude/DeepSeek!).
  const legacyImageGenSummary = node.toolActivities
    ?.find((act) => act.name === "generate_image" && typeof act.summary === "string" && act.summary.trim().length > 0)
    ?.summary?.trim();
  const parseToolSummaryAttribution = (
    summary?: string,
  ): { provider?: string; model?: string } => {
    if (!summary) return {};
    const sep = summary.indexOf("·");
    if (sep >= 0) {
      const provider = summary.slice(0, sep).trim();
      const model = summary.slice(sep + 1).trim();
      return {
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
      };
    }
    return { model: summary };
  };
  const fallbackImageAttribution = (() => {
    if (node.role !== "assistant") return {};
    if (legacyImageGenSummary) {
      return parseToolSummaryAttribution(legacyImageGenSummary);
    }
    if (node.model && isDedicatedImageGenerationModel(node.model)) {
      return { model: node.model };
    }
    return {};
  })();

  const displayImageUrls: Array<{
    src: string;
    alt: string;
    model?: string;
    provider?: string;
  }> = [];
  const displayAudioUrls: Array<{ src: string; label: string; transcript?: string }> = [];
  const displayFiles: DisplayFileItem[] = [];
  const seenFileAssetIds = new Set<string>();
  if (node.ephemeralImages) {
    node.ephemeralImages.forEach((img, idx) => {
      displayImageUrls.push({
        src: `data:${img.mimeType};base64,${img.dataBase64}`,
        alt: img.caption?.trim() || `Generated output ${idx + 1}`,
        model: img.model ?? fallbackImageAttribution.model,
        provider: img.provider ?? (img.model ? undefined : fallbackImageAttribution.provider),
      });
    });
  }
  if (node.ephemeralFiles) {
    node.ephemeralFiles.forEach((file, idx) => {
      if (file.assetId) seenFileAssetIds.add(file.assetId);
      displayFiles.push({
        key: file.assetId ?? `ephem-file-${idx}-${file.name}`,
        assetId: file.assetId,
        name: file.name,
        mimeType: file.mimeType,
        kind: file.kind,
        byteSize: file.byteSize,
        dataUrl: file.dataBase64 ? `data:${file.mimeType};base64,${file.dataBase64}` : undefined,
        textContent: file.textContent,
        model: file.model,
        provider: file.provider,
        source: node.role === "assistant" ? "assistant" : "user",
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
            model: part.model ?? fallbackImageAttribution.model,
            provider: part.provider ?? (part.model ? undefined : fallbackImageAttribution.provider),
          });
        }
      }
    } else if (part.type === "file_ref") {
      if (seenFileAssetIds.has(part.assetId)) continue;
      seenFileAssetIds.add(part.assetId);
      displayFiles.push({
        key: part.assetId,
        assetId: part.assetId,
        name: part.name,
        mimeType: part.mimeType,
        kind: part.kind,
        byteSize: part.byteSize,
        dataUrl: mediaDataUrls?.[part.assetId],
        textContent: part.textContent,
        model: part.model,
        provider: part.provider,
        source: part.source ?? (node.role === "assistant" ? "assistant" : "user"),
      });
    }
  }

  const codeExecutionActivities = (node.toolActivities ?? []).filter((act) =>
    Boolean(
      act.codeExecution &&
        (act.codeExecution.code?.trim() ||
          act.codeExecution.stdout?.trim() ||
          act.codeExecution.stderr?.trim()),
    ),
  );

  const canConfirmEdit =
    editHasText ||
    editImages.length > 0 ||
    displayImageUrls.length > 0 ||
    displayFiles.length > 0 ||
    editCommands.length > 0;

  const handleConfirmEdit = () => {
    const trimmed = (editComposerRef.current?.getMarkdown() ?? editInitialText).trim();
    const canSubmit =
      trimmed.length > 0 ||
      editImages.length > 0 ||
      displayImageUrls.length > 0 ||
      displayFiles.length > 0 ||
      editCommands.length > 0;
    if (!canSubmit) {
      return;
    }
    const added = editImages;
    const nextMentions = editMentions;
    const nextCommands = editCommands;
    setIsEditing(false);
    setEditImages([]);
    setEditMentions([]);
    setEditCommands([]);
    onEditUserMessage?.(node.id, trimmed, added.length > 0 ? added : undefined, {
      attachedMentions: nextMentions,
      attachedCommands: nextCommands,
    });
  };

  if (node.role === "user") {
    const hasCommands = Boolean(node.attachedCommands && node.attachedCommands.length > 0);
    const hasMentions = Boolean(node.attachedMentions && node.attachedMentions.length > 0);
    const isIsolatedNode = Boolean(node.isolated);
    const contextSource = node.contextSource;
    const contextSourceLabel = contextSource
      ? contextSource.source === "note_selection"
        ? t("contextBridge.fromNoteSelection")
        : contextSource.source === "pdf_selection"
          ? contextSource.pageNumber
            ? t("contextBridge.fromPdfSelectionPage", { page: contextSource.pageNumber })
            : t("contextBridge.fromPdfSelection")
          : contextSource.source === "selected_annotations"
            ? contextSource.count && contextSource.count > 1
              ? t("contextBridge.fromSelectedAnnotationsPlural", { count: contextSource.count })
              : t("contextBridge.fromSelectedAnnotation")
            : contextSource.source === "last_reply"
              ? t("contextBridge.fromLastReply")
              : t("contextBridge.fromClipboard")
      : null;
    const hasEditChips = editCommands.length > 0 || editMentions.length > 0;
    return (
      <article class="prism-msg prism-msg-user">
        {!isEditing && (hasCommands || hasMentions || isIsolatedNode || Boolean(contextSourceLabel)) && (
          <div class="prism-user-mentions">
            {node.attachedCommands?.map((cmd) => (
              <span
                key={cmd.id}
                class={`prism-slash-pill prism-user-command-pill kind-${cmd.kind} ${
                  cmd.autoTriggered ? "is-auto-triggered" : ""
                }`}
                style={
                  cmd.kind === "skill" && cmd.color
                    ? ({ "--prism-skill-accent": cmd.color } as Record<string, string>)
                    : undefined
                }
                title={
                  cmd.kind === "mcp"
                    ? cmd.toolName
                      ? `${cmd.serverName ? `${cmd.serverName} · ` : ""}${cmd.label} (${cmd.trigger})`
                      : `MCP Server · ${cmd.serverName ?? cmd.label} (${cmd.trigger})`
                    : `${cmd.label}${cmd.badge ? ` · ${cmd.badge}` : ""} (${cmd.trigger})`
                }
              >
                {cmd.kind === "mcp" ? (
                  <GlobeIcon size={10} />
                ) : cmd.color ? (
                  <span
                    class="prism-skill-color-dot"
                    style={{ backgroundColor: cmd.color }}
                    aria-hidden="true"
                  />
                ) : (
                  <SparklesIcon size={10} />
                )}
                <span class="prism-pill-label">
                  {cmd.kind === "mcp"
                    ? cmd.toolName
                      ? cmd.serverName
                        ? `${cmd.serverName}: ${cmd.label}`
                        : cmd.trigger
                      : `MCP · ${cmd.serverName ?? cmd.label}`
                    : cmd.trigger}
                </span>
                {cmd.autoTriggered && (
                  <span class="prism-slash-auto-tag">{t("skills.autoAttachedPill")}</span>
                )}
              </span>
            ))}
            {isIsolatedNode && (
              <span class="prism-isolated-pill" title={t("skills.isolatedToggle")}>
                {t("skills.isolatedBadge")}
              </span>
            )}
            {contextSourceLabel && contextSource && (
              <span
                class={`prism-context-source-pill source-${contextSource.source}`}
                title={
                  contextSource.preview
                    ? `${contextSourceLabel}: ${contextSource.preview}`
                    : contextSourceLabel
                }
              >
                {contextSource.source === "clipboard" ? (
                  <ClipboardIcon size={10} class="prism-pill-icon" />
                ) : contextSource.source === "note_selection" ? (
                  <NoteIcon size={10} class="prism-pill-icon" />
                ) : (
                  <QuoteIcon size={10} class="prism-pill-icon" />
                )}
                <span>{contextSourceLabel}</span>
                {contextSource.secretsRedacted && (
                  <ShieldCheckIcon size={9} class="prism-pill-redacted-icon" />
                )}
              </span>
            )}
            {node.attachedMentions?.map((mention) => (
              <span
                key={mention.id}
                class={`prism-context-pill prism-user-mention-pill kind-${mention.kind} ${
                  mention.secretsRedacted ? "is-redacted" : ""
                }`}
                title={mention.subtitle ? `${mention.label} — ${mention.subtitle}` : mention.label}
              >
                {mention.kind === "clipboard" ? (
                  <ClipboardIcon size={11} class="prism-pill-icon" />
                ) : mention.kind === "collection" ? (
                  <FolderIcon size={11} class="prism-pill-icon" />
                ) : mention.kind === "tag" ? (
                  <TagIcon size={11} class="prism-pill-icon" />
                ) : mention.kind === "note" ? (
                  <NoteIcon size={11} class="prism-pill-icon" />
                ) : mention.kind === "snapshot" ? (
                  <GlobeIcon size={11} class="prism-pill-icon" />
                ) : (
                  <FileTextIcon size={11} class="prism-pill-icon" />
                )}
                <span class="prism-user-mention-at" aria-hidden="true">
                  @
                </span>
                <span class="prism-pill-label">{mention.label}</span>
                {mention.secretsRedacted && (
                  <ShieldCheckIcon size={9} class="prism-pill-redacted-icon" />
                )}
              </span>
            ))}
          </div>
        )}

        {node.attachedQuotes && node.attachedQuotes.length > 0 && (
          <div class="prism-user-quotes">
            {node.attachedQuotes.map((quote, idx) => {
              const isAssistantQuote = Boolean(
                quote.sourceKind === "assistant" || quote.sourceNodeId,
              );
              const isAnnotationQuote = quote.sourceKind === "annotation" || Boolean(quote.annotationKey);
              const canJumpNode = Boolean(quote.sourceNodeId && onJumpToNode);
              const canJumpPdf = Boolean(!isAssistantQuote && quote.pageNumber && quote.pageNumber > 0);
              return (
                <div
                  key={idx}
                  class={`prism-user-quote ${isAssistantQuote ? "is-assistant-quote" : ""} ${
                    isAnnotationQuote ? "is-annotation-quote" : ""
                  } ${canJumpNode ? "is-clickable" : ""}`}
                  title={canJumpNode ? t("selectionPopover.jumpToQuotedReply") : undefined}
                  onClick={
                    canJumpNode && quote.sourceNodeId
                      ? () => onJumpToNode?.(quote.sourceNodeId!)
                      : undefined
                  }
                >
                  {quote.annotationColor ? (
                    <span
                      class="prism-ann-color-dot prism-quote-color-dot"
                      style={{ backgroundColor: quote.annotationColor }}
                      aria-hidden="true"
                    />
                  ) : (
                    <QuoteIcon size={12} class="prism-quote-icon" />
                  )}
                  <span class="prism-quote-text">
                    {isAssistantQuote ? (
                      <span class="prism-quote-source-tag">
                        {t("selectionPopover.quotedReplyTag")}
                      </span>
                    ) : canJumpPdf && quote.pageNumber ? (
                      <button
                        type="button"
                        class="prism-quote-page-jump"
                        title={t("contextBridge.jumpToPdfPage", { page: quote.pageNumber })}
                        onClick={(e) => {
                          e.stopPropagation();
                          // Strip appended `[Note: ...]` comment suffix so PDF text-layer matching
                          // lands an exact verbatim flash highlight on the underlying passage.
                          const verbatimQuote = quote.text
                            .replace(/\n\[Note:[\s\S]*\]$/i, "")
                            .replace(/\n\s*Comment:[\s\S]*$/i, "")
                            .trim();
                          onJumpToCitation({
                            id: `quote-${idx + 1}`,
                            itemKey: quote.itemKey ?? "",
                            pageNumber: quote.pageNumber!,
                            pageIndex: Math.max(0, quote.pageNumber! - 1),
                            authorYear: "",
                            quoteSnippet: (verbatimQuote || quote.text).slice(0, 180),
                          });
                        }}
                      >
                        [p. {quote.pageNumber}]
                      </button>
                    ) : null}
                    {quote.text}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {isEditing ? (
          <div class="prism-inline-edit-box">
            {hasEditChips && (
              <div class="prism-inline-edit-chips">
                {editCommands.map((cmd) => (
                  <span
                    key={cmd.id}
                    class={`prism-slash-pill kind-${cmd.kind}`}
                    title={
                      cmd.kind === "mcp"
                        ? cmd.toolName
                          ? `${cmd.serverName ? `${cmd.serverName} · ` : ""}${cmd.label} (${cmd.trigger})`
                          : `MCP Server · ${cmd.serverName ?? cmd.label} (${cmd.trigger})`
                        : `${cmd.label}${cmd.badge ? ` · ${cmd.badge}` : ""} (${cmd.trigger})`
                    }
                  >
                    {cmd.kind === "mcp" ? <GlobeIcon size={10} /> : <SparklesIcon size={10} />}
                    <span class="prism-pill-label">
                      {cmd.kind === "mcp"
                        ? cmd.toolName
                          ? cmd.serverName
                            ? `${cmd.serverName}: ${cmd.label}`
                            : cmd.trigger
                          : `MCP · ${cmd.serverName ?? cmd.label}`
                        : cmd.trigger}
                    </span>
                    <button
                      type="button"
                      class="prism-pill-remove"
                      title={t("composer.removeItem", { name: cmd.trigger })}
                      onClick={() =>
                        setEditCommands((prev) => prev.filter((c) => c.id !== cmd.id))
                      }
                    >
                      <CloseIcon size={9} />
                    </button>
                  </span>
                ))}
                {editMentions.map((mention) => (
                  <span
                    key={mention.id}
                    class={`prism-context-pill prism-user-mention-pill kind-${mention.kind}`}
                    title={
                      mention.subtitle ? `${mention.label} — ${mention.subtitle}` : mention.label
                    }
                  >
                    {mention.kind === "clipboard" ? (
                      <ClipboardIcon size={11} class="prism-pill-icon" />
                    ) : mention.kind === "collection" ? (
                      <FolderIcon size={11} class="prism-pill-icon" />
                    ) : mention.kind === "tag" ? (
                      <TagIcon size={11} class="prism-pill-icon" />
                    ) : mention.kind === "note" ? (
                      <NoteIcon size={11} class="prism-pill-icon" />
                    ) : mention.kind === "snapshot" ? (
                      <GlobeIcon size={11} class="prism-pill-icon" />
                    ) : (
                      <FileTextIcon size={11} class="prism-pill-icon" />
                    )}
                    <span class="prism-user-mention-at" aria-hidden="true">
                      @
                    </span>
                    <span class="prism-pill-label">{mention.label}</span>
                    <button
                      type="button"
                      class="prism-pill-remove"
                      title={t("composer.removeItem", { name: `@${mention.label}` })}
                      onClick={() =>
                        setEditMentions((prev) => prev.filter((m) => m.id !== mention.id))
                      }
                    >
                      <CloseIcon size={9} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <MarkdownComposer
              initialValue={editInitialText}
              placeholder={t("composer.editPlaceholder")}
              images={editImages}
              maxHeightPx={180}
              resizable
              resizeDirection="bottom"
              pickerPlacement="auto"
              autoFocus
              focusHandleRef={editComposerRef}
              mentionCandidates={mentionCandidates}
              mentionLoading={mentionLoading}
              onSearchMentions={onSearchMentions}
              onSelectMention={handleSelectEditMention}
              slashCommands={slashCommands}
              onSelectSlashCommand={handleSelectEditSlashCommand}
              onHasContentChange={setEditHasText}
              onSubmit={handleConfirmEdit}
              onEscape={handleCancelEdit}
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
                  onClick={handleCancelEdit}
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
            {displayImageUrls.length > 0 && !node.toyRepro && (
              <div class="prism-output-images is-user-media">
                {displayImageUrls.map((img, idx) => (
                  <img
                    key={idx}
                    class="prism-output-image"
                    src={img.src}
                    alt={img.alt}
                    title={t("composer.zoomImage", { name: img.alt })}
                    onClick={(e) =>
                      onOpenImage?.(img.src, img.alt, {
                        sourceElement: e.currentTarget,
                      })
                    }
                  />
                ))}
              </div>
            )}
            {displayFiles.length > 0 && (
              <div class="prism-output-files is-user-files">
                {displayFiles.map((file) => (
                  <ChatFileCard
                    key={file.key}
                    nodeId={node.id}
                    file={file}
                    onCopy={onCopy}
                    onDownloadFile={onDownloadFile}
                  />
                ))}
              </div>
            )}
            <div class="prism-user-actions">
              <BranchSwitcher
                siblingInfo={siblingInfo}
                disabled={disabledActions}
                onSwitch={(delta) => onSwitchBranch(node.id, delta)}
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

  const hasToolActivities = Boolean(node.toolActivities && node.toolActivities.length > 0);
  const oauthReconnectTargets = useMemo<McpOAuthReconnectInfo[]>(() => {
    const out: McpOAuthReconnectInfo[] = [];
    const seen = new Set<string>();
    for (const act of node.toolActivities ?? []) {
      const info = act.oauthReconnect;
      if (info && info.serverId && !seen.has(info.serverId)) {
        seen.add(info.serverId);
        out.push(info);
      }
    }
    for (const prop of node.proposals ?? []) {
      const info = prop.mcpToolCall?.oauthReconnect;
      if (info && info.serverId && !seen.has(info.serverId)) {
        seen.add(info.serverId);
        out.push(info);
      }
    }
    return out;
  }, [node.toolActivities, node.proposals]);
  const hasActivePhase = isStreaming && Boolean(streamStatusPhase);
  const isThinkingActive = isStreaming && isReasoningStreaming;
  const hasThinkingDisclosure =
    isThinkingActive ||
    hasActivePhase ||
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
            streamStatusPhase={streamStatusPhase}
            hasPendingClarification={Boolean(node.clarifications?.some((c) => c.status === "pending"))}
            hasPendingApproval={Boolean(node.proposals?.some((p) => p.status === "pending"))}
            onCopy={onCopy}
            onOpenUrl={onOpenUrl}
            onOpenImage={onOpenImage}
            onJumpToCitation={onJumpToCitation}
          />
        )}

        {codeExecutionActivities.length > 0 && (
          <div class="prism-code-exec-stack">
            {codeExecutionActivities.map((act) => (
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
                        {t("mcp.oauthCancelBtn")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        class="prism-btn-mini prism-btn-inline-icon is-oauth-primary"
                        disabled={isPending}
                        onClick={() => onReconnectMcpOAuth(target.serverId, node.id)}
                      >
                        <ExternalWindowIcon size={11} />
                        <span>
                          {t("mcp.chatReconnectBtn", { server: target.serverName })}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {node.parts.some((p) => p.type === "preprint_upgrade_card") ? (
          <div class="prism-lh-parts-stack">
            {node.parts
              .filter(
                (p): p is Extract<ChatNode["parts"][number], { type: "preprint_upgrade_card" }> =>
                  p.type === "preprint_upgrade_card",
              )
              .map((part) => (
                <PreprintUpgradeCard
                  key={part.payload.id}
                  payload={part.payload}
                  proposing={preprintUpgradeProposing}
                  proposeError={preprintUpgradeProposeError}
                  hasStagedProposal={Boolean(
                    node.proposals?.some(
                      (p) => p.kind === "update_metadata" && p.status === "pending",
                    ),
                  )}
                  onProposeUpgrades={
                    onProposePreprintUpgrades
                      ? (libId, selected) => onProposePreprintUpgrades(node.id, libId, selected)
                      : undefined
                  }
                  onOpenPaper={onOpenImportedPaper}
                  onJumpToCitation={onJumpToCitation}
                  onOpenUrl={onOpenUrl}
                  onCopyText={onCopy}
                />
              ))}
          </div>
        ) : preprintUpgradeProgress ? (
          <LabProgressCard
            kind="preprint"
            title={
              preprintUpgradeProgress.phase === "resolving"
                ? t("hygiene.preprintProgressResolving")
                : preprintUpgradeProgress.phase === "privacy_filter"
                  ? t("hygiene.preprintProgressPrivacy")
                  : preprintUpgradeProgress.phase === "querying"
                    ? t("hygiene.preprintProgressQuerying", {
                        done: preprintUpgradeProgress.completed ?? 0,
                        total: preprintUpgradeProgress.total ?? 0,
                      })
                    : t("hygiene.preprintProgressVerifying")
            }
            detail={preprintUpgradeProgress.detail}
            steps={[
              { key: "resolving", label: t("hygiene.stepResolve") },
              { key: "privacy_filter", label: t("hygiene.stepPrivacy") },
              { key: "querying", label: t("hygiene.stepRegistries") },
              { key: "verifying", label: t("hygiene.stepVerifyDup") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "privacy_filter", "querying", "verifying"].indexOf(
                preprintUpgradeProgress.phase,
              ),
            )}
            onCancel={
              onCancelPreprintUpgrade
                ? () => onCancelPreprintUpgrade(preprintUpgradeProgress.requestId, node.id)
                : undefined
            }
          />
        ) : node.parts.some((p) => p.type === "reading_queue_card") ? (
          <div class="prism-lh-parts-stack">
            {node.parts
              .filter(
                (p): p is Extract<ChatNode["parts"][number], { type: "reading_queue_card" }> =>
                  p.type === "reading_queue_card",
              )
              .map((part) => (
                <ReadingQueueCard
                  key={part.payload.id}
                  payload={part.payload}
                  generatingBriefKeys={readingQueueBriefGeneratingByKey}
                  briefErrorsByKey={readingQueueBriefErrorByKey}
                  onOpenPaper={onOpenImportedPaper}
                  onOpenInReader={onJumpToCitation}
                  onGenerateBrief={
                    onGenerateReadingQueueBrief
                      ? (item) => onGenerateReadingQueueBrief(node.id, item)
                      : undefined
                  }
                  onStartGuidedSkim={onStartGuidedSkimFromQueue}
                  onCopyText={onCopy}
                />
              ))}
          </div>
        ) : readingQueueProgress ? (
          <LabProgressCard
            kind="queue"
            title={
              readingQueueProgress.phase === "resolving"
                ? t("hygiene.queueProgressResolving")
                : readingQueueProgress.phase === "scoring_local"
                  ? t("hygiene.queueProgressCentroid")
                  : readingQueueProgress.phase === "reading_times"
                    ? t("hygiene.queueProgressReadingTime", {
                        done: readingQueueProgress.completed ?? 0,
                        total: readingQueueProgress.total ?? 0,
                      })
                    : t("hygiene.queueProgressVelocity")
            }
            detail={readingQueueProgress.detail}
            steps={[
              { key: "resolving", label: t("hygiene.stepResolve") },
              { key: "scoring_local", label: t("hygiene.stepCentroid") },
              { key: "reading_times", label: t("hygiene.stepReadTime") },
              { key: "enriching", label: t("hygiene.stepVelocity") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "scoring_local", "reading_times", "enriching"].indexOf(
                readingQueueProgress.phase,
              ),
            )}
            onCancel={
              onCancelReadingQueue
                ? () => onCancelReadingQueue(readingQueueProgress.requestId, node.id)
                : undefined
            }
          />
        ) : node.parts.some((p) => p.type === "reading_path_card") ? (
          <div class="prism-rp-parts-stack">
            {node.parts
              .filter(
                (p): p is Extract<ChatNode["parts"][number], { type: "reading_path_card" }> =>
                  p.type === "reading_path_card",
              )
              .map((part) => (
                <ReadingPathCard
                  key={part.payload.id}
                  payload={part.payload}
                  proposals={node.proposals}
                  proposingImport={readingPathProposingImport}
                  proposeImportError={readingPathProposeImportError}
                  loadingBriefItemKeys={readingPathBriefLoadingByKey}
                  briefErrorsByItemKey={readingPathBriefErrorByKey}
                  onOpenPaper={onOpenImportedPaper}
                  onJumpToCitation={onJumpToCitation}
                  onOpenPrismBrief={
                    onOpenReadingPathBrief
                      ? (itemKey, libId) => onOpenReadingPathBrief(node.id, itemKey, libId)
                      : undefined
                  }
                  onProposeImport={
                    onProposeReadingPathImport
                      ? (steps) =>
                          onProposeReadingPathImport(node.id, part.payload.targetLibraryID, steps)
                      : undefined
                  }
                  onSendToCanvas={onSendReadingPathToCanvas}
                  onOpenUrl={onOpenUrl}
                />
              ))}
          </div>
        ) : readingPathProgress ? (
          <LabProgressCard
            kind="readingpath"
            title={
              readingPathProgress.phase === "resolving"
                ? t("readingPath.progressResolving")
                : readingPathProgress.phase === "extracting"
                  ? t("readingPath.progressExtracting")
                  : readingPathProgress.phase === "enriching"
                    ? t("readingPath.progressEnriching")
                    : t("readingPath.progressBuilding")
            }
            detail={readingPathProgress.detail}
            steps={[
              { key: "resolving", label: t("readingPath.stepPrivacy") },
              { key: "extracting", label: t("readingPath.stepExtractRefs") },
              { key: "enriching", label: t("readingPath.stepMatchLibrary") },
              { key: "building", label: t("readingPath.stepOrderLadder") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "extracting", "enriching", "building"].indexOf(
                readingPathProgress.phase,
              ),
            )}
            onCancel={
              onCancelReadingPath
                ? () => onCancelReadingPath(readingPathProgress.requestId, node.id)
                : undefined
            }
          />
        ) : readingPathPrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("readingPath.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {t("readingPath.privacyBlockedDesc", {
                paper: readingPathPrivacyBlocked.paperTitle,
                labels: readingPathPrivacyBlocked.matchedLabels.join(", ") || "Local-Only",
              })}
            </p>
            {readingPathPrivacyBlocked.localProviders.length > 0 ? (
              <div class="prism-lab-privacy-actions">
                {readingPathPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryReadingPathWithLocal?.(node.id, lp.id, lp.model)}
                  >
                    <RouteIcon size={11} />
                    <span>
                      {t("readingPath.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div class="prism-lab-privacy-actions">
                {onOpenSettings && (
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : node.parts.some((p) => p.type === "guided_read_card") ? (
          <div class="prism-gr-parts-stack">
            {node.parts
              .filter(
                (p): p is Extract<ChatNode["parts"][number], { type: "guided_read_card" }> =>
                  p.type === "guided_read_card",
              )
              .map((part) => (
                <GuidedReadCard
                  key={part.payload.id}
                  payload={part.payload}
                  proposingHighlights={guidedReadProposingHighlights}
                  proposeError={guidedReadProposeError}
                  hasPendingHighlightProposal={Boolean(
                    node.proposals?.some(
                      (p) => p.kind === "create_annotations" && p.status === "pending",
                    ),
                  )}
                  hasCommittedHighlightProposal={Boolean(
                    node.proposals?.some(
                      (p) => p.kind === "create_annotations" && p.status === "committed",
                    ),
                  )}
                  onOpenPaper={onOpenImportedPaper}
                  onProposeHighlights={
                    onProposeGuidedReadHighlights
                      ? (itemKey, libId, passages) =>
                          onProposeGuidedReadHighlights(node.id, itemKey, libId, passages)
                      : undefined
                  }
                  onJumpToCitation={onJumpToCitation}
                  onCopyText={onCopy}
                />
              ))}
          </div>
        ) : guidedReadProgress ? (
          <LabProgressCard
            kind="guided"
            title={
              guidedReadProgress.phase === "resolving"
                ? t("guidedRead.progressResolving")
                : guidedReadProgress.phase === "extracting"
                  ? t("guidedRead.progressExtracting")
                  : guidedReadProgress.phase === "planning"
                    ? t("guidedRead.progressPlanning")
                    : t("guidedRead.progressVerifying")
            }
            detail={guidedReadProgress.detail}
            steps={[
              { key: "resolving", label: t("guidedRead.stepPrivacy") },
              { key: "extracting", label: t("guidedRead.stepOutline") },
              { key: "planning", label: t("guidedRead.stepRoadmap") },
              { key: "verifying", label: t("guidedRead.stepVerify4Pass") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "extracting", "planning", "verifying"].indexOf(
                guidedReadProgress.phase,
              ),
            )}
            onCancel={
              onCancelGuidedRead
                ? () => onCancelGuidedRead(guidedReadProgress.requestId, node.id)
                : undefined
            }
          />
        ) : guidedReadPrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("guidedRead.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {t("guidedRead.privacyBlockedDesc", {
                paper: guidedReadPrivacyBlocked.paperTitle,
                labels: guidedReadPrivacyBlocked.matchedLabels.join(", ") || "Local-Only",
              })}
            </p>
            {guidedReadPrivacyBlocked.localProviders.length > 0 ? (
              <div class="prism-lab-privacy-actions">
                {guidedReadPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryGuidedReadWithLocal?.(node.id, lp.id, lp.model)}
                  >
                    <CompassGapIcon size={11} />
                    <span>
                      {t("guidedRead.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div class="prism-lab-privacy-actions">
                {onOpenSettings && (
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : node.parts.some((p) => p.type === "research_gaps_card") ? (
          <div class="prism-rg-parts-stack">
            {node.parts
              .filter(
                (p): p is Extract<ChatNode["parts"][number], { type: "research_gaps_card" }> =>
                  p.type === "research_gaps_card",
              )
              .map((part) => (
                <ResearchGapsCard
                  key={part.payload.id}
                  payload={part.payload}
                  draftingProposal={researchGapsDrafting}
                  draftError={researchGapsDraftError}
                  onJumpToCitation={onJumpToCitation}
                  onOpenUrl={onOpenUrl}
                  onCopyText={onCopy}
                  onCopyAcademicFormat={
                    onCopyAcademicFormat
                      ? (format, markdown, citations, fallbackItemKeys) =>
                          onCopyAcademicFormat({ format, markdown, citations, fallbackItemKeys })
                      : undefined
                  }
                  onDraftProposal={
                    onDraftResearchGapsProposal
                      ? (pl) => onDraftResearchGapsProposal(node.id, pl)
                      : undefined
                  }
                  onExportReport={onExportResearchGaps}
                  onSendToCanvas={onSendResearchGapsToCanvas}
                  onSaveToMemory={onSaveResearchGapsToMemory}
                  onAskFollowUp={onAskResearchGapsFollowUp}
                />
              ))}
          </div>
        ) : researchGapsProgress ? (
          <LabProgressCard
            kind="gaps"
            title={
              researchGapsProgress.phase === "resolving"
                ? t("researchGaps.progressResolving")
                : researchGapsProgress.phase === "extracting"
                  ? t("researchGaps.progressExtracting", {
                      done: researchGapsProgress.completed ?? 0,
                      total: researchGapsProgress.total ?? 0,
                    })
                  : researchGapsProgress.phase === "mining"
                    ? t("researchGaps.progressMining")
                    : researchGapsProgress.phase === "verifying"
                      ? t("researchGaps.progressVerifying")
                      : t("researchGaps.progressCrossChecking")
            }
            detail={researchGapsProgress.detail}
            steps={[
              { key: "resolving", label: t("researchGaps.stepPrivacy") },
              { key: "extracting", label: t("researchGaps.stepExtract") },
              { key: "mining", label: t("researchGaps.stepMine") },
              { key: "cross_checking", label: t("researchGaps.stepCrossCheck") },
              { key: "verifying", label: t("researchGaps.stepVerify") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "extracting", "mining", "cross_checking", "verifying"].indexOf(
                researchGapsProgress.phase,
              ),
            )}
            onCancel={
              onCancelResearchGaps
                ? () => onCancelResearchGaps(researchGapsProgress.requestId, node.id)
                : undefined
            }
          />
        ) : researchGapsPrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("researchGaps.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {t("researchGaps.privacyBlockedDesc", {
                provider: `${researchGapsPrivacyBlocked.providerName} · ${researchGapsPrivacyBlocked.model}`,
              })}
            </p>
            {researchGapsPrivacyBlocked.blockedItems.length > 0 && (
              <div class="prism-pd-blocked-list">
                {researchGapsPrivacyBlocked.blockedItems.slice(0, 6).map((bi) => (
                  <div key={bi.itemKey} class="prism-pd-blocked-item">
                    <strong>{bi.title}</strong>
                    {bi.reasons.length > 0 && (
                      <span class="prism-pd-blocked-reason">{bi.reasons.join(" · ")}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {researchGapsPrivacyBlocked.localProviders.length > 0 ? (
              <div class="prism-lab-privacy-actions">
                {researchGapsPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryResearchGapsWithLocal?.(node.id, lp.id, lp.model)}
                  >
                    <CompassGapIcon size={11} />
                    <span>
                      {t("researchGaps.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div class="prism-lab-privacy-actions">
                {onOpenSettings && (
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : node.parts.some((p) => p.type === "paper_diff_card") ? (
          <div class="prism-pd-parts-stack">
            {node.parts
              .filter(
                (p): p is Extract<ChatNode["parts"][number], { type: "paper_diff_card" }> =>
                  p.type === "paper_diff_card",
              )
              .map((part) => (
                <PaperDiffCard
                  key={part.payload.id}
                  payload={part.payload}
                  onJumpToCitation={onJumpToCitation}
                  onSwapBaseTarget={onSwapPaperDiff}
                  onSendToCanvas={onSendPaperDiffToCanvas}
                  onAskFollowUp={onAskPaperDiffFollowUp}
                  onCopyText={onCopy}
                />
              ))}
          </div>
        ) : paperDiffProgress ? (
          <LabProgressCard
            kind="diff"
            title={
              paperDiffProgress.phase === "resolving"
                ? t("paperDiff.progressResolving")
                : paperDiffProgress.phase === "extracting"
                  ? t("paperDiff.progressExtracting")
                  : paperDiffProgress.phase === "verifying"
                    ? t("paperDiff.progressVerifying")
                    : t("paperDiff.progressDiffing")
            }
            detail={paperDiffProgress.detail}
            steps={[
              { key: "resolving", label: t("paperDiff.stepPrivacy") },
              { key: "extracting", label: t("paperDiff.stepExtract") },
              { key: "diffing", label: t("paperDiff.stepDiff") },
              { key: "verifying", label: t("paperDiff.stepVerify") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "extracting", "diffing", "verifying"].indexOf(paperDiffProgress.phase),
            )}
            onCancel={
              onCancelPaperDiff
                ? () => onCancelPaperDiff(paperDiffProgress.requestId, node.id)
                : undefined
            }
          />
        ) : paperDiffPrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("paperDiff.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {t("paperDiff.privacyBlockedDesc", {
                provider: `${paperDiffPrivacyBlocked.providerName} · ${paperDiffPrivacyBlocked.model}`,
              })}
            </p>
            {paperDiffPrivacyBlocked.blockedItems.length > 0 && (
              <div class="prism-pd-blocked-list">
                {paperDiffPrivacyBlocked.blockedItems.map((bi) => (
                  <div key={bi.itemKey} class="prism-pd-blocked-item">
                    <strong>{bi.title}</strong>
                    {bi.reasons.length > 0 && (
                      <span class="prism-pd-blocked-reason">{bi.reasons.join(" · ")}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {paperDiffPrivacyBlocked.localProviders.length > 0 ? (
              <div class="prism-lab-privacy-actions">
                {paperDiffPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryPaperDiffWithLocal?.(node.id, lp.id, lp.model)}
                  >
                    <GitCompareIcon size={11} />
                    <span>
                      {t("paperDiff.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div class="prism-lab-privacy-actions">
                {onOpenSettings && (
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : node.parts.some((p) => p.type === "xray_card") ? (
          <div class="prism-xray-parts-stack">
            {node.parts
              .filter((p): p is Extract<ChatNode["parts"][number], { type: "xray_card" }> => p.type === "xray_card")
              .map((part) => {
                const hydratedSrc = part.payload.imageAssetId
                  ? mediaDataUrls?.[part.payload.imageAssetId]
                  : undefined;
                return (
                  <XRayLensCard
                    key={part.payload.id}
                    payload={part.payload}
                    imageSrc={hydratedSrc}
                    onJumpToCitation={onJumpToCitation}
                    onCopyText={onCopy}
                    onExpand={onExpandXRay}
                    onSendToCanvas={onSendXRayToCanvas}
                    onSimulateInPython={onSimulateXRayInPython}
                    onLaunchToyRepro={onLaunchToyReproFromXRay}
                    onLaunchCodeBridge={onLaunchCodeBridgeFromXRay}
                    onLaunchReadingPath={onLaunchReadingPathFromXRay}
                  />
                );
              })}
          </div>
        ) : xrayProgress ? (
          <div class="prism-xray-progress-card">
            <div class="prism-xray-progress-head">
              <span class="prism-xray-icon-badge is-spinning" aria-hidden="true">
                <XRayLensIcon size={14} />
              </span>
              <div class="prism-xray-progress-text">
                <div class="prism-xray-progress-title">
                  {xrayProgress.phase === "extracting"
                    ? t("xray.progressExtracting")
                    : xrayProgress.phase === "locating"
                      ? t("xray.progressLocating")
                      : xrayProgress.phase === "verifying"
                        ? t("xray.progressVerifying")
                        : t("xray.progressAnalyzing")}
                </div>
                {xrayProgress.detail && (
                  <div class="prism-xray-progress-detail">{xrayProgress.detail}</div>
                )}
              </div>
              {onCancelXRay && (
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => onCancelXRay(xrayProgress.requestId, node.id)}
                >
                  {t("common.cancel")}
                </button>
              )}
            </div>
            <div class="prism-xray-progress-track">
              <div
                class="prism-xray-progress-fill"
                style={{
                  width: `${
                    xrayProgress.phase === "extracting"
                      ? 24
                      : xrayProgress.phase === "locating"
                        ? 48
                        : xrayProgress.phase === "analyzing"
                          ? 76
                          : 94
                  }%`,
                }}
              />
            </div>
          </div>
        ) : xrayPrivacyBlocked ? (
          <div class="prism-xray-privacy-card" role="alert">
            <div class="prism-xray-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("xray.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-xray-privacy-desc">
              {t("xray.privacyBlockedDesc", {
                provider: `${xrayPrivacyBlocked.providerName} · ${xrayPrivacyBlocked.model}`,
              })}
            </p>
            {xrayPrivacyBlocked.localProviders.length > 0 ? (
              <div class="prism-xray-privacy-actions">
                {xrayPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryXRayWithLocalProvider?.(node.id, lp.id, lp.model)}
                  >
                    <XRayLensIcon size={11} />
                    <span>
                      {t("xray.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                      {lp.supportsVision ? " (Vision)" : ""}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div class="prism-xray-privacy-actions">
                {onOpenSettings && (
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : node.mathAudit ? (
          <MathAuditCard
            report={node.mathAudit}
            onJumpToCitation={onJumpToCitation}
            onCopyText={onCopy}
            onExportReport={onExportMathAudit}
            onLaunchToyRepro={onLaunchToyReproFromAudit}
            onLaunchCodeBridge={onLaunchCodeBridgeFromAudit}
            onSaveToMemory={onSaveMathAuditToMemory}
          />
        ) : mathAuditProgress ? (
          <LabProgressCard
            kind="audit"
            title={
              mathAuditProgress.phase === "resolving"
                ? t("mathAudit.progressResolving")
                : mathAuditProgress.phase === "extracting"
                  ? t("mathAudit.progressExtracting")
                  : mathAuditProgress.phase === "verifying"
                    ? t("mathAudit.progressVerifying")
                    : mathAuditProgress.phase === "grounding"
                      ? t("mathAudit.progressGrounding")
                      : t("mathAudit.progressAuditing")
            }
            detail={mathAuditProgress.detail}
            steps={[
              { key: "resolving", label: t("mathAudit.stepPrivacy") },
              { key: "extracting", label: t("mathAudit.stepPdf") },
              { key: "auditing", label: t("mathAudit.stepAudit") },
              { key: "verifying", label: t("mathAudit.stepSandbox") },
              { key: "grounding", label: t("mathAudit.stepCite") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "extracting", "auditing", "verifying", "grounding"].indexOf(
                mathAuditProgress.phase,
              ),
            )}
            onCancel={
              onCancelMathAudit
                ? () => onCancelMathAudit(mathAuditProgress.requestId, node.id)
                : undefined
            }
          />
        ) : mathAuditPrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("mathAudit.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {t("mathAudit.privacyBlockedDesc", {
                provider: `${mathAuditPrivacyBlocked.providerName} · ${mathAuditPrivacyBlocked.model}`,
              })}
            </p>
            {mathAuditPrivacyBlocked.localProviders.length > 0 ? (
              <div class="prism-lab-privacy-actions">
                {mathAuditPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryMathAuditWithLocalProvider?.(node.id, lp.id, lp.model)}
                  >
                    <CalculatorAuditIcon size={11} />
                    <span>
                      {t("mathAudit.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div class="prism-lab-privacy-actions">
                {onOpenSettings && (
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : node.toyRepro ? (
          <ToyReproLabCard
            payload={node.toyRepro}
            plotImages={
              displayImageUrls.length > 0
                ? displayImageUrls.map((im) => ({ src: im.src, caption: im.alt }))
                : undefined
            }
            savingToZotero={toyReproSavingToZotero}
            onJumpToCitation={onJumpToCitation}
            onOpenUrl={onOpenUrl}
            onCopyText={onCopy}
            onExportNotebook={onExportToyRepro}
            onSaveToZotero={
              onSaveToyReproToZotero
                ? (payload) => onSaveToyReproToZotero(node.id, payload)
                : undefined
            }
            onInspectPlot={
              onOpenImage
                ? (src, caption) => onOpenImage(src, caption || node.toyRepro!.title)
                : undefined
            }
          />
        ) : toyReproProgress ? (
          <LabProgressCard
            kind="toy"
            title={
              toyReproProgress.phase === "resolving"
                ? t("toyRepro.progressResolving")
                : toyReproProgress.phase === "extracting"
                  ? t("toyRepro.progressExtracting")
                  : toyReproProgress.phase === "validating"
                    ? t("toyRepro.progressValidating")
                    : toyReproProgress.phase === "repairing"
                      ? t("toyRepro.progressRepairing")
                      : toyReproProgress.phase === "packaging"
                        ? t("toyRepro.progressPackaging")
                        : t("toyRepro.progressSynthesizing")
            }
            detail={toyReproProgress.detail}
            steps={[
              { key: "resolving", label: t("mathAudit.stepPrivacy") },
              { key: "extracting", label: t("mathAudit.stepPdf") },
              { key: "synthesizing", label: t("toyRepro.stepCode") },
              { key: "validating", label: t("mathAudit.stepSandbox") },
              { key: "packaging", label: t("toyRepro.stepPackage") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "extracting", "synthesizing", "validating", "packaging"].indexOf(
                toyReproProgress.phase === "repairing" ? "validating" : toyReproProgress.phase,
              ),
            )}
            onCancel={
              onCancelToyRepro
                ? () => onCancelToyRepro(toyReproProgress.requestId, node.id)
                : undefined
            }
          />
        ) : toyReproPrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("toyRepro.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {t("toyRepro.privacyBlockedDesc", {
                provider: `${toyReproPrivacyBlocked.providerName} · ${toyReproPrivacyBlocked.model}`,
              })}
            </p>
            {toyReproPrivacyBlocked.localProviders.length > 0 ? (
              <div class="prism-lab-privacy-actions">
                {toyReproPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryToyReproWithLocalProvider?.(node.id, lp.id, lp.model)}
                  >
                    <FlaskNotebookIcon size={11} />
                    <span>
                      {t("toyRepro.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div class="prism-lab-privacy-actions">
                {onOpenSettings && (
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                )}
              </div>
            )}
          </div>
        ) : node.deepResearch ? (
          <DeepResearchCard
            key={node.deepResearch.id}
            report={node.deepResearch}
            citations={node.citations}
            importPending={deepResearchImportPending}
            onJumpToCitation={onJumpToCitation}
            onOpenUrl={onOpenUrl}
            onCopy={onCopy}
            onOpenImage={onOpenImage}
            onDownloadImage={onDownloadImage}
            onSaveImageToNote={onSaveImageToNote}
            onProposeBatchImport={(papers) =>
              onDeepResearchProposeImport?.(
                node.id,
                papers,
                node.deepResearch?.collectionKeys[0],
                node.deepResearch?.libraryID,
              )
            }
            onExportReport={(rep, cits, fmt) => onDeepResearchExport?.(rep, cits, fmt)}
            onSendToCanvas={(keys, title, libId) =>
              onDeepResearchSendToCanvas?.(keys, title, libId)
            }
          />
        ) : deepResearchProgress ? (
          <div class="prism-dr-progress-card">
            <div class="prism-dr-progress-head">
              <div class="prism-dr-progress-title-row">
                <span class="prism-dr-icon-badge is-pulsing">
                  <DeepResearchIcon size={14} />
                </span>
                <div>
                  <strong>{t("deepResearch.runningTitle")}</strong>
                  {deepResearchProgress.detail && (
                    <div class="prism-dr-trace-detail">{deepResearchProgress.detail}</div>
                  )}
                </div>
              </div>
              <div class="prism-dr-progress-head-actions">
                <span class="prism-dr-elapsed-pill">
                  {String(Math.floor(drElapsedSec / 60)).padStart(2, "0")}:
                  {String(drElapsedSec % 60).padStart(2, "0")}
                </span>
                {onCancelDeepResearch && (
                  <button
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon"
                    disabled={Boolean(deepResearchProgress.cancelling)}
                    onClick={() => onCancelDeepResearch(deepResearchProgress.requestId, node.id)}
                  >
                    <StopIcon size={11} />
                    <span>
                      {deepResearchProgress.cancelling
                        ? t("deepResearch.stoppingBtn")
                        : t("deepResearch.stopAndKeepPartialBtn")}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {deepResearchProgress.privacyLockedToLocal && (
              <div class="prism-dr-privacy-locked-banner">
                <ShieldCheckIcon size={13} />
                <span>{t("deepResearch.privacyLockedBanner")}</span>
              </div>
            )}

            <div class="prism-dr-stepper">
              {(
                [
                  { key: "planning", label: t("deepResearch.stagePlan") },
                  { key: "retrieving_library", label: t("deepResearch.stageLibrary") },
                  { key: "reading_pdfs", label: t("deepResearch.stageReadPdfs") },
                  { key: "retrieving_web", label: t("deepResearch.stageWeb") },
                  { key: "gap_check", label: t("deepResearch.stageGapCheck") },
                  { key: "synthesizing", label: t("deepResearch.stageSynthesize") },
                ] as const
              ).map((st, idx) => {
                const order = [
                  "resolving",
                  "planning",
                  "retrieving_library",
                  "reading_pdfs",
                  "retrieving_web",
                  "gap_check",
                  "synthesizing",
                  "grounding",
                ];
                const curIdx = order.indexOf(deepResearchProgress.stage);
                const stepIdx = order.indexOf(st.key);
                const stateClass =
                  curIdx > stepIdx
                    ? "is-done"
                    : curIdx === stepIdx || (idx === 0 && curIdx === 0)
                      ? "is-active"
                      : "";
                return (
                  <span key={st.key} class={`prism-dr-step-pill ${stateClass}`}>
                    {st.label}
                  </span>
                );
              })}
            </div>

            <div class="prism-dr-progress-stats">
              <span class="prism-dr-stat-chip">
                {deepResearchProgress.zoteroPaperCount} {t("deepResearch.kpiZoteroPapers")}
              </span>
              <span class="prism-dr-stat-chip">
                {deepResearchProgress.pdfsReadCount} PDF
              </span>
              <span class="prism-dr-stat-chip">
                {deepResearchProgress.webPaperCount} {t("deepResearch.kpiWebPapers")}
              </span>
              <span class="prism-dr-stat-chip">
                {deepResearchProgress.evidenceCount} {t("deepResearch.kpiEvidence")}
              </span>
            </div>

            {deepResearchProgress.trace.length > 0 && (
              <div class="prism-dr-trace-list">
                {deepResearchProgress.trace.slice(-4).map((step) => (
                  <div key={step.id} class={`prism-dr-trace-row is-${step.status}`}>
                    <span class="prism-dr-trace-dot" />
                    <div class="prism-dr-trace-body">
                      <span class="prism-dr-trace-label">{step.label}</span>
                      {step.detail && <span class="prism-dr-trace-detail">{step.detail}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : deepResearchPrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("deepResearch.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {t("deepResearch.privacyBlockedCloudDesc", {
                provider: `${deepResearchPrivacyBlocked.providerName} · ${deepResearchPrivacyBlocked.model}`,
              })}
            </p>
            <div class="prism-lab-privacy-actions">
              {deepResearchPrivacyBlocked.localProviders.length > 0 ? (
                deepResearchPrivacyBlocked.localProviders.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    onClick={() => onRetryDeepResearchWithLocal?.(node.id, lp.id, lp.model)}
                  >
                    <ShieldCheckIcon size={11} />
                    <span>
                      {t("deepResearch.retryLocalBtn", {
                        provider: `${lp.name} · ${lp.model}`,
                      })}
                    </span>
                  </button>
                ))
              ) : onOpenSettings ? (
                <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                  {t("xray.openSettingsForLocal")}
                </button>
              ) : null}
            </div>
          </div>
        ) : node.codeBridge ? (
          <CodeBridgeCard
            report={node.codeBridge}
            onJumpToCitation={onJumpToCitation}
            onOpenExternalUrl={onOpenUrl}
            onCopyText={onCopy}
            onExportReport={onExportCodeBridge}
            onAskFollowUp={onAskCodeBridgeFollowUp}
            onLaunchToyRepro={onLaunchToyReproFromCodeBridge}
            onRunAlternateRepo={onRunAlternateCodeBridgeRepo}
          />
        ) : codeBridgeProgress ? (
          <LabProgressCard
            kind="code"
            title={
              codeBridgeProgress.phase === "resolving"
                ? t("codeBridge.progressResolving")
                : codeBridgeProgress.phase === "discovering"
                  ? t("codeBridge.progressDiscovering")
                  : codeBridgeProgress.phase === "fetching"
                    ? t("codeBridge.progressFetching")
                    : codeBridgeProgress.phase === "grounding"
                      ? t("codeBridge.progressGrounding")
                      : t("codeBridge.progressAnalyzing")
            }
            detail={codeBridgeProgress.detail}
            steps={[
              { key: "resolving", label: t("mathAudit.stepPrivacy") },
              { key: "discovering", label: t("codeBridge.stepDiscover") },
              { key: "fetching", label: t("codeBridge.stepFetch") },
              { key: "analyzing", label: t("codeBridge.stepMap") },
              { key: "grounding", label: t("mathAudit.stepCite") },
            ]}
            activeIndex={Math.max(
              0,
              ["resolving", "discovering", "fetching", "analyzing", "grounding"].indexOf(
                codeBridgeProgress.phase,
              ),
            )}
            onCancel={
              onCancelCodeBridge
                ? () => onCancelCodeBridge(codeBridgeProgress.requestId, node.id)
                : undefined
            }
          />
        ) : codeBridgePrivacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("codeBridge.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {codeBridgePrivacyBlocked.reason === "external_repo_fetch"
                ? t("codeBridge.privacyBlockedExternalDesc")
                : t("codeBridge.privacyBlockedCloudDesc", {
                    provider: `${codeBridgePrivacyBlocked.providerName} · ${codeBridgePrivacyBlocked.model}`,
                  })}
            </p>
            <div class="prism-cb-local-paste-box">
              <textarea
                class="prism-cb-local-paste-textarea"
                placeholder={t("codeBridge.localPastePlaceholder")}
                value={localCodeDraft}
                onInput={(e) => setLocalCodeDraft((e.currentTarget as HTMLTextAreaElement).value)}
              />
              {codeBridgePrivacyBlocked.reason === "external_repo_fetch" ? (
                <div class="prism-lab-privacy-actions">
                  <button
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    disabled={localCodeDraft.trim().length < 16}
                    onClick={() =>
                      onRetryCodeBridgeWithLocal?.(
                        node.id,
                        undefined,
                        undefined,
                        localCodeDraft.trim(),
                      )
                    }
                  >
                    <GitBranchIcon size={11} />
                    <span>{t("codeBridge.auditPastedLocalBtn")}</span>
                  </button>
                </div>
              ) : codeBridgePrivacyBlocked.localProviders.length > 0 ? (
                <div class="prism-lab-privacy-actions">
                  {codeBridgePrivacyBlocked.localProviders.map((lp) => (
                    <button
                      key={lp.id}
                      type="button"
                      class="prism-btn-mini prism-btn-inline-icon is-primary"
                      disabled={localCodeDraft.trim().length < 16}
                      title={
                        localCodeDraft.trim().length < 16
                          ? t("codeBridge.pasteLocalCodeFirstHint")
                          : undefined
                      }
                      onClick={() =>
                        onRetryCodeBridgeWithLocal?.(
                          node.id,
                          lp.id,
                          lp.model,
                          localCodeDraft.trim(),
                        )
                      }
                    >
                      <GitBranchIcon size={11} />
                      <span>
                        {t("codeBridge.retryLocalBtn", {
                          provider: `${lp.name} · ${lp.model}`,
                        })}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div class="prism-lab-privacy-actions">
                  {onOpenSettings && (
                    <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                      {t("xray.openSettingsForLocal")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : node.contradictionRadar ? (
          <ContradictionRadarCard
            report={node.contradictionRadar}
            draftingKind={radarDraftingKind}
            draftError={radarDraftError}
            onJumpToCitation={onJumpToCitation}
            onOpenUrl={onOpenUrl}
            onCopyText={onCopy}
            onCopyAcademicFormat={
              onCopyAcademicFormat
                ? (format, markdown, citations, fallbackItemKeys) =>
                    onCopyAcademicFormat({ format, markdown, citations, fallbackItemKeys })
                : undefined
            }
            onDraftParagraph={
              onDraftContradictionParagraph
                ? (report, kind) => onDraftContradictionParagraph(node.id, report, kind)
                : undefined
            }
            onExportReport={onExportContradictionRadar}
            onCreateSlides={onCreateSlidesFromRadar}
            onSendToCanvas={onSendRadarToCanvas}
            onFindResearchGaps={onLaunchResearchGapsFromRadar}
            onSaveToMemory={onSaveRadarToMemory}
          />
        ) : radarProgress ? (
          <div class="prism-radar-progress-card">
            <div class="prism-radar-progress-head">
              <span class="prism-radar-icon-badge is-spinning" aria-hidden="true">
                <RadarIcon size={14} />
              </span>
              <div class="prism-radar-progress-text">
                <div class="prism-radar-progress-title">
                  {radarProgress.phase === "resolving"
                    ? t("radar.progressResolving")
                    : radarProgress.phase === "extracting"
                      ? t("radar.progressExtracting", {
                          done: radarProgress.completed,
                          total: radarProgress.total,
                        })
                      : radarProgress.phase === "grounding"
                        ? t("radar.progressGrounding")
                        : t("radar.progressSynthesizing")}
                </div>
                {radarProgress.detail && (
                  <div class="prism-radar-progress-detail">{radarProgress.detail}</div>
                )}
              </div>
              {onCancelContradictionRadar && (
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => onCancelContradictionRadar(radarProgress.requestId, node.id)}
                >
                  {t("common.cancel")}
                </button>
              )}
            </div>
            <div class="prism-radar-progress-track">
              <div
                class="prism-radar-progress-fill"
                style={{
                  width: `${Math.max(
                    12,
                    Math.min(
                      96,
                      Math.round(
                        (radarProgress.completed / Math.max(1, radarProgress.total)) * 100,
                      ),
                    ),
                  )}%`,
                }}
              />
            </div>
          </div>
        ) : content ? (
          <MarkdownRenderer
            content={content}
            citations={node.citations}
            sideQuestions={node.sideQuestions}
            isStreaming={isStreaming}
            onJumpToCitation={onJumpToCitation}
            onOpenUrl={onOpenUrl}
            onCopy={onCopy}
            onOpenSideQuestionThread={
              onOpenSideQuestionThread
                ? (thread) => onOpenSideQuestionThread(node.id, thread)
                : undefined
            }
            onDeleteSideQuestionThread={
              onDeleteSideQuestionThread
                ? (threadId) => onDeleteSideQuestionThread(node.id, threadId)
                : undefined
            }
            onOpenImage={onOpenImage}
            onDownloadImage={onDownloadImage}
            onSaveImageToNote={onSaveImageToNote}
          />
        ) : (
          isStreaming &&
          !hasThinkingDisclosure &&
          codeExecutionActivities.length === 0 &&
          displayImageUrls.length === 0 &&
          displayFiles.length === 0 && (
            <span class="prism-waiting-label">{t("msg.connecting")}</span>
          )
        )}

        {displayImageUrls.length > 0 && !node.toyRepro && (
          <div class="prism-output-images">
            {displayImageUrls.map((img, idx) => (
              <div key={idx} class="prism-output-image-card">
                <img
                  class="prism-output-image"
                  src={img.src}
                  alt={img.alt}
                  data-prism-model={img.model}
                  data-prism-provider={img.provider}
                  title={t("composer.zoomImage", { name: img.alt })}
                  onClick={(e) =>
                    onOpenImage?.(img.src, img.alt, {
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
                      title={
                        img.provider
                          ? `${img.provider} · ${img.model}`
                          : img.model
                      }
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
                    <button
                      type="button"
                      class="prism-img-bar-btn"
                      title={t("msg.downloadImage")}
                      onClick={() => {
                        if (onDownloadImage) {
                          onDownloadImage(img.src, img.alt);
                          return;
                        }
                        const a = document.createElement("a");
                        a.href = img.src;
                        a.download = `${img.alt.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-image"}.png`;
                        a.click();
                      }}
                    >
                      <DownloadIcon size={11} />
                      <span>{t("common.save")}</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {displayFiles.length > 0 && (
          <div class="prism-output-files">
            {displayFiles.map((file) => (
              <ChatFileCard
                key={file.key}
                nodeId={node.id}
                file={file}
                onCopy={onCopy}
                onDownloadFile={onDownloadFile}
                onSaveFileToZotero={onSaveFileToZotero}
              />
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

        {((node.clarifications && node.clarifications.length > 0) ||
          (node.proposals && node.proposals.length > 0)) && (
          <div class="prism-proposals-stack">
            {[
              ...(node.clarifications ?? []).map((clarification, idx) => ({
                kind: "clarification" as const,
                createdAt: clarification.createdAt ?? 0,
                order: idx,
                clarification,
              })),
              ...(node.proposals ?? []).map((proposal, idx) => ({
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
                    disabled={isStreaming && entry.proposal.status !== "pending"}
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

        {isStreaming &&
          !node.clarifications?.some((c) => c.status === "pending") &&
          !node.proposals?.some((p) => p.status === "pending") && (
            <span class="prism-stream-cursor" aria-hidden="true" />
          )}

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
                  <button
                    type="button"
                    class="prism-inline-link"
                    onClick={() => onRegenerate(node.id)}
                  >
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

      {!isStreaming && !mathAuditProgress && !toyReproProgress && !xrayProgress && !radarProgress && !paperDiffProgress && !researchGapsProgress && !preprintUpgradeProgress && !readingQueueProgress && (
        <div class="prism-msg-actions">
          <div class="prism-msg-actions-left">
            <BranchSwitcher
              siblingInfo={siblingInfo}
              disabled={disabledActions}
              onSwitch={(delta) => onSwitchBranch(node.id, delta)}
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
                onClick={() => onRegenerate(node.id)}
                title={t("msg.retryBranch")}
                aria-label={t("msg.retryAria")}
              >
                <RefreshIcon size={13} />
              </button>
            )}
            {onTogglePinNode && (
              <button
                type="button"
                class={`prism-msg-icon-btn prism-pin-finding-btn ${node.pinned ? "is-pinned" : ""}`}
                disabled={disabledActions}
                onClick={() => onTogglePinNode(node.id)}
                title={node.pinned ? t("msg.unpinFinding") : t("msg.pinFinding")}
                aria-label={node.pinned ? t("msg.unpinFinding") : t("msg.pinFinding")}
                aria-pressed={Boolean(node.pinned)}
              >
                <StarIcon size={13} filled={Boolean(node.pinned)} />
              </button>
            )}
            {node.pinned && onSaveNodeToMemory && (
              <button
                type="button"
                class="prism-pin-memory-chip"
                disabled={disabledActions}
                title={t("memory.saveToMemoryTooltip")}
                onClick={() => onSaveNodeToMemory(node)}
              >
                <BookmarkIcon size={10} />
                <span>{t("memory.saveToMemoryShort")}</span>
              </button>
            )}
            {content &&
              (onSaveNodeToMemory ||
                onSaveReplyAsNote ||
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

                    {(onSaveNodeToMemory ||
                      onSaveReplyAsNote ||
                      onExportReplyDocx ||
                      onExportReplyMarkdown) && (
                      <div class="prism-more-sep" role="separator" />
                    )}

                    {onSaveNodeToMemory && (
                      <button
                        type="button"
                        role="menuitem"
                        class="prism-more-item"
                        onMouseEnter={() => {
                          if (moreMenuCoords.submenuSide !== "inline") setActiveSubmenu(null);
                        }}
                        onClick={() => {
                          closeMoreMenu();
                          onSaveNodeToMemory(node);
                        }}
                      >
                        <BookmarkIcon size={13} class="prism-more-item-icon" />
                        <span class="prism-more-item-label">{t("memory.saveToMemoryBtn")}</span>
                      </button>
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

function areRelevantMediaUrlsEqual(
  node: ChatNode,
  prevUrls?: Record<string, string>,
  nextUrls?: Record<string, string>,
): boolean {
  if (prevUrls === nextUrls) return true;
  for (let i = 0; i < node.parts.length; i += 1) {
    const part = node.parts[i]!;
    if (part.type === "media_ref" || part.type === "file_ref") {
      if (prevUrls?.[part.assetId] !== nextUrls?.[part.assetId]) {
        return false;
      }
    } else if (part.type === "xray_card" && part.payload.imageAssetId) {
      if (prevUrls?.[part.payload.imageAssetId] !== nextUrls?.[part.payload.imageAssetId]) {
        return false;
      }
    }
  }
  return true;
}

function areMessageBubblePropsEqual(
  prev: MessageBubbleProps,
  next: MessageBubbleProps,
): boolean {
  if (
    prev.node !== next.node ||
    prev.siblingInfo.index !== next.siblingInfo.index ||
    prev.siblingInfo.total !== next.siblingInfo.total ||
    prev.isStreaming !== next.isStreaming ||
    prev.isReasoningStreaming !== next.isReasoningStreaming ||
    prev.streamStatusPhase !== next.streamStatusPhase ||
    prev.initialReasoningElapsedMs !== next.initialReasoningElapsedMs ||
    prev.disabledActions !== next.disabledActions ||
    prev.showCostEstimates !== next.showCostEstimates ||
    prev.hasActivePaper !== next.hasActivePaper ||
    prev.onCopy !== next.onCopy ||
    prev.onOpenUrl !== next.onOpenUrl ||
    prev.onOpenImage !== next.onOpenImage ||
    prev.onSaveImageToNote !== next.onSaveImageToNote ||
    prev.onDownloadImage !== next.onDownloadImage ||
    prev.onDownloadFile !== next.onDownloadFile ||
    prev.onSaveFileToZotero !== next.onSaveFileToZotero ||
    prev.onSwitchBranch !== next.onSwitchBranch ||
    prev.onEditUserMessage !== next.onEditUserMessage ||
    prev.onRegenerate !== next.onRegenerate ||
    prev.onOpenSettings !== next.onOpenSettings ||
    prev.onCompactContext !== next.onCompactContext ||
    prev.onSwitchToLocalProvider !== next.onSwitchToLocalProvider ||
    prev.onJumpToCitation !== next.onJumpToCitation ||
    prev.onOpenImportedPaper !== next.onOpenImportedPaper ||
    prev.onApproveProposal !== next.onApproveProposal ||
    prev.onRejectProposal !== next.onRejectProposal ||
    prev.onUndoProposal !== next.onUndoProposal ||
    prev.onSubmitClarification !== next.onSubmitClarification ||
    prev.onSaveReplyAsNote !== next.onSaveReplyAsNote ||
    prev.onExportReplyDocx !== next.onExportReplyDocx ||
    prev.onExportReplyMarkdown !== next.onExportReplyMarkdown ||
    prev.onCopyAcademicFormat !== next.onCopyAcademicFormat ||
    prev.radarProgress !== next.radarProgress ||
    prev.radarDraftingKind !== next.radarDraftingKind ||
    prev.radarDraftError !== next.radarDraftError ||
    prev.onDraftContradictionParagraph !== next.onDraftContradictionParagraph ||
    prev.onExportContradictionRadar !== next.onExportContradictionRadar ||
    prev.onCreateSlidesFromRadar !== next.onCreateSlidesFromRadar ||
    prev.onSendRadarToCanvas !== next.onSendRadarToCanvas ||
    prev.onCancelContradictionRadar !== next.onCancelContradictionRadar ||
    prev.mcpOAuthPendingIds !== next.mcpOAuthPendingIds ||
    prev.onReconnectMcpOAuth !== next.onReconnectMcpOAuth ||
    prev.onCancelMcpOAuth !== next.onCancelMcpOAuth ||
    prev.onTogglePinNode !== next.onTogglePinNode ||
    prev.onOpenSideQuestionThread !== next.onOpenSideQuestionThread ||
    prev.onDeleteSideQuestionThread !== next.onDeleteSideQuestionThread ||
    prev.onSaveNodeToMemory !== next.onSaveNodeToMemory ||
    prev.onSaveRadarToMemory !== next.onSaveRadarToMemory ||
    prev.onSaveResearchGapsToMemory !== next.onSaveResearchGapsToMemory ||
    prev.onSaveMathAuditToMemory !== next.onSaveMathAuditToMemory ||
    prev.onJumpToNode !== next.onJumpToNode ||
    prev.xrayProgress !== next.xrayProgress ||
    prev.xrayPrivacyBlocked !== next.xrayPrivacyBlocked ||
    prev.onCancelXRay !== next.onCancelXRay ||
    prev.onRetryXRayWithLocalProvider !== next.onRetryXRayWithLocalProvider ||
    prev.onExpandXRay !== next.onExpandXRay ||
    prev.onSendXRayToCanvas !== next.onSendXRayToCanvas ||
    prev.onSimulateXRayInPython !== next.onSimulateXRayInPython ||
    prev.onLaunchToyReproFromXRay !== next.onLaunchToyReproFromXRay ||
    prev.onLaunchCodeBridgeFromXRay !== next.onLaunchCodeBridgeFromXRay ||
    prev.onLaunchReadingPathFromXRay !== next.onLaunchReadingPathFromXRay ||
    prev.mathAuditProgress !== next.mathAuditProgress ||
    prev.mathAuditPrivacyBlocked !== next.mathAuditPrivacyBlocked ||
    prev.onCancelMathAudit !== next.onCancelMathAudit ||
    prev.onRetryMathAuditWithLocalProvider !== next.onRetryMathAuditWithLocalProvider ||
    prev.onExportMathAudit !== next.onExportMathAudit ||
    prev.onLaunchToyReproFromAudit !== next.onLaunchToyReproFromAudit ||
    prev.onLaunchCodeBridgeFromAudit !== next.onLaunchCodeBridgeFromAudit ||
    prev.toyReproProgress !== next.toyReproProgress ||
    prev.toyReproPrivacyBlocked !== next.toyReproPrivacyBlocked ||
    prev.toyReproSavingToZotero !== next.toyReproSavingToZotero ||
    prev.onCancelToyRepro !== next.onCancelToyRepro ||
    prev.onRetryToyReproWithLocalProvider !== next.onRetryToyReproWithLocalProvider ||
    prev.onExportToyRepro !== next.onExportToyRepro ||
    prev.onSaveToyReproToZotero !== next.onSaveToyReproToZotero ||
    prev.codeBridgeProgress !== next.codeBridgeProgress ||
    prev.codeBridgePrivacyBlocked !== next.codeBridgePrivacyBlocked ||
    prev.onCancelCodeBridge !== next.onCancelCodeBridge ||
    prev.onRetryCodeBridgeWithLocal !== next.onRetryCodeBridgeWithLocal ||
    prev.onExportCodeBridge !== next.onExportCodeBridge ||
    prev.onAskCodeBridgeFollowUp !== next.onAskCodeBridgeFollowUp ||
    prev.onLaunchToyReproFromCodeBridge !== next.onLaunchToyReproFromCodeBridge ||
    prev.onRunAlternateCodeBridgeRepo !== next.onRunAlternateCodeBridgeRepo ||
    prev.deepResearchProgress !== next.deepResearchProgress ||
    prev.deepResearchPrivacyBlocked !== next.deepResearchPrivacyBlocked ||
    prev.deepResearchImportPending !== next.deepResearchImportPending ||
    prev.onCancelDeepResearch !== next.onCancelDeepResearch ||
    prev.onRetryDeepResearchWithLocal !== next.onRetryDeepResearchWithLocal ||
    prev.onDeepResearchProposeImport !== next.onDeepResearchProposeImport ||
    prev.onDeepResearchExport !== next.onDeepResearchExport ||
    prev.onDeepResearchSendToCanvas !== next.onDeepResearchSendToCanvas ||
    prev.paperDiffProgress !== next.paperDiffProgress ||
    prev.paperDiffPrivacyBlocked !== next.paperDiffPrivacyBlocked ||
    prev.onCancelPaperDiff !== next.onCancelPaperDiff ||
    prev.onRetryPaperDiffWithLocal !== next.onRetryPaperDiffWithLocal ||
    prev.onSwapPaperDiff !== next.onSwapPaperDiff ||
    prev.onSendPaperDiffToCanvas !== next.onSendPaperDiffToCanvas ||
    prev.onAskPaperDiffFollowUp !== next.onAskPaperDiffFollowUp ||
    prev.researchGapsProgress !== next.researchGapsProgress ||
    prev.researchGapsPrivacyBlocked !== next.researchGapsPrivacyBlocked ||
    prev.researchGapsDrafting !== next.researchGapsDrafting ||
    prev.researchGapsDraftError !== next.researchGapsDraftError ||
    prev.onCancelResearchGaps !== next.onCancelResearchGaps ||
    prev.onRetryResearchGapsWithLocal !== next.onRetryResearchGapsWithLocal ||
    prev.onDraftResearchGapsProposal !== next.onDraftResearchGapsProposal ||
    prev.onExportResearchGaps !== next.onExportResearchGaps ||
    prev.onSendResearchGapsToCanvas !== next.onSendResearchGapsToCanvas ||
    prev.onAskResearchGapsFollowUp !== next.onAskResearchGapsFollowUp ||
    prev.onLaunchResearchGapsFromRadar !== next.onLaunchResearchGapsFromRadar ||
    prev.preprintUpgradeProgress !== next.preprintUpgradeProgress ||
    prev.preprintUpgradeProposing !== next.preprintUpgradeProposing ||
    prev.preprintUpgradeProposeError !== next.preprintUpgradeProposeError ||
    prev.onCancelPreprintUpgrade !== next.onCancelPreprintUpgrade ||
    prev.onProposePreprintUpgrades !== next.onProposePreprintUpgrades ||
    prev.readingQueueProgress !== next.readingQueueProgress ||
    prev.readingQueueBriefGeneratingByKey !== next.readingQueueBriefGeneratingByKey ||
    prev.readingQueueBriefErrorByKey !== next.readingQueueBriefErrorByKey ||
    prev.onCancelReadingQueue !== next.onCancelReadingQueue ||
    prev.onGenerateReadingQueueBrief !== next.onGenerateReadingQueueBrief ||
    prev.onStartGuidedSkimFromQueue !== next.onStartGuidedSkimFromQueue ||
    prev.guidedReadProgress !== next.guidedReadProgress ||
    prev.guidedReadPrivacyBlocked !== next.guidedReadPrivacyBlocked ||
    prev.guidedReadProposingHighlights !== next.guidedReadProposingHighlights ||
    prev.guidedReadProposeError !== next.guidedReadProposeError ||
    prev.onCancelGuidedRead !== next.onCancelGuidedRead ||
    prev.onRetryGuidedReadWithLocal !== next.onRetryGuidedReadWithLocal ||
    prev.onProposeGuidedReadHighlights !== next.onProposeGuidedReadHighlights ||
    prev.readingPathProgress !== next.readingPathProgress ||
    prev.readingPathPrivacyBlocked !== next.readingPathPrivacyBlocked ||
    prev.readingPathProposingImport !== next.readingPathProposingImport ||
    prev.readingPathProposeImportError !== next.readingPathProposeImportError ||
    prev.readingPathBriefLoadingByKey !== next.readingPathBriefLoadingByKey ||
    prev.readingPathBriefErrorByKey !== next.readingPathBriefErrorByKey ||
    prev.onCancelReadingPath !== next.onCancelReadingPath ||
    prev.onRetryReadingPathWithLocal !== next.onRetryReadingPathWithLocal ||
    prev.onProposeReadingPathImport !== next.onProposeReadingPathImport ||
    prev.onOpenReadingPathBrief !== next.onOpenReadingPathBrief ||
    prev.onSendReadingPathToCanvas !== next.onSendReadingPathToCanvas
  ) {
    return false;
  }
  if (
    next.node.role === "user" &&
    (prev.mentionCandidates !== next.mentionCandidates ||
      prev.mentionLoading !== next.mentionLoading ||
      prev.onSearchMentions !== next.onSearchMentions ||
      prev.slashCommands !== next.slashCommands)
  ) {
    return false;
  }
  return areRelevantMediaUrlsEqual(next.node, prev.mediaDataUrls, next.mediaDataUrls);
}

export const MessageBubble = memo(MessageBubbleImpl, areMessageBubblePropsEqual);
