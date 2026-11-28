/**
 * Core pure-TypeScript state, step registry, and viewport placement engine for
 * Prism's New-User Welcome Animation and Interactive Plugin Tour Guide.
 */

export type TourOverlayPhase = "closed" | "welcome" | "tour";

export type TourTargetPreferredSide = "top" | "bottom" | "center";

export interface PluginTourStepDef {
  id: string;
  /** CSS selector inside the sidebar iframe (`[data-tour-id="..."]`), or `null` for a centered card. */
  targetSelector: string | null;
  preferredSide: TourTargetPreferredSide;
  /** Icon token rendered in the step badge. */
  icon: "prism" | "book" | "sparkles" | "zap" | "table" | "history" | "settings";
  /** i18n key suffix under `tour.steps.*` (e.g. `welcome` -> `tour.steps.welcomeTitle`, `tour.steps.welcomeDesc`). */
  i18nKey: string;
  /** Optional quick tip tokens shown as compact keyboard/trigger badges below the description. */
  shortcutHint?: "toggle" | "composerTriggers" | "citations";
  /** Shows a direct "Open Settings" CTA on this step when no AI provider is configured yet. */
  showConnectProviderCta?: boolean;
}

export interface TourRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TourCardPlacement {
  spotlight: TourRect | null;
  cardTop: number;
  cardLeft: number;
  cardWidth: number;
  placement: "top" | "bottom" | "center";
  /** Horizontal pixel offset of the pointer caret relative to the card's left edge, or `null` when centered. */
  arrowLeft: number | null;
}

export const PLUGIN_TOUR_STEPS: readonly PluginTourStepDef[] = [
  {
    id: "brand-overview",
    targetSelector: '[data-tour-id="brand"]',
    preferredSide: "bottom",
    icon: "prism",
    i18nKey: "brand",
    shortcutHint: "toggle",
  },
  {
    id: "paper-context",
    targetSelector: '[data-tour-id="context-bar"]',
    preferredSide: "bottom",
    icon: "book",
    i18nKey: "context",
  },
  {
    id: "smart-composer",
    targetSelector: '[data-tour-id="composer"]',
    preferredSide: "top",
    icon: "sparkles",
    i18nKey: "composer",
    shortcutHint: "composerTriggers",
  },
  {
    id: "model-effort",
    targetSelector: '[data-tour-id="model-controls"]',
    preferredSide: "top",
    icon: "zap",
    i18nKey: "models",
  },
  {
    id: "research-tools",
    targetSelector: '[data-tour-id="toolbar-tools"]',
    preferredSide: "bottom",
    icon: "table",
    i18nKey: "tools",
  },
  {
    id: "history-export",
    targetSelector: '[data-tour-id="toolbar-history-export"]',
    preferredSide: "bottom",
    icon: "history",
    i18nKey: "history",
  },
  {
    id: "settings-ready",
    targetSelector: '[data-tour-id="toolbar-settings"]',
    preferredSide: "bottom",
    icon: "settings",
    i18nKey: "settings",
    showConnectProviderCta: true,
  },
] as const;

/**
 * Determines whether Prism should auto-launch the first-run Welcome Animation.
 * Only triggers automatically for genuine first-time users who have neither completed
 * the tour nor configured any AI provider yet, so returning users are never interrupted.
 */
export function shouldAutoLaunchWelcome(options: {
  hasCompletedTour: boolean;
  providerCount: number;
}): boolean {
  if (options.hasCompletedTour) return false;
  return options.providerCount <= 0;
}

export function clampTourStepIndex(
  index: number,
  totalSteps: number = PLUGIN_TOUR_STEPS.length,
): number {
  if (totalSteps <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(totalSteps - 1, Math.trunc(index)));
}

export function getNextTourStepIndex(
  currentIndex: number,
  delta: -1 | 1,
  totalSteps: number = PLUGIN_TOUR_STEPS.length,
): number {
  return clampTourStepIndex(currentIndex + delta, totalSteps);
}

/**
 * Formats a Zotero shortcut spec (e.g. `"Accel+J"`, `"Accel+Shift+P"`) into a clean
 * human-readable badge matching the user's OS (`⌘J` on macOS, `Ctrl+J` on Windows/Linux).
 */
export function formatShortcutForPlatform(
  shortcutSpec: string | undefined,
  platform: "mac" | "win" | "linux",
): string {
  const raw = (shortcutSpec ?? "Accel+J").trim() || "Accel+J";
  const tokens = raw
    .split("+")
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) {
    return platform === "mac" ? "⌘J" : "Ctrl+J";
  }

  if (platform === "mac") {
    const mapped = tokens.map((tok) => {
      const low = tok.toLowerCase();
      if (low === "accel" || low === "meta" || low === "cmd" || low === "command") return "⌘";
      if (low === "shift") return "⇧";
      if (low === "alt" || low === "option") return "⌥";
      if (low === "ctrl" || low === "control") return "⌃";
      return tok.length === 1 ? tok.toUpperCase() : tok;
    });
    return mapped.join("");
  }

  const mapped = tokens.map((tok) => {
    const low = tok.toLowerCase();
    if (low === "accel" || low === "ctrl" || low === "control") return "Ctrl";
    if (low === "shift") return "Shift";
    if (low === "alt" || low === "option") return "Alt";
    if (low === "meta" || low === "cmd" || low === "command") return "Super";
    return tok.length === 1 ? tok.toUpperCase() : tok;
  });
  return mapped.join("+");
}

