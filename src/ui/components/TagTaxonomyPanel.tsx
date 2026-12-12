import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  applyFacetPrefix,
  buildStarterAcademicTaxonomyConfig,
  buildTaxonomyFromHarvestedTags,
  clampFacetMaxSelections,
  clampMaxTagsPerPaper,
  countTaxonomyStats,
  DEFAULT_FACET_MAX_SELECTIONS,
  DEFAULT_MAX_TAGS_PER_PAPER,
  mergeTagTaxonomyConfigs,
  normalizeFacetPrefix,
  parseTagTaxonomyText,
  sanitizeTagTaxonomyConfig,
  serializeTagTaxonomyToJson,
  serializeTagTaxonomyToMarkdown,
  serializeTagTaxonomyToYaml,
  TAG_TAXONOMY_COLOR_PALETTE,
} from "../../core/tagTaxonomy";
import type {
  HarvestedLibraryTag,
  TagFacetSelectionMode,
  TagHygieneMergeReason,
  TagHygieneReport,
  TagHygieneUndoSnapshot,
  TagTaxonomyConfig,
  TagTaxonomyExportFormat,
  TagTaxonomyFacet,
  TagTaxonomyTagEntry,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SparklesIcon,
  TagIcon,
  TrashIcon,
  UndoIcon,
  UploadIcon,
} from "./Icons";
import { PrismSelect } from "./PrismSelect";

type TaxonomySubTab = "facets" | "harvest" | "hygiene";

interface TagTaxonomyPanelProps {
  config: TagTaxonomyConfig;
  harvestedTags: HarvestedLibraryTag[] | null;
  harvestLoading: boolean;
  harvestError: string | null;
  hygieneReport: TagHygieneReport | null;
  hygieneLoading: boolean;
  hygieneAiLoading: boolean;
  hygieneAiMeta: { mode?: "fast_llm" | "embedding"; model?: string; skippedProtected?: number } | null;
  hygieneError: string | null;
  hygieneApplying: boolean;
  hygieneNotice: { ok: boolean; message: string } | null;
  lastUndoSnapshot: TagHygieneUndoSnapshot | null;
  importedFileContent: { token: number; content: string } | null;
  fileNotice: { ok: boolean; message: string } | null;
  onSaveConfig: (next: TagTaxonomyConfig) => void;
  onHarvestLibraryTags: () => void;
  onScanHygiene: () => void;
  onRunAiSynonyms: (mode: "auto" | "fast_llm" | "embedding") => void;
  onApplyConsolidation: (merges: Array<{ sourceTags: string[]; targetTag: string }>) => void;
  onPruneOrphans: (tags: string[]) => void;
  onUndoConsolidation: (snapshotId: string) => void;
  onExportFile: (format: TagTaxonomyExportFormat, content: string) => void;
  onImportFile: () => void;
}

interface EditableTagRow {
  uid: string;
  tag: string;
  description: string;
  aliasesText: string;
}

