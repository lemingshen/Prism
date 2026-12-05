/**
 * Automatic Vision OCR & Formula-Aware PDF Parsing Fallback Host Manager (Epic 15: FR-15.1–FR-15.3).
 *
 * - Inspects active PDF text layers in `< 5 ms` using `analyzePdfTextLayerQuality` without
 *   delaying normal high-quality PDFs.
 * - Renders target pages offline via Zotero's PDF.js reader or bundled `unpdf` canvas at crisp
 *   150–200 DPI (max 1600px JPEG/PNG).
 * - Routes page images through the user's configured `vision` task model (cloud or local
 *   Ollama/LM Studio), strictly enforcing `PrivacyGuard` BEFORE any page leaves the device.
 * - Persists partial progress after EVERY page to `<profileDir>/prism-cache/ocr/<attachmentKey>.json`
 *   so pause/cancel at page 4 resumes cleanly from page 5.
 * - Automatically invalidates `pdfTextIndex` cache and triggers Semantic Index Tier 2 re-indexing
 *   so OCR Markdown + LaTeX equations become immediately searchable and citable.
 */

import {
  alignOcrBlocksToSelectableLines,
  buildInkGridFromRgba,
  type OcrPageInkGrid,
} from "../core/ocrLayoutAlign";
import {
  analyzePdfTextLayerQuality,
  buildAcademicOcrPagePrompt,
  buildAcademicOcrSystemPrompt,
  buildOcrExportNoteMarkdown,
  computeRemainingOcrPages,
  estimateOcrRunCostUsd,
  OCR_RENDER_MAX_DIM,
  parseStructuredOcrPageOutput,
} from "../core/pdfOcr";
import { embedSelectableTextLayerIntoPdf } from "../core/pdfSearchableLayer";
import { evaluatePrivacyGuardrail, isLocalEndpointUrl } from "../core/privacyGuard";
import {
  lookupModelContextWindow,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import {
  collectActiveModelsForRouting,
  materializeProfileWithModel,
  resolveProviderForTask,
} from "../core/providers/routing";
import { redactSecrets } from "../core/redact";
import type {
  GeneratedImageOutput,
  PdfOcrCacheRecord,
  PdfOcrLocalVisionOption,
  PdfOcrStatusSnapshot,
  ProviderProfile,
} from "../core/types";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import {
  clearOcrMemoryCache,
  deleteCachedOcrForAttachment,
  readCachedOcrForAttachment,
  statPdfAttachmentFile,
  writeCachedOcrRecord,
} from "./pdfOcrCache";
import {
  extractPaperBundle,
  invalidatePaperTextCache,
  readPdfAttachmentBytes,
} from "./pdfTextIndex";
import {
  getPrivacyGuardConfig,
  inspectZoteroItemSnapshot,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import {
  cloneIntoWindow,
  findReaderForAttachment,
  getReaderPdfDocument,
  getReaderPdfViewerApp,
  getReaderPdfViewerWindow,
  readPdfPageDimensions,
} from "./readerAccess";
import { semanticIndexManager } from "./semanticIndexManager";
import {
  destroyUnpdfDocument,
  ensurePdfJsSandboxGlobals,
  openUnpdfDocument,
  type UnpdfDocumentProxy,
} from "./unpdfCompat";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError } from "./zoteroDbHelpers";

const XHTML_NS = "http://www.w3.org/1999/xhtml";

interface ActiveOcrJob {
  itemKey: string;
  attachmentKey: string;
  controller: AbortController;
  stopMode: "none" | "pause" | "cancel";
  currentPage: number;
  targetTotalPages: number;
  completedInRun: number;
  model: string;
  providerName: string;
}

function resolvePrimaryPdfAttachment(item: Zotero.Item): {
  paper: Zotero.Item;
  attachment: Zotero.Item | null;
} {
  if (item.isAttachment?.()) {
    const parent = item.parentItem;
    const isPdf = Boolean(
      item.isPDFAttachment?.() ||
        String(item.attachmentContentType ?? "").toLowerCase() === "application/pdf",
    );
    return {
      paper: parent && parent.isRegularItem?.() ? parent : item,
      attachment: isPdf ? item : null,
    };
  }
  for (const id of item.getAttachments?.() ?? []) {
    const att = Zotero.Items.get(id);
    if (!att || att.deleted) continue;
    const mime = String(att.attachmentContentType ?? "").toLowerCase();
    if (att.isPDFAttachment?.() || mime === "application/pdf") {
      return { paper: item, attachment: att };
    }
  }
  return { paper: item, attachment: null };
}

interface RenderedOcrPageCapture {
  image: GeneratedImageOutput;
  inkGrid: OcrPageInkGrid | null;
}

interface BinaryIoUtilsLike {
  exists: (path: string) => Promise<boolean>;
  read: (path: string) => Promise<Uint8Array>;
  write: (path: string, data: Uint8Array, options?: { tmpPath?: string }) => Promise<number>;
  setModificationTime?: (path: string, mtime?: number) => Promise<number>;
  remove?: (path: string, options?: { ignoreAbsent?: boolean }) => Promise<void>;
}

function getBinaryIoUtils(): BinaryIoUtilsLike | null {
  const io = (globalThis as unknown as { IOUtils?: BinaryIoUtilsLike }).IOUtils;
  return io && typeof io.read === "function" && typeof io.write === "function" ? io : null;
}

function encodeOcrCanvasWithInk(
  doc: Document,
  sourceCanvas: HTMLCanvasElement,
  maxDim = OCR_RENDER_MAX_DIM,
): RenderedOcrPageCapture | null {
  if (sourceCanvas.width === 0 || sourceCanvas.height === 0) return null;
  const scale = Math.min(1, maxDim / Math.max(sourceCanvas.width, sourceCanvas.height));
  const outW = Math.max(1, Math.round(sourceCanvas.width * scale));
  const outH = Math.max(1, Math.round(sourceCanvas.height * scale));

  const outCanvas =
    typeof doc.createElementNS === "function"
      ? (doc.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement)
      : doc.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(sourceCanvas, 0, 0, sourceCanvas.width, sourceCanvas.height, 0, 0, outW, outH);

  let inkGrid: OcrPageInkGrid | null = null;
  try {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    inkGrid = buildInkGridFromRgba(imgData.data, outW, outH, 420);
  } catch {
    // Non-fatal: alignment falls back cleanly if pixel readback is blocked
  }

  let dataUrl = outCanvas.toDataURL("image/jpeg", 0.9);
  if (dataUrl.length > 900_000) {
    dataUrl = outCanvas.toDataURL("image/jpeg", 0.78);
  }
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match?.[1] || !match?.[2]) return null;
  return {
    image: { mimeType: match[1], dataBase64: match[2] },
    inkGrid,
  };
}

