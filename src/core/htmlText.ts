/**
 * Pure TypeScript HTML-to-Structured-Pages text extractor for Zotero Web Snapshots & EPUB HTML
 * documents (Epic 12: FR-12.3). Zero DOM globals — 100% unit-testable in Vitest.
 */

export interface ExtractedHtmlSectionPage {
  pageNumber: number;
  pageIndex: number;
  sectionTitle?: string;
  text: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  copy: "©",
};

function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, body: string) => {
    const lower = body.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full;
    }
    return NAMED_ENTITIES[lower] ?? full;
  });
}

/**
 * Strips `<script>`, `<style>`, `<noscript>`, `<svg>`, and navigation boilerplate from an HTML
 * document and preserves heading & paragraph structure as clean Markdown-like text.
 */
export function extractReadableTextFromHtml(html: string): {
  title?: string;
  text: string;
} {
  if (!html || !html.trim()) {
    return { text: "" };
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]
    ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim()
    : undefined;

  // Prefer <article> or <main> if substantial, otherwise use <body> or full HTML
  const mainMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ??
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  let body = mainMatch?.[1] && mainMatch[1].length >= 250 ? mainMatch[1] : html;

  // Strip non-content tags completely
  body = body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|template|svg|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");

  // Convert headings into Markdown headings so section breaks stay clear
  body = body.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
    const cleanHeading = decodeHtmlEntities(inner.replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanHeading) return "\n\n";
    return `\n\n${"#".repeat(Math.min(4, Number(level) || 2))} ${cleanHeading}\n\n`;
  });

  // Preserve list items and block paragraph breaks
  body = body
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|blockquote|pre|tr|li|dt|dd|figcaption)>/gi, "\n\n")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");

  const text = decodeHtmlEntities(body)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { title: title || undefined, text };
}

/**
 * Splits extracted HTML / EPUB section text cleanly into logical page-sized chunks (~4,200 chars),
 * tracking the active Markdown heading for each chunk as `sectionTitle`.
 */
export function splitReadableTextIntoSectionPages(
  text: string,
  options?: { targetChunkChars?: number; maxPages?: number },
): ExtractedHtmlSectionPage[] {
  const normalized = text.trim();
  if (!normalized) return [];

  const target = Math.max(1200, options?.targetChunkChars ?? 4200);
  const maxPages = Math.max(1, options?.maxPages ?? 80);

  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const pages: ExtractedHtmlSectionPage[] = [];
  let buffer: string[] = [];
  let bufferChars = 0;
  let currentHeading: string | undefined;
  let chunkHeading: string | undefined;

  const flush = () => {
    if (buffer.length === 0 || pages.length >= maxPages) return;
    const idx = pages.length;
    pages.push({
      pageNumber: idx + 1,
      pageIndex: idx,
      sectionTitle: chunkHeading,
      text: buffer.join("\n\n").trim(),
    });
    buffer = [];
    bufferChars = 0;
    chunkHeading = currentHeading;
  };

  for (const para of paragraphs) {
    const headingMatch = para.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch?.[1]) {
      // Flush before major heading if buffer already has substantial text
      if (bufferChars >= target * 0.45) {
        flush();
      }
      currentHeading = headingMatch[1].trim().slice(0, 120);
      if (!chunkHeading) chunkHeading = currentHeading;
    }

    if (bufferChars > 0 && bufferChars + para.length + 2 > target) {
      flush();
    }
    if (pages.length >= maxPages) break;

    if (!chunkHeading && currentHeading) {
      chunkHeading = currentHeading;
    }
    buffer.push(para);
    bufferChars += para.length + 2;
  }

  flush();
  return pages;
}

export function extractHtmlDocumentPages(
  html: string,
  options?: { targetChunkChars?: number; maxPages?: number },
): { title?: string; pages: ExtractedHtmlSectionPage[] } {
  const { title, text } = extractReadableTextFromHtml(html);
  const pages = splitReadableTextIntoSectionPages(text, options);
  return { title, pages };
}
