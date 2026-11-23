import { resolveColorScheme, ZOTERO_THEME_VAR_NAMES } from "../core/themeHelpers";
import type { ThemeSnapshot } from "../core/types";

export function readZoteroTheme(win: Window): ThemeSnapshot {
  const vars: Record<string, string> = {};
  const docEl = win.document.documentElement;
  const computed = win.getComputedStyle(docEl);

  if (computed) {
    for (const name of ZOTERO_THEME_VAR_NAMES) {
      const value = computed.getPropertyValue(name).trim();
      if (value) {
        vars[name] = value;
      }
    }
  }

  const mediaPrefersDark =
    typeof win.matchMedia === "function"
      ? Boolean(win.matchMedia("(prefers-color-scheme: dark)")?.matches)
      : false;

  const sidepaneBg = vars["--color-sidepane"] ?? vars["--color-background"];
  const colorScheme = resolveColorScheme(sidepaneBg, mediaPrefersDark);

  return { colorScheme, vars };
}

export function watchZoteroTheme(
  win: Window,
  onThemeChange: (theme: ThemeSnapshot) => void,
): () => void {
  let lastSerialized = "";

  const emitIfChanged = () => {
    const next = readZoteroTheme(win);
    const serialized = JSON.stringify(next);
    if (serialized === lastSerialized) {
      return;
    }
    lastSerialized = serialized;
    onThemeChange(next);
  };

  const disposers: Array<() => void> = [];

  if (typeof win.matchMedia === "function") {
    const mediaQuery = win.matchMedia("(prefers-color-scheme: dark)");
    if (mediaQuery) {
      const onMediaChange = () => {
        // Wait a tick for Zotero's stylesheets to settle after color-scheme switch
        win.setTimeout(emitIfChanged, 20);
      };
      mediaQuery.addEventListener("change", onMediaChange);
      disposers.push(() => mediaQuery.removeEventListener("change", onMediaChange));
    }
  }

  if (typeof MutationObserver !== "undefined" && win.document.documentElement) {
    const observer = new MutationObserver(() => {
      win.setTimeout(emitIfChanged, 20);
    });
    observer.observe(win.document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class", "data-theme", "darkmode", "lwt-popup-brighttext"],
    });
    disposers.push(() => observer.disconnect());
  }

  return () => {
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // Ignore teardown errors
      }
    }
  };
}
