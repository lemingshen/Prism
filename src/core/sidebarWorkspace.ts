/**
 * Pure TypeScript State & Cache Helpers for Prism's Unified 3-Mode Sidebar Workspace:
 *   - `"chat"`      — Normal chatting window (Composer, Chat stream, History, Annotations, Studios)
 *   - `"bilingual"` — Dedicated Page-Synced Bilingual PDF Reading Companion (`/bilingual-read`)
 *   - `"code_repo"` — Dedicated Paper ↔ Code Repository Companion (`/code-bridge`)
 *
 * Guarantees mutually exclusive sidebar views, zero normal-chat pollution when exploring Code Repo,
 * instant cached report reuse, background-safe task execution, and automatic pruning of empty
 * cancelled assistant placeholder bubbles.
 */

import type { ChatNode, ChatSession, CodeBridgeReport, PaperChatStore } from "./types";

export type SidebarWorkspaceMode = "chat" | "bilingual" | "code_repo";

export const CODE_REPO_PANEL_SESSION_ID = "__prism_code_repo_panel__";
const CODE_REPO_PANEL_NODE_PREFIX = "code-repo-panel:";
const CODE_REPO_LOCAL_CACHE_KEY = "prism_code_repo_panel_cache_v1";
const MAX_LOCAL_CACHED_REPORTS = 14;

/**
 * Cleanly transitions between `"chat"`, `"bilingual"`, and `"code_repo"`:
 * - Clicking the already-active panel pill returns cleanly to `"chat"`.
 * - Clicking the other panel pill switches directly between `"bilingual"` and `"code_repo"`.
 */
export function toggleSidebarWorkspaceMode(
  current: SidebarWorkspaceMode,
  target: "bilingual" | "code_repo",
): SidebarWorkspaceMode {
  return current === target ? "chat" : target;
}

/**
 * Determines whether opening the dedicated Code Repo workspace panel should
 * immediately dispatch an LLM/repo analysis (`true`) or simply display the
 * panel so the user can inspect the detected link / cached report and click
 * "Analyze Repository" manually (`false`).
 */
export function shouldAutoStartCodeRepoAnalysis(params: {
  autoStart?: boolean;
  forceRefresh?: boolean;
  focusHint?: string;
  localCodeSnippet?: string;
  overrideProviderId?: string;
  requestedRepoUrl?: string;
  existingReportUrl?: string;
  hasExistingReport: boolean;
  isLoading: boolean;
  hasTargetContext: boolean;
}): boolean {
  if (params.autoStart === false) return false;
  if (
    params.forceRefresh ||
    params.focusHint ||
    params.localCodeSnippet ||
    params.overrideProviderId
  ) {
    return true;
  }
  const normReq = (params.requestedRepoUrl ?? "").trim().toLowerCase().replace(/\/+$/, "");
  const normExisting = (params.existingReportUrl ?? "").trim().toLowerCase().replace(/\/+$/, "");
  if (normReq && normExisting && normReq !== normExisting) {
    return true;
  }
  return !params.hasExistingReport && !params.isLoading && params.hasTargetContext;
}

export function buildCodeRepoPanelNodeId(paperKey: string): string {
  return `${CODE_REPO_PANEL_NODE_PREFIX}${paperKey || "__workspace__"}`;
}

export function isCodeRepoPanelNodeId(nodeId: string | null | undefined): boolean {
  return typeof nodeId === "string" && nodeId.startsWith(CODE_REPO_PANEL_NODE_PREFIX);
}

export function parseCodeRepoPanelPaperKey(nodeId: string | null | undefined): string | null {
  if (!isCodeRepoPanelNodeId(nodeId)) return null;
  return nodeId!.slice(CODE_REPO_PANEL_NODE_PREFIX.length) || null;
}

/**
 * Returns `true` when an assistant node is a completely empty placeholder bubble
 * (zero text, zero reasoning, zero rich cards/media/files/tool activities/errors)
 * that should be pruned cleanly if its stream or run was cancelled before producing output.
 */
export function isEmptyAssistantPlaceholder(node: ChatNode | null | undefined): boolean {
  if (!node || node.role !== "assistant") return false;
  if (node.error && node.error.trim().length > 0) return false;
  if (node.reasoning && node.reasoning.trim().length > 0) return false;
  if (
    node.codeBridge ||
    node.mathAudit ||
    node.toyRepro ||
    node.deepResearch ||
    node.contradictionRadar
  ) {
    return false;
  }
  if (
    (node.ephemeralImages?.length ?? 0) > 0 ||
    (node.ephemeralAudios?.length ?? 0) > 0 ||
    (node.ephemeralFiles?.length ?? 0) > 0
  ) {
    return false;
  }
  if ((node.proposals?.length ?? 0) > 0) return false;
  if ((node.clarifications?.length ?? 0) > 0) return false;
  if ((node.citations?.length ?? 0) > 0) return false;
  if (node.toolActivities?.some((t) => t.status === "done") ?? false) {
    return false;
  }

  for (const part of node.parts ?? []) {
    if (part.type === "markdown") {
      if ((part.text ?? "").trim().length > 0) return false;
    } else {
      // media_ref, pdf_crop_ref, file_ref, xray_card
      return false;
    }
  }
  return true;
}

