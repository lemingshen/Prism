/**
 * Host Manager for Epic 37 — Page-Synced Bilingual PDF Reading Companion (`/bilingual-read`)
 * (`FR-37.1`, `FR-37.2`, `FR-37.3`).
 *
 * Uses dedicated non-AI Machine Translation APIs by default (zero AI token cost):
 *  - Zero-key free engines: **Google Translate (Free)** (default), **Microsoft Bing Translator
 *    (Free)**, **MyMemory (Free)** with automatic free-tier failover (`google` ↔ `bing`).
 *  - Optional BYOK engines (keys encrypted locally in Zotero `Services.logins` via
 *    `credentialStore` namespace `"translation"`): **DeepL API** (Free & Pro), **Azure / Bing
 *    Translator API**, **Google Cloud Translation v2**, and **Local / Self-Hosted LibreTranslate**.
 *  - Strict fail-closed Privacy Guardrails (`FR-37.3`): blocks ALL cloud translation APIs on
 *    protected PDFs, permitting only local loopback LibreTranslate or an explicitly chosen local
 *    loopback LLM (Ollama / LM Studio).
 *  - Persists translated pages in `<ZoteroProfile>/prism-cache/translations/<attachmentKey>.json`
 *    keyed by `(pageNumber, targetLang, engine, textHash)` for `< 10 ms` instant cache hits and
 *    supports optional 1-page lookahead prefetch + `AbortController` cancellation on rapid flips.
 */

import {
  analyzePdfPageFromGeometry,
  extractGraphicsForBilingualPage,
} from "../core/bilingualLayout";
import {
  assembleAlignedBilingualPairs,
  BILINGUAL_CACHE_SCHEMA_VERSION,
  buildBatchedTranslationChunks,
  buildBilingualCacheEntryKey,
  computePageTextHash,
  detectMyMemorySourceLang,
  exportBilingualPagesToHtml,
  exportBilingualPagesToMarkdown,
  extractBingWebSessionParams,
  getBilingualEngineMeta,
  getEngineLangCode,
  parseBilingualCacheFile,
  parseBilingualReaderConfigPref,
  parseBingTranslatorResponse,
  parseDeepLResponse,
  parseGoogleCloudV2Response,
  parseGoogleGtxResponse,
  parseLibreTranslateResponse,
  parseMyMemoryResponse,
  protectMathAndCodeTokens,
  resolveBilingualPrivacyPolicy,
  resolveBilingualTargetLanguage,
  restoreMathAndCodeTokens,
  sanitizeBilingualReaderConfig,
  segmentPdfPageIntoParagraphs,
  serializeBilingualCacheFile,
  splitBatchedTranslationOutput,
  splitLongTextForEngine,
  type BilingualDiskCacheFile,
  type BilingualTargetLanguageOption,
  type BingWebSessionParams,
  type SegmentedPdfParagraph,
} from "../core/bilingualReader";
import { parseResearchPersonaPref } from "../core/persona";
import { isLocalEndpointUrl } from "../core/privacyGuard";
import {
  buildContextAwareAiTranslationMessages,
  buildPopupTranslationCacheKey,
  sanitizeAiTranslationOutput,
  type PaperContextForPopupTranslation,
} from "../core/selectionPopupTranslate";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import type {
  BilingualConfiguredEngineId,
  BilingualExportFormat,
  BilingualExportScope,
  BilingualPageTranslation,
  BilingualPrivacyBlocked,
  BilingualReaderConfig,
  BilingualReaderConfigSummary,
  BilingualTranslationEngineId,
  ProviderProfile,
} from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { detectReadingContext } from "./contextDetector";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";
import { readCachedOcrForAttachment } from "./pdfOcrCache";
import { extractPaperBundle, readPdfAttachmentBytes } from "./pdfTextIndex";
import {
  evaluatePrivacyForZoteroTargets,
  listConfiguredLocalChatProviders,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import {
  clonePdfTextItems,
  findReaderForAttachment,
  getReaderPdfDocument,
  getReaderPdfViewerApp,
  getReaderPdfViewerWindow,
  readPdfPageDimensions,
  type PdfJsPageProxyLike,
} from "./readerAccess";
import { destroyUnpdfDocument, openUnpdfDocument } from "./unpdfCompat";
import {
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const HTTP_TIMEOUT_MS = 16_000;
const BING_SESSION_SAFETY_MARGIN_MS = 60_000;
const MAX_MEM_CACHE_ATTACHMENTS = 24;
const MAX_UNPDF_DOC_CACHE = 3;
const MAX_SELECTION_CACHE_ENTRIES = 200;
const BING_WEB_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

interface CachedUnpdfHandle {
  doc: Awaited<ReturnType<typeof openUnpdfDocument>>;
  mtimeMs?: number;
  numPages?: number;
  lastUsedAt: number;
}

interface LocalIoUtilsLike {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  remove?: (path: string, options?: { ignoreAbsent?: boolean }) => Promise<void>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
}

interface LocalPathUtilsLike {
  join: (...parts: string[]) => string;
}

function getIoUtils(): LocalIoUtilsLike | null {
  const g = globalThis as unknown as { IOUtils?: LocalIoUtilsLike };
  return g.IOUtils && typeof g.IOUtils.writeUTF8 === "function" ? g.IOUtils : null;
}

function getPathUtils(): LocalPathUtilsLike | null {
  const g = globalThis as unknown as { PathUtils?: LocalPathUtilsLike };
  return g.PathUtils && typeof g.PathUtils.join === "function" ? g.PathUtils : null;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
}

function safeParseJson(raw: string): unknown | null {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function sanitizeFileSlug(raw: string): string {
  const cleaned = (raw || "bilingual-reading")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || "bilingual-reading";
}

async function httpRequest(
  method: "GET" | "POST",
  url: string,
  options?: {
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<{ ok: boolean; status: number; text: string; finalUrl: string }> {
  throwIfAborted(options?.signal);
  const headers: Record<string, string> = {
    "User-Agent": "Mozilla/5.0 (compatible; ZoteroPrism/2.1)",
    ...(options?.headers ?? {}),
  };
  const timeoutMs = options?.timeoutMs ?? HTTP_TIMEOUT_MS;

  // Prefer native fetch for local loopback servers (LibreTranslate) and AbortSignal support
  if (typeof fetch === "function") {
    const ctrl = new AbortController();
    const onParentAbort = () => ctrl.abort();
    options?.signal?.addEventListener("abort", onParentAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method,
        headers,
        body: options?.body,
        signal: ctrl.signal,
      });
      const text = await resp.text();
      if (resp.status === 0 && !isLocalEndpointUrl(url)) {
        // Fall through to privileged Zotero.HTTP.request
      } else {
        return { ok: resp.ok, status: resp.status, text, finalUrl: resp.url || url };
      }
    } catch (err) {
      if (options?.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (isLocalEndpointUrl(url)) {
        throw err;
      }
      // Fall through to Zotero.HTTP.request for non-local URLs if fetch is restricted
    } finally {
      clearTimeout(timer);
      options?.signal?.removeEventListener("abort", onParentAbort);
    }
  }

  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                m: string,
                u: string,
                opts: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string; responseURL?: string }>;
            };
          }
        ).HTTP
      : undefined;

  if (zoteroHttp && typeof zoteroHttp.request === "function") {
    const res = await zoteroHttp.request(method, url, {
      headers,
      body: options?.body,
      timeout: timeoutMs,
      noCache: true,
      successCodes: false,
    });
    throwIfAborted(options?.signal);
    const status = Number(res?.status ?? 0);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: typeof res?.responseText === "string" ? res.responseText : "",
      finalUrl: typeof res?.responseURL === "string" && res.responseURL ? res.responseURL : url,
    };
  }

  throw new Error("HTTP client unavailable in current environment.");
}

export interface BilingualTranslatePageResult {
  ok: boolean;
  aborted?: boolean;
  page?: BilingualPageTranslation;
  privacyBlocked?: BilingualPrivacyBlocked;
  error?: string;
}

export interface PopupSelectionTranslateResult {
  ok: boolean;
  aborted?: boolean;
  translatedText?: string;
  targetLang?: string;
  targetLangLabel?: string;
  engine?: BilingualTranslationEngineId;
  engineShortLabel?: string;
  aiEnhanced?: boolean;
  modelLabel?: string;
  noAiProvider?: boolean;
  fromCache?: boolean;
  fallbackUsed?: string;
  privacyBlocked?: boolean;
  error?: string;
}

class BilingualReaderManager {
  private readonly memCache = new Map<string, BilingualDiskCacheFile>();
  private readonly unpdfCache = new Map<string, CachedUnpdfHandle>();
  private readonly selectionCache = new Map<
    string,
    {
      translatedText: string;
      engine: BilingualTranslationEngineId;
      engineShortLabel: string;
      targetLang: string;
      targetLangLabel: string;
    }
  >();
  private activeForegroundController: AbortController | null = null;
  private activeForegroundRequestId: string | null = null;
  private prefetchController: AbortController | null = null;
  private activeSelectionController: AbortController | null = null;
  private cachedBingSession: {
    origin: string;
    params: BingWebSessionParams;
    fetchedAt: number;
    seq: number;
  } | null = null;

  // ── Configuration & Encrypted API Keys ───────────────────────────────────

  public getConfig(): BilingualReaderConfig {
    return parseBilingualReaderConfigPref(getPref<string>("bilingualReaderConfig", "{}"));
  }

  public getConfigSummary(): BilingualReaderConfigSummary {
    const cfg = this.getConfig();
    const safeHas = (id: string): boolean => {
      try {
        return credentialStore.hasSecret("translation", id);
      } catch {
        return false;
      }
    };
    return {
      ...cfg,
      hasDeepLKey: safeHas("deepl"),
      hasAzureKey: safeHas("microsoft_byok"),
      hasGoogleKey: safeHas("google_byok"),
      hasLibreTranslateKey: safeHas("libretranslate"),
    };
  }

