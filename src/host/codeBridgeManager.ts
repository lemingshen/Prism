/**
 * Host Manager for Epic 34 — Paper ↔ Code Repository Companion (`/code-bridge`)
 * (`FR-34.1`, `FR-34.2`, `FR-34.3`).
 *
 * - Discovers official GitHub / Hugging Face repositories from user override, Zotero item metadata
 *   (`URL`, `Extra`, `Abstract`), extracted PDF pages, and optional zero-key OpenAlex metadata.
 * - Fetches repo metadata, recursive file tree, prioritized source/config files, and open
 *   reproduction issues via `Zotero.HTTP.request` with zero required API keys and optional
 *   OS-encrypted GitHub PAT stored in `Services.logins` (`credentialStore` namespace `"codeBridge"`).
 * - Caches fetched repo snapshots locally in `<ZoteroProfile>/prism-cache/code-bridge/` with 24h TTL.
 * - Enforces fail-closed Local-Only Privacy Guardrails (`FR-34.3`) BEFORE any outbound GitHub,
 *   Hugging Face, OpenAlex, or cloud LLM request. Protected papers block outbound repo discovery
 *   and cloud LLMs, while still allowing 100% local-only analysis when paired with a local LLM
 *   and a user-supplied local code snippet.
 */

import {
  auditHyperparamsDeterministic,
  buildBoundedRepoFile,
  buildCodeBridgeMessages,
  buildRepoFileLineUrl,
  exportCodeBridgeToMarkdown,
  extractArxivIdFromPaper,
  extractCodeRepoCandidates,
  extractPaperCodeBridgeContext,
  extractProjectPageCandidates,
  extractRepoLinksFromHtml,
  extractUriLinksFromPdfBytes,
  filterVerifiedGitHubSearchCandidates,
  parseAndGroundCodeBridgeResponse,
  parseCodeRepoUrl,
  prioritizeRepoFiles,
  type CodeBridgePageTextInput,
  type CodeBridgePdfLinkInput,
  type CodeBridgeTreeEntry,
} from "../core/codeBridge";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { isLocalEndpointUrl } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import type {
  CitationAnchor,
  CodeBridgeExportFormat,
  CodeBridgeIssueHint,
  CodeBridgePrivacyBlocked,
  CodeBridgeProgressPhase,
  CodeBridgeRepoFile,
  CodeBridgeRepoHost,
  CodeBridgeReport,
  DetectedCodeRepo,
  ProviderProfile,
  TokenUsage,
} from "../core/types";
import { getPref } from "../utils/prefs";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import {
  detectReadingContext,
  getCachedDetectedCodeRepo,
  hasCachedDetectedCodeRepo,
  setCachedDetectedCodeRepo,
} from "./contextDetector";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import {
  evaluatePrivacyForZoteroTargets,
  isZoteroItemBlockedForCloudProvider,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { findReaderForAttachment, getReaderPdfDocument } from "./readerAccess";
import { usageLedgerManager } from "./usageLedgerManager";
import {
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const GITHUB_PAT_ENTRY_ID = "github-pat";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PDF_URI_SCAN_BYTES = 26 * 1024 * 1024;
const HTTP_TIMEOUT_MS = 18_000;
const MAX_FETCHED_FILES = 14;
const MAX_CONCURRENT_FILE_FETCHES = 4;

interface LocalIoUtilsLike {
  read?: (path: string) => Promise<Uint8Array>;
  stat?: (path: string) => Promise<{ size?: number }>;
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
}

interface LocalPathUtilsLike {
  join: (...parts: string[]) => string;
}

interface CachedRepoSnapshot {
  schemaVersion: 1;
  cachedAt: number;
  host: CodeBridgeRepoHost;
  owner: string;
  name: string;
  canonicalId: string;
  url: string;
  branch: string;
  description?: string;
  stars?: number;
  license?: string;
  primaryLanguage?: string;
  totalTreeFiles: number;
  treePaths: string[];
  files: CodeBridgeRepoFile[];
  issues: CodeBridgeIssueHint[];
}

export interface CodeBridgeRunResult {
  ok: boolean;
  report?: CodeBridgeReport;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: CodeBridgePrivacyBlocked;
}

function getIoUtils(): LocalIoUtilsLike | null {
  const io = (globalThis as unknown as { IOUtils?: LocalIoUtilsLike }).IOUtils;
  return io && typeof io.readUTF8 === "function" && typeof io.writeUTF8 === "function" ? io : null;
}

function getPathUtils(): LocalPathUtilsLike | null {
  const pu = (globalThis as unknown as { PathUtils?: LocalPathUtilsLike }).PathUtils;
  return pu && typeof pu.join === "function" ? pu : null;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error("Code Bridge run cancelled.");
  }
}

async function httpRequestText(
  url: string,
  options?: { headers?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ status: number; text: string }> {
  throwIfAborted(options?.signal);
  const timeout = options?.timeoutMs ?? HTTP_TIMEOUT_MS;
  const headers: Record<string, string> = {
    "User-Agent": "Prism-Zotero-Plugin/2.1",
    ...(options?.headers ?? {}),
  };

  if (typeof Zotero !== "undefined" && Zotero.HTTP && typeof Zotero.HTTP.request === "function") {
    const res = await Zotero.HTTP.request("GET", url, {
      headers,
      timeout,
      successCodes: false,
      followRedirects: true,
    });
    throwIfAborted(options?.signal);
    return {
      status: typeof res.status === "number" ? res.status : 0,
      text: typeof res.responseText === "string" ? res.responseText : "",
    };
  }

  const resp = await fetch(url, {
    method: "GET",
    headers,
    signal: options?.signal,
  });
  const text = await resp.text();
  return { status: resp.status, text };
}

async function httpRequestJson<T = Record<string, unknown>>(
  url: string,
  options?: { headers?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ status: number; data: T | null; rawText: string }> {
  const res = await httpRequestText(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options?.headers ?? {}),
    },
  });
  if (res.status < 200 || res.status >= 300 || !res.text.trim()) {
    return { status: res.status, data: null, rawText: res.text };
  }
  try {
    return { status: res.status, data: JSON.parse(res.text) as T, rawText: res.text };
  } catch {
    return { status: res.status, data: null, rawText: res.text };
  }
}

class CodeBridgeManager {
  private readonly activeControllers = new Map<string, AbortController>();

  public getCachedDetectedRepo(itemKey: string | null | undefined): DetectedCodeRepo | null {
    return getCachedDetectedCodeRepo(itemKey);
  }

  public setCachedDetectedRepo(itemKey: string | null | undefined, repo: DetectedCodeRepo | null): void {
    setCachedDetectedCodeRepo(itemKey, repo);
  }

  /**
   * Collects text & `<a href>` URLs from Zotero child notes (skipping Prism's own internal notes)
   * and linked-URL child attachments on the paper. Synchronous, zero-network.
   */
  public collectItemNotesAndLinksText(paper: Zotero.Item | null | undefined): string {
    if (!paper || typeof Zotero === "undefined") return "";
    const chunks: string[] = [];
    try {
      const noteIds = paper.getNotes?.() ?? [];
      for (const nid of noteIds.slice(0, 12)) {
        const note = Zotero.Items.get(nid);
        if (!note || note.deleted) continue;
        // Skip Prism internal storage/brief notes
        const tags = (note.getTags?.() ?? []).map((t) => String(t.tag ?? ""));
        if (
          tags.includes(PRISM_CHAT_STORE_TAG) ||
          tags.includes(PRISM_CHAT_MEDIA_TAG) ||
          tags.includes(PRISM_WORKSPACE_TAG) ||
          tags.includes(PRISM_BRIEF_TAG)
        ) {
          continue;
        }
        const rawHtml = String(note.getNote?.() ?? "");
        if (!rawHtml) continue;
        // Preserve href URLs alongside plain text
        const hrefs: string[] = [];
        const hrefRe = /href\s*=\s*["'](https?:\/\/[^"']+)["']/gi;
        let m: RegExpExecArray | null;
        while ((m = hrefRe.exec(rawHtml)) !== null) {
          if (m[1]) hrefs.push(m[1]);
        }
        const plain = rawHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        if (plain) chunks.push(plain.slice(0, 2000));
        if (hrefs.length > 0) chunks.push(hrefs.join(" "));
      }
    } catch {
      // Non-fatal note scan failure
    }
    try {
      const attIds = paper.getAttachments?.() ?? [];
      for (const aid of attIds.slice(0, 12)) {
        const att = Zotero.Items.get(aid);
        if (!att || att.deleted) continue;
        const attUrl = String(att.getField?.("url") ?? "").trim();
        const attTitle = String(att.getField?.("title") ?? "").trim();
        if (attUrl && /^https?:\/\//i.test(attUrl)) {
          chunks.push(attTitle ? `${attTitle} ${attUrl}` : attUrl);
        }
      }
    } catch {
      // Non-fatal attachment URL scan failure
    }
    return chunks.join("\n");
  }

  /**
   * Finds the primary PDF attachment item for a Zotero paper.
   */
  private findPrimaryPdfAttachment(paper: Zotero.Item | null | undefined): Zotero.Item | null {
    if (!paper || typeof Zotero === "undefined") return null;
    try {
      if (paper.isAttachment?.()) {
        const mime = String(paper.attachmentContentType ?? "").toLowerCase();
        return paper.isPDFAttachment?.() || mime === "application/pdf" ? paper : null;
      }
      const attIds = paper.getAttachments?.() ?? [];
      for (const aid of attIds) {
        const att = Zotero.Items.get(aid);
        if (!att || att.deleted) continue;
        const mime = String(att.attachmentContentType ?? "").toLowerCase();
        if (att.isPDFAttachment?.() || mime === "application/pdf") {
          return att;
        }
      }
    } catch {
      // Ignore attachment lookup errors
    }
    return null;
  }

