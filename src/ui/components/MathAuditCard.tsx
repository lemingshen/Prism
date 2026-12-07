/**
 * Interactive Quantitative Math & Table Audit Card (Epic 27: FR-27.1).
 *
 * Pure Preact JSX (100% Gecko `nsTreeSanitizer` safe — zero interactive elements inside `innerHTML`):
 * - Executive health header + clickable 3-metric KPI scoreboard (`Discrepancies`, `Warnings`, `Verified`)
 * - Side-by-side `Reported → Computed` comparison strip, arithmetic formulas, and verified `[p. N]` PDF jump badges
 * - Smart compact toggle for long passed lists so narrow Zotero sidebars remain scannable
 * - Collapsible verification Python script + sandbox stdout/stderr drawer, `.md`/`.py` exports, and Toy Lab handoff
 */

import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import type {
  CitationAnchor,
  MathAuditCheckItem,
  MathAuditCheckStatus,
  MathTableAuditExportFormat,
  MathTableAuditReport,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BookmarkIcon,
  CalculatorAuditIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  FlaskNotebookIcon,
  GitBranchIcon,
  ShieldCheckIcon,
} from "./Icons";

export interface MathAuditCardProps {
  report: MathTableAuditReport;
  onJumpToCitation?: (citation: CitationAnchor) => void;
  onCopyText: (text: string) => void;
  onExportReport?: (report: MathTableAuditReport, format: MathTableAuditExportFormat) => void;
  onLaunchToyRepro?: (report: MathTableAuditReport) => void;
  onLaunchCodeBridge?: (report: MathTableAuditReport) => void;
  onSaveToMemory?: (report: MathTableAuditReport) => void;
}

type AuditFilter = "all" | MathAuditCheckStatus;

