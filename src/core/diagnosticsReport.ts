/**
 * Pure TypeScript Live Configuration & Diagnostics Report Generator (Epic 50: FR-50.4).
 *
 * Produces a 100% secret-redacted Markdown snapshot of Prism's active configuration, provider
 * capabilities, task routing, cache health, Note Editor / Better Notes bridge status, Semantic
 * Index health, MCP statuses, and Privacy Guardrail rule counts (zero API keys, zero proxy
 * credentials, zero private collection/tag names, zero paper titles).
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import { isLocalEndpointUrl, resolveEffectiveContextTokens } from "./providers/catalog";
import { parseTaskRouteValue } from "./providers/routing";
import { redactSecrets } from "./redact";
import type {
  DiagnosticsReportSnapshot,
  ExternalMcpServerSummary,
  InboundMcpMode,
  PrivacyGuardConfig,
  ProviderCategory,
  ProviderProfileSummary,
  ReasoningEffort,
  ResearchPersonaConfig,
  SemanticIndexStatus,
  StorageMode,
  TaskRole,
  TaskRoutingConfig,
  UiLocalePreference,
} from "./types";

export interface DiagnosticsReportInput {
  generatedAt?: string;
  prismVersion: string;
  zoteroVersion: string;
  platform: string;
  uiLocale: UiLocalePreference | string;
  resolvedUiLocale: string;
  zoteroLocale: string;
  storageMode: StorageMode;
  providers: readonly ProviderProfileSummary[];
  activeProviderId: string | null;
  effortByProvider: Readonly<Record<string, ReasoningEffort>>;
  taskRouting: TaskRoutingConfig;
  autoTaskRouting: boolean;
  autoCompactEnabled: boolean;
  autoCompactThresholdPct: number;
  enablePromptCaching: boolean;
  enableProviderNativeTools: boolean;
  excludeReferencesFromRag: boolean;
  researchPersona?: ResearchPersonaConfig;
  fileCacheStats: {
    persistedEntries: number;
    sessionHits: number;
    sessionUploads: number;
  };
  betterNotesStatus: {
    installed: boolean;
    version?: string;
    activeNoteEditorOpen: boolean;
  };
  semanticIndexStatus?: SemanticIndexStatus | null;
  inboundMcp: {
    mode: InboundMcpMode;
    running: boolean;
    endpointPath?: string;
  };
  externalMcpServers: readonly ExternalMcpServerSummary[];
  privacyGuard: PrivacyGuardConfig;
}

const OFFICIAL_PROVIDER_HOSTS = new Set([
  "api.openai.com",
  "api.anthropic.com",
  "generativelanguage.googleapis.com",
]);

/**
 * Classifies a provider endpoint URL without leaking path tokens, query params, or userinfo.
 */
export function summarizeEndpointForDiagnostics(
  baseUrl: string,
  category: ProviderCategory,
): string {
  const trimmed = (baseUrl ?? "").trim();
  if (!trimmed) return "Default";
  if (isLocalEndpointUrl(trimmed)) {
    try {
      const u = new URL(trimmed);
      return `Local (${u.hostname}${u.port ? `:${u.port}` : ""})`;
    } catch {
      return "Local";
    }
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    if (OFFICIAL_PROVIDER_HOSTS.has(host)) {
      return `Official (${host})`;
    }
    if (category === "other") {
      return `Custom (${u.protocol}//${host})`;
    }
    return `Custom proxy (${u.protocol}//${host})`;
  } catch {
    return "Custom (invalid URL)";
  }
}

function formatTokensCompact(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "unknown";
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(2)}M`;
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`;
  }
  return String(Math.round(tokens));
}

function formatSamplingSummary(p: ProviderProfileSummary): string {
  const parts: string[] = [];
  if (typeof p.temperature === "number") parts.push(`temp=${p.temperature}`);
  if (typeof p.topP === "number") parts.push(`top_p=${p.topP}`);
  if (typeof p.maxOutputTokens === "number") parts.push(`max_out=${p.maxOutputTokens}`);
  return parts.length > 0 ? parts.join(", ") : "default";
}

function formatTaskRouteSlot(
  role: TaskRole,
  taskRouting: TaskRoutingConfig,
  providers: readonly ProviderProfileSummary[],
  activeProviderId: string | null,
): string {
  const raw = taskRouting[role];
  if (!raw) {
    const fallback = providers.find((p) => p.id === activeProviderId) ?? providers[0];
    return fallback ? `Active chat default (${fallback.model})` : "Unset";
  }
  const parsed = parseTaskRouteValue(raw);
  const profile = parsed?.profileId
    ? providers.find((p) => p.id === parsed.profileId)
    : undefined;
  if (!profile) return "Unresolved route";
  const modelId = parsed?.model || profile.model;
  return `${profile.name} · \`${modelId}\` (${profile.category})`;
}

