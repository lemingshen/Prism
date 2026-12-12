/**
 * Pure TypeScript Structural Bibliography / References-Section Filter for Text-Fallback RAG
 * (Epic 50: FR-50.3).
 *
 * Identifies trailing `References` / `Bibliography` / `Works Cited` / `参考文献` sections cleanly
 * while guarding against false positives in body text or Table of Contents entries, and resumes
 * keeping any post-References `Appendix` / `Supplementary Material` sections!
 *
 * Important invariant: this filter is ONLY applied to automatic text-fallback RAG / semantic
 * chunking when the user enables "Exclude References section from automatic text RAG". Explicit
 * `read_paper_pages` tool calls, `view_paper_pages`, and Citation Graph extraction always keep
 * 100% access to the full paper including References.
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

export interface PdfFilterablePage {
  pageNumber: number;
  pageIndex: number;
  sectionTitle?: string;
  text: string;
}

export interface ReferencesBoundaryDetection {
  detected: boolean;
  startPageNumber?: number;
  startLineIndex?: number;
  startCharOffset?: number;
  matchedHeading?: string;
  resumedAtPageNumber?: number;
  resumedHeading?: string;
  removedPagesCount: number;
  removedCharsCount: number;
}

/**
 * Matches standalone References / Bibliography section headings across English, European,
 * and CJK academic papers (with optional Markdown `#`, bold `**`, or section numbers).
 */
