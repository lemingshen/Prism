/**
 * Interactive Paper ↔ Code Repository Companion Card (Epic 34: FR-34.1–FR-34.3).
 *
 * Pure Preact JSX + offline `highlight.js` syntax highlighting (100% Gecko `nsTreeSanitizer` safe:
 * ZERO `<button>`, `<input>`, or `data-*` attributes inside `innerHTML`; every interactive control
 * is rendered as native Preact JSX).
 */

import hljs from "highlight.js/lib/common";
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  buildCodeBridgeFollowUpPrompt,
  buildCodeBridgeToyReproFocus,
  exportCodeBridgeToMarkdown,
  getCodeBridgeHostDisplayName,
  inferCodeLanguage,
} from "../../core/codeBridge";
import type {
  CitationAnchor,
  CodeBridgeEquationMapping,
  CodeBridgeExportFormat,
  CodeBridgeHyperparamItem,
  CodeBridgeHyperparamStatus,
  CodeBridgeRepoFile,
  CodeBridgeReport,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  ExternalWindowIcon,
  FileTextIcon,
  FlaskNotebookIcon,
  GitBranchIcon,
  MessageSquareIcon,
  RefreshIcon,
  SearchIcon,
  ShieldCheckIcon,
  StarIcon,
} from "./Icons";
import { MathFormula } from "./MarkdownRenderer";

export interface CodeBridgeCardProps {
  report: CodeBridgeReport;
  onJumpToCitation?: (citation: CitationAnchor) => void;
  onOpenExternalUrl?: (url: string) => void;
  onCopyText: (text: string) => void;
  onExportReport?: (report: CodeBridgeReport, format: CodeBridgeExportFormat) => void;
  onAskFollowUp?: (prompt: string) => void;
  onLaunchToyRepro?: (
    focusHint: string,
    seedEquationLatex?: string,
    target?: { itemKey?: string; libraryID?: number },
  ) => void;
  onRunAlternateRepo?: (
    repoUrl: string,
    forceRefresh?: boolean,
    target?: { itemKey?: string; libraryID?: number },
  ) => void;
}

type CodeBridgeTab = "mappings" | "audit" | "files" | "repro";
type HyperparamFilter = "all" | CodeBridgeHyperparamStatus;

