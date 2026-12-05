/**
 * Host Manager for Epic 27 — "Math & Table Audit" + One-Click Toy Reproduction Lab (`.ipynb`)
 * (`FR-27.1`, `FR-27.2`, `FR-27.3`, `NFR-2`, `NFR-4`).
 *
 * - Enforces fail-closed Local-Only Privacy Guardrails (`NFR-2` / `FR-27.3`) BEFORE reading PDF
 *   text or invoking cloud LLMs; explicitly disables cloud Code Execution when running on a local
 *   provider or when a paper is privacy-protected.
 * - Uses official provider native Code Execution (`code_execution` on Claude/Gemini, `code_interpreter`
 *   on OpenAI) when enabled and permitted, capturing stdout/stderr, exit status, and sanity-check
 *   plots inline; falls back seamlessly to deterministic TypeScript arithmetic verification +
 *   offline runnable `.py` / `.ipynb` generation when Code Execution is unavailable.
 * - Routes `Save to Zotero` through `libraryMutationManager.proposeAttachFile` (`NFR-4` atomic
 *   `Preview → Approve → Commit` + Undo).
 */

import {
  attachSandboxValidationToToyRepro,
  buildMathAuditMessages,
  buildToyReproMessages,
  buildToyReproSandboxValidationMessages,
  exportMathAuditToMarkdown,
  exportToyReproSummaryMarkdown,
  extractQuantitativePaperContext,
  parseAndGroundMathAuditResponse,
  parseAndGroundToyReproResponse,
  parseResilientJsonObject,
  validateJupyterNotebookV4,
  type MathAuditPageTextInput,
} from "../core/mathTableAudit";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { resolveEffectiveNativeServerTools } from "../core/providers/adapters";
import {
  isLocalEndpointUrl,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import type {
  ApprovalProposal,
  ChatScope,
  CitationAnchor,
  GeneratedImageOutput,
  MathAuditPrivacyBlocked,
  MathAuditProgressPhase,
  MathTableAuditExportFormat,
  MathTableAuditReport,
  NativeServerToolKind,
  ProviderProfile,
  TokenUsage,
  ToyReproExportFormat,
  ToyReproNotebookPayload,
  ToyReproProgressPhase,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref } from "../utils/prefs";
import { detectReadingContext } from "./contextDetector";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError, promptSaveFileCrossVersion } from "./zoteroDbHelpers";

const NON_CODE_EXECUTION_NATIVE_TOOLS: ReadonlySet<NativeServerToolKind> = new Set([
  "web_search",
  "web_fetch",
  "google_search",
  "url_context",
  "image_generation",
]);

export interface MathAuditRunResult {
  ok: boolean;
  report?: MathTableAuditReport;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: MathAuditPrivacyBlocked;
}

export interface ToyReproRunResult {
  ok: boolean;
  payload?: ToyReproNotebookPayload;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  ephemeralImages?: GeneratedImageOutput[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: MathAuditPrivacyBlocked;
}

function mergeTokenUsage(a?: TokenUsage, b?: TokenUsage): TokenUsage | undefined {
  if (!a && !b) return undefined;
  if (!a) return b;
  if (!b) return a;
  return {
    inputTokens: (a.inputTokens ?? 0) + (b.inputTokens ?? 0),
    outputTokens: (a.outputTokens ?? 0) + (b.outputTokens ?? 0),
    cacheReadTokens:
      a.cacheReadTokens || b.cacheReadTokens
        ? (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0)
        : undefined,
    cacheWriteTokens:
      a.cacheWriteTokens || b.cacheWriteTokens
        ? (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0)
        : undefined,
    reasoningTokens:
      a.reasoningTokens || b.reasoningTokens
        ? (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0)
        : undefined,
    estimatedCostUsd:
      a.estimatedCostUsd !== undefined || b.estimatedCostUsd !== undefined
        ? (a.estimatedCostUsd ?? 0) + (b.estimatedCostUsd ?? 0)
        : undefined,
  };
}

class MathTableAuditManager {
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

