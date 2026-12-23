import { FEEDBACK_RECIPIENT_EMAIL } from "./feedback";
import {
  createTranslator,
  getLocalizedTaskRoleMeta,
  type ResolvedUiLocale,
} from "./i18n";
import type {
  ExternalMcpServerSummary,
  PrismSkill,
  ProviderProfileSummary,
} from "./types";

export type SettingsSearchTabId =
  | "providers"
  | "routing"
  | "index"
  | "mcp"
  | "skills"
  | "usage"
  | "general"
  | "feedback";

export type SettingsSearchKind = "setting" | "provider" | "skill" | "mcp";

export interface SettingsSearchEntry {
  id: string;
  tab: SettingsSearchTabId;
  anchorId: string;
  kind: SettingsSearchKind;
  title: string;
  description: string;
  tabLabel: string;
  badge?: string;
  keywords: string[];
}

export interface SettingsSearchResult {
  entry: SettingsSearchEntry;
  score: number;
}

export interface SettingsSearchGroup {
  tab: SettingsSearchTabId;
  tabLabel: string;
  results: SettingsSearchResult[];
}

export interface BuildSettingsSearchCatalogInput {
  locale: ResolvedUiLocale;
  providers?: ProviderProfileSummary[];
  externalMcpServers?: ExternalMcpServerSummary[];
  skills?: PrismSkill[];
}

export const SETTINGS_SEARCH_TAB_ORDER: readonly SettingsSearchTabId[] = [
  "general",
  "providers",
  "routing",
  "index",
  "mcp",
  "skills",
  "usage",
  "feedback",
];

const TAB_ORDER_RANK: Record<SettingsSearchTabId, number> = {
  general: 0,
  providers: 1,
  routing: 2,
  index: 3,
  mcp: 4,
  skills: 5,
  usage: 6,
  feedback: 7,
};

/**
 * Builds a complete, locale-aware search catalog covering every static setting
 * across all 8 Settings tabs plus live configured providers, external MCP
 * servers, and research skills.
 */