  /**
   * Extracts clickable hyperlink annotations (`\href{https://github.com/...}{Code}`) from a paper's
   * PDF using TWO complementary local layers (zero network):
   *  1. Open PDF.js Reader `page.getAnnotations()` on pages 1–6 and the final 2 pages (catches
   *     links inside FlateDecode-compressed object streams with exact page numbers).
   *  2. Raw PDF binary `/URI (...)` & `/URI <hex>` byte scan via `IOUtils.read` (works even when
   *     the PDF is NOT open in Zotero Reader!).
   */
  private async extractPdfLinkAnnotations(
    win: Window | null | undefined,
    paper: Zotero.Item | null | undefined,
    signal?: AbortSignal,
  ): Promise<CodeBridgePdfLinkInput[]> {
    const attachment = this.findPrimaryPdfAttachment(paper);
    if (!attachment) return [];

    const out: CodeBridgePdfLinkInput[] = [];
    const seen = new Set<string>();
    const pushLink = (url: string, pageNumber?: number, anchorText?: string) => {
      const clean = url.trim();
      if (!/^https?:\/\//i.test(clean)) return;
      const key = `${clean}::${pageNumber ?? 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ url: clean, pageNumber, anchorText });
    };

    // Layer 1: Open PDF.js Reader `page.getAnnotations()`
    try {
      const reader = findReaderForAttachment(win, attachment.id);
      if (reader) {
        const pdfDoc = await getReaderPdfDocument(reader);
        if (pdfDoc && typeof pdfDoc.getPage === "function") {
          const total = typeof pdfDoc.numPages === "number" && pdfDoc.numPages > 0 ? pdfDoc.numPages : 1;
          const pageNums = new Set<number>();
          for (let p = 1; p <= Math.min(6, total); p += 1) pageNums.add(p);
          if (total > 6) {
            pageNums.add(total - 1);
            pageNums.add(total);
          }
          for (const pageNum of pageNums) {
            if (signal?.aborted) break;
            try {
              const page = await pdfDoc.getPage(pageNum);
              if (page && typeof page.getAnnotations === "function") {
                const anns = await page.getAnnotations();
                const len = anns?.length ?? 0;
                for (let i = 0; i < len; i += 1) {
                  try {
                    const ann = anns[i];
                    if (!ann) continue;
                    const uri =
                      (typeof ann.url === "string" && ann.url.trim()) ||
                      (typeof ann.unsafeUrl === "string" && ann.unsafeUrl.trim()) ||
                      "";
                    if (uri) {
                      const title = typeof ann.title === "string" ? ann.title.trim() : undefined;
                      pushLink(uri, pageNum, title || undefined);
                    }
                  } catch {
                    // Ignore Xray property access failure on single annotation
                  }
                }
              }
            } catch {
              // Skip failed page annotation read
            }
          }
        }
      }
    } catch {
      // Non-fatal PDF.js annotation read failure
    }

    // Layer 2: Raw PDF `/URI (...)` byte scan (works even for unopened PDFs in Library view!)
    try {
      if (!signal?.aborted) {
        const io = getIoUtils();
        if (io?.read && typeof attachment.getFilePathAsync === "function") {
          const filePath = await attachment.getFilePathAsync();
          if (filePath && (await io.exists(filePath))) {
            let sizeOk = true;
            if (typeof io.stat === "function") {
              try {
                const st = await io.stat(filePath);
                if (typeof st?.size === "number" && st.size > MAX_PDF_URI_SCAN_BYTES) {
                  sizeOk = false;
                }
              } catch {
                // Proceed if stat unavailable
              }
            }
            if (sizeOk && !signal?.aborted) {
              const bytes = await io.read(filePath);
              if (bytes && bytes.length > 0 && bytes.length <= MAX_PDF_URI_SCAN_BYTES) {
                const rawUris = extractUriLinksFromPdfBytes(bytes);
                for (const uri of rawUris) {
                  // Only add if not already captured with a page number from PDF.js
                  if (!out.some((existing) => existing.url === uri)) {
                    pushLink(uri);
                  }
                }
              }
            }
          }
        }
      }
    } catch (err) {
      logger.debug(`PDF /URI byte link scan skipped: ${formatZoteroError(err)}`);
    }

    return out;
  }

  /**
   * Lightweight async background repository discovery for the Sidebar Scope Header `Code Repo`
   * pill when Zotero's `URL`, `Extra`, and `Abstract` fields do not directly contain a repo URL.
   *
   * 100% local first (Zotero notes, linked URL attachments, PDF.js link annotations, raw PDF
   * `/URI` bytes, and Zotero fulltext cache / fast pages). Only performs zero-key Hugging Face
   * Papers / Project Page lookup if local scan finds nothing AND the paper is NOT privacy-protected.
   */
  public async discoverRepoForSidebarPill(
    win: Window,
    itemKey: string,
    libraryID?: number | null,
    signal?: AbortSignal,
  ): Promise<DetectedCodeRepo | null> {
    if (!itemKey) return null;
    if (hasCachedDetectedCodeRepo(itemKey)) {
      return getCachedDetectedCodeRepo(itemKey);
    }

    const target = this.resolveTargetPaper(win, itemKey, libraryID ?? undefined);
    if (!target.item) {
      this.setCachedDetectedRepo(itemKey, null);
      return null;
    }

    const notesText = this.collectItemNotesAndLinksText(target.item);
    const pdfLinks = await this.extractPdfLinkAnnotations(win, target.item, signal);
    if (signal?.aborted) return null;

    // Fast local check on metadata + notes + PDF link annotations before reading fulltext pages
    let pages: CodeBridgePageTextInput[] = [];
    let candidates = extractCodeRepoCandidates({
      url: target.url,
      extra: target.extra,
      abstractNote: target.abstractNote,
      notesText,
      title: target.paperTitle,
      authors: target.authors,
      pdfLinks,
    });

    // If still none, extract fast opening pages (skipping heavy pdf2md)
    if (candidates.length === 0 && !signal?.aborted) {
      try {
        const bundle = await extractPaperBundle(win, target.item, null, undefined, {
          skipPdf2Md: true,
          maxPages: 8,
          signal,
        });
        if (bundle && bundle.pages.length > 0) {
          pages = bundle.pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
        }
      } catch {
        // Non-fatal fast PDF extraction fallback
      }
      if (signal?.aborted) return null;
      if (pages.length > 0) {
        candidates = extractCodeRepoCandidates({
          url: target.url,
          extra: target.extra,
          abstractNote: target.abstractNote,
          notesText,
          title: target.paperTitle,
          authors: target.authors,
          pages,
          pdfLinks,
        });
      }
    }

    // Optional lightweight zero-key online check ONLY for non-protected papers when local scan found nothing
    if (
      candidates.length === 0 &&
      !signal?.aborted &&
      !isZoteroItemBlockedForCloudProvider(target.item, "https://huggingface.co")
    ) {
      const projectPages = extractProjectPageCandidates({
        url: target.url,
        extra: target.extra,
        abstractNote: target.abstractNote,
        notesText,
        title: target.paperTitle,
        authors: target.authors,
        pages,
        pdfLinks,
      });
      if (projectPages.length > 0 && !signal?.aborted) {
        candidates = await this.discoverRepoViaProjectPages(
          projectPages.slice(0, 1),
          { paperTitle: target.paperTitle, authors: target.authors },
          signal,
        );
      }

      if (candidates.length === 0 && !signal?.aborted) {
        const arxivId = extractArxivIdFromPaper({
          url: target.url,
          doi: target.doi,
          extra: target.extra,
          abstractNote: target.abstractNote,
          pages,
          pdfLinks,
        });
        if (arxivId) {
          candidates = await this.discoverRepoViaHfPapersAndArxiv(
            arxivId,
            { paperTitle: target.paperTitle, authors: target.authors },
            signal,
          );
        }
      }
    }

    if (signal?.aborted) return null;
    const top = candidates[0] && candidates[0].confidence >= 0.45 ? candidates[0] : null;
    this.setCachedDetectedRepo(itemKey, top);
    return top;
  }

  public hasGitHubToken(): boolean {
    try {
      return credentialStore.hasSecret("codeBridge", GITHUB_PAT_ENTRY_ID);
    } catch {
      return false;
    }
  }

  public async saveGitHubToken(token: string): Promise<boolean> {
    await credentialStore.setSecret("codeBridge", GITHUB_PAT_ENTRY_ID, token);
    return this.hasGitHubToken();
  }

  public clearGitHubToken(): void {
    credentialStore.deleteSecret("codeBridge", GITHUB_PAT_ENTRY_ID);
  }

  private getGitHubHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    try {
      const token = credentialStore.getSecret("codeBridge", GITHUB_PAT_ENTRY_ID);
      if (token.trim()) {
        headers.Authorization = `Bearer ${token.trim()}`;
      }
    } catch {
      // Proceed unauthenticated
    }
    return headers;
  }

  public cancelRun(requestId: string): void {
    const ctrl = this.activeControllers.get(requestId);
    if (!ctrl) return;
    try {
      ctrl.abort();
    } catch {
      // Ignore abort errors
    }
    this.activeControllers.delete(requestId);
  }

  public cancelAll(): void {
    for (const ctrl of this.activeControllers.values()) {
      try {
        ctrl.abort();
      } catch {
        // Ignore abort errors
      }
    }
    this.activeControllers.clear();
  }

  private resolveProfile(
    overrideProviderId?: string,
    overrideModel?: string,
  ): {
    profile: ProviderProfile;
    apiKey: string;
    isLocalEndpoint: boolean;
  } | null {
    let profile: ProviderProfile | null = null;
    if (overrideProviderId) {
      const base = providerStore.getProfile(overrideProviderId);
      if (base) {
        profile = overrideModel ? materializeProfileWithModel(base, overrideModel) : base;
      }
    }
    if (!profile) {
      const activeId = providerStore.getActiveProviderId();
      if (activeId) {
        profile = providerStore.getProfile(activeId);
      }
    }
    if (!profile) return null;

    const apiKey = providerStore.resolveApiKey(profile.id) ?? "";
    if (profile.apiKeyRequired !== false && !apiKey.trim()) {
      throw new Error(
        `API key is not configured for ${profile.name}. Open Prism Settings to add a key or select a local model.`,
      );
    }

    return {
      profile,
      apiKey,
      isLocalEndpoint: isLocalEndpointUrl(profile.baseUrl),
    };
  }

  private resolveTargetPaper(
    win: Window,
    itemKey?: string,
    libraryID?: number,
  ): {
    item: Zotero.Item | null;
    itemKey?: string;
    attachmentKey?: string;
    paperTitle: string;
    authorsYear?: string;
    authors: string[];
    url: string;
    extra: string;
    abstractNote: string;
    doi: string;
    libraryID: number;
  } {
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const resolvedLibId =
      libraryID ??
      ctx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

    let item: Zotero.Item | null = null;
    if (typeof Zotero !== "undefined") {
      const candidateKeys = [itemKey, ctx.itemKey, ctx.attachmentKey].filter(
        (k): k is string => typeof k === "string" && k.trim().length > 0,
      );
      for (const key of candidateKeys) {
        const raw = Zotero.Items.getByLibraryAndKey(resolvedLibId, key);
        if (!raw || raw.deleted) continue;
        if (raw.isRegularItem?.()) {
          item = raw;
          break;
        }
        if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
          item = raw.parentItem;
          break;
        }
        if (!item) item = raw;
      }

      if (!item) {
        try {
          const zp = (win as unknown as { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
            .ZoteroPane;
          const selected = zp?.getSelectedItems?.() ?? [];
          for (const sel of selected) {
            if (!sel || sel.deleted) continue;
            if (sel.isRegularItem?.()) {
              item = sel;
              break;
            }
            if (sel.parentItem && !sel.parentItem.deleted && sel.parentItem.isRegularItem?.()) {
              item = sel.parentItem;
              break;
            }
          }
        } catch {
          // Ignore ZoteroPane lookup errors
        }
      }
    }

    const paperTitle =
      (item ? String(item.getField?.("title") ?? "").trim() : "") ||
      ctx.title ||
      "Untitled Paper";
    const authorsYear = item ? (formatAuthorYear(item) ?? undefined) : undefined;
    const authors = (item?.getCreators?.() ?? [])
      .map((c) => String(c.lastName || c.firstName || "").trim())
      .filter(Boolean);
    const url = item ? String(item.getField?.("url") ?? "").trim() : "";
    const extra = item ? String(item.getField?.("extra") ?? "").trim() : "";
    const abstractNote = item ? String(item.getField?.("abstractNote") ?? "").trim() : "";
    const doi = item ? String(item.getField?.("DOI") ?? "").trim() : "";

    return {
      item,
      itemKey: item?.key ?? itemKey ?? ctx.itemKey ?? undefined,
      attachmentKey: ctx.attachmentKey ?? undefined,
      paperTitle,
      authorsYear,
      authors,
      url,
      extra,
      abstractNote,
      doi,
      libraryID: item?.libraryID ?? resolvedLibId,
    };
  }

  private getResponseLanguageInstruction(): string | undefined {
    try {
      const persona = parseResearchPersonaPref(getPref("researchPersona", ""));
      const targetLang = resolveTargetResponseLanguage(persona);
      if (!targetLang.isAuto && targetLang.promptLanguageName) {
        return `Write all natural-language titles, summaries, explanations, implementationNotes, and reproducibility prose in ${targetLang.promptLanguageName} (keep file paths, symbol identifiers, LaTeX math, JSON keys, and verbatim paper quotes in their original form).`;
      }
    } catch {
      // Ignore persona lookup error
    }
    return undefined;
  }

  private getCacheFilePath(host: string, canonicalId: string): string | null {
    const profileDir = getLocalProfileDir();
    const pu = getPathUtils();
    if (!profileDir || !pu) return null;
    const safeKey = `${host}_${canonicalId}`
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .slice(0, 96);
    return pu.join(profileDir, "prism-cache", "code-bridge", `${safeKey}.json`);
  }

  private async readRepoCache(
    host: CodeBridgeRepoHost,
    canonicalId: string,
  ): Promise<CachedRepoSnapshot | null> {
    const io = getIoUtils();
    const path = this.getCacheFilePath(host, canonicalId);
    if (!io || !path) return null;
    try {
      if (!(await io.exists(path))) return null;
      const raw = await io.readUTF8(path);
      const parsed = JSON.parse(raw) as CachedRepoSnapshot;
      if (
        !parsed ||
        parsed.schemaVersion !== 1 ||
        typeof parsed.cachedAt !== "number" ||
        Date.now() - parsed.cachedAt > CACHE_TTL_MS ||
        !Array.isArray(parsed.files)
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private async writeRepoCache(snapshot: CachedRepoSnapshot): Promise<void> {
    const io = getIoUtils();
    const path = this.getCacheFilePath(snapshot.host, snapshot.canonicalId);
    const profileDir = getLocalProfileDir();
    const pu = getPathUtils();
    if (!io || !path || !profileDir || !pu) return;
    try {
      const dir = pu.join(profileDir, "prism-cache", "code-bridge");
      await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(path, JSON.stringify(snapshot));
    } catch (err) {
      logger.debug(`Failed writing Code Bridge cache for ${snapshot.canonicalId}: ${formatZoteroError(err)}`);
    }
  }

  /**
   * Scrapes up to 2 discovered project homepages (e.g. `https://owner.github.io/my-paper/`) to
   * locate the official GitHub / GitLab / Hugging Face / Codeberg / Bitbucket repository link,
   * and verifies `owner.github.io/repo` → `github.com/owner/repo` hints when needed.
   */
  private async discoverRepoViaProjectPages(
    projectPages: ReadonlyArray<{ url: string; inferredRepoUrl?: string }>,
    target: { paperTitle: string; authors: string[] },
    signal?: AbortSignal,
  ): Promise<DetectedCodeRepo[]> {
    const collectedLinks: Array<{ url: string; anchorText?: string }> = [];

    for (const page of projectPages.slice(0, 2)) {
      if (signal?.aborted) break;
      try {
        const res = await httpRequestText(page.url, {
          headers: { Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
          signal,
          timeoutMs: 8_000,
        });
        if (res.status >= 200 && res.status < 300 && res.text) {
          const htmlLinks = extractRepoLinksFromHtml(res.text.slice(0, 200_000), page.url);
          collectedLinks.push(...htmlLinks);
        }
      } catch {
        // Non-fatal project page fetch error
      }
    }

    if (collectedLinks.length > 0) {
      const ranked = extractCodeRepoCandidates({
        projectPageLinks: collectedLinks,
        title: target.paperTitle,
        authors: target.authors,
      });
      if (ranked.length > 0) return ranked;
    }

    // Fallback: verify inferred `owner.github.io/repo` -> `github.com/owner/repo` (or gitlab.io)
    for (const page of projectPages.slice(0, 2)) {
      if (signal?.aborted || !page.inferredRepoUrl) continue;
      const parsed = parseCodeRepoUrl(page.inferredRepoUrl);
      if (!parsed) continue;
      try {
        if (parsed.host === "github") {
          const check = await httpRequestJson(
            `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.name)}`,
            { headers: this.getGitHubHeaders(), signal, timeoutMs: 7_000 },
          );
          if (check.status >= 200 && check.status < 300 && check.data) {
            return extractCodeRepoCandidates({
              projectPageLinks: [{ url: parsed.url, anchorText: "official project page code" }],
              title: target.paperTitle,
              authors: target.authors,
            });
          }
        } else if (parsed.host === "gitlab") {
          const check = await httpRequestJson(
            `https://gitlab.com/api/v4/projects/${encodeURIComponent(parsed.canonicalId)}`,
            { signal, timeoutMs: 7_000 },
          );
          if (check.status >= 200 && check.status < 300 && check.data) {
            return extractCodeRepoCandidates({
              projectPageLinks: [{ url: parsed.url, anchorText: "official project page code" }],
              title: target.paperTitle,
              authors: target.authors,
            });
          }
        }
      } catch {
        // Ignore verification probe errors
      }
    }

    return [];
  }

  /**
   * Zero-key lookup via Hugging Face Papers API (`huggingface.co/api/papers/{arxivId}`) and
   * arXiv Atom API (`export.arxiv.org/api/query?id_list={arxivId}`) for arXiv papers whose code
   * links were added to arXiv comments or community paper registries after the PDF was compiled.
   */
  private async discoverRepoViaHfPapersAndArxiv(
    arxivId: string,
    target: { paperTitle: string; authors: string[] },
    signal?: AbortSignal,
  ): Promise<DetectedCodeRepo[]> {
    const cleanId = arxivId.replace(/v\d+$/i, "").trim();
    if (!cleanId) return [];

    // 1. Hugging Face Papers API (returns exact `githubRepo` and `projectPage` fields!)
    try {
      const hfRes = await httpRequestJson<{
        githubRepo?: string;
        projectPage?: string;
        summary?: string;
      }>(`https://huggingface.co/api/papers/${encodeURIComponent(cleanId)}`, {
        signal,
        timeoutMs: 8_000,
      });
      if (hfRes.data) {
        const directTexts: string[] = [];
        if (typeof hfRes.data.githubRepo === "string" && hfRes.data.githubRepo.trim()) {
          directTexts.push(`official code ${hfRes.data.githubRepo.trim()}`);
        }
        if (typeof hfRes.data.summary === "string" && hfRes.data.summary.trim()) {
          directTexts.push(hfRes.data.summary.trim());
        }
        if (directTexts.length > 0) {
          const found = extractCodeRepoCandidates({
            extra: directTexts.join("\n"),
            title: target.paperTitle,
            authors: target.authors,
          }).map((c) => ({ ...c, source: "hf_papers" as const }));
          if (found.length > 0) return found;
        }
        if (
          typeof hfRes.data.projectPage === "string" &&
          /^https?:\/\//i.test(hfRes.data.projectPage.trim()) &&
          !signal?.aborted
        ) {
          const viaProject = await this.discoverRepoViaProjectPages(
            [{ url: hfRes.data.projectPage.trim() }],
            target,
            signal,
          );
          if (viaProject.length > 0) return viaProject;
        }
      }
    } catch {
      // Non-fatal HF Papers lookup error
    }

    if (signal?.aborted) return [];

    // 2. arXiv Atom API (`<arxiv:comment>` & `<summary>`)
    try {
      const arxivRes = await httpRequestText(
        `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(cleanId)}`,
        { signal, timeoutMs: 8_000 },
      );
      if (arxivRes.status >= 200 && arxivRes.status < 300 && arxivRes.text) {
        const commentMatches = Array.from(
          arxivRes.text.matchAll(/<arxiv:comment[^>]*>([\s\S]*?)<\/arxiv:comment>/gi),
        ).map((m) => (m[1] ?? "").replace(/&amp;/gi, "&"));
        const summaryMatches = Array.from(
          arxivRes.text.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/gi),
        ).map((m) => (m[1] ?? "").replace(/&amp;/gi, "&"));
        const combined = [...commentMatches, ...summaryMatches].join("\n");
        if (combined.trim()) {
          const found = extractCodeRepoCandidates({
            extra: combined,
            title: target.paperTitle,
            authors: target.authors,
          }).map((c) => ({ ...c, source: "arxiv" as const }));
          if (found.length > 0) return found;

          // Check if arXiv comment mentions a project page URL
          const arxivProjectPages = extractProjectPageCandidates({
            extra: combined,
            title: target.paperTitle,
            authors: target.authors,
          });
          if (arxivProjectPages.length > 0 && !signal?.aborted) {
            const viaProject = await this.discoverRepoViaProjectPages(
              arxivProjectPages.slice(0, 1),
              target,
              signal,
            );
            if (viaProject.length > 0) return viaProject;
          }
        }
      }
    } catch {
      // Non-fatal arXiv lookup error
    }

    return [];
  }

  /**
   * Verified GitHub Search API fallback (zero-key or PAT) when metadata, PDF text, PDF links,
   * project pages, HF Papers, arXiv, and OpenAlex did not yield a repository URL.
   * Strictly verifies candidate matches against arXiv ID, paper title tokens, and author surnames.
   */
  private async discoverRepoViaGitHubSearch(
    target: { paperTitle: string; arxivId?: string | null; authors: string[] },
    signal?: AbortSignal,
  ): Promise<DetectedCodeRepo[]> {
    const queries: string[] = [];
    if (target.arxivId) {
      queries.push(`"${target.arxivId}" in:readme,description`);
    }
    const cleanTitle = target.paperTitle.replace(/["'()[\]{}]/g, " ").replace(/\s+/g, " ").trim();
    const colonPrefix = cleanTitle.split(/[:—–]/)[0]?.trim() ?? "";
    if (colonPrefix.length >= 4 && colonPrefix.length <= 36 && /\s/.test(colonPrefix) === false) {
      queries.push(`${colonPrefix} in:name,description`);
    }
    if (cleanTitle.length >= 12) {
      const shortPhrase = cleanTitle.split(/\s+/).slice(0, 7).join(" ");
      queries.push(`"${shortPhrase}" in:readme,description`);
    }

    const headers = this.getGitHubHeaders();
    for (const q of queries.slice(0, 2)) {
      if (signal?.aborted) break;
      try {
        const res = await httpRequestJson<{
          items?: Array<{
            html_url?: string;
            full_name?: string;
            description?: string | null;
            homepage?: string | null;
            fork?: boolean;
            stargazers_count?: number;
          }>;
        }>(
          `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=6`,
          { headers, signal, timeoutMs: 9_000 },
        );
        if (Array.isArray(res.data?.items) && res.data.items.length > 0) {
          const verified = filterVerifiedGitHubSearchCandidates(res.data.items, {
            paperTitle: target.paperTitle,
            arxivId: target.arxivId,
            authors: target.authors,
          });
          if (verified.length > 0) return verified;
        }
      } catch {
        // Non-fatal GitHub search error
      }
    }
    return [];
  }

  /**
   * Optional zero-key fallback via OpenAlex when a paper's Zotero metadata and PDF text do not
   * directly expose a code repository URL. Never invoked for privacy-protected papers.
   */
  private async discoverRepoViaOpenAlex(
    target: { paperTitle: string; doi: string; authors: string[] },
    signal?: AbortSignal,
  ): Promise<DetectedCodeRepo[]> {
    try {
      const queryUrl = target.doi
        ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(
            target.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, ""),
          )}`
        : `https://api.openalex.org/works?search=${encodeURIComponent(
            target.paperTitle.slice(0, 140),
          )}&per-page=3`;
      const res = await httpRequestJson<Record<string, unknown>>(queryUrl, {
        signal,
        timeoutMs: 10_000,
      });
      if (!res.data) return [];

      const works: Array<Record<string, unknown>> = Array.isArray(res.data.results)
        ? (res.data.results as Array<Record<string, unknown>>)
        : [res.data];

      const collectedText: string[] = [];
      for (const work of works.slice(0, 2)) {
        const wTitle = String(work.title ?? "").toLowerCase();
        const tLower = target.paperTitle.toLowerCase();
        // Require reasonable title overlap if queried by title search
        if (
          !target.doi &&
          wTitle &&
          tLower.length > 10 &&
          !wTitle.includes(tLower.slice(0, 20)) &&
          !tLower.includes(wTitle.slice(0, 20))
        ) {
          continue;
        }
        const locations = Array.isArray(work.locations)
          ? (work.locations as Array<Record<string, unknown>>)
          : [];
        for (const loc of locations) {
          if (typeof loc.landing_page_url === "string") collectedText.push(loc.landing_page_url);
          if (typeof loc.pdf_url === "string") collectedText.push(loc.pdf_url);
        }
        // Reconstruct abstract inverted index if present
        if (work.abstract_inverted_index && typeof work.abstract_inverted_index === "object") {
          const pairs: Array<[number, string]> = [];
          for (const [word, positions] of Object.entries(
            work.abstract_inverted_index as Record<string, unknown>,
          )) {
            if (!Array.isArray(positions)) continue;
            for (const pos of positions) {
              if (typeof pos === "number") pairs.push([pos, word]);
            }
          }
          pairs.sort((a, b) => a[0] - b[0]);
          collectedText.push(pairs.map((p) => p[1]).join(" "));
        }
      }

      if (collectedText.length === 0) return [];
      return extractCodeRepoCandidates({
        extra: collectedText.join("\n"),
        title: target.paperTitle,
        authors: target.authors,
      }).map((c) => ({ ...c, source: "openalex" as const }));
    } catch {
      return [];
    }
  }

  private async fetchGitHubSnapshot(
    candidate: DetectedCodeRepo,
    options: {
      paperTitle: string;
      focusHint?: string;
      signal?: AbortSignal;
      onDetail?: (detail: string) => void;
    },
  ): Promise<CachedRepoSnapshot> {
    const headers = this.getGitHubHeaders();
    const { owner, name } = candidate;

    options.onDetail?.(`Fetching metadata for github.com/${owner}/${name}…`);
    const repoRes = await httpRequestJson<Record<string, unknown>>(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
      { headers, signal: options.signal },
    );

    if (repoRes.status === 404) {
      throw new Error(
        `GitHub repository "${owner}/${name}" was not found or is private. For private repos, add an optional GitHub Personal Access Token in Prism Settings → MCP & Web.`,
      );
    }
    if (repoRes.status === 403 || repoRes.status === 429) {
      const hint = this.hasGitHubToken()
        ? "Your GitHub token may have hit rate limits or lacks repository read scope."
        : "GitHub unauthenticated API rate limit reached (60 req/hr). Add an optional OS-encrypted GitHub PAT in Prism Settings → MCP & Web to unlock 5,000 req/hr.";
      throw new Error(hint);
    }
    if (!repoRes.data) {
      throw new Error(
        `Failed to read GitHub repository metadata for ${owner}/${name} (HTTP ${repoRes.status}).`,
      );
    }

    const meta = repoRes.data;
    const defaultBranch =
      candidate.branch ||
      (typeof meta.default_branch === "string" && meta.default_branch.trim()) ||
      "main";
    const description =
      typeof meta.description === "string" ? meta.description.trim().slice(0, 300) : undefined;
    const stars =
      typeof meta.stargazers_count === "number" ? meta.stargazers_count : undefined;
    const licenseObj =
      meta.license && typeof meta.license === "object"
        ? (meta.license as Record<string, unknown>)
        : null;
    const license =
      licenseObj && typeof licenseObj.spdx_id === "string" && licenseObj.spdx_id !== "NOASSERTION"
        ? licenseObj.spdx_id
        : undefined;
    const primaryLanguage =
      typeof meta.language === "string" ? meta.language : undefined;

    const encodedBranch = defaultBranch
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    options.onDetail?.(`Indexing file tree (${owner}/${name}@${defaultBranch})…`);
    const treeRes = await httpRequestJson<{
      tree?: Array<{ path?: string; type?: string; size?: number }>;
    }>(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        name,
      )}/git/trees/${encodedBranch}?recursive=1`,
      { headers, signal: options.signal },
    );

    const rawEntries: CodeBridgeTreeEntry[] = Array.isArray(treeRes.data?.tree)
      ? treeRes.data.tree
          .filter((e): e is { path: string; type?: string; size?: number } => typeof e.path === "string")
          .map((e) => ({
            path: e.path,
            type: e.type === "tree" ? "tree" : "blob",
            size: typeof e.size === "number" ? e.size : undefined,
          }))
      : [];

    const blobPaths = rawEntries.filter((e) => e.type === "blob").map((e) => e.path);
    const prioritized = prioritizeRepoFiles(rawEntries, {
      paperTitle: options.paperTitle,
      focusHint: options.focusHint,
      maxFiles: MAX_FETCHED_FILES,
    });

    // Fetch prioritized files in bounded concurrent batches
    const files: CodeBridgeRepoFile[] = [];
    const repoMetaForUrl = {
      host: "github" as const,
      canonicalId: `${owner}/${name}`,
      branch: defaultBranch,
    };

    for (let i = 0; i < prioritized.length; i += MAX_CONCURRENT_FILE_FETCHES) {
      throwIfAborted(options.signal);
      const batch = prioritized.slice(i, i + MAX_CONCURRENT_FILE_FETCHES);
      options.onDetail?.(
        `Reading repository files (${Math.min(i + batch.length, prioritized.length)}/${prioritized.length})…`,
      );
      const fetchedBatch = await Promise.all(
        batch.map(async (entry) => {
          const encodedPath = entry.path
            .split("/")
            .map((seg) => encodeURIComponent(seg))
            .join("/");
          const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(
            owner,
          )}/${encodeURIComponent(name)}/${encodedBranch}/${encodedPath}`;
          const rawHeaders: Record<string, string> = {};
          if (headers.Authorization) {
            rawHeaders.Authorization = headers.Authorization;
          }
          try {
            let res = await httpRequestText(rawUrl, {
              headers: rawHeaders,
              signal: options.signal,
              timeoutMs: 14_000,
            });
            // Fallback to GitHub Contents API raw media type when raw.githubusercontent.com rejects
            // fine-grained private-repo tokens or special branch refs
            if ((res.status < 200 || res.status >= 300) && headers.Authorization) {
              const contentsUrl = `https://api.github.com/repos/${encodeURIComponent(
                owner,
              )}/${encodeURIComponent(name)}/contents/${encodedPath}?ref=${encodeURIComponent(
                defaultBranch,
              )}`;
              res = await httpRequestText(contentsUrl, {
                headers: {
                  ...headers,
                  Accept: "application/vnd.github.raw+json",
                },
                signal: options.signal,
                timeoutMs: 14_000,
              });
            }
            if (res.status >= 200 && res.status < 300 && res.text) {
              return buildBoundedRepoFile(entry.path, res.text, {
                url: buildRepoFileLineUrl(repoMetaForUrl, entry.path),
                sizeBytes: entry.size,
              });
            }
          } catch {
            // Skip failed individual file fetch
          }
          return null;
        }),
      );
      for (const f of fetchedBatch) {
        if (f) files.push(f);
      }
    }

    // Fetch recent open issues (non-fatal) for reproduction signals
    let issues: CodeBridgeIssueHint[] = [];
    try {
      const issuesRes = await httpRequestJson<Array<Record<string, unknown>>>(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
          name,
        )}/issues?state=open&per_page=10&sort=comments&direction=desc`,
        { headers, signal: options.signal, timeoutMs: 8_000 },
      );
      if (Array.isArray(issuesRes.data)) {
        issues = issuesRes.data
          .filter((iss) => !iss.pull_request && typeof iss.title === "string")
          .slice(0, 6)
          .map((iss) => ({
            number: typeof iss.number === "number" ? iss.number : 0,
            title: String(iss.title ?? "").trim().slice(0, 180),
            url: String(iss.html_url ?? ""),
            state: iss.state === "closed" ? ("closed" as const) : ("open" as const),
            comments: typeof iss.comments === "number" ? iss.comments : undefined,
            updatedAt: typeof iss.updated_at === "string" ? iss.updated_at : undefined,
          }))
          .filter((iss) => iss.number > 0 && Boolean(iss.url));
      }
    } catch {
      // Issues fetch is best-effort
    }

    return {
      schemaVersion: 1,
      cachedAt: Date.now(),
      host: "github",
      owner,
      name,
      canonicalId: `${owner}/${name}`,
      url: `https://github.com/${owner}/${name}`,
      branch: defaultBranch,
      description,
      stars,
      license,
      primaryLanguage,
      totalTreeFiles: blobPaths.length,
      treePaths: blobPaths.slice(0, 200),
      files,
      issues,
    };
  }

