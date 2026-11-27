import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { PLUGIN_NAME } from "../core/config";
import {
  createTranslator,
  formatRelativeTime,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type I18nKey,
  type UiLocalePreference,
} from "../core/i18n";
import { clampFontSize, clampUiFontSize } from "../core/providers/catalog";
import {
  BRIDGE_CHANNEL,
  type ChatHistoryAttachmentFilter,
  type ChatHistoryOverview,
  type ChatHistorySessionSummary,
  type ChatHistorySortBy,
  type ChatHistoryStoreGroup,
  type HostToUiMessage,
  type StorageMode,
  type ThemeSnapshot,
  type UiToHostMessage,
} from "../core/types";
import {
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CloudCheckIcon,
  EditIcon,
  ExternalWindowIcon,
  FileTextIcon,
  FolderIcon,
  HistoryIcon,
  MessageSquareIcon,
  PinIcon,
  PrismIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from "./components/Icons";
import { PrismSelect, type PrismSelectOption } from "./components/PrismSelect";
import { I18nProvider } from "./i18nContext";

interface WindowWithArgs extends Window {
  arguments?: unknown[];
}

function getHostWindow(): Window | null {
  const opener = window.opener as Window | null | undefined;
  if (opener && !opener.closed && opener !== window) {
    return opener;
  }
  const arg0 = (window as WindowWithArgs).arguments?.[0] as Window | undefined;
  if (arg0 && !arg0.closed && arg0 !== window) {
    return arg0;
  }
  if (window.parent && window.parent !== window) {
    return window.parent;
  }
  return null;
}

const URL_PARAMS = new URLSearchParams(window.location.search);
const BRIDGE_TOKEN = URL_PARAMS.get("token") ?? undefined;
const WORKSPACE_ALL_VIEW_CAP = 4;

function postToHost(message: UiToHostMessage): boolean {
  try {
    const target = getHostWindow();
    if (target) {
      target.postMessage(
        {
          ...message,
          sourceKind: "history",
          token: BRIDGE_TOKEN,
        },
        "*",
      );
      return true;
    }
  } catch {
    // Ignore postMessage failure in detached preview
  }
  return false;
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  for (const [name, value] of Object.entries(theme.vars)) {
    root.style.setProperty(name, value);
  }
}

function renderHighlightedSnippet(
  snippet: string,
  matchStart: number,
  matchLength: number,
): JSX.Element {
  if (matchLength <= 0 || matchStart < 0 || matchStart >= snippet.length) {
    return <span>{snippet}</span>;
  }
  const end = Math.min(snippet.length, matchStart + matchLength);
  return (
    <span>
      {snippet.slice(0, matchStart)}
      <mark class="prism-chat-search-mark">{snippet.slice(matchStart, end)}</mark>
      {snippet.slice(end)}
    </span>
  );
}

function formatExactTimestamp(ts: number, locale: string): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  try {
    return new Date(ts).toLocaleString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return new Date(ts).toLocaleString();
  }
}

interface PendingDeleteTarget {
  storeKey: string;
  libraryID?: number;
  isWorkspace: boolean;
  paperTitle: string;
  sessionId: string;
  sessionTitle: string;
  messageCount: number;
  isLastSessionInStore: boolean;
  deleteAllInStore?: boolean;
  totalSessionsInStore?: number;
}

const RAIL_ITEMS: Array<{
  id: ChatHistoryAttachmentFilter;
  labelKey: I18nKey;
  headingKey: I18nKey;
  subtitleKey: I18nKey;
}> = [
  {
    id: "all",
    labelKey: "historyPage.navAll",
    headingKey: "historyPage.headingAll",
    subtitleKey: "historyPage.subtitleAll",
  },
  {
    id: "paper",
    labelKey: "historyPage.navPapers",
    headingKey: "historyPage.headingPapers",
    subtitleKey: "historyPage.subtitlePapers",
  },
  {
    id: "workspace",
    labelKey: "historyPage.navWorkspace",
    headingKey: "historyPage.headingWorkspace",
    subtitleKey: "historyPage.subtitleWorkspace",
  },
  {
    id: "pinned",
    labelKey: "historyPage.navPinned",
    headingKey: "historyPage.headingPinned",
    subtitleKey: "historyPage.subtitlePinned",
  },
];

