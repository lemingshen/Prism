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

import type {
  GeneratedFileOutput,
  GeneratedImageOutput,
  PdfUploadStrategy,
  ProviderProfile,
} from "../types";
import type { ProviderGeneratedFileRef } from "./adapters";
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

const MAX_GENERATED_ARTIFACT_BYTES = 15 * 1024 * 1024;
const MAX_GENERATED_FILES_PER_TURN = 12;
const TEXT_FILE_EXTENSIONS = new Set([
  "csv",
  "tsv",
  "json",
  "jsonl",
  "txt",
  "md",
  "markdown",
  "py",
  "js",
  "ts",
  "tsx",
  "jsx",
  "html",
  "htm",
  "xml",
  "yaml",
  "yml",
  "tex",
  "bib",
  "sql",
  "r",
  "sh",
  "css",
  "log",
  "ini",
  "toml",
]);
const EXT_TO_MIME: Record<string, string> = {
  pdf: "application/pdf",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/x-ndjson",
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  py: "text/x-python",
  js: "application/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  jsx: "application/javascript",
  html: "text/html",
  htm: "text/html",
  xml: "application/xml",
  yaml: "application/x-yaml",
  yml: "application/x-yaml",
  tex: "application/x-tex",
  bib: "application/x-bibtex",
  sql: "application/sql",
  r: "text/x-r",
  sh: "application/x-sh",
  css: "text/css",
  log: "text/plain",
  ini: "text/plain",
  toml: "application/toml",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  zip: "application/zip",
  tar: "application/x-tar",
  gz: "application/gzip",
  parquet: "application/octet-stream",
  npy: "application/octet-stream",
  npz: "application/octet-stream",
  sqlite: "application/x-sqlite3",
};

function mimeToDefaultExtension(mimeType: string): string {
  const lower = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  if (lower === "application/pdf") return "pdf";
  if (lower === "text/csv") return "csv";
  if (lower === "text/tab-separated-values") return "tsv";
  if (lower === "application/json" || lower.endsWith("+json")) return "json";
  if (lower === "text/markdown") return "md";
  if (lower === "text/html") return "html";
  if (lower === "application/xml" || lower === "text/xml") return "xml";
  if (lower === "text/x-python" || lower === "application/x-python-code") return "py";
  if (lower.includes("spreadsheetml")) return "xlsx";
  if (lower.includes("wordprocessingml")) return "docx";
  if (lower.includes("presentationml")) return "pptx";
  if (lower.includes("zip")) return "zip";
  if (lower.startsWith("text/")) return "txt";
  return "bin";
}

function isLikelyTextBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.byteLength, 2048);
  if (sampleLen === 0) return true;
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i]!;
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) {
      suspicious += 1;
    }
  }
  return suspicious / sampleLen < 0.05;
}

export function classifyDownloadedArtifact(
  bytes: Uint8Array,
  contentType?: string | null,
  filename?: string,
  fallbackIndex = 1,
):
  | { isImage: true; mimeType: string; filename?: string }
  | {
      isImage: false;
      name: string;
      mimeType: string;
      kind: "pdf" | "text" | "binary";
      textContent?: string;
    } {
  const imgMime = detectImageMimeTypeFromBytes(bytes, contentType);
  if (imgMime) {
    return { isImage: true, mimeType: imgMime, filename };
  }

  const ext = getFileExtension(filename);
  const rawCt = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const isPdfMagic =
    bytes.byteLength >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46;
  const isZipMagic = bytes.byteLength >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isGzipMagic = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

  const isPdf = isPdfMagic || ext === "pdf" || rawCt === "application/pdf";
  const isTextByMeta =
    !isPdf &&
    !isZipMagic &&
    !isGzipMagic &&
    (TEXT_FILE_EXTENSIONS.has(ext) ||
      rawCt.startsWith("text/") ||
      rawCt === "application/json" ||
      rawCt === "application/xml" ||
      rawCt === "application/javascript" ||
      rawCt.endsWith("+json") ||
      rawCt.endsWith("+xml"));
  const isText = isTextByMeta || (!isPdf && !isZipMagic && !isGzipMagic && !ext && (!rawCt || rawCt === "application/octet-stream") && isLikelyTextBytes(bytes));

  const resolvedMime = isPdf
    ? "application/pdf"
    : (ext && EXT_TO_MIME[ext]) ||
      (rawCt && rawCt !== "application/octet-stream" ? rawCt : isText ? "text/plain" : "application/octet-stream");

  const resolvedExt = ext || mimeToDefaultExtension(resolvedMime);
  const cleanName = filename?.trim() || `output-${fallbackIndex}.${resolvedExt}`;

  let textContent: string | undefined;
  if (isText) {
    try {
      textContent = new TextDecoder("utf-8", { fatal: false })
        .decode(bytes.subarray(0, Math.min(bytes.byteLength, 64_000)))
        .slice(0, 32_000);
    } catch {
      // Non-fatal UTF-8 decode fallback
    }
  }

  return {
    isImage: false,
    name: cleanName,
    mimeType: resolvedMime,
    kind: isPdf ? "pdf" : isText ? "text" : "binary",
    ...(textContent !== undefined ? { textContent } : {}),
  };
}

