import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { I18nKey } from "../../core/i18n";
import {
  clampTourStepIndex,
  computeTourCardPlacement,
  formatShortcutForPlatform,
  getNextTourStepIndex,
  PLUGIN_TOUR_STEPS,
  type PluginTourStepDef,
  type TourCardPlacement,
  type TourOverlayPhase,
  type TourRect,
} from "../../core/onboardingTour";
import { useI18n } from "../i18nContext";
import {
  BookIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  HistoryIcon,
  PrismIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TableIcon,
  ZapIcon,
} from "./Icons";

export interface WelcomeTourOverlayProps {
  phase: TourOverlayPhase;
  version?: string;
  platform: "mac" | "win" | "linux";
  toggleShortcut?: string;
  hasProvider: boolean;
  onStartTour: () => void;
  onComplete: () => void;
  onOpenSettings: (opts?: { initialTab?: "providers" | "general" }) => void;
}

function renderStepIcon(icon: PluginTourStepDef["icon"]): JSX.Element {
  switch (icon) {
    case "prism":
      return <PrismIcon size={15} />;
    case "book":
      return <BookIcon size={14} />;
    case "sparkles":
      return <SparklesIcon size={14} />;
    case "zap":
      return <ZapIcon size={14} />;
    case "table":
      return <TableIcon size={14} />;
    case "history":
      return <HistoryIcon size={14} />;
    case "settings":
      return <SettingsIcon size={14} />;
  }
}

/**
 * Optical Prism refraction artwork animated purely via offline SVG & CSS keyframes.
 * Works identically in Zotero Light & Dark themes and snaps cleanly under `prefers-reduced-motion`.
 */
function AnimatedPrismHeroArtwork(): JSX.Element {
  return (
    <div class="prism-welcome-hero-art" aria-hidden="true">
      <div class="prism-welcome-hero-glow" />
      <svg
        class="prism-welcome-hero-svg"
        viewBox="0 0 220 116"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <linearGradient id="prism-hero-beam-in" x1="8" y1="74" x2="86" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="currentColor" stop-opacity="0" />
            <stop offset="55%" stop-color="currentColor" stop-opacity="0.72" />
            <stop offset="100%" stop-color="#66adff" stop-opacity="1" />
          </linearGradient>
          <linearGradient id="prism-hero-glass" x1="108" y1="14" x2="128" y2="96" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#66adff" stop-opacity="0.34" />
            <stop offset="55%" stop-color="#4072e5" stop-opacity="0.18" />
            <stop offset="100%" stop-color="#8b7cf6" stop-opacity="0.28" />
          </linearGradient>
          <linearGradient id="prism-hero-edge" x1="68" y1="18" x2="148" y2="98" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#93c5fd" stop-opacity="0.95" />
            <stop offset="50%" stop-color="#4072e5" stop-opacity="0.95" />
            <stop offset="100%" stop-color="#a78bfa" stop-opacity="0.9" />
          </linearGradient>
          <linearGradient id="prism-ray-1" x1="126" y1="48" x2="212" y2="24" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#66adff" stop-opacity="0.92" />
            <stop offset="100%" stop-color="#66adff" stop-opacity="0" />
          </linearGradient>
          <linearGradient id="prism-ray-2" x1="128" y1="53" x2="214" y2="41" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#4072e5" stop-opacity="0.92" />
            <stop offset="100%" stop-color="#4072e5" stop-opacity="0" />
          </linearGradient>
          <linearGradient id="prism-ray-3" x1="130" y1="58" x2="214" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#8b7cf6" stop-opacity="0.9" />
            <stop offset="100%" stop-color="#8b7cf6" stop-opacity="0" />
          </linearGradient>
          <linearGradient id="prism-ray-4" x1="132" y1="63" x2="212" y2="75" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#39bf68" stop-opacity="0.88" />
            <stop offset="100%" stop-color="#39bf68" stop-opacity="0" />
          </linearGradient>
          <linearGradient id="prism-ray-5" x1="134" y1="68" x2="208" y2="92" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.82" />
            <stop offset="100%" stop-color="#f59e0b" stop-opacity="0" />
          </linearGradient>
        </defs>

        {/* Incoming white/azure ray striking the crystal left facet */}
        <path
          class="prism-hero-beam-in"
          d="M10 73 L87 55"
          stroke="url(#prism-hero-beam-in)"
          stroke-width="2.6"
          stroke-linecap="round"
        />

        {/* Subtle internal refraction dispersion bridge inside the prism */}
        <path
          class="prism-hero-internal-ray"
          d="M87 55 L130 58"
          stroke="#93c5fd"
          stroke-width="2.2"
          stroke-linecap="round"
        />

        {/* Refracted spectral fan emerging from the right facet */}
        <path class="prism-hero-ray prism-hero-ray-1" d="M127 51 L210 24" stroke="url(#prism-ray-1)" stroke-width="2.2" stroke-linecap="round" />
        <path class="prism-hero-ray prism-hero-ray-2" d="M129 55 L212 41" stroke="url(#prism-ray-2)" stroke-width="2.3" stroke-linecap="round" />
        <path class="prism-hero-ray prism-hero-ray-3" d="M130 59 L212 58" stroke="url(#prism-ray-3)" stroke-width="2.3" stroke-linecap="round" />
        <path class="prism-hero-ray prism-hero-ray-4" d="M132 63 L210 75" stroke="url(#prism-ray-4)" stroke-width="2.2" stroke-linecap="round" />
        <path class="prism-hero-ray prism-hero-ray-5" d="M133 67 L206 91" stroke="url(#prism-ray-5)" stroke-width="2" stroke-linecap="round" />

        {/* Geometric crystal prism body matching Prism's emblem */}
        <g class="prism-hero-crystal">
          <polygon
            points="108,16 150,94 66,94"
            fill="url(#prism-hero-glass)"
            stroke="url(#prism-hero-edge)"
            stroke-width="2"
            stroke-linejoin="round"
          />
          <polygon
            class="prism-hero-facet-left"
            points="108,16 66,94 108,68"
            fill="#ffffff"
            fill-opacity="0.16"
          />
          <polygon
            class="prism-hero-facet-right"
            points="108,16 150,94 108,68"
            fill="#4072e5"
            fill-opacity="0.14"
          />
          <path
            d="M108 18 V68 M68 92 L108 68 L148 92"
            stroke="url(#prism-hero-edge)"
            stroke-opacity="0.48"
            stroke-width="1.25"
            stroke-linecap="round"
          />
        </g>

        {/* Contact point light spark + signature top-right 4-point star */}
        <circle class="prism-hero-contact-dot" cx="87" cy="55" r="3" fill="#93c5fd" />
        <path
          class="prism-hero-star"
          d="M150 18 L152.5 25 L159.5 27.5 L152.5 30 L150 37 L147.5 30 L140.5 27.5 L147.5 25 Z"
          fill="#66adff"
        />
      </svg>
    </div>
  );
}

