import { describe, expect, it } from "vitest";
import {
  extractHtmlDocumentPages,
  extractReadableTextFromHtml,
  splitReadableTextIntoSectionPages,
} from "../../src/core/htmlText";

describe("EPUB & Web Snapshot HTML Text Extraction (FR-12.3)", () => {
  it("strips scripts, styles, and navigation chrome while preserving article headings and entities", () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <title>Federated Learning &amp; Privacy &mdash; Survey</title>
          <style>body { color: red; }</style>
          <script>window.__secret = "never include";</script>
        </head>
        <body>
          <nav><a href="/">Home</a><a href="/about">About</a></nav>
          <article>
            <h1>Introduction</h1>
            <p>Federated learning trains models without centralizing raw data &amp; preserves privacy.</p>
            <h2>Methods</h2>
            <ul>
              <li>Local SGD updates</li>
              <li>Secure aggregation</li>
            </ul>
          </article>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `;

    const extracted = extractReadableTextFromHtml(html);
    expect(extracted.title).toBe("Federated Learning & Privacy — Survey");
    expect(extracted.text).toContain("# Introduction");
    expect(extracted.text).toContain("preserves privacy.");
    expect(extracted.text).toContain("## Methods");
    expect(extracted.text).toContain("- Local SGD updates");
    expect(extracted.text).not.toContain("__secret");
    expect(extracted.text).not.toContain("color: red");
    expect(extracted.text).not.toContain("Copyright 2026");
  });

  it("splits long HTML / EPUB text into logical section-labeled pages", () => {
    const paraA = "A".repeat(900);
    const paraB = "B".repeat(900);
    const text = `# Chapter 1\n\n${paraA}\n\n${paraA}\n\n# Chapter 2\n\n${paraB}\n\n${paraB}`;

    const pages = splitReadableTextIntoSectionPages(text, { targetChunkChars: 1500 });
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages[0]!.pageNumber).toBe(1);
    expect(pages[0]!.sectionTitle).toBe("Chapter 1");
    expect(pages.some((p) => p.sectionTitle === "Chapter 2")).toBe(true);

    const docPages = extractHtmlDocumentPages(
      `<article><h1>Overview</h1><p>${"Sample academic text. ".repeat(40)}</p></article>`,
    );
    expect(docPages.pages.length).toBe(1);
    expect(docPages.pages[0]!.sectionTitle).toBe("Overview");
  });
});
