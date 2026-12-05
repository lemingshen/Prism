import type { VisualPreviewItem, VisualPreviewPayload } from "./types";

export interface VisualPreviewGalleryState {
  items: VisualPreviewItem[];
  activeIndex: number;
}

export interface VisualPreviewNavState {
  hasGallery: boolean;
  canGoPrev: boolean;
  canGoNext: boolean;
  positionLabel: string;
}

function isUsablePreviewItem(item: VisualPreviewItem | null | undefined): item is VisualPreviewItem {
  if (!item) return false;
  return Boolean(item.src?.trim() || item.rawSvg?.trim() || item.xrayPayload);
}

function toVisualPreviewItem(payload: VisualPreviewPayload): VisualPreviewItem {
  return {
    src: payload.src,
    title: payload.title,
    rawSvg: payload.rawSvg,
    kind: payload.kind,
    model: payload.model,
    provider: payload.provider,
    itemKey: payload.itemKey,
    ...(payload.xrayPayload ? { xrayPayload: payload.xrayPayload } : {}),
  };
}

/**
 * Normalizes a `VisualPreviewPayload` into a guaranteed non-empty gallery list
 * and a valid clamped `activeIndex`.
 */
export function normalizeVisualPreviewGallery(
  payload: VisualPreviewPayload,
): VisualPreviewGalleryState {
  const fallbackItem = toVisualPreviewItem(payload);
  if (Array.isArray(payload.items) && payload.items.length > 0) {
    const rawItems = payload.items;
    const validItems: VisualPreviewItem[] = [];
    let mappedIndex = -1;
    const requestedIndex =
      typeof payload.activeIndex === "number" && Number.isFinite(payload.activeIndex)
        ? Math.trunc(payload.activeIndex)
        : null;

    for (let i = 0; i < rawItems.length; i += 1) {
      const candidate = rawItems[i];
      if (!isUsablePreviewItem(candidate)) continue;
      if (requestedIndex !== null && i === requestedIndex) {
        mappedIndex = validItems.length;
      }
      validItems.push(candidate);
    }

    if (validItems.length > 0) {
      if (mappedIndex >= 0) {
        return { items: validItems, activeIndex: mappedIndex };
      }
      if (requestedIndex !== null) {
        return {
          items: validItems,
          activeIndex: Math.max(0, Math.min(validItems.length - 1, requestedIndex)),
        };
      }
      const exactIdx = validItems.findIndex(
        (item) => item.src === fallbackItem.src && item.title === fallbackItem.title,
      );
      if (exactIdx >= 0) {
        return { items: validItems, activeIndex: exactIdx };
      }
      const srcIdx = validItems.findIndex((item) => item.src === fallbackItem.src);
      return { items: validItems, activeIndex: srcIdx >= 0 ? srcIdx : 0 };
    }
  }

  return {
    items: [fallbackItem],
    activeIndex: 0,
  };
}

/**
 * Advances or rewinds the active gallery index without wrapping past boundaries.
 */
export function stepVisualPreviewIndex(
  currentIndex: number,
  total: number,
  delta: -1 | 1,
): number {
  if (total <= 1) return 0;
  const safeCurrent = Number.isFinite(currentIndex)
    ? Math.max(0, Math.min(total - 1, Math.trunc(currentIndex)))
    : 0;
  return Math.max(0, Math.min(total - 1, safeCurrent + delta));
}

/**
 * Computes navigation flags and counter label (`2 / 5`) for the visual preview gallery.
 */
export function getVisualPreviewNavState(
  currentIndex: number,
  total: number,
): VisualPreviewNavState {
  if (total <= 0) {
    return {
      hasGallery: false,
      canGoPrev: false,
      canGoNext: false,
      positionLabel: "",
    };
  }
  const safeIndex = Number.isFinite(currentIndex)
    ? Math.max(0, Math.min(total - 1, Math.trunc(currentIndex)))
    : 0;
  const hasGallery = total > 1;
  return {
    hasGallery,
    canGoPrev: hasGallery && safeIndex > 0,
    canGoNext: hasGallery && safeIndex < total - 1,
    positionLabel: `${safeIndex + 1} / ${total}`,
  };
}

/**
 * Combines a clicked item with DOM-collected gallery items into a `VisualPreviewPayload`,
 * ensuring the clicked item's exact index and metadata are preserved.
 */
export function buildVisualPreviewPayload(
  clickedItem: VisualPreviewItem,
  collectedItems: VisualPreviewItem[],
  matchedIndex: number,
): VisualPreviewPayload {
  const validItems = collectedItems.filter(isUsablePreviewItem);
  if (validItems.length === 0) {
    return {
      ...clickedItem,
      items: [clickedItem],
      activeIndex: 0,
    };
  }

  if (matchedIndex >= 0 && matchedIndex < collectedItems.length) {
    // Re-map matchedIndex in case any invalid entries were filtered before it
    let mapped = -1;
    let cursor = 0;
    for (let i = 0; i < collectedItems.length; i += 1) {
      if (!isUsablePreviewItem(collectedItems[i])) continue;
      if (i === matchedIndex) {
        mapped = cursor;
        break;
      }
      cursor += 1;
    }
    if (mapped >= 0) {
      const items = validItems.slice();
      items[mapped] = clickedItem;
      return {
        ...clickedItem,
        items,
        activeIndex: mapped,
      };
    }
  }

  const exactIdx = validItems.findIndex(
    (item) => item.src === clickedItem.src && item.title === clickedItem.title,
  );
  if (exactIdx >= 0) {
    const items = validItems.slice();
    items[exactIdx] = clickedItem;
    return {
      ...clickedItem,
      items,
      activeIndex: exactIdx,
    };
  }

  const srcIdx = validItems.findIndex((item) => item.src === clickedItem.src);
  if (srcIdx >= 0) {
    const items = validItems.slice();
    items[srcIdx] = clickedItem;
    return {
      ...clickedItem,
      items,
      activeIndex: srcIdx,
    };
  }

  return {
    ...clickedItem,
    items: [clickedItem],
    activeIndex: 0,
  };
}

/**
 * Formats the preview window title with optional `current/total` gallery indicator.
 */
export function formatVisualPreviewDocumentTitle(
  itemTitle: string | undefined,
  windowTitle: string,
  activeIndex: number,
  total: number,
): string {
  const cleanTitle = itemTitle?.trim() || "";
  if (total > 1) {
    const safeIdx = Math.max(0, Math.min(total - 1, Math.trunc(activeIndex)));
    const counter = `${safeIdx + 1}/${total}`;
    return cleanTitle ? `${cleanTitle} (${counter}) — ${windowTitle}` : `(${counter}) — ${windowTitle}`;
  }
  return cleanTitle ? `${cleanTitle} — ${windowTitle}` : windowTitle;
}
