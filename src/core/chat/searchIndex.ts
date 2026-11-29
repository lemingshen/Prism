/**
 * Pure TypeScript Global Chat Search Index & Query Engine (Epic 12: FR-12.4).
 * Indexes message text, session titles, paper titles, and all non-active branches across
 * every paper-bound and workspace `PaperChatStore`.
 * Stored device-locally in Zotero profile cache (never synced via WebDAV).
 *
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import {
  WORKSPACE_STORE_KEY,
  type ChatHistoryAttachmentFilter,
  type ChatHistoryOverview,
  type ChatHistoryOverviewStats,
  type ChatHistorySessionSummary,
  type ChatHistorySortBy,
  type ChatHistoryStoreGroup,
  type ChatSearchHitGroup,
  type ChatSearchMatch,
  type ChatSearchScopeFilter,
  type ChatSearchStats,
  type PaperChatStore,
} from "../types";
import { getActivePath, getNodeMarkdownText } from "./tree";

export interface IndexedChatMessage {
  nodeId: string;
  role: "user" | "assistant";
  text: string;
  timestamp: number;
  isOnActiveBranch: boolean;
}

export interface IndexedChatSession {
  sessionId: string;
  title: string;
  scope: "paper" | "collection" | "library";
  pinned?: boolean;
  pinnedAt?: number;
  branchCount?: number;
  updatedAt: number;
  messages: IndexedChatMessage[];
}

export interface IndexedChatStore {
  storeKey: string;
  libraryID?: number;
  libraryName?: string;
  paperTitle: string;
  authorsYear?: string;
  updatedAt: number;
  sessions: IndexedChatSession[];
}

export interface ChatSearchIndex {
  schemaVersion: 1;
  updatedAt: number;
  stores: Record<string, IndexedChatStore>;
}

const MAX_INDEXED_MESSAGE_CHARS = 6_000;
const MAX_SNIPPET_CHARS = 170;

export function createEmptyChatSearchIndex(now = Date.now()): ChatSearchIndex {
  return {
    schemaVersion: 1,
    updatedAt: now,
    stores: {},
  };
}

export function parseChatSearchIndex(raw: unknown): ChatSearchIndex {
  if (!raw || typeof raw !== "object") {
    return createEmptyChatSearchIndex();
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1 || !obj.stores || typeof obj.stores !== "object") {
    return createEmptyChatSearchIndex();
  }
  const stores: Record<string, IndexedChatStore> = {};
  for (const [storeKey, rawStore] of Object.entries(obj.stores as Record<string, unknown>)) {
    if (!rawStore || typeof rawStore !== "object") continue;
    const s = rawStore as Record<string, unknown>;
    const sessions: IndexedChatSession[] = [];
    if (Array.isArray(s.sessions)) {
      for (const rawSess of s.sessions) {
        if (!rawSess || typeof rawSess !== "object") continue;
        const rs = rawSess as Record<string, unknown>;
        const sessionId = typeof rs.sessionId === "string" ? rs.sessionId : "";
        if (!sessionId) continue;
        const messages: IndexedChatMessage[] = [];
        if (Array.isArray(rs.messages)) {
          for (const rawMsg of rs.messages) {
            if (!rawMsg || typeof rawMsg !== "object") continue;
            const rm = rawMsg as Record<string, unknown>;
            const nodeId = typeof rm.nodeId === "string" ? rm.nodeId : "";
            const text = typeof rm.text === "string" ? rm.text : "";
            const role = rm.role === "user" || rm.role === "assistant" ? rm.role : null;
            if (!nodeId || !text || !role) continue;
            messages.push({
              nodeId,
              role,
              text: text.slice(0, MAX_INDEXED_MESSAGE_CHARS),
              timestamp: typeof rm.timestamp === "number" ? rm.timestamp : 0,
              isOnActiveBranch: Boolean(rm.isOnActiveBranch),
            });
          }
        }
        sessions.push({
          sessionId,
          title: typeof rs.title === "string" && rs.title.trim() ? rs.title : "Untitled chat",
          scope:
            rs.scope === "paper" || rs.scope === "collection" || rs.scope === "library"
              ? rs.scope
              : "paper",
          ...(rs.pinned === true
            ? {
                pinned: true,
                ...(typeof rs.pinnedAt === "number" ? { pinnedAt: rs.pinnedAt } : {}),
              }
            : {}),
          ...(typeof rs.branchCount === "number" && rs.branchCount > 0
            ? { branchCount: Math.trunc(rs.branchCount) }
            : {}),
          updatedAt: typeof rs.updatedAt === "number" ? rs.updatedAt : 0,
          messages,
        });
      }
    }
    if (sessions.length > 0) {
      stores[storeKey] = {
        storeKey,
        ...(typeof s.libraryID === "number" ? { libraryID: s.libraryID } : {}),
        ...(typeof s.libraryName === "string" && s.libraryName.trim()
          ? { libraryName: s.libraryName.trim() }
          : {}),
        paperTitle:
          typeof s.paperTitle === "string" && s.paperTitle.trim()
            ? s.paperTitle
            : storeKey === WORKSPACE_STORE_KEY
              ? "Research Workspace"
              : storeKey,
        authorsYear: typeof s.authorsYear === "string" ? s.authorsYear : undefined,
        updatedAt: typeof s.updatedAt === "number" ? s.updatedAt : 0,
        sessions,
      };
    }
  }
  return {
    schemaVersion: 1,
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
    stores,
  };
}

/**
 * Extracts a compact searchable representation of a `PaperChatStore`, indexing EVERY node
 * across all branches (active and historical) plus attached quotes.
 */