function escapeHtmlBasic(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function highlightSingleLineOffline(line: string, language?: string): string {
  if (!line) return " ";
  try {
    if (language && hljs.getLanguage(language)) {
      return hljs.highlight(line, { language, ignoreIllegals: true }).value;
    }
    return escapeHtmlBasic(line);
  } catch {
    return escapeHtmlBasic(line);
  }
}

function formatCompactStars(stars: number): string {
  if (stars >= 10_000) return `${(stars / 1000).toFixed(0)}k`;
  if (stars >= 1_000) return `${(stars / 1000).toFixed(1)}k`;
  return String(stars);
}

interface HighlightedSnippetProps {
  code: string;
  language: string;
  startLine?: number;
  highlightRange?: { start: number; end: number } | null;
  maxHeightPx?: number;
}

function HighlightedSnippet({
  code,
  language,
  startLine = 1,
  highlightRange = null,
  maxHeightPx = 220,
}: HighlightedSnippetProps): JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null);
  const highlightedLines = useMemo(() => {
    return code.split("\n").map((line, idx) => ({
      lineNo: startLine + idx,
      html: highlightSingleLineOffline(line, language),
    }));
  }, [code, language, startLine]);

  // Smoothly scroll highlighted target line into view inside the code viewport
  useEffect(() => {
    if (!highlightRange || !wrapRef.current) return;
    const firstHighlighted = wrapRef.current.querySelector<HTMLElement>(
      ".prism-cb-code-line.is-highlighted",
    );
    if (firstHighlighted) {
      const wrap = wrapRef.current;
      const targetTop = Math.max(0, firstHighlighted.offsetTop - Math.floor(wrap.clientHeight / 3));
      wrap.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [highlightRange, code]);

  return (
    <div
      ref={wrapRef}
      class="prism-cb-code-wrap"
      style={{ maxHeight: `${maxHeightPx}px` }}
    >
      <div class="prism-cb-code-lines">
        {highlightedLines.map((row) => {
          const isHighlighted = Boolean(
            highlightRange &&
              row.lineNo >= highlightRange.start &&
              row.lineNo <= highlightRange.end,
          );
          return (
            <div
              key={row.lineNo}
              class={`prism-cb-code-line ${isHighlighted ? "is-highlighted" : ""}`}
            >
              <span class="prism-cb-line-no" aria-hidden="true">
                {row.lineNo}
              </span>
              <span class="prism-cb-line-code">
                <code
                  class="hljs"
                  // highlight.js outputs only <span class="hljs-*"> and text (zero interactive tags)
                  dangerouslySetInnerHTML={{ __html: row.html }}
                />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CodeBridgeCard({
  report,
  onJumpToCitation,
  onOpenExternalUrl,
  onCopyText,
  onExportReport,
  onAskFollowUp,
  onLaunchToyRepro,
  onRunAlternateRepo,
}: CodeBridgeCardProps): JSX.Element {
  const { t } = useI18n();
  const resolveDefaultTab = (r: CodeBridgeReport): CodeBridgeTab =>
    r.mappings.length > 0 ? "mappings" : r.hyperparams.length > 0 ? "audit" : "files";

  const [activeTab, setActiveTab] = useState<CodeBridgeTab>(() => resolveDefaultTab(report));
  const [hpFilter, setHpFilter] = useState<HyperparamFilter>("all");
  const [selectedFilePath, setSelectedFilePath] = useState<string>(report.files[0]?.path ?? "");
  const [highlightRange, setHighlightRange] = useState<{ start: number; end: number } | null>(null);
  const [fileQuery, setFileQuery] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Reset tab/file/filter state cleanly when switching regenerated < 1 / 2 > branches
  useEffect(() => {
    setActiveTab(resolveDefaultTab(report));
    setHpFilter("all");
    setSelectedFilePath(report.files[0]?.path ?? "");
    setHighlightRange(null);
    setFileQuery("");
  }, [report.id]);

  const flashCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1700);
  };

  const healthClass =
    report.discrepancyCount > 0
      ? "is-health-flagged"
      : report.undocumentedCount > 0
        ? "is-health-info"
        : "is-health-clean";

  const visibleHyperparams = useMemo(() => {
    if (hpFilter === "all") return report.hyperparams;
    return report.hyperparams.filter((h) => h.status === hpFilter);
  }, [report.hyperparams, hpFilter]);

  const filteredFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    if (!q) return report.files;
    return report.files.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        f.language.toLowerCase().includes(q),
    );
  }, [report.files, fileQuery]);

  const selectedFile: CodeBridgeRepoFile | undefined = useMemo(() => {
    return (
      report.files.find((f) => f.path === selectedFilePath) ??
      filteredFiles[0] ??
      report.files[0]
    );
  }, [report.files, filteredFiles, selectedFilePath]);

  const canJumpPdf = Boolean(onJumpToCitation && report.itemKey);
  const targetMeta = useMemo(
    () => ({ itemKey: report.itemKey, libraryID: report.libraryID }),
    [report.itemKey, report.libraryID],
  );

  const handleJumpPdf = (
    citation?: CitationAnchor,
    pageNumber?: number,
    quoteSnippet?: string,
  ) => {
    if (!onJumpToCitation) return;
    if (citation) {
      onJumpToCitation(citation);
      return;
    }
    if (pageNumber && report.itemKey) {
      onJumpToCitation({
        id: `p${pageNumber}`,
        itemKey: report.itemKey,
        attachmentKey: report.attachmentKey,
        paperTitle: report.paperTitle,
        authorYear: report.authorsYear,
        pageNumber,
        pageIndex: Math.max(0, pageNumber - 1),
        quoteSnippet: quoteSnippet ?? "",
      });
    }
  };

  const handleOpenUrl = (url?: string) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (onOpenExternalUrl) {
      onOpenExternalUrl(url);
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleKpiClick = (targetStatus: CodeBridgeHyperparamStatus) => {
    setActiveTab("audit");
    setHpFilter((curr) => (activeTab === "audit" && curr === targetStatus ? "all" : targetStatus));
  };

  const handleInspectFile = (filePath: string, startLine?: number, endLine?: number) => {
    if (report.files.some((f) => f.path === filePath)) {
      setSelectedFilePath(filePath);
      setFileQuery("");
      setHighlightRange(
        startLine ? { start: startLine, end: Math.max(startLine, endLine ?? startLine) } : null,
      );
      setActiveTab("files");
    }
  };

  const hpStatusLabel = (status: CodeBridgeHyperparamStatus): string => {
    if (status === "discrepancy") return t("codeBridge.statusDiscrepancy");
    if (status === "undocumented") return t("codeBridge.statusUndocumented");
    return t("codeBridge.statusMatch");
  };

  const reproVerdictLabel = (verdict: CodeBridgeReport["reproducibility"]["verdict"]): string => {
    if (verdict === "ready") return t("codeBridge.reproReady");
    if (verdict === "incomplete") return t("codeBridge.reproIncomplete");
    return t("codeBridge.reproPartial");
  };

  const formatLocLabel = (filePath: string, startLine?: number, endLine?: number): string => {
    if (!startLine) return filePath;
    if (endLine && endLine > startLine) return `${filePath}#L${startLine}-L${endLine}`;
    return `${filePath}#L${startLine}`;
  };

  return (
    <div class={`prism-cb-card ${healthClass}`} data-codebridge-id={report.id}>
      {/* Executive Repo Header */}
      <div class="prism-cb-head">
        <div class="prism-cb-head-main">
          <span class={`prism-cb-icon-badge ${healthClass}`} aria-hidden="true">
            <GitBranchIcon size={15} />
          </span>
          <div class="prism-cb-title-wrap">
            <div class="prism-cb-title">{report.title}</div>
            <div class="prism-cb-repo-row">
              {report.repo.localOnly ? (
                <span class="prism-cb-repo-name">{report.repo.canonicalId}</span>
              ) : (
                <button
                  type="button"
                  class="prism-cb-repo-link"
                  title={report.repo.url}
                  onClick={() => handleOpenUrl(report.repo.url)}
                >
                  <span>{report.repo.canonicalId}</span>
                  <ExternalWindowIcon size={10} />
                </button>
              )}
              <span class="prism-cb-host-pill">
                {report.repo.localOnly
                  ? t("codeBridge.hostLocal")
                  : getCodeBridgeHostDisplayName(report.repo.host)}
              </span>
              <span class="prism-cb-branch-pill" title={t("codeBridge.branchTooltip")}>
                {report.repo.branch}
              </span>
            </div>
          </div>
        </div>

        <div class="prism-cb-head-badges">
          {report.repo.stars !== undefined && !report.repo.localOnly && (
            <span class="prism-cb-meta-chip" title={t("codeBridge.starsTooltip")}>
              <StarIcon size={10} />
              <span>{formatCompactStars(report.repo.stars)}</span>
            </span>
          )}
          {report.repo.license && (
            <span class="prism-cb-meta-chip">{report.repo.license}</span>
          )}
          {report.privacyLocalOnly && (
            <span
              class="prism-cb-meta-chip is-privacy"
              title={t("codeBridge.privacyLocalTooltip")}
            >
              <ShieldCheckIcon size={10} />
              <span>{t("codeBridge.privacyLocalBadge")}</span>
            </span>
          )}
          {report.repo.fromCache && !report.repo.localOnly && (
            <span class="prism-cb-meta-chip is-cached" title={t("codeBridge.cachedTooltip")}>
              {t("codeBridge.cachedBadge")}
            </span>
          )}
        </div>
      </div>

      {/* Summary */}
      {report.summary && <p class="prism-cb-summary">{report.summary}</p>}

      {/* Clickable 3-Column Hyperparameter Audit KPI Strip */}
      <div class="prism-cb-kpi-strip" role="group" aria-label={t("codeBridge.kpiAria")}>
        <button
          type="button"
          class={`prism-cb-kpi-tile is-discrepancy ${
            activeTab === "audit" && hpFilter === "discrepancy" ? "is-active" : ""
          } ${report.discrepancyCount === 0 ? "is-zero" : ""}`}
          onClick={() => handleKpiClick("discrepancy")}
        >
          <span class="prism-cb-kpi-num">{report.discrepancyCount}</span>
          <span class="prism-cb-kpi-label">{t("codeBridge.kpiDiscrepancies")}</span>
        </button>

        <button
          type="button"
          class={`prism-cb-kpi-tile is-undocumented ${
            activeTab === "audit" && hpFilter === "undocumented" ? "is-active" : ""
          } ${report.undocumentedCount === 0 ? "is-zero" : ""}`}
          onClick={() => handleKpiClick("undocumented")}
        >
          <span class="prism-cb-kpi-num">{report.undocumentedCount}</span>
          <span class="prism-cb-kpi-label">{t("codeBridge.kpiUndocumented")}</span>
        </button>

        <button
          type="button"
          class={`prism-cb-kpi-tile is-match ${
            activeTab === "audit" && hpFilter === "match" ? "is-active" : ""
          }`}
          onClick={() => handleKpiClick("match")}
        >
          <span class="prism-cb-kpi-num">{report.matchCount}</span>
          <span class="prism-cb-kpi-label">{t("codeBridge.kpiMatches")}</span>
        </button>
      </div>

      {/* 4 Interactive Section Tabs */}
      <div class="prism-cb-tabs" role="tablist" aria-label={t("codeBridge.tabsAria")}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "mappings"}
          class={`prism-cb-tab ${activeTab === "mappings" ? "is-active" : ""}`}
          onClick={() => setActiveTab("mappings")}
        >
          <span>{t("codeBridge.tabMappings")}</span>
          <span class="prism-cb-tab-count">{report.mappings.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "audit"}
          class={`prism-cb-tab ${activeTab === "audit" ? "is-active" : ""}`}
          onClick={() => setActiveTab("audit")}
        >
          <span>{t("codeBridge.tabAudit")}</span>
          <span class="prism-cb-tab-count">{report.hyperparams.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "files"}
          class={`prism-cb-tab ${activeTab === "files" ? "is-active" : ""}`}
          onClick={() => setActiveTab("files")}
        >
          <span>{t("codeBridge.tabFiles")}</span>
          <span class="prism-cb-tab-count">{report.files.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "repro"}
          class={`prism-cb-tab ${activeTab === "repro" ? "is-active" : ""}`}
          onClick={() => setActiveTab("repro")}
        >
          <span>{t("codeBridge.tabRepro")}</span>
        </button>
      </div>

      {/* TAB 1: Equation & Algorithm <-> Source Mapping */}
      {activeTab === "mappings" && (
        <div class="prism-cb-panel">
          {report.mappings.length === 0 ? (
            <div class="prism-cb-empty">{t("codeBridge.noMappings")}</div>
          ) : (
            <div class="prism-cb-mapping-list">
              {report.mappings.map((m: CodeBridgeEquationMapping) => {
                const locLabel = formatLocLabel(m.filePath, m.startLine, m.endLine);
                const lang = inferCodeLanguage(m.filePath);
                const hasFetchedFile = report.files.some((f) => f.path === m.filePath);
                return (
                  <article key={m.id} class="prism-cb-mapping-item">
                    <div class="prism-cb-mapping-head">
                      <div class="prism-cb-mapping-title-group">
                        <span class="prism-cb-ref-pill">{m.paperRef}</span>
                        <span class="prism-cb-mapping-title">{m.title}</span>
                      </div>
                      <div class="prism-cb-mapping-chips">
                        {m.pageNumber && (
                          <button
                            type="button"
                            class={`prism-cb-page-btn ${m.verified ? "is-verified" : ""}`}
                            disabled={!canJumpPdf}
                            title={
                              m.quoteSnippet
                                ? `p. ${m.pageNumber}: "${m.quoteSnippet}"`
                                : t("codeBridge.jumpToPdfPage", { page: m.pageNumber })
                            }
                            onClick={() => handleJumpPdf(m.citation, m.pageNumber, m.quoteSnippet)}
                          >
                            <FileTextIcon size={10} />
                            <span>p. {m.pageNumber}</span>
                          </button>
                        )}
                        {m.fileUrl ? (
                          <button
                            type="button"
                            class={`prism-cb-file-link-btn ${m.codeVerified ? "is-verified" : ""}`}
                            title={m.fileUrl}
                            onClick={() => handleOpenUrl(m.fileUrl)}
                          >
                            <CodeIcon size={10} />
                            <span>{locLabel}</span>
                            <ExternalWindowIcon size={9} />
                          </button>
                        ) : (
                          <span class="prism-cb-file-badge">{locLabel}</span>
                        )}
                      </div>
                    </div>

                    {m.symbolOrFormula && (
                      <div class="prism-cb-formula-strip">
                        <MathFormula latex={m.symbolOrFormula} display="inline" />
                      </div>
                    )}

                    <p class="prism-cb-mapping-explain">{m.explanation}</p>

                    {m.implementationNotes && (
                      <div class="prism-cb-impl-note">
                        <strong>{t("codeBridge.implNoteLabel")}</strong> {m.implementationNotes}
                      </div>
                    )}

                    {m.codeSnippet && (
                      <div class="prism-cb-snippet-block">
                        <div class="prism-cb-snippet-bar">
                          <span class="prism-cb-snippet-path">
                            {locLabel}
                            {m.codeVerified ? ` · ${t("codeBridge.verifiedLines")}` : ""}
                          </span>
                          <button
                            type="button"
                            class="prism-btn-mini prism-btn-inline-icon"
                            onClick={() => {
                              onCopyText(m.codeSnippet);
                              flashCopied(`map-${m.id}`);
                            }}
                          >
                            {copiedKey === `map-${m.id}` ? (
                              <CheckIcon size={10} />
                            ) : (
                              <CopyIcon size={10} />
                            )}
                            <span>
                              {copiedKey === `map-${m.id}`
                                ? t("common.copied")
                                : t("codeBridge.copySnippet")}
                            </span>
                          </button>
                        </div>
                        <HighlightedSnippet
                          code={m.codeSnippet}
                          language={lang}
                          startLine={m.startLine ?? 1}
                          maxHeightPx={200}
                        />
                      </div>
                    )}

                    <div class="prism-cb-item-actions">
                      {onAskFollowUp && (
                        <button
                          type="button"
                          class="prism-btn-mini prism-btn-inline-icon"
                          onClick={() => onAskFollowUp(buildCodeBridgeFollowUpPrompt(report, m))}
                        >
                          <MessageSquareIcon size={10} />
                          <span>{t("codeBridge.askFollowUp")}</span>
                        </button>
                      )}
                      {hasFetchedFile && (
                        <button
                          type="button"
                          class="prism-btn-mini prism-btn-inline-icon"
                          onClick={() => handleInspectFile(m.filePath, m.startLine, m.endLine)}
                        >
                          <CodeIcon size={10} />
                          <span>{t("codeBridge.inspectFile")}</span>
                        </button>
                      )}
                      {onLaunchToyRepro && (
                        <button
                          type="button"
                          class="prism-btn-mini prism-btn-inline-icon"
                          onClick={() => {
                            const seed = buildCodeBridgeToyReproFocus(report, m);
                            onLaunchToyRepro(seed.focusHint, seed.seedEquationLatex, targetMeta);
                          }}
                        >
                          <FlaskNotebookIcon size={10} />
                          <span>{t("codeBridge.sendToToyRepro")}</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Paper vs. Code Hyperparameter & Implementation Audit */}
      {activeTab === "audit" && (
        <div class="prism-cb-panel">
          <div class="prism-cb-filter-bar">
            {(["all", "discrepancy", "undocumented", "match"] as const).map((f) => {
              const count =
                f === "all"
                  ? report.hyperparams.length
                  : f === "discrepancy"
                    ? report.discrepancyCount
                    : f === "undocumented"
                      ? report.undocumentedCount
                      : report.matchCount;
              const label = f === "all" ? t("codeBridge.filterAll") : hpStatusLabel(f);
              return (
                <button
                  key={f}
                  type="button"
                  class={`prism-cb-filter-pill is-${f} ${hpFilter === f ? "is-active" : ""}`}
                  onClick={() => setHpFilter(f)}
                >
                  <span>{label}</span>
                  <span class="prism-cb-filter-num">{count}</span>
                </button>
              );
            })}
          </div>

          {visibleHyperparams.length === 0 ? (
            <div class="prism-cb-empty">{t("codeBridge.noHyperparamsInFilter")}</div>
          ) : (
            <div class="prism-cb-hp-list">
              {visibleHyperparams.map((hp: CodeBridgeHyperparamItem) => {
                const locLabel = hp.filePath
                  ? formatLocLabel(hp.filePath, hp.startLine, hp.endLine)
                  : undefined;
                const canInspectLocal = Boolean(
                  hp.filePath && report.files.some((f) => f.path === hp.filePath),
                );
                return (
                  <div key={hp.id} class={`prism-cb-hp-row is-status-${hp.status}`}>
                    <div class="prism-cb-hp-top">
                      <div class="prism-cb-hp-name-wrap">
                        <span class={`prism-cb-status-badge is-${hp.status}`}>
                          {hpStatusLabel(hp.status)}
                        </span>
                        <span class="prism-cb-hp-name">{hp.name}</span>
                        {hp.category && <span class="prism-cb-hp-cat">{hp.category}</span>}
                      </div>
                      <div class="prism-cb-hp-links">
                        {hp.pageNumber && (
                          <button
                            type="button"
                            class={`prism-cb-page-btn ${hp.verified ? "is-verified" : ""}`}
                            disabled={!canJumpPdf}
                            title={hp.quoteSnippet || `p. ${hp.pageNumber}`}
                            onClick={() =>
                              handleJumpPdf(hp.citation, hp.pageNumber, hp.quoteSnippet)
                            }
                          >
                            <FileTextIcon size={10} />
                            <span>p. {hp.pageNumber}</span>
                          </button>
                        )}
                        {canInspectLocal && hp.filePath && (
                          <button
                            type="button"
                            class="prism-cb-file-link-btn"
                            title={t("codeBridge.inspectFile")}
                            onClick={() =>
                              handleInspectFile(hp.filePath!, hp.startLine, hp.endLine)
                            }
                          >
                            <CodeIcon size={10} />
                            <span>{locLabel}</span>
                          </button>
                        )}
                        {!canInspectLocal &&
                          locLabel &&
                          (hp.fileUrl ? (
                            <button
                              type="button"
                              class="prism-cb-file-link-btn"
                              title={hp.fileUrl}
                              onClick={() => handleOpenUrl(hp.fileUrl)}
                            >
                              <span>{locLabel}</span>
                              <ExternalWindowIcon size={9} />
                            </button>
                          ) : (
                            <span class="prism-cb-file-badge">{locLabel}</span>
                          ))}
                        {canInspectLocal && hp.fileUrl && (
                          <button
                            type="button"
                            class="prism-cb-page-btn"
                            title={hp.fileUrl}
                            aria-label={t("codeBridge.openRemote")}
                            onClick={() => handleOpenUrl(hp.fileUrl)}
                          >
                            <ExternalWindowIcon size={10} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div class="prism-cb-compare-strip">
                      <div class="prism-cb-compare-cell">
                        <span class="prism-cb-compare-label">{t("codeBridge.colPaper")}</span>
                        <code class="prism-cb-compare-val is-paper">
                          {hp.paperValue ?? t("codeBridge.notInPaper")}
                        </code>
                      </div>
                      <span class="prism-cb-compare-arrow" aria-hidden="true">
                        ↔
                      </span>
                      <div class="prism-cb-compare-cell">
                        <span class="prism-cb-compare-label">{t("codeBridge.colCode")}</span>
                        <code class="prism-cb-compare-val is-code">{hp.codeValue ?? "—"}</code>
                      </div>
                    </div>

                    {hp.explanation && <p class="prism-cb-hp-explain">{hp.explanation}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Offline Syntax-Highlighted Code Explorer */}
      {activeTab === "files" && (
        <div class="prism-cb-panel">
          <div class="prism-cb-explorer-bar">
            <div class="prism-cb-file-search">
              <SearchIcon size={12} />
              <input
                type="text"
                class="prism-cb-file-search-input"
                value={fileQuery}
                placeholder={t("codeBridge.searchFilesPlaceholder")}
                onInput={(e) => setFileQuery((e.currentTarget as HTMLInputElement).value)}
              />
            </div>
            <span class="prism-cb-tree-stat">
              {t("codeBridge.indexedFilesStat", {
                indexed: report.repo.indexedFileCount,
                total: report.repo.totalTreeFiles,
              })}
            </span>
          </div>

          <div
            class="prism-cb-file-chips"
            role="listbox"
            aria-label={t("codeBridge.filesListAria")}
          >
            {filteredFiles.map((f) => (
              <button
                key={f.path}
                type="button"
                role="option"
                aria-selected={selectedFile?.path === f.path}
                class={`prism-cb-file-chip ${selectedFile?.path === f.path ? "is-active" : ""}`}
                title={`${f.path} (${f.lineCount} lines)`}
                onClick={() => {
                  setSelectedFilePath(f.path);
                  setHighlightRange(null);
                }}
              >
                <span class="prism-cb-file-chip-name">{f.path}</span>
                <span class="prism-cb-file-chip-lines">{f.lineCount}L</span>
              </button>
            ))}
          </div>

          {selectedFile ? (
            <div class="prism-cb-viewer-box">
              <div class="prism-cb-snippet-bar">
                <span class="prism-cb-snippet-path">
                  <span>
                    {selectedFile.path} · {selectedFile.lineCount}L
                    {selectedFile.truncated ? ` (${t("codeBridge.truncatedTag")})` : ""}
                  </span>
                  {highlightRange && (
                    <button
                      type="button"
                      class="prism-cb-highlight-pill"
                      onClick={() => setHighlightRange(null)}
                    >
                      {highlightRange.end > highlightRange.start
                        ? `L${highlightRange.start}–L${highlightRange.end}`
                        : `L${highlightRange.start}`}{" "}
                      ×
                    </button>
                  )}
                </span>
                <div class="prism-cb-viewer-actions">
                  <button
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon"
                    onClick={() => {
                      onCopyText(selectedFile.content);
                      flashCopied(`file-${selectedFile.path}`);
                    }}
                  >
                    {copiedKey === `file-${selectedFile.path}` ? (
                      <CheckIcon size={10} />
                    ) : (
                      <CopyIcon size={10} />
                    )}
                    <span>
                      {copiedKey === `file-${selectedFile.path}`
                        ? t("common.copied")
                        : t("codeBridge.copySnippet")}
                    </span>
                  </button>
                  {selectedFile.url && !report.repo.localOnly && (
                    <button
                      type="button"
                      class="prism-btn-mini prism-btn-inline-icon"
                      onClick={() => handleOpenUrl(selectedFile.url)}
                    >
                      <ExternalWindowIcon size={10} />
                      <span>{t("codeBridge.openRemote")}</span>
                    </button>
                  )}
                  {onAskFollowUp && (
                    <button
                      type="button"
                      class="prism-btn-mini prism-btn-inline-icon"
                      onClick={() =>
                        onAskFollowUp(
                          `Explain how \`${selectedFile.path}\` from ${report.repo.canonicalId} corresponds to the methodology and implementation details in "${report.paperTitle}".`,
                        )
                      }
                    >
                      <MessageSquareIcon size={10} />
                      <span>{t("codeBridge.askAboutFile")}</span>
                    </button>
                  )}
                </div>
              </div>
              <HighlightedSnippet
                code={selectedFile.content}
                language={selectedFile.language}
                startLine={1}
                highlightRange={highlightRange}
                maxHeightPx={300}
              />
            </div>
          ) : (
            <div class="prism-cb-empty">{t("codeBridge.noFilesMatch")}</div>
          )}
        </div>
      )}

      {/* TAB 4: Reproducibility Readiness Summary */}
      {activeTab === "repro" && (
        <div class="prism-cb-panel prism-cb-repro-panel">
          <div class="prism-cb-repro-verdict-row">
            <span class={`prism-cb-repro-badge is-${report.reproducibility.verdict}`}>
              {reproVerdictLabel(report.reproducibility.verdict)}
            </span>
            <p class="prism-cb-repro-summary">{report.reproducibility.summary}</p>
          </div>

          {report.reproducibility.hardwareNotes && (
            <div class="prism-cb-repro-section">
              <div class="prism-cb-repro-label">{t("codeBridge.hardwareLabel")}</div>
              <div class="prism-cb-repro-text">{report.reproducibility.hardwareNotes}</div>
            </div>
          )}

          {report.reproducibility.dependencies.length > 0 && (
            <div class="prism-cb-repro-section">
              <div class="prism-cb-repro-label">{t("codeBridge.dependenciesLabel")}</div>
              <div class="prism-cb-dep-chips">
                {report.reproducibility.dependencies.map((dep) => (
                  <code key={dep} class="prism-cb-dep-chip">
                    {dep}
                  </code>
                ))}
              </div>
            </div>
          )}

          {report.reproducibility.entryCommands.length > 0 && (
            <div class="prism-cb-repro-section">
              <div class="prism-cb-repro-label">{t("codeBridge.commandsLabel")}</div>
              <div class="prism-cb-cmd-list">
                {report.reproducibility.entryCommands.map((cmd, idx) => (
                  <div key={`${cmd}-${idx}`} class="prism-cb-cmd-row">
                    <code class="prism-cb-cmd-code">{cmd}</code>
                    <button
                      type="button"
                      class="prism-btn-mini prism-btn-inline-icon"
                      onClick={() => {
                        onCopyText(cmd);
                        flashCopied(`cmd-${idx}`);
                      }}
                    >
                      {copiedKey === `cmd-${idx}` ? (
                        <CheckIcon size={10} />
                      ) : (
                        <CopyIcon size={10} />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {report.reproducibility.missingArtifacts.length > 0 && (
            <div class="prism-cb-repro-section">
              <div class="prism-cb-repro-label">{t("codeBridge.missingArtifactsLabel")}</div>
              <ul class="prism-cb-missing-list">
                {report.reproducibility.missingArtifacts.map((item, idx) => (
                  <li key={`${item}-${idx}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {report.reproducibility.issues.length > 0 && (
            <div class="prism-cb-repro-section">
              <div class="prism-cb-repro-label">{t("codeBridge.openIssuesLabel")}</div>
              <div class="prism-cb-issue-list">
                {report.reproducibility.issues.map((iss) => (
                  <button
                    key={iss.number}
                    type="button"
                    class="prism-cb-issue-row"
                    title={iss.url}
                    onClick={() => handleOpenUrl(iss.url)}
                  >
                    <span class="prism-cb-issue-num">#{iss.number}</span>
                    <span class="prism-cb-issue-title">{iss.title}</span>
                    {typeof iss.comments === "number" && iss.comments > 0 && (
                      <span class="prism-cb-issue-comments">{iss.comments}</span>
                    )}
                    <ExternalWindowIcon size={10} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Alternate Detected Repos Switcher */}
      {report.alternateCandidates &&
        report.alternateCandidates.length > 0 &&
        onRunAlternateRepo && (
          <div class="prism-cb-alt-bar">
            <span class="prism-cb-alt-label">{t("codeBridge.altReposLabel")}</span>
            {report.alternateCandidates.map((cand) => (
              <button
                key={cand.canonicalId}
                type="button"
                class="prism-cb-alt-pill"
                title={cand.url}
                onClick={() => onRunAlternateRepo(cand.url, false, targetMeta)}
              >
                {cand.label}
              </button>
            ))}
          </div>
        )}

      {/* Footer Actions */}
      <div class="prism-cb-footer">
        <div class="prism-cb-footer-actions">
          <button
            type="button"
            class="prism-btn-mini prism-btn-inline-icon"
            onClick={() => {
              onCopyText(exportCodeBridgeToMarkdown(report));
              flashCopied("md");
            }}
          >
            {copiedKey === "md" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>{copiedKey === "md" ? t("common.copied") : t("codeBridge.copyMarkdown")}</span>
          </button>
          {onExportReport && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() => onExportReport(report, "markdown")}
            >
              <DownloadIcon size={11} />
              <span>{t("codeBridge.exportMarkdown")}</span>
            </button>
          )}
          {report.repo.fromCache && !report.repo.localOnly && onRunAlternateRepo && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              title={t("codeBridge.refreshLiveTooltip")}
              onClick={() => onRunAlternateRepo(report.repo.url, true, targetMeta)}
            >
              <RefreshIcon size={11} />
              <span>{t("codeBridge.refreshLive")}</span>
            </button>
          )}
        </div>

        <div class="prism-cb-footer-actions">
          {onAskFollowUp && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() => onAskFollowUp(buildCodeBridgeFollowUpPrompt(report))}
            >
              <MessageSquareIcon size={11} />
              <span>{t("codeBridge.askAboutRepo")}</span>
            </button>
          )}
          {onLaunchToyRepro && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon prism-audit-handoff-btn"
              onClick={() => {
                const seed = buildCodeBridgeToyReproFocus(report);
                onLaunchToyRepro(seed.focusHint, seed.seedEquationLatex, targetMeta);
              }}
            >
              <FlaskNotebookIcon size={12} />
              <span>{t("codeBridge.launchToyRepro")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
