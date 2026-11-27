/**
 * Native Provider Files API uploader & cache for raw PDF documents.
 *
 * When a provider/model natively supports raw PDF files, Prism uploads the untouched PDF
 * binary directly through the provider's official file interface (zero text pre-processing):
 * - Anthropic Claude: `POST /v1/files` (`anthropic-beta: files-api-2025-04-14`) -> `file_id`,
 *   with automatic fallback to native inline `document` (`source.type = "base64"`) for proxies
 *   that do not yet expose `/v1/files`.
 * - OpenAI Responses API: `POST /v1/files` (`purpose = "user_data"`) -> `file_id`,
 *   with automatic fallback to native inline `input_file` (`file_data` Data URI).
 * - Google Gemini: Resumable `POST /upload/v1beta/files` -> `fileUri` (with ACTIVE state poll),
 *   with automatic fallback to native `inlineData` (`application/pdf`).
 */

import type { PdfUploadStrategy, ProviderProfile } from "../types";
import { normalizeBaseUrl } from "./catalog";
import type { FetchLike } from "./client";

export const ANTHROPIC_FILES_BETA = "files-api-2025-04-14";

export interface PreparedProviderPdf {
  filename: string;
  title?: string;
  fileId?: string;
  fileUri?: string;
  dataBase64?: string;
  method: "claude-files" | "claude-inline" | "openai-files" | "openai-inline" | "gemini-files" | "gemini-inline";
  cacheControl?: boolean;
}

interface CachedProviderFile {
  prepared: PreparedProviderPdf;
  expiresAt: number;
}

interface FilesApiUnavailableEntry {
  until: number;
  reason: string;
}

const uploadedFileCache = new Map<string, CachedProviderFile>();
const filesApiUnavailableCache = new Map<string, FilesApiUnavailableEntry>();

/** Default per-request ceiling for Provider Files API uploads before falling back to native inline PDF. */
export const DEFAULT_FILES_API_TIMEOUT_MS = 15_000;
const DEFAULT_GEMINI_POLL_TIMEOUT_MS = 6_000;
const DEFAULT_GEMINI_POLL_TOTAL_BUDGET_MS = 10_000;
const FILES_API_NEGATIVE_CACHE_TTL_MS = 20 * 60_000;

const MAX_BYTES_BY_STRATEGY: Record<Exclude<PdfUploadStrategy, "none">, number> = {
  "claude-files": 32 * 1024 * 1024, // Anthropic PDF limit: 32 MB
  "openai-files": 48 * 1024 * 1024, // OpenAI user_data PDF limit: 50 MB (leave 2 MB margin)
  "gemini-files": 50 * 1024 * 1024, // Gemini PDF limit: 50 MB
};

const MAX_INLINE_BYTES_BY_STRATEGY: Record<Exclude<PdfUploadStrategy, "none">, number> = {
  "claude-files": 24 * 1024 * 1024,
  "openai-files": 24 * 1024 * 1024,
  "gemini-files": 18 * 1024 * 1024,
};

export function clearUploadedFileCache(): void {
  uploadedFileCache.clear();
  filesApiUnavailableCache.clear();
}

export function evictUploadedFileCache(cacheKey: string): void {
  uploadedFileCache.delete(cacheKey);
}

function buildFilesApiEndpointKey(
  profileId: string,
  baseUrl: string,
  strategy: PdfUploadStrategy,
): string {
  return `${profileId}|${baseUrl}|${strategy}`;
}

function isEndpointUnavailableHttpStatus(status: number): boolean {
  return (
    status === 404 ||
    status === 405 ||
    status === 415 ||
    status === 501 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

function createLinkedTimeout(
  timeoutMs: number,
  parentSignal?: AbortSignal,
  abortCtor?: typeof AbortController,
): {
  signal: AbortSignal | undefined;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const Ctor = abortCtor ?? (typeof AbortController === "function" ? AbortController : undefined);
  if (!Ctor || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return { signal: parentSignal, didTimeout: () => false, cleanup: () => {} };
  }
  const ctrl = new Ctor();
  let timedOut = false;
  const onParentAbort = () => {
    try {
      ctrl.abort();
    } catch {
      // Ignore cross-compartment abort errors
    }
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      ctrl.abort();
    } catch {
      // Ignore abort errors
    }
  }, timeoutMs);
  return {
    signal: ctrl.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    },
  };
}