function makeUid(): string {
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function TagTaxonomyPanel({
  config,
  harvestedTags,
  harvestLoading,
  harvestError,
  hygieneReport,
  hygieneLoading,
  hygieneAiLoading,
  hygieneAiMeta,
  hygieneError,
  hygieneApplying,
  hygieneNotice,
  lastUndoSnapshot,
  importedFileContent,
  fileNotice,
  onSaveConfig,
  onHarvestLibraryTags,
  onScanHygiene,
  onRunAiSynonyms,
  onApplyConsolidation,
  onPruneOrphans,
  onUndoConsolidation,
  onExportFile,
  onImportFile,
}: TagTaxonomyPanelProps): JSX.Element {
  const { t } = useI18n();
  const [subTab, setSubTab] = useState<TaxonomySubTab>("facets");

  // ── Facet Editor Modal state ─────────────────────────────────────────────
  const [facetModalOpen, setFacetModalOpen] = useState(false);
  const [editingFacetId, setEditingFacetId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftPrefix, setDraftPrefix] = useState("");
  const [draftDesc, setDraftDesc] = useState("");
  const [draftSelectionMode, setDraftSelectionMode] = useState<TagFacetSelectionMode>("multi");
  const [draftMaxSelections, setDraftMaxSelections] = useState<number>(DEFAULT_FACET_MAX_SELECTIONS);
  const [draftColor, setDraftColor] = useState<string>(TAG_TAXONOMY_COLOR_PALETTE[0]);
  const [draftRows, setDraftRows] = useState<EditableTagRow[]>([]);
  const [bulkAddText, setBulkAddText] = useState("");
  const [facetFormError, setFacetFormError] = useState<string | null>(null);

  // ── Import / Export Modal state ──────────────────────────────────────────
  const [ioModalOpen, setIoModalOpen] = useState(false);
  const [ioMode, setIoMode] = useState<"export" | "import">("export");
  const [exportFormat, setExportFormat] = useState<TagTaxonomyExportFormat>("yaml");
  const [copiedExport, setCopiedExport] = useState(false);
  const [importText, setImportText] = useState("");
  const [importMergeMode, setImportMergeMode] = useState<"merge" | "replace">("merge");
  const [importStatus, setImportStatus] = useState<{ ok: boolean; message: string } | null>(null);

  // ── Harvest sub-tab state ────────────────────────────────────────────────
  const [harvestFilter, setHarvestFilter] = useState("");
  const [selectedHarvestNames, setSelectedHarvestNames] = useState<Set<string>>(() => new Set());
  const [harvestTargetFacet, setHarvestTargetFacet] = useState<string>("__auto__");
  const [harvestImportedNotice, setHarvestImportedNotice] = useState<string | null>(null);

  // ── Hygiene sub-tab state ────────────────────────────────────────────────
  const [selectedMergeIds, setSelectedMergeIds] = useState<Set<string>>(() => new Set());
  const [targetOverrides, setTargetOverrides] = useState<Record<string, string>>({});
  const [selectedOrphans, setSelectedOrphans] = useState<Set<string>>(() => new Set());
  const [hygieneDetailTab, setHygieneDetailTab] = useState<"merges" | "orphans" | "unmapped">(
    "merges",
  );
  const [aiMode, setAiMode] = useState<"auto" | "fast_llm" | "embedding">("auto");

  const stats = useMemo(() => countTaxonomyStats(config), [config]);

  const canonicalLowerSet = useMemo(() => {
    const s = new Set<string>();
    for (const f of config.facets) {
      for (const entry of f.tags) {
        s.add(entry.tag.toLowerCase());
      }
    }
    return s;
  }, [config]);

  // Sync newly imported file content into the Import modal textarea
  useEffect(() => {
    if (!importedFileContent) return;
    setImportText(importedFileContent.content);
    setIoMode("import");
    setIoModalOpen(true);
    setImportStatus(null);
  }, [importedFileContent]);

  // Sync default selections whenever a fresh Hygiene report arrives
  useEffect(() => {
    if (!hygieneReport) return;
    setSelectedMergeIds(
      new Set(
        hygieneReport.mergeSuggestions.filter((m) => m.selected !== false).map((m) => m.id),
      ),
    );
    setTargetOverrides({});
    setSelectedOrphans(new Set());
  }, [hygieneReport]);

  // Escape handler obeying Gecko PrismSelect guardrail (close open dropdown before modal)
  useEffect(() => {
    if (!facetModalOpen && !ioModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector(".prism-select-menu")) return;
      e.preventDefault();
      e.stopPropagation();
      if (facetModalOpen) setFacetModalOpen(false);
      if (ioModalOpen) setIoModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [facetModalOpen, ioModalOpen]);

  // ── Facet Editor Actions ─────────────────────────────────────────────────
  const openAddFacetModal = () => {
    setEditingFacetId(null);
    setDraftName("");
    setDraftPrefix("");
    setDraftDesc("");
    setDraftSelectionMode("multi");
    setDraftMaxSelections(DEFAULT_FACET_MAX_SELECTIONS);
    setDraftColor(
      TAG_TAXONOMY_COLOR_PALETTE[config.facets.length % TAG_TAXONOMY_COLOR_PALETTE.length] ??
        TAG_TAXONOMY_COLOR_PALETTE[0],
    );
    setDraftRows([{ uid: makeUid(), tag: "", description: "", aliasesText: "" }]);
    setBulkAddText("");
    setFacetFormError(null);
    setFacetModalOpen(true);
  };

  const openEditFacetModal = (facet: TagTaxonomyFacet) => {
    setEditingFacetId(facet.id);
    setDraftName(facet.name);
    setDraftPrefix(facet.prefix ?? "");
    setDraftDesc(facet.description ?? "");
    setDraftSelectionMode(facet.selectionMode);
    setDraftMaxSelections(facet.maxSelections);
    setDraftColor(facet.color ?? TAG_TAXONOMY_COLOR_PALETTE[0]);
    setDraftRows(
      facet.tags.length > 0
        ? facet.tags.map((entry) => ({
            uid: makeUid(),
            tag: entry.tag,
            description: entry.description ?? "",
            aliasesText: (entry.aliases ?? []).join(", "),
          }))
        : [{ uid: makeUid(), tag: "", description: "", aliasesText: "" }],
    );
    setBulkAddText("");
    setFacetFormError(null);
    setFacetModalOpen(true);
  };

  const handleBulkAddTags = () => {
    const tokens = bulkAddText
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;
    const normPrefix = normalizeFacetPrefix(draftPrefix);
    setDraftRows((prev) => {
      const existingLower = new Set(prev.map((r) => r.tag.trim().toLowerCase()).filter(Boolean));
      const next = prev.filter((r) => r.tag.trim() || r.description.trim() || r.aliasesText.trim());
      for (const tok of tokens) {
        const finalTag = applyFacetPrefix(normPrefix, tok);
        if (!finalTag || existingLower.has(finalTag.toLowerCase())) continue;
        existingLower.add(finalTag.toLowerCase());
        next.push({ uid: makeUid(), tag: finalTag, description: "", aliasesText: "" });
      }
      return next.length > 0
        ? next
        : [{ uid: makeUid(), tag: "", description: "", aliasesText: "" }];
    });
    setBulkAddText("");
  };

  const handleSaveFacet = () => {
    const trimmedName = draftName.trim();
    if (!trimmedName) {
      setFacetFormError(t("tagTaxonomy.facetNameRequired"));
      return;
    }
    const normPrefix = normalizeFacetPrefix(draftPrefix);
    const entries: TagTaxonomyTagEntry[] = [];
    const seen = new Set<string>();
    for (const row of draftRows) {
      const tagStr = applyFacetPrefix(normPrefix, row.tag);
      if (!tagStr || seen.has(tagStr.toLowerCase())) continue;
      seen.add(tagStr.toLowerCase());
      const aliases = row.aliasesText
        .split(/[,;]+/)
        .map((a) => a.trim())
        .filter((a) => Boolean(a) && a.toLowerCase() !== tagStr.toLowerCase());
      entries.push({
        tag: tagStr,
        ...(row.description.trim() ? { description: row.description.trim() } : {}),
        ...(aliases.length > 0 ? { aliases } : {}),
      });
    }

    const nextFacet: TagTaxonomyFacet = {
      id:
        editingFacetId ??
        `facet-${trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28) || Date.now()}`,
      name: trimmedName,
      ...(normPrefix ? { prefix: normPrefix } : {}),
      ...(draftDesc.trim() ? { description: draftDesc.trim() } : {}),
      selectionMode: draftSelectionMode,
      maxSelections: clampFacetMaxSelections(draftMaxSelections, draftSelectionMode),
      color: draftColor,
      tags: entries,
    };

    const nextFacets = editingFacetId
      ? config.facets.map((f) => (f.id === editingFacetId ? nextFacet : f))
      : [...config.facets, nextFacet];

    onSaveConfig(
      sanitizeTagTaxonomyConfig({
        ...config,
        facets: nextFacets,
        updatedAt: Date.now(),
      }),
    );
    setFacetModalOpen(false);
  };

  const handleDeleteFacet = (facetId: string) => {
    onSaveConfig(
      sanitizeTagTaxonomyConfig({
        ...config,
        facets: config.facets.filter((f) => f.id !== facetId),
        updatedAt: Date.now(),
      }),
    );
  };

  const handleLoadStarterTemplate = () => {
    const starter = buildStarterAcademicTaxonomyConfig();
    const next =
      config.facets.length === 0 ? starter : mergeTagTaxonomyConfigs(config, starter);
    onSaveConfig(next);
  };

  // ── Export / Import Helpers ──────────────────────────────────────────────
  const exportedText = useMemo(() => {
    if (exportFormat === "json") return serializeTagTaxonomyToJson(config);
    if (exportFormat === "markdown") return serializeTagTaxonomyToMarkdown(config);
    return serializeTagTaxonomyToYaml(config);
  }, [config, exportFormat]);

  const parsedImportPreview = useMemo(() => {
    if (!importText.trim()) return null;
    return parseTagTaxonomyText(importText);
  }, [importText]);

  const handleCopyExport = () => {
    try {
      void navigator.clipboard?.writeText(exportedText);
      setCopiedExport(true);
      setTimeout(() => setCopiedExport(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleApplyImport = () => {
    const parsed = parseTagTaxonomyText(importText);
    if (!parsed.ok) {
      setImportStatus({ ok: false, message: parsed.error });
      return;
    }
    const next =
      importMergeMode === "merge"
        ? mergeTagTaxonomyConfigs(config, parsed.config)
        : parsed.config;
    onSaveConfig(next);
    const nextStats = countTaxonomyStats(next);
    setImportStatus({
      ok: true,
      message: t("tagTaxonomy.importSuccess", {
        facets: nextStats.facetCount,
        tags: nextStats.tagCount,
      }),
    });
    setTimeout(() => setIoModalOpen(false), 700);
  };

  // ── Harvest Helpers ──────────────────────────────────────────────────────
  const filteredHarvestTags = useMemo(() => {
    const list = harvestedTags ?? [];
    const q = harvestFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((item) => item.name.toLowerCase().includes(q));
  }, [harvestedTags, harvestFilter]);

  const maxHarvestCount = useMemo(
    () => Math.max(1, ...(harvestedTags ?? []).map((h) => h.count)),
    [harvestedTags],
  );

  const toggleHarvestTag = (name: string) => {
    setSelectedHarvestNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleSelectTopHarvest = (limit: number) => {
    const candidates = filteredHarvestTags
      .filter((item) => !canonicalLowerSet.has(item.name.toLowerCase()))
      .slice(0, limit);
    setSelectedHarvestNames(new Set(candidates.map((c) => c.name)));
  };

  const handleImportHarvested = () => {
    if (selectedHarvestNames.size === 0 || !harvestedTags) return;
    const picked = harvestedTags.filter((item) => selectedHarvestNames.has(item.name));
    const next = buildTaxonomyFromHarvestedTags(picked, {
      groupByPrefix: harvestTargetFacet === "__auto__",
      existingConfig: config,
      targetFacetId: harvestTargetFacet !== "__auto__" ? harvestTargetFacet : undefined,
    });
    onSaveConfig(next);
    setHarvestImportedNotice(
      t("tagTaxonomy.harvestImportedNotice", { count: picked.length }),
    );
    setSelectedHarvestNames(new Set());
    setTimeout(() => setHarvestImportedNotice(null), 3500);
  };

  // ── Hygiene Helpers ──────────────────────────────────────────────────────
  const toggleMergeId = (id: string) => {
    setSelectedMergeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleOrphanName = (name: string) => {
    setSelectedOrphans((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleApplySelectedMerges = () => {
    if (!hygieneReport) return;
    const merges = hygieneReport.mergeSuggestions
      .filter((m) => selectedMergeIds.has(m.id))
      .map((m) => ({
        sourceTags: m.sourceTags.map((s) => s.name),
        targetTag: (targetOverrides[m.id] ?? m.targetTag).trim() || m.targetTag,
      }))
      .filter((m) => m.sourceTags.length > 0 && Boolean(m.targetTag));
    if (merges.length === 0) return;
    onApplyConsolidation(merges);
  };

  const handlePromoteUnmappedTag = (tag: HarvestedLibraryTag) => {
    const next = buildTaxonomyFromHarvestedTags([tag], {
      groupByPrefix: true,
      existingConfig: config,
    });
    onSaveConfig(next);
  };

  const liveUnmappedTags = useMemo(
    () =>
      (hygieneReport?.unmappedTags ?? []).filter(
        (u) => !canonicalLowerSet.has(u.name.toLowerCase()),
      ),
    [hygieneReport, canonicalLowerSet],
  );

  const renderMergeReasonLabel = (reason: TagHygieneMergeReason): string => {
    switch (reason) {
      case "taxonomy_alias":
        return t("tagTaxonomy.hygieneReasonAlias");
      case "case_punctuation":
        return t("tagTaxonomy.hygieneReasonCase");
      case "singular_plural":
        return t("tagTaxonomy.hygieneReasonPlural");
      case "ai_semantic":
        return t("tagTaxonomy.hygieneReasonAi");
    }
  };

  return (
    <div class="prism-settings-section" data-setting-id="general-tag-taxonomy">
      <div class="prism-section-label">{t("tagTaxonomy.sectionTitle")}</div>
      <div class="prism-appearance-card prism-taxonomy-card">
        {/* Top summary & global controls */}
        <div class="prism-taxonomy-header">
          <div class="prism-taxonomy-header-info">
            <span class="prism-field-hint">{t("tagTaxonomy.sectionSubtitle")}</span>
            <div class="prism-taxonomy-stats-pills">
              <span class="prism-taxonomy-stat-pill">
                <TagIcon size={11} />
                <span>
                  {t("tagTaxonomy.statsSummary", {
                    facets: stats.facetCount,
                    tags: stats.tagCount,
                    aliases: stats.aliasCount,
                  })}
                </span>
              </span>
              <span
                class={`prism-taxonomy-stat-pill ${config.strictMode ? "is-strict" : "is-flexible"}`}
              >
                {config.strictMode ? t("tagTaxonomy.modeStrict") : t("tagTaxonomy.modeFlexible")}
              </span>
            </div>
          </div>

          <div class="prism-taxonomy-header-actions">
            <button
              type="button"
              class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
              onClick={() => {
                setIoMode("export");
                setImportStatus(null);
                setIoModalOpen(true);
              }}
            >
              <UploadIcon size={12} />
              <span>{t("tagTaxonomy.importExportBtn")}</span>
            </button>
            <button
              type="button"
              class="prism-btn-primary prism-btn-inline-icon prism-btn-compact"
              onClick={openAddFacetModal}
            >
              <PlusIcon size={12} />
              <span>{t("tagTaxonomy.addFacetBtn")}</span>
            </button>
          </div>
        </div>

        {/* Strict Mode & Max Tags Per Paper inline row */}
        <div class="prism-taxonomy-policy-bar">
          <label class="prism-taxonomy-strict-toggle">
            <span class="prism-toggle-switch">
              <input
                type="checkbox"
                checked={config.strictMode}
                onChange={(e) =>
                  onSaveConfig({
                    ...config,
                    strictMode: (e.currentTarget as HTMLInputElement).checked,
                    updatedAt: Date.now(),
                  })
                }
              />
              <span class="prism-toggle-track" aria-hidden="true" />
            </span>
            <span class="prism-taxonomy-strict-copy">
              <strong>{t("tagTaxonomy.strictModeLabel")}</strong>
              <span class="prism-field-hint">{t("tagTaxonomy.strictModeHint")}</span>
            </span>
          </label>

          <div class="prism-field prism-taxonomy-max-field">
            <span class="prism-taxonomy-max-label">{t("tagTaxonomy.maxPerPaperLabel")}</span>
            <PrismSelect
              size="sm"
              value={String(config.maxTagsPerPaper ?? DEFAULT_MAX_TAGS_PER_PAPER)}
              ariaLabel={t("tagTaxonomy.maxPerPaperLabel")}
              options={[3, 4, 5, 6, 8, 10, 12, 15].map((n) => ({
                value: String(n),
                label: String(n),
              }))}
              onChange={(val) =>
                onSaveConfig({
                  ...config,
                  maxTagsPerPaper: clampMaxTagsPerPaper(Number(val)),
                  updatedAt: Date.now(),
                })
              }
            />
          </div>
        </div>

        {/* Segmented Sub-tabs */}
        <div class="prism-taxonomy-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "facets"}
            class={`prism-taxonomy-tab ${subTab === "facets" ? "is-active" : ""}`}
            onClick={() => setSubTab("facets")}
          >
            {t("tagTaxonomy.tabFacets", { count: stats.facetCount })}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "harvest"}
            class={`prism-taxonomy-tab ${subTab === "harvest" ? "is-active" : ""}`}
            onClick={() => {
              setSubTab("harvest");
              if (!harvestedTags && !harvestLoading) onHarvestLibraryTags();
            }}
          >
            {t("tagTaxonomy.tabHarvest")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "hygiene"}
            class={`prism-taxonomy-tab ${subTab === "hygiene" ? "is-active" : ""}`}
            onClick={() => {
              setSubTab("hygiene");
              if (!hygieneReport && !hygieneLoading) onScanHygiene();
            }}
          >
            {t("tagTaxonomy.tabHygiene")}
            {hygieneReport && hygieneReport.mergeSuggestions.length > 0 && (
              <span class="prism-taxonomy-tab-badge">
                {hygieneReport.mergeSuggestions.length}
              </span>
            )}
          </button>
        </div>

        {/* ── SUB-TAB 1: Structured Facets & Vocabulary ──────────────────── */}
        {subTab === "facets" && (
          <div class="prism-taxonomy-pane">
            {config.facets.length === 0 ? (
              <div class="prism-taxonomy-empty">
                <p class="prism-field-hint">{t("tagTaxonomy.emptyDesc")}</p>
                <div class="prism-taxonomy-empty-btns">
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-inline-icon prism-btn-compact"
                    onClick={() => {
                      setSubTab("harvest");
                      onHarvestLibraryTags();
                    }}
                  >
                    <DownloadIcon size={12} />
                    <span>{t("tagTaxonomy.harvestQuickBtn")}</span>
                  </button>
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
                    onClick={handleLoadStarterTemplate}
                  >
                    <SparklesIcon size={12} />
                    <span>{t("tagTaxonomy.loadStarterBtn")}</span>
                  </button>
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
                    onClick={openAddFacetModal}
                  >
                    <PlusIcon size={12} />
                    <span>{t("tagTaxonomy.addFacetBtn")}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div class="prism-taxonomy-facet-list">
                {config.facets.map((facet) => (
                  <div
                    key={facet.id}
                    class="prism-taxonomy-facet-card"
                    style={{ borderLeftColor: facet.color || "#3b82f6" }}
                  >
                    <div class="prism-taxonomy-facet-head">
                      <div class="prism-taxonomy-facet-title-row">
                        <span
                          class="prism-taxonomy-facet-dot"
                          style={{ backgroundColor: facet.color || "#3b82f6" }}
                        />
                        <strong class="prism-taxonomy-facet-name">{facet.name}</strong>
                        {facet.prefix && (
                          <code class="prism-taxonomy-prefix-badge">{facet.prefix}</code>
                        )}
                        <span class="prism-taxonomy-policy-badge">
                          {facet.selectionMode === "single"
                            ? t("tagTaxonomy.policySingle")
                            : t("tagTaxonomy.policyMulti", { max: facet.maxSelections })}
                        </span>
                        <span class="prism-taxonomy-count-badge">
                          {t("tagTaxonomy.tagCountBadge", { count: facet.tags.length })}
                        </span>
                      </div>
                      <div class="prism-taxonomy-facet-actions">
                        <button
                          type="button"
                          class="prism-icon-btn prism-icon-btn-sm"
                          title={t("common.edit")}
                          aria-label={`${t("common.edit")} ${facet.name}`}
                          onClick={() => openEditFacetModal(facet)}
                        >
                          <EditIcon size={12} />
                        </button>
                        <button
                          type="button"
                          class="prism-icon-btn prism-icon-btn-sm is-danger"
                          title={t("common.delete")}
                          aria-label={`${t("common.delete")} ${facet.name}`}
                          onClick={() => handleDeleteFacet(facet.id)}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </div>

                    {facet.description && (
                      <div class="prism-taxonomy-facet-desc">{facet.description}</div>
                    )}

                    <div class="prism-taxonomy-tag-chips">
                      {facet.tags.length === 0 ? (
                        <span class="prism-field-hint">{t("tagTaxonomy.noTagsInFacet")}</span>
                      ) : (
                        facet.tags.map((entry) => (
                          <span
                            key={entry.tag}
                            class="prism-taxonomy-tag-chip"
                            title={
                              [
                                entry.description,
                                entry.aliases?.length
                                  ? `${t("tagTaxonomy.aliasesShort")}: ${entry.aliases.join(", ")}`
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ") || entry.tag
                            }
                          >
                            <span class="prism-taxonomy-tag-chip-name">{entry.tag}</span>
                            {entry.aliases && entry.aliases.length > 0 && (
                              <span class="prism-taxonomy-tag-chip-alias">
                                +{entry.aliases.length}
                              </span>
                            )}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── SUB-TAB 2: Zero-LLM Harvest from Library ───────────────────── */}
        {subTab === "harvest" && (
          <div class="prism-taxonomy-pane">
            <div class="prism-taxonomy-harvest-toolbar">
              <div class="prism-taxonomy-search-wrap">
                <SearchIcon size={12} />
                <input
                  type="text"
                  class="prism-input prism-input-sm"
                  value={harvestFilter}
                  placeholder={t("tagTaxonomy.harvestSearchPlaceholder")}
                  onInput={(e) => setHarvestFilter((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
                disabled={harvestLoading}
                onClick={onHarvestLibraryTags}
              >
                <RefreshIcon size={12} />
                <span>
                  {harvestLoading
                    ? t("tagTaxonomy.harvestScanning")
                    : t("tagTaxonomy.harvestScanBtn")}
                </span>
              </button>
            </div>

            {harvestError && <div class="prism-taxonomy-notice is-err">{harvestError}</div>}
            {harvestImportedNotice && (
              <div class="prism-taxonomy-notice is-ok">{harvestImportedNotice}</div>
            )}

            {harvestedTags && harvestedTags.length > 0 ? (
              <>
                <div class="prism-taxonomy-harvest-actions">
                  <div class="prism-taxonomy-harvest-quick-select">
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => handleSelectTopHarvest(25)}
                    >
                      {t("tagTaxonomy.harvestSelectTop", { count: 25 })}
                    </button>
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => handleSelectTopHarvest(filteredHarvestTags.length)}
                    >
                      {t("tagTaxonomy.harvestSelectUnmapped")}
                    </button>
                    {selectedHarvestNames.size > 0 && (
                      <button
                        type="button"
                        class="prism-link-btn"
                        onClick={() => setSelectedHarvestNames(new Set())}
                      >
                        {t("tagTaxonomy.clearSelection")}
                      </button>
                    )}
                  </div>

                  <div class="prism-taxonomy-harvest-dest">
                    <div class="prism-field">
                      <PrismSelect
                        size="sm"
                        value={harvestTargetFacet}
                        ariaLabel={t("tagTaxonomy.harvestDestLabel")}
                        options={[
                          { value: "__auto__", label: t("tagTaxonomy.harvestAutoGroup") },
                          ...config.facets.map((f) => ({
                            value: f.id,
                            label: `${f.name}${f.prefix ? ` (${f.prefix})` : ""}`,
                          })),
                        ]}
                        onChange={(val) => setHarvestTargetFacet(val)}
                      />
                    </div>
                    <button
                      type="button"
                      class="prism-btn-primary prism-btn-compact"
                      disabled={selectedHarvestNames.size === 0}
                      onClick={handleImportHarvested}
                    >
                      {t("tagTaxonomy.harvestImportBtn", { count: selectedHarvestNames.size })}
                    </button>
                  </div>
                </div>

                <div class="prism-taxonomy-harvest-list">
                  {filteredHarvestTags.slice(0, 200).map((item) => {
                    const inTax = canonicalLowerSet.has(item.name.toLowerCase());
                    const checked = selectedHarvestNames.has(item.name);
                    const pct = Math.max(4, Math.round((item.count / maxHarvestCount) * 100));
                    return (
                      <label
                        key={item.name}
                        class={`prism-taxonomy-harvest-row ${inTax ? "is-in-taxonomy" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleHarvestTag(item.name)}
                        />
                        <span class="prism-taxonomy-harvest-name">{item.name}</span>
                        <span class="prism-taxonomy-harvest-bar-wrap" aria-hidden="true">
                          <span class="prism-taxonomy-harvest-bar" style={{ width: `${pct}%` }} />
                        </span>
                        <span class="prism-taxonomy-harvest-count">{item.count}</span>
                        {inTax && (
                          <span class="prism-taxonomy-mini-badge is-ok">
                            {t("tagTaxonomy.inTaxonomyBadge")}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </>
            ) : (
              !harvestLoading && (
                <div class="prism-taxonomy-empty">
                  <p class="prism-field-hint">{t("tagTaxonomy.harvestEmpty")}</p>
                </div>
              )
            )}
          </div>
        )}

        {/* ── SUB-TAB 3: Tag Hygiene & Synonym Consolidation ─────────────── */}
        {subTab === "hygiene" && (
          <div class="prism-taxonomy-pane">
            <div class="prism-taxonomy-hygiene-toolbar">
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
                disabled={hygieneLoading || hygieneAiLoading}
                onClick={onScanHygiene}
              >
                <RefreshIcon size={12} />
                <span>
                  {hygieneLoading
                    ? t("tagTaxonomy.hygieneScanning")
                    : t("tagTaxonomy.hygieneScanOfflineBtn")}
                </span>
              </button>

              <div class="prism-taxonomy-hygiene-ai-group">
                <div class="prism-field">
                  <PrismSelect
                    size="sm"
                    value={aiMode}
                    ariaLabel={t("tagTaxonomy.hygieneAiModeLabel")}
                    options={[
                      { value: "auto", label: t("tagTaxonomy.hygieneAiAuto") },
                      { value: "fast_llm", label: t("tagTaxonomy.hygieneAiFastLlm") },
                      { value: "embedding", label: t("tagTaxonomy.hygieneAiEmbedding") },
                    ]}
                    onChange={(v) => setAiMode(v as "auto" | "fast_llm" | "embedding")}
                  />
                </div>
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-inline-icon prism-btn-compact"
                  disabled={hygieneLoading || hygieneAiLoading || hygieneApplying}
                  onClick={() => onRunAiSynonyms(aiMode)}
                >
                  <SparklesIcon size={12} />
                  <span>
                    {hygieneAiLoading
                      ? t("tagTaxonomy.hygieneAiRunning")
                      : t("tagTaxonomy.hygieneAiBtn")}
                  </span>
                </button>
              </div>
            </div>

            {hygieneError && <div class="prism-taxonomy-notice is-err">{hygieneError}</div>}
            {hygieneAiMeta?.model && (
              <div class="prism-taxonomy-notice is-info">
                {t("tagTaxonomy.hygieneAiCompleted", { model: hygieneAiMeta.model })}
                {hygieneAiMeta.skippedProtected ? (
                  <>
                    {" · "}
                    {t("tagTaxonomy.hygieneAiSkippedProtected", {
                      count: hygieneAiMeta.skippedProtected,
                    })}
                  </>
                ) : null}
              </div>
            )}

            {/* 1-click Undo Banner after consolidation or orphan prune */}
            {lastUndoSnapshot && (
              <div class="prism-taxonomy-undo-banner">
                <div class="prism-taxonomy-undo-text">
                  <CheckIcon size={13} />
                  <span>{lastUndoSnapshot.description}</span>
                </div>
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
                  disabled={hygieneApplying}
                  onClick={() => onUndoConsolidation(lastUndoSnapshot.snapshotId)}
                >
                  <UndoIcon size={12} />
                  <span>{t("approval.undo")}</span>
                </button>
              </div>
            )}
            {hygieneNotice && !lastUndoSnapshot && (
              <div class={`prism-taxonomy-notice ${hygieneNotice.ok ? "is-ok" : "is-err"}`}>
                {hygieneNotice.message}
              </div>
            )}

            {hygieneReport && (
              <>
                <div class="prism-taxonomy-kpi-grid">
                  <div class="prism-taxonomy-kpi">
                    <span class="prism-taxonomy-kpi-val">{hygieneReport.totalTags}</span>
                    <span class="prism-taxonomy-kpi-label">{t("tagTaxonomy.kpiTotalTags")}</span>
                  </div>
                  <button
                    type="button"
                    class={`prism-taxonomy-kpi is-interactive ${hygieneDetailTab === "unmapped" ? "is-active" : ""}`}
                    onClick={() => setHygieneDetailTab("unmapped")}
                  >
                    <span class="prism-taxonomy-kpi-val">
                      {stats.tagCount > 0 ? `${hygieneReport.taxonomyCoveragePct}%` : "—"}
                    </span>
                    <span class="prism-taxonomy-kpi-label">{t("tagTaxonomy.kpiCoverage")}</span>
                  </button>
                  <button
                    type="button"
                    class={`prism-taxonomy-kpi is-interactive ${hygieneDetailTab === "merges" ? "is-active" : ""}`}
                    onClick={() => setHygieneDetailTab("merges")}
                  >
                    <span class="prism-taxonomy-kpi-val">
                      {hygieneReport.mergeSuggestions.length}
                    </span>
                    <span class="prism-taxonomy-kpi-label">{t("tagTaxonomy.kpiMerges")}</span>
                  </button>
                  <button
                    type="button"
                    class={`prism-taxonomy-kpi is-interactive ${hygieneDetailTab === "orphans" ? "is-active" : ""}`}
                    onClick={() => setHygieneDetailTab("orphans")}
                  >
                    <span class="prism-taxonomy-kpi-val">{hygieneReport.orphanTags.length}</span>
                    <span class="prism-taxonomy-kpi-label">{t("tagTaxonomy.kpiOrphans")}</span>
                  </button>
                </div>

                <div class="prism-taxonomy-subpills">
                  <button
                    type="button"
                    class={`prism-taxonomy-subpill ${hygieneDetailTab === "merges" ? "is-active" : ""}`}
                    onClick={() => setHygieneDetailTab("merges")}
                  >
                    {t("tagTaxonomy.hygieneTabMerges", {
                      count: hygieneReport.mergeSuggestions.length,
                    })}
                  </button>
                  <button
                    type="button"
                    class={`prism-taxonomy-subpill ${hygieneDetailTab === "orphans" ? "is-active" : ""}`}
                    onClick={() => setHygieneDetailTab("orphans")}
                  >
                    {t("tagTaxonomy.hygieneTabOrphans", {
                      count: hygieneReport.orphanTags.length,
                    })}
                  </button>
                  <button
                    type="button"
                    class={`prism-taxonomy-subpill ${hygieneDetailTab === "unmapped" ? "is-active" : ""}`}
                    onClick={() => setHygieneDetailTab("unmapped")}
                  >
                    {t("tagTaxonomy.hygieneTabUnmapped", {
                      count: liveUnmappedTags.length,
                    })}
                  </button>
                </div>

                {hygieneDetailTab === "merges" && (
                  <div class="prism-taxonomy-hygiene-list">
                    {hygieneReport.mergeSuggestions.length === 0 ? (
                      <div class="prism-taxonomy-empty">
                        <p class="prism-field-hint">{t("tagTaxonomy.hygieneNoMerges")}</p>
                      </div>
                    ) : (
                      <>
                        {hygieneReport.mergeSuggestions.map((m) => {
                          const checked = selectedMergeIds.has(m.id);
                          const targetVal = targetOverrides[m.id] ?? m.targetTag;
                          return (
                            <div
                              key={m.id}
                              class={`prism-taxonomy-merge-card ${checked ? "is-selected" : ""}`}
                            >
                              <div class="prism-taxonomy-merge-top">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={hygieneApplying}
                                  onChange={() => toggleMergeId(m.id)}
                                />
                                <span class={`prism-taxonomy-reason-badge is-${m.reason}`}>
                                  {renderMergeReasonLabel(m.reason)}
                                </span>
                                <span class="prism-taxonomy-affected-badge">
                                  {t("tagTaxonomy.hygieneAffectedCount", {
                                    count: m.affectedItemEstimate,
                                  })}
                                </span>
                              </div>
                              <div class="prism-taxonomy-merge-flow">
                                <div class="prism-taxonomy-merge-sources">
                                  {m.sourceTags.map((s) => (
                                    <span key={s.name} class="prism-taxonomy-merge-src">
                                      {s.name} <em>({s.count})</em>
                                    </span>
                                  ))}
                                </div>
                                <span class="prism-taxonomy-merge-arrow" aria-hidden="true">
                                  →
                                </span>
                                <input
                                  type="text"
                                  class="prism-input prism-input-sm prism-taxonomy-merge-target"
                                  value={targetVal}
                                  disabled={hygieneApplying}
                                  aria-label={t("tagTaxonomy.hygieneTargetTagAria")}
                                  onInput={(e) =>
                                    setTargetOverrides((prev) => ({
                                      ...prev,
                                      [m.id]: (e.currentTarget as HTMLInputElement).value,
                                    }))
                                  }
                                />
                              </div>
                              <div class="prism-taxonomy-merge-rationale">{m.rationale}</div>
                            </div>
                          );
                        })}

                        <div class="prism-taxonomy-hygiene-footer">
                          <span class="prism-field-hint">
                            {t("tagTaxonomy.hygieneUndoAssurance")}
                          </span>
                          <button
                            type="button"
                            class="prism-btn-primary prism-btn-compact"
                            disabled={selectedMergeIds.size === 0 || hygieneApplying}
                            onClick={handleApplySelectedMerges}
                          >
                            {hygieneApplying
                              ? t("approval.applying")
                              : t("tagTaxonomy.hygieneApplyMergesBtn", {
                                  count: selectedMergeIds.size,
                                })}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {hygieneDetailTab === "orphans" && (
                  <div class="prism-taxonomy-hygiene-list">
                    {hygieneReport.orphanTags.length === 0 ? (
                      <div class="prism-taxonomy-empty">
                        <p class="prism-field-hint">{t("tagTaxonomy.hygieneNoOrphans")}</p>
                      </div>
                    ) : (
                      <>
                        <div class="prism-taxonomy-orphan-chips">
                          {hygieneReport.orphanTags.slice(0, 150).map((o) => {
                            const checked = selectedOrphans.has(o.name);
                            return (
                              <label
                                key={o.name}
                                class={`prism-taxonomy-orphan-chip ${checked ? "is-selected" : ""}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={hygieneApplying}
                                  onChange={() => toggleOrphanName(o.name)}
                                />
                                <span>{o.name}</span>
                                {o.inTaxonomy && (
                                  <span class="prism-taxonomy-mini-badge is-ok">
                                    {t("tagTaxonomy.inTaxonomyBadge")}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                        <div class="prism-taxonomy-hygiene-footer">
                          <span class="prism-field-hint">
                            {t("tagTaxonomy.hygieneOrphanHint")}
                          </span>
                          <button
                            type="button"
                            class="prism-btn-secondary prism-btn-compact is-danger"
                            disabled={selectedOrphans.size === 0 || hygieneApplying}
                            onClick={() => onPruneOrphans(Array.from(selectedOrphans))}
                          >
                            {t("tagTaxonomy.hygienePruneOrphansBtn", {
                              count: selectedOrphans.size,
                            })}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {hygieneDetailTab === "unmapped" && (
                  <div class="prism-taxonomy-hygiene-list">
                    {liveUnmappedTags.length === 0 ? (
                      <div class="prism-taxonomy-empty">
                        <p class="prism-field-hint">
                          {stats.tagCount === 0
                            ? t("tagTaxonomy.hygieneNoTaxonomyYet")
                            : t("tagTaxonomy.hygieneAllMapped")}
                        </p>
                      </div>
                    ) : (
                      <div class="prism-taxonomy-unmapped-list">
                        {liveUnmappedTags.slice(0, 100).map((u) => (
                          <div key={u.name} class="prism-taxonomy-unmapped-row">
                            <span class="prism-taxonomy-harvest-name">{u.name}</span>
                            <span class="prism-taxonomy-harvest-count">{u.count}</span>
                            <button
                              type="button"
                              class="prism-btn-secondary prism-btn-compact"
                              onClick={() => handlePromoteUnmappedTag(u)}
                            >
                              + {t("tagTaxonomy.promoteToTaxonomyBtn")}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* ── Centered Facet Add/Edit Modal (Gecko-safe: no steady-state transform) ── */}
      {facetModalOpen && (
        <div
          class="prism-settings-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setFacetModalOpen(false);
          }}
        >
          <div
            class="prism-settings-modal prism-taxonomy-modal"
            role="dialog"
            aria-modal="true"
            aria-label={
              editingFacetId
                ? t("tagTaxonomy.editFacetTitle")
                : t("tagTaxonomy.addFacetTitle")
            }
          >
            <div class="prism-settings-modal-head">
              <div class="prism-settings-modal-head-main">
                <span class="prism-settings-modal-icon">
                  <TagIcon size={14} />
                </span>
                <h3 class="prism-settings-modal-title">
                  {editingFacetId
                    ? t("tagTaxonomy.editFacetTitle")
                    : t("tagTaxonomy.addFacetTitle")}
                </h3>
              </div>
              <button
                type="button"
                class="prism-settings-modal-close"
                aria-label={t("common.close")}
                onClick={() => setFacetModalOpen(false)}
              >
                <CloseIcon size={14} />
              </button>
            </div>

            <div class="prism-settings-modal-body prism-taxonomy-modal-body">
              <div class="prism-taxonomy-form-grid">
                <div class="prism-field">
                  <span class="prism-field-label">{t("tagTaxonomy.facetNameLabel")}</span>
                  <input
                    type="text"
                    class="prism-input"
                    value={draftName}
                    placeholder={t("tagTaxonomy.facetNamePlaceholder")}
                    onInput={(e) => setDraftName((e.currentTarget as HTMLInputElement).value)}
                  />
                </div>
                <div class="prism-field">
                  <span class="prism-field-label">{t("tagTaxonomy.facetPrefixLabel")}</span>
                  <input
                    type="text"
                    class="prism-input"
                    value={draftPrefix}
                    placeholder="method/"
                    onInput={(e) => setDraftPrefix((e.currentTarget as HTMLInputElement).value)}
                  />
                </div>
              </div>

              <div class="prism-field">
                <span class="prism-field-label">{t("tagTaxonomy.facetDescLabel")}</span>
                <input
                  type="text"
                  class="prism-input"
                  value={draftDesc}
                  placeholder={t("tagTaxonomy.facetDescPlaceholder")}
                  onInput={(e) => setDraftDesc((e.currentTarget as HTMLInputElement).value)}
                />
              </div>

              <div class="prism-taxonomy-form-grid">
                <div class="prism-field">
                  <span class="prism-field-label">{t("tagTaxonomy.selectionPolicyLabel")}</span>
                  <PrismSelect
                    size="sm"
                    value={draftSelectionMode}
                    ariaLabel={t("tagTaxonomy.selectionPolicyLabel")}
                    options={[
                      { value: "multi", label: t("tagTaxonomy.selectionMultiLabel") },
                      { value: "single", label: t("tagTaxonomy.selectionSingleLabel") },
                    ]}
                    onChange={(v) => setDraftSelectionMode(v as TagFacetSelectionMode)}
                  />
                </div>
                {draftSelectionMode === "multi" && (
                  <div class="prism-field">
                    <span class="prism-field-label">{t("tagTaxonomy.maxSelectionsLabel")}</span>
                    <PrismSelect
                      size="sm"
                      value={String(draftMaxSelections)}
                      ariaLabel={t("tagTaxonomy.maxSelectionsLabel")}
                      options={[1, 2, 3, 4, 5, 6, 8, 10].map((n) => ({
                        value: String(n),
                        label: String(n),
                      }))}
                      onChange={(v) => setDraftMaxSelections(Number(v))}
                    />
                  </div>
                )}
              </div>

              <div class="prism-field">
                <span class="prism-field-label">{t("tagTaxonomy.facetColorLabel")}</span>
                <div class="prism-taxonomy-color-row">
                  {TAG_TAXONOMY_COLOR_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      class={`prism-taxonomy-color-btn ${draftColor === hex ? "is-selected" : ""}`}
                      style={{ backgroundColor: hex }}
                      aria-label={hex}
                      onClick={() => setDraftColor(hex)}
                    />
                  ))}
                </div>
              </div>

              {/* Bulk Quick-Add */}
              <div class="prism-field">
                <span class="prism-field-label">{t("tagTaxonomy.bulkAddLabel")}</span>
                <div class="prism-taxonomy-bulk-row">
                  <input
                    type="text"
                    class="prism-input prism-input-sm"
                    value={bulkAddText}
                    placeholder={t("tagTaxonomy.bulkAddPlaceholder")}
                    onInput={(e) => setBulkAddText((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleBulkAddTags();
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-compact"
                    onClick={handleBulkAddTags}
                  >
                    {t("tagTaxonomy.bulkAddBtn")}
                  </button>
                </div>
              </div>

              {/* Per-Tag Editor Rows */}
              <div class="prism-field">
                <div class="prism-taxonomy-rows-head">
                  <span class="prism-field-label">{t("tagTaxonomy.tagsListLabel")}</span>
                  <button
                    type="button"
                    class="prism-link-btn"
                    onClick={() =>
                      setDraftRows((prev) => [
                        ...prev,
                        { uid: makeUid(), tag: "", description: "", aliasesText: "" },
                      ])
                    }
                  >
                    + {t("tagTaxonomy.addTagRowBtn")}
                  </button>
                </div>
                <div class="prism-taxonomy-tag-rows-header" aria-hidden="true">
                  <span>{t("tagTaxonomy.tagPlaceholder")}</span>
                  <span>{t("tagTaxonomy.aliasesShort")}</span>
                  <span>{t("tagTaxonomy.definitionPlaceholder")}</span>
                  <span />
                </div>
                <div class="prism-taxonomy-tag-rows">
                  {draftRows.map((row) => (
                    <div key={row.uid} class="prism-taxonomy-tag-row">
                      <input
                        type="text"
                        class="prism-input prism-input-sm"
                        value={row.tag}
                        placeholder={
                          draftPrefix.trim()
                            ? `${normalizeFacetPrefix(draftPrefix)}tag-name`
                            : t("tagTaxonomy.tagPlaceholder")
                        }
                        onInput={(e) => {
                          const v = (e.currentTarget as HTMLInputElement).value;
                          setDraftRows((prev) =>
                            prev.map((r) => (r.uid === row.uid ? { ...r, tag: v } : r)),
                          );
                        }}
                      />
                      <input
                        type="text"
                        class="prism-input prism-input-sm"
                        value={row.aliasesText}
                        placeholder={t("tagTaxonomy.aliasesPlaceholder")}
                        onInput={(e) => {
                          const v = (e.currentTarget as HTMLInputElement).value;
                          setDraftRows((prev) =>
                            prev.map((r) => (r.uid === row.uid ? { ...r, aliasesText: v } : r)),
                          );
                        }}
                      />
                      <input
                        type="text"
                        class="prism-input prism-input-sm"
                        value={row.description}
                        placeholder={t("tagTaxonomy.definitionPlaceholder")}
                        onInput={(e) => {
                          const v = (e.currentTarget as HTMLInputElement).value;
                          setDraftRows((prev) =>
                            prev.map((r) => (r.uid === row.uid ? { ...r, description: v } : r)),
                          );
                        }}
                      />
                      <button
                        type="button"
                        class="prism-icon-btn prism-icon-btn-sm is-danger"
                        aria-label={t("common.delete")}
                        onClick={() =>
                          setDraftRows((prev) =>
                            prev.length > 1
                              ? prev.filter((r) => r.uid !== row.uid)
                              : [{ uid: makeUid(), tag: "", description: "", aliasesText: "" }],
                          )
                        }
                      >
                        <TrashIcon size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {facetFormError && <div class="prism-taxonomy-notice is-err">{facetFormError}</div>}
            </div>

            <div class="prism-settings-modal-foot">
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => setFacetModalOpen(false)}
              >
                {t("common.cancel")}
              </button>
              <button type="button" class="prism-btn-primary" onClick={handleSaveFacet}>
                {t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Centered Import / Export Modal (JSON / YAML / Markdown) ────────── */}
      {ioModalOpen && (
        <div
          class="prism-settings-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setIoModalOpen(false);
          }}
        >
          <div
            class="prism-settings-modal prism-taxonomy-modal"
            role="dialog"
            aria-modal="true"
            aria-label={t("tagTaxonomy.ioModalTitle")}
          >
            <div class="prism-settings-modal-head">
              <div class="prism-settings-modal-head-main">
                <span class="prism-settings-modal-icon">
                  <UploadIcon size={14} />
                </span>
                <h3 class="prism-settings-modal-title">{t("tagTaxonomy.ioModalTitle")}</h3>
              </div>
              <button
                type="button"
                class="prism-settings-modal-close"
                aria-label={t("common.close")}
                onClick={() => setIoModalOpen(false)}
              >
                <CloseIcon size={14} />
              </button>
            </div>

            <div class="prism-settings-modal-body prism-taxonomy-modal-body">
              <div class="prism-taxonomy-tabs">
                <button
                  type="button"
                  class={`prism-taxonomy-tab ${ioMode === "export" ? "is-active" : ""}`}
                  onClick={() => setIoMode("export")}
                >
                  {t("tagTaxonomy.exportTab")}
                </button>
                <button
                  type="button"
                  class={`prism-taxonomy-tab ${ioMode === "import" ? "is-active" : ""}`}
                  onClick={() => setIoMode("import")}
                >
                  {t("tagTaxonomy.importTab")}
                </button>
              </div>

              {fileNotice && (
                <div class={`prism-taxonomy-notice ${fileNotice.ok ? "is-ok" : "is-err"}`}>
                  {fileNotice.message}
                </div>
              )}

              {ioMode === "export" ? (
                <>
                  <div class="prism-taxonomy-subpills">
                    {(["yaml", "json", "markdown"] as TagTaxonomyExportFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        class={`prism-taxonomy-subpill ${exportFormat === fmt ? "is-active" : ""}`}
                        onClick={() => setExportFormat(fmt)}
                      >
                        {fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <textarea
                    class="prism-textarea prism-taxonomy-io-textarea"
                    readOnly
                    rows={12}
                    value={exportedText}
                  />
                  <div class="prism-taxonomy-io-actions">
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-inline-icon"
                      onClick={handleCopyExport}
                    >
                      {copiedExport ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                      <span>
                        {copiedExport ? t("common.copied") : t("tagTaxonomy.copyBtn")}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="prism-btn-primary prism-btn-inline-icon"
                      onClick={() => onExportFile(exportFormat, exportedText)}
                    >
                      <DownloadIcon size={12} />
                      <span>{t("tagTaxonomy.saveToFileBtn")}</span>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div class="prism-taxonomy-io-import-top">
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-inline-icon prism-btn-compact"
                      onClick={onImportFile}
                    >
                      <UploadIcon size={12} />
                      <span>{t("tagTaxonomy.loadFromFileBtn")}</span>
                    </button>
                    <div class="prism-field">
                      <PrismSelect
                        size="sm"
                        value={importMergeMode}
                        ariaLabel={t("tagTaxonomy.importModeLabel")}
                        options={[
                          { value: "merge", label: t("tagTaxonomy.importModeMerge") },
                          { value: "replace", label: t("tagTaxonomy.importModeReplace") },
                        ]}
                        onChange={(v) => setImportMergeMode(v as "merge" | "replace")}
                      />
                    </div>
                  </div>
                  <textarea
                    class="prism-textarea prism-taxonomy-io-textarea"
                    rows={11}
                    value={importText}
                    placeholder={t("tagTaxonomy.importPlaceholder")}
                    onInput={(e) => {
                      setImportText((e.currentTarget as HTMLTextAreaElement).value);
                      setImportStatus(null);
                    }}
                  />
                  {parsedImportPreview && (
                    <div
                      class={`prism-taxonomy-notice ${parsedImportPreview.ok ? "is-info" : "is-err"}`}
                    >
                      {parsedImportPreview.ok
                        ? t("tagTaxonomy.importPreviewOk", {
                            format: parsedImportPreview.format.toUpperCase(),
                            facets: countTaxonomyStats(parsedImportPreview.config).facetCount,
                            tags: countTaxonomyStats(parsedImportPreview.config).tagCount,
                          })
                        : parsedImportPreview.error}
                    </div>
                  )}
                  {importStatus && (
                    <div class={`prism-taxonomy-notice ${importStatus.ok ? "is-ok" : "is-err"}`}>
                      {importStatus.message}
                    </div>
                  )}
                </>
              )}
            </div>

            <div class="prism-settings-modal-foot">
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => setIoModalOpen(false)}
              >
                {t("common.close")}
              </button>
              {ioMode === "import" && (
                <button
                  type="button"
                  class="prism-btn-primary"
                  disabled={!parsedImportPreview || !parsedImportPreview.ok}
                  onClick={handleApplyImport}
                >
                  {t("tagTaxonomy.applyImportBtn")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
