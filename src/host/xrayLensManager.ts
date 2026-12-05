/**
 * Host Manager for Epic 24 — Interactive Equation & Figure "X-Ray" Lens
 * (`FR-24.1`, `FR-24.2`, `FR-24.3`, `FR-24.4`).
 *
 * - Automatically routes cropped image analysis to the configured `vision` Task Routing slot
 *   (or multimodal active model), falling back cleanly to text-only equation parsing when `/xray`
 *   is invoked on selected text without a Vision model (`FR-24.3`).
 * - Enforces fail-closed Local-Only Privacy Guardrails (`FR-24.4`) BEFORE reading PDF pages or
 *   transmitting crops to any non-loopback provider, prioritizing local Vision models (e.g., Ollama
 *   `qwen2.5vl` / `llama3.2-vision`) for one-click retry.
 * - Extracts page-indexed PDF text across preceding pages, runs structured JSON X-Ray analysis
 *   with AbortController support, and validates every symbol/callout anchor against real PDF pages
 *   using Prism's 4-pass highlight matcher (`FR-24.1`).
 */

import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import {
  isLocalEndpointUrl,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { materializeProfileWithModel, resolveProviderForTask } from "../core/providers/routing";
import type {
  CitationAnchor,
  ProviderProfile,
  TokenUsage,
  XRayAnalysisPayload,
  XRayPrivacyBlocked,
  XRayProgressPhase,
  XRayRunRequest,
} from "../core/types";
import {
  buildXRayAnalysisMessages,
  exportXRayPayloadToMarkdown,
  extractPriorContextForXRay,
  parseAndGroundXRayResponse,
  type XRayPageTextInput,
} from "../core/xrayLens";
import { getPref } from "../utils/prefs";
import { detectReadingContext } from "./contextDetector";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError } from "./zoteroDbHelpers";

export interface XRayRunResult {
  ok: boolean;
  payload?: XRayAnalysisPayload;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: XRayPrivacyBlocked;
}

class XRayLensManager {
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

  private resolveXRayProfile(request: XRayRunRequest): {
    profile: ProviderProfile;
    apiKey: string;
    supportsVision: boolean;
  } | null {
    const hasImage = Boolean(request.image?.dataBase64);
    let profile: ProviderProfile | null = null;
    let supportsVision = false;

    const computeSupportsVision = (p: ProviderProfile): boolean => {
      const apiStyle = resolveApiStyle(p.category, p.apiStyle);
      const caps = resolveModelCapabilities(
        p.category,
        apiStyle,
        p.model,
        p.reasoningEffortsOverride,
        p.baseUrl,
        p.capabilitiesOverride,
      );
      return Boolean(caps.supportsVision);
    };

    if (request.overrideProviderId) {
      const base = providerStore.getProfile(request.overrideProviderId);
      if (base) {
        profile = request.overrideModel
          ? materializeProfileWithModel(base, request.overrideModel)
          : base;
        supportsVision = computeSupportsVision(profile);
      }
    }

    if (!profile) {
      const summaries = providerStore.listSummaries();
      const routing = providerStore.getTaskRouting();
      const activeId = providerStore.getActiveProviderId();
      const desiredRole = hasImage ? "vision" : "chat";
      const resolved = resolveProviderForTask(desiredRole, summaries, activeId, routing);
      if (resolved.profile) {
        const base = providerStore.getProfile(resolved.profile.id);
        if (base) {
          profile = materializeProfileWithModel(base, resolved.profile.model);
          supportsVision = Boolean(resolved.profile.capabilities.supportsVision);
        }
      }
    }

    if (!profile) {
      const activeId = providerStore.getActiveProviderId();
      if (activeId) {
        profile = providerStore.getProfile(activeId);
        if (profile) supportsVision = computeSupportsVision(profile);
      }
    }

    if (!profile) return null;

    const apiKey = providerStore.resolveApiKey(profile.id) ?? "";
    if (profile.apiKeyRequired !== false && !apiKey.trim()) {
      throw new Error(
        `API key is not configured for ${profile.name}. Open Prism Settings to add a key or select a local model.`,
      );
    }

    return { profile, apiKey, supportsVision };
  }

