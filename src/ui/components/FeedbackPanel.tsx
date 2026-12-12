import type { JSX } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { formatRecentErrorsPreview } from "../../core/errorReporter";
import {
  buildFeedbackGitHubIssueUrl,
  buildFeedbackGmailUrl,
  buildFeedbackMailtoUrl,
  FEEDBACK_CATEGORY_ORDER,
  FEEDBACK_RECIPIENT_EMAIL,
  formatFeedbackDiagnosticsBlock,
  formatFeedbackForClipboard,
  MAX_FEEDBACK_EMAIL_CHARS,
  MAX_FEEDBACK_MESSAGE_CHARS,
  MAX_FEEDBACK_SUBJECT_CHARS,
  validateAndSanitizeFeedback,
} from "../../core/feedback";
import type { I18nKey } from "../../core/i18n";
import type {
  FeedbackCategory,
  FeedbackMetaSnapshot,
  FeedbackSubmitInput,
  FeedbackSubmitResult,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import { CheckIcon, CopyIcon, FileTextIcon, GlobeIcon, MailIcon, SendIcon, ShieldCheckIcon } from "./Icons";

interface FeedbackPanelProps {
  meta: FeedbackMetaSnapshot | null;
  submitting: boolean;
  submitResult: FeedbackSubmitResult | null;
  onSubmitFeedback: (input: FeedbackSubmitInput) => void;
  onClearResult: () => void;
  onOpenMailto: (mailtoUrl: string) => void;
  onOpenExternalUrl: (url: string) => void;
  onCopyText: (text: string) => void;
  onToggleAutoErrorReporting: (enabled: boolean) => void;
  onOpenDiagnosticsReport?: () => void;
  onCopyDiagnosticsReport?: () => void;
  copiedDiagnosticsReport?: boolean;
}

const CATEGORY_LABEL_KEYS: Record<FeedbackCategory, I18nKey> = {
  bug: "feedback.cat.bug",
  feature: "feedback.cat.feature",
  ux: "feedback.cat.ux",
  general: "feedback.cat.general",
};

export function FeedbackPanel({
  meta,
  submitting,
  submitResult,
  onSubmitFeedback,
  onClearResult,
  onOpenMailto,
  onOpenExternalUrl,
  onCopyText,
  onToggleAutoErrorReporting,
  onOpenDiagnosticsReport,
  onCopyDiagnosticsReport,
  copiedDiagnosticsReport = false,
}: FeedbackPanelProps): JSX.Element {
  const { t } = useI18n();
  const [category, setCategory] = useState<FeedbackCategory>("general");
  const [rating, setRating] = useState<number>(0);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [replyEmail, setReplyEmail] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [showDiagnosticsPreview, setShowDiagnosticsPreview] = useState(false);
  const [showCapturedErrors, setShowCapturedErrors] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [copiedRecipient, setCopiedRecipient] = useState(false);

  const recipientEmail = meta?.recipientEmail || FEEDBACK_RECIPIENT_EMAIL;
  const directSendConfigured = Boolean(meta?.directSendConfigured);
  const autoErrorState = meta?.autoErrorReporting;
  const autoErrorEnabled = autoErrorState ? autoErrorState.enabled : true;
  const autoErrorEndpointReady = autoErrorState
    ? autoErrorState.endpointConfigured
    : directSendConfigured;
  const autoErrorSentCount = autoErrorState?.sentCount ?? 0;
  const recentCapturedErrors = autoErrorState?.recentEntries ?? [];
  const recentErrorsText = useMemo(
    () => formatRecentErrorsPreview(recentCapturedErrors),
    [recentCapturedErrors],
  );

  // Reset draft cleanly after a confirmed direct HTTPS submission
  useEffect(() => {
    if (submitResult?.ok && submitResult.delivery === "direct") {
      setSubject("");
      setMessage("");
      setRating(0);
      setLocalError(null);
    }
  }, [submitResult]);

  const currentInput: FeedbackSubmitInput = useMemo(
    () => ({
      category,
      subject,
      message,
      replyEmail,
      rating: rating > 0 ? rating : undefined,
      includeDiagnostics,
    }),
    [category, subject, message, replyEmail, rating, includeDiagnostics],
  );

  const diagnosticsText = useMemo(
    () => (meta?.diagnostics ? formatFeedbackDiagnosticsBlock(meta.diagnostics) : ""),
    [meta?.diagnostics],
  );

  const buildValidatedOrWarn = () => {
    const validated = validateAndSanitizeFeedback(currentInput);
    if (!validated.ok || !validated.sanitized) {
      setLocalError(validated.error ?? t("feedback.validationRequired"));
      return null;
    }
    setLocalError(null);
    return validated.sanitized;
  };

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    const sanitized = buildValidatedOrWarn();
    if (!sanitized) return;
    onClearResult();
    onSubmitFeedback(currentInput);
  };

  const handleOpenMailClient = () => {
    if (submitResult?.mailtoUrl && !message.trim()) {
      onOpenMailto(submitResult.mailtoUrl);
      return;
    }
    const sanitized = buildValidatedOrWarn();
    if (!sanitized) return;
    const url = buildFeedbackMailtoUrl(sanitized, meta?.diagnostics, recipientEmail);
    onOpenMailto(url);
  };

  const handleOpenGmail = () => {
    if (submitResult?.gmailUrl && !message.trim()) {
      onOpenExternalUrl(submitResult.gmailUrl);
      return;
    }
    const sanitized = buildValidatedOrWarn();
    if (!sanitized) return;
    const url = buildFeedbackGmailUrl(sanitized, meta?.diagnostics, recipientEmail);
    onOpenExternalUrl(url);
  };

  const handleOpenGitHub = () => {
    const sanitized = validateAndSanitizeFeedback(currentInput);
    if (sanitized.ok && sanitized.sanitized) {
      onOpenExternalUrl(buildFeedbackGitHubIssueUrl(sanitized.sanitized, meta?.diagnostics));
    } else {
      onOpenExternalUrl("https://github.com/lemingshen/Prism/issues/new");
    }
  };

  const handleCopyFormatted = () => {
    if (submitResult?.clipboardText && !message.trim()) {
      onCopyText(submitResult.clipboardText);
      setCopiedFeedback(true);
      setTimeout(() => setCopiedFeedback(false), 1800);
      return;
    }
    const sanitized = buildValidatedOrWarn();
    if (!sanitized) return;
    const text = formatFeedbackForClipboard(sanitized, meta?.diagnostics, recipientEmail);
    onCopyText(text);
    setCopiedFeedback(true);
    setTimeout(() => setCopiedFeedback(false), 1800);
  };

  const handleCopyRecipient = () => {
    onCopyText(recipientEmail);
    setCopiedRecipient(true);
    setTimeout(() => setCopiedRecipient(false), 1600);
  };

  return (
    <section class="prism-settings-pane">
      <div class="prism-settings-section" data-setting-id="feedback-form">
        <div class="prism-section-label">{t("feedback.sectionTitle")}</div>

        <form class="prism-appearance-card prism-feedback-card" onSubmit={handleSubmit}>
          <div class="prism-feedback-recipient-bar">
            <div class="prism-feedback-recipient-left">
              <MailIcon size={14} class="prism-feedback-mail-icon" />
              <span class="prism-feedback-recipient-label">{t("feedback.recipientLabel")}</span>
              <code class="prism-feedback-email-code">{recipientEmail}</code>
              <button
                type="button"
                class="prism-btn-mini"
                onClick={handleCopyRecipient}
              >
                {copiedRecipient ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                <span>{copiedRecipient ? t("common.copied") : t("common.copy")}</span>
              </button>
            </div>
            <span class={`prism-key-pill ${directSendConfigured ? "is-saved" : ""}`}>
              {directSendConfigured
                ? t("feedback.modeDirect")
                : t("feedback.modeMailApp")}
            </span>
          </div>

          <div class="prism-field">
            <span class="prism-field-label">{t("feedback.categoryLabel")}</span>
            <div class="prism-model-chips" role="radiogroup" aria-label={t("feedback.categoryLabel")}>
              {FEEDBACK_CATEGORY_ORDER.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  role="radio"
                  aria-checked={category === cat}
                  class={`prism-chip-btn ${category === cat ? "is-active" : ""}`}
                  onClick={() => {
                    setCategory(cat);
                    setLocalError(null);
                  }}
                >
                  {t(CATEGORY_LABEL_KEYS[cat])}
                </button>
              ))}
            </div>
          </div>

          <div class="prism-field">
            <span class="prism-field-label">
              <span>{t("feedback.ratingLabel")}</span>
              {rating > 0 && (
                <span class="prism-field-hint">
                  {rating}/5
                </span>
              )}
            </span>
            <div class="prism-feedback-stars" role="group" aria-label={t("feedback.ratingLabel")}>
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  class={`prism-feedback-star-btn ${rating >= star ? "is-filled" : ""}`}
                  aria-pressed={rating >= star}
                  aria-label={`${star} / 5`}
                  onClick={() => setRating((curr) => (curr === star ? 0 : star))}
                >
                  ★
                </button>
              ))}
            </div>
          </div>

          <label class="prism-field">
            <span class="prism-field-label">{t("feedback.subjectLabel")}</span>
            <input
              type="text"
              class="prism-input"
              maxLength={MAX_FEEDBACK_SUBJECT_CHARS}
              placeholder={t("feedback.subjectPh")}
              value={subject}
              onInput={(e) => {
                setSubject((e.currentTarget as HTMLInputElement).value);
                setLocalError(null);
              }}
            />
          </label>

          <label class="prism-field">
            <span class="prism-field-label">
              <span>{t("feedback.messageLabel")}</span>
              <span class="prism-field-hint">
                {message.length} / {MAX_FEEDBACK_MESSAGE_CHARS}
              </span>
            </span>
            <textarea
              class="prism-input prism-feedback-textarea"
              rows={6}
              maxLength={MAX_FEEDBACK_MESSAGE_CHARS}
              placeholder={t("feedback.messagePh")}
              value={message}
              onInput={(e) => {
                setMessage((e.currentTarget as HTMLTextAreaElement).value);
                setLocalError(null);
                if (submitResult) onClearResult();
              }}
              required
            />
          </label>

          <label class="prism-field">
            <span class="prism-field-label">{t("feedback.replyEmailLabel")}</span>
            <input
              type="email"
              class="prism-input"
              maxLength={MAX_FEEDBACK_EMAIL_CHARS}
              placeholder={t("feedback.replyEmailPh")}
              value={replyEmail}
              onInput={(e) => {
                setReplyEmail((e.currentTarget as HTMLInputElement).value);
                setLocalError(null);
              }}
            />
          </label>

          <div class="prism-feedback-diag-box">
            <label class="prism-switch-row">
              <span class="prism-switch-copy">
                <span class="prism-switch-title">{t("feedback.diagToggleTitle")}</span>
                <span class="prism-switch-desc">{t("feedback.diagToggleDesc")}</span>
              </span>
              <input
                type="checkbox"
                class="prism-switch"
                checked={includeDiagnostics}
                onChange={(e) =>
                  setIncludeDiagnostics((e.currentTarget as HTMLInputElement).checked)
                }
              />
            </label>
            {includeDiagnostics && diagnosticsText && (
              <div class="prism-feedback-diag-preview-wrap">
                <button
                  type="button"
                  class="prism-inline-link"
                  onClick={() => setShowDiagnosticsPreview((v) => !v)}
                >
                  {showDiagnosticsPreview
                    ? t("feedback.diagHidePreview")
                    : t("feedback.diagShowPreview")}
                </button>
                {showDiagnosticsPreview && (
                  <pre class="prism-feedback-diag-pre">{diagnosticsText}</pre>
                )}
              </div>
            )}
          </div>

          <div class="prism-feedback-privacy-note">
            <ShieldCheckIcon size={13} class="prism-prefs-trust-icon" />
            <span>{t("feedback.privacyNote")}</span>
          </div>

          {localError && <div class="prism-test-banner is-err">{localError}</div>}

          {submitResult && (
            <div
              class={`prism-test-banner ${
                submitResult.ok ? "is-ok" : "is-err"
              } prism-feedback-status-banner`}
            >
              <div class="prism-feedback-status-text">
                {submitResult.ok && <CheckIcon size={14} class="prism-test-icon" />}
                <span>
                  {submitResult.delivery === "direct" && submitResult.ok
                    ? t("feedback.sentDirectOk", { email: submitResult.recipientEmail })
                    : submitResult.delivery === "mailto" && submitResult.ok
                      ? t("feedback.openedMailtoOk", { email: submitResult.recipientEmail })
                      : t("feedback.sendFailedFallback", {
                          error: submitResult.error || t("common.error"),
                        })}
                </span>
              </div>
              {!submitResult.ok && (submitResult.mailtoUrl || submitResult.gmailUrl) && (
                <div class="prism-feedback-fallback-actions">
                  {submitResult.mailtoUrl && (
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => onOpenMailto(submitResult.mailtoUrl!)}
                    >
                      <MailIcon size={11} />
                      <span>{t("feedback.openMailAppBtn")}</span>
                    </button>
                  )}
                  {submitResult.gmailUrl && (
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => onOpenExternalUrl(submitResult.gmailUrl!)}
                    >
                      <GlobeIcon size={11} />
                      <span>{t("feedback.openGmailBtn")}</span>
                    </button>
                  )}
                  {submitResult.clipboardText && (
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => {
                        onCopyText(submitResult.clipboardText!);
                        setCopiedFeedback(true);
                        setTimeout(() => setCopiedFeedback(false), 1800);
                      }}
                    >
                      {copiedFeedback ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                      <span>{copiedFeedback ? t("common.copied") : t("feedback.copyFeedbackBtn")}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div class="prism-feedback-actions">
            <button
              type="submit"
              class="prism-btn-primary prism-btn-inline-icon"
              disabled={submitting || message.trim().length < 3}
            >
              <SendIcon size={13} />
              <span>
                {submitting
                  ? t("feedback.sending")
                  : directSendConfigured
                    ? t("feedback.sendDirectBtn")
                    : t("feedback.sendEmailBtn")}
              </span>
            </button>

            <div class="prism-feedback-alt-btns">
              {directSendConfigured && (
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  disabled={submitting}
                  onClick={handleOpenMailClient}
                >
                  <MailIcon size={13} />
                  <span>{t("feedback.openMailAppBtn")}</span>
                </button>
              )}
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                disabled={submitting}
                onClick={handleOpenGmail}
              >
                <GlobeIcon size={13} />
                <span>{t("feedback.openGmailBtn")}</span>
              </button>
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                disabled={submitting}
                onClick={handleCopyFormatted}
              >
                {copiedFeedback ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                <span>{copiedFeedback ? t("common.copied") : t("feedback.copyFeedbackBtn")}</span>
              </button>
              <button
                type="button"
                class="prism-inline-link"
                onClick={handleOpenGitHub}
              >
                {t("feedback.openGitHubBtn")}
              </button>
            </div>
          </div>
        </form>
      </div>

      <div class="prism-settings-section" data-setting-id="feedback-diagnostics-report">
        <div class="prism-section-label">{t("diagnostics.sectionTitle")}</div>
        <div class="prism-appearance-card prism-feedback-card">
          <div class="prism-switch-copy">
            <span class="prism-switch-title">{t("diagnostics.cardTitle")}</span>
            <span class="prism-switch-desc">{t("diagnostics.cardDesc")}</span>
          </div>
          <div class="prism-feedback-privacy-note">
            <ShieldCheckIcon size={13} class="prism-prefs-trust-icon" />
            <span>{t("diagnostics.redactionGuarantee")}</span>
          </div>
          <div class="prism-diagnostics-card-actions">
            {onOpenDiagnosticsReport && (
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                onClick={onOpenDiagnosticsReport}
              >
                <FileTextIcon size={13} />
                <span>{t("diagnostics.viewReportBtn")}</span>
              </button>
            )}
            {onCopyDiagnosticsReport && (
              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                onClick={onCopyDiagnosticsReport}
              >
                {copiedDiagnosticsReport ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                <span>
                  {copiedDiagnosticsReport ? t("common.copied") : t("diagnostics.copyReportBtn")}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div class="prism-settings-section" data-setting-id="auto-error-reporting">
        <div class="prism-section-label">{t("feedback.autoErrorSectionTitle")}</div>
        <div class="prism-appearance-card prism-feedback-card">
          <label class="prism-switch-row">
            <span class="prism-switch-copy">
              <span class="prism-switch-title">{t("feedback.autoErrorTitle")}</span>
              <span class="prism-switch-desc">
                {t("feedback.autoErrorDesc", { email: recipientEmail })}
              </span>
            </span>
            <input
              type="checkbox"
              class="prism-switch"
              checked={autoErrorEnabled}
              onChange={(e) =>
                onToggleAutoErrorReporting((e.currentTarget as HTMLInputElement).checked)
              }
            />
          </label>

          <div class="prism-feedback-auto-status-row">
            <span
              class={`prism-key-pill ${
                autoErrorEnabled && autoErrorEndpointReady ? "is-saved" : ""
              }`}
            >
              {!autoErrorEnabled
                ? t("feedback.autoErrorStatusPaused")
                : autoErrorEndpointReady
                  ? t("feedback.autoErrorStatusActive")
                  : t("feedback.autoErrorStatusLocalOnly")}
            </span>
            <span class="prism-field-hint">
              {t("feedback.autoErrorSessionCount", { count: String(autoErrorSentCount) })}
            </span>
          </div>

          <div class="prism-feedback-privacy-note">
            <ShieldCheckIcon size={13} class="prism-prefs-trust-icon" />
            <span>{t("feedback.autoErrorPrivacyNote")}</span>
          </div>

          {recentCapturedErrors.length > 0 && (
            <div class="prism-feedback-diag-preview-wrap">
              <button
                type="button"
                class="prism-inline-link"
                onClick={() => setShowCapturedErrors((v) => !v)}
              >
                {showCapturedErrors
                  ? t("feedback.autoErrorHideLog")
                  : t("feedback.autoErrorShowLog", {
                      count: String(recentCapturedErrors.length),
                    })}
              </button>
              {showCapturedErrors && (
                <pre class="prism-feedback-diag-pre">{recentErrorsText}</pre>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
