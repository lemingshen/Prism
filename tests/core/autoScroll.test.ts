import { describe, expect, it } from "vitest";
import {
  getDistanceFromBottom,
  isScrollableOverflow,
  resolveScrollStateAfterScroll,
  shouldDisengageOnWheelUp,
} from "../../src/core/chat/autoScroll";

describe("chat sticky bottom auto-scroll during live generation", () => {
  it("stays locked to bottom when streaming content grows suddenly (text, tables, cards, images)", () => {
    // At bottom before a large streaming chunk or approval card arrives
    const prevScrollTop = 600;
    const afterGrowth = resolveScrollStateAfterScroll(
      true,
      prevScrollTop,
      { scrollTop: 600, clientHeight: 500, scrollHeight: 1450 },
      true,
    );
    expect(afterGrowth).toEqual({
      autoFollow: true,
      showScrollToBottom: false,
    });
  });

  it("stays locked to bottom when content shrinks or experiences subpixel rounding near bottom", () => {
    // Browser clamps scrollTop down when a collapsible card closes (distance remains 0)
    const afterShrink = resolveScrollStateAfterScroll(
      true,
      900,
      { scrollTop: 620, clientHeight: 500, scrollHeight: 1120 },
      true,
    );
    expect(afterShrink).toEqual({
      autoFollow: true,
      showScrollToBottom: false,
    });

    // Subpixel 1px jitter near bottom does not disengage auto-follow
    const subpixelJitter = resolveScrollStateAfterScroll(
      true,
      620,
      { scrollTop: 619, clientHeight: 500, scrollHeight: 1120 },
      true,
    );
    expect(subpixelJitter).toEqual({
      autoFollow: true,
      showScrollToBottom: false,
    });
  });

  it("pauses auto-follow when the user scrolls upward and resumes when scrolled back to bottom", () => {
    // User scrolls up 80px while streaming
    const scrolledUpStreaming = resolveScrollStateAfterScroll(
      true,
      700,
      { scrollTop: 620, clientHeight: 500, scrollHeight: 1200 },
      true,
    );
    expect(scrolledUpStreaming).toEqual({
      autoFollow: false,
      showScrollToBottom: true,
    });

    // While paused, further streaming growth keeps auto-follow paused and shows jump button
    const stillPausedDuringGrowth = resolveScrollStateAfterScroll(
      false,
      620,
      { scrollTop: 620, clientHeight: 500, scrollHeight: 1500 },
      true,
    );
    expect(stillPausedDuringGrowth).toEqual({
      autoFollow: false,
      showScrollToBottom: true,
    });

    // User scrolls back down within threshold -> resumes auto-follow and hides button
    const backAtBottom = resolveScrollStateAfterScroll(
      false,
      620,
      { scrollTop: 985, clientHeight: 500, scrollHeight: 1500 },
      true,
    );
    expect(backAtBottom).toEqual({
      autoFollow: true,
      showScrollToBottom: false,
    });
  });

  it("uses a tighter jump-to-bottom button threshold while streaming vs idle", () => {
    // 70px away from bottom after scrolling up: hidden when idle, visible while streaming
    const idleUp = resolveScrollStateAfterScroll(
      true,
      700,
      { scrollTop: 630, clientHeight: 500, scrollHeight: 1200 },
      false,
    );
    expect(idleUp).toEqual({
      autoFollow: false,
      showScrollToBottom: false,
    });

    const streamingUp = resolveScrollStateAfterScroll(
      true,
      700,
      { scrollTop: 630, clientHeight: 500, scrollHeight: 1200 },
      true,
    );
    expect(streamingUp).toEqual({
      autoFollow: false,
      showScrollToBottom: true,
    });

    // 160px away from bottom when idle shows the button
    const idleFarUp = resolveScrollStateAfterScroll(
      false,
      630,
      { scrollTop: 540, clientHeight: 500, scrollHeight: 1200 },
      false,
    );
    expect(idleFarUp).toEqual({
      autoFollow: false,
      showScrollToBottom: true,
    });
  });

  it("disengages immediately on vertical upward wheel gestures only when overflowing", () => {
    const overflowing = { scrollTop: 400, clientHeight: 500, scrollHeight: 900 };
    const nonOverflowing = { scrollTop: 0, clientHeight: 500, scrollHeight: 480 };

    expect(shouldDisengageOnWheelUp(-12, 0, overflowing)).toBe(true);
    expect(shouldDisengageOnWheelUp(-12, 2, overflowing)).toBe(true);
    // Horizontal scroll inside wide code blocks/tables should not disengage vertical follow
    expect(shouldDisengageOnWheelUp(-4, -30, overflowing)).toBe(false);
    // Downward scroll should not disengage
    expect(shouldDisengageOnWheelUp(15, 0, overflowing)).toBe(false);
    // Non-scrollable thread should not disengage
    expect(shouldDisengageOnWheelUp(-20, 0, nonOverflowing)).toBe(false);

    expect(getDistanceFromBottom(overflowing)).toBe(0);
    expect(isScrollableOverflow(overflowing)).toBe(true);
    expect(isScrollableOverflow(nonOverflowing)).toBe(false);
  });
});
