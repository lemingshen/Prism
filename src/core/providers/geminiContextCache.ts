/**
 * Google Gemini Explicit Context Caching Manager (`FR-10.3`).
 *
 * Gemini 2.5 and 3.x models support explicit `POST /v1beta/cachedContents` resources with
 * configurable TTLs so large attached PDFs (>= 32K estimated tokens) + static system prompt +
 * unified tool definitions are preprocessed once and reused across turns without resending
 * the full corpus payload. Gemini 4 models rely on automatic implicit caching only and are
 * intentionally excluded here (`supportsGeminiExplicitCaching`).
 *
 * All errors degrade gracefully to standard `streamGenerateContent` (which still receives
 * automatic Gemini implicit caching).
 */

import type { NativeServerToolKind, ProviderProfile, ToolDefinition } from "../types";
import { buildGeminiUnifiedTool } from "./adapters";
import {
  buildPromptCacheKey,
  normalizeBaseUrl,
  resolveApiStyle,
  supportsGeminiExplicitCaching,
} from "./catalog";
import type { FetchLike } from "./client";
import type { PreparedProviderPdf } from "./fileUpload";

export const GEMINI_EXPLICIT_CACHE_MIN_TOKENS = 32_768;
export const GEMINI_EXPLICIT_CACHE_TTL_SECONDS = 1_800; // 30 minutes
const GEMINI_EXPLICIT_CACHE_REFRESH_WINDOW_MS = 10 * 60_000; // Refresh TTL when < 10 min remain
const GEMINI_EXPLICIT_CACHE_FAILURE_COOLDOWN_MS = 10 * 60_000;

interface ActiveGeminiCacheEntry {
  cacheKey: string;
  cachedContentName: string;
  paperKey: string;
  baseUrl: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  expiresAt: number;
}

const activeExplicitCaches = new Map<string, ActiveGeminiCacheEntry>();
const failedCacheCooldowns = new Map<string, number>();

export function clearGeminiExplicitCacheState(): void {
  activeExplicitCaches.clear();
  failedCacheCooldowns.clear();
}

export function evictGeminiExplicitCache(cacheKey: string): void {
  activeExplicitCaches.delete(cacheKey);
}

function buildGeminiAuthHeaders(
  apiKey: string,
  customHeaders?: Record<string, string>,
  includeJsonContentType = true,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  if (apiKey.trim()) {
    headers["x-goog-api-key"] = apiKey.trim();
  }
  if (customHeaders) {
    for (const [k, v] of Object.entries(customHeaders)) {
      const key = k.trim();
      if (key && typeof v === "string" && v.trim()) {
        headers[key] = v.trim();
      }
    }
  }
  return headers;
}

/**
 * Estimates prompt tokens contributed by a raw PDF document for explicit cache thresholding.
 */
export function estimatePdfDocumentTokens(options: {
  pageCount?: number | null;
  byteLength?: number;
  estimatedPaperTokens?: number;
}): number {
  const estimates: number[] = [];
  if (typeof options.estimatedPaperTokens === "number" && options.estimatedPaperTokens > 0) {
    estimates.push(options.estimatedPaperTokens);
  }
  if (typeof options.pageCount === "number" && options.pageCount > 0) {
    // Gemini tokenizes PDF pages visually (~258+ tokens/page) plus text content (~700-900 tok/page)
    estimates.push(Math.round(options.pageCount * 750));
  }
  if (typeof options.byteLength === "number" && options.byteLength > 0) {
    // Conservative heuristic (~40 bytes per token for typical scientific PDFs)
    estimates.push(Math.round(options.byteLength / 40));
  }
  return estimates.length > 0 ? Math.max(...estimates) : 0;
}

export interface PrepareGeminiExplicitCacheOptions {
  profile: ProviderProfile;
  apiKey: string;
  paperKey: string;
  pdf: PreparedProviderPdf;
  pdfCacheKey: string;
  staticSystemPrompt: string;
  tools?: ToolDefinition[];
  activeNativeTools?: NativeServerToolKind[];
  estimatedPdfTokens: number;
  minTokens?: number;
  ttlSeconds?: number;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
}

export interface PreparedGeminiExplicitCache {
  cachedContentName: string;
  cacheKey: string;
  reused: boolean;
}

/**
 * Ensures an explicit Gemini `CachedContent` resource exists for a large PDF + static system
 * prompt + unified tool declarations, refreshing its TTL on reuse. Returns `null` when
 * ineligible or if the upstream rejects explicit caching (allowing seamless implicit fallback).
 */
