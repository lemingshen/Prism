import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type {
  DeepResearchLauncherPreset,
  DeepResearchOutputFormat,
  DeepResearchPlan,
  DeepResearchPrivacyBlocked,
  DeepResearchScope,
  DeepResearchSubQuestion,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  ArrowLeftIcon,
  BookIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  DeepResearchIcon,
  FolderIcon,
  GlobeIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TrashIcon,
} from "./Icons";

export interface DeepResearchCollectionOption {
  key: string;
  name: string;
  path: string;
  itemCount?: number;
}

export interface DeepResearchModalProps {
  open: boolean;
  preset: DeepResearchLauncherPreset | null;
  collections: DeepResearchCollectionOption[];
  planLoading: boolean;
  preparedPlan: DeepResearchPlan | null;
  planError: string | null;
  planPrivacyBlocked: DeepResearchPrivacyBlocked | null;
  onClose: () => void;
  onRequestPlan: (params: {
    topic: string;
    scope: DeepResearchScope;
    format: DeepResearchOutputFormat;
    collectionKeys: string[];
    seedItemKeys?: string[];
    libraryID?: number;
    overrideProviderId?: string;
    overrideModel?: string;
  }) => void;
  onLaunchRun: (params: {
    topic: string;
    scope: DeepResearchScope;
    format: DeepResearchOutputFormat;
    collectionKeys: string[];
    collectionNames: string[];
    seedItemKeys?: string[];
    libraryID?: number;
    subQuestions?: DeepResearchSubQuestion[];
    overrideProviderId?: string;
    overrideModel?: string;
  }) => void;
}

