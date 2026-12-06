/**
 * Pure SemVer & Zotero Update Manifest Checker Engine (Epic 15: FR-15.3, NFR-7 & NFR-9).
 *
 * - Parses and compares SemVer 2.0 versions (including prerelease tags like `1.1.0-beta.1`).
 * - Parses Zotero's official `update.json` / `update-beta.json` manifest format.
 * - Enforces opt-in, at-most-once-per-24-hours background throttling (`UPDATE_CHECK_INTERVAL_MS`).
 * - Strictly validates HTTPS release URLs to prevent unsafe redirects.
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 */

import { PLUGIN_ID } from "./config";
import type {
  LocalizedReleaseNotes,
  ReleaseNotesLocaleKey,
  VersionedReleaseNotesEntry,
} from "./types";

export const OFFICIAL_REPO_OWNER = "lemingshen";
export const OFFICIAL_REPO_NAME = "Prism";
export const OFFICIAL_HOMEPAGE_URL = `https://github.com/${OFFICIAL_REPO_OWNER}/${OFFICIAL_REPO_NAME}`;
export const OFFICIAL_DOCS_URL = `https://${OFFICIAL_REPO_OWNER}.github.io/${OFFICIAL_REPO_NAME}/`;
export const OFFICIAL_RELEASES_URL = `${OFFICIAL_HOMEPAGE_URL}/releases`;
export const OFFICIAL_UPDATE_JSON_URL = `${OFFICIAL_RELEASES_URL}/download/release/update.json`;
export const OFFICIAL_BETA_UPDATE_JSON_URL = `${OFFICIAL_RELEASES_URL}/download/release/update-beta.json`;
export const OFFICIAL_GITHUB_API_RELEASE_TAG_PREFIX = `https://api.github.com/repos/${OFFICIAL_REPO_OWNER}/${OFFICIAL_REPO_NAME}/releases/tags/v`;
export const OFFICIAL_GITHUB_API_RELEASES_LIST_URL = `https://api.github.com/repos/${OFFICIAL_REPO_OWNER}/${OFFICIAL_REPO_NAME}/releases?per_page=100`;

export const MAX_RELEASE_HISTORY_VERSIONS = 100;

export const RELEASE_NOTES_LOCALE_KEYS: readonly ReleaseNotesLocaleKey[] = [
  "en",
  "zh-CN",
  "zh-HK",
  "ja-JP",
  "ko-KR",
];

const MAX_RELEASE_NOTES_CHARS_PER_LOCALE = 4_000;
const MAX_RELEASE_NOTES_ITEMS_PER_SECTION = 12;
const MAX_RELEASE_NOTES_SECTIONS = 8;

/** Opt-in automatic update checks run at most once per 24 hours (FR-15.3). */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
}

/**
 * Parses a SemVer string (e.g. `1.0.0`, `v1.1.0`, `1.2.0-beta.1`) into structured parts.
 */
export function parseSemver(raw: string): ParsedSemver | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^v/i, "").split("+")[0] ?? "";
  const match = trimmed.match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;

  const major = Number.parseInt(match[1]!, 10);
  const minor = Number.parseInt(match[2]!, 10);
  const patch = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }

  const prerelease: Array<string | number> = match[4]
    ? match[4]
        .split(".")
        .filter(Boolean)
        .map((id) => (/^\d+$/.test(id) ? Number.parseInt(id, 10) : id.toLowerCase()))
    : [];

  return { major, minor, patch, prerelease };
}

/**
 * Compares two SemVer 2.0 version strings:
 * - returns `1` if `a > b`
 * - returns `-1` if `a < b`
 * - returns `0` if equal (or if either string cannot be parsed)
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  // Release version > prerelease version of same major.minor.patch
  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;

    const aNum = typeof ai === "number";
    const bNum = typeof bi === "number";
    if (aNum && bNum) return ai > bi ? 1 : -1;
    if (aNum && !bNum) return -1; // Numeric identifiers have lower precedence than non-numeric
    if (!aNum && bNum) return 1;
    return String(ai) > String(bi) ? 1 : -1;
  }

  return 0;
}

/**
 * Selects the appropriate Zotero update manifest URL (`update-beta.json` for prereleases,
 * `update.json` for stable builds).
 */
export function getUpdateManifestUrl(currentVersion: string): string {
  return currentVersion.includes("-") ? OFFICIAL_BETA_UPDATE_JSON_URL : OFFICIAL_UPDATE_JSON_URL;
}

/**
 * Validates that a release/download URL uses HTTPS and points to the official Prism GitHub repo.
 */
export function isSafeReleaseUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host !== "github.com") return false;
    const pathLower = u.pathname.toLowerCase();
    const expectedPrefix = `/${OFFICIAL_REPO_OWNER.toLowerCase()}/${OFFICIAL_REPO_NAME.toLowerCase()}`;
    return pathLower === expectedPrefix || pathLower.startsWith(`${expectedPrefix}/`);
  } catch {
    return false;
  }
}

/**
 * Returns the locale-matched official Prism online documentation URL.
 */
