/**
 * Grounded citation catalog builder, streaming tag stripper, structured citation extractor,
 * and fallback page/author citation grounder (FR-4.1, FR-4.2, FR-4.4).
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable.
 */

import type { CitationAnchor } from "./types";

export interface EvidenceSource {
  /** Short stable prompt ID, e.g. "S1", "S2" */
  sourceId: string;
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  /** Compact author-year label, e.g. "Shen 2024" or "Diao et al. 2021" */
  authorYear?: string;
  /** 1-based page number */
  pageNumber: number;
  /** 0-based page index for Zotero Reader / PDF.js */
  pageIndex: number;
  /** Verbatim text excerpt from this page/passage */
  excerpt: string;
}

const CITATION_BLOCK_START = "<!--prism-citations";
const CITATION_BLOCK_REGEX = /<!--\s*prism-citations\s*([\s\S]*?)\s*-->/i;

/**
 * Hides any trailing partial or complete `<!--prism-citations ... -->` JSON payload
 * during live token streaming so raw JSON never flickers in the chat bubble.
 */
export function stripStreamingCitationsBlock(rawMarkdown: string): string {
  if (!rawMarkdown) return "";
  // Remove any complete blocks first
  let cleaned = rawMarkdown.replace(/<!--\s*prism-citations[\s\S]*?-->/gi, "");
  // Hide any incomplete trailing block while streaming
  const partialIdx = cleaned.toLowerCase().lastIndexOf(CITATION_BLOCK_START);
  if (partialIdx !== -1) {
    cleaned = cleaned.slice(0, partialIdx);
  } else {
    // Also guard against partial opening prefix right at the tail (`<`, `<!`, `<!-`, `<!--`, `<!--pri...`)
    const tailMatch = cleaned.match(
      /<(?:!(?:-(?:-(?:\s*p(?:r(?:i(?:s(?:m(?:-(?:c(?:i(?:t(?:a(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?$/i,
    );
    if (tailMatch && typeof tailMatch.index === "number") {
      cleaned = cleaned.slice(0, tailMatch.index);
    }
  }
  return cleaned.trimEnd();
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2010-\u2015-]\s+/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Picks the most relevant sentence from an evidence excerpt given surrounding claim context
 * or a partial quote snippet.
 */
function pickBestSentenceFromExcerpt(excerpt: string, hintText: string): string {
  const cleanExcerpt = excerpt.replace(/\s+/g, " ").trim();
  if (!cleanExcerpt) return "";

  const sentences = cleanExcerpt
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);

  if (sentences.length === 0) {
    return cleanExcerpt.slice(0, 220);
  }

  const hintTokens = new Set(
    normalizeForMatch(hintText)
      .split(" ")
      .filter((t) => t.length >= 3),
  );
  if (hintTokens.size === 0) {
    return sentences[0]!.slice(0, 240);
  }

  let best = sentences[0]!;
  let bestScore = -1;
  for (const sentence of sentences) {
    const tokens = normalizeForMatch(sentence).split(" ");
    let overlap = 0;
    for (const tok of tokens) {
      if (hintTokens.has(tok)) overlap += 1;
    }
    const score = overlap / Math.sqrt(Math.max(4, tokens.length));
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  return best.slice(0, 260);
}

interface RawCitationJson {
  id?: string | number;
  sourceId?: string;
  itemKey?: string;
  attachmentKey?: string;
  pageNumber?: number;
  pageIndex?: number;
  page?: number;
  quoteSnippet?: string;
  quote?: string;
  paperTitle?: string;
  label?: string;
}

function findMatchingSource(
  raw: RawCitationJson,
  sources: EvidenceSource[],
): EvidenceSource | undefined {
  if (raw.sourceId) {
    const byId = sources.find(
      (s) => s.sourceId.toLowerCase() === String(raw.sourceId).trim().toLowerCase(),
    );
    if (byId) return byId;
  }

  const pageNum =
    typeof raw.pageNumber === "number" && raw.pageNumber > 0
      ? Math.round(raw.pageNumber)
      : typeof raw.page === "number" && raw.page > 0
        ? Math.round(raw.page)
        : typeof raw.pageIndex === "number" && raw.pageIndex >= 0
          ? Math.round(raw.pageIndex) + 1
          : null;

  if (raw.itemKey && pageNum) {
    const exact = sources.find((s) => s.itemKey === raw.itemKey && s.pageNumber === pageNum);
    if (exact) return exact;
  }

  if (raw.itemKey) {
    const byItem = sources.find((s) => s.itemKey === raw.itemKey);
    if (byItem) return byItem;
  }

  if (raw.label) {
    const normLabel = normalizeForMatch(raw.label);
    const byAuthorPage = sources.find((s) => {
      const ay = s.authorYear ? normalizeForMatch(s.authorYear) : "";
      const authorToken = ay.split(" ")[0] ?? "";
      const matchesAuthor = authorToken.length >= 3 && normLabel.includes(authorToken);
      const matchesPage = !pageNum || s.pageNumber === pageNum;
      return matchesAuthor && matchesPage;
    });
    if (byAuthorPage) return byAuthorPage;
  }

  if (pageNum) {
    const byPage = sources.find((s) => s.pageNumber === pageNum);
    if (byPage) return byPage;
  }

  const quote = raw.quoteSnippet ?? raw.quote ?? "";
  if (quote.trim().length >= 12) {
    const normQuote = normalizeForMatch(quote);
    const bySnippet = sources.find((s) => normalizeForMatch(s.excerpt).includes(normQuote.slice(0, 36)));
    if (bySnippet) return bySnippet;
  }

  return sources[0];
}

function buildDefaultLabel(
  source: EvidenceSource,
  id: string,
  crossPaper: boolean,
): string {
  if (crossPaper && source.authorYear) {
    return `${source.authorYear}, p. ${source.pageNumber}`;
  }
  return id;
}

export interface DefaultActivePaperAnchor {
  itemKey: string;
  attachmentKey?: string;
  paperTitle?: string;
  authorYear?: string;
}

/**
 * Extracts structured `CitationAnchor[]` from an LLM response (combining the structured
 * `<!--prism-citations [...] -->` payload with automatic fallback grounding for inline
 * `[1]`, `[p. 4]`, and `[Author 2024, p. 4]` tokens), and returns the clean Markdown text.
 */
export function extractStructuredCitations(
  rawMarkdown: string,
  evidenceCatalog: EvidenceSource[],
  options?: { crossPaper?: boolean; defaultActivePaper?: DefaultActivePaperAnchor },
): { cleanMarkdown: string; citations: CitationAnchor[] } {
  const crossPaper = Boolean(options?.crossPaper);
  const defaultPaper = options?.defaultActivePaper;
  const blockMatch = rawMarkdown.match(CITATION_BLOCK_REGEX);
  const cleanMarkdown = stripStreamingCitationsBlock(rawMarkdown);
  const anchors: CitationAnchor[] = [];
  const seenKeys = new Set<string>();

  const pushAnchor = (anchor: CitationAnchor) => {
    const dedupeKey = `${anchor.id.toLowerCase()}|${anchor.label?.toLowerCase() ?? ""}|${anchor.itemKey}|${anchor.pageNumber}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    anchors.push(anchor);
  };

  if (blockMatch?.[1]) {
    try {
      const jsonText = blockMatch[1].trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
      const parsed = JSON.parse(jsonText) as unknown;
      const list: RawCitationJson[] = Array.isArray(parsed)
        ? (parsed as RawCitationJson[])
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { citations?: unknown }).citations)
          ? ((parsed as { citations: RawCitationJson[] }).citations)
          : [];

      list.forEach((raw, idx) => {
        if (!raw || typeof raw !== "object") return;
        const matchedSource = findMatchingSource(raw, evidenceCatalog);
        const itemKey = String(
          raw.itemKey || matchedSource?.itemKey || defaultPaper?.itemKey || "",
        ).trim();
        if (!itemKey) return;

        const pageNumber =
          typeof raw.pageNumber === "number" && raw.pageNumber > 0
            ? Math.round(raw.pageNumber)
            : typeof raw.page === "number" && raw.page > 0
              ? Math.round(raw.page)
              : typeof raw.pageIndex === "number" && raw.pageIndex >= 0
                ? Math.round(raw.pageIndex) + 1
                : (matchedSource?.pageNumber ?? 1);
        const pageIndex = Math.max(0, pageNumber - 1);

        const id = raw.id !== undefined && String(raw.id).trim() ? String(raw.id).trim() : String(idx + 1);
        const rawQuote = String(raw.quoteSnippet ?? raw.quote ?? "").trim();
        const quoteSnippet =
          rawQuote.length >= 8
            ? rawQuote.slice(0, 320)
            : matchedSource
              ? pickBestSentenceFromExcerpt(matchedSource.excerpt, raw.label ?? "")
              : "";
        const label =
          typeof raw.label === "string" && raw.label.trim()
            ? raw.label.trim()
            : matchedSource
              ? buildDefaultLabel(matchedSource, id, crossPaper)
              : `p. ${pageNumber}`;

        pushAnchor({
          id,
          itemKey,
          attachmentKey: raw.attachmentKey || matchedSource?.attachmentKey || defaultPaper?.attachmentKey,
          pageNumber,
          pageIndex,
          quoteSnippet: quoteSnippet || `Cited passage on page ${pageNumber}.`,
          paperTitle: raw.paperTitle || matchedSource?.paperTitle || defaultPaper?.paperTitle,
          label,
        });
      });
    } catch {
      // Fall through to automatic inline grounding below
    }
  }

  // Fallback grounding: resolve any inline `[1]`, `[p. 4]`, `[Author 2024, p. 4]` tokens
  // that aren't already anchored so both native-PDF and local models produce clickable citations.
  if (evidenceCatalog.length > 0 || defaultPaper?.itemKey) {
    const existingIds = new Set(anchors.map((a) => a.id.toLowerCase()));
    const existingLabels = new Set(anchors.map((a) => (a.label ?? "").toLowerCase()));

    // Match `[p. 4]`, `[Author 2024, p. 4]`, `[1]`, `[S1]` (excluding markdown links `[x](url)`)
    const inlineTokenRegex =
      /\[([^\]]+)\](?!\()/g;
    for (const match of cleanMarkdown.matchAll(inlineTokenRegex)) {
      const inner = (match[1] ?? "").trim();
      if (!inner || inner.length > 64) continue;
      const lower = inner.toLowerCase();
      if (existingIds.has(lower) || existingLabels.has(lower)) continue;

      // Surrounding sentence context for selecting the best verbatim quote snippet
      const pos = match.index ?? 0;
      const claimContext = cleanMarkdown.slice(Math.max(0, pos - 160), pos);

      // 1. `[S1]` explicit source ID
      const sourceIdMatch = inner.match(/^S(\d+)$/i);
      if (sourceIdMatch) {
        const src = evidenceCatalog.find((s) => s.sourceId.toLowerCase() === lower);
        if (src) {
          pushAnchor({
            id: inner,
            itemKey: src.itemKey,
            attachmentKey: src.attachmentKey,
            pageNumber: src.pageNumber,
            pageIndex: src.pageIndex,
            quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
            paperTitle: src.paperTitle,
            label: crossPaper && src.authorYear ? `${src.authorYear}, p. ${src.pageNumber}` : inner,
          });
          existingIds.add(lower);
        }
        continue;
      }

      // 2. `[p. 4]` or `[pp. 4-5]`
      const pageOnlyMatch = inner.match(/^pp?\.\s*(\d+)(?:[-–]\d+)?$/i);
      if (pageOnlyMatch) {
        const pageNum = Number(pageOnlyMatch[1]);
        const src =
          evidenceCatalog.find((s) => s.pageNumber === pageNum) ?? evidenceCatalog[0];
        if (src) {
          pushAnchor({
            id: inner,
            itemKey: src.itemKey,
            attachmentKey: src.attachmentKey,
            pageNumber: pageNum,
            pageIndex: Math.max(0, pageNum - 1),
            quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
            paperTitle: src.paperTitle,
            label: `p. ${pageNum}`,
          });
          existingIds.add(lower);
          existingLabels.add(`p. ${pageNum}`);
        } else if (defaultPaper?.itemKey) {
          pushAnchor({
            id: inner,
            itemKey: defaultPaper.itemKey,
            attachmentKey: defaultPaper.attachmentKey,
            pageNumber: pageNum,
            pageIndex: Math.max(0, pageNum - 1),
            quoteSnippet: `Cited passage on page ${pageNum}.`,
            paperTitle: defaultPaper.paperTitle,
            label: `p. ${pageNum}`,
          });
          existingIds.add(lower);
          existingLabels.add(`p. ${pageNum}`);
        }
        continue;
      }

      // 3. `[Author 2024, p. 4]`, `[Author et al., 2021, p. 3]`, `[张 2024, p. 4]`, `[van der Maaten 2008, p. 3]`
      const authorYearMatch = inner.match(
        /^([\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*)(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+((?:19|20)\d{2})[a-z]?(?:,\s*pp?\.\s*(\d+)(?:[-–]\d+)?)?$/iu,
      );
      if (authorYearMatch) {
        const surname = authorYearMatch[1]!.toLowerCase();
        const year = authorYearMatch[2]!;
        const pageNum = authorYearMatch[3] ? Number(authorYearMatch[3]) : null;
        const src =
          evidenceCatalog.find((s) => {
            const ay = (s.authorYear ?? "").toLowerCase();
            return ay.includes(surname) && ay.includes(year) && (!pageNum || s.pageNumber === pageNum);
          }) ??
          evidenceCatalog.find((s) => {
            const hay = `${s.authorYear ?? ""} ${s.paperTitle}`.toLowerCase();
            return hay.includes(surname) && (!pageNum || s.pageNumber === pageNum);
          }) ??
          evidenceCatalog.find((s) => `${s.authorYear ?? ""} ${s.paperTitle}`.toLowerCase().includes(surname));

        if (src) {
          const resolvedPage = pageNum ?? src.pageNumber;
          pushAnchor({
            id: inner,
            itemKey: src.itemKey,
            attachmentKey: src.attachmentKey,
            pageNumber: resolvedPage,
            pageIndex: Math.max(0, resolvedPage - 1),
            quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
            paperTitle: src.paperTitle,
            label: inner,
          });
          existingIds.add(lower);
          existingLabels.add(lower);
        }
        continue;
      }

      // 4. Plain numeric `[1]`..`[20]` when catalog has a matching 1-based source
      if (/^\d{1,2}$/.test(inner)) {
        const idx = Number(inner) - 1;
        const src = evidenceCatalog[idx];
        if (src) {
          pushAnchor({
            id: inner,
            itemKey: src.itemKey,
            attachmentKey: src.attachmentKey,
            pageNumber: src.pageNumber,
            pageIndex: src.pageIndex,
            quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
            paperTitle: src.paperTitle,
            label: crossPaper && src.authorYear ? `${src.authorYear}, p. ${src.pageNumber}` : inner,
          });
          existingIds.add(lower);
        }
      }
    }
  }

  return { cleanMarkdown, citations: anchors };
}

/**
 * Formats an `EvidenceSource[]` catalog and grounding instructions for the LLM system prompt
 * so both single-paper Q&A and cross-paper synthesis produce verifiable citations (FR-4.1 & FR-4.4).
 */
export function buildCitationGroundingPrompt(
  sources: EvidenceSource[],
  options: { crossPaper: boolean; scopeLabel?: string },
): string {
  if (sources.length === 0) {
    return "";
  }

  const lines: string[] = [
    "",
    options.crossPaper
      ? `## Grounded Evidence Catalog — Cross-Paper Synthesis${options.scopeLabel ? ` (${options.scopeLabel})` : ""}`
      : "## Grounded Evidence Catalog (Verifiable Page Passages)",
    "Ground factual claims about the papers in the user's local passages below (or full pages retrieved via `read_paper_pages` / `search_library_papers`). When the user asks to quote, repeat, or translate passages from their open paper, you may quote sentences or full paragraphs verbatim directly from the provided text.",
  ];

  if (options.crossPaper) {
    lines.push(
      "You are in **Cross-Paper Synthesis Mode**: explicitly compare methodologies, findings, agreements, and contradictions across papers, citing each paper distinctly with per-paper inline markers such as `[Author Year, p. N]` (e.g. `[Shen 2024, p. 4]`).",
    );
  } else {
    lines.push(
      "Anchor factual claims directly in your prose using inline markers like `[1]`, `[2]` (or `[p. N]`).",
    );
  }

  lines.push(
    "At the VERY END of your response, append a hidden citation manifest comment mapping EVERY inline marker you used to its exact source and verbatim supporting sentence:",
    "<!--prism-citations",
    options.crossPaper
      ? '[{"id":"Shen 2024, p. 4","sourceId":"S1","itemKey":"ITEMKEY","pageNumber":4,"label":"Shen 2024, p. 4","quoteSnippet":"exact verbatim sentence from source"}]'
      : '[{"id":"1","sourceId":"S1","itemKey":"ITEMKEY","pageNumber":4,"label":"p. 4","quoteSnippet":"exact verbatim sentence from source"}]',
    "-->",
    "Rules: for the hidden JSON manifest only, keep each `quoteSnippet` verbatim (10–35 words) from the source passage so Prism can highlight the exact sentence in Zotero's PDF reader (this does not restrict quoting full paragraphs in your visible answer when asked). Never fabricate quotes or page numbers.",
    "",
  );

  const excerptCap = options.crossPaper ? 2600 : 12000;
  for (const src of sources) {
    const header = [
      `[${src.sourceId}]`,
      src.authorYear ? `${src.authorYear}` : null,
      `"${src.paperTitle}"`,
      `(itemKey: ${src.itemKey}, p. ${src.pageNumber})`,
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(header);
    lines.push(src.excerpt.slice(0, excerptCap));
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Lightweight citation instructions used when the complete raw PDF binary is attached
 * natively via the provider's Files / Document API (zero text pre-processing).
 */
export function buildNativePdfCitationPrompt(paper: DefaultActivePaperAnchor): string {
  return [
    "",
    "## Native Attached PDF Document (Full Unprocessed PDF)",
    `The complete, unprocessed raw PDF of "${paper.paperTitle ?? "the active paper"}" (itemKey: ${paper.itemKey}) is attached directly to this conversation via your native file/document interface.`,
    "Read text, paragraphs, figures, tables, equations, and page numbers directly from the attached PDF—you do NOT need to call `read_paper_pages` for this paper.",
    "Anchor factual claims with inline markers like `[p. N]` or `[1]`, and append the hidden citation manifest at the VERY END of your response so Prism can jump & highlight exact sentences in Zotero's PDF reader:",
    "<!--prism-citations",
    `[{"id":"1","itemKey":"${paper.itemKey}","pageNumber":4,"label":"p. 4","quoteSnippet":"exact verbatim sentence from the attached PDF"}]`,
    "-->",
    "Rules: for the hidden JSON manifest only, keep each `quoteSnippet` to 10–35 verbatim words from the PDF page (this does not restrict quoting full paragraphs in your visible answer when asked). Never fabricate quotes or page numbers.",
  ].join("\n");
}
