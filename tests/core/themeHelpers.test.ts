import { describe, expect, it } from "vitest";
import { isDarkCssColor, resolveColorScheme } from "../../src/core/themeHelpers";

describe("themeHelpers", () => {
  it("classifies Zotero light and dark colors accurately", () => {
    // Zotero light mode colors
    expect(isDarkCssColor("#f2f2f2")).toBe(false);
    expect(isDarkCssColor("#fff")).toBe(false);
    expect(isDarkCssColor("rgb(242, 242, 242)")).toBe(false);

    // Zotero dark mode colors
    expect(isDarkCssColor("#303030")).toBe(true);
    expect(isDarkCssColor("#1e1e1e")).toBe(true);
    expect(isDarkCssColor("rgb(48, 48, 48)")).toBe(true);

    // Unparseable values fall back gracefully
    expect(isDarkCssColor("transparent")).toBeNull();
  });

  it("prefers Zotero surface luminance and falls back to media query", () => {
    expect(resolveColorScheme("#303030", false)).toBe("dark");
    expect(resolveColorScheme("#f2f2f2", true)).toBe("light");
    expect(resolveColorScheme(undefined, true)).toBe("dark");
    expect(resolveColorScheme(undefined, false)).toBe("light");
  });
});
