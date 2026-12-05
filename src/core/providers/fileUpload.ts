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

export interface PreparedSandboxFile {
  assetId: string;
  filename: string;
  mimeType: string;
  fileId: string;
  byteSize: number;
  provider: "anthropic" | "openai";
  cacheKey: string;
  cacheHit: boolean;
}

interface CachedSandboxFile {
  fileId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  provider: "anthropic" | "openai";
  expiresAt: number;
}

const uploadedFileCache = new Map<string, CachedProviderFile>();
const sandboxUploadedFileCache = new Map<string, CachedSandboxFile>();
const filesApiUnavailableCache = new Map<string, FilesApiUnavailableEntry>();

/** Default per-request ceiling for Provider Files API uploads before falling back. */
export const DEFAULT_FILES_API_TIMEOUT_MS = 15_000;
/** Adaptive upload timeout upper bound for larger PDFs (> 1 MB) on slower/proxied uplinks. */
export const MAX_ADAPTIVE_FILES_API_TIMEOUT_MS = 45_000;
/**
 * Maximum PDF size eligible for inline base64 fallback after a Files API *timeout*.
 * When uploading a multi-megabyte binary PDF to `/v1/files` times out, base64-encoding it into a
 * 33% larger inline JSON body on every chat step causes 2+ minute hangs waiting for headers;
 * returning `null` lets Prism fall back instantaneously to its local page-anchored text index.
 */
export const MAX_TIMEOUT_INLINE_FALLBACK_BYTES = Math.round(1.5 * 1024 * 1024);
export const SANDBOX_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
export const SANDBOX_UPLOAD_MAX_FILES = 10;
const SANDBOX_CACHE_TTL_MS = 45 * 60_000;
const DEFAULT_GEMINI_POLL_TIMEOUT_MS = 6_000;
const DEFAULT_GEMINI_POLL_TOTAL_BUDGET_MS = 10_000;
const FILES_API_NEGATIVE_CACHE_TTL_MS = 20 * 60_000;
const OFFICIAL_HOST_TIMEOUT_COOLDOWN_MS = 60_000;

export function computeAdaptiveFilesApiTimeoutMs(byteLength: number): number {
  if (byteLength <= 1024 * 1024) {
    return DEFAULT_FILES_API_TIMEOUT_MS;
  }
  const megabytes = byteLength / (1024 * 1024);
  return Math.min(
    MAX_ADAPTIVE_FILES_API_TIMEOUT_MS,
    Math.max(DEFAULT_FILES_API_TIMEOUT_MS, Math.round(15_000 + megabytes * 8_000)),
  );
}

function isOfficialProviderFilesHost(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return (
      host === "api.openai.com" ||
      host === "api.anthropic.com" ||
      host === "generativelanguage.googleapis.com"
    );
  } catch {
    return false;
  }
}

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
  sandboxUploadedFileCache.clear();
  filesApiUnavailableCache.clear();
}

export function evictUploadedFileCache(cacheKey: string): void {
  uploadedFileCache.delete(cacheKey);
}