export function WelcomeTourOverlay({
  phase,
  version,
  platform,
  toggleShortcut,
  hasProvider,
  onStartTour,
  onComplete,
  onOpenSettings,
}: WelcomeTourOverlayProps): JSX.Element | null {
  const { t: tr } = useI18n();
  const [stepIndex, setStepIndex] = useState(0);
  const [placement, setPlacement] = useState<TourCardPlacement>(() =>
    computeTourCardPlacement({
      targetRect: null,
      viewportWidth: typeof window !== "undefined" ? window.innerWidth : 380,
      viewportHeight: typeof window !== "undefined" ? window.innerHeight : 640,
    }),
  );
  const cardRef = useRef<HTMLDivElement | null>(null);

  // Reset to step 0 whenever entering the interactive tour phase
  useEffect(() => {
    if (phase === "tour") {
      setStepIndex(0);
    }
  }, [phase]);

  const currentStep = PLUGIN_TOUR_STEPS[clampTourStepIndex(stepIndex)]!;
  const totalSteps = PLUGIN_TOUR_STEPS.length;
  const isFirstStep = stepIndex <= 0;
  const isLastStep = stepIndex >= totalSteps - 1;

  const measureAndPlace = useCallback(() => {
    if (phase !== "tour") return;
    const vw = window.innerWidth || 380;
    const vh = window.innerHeight || 640;
    let targetRect: TourRect | null = null;
    if (currentStep.targetSelector) {
      const targetEl = document.querySelector(currentStep.targetSelector) as HTMLElement | null;
      if (targetEl) {
        const rect = targetEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          targetRect = {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          };
        }
      }
    }
    const measuredCardHeight = cardRef.current?.offsetHeight || 204;
    const next = computeTourCardPlacement({
      targetRect,
      viewportWidth: vw,
      viewportHeight: vh,
      cardWidth: 320,
      cardHeight: measuredCardHeight,
      preferredSide: currentStep.preferredSide,
    });
    setPlacement(next);
  }, [currentStep, phase]);

  useLayoutEffect(() => {
    if (phase !== "tour") return;
    if (currentStep.targetSelector) {
      const el = document.querySelector(currentStep.targetSelector) as HTMLElement | null;
      if (el && typeof el.scrollIntoView === "function") {
        try {
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
        } catch {
          // Non-fatal in minimal DOM shims
        }
      }
    }
    measureAndPlace();
    const rafId = window.requestAnimationFrame(() => measureAndPlace());
    const onResize = () => measureAndPlace();
    window.addEventListener("resize", onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && document.body) {
      ro = new ResizeObserver(() => measureAndPlace());
      ro.observe(document.body);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
  }, [currentStep, measureAndPlace, phase]);

  // Keyboard navigation across both Welcome and Interactive Tour phases
  useEffect(() => {
    if (phase === "closed") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onComplete();
        return;
      }
      if (phase === "tour") {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          if (isLastStep) {
            onComplete();
          } else {
            setStepIndex((i) => getNextTourStepIndex(i, 1));
          }
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          e.stopPropagation();
          setStepIndex((i) => getNextTourStepIndex(i, -1));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isLastStep, onComplete, phase]);

  if (phase === "closed") {
    return null;
  }

  const shortcutLabel = formatShortcutForPlatform(toggleShortcut, platform);

  if (phase === "welcome") {
    return (
      <div
        class="prism-welcome-overlay-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prism-welcome-hero-title"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            onComplete();
          }
        }}
      >
        <div class="prism-welcome-overlay-card">
          <button
            type="button"
            class="prism-welcome-overlay-close"
            title={tr("common.close")}
            aria-label={tr("common.close")}
            onClick={onComplete}
          >
            <CloseIcon size={14} />
          </button>

          <AnimatedPrismHeroArtwork />

          <div class="prism-welcome-hero-copy">
            <span class="prism-welcome-hero-eyebrow">
              {version
                ? tr("tour.welcomeBadgeVersion", { version })
                : tr("tour.welcomeBadge")}
            </span>
            <h2 id="prism-welcome-hero-title" class="prism-welcome-hero-title">
              {tr("tour.welcomeTitle")}
            </h2>
            <p class="prism-welcome-hero-sub">{tr("tour.welcomeSubtitle")}</p>
          </div>

          <div class="prism-welcome-highlights">
            <div class="prism-welcome-highlight-item prism-stagger-1">
              <span class="prism-welcome-highlight-icon is-cite" aria-hidden="true">
                <BookIcon size={13} />
              </span>
              <div class="prism-welcome-highlight-text">
                <strong>{tr("tour.highlight1Title")}</strong>
                <span>{tr("tour.highlight1Desc")}</span>
              </div>
            </div>

            <div class="prism-welcome-highlight-item prism-stagger-2">
              <span class="prism-welcome-highlight-icon is-agent" aria-hidden="true">
                <SparklesIcon size={13} />
              </span>
              <div class="prism-welcome-highlight-text">
                <strong>{tr("tour.highlight2Title")}</strong>
                <span>{tr("tour.highlight2Desc")}</span>
              </div>
            </div>

            <div class="prism-welcome-highlight-item prism-stagger-3">
              <span class="prism-welcome-highlight-icon is-privacy" aria-hidden="true">
                <ShieldCheckIcon size={13} />
              </span>
              <div class="prism-welcome-highlight-text">
                <strong>{tr("tour.highlight3Title")}</strong>
                <span>{tr("tour.highlight3Desc")}</span>
              </div>
            </div>
          </div>

          <div class="prism-welcome-hero-actions">
            <button
              type="button"
              class="prism-btn-primary prism-welcome-cta-primary"
              onClick={onStartTour}
            >
              <span>{tr("tour.startTourBtn")}</span>
              <ChevronRightIcon size={13} />
            </button>
            {!hasProvider && (
              <button
                type="button"
                class="prism-btn-secondary prism-welcome-cta-secondary"
                onClick={() => {
                  onComplete();
                  onOpenSettings({ initialTab: "providers" });
                }}
              >
                {tr("tour.connectProviderBtn")}
              </button>
            )}
            <button
              type="button"
              class="prism-link-btn prism-welcome-skip-link"
              onClick={onComplete}
            >
              {tr("tour.skipBtn")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Interactive Spotlight Plugin Tour Guide (`phase === "tour"`)
  const titleKey = `tour.step.${currentStep.i18nKey}.title` as I18nKey;
  const descKey = `tour.step.${currentStep.i18nKey}.desc` as I18nKey;
  const spot = placement.spotlight;

  return (
    <div
      class="prism-tour-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prism-tour-step-title"
    >
      {/* SVG Spotlight Mask Backdrop with crisp rounded cutout over live UI */}
      <svg
        class="prism-tour-mask-svg"
        width="100%"
        height="100%"
        aria-hidden="true"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget || (e.target as Element).tagName === "rect") {
            onComplete();
          }
        }}
      >
        <defs>
          <mask id="prism-tour-cutout-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="#ffffff" />
            {spot && (
              <rect
                x={spot.left}
                y={spot.top}
                width={spot.width}
                height={spot.height}
                rx="9"
                ry="9"
                fill="#000000"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          class="prism-tour-backdrop-fill"
          mask="url(#prism-tour-cutout-mask)"
        />
      </svg>

      {/* Smoothly animated spotlight focus halo ring */}
      {spot && (
        <div
          class="prism-tour-spotlight-ring"
          aria-hidden="true"
          style={{
            left: `${spot.left}px`,
            top: `${spot.top}px`,
            width: `${spot.width}px`,
            height: `${spot.height}px`,
          }}
        />
      )}

      {/* Floating Coachmark Card */}
      <div
        ref={cardRef}
        class={`prism-tour-card is-placement-${placement.placement}`}
        style={{
          top: `${placement.cardTop}px`,
          left: `${placement.cardLeft}px`,
          width: `${placement.cardWidth}px`,
        }}
      >
        {placement.arrowLeft !== null && placement.placement !== "center" && (
          <span
            class={`prism-tour-arrow is-${placement.placement}`}
            aria-hidden="true"
            style={{ left: `${placement.arrowLeft}px` }}
          />
        )}

        <div key={currentStep.id} class="prism-tour-card-inner">
          <div class="prism-tour-card-head">
            <div class="prism-tour-step-pill">
              <span class="prism-tour-step-icon" aria-hidden="true">
                {renderStepIcon(currentStep.icon)}
              </span>
              <span>
                {tr("tour.stepCounter", { current: stepIndex + 1, total: totalSteps })}
              </span>
            </div>
            <button
              type="button"
              class="prism-tour-close-btn"
              title={tr("common.close")}
              aria-label={tr("common.close")}
              onClick={onComplete}
            >
              <CloseIcon size={13} />
            </button>
          </div>

          <h3 id="prism-tour-step-title" class="prism-tour-title">
            {tr(titleKey)}
          </h3>
          <p class="prism-tour-desc">{tr(descKey, { shortcut: shortcutLabel })}</p>

          {currentStep.shortcutHint === "toggle" && (
            <div class="prism-tour-hint-row">
              <span class="prism-tour-kbd">{shortcutLabel}</span>
              <span class="prism-tour-hint-label">{tr("tour.hintToggleSidebar")}</span>
            </div>
          )}

          {currentStep.shortcutHint === "composerTriggers" && (
            <div class="prism-tour-hint-row">
              <span class="prism-tour-kbd">@</span>
              <span class="prism-tour-hint-label">{tr("tour.hintMention")}</span>
              <span class="prism-tour-kbd">/</span>
              <span class="prism-tour-hint-label">{tr("tour.hintSlash")}</span>
            </div>
          )}

          {currentStep.showConnectProviderCta && !hasProvider && (
            <div class="prism-tour-inline-cta">
              <button
                type="button"
                class="prism-btn-secondary prism-tour-connect-btn"
                onClick={() => {
                  onComplete();
                  onOpenSettings({ initialTab: "providers" });
                }}
              >
                <SettingsIcon size={12} />
                <span>{tr("tour.connectProviderBtn")}</span>
              </button>
            </div>
          )}

          <div class="prism-tour-dots" role="tablist" aria-label={tr("tour.progressLabel")}>
            {PLUGIN_TOUR_STEPS.map((step, idx) => (
              <button
                key={step.id}
                type="button"
                role="tab"
                aria-selected={idx === stepIndex}
                aria-label={tr("tour.stepCounter", { current: idx + 1, total: totalSteps })}
                class={`prism-tour-dot ${idx === stepIndex ? "is-active" : idx < stepIndex ? "is-visited" : ""}`}
                onClick={() => setStepIndex(idx)}
              />
            ))}
          </div>

          <div class="prism-tour-footer">
            <button
              type="button"
              class="prism-link-btn prism-tour-skip-btn"
              onClick={onComplete}
            >
              {tr("tour.skipBtn")}
            </button>
            <div class="prism-tour-nav-btns">
              {!isFirstStep && (
                <button
                  type="button"
                  class="prism-btn-secondary prism-tour-nav-btn"
                  onClick={() => setStepIndex((i) => getNextTourStepIndex(i, -1))}
                >
                  <ChevronLeftIcon size={12} />
                  <span>{tr("tour.prevBtn")}</span>
                </button>
              )}
              <button
                type="button"
                class="prism-btn-primary prism-tour-nav-btn"
                onClick={() => {
                  if (isLastStep) {
                    onComplete();
                  } else {
                    setStepIndex((i) => getNextTourStepIndex(i, 1));
                  }
                }}
              >
                <span>{isLastStep ? tr("tour.finishBtn") : tr("tour.nextBtn")}</span>
                {!isLastStep && <ChevronRightIcon size={12} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
