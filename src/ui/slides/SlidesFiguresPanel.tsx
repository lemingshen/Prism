/**
 * Figures & PDF Auto-Detection Panel:
 * - Extracted & saved paper figure gallery with quick assign (Split Figure or Full Exhibit)
 * - PDF page stepper with 1-click multi-signal Auto-Detect & green interactive figure overlays
 * - Optional manual drag-to-crop fine-tune fallback
 */

import type { JSX } from "preact";
import { useRef, useState } from "preact/hooks";
import type {
  PrismSlideDeck,
  SlideCropBox,
  SlideFigureCandidate,
  SlideItem,
} from "../../core/types";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CropIcon,
  SparklesIcon,
} from "../components/Icons";
import { PrismSelect } from "../components/PrismSelect";
import { useI18n } from "../i18nContext";

export interface SlidesFiguresPanelProps {
  deck: PrismSlideDeck;
  slide: SlideItem;
  pickerPaperKey: string;
  onPickerPaperKeyChange: (key: string) => void;
  pickerPage: number;
  pickerTotalPages: number;
  pickerDataUrl: string | null;
  pickerLoading: boolean;
  detectedPageFigures: SlideFigureCandidate[];
  autoDetecting: boolean;
  cropBox: SlideCropBox;
  onCropBoxChange: (box: SlideCropBox) => void;
  cropLabel: string;
  onCropLabelChange: (val: string) => void;
  cropping: boolean;
  onAssignFigure: (fig: SlideFigureCandidate, targetLayout?: "split-figure" | "figure-full") => void;
  onLoadPdfPage: (itemKey: string, pageNumber: number) => void;
  onAutoDetectPage: (itemKey: string, pageNumber: number) => void;
  onApplyManualCrop: () => void;
}

