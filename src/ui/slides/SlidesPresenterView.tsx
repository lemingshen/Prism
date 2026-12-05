/**
 * Studio-Grade Keynote / PowerPoint Presenter View:
 * - Thin top progress bar across deck
 * - Live Rehearsal Timer (Start / Pause / Reset + pacing color indicator vs target minutes)
 * - Toggleable Presenter Split Mode (`N` key): Main 16:9 Stage + Next-Slide Preview & Speaker Notes
 * - Quick Slide Grid Jumper Overlay (`G` key) for instant Q&A navigation
 * - Full keyboard control (`←/→/Space`, `N`, `T`, `G`, `Esc`)
 */

import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { SLIDE_PRESETS } from "../../core/slideDesignSkill";
import type { CitationAnchor, PrismSlideDeck } from "../../core/types";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  NoteIcon,
  RefreshIcon,
} from "../components/Icons";
import { useI18n } from "../i18nContext";
import { SlideCanvas } from "./SlideCanvas";
import {
  formatTimerClock,
  getSlideSpeakingBadge,
} from "./slideCanvasUtils";

export interface SlidesPresenterViewProps {
  deck: PrismSlideDeck;
  activeSlideIndex: number;
  onSlideIndexChange: (index: number) => void;
  onCitationClick: (citation: CitationAnchor) => void;
  onExit: () => void;
}

