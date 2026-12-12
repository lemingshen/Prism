import { withBase } from "@rspress/core/runtime";
import type { JSX } from "react";

export type SupportLang = "en" | "zh-CN" | "zh-HK" | "ja-JP" | "ko-KR";

export const BUY_ME_A_COFFEE_URL = "https://buymeacoffee.com/lemingshen";
export const AIFADIAN_URL = "https://afdian.com/a/jamesleming?utm_source=copylink&utm_medium=link";

interface SupportCopy {
  eyebrow: string;
  title: string;
  desc: string;
  buttonLabel: string;
  afdianLabel: string;
  directLinkPrefix: string;
  bmcQrCaption: string;
  afdianQrCaption: string;
  qrAlt: string;
  afdianQrAlt: string;
}

const COPY: Record<SupportLang, SupportCopy> = {
  en: {
    eyebrow: "Support Prism",
    title: "Enjoying Prism? Support ongoing development",
    desc: "Prism is 100% free, open-source (MIT), zero-telemetry, and independently built for Zotero researchers. If it saves you hours of reading, synthesizing, or writing, your support helps fuel ongoing updates and new features.",
    buttonLabel: "Buy Me a Coffee",
    afdianLabel: "Aifadian (爱发电)",
    directLinkPrefix: "Direct links:",
    bmcQrCaption: "Buy Me a Coffee",
    afdianQrCaption: "Aifadian (爱发电)",
    qrAlt: "Buy Me a Coffee QR Code — buymeacoffee.com/lemingshen",
    afdianQrAlt: "Aifadian (爱发电) QR Code — afdian.com/a/jamesleming",
  },
  "zh-CN": {
    eyebrow: "支持 Prism",
    title: "觉得 Prism 好用？欢迎支持作者持续迭代",
    desc: "Prism 完全免费、MIT 开源、零遥测，由独立开发者为 Zotero 科研用户倾心打造。如果它为你节省了大量文献精读、综合梳理与论文写作时间，欢迎通过爱发电或 Buy Me a Coffee 支持项目持续更新！",
    buttonLabel: "Buy Me a Coffee",
    afdianLabel: "爱发电赞助",
    directLinkPrefix: "赞助链接：",
    bmcQrCaption: "Buy Me a Coffee",
    afdianQrCaption: "微信 / 支付宝 · 爱发电",
    qrAlt: "Buy Me a Coffee 二维码 — buymeacoffee.com/lemingshen",
    afdianQrAlt: "爱发电二维码 — afdian.com/a/jamesleming",
  },
  "zh-HK": {
    eyebrow: "支援 Prism",
    title: "覺得 Prism 好用？歡迎支援作者持續更新",
    desc: "Prism 完全免費、MIT 開源、零遙測，由獨立開發者為 Zotero 科研用戶用心打造。如果它為你節省了大量精讀、綜合梳理與寫作時間，歡迎透過愛發電或 Buy Me a Coffee 支援專案持續更新！",
    buttonLabel: "Buy Me a Coffee",
    afdianLabel: "愛發電贊助",
    directLinkPrefix: "贊助連結：",
    bmcQrCaption: "Buy Me a Coffee",
    afdianQrCaption: "愛發電二維碼",
    qrAlt: "Buy Me a Coffee 二維碼 — buymeacoffee.com/lemingshen",
    afdianQrAlt: "愛發電二維碼 — afdian.com/a/jamesleming",
  },
  "ja-JP": {
    eyebrow: "Prism を支援",
    title: "Prism がお役に立ちましたら、継続開発への応援を",
    desc: "Prism は完全無料・MIT オープンソース・テレメトリゼロで、Zotero を使う研究者のために個人開発されています。論文読解や執筆の効率化に役立ちましたら、Buy Me a Coffee または Aifadian（爱发电）より応援いただけると励みになります。",
    buttonLabel: "Buy Me a Coffee",
    afdianLabel: "Aifadian (爱发电)",
    directLinkPrefix: "直接リンク:",
    bmcQrCaption: "Buy Me a Coffee",
    afdianQrCaption: "Aifadian (爱发电)",
    qrAlt: "Buy Me a Coffee QR コード — buymeacoffee.com/lemingshen",
    afdianQrAlt: "Aifadian (爱发电) QR コード — afdian.com/a/jamesleming",
  },
  "ko-KR": {
    eyebrow: "Prism 후원하기",
    title: "Prism이 연구에 도움이 되셨나요? 지속적인 개발을 응원해 주세요",
    desc: "Prism은 100% 무료·MIT 오픈소스·텔레메트리 제로로 Zotero 연구자를 위해 독립 개발되고 있습니다. 논문 정독과 정리·집필 시간을 아껴 주었다면 Buy Me a Coffee 또는 Aifadian(爱发电)으로 응원해 주세요.",
    buttonLabel: "Buy Me a Coffee",
    afdianLabel: "Aifadian (爱发电)",
    directLinkPrefix: "후원 링크:",
    bmcQrCaption: "Buy Me a Coffee",
    afdianQrCaption: "Aifadian (爱发电)",
    qrAlt: "Buy Me a Coffee QR 코드 — buymeacoffee.com/lemingshen",
    afdianQrAlt: "Aifadian (爱发电) QR 코드 — afdian.com/a/jamesleming",
  },
};

