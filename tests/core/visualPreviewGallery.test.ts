import { describe, expect, it } from "vitest";
import type { VisualPreviewItem, VisualPreviewPayload } from "../../src/core/types";
import {
  buildVisualPreviewPayload,
  formatVisualPreviewDocumentTitle,
  getVisualPreviewNavState,
  normalizeVisualPreviewGallery,
  stepVisualPreviewIndex,
} from "../../src/core/visualPreviewGallery";

const IMG_1: VisualPreviewItem = {
  src: "data:image/png;base64,AAA",
  title: "Figure 1",
  kind: "image",
  itemKey: "ITEM1",
};

const CHART_2: VisualPreviewItem = {
  src: "data:image/svg+xml;base64,BBB",
  rawSvg: "<svg><rect width='10' height='10'/></svg>",
  title: "Accuracy Chart",
  kind: "diagram",
  itemKey: "ITEM1",
};

const IMG_3: VisualPreviewItem = {
  src: "data:image/png;base64,CCC",
  title: "Generated Illustration",
  kind: "image",
  model: "gpt-image-1",
  provider: "OpenAI",
  itemKey: "ITEM1",
};

describe("visualPreviewGallery", () => {
  describe("normalizeVisualPreviewGallery", () => {
    it("wraps a single legacy payload into a 1-item gallery", () => {
      const state = normalizeVisualPreviewGallery({ ...IMG_1 });
      expect(state.items).toEqual([IMG_1]);
      expect(state.activeIndex).toBe(0);
    });

    it("preserves multi-item gallery order and clamps activeIndex", () => {
      const payload: VisualPreviewPayload = {
        ...CHART_2,
        items: [IMG_1, CHART_2, IMG_3],
        activeIndex: 1,
      };
      expect(normalizeVisualPreviewGallery(payload)).toEqual({
        items: [IMG_1, CHART_2, IMG_3],
        activeIndex: 1,
      });

      expect(
        normalizeVisualPreviewGallery({ ...payload, activeIndex: 99 }).activeIndex,
      ).toBe(2);
      expect(
        normalizeVisualPreviewGallery({ ...payload, activeIndex: -5 }).activeIndex,
      ).toBe(0);
    });

    it("remaps activeIndex when invalid empty entries precede it", () => {
      const payload: VisualPreviewPayload = {
        ...IMG_3,
        items: [{ src: "", title: "Empty" }, IMG_1, CHART_2, IMG_3],
        activeIndex: 3,
      };
      const normalized = normalizeVisualPreviewGallery(payload);
      expect(normalized.items).toEqual([IMG_1, CHART_2, IMG_3]);
      expect(normalized.activeIndex).toBe(2);
    });

    it("matches active item by src and title when activeIndex is omitted", () => {
      const payload: VisualPreviewPayload = {
        ...IMG_3,
        items: [IMG_1, CHART_2, IMG_3],
      };
      const normalized = normalizeVisualPreviewGallery(payload);
      expect(normalized.activeIndex).toBe(2);
    });
  });

  describe("stepVisualPreviewIndex", () => {
    it("moves forward and backward within bounds without wrapping", () => {
      expect(stepVisualPreviewIndex(0, 3, -1)).toBe(0);
      expect(stepVisualPreviewIndex(0, 3, 1)).toBe(1);
      expect(stepVisualPreviewIndex(1, 3, 1)).toBe(2);
      expect(stepVisualPreviewIndex(2, 3, 1)).toBe(2);
      expect(stepVisualPreviewIndex(2, 3, -1)).toBe(1);
    });

    it("returns 0 for empty or single-item galleries", () => {
      expect(stepVisualPreviewIndex(0, 0, 1)).toBe(0);
      expect(stepVisualPreviewIndex(0, 1, 1)).toBe(0);
      expect(stepVisualPreviewIndex(0, 1, -1)).toBe(0);
    });
  });

  describe("getVisualPreviewNavState", () => {
    it("hides gallery controls when there is 0 or 1 item", () => {
      expect(getVisualPreviewNavState(0, 0)).toEqual({
        hasGallery: false,
        canGoPrev: false,
        canGoNext: false,
        positionLabel: "",
      });
      expect(getVisualPreviewNavState(0, 1)).toEqual({
        hasGallery: false,
        canGoPrev: false,
        canGoNext: false,
        positionLabel: "1 / 1",
      });
    });

    it("computes boundary states and position label for multi-item galleries", () => {
      expect(getVisualPreviewNavState(0, 4)).toEqual({
        hasGallery: true,
        canGoPrev: false,
        canGoNext: true,
        positionLabel: "1 / 4",
      });
      expect(getVisualPreviewNavState(2, 4)).toEqual({
        hasGallery: true,
        canGoPrev: true,
        canGoNext: true,
        positionLabel: "3 / 4",
      });
      expect(getVisualPreviewNavState(3, 4)).toEqual({
        hasGallery: true,
        canGoPrev: true,
        canGoNext: false,
        positionLabel: "4 / 4",
      });
    });
  });

  describe("buildVisualPreviewPayload", () => {
    it("targets the exact duplicate visual when matchedIndex points to the second occurrence", () => {
      const dup: VisualPreviewItem = { ...IMG_1 };
      const payload = buildVisualPreviewPayload(dup, [IMG_1, CHART_2, dup], 2);
      expect(payload.activeIndex).toBe(2);
      expect(payload.items).toHaveLength(3);
      expect(payload.items?.[2]).toEqual(dup);
    });

    it("falls back to single-item payload when clicked item is not in collectedItems", () => {
      const payload = buildVisualPreviewPayload(IMG_3, [IMG_1, CHART_2], -1);
      expect(payload.items).toEqual([IMG_3]);
      expect(payload.activeIndex).toBe(0);
    });

    it("falls back to src+title match when matchedIndex is -1", () => {
      const payload = buildVisualPreviewPayload(CHART_2, [IMG_1, CHART_2, IMG_3], -1);
      expect(payload.activeIndex).toBe(1);
      expect(payload.items).toHaveLength(3);
    });
  });

  describe("formatVisualPreviewDocumentTitle", () => {
    it("formats single-item and multi-item document titles cleanly", () => {
      expect(formatVisualPreviewDocumentTitle("Figure 1", "Prism Visual Preview", 0, 1)).toBe(
        "Figure 1 — Prism Visual Preview",
      );
      expect(formatVisualPreviewDocumentTitle("Accuracy Chart", "Prism Visual Preview", 1, 4)).toBe(
        "Accuracy Chart (2/4) — Prism Visual Preview",
      );
      expect(formatVisualPreviewDocumentTitle("", "Prism Visual Preview", 0, 1)).toBe(
        "Prism Visual Preview",
      );
      expect(formatVisualPreviewDocumentTitle("", "Prism Visual Preview", 2, 5)).toBe(
        "(3/5) — Prism Visual Preview",
      );
    });
  });
});
