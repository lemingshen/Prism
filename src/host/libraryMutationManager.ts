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
  buildSafePdfBaseName,
  computeEffectiveTagChanges,
  computeLineDiff,
  deriveCandidatePdfUrls,
  diffMetadataFields,
  extractArxivPdfFromAtomXml,
  extractBytesFromHttpResponse,
  extractPdfUrlsFromHtml,
  findNotePatchOccurrences,
  getNonPaperUrlReason,
  htmlToReadableNoteText,
  inspectDownloadedPdfIsPaper,
  isLikelyNonPaperPdfUrl,
  normalizeDoi,
  normalizeVenueName,
  parseEuropePmcPdfUrls,
  parseSemanticScholarPdfUrls,
  renderMarkdownToZoteroNoteHtml,
  resolvePaperImportCollections,
} from "../core/libraryMutations";
import type {
  ApprovalProposal,
  CitationAnchor,
  ProposedCollectionDiff,
  ProposedCollectionRef,
  ProposedImportCollectionTarget,
  ProposedMcpToolCall,
  ProposedMetadataDiff,
  ProposedPaperImport,
  ProposedTagDiff,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { annotationManager } from "./annotationManager";
import { PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { logger } from "./logger";
import { mcpClientManager } from "./mcpClientManager";
import {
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
      item.hasTag?.(PRISM_CHAT_STORE_TAG) || item.hasTag?.(PRISM_WORKSPACE_TAG),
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
): Promise<{ attached: boolean; attachmentId?: number; detail: string; sourceUrl?: string }> {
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
            attachment = await attachmentsApi.importFromFile({
              file: tempPath,
              libraryID,
              parentItemID: item.id,
              title: "Full Text PDF",
              contentType: "application/pdf",
              fileBaseName,
            });
          } finally {
            await io.remove(tempPath, { ignoreAbsent: true }).catch(() => {});
          }
        } else if (typeof attachmentsApi.importFromURL === "function") {
          attachment = await attachmentsApi.importFromURL({
            libraryID,
            url: downloaded.finalUrl,
            parentItemID: item.id,
            title: "Full Text PDF",
            contentType: "application/pdf",
            fileBaseName,
          });
        }

        if (attachment) {
          const host = extractHostnameLabel(downloaded.finalUrl);
          return {
            attached: true,
            attachmentId: attachment.id,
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
          const attachment = await attachmentsApi.importFromFile({
            file: tempPath,
            libraryID,
            parentItemID: item.id,
            title: "Full Text PDF",
            contentType: "application/pdf",
            fileBaseName,
          });
          if (attachment) {
            return {
              attached: true,
              attachmentId: attachment.id,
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
                const itemsApi = Zotero.Items as unknown as { eraseTx?: (ids: number[]) => Promise<void> };
                if (typeof itemsApi.eraseTx === "function") {
                  await itemsApi.eraseTx([nativeAtt.id]);
                } else {
                  nativeAtt.deleted = true;
                  await nativeAtt.saveTx?.();
                }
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

function getAllUserCollections(): Array<{
  id: number;
  key: string;
  name: string;
  parentKey?: string;
}> {
  if (typeof Zotero === "undefined") return [];
  const out: Array<{ id: number; key: string; name: string; parentKey?: string }> = [];
  try {
    const cols = Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID, true) ?? [];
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

function resolveCollectionInput(
  rawList: string[] | undefined,
  allCols: Array<{ id: number; key: string; name: string }>,
): ProposedCollectionRef[] {
  const out: ProposedCollectionRef[] = [];
  const seen = new Set<string>();
  for (const raw of rawList ?? []) {
    const cleaned = String(raw ?? "").trim();
    if (!cleaned) continue;
    const match =
      allCols.find((c) => c.key === cleaned) ??
      allCols.find((c) => c.name.toLowerCase() === cleaned.toLowerCase());
    if (match && !seen.has(match.key)) {
      seen.add(match.key);
      out.push({ key: match.key, name: match.name });
    }
  }
  return out;
}

function getVenueFieldForItem(item: Zotero.Item): string {
  const itemType = String(item.itemType ?? "").toLowerCase();
  if (itemType === "conferencepaper") return "proceedingsTitle";
  if (itemType === "booksection") return "bookTitle";
  return "publicationTitle";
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

class LibraryMutationManager {
  private readonly proposals = new Map<string, ApprovalProposal>();

  public getProposal(id: string): ApprovalProposal | undefined {
    return this.proposals.get(id);
  }

  /**
   * Lists existing library tags & collections so the agent can auto-tag papers using the user's
   * taxonomy and assign existing collections accurately (`FR-7.2`).
   */
  public async getLibraryTaxonomy(): Promise<{
    collections: Array<{ key: string; name: string; parentKey?: string; itemCount: number }>;
    tags: Array<{ name: string; count: number }>;
  }> {
    if (typeof Zotero === "undefined") {
      return { collections: [], tags: [] };
    }
    const libraryID = Zotero.Libraries.userLibraryID;
    const collections: Array<{ key: string; name: string; parentKey?: string; itemCount: number }> = [];
    try {
      const cols = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
      for (const col of cols) {
        if (!col || col.deleted) continue;
        const parentCol = col.parentID ? Zotero.Collections.get(col.parentID) : false;
        const children = (col.getChildItems?.(false) ?? []).filter(
          (it) => it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it),
        );
        collections.push({
          key: col.key,
          name: col.name,
          parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
          itemCount: children.length,
        });
      }
    } catch {
      // Non-fatal
    }

    const tagCounts = new Map<string, number>();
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
      for (const it of allTop) {
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalItem(it)) continue;
        for (const t of it.getTags?.() ?? []) {
          if (!t.tag || t.tag.startsWith("_ai_")) continue;
          tagCounts.set(t.tag, (tagCounts.get(t.tag) ?? 0) + 1);
        }
      }
    } catch {
      // Non-fatal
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
  }): Promise<
    Array<{
      itemKey: string;
      title: string;
      issues: string[];
      current: Record<string, string>;
      suggested?: { source: string; fields: Record<string, string> };
    }>
  > {
    if (typeof Zotero === "undefined") return [];
    const libraryID = Zotero.Libraries.userLibraryID;
    const limit = Math.min(20, Math.max(1, input.limit ?? 10));
    const items: Zotero.Item[] = [];

    if (input.itemKeys && input.itemKeys.length > 0) {
      for (const key of input.itemKeys.slice(0, limit)) {
        const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
        if (it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it)) {
          items.push(it);
        }
      }
    } else if (input.collectionKey) {
      const col = Zotero.Collections.getByLibraryAndKey(libraryID, input.collectionKey);
      if (col && typeof col === "object") {
        for (const it of (col.getChildItems?.(false) ?? []).slice(0, limit * 2)) {
          if (it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it)) {
            items.push(it);
          }
        }
      }
    }

    const report = [];

    for (const item of items.slice(0, limit)) {
      const venueField = getVenueFieldForItem(item);
      const fieldsToAudit = ["title", "date", venueField, "DOI", "abstractNote", "volume", "issue", "pages"];
      const current = readItemEditableFields(item, fieldsToAudit);
      const issues: string[] = [];
      if (!current.DOI) issues.push("Missing DOI");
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
          const mappedFields = { ...ext.fields };
          if (mappedFields.publicationTitle && venueField !== "publicationTitle") {
            mappedFields[venueField] = mappedFields.publicationTitle;
            delete mappedFields.publicationTitle;
          }
          suggested = { source: ext.source, fields: mappedFields };
        }
      }

      report.push({
        itemKey: item.key,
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
    updates: Array<{
      itemKey: string;
      fields?: Record<string, string>;
      autoLookupExternal?: boolean;
      overwriteExisting?: boolean;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = Zotero.Libraries.userLibraryID;
    const diffs: ProposedMetadataDiff[] = [];

    for (const spec of input.updates.slice(0, 25)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;

      const paperTitle = String(item.getField?.("title") ?? "Untitled").trim();
      const venueField = getVenueFieldForItem(item);
      const mergedProposed: Record<string, string> = {};
      const sources: string[] = [];

      if (spec.autoLookupExternal) {
        const creators = item.getCreators?.() ?? [];
        const ext = await lookupExternalMetadataRepair({
          doi: String(item.getField?.("DOI") ?? "").trim() || undefined,
          title: paperTitle,
          firstAuthorLastName: creators[0]?.lastName || undefined,
        });
        if (ext) {
          Object.assign(mergedProposed, ext.fields);
          if (mergedProposed.publicationTitle && venueField !== "publicationTitle") {
            mergedProposed[venueField] = mergedProposed.publicationTitle;
            delete mergedProposed.publicationTitle;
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
        if (existingVenue && !mergedProposed[venueField]) {
          const norm = normalizeVenueName(existingVenue);
          if (norm !== existingVenue) {
            mergedProposed[venueField] = norm;
            sources.push("Normalized");
          }
        }
      }

      if (spec.fields && typeof spec.fields === "object") {
        for (const [k, v] of Object.entries(spec.fields)) {
          if (typeof v === "string" && v.trim()) {
            const targetKey = k === "publicationTitle" ? venueField : k;
            mergedProposed[targetKey] = v.trim();
          }
        }
        if (sources.length === 0) sources.push("Proposed");
      }

      const candidateKeys = Object.keys(mergedProposed);
      if (candidateKeys.length === 0) continue;

      const currentFields = readItemEditableFields(item, candidateKeys);
      const changes = diffMetadataFields(currentFields, mergedProposed, {
        overwriteExisting: spec.overwriteExisting ?? Boolean(spec.fields),
      });
      if (changes.length === 0) continue;

      diffs.push({
        id: `meta-${createUuid().slice(0, 10)}`,
        itemKey: item.key,
        paperTitle,
        source: sources.join(" · ") || undefined,
        changes,
        selected: true,
      });
    }

    if (diffs.length === 0) {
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
      items: [],
      metadataDiffs: diffs,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 1 (`propose()`): `manage_tags` (`FR-7.1` & `FR-7.2`).
   */
  public async proposeManageTags(input: {
    summary?: string;
    changes: Array<{
      itemKey: string;
      addTags?: string[];
      removeTags?: string[];
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = Zotero.Libraries.userLibraryID;
    const diffs: ProposedTagDiff[] = [];

    for (const spec of input.changes.slice(0, 30)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || isInternalItem(item)) continue;
      const existingTags = (item.getTags?.() ?? [])
        .map((t) => t.tag)
        .filter((t) => Boolean(t) && !t.startsWith("_ai_"));
      const effective = computeEffectiveTagChanges(existingTags, spec.addTags, spec.removeTags);
      if (effective.addTags.length === 0 && effective.removeTags.length === 0) continue;

      diffs.push({
        id: `tag-${createUuid().slice(0, 10)}`,
        itemKey: item.key,
        paperTitle: String(item.getField?.("title") ?? "Untitled").trim(),
        existingTags,
        addTags: effective.addTags,
        removeTags: effective.removeTags,
        reason: spec.reason?.trim() || undefined,
        selected: true,
      });
    }

    if (diffs.length === 0) {
      return { error: "All requested tags are already in the desired state." };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "manage_tags",
      title: `Update Tags (${diffs.length} ${diffs.length === 1 ? "paper" : "papers"})`,
      summary:
        input.summary?.trim() ||
        `Apply tag additions/removals across ${diffs.length} Zotero item${diffs.length === 1 ? "" : "s"}.`,
      status: "pending",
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
    assignments: Array<{
      itemKey: string;
      addCollections?: string[];
      removeCollections?: string[];
      reason?: string;
    }>;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const libraryID = Zotero.Libraries.userLibraryID;
    const allCols = getAllUserCollections();
    const diffs: ProposedCollectionDiff[] = [];

    for (const spec of input.assignments.slice(0, 30)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, spec.itemKey);
      if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;

      const existingColKeys = new Set<string>();
      for (const cid of item.getCollections?.() ?? []) {
        const col = Zotero.Collections.get(cid);
        if (col && !col.deleted) existingColKeys.add(col.key);
      }

      const addRefs = resolveCollectionInput(spec.addCollections, allCols).filter(
        (c) => !existingColKeys.has(c.key),
      );
      const removeRefs = resolveCollectionInput(spec.removeCollections, allCols).filter((c) =>
        existingColKeys.has(c.key),
      );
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

    if (diffs.length === 0) {
      return {
        error:
          "No effective collection changes found (verify collection keys/names with `list_library_taxonomy`).",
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
      items: [],
      collectionDiffs: diffs,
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
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") return { error: "Zotero host unavailable." };
    const markdown = input.markdown.trim();
    if (!markdown) return { error: "Note Markdown content cannot be empty." };

    const libraryID = Zotero.Libraries.userLibraryID;
    let parentKey: string | undefined;
    let parentTitle: string | undefined;
    if (!input.standalone && input.parentItemKey) {
      const parent = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, input.parentItemKey);
      if (parent && !parent.deleted && !isInternalItem(parent)) {
        const regular = parent.isAttachment?.() && parent.parentItem ? parent.parentItem : parent;
        parentKey = regular.key;
        parentTitle = String(regular.getField?.("title") ?? "Untitled paper").trim();
      }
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
    const committed = await this.commitProposal(proposed.proposal.id, {});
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
   * Reads a Zotero note cleanly so the agent can inspect its exact text before calling `edit_note` (`FR-7.3`).
   */
  public async readNoteByKey(noteKey: string): Promise<{
    noteKey: string;
    title: string;
    parentItemKey?: string;
    parentPaperTitle?: string;
    text: string;
    html: string;
    tags: string[];
  } | null> {
    if (typeof Zotero === "undefined") return null;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, noteKey);
    if (!item || item.deleted || !item.isNote?.() || isInternalItem(item)) {
      return null;
    }
    const html = String(item.getNote?.() ?? "");
    const text = htmlToReadableNoteText(html);
    const title =
      String((item as unknown as { getNoteTitle?: () => string }).getNoteTitle?.() ?? "").trim() ||
      text.split("\n")[0]?.slice(0, 80) ||
      "Untitled Note";
    const parent = item.parentItem && !item.parentItem.deleted ? item.parentItem : null;
    return {
      noteKey: item.key,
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
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    const noteInfo = await this.readNoteByKey(input.noteKey);
    if (!noteInfo) {
      return { error: `Zotero note "${input.noteKey}" was not found or is not editable.` };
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
    papers: Array<{
      doi?: string;
      title?: string;
      authors?: string[];
      year?: number;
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
    const libraryID = Zotero.Libraries.userLibraryID;
    const allCols = getAllUserCollections();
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
      let year = spec.year;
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
      items: [],
      paperImports: imports,
      createdAt: now,
      updatedAt: now,
    };
    this.proposals.set(proposal.id, proposal);
    return { proposal };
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

    const libraryID = Zotero.Libraries.userLibraryID;
    const selectedSet = options.selectedItemIds ? new Set(options.selectedItemIds) : null;

    try {
      if (existing.kind === "update_metadata") {
        const targets = (existing.metadataDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one metadata update before approving.");
        }

        const previousItems: Array<{ itemKey: string; previousFields: Record<string, string> }> = [];
        let changedFieldCount = 0;

        await runAtomicZoteroTransaction(async () => {
          previousItems.length = 0;
          changedFieldCount = 0;
          for (const diff of targets) {
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
            if (!item || item.deleted) continue;
            const prevFields: Record<string, string> = {};
            for (const ch of diff.changes) {
              try {
                prevFields[ch.field] = String(item.getField?.(ch.field) ?? "");
                item.setField(ch.field, ch.after);
                changedFieldCount += 1;
              } catch (err) {
                logger.debug(`Skipped unsupported Zotero field "${ch.field}": ${String(err)}`);
              }
            }
            previousItems.push({ itemKey: item.key, previousFields: prevFields });
            await saveItemInsideTx(item);
          }
        });

        return this.storeUpdated({
          ...existing,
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
        const targets = (existing.tagDiffs ?? []).filter((d) =>
          selectedSet ? selectedSet.has(d.id) : d.selected !== false,
        );
        if (targets.length === 0) {
          return this.failPending(existing, "Select at least one paper before approving.");
        }

        const undoItems: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }> = [];
        const allAddedTags = targets.flatMap((diff) => diff.addTags);

        await runTransactionWithTagRetry(allAddedTags, async () => {
          undoItems.length = 0;
          for (const diff of targets) {
            // Re-fetch fresh Zotero.Item inside retry closure so rolled-back mutations never linger
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
            if (!item || item.deleted) continue;
            const added: string[] = [];
            const removed: string[] = [];
            for (const t of diff.addTags) {
              if (!item.hasTag?.(t)) {
                item.addTag(t);
                added.push(t);
              }
            }
            for (const t of diff.removeTags) {
              if (item.hasTag?.(t)) {
                item.removeTag(t);
                removed.push(t);
              }
            }
            undoItems.push({ itemKey: item.key, addedTags: added, removedTags: removed });
            await saveItemInsideTx(item);
          }
        });

        return this.storeUpdated({
          ...existing,
          status: "committed",
          tagDiffs: (existing.tagDiffs ?? []).map((d) => ({
            ...d,
            selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
          })),
          undoSnapshot: { kind: "manage_tags", items: undoItems },
          appliedCount: undoItems.length,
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

        await runAtomicZoteroTransaction(async () => {
          undoItems.length = 0;
          for (const diff of targets) {
            const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, diff.itemKey);
            if (!item || item.deleted) continue;
            const addedKeys: string[] = [];
            const removedKeys: string[] = [];
            for (const c of diff.addCollections) {
              item.addToCollection(c.key);
              addedKeys.push(c.key);
            }
            for (const c of diff.removeCollections) {
              item.removeFromCollection(c.key);
              removedKeys.push(c.key);
            }
            undoItems.push({ itemKey: item.key, addedKeys, removedKeys });
            await saveItemInsideTx(item);
          }
        });

        return this.storeUpdated({
          ...existing,
          status: "committed",
          collectionDiffs: (existing.collectionDiffs ?? []).map((d) => ({
            ...d,
            selected: selectedSet ? selectedSet.has(d.id) : d.selected !== false,
          })),
          undoSnapshot: { kind: "assign_collections", items: undoItems },
          appliedCount: undoItems.length,
          error: undefined,
          updatedAt: Date.now(),
        });
      }

      if (existing.kind === "create_note" && existing.noteCreate) {
        const spec = existing.noteCreate;
        let createdNoteId: number | undefined;
        let createdNoteKey: string | undefined;

        await runTransactionWithTagRetry(spec.tags ?? [], async () => {
          const note = new Zotero.Item("note");
          note.libraryID = libraryID;
          if (!spec.standalone && spec.parentItemKey) {
            note.parentKey = spec.parentItemKey;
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
          const existingCols = getAllUserCollections();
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
              let resolvedKey = colTarget.key;
              if (!resolvedKey && colTarget.name.trim()) {
                const cleanName = colTarget.name.trim();
                const lower = cleanName.toLowerCase();
                const parentKey = colTarget.parentKey?.trim() || "";
                const composite = `${parentKey}::${lower}`;

                const matchedExisting = existingCols.find(
                  (c) =>
                    c.name.toLowerCase() === lower &&
                    (!parentKey || c.parentKey === parentKey),
                );
                if (matchedExisting) {
                  resolvedKey = matchedExisting.key;
                } else if (newlyCreatedColByComposite.has(composite)) {
                  resolvedKey = newlyCreatedColByComposite.get(composite)!.key;
                } else if (typeof Zotero.Collection === "function") {
                  const parentColObj = parentKey ? existingColByKey.get(parentKey) : undefined;
                  const col = new Zotero.Collection({
                    libraryID,
                    name: cleanName,
                    ...(parentColObj ? { parentID: parentColObj.id } : {}),
                  } as never);
                  col.name = cleanName;
                  if (parentColObj) {
                    (col as unknown as { parentID?: number | false }).parentID = parentColObj.id;
                  }
                  await saveItemInsideTx(col as unknown as Zotero.Item);
                  resolvedKey = col.key;
                  newlyCreatedColByComposite.set(composite, { id: col.id, key: col.key });
                  existingColByKey.set(col.key, {
                    id: col.id,
                    key: col.key,
                    name: cleanName,
                    parentKey: parentKey || undefined,
                  });
                  createdCollectionIds.push(col.id);
                  createdCollectionKeys.push(col.key);
                }
              }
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
              item.setCreators(
                spec.authors.map((full) => {
                  const parts = full.trim().split(/\s+/);
                  const lastName = parts.pop() || full;
                  const firstName = parts.join(" ");
                  return { creatorType: "author", firstName, lastName };
                }),
              );
            }
            for (const colKey of targetCollectionKeys) {
              item.addToCollection(colKey);
            }
            await saveItemInsideTx(item);
            createdIds.push(item.id);
            createdKeys.push(item.key);
            createdItemRecords.push({ spec, item });
          }
        });

        const pdfOutcomeBySpecId = new Map<
          string,
          { status: "attached" | "unavailable"; detail: string; resolvedUrl?: string }
        >();
        const emitImportProgress = (label: string) => {
          options.onProgress?.({
            ...existing,
            status: "applying",
            applyingProgress: label,
            paperImports: (existing.paperImports ?? []).map((p) => {
              const isSelected = selectedSet ? selectedSet.has(p.id) : p.selected !== false;
              const pdfOutcome = pdfOutcomeBySpecId.get(p.id);
              return {
                ...p,
                selected: isSelected,
                ...(pdfOutcome
                  ? {
                      pdfImportStatus: pdfOutcome.status,
                      pdfImportDetail: pdfOutcome.detail,
                      ...(pdfOutcome.resolvedUrl ? { resolvedPdfUrl: pdfOutcome.resolvedUrl } : {}),
                    }
                  : {}),
              };
            }),
            updatedAt: Date.now(),
          });
        };

        const totalCreated = createdItemRecords.length;
        emitImportProgress(
          `Saved ${totalCreated} ${totalCreated === 1 ? "item" : "items"} — downloading PDFs (0/${totalCreated})…`,
        );

        // Step 2A: Parallel network-only PDF fetching (bounded concurrency of 3, strict 16s cap per paper)
        const downloadedBySpecId = new Map<string, ResolvedPdfDownload | null>();
        const batchSize = 3;
        let fetchedCount = 0;
        for (let i = 0; i < createdItemRecords.length; i += batchSize) {
          const chunk = createdItemRecords.slice(i, i + batchSize);
          await Promise.all(
            chunk.map(async ({ spec }) => {
              const dl = await resolveAndDownloadPdfBytes(spec);
              downloadedBySpecId.set(spec.id, dl);
              fetchedCount += 1;
              emitImportProgress(`Downloading PDFs (${fetchedCount}/${totalCreated})…`);
            }),
          );
        }

        // Step 2B: Strictly serialized Zotero PDF attachment writes (one item at a time so
        // concurrent importFromFile / SQLite writes never collide or trigger disk I/O errors,
        // and each paper is isolated in its own try/catch with live progress updates).
        let processedCount = 0;
        for (const { spec, item } of createdItemRecords) {
          emitImportProgress(`Attaching PDF (${processedCount + 1}/${totalCreated})…`);
          const outcome = await attachDownloadedPdfToZoteroItem(
            item,
            spec,
            downloadedBySpecId.get(spec.id) ?? null,
            libraryID,
          );
          if (outcome.attachmentId) {
            createdAttachmentIds.push(outcome.attachmentId);
          }
          pdfOutcomeBySpecId.set(spec.id, {
            status: outcome.attached ? "attached" : "unavailable",
            detail: outcome.detail,
            resolvedUrl: outcome.sourceUrl,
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
            return {
              ...p,
              selected: isSelected,
              ...(pdfOutcome
                ? {
                    pdfImportStatus: pdfOutcome.status,
                    pdfImportDetail: pdfOutcome.detail,
                    ...(pdfOutcome.resolvedUrl ? { resolvedPdfUrl: pdfOutcome.resolvedUrl } : {}),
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

    const libraryID = Zotero.Libraries.userLibraryID;

    try {
      if (snap.kind === "update_metadata") {
        const resolved: Array<{ item: Zotero.Item; previousFields: Record<string, string> }> = [];
        for (const entry of snap.items) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, entry.itemKey);
          if (item && !item.deleted) resolved.push({ item, previousFields: entry.previousFields });
        }
        await runAtomicZoteroTransaction(async () => {
          for (const { item, previousFields } of resolved) {
            for (const [field, val] of Object.entries(previousFields)) {
              try {
                item.setField(field, val);
              } catch {
                // Skip non-applicable field
              }
            }
            await saveItemInsideTx(item);
          }
        });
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
            for (const k of addedKeys) item.removeFromCollection(k);
            for (const k of removedKeys) item.addToCollection(k);
            await saveItemInsideTx(item);
          }
        });
      } else if (snap.kind === "create_note") {
        let targetId = snap.createdNoteId;
        if (!targetId && snap.createdNoteKey) {
          const note = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, snap.createdNoteKey);
          if (note && !note.deleted) targetId = note.id;
        }
        if (targetId) {
          const itemsApi = Zotero.Items as unknown as {
            eraseTx?: (ids: number[]) => Promise<void>;
          };
          if (typeof itemsApi.eraseTx === "function") {
            await itemsApi.eraseTx([targetId]);
          } else {
            const note = Zotero.Items.get(targetId);
            if (note && !note.deleted) {
              note.deleted = true;
              await note.saveTx();
            }
          }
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
            if (it && !it.deleted) idsToErase.add(it.id);
          }
        }
        const eraseList = Array.from(idsToErase);
        if (eraseList.length > 0) {
          const itemsApi = Zotero.Items as unknown as { eraseTx?: (ids: number[]) => Promise<void> };
          if (typeof itemsApi.eraseTx === "function") {
            await itemsApi.eraseTx(eraseList);
          } else {
            for (const id of eraseList) {
              const it = Zotero.Items.get(id);
              if (it && !it.deleted) {
                it.deleted = true;
                await it.saveTx();
              }
            }
          }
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
      }

      return this.storeUpdated({
        ...existing,
        status: "undone",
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