/**
 * Cleanly removes an empty cancelled assistant placeholder node from a `ChatSession`
 * while keeping the parent user message intact and repairing `childrenIds` + `activeLeafId`.
 * Never removes a node that already has generated content.
 */
export function pruneEmptyAssistantNode(
  session: ChatSession,
  assistantNodeId: string,
): { session: ChatSession; pruned: boolean } {
  const target = session.nodes[assistantNodeId];
  if (!target || !isEmptyAssistantPlaceholder(target)) {
    return { session, pruned: false };
  }
  // Never prune if the assistant node somehow already has child follow-ups
  if ((target.childrenIds?.length ?? 0) > 0) {
    return { session, pruned: false };
  }

  const nextNodes: Record<string, ChatNode> = { ...session.nodes };
  delete nextNodes[assistantNodeId];

  const parentId = target.parentId;
  let nextRootIds = session.rootNodeIds;
  let nextActiveLeafId = session.activeLeafId;

  if (parentId && nextNodes[parentId]) {
    const parent = nextNodes[parentId]!;
    const remainingChildren = (parent.childrenIds ?? []).filter((id) => id !== assistantNodeId);
    nextNodes[parentId] = {
      ...parent,
      childrenIds: remainingChildren,
    };
    if (nextActiveLeafId === assistantNodeId) {
      // Prefer latest surviving sibling branch if present, otherwise fall back to parent user node
      nextActiveLeafId =
        remainingChildren.length > 0 ? remainingChildren[remainingChildren.length - 1]! : parentId;
    }
  } else {
    nextRootIds = session.rootNodeIds.filter((id) => id !== assistantNodeId);
    if (nextActiveLeafId === assistantNodeId) {
      nextActiveLeafId = nextRootIds.length > 0 ? nextRootIds[nextRootIds.length - 1]! : null;
    }
  }

  return {
    pruned: true,
    session: {
      ...session,
      rootNodeIds: nextRootIds,
      activeLeafId: nextActiveLeafId,
      nodes: nextNodes,
      updatedAt: Date.now(),
    },
  };
}

/**
 * Searches existing chat sessions for the most recent completed `CodeBridgeReport` for the
 * active paper (optionally preferring a matching `repoUrl`) so opening the dedicated Code Repo
 * panel reuses previously generated reports instantly with zero extra LLM calls.
 */
export function findLatestCodeBridgeReportInStore(
  store: PaperChatStore | null | undefined,
  preferredRepoUrl?: string,
): CodeBridgeReport | null {
  if (!store?.sessions) return null;
  const normPref = (preferredRepoUrl ?? "").trim().toLowerCase().replace(/\/+$/, "");
  let bestMatched: { report: CodeBridgeReport; ts: number } | null = null;
  let bestAny: { report: CodeBridgeReport; ts: number } | null = null;

  for (const sess of Object.values(store.sessions)) {
    for (const node of Object.values(sess.nodes ?? {})) {
      const report = node.codeBridge;
      if (!report) continue;
      const ts = report.updatedAt || report.createdAt || node.updatedAt || node.createdAt || 0;
      if (!bestAny || ts > bestAny.ts) {
        bestAny = { report, ts };
      }
      if (normPref) {
        const repUrl = (report.repo?.url ?? "").trim().toLowerCase().replace(/\/+$/, "");
        if (repUrl === normPref && (!bestMatched || ts > bestMatched.ts)) {
          bestMatched = { report, ts };
        }
      }
    }
  }

  return bestMatched?.report ?? bestAny?.report ?? null;
}

interface LocalCodeRepoCacheMap {
  [paperKey: string]: {
    savedAt: number;
    report: CodeBridgeReport;
  };
}

function readLocalCacheMap(): LocalCodeRepoCacheMap {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(CODE_REPO_LOCAL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as LocalCodeRepoCacheMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadCachedCodeRepoReport(paperKey: string): CodeBridgeReport | null {
  if (!paperKey) return null;
  const map = readLocalCacheMap();
  return map[paperKey]?.report ?? null;
}

export function saveCachedCodeRepoReport(paperKey: string, report: CodeBridgeReport): void {
  if (!paperKey) return;
  try {
    if (typeof localStorage === "undefined") return;
    const map = readLocalCacheMap();
    map[paperKey] = { savedAt: Date.now(), report };
    const keys = Object.keys(map).sort((a, b) => (map[b]?.savedAt ?? 0) - (map[a]?.savedAt ?? 0));
    const trimmed: LocalCodeRepoCacheMap = {};
    for (const k of keys.slice(0, MAX_LOCAL_CACHED_REPORTS)) {
      trimmed[k] = map[k]!;
    }
    localStorage.setItem(CODE_REPO_LOCAL_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
