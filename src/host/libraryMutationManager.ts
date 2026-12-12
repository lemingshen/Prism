/**
 * Unified Preview-First Library Mutation & Note Authoring Host Manager (Epic 7: FR-7.1, FR-7.2, FR-7.3).
 *
 * Enforces the two-phase `propose()` -> `commit()` / `undo()` safety contract across ALL
 * mutating Zotero actions (`update_metadata`, `manage_tags`, `assign_collections`,
 * `create_note`, `edit_note`, and delegated `create_annotations`).
 * Every committed write executes atomically inside `Zotero.DB.executeTransaction` and captures
 * a full reverse snapshot for one-click Undo.
 */

import { isSafeHttpUrl } from "../core/externalDiscovery";
import {
  applyNotePatchToHtml,
  buildCollectionPaths,
  buildSafePdfBaseName,
  coerceMetadataFieldValue,
  computeEffectiveTagChanges,
  computeLineDiff,
  deriveCandidatePdfUrls,
  diffMetadataFields,
  extractArxivPdfFromAtomXml,
  extractBytesFromHttpResponse,
  extractPdfUrlsFromHtml,
  findNotePatchOccurrences,
  formatCreatorsDisplay,
  getDescendantCollectionKeys,
  getNonPaperUrlReason,
  getVenueFieldForItemType,
  htmlToReadableNoteText,
  inspectDownloadedPdfIsPaper,
  isLikelyNonPaperPdfUrl,
  METADATA_FIELD_LABELS,
  normalizeDoi,
  normalizeMetadataFieldKey,
  normalizeVenueName,
  parseCreatorName,
  parseEuropePmcPdfUrls,
  parseSemanticScholarPdfUrls,
  renderMarkdownToZoteroNoteHtml,
  resolveCollectionReferences,
  resolvePaperImportCollections,
  splitCollectionPathSegments,
} from "../core/libraryMutations";
import type {
  ApprovalProposal,
  ChatScope,
  CitationAnchor,
  MetadataFieldChange,
  ProposedCollectionDiff,
  ProposedControlledTagItem,
  ProposedFileAttachment,
  ProposedImportCollectionTarget,
  ProposedMcpToolCall,
  ProposedMetadataDiff,
  ProposedPaperImport,
  ProposedReadToolCall,
  ProposedTagDiff,
  SerializedCreator,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { annotationManager } from "./annotationManager";
import {
  chatStoreManager,
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { logger } from "./logger";
import { mcpClientManager } from "./mcpClientManager";
import {
  eraseZoteroItemsPermanently,
  formatZoteroError,
  isTransientSqliteError,
  runTransactionWithTagRetry,
} from "./zoteroDbHelpers";

interface ExternalMetadataCandidate {
  source: string;
  fields: Record<string, string>;
  pdfUrls?: string[];
}

interface GlobalIoUtilsLike {
  read?: (path: string) => Promise<Uint8Array>;
  write: (path: string, data: Uint8Array) => Promise<number>;
  makeDirectory?: (path: string, options?: { ignoreExisting?: boolean; createAncestors?: boolean }) => Promise<void>;
  exists?: (path: string) => Promise<boolean>;
  remove: (path: string, options?: { ignoreAbsent?: boolean; recursive?: boolean }) => Promise<void>;
}

interface GlobalPathUtilsLike {
  join: (...parts: string[]) => string;
}

function getGlobalIoUtils(): GlobalIoUtilsLike | null {
  const g = globalThis as unknown as { IOUtils?: GlobalIoUtilsLike };
  return g.IOUtils && typeof g.IOUtils.write === "function" ? g.IOUtils : null;
}

function getGlobalPathUtils(): GlobalPathUtilsLike | null {
  const g = globalThis as unknown as { PathUtils?: GlobalPathUtilsLike };
  return g.PathUtils && typeof g.PathUtils.join === "function" ? g.PathUtils : null;
}

const PRISM_HTTP_USER_AGENT =
  "ZoteroPrism/0.1 (mailto:prism-plugin@users.noreply.github.com)";
const MAX_IMPORT_PDF_BYTES = 80 * 1024 * 1024;
const PER_PAPER_PDF_BUDGET_MS = 20_000;
const SINGLE_PDF_DOWNLOAD_TIMEOUT_MS = 12_000;
const NATIVE_PDF_FINDER_TIMEOUT_MS = 10_000;
const PDF_IMPORT_FILE_TIMEOUT_MS = 25_000;
const PER_PAPER_ATTACH_CEILING_MS = 35_000;

function extractHostnameLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return "web";
  }
}

/**
 * Guarantees a promise settles within `timeoutMs`, returning `fallback` and calling `onTimeout`
 * (e.g. to abort an underlying XHR) so no remote publisher or browser fallback can hang imports.
 */
async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T,
  onTimeout?: () => void,
): Promise<T> {
  if (timeoutMs <= 0) {
    onTimeout?.();
    return fallback;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      try {
        onTimeout?.();
      } catch {
        // Non-fatal cancel error
      }
      resolve(fallback);
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise.catch(() => fallback), timeoutPromise]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function isInternalItem(item: Zotero.Item): boolean {
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
        item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
        item.hasTag?.(PRISM_WORKSPACE_TAG) ||
        item.hasTag?.(PRISM_BRIEF_TAG),
    );
  } catch {
    return false;
  }
}

async function fetchTextViaZoteroHttp(
  url: string,
  accept: string,
  timeoutMs = 10_000,
  options?: { usePoliteApiUserAgent?: boolean },
): Promise<{ ok: boolean; status: number; text: string; finalUrl: string } | null> {
  if (!isSafeHttpUrl(url)) return null;
  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                method: string,
                u: string,
                opts: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string; responseURL?: string }>;
            };
          }
        ).HTTP
      : undefined;

  const headers: Record<string, string> = { Accept: accept };
  if (options?.usePoliteApiUserAgent) {
    headers["User-Agent"] = PRISM_HTTP_USER_AGENT;
  }

  if (zoteroHttp && typeof zoteroHttp.request === "function") {
    let cancelRequest: (() => void) | undefined;
    const reqPromise = zoteroHttp
      .request("GET", url, {
        headers,
        followRedirects: true,
        timeout: timeoutMs,
        successCodes: false,
        cancellerReceiver: (canceller: unknown) => {
          if (typeof canceller === "function") {
            cancelRequest = canceller as () => void;
          }
        },
      })
      .then((res) => {
        const status = Number(res?.status ?? 0);
        return {
          ok: status >= 200 && status < 300,
          status,
          text: typeof res?.responseText === "string" ? res.responseText : "",
          finalUrl: typeof res?.responseURL === "string" && res.responseURL ? res.responseURL : url,
        };
      });
    return withTimeout(reqPromise, timeoutMs + 500, null, () => cancelRequest?.());
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const fetchPromise = fetch(url, {
    headers,
    redirect: "follow",
    signal: controller?.signal,
  }).then(async (resp) => ({
    ok: resp.ok,
    status: resp.status,
    text: await resp.text(),
    finalUrl: resp.url || url,
  }));
  return withTimeout(fetchPromise, timeoutMs + 500, null, () => controller?.abort());
}

async function fetchJsonViaZoteroHttp(url: string, timeoutMs = 12_000): Promise<unknown> {
  const res = await fetchTextViaZoteroHttp(url, "application/json", timeoutMs, {
    usePoliteApiUserAgent: true,
  });
  if (!res || !res.ok || !res.text) {
    return null;
  }
  return JSON.parse(res.text) as unknown;
}

async function lookupSemanticScholarPdfUrls(
  input: { doi?: string; title?: string },
  timeoutMs = 5_000,
): Promise<string[]> {
  try {
    const cleanDoi = input.doi ? normalizeDoi(input.doi) : "";
    if (cleanDoi) {
      const doiUrl = `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(cleanDoi)}?fields=title,openAccessPdf,externalIds`;
      const json = await fetchJsonViaZoteroHttp(doiUrl, timeoutMs);
      const urls = parseSemanticScholarPdfUrls(json);
      if (urls.length > 0) return urls;
    }
    const cleanTitle = input.title?.replace(/\s+/g, " ").trim() ?? "";
    if (cleanTitle.length >= 12) {
      const searchUrl = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(cleanTitle.slice(0, 140))}&limit=3&fields=title,openAccessPdf,externalIds`;
      const json = await fetchJsonViaZoteroHttp(searchUrl, timeoutMs);
      return parseSemanticScholarPdfUrls(json, cleanTitle);
    }
  } catch (err) {
    logger.debug(`Semantic Scholar OA PDF lookup skipped: ${String(err)}`);
  }
  return [];
}

async function lookupEuropePmcPdfUrls(doi: string, timeoutMs = 5_000): Promise<string[]> {
  const cleanDoi = normalizeDoi(doi);
  if (!cleanDoi) return [];
  try {
    const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:%22${encodeURIComponent(cleanDoi)}%22&format=json&resultType=core`;
    const json = await fetchJsonViaZoteroHttp(url, timeoutMs);
    return parseEuropePmcPdfUrls(json);
  } catch (err) {
    logger.debug(`Europe PMC PDF lookup skipped for DOI ${cleanDoi}: ${String(err)}`);
    return [];
  }
}

async function lookupUnpaywallPdfUrls(doi: string, timeoutMs = 6_000): Promise<string[]> {
  const cleanDoi = normalizeDoi(doi);
  if (!cleanDoi) return [];
  try {
    const url = `https://api.unpaywall.org/v2/${encodeURIComponent(cleanDoi)}?email=prism-plugin@users.noreply.github.com`;
    const json = (await fetchJsonViaZoteroHttp(url, timeoutMs)) as {
      best_oa_location?: { url_for_pdf?: string | null };
      oa_locations?: Array<{ url_for_pdf?: string | null }>;
    } | null;
    if (!json || typeof json !== "object") return [];
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (raw?: string | null) => {
      if (typeof raw !== "string") return;
      const trimmed = raw.trim();
      if (isSafeHttpUrl(trimmed) && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    };
    add(json.best_oa_location?.url_for_pdf);
    for (const loc of json.oa_locations ?? []) {
      add(loc?.url_for_pdf);
    }
    return out;
  } catch (err) {
    logger.debug(`Unpaywall PDF lookup skipped for DOI ${cleanDoi}: ${String(err)}`);
    return [];
  }
}

async function lookupArxivPdfByTitle(title: string, timeoutMs = 6_000): Promise<string | null> {
  const cleanTitle = title.replace(/["\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  if (cleanTitle.length < 10) return null;
  try {
    const query = `ti:"${cleanTitle.slice(0, 140)}"`;
    const url = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(query)}&max_results=3`;
    const res = await fetchTextViaZoteroHttp(url, "application/atom+xml, application/xml, text/xml", timeoutMs);
    if (!res || !res.ok || !res.text) return null;
    return extractArxivPdfFromAtomXml(res.text, cleanTitle);
  } catch (err) {
    logger.debug(`arXiv title PDF lookup skipped for "${cleanTitle.slice(0, 60)}": ${String(err)}`);
    return null;
  }
}

async function lookupHtmlLandingPagePdfUrls(
  landingUrl: string,
  expectedTitle?: string,
  timeoutMs = 8_000,
): Promise<string[]> {
  if (!isSafeHttpUrl(landingUrl)) return [];
  try {
    const res = await fetchTextViaZoteroHttp(
      landingUrl,
      "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      timeoutMs,
    );
    if (!res || !res.ok || !res.text) return [];
    return extractPdfUrlsFromHtml(res.text.slice(0, 250_000), res.finalUrl, expectedTitle);
  } catch (err) {
    logger.debug(`Landing page PDF metadata lookup skipped for ${landingUrl}: ${String(err)}`);
    return [];
  }
}

async function downloadVerifiedPdfBytes(
  pdfUrl: string,
  timeoutMs = SINGLE_PDF_DOWNLOAD_TIMEOUT_MS,
  expectedTitle?: string,
): Promise<{ bytes: Uint8Array; finalUrl: string } | null> {
  if (!isSafeHttpUrl(pdfUrl) || timeoutMs < 1_000) return null;
  const preCheckReason = getNonPaperUrlReason(pdfUrl, expectedTitle);
  if (preCheckReason) {
    logger.debug(`Skipping non-paper PDF URL (${preCheckReason}): ${pdfUrl}`);
    return null;
  }
  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                method: string,
                u: string,
                opts: Record<string, unknown>,
              ) => Promise<{
                status: number;
                response?: unknown;
                responseURL?: string;
              }>;
            };
          }
        ).HTTP
      : undefined;

  try {
    let result: { bytes: Uint8Array; finalUrl: string } | null = null;

    if (zoteroHttp && typeof zoteroHttp.request === "function") {
      let cancelRequest: (() => void) | undefined;
      const mainWinU8 = (
        Zotero.getMainWindow?.() as unknown as { Uint8Array?: typeof Uint8Array } | null
      )?.Uint8Array;
      const reqPromise = zoteroHttp
        .request("GET", pdfUrl, {
          responseType: "arraybuffer",
          followRedirects: true,
          headers: {
            Accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.8",
          },
          timeout: timeoutMs,
          noCache: true,
          successCodes: false,
          cancellerReceiver: (canceller: unknown) => {
            if (typeof canceller === "function") {
              cancelRequest = canceller as () => void;
            }
          },
        })
        .then((res) => {
          if (res.status < 200 || res.status >= 300) {
            return null;
          }
          const finalUrl =
            typeof res.responseURL === "string" && res.responseURL ? res.responseURL : pdfUrl;
          const bytes = extractBytesFromHttpResponse(res.response, mainWinU8);
          if (!bytes || bytes.byteLength > MAX_IMPORT_PDF_BYTES) {
            return null;
          }
          const verdict = inspectDownloadedPdfIsPaper(bytes, { expectedTitle, url: finalUrl });
          if (!verdict.isPaper) {
            logger.debug(`Rejected downloaded PDF from ${finalUrl}: ${verdict.reason}`);
            return null;
          }
          return { bytes, finalUrl };
        });
      result = await withTimeout(reqPromise, timeoutMs + 500, null, () => cancelRequest?.());
    } else {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const fetchPromise = fetch(pdfUrl, {
        headers: { Accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.8" },
        redirect: "follow",
        signal: controller?.signal,
      }).then(async (resp) => {
        if (!resp.ok) return null;
        const finalUrl = resp.url || pdfUrl;
        const bytes = new Uint8Array(await resp.arrayBuffer());
        if (bytes.byteLength > MAX_IMPORT_PDF_BYTES) {
          return null;
        }
        const verdict = inspectDownloadedPdfIsPaper(bytes, { expectedTitle, url: finalUrl });
        if (!verdict.isPaper) {
          logger.debug(`Rejected downloaded PDF from ${finalUrl}: ${verdict.reason}`);
          return null;
        }
        return { bytes, finalUrl };
      });
      result = await withTimeout(fetchPromise, timeoutMs + 500, null, () => controller?.abort());
    }

    return result;
  } catch (err) {
    logger.debug(`PDF download failed for ${pdfUrl}: ${String(err)}`);
    return null;
  }
}

interface ResolvedPdfDownload {
  bytes: Uint8Array;
  finalUrl: string;
}

/**
 * Network-only PDF discovery & download with a strict per-paper wall-clock budget
 * (`PER_PAPER_PDF_BUDGET_MS`, max 3 download attempts) so unreachable or paywalled publishers
 * fail fast and never stall an import batch.
 */
async function resolveAndDownloadPdfBytes(
  spec: ProposedPaperImport,
): Promise<ResolvedPdfDownload | null> {
  const deadline = Date.now() + PER_PAPER_PDF_BUDGET_MS;
  const remainingMs = () => deadline - Date.now();
  const tried = new Set<string>();
  let downloadAttempts = 0;
  const MAX_DOWNLOAD_ATTEMPTS = 3;

  const tryDirectPdfUrl = async (candidateUrl: string): Promise<ResolvedPdfDownload | null> => {
    const cleanUrl = candidateUrl.trim();
    if (
      !cleanUrl ||
      tried.has(cleanUrl) ||
      !isSafeHttpUrl(cleanUrl) ||
      isLikelyNonPaperPdfUrl(cleanUrl, spec.title) ||
      downloadAttempts >= MAX_DOWNLOAD_ATTEMPTS
    ) {
      return null;
    }
    const budget = Math.min(SINGLE_PDF_DOWNLOAD_TIMEOUT_MS, remainingMs());
    if (budget < 1_500) return null;
    tried.add(cleanUrl);
    downloadAttempts += 1;
    return downloadVerifiedPdfBytes(cleanUrl, budget, spec.title);
  };

  // Tier 1: Deterministic & pre-resolved direct PDF URLs (arXiv, SpringerOpen/BMC, OpenReview, ACL, CVF, NeurIPS, PMLR, bioRxiv, ACM OA, Crossref/Unpaywall)
  const initialCandidates = [
    ...(spec.resolvedPdfUrl ? [spec.resolvedPdfUrl] : []),
    ...deriveCandidatePdfUrls({
      doi: spec.doi,
      url: spec.url,
      openAccessPdfUrl: spec.openAccessPdfUrl,
      title: spec.title,
    }),
  ];
  for (const url of initialCandidates) {
    const hit = await tryDirectPdfUrl(url);
    if (hit) return hit;
    if (remainingMs() < 2_500 || downloadAttempts >= MAX_DOWNLOAD_ATTEMPTS) break;
  }

  // Tier 2: Free open-access aggregators in parallel (Semantic Scholar Graph API + Unpaywall + Europe PMC)
  if (remainingMs() >= 3_500 && downloadAttempts < MAX_DOWNLOAD_ATTEMPTS) {
    const oaTimeout = Math.min(4_500, remainingMs() - 1_500);
    const [s2Urls, unpaywallUrls, epmcUrls] = await Promise.all([
      lookupSemanticScholarPdfUrls({ doi: spec.doi, title: spec.title }, oaTimeout),
      spec.doi ? lookupUnpaywallPdfUrls(spec.doi, oaTimeout) : Promise.resolve([]),
      spec.doi ? lookupEuropePmcPdfUrls(spec.doi, oaTimeout) : Promise.resolve([]),
    ]);
    for (const url of [...s2Urls, ...unpaywallUrls, ...epmcUrls]) {
      const hit = await tryDirectPdfUrl(url);
      if (hit) return hit;
      if (remainingMs() < 2_500 || downloadAttempts >= MAX_DOWNLOAD_ATTEMPTS) break;
    }
  }

  // Tier 3: Landing page HTML `<meta name="citation_pdf_url">` (only first high-confidence PDF link)
  if (remainingMs() >= 4_000 && downloadAttempts < MAX_DOWNLOAD_ATTEMPTS) {
    const primaryLanding =
      spec.url && isSafeHttpUrl(spec.url)
        ? spec.url
        : spec.doi
          ? `https://doi.org/${encodeURIComponent(spec.doi)}`
          : null;
    if (primaryLanding) {
      const htmlPdfUrls = await lookupHtmlLandingPagePdfUrls(
        primaryLanding,
        spec.title,
        Math.min(4_500, remainingMs() - 1_500),
      );
      if (htmlPdfUrls[0]) {
        const hit = await tryDirectPdfUrl(htmlPdfUrls[0]);
        if (hit) return hit;
      }
    }
  }

  // Tier 4: Exact-title arXiv preprint lookup (great for ACM/IEEE conference papers with arXiv versions)
  if (spec.title && remainingMs() >= 3_500 && downloadAttempts < MAX_DOWNLOAD_ATTEMPTS) {
    const arxivPdf = await lookupArxivPdfByTitle(
      spec.title,
      Math.min(4_500, remainingMs() - 1_500),
    );
    if (arxivPdf) {
      const hit = await tryDirectPdfUrl(arxivPdf);
      if (hit) return hit;
    }
  }

  return null;
}

/**
 * Serialized, error-isolated Zotero attachment writer: attaches pre-downloaded verified PDF
 * bytes (or invokes Zotero's native PDF Finder fallback) ONE item at a time with transient
 * SQLite backoff retry so concurrent SQLite writes never trigger `disk I/O error` and a
 * single attachment failure never aborts an already-committed paper import.
 */
async function attachDownloadedPdfToZoteroItem(
  item: Zotero.Item,
  spec: ProposedPaperImport,
  downloaded: ResolvedPdfDownload | null,
  libraryID: number,
): Promise<{
  attached: boolean;
  attachmentId?: number;
  attachmentKey?: string;
  detail: string;
  sourceUrl?: string;
}> {
  const fileBaseName = buildSafePdfBaseName(spec.title, spec.authors[0], spec.year);
  const attachmentsApi = Zotero.Attachments as unknown as {
    importFromFile?: (opts: Record<string, unknown>) => Promise<Zotero.Item>;
    importFromURL?: (opts: Record<string, unknown>) => Promise<Zotero.Item>;
    downloadFile?: (
      url: string,
      path: string,
      opts?: { referrer?: string; isPDF?: boolean },
    ) => Promise<boolean>;
    addAvailableFile?: (target: Zotero.Item) => Promise<Zotero.Item | false>;
    addAvailablePDF?: (target: Zotero.Item) => Promise<Zotero.Item | false>;
  };

  if (downloaded) {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 450));
      }
      try {
        let attachment: Zotero.Item | null = null;
        const io = getGlobalIoUtils();
        const pathUtils = getGlobalPathUtils();

        if (
          io &&
          pathUtils &&
          typeof Zotero.getTempDirectory === "function" &&
          typeof attachmentsApi.importFromFile === "function"
        ) {
          const tempDir = Zotero.getTempDirectory();
          const tempPath = pathUtils.join(
            tempDir.path,
            `prism-import-${item.key}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.pdf`,
          );
          await io.write(tempPath, downloaded.bytes);
          try {
            attachment = await withTimeout(
              attachmentsApi.importFromFile({
                file: tempPath,
                libraryID,
                parentItemID: item.id,
                title: "Full Text PDF",
                contentType: "application/pdf",
                fileBaseName,
              }),
              PDF_IMPORT_FILE_TIMEOUT_MS,
              null,
            );
          } finally {
            await io.remove(tempPath, { ignoreAbsent: true }).catch(() => {});
          }
        } else if (typeof attachmentsApi.importFromURL === "function") {
          attachment = await withTimeout(
            attachmentsApi.importFromURL({
              libraryID,
              url: downloaded.finalUrl,
              parentItemID: item.id,
              title: "Full Text PDF",
              contentType: "application/pdf",
              fileBaseName,
            }),
            PDF_IMPORT_FILE_TIMEOUT_MS,
            null,
          );
        }

        if (attachment) {
          const host = extractHostnameLabel(downloaded.finalUrl);
          return {
            attached: true,
            attachmentId: attachment.id,
            attachmentKey: attachment.key,
            detail: `PDF attached (${host})`,
            sourceUrl: downloaded.finalUrl,
          };
        }
      } catch (err) {
        lastErr = err;
        logger.debug(
          `PDF importFromFile attempt ${attempt + 1} failed for "${spec.title}": ${formatZoteroError(err)}`,
        );
        if (!isTransientSqliteError(err)) {
          break;
        }
      }
    }

    if (lastErr) {
      logger.error(lastErr, `Failed attaching downloaded PDF for "${spec.title}"`);
      return {
        attached: false,
        detail: `Metadata saved, but PDF attach failed: ${formatZoteroError(lastErr)}`,
      };
    }
  }

  // Tier 4B: Native Zotero.Attachments.downloadFile({ isPDF: true }) backup for known direct PDF URLs
  // (downloads inside Zotero's native compartment with Zotero's cookie jar and built-in %PDF verification).
  const io = getGlobalIoUtils();
  const pathUtils = getGlobalPathUtils();
  if (
    io &&
    pathUtils &&
    typeof Zotero.getTempDirectory === "function" &&
    typeof attachmentsApi.downloadFile === "function" &&
    typeof attachmentsApi.importFromFile === "function"
  ) {
    const directCandidates = Array.from(
      new Set([
        ...(spec.resolvedPdfUrl ? [spec.resolvedPdfUrl] : []),
        ...deriveCandidatePdfUrls({
          doi: spec.doi,
          url: spec.url,
          openAccessPdfUrl: spec.openAccessPdfUrl,
          title: spec.title,
        }),
      ]),
    )
      .filter((u) => !isLikelyNonPaperPdfUrl(u, spec.title))
      .slice(0, 2);

    for (const candidateUrl of directCandidates) {
      if (!isSafeHttpUrl(candidateUrl)) continue;
      const tempDir = Zotero.getTempDirectory();
      const tempPath = pathUtils.join(
        tempDir.path,
        `prism-dl-${item.key}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.pdf`,
      );
      try {
        const ok = await withTimeout(
          attachmentsApi.downloadFile(candidateUrl, tempPath, {
            referrer: spec.url,
            isPDF: true,
          }),
          SINGLE_PDF_DOWNLOAD_TIMEOUT_MS,
          false,
        );
        const fileExists = ok && (io.exists ? await io.exists(tempPath) : true);
        if (fileExists) {
          if (typeof io.read === "function") {
            const downloadedBytes = await io.read(tempPath);
            const verdict = inspectDownloadedPdfIsPaper(downloadedBytes, {
              expectedTitle: spec.title,
              url: candidateUrl,
            });
            if (!verdict.isPaper) {
              logger.debug(`Rejected Zotero downloadFile PDF (${candidateUrl}): ${verdict.reason}`);
              continue;
            }
          }
          const attachment = await withTimeout(
            attachmentsApi.importFromFile({
              file: tempPath,
              libraryID,
              parentItemID: item.id,
              title: "Full Text PDF",
              contentType: "application/pdf",
              fileBaseName,
            }),
            PDF_IMPORT_FILE_TIMEOUT_MS,
            null,
          );
          if (attachment) {
            return {
              attached: true,
              attachmentId: attachment.id,
              attachmentKey: attachment.key,
              detail: `PDF attached (${extractHostnameLabel(candidateUrl)})`,
              sourceUrl: candidateUrl,
            };
          }
        }
      } catch (err) {
        logger.debug(`Zotero downloadFile fallback skipped for ${candidateUrl}: ${formatZoteroError(err)}`);
      } finally {
        await io.remove(tempPath, { ignoreAbsent: true }).catch(() => {});
      }
    }
  }

  // Tier 5: Zotero's own built-in PDF finder (serialized, bounded by strict 10s timeout so
  // hidden browser translators / Cloudflare challenges can never hang an import batch).
  try {
    const canFind = (
      Zotero.Attachments as unknown as { canFindPDFForItem?: (target: Zotero.Item) => boolean }
    ).canFindPDFForItem;
    const allowed = typeof canFind === "function" ? canFind.call(Zotero.Attachments, item) : true;
    const findFn = attachmentsApi.addAvailableFile ?? attachmentsApi.addAvailablePDF;
    if (allowed && typeof findFn === "function") {
      const nativeAtt = await withTimeout(
        Promise.resolve(findFn.call(Zotero.Attachments, item)),
        NATIVE_PDF_FINDER_TIMEOUT_MS,
        false as Zotero.Item | false,
      );
      if (nativeAtt && typeof nativeAtt === "object") {
        // Verify that Zotero Finder did not attach presentation slides or a poster
        if (io && typeof io.read === "function") {
          try {
            const attPath = await (
              nativeAtt as Zotero.Item & { getFilePathAsync?: () => Promise<string | false> }
            ).getFilePathAsync?.();
            if (typeof attPath === "string" && attPath) {
              const bytes = await io.read(attPath);
              const verdict = inspectDownloadedPdfIsPaper(bytes, { expectedTitle: spec.title });
              if (!verdict.isPaper) {
                logger.debug(`Removed non-paper PDF attached by Zotero Finder: ${verdict.reason}`);
                await eraseZoteroItemsPermanently([nativeAtt.id]);
                return {
                  attached: false,
                  detail: verdict.reason || "Skipped non-paper PDF (slides/poster)",
                };
              }
            }
          } catch {
            // Non-fatal verification fallback
          }
        }
        return {
          attached: true,
          attachmentId: nativeAtt.id,
          attachmentKey: nativeAtt.key,
          detail: "PDF attached via Zotero Finder",
        };
      }
    }
  } catch (err) {
    logger.debug(`Zotero native addAvailableFile fallback skipped for "${spec.title}": ${formatZoteroError(err)}`);
  }

  return {
    attached: false,
    detail: "No open-access PDF found (metadata saved; right-click → Find Available PDF in Zotero)",
  };
}

