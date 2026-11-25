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
  updatedAt: number;
  messages: IndexedChatMessage[];
}

export interface IndexedChatStore {
  storeKey: string;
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
          updatedAt: typeof rs.updatedAt === "number" ? rs.updatedAt : 0,
          messages,
        });
      }
    }
    if (sessions.length > 0) {
      stores[storeKey] = {
        storeKey,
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
export function buildIndexedChatStore(
  store: PaperChatStore,
  meta: { paperTitle?: string; authorsYear?: string },
): IndexedChatStore | null {
  const sessions: IndexedChatSession[] = [];

  for (const session of Object.values(store.sessions)) {
    const activeIds = new Set(getActivePath(session).map((n) => n.id));
    const messages: IndexedChatMessage[] = [];

    const sortedNodes = Object.values(session.nodes).sort((a, b) => a.createdAt - b.createdAt);
    for (const node of sortedNodes) {
      if (node.role !== "user" && node.role !== "assistant") continue;
      const bodyText = getNodeMarkdownText(node).trim();
      const quoteTexts = (node.attachedQuotes ?? [])
        .map((q) => q.text.trim())
        .filter(Boolean);
      const combined = [bodyText, ...quoteTexts].filter(Boolean).join("\n").trim();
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
      sessions.push({
        sessionId: session.id,
        title: session.title || "Untitled chat",
        scope: session.scope,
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
  meta: { paperTitle?: string; authorsYear?: string },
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
          updatedAt: session.updatedAt,
          score: session.updatedAt,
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
        updatedAt: session.updatedAt,
        score: headerScore + bestMatchScore + Math.min(10, scoredMatches.length * 1.5),
        matches: topMatches.map((m) => m.match),
      });
    }
  }

  groups.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  return groups.slice(0, limit);
}
