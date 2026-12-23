import { useLang, withBase } from "@rspress/core/runtime";
import { Layout as OriginalLayout } from "@rspress/core/theme-original";
import type { JSX } from "react";
import type { HomeLang } from "../components/HomeShowcase";
import { HomeShowcase } from "../components/HomeShowcase";

declare const __PRISM_VERSION__: string;

function PrismHeroMark(): JSX.Element {
  const version = typeof __PRISM_VERSION__ !== "undefined" ? __PRISM_VERSION__ : "2.3.0";
  return (
    <div className="prism-hero-mark-wrap">
      <img
        src={withBase("/logo.svg")}
        alt=""
        aria-hidden="true"
        width={52}
        height={52}
        className="prism-hero-mark-img"
      />
      <a
        className="prism-hero-ver-pill"
        href="https://github.com/lemingshen/Prism/releases/latest"
        target="_blank"
        rel="noreferrer"
      >
        <span className="prism-hero-ver-dot" aria-hidden="true" />
        <span>v{version}</span>
        <span className="prism-hero-ver-sep" aria-hidden="true">
          ·
        </span>
        <span>Zotero 7–11</span>
      </a>
    </div>
  );
}

function HomeShowcaseSlot(): JSX.Element {
  const rawLang = useLang();
  const lang: HomeLang =
    rawLang === "zh-CN" || rawLang === "zh-HK" || rawLang === "ja-JP" || rawLang === "ko-KR"
      ? rawLang
      : "en";
  return <HomeShowcase lang={lang} />;
}

export function Layout(): JSX.Element {
  return (
    <OriginalLayout beforeHero={<PrismHeroMark />} afterFeatures={<HomeShowcaseSlot />} />
  );
}

export * from "@rspress/core/theme-original";
