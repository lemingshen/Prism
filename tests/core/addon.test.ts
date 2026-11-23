import { describe, expect, it, vi } from "vitest";
import { Addon } from "../../src/addon";

describe("Addon restartless lifecycle state", () => {
  it("guards against duplicate window initialization and runs all cleanups on unload", () => {
    const addon = new Addon();
    const fakeWindow = {} as Window;
    const cleanupA = vi.fn();
    const cleanupB = vi.fn();

    expect(addon.markWindowLoaded(fakeWindow)).toBe(true);
    expect(addon.markWindowLoaded(fakeWindow)).toBe(false);

    addon.registerWindowCleanup(fakeWindow, cleanupA);
    addon.registerWindowCleanup(fakeWindow, cleanupB);
    addon.runWindowCleanups(fakeWindow);

    expect(cleanupA).toHaveBeenCalledTimes(1);
    expect(cleanupB).toHaveBeenCalledTimes(1);
    expect(addon.data.loadedWindows.has(fakeWindow)).toBe(false);
    expect(addon.data.windowCleanups.has(fakeWindow)).toBe(false);
  });
});
