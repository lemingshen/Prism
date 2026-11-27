import { describe, expect, it } from "vitest";
import {
  extractChatTurnNavItems,
  resolveActiveTurnIdFromPositions,
} from "../../src/core/chat/turnNavigation";
import type { ChatNode } from "../../src/core/types";

function makeNode(
  partial: Partial<ChatNode> & Pick<ChatNode, "id" | "role">,
  text = "",
): ChatNode {
  return {
    parentId: null,
    childrenIds: [],
    activeChildIndex: 0,
    parts: text ? [{ type: "markdown", text }] : [],
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...partial,
  };
}

describe("right-side chat turn navigator (Gemini-style outline)", () => {
  it("extracts only user turns in order, normalizes multiline prompts, and falls back cleanly for attachment-only turns", () => {
    const path: ChatNode[] = [
      makeNode(
        { id: "u1", role: "user" },
        "Help me generate one slide\n\nto explain   Action Chunking clearly.",
      ),
      makeNode(
        { id: "a1", role: "assistant", parentId: "u1" },
        "Here is a structured slide outline...",
      ),
      makeNode({
        id: "u2",
        role: "user",
        parentId: "a1",
        attachedCommands: [
          {
            id: "skill:summarize",
            kind: "skill",
            trigger: "/summarize",
            label: "Summarize Paper",
          },
        ],
      }),
      makeNode({ id: "a2", role: "assistant", parentId: "u2" }, "Summary..."),
      makeNode({
        id: "u3",
        role: "user",
        parentId: "a2",
        attachedMentions: [
          {
            id: "m1",
            kind: "item",
            key: "P1",
            label: "Cosmo — Contrastive Fusion",
            estimatedTokens: 1200,
          },
        ],
      }),
      makeNode({
        id: "u4",
        role: "user",
        parentId: "u3",
        parts: [{ type: "media_ref", assetId: "media-1", mimeType: "image/png" }],
      }),
      makeNode({
        id: "u5",
        role: "user",
        parentId: "u4",
      }),
    ];

    const items = extractChatTurnNavItems(path, {
      imageFallback: "Image attachment",
      turnFallback: (i) => `Turn ${i}`,
      maxLabelLength: 32,
    });

    expect(items).toHaveLength(5);
    expect(items[0]).toEqual({
      id: "u1",
      turnIndex: 1,
      label: "Help me generate one slide to e…",
      fullText: "Help me generate one slide to explain Action Chunking clearly.",
    });
    expect(items[1]).toMatchObject({ id: "u2", turnIndex: 2, label: "/summarize" });
    expect(items[2]).toMatchObject({
      id: "u3",
      turnIndex: 3,
      label: "@Cosmo — Contrastive Fusion",
    });
    expect(items[3]).toMatchObject({ id: "u4", turnIndex: 4, label: "Image attachment" });
    expect(items[4]).toMatchObject({ id: "u5", turnIndex: 5, label: "Turn 5" });
  });

  it("resolves the active user turn accurately across top, middle, and bottom scroll positions", () => {
    const offsets = [
      { id: "u1", top: 12 },
      { id: "u2", top: 820 },
      { id: "u3", top: 1740 },
      { id: "u4", top: 2450 },
    ];

    // Empty input
    expect(resolveActiveTurnIdFromPositions([], 0, 600, 600)).toBeNull();

    // Very top always selects first turn
    expect(resolveActiveTurnIdFromPositions(offsets, 0, 600, 2900)).toBe("u1");
    expect(resolveActiveTurnIdFromPositions(offsets, 4, 600, 2900)).toBe("u1");

    // Mid-conversation reading anchor (~upper quarter, capped at 120px)
    expect(resolveActiveTurnIdFromPositions(offsets, 400, 600, 2900)).toBe("u1");
    expect(resolveActiveTurnIdFromPositions(offsets, 720, 600, 2900)).toBe("u2");
    expect(resolveActiveTurnIdFromPositions(offsets, 1650, 600, 2900)).toBe("u3");

    // Near bottom highlights the last turn even if the final turn is short
    expect(resolveActiveTurnIdFromPositions(offsets, 2290, 600, 2900)).toBe("u4");

    // Non-scrollable short thread stays on first turn at scrollTop=0
    expect(
      resolveActiveTurnIdFromPositions(
        [
          { id: "u1", top: 10 },
          { id: "u2", top: 200 },
        ],
        0,
        600,
        420,
      ),
    ).toBe("u1");
  });
});
