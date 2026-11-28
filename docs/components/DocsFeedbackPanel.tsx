import type { FormEvent, JSX } from "react";
import { useEffect, useMemo, useState } from "react";
import type { DocLang } from "./DocFlagIcons";

declare const __PRISM_VERSION__: string;
declare const __PRISM_FEEDBACK_ENDPOINT__: string;
declare const __PRISM_WEB3FORMS_KEY__: string;

const FEEDBACK_RECIPIENT_EMAIL = "james.leming.shen@gmail.com";
const WEB3FORMS_SUBMIT_URL = "https://api.web3forms.com/submit";
const GITHUB_NEW_ISSUE_URL = "https://github.com/lemingshen/Prism/issues/new";

const MAX_SUBJECT_CHARS = 140;
const MAX_MESSAGE_CHARS = 5000;
const MAX_EMAIL_CHARS = 160;
const MAX_MAILTO_CHARS = 1900;

type FeedbackCategory = "bug" | "feature" | "ux" | "general";

const CATEGORY_ORDER: FeedbackCategory[] = ["bug", "feature", "ux", "general"];

const CATEGORY_SUBJECT_TAGS: Record<FeedbackCategory, string> = {
  bug: "Bug Report",
  feature: "Feature Request",
  ux: "UI / Experience",
  general: "General Feedback",
};

const BASIC_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function redactSecrets(text: string): string {
  return text
    .replace(/\b(sk-(?:proj-|ant-api\d+-|ant-|or-v1-)?[A-Za-z0-9_-]{16,})\b/g, "[REDACTED_KEY]")
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_KEY]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, "[REDACTED_TOKEN]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, "$1[REDACTED_TOKEN]");
}

function isValidHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" && Boolean(u.hostname);
  } catch {
    return false;
  }
}

interface DiagnosticsInfo {
  prismVersion: string;
  platform: string;
  docsLocale: string;
  source: string;
}

interface FeedbackCopy {
  recipientLabel: string;
  copyBtn: string;
  copiedBtn: string;
  modeDirect: string;
  modeMailApp: string;
  categoryLabel: string;
  categories: Record<FeedbackCategory, string>;
  ratingLabel: string;
  subjectLabel: string;
  subjectPh: string;
  messageLabel: string;
  messagePh: string;
  replyEmailLabel: string;
  replyEmailPh: string;
  diagTitle: string;
  diagDesc: string;
  diagShow: string;
  diagHide: string;
  privacyNote: string;
  validationMinMsg: string;
  validationEmail: string;
  sendDirectBtn: string;
  sendEmailBtn: string;
  sendingBtn: string;
  openMailAppBtn: string;
  openGmailBtn: string;
  copyFeedbackBtn: string;
  openGitHubBtn: string;
  sentDirectOk: (email: string) => string;
  openedMailtoOk: (email: string) => string;
  sendFailed: (error: string) => string;
}

