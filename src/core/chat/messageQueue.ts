/**
 * Pure TypeScript chat message queue state & scheduling helpers.
 * Supports two send behaviors while an assistant reply is actively streaming:
 * - `"queue"` (default): appends follow-up drafts to a per-session FIFO queue and
 *   automatically dispatches them once the active stream completes cleanly.
 * - `"send_now"`: interrupts the active stream and dispatches the new turn immediately.
 */

import type {
  AttachedContextItem,
  AttachedExternalFile,
  AttachedMentionContext,
  AttachedQuoteItem,
  AttachedSlashCommand,
  SamplingParameters,
  SendWhileStreamingMode,
  SlashCommandCandidate,
} from "../types";

export const DEFAULT_SEND_WHILE_STREAMING_MODE: SendWhileStreamingMode = "queue";

export function sanitizeSendWhileStreamingMode(raw: unknown): SendWhileStreamingMode {
  return raw === "send_now" ? "send_now" : "queue";
}

export interface QueuedChatImage {
  id: string;
  mimeType: string;
  dataBase64: string;
  dataUrl: string;
  name: string;
  byteSize: number;
  pdfCropRef?: {
    attachmentKey: string;
    pageIndex: number;
    rect: [number, number, number, number];
  };
}

export interface QueuedChatMessage {
  id: string;
  storeKey: string;
  sessionId: string;
  /** Original trimmed Markdown typed by the user (used when restoring back to composer for edit) */
  rawText: string;
  /** Display / fallback text resolved when attachments or slash commands are sent without prose */
  displayText: string;
  quotes: AttachedQuoteItem[];
  /** Original composer selection pills so Edit restores them losslessly */
  selections: AttachedContextItem[];
  mentions: AttachedMentionContext[];
  /** Original slash command candidates so Edit restores the composer pill bar losslessly */
  slashCommands: SlashCommandCandidate[];
  /** Resolved slash commands (including inline typed `/triggers`) sent on the turn */
  attachedCommands: AttachedSlashCommand[];
  images: QueuedChatImage[];
  files: AttachedExternalFile[];
  /** Preserve opt-in single-turn isolated mode across queuing/re-editing (FR-50.2) */
  isolated?: boolean;
  /** Preserve per-turn sampling override across queuing/re-editing (FR-50.1) */
  sampling?: SamplingParameters;
  createdAt: number;
}

export type QueuePauseReason = "stopped" | "error" | "privacy";

export interface SessionMessageQueueState {
  items: QueuedChatMessage[];
  pausedReason: QueuePauseReason | null;
}

export type ChatMessageQueuesMap = Record<string, SessionMessageQueueState>;

const EMPTY_SESSION_QUEUE: SessionMessageQueueState = {
  items: [],
  pausedReason: null,
};

export function makeQueueScopeKey(storeKey: string, sessionId: string): string {
  return `${storeKey}::${sessionId}`;
}

export function getSessionQueue(
  queues: ChatMessageQueuesMap,
  storeKey: string | null | undefined,
  sessionId: string | null | undefined,
): SessionMessageQueueState {
  if (!storeKey || !sessionId) {
    return EMPTY_SESSION_QUEUE;
  }
  return queues[makeQueueScopeKey(storeKey, sessionId)] ?? EMPTY_SESSION_QUEUE;
}

export function enqueueSessionMessage(
  queues: ChatMessageQueuesMap,
  item: QueuedChatMessage,
  options?: { clearPause?: boolean },
): ChatMessageQueuesMap {
  const key = makeQueueScopeKey(item.storeKey, item.sessionId);
  const existing = queues[key] ?? EMPTY_SESSION_QUEUE;
  const clearPause = options?.clearPause !== false;
  return {
    ...queues,
    [key]: {
      items: [...existing.items, item],
      pausedReason: clearPause ? null : existing.pausedReason,
    },
  };
}

export function dequeueNextSessionMessage(
  queues: ChatMessageQueuesMap,
  storeKey: string,
  sessionId: string,
): { item: QueuedChatMessage | null; nextQueues: ChatMessageQueuesMap } {
  const key = makeQueueScopeKey(storeKey, sessionId);
  const existing = queues[key];
  if (!existing || existing.items.length === 0) {
    return { item: null, nextQueues: queues };
  }
  const [first, ...rest] = existing.items;
  const nextQueues: ChatMessageQueuesMap = { ...queues };
  if (rest.length === 0) {
    delete nextQueues[key];
  } else {
    nextQueues[key] = {
      items: rest,
      pausedReason: null,
    };
  }
  return { item: first ?? null, nextQueues };
}

