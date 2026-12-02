import katex from "katex";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export const PRISM_KATEX_OPTIONS = {
  throwOnError: false,
  strict: false,
  trust: false,
  macros: {
    "\\RR": "\\mathbb{R}",
    "\\NN": "\\mathbb{N}",
    "\\ZZ": "\\mathbb{Z}",
    "\\EE": "\\mathbb{E}",
    "\\PP": "\\mathbb{P}",
  },
} as const;

const KATEX_LRU_MAX = 512;
const katexRenderCache = new Map<string, string>();

export function clearKatexRenderCache(): void {
  katexRenderCache.clear();
}

/**
 * Renders any LaTeX math expression (inline or display) using the off-the-shelf KaTeX engine.
 * Safe against partial/streaming LaTeX input (`throwOnError: false`) and XSS (`trust: false`).
 * Results are cached in a bounded LRU map so streaming deltas and paper switches never re-render
 * identical LaTeX formulas on the Gecko main thread.
 */
export function renderLatexWithKatex(latex: string, display: "inline" | "block"): string {
  const trimmed = latex.trim();
  if (!trimmed) {
    return `<code class="prism-inline-code">\\;</code>`;
  }
  const cacheKey = `${display === "block" ? "1" : "0"}\0${trimmed}`;
  const cached = katexRenderCache.get(cacheKey);
  if (cached !== undefined) {
    katexRenderCache.delete(cacheKey);
    katexRenderCache.set(cacheKey, cached);
    return cached;
  }
  let html: string;
  try {
    html = katex.renderToString(trimmed, {
      ...PRISM_KATEX_OPTIONS,
      displayMode: display === "block",
      output: "htmlAndMathml",
    });
  } catch {
    html = `<code class="prism-inline-code">${escapeHtml(trimmed)}</code>`;
  }
  if (trimmed.length <= 8_000) {
    if (katexRenderCache.size >= KATEX_LRU_MAX) {
      const oldestKey = katexRenderCache.keys().next().value;
      if (oldestKey !== undefined) {
        katexRenderCache.delete(oldestKey);
      }
    }
    katexRenderCache.set(cacheKey, html);
  }
  return html;
}
