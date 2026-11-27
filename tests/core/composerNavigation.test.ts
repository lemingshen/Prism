import { describe, expect, it, vi } from "vitest";
import {
  applyComposerCaretNavigation,
  isComposerNavigationKey,
  resolveComposerNavigationAction,
} from "../../src/core/composerNavigation";

describe("composerNavigation", () => {
  it("recognizes all caret navigation keys and ignores printable / command keys", () => {
    for (const key of [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      "PageUp",
      "PageDown",
    ]) {
      expect(isComposerNavigationKey(key)).toBe(true);
    }
    for (const key of ["a", "Enter", "Escape", "Tab", "Backspace", "Delete", "Shift"]) {
      expect(isComposerNavigationKey(key)).toBe(false);
    }
  });

  it("maps macOS direction keys with Shift, Option, and Command modifiers accurately", () => {
    expect(
      resolveComposerNavigationAction({ key: "ArrowLeft" }, { isMac: true, selectionCollapsed: true }),
    ).toEqual({
      kind: "modify",
      alter: "move",
      direction: "left",
      granularity: "character",
    });

    expect(
      resolveComposerNavigationAction(
        { key: "ArrowRight", shiftKey: true },
        { isMac: true, selectionCollapsed: true },
      ),
    ).toEqual({
      kind: "modify",
      alter: "extend",
      direction: "right",
      granularity: "character",
    });

    expect(
      resolveComposerNavigationAction(
        { key: "ArrowLeft", altKey: true },
        { isMac: true, selectionCollapsed: true },
      ),
    ).toEqual({
      kind: "modify",
      alter: "move",
      direction: "left",
      granularity: "word",
    });

    expect(
      resolveComposerNavigationAction(
        { key: "ArrowRight", metaKey: true },
        { isMac: true, selectionCollapsed: true },
      ),
    ).toEqual({
      kind: "modify",
      alter: "move",
      direction: "forward",
      granularity: "lineboundary",
    });

    expect(
      resolveComposerNavigationAction(
        { key: "ArrowUp", metaKey: true },
        { isMac: true, selectionCollapsed: true },
      ),
    ).toEqual({
      kind: "doc-boundary",
      alter: "move",
      edge: "start",
    });

    expect(
      resolveComposerNavigationAction(
        { key: "ArrowDown", altKey: true, shiftKey: true },
        { isMac: true, selectionCollapsed: true },
      ),
    ).toEqual({
      kind: "paragraph-boundary",
      alter: "extend",
      direction: "forward",
    });

    // Preserves macOS Zotero tab switching (Cmd+Opt+Arrow)
    expect(
      resolveComposerNavigationAction(
        { key: "ArrowLeft", metaKey: true, altKey: true },
        { isMac: true, selectionCollapsed: true },
      ),
    ).toBeNull();
  });

  it("maps Windows/Linux direction keys, Ctrl+Word, Home/End, and selection collapsing", () => {
    expect(
      resolveComposerNavigationAction(
        { key: "ArrowRight", ctrlKey: true },
        { isMac: false, selectionCollapsed: true },
      ),
    ).toEqual({
      kind: "modify",
      alter: "move",
      direction: "right",
      granularity: "word",
    });

    expect(
      resolveComposerNavigationAction({ key: "Home" }, { isMac: false, selectionCollapsed: true }),
    ).toEqual({
      kind: "modify",
      alter: "move",
      direction: "backward",
      granularity: "lineboundary",
    });

    expect(
      resolveComposerNavigationAction(
        { key: "End", ctrlKey: true, shiftKey: true },
        { isMac: false, selectionCollapsed: true },
      ),
    ).toEqual({
      kind: "doc-boundary",
      alter: "extend",
      edge: "end",
    });

    // Plain ArrowLeft/ArrowRight on a non-collapsed selection collapses to start/end edge
    expect(
      resolveComposerNavigationAction(
        { key: "ArrowLeft" },
        { isMac: false, selectionCollapsed: false },
      ),
    ).toEqual({
      kind: "collapse-to-edge",
      edge: "start",
    });

    expect(
      resolveComposerNavigationAction(
        { key: "ArrowRight" },
        { isMac: true, selectionCollapsed: false },
      ),
    ).toEqual({
      kind: "collapse-to-edge",
      edge: "end",
    });

    // Plain ArrowUp/ArrowDown on a non-collapsed selection collapses first then moves by line
    expect(
      resolveComposerNavigationAction(
        { key: "ArrowDown" },
        { isMac: false, selectionCollapsed: false },
      ),
    ).toEqual({
      kind: "modify",
      alter: "move",
      direction: "forward",
      granularity: "line",
      collapseFirst: "end",
    });
  });

  it("never intercepts active IME compositions", () => {
    expect(
      resolveComposerNavigationAction(
        { key: "ArrowRight", isComposing: true },
        { isMac: true, selectionCollapsed: true },
      ),
    ).toBeNull();
    expect(
      resolveComposerNavigationAction(
        { key: "ArrowDown", keyCode: 229 },
        { isMac: false, selectionCollapsed: true },
      ),
    ).toBeNull();
  });

  it("moves selection, clamps boundary escapes inside editorRoot, retains focus, and calls preventDefault", () => {
    const insideNode = { nodeType: 3, data: "hello" } as unknown as Text;
    const outsideNode = { nodeType: 1 } as unknown as HTMLElement;

    let currentFocus: Node = insideNode;
    let currentOffset = 3;
    const setBaseAndExtent = vi.fn(
      (_an: Node, _ao: number, fn: Node, fo: number) => {
        currentFocus = fn;
        currentOffset = fo;
      },
    );
    const collapse = vi.fn((node: Node, offset: number) => {
      currentFocus = node;
      currentOffset = offset;
    });
    const modify = vi.fn((_alter?: string, dir?: string) => {
      if (dir === "left") {
        // Simulate Gecko escaping out of the contenteditable boundary on ArrowLeft at offset 0
        currentFocus = outsideNode;
        currentOffset = 0;
      } else {
        currentOffset += 1;
      }
    });

    const mockSelection = {
      get anchorNode() {
        return currentFocus;
      },
      get anchorOffset() {
        return currentOffset;
      },
      get focusNode() {
        return currentFocus;
      },
      get focusOffset() {
        return currentOffset;
      },
      isCollapsed: true,
      rangeCount: 0,
      collapse,
      setBaseAndExtent,
      modify,
    };

    const focusSpy = vi.fn();
    const mockDoc = {
      activeElement: outsideNode,
      defaultView: {
        getSelection: () => mockSelection,
        navigator: { platform: "MacIntel", userAgent: "Gecko/20100101 Firefox/140.0" },
      },
    };
    const editorRoot = {
      ownerDocument: mockDoc,
      contains: (node: Node | null) => node === insideNode || node === (editorRoot as unknown as Node),
      focus: focusSpy,
    } as unknown as HTMLElement;

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const leftEvent = {
      key: "ArrowLeft",
      defaultPrevented: false,
      preventDefault,
      stopPropagation,
    } as unknown as KeyboardEvent;

    const handled = applyComposerCaretNavigation({
      editorRoot,
      event: leftEvent,
      isMac: true,
    });

    expect(handled).toBe(true);
    expect(modify).toHaveBeenCalledWith("move", "left", "character");
    // Escaped selection was clamped back to insideNode
    expect(setBaseAndExtent).toHaveBeenCalledWith(insideNode, 3, insideNode, 3);
    expect(currentFocus).toBe(insideNode);
    // Focus was locked back on editorRoot and Gecko default action prevented
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
  });

  it("skips events that ProseMirror or autocomplete pickers already defaultPrevented", () => {
    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const handled = applyComposerCaretNavigation({
      editorRoot: {} as HTMLElement,
      event: {
        key: "ArrowDown",
        defaultPrevented: true,
        preventDefault,
        stopPropagation,
      } as unknown as KeyboardEvent,
      isMac: true,
    });
    expect(handled).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
