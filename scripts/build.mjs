import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { Build, Config } from "zotero-plugin-scaffold";

const MAX_CHANGELOG_CHARS = 4_000;
const ALLOWED_LOCALES = ["en", "zh-CN", "zh-HK", "ja-JP", "ko-KR"];

function clampText(raw) {
  if (typeof raw !== "string") return "";
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  if (normalized.length <= MAX_CHANGELOG_CHARS) return normalized;
  return `${normalized.slice(0, MAX_CHANGELOG_CHARS - 1).trimEnd()}…`;
}

function extractEnglishSectionFromChangelog(version) {
  const changelogPath = path.resolve("CHANGELOG.md");
  if (!fs.existsSync(changelogPath)) return "";
  const raw = fs.readFileSync(changelogPath, "utf8").replace(/\r\n?/g, "\n");
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|(?![\\s\\S]))`, "m");
  const match = raw.match(re);
  return match && match[1] ? clampText(match[1]) : "";
}

function loadLocalizedChangelogForVersion(version) {
  const result = {};
  const localizedPath = path.resolve("changelogs/localized.json");
  if (fs.existsSync(localizedPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(localizedPath, "utf8"));
      const entry = data && typeof data === "object" ? data[version] : null;
      if (entry && typeof entry === "object") {
        for (const loc of ALLOWED_LOCALES) {
          const val = clampText(entry[loc]);
          if (val) result[loc] = val;
        }
      }
    } catch (err) {
      console.warn(`[Prism] Warning: failed to parse changelogs/localized.json: ${String(err)}`);
    }
  }

  if (!result.en) {
    const fallbackEn = extractEnglishSectionFromChangelog(version);
    if (fallbackEn) {
      result.en = fallbackEn;
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}

function embedChangelogIntoUpdateManifests(distDir) {
  const pkg = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
  const version = String(pkg.version ?? "").trim();
  const addonId = String(pkg.config?.addonID ?? "").trim();
  if (!version || !addonId) return;

  const changelog = loadLocalizedChangelogForVersion(version);
  if (!changelog) return;

  const manifestFiles = ["update.json", "update-beta.json"];
  for (const filename of manifestFiles) {
    const manifestPath = path.resolve(distDir, filename);
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const updates = manifest?.addons?.[addonId]?.updates;
      if (!Array.isArray(updates)) continue;

      let updated = false;
      for (const item of updates) {
        if (item && typeof item === "object" && item.version === version) {
          item.prism_changelog = changelog;
          updated = true;
        }
      }

      if (updated) {
        fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
        const locales = Object.keys(changelog).join(", ");
        console.log(`[Prism] Embedded changelog for v${version} (${locales}) into ${filename}`);
      }
    } catch (err) {
      console.warn(`[Prism] Warning: failed to embed changelog into ${filename}: ${String(err)}`);
    }
  }
}

const args = process.argv.slice(2);
const isDev = args.includes("--dev");
const distIndex = args.indexOf("--dist");
const dist = distIndex !== -1 ? args[distIndex + 1] : undefined;

process.env.NODE_ENV = isDev ? "development" : "production";

const ctx = await Config.loadConfig(dist ? { dist } : {});
const builder = new Build(ctx);
await builder.run();

embedChangelogIntoUpdateManifests(dist || ".scaffold/build");
