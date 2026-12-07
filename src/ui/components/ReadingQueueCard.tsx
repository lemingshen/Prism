import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import { exportReadingQueueToMarkdown } from "../../core/libraryHygiene";
import type {
  CitationAnchor,
  ReadingQueueItem,
  ReadingQueuePayload,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BookIcon,
  CheckIcon,
  CompassGapIcon,
  CopyIcon,
  ListOrderedIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "./Icons";

export interface ReadingQueueCardProps {
  payload: ReadingQueuePayload;
  generatingBriefKeys?: Record<string, boolean>;
  briefErrorsByKey?: Record<string, string>;
  onOpenPaper?: (target: {
    itemKey: string;
    attachmentKey?: string;
    libraryID?: number;
  }) => void;
  onOpenInReader: (citation: CitationAnchor) => void;
  onGenerateBrief?: (item: ReadingQueueItem) => void;
  onStartGuidedSkim?: (item: ReadingQueueItem) => void;
  onCopyText: (text: string) => void;
}

type QueueFilterTab = "unread" | "quick" | "high_impact" | "all";
type QueueSortKey = "score" | "fastest" | "newest";

function buildReaderCitation(it: ReadingQueueItem): CitationAnchor {
  return {
    id: `rq-open-${it.itemKey}`,
    itemKey: it.itemKey,
    attachmentKey: it.attachmentKey,
    libraryID: it.libraryID,
    paperTitle: it.title,
    authorYear: it.authorsYear || it.year,
    pageNumber: 1,
    pageIndex: 0,
    quoteSnippet: it.title,
    label: it.title.slice(0, 64),
  };
}

export function ReadingQueueCard({
  payload,
  generatingBriefKeys = {},
  briefErrorsByKey = {},
  onOpenPaper,
  onOpenInReader,
  onGenerateBrief,
  onStartGuidedSkim,
  onCopyText,
}: ReadingQueueCardProps): JSX.Element {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<QueueFilterTab>(
    payload.unreadCount > 0 ? "unread" : "all",
  );
  const [sortBy, setSortBy] = useState<QueueSortKey>("score");
  const [showLimit, setShowLimit] = useState(8);
  const [copiedMd, setCopiedMd] = useState(false);

  const highImpactCount = useMemo(
    () =>
      payload.items.filter(
        (i) => (i.citationsPerYear !== undefined && i.citationsPerYear >= 10) || i.signals.citation >= 12,
      ).length,
    [payload.items],
  );

  const filteredSorted = useMemo(() => {
    let list = payload.items;
    if (activeTab === "unread") {
      list = list.filter((i) => i.isUnread);
    } else if (activeTab === "quick") {
      list = list.filter((i) => i.effortTier === "quick");
    } else if (activeTab === "high_impact") {
      list = list.filter(
        (i) => (i.citationsPerYear !== undefined && i.citationsPerYear >= 10) || i.signals.citation >= 12,
      );
    }
    const copy = [...list];
    if (sortBy === "fastest") {
      copy.sort((a, b) => a.skimMinutes - b.skimMinutes || b.score - a.score);
    } else if (sortBy === "newest") {
      copy.sort((a, b) => Number(b.year ?? 0) - Number(a.year ?? 0) || b.score - a.score);
    } else {
      copy.sort((a, b) => a.rank - b.rank);
    }
    return copy;
  }, [activeTab, payload.items, sortBy]);

  const visibleItems = filteredSorted.slice(0, showLimit);

  const handleOpenPaper = (it: ReadingQueueItem) => {
    if (onOpenPaper) {
      onOpenPaper({
        itemKey: it.itemKey,
        attachmentKey: it.attachmentKey,
        libraryID: it.libraryID,
      });
    } else {
      onOpenInReader(buildReaderCitation(it));
    }
  };

  const handleCopyMarkdown = () => {
    onCopyText(exportReadingQueueToMarkdown(payload));
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  return (
    <section class="prism-lh-card is-queue" aria-label={t("hygiene.queueCardTitle")}>
      {/* Header */}
      <div class="prism-lh-header">
        <div class="prism-lh-header-top">
          <div class="prism-lh-title-group">
            <span class="prism-lh-icon-badge is-queue" aria-hidden="true">
              <ListOrderedIcon size={14} />
            </span>
            <div class="prism-lh-title-copy">
              <strong class="prism-lh-title">{payload.title}</strong>
              <div class="prism-lh-meta-row">
                <span class="prism-lh-meta-pill">
                  {payload.usedTier1Centroid
                    ? t("hygiene.signalTier1Centroid")
                    : t("hygiene.signalLexicalCentroid")}
                </span>
                <span class="prism-lh-meta-pill is-zero-llm">{t("hygiene.zeroLlmBadge")}</span>
                {payload.usedCitationVelocity && (
                  <span class="prism-lh-meta-pill">{t("hygiene.signalCitationVelocity")}</span>
                )}
                {payload.protectedLocalOnlyCount > 0 && (
                  <span class="prism-lh-meta-pill is-privacy">
                    <ShieldCheckIcon size={10} />
                    <span>
                      {t("hygiene.protectedLocalOnlyPill", {
                        count: payload.protectedLocalOnlyCount,
                      })}
                    </span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 3-Column KPI Scoreboard */}
        <div class="prism-lh-kpi-grid" role="group" aria-label={t("hygiene.queueKpiAria")}>
          <button
            type="button"
            aria-pressed={activeTab === "unread"}
            class={`prism-lh-kpi is-violet ${activeTab === "unread" ? "is-selected" : ""}`}
            onClick={() => setActiveTab((p) => (p === "unread" ? "all" : "unread"))}
          >
            <span class="prism-lh-kpi-num">{payload.unreadCount}</span>
            <span class="prism-lh-kpi-label">
              <span class="prism-lh-kpi-dot" aria-hidden="true" />
              <span>{t("hygiene.kpiUnread")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "quick"}
            class={`prism-lh-kpi is-green ${activeTab === "quick" ? "is-selected" : ""}`}
            onClick={() => setActiveTab((p) => (p === "quick" ? "all" : "quick"))}
          >
            <span class="prism-lh-kpi-num">{payload.quickSkimCount}</span>
            <span class="prism-lh-kpi-label">
              <span class="prism-lh-kpi-dot" aria-hidden="true" />
              <span>{t("hygiene.kpiQuickSkims")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "all"}
            class={`prism-lh-kpi is-sky ${activeTab === "all" ? "is-selected" : ""}`}
            onClick={() => setActiveTab("all")}
          >
            <span class="prism-lh-kpi-num">{payload.totalPapers}</span>
            <span class="prism-lh-kpi-label">
              <span class="prism-lh-kpi-dot" aria-hidden="true" />
              <span>{t("hygiene.kpiTotalRanked")}</span>
            </span>
          </button>
        </div>

        {/* Filter + Sort Row */}
        <div class="prism-lh-controls-row">
          <div class="prism-lh-tabs" role="tablist">
            {(
              [
                { key: "unread", label: t("hygiene.tabUnread"), count: payload.unreadCount },
                { key: "quick", label: t("hygiene.tabQuick"), count: payload.quickSkimCount },
                { key: "high_impact", label: t("hygiene.tabImpact"), count: highImpactCount },
                { key: "all", label: t("hygiene.tabAll"), count: payload.totalPapers },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                class={`prism-lh-tab ${activeTab === tab.key ? "is-active" : ""}`}
                onClick={() => setActiveTab(tab.key)}
              >
                <span>{tab.label}</span>
                <span class="prism-lh-tab-cnt">{tab.count}</span>
              </button>
            ))}
          </div>

          <div class="prism-lh-legend-sort-row">
            <div class="prism-lh-signal-legend" aria-hidden="true">
              <span class="prism-lh-legend-item">
                <span class="prism-lh-legend-dot is-semantic" />
                {t("hygiene.signalLegendSemantic")}
              </span>
              <span class="prism-lh-legend-item">
                <span class="prism-lh-legend-dot is-unread" />
                {t("hygiene.signalLegendUnread")}
              </span>
              <span class="prism-lh-legend-item">
                <span class="prism-lh-legend-dot is-citation" />
                {t("hygiene.signalLegendCitation")}
              </span>
              <span class="prism-lh-legend-item">
                <span class="prism-lh-legend-dot is-recency" />
                {t("hygiene.signalLegendRecency")}
              </span>
            </div>

            <div class="prism-lh-sort-group" role="group" aria-label={t("hygiene.sortAria")}>
              {(
                [
                  { key: "score", label: t("hygiene.sortScore") },
                  { key: "fastest", label: t("hygiene.sortFastest") },
                  { key: "newest", label: t("hygiene.sortNewest") },
                ] as const
              ).map((s) => (
                <button
                  key={s.key}
                  type="button"
                  class={`prism-lh-sort-btn ${sortBy === s.key ? "is-active" : ""}`}
                  onClick={() => setSortBy(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Ranked Paper Queue */}
      <div class="prism-lh-list">
        {visibleItems.length === 0 ? (
          <div class="prism-lh-empty">{t("hygiene.queueEmptyFilter")}</div>
        ) : (
          visibleItems.map((it) => {
            const isGenBrief = Boolean(generatingBriefKeys[it.itemKey]);
            const briefErr = briefErrorsByKey[it.itemKey];
            const signalTooltip = t("hygiene.signalBreakdownTooltip", {
              semantic: it.signals.semantic,
              unread: it.signals.unread,
              citation: it.signals.citation,
              recency: it.signals.recency,
            });
            return (
              <article
                key={it.itemKey}
                class={`prism-lh-q-item ${it.rank === 1 ? "is-top-pick" : ""}`}
              >
                <div class="prism-lh-q-head">
                  <div class="prism-lh-q-rank-wrap">
                    <span class="prism-lh-q-rank">#{it.rank}</span>
                    <span
                      class={`prism-lh-q-score ${it.score >= 75 ? "is-high" : it.score < 45 ? "is-low" : ""}`}
                      title={signalTooltip}
                    >
                      {it.score}
                    </span>
                  </div>
                  <div class="prism-lh-q-copy">
                    <button
                      type="button"
                      class="prism-lh-paper-link"
                      onClick={() => handleOpenPaper(it)}
                    >
                      {it.title}
                    </button>
                    <div class="prism-lh-q-sub">
                      {it.authorsYear && <span>{it.authorsYear}</span>}
                      {it.venue && <span class="prism-lh-q-venue">· {it.venue}</span>}
                    </div>
                  </div>
                  <span class={`prism-lh-time-pill is-${it.effortTier}`}>
                    ~{it.skimMinutes}m / ~{it.deepReadMinutes}m
                    {it.pageCount ? ` · ${it.pageCount}p` : ""}
                  </span>
                </div>

                {/* Transparent 4-Segment Signal Bar */}
                <div class="prism-lh-signal-bar" title={signalTooltip} aria-label={signalTooltip}>
                  <span
                    class="prism-lh-sig is-semantic"
                    style={{ width: `${it.signals.semantic}%` }}
                  />
                  <span class="prism-lh-sig is-unread" style={{ width: `${it.signals.unread}%` }} />
                  <span
                    class="prism-lh-sig is-citation"
                    style={{ width: `${it.signals.citation}%` }}
                  />
                  <span
                    class="prism-lh-sig is-recency"
                    style={{ width: `${it.signals.recency}%` }}
                  />
                </div>

                {/* Explainable Reason Chips */}
                {it.reasons.length > 0 && (
                  <div class="prism-lh-reasons">
                    {it.reasons.map((reason, idx) => (
                      <span key={idx} class="prism-lh-reason-chip">
                        {reason}
                      </span>
                    ))}
                  </div>
                )}

                {/* Cached or Newly Generated Prism Brief One-Liner */}
                {it.briefOneLiner && (
                  <div class="prism-lh-brief-preview">
                    <SparklesIcon size={10} />
                    <span>{it.briefOneLiner}</span>
                  </div>
                )}
                {briefErr && <div class="prism-lh-error">{briefErr}</div>}

                {/* 3 Row Action Buttons (Open in Reader / Generate Prism Brief / Start Guided Skim) */}
                <div class="prism-lh-q-actions">
                  <button
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-reader"
                    onClick={() => handleOpenPaper(it)}
                  >
                    <BookIcon size={10} />
                    <span>
                      {it.hasPdf ? t("hygiene.openInReaderBtn") : t("hygiene.openInLibraryBtn")}
                    </span>
                  </button>

                  {onGenerateBrief && (
                    <button
                      type="button"
                      class={`prism-btn-mini prism-btn-inline-icon ${it.hasBrief ? "is-brief-ready" : ""}`}
                      disabled={isGenBrief}
                      onClick={() => onGenerateBrief(it)}
                    >
                      {it.hasBrief && !isGenBrief ? (
                        <CheckIcon size={10} />
                      ) : (
                        <SparklesIcon size={10} />
                      )}
                      <span>
                        {isGenBrief
                          ? t("hygiene.generatingBrief")
                          : it.hasBrief
                            ? t("hygiene.briefReadyBtn")
                            : t("hygiene.generateBriefBtn")}
                      </span>
                    </button>
                  )}

                  {onStartGuidedSkim && (
                    <button
                      type="button"
                      class="prism-btn-mini prism-btn-inline-icon"
                      onClick={() => onStartGuidedSkim(it)}
                    >
                      <CompassGapIcon size={10} />
                      <span>{t("hygiene.guidedSkimBtn")}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Footer */}
      <div class="prism-lh-footer">
        <div class="prism-lh-footer-left">
          {filteredSorted.length > showLimit && (
            <button
              type="button"
              class="prism-btn-mini"
              onClick={() => setShowLimit((prev) => prev + 12)}
            >
              {t("hygiene.showMorePapers", {
                remaining: filteredSorted.length - showLimit,
              })}
            </button>
          )}
        </div>
        <button
          type="button"
          class="prism-btn-mini prism-btn-inline-icon"
          onClick={handleCopyMarkdown}
        >
          {copiedMd ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
          <span>{copiedMd ? t("common.copied") : t("researchGaps.copyMarkdownBtn")}</span>
        </button>
      </div>
    </section>
  );
}