export interface ChatStoreIndexMeta {
  paperTitle?: string;
  authorsYear?: string;
  libraryID?: number;
  libraryName?: string;
}

export function buildIndexedChatStore(
  store: PaperChatStore,
  meta: ChatStoreIndexMeta,
): IndexedChatStore | null {
  const sessions: IndexedChatSession[] = [];

  for (const session of Object.values(store.sessions)) {
    const activeIds = new Set(getActivePath(session).map((n) => n.id));
    const messages: IndexedChatMessage[] = [];

    const sortedNodes = Object.values(session.nodes).sort((a, b) => a.createdAt - b.createdAt);
    for (const node of sortedNodes) {
      if (node.role !== "user" && node.role !== "assistant") continue;
      const bodyText = getNodeMarkdownText(node).trim();
      const commandTexts = (node.attachedCommands ?? [])
        .map((c) => [c.trigger, c.label, c.serverName].filter(Boolean).join(" ").trim())
        .filter(Boolean);
      const mentionTexts = (node.attachedMentions ?? [])
        .map((m) => m.label.trim())
        .filter(Boolean);
      const quoteTexts = (node.attachedQuotes ?? [])
        .map((q) => q.text.trim())
        .filter(Boolean);
      const attachmentTexts: string[] = [];
      for (const part of node.parts) {
        if (part.type === "file_ref") {
          const name = part.name.trim();
          if (name) attachmentTexts.push(name);
          if (!bodyText && part.textContent?.trim()) {
            attachmentTexts.push(part.textContent.trim().slice(0, 600));
          }
        } else if (part.type === "media_ref" && part.caption?.trim()) {
          attachmentTexts.push(part.caption.trim());
        } else if (part.type === "pdf_crop_ref" && part.caption?.trim()) {
          attachmentTexts.push(part.caption.trim());
        }
      }
      const codeExecTexts = (node.toolActivities ?? [])
        .map((act) => {
          const ce = act.codeExecution;
          if (!ce) return "";
          return [ce.stdout?.trim().slice(0, 400), ce.stderr?.trim().slice(0, 200)]
            .filter(Boolean)
            .join(" ");
        })
        .filter(Boolean);
      const combined = [
        bodyText,
        ...commandTexts,
        ...mentionTexts,
        ...quoteTexts,
        ...attachmentTexts,
        ...codeExecTexts,
      ]
        .filter(Boolean)
        .join("\n")
        .trim();
      if (!combined) continue;

      messages.push({
        nodeId: node.id,
        role: node.role,
        text: combined.slice(0, MAX_INDEXED_MESSAGE_CHARS),
        timestamp: node.updatedAt || node.createdAt || session.updatedAt,
        isOnActiveBranch: activeIds.has(node.id),
      });
    }

    if (messages.length > 0) {
      let extraBranches = Math.max(0, session.rootNodeIds.length - 1);
      for (const n of Object.values(session.nodes)) {
        if (n.childrenIds.length > 1) {
          extraBranches += n.childrenIds.length - 1;
        }
      }
      const branchCount = extraBranches + 1;
      sessions.push({
        sessionId: session.id,
        title: session.title || "Untitled chat",
        scope: session.scope,
        ...(session.pinned
          ? {
              pinned: true,
              ...(typeof session.pinnedAt === "number" ? { pinnedAt: session.pinnedAt } : {}),
            }
          : {}),
        branchCount,
        updatedAt: session.updatedAt || session.createdAt,
        messages,
      });
    }
  }

  if (sessions.length === 0) {
    return null;
  }

  sessions.sort((a, b) => b.updatedAt - a.updatedAt);

  return {
    storeKey: store.paperItemKey,
    ...(typeof meta.libraryID === "number" ? { libraryID: meta.libraryID } : {}),
    ...(meta.libraryName?.trim() ? { libraryName: meta.libraryName.trim() } : {}),
    paperTitle:
      meta.paperTitle?.trim() ||
      (store.paperItemKey === WORKSPACE_STORE_KEY ? "Research Workspace" : store.paperItemKey),
    authorsYear: meta.authorsYear?.trim() || undefined,
    updatedAt: store.updatedAt || sessions[0]!.updatedAt,
    sessions,
  };
}