export function getOfficialDocsUrl(locale?: string | null): string {
  switch (locale) {
    case "zh-CN":
      return `${OFFICIAL_DOCS_URL}zh-CN/`;
    case "zh-HK":
      return `${OFFICIAL_DOCS_URL}zh-HK/`;
    case "ja-JP":
      return `${OFFICIAL_DOCS_URL}ja-JP/`;
    case "ko-KR":
      return `${OFFICIAL_DOCS_URL}ko-KR/`;
    default:
      return OFFICIAL_DOCS_URL;
  }
}

/**
 * Validates that a URL uses HTTPS and points to the official Prism GitHub Pages documentation site.
 */
export function isSafeDocsUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host !== `${OFFICIAL_REPO_OWNER.toLowerCase()}.github.io`) return false;
    const pathLower = u.pathname.toLowerCase();
    const expectedPrefix = `/${OFFICIAL_REPO_NAME.toLowerCase()}`;
    return pathLower === expectedPrefix || pathLower.startsWith(`${expectedPrefix}/`);
  } catch {
    return false;
  }
}

/**
 * Validates that a URL is either an official Prism GitHub release/repo URL or official docs URL.
 */
export function isSafeOfficialExternalUrl(rawUrl: string): boolean {
  return isSafeReleaseUrl(rawUrl) || isSafeDocsUrl(rawUrl);
}

/**
 * Validates that a downloadable XPI URL is an official Prism HTTPS GitHub Releases `.xpi` asset.
 */
export function isSafeXpiDownloadUrl(rawUrl: string): boolean {
  if (!isSafeReleaseUrl(rawUrl)) return false;
  try {
    const u = new URL(rawUrl.trim());
    const pathLower = u.pathname.toLowerCase();
    const releasePrefix = `/${OFFICIAL_REPO_OWNER.toLowerCase()}/${OFFICIAL_REPO_NAME.toLowerCase()}/releases/download/`;
    return pathLower.startsWith(releasePrefix) && pathLower.endsWith(".xpi");
  } catch {
    return false;
  }
}

/**
 * Validates a strict SHA-512 integrity hash string (`sha512:<128 hex chars>`).
 */
export function isValidSha512Hash(rawHash: string): boolean {
  if (typeof rawHash !== "string") return false;
  return /^sha512:[0-9a-f]{128}$/i.test(rawHash.trim());
}

/**
 * Derives the GitHub Release notes URL for a given version string.
 */
export function deriveReleasePageUrl(version?: string | null): string {
  const clean = typeof version === "string" ? version.trim().replace(/^v/i, "") : "";
  if (clean && parseSemver(clean)) {
    return `${OFFICIAL_RELEASES_URL}/tag/v${encodeURIComponent(clean)}`;
  }
  return OFFICIAL_RELEASES_URL;
}

/**
 * Derives the official GitHub REST API URL for a tagged Prism release.
 */
export function getReleaseApiUrl(version?: string | null): string | null {
  const clean = typeof version === "string" ? version.trim().replace(/^v/i, "") : "";
  if (!clean || !parseSemver(clean)) return null;
  return `${OFFICIAL_GITHUB_API_RELEASE_TAG_PREFIX}${encodeURIComponent(clean)}`;
}

/**
 * Validates that a URL points strictly over HTTPS to the official Prism GitHub Releases API.
 */
export function isSafeReleaseApiUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "https:") return false;
    if (u.hostname.toLowerCase() !== "api.github.com") return false;
    const baseReleasesPath = `/repos/${OFFICIAL_REPO_OWNER.toLowerCase()}/${OFFICIAL_REPO_NAME.toLowerCase()}/releases`;
    const pathLower = u.pathname.toLowerCase();
    return pathLower === baseReleasesPath || pathLower.startsWith(`${baseReleasesPath}/tags/v`);
  } catch {
    return false;
  }
}

/**
 * Normalizes any Prism / BCP-47 locale tag to one of Prism's 5 release-note locale keys.
 */
export function normalizeReleaseNotesLocaleKey(raw?: string | null): ReleaseNotesLocaleKey | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/_/g, "-");
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  if (lower === "en" || lower.startsWith("en-")) return "en";
  if (
    lower === "zh-hk" ||
    lower === "zh-tw" ||
    lower === "zh-mo" ||
    lower === "zh-hant" ||
    lower.startsWith("zh-hant-")
  ) {
    return "zh-HK";
  }
  if (
    lower === "zh" ||
    lower === "zh-cn" ||
    lower === "zh-sg" ||
    lower === "zh-hans" ||
    lower.startsWith("zh-hans-")
  ) {
    return "zh-CN";
  }
  if (lower === "ja" || lower.startsWith("ja-")) return "ja-JP";
  if (lower === "ko" || lower.startsWith("ko-")) return "ko-KR";
  return null;
}