function CoffeeCupIcon(): JSX.Element {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 8h1a4 4 0 0 1 0 8h-1" />
      <path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" />
      <line x1="6" y1="2" x2="6" y2="4" />
      <line x1="10" y1="2" x2="10" y2="4" />
      <line x1="14" y1="2" x2="14" y2="4" />
    </svg>
  );
}

function BoltIcon(): JSX.Element {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}

export function SupportCard({
  lang = "en",
  compact = false,
}: {
  lang?: SupportLang;
  compact?: boolean;
}): JSX.Element {
  const c = COPY[lang] ?? COPY.en;
  const bmcQrSrc = withBase("/images/buy-me-a-coffee.png");
  const afdianQrSrc = withBase("/images/aifadian.png");
  const qrSize = compact ? 124 : 138;

  return (
    <div className={`prism-support-card${compact ? " is-compact" : ""}`}>
      <div className="prism-support-copy">
        <span className="prism-support-eyebrow">{c.eyebrow}</span>
        <h3 className="prism-support-title">{c.title}</h3>
        <p className="prism-support-desc">{c.desc}</p>
        <div className="prism-support-actions">
          <a
            className="prism-bmc-btn"
            href={BUY_ME_A_COFFEE_URL}
            target="_blank"
            rel="noreferrer"
          >
            <CoffeeCupIcon />
            <span>{c.buttonLabel}</span>
          </a>
          <a
            className="prism-afdian-btn"
            href={AIFADIAN_URL}
            target="_blank"
            rel="noreferrer"
          >
            <BoltIcon />
            <span>{c.afdianLabel}</span>
          </a>
        </div>
        <div className="prism-support-url-wrap">
          <span className="prism-support-url-label">{c.directLinkPrefix}</span>{" "}
          <a
            className="prism-support-url-link"
            href={BUY_ME_A_COFFEE_URL}
            target="_blank"
            rel="noreferrer"
          >
            buymeacoffee.com/lemingshen
          </a>
          <span className="prism-support-url-sep" aria-hidden="true">
            {" · "}
          </span>
          <a
            className="prism-support-url-link"
            href={AIFADIAN_URL}
            target="_blank"
            rel="noreferrer"
          >
            afdian.com/a/jamesleming
          </a>
        </div>
      </div>

      <div className="prism-support-qr-group">
        <div className="prism-support-qr-col">
          <a
            className="prism-support-qr-frame"
            href={BUY_ME_A_COFFEE_URL}
            target="_blank"
            rel="noreferrer"
            title={c.qrAlt}
          >
            <img
              src={bmcQrSrc}
              alt={c.qrAlt}
              width={qrSize}
              height={qrSize}
              loading="lazy"
              className="prism-support-qr-img"
            />
          </a>
          <span className="prism-support-qr-caption">{c.bmcQrCaption}</span>
        </div>

        <div className="prism-support-qr-col">
          <a
            className="prism-support-qr-frame is-afdian"
            href={AIFADIAN_URL}
            target="_blank"
            rel="noreferrer"
            title={c.afdianQrAlt}
          >
            <img
              src={afdianQrSrc}
              alt={c.afdianQrAlt}
              width={qrSize}
              height={qrSize}
              loading="lazy"
              className="prism-support-qr-img"
            />
          </a>
          <span className="prism-support-qr-caption">{c.afdianQrCaption}</span>
        </div>
      </div>
    </div>
  );
}
