import type {
  ActiveStreamSnapshot,
  ApprovalProposal,
  ChatNode,
  ChatScope,
  ChatSession,
  CitationAnchor,
  ClarificationRequest,
  GeneratedAudioOutput,
  GeneratedFileOutput,
  GeneratedImageOutput,
  PaperChatStore,
  PendingMediaBlob,
  ProviderErrorAction,
  ProviderErrorCode,
  ReasoningEffort,
  StreamStatusPhase,
  TokenUsage,
  ToolActivityRecord,
} from "../types";
import { createUuid } from "../uiHelpers";
import { updateNode, withMarkdownText } from "./tree";

export interface ActiveStreamState {
  requestId: string;
  storeKey: string;
  sessionId: string;
  assistantNodeId: string;
  scope: ChatScope;
  libraryID?: number;
  model: string;
  reasoningEffort?: ReasoningEffort;
  statusPhase?: StreamStatusPhase | null;
  text: string;
  reasoning: string;
  isReasoningActive: boolean;
  accumulatedReasoningMs: number;
  activeReasoningSegmentStartAt: number | null;
  toolActivities: ToolActivityRecord[];
  proposals: ApprovalProposal[];
  clarifications?: ClarificationRequest[];
  ephemeralImages: GeneratedImageOutput[];
  ephemeralAudios: GeneratedAudioOutput[];
  ephemeralFiles?: GeneratedFileOutput[];
}

export function upsertToolActivity(
  existing: ToolActivityRecord[] | undefined,
  incoming: ToolActivityRecord,
): ToolActivityRecord[] {
  const list = existing ?? [];
  let idx = list.findIndex((item) => item.id === incoming.id);
  if (idx === -1 && incoming.status !== "running") {
    idx = list.findIndex((item) => item.status === "running" && item.name === incoming.name);
  }
  if (idx === -1) {
    return [...list, incoming];
  }
  return list.map((item, i) => {
    if (i !== idx) return item;
    const mergedCodeExec =
      item.codeExecution || incoming.codeExecution
        ? {
            ...(item.codeExecution ?? {}),
            ...(incoming.codeExecution ?? {}),
          }
        : undefined;
    return {
      ...item,
      ...incoming,
      id: item.id,
      ...(mergedCodeExec ? { codeExecution: mergedCodeExec } : {}),
    };
  });
}

export function finalizeRunningTools(
  activities: ToolActivityRecord[] | undefined,
  terminalStatus: "done" | "error",
): ToolActivityRecord[] | undefined {
  if (!activities || activities.length === 0) return activities;
  let changed = false;
  const next = activities.map((act) => {
    if (act.status === "running") {
      changed = true;
      return { ...act, status: terminalStatus };
    }
    return act;
  });
  return changed ? next : activities;
}

export function upsertProposalList(
  existing: ApprovalProposal[] | undefined,
  incoming: ApprovalProposal,
): ApprovalProposal[] {
  const list = existing ?? [];
  const idx = list.findIndex((item) => item.id === incoming.id);
  if (idx === -1) {
    return [...list, incoming];
  }
  return list.map((item, i) => (i === idx ? incoming : item));
}

/**
 * Merges stream-created proposals into an existing node without overwriting proposals
 * that the user has already approved, rejected, or undone mid-stream.
 */
export function mergeProposalsPreservingResolved(
  existing: ApprovalProposal[] | undefined,
  incoming: ApprovalProposal[] | undefined,
): ApprovalProposal[] | undefined {
  if (!incoming || incoming.length === 0) return existing;
  const result = [...(existing ?? [])];
  for (const prop of incoming) {
    const idx = result.findIndex((item) => item.id === prop.id);
    if (idx === -1) {
      result.push(prop);
    } else if (result[idx]!.status === "pending") {
      result[idx] = prop;
    }
  }
  return result;
}

export function upsertClarificationList(
  existing: ClarificationRequest[] | undefined,
  incoming: ClarificationRequest,
): ClarificationRequest[] {
  const list = existing ?? [];
  const idx = list.findIndex((item) => item.id === incoming.id);
  if (idx === -1) {
    return [...list, incoming];
  }
  return list.map((item, i) => (i === idx ? incoming : item));
}