  private resolveProfile(overrideProviderId?: string, overrideModel?: string): {
    profile: ProviderProfile;
    apiKey: string;
    supportsCodeExecution: boolean;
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

    const isLocalEndpoint = isLocalEndpointUrl(profile.baseUrl);
    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
    );
    const nativeToolsPref = getPref<boolean>("enableProviderNativeTools", true);
    const effectiveNative =
      !isLocalEndpoint && nativeToolsPref
        ? resolveEffectiveNativeServerTools(profile, caps, true, NON_CODE_EXECUTION_NATIVE_TOOLS)
        : [];
    const supportsCodeExecution =
      effectiveNative.includes("code_execution") || effectiveNative.includes("code_interpreter");

    return { profile, apiKey, supportsCodeExecution, isLocalEndpoint };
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

      // Fallback: first selected item in ZoteroPane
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

    return {
      item,
      itemKey: item?.key ?? itemKey ?? ctx.itemKey ?? undefined,
      attachmentKey: ctx.attachmentKey ?? undefined,
      paperTitle,
      authorsYear,
      libraryID: item?.libraryID ?? resolvedLibId,
    };
  }

  private getResponseLanguageInstruction(): string | undefined {
    try {
      const persona = parseResearchPersonaPref(getPref("researchPersona", ""));
      const targetLang = resolveTargetResponseLanguage(persona);
      if (!targetLang.isAuto && targetLang.promptLanguageName) {
        return `Write all natural-language titles, summaries, explanations, and Markdown prose in ${targetLang.promptLanguageName} (keep code identifiers, LaTeX math, JSON keys, and verbatim paper quotes in their original form).`;
      }
    } catch {
      // Ignore persona lookup error
    }
    return undefined;
  }

  private async evaluatePrivacy(
    profile: ProviderProfile,
    target: { item: Zotero.Item | null; itemKey?: string; libraryID: number; paperTitle: string },
  ): Promise<{ blocked?: MathAuditPrivacyBlocked; error?: string; hasProtectedItems: boolean }> {
    const evalRes = await evaluatePrivacyForZoteroTargets({
      profile,
      items: target.item ? [target.item] : undefined,
      itemKeys: target.itemKey ? [target.itemKey] : undefined,
      libraryID: target.libraryID,
    });

    if (!evalRes.decision.allowed) {
      const summaries = providerStore.listSummaries();
      const localProviders = summaries
        .filter((s) => !s.capabilities.isEmbeddingModel && isLocalEndpointUrl(s.baseUrl))
        .map((s) => ({ id: s.id, name: s.name, model: s.model }));
      const fallbackLocals =
        localProviders.length > 0 ? localProviders : evalRes.localProviders;

      const blockedItems =
        evalRes.decision.matches.length > 0
          ? evalRes.decision.matches.map((m) => ({
              itemKey: m.itemKey,
              title: m.title || target.paperTitle,
              reasons: m.reason ? [m.reason] : ["Protected by Local-Only Privacy Guardrail"],
            }))
          : [
              {
                itemKey: target.itemKey ?? "unknown",
                title: target.paperTitle,
                reasons: [evalRes.decision.reason ?? "Protected by Local-Only Privacy Guardrail"],
              },
            ];

      return {
        hasProtectedItems: true,
        error:
          evalRes.decision.reason === "metadata_ambiguous"
            ? "Privacy Guardrail could not verify item protection metadata (fail-closed)."
            : "Blocked by Local-Only Privacy Guardrail. Switch to a local provider (e.g., Ollama) to run offline verification & notebook generation.",
        blocked: {
          providerName: profile.name,
          model: profile.model,
          blockedItems,
          localProviders: fallbackLocals,
        },
      };
    }

    return {
      hasProtectedItems: evalRes.decision.matches.length > 0,
    };
  }

