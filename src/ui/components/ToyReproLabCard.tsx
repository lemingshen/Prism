/**
 * Interactive One-Click Toy Reproduction Lab (`.ipynb`) File Card & Previewer (Epic 27: FR-27.2 & FR-27.3).
 *
 * Pure Preact JSX (100% Gecko `nsTreeSanitizer` safe):
 * - Displays self-contained Jupyter Notebook (`.ipynb`, `nbformat: 4`) metadata, target equation/algorithm,
 *   dependency pills, and sandbox validation status (`Sandbox Verified · Exit 0` / `Auto-Repaired` vs. offline)
 * - Renders inline sanity-check plots captured from sandbox execution (clickable for Visual Preview lightbox)
 * - Expandable interactive cell-by-cell `.ipynb` previewer with `All Cells` / `Code Only` filter, KaTeX Markdown,
 *   per-cell copy buttons, `[p. N]` PDF jump badges, and Jupyter `Out [N]` stdout display
 * - Action bar: `Preview`, `Save .ipynb`, `Copy .py`, `Save .py`, and atomic `Save to Zotero` (Approval Card + Undo)
 */

import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import type {
  CitationAnchor,
  ToyReproCellSpec,
  ToyReproExportFormat,
  ToyReproNotebookPayload,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CodeIcon,
  CopyIcon,
  DatabaseIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  FlaskNotebookIcon,
  ShieldCheckIcon,
} from "./Icons";
import { MarkdownRenderer } from "./MarkdownRenderer";