  public async saveConfig(
    patch: Partial<BilingualReaderConfig>,
    secrets?: {
      deepl?: string | null;
      microsoft_byok?: string | null;
      google_byok?: string | null;
      libretranslate?: string | null;
    },
  ): Promise<BilingualReaderConfigSummary> {
    const current = this.getConfig();
    const merged = sanitizeBilingualReaderConfig({ ...current, ...patch });
    setPref("bilingualReaderConfig", JSON.stringify(merged));

    if (secrets) {
      const entries: Array<[string, string | null | undefined]> = [
        ["deepl", secrets.deepl],
        ["microsoft_byok", secrets.microsoft_byok],
        ["google_byok", secrets.google_byok],
        ["libretranslate", secrets.libretranslate],
      ];
      for (const [id, val] of entries) {
        if (val === undefined) continue;
        if (val === null || !val.trim()) {
          credentialStore.deleteSecret("translation", id);
        } else {
          await credentialStore.setSecret("translation", id, val.trim());
        }
      }
    }

    return this.getConfigSummary();
  }

  private getApiSecret(id: string): string {
    try {
      return credentialStore.getSecret("translation", id).trim();
    } catch {
      return "";
    }
  }

  // ── Cancellation Controls ────────────────────────────────────────────────

  public cancelForeground(requestId?: string): void {
    if (requestId && this.activeForegroundRequestId && requestId !== this.activeForegroundRequestId) {
      return;
    }
    if (this.activeForegroundController) {
      try {
        this.activeForegroundController.abort();
      } catch {
        // Ignore
      }
      this.activeForegroundController = null;
      this.activeForegroundRequestId = null;
    }
  }

  public cancelPrefetch(): void {
    if (this.prefetchController) {
      try {
        this.prefetchController.abort();
      } catch {
        // Ignore
      }
      this.prefetchController = null;
    }
  }

  public cancelSelectionPopup(): void {
    if (this.activeSelectionController) {
      try {
        this.activeSelectionController.abort();
      } catch {
        // Ignore
      }
      this.activeSelectionController = null;
    }
  }

  public cancelAll(): void {
    this.cancelForeground();
    this.cancelPrefetch();
    this.cancelSelectionPopup();
  }

  // ── Disk & Memory Translation Cache (< 10 ms revisit) ────────────────────

  private getCacheFilePath(attachmentKey: string): string | null {
    const profileDir = getLocalProfileDir();
    const pu = getPathUtils();
    if (!profileDir || !pu) return null;
    const safeKey = attachmentKey.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
    if (!safeKey) return null;
    return pu.join(profileDir, "prism-cache", "translations", `${safeKey}.json`);
  }

  private async loadCacheFile(attachmentKey: string): Promise<BilingualDiskCacheFile> {
    const existing = this.memCache.get(attachmentKey);
    if (existing) return existing;

    const empty: BilingualDiskCacheFile = {
      schemaVersion: BILINGUAL_CACHE_SCHEMA_VERSION,
      attachmentKey,
      updatedAt: Date.now(),
      entries: {},
    };

    const filePath = this.getCacheFilePath(attachmentKey);
    const io = getIoUtils();
    if (filePath && io) {
      try {
        if (await io.exists(filePath)) {
          const raw = await io.readUTF8(filePath);
          const parsed = parseBilingualCacheFile(raw);
          if (parsed) {
            this.putMemCache(attachmentKey, parsed);
            return parsed;
          }
        }
      } catch (err) {
        logger.debug(`BilingualReader cache read skipped: ${formatZoteroError(err)}`);
      }
    }

    this.putMemCache(attachmentKey, empty);
    return empty;
  }

  private putMemCache(attachmentKey: string, data: BilingualDiskCacheFile): void {
    if (this.memCache.size >= MAX_MEM_CACHE_ATTACHMENTS && !this.memCache.has(attachmentKey)) {
      const oldestKey = this.memCache.keys().next().value;
      if (oldestKey) this.memCache.delete(oldestKey);
    }
    this.memCache.set(attachmentKey, data);
  }