  private async extractPaperPages(
    win: Window,
    target: {
      item: Zotero.Item | null;
      attachmentKey?: string;
      paperTitle: string;
      authorsYear?: string;
    },
    signal: AbortSignal,
  ): Promise<{
    pages: MathAuditPageTextInput[];
    paperTitle: string;
    authorsYear?: string;
    attachmentKey?: string;
  }> {
    let pages: MathAuditPageTextInput[] = [];
    let paperTitle = target.paperTitle;
    let authorsYear = target.authorsYear;
    let attachmentKey = target.attachmentKey;

    if (target.item) {
      try {
        const bundle = await extractPaperBundle(win, target.item, null, undefined, {
          maxPages: 60,
          signal,
        });
        pages = bundle.pages.map((p) => ({
          pageNumber: p.pageNumber,
          text: p.text,
          sectionTitle: p.sectionTitle,
        }));
        if (bundle.paperTitle) paperTitle = bundle.paperTitle;
        if (bundle.authorYear) authorsYear = bundle.authorYear;
        if (bundle.attachmentKey) attachmentKey = bundle.attachmentKey;
      } catch (err) {
        if (signal.aborted) throw err;
        logger.debug(`Math/ToyLab PDF extraction warning: ${String(err)}`);
      }

      // Fallback to abstract note if no PDF text exists
      if (pages.length === 0) {
        const abstractText = String(target.item.getField?.("abstractNote") ?? "").trim();
        if (abstractText) {
          pages = [{ pageNumber: 1, text: abstractText, sectionTitle: "Abstract" }];
        }
      }
    }

    return { pages, paperTitle, authorsYear, attachmentKey };
  }