export function buildSettingsSearchCatalog({
  locale,
  providers = [],
  externalMcpServers = [],
  skills = [],
}: BuildSettingsSearchCatalogInput): SettingsSearchEntry[] {
  const tr = createTranslator(locale);

  const tabLabels: Record<SettingsSearchTabId, string> = {
    providers: tr("settings.nav.providers"),
    routing: tr("settings.nav.routing"),
    index: tr("settings.nav.index"),
    mcp: tr("settings.nav.mcp"),
    skills: tr("settings.nav.skills"),
    usage: tr("settings.nav.usage"),
    general: tr("settings.nav.general"),
    feedback: tr("settings.nav.feedback"),
  };

  const chatRole = getLocalizedTaskRoleMeta("chat", locale);
  const fastRole = getLocalizedTaskRoleMeta("fast", locale);
  const visionRole = getLocalizedTaskRoleMeta("vision", locale);
  const imageGenRole = getLocalizedTaskRoleMeta("image_generation", locale);
  const embedRole = getLocalizedTaskRoleMeta("embedding", locale);

  const entries: SettingsSearchEntry[] = [
    // ── API Providers ────────────────────────────────────────────────────────
    {
      id: "providers-add",
      tab: "providers",
      anchorId: "providers-add",
      kind: "setting",
      title: tr("providers.addSection"),
      description: tr("settings.nav.providersSub"),
      tabLabel: tabLabels.providers,
      keywords: [
        "api",
        "key",
        "api key",
        "provider",
        "openai",
        "gpt",
        "claude",
        "anthropic",
        "google",
        "gemini",
        "deepseek",
        "openrouter",
        "ollama",
        "lm studio",
        "vllm",
        "local",
        "byok",
        "endpoint",
        "base url",
        "proxy",
        "model",
      ],
    },
    {
      id: "providers-sampling",
      tab: "providers",
      anchorId: "providers-saved",
      kind: "setting",
      title: tr("providers.samplingTemperature"),
      description: tr("providers.samplingHint"),
      tabLabel: tabLabels.providers,
      keywords: [
        "temperature",
        "top_p",
        "top-p",
        "sampling",
        "max output tokens",
        "max_tokens",
        "precise",
        "creative",
        "balanced",
        "deterministic",
      ],
    },
    {
      id: "providers-saved",
      tab: "providers",
      anchorId: "providers-saved",
      kind: "setting",
      title: tr("providers.configuredProfiles", { count: providers.length }),
      description: tr("providers.emptyDesc"),
      tabLabel: tabLabels.providers,
      keywords: [
        "providers",
        "profiles",
        "configured",
        "active model",
        "fetch models",
        "test connection",
        "api key",
        "delete provider",
        "edit provider",
        "pinned models",
        "favorite models",
        "quick switch",
        "star model",
      ],
    },

    // ── Model Routing ────────────────────────────────────────────────────────
    {
      id: "routing-roles",
      tab: "routing",
      anchorId: "routing-roles",
      kind: "setting",
      title: tr("providers.routingSection"),
      description: tr("settings.nav.routingSub"),
      tabLabel: tabLabels.routing,
      keywords: [
        "routing",
        "model routing",
        "task routing",
        "assign model",
        "roles",
        "default model",
      ],
    },
    {
      id: "routing-auto",
      tab: "routing",
      anchorId: "routing-auto",
      kind: "setting",
      title: tr("providers.routingAutoTitle"),
      description: tr("providers.routingAutoDesc"),
      tabLabel: tabLabels.routing,
      keywords: [
        "auto",
        "automatic",
        "smart routing",
        "model selection",
        "context",
        "vision",
        "fast",
        "image generation",
        "routing",
      ],
    },
    {
      id: "routing-chat",
      tab: "routing",
      anchorId: "routing-chat",
      kind: "setting",
      title: chatRole.label,
      description: chatRole.description,
      tabLabel: tabLabels.routing,
      keywords: ["chat", "reasoning", "primary", "qa", "synthesis", "routing", "agent"],
    },
    {
      id: "routing-fast",
      tab: "routing",
      anchorId: "routing-fast",
      kind: "setting",
      title: fastRole.label,
      description: fastRole.description,
      tabLabel: tabLabels.routing,
      keywords: ["fast", "cheap", "compaction", "summary", "tagging", "bulk", "routing"],
    },
    {
      id: "routing-vision",
      tab: "routing",
      anchorId: "routing-vision",
      kind: "setting",
      title: visionRole.label,
      description: visionRole.description,
      tabLabel: tabLabels.routing,
      keywords: [
        "vision",
        "multimodal",
        "figure",
        "figures",
        "table",
        "equation",
        "screenshot",
        "image",
        "crop",
        "ocr",
        "routing",
      ],
    },
    {
      id: "routing-image_generation",
      tab: "routing",
      anchorId: "routing-image_generation",
      kind: "setting",
      title: imageGenRole.label,
      description: imageGenRole.description,
      tabLabel: tabLabels.routing,
      keywords: [
        "image generation",
        "generate image",
        "diagram",
        "figure",
        "illustration",
        "gpt-image",
        "imagen",
        "nano banana",
        "dall-e",
        "draw",
        "routing",
      ],
    },
    {
      id: "routing-embedding",
      tab: "routing",
      anchorId: "routing-embedding",
      kind: "setting",
      title: embedRole.label,
      description: embedRole.description,
      tabLabel: tabLabels.routing,
      keywords: [
        "embedding",
        "embeddings",
        "vector",
        "semantic search",
        "nomic-embed-text",
        "bge-m3",
        "ollama",
        "routing",
      ],
    },

    // ── Semantic Index ───────────────────────────────────────────────────────
    {
      id: "index-overview",
      tab: "index",
      anchorId: "index-overview",
      kind: "setting",
      title: tr("index.overviewSection"),
      description: tr("index.localOnlyHint"),
      tabLabel: tabLabels.index,
      keywords: [
        "semantic index",
        "vector",
        "rag",
        "hybrid search",
        "embeddings",
        "chunks",
        "dimensions",
        "library search",
      ],
    },
    {
      id: "index-tier1",
      tab: "index",
      anchorId: "index-tier1",
      kind: "setting",
      title: tr("index.tier1Section"),
      description: tr("index.tier1Hint"),
      tabLabel: tabLabels.index,
      keywords: [
        "tier 1",
        "tier1",
        "build index",
        "rebuild",
        "titles",
        "abstracts",
        "annotations",
        "notes",
        "semantic",
      ],
    },
    {
      id: "index-tier2",
      tab: "index",
      anchorId: "index-tier2",
      kind: "setting",
      title: tr("index.tier2Section"),
      description: tr("index.tier2Hint"),
      tabLabel: tabLabels.index,
      keywords: [
        "tier 2",
        "tier2",
        "full text",
        "pdf",
        "auto index",
        "auto-index",
        "background",
        "collection index",
        "passage",
      ],
    },
    {
      id: "index-maintenance",
      tab: "index",
      anchorId: "index-maintenance",
      kind: "setting",
      title: tr("index.clearIndexBtn"),
      description: tr("index.maintenanceSection"),
      tabLabel: tabLabels.index,
      keywords: ["clear index", "reset index", "delete vector", "maintenance", "storage"],
    },

    // ── MCP & Web Search ─────────────────────────────────────────────────────
    {
      id: "mcp-inbound",
      tab: "mcp",
      anchorId: "mcp-inbound",
      kind: "setting",
      title: tr("mcp.inboundSection"),
      description: tr("mcp.loopbackDesc"),
      tabLabel: tabLabels.mcp,
      keywords: [
        "mcp",
        "local mcp",
        "inbound",
        "server",
        "loopback",
        "127.0.0.1",
        "claude code",
        "claude desktop",
        "cursor",
        "codex",
        "openai codex",
        "gemini cli",
        "cherry studio",
        "read-only",
        "additive",
        "approval",
        "expose zotero",
      ],
    },
    {
      id: "mcp-external",
      tab: "mcp",
      anchorId: "mcp-external",
      kind: "setting",
      title: tr("mcp.externalSection", { count: externalMcpServers.length }),
      description: tr("mcp.emptyDesc"),
      tabLabel: tabLabels.mcp,
      keywords: [
        "mcp",
        "external mcp",
        "outbound",
        "stdio",
        "sse",
        "http",
        "tools",
        "subprocess",
        "safety policy",
        "bearer token",
        "oauth",
        "oauth 2.1",
        "browser sign in",
        "pkce",
        "redirect uri",
        "quick templates",
        "presets",
        "notion",
        "ticktick",
        "linear",
        "figma",
        "sentry",
        "cloudflare",
        "atlassian",
        "github",
        "obsidian",
        "filesystem",
        "add server",
      ],
    },
    {
      id: "mcp-web-ai",
      tab: "mcp",
      anchorId: "mcp-web-ai",
      kind: "setting",
      title: tr("webAi.settingsSection"),
      description: tr("webAi.settingsDesc"),
      tabLabel: tabLabels.mcp,
      keywords: [
        "web ai",
        "open in web ai",
        "send to web ai",
        "handoff",
        "chatgpt",
        "claude",
        "gemini",
        "browser",
        "subscription",
        "pdf finder",
        "reveal pdf",
      ],
    },
    {
      id: "mcp-web",
      tab: "mcp",
      anchorId: "mcp-web",
      kind: "setting",
      title: tr("mcp.webSection"),
      description: tr("mcp.webIntro"),
      tabLabel: tabLabels.mcp,
      keywords: [
        "web search",
        "url fetch",
        "internet",
        "online",
        "duckduckgo",
        "wikipedia",
        "openalex",
        "arxiv",
        "crossref",
        "semantic scholar",
        "pubmed",
        "searxng",
        "tavily",
        "brave",
        "serper",
        "google",
        "academic search",
        "doi",
      ],
    },
    {
      id: "mcp-field-pulse",
      tab: "mcp",
      anchorId: "mcp-field-pulse",
      kind: "setting",
      title: tr("fieldPulse.settingsSection"),
      description: tr("fieldPulse.settingsDesc"),
      tabLabel: tabLabels.mcp,
      keywords: [
        "field pulse",
        "weekly pulse",
        "radar",
        "digest",
        "new papers",
        "personalized",
        "recommendations",
        "watched collections",
        "arxiv",
        "openalex",
        "semantic scholar",
        "pubmed",
        "auto check",
        "每周前沿",
        "论文雷达",
      ],
    },
    {
      id: "mcp-code-bridge",
      tab: "mcp",
      anchorId: "mcp-code-bridge",
      kind: "setting",
      title: tr("codeBridge.settingsTitle"),
      description: tr("codeBridge.settingsDesc"),
      tabLabel: tabLabels.mcp,
      keywords: [
        "code bridge",
        "github",
        "gitlab",
        "hugging face",
        "huggingface",
        "codeberg",
        "bitbucket",
        "pat",
        "personal access token",
        "repository",
        "code repo",
        "hyperparameter",
        "official code",
        "代码仓库",
        "代码映射",
      ],
    },
    {
      id: "mcp-bilingual-reader",
      tab: "mcp",
      anchorId: "mcp-bilingual-reader",
      kind: "setting",
      title: tr("bilingual.settingsSection"),
      description: tr("bilingual.settingsDesc"),
      tabLabel: tabLabels.mcp,
      badge: "/bilingual-read",
      keywords: [
        "bilingual",
        "bilingual read",
        "/bilingual-read",
        "translation api",
        "google translate",
        "bing",
        "bing translator",
        "microsoft translator",
        "azure translator",
        "deepl",
        "mymemory",
        "libretranslate",
        "pdf translation",
        "selection translate",
        "popup translation",
        "auto translate selection",
        "translation for zotero",
        "parallel reading",
        "side by side",
        "katex",
        "双语",
        "双语阅读",
        "划词翻译",
        "翻譯彈窗",
        "对照翻译",
        "谷歌翻译",
        "必应翻译",
        "翻訳",
        "選択翻訳",
        "번역",
        "드래그 번역",
      ],
    },

    // ── Skills ───────────────────────────────────────────────────────────────
    {
      id: "skills-library",
      tab: "skills",
      anchorId: "skills-library",
      kind: "setting",
      title: tr("skills.sectionTitle", { count: skills.length }),
      description: tr("settings.nav.skillsSub"),
      tabLabel: tabLabels.skills,
      keywords: [
        "skills",
        "slash",
        "commands",
        "skill.md",
        "import skill",
        "export skill",
        "backup skills",
        "restore skills",
        "workflow",
        "custom skill",
        "prompt template",
        "template variables",
        "auto-trigger",
        "regex",
        "isolated",
      ],
    },
    {
      id: "skills-ribbon",
      tab: "skills",
      anchorId: "skills-ribbon",
      kind: "setting",
      title: tr("skills.ribbonCardTitle"),
      description: tr("skills.ribbonCardDesc"),
      tabLabel: tabLabels.skills,
      keywords: [
        "quick skill ribbon",
        "skill ribbon",
        "pinned skills",
        "ribbon layout",
        "single row",
        "wrapped",
        "color",
        "快捷技能栏",
        "固定技能",
        "自動觸發",
        "クイックスキルバー",
        "빠른 스킬 리본",
      ],
    },

    // ── Spend & Privacy ──────────────────────────────────────────────────────
    {
      id: "usage-spend",
      tab: "usage",
      anchorId: "usage-spend",
      kind: "setting",
      title: tr("spend.sectionTitle"),
      description: tr("spend.ledgerPrivacyHint"),
      tabLabel: tabLabels.usage,
      keywords: [
        "spend",
        "usage",
        "cost",
        "tokens",
        "billing",
        "cache savings",
        "dashboard",
        "stats",
        "reset usage",
        "money",
        "usd",
      ],
    },
    {
      id: "usage-alert",
      tab: "usage",
      anchorId: "usage-alert",
      kind: "setting",
      title: tr("spend.alertSection"),
      description: tr("spend.alertDesc"),
      tabLabel: tabLabels.usage,
      keywords: [
        "alert",
        "budget",
        "limit",
        "cap",
        "threshold",
        "monthly",
        "spend warning",
        "usd",
      ],
    },
    {
      id: "usage-privacy",
      tab: "usage",
      anchorId: "usage-privacy",
      kind: "setting",
      title: tr("privacy.sectionTitle"),
      description: tr("privacy.enableDesc"),
      tabLabel: tabLabels.usage,
      keywords: [
        "privacy",
        "guardrail",
        "local only",
        "local-only",
        "block cloud",
        "confidential",
        "nda",
        "sensitive",
        "security",
        "offline",
      ],
    },
    {
      id: "usage-privacy-tags",
      tab: "usage",
      anchorId: "usage-privacy-tags",
      kind: "setting",
      title: tr("privacy.tagsLabel"),
      description: tr("privacy.enableDesc"),
      tabLabel: tabLabels.usage,
      keywords: [
        "protected tags",
        "tags",
        "confidential",
        "private",
        "unpublished",
        "embargo",
        "nda",
        "privacy",
      ],
    },
    {
      id: "usage-privacy-collections",
      tab: "usage",
      anchorId: "usage-privacy-collections",
      kind: "setting",
      title: tr("privacy.collectionsLabel"),
      description: tr("privacy.collectionsHint"),
      tabLabel: tabLabels.usage,
      keywords: ["protected collections", "collections", "folder", "subcollections", "privacy"],
    },
    {
      id: "usage-privacy-embed",
      tab: "usage",
      anchorId: "usage-privacy-embed",
      kind: "setting",
      title: tr("privacy.blockEmbedTitle"),
      description: tr("privacy.blockEmbedDesc"),
      tabLabel: tabLabels.usage,
      keywords: [
        "cloud embeddings",
        "block embeddings",
        "privacy",
        "semantic index",
        "protected",
      ],
    },
    {
      id: "usage-privacy-local",
      tab: "usage",
      anchorId: "usage-privacy-local",
      kind: "setting",
      title: tr("privacy.localProvidersLabel"),
      description: tr("privacy.noLocalProviders"),
      tabLabel: tabLabels.usage,
      keywords: ["local provider", "ollama", "lm studio", "vllm", "localhost", "privacy"],
    },

    // ── General & Persona ────────────────────────────────────────────────────
    {
      id: "general-ui-lang",
      tab: "general",
      anchorId: "general-ui-lang",
      kind: "setting",
      title: tr("settings.uiLangSection"),
      description: tr("settings.uiLangHint"),
      tabLabel: tabLabels.general,
      keywords: [
        "interface language",
        "ui language",
        "locale",
        "display language",
        "english",
        "chinese",
        "japanese",
        "korean",
        "中文",
        "日本語",
        "한국어",
      ],
    },
    {
      id: "general-response-lang",
      tab: "general",
      anchorId: "general-response-lang",
      kind: "setting",
      title: tr("persona.preferredLang"),
      description: tr("persona.langHint"),
      tabLabel: tabLabels.general,
      keywords: [
        "response language",
        "reply language",
        "chat language",
        "output language",
        "custom language",
        "language",
      ],
    },
    {
      id: "general-translation-lang",
      tab: "general",
      anchorId: "general-translation-lang",
      kind: "setting",
      title: tr("persona.translationLang"),
      description: tr("persona.translationLangHint"),
      tabLabel: tabLabels.general,
      badge: "/translate",
      keywords: [
        "translation",
        "translate",
        "/translate",
        "target language",
        "translation language",
        "right-click translate",
        "language",
      ],
    },
    {
      id: "general-persona-global",
      tab: "general",
      anchorId: "general-persona-global",
      kind: "setting",
      title: tr("persona.globalLabel"),
      description: tr("persona.enableDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "persona",
        "research persona",
        "system prompt",
        "custom instructions",
        "style",
        "tone",
        "global instructions",
      ],
    },
    {
      id: "general-persona-collections",
      tab: "general",
      anchorId: "general-persona-collections",
      kind: "setting",
      title: tr("persona.perColLabel"),
      description: tr("persona.perColHint"),
      tabLabel: tabLabels.general,
      keywords: [
        "collection instructions",
        "per-collection",
        "persona",
        "folder rules",
        "collection persona",
      ],
    },
    {
      id: "general-starters",
      tab: "general",
      anchorId: "general-starters",
      kind: "setting",
      title: tr("settings.startersSection"),
      description: tr("settings.startersHint"),
      tabLabel: tabLabels.general,
      keywords: [
        "starter prompts",
        "quick prompts",
        "suggestions",
        "empty state",
        "new chat",
        "pin skill",
      ],
    },
    {
      id: "general-library-actions",
      tab: "general",
      anchorId: "general-library-actions",
      kind: "setting",
      title: tr("settings.libraryActionsSection"),
      description: tr("settings.libraryActionsHint"),
      tabLabel: tabLabels.general,
      keywords: [
        "library actions",
        "right click",
        "right-click",
        "context menu",
        "prism actions",
        "custom action",
        "summarize",
        "auto-tag",
        "sort into collections",
        "fix metadata",
        "literature review",
        "research table",
        "右键",
        "快捷操作",
      ],
    },
    {
      id: "general-tag-taxonomy",
      tab: "general",
      anchorId: "general-tag-taxonomy",
      kind: "setting",
      title: tr("tagTaxonomy.sectionTitle"),
      description: tr("tagTaxonomy.sectionSubtitle"),
      tabLabel: tabLabels.general,
      keywords: [
        "tag",
        "tags",
        "taxonomy",
        "controlled vocabulary",
        "controlled auto-tag",
        "controlled-tag",
        "facet",
        "facets",
        "namespace",
        "synonym",
        "synonyms",
        "alias",
        "aliases",
        "strict mode",
        "harvest",
        "tag hygiene",
        "consolidate",
        "merge tags",
        "duplicate tags",
        "orphan tags",
        "yaml",
        "json",
        "markdown",
        "标签",
        "词表",
        "分类体系",
        "同义词",
        "タグ",
        "태그",
      ],
    },
    {
      id: "general-backup",
      tab: "general",
      anchorId: "general-backup",
      kind: "setting",
      title: tr("settings.backupSection"),
      description: tr("settings.backupDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "backup",
        "restore",
        "export",
        "import",
        "json",
        "migrate",
        "transfer settings",
        "secret-free",
      ],
    },
    {
      id: "general-chat-font",
      tab: "general",
      anchorId: "general-chat-font",
      kind: "setting",
      title: tr("settings.chatFontSize"),
      description: tr("settings.typographySection"),
      tabLabel: tabLabels.general,
      keywords: [
        "chat font",
        "font size",
        "typography",
        "text size",
        "zoom",
        "reading size",
        "px",
      ],
    },
    {
      id: "general-ui-font",
      tab: "general",
      anchorId: "general-ui-font",
      kind: "setting",
      title: tr("settings.uiFontSize"),
      description: tr("settings.uiFontSizeHint"),
      tabLabel: tabLabels.general,
      keywords: [
        "ui font",
        "plugin font",
        "font size",
        "scale",
        "zoom",
        "typography",
        "interface size",
        "bigger",
        "smaller",
      ],
    },
    {
      id: "general-shortcut",
      tab: "general",
      anchorId: "general-shortcut",
      kind: "setting",
      title: tr("settings.shortcutSection"),
      description: tr("settings.toggleSidebarLabel"),
      tabLabel: tabLabels.general,
      keywords: [
        "shortcut",
        "keyboard",
        "hotkey",
        "keybinding",
        "toggle sidebar",
        "cmd",
        "ctrl",
        "shift",
        "record shortcut",
      ],
    },
    {
      id: "general-send-mode",
      tab: "general",
      anchorId: "general-send-mode",
      kind: "setting",
      title: tr("settings.sendWhileStreamingTitle"),
      description: tr("settings.sendWhileStreamingDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "queue",
        "queued",
        "send now",
        "interrupt",
        "streaming",
        "follow-up",
        "message queue",
        "composer",
        "排队",
        "立即发送",
      ],
    },
    {
      id: "general-tool-steps",
      tab: "general",
      anchorId: "general-tool-steps",
      kind: "setting",
      title: tr("settings.maxToolSteps"),
      description: tr("settings.guardrailsSection"),
      tabLabel: tabLabels.general,
      keywords: ["max tool steps", "agent steps", "tool loop", "guardrails", "limit", "iterations"],
    },
    {
      id: "general-cost-toggle",
      tab: "general",
      anchorId: "general-cost-toggle",
      kind: "setting",
      title: tr("settings.showCostTitle"),
      description: tr("settings.showCostDesc"),
      tabLabel: tabLabels.general,
      keywords: ["show cost", "token readout", "cost estimate", "price", "usage", "tokens"],
    },
    {
      id: "general-item-pane-brief",
      tab: "general",
      anchorId: "general-item-pane-brief",
      kind: "setting",
      title: tr("settings.itemPaneBriefTitle"),
      description: tr("settings.itemPaneBriefDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "prism brief",
        "item pane",
        "info pane",
        "summary card",
        "auto brief",
        "速览",
        "摘要",
        "ブリーフ",
        "브리프",
      ],
    },
    {
      id: "general-auto-compact",
      tab: "general",
      anchorId: "general-auto-compact",
      kind: "setting",
      title: tr("settings.autoCompactTitle"),
      description: tr("settings.autoCompactDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "auto compact",
        "auto-compact",
        "compaction",
        "threshold",
        "price hint",
        "cost estimate",
        "token budget",
        "context window",
        "summarize",
        "long conversation",
        "自动压缩",
        "阈值",
        "价格",
        "自動壓縮",
        "閾值",
        "價格",
        "自動圧縮",
        "しきい値",
        "コスト",
        "자동 압축",
        "임계값",
        "비용",
      ],
    },
    {
      id: "general-native-tools",
      tab: "general",
      anchorId: "general-native-tools",
      kind: "setting",
      title: tr("settings.nativeToolsTitle"),
      description: tr("settings.nativeToolsDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "native tools",
        "built-in tools",
        "server tools",
        "web search",
        "web fetch",
        "code execution",
        "image generation",
      ],
    },
    {
      id: "general-prompt-caching",
      tab: "general",
      anchorId: "general-prompt-caching",
      kind: "setting",
      title: tr("settings.promptCachingTitle"),
      description: tr("settings.promptCachingDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "prompt caching",
        "cache",
        "caching",
        "save cost",
        "claude cache",
        "proxy",
        "pdf cache",
      ],
    },
    {
      id: "general-exclude-references-rag",
      tab: "general",
      anchorId: "general-exclude-references-rag",
      kind: "setting",
      title: tr("settings.excludeReferencesRagTitle"),
      description: tr("settings.excludeReferencesRagDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "references",
        "bibliography",
        "works cited",
        "rag",
        "exclude references",
        "filter references",
        "chunking",
        "citations",
        "noise",
        "参考文献",
      ],
    },
    {
      id: "general-agent-approval",
      tab: "general",
      anchorId: "general-agent-approval",
      kind: "setting",
      title: tr("settings.agentApprovalSection"),
      description: tr("settings.agentApprovalDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "approval",
        "read",
        "write",
        "read permission",
        "write permission",
        "read library",
        "web search",
        "auto",
        "auto-approve",
        "auto execute",
        "automatic",
        "permission",
        "permissions",
        "confirm",
        "import paper",
        "annotate",
        "highlight",
        "tag",
        "assign tag",
        "collection",
        "assign collection",
        "metadata",
        "update metadata",
        "create note",
        "edit note",
        "guardrail",
      ],
    },
    {
      id: "general-sync",
      tab: "general",
      anchorId: "general-sync",
      kind: "setting",
      title: tr("settings.syncSection"),
      description: tr("settings.syncAttachmentDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "sync",
        "chat history",
        "storage mode",
        "webdav",
        "child attachment",
        "child note",
        "group library",
        "zotero sync",
      ],
    },
    {
      id: "general-updates",
      tab: "general",
      anchorId: "general-updates",
      kind: "setting",
      title: tr("updates.sectionTitle"),
      description: tr("updates.autoCheckDesc"),
      tabLabel: tabLabels.general,
      keywords: [
        "about",
        "updates",
        "version",
        "check for updates",
        "auto update",
        "release notes",
        "github",
        "xpi",
      ],
    },

    // ── Feedback ─────────────────────────────────────────────────────────────
    {
      id: "feedback-form",
      tab: "feedback",
      anchorId: "feedback-form",
      kind: "setting",
      title: tr("feedback.sectionTitle"),
      description: tr("settings.nav.feedbackSub"),
      tabLabel: tabLabels.feedback,
      keywords: [
        "feedback",
        "bug",
        "bug report",
        "feature request",
        "issue",
        "email",
        "contact",
        "developer",
        "support",
        "github issues",
        "diagnostics",
      ],
    },
    {
      id: "feedback-diagnostics-report",
      tab: "feedback",
      anchorId: "feedback-diagnostics-report",
      kind: "setting",
      title: tr("diagnostics.sectionTitle"),
      description: tr("diagnostics.cardDesc"),
      tabLabel: tabLabels.feedback,
      keywords: [
        "diagnostics",
        "report",
        "/report",
        "config report",
        "status",
        "troubleshoot",
        "debug",
        "copy report",
        "cache hits",
        "better notes",
      ],
    },
    {
      id: "auto-error-reporting",
      tab: "feedback",
      anchorId: "auto-error-reporting",
      kind: "setting",
      title: tr("feedback.autoErrorTitle"),
      description: tr("feedback.autoErrorDesc", { email: FEEDBACK_RECIPIENT_EMAIL }),
      tabLabel: tabLabels.feedback,
      keywords: [
        "error",
        "error reporting",
        "auto error",
        "crash",
        "crash report",
        "bug",
        "diagnostics",
        "google script",
        "privacy",
        "telemetry",
        "错误报告",
        "自动上报",
        "錯誤回報",
        "エラー報告",
        "오류 보고",
      ],
    },
  ];

  // ── Dynamic Configured API Providers ───────────────────────────────────────
  for (const p of providers) {
    entries.push({
      id: `provider-${p.id}`,
      tab: "providers",
      anchorId: `provider-${p.id}`,
      kind: "provider",
      title: p.name,
      description: p.baseUrl ? `${p.model} · ${p.baseUrl}` : p.model,
      tabLabel: tabLabels.providers,
      badge: p.model,
      keywords: [
        p.name,
        p.model,
        p.category,
        p.apiStyle,
        p.baseUrl ?? "",
        p.apiKeyRequired === false ? "local" : "api key",
        "provider",
      ].filter(Boolean),
    });
  }

  // ── Dynamic External MCP Servers ───────────────────────────────────────────
  for (const srv of externalMcpServers) {
    const endpoint =
      srv.transport === "http"
        ? srv.url ?? ""
        : [srv.command ?? "", ...(srv.args ?? [])].join(" ").trim();
    entries.push({
      id: `mcp-${srv.id}`,
      tab: "mcp",
      anchorId: `mcp-${srv.id}`,
      kind: "mcp",
      title: srv.name,
      description: endpoint || tr("mcp.externalSection", { count: externalMcpServers.length }),
      tabLabel: tabLabels.mcp,
      badge: srv.transport.toUpperCase(),
      keywords: [
        srv.name,
        srv.transport,
        endpoint,
        srv.safetyPolicy,
        ...(srv.tools?.map((tool) => tool.name) ?? []),
        "mcp",
        "server",
      ].filter(Boolean),
    });
  }

  // ── Dynamic Research Skills ────────────────────────────────────────────────
  for (const skill of skills) {
    entries.push({
      id: `skill-${skill.id}`,
      tab: "skills",
      anchorId: `skill-${skill.id}`,
      kind: "skill",
      title: skill.name,
      description: skill.description || skill.trigger,
      tabLabel: tabLabels.skills,
      badge: skill.trigger,
      keywords: [
        skill.name,
        skill.trigger,
        skill.trigger.replace(/^\//, ""),
        skill.category ?? "",
        ...(skill.allowedTools ?? []),
        "skill",
        "slash",
      ].filter(Boolean),
    });
  }

  return entries;
}

function normalizeQueryText(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function hasWordBoundaryMatch(haystack: string, needle: string): boolean {
  const idx = haystack.indexOf(needle);
  if (idx < 0) return false;
  if (idx === 0) return true;
  const prev = haystack[idx - 1];
  return prev === " " || prev === "-" || prev === "/" || prev === "(" || prev === "·" || prev === "—";
}

function scoreEntry(entry: SettingsSearchEntry, fullQuery: string, tokens: string[]): number {
  const titleLower = entry.title.toLowerCase();
  const badgeLower = (entry.badge ?? "").toLowerCase();
  const descLower = entry.description.toLowerCase();
  const tabLower = entry.tabLabel.toLowerCase();
  const keywordsLower = entry.keywords.map((k) => k.toLowerCase());

  let score = 0;

  // Every whitespace-separated token must match at least one searchable field.
  for (const token of tokens) {
    let tokenScore = 0;

    if (titleLower === token || badgeLower === token) {
      tokenScore = Math.max(tokenScore, 42);
    } else if (titleLower.startsWith(token) || badgeLower.startsWith(token)) {
      tokenScore = Math.max(tokenScore, 30);
    } else if (hasWordBoundaryMatch(titleLower, token)) {
      tokenScore = Math.max(tokenScore, 24);
    } else if (titleLower.includes(token)) {
      tokenScore = Math.max(tokenScore, 18);
    }

    if (badgeLower && badgeLower.includes(token)) {
      tokenScore = Math.max(tokenScore, 22);
    }

    for (const kw of keywordsLower) {
      if (kw === token) {
        tokenScore = Math.max(tokenScore, 18);
        break;
      }
      if (kw.startsWith(token)) {
        tokenScore = Math.max(tokenScore, 14);
      } else if (kw.includes(token)) {
        tokenScore = Math.max(tokenScore, 10);
      }
    }

    if (tabLower.includes(token)) {
      tokenScore = Math.max(tokenScore, 9);
    }

    if (descLower.includes(token)) {
      tokenScore = Math.max(tokenScore, 7);
    }

    if (tokenScore === 0) {
      return 0;
    }
    score += tokenScore;
  }

  // Full-phrase bonuses improve precision for multi-word queries.
  if (titleLower === fullQuery || badgeLower === fullQuery) {
    score += 120;
  } else if (titleLower.startsWith(fullQuery) || badgeLower.startsWith(fullQuery)) {
    score += 80;
  } else if (titleLower.includes(fullQuery)) {
    score += 48;
  } else if (keywordsLower.some((kw) => kw === fullQuery)) {
    score += 40;
  } else if (keywordsLower.some((kw) => kw.includes(fullQuery))) {
    score += 22;
  } else if (descLower.includes(fullQuery)) {
    score += 14;
  }

  // Slight tie-breaker favoring core settings over dynamic items when scores match.
  if (entry.kind === "setting") {
    score += 2;
  }

  return score;
}

/**
 * Searches the catalog using whitespace-tokenized AND matching across titles,
 * badges, keywords, tab names, and descriptions, ranked by relevance.
 */
export function searchSettings(
  catalog: readonly SettingsSearchEntry[],
  rawQuery: string,
): SettingsSearchResult[] {
  const fullQuery = normalizeQueryText(rawQuery);
  if (!fullQuery) {
    return [];
  }
  const tokens = fullQuery.split(" ").filter(Boolean);
  if (tokens.length === 0) {
    return [];
  }

  const scored: Array<{ result: SettingsSearchResult; index: number }> = [];
  for (let i = 0; i < catalog.length; i += 1) {
    const entry = catalog[i]!;
    const score = scoreEntry(entry, fullQuery, tokens);
    if (score > 0) {
      scored.push({ result: { entry, score }, index: i });
    }
  }

  scored.sort((a, b) => {
    if (b.result.score !== a.result.score) {
      return b.result.score - a.result.score;
    }
    return a.index - b.index;
  });

  return scored.map((item) => item.result);
}

/**
 * Groups ranked search results by Settings tab, ordered by each tab's top
 * match relevance (with canonical tab order as tie-breaker).
 */
export function groupSettingsSearchResultsByTab(
  results: readonly SettingsSearchResult[],
): SettingsSearchGroup[] {
  const map = new Map<SettingsSearchTabId, SettingsSearchGroup>();
  for (const res of results) {
    const existing = map.get(res.entry.tab);
    if (existing) {
      existing.results.push(res);
    } else {
      map.set(res.entry.tab, {
        tab: res.entry.tab,
        tabLabel: res.entry.tabLabel,
        results: [res],
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const aBest = a.results[0]?.score ?? 0;
    const bBest = b.results[0]?.score ?? 0;
    if (bBest !== aBest) {
      return bBest - aBest;
    }
    return TAB_ORDER_RANK[a.tab] - TAB_ORDER_RANK[b.tab];
  });
}

export interface HighlightSegment {
  text: string;
  matched: boolean;
}

/**
 * Splits display text into matched / unmatched segments for safe JSX
 * highlighting (without innerHTML).
 */
export function splitHighlightSegments(text: string, rawQuery: string): HighlightSegment[] {
  const normalized = normalizeQueryText(rawQuery);
  if (!text || !normalized) {
    return [{ text, matched: false }];
  }

  const tokens = Array.from(new Set(normalized.split(" ").filter((tok) => tok.length > 0))).sort(
    (a, b) => b.length - a.length,
  );
  if (tokens.length === 0) {
    return [{ text, matched: false }];
  }

  const lower = text.toLowerCase();
  const mask = new Array<boolean>(text.length).fill(false);

  for (const tok of tokens) {
    let start = 0;
    while (start < lower.length) {
      const idx = lower.indexOf(tok, start);
      if (idx < 0) break;
      for (let i = idx; i < idx + tok.length; i += 1) {
        mask[i] = true;
      }
      start = idx + tok.length;
    }
  }

  const segments: HighlightSegment[] = [];
  let segStart = 0;
  let segMatched = mask[0] ?? false;

  for (let i = 1; i < text.length; i += 1) {
    const cur = mask[i] ?? false;
    if (cur !== segMatched) {
      segments.push({ text: text.slice(segStart, i), matched: segMatched });
      segStart = i;
      segMatched = cur;
    }
  }
  segments.push({ text: text.slice(segStart), matched: segMatched });
  return segments;
}
