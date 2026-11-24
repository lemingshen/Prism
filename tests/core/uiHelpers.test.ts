import { describe, expect, it } from "vitest";
import {
  clampSidebarWidth,
  deriveThreadTitle,
  estimateTokens,
  formatShortcutLabel,
  formatTokenCount,
  isToggleSidebarShortcut,
  normalizeShortcutSpec,
  parseInlineSegments,
} from "../../src/core/uiHelpers";
import type { CitationAnchor } from "../../src/core/types";

describe("uiHelpers", () => {
  it("estimates and formats token counts for English and CJK text", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("Hello world from Zotero")).toBeGreaterThan(3);
    expect(estimateTokens("这篇论文提出了新的方法")).toBeGreaterThan(5);
    expect(formatTokenCount(420)).toBe("420");
    expect(formatTokenCount(4250)).toBe("4.3k");
    expect(formatTokenCount(14200)).toBe("14k");
    expect(formatTokenCount(1_000_000)).toBe("1M");
    expect(formatTokenCount(1_050_000)).toBe("1.05M");
  });

  it("derives concise thread titles", () => {
    expect(deriveThreadTitle("   ")).toBe("New chat");
    expect(deriveThreadTitle("Explain Table 2")).toBe("Explain Table 2");
    const longPrompt =
      "Can you explain the experimental setup and compare it with all prior baselines in detail?";
    const title = deriveThreadTitle(longPrompt, 30);
    expect(title.length).toBeLessThanOrEqual(30);
    expect(title.endsWith("…")).toBe(true);
  });

  it("matches Cmd+J on macOS and Ctrl+J on Windows/Linux only", () => {
    expect(
      isToggleSidebarShortcut(
        { key: "j", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
        true,
      ),
    ).toBe(true);
    expect(
      isToggleSidebarShortcut(
        { key: "J", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
        false,
      ),
    ).toBe(true);
    expect(
      isToggleSidebarShortcut(
        { key: "j", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true },
        true,
      ),
    ).toBe(false);
    expect(
      isToggleSidebarShortcut(
        { key: "j", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false },
        true,
      ),
    ).toBe(false);
  });

  it("parses inline bold, code, and interactive citation chips", () => {
    const citations: CitationAnchor[] = [
      {
        id: "1",
        itemKey: "ABCD1234",
        pageNumber: 4,
        pageIndex: 3,
        quoteSnippet: "Attention scales quadratically with sequence length.",
        label: "p. 4",
      },
    ];

    const segments = parseInlineSegments(
      "The **main bottleneck** is `O(n^2)` complexity [1].",
      citations,
    );

    expect(segments).toEqual([
      { type: "text", value: "The " },
      { type: "strong", value: "main bottleneck" },
      { type: "text", value: " is " },
      { type: "code", value: "O(n^2)" },
      { type: "text", value: " complexity " },
      { type: "citation", label: "p. 4", citation: citations[0] },
      { type: "text", value: "." },
    ]);

    const richSegments = parseInlineSegments(
      "See [HeteroFL](https://arxiv.org/abs/2010.01264) for *adaptive* ~~old~~ widths and [bad](javascript:alert(1)).",
    );
    expect(richSegments).toEqual([
      { type: "text", value: "See " },
      { type: "link", label: "HeteroFL", href: "https://arxiv.org/abs/2010.01264" },
      { type: "text", value: " for " },
      { type: "em", value: "adaptive" },
      { type: "text", value: " " },
      { type: "del", value: "old" },
      { type: "text", value: " widths and [bad](javascript:alert(1))." },
    ]);
  });

  it("supports custom configurable sidebar shortcuts across macOS and Windows/Linux", () => {
    expect(normalizeShortcutSpec("cmd+shift+p")).toBe("Accel+Shift+P");
    expect(formatShortcutLabel("Accel+Shift+P", true)).toBe("⇧⌘P");
    expect(formatShortcutLabel("Accel+Shift+P", false)).toBe("Ctrl+Shift+P");
    expect(
      isToggleSidebarShortcut(
        { key: "p", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true },
        true,
        "Accel+Shift+P",
      ),
    ).toBe(true);
    expect(
      isToggleSidebarShortcut(
        { key: "p", metaKey: false, ctrlKey: false, altKey: true, shiftKey: false },
        false,
        "Alt+P",
      ),
    ).toBe(true);
  });

  it("clamps sidebar width within safe bounds", () => {
    expect(clampSidebarWidth(120)).toBe(320);
    expect(clampSidebarWidth(420.6)).toBe(421);
    expect(clampSidebarWidth(999)).toBe(680);
    expect(clampSidebarWidth(Number.NaN)).toBe(380);
  });
});