  private resolveTargetZoteroItem(
    win: Window,
    request: XRayRunRequest,
  ): {
    item: Zotero.Item | null;
    itemKey?: string;
    attachmentKey?: string;
    paperTitle?: string;
    authorYear?: string;
    libraryID: number;
    sourcePageNumber?: number;
  } {
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const libraryID =
      request.libraryID ??
      ctx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

    const cropPageNum =
      typeof request.image?.pdfCropRef?.pageIndex === "number"
        ? request.image.pdfCropRef.pageIndex + 1
        : undefined;
    const sourcePageNumber =
      request.sourcePageNumber ?? cropPageNum ?? ctx.currentPage ?? undefined;

    if (typeof Zotero === "undefined") {
      return {
        item: null,
        itemKey: request.itemKey ?? ctx.itemKey ?? undefined,
        attachmentKey: request.image?.pdfCropRef?.attachmentKey ?? ctx.attachmentKey ?? undefined,
        paperTitle: ctx.title ?? undefined,
        libraryID,
        sourcePageNumber,
      };
    }

    let item: Zotero.Item | null = null;
    const candidateKeys = [
      request.itemKey,
      ctx.itemKey,
      request.image?.pdfCropRef?.attachmentKey,
      ctx.attachmentKey,
    ].filter((k): k is string => typeof k === "string" && k.trim().length > 0);

    for (const key of candidateKeys) {
      const raw = Zotero.Items.getByLibraryAndKey(libraryID, key);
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

    const attachmentKey =
      request.image?.pdfCropRef?.attachmentKey ?? ctx.attachmentKey ?? undefined;
    const paperTitle =
      (item ? String(item.getField?.("title") ?? "").trim() : "") || ctx.title || undefined;
    const authorYear = item ? formatAuthorYear(item) : undefined;

    return {
      item,
      itemKey: item?.key ?? request.itemKey ?? ctx.itemKey ?? undefined,
      attachmentKey,
      paperTitle,
      authorYear,
      libraryID,
      sourcePageNumber,
    };
  }

  public async runXRayAnalysis(params: {
    win: Window;
    request: XRayRunRequest;
    runtime: ProviderRuntime;
    onProgress?: (phase: XRayProgressPhase, detail?: string) => void;
  }): Promise<XRayRunResult> {
    const { win, request, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(request.requestId, ctrl);

    try {
      const resolvedAuth = this.resolveXRayProfile(request);
      if (!resolvedAuth) {
        return {
          ok: false,
          error:
            "No AI provider configured. Open Prism Settings to configure a Vision or Chat model.",
        };
      }
      const { profile, apiKey, supportsVision } = resolvedAuth;
      const hasImage = Boolean(request.image?.dataBase64);
      const target = this.resolveTargetZoteroItem(win, request);

      // ── FR-24.4 Fail-Closed Privacy Guardrail BEFORE extracting PDF text or sending crop ──
      const privacyEval = await evaluatePrivacyForZoteroTargets({
        profile,
        items: target.item ? [target.item] : undefined,
        itemKeys: target.itemKey ? [target.itemKey] : undefined,
        libraryID: target.libraryID,
      });

      if (!privacyEval.decision.allowed) {
        const summaries = providerStore.listSummaries();
        const localCandidates = summaries
          .filter((s) => !s.capabilities.isEmbeddingModel && isLocalEndpointUrl(s.baseUrl))
          .map((s) => ({
            id: s.id,
            name: s.name,
            model: s.model,
            supportsVision: Boolean(s.capabilities.supportsVision),
          }))
          .sort((a, b) => Number(b.supportsVision) - Number(a.supportsVision));

        const fallbackLocals =
          localCandidates.length > 0
            ? localCandidates
            : privacyEval.localProviders.map((lp) => ({ ...lp, supportsVision: false }));

        return {
          ok: false,
          error:
            privacyEval.decision.reason === "metadata_ambiguous"
              ? "Privacy Guardrail could not verify item protection metadata (fail-closed)."
              : "Blocked by Local-Only Privacy Guardrail. Switch to a local provider (e.g., Ollama vision) to X-Ray this protected paper.",
          privacyBlocked: {
            providerId: profile.id,
            providerName: profile.name,
            model: profile.model,
            reason: privacyEval.decision.reason ?? "protected_item",
            matches: privacyEval.decision.matches,
            localProviders: fallbackLocals,
          },
        };
      }

      // ── FR-24.3 Vision Model Routing & Graceful Text-Only Fallback ────────────────────────
      const useVisionMode = hasImage && supportsVision;
      if (hasImage && !supportsVision && !request.selectedText?.trim() && !target.item) {
        return {
          ok: false,
          error: `Selected model (${profile.model}) does not support image Vision input. Assign a Vision-capable model under Settings → Task Routing, or highlight equation text and run /xray.`,
        };
      }

      // ── Phase 1: Extract page-indexed PDF text for symbol grounding ───────────────────────
      let pages: XRayPageTextInput[] = [];
      let paperTitle = target.paperTitle;
      let authorYear = target.authorYear;
      let attachmentKey = target.attachmentKey;

      if (target.item) {
        onProgress?.("extracting", target.paperTitle);
        try {
          const bundle = await extractPaperBundle(
            win,
            target.item,
            target.sourcePageNumber ?? null,
            undefined,
            {
              maxPages: 60,
              signal: ctrl.signal,
            },
          );
          if (ctrl.signal.aborted) {
            return { ok: false, aborted: true };
          }
          pages = bundle.pages;
          if (!paperTitle && bundle.paperTitle) paperTitle = bundle.paperTitle;
          if (!authorYear && bundle.authorYear) authorYear = bundle.authorYear;
          if (!attachmentKey && bundle.attachmentKey) attachmentKey = bundle.attachmentKey;
        } catch (err) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          logger.debug(`X-Ray PDF text extraction skipped: ${String(err)}`);
        }
      }

      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }

      // ── Phase 2: Locate preceding-page symbol & figure definitions ────────────────────────
      onProgress?.(
        "locating",
        pages.length > 0 ? `${pages.length} pages indexed` : undefined,
      );
      const { contextText } = extractPriorContextForXRay(pages, {
        sourcePageNumber: target.sourcePageNumber,
        selectedText: request.selectedText,
        userPrompt: request.userPrompt,
      });

      const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
      const targetLang = resolveTargetResponseLanguage(persona);
      const responseLanguageInstruction =
        !targetLang.isAuto && targetLang.promptLanguageName
          ? `Write explanations in ${targetLang.promptLanguageName}.`
          : undefined;

      const messages = buildXRayAnalysisMessages({
        kindHint: request.kindHint ?? "auto",
        image:
          useVisionMode && request.image
            ? { mimeType: request.image.mimeType, dataBase64: request.image.dataBase64 }
            : undefined,
        selectedText: request.selectedText,
        userPrompt: request.userPrompt,
        sourcePageNumber: target.sourcePageNumber,
        paperTitle,
        authorYear,
        priorContextText: contextText,
        responseLanguageInstruction,
      });

      // ── Phase 3: Run structured X-Ray analysis on Vision (or Text-Fallback) model ─────────
      onProgress?.(
        "analyzing",
        `${profile.name} · ${profile.model}${useVisionMode ? "" : " (text fallback)"}`,
      );

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        signal: ctrl.signal,
        reasoningEffort: "low",
        enableNativeTools: false,
        enablePromptCaching: false,
        maxTransientRetries: 2,
        runtime,
      });

