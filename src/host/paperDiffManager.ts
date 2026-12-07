/**
 * Host Manager for Epic 38 — Visual Paper-to-Paper "Diff" & Delta Reader (`/diff`)
 * (`FR-38.1`, `FR-38.2`, `FR-38.3`).
 *
 * - Resolves both Base Paper (A) and Target Paper (B) across Personal and Group libraries.
 * - Enforces fail-closed Local-Only Privacy Guardrails (`FR-38.3`) over BOTH Paper A and Paper B
 *   BEFORE extracting full text or calling any cloud LLM.
 * - Extracts both PDFs in parallel via `extractPaperBundle` (reusing OCR cache & pdfTextIndex).
 * - Invokes the configured LLM with structured JSON diff prompts, grounds every `[A · p. N]` and
 *   `[B · p. M]` quote independently against both PDFs, and returns `PaperDiffPayload` + `CitationAnchor[]`.
 */

import {
  buildPaperDiffMessages,
  exportPaperDiffToMarkdown,
  parseAndGroundPaperDiffResponse,
  resolvePaperDiffOrder,
  type PaperDiffPageTextInput,
  type PaperDiffPaperInput,
} from "../core/paperDiff";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { isLocalEndpointUrl } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import type {
  CitationAnchor,
  PaperDiffPaperRef,
  PaperDiffPayload,
  PaperDiffPrivacyBlocked,
  PaperDiffProgressPhase,
  ProviderProfile,
  TokenUsage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref } from "../utils/prefs";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";

export interface PaperDiffRunResult {
  ok: boolean;
  payload?: PaperDiffPayload;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: PaperDiffPrivacyBlocked;
}

function buildShortPaperLabel(title: string, authorsYear?: string): string {
  const cleanTitle = (title || "Untitled Paper").trim();
  // Prefer short acronym / prefix before colon if concise (e.g., "FedConv: A Learning..." -> "FedConv (Shen et al., 2024)")
  const colonIdx = cleanTitle.indexOf(":");
  const head =
    colonIdx > 1 && colonIdx <= 28
      ? cleanTitle.slice(0, colonIdx).trim()
      : cleanTitle.length > 42
        ? `${cleanTitle.slice(0, 40).trimEnd()}…`
        : cleanTitle;
  return authorsYear ? `${head} (${authorsYear})` : head;
}

function extractYearString(item: Zotero.Item | null): string | undefined {
  if (!item) return undefined;
  const rawDate = String(item.getField?.("date") ?? item.getField?.("year") ?? "").trim();
  const m = rawDate.match(/\b(19\d{2}|20\d{2})\b/);
  return m?.[1];
}

function extractVenueString(item: Zotero.Item | null): string | undefined {
  if (!item) return undefined;
  const fields = ["proceedingsTitle", "conferenceName", "publicationTitle", "bookTitle"];
  for (const f of fields) {
    const val = String(item.getField?.(f) ?? "").trim();
    if (val) return val.slice(0, 120);
  }
  return undefined;
}

