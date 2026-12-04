import { withBase } from "@rspress/core/runtime";
import type { JSX } from "react";

export type SupportLang = "en" | "zh-CN" | "zh-HK" | "ja-JP" | "ko-KR";

export const BUY_ME_A_COFFEE_URL = "https://buymeacoffee.com/lemingshen";

interface SupportCopy {
  eyebrow: string;
  title: string;
  desc: string;
  buttonLabel: string;
  directLinkPrefix: string;
  scanHint: string;
  qrAlt: string;
}

const COPY: Record<SupportLang, SupportCopy> = {
  en: {
    eyebrow: "Support Prism",
    title: "Enjoying Prism? Buy me a coffee",
    desc: "Prism is 100% free, open-source (MIT), zero-telemetry, and independently built for Zotero researchers. If it saves you hours of reading, synthesizing, or writing, your support helps fuel ongoing updates and new features.",
    buttonLabel: "Buy Me a Coffee",
    directLinkPrefix: "Direct link:",
    scanHint: "Scan with your phone camera",
    qrAlt: "Buy Me a Coffee QR Code — buymeacoffee.com/lemingshen",
  },
  "zh-CN": {
    eyebrow: "支持 Prism",
    title: "觉得 Prism 好用？欢迎请作者喝杯咖啡",
    desc: "Prism 完全免费、MIT 开源、零遥测，由独立开发者为 Zotero 科研用户倾心打造。如果它为你节省了大量文献精读、综合梳理与论文写作时间，欢迎请我喝杯咖啡，助力项目持续迭代！",
    buttonLabel: "请作者喝杯咖啡",
    directLinkPrefix: "赞助链接：",
    scanHint: "手机扫码即可支持",
    qrAlt: "Buy Me a Coffee 二维码 — buymeacoffee.com/lemingshen",
  },
  "zh-HK": {
    eyebrow: "支援 Prism",
    title: "覺得 Prism 好用？歡迎請作者喝杯咖啡",
    desc: "Prism 完全免費、MIT 開源、零遙測，由獨立開發者為 Zotero 科研用戶用心打造。如果它為你節省了大量精讀、綜合梳理與寫作時間，歡迎請我喝杯咖啡，支持專案持續更新！",
    buttonLabel: "請作者喝杯咖啡",
    directLinkPrefix: "贊助連結：",
    scanHint: "手機掃碼即可支援",
    qrAlt: "Buy Me a Coffee 二維碼 — buymeacoffee.com/lemingshen",
  },
  "ja-JP": {
    eyebrow: "Prism を支援",
    title: "Prism がお役に立ちましたら、コーヒー 1 杯の応援を",
    desc: "Prism は完全無料・MIT オープンソース・テレメトリゼロで、Zotero を使う研究者のために個人開発されています。論文読解や執筆の効率化に役立ちましたら、継続的な開発への応援をいただけると励みになります。",
    buttonLabel: "Buy Me a Coffee で支援",
    directLinkPrefix: "直接リンク:",
    scanHint: "スマホでスキャンして支援",
    qrAlt: "Buy Me a Coffee QR コード — buymeacoffee.com/lemingshen",
  },
  "ko-KR": {
    eyebrow: "Prism 후원하기",
    title: "Prism이 연구에 도움이 되셨나요? 커피 한 잔으로 응원해 주세요",
    desc: "Prism은 100% 무료·MIT 오픈소스·텔레메트리 제로로 Zotero 연구자를 위해 독립 개발되고 있습니다. 논문 정독과 정리·집필 시간을 아껴 주었다면, 지속적인 기능 개발을 위해 커피 한 잔으로 응원해 주세요.",
    buttonLabel: "Buy Me a Coffee 후원하기",
    directLinkPrefix: "후원 링크:",
    scanHint: "스마트폰으로 스캔해 후원",
    qrAlt: "Buy Me a Coffee QR 코드 — buymeacoffee.com/lemingshen",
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

export function SupportCard({
  lang = "en",
  compact = false,
}: {
  lang?: SupportLang;
  compact?: boolean;
}): JSX.Element {
  const c = COPY[lang] ?? COPY.en;
  const qrSrc = withBase("/images/buy-me-a-coffee.png");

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
          <span className="prism-support-url-wrap">
            <span className="prism-support-url-label">{c.directLinkPrefix}</span>{" "}
            <a
              className="prism-support-url-link"
              href={BUY_ME_A_COFFEE_URL}
              target="_blank"
              rel="noreferrer"
            >
              buymeacoffee.com/lemingshen
            </a>
          </span>
        </div>
      </div>

      <div className="prism-support-qr-col">
        <a
          className="prism-support-qr-frame"
          href={BUY_ME_A_COFFEE_URL}
          target="_blank"
          rel="noreferrer"
          title={c.qrAlt}
        >
          <img
            src={qrSrc}
            alt={c.qrAlt}
            width={156}
            height={156}
            loading="lazy"
            className="prism-support-qr-img"
          />
        </a>
        <span className="prism-support-qr-caption">{c.scanHint}</span>
      </div>
    </div>
  );
}