const REFERENCES_HEADING_REGEX =
  /^(?:#{1,6}\s+)?(?:\*{1,2}|_{1,2})?\s*(?:(?:\d+(?:\.\d+)*|[IVXLCDM]+|[A-Z])\.?\s+)?(?:references(?:\s+and\s+notes)?|reference\s+list|bibliography|works\s+cited|literature\s+cited|cited\s+literature|sources\s+cited|bibliographie|literaturverzeichnis|referencias|参考文献|參考文獻|参考文献一覧|引用文献|引用文獻|참고문헌)\s*:?\s*(?:\*{1,2}|_{1,2})?$/i;

/**
 * Matches standalone Appendix / Supplementary headings that commonly appear AFTER References
 * in ML/science papers so we keep valuable appendices instead of discarding them.
 */
const APPENDIX_HEADING_REGEX =
  /^(?:#{1,6}\s+)?(?:\*{1,2}|_{1,2})?\s*(?:(?:[A-Z]|\d+)\.?\s+)?(?:appendi(?:x|ces)(?:\s+[A-Z0-9]+(?:\.\d+)*)?|supplementary\s+(?:material|materials|information|data|appendix|notes)|supporting\s+information|online\s+appendix|extended\s+data|technical\s+appendix|附录|附錄|付録|부록)(?:\s*[:.\-–—]\s*.{0,72})?\s*(?:\*{1,2}|_{1,2})?$/i;

/** Rejects Table of Contents entries like `References ............ 14` or `References  14`. */
const TOC_LINE_REGEX = /(?:\.{3,}\s*\d{1,4}|\s{2,}\d{1,4})\s*$/;

function countBibliographySignals(sample: string): number {
  if (!sample.trim()) return 0;
  let signals = 0;

  // Numbered bracketed entries like `[1]`, `[2]` or `1.` / `2.` at line starts
  const numberedLines = sample.match(/(?:^|\n)\s*(?:\[\d{1,3}\]|\d{1,3}\.)\s+[A-Z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g);
  if (numberedLines && numberedLines.length >= 2) {
    signals += 2;
  } else if (numberedLines && numberedLines.length === 1) {
    signals += 1;
  }

  // Publication years in bibliography style: `(2021)`, `2022.`, `, 2019.`
  const years = sample.match(/(?:\((?:19|20)\d{2}[a-z]?\)|,\s*(?:19|20)\d{2}[.,;]?)/g);
  if (years && years.length >= 2) {
    signals += 1;
  }

  // Academic citation metadata tokens
  if (
    /\b(?:et\s+al\.|doi\s*:|10\.\d{4,9}\/|arxiv\s*:|proceedings\s+of|in\s+proc\.|journal\s+of|transactions\s+on|ieee|acm|neurips|icml|iclr|cvpr|acl|emnlp|nature|science|springer|elsevier|vol\.|no\.|pp\.\s*\d+|isbn|issn)\b/i.test(
      sample,
    )
  ) {
    signals += 1;
  }

  // Author initial patterns like `Smith, J.` or `J. Smith,`
  const authorInitials = sample.match(
    /(?:[A-Z][a-z]+,\s*[A-Z]\.(?:\s*[A-Z]\.)?|[A-Z]\.\s*[A-Z][a-z]+,)/g,
  );
  if (authorInitials && authorInitials.length >= 2) {
    signals += 1;
  }

  return signals;
}

function isStandaloneReferencesHeading(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.length > 72) return false;
  if (TOC_LINE_REGEX.test(trimmed)) return false;
  return REFERENCES_HEADING_REGEX.test(trimmed);
}

function isStandaloneAppendixHeading(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed || trimmed.length > 96) return false;
  if (TOC_LINE_REGEX.test(trimmed)) return false;
  return APPENDIX_HEADING_REGEX.test(trimmed);
}

interface BoundaryMatchInternal {
  startPageIdx: number;
  startPageNumber: number;
  startLineIdx: number;
  startCharOffset: number;
  matchedHeading: string;
  resumePageIdx?: number;
  resumePageNumber?: number;
  resumeLineIdx?: number;
  resumeCharOffset?: number;
  resumedHeading?: string;
}

function locateReferencesBoundaryInternal(
  pages: readonly PdfFilterablePage[],
): BoundaryMatchInternal | null {
  if (!pages || pages.length === 0) return null;

  // Compute cumulative char offsets across all pages for position-ratio checks
  const pageStartOffsets: number[] = [];
  let totalChars = 0;
  for (const p of pages) {
    pageStartOffsets.push(totalChars);
    totalChars += (p.text ?? "").length;
  }
  if (totalChars === 0) return null;

  const minRatio = pages.length >= 3 ? 0.35 : 0.5;

  const collectFollowingSample = (pageIdx: number, charOffsetInPage: number): string => {
    let sample = (pages[pageIdx]?.text ?? "").slice(charOffsetInPage);
    let nextIdx = pageIdx + 1;
    while (sample.length < 1800 && nextIdx < pages.length) {
      sample += "\n" + (pages[nextIdx]?.text ?? "");
      nextIdx += 1;
    }
    return sample.slice(0, 2000);
  };

  let bestMatch: BoundaryMatchInternal | null = null;

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx]!;
    const text = page.text ?? "";
    if (!text.trim()) continue;
    const lines = text.split("\n");
    let offsetInPage = 0;

    for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
      const line = lines[lIdx]!;
      const lineLen = line.length;
      const docCharPos = pageStartOffsets[pIdx]! + offsetInPage;
      const ratio = docCharPos / totalChars;

      if (ratio >= minRatio && isStandaloneReferencesHeading(line)) {
        const afterLineOffset = Math.min(text.length, offsetInPage + lineLen + 1);
        const followingSample = collectFollowingSample(pIdx, afterLineOffset);
        const signals = countBibliographySignals(followingSample);

        const passesSignalGate =
          pages.length <= 2
            ? signals >= 2
            : ratio < 0.55
              ? signals >= 2
              : ratio < 0.68
                ? signals >= 1
                : followingSample.trim().length >= 20;

        if (passesSignalGate) {
          bestMatch = {
            startPageIdx: pIdx,
            startPageNumber: page.pageNumber,
            startLineIdx: lIdx,
            startCharOffset: offsetInPage,
            matchedHeading: line.trim(),
          };
          break;
        }
      }

      offsetInPage += lineLen + 1;
    }

    if (bestMatch) break;
  }

  if (!bestMatch) return null;

  // Scan after the References start for a post-References Appendix / Supplementary heading so
  // valuable appendices are preserved while only the References block itself is filtered out.
  for (let pIdx = bestMatch.startPageIdx; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx]!;
    const text = page.text ?? "";
    const lines = text.split("\n");
    let offsetInPage = 0;

    for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
      const line = lines[lIdx]!;
      const lineLen = line.length;
      const isAfterStart =
        pIdx > bestMatch.startPageIdx || lIdx > bestMatch.startLineIdx + 2;

      if (isAfterStart && isStandaloneAppendixHeading(line)) {
        bestMatch.resumePageIdx = pIdx;
        bestMatch.resumePageNumber = page.pageNumber;
        bestMatch.resumeLineIdx = lIdx;
        bestMatch.resumeCharOffset = offsetInPage;
        bestMatch.resumedHeading = line.trim();
        return bestMatch;
      }

      offsetInPage += lineLen + 1;
    }
  }

  return bestMatch;
}

/**
 * Detects the structural boundary of a paper's trailing References / Bibliography section.
 * Guards against inline mentions in body text and Table of Contents lines.
 */