export function MathAuditCard({
  report,
  onJumpToCitation,
  onCopyText,
  onExportReport,
  onLaunchToyRepro,
  onLaunchCodeBridge,
  onSaveToMemory,
}: MathAuditCardProps): JSX.Element {
  const { t } = useI18n();
  const [filter, setFilter] = useState<AuditFilter>("all");
  const [compactPassed, setCompactPassed] = useState<boolean>(
    report.checks.length > 5 && report.passCount > 3 && report.discrepancyCount > 0,
  );
  const [showScript, setShowScript] = useState(false);
  const [showSandboxOutput, setShowSandboxOutput] = useState(
    Boolean(report.sandboxStdout && report.discrepancyCount > 0),
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const visibleChecks = useMemo(() => {
    if (filter === "all") return report.checks;
    return report.checks.filter((c) => c.status === filter);
  }, [report.checks, filter]);

  const verifiedAnchorStats = useMemo(() => {
    const withPage = report.checks.filter((c) => Boolean(c.pageNumber)).length;
    const verified = report.checks.filter((c) => c.verified).length;
    return { verified, withPage };
  }, [report.checks]);

  const healthClass =
    report.discrepancyCount > 0
      ? "is-health-flagged"
      : report.warningCount > 0
        ? "is-health-warn"
        : "is-health-clean";

  const flashCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1700);
  };

  const toggleFilter = (target: MathAuditCheckStatus) => {
    setFilter((curr) => (curr === target ? "all" : target));
  };

  const handleJump = (chk: MathAuditCheckItem) => {
    if (!onJumpToCitation) return;
    if (chk.citation) {
      onJumpToCitation(chk.citation);
      return;
    }
    if (chk.pageNumber && report.itemKey) {
      onJumpToCitation({
        id: `p${chk.pageNumber}`,
        itemKey: report.itemKey,
        attachmentKey: report.attachmentKey,
        paperTitle: report.paperTitle,
        authorYear: report.authorsYear,
        pageNumber: chk.pageNumber,
        pageIndex: Math.max(0, chk.pageNumber - 1),
        quoteSnippet: chk.quoteSnippet ?? "",
      });
    }
  };

  const canJump = Boolean(onJumpToCitation && report.itemKey);

  const statusLabel = (status: MathAuditCheckStatus): string => {
    if (status === "discrepancy") return t("mathAudit.statusDiscrepancy");
    if (status === "warning") return t("mathAudit.statusWarning");
    return t("mathAudit.statusVerified");
  };

  const sourceLabel = (src: MathAuditCheckItem["verificationSource"]): string => {
    if (src === "sandbox") return t("mathAudit.sourceSandbox");
    if (src === "deterministic") return t("mathAudit.sourceDeterministic");
    return t("mathAudit.sourceLlm");
  };

  return (
    <div class={`prism-audit-card ${healthClass}`} data-audit-id={report.id}>
      {/* Executive Header */}
      <div class="prism-audit-head">
        <div class="prism-audit-head-main">
          <span class={`prism-audit-icon-badge ${healthClass}`} aria-hidden="true">
            <CalculatorAuditIcon size={15} />
          </span>
          <div class="prism-audit-title-wrap">
            <div class="prism-audit-title">{report.title}</div>
            <div class="prism-audit-meta">
              <span class="prism-audit-paper-title" title={report.paperTitle}>
                {report.paperTitle}
              </span>
              {report.authorsYear && (
                <>
                  <span>·</span>
                  <span>{report.authorsYear}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div class="prism-audit-head-badges">
          {report.sandboxExecuted ? (
            <span
              class="prism-audit-mode-pill is-sandbox"
              title={t("mathAudit.sandboxVerifiedTooltip")}
            >
              <ShieldCheckIcon size={11} />
              <span>{t("mathAudit.modeSandbox")}</span>
            </span>
          ) : report.privacyLocalOnly ? (
            <span
              class="prism-audit-mode-pill is-privacy"
              title={t("mathAudit.privacyLocalTooltip")}
            >
              <ShieldCheckIcon size={11} />
              <span>{t("mathAudit.modePrivacyLocal")}</span>
            </span>
          ) : (
            <span
              class="prism-audit-mode-pill is-local"
              title={t("mathAudit.localVerifierTooltip")}
            >
              <CodeIcon size={11} />
              <span>{t("mathAudit.modeLocalVerifier")}</span>
            </span>
          )}
        </div>
      </div>

      {/* Summary */}
      {report.summary && <p class="prism-audit-summary">{report.summary}</p>}

      {/* Interactive 3-Column KPI Scoreboard (click any card to filter) */}
      <div class="prism-audit-kpi-strip" role="tablist" aria-label={t("mathAudit.filterAria")}>
        <button
          type="button"
          role="tab"
          aria-selected={filter === "discrepancy"}
          class={`prism-audit-kpi-tile is-discrepancy ${filter === "discrepancy" ? "is-active" : ""} ${
            report.discrepancyCount === 0 ? "is-zero" : ""
          }`}
          onClick={() => toggleFilter("discrepancy")}
        >
          <span class="prism-audit-kpi-num">{report.discrepancyCount}</span>
          <span class="prism-audit-kpi-label">{t("mathAudit.tabDiscrepancies")}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={filter === "warning"}
          class={`prism-audit-kpi-tile is-warning ${filter === "warning" ? "is-active" : ""} ${
            report.warningCount === 0 ? "is-zero" : ""
          }`}
          onClick={() => toggleFilter("warning")}
        >
          <span class="prism-audit-kpi-num">{report.warningCount}</span>
          <span class="prism-audit-kpi-label">{t("mathAudit.tabWarnings")}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={filter === "pass"}
          class={`prism-audit-kpi-tile is-pass ${filter === "pass" ? "is-active" : ""}`}
          onClick={() => toggleFilter("pass")}
        >
          <span class="prism-audit-kpi-num">{report.passCount}</span>
          <span class="prism-audit-kpi-label">{t("mathAudit.tabVerified")}</span>
        </button>
      </div>

      {/* Filter reset & compact-passed bar */}
      {(filter !== "all" || (report.passCount > 2 && report.checks.length > 4)) && (
        <div class="prism-audit-subbar">
          {filter !== "all" ? (
            <button
              type="button"
              class="prism-audit-link-btn"
              onClick={() => setFilter("all")}
            >
              {t("mathAudit.tabAll")} ({report.checks.length})
            </button>
          ) : (
            <span class="prism-audit-subbar-count">
              {t("mathAudit.tabAll")} · {report.checks.length}
            </span>
          )}
          {filter === "all" && report.passCount > 2 && (
            <button
              type="button"
              class="prism-audit-link-btn"
              onClick={() => setCompactPassed((v) => !v)}
            >
              {compactPassed ? t("mathAudit.expandAll") : t("mathAudit.compactPassed")}
            </button>
          )}
        </div>
      )}

      {/* Audit Check Rows */}
      <div class="prism-audit-list">
        {visibleChecks.length === 0 ? (
          <div class="prism-audit-empty">{t("mathAudit.emptyTabNotice")}</div>
        ) : (
          visibleChecks.map((chk) => {
            const statusCls =
              chk.status === "discrepancy"
                ? "is-discrepancy"
                : chk.status === "warning"
                  ? "is-warning"
                  : "is-pass";
            const isCompactRow = filter === "all" && compactPassed && chk.status === "pass";

            return (
              <article
                key={chk.id}
                class={`prism-audit-item ${statusCls} ${isCompactRow ? "is-compact" : ""}`}
              >
                <div class="prism-audit-item-top">
                  <div class="prism-audit-item-badges">
                    <span class={`prism-audit-status-pill ${statusCls}`}>
                      {statusLabel(chk.status)}
                    </span>
                    {chk.tableLabel && (
                      <span class="prism-audit-table-pill">{chk.tableLabel}</span>
                    )}
                    <span class="prism-audit-src-pill">{sourceLabel(chk.verificationSource)}</span>
                  </div>

                  {chk.pageNumber && (
                    <button
                      type="button"
                      class={`prism-audit-page-btn ${chk.verified ? "is-verified" : ""}`}
                      disabled={!canJump}
                      title={
                        chk.quoteSnippet
                          ? `p. ${chk.pageNumber}: "${chk.quoteSnippet}"`
                          : t("mathAudit.jumpToPage", { page: chk.pageNumber })
                      }
                      onClick={() => handleJump(chk)}
                    >
                      {chk.verified ? <ShieldCheckIcon size={10} /> : <FileTextIcon size={10} />}
                      <span>[p. {chk.pageNumber}]</span>
                    </button>
                  )}
                </div>

                <div class="prism-audit-item-title">{chk.title}</div>

                {(chk.reportedValue || chk.expectedValue) && (() => {
                  const isStackedCompare =
                    (chk.reportedValue?.length ?? 0) > 26 ||
                    (chk.expectedValue?.length ?? 0) > 26;
                  return (
                    <div
                      class={`prism-audit-compare-row ${isStackedCompare ? "is-stacked" : ""}`}
                    >
                      {chk.reportedValue && (
                        <div class={`prism-audit-kv ${isStackedCompare ? "is-block" : ""}`}>
                          <span class="prism-audit-kv-label">{t("mathAudit.reportedLabel")}</span>
                          <code class="prism-audit-kv-val">{chk.reportedValue}</code>
                        </div>
                      )}
                      {!isStackedCompare && chk.reportedValue && chk.expectedValue && (
                        <span class={`prism-audit-compare-arrow ${statusCls}`} aria-hidden="true">
                          →
                        </span>
                      )}
                      {chk.expectedValue && (
                        <div
                          class={`prism-audit-kv ${statusCls} ${isStackedCompare ? "is-block" : ""}`}
                        >
                          <span class="prism-audit-kv-label">{t("mathAudit.expectedLabel")}</span>
                          <code class="prism-audit-kv-val">{chk.expectedValue}</code>
                        </div>
                      )}
                      {!isCompactRow && chk.deltaSummary && (
                        <span class={`prism-audit-delta-note ${statusCls}`}>
                          {chk.deltaSummary}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {!isCompactRow && (
                  <>
                    <p class="prism-audit-item-desc">{chk.explanation}</p>

                    {chk.formula && (
                      <div class="prism-audit-formula">
                        <code>{chk.formula}</code>
                      </div>
                    )}

                    {chk.quoteSnippet && (
                      <blockquote class="prism-audit-quote">“{chk.quoteSnippet}”</blockquote>
                    )}
                  </>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Collapsible Sandbox Output */}
      {(report.sandboxStdout || report.sandboxStderr) && (
        <div class="prism-audit-drawer">
          <button
            type="button"
            class="prism-audit-drawer-toggle"
            aria-expanded={showSandboxOutput}
            onClick={() => setShowSandboxOutput((v) => !v)}
          >
            {showSandboxOutput ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            <span>
              {t("mathAudit.sandboxOutputTitle", {
                exitCode: report.sandboxExitCode ?? 0,
              })}
            </span>
          </button>
          {showSandboxOutput && (
            <pre class="prism-audit-code-pre">
              {[report.sandboxStdout, report.sandboxStderr].filter(Boolean).join("\n---\n")}
            </pre>
          )}
        </div>
      )}

      {/* Collapsible Verification Script */}
      {report.verificationScript && (
        <div class="prism-audit-drawer">
          <div class="prism-audit-drawer-head">
            <button
              type="button"
              class="prism-audit-drawer-toggle"
              aria-expanded={showScript}
              onClick={() => setShowScript((v) => !v)}
            >
              {showScript ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
              <CodeIcon size={12} />
              <span>{t("mathAudit.verificationScriptTitle")}</span>
            </button>
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() => {
                onCopyText(report.verificationScript);
                flashCopied("py");
              }}
            >
              {copiedKey === "py" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
              <span>{copiedKey === "py" ? t("common.copied") : t("mathAudit.copyPython")}</span>
            </button>
          </div>
          {showScript && <pre class="prism-audit-code-pre">{report.verificationScript}</pre>}
        </div>
      )}

      {/* Footer Actions & Grounding Telemetry */}
      <div class="prism-audit-footer">
        <div class="prism-audit-footer-actions">
          {onExportReport && (
            <>
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onExportReport(report, "markdown")}
              >
                <DownloadIcon size={11} />
                <span>{t("mathAudit.exportMarkdown")}</span>
              </button>
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onExportReport(report, "python")}
              >
                <DownloadIcon size={11} />
                <span>{t("mathAudit.exportPython")}</span>
              </button>
            </>
          )}
          {verifiedAnchorStats.verified > 0 && (
            <span class="prism-audit-grounding-note">
              <ShieldCheckIcon size={11} />
              <span>
                {t("mathAudit.verifiedAnchors", {
                  verified: verifiedAnchorStats.verified,
                  total: Math.max(verifiedAnchorStats.verified, verifiedAnchorStats.withPage),
                })}
              </span>
            </span>
          )}
        </div>

        <div class="prism-audit-footer-actions">
          {onSaveToMemory && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() => onSaveToMemory(report)}
            >
              <BookmarkIcon size={11} />
              <span>{t("memory.saveToMemoryBtn")}</span>
            </button>
          )}
          {onLaunchCodeBridge && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              title={t("codeBridge.fromAuditTooltip")}
              onClick={() => onLaunchCodeBridge(report)}
            >
              <GitBranchIcon size={12} />
              <span>{t("codeBridge.fromAuditBtn")}</span>
            </button>
          )}
          {onLaunchToyRepro && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon prism-audit-handoff-btn"
              onClick={() => onLaunchToyRepro(report)}
            >
              <FlaskNotebookIcon size={12} />
              <span>{t("mathAudit.launchToyRepro")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
