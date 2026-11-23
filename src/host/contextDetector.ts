import type { ReadingContextSnapshot } from "../core/types";
import { logger } from "./logger";

interface ZoteroTabLike {
  id: string;
  type: string;
  title?: string;
}

interface ZoteroWindowLike extends Window {
  Zotero_Tabs?: {
    selectedID?: string;
    _tabs?: ZoteroTabLike[];
  };
  ZoteroPane?: {
    getSelectedItems?: () => Zotero.Item[];
    getSelectedCollections?: () => Zotero.Collection[];
    getSelectedCollection?: () => Zotero.Collection | false | null;
  };
}

function summarizeAuthors(item: Zotero.Item): string | null {
  try {
    const creators = item.getCreators?.() ?? [];
    if (creators.length === 0) {
      return null;
    }
    const first = creators[0];
    const firstName = first?.lastName || first?.firstName || "";
    if (!firstName) {
      return null;
    }
    if (creators.length === 1) {
      return firstName;
    }
    if (creators.length === 2) {
      const second = creators[1];
      const secondName = second?.lastName || second?.firstName || "";
      return secondName ? `${firstName} & ${secondName}` : `${firstName} et al.`;
    }
    return `${firstName} et al.`;
  } catch {
    return null;
  }
}

function extractYear(item: Zotero.Item): string | null {
  try {
    const raw = String(item.getField?.("date") ?? "");
    const match = raw.match(/\b(19|20)\d{2}\b/);
    return match ? match[0] : null;
  } catch {
    return null;
  }
}

function resolvePaperAndAttachment(item: Zotero.Item): {
  paper: Zotero.Item;
  attachment: Zotero.Item | null;
} {
  try {
    if (item.isAttachment?.()) {
      const parent = item.parentItem;
      if (parent && parent.isRegularItem?.()) {
        return { paper: parent, attachment: item };
      }
      return { paper: item, attachment: item };
    }
    if (item.isNote?.() && item.parentItem) {
      return resolvePaperAndAttachment(item.parentItem);
    }
    if (item.isRegularItem?.()) {
      const attachmentIds = item.getAttachments?.() ?? [];
      for (const attId of attachmentIds) {
        const att = Zotero.Items.get(attId);
        if (att && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
          return { paper: item, attachment: att };
        }
      }
      const firstAtt = attachmentIds[0] ? Zotero.Items.get(attachmentIds[0]) : false;
      return { paper: item, attachment: firstAtt || null };
    }
  } catch {
    // Fallback below
  }
  return { paper: item, attachment: null };
}

function estimatePaperTokensFromPages(totalPages: number | null): number {
  if (totalPages && totalPages > 0) {
    return totalPages * 650;
  }
  return 0;
}

/**
 * Extracts visible text from the active PDF.js reader page textLayer (`FR-3.2`).
 * Fast, synchronous DOM read with zero blocking and a safe character cap.
 */
function extractVisibleViewportPassage(
  iframeWin: Window | undefined,
  currentPage: number | null,
): string | null {
  if (!iframeWin?.document || !currentPage) {
    return null;
  }
  try {
    const doc = iframeWin.document;
    const pageEl =
      doc.querySelector<HTMLElement>(`.page[data-page-number="${currentPage}"]`) ??
      doc.querySelector<HTMLElement>(`[data-page-number="${currentPage}"]`);
    if (!pageEl) return null;

    const textLayer = pageEl.querySelector<HTMLElement>(".textLayer") ?? pageEl;
    const spans = textLayer.querySelectorAll("span, div");
    const viewHeight = iframeWin.innerHeight || 900;

    const visibleParts: string[] = [];
    const fallbackParts: string[] = [];
    let visibleChars = 0;
    let fallbackChars = 0;

    for (let i = 0; i < spans.length; i += 1) {
      const span = spans[i] as HTMLElement;
      if (span.children.length > 0) continue;
      const txt = (span.textContent ?? "").trim();
      if (!txt) continue;

      if (fallbackChars < 3200) {
        fallbackParts.push(txt);
        fallbackChars += txt.length + 1;
      }

      const rect = span.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom >= 0 && rect.top <= viewHeight) {
        visibleParts.push(txt);
        visibleChars += txt.length + 1;
        if (visibleChars >= 3200) break;
      }
    }

    const chosen = visibleParts.length >= 6 ? visibleParts : fallbackParts;
    const joined = chosen.join(" ").replace(/\s+/g, " ").trim();
    return joined.length >= 20 ? joined.slice(0, 3200) : null;
  } catch {
    return null;
  }
}

