import {
  DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  MAX_AUTO_COMPACT_THRESHOLD_PCT,
  MIN_AUTO_COMPACT_THRESHOLD_PCT,
} from "../providers/catalog";
import { sanitizeCodeBridgeReport } from "../codeBridge";
import { sanitizeContradictionRadarReport } from "../contradictionRadar";
import { sanitizeDeepResearchReport } from "../deepResearch";
import {
  sanitizeMathTableAuditReport,
  sanitizeToyReproPayload,
} from "../mathTableAudit";
import { exportPaperDiffToMarkdown, sanitizePaperDiffPayload } from "../paperDiff";
import { exportResearchGapsToMarkdown, sanitizeResearchGapsPayload } from "../researchGaps";
import {
  exportPreprintUpgradesToMarkdown,
  exportReadingQueueToMarkdown,
  sanitizePreprintUpgradePayload,
  sanitizeReadingQueuePayload,
} from "../libraryHygiene";
import { exportGuidedReadToMarkdown, sanitizeGuidedReadPayload } from "../guidedRead";
import { exportReadingPathToMarkdown, sanitizeReadingPathPayload } from "../readingPath";
import { exportXRayPayloadToMarkdown, sanitizeXRayPayload } from "../xrayLens";
import { sanitizeSavedSideQuestionThreads } from "../selectionSideQuestion";
import type {
  ApprovalProposal,
  AttachedExternalFile,
  AttachedMentionContext,
  AttachedQuoteItem,
  AttachedSlashCommand,
  ChatNode,
  ChatScope,
  ChatSession,
  CitationAnchor,
  ClarificationRequest,
  CodeBridgeReport,
  ContentPart,
  ContextSourceProvenance,
  ContradictionRadarReport,
  DeepResearchReport,
  GeneratedFileOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  MathTableAuditReport,
  MentionKind,
  PaperChatStore,
  SavedSideQuestionThread,
  ProviderErrorAction,
  ProviderErrorCode,
  ReasoningEffort,
  SandboxMountCandidate,
  TokenUsage,
  ToolActivityRecord,
  ToyReproNotebookPayload,
} from "../types";
import { createUuid, deriveThreadTitle, estimateTokens } from "../uiHelpers";

export interface SiblingInfo {
  siblingIds: string[];
  index: number;
  total: number;
}

export const CHAT_MEDIA_EXTS = [
  "png",
  "jpg",
  "webp",
  "gif",
  "svg",
  "pdf",
  "mp3",
  "wav",
  "ogg",
  "m4a",
  "flac",
  "mp4",
  "webm",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "md",
  "py",
  "js",
  "ts",
  "html",
  "xml",
  "yaml",
  "yml",
  "tex",
  "bib",
  "sql",
  "sh",
  "css",
  "xlsx",
  "xls",
  "ods",
  "docx",
  "doc",
  "odt",
  "pptx",
  "ppt",
  "odp",
  "epub",
  "zip",
  "tar",
  "gz",
  "tgz",
  "7z",
  "parquet",
  "h5",
  "npy",
  "npz",
  "sqlite",
  "txt",
  "bin",
] as const;

export function resolveChatMediaExt(mimeType: string, filename?: string): string {
  const lower = (mimeType || "").toLowerCase();
  // Keep canonical extensions for images, audio, and PDFs so captions like "Figure 1.2" never become ".2"
  if (lower.includes("png")) return "png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("svg")) return "svg";
  if (lower.includes("pdf")) return "pdf";
  if (lower.includes("audio/mpeg")) return "mp3";
  if (lower.includes("audio/wav")) return "wav";
  if (lower.includes("audio/ogg")) return "ogg";
  if (lower.includes("audio/mp4")) return "m4a";
  if (lower.includes("audio/flac")) return "flac";

  // For general files (CSV, Python, XLSX, Parquet, BibTeX, etc.), preserve the real filename extension
  const baseName = (filename ?? "").trim().split(/[\\/]/).pop() ?? "";
  const extMatch = baseName.match(/\.([a-zA-Z][a-zA-Z0-9]{0,7})$/);
  if (extMatch?.[1]) {
    return extMatch[1].toLowerCase();
  }

  if (lower.includes("csv")) return "csv";
  if (lower.includes("tab-separated")) return "tsv";
  if (lower.includes("spreadsheetml") || lower.includes("ms-excel")) return "xlsx";
  if (lower.includes("wordprocessingml") || lower.includes("msword")) return "docx";
  if (lower.includes("presentationml") || lower.includes("ms-powerpoint")) return "pptx";
  if (lower.includes("epub")) return "epub";
  if (lower.includes("zip")) return "zip";
  if (lower.includes("gzip")) return "gz";
  if (lower.includes("tar")) return "tar";
  if (lower.includes("parquet")) return "parquet";
  if (lower.includes("sqlite")) return "sqlite";
  if (lower.includes("json")) return "json";
  if (lower.includes("markdown")) return "md";
  if (lower.includes("python")) return "py";
  if (lower.includes("javascript")) return "js";
  if (lower.includes("typescript")) return "ts";
  if (lower.includes("html")) return "html";
  if (lower.includes("xml")) return "xml";
  if (lower.includes("yaml")) return "yaml";
  if (lower.includes("bibtex")) return "bib";
  if (lower.includes("tex")) return "tex";
  if (lower.includes("sql")) return "sql";
  if (lower.includes("video/mp4")) return "mp4";
  if (lower.includes("video/webm")) return "webm";
  if (lower.startsWith("text/")) return "txt";
  return "bin";
}

export function getNodeMarkdownText(node: ChatNode): string {
  return node.parts
    .filter((p): p is { type: "markdown"; text: string } => p.type === "markdown")
    .map((p) => p.text)
    .join("\n\n");
}

export function withMarkdownText(parts: ContentPart[], text: string): ContentPart[] {
  const nonMarkdown = parts.filter((p) => p.type !== "markdown");
  return [{ type: "markdown", text }, ...nonMarkdown];
}

export function createEmptySession(
  scope: ChatScope,
  title = "New chat",
  now = Date.now(),
  id = createUuid(),
): ChatSession {
  return {
    id,
    title,
    scope,
    createdAt: now,
    updatedAt: now,
    rootNodeIds: [],
    activeRootIndex: 0,
    activeLeafId: null,
    nodes: {},
  };
}

export function createEmptyStore(
  paperItemKey: string,
  defaultScope: ChatScope = "paper",
  now = Date.now(),
): PaperChatStore {
  const initialSession = createEmptySession(defaultScope, "New chat", now);
  return {
    schemaVersion: 1,
    paperItemKey,
    updatedAt: now,
    activeSessionId: initialSession.id,
    sessions: {
      [initialSession.id]: initialSession,
    },
  };
}

/**
 * Resolves the linear active conversation path from root to active leaf by following
 * `activeRootIndex` and each node's `activeChildIndex` (FR-2.2).
 */
export function getActivePath(session: ChatSession): ChatNode[] {
  if (session.rootNodeIds.length === 0) {
    return [];
  }
  const safeRootIdx = clampIndex(session.activeRootIndex, session.rootNodeIds.length);
  let currentId: string | undefined = session.rootNodeIds[safeRootIdx];
  const path: ChatNode[] = [];
  const visited = new Set<string>();

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const node: ChatNode | undefined = session.nodes[currentId];
    if (!node) {
      break;
    }
    path.push(node);
    if (node.childrenIds.length === 0) {
      break;
    }
    const safeChildIdx = clampIndex(node.activeChildIndex, node.childrenIds.length);
    currentId = node.childrenIds[safeChildIdx];
  }

  return path;
}

/**
 * Returns the ancestor path from root down to (and including) `targetNodeId`.
 */
export function getPathToNode(session: ChatSession, targetNodeId: string): ChatNode[] {
  const reversed: ChatNode[] = [];
  const visited = new Set<string>();
  let currentId: string | null = targetNodeId;

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const node: ChatNode | undefined = session.nodes[currentId];
    if (!node) {
      break;
    }
    reversed.push(node);
    currentId = node.parentId;
  }

  return reversed.reverse();
}

/**
 * Resolves sibling metadata (`< index+1 / total >`) for any node in the tree,
 * supporting both root user turns (`parentId === null`) and nested turns (FR-2.3).
 */
export function getSiblingInfo(session: ChatSession, nodeId: string): SiblingInfo {
  const node = session.nodes[nodeId];
  if (!node) {
    return { siblingIds: [], index: 0, total: 0 };
  }
  const siblingIds =
    node.parentId === null
      ? session.rootNodeIds
      : (session.nodes[node.parentId]?.childrenIds ?? [nodeId]);
  const index = Math.max(0, siblingIds.indexOf(nodeId));
  return {
    siblingIds,
    index,
    total: siblingIds.length,
  };
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  if (!Number.isFinite(index)) return length - 1;
  return Math.max(0, Math.min(length - 1, Math.trunc(index)));
}

/**
 * Walks down from `startNodeId` following each node's remembered `activeChildIndex`
 * to locate the active leaf of that subtree.
 */
function resolveLeafFrom(session: ChatSession, startNodeId: string | null): string | null {
  if (!startNodeId) {
    return null;
  }
  const visited = new Set<string>();
  let currentId: string | null = startNodeId;
  let leafId: string | null = null;

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const node: ChatNode | undefined = session.nodes[currentId];
    if (!node) {
      break;
    }
    leafId = node.id;
    if (node.childrenIds.length === 0) {
      break;
    }
    const idx = clampIndex(node.activeChildIndex, node.childrenIds.length);
    currentId = node.childrenIds[idx] ?? null;
  }

  return leafId;
}

/**
 * Recomputes `activeRootIndex` and every ancestor's `activeChildIndex` so the active path
 * passes cleanly through `targetNodeId` down to its remembered descendant leaf.
 */
export function activateNodePath(session: ChatSession, targetNodeId: string): ChatSession {
  const ancestorPath = getPathToNode(session, targetNodeId);
  if (ancestorPath.length === 0) {
    return session;
  }

  const nextNodes: Record<string, ChatNode> = { ...session.nodes };
  let nextRootIndex = session.activeRootIndex;

  for (let i = 0; i < ancestorPath.length; i += 1) {
    const current = ancestorPath[i]!;
    if (i === 0) {
      const rIdx = session.rootNodeIds.indexOf(current.id);
      if (rIdx >= 0) {
        nextRootIndex = rIdx;
      }
    } else {
      const parent = ancestorPath[i - 1]!;
      const cIdx = parent.childrenIds.indexOf(current.id);
      if (cIdx >= 0) {
        nextNodes[parent.id] = {
          ...nextNodes[parent.id]!,
          activeChildIndex: cIdx,
        };
      }
    }
  }

  const tempSession: ChatSession = {
    ...session,
    activeRootIndex: nextRootIndex,
    nodes: nextNodes,
  };
  const activeLeafId = resolveLeafFrom(tempSession, targetNodeId);

  return {
    ...tempSession,
    activeLeafId,
  };
}

export interface AppendNodeInput {
  id?: string;
  parentId: string | null;
  role: "system" | "user" | "assistant";
  kind?: "message" | "compaction";
  text?: string;
  parts?: ContentPart[];
  compactedTokensBefore?: number;
  compactedTokensAfter?: number;
  reasoning?: string;
  reasoningEffort?: ReasoningEffort;
  reasoningDurationMs?: number;
  model?: string;
  usage?: TokenUsage;
  citations?: CitationAnchor[];
  attachedQuotes?: AttachedQuoteItem[];
  attachedMentions?: AttachedMentionContext[];
  attachedCommands?: AttachedSlashCommand[];
  isolated?: boolean;
  contextSource?: ContextSourceProvenance;
  toolActivities?: ToolActivityRecord[];
  proposals?: ApprovalProposal[];
  clarifications?: ClarificationRequest[];
  ephemeralImages?: GeneratedImageOutput[];
  ephemeralFiles?: GeneratedFileOutput[];
  contradictionRadar?: ContradictionRadarReport;
  mathAudit?: MathTableAuditReport;
  toyRepro?: ToyReproNotebookPayload;
  codeBridge?: CodeBridgeReport;
  deepResearch?: DeepResearchReport;
  error?: string;
  now?: number;
}

/**
 * Appends a new node under `parentId` (or to `rootNodeIds` when `parentId === null`),
 * sets it as the active child branch, and updates `activeLeafId` and `updatedAt`.
 */
export function appendNode(
  session: ChatSession,
  input: AppendNodeInput,
): { session: ChatSession; node: ChatNode } {
  const now = input.now ?? Date.now();
  const id = input.id ?? createUuid();
  const parts: ContentPart[] =
    input.parts && input.parts.length > 0
      ? input.parts
      : [{ type: "markdown", text: input.text ?? "" }];

  const node: ChatNode = {
    id,
    parentId: input.parentId,
    childrenIds: [],
    activeChildIndex: 0,
    role: input.role,
    kind: input.kind,
    parts,
    compactedTokensBefore: input.compactedTokensBefore,
    compactedTokensAfter: input.compactedTokensAfter,
    reasoning: input.reasoning,
    reasoningEffort: input.reasoningEffort,
    ...(typeof input.reasoningDurationMs === "number"
      ? { reasoningDurationMs: input.reasoningDurationMs }
      : {}),
    model: input.model,
    usage: input.usage,
    citations: input.citations,
    attachedQuotes: input.attachedQuotes,
    attachedMentions: input.attachedMentions,
    attachedCommands: input.attachedCommands,
    ...(input.isolated ? { isolated: true } : {}),
    ...(input.contextSource ? { contextSource: input.contextSource } : {}),
    toolActivities: input.toolActivities,
    ...(input.proposals && input.proposals.length > 0 ? { proposals: input.proposals } : {}),
    ...(input.clarifications && input.clarifications.length > 0
      ? { clarifications: input.clarifications }
      : {}),
    ...(input.ephemeralImages && input.ephemeralImages.length > 0
      ? { ephemeralImages: input.ephemeralImages }
      : {}),
    ...(input.ephemeralFiles && input.ephemeralFiles.length > 0
      ? { ephemeralFiles: input.ephemeralFiles }
      : {}),
    ...(input.contradictionRadar ? { contradictionRadar: input.contradictionRadar } : {}),
    ...(input.mathAudit ? { mathAudit: input.mathAudit } : {}),
    ...(input.toyRepro ? { toyRepro: input.toyRepro } : {}),
    ...(input.codeBridge ? { codeBridge: input.codeBridge } : {}),
    ...(input.deepResearch ? { deepResearch: input.deepResearch } : {}),
    error: input.error,
    createdAt: now,
    updatedAt: now,
  };

  const nextNodes: Record<string, ChatNode> = {
    ...session.nodes,
    [id]: node,
  };

  let nextRootIds = session.rootNodeIds;
  let nextRootIndex = session.activeRootIndex;

  if (input.parentId === null) {
    nextRootIds = [...session.rootNodeIds, id];
    nextRootIndex = nextRootIds.length - 1;
  } else {
    const parent = nextNodes[input.parentId];
    if (parent) {
      const nextChildren = [...parent.childrenIds, id];
      nextNodes[parent.id] = {
        ...parent,
        childrenIds: nextChildren,
        activeChildIndex: nextChildren.length - 1,
      };
    } else {
      // Fallback: attach as root if parent does not exist
      node.parentId = null;
      nextRootIds = [...session.rootNodeIds, id];
      nextRootIndex = nextRootIds.length - 1;
    }
  }

  let nextTitle = session.title;
  if (
    input.role === "user" &&
    session.rootNodeIds.length === 0 &&
    (session.title === "New chat" || !session.title.trim())
  ) {
    const firstText = getNodeMarkdownText(node).trim();
    if (firstText) {
      nextTitle = deriveThreadTitle(firstText);
    }
  }

  const nextSession = activateNodePath(
    {
      ...session,
      title: nextTitle,
      updatedAt: now,
      rootNodeIds: nextRootIds,
      activeRootIndex: nextRootIndex,
      nodes: nextNodes,
    },
    id,
  );

  return { session: nextSession, node };
}