function clampReleaseNoteText(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  if (normalized.length <= MAX_RELEASE_NOTES_CHARS_PER_LOCALE) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_RELEASE_NOTES_CHARS_PER_LOCALE - 1).trimEnd()}…`;
}

/**
 * Sanitizes a raw `prism_changelog` / `release_notes` manifest field into a validated
 * `LocalizedReleaseNotes` map. Accepts either a localized object (`{ en, "zh-CN", ... }`)
 * or a plain Markdown string (mapped to `"en"`).
 */
export function sanitizeLocalizedReleaseNotes(raw: unknown): LocalizedReleaseNotes | undefined {
  if (typeof raw === "string") {
    const text = clampReleaseNoteText(raw);
    return text ? { en: text } : undefined;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }

  const out: LocalizedReleaseNotes = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const normalizedKey = normalizeReleaseNotesLocaleKey(key);
    if (!normalizedKey) continue;
    const text = clampReleaseNoteText(value);
    if (!text) continue;
    if (!out[normalizedKey]) {
      out[normalizedKey] = text;
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Parses release notes from a GitHub Release Markdown `body`.
 *
 * Supports optional localized comment blocks:
 * ```markdown
 * <!-- prism-i18n:zh-CN -->
 * ### 修复
 * - ...
 * <!-- /prism-i18n -->
 * ```
 * Any remaining text outside localized blocks is preserved as the `"en"` entry.
 */
export function parseLocalizedReleaseNotesFromBody(
  rawBody: unknown,
): LocalizedReleaseNotes | undefined {
  if (typeof rawBody !== "string" || !rawBody.trim()) return undefined;
  const normalized = rawBody.replace(/\r\n?/g, "\n");
  const out: LocalizedReleaseNotes = {};

  const blockRe =
    /<!--\s*prism-i18n:([A-Za-z0-9_-]+)\s*-->([\s\S]*?)<!--\s*\/prism-i18n\s*-->/gi;
  let match: RegExpExecArray | null;
  let hasBlocks = false;
  while ((match = blockRe.exec(normalized)) !== null) {
    hasBlocks = true;
    const key = normalizeReleaseNotesLocaleKey(match[1]);
    const content = clampReleaseNoteText(match[2] ?? "");
    if (key && content && !out[key]) {
      out[key] = content;
    }
  }

  const strippedEnglish = hasBlocks ? normalized.replace(blockRe, "").trim() : normalized.trim();
  const englishText = clampReleaseNoteText(strippedEnglish);
  if (englishText && !out.en) {
    out.en = englishText;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function mergeLocalizedNotesMaps(
  primary: LocalizedReleaseNotes,
  secondary: LocalizedReleaseNotes,
): LocalizedReleaseNotes {
  const merged: LocalizedReleaseNotes = { ...secondary };
  for (const key of RELEASE_NOTES_LOCALE_KEYS) {
    const val = primary[key]?.trim();
    if (val) {
      merged[key] = val;
    }
  }
  return merged;
}

/**
 * Sanitizes a raw versioned changelog history payload from `update.json`
 * (`prism_changelog_history`) or cached prefs. Accepts either an array of
 * `{ version, changelog | notes }` items or a `{ [version]: LocalizedReleaseNotes }` map.
 */
export function sanitizeVersionedReleaseHistory(raw: unknown): VersionedReleaseNotesEntry[] {
  const byVersion = new Map<string, LocalizedReleaseNotes>();

  const addEntry = (rawVer: unknown, rawNotes: unknown) => {
    if (typeof rawVer !== "string") return;
    const cleanVer = rawVer.trim().replace(/^v/i, "");
    if (!cleanVer || !parseSemver(cleanVer)) return;
    const sanitized = sanitizeLocalizedReleaseNotes(rawNotes);
    if (!sanitized) return;
    const existing = byVersion.get(cleanVer);
    byVersion.set(cleanVer, existing ? mergeLocalizedNotesMaps(existing, sanitized) : sanitized);
  };

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      addEntry(rec.version, rec.notes ?? rec.changelog ?? rec.prism_changelog ?? rec.release_notes);
    }
  } else if (raw && typeof raw === "object") {
    for (const [ver, notes] of Object.entries(raw as Record<string, unknown>)) {
      addEntry(ver, notes);
    }
  }

  return Array.from(byVersion.entries())
    .sort(([a], [b]) => compareSemver(b, a))
    .map(([version, notes]) => ({ version, notes }));
}

/**
 * Filters and sorts versioned release notes to the exact upgrade range
 * `(currentVersion, latestVersion]` (strictly newer than `currentVersion` and at most
 * `latestVersion`), descending from newest to oldest.
 */
export function filterReleaseHistoryForUpgrade(
  history: VersionedReleaseNotesEntry[],
  currentVersion: string,
  latestVersion: string,
  maxVersions = MAX_RELEASE_HISTORY_VERSIONS,
): VersionedReleaseNotesEntry[] {
  if (!parseSemver(currentVersion) || !parseSemver(latestVersion)) return [];
  if (compareSemver(latestVersion, currentVersion) <= 0) return [];

  const includePrereleases = currentVersion.includes("-") || latestVersion.includes("-");
  const byVersion = new Map<string, LocalizedReleaseNotes>();

  for (const entry of history) {
    if (!entry || typeof entry.version !== "string") continue;
    const cleanVer = entry.version.trim().replace(/^v/i, "");
    const parsed = parseSemver(cleanVer);
    if (!parsed) continue;
    if (!includePrereleases && parsed.prerelease.length > 0) continue;
    if (compareSemver(cleanVer, currentVersion) <= 0) continue;
    if (compareSemver(cleanVer, latestVersion) > 0) continue;

    const sanitized = sanitizeLocalizedReleaseNotes(entry.notes);
    if (!sanitized) continue;
    const existing = byVersion.get(cleanVer);
    byVersion.set(cleanVer, existing ? mergeLocalizedNotesMaps(existing, sanitized) : sanitized);
  }

  return Array.from(byVersion.entries())
    .sort(([a], [b]) => compareSemver(b, a))
    .slice(0, Math.max(1, maxVersions))
    .map(([version, notes]) => ({ version, notes }));
}

/**
 * Merges two versioned changelog lists (with `primary` taking precedence per locale/version)
 * and constrains the output to `(currentVersion, latestVersion]`.
 */
export function mergeReleaseHistoryLists(
  primary: VersionedReleaseNotesEntry[],
  fallback: VersionedReleaseNotesEntry[],
  currentVersion: string,
  latestVersion: string,
  maxVersions = MAX_RELEASE_HISTORY_VERSIONS,
): VersionedReleaseNotesEntry[] {
  const combined = [...primary, ...fallback];
  return filterReleaseHistoryForUpgrade(combined, currentVersion, latestVersion, maxVersions);
}

/**
 * Parses a GitHub Releases API list response (`GET /repos/.../releases?per_page=20`)
 * into versioned localized release notes spanning `(currentVersion, latestVersion]`.
 */
export function parseGitHubReleasesList(
  rawList: unknown,
  currentVersion: string,
  latestVersion: string,
): VersionedReleaseNotesEntry[] {
  if (!Array.isArray(rawList)) return [];
  const includePrereleases = currentVersion.includes("-") || latestVersion.includes("-");
  const entries: VersionedReleaseNotesEntry[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (rec.draft === true) continue;
    if (!includePrereleases && rec.prerelease === true) continue;

    const rawTag = typeof rec.tag_name === "string" ? rec.tag_name.trim() : "";
    const cleanVer = rawTag.replace(/^v/i, "");
    if (!cleanVer || !parseSemver(cleanVer)) continue;

    const notes = parseLocalizedReleaseNotesFromBody(rec.body);
    if (!notes) continue;
    entries.push({ version: cleanVer, notes });
  }

  return filterReleaseHistoryForUpgrade(entries, currentVersion, latestVersion);
}

export interface ResolvedReleaseNotes {
  markdown: string;
  localeKey: ReleaseNotesLocaleKey;
  isFallback: boolean;
}

/**
 * Resolves the best-matching localized changelog entry for the user's active UI locale.
 *
 * Resolution order:
 * 1. Exact normalized locale match (`en-US` / `en-GB` -> `en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`)
 * 2. Cross-Chinese fallback (`zh-HK` <-> `zh-CN`) before falling back to English
 * 3. English (`en`)
 * 4. First available non-empty locale
 */
export function resolveLocalizedReleaseNotes(
  notes: LocalizedReleaseNotes | undefined,
  locale?: string | null,
): ResolvedReleaseNotes | null {
  if (!notes) return null;

  const preferred = normalizeReleaseNotesLocaleKey(locale) ?? "en";
  const direct = notes[preferred]?.trim();
  if (direct) {
    return { markdown: direct, localeKey: preferred, isFallback: false };
  }

  if (preferred === "zh-HK" && notes["zh-CN"]?.trim()) {
    return { markdown: notes["zh-CN"].trim(), localeKey: "zh-CN", isFallback: true };
  }
  if (preferred === "zh-CN" && notes["zh-HK"]?.trim()) {
    return { markdown: notes["zh-HK"].trim(), localeKey: "zh-HK", isFallback: true };
  }

  if (notes.en?.trim()) {
    return {
      markdown: notes.en.trim(),
      localeKey: "en",
      isFallback: preferred !== "en",
    };
  }

  for (const key of RELEASE_NOTES_LOCALE_KEYS) {
    const val = notes[key]?.trim();
    if (val) {
      return { markdown: val, localeKey: key, isFallback: key !== preferred };
    }
  }

  return null;
}

export type ReleaseNotesSectionKind = "added" | "fixed" | "changed" | "other";

export interface ReleaseNotesSection {
  kind: ReleaseNotesSectionKind;
  heading?: string;
  items: string[];
}

export type ReleaseNotesInlineSpan =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "code"; text: string };

function classifyReleaseNotesHeading(heading: string): ReleaseNotesSectionKind {
  const clean = heading
    .replace(/[*_`#:：]/g, "")
    .trim()
    .toLowerCase();
  if (
    /^(added|new|new\s+features?|features?|highlights?|新增|新功能|功能新增|追加|新機能|추가|새\s*기능)/i.test(
      clean,
    )
  ) {
    return "added";
  }
  if (
    /^(fixed|fix(?:es)?|bug\s*fix(?:es)?|security|修复|修復|问题修复|問題修復|修正|バグ修正|不具合修正|수정|버그\s*수정|오류\s*수정)/i.test(
      clean,
    )
  ) {
    return "fixed";
  }
  if (
    /^(changed|changes|improved|improvements?|updated|enhancements?|performance|deprecated|removed|改进|变更|优化|變更|改進|最佳化|変更|改善|변경|개선)/i.test(
      clean,
    )
  ) {
    return "changed";
  }
  return "other";
}

