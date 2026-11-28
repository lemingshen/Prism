import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import {
  isLocalEndpointUrl,
  isPrivacyGuardActive,
  MAX_PROTECTED_COLLECTIONS,
  MAX_PROTECTED_TAGS,
  PRESET_PROTECTED_TAGS,
} from "../../core/privacyGuard";
import {
  clampMonthlySpendAlertUsd,
  formatSpendUsd,
} from "../../core/spendTracker";
import type {
  LibraryCollectionOption,
  PrivacyGuardConfig,
  ProviderProfileSummary,
  SpendDashboardSnapshot,
  SpendPeriodKey,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import { FolderIcon, ShieldCheckIcon, TagIcon, TrashIcon } from "./Icons";
import { PrismSelect } from "./PrismSelect";

interface SpendPrivacySettingsProps {
  spendDashboard: SpendDashboardSnapshot | null;
  monthlySpendAlertUsd: number;
  privacyGuard: PrivacyGuardConfig;
  providers: ProviderProfileSummary[];
  libraryCollections: LibraryCollectionOption[];
  onSetMonthlySpendAlertUsd: (thresholdUsd: number) => void;
  onResetUsageStats: () => void;
  onChangePrivacyGuard: (config: PrivacyGuardConfig) => void;
  onAddLocalProvider: () => void;
}

function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

export function SpendPrivacySettings({
  spendDashboard,
  monthlySpendAlertUsd,
  privacyGuard,
  providers,
  libraryCollections,
  onSetMonthlySpendAlertUsd,
  onResetUsageStats,
  onChangePrivacyGuard,
  onAddLocalProvider,
}: SpendPrivacySettingsProps): JSX.Element {
  const { t: tr } = useI18n();
  const [period, setPeriod] = useState<SpendPeriodKey>("month");
  const [alertDraft, setAlertDraft] = useState<string>(
    monthlySpendAlertUsd > 0 ? String(monthlySpendAlertUsd) : "",
  );
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [tagDraft, setTagDraft] = useState("");

  useEffect(() => {
    setAlertDraft(monthlySpendAlertUsd > 0 ? String(monthlySpendAlertUsd) : "");
  }, [monthlySpendAlertUsd]);

  const activePeriodSummary = useMemo(() => {
    if (!spendDashboard) {
      return {
        period,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCostUsd: 0,
        cacheSavingsUsd: 0,
        byModel: [],
      };
    }
    return spendDashboard[period];
  }, [period, spendDashboard]);

  const localChatProviders = useMemo(
    () =>
      providers.filter(
        (p) => !p.capabilities.isEmbeddingModel && isLocalEndpointUrl(p.baseUrl),
      ),
    [providers],
  );

  const collectionMap = useMemo(() => {
    const map = new Map<string, LibraryCollectionOption>();
    for (const c of libraryCollections) {
      map.set(c.key, c);
    }
    return map;
  }, [libraryCollections]);

  const availableCollectionsToAdd = useMemo(
    () =>
      libraryCollections.filter(
        (c) => !privacyGuard.protectedCollectionKeys.includes(c.key),
      ),
    [libraryCollections, privacyGuard.protectedCollectionKeys],
  );

  const guardActive = isPrivacyGuardActive(privacyGuard);
  const totalRulesCount =
    privacyGuard.protectedTags.length + privacyGuard.protectedCollectionKeys.length;

  const handleSaveAlert = () => {
    const parsed = clampMonthlySpendAlertUsd(alertDraft);
    setAlertDraft(parsed > 0 ? String(parsed) : "");
    onSetMonthlySpendAlertUsd(parsed);
  };

  const handleAddTag = (rawTag: string) => {
    const cleaned = rawTag.trim().replace(/^#+/, "").trim().slice(0, 64);
    if (!cleaned) return;
    if (
      privacyGuard.protectedTags.some(
        (existing) => existing.toLowerCase() === cleaned.toLowerCase(),
      )
    ) {
      setTagDraft("");
      return;
    }
    if (privacyGuard.protectedTags.length >= MAX_PROTECTED_TAGS) return;
    onChangePrivacyGuard({
      ...privacyGuard,
      enabled: true,
      protectedTags: [...privacyGuard.protectedTags, cleaned],
    });
    setTagDraft("");
  };

  const handleRemoveTag = (tagToRemove: string) => {
    const nextTags = privacyGuard.protectedTags.filter((t) => t !== tagToRemove);
    onChangePrivacyGuard({
      ...privacyGuard,
      protectedTags: nextTags,
    });
  };

  const handleAddCollection = (colKey: string) => {
    if (!colKey || privacyGuard.protectedCollectionKeys.includes(colKey)) return;
    if (privacyGuard.protectedCollectionKeys.length >= MAX_PROTECTED_COLLECTIONS) return;
    onChangePrivacyGuard({
      ...privacyGuard,
      enabled: true,
      protectedCollectionKeys: [...privacyGuard.protectedCollectionKeys, colKey],
    });
  };

  const handleRemoveCollection = (colKey: string) => {
    onChangePrivacyGuard({
      ...privacyGuard,
      protectedCollectionKeys: privacyGuard.protectedCollectionKeys.filter(
        (k) => k !== colKey,
      ),
    });
  };

  const monthSpend = spendDashboard?.month.estimatedCostUsd ?? 0;
  const alertExceeded = Boolean(spendDashboard?.alertTriggered);

  return (
    <section class="prism-settings-panel">
      {/* Section 1: FR-14.1 Local Usage & Estimated Spend Dashboard */}
      <div class="prism-settings-section" data-setting-id="usage-spend">
        <div class="prism-section-label">{tr("spend.sectionTitle")}</div>
        <div class="prism-appearance-card prism-spend-card">
          <div class="prism-spend-header">
            <div class="prism-spend-tabs" role="tablist" aria-label={tr("spend.sectionTitle")}>
              {(
                [
                  { id: "today" as SpendPeriodKey, label: tr("spend.periodToday") },
                  { id: "week" as SpendPeriodKey, label: tr("spend.periodWeek") },
                  { id: "month" as SpendPeriodKey, label: tr("spend.periodMonth") },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={period === tab.id}
                  class={`prism-spend-tab-btn ${period === tab.id ? "is-active" : ""}`}
                  onClick={() => setPeriod(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div class="prism-spend-kpi-grid">
            <div class="prism-index-stat prism-spend-kpi">
              <span class="prism-spend-kpi-label">{tr("spend.kpiSpend")}</span>
              <span class="prism-spend-kpi-val">
                {formatSpendUsd(activePeriodSummary.estimatedCostUsd)}
              </span>
            </div>
            <div class="prism-index-stat prism-spend-kpi is-savings">
              <span class="prism-spend-kpi-label">{tr("spend.kpiSaved")}</span>
              <span class="prism-spend-kpi-val">
                {formatSpendUsd(activePeriodSummary.cacheSavingsUsd)}
              </span>
              {activePeriodSummary.cacheReadTokens > 0 && (
                <span class="prism-spend-kpi-sub">
                  {tr("spend.kpiCachedSub", {
                    tokens: formatCompactTokens(activePeriodSummary.cacheReadTokens),
                  })}
                </span>
              )}
            </div>
            <div class="prism-index-stat prism-spend-kpi">
              <span class="prism-spend-kpi-label">{tr("spend.kpiTokens")}</span>
              <span class="prism-spend-kpi-val">
                {formatCompactTokens(
                  activePeriodSummary.inputTokens + activePeriodSummary.outputTokens,
                )}
              </span>
              <span class="prism-spend-kpi-sub">
                {tr("spend.kpiInOutSub", {
                  inTok: formatCompactTokens(activePeriodSummary.inputTokens),
                  outTok: formatCompactTokens(activePeriodSummary.outputTokens),
                })}
              </span>
            </div>
            <div class="prism-index-stat prism-spend-kpi">
              <span class="prism-spend-kpi-label">{tr("spend.kpiRequests")}</span>
              <span class="prism-spend-kpi-val">{activePeriodSummary.requests}</span>
            </div>
          </div>

          <div class="prism-spend-breakdown">
            <div class="prism-spend-subhead">{tr("spend.breakdownTitle")}</div>
            {activePeriodSummary.byModel.length === 0 ? (
              <div class="prism-spend-empty">{tr("spend.emptyPeriod")}</div>
            ) : (
              <div class="prism-spend-table-wrap">
                <table class="prism-spend-table">
                  <thead>
                    <tr>
                      <th>{tr("spend.colModel")}</th>
                      <th class="is-num">{tr("spend.colRequests")}</th>
                      <th class="is-num">{tr("spend.colTokens")}</th>
                      <th class="is-num">{tr("spend.colSaved")}</th>
                      <th class="is-num">{tr("spend.colCost")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activePeriodSummary.byModel.map((row) => (
                      <tr key={`${row.providerId}::${row.model}`}>
                        <td>
                          <div class="prism-spend-model-cell">
                            <span class="prism-spend-model-name">{row.model}</span>
                            <span class="prism-spend-provider-name">{row.providerName}</span>
                          </div>
                        </td>
                        <td class="is-num">{row.requests}</td>
                        <td class="is-num">
                          {formatCompactTokens(row.inputTokens + row.outputTokens)}
                        </td>
                        <td class="is-num is-savings-col">
                          {row.cacheSavingsUsd > 0 ? formatSpendUsd(row.cacheSavingsUsd) : "—"}
                        </td>
                        <td class="is-num is-cost-col">
                          {formatSpendUsd(row.estimatedCostUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Monthly Soft Spend Alert */}
          <div class="prism-spend-alert-box" data-setting-id="usage-alert">
            <div class="prism-appearance-row">
              <span class="prism-appearance-label">{tr("spend.alertSection")}</span>
              <span
                class={`prism-key-pill ${
                  alertExceeded ? "is-missing" : monthlySpendAlertUsd > 0 ? "is-saved" : ""
                }`}
              >
                {alertExceeded
                  ? tr("spend.alertExceeded", {
                      spent: formatSpendUsd(monthSpend),
                      limit: formatSpendUsd(monthlySpendAlertUsd),
                    })
                  : monthlySpendAlertUsd > 0
                    ? tr("spend.alertActive", { amount: formatSpendUsd(monthlySpendAlertUsd) })
                    : tr("spend.alertOff")}
              </span>
            </div>
            <span class="prism-field-hint">{tr("spend.alertDesc")}</span>
            <div class="prism-spend-alert-controls">
              <div class="prism-spend-usd-input-wrap">
                <span class="prism-spend-usd-prefix">$</span>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  step="1"
                  class="prism-input prism-spend-usd-input"
                  value={alertDraft}
                  placeholder={tr("spend.alertPh")}
                  aria-label={tr("spend.alertSection")}
                  onInput={(e) => setAlertDraft((e.currentTarget as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveAlert();
                    }
                  }}
                />
              </div>
              <button type="button" class="prism-btn-secondary" onClick={handleSaveAlert}>
                {tr("spend.saveAlertBtn")}
              </button>
              {monthlySpendAlertUsd > 0 && (
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={() => {
                    setAlertDraft("");
                    onSetMonthlySpendAlertUsd(0);
                  }}
                >
                  {tr("spend.disableAlertBtn")}
                </button>
              )}
            </div>
          </div>

          <div class="prism-spend-footer">
            <span class="prism-field-hint">{tr("spend.ledgerPrivacyHint")}</span>
            <div class="prism-spend-reset-group">
              {confirmingReset ? (
                <>
                  <span class="prism-spend-confirm-text">{tr("spend.resetConfirmPrompt")}</span>
                  <button
                    type="button"
                    class="prism-btn-secondary is-danger"
                    onClick={() => {
                      setConfirmingReset(false);
                      onResetUsageStats();
                    }}
                  >
                    {tr("spend.resetConfirmBtn")}
                  </button>
                  <button
                    type="button"
                    class="prism-btn-secondary"
                    onClick={() => setConfirmingReset(false)}
                  >
                    {tr("common.cancel")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon is-danger"
                  disabled={(spendDashboard?.totalEntries ?? 0) === 0}
                  onClick={() => setConfirmingReset(true)}
                >
                  <TrashIcon size={12} />
                  <span>{tr("spend.resetBtn")}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Section 2: FR-14.2 Tag- & Collection-Based Local-Only Privacy Guardrail */}
      <div class="prism-settings-section" data-setting-id="usage-privacy">
        <div class="prism-section-label">{tr("privacy.sectionTitle")}</div>
        <div class="prism-appearance-card prism-privacy-card">
          <div class="prism-appearance-row">
            <span class="prism-appearance-label">
              <span class="prism-privacy-heading-inline">
                <ShieldCheckIcon size={14} />
                <span>{tr("privacy.sectionTitle")}</span>
              </span>
            </span>
            <span class={`prism-key-pill ${guardActive ? "is-saved" : ""}`}>
              {guardActive
                ? tr("privacy.statusActive", { count: totalRulesCount })
                : tr("privacy.statusOff")}
            </span>
          </div>

          <label class="prism-switch-row">
            <span class="prism-switch-copy">
              <span class="prism-switch-title">{tr("privacy.enableTitle")}</span>
              <span class="prism-switch-desc">{tr("privacy.enableDesc")}</span>
            </span>
            <span class="prism-toggle-switch">
              <input
                type="checkbox"
                checked={privacyGuard.enabled}
                onChange={(e) =>
                  onChangePrivacyGuard({
                    ...privacyGuard,
                    enabled: (e.currentTarget as HTMLInputElement).checked,
                  })
                }
              />
              <span class="prism-toggle-track" aria-hidden="true" />
            </span>
          </label>

          {/* Protected Tags */}
          <div class="prism-privacy-subblock" data-setting-id="usage-privacy-tags">
            <span class="prism-appearance-label">{tr("privacy.tagsLabel")}</span>
            {privacyGuard.protectedTags.length > 0 && (
              <div class="prism-privacy-chips">
                {privacyGuard.protectedTags.map((tag) => (
                  <span key={tag} class="prism-privacy-chip">
                    <TagIcon size={11} />
                    <span>{tag}</span>
                    <button
                      type="button"
                      class="prism-privacy-chip-rm"
                      aria-label={tr("common.remove")}
                      onClick={() => handleRemoveTag(tag)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div class="prism-privacy-input-row">
              <input
                type="text"
                class="prism-input"
                maxLength={64}
                value={tagDraft}
                placeholder={tr("privacy.tagInputPh")}
                aria-label={tr("privacy.tagsLabel")}
                onInput={(e) => setTagDraft((e.currentTarget as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddTag(tagDraft);
                  }
                }}
              />
              <button
                type="button"
                class="prism-btn-secondary"
                disabled={!tagDraft.trim()}
                onClick={() => handleAddTag(tagDraft)}
              >
                + {tr("privacy.addTagBtn")}
              </button>
            </div>
            <div class="prism-privacy-presets">
              <span class="prism-field-hint">{tr("privacy.quickPresets")}</span>
              {PRESET_PROTECTED_TAGS.map((preset) => {
                const alreadyAdded = privacyGuard.protectedTags.some(
                  (t) => t.toLowerCase() === preset,
                );
                return (
                  <button
                    key={preset}
                    type="button"
                    class={`prism-privacy-preset-btn ${alreadyAdded ? "is-added" : ""}`}
                    disabled={alreadyAdded}
                    onClick={() => handleAddTag(preset)}
                  >
                    + {preset}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Protected Collections */}
          <div class="prism-privacy-subblock" data-setting-id="usage-privacy-collections">
            <span class="prism-appearance-label">{tr("privacy.collectionsLabel")}</span>
            <span class="prism-field-hint">{tr("privacy.collectionsHint")}</span>
            {privacyGuard.protectedCollectionKeys.length > 0 && (
              <div class="prism-privacy-chips">
                {privacyGuard.protectedCollectionKeys.map((colKey) => {
                  const col = collectionMap.get(colKey);
                  return (
                    <span key={colKey} class="prism-privacy-chip is-col">
                      <FolderIcon size={11} />
                      <span>{col?.path ?? col?.name ?? colKey}</span>
                      <button
                        type="button"
                        class="prism-privacy-chip-rm"
                        aria-label={tr("common.remove")}
                        onClick={() => handleRemoveCollection(colKey)}
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            <PrismSelect
              value=""
              placeholder={tr("privacy.collectionSelectPh")}
              ariaLabel={tr("privacy.collectionsLabel")}
              options={[
                { value: "", label: tr("privacy.collectionSelectPh") },
                ...availableCollectionsToAdd.map((col) => ({
                  value: col.key,
                  label: col.path || col.name,
                })),
              ]}
              onChange={(val) => handleAddCollection(val)}
            />
          </div>

          {/* Block Cloud Embeddings */}
          <label class="prism-switch-row" data-setting-id="usage-privacy-embed">
            <span class="prism-switch-copy">
              <span class="prism-switch-title">{tr("privacy.blockEmbedTitle")}</span>
              <span class="prism-switch-desc">{tr("privacy.blockEmbedDesc")}</span>
            </span>
            <span class="prism-toggle-switch">
              <input
                type="checkbox"
                checked={privacyGuard.blockCloudEmbeddings}
                onChange={(e) =>
                  onChangePrivacyGuard({
                    ...privacyGuard,
                    blockCloudEmbeddings: (e.currentTarget as HTMLInputElement).checked,
                  })
                }
              />
              <span class="prism-toggle-track" aria-hidden="true" />
            </span>
          </label>

          {/* Local Providers Status */}
          <div class="prism-privacy-subblock" data-setting-id="usage-privacy-local">
            <span class="prism-appearance-label">{tr("privacy.localProvidersLabel")}</span>
            {localChatProviders.length > 0 ? (
              <div class="prism-privacy-chips">
                {localChatProviders.map((lp) => (
                  <span key={lp.id} class="prism-key-pill is-saved">
                    {lp.name} ({lp.model})
                  </span>
                ))}
              </div>
            ) : (
              <div class="prism-callout is-warn">
                <span class="prism-callout-text">{tr("privacy.noLocalProviders")}</span>
                <button
                  type="button"
                  class="prism-btn-secondary"
                  onClick={onAddLocalProvider}
                >
                  {tr("privacy.addLocalBtn")}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