export function updateNode(
  session: ChatSession,
  nodeId: string,
  updater: (node: ChatNode) => ChatNode,
  touchSession = true,
): ChatSession {
  const existing = session.nodes[nodeId];
  if (!existing) {
    return session;
  }
  const updated = updater(existing);
  return {
    ...session,
    updatedAt: touchSession ? Math.max(session.updatedAt, updated.updatedAt) : session.updatedAt,
    nodes: {
      ...session.nodes,
      [nodeId]: updated,
    },
  };
}

/**
 * Non-destructively edits any previous user message by creating a new sibling user node
 * under the same `parentId`, keeping the original branch intact (FR-2.3).
 */
export function editUserMessageAsBranch(
  session: ChatSession,
  targetUserNodeId: string,
  newText: string,
  options?: {
    attachedQuotes?: AttachedQuoteItem[];
    attachedMentions?: AttachedMentionContext[];
    attachedCommands?: AttachedSlashCommand[];
    extraMediaRefs?: ContentPart[];
    now?: number;
  },
): { session: ChatSession; newUserNode: ChatNode } | null {
  const target = session.nodes[targetUserNodeId];
  if (!target || target.role !== "user") {
    return null;
  }
  const preservedNonMarkdown = target.parts.filter((p) => p.type !== "markdown");
  const nextParts: ContentPart[] = [];
  if (newText) {
    nextParts.push({ type: "markdown", text: newText });
  }
  nextParts.push(...preservedNonMarkdown, ...(options?.extraMediaRefs ?? []));
  if (nextParts.length === 0) {
    nextParts.push({ type: "markdown", text: "" });
  }
  const nextMentions =
    options && "attachedMentions" in options
      ? options.attachedMentions && options.attachedMentions.length > 0
        ? options.attachedMentions
        : undefined
      : target.attachedMentions;
  const nextCommands =
    options && "attachedCommands" in options
      ? options.attachedCommands && options.attachedCommands.length > 0
        ? options.attachedCommands
        : undefined
      : target.attachedCommands;
  const { session: nextSession, node } = appendNode(session, {
    parentId: target.parentId,
    role: "user",
    parts: nextParts,
    attachedQuotes: options?.attachedQuotes ?? target.attachedQuotes,
    attachedMentions: nextMentions,
    attachedCommands: nextCommands,
    ...(target.isolated ? { isolated: true } : {}),
    now: options?.now,
  });
  return { session: nextSession, newUserNode: node };
}

/**
 * Non-destructively creates a sibling assistant response node under the same parent user node
 * without overwriting previous assistant branches (FR-2.3).
 */
export function createRegenerateBranch(
  session: ChatSession,
  targetAssistantNodeId: string,
  options: {
    model?: string;
    reasoningEffort?: ReasoningEffort;
    now?: number;
  },
): {
  session: ChatSession;
  newAssistantNode: ChatNode;
  parentUserNode: ChatNode;
  promptPath: ChatNode[];
} | null {
  const target = session.nodes[targetAssistantNodeId];
  if (!target || target.role !== "assistant" || !target.parentId) {
    return null;
  }
  const parentUserNode = session.nodes[target.parentId];
  if (!parentUserNode) {
    return null;
  }
  const promptPath = getPathToNode(session, parentUserNode.id);
  const { session: nextSession, node: newAssistantNode } = appendNode(session, {
    parentId: parentUserNode.id,
    role: "assistant",
    text: "",
    model: options.model,
    reasoningEffort: options.reasoningEffort,
    ...(target.isolated || parentUserNode.isolated ? { isolated: true } : {}),
    now: options.now,
  });
  return {
    session: nextSession,
    newAssistantNode,
    parentUserNode,
    promptPath,
  };
}

/**
 * Switches between sibling branches (`< 2 / 3 >`) at `nodeId` and restores that sibling's
 * remembered descendant path via each descendant's `activeChildIndex` (FR-2.3).
 */
export function switchBranch(
  session: ChatSession,
  nodeId: string,
  target: { delta: -1 | 1 } | { index: number },
): ChatSession {
  const info = getSiblingInfo(session, nodeId);
  if (info.total <= 1) {
    return session;
  }
  const nextIndex =
    "delta" in target
      ? clampIndex(info.index + target.delta, info.total)
      : clampIndex(target.index, info.total);
  if (nextIndex === info.index) {
    return session;
  }
  const targetSiblingId = info.siblingIds[nextIndex];
  if (!targetSiblingId) {
    return session;
  }
  return activateNodePath(session, targetSiblingId);
}

/**
 * Appends a non-destructive compaction checkpoint node (`FR-2.8`).
 */
export function appendCompactionCheckpoint(
  session: ChatSession,
  afterNodeId: string | null,
  summary: string,
  meta: {
    tokensBefore: number;
    tokensAfter: number;
    model?: string;
    method?: import("../types").CompactionMethod;
    opaqueCompactionPayload?: string;
    now?: number;
  },
): { session: ChatSession; checkpointNode: ChatNode } {
  const { session: nextSession, node } = appendNode(session, {
    parentId: afterNodeId,
    role: "system",
    kind: "compaction",
    text: summary,
    compactedTokensBefore: meta.tokensBefore,
    compactedTokensAfter: meta.tokensAfter,
    model: meta.model,
    now: meta.now,
  });
  if (meta.method || meta.opaqueCompactionPayload) {
    const updatedNode: ChatNode = {
      ...node,
      ...(meta.method ? { compactionMethod: meta.method } : {}),
      ...(meta.opaqueCompactionPayload
        ? { opaqueCompactionPayload: meta.opaqueCompactionPayload }
        : {}),
    };
    return {
      session: {
        ...nextSession,
        nodes: {
          ...nextSession.nodes,
          [node.id]: updatedNode,
        },
      },
      checkpointNode: updatedNode,
    };
  }
  return { session: nextSession, checkpointNode: node };
}

/**
 * Minimum conversation-history token count before real API prompt usage (which may be
 * dominated by a static native PDF upload) can trigger auto-compaction ahead of the
 * local text estimate. Prevents compacting tiny two-line greetings.
 */
const MIN_CONVERSATION_TOKENS_FOR_API_USAGE_COMPACT = 600;

/**
 * Returns the latest non-error assistant turn's single-turn persisted context footprint
 * recorded *after* the most recent compaction checkpoint on `activePath`, or `0` if no
 * post-compaction turn has reliable single-turn API usage yet.
 *
 * Uses `usage.contextTokens` (first-step base prompt + saved reply tokens) so multi-step
 * agent tool loops (whose cumulative billing `usage.inputTokens` sums 10+ steps into 500k+
 * tokens even on a 20k context window) never falsely trigger premature auto-compaction.
 */
export function getLatestPostCompactionUsageTokens(activePath: ChatNode[]): number {
  let lastCompactionIdx = -1;
  for (let i = activePath.length - 1; i >= 0; i -= 1) {
    if (activePath[i]?.kind === "compaction") {
      lastCompactionIdx = i;
      break;
    }
  }
  for (let i = activePath.length - 1; i > lastCompactionIdx; i -= 1) {
    const node = activePath[i];
    if (!node || node.kind === "compaction" || node.role !== "assistant" || node.error) {
      continue;
    }
    if (node.usage) {
      if (typeof node.usage.contextTokens === "number" && node.usage.contextTokens > 0) {
        return node.usage.contextTokens;
      }
      // Legacy nodes saved before `usage.contextTokens` existed: only trust raw `inputTokens`
      // when NO tool calls ran on that turn (multi-tool turns stored cumulative billed inputTokens).
      const hadToolActivities = (node.toolActivities?.length ?? 0) > 0;
      if (!hadToolActivities && node.usage.inputTokens > 0) {
        return node.usage.inputTokens + Math.max(0, node.usage.outputTokens ?? 0);
      }
    }
  }
  return 0;
}

/**
 * Resolves the effective active context token count used to decide auto-compaction:
 * - Always accounts for the same total budget shown in `ContextBudgetBar`
 *   (`implicitPaperTokens + attachedTokens + conversationTokens`).
 * - Also incorporates actual post-compaction single-turn API context usage (`usage.contextTokens`)
 *   plus any newly attached/unsent turn tokens when real conversation history is substantial
 *   (`>= 600` tokens), so native PDFs and images trigger compaction accurately without ever
 *   being inflated by cumulative multi-step tool billing counts.
 */
export function resolveAutoCompactContextTokens(params: {
  activePath: ChatNode[];
  conversationTokens: number;
  implicitPaperTokens?: number;
  attachedTokens?: number;
}): number {
  const convTokens = Math.max(0, params.conversationTokens);
  const attached = Math.max(0, params.attachedTokens ?? 0);
  const estimatedTotal =
    convTokens + Math.max(0, params.implicitPaperTokens ?? 0) + attached;

  if (convTokens >= MIN_CONVERSATION_TOKENS_FOR_API_USAGE_COMPACT) {
    const latestApiTokens = getLatestPostCompactionUsageTokens(params.activePath);
    if (latestApiTokens > 0) {
      return Math.max(estimatedTotal, latestApiTokens + attached);
    }
  }
  return estimatedTotal;
}

/**
 * Determines whether the active conversation path has grown long enough to trigger
 * automatic non-destructive context compaction.
 */
export function shouldAutoCompactBranch(
  activePath: ChatNode[],
  contextTokens: number,
  maxContextTokens: number,
  thresholdRatio = DEFAULT_AUTO_COMPACT_THRESHOLD_PCT / 100,
): boolean {
  const safeThresholdRatio =
    Number.isFinite(thresholdRatio) && thresholdRatio > 0
      ? Math.min(
          MAX_AUTO_COMPACT_THRESHOLD_PCT / 100,
          Math.max(MIN_AUTO_COMPACT_THRESHOLD_PCT / 100, thresholdRatio),
        )
      : DEFAULT_AUTO_COMPACT_THRESHOLD_PCT / 100;
  if (maxContextTokens <= 0 || contextTokens < maxContextTokens * safeThresholdRatio) {
    return false;
  }
  let lastCompactionIdx = -1;
  for (let i = activePath.length - 1; i >= 0; i -= 1) {
    if (activePath[i]?.kind === "compaction") {
      lastCompactionIdx = i;
      break;
    }
  }
  const turnsSinceCompaction = activePath
    .slice(lastCompactionIdx + 1)
    .filter((n) => n.kind !== "compaction" && (n.role === "user" || n.role === "assistant"));
  if (turnsSinceCompaction.length >= 4) {
    return true;
  }
  // If a single exchange (2 messages) already fills the budget with conversation text alone,
  // allow compaction immediately without waiting for a second turn.
  if (turnsSinceCompaction.length >= 2) {
    return estimateActivePathTokens(activePath) >= maxContextTokens * safeThresholdRatio;
  }
  return false;
}

/**
 * Collects every `media_ref` asset ID still referenced across all remaining sessions in a store
 * so orphaned media blobs in `storage/<ATT_KEY>/media/` can be pruned when a session is deleted.
 */
export function collectReferencedMediaAssetIds(store: PaperChatStore): Set<string> {
  const referenced = new Set<string>();
  for (const session of Object.values(store.sessions)) {
    for (const node of Object.values(session.nodes)) {
      for (const part of node.parts) {
        if ((part.type === "media_ref" || part.type === "file_ref") && part.assetId) {
          referenced.add(part.assetId);
        } else if (part.type === "xray_card" && part.payload.imageAssetId) {
          referenced.add(part.payload.imageAssetId);
        }
      }
    }
  }
  return referenced;
}

const OPENAI_OPAQUE_COMPACTION_PLACEHOLDER_RE =
  /^Conversation context compacted natively via OpenAI/i;

function summarizeClarificationForContext(clar: ClarificationRequest): string | null {
  if (clar.status === "pending" || clar.status === "cancelled") {
    return null;
  }
  if (clar.status === "skipped") {
    return `[Clarification "${clar.title}": user skipped and asked Prism to proceed with defaults]`;
  }
  const answers = clar.answers ?? [];
  if (answers.length === 0) return null;
  const qById = new Map(clar.questions.map((q) => [q.id, q]));
  const items: string[] = [];
  for (const ans of answers) {
    const q = qById.get(ans.questionId);
    const label = q?.header || q?.question || ans.questionId;
    const chosen: string[] = [...(ans.selectedLabels ?? [])];
    if (ans.otherText?.trim()) {
      chosen.push(ans.otherText.trim());
    }
    if (chosen.length > 0) {
      items.push(`${label}: ${chosen.join(", ")}`);
    }
  }
  if (items.length === 0) return null;
  return `[Clarification Q&A resolved with user: ${items.join("; ")}]`;
}

function summarizeSettledProposalForContext(proposal: ApprovalProposal): string | null {
  if (
    proposal.status !== "committed" &&
    proposal.status !== "rejected" &&
    proposal.status !== "undone"
  ) {
    return null;
  }
  const statusTag =
    proposal.status === "committed"
      ? proposal.autoApplied
        ? "auto-applied"
        : "approved & applied"
      : proposal.status === "undone"
        ? "reverted via Undo"
        : "rejected by user";

  if (proposal.kind === "mcp_tool_call" && proposal.mcpToolCall) {
    const { serverName, toolName, resultContent, isError } = proposal.mcpToolCall;
    const header = `[Action (${statusTag}) — External MCP ${serverName}.${toolName}${isError ? " (error)" : ""}]`;
    if (proposal.status === "committed" && resultContent?.trim()) {
      const clipped = resultContent.trim().slice(0, 1200);
      return `${header}\n${clipped}${resultContent.trim().length > 1200 ? "…" : ""}`;
    }
    return header;
  }

  if (proposal.kind === "import_paper") {
    if (proposal.status === "committed") {
      const imported = (proposal.paperImports ?? [])
        .filter((p) => p.selected !== false)
        .map((p) =>
          p.importedItemKey ? `"${p.title}" (itemKey: ${p.importedItemKey})` : `"${p.title}"`,
        );
      if (imported.length > 0) {
        return `[Action (${statusTag}) — Imported papers into Zotero: ${imported.join(", ")}]`;
      }
    }
    return `[Action (${statusTag}) — ${proposal.title}]`;
  }

  if (proposal.kind === "create_note") {
    const noteTitle = proposal.noteCreate?.title || proposal.title;
    const noteKey =
      proposal.status === "committed" && proposal.undoSnapshot?.kind === "create_note"
        ? proposal.undoSnapshot.createdNoteKey
        : undefined;
    return `[Action (${statusTag}) — Create Zotero note "${noteTitle}"${noteKey ? ` (noteKey: ${noteKey})` : ""}]`;
  }

  if (proposal.kind === "attach_file") {
    const fileName = proposal.fileAttach?.filename || proposal.title;
    const attachedKey =
      proposal.status === "committed"
        ? (proposal.fileAttach?.attachedItemKey ??
          (proposal.undoSnapshot?.kind === "attach_file"
            ? proposal.undoSnapshot.createdAttachmentKey
            : undefined))
        : undefined;
    const targetDesc = proposal.fileAttach?.standalone
      ? "standalone Zotero item"
      : proposal.fileAttach?.targetPaperTitle
        ? `"${proposal.fileAttach.targetPaperTitle}"`
        : "Zotero item";
    return `[Action (${statusTag}) — Attach file "${fileName}" to ${targetDesc}${attachedKey ? ` (attachmentKey: ${attachedKey})` : ""}]`;
  }

  const countSuffix =
    proposal.status === "committed" && typeof proposal.appliedCount === "number"
      ? ` (${proposal.appliedCount} applied)`
      : "";
  return `[Action (${statusTag}) — ${proposal.title}${countSuffix}]`;
}