/**
 * Builds a complete, secret-redacted Markdown diagnostics snapshot (`FR-50.4`).
 */
export function buildDiagnosticsMarkdownReport(
  input: DiagnosticsReportInput,
): DiagnosticsReportSnapshot {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const responseLang =
    input.researchPersona?.responseLanguage === "custom"
      ? "custom"
      : (input.researchPersona?.responseLanguage ?? "auto");
  const translationLang =
    input.researchPersona?.translationLanguage === "custom"
      ? "custom"
      : (input.researchPersona?.translationLanguage ?? "auto");

  const lines: string[] = [
    "# Prism Diagnostics Report",
    "",
    `_Generated: ${generatedAt} · Secret-redacted (zero API keys, credentials, private tags/collections, or paper titles)_`,
    "",
    "## Environment",
    `- **Prism Version:** \`${input.prismVersion || "unknown"}\``,
    `- **Zotero Version:** \`${input.zoteroVersion || "unknown"}\``,
    `- **Platform:** ${input.platform || "unknown"}`,
    `- **UI Locale:** \`${input.resolvedUiLocale || "en-US"}\` (preference: \`${input.uiLocale || "auto"}\`, Zotero: \`${input.zoteroLocale || "unknown"}\`)`,
    `- **Response / Translation Language:** \`${responseLang}\` / \`${translationLang}\``,
    `- **Chat Storage Mode:** \`${input.storageMode}\``,
    "",
    `## Configured Providers (${input.providers.length})`,
  ];

  if (input.providers.length === 0) {
    lines.push("- _No providers configured._");
  } else {
    for (const p of input.providers) {
      const isActive = p.id === input.activeProviderId;
      const effectiveCtx = resolveEffectiveContextTokens(
        p.maxContextTokens,
        p.capabilities.contextWindow,
      );
      const selectedEffort =
        input.effortByProvider[p.id] ?? p.capabilities.defaultReasoningEffort ?? "off";
      const effortList =
        p.capabilities.reasoningEfforts.length > 0
          ? p.capabilities.reasoningEfforts.join("/")
          : "none";
      const nativeTools =
        p.capabilities.nativeServerTools && p.capabilities.nativeServerTools.length > 0
          ? p.capabilities.nativeServerTools.join(", ")
          : "none";
      const endpointLabel = summarizeEndpointForDiagnostics(p.baseUrl, p.category);
      const capsFlags = [
        `vision=${p.capabilities.supportsVision ? "yes" : "no"}`,
        `native_pdf=${p.capabilities.supportsNativePdf ? p.capabilities.pdfUploadStrategy || "yes" : "no"}`,
        `tools=${p.capabilities.supportsTools ? "yes" : "no"}`,
        `native_tools=[${nativeTools}]`,
      ].join(", ");
      const keyStatus =
        p.apiKeyRequired === false
          ? "not required"
          : p.hasApiKey
            ? "configured"
            : "missing";

      lines.push(
        `- ${isActive ? "**[Active]** " : ""}**${p.name}** — category=\`${p.category}\`, wire=\`${p.apiStyle}\`, endpoint=${endpointLabel}, model=\`${p.model}\`, key=${keyStatus}`,
      );
      lines.push(
        `  - Context: \`${formatTokensCompact(effectiveCtx)}\` (model cap \`${formatTokensCompact(p.capabilities.contextWindow)}\`), Reasoning: \`${selectedEffort}\` (supported: ${effortList}), Sampling: \`${formatSamplingSummary(p)}\``,
      );
      lines.push(`  - Capabilities: ${capsFlags}`);
    }
  }

  lines.push(
    "",
    "## Task Routing, Context & Caches",
    `- **Auto Task Routing:** ${input.autoTaskRouting ? "Enabled" : "Disabled"}`,
    `- **Routing Slots:**`,
    `  - \`chat\`: ${formatTaskRouteSlot("chat", input.taskRouting, input.providers, input.activeProviderId)}`,
    `  - \`fast\`: ${formatTaskRouteSlot("fast", input.taskRouting, input.providers, input.activeProviderId)}`,
    `  - \`vision\`: ${formatTaskRouteSlot("vision", input.taskRouting, input.providers, input.activeProviderId)}`,
    `  - \`image_generation\`: ${formatTaskRouteSlot("image_generation", input.taskRouting, input.providers, input.activeProviderId)}`,
    `  - \`embedding\`: ${formatTaskRouteSlot("embedding", input.taskRouting, input.providers, input.activeProviderId)}`,
    `- **Auto-Compact:** ${input.autoCompactEnabled ? `Enabled (threshold ${input.autoCompactThresholdPct}%)` : "Disabled"}`,
    `- **Prompt Caching:** ${input.enablePromptCaching ? "Enabled" : "Disabled"}`,
    `- **Provider Native Server Tools:** ${input.enableProviderNativeTools ? "Enabled" : "Disabled"}`,
    `- **Exclude References Section from Auto Text RAG:** ${input.excludeReferencesFromRag ? "Enabled" : "Disabled"}`,
    `- **Persistent Provider File Cache:** ${input.fileCacheStats.persistedEntries} cached file(s), ${input.fileCacheStats.sessionHits} session reuse hit(s), ${input.fileCacheStats.sessionUploads} session upload(s)`,
    "",
    "## Note Editor & Better Notes Bridge",
    `- **Better Notes Plugin:** ${
      input.betterNotesStatus.installed
        ? `Detected${input.betterNotesStatus.version ? ` (v${input.betterNotesStatus.version})` : ""}`
        : "Not detected"
    }`,
    `- **Active Zotero Note Editor:** ${input.betterNotesStatus.activeNoteEditorOpen ? "Open" : "None active"}`,
    "",
    "## Semantic Index & MCP Ecosystem",
  );

  const sem = input.semanticIndexStatus;
  if (sem) {
    lines.push(
      `- **Semantic Index:** state=\`${sem.state}\` · model=\`${sem.embeddingModel || "none"}\` · provider=${sem.embeddingProviderName || "none"} · dims=${sem.dimensions} · tier1=${sem.tier1ItemCount} · tier2=${sem.tier2ItemCount} · chunks=${sem.totalChunks} · auto_tier2=${sem.autoIndexTier2OnOpen ? "on" : "off"}`,
    );
  } else {
    lines.push("- **Semantic Index:** Unavailable / not initialized");
  }

  lines.push(
    `- **Inbound Zotero MCP Server:** mode=\`${input.inboundMcp.mode}\`, status=${input.inboundMcp.running ? "running" : "stopped"}`,
  );

  const enabledMcp = input.externalMcpServers.filter((s) => s.enabled);
  if (input.externalMcpServers.length === 0) {
    lines.push("- **External MCP Servers:** 0 configured");
  } else {
    lines.push(
      `- **External MCP Servers:** ${input.externalMcpServers.length} configured (${enabledMcp.length} enabled)`,
    );
    for (const s of input.externalMcpServers) {
      lines.push(
        `  - **${s.name}** — transport=\`${s.transport}\`, enabled=${s.enabled ? "yes" : "no"}, health=\`${s.health}\`, tools=${s.tools.length}`,
      );
    }
  }

  const protectedTagCount = input.privacyGuard.protectedTags.length;
  const protectedCollectionCount = input.privacyGuard.protectedCollectionKeys.length;
  lines.push(
    "",
    "## Privacy Guardrails (Counts Only)",
    `- **Local-Only Privacy Guard:** ${input.privacyGuard.enabled ? "Enabled" : "Disabled"}`,
    `- **Protected Tag Rules:** ${protectedTagCount}`,
    `- **Protected Collection Rules:** ${protectedCollectionCount}`,
    `- **Block Cloud Embeddings for Protected Items:** ${input.privacyGuard.blockCloudEmbeddings ? "Enabled" : "Disabled"}`,
  );

  // Defense-in-depth redaction sweep across the final Markdown
  const redactedMarkdown = redactSecrets(lines.join("\n"));

  return {
    generatedAt,
    markdown: redactedMarkdown,
    summary: {
      prismVersion: input.prismVersion || "unknown",
      zoteroVersion: input.zoteroVersion || "unknown",
      platform: input.platform || "unknown",
      providerCount: input.providers.length,
      fileCacheEntries: input.fileCacheStats.persistedEntries,
      fileCacheHits: input.fileCacheStats.sessionHits,
      semanticChunks: sem?.totalChunks ?? 0,
      betterNotesInstalled: input.betterNotesStatus.installed,
      activeNoteEditorOpen: input.betterNotesStatus.activeNoteEditorOpen,
      privacyEnabled: input.privacyGuard.enabled,
      privacyProtectedRulesCount: protectedTagCount + protectedCollectionCount,
      externalMcpEnabledCount: enabledMcp.length,
    },
  };
}
