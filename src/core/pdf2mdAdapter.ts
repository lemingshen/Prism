/**
 * Off-the-shelf LLM-tailored PDF-to-Markdown processor powered by `@opendocsg/pdf2md` (+ `unpdf`).
 *
 * Used automatically whenever the active LLM provider/model does NOT natively accept raw PDF
 * uploads (e.g. DeepSeek, Ollama, LM Studio, text-only custom OpenAI-compatible gateways),
 * as well as for local indexing, cross-paper synthesis, and structured extraction workflows.
 *
 * Runs 100% locally in-process (zero native binaries, zero external worker files, browser &
 * Firefox/Gecko compatible) and emits clean, heading/list/paragraph-structured Markdown split
 * into exact 1-based pages via `@opendocsg/pdf2md`'s `<!-- PAGE_BREAK -->` delimiters.
 */

import pdf2md from "@opendocsg/pdf2md";

export interface MarkdownPdfPage {
  pageNumber: number;
  pageIndex: number;
  text: string;
}

export interface MarkdownPdfResult {
  pages: MarkdownPdfPage[];
  totalPages: number;
  fullMarkdown: string;
}

/**
 * Splits `@opendocsg/pdf2md` output on its canonical `<!-- PAGE_BREAK -->` markers
 * into exact 1-based page records while cleaning excessive whitespace.
 */
export function splitPdf2MdMarkdownIntoPages(rawMarkdown: string): MarkdownPdfPage[] {
  if (!rawMarkdown || !rawMarkdown.trim()) {
    return [];
  }
  const segments = rawMarkdown.split(/<!--\s*PAGE_BREAK\s*-->/i);
  const pages: MarkdownPdfPage[] = [];
  segments.forEach((seg, idx) => {
    const cleaned = seg
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (cleaned) {
      pages.push({
        pageNumber: idx + 1,
        pageIndex: idx,
        text: cleaned,
      });
    }
  });
  return pages;
}

/**
 * Converts a raw PDF binary (`Uint8Array` / `ArrayBuffer`) into page-indexed,
 * LLM-optimized Markdown using `@opendocsg/pdf2md`.
 */
export async function convertPdfBytesToMarkdownPages(
  pdfBytes: Uint8Array | ArrayBuffer,
): Promise<MarkdownPdfResult> {
  const input = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  if (input.byteLength === 0) {
    return { pages: [], totalPages: 0, fullMarkdown: "" };
  }

  let detectedPageCount = 0;
  const markdown = await pdf2md(input, {
    documentParsed: (pdfDocument: { numPages?: number }) => {
      if (typeof pdfDocument?.numPages === "number" && pdfDocument.numPages > 0) {
        detectedPageCount = pdfDocument.numPages;
      }
    },
  });

  const pages = splitPdf2MdMarkdownIntoPages(typeof markdown === "string" ? markdown : "");
  const totalPages = Math.max(detectedPageCount, pages.length);
  return {
    pages,
    totalPages,
    fullMarkdown: typeof markdown === "string" ? markdown : "",
  };
}