export function mergeClarificationsPreservingResolved(
  existing: ClarificationRequest[] | undefined,
  incoming: ClarificationRequest[] | undefined,
  finalizePendingAsCancelled = false,
): ClarificationRequest[] | undefined {
  const merged = [...(existing ?? [])];
  for (const clar of incoming ?? []) {
    const idx = merged.findIndex((item) => item.id === clar.id);
    if (idx === -1) {
      merged.push(clar);
    } else if (merged[idx]!.status === "pending" || clar.status !== "pending") {
      merged[idx] = clar;
    }
  }
  if (merged.length === 0) return existing;
  if (!finalizePendingAsCancelled) return merged;
  return merged.map((c) => (c.status === "pending" ? { ...c, status: "cancelled" as const } : c));
}

export function toActiveStreamSnapshot(stream: ActiveStreamState): ActiveStreamSnapshot {
  return {
    requestId: stream.requestId,
    storeKey: stream.storeKey,
    sessionId: stream.sessionId,
    assistantNodeId: stream.assistantNodeId,
    model: stream.model,
    reasoningEffort: stream.reasoningEffort,
    statusPhase: stream.statusPhase ?? null,
    isReasoningActive: stream.isReasoningActive,
    accumulatedReasoningMs: stream.accumulatedReasoningMs,
    activeReasoningSegmentStartAt: stream.activeReasoningSegmentStartAt,
  };
}

export function computeActiveStreamElapsedMs(
  snapshot: ActiveStreamSnapshot,
  now = Date.now(),
): number {
  const runningMs =
    snapshot.isReasoningActive && snapshot.activeReasoningSegmentStartAt !== null
      ? Math.max(0, now - snapshot.activeReasoningSegmentStartAt)
      : 0;
  return Math.max(0, snapshot.accumulatedReasoningMs + runningMs);
}

/**
 * Overlays a live in-progress background stream onto a loaded PaperChatStore so switching
 * back to a paper immediately displays all accumulated reasoning, tools, proposals, and text.
 */
export function overlayActiveStreamOnStore(
  store: PaperChatStore,
  stream: ActiveStreamState,
  now = Date.now(),
): PaperChatStore {
  if (store.paperItemKey !== stream.storeKey) {
    return store;
  }
  const sess = store.sessions[stream.sessionId];
  if (!sess || !sess.nodes[stream.assistantNodeId]) {
    return store;
  }

  const nextSess = updateNode(
    sess,
    stream.assistantNodeId,
    (node) => ({
      ...node,
      parts: stream.text ? withMarkdownText(node.parts, stream.text) : node.parts,
      reasoning: stream.reasoning || node.reasoning,
      model: stream.model || node.model,
      reasoningEffort: stream.reasoningEffort ?? node.reasoningEffort,
      toolActivities:
        stream.toolActivities.length > 0 ? [...stream.toolActivities] : node.toolActivities,
      proposals: mergeProposalsPreservingResolved(node.proposals, stream.proposals),
      clarifications: mergeClarificationsPreservingResolved(
        node.clarifications,
        stream.clarifications,
      ),
      ephemeralImages:
        stream.ephemeralImages.length > 0 ? [...stream.ephemeralImages] : node.ephemeralImages,
      ephemeralAudios:
        stream.ephemeralAudios.length > 0 ? [...stream.ephemeralAudios] : node.ephemeralAudios,
      ephemeralFiles:
        stream.ephemeralFiles && stream.ephemeralFiles.length > 0
          ? [...stream.ephemeralFiles]
          : node.ephemeralFiles,
      updatedAt: now,
    }),
    false,
  );

  return {
    ...store,
    activeSessionId: stream.sessionId,
    sessions: {
      ...store.sessions,
      [stream.sessionId]: nextSess,
    },
  };
}

/**
 * Applies a finalized background stream result (success or abort) onto a loaded store
 * without losing any concurrent session edits or already-resolved approval proposals.
 */