export interface BuildLlmHistoryOptions {
  /**
   * Whether the target provider can consume OpenAI `/responses/compact` encrypted payloads.
   * When `false` (Claude, Gemini, OpenRouter, Ollama, DeepSeek, etc.), OpenAI-only encrypted
   * checkpoints without a real human-readable summary are transparently bypassed so prior
   * non-destructive turns remain visible across model switches.
   */
  allowOpaqueCompaction?: boolean;
  /** Maximum number of most recent assistant-generated images to re-inject as live pixels on following user turns. */
  maxAssistantImages?: number;
}

/**
 * Derives the linear LLM prompt message list from an active branch path, respecting the
 * latest compatible compaction checkpoint along that path and preserving ALL multimodal
 * context (user images, assistant-generated images, uploaded PDFs & text files, audio
 * transcripts, historical quotes/mentions, clarification Q&A, and settled tool outcomes)
 * so switching to ANY model preserves full conversation context (FR-2.2 & FR-2.8).
 */
export function buildLlmHistoryFromPath(
  path: ChatNode[],
  mediaResolver?: (assetId: string) => { mimeType: string; dataBase64: string } | null,
  options?: BuildLlmHistoryOptions,
): LlmChatMessage[] {
  const allowOpaqueCompaction = options?.allowOpaqueCompaction !== false;
  const maxAssistantImages = options?.maxAssistantImages ?? 6;

  let lastCompactionIdx = -1;
  for (let i = path.length - 1; i >= 0; i -= 1) {
    const candidate = path[i];
    if (candidate?.kind !== "compaction") continue;
    const summaryText = getNodeMarkdownText(candidate).trim();
    const isOpaqueOnly =
      Boolean(candidate.opaqueCompactionPayload) &&
      (!summaryText || OPENAI_OPAQUE_COMPACTION_PLACEHOLDER_RE.test(summaryText));
    if (!allowOpaqueCompaction && isOpaqueOnly) {
      // Cannot decrypt OpenAI encrypted compaction on non-OpenAI providers; keep searching earlier
      // readable checkpoints or replay full non-destructive history cleanly!
      continue;
    }
    lastCompactionIdx = i;
    break;
  }

  const out: LlmChatMessage[] = [];
  if (lastCompactionIdx >= 0) {
    const checkpoint = path[lastCompactionIdx]!;
    const summaryText = getNodeMarkdownText(checkpoint).trim();
    if (checkpoint.opaqueCompactionPayload && allowOpaqueCompaction) {
      out.push({
        role: "assistant",
        parts: [
          { type: "compaction", encryptedContent: checkpoint.opaqueCompactionPayload },
          ...(summaryText ? [{ type: "text" as const, text: summaryText }] : []),
        ],
      });
    } else if (summaryText) {
      out.push({
        role: "user",
        parts: [
          {
            type: "text",
            text: `[Compacted conversation summary from earlier turns]\n${summaryText}`,
          },
        ],
      });
      out.push({
        role: "assistant",
        parts: [{ type: "text", text: "Understood. Continuing from the compacted context." }],
      });
    }
  }

  const sliceStart = lastCompactionIdx >= 0 ? lastCompactionIdx + 1 : 0;

  // Identify the most recent assistant-generated image asset IDs eligible for live visual pixel
  // carry-over onto subsequent user turns so vision models on ANY provider can inspect prior figures.
  const assistantImageIdsToHydrate = new Set<string>();
  if (maxAssistantImages > 0) {
    for (let i = path.length - 1; i >= sliceStart && assistantImageIdsToHydrate.size < maxAssistantImages; i -= 1) {
      const n = path[i];
      if (!n || n.role !== "assistant" || n.kind === "compaction") continue;
      for (let j = n.parts.length - 1; j >= 0 && assistantImageIdsToHydrate.size < maxAssistantImages; j -= 1) {
        const part = n.parts[j];
        if (part?.type === "media_ref" && !part.mimeType.toLowerCase().startsWith("audio/")) {
          assistantImageIdsToHydrate.add(part.assetId);
        }
      }
      for (
        let j = (n.ephemeralImages?.length ?? 0) - 1;
        j >= 0 && assistantImageIdsToHydrate.size < maxAssistantImages;
        j -= 1
      ) {
        const eImg = n.ephemeralImages?.[j];
        const key = eImg?.assetId || `ephem:${n.id}:${j}`;
        assistantImageIdsToHydrate.add(key);
      }
    }
  }

  let pendingAssistantVisuals: Array<{
    label: string;
    mimeType: string;
    dataBase64: string;
  }> = [];

  for (let i = sliceStart; i < path.length; i += 1) {
    const node = path[i];
    if (!node || node.kind === "compaction") {
      continue;
    }
    if (node.role !== "user" && node.role !== "assistant") {
      continue;
    }

    const parts: LlmChatMessage["parts"] = [];

    // Carry over assistant-generated images from the immediately preceding assistant turn(s)
    // onto this user turn so ALL vision providers (Claude, OpenAI, Gemini, Ollama, OpenRouter)
    // can inspect generated diagrams without violating assistant-turn image restrictions.
    if (node.role === "user" && pendingAssistantVisuals.length > 0) {
      for (const vis of pendingAssistantVisuals) {
        parts.push({ type: "text", text: vis.label });
        parts.push({
          type: "image",
          mimeType: vis.mimeType,
          dataBase64: vis.dataBase64,
        });
      }
      pendingAssistantVisuals = [];
    }

    const isHistoricalTurn = i < path.length - 1;

    // On earlier user turns, preserve attached quotes and @mention context inline so switched
    // models retain exact grounding for prior questions.
    if (node.role === "user" && isHistoricalTurn) {
      if (node.attachedQuotes && node.attachedQuotes.length > 0) {
        for (const q of node.attachedQuotes) {
          const qText = q.text.trim();
          if (!qText) continue;
          const label =
            q.sourceKind === "assistant" || q.sourceNodeId
              ? "[Quoted from earlier Prism reply]"
              : `[Quoted excerpt${q.pageNumber ? ` (p. ${q.pageNumber})` : ""}]`;
          parts.push({
            type: "text",
            text: `${label}:\n> ${qText.slice(0, 2000)}`,
          });
        }
      }
      if (node.attachedMentions && node.attachedMentions.length > 0) {
        const mentionLabels = node.attachedMentions
          .map((m) => (m.key ? `@${m.label} (${m.kind}:${m.key})` : `@${m.label}`))
          .join(", ");
        parts.push({ type: "text", text: `[Referenced context: ${mentionLabels}]` });
      }
    }

    const text = getNodeMarkdownText(node).trim();
    if (text) {
      parts.push({ type: "text", text });
    }

    const handledAssetIds = new Set<string>();

    for (const part of node.parts) {
      if (part.type === "media_ref") {
        handledAssetIds.add(part.assetId);
        const resolved = mediaResolver ? mediaResolver(part.assetId) : null;
        const mime = (resolved?.mimeType || part.mimeType || "").toLowerCase();
        if (mime.startsWith("audio/")) {
          if (resolved || mediaResolver) {
            const caption = part.caption?.trim();
            parts.push({
              type: "text",
              text: caption ? `[Audio: ${caption}]` : "[Audio clip attached]",
            });
          } else {
            const caption = part.caption?.trim();
            parts.push({
              type: "text",
              text: caption ? `[Audio: ${caption}]` : "[Audio clip attached]",
            });
          }
        } else if (node.role === "assistant") {
          const caption = part.caption?.trim();
          const modelTag = part.model
            ? ` (${part.provider ? `${part.provider} · ` : ""}${part.model})`
            : "";
          parts.push({
            type: "text",
            text: caption
              ? `[Generated image${modelTag}: ${caption}]`
              : `[Generated image${modelTag}]`,
          });
          if (resolved && assistantImageIdsToHydrate.has(part.assetId)) {
            pendingAssistantVisuals.push({
              label: `[Visual reference — image generated in previous assistant turn${modelTag}${caption ? `: ${caption}` : ""}]`,
              mimeType: resolved.mimeType,
              dataBase64: resolved.dataBase64,
            });
          }
        } else if (resolved) {
          parts.push({
            type: "image",
            mimeType: resolved.mimeType,
            dataBase64: resolved.dataBase64,
          });
        } else {
          // Preserve textual awareness even when binary resolver is absent (e.g. compaction)
          const caption = part.caption?.trim();
          if (caption || part.mimeType) {
            parts.push({
              type: "text",
              text: caption
                ? `[Attached image: ${caption}]`
                : `[Attached image (${part.mimeType})]`,
            });
          }
        }
      } else if (part.type === "xray_card") {
        const xrayMd = exportXRayPayloadToMarkdown(part.payload);
        if (xrayMd && (!text || !text.includes(part.payload.title))) {
          parts.push({ type: "text", text: xrayMd });
        }
      } else if (part.type === "paper_diff_card") {
        const diffMd = exportPaperDiffToMarkdown(part.payload);
        if (diffMd && (!text || !text.includes(part.payload.coreDelta))) {
          parts.push({ type: "text", text: diffMd });
        }
      } else if (part.type === "research_gaps_card") {
        const gapMd = exportResearchGapsToMarkdown(part.payload).markdown;
        if (gapMd && (!text || !text.includes(part.payload.title))) {
          parts.push({ type: "text", text: gapMd });
        }
      } else if (part.type === "preprint_upgrade_card") {
        const upMd = exportPreprintUpgradesToMarkdown(part.payload);
        if (upMd && (!text || !text.includes(part.payload.title))) {
          parts.push({ type: "text", text: upMd });
        }
      } else if (part.type === "reading_queue_card") {
        const rqMd = exportReadingQueueToMarkdown(part.payload);
        if (rqMd && (!text || !text.includes(part.payload.title))) {
          parts.push({ type: "text", text: rqMd });
        }
      } else if (part.type === "guided_read_card") {
        const grMd = exportGuidedReadToMarkdown(part.payload);
        if (grMd && (!text || !text.includes(part.payload.paperTitle))) {
          parts.push({ type: "text", text: grMd });
        }
      } else if (part.type === "reading_path_card") {
        const rpMd = exportReadingPathToMarkdown(part.payload);
        if (rpMd && (!text || !text.includes(part.payload.targetTitle))) {
          parts.push({ type: "text", text: rpMd });
        }
      } else if (part.type === "file_ref") {
        handledAssetIds.add(part.assetId);
        const isAssistantFile = part.source === "assistant" || node.role === "assistant";
        if (part.kind === "text") {
          let content = part.textContent?.trim();
          if (!content && mediaResolver) {
            const resolved = mediaResolver(part.assetId);
            if (resolved?.dataBase64 && resolved.dataBase64.length <= 450_000) {
              try {
                const binary = atob(resolved.dataBase64);
                const bytes = new Uint8Array(binary.length);
                for (let bIdx = 0; bIdx < binary.length; bIdx += 1) {
                  bytes[bIdx] = binary.charCodeAt(bIdx);
                }
                content = new TextDecoder("utf-8", { fatal: false })
                  .decode(bytes)
                  .trim()
                  .slice(0, 32_000);
              } catch {
                content = undefined;
              }
            }
          }
          const label = isAssistantFile ? "Generated file" : "Attached file";
          if (content) {
            parts.push({
              type: "text",
              text: `[${label}: ${part.name} (${part.mimeType})]\n\`\`\`\n${content}\n\`\`\``,
            });
          } else {
            parts.push({
              type: "text",
              text: `[${label}: ${part.name} (${part.mimeType})]`,
            });
          }
        } else if (part.kind === "pdf") {
          const resolved = mediaResolver ? mediaResolver(part.assetId) : null;
          if (resolved?.dataBase64 && node.role === "user") {
            parts.push({
              type: "pdf_document",
              filename: part.name,
              title: part.name,
              dataBase64: resolved.dataBase64,
              cacheControl: false,
            });
          } else {
            parts.push({
              type: "text",
              text: isAssistantFile
                ? `[Generated PDF file: ${part.name}]`
                : `[Attached PDF: ${part.name}]`,
            });
          }
        } else {
          parts.push({
            type: "text",
            text: isAssistantFile
              ? `[Generated file: ${part.name} (${part.mimeType})]`
              : `[Attached file: ${part.name} (${part.mimeType})]`,
          });
        }
      }
    }

    // Fallback for any in-memory unmaterialized ephemeral media on a recent node
    if (node.ephemeralImages && node.ephemeralImages.length > 0) {
      node.ephemeralImages.forEach((img, idx) => {
        const assetKey = img.assetId || `ephem:${node.id}:${idx}`;
        if (img.assetId && handledAssetIds.has(img.assetId)) return;
        const caption = img.caption?.trim();
        const modelTag = img.model
          ? ` (${img.provider ? `${img.provider} · ` : ""}${img.model})`
          : "";
        if (node.role === "assistant") {
          parts.push({
            type: "text",
            text: caption
              ? `[Generated image${modelTag}: ${caption}]`
              : `[Generated image${modelTag}]`,
          });
          if (assistantImageIdsToHydrate.has(assetKey)) {
            pendingAssistantVisuals.push({
              label: `[Visual reference — image generated in previous assistant turn${modelTag}${caption ? `: ${caption}` : ""}]`,
              mimeType: img.mimeType,
              dataBase64: img.dataBase64,
            });
          }
        } else {
          parts.push({
            type: "image",
            mimeType: img.mimeType,
            dataBase64: img.dataBase64,
          });
        }
      });
    }

    if (node.ephemeralAudios && node.ephemeralAudios.length > 0) {
      for (const aud of node.ephemeralAudios) {
        if (aud.assetId && handledAssetIds.has(aud.assetId)) continue;
        const transcript = aud.transcript?.trim();
        parts.push({
          type: "text",
          text: transcript ? `[Audio: ${transcript}]` : "[Audio clip attached]",
        });
      }
    }

    // Preserve settled clarification Q&A and settled tool/approval outcomes on historical assistant turns
    if (node.role === "assistant") {
      for (const clar of node.clarifications ?? []) {
        const summary = summarizeClarificationForContext(clar);
        if (summary) {
          parts.push({ type: "text", text: summary });
        }
      }
      for (const prop of node.proposals ?? []) {
        const summary = summarizeSettledProposalForContext(prop);
        if (summary) {
          parts.push({ type: "text", text: summary });
        }
      }
    }

    if (parts.length > 0) {
      out.push({ role: node.role, parts });
    }
  }

  return out;
}

const historicalNodeTokenCache = new WeakMap<ChatNode, number>();
const terminalNodeTokenCache = new WeakMap<ChatNode, number>();
const TOKEN_ESTIMATE_SENTINEL_NODE: ChatNode = {
  id: "__prism_tok_sentinel__",
  parentId: null,
  role: "assistant",
  parts: [],
  childrenIds: [],
  activeChildIndex: 0,
  createdAt: 0,
  updatedAt: 0,
};

function sumLlmHistoryTextTokens(history: LlmChatMessage[]): number {
  let total = 0;
  for (const msg of history) {
    for (const part of msg.parts) {
      if (part.type === "text") {
        total += estimateTokens(part.text);
      }
    }
  }
  return total;
}