export function SlidesFiguresPanel(props: SlidesFiguresPanelProps): JSX.Element {
  const {
    deck,
    slide,
    pickerPaperKey,
    onPickerPaperKeyChange,
    pickerPage,
    pickerTotalPages,
    pickerDataUrl,
    pickerLoading,
    detectedPageFigures,
    autoDetecting,
    cropBox,
    onCropBoxChange,
    cropLabel,
    onCropLabelChange,
    cropping,
    onAssignFigure,
    onLoadPdfPage,
    onAutoDetectPage,
    onApplyManualCrop,
  } = props;
  const { t } = useI18n();
  const [manualCropOpen, setManualCropOpen] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);

  const handleCropPointerDown = (e: MouseEvent) => {
    if (!cropStageRef.current) return;
    const rect = cropStageRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setDragStart({ x: nx, y: ny });
    onCropBoxChange({ x: nx, y: ny, w: 0.04, h: 0.04 });
  };

  const handleCropPointerMove = (e: MouseEvent) => {
    if (!dragStart || !cropStageRef.current) return;
    const rect = cropStageRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    onCropBoxChange({
      x: Math.min(dragStart.x, nx),
      y: Math.min(dragStart.y, ny),
      w: Math.max(0.05, Math.abs(nx - dragStart.x)),
      h: Math.max(0.05, Math.abs(ny - dragStart.y)),
    });
  };

  return (
    <div class="prism-slides-inspector-body">
      <div class="prism-slides-section-lbl">{t("slides.extractedFiguresLabel")}</div>
      {deck.figures.length === 0 ? (
        <div class="prism-slides-empty-hint">{t("slides.noFiguresYet")}</div>
      ) : (
        <div class="prism-slides-fig-gallery">
          {deck.figures.map((fig) => {
            const isAssigned = slide.figureRefId === fig.id;
            return (
              <div
                key={fig.id}
                class={`prism-slides-fig-card${isAssigned ? " is-active" : ""}`}
                onClick={() => onAssignFigure(fig)}
              >
                {fig.dataUrl && (
                  <img src={fig.dataUrl} alt={fig.label} class="prism-slides-fig-thumb" />
                )}
                <div class="prism-slides-fig-meta">
                  <strong>{fig.label}</strong>
                  <span>p. {fig.pageNumber}</span>
                </div>
                <div class="prism-slides-fig-card-btns" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    class="prism-slides-fig-mini-btn"
                    title="Assign as Split Figure"
                    onClick={() => onAssignFigure(fig, "split-figure")}
                  >
                    Split
                  </button>
                  <button
                    type="button"
                    class="prism-slides-fig-mini-btn"
                    title="Assign as Full Exhibit"
                    onClick={() => onAssignFigure(fig, "figure-full")}
                  >
                    Full
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div class="prism-slides-recrop-section">
        <div class="prism-slides-section-lbl">{t("slides.recropFromPdfLabel")}</div>
        <div class="prism-slides-recrop-controls">
          {deck.sourcePapers.length > 1 && (
            <div class="prism-field">
              <PrismSelect
                value={pickerPaperKey || deck.sourcePapers[0]?.itemKey || ""}
                options={deck.sourcePapers.map((p) => ({
                  value: p.itemKey,
                  label: p.title.slice(0, 48),
                }))}
                onChange={(val) => {
                  onPickerPaperKeyChange(val);
                  onLoadPdfPage(val, 1);
                }}
              />
            </div>
          )}
          <div class="prism-slides-page-stepper">
            <button
              type="button"
              class="prism-slides-mini-icon"
              disabled={pickerPage <= 1 || pickerLoading || autoDetecting}
              onClick={() =>
                onLoadPdfPage(
                  pickerPaperKey || deck.sourcePapers[0]?.itemKey || "",
                  pickerPage - 1,
                )
              }
            >
              <ChevronLeftIcon size={12} />
            </button>
            <span>
              p. {pickerPage} / {pickerTotalPages}
            </span>
            <button
              type="button"
              class="prism-slides-mini-icon"
              disabled={pickerPage >= pickerTotalPages || pickerLoading || autoDetecting}
              onClick={() =>
                onLoadPdfPage(
                  pickerPaperKey || deck.sourcePapers[0]?.itemKey || "",
                  pickerPage + 1,
                )
              }
            >
              <ChevronRightIcon size={12} />
            </button>
            <button
              type="button"
              class="prism-preview-btn is-sm is-primary"
              disabled={autoDetecting || pickerLoading}
              onClick={() =>
                onAutoDetectPage(
                  pickerPaperKey || deck.sourcePapers[0]?.itemKey || "",
                  pickerPage,
                )
              }
            >
              <SparklesIcon size={11} />
              <span>
                {autoDetecting ? t("slides.autoDetectingBtn") : t("slides.autoDetectPageBtn")}
              </span>
            </button>
            <button
              type="button"
              class="prism-preview-btn is-sm"
              disabled={pickerLoading || autoDetecting}
              onClick={() =>
                onLoadPdfPage(
                  pickerPaperKey || deck.sourcePapers[0]?.itemKey || "",
                  pickerPage,
                )
              }
            >
              {pickerLoading ? "…" : t("slides.loadPageBtn")}
            </button>
          </div>

          {pickerDataUrl && (
            <>
              {detectedPageFigures.length > 0 && !manualCropOpen && (
                <div class="prism-slides-detected-hint">{t("slides.clickDetectedHint")}</div>
              )}

              <div
                ref={cropStageRef}
                class={`prism-slides-recrop-stage${manualCropOpen ? " is-manual" : ""}`}
                onMouseDown={manualCropOpen ? handleCropPointerDown : undefined}
                onMouseMove={manualCropOpen ? handleCropPointerMove : undefined}
                onMouseUp={() => setDragStart(null)}
                onMouseLeave={() => setDragStart(null)}
              >
                <img src={pickerDataUrl} alt={`PDF page ${pickerPage}`} class="prism-slides-recrop-img" />

                {!manualCropOpen &&
                  detectedPageFigures.map((fig) =>
                    fig.cropBox ? (
                      <button
                        key={fig.id}
                        type="button"
                        class="prism-slides-detected-box"
                        style={{
                          left: `${fig.cropBox.x * 100}%`,
                          top: `${fig.cropBox.y * 100}%`,
                          width: `${fig.cropBox.w * 100}%`,
                          height: `${fig.cropBox.h * 100}%`,
                        }}
                        title={`${fig.label}: ${fig.caption}`}
                        onClick={() => onAssignFigure(fig)}
                      >
                        <span class="prism-slides-detected-tag">{fig.label}</span>
                      </button>
                    ) : null,
                  )}

                {manualCropOpen && (
                  <div
                    class="prism-slides-recrop-rect"
                    style={{
                      left: `${cropBox.x * 100}%`,
                      top: `${cropBox.y * 100}%`,
                      width: `${cropBox.w * 100}%`,
                      height: `${cropBox.h * 100}%`,
                    }}
                  />
                )}
              </div>

              <button
                type="button"
                class="prism-preview-btn is-sm"
                onClick={() => setManualCropOpen((v) => !v)}
              >
                <CropIcon size={11} />
                <span>{t("slides.manualFineTuneToggle")}</span>
              </button>

              {manualCropOpen && (
                <>
                  <div class="prism-slides-crop-presets">
                    <button
                      type="button"
                      class="prism-preview-btn is-sm"
                      onClick={() => onCropBoxChange({ x: 0.05, y: 0.06, w: 0.9, h: 0.44 })}
                    >
                      {t("slides.cropTopHalf")}
                    </button>
                    <button
                      type="button"
                      class="prism-preview-btn is-sm"
                      onClick={() => onCropBoxChange({ x: 0.05, y: 0.5, w: 0.9, h: 0.44 })}
                    >
                      {t("slides.cropBottomHalf")}
                    </button>
                    <button
                      type="button"
                      class="prism-preview-btn is-sm"
                      onClick={() => onCropBoxChange({ x: 0.04, y: 0.04, w: 0.92, h: 0.92 })}
                    >
                      {t("slides.cropFullPage")}
                    </button>
                  </div>
                  <input
                    type="text"
                    class="prism-slides-input"
                    value={cropLabel}
                    placeholder={t("slides.cropLabelPlaceholder")}
                    onInput={(e) => onCropLabelChange((e.target as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="prism-preview-btn is-sm is-primary"
                    disabled={cropping}
                    onClick={onApplyManualCrop}
                  >
                    <CropIcon size={12} />
                    <span>{cropping ? "…" : t("slides.applyCropBtn")}</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
