/**
 * Host Orchestrator for Epic 41 — Guided Paper Skim & Auto-Highlight Roadmap
 * (`/guide-read`, `FR-41.1`, `FR-41.2`, `FR-41.3`).
 *
 * - Enforces Fail-Closed Local-Only Privacy Guardrails (`FR-41.3`) BEFORE PDF extraction or LLM calls.
 * - Extracts full PDF pages via `extractPaperBundle` + deterministic section outline.
 * - Tailors section priorities (`must_read` / `skim` / `skip`) to the user's active Research Persona
 *   and per-collection instructions (`FR-41.1`).
 * - Strictly validates all 5 color-coded key passages via Prism's 4-pass PDF highlight matcher.
 * - Delegates atomic native Zotero PDF highlighting (+ 1-click Undo) directly to
 *   `annotationManager.proposePdfAnnotations` (`FR-41.2`).
 */

import {
  buildGuidedReadMessages,
  exportGuidedReadToMarkdown,
  extractPdfSectionOutline,
  parseAndVerifyGuidedReadResponse,
  type GuidedReadPageInput,
  type GuidedReadPaperMeta,
} from "../core/guidedRead";
import {
  parseResearchPersonaPref,
  resolveActivePersonaForContext,
  resolveTargetResponseLanguage,
} from "../core/persona";
import { isLocalEndpointUrl } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import type {
  ApprovalProposal,
  CitationAnchor,
  GuidedReadPayload,
  GuidedReadPrivacyBlocked,
  GuidedReadProgressPhase,
  ProviderProfile,
  TokenUsage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref } from "../utils/prefs";
import { annotationManager, type ProposeAnnotationSpec } from "./annotationManager";
import { detectReadingContext } from "./contextDetector";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError } from "./zoteroDbHelpers";

export interface GuidedReadRunResult {
  ok: boolean;
  payload?: GuidedReadPayload;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: GuidedReadPrivacyBlocked;
}

function getSafeField(item: Zotero.Item, field: string): string {
  try {
    return String(item.getField?.(field) ?? "").trim();
  } catch {
    return "";
  }
}

function extractVenueString(item: Zotero.Item): string | undefined {
  for (const f of ["proceedingsTitle", "conferenceName", "publicationTitle", "bookTitle", "repository"]) {
    const val = getSafeField(item, f);
    if (val) return val.slice(0, 140);
  }
  return undefined;
}

function findPdfAttachmentKey(item: Zotero.Item): string | undefined {
  try {
    const attIds = item.getAttachments?.() ?? [];
    for (const id of attIds) {
      const att = Zotero.Items.get(id);
      if (!att || att.deleted) continue;
      if (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf") {
        return att.key;
      }
    }
  } catch {
    // Non-fatal
  }
  return undefined;
}

function getItemCollectionKeysAndNames(item: Zotero.Item): {
  keys: string[];
  nameByKey: Record<string, string>;
} {
  const keys: string[] = [];
  const nameByKey: Record<string, string> = {};
  try {
    const colIds = item.getCollections?.() ?? [];
    for (const id of colIds) {
      const col = Zotero.Collections.get(id);
      if (col && typeof col === "object" && col.key) {
        keys.push(col.key);
        nameByKey[col.key] = col.name || col.key;
      }
    }
  } catch {
    // Non-fatal
  }
  return { keys, nameByKey };
}

class GuidedReadManager {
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

  private resolveProfile(
    overrideProviderId?: string,
    overrideModel?: string,
  ): { profile: ProviderProfile; apiKey: string } | null {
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

    return { profile, apiKey };
  }

  private resolveTargetItem(
    win: Window,
    itemKey?: string,
    libraryID?: number,
  ): Zotero.Item | null {
    if (typeof Zotero === "undefined") return null;

    const tryKey = (k: string, prefLib?: number): Zotero.Item | null => {
      if (!k) return null;
      const libs: number[] = [];
      if (typeof prefLib === "number") libs.push(prefLib);
      const userLib = Zotero.Libraries.userLibraryID;
      if (!libs.includes(userLib)) libs.push(userLib);
      try {
        for (const g of Zotero.Groups?.getAll?.() ?? []) {
          if (!libs.includes(g.libraryID)) libs.push(g.libraryID);
        }
      } catch {
        // Ignore
      }
      for (const lid of libs) {
        try {
          const raw = Zotero.Items.getByLibraryAndKey(lid, k);
          if (!raw || raw.deleted) continue;
          if (raw.isRegularItem?.()) return raw;
          if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
            return raw.parentItem;
          }
          return raw;
        } catch {
          // Continue
        }
      }
      return null;
    };

    if (itemKey) {
      const found = tryKey(itemKey, libraryID);
      if (found) return found;
    }

