import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { Build, Config } from "zotero-plugin-scaffold";

const MAX_CHANGELOG_CHARS = 4_000;
const ALLOWED_LOCALES = ["en", "zh-CN", "zh-HK", "ja-JP", "ko-KR"];

function parseSemverTuple(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^v/i, "").split("+")[0] ?? "";
  const match = trimmed.match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  const prerelease = match[4]
    ? match[4]
        .split(".")
        .filter(Boolean)
        .map((id) => (/^\d+$/.test(id) ? Number.parseInt(id, 10) : id.toLowerCase()))
    : [];
  return { major, minor, patch, prerelease };
}

function compareSemver(a, b) {
  const pa = parseSemverTuple(a);
  const pb = parseSemverTuple(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ai = pa.prerelease[i];
    const bi = pb.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = typeof ai === "number";
    const bNum = typeof bi === "number";
    if (aNum && bNum) return ai > bi ? 1 : -1;
    if (aNum && !bNum) return -1;
    if (!aNum && bNum) return 1;
    return String(ai) > String(bi) ? 1 : -1;
  }
  return 0;
}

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

function extractAllEnglishSectionsFromChangelog() {
  const changelogPath = path.resolve("CHANGELOG.md");
  const result = new Map();
  if (!fs.existsSync(changelogPath)) return result;
  const raw = fs.readFileSync(changelogPath, "utf8").replace(/\r\n?/g, "\n");
  const headerRe = /^## \[([^\]]+)\][^\n]*\n/gm;
  const matches = Array.from(raw.matchAll(headerRe));
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const ver = String(match[1] ?? "").trim().replace(/^v/i, "");
    if (!ver || ver.toLowerCase() === "unreleased" || !parseSemverTuple(ver)) continue;
    const bodyStart = (match.index ?? 0) + match[0].length;
    const bodyEnd = i + 1 < matches.length ? (matches[i + 1].index ?? raw.length) : raw.length;
    const body = clampText(raw.slice(bodyStart, bodyEnd));
    if (body && !result.has(ver)) {
      result.set(ver, body);
    }
  }
  return result;
}

function readLocalizedChangelogJson() {
  const localizedPath = path.resolve("changelogs/localized.json");
  if (!fs.existsSync(localizedPath)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(localizedPath, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch (err) {
    console.warn(`[Prism] Warning: failed to parse changelogs/localized.json: ${String(err)}`);
    return {};
  }
}

function sanitizeLocaleMap(entry) {
  const result = {};
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    for (const loc of ALLOWED_LOCALES) {
      const val = clampText(entry[loc]);
      if (val) result[loc] = val;
    }
  }
  return result;
}

function loadLocalizedChangelogForVersion(version, allData = readLocalizedChangelogJson()) {
  const result = sanitizeLocaleMap(allData[version]);
  if (!result.en) {
    const fallbackEn = extractEnglishSectionFromChangelog(version);
    if (fallbackEn) {
      result.en = fallbackEn;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

function loadLocalizedChangelogHistory(currentVersion, includePrereleases) {
  const allData = readLocalizedChangelogJson();
  const markdownSections = extractAllEnglishSectionsFromChangelog();
  const byVersion = new Map();

  // Seed every historical release from CHANGELOG.md (back to v1.0.0) so users on any
  // old version see the complete cumulative changelog up to the latest release.
  for (const [ver, enText] of markdownSections.entries()) {
    const parsed = parseSemverTuple(ver);
    if (!parsed) continue;
    if (!includePrereleases && parsed.prerelease.length > 0) continue;
    if (compareSemver(ver, currentVersion) > 0) continue;
    byVersion.set(ver, { en: enText });
  }

  // Overlay all 5-locale entries from changelogs/localized.json
  for (const [ver, rawEntry] of Object.entries(allData)) {
    const cleanVer = String(ver ?? "").trim().replace(/^v/i, "");
    const parsed = parseSemverTuple(cleanVer);
    if (!parsed) continue;
    if (!includePrereleases && parsed.prerelease.length > 0) continue;
    if (compareSemver(cleanVer, currentVersion) > 0) continue;

    const map = sanitizeLocaleMap(rawEntry);
    if (Object.keys(map).length > 0) {
      const existing = byVersion.get(cleanVer) ?? {};
      byVersion.set(cleanVer, { ...existing, ...map });
    }
  }

  const currentMap = loadLocalizedChangelogForVersion(currentVersion, allData);
  if (currentMap) {
    byVersion.set(currentVersion, currentMap);
  }

  return Array.from(byVersion.entries())
    .sort(([a], [b]) => compareSemver(b, a))
    .map(([version, changelog]) => ({ version, changelog }));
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

      const includePrereleases = filename === "update-beta.json" || version.includes("-");
      const history = loadLocalizedChangelogHistory(version, includePrereleases);

      let updated = false;
      for (const item of updates) {
        if (item && typeof item === "object" && item.version === version) {
          item.prism_changelog = changelog;
          if (history.length > 0) {
            item.prism_changelog_history = history;
          }
          updated = true;
        }
      }

      if (updated) {
        fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
        const locales = Object.keys(changelog).join(", ");
        console.log(
          `[Prism] Embedded changelog for v${version} (${locales}; ${history.length} history versions) into ${filename}`,
        );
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