export function upsertStoreInChatSearchIndex(
  index: ChatSearchIndex,
  store: PaperChatStore,
  meta: ChatStoreIndexMeta,
  now = Date.now(),
): ChatSearchIndex {
  const indexed = buildIndexedChatStore(store, meta);
  const nextStores = { ...index.stores };
  if (indexed) {
    nextStores[store.paperItemKey] = indexed;
  } else {
    delete nextStores[store.paperItemKey];
  }
  return {
    schemaVersion: 1,
    updatedAt: now,
    stores: nextStores,
  };
}

export function removeStoreFromChatSearchIndex(
  index: ChatSearchIndex,
  storeKey: string,
  now = Date.now(),
): ChatSearchIndex {
  if (!(storeKey in index.stores)) {
    return index;
  }
  const nextStores = { ...index.stores };
  delete nextStores[storeKey];
  return {
    schemaVersion: 1,
    updatedAt: now,
    stores: nextStores,
  };
}

export function getChatSearchStats(index: ChatSearchIndex): ChatSearchStats {
  let sessionCount = 0;
  let messageCount = 0;
  const stores = Object.values(index.stores);
  for (const store of stores) {
    sessionCount += store.sessions.length;
    for (const sess of store.sessions) {
      messageCount += sess.messages.length;
    }
  }
  return {
    storeCount: stores.length,
    sessionCount,
    messageCount,
    updatedAt: index.updatedAt,
  };
}

function buildSnippetAroundMatch(
  rawText: string,
  matchIndex: number,
  matchLen: number,
): { snippet: string; matchStart: number; matchLength: number } {
  const compact = rawText.replace(/\s+/g, " ").trim();
  if (compact.length <= MAX_SNIPPET_CHARS) {
    const safeStart = Math.max(0, Math.min(compact.length, matchIndex));
    const safeLen = Math.max(0, Math.min(compact.length - safeStart, matchLen));
    return { snippet: compact, matchStart: safeStart, matchLength: safeLen };
  }

  const leading = 48;
  const rawStart = Math.max(0, matchIndex - leading);
  let sliceStart = rawStart;
  if (sliceStart > 0) {
    const nextSpace = compact.indexOf(" ", sliceStart);
    if (nextSpace !== -1 && nextSpace < matchIndex - 8) {
      sliceStart = nextSpace + 1;
    }
  }

  let sliceEnd = Math.min(compact.length, sliceStart + MAX_SNIPPET_CHARS);
  if (sliceEnd < compact.length) {
    const lastSpace = compact.lastIndexOf(" ", sliceEnd);
    if (lastSpace > matchIndex + matchLen + 12) {
      sliceEnd = lastSpace;
    }
  }

  const prefix = sliceStart > 0 ? "…" : "";
  const suffix = sliceEnd < compact.length ? "…" : "";
  const snippet = `${prefix}${compact.slice(sliceStart, sliceEnd)}${suffix}`;
  const adjustedStart = Math.max(0, matchIndex - sliceStart + prefix.length);
  const adjustedLen = Math.max(0, Math.min(snippet.length - adjustedStart, matchLen));

  return {
    snippet,
    matchStart: adjustedStart,
    matchLength: adjustedLen,
  };
}