async function reloadOpenReaderForAttachment(
  win: Window,
  attachmentId: number,
): Promise<boolean> {
  try {
    const reader = findReaderForAttachment(win, attachmentId) as
      | (ReturnType<typeof findReaderForAttachment> & {
          reload?: (data?: { rotatedPageIndexes?: number[] }) => Promise<void>;
          _internalReader?: {
            reload?: (data?: { rotatedPageIndexes?: number[] }) => Promise<void>;
          };
        })
      | null;
    if (!reader) return false;
    if (typeof reader.reload === "function") {
      await reader.reload({ rotatedPageIndexes: [] });
      return true;
    }
    if (typeof reader._internalReader?.reload === "function") {
      await reader._internalReader.reload({ rotatedPageIndexes: [] });
      return true;
    }
  } catch (err) {
    logger.debug(`Open Zotero reader reload after OCR embed skipped: ${String(err)}`);
  }
  return false;
}

class PdfOcrManager {
  private activeJob: ActiveOcrJob | null = null;
  private lastStatusByItem = new Map<string, PdfOcrStatusSnapshot>();
  private readonly inFlightInspections = new Map<string, Promise<PdfOcrStatusSnapshot | null>>();
  private readonly qualityCacheByAttachment = new Map<
    string,
    {
      fingerprintKey: string;
      totalPages: number;
      needsOcr: boolean;
      reason?: PdfOcrStatusSnapshot["reason"];
      flaggedPages: number[];
    }
  >();

  public destroy(): void {
    if (this.activeJob) {
      this.activeJob.stopMode = "cancel";
      try {
        this.activeJob.controller.abort();
      } catch {
        // Ignore teardown abort error
      }
      this.activeJob = null;
    }
    this.lastStatusByItem.clear();
    this.inFlightInspections.clear();
    this.qualityCacheByAttachment.clear();
    clearOcrMemoryCache();
  }

  public getCachedStatus(itemKey: string): PdfOcrStatusSnapshot | null {
    return this.lastStatusByItem.get(itemKey) ?? null;
  }