export function estimateActivePathTokens(path: ChatNode[]): number {
  if (path.length === 0) return 0;

  let lastCompactionIdx = -1;
  for (let i = path.length - 1; i >= 0; i -= 1) {
    if (path[i]?.kind === "compaction") {
      lastCompactionIdx = i;
      break;
    }
  }
  const sliceStart = lastCompactionIdx >= 0 ? lastCompactionIdx + 1 : 0;

  // When any assistant turn carries in-memory ephemeralImages, cross-turn visual carry-over
  // can add synthetic text labels to the next user turn; fall back to full path computation.
  for (let i = sliceStart; i < path.length; i += 1) {
    const node = path[i];
    if (node?.role === "assistant" && node.ephemeralImages && node.ephemeralImages.length > 0) {
      return sumLlmHistoryTextTokens(buildLlmHistoryFromPath(path));
    }
  }

  let total = 0;
  if (lastCompactionIdx >= 0) {
    const checkpoint = path[lastCompactionIdx]!;
    let cached = historicalNodeTokenCache.get(checkpoint);
    if (cached === undefined) {
      cached = sumLlmHistoryTextTokens(buildLlmHistoryFromPath([checkpoint]));
      historicalNodeTokenCache.set(checkpoint, cached);
    }
    total += cached;
  }

  for (let i = sliceStart; i < path.length; i += 1) {
    const node = path[i];
    if (!node || node.kind === "compaction") continue;
    const isHistorical = i < path.length - 1;
    const cache = isHistorical ? historicalNodeTokenCache : terminalNodeTokenCache;
    let cached = cache.get(node);
    if (cached === undefined) {
      const singlePath = isHistorical ? [node, TOKEN_ESTIMATE_SENTINEL_NODE] : [node];
      cached = sumLlmHistoryTextTokens(buildLlmHistoryFromPath(singlePath));
      cache.set(node, cached);
    }
    total += cached;
  }

  return total;
}

