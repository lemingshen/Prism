/**
 * Host Orchestrator for Batch "Paper Triage" Workflow on New Imports (Epic 23: FR-23.4).
 *
 * Orchestrates 1–20 selected Zotero papers asynchronously with cooperative yielding,
 * `AbortController` cancellation, and strict per-item Privacy Guardrails:
 *   1. Non-destructive metadata audit & missing-field repair via Crossref/arXiv (skipped on protected items)
 *   2. Local scanned/garbled PDF detection flagging Vision OCR candidates (100% local, safe for all items)
 *   3. Prism Brief generation (skips fresh briefs; routes protected items locally or skips cleanly)
 *   4. Consistent library tag & existing-collection suggestions via fast/local model
 *   5. Consolidates all proposed metadata, tag, and collection edits into ONE unified
 *      atomic Preview -> Approve -> Commit + Undo card (`kind: "batch_triage"`).
 */

import {
  buildPaperTriageMarkdownReport,
  buildPaperTriageTaxonomyPrompt,
  DEFAULT_PAPER_TRIAGE_OPTIONS,
  estimatePaperTriageCostLabel,
  MAX_PAPER_TRIAGE_ITEMS,
  parsePaperTriageTaxonomyResponse,
  sanitizePaperTriageOptions,
  type PaperTriageTaxonomyPaperInput,
} from "../core/paperTriage";
import { isLocalEndpointUrl } from "../core/privacyGuard";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import type {
  PaperTriageItemReport,
  PaperTriageOptions,
  PaperTriagePreflightItem,
  PaperTriagePreflightPayload,
  PaperTriageProgress,
  PaperTriageResultPayload,
  ProviderProfile,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { paperBriefManager } from "./paperBriefManager";
import { pdfOcrManager } from "./pdfOcrManager";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { formatZoteroError } from "./zoteroDbHelpers";

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function getPaperAuthorsSummary(item: Zotero.Item): string {
  try {
    const creators = (item.getCreators?.() ?? []) as Array<{
      lastName?: string;
      firstName?: string;
      name?: string;
    }>;
    const names = creators
      .map((c) => (c.lastName || c.name || c.firstName || "").trim())
      .filter(Boolean);
    if (names.length === 0) return "";
    if (names.length === 1) return names[0]!;
    if (names.length === 2) return `${names[0]} & ${names[1]}`;
    return `${names[0]} et al.`;
  } catch {
    return "";
  }
}

function hasPdfAttachment(item: Zotero.Item): boolean {
  try {
    if (item.isPDFAttachment?.() || item.attachmentContentType === "application/pdf") {
      return true;
    }
    const attIds = item.getAttachments?.() ?? [];
    for (const id of attIds) {
      const att = Zotero.Items.get(id);
      if (
        att &&
        !att.deleted &&
        (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")
      ) {
        return true;
      }
    }
  } catch {
    // Non-fatal
  }
  return false;
}

class PaperTriageManager {
  private readonly activeControllers = new Map<string, AbortController>();

  public cancel(requestId: string): boolean {
    const ctrl = this.activeControllers.get(requestId);
    if (!ctrl) return false;
    ctrl.abort();
    this.activeControllers.delete(requestId);
    return true;
  }

  public cancelAll(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
    this.activeControllers.clear();
  }

  public async buildPreflight(
    rawItems: Zotero.Item[],
    modelsByProvider?: Record<string, string[]>,
  ): Promise<PaperTriagePreflightPayload | null> {
    const regularItems: Zotero.Item[] = [];
    const seenKeys = new Set<string>();
    for (const raw of rawItems) {
      if (!raw || raw.deleted) continue;
      const item = raw.isAttachment?.() || raw.isNote?.() ? (raw.parentItem ?? null) : raw;
      if (!item || item.deleted || !item.isRegularItem?.()) continue;
      if (seenKeys.has(item.key)) continue;
      seenKeys.add(item.key);
      regularItems.push(item);
      if (regularItems.length >= MAX_PAPER_TRIAGE_ITEMS) break;
    }
    if (regularItems.length === 0) return null;

    const libraryID = regularItems[0]!.libraryID ?? Zotero.Libraries.userLibraryID;
    const fastSummary = paperBriefManager.resolveFastProfileSummary({ modelsByProvider });
    const localOptions = paperBriefManager.collectLocalFastOptions(modelsByProvider);
    const hasLocalProvider = localOptions.length > 0;
    const activeProviderIsLocal = Boolean(fastSummary?.isLocal);

    const preflightItems: PaperTriagePreflightItem[] = [];
    let briefsToGenerate = 0;
    let protectedCount = 0;

    for (const item of regularItems) {
      const title = String(item.getField?.("title") ?? "Untitled").trim() || "Untitled";
      const rawDate = String(item.getField?.("year") || item.getField?.("date") || "").trim();
      const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0];
      const authors = getPaperAuthorsSummary(item) || undefined;
      const hasPdf = hasPdfAttachment(item);

      let hasFreshBrief = false;
      try {
        const briefLookup = await paperBriefManager.loadCachedBrief(item);
        hasFreshBrief = Boolean(briefLookup.brief && !briefLookup.isStale);
      } catch {
        // Leave false on lookup failure
      }
      if (!hasFreshBrief) briefsToGenerate += 1;

      // Test privacy against a synthetic cloud profile to detect protected status cleanly
      const syntheticCloudProfile: ProviderProfile = {
        id: "__triage_privacy_probe__",
        name: "Cloud Probe",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
      };
      const privRes = await evaluatePrivacyForZoteroTargets({
        profile: syntheticCloudProfile,
        itemKeys: [item.key],
        libraryID,
      });
      const isProtected = !privRes.decision.allowed;
      if (isProtected) protectedCount += 1;
      const firstMatch = privRes.decision.matches[0];
      const protectedReason = firstMatch
        ? [
            ...(firstMatch.matchedTags ?? []).map((t: string) => `#${t}`),
            ...(firstMatch.matchedCollectionNames ?? firstMatch.matchedCollectionKeys ?? []),
          ]
            .filter(Boolean)
            .join(", ") || firstMatch.reason
        : undefined;

      preflightItems.push({
        itemKey: item.key,
        title,
        ...(year ? { year } : {}),
        ...(authors ? { authors } : {}),
        hasPdf,
        hasFreshBrief,
        isProtected,
        ...(protectedReason ? { protectedReason } : {}),
      });
    }

    const defaultOptions = { ...DEFAULT_PAPER_TRIAGE_OPTIONS };
    const estimatedCostLabel = estimatePaperTriageCostLabel({
      itemCount: preflightItems.length,
      briefsToGenerate,
      protectedCount,
      options: defaultOptions,
      isLocalProvider: activeProviderIsLocal,
    });

    return {
      requestId: `triage-${createUuid().slice(0, 10)}`,
      libraryID,
      items: preflightItems,
      defaultOptions,
      activeProviderName: fastSummary?.profile.name,
      activeModel: fastSummary?.profile.model,
      activeProviderIsLocal,
      hasLocalProvider,
      estimatedCostLabel,
    };
  }

  public async runBatchTriage(input: {
    win: Window;
    requestId: string;
    itemKeys: string[];
    libraryID?: number;
    options: PaperTriageOptions;
    modelsByProvider?: Record<string, string[]>;
    runtime?: ProviderRuntime;
    onProgress: (progress: PaperTriageProgress) => void;
  }): Promise<PaperTriageResultPayload> {
    const options = sanitizePaperTriageOptions(input.options);
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const keys = Array.from(new Set(input.itemKeys.map((k) => k.trim()).filter(Boolean))).slice(
      0,
      MAX_PAPER_TRIAGE_ITEMS,
    );

    const controller = new AbortController();
    this.activeControllers.set(input.requestId, controller);

    try {
      const items: Zotero.Item[] = [];
      for (const key of keys) {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
        if (item && !item.deleted && item.isRegularItem?.()) {
          items.push(item);
        }
      }

      if (items.length === 0) {
        return {
          requestId: input.requestId,
          error: "No valid Zotero items were found to triage.",
          reports: [],
          markdownSummary: "No valid Zotero items were found to triage.",
        };
      }

      const fastResolved = paperBriefManager.resolveFastProfile({
        modelsByProvider: input.modelsByProvider,
      });
      const localOptions = paperBriefManager.collectLocalFastOptions(input.modelsByProvider);
      const localFallback = localOptions[0];

      // Pre-evaluate fail-closed Privacy Guardrails for every paper
      const syntheticCloudProfile: ProviderProfile = {
        id: "__triage_privacy_probe__",
        name: "Cloud Probe",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
      };
      const privacyByKey = new Map<string, { isProtected: boolean; reason?: string }>();
      for (const item of items) {
        const privRes = await evaluatePrivacyForZoteroTargets({
          profile: syntheticCloudProfile,
          itemKeys: [item.key],
          libraryID,
        });
        const firstMatch = privRes.decision.matches[0];
        const reason = firstMatch
          ? [
              ...(firstMatch.matchedTags ?? []).map((t: string) => `#${t}`),
              ...(firstMatch.matchedCollectionNames ?? firstMatch.matchedCollectionKeys ?? []),
            ]
              .filter(Boolean)
              .join(", ") || firstMatch.reason
          : undefined;
        privacyByKey.set(item.key, { isProtected: !privRes.decision.allowed, reason });
      }

      const reportsByKey = new Map<string, PaperTriageItemReport>();
      for (const item of items) {
        const title = String(item.getField?.("title") ?? "Untitled").trim() || "Untitled";
        const pInfo = privacyByKey.get(item.key) ?? { isProtected: false };
        reportsByKey.set(item.key, {
          itemKey: item.key,
          title,
          isProtected: pInfo.isProtected,
          ...(pInfo.reason ? { protectedReason: pInfo.reason } : {}),
          metadataChangesCount: 0,
          briefStatus: options.generateBriefs ? "disabled" : "disabled",
          suggestedTags: [],
          suggestedCollections: [],
        });
      }

      const metadataUpdates: Array<{
        itemKey: string;
        fields: Record<string, string>;
        source?: string;
      }> = [];
      const tagChanges: Array<{
        itemKey: string;
        addTags?: string[];
        reason?: string;
      }> = [];
      const collectionAssignments: Array<{
        itemKey: string;
        addCollections?: string[];
        reason?: string;
      }> = [];

      // ── Stage 1: Non-destructive Metadata Audit (Crossref / arXiv) ──────────
      if (options.auditMetadata && !controller.signal.aborted) {
        let done = 0;
        for (const item of items) {
          if (controller.signal.aborted) break;
          const rep = reportsByKey.get(item.key)!;
          input.onProgress({
            requestId: input.requestId,
            stage: "metadata",
            completedItems: done,
            totalItems: items.length,
            currentTitle: rep.title,
            message: `Auditing metadata (${done + 1}/${items.length}): ${rep.title}`,
          });

          if (!rep.isProtected) {
            try {
              const issues = await libraryMutationManager.inspectMetadataIssues({
                itemKeys: [item.key],
                lookupExternal: true,
                limit: 1,
                libraryID,
              });
              const first = issues[0];
              if (first?.suggested && Object.keys(first.suggested.fields).length > 0) {
                // Non-destructive fill: only propose fields that are currently empty or missing
                const nonDestructiveFields: Record<string, string> = {};
                for (const [field, val] of Object.entries(first.suggested.fields)) {
                  const curVal = (first.current[field] ?? "").trim();
                  const nextVal = String(val ?? "").trim();
                  if (!nextVal) continue;
                  if (!curVal) {
                    nonDestructiveFields[field] = nextVal;
                  }
                }
                const changeCount = Object.keys(nonDestructiveFields).length;
                if (changeCount > 0) {
                  metadataUpdates.push({
                    itemKey: item.key,
                    fields: nonDestructiveFields,
                    source: first.suggested.source,
                  });
                  rep.metadataChangesCount = changeCount;
                  rep.metadataSource = first.suggested.source;
                }
              }
            } catch (err) {
              logger.debug(`Paper triage metadata audit warning for ${item.key}: ${formatZoteroError(err)}`);
            }
          }

          done += 1;
          await yieldToUi();
        }
      }

      // ── Stage 2: Local Scanned / Garbled PDF Vision OCR Detection ───────────
      if (options.detectScannedPdf && !controller.signal.aborted) {
        let done = 0;
        for (const item of items) {
          if (controller.signal.aborted) break;
          const rep = reportsByKey.get(item.key)!;
          input.onProgress({
            requestId: input.requestId,
            stage: "ocr_check",
            completedItems: done,
            totalItems: items.length,
            currentTitle: rep.title,
            message: `Checking PDF text quality (${done + 1}/${items.length}): ${rep.title}`,
          });

          if (!hasPdfAttachment(item)) {
            rep.ocrHint = "No PDF";
          } else {
            try {
              const ocrSnap = await pdfOcrManager.inspectPaperOcrStatus(
                input.win,
                item.key,
                libraryID,
                { signal: controller.signal },
              );
              if (ocrSnap?.needsOcr) {
                rep.scannedPdfSuspected = true;
                rep.ocrHint =
                  ocrSnap.reason === "garbled_math"
                    ? "Garbled text"
                    : ocrSnap.flaggedPages && ocrSnap.flaggedPages.length > 0
                      ? `${ocrSnap.flaggedPages.length} scanned p.`
                      : "Scanned PDF";
              } else if (ocrSnap && ocrSnap.cachedPageCount > 0) {
                rep.ocrHint = "OCR cached";
              } else {
                rep.ocrHint = "Text OK";
              }
            } catch (err) {
              logger.debug(`Paper triage OCR check warning for ${item.key}: ${formatZoteroError(err)}`);
            }
          }

          done += 1;
          await yieldToUi();
        }
      }

      // ── Stage 3: Prism Brief Generation (skips existing fresh briefs) ───────
      if (options.generateBriefs && !controller.signal.aborted) {
        let done = 0;
        for (const item of items) {
          if (controller.signal.aborted) break;
          const rep = reportsByKey.get(item.key)!;
          input.onProgress({
            requestId: input.requestId,
            stage: "briefs",
            completedItems: done,
            totalItems: items.length,
            currentTitle: rep.title,
            message: `Generating Prism Brief (${done + 1}/${items.length}): ${rep.title}`,
          });

          try {
            const existing = await paperBriefManager.loadCachedBrief(item);
            if (existing.brief && !existing.isStale) {
              rep.briefStatus = "skipped_existing";
            } else {
              // Enforce fail-closed Privacy Guardrail: protected items only use a local provider
              let overrideProviderId: string | undefined;
              let overrideModel: string | undefined;
              let blockedByPrivacy = false;

              if (rep.isProtected) {
                if (fastResolved?.isLocal) {
                  overrideProviderId = fastResolved.profile.id;
                  overrideModel = fastResolved.profile.model;
                } else if (localFallback) {
                  overrideProviderId = localFallback.profileId;
                  overrideModel = localFallback.model;
                } else {
                  blockedByPrivacy = true;
                }
              }

              if (blockedByPrivacy) {
                rep.briefStatus = "skipped_privacy";
              } else {
                const res = await paperBriefManager.generateBrief(input.win, item, {
                  overrideProviderId,
                  overrideModel,
                  modelsByProvider: input.modelsByProvider,
                  runtime: input.runtime,
                });
                if (res.ok && res.brief) {
                  rep.briefStatus = "generated";
                } else if (res.privacyBlocked || res.skippedAutoDueToPrivacy) {
                  rep.briefStatus = "skipped_privacy";
                } else if (!res.aborted) {
                  rep.briefStatus = "error";
                  rep.briefError = res.error ?? "Failed";
                }
              }
            }
          } catch (err) {
            rep.briefStatus = "error";
            rep.briefError = formatZoteroError(err);
          }

          done += 1;
          await yieldToUi();
        }
      }

      // ── Stage 4: Consistent Tags & Existing Collection Suggestions ──────────
      if (options.suggestTagsCollections && !controller.signal.aborted) {
        input.onProgress({
          requestId: input.requestId,
          stage: "taxonomy",
          completedItems: 0,
          totalItems: items.length,
          message: "Analyzing library tags & collections for consistent placement…",
        });

        try {
          const taxonomy = await libraryMutationManager.getLibraryTaxonomy(libraryID);
          const colNameByKey = new Map(taxonomy.collections.map((c) => [c.key, c.path || c.name]));

          const buildPaperInput = (item: Zotero.Item): PaperTriageTaxonomyPaperInput => {
            const title = String(item.getField?.("title") ?? "Untitled").trim() || "Untitled";
            const rawDate = String(item.getField?.("year") || item.getField?.("date") || "").trim();
            const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0];
            const venue = String(
              item.getField?.("publicationTitle") ||
                item.getField?.("proceedingsTitle") ||
                item.getField?.("conferenceName") ||
                "",
            ).trim();
            const abstractSnippet = String(item.getField?.("abstractNote") ?? "").trim();
            const existingTags = (item.getTags?.() ?? [])
              .map((t) => t.tag)
              .filter((t) => Boolean(t) && !t.startsWith("_ai_"));
            const existingCols: string[] = [];
            for (const cid of item.getCollections?.() ?? []) {
              const col = Zotero.Collections.get(cid);
              if (col && !col.deleted) {
                existingCols.push(colNameByKey.get(col.key) ?? col.name);
              }
            }
            return {
              itemKey: item.key,
              title,
              authors: getPaperAuthorsSummary(item) || undefined,
              year,
              venue: venue || undefined,
              abstractSnippet: abstractSnippet || undefined,
              existingTags,
              existingCollections: existingCols,
            };
          };

          // Partition items by Privacy Guardrail: protected items can ONLY go to a local model
          const protectedItems = items.filter((it) => reportsByKey.get(it.key)?.isProtected);
          const standardItems = items.filter((it) => !reportsByKey.get(it.key)?.isProtected);

          const runTaxonomyBatch = async (
            batchItems: Zotero.Item[],
            resolvedRoute: ReturnType<typeof paperBriefManager.resolveFastProfile>,
          ) => {
            if (batchItems.length === 0 || !resolvedRoute || controller.signal.aborted) return;
            const paperInputs = batchItems.map(buildPaperInput);
            const prompts = buildPaperTriageTaxonomyPrompt({
              papers: paperInputs,
              existingTags: taxonomy.tags,
              existingCollections: taxonomy.collections,
            });
            const streamRes = await streamChatCompletion({
              profile: resolvedRoute.profile,
              apiKey: resolvedRoute.apiKey,
              messages: [
                { role: "system", parts: [{ type: "text", text: prompts.system }] },
                { role: "user", parts: [{ type: "text", text: prompts.user }] },
              ],
              maxOutputTokens: 2048,
              maxTransientRetries: 2,
              signal: controller.signal,
              runtime: input.runtime,
            });
            const fullText = streamRes.text || "";
            const suggestions = parsePaperTriageTaxonomyResponse({
              rawText: fullText,
              papers: paperInputs,
              existingTags: taxonomy.tags,
              existingCollections: taxonomy.collections,
            });
            for (const sug of suggestions) {
              const rep = reportsByKey.get(sug.itemKey);
              if (!rep) continue;
              if (sug.addTags.length > 0) {
                tagChanges.push({
                  itemKey: sug.itemKey,
                  addTags: sug.addTags,
                  reason: sug.reason,
                });
                rep.suggestedTags = sug.addTags;
              }
              if (sug.addCollections.length > 0) {
                collectionAssignments.push({
                  itemKey: sug.itemKey,
                  addCollections: sug.addCollections.map((c) => c.key),
                  reason: sug.reason,
                });
                rep.suggestedCollections = sug.addCollections.map((c) => c.path || c.name);
              }
            }
          };

          if (fastResolved?.isLocal) {
            // Active/fast route is already local — safe for all items in a single batch!
            await runTaxonomyBatch(items, fastResolved);
          } else {
            if (standardItems.length > 0 && fastResolved) {
              await runTaxonomyBatch(standardItems, fastResolved);
            }
            if (protectedItems.length > 0 && localFallback) {
              const localResolved = paperBriefManager.resolveFastProfile({
                overrideProviderId: localFallback.profileId,
                overrideModel: localFallback.model,
                modelsByProvider: input.modelsByProvider,
              });
              if (localResolved && isLocalEndpointUrl(localResolved.profile.baseUrl)) {
                await runTaxonomyBatch(protectedItems, localResolved);
              }
            }
          }
        } catch (err) {
          if (!controller.signal.aborted) {
            logger.debug(`Paper triage taxonomy suggestion warning: ${formatZoteroError(err)}`);
          }
        }
      }

      // ── Stage 5: Consolidate into ONE Unified Atomic Approval Card ──────────
      input.onProgress({
        requestId: input.requestId,
        stage: "finalizing",
        completedItems: items.length,
        totalItems: items.length,
        message: "Preparing unified Preview & Approve card…",
      });

      const unifiedRes =
        metadataUpdates.length > 0 || tagChanges.length > 0 || collectionAssignments.length > 0
          ? await libraryMutationManager.proposeBatchTriage({
              libraryID,
              metadataUpdates,
              tagChanges,
              collectionAssignments,
            })
          : {};

      const reports = items.map((it) => reportsByKey.get(it.key)!);
      const proposal = unifiedRes.proposal;
      const markdownSummary = buildPaperTriageMarkdownReport({
        reports,
        options,
        cancelled: controller.signal.aborted,
        metadataDiffCount: proposal?.metadataDiffs?.length ?? 0,
        tagDiffCount: proposal?.tagDiffs?.length ?? 0,
        collectionDiffCount: proposal?.collectionDiffs?.length ?? 0,
      });

      return {
        requestId: input.requestId,
        cancelled: controller.signal.aborted,
        reports,
        ...(proposal ? { proposal } : {}),
        markdownSummary,
      };
    } catch (err) {
      logger.error(err, "Paper triage run failed");
      return {
        requestId: input.requestId,
        error: formatZoteroError(err),
        reports: [],
        markdownSummary: `Paper Triage failed: ${formatZoteroError(err)}`,
      };
    } finally {
      this.activeControllers.delete(input.requestId);
    }
  }
}

export const paperTriageManager = new PaperTriageManager();
