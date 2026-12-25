import { afterEach, describe, expect, it } from "vitest";
import {
  buildDraftPatchFromMcpPreset,
  buildInboundMcpClientSnippets,
  EXTERNAL_MCP_PRESETS,
  getExternalMcpPresetById,
} from "../../src/core/mcpPresets";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import { evaluatePrivacyGuardrail } from "../../src/core/privacyGuard";
import {
  buildSecretFreeSettingsBackup,
  parseSettingsBackup,
} from "../../src/core/settingsBackup";
import { buildSettingsSearchCatalog } from "../../src/core/settingsSearch";
import {
  buildWebAiHandoffPrompt,
  buildWebAiTargetUrl,
  DEFAULT_WEB_AI_HANDOFF_CONFIG,
  normalizeCustomWebAiUrl,
  parseWebAiHandoffPref,
  sanitizeWebAiHandoffConfig,
} from "../../src/core/webAiHandoff";
import { mcpClientManager } from "../../src/host/mcpClientManager";

describe("Epic 22 — External MCP Presets, Inbound Client Snippets & Send to Web AI Handoff", () => {
  describe("FR-22.1: External MCP Quick-Connect Preset Gallery", () => {
    it("exposes all curated Zero-Config OAuth, Custom OAuth, and Local Stdio templates", () => {
      const ids = EXTERNAL_MCP_PRESETS.map((p) => p.id);
      expect(ids).toEqual([
        "notion",
        "linear",
        "figma",
        "sentry",
        "cloudflare",
        "atlassian",
        "ticktick",
        "github",
        "filesystem",
      ]);

      const notion = getExternalMcpPresetById("notion")!;
      const notionPatch = buildDraftPatchFromMcpPreset(notion);
      expect(notionPatch.transport).toBe("http");
      expect(notionPatch.url).toBe("https://mcp.notion.com/mcp");
      expect(notionPatch.authMode).toBe("oauth");
      expect(notionPatch.showOAuthAdvanced).toBe(false);

      const ticktick = getExternalMcpPresetById("ticktick")!;
      expect(ticktick.highlightRedirectUri).toBe(true);
      const ticktickPatch = buildDraftPatchFromMcpPreset(ticktick);
      expect(ticktickPatch.transport).toBe("http");
      expect(ticktickPatch.authMode).toBe("oauth");
      expect(ticktickPatch.oauthAuthorizationUrl).toBe("https://ticktick.com/oauth/authorize");
      expect(ticktickPatch.oauthTokenUrl).toBe("https://ticktick.com/oauth/token");
      expect(ticktickPatch.oauthScopes).toBe("tasks:read tasks:write");
      expect(ticktickPatch.showOAuthAdvanced).toBe(true);

      const fsPreset = getExternalMcpPresetById("filesystem")!;
      const fsPatch = buildDraftPatchFromMcpPreset(fsPreset);
      expect(fsPatch.transport).toBe("stdio");
      expect(fsPatch.command).toBe("npx");
      expect(fsPatch.argsText).toBe("-y @modelcontextprotocol/server-filesystem /path/to/your/vault");
    });
  });

  describe("FR-22.4: Subscription Desktop Client Setup Snippets for Inbound MCP", () => {
    it("generates valid copy-ready snippets for all major AI agent clients", () => {
      const endpoint = "http://127.0.0.1:23119/prism/mcp";
      const snippets = buildInboundMcpClientSnippets(endpoint);
      expect(snippets.map((s) => s.id)).toEqual([
        "claude-desktop",
        "claude-code",
        "cursor",
        "codex",
        "gemini-cli",
        "vscode",
        "windsurf",
        "cherry-cline",
      ]);

      for (const s of snippets) {
        expect(s.snippet).toContain(endpoint);
        expect(s.targetHint.length).toBeGreaterThan(0);
      }

      // JSON snippets parse cleanly with expected schema keys
      const claudeDesktop = JSON.parse(snippets[0]!.snippet) as {
        mcpServers: Record<string, { command: string; args: string[] }>;
      };
      expect(claudeDesktop.mcpServers["zotero-prism"]?.command).toBe("npx");
      expect(claudeDesktop.mcpServers["zotero-prism"]?.args).toEqual([
        "-y",
        "mcp-remote",
        endpoint,
        "--allow-http",
        "--transport",
        "http-only",
      ]);

      const cursor = JSON.parse(snippets[2]!.snippet) as {
        mcpServers: Record<string, { url: string }>;
      };
      expect(cursor.mcpServers["zotero-prism"]?.url).toBe(endpoint);

      const geminiCli = JSON.parse(snippets[4]!.snippet) as {
        mcpServers: Record<string, { httpUrl: string }>;
      };
      expect(geminiCli.mcpServers["zotero-prism"]?.httpUrl).toBe(endpoint);

      const vscode = JSON.parse(snippets[5]!.snippet) as {
        servers: Record<string, { type: string; url: string }>;
      };
      expect(vscode.servers["zotero-prism"]).toEqual({ type: "http", url: endpoint });

      const windsurf = JSON.parse(snippets[6]!.snippet) as {
        mcpServers: Record<string, { serverUrl: string }>;
      };
      expect(windsurf.mcpServers["zotero-prism"]?.serverUrl).toBe(endpoint);

      const cherryCline = JSON.parse(snippets[7]!.snippet) as {
        mcpServers: Record<string, { type: string; url: string }>;
      };
      expect(cherryCline.mcpServers["zotero-prism"]).toEqual({
        type: "streamableHttp",
        url: endpoint,
      });

      // CLI snippets include exact CLI commands
      expect(snippets[1]!.snippet).toContain("claude mcp add --transport http zotero-prism");
      expect(snippets[3]!.snippet).toContain("codex mcp add zotero-prism --url");
      expect(snippets[3]!.snippet).toContain("[mcp_servers.zotero-prism]");
    });
  });

  describe("FR-22.3: One-Click Send to Web AI Browser Handoff & Privacy Guardrail", () => {
    it("formats single-paper, selection, and multi-paper prompt bundles cleanly", () => {
      const single = buildWebAiHandoffPrompt({
        papers: [
          {
            title: "Attention Is All You Need",
            authors: ["Ashish Vaswani", "Noam Shazeer"],
            year: 2017,
            venue: "NeurIPS",
            doi: "10.48550/arXiv.1706.03762",
            abstractText: "We propose a new simple network architecture, the Transformer.",
          },
        ],
        selectedText: "Multi-head attention allows the model to jointly attend to information.",
        pageNumber: 4,
      });
      expect(single).toContain("Attention Is All You Need");
      expect(single).toContain("Ashish Vaswani, Noam Shazeer");
      expect(single).toContain("https://doi.org/10.48550/arXiv.1706.03762");
      expect(single).toContain("Selected Passage (Page 4)");
      expect(single).toContain("> Multi-head attention");

      const multi = buildWebAiHandoffPrompt({
        papers: [
          { title: "Paper A", year: 2023 },
          { title: "Paper B", year: 2024 },
        ],
        userPrompt: "Compare experimental datasets.",
      });
      expect(multi).toContain("2 papers from Zotero");
      expect(multi).toContain("1. **Paper A**");
      expect(multi).toContain("2. **Paper B**");
      expect(multi).toContain("Compare experimental datasets.");
    });

    it("builds safe URLs for ChatGPT, Claude, Gemini, and Custom Web AI targets while rejecting unsafe schemes", () => {
      const prompt = "Explain Theorem 1 in simple terms.";

      const chatgpt = buildWebAiTargetUrl("chatgpt", prompt)!;
      expect(chatgpt.url.startsWith("https://chatgpt.com/?q=")).toBe(true);
      expect(chatgpt.queryPrefilled).toBe(true);
      expect(chatgpt.truncatedForUrl).toBe(false);

      const claude = buildWebAiTargetUrl("claude", prompt)!;
      expect(claude.url.startsWith("https://claude.ai/new?q=")).toBe(true);
      expect(claude.queryPrefilled).toBe(true);

      const gemini = buildWebAiTargetUrl("gemini", prompt)!;
      expect(gemini.url).toBe("https://gemini.google.com/app");
      expect(gemini.queryPrefilled).toBe(false);
      expect(gemini.clipboardRecommended).toBe(true);

      const customTpl = buildWebAiTargetUrl(
        "custom",
        prompt,
        "https://perplexity.ai/?q={prompt}",
      )!;
      expect(customTpl.url).toBe(
        `https://perplexity.ai/?q=${encodeURIComponent(prompt)}`,
      );
      expect(customTpl.queryPrefilled).toBe(true);

      // Clamps overly long prompts safely for browser URL limits
      const longPrompt = "A".repeat(4_000);
      const longChatGpt = buildWebAiTargetUrl("chatgpt", longPrompt)!;
      expect(longChatGpt.truncatedForUrl).toBe(true);
      expect(longChatGpt.clipboardRecommended).toBe(true);
      expect(longChatGpt.url.length).toBeLessThan(6_500);

      // Rejects javascript: and file:// schemes
      expect(normalizeCustomWebAiUrl("javascript:alert(1)")).toBe("");
      expect(normalizeCustomWebAiUrl("file:///etc/passwd")).toBe("");
      expect(buildWebAiTargetUrl("custom", prompt, "javascript:alert(1)")).toBeNull();
    });

    it("enforces fail-closed Privacy Guardrail on protected items for cloud Web AI targets while permitting localhost", () => {
      const protectedItems = [
        {
          itemKey: "CONF01",
          title: "Unpublished Patent Manuscript",
          tags: ["Confidential"],
          collectionKeys: ["COL_SECRET"],
        },
      ];
      const guardCfg = {
        enabled: true,
        protectedTags: ["Confidential"],
        protectedCollectionKeys: [],
        blockCloudEmbeddings: true,
      };

      const chatGptTarget = buildWebAiTargetUrl("chatgpt", "Analyze paper")!;
      const blockedDecision = evaluatePrivacyGuardrail({
        config: guardCfg,
        providerBaseUrl: chatGptTarget.url,
        items: protectedItems,
        allCollections: [],
      });
      expect(blockedDecision.allowed).toBe(false);
      expect(blockedDecision.matches).toHaveLength(1);

      const localTarget = buildWebAiTargetUrl("custom", "Analyze paper", "http://127.0.0.1:3000/")!;
      const localDecision = evaluatePrivacyGuardrail({
        config: guardCfg,
        providerBaseUrl: localTarget.url,
        items: protectedItems,
        allCollections: [],
      });
      expect(localDecision.allowed).toBe(true);
    });

    it("sanitizes Web AI preferences, preserves them in Secret-Free Settings Backups, and indexes them in Settings Search", () => {
      expect(parseWebAiHandoffPref(undefined)).toEqual(DEFAULT_WEB_AI_HANDOFF_CONFIG);
      const sanitized = sanitizeWebAiHandoffConfig({
        enabled: true,
        revealPdfInFinder: false,
        customName: "  Perplexity  ",
        customUrl: "https://perplexity.ai/?q={prompt}",
      });
      expect(sanitized).toEqual({
        enabled: true,
        revealPdfInFinder: false,
        customName: "Perplexity",
        customUrl: "https://perplexity.ai/?q={prompt}",
      });

      const backup = buildSecretFreeSettingsBackup({
        version: "1.7.0",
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
          uiLocale: "auto",
        },
        researchPersona: DEFAULT_RESEARCH_PERSONA,
        starterPrompts: [],
        inboundMcpMode: "read-only",
        externalMcpServers: [],
        allSkills: [],
        webAiHandoff: sanitized,
      });

      const parsed = parseSettingsBackup(JSON.stringify(backup));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.backup.secretFreeGuarantee).toBe(true);
        expect(parsed.backup.ecosystem.webAiHandoff).toEqual(sanitized);
      }

      const searchItems = buildSettingsSearchCatalog({
        locale: "en-US",
        providers: [],
        skills: [],
        externalMcpServers: [],
      });
      expect(searchItems.some((item) => item.id === "mcp-web-ai")).toBe(true);
      const inboundItem = searchItems.find((item) => item.id === "mcp-inbound");
      expect(inboundItem?.keywords).toContain("gemini cli");
      expect(inboundItem?.keywords).toContain("openai codex");
    });
  });

  describe("FR-22.2: In-Chat OAuth Reconnect Metadata", () => {
    const origZotero = (globalThis as { Zotero?: unknown }).Zotero;

    afterEach(() => {
      if (origZotero === undefined) {
        delete (globalThis as { Zotero?: unknown }).Zotero;
      } else {
        (globalThis as { Zotero?: unknown }).Zotero = origZotero;
      }
      mcpClientManager.destroy();
    });

    it("emits structured oauthReconnect metadata when an OAuth MCP tool call has no valid token", async () => {
      const prefs = new Map<string, string>();
      (globalThis as { Zotero?: unknown }).Zotero = {
        Prefs: {
          get: (k: string) => prefs.get(k),
          set: (k: string, v: string) => {
            prefs.set(k, v);
          },
        },
      };

      await mcpClientManager.saveServer({
        server: {
          id: "notion-oauth-test",
          name: "Notion Workspace",
          transport: "http",
          enabled: true,
          safetyPolicy: "auto-read",
          url: "https://mcp.notion.com/mcp",
          authMode: "oauth",
        },
      });

      const res = await mcpClientManager.executeToolDirect("notion-oauth-test", "search", {
        query: "transformers",
      });
      expect(res.isError).toBe(true);
      expect(res.oauthReconnect).toBeDefined();
      expect(res.oauthReconnect?.serverId).toBe("notion-oauth-test");
      expect(res.oauthReconnect?.serverName).toBe("Notion Workspace");
    });
  });
});