export interface ToyReproLabCardProps {
  payload: ToyReproNotebookPayload;
  /** Optional hydrated sanity-check plots returned by sandbox execution or media_ref hydration */
  plotImages?: Array<{ src: string; caption?: string }>;
  savingToZotero?: boolean;
  onJumpToCitation?: (citation: CitationAnchor) => void;
  onOpenUrl?: (url: string) => void;
  onCopyText: (text: string) => void;
  onExportNotebook?: (payload: ToyReproNotebookPayload, format: ToyReproExportFormat) => void;
  onSaveToZotero?: (payload: ToyReproNotebookPayload) => void;
  onInspectPlot?: (src: string, caption?: string) => void;
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

export function ToyReproLabCard({
  payload,
  plotImages,
  savingToZotero = false,
  onJumpToCitation,
  onOpenUrl,
  onCopyText,
  onExportNotebook,
  onSaveToZotero,
  onInspectPlot,
}: ToyReproLabCardProps): JSX.Element {
  const { t } = useI18n();
  const [showPreview, setShowPreview] = useState(false);
  const [cellFilter, setCellFilter] = useState<"all" | "code">("all");
  const [showSandboxOut, setShowSandboxOut] = useState(Boolean(payload.sandboxStdout));
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const cellCounts = useMemo(() => {
    let md = 0;
    let code = 0;
    for (const c of payload.cells) {
      if (c.kind === "markdown") md += 1;
      else code += 1;
    }
    return { md, code };
  }, [payload.cells]);

  const indexedCells = useMemo(() => {
    let codeNum = 0;
    const mapped = payload.cells.map((cell) => {
      if (cell.kind === "code") {
        codeNum += 1;
        return { cell, codeIndex: codeNum };
      }
      return { cell, codeIndex: null as number | null };
    });
    return cellFilter === "code" ? mapped.filter((m) => m.cell.kind === "code") : mapped;
  }, [payload.cells, cellFilter]);

  const lastCodeId = useMemo(() => {
    for (let i = payload.cells.length - 1; i >= 0; i -= 1) {
      if (payload.cells[i]!.kind === "code") return payload.cells[i]!.id;
    }
    return null;
  }, [payload.cells]);

  const flashCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1700);
  };

  const handleJump = (cell: ToyReproCellSpec) => {
    if (!onJumpToCitation) return;
    if (cell.citation) {
      onJumpToCitation(cell.citation);
      return;
    }
    if (cell.pageNumber && payload.itemKey) {
      onJumpToCitation({
        id: `p${cell.pageNumber}`,
        itemKey: payload.itemKey,
        attachmentKey: payload.attachmentKey,
        paperTitle: payload.paperTitle,
        authorYear: payload.authorsYear,
        pageNumber: cell.pageNumber,
        pageIndex: Math.max(0, cell.pageNumber - 1),
        quoteSnippet: cell.quoteSnippet ?? "",
      });
    }
  };

  const canJump = Boolean(onJumpToCitation && payload.itemKey);

  return (
    <div
      class={`prism-toy-card ${payload.sandboxValidated ? "is-validated" : ""}`}
      data-toy-id={payload.id}
    >
      {/* Header */}
      <div class="prism-toy-head">
        <div class="prism-toy-head-main">
          <span class="prism-toy-icon-badge" aria-hidden="true">
            <FlaskNotebookIcon size={15} />
          </span>
          <div class="prism-toy-title-wrap">
            <div class="prism-toy-title">{payload.title}</div>
            <div class="prism-toy-meta">
              <span class="prism-toy-target-pill">{payload.targetFocus}</span>
              <span class="prism-audit-paper-title" title={payload.paperTitle}>
                {payload.paperTitle}
              </span>
            </div>
          </div>
        </div>

        <div class="prism-toy-head-badges">
          {payload.sandboxValidated ? (
            <span
              class="prism-audit-mode-pill is-sandbox"
              title={t("toyRepro.sandboxValidatedTooltip")}
            >
              <ShieldCheckIcon size={11} />
              <span>
                {payload.sandboxRepairAttempts && payload.sandboxRepairAttempts > 0
                  ? t("toyRepro.sandboxAutoRepairedBadge", {
                      exitCode: payload.sandboxExitCode ?? 0,
                    })
                  : t("toyRepro.sandboxValidatedBadge", {
                      exitCode: payload.sandboxExitCode ?? 0,
                    })}
              </span>
            </span>
          ) : payload.privacyLocalOnly ? (
            <span
              class="prism-audit-mode-pill is-privacy"
              title={t("toyRepro.privacyLocalTooltip")}
            >
              <ShieldCheckIcon size={11} />
              <span>{t("toyRepro.offlinePrivacyBadge")}</span>
            </span>
          ) : (
            <span class="prism-audit-mode-pill is-local" title={t("toyRepro.offlineLocalTooltip")}>
              <CodeIcon size={11} />
              <span>{t("toyRepro.offlineLocalBadge")}</span>
            </span>
          )}
        </div>
      </div>

      {/* Summary */}
      {payload.summary && <p class="prism-toy-summary">{payload.summary}</p>}

      {/* Prism File Card Strip */}
      <div class="prism-toy-file-strip">
        <div class="prism-toy-file-info">
          <span class="prism-toy-ext-badge">.ipynb</span>
          <div class="prism-toy-file-meta">
            <div class="prism-toy-filename" title={payload.filename}>
              {payload.filename}
            </div>
            <div class="prism-toy-file-sub">
              <span>nbformat v4</span>
              <span>·</span>
              <span>{formatByteSize(payload.byteSize)}</span>
              <span>·</span>
              <span>
                {t("toyRepro.cellCountsMeta", {
                  markdown: cellCounts.md,
                  code: cellCounts.code,
                })}
              </span>
            </div>
            {payload.dependencies.length > 0 && (
              <div class="prism-toy-dep-strip">
                {payload.dependencies.map((dep) => (
                  <span key={dep} class="prism-toy-dep-chip">
                    {dep}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div class="prism-toy-actions">
          <button
            type="button"
            class={`prism-btn-mini prism-btn-inline-icon ${showPreview ? "is-active" : ""}`}
            aria-expanded={showPreview}
            onClick={() => setShowPreview((v) => !v)}
          >
            {showPreview ? <EyeOffIcon size={11} /> : <EyeIcon size={11} />}
            <span>{showPreview ? t("toyRepro.hidePreview") : t("toyRepro.previewBtn")}</span>
          </button>

          {onExportNotebook && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() => onExportNotebook(payload, "ipynb")}
            >
              <DownloadIcon size={11} />
              <span>{t("toyRepro.saveIpynbBtn")}</span>
            </button>
          )}

          <button
            type="button"
            class="prism-btn-mini prism-btn-inline-icon"
            onClick={() => {
              onCopyText(payload.pythonScript);
              flashCopied("py");
            }}
          >
            {copiedKey === "py" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>{copiedKey === "py" ? t("common.copied") : t("toyRepro.copyPyBtn")}</span>
          </button>

          {onExportNotebook && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() => onExportNotebook(payload, "python")}
            >
              <DownloadIcon size={11} />
              <span>.py</span>
            </button>
          )}

          {onSaveToZotero && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon prism-toy-zotero-btn"
              disabled={savingToZotero}
              onClick={() => onSaveToZotero(payload)}
            >
              <DatabaseIcon size={11} />
              <span>
                {savingToZotero ? t("toyRepro.savingToZotero") : t("toyRepro.saveToZoteroBtn")}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Sanity-Check Plots captured from Code Execution */}
      {plotImages && plotImages.length > 0 && (
        <div class="prism-toy-plots">
          <div class="prism-toy-section-label">{t("toyRepro.sanityPlotsTitle")}</div>
          <div class="prism-toy-plot-grid">
            {plotImages.map((img, idx) => (
              <button
                key={idx}
                type="button"
                class="prism-toy-plot-thumb"
                title={img.caption || t("toyRepro.inspectPlotTooltip")}
                onClick={() => onInspectPlot?.(img.src, img.caption)}
              >
                <img src={img.src} alt={img.caption || `Sanity check plot ${idx + 1}`} />
                {img.caption && <span class="prism-toy-plot-caption">{img.caption}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Sandbox Execution Output */}
      {(payload.sandboxStdout || payload.sandboxStderr) && !showPreview && (
        <div class="prism-audit-drawer">
          <button
            type="button"
            class="prism-audit-drawer-toggle"
            aria-expanded={showSandboxOut}
            onClick={() => setShowSandboxOut((v) => !v)}
          >
            {showSandboxOut ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
            <span>
              {t("toyRepro.sandboxStdoutTitle", {
                exitCode: payload.sandboxExitCode ?? 0,
              })}
            </span>
          </button>
          {showSandboxOut && (
            <pre class="prism-audit-code-pre">
              {[payload.sandboxStdout, payload.sandboxStderr].filter(Boolean).join("\n---\n")}
            </pre>
          )}
        </div>
      )}

      {/* Interactive Cell-by-Cell `.ipynb` Preview Drawer */}
      {showPreview && (
        <div class="prism-toy-notebook-preview">
          <div class="prism-toy-preview-toolbar" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={cellFilter === "all"}
              class={`prism-audit-tab ${cellFilter === "all" ? "is-active" : ""}`}
              onClick={() => setCellFilter("all")}
            >
              <span>{t("toyRepro.cellsAll")}</span>
              <span class="prism-audit-tab-count">{payload.cells.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={cellFilter === "code"}
              class={`prism-audit-tab ${cellFilter === "code" ? "is-active" : ""}`}
              onClick={() => setCellFilter("code")}
            >
              <span>{t("toyRepro.cellsCodeOnly")}</span>
              <span class="prism-audit-tab-count">{cellCounts.code}</span>
            </button>
          </div>

          {indexedCells.map(({ cell, codeIndex }) => {
            const isCode = cell.kind === "code";
            const cellIndexLabel = isCode ? `In [${codeIndex}]` : "MD";
            const cellStdout =
              cell.stdout?.trim() ||
              (isCode && cell.id === lastCodeId && payload.sandboxStdout?.trim()
                ? payload.sandboxStdout.trim()
                : "");

            return (
              <section
                key={cell.id}
                class={`prism-toy-cell ${isCode ? "is-code" : "is-markdown"}`}
              >
                <div class="prism-toy-cell-head">
                  <div class="prism-toy-cell-head-left">
                    <span class={`prism-toy-cell-gutter ${isCode ? "is-code" : "is-markdown"}`}>
                      {cellIndexLabel}
                    </span>
                    <span class="prism-toy-cell-title">{cell.title}</span>
                    {cell.paperRef && <span class="prism-audit-table-pill">{cell.paperRef}</span>}
                  </div>

                  <div class="prism-toy-cell-head-right">
                    {cell.pageNumber && (
                      <button
                        type="button"
                        class={`prism-audit-page-btn ${cell.verified ? "is-verified" : ""}`}
                        disabled={!canJump}
                        onClick={() => handleJump(cell)}
                      >
                        {cell.verified ? (
                          <ShieldCheckIcon size={10} />
                        ) : (
                          <FileTextIcon size={10} />
                        )}
                        <span>[p. {cell.pageNumber}]</span>
                      </button>
                    )}
                    {isCode && (
                      <button
                        type="button"
                        class="prism-btn-mini prism-btn-inline-icon"
                        onClick={() => {
                          onCopyText(cell.content);
                          flashCopied(cell.id);
                        }}
                      >
                        {copiedKey === cell.id ? (
                          <CheckIcon size={10} />
                        ) : (
                          <CopyIcon size={10} />
                        )}
                        <span>
                          {copiedKey === cell.id ? t("common.copied") : t("common.copy")}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {isCode ? (
                  <>
                    <pre class="prism-toy-cell-code">{cell.content}</pre>
                    {cellStdout && (
                      <div class="prism-toy-cell-out">
                        <span class="prism-toy-cell-out-gutter">Out [{codeIndex}]</span>
                        <pre class="prism-toy-cell-out-pre">{cellStdout}</pre>
                      </div>
                    )}
                  </>
                ) : (
                  <div class="prism-toy-cell-md">
                    <MarkdownRenderer
                      content={cell.content}
                      citations={payload.citations ?? []}
                      onJumpToCitation={onJumpToCitation ?? (() => {})}
                      onOpenUrl={onOpenUrl ?? (() => {})}
                      onCopy={onCopyText}
                    />
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
