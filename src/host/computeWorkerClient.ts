/**
 * Host-side async client for Prism's `ChromeWorker` compute engine (`NFR-1` & `NFR-2`).
 * Offloads dense vector cosine/RRF search, Tier 2 PDF text chunking, and quote-span matching
 * to a dedicated Gecko `ChromeWorker` when available, gracefully falling back to async
 * main-thread microtask execution in environments without workers (e.g. unit tests).
 * Terminates cleanly on plugin shutdown (`NFR-2`).
 */

import { PLUGIN_REF } from "../core/config";
import type { QuoteSpanMatch, TextLayerSpan } from "../core/pdfHighlightMatch";
import type { SemanticSearchOptions } from "../core/semanticIndex";
import type { LocalSemanticIndexData, SemanticSearchHit } from "../core/types";
import { createUuid } from "../core/uiHelpers";
import {
  executeComputeRequest,
  type ComputeWorkerRequest,
  type ComputeWorkerResponse,
} from "../worker/computeWorker";
import { errorReporterHost } from "./errorReporterHost";
import { logger } from "./logger";

interface WorkerLike {
  postMessage: (msg: ComputeWorkerRequest) => void;
  terminate: () => void;
  onmessage: ((event: { data: ComputeWorkerResponse }) => void) | null;
  onerror: ((err: unknown) => void) | null;
}

interface PendingJob {
  req: ComputeWorkerRequest;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const WORKER_TIMEOUT_MS = 20_000;

declare const ChromeWorker: (new (url: string) => WorkerLike) | undefined;

function resolveChromeWorkerCtor(): (new (url: string) => WorkerLike) | null {
  try {
    if (typeof ChromeWorker === "function") return ChromeWorker;
  } catch {
    // Ignore ReferenceError
  }
  const g = globalThis as unknown as {
    ChromeWorker?: new (url: string) => WorkerLike;
  };
  if (typeof g.ChromeWorker === "function") return g.ChromeWorker;
  if (typeof Zotero !== "undefined") {
    const winCtor = (
      Zotero.getMainWindow?.() as unknown as {
        ChromeWorker?: new (url: string) => WorkerLike;
      } | null
    )?.ChromeWorker;
    if (typeof winCtor === "function") return winCtor;
  }
  return null;
}

class ComputeWorkerClient {
  private worker: WorkerLike | null = null;
  private workerUnavailable = false;
  private readonly pending = new Map<string, PendingJob>();

  private ensureWorker(): WorkerLike | null {
    if (this.workerUnavailable) return null;
    if (this.worker) return this.worker;

    try {
      const WorkerCtor = resolveChromeWorkerCtor();
      if (!WorkerCtor) {
        this.workerUnavailable = true;
        return null;
      }

      const workerUrl = `chrome://${PLUGIN_REF}/content/scripts/${PLUGIN_REF}-worker.js`;
      const worker = new WorkerCtor(workerUrl);

      worker.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || typeof msg.id !== "string") return;
        const job = this.pending.get(msg.id);
        if (!job) return;
        this.pending.delete(msg.id);
        clearTimeout(job.timer);
        if (msg.ok) {
          job.resolve(msg.result);
        } else {
          job.reject(new Error(msg.error || "Prism compute worker failed."));
        }
      };

      worker.onerror = (err) => {
        logger.debug(`Prism ChromeWorker error; falling back to async execution: ${String(err)}`);
        const errObj = err as { message?: unknown; filename?: unknown; lineno?: unknown } | null;
        const msg =
          typeof errObj?.message === "string" && errObj.message.trim()
            ? errObj.message
            : String(err);
        errorReporterHost.captureError({
          source: "worker",
          name: "ChromeWorkerError",
          message: msg,
          context: "Prism compute ChromeWorker runtime error",
        });
        this.workerUnavailable = true;
        // Fulfill all in-flight jobs via synchronous fallback instead of rejecting active searches
        const inflight = Array.from(this.pending.entries());
        this.pending.clear();
        for (const [, job] of inflight) {
          clearTimeout(job.timer);
          try {
            job.resolve(executeComputeRequest(job.req));
          } catch (fallbackErr) {
            job.reject(fallbackErr instanceof Error ? fallbackErr : new Error(String(fallbackErr)));
          }
        }
        this.terminate();
      };

      this.worker = worker;
      return worker;
    } catch (err) {
      logger.debug(`Prism ChromeWorker unavailable; using async fallback: ${String(err)}`);
      this.workerUnavailable = true;
      return null;
    }
  }

  private async dispatch<T>(req: ComputeWorkerRequest): Promise<T> {
    const worker = this.ensureWorker();
    if (!worker) {
      // Async yield before fallback compute so UI frames remain responsive even without a worker
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return executeComputeRequest(req) as T;
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req.id);
        // Fallback safely on timeout rather than hanging the UI
        try {
          resolve(executeComputeRequest(req) as T);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      }, WORKER_TIMEOUT_MS);

      this.pending.set(req.id, {
        req,
        resolve: (val) => resolve(val as T),
        reject,
        timer,
      });

      try {
        worker.postMessage(req);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(req.id);
        this.workerUnavailable = true;
        this.terminate();
        try {
          resolve(executeComputeRequest(req) as T);
        } catch (fallbackErr) {
          reject(fallbackErr instanceof Error ? fallbackErr : new Error(String(err)));
        }
      }
    });
  }

  public async searchSemanticIndex(
    index: LocalSemanticIndexData,
    query: string,
    queryVector: number[] | null,
    options?: SemanticSearchOptions,
  ): Promise<SemanticSearchHit[]> {
    return this.dispatch<SemanticSearchHit[]>({
      id: createUuid(),
      op: "searchSemanticIndex",
      index,
      query,
      queryVector,
      options,
    });
  }

  public async chunkPdfPages(
    pages: Array<{ pageNumber: number; text: string }>,
    options?: { targetChunkChars?: number; overlapChars?: number },
  ): Promise<Array<{ pageNumber: number; chunkIndex: number; text: string; contentHash: string }>> {
    return this.dispatch({
      id: createUuid(),
      op: "chunkPdfPages",
      pages,
      targetChunkChars: options?.targetChunkChars,
      overlapChars: options?.overlapChars,
    });
  }

  public async matchQuoteSpans(
    quoteSnippet: string,
    spans: TextLayerSpan[],
  ): Promise<QuoteSpanMatch | null> {
    return this.dispatch<QuoteSpanMatch | null>({
      id: createUuid(),
      op: "matchQuoteSpans",
      quoteSnippet,
      spans,
    });
  }

  /**
   * Terminates the background `ChromeWorker` and cancels all pending timers on plugin shutdown (`NFR-2`).
   */
  public terminate(): void {
    for (const [id, job] of this.pending.entries()) {
      clearTimeout(job.timer);
      job.reject(new Error("Prism compute worker terminated."));
      this.pending.delete(id);
    }
    if (this.worker) {
      try {
        this.worker.onmessage = null;
        this.worker.onerror = null;
        this.worker.terminate();
      } catch {
        // Ignore teardown errors
      }
      this.worker = null;
    }
  }
}

export const computeWorkerClient = new ComputeWorkerClient();