export function DeepResearchModal({
  open,
  preset,
  collections,
  planLoading,
  preparedPlan,
  planError,
  planPrivacyBlocked,
  onClose,
  onRequestPlan,
  onLaunchRun,
}: DeepResearchModalProps): JSX.Element | null {
  const { t } = useI18n();
  const [step, setStep] = useState<"config" | "plan">("config");
  const [topic, setTopic] = useState("");
  const [scope, setScope] = useState<DeepResearchScope>("library_plus_web");
  const [format, setFormat] = useState<DeepResearchOutputFormat>("survey");
  const [selectedCollectionKeys, setSelectedCollectionKeys] = useState<string[]>([]);
  const [collectionSearch, setCollectionSearch] = useState("");
  const [reviewPlanBeforeRun, setReviewPlanBeforeRun] = useState(true);
  const [editableSubQuestions, setEditableSubQuestions] = useState<DeepResearchSubQuestion[]>([]);
  const [overrideProvider, setOverrideProvider] = useState<{ id: string; model: string } | null>(
    null,
  );
  const topicInputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastAddedSqIdRef = useRef<string | null>(null);
  const backdropMouseDownRef = useRef(false);

  // Sync preset whenever modal opens
  useEffect(() => {
    if (!open) return;
    setStep("config");
    setTopic(preset?.topic ?? "");
    const initialCols = (preset?.collectionKeys ?? []).filter(Boolean);
    setSelectedCollectionKeys(initialCols);
    setScope(
      preset?.scope ??
        (initialCols.length > 0 ? "collections_plus_web" : "library_plus_web"),
    );
    setFormat(preset?.format ?? "survey");
    setCollectionSearch("");
    setEditableSubQuestions([]);
    setOverrideProvider(null);
    const timer = setTimeout(() => {
      topicInputRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [open, preset]);

  // Populate editable plan when host finishes generating sub-questions
  useEffect(() => {
    if (preparedPlan && open) {
      setEditableSubQuestions(
        preparedPlan.subQuestions.map((sq) => ({
          ...sq,
          searchQueries: [...sq.searchQueries],
        })),
      );
      setStep("plan");
    }
  }, [preparedPlan, open]);

  // Auto-focus newly appended sub-question input
  useEffect(() => {
    const newId = lastAddedSqIdRef.current;
    if (!newId) return;
    lastAddedSqIdRef.current = null;
    const el = document.querySelector<HTMLInputElement>(
      `input[data-dr-sq-id="${CSS.escape(newId)}"]`,
    );
    el?.focus();
  }, [editableSubQuestions]);

  // Escape closes any open PrismSelect menu first, then closes the modal (GEMINI.md guardrail)
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector(".prism-select-menu")) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, onClose]);

  const filteredCollections = useMemo(() => {
    const q = collectionSearch.trim().toLowerCase();
    if (!q) return collections;
    return collections.filter(
      (c) => c.path.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
    );
  }, [collections, collectionSearch]);

  const selectedCollectionNames = useMemo(() => {
    const byKey = new Map(collections.map((c) => [c.key, c.name]));
    return selectedCollectionKeys.map((k) => byKey.get(k) || k);
  }, [collections, selectedCollectionKeys]);

  const toggleCollectionKey = useCallback((key: string) => {
    setSelectedCollectionKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }, []);

  const canProceedFromConfig = useMemo(() => {
    if (!topic.trim()) return false;
    if (scope === "collections_plus_web" && selectedCollectionKeys.length === 0) return false;
    return true;
  }, [topic, scope, selectedCollectionKeys]);

  const effectiveCollectionKeysForConfig = useMemo(() => {
    if (scope === "collections_plus_web") return selectedCollectionKeys;
    // Under Zotero Library Only, preserve explicitly selected collections if the user narrowed to them
    if (scope === "library_only" && selectedCollectionKeys.length > 0) {
      return selectedCollectionKeys;
    }
    return [];
  }, [scope, selectedCollectionKeys]);

  const handlePrimaryConfigAction = useCallback(() => {
    if (!canProceedFromConfig || planLoading) return;
    const cleanTopic = topic.trim();
    const colKeys = effectiveCollectionKeysForConfig;
    const colNames = colKeys.length > 0 ? selectedCollectionNames : [];
    if (reviewPlanBeforeRun) {
      onRequestPlan({
        topic: cleanTopic,
        scope,
        format,
        collectionKeys: colKeys,
        seedItemKeys: preset?.seedItemKeys,
        libraryID: preset?.libraryID,
        overrideProviderId: overrideProvider?.id,
        overrideModel: overrideProvider?.model,
      });
    } else {
      onLaunchRun({
        topic: cleanTopic,
        scope,
        format,
        collectionKeys: colKeys,
        collectionNames: colNames,
        seedItemKeys: preset?.seedItemKeys,
        libraryID: preset?.libraryID,
        overrideProviderId: overrideProvider?.id,
        overrideModel: overrideProvider?.model,
      });
    }
  }, [
    canProceedFromConfig,
    planLoading,
    topic,
    scope,
    effectiveCollectionKeysForConfig,
    selectedCollectionNames,
    reviewPlanBeforeRun,
    format,
    preset,
    overrideProvider,
    onRequestPlan,
    onLaunchRun,
  ]);

  const handleRetryPlanWithLocal = useCallback(
    (localProvider: { id: string; name: string; model: string }) => {
      setOverrideProvider({ id: localProvider.id, model: localProvider.model });
      setScope("library_only");
      onRequestPlan({
        topic: topic.trim(),
        scope: "library_only",
        format,
        collectionKeys: selectedCollectionKeys,
        seedItemKeys: preset?.seedItemKeys,
        libraryID: preset?.libraryID,
        overrideProviderId: localProvider.id,
        overrideModel: localProvider.model,
      });
    },
    [topic, format, selectedCollectionKeys, preset, onRequestPlan],
  );

  const handleUpdateSubQuestion = useCallback((idx: number, nextQuestion: string) => {
    setEditableSubQuestions((prev) =>
      prev.map((sq, i) => (i === idx ? { ...sq, question: nextQuestion } : sq)),
    );
  }, []);

  const handleMoveSubQuestion = useCallback((idx: number, delta: -1 | 1) => {
    setEditableSubQuestions((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      if (item) next.splice(target, 0, item);
      return next;
    });
  }, []);

  const handleDeleteSubQuestion = useCallback((idx: number) => {
    setEditableSubQuestions((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  }, []);

  const handleAddSubQuestion = useCallback(() => {
    setEditableSubQuestions((prev) => {
      if (prev.length >= 7) return prev;
      const newId = `sq-${Date.now()}-${prev.length + 1}`;
      lastAddedSqIdRef.current = newId;
      return [
        ...prev,
        {
          id: newId,
          question: "",
          searchQueries: [],
          status: "pending",
          evidenceCount: 0,
        },
      ];
    });
  }, []);

  const validSubQuestions = useMemo(
    () => editableSubQuestions.filter((sq) => sq.question.trim().length >= 4),
    [editableSubQuestions],
  );

  const handleLaunchFromPlan = useCallback(() => {
    if (validSubQuestions.length === 0) return;
    const colKeys =
      preparedPlan?.collectionKeys && preparedPlan.collectionKeys.length > 0
        ? preparedPlan.collectionKeys
        : effectiveCollectionKeysForConfig;
    const colNames =
      preparedPlan?.collectionNames && preparedPlan.collectionNames.length > 0
        ? preparedPlan.collectionNames
        : colKeys.length > 0
          ? selectedCollectionNames
          : [];
    onLaunchRun({
      topic: topic.trim(),
      scope: preparedPlan?.scope ?? scope,
      format,
      collectionKeys: colKeys,
      collectionNames: colNames,
      seedItemKeys: preset?.seedItemKeys,
      libraryID: preset?.libraryID,
      subQuestions: validSubQuestions.map((sq, idx) => ({
        ...sq,
        id: `sq-${idx + 1}`,
        question: sq.question.trim(),
        searchQueries:
          sq.searchQueries.length > 0 ? sq.searchQueries : [sq.question.trim().slice(0, 110)],
      })),
      overrideProviderId: overrideProvider?.id,
      overrideModel: overrideProvider?.model,
    });
  }, [
    validSubQuestions,
    preparedPlan,
    effectiveCollectionKeysForConfig,
    selectedCollectionNames,
    scope,
    topic,
    format,
    preset,
    overrideProvider,
    onLaunchRun,
  ]);

  if (!open) return null;

  const showCollectionPicker =
    scope === "collections_plus_web" ||
    (scope === "library_only" && selectedCollectionKeys.length > 0);

  return (
    <div
      class="prism-dr-modal-backdrop"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        class="prism-dr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prism-dr-modal-title"
      >
        <div class="prism-dr-modal-head">
          <div class="prism-dr-modal-title-row">
            <span class="prism-dr-modal-icon">
              <DeepResearchIcon size={16} />
            </span>
            <div class="prism-dr-modal-title-copy">
              <h2 id="prism-dr-modal-title" class="prism-dr-modal-title">
                {t("deepResearch.modalTitle")}
              </h2>
              <p class="prism-dr-modal-sub">{t("deepResearch.modalSubtitle")}</p>
            </div>
          </div>
          <button
            type="button"
            class="prism-icon-btn"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        {step === "config" ? (
          <div class="prism-dr-modal-body">
            {/* Topic Input */}
            <div class="prism-dr-section">
              <span class="prism-dr-field-label">{t("deepResearch.topicLabel")}</span>
              <textarea
                ref={topicInputRef}
                class="prism-dr-topic-input"
                rows={3}
                value={topic}
                placeholder={t("deepResearch.topicPlaceholder")}
                onInput={(e) => setTopic((e.target as HTMLTextAreaElement).value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    handlePrimaryConfigAction();
                  }
                }}
              />
              {preset?.seedItemKeys && preset.seedItemKeys.length > 0 && (
                <div class="prism-dr-seed-pill">
                  <BookIcon size={12} />
                  <span>
                    {t("deepResearch.seedItemsHint", { count: preset.seedItemKeys.length })}
                  </span>
                </div>
              )}
            </div>

            {/* Search Scope Selector */}
            <div class="prism-dr-section">
              <span class="prism-dr-field-label">{t("deepResearch.scopeLabel")}</span>
              <div class="prism-dr-option-grid">
                <button
                  type="button"
                  class={`prism-dr-option-card ${scope === "library_only" ? "is-active" : ""}`}
                  onClick={() => setScope("library_only")}
                >
                  <div class="prism-dr-option-head">
                    <ShieldCheckIcon size={14} />
                    <span>{t("deepResearch.scopeLibraryOnly")}</span>
                  </div>
                  <span class="prism-dr-option-desc">
                    {t("deepResearch.scopeLibraryOnlyDesc")}
                  </span>
                </button>
                <button
                  type="button"
                  class={`prism-dr-option-card ${scope === "collections_plus_web" ? "is-active" : ""}`}
                  onClick={() => setScope("collections_plus_web")}
                >
                  <div class="prism-dr-option-head">
                    <FolderIcon size={14} />
                    <span>{t("deepResearch.scopeCollectionsWeb")}</span>
                  </div>
                  <span class="prism-dr-option-desc">
                    {t("deepResearch.scopeCollectionsWebDesc")}
                  </span>
                </button>
                <button
                  type="button"
                  class={`prism-dr-option-card ${scope === "library_plus_web" ? "is-active" : ""}`}
                  onClick={() => setScope("library_plus_web")}
                >
                  <div class="prism-dr-option-head">
                    <GlobeIcon size={14} />
                    <span>{t("deepResearch.scopeLibraryWeb")}</span>
                  </div>
                  <span class="prism-dr-option-desc">
                    {t("deepResearch.scopeLibraryWebDesc")}
                  </span>
                </button>
              </div>
            </div>

            {/* Collection Multi-Select */}
            {showCollectionPicker && (
              <div class="prism-dr-section prism-dr-collections-box">
                <div class="prism-dr-collections-head">
                  <span class="prism-dr-field-label">
                    {t("deepResearch.selectCollectionsLabel", {
                      count: selectedCollectionKeys.length,
                    })}
                  </span>
                  <div class="prism-dr-collections-head-right">
                    {scope === "library_only" && selectedCollectionKeys.length > 0 && (
                      <button
                        type="button"
                        class="prism-btn-mini"
                        onClick={() => setSelectedCollectionKeys([])}
                      >
                        {t("deepResearch.scopeLibraryOnly")}
                      </button>
                    )}
                    {collections.length > 6 && (
                      <input
                        type="text"
                        class="prism-dr-col-search"
                        value={collectionSearch}
                        placeholder={t("deepResearch.filterCollectionsPlaceholder")}
                        onInput={(e) => setCollectionSearch((e.target as HTMLInputElement).value)}
                      />
                    )}
                  </div>
                </div>
                {filteredCollections.length === 0 ? (
                  <div class="prism-dr-empty-cols">{t("deepResearch.noCollectionsFound")}</div>
                ) : (
                  <div class="prism-dr-col-list">
                    {filteredCollections.map((col) => {
                      const checked = selectedCollectionKeys.includes(col.key);
                      return (
                        <button
                          key={col.key}
                          type="button"
                          class={`prism-dr-col-chip ${checked ? "is-selected" : ""}`}
                          onClick={() => toggleCollectionKey(col.key)}
                        >
                          <span class="prism-dr-col-check">
                            {checked ? <CheckIcon size={10} /> : null}
                          </span>
                          <span class="prism-dr-col-path" title={col.path}>
                            {col.path}
                          </span>
                          {typeof col.itemCount === "number" && (
                            <span class="prism-dr-col-count">{col.itemCount}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Output Format Selector */}
            <div class="prism-dr-section">
              <span class="prism-dr-field-label">{t("deepResearch.formatLabel")}</span>
              <div class="prism-dr-format-row">
                {(
                  [
                    {
                      id: "survey" as const,
                      label: t("deepResearch.formatSurvey"),
                      desc: t("deepResearch.formatSurveyDesc"),
                    },
                    {
                      id: "comparison" as const,
                      label: t("deepResearch.formatComparison"),
                      desc: t("deepResearch.formatComparisonDesc"),
                    },
                    {
                      id: "grant_brief" as const,
                      label: t("deepResearch.formatGrantBrief"),
                      desc: t("deepResearch.formatGrantBriefDesc"),
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    class={`prism-dr-format-card ${format === item.id ? "is-active" : ""}`}
                    onClick={() => setFormat(item.id)}
                  >
                    <span class="prism-dr-format-title">{item.label}</span>
                    <span class="prism-dr-format-desc">{item.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Review Plan Toggle */}
            <div class="prism-dr-toggle-row">
              <button
                type="button"
                class={`prism-dr-toggle-btn ${reviewPlanBeforeRun ? "is-on" : ""}`}
                role="switch"
                aria-checked={reviewPlanBeforeRun}
                onClick={() => setReviewPlanBeforeRun((prev) => !prev)}
              >
                <span class="prism-dr-toggle-thumb" />
              </button>
              <div class="prism-dr-toggle-copy">
                <span class="prism-dr-toggle-title">{t("deepResearch.reviewPlanToggle")}</span>
                <span class="prism-dr-toggle-desc">{t("deepResearch.reviewPlanToggleDesc")}</span>
              </div>
            </div>

            {/* Plan Privacy Blocked Banner */}
            {planPrivacyBlocked && (
              <div class="prism-dr-privacy-alert" role="alert">
                <div class="prism-dr-privacy-alert-head">
                  <ShieldCheckIcon size={15} />
                  <strong>{t("deepResearch.privacyBlockedTitle")}</strong>
                </div>
                <p class="prism-dr-privacy-alert-desc">
                  {t("deepResearch.privacyBlockedCloudDesc", {
                    provider: `${planPrivacyBlocked.providerName} · ${planPrivacyBlocked.model}`,
                  })}
                </p>
                {planPrivacyBlocked.localProviders.length > 0 ? (
                  <div class="prism-dr-privacy-actions">
                    {planPrivacyBlocked.localProviders.map((lp) => (
                      <button
                        key={lp.id}
                        type="button"
                        class="prism-btn-primary prism-btn-inline-icon"
                        onClick={() => handleRetryPlanWithLocal(lp)}
                      >
                        <ShieldCheckIcon size={12} />
                        <span>
                          {t("deepResearch.retryLocalBtn", {
                            provider: `${lp.name} (${lp.model})`,
                          })}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div class="prism-dr-privacy-hint">{t("deepResearch.noLocalProviderHint")}</div>
                )}
              </div>
            )}

            {planError && <div class="prism-dr-error-banner">{planError}</div>}
          </div>
        ) : (
          <div class="prism-dr-modal-body">
            {preparedPlan?.privacyLockedToLocal && (
              <div class="prism-dr-privacy-locked-banner">
                <ShieldCheckIcon size={14} />
                <span>{t("deepResearch.privacyLockedBanner")}</span>
              </div>
            )}

            <div class="prism-dr-plan-header">
              <div>
                <div class="prism-dr-field-label">{t("deepResearch.planStepTitle")}</div>
                <div class="prism-dr-plan-hint">{t("deepResearch.planStepDesc")}</div>
              </div>
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                disabled={editableSubQuestions.length >= 7}
                onClick={handleAddSubQuestion}
              >
                <PlusIcon size={12} />
                <span>{t("deepResearch.addSubQuestionBtn")}</span>
              </button>
            </div>

            <div class="prism-dr-sq-editor-list">
              {editableSubQuestions.map((sq, idx) => (
                <div key={sq.id} class="prism-dr-sq-editor-row">
                  <span class="prism-dr-sq-num">{idx + 1}</span>
                  <div class="prism-dr-sq-editor-main">
                    <input
                      type="text"
                      class="prism-dr-sq-input"
                      data-dr-sq-id={sq.id}
                      value={sq.question}
                      placeholder={t("deepResearch.subQuestionPlaceholder")}
                      onInput={(e) =>
                        handleUpdateSubQuestion(idx, (e.target as HTMLInputElement).value)
                      }
                    />
                    {sq.searchQueries.length > 0 && (
                      <div class="prism-dr-sq-queries">
                        {sq.searchQueries.map((q) => (
                          <span key={q} class="prism-dr-sq-query-chip">
                            {q}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div class="prism-dr-sq-controls">
                    <button
                      type="button"
                      class="prism-icon-btn prism-dr-mini-btn"
                      disabled={idx === 0}
                      title={t("deepResearch.moveUp")}
                      onClick={() => handleMoveSubQuestion(idx, -1)}
                    >
                      <ChevronUpIcon size={12} />
                    </button>
                    <button
                      type="button"
                      class="prism-icon-btn prism-dr-mini-btn"
                      disabled={idx === editableSubQuestions.length - 1}
                      title={t("deepResearch.moveDown")}
                      onClick={() => handleMoveSubQuestion(idx, 1)}
                    >
                      <ChevronDownIcon size={12} />
                    </button>
                    <button
                      type="button"
                      class="prism-icon-btn prism-dr-mini-btn"
                      disabled={editableSubQuestions.length <= 1}
                      title={t("deepResearch.removeSubQuestion")}
                      onClick={() => handleDeleteSubQuestion(idx)}
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div class="prism-dr-modal-foot">
          {step === "plan" ? (
            <>
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                onClick={() => setStep("config")}
              >
                <ArrowLeftIcon size={13} />
                <span>{t("deepResearch.backToScopeBtn")}</span>
              </button>
              <button
                type="button"
                class="prism-btn-primary prism-btn-inline-icon"
                disabled={validSubQuestions.length === 0}
                onClick={handleLaunchFromPlan}
              >
                <SparklesIcon size={13} />
                <span>
                  {t("deepResearch.runApprovedPlanBtn", { count: validSubQuestions.length })}
                </span>
              </button>
            </>
          ) : (
            <>
              <button type="button" class="prism-btn-secondary" onClick={onClose}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                class="prism-btn-primary prism-btn-inline-icon"
                disabled={!canProceedFromConfig || planLoading}
                onClick={handlePrimaryConfigAction}
              >
                <SparklesIcon size={13} />
                <span>
                  {planLoading
                    ? t("deepResearch.generatingPlanBtn")
                    : reviewPlanBeforeRun
                      ? t("deepResearch.generatePlanBtn")
                      : t("deepResearch.startResearchBtn")}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