      if (llmRes.aborted || ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }

      const rawOutput = llmRes.text;
      const usage: TokenUsage | undefined = llmRes.usage;

      if (usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage,
          kind: "chat",
        });
      }

      // ── Phase 4: Parse JSON & 4-pass verify every symbol/callout anchor against PDF pages ─
      onProgress?.("verifying");

      const payload = parseAndGroundXRayResponse(rawOutput, {
        pages,
        kindHint: request.kindHint ?? "auto",
        sourcePageNumber: target.sourcePageNumber,
        itemKey: target.itemKey,
        attachmentKey,
        paperTitle,
        authorYear,
        imageAssetId: request.image?.assetId,
        imageMimeType: request.image?.mimeType,
        pdfCropRef: request.image?.pdfCropRef,
        mode: useVisionMode ? "vision" : "text-fallback",
        model: profile.model,
        providerName: profile.name,
      });

      if (!payload) {
        return {
          ok: false,
          error:
            "Could not parse structured X-Ray output from the model. Try retrying or switching to a stronger Vision/Reasoning model.",
        };
      }

      const markdownSummary = exportXRayPayloadToMarkdown(payload);
      return {
        ok: true,
        payload,
        markdownSummary,
        citations: payload.verificationRefs,
        modelLabel: `${profile.name} · ${profile.model}`,
        usage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      logger.error(err, "X-Ray analysis failed");
      return {
        ok: false,
        error: formatZoteroError(err),
      };
    } finally {
      this.activeControllers.delete(request.requestId);
    }
  }
}

export const xrayLensManager = new XRayLensManager();