class PaperDiffManager {
  private readonly activeControllers = new Map<string, AbortController>();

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
  ): { profile: ProviderProfile; apiKey: string; isLocalEndpoint: boolean } | null {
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

  private resolveZoteroItem(itemKey: string, libraryID?: number): Zotero.Item | null {
    if (typeof Zotero === "undefined" || !itemKey) return null;
    const candidateLibIds: number[] = [];
    if (typeof libraryID === "number") candidateLibIds.push(libraryID);
    const userLibId = Zotero.Libraries.userLibraryID;
    if (!candidateLibIds.includes(userLibId)) candidateLibIds.push(userLibId);

    for (const libId of candidateLibIds) {
      try {
        const raw = Zotero.Items.getByLibraryAndKey(libId, itemKey);
        if (!raw || raw.deleted) continue;
        if (raw.isRegularItem?.()) return raw;
        if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
          return raw.parentItem;
        }
        return raw;
      } catch {
        // Try next library ID
      }
    }
    // Group library fallback scan
    try {
      const groups = Zotero.Groups?.getAll?.() ?? [];
      for (const g of groups) {
        if (candidateLibIds.includes(g.libraryID)) continue;
        const raw = Zotero.Items.getByLibraryAndKey(g.libraryID, itemKey);
        if (!raw || raw.deleted) continue;
        if (raw.isRegularItem?.()) return raw;
        if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
          return raw.parentItem;
        }
      }
    } catch {
      // Ignore group fallback errors
    }
    return null;
  }

  private getResponseLanguageInstruction(): string | undefined {
    try {
      const persona = parseResearchPersonaPref(getPref("researchPersona", ""));
      const targetLang = resolveTargetResponseLanguage(persona);
      if (!targetLang.isAuto && targetLang.promptLanguageName) {
        return `Write all natural-language summaries, change descriptions, explanations, and caveats in ${targetLang.promptLanguageName} (keep JSON keys, enum values, exact dataset/metric names, LaTeX math, and verbatim paper quotes in their original form).`;
      }
    } catch {
      // Ignore persona lookup error
    }
    return undefined;
  }

  private async extractSinglePaper(
    win: Window,
    item: Zotero.Item,
    signal: AbortSignal,
  ): Promise<PaperDiffPaperInput> {
    let pages: PaperDiffPageTextInput[] = [];
    let paperTitle = String(item.getField?.("title") ?? "").trim() || "Untitled Paper";
    let authorsYear = formatAuthorYear(item) ?? "";
    let attachmentKey: string | undefined;
    const abstractText = String(item.getField?.("abstractNote") ?? "").trim() || undefined;

    try {
      const bundle = await extractPaperBundle(win, item, null, undefined, {
        maxPages: 50,
        signal,
      });
      pages = bundle.pages.map((p) => ({
        pageNumber: p.pageNumber,
        text: p.text,
      }));
      if (bundle.paperTitle) paperTitle = bundle.paperTitle;
      if (bundle.authorYear) authorsYear = bundle.authorYear;
      if (bundle.attachmentKey) attachmentKey = bundle.attachmentKey;
    } catch (err) {
      if (signal.aborted) throw err;
      logger.debug(`PaperDiff PDF extraction warning for ${item.key}: ${String(err)}`);
    }

    if (pages.length === 0 && abstractText) {
      pages = [{ pageNumber: 1, text: abstractText }];
    }

    const ref: PaperDiffPaperRef = {
      itemKey: item.key,
      attachmentKey,
      libraryID: item.libraryID,
      title: paperTitle,
      authorsYear,
      shortLabel: buildShortPaperLabel(paperTitle, authorsYear || undefined),
      year: extractYearString(item),
      venue: extractVenueString(item),
      pageCount: pages.length > 0 ? pages[pages.length - 1]!.pageNumber : undefined,
    };

    return { ref, abstractText, pages };
  }

  /**
   * Executes `/diff` between Base Paper A and Target Paper B.
   * Enforces FR-38.3 fail-closed Privacy Guardrail over BOTH items before cloud LLM calls.
   */
  public async runPaperDiff(params: {
    win: Window;
    requestId: string;
    baseItemKey: string;
    targetItemKey: string;
    baseLibraryID?: number;
    targetLibraryID?: number;
    focusHint?: string;
    autoOrderByYear?: boolean;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (phase: PaperDiffProgressPhase, detail?: string) => void;
  }): Promise<PaperDiffRunResult> {
    const { win, requestId, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(requestId, ctrl);

    try {
      onProgress?.("resolving");
      const resolvedAuth = this.resolveProfile(params.overrideProviderId, params.overrideModel);
      if (!resolvedAuth) {
        return {
          ok: false,
          error:
            "No AI provider configured. Open Prism Settings to configure an AI model or local provider.",
        };
      }
      const { profile, apiKey, isLocalEndpoint } = resolvedAuth;

      if (!params.baseItemKey || !params.targetItemKey) {
        return {
          ok: false,
          error: "Select or @mention two papers to run Paper-to-Paper Diff (/diff).",
        };
      }
      if (params.baseItemKey === params.targetItemKey) {
        return {
          ok: false,
          error: "Base Paper (A) and Target Paper (B) must be two different papers.",
        };
      }

      let baseItem = this.resolveZoteroItem(params.baseItemKey, params.baseLibraryID);
      let targetItem = this.resolveZoteroItem(params.targetItemKey, params.targetLibraryID);
      if (!baseItem || !targetItem) {
        return {
          ok: false,
          error: "Could not locate one or both Zotero papers for Paper Diff.",
        };
      }
      if (params.autoOrderByYear) {
        const ordered = resolvePaperDiffOrder(
          {
            itemKey: baseItem.key,
            libraryID: baseItem.libraryID,
            year: extractYearString(baseItem),
            item: baseItem,
          },
          {
            itemKey: targetItem.key,
            libraryID: targetItem.libraryID,
            year: extractYearString(targetItem),
            item: targetItem,
          },
        );
        baseItem = ordered.base.item;
        targetItem = ordered.target.item;
      }

      // ── FR-38.3 Fail-Closed Privacy Guardrail over BOTH Paper A & Paper B ───────────────
      const [basePrivacy, targetPrivacy] = await Promise.all([
        evaluatePrivacyForZoteroTargets({
          profile,
          items: [baseItem],
          itemKeys: [baseItem.key],
          libraryID: baseItem.libraryID,
        }),
        evaluatePrivacyForZoteroTargets({
          profile,
          items: [targetItem],
          itemKeys: [targetItem.key],
          libraryID: targetItem.libraryID,
        }),
      ]);

      const blockedDecisions = [basePrivacy, targetPrivacy].filter((r) => !r.decision.allowed);
      if (blockedDecisions.length > 0) {
        const summaries = providerStore.listSummaries();
        const localProviders = summaries
          .filter((s) => !s.capabilities.isEmbeddingModel && isLocalEndpointUrl(s.baseUrl))
          .map((s) => ({ id: s.id, name: s.name, model: s.model }));
        const fallbackLocals =
          localProviders.length > 0
            ? localProviders
            : blockedDecisions[0]!.localProviders;

        const seenBlocked = new Set<string>();
        const blockedItems: Array<{ itemKey: string; title: string; reasons: string[] }> = [];
        for (const res of blockedDecisions) {
          for (const m of res.decision.matches) {
            if (seenBlocked.has(m.itemKey)) continue;
            seenBlocked.add(m.itemKey);
            blockedItems.push({
              itemKey: m.itemKey,
              title: m.title,
              reasons: [
                ...m.matchedTags,
                ...(m.matchedCollectionNames ?? m.matchedCollectionKeys),
                ...(m.reason ? [m.reason] : []),
              ],
            });
          }
        }
        if (blockedItems.length === 0) {
          for (const it of [baseItem, targetItem]) {
            if (!seenBlocked.has(it.key)) {
              blockedItems.push({
                itemKey: it.key,
                title: String(it.getField?.("title") ?? it.key),
                reasons: ["Protected by Local-Only Privacy Guardrail"],
              });
            }
          }
        }

        return {
          ok: false,
          error:
            "Blocked by Local-Only Privacy Guardrail (one or both papers are protected). Switch to a local provider (e.g., Ollama) to diff offline.",
          privacyBlocked: {
            providerName: profile.name,
            model: profile.model,
            blockedItems,
            localProviders: fallbackLocals,
          },
        };
      }

      const privacyLocalOnly =
        isLocalEndpoint ||
        basePrivacy.decision.matches.length > 0 ||
        targetPrivacy.decision.matches.length > 0;

      // ── Extract BOTH PDFs in parallel ────────────────────────────────────────────────────
      const baseTitleHint = String(baseItem.getField?.("title") ?? "").slice(0, 42);
      const targetTitleHint = String(targetItem.getField?.("title") ?? "").slice(0, 42);
      onProgress?.("extracting", `${baseTitleHint} ↔ ${targetTitleHint}`);

      const [basePaper, targetPaper] = await Promise.all([
        this.extractSinglePaper(win, baseItem, ctrl.signal),
        this.extractSinglePaper(win, targetItem, ctrl.signal),
      ]);

      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }

      // ── Compute Technical Delta via LLM ──────────────────────────────────────────────────
      onProgress?.("diffing", `${basePaper.ref.shortLabel} → ${targetPaper.ref.shortLabel}`);

      const messages = buildPaperDiffMessages({
        basePaper,
        targetPaper,
        focusHint: params.focusHint,
        responseLanguageInstruction: this.getResponseLanguageInstruction(),
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        reasoningEffort: "medium",
        enableNativeTools: false,
        enablePromptCaching: true,
        maxTransientRetries: 2,
        signal: ctrl.signal,
        runtime,
        callbacks: {},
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

      // ── Ground Every [A · p. N] and [B · p. M] Verbatim Against Both PDFs ────────────────
      onProgress?.("verifying", "Verifying [A · p. N] and [B · p. M] citations against both PDFs…");

      const modelLabel = `${profile.name} · ${profile.model}`;
      const { payload, citations } = parseAndGroundPaperDiffResponse({
        id: `diff-${createUuid().slice(0, 12)}`,
        rawText: llmRes.text,
        basePaper,
        targetPaper,
        focusHint: params.focusHint,
        model: modelLabel,
        privacyLocalOnly,
      });

      const markdownSummary = exportPaperDiffToMarkdown(payload);

      return {
        ok: true,
        payload,
        markdownSummary,
        citations,
        modelLabel,
        usage: llmRes.usage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`PaperDiff run error: ${msg}`);
      return { ok: false, error: msg };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }
}

export const paperDiffManager = new PaperDiffManager();
