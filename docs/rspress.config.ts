import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@rspress/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === "production";
const base = process.env.RSPRESS_BASE ?? (isProd ? "/Prism/" : "/");

const rootPkgPath = path.resolve(__dirname, "..", "package.json");
const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, "utf8")) as { version?: string };
const prismVersion = String(rootPkg.version ?? "1.2.3").trim();

function readLocalDotEnv(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const localDotEnv = readLocalDotEnv(path.resolve(__dirname, "..", ".env"));
const feedbackEndpoint = (
  process.env.PRISM_FEEDBACK_ENDPOINT ??
  localDotEnv.PRISM_FEEDBACK_ENDPOINT ??
  ""
).trim();
const feedbackWeb3FormsKey = (
  process.env.PRISM_WEB3FORMS_KEY ??
  localDotEnv.PRISM_WEB3FORMS_KEY ??
  ""
).trim();

const imagesDir = path.join(__dirname, "docs", "public", "images");
const videosDir = path.join(__dirname, "docs", "public", "videos");
const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|avif|mp4|webm|mov)$/i;

function scanPublicMedia(dir: string, urlPrefix: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => MEDIA_EXT_RE.test(name))
    .sort()
    .map((name) => `${urlPrefix}/${name}`);
}

const availableMedia = [
  ...scanPublicMedia(videosDir, "/videos"),
  ...scanPublicMedia(imagesDir, "/images"),
];

export default defineConfig({
  root: path.join(__dirname, "docs"),
  base,
  lang: "en",
  title: "Prism",
  description: "Local-first, BYOK multimodal AI research assistant for Zotero 7–10.",
  icon: "/favicon.svg",
  logo: "/logo.svg",
  logoText: "Prism",
  themeDir: path.join(__dirname, "theme"),
  globalStyles: path.join(__dirname, "styles", "custom.css"),
  mediumZoom: true,
  sitemap: {
    siteUrl: "https://lemingshen.github.io/Prism",
  },
  head: [
    ["meta", { name: "theme-color", content: "#4072E5" }],
    ["meta", { property: "og:title", content: "Prism — AI Research Assistant for Zotero" }],
    [
      "meta",
      {
        property: "og:description",
        content:
          "Local-first, BYOK multimodal AI research assistant for Zotero 7–10 with grounded click-to-jump citations, extraction matrices, LaTeX/Obsidian export, and strict privacy guardrails.",
      },
    ],
  ],
  locales: [
    {
      lang: "en",
      label: "English (US)",
      title: "Prism",
      description: "Local-first, BYOK multimodal AI research assistant for Zotero 7–10.",
    },
    {
      lang: "zh-CN",
      label: "简体中文",
      title: "Prism",
      description: "适用于 Zotero 7–10 的本地优先、BYOK 多模态 AI 科研助手。",
    },
    {
      lang: "zh-HK",
      label: "繁體中文",
      title: "Prism",
      description: "適用於 Zotero 7–10 的本機優先、BYOK 多模態 AI 科研助手。",
    },
    {
      lang: "ja-JP",
      label: "日本語",
      title: "Prism",
      description: "Zotero 7–10 向けのローカルファースト・BYOK マルチモーダル AI 研究アシスタント。",
    },
    {
      lang: "ko-KR",
      label: "한국어",
      title: "Prism",
      description: "Zotero 7–10을 위한 로컬 우선 BYOK 멀티모달 AI 연구 어시스턴트.",
    },
  ],
  themeConfig: {
    darkMode: true,
    enableContentAnimation: true,
    enableAppearanceAnimation: true,
    enableScrollToTop: true,
    socialLinks: [
      {
        icon: "github",
        mode: "link",
        content: "https://github.com/lemingshen/Prism",
      },
    ],
    footer: {
      message:
        'MIT Licensed · Built for Zotero 7–10 Researchers · <a href="https://buymeacoffee.com/lemingshen" target="_blank" rel="noreferrer">Buy Me a Coffee</a> · <a href="https://afdian.com/a/jamesleming?utm_source=copylink&utm_medium=link" target="_blank" rel="noreferrer">Aifadian (爱发电)</a>',
    },
    editLink: {
      docRepoBaseUrl: "https://github.com/lemingshen/Prism/tree/main/docs/docs",
    },
  },
  builderConfig: {
    source: {
      define: {
        __PRISM_VERSION__: JSON.stringify(prismVersion),
        __PRISM_DOC_MEDIA__: JSON.stringify(availableMedia),
        __PRISM_FEEDBACK_ENDPOINT__: JSON.stringify(feedbackEndpoint),
        __PRISM_WEB3FORMS_KEY__: JSON.stringify(feedbackWeb3FormsKey),
      },
    },
  },
});