function mergeOrderedUniqueIds(a: string[], b: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of a) {
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of b) {
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function mergeNodePartsPreservingMedia(
  primaryParts: ContentPart[],
  secondaryParts: ContentPart[],
): ContentPart[] {
  const seenMediaIds = new Set<string>();
  const seenCropKeys = new Set<string>();
  const seenXRayIds = new Set<string>();
  const seenDiffIds = new Set<string>();
  const gapIdxById = new Map<string, number>();
  const seenPreprintIds = new Set<string>();
  const seenQueueIds = new Set<string>();
  const seenGuidedReadIds = new Set<string>();
  const seenReadingPathIds = new Set<string>();
  const cropKey = (p: Extract<ContentPart, { type: "pdf_crop_ref" }>): string =>
    `${p.attachmentKey}:${p.pageIndex}:${p.rect.join(",")}`;
  const out: ContentPart[] = [];
  for (const part of primaryParts) {
    if (part.type === "media_ref" || part.type === "file_ref") {
      if (seenMediaIds.has(part.assetId)) continue;
      seenMediaIds.add(part.assetId);
    } else if (part.type === "pdf_crop_ref") {
      const k = cropKey(part);
      if (seenCropKeys.has(k)) continue;
      seenCropKeys.add(k);
    } else if (part.type === "xray_card") {
      if (seenXRayIds.has(part.payload.id)) continue;
      seenXRayIds.add(part.payload.id);
    } else if (part.type === "paper_diff_card") {
      if (seenDiffIds.has(part.payload.id)) continue;
      seenDiffIds.add(part.payload.id);
    } else if (part.type === "research_gaps_card") {
      if (gapIdxById.has(part.payload.id)) continue;
      gapIdxById.set(part.payload.id, out.length);
    } else if (part.type === "preprint_upgrade_card") {
      if (seenPreprintIds.has(part.payload.id)) continue;
      seenPreprintIds.add(part.payload.id);
    } else if (part.type === "reading_queue_card") {
      if (seenQueueIds.has(part.payload.id)) continue;
      seenQueueIds.add(part.payload.id);
    } else if (part.type === "guided_read_card") {
      if (seenGuidedReadIds.has(part.payload.id)) continue;
      seenGuidedReadIds.add(part.payload.id);
    } else if (part.type === "reading_path_card") {
      if (seenReadingPathIds.has(part.payload.id)) continue;
      seenReadingPathIds.add(part.payload.id);
    }
    out.push(part);
  }
  for (const part of secondaryParts) {
    if ((part.type === "media_ref" || part.type === "file_ref") && !seenMediaIds.has(part.assetId)) {
      seenMediaIds.add(part.assetId);
      out.push(part);
    } else if (part.type === "pdf_crop_ref") {
      const k = cropKey(part);
      if (!seenCropKeys.has(k)) {
        seenCropKeys.add(k);
        out.push(part);
      }
    } else if (part.type === "xray_card" && !seenXRayIds.has(part.payload.id)) {
      seenXRayIds.add(part.payload.id);
      out.push(part);
    } else if (part.type === "paper_diff_card" && !seenDiffIds.has(part.payload.id)) {
      seenDiffIds.add(part.payload.id);
      out.push(part);
    } else if (part.type === "research_gaps_card") {
      const existingIdx = gapIdxById.get(part.payload.id);
      if (existingIdx === undefined) {
        gapIdxById.set(part.payload.id, out.length);
        out.push(part);
      } else {
        const existing = out[existingIdx];
        if (
          existing &&
          existing.type === "research_gaps_card" &&
          part.payload.proposalDraft &&
          (!existing.payload.proposalDraft ||
            part.payload.proposalDraft.generatedAt > existing.payload.proposalDraft.generatedAt)
        ) {
          out[existingIdx] = {
            type: "research_gaps_card",
            payload: {
              ...existing.payload,
              proposalDraft: part.payload.proposalDraft,
              updatedAt: Math.max(existing.payload.updatedAt, part.payload.updatedAt),
            },
          };
        }
      }
    } else if (part.type === "preprint_upgrade_card" && !seenPreprintIds.has(part.payload.id)) {
      seenPreprintIds.add(part.payload.id);
      out.push(part);
    } else if (part.type === "reading_queue_card" && !seenQueueIds.has(part.payload.id)) {
      seenQueueIds.add(part.payload.id);
      out.push(part);
    } else if (part.type === "guided_read_card" && !seenGuidedReadIds.has(part.payload.id)) {
      seenGuidedReadIds.add(part.payload.id);
      out.push(part);
    } else if (part.type === "reading_path_card" && !seenReadingPathIds.has(part.payload.id)) {
      seenReadingPathIds.add(part.payload.id);
      out.push(part);
    }
  }
  return out;
}

function mergeToolActivitiesById(
  primaryTools?: ToolActivityRecord[],
  secondaryTools?: ToolActivityRecord[],
): ToolActivityRecord[] | undefined {
  if (!primaryTools?.length && !secondaryTools?.length) return undefined;
  const byId = new Map<string, ToolActivityRecord>();
  const rankStatus = (s: ToolActivityRecord["status"]): number =>
    s === "done" || s === "error" ? 1 : 0;

  for (const act of secondaryTools ?? []) {
    byId.set(act.id, act);
  }
  for (const act of primaryTools ?? []) {
    const existing = byId.get(act.id);
    if (!existing) {
      byId.set(act.id, act);
      continue;
    }
    const mergedCodeExec =
      existing.codeExecution || act.codeExecution
        ? {
            ...(existing.codeExecution ?? {}),
            ...(act.codeExecution ?? {}),
          }
        : undefined;
    const status =
      rankStatus(act.status) >= rankStatus(existing.status) ? act.status : existing.status;
    byId.set(act.id, {
      ...existing,
      ...act,
      status,
      ...(mergedCodeExec ? { codeExecution: mergedCodeExec } : {}),
    });
  }
  return Array.from(byId.values());
}

function mergeProposalsById(
  primaryProposals?: ApprovalProposal[],
  secondaryProposals?: ApprovalProposal[],
): ApprovalProposal[] | undefined {
  if (!primaryProposals?.length && !secondaryProposals?.length) return undefined;
  const byId = new Map<string, ApprovalProposal>();
  const rankStatus = (s: ApprovalProposal["status"]): number =>
    s === "committed" || s === "undone" || s === "rejected" ? 2 : s === "applying" ? 1 : 0;

  for (const p of secondaryProposals ?? []) {
    byId.set(p.id, p);
  }
  for (const p of primaryProposals ?? []) {
    const existing = byId.get(p.id);
    if (!existing) {
      byId.set(p.id, p);
      continue;
    }
    if (
      p.updatedAt > existing.updatedAt ||
      (p.updatedAt === existing.updatedAt && rankStatus(p.status) >= rankStatus(existing.status))
    ) {
      byId.set(p.id, p);
    }
  }
  return Array.from(byId.values());
}

function mergeClarificationsById(
  primaryClarifications?: ClarificationRequest[],
  secondaryClarifications?: ClarificationRequest[],
): ClarificationRequest[] | undefined {
  if (!primaryClarifications?.length && !secondaryClarifications?.length) return undefined;
  const byId = new Map<string, ClarificationRequest>();
  const rankStatus = (s: ClarificationRequest["status"]): number =>
    s === "answered" || s === "skipped" ? 2 : s === "cancelled" ? 1 : 0;

  for (const c of secondaryClarifications ?? []) {
    byId.set(c.id, c);
  }
  for (const c of primaryClarifications ?? []) {
    const existing = byId.get(c.id);
    if (!existing) {
      byId.set(c.id, c);
      continue;
    }
    if (
      c.updatedAt > existing.updatedAt ||
      (c.updatedAt === existing.updatedAt && rankStatus(c.status) >= rankStatus(existing.status))
    ) {
      byId.set(c.id, c);
    }
  }
  return Array.from(byId.values());
}

function mergeNode(localNode: ChatNode, remoteNode: ChatNode): ChatNode {
  const primary = remoteNode.updatedAt > localNode.updatedAt ? remoteNode : localNode;
  const secondary = primary === remoteNode ? localNode : remoteNode;
  const mergedChildrenIds = mergeOrderedUniqueIds(localNode.childrenIds, remoteNode.childrenIds);

  // Preserve the active child chosen by whichever copy was updated most recently
  const primaryActiveChildId = primary.childrenIds[primary.activeChildIndex];
  const resolvedIndex = primaryActiveChildId
    ? Math.max(0, mergedChildrenIds.indexOf(primaryActiveChildId))
    : Math.max(0, mergedChildrenIds.length - 1);

  const mergedProposals = mergeProposalsById(primary.proposals, secondary.proposals);
  const mergedClarifications = mergeClarificationsById(
    primary.clarifications,
    secondary.clarifications,
  );
  const mergedTools = mergeToolActivitiesById(primary.toolActivities, secondary.toolActivities);
  const mergedRadar = (() => {
    const pRadar = primary.contradictionRadar;
    const sRadar = secondary.contradictionRadar;
    if (!pRadar && !sRadar) return undefined;
    if (pRadar && !sRadar) return pRadar;
    if (!pRadar && sRadar) return sRadar;
    if (pRadar && sRadar && pRadar.id === sRadar.id && !pRadar.draftParagraph && sRadar.draftParagraph) {
      return {
        ...pRadar,
        draftParagraph: sRadar.draftParagraph,
        updatedAt: Math.max(pRadar.updatedAt, sRadar.updatedAt),
      };
    }
    return pRadar!.updatedAt >= sRadar!.updatedAt ? pRadar : sRadar;
  })();

  // Conflict-free LWW merge for per-node pinned findings (`FR-23.3`)
  const localPinTs = localNode.pinnedUpdatedAt ?? (localNode.pinned ? localNode.updatedAt : 0);
  const remotePinTs = remoteNode.pinnedUpdatedAt ?? (remoteNode.pinned ? remoteNode.updatedAt : 0);
  const mergedPinnedUpdatedAt = Math.max(
    localNode.pinnedUpdatedAt ?? 0,
    remoteNode.pinnedUpdatedAt ?? 0,
  );
  let mergedPinned: boolean | undefined;
  if (localPinTs !== remotePinTs) {
    mergedPinned = remotePinTs > localPinTs ? Boolean(remoteNode.pinned) : Boolean(localNode.pinned);
  } else if (localNode.pinned || remoteNode.pinned) {
    mergedPinned = true;
  }

  const mergedMathAudit = (() => {
    const pAudit = primary.mathAudit;
    const sAudit = secondary.mathAudit;
    if (!pAudit && !sAudit) return undefined;
    if (pAudit && !sAudit) return pAudit;
    if (!pAudit && sAudit) return sAudit;
    return pAudit!.updatedAt >= sAudit!.updatedAt ? pAudit : sAudit;
  })();
  const mergedToyRepro = (() => {
    const pToy = primary.toyRepro;
    const sToy = secondary.toyRepro;
    if (!pToy && !sToy) return undefined;
    if (pToy && !sToy) return pToy;
    if (!pToy && sToy) return sToy;
    return pToy!.updatedAt >= sToy!.updatedAt ? pToy : sToy;
  })();
  const mergedCodeBridge = (() => {
    const pCb = primary.codeBridge;
    const sCb = secondary.codeBridge;
    if (!pCb && !sCb) return undefined;
    if (pCb && !sCb) return pCb;
    if (!pCb && sCb) return sCb;
    return pCb!.updatedAt >= sCb!.updatedAt ? pCb : sCb;
  })();
  const mergedDeepResearch = (() => {
    const pDr = primary.deepResearch;
    const sDr = secondary.deepResearch;
    if (!pDr && !sDr) return undefined;
    if (pDr && !sDr) return pDr;
    if (!pDr && sDr) return sDr;
    return pDr!.updatedAt >= sDr!.updatedAt ? pDr : sDr;
  })();
  const mergedSideQuestions = (() => {
    const pSq = primary.sideQuestions ?? [];
    const sSq = secondary.sideQuestions ?? [];
    if (pSq.length === 0 && sSq.length === 0) return undefined;
    const byId = new Map<string, SavedSideQuestionThread>();
    for (const thread of sSq) {
      byId.set(thread.id, thread);
    }
    for (const thread of pSq) {
      const existing = byId.get(thread.id);
      if (!existing || thread.updatedAt >= existing.updatedAt) {
        byId.set(thread.id, thread);
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
  })();

  return {
    ...secondary,
    ...primary,
    parts: mergeNodePartsPreservingMedia(primary.parts, secondary.parts),
    ...(mergedTools ? { toolActivities: mergedTools } : {}),
    ...(mergedProposals ? { proposals: mergedProposals } : {}),
    ...(mergedClarifications ? { clarifications: mergedClarifications } : {}),
    ...(mergedRadar ? { contradictionRadar: mergedRadar } : {}),
    ...(mergedMathAudit ? { mathAudit: mergedMathAudit } : {}),
    ...(mergedToyRepro ? { toyRepro: mergedToyRepro } : {}),
    ...(mergedCodeBridge ? { codeBridge: mergedCodeBridge } : {}),
    ...(mergedDeepResearch ? { deepResearch: mergedDeepResearch } : {}),
    ...(mergedSideQuestions && mergedSideQuestions.length > 0
      ? { sideQuestions: mergedSideQuestions }
      : {}),
    ...(mergedPinned ? { pinned: true } : { pinned: undefined }),
    ...(mergedPinnedUpdatedAt > 0 ? { pinnedUpdatedAt: mergedPinnedUpdatedAt } : {}),
    childrenIds: mergedChildrenIds,
    activeChildIndex: clampIndex(resolvedIndex, mergedChildrenIds.length),
    createdAt: Math.min(localNode.createdAt, remoteNode.createdAt),
    updatedAt: Math.max(localNode.updatedAt, remoteNode.updatedAt),
  };
}

/**
 * Preserves any `media_ref` parts already present on matching nodes in `existingStore`
 * when saving an updated snapshot of the same store (guards against concurrent UI vs host saves
 * dropping newly generated/attached media references).
 */
export function preserveExistingMediaRefsInStore(
  incomingStore: PaperChatStore,
  existingStore: PaperChatStore,
): PaperChatStore {
  let mutated = false;
  const nextSessions: Record<string, ChatSession> = {};
  for (const [sid, session] of Object.entries(incomingStore.sessions)) {
    const prevSession = existingStore.sessions[sid];
    if (!prevSession) {
      nextSessions[sid] = session;
      continue;
    }
    let sessionChanged = false;
    const nextNodes: Record<string, ChatNode> = {};
    for (const [nid, node] of Object.entries(session.nodes)) {
      const prevNode = prevSession.nodes[nid];
      if (!prevNode) {
        nextNodes[nid] = node;
        continue;
      }
      const mergedParts = mergeNodePartsPreservingMedia(node.parts, prevNode.parts);
      if (mergedParts.length !== node.parts.length) {
        sessionChanged = true;
        mutated = true;
        nextNodes[nid] = { ...node, parts: mergedParts };
      } else {
        nextNodes[nid] = node;
      }
    }
    nextSessions[sid] = sessionChanged ? { ...session, nodes: nextNodes } : session;
  }
  return mutated ? { ...incomingStore, sessions: nextSessions } : incomingStore;
}

/**
 * Deterministic, non-destructive cross-device merge for two versions of the same session (FR-2.6).
 * Unions all nodes by immutable UUID, preserves sibling branches created offline on either device
 * under shared `parentId`s, and activates the path to the most recently updated leaf.
 */
export function mergeChatSessions(local: ChatSession, remote: ChatSession): ChatSession {
  const mergedNodes: Record<string, ChatNode> = {};
  const allNodeIds = new Set<string>([
    ...Object.keys(local.nodes),
    ...Object.keys(remote.nodes),
  ]);

  for (const nodeId of allNodeIds) {
    const lNode = local.nodes[nodeId];
    const rNode = remote.nodes[nodeId];
    if (lNode && rNode) {
      mergedNodes[nodeId] = mergeNode(lNode, rNode);
    } else if (lNode) {
      mergedNodes[nodeId] = { ...lNode, childrenIds: [...lNode.childrenIds] };
    } else if (rNode) {
      mergedNodes[nodeId] = { ...rNode, childrenIds: [...rNode.childrenIds] };
    }
  }

  let mergedRootIds = mergeOrderedUniqueIds(local.rootNodeIds, remote.rootNodeIds);

  // Ensure every node's parent link is reflected in its parent's childrenIds (or rootNodeIds)
  for (const node of Object.values(mergedNodes)) {
    if (node.parentId === null) {
      if (!mergedRootIds.includes(node.id)) {
        mergedRootIds = [...mergedRootIds, node.id];
      }
    } else {
      const parent = mergedNodes[node.parentId];
      if (parent && !parent.childrenIds.includes(node.id)) {
        mergedNodes[parent.id] = {
          ...parent,
          childrenIds: [...parent.childrenIds, node.id],
        };
      }
    }
  }

  // Pick the most recently updated leaf across both devices
  let newestLeafId: string | null = null;
  let newestTimestamp = -1;
  for (const node of Object.values(mergedNodes)) {
    if (node.childrenIds.length === 0 && node.updatedAt >= newestTimestamp) {
      newestTimestamp = node.updatedAt;
      newestLeafId = node.id;
    }
  }

  const newerSession = remote.updatedAt > local.updatedAt ? remote : local;
  const fallbackLeaf = newerSession.activeLeafId ?? local.activeLeafId ?? remote.activeLeafId;

  // Resolve pin state deterministically using the latest pin/unpin toggle timestamp (falling back to session updatedAt)
  const localPinTs = local.pinUpdatedAt ?? local.pinnedAt ?? 0;
  const remotePinTs = remote.pinUpdatedAt ?? remote.pinnedAt ?? 0;
  const pinSource =
    localPinTs !== remotePinTs
      ? remotePinTs > localPinTs
        ? remote
        : local
      : newerSession;
  const mergedPinUpdatedAt = Math.max(localPinTs, remotePinTs);

  // Resolve title deterministically using explicit `titleUpdatedAt` when available,
  // otherwise prefer non-default titles over `"New chat"` and fall back to the newer session.
  const localTitleTs = local.titleUpdatedAt ?? 0;
  const remoteTitleTs = remote.titleUpdatedAt ?? 0;
  const mergedTitleUpdatedAt = Math.max(localTitleTs, remoteTitleTs);
  let resolvedTitle: string;
  if (localTitleTs !== remoteTitleTs) {
    resolvedTitle =
      remoteTitleTs > localTitleTs
        ? remote.title || local.title
        : local.title || remote.title;
  } else {
    const newerIsDefault = !newerSession.title.trim() || newerSession.title === "New chat";
    const otherSession = newerSession === remote ? local : remote;
    const otherIsDefault = !otherSession.title.trim() || otherSession.title === "New chat";
    resolvedTitle =
      newerIsDefault && !otherIsDefault
        ? otherSession.title
        : newerSession.title || local.title || remote.title;
  }

  const base: ChatSession = {
    id: local.id,
    title: resolvedTitle,
    ...(mergedTitleUpdatedAt > 0 ? { titleUpdatedAt: mergedTitleUpdatedAt } : {}),
    scope: newerSession.scope,
    ...(pinSource.pinned
      ? {
          pinned: true,
          pinnedAt: pinSource.pinnedAt ?? pinSource.pinUpdatedAt ?? newerSession.updatedAt,
        }
      : {}),
    ...(mergedPinUpdatedAt > 0 ? { pinUpdatedAt: mergedPinUpdatedAt } : {}),
    createdAt: Math.min(local.createdAt, remote.createdAt),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    rootNodeIds: mergedRootIds,
    activeRootIndex: clampIndex(newerSession.activeRootIndex, mergedRootIds.length),
    activeLeafId: newestLeafId ?? fallbackLeaf ?? null,
    nodes: mergedNodes,
  };

  return newestLeafId ? activateNodePath(base, newestLeafId) : base;
}

/**
 * Sorts a paper's (or workspace's) chat sessions with pinned chats anchored first
 * (ordered by `pinnedAt ?? updatedAt` descending), followed by unpinned chats ordered
 * by `updatedAt` descending.
 */
export function sortChatSessions(sessions: readonly ChatSession[]): ChatSession[] {
  return [...sessions].sort((a, b) => {
    const aPinned = Boolean(a.pinned);
    const bPinned = Boolean(b.pinned);
    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }
    if (aPinned && bPinned) {
      const aPinTime = a.pinnedAt ?? a.updatedAt;
      const bPinTime = b.pinnedAt ?? b.updatedAt;
      if (bPinTime !== aPinTime) {
        return bPinTime - aPinTime;
      }
    }
    return b.updatedAt - a.updatedAt;
  });
}

/**
 * Toggles the pinned state of a chat session within its `PaperChatStore` without
 * disturbing the session's chronological `updatedAt` timestamp (so unpinning returns it
 * to its natural recency position while `pinUpdatedAt` enables clean cross-device sync).
 */
export function toggleSessionPin(
  store: PaperChatStore,
  sessionId: string,
  now = Date.now(),
): PaperChatStore {
  const target = store.sessions[sessionId];
  if (!target) {
    return store;
  }
  const nextPinned = !target.pinned;
  const nextSession: ChatSession = {
    ...target,
    pinned: nextPinned ? true : undefined,
    pinnedAt: nextPinned ? now : undefined,
    pinUpdatedAt: now,
  };
  if (!nextPinned) {
    delete nextSession.pinned;
    delete nextSession.pinnedAt;
  }
  return {
    ...store,
    updatedAt: now,
    sessions: {
      ...store.sessions,
      [sessionId]: nextSession,
    },
  };
}

/**
 * Renames a session within its `PaperChatStore`, recording `titleUpdatedAt` so explicit user
 * renames sync deterministically across devices without losing to concurrent message edits.
 */
export function renameSessionInStore(
  store: PaperChatStore,
  sessionId: string,
  title: string,
  now = Date.now(),
): PaperChatStore {
  const target = store.sessions[sessionId];
  const trimmed = title.trim();
  if (!target || !trimmed || target.title === trimmed) {
    return store;
  }
  return {
    ...store,
    updatedAt: Math.max(store.updatedAt, now),
    sessions: {
      ...store.sessions,
      [sessionId]: {
        ...target,
        title: trimmed,
        titleUpdatedAt: now,
      },
    },
  };
}

const MAX_DELETED_SESSION_TOMBSTONES = 200;

/**
 * Normalizes and caps a `deletedSessions` tombstone map (`sessionId -> deletedAtMs`)
 * so persisted stores stay compact while reliably propagating multi-device deletions.
 */
export function normalizeDeletedSessions(
  raw: Record<string, unknown> | undefined | null,
): Record<string, number> | undefined {
  if (!raw || typeof raw !== "object") {
    return undefined;
  }
  const entries: Array<[string, number]> = [];
  for (const [sid, ts] of Object.entries(raw)) {
    const cleanId = sid.trim();
    if (cleanId && typeof ts === "number" && Number.isFinite(ts) && ts > 0) {
      entries.push([cleanId, Math.trunc(ts)]);
    }
  }
  if (entries.length === 0) {
    return undefined;
  }
  if (entries.length > MAX_DELETED_SESSION_TOMBSTONES) {
    entries.sort((a, b) => b[1] - a[1]);
    entries.length = MAX_DELETED_SESSION_TOMBSTONES;
  }
  return Object.fromEntries(entries);
}

/**
 * Removes one session (or all sessions when `deleteAll` is true) from a `PaperChatStore`
 * and records `deletedSessions` tombstones so deletions never resurrect during multi-device merges.
 */
export function deleteSessionsFromStore(
  store: PaperChatStore,
  options: {
    sessionId?: string;
    deleteAll?: boolean;
    defaultScope: ChatScope;
    now?: number;
  },
): {
  store: PaperChatStore;
  deletedIds: string[];
  deletedMediaAssetIds: Set<string>;
} {
  const now = options.now ?? Date.now();
  const deletedIds = options.deleteAll
    ? Object.keys(store.sessions)
    : options.sessionId && store.sessions[options.sessionId]
      ? [options.sessionId]
      : [];
  const deletedSet = new Set(deletedIds);

  const nextDeleted: Record<string, number> = {
    ...(store.deletedSessions ?? {}),
  };
  for (const sid of deletedIds) {
    nextDeleted[sid] = Math.max(nextDeleted[sid] ?? 0, now);
  }
  const normalizedDeleted = normalizeDeletedSessions(nextDeleted);

  const remainingEntries = Object.entries(store.sessions).filter(([id]) => !deletedSet.has(id));
  const priorMediaIds = collectReferencedMediaAssetIds(store);

  let nextStore: PaperChatStore;
  if (remainingEntries.length === 0) {
    const fresh = createEmptySession(options.defaultScope, "New chat", now);
    nextStore = {
      ...store,
      updatedAt: now,
      activeSessionId: fresh.id,
      sessions: { [fresh.id]: fresh },
      ...(normalizedDeleted ? { deletedSessions: normalizedDeleted } : {}),
    };
  } else {
    const sessionsObj = Object.fromEntries(remainingEntries);
    const nextActive =
      store.activeSessionId && sessionsObj[store.activeSessionId]
        ? store.activeSessionId
        : (Object.values(sessionsObj).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null);
    nextStore = {
      ...store,
      updatedAt: now,
      activeSessionId: nextActive,
      sessions: sessionsObj,
      ...(normalizedDeleted ? { deletedSessions: normalizedDeleted } : {}),
    };
  }

  const remainingMediaIds = collectReferencedMediaAssetIds(nextStore);
  const deletedMediaAssetIds = new Set<string>();
  for (const id of priorMediaIds) {
    if (!remainingMediaIds.has(id)) {
      deletedMediaAssetIds.add(id);
    }
  }

  return { store: nextStore, deletedIds, deletedMediaAssetIds };
}

/**
 * Replaces a matching `ApprovalProposal` by `id` anywhere in a `PaperChatStore`.
 */
export function replaceProposalInStore(
  store: PaperChatStore,
  updatedProposal: ApprovalProposal,
  now = Date.now(),
): { store: PaperChatStore; changed: boolean } {
  let changed = false;
  const nextSessions: Record<string, ChatSession> = {};
  for (const [sid, session] of Object.entries(store.sessions)) {
    let sessionChanged = false;
    const nextNodes: Record<string, ChatNode> = {};
    for (const [nid, node] of Object.entries(session.nodes)) {
      if (node.proposals?.some((p) => p.id === updatedProposal.id)) {
        sessionChanged = true;
        changed = true;
        nextNodes[nid] = {
          ...node,
          proposals: node.proposals.map((p) =>
            p.id === updatedProposal.id ? updatedProposal : p,
          ),
          updatedAt: now,
        };
      } else {
        nextNodes[nid] = node;
      }
    }
    nextSessions[sid] = sessionChanged
      ? { ...session, nodes: nextNodes, updatedAt: now }
      : session;
  }
  if (!changed) {
    return { store, changed: false };
  }
  return {
    store: { ...store, sessions: nextSessions, updatedAt: now },
    changed: true,
  };
}

/**
 * Replaces a matching `ClarificationRequest` by `id` anywhere in a `PaperChatStore`.
 */
export function replaceClarificationInStore(
  store: PaperChatStore,
  updatedClarification: import("../types").ClarificationRequest,
  now = Date.now(),
): { store: PaperChatStore; changed: boolean } {
  let changed = false;
  const nextSessions: Record<string, ChatSession> = {};
  for (const [sid, session] of Object.entries(store.sessions)) {
    let sessionChanged = false;
    const nextNodes: Record<string, ChatNode> = {};
    for (const [nid, node] of Object.entries(session.nodes)) {
      if (node.clarifications?.some((c) => c.id === updatedClarification.id)) {
        sessionChanged = true;
        changed = true;
        nextNodes[nid] = {
          ...node,
          clarifications: node.clarifications.map((c) =>
            c.id === updatedClarification.id ? updatedClarification : c,
          ),
          updatedAt: now,
        };
      } else {
        nextNodes[nid] = node;
      }
    }
    nextSessions[sid] = sessionChanged
      ? { ...session, nodes: nextNodes, updatedAt: now }
      : session;
  }
  if (!changed) {
    return { store, changed: false };
  }
  return {
    store: { ...store, sessions: nextSessions, updatedAt: now },
    changed: true,
  };
}

/**
 * Attaches (or upserts by `proposal.id`) an `ApprovalProposal` onto a specific node in a `PaperChatStore`.
 * Used for post-turn user-triggered write actions such as "Save to Zotero" on generated file cards (FR-14.2).
 */
export function attachProposalToNodeInStore(
  store: PaperChatStore,
  sessionId: string,
  nodeId: string,
  proposal: ApprovalProposal,
  now = Date.now(),
): { store: PaperChatStore; changed: boolean } {
  const session = store.sessions[sessionId];
  if (!session) return { store, changed: false };
  const node = session.nodes[nodeId];
  if (!node) return { store, changed: false };

  const existing = node.proposals ?? [];
  const idx = existing.findIndex((p) => p.id === proposal.id);
  const nextProposals =
    idx >= 0
      ? existing.map((p, i) => (i === idx ? proposal : p))
      : [...existing, proposal];

  const nextNode: ChatNode = {
    ...node,
    proposals: nextProposals,
    updatedAt: now,
  };
  const nextSession: ChatSession = {
    ...session,
    nodes: {
      ...session.nodes,
      [nodeId]: nextNode,
    },
    updatedAt: now,
  };
  return {
    store: {
      ...store,
      sessions: {
        ...store.sessions,
        [sessionId]: nextSession,
      },
      updatedAt: now,
    },
    changed: true,
  };
}

function extractBase64FromDataUrl(dataUrl?: string): string | undefined {
  if (!dataUrl || !dataUrl.startsWith("data:")) return undefined;
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return undefined;
  const header = dataUrl.slice(5, commaIdx).toLowerCase();
  if (!header.includes(";base64")) return undefined;
  const body = dataUrl.slice(commaIdx + 1).trim();
  return body || undefined;
}

/**
 * Resolves multi-turn user-uploaded and assistant-generated data `file_ref`s along the active
 * branch path (plus newly attached current-turn files) for mounting into a provider's native
 * code execution sandbox (`FR-14.1` & `FR-14.3`).
 *
 * - Walks newest -> oldest so regenerated files with the same name take precedence.
 * - Deduplicates by `assetId` and by `(normalizedName, byteSize)`.
 * - Caps at `maxFiles` (default 10) and skips files larger than `maxBytes` (default 15 MB).
 * - Returns candidates in chronological order (oldest -> newest).
 */
export function collectBranchSandboxFiles(
  path: ChatNode[],
  mediaDataUrls?: Record<string, string>,
  currentFiles?: AttachedExternalFile[],
  options?: { maxFiles?: number; maxBytes?: number },
): SandboxMountCandidate[] {
  const maxFiles = Math.max(1, options?.maxFiles ?? 10);
  const maxBytes = Math.max(1024, options?.maxBytes ?? 15 * 1024 * 1024);

  const collectedNewestFirst: SandboxMountCandidate[] = [];
  const seenAssetIds = new Set<string>();
  const seenNames = new Set<string>();

  const tryPush = (candidate: SandboxMountCandidate) => {
    if (collectedNewestFirst.length >= maxFiles) return;
    if (!candidate.name.trim()) return;
    if (candidate.byteSize > maxBytes) return;
    if (candidate.assetId && seenAssetIds.has(candidate.assetId)) return;
    const nameKey = candidate.name.trim().toLowerCase();
    // Keep the most recent version when the same filename is regenerated across turns
    if (seenNames.has(nameKey)) return;
    if (candidate.assetId) seenAssetIds.add(candidate.assetId);
    seenNames.add(nameKey);
    collectedNewestFirst.push(candidate);
  };

  // 1. Current-turn attached files (highest priority)
  for (let i = (currentFiles?.length ?? 0) - 1; i >= 0; i -= 1) {
    const f = currentFiles![i]!;
    const assetId = f.id;
    const dataBase64 = f.dataBase64 || extractBase64FromDataUrl(mediaDataUrls?.[assetId]);
    tryPush({
      assetId,
      name: f.name,
      mimeType: f.mimeType || "application/octet-stream",
      kind: f.kind,
      byteSize: f.byteSize,
      ...(dataBase64 ? { dataBase64 } : {}),
      ...(f.textContent !== undefined ? { textContent: f.textContent } : {}),
      source: "user",
    });
  }

  // 2. Active branch history (newest -> oldest, including both user-uploaded and assistant-generated files)
  for (let nIdx = path.length - 1; nIdx >= 0 && collectedNewestFirst.length < maxFiles; nIdx -= 1) {
    const node = path[nIdx]!;
    if (node.ephemeralFiles && node.ephemeralFiles.length > 0) {
      for (let fIdx = node.ephemeralFiles.length - 1; fIdx >= 0; fIdx -= 1) {
        const ef = node.ephemeralFiles[fIdx]!;
        const assetId = ef.assetId ?? `ephem-${node.id}-${fIdx}`;
        const dataBase64 = ef.dataBase64 || extractBase64FromDataUrl(mediaDataUrls?.[assetId]);
        tryPush({
          assetId,
          name: ef.name,
          mimeType: ef.mimeType || "application/octet-stream",
          kind: ef.kind,
          byteSize: ef.byteSize,
          ...(dataBase64 ? { dataBase64 } : {}),
          ...(ef.textContent !== undefined ? { textContent: ef.textContent } : {}),
          source: node.role === "assistant" ? "assistant" : "user",
        });
      }
    }
    for (let pIdx = node.parts.length - 1; pIdx >= 0; pIdx -= 1) {
      const part = node.parts[pIdx]!;
      if (part.type !== "file_ref") continue;
      const dataBase64 = extractBase64FromDataUrl(mediaDataUrls?.[part.assetId]);
      const estimatedBytes =
        typeof part.byteSize === "number" && part.byteSize >= 0
          ? part.byteSize
          : dataBase64
            ? Math.floor((dataBase64.length * 3) / 4)
            : part.textContent
              ? part.textContent.length
              : 0;
      tryPush({
        assetId: part.assetId,
        name: part.name,
        mimeType: part.mimeType || "application/octet-stream",
        kind: part.kind,
        byteSize: estimatedBytes,
        ...(dataBase64 ? { dataBase64 } : {}),
        ...(part.textContent !== undefined ? { textContent: part.textContent } : {}),
        source: part.source ?? (node.role === "assistant" ? "assistant" : "user"),
      });
    }
  }

  return collectedNewestFirst.reverse();
}

/**
 * Reconciles persisted proposals on load against live host proposal state:
 * - Overlays any active in-flight `"applying"` snapshot or newly finished `"committed"`/`"undone"`/`"rejected"` result.
 * - Automatically heals stale persisted `"applying"` proposals that are no longer running back to `"pending"`.
 */
export function reconcileStoreProposals(
  store: PaperChatStore,
  resolveProposalState: (proposalId: string) => {
    live?: ApprovalProposal;
    inFlight: boolean;
  },
  now = Date.now(),
): { store: PaperChatStore; changed: boolean; needsPersist: boolean } {
  let changed = false;
  let needsPersist = false;
  const nextSessions: Record<string, ChatSession> = {};

  for (const [sid, session] of Object.entries(store.sessions)) {
    let sessionChanged = false;
    const nextNodes: Record<string, ChatNode> = {};

    for (const [nid, node] of Object.entries(session.nodes)) {
      if (!node.proposals || node.proposals.length === 0) {
        nextNodes[nid] = node;
        continue;
      }

      let nodeChanged = false;
      const nextProposals = node.proposals.map((p) => {
        const { live, inFlight } = resolveProposalState(p.id);
        if (live) {
          const liveIsNewer = live.updatedAt >= p.updatedAt;
          const statusDiffers = live.status !== p.status || live.applyingProgress !== p.applyingProgress;
          if (inFlight && live.status === "applying") {
            if (statusDiffers) {
              nodeChanged = true;
              return live;
            }
            return p;
          }
          if (live.status !== "applying" && (p.status === "applying" || (liveIsNewer && statusDiffers))) {
            nodeChanged = true;
            needsPersist = true;
            return live;
          }
        }
        // Stale `"applying"` persisted from a prior session/interrupted write with no active host task
        if (p.status === "applying" && !inFlight) {
          nodeChanged = true;
          needsPersist = true;
          const healed: ApprovalProposal = {
            ...p,
            status: "pending",
            updatedAt: now,
          };
          delete healed.applyingProgress;
          return healed;
        }
        return p;
      });

      if (nodeChanged) {
        sessionChanged = true;
        changed = true;
        nextNodes[nid] = {
          ...node,
          proposals: nextProposals,
          updatedAt: now,
        };
      } else {
        nextNodes[nid] = node;
      }
    }

    nextSessions[sid] = sessionChanged
      ? { ...session, nodes: nextNodes, updatedAt: now }
      : session;
  }

  if (!changed) {
    return { store, changed: false, needsPersist: false };
  }
  return {
    store: { ...store, sessions: nextSessions, updatedAt: now },
    changed: true,
    needsPersist,
  };
}

function getSessionLatestActivityMs(session: ChatSession): number {
  let latest = Math.max(
    session.updatedAt,
    session.pinUpdatedAt ?? 0,
    session.titleUpdatedAt ?? 0,
  );
  for (const node of Object.values(session.nodes)) {
    if (node.updatedAt > latest) {
      latest = node.updatedAt;
    }
  }
  return latest;
}

function isEmptyPlaceholderSession(session: ChatSession): boolean {
  return (
    Object.keys(session.nodes).length === 0 &&
    !session.pinned &&
    (!session.title.trim() || session.title === "New chat") &&
    !session.titleUpdatedAt
  );
}

/**
 * Deterministic cross-device conflict merger for `PaperChatStore` (FR-2.6).
 * Unions tombstones (`deletedSessions`) so intentional session deletions propagate cleanly across
 * devices without resurrecting deleted sessions, while preserving offline edits made after a
 * deletion timestamp and discarding redundant blank placeholder sessions.
 */
export function mergePaperChatStores(
  local: PaperChatStore,
  remote: PaperChatStore,
): PaperChatStore {
  const mergedDeletedMap: Record<string, number> = {};
  for (const [sid, ts] of Object.entries(local.deletedSessions ?? {})) {
    if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) {
      mergedDeletedMap[sid] = Math.max(mergedDeletedMap[sid] ?? 0, Math.trunc(ts));
    }
  }
  for (const [sid, ts] of Object.entries(remote.deletedSessions ?? {})) {
    if (typeof ts === "number" && Number.isFinite(ts) && ts > 0) {
      mergedDeletedMap[sid] = Math.max(mergedDeletedMap[sid] ?? 0, Math.trunc(ts));
    }
  }
  const normalizedDeleted = normalizeDeletedSessions(mergedDeletedMap);

  const mergedSessions: Record<string, ChatSession> = {};
  const allSessionIds = new Set<string>([
    ...Object.keys(local.sessions),
    ...Object.keys(remote.sessions),
  ]);

  for (const sessionId of allSessionIds) {
    const lSess = local.sessions[sessionId];
    const rSess = remote.sessions[sessionId];
    const deletedAt = normalizedDeleted?.[sessionId] ?? 0;

    let candidate: ChatSession | null = null;
    if (lSess && rSess) {
      candidate = mergeChatSessions(lSess, rSess);
    } else if (lSess) {
      candidate = lSess;
    } else if (rSess) {
      candidate = rSess;
    }
    if (!candidate) continue;

    // Respect deletion tombstones whenever the deletion is as new as (or newer than) the session's
    // latest modification across both devices.
    if (deletedAt > 0 && deletedAt >= getSessionLatestActivityMs(candidate)) {
      continue;
    }

    mergedSessions[sessionId] = candidate;
  }

  // Drop untouched blank "New chat" placeholder sessions when meaningful sessions exist
  const allMerged = Object.values(mergedSessions);
  const nonPlaceholder = allMerged.filter((s) => !isEmptyPlaceholderSession(s));
  if (nonPlaceholder.length > 0 && nonPlaceholder.length < allMerged.length) {
    for (const s of allMerged) {
      if (isEmptyPlaceholderSession(s)) {
        delete mergedSessions[s.id];
      }
    }
  }

  const newerStore = remote.updatedAt > local.updatedAt ? remote : local;
  const activeSessionId =
    newerStore.activeSessionId && mergedSessions[newerStore.activeSessionId]
      ? newerStore.activeSessionId
      : (Object.values(mergedSessions).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null);

  return {
    schemaVersion: 1,
    paperItemKey: local.paperItemKey || remote.paperItemKey,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    activeSessionId,
    sessions: mergedSessions,
    ...(normalizedDeleted ? { deletedSessions: normalizedDeleted } : {}),
  };
}

/**
 * Strips ephemeral UI-only image buffers and any accidental inline base64 data URIs before
 * persisting chat JSON to Zotero attachment/note storage (FR-2.4 hard guardrail).
 */
export function sanitizeStoreForPersistence(
  store: PaperChatStore,
  options?: { stripMediaBinaryMeta?: boolean },
): PaperChatStore {
  const cleanSessions: Record<string, ChatSession> = {};
  for (const [sessionId, session] of Object.entries(store.sessions)) {
    const cleanNodes: Record<string, ChatNode> = {};
    for (const [nodeId, node] of Object.entries(session.nodes)) {
      const cleanParts: ContentPart[] = node.parts.map((part) => {
        if (part.type === "markdown") {
          // Never allow giant raw base64 data URLs to bloat synced JSON (skip regex scan when absent)
          const sanitizedText = part.text.includes("data:")
            ? part.text
                .replace(
                  /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g,
                  "[omitted-inline-image]",
                )
                .replace(
                  /data:audio\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g,
                  "[omitted-inline-audio]",
                )
            : part.text;
          return { type: "markdown", text: sanitizedText };
        }
        if (part.type === "media_ref" && options?.stripMediaBinaryMeta) {
          return {
            type: "media_ref",
            assetId: part.assetId,
            mimeType: part.mimeType,
            ...(part.caption ? { caption: part.caption } : {}),
            ...(part.provider ? { provider: part.provider } : {}),
            ...(part.model ? { model: part.model } : {}),
            ...(typeof part.width === "number" ? { width: part.width } : {}),
            ...(typeof part.height === "number" ? { height: part.height } : {}),
            ...(typeof part.byteSize === "number" ? { byteSize: part.byteSize } : {}),
          };
        }
        if (part.type === "file_ref") {
          const cleanText =
            typeof part.textContent === "string" && part.textContent.trim()
              ? (part.textContent.includes("data:")
                  ? part.textContent.replace(
                      /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g,
                      "[omitted-inline-image]",
                    )
                  : part.textContent
                ).slice(0, 32_000)
              : undefined;
          return {
            type: "file_ref",
            assetId: part.assetId,
            name: part.name,
            mimeType: part.mimeType,
            kind: part.kind,
            ...(typeof part.byteSize === "number" ? { byteSize: part.byteSize } : {}),
            ...(cleanText ? { textContent: cleanText } : {}),
            ...(part.provider ? { provider: part.provider } : {}),
            ...(part.model ? { model: part.model } : {}),
            ...(part.source ? { source: part.source } : {}),
          };
        }
        if (part.type === "xray_card") {
          const cleanPayload = sanitizeXRayPayload(part.payload);
          if (cleanPayload) {
            return { type: "xray_card" as const, payload: cleanPayload };
          }
          return { type: "markdown" as const, text: "" };
        }
        if (part.type === "paper_diff_card") {
          const cleanPayload = sanitizePaperDiffPayload(part.payload);
          if (cleanPayload) {
            return { type: "paper_diff_card" as const, payload: cleanPayload };
          }
          return { type: "markdown" as const, text: "" };
        }
        if (part.type === "research_gaps_card") {
          const cleanPayload = sanitizeResearchGapsPayload(part.payload);
          if (cleanPayload) {
            return { type: "research_gaps_card" as const, payload: cleanPayload };
          }
          return { type: "markdown" as const, text: "" };
        }
        if (part.type === "preprint_upgrade_card") {
          const cleanPayload = sanitizePreprintUpgradePayload(part.payload);
          if (cleanPayload) {
            return { type: "preprint_upgrade_card" as const, payload: cleanPayload };
          }
          return { type: "markdown" as const, text: "" };
        }
        if (part.type === "reading_queue_card") {
          const cleanPayload = sanitizeReadingQueuePayload(part.payload);
          if (cleanPayload) {
            return { type: "reading_queue_card" as const, payload: cleanPayload };
          }
          return { type: "markdown" as const, text: "" };
        }
        if (part.type === "guided_read_card") {
          const cleanPayload = sanitizeGuidedReadPayload(part.payload);
          if (cleanPayload) {
            return { type: "guided_read_card" as const, payload: cleanPayload };
          }
          return { type: "markdown" as const, text: "" };
        }
        if (part.type === "reading_path_card") {
          const cleanPayload = sanitizeReadingPathPayload(part.payload);
          if (cleanPayload) {
            return { type: "reading_path_card" as const, payload: cleanPayload };
          }
          return { type: "markdown" as const, text: "" };
        }
        return part;
      });

      const rest: ChatNode = {
        id: node.id,
        parentId: node.parentId,
        childrenIds: [...node.childrenIds],
        activeChildIndex: node.activeChildIndex,
        role: node.role,
        parts: cleanParts,
        createdAt: node.createdAt,
        updatedAt: node.updatedAt,
      };
      if (node.kind) rest.kind = node.kind;
      if (typeof node.compactedTokensBefore === "number") {
        rest.compactedTokensBefore = node.compactedTokensBefore;
      }
      if (typeof node.compactedTokensAfter === "number") {
        rest.compactedTokensAfter = node.compactedTokensAfter;
      }
      if (node.compactionMethod) rest.compactionMethod = node.compactionMethod;
      if (node.opaqueCompactionPayload) {
        rest.opaqueCompactionPayload = node.opaqueCompactionPayload;
      }
      if (node.reasoning) rest.reasoning = node.reasoning;
      if (node.reasoningEffort) rest.reasoningEffort = node.reasoningEffort;
      if (typeof node.reasoningDurationMs === "number" && node.reasoningDurationMs > 0) {
        rest.reasoningDurationMs = Math.round(node.reasoningDurationMs);
      }
      if (node.toolActivities?.length) {
        rest.toolActivities = node.toolActivities.map((act) => {
          if (!act.codeExecution) return act;
          const ce = act.codeExecution;
          return {
            ...act,
            codeExecution: {
              ...(ce.language ? { language: ce.language.slice(0, 40) } : {}),
              ...(typeof ce.code === "string" && ce.code ? { code: ce.code.slice(0, 24_000) } : {}),
              ...(typeof ce.stdout === "string" && ce.stdout ? { stdout: ce.stdout.slice(0, 24_000) } : {}),
              ...(typeof ce.stderr === "string" && ce.stderr ? { stderr: ce.stderr.slice(0, 12_000) } : {}),
              ...(typeof ce.exitCode === "number" ? { exitCode: ce.exitCode } : {}),
              ...(ce.outcome ? { outcome: ce.outcome.slice(0, 64) } : {}),
            },
          };
        });
      }
      if (node.proposals?.length) {
        // Never persist transient `"applying"` states to disk (prevents stuck cards after restarts or tab switches)
        rest.proposals = node.proposals.map((p) => {
          if (p.status === "applying") {
            const clean = { ...p, status: "pending" as const };
            delete clean.applyingProgress;
            return clean;
          }
          if (p.applyingProgress !== undefined) {
            const clean = { ...p };
            delete clean.applyingProgress;
            return clean;
          }
          return p;
        });
      }
      if (node.clarifications?.length) {
        // Never persist live `"pending"` clarification prompts to disk (prevents stuck cards after restarts)
        rest.clarifications = node.clarifications.map((c) =>
          c.status === "pending" ? { ...c, status: "cancelled" as const } : c,
        );
      }
      if (node.contradictionRadar) {
        const cleanRadar = sanitizeContradictionRadarReport(node.contradictionRadar);
        if (cleanRadar) rest.contradictionRadar = cleanRadar;
      }
      if (node.mathAudit) {
        const cleanAudit = sanitizeMathTableAuditReport(node.mathAudit);
        if (cleanAudit) rest.mathAudit = cleanAudit;
      }
      if (node.toyRepro) {
        const cleanToy = sanitizeToyReproPayload(node.toyRepro);
        if (cleanToy) rest.toyRepro = cleanToy;
      }
      if (node.codeBridge) {
        const cleanCb = sanitizeCodeBridgeReport(node.codeBridge);
        if (cleanCb) rest.codeBridge = cleanCb;
      }
      if (node.deepResearch) {
        const cleanDr = sanitizeDeepResearchReport(node.deepResearch);
        if (cleanDr) rest.deepResearch = cleanDr;
      }
      if (node.usage) rest.usage = node.usage;
      if (node.error) rest.error = node.error;
      if (node.errorCode) rest.errorCode = node.errorCode;
      if (node.errorAction) rest.errorAction = node.errorAction;
      if (node.citations?.length) rest.citations = node.citations;
      if (node.attachedQuotes?.length) rest.attachedQuotes = node.attachedQuotes;
      if (node.attachedMentions?.length) rest.attachedMentions = node.attachedMentions;
      if (node.attachedCommands?.length) rest.attachedCommands = node.attachedCommands;
      if (node.sideQuestions?.length) {
        const cleanSq = sanitizeSavedSideQuestionThreads(node.sideQuestions);
        if (cleanSq?.length) rest.sideQuestions = cleanSq;
      }
      if (node.isolated) rest.isolated = true;
      if (node.contextSource) rest.contextSource = node.contextSource;
      if (node.model) rest.model = node.model;

      cleanNodes[nodeId] = rest;
    }

    cleanSessions[sessionId] = {
      id: session.id,
      title: session.title,
      ...(typeof session.titleUpdatedAt === "number" && Number.isFinite(session.titleUpdatedAt)
        ? { titleUpdatedAt: session.titleUpdatedAt }
        : {}),
      scope: session.scope,
      ...(session.pinned
        ? {
            pinned: true,
            ...(typeof session.pinnedAt === "number" ? { pinnedAt: session.pinnedAt } : {}),
          }
        : {}),
      ...(typeof session.pinUpdatedAt === "number" ? { pinUpdatedAt: session.pinUpdatedAt } : {}),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      rootNodeIds: [...session.rootNodeIds],
      activeRootIndex: session.activeRootIndex,
      activeLeafId: session.activeLeafId,
      nodes: cleanNodes,
    };
  }

  const cleanDeleted = normalizeDeletedSessions(store.deletedSessions);

  return {
    schemaVersion: 1,
    paperItemKey: store.paperItemKey,
    updatedAt: store.updatedAt,
    activeSessionId: store.activeSessionId,
    sessions: cleanSessions,
    ...(cleanDeleted ? { deletedSessions: cleanDeleted } : {}),
  };
}

/**
 * Validates and normalizes an untrusted JSON payload read from disk/note into a safe PaperChatStore.
 */
export function parsePaperChatStore(
  raw: unknown,
  fallbackPaperItemKey: string,
): PaperChatStore | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || !obj.sessions || typeof obj.sessions !== "object") {
    return null;
  }

  const rawSessions = obj.sessions as Record<string, unknown>;
  const sessions: Record<string, ChatSession> = {};

  for (const [sid, sVal] of Object.entries(rawSessions)) {
    if (!sVal || typeof sVal !== "object") continue;
    const sObj = sVal as Record<string, unknown>;
    const id = typeof sObj.id === "string" && sObj.id ? sObj.id : sid;
    const rawNodes =
      sObj.nodes && typeof sObj.nodes === "object"
        ? (sObj.nodes as Record<string, unknown>)
        : {};
    const nodes: Record<string, ChatNode> = {};

    for (const [nid, nVal] of Object.entries(rawNodes)) {
      if (!nVal || typeof nVal !== "object") continue;
      const nObj = nVal as Record<string, unknown>;
      const nodeId = typeof nObj.id === "string" && nObj.id ? nObj.id : nid;
      const role =
        nObj.role === "user" || nObj.role === "assistant" || nObj.role === "system"
          ? nObj.role
          : "user";
      const parts: ContentPart[] = Array.isArray(nObj.parts)
        ? (nObj.parts as ContentPart[])
            .map((rawPart) => {
              if (rawPart && typeof rawPart === "object" && rawPart.type === "xray_card") {
                const cleanPayload = sanitizeXRayPayload(
                  (rawPart as { payload?: unknown }).payload,
                );
                return cleanPayload ? ({ type: "xray_card" as const, payload: cleanPayload } as ContentPart) : null;
              }
              if (rawPart && typeof rawPart === "object" && rawPart.type === "paper_diff_card") {
                const cleanPayload = sanitizePaperDiffPayload(
                  (rawPart as { payload?: unknown }).payload,
                );
                return cleanPayload
                  ? ({ type: "paper_diff_card" as const, payload: cleanPayload } as ContentPart)
                  : null;
              }
              if (rawPart && typeof rawPart === "object" && rawPart.type === "research_gaps_card") {
                const cleanPayload = sanitizeResearchGapsPayload(
                  (rawPart as { payload?: unknown }).payload,
                );
                return cleanPayload
                  ? ({ type: "research_gaps_card" as const, payload: cleanPayload } as ContentPart)
                  : null;
              }
              if (rawPart && typeof rawPart === "object" && rawPart.type === "preprint_upgrade_card") {
                const cleanPayload = sanitizePreprintUpgradePayload(
                  (rawPart as { payload?: unknown }).payload,
                );
                return cleanPayload
                  ? ({ type: "preprint_upgrade_card" as const, payload: cleanPayload } as ContentPart)
                  : null;
              }
              if (rawPart && typeof rawPart === "object" && rawPart.type === "reading_queue_card") {
                const cleanPayload = sanitizeReadingQueuePayload(
                  (rawPart as { payload?: unknown }).payload,
                );
                return cleanPayload
                  ? ({ type: "reading_queue_card" as const, payload: cleanPayload } as ContentPart)
                  : null;
              }
              if (rawPart && typeof rawPart === "object" && rawPart.type === "guided_read_card") {
                const cleanPayload = sanitizeGuidedReadPayload(
                  (rawPart as { payload?: unknown }).payload,
                );
                return cleanPayload
                  ? ({ type: "guided_read_card" as const, payload: cleanPayload } as ContentPart)
                  : null;
              }
              if (rawPart && typeof rawPart === "object" && rawPart.type === "reading_path_card") {
                const cleanPayload = sanitizeReadingPathPayload(
                  (rawPart as { payload?: unknown }).payload,
                );
                return cleanPayload
                  ? ({ type: "reading_path_card" as const, payload: cleanPayload } as ContentPart)
                  : null;
              }
              return rawPart;
            })
            .filter((p): p is ContentPart => Boolean(p))
        : [{ type: "markdown" as const, text: "" }];

      nodes[nodeId] = {
        id: nodeId,
        parentId: typeof nObj.parentId === "string" ? nObj.parentId : null,
        childrenIds: Array.isArray(nObj.childrenIds)
          ? nObj.childrenIds.filter((c): c is string => typeof c === "string")
          : [],
        activeChildIndex:
          typeof nObj.activeChildIndex === "number" ? nObj.activeChildIndex : 0,
        role,
        kind: nObj.kind === "compaction" ? "compaction" : undefined,
        parts,
        compactedTokensBefore:
          typeof nObj.compactedTokensBefore === "number" ? nObj.compactedTokensBefore : undefined,
        compactedTokensAfter:
          typeof nObj.compactedTokensAfter === "number" ? nObj.compactedTokensAfter : undefined,
        compactionMethod:
          nObj.compactionMethod === "native-openai" ||
          nObj.compactionMethod === "native-claude" ||
          nObj.compactionMethod === "prompt-fallback"
            ? nObj.compactionMethod
            : undefined,
        opaqueCompactionPayload:
          typeof nObj.opaqueCompactionPayload === "string" && nObj.opaqueCompactionPayload.length > 0
            ? nObj.opaqueCompactionPayload
            : undefined,
        reasoning: typeof nObj.reasoning === "string" ? nObj.reasoning : undefined,
        reasoningEffort:
          typeof nObj.reasoningEffort === "string"
            ? (nObj.reasoningEffort as ReasoningEffort)
            : undefined,
        reasoningDurationMs:
          typeof nObj.reasoningDurationMs === "number" ? nObj.reasoningDurationMs : undefined,
        model: typeof nObj.model === "string" ? nObj.model : undefined,
        usage:
          nObj.usage && typeof nObj.usage === "object"
            ? (() => {
                const u = nObj.usage as Record<string, unknown>;
                const parsedUsage: TokenUsage = {
                  inputTokens:
                    typeof u.inputTokens === "number" && Number.isFinite(u.inputTokens)
                      ? Math.max(0, Math.round(u.inputTokens))
                      : 0,
                  outputTokens:
                    typeof u.outputTokens === "number" && Number.isFinite(u.outputTokens)
                      ? Math.max(0, Math.round(u.outputTokens))
                      : 0,
                };
                if (typeof u.reasoningTokens === "number" && Number.isFinite(u.reasoningTokens) && u.reasoningTokens > 0) {
                  parsedUsage.reasoningTokens = Math.round(u.reasoningTokens);
                }
                if (typeof u.cacheReadTokens === "number" && Number.isFinite(u.cacheReadTokens) && u.cacheReadTokens > 0) {
                  parsedUsage.cacheReadTokens = Math.round(u.cacheReadTokens);
                }
                if (typeof u.cacheWriteTokens === "number" && Number.isFinite(u.cacheWriteTokens) && u.cacheWriteTokens > 0) {
                  parsedUsage.cacheWriteTokens = Math.round(u.cacheWriteTokens);
                }
                if (typeof u.estimatedCostUsd === "number" && Number.isFinite(u.estimatedCostUsd)) {
                  parsedUsage.estimatedCostUsd = u.estimatedCostUsd;
                }
                return parsedUsage;
              })()
            : undefined,
        error: typeof nObj.error === "string" ? nObj.error : undefined,
        errorCode:
          typeof nObj.errorCode === "string" && nObj.errorCode.trim()
            ? (nObj.errorCode.trim() as ProviderErrorCode)
            : undefined,
        errorAction:
          nObj.errorAction === "settings" ||
          nObj.errorAction === "compact" ||
          nObj.errorAction === "retry" ||
          nObj.errorAction === "switch-local"
            ? (nObj.errorAction as ProviderErrorAction)
            : undefined,
        citations: Array.isArray(nObj.citations) ? (nObj.citations as CitationAnchor[]) : undefined,
        attachedQuotes: Array.isArray(nObj.attachedQuotes)
          ? (nObj.attachedQuotes as AttachedQuoteItem[])
          : undefined,
        attachedMentions: Array.isArray(nObj.attachedMentions)
          ? (() => {
              const validKinds = new Set<MentionKind>([
                "item",
                "pdf",
                "snapshot",
                "note",
                "collection",
                "tag",
                "clipboard",
              ]);
              const parsed: AttachedMentionContext[] = [];
              for (const rawM of nObj.attachedMentions as unknown[]) {
                if (!rawM || typeof rawM !== "object") continue;
                const m = rawM as Record<string, unknown>;
                const kind =
                  typeof m.kind === "string" && validKinds.has(m.kind as MentionKind)
                    ? (m.kind as MentionKind)
                    : null;
                const key = typeof m.key === "string" ? m.key.trim() : "";
                const label = typeof m.label === "string" ? m.label.trim() : "";
                if (!kind || !key || !label) continue;
                parsed.push({
                  id: typeof m.id === "string" && m.id.trim() ? m.id.trim() : `${kind}:${key}`,
                  kind,
                  key,
                  libraryID:
                    typeof m.libraryID === "number" && Number.isFinite(m.libraryID)
                      ? m.libraryID
                      : undefined,
                  label,
                  subtitle:
                    typeof m.subtitle === "string" && m.subtitle.trim()
                      ? m.subtitle.trim()
                      : undefined,
                  estimatedTokens:
                    typeof m.estimatedTokens === "number" && Number.isFinite(m.estimatedTokens)
                      ? Math.max(0, Math.round(m.estimatedTokens))
                      : 0,
                  ...(typeof m.textContent === "string" && m.textContent.trim()
                    ? { textContent: m.textContent.slice(0, 24_500) }
                    : {}),
                  ...(m.secretsRedacted === true ? { secretsRedacted: true } : {}),
                  ...(typeof m.redactedCount === "number" &&
                  Number.isFinite(m.redactedCount) &&
                  m.redactedCount > 0
                    ? { redactedCount: Math.round(m.redactedCount) }
                    : {}),
                });
              }
              return parsed.length > 0 ? parsed : undefined;
            })()
          : undefined,
        attachedCommands: Array.isArray(nObj.attachedCommands)
          ? (() => {
              const parsed: AttachedSlashCommand[] = [];
              for (const rawC of nObj.attachedCommands as unknown[]) {
                if (!rawC || typeof rawC !== "object") continue;
                const c = rawC as Record<string, unknown>;
                const kind =
                  c.kind === "skill" || c.kind === "mcp" || c.kind === "tool" ? c.kind : null;
                const trigger = typeof c.trigger === "string" ? c.trigger.trim() : "";
                const label = typeof c.label === "string" ? c.label.trim() : "";
                if (!kind || !trigger || !label) continue;
                parsed.push({
                  id: typeof c.id === "string" && c.id.trim() ? c.id.trim() : `${kind}:${trigger}`,
                  kind,
                  trigger,
                  label,
                  badge: typeof c.badge === "string" && c.badge.trim() ? c.badge.trim() : undefined,
                  skillId:
                    typeof c.skillId === "string" && c.skillId.trim()
                      ? c.skillId.trim()
                      : undefined,
                  toolName:
                    typeof c.toolName === "string" && c.toolName.trim()
                      ? c.toolName.trim()
                      : undefined,
                  serverId:
                    typeof c.serverId === "string" && c.serverId.trim()
                      ? c.serverId.trim()
                      : undefined,
                  serverName:
                    typeof c.serverName === "string" && c.serverName.trim()
                      ? c.serverName.trim()
                      : undefined,
                  ...(typeof c.color === "string" && c.color.trim()
                    ? { color: c.color.trim() }
                    : {}),
                  ...(c.isolated === true ? { isolated: true } : {}),
                  ...(c.autoTriggered === true ? { autoTriggered: true } : {}),
                });
              }
              return parsed.length > 0 ? parsed : undefined;
            })()
          : undefined,
        ...(nObj.isolated === true ? { isolated: true } : {}),
        ...(nObj.contextSource && typeof nObj.contextSource === "object"
          ? (() => {
              const cs = nObj.contextSource as Record<string, unknown>;
              const validSources = new Set([
                "note_selection",
                "pdf_selection",
                "selected_annotations",
                "last_reply",
                "clipboard",
              ]);
              if (typeof cs.source !== "string" || !validSources.has(cs.source)) return {};
              const cleaned: ContextSourceProvenance = {
                source: cs.source as ContextSourceProvenance["source"],
                ...(typeof cs.pageNumber === "number" &&
                Number.isFinite(cs.pageNumber) &&
                cs.pageNumber > 0
                  ? { pageNumber: Math.round(cs.pageNumber) }
                  : {}),
                ...(typeof cs.count === "number" && Number.isFinite(cs.count) && cs.count > 0
                  ? { count: Math.round(cs.count) }
                  : {}),
                ...(cs.secretsRedacted === true ? { secretsRedacted: true } : {}),
                ...(typeof cs.preview === "string" && cs.preview.trim()
                  ? { preview: cs.preview.trim().slice(0, 140) }
                  : {}),
              };
              return { contextSource: cleaned };
            })()
          : {}),
        toolActivities: Array.isArray(nObj.toolActivities)
          ? (nObj.toolActivities as ToolActivityRecord[])
          : undefined,
        proposals: Array.isArray(nObj.proposals)
          ? (nObj.proposals as ChatNode["proposals"])
          : undefined,
        clarifications: Array.isArray(nObj.clarifications)
          ? (nObj.clarifications as ChatNode["clarifications"])
          : undefined,
        contradictionRadar: sanitizeContradictionRadarReport(nObj.contradictionRadar),
        mathAudit: sanitizeMathTableAuditReport(nObj.mathAudit),
        toyRepro: sanitizeToyReproPayload(nObj.toyRepro),
        codeBridge: sanitizeCodeBridgeReport(nObj.codeBridge),
        deepResearch: sanitizeDeepResearchReport(nObj.deepResearch),
        ...(sanitizeSavedSideQuestionThreads(nObj.sideQuestions)
          ? { sideQuestions: sanitizeSavedSideQuestionThreads(nObj.sideQuestions) }
          : {}),
        ...(nObj.pinned === true ? { pinned: true } : {}),
        ...(typeof nObj.pinnedUpdatedAt === "number" && Number.isFinite(nObj.pinnedUpdatedAt)
          ? { pinnedUpdatedAt: nObj.pinnedUpdatedAt }
          : {}),
        createdAt: typeof nObj.createdAt === "number" ? nObj.createdAt : Date.now(),
        updatedAt: typeof nObj.updatedAt === "number" ? nObj.updatedAt : Date.now(),
      };
    }

    const rootNodeIds = Array.isArray(sObj.rootNodeIds)
      ? sObj.rootNodeIds.filter((r): r is string => typeof r === "string" && Boolean(nodes[r]))
      : Object.values(nodes)
          .filter((n) => n.parentId === null)
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((n) => n.id);

    sessions[id] = {
      id,
      title: typeof sObj.title === "string" && sObj.title.trim() ? sObj.title : "New chat",
      ...(typeof sObj.titleUpdatedAt === "number" && Number.isFinite(sObj.titleUpdatedAt)
        ? { titleUpdatedAt: sObj.titleUpdatedAt }
        : {}),
      scope:
        sObj.scope === "collection" || sObj.scope === "library" ? sObj.scope : "paper",
      ...(sObj.pinned === true
        ? {
            pinned: true,
            ...(typeof sObj.pinnedAt === "number" && Number.isFinite(sObj.pinnedAt)
              ? { pinnedAt: sObj.pinnedAt }
              : {}),
          }
        : {}),
      ...(typeof sObj.pinUpdatedAt === "number" && Number.isFinite(sObj.pinUpdatedAt)
        ? { pinUpdatedAt: sObj.pinUpdatedAt }
        : {}),
      createdAt: typeof sObj.createdAt === "number" ? sObj.createdAt : Date.now(),
      updatedAt: typeof sObj.updatedAt === "number" ? sObj.updatedAt : Date.now(),
      rootNodeIds,
      activeRootIndex: clampIndex(
        typeof sObj.activeRootIndex === "number" ? sObj.activeRootIndex : 0,
        rootNodeIds.length,
      ),
      activeLeafId: typeof sObj.activeLeafId === "string" ? sObj.activeLeafId : null,
      nodes,
    };
  }

  const activeSessionId =
    typeof obj.activeSessionId === "string" && sessions[obj.activeSessionId]
      ? obj.activeSessionId
      : (Object.values(sessions).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null);

  const deletedSessions = normalizeDeletedSessions(
    obj.deletedSessions as Record<string, unknown> | undefined,
  );

  return {
    schemaVersion: 1,
    paperItemKey:
      typeof obj.paperItemKey === "string" && obj.paperItemKey
        ? obj.paperItemKey
        : fallbackPaperItemKey,
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
    activeSessionId,
    sessions,
    ...(deletedSessions ? { deletedSessions } : {}),
  };
}