export function applyCompletedStreamToStore(
  store: PaperChatStore,
  stream: ActiveStreamState,
  completion: {
    finalText: string;
    citations?: CitationAnchor[];
    model: string;
    usage?: TokenUsage;
    reasoningDurationMs?: number;
    aborted?: boolean;
  },
  now = Date.now(),
): PaperChatStore | null {
  if (store.paperItemKey !== stream.storeKey) {
    return null;
  }
  const sess = store.sessions[stream.sessionId];
  if (!sess || !sess.nodes[stream.assistantNodeId]) {
    return null;
  }

  const finalizedTools = finalizeRunningTools(
    stream.toolActivities.length > 0
      ? stream.toolActivities
      : sess.nodes[stream.assistantNodeId]?.toolActivities,
    completion.aborted ? "error" : "done",
  );

  const nextSess = updateNode(sess, stream.assistantNodeId, (node) => ({
    ...node,
    parts: withMarkdownText(node.parts, completion.finalText),
    reasoning: stream.reasoning || node.reasoning,
    citations:
      completion.citations && completion.citations.length > 0
        ? completion.citations
        : node.citations,
    model: completion.model || node.model,
    reasoningEffort: stream.reasoningEffort ?? node.reasoningEffort,
    usage: completion.usage ?? node.usage,
    reasoningDurationMs: completion.reasoningDurationMs ?? node.reasoningDurationMs,
    toolActivities: finalizedTools,
    proposals: mergeProposalsPreservingResolved(node.proposals, stream.proposals),
    clarifications: mergeClarificationsPreservingResolved(
      node.clarifications,
      stream.clarifications,
      true,
    ),
    ephemeralImages:
      stream.ephemeralImages.length > 0 ? [...stream.ephemeralImages] : node.ephemeralImages,
    ephemeralAudios:
      stream.ephemeralAudios.length > 0 ? [...stream.ephemeralAudios] : node.ephemeralAudios,
    ephemeralFiles:
      stream.ephemeralFiles && stream.ephemeralFiles.length > 0
        ? [...stream.ephemeralFiles]
        : node.ephemeralFiles,
    updatedAt: now,
  }));

  return {
    ...store,
    updatedAt: now,
    sessions: {
      ...store.sessions,
      [stream.sessionId]: nextSess,
    },
  };
}

export function applyFailedStreamToStore(
  store: PaperChatStore,
  stream: ActiveStreamState,
  failure: {
    error: string;
    code?: ProviderErrorCode;
    action?: ProviderErrorAction;
  },
  now = Date.now(),
): PaperChatStore | null {
  if (store.paperItemKey !== stream.storeKey) {
    return null;
  }
  const sess = store.sessions[stream.sessionId];
  if (!sess || !sess.nodes[stream.assistantNodeId]) {
    return null;
  }

  const finalizedTools = finalizeRunningTools(
    stream.toolActivities.length > 0
      ? stream.toolActivities
      : sess.nodes[stream.assistantNodeId]?.toolActivities,
    "error",
  );

  const nextSess = updateNode(sess, stream.assistantNodeId, (node) => ({
    ...node,
    parts: stream.text ? withMarkdownText(node.parts, stream.text) : node.parts,
    reasoning: stream.reasoning || node.reasoning,
    reasoningDurationMs:
      stream.accumulatedReasoningMs > 0 ? stream.accumulatedReasoningMs : node.reasoningDurationMs,
    error: failure.error,
    errorCode: failure.code,
    errorAction: failure.action,
    toolActivities: finalizedTools,
    proposals: mergeProposalsPreservingResolved(node.proposals, stream.proposals),
    clarifications: mergeClarificationsPreservingResolved(
      node.clarifications,
      stream.clarifications,
      true,
    ),
    ephemeralImages:
      stream.ephemeralImages.length > 0 ? [...stream.ephemeralImages] : node.ephemeralImages,
    ephemeralAudios:
      stream.ephemeralAudios.length > 0 ? [...stream.ephemeralAudios] : node.ephemeralAudios,
    ephemeralFiles:
      stream.ephemeralFiles && stream.ephemeralFiles.length > 0
        ? [...stream.ephemeralFiles]
        : node.ephemeralFiles,
    updatedAt: now,
  }));

  return {
    ...store,
    updatedAt: now,
    sessions: {
      ...store.sessions,
      [stream.sessionId]: nextSess,
    },
  };
}

/**
 * Converts every `ephemeralImages` and `ephemeralAudios` entry across a store into persistent
 * `media_ref` content parts plus `PendingMediaBlob[]` ready for synced Zotero storage.
 * Reuses deterministic `assetId`s when already assigned by the host and deduplicates against
 * existing `media_ref` entries on each node so concurrent UI & host saves never lose or duplicate media.
 */