/**
 * Computes a viewport-safe spotlight cutout rect and floating coachmark card position
 * tailored to Zotero's narrow sidebar iframe (`~300px–520px` wide).
 */
export function computeTourCardPlacement(params: {
  targetRect: TourRect | null;
  viewportWidth: number;
  viewportHeight: number;
  cardWidth?: number;
  cardHeight?: number;
  preferredSide?: TourTargetPreferredSide;
  spotlightPadding?: number;
  edgeMargin?: number;
  gap?: number;
}): TourCardPlacement {
  const edgeMargin = params.edgeMargin ?? 12;
  const gap = params.gap ?? 12;
  const pad = params.spotlightPadding ?? 5;
  const vw = Math.max(240, params.viewportWidth);
  const vh = Math.max(240, params.viewportHeight);
  const desiredWidth = params.cardWidth ?? 316;
  const cardWidth = Math.min(desiredWidth, Math.max(220, vw - edgeMargin * 2));
  const cardHeight = Math.min(params.cardHeight ?? 210, Math.max(140, vh - edgeMargin * 2));

  const target = params.targetRect;
  const hasValidTarget =
    target !== null &&
    Number.isFinite(target.width) &&
    Number.isFinite(target.height) &&
    target.width > 0 &&
    target.height > 0 &&
    params.preferredSide !== "center";

  if (!hasValidTarget || !target) {
    return {
      spotlight: null,
      cardLeft: Math.round((vw - cardWidth) / 2),
      cardTop: Math.max(edgeMargin, Math.round((vh - cardHeight) / 2)),
      cardWidth: Math.round(cardWidth),
      placement: "center",
      arrowLeft: null,
    };
  }

  // Clamp spotlight rectangle comfortably inside the viewport
  const spotLeft = Math.max(4, Math.min(vw - 12, target.left - pad));
  const spotTop = Math.max(4, Math.min(vh - 12, target.top - pad));
  const spotRight = Math.min(vw - 4, target.left + target.width + pad);
  const spotBottom = Math.min(vh - 4, target.top + target.height + pad);
  const spotlight: TourRect = {
    left: Math.round(spotLeft),
    top: Math.round(spotTop),
    width: Math.max(16, Math.round(spotRight - spotLeft)),
    height: Math.max(16, Math.round(spotBottom - spotTop)),
  };

  const spaceAbove = spotlight.top - edgeMargin - gap;
  const spaceBelow = vh - (spotlight.top + spotlight.height) - edgeMargin - gap;
  const pref = params.preferredSide ?? "bottom";

  let placement: "top" | "bottom" | "center";
  if (pref === "top") {
    if (spaceAbove >= cardHeight || spaceAbove >= spaceBelow) {
      placement = spaceAbove >= 110 ? "top" : spaceBelow >= 110 ? "bottom" : "center";
    } else {
      placement = "bottom";
    }
  } else {
    if (spaceBelow >= cardHeight || spaceBelow >= spaceAbove) {
      placement = spaceBelow >= 110 ? "bottom" : spaceAbove >= 110 ? "top" : "center";
    } else {
      placement = "top";
    }
  }

  const targetCenterX = spotlight.left + spotlight.width / 2;
  const unclampedLeft = targetCenterX - cardWidth / 2;
  const cardLeft = Math.round(
    Math.max(edgeMargin, Math.min(vw - cardWidth - edgeMargin, unclampedLeft)),
  );

  let cardTop: number;
  if (placement === "top") {
    cardTop = Math.round(
      Math.max(edgeMargin, Math.min(vh - cardHeight - edgeMargin, spotlight.top - gap - cardHeight)),
    );
  } else if (placement === "bottom") {
    cardTop = Math.round(
      Math.max(
        edgeMargin,
        Math.min(vh - cardHeight - edgeMargin, spotlight.top + spotlight.height + gap),
      ),
    );
  } else {
    cardTop = Math.max(edgeMargin, Math.round((vh - cardHeight) / 2));
  }

  const arrowLeft =
    placement === "center"
      ? null
      : Math.round(Math.max(18, Math.min(cardWidth - 18, targetCenterX - cardLeft)));

  return {
    spotlight,
    cardTop,
    cardLeft,
    cardWidth: Math.round(cardWidth),
    placement,
    arrowLeft,
  };
}