/**
 * Toggles the starred/pinned finding state on a single chat node (`FR-23.3`),
 * recording an explicit `pinnedUpdatedAt` timestamp for conflict-free cross-device sync.
 */
export function toggleNodePinInStore(
  store: PaperChatStore,
  sessionId: string,
  nodeId: string,
  now = Date.now(),
): { store: PaperChatStore; pinned: boolean } {
  const session = store.sessions[sessionId];
  const node = session?.nodes[nodeId];
  if (!session || !node) {
    return { store, pinned: false };
  }
  const nextPinned = !node.pinned;
  const nextNode: ChatNode = {
    ...node,
    ...(nextPinned ? { pinned: true } : { pinned: undefined }),
    pinnedUpdatedAt: now,
    updatedAt: Math.max(node.updatedAt, now),
  };
  if (!nextPinned) {
    delete nextNode.pinned;
  }
  const nextSession: ChatSession = {
    ...session,
    nodes: {
      ...session.nodes,
      [nodeId]: nextNode,
    },
    updatedAt: Math.max(session.updatedAt, now),
  };
  return {
    pinned: nextPinned,
    store: {
      ...store,
      updatedAt: Math.max(store.updatedAt, now),
      sessions: {
        ...store.sessions,
        [sessionId]: nextSession,
      },
    },
  };
}