  /**
   * Lists all configured local vision-capable models (e.g. Ollama `qwen2.5vl`, LM Studio VLMs)
   * for one-click privacy-safe routing when cloud Vision OCR is blocked on confidential PDFs.
   */
  public collectLocalVisionOptions(
    modelsByProvider?: Record<string, string[]>,
  ): PdfOcrLocalVisionOption[] {
    const summaries = providerStore.listSummaries();
    const options = collectActiveModelsForRouting("vision", summaries, modelsByProvider);
    const out: PdfOcrLocalVisionOption[] = [];
    const seen = new Set<string>();
    for (const opt of options) {
      if (!isLocalEndpointUrl(opt.baseUrl)) continue;
      if (!opt.capabilities.supportsVision || opt.capabilities.isEmbeddingModel) continue;
      const key = `${opt.profileId}::${opt.model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        profileId: opt.profileId,
        providerName: opt.providerName,
        model: opt.model,
      });
    }
    return out;
  }

  /**
   * Resolves the Vision model profile + API key for Vision OCR (honoring explicit overrides
   * or the configured `vision` task route).
   */
  public resolveVisionProfile(options?: {
    overrideProviderId?: string;
    overrideModel?: string;
    modelsByProvider?: Record<string, string[]>;
  }): {
    profile: ProviderProfile;
    apiKey: string;
    caps: ReturnType<typeof resolveModelCapabilities>;
    isLocal: boolean;
  } | null {
    const summaries = providerStore.listSummaries();
    if (summaries.length === 0) return null;

    let chosenProfile: ProviderProfile | null = null;
    if (options?.overrideProviderId) {
      const base = providerStore.getProfile(options.overrideProviderId);
      if (base) {
        chosenProfile = options.overrideModel
          ? materializeProfileWithModel(base, options.overrideModel)
          : base;
      }
    }

    if (!chosenProfile) {
      const routing = providerStore.getTaskRouting();
      const activeId = providerStore.getActiveProviderId();
      const resolved = resolveProviderForTask(
        "vision",
        summaries,
        activeId,
        routing,
        options?.modelsByProvider,
      );
      if (resolved.profile) {
        const base = providerStore.getProfile(resolved.profile.id);
        if (base) {
          chosenProfile = materializeProfileWithModel(base, resolved.profile.model);
        }
      }
    }

    if (!chosenProfile) return null;
    const apiStyle = resolveApiStyle(chosenProfile.category, chosenProfile.apiStyle);
    const caps = resolveModelCapabilities(
      chosenProfile.category,
      apiStyle,
      chosenProfile.model,
      chosenProfile.reasoningEffortsOverride,
      chosenProfile.baseUrl,
      chosenProfile.capabilitiesOverride,
      lookupModelContextWindow(chosenProfile.modelContextWindows, chosenProfile.model),
    );
    const apiKey = providerStore.resolveApiKey(chosenProfile.id);
    return {
      profile: chosenProfile,
      apiKey,
      caps,
      isLocal: isLocalEndpointUrl(chosenProfile.baseUrl),
    };
  }

  /**
   * Non-blocking quality & cache inspection for the active PDF item (`FR-15.1` & `FR-15.3`).
   */
  public async inspectPaperOcrStatus(
    win: Window,
    itemKey: string,
    libraryIDOverride?: number | null,
    options?: {
      requestConfirm?: boolean;
      modelsByProvider?: Record<string, string[]>;
      signal?: AbortSignal;
    },
  ): Promise<PdfOcrStatusSnapshot | null> {
    if (typeof Zotero === "undefined" || !itemKey) return null;
    if (options?.signal?.aborted) return null;

    const dedupKey = `${libraryIDOverride ?? "user"}:${itemKey}:${options?.requestConfirm ? "confirm" : "passive"}`;
    const existingInFlight = this.inFlightInspections.get(dedupKey);
    if (existingInFlight && !options?.signal) {
      return existingInFlight;
    }

    const run = async (): Promise<PdfOcrStatusSnapshot | null> => {
      if (options?.signal?.aborted) return null;
      const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
      if (!item || item.deleted || options?.signal?.aborted) return null;

      const { paper, attachment } = resolvePrimaryPdfAttachment(item);
      if (!attachment) return null;

      const paperTitle = String(
        paper.getField?.("title") ?? attachment.attachmentFilename ?? "Paper",
      ).trim();
      const fp = await statPdfAttachmentFile(attachment);
      if (options?.signal?.aborted) return null;
      const cachedRecord = await readCachedOcrForAttachment(attachment, { fingerprint: fp });
      if (options?.signal?.aborted) return null;
      const cachedPageCount = cachedRecord ? Object.keys(cachedRecord.pages).length : 0;

      // Determine page count + run fast quality check only when complete OCR cache does not yet exist
      let totalPages = cachedRecord?.totalPages ?? 0;
      let needsOcr = false;
      let reason: PdfOcrStatusSnapshot["reason"];
      let flaggedPages: number[] = [];

      // Check open reader page count first (instant, zero disk I/O)
      const openReader = findReaderForAttachment(win, attachment.id);
      const openPdfDoc = getReaderPdfDocument(openReader);
      const openPdfApp = getReaderPdfViewerApp(openReader);
      if (openPdfDoc?.numPages) {
        totalPages = Math.max(totalPages, Number(openPdfDoc.numPages));
      } else if (openPdfApp?.pagesCount) {
        totalPages = Math.max(totalPages, Number(openPdfApp.pagesCount));
      }

      const isCacheComplete = Boolean(cachedRecord && totalPages > 0 && cachedPageCount >= totalPages);
      const fpKey = `${fp?.fileMtime ?? 0}:${fp?.fileSize ?? 0}:${cachedPageCount}:${totalPages}:${options?.requestConfirm ? "c" : "p"}`;
      const cachedQuality = !isCacheComplete
        ? this.qualityCacheByAttachment.get(attachment.key)
        : undefined;

      if (!isCacheComplete) {
        if (cachedQuality && cachedQuality.fingerprintKey === fpKey) {
          totalPages = Math.max(totalPages, cachedQuality.totalPages);
          needsOcr = cachedQuality.needsOcr;
          reason = cachedQuality.reason;
          flaggedPages = cachedQuality.flaggedPages;
        } else {
          // NEVER invoke main-thread `@opendocsg/pdf2md` during OCR status inspection — use fast
          // non-blocking worker/cache sources (open PDF.js worker -> .zotero-ft-cache -> PDFWorker).
          const bundle = await extractPaperBundle(win, paper, undefined, undefined, {
            skipPdf2Md: true,
            maxPages: options?.requestConfirm ? 40 : 12,
            signal: options?.signal,
          });
          if (options?.signal?.aborted) return null;
          totalPages = Math.max(totalPages, bundle.totalPages ?? bundle.pages.length);

          // Only open serverless `unpdf` on the main thread when the user explicitly requests OCR
          // confirmation (`/ocr` or Run Vision OCR) and page count is still unknown.
          if (options?.requestConfirm && bundle.extractionSource === "metadata" && totalPages <= 1) {
            try {
              const raw = await readPdfAttachmentBytes(paper.key, libraryID);
              if (raw && !options?.signal?.aborted) {
                const doc = await openUnpdfDocument(raw.bytes, win);
                try {
                  totalPages = Math.max(totalPages, Number(doc.numPages ?? 0));
                } finally {
                  await destroyUnpdfDocument(doc);
                }
              }
            } catch {
              // Non-fatal probe failure
            }
          }

          let rawPages =
            bundle.extractionSource === "metadata"
              ? []
              : bundle.pages.map((p) => ({
                  pageNumber: p.pageNumber,
                  text: options?.requestConfirm ? p.text : p.text.slice(0, 4_000),
                }));

          // For passive background inspection of very long PDFs (books/theses), evenly sample
          // up to 16 pages so `analyzePdfTextLayerQuality` stays < 5 ms on Gecko's main thread.
          if (!options?.requestConfirm && rawPages.length > 16) {
            const sampled: typeof rawPages = [];
            const stride = (rawPages.length - 1) / 15;
            for (let i = 0; i < 16; i += 1) {
              const idx = Math.round(i * stride);
              const entry = rawPages[idx];
              if (entry) sampled.push(entry);
            }
            rawPages = sampled;
          }

          const report = analyzePdfTextLayerQuality(rawPages, {
            totalPages: Math.max(totalPages, 1),
          });
          totalPages = Math.max(totalPages, report.totalPages);
          needsOcr = report.needsOcr;
          reason = report.reason;
          flaggedPages = report.flaggedPages;

          if (this.qualityCacheByAttachment.size >= 64) {
            const oldest = this.qualityCacheByAttachment.keys().next().value;
            if (oldest) this.qualityCacheByAttachment.delete(oldest);
          }
          this.qualityCacheByAttachment.set(attachment.key, {
            fingerprintKey: fpKey,
            totalPages,
            needsOcr,
            reason,
            flaggedPages,
          });
        }
      }

      const visionResolved = this.resolveVisionProfile({
        modelsByProvider: options?.modelsByProvider,
      });
      const remainingTargetCount =
        cachedPageCount > 0 && cachedPageCount < totalPages
          ? Math.max(1, totalPages - cachedPageCount)
          : Math.max(1, totalPages);
      const estimatedCostUsd = visionResolved
        ? estimateOcrRunCostUsd(remainingTargetCount, visionResolved.caps, visionResolved.profile)
        : undefined;

      const job =
        this.activeJob && this.activeJob.attachmentKey === attachment.key ? this.activeJob : null;

      const snapshot: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages: Math.max(1, totalPages),
        needsOcr: isCacheComplete ? false : needsOcr,
        ...(reason && !isCacheComplete ? { reason } : {}),
        flaggedPages: isCacheComplete ? [] : flaggedPages,
        cachedPageCount,
        isComplete: Boolean(cachedRecord && totalPages > 0 && cachedPageCount >= totalPages),
        embeddedPageCount: cachedRecord?.embeddedPages?.length ?? 0,
        ...(cachedRecord
          ? {
              model: cachedRecord.model,
              providerName: cachedRecord.providerName,
              updatedAt: cachedRecord.updatedAt,
            }
          : {}),
        jobState: job ? (job.stopMode === "pause" ? "paused" : "running") : "idle",
        ...(job
          ? {
              currentPage: job.currentPage,
              targetTotalPages: job.targetTotalPages,
              completedInRun: job.completedInRun,
            }
          : {}),
        ...(visionResolved
          ? {
              resolvedVisionLabel: `${visionResolved.profile.name} · ${visionResolved.profile.model}`,
              resolvedVisionIsLocal: visionResolved.isLocal,
              estimatedCostUsd,
            }
          : {}),
        ...(options?.requestConfirm ? { requestConfirm: true } : {}),
      };

      this.lastStatusByItem.set(paper.key, snapshot);
      return snapshot;
    };

    if (options?.signal) {
      return run();
    }
    const promise = run().finally(() => {
      if (this.inFlightInspections.get(dedupKey) === promise) {
        this.inFlightInspections.delete(dedupKey);
      }
    });
    this.inFlightInspections.set(dedupKey, promise);
    return promise;
  }

  public pauseJob(itemKey?: string): boolean {
    if (!this.activeJob) return false;
    if (itemKey && this.activeJob.itemKey !== itemKey) return false;
    this.activeJob.stopMode = "pause";
    try {
      this.activeJob.controller.abort();
    } catch {
      // Ignore abort errors
    }
    return true;
  }

  public cancelJob(itemKey?: string): boolean {
    if (!this.activeJob) return false;
    if (itemKey && this.activeJob.itemKey !== itemKey) return false;
    this.activeJob.stopMode = "cancel";
    try {
      this.activeJob.controller.abort();
    } catch {
      // Ignore abort errors
    }
    return true;
  }

  /**
   * Executes offline PDF.js page rendering + Vision OCR transcription page-by-page with
   * strict PrivacyGuard enforcement, per-page disk persistence, pause/cancel/resume, and
   * automatic Semantic Index refresh (`FR-15.2` & `FR-15.3`).
   */
  public async startVisionOcr(
    win: Window,
    options: {
      itemKey: string;
      libraryID?: number | null;
      pageNumbers?: number[];
      forceRerun?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
      modelsByProvider?: Record<string, string[]>;
      runtime?: ProviderRuntime;
      onStatus?: (status: PdfOcrStatusSnapshot) => void;
    },
  ): Promise<PdfOcrStatusSnapshot | null> {
    if (typeof Zotero === "undefined" || !options.itemKey) return null;

    // Cancel any previous OCR run before starting a new one
    if (this.activeJob) {
      this.cancelJob();
    }

    const libraryID = options.libraryID ?? Zotero.Libraries.userLibraryID;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, options.itemKey);
    if (!item || item.deleted) return null;

    const { paper, attachment } = resolvePrimaryPdfAttachment(item);
    if (!attachment) return null;

    const paperTitle = String(paper.getField?.("title") ?? attachment.attachmentFilename ?? "Paper").trim();
    const fp = await statPdfAttachmentFile(attachment);
    if (!fp) {
      const errStatus: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages: 1,
        needsOcr: true,
        flaggedPages: [],
        cachedPageCount: 0,
        isComplete: false,
        jobState: "error",
        error: "PDF file is not downloaded locally on this device.",
      };
      this.lastStatusByItem.set(paper.key, errStatus);
      options.onStatus?.(errStatus);
      return errStatus;
    }

    const visionResolved = this.resolveVisionProfile({
      overrideProviderId: options.overrideProviderId,
      overrideModel: options.overrideModel,
      modelsByProvider: options.modelsByProvider,
    });
    if (!visionResolved) {
      const errStatus: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages: 1,
        needsOcr: true,
        flaggedPages: [],
        cachedPageCount: 0,
        isComplete: false,
        jobState: "error",
        error: "No Vision-capable model is configured. Add a Vision model in Settings → Providers or Model Routing.",
      };
      this.lastStatusByItem.set(paper.key, errStatus);
      options.onStatus?.(errStatus);
      return errStatus;
    }

    if (!visionResolved.caps.supportsVision) {
      const errStatus: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages: 1,
        needsOcr: true,
        flaggedPages: [],
        cachedPageCount: 0,
        isComplete: false,
        jobState: "error",
        resolvedVisionLabel: `${visionResolved.profile.name} · ${visionResolved.profile.model}`,
        resolvedVisionIsLocal: visionResolved.isLocal,
        error: `Selected model "${visionResolved.profile.model}" does not support Vision inputs. Assign a Vision model under Settings → Model Routing.`,
      };
      this.lastStatusByItem.set(paper.key, errStatus);
      options.onStatus?.(errStatus);
      return errStatus;
    }

    if (visionResolved.profile.apiKeyRequired !== false && !visionResolved.apiKey) {
      const errStatus: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages: 1,
        needsOcr: true,
        flaggedPages: [],
        cachedPageCount: 0,
        isComplete: false,
        jobState: "error",
        resolvedVisionLabel: `${visionResolved.profile.name} · ${visionResolved.profile.model}`,
        resolvedVisionIsLocal: visionResolved.isLocal,
        error: `API key missing for "${visionResolved.profile.name}". Configure it in Settings → API Providers.`,
      };
      this.lastStatusByItem.set(paper.key, errStatus);
      options.onStatus?.(errStatus);
      return errStatus;
    }

    // FR-15.2 & NFR-8: Enforce PrivacyGuard BEFORE rendering or uploading a single PDF page image!
    const privacyConfig = getPrivacyGuardConfig();
    const hierarchy = listLibraryCollectionsWithHierarchyStrict(libraryID);
    const baseInspected = inspectZoteroItemSnapshot(
      paper,
      paper.key,
      privacyConfig.protectedCollectionKeys.length > 0,
    );
    const inspectedItem =
      hierarchy.failed && privacyConfig.protectedCollectionKeys.length > 0
        ? {
            ...baseInspected,
            metadataAmbiguous: true,
            metadataError:
              hierarchy.error || "Unable to verify protected Zotero collection hierarchy.",
          }
        : baseInspected;
    const privacyDecision = evaluatePrivacyGuardrail({
      config: privacyConfig,
      providerBaseUrl: visionResolved.profile.baseUrl,
      items: [inspectedItem],
      allCollections: hierarchy.collections,
    });
    if (!privacyDecision.allowed) {
      const localVisionOptions = this.collectLocalVisionOptions(options.modelsByProvider);
      const prev = this.lastStatusByItem.get(paper.key);
      const blockedStatus: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages: prev?.totalPages ?? 1,
        needsOcr: prev?.needsOcr ?? true,
        reason: prev?.reason,
        flaggedPages: prev?.flaggedPages ?? [],
        cachedPageCount: prev?.cachedPageCount ?? 0,
        isComplete: false,
        jobState: "idle",
        resolvedVisionLabel: `${visionResolved.profile.name} · ${visionResolved.profile.model}`,
        resolvedVisionIsLocal: false,
        privacyBlocked: {
          providerName: visionResolved.profile.name,
          model: visionResolved.profile.model,
          matches: privacyDecision.matches,
          localVisionOptions,
        },
      };
      this.lastStatusByItem.set(paper.key, blockedStatus);
      options.onStatus?.(blockedStatus);
      return blockedStatus;
    }

    // Prepare PDF rendering source (prefer open Zotero Reader PDF.js, fallback to single reused unpdf proxy)
    ensurePdfJsSandboxGlobals(win);
    const openReader = findReaderForAttachment(win, attachment.id);
    const viewerWin = getReaderPdfViewerWindow(openReader);
    const pdfApp = getReaderPdfViewerApp(openReader);
    const openPdfDoc = getReaderPdfDocument(openReader);
    let unpdfDoc: UnpdfDocumentProxy | null = null;
    let totalPages = 0;

    if (openPdfDoc?.numPages) {
      totalPages = Math.max(totalPages, Number(openPdfDoc.numPages));
    } else if (pdfApp?.pagesCount) {
      totalPages = Math.max(totalPages, Number(pdfApp.pagesCount));
    }

    const ensureUnpdfDoc = async () => {
      if (unpdfDoc) return unpdfDoc;
      const raw = await readPdfAttachmentBytes(paper.key, libraryID);
      if (!raw) return null;
      unpdfDoc = await openUnpdfDocument(raw.bytes, win);
      totalPages = Math.max(totalPages, Number(unpdfDoc.numPages ?? 0));
      return unpdfDoc;
    };

    if (totalPages === 0) {
      try {
        await ensureUnpdfDoc();
      } catch (err) {
        const errStatus: PdfOcrStatusSnapshot = {
          itemKey: paper.key,
          attachmentKey: attachment.key,
          paperTitle,
          totalPages: 1,
          needsOcr: true,
          flaggedPages: [],
          cachedPageCount: 0,
          isComplete: false,
          jobState: "error",
          resolvedVisionLabel: `${visionResolved.profile.name} · ${visionResolved.profile.model}`,
          resolvedVisionIsLocal: visionResolved.isLocal,
          error: redactSecrets(formatZoteroError(err)),
        };
        logger.error(err, `Vision OCR PDF load failed on "${paperTitle}"`);
        this.lastStatusByItem.set(paper.key, errStatus);
        options.onStatus?.(errStatus);
        return errStatus;
      }
    }
    if (totalPages === 0) {
      const errStatus: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages: 1,
        needsOcr: true,
        flaggedPages: [],
        cachedPageCount: 0,
        isComplete: false,
        jobState: "error",
        error: "Unable to open PDF document for Vision OCR.",
      };
      this.lastStatusByItem.set(paper.key, errStatus);
      options.onStatus?.(errStatus);
      return errStatus;
    }

    const targetPages =
      options.pageNumbers && options.pageNumbers.length > 0
        ? Array.from(
            new Set(
              options.pageNumbers
                .map((p) => Math.round(p))
                .filter((p) => Number.isFinite(p) && p >= 1 && p <= totalPages),
            ),
          ).sort((a, b) => a - b)
        : Array.from({ length: totalPages }, (_, i) => i + 1);

    // Load any existing partial/full OCR cache matching this file (and same model unless forceRerun)
    const existingCache = options.forceRerun
      ? null
      : await readCachedOcrForAttachment(attachment, {
          fingerprint: fp,
          requireModel: visionResolved.profile.model,
        });

    const pagesMap = options.forceRerun
      ? {}
      : { ...(existingCache?.pages ?? {}) };

    const remainingPages = computeRemainingOcrPages(
      targetPages,
      pagesMap,
      Boolean(options.forceRerun),
    );

    const record: PdfOcrCacheRecord = {
      version: 1,
      attachmentKey: attachment.key,
      itemKey: paper.key,
      fileMtime: fp.fileMtime,
      fileSize: fp.fileSize,
      model: visionResolved.profile.model,
      providerId: visionResolved.profile.id,
      providerName: visionResolved.profile.name,
      totalPages,
      pages: pagesMap,
      ...(existingCache?.embeddedPages?.length
        ? { embeddedPages: [...existingCache.embeddedPages] }
        : {}),
      updatedAt: Date.now(),
    };

    const emitSnapshot = (
      jobState: PdfOcrStatusSnapshot["jobState"],
      extra?: Partial<PdfOcrStatusSnapshot>,
    ): PdfOcrStatusSnapshot => {
      const cachedCount = Object.keys(record.pages).length;
      const snap: PdfOcrStatusSnapshot = {
        itemKey: paper.key,
        attachmentKey: attachment.key,
        paperTitle,
        totalPages,
        needsOcr: cachedCount < totalPages,
        flaggedPages: this.lastStatusByItem.get(paper.key)?.flaggedPages ?? [],
        reason: this.lastStatusByItem.get(paper.key)?.reason,
        cachedPageCount: cachedCount,
        isComplete: cachedCount >= totalPages,
        embeddedPageCount: record.embeddedPages?.length ?? 0,
        model: record.model,
        providerName: record.providerName,
        updatedAt: record.updatedAt,
        jobState,
        resolvedVisionLabel: `${visionResolved.profile.name} · ${visionResolved.profile.model}`,
        resolvedVisionIsLocal: visionResolved.isLocal,
        estimatedCostUsd: estimateOcrRunCostUsd(
          Math.max(0, totalPages - cachedCount),
          visionResolved.caps,
          visionResolved.profile,
        ),
        ...extra,
      };
      this.lastStatusByItem.set(paper.key, snap);
      options.onStatus?.(snap);
      return snap;
    };

    if (remainingPages.length === 0) {
      return emitSnapshot("idle");
    }

    const AbortCtor =
      options.runtime?.AbortController ??
      (win as Window & { AbortController?: typeof AbortController })?.AbortController ??
      globalThis.AbortController;
    const controller = new AbortCtor();
    const job: ActiveOcrJob = {
      itemKey: paper.key,
      attachmentKey: attachment.key,
      controller,
      stopMode: "none",
      currentPage: remainingPages[0]!,
      targetTotalPages: targetPages.length,
      completedInRun: targetPages.length - remainingPages.length,
      model: visionResolved.profile.model,
      providerName: visionResolved.profile.name,
    };
    this.activeJob = job;

    const renderPageImage = async (pageNum: number): Promise<RenderedOcrPageCapture | null> => {
      // 1. Try open PDF.js reader (high-res already-rendered canvas or off-screen high-DPI render)
      if (viewerWin?.document) {
        const vDoc = viewerWin.document;
        const pageView = pdfApp?.pdfViewer?._pages?.[pageNum - 1];
        const pageEl = vDoc.querySelector<HTMLElement>(`.page[data-page-number="${pageNum}"]`);
        const existingCanvas =
          pageView?.canvas ?? pageEl?.querySelector<HTMLCanvasElement>("canvas") ?? null;
        if (
          existingCanvas &&
          Math.max(existingCanvas.width, existingCanvas.height) >= 1000 &&
          existingCanvas.width > 50 &&
          existingCanvas.height > 50
        ) {
          const encoded = encodeOcrCanvasWithInk(vDoc, existingCanvas, OCR_RENDER_MAX_DIM);
          if (encoded) return encoded;
        }

        if (openPdfDoc && typeof openPdfDoc.getPage === "function") {
          try {
            const page = await openPdfDoc.getPage(pageNum);
            if (typeof page.render === "function" && typeof page.getViewport === "function") {
              const dims = readPdfPageDimensions(page, viewerWin, pageView);
              const scale = Math.min(
                2.4,
                Math.max(1.5, OCR_RENDER_MAX_DIM / Math.max(dims.width, dims.height, 1)),
              );
              const vp = page.getViewport(cloneIntoWindow({ scale }, viewerWin));
              const offCanvas = vDoc.createElement("canvas");
              offCanvas.width = Math.max(1, Math.round(vp.width));
              offCanvas.height = Math.max(1, Math.round(vp.height));
              const offCtx = offCanvas.getContext("2d");
              if (offCtx) {
                offCtx.fillStyle = "#ffffff";
                offCtx.fillRect(0, 0, offCanvas.width, offCanvas.height);
                const targetScope = (
                  viewerWin as Window & {
                    wrappedJSObject?: { Object?: new () => Record<string, unknown> };
                  }
                ).wrappedJSObject;
                const renderParams: Record<string, unknown> = targetScope?.Object
                  ? new targetScope.Object()
                  : {};
                renderParams.canvas =
                  (offCanvas as unknown as { wrappedJSObject?: unknown }).wrappedJSObject ??
                  offCanvas;
                renderParams.canvasContext =
                  (offCtx as unknown as { wrappedJSObject?: unknown }).wrappedJSObject ?? offCtx;
                renderParams.viewport = vp;
                await page.render(renderParams).promise;
                const encoded = encodeOcrCanvasWithInk(vDoc, offCanvas, OCR_RENDER_MAX_DIM);
                if (encoded) return encoded;
              }
            }
          } catch (err) {
            logger.debug(`Open reader OCR render p.${pageNum} fallback to unpdf: ${String(err)}`);
          }
        }
      }

      // 2. Fallback: render via bundled serverless `unpdf` with Gecko sandbox compatibility
      const doc = await ensureUnpdfDoc();
      if (!doc) return null;
      const page = await doc.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = Math.min(
        2.4,
        Math.max(1.5, OCR_RENDER_MAX_DIM / Math.max(baseVp.width, baseVp.height, 1)),
      );
      const vp = page.getViewport({ scale });
      const offCanvas = win.document.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement;
      offCanvas.width = Math.max(1, Math.round(vp.width));
      offCanvas.height = Math.max(1, Math.round(vp.height));
      const offCtx = offCanvas.getContext("2d");
      if (!offCtx) return null;
      offCtx.fillStyle = "#ffffff";
      offCtx.fillRect(0, 0, offCanvas.width, offCanvas.height);
      await page.render({
        canvas: offCanvas,
        canvasContext: offCtx as unknown as Record<string, unknown>,
        viewport: vp,
        background: "#ffffff",
      } as never).promise;
      return encodeOcrCanvasWithInk(win.document, offCanvas, OCR_RENDER_MAX_DIM);
    };

    const systemPrompt = buildAcademicOcrSystemPrompt();
    let pagesWrittenInRun = 0;
    let lastError: string | undefined;

    try {
      for (const pageNum of remainingPages) {
        if (controller.signal.aborted || job.stopMode !== "none") {
          break;
        }
        job.currentPage = pageNum;
        emitSnapshot("running", {
          currentPage: pageNum,
          targetTotalPages: job.targetTotalPages,
          completedInRun: job.completedInRun,
        });

        const capturedPage = await renderPageImage(pageNum);
        if (controller.signal.aborted || job.stopMode !== "none") {
          break;
        }
        if (!capturedPage) {
          throw new Error(`Could not render page ${pageNum} to an image for Vision OCR.`);
        }

        const res = await streamChatCompletion({
          profile: visionResolved.profile,
          apiKey: visionResolved.apiKey,
          messages: [
            { role: "system", parts: [{ type: "text", text: systemPrompt, cacheControl: true }] },
            {
              role: "user",
              parts: [
                {
                  type: "image",
                  mimeType: capturedPage.image.mimeType,
                  dataBase64: capturedPage.image.dataBase64,
                },
                {
                  type: "text",
                  text: buildAcademicOcrPagePrompt(pageNum, totalPages),
                },
              ],
            },
          ],
          reasoningEffort: visionResolved.caps.reasoningEfforts.includes("off")
            ? "off"
            : undefined,
          enableNativeTools: false,
          enablePromptCaching: true,
          maxOutputTokens: 4096,
          maxTransientRetries: 2,
          signal: controller.signal,
          runtime: options.runtime,
        });

        if (res.aborted || controller.signal.aborted || job.stopMode !== "none") {
          break;
        }

        if (res.usage) {
          void usageLedgerManager
            .recordUsage({
              profile: visionResolved.profile,
              usage: res.usage,
              kind: "chat",
            })
            .catch(() => {});
        }

        const parsed = parseStructuredOcrPageOutput(res.text);
        if (parsed.markdown) {
          const alignedLines = alignOcrBlocksToSelectableLines({
            blocks: parsed.blocks,
            markdown: parsed.markdown,
            inkGrid: capturedPage.inkGrid,
          });
          record.pages[String(pageNum)] = {
            pageNumber: pageNum,
            text: parsed.markdown,
            ...(alignedLines.length > 0 ? { lines: alignedLines } : {}),
            ...(parsed.blocks.length > 0 ? { blocks: parsed.blocks } : {}),
            updatedAt: Date.now(),
          };
          record.updatedAt = Date.now();
          await writeCachedOcrRecord(record);
          invalidatePaperTextCache(attachment.key);
          pagesWrittenInRun += 1;
        }
        job.completedInRun += 1;

        emitSnapshot("running", {
          currentPage: pageNum,
          targetTotalPages: job.targetTotalPages,
          completedInRun: job.completedInRun,
        });
      }
    } catch (err) {
      if (!controller.signal.aborted && job.stopMode === "none") {
        lastError = redactSecrets(formatZoteroError(err));
        logger.error(err, `Vision OCR failed on "${paperTitle}"`);
      }
    } finally {
      if (this.activeJob === job) {
        this.activeJob = null;
      }
      if (unpdfDoc) {
        await destroyUnpdfDocument(unpdfDoc);
      }
    }

    // Automatically embed an invisible selectable/copyable Unicode text layer into scanned PDF pages
    // and reload the open Zotero Reader tab so the user can select & copy text immediately.
    if (pagesWrittenInRun > 0) {
      try {
        emitSnapshot("running", {
          embeddingInProgress: true,
          completedInRun: job.completedInRun,
          targetTotalPages: job.targetTotalPages,
        });
        await this.embedCachedOcrIntoPdfFile(win, attachment, record, { forceAllPages: false });
      } catch (embedErr) {
        logger.debug(`Auto-embed selectable PDF text layer skipped: ${formatZoteroError(embedErr)}`);
      }
      invalidatePaperTextCache(attachment.key);
      void semanticIndexManager.indexItemTier2(win, paper.key, libraryID).catch(() => {});
    }

    if (lastError) {
      return emitSnapshot("error", {
        error: lastError,
        completedInRun: job.completedInRun,
        targetTotalPages: job.targetTotalPages,
      });
    }
    if (job.stopMode === "pause") {
      return emitSnapshot("paused", {
        currentPage: job.currentPage,
        completedInRun: job.completedInRun,
        targetTotalPages: job.targetTotalPages,
      });
    }
    if (job.stopMode === "cancel") {
      return emitSnapshot("cancelled", {
        completedInRun: job.completedInRun,
        targetTotalPages: job.targetTotalPages,
      });
    }
    return emitSnapshot("idle", {
      completedInRun: job.completedInRun,
      targetTotalPages: job.targetTotalPages,
    });
  }

  /**
   * Clears device-local Vision OCR cache for a paper and refreshes status (`FR-15.3`).
   */
  public async clearOcrCache(
    win: Window,
    itemKey: string,
    attachmentKeyOverride?: string,
    libraryIDOverride?: number | null,
    modelsByProvider?: Record<string, string[]>,
  ): Promise<PdfOcrStatusSnapshot | null> {
    if (this.activeJob && this.activeJob.itemKey === itemKey) {
      this.cancelJob(itemKey);
    }
    let attKey = attachmentKeyOverride?.trim() || "";
    if (!attKey && typeof Zotero !== "undefined") {
      const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
      if (item && !item.deleted) {
        attKey = resolvePrimaryPdfAttachment(item).attachment?.key ?? "";
      }
    }
    if (attKey) {
      await deleteCachedOcrForAttachment(attKey);
      invalidatePaperTextCache(attKey);
    }
    return this.inspectPaperOcrStatus(win, itemKey, libraryIDOverride, { modelsByProvider });
  }

  /**
   * Exports cached Vision OCR Markdown as a synced Zotero child note (`FR-15.3`).
   */
  public async exportOcrToZoteroNote(
    itemKey: string,
    attachmentKeyOverride?: string,
    libraryIDOverride?: number | null,
  ): Promise<{ ok: boolean; message: string }> {
    if (typeof Zotero === "undefined" || !itemKey) {
      return { ok: false, message: "Zotero host is unavailable." };
    }
    const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
    if (!item || item.deleted) {
      return { ok: false, message: "Active paper could not be found." };
    }
    const { paper, attachment } = resolvePrimaryPdfAttachment(item);
    const targetAtt =
      attachment ??
      (attachmentKeyOverride
        ? await Zotero.Items.getByLibraryAndKeyAsync(libraryID, attachmentKeyOverride)
        : null);
    if (!targetAtt) {
      return { ok: false, message: "No PDF attachment found for this paper." };
    }

    const record = await readCachedOcrForAttachment(targetAtt);
    if (!record || Object.keys(record.pages).length === 0) {
      return { ok: false, message: "No cached Vision OCR output found for this paper." };
    }

    const paperTitle = String(paper.getField?.("title") ?? "Paper").trim();
    const pages = Object.values(record.pages).sort((a, b) => a.pageNumber - b.pageNumber);
    const markdown = buildOcrExportNoteMarkdown({
      paperTitle,
      model: record.model,
      providerName: record.providerName,
      pages,
    });

    return libraryMutationManager.saveReplyAsZoteroNote({
      title: `Vision OCR — ${paperTitle.slice(0, 64)}`,
      markdown,
      parentItemKey: paper.key,
      standalone: false,
      tags: ["Prism OCR"],
      libraryID,
    });
  }

  /**
   * Embeds an invisible, selectable, copyable Unicode text layer (`3 Tr`) directly into the
   * attachment's PDF file for OCR'd pages, validates the rebuilt PDF before atomic disk write,
   * updates the local OCR cache fingerprint + Zotero File Sync + Zotero Fulltext index, and
   * reloads any open Zotero PDF Reader tab in place.
   */
  private async embedCachedOcrIntoPdfFile(
    win: Window,
    attachment: Zotero.Item,
    record: PdfOcrCacheRecord,
    options?: { forceAllPages?: boolean },
  ): Promise<{ ok: boolean; embeddedPages: number[]; message: string }> {
    const io = getBinaryIoUtils();
    if (!io || typeof attachment.getFilePathAsync !== "function") {
      return { ok: false, embeddedPages: [], message: "Local file I/O is unavailable." };
    }

    const filePath = await attachment.getFilePathAsync();
    if (!filePath || !(await io.exists(filePath))) {
      return { ok: false, embeddedPages: [], message: "PDF file is not downloaded locally." };
    }

    const rawBytes = await io.read(filePath);
    if (!rawBytes || rawBytes.byteLength === 0) {
      return { ok: false, embeddedPages: [], message: "PDF attachment is empty." };
    }
    const origBytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);

    const cachedPageEntries = Object.values(record.pages)
      .filter((p) => p.text.trim().length > 0)
      .sort((a, b) => a.pageNumber - b.pageNumber);
    if (cachedPageEntries.length === 0) {
      return { ok: false, embeddedPages: [], message: "No cached Vision OCR pages to embed." };
    }

    const previouslyEmbedded = new Set<number>(record.embeddedPages ?? []);
    const pageInputs: Array<{ pageNumber: number; lines: NonNullable<PdfOcrCacheRecord["pages"][string]["lines"]> }> = [];

    // Inspect original pages via `unpdf` to: (1) avoid double-text on native-text pages unless forced,
    // and (2) compute canvas ink-line alignment for any legacy cached pages missing `lines`.
    let probeDoc: UnpdfDocumentProxy | null = null;
    try {
      probeDoc = await openUnpdfDocument(origBytes, win);
      for (const entry of cachedPageEntries) {
        if (entry.pageNumber < 1 || entry.pageNumber > probeDoc.numPages) continue;

        let isEligible = Boolean(options?.forceAllPages) || previouslyEmbedded.has(entry.pageNumber);
        let pageObj: Awaited<ReturnType<UnpdfDocumentProxy["getPage"]>> | null = null;

        if (!isEligible) {
          try {
            pageObj = await probeDoc.getPage(entry.pageNumber);
            const tc = await pageObj.getTextContent();
            let nonSpaceCount = 0;
            for (const item of tc.items ?? []) {
              const str = (item as { str?: string }).str ?? "";
              nonSpaceCount += str.replace(/\s+/g, "").length;
            }
            // Auto-embed whenever the original page lacks a real selectable text layer (scanned/image-only)
            isEligible = nonSpaceCount < 40;
          } catch {
            isEligible = true;
          }
        }
        if (!isEligible) continue;

        let lines = entry.lines;
        if (!lines || lines.length === 0) {
          let inkGrid: OcrPageInkGrid | null = null;
          try {
            pageObj = pageObj ?? (await probeDoc.getPage(entry.pageNumber));
            const baseVp = pageObj.getViewport({ scale: 1 });
            const scale = Math.min(1.5, Math.max(0.8, 900 / Math.max(baseVp.width, baseVp.height, 1)));
            const vp = pageObj.getViewport({ scale });
            const offCanvas = win.document.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement;
            offCanvas.width = Math.max(1, Math.round(vp.width));
            offCanvas.height = Math.max(1, Math.round(vp.height));
            const offCtx = offCanvas.getContext("2d");
            if (offCtx) {
              offCtx.fillStyle = "#ffffff";
              offCtx.fillRect(0, 0, offCanvas.width, offCanvas.height);
              await pageObj.render({
                canvas: offCanvas,
                canvasContext: offCtx as unknown as Record<string, unknown>,
                viewport: vp,
                background: "#ffffff",
              } as never).promise;
              const imgData = offCtx.getImageData(0, 0, offCanvas.width, offCanvas.height);
              inkGrid = buildInkGridFromRgba(imgData.data, offCanvas.width, offCanvas.height, 420);
            }
          } catch {
            // Fall back to synthesized layout if canvas render fails
          }
          lines = alignOcrBlocksToSelectableLines({
            blocks: entry.blocks,
            markdown: entry.text,
            inkGrid,
          });
          if (lines.length > 0) {
            entry.lines = lines;
          }
        }

        if (lines && lines.length > 0) {
          pageInputs.push({ pageNumber: entry.pageNumber, lines });
        }
      }
    } finally {
      await destroyUnpdfDocument(probeDoc);
    }

    if (pageInputs.length === 0) {
      return {
        ok: true,
        embeddedPages: [],
        message: "PDF already has a native selectable text layer on all OCR'd pages.",
      };
    }

    const { bytes: searchableBytes, embeddedPages } = await embedSelectableTextLayerIntoPdf(
      origBytes,
      pageInputs,
    );
    if (embeddedPages.length === 0 || searchableBytes.byteLength === 0) {
      return { ok: false, embeddedPages: [], message: "Could not embed text layer into PDF." };
    }

    // Self-verify rebuilt PDF before touching the original file on disk
    const verifyDoc = await openUnpdfDocument(searchableBytes, win);
    try {
      if (!verifyDoc || verifyDoc.numPages < 1) {
        throw new Error("Rebuilt searchable PDF failed integrity check.");
      }
    } finally {
      await destroyUnpdfDocument(verifyDoc);
    }

    // Atomic file write via temp file
    const tmpPath = `${filePath}.prism-ocr-tmp`;
    try {
      await io.write(filePath, searchableBytes, { tmpPath });
    } catch (writeErr) {
      await io.remove?.(tmpPath, { ignoreAbsent: true }).catch(() => {});
      throw writeErr;
    }

    // Bump mtime + notify Zotero File Sync (2-argument updateSyncStates signature per Zotero API)
    try {
      if (typeof io.setModificationTime === "function") {
        await io.setModificationTime(filePath, Date.now() + 1000);
      }
    } catch {
      // Non-fatal
    }
    try {
      const storage = (
        Zotero as unknown as {
          Sync?: {
            Storage?: {
              SYNC_STATE_TO_UPLOAD?: number;
              Local?: {
                updateSyncStates?: (items: Zotero.Item[], state: number) => Promise<void> | void;
              };
            };
          };
        }
      ).Sync?.Storage;
      if (
        typeof storage?.Local?.updateSyncStates === "function" &&
        typeof storage.SYNC_STATE_TO_UPLOAD === "number"
      ) {
        await storage.Local.updateSyncStates([attachment], storage.SYNC_STATE_TO_UPLOAD);
      }
    } catch (syncErr) {
      logger.debug(`Zotero sync state update after OCR embed skipped: ${String(syncErr)}`);
    }

    // Refresh OCR cache fingerprint so rich Markdown + LaTeX cache remains valid after PDF update
    const nextFp = await statPdfAttachmentFile(attachment);
    if (nextFp) {
      record.fileMtime = nextFp.fileMtime;
      record.fileSize = nextFp.fileSize;
    }
    record.embeddedPages = Array.from(
      new Set([...(record.embeddedPages ?? []), ...embeddedPages]),
    ).sort((a, b) => a - b);
    record.updatedAt = Date.now();
    await writeCachedOcrRecord(record);

    // Refresh Zotero's built-in fulltext search index in the background
    try {
      if (typeof Zotero.Fulltext?.clearItemWords === "function") {
        await Zotero.Fulltext.clearItemWords(attachment.id, true);
      }
      if (typeof Zotero.Fulltext?.indexItems === "function") {
        void Zotero.Fulltext.indexItems([attachment.id], {
          complete: true,
          ignoreErrors: true,
        }).catch(() => {});
      }
    } catch {
      // Non-fatal
    }

    // Reload any open Zotero PDF Reader tab in-place so the user can select & copy text immediately
    await reloadOpenReaderForAttachment(win, attachment.id);

    return {
      ok: true,
      embeddedPages,
      message: `Embedded selectable text into ${embeddedPages.length} PDF ${embeddedPages.length === 1 ? "page" : "pages"}.`,
    };
  }

  /**
   * Public on-demand action to embed cached Vision OCR text into the PDF attachment as an
   * invisible selectable/copyable text layer (e.g., from the `OCR` badge menu).
   */
  public async embedOcrTextLayer(
    win: Window,
    itemKey: string,
    attachmentKeyOverride?: string,
    libraryIDOverride?: number | null,
    options?: {
      forceAllPages?: boolean;
      modelsByProvider?: Record<string, string[]>;
      onStatus?: (status: PdfOcrStatusSnapshot) => void;
    },
  ): Promise<{ ok: boolean; message: string; status?: PdfOcrStatusSnapshot | null }> {
    if (typeof Zotero === "undefined" || !itemKey) {
      return { ok: false, message: "Zotero host is unavailable." };
    }
    const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
    if (!item || item.deleted) {
      return { ok: false, message: "Active paper could not be found." };
    }
    const { paper, attachment } = resolvePrimaryPdfAttachment(item);
    const targetAtt =
      attachment ??
      (attachmentKeyOverride
        ? await Zotero.Items.getByLibraryAndKeyAsync(libraryID, attachmentKeyOverride)
        : null);
    if (!targetAtt) {
      return { ok: false, message: "No PDF attachment found for this paper." };
    }

    const record = await readCachedOcrForAttachment(targetAtt);
    if (!record || Object.keys(record.pages).length === 0) {
      return { ok: false, message: "No cached Vision OCR output found for this paper." };
    }

    try {
      const result = await this.embedCachedOcrIntoPdfFile(win, targetAtt, record, {
        forceAllPages: options?.forceAllPages ?? true,
      });
      invalidatePaperTextCache(targetAtt.key);
      const nextStatus = await this.inspectPaperOcrStatus(win, paper.key, libraryID, {
        modelsByProvider: options?.modelsByProvider,
      });
      if (nextStatus) {
        options?.onStatus?.(nextStatus);
      }
      return { ok: result.ok, message: result.message, status: nextStatus };
    } catch (err) {
      const message = redactSecrets(formatZoteroError(err));
      logger.error(err, `Failed to embed selectable OCR text layer on "${paper.key}"`);
      return { ok: false, message };
    }
  }
}

export const pdfOcrManager = new PdfOcrManager();