  private async fetchHuggingFaceSnapshot(
    candidate: DetectedCodeRepo,
    options: {
      paperTitle: string;
      focusHint?: string;
      signal?: AbortSignal;
      onDetail?: (detail: string) => void;
    },
  ): Promise<CachedRepoSnapshot> {
    const parsed = parseCodeRepoUrl(candidate.url);
    const hfKind = parsed?.hfKind ?? "model";
    const apiPlural =
      hfKind === "dataset" ? "datasets" : hfKind === "space" ? "spaces" : "models";
    const repoId = `${candidate.owner}/${candidate.name}`;
    const branch = candidate.branch || "main";

    options.onDetail?.(`Fetching Hugging Face ${hfKind} metadata (${repoId})…`);
    const metaRes = await httpRequestJson<Record<string, unknown>>(
      `https://huggingface.co/api/${apiPlural}/${encodeURIComponent(
        candidate.owner,
      )}/${encodeURIComponent(candidate.name)}`,
      { signal: options.signal },
    );

    if (metaRes.status === 404) {
      throw new Error(`Hugging Face repository "${candidate.canonicalId}" was not found or is gated.`);
    }

    const stars =
      typeof metaRes.data?.likes === "number" ? metaRes.data.likes : undefined;
    const cardData =
      metaRes.data?.cardData && typeof metaRes.data.cardData === "object"
        ? (metaRes.data.cardData as Record<string, unknown>)
        : null;
    const license =
      cardData && typeof cardData.license === "string" ? cardData.license : undefined;

    options.onDetail?.(`Indexing Hugging Face file tree (${candidate.canonicalId})…`);
    const treeRes = await httpRequestJson<
      Array<{ path?: string; type?: string; size?: number }>
    >(
      `https://huggingface.co/api/${apiPlural}/${encodeURIComponent(
        candidate.owner,
      )}/${encodeURIComponent(candidate.name)}/tree/${encodeURIComponent(branch)}?recursive=true`,
      { signal: options.signal },
    );

    const rawEntries: CodeBridgeTreeEntry[] = Array.isArray(treeRes.data)
      ? treeRes.data
          .filter((e): e is { path: string; type?: string; size?: number } => typeof e.path === "string")
          .map((e) => ({
            path: e.path,
            type: e.type === "directory" ? "directory" : "file",
            size: typeof e.size === "number" ? e.size : undefined,
          }))
      : [];

    const blobPaths = rawEntries.filter((e) => e.type === "file").map((e) => e.path);
    const prioritized = prioritizeRepoFiles(rawEntries, {
      paperTitle: options.paperTitle,
      focusHint: options.focusHint,
      maxFiles: MAX_FETCHED_FILES,
    });

    const files: CodeBridgeRepoFile[] = [];
    const repoMetaForUrl = {
      host: "huggingface" as const,
      canonicalId: candidate.canonicalId,
      branch,
    };

    for (let i = 0; i < prioritized.length; i += MAX_CONCURRENT_FILE_FETCHES) {
      throwIfAborted(options.signal);
      const batch = prioritized.slice(i, i + MAX_CONCURRENT_FILE_FETCHES);
      options.onDetail?.(
        `Reading Hugging Face files (${Math.min(i + batch.length, prioritized.length)}/${prioritized.length})…`,
      );
      const fetchedBatch = await Promise.all(
        batch.map(async (entry) => {
          const encodedPath = entry.path
            .split("/")
            .map((seg) => encodeURIComponent(seg))
            .join("/");
          const rawUrl = `https://huggingface.co/${candidate.canonicalId}/resolve/${encodeURIComponent(
            branch,
          )}/${encodedPath}`;
          try {
            const res = await httpRequestText(rawUrl, {
              signal: options.signal,
              timeoutMs: 14_000,
            });
            if (res.status >= 200 && res.status < 300 && res.text) {
              return buildBoundedRepoFile(entry.path, res.text, {
                url: buildRepoFileLineUrl(repoMetaForUrl, entry.path),
                sizeBytes: entry.size,
              });
            }
          } catch {
            // Skip failed individual file fetch
          }
          return null;
        }),
      );
      for (const f of fetchedBatch) {
        if (f) files.push(f);
      }
    }

    return {
      schemaVersion: 1,
      cachedAt: Date.now(),
      host: "huggingface",
      owner: candidate.owner,
      name: candidate.name,
      canonicalId: candidate.canonicalId,
      url: candidate.url,
      branch,
      stars,
      license,
      primaryLanguage: "Python",
      totalTreeFiles: blobPaths.length,
      treePaths: blobPaths.slice(0, 200),
      files,
      issues: [],
    };
  }