interface FilesApiAttemptResult {
  ref: string | null;
  unavailableReason?: string;
}

export function buildPdfUploadCacheKey(input: {
  profileId: string;
  baseUrl: string;
  strategy: PdfUploadStrategy;
  attachmentKey: string;
  byteLength: number;
  mtimeMs?: number;
}): string {
  return `${input.profileId}|${input.baseUrl}|${input.strategy}|${input.attachmentKey}|${input.byteLength}|${input.mtimeMs ?? 0}`;
}

export function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

function sanitizeUploadFilename(raw: string): string {
  const base = raw
    .replace(/[\r\n"\\/]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .trim();
  const safe = base || "paper.pdf";
  return safe.toLowerCase().endsWith(".pdf") ? safe : `${safe}.pdf`;
}

/**
 * Pure binary `multipart/form-data` encoder using `TextEncoder` + `Uint8Array`.
 * Avoids cross-compartment Gecko `FormData`/`Blob` issues inside Zotero's `loadSubScript` scope
 * while working identically in browsers, Firefox/Gecko, and Node/Vitest.
 */
export function buildMultipartFormData(input: {
  fields?: Array<{ name: string; value: string }>;
  file: { fieldName: string; filename: string; mimeType: string; bytes: Uint8Array };
  boundary?: string;
}): { body: Uint8Array; contentType: string } {
  const boundary =
    input.boundary ??
    `----PrismPdfBoundary${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const field of input.fields ?? []) {
    chunks.push(
      enc.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`,
      ),
    );
  }

  const safeName = sanitizeUploadFilename(input.file.filename);
  chunks.push(
    enc.encode(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${input.file.fieldName}"; filename="${safeName}"\r\n` +
        `Content-Type: ${input.file.mimeType}\r\n\r\n`,
    ),
  );
  chunks.push(input.file.bytes);
  chunks.push(enc.encode(`\r\n--${boundary}--\r\n`));

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const body = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.byteLength;
  }

  return {
    body,
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function mergeBetaHeaderValue(existing: string | undefined, betaToken: string): string {
  const parts = (existing ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.includes(betaToken)) {
    parts.push(betaToken);
  }
  return parts.join(",");
}

function mergeProfileHeaders(
  base: Record<string, string>,
  customHeaders?: Record<string, string>,
): Record<string, string> {
  if (!customHeaders) return base;
  const merged = { ...base };
  for (const [k, v] of Object.entries(customHeaders)) {
    const key = k.trim();
    if (!key) continue;
    if (key.toLowerCase() === "anthropic-beta" && merged["anthropic-beta"]) {
      merged["anthropic-beta"] = mergeBetaHeaderValue(v, merged["anthropic-beta"]);
    } else if (key.toLowerCase() !== "content-type") {
      merged[key] = v;
    }
  }
  return merged;
}

async function uploadToAnthropicFiles(options: {
  baseUrl: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  filename: string;
  bytes: Uint8Array;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  timeoutMs: number;
  abortControllerCtor?: typeof AbortController;
}): Promise<FilesApiAttemptResult> {
  const { body, contentType } = buildMultipartFormData({
    file: {
      fieldName: "file",
      filename: options.filename,
      mimeType: "application/pdf",
      bytes: options.bytes,
    },
  });
  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "anthropic-version": "2023-06-01",
    "anthropic-beta": ANTHROPIC_FILES_BETA,
  };
  if (options.apiKey.trim()) {
    baseHeaders["x-api-key"] = options.apiKey.trim();
  }
  const linked = createLinkedTimeout(
    options.timeoutMs,
    options.signal,
    options.abortControllerCtor,
  );
  try {
    const res = await options.fetchImpl(`${options.baseUrl}/files`, {
      method: "POST",
      headers: mergeProfileHeaders(baseHeaders, options.customHeaders),
      body: body as unknown as BodyInit,
      signal: linked.signal,
    });
    if (!res.ok) {
      return {
        ref: null,
        unavailableReason: isEndpointUnavailableHttpStatus(res.status)
          ? `HTTP ${res.status}`
          : undefined,
      };
    }
    const parsed = (await res.json().catch(() => null)) as { id?: string } | null;
    const id = typeof parsed?.id === "string" && parsed.id.trim() ? parsed.id.trim() : null;
    return { ref: id };
  } catch (err) {
    if (options.signal?.aborted) {
      throw err;
    }
    if (linked.didTimeout()) {
      return { ref: null, unavailableReason: `timeout (${Math.round(options.timeoutMs / 1000)}s)` };
    }
    throw err;
  } finally {
    linked.cleanup();
  }
}

