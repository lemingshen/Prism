import { describe, expect, it } from "vitest";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import {
  DEFAULT_PRIVACY_GUARD_CONFIG,
  evaluatePrivacyGuardrail,
  expandProtectedCollectionKeys,
  isLocalEndpointUrl,
  isPrivacyGuardActive,
  parsePrivacyGuardPref,
  sanitizePrivacyGuardConfig,
} from "../../src/core/privacyGuard";
import { buildSecretFreeSettingsBackup, parseSettingsBackup } from "../../src/core/settingsBackup";

describe("Tag- & Collection-Based Local-Only Privacy Guardrail (FR-14.2, NFR-8 & NFR-9)", () => {
  it("accurately classifies local loopback/LAN endpoints vs remote cloud APIs", () => {
    // Allowed local endpoints
    expect(isLocalEndpointUrl("http://127.0.0.1:11434/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://localhost:1234/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://[::1]:8000/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://0.0.0.0:11434/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://lab-gpu.local:8080/v1")).toBe(true);
    expect(isLocalEndpointUrl("http://ollama.localhost:11434/v1")).toBe(true);

    // Remote cloud endpoints (must NOT be classified as local)
    expect(isLocalEndpointUrl("https://api.openai.com/v1")).toBe(false);
    expect(isLocalEndpointUrl("https://api.anthropic.com")).toBe(false);
    expect(isLocalEndpointUrl("https://generativelanguage.googleapis.com")).toBe(false);
    expect(isLocalEndpointUrl("https://openrouter.ai/api/v1")).toBe(false);
    expect(isLocalEndpointUrl("https://localhost.attacker.example/v1")).toBe(false);

    // Malformed / non-http URLs fail closed (false)
    expect(isLocalEndpointUrl("")).toBe(false);
    expect(isLocalEndpointUrl("not-a-url")).toBe(false);
    expect(isLocalEndpointUrl("file:///etc/passwd")).toBe(false);
  });

  it("sanitizes privacy guardrail config and expands nested subcollections safely", () => {
    const clean = sanitizePrivacyGuardConfig({
      enabled: true,
      protectedTags: [" #Confidential ", "confidential", "unpublished", "  "],
      protectedCollectionKeys: ["COL_ROOT", "COL_ROOT", " "],
      blockCloudEmbeddings: true,
    });
    expect(clean.enabled).toBe(true);
    expect(clean.protectedTags).toEqual(["Confidential", "unpublished"]);
    expect(clean.protectedCollectionKeys).toEqual(["COL_ROOT"]);
    expect(isPrivacyGuardActive(clean)).toBe(true);

    expect(parsePrivacyGuardPref("{broken json")).toEqual(DEFAULT_PRIVACY_GUARD_CONFIG);
    expect(isPrivacyGuardActive(DEFAULT_PRIVACY_GUARD_CONFIG)).toBe(false);

    const expanded = expandProtectedCollectionKeys(["COL_ROOT"], [
      { key: "COL_ROOT", parentKey: null },
      { key: "COL_CHILD", parentKey: "COL_ROOT" },
      { key: "COL_GRANDCHILD", parentKey: "COL_CHILD" },
      { key: "COL_OTHER", parentKey: null },
    ]);
    expect(expanded.has("COL_ROOT")).toBe(true);
    expect(expanded.has("COL_CHILD")).toBe(true);
    expect(expanded.has("COL_GRANDCHILD")).toBe(true);
    expect(expanded.has("COL_OTHER")).toBe(false);
  });

  it("blocks cloud transmission for items matching protected tags or nested protected collections, while allowing local endpoints", () => {
    const config = sanitizePrivacyGuardConfig({
      enabled: true,
      protectedTags: ["confidential", "unpublished"],
      protectedCollectionKeys: ["COL_SECRET"],
      blockCloudEmbeddings: true,
    });
    const allCollections = [
      { key: "COL_SECRET", name: "Secret Grant", parentKey: null },
      { key: "COL_SECRET_SUB", name: "Draft Figures", parentKey: "COL_SECRET" },
      { key: "COL_PUBLIC", name: "Published Papers", parentKey: null },
    ];

    // 1. Tag match blocks cloud provider
    const tagBlock = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "https://api.anthropic.com",
      items: [
        {
          itemKey: "ITEM1",
          title: "Unpublished Clinical Trial",
          tags: ["Oncology", "CONFIDENTIAL"],
          collectionKeys: ["COL_PUBLIC"],
        },
      ],
      allCollections,
    });
    expect(tagBlock.allowed).toBe(false);
    expect(tagBlock.reason).toBe("protected_item");
    expect(tagBlock.matches[0]!.matchedTags).toEqual(["confidential"]);

    // 2. Nested subcollection match blocks cloud provider
    const colBlock = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "https://api.openai.com/v1",
      items: [
        {
          itemKey: "ITEM2",
          title: "Draft Manuscript",
          tags: ["draft"],
          collectionKeys: ["COL_SECRET_SUB"],
        },
      ],
      allCollections,
    });
    expect(colBlock.allowed).toBe(false);
    expect(colBlock.reason).toBe("protected_item");
    expect(colBlock.matches[0]!.matchedCollectionKeys).toEqual(["COL_SECRET_SUB"]);

    // 3. Same protected paper is ALLOWED when sent to local Ollama endpoint
    const localAllow = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "http://127.0.0.1:11434/v1",
      items: [
        {
          itemKey: "ITEM1",
          title: "Unpublished Clinical Trial",
          tags: ["CONFIDENTIAL"],
          collectionKeys: ["COL_SECRET_SUB"],
        },
      ],
      allCollections,
    });
    expect(localAllow.allowed).toBe(true);
    expect(localAllow.isLocalEndpoint).toBe(true);

    // 4. Unprotected paper is ALLOWED on cloud provider
    const publicAllow = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "https://api.anthropic.com",
      items: [
        {
          itemKey: "ITEM3",
          title: "Public arXiv Paper",
          tags: ["transformers"],
          collectionKeys: ["COL_PUBLIC"],
        },
      ],
      allCollections,
    });
    expect(publicAllow.allowed).toBe(true);
  });

  it("enforces fail-closed blocking when metadata inspection fails or is ambiguous (NFR-8)", () => {
    const config = sanitizePrivacyGuardConfig({
      enabled: true,
      protectedTags: ["confidential"],
      protectedCollectionKeys: [],
      blockCloudEmbeddings: true,
    });

    // Ambiguous item metadata -> fail closed on cloud
    const ambiguousDecision = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "https://api.openai.com/v1",
      items: [
        {
          itemKey: "ITEM_UNKNOWN",
          title: "Mystery Paper",
          metadataAmbiguous: true,
          metadataError: "SQLite busy while reading tags",
        },
      ],
    });
    expect(ambiguousDecision.allowed).toBe(false);
    expect(ambiguousDecision.reason).toBe("metadata_ambiguous");
    expect(ambiguousDecision.matches[0]!.ambiguous).toBe(true);

    // Lookup error -> fail closed on cloud
    const lookupErrorDecision = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: "https://generativelanguage.googleapis.com",
      inspectionErrors: [{ itemKey: "MISSING_KEY", reason: "Item could not be loaded" }],
    });
    expect(lookupErrorDecision.allowed).toBe(false);
    expect(lookupErrorDecision.reason).toBe("metadata_ambiguous");

    // Disabled guardrail does not block
    const disabledDecision = evaluatePrivacyGuardrail({
      config: { ...config, enabled: false },
      providerBaseUrl: "https://api.openai.com/v1",
      inspectionErrors: [{ itemKey: "MISSING_KEY", reason: "Item could not be loaded" }],
    });
    expect(disabledDecision.allowed).toBe(true);
  });

  it("round-trips privacyGuard and monthlySpendAlertUsd inside secret-free settings backups", () => {
    const backup = buildSecretFreeSettingsBackup({
      version: "1.0.0",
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
        monthlySpendAlertUsd: 25,
      },
      researchPersona: DEFAULT_RESEARCH_PERSONA,
      starterPrompts: [],
      privacyGuard: {
        enabled: true,
        protectedTags: ["confidential", "private"],
        protectedCollectionKeys: ["COL_X"],
        blockCloudEmbeddings: true,
      },
      inboundMcpMode: "disabled",
      externalMcpServers: [],
      allSkills: [],
    });

    const parsed = parseSettingsBackup(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.backup.preferences.monthlySpendAlertUsd).toBe(25);
      expect(parsed.backup.privacyGuard).toEqual({
        enabled: true,
        protectedTags: ["confidential", "private"],
        protectedCollectionKeys: ["COL_X"],
        blockCloudEmbeddings: true,
      });
    }
  });
});