  private async fetchGitLabSnapshot(
    candidate: DetectedCodeRepo,
    options: {
      paperTitle: string;
      focusHint?: string;
      signal?: AbortSignal;
      onDetail?: (detail: string) => void;
    },
  ): Promise<CachedRepoSnapshot> {
    const encodedProject = encodeURIComponent(candidate.canonicalId);
    options.onDetail?.(`Fetching metadata for gitlab.com/${candidate.canonicalId}…`);
    const metaRes = await httpRequestJson<Record<string, unknown>>(
      `https://gitlab.com/api/v4/projects/${encodedProject}`,
      { signal: options.signal },
    );

    if (metaRes.status === 404 || metaRes.status === 403) {
      throw new Error(
        `GitLab repository "${candidate.canonicalId}" was not found or is private.`,
      );
    }
    if (!metaRes.data) {
      throw new Error(
        `Failed to read GitLab repository metadata for ${candidate.canonicalId} (HTTP ${metaRes.status}).`,
      );
    }

    const meta = metaRes.data;
    const defaultBranch =
      candidate.branch ||
      (typeof meta.default_branch === "string" && meta.default_branch.trim()) ||
      "main";
    const description =
      typeof meta.description === "string" ? meta.description.trim().slice(0, 300) : undefined;
    const stars = typeof meta.star_count === "number" ? meta.star_count : undefined;

    options.onDetail?.(`Indexing GitLab file tree (${candidate.canonicalId}@${defaultBranch})…`);
    const rawEntries: CodeBridgeTreeEntry[] = [];
    for (let page = 1; page <= 2; page += 1) {
      throwIfAborted(options.signal);
      const treeRes = await httpRequestJson<
        Array<{ path?: string; type?: string }>
      >(
        `https://gitlab.com/api/v4/projects/${encodedProject}/repository/tree?recursive=true&per_page=100&page=${page}&ref=${encodeURIComponent(
          defaultBranch,
        )}`,
        { signal: options.signal },
      );
      if (!Array.isArray(treeRes.data) || treeRes.data.length === 0) break;
      for (const e of treeRes.data) {
        if (typeof e.path !== "string") continue;
        rawEntries.push({
          path: e.path,
          type: e.type === "tree" ? "tree" : "blob",
        });
      }
      if (treeRes.data.length < 100) break;
    }

    const blobPaths = rawEntries.filter((e) => e.type === "blob").map((e) => e.path);
    const prioritized = prioritizeRepoFiles(rawEntries, {
      paperTitle: options.paperTitle,
      focusHint: options.focusHint,
      maxFiles: MAX_FETCHED_FILES,
    });

    const files: CodeBridgeRepoFile[] = [];
    const repoMetaForUrl = {
      host: "gitlab" as const,
      canonicalId: candidate.canonicalId,
      branch: defaultBranch,
    };

    for (let i = 0; i < prioritized.length; i += MAX_CONCURRENT_FILE_FETCHES) {
      throwIfAborted(options.signal);
      const batch = prioritized.slice(i, i + MAX_CONCURRENT_FILE_FETCHES);
      options.onDetail?.(
        `Reading GitLab files (${Math.min(i + batch.length, prioritized.length)}/${prioritized.length})…`,
      );
      const fetchedBatch = await Promise.all(
        batch.map(async (entry) => {
          const rawUrl = `https://gitlab.com/api/v4/projects/${encodedProject}/repository/files/${encodeURIComponent(
            entry.path,
          )}/raw?ref=${encodeURIComponent(defaultBranch)}`;
          try {
            const res = await httpRequestText(rawUrl, {
              signal: options.signal,
              timeoutMs: 14_000,
            });
            if (res.status >= 200 && res.status < 300 && res.text) {
              return buildBoundedRepoFile(entry.path, res.text, {
                url: buildRepoFileLineUrl(repoMetaForUrl, entry.path),
                sizeBytes: entry.size,
              });
            }
          } catch {
            // Skip individual failed file
          }
          return null;
        }),
      );
      for (const f of fetchedBatch) {
        if (f) files.push(f);
      }
    }

    let issues: CodeBridgeIssueHint[] = [];
    try {
      const issuesRes = await httpRequestJson<Array<Record<string, unknown>>>(
        `https://gitlab.com/api/v4/projects/${encodedProject}/issues?state=opened&per_page=8`,
        { signal: options.signal, timeoutMs: 8_000 },
      );
      if (Array.isArray(issuesRes.data)) {
        issues = issuesRes.data
          .slice(0, 6)
          .map((iss) => ({
            number: typeof iss.iid === "number" ? iss.iid : 0,
            title: String(iss.title ?? "").trim().slice(0, 180),
            url: String(iss.web_url ?? ""),
            state: iss.state === "closed" ? ("closed" as const) : ("open" as const),
            comments: typeof iss.user_notes_count === "number" ? iss.user_notes_count : undefined,
            updatedAt: typeof iss.updated_at === "string" ? iss.updated_at : undefined,
          }))
          .filter((iss) => iss.number > 0 && Boolean(iss.url));
      }
    } catch {
      // Best-effort issues fetch
    }

    return {
      schemaVersion: 1,
      cachedAt: Date.now(),
      host: "gitlab",
      owner: candidate.owner,
      name: candidate.name,
      canonicalId: candidate.canonicalId,
      url: candidate.url,
      branch: defaultBranch,
      description,
      stars,
      totalTreeFiles: blobPaths.length,
      treePaths: blobPaths.slice(0, 200),
      files,
      issues,
    };
  }