async function uploadToOpenAiFiles(options: {
  baseUrl: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  filename: string;
  bytes: Uint8Array;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  timeoutMs: number;
  abortControllerCtor?: typeof AbortController;
}): Promise<FilesApiAttemptResult> {
  const { body, contentType } = buildMultipartFormData({
    fields: [{ name: "purpose", value: "user_data" }],
    file: {
      fieldName: "file",
      filename: options.filename,
      mimeType: "application/pdf",
      bytes: options.bytes,
    },
  });
  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
  };
  if (options.apiKey.trim()) {
    baseHeaders.Authorization = `Bearer ${options.apiKey.trim()}`;
  }
  const linked = createLinkedTimeout(
    options.timeoutMs,
    options.signal,
    options.abortControllerCtor,
  );
  try {
    const res = await options.fetchImpl(`${options.baseUrl}/files`, {
      method: "POST",
      headers: mergeProfileHeaders(baseHeaders, options.customHeaders),
      body: body as unknown as BodyInit,
      signal: linked.signal,
    });
    if (!res.ok) {
      return {
        ref: null,
        unavailableReason: isEndpointUnavailableHttpStatus(res.status)
          ? `HTTP ${res.status}`
          : undefined,
      };
    }
    const parsed = (await res.json().catch(() => null)) as { id?: string } | null;
    const id = typeof parsed?.id === "string" && parsed.id.trim() ? parsed.id.trim() : null;
    return { ref: id };
  } catch (err) {
    if (options.signal?.aborted) {
      throw err;
    }
    if (linked.didTimeout()) {
      return { ref: null, unavailableReason: `timeout (${Math.round(options.timeoutMs / 1000)}s)` };
    }
    throw err;
  } finally {
    linked.cleanup();
  }
}

function buildGeminiUploadStartUrl(baseUrl: string): string {
  // e.g. `https://generativelanguage.googleapis.com/v1beta` -> `https://generativelanguage.googleapis.com/upload/v1beta/files`
  const cleaned = baseUrl.replace(/\/+$/, "");
  const match = cleaned.match(/^(https?:\/\/[^/]+)\/(v\d[^/]*)$/i);
  if (match) {
    return `${match[1]}/upload/${match[2]}/files`;
  }
  return `${cleaned}/upload/v1beta/files`;
}

