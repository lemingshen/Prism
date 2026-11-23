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

/**
 * Renders any LaTeX math expression (inline or display) using the off-the-shelf KaTeX engine.
 * Safe against partial/streaming LaTeX input (`throwOnError: false`) and XSS (`trust: false`).
 */
export function renderLatexWithKatex(latex: string, display: "inline" | "block"): string {
  const trimmed = latex.trim();
  if (!trimmed) {
    return `<code class="prism-inline-code">\\;</code>`;
  }
  try {
    return katex.renderToString(trimmed, {
      ...PRISM_KATEX_OPTIONS,
      displayMode: display === "block",
      output: "htmlAndMathml",
    });
  } catch {
    return `<code class="prism-inline-code">${escapeHtml(trimmed)}</code>`;
  }
}
