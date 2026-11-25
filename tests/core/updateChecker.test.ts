import { describe, expect, it } from "vitest";
import { PLUGIN_ID } from "../../src/core/config";
import {
  compareSemver,
  deriveReleasePageUrl,
  getUpdateManifestUrl,
  isSafeReleaseUrl,
  OFFICIAL_BETA_UPDATE_JSON_URL,
  OFFICIAL_RELEASES_URL,
  OFFICIAL_UPDATE_JSON_URL,
  parseSemver,
  parseZoteroUpdateManifest,
  shouldRunAutoUpdateCheck,
  UPDATE_CHECK_INTERVAL_MS,
} from "../../src/core/updateChecker";

describe("In-App Update Checker & Zotero Manifest Parser (FR-15.3, NFR-7 & NFR-9)", () => {
  it("parses and compares SemVer 2.0 versions accurately including prerelease tags", () => {
    expect(parseSemver("1.0.0")).toEqual({ major: 1, minor: 0, patch: 0, prerelease: [] });
    expect(parseSemver("v1.2.3-beta.4")).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["beta", 4],
    });
    expect(parseSemver("not-a-version")).toBeNull();

    expect(compareSemver("1.1.0", "1.0.0")).toBe(1);
    expect(compareSemver("1.0.0", "1.1.0")).toBe(-1);
    expect(compareSemver("1.0.0", "v1.0.0")).toBe(0);
    expect(compareSemver("1.1.0", "1.1.0-beta.2")).toBe(1);
    expect(compareSemver("1.1.0-beta.10", "1.1.0-beta.2")).toBe(1);
    expect(compareSemver("1.1.0-rc.1", "1.1.0-beta.9")).toBe(1);
    expect(compareSemver("2.0.0-alpha.1", "1.9.9")).toBe(1);
  });

  it("selects stable vs beta update manifests and strictly validates official HTTPS release URLs", () => {
    expect(getUpdateManifestUrl("1.0.0")).toBe(OFFICIAL_UPDATE_JSON_URL);
    expect(getUpdateManifestUrl("1.1.0-beta.1")).toBe(OFFICIAL_BETA_UPDATE_JSON_URL);

    expect(isSafeReleaseUrl("https://github.com/lemingshen/Prism/releases/tag/v1.1.0")).toBe(true);
    expect(
      isSafeReleaseUrl(
        "https://github.com/lemingshen/Prism/releases/download/v1.1.0/zotero-prism-1.1.0.xpi",
      ),
    ).toBe(true);
    expect(isSafeReleaseUrl("http://github.com/lemingshen/Prism/releases")).toBe(false);
    expect(isSafeReleaseUrl("https://evil.example/lemingshen/Prism/releases")).toBe(false);
    expect(isSafeReleaseUrl("javascript:alert(1)")).toBe(false);

    expect(deriveReleasePageUrl("1.1.0")).toBe(`${OFFICIAL_RELEASES_URL}/tag/v1.1.0`);
    expect(deriveReleasePageUrl("invalid")).toBe(OFFICIAL_RELEASES_URL);
  });

  it("enforces opt-in and at-most-once-per-24h throttling for automatic background checks", () => {
    const now = Date.parse("2026-11-25T18:00:00Z");

    // Disabled -> never runs
    expect(shouldRunAutoUpdateCheck({ autoCheckEnabled: false, lastCheckedAt: 0, now })).toBe(
      false,
    );

    // Enabled + never checked -> runs
    expect(shouldRunAutoUpdateCheck({ autoCheckEnabled: true, lastCheckedAt: 0, now })).toBe(true);

    // Checked 12 hours ago -> throttled
    expect(
      shouldRunAutoUpdateCheck({
        autoCheckEnabled: true,
        lastCheckedAt: now - UPDATE_CHECK_INTERVAL_MS / 2,
        now,
      }),
    ).toBe(false);

    // Checked exactly 24 hours ago -> allowed
    expect(
      shouldRunAutoUpdateCheck({
        autoCheckEnabled: true,
        lastCheckedAt: now - UPDATE_CHECK_INTERVAL_MS,
        now,
      }),
    ).toBe(true);
  });

  it("parses Zotero update.json manifests, selects the highest version, and rejects malformed inputs", () => {
    const manifest = {
      addons: {
        [PLUGIN_ID]: {
          updates: [
            {
              version: "1.0.0",
              update_link:
                "https://github.com/lemingshen/Prism/releases/download/v1.0.0/zotero-prism-1.0.0.xpi",
              update_hash: "sha512:aaa",
            },
            {
              version: "1.2.0",
              update_link:
                "https://github.com/lemingshen/Prism/releases/download/v1.2.0/zotero-prism-1.2.0.xpi",
              update_hash: "sha512:bbb",
            },
            {
              version: "1.1.0",
              update_link:
                "https://github.com/lemingshen/Prism/releases/download/v1.1.0/zotero-prism-1.1.0.xpi",
              update_hash: "sha512:ccc",
            },
          ],
        },
      },
    };

    const resUpgrade = parseZoteroUpdateManifest(manifest, "1.0.0");
    expect(resUpgrade.ok).toBe(true);
    if (resUpgrade.ok) {
      expect(resUpgrade.latestVersion).toBe("1.2.0");
      expect(resUpgrade.hasUpdate).toBe(true);
      expect(resUpgrade.downloadUrl).toContain("zotero-prism-1.2.0.xpi");
      expect(resUpgrade.releasePageUrl).toBe(`${OFFICIAL_RELEASES_URL}/tag/v1.2.0`);
      expect(resUpgrade.updateHash).toBe("sha512:bbb");
    }

    const resCurrent = parseZoteroUpdateManifest(manifest, "1.2.0");
    expect(resCurrent.ok).toBe(true);
    if (resCurrent.ok) {
      expect(resCurrent.hasUpdate).toBe(false);
    }

    expect(parseZoteroUpdateManifest(null, "1.0.0").ok).toBe(false);
    expect(parseZoteroUpdateManifest({ addons: {} }, "1.0.0").ok).toBe(false);
    expect(
      parseZoteroUpdateManifest({ addons: { [PLUGIN_ID]: { updates: [] } } }, "1.0.0").ok,
    ).toBe(false);
  });
});
