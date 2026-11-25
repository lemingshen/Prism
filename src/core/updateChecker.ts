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

export const OFFICIAL_REPO_OWNER = "lemingshen";
export const OFFICIAL_REPO_NAME = "Prism";
export const OFFICIAL_HOMEPAGE_URL = `https://github.com/${OFFICIAL_REPO_OWNER}/${OFFICIAL_REPO_NAME}`;
export const OFFICIAL_RELEASES_URL = `${OFFICIAL_HOMEPAGE_URL}/releases`;
export const OFFICIAL_UPDATE_JSON_URL = `${OFFICIAL_RELEASES_URL}/download/release/update.json`;
export const OFFICIAL_BETA_UPDATE_JSON_URL = `${OFFICIAL_RELEASES_URL}/download/release/update-beta.json`;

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

export interface ParsedUpdateManifestResult {
  ok: true;
  latestVersion: string;
  hasUpdate: boolean;
  downloadUrl?: string;
  releasePageUrl: string;
  updateHash?: string;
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
  } | null = null;

  for (const item of updates) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const ver = typeof rec.version === "string" ? rec.version.trim() : "";
    if (!ver || !parseSemver(ver)) continue;

    if (!best || compareSemver(ver, best.version) > 0) {
      const rawLink = typeof rec.update_link === "string" ? rec.update_link.trim() : "";
      const rawHash = typeof rec.update_hash === "string" ? rec.update_hash.trim() : "";
      best = {
        version: ver,
        downloadUrl: isSafeReleaseUrl(rawLink) ? rawLink : undefined,
        updateHash: rawHash.startsWith("sha512:") ? rawHash : undefined,
      };
    }
  }

  if (!best) {
    return { ok: false, error: "No valid SemVer release entry found in update manifest." };
  }

  const hasUpdate = compareSemver(best.version, currentVersion) > 0;
  return {
    ok: true,
    latestVersion: best.version,
    hasUpdate,
    downloadUrl: best.downloadUrl,
    releasePageUrl: deriveReleasePageUrl(best.version),
    updateHash: best.updateHash,
  };
}