export function SlidesPresenterView(props: SlidesPresenterViewProps): JSX.Element {
  const { deck, activeSlideIndex, onSlideIndexChange, onCitationClick, onExit } = props;
  const { t } = useI18n();

  const [showPresenterPane, setShowPresenterPane] = useState(true);
  const [showJumpGrid, setShowJumpGrid] = useState(false);
  const [timerRunning, setTimerRunning] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);

  const activeSlide = deck.slides[activeSlideIndex] ?? deck.slides[0];
  const nextSlide = deck.slides[activeSlideIndex + 1];
  const targetMinutes = SLIDE_PRESETS[deck.preset]?.targetMinutes ?? 15;
  const targetSec = targetMinutes * 60;
  const progressPct =
    deck.slides.length > 0 ? ((activeSlideIndex + 1) / deck.slides.length) * 100 : 0;
  const isOverTime = elapsedSec > targetSec;
  const isNearEnd = !isOverTime && elapsedSec > targetSec * 0.85;

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (showJumpGrid) {
          setShowJumpGrid(false);
        } else {
          onExit();
        }
        return;
      }
      if (e.key === "g" || e.key === "G") {
        e.preventDefault();
        setShowJumpGrid((v) => !v);
        return;
      }
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setShowPresenterPane((v) => !v);
        return;
      }
      if (e.key === "t" || e.key === "T") {
        e.preventDefault();
        setTimerRunning((v) => !v);
        return;
      }
      if (showJumpGrid) return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
        e.preventDefault();
        onSlideIndexChange(Math.min(deck.slides.length - 1, activeSlideIndex + 1));
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        onSlideIndexChange(Math.max(0, activeSlideIndex - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSlideIndex, deck.slides.length, onExit, onSlideIndexChange, showJumpGrid]);

  if (!activeSlide) return <div />;

  return (
    <div class="prism-slides-present-stage">
      {/* Top Progress Rail */}
      <div class="prism-slides-present-progress">
        <div class="prism-slides-present-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>

      {/* Presenter Header HUD */}
      <div class="prism-slides-present-hud">
        <div class="prism-slides-present-hud-left">
          <span class="prism-slides-present-deck-title">{deck.title}</span>
        </div>
        <div class="prism-slides-present-timer-box">
          <span
            class={`prism-slides-present-clock${isOverTime ? " is-over" : isNearEnd ? " is-warn" : ""}`}
            title={t("slides.presenterTimerTooltip", { mins: targetMinutes })}
          >
            {formatTimerClock(elapsedSec)} / {formatTimerClock(targetSec)}
          </span>
          <button
            type="button"
            class="prism-slides-hud-btn"
            onClick={() => setTimerRunning((v) => !v)}
          >
            {timerRunning ? t("slides.timerPause") : t("slides.timerResume")}
          </button>
          <button
            type="button"
            class="prism-slides-hud-btn"
            title={t("slides.timerReset")}
            onClick={() => setElapsedSec(0)}
          >
            <RefreshIcon size={11} />
          </button>
        </div>
        <div class="prism-slides-present-hud-right">
          <button
            type="button"
            class={`prism-slides-hud-btn${showJumpGrid ? " is-active" : ""}`}
            onClick={() => setShowJumpGrid((v) => !v)}
          >
            {t("slides.presenterGridBtn")}
          </button>
          <button
            type="button"
            class={`prism-slides-hud-btn${showPresenterPane ? " is-active" : ""}`}
            onClick={() => setShowPresenterPane((v) => !v)}
          >
            <NoteIcon size={12} />
            <span>{t("slides.toggleNotesBtn")}</span>
          </button>
          <button type="button" class="prism-slides-hud-btn" onClick={onExit}>
            <CloseIcon size={12} />
            <span>{t("slides.exitPresentBtn")}</span>
          </button>
        </div>
      </div>

      {/* Main Theater + Optional Right Presenter Split Pane */}
      <div class={`prism-slides-present-main${showPresenterPane ? " has-pane" : ""}`}>
        <div class="prism-slides-present-stage-wrap">
          <div class="prism-slides-present-frame">
            <SlideCanvas
              slide={activeSlide}
              deck={deck}
              slideIndex={activeSlideIndex}
              totalSlides={deck.slides.length}
              onCitationClick={onCitationClick}
            />
          </div>
        </div>

        {showPresenterPane && (
          <aside class="prism-slides-presenter-side">
            <div class="prism-slides-presenter-next-sec">
              <div class="prism-slides-present-notes-lbl">
                {nextSlide
                  ? t("slides.presenterNextSlide", { num: activeSlideIndex + 2 })
                  : t("slides.presenterFinalSlide")}
              </div>
              {nextSlide ? (
                <div
                  class="prism-slides-presenter-next-thumb"
                  onClick={() => onSlideIndexChange(activeSlideIndex + 1)}
                >
                  <SlideCanvas
                    slide={nextSlide}
                    deck={deck}
                    slideIndex={activeSlideIndex + 1}
                    totalSlides={deck.slides.length}
                    mini
                  />
                </div>
              ) : (
                <div class="prism-slides-presenter-end-box">
                  {t("slides.presenterEndOfDeck")}
                </div>
              )}
            </div>

            <div class="prism-slides-presenter-notes-sec">
              <div class="prism-slides-present-notes-head">
                <span class="prism-slides-present-notes-lbl">
                  {t("slides.speakerNotesLabel")}
                </span>
                <span class="prism-slides-present-slide-pace">
                  {getSlideSpeakingBadge(activeSlide)}
                </span>
              </div>
              <div class="prism-slides-present-notes-body">
                {activeSlide.speakerNotes.trim() || t("slides.speakerNotesPlaceholder")}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Transport Controls */}
      <div class="prism-slides-present-controls">
        <button
          type="button"
          class="prism-preview-btn is-sm"
          disabled={activeSlideIndex <= 0}
          onClick={() => onSlideIndexChange(Math.max(0, activeSlideIndex - 1))}
        >
          <ChevronLeftIcon size={13} />
          <span>{t("slides.prevSlide")}</span>
        </button>
        <span class="prism-slides-present-count">
          {activeSlideIndex + 1} / {deck.slides.length}
        </span>
        <button
          type="button"
          class="prism-preview-btn is-sm"
          disabled={activeSlideIndex >= deck.slides.length - 1}
          onClick={() =>
            onSlideIndexChange(Math.min(deck.slides.length - 1, activeSlideIndex + 1))
          }
        >
          <span>{t("slides.nextSlide")}</span>
          <ChevronRightIcon size={13} />
        </button>
      </div>

      {/* Instant Slide Grid Jumper Overlay (`G` key) */}
      {showJumpGrid && (
        <div
          class="prism-slides-present-jump-overlay"
          onClick={() => setShowJumpGrid(false)}
        >
          <div
            class="prism-slides-present-jump-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="prism-slides-present-jump-head">
              <strong>{t("slides.presenterJumpTitle")}</strong>
              <button
                type="button"
                class="prism-slides-hud-btn"
                onClick={() => setShowJumpGrid(false)}
              >
                <CloseIcon size={12} />
              </button>
            </div>
            <div class="prism-slides-present-jump-grid">
              {deck.slides.map((s, idx) => (
                <button
                  key={s.id}
                  type="button"
                  class={`prism-slides-present-jump-tile${idx === activeSlideIndex ? " is-active" : ""}`}
                  onClick={() => {
                    onSlideIndexChange(idx);
                    setShowJumpGrid(false);
                  }}
                >
                  <div class="prism-slides-present-jump-thumb">
                    <SlideCanvas
                      slide={s}
                      deck={deck}
                      slideIndex={idx}
                      totalSlides={deck.slides.length}
                      mini
                    />
                  </div>
                  <div class="prism-slides-present-jump-lbl">
                    <span>{idx + 1}.</span> {s.title}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
