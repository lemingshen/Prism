import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type {
  CitationAnchor,
  DeepResearchExportFormat,
  DeepResearchExternalPaperCandidate,
  DeepResearchReport,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BookIcon,
  CanvasIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  DeepResearchIcon,
  DownloadIcon,
  ExternalWindowIcon,
  FileTextIcon,
  GlobeIcon,
  NoteIcon,
  ShieldCheckIcon,
} from "./Icons";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { PrismSelect, type PrismSelectOption } from "./PrismSelect";

export interface DeepResearchCardProps {
  report: DeepResearchReport;
  citations?: CitationAnchor[];
  importPending?: boolean;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopy: (text: string) => void;
  onOpenImage?: (
    src: string,
    alt: string,
    meta?: {
      model?: string;
      provider?: string;
      rawSvg?: string;
      kind?: "svg" | "diagram" | "image";
      sourceElement?: HTMLElement | null;
    },
  ) => void;
  onDownloadImage?: (src: string, alt: string) => void;
  onSaveImageToNote?: (src: string, alt: string) => void;
  onProposeBatchImport: (papers: DeepResearchExternalPaperCandidate[]) => void;
  onExportReport: (
    report: DeepResearchReport,
    citations: CitationAnchor[] | undefined,
    format: DeepResearchExportFormat,
  ) => void;
  onSendToCanvas: (itemKeys: string[], title: string, libraryID?: number) => void;
}

type ActiveTab = "report" | "ledger" | "discovered";
type LedgerOriginFilter = "all" | "zotero_pdf" | "web_paper";