/**
 * Queries Crossref (free, zero account needed) to repair missing DOI, abstract, venue,
 * publication year, volume, issue, or pages (`FR-7.2`).
 */
export async function lookupExternalMetadataRepair(input: {
  doi?: string;
  title?: string;
  firstAuthorLastName?: string;
}): Promise<ExternalMetadataCandidate | null> {
  const mergedFields: Record<string, string> = {};
  const sources: string[] = [];
  const pdfUrls: string[] = [];

  const cleanDoi = input.doi ? normalizeDoi(input.doi) : "";

  // 1. Crossref lookup by DOI or bibliographic title
  try {
    const crUrl = cleanDoi
      ? `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`
      : input.title
        ? `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(
            `${input.title} ${input.firstAuthorLastName ?? ""}`.trim(),
          )}&rows=1`
        : "";
    if (crUrl) {
      const json = (await fetchJsonViaZoteroHttp(crUrl)) as {
        message?: {
          items?: Array<Record<string, unknown>>;
        } & Record<string, unknown>;
      } | null;
      const work = cleanDoi ? json?.message : json?.message?.items?.[0];
      if (work && typeof work === "object") {
        // Verify title similarity when searching by title so we never corrupt wrong item
        const crTitle = Array.isArray(work.title) ? String(work.title[0] ?? "") : "";
        const titleMatches =
          Boolean(cleanDoi) ||
          (input.title &&
            crTitle &&
            crTitle.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 28) ===
              input.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 28));

        if (titleMatches) {
          sources.push("Crossref");
          if (typeof work.DOI === "string" && work.DOI.trim()) {
            mergedFields.DOI = normalizeDoi(work.DOI);
          }
          const container = Array.isArray(work["container-title"])
            ? String(work["container-title"][0] ?? "").trim()
            : "";
          if (container) mergedFields.publicationTitle = normalizeVenueName(container);
          if (typeof work.volume === "string" && work.volume.trim()) {
            mergedFields.volume = work.volume.trim();
          }
          if (typeof work.issue === "string" && work.issue.trim()) {
            mergedFields.issue = work.issue.trim();
          }
          if (typeof work.page === "string" && work.page.trim()) {
            mergedFields.pages = work.page.trim();
          }
          if (typeof work.publisher === "string" && work.publisher.trim()) {
            mergedFields.publisher = work.publisher.trim();
          }
          const issued = work.issued as { "date-parts"?: number[][] } | undefined;
          const dateParts = issued?.["date-parts"]?.[0];
          if (Array.isArray(dateParts) && dateParts[0]) {
            mergedFields.date = dateParts.join("-");
          }
          if (typeof work.abstract === "string" && work.abstract.trim()) {
            mergedFields.abstractNote = work.abstract.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
          }
          if (Array.isArray(work.link)) {
            for (const link of work.link) {
              if (!link || typeof link !== "object") continue;
              const rec = link as { URL?: string; "content-type"?: string };
              const ctype = String(rec["content-type"] ?? "").toLowerCase();
              const linkUrl = typeof rec.URL === "string" ? rec.URL.trim() : "";
              if (
                linkUrl &&
                isSafeHttpUrl(linkUrl) &&
                !isLikelyNonPaperPdfUrl(linkUrl, input.title) &&
                (ctype.includes("pdf") || /\.pdf(?:[?#]|$)/i.test(linkUrl))
              ) {
                pdfUrls.push(linkUrl);
              }
            }
          }
        }
      }
    }
  } catch (err) {
    logger.debug(`Crossref metadata lookup skipped: ${String(err)}`);
  }

  if (Object.keys(mergedFields).length === 0 && pdfUrls.length === 0) {
    return null;
  }

  return {
    source: Array.from(new Set(sources)).join(" + ") || "External lookup",
    fields: mergedFields,
    ...(pdfUrls.length > 0 ? { pdfUrls: Array.from(new Set(pdfUrls)) } : {}),
  };
}

function getAllLibraryCollections(libraryIDOverride?: number): Array<{
  id: number;
  key: string;
  name: string;
  parentKey?: string;
}> {
  if (typeof Zotero === "undefined") return [];
  const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
  const out: Array<{ id: number; key: string; name: string; parentKey?: string }> = [];
  try {
    const cols = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
    for (const c of cols) {
      if (c && !c.deleted) {
        const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
        out.push({
          id: c.id,
          key: c.key,
          name: c.name,
          parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
        });
      }
    }
  } catch {
    // Non-fatal
  }
  return out;
}

function resolveCollectionActionArg(libraryID: number, collectionKey: string): number | string {
  try {
    const col = Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey);
    if (col && typeof col === "object" && typeof col.id === "number" && col.id > 0) {
      return col.id;
    }
  } catch {
    // Fall back to string key
  }
  return collectionKey;
}

/**
 * Ensures every missing segment in a hierarchical collection target exists in Zotero with its
 * exact `parentID` (parent → child → leaf), preventing flat `"Parent / Child"` top-level duplicates.
 */
async function ensureCollectionChainInsideTx(params: {
  libraryID: number;
  target: {
    key?: string;
    name: string;
    parentKey?: string;
    createChain?: string[];
    isNew?: boolean;
  };
  existingCols: Array<{ id: number; key: string; name: string; parentKey?: string }>;
  existingColByKey: Map<string, { id: number; key: string; name: string; parentKey?: string }>;
  newlyCreatedByComposite: Map<string, { id: number; key: string }>;
  createdCollectionIds: number[];
  createdCollectionKeys: string[];
}): Promise<string> {
  const {
    libraryID,
    target,
    existingCols,
    existingColByKey,
    newlyCreatedByComposite,
    createdCollectionIds,
    createdCollectionKeys,
  } = params;

  if (!target.isNew && target.key) {
    return target.key;
  }

  let segments: string[] = [];
  if (target.createChain && target.createChain.length > 0) {
    segments = target.createChain.map((s) => s.trim()).filter(Boolean);
  } else if (target.name.trim()) {
    const split = splitCollectionPathSegments(target.name.trim());
    segments = split.length > 0 ? split : [target.name.trim()];
  }
  if (segments.length === 0) return "";

  let currentParentKey = target.parentKey?.trim() || "";
  let resolvedLeafKey = "";

  for (const rawSeg of segments) {
    const segName = rawSeg.slice(0, 80);
    const lower = segName.toLowerCase();
    const composite = `${currentParentKey}::${lower}`;

    const matchedExisting = existingCols.find(
      (ec) => ec.name.toLowerCase() === lower && (ec.parentKey ?? "") === currentParentKey,
    );
    if (matchedExisting) {
      resolvedLeafKey = matchedExisting.key;
      currentParentKey = matchedExisting.key;
      continue;
    }

    const alreadyCreated = newlyCreatedByComposite.get(composite);
    if (alreadyCreated) {
      resolvedLeafKey = alreadyCreated.key;
      currentParentKey = alreadyCreated.key;
      continue;
    }

    if (typeof Zotero.Collection !== "function") {
      return "";
    }

    const parentColObj = currentParentKey ? existingColByKey.get(currentParentKey) : undefined;
    const col = new Zotero.Collection({
      libraryID,
      name: segName,
      ...(parentColObj ? { parentID: parentColObj.id } : {}),
    } as never);
    col.name = segName;
    if (parentColObj) {
      (col as unknown as { parentID?: number | false }).parentID = parentColObj.id;
    }
    await saveItemInsideTx(col as unknown as Zotero.Item);

    const record = {
      id: col.id,
      key: col.key,
      name: segName,
      parentKey: currentParentKey || undefined,
    };
    newlyCreatedByComposite.set(composite, { id: col.id, key: col.key });
    existingCols.push(record);
    existingColByKey.set(col.key, record);
    createdCollectionIds.push(col.id);
    createdCollectionKeys.push(col.key);

    resolvedLeafKey = col.key;
    currentParentKey = col.key;
  }

  return resolvedLeafKey;
}

function getVenueFieldForItem(item: Zotero.Item): string {
  return getVenueFieldForItemType(item.itemType);
}

interface ZoteroItemFieldsApi {
  getID?: (field: string | number) => number | false;
  getName?: (fieldID: number) => string | false;
  isValidForType?: (field: string | number, itemTypeID: number) => boolean;
  getFieldIDFromTypeAndBase?: (itemTypeID: number, baseField: string | number) => number | false;
  getItemTypeFields?: (itemTypeID: number) => number[];
}

interface ZoteroItemTypesApi {
  getID?: (typeName: string) => number | false;
  getName?: (typeID: number) => string | false;
  getTypes?: () => Array<{ id: number; name: string }>;
}

interface ZoteroCreatorTypesApi {
  getName?: (creatorTypeID: number) => string | false;
}

const NON_REGULAR_ITEM_TYPES = new Set(["attachment", "note", "annotation"]);

