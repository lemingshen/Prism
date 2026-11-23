/**
 * Prism Off-Main-Thread Compute Worker (`NFR-1`: Zero UI Blocking).
 * Bundled as a standalone script (`content/scripts/prism-worker.js`) and executed inside
 * Gecko `ChromeWorker` (or Web `Worker`), keeping Zotero library scrolling and PDF rendering
 * smooth during heavy vector similarity search, PDF chunking, and text-span matching.
 */

import { matchQuoteToTextSpans, type TextLayerSpan } from "../core/pdfHighlightMatch";
import {
  chunkPdfPagesForTier2,
  searchSemanticIndex,
  type SemanticSearchOptions,
} from "../core/semanticIndex";
import type { LocalSemanticIndexData } from "../core/types";

export type ComputeWorkerRequest =
  | {
      id: string;
      op: "searchSemanticIndex";
      index: LocalSemanticIndexData;
      query: string;
      queryVector: number[] | null;
      options?: SemanticSearchOptions;
    }
  | {
      id: string;
      op: "chunkPdfPages";
      pages: Array<{ pageNumber: number; text: string }>;
      targetChunkChars?: number;
      overlapChars?: number;
    }
  | {
      id: string;
      op: "matchQuoteSpans";
      quoteSnippet: string;
      spans: TextLayerSpan[];
    };

export type ComputeWorkerResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: string };

export function executeComputeRequest(req: ComputeWorkerRequest): unknown {
  switch (req.op) {
    case "searchSemanticIndex":
      return searchSemanticIndex(req.index, req.query, req.queryVector, req.options);
    case "chunkPdfPages":
      return chunkPdfPagesForTier2(req.pages, {
        targetChunkChars: req.targetChunkChars,
        overlapChars: req.overlapChars,
      });
    case "matchQuoteSpans":
      return matchQuoteToTextSpans(req.quoteSnippet, req.spans);
  }
}

interface WorkerScopeLike {
  onmessage: ((event: { data: ComputeWorkerRequest }) => void) | null;
  postMessage: (msg: ComputeWorkerResponse) => void;
}

const workerScope = globalThis as unknown as Partial<WorkerScopeLike>;
if (typeof workerScope.postMessage === "function") {
  workerScope.onmessage = (event: { data: ComputeWorkerRequest }) => {
    const req = event?.data;
    if (!req || typeof req.id !== "string") return;
    try {
      const result = executeComputeRequest(req);
      workerScope.postMessage!({ id: req.id, ok: true, result });
    } catch (err) {
      workerScope.postMessage!({
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}