async function uploadToGeminiFiles(options: {
  baseUrl: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  filename: string;
  title?: string;
  bytes: Uint8Array;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  timeoutMs: number;
  abortControllerCtor?: typeof AbortController;
}): Promise<FilesApiAttemptResult> {
  const startUrl = buildGeminiUploadStartUrl(options.baseUrl);
  const startHeaders = mergeProfileHeaders(
    {
      "x-goog-api-key": options.apiKey.trim(),
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(options.bytes.byteLength),
      "X-Goog-Upload-Header-Content-Type": "application/pdf",
      "Content-Type": "application/json",
    },
    options.customHeaders,
  );

  const startLinked = createLinkedTimeout(
    options.timeoutMs,
    options.signal,
    options.abortControllerCtor,
  );
  let startRes: Response;
  try {
    startRes = await options.fetchImpl(startUrl, {
      method: "POST",
      headers: startHeaders,
      body: JSON.stringify({
        file: {
          display_name: (options.title || options.filename).slice(0, 120),
        },
      }),
      signal: startLinked.signal,
    });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    if (startLinked.didTimeout()) {
      return { ref: null, unavailableReason: `timeout (${Math.round(options.timeoutMs / 1000)}s)` };
    }
    throw err;
  } finally {
    startLinked.cleanup();
  }
  if (!startRes.ok) {
    return {
      ref: null,
      unavailableReason: isEndpointUnavailableHttpStatus(startRes.status)
        ? `HTTP ${startRes.status}`
        : undefined,
    };
  }

  const uploadUrl =
    startRes.headers?.get?.("x-goog-upload-url") ??
    startRes.headers?.get?.("X-Goog-Upload-URL");
  if (!uploadUrl) {
    return { ref: null };
  }

  const uploadLinked = createLinkedTimeout(
    options.timeoutMs,
    options.signal,
    options.abortControllerCtor,
  );
  let uploadRes: Response;
  try {
    uploadRes = await options.fetchImpl(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Length": String(options.bytes.byteLength),
        "X-Goog-Upload-Offset": "0",
        "X-Goog-Upload-Command": "upload, finalize",
      },
      body: options.bytes as unknown as BodyInit,
      signal: uploadLinked.signal,
    });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    if (uploadLinked.didTimeout()) {
      return { ref: null, unavailableReason: `timeout (${Math.round(options.timeoutMs / 1000)}s)` };
    }
    throw err;
  } finally {
    uploadLinked.cleanup();
  }
  if (!uploadRes.ok) {
    return {
      ref: null,
      unavailableReason: isEndpointUnavailableHttpStatus(uploadRes.status)
        ? `HTTP ${uploadRes.status}`
        : undefined,
    };
  }

  const uploaded = (await uploadRes.json().catch(() => null)) as {
    file?: { uri?: string; name?: string; state?: string };
    uri?: string;
    name?: string;
    state?: string;
  } | null;
  const fileObj = uploaded?.file ?? uploaded;
  const fileUri = typeof fileObj?.uri === "string" ? fileObj.uri.trim() : "";
  const fileName = typeof fileObj?.name === "string" ? fileObj.name.trim() : "";
  if (!fileUri) {
    return { ref: null };
  }

  // Wait briefly if Gemini reports `PROCESSING` before using the file URI (strictly bounded)
  if (fileObj?.state === "PROCESSING" && fileName) {
    const statusUrl = `${options.baseUrl.replace(/\/+$/, "")}/${fileName.replace(/^\/+/, "")}`;
    const pollDeadline = Date.now() + DEFAULT_GEMINI_POLL_TOTAL_BUDGET_MS;
    for (let attempt = 0; attempt < 15 && Date.now() < pollDeadline; attempt += 1) {
      if (options.signal?.aborted) return { ref: null };
      await new Promise((resolve) => setTimeout(resolve, 600));
      const pollLinked = createLinkedTimeout(
        Math.min(DEFAULT_GEMINI_POLL_TIMEOUT_MS, Math.max(1_000, pollDeadline - Date.now())),
        options.signal,
        options.abortControllerCtor,
      );
      let checkRes: Response | null;
      try {
        checkRes = await options.fetchImpl(statusUrl, {
          method: "GET",
          headers: mergeProfileHeaders(
            { "x-goog-api-key": options.apiKey.trim() },
            options.customHeaders,
          ),
          signal: pollLinked.signal,
        });
      } catch {
        checkRes = null;
      } finally {
        pollLinked.cleanup();
      }
      if (!checkRes?.ok) break;
      const info = (await checkRes.json().catch(() => null)) as { state?: string } | null;
      if (info?.state === "ACTIVE") break;
      if (info?.state === "FAILED") return { ref: null };
    }
  }

  return { ref: fileUri };
}

