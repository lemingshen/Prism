import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { estimatePaperTriageCostLabel } from "../../core/paperTriage";
import type {
  PaperTriageOptions,
  PaperTriagePreflightPayload,
  PaperTriageProgress,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  ClipboardCheckIcon,
  CloseIcon,
  ShieldCheckIcon,
  StopIcon,
  ZapIcon,
} from "./Icons";

interface PaperTriageCardProps {
  preflight: PaperTriagePreflightPayload | null;
  progress: PaperTriageProgress | null;
  onStart: (options: PaperTriageOptions) => void;
  onCancel: () => void;
  onDismiss: () => void;
}

export function PaperTriageCard({
  preflight,
  progress,
  onStart,
  onCancel,
  onDismiss,
}: PaperTriageCardProps): JSX.Element | null {
  const { t } = useI18n();
  const [options, setOptions] = useState<PaperTriageOptions>(
    () =>
      preflight?.defaultOptions ?? {
        auditMetadata: true,
        detectScannedPdf: true,
        generateBriefs: true,
        suggestTagsCollections: true,
      },
  );
  const [showPaperList, setShowPaperList] = useState(false);

  useEffect(() => {
    if (preflight?.defaultOptions) {
      setOptions({ ...preflight.defaultOptions });
      setShowPaperList(false);
    }
  }, [preflight?.requestId]);

  const protectedCount = useMemo(
    () => (preflight?.items ?? []).filter((it) => it.isProtected).length,
    [preflight],
  );
  const freshBriefCount = useMemo(
    () => (preflight?.items ?? []).filter((it) => it.hasFreshBrief).length,
    [preflight],
  );
  const liveCostLabel = useMemo(() => {
    if (!preflight) return "";
    return estimatePaperTriageCostLabel({
      itemCount: preflight.items.length,
      briefsToGenerate: Math.max(0, preflight.items.length - freshBriefCount),
      protectedCount,
      options,
      isLocalProvider: Boolean(preflight.activeProviderIsLocal),
    });
  }, [preflight, freshBriefCount, protectedCount, options]);

  if (!preflight && !progress) return null;

  const isRunning = Boolean(progress);
  const anySelected =
    options.auditMetadata ||
    options.detectScannedPdf ||
    options.generateBriefs ||
    options.suggestTagsCollections;

  const pct =
    progress && progress.totalItems > 0
      ? Math.min(100, Math.round((progress.completedItems / progress.totalItems) * 100))
      : 0;

  return (
    <section class="prism-triage-card" aria-label={t("triage.title")}>
      <div class="prism-triage-head">
        <div class="prism-triage-head-left">
          <span class="prism-triage-icon">
            <ClipboardCheckIcon size={14} />
          </span>
          <div class="prism-triage-head-meta">
            <span class="prism-triage-title">
              {isRunning
                ? t("triage.runningTitle")
                : t("triage.preflightTitle", { count: preflight?.items.length ?? 0 })}
            </span>
            {preflight && !isRunning && (
              <span class="prism-triage-sub">
                <ZapIcon size={10} />
                <span>{liveCostLabel}</span>
                {preflight.activeModel && <span> · {preflight.activeModel}</span>}
              </span>
            )}
          </div>
        </div>
        {!isRunning && (
          <button
            type="button"
            class="prism-icon-btn"
            title={t("common.close")}
            aria-label={t("common.close")}
            onClick={onDismiss}
          >
            <CloseIcon size={13} />
          </button>
        )}
      </div>

      {isRunning && progress ? (
        <div class="prism-triage-progress-body">
          <div class="prism-triage-progress-msg">{progress.message}</div>
          <div class="prism-triage-progress-track" role="progressbar" aria-valuenow={pct}>
            <div class="prism-triage-progress-fill" style={{ width: `${Math.max(8, pct)}%` }} />
          </div>
          <div class="prism-triage-actions">
            <button
              type="button"
              class="prism-btn prism-btn-ghost prism-triage-stop-btn"
              onClick={onCancel}
            >
              <StopIcon size={12} />
              <span>{t("triage.stopBtn")}</span>
            </button>
          </div>
        </div>
      ) : (
        preflight && (
          <div class="prism-triage-body">
            {protectedCount > 0 && (
              <div class="prism-triage-privacy-note">
                <ShieldCheckIcon size={12} />
                <span>
                  {preflight.hasLocalProvider || preflight.activeProviderIsLocal
                    ? t("triage.privacyLocalNotice", { count: protectedCount })
                    : t("triage.privacySkipNotice", { count: protectedCount })}
                </span>
              </div>
            )}

            <div class="prism-triage-checklist">
              <label class="prism-triage-check-row">
                <input
                  type="checkbox"
                  checked={options.auditMetadata}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      auditMetadata: (e.currentTarget as HTMLInputElement).checked,
                    }))
                  }
                />
                <span>{t("triage.optMetadata")}</span>
              </label>
              <label class="prism-triage-check-row">
                <input
                  type="checkbox"
                  checked={options.detectScannedPdf}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      detectScannedPdf: (e.currentTarget as HTMLInputElement).checked,
                    }))
                  }
                />
                <span>{t("triage.optScannedPdf")}</span>
              </label>
              <label class="prism-triage-check-row">
                <input
                  type="checkbox"
                  checked={options.generateBriefs}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      generateBriefs: (e.currentTarget as HTMLInputElement).checked,
                    }))
                  }
                />
                <span>
                  {freshBriefCount > 0
                    ? t("triage.optBriefsWithFresh", { fresh: freshBriefCount })
                    : t("triage.optBriefs")}
                </span>
              </label>
              <label class="prism-triage-check-row">
                <input
                  type="checkbox"
                  checked={options.suggestTagsCollections}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      suggestTagsCollections: (e.currentTarget as HTMLInputElement).checked,
                    }))
                  }
                />
                <span>{t("triage.optTagsCollections")}</span>
              </label>
            </div>

            <button
              type="button"
              class="prism-triage-papers-toggle"
              onClick={() => setShowPaperList((v) => !v)}
            >
              {showPaperList
                ? t("triage.hidePapers", { count: preflight.items.length })
                : t("triage.showPapers", { count: preflight.items.length })}
            </button>

            {showPaperList && (
              <ul class="prism-triage-paper-list">
                {preflight.items.map((it) => (
                  <li key={it.itemKey} class="prism-triage-paper-item">
                    <span class="prism-triage-paper-title" title={it.title}>
                      {it.isProtected ? "🔒 " : ""}
                      {it.title}
                    </span>
                    <span class="prism-triage-paper-badges">
                      {it.hasFreshBrief && (
                        <span class="prism-triage-mini-badge is-ok">{t("triage.briefFreshBadge")}</span>
                      )}
                      {!it.hasPdf && (
                        <span class="prism-triage-mini-badge">{t("triage.noPdfBadge")}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <div class="prism-triage-actions">
              <button
                type="button"
                class="prism-btn prism-btn-primary"
                disabled={!anySelected}
                onClick={() => onStart(options)}
              >
                {t("triage.startBtn")}
              </button>
              <button type="button" class="prism-btn prism-btn-ghost" onClick={onDismiss}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        )
      )}
    </section>
  );
}
