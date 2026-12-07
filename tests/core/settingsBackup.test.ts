import { describe, expect, it } from "vitest";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import {
  buildSecretFreeSettingsBackup,
  buildSettingsBackupImportPreview,
  mergeImportedProviders,
  parseSettingsBackup,
  stripSecretEnv,
  stripSecretHeaders,
} from "../../src/core/settingsBackup";
import {
  getDefaultPaperStarters,
  MAX_STARTER_PROMPTS,
  parseStarterPromptsPref,
  resolveEffectivePaperStarters,
  sanitizeStarterPrompts,
} from "../../src/core/starterPrompts";
import type { ProviderProfile } from "../../src/core/types";

describe("Secret-Free Settings Backup & Restore (FR-13.3, NFR-6 & NFR-9)", () => {
  it("strictly strips API keys, bearer tokens, auth headers, and secret env vars on export", () => {
    const backup = buildSecretFreeSettingsBackup({
      version: "1.0.0",
      providers: [
        {
          id: "prov-claude",
          name: "Claude",
          category: "claude",
          apiStyle: "claude",
          baseUrl: "https://api.anthropic.com",
          model: "claude-sonnet-5-5",
          apiKeyRequired: true,
          addedModels: ["claude-haiku-4-5", "claude-opus-4-6"],
          hiddenModels: ["claude-3-5-sonnet"],
          customHeaders: {
            Authorization: "Bearer sk-ant-super-secret-1234567890",
            "x-api-key": "sk-ant-another-secret-9999999",
            "X-Custom-Org": "academic-lab",
            "X-Sneaky": "sk-live-secretvalue123456",
          },
        },
      ],
      activeProviderId: "prov-claude",
      taskRouting: { chat: "prov-claude" },
      effortByProvider: { "prov-claude": "high" },
      preferences: {
        storageMode: "attachment",
        fontSize: 14,
        uiFontSize: 13,
        toggleShortcut: "Accel+J",
        maxToolSteps: 8,
        showCostEstimates: true,
        autoCompactEnabled: true,
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        uiLocale: "zh-CN",
      },
      researchPersona: {
        ...DEFAULT_RESEARCH_PERSONA,
        globalInstructions: "Focus on theoretical proofs.",
        responseLanguage: "zh-CN",
      },
      starterPrompts: [
        { id: "s1", title: "Prove lemma", prompt: "Verify the proof of Lemma 1." },
      ],
      agentApprovalPolicy: {
        read_library: "ask",
        web_lookup: "auto",
        import_paper: "ask",
        create_annotations: "auto",
        manage_tags: "auto",
        assign_collections: "auto",
        update_metadata: "ask",
        create_note: "auto",
        edit_note: "ask",
      },
      inboundMcpMode: "read-only",
      externalMcpServers: [
        {
          id: "mcp-1",
          name: "ArXiv Helper",
          transport: "stdio",
          enabled: true,
          safetyPolicy: "auto-read",
          command: "npx",
          args: ["-y", "arxiv-mcp"],
          customHeaders: {
            Authorization: "Bearer secret-mcp-token-xyz",
            "X-Client": "prism",
          },
          env: {
            OPENAI_API_KEY: "sk-1234567890abcdef",
            AUTH_TOKEN: "ghp_secret1234567890",
            ARXIV_CACHE_DIR: "/tmp/arxiv",
          },
        },
        {
          id: "mcp-2",
          name: "Auto Write Helper",
          transport: "http",
          enabled: true,
          safetyPolicy: "auto-write",
          url: "https://mcp.example.org/rpc",
        },
      ],
      allSkills: [],
      now: new Date("2026-11-25T00:00:00Z"),
    });

    const json = JSON.stringify(backup);
    expect(json).not.toContain("sk-ant-super-secret");
    expect(json).not.toContain("sk-ant-another-secret");
    expect(json).not.toContain("sk-live-secretvalue");
    expect(json).not.toContain("secret-mcp-token-xyz");
    expect(json).not.toContain("sk-1234567890abcdef");
    expect(json).not.toContain("ghp_secret1234567890");

    // Non-secret metadata is preserved accurately
    expect(backup.providers[0]!.customHeaders).toEqual({ "X-Custom-Org": "academic-lab" });
    expect(backup.ecosystem.externalMcpServers[0]!.customHeaders).toEqual({ "X-Client": "prism" });
    expect(backup.ecosystem.externalMcpServers[0]!.env).toEqual({ ARXIV_CACHE_DIR: "/tmp/arxiv" });
    expect(backup.preferences.uiLocale).toBe("zh-CN");
    expect(backup.starterPrompts).toHaveLength(1);

    // Round-trip parse succeeds
    const reparsed = parseSettingsBackup(json);
    expect(reparsed.ok).toBe(true);
    if (reparsed.ok) {
      expect(reparsed.backup.providers[0]!.model).toBe("claude-sonnet-5-5");
      expect(reparsed.backup.providers[0]!.addedModels).toEqual([
        "claude-haiku-4-5",
        "claude-opus-4-6",
      ]);
      expect(reparsed.backup.providers[0]!.hiddenModels).toEqual(["claude-3-5-sonnet"]);
      expect(reparsed.backup.researchPersona.globalInstructions).toBe("Focus on theoretical proofs.");
      expect(reparsed.backup.agentApprovalPolicy).toEqual({
        read_library: "ask",
        web_lookup: "auto",
        import_paper: "ask",
        create_annotations: "auto",
        manage_tags: "auto",
        assign_collections: "auto",
        update_metadata: "ask",
        create_note: "auto",
        edit_note: "ask",
      });
      expect(reparsed.backup.ecosystem.externalMcpServers[1]!.safetyPolicy).toBe("auto-write");
    }
  });

  it("produces accurate import previews and performs conflict-safe provider merging", () => {
    const existing: ProviderProfile[] = [
      {
        id: "prov-1",
        name: "OpenAI",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-sol",
        apiKeyRequired: true,
      },
    ];
    const imported: ProviderProfile[] = [
      {
        id: "prov-1",
        name: "OpenAI Updated",
        category: "openai",
        apiStyle: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-6.2-astra",
        apiKeyRequired: true,
      },
      {
        id: "prov-2",
        name: "Local Ollama",
        category: "other",
        apiStyle: "openai",
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "qwen3:14b",
        apiKeyRequired: false,
      },
      {
        id: "prov-3",
        name: "Claude",
        category: "claude",
        apiStyle: "claude",
        baseUrl: "https://api.anthropic.com",
        model: "claude-sonnet-5-5",
        apiKeyRequired: true,
      },
    ];

    const backup = buildSecretFreeSettingsBackup({
      version: "1.0.0",
      providers: imported,
      activeProviderId: "prov-3",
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
        uiLocale: "auto",
      },
      researchPersona: DEFAULT_RESEARCH_PERSONA,
      starterPrompts: [],
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    const preview = buildSettingsBackupImportPreview(backup, {
      existingProviderIds: ["prov-1"],
      existingProviderIdsWithKeys: ["prov-1"],
      existingSkillIds: [],
      existingMcpServerIds: [],
    });

    expect(preview.providersToUpdate).toBe(1);
    expect(preview.providersToAdd).toBe(2);
    // Only prov-3 needs a new local API key (prov-1 already has one, prov-2 is keyless Ollama)
    expect(preview.providersNeedingKeys).toBe(1);

    const merged = mergeImportedProviders(existing, imported);
    expect(merged.updatedIds).toEqual(["prov-1"]);
    expect(merged.addedIds).toEqual(["prov-2", "prov-3"]);
    expect(merged.merged.find((p) => p.id === "prov-1")?.model).toBe("gpt-6.2-astra");

    expect(parseSettingsBackup("not json").ok).toBe(false);
    expect(parseSettingsBackup('{"plugin":"other"}').ok).toBe(false);
    expect(stripSecretHeaders({ "X-API-Key": "secret", Accept: "application/json" })).toEqual({
      Accept: "application/json",
    });
    expect(stripSecretEnv({ MY_SECRET_TOKEN: "abc", NODE_ENV: "production" })).toEqual({
      NODE_ENV: "production",
    });
  });

  it("sanitizes customizable starter prompts and provides locale-aware defaults", () => {
    const many = Array.from({ length: MAX_STARTER_PROMPTS + 5 }, (_, i) => ({
      id: "dup",
      title: `  Starter ${i + 1}  `,
      prompt: `Prompt ${i + 1}`,
    }));
    const cleaned = sanitizeStarterPrompts(many);
    expect(cleaned.length).toBe(MAX_STARTER_PROMPTS);
    expect(new Set(cleaned.map((s) => s.id)).size).toBe(MAX_STARTER_PROMPTS);

    expect(parseStarterPromptsPref("{invalid")).toEqual([]);
    expect(resolveEffectivePaperStarters([], "en-US")).toEqual(getDefaultPaperStarters("en-US"));
    expect(resolveEffectivePaperStarters([], "zh-CN")[0]!.title).toContain("总结");
  });

  it("preserves and clamps autoCompactThresholdPct across backup export/import and defaults legacy backups to 82", () => {
    const exported = buildSecretFreeSettingsBackup({
      version: "2.1.1",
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
        autoCompactThresholdPct: 35,
        enableProviderNativeTools: true,
        enablePromptCaching: true,
        uiLocale: "auto",
      },
      researchPersona: DEFAULT_RESEARCH_PERSONA,
      starterPrompts: [],
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    expect(exported.preferences.autoCompactThresholdPct).toBe(35);

    const parsed = parseSettingsBackup(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.preferences.autoCompactThresholdPct).toBe(35);
    }

    // Legacy backup omitting autoCompactThresholdPct defaults safely to 82
    const legacyObj = JSON.parse(JSON.stringify(exported)) as Record<string, unknown>;
    delete (legacyObj.preferences as Record<string, unknown>).autoCompactThresholdPct;
    const legacyParsed = parseSettingsBackup(JSON.stringify(legacyObj));
    expect(legacyParsed.ok).toBe(true);
    if (legacyParsed.ok) {
      expect(legacyParsed.backup.preferences.autoCompactThresholdPct).toBe(82);
    }

    // Out-of-range values clamp cleanly to [10, 95]
    (legacyObj.preferences as Record<string, unknown>).autoCompactThresholdPct = 4;
    const lowParsed = parseSettingsBackup(JSON.stringify(legacyObj));
    expect(lowParsed.ok).toBe(true);
    if (lowParsed.ok) {
      expect(lowParsed.backup.preferences.autoCompactThresholdPct).toBe(10);
    }
  });
});
