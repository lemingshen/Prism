import { describe, expect, it } from "vitest";
import { PLUGIN_ID } from "../../src/core/config";
import {
  compareSemver,
  deriveReleasePageUrl,
  filterReleaseHistoryForUpgrade,
  type GeckoAddonInstall,
  type GeckoAddonInstallListener,
  type GeckoAddonManager,
  getOfficialDocsUrl,
  getReleaseApiUrl,
  getUpdateManifestUrl,
  installAddonUpdateWithManager,
  isSafeDocsUrl,
  isSafeOfficialExternalUrl,
  isSafeReleaseApiUrl,
  isSafeReleaseUrl,
  isSafeXpiDownloadUrl,
  isValidSha512Hash,
  mergeReleaseHistoryLists,
  normalizeReleaseNotesLocaleKey,
  OFFICIAL_BETA_UPDATE_JSON_URL,
  OFFICIAL_DOCS_URL,
  OFFICIAL_GITHUB_API_RELEASES_LIST_URL,
  OFFICIAL_RELEASES_URL,
  OFFICIAL_UPDATE_JSON_URL,
  parseGitHubReleasesList,
  parseLocalizedReleaseNotesFromBody,
  parseReleaseNotesEntries,
  parseReleaseNotesInline,
  parseSemver,
  parseZoteroUpdateManifest,
  resolveLocalizedReleaseNotes,
  sanitizeLocalizedReleaseNotes,
  sanitizeVersionedReleaseHistory,
  shouldRunAutoUpdateCheck,
  shouldShowStartupUpdateReminder,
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

    // Locale-matched official GitHub Pages documentation URLs & strict validation
    expect(getOfficialDocsUrl("en-US")).toBe(OFFICIAL_DOCS_URL);
    expect(getOfficialDocsUrl("en-GB")).toBe(OFFICIAL_DOCS_URL);
    expect(getOfficialDocsUrl("zh-CN")).toBe("https://lemingshen.github.io/Prism/zh-CN/");
    expect(getOfficialDocsUrl("zh-HK")).toBe("https://lemingshen.github.io/Prism/zh-HK/");
    expect(getOfficialDocsUrl("ja-JP")).toBe("https://lemingshen.github.io/Prism/ja-JP/");
    expect(getOfficialDocsUrl("ko-KR")).toBe("https://lemingshen.github.io/Prism/ko-KR/");

    expect(isSafeDocsUrl("https://lemingshen.github.io/Prism/")).toBe(true);
    expect(isSafeDocsUrl("https://lemingshen.github.io/Prism/zh-CN/guide/getting-started")).toBe(
      true,
    );
    expect(isSafeDocsUrl("http://lemingshen.github.io/Prism/")).toBe(false);
    expect(isSafeDocsUrl("https://lemingshen.github.io/OtherRepo/")).toBe(false);
    expect(isSafeDocsUrl("https://evil.example/Prism/")).toBe(false);
    expect(isSafeOfficialExternalUrl("https://lemingshen.github.io/Prism/ja-JP/")).toBe(true);
    expect(isSafeOfficialExternalUrl("https://github.com/lemingshen/Prism/releases")).toBe(true);
    expect(isSafeOfficialExternalUrl("https://evil.example/Prism/")).toBe(false);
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

  it("gates startup update reminder popups on autoCheck, SemVer, skipped version, and session deduplication", () => {
    // Shows when enabled and a strictly newer release is available
    expect(
      shouldShowStartupUpdateReminder({
        autoCheckEnabled: true,
        status: "update-available",
        currentVersion: "1.2.5",
        latestVersion: "1.2.6",
      }),
    ).toBe(true);

    // Suppressed when user turned off startup checks
    expect(
      shouldShowStartupUpdateReminder({
        autoCheckEnabled: false,
        status: "update-available",
        currentVersion: "1.2.5",
        latestVersion: "1.2.6",
      }),
    ).toBe(false);

    // Suppressed when already up to date or checking/error
    expect(
      shouldShowStartupUpdateReminder({
        autoCheckEnabled: true,
        status: "up-to-date",
        currentVersion: "1.2.6",
        latestVersion: "1.2.6",
      }),
    ).toBe(false);

    // Suppressed when user clicked "Skip This Version" for 1.2.6
    expect(
      shouldShowStartupUpdateReminder({
        autoCheckEnabled: true,
        status: "update-available",
        currentVersion: "1.2.5",
        latestVersion: "1.2.6",
        skippedVersion: "1.2.6",
      }),
    ).toBe(false);

    // Re-enables reminder when an even newer version (1.2.7) ships after skipping 1.2.6
    expect(
      shouldShowStartupUpdateReminder({
        autoCheckEnabled: true,
        status: "update-available",
        currentVersion: "1.2.5",
        latestVersion: "1.2.7",
        skippedVersion: "1.2.6",
      }),
    ).toBe(true);

    // Never double-prompts for the same version within one Zotero session
    expect(
      shouldShowStartupUpdateReminder({
        autoCheckEnabled: true,
        status: "update-available",
        currentVersion: "1.2.5",
        latestVersion: "1.2.6",
        promptedVersionThisSession: "1.2.6",
      }),
    ).toBe(false);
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

  it("strictly validates official .xpi download URLs and 128-hex SHA-512 hashes", () => {
    const validHash = `sha512:${"a".repeat(128)}`;
    expect(
      isSafeXpiDownloadUrl(
        "https://github.com/lemingshen/Prism/releases/download/v1.2.2/zotero-prism-1.2.2.xpi",
      ),
    ).toBe(true);
    expect(isSafeXpiDownloadUrl("https://github.com/lemingshen/Prism/releases/tag/v1.2.2")).toBe(
      false,
    );
    expect(
      isSafeXpiDownloadUrl("https://evil.example/lemingshen/Prism/releases/download/v1.2.2/a.xpi"),
    ).toBe(false);
    expect(isValidSha512Hash(validHash)).toBe(true);
    expect(isValidSha512Hash("sha512:short")).toBe(false);
    expect(isValidSha512Hash(`sha256:${"a".repeat(64)}`)).toBe(false);
  });

  it("installs via native addon.findUpdates with download progress and install phase reporting", async () => {
    const phases: Array<{ phase: string; progress?: number }> = [];
    const listeners: GeckoAddonInstallListener[] = [];
    const mockInstall: GeckoAddonInstall = {
      version: "1.2.2",
      progress: 0,
      maxProgress: 1000,
      addListener: (l) => listeners.push(l),
      removeListener: () => {},
      install: () => {
        for (const l of listeners) {
          l.onDownloadStarted?.(mockInstall);
          mockInstall.progress = 500;
          l.onDownloadProgress?.(mockInstall);
          mockInstall.progress = 1000;
          l.onDownloadEnded?.(mockInstall);
          l.onInstallStarted?.(mockInstall);
          l.onInstallEnded?.(mockInstall);
        }
      },
    };
    const mockManager: GeckoAddonManager = {
      UPDATE_WHEN_USER_REQUESTED: 16,
      getAddonByID: async () => ({
        id: PLUGIN_ID,
        version: "1.2.1",
        findUpdates: (listener) => {
          listener.onUpdateAvailable?.({}, mockInstall);
          listener.onUpdateFinished?.({});
        },
      }),
    };

    const result = await installAddonUpdateWithManager({
      addonManager: mockManager,
      currentVersion: "1.2.1",
      expectedVersion: "1.2.2",
      onPhase: (phase, progress) => phases.push({ phase, progress }),
    });

    expect(result).toEqual({ installedVersion: "1.2.2", method: "findUpdates" });
    expect(phases).toContainEqual({ phase: "downloading", progress: 50 });
    expect(phases).toContainEqual({ phase: "installing", progress: 100 });
  });

  it("falls back to AddonManager.getInstallForURL with strict SHA-512 hash and surfaces failures cleanly", async () => {
    const validHash = `sha512:${"b".repeat(128)}`;
    const validUrl =
      "https://github.com/lemingshen/Prism/releases/download/v1.2.2/zotero-prism-1.2.2.xpi";
    let capturedUrl = "";
    let capturedHash = "";

    const fallbackManager: GeckoAddonManager = {
      getAddonByID: async () => ({
        id: PLUGIN_ID,
        version: "1.2.1",
        findUpdates: (listener) => {
          listener.onNoUpdateAvailable?.({});
        },
      }),
      getInstallForURL: async (url, opts) => {
        capturedUrl = url;
        capturedHash = opts?.hash ?? "";
        return {
          version: "1.2.2",
          install: async () => {},
        };
      },
    };

    const ok = await installAddonUpdateWithManager({
      addonManager: fallbackManager,
      currentVersion: "1.2.1",
      expectedVersion: "1.2.2",
      downloadUrl: validUrl,
      updateHash: validHash,
    });
    expect(ok).toEqual({ installedVersion: "1.2.2", method: "getInstallForURL" });
    expect(capturedUrl).toBe(validUrl);
    expect(capturedHash).toBe(validHash);

    // Reject missing/invalid hash on fallback
    await expect(
      installAddonUpdateWithManager({
        addonManager: fallbackManager,
        currentVersion: "1.2.1",
        expectedVersion: "1.2.2",
        downloadUrl: validUrl,
        updateHash: "sha512:not-valid",
      }),
    ).rejects.toThrow(/SHA-512/);

    // Surface mapped Gecko install errors
    const failingListeners: GeckoAddonInstallListener[] = [];
    const failingInstall: GeckoAddonInstall = {
      version: "1.2.2",
      error: -2,
      addListener: (l) => failingListeners.push(l),
      install: () => {
        for (const l of failingListeners) {
          l.onDownloadFailed?.(failingInstall);
        }
      },
    };
    const failingManager: GeckoAddonManager = {
      errorToString: (code) => (code === -2 ? "ERROR_INCORRECT_HASH" : "UNKNOWN"),
      getInstallForURL: async () => failingInstall,
    };

    await expect(
      installAddonUpdateWithManager({
        addonManager: failingManager,
        currentVersion: "1.2.1",
        expectedVersion: "1.2.2",
        downloadUrl: validUrl,
        updateHash: validHash,
      }),
    ).rejects.toThrow("Download failed (ERROR_INCORRECT_HASH)");
  });

  it("extracts multilingual prism_changelog entries from update.json and resolves locales with graceful fallbacks", () => {
    const manifest = {
      addons: {
        [PLUGIN_ID]: {
          updates: [
            {
              version: "1.2.11",
              update_link:
                "https://github.com/lemingshen/Prism/releases/download/v1.2.11/zotero-prism-1.2.11.xpi",
              update_hash: `sha512:${"c".repeat(128)}`,
              prism_changelog: {
                "en-US": "### Fixed\n- Fixed multi-device sync.",
                "zh-CN": "### 修复\n- 修复多设备同步问题。",
                "ja-JP": "### 修正\n- マルチデバイス同期を修正しました。",
                "ko-KR": "### 수정\n- 멀티 디바이스 동기화 오류를 수정했습니다.",
              },
            },
          ],
        },
      },
    };

    const parsed = parseZoteroUpdateManifest(manifest, "1.2.10");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.releaseNotes).toEqual({
      en: "### Fixed\n- Fixed multi-device sync.",
      "zh-CN": "### 修复\n- 修复多设备同步问题。",
      "ja-JP": "### 修正\n- マルチデバイス同期を修正しました。",
      "ko-KR": "### 수정\n- 멀티 디바이스 동기화 오류를 수정했습니다.",
    });

    // Exact & English variant matches
    expect(resolveLocalizedReleaseNotes(parsed.releaseNotes, "en-US")).toEqual({
      markdown: "### Fixed\n- Fixed multi-device sync.",
      localeKey: "en",
      isFallback: false,
    });
    expect(resolveLocalizedReleaseNotes(parsed.releaseNotes, "en-GB")).toEqual({
      markdown: "### Fixed\n- Fixed multi-device sync.",
      localeKey: "en",
      isFallback: false,
    });
    expect(resolveLocalizedReleaseNotes(parsed.releaseNotes, "zh-CN")).toEqual({
      markdown: "### 修复\n- 修复多设备同步问题。",
      localeKey: "zh-CN",
      isFallback: false,
    });
    expect(resolveLocalizedReleaseNotes(parsed.releaseNotes, "ja-JP")?.localeKey).toBe("ja-JP");
    expect(resolveLocalizedReleaseNotes(parsed.releaseNotes, "ko-KR")?.isFallback).toBe(false);

    // Cross-Chinese fallback when zh-HK is absent
    expect(resolveLocalizedReleaseNotes(parsed.releaseNotes, "zh-HK")).toEqual({
      markdown: "### 修复\n- 修复多设备同步问题。",
      localeKey: "zh-CN",
      isFallback: true,
    });

    // English fallback when target language is missing
    const enOnly = sanitizeLocalizedReleaseNotes("### Fixed\n- Fixed bug.");
    expect(resolveLocalizedReleaseNotes(enOnly, "ko-KR")).toEqual({
      markdown: "### Fixed\n- Fixed bug.",
      localeKey: "en",
      isFallback: true,
    });

    // Locale key normalization & GitHub Release API URL validation
    expect(normalizeReleaseNotesLocaleKey("zh_Hant_TW")).toBe("zh-HK");
    expect(normalizeReleaseNotesLocaleKey("en-GB")).toBe("en");
    expect(getReleaseApiUrl("1.2.11")).toBe(
      "https://api.github.com/repos/lemingshen/Prism/releases/tags/v1.2.11",
    );
    expect(
      isSafeReleaseApiUrl("https://api.github.com/repos/lemingshen/Prism/releases/tags/v1.2.11"),
    ).toBe(true);
    expect(
      isSafeReleaseApiUrl("https://api.github.com/repos/other/Prism/releases/tags/v1.2.11"),
    ).toBe(false);
    expect(isSafeReleaseApiUrl("http://api.github.com/repos/lemingshen/Prism/releases/tags/v1.2.11")).toBe(
      false,
    );
  });

  it("parses multilingual GitHub release bodies, structured Keep-a-Changelog sections, and inline formatting", () => {
    const body = [
      "### Fixed",
      "- **Sync Bug:** Fixed `updateSyncStates` signature.",
      "",
      "<!-- prism-i18n:zh-CN -->",
      "### 修复",
      "- **同步修复：** 修复 `updateSyncStates` 调用参数。",
      "<!-- /prism-i18n -->",
      "<!-- prism-i18n:zh-HK -->",
      "### 修復",
      "- **同步修復：** 修復 `updateSyncStates` 呼叫參數。",
      "<!-- /prism-i18n -->",
    ].join("\n");

    const localized = parseLocalizedReleaseNotesFromBody(body);
    expect(localized).toEqual({
      en: "### Fixed\n- **Sync Bug:** Fixed `updateSyncStates` signature.",
      "zh-CN": "### 修复\n- **同步修复：** 修复 `updateSyncStates` 调用参数。",
      "zh-HK": "### 修復\n- **同步修復：** 修復 `updateSyncStates` 呼叫參數。",
    });

    // Nested Keep-a-Changelog group header should flatten cleanly to concrete sub-bullets
    const keepAChangelog = [
      "## [1.2.11] - 2026-11-28",
      "### Added",
      "- **Welcome Tour:** Added interactive onboarding guide.",
      "### Fixed",
      "- **Multi-Device Sync:**",
      "  - Fixed Windows to macOS attachment upload flag.",
      "  - Fixed on-demand download trigger.",
      "### 改进",
      "- 优化更新弹窗展示。",
    ].join("\n");

    const sections = parseReleaseNotesEntries(keepAChangelog);
    expect(sections).toEqual([
      {
        kind: "added",
        heading: "Added",
        items: ["**Welcome Tour:** Added interactive onboarding guide."],
      },
      {
        kind: "fixed",
        heading: "Fixed",
        items: [
          "Fixed Windows to macOS attachment upload flag.",
          "Fixed on-demand download trigger.",
        ],
      },
      {
        kind: "changed",
        heading: "改进",
        items: ["优化更新弹窗展示。"],
      },
    ]);

    // Inline bold, code, and safe Markdown link flattening
    expect(
      parseReleaseNotesInline("Fixed **sync** in `chatStore.ts` ([docs](https://example.com))."),
    ).toEqual([
      { type: "text", text: "Fixed " },
      { type: "strong", text: "sync" },
      { type: "text", text: " in " },
      { type: "code", text: "chatStore.ts" },
      { type: "text", text: " (docs)." },
    ]);
  });

  it("collects full intermediate changelogs across multi-version upgrades (e.g. 1.8.0 -> 2.0.1)", () => {
    const manifest = {
      addons: {
        [PLUGIN_ID]: {
          updates: [
            {
              version: "2.0.1",
              update_link:
                "https://github.com/lemingshen/Prism/releases/download/v2.0.1/zotero-prism-2.0.1.xpi",
              update_hash: `sha512:${"d".repeat(128)}`,
              prism_changelog: {
                en: "### Added\n- Automatic anonymous error reporting.",
                "zh-CN": "### 新增\n- 自动匿名错误上报。",
              },
              prism_changelog_history: [
                {
                  version: "2.0.1",
                  changelog: {
                    en: "### Added\n- Automatic anonymous error reporting.",
                    "zh-CN": "### 新增\n- 自动匿名错误上报。",
                  },
                },
                {
                  version: "2.0.0",
                  changelog: {
                    en: "### Added\n- Spatial Research Canvas & Weekly Field Pulse.",
                    "zh-CN": "### 新增\n- 空间研究白板与每周前沿动态。",
                  },
                },
                {
                  version: "2.0.0-beta.1",
                  changelog: {
                    en: "### Added\n- Beta preview.",
                  },
                },
                {
                  version: "1.8.0",
                  changelog: {
                    en: "### Added\n- SOTA Benchmark Explorer.",
                  },
                },
                {
                  version: "1.7.0",
                  changelog: {
                    en: "### Added\n- Slides Studio.",
                  },
                },
              ],
            },
          ],
        },
      },
    };

    // User on 1.8.0 upgrading to 2.0.1 sees BOTH 2.0.1 and 2.0.0 (excludes 1.8.0, 1.7.0, and beta)
    const from180 = parseZoteroUpdateManifest(manifest, "1.8.0");
    expect(from180.ok).toBe(true);
    if (!from180.ok) return;
    expect(from180.hasUpdate).toBe(true);
    expect(from180.hasManifestHistory).toBe(true);
    expect(from180.releaseHistory?.map((e) => e.version)).toEqual(["2.0.1", "2.0.0"]);
    expect(from180.releaseHistory?.[1]?.notes["zh-CN"]).toContain("空间研究白板");

    // User on 1.6.2 upgrading to 2.0.1 sees 2.0.1, 2.0.0, 1.8.0, and 1.7.0 in descending order
    const from162 = parseZoteroUpdateManifest(manifest, "1.6.2");
    expect(from162.ok).toBe(true);
    if (from162.ok) {
      expect(from162.releaseHistory?.map((e) => e.version)).toEqual([
        "2.0.1",
        "2.0.0",
        "1.8.0",
        "1.7.0",
      ]);
    }

    // User on 2.0.0 upgrading to 2.0.1 sees only 2.0.1
    const from200 = parseZoteroUpdateManifest(manifest, "2.0.0");
    expect(from200.ok).toBe(true);
    if (from200.ok) {
      expect(from200.releaseHistory?.map((e) => e.version)).toEqual(["2.0.1"]);
    }

    // GitHub Releases list API fallback & merge precedence
    expect(isSafeReleaseApiUrl(OFFICIAL_GITHUB_API_RELEASES_LIST_URL)).toBe(true);
    const ghReleases = [
      { tag_name: "release", draft: false, prerelease: false, body: "Auto-update manifest" },
      { tag_name: "v2.0.1", draft: false, prerelease: false, body: "### Added\n- GH 2.0.1 EN" },
      { tag_name: "v2.0.0", draft: false, prerelease: false, body: "### Added\n- GH 2.0.0 EN" },
      { tag_name: "v2.0.0-rc.1", draft: false, prerelease: true, body: "### Added\n- RC" },
      { tag_name: "v1.9.0", draft: true, prerelease: false, body: "### Added\n- Draft" },
      { tag_name: "v1.8.0", draft: false, prerelease: false, body: "### Added\n- Old 1.8.0" },
    ];
    const parsedGh = parseGitHubReleasesList(ghReleases, "1.8.0", "2.0.1");
    expect(parsedGh.map((e) => e.version)).toEqual(["2.0.1", "2.0.0"]);

    const merged = mergeReleaseHistoryLists(
      sanitizeVersionedReleaseHistory([
        { version: "2.0.1", notes: { en: "Manifest 2.0.1", "zh-CN": "清单 2.0.1" } },
      ]),
      parsedGh,
      "1.8.0",
      "2.0.1",
    );
    expect(merged.map((e) => e.version)).toEqual(["2.0.1", "2.0.0"]);
    expect(merged[0]?.notes["zh-CN"]).toBe("清单 2.0.1");
    expect(merged[0]?.notes.en).toBe("Manifest 2.0.1");
    expect(merged[1]?.notes.en).toContain("GH 2.0.0 EN");

    // Empty when already up to date
    expect(filterReleaseHistoryForUpgrade(merged, "2.0.1", "2.0.1")).toEqual([]);
  });

  it("includes all intermediate versions across long upgrade spans (e.g. 1.0.0 -> 2.0.2) and tracks oldestManifestHistoryVersion", () => {
    const allVersions = [
      "2.0.2",
      "2.0.1",
      "2.0.0",
      "1.8.0",
      "1.7.0",
      "1.6.2",
      "1.6.1",
      "1.6.0",
      "1.5.0",
      "1.4.0",
      "1.3.0",
      "1.2.10",
      "1.2.9",
      "1.2.8",
      "1.2.7",
      "1.2.6",
      "1.2.5",
      "1.2.0",
      "1.1.0",
      "1.0.0",
    ];
    const manifest = {
      addons: {
        [PLUGIN_ID]: {
          updates: [
            {
              version: "2.0.2",
              update_link:
                "https://github.com/lemingshen/Prism/releases/download/v2.0.2/zotero-prism-2.0.2.xpi",
              update_hash: `sha512:${"e".repeat(128)}`,
              prism_changelog: { en: "### Added\n- v2.0.2" },
              prism_changelog_history: allVersions.map((ver) => ({
                version: ver,
                changelog: { en: `### Added\n- Notes for v${ver}` },
              })),
            },
          ],
        },
      },
    };

    const from100 = parseZoteroUpdateManifest(manifest, "1.0.0");
    expect(from100.ok).toBe(true);
    if (!from100.ok) return;
    expect(from100.oldestManifestHistoryVersion).toBe("1.0.0");
    expect(from100.releaseHistory?.map((e) => e.version)).toEqual(allVersions.slice(0, -1));
    expect(from100.releaseHistory).toHaveLength(19);

    const from140 = parseZoteroUpdateManifest(manifest, "1.4.0");
    expect(from140.ok).toBe(true);
    if (from140.ok) {
      expect(from140.releaseHistory?.map((e) => e.version)).toEqual([
        "2.0.2",
        "2.0.1",
        "2.0.0",
        "1.8.0",
        "1.7.0",
        "1.6.2",
        "1.6.1",
        "1.6.0",
        "1.5.0",
      ]);
    }
  });
});