export function evictSandboxUploadedFileCache(cacheKey: string): void {
  sandboxUploadedFileCache.delete(cacheKey);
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

export function sanitizeGeneralUploadFilename(raw: string, fallback = "data.bin"): string {
  const leaf = raw.split(/[\\/]/).pop() ?? raw;
  const cleaned = leaf
    .replace(/[\r\n"\\/]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/\s+/g, "_")
    .trim();
  return cleaned || fallback;
}

/**
 * Pure binary `multipart/form-data` encoder using `TextEncoder` + `Uint8Array`.
 * Avoids cross-compartment Gecko `FormData`/`Blob` issues inside Zotero's `loadSubScript` scope
 * while working identically in browsers, Firefox/Gecko, and Node/Vitest.
 */
export function buildMultipartFormData(input: {
  fields?: Array<{ name: string; value: string }>;
  file: {
    fieldName: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
    /** When true, preserves the original file extension instead of forcing `.pdf` (FR-14.1). */
    preserveExtension?: boolean;
  };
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

  const safeName = input.file.preserveExtension
    ? sanitizeGeneralUploadFilename(input.file.filename)
    : sanitizeUploadFilename(input.file.filename);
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
  const timeoutMs = options.uploadTimeoutMs ?? computeAdaptiveFilesApiTimeoutMs(bytes.byteLength);
  const endpointKey = buildFilesApiEndpointKey(options.profile.id, baseUrl, strategy);
  const negEntry = !options.forceReupload ? filesApiUnavailableCache.get(endpointKey) : undefined;
  const skipFilesApi = Boolean(negEntry && negEntry.until > Date.now());
  let fallbackReason: string | undefined = skipFilesApi
    ? `cached unavailable (${negEntry!.reason})`
    : undefined;
  let timedOutOnUpload = Boolean(skipFilesApi && negEntry?.reason.startsWith("timeout"));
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
        const isTimeout = attempt.unavailableReason.startsWith("timeout");
        if (isTimeout) {
          timedOutOnUpload = true;
        }
        const ttlMs =
          isTimeout && isOfficialProviderFilesHost(baseUrl)
            ? OFFICIAL_HOST_TIMEOUT_COOLDOWN_MS
            : FILES_API_NEGATIVE_CACHE_TTL_MS;
        filesApiUnavailableCache.set(endpointKey, {
          until: Date.now() + ttlMs,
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

  // 2. Fallback: Native raw PDF inline document (useful for proxies without `/v1/files`).
  // Guard against multi-MB inline blowup after a `/v1/files` timeout: if binary upload timed out
  // on a PDF > 1.5 MB, a 33% larger base64 JSON payload on every agent step would stall for minutes;
  // returning `null` lets Prism fall back immediately to its local page-anchored text evidence index.
  const maxInlineBytes = timedOutOnUpload
    ? Math.min(MAX_INLINE_BYTES_BY_STRATEGY[strategy], MAX_TIMEOUT_INLINE_FALLBACK_BYTES)
    : MAX_INLINE_BYTES_BY_STRATEGY[strategy];
  if (bytes.byteLength <= maxInlineBytes) {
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

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256FallbackHex(bytes: Uint8Array): string {
  const len = bytes.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes, 0);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, "0"))
    .join("");
}

/**
 * Computes a lowercase hex SHA-256 digest of raw file bytes using Web Crypto when available,
 * with a pure-TS SHA-256 fallback for Gecko sandboxes without `crypto.subtle`.
 */
export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  try {
    const subtle = typeof globalThis !== "undefined" ? globalThis.crypto?.subtle : undefined;
    if (subtle && typeof subtle.digest === "function") {
      // Slice into a dedicated ArrayBuffer to satisfy strict BufferSource typing across compartments
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await subtle.digest("SHA-256", copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch {
    // Fall through to pure-TS SHA-256
  }
  return sha256FallbackHex(bytes);
}

export function buildSandboxUploadCacheKey(input: {
  profileId: string;
  baseUrl: string;
  provider: "anthropic" | "openai";
  sha256: string;
  purpose: string;
}): string {
  return `${input.profileId}|${input.baseUrl}|${input.provider}|${input.purpose}|${input.sha256}`;
}

async function uploadGeneralSandboxFileToProvider(options: {
  provider: "anthropic" | "openai";
  baseUrl: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  fetchImpl: FetchLike;
  signal?: AbortSignal;
  timeoutMs: number;
  abortControllerCtor?: typeof AbortController;
}): Promise<FilesApiAttemptResult> {
  const safeName = sanitizeGeneralUploadFilename(options.filename);
  const safeMime = options.mimeType.trim() || "application/octet-stream";
  const { body, contentType } = buildMultipartFormData({
    fields:
      options.provider === "openai" ? [{ name: "purpose", value: "user_data" }] : undefined,
    file: {
      fieldName: "file",
      filename: safeName,
      mimeType: safeMime,
      bytes: options.bytes,
      preserveExtension: true,
    },
  });

  const baseHeaders: Record<string, string> =
    options.provider === "anthropic"
      ? {
          "Content-Type": contentType,
          "anthropic-version": "2023-06-01",
          "anthropic-beta": ANTHROPIC_FILES_BETA,
          ...(options.apiKey.trim() ? { "x-api-key": options.apiKey.trim() } : {}),
        }
      : {
          "Content-Type": contentType,
          ...(options.apiKey.trim() ? { Authorization: `Bearer ${options.apiKey.trim()}` } : {}),
        };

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
    return { ref: null };
  } finally {
    linked.cleanup();
  }
}

/**
 * Uploads (and SHA-256 caches) user-uploaded or previously generated data/document files to
 * OpenAI (`POST /v1/files`, `purpose="user_data"`) or Anthropic (`POST /v1/files`,
 * `anthropic-beta: files-api-2025-04-14`) for direct mounting inside native Code Interpreter /
 * Code Execution sandboxes (`FR-14.1` & `FR-14.3`).
 */
export async function prepareProviderSandboxFiles(options: {
  profile: ProviderProfile;
  apiKey: string;
  provider: "anthropic" | "openai";
  files: ReadonlyArray<{
    assetId: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  }>;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  timeoutMs?: number;
  abortControllerCtor?: typeof AbortController;
  onUploadStart?: () => void;
  forceReupload?: boolean;
}): Promise<{
  mounted: PreparedSandboxFile[];
  skippedOversized: string[];
  endpointUnavailableReason?: string;
}> {
  const {
    profile,
    apiKey,
    provider,
    files,
    fetchImpl = fetch,
    signal,
    timeoutMs = DEFAULT_FILES_API_TIMEOUT_MS,
    abortControllerCtor,
    onUploadStart,
    forceReupload = false,
  } = options;

  if (files.length === 0) {
    return { mounted: [], skippedOversized: [] };
  }

  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const endpointKey = `${profile.id}|${baseUrl}|sandbox-${provider}`;
  const now = Date.now();
  const negEntry = !forceReupload ? filesApiUnavailableCache.get(endpointKey) : undefined;
  if (negEntry && negEntry.until > now) {
    return {
      mounted: [],
      skippedOversized: [],
      endpointUnavailableReason: negEntry.reason,
    };
  }

  const purpose = provider === "openai" ? "user_data" : "container_upload";
  const skippedOversized: string[] = [];
  const eligible: Array<{
    assetId: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  }> = [];

  for (const f of files) {
    if (eligible.length >= SANDBOX_UPLOAD_MAX_FILES) break;
    if (f.bytes.byteLength === 0) continue;
    if (f.bytes.byteLength > SANDBOX_UPLOAD_MAX_BYTES) {
      skippedOversized.push(f.filename);
      continue;
    }
    eligible.push(f);
  }

  if (eligible.length === 0) {
    return { mounted: [], skippedOversized };
  }

  // Compute SHA-256 digests first so cache hits never trigger `onUploadStart` unnecessarily
  const preparedSlots: Array<PreparedSandboxFile | null> = new Array(eligible.length).fill(null);
  const pendingUploads: Array<{
    index: number;
    assetId: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
    cacheKey: string;
  }> = [];

  for (let i = 0; i < eligible.length; i += 1) {
    const f = eligible[i]!;
    const sha256 = await computeBytesSha256Hex(f.bytes);
    const cacheKey = buildSandboxUploadCacheKey({
      profileId: profile.id,
      baseUrl,
      provider,
      sha256,
      purpose,
    });
    const cached = !forceReupload ? sandboxUploadedFileCache.get(cacheKey) : undefined;
    if (cached && cached.expiresAt > now) {
      preparedSlots[i] = {
        assetId: f.assetId,
        filename: f.filename,
        mimeType: f.mimeType,
        fileId: cached.fileId,
        byteSize: f.bytes.byteLength,
        provider,
        cacheKey,
        cacheHit: true,
      };
    } else {
      pendingUploads.push({
        index: i,
        assetId: f.assetId,
        filename: f.filename,
        mimeType: f.mimeType,
        bytes: f.bytes,
        cacheKey,
      });
    }
  }

  let endpointUnavailableReason: string | undefined;
  if (pendingUploads.length > 0 && !signal?.aborted) {
    onUploadStart?.();
    const results = await Promise.all(
      pendingUploads.map(async (item) => {
        if (signal?.aborted) return { item, res: { ref: null } as FilesApiAttemptResult };
        const res = await uploadGeneralSandboxFileToProvider({
          provider,
          baseUrl,
          apiKey,
          customHeaders: profile.customHeaders,
          filename: item.filename,
          mimeType: item.mimeType,
          bytes: item.bytes,
          fetchImpl,
          signal,
          timeoutMs,
          abortControllerCtor,
        });
        return { item, res };
      }),
    );

    let allFailedUnavailable = true;
    for (const { item, res } of results) {
      if (res.ref) {
        allFailedUnavailable = false;
        sandboxUploadedFileCache.set(item.cacheKey, {
          fileId: res.ref,
          filename: item.filename,
          mimeType: item.mimeType,
          byteSize: item.bytes.byteLength,
          provider,
          expiresAt: Date.now() + SANDBOX_CACHE_TTL_MS,
        });
        preparedSlots[item.index] = {
          assetId: item.assetId,
          filename: item.filename,
          mimeType: item.mimeType,
          fileId: res.ref,
          byteSize: item.bytes.byteLength,
          provider,
          cacheKey: item.cacheKey,
          cacheHit: false,
        };
      } else if (res.unavailableReason) {
        endpointUnavailableReason = endpointUnavailableReason ?? res.unavailableReason;
      } else {
        allFailedUnavailable = false;
      }
    }

    if (allFailedUnavailable && endpointUnavailableReason) {
      filesApiUnavailableCache.set(endpointKey, {
        until: Date.now() + FILES_API_NEGATIVE_CACHE_TTL_MS,
        reason: endpointUnavailableReason,
      });
    }
  }

  return {
    mounted: preparedSlots.filter((item): item is PreparedSandboxFile => item !== null),
    skippedOversized,
    ...(endpointUnavailableReason ? { endpointUnavailableReason } : {}),
  };
}
