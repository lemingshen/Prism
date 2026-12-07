import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import { exportPreprintUpgradesToMarkdown } from "../../core/libraryHygiene";
import type {
  CitationAnchor,
  PreprintUpgradeItemResult,
  PreprintUpgradePayload,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  AlertTriangleIcon,
  ArrowUpCircleIcon,
  BookIcon,
  CheckIcon,
  CopyIcon,
  ExternalWindowIcon,
  ShieldCheckIcon,
} from "./Icons";

export interface PreprintUpgradeCardProps {
  payload: PreprintUpgradePayload;
  proposing?: boolean;
  proposeError?: string | null;
  hasStagedProposal?: boolean;
  onProposeUpgrades?: (
    libraryID: number | undefined,
    selectedItems: Array<{
      itemKey: string;
      itemType?: string;
      fields: Record<string, string>;
    }>,
  ) => void;
  onOpenPaper?: (target: {
    itemKey: string;
    attachmentKey?: string;
    libraryID?: number;
  }) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopyText: (text: string) => void;
}

type UpgradeFilterTab = "upgrades" | "duplicates" | "preprints" | "all";

function makePaperJump(
  itemKey: string,
  title: string,
  libraryID?: number,
  attachmentKey?: string,
): CitationAnchor {
  return {
    id: `hygiene-jump-${itemKey}`,
    itemKey,
    attachmentKey,
    libraryID,
    paperTitle: title,
    pageNumber: 1,
    pageIndex: 0,
    quoteSnippet: title,
    label: title.slice(0, 64),
  };
}