export async function prepareGeminiExplicitCache(
  options: PrepareGeminiExplicitCacheOptions,
): Promise<PreparedGeminiExplicitCache | null> {
  const {
    profile,
    apiKey,
    paperKey,
    pdf,
    pdfCacheKey,
    staticSystemPrompt,
    tools,
    activeNativeTools = [],
    estimatedPdfTokens,
    minTokens = GEMINI_EXPLICIT_CACHE_MIN_TOKENS,
    ttlSeconds = GEMINI_EXPLICIT_CACHE_TTL_SECONDS,
    fetchImpl = fetch,
    signal,
  } = options;

  const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
  if (
    profile.category !== "google" ||
    apiStyle !== "google" ||
    !apiKey.trim() ||
    !supportsGeminiExplicitCaching(profile.model)
  ) {
    return null;
  }

  if (estimatedPdfTokens < minTokens) {
    return null;
  }

  if (!pdf.fileUri && !pdf.dataBase64) {
    return null;
  }

  const baseUrl = normalizeBaseUrl(profile.baseUrl, profile.category);
  const cleanModel = profile.model.trim().replace(/^models\//i, "");
  const unifiedTool = buildGeminiUnifiedTool(tools, activeNativeTools);
  const toolsFingerprint = unifiedTool ? JSON.stringify(unifiedTool) : "";

  const cacheKey = buildPromptCacheKey(
    [profile.id, baseUrl, cleanModel, pdfCacheKey, staticSystemPrompt, toolsFingerprint].join("|"),
    "gemcache",
  );

  const now = Date.now();
  const existing = activeExplicitCaches.get(cacheKey);
  if (existing && existing.expiresAt > now + 60_000) {
    // Refresh TTL in the background when less than 10 minutes remain
    if (existing.expiresAt - now < GEMINI_EXPLICIT_CACHE_REFRESH_WINDOW_MS) {
      const nextExpire = now + ttlSeconds * 1000;
      existing.expiresAt = nextExpire;
      void fetchImpl(
        `${baseUrl}/${existing.cachedContentName.replace(/^\/+/, "")}?updateMask=ttl`,
        {
          method: "PATCH",
          headers: buildGeminiAuthHeaders(apiKey, profile.customHeaders, true),
          body: JSON.stringify({ ttl: `${ttlSeconds}s` }),
        },
      ).catch(() => {
        // Non-fatal TTL refresh failure
      });
    }
    return {
      cachedContentName: existing.cachedContentName,
      cacheKey,
      reused: true,
    };
  }

  const failedUntil = failedCacheCooldowns.get(cacheKey);
  if (failedUntil && failedUntil > now) {
    return null;
  }

  const pdfPart: Record<string, unknown> = pdf.fileUri
    ? {
        fileData: {
          mimeType: "application/pdf",
          fileUri: pdf.fileUri,
        },
      }
    : {
        inlineData: {
          mimeType: "application/pdf",
          data: pdf.dataBase64,
        },
      };

  const payload: Record<string, unknown> = {
    model: `models/${cleanModel}`,
    displayName: cacheKey,
    ttl: `${ttlSeconds}s`,
    contents: [
      {
        role: "user",
        parts: [
          pdfPart,
          {
            text: "Attached research paper document cached for reference across this conversation.",
          },
        ],
      },
    ],
  };

  if (staticSystemPrompt.trim()) {
    payload.systemInstruction = {
      parts: [{ text: staticSystemPrompt.trim() }],
    };
  }
  if (unifiedTool) {
    payload.tools = [unifiedTool];
  }

  try {
    const res = await fetchImpl(`${baseUrl}/cachedContents`, {
      method: "POST",
      headers: buildGeminiAuthHeaders(apiKey, profile.customHeaders, true),
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) {
      failedCacheCooldowns.set(cacheKey, Date.now() + GEMINI_EXPLICIT_CACHE_FAILURE_COOLDOWN_MS);
      return null;
    }

    const parsed = (await res.json().catch(() => null)) as {
      name?: string;
      expireTime?: string;
    } | null;
    const cachedName = typeof parsed?.name === "string" ? parsed.name.trim() : "";
    if (!cachedName) {
      failedCacheCooldowns.set(cacheKey, Date.now() + GEMINI_EXPLICIT_CACHE_FAILURE_COOLDOWN_MS);
      return null;
    }

    const parsedExpire = parsed?.expireTime ? Date.parse(parsed.expireTime) : Number.NaN;
    const expiresAt = Number.isFinite(parsedExpire)
      ? parsedExpire
      : Date.now() + ttlSeconds * 1000;

    activeExplicitCaches.set(cacheKey, {
      cacheKey,
      cachedContentName: cachedName,
      paperKey,
      baseUrl,
      apiKey,
      customHeaders: profile.customHeaders,
      expiresAt,
    });
    failedCacheCooldowns.delete(cacheKey);

    return {
      cachedContentName: cachedName,
      cacheKey,
      reused: false,
    };
  } catch {
    if (!signal?.aborted) {
      failedCacheCooldowns.set(cacheKey, Date.now() + GEMINI_EXPLICIT_CACHE_FAILURE_COOLDOWN_MS);
    }
    return null;
  }
}

/**
 * Best-effort cleanup of explicit Gemini `CachedContent` entries (e.g., when switching away
 * from a paper or shutting down the plugin so users aren't billed for idle storage TTL).
 */
export async function cleanupGeminiExplicitCaches(options?: {
  exceptPaperKey?: string;
  fetchImpl?: FetchLike;
}): Promise<number> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const toDelete: ActiveGeminiCacheEntry[] = [];

  for (const [key, entry] of activeExplicitCaches.entries()) {
    if (options?.exceptPaperKey && entry.paperKey === options.exceptPaperKey) {
      continue;
    }
    activeExplicitCaches.delete(key);
    toDelete.push(entry);
  }

  await Promise.all(
    toDelete.map(async (entry) => {
      try {
        await fetchImpl(`${entry.baseUrl}/${entry.cachedContentName.replace(/^\/+/, "")}`, {
          method: "DELETE",
          headers: buildGeminiAuthHeaders(entry.apiKey, entry.customHeaders, false),
        });
      } catch {
        // Best-effort cleanup; TTL expires automatically upstream
      }
    }),
  );

  return toDelete.length;
}
