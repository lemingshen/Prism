import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
  DEFAULT_EXTRACTION_COLUMNS,
  exportExtractionTableToMarkdown,
} from "../../core/extraction";
import type {
  CitationAnchor,
  ExtractionColumn,
  ExtractionExportFormat,
  ExtractionSourceOption,
  ExtractionTableState,
} from "../../core/types";
import { createUuid } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import {
  CloseIcon,
  DownloadIcon,
  NoteIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
  StopIcon,
  TableIcon,
  TrashIcon,
} from "./Icons";
import { PrismSelect } from "./PrismSelect";

interface ExtractionDrawerProps {
  sources: ExtractionSourceOption[];
  preferredSourceId?: string | null;
  table: ExtractionTableState | null;
  hasActiveProvider: boolean;
  onRefreshSources: () => void;
  onRunExtraction: (req: {
    sourceKind: "collection" | "selected" | "active";
    sourceKey?: string;
    sourceLabel?: string;
    columns: ExtractionColumn[];
  }) => void;
  onCancelExtraction: () => void;
  onExportTable: (table: ExtractionTableState, format: ExtractionExportFormat) => void;
  onSaveTableAsNote: (input: {
    title: string;
    markdown: string;
    standalone: boolean;
    citations: CitationAnchor[];
  }) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onClose: () => void;
}

