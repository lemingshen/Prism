/**
 * CSS custom properties mirrored directly from Zotero's main window `:root`
 * so Prism always matches Zotero's active Light, Dark, or custom theme.
 */
export const ZOTERO_THEME_VAR_NAMES = [
  "--accent-azure",
  "--accent-blue",
  "--accent-blue10",
  "--accent-blue30",
  "--accent-blue50",
  "--accent-green",
  "--accent-red",
  "--accent-white",
  "--accent-yellow",
  "--fill-primary",
  "--fill-secondary",
  "--fill-tertiary",
  "--fill-quarternary",
  "--fill-quinary",
  "--fill-senary",
  "--color-background",
  "--color-border",
  "--color-border50",
  "--color-button",
  "--color-control",
  "--color-invalid",
  "--color-invalid-background",
  "--color-panedivider",
  "--color-sidepane",
  "--color-tabbar",
  "--color-toolbar",
  "--color-scrollbar",
  "--color-scrollbar-hover",
  "--color-quinary-on-background",
  "--color-quarternary-on-background",
  "--color-quinary-on-sidepane",
  "--color-quarternary-on-sidepane",
  "--material-background",
  "--material-button",
  "--material-control",
  "--material-sidepane",
  "--material-toolbar",
  "--material-mix-quinary",
  "--material-mix-quarternary",
] as const;

/**
 * Parses a hex (`#rgb` / `#rrggbb`) or `rgb(...)` / `rgba(...)` CSS color
 * and returns whether it represents a dark surface (relative luminance < 0.45).
 */
export function isDarkCssColor(color: string): boolean | null {
  const value = color.trim().toLowerCase();
  if (!value) {
    return null;
  }

  let r: number;
  let g: number;
  let b: number;

  const hexMatch = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hexMatch) {
    const hex = hexMatch[1] ?? "";
    if (hex.length === 3) {
      r = parseInt(hex[0]! + hex[0]!, 16);
      g = parseInt(hex[1]! + hex[1]!, 16);
      b = parseInt(hex[2]! + hex[2]!, 16);
    } else {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    }
  } else {
    const rgbMatch = value.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/);
    if (!rgbMatch) {
      return null;
    }
    r = Number(rgbMatch[1]);
    g = Number(rgbMatch[2]);
    b = Number(rgbMatch[3]);
  }

  if (![r, g, b].every((n) => Number.isFinite(n))) {
    return null;
  }

  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance < 0.45;
}

export function resolveColorScheme(
  backgroundColor: string | undefined,
  mediaPrefersDark: boolean,
): "light" | "dark" {
  if (backgroundColor) {
    const parsed = isDarkCssColor(backgroundColor);
    if (parsed !== null) {
      return parsed ? "dark" : "light";
    }
  }
  return mediaPrefersDark ? "dark" : "light";
}