const COPY: Record<DocLang, FeedbackCopy> = {
  en: {
    recipientLabel: "Developer email",
    copyBtn: "Copy",
    copiedBtn: "Copied",
    modeDirect: "Direct Delivery",
    modeMailApp: "Mail App / Webmail",
    categoryLabel: "Category",
    categories: {
      bug: "Bug Report",
      feature: "Feature Request",
      ux: "UI / Experience",
      general: "General Feedback",
    },
    ratingLabel: "Overall experience (optional)",
    subjectLabel: "Subject (optional)",
    subjectPh: "Brief summary of your bug, idea, or question",
    messageLabel: "Message",
    messagePh: "Share details, steps to reproduce, or feature ideas…",
    replyEmailLabel: "Your email for a reply (optional)",
    replyEmailPh: "you@university.edu",
    diagTitle: "Include anonymous environment info",
    diagDesc: "Attaches Prism version, OS family, and docs locale. Never includes keys or personal data.",
    diagShow: "Preview environment info",
    diagHide: "Hide preview",
    privacyNote: "API keys and tokens are automatically scrubbed before sending or copying.",
    validationMinMsg: "Please enter at least a few words of feedback.",
    validationEmail: "Please enter a valid reply email address, or leave it blank.",
    sendDirectBtn: "Send Feedback",
    sendEmailBtn: "Compose Email",
    sendingBtn: "Sending…",
    openMailAppBtn: "Open Mail App",
    openGmailBtn: "Open in Gmail",
    copyFeedbackBtn: "Copy Formatted",
    openGitHubBtn: "Open GitHub Issue",
    sentDirectOk: (email) => `Thank you — your feedback was delivered to ${email}.`,
    openedMailtoOk: (email) => `Opened your mail client addressed to ${email}.`,
    sendFailed: (err) => `Direct delivery failed (${err}). Use Mail App, Gmail, or Copy below.`,
  },
  "zh-CN": {
    recipientLabel: "开发者邮箱",
    copyBtn: "复制",
    copiedBtn: "已复制",
    modeDirect: "页面直发",
    modeMailApp: "邮箱客户端 / 网页邮箱",
    categoryLabel: "反馈类型",
    categories: {
      bug: "问题反馈",
      feature: "功能建议",
      ux: "界面 / 体验",
      general: "综合反馈",
    },
    ratingLabel: "整体体验评分（可选）",
    subjectLabel: "主题（可选）",
    subjectPh: "简要概述您遇到的问题、想法或建议",
    messageLabel: "反馈内容",
    messagePh: "请描述详细情况、复现步骤或您期望的新功能…",
    replyEmailLabel: "您的回复邮箱（可选）",
    replyEmailPh: "you@university.edu",
    diagTitle: "附带匿名环境信息",
    diagDesc: "仅包含 Prism 版本、操作系统类型与文档语言，绝不包含密钥或个人数据。",
    diagShow: "预览环境信息",
    diagHide: "隐藏预览",
    privacyNote: "发送或复制前将自动脱敏清理可能误贴入的 API 密钥与令牌。",
    validationMinMsg: "请至少输入几个字的反馈内容。",
    validationEmail: "请输入有效的回复邮箱地址，或保持为空。",
    sendDirectBtn: "直接发送反馈",
    sendEmailBtn: "打开邮件撰写",
    sendingBtn: "正在发送…",
    openMailAppBtn: "调用邮箱客户端",
    openGmailBtn: "在 Gmail 中撰写",
    copyFeedbackBtn: "复制完整内容",
    openGitHubBtn: "前往 GitHub Issue",
    sentDirectOk: (email) => `感谢反馈！内容已直接发送至 ${email}。`,
    openedMailtoOk: (email) => `已为您唤起邮件客户端，收件人：${email}。`,
    sendFailed: (err) => `直发失败（${err}），请使用下方邮箱客户端、Gmail 或复制内容。`,
  },
  "zh-HK": {
    recipientLabel: "開發者電郵",
    copyBtn: "複製",
    copiedBtn: "已複製",
    modeDirect: "頁面直傳",
    modeMailApp: "電郵程式 / 網頁電郵",
    categoryLabel: "回饋類別",
    categories: {
      bug: "問題回報",
      feature: "功能建議",
      ux: "介面 / 體驗",
      general: "一般意見",
    },
    ratingLabel: "整體體驗評分（選填）",
    subjectLabel: "主旨（選填）",
    subjectPh: "簡短摘要你遇到的問題、構想或建議",
    messageLabel: "回饋內容",
    messagePh: "請分享詳細情況、重現步驟或功能建議…",
    replyEmailLabel: "你的回覆電郵（選填）",
    replyEmailPh: "you@university.edu",
    diagTitle: "附加匿名環境資訊",
    diagDesc: "僅包含 Prism 版本、作業系統與文件語言，絕不包含金鑰或個人資料。",
    diagShow: "預覽環境資訊",
    diagHide: "隱藏預覽",
    privacyNote: "傳送或複製前會自動清除可能誤貼的 API 金鑰與權杖。",
    validationMinMsg: "請至少輸入幾個字的回饋內容。",
    validationEmail: "請輸入有效的回覆電郵地址，或留空。",
    sendDirectBtn: "直接傳送回饋",
    sendEmailBtn: "開啟電郵撰寫",
    sendingBtn: "正在傳送…",
    openMailAppBtn: "開啟電郵程式",
    openGmailBtn: "在 Gmail 撰寫",
    copyFeedbackBtn: "複製完整內容",
    openGitHubBtn: "前往 GitHub Issue",
    sentDirectOk: (email) => `多謝回饋！訊息已直接送達 ${email}。`,
    openedMailtoOk: (email) => `已開啟電郵程式，收件人：${email}。`,
    sendFailed: (err) => `直傳失敗（${err}），請改用下方電郵程式、Gmail 或複製內容。`,
  },
  "ja-JP": {
    recipientLabel: "開発者メール",
    copyBtn: "コピー",
    copiedBtn: "コピー済",
    modeDirect: "ページ内直接送信",
    modeMailApp: "メールアプリ / Webメール",
    categoryLabel: "カテゴリ",
    categories: {
      bug: "バグ報告",
      feature: "機能要望",
      ux: "UI / 操作性",
      general: "一般的なご意見",
    },
    ratingLabel: "総合評価（任意）",
    subjectLabel: "件名（任意）",
    subjectPh: "不具合・ご提案・ご質問の要点を簡潔に",
    messageLabel: "メッセージ",
    messagePh: "詳細や再現手順、欲しい機能のアイデアをご記入ください…",
    replyEmailLabel: "返信用メールアドレス（任意）",
    replyEmailPh: "you@university.edu",
    diagTitle: "匿名の環境情報を添付する",
    diagDesc: "Prism バージョン・OS 種別・ドキュメント言語のみを添付します。キーや個人情報は含まれません。",
    diagShow: "環境情報をプレビュー",
    diagHide: "プレビューを閉じる",
    privacyNote: "送信・コピー前に API キーやトークンは自動的にマスクされます。",
    validationMinMsg: "フィードバックを数文字以上入力してください。",
    validationEmail: "有効なメールアドレスを入力するか、空欄にしてください。",
    sendDirectBtn: "フィードバックを送信",
    sendEmailBtn: "メールを作成",
    sendingBtn: "送信中…",
    openMailAppBtn: "メールアプリを開く",
    openGmailBtn: "Gmail で作成",
    copyFeedbackBtn: "整形済みテキストをコピー",
    openGitHubBtn: "GitHub Issue を開く",
    sentDirectOk: (email) => `ありがとうございます。フィードバックを ${email} へ送信しました。`,
    openedMailtoOk: (email) => `${email} 宛てのメール作成画面を開きました。`,
    sendFailed: (err) => `直接送信に失敗しました（${err}）。下のメールアプリ・Gmail・コピーをご利用ください。`,
  },
  "ko-KR": {
    recipientLabel: "개발자 이메일",
    copyBtn: "복사",
    copiedBtn: "복사됨",
    modeDirect: "페이지 바로 전송",
    modeMailApp: "메일 앱 / 웹메일",
    categoryLabel: "분류",
    categories: {
      bug: "버그 제보",
      feature: "기능 제안",
      ux: "UI / 사용자 경험",
      general: "일반 의견",
    },
    ratingLabel: "전반적인 만족도 (선택)",
    subjectLabel: "제목 (선택)",
    subjectPh: "버그, 아이디어 또는 질문을 간단히 요약해 주세요",
    messageLabel: "내용",
    messagePh: "자세한 내용, 재현 단계 또는 기능 아이디어를 남겨 주세요…",
    replyEmailLabel: "답변 받을 이메일 (선택)",
    replyEmailPh: "you@university.edu",
    diagTitle: "익명 환경 정보 포함",
    diagDesc: "Prism 버전, OS 종류, 문서 언어만 포함됩니다. API 키나 개인 정보는 절대 포함되지 않습니다.",
    diagShow: "환경 정보 미리보기",
    diagHide: "미리보기 숨기기",
    privacyNote: "전송 또는 복사 전에 API 키와 토큰은 자동으로 마스킹됩니다.",
    validationMinMsg: "피드백 내용을 최소 몇 글자 이상 입력해 주세요.",
    validationEmail: "올바른 이메일 주소를 입력하거나 비워 두세요.",
    sendDirectBtn: "피드백 바로 보내기",
    sendEmailBtn: "이메일 작성",
    sendingBtn: "전송 중…",
    openMailAppBtn: "메일 앱 열기",
    openGmailBtn: "Gmail에서 작성",
    copyFeedbackBtn: "포맷된 내용 복사",
    openGitHubBtn: "GitHub Issue 열기",
    sentDirectOk: (email) => `감사합니다. 피드백이 ${email}로 정상 전달되었습니다.`,
    openedMailtoOk: (email) => `${email} 수신 메일 작성 창을 열었습니다.`,
    sendFailed: (err) => `바로 전송에 실패했습니다 (${err}). 아래 메일 앱, Gmail 또는 복사를 이용해 주세요.`,
  },
};

