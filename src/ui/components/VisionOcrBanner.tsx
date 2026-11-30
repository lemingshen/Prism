import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { createTranslator, type ResolvedUiLocale } from "../../core/i18n";
import { OCR_CONFIRMATION_PAGE_THRESHOLD, parseOcrPageRange } from "../../core/pdfOcr";
import { formatSpendUsd } from "../../core/spendTracker";
import type { PdfOcrStatusSnapshot } from "../../core/types";
import { CloseIcon, EyeIcon, ShieldCheckIcon, SparklesIcon } from "./Icons";

interface VisionOcrBannerProps {
  status: PdfOcrStatusSnapshot | null;
  locale: ResolvedUiLocale;
  confirmOpen: boolean;
  forceRerun?: boolean;
  dismissed?: boolean;
  onDismissBanner: () => void;
  onOpenConfirm: (forceRerun?: boolean) => void;
  onCloseConfirm: () => void;
  onStartOcr: (options: {
    pageNumbers?: number[];
    forceRerun?: boolean;
    overrideProviderId?: string;
    overrideModel?: string;
  }) => void;
  onPauseOcr: () => void;
  onCancelOcr: () => void;
  onOpenProvidersSettings: () => void;
}

export function VisionOcrBanner({
  status,
  locale,
  confirmOpen,
  forceRerun = false,
  dismissed = false,
  onDismissBanner,
  onOpenConfirm,
  onCloseConfirm,
  onStartOcr,
  onPauseOcr,
  onCancelOcr,
  onOpenProvidersSettings,
}: VisionOcrBannerProps): JSX.Element | null {
  const tr = createTranslator(locale);
  const [rangeMode, setRangeMode] = useState<"all" | "flagged" | "custom">("all");
  const [customRange, setCustomRange] = useState<string>("");

  useEffect(() => {
    if (!status) return;
    setRangeMode("all");
    setCustomRange(`1-${Math.max(1, status.totalPages)}`);
  }, [status?.attachmentKey, status?.totalPages]);

  const selectedPages = useMemo(() => {
    if (!status) return [];
    const total = Math.max(1, status.totalPages);
    if (rangeMode === "flagged" && status.flaggedPages.length > 0) {
      return status.flaggedPages;
    }
    if (rangeMode === "custom") {
      return parseOcrPageRange(customRange, total);
    }
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }, [customRange, rangeMode, status]);

  if (!status) return null;

  // 1. Privacy Guardrail block for protected/confidential PDFs (FR-15.2)
  if (status.privacyBlocked) {
    const blocked = status.privacyBlocked;
    const matchedNames = blocked.matches
      .slice(0, 2)
      .map((m) => {
        const tags = m.matchedTags.map((tg) => `#${tg}`);
        const cols = (m.matchedCollectionNames ?? m.matchedCollectionKeys).map((c) => `[${c}]`);
        const labels = [...tags, ...cols].join(", ");
        return labels ? `"${m.title}" (${labels})` : `"${m.title}"`;
      })
      .join("; ");

    return (
      <div class="prism-ocr-privacy-card" role="alert">
        <div class="prism-ocr-privacy-head">
          <span class="prism-ocr-privacy-icon" aria-hidden="true">
            <ShieldCheckIcon size={13} />
          </span>
          <span class="prism-ocr-privacy-title">{tr("ocr.privacyBlockedTitle")}</span>
          <button
            type="button"
            class="prism-spend-alert-dismiss"
            aria-label={tr("common.close")}
            onClick={onDismissBanner}
          >
            <CloseIcon size={11} />
          </button>
        </div>
        <div class="prism-ocr-privacy-body">
          {tr("ocr.privacyBlockedDesc", {
            provider: `${blocked.providerName} · ${blocked.model}`,
            details: matchedNames || status.paperTitle || status.itemKey,
          })}
        </div>
        <div class="prism-ocr-privacy-actions">
          {blocked.localVisionOptions.length > 0 ? (
            blocked.localVisionOptions.slice(0, 3).map((opt) => (
              <button
                key={`${opt.profileId}::${opt.model}`}
                type="button"
                class="prism-btn-primary prism-btn-xs"
                onClick={() =>
                  onStartOcr({
                    pageNumbers: selectedPages.length > 0 ? selectedPages : undefined,
                    forceRerun,
                    overrideProviderId: opt.profileId,
                    overrideModel: opt.model,
                  })
                }
              >
                {tr("ocr.runWithLocalModel", {
                  name: `${opt.providerName} · ${opt.model}`,
                })}
              </button>
            ))
          ) : (
            <button
              type="button"
              class="prism-btn-primary prism-btn-xs"
              onClick={onOpenProvidersSettings}
            >
              {tr("ocr.configureLocalVision")}
            </button>
          )}
        </div>
      </div>
    );
  }

  // 2. Live Running / Paused / Cancelled / Error progress bar
  if (
    status.jobState === "running" ||
    status.jobState === "paused" ||
    (status.jobState === "cancelled" && !dismissed) ||
    (status.jobState === "error" && !dismissed)
  ) {
    const targetTotal = Math.max(1, status.targetTotalPages ?? status.totalPages);
    const done = Math.min(targetTotal, status.completedInRun ?? status.cachedPageCount);
    const isEmbedding = Boolean(status.embeddingInProgress);
    const pct = isEmbedding ? 100 : Math.max(4, Math.min(100, Math.round((done / targetTotal) * 100)));
    const isRunning = status.jobState === "running";
    const isPaused = status.jobState === "paused";
    const isCancelled = status.jobState === "cancelled";
    const isError = status.jobState === "error";

    return (
      <div class={`prism-ocr-progress-bar state-${status.jobState}`} role="status">
        <div class="prism-ocr-progress-head">
          <div class="prism-ocr-progress-title-group">
            <SparklesIcon size={12} />
            <span class="prism-ocr-progress-label">
              {isRunning && isEmbedding
                ? tr("ocr.embeddingProgress")
                : isRunning
                  ? tr("ocr.runningProgress", {
                      current: status.currentPage ?? Math.min(targetTotal, done + 1),
                      total: targetTotal,
                    })
                  : isPaused
                    ? tr("ocr.pausedProgress", { done: status.cachedPageCount, total: status.totalPages })
                    : isCancelled
                      ? tr("ocr.cancelledProgress", {
                          done: status.cachedPageCount,
                          total: status.totalPages,
                        })
                      : tr("ocr.errorTitle")}
            </span>
          </div>
          <div class="prism-ocr-progress-actions">
            {isRunning && !isEmbedding && (
              <>
                <button type="button" class="prism-ocr-mini-btn" onClick={onPauseOcr}>
                  {tr("ocr.pause")}
                </button>
                <button type="button" class="prism-ocr-mini-btn is-danger" onClick={onCancelOcr}>
                  {tr("common.cancel")}
                </button>
              </>
            )}
            {(isPaused || isCancelled || isError) && status.cachedPageCount < status.totalPages && (
              <button
                type="button"
                class="prism-ocr-mini-btn is-primary"
                onClick={() => onStartOcr({ forceRerun: false })}
              >
                {status.cachedPageCount > 0 ? tr("ocr.resume") : tr("ocr.retry")}
              </button>
            )}
            {!isRunning && (
              <button
                type="button"
                class="prism-spend-alert-dismiss"
                aria-label={tr("common.close")}
                onClick={onDismissBanner}
              >
                <CloseIcon size={11} />
              </button>
            )}
          </div>
        </div>

        {(isRunning || isPaused) && (
          <div class="prism-ocr-progress-track" aria-hidden="true">
            <div class="prism-ocr-progress-fill" style={{ width: `${pct}%` }} />
          </div>
        )}

        {isError && status.error && <div class="prism-ocr-error-detail">{status.error}</div>}
        {!isError && status.resolvedVisionLabel && (
          <div class="prism-ocr-progress-sub">
            {status.resolvedVisionLabel}
            {status.cachedPageCount > 0 && !isRunning
              ? ` · ${tr("ocr.partialSavedHint", {
                  nextPage: Math.min(status.totalPages, status.cachedPageCount + 1),
                })}`
              : ""}
          </div>
        )}
      </div>
    );
  }

  // 3. Cost & Page Range Confirmation Popover (> 5 pages, /ocr, right-click, or re-run)
  if (confirmOpen) {
    const pagesToRun = selectedPages.length;
    const effectiveCost =
      typeof status.estimatedCostUsd === "number" && status.totalPages > 0
        ? (status.estimatedCostUsd * pagesToRun) /
          Math.max(1, status.totalPages - (forceRerun ? 0 : status.cachedPageCount))
        : undefined;
    const showFlaggedOption =
      status.flaggedPages.length > 0 && status.flaggedPages.length < status.totalPages;

    return (
      <div class="prism-ocr-confirm-card" role="dialog" aria-label={tr("ocr.confirmTitle")}>
        <div class="prism-ocr-confirm-head">
          <div class="prism-ocr-confirm-title-group">
            <EyeIcon size={13} />
            <span class="prism-ocr-confirm-title">
              {forceRerun ? tr("ocr.rerunTitle") : tr("ocr.confirmTitle")}
            </span>
          </div>
          <button
            type="button"
            class="prism-spend-alert-dismiss"
            aria-label={tr("common.close")}
            onClick={onCloseConfirm}
          >
            <CloseIcon size={11} />
          </button>
        </div>

        <div class="prism-ocr-confirm-meta">
          <span>
            {tr("ocr.confirmMeta", {
              pages: pagesToRun,
              model: status.resolvedVisionLabel ?? tr("ocr.noVisionModel"),
            })}
          </span>
          {status.resolvedVisionLabel && (
            <span class="prism-ocr-cost-pill">
              {status.resolvedVisionIsLocal
                ? tr("ocr.costLocalFree")
                : typeof effectiveCost === "number" && effectiveCost > 0
                  ? tr("ocr.costEstimate", { cost: formatSpendUsd(effectiveCost) })
                  : tr("ocr.costUnknown")}
            </span>
          )}
        </div>

        <div class="prism-ocr-range-row">
          <button
            type="button"
            class={`prism-ocr-range-pill ${rangeMode === "all" ? "is-active" : ""}`}
            onClick={() => setRangeMode("all")}
          >
            {tr("ocr.rangeAll", { count: status.totalPages })}
          </button>
          {showFlaggedOption && (
            <button
              type="button"
              class={`prism-ocr-range-pill ${rangeMode === "flagged" ? "is-active" : ""}`}
              onClick={() => setRangeMode("flagged")}
            >
              {tr("ocr.rangeFlagged", { count: status.flaggedPages.length })}
            </button>
          )}
          <button
            type="button"
            class={`prism-ocr-range-pill ${rangeMode === "custom" ? "is-active" : ""}`}
            onClick={() => setRangeMode("custom")}
          >
            {tr("ocr.rangeCustom")}
          </button>
        </div>

        {rangeMode === "custom" && (
          <input
            type="text"
            class="prism-ocr-range-input"
            value={customRange}
            placeholder="1-5, 8, 10-12"
            onInput={(e) => setCustomRange((e.currentTarget as HTMLInputElement).value)}
          />
        )}

        <div class="prism-ocr-confirm-actions">
          <button
            type="button"
            class="prism-btn-primary prism-btn-xs"
            disabled={pagesToRun === 0 || !status.resolvedVisionLabel}
            onClick={() => {
              onCloseConfirm();
              onStartOcr({
                pageNumbers: selectedPages,
                forceRerun,
              });
            }}
          >
            {tr("ocr.startBtn", { count: pagesToRun })}
          </button>
          {!status.resolvedVisionLabel && (
            <button
              type="button"
              class="prism-btn-mini"
              onClick={() => {
                onCloseConfirm();
                onOpenProvidersSettings();
              }}
            >
              {tr("ocr.configureVisionBtn")}
            </button>
          )}
          <button type="button" class="prism-btn-mini" onClick={onCloseConfirm}>
            {tr("common.cancel")}
          </button>
        </div>
      </div>
    );
  }

  // 4. Non-intrusive Scanned / Garbled Detection Banner (FR-15.2)
  if (!dismissed && status.needsOcr && status.cachedPageCount === 0) {
    const pagesCount = status.totalPages;
    const handleBannerRun = () => {
      if (pagesCount > OCR_CONFIRMATION_PAGE_THRESHOLD || !status.resolvedVisionLabel) {
        onOpenConfirm(false);
      } else {
        onStartOcr({ forceRerun: false });
      }
    };

    return (
      <div class="prism-ocr-banner" role="status">
        <span class="prism-ocr-banner-icon" aria-hidden="true">
          <EyeIcon size={12} />
        </span>
        <span class="prism-ocr-banner-text">
          {status.reason === "garbled_math"
            ? tr("ocr.detectedGarbledBanner", { pages: pagesCount })
            : tr("ocr.detectedScannedBanner", { pages: pagesCount })}
        </span>
        <button type="button" class="prism-ocr-banner-cta" onClick={handleBannerRun}>
          {tr("ocr.runAction")}
        </button>
        <button
          type="button"
          class="prism-spend-alert-dismiss"
          aria-label={tr("common.close")}
          title={tr("common.close")}
          onClick={onDismissBanner}
        >
          <CloseIcon size={11} />
        </button>
      </div>
    );
  }

  return null;
}