function resolveValidRegularItemType(rawType: string): { id?: number; name: string } | null {
  const trimmed = rawType.trim();
  if (!trimmed || NON_REGULAR_ITEM_TYPES.has(trimmed.toLowerCase())) {
    return null;
  }
  const typesApi = (Zotero as unknown as { ItemTypes?: ZoteroItemTypesApi }).ItemTypes;
  if (!typesApi || typeof typesApi.getID !== "function") {
    return { name: trimmed };
  }
  try {
    const directId = typesApi.getID(trimmed);
    if (typeof directId === "number" && directId > 0) {
      const canonical = String(typesApi.getName?.(directId) || trimmed);
      return NON_REGULAR_ITEM_TYPES.has(canonical.toLowerCase())
        ? null
        : { id: directId, name: canonical };
    }
    const allTypes = typesApi.getTypes?.() ?? [];
    const matched = allTypes.find(
      (t) =>
        t &&
        typeof t.name === "string" &&
        t.name.toLowerCase() === trimmed.toLowerCase() &&
        !NON_REGULAR_ITEM_TYPES.has(t.name.toLowerCase()),
    );
    if (matched) {
      return { id: matched.id, name: matched.name };
    }
    return null;
  } catch {
    return null;
  }
}

function resolveZoteroFieldForItemType(itemType: string | undefined, rawField: string): string | null {
  const normalized = normalizeMetadataFieldKey(rawField, itemType);
  if (!normalized || normalized === "creators" || normalized === "itemType") {
    return null;
  }
  const fieldsApi = (Zotero as unknown as { ItemFields?: ZoteroItemFieldsApi }).ItemFields;
  const typesApi = (Zotero as unknown as { ItemTypes?: ZoteroItemTypesApi }).ItemTypes;
  if (
    !itemType ||
    !fieldsApi ||
    !typesApi ||
    typeof fieldsApi.getID !== "function" ||
    typeof fieldsApi.isValidForType !== "function" ||
    typeof typesApi.getID !== "function"
  ) {
    return normalized;
  }
  try {
    const itemTypeID = typesApi.getID(itemType);
    if (typeof itemTypeID !== "number" || itemTypeID <= 0) {
      return normalized;
    }
    const fieldID = fieldsApi.getID(normalized);
    if (typeof fieldID !== "number" || fieldID <= 0) {
      return null;
    }
    if (fieldsApi.isValidForType(fieldID, itemTypeID)) {
      return String(fieldsApi.getName?.(fieldID) || normalized);
    }
    if (typeof fieldsApi.getFieldIDFromTypeAndBase === "function") {
      const mappedID = fieldsApi.getFieldIDFromTypeAndBase(itemTypeID, fieldID);
      if (typeof mappedID === "number" && mappedID > 0 && fieldsApi.isValidForType(mappedID, itemTypeID)) {
        return String(fieldsApi.getName?.(mappedID) || normalized);
      }
    }
    return null;
  } catch {
    return normalized;
  }
}

function serializeItemCreators(item: Zotero.Item): SerializedCreator[] {
  try {
    const creatorTypesApi = (Zotero as unknown as { CreatorTypes?: ZoteroCreatorTypesApi })
      .CreatorTypes;
    return (item.getCreators?.() ?? []).map((raw) => {
      const c = raw as {
        firstName?: string;
        lastName?: string;
        name?: string;
        fieldMode?: number;
        creatorType?: string;
        creatorTypeID?: number;
      };
      const resolvedType =
        (typeof c.creatorTypeID === "number" && creatorTypesApi?.getName?.(c.creatorTypeID)) ||
        c.creatorType ||
        "author";
      return {
        ...(c.firstName !== undefined ? { firstName: String(c.firstName) } : {}),
        ...(c.lastName !== undefined ? { lastName: String(c.lastName) } : {}),
        ...(c.name !== undefined ? { name: String(c.name) } : {}),
        ...(typeof c.fieldMode === "number" ? { fieldMode: c.fieldMode } : {}),
        creatorType: String(resolvedType),
      };
    });
  } catch {
    return [];
  }
}

function parseRequestedAuthors(raw: unknown): SerializedCreator[] | null {
  const names: string[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === "string" && entry.trim()) {
        names.push(entry.trim());
      } else if (entry && typeof entry === "object") {
        const obj = entry as { firstName?: unknown; lastName?: unknown; name?: unknown };
        const full =
          typeof obj.name === "string" && obj.name.trim()
            ? obj.name.trim()
            : [obj.firstName, obj.lastName]
                .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
                .join(" ")
                .trim();
        if (full) names.push(full);
      }
    }
  } else if (typeof raw === "string" && raw.trim()) {
    const parts = raw.includes(";")
      ? raw.split(";")
      : raw.includes("\n")
        ? raw.split("\n")
        : raw.split(/\s+and\s+/i);
    for (const part of parts) {
      if (part.trim()) names.push(part.trim());
    }
  }
  const parsed = names
    .map((n) => parseCreatorName(n))
    .filter((c): c is SerializedCreator => Boolean(c));
  return parsed.length > 0 ? parsed : null;
}

function readItemEditableFields(item: Zotero.Item, fieldNames: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of fieldNames) {
    try {
      result[field] = String(item.getField?.(field) ?? "").trim();
    } catch {
      result[field] = "";
    }
  }
  return result;
}

function captureAllPopulatedItemFields(item: Zotero.Item): Record<string, string> {
  const snapshot: Record<string, string> = {};
  try {
    const fieldsApi = (Zotero as unknown as { ItemFields?: ZoteroItemFieldsApi }).ItemFields;
    const typesApi = (Zotero as unknown as { ItemTypes?: ZoteroItemTypesApi }).ItemTypes;
    const typeId = item.itemType ? typesApi?.getID?.(item.itemType) : false;
    const fieldIds =
      typeof typeId === "number" && typeId > 0 ? (fieldsApi?.getItemTypeFields?.(typeId) ?? []) : [];
    const fieldNames =
      fieldIds.length > 0
        ? fieldIds
            .map((id) => fieldsApi?.getName?.(id))
            .filter((n): n is string => typeof n === "string" && Boolean(n))
        : Object.keys(METADATA_FIELD_LABELS).filter((k) => k !== "itemType" && k !== "creators");
    for (const field of fieldNames) {
      try {
        const val = String(item.getField?.(field) ?? "");
        if (val) snapshot[field] = val;
      } catch {
        // Skip unsupported field
      }
    }
  } catch {
    // Non-fatal
  }
  return snapshot;
}

function toZoteroCreatorsPayload(
  creators: SerializedCreator[],
): Parameters<Zotero.Item["setCreators"]>[0] {
  return creators.map((c) => {
    const creatorType = (c.creatorType || "author") as "author";
    if (c.fieldMode === 1) {
      return {
        creatorType,
        lastName: c.lastName ?? c.name ?? "",
        fieldMode: 1,
      };
    }
    return {
      creatorType,
      firstName: c.firstName ?? "",
      lastName: c.lastName ?? c.name ?? "",
      fieldMode: 0,
    };
  });
}

function isItemReadOnly(item: Zotero.Item): boolean {
  try {
    return typeof item.isEditable === "function" && !item.isEditable();
  } catch {
    return false;
  }
}