/**
 * Inserts or updates a saved Side Question thread on a specific assistant `ChatNode`.
 */
export function upsertSideQuestionThreadInStore(
  store: PaperChatStore,
  sessionId: string,
  nodeId: string,
  thread: SavedSideQuestionThread,
  now = Date.now(),
): PaperChatStore {
  const session = store.sessions[sessionId];
  const node = session?.nodes[nodeId];
  if (!session || !node) return store;

  const existing = node.sideQuestions ?? [];
  const idx = existing.findIndex((item) => item.id === thread.id);
  const nextThreads =
    idx >= 0
      ? existing.map((item, i) => (i === idx ? thread : item))
      : [...existing, thread];

  const cleanThreads = sanitizeSavedSideQuestionThreads(nextThreads);
  const nextNode: ChatNode = {
    ...node,
    ...(cleanThreads && cleanThreads.length > 0 ? { sideQuestions: cleanThreads } : {}),
    updatedAt: Math.max(node.updatedAt, now),
  };
  if (!cleanThreads || cleanThreads.length === 0) {
    delete nextNode.sideQuestions;
  }

  return {
    ...store,
    updatedAt: Math.max(store.updatedAt, now),
    sessions: {
      ...store.sessions,
      [sessionId]: {
        ...session,
        nodes: {
          ...session.nodes,
          [nodeId]: nextNode,
        },
        updatedAt: Math.max(session.updatedAt, now),
      },
    },
  };
}

