import { describe, expect, it } from "vitest";
import {
  buildDiagnosticsMarkdownReport,
  summarizeEndpointForDiagnostics,
} from "../../src/core/diagnosticsReport";
import { resolveModelCapabilities } from "../../src/core/providers/catalog";
import type { ProviderProfileSummary } from "../../src/core/types";

describe("Epic 50 FR-50.4 — Live Configuration & Diagnostics Report", () => {
  it("redacts custom proxy paths/query params and classifies official/local endpoints safely", () => {
    expect(summarizeEndpointForDiagnostics("https://api.openai.com/v1", "openai")).toBe(
      "Official (api.openai.com)",
    );
    expect(summarizeEndpointForDiagnostics("http://127.0.0.1:11434/v1", "other")).toBe(
      "Local (127.0.0.1:11434)",
    );
    expect(
      summarizeEndpointForDiagnostics(
        "https://user:supersecret@gateway.example.com/secret-tenant/v1?api_key=sk-1234567890",
        "other",
      ),
    ).toBe("Custom (https://gateway.example.com)");
  });

  it("builds a complete Markdown diagnostics report with zero secrets or private names", () => {
    const claudeProfile: ProviderProfileSummary = {
      id: "prov-claude",
      name: "Claude Primary",
      category: "claude",
      apiStyle: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-4-6",
      hasApiKey: true,
      temperature: 0.2,
      maxOutputTokens: 16000,
      capabilities: resolveModelCapabilities(
        "claude",
        "claude",
        "claude-sonnet-4-6",
        undefined,
        "https://api.anthropic.com/v1",
      ),
    };

    const proxyProfile: ProviderProfileSummary = {
      id: "prov-proxy",
      name: "Custom Proxy sk-ant-api03-SECRETLEAK1234567890",
      category: "other",
      apiStyle: "openai",
      baseUrl: "https://relay.lab.edu/private/token=sk-proj-abc1234567890123456",
      model: "deepseek-chat",
      hasApiKey: true,
      capabilities: resolveModelCapabilities(
        "other",
        "openai",
        "deepseek-chat",
        undefined,
        "https://relay.lab.edu/private",
      ),
    };

    const report = buildDiagnosticsMarkdownReport({
      generatedAt: "2026-12-12T06:00:00.000Z",
      prismVersion: "2.2.1",
      zoteroVersion: "7.0.15",
      platform: "macOS",
      uiLocale: "auto",
      resolvedUiLocale: "en-US",
      zoteroLocale: "en-US",
      storageMode: "attachment",
      providers: [claudeProfile, proxyProfile],
      activeProviderId: "prov-claude",
      effortByProvider: { "prov-claude": "high" },
      taskRouting: { fast: "prov-proxy::deepseek-chat" },
      autoTaskRouting: true,
      autoCompactEnabled: true,
      autoCompactThresholdPct: 82,
      enablePromptCaching: true,
      enableProviderNativeTools: true,
      excludeReferencesFromRag: true,
      fileCacheStats: {
        persistedEntries: 12,
        sessionHits: 7,
        sessionUploads: 2,
      },
      betterNotesStatus: {
        installed: true,
        version: "2.3.1",
        activeNoteEditorOpen: true,
      },
      semanticIndexStatus: {
        state: "ready",
        embeddingModel: "text-embedding-3-small",
        embeddingProviderName: "OpenAI",
        dimensions: 1536,
        tier1ItemCount: 42,
        tier2ItemCount: 15,
        totalChunks: 380,
        autoIndexTier2OnOpen: true,
        activePaperTitle: "Secret Unpublished Paper Title",
      },
      inboundMcp: {
        mode: "read-only",
        running: true,
        endpointPath: "/prism/mcp",
      },
      externalMcpServers: [
        {
          id: "mcp-1",
          name: "Academic Search",
          transport: "http",
          enabled: true,
          safetyPolicy: "auto-read",
          health: "connected",
          tools: [
            {
              name: "search",
              qualifiedName: "mcp_academic_search",
              description: "Search",
              inputSchema: {},
            },
          ],
          hasAuthToken: true,
        },
      ],
      privacyGuard: {
        enabled: true,
        protectedTags: ["NDA-Secret-Project", "Unpublished-Manuscript"],
        protectedCollectionKeys: ["COL_TOP_SECRET_1"],
        blockCloudEmbeddings: true,
      },
    });

    expect(report.summary.providerCount).toBe(2);
    expect(report.summary.fileCacheEntries).toBe(12);
    expect(report.summary.fileCacheHits).toBe(7);
    expect(report.summary.betterNotesInstalled).toBe(true);
    expect(report.summary.privacyProtectedRulesCount).toBe(3);

    expect(report.markdown).toContain("# Prism Diagnostics Report");
    expect(report.markdown).toContain("Prism Version:** `2.2.1`");
    expect(report.markdown).toContain("Zotero Version:** `7.0.15`");
    expect(report.markdown).toContain("temp=0.2, max_out=16000");
    expect(report.markdown).toContain("12 cached file(s), 7 session reuse hit(s)");
    expect(report.markdown).toContain("Better Notes Plugin:** Detected (v2.3.1)");
    expect(report.markdown).toContain("Active Zotero Note Editor:** Open");
    expect(report.markdown).toContain("Exclude References Section from Auto Text RAG:** Enabled");
    expect(report.markdown).toContain("Protected Tag Rules:** 2");
    expect(report.markdown).toContain("Protected Collection Rules:** 1");

    // Zero secrets, zero proxy path tokens, zero paper titles, zero private tag/collection names!
    expect(report.markdown).not.toContain("SECRETLEAK");
    expect(report.markdown).not.toContain("sk-proj-");
    expect(report.markdown).not.toContain("NDA-Secret-Project");
    expect(report.markdown).not.toContain("Unpublished-Manuscript");
    expect(report.markdown).not.toContain("COL_TOP_SECRET_1");
    expect(report.markdown).not.toContain("Secret Unpublished Paper Title");
  });
});