export function ExtractionDrawer({
  sources,
  preferredSourceId,
  table,
  hasActiveProvider,
  onRefreshSources,
  onRunExtraction,
  onCancelExtraction,
  onExportTable,
  onSaveTableAsNote,
  onJumpToCitation,
  onClose,
}: ExtractionDrawerProps): JSX.Element {
  const { t } = useI18n();
  const [selectedSourceId, setSelectedSourceId] = useState<string>(preferredSourceId ?? "");
  const [columns, setColumns] = useState<ExtractionColumn[]>(() =>
    DEFAULT_EXTRACTION_COLUMNS.map((c) => ({ ...c })),
  );
  const [showColumnEditor, setShowColumnEditor] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColInstruction, setNewColInstruction] = useState("");

  useEffect(() => {
    if (preferredSourceId && sources.some((s) => s.id === preferredSourceId)) {
      setSelectedSourceId(preferredSourceId);
    }
  }, [preferredSourceId, sources]);

  useEffect(() => {
    if (sources.length > 0 && !sources.some((s) => s.id === selectedSourceId)) {
      setSelectedSourceId(sources[0]!.id);
    }
  }, [sources, selectedSourceId]);

  const activeSource = sources.find((s) => s.id === selectedSourceId) ?? sources[0];
  const isRunning = Boolean(table?.running);

  const handleAddColumn = () => {
    const name = newColName.trim();
    if (!name) return;
    const id =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 24) || `col_${createUuid().slice(0, 6)}`;
    setColumns((prev) => [
      ...prev,
      {
        id: prev.some((c) => c.id === id) ? `${id}_${prev.length + 1}` : id,
        name,
        instruction: newColInstruction.trim() || `Extract ${name} from the paper.`,
      },
    ]);
    setNewColName("");
    setNewColInstruction("");
  };

  const handleRun = () => {
    if (!activeSource || columns.length === 0) return;
    onRunExtraction({
      sourceKind: activeSource.kind,
      sourceKey: activeSource.key,
      sourceLabel: activeSource.label,
      columns,
    });
  };

  return (
    <section class="prism-ext-drawer" aria-label={t("extraction.aria")}>
      <div class="prism-ann-head">
        <span class="prism-ann-head-title">
          <TableIcon size={13} />
          <span>{t("extraction.title")}</span>
          {table && (
            <span class="prism-ann-count">
              {table.completedCount}/{table.totalCount}
            </span>
          )}
        </span>
        <div class="prism-ann-head-actions">
          <button
            type="button"
            class="prism-icon-btn prism-ann-close"
            title={t("extraction.refreshTooltip")}
            onClick={onRefreshSources}
          >
            <RefreshIcon size={12} />
          </button>
          <button
            type="button"
            class="prism-icon-btn prism-ann-close"
            title={t("extraction.closeTooltip")}
            onClick={onClose}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      </div>

      <div class="prism-ext-controls">
        <div class="prism-ext-source-row">
          <PrismSelect
            size="sm"
            class="prism-ext-source-select"
            value={selectedSourceId}
            ariaLabel={t("extraction.sourceAria")}
            disabled={isRunning}
            placeholder={t("extraction.sourcePh")}
            options={
              sources.length === 0
                ? [{ value: "", label: t("extraction.sourcePh") }]
                : sources.map((src) => ({
                    value: src.id,
                    label: src.label,
                  }))
            }
            onChange={(val) => setSelectedSourceId(val)}
          />

          {isRunning ? (
            <button
              type="button"
              class="prism-btn-mini is-danger prism-btn-inline-icon"
              onClick={onCancelExtraction}
            >
              <StopIcon size={11} />
              <span>{t("common.stop")}</span>
            </button>
          ) : (
            <button
              type="button"
              class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
              disabled={!hasActiveProvider || !activeSource || columns.length === 0}
              onClick={handleRun}
            >
              <SparklesIcon size={11} />
              <span>{t("extraction.extract")}</span>
            </button>
          )}
        </div>

        <div class="prism-ext-cols-bar">
          <div class="prism-ext-col-chips">
            {columns.map((col) => (
              <span key={col.id} class="prism-ext-col-chip" title={col.instruction}>
                <span>{col.name}</span>
                {columns.length > 1 && !isRunning && (
                  <button
                    type="button"
                    class="prism-pill-remove"
                    title={t("composer.removeItem", { name: col.name })}
                    onClick={() => setColumns((prev) => prev.filter((c) => c.id !== col.id))}
                  >
                    <CloseIcon size={9} />
                  </button>
                )}
              </span>
            ))}
          </div>
          <button
            type="button"
            class="prism-link-btn"
            disabled={isRunning}
            onClick={() => setShowColumnEditor((v) => !v)}
          >
            {showColumnEditor ? t("common.done") : t("extraction.addColumns")}
          </button>
        </div>

        {showColumnEditor && !isRunning && (
          <div class="prism-ext-col-editor">
            <div class="prism-ext-add-col-row">
              <input
                type="text"
                class="prism-ann-input"
                placeholder={t("extraction.columnNamePh")}
                value={newColName}
                onInput={(e) => setNewColName((e.currentTarget as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddColumn();
                  }
                }}
              />
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                disabled={!newColName.trim()}
                onClick={handleAddColumn}
              >
                <PlusIcon size={11} />
                <span>{t("common.add")}</span>
              </button>
            </div>
            <input
              type="text"
              class="prism-ann-input"
              placeholder={t("extraction.columnInstPh")}
              value={newColInstruction}
              onInput={(e) => setNewColInstruction((e.currentTarget as HTMLInputElement).value)}
            />
            <div class="prism-ext-col-list">
              {columns.map((col) => (
                <div key={col.id} class="prism-ext-col-edit-row">
                  <input
                    type="text"
                    class="prism-ann-input prism-ext-col-name-in"
                    value={col.name}
                    onInput={(e) => {
                      const nextName = (e.currentTarget as HTMLInputElement).value;
                      setColumns((prev) =>
                        prev.map((c) => (c.id === col.id ? { ...c, name: nextName } : c)),
                      );
                    }}
                  />
                  <input
                    type="text"
                    class="prism-ann-input prism-ext-col-inst-in"
                    value={col.instruction}
                    onInput={(e) => {
                      const nextInst = (e.currentTarget as HTMLInputElement).value;
                      setColumns((prev) =>
                        prev.map((c) => (c.id === col.id ? { ...c, instruction: nextInst } : c)),
                      );
                    }}
                  />
                  {columns.length > 1 && (
                    <button
                      type="button"
                      class="prism-btn-mini is-danger"
                      title={t("extraction.deleteColumn")}
                      onClick={() => setColumns((prev) => prev.filter((c) => c.id !== col.id))}
                    >
                      <TrashIcon size={10} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {isRunning && table && (
          <div class="prism-index-progress-track">
            <div
              class="prism-index-progress-fill"
              style={{
                width: `${
                  table.totalCount > 0
                    ? Math.max(8, Math.round((table.completedCount / table.totalCount) * 100))
                    : 10
                }%`,
              }}
            />
          </div>
        )}
      </div>

      {table && table.rows.length > 0 ? (
        <>
          <div class="prism-ext-matrix-wrap">
            <table class="prism-ext-table">
              <thead>
                <tr>
                  <th class="is-paper-col">{t("extraction.paperCol")}</th>
                  {table.columns.map((col) => (
                    <th key={col.id}>{col.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row) => (
                  <tr key={row.itemKey}>
                    <td class="is-paper-col">
                      <div class="prism-ext-paper-name" title={row.paperTitle}>
                        {row.paperTitle}
                      </div>
                      <div class="prism-ext-paper-meta">
                        {row.year ? `${row.year} · ` : ""}
                        <span class={`prism-ext-status status-${row.status}`}>
                          {row.status === "extracting"
                            ? t("extraction.statusExtracting")
                            : row.status === "done"
                              ? t("extraction.statusDone")
                              : row.status === "error"
                                ? row.error || t("common.error")
                                : t("extraction.statusQueued")}
                        </span>
                      </div>
                    </td>
                    {table.columns.map((col) => {
                      const cell = row.cells[col.id];
                      return (
                        <td key={col.id}>
                          {cell ? (
                            <div class="prism-ext-cell">
                              <span>{cell.value}</span>
                              {cell.pageNumber && (
                                <button
                                  type="button"
                                  class="prism-ext-cit-btn"
                                  title={
                                    cell.quoteSnippet
                                      ? t("extraction.jumpToPageQuote", {
                                          page: cell.pageNumber,
                                          quote: cell.quoteSnippet,
                                        })
                                      : t("extraction.jumpToPage", { page: cell.pageNumber })
                                  }
                                  onClick={() =>
                                    onJumpToCitation({
                                      id: `${row.itemKey}-${col.id}`,
                                      itemKey: row.itemKey,
                                      attachmentKey: row.attachmentKey,
                                      pageNumber: cell.pageNumber!,
                                      pageIndex: Math.max(0, cell.pageNumber! - 1),
                                      quoteSnippet: cell.quoteSnippet ?? cell.value,
                                      paperTitle: row.paperTitle,
                                      label: `p. ${cell.pageNumber}`,
                                    })
                                  }
                                >
                                  p. {cell.pageNumber}
                                </button>
                              )}
                            </div>
                          ) : (
                            <span class="prism-ext-placeholder">
                              {row.status === "extracting" ? "…" : "—"}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div class="prism-ext-export-bar">
            <span class="prism-ext-export-label">{t("extraction.exportLabel")}</span>
            <button
              type="button"
              class="prism-ann-action-btn"
              disabled={isRunning}
              onClick={() => onExportTable(table, "csv")}
            >
              <DownloadIcon size={10} />
              <span>CSV</span>
            </button>
            <button
              type="button"
              class="prism-ann-action-btn"
              disabled={isRunning}
              onClick={() => onExportTable(table, "xlsx")}
            >
              <DownloadIcon size={10} />
              <span>Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              class="prism-ann-action-btn"
              disabled={isRunning}
              onClick={() => onExportTable(table, "markdown")}
            >
              <DownloadIcon size={10} />
              <span>Markdown</span>
            </button>
            <button
              type="button"
              class="prism-ann-action-btn"
              disabled={isRunning}
              onClick={() => onExportTable(table, "docx")}
            >
              <DownloadIcon size={10} />
              <span>Word (.docx)</span>
            </button>
            <button
              type="button"
              class="prism-ann-action-btn"
              disabled={isRunning}
              title={t("extraction.zoteroNoteTooltip")}
              onClick={() => {
                const { markdown, citations } = exportExtractionTableToMarkdown(table);
                onSaveTableAsNote({
                  title: table.title,
                  markdown,
                  standalone: true,
                  citations,
                });
              }}
            >
              <NoteIcon size={10} />
              <span>{t("extraction.zoteroNote")}</span>
            </button>
          </div>
        </>
      ) : (
        <div class="prism-ann-empty">{t("extraction.emptyHint")}</div>
      )}
    </section>
  );
}