/**
 * Removes a saved Side Question thread from a specific assistant `ChatNode`.
 */
export function deleteSideQuestionThreadInStore(
  store: PaperChatStore,
  sessionId: string,
  nodeId: string,
  threadId: string,
  now = Date.now(),
): PaperChatStore {
  const session = store.sessions[sessionId];
  const node = session?.nodes[nodeId];
  if (!session || !node || !node.sideQuestions?.length) return store;

  const remaining = node.sideQuestions.filter((item) => item.id !== threadId);
  if (remaining.length === node.sideQuestions.length) return store;

  const nextNode: ChatNode = {
    ...node,
    ...(remaining.length > 0 ? { sideQuestions: remaining } : {}),
    updatedAt: Math.max(node.updatedAt, now),
  };
  if (remaining.length === 0) {
    delete nextNode.sideQuestions;
  }

  return {
    ...store,
    updatedAt: Math.max(store.updatedAt, now),
    sessions: {
      ...store.sessions,
      [sessionId]: {
        ...session,
        nodes: {
          ...session.nodes,
          [nodeId]: nextNode,
        },
        updatedAt: Math.max(session.updatedAt, now),
      },
    },
  };
}

export interface ChatOutlineItem {
  nodeId: string;
  role: "user" | "assistant";
  turnNumber: number;
  snippet: string;
  pinned: boolean;
  createdAt: number;
}

function summarizeTurnForOutline(node: ChatNode, maxChars = 96): string {
  const raw = getNodeMarkdownText(node)
    .replace(/```[\s\S]*?```/g, " [code] ")
    .replace(/[#>*_`~[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) {
    const xrayPart = node.parts.find((p) => p.type === "xray_card");
    if (xrayPart && xrayPart.type === "xray_card") {
      return xrayPart.payload.title || "X-Ray Lens";
    }
    const diffPart = node.parts.find((p) => p.type === "paper_diff_card");
    if (diffPart && diffPart.type === "paper_diff_card") {
      return `Diff: ${diffPart.payload.basePaper.shortLabel} → ${diffPart.payload.targetPaper.shortLabel}`;
    }
    const gapsPart = node.parts.find((p) => p.type === "research_gaps_card");
    if (gapsPart && gapsPart.type === "research_gaps_card") {
      return gapsPart.payload.title || `Research Gaps: ${gapsPart.payload.scopeLabel}`;
    }
    const preprintPart = node.parts.find((p) => p.type === "preprint_upgrade_card");
    if (preprintPart && preprintPart.type === "preprint_upgrade_card") {
      return preprintPart.payload.title || `Preprint Upgrades: ${preprintPart.payload.scopeLabel}`;
    }
    const queuePart = node.parts.find((p) => p.type === "reading_queue_card");
    if (queuePart && queuePart.type === "reading_queue_card") {
      return queuePart.payload.title || `Reading Queue: ${queuePart.payload.scopeLabel}`;
    }
    const guidedPart = node.parts.find((p) => p.type === "guided_read_card");
    if (guidedPart && guidedPart.type === "guided_read_card") {
      return `Guided Skim: ${guidedPart.payload.paperTitle}`;
    }
    const readingPathPart = node.parts.find((p) => p.type === "reading_path_card");
    if (readingPathPart && readingPathPart.type === "reading_path_card") {
      return `Reading Path: ${readingPathPart.payload.targetTitle}`;
    }
    if (node.contradictionRadar) {
      return node.contradictionRadar.scopeLabel || node.contradictionRadar.title || "Consensus & Contradiction Radar";
    }
    if (node.mathAudit) {
      return node.mathAudit.title || "Math & Table Audit";
    }
    if (node.toyRepro) {
      return node.toyRepro.title || "Toy Reproduction Lab";
    }
    if (node.codeBridge) {
      return node.codeBridge.title || `Code Bridge: ${node.codeBridge.repo.canonicalId}`;
    }
    if (node.deepResearch) {
      return node.deepResearch.title || `Deep Research: ${node.deepResearch.topic}`;
    }
    if (node.proposals && node.proposals.length > 0) {
      return node.proposals[0]!.title;
    }
    return node.role === "user" ? "(Attachment / command)" : "(Assistant turn)";
  }
  return raw.length > maxChars ? `${raw.slice(0, maxChars - 1).trimEnd()}…` : raw;
}

/**
 * Extracts a compact navigable turn outline for long chats (`FR-23.3`):
 * includes all user turns (numbered 1..N) plus all starred/pinned assistant findings.
 */
export function extractChatOutlineItems(activePath: readonly ChatNode[]): ChatOutlineItem[] {
  const items: ChatOutlineItem[] = [];
  let userTurn = 0;
  for (const node of activePath) {
    if (node.role === "user") {
      userTurn += 1;
      items.push({
        nodeId: node.id,
        role: "user",
        turnNumber: userTurn,
        snippet: summarizeTurnForOutline(node, 92),
        pinned: Boolean(node.pinned),
        createdAt: node.createdAt,
      });
    } else if (node.role === "assistant" && node.pinned) {
      items.push({
        nodeId: node.id,
        role: "assistant",
        turnNumber: Math.max(1, userTurn),
        snippet: summarizeTurnForOutline(node, 110),
        pinned: true,
        createdAt: node.createdAt,
      });
    }
  }
  return items;
}