export function PreprintUpgradeCard({
  payload,
  proposing = false,
  proposeError = null,
  hasStagedProposal = false,
  onProposeUpgrades,
  onOpenPaper,
  onJumpToCitation,
  onOpenUrl,
  onCopyText,
}: PreprintUpgradeCardProps): JSX.Element {
  const { t } = useI18n();

  const defaultTab: UpgradeFilterTab =
    payload.upgradeFoundCount > 0
      ? "upgrades"
      : payload.duplicateCount > 0
        ? "duplicates"
        : payload.stillPreprintCount > 0
          ? "preprints"
          : "all";

  const [activeTab, setActiveTab] = useState<UpgradeFilterTab>(defaultTab);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    // Pre-select clean published upgrades; leave duplicates unchecked so user inspects them first
    for (const it of payload.items) {
      if (it.status === "upgrade_found" && it.proposedFields && Object.keys(it.proposedFields).length > 0) {
        init[it.itemKey] = true;
      }
    }
    return init;
  });
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({});
  const [copiedMd, setCopiedMd] = useState(false);

  const actionableItems = useMemo(
    () =>
      payload.items.filter(
        (it) =>
          (it.status === "upgrade_found" || it.status === "duplicate_published") &&
          it.proposedFields &&
          Object.keys(it.proposedFields).length > 0,
      ),
    [payload.items],
  );

  const selectedPayloadItems = useMemo(
    () => actionableItems.filter((it) => Boolean(selectedKeys[it.itemKey])),
    [actionableItems, selectedKeys],
  );

  const visibleItems = useMemo(() => {
    if (activeTab === "upgrades") {
      return payload.items.filter((i) => i.status === "upgrade_found");
    }
    if (activeTab === "duplicates") {
      return payload.items.filter((i) => i.status === "duplicate_published");
    }
    if (activeTab === "preprints") {
      return payload.items.filter((i) => i.status === "still_preprint");
    }
    return payload.items;
  }, [activeTab, payload.items]);

  const toggleSelect = (itemKey: string) => {
    setSelectedKeys((prev) => ({ ...prev, [itemKey]: !prev[itemKey] }));
  };

  const toggleSelectAllClean = () => {
    const allCleanSelected =
      actionableItems.filter((i) => i.status === "upgrade_found").length > 0 &&
      actionableItems
        .filter((i) => i.status === "upgrade_found")
        .every((i) => Boolean(selectedKeys[i.itemKey]));
    if (allCleanSelected) {
      setSelectedKeys({});
    } else {
      const next: Record<string, boolean> = {};
      for (const it of actionableItems) {
        if (it.status === "upgrade_found") next[it.itemKey] = true;
      }
      setSelectedKeys(next);
    }
  };

  const handleCopyMarkdown = () => {
    onCopyText(exportPreprintUpgradesToMarkdown(payload));
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  const handlePropose = () => {
    if (!onProposeUpgrades || selectedPayloadItems.length === 0) return;
    onProposeUpgrades(
      payload.libraryID,
      selectedPayloadItems.map((it) => ({
        itemKey: it.itemKey,
        itemType: it.matchedItemType,
        fields: it.proposedFields ?? {},
      })),
    );
  };

  const openItemInZotero = (
    itemKey: string,
    title: string,
    libraryID?: number,
    attachmentKey?: string,
  ) => {
    if (onOpenPaper) {
      onOpenPaper({ itemKey, attachmentKey, libraryID });
    } else {
      onJumpToCitation(makePaperJump(itemKey, title, libraryID, attachmentKey));
    }
  };

  const sourceBadge = (src?: PreprintUpgradeItemResult["matchSource"]): string => {
    if (src === "crossref") return "Crossref";
    if (src === "openalex") return "OpenAlex";
    if (src === "semantic_scholar") return "Semantic Scholar";
    if (src === "arxiv") return "arXiv";
    return "";
  };

  return (
    <section class="prism-lh-card is-preprint" aria-label={t("hygiene.preprintCardTitle")}>
      {/* Header */}
      <div class="prism-lh-header">
        <div class="prism-lh-header-top">
          <div class="prism-lh-title-group">
            <span class="prism-lh-icon-badge is-preprint" aria-hidden="true">
              <ArrowUpCircleIcon size={14} />
            </span>
            <div class="prism-lh-title-copy">
              <strong class="prism-lh-title">{payload.title}</strong>
              <div class="prism-lh-meta-row">
                <span class="prism-lh-meta-pill">
                  {t("hygiene.scannedCount", { count: payload.scannedCount })}
                </span>
                <span class="prism-lh-meta-pill is-zero-llm">{t("hygiene.zeroLlmBadge")}</span>
                {(payload.excludedProtectedCount > 0 || payload.excludedDraftCount > 0) && (
                  <span
                    class="prism-lh-meta-pill is-privacy"
                    title={t("hygiene.privacyExcludedTooltip")}
                  >
                    <ShieldCheckIcon size={10} />
                    <span>
                      {t("hygiene.excludedSafeBadge", {
                        count: payload.excludedProtectedCount + payload.excludedDraftCount,
                      })}
                    </span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 3-Column Clickable KPI Scoreboard */}
        <div class="prism-lh-kpi-grid" role="group" aria-label={t("hygiene.preprintKpiAria")}>
          <button
            type="button"
            aria-pressed={activeTab === "upgrades"}
            class={`prism-lh-kpi is-green ${activeTab === "upgrades" ? "is-selected" : ""}`}
            onClick={() => setActiveTab((p) => (p === "upgrades" ? "all" : "upgrades"))}
          >
            <span class="prism-lh-kpi-num">{payload.upgradeFoundCount}</span>
            <span class="prism-lh-kpi-label">
              <span class="prism-lh-kpi-dot" aria-hidden="true" />
              <span>{t("hygiene.kpiUpgradesFound")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "duplicates"}
            class={`prism-lh-kpi is-amber ${activeTab === "duplicates" ? "is-selected" : ""}`}
            onClick={() => setActiveTab((p) => (p === "duplicates" ? "all" : "duplicates"))}
          >
            <span class="prism-lh-kpi-num">{payload.duplicateCount}</span>
            <span class="prism-lh-kpi-label">
              <span class="prism-lh-kpi-dot" aria-hidden="true" />
              <span>{t("hygiene.kpiDuplicates")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "preprints"}
            class={`prism-lh-kpi is-sky ${activeTab === "preprints" ? "is-selected" : ""}`}
            onClick={() => setActiveTab((p) => (p === "preprints" ? "all" : "preprints"))}
          >
            <span class="prism-lh-kpi-num">{payload.stillPreprintCount}</span>
            <span class="prism-lh-kpi-label">
              <span class="prism-lh-kpi-dot" aria-hidden="true" />
              <span>{t("hygiene.kpiStillPreprint")}</span>
            </span>
          </button>
        </div>

        {/* Segmented Filter Tabs */}
        <div class="prism-lh-tabs" role="tablist">
          {(
            [
              { key: "upgrades", label: t("hygiene.tabUpgrades"), count: payload.upgradeFoundCount },
              { key: "duplicates", label: t("hygiene.tabDuplicates"), count: payload.duplicateCount },
              { key: "preprints", label: t("hygiene.tabPreprints"), count: payload.stillPreprintCount },
              { key: "all", label: t("hygiene.tabAll"), count: payload.scannedCount },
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
      </div>

      {/* All Clean Celebration Banner */}
      {payload.scannedCount > 0 &&
        payload.upgradeFoundCount === 0 &&
        payload.duplicateCount === 0 && (
          <div class="prism-lh-clean-banner">
            <CheckIcon size={12} />
            <span>{t("hygiene.allCleanBanner")}</span>
          </div>
        )}

      {/* Item List */}
      <div class="prism-lh-list">
        {visibleItems.length === 0 ? (
          <div class="prism-lh-empty">{t("hygiene.preprintEmptyFilter")}</div>
        ) : (
          visibleItems.map((it) => {
            const isActionable =
              (it.status === "upgrade_found" || it.status === "duplicate_published") &&
              Boolean(it.proposedFields && Object.keys(it.proposedFields).length > 0);
            const isChecked = Boolean(selectedKeys[it.itemKey]);
            const isExpanded = Boolean(expandedDiffs[it.itemKey]);

            return (
              <article key={it.itemKey} class={`prism-lh-item is-${it.status}`}>
                <div class="prism-lh-item-top">
                  {isActionable && (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      aria-label={it.title}
                      class={`prism-lh-check ${isChecked ? "is-checked" : ""}`}
                      onClick={() => toggleSelect(it.itemKey)}
                    >
                      {isChecked && <CheckIcon size={9} />}
                    </button>
                  )}

                  <div class="prism-lh-item-main">
                    <div class="prism-lh-item-head">
                      <button
                        type="button"
                        class="prism-lh-paper-link"
                        title={t("hygiene.openInZoteroTooltip")}
                        onClick={() =>
                          openItemInZotero(it.itemKey, it.title, it.libraryID, it.attachmentKey)
                        }
                      >
                        {it.title}
                      </button>
                      {it.authorsYear && <span class="prism-lh-authors">{it.authorsYear}</span>}
                    </div>

                    {/* Venue Upgrade Diff Ribbon */}
                    {(it.status === "upgrade_found" || it.status === "duplicate_published") && (
                      <div class="prism-lh-diff-ribbon">
                        <span class="prism-lh-before-pill">
                          {it.preprintBadge || it.currentItemType}
                          {it.preprintYear ? ` (${it.preprintYear})` : ""}
                        </span>
                        <span class="prism-lh-arrow" aria-hidden="true">
                          →
                        </span>
                        <span class="prism-lh-after-pill">
                          <strong>{it.matchedVenue}</strong>
                          {it.matchedYear ? ` ${it.matchedYear}` : ""}
                          {it.matchedDoi ? ` · DOI ${it.matchedDoi}` : ""}
                        </span>
                      </div>
                    )}

                    {/* Meta Chips for Matched Items */}
                    {(it.status === "upgrade_found" || it.status === "duplicate_published") && (
                      <div class="prism-lh-item-meta">
                        {it.matchSource && (
                          <span class="prism-lh-micro-pill">
                            {sourceBadge(it.matchSource)}
                            {typeof it.titleSimilarity === "number"
                              ? ` · ${Math.round(it.titleSimilarity * 100)}%`
                              : ""}
                          </span>
                        )}
                        {it.oaPdfUrl && (
                          <button
                            type="button"
                            class="prism-lh-oa-btn"
                            onClick={() => onOpenUrl(it.oaPdfUrl!)}
                          >
                            <ExternalWindowIcon size={10} />
                            <span>{t("hygiene.oaCameraReadyBtn")}</span>
                          </button>
                        )}
                        {it.fieldDiffs.length > 0 && (
                          <button
                            type="button"
                            class="prism-lh-diff-toggle"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedDiffs((prev) => ({
                                ...prev,
                                [it.itemKey]: !prev[it.itemKey],
                              }))
                            }
                          >
                            {isExpanded
                              ? t("hygiene.hideFieldDiffs")
                              : t("hygiene.showFieldDiffs", { count: it.fieldDiffs.length })}
                          </button>
                        )}
                      </div>
                    )}

                    {/* Status Note for Non-Upgrade Items */}
                    {it.status === "still_preprint" && (
                      <div class="prism-lh-status-note">
                        <span class="prism-lh-before-pill">
                          {it.preprintBadge || it.currentItemType}
                        </span>
                        <span>{t("hygiene.stillPreprintNote")}</span>
                      </div>
                    )}
                    {it.status === "already_published" && (
                      <div class="prism-lh-status-note">
                        <span class="prism-lh-micro-pill">{t("hygiene.alreadyPublishedBadge")}</span>
                        <span>{it.exclusionReason}</span>
                      </div>
                    )}
                    {(it.status === "excluded_protected" ||
                      it.status === "excluded_unpublished_draft") && (
                      <div class="prism-lh-status-note is-shield">
                        <ShieldCheckIcon size={11} />
                        <span>{it.exclusionReason}</span>
                      </div>
                    )}

                    {/* Duplicate Published Item Warning Banner */}
                    {it.duplicatePublishedItem && (
                      <div class="prism-lh-dup-box" role="note">
                        <div class="prism-lh-dup-head">
                          <AlertTriangleIcon size={12} />
                          <strong>{t("hygiene.duplicateWarningTitle")}</strong>
                        </div>
                        <div class="prism-lh-dup-desc">
                          {t("hygiene.duplicateWarningDesc", {
                            venue: it.duplicatePublishedItem.venue || "Published",
                            attachments: it.duplicatePublishedItem.attachmentCount,
                            annotations: it.duplicatePublishedItem.annotationCount,
                          })}
                        </div>
                        <button
                          type="button"
                          class="prism-btn-mini prism-btn-inline-icon"
                          onClick={() =>
                            openItemInZotero(
                              it.duplicatePublishedItem!.itemKey,
                              it.duplicatePublishedItem!.title,
                              it.duplicatePublishedItem!.libraryID,
                            )
                          }
                        >
                          <BookIcon size={10} />
                          <span>{t("hygiene.openExistingPublishedBtn")}</span>
                        </button>
                      </div>
                    )}

                    {/* Expandable Field-by-Field Diff Table */}
                    {isExpanded && it.fieldDiffs.length > 0 && (
                      <div class="prism-lh-diff-table">
                        {it.fieldDiffs.map((d) => (
                          <div key={d.field} class="prism-lh-diff-row">
                            <span class="prism-lh-diff-field">{d.label}</span>
                            <span class="prism-lh-diff-before">{d.before}</span>
                            <span class="prism-lh-arrow" aria-hidden="true">
                              →
                            </span>
                            <span class="prism-lh-diff-after">{d.after}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Privacy Exclusion Notice */}
      {(payload.excludedProtectedCount > 0 || payload.excludedDraftCount > 0) && (
        <div class="prism-lh-privacy-banner">
          <ShieldCheckIcon size={12} />
          <span>
            {t("hygiene.privacySummaryBanner", {
              protected: payload.excludedProtectedCount,
              drafts: payload.excludedDraftCount,
            })}
          </span>
        </div>
      )}

      {proposeError && <div class="prism-lh-error">{proposeError}</div>}

      {/* Action Footer */}
      <div class="prism-lh-footer">
        <div class="prism-lh-footer-left">
          {hasStagedProposal ? (
            <span class="prism-lh-staged-pill">
              <CheckIcon size={10} />
              <span>{t("hygiene.approvalStagedPill")}</span>
            </span>
          ) : (
            actionableItems.length > 0 &&
            onProposeUpgrades && (
              <>
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
                  disabled={proposing || selectedPayloadItems.length === 0}
                  onClick={handlePropose}
                >
                  <ArrowUpCircleIcon size={11} />
                  <span>
                    {proposing
                      ? t("hygiene.preparingApproval")
                      : t("hygiene.applyUpgradesBtn", { count: selectedPayloadItems.length })}
                  </span>
                </button>
                <button type="button" class="prism-btn-mini" onClick={toggleSelectAllClean}>
                  {selectedPayloadItems.length > 0
                    ? t("hygiene.clearSelection")
                    : t("hygiene.selectCleanUpgrades")}
                </button>
              </>
            )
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
