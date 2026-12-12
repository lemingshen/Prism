import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { DiagnosticsReportSnapshot } from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  MailIcon,
  RefreshIcon,
  ShieldCheckIcon,
} from "./Icons";

interface DiagnosticsReportModalProps {
  open: boolean;
  loading: boolean;
  report: DiagnosticsReportSnapshot | null;
  onClose: () => void;
  onRefresh: () => void;
  onCopy: (markdown: string) => void;
  onOpenFeedback?: () => void;
}

export function DiagnosticsReportModal({
  open,
  loading,
  report,
  onClose,
  onRefresh,
  onCopy,
  onOpenFeedback,
}: DiagnosticsReportModalProps): JSX.Element | null {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const generatedTimeLabel = report?.generatedAt
    ? (() => {
        const d = new Date(report.generatedAt);
        return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      })()
    : "";

  const handleCopyClick = () => {
    if (!report?.markdown) return;
    onCopy(report.markdown);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      class="prism-diagnostics-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        class="prism-diagnostics-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("diagnostics.modalTitle")}
      >
        <div class="prism-diagnostics-modal-head">
          <div class="prism-diagnostics-modal-title-wrap">
            <span class="prism-diagnostics-modal-title">{t("diagnostics.modalTitle")}</span>
            <span class="prism-diagnostics-modal-sub">
              {t("diagnostics.modalSubtitle")}
              {generatedTimeLabel ? ` · ${generatedTimeLabel}` : ""}
            </span>
          </div>
          <button
            type="button"
            class="prism-icon-btn"
            aria-label={t("common.close")}
            title={t("common.close")}
            onClick={onClose}
          >
            <CloseIcon size={14} />
          </button>
        </div>

        {report && (
          <div class="prism-diagnostics-summary-bar">
            <span class="prism-diagnostics-chip">
              Prism v{report.summary.prismVersion}
            </span>
            <span class="prism-diagnostics-chip">
              Zotero {report.summary.zoteroVersion}
            </span>
            <span class="prism-diagnostics-chip">
              {t("diagnostics.chipProviders", { count: report.summary.providerCount })}
            </span>
            <span class="prism-diagnostics-chip is-ok">
              {t("diagnostics.chipFileCache", {
                entries: report.summary.fileCacheEntries,
                hits: report.summary.fileCacheHits,
              })}
            </span>
            <span class="prism-diagnostics-chip">
              {t("diagnostics.chipSemantic", { count: report.summary.semanticChunks })}
            </span>
            {report.summary.betterNotesInstalled && (
              <span class="prism-diagnostics-chip is-ok">
                {t("diagnostics.chipBetterNotes")}
              </span>
            )}
            <span class="prism-diagnostics-chip">
              {t("diagnostics.chipPrivacy", {
                count: report.summary.privacyProtectedRulesCount,
              })}
            </span>
          </div>
        )}

        <div class="prism-diagnostics-body">
          <div class="prism-diagnostics-privacy-strip">
            <ShieldCheckIcon size={13} class="prism-prefs-trust-icon" />
            <span>{t("diagnostics.redactionGuarantee")}</span>
          </div>

          {loading && !report ? (
            <div class="prism-diagnostics-loading">{t("diagnostics.loading")}</div>
          ) : report ? (
            <pre class="prism-diagnostics-pre">{report.markdown}</pre>
          ) : (
            <div class="prism-diagnostics-loading">{t("diagnostics.unavailable")}</div>
          )}
        </div>

        <div class="prism-diagnostics-modal-foot">
          <div class="prism-diagnostics-foot-group">
            <button
              type="button"
              class="prism-btn-secondary prism-btn-inline-icon"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshIcon size={12} />
              <span>{t("diagnostics.refreshBtn")}</span>
            </button>
            {onOpenFeedback && (
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                onClick={() => {
                  onClose();
                  onOpenFeedback();
                }}
              >
                <MailIcon size={12} />
                <span>{t("diagnostics.openFeedbackBtn")}</span>
              </button>
            )}
          </div>
          <div class="prism-diagnostics-foot-group">
            <button
              type="button"
              class="prism-btn-primary prism-btn-inline-icon"
              disabled={!report?.markdown}
              onClick={handleCopyClick}
            >
              {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
              <span>{copied ? t("common.copied") : t("diagnostics.copyMarkdownBtn")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