function getFileExtension(filename?: string): string {
  if (!filename) return "";
  const clean = filename.trim().split(/[?#]/)[0] ?? "";
  const base = clean.split(/[\\/]/).pop() ?? "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx + 1).toLowerCase();
}

function parseContentDispositionFilename(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim()).split(/[\\/]/).pop()?.trim();
      if (decoded) return decoded;
    } catch {
      // Fall back to plain filename parameter
    }
  }
  const plainMatch = header.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\s]+)/i);
  const raw = (plainMatch?.[1] ?? plainMatch?.[2] ?? "").trim();
  const base = raw.split(/[\\/]/).pop()?.trim();
  return base || undefined;
}

/**
 * Sniffs raster/vector image MIME types from raw binary magic bytes (and explicit `image/*`
 * `Content-Type` headers as a fallback), while rejecting non-image payloads like PDFs, ZIPs,
 * CSVs, JSON, or HTML error pages.
 */
export function detectImageMimeTypeFromBytes(
  bytes: Uint8Array,
  contentType?: string | null,
): string | null {
  if (bytes.byteLength < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // GIF: GIF8
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // Reject known non-image binary formats before checking SVG/Content-Type fallback
  const isPdf =
    bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isPdf || isZip || isGzip) {
    return null;
  }

  // SVG: XML/SVG header within first 512 bytes
  try {
    const head = new TextDecoder("utf-8", { fatal: false })
      .decode(bytes.subarray(0, Math.min(bytes.byteLength, 512)))
      .replace(/^\uFEFF/, "")
      .trimStart();
    if (/^(?:<\?xml[\s\S]{0,200}\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) {
      return "image/svg+xml";
    }
  } catch {
    // Ignore non-UTF8 payloads
  }

  // Explicit `image/*` Content-Type fallback (normalizes `image/jpg` -> `image/jpeg`)
  const rawCt = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (rawCt === "image/jpg" || rawCt === "image/jpeg") return "image/jpeg";
  if (
    rawCt === "image/png" ||
    rawCt === "image/webp" ||
    rawCt === "image/gif" ||
    rawCt === "image/svg+xml"
  ) {
    return rawCt;
  }

  return null;
}

/**
 * Downloads BOTH image and non-image artifacts (PNG/JPEG/SVG plots, CSV, JSON, PDF, XLSX, DOCX,
 * scripts, ZIPs, etc.) created inside Anthropic Code Execution (`GET /v1/files/{file_id}/content`)
 * or OpenAI Responses Code Interpreter containers (`GET /v1/containers/{container_id}/files/{file_id}/content`)
 * so images render inline and files appear as previewable/downloadable file cards in chat.
 *
 * Oversized files (>15 MB) or unsupported proxy endpoints are skipped silently so the assistant's
 * text response is never disrupted.
 */
export async function downloadProviderGeneratedArtifacts(options: {
  profile: ProviderProfile;
  apiKey: string;
  files: ReadonlyArray<ProviderGeneratedFileRef>;
  openAiContainerIdsToProbe?: ReadonlyArray<string>;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
  abortControllerCtor?: typeof AbortController;
}): Promise<{ images: GeneratedImageOutput[]; files: GeneratedFileOutput[] }> {
  const {
    profile,
    apiKey,
    files,
    openAiContainerIdsToProbe = [],
    fetchImpl,
    signal,
    timeoutMs = DEFAULT_FILES_API_TIMEOUT_MS,
    abortControllerCtor,
  } = options;

  if (signal?.aborted) {
    return { images: [], files: [] };
  }

  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const queue: ProviderGeneratedFileRef[] = [];
  const seenKeys = new Set<string>();

  const enqueue = (ref: ProviderGeneratedFileRef) => {
    const fileId = ref.fileId.trim();
    const containerId = ref.containerId?.trim() ?? "";
    if (!fileId) return;
    if (ref.provider === "openai" && !containerId) return;
    const key = `${ref.provider}:${containerId}:${fileId}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    queue.push({
      provider: ref.provider,
      fileId,
      ...(containerId ? { containerId } : {}),
      ...(ref.filename?.trim() ? { filename: ref.filename.trim() } : {}),
    });
  };

  for (const ref of files) {
    enqueue(ref);
  }

  // Probe OpenAI Code Interpreter containers so both cited AND uncited assistant-created
  // artifacts (images, CSVs, PDFs, spreadsheets, scripts, etc.) in `/mnt/data` are retrieved.
  if (profile.category === "openai" && openAiContainerIdsToProbe.length > 0 && !signal?.aborted) {
    const probedContainers = new Set<string>();
    for (const rawCid of openAiContainerIdsToProbe) {
      const cid = rawCid.trim();
      if (!cid || probedContainers.has(cid) || signal?.aborted) continue;
      probedContainers.add(cid);
      const baseHeaders: Record<string, string> = {};
      if (apiKey.trim()) {
        baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
      }
      const linked = createLinkedTimeout(timeoutMs, signal, abortControllerCtor);
      try {
        const listRes = await fetchImpl(
          `${baseUrl}/containers/${encodeURIComponent(cid)}/files`,
          {
            method: "GET",
            headers: mergeProfileHeaders(baseHeaders, profile.customHeaders),
            signal: linked.signal,
          },
        );
        if (!listRes.ok) continue;
        const parsed = (await listRes.json().catch(() => null)) as {
          data?: Array<{ id?: string; path?: string; source?: string }>;
        } | null;
        for (const entry of parsed?.data ?? []) {
          if (!entry || typeof entry !== "object") continue;
          const fid = typeof entry.id === "string" ? entry.id.trim() : "";
          const pathStr = typeof entry.path === "string" ? entry.path.trim() : "";
          const source = typeof entry.source === "string" ? entry.source.trim().toLowerCase() : "";
          if (!fid || source === "user") continue;
          const basename = pathStr.split(/[\\/]/).pop()?.trim() || undefined;
          // Skip hidden dotfiles or Python cache internals
          if (
            basename &&
            (basename.startsWith(".") || pathStr.includes("__pycache__"))
          ) {
            continue;
          }
          enqueue({
            provider: "openai",
            containerId: cid,
            fileId: fid,
            filename: basename,
          });
        }
      } catch {
        // Non-fatal container listing failure
      } finally {
        linked.cleanup();
      }
    }
  }

  if (queue.length === 0) {
    return { images: [], files: [] };
  }

  const outImages: GeneratedImageOutput[] = [];
  const outFiles: GeneratedFileOutput[] = [];
  let fileSeq = 0;

  for (const ref of queue.slice(0, MAX_GENERATED_FILES_PER_TURN)) {
    if (signal?.aborted) break;

    const url =
      ref.provider === "claude"
        ? `${baseUrl}/files/${encodeURIComponent(ref.fileId)}/content`
        : `${baseUrl}/containers/${encodeURIComponent(ref.containerId!)}/files/${encodeURIComponent(ref.fileId)}/content`;

    const baseHeaders: Record<string, string> = {};
    if (ref.provider === "claude") {
      baseHeaders["anthropic-version"] = "2023-06-01";
      baseHeaders["anthropic-beta"] = ANTHROPIC_FILES_BETA;
      if (apiKey.trim()) {
        baseHeaders["x-api-key"] = apiKey.trim();
      }
    } else if (apiKey.trim()) {
      baseHeaders.Authorization = `Bearer ${apiKey.trim()}`;
    }

    const linked = createLinkedTimeout(timeoutMs, signal, abortControllerCtor);
    try {
      const res = await fetchImpl(url, {
        method: "GET",
        headers: mergeProfileHeaders(baseHeaders, profile.customHeaders),
        signal: linked.signal,
      });
      if (!res.ok) continue;

      const contentLenRaw = res.headers?.get?.("content-length");
      const declaredLen = contentLenRaw ? Number.parseInt(contentLenRaw, 10) : NaN;
      if (Number.isFinite(declaredLen) && declaredLen > MAX_GENERATED_ARTIFACT_BYTES) {
        continue;
      }

      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > MAX_GENERATED_ARTIFACT_BYTES) {
        continue;
      }

      const bytes = new Uint8Array(buf);
      const dispositionName = parseContentDispositionFilename(
        res.headers?.get?.("content-disposition"),
      );
      let resolvedName = ref.filename || dispositionName || undefined;

      // Best-effort Anthropic file metadata lookup when neither tool_result nor Content-Disposition had a filename
      if (!resolvedName && ref.provider === "claude" && !signal?.aborted) {
        const metaLinked = createLinkedTimeout(Math.min(timeoutMs, 8_000), signal, abortControllerCtor);
        try {
          const metaRes = await fetchImpl(`${baseUrl}/files/${encodeURIComponent(ref.fileId)}`, {
            method: "GET",
            headers: mergeProfileHeaders(baseHeaders, profile.customHeaders),
            signal: metaLinked.signal,
          });
          if (metaRes.ok) {
            const metaJson = (await metaRes.json().catch(() => null)) as {
              filename?: string;
            } | null;
            const metaName =
              typeof metaJson?.filename === "string"
                ? metaJson.filename.split(/[\\/]/).pop()?.trim()
                : "";
            if (metaName) {
              resolvedName = metaName;
            }
          }
        } catch {
          // Non-fatal metadata lookup failure
        } finally {
          metaLinked.cleanup();
        }
      }

      fileSeq += 1;
      const classified = classifyDownloadedArtifact(
        bytes,
        res.headers?.get?.("content-type"),
        resolvedName,
        fileSeq,
      );

      if (classified.isImage) {
        outImages.push({
          mimeType: classified.mimeType,
          dataBase64: encodeUint8ArrayToBase64(bytes),
          ...(classified.filename ? { caption: classified.filename } : {}),
        });
      } else {
        outFiles.push({
          name: classified.name,
          mimeType: classified.mimeType,
          kind: classified.kind,
          dataBase64: encodeUint8ArrayToBase64(bytes),
          byteSize: bytes.byteLength,
          ...(classified.textContent !== undefined ? { textContent: classified.textContent } : {}),
        });
      }
    } catch {
      // Non-fatal download failure: never break the chat turn
    } finally {
      linked.cleanup();
    }
  }

  return { images: outImages, files: outFiles };
}

/**
 * Backward-compatible wrapper returning only downloaded image artifacts.
 */
export async function downloadProviderGeneratedImages(options: {
  profile: ProviderProfile;
  apiKey: string;
  files: ReadonlyArray<ProviderGeneratedFileRef>;
  openAiContainerIdsToProbe?: ReadonlyArray<string>;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
  abortControllerCtor?: typeof AbortController;
}): Promise<GeneratedImageOutput[]> {
  const { images } = await downloadProviderGeneratedArtifacts(options);
  return images;
}