function isStandaloneVersionHeading(heading: string): boolean {
  const clean = heading.trim();
  return (
    /^\[?v?\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?\]?(?:\s*[-–—]\s*\d{4}-\d{2}-\d{2})?$/i.test(
      clean,
    ) || /^prism\s+v?\d+\.\d+/i.test(clean)
  );
}

function isBoldGroupLeadOnly(text: string): boolean {
  return /^\*\*[^*]+\*\*\s*[:：]?$/.test(text.trim()) || /^[^:：]{2,80}[:：]$/.test(text.trim());
}

/**
 * Parses Keep-a-Changelog / GitHub Release Markdown into structured sections & bullet items
 * suitable for pure-JSX rendering inside Gecko `chrome://` surfaces (zero `innerHTML`).
 */
export function parseReleaseNotesEntries(markdown: string): ReleaseNotesSection[] {
  if (typeof markdown !== "string" || !markdown.trim()) return [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");

  const sections: ReleaseNotesSection[] = [];
  let current: ReleaseNotesSection | null = null;

  const ensureSection = (kind: ReleaseNotesSectionKind = "other", heading?: string) => {
    if (!current) {
      current = { kind, heading, items: [] };
      sections.push(current);
    }
    return current;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (!trimmed || /^<!--[\s\S]*-->$/.test(trimmed) || /^---+$/.test(trimmed)) {
      continue;
    }

    // Markdown headings: #, ##, ###, ####
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const headingText = headingMatch[1]!.replace(/\s+#+$/, "").trim();
      if (!headingText || isStandaloneVersionHeading(headingText)) {
        continue;
      }
      if (sections.length >= MAX_RELEASE_NOTES_SECTIONS) break;
      current = {
        kind: classifyReleaseNotesHeading(headingText),
        heading: headingText,
        items: [],
      };
      sections.push(current);
      continue;
    }

    // Bullet lines: -, *, •, or numbered list 1.
    const bulletMatch = rawLine.match(/^(\s*)(?:[-*•]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      const indent = bulletMatch[1]!.length;
      const itemText = bulletMatch[2]!.trim();
      if (!itemText) continue;

      // Look ahead: if a top-level bullet is strictly a bold group title ending with `:`
      // followed by indented sub-bullets (standard Keep-a-Changelog nested format),
      // skip emitting the bare group header so the concrete sub-bullets render cleanly.
      if (indent < 2 && isBoldGroupLeadOnly(itemText)) {
        let nextIdx = i + 1;
        while (nextIdx < lines.length && !(lines[nextIdx] ?? "").trim()) {
          nextIdx += 1;
        }
        const nextLine = lines[nextIdx] ?? "";
        if (/^\s{2,}(?:[-*•]|\d+\.)\s+/.test(nextLine)) {
          continue;
        }
      }

      const sec = ensureSection("other");
      if (sec.items.length < MAX_RELEASE_NOTES_ITEMS_PER_SECTION) {
        sec.items.push(itemText);
      }
      continue;
    }

    // Indented continuation of previous bullet
    if (/^\s{2,}/.test(rawLine) && current && current.items.length > 0) {
      const lastIdx = current.items.length - 1;
      current.items[lastIdx] = `${current.items[lastIdx]} ${trimmed}`;
      continue;
    }

    // Plain prose paragraph line
    const sec = ensureSection("other");
    if (sec.items.length < MAX_RELEASE_NOTES_ITEMS_PER_SECTION) {
      sec.items.push(trimmed);
    }
  }

  return sections.filter((s) => s.items.length > 0);
}

/**
 * Splits a single changelog bullet into plain text, `**strong**`, and `` `code` `` spans
 * while flattening `[label](url)` links to safe plain labels.
 */
export function parseReleaseNotesInline(rawText: string): ReleaseNotesInlineSpan[] {
  if (!rawText) return [];
  // Flatten Markdown links [label](url) to just label so changelog never renders untrusted hrefs
  const text = rawText.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  const spans: ReleaseNotesInlineSpan[] = [];
  const tokenRe = /(\*\*([^*]+)\*\*|`([^`]+)`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      spans.push({ type: "strong", text: match[2] });
    } else if (match[3] !== undefined) {
      spans.push({ type: "code", text: match[3] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    spans.push({ type: "text", text: text.slice(lastIndex) });
  }
  return spans;
}

/**
 * Enforces opt-in and at-most-once-per-24-hours throttling for automatic update checks (FR-15.3).
 */
export function shouldRunAutoUpdateCheck(options: {
  autoCheckEnabled: boolean;
  lastCheckedAt: number;
  now?: number;
  intervalMs?: number;
}): boolean {
  if (!options.autoCheckEnabled) return false;
  const now = typeof options.now === "number" && Number.isFinite(options.now) ? options.now : Date.now();
  const last =
    typeof options.lastCheckedAt === "number" && Number.isFinite(options.lastCheckedAt)
      ? options.lastCheckedAt
      : 0;
  const interval = options.intervalMs ?? UPDATE_CHECK_INTERVAL_MS;
  if (last <= 0) return true;
  return now - last >= interval;
}

/**
 * Determines whether Prism should open the startup update reminder popup window.
 *
 * - Respects the user's `autoCheckUpdates` preference (`false` suppresses startup popups).
 * - Requires a valid SemVer `latestVersion` strictly newer than `currentVersion`.
 * - Suppresses versions the user explicitly chose to skip (`skippedVersion`), while
 *   re-enabling reminders as soon as an even newer release ships.
 * - Never prompts twice for the same version within one Zotero session.
 */
export function shouldShowStartupUpdateReminder(options: {
  autoCheckEnabled: boolean;
  status: string;
  currentVersion: string;
  latestVersion?: string | null;
  skippedVersion?: string | null;
  promptedVersionThisSession?: string | null;
}): boolean {
  if (!options.autoCheckEnabled) return false;
  if (options.status !== "update-available") return false;
  const latest = typeof options.latestVersion === "string" ? options.latestVersion.trim() : "";
  if (!latest || !parseSemver(latest)) return false;
  if (compareSemver(latest, options.currentVersion) <= 0) return false;

  const skipped = typeof options.skippedVersion === "string" ? options.skippedVersion.trim() : "";
  if (skipped && parseSemver(skipped) && compareSemver(latest, skipped) <= 0) {
    return false;
  }

  const prompted =
    typeof options.promptedVersionThisSession === "string"
      ? options.promptedVersionThisSession.trim()
      : "";
  if (prompted && parseSemver(prompted) && compareSemver(latest, prompted) <= 0) {
    return false;
  }

  return true;
}

export interface ParsedUpdateManifestResult {
  ok: true;
  latestVersion: string;
  hasUpdate: boolean;
  downloadUrl?: string;
  releasePageUrl: string;
  updateHash?: string;
  releaseNotes?: LocalizedReleaseNotes;
  releaseHistory?: VersionedReleaseNotesEntry[];
  hasManifestHistory?: boolean;
  oldestManifestHistoryVersion?: string;
}

/**
 * Parses Zotero's standard `update.json` manifest and determines whether a newer version
 * of Prism is available for the given `currentVersion`.
 */
export function parseZoteroUpdateManifest(
  rawJson: unknown,
  currentVersion: string,
  addonId = PLUGIN_ID,
): ParsedUpdateManifestResult | { ok: false; error: string } {
  if (!rawJson || typeof rawJson !== "object") {
    return { ok: false, error: "Update manifest is not a valid JSON object." };
  }
  const addons = (rawJson as Record<string, unknown>).addons;
  if (!addons || typeof addons !== "object") {
    return { ok: false, error: "Update manifest is missing `addons`." };
  }
  const addonEntry = (addons as Record<string, unknown>)[addonId];
  if (!addonEntry || typeof addonEntry !== "object") {
    return { ok: false, error: `Update manifest has no entry for "${addonId}".` };
  }
  const updates = (addonEntry as Record<string, unknown>).updates;
  if (!Array.isArray(updates) || updates.length === 0) {
    return { ok: false, error: "Update manifest contains no release entries." };
  }

  let best: {
    version: string;
    downloadUrl?: string;
    updateHash?: string;
    releaseNotes?: LocalizedReleaseNotes;
    rawHistory?: unknown;
  } | null = null;
  const perUpdateNotes: VersionedReleaseNotesEntry[] = [];

  for (const item of updates) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const ver = typeof rec.version === "string" ? rec.version.trim() : "";
    if (!ver || !parseSemver(ver)) continue;

    const rawNotes = rec.prism_changelog ?? rec.release_notes;
    const sanitizedNotes = sanitizeLocalizedReleaseNotes(rawNotes);
    if (sanitizedNotes) {
      perUpdateNotes.push({ version: ver, notes: sanitizedNotes });
    }

    if (!best || compareSemver(ver, best.version) > 0) {
      const rawLink = typeof rec.update_link === "string" ? rec.update_link.trim() : "";
      const rawHash = typeof rec.update_hash === "string" ? rec.update_hash.trim() : "";
      best = {
        version: ver,
        downloadUrl: isSafeReleaseUrl(rawLink) ? rawLink : undefined,
        updateHash: rawHash.startsWith("sha512:") ? rawHash : undefined,
        releaseNotes: sanitizedNotes,
        rawHistory: rec.prism_changelog_history ?? rec.changelog_history,
      };
    }
  }

  if (!best) {
    return { ok: false, error: "No valid SemVer release entry found in update manifest." };
  }

  const hasUpdate = compareSemver(best.version, currentVersion) > 0;
  const embeddedHistory = sanitizeVersionedReleaseHistory(best.rawHistory);
  const allHistoryCandidates: VersionedReleaseNotesEntry[] = [];
  if (best.releaseNotes) {
    allHistoryCandidates.push({ version: best.version, notes: best.releaseNotes });
  }
  allHistoryCandidates.push(...embeddedHistory, ...perUpdateNotes);

  const releaseHistory = hasUpdate
    ? filterReleaseHistoryForUpgrade(allHistoryCandidates, currentVersion, best.version)
    : [];
  const hasManifestHistory = embeddedHistory.length > 0 || perUpdateNotes.length > 1;
  let oldestManifestHistoryVersion: string | undefined;
  for (const candidate of allHistoryCandidates) {
    if (!parseSemver(candidate.version)) continue;
    if (
      !oldestManifestHistoryVersion ||
      compareSemver(candidate.version, oldestManifestHistoryVersion) < 0
    ) {
      oldestManifestHistoryVersion = candidate.version;
    }
  }

  return {
    ok: true,
    latestVersion: best.version,
    hasUpdate,
    downloadUrl: best.downloadUrl,
    releasePageUrl: deriveReleasePageUrl(best.version),
    updateHash: best.updateHash,
    releaseNotes: best.releaseNotes ?? releaseHistory[0]?.notes,
    releaseHistory: releaseHistory.length > 0 ? releaseHistory : undefined,
    hasManifestHistory,
    oldestManifestHistoryVersion,
  };
}

/** Minimal Gecko AddonInstall shape needed for native Zotero XPI self-updates. */
export interface GeckoAddonInstall {
  version?: string;
  progress?: number;
  maxProgress?: number;
  error?: number;
  addListener?: (listener: GeckoAddonInstallListener) => void;
  removeListener?: (listener: GeckoAddonInstallListener) => void;
  install: () => Promise<unknown> | void;
  cancel?: () => void;
}

export interface GeckoAddonInstallListener {
  onDownloadStarted?: (install: GeckoAddonInstall) => void;
  onDownloadProgress?: (install: GeckoAddonInstall) => void;
  onDownloadEnded?: (install: GeckoAddonInstall) => void;
  onDownloadFailed?: (install: GeckoAddonInstall) => void;
  onDownloadCancelled?: (install: GeckoAddonInstall) => void;
  onInstallStarted?: (install: GeckoAddonInstall) => void;
  onInstallEnded?: (install: GeckoAddonInstall, addon?: unknown) => void;
  onInstallFailed?: (install: GeckoAddonInstall) => void;
  onInstallCancelled?: (install: GeckoAddonInstall) => void;
}

export interface GeckoUpdateCheckListener {
  onUpdateAvailable?: (addon: unknown, install: GeckoAddonInstall) => void;
  onNoUpdateAvailable?: (addon: unknown) => void;
  onUpdateFinished?: (addon: unknown, error?: number) => void;
}

export interface GeckoAddon {
  id?: string;
  version?: string;
  findUpdates?: (listener: GeckoUpdateCheckListener, reason: number) => void;
}

export interface GeckoAddonManager {
  UPDATE_WHEN_USER_REQUESTED?: number;
  errorToString?: (error: number) => string;
  getAddonByID?: (id: string) => Promise<GeckoAddon | null | undefined>;
  getInstallForURL?: (
    url: string,
    options?: {
      hash?: string;
      telemetryInfo?: Record<string, string>;
    },
  ) => Promise<GeckoAddonInstall | null | undefined>;
}

const FIND_UPDATES_TIMEOUT_MS = 15_000;

export function describeAddonInstallError(
  addonManager: GeckoAddonManager | null | undefined,
  install: GeckoAddonInstall | null | undefined,
  fallback: string,
): string {
  const code = install?.error;
  if (typeof code === "number" && code !== 0) {
    try {
      const mapped = addonManager?.errorToString?.(code);
      if (typeof mapped === "string" && mapped.trim()) {
        return `${fallback} (${mapped.trim()})`;
      }
    } catch {
      // Fall through to numeric code
    }
    return `${fallback} (code ${code})`;
  }
  return fallback;
}

/**
 * Installs a verified Prism `.xpi` update using Zotero/Gecko's native `AddonManager`.
 *
 * Strategy:
 * 1. First asks Zotero's own `addon.findUpdates(..., UPDATE_WHEN_USER_REQUESTED)` for the
 *    currently installed `PLUGIN_ID`, accepting the returned `AddonInstall` when its version
 *    is newer than `currentVersion` and at least `expectedVersion`.
 * 2. Otherwise falls back to `AddonManager.getInstallForURL(downloadUrl, { hash: updateHash })`
 *    after strictly validating both `isSafeXpiDownloadUrl(downloadUrl)` and
 *    `isValidSha512Hash(updateHash)`.
 */
export async function installAddonUpdateWithManager(params: {
  addonManager: GeckoAddonManager;
  addonId?: string;
  currentVersion: string;
  expectedVersion?: string;
  downloadUrl?: string;
  updateHash?: string;
  onPhase?: (phase: "downloading" | "installing", progress?: number) => void;
}): Promise<{ installedVersion?: string; method: "findUpdates" | "getInstallForURL" }> {
  const addonId = params.addonId ?? PLUGIN_ID;
  let chosenInstall: GeckoAddonInstall | null = null;
  let method: "findUpdates" | "getInstallForURL" = "findUpdates";

  // 1. Prefer Zotero's native addon.findUpdates() so Zotero resolves update.json directly
  if (typeof params.addonManager.getAddonByID === "function") {
    try {
      const addon = await params.addonManager.getAddonByID(addonId);
      if (addon && typeof addon.findUpdates === "function") {
        const reason = params.addonManager.UPDATE_WHEN_USER_REQUESTED ?? 16;
        const found = await new Promise<GeckoAddonInstall | null>((resolve) => {
          let settled = false;
          let candidate: GeckoAddonInstall | null = null;
          const finish = (inst: GeckoAddonInstall | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(inst);
          };
          const timer = setTimeout(() => finish(candidate), FIND_UPDATES_TIMEOUT_MS);
          try {
            addon.findUpdates!(
              {
                onUpdateAvailable: (_addon, inst) => {
                  if (inst) {
                    candidate = inst;
                  }
                },
                onNoUpdateAvailable: () => {
                  finish(null);
                },
                onUpdateFinished: () => {
                  finish(candidate);
                },
              },
              reason,
            );
          } catch {
            finish(null);
          }
        });

        if (found) {
          const ver = typeof found.version === "string" ? found.version.trim() : "";
          const isNewer = !ver || compareSemver(ver, params.currentVersion) > 0;
          const meetsExpected =
            !ver || !params.expectedVersion || compareSemver(ver, params.expectedVersion) >= 0;
          if (isNewer && meetsExpected) {
            chosenInstall = found;
            method = "findUpdates";
          } else {
            try {
              found.cancel?.();
            } catch {
              // Ignore cancel failure
            }
          }
        }
      }
    } catch {
      // Fall through cleanly to getInstallForURL
    }
  }

  // 2. Fallback to AddonManager.getInstallForURL with strict HTTPS + SHA-512 hash validation
  if (!chosenInstall) {
    if (typeof params.addonManager.getInstallForURL !== "function") {
      throw new Error("Zotero AddonManager is unavailable in this environment.");
    }
    const url = (params.downloadUrl ?? "").trim();
    const hash = (params.updateHash ?? "").trim();
    if (!isSafeXpiDownloadUrl(url)) {
      throw new Error("Release package URL is missing or failed official GitHub validation.");
    }
    if (!isValidSha512Hash(hash)) {
      throw new Error("Release package SHA-512 integrity hash is missing or invalid.");
    }
    const inst = await params.addonManager.getInstallForURL(url, {
      hash,
      telemetryInfo: { source: "prism-in-app-update" },
    });
    if (!inst) {
      throw new Error("Zotero could not create an installer for the release package.");
    }
    chosenInstall = inst;
    method = "getInstallForURL";
  }

  params.onPhase?.("downloading", 0);

  // 3. Execute install with progress tracking & dual listener/Promise completion handling
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let lastPct = -1;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      try {
        chosenInstall!.removeListener?.(listener);
      } catch {
        // Ignore listener cleanup errors
      }
      if (err) reject(err);
      else resolve();
    };

    const listener: GeckoAddonInstallListener = {
      onDownloadStarted: () => {
        lastPct = 0;
        params.onPhase?.("downloading", 0);
      },
      onDownloadProgress: (inst) => {
        const max = Number(inst?.maxProgress ?? 0);
        const cur = Number(inst?.progress ?? 0);
        if (max > 0 && cur >= 0) {
          const pct = Math.max(0, Math.min(100, Math.round((cur / max) * 100)));
          if (pct !== lastPct) {
            lastPct = pct;
            params.onPhase?.("downloading", pct);
          }
        }
      },
      onDownloadEnded: () => {
        lastPct = 100;
        params.onPhase?.("installing", 100);
      },
      onInstallStarted: () => {
        params.onPhase?.("installing", 100);
      },
      onInstallEnded: () => {
        finish();
      },
      onDownloadFailed: (inst) => {
        finish(new Error(describeAddonInstallError(params.addonManager, inst, "Download failed")));
      },
      onDownloadCancelled: () => {
        finish(new Error("Download cancelled"));
      },
      onInstallFailed: (inst) => {
        finish(
          new Error(describeAddonInstallError(params.addonManager, inst, "Installation failed")),
        );
      },
      onInstallCancelled: () => {
        finish(new Error("Installation cancelled"));
      },
    };

    try {
      chosenInstall!.addListener?.(listener);
      const maybePromise = chosenInstall!.install();
      if (maybePromise && typeof (maybePromise as Promise<unknown>).then === "function") {
        (maybePromise as Promise<unknown>).then(
          () => finish(),
          (err) => finish(err instanceof Error ? err : new Error(String(err))),
        );
      }
    } catch (err) {
      finish(err instanceof Error ? err : new Error(String(err)));
    }
  });

  return {
    installedVersion: chosenInstall.version || params.expectedVersion,
    method,
  };
}
