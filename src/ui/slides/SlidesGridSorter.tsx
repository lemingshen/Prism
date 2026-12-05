/**
 * Keynote / Figma Slides–inspired Light-Table Grid Sorter view.
 * Supports HTML5 drag-and-drop reordering, per-slide speaking-time & quality indicators,
 * quick duplicate/delete, and double-click to jump straight to editing any slide.
 */

import type { JSX } from "preact";
import { useState } from "preact/hooks";
import type { PrismSlideDeck, SlideQualityIssue } from "../../core/types";
import { CopyIcon, PlusIcon, TrashIcon } from "../components/Icons";
import { useI18n } from "../i18nContext";
import { SlideCanvas } from "./SlideCanvas";
import { getSlideSpeakingBadge, LAYOUT_META } from "./slideCanvasUtils";

export interface SlidesGridSorterProps {
  deck: PrismSlideDeck;
  activeSlideIndex: number;
  issuesBySlideId: Map<string, SlideQualityIssue[]>;
  onSelectSlide: (index: number, openEditor?: boolean) => void;
  onReorderSlide: (fromIndex: number, toIndex: number) => void;
  onDuplicateSlide: (index: number) => void;
  onDeleteSlide: (index: number) => void;
  onAddSlide: () => void;
}

export function SlidesGridSorter(props: SlidesGridSorterProps): JSX.Element {
  const {
    deck,
    activeSlideIndex,
    issuesBySlideId,
    onSelectSlide,
    onReorderSlide,
    onDuplicateSlide,
    onDeleteSlide,
    onAddSlide,
  } = props;
  const { t } = useI18n();
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  return (
    <div class="prism-slides-grid-sorter">
      <div class="prism-slides-grid-sorter-bar">
        <div class="prism-slides-grid-sorter-hint">{t("slides.gridSorterHint")}</div>
        <button
          type="button"
          class="prism-preview-btn is-sm is-primary"
          onClick={onAddSlide}
        >
          <PlusIcon size={12} />
          <span>{t("slides.addSlideBtn")}</span>
        </button>
      </div>

      <div class="prism-slides-grid-cards">
        {deck.slides.map((slide, idx) => {
          const isActive = idx === activeSlideIndex;
          const slideIssues = issuesBySlideId.get(slide.id) ?? [];
          const hasWarn = slideIssues.some((i) => i.severity === "warn");
          const isDropTarget = dropTargetIndex === idx && dragIndex !== null && dragIndex !== idx;

          return (
            <div
              key={slide.id}
              draggable
              class={`prism-slides-grid-card${isActive ? " is-active" : ""}${dragIndex === idx ? " is-dragging" : ""}${isDropTarget ? " is-drop-target" : ""}`}
              onDragStart={(e) => {
                setDragIndex(idx);
                e.dataTransfer?.setData("text/plain", String(idx));
                if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (dropTargetIndex !== idx) setDropTargetIndex(idx);
              }}
              onDragLeave={() => {
                if (dropTargetIndex === idx) setDropTargetIndex(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== idx) {
                  onReorderSlide(dragIndex, idx);
                }
                setDragIndex(null);
                setDropTargetIndex(null);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDropTargetIndex(null);
              }}
              onClick={() => onSelectSlide(idx, false)}
              onDblClick={() => onSelectSlide(idx, true)}
            >
              <div class="prism-slides-grid-card-head">
                <span class="prism-slides-grid-num">
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <span class="prism-slides-grid-layout-tag">
                  {LAYOUT_META[slide.layout]?.shortLabel ?? slide.layout}
                </span>
                <span class="prism-slides-grid-pace">{getSlideSpeakingBadge(slide)}</span>
                {slideIssues.length > 0 && (
                  <span
                    class={`prism-slides-grid-issue-dot${hasWarn ? " is-warn" : " is-info"}`}
                    title={slideIssues.map((i) => i.message).join("\n")}
                  >
                    {slideIssues.length}
                  </span>
                )}
                <div class="prism-slides-grid-card-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    class="prism-slides-mini-icon"
                    title={t("slides.duplicateSlide")}
                    onClick={() => onDuplicateSlide(idx)}
                  >
                    <CopyIcon size={11} />
                  </button>
                  <button
                    type="button"
                    class="prism-slides-mini-icon is-danger"
                    title={t("common.delete")}
                    disabled={deck.slides.length <= 1}
                    onClick={() => onDeleteSlide(idx)}
                  >
                    <TrashIcon size={11} />
                  </button>
                </div>
              </div>

              <div class="prism-slides-grid-thumb">
                <SlideCanvas
                  slide={slide}
                  deck={deck}
                  slideIndex={idx}
                  totalSlides={deck.slides.length}
                  mini
                />
              </div>

              <div class="prism-slides-grid-card-title" title={slide.title}>
                {slide.title}
              </div>
            </div>
          );
        })}

        <button
          type="button"
          class="prism-slides-grid-add-card"
          onClick={onAddSlide}
        >
          <PlusIcon size={20} />
          <span>{t("slides.addSlideBtn")}</span>
        </button>
      </div>
    </div>
  );
}