function tokenizeQuery(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/**
 * Searches across all indexed paper and workspace chat histories.
 * When `query` is blank, returns the most recently active chat sessions across the library.
 */
export function searchChatIndex(
  index: ChatSearchIndex,
  query: string,
  options?: {
    limit?: number;
    maxMatchesPerSession?: number;
    scopeFilter?: ChatSearchScopeFilter;
  },
): ChatSearchHitGroup[] {
  const limit = Math.max(1, options?.limit ?? 30);
  const maxPerSession = Math.max(1, options?.maxMatchesPerSession ?? 3);
  const scopeFilter = options?.scopeFilter ?? "all";
  const trimmedQuery = query.trim();
  const lowerQuery = trimmedQuery.toLowerCase();
  const tokens = tokenizeQuery(trimmedQuery);

  const groups: ChatSearchHitGroup[] = [];

  for (const store of Object.values(index.stores)) {
    const isWorkspace = store.storeKey === WORKSPACE_STORE_KEY;
    if (scopeFilter === "paper" && isWorkspace) continue;
    if (scopeFilter === "workspace" && !isWorkspace) continue;

    const paperHay = `${store.paperTitle} ${store.authorsYear ?? ""}`.toLowerCase();

    for (const session of store.sessions) {
      if (session.messages.length === 0) continue;
      if (scopeFilter === "pinned" && !session.pinned) continue;

      if (tokens.length === 0) {
        // Browse mode: show most recent message preview per session
        const latest = session.messages[session.messages.length - 1]!;
        const compact = latest.text.replace(/\s+/g, " ").trim();
        const snippet =
          compact.length > MAX_SNIPPET_CHARS
            ? `${compact.slice(0, MAX_SNIPPET_CHARS - 1).trimEnd()}…`
            : compact;
        groups.push({
          storeKey: store.storeKey,
          paperTitle: store.paperTitle,
          authorsYear: store.authorsYear,
          isWorkspace,
          sessionId: session.sessionId,
          sessionTitle: session.title,
          ...(session.pinned ? { pinned: true, pinnedAt: session.pinnedAt } : {}),
          updatedAt: session.updatedAt,
          score:
            scopeFilter === "pinned"
              ? (session.pinnedAt ?? session.updatedAt)
              : session.updatedAt,
          matches: [
            {
              nodeId: latest.nodeId,
              role: latest.role,
              snippet,
              matchStart: 0,
              matchLength: 0,
              timestamp: latest.timestamp,
              isOnActiveBranch: latest.isOnActiveBranch,
            },
          ],
        });
        continue;
      }

      const sessionHay = `${paperHay} ${session.title.toLowerCase()}`;
      let headerScore = 0;
      if (paperHay.includes(lowerQuery)) headerScore += 22;
      if (session.title.toLowerCase().includes(lowerQuery)) headerScore += 26;
      const headerTokenHits = tokens.filter((tok) => sessionHay.includes(tok)).length;
      headerScore += headerTokenHits * 4;

      const scoredMatches: Array<{ match: ChatSearchMatch; score: number }> = [];

      for (const msg of session.messages) {
        const compact = msg.text.replace(/\s+/g, " ").trim();
        const lowerMsg = compact.toLowerCase();
        const combinedHay = `${sessionHay} ${lowerMsg}`;

        // Every token must appear somewhere in the paper title, session title, or message body
        if (!tokens.every((tok) => combinedHay.includes(tok))) {
          continue;
        }

        const phraseIdx = lowerMsg.indexOf(lowerQuery);
        let msgScore = 0;
        let highlightIdx = -1;
        let highlightLen = 0;

        if (phraseIdx !== -1) {
          msgScore += 45;
          highlightIdx = phraseIdx;
          highlightLen = lowerQuery.length;
        } else {
          let bodyHits = 0;
          for (const tok of tokens) {
            const pos = lowerMsg.indexOf(tok);
            if (pos !== -1) {
              bodyHits += 1;
              msgScore += 12;
              if (highlightIdx === -1) {
                highlightIdx = pos;
                highlightLen = tok.length;
              }
            }
          }
          if (bodyHits === 0 && headerScore === 0) {
            continue;
          }
        }

        if (msg.isOnActiveBranch) {
          msgScore += 2;
        }

        const snippetInfo =
          highlightIdx >= 0
            ? buildSnippetAroundMatch(compact, highlightIdx, highlightLen)
            : {
                snippet:
                  compact.length > MAX_SNIPPET_CHARS
                    ? `${compact.slice(0, MAX_SNIPPET_CHARS - 1).trimEnd()}…`
                    : compact,
                matchStart: 0,
                matchLength: 0,
              };

        scoredMatches.push({
          score: msgScore,
          match: {
            nodeId: msg.nodeId,
            role: msg.role,
            snippet: snippetInfo.snippet,
            matchStart: snippetInfo.matchStart,
            matchLength: snippetInfo.matchLength,
            timestamp: msg.timestamp,
            isOnActiveBranch: msg.isOnActiveBranch,
          },
        });
      }

      // If paper/session title alone matched all tokens, still include the session's latest message
      if (scoredMatches.length === 0 && tokens.every((tok) => sessionHay.includes(tok))) {
        const latest = session.messages[session.messages.length - 1]!;
        const compact = latest.text.replace(/\s+/g, " ").trim();
        scoredMatches.push({
          score: headerScore,
          match: {
            nodeId: latest.nodeId,
            role: latest.role,
            snippet:
              compact.length > MAX_SNIPPET_CHARS
                ? `${compact.slice(0, MAX_SNIPPET_CHARS - 1).trimEnd()}…`
                : compact,
            matchStart: 0,
            matchLength: 0,
            timestamp: latest.timestamp,
            isOnActiveBranch: latest.isOnActiveBranch,
          },
        });
      }

      if (scoredMatches.length === 0) continue;

      scoredMatches.sort((a, b) => b.score - a.score || b.match.timestamp - a.match.timestamp);
      const topMatches = scoredMatches.slice(0, maxPerSession);
      const bestMatchScore = topMatches[0]!.score;

      groups.push({
        storeKey: store.storeKey,
        paperTitle: store.paperTitle,
        authorsYear: store.authorsYear,
        isWorkspace,
        sessionId: session.sessionId,
        sessionTitle: session.title,
        ...(session.pinned ? { pinned: true, pinnedAt: session.pinnedAt } : {}),
        updatedAt: session.updatedAt,
        score:
          headerScore +
          bestMatchScore +
          Math.min(10, scoredMatches.length * 1.5) +
          (session.pinned ? 3 : 0),
        matches: topMatches.map((m) => m.match),
      });
    }
  }

  groups.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  return groups.slice(0, limit);
}

/**
 * Computes global (unfiltered) overview counts across all indexed paper and workspace stores.
 */
export function getChatHistoryOverviewStats(index: ChatSearchIndex): ChatHistoryOverviewStats {
  let paperCount = 0;
  let paperSessionCount = 0;
  let workspaceSessionCount = 0;
  let pinnedSessionCount = 0;
  let totalMessages = 0;
  let totalStores = 0;

  for (const store of Object.values(index.stores)) {
    const nonEmptySessions = store.sessions.filter((s) => s.messages.length > 0);
    if (nonEmptySessions.length === 0) continue;
    totalStores += 1;
    const isWorkspace = store.storeKey === WORKSPACE_STORE_KEY;
    if (isWorkspace) {
      workspaceSessionCount += nonEmptySessions.length;
    } else {
      paperCount += 1;
      paperSessionCount += nonEmptySessions.length;
    }
    for (const sess of nonEmptySessions) {
      if (sess.pinned) {
        pinnedSessionCount += 1;
      }
      totalMessages += sess.messages.length;
    }
  }

  return {
    totalStores,
    paperCount,
    totalSessions: paperSessionCount + workspaceSessionCount,
    paperSessionCount,
    workspaceSessionCount,
    pinnedSessionCount,
    totalMessages,
    updatedAt: index.updatedAt,
  };
}

function truncatePreview(rawText: string): string {
  const compact = rawText.replace(/\s+/g, " ").trim();
  if (compact.length <= MAX_SNIPPET_CHARS) {
    return compact;
  }
  return `${compact.slice(0, MAX_SNIPPET_CHARS - 1).trimEnd()}…`;
}

function compareHistorySessions(
  a: ChatHistorySessionSummary,
  b: ChatHistorySessionSummary,
  sortBy: ChatHistorySortBy,
): number {
  if (a.pinned !== b.pinned) {
    return a.pinned ? -1 : 1;
  }
  if (sortBy === "messages") {
    if (b.messageCount !== a.messageCount) {
      return b.messageCount - a.messageCount;
    }
    return b.updatedAt - a.updatedAt;
  }
  if (sortBy === "title") {
    const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    if (cmp !== 0) return cmp;
    return b.updatedAt - a.updatedAt;
  }
  if (a.pinned && b.pinned) {
    const aPin = a.pinnedAt ?? a.updatedAt;
    const bPin = b.pinnedAt ?? b.updatedAt;
    if (bPin !== aPin) {
      return bPin - aPin;
    }
  }
  return b.updatedAt - a.updatedAt;
}

/**
 * Builds a structured overview of all chat history grouped strictly by attachment target:
 * - `workspace`: Research Workspace chats (`WORKSPACE_STORE_KEY`, Collection & Library scopes)
 * - `papers`: Distinct paper groups (each paper item key with all its attached chat sessions)
 *
 * Supports full-text search across paper titles, session titles, and all message branches,
 * plus attachment/pinned filtering and sorting.
 */
export function buildGroupedChatHistory(
  index: ChatSearchIndex,
  options?: {
    query?: string;
    filter?: ChatHistoryAttachmentFilter;
    sortBy?: ChatHistorySortBy;
  },
): ChatHistoryOverview {
  const filter: ChatHistoryAttachmentFilter = options?.filter ?? "all";
  const sortBy: ChatHistorySortBy = options?.sortBy ?? "recent";
  const trimmedQuery = (options?.query ?? "").trim();
  const lowerQuery = trimmedQuery.toLowerCase();
  const tokens = tokenizeQuery(trimmedQuery);
  const stats = getChatHistoryOverviewStats(index);

  let workspaceGroup: ChatHistoryStoreGroup | null = null;
  const paperGroups: ChatHistoryStoreGroup[] = [];

  for (const store of Object.values(index.stores)) {
    const isWorkspace = store.storeKey === WORKSPACE_STORE_KEY;
    if (filter === "paper" && isWorkspace) continue;
    if (filter === "workspace" && !isWorkspace) continue;

    const paperHay = `${store.paperTitle} ${store.authorsYear ?? ""} ${store.libraryName ?? ""}`.toLowerCase();
    const matchedSessions: ChatHistorySessionSummary[] = [];

    for (const session of store.sessions) {
      if (session.messages.length === 0) continue;
      if (filter === "pinned" && !session.pinned) continue;

      const latest = session.messages[session.messages.length - 1]!;
      let previewText = truncatePreview(latest.text);
      let previewRole: "user" | "assistant" | undefined = latest.role;
      let previewNodeId: string | undefined = latest.nodeId;
      let previewTimestamp: number | undefined = latest.timestamp;
      let matchStart = 0;
      let matchLength = 0;
      let matchIsOnActiveBranch: boolean | undefined = latest.isOnActiveBranch;

      if (tokens.length > 0) {
        const sessionHay = `${paperHay} ${session.title.toLowerCase()}`;
        const headerMatchedAll = tokens.every((tok) => sessionHay.includes(tok));

        let bestMsgScore = -1;
        let bestMsg: IndexedChatMessage | null = null;
        let bestHighlightIdx = -1;
        let bestHighlightLen = 0;

        for (const msg of session.messages) {
          const compact = msg.text.replace(/\s+/g, " ").trim();
          const lowerMsg = compact.toLowerCase();
          const combinedHay = `${sessionHay} ${lowerMsg}`;
          if (!tokens.every((tok) => combinedHay.includes(tok))) {
            continue;
          }

          let score = 0;
          let hIdx = -1;
          let hLen = 0;
          const phraseIdx = lowerMsg.indexOf(lowerQuery);
          if (phraseIdx !== -1) {
            score += 45;
            hIdx = phraseIdx;
            hLen = lowerQuery.length;
          } else {
            for (const tok of tokens) {
              const pos = lowerMsg.indexOf(tok);
              if (pos !== -1) {
                score += 12;
                if (hIdx === -1) {
                  hIdx = pos;
                  hLen = tok.length;
                }
              }
            }
          }
          if (msg.isOnActiveBranch) {
            score += 2;
          }
          if (
            score > bestMsgScore ||
            (score === bestMsgScore && bestMsg && msg.timestamp > bestMsg.timestamp)
          ) {
            bestMsgScore = score;
            bestMsg = msg;
            bestHighlightIdx = hIdx;
            bestHighlightLen = hLen;
          }
        }

        if (!bestMsg && !headerMatchedAll) {
          continue;
        }

        if (bestMsg) {
          const compact = bestMsg.text.replace(/\s+/g, " ").trim();
          if (bestHighlightIdx >= 0 && bestHighlightLen > 0) {
            const snippetInfo = buildSnippetAroundMatch(compact, bestHighlightIdx, bestHighlightLen);
            previewText = snippetInfo.snippet;
            matchStart = snippetInfo.matchStart;
            matchLength = snippetInfo.matchLength;
          } else {
            previewText = truncatePreview(compact);
          }
          previewRole = bestMsg.role;
          previewNodeId = bestMsg.nodeId;
          previewTimestamp = bestMsg.timestamp;
          matchIsOnActiveBranch = bestMsg.isOnActiveBranch;
        }
      }

      matchedSessions.push({
        storeKey: store.storeKey,
        ...(typeof store.libraryID === "number" ? { libraryID: store.libraryID } : {}),
        ...(store.libraryName ? { libraryName: store.libraryName } : {}),
        isWorkspace,
        paperTitle: store.paperTitle,
        ...(store.authorsYear ? { authorsYear: store.authorsYear } : {}),
        sessionId: session.sessionId,
        title: session.title,
        scope: session.scope,
        pinned: Boolean(session.pinned),
        ...(typeof session.pinnedAt === "number" ? { pinnedAt: session.pinnedAt } : {}),
        updatedAt: session.updatedAt,
        messageCount: session.messages.length,
        branchCount: Math.max(1, session.branchCount ?? 1),
        previewText,
        previewRole,
        previewNodeId,
        previewTimestamp,
        matchStart,
        matchLength,
        matchIsOnActiveBranch,
      });
    }

    if (matchedSessions.length === 0) continue;

    matchedSessions.sort((a, b) => compareHistorySessions(a, b, sortBy));

    const totalGroupMessages = matchedSessions.reduce((acc, s) => acc + s.messageCount, 0);
    const pinnedCount = matchedSessions.reduce((acc, s) => acc + (s.pinned ? 1 : 0), 0);
    const latestUpdatedAt = matchedSessions.reduce(
      (max, s) => Math.max(max, s.updatedAt),
      store.updatedAt,
    );

    const group: ChatHistoryStoreGroup = {
      storeKey: store.storeKey,
      ...(typeof store.libraryID === "number" ? { libraryID: store.libraryID } : {}),
      ...(store.libraryName ? { libraryName: store.libraryName } : {}),
      isWorkspace,
      paperTitle: store.paperTitle,
      ...(store.authorsYear ? { authorsYear: store.authorsYear } : {}),
      updatedAt: latestUpdatedAt,
      sessionCount: matchedSessions.length,
      messageCount: totalGroupMessages,
      pinnedCount,
      sessions: matchedSessions,
    };

    if (isWorkspace) {
      workspaceGroup = group;
    } else {
      paperGroups.push(group);
    }
  }

  paperGroups.sort((a, b) => {
    if (sortBy === "title") {
      const cmp = a.paperTitle.localeCompare(b.paperTitle, undefined, { sensitivity: "base" });
      if (cmp !== 0) return cmp;
      return b.updatedAt - a.updatedAt;
    }
    if (sortBy === "messages") {
      if (b.messageCount !== a.messageCount) {
        return b.messageCount - a.messageCount;
      }
      return b.updatedAt - a.updatedAt;
    }
    if (filter === "pinned") {
      const aPin = Math.max(...a.sessions.map((s) => s.pinnedAt ?? s.updatedAt));
      const bPin = Math.max(...b.sessions.map((s) => s.pinnedAt ?? s.updatedAt));
      if (bPin !== aPin) {
        return bPin - aPin;
      }
    }
    return b.updatedAt - a.updatedAt;
  });

  return {
    workspace: workspaceGroup,
    papers: paperGroups,
    stats,
  };
}
