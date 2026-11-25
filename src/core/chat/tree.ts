import type {
  ChatNode,
  ChatScope,
  ChatSession,
  CitationAnchor,
  ContentPart,
  LlmChatMessage,
  PaperChatStore,
  ReasoningEffort,
  TokenUsage,
  ToolActivityRecord,
} from "../types";
import { createUuid, deriveThreadTitle, estimateTokens } from "../uiHelpers";

export interface SiblingInfo {
  siblingIds: string[];
  index: number;
  total: number;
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
  model?: string;
  usage?: TokenUsage;
  citations?: CitationAnchor[];
  attachedQuotes?: Array<{ text: string; pageNumber?: number }>;
  toolActivities?: ToolActivityRecord[];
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
    model: input.model,
    usage: input.usage,
    citations: input.citations,
    attachedQuotes: input.attachedQuotes,
    toolActivities: input.toolActivities,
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
    attachedQuotes?: Array<{ text: string; pageNumber?: number }>;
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
  const { session: nextSession, node } = appendNode(session, {
    parentId: target.parentId,
    role: "user",
    parts: nextParts,
    attachedQuotes: options?.attachedQuotes ?? target.attachedQuotes,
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
 * Determines whether the active conversation path has grown long enough to trigger
 * automatic non-destructive context compaction.
 */
export function shouldAutoCompactBranch(
  activePath: ChatNode[],
  conversationTokens: number,
  maxContextTokens: number,
  thresholdRatio = 0.82,
): boolean {
  if (maxContextTokens <= 0 || conversationTokens < maxContextTokens * thresholdRatio) {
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
  return turnsSinceCompaction.length >= 4;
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
        if (part.type === "media_ref" && part.assetId) {
          referenced.add(part.assetId);
        }
      }
    }
  }
  return referenced;
}

/**
 * Derives the linear LLM prompt message list from an active branch path, respecting the
 * latest compaction checkpoint along that path (FR-2.2 & FR-2.8).
 */
export function buildLlmHistoryFromPath(
  path: ChatNode[],
  mediaResolver?: (assetId: string) => { mimeType: string; dataBase64: string } | null,
): LlmChatMessage[] {
  let lastCompactionIdx = -1;
  for (let i = path.length - 1; i >= 0; i -= 1) {
    if (path[i]?.kind === "compaction") {
      lastCompactionIdx = i;
      break;
    }
  }

  const out: LlmChatMessage[] = [];
  if (lastCompactionIdx >= 0) {
    const checkpoint = path[lastCompactionIdx]!;
    const summaryText = getNodeMarkdownText(checkpoint).trim();
    if (checkpoint.opaqueCompactionPayload) {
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
  for (let i = sliceStart; i < path.length; i += 1) {
    const node = path[i];
    if (!node || node.kind === "compaction") {
      continue;
    }
    if (node.role !== "user" && node.role !== "assistant") {
      continue;
    }

    const parts: LlmChatMessage["parts"] = [];
    const text = getNodeMarkdownText(node).trim();
    if (text) {
      parts.push({ type: "text", text });
    }

    if (mediaResolver) {
      for (const part of node.parts) {
        if (part.type === "media_ref") {
          const resolved = mediaResolver(part.assetId);
          if (resolved) {
            if (resolved.mimeType.toLowerCase().startsWith("audio/")) {
              const caption = part.caption?.trim();
              parts.push({
                type: "text",
                text: caption ? `[Audio: ${caption}]` : "[Audio clip attached]",
              });
            } else {
              parts.push({
                type: "image",
                mimeType: resolved.mimeType,
                dataBase64: resolved.dataBase64,
              });
            }
          }
        }
      }
    }

    if (parts.length > 0) {
      out.push({ role: node.role, parts });
    }
  }

  return out;
}

export function estimateActivePathTokens(path: ChatNode[]): number {
  const history = buildLlmHistoryFromPath(path);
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

function mergeNode(localNode: ChatNode, remoteNode: ChatNode): ChatNode {
  const primary = remoteNode.updatedAt > localNode.updatedAt ? remoteNode : localNode;
  const secondary = primary === remoteNode ? localNode : remoteNode;
  const mergedChildrenIds = mergeOrderedUniqueIds(localNode.childrenIds, remoteNode.childrenIds);

  // Preserve the active child chosen by whichever copy was updated most recently
  const primaryActiveChildId = primary.childrenIds[primary.activeChildIndex];
  const resolvedIndex = primaryActiveChildId
    ? Math.max(0, mergedChildrenIds.indexOf(primaryActiveChildId))
    : Math.max(0, mergedChildrenIds.length - 1);

  return {
    ...secondary,
    ...primary,
    childrenIds: mergedChildrenIds,
    activeChildIndex: clampIndex(resolvedIndex, mergedChildrenIds.length),
    createdAt: Math.min(localNode.createdAt, remoteNode.createdAt),
    updatedAt: Math.max(localNode.updatedAt, remoteNode.updatedAt),
  };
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

  const base: ChatSession = {
    id: local.id,
    title: newerSession.title || local.title || remote.title,
    scope: newerSession.scope,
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
 * Deterministic cross-device conflict merger for `PaperChatStore` (FR-2.6).
 */
export function mergePaperChatStores(
  local: PaperChatStore,
  remote: PaperChatStore,
): PaperChatStore {
  const mergedSessions: Record<string, ChatSession> = {};
  const allSessionIds = new Set<string>([
    ...Object.keys(local.sessions),
    ...Object.keys(remote.sessions),
  ]);

  for (const sessionId of allSessionIds) {
    const lSess = local.sessions[sessionId];
    const rSess = remote.sessions[sessionId];
    if (lSess && rSess) {
      mergedSessions[sessionId] = mergeChatSessions(lSess, rSess);
    } else if (lSess) {
      mergedSessions[sessionId] = lSess;
    } else if (rSess) {
      mergedSessions[sessionId] = rSess;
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
          // Never allow giant raw base64 data URLs to bloat synced JSON
          const sanitizedText = part.text
            .replace(
              /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g,
              "[omitted-inline-image]",
            )
            .replace(
              /data:audio\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g,
              "[omitted-inline-audio]",
            );
          return { type: "markdown", text: sanitizedText };
        }
        if (part.type === "media_ref" && options?.stripMediaBinaryMeta) {
          return {
            type: "media_ref",
            assetId: part.assetId,
            mimeType: part.mimeType,
            caption: part.caption ?? "Attached media (binary omitted in Note sync mode)",
          };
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
      if (node.toolActivities?.length) rest.toolActivities = node.toolActivities;
      if (node.proposals?.length) rest.proposals = node.proposals;
      if (node.usage) rest.usage = node.usage;
      if (node.error) rest.error = node.error;
      if (node.citations?.length) rest.citations = node.citations;
      if (node.attachedQuotes?.length) rest.attachedQuotes = node.attachedQuotes;
      if (node.model) rest.model = node.model;

      cleanNodes[nodeId] = rest;
    }

    cleanSessions[sessionId] = {
      id: session.id,
      title: session.title,
      scope: session.scope,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      rootNodeIds: [...session.rootNodeIds],
      activeRootIndex: session.activeRootIndex,
      activeLeafId: session.activeLeafId,
      nodes: cleanNodes,
    };
  }

  return {
    schemaVersion: 1,
    paperItemKey: store.paperItemKey,
    updatedAt: store.updatedAt,
    activeSessionId: store.activeSessionId,
    sessions: cleanSessions,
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
      const parts = Array.isArray(nObj.parts)
        ? (nObj.parts as ContentPart[])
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
        citations: Array.isArray(nObj.citations) ? (nObj.citations as CitationAnchor[]) : undefined,
        attachedQuotes: Array.isArray(nObj.attachedQuotes)
          ? (nObj.attachedQuotes as Array<{ text: string; pageNumber?: number }>)
          : undefined,
        toolActivities: Array.isArray(nObj.toolActivities)
          ? (nObj.toolActivities as ToolActivityRecord[])
          : undefined,
        proposals: Array.isArray(nObj.proposals)
          ? (nObj.proposals as ChatNode["proposals"])
          : undefined,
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
      scope:
        sObj.scope === "collection" || sObj.scope === "library" ? sObj.scope : "paper",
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

  return {
    schemaVersion: 1,
    paperItemKey:
      typeof obj.paperItemKey === "string" && obj.paperItemKey
        ? obj.paperItemKey
        : fallbackPaperItemKey,
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
    activeSessionId,
    sessions,
  };
}
