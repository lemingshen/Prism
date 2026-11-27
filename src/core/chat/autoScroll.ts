/**
 * Sticky bottom auto-scroll logic for live streaming chat generation.
 *
 * Pure TypeScript — zero DOM/Zotero dependencies, 100% unit-testable in Vitest.
 */

export interface ScrollMetrics {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}

export interface StickyScrollDecision {
  autoFollow: boolean;
  showScrollToBottom: boolean;
}

/** Within this distance (px) of the bottom, auto-follow re-engages automatically. */
export const AUTO_SCROLL_RESTICK_PX = 24;

/** Upward scroll movement beyond this distance (px) from bottom pauses auto-follow. */
export const AUTO_SCROLL_UNSTICK_PX = 24;

/** Distance from bottom (px) before showing the floating jump-to-bottom button while idle. */
export const SCROLL_TO_BOTTOM_BUTTON_PX = 120;

/** Distance from bottom (px) before showing the floating jump-to-bottom button while streaming. */
export const STREAMING_SCROLL_TO_BOTTOM_BUTTON_PX = 48;

function sanitizeMetric(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Returns remaining scrollable distance (in px) below the visible viewport.
 */
export function getDistanceFromBottom(metrics: ScrollMetrics): number {
  const scrollTop = sanitizeMetric(metrics.scrollTop);
  const clientHeight = sanitizeMetric(metrics.clientHeight);
  const scrollHeight = sanitizeMetric(metrics.scrollHeight);
  return Math.max(0, scrollHeight - clientHeight - scrollTop);
}

/**
 * Returns true when the scroll container has meaningful vertical overflow.
 */
export function isScrollableOverflow(metrics: ScrollMetrics, minOverflowPx = 8): boolean {
  const clientHeight = sanitizeMetric(metrics.clientHeight);
  const scrollHeight = sanitizeMetric(metrics.scrollHeight);
  return scrollHeight > clientHeight + minOverflowPx;
}

/**
 * Updates sticky bottom-follow state after a `scroll` event.
 *
 * Key invariant: content height growth (streaming tokens, tool/approval cards, images) increases
 * `scrollHeight` without decreasing `scrollTop`. Because we only disengage `autoFollow` when
 * `scrollTop` actually moved upward beyond the bottom threshold, fast streaming and sudden tall
 * blocks never falsely break auto-scroll.
 */
export function resolveScrollStateAfterScroll(
  prevAutoFollow: boolean,
  prevScrollTop: number,
  next: ScrollMetrics,
  isStreaming = false,
): StickyScrollDecision {
  if (!isScrollableOverflow(next)) {
    return { autoFollow: true, showScrollToBottom: false };
  }

  const distance = getDistanceFromBottom(next);
  if (distance <= AUTO_SCROLL_RESTICK_PX) {
    return { autoFollow: true, showScrollToBottom: false };
  }

  const safePrevTop = sanitizeMetric(prevScrollTop);
  const safeNextTop = sanitizeMetric(next.scrollTop);
  const scrolledUp = safeNextTop < safePrevTop - 2;

  const autoFollow = prevAutoFollow
    ? !(scrolledUp && distance > AUTO_SCROLL_UNSTICK_PX)
    : false;

  const buttonThreshold = isStreaming
    ? STREAMING_SCROLL_TO_BOTTOM_BUTTON_PX
    : SCROLL_TO_BOTTOM_BUTTON_PX;

  return {
    autoFollow,
    showScrollToBottom: !autoFollow && distance >= buttonThreshold,
  };
}

/**
 * Returns true when a wheel event represents an intentional vertical upward scroll gesture
 * in an overflowing chat viewport (so auto-follow yields immediately without tug-of-war).
 */
export function shouldDisengageOnWheelUp(
  deltaY: number,
  deltaX: number,
  metrics: ScrollMetrics,
): boolean {
  if (!Number.isFinite(deltaY) || !Number.isFinite(deltaX)) {
    return false;
  }
  return (
    deltaY < -1 &&
    Math.abs(deltaY) >= Math.abs(deltaX) &&
    isScrollableOverflow(metrics, 4)
  );
}
