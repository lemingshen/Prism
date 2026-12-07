import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type {
  CitationAnchor,
  CodeBridgeExportFormat,
  CodeBridgePrivacyBlocked,
  CodeBridgeProgressPhase,
  CodeBridgeReport,
  DetectedCodeRepo,
  ReadingContextSnapshot,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import { CodeBridgeCard } from "./CodeBridgeCard";
import {
  ArrowLeftIcon,
  ExternalWindowIcon,
  GitBranchIcon,
  RefreshIcon,
  ShieldCheckIcon,
} from "./Icons";
import { LabProgressCard } from "./MessageBubble";

export interface CodeRepoPanelProps {
  context: ReadingContextSnapshot;
  detectedRepo: DetectedCodeRepo | null;
  report: CodeBridgeReport | null;
  loading: boolean;
  progress: {
    requestId: string;
    phase: CodeBridgeProgressPhase;
    detail?: string;
  } | null;
  error: string | null;
  privacyBlocked: CodeBridgePrivacyBlocked | null;
  chatStreamingInBackground?: boolean;
  onClose: () => void;
  onAnalyze: (opts?: {
    repoUrl?: string;
    focusHint?: string;
    forceRefresh?: boolean;
    overrideProviderId?: string;
    overrideModel?: string;
    localCodeSnippet?: string;
  }) => void;
  onCancel: () => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenExternalUrl: (url: string) => void;
  onCopyText: (text: string) => void;
  onExportReport: (report: CodeBridgeReport, format: CodeBridgeExportFormat) => void;
  onAskFollowUp: (prompt: string) => void;
  onLaunchToyRepro: (
    focusHint: string,
    seedEquationLatex?: string,
    target?: { itemKey?: string; libraryID?: number },
  ) => void;
  onOpenSettings: () => void;
}

const CODE_BRIDGE_PHASES: readonly CodeBridgeProgressPhase[] = [
  "resolving",
  "discovering",
  "fetching",
  "analyzing",
  "grounding",
];

export function CodeRepoPanel({
  context,
  detectedRepo,
  report,
  loading,
  progress,
  error,
  privacyBlocked,
  chatStreamingInBackground = false,
  onClose,
  onAnalyze,
  onCancel,
  onJumpToCitation,
  onOpenExternalUrl,
  onCopyText,
  onExportReport,
  onAskFollowUp,
  onLaunchToyRepro,
  onOpenSettings,
}: CodeRepoPanelProps): JSX.Element {
  const { t } = useI18n();
  const [repoUrlInput, setRepoUrlInput] = useState("");
  const [localCodeDraft, setLocalCodeDraft] = useState("");

  useEffect(() => {
    setRepoUrlInput("");
  }, [context.itemKey]);

  const activeRepoUrl = report?.repo?.url || detectedRepo?.url || "";
  const activeRepoLabel = report?.repo?.canonicalId || detectedRepo?.label || t("codeBridge.detectedPill");
  const activePhase = progress?.phase ?? "resolving";

  const progressTitle =
    activePhase === "resolving"
      ? t("codeBridge.progressResolving")
      : activePhase === "discovering"
        ? t("codeBridge.progressDiscovering")
        : activePhase === "fetching"
          ? t("codeBridge.progressFetching")
          : activePhase === "grounding"
            ? t("codeBridge.progressGrounding")
            : t("codeBridge.progressAnalyzing");

  const handleSubmitCustomUrl = (e: Event) => {
    e.preventDefault();
    const trimmed = repoUrlInput.trim();
    onAnalyze({
      repoUrl: trimmed || activeRepoUrl || undefined,
      forceRefresh: Boolean(trimmed),
    });
  };

  return (
    <div class="prism-cr-shell">
      {/* Compact Sticky Toolbar matching BilingualReaderPanel */}
      <div class="prism-cr-toolbar">
        {loading && (
          <div class="prism-br-progress-track" aria-hidden="true">
            <div class="prism-br-progress-bar" />
          </div>
        )}
        <div class="prism-cr-bar-row">
          <button
            type="button"
            class="prism-btn-mini prism-btn-inline-icon"
            title={
              chatStreamingInBackground
                ? t("bilingual.chatStreamingDotTooltip")
                : t("bilingual.backToChatTooltip")
            }
            onClick={onClose}
          >
            <ArrowLeftIcon size={12} />
            <span>{t("bilingual.backToChatBtn")}</span>
            {chatStreamingInBackground && (
              <span class="prism-chat-bg-dot" aria-hidden="true" />
            )}
          </button>

          <div class="prism-cr-repo-pill" title={activeRepoUrl || activeRepoLabel}>
            <GitBranchIcon size={11} />
            <span class="prism-cr-repo-name">{activeRepoLabel}</span>
          </div>

          <div class="prism-cr-toolbar-actions">
            {activeRepoUrl && (
              <button
                type="button"
                class="prism-icon-btn prism-br-tool-btn"
                title={t("codeBridge.openRemote")}
                aria-label={t("codeBridge.openRemote")}
                onClick={() => onOpenExternalUrl(activeRepoUrl)}
              >
                <ExternalWindowIcon size={12} />
              </button>
            )}
            {report && (
              <button
                type="button"
                class={`prism-icon-btn prism-br-tool-btn ${loading ? "is-spinning" : ""}`}
                disabled={loading || (!context.itemKey && !activeRepoUrl)}
                title={t("codeBridge.panelReanalyzeTooltip")}
                aria-label={t("codeBridge.panelReanalyzeTooltip")}
                onClick={() =>
                  onAnalyze({
                    repoUrl: activeRepoUrl || undefined,
                    forceRefresh: true,
                  })
                }
              >
                <RefreshIcon size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Code Repo Workspace Body */}
      <div class="prism-cr-body">
        {privacyBlocked ? (
          <div class="prism-lab-privacy-card" role="alert">
            <div class="prism-lab-privacy-head">
              <ShieldCheckIcon size={14} />
              <strong>{t("codeBridge.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-lab-privacy-desc">
              {privacyBlocked.reason === "external_repo_fetch"
                ? t("codeBridge.privacyBlockedExternalDesc")
                : t("codeBridge.privacyBlockedCloudDesc", {
                    provider: `${privacyBlocked.providerName} · ${privacyBlocked.model}`,
                  })}
            </p>
            <div class="prism-cb-local-paste-box">
              <textarea
                class="prism-cb-local-paste-textarea"
                placeholder={t("codeBridge.localPastePlaceholder")}
                value={localCodeDraft}
                onInput={(e) => setLocalCodeDraft((e.currentTarget as HTMLTextAreaElement).value)}
              />
              {privacyBlocked.reason === "external_repo_fetch" ? (
                <div class="prism-lab-privacy-actions">
                  <button
                    type="button"
                    class="prism-btn-mini prism-btn-inline-icon is-primary"
                    disabled={localCodeDraft.trim().length < 16 || loading}
                    onClick={() =>
                      onAnalyze({
                        localCodeSnippet: localCodeDraft.trim(),
                      })
                    }
                  >
                    <GitBranchIcon size={11} />
                    <span>{t("codeBridge.auditPastedLocalBtn")}</span>
                  </button>
                </div>
              ) : privacyBlocked.localProviders.length > 0 ? (
                <div class="prism-lab-privacy-actions">
                  {privacyBlocked.localProviders.map((lp) => (
                    <button
                      key={lp.id}
                      type="button"
                      class="prism-btn-mini prism-btn-inline-icon is-primary"
                      disabled={localCodeDraft.trim().length < 16 || loading}
                      title={
                        localCodeDraft.trim().length < 16
                          ? t("codeBridge.pasteLocalCodeFirstHint")
                          : undefined
                      }
                      onClick={() =>
                        onAnalyze({
                          overrideProviderId: lp.id,
                          overrideModel: lp.model,
                          localCodeSnippet: localCodeDraft.trim(),
                        })
                      }
                    >
                      <ShieldCheckIcon size={11} />
                      <span>
                        {t("codeBridge.retryLocalBtn", { provider: `${lp.name} · ${lp.model}` })}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div class="prism-lab-privacy-actions">
                  <button type="button" class="prism-btn-mini" onClick={onOpenSettings}>
                    {t("xray.openSettingsForLocal")}
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : loading && !report ? (
          <LabProgressCard
            kind="code"
            title={progressTitle}
            detail={progress?.detail}
            steps={[
              { key: "resolving", label: t("mathAudit.stepPrivacy") },
              { key: "discovering", label: t("codeBridge.stepDiscover") },
              { key: "fetching", label: t("codeBridge.stepFetch") },
              { key: "analyzing", label: t("codeBridge.stepMap") },
              { key: "grounding", label: t("mathAudit.stepCite") },
            ]}
            activeIndex={Math.max(0, CODE_BRIDGE_PHASES.indexOf(activePhase))}
            onCancel={onCancel}
          />
        ) : report ? (
          <div class="prism-cr-report-wrap">
            {loading && (
              <div class="prism-br-refreshing-banner">
                <span>{progress?.detail || progressTitle}</span>
                <button type="button" class="prism-btn-mini" onClick={onCancel}>
                  {t("common.cancel")}
                </button>
              </div>
            )}
            {error && (
              <div class="prism-br-error-card">
                <div class="prism-br-error-text">{error}</div>
              </div>
            )}
            <CodeBridgeCard
              report={report}
              onJumpToCitation={onJumpToCitation}
              onOpenExternalUrl={onOpenExternalUrl}
              onCopyText={onCopyText}
              onExportReport={onExportReport}
              onAskFollowUp={onAskFollowUp}
              onLaunchToyRepro={onLaunchToyRepro}
              onRunAlternateRepo={(url, forceRefresh) =>
                onAnalyze({
                  repoUrl: url,
                  forceRefresh,
                })
              }
            />
          </div>
        ) : (
          <div class="prism-cr-empty-wrap">
            {error && (
              <div class="prism-br-error-card">
                <div class="prism-br-error-text">{error}</div>
                <div class="prism-br-error-actions">
                  <button
                    type="button"
                    class="prism-br-btn-primary"
                    onClick={() =>
                      onAnalyze({
                        repoUrl: repoUrlInput.trim() || activeRepoUrl || undefined,
                        forceRefresh: true,
                      })
                    }
                  >
                    {t("common.retry")}
                  </button>
                </div>
              </div>
            )}
            <div class="prism-br-empty-state">
              <span class="prism-br-empty-icon">
                <GitBranchIcon size={20} />
              </span>
              <strong>{t("codeBridge.panelEmptyTitle")}</strong>
              <p>{t("codeBridge.panelEmptyDesc")}</p>
              {detectedRepo && (
                <div class="prism-cr-detected-card">
                  <div class="prism-cr-detected-meta">
                    <span class="prism-cr-detected-badge">
                      {t("codeBridge.panelDetectedBadge")}
                    </span>
                    <span class="prism-cr-detected-label" title={detectedRepo.url}>
                      {detectedRepo.label}
                    </span>
                    <span class="prism-cr-detected-url" title={detectedRepo.url}>
                      {detectedRepo.url}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="prism-icon-btn prism-br-tool-btn"
                    title={t("codeBridge.openRemote")}
                    aria-label={t("codeBridge.openRemote")}
                    onClick={() => onOpenExternalUrl(detectedRepo.url)}
                  >
                    <ExternalWindowIcon size={12} />
                  </button>
                </div>
              )}
              <form class="prism-cr-url-form" onSubmit={handleSubmitCustomUrl}>
                <button
                  type="submit"
                  class="prism-br-btn-primary prism-btn-inline-icon prism-cr-start-btn"
                  disabled={!context.itemKey && !repoUrlInput.trim() && !activeRepoUrl}
                >
                  <GitBranchIcon size={12} />
                  <span>{t("codeBridge.panelAnalyzeBtn")}</span>
                </button>
                <input
                  type="text"
                  class="prism-input prism-input-mono"
                  placeholder={
                    detectedRepo
                      ? t("codeBridge.panelOverrideUrlPlaceholder")
                      : t("codeBridge.panelRepoUrlPlaceholder")
                  }
                  value={repoUrlInput}
                  onInput={(e) => setRepoUrlInput((e.currentTarget as HTMLInputElement).value)}
                />
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