export function materializeEphemeralMediaOnStore(
  store: PaperChatStore,
  extraPendingMedia: PendingMediaBlob[] = [],
): {
  store: PaperChatStore;
  pendingMedia: PendingMediaBlob[];
  newDataUrls: Record<string, string>;
  mutated: boolean;
} {
  const pendingMediaById = new Map<string, PendingMediaBlob>();
  for (const blob of extraPendingMedia) {
    pendingMediaById.set(blob.assetId, blob);
  }
  const newDataUrls: Record<string, string> = {};
  let mutated = false;

  const updatedSessions: Record<string, ChatSession> = {};
  for (const [sid, session] of Object.entries(store.sessions)) {
    let sessionChanged = false;
    const updatedNodes: Record<string, ChatNode> = {};
    for (const [nid, node] of Object.entries(session.nodes)) {
      const hasImages = Boolean(node.ephemeralImages && node.ephemeralImages.length > 0);
      const hasAudios = Boolean(node.ephemeralAudios && node.ephemeralAudios.length > 0);
      const hasFiles = Boolean(node.ephemeralFiles && node.ephemeralFiles.length > 0);
      if (hasImages || hasAudios || hasFiles) {
        sessionChanged = true;
        mutated = true;
        const nextParts = [...node.parts];
        const existingAssetIds = new Set(
          nextParts
            .filter(
              (
                p,
              ): p is Extract<ChatNode["parts"][number], { type: "media_ref" | "file_ref" }> =>
                p.type === "media_ref" || p.type === "file_ref",
            )
            .map((p) => p.assetId),
        );

        for (const img of node.ephemeralImages ?? []) {
          const assetId = img.assetId?.trim() || `img-${createUuid().slice(0, 12)}`;
          const caption = img.caption?.trim() || "Generated image";
          if (!pendingMediaById.has(assetId)) {
            pendingMediaById.set(assetId, {
              assetId,
              mimeType: img.mimeType,
              dataBase64: img.dataBase64,
              caption,
              ...(img.provider ? { provider: img.provider } : {}),
              ...(img.model ? { model: img.model } : {}),
            });
          }
          newDataUrls[assetId] = `data:${img.mimeType};base64,${img.dataBase64}`;
          if (!existingAssetIds.has(assetId)) {
            existingAssetIds.add(assetId);
            nextParts.push({
              type: "media_ref",
              assetId,
              mimeType: img.mimeType,
              caption,
              ...(img.provider ? { provider: img.provider } : {}),
              ...(img.model ? { model: img.model } : {}),
            });
          }
        }

        for (const aud of node.ephemeralAudios ?? []) {
          const assetId = aud.assetId?.trim() || `aud-${createUuid().slice(0, 12)}`;
          const caption = aud.transcript?.trim() || "Generated audio";
          if (!pendingMediaById.has(assetId)) {
            pendingMediaById.set(assetId, {
              assetId,
              mimeType: aud.mimeType,
              dataBase64: aud.dataBase64,
              caption,
            });
          }
          newDataUrls[assetId] = `data:${aud.mimeType};base64,${aud.dataBase64}`;
          if (!existingAssetIds.has(assetId)) {
            existingAssetIds.add(assetId);
            nextParts.push({
              type: "media_ref",
              assetId,
              mimeType: aud.mimeType,
              caption,
            });
          }
        }

        for (const file of node.ephemeralFiles ?? []) {
          const assetId = file.assetId?.trim() || `file-${createUuid().slice(0, 12)}`;
          const name = file.name.trim() || "output-file";
          const mimeType = file.mimeType || "application/octet-stream";
          if (!pendingMediaById.has(assetId) && file.dataBase64) {
            pendingMediaById.set(assetId, {
              assetId,
              mimeType,
              dataBase64: file.dataBase64,
              caption: name,
              ...(file.provider ? { provider: file.provider } : {}),
              ...(file.model ? { model: file.model } : {}),
            });
          }
          if (file.dataBase64) {
            newDataUrls[assetId] = `data:${mimeType};base64,${file.dataBase64}`;
          }
          if (!existingAssetIds.has(assetId)) {
            existingAssetIds.add(assetId);
            nextParts.push({
              type: "file_ref",
              assetId,
              name,
              mimeType,
              kind: file.kind,
              byteSize: file.byteSize,
              ...(file.textContent ? { textContent: file.textContent.slice(0, 32_000) } : {}),
              ...(file.provider ? { provider: file.provider } : {}),
              ...(file.model ? { model: file.model } : {}),
              source: "assistant",
            });
          }
        }

        const copy: ChatNode = { ...node, parts: nextParts };
        delete copy.ephemeralImages;
        delete copy.ephemeralAudios;
        delete copy.ephemeralFiles;
        updatedNodes[nid] = copy;
      } else {
        updatedNodes[nid] = node;
      }
    }
    updatedSessions[sid] = sessionChanged ? { ...session, nodes: updatedNodes } : session;
  }

  return {
    store: mutated ? { ...store, sessions: updatedSessions, updatedAt: Date.now() } : store,
    pendingMedia: Array.from(pendingMediaById.values()),
    newDataUrls,
    mutated,
  };
}