/**
 * Ensures a raw PDF binary is uploaded (or prepared as inline raw PDF fallback) for the
 * target provider's native document interface, reusing cached file IDs/URIs across turns.
 * Applies strict per-upload timeouts and negative endpoint caching so unresponsive or
 * unsupported `/v1/files` proxies fall back immediately to native inline PDF delivery.
 * Returns `null` when the PDF exceeds provider limits or cannot be delivered natively.
 */
export async function prepareProviderPdfDocument(options: {
  profile: ProviderProfile;
  apiKey: string;
  strategy: PdfUploadStrategy;
  attachmentKey: string;
  filename: string;
  title?: string;
  bytes: Uint8Array;
  mtimeMs?: number;
  pageCount?: number | null;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  forceReupload?: boolean;
  uploadTimeoutMs?: number;
  abortControllerCtor?: typeof AbortController;
  onFilesApiAttemptStart?: () => void;
}): Promise<{
  prepared: PreparedProviderPdf;
  cacheKey: string;
  cacheHit?: boolean;
  uploadDurationMs?: number;
  filesApiFallbackReason?: string;
} | null> {
  const { strategy, bytes } = options;
  if (strategy === "none" || bytes.byteLength === 0) {
    return null;
  }
  if (bytes.byteLength > MAX_BYTES_BY_STRATEGY[strategy]) {
    return null;
  }
  // Anthropic PDF documents are capped at 100 pages per PDF
  if (strategy === "claude-files" && typeof options.pageCount === "number" && options.pageCount > 100) {
    return null;
  }

  const baseUrl = normalizeBaseUrl(options.profile.baseUrl, options.profile.category);
  const cacheKey = buildPdfUploadCacheKey({
    profileId: options.profile.id,
    baseUrl,
    strategy,
    attachmentKey: options.attachmentKey,
    byteLength: bytes.byteLength,
    mtimeMs: options.mtimeMs,
  });

  if (!options.forceReupload) {
    const cached = uploadedFileCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { prepared: cached.prepared, cacheKey, cacheHit: true, uploadDurationMs: 0 };
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const safeFilename = sanitizeUploadFilename(options.filename);
  const timeoutMs = options.uploadTimeoutMs ?? DEFAULT_FILES_API_TIMEOUT_MS;
  const endpointKey = buildFilesApiEndpointKey(options.profile.id, baseUrl, strategy);
  const negEntry = !options.forceReupload ? filesApiUnavailableCache.get(endpointKey) : undefined;
  const skipFilesApi = Boolean(negEntry && negEntry.until > Date.now());
  let fallbackReason: string | undefined = skipFilesApi
    ? `cached unavailable (${negEntry!.reason})`
    : undefined;
  const uploadStartedAt = Date.now();

  // 1. Primary path: Provider's official Files API (upload once, reference by file_id / fileUri)
  if (!skipFilesApi) {
    options.onFilesApiAttemptStart?.();
    try {
      let attempt: FilesApiAttemptResult = { ref: null };
      if (strategy === "claude-files") {
        attempt = await uploadToAnthropicFiles({
          baseUrl,
          apiKey: options.apiKey,
          customHeaders: options.profile.customHeaders,
          filename: safeFilename,
          bytes,
          fetchImpl,
          signal: options.signal,
          timeoutMs,
          abortControllerCtor: options.abortControllerCtor,
        });
        if (attempt.ref) {
          filesApiUnavailableCache.delete(endpointKey);
          const prepared: PreparedProviderPdf = {
            filename: safeFilename,
            title: options.title,
            fileId: attempt.ref,
            method: "claude-files",
            cacheControl: true,
          };
          uploadedFileCache.set(cacheKey, { prepared, expiresAt: Date.now() + 23 * 60 * 60_000 });
          return {
            prepared,
            cacheKey,
            cacheHit: false,
            uploadDurationMs: Date.now() - uploadStartedAt,
          };
        }
      } else if (strategy === "openai-files") {
        attempt = await uploadToOpenAiFiles({
          baseUrl,
          apiKey: options.apiKey,
          customHeaders: options.profile.customHeaders,
          filename: safeFilename,
          bytes,
          fetchImpl,
          signal: options.signal,
          timeoutMs,
          abortControllerCtor: options.abortControllerCtor,
        });
        if (attempt.ref) {
          filesApiUnavailableCache.delete(endpointKey);
          const prepared: PreparedProviderPdf = {
            filename: safeFilename,
            title: options.title,
            fileId: attempt.ref,
            method: "openai-files",
          };
          uploadedFileCache.set(cacheKey, { prepared, expiresAt: Date.now() + 23 * 60 * 60_000 });
          return {
            prepared,
            cacheKey,
            cacheHit: false,
            uploadDurationMs: Date.now() - uploadStartedAt,
          };
        }
      } else if (strategy === "gemini-files") {
        attempt = await uploadToGeminiFiles({
          baseUrl,
          apiKey: options.apiKey,
          customHeaders: options.profile.customHeaders,
          filename: safeFilename,
          title: options.title,
          bytes,
          fetchImpl,
          signal: options.signal,
          timeoutMs,
          abortControllerCtor: options.abortControllerCtor,
        });
        if (attempt.ref) {
          filesApiUnavailableCache.delete(endpointKey);
          const prepared: PreparedProviderPdf = {
            filename: safeFilename,
            title: options.title,
            fileUri: attempt.ref,
            method: "gemini-files",
          };
          // Gemini Files API retains files for 48 hours; cache for 44 hours
          uploadedFileCache.set(cacheKey, { prepared, expiresAt: Date.now() + 44 * 60 * 60_000 });
          return {
            prepared,
            cacheKey,
            cacheHit: false,
            uploadDurationMs: Date.now() - uploadStartedAt,
          };
        }
      }
      if (attempt.unavailableReason) {
        fallbackReason = attempt.unavailableReason;
        filesApiUnavailableCache.set(endpointKey, {
          until: Date.now() + FILES_API_NEGATIVE_CACHE_TTL_MS,
          reason: attempt.unavailableReason,
        });
      }
    } catch (err) {
      if (options.signal?.aborted) {
        return null;
      }
      fallbackReason = err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120);
      // Fall through to inline raw PDF document block below if supported and within size cap
    }
  }

  // 2. Fallback: Native raw PDF inline document (still zero text pre-processing — useful for proxies without `/v1/files`)
  if (bytes.byteLength <= MAX_INLINE_BYTES_BY_STRATEGY[strategy]) {
    const dataBase64 = encodeUint8ArrayToBase64(bytes);
    const prepared: PreparedProviderPdf =
      strategy === "claude-files"
        ? {
            filename: safeFilename,
            title: options.title,
            dataBase64,
            method: "claude-inline",
            cacheControl: true,
          }
        : strategy === "openai-files"
          ? {
              filename: safeFilename,
              title: options.title,
              dataBase64,
              method: "openai-inline",
            }
          : {
              filename: safeFilename,
              title: options.title,
              dataBase64,
              method: "gemini-inline",
            };
    // Cache inline base64 briefly (30 min) so follow-up turns avoid re-reading/re-encoding the file
    uploadedFileCache.set(cacheKey, { prepared, expiresAt: Date.now() + 30 * 60_000 });
    return {
      prepared,
      cacheKey,
      cacheHit: false,
      uploadDurationMs: Date.now() - uploadStartedAt,
      filesApiFallbackReason: fallbackReason,
    };
  }

  return null;
}