  private async fetchCodebergSnapshot(
    candidate: DetectedCodeRepo,
    options: {
      paperTitle: string;
      focusHint?: string;
      signal?: AbortSignal;
      onDetail?: (detail: string) => void;
    },
  ): Promise<CachedRepoSnapshot> {
    const { owner, name } = candidate;
    options.onDetail?.(`Fetching metadata for codeberg.org/${owner}/${name}…`);
    const metaRes = await httpRequestJson<Record<string, unknown>>(
      `https://codeberg.org/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
      { signal: options.signal },
    );

    if (metaRes.status === 404 || metaRes.status === 403) {
      throw new Error(`Codeberg repository "${owner}/${name}" was not found or is private.`);
    }
    if (!metaRes.data) {
      throw new Error(
        `Failed to read Codeberg repository metadata for ${owner}/${name} (HTTP ${metaRes.status}).`,
      );
    }

    const meta = metaRes.data;
    const defaultBranch =
      candidate.branch ||
      (typeof meta.default_branch === "string" && meta.default_branch.trim()) ||
      "main";
    const description =
      typeof meta.description === "string" ? meta.description.trim().slice(0, 300) : undefined;
    const stars = typeof meta.stars_count === "number" ? meta.stars_count : undefined;
    const primaryLanguage = typeof meta.language === "string" ? meta.language : undefined;

    options.onDetail?.(`Indexing Codeberg file tree (${owner}/${name}@${defaultBranch})…`);
    const treeRes = await httpRequestJson<{
      tree?: Array<{ path?: string; type?: string; size?: number }>;
    }>(
      `https://codeberg.org/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        name,
      )}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
      { signal: options.signal },
    );

    const rawEntries: CodeBridgeTreeEntry[] = Array.isArray(treeRes.data?.tree)
      ? treeRes.data.tree
          .filter((e): e is { path: string; type?: string; size?: number } => typeof e.path === "string")
          .map((e) => ({
            path: e.path,
            type: e.type === "tree" ? "tree" : "blob",
            size: typeof e.size === "number" ? e.size : undefined,
          }))
      : [];

    const blobPaths = rawEntries.filter((e) => e.type === "blob").map((e) => e.path);
    const prioritized = prioritizeRepoFiles(rawEntries, {
      paperTitle: options.paperTitle,
      focusHint: options.focusHint,
      maxFiles: MAX_FETCHED_FILES,
    });

    const files: CodeBridgeRepoFile[] = [];
    const repoMetaForUrl = {
      host: "codeberg" as const,
      canonicalId: `${owner}/${name}`,
      branch: defaultBranch,
    };
    const encodedBranch = defaultBranch
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");

    for (let i = 0; i < prioritized.length; i += MAX_CONCURRENT_FILE_FETCHES) {
      throwIfAborted(options.signal);
      const batch = prioritized.slice(i, i + MAX_CONCURRENT_FILE_FETCHES);
      options.onDetail?.(
        `Reading Codeberg files (${Math.min(i + batch.length, prioritized.length)}/${prioritized.length})…`,
      );
      const fetchedBatch = await Promise.all(
        batch.map(async (entry) => {
          const encodedPath = entry.path
            .split("/")
            .map((seg) => encodeURIComponent(seg))
            .join("/");
          const rawUrl = `https://codeberg.org/${encodeURIComponent(owner)}/${encodeURIComponent(
            name,
          )}/raw/branch/${encodedBranch}/${encodedPath}`;
          try {
            const res = await httpRequestText(rawUrl, {
              signal: options.signal,
              timeoutMs: 14_000,
            });
            if (res.status >= 200 && res.status < 300 && res.text) {
              return buildBoundedRepoFile(entry.path, res.text, {
                url: buildRepoFileLineUrl(repoMetaForUrl, entry.path),
                sizeBytes: entry.size,
              });
            }
          } catch {
            // Skip failed individual file
          }
          return null;
        }),
      );
      for (const f of fetchedBatch) {
        if (f) files.push(f);
      }
    }

    let issues: CodeBridgeIssueHint[] = [];
    try {
      const issuesRes = await httpRequestJson<Array<Record<string, unknown>>>(
        `https://codeberg.org/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
          name,
        )}/issues?state=open&limit=8`,
        { signal: options.signal, timeoutMs: 8_000 },
      );
      if (Array.isArray(issuesRes.data)) {
        issues = issuesRes.data
          .filter((iss) => !iss.pull_request && typeof iss.title === "string")
          .slice(0, 6)
          .map((iss) => ({
            number: typeof iss.number === "number" ? iss.number : 0,
            title: String(iss.title ?? "").trim().slice(0, 180),
            url: String(iss.html_url ?? ""),
            state: iss.state === "closed" ? ("closed" as const) : ("open" as const),
            comments: typeof iss.comments === "number" ? iss.comments : undefined,
            updatedAt: typeof iss.updated_at === "string" ? iss.updated_at : undefined,
          }))
          .filter((iss) => iss.number > 0 && Boolean(iss.url));
      }
    } catch {
      // Best-effort issues fetch
    }

    return {
      schemaVersion: 1,
      cachedAt: Date.now(),
      host: "codeberg",
      owner,
      name,
      canonicalId: `${owner}/${name}`,
      url: `https://codeberg.org/${owner}/${name}`,
      branch: defaultBranch,
      description,
      stars,
      primaryLanguage,
      totalTreeFiles: blobPaths.length,
      treePaths: blobPaths.slice(0, 200),
      files,
      issues,
    };
  }

  private async fetchBitbucketSnapshot(
    candidate: DetectedCodeRepo,
    options: {
      paperTitle: string;
      focusHint?: string;
      signal?: AbortSignal;
      onDetail?: (detail: string) => void;
    },
  ): Promise<CachedRepoSnapshot> {
    const { owner, name } = candidate;
    options.onDetail?.(`Fetching metadata for bitbucket.org/${owner}/${name}…`);
    const metaRes = await httpRequestJson<Record<string, unknown>>(
      `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
      { signal: options.signal },
    );

    if (metaRes.status === 404 || metaRes.status === 403) {
      throw new Error(`Bitbucket repository "${owner}/${name}" was not found or is private.`);
    }
    if (!metaRes.data) {
      throw new Error(
        `Failed to read Bitbucket repository metadata for ${owner}/${name} (HTTP ${metaRes.status}).`,
      );
    }

    const meta = metaRes.data;
    const mainbranch =
      meta.mainbranch && typeof meta.mainbranch === "object"
        ? (meta.mainbranch as Record<string, unknown>)
        : null;
    const defaultBranch =
      candidate.branch ||
      (mainbranch && typeof mainbranch.name === "string" && mainbranch.name.trim()) ||
      "main";
    const description =
      typeof meta.description === "string" ? meta.description.trim().slice(0, 300) : undefined;
    const primaryLanguage = typeof meta.language === "string" ? meta.language : undefined;

    options.onDetail?.(`Indexing Bitbucket file tree (${owner}/${name}@${defaultBranch})…`);
    const rawEntries: CodeBridgeTreeEntry[] = [];
    const subdirsToExpand: string[] = [];

    const rootRes = await httpRequestJson<{
      values?: Array<{ path?: string; type?: string; size?: number }>;
    }>(
      `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(
        name,
      )}/src/${encodeURIComponent(defaultBranch)}/?pagelen=100`,
      { signal: options.signal },
    );
    if (Array.isArray(rootRes.data?.values)) {
      for (const item of rootRes.data.values) {
        if (typeof item.path !== "string") continue;
        if (item.type === "commit_directory") {
          rawEntries.push({ path: item.path, type: "directory" });
          if (subdirsToExpand.length < 5 && !/^(?:\.|assets|images|docs|figures|data)/i.test(item.path)) {
            subdirsToExpand.push(item.path);
          }
        } else {
          rawEntries.push({
            path: item.path,
            type: "file",
            size: typeof item.size === "number" ? item.size : undefined,
          });
        }
      }
    }

    // Expand up to 5 top-level source/config subdirectories
    for (const dir of subdirsToExpand) {
      throwIfAborted(options.signal);
      try {
        const subRes = await httpRequestJson<{
          values?: Array<{ path?: string; type?: string; size?: number }>;
        }>(
          `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(
            name,
          )}/src/${encodeURIComponent(defaultBranch)}/${dir
            .split("/")
            .map((s) => encodeURIComponent(s))
            .join("/")}?pagelen=60`,
          { signal: options.signal, timeoutMs: 10_000 },
        );
        if (Array.isArray(subRes.data?.values)) {
          for (const item of subRes.data.values) {
            if (typeof item.path !== "string" || item.type === "commit_directory") continue;
            rawEntries.push({
              path: item.path,
              type: "file",
              size: typeof item.size === "number" ? item.size : undefined,
            });
          }
        }
      } catch {
        // Non-fatal subdir scan failure
      }
    }

    const blobPaths = rawEntries.filter((e) => e.type === "file").map((e) => e.path);
    const prioritized = prioritizeRepoFiles(rawEntries, {
      paperTitle: options.paperTitle,
      focusHint: options.focusHint,
      maxFiles: MAX_FETCHED_FILES,
    });

    const files: CodeBridgeRepoFile[] = [];
    const repoMetaForUrl = {
      host: "bitbucket" as const,
      canonicalId: `${owner}/${name}`,
      branch: defaultBranch,
    };

    for (let i = 0; i < prioritized.length; i += MAX_CONCURRENT_FILE_FETCHES) {
      throwIfAborted(options.signal);
      const batch = prioritized.slice(i, i + MAX_CONCURRENT_FILE_FETCHES);
      options.onDetail?.(
        `Reading Bitbucket files (${Math.min(i + batch.length, prioritized.length)}/${prioritized.length})…`,
      );
      const fetchedBatch = await Promise.all(
        batch.map(async (entry) => {
          const encodedPath = entry.path
            .split("/")
            .map((seg) => encodeURIComponent(seg))
            .join("/");
          const rawUrl = `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(
            owner,
          )}/${encodeURIComponent(name)}/src/${encodeURIComponent(defaultBranch)}/${encodedPath}`;
          try {
            const res = await httpRequestText(rawUrl, {
              signal: options.signal,
              timeoutMs: 14_000,
            });
            if (res.status >= 200 && res.status < 300 && res.text) {
              return buildBoundedRepoFile(entry.path, res.text, {
                url: buildRepoFileLineUrl(repoMetaForUrl, entry.path),
                sizeBytes: entry.size,
              });
            }
          } catch {
            // Skip failed file
          }
          return null;
        }),
      );
      for (const f of fetchedBatch) {
        if (f) files.push(f);
      }
    }

    return {
      schemaVersion: 1,
      cachedAt: Date.now(),
      host: "bitbucket",
      owner,
      name,
      canonicalId: `${owner}/${name}`,
      url: `https://bitbucket.org/${owner}/${name}`,
      branch: defaultBranch,
      description,
      primaryLanguage,
      totalTreeFiles: blobPaths.length,
      treePaths: blobPaths.slice(0, 200),
      files,
      issues: [],
    };
  }

  private async fetchSnapshotForCandidate(
    candidate: DetectedCodeRepo,
    options: {
      paperTitle: string;
      focusHint?: string;
      signal?: AbortSignal;
      onDetail?: (detail: string) => void;
    },
  ): Promise<CachedRepoSnapshot> {
    switch (candidate.host) {
      case "gitlab":
        return this.fetchGitLabSnapshot(candidate, options);
      case "huggingface":
        return this.fetchHuggingFaceSnapshot(candidate, options);
      case "codeberg":
        return this.fetchCodebergSnapshot(candidate, options);
      case "bitbucket":
        return this.fetchBitbucketSnapshot(candidate, options);
      default:
        return this.fetchGitHubSnapshot(candidate, options);
    }
  }

  public async runCodeBridge(params: {
    win: Window;
    requestId: string;
    itemKey?: string;
    libraryID?: number;
    repoUrl?: string;
    focusHint?: string;
    localCodeSnippet?: string;
    forceRefresh?: boolean;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (phase: CodeBridgeProgressPhase, detail?: string) => void;
  }): Promise<CodeBridgeRunResult> {
    const { win, requestId, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(requestId, ctrl);

    try {
      onProgress?.("resolving", "Resolving active paper and privacy guardrails…");
      const resolvedProfile = this.resolveProfile(
        params.overrideProviderId,
        params.overrideModel,
      );
      if (!resolvedProfile) {
        return {
          ok: false,
          error: "No active AI model configured. Open Prism Settings → API Providers to configure a model.",
        };
      }
      const { profile, apiKey, isLocalEndpoint } = resolvedProfile;

      const target = this.resolveTargetPaper(win, params.itemKey, params.libraryID);
      if (!target.item && !target.itemKey) {
        return {
          ok: false,
          error:
            "Open a paper PDF in Zotero Reader or select a paper in your library before running /code-bridge.",
        };
      }

      // FR-34.3: Fail-Closed Privacy Guardrail BEFORE reading PDF or making any outbound HTTP/LLM call
      const privacyEval = await evaluatePrivacyForZoteroTargets({
        profile,
        items: target.item ? [target.item] : undefined,
        itemKeys: target.itemKey ? [target.itemKey] : undefined,
        libraryID: target.libraryID,
      });

      const isProtectedPaper =
        !privacyEval.decision.allowed || privacyEval.decision.matches.length > 0;
      const summaries = providerStore.listSummaries();
      const localProviders = summaries
        .filter((s) => !s.capabilities.isEmbeddingModel && isLocalEndpointUrl(s.baseUrl))
        .map((s) => ({ id: s.id, name: s.name, model: s.model }));
      const fallbackLocals =
        localProviders.length > 0 ? localProviders : privacyEval.localProviders;

      const buildBlockedItems = () =>
        privacyEval.decision.matches.length > 0
          ? privacyEval.decision.matches.map((m) => ({
              itemKey: m.itemKey,
              title: m.title || target.paperTitle,
              reasons: m.reason ? [m.reason] : ["Protected by Local-Only Privacy Guardrail"],
            }))
          : [
              {
                itemKey: target.itemKey ?? "unknown",
                title: target.paperTitle,
                reasons: ["Protected by Local-Only Privacy Guardrail"],
              },
            ];

      if (!privacyEval.decision.allowed) {
        return {
          ok: false,
          privacyBlocked: {
            providerName: profile.name,
            model: profile.model,
            reason: "cloud_llm",
            blockedItems: buildBlockedItems(),
            localProviders: fallbackLocals,
          },
        };
      }

      const hasLocalCodeSnippet = Boolean(params.localCodeSnippet && params.localCodeSnippet.trim().length >= 16);

      // Even on a local LLM, FR-34.3 blocks outbound GitHub/Hugging Face/OpenAlex discovery for protected papers
      if (isProtectedPaper && !hasLocalCodeSnippet) {
        return {
          ok: false,
          privacyBlocked: {
            providerName: profile.name,
            model: profile.model,
            reason: "external_repo_fetch",
            blockedItems: buildBlockedItems(),
            localProviders: fallbackLocals,
          },
        };
      }

      // Extract PDF pages locally
      onProgress?.("discovering", "Extracting paper text and locating official repository…");
      let pages: CodeBridgePageTextInput[] = [];
      let attachmentKey = target.attachmentKey;
      if (target.item) {
        try {
          const bundle = await extractPaperBundle(win, target.item, null, undefined, {
            signal: ctrl.signal,
          });
          if (bundle && bundle.pages.length > 0) {
            pages = bundle.pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
            attachmentKey = bundle.attachmentKey ?? attachmentKey;
          }
        } catch (err) {
          logger.debug(`extractPaperBundle fallback in CodeBridge: ${formatZoteroError(err)}`);
        }
      }
      if (pages.length === 0 && target.abstractNote) {
        pages = [{ pageNumber: 1, text: target.abstractNote }];
      }

      throwIfAborted(ctrl.signal);

      let repoMeta: CodeBridgeReport["repo"];
      let treePaths: string[] = [];
      let files: CodeBridgeRepoFile[] = [];
      let issues: CodeBridgeIssueHint[] = [];
      let alternateCandidates: DetectedCodeRepo[] = [];

      if (hasLocalCodeSnippet) {
        // 100% offline local code analysis (zero outbound GitHub/HF/OpenAlex calls)
        const snippetFile = buildBoundedRepoFile("local_code.py", params.localCodeSnippet!.trim(), {
          maxChars: 24_000,
        });
        files = [snippetFile];
        treePaths = [snippetFile.path];
        repoMeta = {
          host: "github",
          owner: "local",
          name: "pasted-code",
          canonicalId: "local/pasted-code",
          url: "local://pasted-code",
          branch: "local",
          description: "Local code snippet audited offline with zero outbound repository requests.",
          discoverySource: "local",
          fromCache: false,
          fetchedAt: Date.now(),
          totalTreeFiles: 1,
          indexedFileCount: 1,
          localOnly: true,
        };
      } else {
        // Stage 1: Exhaustive local discovery (Zotero metadata, child notes/URL attachments,
        // PDF text, PDF.js link annotations, and raw PDF `/URI (...)` links)
        const notesText = this.collectItemNotesAndLinksText(target.item);
        const pdfLinks = await this.extractPdfLinkAnnotations(win, target.item, ctrl.signal);
        throwIfAborted(ctrl.signal);

        let candidates = extractCodeRepoCandidates({
          overrideRepoUrl: params.repoUrl,
          url: target.url,
          extra: target.extra,
          abstractNote: target.abstractNote,
          notesText,
          title: target.paperTitle,
          authors: target.authors,
          pages,
          pdfLinks,
        });

        // Stage 2: Zero-key online discovery cascade when no direct repo URL was in Zotero/PDF
        // (never invoked for privacy-protected papers!)
        if (candidates.length === 0 && !isProtectedPaper) {
          // 2a. Project page HTML scraping (e.g. `owner.github.io/my-paper/` or `"Project page: ..."`)
          const projectPages = extractProjectPageCandidates({
            url: target.url,
            extra: target.extra,
            abstractNote: target.abstractNote,
            notesText,
            title: target.paperTitle,
            authors: target.authors,
            pages,
            pdfLinks,
          });
          if (projectPages.length > 0) {
            onProgress?.("discovering", "Checking paper project page for official code repository…");
            candidates = await this.discoverRepoViaProjectPages(
              projectPages,
              { paperTitle: target.paperTitle, authors: target.authors },
              ctrl.signal,
            );
          }

          // 2b. Hugging Face Papers API + arXiv API (`<arxiv:comment>` & `<summary>`)
          const arxivId = extractArxivIdFromPaper({
            url: target.url,
            doi: target.doi,
            extra: target.extra,
            abstractNote: target.abstractNote,
            pages,
            pdfLinks,
          });
          if (candidates.length === 0 && arxivId) {
            onProgress?.("discovering", `Checking Hugging Face Papers & arXiv (${arxivId}) for official code…`);
            candidates = await this.discoverRepoViaHfPapersAndArxiv(
              arxivId,
              { paperTitle: target.paperTitle, authors: target.authors },
              ctrl.signal,
            );
          }

          // 2c. OpenAlex metadata fallback
          if (candidates.length === 0) {
            onProgress?.("discovering", "Checking OpenAlex metadata for linked repository…");
            candidates = await this.discoverRepoViaOpenAlex(
              {
                paperTitle: target.paperTitle,
                doi: target.doi,
                authors: target.authors,
              },
              ctrl.signal,
            );
          }

          // 2d. Verified GitHub Repository Search fallback (by arXiv ID / distinctive title)
          if (candidates.length === 0) {
            onProgress?.("discovering", "Searching GitHub for verified official implementation…");
            candidates = await this.discoverRepoViaGitHubSearch(
              {
                paperTitle: target.paperTitle,
                arxivId,
                authors: target.authors,
              },
              ctrl.signal,
            );
          }
        }

        if (candidates.length === 0) {
          return {
            ok: false,
            error:
              "No official GitHub, GitLab, Hugging Face, Codeberg, or Bitbucket repository was detected in this paper's metadata, PDF text, PDF links, or project page. Pass a URL directly, e.g. `/code-bridge https://github.com/owner/repo`.",
          };
        }

        // Fetch or load 24h local disk cache — if top auto-detected candidate is dead/404 and
        // alternate candidates exist, automatically try the next candidate before failing.
        let primary = candidates[0]!;
        let snapshot: CachedRepoSnapshot | null = null;
        let fromCache = false;
        let lastFetchError: unknown = null;
        const maxTryCandidates = params.repoUrl ? 1 : Math.min(2, candidates.length);

        for (let cIdx = 0; cIdx < maxTryCandidates; cIdx += 1) {
          const candidate = candidates[cIdx]!;
          primary = candidate;
          onProgress?.("fetching", `Connecting to ${candidate.label}…`);
          snapshot = null;
          fromCache = false;

          if (!params.forceRefresh) {
            snapshot = await this.readRepoCache(candidate.host, candidate.canonicalId);
            if (snapshot) {
              fromCache = true;
              onProgress?.("fetching", `Loaded cached snapshot for ${candidate.label} (24h cache)…`);
              break;
            }
          }

          try {
            snapshot = await this.fetchSnapshotForCandidate(candidate, {
              paperTitle: target.paperTitle,
              focusHint: params.focusHint,
              signal: ctrl.signal,
              onDetail: (d) => onProgress?.("fetching", d),
            });
            await this.writeRepoCache(snapshot);
            break;
          } catch (err) {
            lastFetchError = err;
            if (ctrl.signal.aborted || cIdx + 1 >= maxTryCandidates) {
              throw err;
            }
            logger.debug(
              `Primary Code Bridge candidate ${candidate.canonicalId} unavailable, trying next candidate: ${formatZoteroError(err)}`,
            );
          }
        }

        if (!snapshot) {
          throw lastFetchError instanceof Error
            ? lastFetchError
            : new Error("Failed to fetch repository snapshot.");
        }

        if (target.itemKey) {
          this.setCachedDetectedRepo(target.itemKey, primary);
        }
        alternateCandidates = candidates
          .filter(
            (c) =>
              !(
                c.host === primary.host &&
                c.canonicalId.toLowerCase() === primary.canonicalId.toLowerCase()
              ),
          )
          .slice(0, 4);

        if (snapshot.files.length === 0) {
          return {
            ok: false,
            error: `Repository "${snapshot.canonicalId}" was located, but no readable text source or config files could be fetched.`,
          };
        }

        files = snapshot.files;
        treePaths = snapshot.treePaths;
        issues = snapshot.issues;
        repoMeta = {
          host: snapshot.host,
          owner: snapshot.owner,
          name: snapshot.name,
          canonicalId: snapshot.canonicalId,
          url: snapshot.url,
          branch: snapshot.branch,
          description: snapshot.description,
          stars: snapshot.stars,
          license: snapshot.license,
          primaryLanguage: snapshot.primaryLanguage,
          discoverySource: primary.source,
          fromCache,
          fetchedAt: snapshot.cachedAt,
          totalTreeFiles: snapshot.totalTreeFiles,
          indexedFileCount: snapshot.files.length,
        };
      }

      throwIfAborted(ctrl.signal);

      // Run deterministic hyperparameter audit before LLM synthesis
      onProgress?.("analyzing", `Mapping equations & auditing hyperparameters in ${repoMeta.canonicalId}…`);
      const deterministicHyperparams = auditHyperparamsDeterministic({
        files,
        pages,
        repo: repoMeta,
      });

      const paperContext = extractPaperCodeBridgeContext(pages, {
        focusHint: params.focusHint,
      });

      const messages = buildCodeBridgeMessages({
        paperTitle: target.paperTitle,
        authorsYear: target.authorsYear,
        paperContext,
        repo: repoMeta,
        treePaths,
        files,
        deterministicHyperparams,
        issues,
        focusHint: params.focusHint,
        languageInstruction: this.getResponseLanguageInstruction(),
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        reasoningEffort: "medium",
        enableNativeTools: false,
        enablePromptCaching: false,
        maxTransientRetries: 2,
        signal: ctrl.signal,
        runtime,
      });

      if (llmRes.aborted || ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }

      if (llmRes.usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage: llmRes.usage,
          kind: "chat",
        });
      }

      onProgress?.("grounding", "Verifying source file line ranges and PDF [p. N] citations…");
      const parsed = parseAndGroundCodeBridgeResponse(llmRes.text, {
        pages,
        itemKey: target.itemKey,
        attachmentKey,
        libraryID: target.libraryID,
        paperTitle: target.paperTitle,
        authorsYear: target.authorsYear,
        repo: repoMeta,
        alternateCandidates,
        files,
        deterministicHyperparams,
        issues,
        privacyLocalOnly: isProtectedPaper || isLocalEndpoint,
        model: `${profile.name} · ${profile.model}`,
      });

      if (!parsed) {
        return {
          ok: false,
          error:
            "The model returned an unstructured response that could not be parsed as a Code Bridge report. Try regenerating or switching to a stronger reasoning model.",
        };
      }

      return {
        ok: true,
        report: parsed.report,
        markdownSummary: parsed.markdownSummary,
        citations: parsed.citations,
        modelLabel: `${profile.name} · ${profile.model}`,
        usage: llmRes.usage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      logger.error(err, "Code Bridge run failed");
      return {
        ok: false,
        error: formatZoteroError(err),
      };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  public async exportReport(
    win: Window,
    report: CodeBridgeReport,
    _format: CodeBridgeExportFormat,
  ): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    const slug =
      report.repo.canonicalId
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "code-bridge";

    return promptSaveFileCrossVersion(win, {
      title: "Save Paper ↔ Code Bridge Report (.md)",
      defaultFileName: `${slug}-code-bridge.md`,
      defaultExtension: "md",
      filterLabel: "Markdown (*.md)",
      filterPattern: "*.md",
      data: exportCodeBridgeToMarkdown(report),
    });
  }
}

export const codeBridgeManager = new CodeBridgeManager();
