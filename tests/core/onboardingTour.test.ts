import { describe, expect, it } from "vitest";
import { createTranslator, type I18nKey, type ResolvedUiLocale } from "../../src/core/i18n";
import {
  clampTourStepIndex,
  computeTourCardPlacement,
  formatShortcutForPlatform,
  getNextTourStepIndex,
  PLUGIN_TOUR_STEPS,
  shouldAutoLaunchWelcome,
} from "../../src/core/onboardingTour";

const ALL_LOCALES: ResolvedUiLocale[] = ["en-US", "en-GB", "zh-CN", "zh-HK", "ja-JP", "ko-KR"];

describe("New-user Welcome Animation & Interactive Plugin Tour Guide", () => {
  it("auto-launches the welcome animation only for genuine new users without providers", () => {
    expect(shouldAutoLaunchWelcome({ hasCompletedTour: false, providerCount: 0 })).toBe(true);
    expect(shouldAutoLaunchWelcome({ hasCompletedTour: true, providerCount: 0 })).toBe(false);
    expect(shouldAutoLaunchWelcome({ hasCompletedTour: false, providerCount: 1 })).toBe(false);
    expect(shouldAutoLaunchWelcome({ hasCompletedTour: true, providerCount: 3 })).toBe(false);
  });

  it("defines unique tour steps with complete 6-locale translations and valid clamping", () => {
    expect(PLUGIN_TOUR_STEPS.length).toBe(7);
    const ids = new Set(PLUGIN_TOUR_STEPS.map((s) => s.id));
    expect(ids.size).toBe(PLUGIN_TOUR_STEPS.length);

    for (const locale of ALL_LOCALES) {
      const tr = createTranslator(locale);
      expect(tr("tour.welcomeTitle").trim().length).toBeGreaterThan(0);
      expect(tr("tour.startTourBtn").trim().length).toBeGreaterThan(0);
      expect(tr("tour.replaySettingsBtn").trim().length).toBeGreaterThan(0);
      for (const step of PLUGIN_TOUR_STEPS) {
        const titleKey = `tour.step.${step.i18nKey}.title` as I18nKey;
        const descKey = `tour.step.${step.i18nKey}.desc` as I18nKey;
        expect(tr(titleKey).trim().length).toBeGreaterThan(0);
        expect(tr(descKey, { shortcut: "⌘J" }).trim().length).toBeGreaterThan(0);
      }
    }

    expect(clampTourStepIndex(-4)).toBe(0);
    expect(clampTourStepIndex(99)).toBe(PLUGIN_TOUR_STEPS.length - 1);
    expect(clampTourStepIndex(Number.NaN)).toBe(0);
    expect(getNextTourStepIndex(0, -1)).toBe(0);
    expect(getNextTourStepIndex(0, 1)).toBe(1);
    expect(getNextTourStepIndex(PLUGIN_TOUR_STEPS.length - 1, 1)).toBe(
      PLUGIN_TOUR_STEPS.length - 1,
    );
  });

  it("formats keyboard shortcuts cleanly for macOS, Windows, and Linux", () => {
    expect(formatShortcutForPlatform("Accel+J", "mac")).toBe("⌘J");
    expect(formatShortcutForPlatform("Accel+Shift+P", "mac")).toBe("⌘⇧P");
    expect(formatShortcutForPlatform("Accel+J", "win")).toBe("Ctrl+J");
    expect(formatShortcutForPlatform("Accel+Shift+P", "linux")).toBe("Ctrl+Shift+P");
    expect(formatShortcutForPlatform(undefined, "mac")).toBe("⌘J");
    expect(formatShortcutForPlatform("", "win")).toBe("Ctrl+J");
  });

  it("computes viewport-safe spotlight cutouts and card placements for top, bottom, narrow, and missing targets", () => {
    // 1. Topbar element -> card positioned below with pointer arrow aligned to target center
    const topPlacement = computeTourCardPlacement({
      targetRect: { left: 260, top: 8, width: 64, height: 28 },
      viewportWidth: 380,
      viewportHeight: 700,
      cardWidth: 320,
      cardHeight: 200,
      preferredSide: "bottom",
    });
    expect(topPlacement.placement).toBe("bottom");
    expect(topPlacement.spotlight).not.toBeNull();
    expect(topPlacement.cardTop).toBeGreaterThan(topPlacement.spotlight!.top);
    expect(topPlacement.cardLeft).toBeGreaterThanOrEqual(12);
    expect(topPlacement.cardLeft + topPlacement.cardWidth).toBeLessThanOrEqual(380 - 12);
    expect(topPlacement.arrowLeft).not.toBeNull();
    expect(topPlacement.arrowLeft!).toBeGreaterThanOrEqual(18);
    expect(topPlacement.arrowLeft!).toBeLessThanOrEqual(topPlacement.cardWidth - 18);

    // 2. Bottom composer element -> card flips cleanly above target without clipping
    const bottomPlacement = computeTourCardPlacement({
      targetRect: { left: 10, top: 560, width: 340, height: 110 },
      viewportWidth: 360,
      viewportHeight: 680,
      cardWidth: 320,
      cardHeight: 210,
      preferredSide: "top",
    });
    expect(bottomPlacement.placement).toBe("top");
    expect(bottomPlacement.cardTop + 210).toBeLessThanOrEqual(bottomPlacement.spotlight!.top);
    expect(bottomPlacement.cardTop).toBeGreaterThanOrEqual(12);

    // 3. Narrow sidebar adapts card width cleanly inside viewport edges
    const narrowPlacement = computeTourCardPlacement({
      targetRect: { left: 10, top: 44, width: 280, height: 34 },
      viewportWidth: 300,
      viewportHeight: 540,
      cardWidth: 320,
      cardHeight: 190,
      preferredSide: "bottom",
    });
    expect(narrowPlacement.cardWidth).toBe(276);
    expect(narrowPlacement.cardLeft).toBe(12);

    // 4. Null / unmounted target gracefully centers the coachmark with no broken cutout
    const centered = computeTourCardPlacement({
      targetRect: null,
      viewportWidth: 380,
      viewportHeight: 640,
      cardWidth: 320,
      cardHeight: 200,
    });
    expect(centered.placement).toBe("center");
    expect(centered.spotlight).toBeNull();
    expect(centered.arrowLeft).toBeNull();
    expect(centered.cardLeft).toBe(30);
  });
});