async function runAtomicZoteroTransaction(fn: () => Promise<void>): Promise<void> {
  const dbApi = Zotero.DB as unknown as {
    executeTransaction?: (cb: () => Promise<void>) => Promise<void>;
  };
  const runOnce = async () => {
    if (typeof dbApi?.executeTransaction === "function") {
      await dbApi.executeTransaction(fn);
    } else {
      await fn();
    }
  };
  const backoffs = [350, 800];
  for (let attempt = 0; ; attempt += 1) {
    try {
      await runOnce();
      return;
    } catch (err) {
      if (attempt < backoffs.length && isTransientSqliteError(err)) {
        logger.debug(
          `Transient Zotero SQLite error on transaction attempt ${attempt + 1}; retrying in ${backoffs[attempt]}ms: ${formatZoteroError(err)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, backoffs[attempt]));
        continue;
      }
      throw err;
    }
  }
}

async function saveItemInsideTx(item: Zotero.Item): Promise<void> {
  const dbApi = Zotero.DB as unknown as { executeTransaction?: unknown };
  const saveable = item as Zotero.Item & { save?: () => Promise<number> };
  if (typeof dbApi?.executeTransaction === "function" && typeof saveable.save === "function") {
    await saveable.save();
  } else {
    await item.saveTx();
  }
}

function sanitizeAttachmentFilename(raw: string, fallback = "prism-output.bin"): string {
  const leaf = raw.trim().split(/[\\/]/).pop() ?? "";
  const cleaned = Array.from(leaf)
    .map((ch) => (ch.charCodeAt(0) <= 0x1f ? "_" : ch))
    .join("")
    .replace(/[<>:"|?*]+/g, "_")
    .replace(/^\.+/, "")
    .trim();
  return cleaned || fallback;
}

async function markImportedAttachmentDirtyForSync(att: Zotero.Item): Promise<void> {
  if (typeof Zotero === "undefined") return;
  try {
    const mutableAtt = att as Zotero.Item & {
      attachmentSyncState?: number | string;
      _attachmentSyncState?: number;
      updateSynced?: (synced: boolean, skipDB?: boolean) => Promise<void>;
    };
    const storageLocal = (
      Zotero as unknown as {
        Sync?: {
          Storage?: {
            Local?: {
              SYNC_STATE_TO_UPLOAD?: number;
              updateSyncStates?: (
                items: Zotero.Item[],
                syncState: number | string,
              ) => Promise<void>;
            };
          };
        };
      }
    ).Sync?.Storage?.Local;
    const uploadState = storageLocal?.SYNC_STATE_TO_UPLOAD ?? 0;

    try {
      mutableAtt.attachmentSyncState = "to_upload";
    } catch {
      try {
        mutableAtt.attachmentSyncState = uploadState;
      } catch {
        // Read-only in minimal shims
      }
    }
    await att.saveTx({ skipDateModifiedUpdate: false });

    // Explicitly invoke Zotero's 2-argument `updateSyncStates(items, syncState)` (storageLocal.js)
    if (typeof storageLocal?.updateSyncStates === "function") {
      await storageLocal.updateSyncStates([att], uploadState);
    } else {
      const zDb = (
        Zotero as unknown as {
          DB?: { queryAsync?: (sql: string, params?: unknown) => Promise<unknown> };
        }
      ).DB;
      if (typeof zDb?.queryAsync === "function") {
        await zDb.queryAsync("UPDATE itemAttachments SET syncState=? WHERE itemID=?", [
          uploadState,
          att.id,
        ]);
      }
      mutableAtt._attachmentSyncState = uploadState;
    }

    if (typeof mutableAtt.updateSynced === "function") {
      await mutableAtt.updateSynced(false).catch(() => {});
    }
  } catch (err) {
    logger.debug(`Non-fatal attachment sync-state refresh warning: ${formatZoteroError(err)}`);
  }
}

class LibraryMutationManager {
  private readonly proposals = new Map<string, ApprovalProposal>();
  private readonly inFlightProposalIds = new Set<string>();
  private readonly pendingAttachFileData = new Map<
    string,
    { bytes: Uint8Array; filename: string; mimeType: string; storeKey?: string; scope?: ChatScope }
  >();

  public getProposal(id: string): ApprovalProposal | undefined {
    return this.proposals.get(id);
  }

  public getLatestProposal(id: string): ApprovalProposal | undefined {
    return this.proposals.get(id) ?? annotationManager.getProposal(id);
  }

  public isProposalInFlight(id: string): boolean {
    return this.inFlightProposalIds.has(id);
  }

  /**
   * Lists existing library tags & collections (with full hierarchical paths) so the agent can
   * auto-tag papers using the user's taxonomy and assign existing collections accurately (`FR-7.2`).
   */
  public async getLibraryTaxonomy(libraryIDOverride?: number): Promise<{
    collections: Array<{
      key: string;
      name: string;
      path: string;
      parentKey?: string;
      itemCount: number;
      totalItemCount?: number;
    }>;
    tags: Array<{ name: string; count: number }>;
  }> {
    if (typeof Zotero === "undefined") {
      return { collections: [], tags: [] };
    }
    const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
    const rawCollections: Array<{ key: string; name: string; parentKey?: string; itemCount: number }> = [];
    const itemIdsByColKey = new Map<string, number[]>();
    try {
      const cols = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
      for (const col of cols) {
        if (!col || col.deleted) continue;
        const parentCol = col.parentID ? Zotero.Collections.get(col.parentID) : false;
        const children = (col.getChildItems?.(false) ?? []).filter(
          (it) => it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it),
        );
        itemIdsByColKey.set(
          col.key,
          children.map((it) => it.id),
        );
        rawCollections.push({
          key: col.key,
          name: col.name,
          parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
          itemCount: children.length,
        });
      }
    } catch {
      // Non-fatal
    }
    const built = buildCollectionPaths(rawCollections);
    const collections = built.map((c) => {
      const descendants = getDescendantCollectionKeys(c.key, built);
      let totalItemCount: number | undefined;
      if (descendants.length > 1) {
        const seenIds = new Set<number>();
        for (const k of descendants) {
          for (const id of itemIdsByColKey.get(k) ?? []) {
            seenIds.add(id);
          }
        }
        totalItemCount = seenIds.size;
      }
      return {
        key: c.key,
        name: c.name,
        path: c.path,
        ...(c.parentKey ? { parentKey: c.parentKey } : {}),
        itemCount: c.itemCount ?? 0,
        ...(totalItemCount !== undefined ? { totalItemCount } : {}),
      };
    });

    const tagCounts = new Map<string, number>();
    let usedSqlTags = false;
    try {
      const dbApi = (
        Zotero as unknown as {
          DB?: {
            queryAsync?: (
              sql: string,
              params?: unknown[],
            ) => Promise<Array<{ name?: string; cnt?: number }>>;
          };
        }
      ).DB;
      if (typeof dbApi?.queryAsync === "function") {
        const rows = await dbApi.queryAsync(
          `SELECT T.name AS name, COUNT(DISTINCT IT.itemID) AS cnt
           FROM tags T
           JOIN itemTags IT ON IT.tagID = T.tagID
           JOIN items I ON I.itemID = IT.itemID
           LEFT JOIN deletedItems D ON D.itemID = I.itemID
           JOIN itemTypes ITY ON ITY.itemTypeID = I.itemTypeID
           WHERE I.libraryID = ?
             AND D.itemID IS NULL
             AND ITY.typeName NOT IN ('attachment', 'note', 'annotation')
             AND T.name NOT LIKE '\\_ai\\_%' ESCAPE '\\'
           GROUP BY T.tagID
           ORDER BY cnt DESC, T.name ASC
           LIMIT 120`,
          [libraryID],
        );
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const name = String(row?.name ?? "");
            const cnt = Number(row?.cnt ?? 0);
            if (name && !name.startsWith("_ai_") && cnt > 0) {
              tagCounts.set(name, cnt);
            }
          }
          usedSqlTags = true;
        }
      }
    } catch {
      usedSqlTags = false;
    }

    if (!usedSqlTags) {
      try {
        const itemsApi = Zotero.Items as unknown as {
          getAll?: (
            libId: number,
            onlyTopLevel?: boolean,
            includeDeleted?: boolean,
            asIDs?: boolean,
          ) => Promise<Zotero.Item[]>;
        };
        const allTop =
          typeof itemsApi.getAll === "function"
            ? await itemsApi.getAll(libraryID, true, false, false)
            : [];
        let scanned = 0;
        for (const it of allTop) {
          if (!it || it.deleted || !it.isRegularItem?.() || isInternalItem(it)) continue;
          for (const t of it.getTags?.() ?? []) {
            if (!t.tag || t.tag.startsWith("_ai_")) continue;
            tagCounts.set(t.tag, (tagCounts.get(t.tag) ?? 0) + 1);
          }
          scanned += 1;
          if (scanned % 150 === 0) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const tags = Array.from(tagCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 120);

    return { collections, tags };
  }

  /**
   * Audits papers for missing DOIs, abstracts, dates, or inconsistent venue formatting,
   * optionally querying Crossref for repair suggestions (`FR-7.2`).
   */
  public async inspectMetadataIssues(input: {
    itemKeys?: string[];
    collectionKey?: string;
    lookupExternal?: boolean;
    limit?: number;
    libraryID?: number;
    excludeItemPredicate?: (item: Zotero.Item) => boolean;
  }): Promise<
    Array<{
      itemKey: string;
      itemType: string;
      title: string;
      issues: string[];
      current: Record<string, string>;
      suggested?: { source: string; fields: Record<string, string> };
    }>
  > {
    if (typeof Zotero === "undefined") return [];
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const limit = Math.min(20, Math.max(1, input.limit ?? 10));
    const items: Zotero.Item[] = [];

    if (input.itemKeys && input.itemKeys.length > 0) {
      for (const key of input.itemKeys.slice(0, limit)) {
        const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
        if (
          it &&
          !it.deleted &&
          it.isRegularItem?.() &&
          !isInternalItem(it) &&
          !input.excludeItemPredicate?.(it)
        ) {
          items.push(it);
        }
      }
    } else if (input.collectionKey) {
      const allCols = getAllLibraryCollections(libraryID);
      let resolvedColKey = input.collectionKey.trim();
      let col = Zotero.Collections.getByLibraryAndKey(libraryID, resolvedColKey);
      if (!col || typeof col !== "object") {
        const { matched } = resolveCollectionReferences([resolvedColKey], allCols);
        if (matched[0]?.key) {
          resolvedColKey = matched[0].key;
          col = Zotero.Collections.getByLibraryAndKey(libraryID, resolvedColKey);
        }
      }
      if (col && typeof col === "object") {
        const descendantKeys = getDescendantCollectionKeys(col.key, allCols);
        const seenItemKeys = new Set<string>();
        for (const ck of descendantKeys) {
          const targetCol = Zotero.Collections.getByLibraryAndKey(libraryID, ck);
          if (!targetCol || typeof targetCol !== "object") continue;
          for (const it of targetCol.getChildItems?.(false) ?? []) {
            if (
              it &&
              !it.deleted &&
              it.isRegularItem?.() &&
              !isInternalItem(it) &&
              !seenItemKeys.has(it.key) &&
              !input.excludeItemPredicate?.(it)
            ) {
              seenItemKeys.add(it.key);
              items.push(it);
              if (items.length >= limit * 2) break;
            }
          }
          if (items.length >= limit * 2) break;
        }
      }
    }

    const report = [];

    for (const item of items.slice(0, limit)) {
      const venueField = getVenueFieldForItem(item);
      const supportsDoi = resolveZoteroFieldForItemType(item.itemType, "DOI") !== null;
      const fieldsToAudit = Array.from(
        new Set([
          "title",
          "date",
          venueField,
          ...(supportsDoi ? ["DOI"] : []),
          "abstractNote",
          "volume",
          "issue",
          "pages",
        ].filter((f) => resolveZoteroFieldForItemType(item.itemType, f) !== null)),
      );
      const current = readItemEditableFields(item, fieldsToAudit);
      const issues: string[] = [];
      if (supportsDoi && !current.DOI) issues.push("Missing DOI");
      if (!current.abstractNote) issues.push("Missing abstract");
      if (!current.date) issues.push("Missing publication date");
      const currentVenue = current[venueField] ?? "";
      if (!currentVenue) {
        issues.push(`Missing venue / ${venueField}`);
      } else {
        const normalizedVenue = normalizeVenueName(currentVenue);
        if (normalizedVenue !== currentVenue) {
          issues.push(`Inconsistent venue formatting ("${currentVenue}" → "${normalizedVenue}")`);
        }
      }

      let suggested: { source: string; fields: Record<string, string> } | undefined;
      if (input.lookupExternal && issues.length > 0) {
        const creators = item.getCreators?.() ?? [];
        const ext = await lookupExternalMetadataRepair({
          doi: current.DOI || undefined,
          title: current.title || undefined,
          firstAuthorLastName: creators[0]?.lastName || undefined,
        });
        if (ext) {
          const mappedFields: Record<string, string> = {};
          for (const [k, v] of Object.entries(ext.fields)) {
            const targetKey = resolveZoteroFieldForItemType(item.itemType, k);
            if (targetKey && v) {
              mappedFields[targetKey] = v;
            }
          }
          if (Object.keys(mappedFields).length > 0) {
            suggested = { source: ext.source, fields: mappedFields };
          }
        }
      }

      report.push({
        itemKey: item.key,
        itemType: String(item.itemType ?? "journalArticle"),
        title: current.title || "Untitled",
        issues,
        current,
        suggested,
      });
    }

    return report;
  }

  /**
   * Phase 1 (`propose()`): `update_metadata` (`FR-7.1` & `FR-7.2`).
   */
  public async proposeUpdateMetadata(input: {
    summary?: string;
    libraryID?: number;
    updates: Array<{
      itemKey: string;
      fields?: Record<string, unknown>;
      authors?: string[];
      itemType?: string;
      autoLookupExternal?: boolean;
      overwriteExisting?: boolean;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; skippedUnsupportedFields?: string[]; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const diffs: ProposedMetadataDiff[] = [];
    const skippedUnsupported: string[] = [];
    let readOnlyCount = 0;
    let missingCount = 0;

    for (const spec of input.updates.slice(0, 50)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) {
        missingCount += 1;
        continue;
      }
      if (isItemReadOnly(item)) {
        readOnlyCount += 1;
        continue;
      }

      const paperTitle = String(item.getField?.("title") ?? "Untitled").trim();
      const currentItemType = String(item.itemType ?? "journalArticle");
      const rawRequestedType =
        (typeof spec.itemType === "string" && spec.itemType.trim()) ||
        (spec.fields && typeof spec.fields.itemType === "string" && spec.fields.itemType.trim()) ||
        (spec.fields && typeof spec.fields.item_type === "string" && spec.fields.item_type.trim()) ||
        "";

      let proposedItemType: string | undefined;
      if (rawRequestedType) {
        const resolvedType = resolveValidRegularItemType(rawRequestedType);
        if (!resolvedType) {
          skippedUnsupported.push(`itemType="${rawRequestedType}"`);
        } else if (resolvedType.name.toLowerCase() !== currentItemType.toLowerCase()) {
          proposedItemType = resolvedType.name;
        }
      }

      const effectiveItemType = proposedItemType ?? currentItemType;
      const venueField = getVenueFieldForItemType(effectiveItemType);
      const externalProposed: Record<string, string> = {};
      const explicitProposed: Record<string, string> = {};
      const sources: string[] = [];

      if (spec.autoLookupExternal) {
        const creators = item.getCreators?.() ?? [];
        const existingDoi = (() => {
          try {
            return String(item.getField?.("DOI") ?? "").trim();
          } catch {
            return "";
          }
        })();
        const ext = await lookupExternalMetadataRepair({
          doi: existingDoi || undefined,
          title: paperTitle,
          firstAuthorLastName: creators[0]?.lastName || undefined,
        });
        if (ext) {
          for (const [k, v] of Object.entries(ext.fields)) {
            const targetKey = resolveZoteroFieldForItemType(effectiveItemType, k);
            if (targetKey && v) {
              externalProposed[targetKey] = v;
            }
          }
          sources.push(ext.source);
        }
        // Also normalize existing venue even if external lookup found nothing new
        let existingVenue = "";
        try {
          existingVenue = String(item.getField?.(venueField) ?? "").trim();
        } catch {
          // Non-fatal: venueField may not apply to this itemType
        }
        if (existingVenue && !externalProposed[venueField]) {
          const norm = normalizeVenueName(existingVenue);
          if (norm !== existingVenue) {
            externalProposed[venueField] = norm;
            sources.push("Normalized");
          }
        }
      }

      let rawAuthorsInput: unknown = spec.authors;
      if (spec.fields && typeof spec.fields === "object") {
        for (const [rawKey, rawVal] of Object.entries(spec.fields)) {
          const canonicalAlias = normalizeMetadataFieldKey(rawKey, effectiveItemType);
          if (canonicalAlias === "itemType") continue;
          if (canonicalAlias === "creators") {
            if (rawAuthorsInput === undefined) {
              rawAuthorsInput = rawVal;
            }
            continue;
          }
          const coerced = coerceMetadataFieldValue(rawVal);
          if (coerced === null) continue;
          const targetKey = resolveZoteroFieldForItemType(effectiveItemType, rawKey);
          if (!targetKey) {
            skippedUnsupported.push(`${rawKey} (${effectiveItemType})`);
            continue;
          }
          explicitProposed[targetKey] = coerced;
        }
        if (sources.length === 0) sources.push("Proposed");
      }

      const changesByField = new Map<string, MetadataFieldChange>();

      if (proposedItemType) {
        changesByField.set("itemType", {
          field: "itemType",
          label: METADATA_FIELD_LABELS.itemType ?? "Item Type",
          before: currentItemType,
          after: proposedItemType,
        });
      }

      const extKeys = Object.keys(externalProposed);
      if (extKeys.length > 0) {
        const currentExtFields = readItemEditableFields(item, extKeys);
        const extChanges = diffMetadataFields(currentExtFields, externalProposed, {
          overwriteExisting: Boolean(spec.overwriteExisting),
        });
        for (const ch of extChanges) {
          changesByField.set(ch.field, ch);
        }
      }

      const explicitKeys = Object.keys(explicitProposed);
      if (explicitKeys.length > 0) {
        const currentExplicitFields = readItemEditableFields(item, explicitKeys);
        const explicitChanges = diffMetadataFields(currentExplicitFields, explicitProposed, {
          overwriteExisting: spec.overwriteExisting ?? true,
        });
        for (const ch of explicitChanges) {
          changesByField.set(ch.field, ch);
        }
      }

      let proposedCreators: SerializedCreator[] | undefined;
      if (rawAuthorsInput !== undefined) {
        const parsedCreators = parseRequestedAuthors(rawAuthorsInput);
        if (parsedCreators && parsedCreators.length > 0) {
          const currentCreators = serializeItemCreators(item);
          const beforeDisplay = formatCreatorsDisplay(currentCreators);
          const afterDisplay = formatCreatorsDisplay(parsedCreators);
          const allowOverwriteAuthors = spec.overwriteExisting ?? true;
          if (afterDisplay && beforeDisplay !== afterDisplay && (!beforeDisplay || allowOverwriteAuthors)) {
            proposedCreators = parsedCreators;
            changesByField.set("creators", {
              field: "creators",
              label: METADATA_FIELD_LABELS.creators ?? "Authors",
              before: beforeDisplay,
              after: afterDisplay,
            });
            if (sources.length === 0) sources.push("Proposed");
          }
        }
      }

      const changes = Array.from(changesByField.values());
      if (changes.length === 0) continue;

      diffs.push({
        id: `meta-${createUuid().slice(0, 10)}`,
        itemKey: item.key,
        paperTitle,
        source: sources.join(" · ") || undefined,
        changes,
        ...(proposedItemType ? { proposedItemType } : {}),
        ...(proposedCreators ? { proposedCreators } : {}),
        selected: true,
      });
    }

    if (diffs.length === 0) {
      if (readOnlyCount > 0) {
        return { error: "This Zotero library or item is read-only and cannot be modified." };
      }
      if (skippedUnsupported.length > 0) {
        return {
          error: `Requested metadata field(s) are not valid for the target Zotero item type: ${Array.from(new Set(skippedUnsupported)).join(", ")}.`,
        };
      }
      if (missingCount > 0 && missingCount === input.updates.slice(0, 25).length) {
        return { error: "Target Zotero item(s) could not be found in the active library." };
      }
      return { error: "No metadata differences were found to apply." };
    }

    const totalFields = diffs.reduce((acc, d) => acc + d.changes.length, 0);
    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "update_metadata",
      title: `Update Metadata (${diffs.length} ${diffs.length === 1 ? "item" : "items"}, ${totalFields} ${totalFields === 1 ? "field" : "fields"})`,
      summary:
        input.summary?.trim() ||
        `Review and apply ${totalFields} metadata update${totalFields === 1 ? "" : "s"} across ${diffs.length} paper${diffs.length === 1 ? "" : "s"}.`,
      status: "pending",
      libraryID,
      items: [],
      metadataDiffs: diffs,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return {
      proposal,
      ...(skippedUnsupported.length > 0
        ? { skippedUnsupportedFields: Array.from(new Set(skippedUnsupported)) }
        : {}),
    };
  }

  /**
   * Phase 1 (`propose()`): `manage_tags` (`FR-7.1` & `FR-7.2`).
   */
  public async proposeManageTags(input: {
    title?: string;
    summary?: string;
    libraryID?: number;
    changes: Array<{
      itemKey: string;
      addTags?: string[];
      removeTags?: string[];
      controlledTags?: ProposedControlledTagItem[];
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const diffs: ProposedTagDiff[] = [];
    let readOnlyCount = 0;
    let missingCount = 0;
    const maxBatch = 50;

    for (const spec of input.changes.slice(0, maxBatch)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || isInternalItem(item)) {
        missingCount += 1;
        continue;
      }
      if (isItemReadOnly(item)) {
        readOnlyCount += 1;
        continue;
      }
      const existingTags = (item.getTags?.() ?? [])
        .map((t) => t.tag)
        .filter((t) => Boolean(t) && !t.startsWith("_ai_"));
      const existingLower = new Set(existingTags.map((t) => t.toLowerCase()));

      const rawAddTags =
        spec.controlledTags && spec.controlledTags.length > 0
          ? spec.controlledTags.map((ct) => ct.tag)
          : spec.addTags;
      const effective = computeEffectiveTagChanges(existingTags, rawAddTags, spec.removeTags);

      let filteredControlled: ProposedControlledTagItem[] | undefined;
      if (spec.controlledTags && spec.controlledTags.length > 0) {
        const seenLower = new Set<string>();
        filteredControlled = spec.controlledTags.filter((ct) => {
          const low = ct.tag.trim().toLowerCase();
          if (!low || low.startsWith("_ai_") || existingLower.has(low) || seenLower.has(low)) {
            return false;
          }
          seenLower.add(low);
          return true;
        });
      }

      if (
        effective.addTags.length === 0 &&
        effective.removeTags.length === 0 &&
        (!filteredControlled || filteredControlled.length === 0)
      ) {
        continue;
      }

      const diffId = `tag-${createUuid().slice(0, 10)}`;
      const normalizedControlled = filteredControlled?.map((ct, idx) => ({
        ...ct,
        id: ct.id || `${diffId}::ct::${idx}`,
      }));

      diffs.push({
        id: diffId,
        itemKey: item.key,
        paperTitle: String(item.getField?.("title") ?? "Untitled").trim(),
        existingTags,
        addTags:
          normalizedControlled && normalizedControlled.length > 0
            ? normalizedControlled.map((ct) => ct.tag)
            : effective.addTags,
        removeTags: effective.removeTags,
        reason: spec.reason?.trim() || undefined,
        selected:
          normalizedControlled && normalizedControlled.length > 0
            ? normalizedControlled.some((ct) => ct.selected !== false)
            : true,
        ...(normalizedControlled && normalizedControlled.length > 0
          ? { controlledTags: normalizedControlled }
          : {}),
      });
    }

    if (diffs.length === 0) {
      if (readOnlyCount > 0) {
        return { error: "This Zotero library or item is read-only and cannot be modified." };
      }
      if (missingCount > 0 && missingCount === input.changes.slice(0, maxBatch).length) {
        return { error: "Target Zotero item(s) could not be found in the active library." };
      }
      return { error: "All requested tags are already in the desired state." };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "manage_tags",
      title:
        input.title?.trim() ||
        `Update Tags (${diffs.length} ${diffs.length === 1 ? "paper" : "papers"})`,
      summary:
        input.summary?.trim() ||
        `Apply tag additions/removals across ${diffs.length} Zotero item${diffs.length === 1 ? "" : "s"}.`,
      status: "pending",
      libraryID,
      items: [],
      tagDiffs: diffs,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `assign_collections` (`FR-7.1` & `FR-7.2`).
   */
  public async proposeAssignCollections(input: {
    summary?: string;
    libraryID?: number;
    createIfMissing?: boolean;
    assignments: Array<{
      itemKey: string;
      addCollections?: string[];
      removeCollections?: string[];
      createIfMissing?: boolean;
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; unresolvedCollections?: string[]; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const allCols = getAllLibraryCollections(libraryID);
    const diffs: ProposedCollectionDiff[] = [];
    const unresolvedAll = new Set<string>();
    let readOnlyCount = 0;
    let missingCount = 0;

    for (const spec of input.assignments.slice(0, 30)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) {
        missingCount += 1;
        continue;
      }
      if (isItemReadOnly(item)) {
        readOnlyCount += 1;
        continue;
      }

      const existingColKeys = new Set<string>();
      for (const cid of item.getCollections?.() ?? []) {
        const col = Zotero.Collections.get(cid);
        if (col && !col.deleted) existingColKeys.add(col.key);
      }

      const allowCreate = Boolean(spec.createIfMissing ?? input.createIfMissing);
      const addRes = resolveCollectionReferences(spec.addCollections, allCols, {
        createIfMissing: allowCreate,
      });
      const remRes = resolveCollectionReferences(spec.removeCollections, allCols, {
        createIfMissing: false,
      });
      for (const u of addRes.unresolved) unresolvedAll.add(u);
      for (const u of remRes.unresolved) unresolvedAll.add(u);

      const addRefs = addRes.matched.filter((c) => c.isNew || !existingColKeys.has(c.key));
      const removeRefs = remRes.matched.filter((c) => !c.isNew && existingColKeys.has(c.key));
      if (addRefs.length === 0 && removeRefs.length === 0) continue;

      diffs.push({
        id: `col-${createUuid().slice(0, 10)}`,
        itemKey: item.key,
        paperTitle: String(item.getField?.("title") ?? "Untitled").trim(),
        addCollections: addRefs,
        removeCollections: removeRefs,
        reason: spec.reason?.trim() || undefined,
        selected: true,
      });
    }

    const unresolvedList = Array.from(unresolvedAll);
    if (diffs.length === 0) {
      if (readOnlyCount > 0) {
        return { error: "This Zotero library or item is read-only and cannot be modified." };
      }
      if (missingCount > 0 && missingCount === input.assignments.slice(0, 30).length) {
        return { error: "Target Zotero item(s) could not be found in the active library." };
      }
      if (unresolvedList.length > 0) {
        return {
          unresolvedCollections: unresolvedList,
          error: `Could not find Zotero collection(s): ${unresolvedList.map((u) => `"${u}"`).join(", ")}. Verify exact keys or hierarchical paths via \`list_library_taxonomy\`, or set \`createIfMissing: true\` if you want to create new collection(s).`,
        };
      }
      return {
        error: "All specified paper(s) are already in the requested collection state.",
      };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "assign_collections",
      title: `Assign Collections (${diffs.length} ${diffs.length === 1 ? "paper" : "papers"})`,
      summary:
        input.summary?.trim() ||
        `Update collection membership for ${diffs.length} Zotero paper${diffs.length === 1 ? "" : "s"}.`,
      status: "pending",
      libraryID,
      items: [],
      collectionDiffs: diffs,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return {
      proposal,
      ...(unresolvedList.length > 0 ? { unresolvedCollections: unresolvedList } : {}),
    };
  }

  /**
   * Phase 1 (`propose()`): Unified atomic Batch Paper Triage proposal (`FR-23.4`) combining
   * metadata repairs, tag updates, and collection assignments into ONE Preview / Approve / Undo card.
   */
  public async proposeBatchTriage(input: {
    summary?: string;
    libraryID?: number;
    metadataUpdates?: Array<{
      itemKey: string;
      fields: Record<string, string>;
      source?: string;
    }>;
    tagChanges?: Array<{
      itemKey: string;
      addTags?: string[];
      removeTags?: string[];
      reason?: string;
    }>;
    collectionAssignments?: Array<{
      itemKey: string;
      addCollections?: string[];
      removeCollections?: string[];
      createIfMissing?: boolean;
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;

    let metadataDiffs: ProposedMetadataDiff[] = [];
    let tagDiffs: ProposedTagDiff[] = [];
    let collectionDiffs: ProposedCollectionDiff[] = [];

    if (input.metadataUpdates && input.metadataUpdates.length > 0) {
      const res = await this.proposeUpdateMetadata({
        libraryID,
        updates: input.metadataUpdates,
      });
      if (res.proposal) {
        metadataDiffs = res.proposal.metadataDiffs ?? [];
        this.proposals.delete(res.proposal.id);
      }
    }

    if (input.tagChanges && input.tagChanges.length > 0) {
      const res = await this.proposeManageTags({
        libraryID,
        changes: input.tagChanges,
      });
      if (res.proposal) {
        tagDiffs = res.proposal.tagDiffs ?? [];
        this.proposals.delete(res.proposal.id);
      }
    }

    if (input.collectionAssignments && input.collectionAssignments.length > 0) {
      const res = await this.proposeAssignCollections({
        libraryID,
        assignments: input.collectionAssignments,
      });
      if (res.proposal) {
        collectionDiffs = res.proposal.collectionDiffs ?? [];
        this.proposals.delete(res.proposal.id);
      }
    }

    const totalItems = metadataDiffs.length + tagDiffs.length + collectionDiffs.length;
    if (totalItems === 0) {
      return { error: "No metadata, tag, or collection updates were needed." };
    }

    const parts: string[] = [];
    if (metadataDiffs.length > 0) parts.push(`${metadataDiffs.length} metadata`);
    if (tagDiffs.length > 0) parts.push(`${tagDiffs.length} tag`);
    if (collectionDiffs.length > 0) parts.push(`${collectionDiffs.length} collection`);

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "batch_triage",
      title: `Paper Triage Changes (${parts.join(" · ")})`,
      summary:
        input.summary?.trim() ||
        `Review and atomically apply ${totalItems} staged triage update${totalItems === 1 ? "" : "s"} (${parts.join(", ")}).`,
      status: "pending",
      libraryID,
      items: [],
      ...(metadataDiffs.length > 0 ? { metadataDiffs } : {}),
      ...(tagDiffs.length > 0 ? { tagDiffs } : {}),
      ...(collectionDiffs.length > 0 ? { collectionDiffs } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `create_note` (`FR-7.1` & `FR-7.3`).
   */
  public async proposeCreateNote(input: {
    title: string;
    markdown: string;
    parentItemKey?: string;
    standalone?: boolean;
    tags?: string[];
    citations?: CitationAnchor[];
    images?: Array<{ src: string; alt?: string }>;
    summary?: string;
    libraryID?: number;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const markdown = input.markdown.trim();
    if (!markdown) return { error: "Note Markdown content cannot be empty." };

    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    let parentKey: string | undefined;
    let parentTitle: string | undefined;
    if (!input.standalone && input.parentItemKey) {
      const parent = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, input.parentItemKey);
      if (!parent || parent.deleted || isInternalItem(parent)) {
        return {
          error: `Parent paper "${input.parentItemKey}" was not found in this Zotero library.`,
        };
      }
      const regular = parent.isAttachment?.() && parent.parentItem ? parent.parentItem : parent;
      if (isItemReadOnly(regular)) {
        return { error: "This Zotero library or item is read-only and cannot be modified." };
      }
      parentKey = regular.key;
      parentTitle = String(regular.getField?.("title") ?? "Untitled paper").trim();
    }

    const standalone = Boolean(input.standalone || !parentKey);
    const title = input.title.trim() || (parentTitle ? `Notes: ${parentTitle}` : "Prism Research Note");
    const htmlPreview = renderMarkdownToZoteroNoteHtml(markdown, {
      title,
      citations: input.citations,
      images: input.images,
    });
    const cleanTags = (input.tags ?? [])
      .map((t) => t.trim().replace(/^#/, ""))
      .filter((t) => Boolean(t) && !t.startsWith("_ai_"));

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "create_note",
      title: standalone ? `Create Standalone Note` : `Create Child Note`,
      summary:
        input.summary?.trim() ||
        (standalone
          ? `Create standalone Zotero note "${title}".`
          : `Attach child note "${title}" under "${parentTitle}".`),
      status: "pending",
      libraryID,
      items: [],
      noteCreate: {
        title,
        parentItemKey: parentKey,
        parentPaperTitle: parentTitle,
        standalone,
        markdown,
        htmlPreview,
        tags: cleanTags.length > 0 ? cleanTags : undefined,
        citationCount: input.citations?.length ?? 0,
        imageCount: input.images?.length ?? 0,
      },
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Direct user-initiated "Save Reply as Note" action from the message toolbar (`FR-7.3`):
   * preserves Markdown formatting, comparison tables, LaTeX math, embedded images, and
   * `zotero://` citation links.
   */
  public async saveReplyAsZoteroNote(input: {
    title: string;
    markdown: string;
    parentItemKey?: string | null;
    standalone: boolean;
    citations?: CitationAnchor[];
    images?: Array<{ src: string; alt?: string }>;
    tags?: string[];
    libraryID?: number;
  }): Promise<{ ok: boolean; message: string; noteKey?: string }> {
    const images = input.images;
    let markdown = input.markdown;
    let omittedImages = false;

    let proposed = await this.proposeCreateNote({
      title: input.title,
      markdown,
      parentItemKey: input.parentItemKey ?? undefined,
      standalone: input.standalone,
      citations: input.citations,
      images,
      tags: input.tags ?? ["Prism Note"],
      libraryID: input.libraryID,
    });
    if (
      proposed.proposal?.noteCreate &&
      proposed.proposal.noteCreate.htmlPreview.length > 230_000
    ) {
      if (images && images.length > 0) {
        omittedImages = true;
        markdown = `${markdown.trim()}\n\n> *Note: Embedded images were omitted to stay within Zotero's 250 KB note sync limit.*`;
        proposed = await this.proposeCreateNote({
          title: input.title,
          markdown,
          parentItemKey: input.parentItemKey ?? undefined,
          standalone: input.standalone,
          citations: input.citations,
          tags: input.tags ?? ["Prism Note"],
          libraryID: input.libraryID,
        });
      }
      if (
        proposed.proposal?.noteCreate &&
        proposed.proposal.noteCreate.htmlPreview.length > 230_000
      ) {
        return {
          ok: false,
          message:
            "This reply exceeds Zotero's 250 KB Note sync limit. Export to Markdown or DOCX instead.",
        };
      }
    }
    if (proposed.error || !proposed.proposal) {
      return { ok: false, message: proposed.error ?? "Could not prepare Zotero note." };
    }
    const committed = await this.commitProposal(proposed.proposal.id, {
      libraryID: input.libraryID,
    });
    if (!committed || committed.status !== "committed") {
      return { ok: false, message: committed?.error ?? "Failed saving Zotero note." };
    }
    const noteKey =
      committed.undoSnapshot?.kind === "create_note"
        ? committed.undoSnapshot.createdNoteKey
        : undefined;
    const suffix = omittedImages ? " (embedded images omitted to fit Zotero's 250 KB sync cap)" : "";
    return {
      ok: true,
      noteKey,
      message: committed.noteCreate?.standalone
        ? `Saved standalone Zotero note "${committed.noteCreate.title}"${suffix}.`
        : `Saved child Zotero note "${committed.noteCreate?.title ?? input.title}"${suffix}.`,
    };
  }

  /**
   * Phase 1 (`propose()`): `attach_file` — stages saving a generated chat file as a synced Zotero
   * stored attachment on the active paper (or as a standalone `document` item + child attachment
   * in Workspace scope) tagged `"Prism Generated"` (`FR-14.2`).
   */
  public async proposeAttachFile(input: {
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
    assetId?: string;
    targetItemKey?: string | null;
    standalone?: boolean;
    tag?: string;
    libraryID?: number;
    storeKey?: string;
    scope?: ChatScope;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    if (!input.bytes || input.bytes.byteLength === 0) {
      return { error: "File content is empty and cannot be saved to Zotero." };
    }
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const safeFilename = sanitizeAttachmentFilename(input.filename);
    const safeMime = input.mimeType?.trim() || "application/octet-stream";
    const tag = input.tag?.trim() || "Prism Generated";

    let standalone = Boolean(input.standalone || !input.targetItemKey);
    let targetItemKey: string | undefined;
    let targetPaperTitle: string | undefined;

    if (!standalone && input.targetItemKey) {
      const parent = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, input.targetItemKey);
      if (!parent || parent.deleted || !parent.isRegularItem?.() || isInternalItem(parent)) {
        standalone = true;
      } else if (isItemReadOnly(parent)) {
        return { error: "This Zotero library or item is read-only and cannot receive attachments." };
      } else {
        targetItemKey = parent.key;
        targetPaperTitle = String(parent.getField?.("title") ?? "Untitled").trim();
      }
    }

    const kb =
      input.bytes.byteLength >= 1024 * 1024
        ? `${(input.bytes.byteLength / (1024 * 1024)).toFixed(1)} MB`
        : input.bytes.byteLength >= 1024
          ? `${Math.max(1, Math.round(input.bytes.byteLength / 1024))} KB`
          : `${input.bytes.byteLength} B`;

    const fileAttach: ProposedFileAttachment = {
      filename: safeFilename,
      mimeType: safeMime,
      byteSize: input.bytes.byteLength,
      ...(input.assetId ? { assetId: input.assetId } : {}),
      ...(targetItemKey ? { targetItemKey, targetPaperTitle } : {}),
      standalone,
      tag,
    };

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "attach_file",
      title: `Save File to Zotero: ${safeFilename}`,
      summary: standalone
        ? `Create standalone Zotero item with "${safeFilename}" (${kb}, tagged "${tag}").`
        : `Attach "${safeFilename}" (${kb}) to "${targetPaperTitle ?? "active paper"}" (tagged "${tag}").`,
      status: "pending",
      libraryID,
      items: [],
      fileAttach,
      createdAt: now,
      updatedAt: now,
    };

    if (this.pendingAttachFileData.size >= 32) {
      const oldestKey = this.pendingAttachFileData.keys().next().value;
      if (oldestKey) this.pendingAttachFileData.delete(oldestKey);
    }
    this.pendingAttachFileData.set(proposal.id, {
      bytes: input.bytes,
      filename: safeFilename,
      mimeType: safeMime,
      storeKey: input.storeKey,
      scope: input.scope,
    });
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Reads a Zotero note cleanly so the agent can inspect its exact text before calling `edit_note` (`FR-7.3`).
   */
  public async readNoteByKey(
    noteKey: string,
    libraryIDOverride?: number,
  ): Promise<{
    noteKey: string;
    libraryID: number;
    title: string;
    parentItemKey?: string;
    parentPaperTitle?: string;
    text: string;
    html: string;
    tags: string[];
  } | null> {
    if (typeof Zotero === "undefined") return null;
    const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, noteKey);
    if (!item || item.deleted || !item.isNote?.() || isInternalItem(item)) {
      return null;
    }
    const html = String(item.getNote?.() ?? "");
    if (html.includes('data-prism-chat-store="1"')) {
      return null;
    }
    const text = htmlToReadableNoteText(html);
    const title =
      String((item as unknown as { getNoteTitle?: () => string }).getNoteTitle?.() ?? "").trim() ||
      text.split("\n")[0]?.slice(0, 80) ||
      "Untitled Note";
    const parent = item.parentItem && !item.parentItem.deleted ? item.parentItem : null;
    return {
      noteKey: item.key,
      libraryID: item.libraryID || libraryID,
      title,
      parentItemKey: parent?.key,
      parentPaperTitle: parent ? String(parent.getField?.("title") ?? "").trim() : undefined,
      text,
      html,
      tags: (item.getTags?.() ?? [])
        .map((t) => t.tag)
        .filter((t) => Boolean(t) && !t.startsWith("_ai_")),
    };
  }

  /**
   * Phase 1 (`propose()`): `edit_note` surgical patch with inline diff & multi-occurrence
   * disambiguation (`FR-7.1` & `FR-7.3`).
   */
  public async proposeEditNote(input: {
    noteKey: string;
    findText: string;
    replaceText: string;
    occurrenceIndex?: number | "all";
    summary?: string;
    libraryID?: number;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const noteInfo = await this.readNoteByKey(input.noteKey, libraryID);
    if (!noteInfo) {
      return { error: `Zotero note "${input.noteKey}" was not found or is not editable.` };
    }
    const rawNoteItem = await Zotero.Items.getByLibraryAndKeyAsync(noteInfo.libraryID, noteInfo.noteKey);
    if (rawNoteItem && isItemReadOnly(rawNoteItem)) {
      return { error: "This Zotero library or note is read-only and cannot be modified." };
    }
    const findText = input.findText;
    if (!findText.trim()) {
      return { error: "`findText` must be a non-empty excerpt present in the note." };
    }

    const occurrences = findNotePatchOccurrences(noteInfo.html, findText);
    if (occurrences.length === 0) {
      return {
        error: `Could not find "${findText.slice(0, 80)}" inside note "${noteInfo.title}". Call \`read_note_content\` first to copy the exact target text.`,
      };
    }

    const chosen: number | "all" =
      input.occurrenceIndex === "all"
        ? "all"
        : typeof input.occurrenceIndex === "number" &&
            input.occurrenceIndex >= 0 &&
            input.occurrenceIndex < occurrences.length
          ? input.occurrenceIndex
          : 0;

    const patched = applyNotePatchToHtml(noteInfo.html, findText, input.replaceText, chosen);
    if (!patched.ok) {
      return { error: "Failed to construct surgical note patch preview." };
    }

    const beforeText = htmlToReadableNoteText(noteInfo.html);
    const afterText = htmlToReadableNoteText(patched.patchedHtml);
    const diffLines = computeLineDiff(beforeText, afterText, 2);

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "edit_note",
      title: `Edit Note: ${noteInfo.title.slice(0, 42)}`,
      summary:
        input.summary?.trim() ||
        (occurrences.length > 1
          ? `Found ${occurrences.length} matching occurrences in "${noteInfo.title}" — select which match to patch before approving.`
          : `Apply surgical edit to note "${noteInfo.title}".`),
      status: "pending",
      libraryID: noteInfo.libraryID,
      items: [],
      noteEdit: {
        noteKey: noteInfo.noteKey,
        noteTitle: noteInfo.title,
        parentItemKey: noteInfo.parentItemKey,
        parentPaperTitle: noteInfo.parentPaperTitle,
        findText,
        replaceText: input.replaceText,
        occurrences,
        selectedOccurrenceIndex: chosen,
        beforeHtml: noteInfo.html,
        afterHtml: patched.patchedHtml,
        diffLines,
      },
      createdAt: now,
      updatedAt: now,
    };

    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `import_paper` — prepares discovered web-search / arXiv / DOI papers
   * with content-based target collection classification and direct PDF URL resolution for
   * explicit user approval prior to writing (`FR-8.1`).
   */
  public async proposeImportPapers(input: {
    summary?: string;
    libraryID?: number;
    papers: Array<{
      doi?: string;
      title?: string;
      authors?: string[];
      year?: number | string;
      venue?: string;
      abstractText?: string;
      url?: string;
      openAccessPdfUrl?: string;
      collections?: string[];
      collectionKey?: string;
      collectionName?: string;
      parentCollectionKey?: string;
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const allCols = getAllLibraryCollections(libraryID);
    const imports: ProposedPaperImport[] = [];
    const seenNormalizedTitles = new Set<string>();
    let skippedDuplicateCount = 0;

    const normalizeTitleKey = (raw: string): string =>
      raw
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
        .trim();

    for (const spec of input.papers.slice(0, 10)) {
      const title = spec.title?.trim() ?? "";
      const authors = Array.isArray(spec.authors) ? spec.authors.map(String).filter(Boolean) : [];
      let year: number | undefined =
        typeof spec.year === "number" && Number.isFinite(spec.year)
          ? Math.floor(spec.year)
          : typeof spec.year === "string"
            ? (() => {
                const m = spec.year.match(/\b(19|20)\d{2}\b/);
                return m ? Number(m[0]) : undefined;
              })()
            : undefined;
      let venue = spec.venue?.trim();
      let abstractText = spec.abstractText?.trim();
      const url = spec.url?.trim();
      let openAccessPdfUrl = spec.openAccessPdfUrl?.trim();
      let doi = spec.doi ? normalizeDoi(spec.doi) : undefined;
      const discoveredPdfUrls: string[] = [];

      // Auto-derive canonical arXiv DOI from arXiv landing/PDF URLs when DOI was omitted
      if (!doi && url) {
        const arxivMatch = url.match(/arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})(?:v\d+)?/i);
        if (arxivMatch?.[1]) {
          doi = `10.48550/arXiv.${arxivMatch[1]}`;
        }
      }

      // Lightweight Crossref enrichment for missing metadata AND any publisher PDF links
      if ((doi || title) && (!doi || !venue || !year || !abstractText || !openAccessPdfUrl)) {
        try {
          const repair = await lookupExternalMetadataRepair({
            doi,
            title: title || undefined,
            firstAuthorLastName: authors[0]?.split(/\s+/).pop(),
          });
          if (repair?.fields) {
            doi = doi || repair.fields.DOI;
            venue = venue || repair.fields.publicationTitle;
            abstractText = abstractText || repair.fields.abstractNote;
            if (!year && repair.fields.date) {
              const yMatch = repair.fields.date.match(/\b(19|20)\d{2}\b/);
              if (yMatch?.[0]) year = Number(yMatch[0]);
            }
          }
          if (repair?.pdfUrls && repair.pdfUrls.length > 0) {
            discoveredPdfUrls.push(...repair.pdfUrls);
          }
        } catch {
          // Non-fatal: web-search metadata alone is still valid for import
        }
      }

      if (!title && !doi) continue;

      const titleNorm = title ? normalizeTitleKey(title) : "";
      if (titleNorm && seenNormalizedTitles.has(titleNorm)) {
        continue;
      }

      // Skip papers already in the user's library (matched by DOI or exact title)
      let alreadyInLibrary = false;
      if (doi) {
        try {
          const dupSearch = new Zotero.Search({ libraryID });
          dupSearch.addCondition("DOI", "is", doi);
          dupSearch.addCondition("deleted", "false");
          const existingIds = await dupSearch.search();
          if (existingIds.length > 0) {
            alreadyInLibrary = true;
          }
        } catch {
          // Non-fatal duplicate check
        }
      }
      if (!alreadyInLibrary && title && title.length >= 12) {
        try {
          const titleSearch = new Zotero.Search({ libraryID });
          titleSearch.addCondition("title", "is", title);
          titleSearch.addCondition("deleted", "false");
          const existingIds = await titleSearch.search();
          if (existingIds.length > 0) {
            alreadyInLibrary = true;
          }
        } catch {
          // Non-fatal duplicate check
        }
      }
      if (alreadyInLibrary) {
        skippedDuplicateCount += 1;
        continue;
      }

      if (titleNorm) {
        seenNormalizedTitles.add(titleNorm);
      }

      // Derive deterministic PDF candidates (arXiv, OpenReview, ACL, CVF, NeurIPS, PMLR, ACM OA, Crossref, etc.),
      // filtering out any non-paper PDF links (slides, posters, supplementary decks) up front.
      if (openAccessPdfUrl && isLikelyNonPaperPdfUrl(openAccessPdfUrl, title)) {
        openAccessPdfUrl = undefined;
      }
      const derivedPdfs = deriveCandidatePdfUrls({ doi, url, openAccessPdfUrl, title });
      let resolvedPdfUrl =
        derivedPdfs[0] ?? discoveredPdfUrls.find((u) => !isLikelyNonPaperPdfUrl(u, title));

      // Fast OA pre-resolution for non-arXiv papers so the Approval Card previews PDF readiness accurately
      if (!resolvedPdfUrl && (doi || title)) {
        const [s2Urls, oaUrls] = await Promise.all([
          lookupSemanticScholarPdfUrls({ doi, title }, 4_000),
          doi ? lookupUnpaywallPdfUrls(doi, 4_000) : Promise.resolve([]),
        ]);
        resolvedPdfUrl = [...s2Urls, ...oaUrls].find((u) => !isLikelyNonPaperPdfUrl(u, title));
      }
      if (!resolvedPdfUrl && doi) {
        const epmcUrls = await lookupEuropePmcPdfUrls(doi, 4_000);
        const filteredEpmc = epmcUrls.find((u) => !isLikelyNonPaperPdfUrl(u, title));
        if (filteredEpmc) resolvedPdfUrl = filteredEpmc;
      }
      if (!resolvedPdfUrl && title) {
        const arxivPdf = await lookupArxivPdfByTitle(title, 4_000);
        if (arxivPdf) resolvedPdfUrl = arxivPdf;
      }
      if (!openAccessPdfUrl && resolvedPdfUrl) {
        openAccessPdfUrl = resolvedPdfUrl;
      }

      // Resolve one or more target collections (existing keys, full paths, nested new subcollections, or content fallback)
      const resolvedCollections = resolvePaperImportCollections(
        {
          collections: spec.collections,
          collectionKey: spec.collectionKey,
          collectionName: spec.collectionName,
          parentCollectionKey: spec.parentCollectionKey,
          title,
          abstractText,
          venue,
        },
        allCols,
      );
      const primaryCol = resolvedCollections[0];

      imports.push({
        id: `imp-${createUuid().slice(0, 10)}`,
        doi,
        title: title || `DOI: ${doi}`,
        authors,
        year,
        venue,
        abstractText: abstractText?.slice(0, 1500),
        url: url || (doi ? `https://doi.org/${doi}` : undefined),
        openAccessPdfUrl,
        resolvedPdfUrl,
        pdfImportStatus: resolvedPdfUrl ? "available" : "lookup_on_import",
        pdfImportDetail: resolvedPdfUrl
          ? `PDF source: ${extractHostnameLabel(resolvedPdfUrl)}`
          : "Will search publisher OA & Zotero PDF Finder on import",
        collections: resolvedCollections.length > 0 ? resolvedCollections : undefined,
        collectionKey: primaryCol?.key,
        collectionName: primaryCol?.path ?? primaryCol?.name,
        isNewCollection: primaryCol?.isNew,
        reason: spec.reason?.trim()?.slice(0, 240) || undefined,
        selected: true,
      });
    }

    if (imports.length === 0) {
      return {
        error:
          skippedDuplicateCount > 0
            ? `All ${skippedDuplicateCount} requested paper(s) are already in your Zotero library.`
            : "No valid paper title, URL, or DOI provided to import.",
      };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "import_paper",
      title: `Import ${imports.length} ${imports.length === 1 ? "Paper" : "Papers"} to Zotero`,
      summary:
        input.summary?.trim() ||
        `Import ${imports.length} paper${imports.length === 1 ? "" : "s"} with PDFs and collection assignments into Zotero.`,
      status: "pending",
      libraryID,
      items: [],
      paperImports: imports,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `read_tool_call` — gates built-in read/lookup tools through Prism's
   * inline Approval Card whenever the user requires approval for Read operations.
   */
  public proposeReadToolCall(spec: ProposedReadToolCall): ApprovalProposal {
    const now = Date.now();
    const scopeLabel =
      spec.operation === "web_lookup" ? "Web / Academic Lookup" : "Zotero Library Read";
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "read_tool_call",
      title: `Read Action: ${spec.toolName}`,
      summary: `${scopeLabel} requested permission to run \`${spec.toolName}\`.`,
      status: "pending",
      items: [],
      readToolCall: spec,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return proposal;
  }

  public recordReadToolResult(
    proposalId: string,
    resultPreview: string,
    isError?: boolean,
  ): ApprovalProposal | null {
    const existing = this.proposals.get(proposalId);
    if (!existing || existing.kind !== "read_tool_call" || !existing.readToolCall) {
      return existing ?? null;
    }
    return this.storeUpdated({
      ...existing,
      readToolCall: {
        ...existing.readToolCall,
        resultPreview,
        isError: Boolean(isError),
      },
      error: isError ? resultPreview : existing.error,
      updatedAt: Date.now(),
    });
  }

  /**
   * Phase 1 (`propose()`): `mcp_tool_call` — gates external MCP server calls through Prism's
   * inline Approval Card whenever required by the server's safety policy (`FR-8.4`).
   */
  public proposeMcpToolCall(spec: ProposedMcpToolCall): ApprovalProposal {
    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "mcp_tool_call",
      title: `Run External MCP Tool: ${spec.toolName}`,
      summary: `Server "${spec.serverName}" requested permission to execute \`${spec.toolName}\`.`,
      status: "pending",
      items: [],
      mcpToolCall: spec,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return proposal;
  }

  /**
   * Unified Phase 2 (`commit()`): Executes ONLY after explicit user approval on the Approval Card,
   * atomically inside `Zotero.DB.executeTransaction`, capturing reverse state for Undo (`FR-7.1`).
   */
  public async commitProposal(
    proposalId: string,
    options: {
      selectedItemIds?: string[];
      selectedOccurrenceIndex?: number | "all";
      fallbackProposal?: ApprovalProposal;
      libraryID?: number;
      onProgress?: (proposal: ApprovalProposal) => void;
    },
  ): Promise<ApprovalProposal | null> {
    if (this.inFlightProposalIds.has(proposalId)) {
      return this.proposals.get(proposalId) ?? options.fallbackProposal ?? null;
    }
    const preCheck = this.proposals.get(proposalId) ?? options.fallbackProposal;
    if (preCheck && preCheck.status === "committed") {
      return preCheck;
    }
    this.inFlightProposalIds.add(proposalId);
    try {
      return await this.commitProposalInternal(proposalId, options);
    } finally {
      this.inFlightProposalIds.delete(proposalId);
    }
  }

  private async commitProposalInternal(
    proposalId: string,
    options: {
      selectedItemIds?: string[];
      selectedOccurrenceIndex?: number | "all";
      fallbackProposal?: ApprovalProposal;
      libraryID?: number;
      onProgress?: (proposal: ApprovalProposal) => void;
    },
  ): Promise<ApprovalProposal | null> {
    const existing = this.proposals.get(proposalId) ?? options.fallbackProposal;
    if (!existing) {
      // May live in annotationManager
      return annotationManager.commitAnnotationProposal(
        proposalId,
        options.selectedItemIds,
        options.fallbackProposal,
      );
    }

    if (existing.kind === "create_annotations") {
      return annotationManager.commitAnnotationProposal(
        proposalId,
        options.selectedItemIds,
        existing,
      );
    }

    const libraryID = existing.libraryID ?? options.libraryID ?? Zotero.Libraries.userLibraryID;
    const selectedSet = options.selectedItemIds ? new Set(options.selectedItemIds) : null;

    try {
      if (existing.kind === "update_metadata") {
        const targets = (existing.metadataDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one metadata update before approving.");
        }

        const previousItems: Array<{
          itemKey: string;
          previousFields: Record<string, string>;
          previousItemType?: string;
          previousCreators?: SerializedCreator[];
        }> = [];
        let changedFieldCount = 0;
        let readOnlyHit = false;

        await runAtomicZoteroTransaction(async () => {
          previousItems.length = 0;
          changedFieldCount = 0;
          readOnlyHit = false;
          for (const diff of targets) {
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
            if (!item || item.deleted) continue;
            if (isItemReadOnly(item)) {
              readOnlyHit = true;
              continue;
            }
            const prevFields: Record<string, string> = {};
            let previousItemType: string | undefined;
            let previousCreators: SerializedCreator[] | undefined;
            let itemChangedCount = 0;

            if (diff.proposedItemType) {
              const resolvedType = resolveValidRegularItemType(diff.proposedItemType);
              const setTypeFn = (item as Zotero.Item & { setType?: (typeID: number) => void })
                .setType;
              if (
                resolvedType &&
                typeof resolvedType.id === "number" &&
                typeof setTypeFn === "function" &&
                String(item.itemType ?? "").toLowerCase() !== resolvedType.name.toLowerCase()
              ) {
                previousItemType = String(item.itemType ?? "");
                Object.assign(prevFields, captureAllPopulatedItemFields(item));
                setTypeFn.call(item, resolvedType.id);
                itemChangedCount += 1;
              }
            }

            for (const ch of diff.changes) {
              if (ch.field === "itemType" || ch.field === "creators") continue;
              try {
                if (!(ch.field in prevFields)) {
                  prevFields[ch.field] = String(item.getField?.(ch.field) ?? "");
                }
                item.setField(ch.field, ch.after);
                itemChangedCount += 1;
              } catch (err) {
                logger.debug(`Skipped unsupported Zotero field "${ch.field}": ${String(err)}`);
              }
            }

            if (
              diff.proposedCreators &&
              diff.proposedCreators.length > 0 &&
              typeof item.setCreators === "function"
            ) {
              previousCreators = serializeItemCreators(item);
              item.setCreators(toZoteroCreatorsPayload(diff.proposedCreators));
              itemChangedCount += 1;
            }

            if (itemChangedCount > 0) {
              changedFieldCount += itemChangedCount;
              previousItems.push({
                itemKey: item.key,
                previousFields: prevFields,
                ...(previousItemType ? { previousItemType } : {}),
                ...(previousCreators ? { previousCreators } : {}),
              });
              await saveItemInsideTx(item);
            }
          }
        });

        if (changedFieldCount === 0) {
          return this.failPending(
            existing,
            readOnlyHit
              ? "Cannot update metadata because this Zotero library or item is read-only."
              : "No metadata fields could be saved (the target item may have been deleted or the fields are unsupported for its item type).",
          );
        }

        return this.storeUpdated({
          ...existing,
          libraryID,
          status: "committed",
          metadataDiffs: (existing.metadataDiffs ?? []).map((d) => ({
            ...d,
            selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
          })),
          undoSnapshot: { kind: "update_metadata", items: previousItems },
          appliedCount: changedFieldCount,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "manage_tags") {
        // Resolve effective per-paper addTags/removeTags supporting both paper-level IDs
        // and fine-grained per-tag IDs (`diff.controlledTags[].id`) for FR-48.2.
        const resolvedTargets: Array<{
          diff: ProposedTagDiff;
          addTags: string[];
          removeTags: string[];
          selectedTagIds: Set<string>;
        }> = [];

        for (const diff of existing.tagDiffs ?? []) {
          if (diff.controlledTags && diff.controlledTags.length > 0) {
            const matchedControlledIds = selectedSet
              ? diff.controlledTags.filter((ct) => selectedSet.has(ct.id)).map((ct) => ct.id)
              : diff.controlledTags.filter((ct) => ct.selected !== false).map((ct) => ct.id);
            const fallbackPaperSelected =
              selectedSet && matchedControlledIds.length === 0 && selectedSet.has(diff.id);
            const activeControlled = fallbackPaperSelected
              ? diff.controlledTags.filter((ct) => ct.selected !== false)
              : diff.controlledTags.filter((ct) =>
                  selectedSet ? selectedSet.has(ct.id) : ct.selected !== false,
                );
            const activeAdds = activeControlled.map((ct) => ct.tag);
            const activeRemoves =
              selectedSet && !selectedSet.has(diff.id) && activeAdds.length === 0
                ? []
                : diff.removeTags;
            if (activeAdds.length > 0 || activeRemoves.length > 0) {
              resolvedTargets.push({
                diff,
                addTags: activeAdds,
                removeTags: activeRemoves,
                selectedTagIds: new Set(activeControlled.map((ct) => ct.id)),
              });
            }
          } else {
            const isSelected = selectedSet ? selectedSet.has(diff.id) : diff.selected !== false;
            if (isSelected && (diff.addTags.length > 0 || diff.removeTags.length > 0)) {
              resolvedTargets.push({
                diff,
                addTags: diff.addTags,
                removeTags: diff.removeTags,
                selectedTagIds: new Set(),
              });
            }
          }
        }

        if (resolvedTargets.length === 0) {
          return this.failPending(existing, "Select at least one tag or paper before approving.");
        }

        const undoItems: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }> = [];
        const allAddedTags = resolvedTargets.flatMap((entry) => entry.addTags);
        let readOnlyHit = false;

        await runTransactionWithTagRetry(allAddedTags, async () => {
          undoItems.length = 0;
          readOnlyHit = false;
          for (const target of resolvedTargets) {
            // Re-fetch fresh Zotero.Item inside retry closure so rolled-back mutations never linger
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, target.diff.itemKey);
            if (!item || item.deleted) continue;
            if (isItemReadOnly(item)) {
              readOnlyHit = true;
              continue;
            }
            const existingTagMap = new Map<string, string>();
            for (const entry of item.getTags?.() ?? []) {
              if (entry?.tag) existingTagMap.set(entry.tag.toLowerCase(), entry.tag);
            }
            const added: string[] = [];
            const removed: string[] = [];
            for (const t of target.addTags) {
              if (!item.hasTag?.(t) && !existingTagMap.has(t.toLowerCase())) {
                item.addTag(t);
                added.push(t);
              }
            }
            for (const t of target.removeTags) {
              const exactToRemove = item.hasTag?.(t)
                ? t
                : existingTagMap.get(t.toLowerCase());
              if (exactToRemove) {
                item.removeTag(exactToRemove);
                removed.push(exactToRemove);
              }
            }
            if (added.length > 0 || removed.length > 0) {
              undoItems.push({ itemKey: item.key, addedTags: added, removedTags: removed });
              await saveItemInsideTx(item);
            }
          }
        });

        if (undoItems.length === 0) {
          return this.failPending(
            existing,
            readOnlyHit
              ? "Cannot update tags because this Zotero library or item is read-only."
              : "No tag changes could be applied (the target item may have been deleted or already has those tags).",
          );
        }

        const selectedIdsByDiffId = new Map(
          resolvedTargets.map((rt) => [rt.diff.id, rt.selectedTagIds]),
        );
        const hasControlledTags = (existing.tagDiffs ?? []).some(
          (d) => (d.controlledTags?.length ?? 0) > 0,
        );
        const appliedCount = hasControlledTags
          ? undoItems.reduce((sum, u) => sum + u.addedTags.length + u.removedTags.length, 0)
          : undoItems.length;

        return this.storeUpdated({
          ...existing,
          libraryID,
          status: "committed",
          tagDiffs: (existing.tagDiffs ?? []).map((d) => {
            if (d.controlledTags && d.controlledTags.length > 0) {
              const chosen = selectedIdsByDiffId.get(d.id) ?? new Set<string>();
              return {
                ...d,
                selected: chosen.size > 0,
                controlledTags: d.controlledTags.map((ct) => ({
                  ...ct,
                  selected: chosen.has(ct.id),
                })),
              };
            }
            return {
              ...d,
              selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
            };
          }),
          undoSnapshot: { kind: "manage_tags", items: undoItems },
          appliedCount,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "assign_collections") {
        const targets = (existing.collectionDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one paper before approving.");
        }

        const undoItems: Array<{ itemKey: string; addedKeys: string[]; removedKeys: string[] }> = [];
        const createdCollectionIds: number[] = [];
        const createdCollectionKeys: string[] = [];
        let readOnlyHit = false;

        await runAtomicZoteroTransaction(async () => {
          undoItems.length = 0;
          createdCollectionIds.length = 0;
          createdCollectionKeys.length = 0;
          readOnlyHit = false;
          const existingCols = getAllLibraryCollections(libraryID);
          const existingColByKey = new Map(existingCols.map((c) => [c.key, c]));
          const newlyCreatedByComposite = new Map<string, { id: number; key: string }>();

          for (const diff of targets) {
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
            if (!item || item.deleted) continue;
            if (isItemReadOnly(item)) {
              readOnlyHit = true;
              continue;
            }
            const addedKeys: string[] = [];
            const removedKeys: string[] = [];

            for (const c of diff.addCollections) {
              const targetKey = await ensureCollectionChainInsideTx({
                libraryID,
                target: c,
                existingCols,
                existingColByKey,
                newlyCreatedByComposite,
                createdCollectionIds,
                createdCollectionKeys,
              });
              if (targetKey) {
                item.addToCollection(resolveCollectionActionArg(libraryID, targetKey));
                addedKeys.push(targetKey);
              }
            }

            for (const c of diff.removeCollections) {
              if (!c.isNew && c.key) {
                item.removeFromCollection(resolveCollectionActionArg(libraryID, c.key));
                removedKeys.push(c.key);
              }
            }

            if (addedKeys.length > 0 || removedKeys.length > 0) {
              undoItems.push({ itemKey: item.key, addedKeys, removedKeys });
              await saveItemInsideTx(item);
            }
          }
        });

        if (undoItems.length === 0) {
          return this.failPending(
            existing,
            readOnlyHit
              ? "Cannot assign collections because this Zotero library or item is read-only."
              : "No collection changes could be saved (the target item or collections may no longer exist).",
          );
        }

        return this.storeUpdated({
          ...existing,
          libraryID,
          status: "committed",
          collectionDiffs: (existing.collectionDiffs ?? []).map((d) => ({
            ...d,
            selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
          })),
          undoSnapshot: {
            kind: "assign_collections",
            items: undoItems,
            ...(createdCollectionIds.length > 0 ? { createdCollectionIds } : {}),
            ...(createdCollectionKeys.length > 0 ? { createdCollectionKeys } : {}),
          },
          appliedCount: undoItems.length,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "batch_triage") {
        const metaTargets = (existing.metadataDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        const tagTargets = (existing.tagDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        const colTargets = (existing.collectionDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (metaTargets.length === 0 && tagTargets.length === 0 && colTargets.length === 0) {
          return this.failPending(existing, "Select at least one triage change before approving.");
        }

        const undoMetaItems: Array<{
          itemKey: string;
          previousFields: Record<string, string>;
          previousItemType?: string;
          previousCreators?: SerializedCreator[];
        }> = [];
        const undoTagItems: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }> =
          [];
        const undoColItems: Array<{ itemKey: string; addedKeys: string[]; removedKeys: string[] }> =
          [];
        const createdCollectionIds: number[] = [];
        const createdCollectionKeys: string[] = [];
        const allAddedTags = tagTargets.flatMap((d) => d.addTags);
        let appliedOperations = 0;
        let readOnlyHit = false;

        await runTransactionWithTagRetry(allAddedTags, async () => {
          undoMetaItems.length = 0;
          undoTagItems.length = 0;
          undoColItems.length = 0;
          createdCollectionIds.length = 0;
          createdCollectionKeys.length = 0;
          appliedOperations = 0;
          readOnlyHit = false;

          const itemCache = new Map<string, Zotero.Item>();
          const dirtyKeys = new Set<string>();
          const loadItem = async (key: string): Promise<Zotero.Item | null> => {
            if (itemCache.has(key)) return itemCache.get(key) ?? null;
            const fetched = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
            if (!fetched || fetched.deleted) return null;
            if (isItemReadOnly(fetched)) {
              readOnlyHit = true;
              return null;
            }
            itemCache.set(key, fetched);
            return fetched;
          };

          // 1. Metadata updates
          for (const diff of metaTargets) {
            const item = await loadItem(diff.itemKey);
            if (!item) continue;
            const prevFields: Record<string, string> = {};
            let previousItemType: string | undefined;
            let previousCreators: SerializedCreator[] | undefined;
            let itemChangedCount = 0;

            if (diff.proposedItemType) {
              const resolvedType = resolveValidRegularItemType(diff.proposedItemType);
              const setTypeFn = (item as Zotero.Item & { setType?: (typeID: number) => void })
                .setType;
              if (
                resolvedType &&
                typeof resolvedType.id === "number" &&
                typeof setTypeFn === "function" &&
                String(item.itemType ?? "").toLowerCase() !== resolvedType.name.toLowerCase()
              ) {
                previousItemType = String(item.itemType ?? "");
                Object.assign(prevFields, captureAllPopulatedItemFields(item));
                setTypeFn.call(item, resolvedType.id);
                itemChangedCount += 1;
              }
            }

            for (const ch of diff.changes) {
              if (ch.field === "itemType" || ch.field === "creators") continue;
              try {
                if (!(ch.field in prevFields)) {
                  prevFields[ch.field] = String(item.getField?.(ch.field) ?? "");
                }
                item.setField(ch.field, ch.after);
                itemChangedCount += 1;
              } catch (err) {
                logger.debug(`Skipped unsupported Zotero field "${ch.field}": ${String(err)}`);
              }
            }

            if (
              diff.proposedCreators &&
              diff.proposedCreators.length > 0 &&
              typeof item.setCreators === "function"
            ) {
              previousCreators = serializeItemCreators(item);
              item.setCreators(toZoteroCreatorsPayload(diff.proposedCreators));
              itemChangedCount += 1;
            }

            if (itemChangedCount > 0) {
              undoMetaItems.push({
                itemKey: item.key,
                previousFields: prevFields,
                ...(previousItemType ? { previousItemType } : {}),
                ...(previousCreators ? { previousCreators } : {}),
              });
              dirtyKeys.add(item.key);
              appliedOperations += 1;
            }
          }

          // 2. Tag updates
          for (const diff of tagTargets) {
            const item = await loadItem(diff.itemKey);
            if (!item) continue;
            const existingTagMap = new Map<string, string>();
            for (const entry of item.getTags?.() ?? []) {
              if (entry?.tag) existingTagMap.set(entry.tag.toLowerCase(), entry.tag);
            }
            const added: string[] = [];
            const removed: string[] = [];
            for (const t of diff.addTags) {
              if (!item.hasTag?.(t) && !existingTagMap.has(t.toLowerCase())) {
                item.addTag(t);
                added.push(t);
              }
            }
            for (const t of diff.removeTags) {
              const exactToRemove = item.hasTag?.(t)
                ? t
                : existingTagMap.get(t.toLowerCase());
              if (exactToRemove) {
                item.removeTag(exactToRemove);
                removed.push(exactToRemove);
              }
            }
            if (added.length > 0 || removed.length > 0) {
              undoTagItems.push({ itemKey: item.key, addedTags: added, removedTags: removed });
              dirtyKeys.add(item.key);
              appliedOperations += 1;
            }
          }

          // 3. Collection assignments
          if (colTargets.length > 0) {
            const existingCols = getAllLibraryCollections(libraryID);
            const existingColByKey = new Map(existingCols.map((c) => [c.key, c]));
            const newlyCreatedByComposite = new Map<string, { id: number; key: string }>();

            for (const diff of colTargets) {
              const item = await loadItem(diff.itemKey);
              if (!item) continue;
              const addedKeys: string[] = [];
              const removedKeys: string[] = [];

              for (const c of diff.addCollections) {
                const targetKey = await ensureCollectionChainInsideTx({
                  libraryID,
                  target: c,
                  existingCols,
                  existingColByKey,
                  newlyCreatedByComposite,
                  createdCollectionIds,
                  createdCollectionKeys,
                });
                if (targetKey) {
                  item.addToCollection(resolveCollectionActionArg(libraryID, targetKey));
                  addedKeys.push(targetKey);
                }
              }

              for (const c of diff.removeCollections) {
                if (!c.isNew && c.key) {
                  item.removeFromCollection(resolveCollectionActionArg(libraryID, c.key));
                  removedKeys.push(c.key);
                }
              }

              if (addedKeys.length > 0 || removedKeys.length > 0) {
                undoColItems.push({ itemKey: item.key, addedKeys, removedKeys });
                dirtyKeys.add(item.key);
                appliedOperations += 1;
              }
            }
          }

          // Save every modified item once inside the same atomic transaction
          for (const key of dirtyKeys) {
            const item = itemCache.get(key);
            if (item) {
              await saveItemInsideTx(item);
            }
          }
        });

        if (appliedOperations === 0) {
          return this.failPending(
            existing,
            readOnlyHit
              ? "Cannot apply triage changes because this Zotero library or item is read-only."
              : "No triage changes could be applied (target items may already be up to date).",
          );
        }

        return this.storeUpdated({
          ...existing,
          libraryID,
          status: "committed",
          ...(existing.metadataDiffs
            ? {
                metadataDiffs: existing.metadataDiffs.map((d) => ({
                  ...d,
                  selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
                })),
              }
            : {}),
          ...(existing.tagDiffs
            ? {
                tagDiffs: existing.tagDiffs.map((d) => ({
                  ...d,
                  selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
                })),
              }
            : {}),
          ...(existing.collectionDiffs
            ? {
                collectionDiffs: existing.collectionDiffs.map((d) => ({
                  ...d,
                  selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
                })),
              }
            : {}),
          undoSnapshot: {
            kind: "batch_triage",
            ...(undoMetaItems.length > 0 ? { metadataItems: undoMetaItems } : {}),
            ...(undoTagItems.length > 0 ? { tagItems: undoTagItems } : {}),
            ...(undoColItems.length > 0 ? { collectionItems: undoColItems } : {}),
            ...(createdCollectionIds.length > 0 ? { createdCollectionIds } : {}),
            ...(createdCollectionKeys.length > 0 ? { createdCollectionKeys } : {}),
          },
          appliedCount: appliedOperations,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "create_note" && existing.noteCreate) {
        const spec = existing.noteCreate;
        let resolvedParentId: number | undefined;
        if (!spec.standalone && spec.parentItemKey) {
          const parentItem = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.parentItemKey);
          if (!parentItem || parentItem.deleted) {
            return this.failPending(
              existing,
              `Parent paper "${spec.parentItemKey}" could not be found in this Zotero library.`,
            );
          }
          if (isItemReadOnly(parentItem)) {
            return this.failPending(
              existing,
              "Cannot create child note because this Zotero library is read-only.",
            );
          }
          if (typeof parentItem.id === "number" && parentItem.id > 0) {
            resolvedParentId = parentItem.id;
          }
        }

        let createdNoteId: number | undefined;
        let createdNoteKey: string | undefined;

        await runTransactionWithTagRetry(spec.tags ?? [], async () => {
          const note = new Zotero.Item("note");
          note.libraryID = libraryID;
          if (!spec.standalone && spec.parentItemKey) {
            if (resolvedParentId) {
              (note as Zotero.Item & { parentID?: number }).parentID = resolvedParentId;
            } else {
              note.parentKey = spec.parentItemKey;
            }
          }
          note.setNote(spec.htmlPreview);
          for (const tag of spec.tags ?? []) {
            note.addTag(tag);
          }
          await saveItemInsideTx(note);
          createdNoteId = note.id;
          createdNoteKey = note.key;
        });

        return this.storeUpdated({
          ...existing,
          libraryID,
          status: "committed",
          undoSnapshot: { kind: "create_note", createdNoteId, createdNoteKey },
          appliedCount: 1,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "edit_note" && existing.noteEdit) {
        const edit = existing.noteEdit;
        const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, edit.noteKey);
        if (!note || note.deleted || !note.isNote?.()) {
          return this.failPending(existing, `Note "${edit.noteKey}" could not be found.`);
        }
        if (isItemReadOnly(note)) {
          return this.failPending(
            existing,
            "Cannot edit note because this Zotero library or note is read-only.",
          );
        }

        const currentHtml = String(note.getNote?.() ?? "");
        const chosen = options.selectedOccurrenceIndex ?? edit.selectedOccurrenceIndex;
        const patched = applyNotePatchToHtml(currentHtml, edit.findText, edit.replaceText, chosen);
        if (!patched.ok) {
          return this.failPending(
            existing,
            "Target text was modified since preview. Re-read the note and generate a fresh edit.",
          );
        }

        await runAtomicZoteroTransaction(async () => {
          note.setNote(patched.patchedHtml);
          await saveItemInsideTx(note);
        });

        const updatedDiffLines = computeLineDiff(
          htmlToReadableNoteText(currentHtml),
          htmlToReadableNoteText(patched.patchedHtml),
          2,
        );

        return this.storeUpdated({
          ...existing,
          libraryID,
          status: "committed",
          noteEdit: {
            ...edit,
            selectedOccurrenceIndex: chosen,
            beforeHtml: currentHtml,
            afterHtml: patched.patchedHtml,
            diffLines: updatedDiffLines,
          },
          undoSnapshot: {
            kind: "edit_note",
            noteKey: note.key,
            previousHtml: currentHtml,
          },
          appliedCount: patched.replacedCount,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "import_paper") {
        const targets = (existing.paperImports ?? []).filter((p) =>
          selectedSet ? selectedSet.has(p.id) : p.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one paper to import.");
        }

        const createdIds: number[] = [];
        const createdKeys: string[] = [];
        const createdAttachmentIds: number[] = [];
        const createdCollectionIds: number[] = [];
        const createdCollectionKeys: string[] = [];
        const createdItemRecords: Array<{ spec: ProposedPaperImport; item: Zotero.Item }> = [];

        // Step 1: Atomically create any new collections (including nested subcollections) & bibliographic items.
        // State arrays are reset at the start of the transaction closure so transient SQLite retries stay clean.
        await runAtomicZoteroTransaction(async () => {
          createdIds.length = 0;
          createdKeys.length = 0;
          createdCollectionIds.length = 0;
          createdCollectionKeys.length = 0;
          createdItemRecords.length = 0;
          const existingCols = getAllLibraryCollections(libraryID);
          const existingColByKey = new Map(existingCols.map((c) => [c.key, c]));
          const newlyCreatedColByComposite = new Map<string, { id: number; key: string }>();

          for (const spec of targets) {
            const requestedTargets: ProposedImportCollectionTarget[] =
              spec.collections && spec.collections.length > 0
                ? spec.collections
                : spec.collectionKey || spec.collectionName
                  ? [
                      {
                        key: spec.collectionKey,
                        name: spec.collectionName ?? spec.collectionKey ?? "",
                        isNew: spec.isNewCollection,
                      },
                    ]
                  : [];

            const targetCollectionKeys: string[] = [];
            for (const colTarget of requestedTargets) {
              const resolvedKey = await ensureCollectionChainInsideTx({
                libraryID,
                target: colTarget,
                existingCols,
                existingColByKey,
                newlyCreatedByComposite: newlyCreatedColByComposite,
                createdCollectionIds,
                createdCollectionKeys,
              });
              if (resolvedKey && !targetCollectionKeys.includes(resolvedKey)) {
                targetCollectionKeys.push(resolvedKey);
              }
            }

            const venueStr = spec.venue ? normalizeVenueName(spec.venue) : "";
            const isPreprint =
              (!venueStr || /\barxiv\b|\bbiorxiv\b|\bmedrxiv\b|\bpreprint\b/i.test(venueStr)) &&
              Boolean(
                spec.url?.match(/arxiv\.org|biorxiv\.org|medrxiv\.org/i) ||
                  spec.doi?.toLowerCase().startsWith("10.48550/arxiv"),
              );
            const isConference =
              !isPreprint &&
              /\b(?:proceedings|conference|symposium|workshop|neurips|icml|iclr|cvpr|iccv|eccv|acl|emnlp|naacl|aaai|ijcai|ccs|sp|usenix|ndss|chi|uist|sigcomm|sosp|osdi|icse|fse|ase|kdd|www|sigir|sensys|mobicom|mobisys|ipsn|ubicomp|infocom|nsdi|eurosys|asplos|isca|micro|hpca|dac|icra|iros|rss)\b/i.test(
                venueStr,
              );
            const itemType = isPreprint
              ? "preprint"
              : isConference
                ? "conferencePaper"
                : "journalArticle";

            const item = new Zotero.Item(itemType);
            item.libraryID = libraryID;
            item.setField("title", spec.title);
            if (spec.doi) {
              try {
                item.setField("DOI", spec.doi);
              } catch {
                // Skip if item type omits DOI field
              }
            }
            if (spec.year) item.setField("date", String(spec.year));
            if (venueStr) {
              const venueField =
                itemType === "conferencePaper"
                  ? "proceedingsTitle"
                  : itemType === "preprint"
                    ? "repository"
                    : "publicationTitle";
              try {
                item.setField(venueField, venueStr);
              } catch {
                try {
                  item.setField("publicationTitle", venueStr);
                } catch {
                  // Ignore unsupported venue field
                }
              }
            }
            if (spec.abstractText) item.setField("abstractNote", spec.abstractText);
            if (spec.url || spec.openAccessPdfUrl) {
              item.setField("url", spec.url || spec.openAccessPdfUrl || "");
            }
            if (spec.authors.length > 0 && typeof item.setCreators === "function") {
              const parsedCreators = spec.authors
                .map((full) => parseCreatorName(full))
                .filter((c): c is SerializedCreator => Boolean(c));
              if (parsedCreators.length > 0) {
                item.setCreators(toZoteroCreatorsPayload(parsedCreators));
              }
            }
            for (const colKey of targetCollectionKeys) {
              item.addToCollection(resolveCollectionActionArg(libraryID, colKey));
            }
            await saveItemInsideTx(item);
            createdIds.push(item.id);
            createdKeys.push(item.key);
            createdItemRecords.push({ spec, item });
          }
        });

        const createdItemKeyBySpecId = new Map<string, string>(
          createdItemRecords.map(({ spec, item }) => [spec.id, item.key]),
        );
        const pdfOutcomeBySpecId = new Map<
          string,
          {
            status: "attached" | "unavailable";
            detail: string;
            resolvedUrl?: string;
            attachmentKey?: string;
          }
        >();
        const emitImportProgress = (label: string) => {
          const progressProposal: ApprovalProposal = {
            ...existing,
            status: "applying",
            applyingProgress: label,
            paperImports: (existing.paperImports ?? []).map((p) => {
              const isSelected = selectedSet ? selectedSet.has(p.id) : p.selected !== false;
              const pdfOutcome = pdfOutcomeBySpecId.get(p.id);
              const createdItemKey = createdItemKeyBySpecId.get(p.id);
              return {
                ...p,
                selected: isSelected,
                ...(createdItemKey ? { importedItemKey: createdItemKey } : {}),
                ...(pdfOutcome
                  ? {
                      pdfImportStatus: pdfOutcome.status,
                      pdfImportDetail: pdfOutcome.detail,
                      ...(pdfOutcome.resolvedUrl ? { resolvedPdfUrl: pdfOutcome.resolvedUrl } : {}),
                      ...(pdfOutcome.attachmentKey
                        ? { importedAttachmentKey: pdfOutcome.attachmentKey }
                        : {}),
                    }
                  : {}),
              };
            }),
            updatedAt: Date.now(),
          };
          this.proposals.set(existing.id, progressProposal);
          options.onProgress?.(progressProposal);
        };

        const totalCreated = createdItemRecords.length;
        emitImportProgress(
          `Saved ${totalCreated} ${totalCreated === 1 ? "item" : "items"} — downloading PDFs (0/${totalCreated})…`,
        );

        // Step 2A: Parallel network-only PDF fetching (bounded concurrency of 3, strict 20s cap per paper)
        const downloadedBySpecId = new Map<string, ResolvedPdfDownload | null>();
        const batchSize = 3;
        let fetchedCount = 0;
        for (let i = 0; i < createdItemRecords.length; i += batchSize) {
          const chunk = createdItemRecords.slice(i, i + batchSize);
          await Promise.all(
            chunk.map(async ({ spec }) => {
              const dl = await resolveAndDownloadPdfBytes(spec).catch(() => null);
              downloadedBySpecId.set(spec.id, dl);
              fetchedCount += 1;
              emitImportProgress(`Downloading PDFs (${fetchedCount}/${totalCreated})…`);
            }),
          );
        }

        // Step 2B: Strictly serialized Zotero PDF attachment writes (one item at a time with a hard
        // per-paper timeout ceiling so a stalled Zotero attachment call can never wedge an import).
        let processedCount = 0;
        for (const { spec, item } of createdItemRecords) {
          emitImportProgress(`Attaching PDF (${processedCount + 1}/${totalCreated})…`);
          const outcome = await withTimeout<{
            attached: boolean;
            attachmentId?: number;
            attachmentKey?: string;
            detail: string;
            sourceUrl?: string;
          }>(
            attachDownloadedPdfToZoteroItem(
              item,
              spec,
              downloadedBySpecId.get(spec.id) ?? null,
              libraryID,
            ).catch((attachErr) => ({
              attached: false,
              detail: `Metadata saved, but PDF attach failed: ${formatZoteroError(attachErr)}`,
            })),
            PER_PAPER_ATTACH_CEILING_MS,
            {
              attached: false,
              detail:
                "Metadata saved (PDF attachment timed out; right-click → Find Available PDF in Zotero)",
            },
          );
          if (outcome.attachmentId) {
            createdAttachmentIds.push(outcome.attachmentId);
          }
          pdfOutcomeBySpecId.set(spec.id, {
            status: outcome.attached ? "attached" : "unavailable",
            detail: outcome.detail,
            resolvedUrl: outcome.sourceUrl,
            attachmentKey: outcome.attachmentKey,
          });
          processedCount += 1;
          emitImportProgress(`Attached PDFs (${processedCount}/${totalCreated})…`);
        }

        return this.storeUpdated({
          ...existing,
          status: "committed",
          applyingProgress: undefined,
          paperImports: (existing.paperImports ?? []).map((p) => {
            const isSelected = selectedSet ? selectedSet.has(p.id) : p.selected !== false;
            const pdfOutcome = pdfOutcomeBySpecId.get(p.id);
            const createdItemKey = createdItemKeyBySpecId.get(p.id);
            return {
              ...p,
              selected: isSelected,
              ...(createdItemKey ? { importedItemKey: createdItemKey } : {}),
              ...(pdfOutcome
                ? {
                    pdfImportStatus: pdfOutcome.status,
                    pdfImportDetail: pdfOutcome.detail,
                    ...(pdfOutcome.resolvedUrl ? { resolvedPdfUrl: pdfOutcome.resolvedUrl } : {}),
                    ...(pdfOutcome.attachmentKey
                      ? { importedAttachmentKey: pdfOutcome.attachmentKey }
                      : {}),
                  }
                : {}),
            };
          }),
          undoSnapshot: {
            kind: "import_paper",
            createdItemIds: createdIds,
            createdItemKeys: createdKeys,
            createdAttachmentIds:
              createdAttachmentIds.length > 0 ? createdAttachmentIds : undefined,
            createdCollectionIds:
              createdCollectionIds.length > 0 ? createdCollectionIds : undefined,
            createdCollectionKeys:
              createdCollectionKeys.length > 0 ? createdCollectionKeys : undefined,
          },
          appliedCount: createdIds.length,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "attach_file" && existing.fileAttach) {
        const spec = existing.fileAttach;
        const cachedPayload = this.pendingAttachFileData.get(proposalId);
        let fileBytes = cachedPayload?.bytes ?? null;

        if (!fileBytes && spec.assetId) {
          const lookupStoreKey = cachedPayload?.storeKey ?? spec.targetItemKey ?? "__workspace__";
          const lookupScope: ChatScope =
            cachedPayload?.scope ?? (spec.targetItemKey ? "paper" : "library");
          fileBytes = await chatStoreManager.readStoredMediaBytes(
            lookupStoreKey,
            lookupScope,
            spec.assetId,
            spec.mimeType,
            spec.filename,
            libraryID,
          );
        }

        if (!fileBytes || fileBytes.byteLength === 0) {
          return this.failPending(
            existing,
            `File data for "${spec.filename}" is no longer available in memory. Click "Save to Zotero" on the file card again.`,
          );
        }

        const io = getGlobalIoUtils();
        const pathUtils = getGlobalPathUtils();
        const attachmentsApi = Zotero.Attachments as unknown as {
          importFromFile?: (opts: Record<string, unknown>) => Promise<Zotero.Item>;
        };
        if (
          !io ||
          !pathUtils ||
          typeof Zotero.getTempDirectory !== "function" ||
          typeof attachmentsApi?.importFromFile !== "function"
        ) {
          return this.failPending(
            existing,
            "Zotero file attachment API is unavailable in this environment.",
          );
        }

        let parentItem: Zotero.Item | null = null;
        let createdParentItemId: number | undefined;
        let createdParentItemKey: string | undefined;

        if (!spec.standalone && spec.targetItemKey) {
          const found = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.targetItemKey);
          if (found && !found.deleted && found.isRegularItem?.() && !isInternalItem(found)) {
            if (isItemReadOnly(found)) {
              return this.failPending(
                existing,
                "Target Zotero item is read-only and cannot receive attachments.",
              );
            }
            parentItem = found;
          }
        }

        const safeFilename = sanitizeAttachmentFilename(spec.filename);
        const safeMime = spec.mimeType?.trim() || "application/octet-stream";
        const tag = spec.tag?.trim() || "Prism Generated";

        // Create a dedicated temporary directory so the imported attachment keeps the exact filename & extension
        const tempRoot = Zotero.getTempDirectory();
        const tempSubDir = pathUtils.join(
          tempRoot.path,
          `prism-attach-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        );
        let tempFilePath = tempSubDir;
        let usedSubDir = false;
        if (typeof io.makeDirectory === "function") {
          try {
            await io.makeDirectory(tempSubDir, { ignoreExisting: true, createAncestors: true });
            tempFilePath = pathUtils.join(tempSubDir, safeFilename);
            usedSubDir = true;
          } catch {
            tempFilePath = pathUtils.join(
              tempRoot.path,
              `prism-attach-${Date.now()}-${safeFilename}`,
            );
          }
        } else {
          tempFilePath = pathUtils.join(
            tempRoot.path,
            `prism-attach-${Date.now()}-${safeFilename}`,
          );
        }

        let createdAttachment: Zotero.Item | null = null;
        try {
          if (!parentItem) {
            const docItem = new Zotero.Item("document");
            docItem.libraryID = libraryID;
            const titleWithoutExt = safeFilename.replace(/\.[^.]{1,10}$/, "").trim() || safeFilename;
            docItem.setField("title", titleWithoutExt);
            docItem.setField("date", new Date().toISOString().slice(0, 10));
            docItem.addTag(tag);
            await docItem.saveTx();
            parentItem = docItem;
            createdParentItemId = docItem.id;
            createdParentItemKey = docItem.key;
          }

          await io.write(tempFilePath, fileBytes);
          createdAttachment = await attachmentsApi.importFromFile({
            file: tempFilePath,
            libraryID,
            parentItemID: parentItem.id,
            title: safeFilename,
            contentType: safeMime,
          });
          if (!createdAttachment) {
            throw new Error(`Zotero did not return an attachment item for "${safeFilename}".`);
          }
          createdAttachment.addTag(tag);
          await markImportedAttachmentDirtyForSync(createdAttachment);
        } catch (attachErr) {
          // Clean up any standalone parent item if attachment import failed
          if (createdParentItemId) {
            await eraseZoteroItemsPermanently([createdParentItemId]).catch(() => {});
          }
          throw attachErr;
        } finally {
          if (usedSubDir) {
            await io.remove(tempSubDir, { ignoreAbsent: true, recursive: true }).catch(() => {});
          } else {
            await io.remove(tempFilePath, { ignoreAbsent: true }).catch(() => {});
          }
        }

        return this.storeUpdated({
          ...existing,
          status: "committed",
          applyingProgress: undefined,
          fileAttach: {
            ...spec,
            attachedItemKey: createdAttachment.key,
            ...(createdParentItemKey ? { createdParentItemKey } : {}),
          },
          undoSnapshot: {
            kind: "attach_file",
            createdAttachmentId: createdAttachment.id,
            createdAttachmentKey: createdAttachment.key,
            ...(createdParentItemId ? { createdParentItemId } : {}),
            ...(createdParentItemKey ? { createdParentItemKey } : {}),
          },
          appliedCount: 1,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "read_tool_call" && existing.readToolCall) {
        return this.storeUpdated({
          ...existing,
          status: "committed",
          appliedCount: 1,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "mcp_tool_call" && existing.mcpToolCall) {
        const spec = existing.mcpToolCall;
        const exec = await mcpClientManager.executeToolDirect(
          spec.serverId,
          spec.toolName,
          spec.parsedArguments,
        );
        return this.storeUpdated({
          ...existing,
          status: "committed",
          mcpToolCall: {
            ...spec,
            resultContent: exec.text,
            isError: exec.isError,
            ...(exec.oauthReconnect ? { oauthReconnect: exec.oauthReconnect } : {}),
          },
          appliedCount: 1,
          error: exec.isError ? exec.text : undefined,
          updatedAt: Date.now(),
        });
      }

      return existing;
    } catch (err) {
      logger.error(err, `Failed committing Prism proposal ${proposalId}`);
      return this.failPending(existing, formatZoteroError(err));
    }
  }

  public rejectProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
  ): ApprovalProposal | null {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) {
      return annotationManager.rejectAnnotationProposal(proposalId, fallbackProposal);
    }
    if (existing.kind === "create_annotations") {
      return annotationManager.rejectAnnotationProposal(proposalId, existing);
    }
    return this.storeUpdated({
      ...existing,
      status: "rejected",
      error: undefined,
      updatedAt: Date.now(),
    });
  }

  /**
   * Unified one-click atomic Undo for every committed mutation kind (`FR-7.1`).
   */
  public async undoProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
    libraryIDOverride?: number,
  ): Promise<ApprovalProposal | null> {
    if (this.inFlightProposalIds.has(proposalId)) {
      return this.proposals.get(proposalId) ?? fallbackProposal ?? null;
    }
    const preCheck = this.proposals.get(proposalId) ?? fallbackProposal;
    if (preCheck && preCheck.status !== "committed") {
      return preCheck;
    }
    this.inFlightProposalIds.add(proposalId);
    try {
      return await this.undoProposalInternal(proposalId, fallbackProposal, libraryIDOverride);
    } finally {
      this.inFlightProposalIds.delete(proposalId);
    }
  }

  private async undoProposalInternal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
    libraryIDOverride?: number,
  ): Promise<ApprovalProposal | null> {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) {
      return annotationManager.undoAnnotationProposal(proposalId, fallbackProposal);
    }
    if (existing.kind === "create_annotations") {
      return annotationManager.undoAnnotationProposal(proposalId, existing);
    }

    const snap = existing.undoSnapshot;
    if (!snap) {
      return this.storeUpdated({
        ...existing,
        error: "Undo snapshot is unavailable for this action.",
        updatedAt: Date.now(),
      });
    }

    const libraryID = existing.libraryID ?? libraryIDOverride ?? Zotero.Libraries.userLibraryID;

    try {
      if (snap.kind === "update_metadata") {
        const resolved: Array<{
          item: Zotero.Item;
          previousFields: Record<string, string>;
          previousItemType?: string;
          previousCreators?: SerializedCreator[];
        }> = [];
        for (const entry of snap.items) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, entry.itemKey);
          if (item && !item.deleted) {
            resolved.push({
              item,
              previousFields: entry.previousFields,
              previousItemType: entry.previousItemType,
              previousCreators: entry.previousCreators,
            });
          }
        }
        await runAtomicZoteroTransaction(async () => {
          for (const { item, previousFields, previousItemType, previousCreators } of resolved) {
            if (previousItemType) {
              const resolvedType = resolveValidRegularItemType(previousItemType);
              const setTypeFn = (item as Zotero.Item & { setType?: (typeID: number) => void })
                .setType;
              if (
                resolvedType &&
                typeof resolvedType.id === "number" &&
                typeof setTypeFn === "function"
              ) {
                try {
                  setTypeFn.call(item, resolvedType.id);
                } catch {
                  // Non-fatal
                }
              }
            }
            for (const [field, val] of Object.entries(previousFields)) {
              try {
                item.setField(field, val);
              } catch {
                // Skip non-applicable field
              }
            }
            if (previousCreators && typeof item.setCreators === "function") {
              try {
                item.setCreators(toZoteroCreatorsPayload(previousCreators));
              } catch {
                // Non-fatal
              }
            }
            await saveItemInsideTx(item);
          }
        });
      } else if (snap.kind === "batch_triage") {
        const restoredTags = (snap.tagItems ?? []).flatMap((entry) => entry.removedTags);
        await runTransactionWithTagRetry(restoredTags, async () => {
          const itemCache = new Map<string, Zotero.Item>();
          const dirtyKeys = new Set<string>();
          const loadItem = async (key: string): Promise<Zotero.Item | null> => {
            if (itemCache.has(key)) return itemCache.get(key) ?? null;
            const fetched = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
            if (!fetched || fetched.deleted) return null;
            itemCache.set(key, fetched);
            return fetched;
          };

          for (const entry of snap.metadataItems ?? []) {
            const item = await loadItem(entry.itemKey);
            if (!item) continue;
            if (entry.previousItemType) {
              const resolvedType = resolveValidRegularItemType(entry.previousItemType);
              const setTypeFn = (item as Zotero.Item & { setType?: (typeID: number) => void })
                .setType;
              if (
                resolvedType &&
                typeof resolvedType.id === "number" &&
                typeof setTypeFn === "function"
              ) {
                try {
                  setTypeFn.call(item, resolvedType.id);
                } catch {
                  // Non-fatal
                }
              }
            }
            for (const [field, val] of Object.entries(entry.previousFields)) {
              try {
                item.setField(field, val);
              } catch {
                // Skip non-applicable field
              }
            }
            if (entry.previousCreators && typeof item.setCreators === "function") {
              try {
                item.setCreators(toZoteroCreatorsPayload(entry.previousCreators));
              } catch {
                // Non-fatal
              }
            }
            dirtyKeys.add(item.key);
          }

          for (const entry of snap.tagItems ?? []) {
            const item = await loadItem(entry.itemKey);
            if (!item) continue;
            for (const t of entry.addedTags) item.removeTag(t);
            for (const t of entry.removedTags) item.addTag(t);
            dirtyKeys.add(item.key);
          }

          for (const entry of snap.collectionItems ?? []) {
            const item = await loadItem(entry.itemKey);
            if (!item) continue;
            for (const k of entry.addedKeys) {
              item.removeFromCollection(resolveCollectionActionArg(libraryID, k));
            }
            for (const k of entry.removedKeys) {
              item.addToCollection(resolveCollectionActionArg(libraryID, k));
            }
            dirtyKeys.add(item.key);
          }

          for (const key of dirtyKeys) {
            const item = itemCache.get(key);
            if (item) {
              await saveItemInsideTx(item);
            }
          }
        });

        const colIds = new Set<number>([...(snap.createdCollectionIds ?? [])].reverse());
        if (colIds.size === 0) {
          for (const k of [...(snap.createdCollectionKeys ?? [])].reverse()) {
            const col = Zotero.Collections.getByLibraryAndKey(libraryID, k);
            if (col && typeof col === "object" && !col.deleted) {
              colIds.add(col.id);
            }
          }
        }
        for (const cid of colIds) {
          try {
            const col = Zotero.Collections.get(cid);
            if (col && typeof col === "object" && !col.deleted) {
              await col.eraseTx?.();
            }
          } catch {
            // Non-fatal collection cleanup error
          }
        }
      } else if (snap.kind === "manage_tags") {
        const restoredTags = snap.items.flatMap((entry) => entry.removedTags);
        await runTransactionWithTagRetry(restoredTags, async () => {
          for (const entry of snap.items) {
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, entry.itemKey);
            if (!item || item.deleted) continue;
            for (const t of entry.addedTags) item.removeTag(t);
            for (const t of entry.removedTags) item.addTag(t);
            await saveItemInsideTx(item);
          }
        });
      } else if (snap.kind === "assign_collections") {
        const resolved: Array<{ item: Zotero.Item; addedKeys: string[]; removedKeys: string[] }> = [];
        for (const entry of snap.items) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, entry.itemKey);
          if (item && !item.deleted) resolved.push({ item, ...entry });
        }
        await runAtomicZoteroTransaction(async () => {
          for (const { item, addedKeys, removedKeys } of resolved) {
            for (const k of addedKeys) {
              item.removeFromCollection(resolveCollectionActionArg(libraryID, k));
            }
            for (const k of removedKeys) {
              item.addToCollection(resolveCollectionActionArg(libraryID, k));
            }
            await saveItemInsideTx(item);
          }
        });
        // Also remove any brand-new collections created solely by this assignment (children before parents)
        const colIds = new Set<number>([...(snap.createdCollectionIds ?? [])].reverse());
        if (colIds.size === 0) {
          for (const k of [...(snap.createdCollectionKeys ?? [])].reverse()) {
            const col = Zotero.Collections.getByLibraryAndKey(libraryID, k);
            if (col && typeof col === "object" && !col.deleted) {
              colIds.add(col.id);
            }
          }
        }
        for (const cid of colIds) {
          try {
            const col = Zotero.Collections.get(cid);
            if (col && typeof col === "object" && !col.deleted) {
              await col.eraseTx?.();
            }
          } catch {
            // Non-fatal collection cleanup error
          }
        }
      } else if (snap.kind === "create_note") {
        let targetId: number | undefined;
        if (snap.createdNoteKey) {
          const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, snap.createdNoteKey);
          if (note && (!note.isNote || note.isNote())) targetId = note.id;
        }
        if (!targetId && snap.createdNoteId) {
          const raw = await (
            (Zotero.Items as unknown as { getAsync?: (id: number) => Promise<Zotero.Item | false | undefined> })
              .getAsync?.(snap.createdNoteId) ?? Promise.resolve(Zotero.Items.get(snap.createdNoteId))
          );
          if (raw && typeof raw === "object" && (!raw.isNote || raw.isNote())) {
            targetId = raw.id;
          }
        }
        if (targetId) {
          await eraseZoteroItemsPermanently([targetId]);
        }
      } else if (snap.kind === "edit_note") {
        const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, snap.noteKey);
        if (note && !note.deleted && note.isNote?.()) {
          await runAtomicZoteroTransaction(async () => {
            note.setNote(snap.previousHtml);
            await saveItemInsideTx(note);
          });
        }
      } else if (snap.kind === "import_paper") {
        const idsToErase = new Set<number>([
          ...(snap.createdAttachmentIds ?? []),
          ...(snap.createdItemIds ?? []),
        ]);
        if ((snap.createdItemIds ?? []).length === 0) {
          for (const k of snap.createdItemKeys ?? []) {
            const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, k);
            if (it) idsToErase.add(it.id);
          }
        }
        const eraseList = Array.from(idsToErase);
        if (eraseList.length > 0) {
          await eraseZoteroItemsPermanently(eraseList);
        }
        // Also remove any brand-new collections created solely by this import batch (children before parents)
        const colIds = new Set<number>([...(snap.createdCollectionIds ?? [])].reverse());
        if (colIds.size === 0) {
          for (const k of [...(snap.createdCollectionKeys ?? [])].reverse()) {
            const col = Zotero.Collections.getByLibraryAndKey(libraryID, k);
            if (col && typeof col === "object" && !col.deleted) {
              colIds.add(col.id);
            }
          }
        }
        for (const cid of colIds) {
          try {
            const col = Zotero.Collections.get(cid);
            if (col && typeof col === "object" && !col.deleted) {
              await col.eraseTx?.();
            }
          } catch {
            // Non-fatal collection cleanup error
          }
        }
      } else if (snap.kind === "attach_file") {
        const idsToErase: number[] = [];
        if (typeof snap.createdAttachmentId === "number") {
          idsToErase.push(snap.createdAttachmentId);
        } else if (snap.createdAttachmentKey) {
          const att = await Zotero.Items.getByLibraryAndKeyAsync(
            libraryID,
            snap.createdAttachmentKey,
          );
          if (att && !att.deleted) idsToErase.push(att.id);
        }
        if (typeof snap.createdParentItemId === "number") {
          idsToErase.push(snap.createdParentItemId);
        } else if (snap.createdParentItemKey) {
          const parent = await Zotero.Items.getByLibraryAndKeyAsync(
            libraryID,
            snap.createdParentItemKey,
          );
          if (parent && !parent.deleted) idsToErase.push(parent.id);
        }
        if (idsToErase.length > 0) {
          await eraseZoteroItemsPermanently(idsToErase);
        }
      }

      return this.storeUpdated({
        ...existing,
        status: "undone",
        ...(existing.kind === "import_paper" && existing.paperImports
          ? {
              paperImports: existing.paperImports.map((p) => ({
                ...p,
                importedItemKey: undefined,
                importedAttachmentKey: undefined,
              })),
            }
          : {}),
        ...(existing.kind === "attach_file" && existing.fileAttach
          ? {
              fileAttach: {
                ...existing.fileAttach,
                attachedItemKey: undefined,
                createdParentItemKey: undefined,
              },
            }
          : {}),
        undoSnapshot: undefined,
        error: undefined,
        updatedAt: Date.now(),
      });
    } catch (err) {
      logger.error(err, `Failed undoing Prism proposal ${proposalId}`);
      return this.storeUpdated({
        ...existing,
        error: formatZoteroError(err),
        updatedAt: Date.now(),
      });
    }
  }

  private failPending(proposal: ApprovalProposal, message: string): ApprovalProposal {
    return this.storeUpdated({
      ...proposal,
      status: "pending",
      error: message,
      updatedAt: Date.now(),
    });
  }

  private storeUpdated(proposal: ApprovalProposal): ApprovalProposal {
    this.proposals.set(proposal.id, proposal);
    return proposal;
  }

  public destroy(): void {
    this.proposals.clear();
  }
}

export const libraryMutationManager = new LibraryMutationManager();
