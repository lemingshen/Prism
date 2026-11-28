import { useLang, withBase } from "@rspress/core/runtime";
import { Layout as OriginalLayout } from "@rspress/core/theme-original";
import type { JSX } from "react";
import type { HomeLang } from "../components/HomeShowcase";
import { HomeShowcase } from "../components/HomeShowcase";

function PrismHeroMark(): JSX.Element {
  return (
    <div className="prism-hero-mark-wrap" aria-hidden="true">
      <img
        src={withBase("/logo.svg")}
        alt=""
        width={48}
        height={48}
        className="prism-hero-mark-img"
      />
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
