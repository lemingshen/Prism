import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { createTranslator, formatRelativeTime, type ResolvedUiLocale } from "../../core/i18n";
import type {
  ChatSearchHitGroup,
  ChatSearchScopeFilter,
  ChatSearchStats,
} from "../../core/types";
import {
  CloseIcon,
  ExternalWindowIcon,
  FileTextIcon,
  FolderIcon,
  PinIcon,
  RefreshIcon,
  SearchIcon,
} from "./Icons";

interface ChatSearchDrawerProps {
  locale?: ResolvedUiLocale;
  query: string;
  scopeFilter: ChatSearchScopeFilter;
  groups: ChatSearchHitGroup[];
  stats: ChatSearchStats | null;
  loading: boolean;
  rebuilding: boolean;
  onSearch: (query: string, scopeFilter: ChatSearchScopeFilter) => void;
  onRebuildIndex: (query: string, scopeFilter: ChatSearchScopeFilter) => void;
  onSelectResult: (hit: { storeKey: string; sessionId: string; nodeId: string }) => void;
  onOpenHistoryPage?: () => void;
  onClose: () => void;
}

function formatRelativeDate(ts: number, locale: ResolvedUiLocale): string {
  return formatRelativeTime(ts, locale);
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

export function ChatSearchDrawer({
  locale = "en-US",
  query,
  scopeFilter,
  groups,
  stats,
  loading,
  rebuilding,
  onSearch,
  onRebuildIndex,
  onSelectResult,
  onOpenHistoryPage,
  onClose,
}: ChatSearchDrawerProps): JSX.Element {
  const tr = createTranslator(locale);
  const [localQuery, setLocalQuery] = useState(query);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocalQuery(query);
  }, [query]);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      onSearch(localQuery, scopeFilter);
    }, 150);
    return () => clearTimeout(timer);
  }, [localQuery, scopeFilter, onSearch]);

  const filterOptions: Array<{ value: ChatSearchScopeFilter; label: string }> = [
    { value: "all", label: tr("chatSearch.filterAll") },
    { value: "pinned", label: tr("chatSearch.filterPinned") },
    { value: "paper", label: tr("chatSearch.filterPapers") },
    { value: "workspace", label: tr("chatSearch.filterWorkspace") },
  ];

  return (
    <section
      class="prism-chat-search-drawer"
      role="dialog"
      aria-label={tr("chatSearch.title")}
    >
      <div class="prism-ann-head">
        <span class="prism-ann-head-title">
          <SearchIcon size={13} />
          <span>{tr("chatSearch.title")}</span>
          {stats && stats.sessionCount > 0 && (
            <span class="prism-ann-count">{stats.sessionCount}</span>
          )}
        </span>
        <div class="prism-ann-head-actions">
          {onOpenHistoryPage && (
            <button
              type="button"
              class="prism-icon-btn prism-ann-close"
              title={tr("sidebar.allHistoryTooltip")}
              onClick={onOpenHistoryPage}
            >
              <ExternalWindowIcon size={12} />
            </button>
          )}
          <button
            type="button"
            class="prism-icon-btn prism-ann-close"
            title={tr("chatSearch.rebuildTooltip")}
            disabled={rebuilding}
            onClick={() => onRebuildIndex(localQuery, scopeFilter)}
          >
            <RefreshIcon size={12} />
          </button>
          <button
            type="button"
            class="prism-icon-btn prism-ann-close"
            title={tr("common.close")}
            onClick={onClose}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      </div>

      <div class="prism-chat-search-controls">
        <div class="prism-chat-search-input-wrap">
          <SearchIcon size={12} class="prism-chat-search-input-icon" />
          <input
            ref={inputRef}
            type="text"
            class="prism-chat-search-input"
            value={localQuery}
            placeholder={tr("chatSearch.placeholder")}
            onInput={(e) => setLocalQuery((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "Enter") {
                e.preventDefault();
                onSearch(localQuery, scopeFilter);
              }
            }}
          />
          {localQuery && (
            <button
              type="button"
              class="prism-chat-search-clear"
              title={tr("common.clear")}
              onClick={() => setLocalQuery("")}
            >
              <CloseIcon size={11} />
            </button>
          )}
        </div>

        <div class="prism-chat-search-filters">
          {filterOptions.map((opt) => (
            <button
              key={opt.value}
              type="button"
              class={`prism-chip-btn ${scopeFilter === opt.value ? "is-active" : ""}`}
              onClick={() => onSearch(localQuery, opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div class="prism-chat-search-results">
        {rebuilding ? (
          <div class="prism-chat-search-empty">{tr("chatSearch.rebuilding")}</div>
        ) : loading && groups.length === 0 ? (
          <div class="prism-chat-search-empty">{tr("chatSearch.searching")}</div>
        ) : groups.length === 0 ? (
          <div class="prism-chat-search-empty">
            {localQuery.trim()
              ? tr("chatSearch.noMatches", { query: localQuery.trim() })
              : scopeFilter === "pinned"
                ? tr("chatSearch.noPinned")
                : tr("chatSearch.emptyQuery")}
          </div>
        ) : (
          groups.map((group) => (
            <div key={`${group.storeKey}:${group.sessionId}`} class="prism-chat-search-group">
              <div class="prism-chat-search-group-head">
                <span class="prism-chat-search-paper-icon">
                  {group.isWorkspace ? <FolderIcon size={12} /> : <FileTextIcon size={12} />}
                </span>
                <div class="prism-chat-search-group-meta">
                  <span class="prism-chat-search-paper" title={group.paperTitle}>
                    {group.paperTitle}
                  </span>
                  <span class="prism-chat-search-session">
                    {group.pinned && (
                      <PinIcon size={10} filled class="prism-chat-search-pin-icon" />
                    )}
                    <span>
                      {group.sessionTitle}
                      {group.authorsYear ? ` · ${group.authorsYear}` : ""}
                    </span>
                  </span>
                </div>
                <span class="prism-chat-search-time">
                  {formatRelativeDate(group.updatedAt, locale)}
                </span>
              </div>

              <div class="prism-chat-search-hits">
                {group.matches.map((hit) => (
                  <button
                    key={hit.nodeId}
                    type="button"
                    class="prism-chat-search-hit"
                    onClick={() =>
                      onSelectResult({
                        storeKey: group.storeKey,
                        sessionId: group.sessionId,
                        nodeId: hit.nodeId,
                      })
                    }
                  >
                    <div class="prism-chat-search-hit-meta">
                      <span class={`prism-chat-search-role role-${hit.role}`}>
                        {hit.role === "user" ? tr("chatSearch.you") : "Prism"}
                      </span>
                      {!hit.isOnActiveBranch && (
                        <span class="prism-chat-search-branch-pill">
                          {tr("chatSearch.altBranch")}
                        </span>
                      )}
                      <span class="prism-chat-search-hit-time">
                        {formatRelativeDate(hit.timestamp, locale)}
                      </span>
                    </div>
                    <div class="prism-chat-search-snippet">
                      {renderHighlightedSnippet(hit.snippet, hit.matchStart, hit.matchLength)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {stats && (
        <div class="prism-chat-search-foot">
          <span>
            {tr("chatSearch.indexedFoot", {
              stores: stats.storeCount,
              sessions: stats.sessionCount,
              messages: stats.messageCount,
            })}
          </span>
        </div>
      )}
    </section>
  );
}