export function detectReadingContext(win: Window): ReadingContextSnapshot {
  const zWin = win as ZoteroWindowLike;
  const empty: ReadingContextSnapshot = {
    source: "empty",
    itemKey: null,
    attachmentKey: null,
    title: null,
    authorsSummary: null,
    year: null,
    collectionName: null,
    currentPage: null,
    totalPages: null,
    estimatedPaperTokens: 0,
    selectedText: null,
    viewportPassage: null,
  };

  try {
    const selectedCollections =
      typeof zWin.ZoteroPane?.getSelectedCollections === "function"
        ? zWin.ZoteroPane.getSelectedCollections()
        : [];
    const selectedCollection =
      selectedCollections[0] ??
      (typeof zWin.ZoteroPane?.getSelectedCollections !== "function"
        ? zWin.ZoteroPane?.getSelectedCollection?.()
        : null);
    const collectionName =
      selectedCollection && typeof selectedCollection === "object"
        ? (selectedCollection.name ?? null)
        : null;

    const selectedTabId = zWin.Zotero_Tabs?.selectedID;
    const activeTab = zWin.Zotero_Tabs?._tabs?.find((tab) => tab.id === selectedTabId);

    if (selectedTabId && activeTab?.type === "reader") {
      const reader = Zotero.Reader.getByTabID(selectedTabId) as
        | {
            itemID?: number;
            _primaryViewState?: { pageIndex?: number };
            _iframeWindow?: Window & {
              PDFViewerApplication?: { page?: number; pagesCount?: number };
            };
          }
        | undefined;

      if (reader?.itemID) {
        const rawItem = Zotero.Items.get(reader.itemID);
        if (rawItem) {
          const { paper, attachment } = resolvePaperAndAttachment(rawItem);
          const pdfApp = reader._iframeWindow?.PDFViewerApplication;
          const pageFromState =
            typeof reader._primaryViewState?.pageIndex === "number"
              ? reader._primaryViewState.pageIndex + 1
              : null;
          const currentPage =
            typeof pdfApp?.page === "number" && pdfApp.page > 0 ? pdfApp.page : pageFromState;
          const totalPages =
            typeof pdfApp?.pagesCount === "number" && pdfApp.pagesCount > 0
              ? pdfApp.pagesCount
              : null;
          const viewportPassage = extractVisibleViewportPassage(reader._iframeWindow, currentPage);

          return {
            source: "reader",
            itemKey: paper.key,
            attachmentKey: attachment?.key ?? rawItem.key,
            title: String(paper.getField?.("title") ?? activeTab.title ?? "Untitled paper"),
            authorsSummary: summarizeAuthors(paper),
            year: extractYear(paper),
            collectionName,
            currentPage,
            totalPages,
            estimatedPaperTokens: estimatePaperTokensFromPages(totalPages),
            selectedText: null,
            viewportPassage,
          };
        }
      }
    }

    const selectedItems = zWin.ZoteroPane?.getSelectedItems?.() ?? [];
    const primary = selectedItems[0];
    if (primary) {
      const { paper, attachment } = resolvePaperAndAttachment(primary);
      return {
        source: "library",
        itemKey: paper.key,
        attachmentKey: attachment?.key ?? null,
        title: String(paper.getField?.("title") ?? "Untitled item"),
        authorsSummary: summarizeAuthors(paper),
        year: extractYear(paper),
        collectionName,
        currentPage: null,
        totalPages: null,
        estimatedPaperTokens: 0,
        selectedText: null,
      };
    }

    return { ...empty, collectionName };
  } catch (err) {
    logger.error(err, "Failed to detect active reading context");
    return empty;
  }
}