export function DeepResearchCard({
  report,
  citations,
  importPending = false,
  onJumpToCitation,
  onOpenUrl,
  onCopy,
  onOpenImage,
  onDownloadImage,
  onSaveImageToNote,
  onProposeBatchImport,
  onExportReport,
  onSendToCanvas,
}: DeepResearchCardProps): JSX.Element {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<ActiveTab>("report");
  const [originFilter, setOriginFilter] = useState<LedgerOriginFilter>("all");
  const [sqFilter, setSqFilter] = useState<string>("all");
  const [traceExpanded, setTraceExpanded] = useState(false);

  const newExternalPapers = useMemo(
    () => report.discoveredExternalPapers.filter((p) => !p.alreadyInZotero),
    [report.discoveredExternalPapers],
  );
  const ownedExternalPapers = useMemo(
    () => report.discoveredExternalPapers.filter((p) => p.alreadyInZotero),
    [report.discoveredExternalPapers],
  );

  // Fallback to verified Zotero citations stored on the Evidence Ledger if `node.citations` is empty
  const effectiveCitations = useMemo(() => {
    if (citations && citations.length > 0) return citations;
    return report.evidenceLedger
      .map((e) => e.citation)
      .filter((c): c is CitationAnchor => Boolean(c));
  }, [citations, report.evidenceLedger]);

  // Default-select up to 10 newly discovered external papers for 1-click batch import
  const [selectedExternalIds, setSelectedExternalIds] = useState<string[]>(() =>
    newExternalPapers.slice(0, 10).map((p) => p.id),
  );

  // Reset UI selection & filters cleanly when switching to a regenerated sibling report
  useEffect(() => {
    setActiveTab("report");
    setOriginFilter("all");
    setSqFilter("all");
    setTraceExpanded(false);
    setSelectedExternalIds(
      report.discoveredExternalPapers
        .filter((p) => !p.alreadyInZotero)
        .slice(0, 10)
        .map((p) => p.id),
    );
  }, [report.id, report.discoveredExternalPapers]);

  const keyZoteroItemKeys = useMemo(
    () =>
      Array.from(
        new Set(
          report.evidenceLedger
            .filter((e) => e.origin === "zotero_pdf" && e.itemKey)
            .map((e) => e.itemKey!),
        ),
      ),
    [report.evidenceLedger],
  );

  const sqFilterOptions = useMemo<PrismSelectOption[]>(() => {
    const opts: PrismSelectOption[] = [
      { value: "all", label: t("deepResearch.filterAllSubQuestions") },
    ];
    report.subQuestions.forEach((sq, idx) => {
      opts.push({
        value: sq.id,
        label: `${idx + 1}. ${sq.question.slice(0, 68)}${sq.question.length > 68 ? "…" : ""}`,
        badge: String(sq.evidenceCount),
      });
    });
    return opts;
  }, [report.subQuestions, t]);

  const filteredLedger = useMemo(() => {
    return report.evidenceLedger.filter((ev) => {
      if (originFilter !== "all" && ev.origin !== originFilter) return false;
      if (sqFilter !== "all" && !ev.subQuestionIds.includes(sqFilter)) return false;
      return true;
    });
  }, [report.evidenceLedger, originFilter, sqFilter]);

  const toggleExternalSelection = useCallback((id: string) => {
    setSelectedExternalIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 10) return prev;
      return [...prev, id];
    });
  }, []);

  const handleToggleAllNew = useCallback(() => {
    const capIds = newExternalPapers.slice(0, 10).map((p) => p.id);
    setSelectedExternalIds((prev) => (prev.length === capIds.length ? [] : capIds));
  }, [newExternalPapers]);

  const handleTriggerBatchImport = useCallback(() => {
    const chosen = newExternalPapers.filter((p) => selectedExternalIds.includes(p.id)).slice(0, 10);
    if (chosen.length === 0) return;
    onProposeBatchImport(chosen);
  }, [newExternalPapers, selectedExternalIds, onProposeBatchImport]);

  const formatLabel =
    report.format === "comparison"
      ? t("deepResearch.formatComparison")
      : report.format === "grant_brief"
        ? t("deepResearch.formatGrantBrief")
        : t("deepResearch.formatSurvey");

  const isPrivate = report.effectiveScope === "library_only";

  return (
    <div
      class={`prism-dr-card ${report.status === "partial_cancelled" ? "is-partial" : "is-complete"}`}
    >
      {/* Header */}
      <div class="prism-dr-head">
        <div class="prism-dr-head-main">
          <span class={`prism-dr-icon-badge ${isPrivate ? "is-private" : ""}`}>
            <DeepResearchIcon size={15} />
          </span>
          <div class="prism-dr-title-wrap">
            <div class="prism-dr-title">{report.title}</div>
            <div class="prism-dr-meta-row">
              <span class="prism-dr-pill is-format">{formatLabel}</span>
              <span class={`prism-dr-pill ${isPrivate ? "is-private" : "is-hybrid"}`}>
                {isPrivate ? <ShieldCheckIcon size={11} /> : <GlobeIcon size={11} />}
                <span>
                  {isPrivate
                    ? report.collectionNames.length > 0
                      ? `${report.collectionNames.slice(0, 2).join(", ")} · ${t("deepResearch.scopeBadgePrivate")}`
                      : t("deepResearch.scopeBadgePrivate")
                    : report.collectionNames.length > 0
                      ? `${report.collectionNames.slice(0, 2).join(", ")} + Web`
                      : t("deepResearch.scopeBadgeHybrid")}
                </span>
              </span>
              {report.privacyLockedToLocal && (
                <span
                  class="prism-dr-pill is-locked"
                  title={(report.privacyReasons ?? []).join(" · ")}
                >
                  <ShieldCheckIcon size={11} />
                  <span>{t("deepResearch.privacyLockedBadge")}</span>
                </span>
              )}
              {report.status === "partial_cancelled" && (
                <span class="prism-dr-pill is-partial">{t("deepResearch.partialBadge")}</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Interactive 4-Tile KPI Strip */}
      <div class="prism-dr-kpi-strip">
        <button
          type="button"
          class={`prism-dr-kpi ${activeTab === "ledger" && originFilter === "zotero_pdf" ? "is-active" : ""}`}
          onClick={() => {
            setOriginFilter("zotero_pdf");
            setSqFilter("all");
            setActiveTab("ledger");
          }}
        >
          <span class="prism-dr-kpi-val">{report.zoteroPaperCount}</span>
          <span class="prism-dr-kpi-label">
            {t("deepResearch.kpiZoteroPapers")}
            {report.pdfsReadCount > 0 ? ` · ${report.pdfsReadCount} PDF` : ""}
          </span>
        </button>
        <button
          type="button"
          class={`prism-dr-kpi ${activeTab === "discovered" ? "is-active" : ""}`}
          onClick={() => setActiveTab("discovered")}
        >
          <span class="prism-dr-kpi-val">{report.webPaperCount}</span>
          <span class="prism-dr-kpi-label">
            {t("deepResearch.kpiWebPapers")}
            {newExternalPapers.length > 0
              ? ` · ${newExternalPapers.length} ${t("deepResearch.kpiNewTag")}`
              : ""}
          </span>
        </button>
        <button
          type="button"
          class={`prism-dr-kpi ${activeTab === "ledger" && originFilter === "all" ? "is-active" : ""}`}
          onClick={() => {
            setOriginFilter("all");
            setSqFilter("all");
            setActiveTab("ledger");
          }}
        >
          <span class="prism-dr-kpi-val">{report.evidenceLedger.length}</span>
          <span class="prism-dr-kpi-label">{t("deepResearch.kpiEvidence")}</span>
        </button>
        <button
          type="button"
          class={`prism-dr-kpi ${traceExpanded ? "is-active" : ""}`}
          onClick={() => setTraceExpanded((prev) => !prev)}
        >
          <span class="prism-dr-kpi-val">{report.subQuestions.length}</span>
          <span class="prism-dr-kpi-label">
            {t("deepResearch.kpiSubQuestions")}
            {report.followUpRoundRan ? " · +Gap" : ""}
          </span>
        </button>
      </div>

      {/* Navigation Tabs */}
      <div class="prism-dr-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "report"}
          class={`prism-dr-tab ${activeTab === "report" ? "is-active" : ""}`}
          onClick={() => setActiveTab("report")}
        >
          <FileTextIcon size={12} />
          <span>{t("deepResearch.tabReport")}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ledger"}
          class={`prism-dr-tab ${activeTab === "ledger" ? "is-active" : ""}`}
          onClick={() => setActiveTab("ledger")}
        >
          <BookIcon size={12} />
          <span>
            {t("deepResearch.tabLedger")} ({report.evidenceLedger.length})
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "discovered"}
          class={`prism-dr-tab ${activeTab === "discovered" ? "is-active" : ""}`}
          onClick={() => setActiveTab("discovered")}
        >
          <GlobeIcon size={12} />
          <span>
            {t("deepResearch.tabDiscovered")} ({report.discoveredExternalPapers.length})
          </span>
          {newExternalPapers.length > 0 && (
            <span class="prism-dr-tab-badge">{newExternalPapers.length}</span>
          )}
        </button>
      </div>

      {/* Tab 1: Full Grounded Report */}
      {activeTab === "report" && (
        <div class="prism-dr-report-body">
          <MarkdownRenderer
            content={report.reportMarkdown}
            citations={effectiveCitations}
            onJumpToCitation={onJumpToCitation}
            onOpenUrl={onOpenUrl}
            onCopy={onCopy}
            onOpenImage={onOpenImage}
            onDownloadImage={onDownloadImage}
            onSaveImageToNote={onSaveImageToNote}
          />
        </div>
      )}

      {/* Tab 2: Filterable Evidence Ledger */}
      {activeTab === "ledger" && (
        <div class="prism-dr-ledger-panel">
          {report.subQuestions.length > 0 && (
            <div class="prism-dr-sq-coverage-strip">
              {report.subQuestions.map((sq, idx) => {
                const isSelected = sqFilter === sq.id;
                return (
                  <button
                    key={sq.id}
                    type="button"
                    class={`prism-dr-sq-cov-chip is-${sq.status} ${isSelected ? "is-selected" : ""}`}
                    title={sq.question}
                    onClick={() => setSqFilter((prev) => (prev === sq.id ? "all" : sq.id))}
                  >
                    <span class="prism-dr-sq-cov-dot" />
                    <span class="prism-dr-sq-cov-label">Q{idx + 1}</span>
                    <span class="prism-dr-sq-cov-count">{sq.evidenceCount}</span>
                  </button>
                );
              })}
            </div>
          )}

          <div class="prism-dr-ledger-filters">
            <div class="prism-dr-filter-pills">
              {(
                [
                  { id: "all" as const, label: t("deepResearch.filterAll") },
                  { id: "zotero_pdf" as const, label: t("deepResearch.filterZotero") },
                  { id: "web_paper" as const, label: t("deepResearch.filterWeb") },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  class={`prism-dr-filter-pill ${originFilter === f.id ? "is-active" : ""}`}
                  onClick={() => setOriginFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {report.subQuestions.length > 0 && (
              <div class="prism-field prism-dr-sq-select-wrap">
                <PrismSelect
                  value={sqFilter}
                  options={sqFilterOptions}
                  size="sm"
                  ariaLabel={t("deepResearch.filterAllSubQuestions")}
                  onChange={setSqFilter}
                />
              </div>
            )}
          </div>

          {filteredLedger.length === 0 ? (
            <div class="prism-dr-empty">{t("deepResearch.ledgerEmpty")}</div>
          ) : (
            <div class="prism-dr-ledger-list">
              {filteredLedger.map((ev) => (
                <div key={ev.id} class={`prism-dr-ev-row is-${ev.origin}`}>
                  <div class="prism-dr-ev-head">
                    {ev.origin === "zotero_pdf" && ev.citation?.label && (
                      <span class="prism-dr-ev-cit-num">[{ev.citation.label}]</span>
                    )}
                    <span class={`prism-dr-origin-tag is-${ev.origin}`}>
                      {ev.origin === "zotero_pdf"
                        ? t("deepResearch.originZotero")
                        : ev.sourceEngine || t("deepResearch.originWeb")}
                    </span>
                    <span class="prism-dr-ev-title">{ev.title}</span>
                    {ev.origin === "zotero_pdf" && ev.citation && (
                      <button
                        type="button"
                        class="prism-dr-page-jump-btn"
                        title={t("deepResearch.jumpToPdfPage", { page: ev.pageNumber ?? 1 })}
                        onClick={() => onJumpToCitation(ev.citation!)}
                      >
                        p. {ev.pageNumber ?? 1}
                      </button>
                    )}
                    {ev.origin === "web_paper" && ev.url && (
                      <button
                        type="button"
                        class="prism-dr-ext-link-btn"
                        title={ev.url}
                        onClick={() => onOpenUrl(ev.url!)}
                      >
                        <ExternalWindowIcon size={11} />
                        <span>{t("deepResearch.openPaperLink")}</span>
                      </button>
                    )}
                  </div>
                  {(ev.authorsYear || ev.venue) && (
                    <div class="prism-dr-ev-meta">
                      {[ev.authorsYear, ev.venue].filter(Boolean).join(" · ")}
                    </div>
                  )}
                  {ev.quoteSnippet && (
                    <blockquote class="prism-dr-ev-quote">“{ev.quoteSnippet}”</blockquote>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Newly Discovered External Papers + 1-Click Batch Import */}
      {activeTab === "discovered" && (
        <div class="prism-dr-discovered-panel">
          {report.discoveredExternalPapers.length === 0 ? (
            <div class="prism-dr-empty">
              {isPrivate
                ? t("deepResearch.discoveredEmptyPrivate")
                : t("deepResearch.discoveredEmpty")}
            </div>
          ) : (
            <>
              {newExternalPapers.length > 0 && (
                <div class="prism-dr-batch-bar">
                  <button
                    type="button"
                    class="prism-btn-mini"
                    onClick={handleToggleAllNew}
                  >
                    {selectedExternalIds.length === Math.min(10, newExternalPapers.length)
                      ? t("deepResearch.deselectAllBtn")
                      : t("deepResearch.selectAllNewBtn")}
                  </button>
                  <button
                    type="button"
                    class="prism-btn-mini is-primary prism-btn-inline-icon"
                    disabled={selectedExternalIds.length === 0 || importPending}
                    onClick={handleTriggerBatchImport}
                  >
                    <DownloadIcon size={12} />
                    <span>
                      {importPending
                        ? t("deepResearch.proposingImportBtn")
                        : t("deepResearch.importSelectedBtn", {
                            count: selectedExternalIds.length,
                          })}
                    </span>
                  </button>
                </div>
              )}

              <div class="prism-dr-discovered-list">
                {newExternalPapers.map((paper) => {
                  const checked = selectedExternalIds.includes(paper.id);
                  return (
                    <div
                      key={paper.id}
                      class={`prism-dr-ext-card ${checked ? "is-checked" : ""}`}
                    >
                      <button
                        type="button"
                        class={`prism-dr-ext-check ${checked ? "is-checked" : ""}`}
                        aria-pressed={checked}
                        aria-label={paper.title}
                        onClick={() => toggleExternalSelection(paper.id)}
                      >
                        {checked ? <CheckIcon size={10} /> : null}
                      </button>
                      <div class="prism-dr-ext-body">
                        <div class="prism-dr-ext-title-row">
                          <span class="prism-dr-ext-title">{paper.title}</span>
                          {paper.sourceEngine && (
                            <span class="prism-dr-source-tag">{paper.sourceEngine}</span>
                          )}
                          {paper.openAccessPdfUrl && (
                            <span class="prism-dr-oa-tag">OA PDF</span>
                          )}
                        </div>
                        <div class="prism-dr-ext-meta">
                          {[
                            paper.authors.slice(0, 3).join(", "),
                            paper.year ? String(paper.year) : "",
                            paper.venue,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                        {paper.abstractText && (
                          <div class="prism-dr-ext-abs">{paper.abstractText.slice(0, 220)}</div>
                        )}
                        <div class="prism-dr-ext-links">
                          {paper.url && (
                            <button
                              type="button"
                              class="prism-dr-link-inline"
                              onClick={() => onOpenUrl(paper.url!)}
                            >
                              <ExternalWindowIcon size={11} />
                              <span>{t("deepResearch.openPaperLink")}</span>
                            </button>
                          )}
                          {paper.openAccessPdfUrl && (
                            <button
                              type="button"
                              class="prism-dr-link-inline"
                              onClick={() => onOpenUrl(paper.openAccessPdfUrl!)}
                            >
                              <FileTextIcon size={11} />
                              <span>PDF</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {ownedExternalPapers.map((paper) => (
                  <div key={paper.id} class="prism-dr-ext-card is-owned">
                    <span class="prism-dr-owned-badge">{t("deepResearch.alreadyInZoteroBadge")}</span>
                    <div class="prism-dr-ext-body">
                      <div class="prism-dr-ext-title">{paper.title}</div>
                      <div class="prism-dr-ext-meta">
                        {[paper.authors.slice(0, 3).join(", "), paper.year, paper.venue]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Footer Export & Canvas Handoff Bar */}
      <div class="prism-dr-footer">
        <div class="prism-dr-export-group">
          <button
            type="button"
            class="prism-dr-action-btn"
            onClick={() => onExportReport(report, effectiveCitations, "latex")}
          >
            <CopyIcon size={11} />
            <span>{t("deepResearch.exportLatex")}</span>
          </button>
          <button
            type="button"
            class="prism-dr-action-btn"
            onClick={() => onExportReport(report, effectiveCitations, "bibtex")}
          >
            <CopyIcon size={11} />
            <span>{t("deepResearch.exportBibtex")}</span>
          </button>
          <button
            type="button"
            class="prism-dr-action-btn"
            onClick={() => onExportReport(report, effectiveCitations, "obsidian")}
          >
            <CopyIcon size={11} />
            <span>{t("deepResearch.exportObsidian")}</span>
          </button>
          <button
            type="button"
            class="prism-dr-action-btn"
            onClick={() => onExportReport(report, effectiveCitations, "docx")}
          >
            <DownloadIcon size={11} />
            <span>.docx</span>
          </button>
          <button
            type="button"
            class="prism-dr-action-btn"
            onClick={() => onExportReport(report, effectiveCitations, "markdown")}
          >
            <DownloadIcon size={11} />
            <span>.md</span>
          </button>
          <button
            type="button"
            class="prism-dr-action-btn"
            onClick={() => onExportReport(report, effectiveCitations, "zotero_note")}
          >
            <NoteIcon size={11} />
            <span>{t("deepResearch.exportZoteroNote")}</span>
          </button>
        </div>

        <div class="prism-dr-footer-right">
          {keyZoteroItemKeys.length > 0 && (
            <button
              type="button"
              class="prism-dr-canvas-btn"
              onClick={() => onSendToCanvas(keyZoteroItemKeys, report.title, report.libraryID)}
            >
              <CanvasIcon size={12} />
              <span>{t("deepResearch.sendToCanvasBtn")}</span>
            </button>
          )}
          {report.trace.length > 0 && (
            <button
              type="button"
              class="prism-dr-trace-toggle"
              onClick={() => setTraceExpanded((prev) => !prev)}
            >
              <span>{t("deepResearch.traceToggle", { count: report.trace.length })}</span>
              {traceExpanded ? <ChevronUpIcon size={11} /> : <ChevronDownIcon size={11} />}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Autonomous Execution Trace */}
      {traceExpanded && report.trace.length > 0 && (
        <div class="prism-dr-trace-list">
          {report.trace.map((step) => (
            <div key={step.id} class={`prism-dr-trace-row is-${step.status}`}>
              <span class="prism-dr-trace-dot" />
              <div class="prism-dr-trace-body">
                <span class="prism-dr-trace-label">{step.label}</span>
                {step.detail && <span class="prism-dr-trace-detail">{step.detail}</span>}
              </div>
              {typeof step.count === "number" && (
                <span class="prism-dr-trace-count">{step.count}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
