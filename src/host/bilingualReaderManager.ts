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
  assembleAlignedBilingualPairs,
  buildBatchedTranslationChunks,
  buildBilingualCacheEntryKey,
  computePageTextHash,
  detectMyMemorySourceLang,
  exportBilingualPagesToHtml,
  exportBilingualPagesToMarkdown,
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
  resolveBilingualPrivacyPolicy,
  resolveBilingualTargetLanguage,
  restoreMathAndCodeTokens,
  sanitizeBilingualReaderConfig,
  segmentPdfPageIntoParagraphs,
  serializeBilingualCacheFile,
  splitBatchedTranslationOutput,
  type BilingualDiskCacheFile,
  type BilingualTargetLanguageOption,
} from "../core/bilingualReader";
import { parseResearchPersonaPref } from "../core/persona";
import { isLocalEndpointUrl } from "../core/privacyGuard";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import type {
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
import { extractPaperBundle } from "./pdfTextIndex";
import {
  evaluatePrivacyForZoteroTargets,
  listConfiguredLocalChatProviders,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import {
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const HTTP_TIMEOUT_MS = 16_000;
const BING_TOKEN_TTL_MS = 7 * 60 * 1000;
const MAX_MEM_CACHE_ATTACHMENTS = 24;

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
): Promise<{ ok: boolean; status: number; text: string }> {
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
        return { ok: resp.ok, status: resp.status, text };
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
              ) => Promise<{ status: number; responseText?: string }>;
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

class BilingualReaderManager {
  private readonly memCache = new Map<string, BilingualDiskCacheFile>();
  private activeForegroundController: AbortController | null = null;
  private activeForegroundRequestId: string | null = null;
  private prefetchController: AbortController | null = null;
  private cachedBingToken: { token: string; fetchedAt: number } | null = null;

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

  public cancelAll(): void {
    this.cancelForeground();
    this.cancelPrefetch();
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
      schemaVersion: 1,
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
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetCode)}&dt=t`;
    const body = `q=${encodeURIComponent(text)}`;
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

  private async getBingAuthToken(signal?: AbortSignal, forceRefresh = false): Promise<string> {
    if (
      !forceRefresh &&
      this.cachedBingToken &&
      Date.now() - this.cachedBingToken.fetchedAt < BING_TOKEN_TTL_MS
    ) {
      return this.cachedBingToken.token;
    }
    const res = await httpRequest("GET", "https://edge.microsoft.com/translate/auth", {
      headers: { Accept: "text/plain,*/*" },
      timeoutMs: 10_000,
      signal,
    });
    if (!res.ok || !res.text.trim()) {
      throw new Error(`Bing Translator auth failed (HTTP ${res.status}).`);
    }
    const token = res.text.trim();
    this.cachedBingToken = { token, fetchedAt: Date.now() };
    return token;
  }

  private async translateViaBingBatch(
    texts: readonly string[],
    targetCode: string,
    signal?: AbortSignal,
    allowTokenRetry = true,
  ): Promise<string[]> {
    const token = await this.getBingAuthToken(signal, !allowTokenRetry);
    const url = `https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=${encodeURIComponent(targetCode)}&api-version=3.0&includeSentenceLength=false`;
    const res = await httpRequest("POST", url, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        Accept: "application/json",
      },
      body: JSON.stringify(texts.map((t) => ({ Text: t }))),
      signal,
    });
    if ((res.status === 401 || res.status === 403) && allowTokenRetry) {
      this.cachedBingToken = null;
      return this.translateViaBingBatch(texts, targetCode, signal, false);
    }
    if (!res.ok) {
      throw new Error(`Bing Translator returned HTTP ${res.status}.`);
    }
    const parsedJson = safeParseJson(res.text);
    const parsed = parsedJson !== null ? parseBingTranslatorResponse(parsedJson) : [];
    if (parsed.length !== texts.length) {
      throw new Error("Bing Translator returned mismatched paragraph count.");
    }
    return parsed;
  }

  private async translateViaMyMemorySingle(
    text: string,
    targetCode: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const srcLang = detectMyMemorySourceLang(text, targetCode);
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${srcLang}|${targetCode}`)}`;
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
        case "bing": {
          const arr = await this.translateViaBingBatch([singleMasked], targetCode, signal);
          return arr[0] ?? singleMasked;
        }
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
        if (engine === "bing") {
          translatedMaskedList = await this.translateViaBingBatch(
            batch.maskedTexts,
            targetCode,
            signal,
          );
        } else if (engine === "deepl") {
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
        explicitTargetLang: params.targetLang,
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

      // Extract ONLY the requested single page cleanly & cooperatively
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
      const effectiveAttKey = bundle.attachmentKey || target.attachmentKey;
      const totalPages = bundle.totalPages || target.totalPages;

      if (!rawPageText.trim()) {
        return {
          ok: false,
          error: `Page ${pageNum} contains no extractable text layer. Run Vision OCR first if this is a scanned PDF.`,
        };
      }

      const textHash = computePageTextHash(rawPageText);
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

      const paragraphs = segmentPdfPageIntoParagraphs(rawPageText, pageNum);
      if (paragraphs.length === 0) {
        return {
          ok: false,
          error: `No translatable paragraphs found on page ${pageNum}.`,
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
