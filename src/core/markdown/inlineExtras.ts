import { decode as decodeHtmlEntities } from "he";
import * as nodeEmoji from "node-emoji";

/**
 * Extra icon shortcodes (FontAwesome / Editor.md / common aliases) not in standard Unicode GFM emoji.
 */
const EXTRA_EMOJI_ALIASES: Record<string, string> = {
  "fa-star": "★",
  "fa-gear": "⚙",
  "fa-cog": "⚙",
  "fa-check": "✓",
  "fa-times": "✕",
  "fa-heart": "♥",
  "fa-book": "📖",
  "fa-link": "🔗",
  "fa-code": "⌘",
  "fa-warning": "⚠",
  "fa-info": "ℹ",
  "editormd-logo": "📝",
  "editormd-logo-1x": "📝",
  "editormd-logo-2x": "📝",
  "editormd-logo-3x": "📝",
  "editormd-logo-4x": "📝",
  "editormd-logo-5x": "📝",
  "editormd-logo-6x": "📝",
  "editormd-logo-7x": "📝",
  "editormd-logo-8x": "📝",
};

/**
 * Resolves a `:shortcode:` string (with or without surrounding colons) to a rendered Unicode emoji/symbol.
 */
export function resolveEmojiShortcode(rawName: string): string | null {
  const name = rawName.replace(/^:|:$/g, "").trim().toLowerCase();
  if (!name) return null;
  if (EXTRA_EMOJI_ALIASES[name]) {
    return EXTRA_EMOJI_ALIASES[name]!;
  }
  const found = nodeEmoji.get(name);
  if (typeof found === "string" && found.length > 0 && found !== `:${name}:`) {
    return found;
  }
  return null;
}

/**
 * Decodes a single HTML5 named/decimal/hex entity (e.g. `&copy;`, `&sup2;`, `&frac34;`, `&#x1F600;`).
 * Returns `null` if the string is not a valid HTML entity.
 */
export function decodeHtmlEntityToken(rawEntity: string): string | null {
  if (!/^&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});$/i.test(rawEntity)) {
    return null;
  }
  try {
    const decoded = decodeHtmlEntities(rawEntity, { strict: true });
    return decoded && decoded !== rawEntity ? decoded : null;
  } catch {
    return null;
  }
}
