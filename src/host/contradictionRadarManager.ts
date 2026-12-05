/**
 * Host Manager for Cross-Paper Contradiction & Consensus Radar
 * (Epic 19: FR-19.1, FR-19.2, FR-19.3).
 *
 * - Resolves 2–30 papers from explicit selections, `@` mentions, Extraction Matrix rows,
 *   or an entire Zotero collection (including nested subcollections)
 * - Enforces Fail-Closed Privacy Guardrail (`NFR-4`) before extracting or sending text to cloud LLMs
 * - Extracts PDF page bundles with bounded concurrency (max 3) and cooperative yielding
 * - Runs grounded structured synthesis + strict verbatim citation verification against real PDF text
 * - Generates one-click Related Work / Discussion manuscript paragraphs with inline `[N]` citations
 * - Exports full reports to Markdown (`.md`), citation-aware Word (`.docx`), or Zotero Notes
 */

import {
  buildContradictionDraftPrompts,
  buildContradictionRadarPrompts,
  exportContradictionRadarToMarkdown,
  MAX_CONTRADICTION_PAPERS,
  MIN_CONTRADICTION_PAPERS,
  parseAndGroundContradictionRadarResponse,
  type ContradictionPaperEvidenceInput,
} from "../core/contradictionRadar";
import { exportLiteratureReviewToDocx } from "../core/extraction";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { resolveProviderForTask, materializeProfileWithModel } from "../core/providers/routing";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import type {
  CitationAnchor,
  ContradictionDraftKind,
  ContradictionRadarDraft,
  ContradictionRadarExportFormat,
  ContradictionRadarMatrixHint,
  ContradictionRadarPaperMeta,
  ContradictionRadarReport,
  PrivacyMatchDetail,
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
import { detectReadingContext } from "./contextDetector";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError, promptSaveFileCrossVersion } from "./zoteroDbHelpers";

const MAX_CONCURRENT_EXTRACTIONS = 3;

function isInternalPrismItem(item: Zotero.Item | null | undefined): boolean {
  if (!item) return true;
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

function sanitizeFileSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "prism-contradiction-radar";
}

function collectCollectionRegularItems(
  libraryID: number,
  collectionKey: string,
  maxItems: number,
): { items: Zotero.Item[]; collectionName: string } {
  if (typeof Zotero === "undefined") {
    return { items: [], collectionName: collectionKey };
  }
  const rootCol = Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey);
  if (!rootCol || typeof rootCol !== "object") {
    return { items: [], collectionName: collectionKey };
  }

  const out: Zotero.Item[] = [];
  const seenKeys = new Set<string>();
  const visitedColIds = new Set<number>();

  const walk = (col: Zotero.Collection) => {
    if (!col || col.deleted || visitedColIds.has(col.id) || out.length >= maxItems) return;
    visitedColIds.add(col.id);
    try {
      const children = col.getChildItems?.(false) ?? [];
      for (const it of children) {
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalPrismItem(it)) continue;
        if (!it.key || seenKeys.has(it.key)) continue;
        seenKeys.add(it.key);
        out.push(it);
        if (out.length >= maxItems) return;
      }
      const subCols = (
        col as Zotero.Collection & { getChildCollections?: (asIDs?: boolean) => Zotero.Collection[] }
      ).getChildCollections?.(false);
      if (Array.isArray(subCols)) {
        for (const sub of subCols) {
          if (sub && typeof sub === "object") walk(sub);
          if (out.length >= maxItems) return;
        }
      }
    } catch {
      // Ignore collection traversal errors
    }
  };

  walk(rootCol);
  return { items: out, collectionName: rootCol.name || collectionKey };
}

function resolveRegularItemsByKeys(
  libraryID: number,
  itemKeys: string[],
  maxItems: number,
): Zotero.Item[] {
  if (typeof Zotero === "undefined") return [];
  const out: Zotero.Item[] = [];
  const seen = new Set<string>();
  for (const key of itemKeys) {
    if (!key || seen.has(key)) continue;
    const raw = Zotero.Items.getByLibraryAndKey(libraryID, key);
    if (!raw || raw.deleted) continue;
    const reg =
      raw.isRegularItem?.()
        ? raw
        : raw.parentItem?.isRegularItem?.()
          ? raw.parentItem
          : null;
    if (!reg || reg.deleted || isInternalPrismItem(reg) || seen.has(reg.key)) continue;
    seen.add(reg.key);
    out.push(reg);
    if (out.length >= maxItems) break;
  }
  return out;
}