  private async persistCacheFile(cache: BilingualDiskCacheFile): Promise<void> {
    cache.updatedAt = Date.now();
    this.putMemCache(cache.attachmentKey, cache);
    const filePath = this.getCacheFilePath(cache.attachmentKey);
    const io = getIoUtils();
    const pu = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!filePath || !io || !pu || !profileDir) return;
    try {
      const dir = pu.join(profileDir, "prism-cache", "translations");
      await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(filePath, serializeBilingualCacheFile(cache));
    } catch (err) {
      logger.debug(`BilingualReader cache write skipped: ${formatZoteroError(err)}`);
    }
  }

  public async clearCacheForAttachment(attachmentKey: string): Promise<boolean> {
    this.memCache.delete(attachmentKey);
    const cachedDoc = this.unpdfCache.get(attachmentKey);
    if (cachedDoc) {
      this.unpdfCache.delete(attachmentKey);
      void destroyUnpdfDocument(cachedDoc.doc).catch(() => {});
    }
    const filePath = this.getCacheFilePath(attachmentKey);
    const io = getIoUtils();
    if (filePath && io && typeof io.remove === "function") {
      try {
        await io.remove(filePath, { ignoreAbsent: true });
      } catch {
        // Ignore removal error
      }
    }
    return true;
  }

  private getCachedPageNumbers(cache: BilingualDiskCacheFile, targetLang: string): number[] {
    const lowerLang = targetLang.toLowerCase();
    const nums = new Set<number>();
    for (const entry of Object.values(cache.entries)) {
      if (entry.targetLang.toLowerCase() === lowerLang) {
        nums.add(entry.pageNumber);
      }
    }
    return Array.from(nums).sort((a, b) => a - b);
  }

  // ── Dedicated Non-AI Machine Translation API Implementations ─────────────

  private async translateViaGoogleGtxSingle(
    text: string,
    targetCode: string,
    signal?: AbortSignal,
  ): Promise<string> {
    // Safety chunking if a single very long academic paragraph exceeds 2,800 chars
    const chunks = splitLongTextForEngine(text, 2800);
    if (chunks.length > 1) {
      const out: string[] = [];
      for (const piece of chunks) {
        throwIfAborted(signal);
        out.push(await this.translateViaGoogleGtxSingle(piece, targetCode, signal));
      }
      return out.join(" ").trim();
    }
    const payloadText = chunks[0] ?? text;
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetCode)}&dt=t`;
    const body = `q=${encodeURIComponent(payloadText)}`;
    const res = await httpRequest("POST", url, {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        Accept: "application/json,text/plain,*/*",
      },
      body,
      signal,
    });
    if (res.ok && res.text) {
      const parsed = safeParseJson(res.text);
      const translated = parsed !== null ? parseGoogleGtxResponse(parsed) : "";
      if (translated) return translated;
    }

    // Mirror fallback: clients5.google.com/translate_a/t
    const mirrorUrl = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(targetCode)}`;
    const res2 = await httpRequest("POST", mirrorUrl, {
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        Accept: "application/json,text/plain,*/*",
      },
      body,
      signal,
    });
    if (!res2.ok) {
      throw new Error(`Google Translate returned HTTP ${res.status || res2.status}`);
    }
    const parsed2 = safeParseJson(res2.text);
    const translated2 = parsed2 !== null ? parseGoogleGtxResponse(parsed2) : "";
    if (!translated2) {
      throw new Error("Google Translate returned an empty or non-JSON response.");
    }
    return translated2;
  }

  private async getBingWebSession(
    signal?: AbortSignal,
    forceRefresh = false,
  ): Promise<{ origin: string; params: BingWebSessionParams; seq: number }> {
    if (
      !forceRefresh &&
      this.cachedBingSession &&
      Date.now() - this.cachedBingSession.fetchedAt <
        Math.max(60_000, this.cachedBingSession.params.ttlMs - BING_SESSION_SAFETY_MARGIN_MS)
    ) {
      this.cachedBingSession.seq += 1;
      return {
        origin: this.cachedBingSession.origin,
        params: this.cachedBingSession.params,
        seq: this.cachedBingSession.seq,
      };
    }

    const hosts = ["https://www.bing.com/translator", "https://cn.bing.com/translator"];
    let lastStatus = 0;
    for (const pageUrl of hosts) {
      try {
        const res = await httpRequest("GET", pageUrl, {
          headers: {
            "User-Agent": BING_WEB_UA,
            Accept: "text/html,application/xhtml+xml,*/*",
          },
          timeoutMs: 12_000,
          signal,
        });
        lastStatus = res.status;
        if (!res.ok || !res.text) continue;
        const parsed = extractBingWebSessionParams(res.text);
        if (!parsed) continue;
        let origin = "https://www.bing.com";
        try {
          origin = new URL(res.finalUrl || pageUrl).origin;
        } catch {
          origin = pageUrl.startsWith("https://cn.") ? "https://cn.bing.com" : "https://www.bing.com";
        }
        this.cachedBingSession = {
          origin,
          params: parsed,
          fetchedAt: Date.now(),
          seq: 1,
        };
        return { origin, params: parsed, seq: 1 };
      } catch (err) {
        if (signal?.aborted) throw err;
      }
    }
    throw new Error(`Bing Translator session init failed (HTTP ${lastStatus || 0}).`);
  }

  private async translateViaBingWebSingle(
    text: string,
    targetCode: string,
    signal?: AbortSignal,
    allowSessionRetry = true,
  ): Promise<string> {
    // Bing Web `ttranslatev3` enforces a strict 1,000-char limit per request
    const chunks = splitLongTextForEngine(text, 920);
    if (chunks.length > 1) {
      const translatedChunks: string[] = [];
      for (const piece of chunks) {
        throwIfAborted(signal);
        translatedChunks.push(await this.translateViaBingWebSingle(piece, targetCode, signal, true));
      }
      return translatedChunks.join(" ").trim();
    }

    const payloadText = chunks[0] ?? text;
    const session = await this.getBingWebSession(signal, !allowSessionRetry);
    const url = `${session.origin}/ttranslatev3?isVertical=1&IG=${encodeURIComponent(session.params.ig)}&IID=${encodeURIComponent(session.params.iid)}.${session.seq}`;
    const body =
      `fromLang=auto-detect&to=${encodeURIComponent(targetCode)}` +
      `&text=${encodeURIComponent(payloadText)}` +
      `&token=${encodeURIComponent(session.params.token)}` +
      `&key=${encodeURIComponent(session.params.key)}`;

    const res = await httpRequest("POST", url, {
      headers: {
        "User-Agent": BING_WEB_UA,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json,text/plain,*/*",
        Referer: `${session.origin}/translator`,
      },
      body,
      signal,
    });

    if ((res.status === 401 || res.status === 403) && allowSessionRetry) {
      this.cachedBingSession = null;
      return this.translateViaBingWebSingle(payloadText, targetCode, signal, false);
    }
    if (!res.ok) {
      throw new Error(`Bing Translator returned HTTP ${res.status}.`);
    }

    const parsedJson = safeParseJson(res.text);
    const parsed = parsedJson !== null ? parseBingTranslatorResponse(parsedJson) : [];
    const translated = (parsed[0] ?? "").trim();
    if (!translated) {
      if (allowSessionRetry) {
        this.cachedBingSession = null;
        return this.translateViaBingWebSingle(payloadText, targetCode, signal, false);
      }
      throw new Error("Bing Translator returned an empty or rate-limited response.");
    }
    return translated;
  }

  private async translateViaMyMemorySingle(
    text: string,
    targetCode: string,
    signal?: AbortSignal,
  ): Promise<string> {
    // MyMemory GET enforces a strict 500-char query ceiling; split longer academic paragraphs safely
    const chunks = splitLongTextForEngine(text, 420);
    if (chunks.length > 1) {
      const translatedChunks: string[] = [];
      for (const piece of chunks) {
        throwIfAborted(signal);
        translatedChunks.push(await this.translateViaMyMemorySingle(piece, targetCode, signal));
      }
      return translatedChunks.join(" ").trim();
    }

    const payloadText = chunks[0] ?? text;
    const srcLang = detectMyMemorySourceLang(payloadText, targetCode);
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(payloadText)}&langpair=${encodeURIComponent(`${srcLang}|${targetCode}`)}`;
    const res = await httpRequest("GET", url, {
      headers: { Accept: "application/json" },
      signal,
    });
    if (!res.ok) {
      throw new Error(`MyMemory returned HTTP ${res.status}.`);
    }
    const parsedJson = safeParseJson(res.text);
    const translated = parsedJson !== null ? parseMyMemoryResponse(parsedJson) : "";
    if (!translated) {
      throw new Error("MyMemory returned an empty or rate-limited response.");
    }
    return translated;
  }

  private async translateViaDeepLBatch(
    texts: readonly string[],
    targetCode: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    const apiKey = this.getApiSecret("deepl");
    if (!apiKey) {
      throw new Error("DeepL API key not configured. Add it in Prism Settings → Bilingual Reading.");
    }
    const isFreeKey = apiKey.endsWith(":fx");
    const endpoint = isFreeKey
      ? "https://api-free.deepl.com/v2/translate"
      : "https://api.deepl.com/v2/translate";
    const res = await httpRequest("POST", endpoint, {
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        text: texts,
        target_lang: targetCode,
      }),
      signal,
    });
    if (!res.ok) {
      throw new Error(`DeepL API returned HTTP ${res.status}.`);
    }
    const parsedJson = safeParseJson(res.text);
    const parsed = parsedJson !== null ? parseDeepLResponse(parsedJson) : [];
    if (parsed.length !== texts.length) {
      throw new Error("DeepL API returned mismatched paragraph count.");
    }
    return parsed;
  }

  private async translateViaAzureByokBatch(
    texts: readonly string[],
    targetCode: string,
    azureRegion: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    const apiKey = this.getApiSecret("microsoft_byok");
    if (!apiKey) {
      throw new Error("Azure Translator key not configured. Add it in Prism Settings.");
    }
    const url = `https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=${encodeURIComponent(targetCode)}`;
    const headers: Record<string, string> = {
      "Ocp-Apim-Subscription-Key": apiKey,
      "Content-Type": "application/json; charset=UTF-8",
      Accept: "application/json",
    };
    if (azureRegion.trim()) {
      headers["Ocp-Apim-Subscription-Region"] = azureRegion.trim();
    }
    const res = await httpRequest("POST", url, {
      headers,
      body: JSON.stringify(texts.map((t) => ({ Text: t }))),
      signal,
    });
    if (!res.ok) {
      throw new Error(`Azure Translator returned HTTP ${res.status}.`);
    }
    const parsedJson = safeParseJson(res.text);
    const parsed = parsedJson !== null ? parseBingTranslatorResponse(parsedJson) : [];
    if (parsed.length !== texts.length) {
      throw new Error("Azure Translator returned mismatched paragraph count.");
    }
    return parsed;
  }

  private async translateViaGoogleByokBatch(
    texts: readonly string[],
    targetCode: string,
    signal?: AbortSignal,
  ): Promise<string[]> {
    const apiKey = this.getApiSecret("google_byok");
    if (!apiKey) {
      throw new Error("Google Cloud Translation API key not configured. Add it in Prism Settings.");
    }
    const url = `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`;
    const res = await httpRequest("POST", url, {
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        Accept: "application/json",
      },
      body: JSON.stringify({
        q: texts,
        target: targetCode,
        format: "text",
      }),
      signal,
    });
    if (!res.ok) {
      throw new Error(`Google Cloud Translation returned HTTP ${res.status}.`);
    }
    const parsedJson = safeParseJson(res.text);
    const parsed = parsedJson !== null ? parseGoogleCloudV2Response(parsedJson) : [];
    if (parsed.length !== texts.length) {
      throw new Error("Google Cloud Translation returned mismatched paragraph count.");
    }
    return parsed;
  }

  private async translateViaLibreTranslateSingle(
    text: string,
    targetCode: string,
    baseUrl: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const cleanBase = baseUrl.trim().replace(/\/+$/, "");
    const endpoint = cleanBase.endsWith("/translate") ? cleanBase : `${cleanBase}/translate`;
    const apiKey = this.getApiSecret("libretranslate");
    const payload: Record<string, string> = {
      q: text,
      source: "auto",
      target: targetCode,
      format: "text",
    };
    if (apiKey) payload.api_key = apiKey;

    const res = await httpRequest("POST", endpoint, {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) {
      throw new Error(`LibreTranslate returned HTTP ${res.status}.`);
    }
    const parsedJson = safeParseJson(res.text);
    const translated = parsedJson !== null ? parseLibreTranslateResponse(parsedJson) : "";
    if (!translated) {
      throw new Error("LibreTranslate returned an empty translation.");
    }
    return translated;
  }

  private async translateViaLocalLlmSingle(
    maskedText: string,
    lang: BilingualTargetLanguageOption,
    profile: ProviderProfile,
    apiKey: string,
    runtime: ProviderRuntime,
    signal?: AbortSignal,
  ): Promise<string> {
    const res = await streamChatCompletion({
      profile,
      apiKey,
      messages: [
        {
          role: "system",
          parts: [
            {
              type: "text",
              text: `You are a precise academic translator. Translate the user's text into ${lang.label}. Preserve EVERY placeholder token like ZXM0XZ, ZXM1XZ, ZXP1XZ verbatim without changing letters or digits. Output ONLY the translated text with zero commentary.`,
            },
          ],
        },
        {
          role: "user",
          parts: [{ type: "text", text: maskedText }],
        },
      ],
      reasoningEffort: "low",
      enableNativeTools: false,
      enablePromptCaching: false,
      maxTransientRetries: 1,
      signal,
      runtime,
    });
    throwIfAborted(signal);
    return res.text.trim();
  }

  private async translateTextsWithEngine(params: {
    engine: BilingualTranslationEngineId;
    config: BilingualReaderConfig;
    lang: BilingualTargetLanguageOption;
    paragraphs: ReturnType<typeof segmentPdfPageIntoParagraphs>;
    signal?: AbortSignal;
    localLlm?: { profile: ProviderProfile; apiKey: string; runtime: ProviderRuntime };
  }): Promise<Map<number, string>> {
    const { engine, config, lang, paragraphs, signal, localLlm } = params;
    const meta = getBilingualEngineMeta(engine);
    const targetCode = getEngineLangCode(lang, engine);
    const batches = buildBatchedTranslationChunks(paragraphs, meta.maxBatchChars);
    const translatedByIndex = new Map<number, string>();

    const translateSingleText = async (singleMasked: string): Promise<string> => {
      throwIfAborted(signal);
      switch (engine) {
        case "google":
          return this.translateViaGoogleGtxSingle(singleMasked, targetCode, signal);
        case "mymemory":
          return this.translateViaMyMemorySingle(singleMasked, targetCode, signal);
        case "libretranslate":
          return this.translateViaLibreTranslateSingle(
            singleMasked,
            targetCode,
            config.libreTranslateUrl,
            signal,
          );
        case "local_llm":
          if (!localLlm) throw new Error("No local LLM profile available.");
          return this.translateViaLocalLlmSingle(
            singleMasked,
            lang,
            localLlm.profile,
            localLlm.apiKey,
            localLlm.runtime,
            signal,
          );
        case "bing":
          return this.translateViaBingWebSingle(singleMasked, targetCode, signal);
        case "deepl": {
          const arr = await this.translateViaDeepLBatch([singleMasked], targetCode, signal);
          return arr[0] ?? singleMasked;
        }
        case "microsoft_byok": {
          const arr = await this.translateViaAzureByokBatch(
            [singleMasked],
            targetCode,
            config.azureRegion,
            signal,
          );
          return arr[0] ?? singleMasked;
        }
        case "google_byok": {
          const arr = await this.translateViaGoogleByokBatch([singleMasked], targetCode, signal);
          return arr[0] ?? singleMasked;
        }
      }
    };

    for (const batch of batches) {
      throwIfAborted(signal);
      let translatedMaskedList: string[] | null = null;

      if (meta.supportsArrayBatch) {
        if (engine === "deepl") {
          translatedMaskedList = await this.translateViaDeepLBatch(
            batch.maskedTexts,
            targetCode,
            signal,
          );
        } else if (engine === "microsoft_byok") {
          translatedMaskedList = await this.translateViaAzureByokBatch(
            batch.maskedTexts,
            targetCode,
            config.azureRegion,
            signal,
          );
        } else if (engine === "google_byok") {
          translatedMaskedList = await this.translateViaGoogleByokBatch(
            batch.maskedTexts,
            targetCode,
            signal,
          );
        }
      } else if (batch.maskedTexts.length === 1) {
        translatedMaskedList = [await translateSingleText(batch.maskedTexts[0]!)];
      } else {
        // Batched single-string translation with sentinel alignment check
        const joinedRes = await translateSingleText(batch.joinedPayload);
        translatedMaskedList = splitBatchedTranslationOutput(joinedRes, batch.maskedTexts.length);
        // If sentinel alignment broke, gracefully translate each paragraph in the batch individually
        if (!translatedMaskedList) {
          translatedMaskedList = [];
          for (const masked of batch.maskedTexts) {
            throwIfAborted(signal);
            translatedMaskedList.push(await translateSingleText(masked));
          }
        }
      }

      if (translatedMaskedList) {
        for (let i = 0; i < batch.paragraphIndices.length; i += 1) {
          const pIdx = batch.paragraphIndices[i]!;
          const rawOut = translatedMaskedList[i] ?? "";
          const restored = restoreMathAndCodeTokens(rawOut, batch.tokenMaps[i]!.tokens);
          translatedByIndex.set(pIdx, restored);
        }
      }
    }

    return translatedByIndex;
  }

  // ── Resolve Active Zotero PDF Item ───────────────────────────────────────

  private resolveTargetPdf(
    win: Window,
    itemKey?: string,
    attachmentKey?: string,
    libraryID?: number,
  ): {
    item: Zotero.Item | null;
    itemKey?: string;
    attachmentKey?: string;
    libraryID?: number;
    paperTitle: string;
    totalPages?: number;
  } {
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const targetItemKey = itemKey || ctx.itemKey || undefined;
    const targetAttKey = attachmentKey || ctx.attachmentKey || undefined;
    const targetLibId =
      libraryID ??
      ctx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

    let item: Zotero.Item | null = null;
    if (typeof Zotero !== "undefined") {
      try {
        if (targetItemKey) {
          const loaded = Zotero.Items.getByLibraryAndKey(targetLibId, targetItemKey);
          if (loaded && typeof loaded === "object" && !loaded.deleted) {
            item = loaded;
          }
        }
        if (!item && targetAttKey) {
          const loadedAtt = Zotero.Items.getByLibraryAndKey(targetLibId, targetAttKey);
          if (loadedAtt && typeof loadedAtt === "object" && !loadedAtt.deleted) {
            item = loadedAtt.parentItem && !loadedAtt.parentItem.deleted ? loadedAtt.parentItem : loadedAtt;
          }
        }
      } catch {
        item = null;
      }
    }

    const paperTitle =
      String(item?.getField?.("title") ?? ctx.title ?? "Untitled PDF").trim() || "Untitled PDF";
    return {
      item,
      itemKey: item?.key ?? targetItemKey,
      attachmentKey: targetAttKey ?? item?.key,
      libraryID: item?.libraryID ?? targetLibId,
      paperTitle,
      totalPages: ctx.totalPages ?? undefined,
    };
  }

  // ── Geometry-First Single-Page PDF Extraction & Segmentation ─────────────

  private resolvePdfAttachmentItem(
    item: Zotero.Item,
    explicitAttachmentKey?: string,
    libraryID?: number,
  ): Zotero.Item | null {
    try {
      if (explicitAttachmentKey && typeof Zotero !== "undefined") {
        const libId = libraryID ?? item.libraryID ?? Zotero.Libraries.userLibraryID;
        const att = Zotero.Items.getByLibraryAndKey(libId, explicitAttachmentKey);
        if (att && !att.deleted && att.isAttachment?.()) {
          const mime = String(att.attachmentContentType ?? "").toLowerCase();
          if (att.isPDFAttachment?.() || mime === "application/pdf") {
            return att;
          }
        }
      }
      if (item.isAttachment?.()) {
        const mime = String(item.attachmentContentType ?? "").toLowerCase();
        return item.isPDFAttachment?.() || mime === "application/pdf" ? item : null;
      }
      const attIds = item.getAttachments?.() ?? [];
      for (const id of attIds) {
        const att = Zotero.Items.get(id);
        if (!att || att.deleted) continue;
        const mime = String(att.attachmentContentType ?? "").toLowerCase();
        if (att.isPDFAttachment?.() || mime === "application/pdf") {
          return att;
        }
      }
    } catch {
      // Fall back to extractPaperBundle
    }
    return null;
  }

  private async getOrOpenUnpdfDoc(
    win: Window,
    attachment: Zotero.Item,
  ): Promise<CachedUnpdfHandle | null> {
    const attKey = attachment.key;
    const raw = await readPdfAttachmentBytes(attKey, attachment.libraryID);
    if (!raw?.bytes?.byteLength) return null;

    const existing = this.unpdfCache.get(attKey);
    if (existing && (raw.mtimeMs === undefined || existing.mtimeMs === raw.mtimeMs)) {
      existing.lastUsedAt = Date.now();
      return existing;
    }
    if (existing) {
      this.unpdfCache.delete(attKey);
      void destroyUnpdfDocument(existing.doc).catch(() => {});
    }

    // Evict least-recently-used handle if cache full
    if (this.unpdfCache.size >= MAX_UNPDF_DOC_CACHE) {
      let oldestKey: string | null = null;
      let oldestTs = Number.POSITIVE_INFINITY;
      for (const [k, h] of this.unpdfCache.entries()) {
        if (h.lastUsedAt < oldestTs) {
          oldestTs = h.lastUsedAt;
          oldestKey = k;
        }
      }
      if (oldestKey) {
        const evicted = this.unpdfCache.get(oldestKey);
        this.unpdfCache.delete(oldestKey);
        if (evicted) void destroyUnpdfDocument(evicted.doc).catch(() => {});
      }
    }

    const doc = await openUnpdfDocument(raw.bytes, win);
    const numPages = Math.max(0, Number(doc.numPages ?? 0)) || undefined;
    const handle: CachedUnpdfHandle = {
      doc,
      mtimeMs: raw.mtimeMs,
      numPages,
      lastUsedAt: Date.now(),
    };
    this.unpdfCache.set(attKey, handle);
    return handle;
  }

  private async extractSegmentedPageFromOpenReader(
    win: Window,
    attachment: Zotero.Item,
    pageNum: number,
    signal?: AbortSignal,
  ): Promise<{
    paragraphs: SegmentedPdfParagraph[];
    canonicalText: string;
    totalPages?: number;
    droppedGarbledLines?: number;
  } | null> {
    try {
      // If Vision OCR cache exists for this page, prefer the clean OCR Markdown via text segmenter
      const ocrRecord = await readCachedOcrForAttachment(attachment);
      const ocrPage = ocrRecord?.pages?.[String(pageNum)];
      if (ocrPage?.text?.trim()) {
        const paragraphs = segmentPdfPageIntoParagraphs(ocrPage.text, pageNum);
        if (paragraphs.length > 0) {
          return {
            paragraphs,
            canonicalText: paragraphs.map((p) => `${p.kind}:${p.text}`).join("\n"),
            totalPages: ocrRecord?.totalPages,
          };
        }
      }

      throwIfAborted(signal);

      // Strategy 1 (Primary, Zero-Xray): Bundled `unpdf` (`pdfjs-dist` v5) running directly inside
      // System Principal — guarantees full `transform`, `fontName`, AND `getOperatorList()` graphics
      // geometry on every Zotero 7/8/9/10 release without cross-compartment Xray wrapper errors!
      let spans: ReturnType<typeof clonePdfTextItems> = [];
      let pageWidth = 612;
      let pageHeight = 792;
      let viewBox: [number, number, number, number] = [0, 0, 612, 792];
      let rotate = 0;
      let numPages: number | undefined;
      let graphicPrimitives: ReturnType<typeof extractGraphicsForBilingualPage> = [];

      try {
        const unpdfHandle = await this.getOrOpenUnpdfDoc(win, attachment);
        throwIfAborted(signal);
        if (unpdfHandle && (!unpdfHandle.numPages || pageNum <= unpdfHandle.numPages)) {
          numPages = unpdfHandle.numPages;
          const uPage = (await unpdfHandle.doc.getPage(pageNum)) as unknown as {
            rotate?: number;
            view?: ArrayLike<number>;
            getViewport?: (opts: { scale: number }) => {
              width: number;
              height: number;
              viewBox?: ArrayLike<number>;
            };
            getTextContent: () => Promise<{ items?: ArrayLike<unknown> }>;
            getOperatorList?: () => Promise<{
              fnArray: ArrayLike<number>;
              argsArray: ArrayLike<unknown>;
            }>;
          };
          throwIfAborted(signal);
          const tc = await uPage.getTextContent();
          throwIfAborted(signal);
          spans = clonePdfTextItems(tc?.items);
          const vp = typeof uPage.getViewport === "function" ? uPage.getViewport({ scale: 1 }) : null;
          if (vp && Number.isFinite(vp.width) && Number.isFinite(vp.height) && vp.width > 10 && vp.height > 10) {
            pageWidth = vp.width;
            pageHeight = vp.height;
            if (vp.viewBox && vp.viewBox.length >= 4) {
              viewBox = [
                Number(vp.viewBox[0]),
                Number(vp.viewBox[1]),
                Number(vp.viewBox[2]),
                Number(vp.viewBox[3]),
              ];
            } else {
              viewBox = [0, 0, vp.width, vp.height];
            }
          } else {
            const dims = readPdfPageDimensions(uPage as unknown as PdfJsPageProxyLike);
            pageWidth = dims.width;
            pageHeight = dims.height;
            viewBox = dims.viewBox;
          }
          rotate = typeof uPage.rotate === "number" ? uPage.rotate : 0;

          if (spans.length > 0 && typeof uPage.getOperatorList === "function") {
            try {
              const opList = await uPage.getOperatorList();
              graphicPrimitives = extractGraphicsForBilingualPage(
                opList,
                pageWidth,
                pageHeight,
                viewBox,
                rotate,
              );
            } catch {
              // Caption-anchored exclusion still protects figure labels
            }
          }
        }
      } catch (unpdfErr) {
        if (signal?.aborted) throw unpdfErr;
        logger.debug(`BilingualReader unpdf extraction fell back to open Reader: ${formatZoteroError(unpdfErr)}`);
      }

      // Strategy 2 (Fallback): Live open Zotero PDF.js reader with Xray `.wrappedJSObject` unwrap
      if (spans.length === 0) {
        const openReader = findReaderForAttachment(win, attachment.id);
        if (openReader) {
          const pdfApp = getReaderPdfViewerApp(openReader);
          const viewerWin = getReaderPdfViewerWindow(openReader);
          let pdfDoc = getReaderPdfDocument(openReader);
          if (!pdfDoc && pdfApp?.pdfLoadingTask?.promise) {
            const loaded = await Promise.race([
              pdfApp.pdfLoadingTask.promise,
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
            ]);
            if (loaded && typeof loaded.getPage === "function") {
              pdfDoc = loaded;
            }
          }
          throwIfAborted(signal);
          const pageView = pdfApp?.pdfViewer?._pages?.[pageNum - 1];
          numPages =
            numPages ??
            (Math.max(0, Number(pdfDoc?.numPages ?? 0) || Number(pdfApp?.pagesCount ?? 0)) ||
              undefined);

          let rawPage: PdfJsPageProxyLike | null = null;
          if (pdfDoc && typeof pdfDoc.getPage === "function" && (!numPages || pageNum <= numPages)) {
            try {
              rawPage = await pdfDoc.getPage(pageNum);
            } catch {
              rawPage = null;
            }
          }
          const unwrapPage = (p: PdfJsPageProxyLike | null | undefined): PdfJsPageProxyLike | null => {
            if (!p) return null;
            if (typeof p.getTextContent === "function") return p;
            const unwrapped = (p as unknown as { wrappedJSObject?: PdfJsPageProxyLike }).wrappedJSObject;
            return unwrapped && typeof unwrapped.getTextContent === "function" ? unwrapped : null;
          };
          const pageObj = unwrapPage(rawPage) ?? unwrapPage(pageView?.pdfPage);
          if (pageObj) {
            const tc = await pageObj.getTextContent();
            throwIfAborted(signal);
            spans = clonePdfTextItems(tc?.items);
            const dims = readPdfPageDimensions(pageObj, viewerWin, pageView);
            pageWidth = dims.width;
            pageHeight = dims.height;
            viewBox = dims.viewBox;
            rotate = typeof pageObj.rotate === "number" ? pageObj.rotate : 0;
            if (spans.length > 0 && typeof pageObj.getOperatorList === "function") {
              try {
                const opList = await pageObj.getOperatorList();
                graphicPrimitives = extractGraphicsForBilingualPage(
                  opList,
                  pageWidth,
                  pageHeight,
                  viewBox,
                  rotate,
                );
              } catch {
                // Non-fatal
              }
            }
          }
        }
      }

      if (spans.length === 0) return null;
      throwIfAborted(signal);

      const analyzed = analyzePdfPageFromGeometry({
        spans,
        pageWidth,
        pageHeight,
        viewBox,
        rotate,
        graphicPrimitives,
        pageNumber: pageNum,
      });
      if (analyzed.paragraphs.length === 0) {
        if (analyzed.droppedGarbledLines >= 4) {
          return {
            paragraphs: [],
            canonicalText: "",
            totalPages: numPages,
            droppedGarbledLines: analyzed.droppedGarbledLines,
          };
        }
        return null;
      }

      return {
        paragraphs: analyzed.paragraphs,
        canonicalText: analyzed.paragraphs.map((p) => `${p.kind}:${p.text}`).join("\n"),
        totalPages: numPages,
        droppedGarbledLines: analyzed.droppedGarbledLines,
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      logger.debug(`BilingualReader geometry extraction fell back to text bundle: ${formatZoteroError(err)}`);
      return null;
    }
  }

  // ── Core Translate Page Entry Point (FR-37.1, FR-37.2, FR-37.3) ──────────

  public async translatePage(params: {
    win: Window;
    requestId: string;
    itemKey?: string;
    attachmentKey?: string;
    libraryID?: number;
    pageNumber: number;
    targetLang?: string;
    engine?: BilingualTranslationEngineId;
    forceRetranslate?: boolean;
    overrideLocalProviderId?: string;
    overrideLocalModel?: string;
    uiLocale?: string;
    runtime: ProviderRuntime;
    isPrefetch?: boolean;
  }): Promise<BilingualTranslatePageResult> {
    const { win, requestId, isPrefetch = false } = params;

    let ctrl: AbortController;
    if (isPrefetch) {
      this.cancelPrefetch();
      ctrl = new AbortController();
      this.prefetchController = ctrl;
    } else {
      // Cancel any stale in-flight page translation & prefetch on rapid page flip
      this.cancelForeground();
      this.cancelPrefetch();
      ctrl = new AbortController();
      this.activeForegroundController = ctrl;
      this.activeForegroundRequestId = requestId;
    }

    const startedAt = Date.now();
    try {
      const config = this.getConfig();
      const persona = parseResearchPersonaPref(getPref("researchPersona", ""));
      const resolvedLang = resolveBilingualTargetLanguage({
        explicitTargetLang: params.targetLang || config.targetLang,
        persona,
        uiLocale: params.uiLocale,
      });

      const target = this.resolveTargetPdf(
        win,
        params.itemKey,
        params.attachmentKey,
        params.libraryID,
      );
      if (!target.item || !target.attachmentKey) {
        return {
          ok: false,
          error: "Open a PDF in Zotero Reader to use Bilingual Read.",
        };
      }

      const requestedEngine: BilingualTranslationEngineId = params.overrideLocalProviderId
        ? "local_llm"
        : (params.engine ?? config.engine);

      // FR-37.3: Fail-Closed Privacy Guardrail check BEFORE extracting/transmitting page text
      const privacyProbeProfile: ProviderProfile = {
        id: "bilingual-privacy-probe",
        name: "Bilingual Translation API",
        category: "other",
        apiStyle: "openai",
        baseUrl: "https://translate.googleapis.com",
        model: "translate",
        apiKeyRequired: false,
      };
      const privacyEval = await evaluatePrivacyForZoteroTargets({
        profile: privacyProbeProfile,
        items: [target.item],
        libraryID: target.libraryID,
      });
      const isProtectedPdf =
        !privacyEval.decision.allowed || privacyEval.decision.matches.length > 0;
      const privacyCheckFailed = privacyEval.decision.reason === "metadata_ambiguous";

      const policy = resolveBilingualPrivacyPolicy({
        requestedEngine,
        libreTranslateUrl: config.libreTranslateUrl,
        isProtectedPdf,
        privacyCheckFailed,
        protectedReasons: privacyEval.decision.matches.map(
          (m) => m.reason || `Protected PDF: ${m.title}`,
        ),
      });

      if (!policy.allowed) {
        const localProviders = listConfiguredLocalChatProviders();
        const hasLocalLibreTranslate = Boolean(
          config.libreTranslateUrl && isLocalEndpointUrl(config.libreTranslateUrl),
        );
        return {
          ok: false,
          privacyBlocked: {
            engineLabel: getBilingualEngineMeta(requestedEngine).label,
            blockedItems:
              privacyEval.decision.matches.length > 0
                ? privacyEval.decision.matches.map((m) => ({
                    itemKey: m.itemKey,
                    title: m.title || target.paperTitle,
                    reasons: m.reason ? [m.reason] : ["Protected by Local-Only Privacy Guardrail"],
                  }))
                : [
                    {
                      itemKey: target.itemKey ?? "pdf",
                      title: target.paperTitle,
                      reasons: policy.reasons,
                    },
                  ],
            hasLocalLibreTranslate,
            localProviders,
          },
        };
      }

      const effectiveEngine = policy.effectiveEngine;
      const pageNum = Math.max(1, Math.floor(params.pageNumber));

      // Prefer exact single-page PDF.js geometry segmentation (column-aware, running header/footer
      // stripping, diagram label exclusion, strict caption isolation, zero-parskip indent breaks)
      const pdfAttachment = this.resolvePdfAttachmentItem(
        target.item,
        target.attachmentKey,
        target.libraryID,
      );
      let effectiveAttKey = pdfAttachment?.key || target.attachmentKey;
      let totalPages = target.totalPages;
      let paragraphs: SegmentedPdfParagraph[] = [];
      let hashInputText = "";

      let droppedGarbledOnlyPage = false;
      if (pdfAttachment) {
        const geo = await this.extractSegmentedPageFromOpenReader(
          win,
          pdfAttachment,
          pageNum,
          ctrl.signal,
        );
        if (geo && geo.paragraphs.length > 0) {
          paragraphs = geo.paragraphs;
          hashInputText = geo.canonicalText;
          totalPages = geo.totalPages ?? totalPages;
        } else if (geo && (geo.droppedGarbledLines ?? 0) >= 4) {
          droppedGarbledOnlyPage = true;
        }
      }

      if (droppedGarbledOnlyPage && paragraphs.length === 0) {
        return {
          ok: false,
          error: `Page ${pageNum} has a garbled PDF font encoding (broken ToUnicode CMap). Run Vision OCR first for clean text & translation.`,
        };
      }

      // Graceful fallback when PDF is not open in PDF.js (or EPUB / Zotero fulltext cache)
      if (paragraphs.length === 0) {
        const bundle = await extractPaperBundle(win, target.item, pageNum, [pageNum], {
          skipPdf2Md: true,
          maxPages: 1,
          signal: ctrl.signal,
        });
        throwIfAborted(ctrl.signal);

        if (bundle.extractionSource === "metadata") {
          return {
            ok: false,
            error:
              "This PDF has no extractable text layer. Run Vision OCR first if this is a scanned PDF.",
          };
        }

        const pageObj = bundle.pages.find((p) => p.pageNumber === pageNum) ?? null;
        const rawPageText = pageObj?.text ?? "";
        effectiveAttKey = bundle.attachmentKey || effectiveAttKey;
        totalPages = bundle.totalPages || totalPages;

        if (!rawPageText.trim()) {
          return {
            ok: false,
            error: `Page ${pageNum} contains no extractable text layer. Run Vision OCR first if this is a scanned PDF.`,
          };
        }

        paragraphs = segmentPdfPageIntoParagraphs(rawPageText, pageNum);
        hashInputText = paragraphs.map((p) => `${p.kind}:${p.text}`).join("\n") || rawPageText;
      }

      if (paragraphs.length === 0) {
        return {
          ok: false,
          error: `No translatable paragraphs found on page ${pageNum}.`,
        };
      }

      const textHash = computePageTextHash(hashInputText);
      const cache = await this.loadCacheFile(effectiveAttKey);
      const cacheKey = buildBilingualCacheEntryKey(
        pageNum,
        resolvedLang.code,
        effectiveEngine,
        textHash,
      );

      const scheduleNextPagePrefetch = () => {
        if (
          isPrefetch ||
          !config.autoTranslate ||
          !config.prefetchNextPage ||
          !totalPages ||
          pageNum >= totalPages ||
          ctrl.signal.aborted
        ) {
          return;
        }
        const nextPage = pageNum + 1;
        const alreadyCachedNext = Object.values(cache.entries).some(
          (e) =>
            e.pageNumber === nextPage &&
            e.targetLang.toLowerCase() === resolvedLang.code.toLowerCase() &&
            e.engine === effectiveEngine,
        );
        if (alreadyCachedNext) return;
        void this.translatePage({
          win,
          requestId: `prefetch-${nextPage}`,
          itemKey: target.itemKey,
          attachmentKey: effectiveAttKey,
          libraryID: target.libraryID,
          pageNumber: nextPage,
          targetLang: resolvedLang.code,
          engine: effectiveEngine,
          overrideLocalProviderId: params.overrideLocalProviderId,
          overrideLocalModel: params.overrideLocalModel,
          uiLocale: params.uiLocale,
          runtime: params.runtime,
          isPrefetch: true,
        }).catch(() => {
          // Prefetch failures are silently ignored
        });
      };

      // Instant < 10 ms cache hit (0 API calls!) — still prefetches Page N+1 if uncached
      if (!params.forceRetranslate && cache.entries[cacheKey]) {
        const cachedPage = cache.entries[cacheKey]!;
        const cachedNums = this.getCachedPageNumbers(cache, resolvedLang.code);
        scheduleNextPagePrefetch();
        return {
          ok: true,
          page: {
            ...cachedPage,
            totalPages: totalPages ?? cachedPage.totalPages,
            fromCache: true,
            cachedPageNumbers: cachedNums,
          },
        };
      }

      // Resolve local LLM only when explicitly chosen on a privacy-protected PDF
      let localLlm: { profile: ProviderProfile; apiKey: string; runtime: ProviderRuntime } | undefined;
      if (effectiveEngine === "local_llm") {
        const base = params.overrideLocalProviderId
          ? providerStore.getProfile(params.overrideLocalProviderId)
          : null;
        if (!base || !isLocalEndpointUrl(base.baseUrl)) {
          return {
            ok: false,
            error: "Selected local provider is unavailable or not a loopback local endpoint.",
          };
        }
        const profile = params.overrideLocalModel
          ? materializeProfileWithModel(base, params.overrideLocalModel)
          : base;
        localLlm = {
          profile,
          apiKey: providerStore.resolveApiKey(profile.id) ?? "",
          runtime: params.runtime,
        };
      }

      let activeEngine = effectiveEngine;
      let fallbackUsed: string | undefined;
      let translatedMap: Map<number, string>;

      try {
        translatedMap = await this.translateTextsWithEngine({
          engine: activeEngine,
          config,
          lang: resolvedLang,
          paragraphs,
          signal: ctrl.signal,
          localLlm,
        });
      } catch (primaryErr) {
        if (ctrl.signal.aborted) {
          return { ok: false, aborted: true };
        }
        // Seamless zero-key failover ONLY on non-protected PDFs (`google` <-> `bing`)
        if (!isProtectedPdf && (activeEngine === "google" || activeEngine === "bing")) {
          const backupEngine: BilingualTranslationEngineId =
            activeEngine === "google" ? "bing" : "google";
          logger.debug(
            `BilingualReader ${activeEngine} failed (${formatZoteroError(primaryErr)}); falling back to ${backupEngine}`,
          );
          activeEngine = backupEngine;
          fallbackUsed = getBilingualEngineMeta(backupEngine).label;
          translatedMap = await this.translateTextsWithEngine({
            engine: backupEngine,
            config,
            lang: resolvedLang,
            paragraphs,
            signal: ctrl.signal,
          });
        } else {
          throw primaryErr;
        }
      }

      throwIfAborted(ctrl.signal);

      const pairs = assembleAlignedBilingualPairs(paragraphs, translatedMap);
      const engineMeta = getBilingualEngineMeta(activeEngine);
      const engineLabel =
        activeEngine === "local_llm" && localLlm
          ? `${localLlm.profile.name} · ${localLlm.profile.model}`
          : engineMeta.label;

      const pageResult: BilingualPageTranslation = {
        attachmentKey: effectiveAttKey,
        itemKey: target.itemKey,
        libraryID: target.libraryID,
        paperTitle: target.paperTitle,
        pageNumber: pageNum,
        totalPages,
        targetLang: resolvedLang.code,
        targetLangLabel: resolvedLang.label,
        engine: activeEngine,
        engineLabel,
        textHash,
        paragraphs: pairs,
        fromCache: false,
        cachedPageNumbers: [],
        translatedAt: Date.now(),
        durationMs: Date.now() - startedAt,
        fallbackUsed,
      };

      const finalKey = buildBilingualCacheEntryKey(
        pageNum,
        resolvedLang.code,
        activeEngine,
        textHash,
      );
      cache.entries[finalKey] = pageResult;
      if (finalKey !== cacheKey) {
        cache.entries[cacheKey] = pageResult;
      }
      await this.persistCacheFile(cache);

      const cachedNums = this.getCachedPageNumbers(cache, resolvedLang.code);
      pageResult.cachedPageNumbers = cachedNums;

      // Optional 1-page lookahead prefetch in background (when autoTranslate + prefetchNextPage ON)
      scheduleNextPagePrefetch();

      return { ok: true, page: pageResult };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      logger.error(err, "Bilingual page translation failed");
      return {
        ok: false,
        error: formatZoteroError(err),
      };
    } finally {
      if (isPrefetch) {
        if (this.prefetchController === ctrl) this.prefetchController = null;
      } else if (this.activeForegroundController === ctrl) {
        this.activeForegroundController = null;
        this.activeForegroundRequestId = null;
      }
    }
  }

  // ── Instant Reader Text-Selection Popup Translation ─────────────────────

  /**
   * Translates a selected passage from Zotero Reader for immediate display inside
   * the floating selection / annotation popup. Reuses the configured zero-AI-token
   * or BYOK translation engine, enforces fail-closed Privacy Guardrails on protected
   * PDFs (with automatic local LibreTranslate / local LLM fallback), shields inline
   * math/code, and caches recent selections in memory for `< 1 ms` revisits.
   */
  public async translateSelectionSnippet(params: {
    text: string;
    itemKey?: string | null;
    attachmentKey?: string | null;
    libraryID?: number;
    targetLang?: string;
    engine?: BilingualConfiguredEngineId;
    forceRetranslate?: boolean;
    uiLocale?: string;
    runtime?: ProviderRuntime;
    signal?: AbortSignal;
  }): Promise<PopupSelectionTranslateResult> {
    const rawText = (params.text ?? "").trim();
    if (!rawText) {
      return { ok: false, error: "Nothing selected to translate." };
    }

    this.cancelSelectionPopup();
    const ctrl = new AbortController();
    this.activeSelectionController = ctrl;
    const onParentAbort = () => ctrl.abort();
    params.signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const config = this.getConfig();
      const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
      const resolvedLang = resolveBilingualTargetLanguage({
        explicitTargetLang: params.targetLang || config.targetLang,
        persona,
        uiLocale: params.uiLocale,
      });

      const requestedEngine: BilingualTranslationEngineId = params.engine ?? config.engine;

      // Fail-closed Privacy Guardrail check on the active paper item before any cloud API call
      let targetItem: Zotero.Item | null = null;
      const resolvedLibId =
        params.libraryID ?? (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
      if (typeof Zotero !== "undefined") {
        try {
          if (params.itemKey) {
            const loaded = Zotero.Items.getByLibraryAndKey(resolvedLibId, params.itemKey);
            if (loaded && typeof loaded === "object" && !loaded.deleted) {
              targetItem = loaded;
            }
          }
          if (!targetItem && params.attachmentKey) {
            const loadedAtt = Zotero.Items.getByLibraryAndKey(resolvedLibId, params.attachmentKey);
            if (loadedAtt && typeof loadedAtt === "object" && !loadedAtt.deleted) {
              targetItem =
                loadedAtt.parentItem && !loadedAtt.parentItem.deleted
                  ? loadedAtt.parentItem
                  : loadedAtt;
            }
          }
        } catch {
          targetItem = null;
        }
      }

      let isProtectedPdf = false;
      let privacyCheckFailed = false;
      let protectedReasons: string[] = [];

      if (targetItem) {
        const privacyProbeProfile: ProviderProfile = {
          id: "selection-popup-privacy-probe",
          name: "Selection Translation API",
          category: "other",
          apiStyle: "openai",
          baseUrl: "https://translate.googleapis.com",
          model: "translate",
          apiKeyRequired: false,
        };
        const privacyEval = await evaluatePrivacyForZoteroTargets({
          profile: privacyProbeProfile,
          items: [targetItem],
          libraryID: targetItem.libraryID ?? resolvedLibId,
        });
        isProtectedPdf = !privacyEval.decision.allowed || privacyEval.decision.matches.length > 0;
        privacyCheckFailed = privacyEval.decision.reason === "metadata_ambiguous";
        protectedReasons = privacyEval.decision.matches.map(
          (m) => m.reason || `Protected PDF: ${m.title}`,
        );
      }

      const policy = resolveBilingualPrivacyPolicy({
        requestedEngine,
        libreTranslateUrl: config.libreTranslateUrl,
        isProtectedPdf,
        privacyCheckFailed,
        protectedReasons,
      });

      let effectiveEngine: BilingualTranslationEngineId = policy.effectiveEngine;
      let localLlm:
        | { profile: ProviderProfile; apiKey: string; runtime: ProviderRuntime }
        | undefined;

      if (!policy.allowed) {
        // Automatic offline privacy fallback: if a local LLM (e.g. Ollama/LM Studio) is configured,
        // use it silently; otherwise block cloud translation cleanly and instruct the user to switch
        // to local LibreTranslate or configure a local LLM.
        if (params.runtime) {
          const localProviders = listConfiguredLocalChatProviders();
          const firstLocal = localProviders[0];
          const base = firstLocal ? providerStore.getProfile(firstLocal.id) : null;
          if (base && isLocalEndpointUrl(base.baseUrl)) {
            effectiveEngine = "local_llm";
            localLlm = {
              profile: firstLocal?.model
                ? materializeProfileWithModel(base, firstLocal.model)
                : base,
              apiKey: providerStore.resolveApiKey(base.id) ?? "",
              runtime: params.runtime,
            };
          } else {
            return { ok: false, privacyBlocked: true };
          }
        } else {
          return { ok: false, privacyBlocked: true };
        }
      }

      const textHash = computePageTextHash(rawText);
      const cacheKey = buildPopupTranslationCacheKey(textHash, resolvedLang.code, effectiveEngine);
      if (!params.forceRetranslate) {
        const cached = this.selectionCache.get(cacheKey);
        if (cached) {
          return {
            ok: true,
            translatedText: cached.translatedText,
            targetLang: cached.targetLang,
            targetLangLabel: cached.targetLangLabel,
            engine: cached.engine,
            engineShortLabel: cached.engineShortLabel,
            fromCache: true,
          };
        }
      }

      const translateWith = async (engine: BilingualTranslationEngineId): Promise<string> => {
        const targetCode = getEngineLangCode(resolvedLang, engine);
        const shielded = protectMathAndCodeTokens(rawText);
        let outMasked = "";
        switch (engine) {
          case "google":
            outMasked = await this.translateViaGoogleGtxSingle(
              shielded.maskedText,
              targetCode,
              ctrl.signal,
            );
            break;
          case "bing":
            outMasked = await this.translateViaBingWebSingle(
              shielded.maskedText,
              targetCode,
              ctrl.signal,
            );
            break;
          case "mymemory":
            outMasked = await this.translateViaMyMemorySingle(
              shielded.maskedText,
              targetCode,
              ctrl.signal,
            );
            break;
          case "deepl": {
            const arr = await this.translateViaDeepLBatch(
              [shielded.maskedText],
              targetCode,
              ctrl.signal,
            );
            outMasked = arr[0] ?? "";
            break;
          }
          case "microsoft_byok": {
            const arr = await this.translateViaAzureByokBatch(
              [shielded.maskedText],
              targetCode,
              config.azureRegion,
              ctrl.signal,
            );
            outMasked = arr[0] ?? "";
            break;
          }
          case "google_byok": {
            const arr = await this.translateViaGoogleByokBatch(
              [shielded.maskedText],
              targetCode,
              ctrl.signal,
            );
            outMasked = arr[0] ?? "";
            break;
          }
          case "libretranslate":
            outMasked = await this.translateViaLibreTranslateSingle(
              shielded.maskedText,
              targetCode,
              config.libreTranslateUrl,
              ctrl.signal,
            );
            break;
          case "local_llm":
            if (!localLlm) throw new Error("No local LLM profile available.");
            outMasked = await this.translateViaLocalLlmSingle(
              shielded.maskedText,
              resolvedLang,
              localLlm.profile,
              localLlm.apiKey,
              localLlm.runtime,
              ctrl.signal,
            );
            break;
        }
        return restoreMathAndCodeTokens(outMasked, shielded.tokens).trim();
      };

      let activeEngine = effectiveEngine;
      let fallbackUsed: string | undefined;
      let translatedText: string;

      try {
        translatedText = await translateWith(activeEngine);
      } catch (primaryErr) {
        if (ctrl.signal.aborted) {
          return { ok: false, aborted: true };
        }
        // Seamless zero-key failover (`google` <-> `bing`) on non-protected PDFs
        if (!isProtectedPdf && (activeEngine === "google" || activeEngine === "bing")) {
          const backupEngine: BilingualTranslationEngineId =
            activeEngine === "google" ? "bing" : "google";
          logger.debug(
            `Selection popup ${activeEngine} failed (${formatZoteroError(primaryErr)}); falling back to ${backupEngine}`,
          );
          activeEngine = backupEngine;
          fallbackUsed = getBilingualEngineMeta(backupEngine).shortLabel;
          translatedText = await translateWith(backupEngine);
        } else {
          throw primaryErr;
        }
      }

      throwIfAborted(ctrl.signal);

      if (!translatedText) {
        return { ok: false, error: "Translation engine returned an empty result." };
      }

      const engineShortLabel =
        activeEngine === "local_llm" && localLlm
          ? localLlm.profile.name
          : getBilingualEngineMeta(activeEngine).shortLabel;

      const cacheValue = {
        translatedText,
        engine: activeEngine,
        engineShortLabel,
        targetLang: resolvedLang.code,
        targetLangLabel: resolvedLang.label,
      };
      if (this.selectionCache.size >= MAX_SELECTION_CACHE_ENTRIES) {
        const oldest = this.selectionCache.keys().next().value;
        if (oldest) this.selectionCache.delete(oldest);
      }
      this.selectionCache.set(cacheKey, cacheValue);
      if (activeEngine !== effectiveEngine) {
        this.selectionCache.set(
          buildPopupTranslationCacheKey(textHash, resolvedLang.code, activeEngine),
          cacheValue,
        );
      }

      return {
        ok: true,
        translatedText,
        targetLang: resolvedLang.code,
        targetLangLabel: resolvedLang.label,
        engine: activeEngine,
        engineShortLabel,
        fromCache: false,
        fallbackUsed,
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      logger.debug(`Selection popup translation failed: ${formatZoteroError(err)}`);
      return {
        ok: false,
        error: formatZoteroError(err),
      };
    } finally {
      params.signal?.removeEventListener("abort", onParentAbort);
      if (this.activeSelectionController === ctrl) {
        this.activeSelectionController = null;
      }
    }
  }

  /**
   * Collects lightweight paper context (Title, Authors/Year, Abstract, and surrounding
   * current-page text with a strict 1.5s budget) for context-aware AI-enhanced popup translation.
   */
  private async extractFastPaperContextForSelection(params: {
    targetItem: Zotero.Item | null;
    attachmentKey?: string | null;
    libraryID: number;
    pageNumber?: number | null;
    win?: Window | null;
    signal: AbortSignal;
  }): Promise<PaperContextForPopupTranslation> {
    const { targetItem, attachmentKey, libraryID, pageNumber, win, signal } = params;
    const ctx: PaperContextForPopupTranslation = { pageNumber };
    if (!targetItem) return ctx;

    try {
      const title = String(targetItem.getField?.("title") ?? "").trim();
      if (title) ctx.title = title;

      const abstract = String(targetItem.getField?.("abstractNote") ?? "").trim();
      if (abstract) ctx.abstract = abstract;

      const dateStr = String(targetItem.getField?.("date") ?? "").trim();
      const yearMatch = /\b(19|20)\d{2}\b/.exec(dateStr);
      if (yearMatch) ctx.year = yearMatch[0];

      const creators = targetItem.getCreators?.() ?? [];
      const names = creators
        .slice(0, 3)
        .map((c) => String(c.lastName || c.firstName || "").trim())
        .filter(Boolean);
      if (names.length > 0) {
        ctx.authors = creators.length > 3 ? `${names[0]} et al.` : names.join(", ");
      }
    } catch {
      // Non-fatal metadata extraction error
    }

    // Fast non-blocking current-page text extraction (strict 1.5s cap so popup never stalls)
    if (win && typeof pageNumber === "number" && pageNumber > 0) {
      try {
        const pdfAttachment = this.resolvePdfAttachmentItem(
          targetItem,
          attachmentKey ?? undefined,
          libraryID,
        );
        if (pdfAttachment) {
          let timer: ReturnType<typeof setTimeout> | null = null;
          const timeoutPromise = new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 1_500);
          });
          const geo = await Promise.race([
            this.extractSegmentedPageFromOpenReader(win, pdfAttachment, pageNumber, signal).catch(
              () => null,
            ),
            timeoutPromise,
          ]);
          if (timer) clearTimeout(timer);
          if (geo) {
            const pageText =
              geo.canonicalText || geo.paragraphs.map((p) => p.text).join("\n\n");
            if (pageText.trim()) {
              ctx.surroundingPageText = pageText.trim();
            }
          }
        }
      } catch {
        // Non-fatal page extraction error — fall back cleanly to metadata + abstract
      }
    }

    return ctx;
  }

  /**
   * AI-enhanced context-aware translation right inside Zotero Reader's popup window.
   * Uses the user's active chatting AI model grounded in the paper's metadata and
   * surrounding page text, strictly outputting ONLY the translation (streamed live).
   */
  public async translateSelectionWithAiContext(params: {
    text: string;
    itemKey?: string | null;
    attachmentKey?: string | null;
    libraryID?: number;
    pageNumber?: number | null;
    win?: Window | null;
    targetLang?: string;
    uiLocale?: string;
    forceRetranslate?: boolean;
    runtime?: ProviderRuntime;
    onTextDelta?: (accumulatedText: string) => void;
    signal?: AbortSignal;
  }): Promise<PopupSelectionTranslateResult> {
    const rawText = params.text.trim();
    if (!rawText) {
      return { ok: false, error: "Nothing selected to translate." };
    }

    this.cancelSelectionPopup();
    const ctrl = new AbortController();
    this.activeSelectionController = ctrl;
    const onParentAbort = () => ctrl.abort();
    params.signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const config = this.getConfig();
      const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
      const resolvedLang = resolveBilingualTargetLanguage({
        explicitTargetLang: params.targetLang || config.targetLang,
        persona,
        uiLocale: params.uiLocale,
      });

      const activeProviderId = providerStore.getActiveProviderId();
      const baseProfile = activeProviderId ? providerStore.getProfile(activeProviderId) : null;
      if (!baseProfile) {
        return { ok: false, noAiProvider: true };
      }

      let effectiveProfile: ProviderProfile = baseProfile;
      let effectiveApiKey = providerStore.resolveApiKey(effectiveProfile.id) ?? "";

      // Resolve target Zotero item for fail-closed privacy check + paper context
      let targetItem: Zotero.Item | null = null;
      const resolvedLibId =
        params.libraryID ?? (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
      if (typeof Zotero !== "undefined") {
        try {
          if (params.itemKey) {
            const loaded = Zotero.Items.getByLibraryAndKey(resolvedLibId, params.itemKey);
            if (loaded && typeof loaded === "object" && !loaded.deleted) {
              targetItem = loaded;
            }
          }
          if (!targetItem && params.attachmentKey) {
            const loadedAtt = Zotero.Items.getByLibraryAndKey(resolvedLibId, params.attachmentKey);
            if (loadedAtt && typeof loadedAtt === "object" && !loadedAtt.deleted) {
              targetItem =
                loadedAtt.parentItem && !loadedAtt.parentItem.deleted
                  ? loadedAtt.parentItem
                  : loadedAtt;
            }
          }
        } catch {
          targetItem = null;
        }
      }

      // Fail-closed Local-Only Privacy Guardrail check before sending text or paper context
      if (targetItem) {
        const privacyEval = await evaluatePrivacyForZoteroTargets({
          profile: effectiveProfile,
          items: [targetItem],
          libraryID: targetItem.libraryID ?? resolvedLibId,
        });
        if (!privacyEval.decision.allowed) {
          // Auto-route to a configured local loopback LLM if available; otherwise block cleanly
          const localProviders = listConfiguredLocalChatProviders();
          const firstLocal = localProviders[0];
          const localBase = firstLocal ? providerStore.getProfile(firstLocal.id) : null;
          if (localBase && isLocalEndpointUrl(localBase.baseUrl)) {
            effectiveProfile = firstLocal?.model
              ? materializeProfileWithModel(localBase, firstLocal.model)
              : localBase;
            effectiveApiKey = providerStore.resolveApiKey(localBase.id) ?? "";
          } else {
            return { ok: false, privacyBlocked: true };
          }
        }
      }

      if (effectiveProfile.apiKeyRequired && !effectiveApiKey) {
        return {
          ok: false,
          error: `Missing API key for ${effectiveProfile.name}. Configure it in Prism Settings.`,
        };
      }

      const modelLabel = (effectiveProfile.model || effectiveProfile.name || "AI").trim();
      const shortModelLabel =
        modelLabel.length > 18 ? `${modelLabel.slice(0, 17).trimEnd()}…` : modelLabel;

      const textHash = computePageTextHash(
        `${rawText}|${params.itemKey ?? ""}|${params.pageNumber ?? ""}`,
      );
      const cacheKey = buildPopupTranslationCacheKey(
        textHash,
        resolvedLang.code,
        `ai_enhanced:${effectiveProfile.id}:${effectiveProfile.model}`,
      );
      if (!params.forceRetranslate) {
        const cached = this.selectionCache.get(cacheKey);
        if (cached) {
          return {
            ok: true,
            translatedText: cached.translatedText,
            targetLang: cached.targetLang,
            targetLangLabel: cached.targetLangLabel,
            engine: "local_llm",
            engineShortLabel: cached.engineShortLabel,
            aiEnhanced: true,
            modelLabel,
            fromCache: true,
          };
        }
      }

      const paperContext = await this.extractFastPaperContextForSelection({
        targetItem,
        attachmentKey: params.attachmentKey,
        libraryID: resolvedLibId,
        pageNumber: params.pageNumber,
        win: params.win,
        signal: ctrl.signal,
      });
      throwIfAborted(ctrl.signal);

      const { systemPrompt, userPrompt } = buildContextAwareAiTranslationMessages({
        selectedText: rawText,
        targetLangLabel: resolvedLang.label,
        paperContext,
      });

      let streamed = "";
      const res = await streamChatCompletion({
        profile: effectiveProfile,
        apiKey: effectiveApiKey,
        messages: [
          {
            role: "system",
            parts: [{ type: "text", text: systemPrompt }],
          },
          {
            role: "user",
            parts: [{ type: "text", text: userPrompt }],
          },
        ],
        reasoningEffort: "low",
        enableNativeTools: false,
        disableToolCalls: true,
        enablePromptCaching: false,
        maxOutputTokens: Math.max(512, Math.min(2_048, rawText.length * 4)),
        maxTransientRetries: 1,
        signal: ctrl.signal,
        runtime: params.runtime,
        callbacks: {
          onTextDelta: (delta) => {
            if (!delta || ctrl.signal.aborted) return;
            streamed += delta;
            params.onTextDelta?.(streamed);
          },
        },
      });
      throwIfAborted(ctrl.signal);

      const translatedText = sanitizeAiTranslationOutput(res.text || streamed);
      if (!translatedText) {
        return { ok: false, error: "AI model returned an empty translation." };
      }

      const cacheValue = {
        translatedText,
        engine: "local_llm" as BilingualTranslationEngineId,
        engineShortLabel: shortModelLabel,
        targetLang: resolvedLang.code,
        targetLangLabel: resolvedLang.label,
      };
      if (this.selectionCache.size >= MAX_SELECTION_CACHE_ENTRIES) {
        const oldest = this.selectionCache.keys().next().value;
        if (oldest) this.selectionCache.delete(oldest);
      }
      this.selectionCache.set(cacheKey, cacheValue);

      return {
        ok: true,
        translatedText,
        targetLang: resolvedLang.code,
        targetLangLabel: resolvedLang.label,
        engine: "local_llm",
        engineShortLabel: shortModelLabel,
        aiEnhanced: true,
        modelLabel,
        fromCache: false,
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      logger.debug(`AI-enhanced popup translation failed: ${formatZoteroError(err)}`);
      return {
        ok: false,
        error: formatZoteroError(err),
      };
    } finally {
      params.signal?.removeEventListener("abort", onParentAbort);
      if (this.activeSelectionController === ctrl) {
        this.activeSelectionController = null;
      }
    }
  }

  // ── Offline Bilingual Export (Markdown / Standalone HTML) ────────────────

  public async exportReadingCopy(params: {
    win: Window;
    attachmentKey: string;
    paperTitle?: string;
    targetLang: string;
    format: BilingualExportFormat;
    scope: BilingualExportScope;
    currentPage?: number;
    rangeStart?: number;
    rangeEnd?: number;
  }): Promise<{
    ok: boolean;
    format: BilingualExportFormat;
    cancelled?: boolean;
    message: string;
  }> {
    const cache = await this.loadCacheFile(params.attachmentKey);
    const lowerLang = params.targetLang.toLowerCase();

    // Pick newest cached translation per page for targetLang
    const byPage = new Map<number, BilingualPageTranslation>();
    for (const entry of Object.values(cache.entries)) {
      if (entry.targetLang.toLowerCase() !== lowerLang) continue;
      const prev = byPage.get(entry.pageNumber);
      if (!prev || entry.translatedAt >= prev.translatedAt) {
        byPage.set(entry.pageNumber, entry);
      }
    }

    let selectedPages = Array.from(byPage.values()).sort((a, b) => a.pageNumber - b.pageNumber);
    if (params.scope === "current_page" && params.currentPage) {
      selectedPages = selectedPages.filter((p) => p.pageNumber === params.currentPage);
    } else if (params.scope === "page_range") {
      const lo = Math.max(1, params.rangeStart ?? 1);
      const hi = Math.max(lo, params.rangeEnd ?? lo);
      selectedPages = selectedPages.filter((p) => p.pageNumber >= lo && p.pageNumber <= hi);
    }

    if (selectedPages.length === 0) {
      return {
        ok: false,
        format: params.format,
        message: "No translated pages are cached yet for this scope.",
      };
    }

    const title = params.paperTitle || selectedPages[0]?.paperTitle || "Bilingual Reading";
    const slug = `${sanitizeFileSlug(title)}-bilingual-${params.targetLang.toLowerCase()}`;

    if (params.format === "html") {
      const html = exportBilingualPagesToHtml(selectedPages, title);
      const res = await promptSaveFileCrossVersion(params.win, {
        title: "Export Bilingual Reading Copy (HTML)",
        defaultFileName: `${slug}.html`,
        defaultExtension: "html",
        filterLabel: "HTML Document (*.html)",
        filterPattern: "*.html",
        data: html,
      });
      return { ...res, format: "html" };
    }

    const md = exportBilingualPagesToMarkdown(selectedPages, title);
    const res = await promptSaveFileCrossVersion(params.win, {
      title: "Export Bilingual Reading Copy (Markdown)",
      defaultFileName: `${slug}.md`,
      defaultExtension: "md",
      filterLabel: "Markdown (*.md)",
      filterPattern: "*.md",
      data: md,
    });
    return { ...res, format: "markdown" };
  }
}

export const bilingualReaderManager = new BilingualReaderManager();
