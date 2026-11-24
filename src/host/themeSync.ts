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
  let disposed = false;
  let pendingTimer: number | null = null;

  const emitIfChanged = () => {
    pendingTimer = null;
    if (disposed || win.closed) return;
    const next = readZoteroTheme(win);
    const serialized = JSON.stringify(next);
    if (serialized === lastSerialized) {
      return;
    }
    lastSerialized = serialized;
    onThemeChange(next);
  };

  const scheduleEmit = () => {
    if (disposed || win.closed) return;
    if (pendingTimer !== null) {
      win.clearTimeout(pendingTimer);
    }
    // Wait a tick for Zotero's stylesheets to settle after color-scheme switch
    pendingTimer = win.setTimeout(emitIfChanged, 20);
  };

  const disposers: Array<() => void> = [];

  if (typeof win.matchMedia === "function") {
    const mediaQuery = win.matchMedia("(prefers-color-scheme: dark)");
    if (mediaQuery) {
      mediaQuery.addEventListener("change", scheduleEmit);
      disposers.push(() => mediaQuery.removeEventListener("change", scheduleEmit));
    }
  }

  if (typeof MutationObserver !== "undefined" && win.document.documentElement) {
    const observer = new MutationObserver(() => {
      scheduleEmit();
    });
    observer.observe(win.document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class", "data-theme", "darkmode", "lwt-popup-brighttext"],
    });
    disposers.push(() => observer.disconnect());
  }

  return () => {
    disposed = true;
    if (pendingTimer !== null) {
      try {
        win.clearTimeout(pendingTimer);
      } catch {
        // Ignore teardown timer clear errors
      }
      pendingTimer = null;
    }
    for (const dispose of disposers) {
      try {
        dispose();
      } catch {
        // Ignore teardown errors
      }
    }
  };
}