function detectBrowserPlatform(): string {
  if (typeof navigator === "undefined") return "web";
  const ua = navigator.userAgent || "";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macOS (Web)";
  if (/Windows/i.test(ua)) return "Windows (Web)";
  if (/Linux/i.test(ua)) return "Linux (Web)";
  return "Web";
}

export function DocsFeedbackPanel({ lang = "en" }: { lang?: DocLang }): JSX.Element {
  const c = COPY[lang] ?? COPY.en;
  const version = typeof __PRISM_VERSION__ !== "undefined" ? __PRISM_VERSION__ : "1.2.3";
  const web3Key = typeof __PRISM_WEB3FORMS_KEY__ !== "undefined" ? __PRISM_WEB3FORMS_KEY__.trim() : "";
  const customEndpoint =
    typeof __PRISM_FEEDBACK_ENDPOINT__ !== "undefined" ? __PRISM_FEEDBACK_ENDPOINT__.trim() : "";
  const directSendConfigured = Boolean(web3Key || (customEndpoint && isValidHttpsUrl(customEndpoint)));

  const [category, setCategory] = useState<FeedbackCategory>("general");
  const [rating, setRating] = useState(0);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [replyEmail, setReplyEmail] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [showDiagPreview, setShowDiagPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedRecipient, setCopiedRecipient] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [platform, setPlatform] = useState("Web");

  useEffect(() => {
    setPlatform(detectBrowserPlatform());
  }, []);

  const diagnostics: DiagnosticsInfo = useMemo(
    () => ({
      prismVersion: version,
      platform,
      docsLocale: lang,
      source: "Prism Online Docs",
    }),
    [version, platform, lang],
  );

  const diagnosticsBlock = useMemo(
    () =>
      [
        `Prism: v${diagnostics.prismVersion}`,
        `Platform: ${diagnostics.platform}`,
        `Docs Locale: ${diagnostics.docsLocale}`,
        `Source: ${diagnostics.source}`,
      ].join("\n"),
    [diagnostics],
  );

  const trySanitize = () => {
    const cleanMsg = redactSecrets(message.replace(/\r\n?/g, "\n").trim()).slice(
      0,
      MAX_MESSAGE_CHARS,
    );
    if (cleanMsg.length < 3) return null;
    const cleanSub = redactSecrets(subject.replace(/\s+/g, " ").trim()).slice(0, MAX_SUBJECT_CHARS);
    const trimmedEmail = replyEmail.trim().slice(0, MAX_EMAIL_CHARS);
    if (trimmedEmail && !BASIC_EMAIL_RE.test(trimmedEmail)) return null;
    return {
      category,
      subject: cleanSub,
      message: cleanMsg,
      replyEmail: trimmedEmail || undefined,
      rating: rating > 0 ? rating : undefined,
      includeDiagnostics,
    };
  };

  const validate = () => {
    const cleanMsg = redactSecrets(message.replace(/\r\n?/g, "\n").trim()).slice(
      0,
      MAX_MESSAGE_CHARS,
    );
    if (cleanMsg.length < 3) {
      setStatus({ ok: false, text: c.validationMinMsg });
      return null;
    }
    const cleanSub = redactSecrets(subject.replace(/\s+/g, " ").trim()).slice(0, MAX_SUBJECT_CHARS);
    const trimmedEmail = replyEmail.trim().slice(0, MAX_EMAIL_CHARS);
    if (trimmedEmail && !BASIC_EMAIL_RE.test(trimmedEmail)) {
      setStatus({ ok: false, text: c.validationEmail });
      return null;
    }
    return {
      category,
      subject: cleanSub,
      message: cleanMsg,
      replyEmail: trimmedEmail || undefined,
      rating: rating > 0 ? rating : undefined,
      includeDiagnostics,
    };
  };

  const buildSubject = (sanitized: NonNullable<ReturnType<typeof validate>>) => {
    const tag = CATEGORY_SUBJECT_TAGS[sanitized.category];
    return sanitized.subject ? `[Prism ${tag}] ${sanitized.subject}` : `[Prism ${tag}] User Feedback`;
  };

  const buildBody = (sanitized: NonNullable<ReturnType<typeof validate>>) => {
    const lines: string[] = [`Category: ${CATEGORY_SUBJECT_TAGS[sanitized.category]}`];
    if (sanitized.rating) {
      lines.push(
        `Rating: ${"★".repeat(sanitized.rating)}${"☆".repeat(5 - sanitized.rating)} (${sanitized.rating}/5)`,
      );
    }
    if (sanitized.replyEmail) {
      lines.push(`Reply-To: ${sanitized.replyEmail}`);
    }
    lines.push("", sanitized.message);
    if (sanitized.includeDiagnostics) {
      lines.push(
        "",
        "---",
        "Environment (anonymous, no keys or library data):",
        diagnosticsBlock,
      );
    }
    return redactSecrets(lines.join("\n").trim());
  };

  const buildMailtoUrl = (sanitized: NonNullable<ReturnType<typeof validate>>) => {
    const sub = buildSubject(sanitized);
    const fullBody = buildBody(sanitized);
    const prefix = `mailto:${FEEDBACK_RECIPIENT_EMAIL}?subject=${encodeURIComponent(sub)}&body=`;
    const remaining = Math.max(120, MAX_MAILTO_CHARS - prefix.length);
    let body = fullBody;
    let encoded = encodeURIComponent(body);
    while (encoded.length > remaining && body.length > 40) {
      body = body.slice(0, Math.floor(body.length * 0.85));
      encoded = encodeURIComponent(body);
    }
    return `${prefix}${encoded}`;
  };

  const buildGmailUrl = (sanitized: NonNullable<ReturnType<typeof validate>>) => {
    const params = new URLSearchParams({
      view: "cm",
      fs: "1",
      to: FEEDBACK_RECIPIENT_EMAIL,
      su: buildSubject(sanitized),
      body: buildBody(sanitized).slice(0, 1800),
    });
    return `https://mail.google.com/mail/?${params.toString()}`;
  };

  const buildGitHubIssueUrl = (sanitized: ReturnType<typeof validate>) => {
    if (!sanitized) return GITHUB_NEW_ISSUE_URL;
    const params = new URLSearchParams({
      title: buildSubject(sanitized),
      body: buildBody(sanitized).slice(0, 2400),
    });
    return `${GITHUB_NEW_ISSUE_URL}?${params.toString()}`;
  };

  const copyText = async (text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const sanitized = validate();
    if (!sanitized) return;

    if (!directSendConfigured) {
      window.location.href = buildMailtoUrl(sanitized);
      setStatus({ ok: true, text: c.openedMailtoOk(FEEDBACK_RECIPIENT_EMAIL) });
      return;
    }

    setSubmitting(true);
    setStatus(null);
    try {
      const sub = buildSubject(sanitized);
      const bodyText = buildBody(sanitized);
      let url: string;
      let payload: Record<string, unknown>;

      if (web3Key) {
        url = WEB3FORMS_SUBMIT_URL;
        payload = {
          access_key: web3Key,
          subject: sub,
          from_name: "Prism Docs",
          category: CATEGORY_SUBJECT_TAGS[sanitized.category],
          message: bodyText,
          botcheck: "",
          ...(sanitized.replyEmail
            ? { email: sanitized.replyEmail, replyto: sanitized.replyEmail }
            : {}),
          ...(sanitized.rating ? { rating: `${sanitized.rating}/5` } : {}),
          ...(sanitized.includeDiagnostics
            ? {
                prism_version: diagnostics.prismVersion,
                platform: diagnostics.platform,
                docs_locale: diagnostics.docsLocale,
              }
            : {}),
        };
      } else {
        url = customEndpoint;
        payload = {
          _subject: sub,
          subject: sub,
          category: CATEGORY_SUBJECT_TAGS[sanitized.category],
          message: bodyText,
          ...(sanitized.replyEmail
            ? { email: sanitized.replyEmail, _replyto: sanitized.replyEmail }
            : {}),
          ...(sanitized.rating ? { rating: `${sanitized.rating}/5` } : {}),
          ...(sanitized.includeDiagnostics ? { diagnostics } : {}),
        };
      }

      const isGoogleAppsScript = /^https:\/\/script\.google\.com\//i.test(url);
      const res = await fetch(url, {
        method: "POST",
        redirect: "follow",
        headers: isGoogleAppsScript
          ? { "Content-Type": "text/plain;charset=utf-8" }
          : { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const raw = await res.text();
      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // Ignore non-JSON body
      }

      if (!res.ok || parsed?.success === false || parsed?.ok === false) {
        const errMsg =
          (typeof parsed?.message === "string" && parsed.message) ||
          (typeof parsed?.error === "string" && parsed.error) ||
          `HTTP ${res.status}`;
        throw new Error(redactSecrets(errMsg));
      }

      setSubject("");
      setMessage("");
      setRating(0);
      setStatus({ ok: true, text: c.sentDirectOk(FEEDBACK_RECIPIENT_EMAIL) });
    } catch (err) {
      const errText = err instanceof Error ? err.message : String(err);
      setStatus({ ok: false, text: c.sendFailed(errText) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="prism-fb-card" onSubmit={(e) => void handleSubmit(e)}>
      <div className="prism-fb-header">
        <div className="prism-fb-recipient">
          <span className="prism-fb-recipient-label">{c.recipientLabel}</span>
          <code className="prism-fb-email-code">{FEEDBACK_RECIPIENT_EMAIL}</code>
          <button
            type="button"
            className="prism-fb-mini-btn"
            onClick={() => {
              void copyText(FEEDBACK_RECIPIENT_EMAIL);
              setCopiedRecipient(true);
              setTimeout(() => setCopiedRecipient(false), 1600);
            }}
          >
            {copiedRecipient ? c.copiedBtn : c.copyBtn}
          </button>
        </div>
        <span className={`prism-fb-mode-pill${directSendConfigured ? " is-direct" : ""}`}>
          {directSendConfigured ? c.modeDirect : c.modeMailApp}
        </span>
      </div>

      {/* Category */}
      <div className="prism-fb-field">
        <span className="prism-fb-label">{c.categoryLabel}</span>
        <div className="prism-fb-chips" role="radiogroup" aria-label={c.categoryLabel}>
          {CATEGORY_ORDER.map((cat) => (
            <button
              key={cat}
              type="button"
              role="radio"
              aria-checked={category === cat}
              className={`prism-fb-chip${category === cat ? " is-active" : ""}`}
              onClick={() => {
                setCategory(cat);
                setStatus(null);
              }}
            >
              {c.categories[cat]}
            </button>
          ))}
        </div>
      </div>

      {/* Star Rating */}
      <div className="prism-fb-field">
        <span className="prism-fb-label">
          <span>{c.ratingLabel}</span>
          {rating > 0 ? <span className="prism-fb-hint">{rating}/5</span> : null}
        </span>
        <div className="prism-fb-stars" role="group" aria-label={c.ratingLabel}>
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              className={`prism-fb-star${rating >= star ? " is-filled" : ""}`}
              aria-pressed={rating >= star}
              aria-label={`${star} / 5`}
              onClick={() => setRating((curr) => (curr === star ? 0 : star))}
            >
              ★
            </button>
          ))}
        </div>
      </div>

      {/* Subject */}
      <label className="prism-fb-field">
        <span className="prism-fb-label">{c.subjectLabel}</span>
        <input
          type="text"
          className="prism-fb-input"
          maxLength={MAX_SUBJECT_CHARS}
          placeholder={c.subjectPh}
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            setStatus(null);
          }}
        />
      </label>

      {/* Message */}
      <label className="prism-fb-field">
        <span className="prism-fb-label">
          <span>{c.messageLabel}</span>
          <span className="prism-fb-hint">
            {message.length} / {MAX_MESSAGE_CHARS}
          </span>
        </span>
        <textarea
          className="prism-fb-input prism-fb-textarea"
          rows={6}
          maxLength={MAX_MESSAGE_CHARS}
          placeholder={c.messagePh}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            setStatus(null);
          }}
          required
        />
      </label>

      {/* Reply Email */}
      <label className="prism-fb-field">
        <span className="prism-fb-label">{c.replyEmailLabel}</span>
        <input
          type="email"
          className="prism-fb-input"
          maxLength={MAX_EMAIL_CHARS}
          placeholder={c.replyEmailPh}
          value={replyEmail}
          onChange={(e) => {
            setReplyEmail(e.target.value);
            setStatus(null);
          }}
        />
      </label>

      {/* Diagnostics */}
      <div className="prism-fb-diag">
        <label className="prism-fb-diag-row">
          <span className="prism-fb-diag-copy">
            <span className="prism-fb-diag-title">{c.diagTitle}</span>
            <span className="prism-fb-diag-desc">{c.diagDesc}</span>
          </span>
          <input
            type="checkbox"
            checked={includeDiagnostics}
            onChange={(e) => setIncludeDiagnostics(e.target.checked)}
          />
        </label>
        {includeDiagnostics ? (
          <div className="prism-fb-diag-preview-wrap">
            <button
              type="button"
              className="prism-fb-link-btn"
              onClick={() => setShowDiagPreview((v) => !v)}
            >
              {showDiagPreview ? c.diagHide : c.diagShow}
            </button>
            {showDiagPreview ? <pre className="prism-fb-diag-pre">{diagnosticsBlock}</pre> : null}
          </div>
        ) : null}
      </div>

      <p className="prism-fb-privacy">{c.privacyNote}</p>

      {status ? (
        <div className={`prism-fb-status${status.ok ? " is-ok" : " is-err"}`} role="status">
          {status.text}
        </div>
      ) : null}

      {/* Actions */}
      <div className="prism-fb-actions">
        <button
          type="submit"
          className="prism-cta-btn prism-cta-btn-primary prism-fb-submit"
          disabled={submitting || message.trim().length < 3}
        >
          {submitting ? c.sendingBtn : directSendConfigured ? c.sendDirectBtn : c.sendEmailBtn}
        </button>

        <div className="prism-fb-alt-actions">
          {directSendConfigured ? (
            <button
              type="button"
              className="prism-fb-sec-btn"
              disabled={submitting}
              onClick={() => {
                const sanitized = validate();
                if (!sanitized) return;
                window.location.href = buildMailtoUrl(sanitized);
              }}
            >
              {c.openMailAppBtn}
            </button>
          ) : null}
          <button
            type="button"
            className="prism-fb-sec-btn"
            disabled={submitting}
            onClick={() => {
              const sanitized = validate();
              if (!sanitized) return;
              window.open(buildGmailUrl(sanitized), "_blank", "noopener,noreferrer");
            }}
          >
            {c.openGmailBtn}
          </button>
          <button
            type="button"
            className="prism-fb-sec-btn"
            disabled={submitting}
            onClick={() => {
              const sanitized = validate();
              if (!sanitized) return;
              const formatted = [
                `To: ${FEEDBACK_RECIPIENT_EMAIL}`,
                `Subject: ${buildSubject(sanitized)}`,
                "",
                buildBody(sanitized),
              ].join("\n");
              void copyText(formatted);
              setCopiedFeedback(true);
              setTimeout(() => setCopiedFeedback(false), 1800);
            }}
          >
            {copiedFeedback ? c.copiedBtn : c.copyFeedbackBtn}
          </button>
          <a
            className="prism-fb-link-btn"
            href={buildGitHubIssueUrl(trySanitize())}
            target="_blank"
            rel="noreferrer"
          >
            {c.openGitHubBtn}
          </a>
        </div>
      </div>
    </form>
  );
}
