import { describe, expect, it } from "vitest";
import {
  formatMarkdownWithAcademicCitations,
  resolveCitekey,
} from "../../src/core/academicExport";
import {
  getActivePath,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import { PLUGIN_ID } from "../../src/core/config";
import {
  I18N_DICTIONARIES,
  sanitizeUiLocalePreference,
  SUPPORTED_UI_LOCALES,
} from "../../src/core/i18n";
import { DEFAULT_RESEARCH_PERSONA, parseResearchPersonaPref } from "../../src/core/persona";
import {
  DEFAULT_PRIVACY_GUARD_CONFIG,
  evaluatePrivacyGuardrail,
  parsePrivacyGuardPref,
  sanitizePrivacyGuardConfig,
} from "../../src/core/privacyGuard";
import {
  buildPromptCacheKey,
  estimateUsageCostUsd,
  resolveModelCapabilities,
} from "../../src/core/providers/catalog";
import { redactSecrets } from "../../src/core/redact";
import {
  buildSecretFreeSettingsBackup,
  parseSettingsBackup,
} from "../../src/core/settingsBackup";
import {
  buildUsageLedgerEntry,
  calculateCacheSavingsUsd,
  clampMonthlySpendAlertUsd,
  parseUsageLedger,
} from "../../src/core/spendTracker";
import { parseStarterPromptsPref } from "../../src/core/starterPrompts";
import {
  parseZoteroUpdateManifest,
  shouldRunAutoUpdateCheck,
} from "../../src/core/updateChecker";

describe("Non-Functional & Compatibility Requirements (v1.1+ NFR-5 through NFR-9)", () => {
  describe("NFR-5: Strict Backward Compatibility (v1.0.0 Upgrade Safety)", () => {
    it("loads legacy v1.0.0 prism-chat-history.json (schemaVersion 1) without v1.1+ optional fields cleanly", () => {
      const legacyV100Json = {
        schemaVersion: 1,
        paperItemKey: "PAPER_V100",
        updatedAt: 1700000000000,
        activeSessionId: "sess-1",
        sessions: {
          "sess-1": {
            id: "sess-1",
            title: "Legacy v1.0.0 Paper Chat",
            scope: "paper",
            createdAt: 1700000000000,
            updatedAt: 1700000005000,
            rootNodeIds: ["n-user"],
            activeRootIndex: 0,
            activeLeafId: "n-asst",
            nodes: {
              "n-user": {
                id: "n-user",
                parentId: null,
                childrenIds: ["n-asst"],
                activeChildIndex: 0,
                role: "user",
                parts: [{ type: "markdown", text: "Summarize the main theorem." }],
                attachedQuotes: [{ text: "Theorem 1 establishes convergence.", pageNumber: 3 }],
                createdAt: 1700000000000,
                updatedAt: 1700000000000,
              },
              "n-asst": {
                id: "n-asst",
                parentId: "n-user",
                childrenIds: [],
                activeChildIndex: 0,
                role: "assistant",
                parts: [{ type: "markdown", text: "Theorem 1 guarantees sublinear regret." }],
                model: "claude-sonnet-4-5",
                // v1.0.0 TokenUsage had NO cacheReadTokens or cacheWriteTokens
                usage: {
                  inputTokens: 4200,
                  outputTokens: 310,
                  estimatedCostUsd: 0.01725,
                },
                createdAt: 1700000002000,
                updatedAt: 1700000005000,
              },
            },
          },
        },
      };

      const parsed = parsePaperChatStore(legacyV100Json, "FALLBACK_KEY");
      expect(parsed).not.toBeNull();
      expect(parsed!.schemaVersion).toBe(1);
      expect(parsed!.paperItemKey).toBe("PAPER_V100");

      const session = parsed!.sessions["sess-1"]!;
      const path = getActivePath(session);
      expect(path).toHaveLength(2);
      expect(path[0]!.attachedQuotes?.[0]?.text).toContain("Theorem 1");
      expect(path[1]!.usage).toEqual({
        inputTokens: 4200,
        outputTokens: 310,
        estimatedCostUsd: 0.01725,
      });
      expect(path[1]!.usage?.cacheReadTokens).toBeUndefined();
      expect(path[1]!.usage?.cacheWriteTokens).toBeUndefined();

      // Round-trip serialization remains schemaVersion 1 and lossless
      const persisted = sanitizeStoreForPersistence(parsed!);
      expect(persisted.schemaVersion).toBe(1);
      expect(Object.keys(persisted.sessions["sess-1"]!.nodes)).toEqual(["n-user", "n-asst"]);
    });

    it("loads legacy v1.0.0/v1.1 settings backups and missing v1.1+ Zotero preferences with safe defaults", () => {
      const legacyBackup = JSON.stringify({
        schemaVersion: 1,
        plugin: "zotero-prism",
        exportedAt: "2026-11-24T00:00:00.000Z",
        version: "1.0.0",
        secretFreeGuarantee: true,
        providers: [],
        activeProviderId: null,
        taskRouting: {},
        effortByProvider: {},
        preferences: {
          storageMode: "attachment",
          fontSize: 13,
          uiFontSize: 13,
          toggleShortcut: "Accel+J",
          maxToolSteps: 6,
          showCostEstimates: true,
          autoCompactEnabled: true,
          enableProviderNativeTools: true,
          enablePromptCaching: true,
          uiLocale: "en-US",
          // monthlySpendAlertUsd and autoCheckUpdates absent in older backups
        },
        researchPersona: DEFAULT_RESEARCH_PERSONA,
        starterPrompts: [],
        // privacyGuard absent in older backups
        ecosystem: {
          inboundMcpMode: "disabled",
          externalMcpServers: [],
          userSkills: [],
          disabledBuiltinSkillIds: [],
        },
      });

      const parsed = parseSettingsBackup(legacyBackup);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.backup.preferences.monthlySpendAlertUsd).toBe(0);
        expect(parsed.backup.preferences.autoCheckUpdates).toBe(false);
        expect(parsed.backup.privacyGuard).toBeUndefined();
      }

      // Missing/empty prefs safely degrade to defaults
      expect(parseResearchPersonaPref(undefined)).toEqual(DEFAULT_RESEARCH_PERSONA);
      expect(parsePrivacyGuardPref(undefined)).toEqual(DEFAULT_PRIVACY_GUARD_CONFIG);
      expect(parseStarterPromptsPref(undefined)).toEqual([]);
      expect(sanitizeUiLocalePreference(undefined)).toBe("auto");
      expect(clampMonthlySpendAlertUsd(undefined)).toBe(0);
    });
  });

  describe("NFR-6: Zero-Secret Leakage Guarantee", () => {
    it("guarantees settings exports, usage ledgers, prompt_cache_key, and debug logs never leak secrets or raw paper text", () => {
      const fakeSecret = "sk-ant-api03-never-leak-9988776655";
      const fakeUrlKey = "AIzaSyNeverLeakQueryKey123456789";
      const secretPaperTitle = "Confidential Phase-III Oncology Trial Patient Cohort Data";

      // 1. Settings export strips headers, env vars, and embedded URL credentials/query keys
      const backup = buildSecretFreeSettingsBackup({
        version: "1.1.0",
        providers: [
          {
            id: "p1",
            name: "Custom Proxy",
            category: "other",
            apiStyle: "openai",
            baseUrl: `https://alice:topsecretpass@proxy.lab.org/v1?api_key=${fakeSecret}&key=${fakeUrlKey}`,
            model: "gpt-6.2-sol",
            apiKeyRequired: true,
            customHeaders: {
              Authorization: `Bearer ${fakeSecret}`,
              "X-Subscription-Token": "BSA-secret-brave-token-1234",
              "X-Lab-Dept": "computational-biology",
            },
          },
        ],
        activeProviderId: "p1",
        taskRouting: {},
        effortByProvider: {},
        preferences: {
          storageMode: "attachment",
          fontSize: 13,
          uiFontSize: 13,
          toggleShortcut: "Accel+J",
          maxToolSteps: 6,
          showCostEstimates: true,
          autoCompactEnabled: true,
          enableProviderNativeTools: true,
          enablePromptCaching: true,
          uiLocale: "en-US",
          monthlySpendAlertUsd: 20,
          autoCheckUpdates: false,
        },
        researchPersona: DEFAULT_RESEARCH_PERSONA,
        starterPrompts: [],
        inboundMcpMode: "disabled",
        externalMcpServers: [
          {
            id: "mcp-1",
            name: "Private MCP",
            transport: "http",
            enabled: true,
            safetyPolicy: "ask",
            url: `https://user:mcppass@mcp.lab.org/stream?token=${fakeSecret}`,
            customHeaders: { "Proxy-Authorization": "Basic dXNlcjpwYXNz" },
            env: { API_TOKEN: fakeSecret, SAFE_FLAG: "1" },
          },
        ],
        allSkills: [],
      });

      const backupJson = JSON.stringify(backup);
      expect(backupJson).not.toContain(fakeSecret);
      expect(backupJson).not.toContain(fakeUrlKey);
      expect(backupJson).not.toContain("topsecretpass");
      expect(backupJson).not.toContain("mcppass");
      expect(backupJson).not.toContain("BSA-secret-brave-token");
      expect(backupJson).not.toContain("dXNlcjpwYXNz");
      expect(backup.providers[0]!.baseUrl).toBe("https://proxy.lab.org/v1");
      expect(backup.providers[0]!.customHeaders).toEqual({ "X-Lab-Dept": "computational-biology" });

      // 2. Usage ledger never persists prompt text, paper text, or credentials
      const entry = buildUsageLedgerEntry({
        providerId: "p1",
        providerName: "Claude",
        model: "claude-sonnet-5-5",
        inputTokens: 1000,
        outputTokens: 200,
        estimatedCostUsd: 0.004,
      })!;
      const reparsedLedger = parseUsageLedger({
        schemaVersion: 1,
        updatedAt: Date.now(),
        entries: [{ ...entry, prompt: secretPaperTitle, paperText: secretPaperTitle, apiKey: fakeSecret }],
      });
      const ledgerJson = JSON.stringify(reparsedLedger);
      expect(ledgerJson).not.toContain(secretPaperTitle);
      expect(ledgerJson).not.toContain(fakeSecret);

      // 3. OpenAI prompt_cache_key is opaque, bounded, deterministic, and secret/PII-free
      const cacheKey = buildPromptCacheKey(`${secretPaperTitle}|ITEM_KEY_SECRET|${fakeSecret}`);
      expect(cacheKey.length).toBeLessThanOrEqual(64);
      expect(cacheKey).toMatch(/^[a-z0-9-]+$/i);
      expect(cacheKey).not.toContain("Confidential");
      expect(cacheKey).not.toContain("ITEM_KEY_SECRET");
      expect(cacheKey).not.toContain(fakeSecret);

      // 4. Debug log sanitizer redacts secrets & query keys
      const logLine = redactSecrets(
        `Request failed: https://api.example.com/v1?key=${fakeUrlKey} Authorization: Bearer ${fakeSecret}`,
      );
      expect(logLine).not.toContain(fakeUrlKey);
      expect(logLine).not.toContain(fakeSecret);
    });
  });

  describe("NFR-7: Offline & Zero-CDN Compliance", () => {
    it("bundles all 6 i18n dictionaries and citekey generation fully offline, and keeps update checks opt-in & safe", () => {
      expect(SUPPORTED_UI_LOCALES).toHaveLength(6);
      for (const loc of SUPPORTED_UI_LOCALES) {
        expect(Object.keys(I18N_DICTIONARIES[loc]).length).toBeGreaterThan(400);
      }

      // Deterministic offline citekey & LaTeX/Obsidian formatting without Better BibTeX or network
      const citekey = resolveCitekey({
        itemKey: "ITEM_OFFLINE",
        title: "HeteroFL: Computation and Communication Efficient Federated Learning",
        creators: [{ firstName: "Enmao", lastName: "Diao" }],
        year: "2021",
      });
      expect(citekey).toBe("diao2021heterofl");

      const latexOut = formatMarkdownWithAcademicCitations(
        "HeteroFL supports heterogeneous models [1].",
        [
          {
            id: "1",
            itemKey: "ITEM_OFFLINE",
            paperTitle: "HeteroFL",
            pageNumber: 4,
            pageIndex: 3,
            quoteSnippet: "heterogeneous models",
          },
        ],
        { ITEM_OFFLINE: citekey },
        "latex",
      );
      expect(latexOut.text).toContain("\\cite[p.~4]{diao2021heterofl}");

      // Opt-in default false & rejects unsafe non-HTTPS / foreign download links
      expect(shouldRunAutoUpdateCheck({ autoCheckEnabled: false, lastCheckedAt: 0 })).toBe(false);
      const parsedManifest = parseZoteroUpdateManifest(
        {
          addons: {
            [PLUGIN_ID]: {
              updates: [
                {
                  version: "1.2.0",
                  update_link: "http://evil.example/malware.xpi",
                  update_hash: "sha512:abc",
                },
              ],
            },
          },
        },
        "1.0.0",
      );
      expect(parsedManifest.ok).toBe(true);
      if (parsedManifest.ok) {
        expect(parsedManifest.downloadUrl).toBeUndefined();
      }
    });
  });

  describe("NFR-8 & NFR-9: Fail-Closed Privacy Guardrail & Cache Cost Determinism", () => {
    it("fails closed on any ambiguous or missing metadata for cloud endpoints while allowing local endpoints", () => {
      const config = sanitizePrivacyGuardConfig({
        enabled: true,
        protectedTags: ["confidential"],
        protectedCollectionKeys: ["COL_PRIVATE"],
        blockCloudEmbeddings: true,
      });

      const failedHierarchy = evaluatePrivacyGuardrail({
        config,
        providerBaseUrl: "https://api.openai.com/v1",
        items: [{ itemKey: "ITEM_A", title: "Normal Paper", tags: [], collectionKeys: [] }],
        inspectionErrors: [
          { itemKey: "library:collections", reason: "Collection hierarchy read failed" },
        ],
      });
      expect(failedHierarchy.allowed).toBe(false);
      expect(failedHierarchy.reason).toBe("metadata_ambiguous");

      const localBypass = evaluatePrivacyGuardrail({
        config,
        providerBaseUrl: "http://localhost:11434/v1",
        items: [{ itemKey: "ITEM_A", title: "Secret Paper", metadataAmbiguous: true }],
      });
      expect(localBypass.allowed).toBe(true);
      expect(localBypass.isLocalEndpoint).toBe(true);

      // Verify deterministic cache-adjusted cost + savings contract
      const caps = resolveModelCapabilities("claude", "claude", "claude-sonnet-5-5");
      const cost = estimateUsageCostUsd(caps, 50_000, 1_000, {
        apiStyle: "claude",
        category: "claude",
        model: "claude-sonnet-5-5",
        cacheReadTokens: 40_000,
      });
      const savings = calculateCacheSavingsUsd(caps, 50_000, 1_000, {
        apiStyle: "claude",
        category: "claude",
        model: "claude-sonnet-5-5",
        cacheReadTokens: 40_000,
      });
      expect(cost).toBeDefined();
      expect(savings).toBeGreaterThan(0);
    });
  });
});