    // Fallback 1: Currently active reading context (Reader tab or selected item)
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    if (ctx.itemKey) {
      const found = tryKey(ctx.itemKey, libraryID ?? ctx.libraryID);
      if (found) return found;
    }

    // Fallback 2: Selected item in Zotero Library Pane
    try {
      const zp = (win as Window & { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
        .ZoteroPane;
      const sel = zp?.getSelectedItems?.() ?? [];
      for (const raw of sel) {
        const reg = raw.isRegularItem?.() ? raw : raw.parentItem;
        if (reg && !reg.deleted && reg.isRegularItem?.()) return reg;
      }
    } catch {
      // Ignore
    }

    return null;
  }

  /**
   * Executes `/guide-read` for a single paper:
   * 1. Enforces fail-closed Privacy Guardrail (FR-41.3).
   * 2. Extracts PDF pages + deterministic section outline.
   * 3. Runs persona-tailored roadmap + 5-passage extraction via LLM.
   * 4. Strictly verifies all 5 passages & section anchors via 4-pass PDF matcher (FR-41.1).
   */
  public async runGuidedRead(params: {
    win: Window;
    requestId: string;
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (phase: GuidedReadProgressPhase, detail?: string) => void;
  }): Promise<GuidedReadRunResult> {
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
      const { profile, apiKey } = resolvedAuth;

      const item = this.resolveTargetItem(win, params.itemKey, params.libraryID);
      if (!item) {
        return {
          ok: false,
          error: "Open a paper in Zotero Reader or select/mention a paper to run Guided Paper Skim (/guide-read).",
        };
      }

      const paperTitle = getSafeField(item, "title") || "Untitled Paper";

      // ── FR-41.3: Fail-Closed Privacy Guardrail BEFORE PDF extraction or cloud LLM call ──
      const priv = await evaluatePrivacyForZoteroTargets({
        profile,
        items: [item],
        itemKeys: [item.key],
        libraryID: item.libraryID,
      });

      if (!priv.decision.allowed) {
        const summaries = providerStore.listSummaries();
        const localProviders = summaries
          .filter((s) => !s.capabilities.isEmbeddingModel && isLocalEndpointUrl(s.baseUrl))
          .map((s) => ({ id: s.id, name: s.name, model: s.model }));
        const matchedLabels: string[] = [];
        for (const m of priv.decision.matches) {
          for (const t of m.matchedTags) matchedLabels.push(`#${t}`);
          for (const c of m.matchedCollectionNames ?? m.matchedCollectionKeys) {
            matchedLabels.push(`[${c}]`);
          }
        }
        return {
          ok: false,
          error:
            "Blocked by Local-Only Privacy Guardrail. Switch to a local model (e.g., Ollama / LM Studio) to run Guided Paper Skim offline.",
          privacyBlocked: {
            paperTitle,
            matchedLabels: Array.from(new Set(matchedLabels)),
            localProviders:
              localProviders.length > 0 ? localProviders : priv.localProviders,
          },
        };
      }

      // ── Extract Full PDF Pages + Deterministic Section Outline ──
      onProgress?.("extracting", paperTitle.slice(0, 64));
      let pages: GuidedReadPageInput[] = [];
      let resolvedTitle = paperTitle;
      let authorsYear = formatAuthorYear(item) ?? "";
      const pdfAttachmentKey = findPdfAttachmentKey(item);
      let attachmentKey: string | undefined = pdfAttachmentKey;
      let hasPdf = Boolean(pdfAttachmentKey);
      let reportedTotalPages: number | undefined;
      const abstractNote = getSafeField(item, "abstractNote") || undefined;

      try {
        const bundle = await extractPaperBundle(win, item, null, undefined, {
          maxPages: 60,
          signal: ctrl.signal,
        });
        pages = bundle.pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
        if (bundle.paperTitle) resolvedTitle = bundle.paperTitle;
        if (bundle.authorYear) authorsYear = bundle.authorYear;
        if (typeof bundle.totalPages === "number" && bundle.totalPages > 0) {
          reportedTotalPages = bundle.totalPages;
        }
        if (bundle.attachmentKey && !attachmentKey) {
          attachmentKey = bundle.attachmentKey;
        }
        if (
          !hasPdf &&
          bundle.attachmentKey &&
          bundle.extractionSource &&
          bundle.extractionSource !== "html_snapshot" &&
          bundle.extractionSource !== "metadata"
        ) {
          hasPdf = true;
        }
      } catch (err) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        logger.debug(`GuidedRead PDF extraction warning for ${item.key}: ${formatZoteroError(err)}`);
      }

      if (pages.length === 0) {
        if (abstractNote) {
          pages = [{ pageNumber: 1, text: abstractNote }];
        } else {
          return {
            ok: false,
            error:
              "Could not extract readable text from this paper's PDF. If this is a scanned PDF, run Vision OCR first.",
          };
        }
      }

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      const outline = extractPdfSectionOutline(pages);

      // ── Resolve Active Research Persona & Preferred Response Language (FR-41.1) ──
      let personaActive = false;
      let personaText = "";
      let personaSummary: string | undefined;
      let targetLanguageName: string | null = null;
      try {
        const personaCfg = parseResearchPersonaPref(getPref("researchPersona", ""));
        const { keys, nameByKey } = getItemCollectionKeysAndNames(item);
        const activePersona = resolveActivePersonaForContext(personaCfg, keys, nameByKey);
        const lang = resolveTargetResponseLanguage(personaCfg);
        if (!lang.isAuto && lang.promptLanguageName) {
          targetLanguageName = lang.promptLanguageName;
        }
        if (activePersona.hasActiveInstructions) {
          personaActive = true;
          const chunks: string[] = [];
          if (activePersona.globalText) chunks.push(activePersona.globalText);
          for (const mc of activePersona.matchedCollections) {
            chunks.push(`[Collection: ${mc.name}] ${mc.instructions}`);
          }
          personaText = chunks.join("\n\n");
          const firstLine = (activePersona.globalText || activePersona.matchedCollections[0]?.instructions || "")
            .split(/\r?\n/)[0]
            ?.trim();
          personaSummary = firstLine ? firstLine.slice(0, 96) : "Active Research Persona";
        }
      } catch {
        // Non-fatal
      }

      const paperMeta: GuidedReadPaperMeta = {
        itemKey: item.key,
        attachmentKey,
        libraryID: item.libraryID,
        title: resolvedTitle,
        authorsYear: authorsYear || undefined,
        venue: extractVenueString(item),
        abstractNote,
        hasPdf,
      };

      // ── Plan Roadmap & Extract 5 Color-Coded Verbatim Key Passages via LLM ──
      onProgress?.(
        "planning",
        `${outline.length} sections · ${pages.length}p${personaActive ? " · Persona" : ""}`,
      );

      const messages = buildGuidedReadMessages({
        paper: paperMeta,
        pages,
        outline,
        personaText: personaText || undefined,
        focusAngle: params.focusHint,
        targetLanguageName,
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        reasoningEffort: "low",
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

      // ── Strictly Verify All Section Anchors & 5 Key Passages Against PDF Text Index ──
      onProgress?.("verifying", "4-pass PDF text-index verification…");

      const { payload, citations } = parseAndVerifyGuidedReadResponse({
        id: `gr-${createUuid().slice(0, 12)}`,
        rawText: llmRes.text,
        paper: paperMeta,
        pages,
        outline,
        reportedTotalPages,
        personaActive,
        personaSummary,
        focusAngle: params.focusHint,
      });

      const markdownSummary = exportGuidedReadToMarkdown(payload);
      const modelLabel = `${profile.name} · ${profile.model}`;

      return {
        ok: true,
        payload,
        markdownSummary,
        citations,
        modelLabel,
        usage: llmRes.usage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      const msg = formatZoteroError(err);
      logger.error(`GuidedRead run error: ${msg}`);
      return { ok: false, error: msg };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  /**
   * FR-41.2: Reuses `annotationManager.proposePdfAnnotations` to stage an atomic
   * `Preview -> Approve -> Commit` + Undo Approval Card for the user's selected
   * color-coded key passages (showing exact 4-pass PDF rect match status before writing).
   */
  public async proposeGuidedReadHighlights(
    win: Window,
    params: {
      itemKey: string;
      libraryID?: number;
      passages: ProposeAnnotationSpec[];
    },
  ): Promise<{ ok: boolean; proposal?: ApprovalProposal; error?: string }> {
    if (!params.passages || params.passages.length === 0) {
      return { ok: false, error: "Select at least one key passage to highlight in the PDF." };
    }
    const count = params.passages.length;
    const res = await annotationManager.proposePdfAnnotations(win, {
      itemKey: params.itemKey,
      libraryID: params.libraryID,
      summary: `Guided Paper Skim: apply ${count} color-coded key highlight${count === 1 ? "" : "s"} to PDF`,
      annotations: params.passages.map((p) => ({
        pageNumber: p.pageNumber,
        quoteText: p.quoteText,
        color: p.color,
        type: "highlight",
        comment: p.comment,
        tags: p.tags && p.tags.length > 0 ? p.tags : ["prism-guided-read"],
      })),
    });
    if (!res.proposal || res.error) {
      return {
        ok: false,
        error: res.error || "Could not resolve PDF highlight coordinates for the selected passages.",
      };
    }
    return { ok: true, proposal: res.proposal };
  }
}

export const guidedReadManager = new GuidedReadManager();