  /**
   * Executes `/audit-numbers` — extracts quantitative tables/splits/deltas, dispatches cloud
   * Code Execution when supported and allowed (or deterministic local TS verification when offline
   * or privacy-protected), grounds every `[p. N]` reference, and returns `MathTableAuditReport`.
   */
  public async runMathAudit(params: {
    win: Window;
    requestId: string;
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (phase: MathAuditProgressPhase, detail?: string) => void;
  }): Promise<MathAuditRunResult> {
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
      const { profile, apiKey, supportsCodeExecution, isLocalEndpoint } = resolvedAuth;
      const target = this.resolveTargetPaper(win, params.itemKey, params.libraryID);
      if (!target.item && !target.itemKey) {
        return {
          ok: false,
          error:
            "Open a paper PDF in Zotero Reader or select a paper in your library before running /audit-numbers.",
        };
      }

      // ── FR-27.3 Fail-Closed Privacy Guardrail ──────────────────────────────────────────────
      const privacy = await this.evaluatePrivacy(profile, target);
      if (privacy.blocked) {
        return {
          ok: false,
          error: privacy.error,
          privacyBlocked: privacy.blocked,
        };
      }

      // Disable cloud Code Execution whenever endpoint is local or paper is protected
      const privacyLocalOnly = isLocalEndpoint || privacy.hasProtectedItems;
      const useCodeExecution = supportsCodeExecution && !privacyLocalOnly;

      onProgress?.("extracting", target.paperTitle);
      const extracted = await this.extractPaperPages(win, target, ctrl.signal);
      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      if (extracted.pages.length === 0) {
        return {
          ok: false,
          error:
            "Could not extract readable text or tables from this paper's PDF. If this PDF is scanned, run /ocr first.",
        };
      }

      const { contextText } = extractQuantitativePaperContext(extracted.pages, {
        maxChars: 34_000,
        focusHint: params.focusHint,
      });

      onProgress?.(
        "auditing",
        useCodeExecution
          ? `${profile.name} · ${profile.model} (Code Execution Sandbox)`
          : `${profile.name} · ${profile.model} (Local Deterministic Verifier)`,
      );

      let sandboxExecuted = false;
      let sandboxExitCode: number | undefined;
      const sandboxRuns = new Map<
        string,
        { code?: string; stdout?: string; stderr?: string; exitCode?: number }
      >();

      const messages = buildMathAuditMessages({
        paperTitle: extracted.paperTitle,
        authorsYear: extracted.authorsYear,
        contextText,
        focusHint: params.focusHint,
        useCodeExecution,
        responseLanguageInstruction: this.getResponseLanguageInstruction(),
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        reasoningEffort: "medium",
        enableNativeTools: useCodeExecution,
        includeCodeInterpreterOutputs: useCodeExecution,
        disabledNativeTools: useCodeExecution ? NON_CODE_EXECUTION_NATIVE_TOOLS : undefined,
        enablePromptCaching: false,
        maxTransientRetries: 2,
        signal: ctrl.signal,
        runtime,
        callbacks: {
          onServerToolActivity: (activity) => {
            if (activity.codeExecution) {
              sandboxExecuted = true;
              const key = activity.id || `exec-${sandboxRuns.size + 1}`;
              const prev = sandboxRuns.get(key) ?? {};
              const nextCode = activity.codeExecution.code?.trim() || prev.code;
              const nextStdout = activity.codeExecution.stdout?.trim() || prev.stdout;
              const nextStderr = activity.codeExecution.stderr?.trim() || prev.stderr;
              const nextExit =
                typeof activity.codeExecution.exitCode === "number"
                  ? activity.codeExecution.exitCode
                  : activity.status === "done" && prev.exitCode === undefined
                    ? 0
                    : prev.exitCode;
              sandboxRuns.set(key, {
                code: nextCode,
                stdout: nextStdout,
                stderr: nextStderr,
                exitCode: nextExit,
              });
              if (typeof nextExit === "number") {
                sandboxExitCode = nextExit;
              }
              onProgress?.("verifying", "Running Python verification in Code Execution sandbox…");
            }
          },
        },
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

      onProgress?.("grounding", "Cross-checking arithmetic & verifying PDF citations…");
      const uniqueRuns = Array.from(sandboxRuns.values());
      const sandboxStdout =
        uniqueRuns
          .map((r) => r.stdout)
          .filter((s): s is string => Boolean(s))
          .join("\n")
          .trim() || undefined;
      const sandboxStderr =
        uniqueRuns
          .map((r) => r.stderr)
          .filter((s): s is string => Boolean(s))
          .join("\n")
          .trim() || undefined;
      const sandboxCodeFallback =
        uniqueRuns
          .map((r) => r.code)
          .filter((s): s is string => Boolean(s))
          .join("\n\n")
          .trim() || undefined;

      const parsed = parseAndGroundMathAuditResponse(llmRes.text, {
        pages: extracted.pages,
        itemKey: target.itemKey,
        attachmentKey: extracted.attachmentKey,
        libraryID: target.libraryID,
        paperTitle: extracted.paperTitle,
        authorsYear: extracted.authorsYear,
        sandboxExecuted,
        sandboxExitCode: sandboxExecuted ? (sandboxExitCode ?? 0) : undefined,
        sandboxStdout,
        sandboxStderr,
        sandboxCodeFallback,
        sandboxProvider: sandboxExecuted ? profile.name : undefined,
        privacyLocalOnly,
        model: `${profile.name} · ${profile.model}`,
      });

      if (!parsed) {
        return {
          ok: false,
          error:
            "Could not parse structured Math & Table Audit output from the model. Try retrying or switching to a stronger reasoning model.",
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
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      logger.error(err, "Math & Table Audit failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  /**
   * Executes `/toy-repro` — synthesizes a self-contained Jupyter Notebook (`.ipynb` v4)
   * implementing the paper's core equation/algorithm on synthetic toy data, auto-validates it inside
   * provider Code Execution when permitted (`FR-27.3`), captures stdout + sanity-check plots inline,
   * and returns `ToyReproNotebookPayload`.
   */
  public async runToyRepro(params: {
    win: Window;
    requestId: string;
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
    seedEquationLatex?: string;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (phase: ToyReproProgressPhase, detail?: string) => void;
  }): Promise<ToyReproRunResult> {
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
      const { profile, apiKey, supportsCodeExecution, isLocalEndpoint } = resolvedAuth;
      const target = this.resolveTargetPaper(win, params.itemKey, params.libraryID);
      if (!target.item && !target.itemKey) {
        return {
          ok: false,
          error:
            "Open a paper PDF in Zotero Reader or select a paper in your library before running /toy-repro.",
        };
      }

      // ── FR-27.3 Fail-Closed Privacy Guardrail ──────────────────────────────────────────────
      const privacy = await this.evaluatePrivacy(profile, target);
      if (privacy.blocked) {
        return {
          ok: false,
          error: privacy.error,
          privacyBlocked: privacy.blocked,
        };
      }

      const privacyLocalOnly = isLocalEndpoint || privacy.hasProtectedItems;
      const canValidateInSandbox = supportsCodeExecution && !privacyLocalOnly;

      onProgress?.("extracting", target.paperTitle);
      const extracted = await this.extractPaperPages(win, target, ctrl.signal);
      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      if (extracted.pages.length === 0) {
        return {
          ok: false,
          error:
            "Could not extract readable text from this paper's PDF. If this PDF is scanned, run /ocr first.",
        };
      }

      const { contextText } = extractQuantitativePaperContext(extracted.pages, {
        maxChars: 32_000,
        focusHint: params.focusHint,
        preferAlgorithms: true,
      });

      // ── Phase 1: Synthesize Notebook Cells ─────────────────────────────────────────────────
      onProgress?.("synthesizing", `${profile.name} · ${profile.model}`);
      const synthMessages = buildToyReproMessages({
        paperTitle: extracted.paperTitle,
        authorsYear: extracted.authorsYear,
        contextText,
        focusHint: params.focusHint,
        seedEquationLatex: params.seedEquationLatex,
        responseLanguageInstruction: this.getResponseLanguageInstruction(),
      });

      const synthRes = await streamChatCompletion({
        profile,
        apiKey,
        messages: synthMessages,
        reasoningEffort: "medium",
        enableNativeTools: false,
        enablePromptCaching: false,
        maxTransientRetries: 2,
        signal: ctrl.signal,
        runtime,
      });

      if (synthRes.aborted || ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }

      let totalUsage: TokenUsage | undefined = synthRes.usage;
      if (synthRes.usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage: synthRes.usage,
          kind: "chat",
        });
      }

      const parsed = parseAndGroundToyReproResponse(synthRes.text, {
        pages: extracted.pages,
        itemKey: target.itemKey,
        attachmentKey: extracted.attachmentKey,
        libraryID: target.libraryID,
        paperTitle: extracted.paperTitle,
        authorsYear: extracted.authorsYear,
        focusHint: params.focusHint,
        privacyLocalOnly,
        model: `${profile.name} · ${profile.model}`,
      });

      if (!parsed) {
        return {
          ok: false,
          error:
            "Could not parse structured Toy Reproduction notebook cells from the model. Try retrying or specifying a target equation/algorithm.",
        };
      }

      let finalPayload = parsed.payload;
      let ephemeralImages: GeneratedImageOutput[] | undefined;

      // ── Phase 2 (FR-27.3): Sandbox Auto-Validation (when cloud Code Execution is permitted) ─
      if (canValidateInSandbox && !ctrl.signal.aborted) {
        onProgress?.("validating", `Auto-validating toy code in ${profile.name} Code Execution…`);
        try {
          let ranSandboxTool = false;
          let toolExitCode: number | undefined;
          const valRuns = new Map<
            string,
            { stdout?: string; stderr?: string; exitCode?: number }
          >();

          const valMessages = buildToyReproSandboxValidationMessages({
            paperTitle: finalPayload.paperTitle,
            targetFocus: finalPayload.targetFocus,
            pythonScript: finalPayload.pythonScript,
          });

          const valRes = await streamChatCompletion({
            profile,
            apiKey,
            messages: valMessages,
            reasoningEffort: "low",
            enableNativeTools: true,
            includeCodeInterpreterOutputs: true,
            disabledNativeTools: NON_CODE_EXECUTION_NATIVE_TOOLS,
            enablePromptCaching: false,
            maxTransientRetries: 1,
            signal: ctrl.signal,
            runtime,
            callbacks: {
              onServerToolActivity: (activity) => {
                if (activity.codeExecution) {
                  ranSandboxTool = true;
                  const key = activity.id || `toy-exec-${valRuns.size + 1}`;
                  const prev = valRuns.get(key) ?? {};
                  const nextExit =
                    typeof activity.codeExecution.exitCode === "number"
                      ? activity.codeExecution.exitCode
                      : activity.status === "done" && prev.exitCode === undefined
                        ? 0
                        : prev.exitCode;
                  valRuns.set(key, {
                    stdout: activity.codeExecution.stdout?.trim() || prev.stdout,
                    stderr: activity.codeExecution.stderr?.trim() || prev.stderr,
                    exitCode: nextExit,
                  });
                  if (typeof nextExit === "number") {
                    toolExitCode = nextExit;
                  }
                }
              },
            },
          });

          if (!valRes.aborted && !ctrl.signal.aborted) {
            totalUsage = mergeTokenUsage(totalUsage, valRes.usage);
            if (valRes.usage) {
              void usageLedgerManager.recordUsage({
                profile,
                usage: valRes.usage,
                kind: "chat",
              });
            }

            if (valRes.images && valRes.images.length > 0) {
              // Deduplicate identical sandbox plot bytes (e.g., when Code Interpreter emits both
              // inline figure output and a saved file with the same PNG bytes), preferring descriptive captions.
              const dedupByBytes = new Map<string, (typeof valRes.images)[number]>();
              const isGenericCaption = (cap?: string): boolean => {
                if (!cap) return true;
                const lower = cap.trim().toLowerCase();
                return (
                  !lower ||
                  lower.startsWith("attachment ") ||
                  lower.startsWith("cfile_") ||
                  lower.startsWith("toy-plot-")
                );
              };
              for (const img of valRes.images) {
                if (!img.dataBase64) continue;
                const key = `${img.mimeType}:${img.dataBase64.length}:${img.dataBase64.slice(0, 96)}:${img.dataBase64.slice(-64)}`;
                const existing = dedupByBytes.get(key);
                if (!existing || (isGenericCaption(existing.caption) && !isGenericCaption(img.caption))) {
                  dedupByBytes.set(key, img);
                }
              }
              // Ensure every captured sanity-check plot has a stable assetId for synced media_ref persistence
              ephemeralImages = Array.from(dedupByBytes.values()).map((img, idx) => ({
                ...img,
                assetId: img.assetId || `toy-plot-${createUuid().slice(0, 12)}-${idx + 1}`,
                provider: img.provider ?? profile.name,
                model: img.model ?? profile.model,
              }));
            }

            const valObj = parseResilientJsonObject(valRes.text);
            const jsonExitCode =
              valObj && typeof valObj.exitCode === "number" && Number.isFinite(valObj.exitCode)
                ? valObj.exitCode
                : undefined;
            const resolvedExitCode =
              toolExitCode ?? jsonExitCode ?? (ranSandboxTool ? 0 : undefined);
            const uniqueValRuns = Array.from(valRuns.values());
            const combinedStdout =
              uniqueValRuns
                .map((r) => r.stdout)
                .filter((s): s is string => Boolean(s))
                .join("\n")
                .trim() ||
              (valObj && typeof valObj.stdout === "string" ? valObj.stdout.trim() : "") ||
              undefined;
            const combinedStderr =
              uniqueValRuns
                .map((r) => r.stderr)
                .filter((s): s is string => Boolean(s))
                .join("\n")
                .trim() ||
              (valObj && typeof valObj.stderr === "string" ? valObj.stderr.trim() : "") ||
              undefined;
            const repairedPython =
              valObj && valObj.repaired === true && typeof valObj.repairedPython === "string"
                ? valObj.repairedPython
                : undefined;

            if (ranSandboxTool || resolvedExitCode !== undefined) {
              if (repairedPython) {
                onProgress?.("repairing", "Applied sandbox auto-repair to notebook cells…");
              }
              finalPayload = attachSandboxValidationToToyRepro(finalPayload, {
                validated: resolvedExitCode === 0,
                exitCode: resolvedExitCode ?? 0,
                stdout: combinedStdout,
                stderr: combinedStderr,
                providerName: profile.name,
                repairedPython,
                repairAttempts: repairedPython ? 1 : 0,
                plotImages: ephemeralImages?.map((im) => ({
                  mimeType: im.mimeType,
                  dataBase64: im.dataBase64,
                  caption: im.caption,
                })),
              });
            }
          }
        } catch (valErr) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          logger.debug(`Toy Repro sandbox validation fallback (keeping offline notebook): ${String(valErr)}`);
        }
      }

      onProgress?.("packaging", finalPayload.filename);
      const schemaCheck = validateJupyterNotebookV4(finalPayload.notebookJson);
      if (!schemaCheck.valid) {
        logger.debug(`Toy Repro nbformat validation warnings: ${schemaCheck.errors.join("; ")}`);
      }

      return {
        ok: true,
        payload: finalPayload,
        markdownSummary: exportToyReproSummaryMarkdown(finalPayload),
        citations: parsed.citations,
        ephemeralImages,
        modelLabel: `${profile.name} · ${profile.model}`,
        usage: totalUsage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      logger.error(err, "Toy Reproduction Lab failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  public async exportMathAudit(
    win: Window,
    report: MathTableAuditReport,
    format: MathTableAuditExportFormat,
  ): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    const slug = (report.paperTitle || "math-audit")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 44) || "math-audit";

    if (format === "python") {
      return promptSaveFileCrossVersion(win, {
        title: "Save Math Audit Verification Script (.py)",
        defaultFileName: `${slug}-audit.py`,
        defaultExtension: "py",
        filterLabel: "Python Script (*.py)",
        filterPattern: "*.py",
        data: report.verificationScript || "# No verification script available\n",
      });
    }

    return promptSaveFileCrossVersion(win, {
      title: "Save Math & Table Audit Report (.md)",
      defaultFileName: `${slug}-math-audit.md`,
      defaultExtension: "md",
      filterLabel: "Markdown (*.md)",
      filterPattern: "*.md",
      data: exportMathAuditToMarkdown(report),
    });
  }

  public async exportToyRepro(
    win: Window,
    payload: ToyReproNotebookPayload,
    format: ToyReproExportFormat,
  ): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    if (format === "python") {
      const pyName = payload.filename.replace(/\.ipynb$/i, "") + ".py";
      return promptSaveFileCrossVersion(win, {
        title: "Save Toy Reproduction Script (.py)",
        defaultFileName: pyName,
        defaultExtension: "py",
        filterLabel: "Python Script (*.py)",
        filterPattern: "*.py",
        data: payload.pythonScript || "# Empty script\n",
      });
    }

    const check = validateJupyterNotebookV4(payload.notebookJson);
    if (!check.valid) {
      return {
        ok: false,
        message: `Notebook failed nbformat v4 validation: ${check.errors.join("; ")}`,
      };
    }

    return promptSaveFileCrossVersion(win, {
      title: "Save Toy Reproduction Lab Notebook (.ipynb)",
      defaultFileName: payload.filename.endsWith(".ipynb")
        ? payload.filename
        : `${payload.filename}.ipynb`,
      defaultExtension: "ipynb",
      filterLabel: "Jupyter Notebook (*.ipynb)",
      filterPattern: "*.ipynb",
      data: payload.notebookJson,
    });
  }

  public async proposeSaveToyReproToZotero(input: {
    payload: ToyReproNotebookPayload;
    libraryID?: number;
    storeKey?: string;
    scope?: ChatScope;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    const check = validateJupyterNotebookV4(input.payload.notebookJson);
    if (!check.valid) {
      return {
        error: `Notebook failed nbformat v4 validation: ${check.errors.join("; ")}`,
      };
    }
    const bytes = new TextEncoder().encode(input.payload.notebookJson);
    return libraryMutationManager.proposeAttachFile({
      filename: input.payload.filename,
      mimeType: "application/x-ipynb+json",
      bytes,
      targetItemKey: input.payload.itemKey ?? null,
      standalone: !input.payload.itemKey,
      tag: "Prism Toy Lab",
      libraryID: input.libraryID ?? input.payload.libraryID,
      storeKey: input.storeKey,
      scope: input.scope,
    });
  }
}

export const mathTableAuditManager = new MathTableAuditManager();