export function removeQueuedMessage(
  queues: ChatMessageQueuesMap,
  storeKey: string,
  sessionId: string,
  messageId: string,
): { removed: QueuedChatMessage | null; nextQueues: ChatMessageQueuesMap } {
  const key = makeQueueScopeKey(storeKey, sessionId);
  const existing = queues[key];
  if (!existing || existing.items.length === 0) {
    return { removed: null, nextQueues: queues };
  }
  const idx = existing.items.findIndex((item) => item.id === messageId);
  if (idx === -1) {
    return { removed: null, nextQueues: queues };
  }
  const removed = existing.items[idx] ?? null;
  const rest = existing.items.filter((item) => item.id !== messageId);
  const nextQueues: ChatMessageQueuesMap = { ...queues };
  if (rest.length === 0) {
    delete nextQueues[key];
  } else {
    nextQueues[key] = {
      ...existing,
      items: rest,
    };
  }
  return { removed, nextQueues };
}

export function moveQueuedMessageUp(
  queues: ChatMessageQueuesMap,
  storeKey: string,
  sessionId: string,
  messageId: string,
): ChatMessageQueuesMap {
  const key = makeQueueScopeKey(storeKey, sessionId);
  const existing = queues[key];
  if (!existing || existing.items.length < 2) {
    return queues;
  }
  const idx = existing.items.findIndex((item) => item.id === messageId);
  if (idx <= 0) {
    return queues;
  }
  const nextItems = [...existing.items];
  const prev = nextItems[idx - 1]!;
  nextItems[idx - 1] = nextItems[idx]!;
  nextItems[idx] = prev;
  return {
    ...queues,
    [key]: {
      ...existing,
      items: nextItems,
    },
  };
}

export function pauseSessionQueue(
  queues: ChatMessageQueuesMap,
  storeKey: string,
  sessionId: string,
  reason: QueuePauseReason,
): ChatMessageQueuesMap {
  const key = makeQueueScopeKey(storeKey, sessionId);
  const existing = queues[key];
  if (!existing || existing.items.length === 0) {
    return queues;
  }
  if (existing.pausedReason === reason) {
    return queues;
  }
  return {
    ...queues,
    [key]: {
      ...existing,
      pausedReason: reason,
    },
  };
}

export function resumeSessionQueue(
  queues: ChatMessageQueuesMap,
  storeKey: string,
  sessionId: string,
): ChatMessageQueuesMap {
  const key = makeQueueScopeKey(storeKey, sessionId);
  const existing = queues[key];
  if (!existing || existing.pausedReason === null) {
    return queues;
  }
  return {
    ...queues,
    [key]: {
      ...existing,
      pausedReason: null,
    },
  };
}

export function clearSessionQueue(
  queues: ChatMessageQueuesMap,
  storeKey: string,
  sessionId: string,
): ChatMessageQueuesMap {
  const key = makeQueueScopeKey(storeKey, sessionId);
  if (!(key in queues)) {
    return queues;
  }
  const nextQueues: ChatMessageQueuesMap = { ...queues };
  delete nextQueues[key];
  return nextQueues;
}

export function clearStoreQueues(
  queues: ChatMessageQueuesMap,
  storeKey: string,
): ChatMessageQueuesMap {
  const prefix = `${storeKey}::`;
  let changed = false;
  const nextQueues: ChatMessageQueuesMap = {};
  for (const [key, val] of Object.entries(queues)) {
    if (key.startsWith(prefix)) {
      changed = true;
    } else {
      nextQueues[key] = val;
    }
  }
  return changed ? nextQueues : queues;
}

export function canAutoDrainSessionQueue(params: {
  queueState: SessionMessageQueueState;
  isStreaming: boolean;
  isCompacting: boolean;
  storeReady: boolean;
  hasActiveProvider: boolean;
  hasActiveSession: boolean;
  shouldDeferForAutoCompact?: boolean;
}): boolean {
  if (params.isStreaming || params.isCompacting) return false;
  if (!params.storeReady || !params.hasActiveProvider || !params.hasActiveSession) return false;
  if (params.shouldDeferForAutoCompact) return false;
  if (params.queueState.pausedReason !== null) return false;
  return params.queueState.items.length > 0;
}

export interface QueuedAttachmentSummary {
  quotesCount: number;
  mentionsCount: number;
  commandsCount: number;
  imagesCount: number;
  filesCount: number;
  totalCount: number;
}

export function summarizeQueuedAttachments(item: QueuedChatMessage): QueuedAttachmentSummary {
  const quotesCount = item.quotes.length;
  const mentionsCount = item.mentions.length;
  const commandsCount = item.attachedCommands.length;
  const imagesCount = item.images.length;
  const filesCount = item.files.length;
  return {
    quotesCount,
    mentionsCount,
    commandsCount,
    imagesCount,
    filesCount,
    totalCount: quotesCount + mentionsCount + commandsCount + imagesCount + filesCount,
  };
}