export function detectReferencesSectionBoundary(
  pages: readonly PdfFilterablePage[],
): ReferencesBoundaryDetection {
  const match = locateReferencesBoundaryInternal(pages);
  if (!match) {
    return {
      detected: false,
      removedPagesCount: 0,
      removedCharsCount: 0,
    };
  }

  let removedPagesCount = 0;
  let removedCharsCount = 0;
  const endIdxExclusive =
    match.resumePageIdx !== undefined ? match.resumePageIdx : pages.length;

  for (let i = match.startPageIdx; i < pages.length; i += 1) {
    const text = pages[i]?.text ?? "";
    if (i === match.startPageIdx && i === match.resumePageIdx) {
      const cutStart = match.startCharOffset;
      const cutEnd = match.resumeCharOffset ?? text.length;
      removedCharsCount += Math.max(0, cutEnd - cutStart);
      break;
    }
    if (i === match.startPageIdx) {
      const before = text.slice(0, match.startCharOffset).trim();
      removedCharsCount += Math.max(0, text.length - match.startCharOffset);
      if (!before) removedPagesCount += 1;
    } else if (i < endIdxExclusive) {
      removedCharsCount += text.length;
      removedPagesCount += 1;
    } else if (i === match.resumePageIdx) {
      const resumeOffset = match.resumeCharOffset ?? 0;
      removedCharsCount += resumeOffset;
      break;
    }
  }

  return {
    detected: true,
    startPageNumber: match.startPageNumber,
    startLineIndex: match.startLineIdx,
    startCharOffset: match.startCharOffset,
    matchedHeading: match.matchedHeading,
    ...(match.resumePageNumber !== undefined
      ? {
          resumedAtPageNumber: match.resumePageNumber,
          resumedHeading: match.resumedHeading,
        }
      : {}),
    removedPagesCount,
    removedCharsCount,
  };
}

/**
 * Returns a non-mutating filtered copy of `pages` with the detected References/Bibliography
 * block removed (while preserving any body text above the References heading on the transition
 * page and any subsequent Appendix / Supplementary pages).
 */
export function filterReferencesFromPages<T extends PdfFilterablePage>(
  pages: readonly T[],
  options?: { enabled?: boolean },
): { pages: T[]; boundary: ReferencesBoundaryDetection } {
  if (options?.enabled === false || !pages || pages.length === 0) {
    return {
      pages: [...pages],
      boundary: { detected: false, removedPagesCount: 0, removedCharsCount: 0 },
    };
  }

  const match = locateReferencesBoundaryInternal(pages);
  if (!match) {
    return {
      pages: [...pages],
      boundary: { detected: false, removedPagesCount: 0, removedCharsCount: 0 },
    };
  }

  const boundary = detectReferencesSectionBoundary(pages);
  const filtered: T[] = [];

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]!;
    if (i < match.startPageIdx) {
      filtered.push(page);
      continue;
    }

    if (i === match.startPageIdx && i === match.resumePageIdx) {
      const before = page.text.slice(0, match.startCharOffset).trimEnd();
      const after = page.text.slice(match.resumeCharOffset ?? page.text.length).trimStart();
      const combined = [before, after].filter(Boolean).join("\n\n").trim();
      if (combined) {
        filtered.push({ ...page, text: combined });
      }
      continue;
    }

    if (i === match.startPageIdx) {
      const before = page.text.slice(0, match.startCharOffset).trim();
      if (before) {
        filtered.push({ ...page, text: before });
      }
      continue;
    }

    if (match.resumePageIdx !== undefined) {
      if (i < match.resumePageIdx) {
        continue;
      }
      if (i === match.resumePageIdx) {
        const after = page.text.slice(match.resumeCharOffset ?? 0).trim();
        if (after) {
          filtered.push({ ...page, text: after });
        }
        continue;
      }
      filtered.push(page);
    }
  }

  // Never empty out the entire bundle if a paper is somehow 100% references
  if (filtered.length === 0) {
    return {
      pages: [...pages],
      boundary: { detected: false, removedPagesCount: 0, removedCharsCount: 0 },
    };
  }

  return { pages: filtered, boundary };
}

/**
 * Returns true when a user query explicitly asks about the paper's References/Bibliography
 * or explicitly cites a page number that falls inside the detected References block, so
 * automatic text-fallback RAG can preserve those pages even when `excludeReferencesFromRag`
 * is enabled (FR-50.3).
 */
export function queryExplicitlyTargetsReferences(
  userQuery: string,
  boundary: ReferencesBoundaryDetection,
): boolean {
  const q = (userQuery ?? "").trim();
  if (!q || !boundary.detected || boundary.startPageNumber === undefined) {
    return false;
  }
  if (
    /\b(?:references?|bibliography|works\s+cited|literature\s+cited|cited\s+works?|citation\s*\[\d+\]|ref\.?\s*\[\d+\])\b|参考文献|參考文獻|引用文献|참고문헌/i.test(
      q,
    )
  ) {
    return true;
  }
  const endExclusive = boundary.resumedAtPageNumber ?? Number.POSITIVE_INFINITY;
  for (const m of q.matchAll(/(?:page|p\.?)\s*(\d+)|第\s*(\d+)\s*页/gi)) {
    const p = Number(m[1] ?? m[2]);
    if (Number.isFinite(p) && p >= boundary.startPageNumber && p < endExclusive) {
      return true;
    }
  }
  return false;
}