export interface ContradictionRadarRunResult {
  ok: boolean;
  report?: ContradictionRadarReport;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: {
    providerId: string;
    providerName: string;
    model: string;
    reason: "protected_item" | "protected_collection" | "metadata_ambiguous";
    matches: PrivacyMatchDetail[];
    localProviders: Array<{ id: string; name: string; model: string }>;
  };
}

class ContradictionRadarManager {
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
        // Ignore
      }
    }
    this.activeControllers.clear();
  }

  private async resolveChatProfile(options?: {
    overrideProviderId?: string;
    overrideModel?: string;
  }): Promise<{ profile: ProviderProfile; apiKey: string } | null> {
    let profile: ProviderProfile | null = null;
    if (options?.overrideProviderId) {
      const base = providerStore.getProfile(options.overrideProviderId);
      if (base) {
        profile = options.overrideModel
          ? materializeProfileWithModel(base, options.overrideModel)
          : base;
      }
    }
    if (!profile) {
      const summaries = providerStore.listSummaries();
      const routing = providerStore.getTaskRouting();
      const activeId = providerStore.getActiveProviderId();
      const resolved = resolveProviderForTask("chat", summaries, activeId, routing);
      if (resolved.profile) {
        const base = providerStore.getProfile(resolved.profile.id);
        if (base) {
          profile = materializeProfileWithModel(base, resolved.profile.model);
        }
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
    return { profile, apiKey };
  }

  private resolveTargetPapers(
    win: Window,
    params: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
    },
  ): { items: Zotero.Item[]; libraryID: number; scopeLabel: string } {
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const libraryID =
      params.libraryID ??
      ctx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

    // 1. Explicit itemKeys (multi-select, @mentions, or Extraction Matrix rows)
    if (params.itemKeys && params.itemKeys.length > 0) {
      const items = resolveRegularItemsByKeys(libraryID, params.itemKeys, MAX_CONTRADICTION_PAPERS);
      return {
        items,
        libraryID,
        scopeLabel: params.sourceLabel?.trim() || `${items.length} selected papers`,
      };
    }

    // 2. Explicit collectionKey (from @collection mention, collection right-click, or active collection)
    const targetColKey = params.collectionKey || ctx.collectionKey || undefined;
    if (params.collectionKey && targetColKey) {
      const { items, collectionName } = collectCollectionRegularItems(
        libraryID,
        targetColKey,
        MAX_CONTRADICTION_PAPERS,
      );
      return {
        items,
        libraryID,
        scopeLabel: `Collection: ${collectionName}`,
      };
    }

    // 3. Currently selected items in Zotero Library pane
    try {
      const zPane = (win as unknown as { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
        .ZoteroPane;
      const rawSel = zPane?.getSelectedItems?.() ?? [];
      const selectedKeys: string[] = [];
      for (const raw of rawSel) {
        if (!raw || raw.deleted) continue;
        const reg =
          raw.isRegularItem?.()
            ? raw
            : raw.parentItem?.isRegularItem?.()
              ? raw.parentItem
              : null;
        if (reg?.key && !selectedKeys.includes(reg.key)) {
          selectedKeys.push(reg.key);
          if (selectedKeys.length >= MAX_CONTRADICTION_PAPERS) break;
        }
      }
      if (selectedKeys.length >= MIN_CONTRADICTION_PAPERS) {
        const items = resolveRegularItemsByKeys(libraryID, selectedKeys, MAX_CONTRADICTION_PAPERS);
        return {
          items,
          libraryID,
          scopeLabel: `${items.length} selected papers`,
        };
      }
    } catch {
      // Fall through to active collection
    }

    // 4. Fallback to active collection in Zotero
    if (targetColKey) {
      const { items, collectionName } = collectCollectionRegularItems(
        libraryID,
        targetColKey,
        MAX_CONTRADICTION_PAPERS,
      );
      return {
        items,
        libraryID,
        scopeLabel: `Collection: ${collectionName}`,
      };
    }

    return { items: [], libraryID, scopeLabel: "" };
  }

  /**
   * Executes a full Cross-Paper Contradiction & Consensus Radar synthesis across 2–30 papers.
   */
  public async runRadarAnalysis(
    win: Window,
    params: {
      requestId: string;
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusQuery?: string;
      sourceLabel?: string;
      matrixHints?: ContradictionRadarMatrixHint[];
      overrideProviderId?: string;
      overrideModel?: string;
      runtime?: ProviderRuntime;
      onProgress?: (
        phase: "resolving" | "extracting" | "synthesizing" | "grounding" | "done",
        completed: number,
        total: number,
        detail?: string,
      ) => void;
    },
  ): Promise<ContradictionRadarRunResult> {
    const AbortCtor =
      params.runtime?.AbortController ??
      (win as Window & { AbortController?: typeof AbortController })?.AbortController ??
      globalThis.AbortController;
    const controller = new AbortCtor();
    this.activeControllers.set(params.requestId, controller);
    const { signal } = controller;

    try {
      params.onProgress?.("resolving", 0, 1);
      const { items, libraryID, scopeLabel } = this.resolveTargetPapers(win, params);
      if (items.length < MIN_CONTRADICTION_PAPERS) {
        return {
          ok: false,
          error: `Select at least ${MIN_CONTRADICTION_PAPERS} papers (via @mentions, Library multi-select, a Zotero collection, or Extraction Matrix) to run Contradiction & Consensus Radar.`,
        };
      }

      const resolvedProvider = await this.resolveChatProfile({
        overrideProviderId: params.overrideProviderId,
        overrideModel: params.overrideModel,
      });
      if (!resolvedProvider) {
        return {
          ok: false,
          error: "No AI provider configured. Open Prism Settings to configure a cloud or local model.",
        };
      }
      const { profile, apiKey } = resolvedProvider;

      // Enforce Fail-Closed Privacy Guardrail (NFR-4) across ALL target papers BEFORE extraction/upload
      const privacyRes = await evaluatePrivacyForZoteroTargets({
        profile,
        items,
        touchedCollectionKeys: params.collectionKey ? [params.collectionKey] : undefined,
        libraryID,
      });
      if (!privacyRes.decision.allowed) {
        return {
          ok: false,
          error:
            privacyRes.decision.reason === "metadata_ambiguous"
              ? "Blocked by Privacy Guardrail: item metadata could not be verified for cloud analysis."
              : "Blocked by Privacy Guardrail: one or more selected papers are protected as Local-Only.",
          privacyBlocked: {
            providerId: profile.id,
            providerName: profile.name,
            model: profile.model,
            reason: privacyRes.decision.reason ?? "protected_item",
            matches: privacyRes.decision.matches,
            localProviders: privacyRes.localProviders,
          },
        };
      }

      // Extract PDF text bundles with bounded concurrency (max 3) so Zotero stays responsive
      const matrixByKey = new Map<string, ContradictionRadarMatrixHint["cells"]>();
      for (const h of params.matrixHints ?? []) {
        if (h.itemKey && h.cells?.length) {
          matrixByKey.set(h.itemKey, h.cells);
        }
      }

      const evidences: ContradictionPaperEvidenceInput[] = new Array(items.length);
      let completedExtract = 0;
      let cursor = 0;
      const perPaperMaxPages = items.length <= 6 ? 18 : items.length <= 15 ? 12 : 8;

      const worker = async () => {
        while (cursor < items.length) {
          if (signal.aborted) throw new Error("Aborted");
          const idx = cursor;
          cursor += 1;
          const paper = items[idx]!;
          const title = String(paper.getField?.("title") ?? "Untitled paper").trim() || "Untitled paper";
          const abstractText = String(paper.getField?.("abstractNote") ?? "").trim() || undefined;
          const rawDate = String(paper.getField?.("year") || paper.getField?.("date") || "").trim();
          const year = rawDate.match(/\b(18|19|20)\d{2}\b/)?.[0];
          const doi = String(paper.getField?.("DOI") ?? "").trim() || undefined;
          const authorsYear = formatAuthorYear(paper) || title.slice(0, 32);

          params.onProgress?.("extracting", completedExtract, items.length, title);

          let pages: Array<{ pageNumber: number; text: string }> = [];
          let attachmentKey: string | undefined;
          let hasFullText = false;
          try {
            const bundle = await extractPaperBundle(win, paper, undefined, undefined, {
              skipPdf2Md: true,
              maxPages: perPaperMaxPages,
              signal,
            });
            attachmentKey = bundle.attachmentKey ?? undefined;
            if (bundle.extractionSource !== "metadata" && bundle.pages.length > 0) {
              pages = bundle.pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
              hasFullText = true;
            }
          } catch (extractErr) {
            if (signal.aborted) throw new Error("Aborted", { cause: extractErr });
            logger.debug(
              `Contradiction Radar PDF extraction fell back to abstract for ${paper.key}: ${formatZoteroError(extractErr)}`,
            );
          }

          const meta: ContradictionRadarPaperMeta = {
            itemKey: paper.key,
            libraryID: paper.libraryID,
            attachmentKey,
            title,
            authorsYear,
            year,
            doi,
            hasFullText,
          };
          evidences[idx] = {
            meta,
            abstractText,
            pages,
            matrixHints: matrixByKey.get(paper.key),
          };
          completedExtract += 1;
          params.onProgress?.("extracting", completedExtract, items.length, title);
        }
      };

      const workerCount = Math.min(MAX_CONCURRENT_EXTRACTIONS, items.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (signal.aborted) {
        return { ok: false, aborted: true };
      }

      // Build grounded prompt honoring user's configured response language
      params.onProgress?.("synthesizing", items.length, items.length + 1);
      const persona = parseResearchPersonaPref(getPref<string>("researchPersona", ""));
      const targetLang = resolveTargetResponseLanguage(persona);
      const prompts = buildContradictionRadarPrompts({
        papers: evidences,
        scopeLabel,
        focusQuery: params.focusQuery,
        responseLanguage: targetLang.promptLanguageName ?? undefined,
      });

      const modelLabel = `${profile.name} · ${profile.model}`;

      const invokeModel = async (extraReminder?: string) => {
        const messages = extraReminder
          ? [
              { role: "system" as const, parts: [{ type: "text" as const, text: prompts.systemPrompt, cacheControl: true }] },
              { role: "user" as const, parts: [{ type: "text" as const, text: `${prompts.userPrompt}\n\n${extraReminder}` }] },
            ]
          : [
              { role: "system" as const, parts: [{ type: "text" as const, text: prompts.systemPrompt, cacheControl: true }] },
              { role: "user" as const, parts: [{ type: "text" as const, text: prompts.userPrompt }] },
            ];
        return streamChatCompletion({
          profile,
          apiKey,
          messages,
          enableNativeTools: false,
          enablePromptCaching: true,
          maxTransientRetries: 2,
          signal,
          runtime: params.runtime,
        });
      };

      let llmRes = await invokeModel();
      if (llmRes.aborted || signal.aborted) {
        return { ok: false, aborted: true };
      }
      if (llmRes.usage) {
        void usageLedgerManager
          .recordUsage({ profile, usage: llmRes.usage, kind: "chat" })
          .catch(() => {});
      }

      params.onProgress?.("grounding", items.length, items.length + 1);
      let grounded = parseAndGroundContradictionRadarResponse({
        rawText: llmRes.text,
        evidences,
        scopeLabel,
        focusQuery: params.focusQuery,
        modelLabel,
        libraryID,
        reportId: `radar-${params.requestId.slice(0, 12)}`,
      });

      // Single resilient retry if model returned malformed JSON or all claims failed verbatim grounding
      if (!grounded && !signal.aborted) {
        llmRes = await invokeModel(
          "IMPORTANT: Your previous output did not parse as valid JSON with verbatim quotes from the provided excerpts. Output ONLY raw JSON matching the exact schema, copying every `quote` verbatim word-for-word from the `[Page N]` or `[Abstract]` blocks above.",
        );
        if (llmRes.aborted || signal.aborted) {
          return { ok: false, aborted: true };
        }
        if (llmRes.usage) {
          void usageLedgerManager
            .recordUsage({ profile, usage: llmRes.usage, kind: "chat" })
            .catch(() => {});
        }
        grounded = parseAndGroundContradictionRadarResponse({
          rawText: llmRes.text,
          evidences,
          scopeLabel,
          focusQuery: params.focusQuery,
          modelLabel,
          libraryID,
          reportId: `radar-${params.requestId.slice(0, 12)}`,
        });
      }

      if (!grounded) {
        return {
          ok: false,
          error:
            "Model returned an unexpected format or no verbatim-grounded themes could be verified. Try rerunning with a stronger model or fewer papers.",
        };
      }

      params.onProgress?.("done", items.length + 1, items.length + 1);
      return {
        ok: true,
        report: grounded.report,
        markdownSummary: grounded.markdownSummary,
        citations: grounded.allCitations,
        modelLabel,
        usage: llmRes.usage,
      };
    } catch (err) {
      if (signal.aborted || String(err).toLowerCase().includes("abort")) {
        return { ok: false, aborted: true };
      }
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      if (this.activeControllers.get(params.requestId) === controller) {
        this.activeControllers.delete(params.requestId);
      }
    }
  }

  /**
   * Generates a publication-ready Related Work or Discussion paragraph grounded strictly in the
   * verified `ContradictionRadarReport` citations (`FR-19.3`).
   */
  public async generateManuscriptDraft(
    win: Window,
    params: {
      requestId: string;
      report: ContradictionRadarReport;
      kind: ContradictionDraftKind;
      overrideProviderId?: string;
      overrideModel?: string;
      runtime?: ProviderRuntime;
    },
  ): Promise<{ ok: boolean; draft?: ContradictionRadarDraft; error?: string }> {
    const AbortCtor =
      params.runtime?.AbortController ??
      (win as Window & { AbortController?: typeof AbortController })?.AbortController ??
      globalThis.AbortController;
    const controller = new AbortCtor();
    this.activeControllers.set(params.requestId, controller);

    try {
      const resolvedProvider = await this.resolveChatProfile({
        overrideProviderId: params.overrideProviderId,
        overrideModel: params.overrideModel,
      });
      if (!resolvedProvider) {
        return { ok: false, error: "No AI provider configured." };
      }
      const { profile, apiKey } = resolvedProvider;

      // Enforce Fail-Closed Privacy Guardrail before sending report passages to cloud LLM
      const privacyRes = await evaluatePrivacyForZoteroTargets({
        profile,
        itemKeys: params.report.papers.map((p) => p.itemKey),
        libraryID: params.report.libraryID,
      });
      if (!privacyRes.decision.allowed) {
        return {
          ok: false,
          error:
            "Blocked by Privacy Guardrail: one or more papers in this report are protected as Local-Only. Switch to a local provider to draft manuscript prose.",
        };
      }

      const persona = parseResearchPersonaPref(getPref<string>("researchPersona", ""));
      const targetLang = resolveTargetResponseLanguage(persona);
      const { systemPrompt, userPrompt, citationCatalog } = buildContradictionDraftPrompts({
        report: params.report,
        kind: params.kind,
        responseLanguage: targetLang.promptLanguageName ?? undefined,
      });

      const res = await streamChatCompletion({
        profile,
        apiKey,
        messages: [
          { role: "system", parts: [{ type: "text", text: systemPrompt, cacheControl: true }] },
          { role: "user", parts: [{ type: "text", text: userPrompt }] },
        ],
        enableNativeTools: false,
        enablePromptCaching: true,
        maxTransientRetries: 2,
        signal: controller.signal,
        runtime: params.runtime,
      });

      if (res.aborted || controller.signal.aborted) {
        return { ok: false, error: "Cancelled." };
      }
      if (res.usage) {
        void usageLedgerManager
          .recordUsage({ profile, usage: res.usage, kind: "chat" })
          .catch(() => {});
      }

      const cleanedMarkdown = res.text.trim();
      if (!cleanedMarkdown) {
        return { ok: false, error: "Model returned an empty draft." };
      }

      return {
        ok: true,
        draft: {
          kind: params.kind,
          markdown: cleanedMarkdown,
          citations: citationCatalog,
          generatedAt: Date.now(),
          modelLabel: `${profile.name} · ${profile.model}`,
        },
      };
    } catch (err) {
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      if (this.activeControllers.get(params.requestId) === controller) {
        this.activeControllers.delete(params.requestId);
      }
    }
  }

  /**
   * Exports a full Contradiction & Consensus Radar report as Markdown (`.md`), citation-aware Word
   * (`.docx`), or a rich Zotero Note (`FR-19.3`).
   */
  public async exportReport(
    win: Window,
    report: ContradictionRadarReport,
    format: ContradictionRadarExportFormat,
  ): Promise<{ ok: boolean; format: ContradictionRadarExportFormat; cancelled?: boolean; message: string }> {
    const { markdown, citations } = exportContradictionRadarToMarkdown(report);
    const slug = sanitizeFileSlug(report.title);

    if (format === "markdown") {
      const res = await promptSaveFileCrossVersion(win, {
        title: "Export Contradiction & Consensus Radar (Markdown)",
        defaultFileName: `${slug}.md`,
        defaultExtension: "md",
        filterLabel: "Markdown (*.md)",
        filterPattern: "*.md",
        data: markdown,
      });
      return { ...res, format };
    }

    if (format === "docx") {
      const docxBytes = exportLiteratureReviewToDocx(markdown, {
        title: report.title,
        citations,
      });
      const res = await promptSaveFileCrossVersion(win, {
        title: "Export Contradiction & Consensus Radar (Word .docx)",
        defaultFileName: `${slug}.docx`,
        defaultExtension: "docx",
        filterLabel: "Word Document (*.docx)",
        filterPattern: "*.docx",
        data: docxBytes,
      });
      return { ...res, format };
    }

    // Zotero Note
    const noteRes = await libraryMutationManager.saveReplyAsZoteroNote({
      title: report.title,
      markdown,
      standalone: true,
      citations,
      tags: ["Prism", "Contradiction Radar"],
      libraryID: report.libraryID,
    });
    return {
      ok: noteRes.ok,
      format,
      message: noteRes.message,
    };
  }
}

export const contradictionRadarManager = new ContradictionRadarManager();
