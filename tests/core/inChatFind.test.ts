import { describe, expect, it } from "vitest";
import {
  extractSeedQueryFromSelection,
  findTextMatchRanges,
  isInChatFindAgainShortcut,
  isInChatFindShortcut,
  stepInChatMatchIndex,
} from "../../src/core/inChatFind";

describe("inChatFind", () => {
  it("matches Ctrl/Cmd+F strictly without Shift or Alt so Cmd/Ctrl+Shift+F stays global chat search", () => {
    // macOS Cmd+F
    expect(
      isInChatFindShortcut(
        { key: "f", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
        true,
      ),
    ).toBe(true);
    expect(
      isInChatFindShortcut(
        { key: "F", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
        true,
      ),
    ).toBe(true);
    // Cmd+Shift+F is cross-chat search, NOT in-chat find
    expect(
      isInChatFindShortcut(
        { key: "f", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false },
        true,
      ),
    ).toBe(false);
    // Ctrl+F on macOS should not trigger Cmd+F
    expect(
      isInChatFindShortcut(
        { key: "f", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false },
        true,
      ),
    ).toBe(false);

    // Windows / Linux Ctrl+F
    expect(
      isInChatFindShortcut(
        { key: "f", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false },
        false,
      ),
    ).toBe(true);
    expect(
      isInChatFindShortcut(
        { key: "f", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false },
        false,
      ),
    ).toBe(false);
    expect(
      isInChatFindShortcut(
        { key: "f", metaKey: false, ctrlKey: true, shiftKey: false, altKey: true },
        false,
      ),
    ).toBe(false);
  });

  it("recognizes Find Next / Find Previous shortcuts (Cmd/Ctrl+G, Shift, F3)", () => {
    expect(
      isInChatFindAgainShortcut(
        { key: "g", metaKey: true, ctrlKey: false, shiftKey: false, altKey: false },
        true,
      ),
    ).toBe("next");
    expect(
      isInChatFindAgainShortcut(
        { key: "G", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false },
        true,
      ),
    ).toBe("prev");
    expect(
      isInChatFindAgainShortcut(
        { key: "g", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false },
        false,
      ),
    ).toBe("next");
    expect(
      isInChatFindAgainShortcut(
        { key: "F3", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false },
        false,
      ),
    ).toBe("next");
    expect(
      isInChatFindAgainShortcut(
        { key: "F3", metaKey: false, ctrlKey: false, shiftKey: true, altKey: false },
        true,
      ),
    ).toBe("prev");
    expect(
      isInChatFindAgainShortcut(
        { key: "g", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false },
        true,
      ),
    ).toBeNull();
  });

  it("finds all non-overlapping case-insensitive, case-sensitive, and CJK match ranges", () => {
    expect(findTextMatchRanges("Transformer and transformer models", "transformer")).toEqual([
      { start: 0, end: 11 },
      { start: 16, end: 27 },
    ]);

    expect(
      findTextMatchRanges("Transformer and transformer models", "Transformer", {
        caseSensitive: true,
      }),
    ).toEqual([{ start: 0, end: 11 }]);

    // Non-overlapping repeated substring
    expect(findTextMatchRanges("aaaaa", "aa")).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);

    // CJK substring matching
    expect(findTextMatchRanges("对比学习在多模态对比任务中的效果", "对比")).toEqual([
      { start: 0, end: 2 },
      { start: 8, end: 10 },
    ]);

    // Respects maxMatches cap
    expect(findTextMatchRanges("x x x x x", "x", { maxMatches: 3 })).toHaveLength(3);

    // Empty inputs return no ranges
    expect(findTextMatchRanges("", "test")).toEqual([]);
    expect(findTextMatchRanges("hello", "")).toEqual([]);
  });

  it("cycles active match indices cleanly with wrap-around", () => {
    expect(stepInChatMatchIndex(0, 0, 1)).toBe(-1);
    expect(stepInChatMatchIndex(-1, 4, 1)).toBe(0);
    expect(stepInChatMatchIndex(-1, 4, -1)).toBe(3);
    expect(stepInChatMatchIndex(0, 4, 1)).toBe(1);
    expect(stepInChatMatchIndex(3, 4, 1)).toBe(0);
    expect(stepInChatMatchIndex(0, 4, -1)).toBe(3);
    expect(stepInChatMatchIndex(2, 4, -1)).toBe(1);
  });

  it("extracts concise single-line seed queries from selected chat text", () => {
    expect(extractSeedQueryFromSelection("  contrastive\n  fusion  ")).toBe("contrastive fusion");
    expect(extractSeedQueryFromSelection("   ")).toBe("");
    expect(extractSeedQueryFromSelection(null)).toBe("");
    expect(extractSeedQueryFromSelection("a".repeat(121))).toBe("");
  });
});