export function HistoryApp(): JSX.Element {
  const [version, setVersion] = useState<string>("1.0.0");
  const [platform, setPlatform] = useState<"mac" | "win" | "linux">("mac");
  const [storageMode, setStorageMode] = useState<StorageMode>("attachment");
  const [fontSize, setFontSize] = useState<number>(13);
  const [uiFontSize, setUiFontSize] = useState<number>(13);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");

  const [filter, setFilter] = useState<ChatHistoryAttachmentFilter>("all");
  const [sortBy, setSortBy] = useState<ChatHistorySortBy>("recent");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [overview, setOverview] = useState<ChatHistoryOverview | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [rebuilding, setRebuilding] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);

  const [collapsedStores, setCollapsedStores] = useState<Record<string, boolean>>({});
  const [workspaceExpandedAll, setWorkspaceExpandedAll] = useState<boolean>(false);
  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestSeqRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);
  const filterRef = useRef<ChatHistoryAttachmentFilter>(filter);
  const sortByRef = useRef<ChatHistorySortBy>(sortBy);
  const queryRef = useRef<string>(searchQuery);

  filterRef.current = filter;
  sortByRef.current = sortBy;
  queryRef.current = searchQuery;

  const resolvedLocale = useMemo(
    () => resolveUiLocale(uiLocale, zoteroLocale),
    [uiLocale, zoteroLocale],
  );
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);

  useEffect(() => {
    document.documentElement.style.setProperty("--prism-font-size", `${clampFontSize(fontSize)}px`);
  }, [fontSize]);

  useEffect(() => {
    const clamped = clampUiFontSize(uiFontSize);
    const root = document.documentElement;
    root.style.setProperty("--prism-ui-font-size", `${clamped}px`);
    root.style.setProperty("--prism-ui-scale", String(clamped / 13));
  }, [uiFontSize]);

  useEffect(() => {
    document.title = tr("historyPage.windowTitle");
  }, [tr]);

  const showNotice = useCallback((ok: boolean, message: string) => {
    setNotice({ ok, message });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 3600);
  }, []);

  const requestOverview = useCallback(
    (nextQuery: string, nextFilter: ChatHistoryAttachmentFilter, nextSortBy: ChatHistorySortBy) => {
      const reqId = `hist-${++requestSeqRef.current}`;
      setLoading(true);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:getChatHistoryOverview",
        requestId: reqId,
        query: nextQuery,
        filter: nextFilter,
        sortBy: nextSortBy,
      });
    },
    [],
  );

  const handleRebuildIndex = useCallback(() => {
    const reqId = `hist-rebuild-${++requestSeqRef.current}`;
    setRebuilding(true);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:rebuildChatHistory",
      requestId: reqId,
      query: queryRef.current,
      filter: filterRef.current,
      sortBy: sortByRef.current,
    });
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setVersion(data.version || "1.0.0");
          setPlatform(data.platform);
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          break;
        }
        case "host:providersUpdated": {
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(data.theme);
          break;
        }
        case "host:openHistoryPreset": {
          if (data.filter) {
            setFilter(data.filter);
          }
          break;
        }
        case "host:chatHistoryOverview": {
          setOverview(data.overview);
          setLoading(false);
          setRebuilding(false);
          break;
        }
        case "host:historyActionResult": {
          showNotice(data.ok, data.message);
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });
    return () => {
      window.removeEventListener("message", onMessage);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, [showNotice]);

  // Debounced query/filter/sort fetch
  useEffect(() => {
    const timer = window.setTimeout(() => {
      requestOverview(searchQuery, filter, sortBy);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [searchQuery, filter, sortBy, requestOverview]);

  // Keyboard shortcuts: Cmd/Ctrl+F focuses search; Escape closes open select menu before modal
  useEffect(() => {
    const isMac = platform === "mac";
    const onKeyDown = (event: KeyboardEvent) => {
      const accel = isMac ? event.metaKey : event.ctrlKey;
      if (accel && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (event.key === "Escape") {
        // Respect open PrismSelect menu before dismissing modal
        if (document.querySelector(".prism-select-menu")) {
          return;
        }
        if (pendingDelete) {
          event.preventDefault();
          setPendingDelete(null);
          return;
        }
        if (renamingKey) {
          event.preventDefault();
          setRenamingKey(null);
          return;
        }
        if (searchQuery) {
          event.preventDefault();
          setSearchQuery("");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [platform, pendingDelete, renamingKey, searchQuery]);

  const handleOpenSession = useCallback(
    (session: ChatHistorySessionSummary) => {
      const useNode = searchQuery.trim().length > 0 ? session.previewNodeId : undefined;
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openHistorySession",
        storeKey: session.storeKey,
        libraryID: session.libraryID,
        sessionId: session.sessionId,
        nodeId: useNode,
      });
    },
    [searchQuery],
  );

  const handleTogglePin = useCallback((session: ChatHistorySessionSummary) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:toggleHistorySessionPin",
      storeKey: session.storeKey,
      libraryID: session.libraryID,
      sessionId: session.sessionId,
      query: queryRef.current,
      filter: filterRef.current,
      sortBy: sortByRef.current,
    });
  }, []);

  const handleCommitRename = useCallback(
    (session: ChatHistorySessionSummary) => {
      const trimmed = renameDraft.trim();
      setRenamingKey(null);
      if (!trimmed || trimmed === session.title) {
        return;
      }
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:renameHistorySession",
        storeKey: session.storeKey,
        libraryID: session.libraryID,
        sessionId: session.sessionId,
        title: trimmed,
        query: queryRef.current,
        filter: filterRef.current,
        sortBy: sortByRef.current,
      });
    },
    [renameDraft],
  );

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:deleteHistorySession",
      storeKey: target.storeKey,
      libraryID: target.libraryID,
      sessionId: target.sessionId,
      deleteAllInStore: target.deleteAllInStore,
      query: queryRef.current,
      filter: filterRef.current,
      sortBy: sortByRef.current,
    });
  }, [pendingDelete]);

  const toggleGroupCollapsed = useCallback((storeKey: string) => {
    setCollapsedStores((prev) => ({
      ...prev,
      [storeKey]: !prev[storeKey],
    }));
  }, []);

  const paperGroups = overview?.papers ?? [];
  const workspaceGroup = overview?.workspace ?? null;
  const stats = overview?.stats ?? null;
  const trimmedSearch = searchQuery.trim();

  const allPaperGroupsCollapsed =
    paperGroups.length > 0 && paperGroups.every((g) => Boolean(collapsedStores[g.storeKey]));

  const handleToggleExpandAllPapers = useCallback(() => {
    if (paperGroups.length === 0) return;
    setCollapsedStores((prev) => {
      const next = { ...prev };
      const shouldExpand = allPaperGroupsCollapsed;
      for (const group of paperGroups) {
        next[group.storeKey] = !shouldExpand;
      }
      return next;
    });
  }, [paperGroups, allPaperGroupsCollapsed]);

  const sortOptions: PrismSelectOption[] = useMemo(
    () => [
      { value: "recent", label: tr("historyPage.sortRecent") },
      { value: "messages", label: tr("historyPage.sortMessages") },
      { value: "title", label: tr("historyPage.sortTitle") },
    ],
    [tr],
  );

  const activeNavItem = RAIL_ITEMS.find((i) => i.id === filter) ?? RAIL_ITEMS[0]!;
  const syncLabel = storageMode === "note" ? tr("sidebar.syncNote") : tr("sidebar.syncAttachment");

  const getRailCount = (id: ChatHistoryAttachmentFilter): number => {
    if (!stats) return 0;
    if (id === "all") return stats.totalSessions;
    if (id === "paper") return stats.paperSessionCount;
    if (id === "workspace") return stats.workspaceSessionCount;
    return stats.pinnedSessionCount;
  };

  const renderRailIcon = (id: ChatHistoryAttachmentFilter): JSX.Element => {
    switch (id) {
      case "all":
        return <HistoryIcon size={14} />;
      case "paper":
        return <FileTextIcon size={14} />;
      case "workspace":
        return <FolderIcon size={14} />;
      case "pinned":
        return <PinIcon size={13} filled={filter === "pinned"} />;
    }
  };

  const renderSessionRow = (
    session: ChatHistorySessionSummary,
    group: ChatHistoryStoreGroup,
  ): JSX.Element => {
    const rowKey = `${session.storeKey}:${session.sessionId}`;
    const isRenaming = renamingKey === rowKey;
    const exactTime = formatExactTimestamp(session.updatedAt, resolvedLocale);
    const scopeLabel =
      session.scope === "collection"
        ? tr("historyPage.scopeCollection")
        : session.scope === "library"
          ? tr("historyPage.scopeLibrary")
          : null;

    return (
      <div
        key={rowKey}
        class={`prism-hist-session-row ${session.pinned ? "is-pinned" : ""}`}
      >
        {isRenaming ? (
          <div class="prism-hist-session-rename">
            <input
              type="text"
              class="prism-hist-rename-input"
              value={renameDraft}
              autoFocus
              aria-label={tr("sidebar.renameSession")}
              onInput={(e) => setRenameDraft((e.currentTarget as HTMLInputElement).value)}
              onBlur={() => handleCommitRename(session)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleCommitRename(session);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setRenamingKey(null);
                }
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            class="prism-hist-session-main"
            onClick={() => handleOpenSession(session)}
            onDblClick={(e) => {
              e.stopPropagation();
              setRenamingKey(rowKey);
              setRenameDraft(session.title);
            }}
          >
            <div class="prism-hist-session-top">
              <span class="prism-hist-session-title-wrap">
                {session.pinned && (
                  <PinIcon size={11} filled class="prism-hist-session-pin-badge" />
                )}
                <span class="prism-hist-session-title" title={session.title}>
                  {session.title}
                </span>
                {session.isWorkspace && scopeLabel && (
                  <span class={`prism-hist-scope-pill scope-${session.scope}`}>{scopeLabel}</span>
                )}
                {session.branchCount > 1 && (
                  <span class="prism-hist-branch-pill">
                    {tr("historyPage.branchesCount", { count: session.branchCount })}
                  </span>
                )}
              </span>
              <span class="prism-hist-session-meta">
                <span class="prism-hist-msg-count">
                  {tr("sidebar.msgsCount", { count: session.messageCount })}
                </span>
                <span class="prism-hist-dot" aria-hidden="true">
                  ·
                </span>
                <span class="prism-hist-time" title={exactTime}>
                  {formatRelativeTime(session.updatedAt, resolvedLocale)}
                </span>
              </span>
            </div>

            {session.previewText && (
              <div class="prism-hist-session-preview">
                {session.previewRole && (
                  <span class={`prism-chat-search-role role-${session.previewRole}`}>
                    {session.previewRole === "user" ? tr("chatSearch.you") : PLUGIN_NAME}
                  </span>
                )}
                {trimmedSearch.length > 0 && session.matchIsOnActiveBranch === false && (
                  <span class="prism-chat-search-branch-pill">{tr("chatSearch.altBranch")}</span>
                )}
                <span class="prism-hist-preview-text">
                  {renderHighlightedSnippet(
                    session.previewText,
                    session.matchStart,
                    session.matchLength,
                  )}
                </span>
              </div>
            )}
          </button>
        )}

        {!isRenaming && (
          <div class="prism-hist-session-actions">
            <button
              type="button"
              class="prism-hist-open-btn"
              title={tr("historyPage.openInSidebarTooltip")}
              onClick={() => handleOpenSession(session)}
            >
              <ExternalWindowIcon size={11} />
              <span>{tr("historyPage.openInSidebar")}</span>
            </button>
            <button
              type="button"
              class={`prism-history-icon-btn prism-history-pin ${session.pinned ? "is-pinned" : ""}`}
              aria-pressed={session.pinned}
              title={session.pinned ? tr("sidebar.unpinSession") : tr("sidebar.pinSession")}
              onClick={() => handleTogglePin(session)}
            >
              <PinIcon size={12} filled={session.pinned} />
            </button>
            <button
              type="button"
              class="prism-history-icon-btn"
              title={tr("sidebar.renameSession")}
              onClick={() => {
                setRenamingKey(rowKey);
                setRenameDraft(session.title);
              }}
            >
              <EditIcon size={12} />
            </button>
            <button
              type="button"
              class="prism-history-delete"
              title={tr("sidebar.deleteSession")}
              onClick={() =>
                setPendingDelete({
                  storeKey: session.storeKey,
                  libraryID: session.libraryID,
                  isWorkspace: session.isWorkspace,
                  paperTitle: group.paperTitle,
                  sessionId: session.sessionId,
                  sessionTitle: session.title,
                  messageCount: session.messageCount,
                  isLastSessionInStore: group.sessionCount <= 1 && trimmedSearch.length === 0,
                })
              }
            >
              <TrashIcon size={12} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderGroupCard = (
    group: ChatHistoryStoreGroup,
    options?: { capSessions?: number },
  ): JSX.Element => {
    const isCollapsed = Boolean(collapsedStores[group.storeKey]);
    const cap = options?.capSessions;
    const hasMoreWorkspace =
      typeof cap === "number" &&
      group.sessions.length > cap &&
      !workspaceExpandedAll &&
      trimmedSearch.length === 0;
    const visibleSessions = hasMoreWorkspace ? group.sessions.slice(0, cap) : group.sessions;
    const exactTime = formatExactTimestamp(group.updatedAt, resolvedLocale);

    return (
      <article
        key={group.storeKey}
        class={`prism-hist-group-card ${group.isWorkspace ? "is-workspace" : "is-paper"} ${
          isCollapsed ? "is-collapsed" : ""
        }`}
      >
        <div class="prism-hist-group-head">
          <button
            type="button"
            class="prism-hist-group-toggle"
            aria-expanded={!isCollapsed}
            onClick={() => toggleGroupCollapsed(group.storeKey)}
          >
            <ChevronRightIcon
              size={12}
              class={`prism-hist-chevron ${isCollapsed ? "" : "is-open"}`}
            />
            <span
              class={`prism-hist-group-icon ${group.isWorkspace ? "is-workspace" : "is-paper"}`}
            >
              {group.isWorkspace ? <FolderIcon size={14} /> : <FileTextIcon size={14} />}
            </span>
            <div class="prism-hist-group-title-col">
              <div class="prism-hist-group-title-line">
                <span class="prism-hist-group-title" title={group.paperTitle}>
                  {group.isWorkspace ? tr("historyPage.workspaceGroupTitle") : group.paperTitle}
                </span>
                {group.isWorkspace ? (
                  <span class="prism-hist-kind-badge is-workspace">
                    {tr("historyPage.badgeWorkspace")}
                  </span>
                ) : (
                  <span class="prism-hist-kind-badge is-paper">
                    {tr("historyPage.badgePaper")}
                  </span>
                )}
                {group.libraryName && (
                  <span class="prism-hist-lib-badge" title={group.libraryName}>
                    {group.libraryName}
                  </span>
                )}
              </div>
              <div class="prism-hist-group-sub">
                {group.isWorkspace ? (
                  <span>{tr("historyPage.workspaceGroupSub")}</span>
                ) : (
                  <>
                    {group.authorsYear && <span>{group.authorsYear}</span>}
                    {group.authorsYear && (
                      <span class="prism-hist-dot" aria-hidden="true">
                        ·
                      </span>
                    )}
                    <span class="prism-hist-key-code">{group.storeKey}</span>
                  </>
                )}
              </div>
            </div>
          </button>

          <div class="prism-hist-group-right">
            {group.pinnedCount > 0 && (
              <span
                class="prism-hist-stat-pill is-pinned"
                title={tr("historyPage.pinnedCountTooltip", { count: group.pinnedCount })}
              >
                <PinIcon size={10} filled />
                <span>{group.pinnedCount}</span>
              </span>
            )}
            <span class="prism-hist-stat-pill">
              {tr("historyPage.chatsCount", { count: group.sessionCount })}
            </span>
            <span class="prism-hist-stat-pill">
              {tr("sidebar.msgsCount", { count: group.messageCount })}
            </span>
            <span class="prism-hist-group-time" title={exactTime}>
              {formatRelativeTime(group.updatedAt, resolvedLocale)}
            </span>
            {trimmedSearch.length === 0 && filter !== "pinned" && (
              <button
                type="button"
                class="prism-hist-group-clear-btn"
                title={tr("historyPage.clearGroupTooltip")}
                onClick={() =>
                  setPendingDelete({
                    storeKey: group.storeKey,
                    libraryID: group.libraryID,
                    isWorkspace: group.isWorkspace,
                    paperTitle: group.isWorkspace
                      ? tr("historyPage.workspaceGroupTitle")
                      : group.paperTitle,
                    sessionId: "__all__",
                    sessionTitle: tr("sidebar.allSessionsLabel", { count: group.sessionCount }),
                    messageCount: group.messageCount,
                    isLastSessionInStore: true,
                    deleteAllInStore: true,
                    totalSessionsInStore: group.sessionCount,
                  })
                }
              >
                <TrashIcon size={12} />
              </button>
            )}
          </div>
        </div>

        {!isCollapsed && (
          <div class="prism-hist-session-list">
            {visibleSessions.map((sess) => renderSessionRow(sess, group))}
            {hasMoreWorkspace && (
              <button
                type="button"
                class="prism-hist-show-more-btn"
                onClick={() => setWorkspaceExpandedAll(true)}
              >
                {tr("historyPage.showAllWorkspaceChats", { count: group.sessions.length })}
              </button>
            )}
          </div>
        )}
      </article>
    );
  };

  const paperSessionTotal = useMemo(
    () => paperGroups.reduce((acc, g) => acc + g.sessionCount, 0),
    [paperGroups],
  );
  const hasVisibleResults = Boolean(workspaceGroup) || paperGroups.length > 0;

  return (
    <I18nProvider locale={resolvedLocale}>
      <div class="prism-prefs-shell prism-history-shell">
        <aside class="prism-prefs-rail">
          <div class="prism-prefs-brand">
            <span class="prism-prefs-logo" aria-hidden="true">
              <PrismIcon size={19} />
            </span>
            <div class="prism-prefs-brand-text">
              <span class="prism-prefs-brand-name">{tr("historyPage.brandTitle")}</span>
              <span class="prism-prefs-brand-ver">
                {PLUGIN_NAME} v{version}
              </span>
            </div>
          </div>

          <nav class="prism-prefs-nav" aria-label={tr("historyPage.navAria")}>
            {RAIL_ITEMS.map((item) => {
              const count = getRailCount(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  class={`prism-prefs-nav-btn ${filter === item.id ? "is-active" : ""}`}
                  onClick={() => setFilter(item.id)}
                >
                  <span class="prism-prefs-nav-left">
                    <span class="prism-prefs-nav-icon">{renderRailIcon(item.id)}</span>
                    <span>{tr(item.labelKey)}</span>
                  </span>
                  <span class="prism-prefs-nav-count">{count}</span>
                </button>
              );
            })}
          </nav>

          <div class="prism-prefs-trust prism-hist-storage-card">
            <div class="prism-prefs-trust-head">
              <CloudCheckIcon size={14} class="prism-prefs-trust-icon" />
              <span class="prism-prefs-trust-title">{syncLabel}</span>
            </div>
            <p class="prism-prefs-trust-desc">{tr("historyPage.storageNote")}</p>
            {stats && (
              <div class="prism-hist-storage-stats">
                {tr("historyPage.indexSummary", {
                  papers: stats.paperCount,
                  sessions: stats.totalSessions,
                  messages: stats.totalMessages,
                })}
              </div>
            )}
          </div>
        </aside>

        <div class="prism-prefs-main">
          <header class="prism-prefs-header prism-hist-header">
            <div class="prism-prefs-header-text">
              <h1 class="prism-prefs-heading">{tr(activeNavItem.headingKey)}</h1>
              <p class="prism-prefs-subheading">{tr(activeNavItem.subtitleKey)}</p>
            </div>
            <div class="prism-hist-header-actions">
              <button
                type="button"
                class={`prism-btn-secondary prism-btn-inline-icon ${rebuilding ? "is-spinning" : ""}`}
                disabled={rebuilding}
                title={tr("chatSearch.rebuildTooltip")}
                onClick={handleRebuildIndex}
              >
                <RefreshIcon size={13} />
                <span>
                  {rebuilding ? tr("historyPage.syncingBtn") : tr("historyPage.refreshBtn")}
                </span>
              </button>
              <button
                type="button"
                class="prism-btn-secondary prism-done-btn"
                onClick={() => window.close()}
              >
                {tr("common.done")}
              </button>
            </div>
          </header>

          <div class="prism-hist-toolbar">
            <div class="prism-hist-search-wrap">
              <SearchIcon size={13} class="prism-hist-search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                class="prism-hist-search-input"
                value={searchQuery}
                placeholder={tr("historyPage.searchPlaceholder")}
                aria-label={tr("historyPage.searchPlaceholder")}
                onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
              />
              {searchQuery ? (
                <button
                  type="button"
                  class="prism-hist-search-clear"
                  title={tr("common.clear")}
                  onClick={() => {
                    setSearchQuery("");
                    searchInputRef.current?.focus();
                  }}
                >
                  <CloseIcon size={11} />
                </button>
              ) : (
                <kbd class="prism-hist-search-kbd">{platform === "mac" ? "⌘F" : "Ctrl F"}</kbd>
              )}
            </div>

            <div class="prism-hist-toolbar-right">
              <div class="prism-hist-sort-field">
                <span class="prism-hist-sort-label">{tr("historyPage.sortLabel")}</span>
                <PrismSelect
                  value={sortBy}
                  options={sortOptions}
                  size="sm"
                  ariaLabel={tr("historyPage.sortLabel")}
                  class="prism-hist-sort-select"
                  onChange={(val) => setSortBy(val as ChatHistorySortBy)}
                />
              </div>

              {paperGroups.length > 1 && (
                <button
                  type="button"
                  class="prism-btn-secondary prism-hist-expand-btn"
                  onClick={handleToggleExpandAllPapers}
                >
                  {allPaperGroupsCollapsed
                    ? tr("historyPage.expandAll")
                    : tr("historyPage.collapseAll")}
                </button>
              )}
            </div>
          </div>

          {notice && (
            <div class={`prism-hist-notice ${notice.ok ? "is-ok" : "is-err"}`} role="status">
              <CheckIcon size={13} />
              <span>{notice.message}</span>
            </div>
          )}

          <main class="prism-prefs-scroll prism-hist-scroll">
            <div class="prism-hist-content">
              {filter === "all" && !trimmedSearch && stats && stats.totalSessions > 0 && (
                <section
                  class="prism-hist-overview-grid"
                  aria-label={tr("historyPage.overviewAria")}
                >
                  <button
                    type="button"
                    class="prism-hist-metric-card is-paper"
                    onClick={() => setFilter("paper")}
                  >
                    <span class="prism-hist-metric-icon">
                      <FileTextIcon size={15} />
                    </span>
                    <div class="prism-hist-metric-body">
                      <span class="prism-hist-metric-label">{tr("historyPage.metricPapers")}</span>
                      <span class="prism-hist-metric-value">{stats.paperSessionCount}</span>
                      <span class="prism-hist-metric-sub">
                        {tr("historyPage.metricPapersSub", { papers: stats.paperCount })}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    class="prism-hist-metric-card is-workspace"
                    onClick={() => setFilter("workspace")}
                  >
                    <span class="prism-hist-metric-icon">
                      <FolderIcon size={15} />
                    </span>
                    <div class="prism-hist-metric-body">
                      <span class="prism-hist-metric-label">
                        {tr("historyPage.metricWorkspace")}
                      </span>
                      <span class="prism-hist-metric-value">{stats.workspaceSessionCount}</span>
                      <span class="prism-hist-metric-sub">
                        {tr("historyPage.metricWorkspaceSub")}
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    class="prism-hist-metric-card is-pinned"
                    onClick={() => setFilter("pinned")}
                  >
                    <span class="prism-hist-metric-icon">
                      <PinIcon size={14} filled />
                    </span>
                    <div class="prism-hist-metric-body">
                      <span class="prism-hist-metric-label">{tr("historyPage.metricPinned")}</span>
                      <span class="prism-hist-metric-value">{stats.pinnedSessionCount}</span>
                      <span class="prism-hist-metric-sub">
                        {tr("historyPage.metricPinnedSub")}
                      </span>
                    </div>
                  </button>

                  <div class="prism-hist-metric-card is-messages">
                    <span class="prism-hist-metric-icon">
                      <MessageSquareIcon size={14} />
                    </span>
                    <div class="prism-hist-metric-body">
                      <span class="prism-hist-metric-label">
                        {tr("historyPage.metricMessages")}
                      </span>
                      <span class="prism-hist-metric-value">{stats.totalMessages}</span>
                      <span class="prism-hist-metric-sub">
                        {tr("historyPage.metricMessagesSub", { stores: stats.totalStores })}
                      </span>
                    </div>
                  </div>
                </section>
              )}

              {rebuilding ? (
                <div class="prism-hist-empty">
                  <RefreshIcon size={22} class="prism-hist-empty-icon is-spinning" />
                  <h3>{tr("chatSearch.rebuilding")}</h3>
                  <p>{tr("historyPage.rebuildingDesc")}</p>
                </div>
              ) : loading && !overview ? (
                <div class="prism-hist-empty">
                  <HistoryIcon size={22} class="prism-hist-empty-icon" />
                  <h3>{tr("historyPage.loadingTitle")}</h3>
                </div>
              ) : !hasVisibleResults ? (
                <div class="prism-hist-empty">
                  {filter === "pinned" ? (
                    <PinIcon size={24} class="prism-hist-empty-icon" />
                  ) : filter === "workspace" ? (
                    <FolderIcon size={24} class="prism-hist-empty-icon" />
                  ) : filter === "paper" ? (
                    <FileTextIcon size={24} class="prism-hist-empty-icon" />
                  ) : (
                    <HistoryIcon size={24} class="prism-hist-empty-icon" />
                  )}
                  <h3>
                    {trimmedSearch
                      ? tr("chatSearch.noMatches", { query: trimmedSearch })
                      : filter === "pinned"
                        ? tr("historyPage.emptyPinnedTitle")
                        : filter === "workspace"
                          ? tr("historyPage.emptyWorkspaceTitle")
                          : filter === "paper"
                            ? tr("historyPage.emptyPapersTitle")
                            : tr("historyPage.emptyAllTitle")}
                  </h3>
                  <p>
                    {trimmedSearch
                      ? tr("historyPage.emptySearchDesc")
                      : filter === "pinned"
                        ? tr("chatSearch.noPinned")
                        : filter === "workspace"
                          ? tr("historyPage.emptyWorkspaceDesc")
                          : filter === "paper"
                            ? tr("historyPage.emptyPapersDesc")
                            : tr("chatSearch.emptyQuery")}
                  </p>
                  <div class="prism-hist-empty-actions">
                    {trimmedSearch ? (
                      <button
                        type="button"
                        class="prism-btn-secondary"
                        onClick={() => setSearchQuery("")}
                      >
                        {tr("historyPage.clearSearchBtn")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        class="prism-btn-secondary prism-btn-inline-icon"
                        onClick={handleRebuildIndex}
                      >
                        <RefreshIcon size={13} />
                        <span>{tr("historyPage.scanSyncedBtn")}</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div class="prism-hist-sections">
                  {workspaceGroup && (
                    <section class="prism-hist-section">
                      <div class="prism-hist-section-head">
                        <div class="prism-hist-section-title-wrap">
                          <span class="prism-hist-section-badge is-workspace">
                            <FolderIcon size={13} />
                          </span>
                          <div>
                            <h2 class="prism-hist-section-title">
                              {filter === "pinned"
                                ? tr("historyPage.sectionWorkspacePinned")
                                : tr("historyPage.sectionWorkspace")}
                            </h2>
                            <p class="prism-hist-section-sub">
                              {tr("historyPage.sectionWorkspaceDesc")}
                            </p>
                          </div>
                        </div>
                        <span class="prism-hist-section-count">
                          {tr("historyPage.chatsCount", { count: workspaceGroup.sessionCount })}
                        </span>
                      </div>
                      {renderGroupCard(workspaceGroup, {
                        capSessions: filter === "all" ? WORKSPACE_ALL_VIEW_CAP : undefined,
                      })}
                    </section>
                  )}

                  {paperGroups.length > 0 && (
                    <section class="prism-hist-section">
                      <div class="prism-hist-section-head">
                        <div class="prism-hist-section-title-wrap">
                          <span class="prism-hist-section-badge is-paper">
                            <FileTextIcon size={13} />
                          </span>
                          <div>
                            <h2 class="prism-hist-section-title">
                              {filter === "pinned"
                                ? tr("historyPage.sectionPapersPinned")
                                : tr("historyPage.sectionPapers")}
                            </h2>
                            <p class="prism-hist-section-sub">
                              {tr("historyPage.sectionPapersDesc")}
                            </p>
                          </div>
                        </div>
                        <span class="prism-hist-section-count">
                          {tr("historyPage.papersSummaryBadge", {
                            papers: paperGroups.length,
                            chats: paperSessionTotal,
                          })}
                        </span>
                      </div>
                      <div class="prism-hist-groups-stack">
                        {paperGroups.map((group) => renderGroupCard(group))}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>
          </main>
        </div>

        {pendingDelete && (
          <div
            class="prism-modal-backdrop"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setPendingDelete(null);
              }
            }}
          >
            <div
              class="prism-modal-card prism-hist-delete-modal"
              role="dialog"
              aria-modal="true"
              aria-label={
                pendingDelete.deleteAllInStore
                  ? tr("modal.deleteAllTitle")
                  : tr("modal.deleteSessionTitle")
              }
            >
              <div class="prism-modal-head">
                <h3 class="prism-modal-title">
                  {pendingDelete.deleteAllInStore
                    ? tr("modal.deleteAllTitle")
                    : tr("modal.deleteSessionTitle")}
                </h3>
                <button
                  type="button"
                  class="prism-icon-btn"
                  title={tr("common.close")}
                  onClick={() => setPendingDelete(null)}
                >
                  <CloseIcon size={14} />
                </button>
              </div>
              <div class="prism-modal-body">
                <p class="prism-hist-modal-desc">
                  {pendingDelete.deleteAllInStore
                    ? tr("historyPage.confirmDeleteGroup", {
                        name: pendingDelete.paperTitle,
                        count: pendingDelete.totalSessionsInStore ?? 0,
                        messages: pendingDelete.messageCount,
                      })
                    : tr("historyPage.confirmDeleteSession", {
                        title: pendingDelete.sessionTitle,
                        messages: pendingDelete.messageCount,
                      })}
                </p>
                {pendingDelete.isLastSessionInStore && (
                  <p class="prism-hist-modal-warn">{tr("historyPage.confirmDeletePurgeWarn")}</p>
                )}
              </div>
              <div class="prism-modal-foot">
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => setPendingDelete(null)}
                >
                  {tr("common.cancel")}
                </button>
                <button
                  type="button"
                  class="prism-btn-danger"
                  onClick={handleConfirmDelete}
                >
                  {tr("common.delete")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </I18nProvider>
  );
}
