/**
 * Four top-level provider categories in Prism Settings (FR-1.1):
 * - openai: OpenAI series
 * - claude: Claude (Anthropic) series
 * - google: Google (Gemini) series
 * - other: Any custom/third-party endpoint using either OpenAI-style or Claude-style API
 */
export type ProviderCategory = "openai" | "claude" | "google" | "other";

export type ApiWireStyle = "openai" | "claude" | "google";

export type OtherApiStyle = "openai" | "claude";

export type ReasoningEffort =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type ThinkingStrategy =
  | "none"
  | "openai-effort"
  | "anthropic-adaptive"
  | "anthropic-budget"
  | "gemini-level"
  | "gemini-budget"
  | "deepseek-reasoner"
  | "openrouter-reasoning";

export type TaskRole = "chat" | "fast" | "vision" | "embedding";

export type TaskRoutingConfig = Partial<Record<TaskRole, string>>;

/**
 * Built-in server-side tools natively hosted and executed by official API providers
 * (giving users parity with ChatGPT, Claude.ai, and Gemini web interfaces by default).
 */
export type NativeServerToolKind =
  | "web_search"
  | "web_fetch"
  | "code_execution"
  | "code_interpreter"
  | "image_generation"
  | "google_search"
  | "url_context";

export interface ProviderWebSource {
  title: string;
  url: string;
  /** True when explicitly cited by the model (e.g., Anthropic `citations_delta` or OpenAI `url_citation`) rather than a raw search result hit */
  cited?: boolean;
}

export type PdfUploadStrategy = "claude-files" | "openai-files" | "gemini-files" | "none";

export interface ModelCapabilities {
  contextWindow: number;
  supportsVision: boolean;
  supportsImageOutput: boolean;
  supportsTools: boolean;
  /** True when the provider/model natively accepts raw PDF binaries via its API (no text pre-processing needed) */
  supportsNativePdf?: boolean;
  /** Provider-specific native raw PDF upload protocol */
  pdfUploadStrategy?: PdfUploadStrategy;
  /** Built-in provider-hosted server tools supported by this model (enabled by default in chat) */
  nativeServerTools?: NativeServerToolKind[];
  isEmbeddingModel?: boolean;
  thinkingStrategy: ThinkingStrategy;
  reasoningEfforts: ReasoningEffort[];
  defaultReasoningEffort?: ReasoningEffort;
  inputCostPer1M?: number;
  outputCostPer1M?: number;
}

export interface ModelCapabilityOverrides {
  contextWindow?: number;
  supportsVision?: boolean;
  supportsImageOutput?: boolean;
  supportsTools?: boolean;
  isEmbeddingModel?: boolean;
}

export interface ProviderProfile {
  id: string;
  name: string;
  category: ProviderCategory;
  /** Wire protocol used for HTTP requests: fixed for openai/claude/google, user-selectable (openai|claude) for other */
  apiStyle: ApiWireStyle;
  baseUrl: string;
  model: string;
  apiKeyRequired?: boolean;
  maxContextTokens?: number;
  customHeaders?: Record<string, string>;
  /** Optional user override for custom/local models */
  reasoningEffortsOverride?: ReasoningEffort[];
  /** Optional user-editable capability overrides for custom endpoints (FR-1.1) */
  capabilitiesOverride?: ModelCapabilityOverrides;
}

export interface EmbeddingResult {
  vectors: number[][];
  model: string;
  dimensions: number;
  inputTokens?: number;
}

export interface ProviderProfileSummary extends ProviderProfile {
  hasApiKey: boolean;
  capabilities: ModelCapabilities;
}

export interface ProviderSaveInput {
  profile: ProviderProfile;
  /** Undefined = preserve existing saved key; "" = clear saved key; non-empty = save new key */
  apiKey?: string;
}

export interface ConnectionTestResult {
  profileId: string;
  ok: boolean;
  latencyMs: number;
  message: string;
  statusCode?: number;
}

export interface ModelsListResult {
  profileId: string;
  ok: boolean;
  models: string[];
  error?: string;
}

export type StorageMode = "attachment" | "note";

export type ResponseLanguagePreset =
  | "auto"
  | "en"
  | "zh-CN"
  | "zh-TW"
  | "ja"
  | "de"
  | "fr"
  | "es"
  | "custom";

export interface ResearchPersonaConfig {
  /** Master toggle to enable/disable custom global & per-collection persona instructions (FR-11.1) */
  enabled: boolean;
  /** Persistent global custom system instructions injected into every chat */
  globalInstructions: string;
  /** Optional per-collection custom instructions keyed by Zotero collectionKey */
  collectionInstructions: Record<string, string>;
  /** Preferred response language preset (FR-11.2) */
  responseLanguage: ResponseLanguagePreset;
  /** Free-form language string when responseLanguage === "custom" */
  customResponseLanguage?: string;
}

export interface LibraryCollectionOption {
  key: string;
  name: string;
  path: string;
}

export interface StarterPromptItem {
  id: string;
  title: string;
  prompt: string;
  /** Optional linked skill ID when pinned from a `/` research skill (FR-13.4) */
  skillId?: string;
}

export type UiLocalePreference =
  | "auto"
  | "en-US"
  | "en-GB"
  | "zh-CN"
  | "zh-HK"
  | "ja-JP"
  | "ko-KR";

export type SettingsTabId =
  | "providers"
  | "routing"
  | "index"
  | "mcp"
  | "skills"
  | "usage"
  | "general";

export type UsageLedgerKind = "chat" | "compaction" | "extraction" | "embedding";

export interface UsageLedgerEntry {
  id: string;
  timestamp: number;
  providerId: string;
  providerName: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimatedCostUsd: number;
  cacheSavingsUsd?: number;
  kind: UsageLedgerKind;
}

export interface UsageLedgerData {
  schemaVersion: 1;
  updatedAt: number;
  entries: UsageLedgerEntry[];
}

export type SpendPeriodKey = "today" | "week" | "month";

export interface SpendProviderBreakdown {
  providerId: string;
  providerName: string;
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
  cacheSavingsUsd: number;
}

export interface SpendPeriodSummary {
  period: SpendPeriodKey;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
  cacheSavingsUsd: number;
  byModel: SpendProviderBreakdown[];
}

export interface SpendDashboardSnapshot {
  today: SpendPeriodSummary;
  week: SpendPeriodSummary;
  month: SpendPeriodSummary;
  totalEntries: number;
  monthlyAlertUsd: number;
  alertTriggered: boolean;
  updatedAt: number;
}

export interface PrivacyGuardConfig {
  enabled: boolean;
  protectedTags: string[];
  protectedCollectionKeys: string[];
  blockCloudEmbeddings: boolean;
}

export interface PrivacyInspectableItem {
  itemKey: string;
  title?: string;
  tags?: string[];
  collectionKeys?: string[];
  metadataAmbiguous?: boolean;
  metadataError?: string;
}

export interface PrivacyMatchDetail {
  itemKey: string;
  title: string;
  matchedTags: string[];
  matchedCollectionKeys: string[];
  matchedCollectionNames?: string[];
  ambiguous?: boolean;
  reason?: string;
}

export interface PrivacyGuardDecision {
  allowed: boolean;
  isLocalEndpoint: boolean;
  reason?: "protected_item" | "protected_collection" | "metadata_ambiguous";
  matches: PrivacyMatchDetail[];
}

export interface PrivacyBlockedEvent {
  operation: "chat" | "extraction" | "compaction";
  requestId?: string;
  providerId: string;
  providerName: string;
  reason: "protected_item" | "protected_collection" | "metadata_ambiguous";
  matches: PrivacyMatchDetail[];
  localProviders: Array<{ id: string; name: string; model: string }>;
  retryContext?: {
    extractionRequest?: {
      sourceKind: "collection" | "selected" | "active";
      sourceKey?: string;
      sourceLabel?: string;
      columns: ExtractionColumn[];
    };
  };
}

export interface UpdateCheckState {
  status: "idle" | "checking" | "up-to-date" | "update-available" | "error";
  currentVersion: string;
  latestVersion?: string;
  downloadUrl?: string;
  releasePageUrl: string;
  checkedAt?: number;
  error?: string;
  autoCheckEnabled: boolean;
}

export interface SettingsBackupImportPreview {
  exportedAt: string;
  version: string;
  providersToAdd: number;
  providersToUpdate: number;
  providersNeedingKeys: number;
  skillsToAdd: number;
  skillsToUpdate: number;
  mcpToAdd: number;
  mcpToUpdate: number;
  starterPromptsCount: number;
  hasPersona: boolean;
  uiLocale: UiLocalePreference;
}
export type ChatScope = "paper" | "collection" | "library";

export type ReaderDocumentType = "pdf" | "epub" | "snapshot";

export type AcademicCopyFormat = "latex" | "obsidian" | "bibtex";

export type ChatSearchScopeFilter = "all" | "paper" | "workspace";

export interface ChatSearchMatch {
  nodeId: string;
  role: "user" | "assistant";
  snippet: string;
  matchStart: number;
  matchLength: number;
  timestamp: number;
  isOnActiveBranch: boolean;
}

export interface ChatSearchHitGroup {
  storeKey: string;
  paperTitle: string;
  authorsYear?: string;
  isWorkspace: boolean;
  sessionId: string;
  sessionTitle: string;
  updatedAt: number;
  score: number;
  matches: ChatSearchMatch[];
}

export interface ChatSearchStats {
  storeCount: number;
  sessionCount: number;
  messageCount: number;
  updatedAt: number;
}

export interface CitationAnchor {
  id: string;
  itemKey: string;
  libraryID?: number;
  attachmentKey?: string;
  /** 1-based page or section number displayed to the user */
  pageNumber: number;
  /** 0-based page/section index for PDF.js / Zotero Reader */
  pageIndex: number;
  quoteSnippet: string;
  paperTitle?: string;
  label?: string;
  /** Optional EPUB CFI or HTML section anchor for non-PDF Zotero readers (FR-12.3) */
  cfi?: string;
  sectionTitle?: string;
  readerType?: ReaderDocumentType;
}

export type MentionKind = "item" | "pdf" | "snapshot" | "note" | "collection" | "tag";

export interface MentionCandidate {
  id: string;
  kind: MentionKind;
  /** Zotero itemKey or collectionKey (or tag name for kind="tag") */
  key: string;
  libraryID?: number;
  label: string;
  subtitle?: string;
  estimatedTokens: number;
}

export interface AttachedMentionContext {
  id: string;
  kind: MentionKind;
  key: string;
  libraryID?: number;
  label: string;
  subtitle?: string;
  estimatedTokens: number;
}

export interface AttachedExternalFile {
  id: string;
  name: string;
  mimeType: string;
  kind: "pdf" | "text";
  byteSize: number;
  estimatedTokens: number;
  /** Raw base64 bytes for external PDFs (uploaded natively on Claude/OpenAI/Gemini or converted via pdf2md) */
  dataBase64?: string;
  /** UTF-8 text content for external text, Markdown, code, CSV, JSON, LaTeX, or BibTeX files */
  textContent?: string;
}

export interface AttachedContextItem {
  id: string;
  kind:
    | "paper"
    | "selection"
    | "collection"
    | "library"
    | "item"
    | "pdf"
    | "snapshot"
    | "note"
    | "tag"
    | "media"
    | "file";
  key?: string;
  label: string;
  detail?: string;
  text?: string;
  pageNumber?: number;
  estimatedTokens: number;
  removable: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  /** Input tokens served from provider prompt/context cache at discounted rates (FR-10.4) */
  cacheReadTokens?: number;
  /** Input tokens written into provider prompt cache (e.g., Anthropic ephemeral cache write, FR-10.4) */
  cacheWriteTokens?: number;
  estimatedCostUsd?: number;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  argumentsJson: string;
  parsedArguments: Record<string, unknown>;
  /** Opaque provider thought signature (e.g. Gemini 2.5/3+ functionCall parts) */
  thoughtSignature?: string;
}

export interface ToolResult {
  toolCallId: string;
  name: string;
  content: string;
  /** Optional rendered images returned by multimodal tools (e.g. `view_paper_pages`) */
  images?: GeneratedImageOutput[];
  isError?: boolean;
}

export type AnnotationKind = "highlight" | "underline" | "image" | "note" | "ink";

export interface ProposedPdfAnnotationItem {
  id: string;
  itemKey: string;
  libraryID?: number;
  attachmentKey: string;
  paperTitle?: string;
  annotationType: "highlight" | "underline";
  color: string;
  colorName: string;
  pageNumber: number;
  pageIndex: number;
  text: string;
  comment?: string;
  tags?: string[];
  /** Native Zotero annotationPosition rects in PDF user space [[x1,y1,x2,y2], ...] */
  rects: Array<[number, number, number, number]>;
  sortIndex: string;
  matchConfidence: number;
  selected?: boolean;
}

export type ApprovalProposalStatus = "pending" | "applying" | "committed" | "rejected" | "undone";

export type ApprovalProposalKind =
  | "create_annotations"
  | "update_metadata"
  | "manage_tags"
  | "assign_collections"
  | "create_note"
  | "edit_note"
  | "import_paper"
  | "mcp_tool_call";

export interface MetadataFieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface ProposedMetadataDiff {
  id: string;
  itemKey: string;
  paperTitle: string;
  source?: string;
  changes: MetadataFieldChange[];
  selected?: boolean;
}

export interface ProposedTagDiff {
  id: string;
  itemKey: string;
  paperTitle: string;
  existingTags: string[];
  addTags: string[];
  removeTags: string[];
  reason?: string;
  selected?: boolean;
}

export interface ProposedCollectionRef {
  key: string;
  name: string;
}

export interface ProposedCollectionDiff {
  id: string;
  itemKey: string;
  paperTitle: string;
  addCollections: ProposedCollectionRef[];
  removeCollections: ProposedCollectionRef[];
  reason?: string;
  selected?: boolean;
}

export interface ProposedNoteCreate {
  title: string;
  parentItemKey?: string;
  parentPaperTitle?: string;
  standalone: boolean;
  markdown: string;
  htmlPreview: string;
  tags?: string[];
  citationCount?: number;
  imageCount?: number;
}

export interface NotePatchOccurrence {
  index: number;
  beforeContext: string;
  matchedText: string;
  afterContext: string;
}

export interface DiffLine {
  type: "ctx" | "del" | "add";
  text: string;
}

export interface ProposedNoteEdit {
  noteKey: string;
  noteTitle: string;
  parentItemKey?: string;
  parentPaperTitle?: string;
  findText: string;
  replaceText: string;
  occurrences: NotePatchOccurrence[];
  selectedOccurrenceIndex: number | "all";
  beforeHtml: string;
  afterHtml: string;
  diffLines: DiffLine[];
}

export interface ProposedImportCollectionTarget {
  key?: string;
  name: string;
  /** Full hierarchical display path (e.g. "AIoT / Sensing") */
  path?: string;
  /** Optional parent collection key when creating a new nested subcollection */
  parentKey?: string;
  isNew?: boolean;
}

export interface ProposedPaperImport {
  id: string;
  doi?: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  abstractText?: string;
  citedByCount?: number;
  url?: string;
  openAccessPdfUrl?: string;
  /** Best direct PDF URL resolved during proposal/enrichment */
  resolvedPdfUrl?: string;
  /** PDF download & attachment state across preview and commit */
  pdfImportStatus?: "available" | "lookup_on_import" | "attached" | "unavailable";
  /** Human-readable PDF source or fallback note */
  pdfImportDetail?: string;
  /** Target Zotero collection(s) proposed from the paper's content */
  collections?: ProposedImportCollectionTarget[];
  collectionKey?: string;
  collectionName?: string;
  isNewCollection?: boolean;
  reason?: string;
  selected?: boolean;
}

export interface ProposedMcpToolCall {
  serverId: string;
  serverName: string;
  toolName: string;
  qualifiedName: string;
  description?: string;
  argumentsJson: string;
  parsedArguments: Record<string, unknown>;
  resultContent?: string;
  isError?: boolean;
}

export type ProposalUndoSnapshot =
  | {
      kind: "update_metadata";
      items: Array<{ itemKey: string; previousFields: Record<string, string> }>;
    }
  | {
      kind: "manage_tags";
      items: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }>;
    }
  | {
      kind: "assign_collections";
      items: Array<{ itemKey: string; addedKeys: string[]; removedKeys: string[] }>;
    }
  | {
      kind: "create_note";
      createdNoteId?: number;
      createdNoteKey?: string;
    }
  | {
      kind: "edit_note";
      noteKey: string;
      previousHtml: string;
    }
  | {
      kind: "import_paper";
      createdItemIds: number[];
      createdItemKeys: string[];
      createdAttachmentIds?: number[];
      createdCollectionIds?: number[];
      createdCollectionKeys?: string[];
    };

export interface ApprovalProposal {
  id: string;
  kind: ApprovalProposalKind;
  title: string;
  summary: string;
  status: ApprovalProposalStatus;
  items: ProposedPdfAnnotationItem[];
  metadataDiffs?: ProposedMetadataDiff[];
  tagDiffs?: ProposedTagDiff[];
  collectionDiffs?: ProposedCollectionDiff[];
  noteCreate?: ProposedNoteCreate;
  noteEdit?: ProposedNoteEdit;
  paperImports?: ProposedPaperImport[];
  mcpToolCall?: ProposedMcpToolCall;
  undoSnapshot?: ProposalUndoSnapshot;
  createdAnnotationKeys?: string[];
  createdAnnotationIds?: number[];
  appliedCount?: number;
  /** Optional live progress label while `status === "applying"` (e.g. PDF download progress) */
  applyingProgress?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export type InboundMcpMode = "disabled" | "read-only" | "additive" | "ask-for-approval";

export interface InboundMcpStatus {
  mode: InboundMcpMode;
  endpointUrl: string;
  listening: boolean;
  clientConfigSnippet: string;
}

export type McpTransportType = "http" | "stdio";
export type McpSafetyPolicy = "ask" | "auto-read" | "trusted";

export interface McpDiscoveredTool {
  name: string;
  qualifiedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnlyHint?: boolean;
}

export interface ExternalMcpServerConfig {
  id: string;
  name: string;
  transport: McpTransportType;
  enabled: boolean;
  safetyPolicy: McpSafetyPolicy;
  /** Streamable HTTP / SSE endpoint URL (when transport === "http") */
  url?: string;
  customHeaders?: Record<string, string>;
  /** Local stdio executable & arguments (when transport === "stdio") */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface ExternalMcpServerSummary extends ExternalMcpServerConfig {
  hasAuthToken: boolean;
  health: "idle" | "connected" | "error";
  lastError?: string;
  tools: McpDiscoveredTool[];
}

export interface ExternalMcpSaveInput {
  server: ExternalMcpServerConfig;
  /** Undefined = preserve saved token; "" = clear; non-empty = save in Services.logins */
  authToken?: string;
}

export type WebSearchProviderKind =
  | "free"
  | "none"
  | "tavily"
  | "brave"
  | "serper"
  | "searxng";

export type FreeSearchEngineId =
  | "duckduckgo"
  | "wikipedia"
  | "openalex"
  | "arxiv"
  | "crossref"
  | "semantic_scholar"
  | "pubmed";

export interface WebSearchConfigSummary {
  provider: WebSearchProviderKind;
  hasApiKey: boolean;
  maxResults: number;
  /** Optional base URL for self-hosted SearXNG instance (when provider === "searxng") */
  searxngUrl?: string;
  /** Enabled zero-key free search engines (used when provider lacks native web search) */
  enabledFreeEngines?: FreeSearchEngineId[];
}

export interface WebSearchSaveInput {
  provider: WebSearchProviderKind;
  apiKey?: string;
  maxResults?: number;
  searxngUrl?: string;
  enabledFreeEngines?: FreeSearchEngineId[];
}

export type SkillCategory =
  | "reading"
  | "annotate"
  | "write"
  | "organize"
  | "research"
  | "custom";

export interface PrismSkill {
  id: string;
  name: string;
  slug: string;
  description: string;
  trigger: string;
  instructions: string;
  category?: SkillCategory;
  allowedTools?: string[];
  /** When true (e.g. `/quick`), suppresses tool declarations for fast direct answers. */
  disableTools?: boolean;
  enabled: boolean;
  source: "builtin" | "user";
  updatedAt: number;
}

export interface SlashCommandCandidate {
  id: string;
  kind: "skill" | "tool" | "mcp";
  trigger: string;
  label: string;
  description: string;
  badge: string;
  skillId?: string;
  toolName?: string;
  serverName?: string;
}

export interface EcosystemStateSnapshot {
  inboundMcp: InboundMcpStatus;
  externalMcpServers: ExternalMcpServerSummary[];
  webSearch: WebSearchConfigSummary;
  skills: PrismSkill[];
  slashCommands: SlashCommandCandidate[];
}

export interface ExtractionColumn {
  id: string;
  name: string;
  instruction: string;
}

export interface ExtractionCell {
  columnId: string;
  value: string;
  pageNumber?: number;
  quoteSnippet?: string;
  attachmentKey?: string;
  itemKey: string;
}

export interface ExtractionRow {
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  authorsSummary: string;
  year?: string;
  venue?: string;
  doi?: string;
  status: "pending" | "extracting" | "done" | "error";
  error?: string;
  cells: Record<string, ExtractionCell>;
}

export interface ExtractionTableState {
  id: string;
  title: string;
  sourceLabel: string;
  columns: ExtractionColumn[];
  rows: ExtractionRow[];
  running: boolean;
  completedCount: number;
  totalCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExtractionSourceOption {
  id: string;
  kind: "collection" | "selected" | "active";
  key?: string;
  label: string;
  paperCount: number;
}

export type ExtractionExportFormat = "csv" | "xlsx" | "markdown" | "docx";

export interface AnnotationSearchQuery {
  text?: string;
  comment?: string;
  tag?: string;
  color?: string;
  annotationType?: "all" | AnnotationKind;
  author?: string;
  collectionKey?: string;
  dateFrom?: string;
  dateTo?: string;
  itemKey?: string;
  limit?: number;
}

export interface AnnotationSearchResult {
  annotationKey: string;
  itemKey: string;
  attachmentKey: string;
  paperTitle: string;
  authorsSummary: string;
  year?: string;
  collectionKeys: string[];
  annotationType: AnnotationKind;
  color: string;
  colorName: string;
  pageNumber: number;
  pageIndex: number;
  text: string;
  comment: string;
  tags: string[];
  dateModified: string;
}

export type SemanticIndexTier = "tier1" | "tier2";

export interface SemanticChunk {
  id: string;
  itemKey: string;
  attachmentKey?: string;
  tier: SemanticIndexTier;
  pageNumber?: number;
  paperTitle: string;
  authorsSummary: string;
  year?: string;
  venue?: string;
  doi?: string;
  tags: string[];
  collectionKeys: string[];
  text: string;
  contentHash: string;
  vector: number[];
  updatedAt: number;
}

export interface LocalSemanticIndexData {
  schemaVersion: 1;
  embeddingProfileId: string | null;
  embeddingModel: string | null;
  dimensions: number;
  updatedAt: number;
  chunks: Record<string, SemanticChunk>;
  tier2IndexedItemKeys: string[];
}

export interface SemanticIndexStatus {
  state: "idle" | "indexing" | "ready" | "error" | "unconfigured";
  embeddingModel: string | null;
  embeddingProviderName: string | null;
  dimensions: number;
  tier1ItemCount: number;
  tier2ItemCount: number;
  totalChunks: number;
  autoIndexTier2OnOpen: boolean;
  collections?: Array<{ key: string; name: string }>;
  activePaperTitle?: string | null;
  activePaperKey?: string | null;
  progressCurrent?: number;
  progressTotal?: number;
  progressLabel?: string;
  lastIndexedAt?: number;
  lastError?: string;
  /** Number of local-only privacy-protected items skipped when using a cloud embedding API (FR-14.2) */
  skippedProtectedCount?: number;
}

export interface StructuredLibraryQuery {
  query?: string;
  title?: string;
  creator?: string;
  yearFrom?: number;
  yearTo?: number;
  venue?: string;
  doi?: string;
  tag?: string;
  collectionKey?: string;
  fulltextQuery?: string;
  limit?: number;
}

export interface StructuredLibraryHit {
  itemKey: string;
  attachmentKey?: string;
  title: string;
  authorsSummary: string;
  authorYear?: string;
  year?: string;
  venue?: string;
  doi?: string;
  tags: string[];
  collectionKeys: string[];
  abstractSnippet: string;
  fulltextSnippets?: Array<{ pageNumber: number; snippet: string }>;
  score: number;
  matchReasons: string[];
}

export interface SemanticSearchHit {
  chunkId: string;
  itemKey: string;
  attachmentKey?: string;
  tier: SemanticIndexTier;
  pageNumber?: number;
  paperTitle: string;
  authorsSummary: string;
  year?: string;
  venue?: string;
  tags: string[];
  collectionKeys: string[];
  snippet: string;
  vectorScore: number;
  lexicalScore: number;
  hybridScore: number;
}

export interface ToolActivityRecord {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  summary?: string;
}

export type LlmMessagePart =
  | {
      type: "text";
      text: string;
      /** Marks a stable text segment (e.g., static system prompt prefix) eligible for prompt caching */
      cacheControl?: boolean;
    }
  | { type: "image"; mimeType: string; dataBase64: string }
  | { type: "thinking"; thinking: string; signature: string }
  | {
      type: "pdf_document";
      filename: string;
      title?: string;
      /** Provider-hosted file ID returned by Anthropic or OpenAI Files API */
      fileId?: string;
      /** Provider-hosted file URI returned by Gemini Files API */
      fileUri?: string;
      /** Optional raw base64 PDF data when inline document input is used as fallback */
      dataBase64?: string;
      /** Enables Anthropic ephemeral prompt caching on the document block */
      cacheControl?: boolean;
    }
  | { type: "raw_anthropic_block"; block: Record<string, unknown> }
  | { type: "raw_openai_output_item"; item: Record<string, unknown> }
  | { type: "raw_gemini_part"; part: Record<string, unknown> }
  | {
      type: "openai_chat_reasoning";
      reasoningContent?: string;
      reasoning?: string;
      reasoningDetails?: Array<Record<string, unknown>>;
    }
  | { type: "compaction"; encryptedContent: string }
  | { type: "tool_call"; toolCall: ToolCall }
  | { type: "tool_result"; toolResult: ToolResult };

export interface LlmChatMessage {
  role: "system" | "user" | "assistant";
  parts: LlmMessagePart[];
}

export interface GeneratedImageOutput {
  mimeType: string;
  dataBase64: string;
}

export interface GeneratedAudioOutput {
  mimeType: string;
  dataBase64: string;
  transcript?: string;
}

/**
 * Multimodal content parts persisted inside ChatNode.parts (FR-2.2 & FR-2.4).
 * Raw base64 strings are NEVER stored inside persisted chat JSON — binary assets live
 * as sibling files in `storage/<CHAT_ATT_KEY>/media/<assetId>.<ext>` referenced via `media_ref`.
 */
export type ContentPart =
  | { type: "markdown"; text: string }
  | {
      type: "media_ref";
      assetId: string;
      mimeType: string;
      caption?: string;
      width?: number;
      height?: number;
      byteSize?: number;
    }
  | {
      type: "pdf_crop_ref";
      attachmentKey: string;
      pageIndex: number;
      rect: [number, number, number, number];
      caption?: string;
    };

/**
 * Normalized conversation tree node (FR-2.2, FR-2.3, FR-2.8).
 * Arbitrary edits and regenerations create sibling nodes under the same `parentId`
 * without ever overwriting prior branches.
 */
export type ProviderErrorCode =
  | "auth"
  | "rate_limit"
  | "network"
  | "offline"
  | "not_found"
  | "bad_request"
  | "unsupported_modality"
  | "unsupported_reasoning"
  | "context_length"
  | "unknown";

export type ProviderErrorAction =
  | "settings"
  | "compact"
  | "retry"
  | "switch-local";

export type CompactionMethod = "native-openai" | "native-claude" | "prompt-fallback";

export interface ChatNode {
  id: string;
  parentId: string | null;
  childrenIds: string[];
  activeChildIndex: number;
  role: "system" | "user" | "assistant";
  /** Marks a non-destructive context compaction checkpoint node (FR-2.8) */
  kind?: "message" | "compaction";
  parts: ContentPart[];
  compactedTokensBefore?: number;
  compactedTokensAfter?: number;
  compactionMethod?: CompactionMethod;
  /** Opaque encrypted compaction item returned by OpenAI `/responses/compact` for native continuation */
  opaqueCompactionPayload?: string;
  reasoning?: string;
  reasoningEffort?: ReasoningEffort;
  /** Measured wall-clock milliseconds spent in the reasoning/thinking phase */
  reasoningDurationMs?: number;
  /** Ephemeral UI-only hydrated images (stripped before writing JSON; stored as media_ref files) */
  ephemeralImages?: GeneratedImageOutput[];
  /** Ephemeral UI-only hydrated audio clips (stripped before writing JSON; stored as media_ref files) */
  ephemeralAudios?: GeneratedAudioOutput[];
  toolActivities?: ToolActivityRecord[];
  /** Preview-first mutating tool proposals rendered inline as Approval Cards (FR-5.1 & FR-7.1) */
  proposals?: ApprovalProposal[];
  usage?: TokenUsage;
  error?: string;
  errorCode?: ProviderErrorCode;
  errorAction?: ProviderErrorAction;
  citations?: CitationAnchor[];
  attachedQuotes?: Array<{ text: string; pageNumber?: number }>;
  model?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  scope: ChatScope;
  createdAt: number;
  updatedAt: number;
  rootNodeIds: string[];
  activeRootIndex: number;
  activeLeafId: string | null;
  nodes: Record<string, ChatNode>;
}

export const WORKSPACE_STORE_KEY = "__workspace__";

export interface PaperChatStore {
  schemaVersion: 1;
  paperItemKey: string;
  updatedAt: number;
  activeSessionId: string | null;
  sessions: Record<string, ChatSession>;
}

export interface ChatSyncStatus {
  storeKey: string;
  state: "idle" | "saving" | "saved" | "error";
  storageMode: StorageMode;
  lastSavedAt?: number;
  detail?: string;
}

export type ChatExportFormat = "markdown-file" | "zotero-note";
export type ChatExportScope = "active-branch" | "full-session";

export interface ChatExportRequest {
  storeKey: string;
  sessionId: string;
  format: ChatExportFormat;
  exportScope: ChatExportScope;
  paperTitle?: string;
}

export interface ChatExportResult {
  ok: boolean;
  format: ChatExportFormat;
  message: string;
}

export interface ReadingContextSnapshot {
  source: "reader" | "library" | "empty";
  libraryID?: number;
  itemKey: string | null;
  attachmentKey: string | null;
  title: string | null;
  authorsSummary: string | null;
  year: string | null;
  collectionName: string | null;
  /** Key of the currently selected Zotero collection, if any */
  collectionKey?: string | null;
  /** Collection keys that contain the currently active paper item (for per-collection persona rules, FR-11.1) */
  itemCollectionKeys?: string[];
  currentPage: number | null;
  totalPages: number | null;
  /** Active Zotero reader document format when `source === "reader"` (FR-12.3) */
  readerType?: ReaderDocumentType | null;
  /** Current EPUB chapter or Web Snapshot section heading when available (FR-12.3) */
  sectionLabel?: string | null;
  /** Current EPUB CFI / reader anchor string when exposed by Zotero Reader (FR-12.3) */
  locationCfi?: string | null;
  estimatedPaperTokens: number;
  selectedText: string | null;
  /** Visible text passage extracted from the current reader viewport (FR-3.2 & FR-12.3) */
  viewportPassage?: string | null;
}

export const BRIDGE_CHANNEL = "prism-sidebar-bridge";

export interface ThemeSnapshot {
  colorScheme: "light" | "dark";
  vars: Record<string, string>;
}

export interface ActiveStreamSnapshot {
  requestId: string;
  storeKey: string;
  sessionId: string;
  assistantNodeId: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  isReasoningActive: boolean;
  accumulatedReasoningMs: number;
  activeReasoningSegmentStartAt: number | null;
}

export interface ChatStreamRequest {
  requestId: string;
  providerId: string;
  scope: ChatScope;
  storeKey?: string;
  sessionId?: string;
  assistantNodeId?: string;
  reasoningEffort?: ReasoningEffort;
  includeActivePaper: boolean;
  attachedQuotes: Array<{ text: string; pageNumber?: number; itemKey?: string }>;
  attachedMentions?: AttachedMentionContext[];
  attachedFiles?: AttachedExternalFile[];
  activeSkillIds?: string[];
  preferredToolNames?: string[];
  messages: LlmChatMessage[];
}

export interface CompactContextRequest {
  requestId: string;
  providerId: string;
  messages: LlmChatMessage[];
}

export type HostToUiMessage =
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:init";
      version: string;
      platform: "mac" | "win" | "linux";
      storageMode: StorageMode;
      fontSize: number;
      uiFontSize?: number;
      maxContextTokens: number;
      maxToolSteps: number;
      showCostEstimates: boolean;
      autoCompactEnabled?: boolean;
      enableProviderNativeTools?: boolean;
      enablePromptCaching?: boolean;
      researchPersona?: ResearchPersonaConfig;
      libraryCollections?: LibraryCollectionOption[];
      uiLocale?: UiLocalePreference;
      zoteroLocale?: string;
      starterPrompts?: StarterPromptItem[];
      monthlySpendAlertUsd?: number;
      privacyGuard?: PrivacyGuardConfig;
      spendDashboard?: SpendDashboardSnapshot;
      updateState?: UpdateCheckState;
      toggleShortcut?: string;
      providers: ProviderProfileSummary[];
      activeProviderId: string | null;
      taskRouting: TaskRoutingConfig;
      effortByProvider: Record<string, ReasoningEffort>;
      modelsByProvider?: Record<string, string[]>;
      context: ReadingContextSnapshot;
      theme: ThemeSnapshot;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:providersUpdated";
      providers: ProviderProfileSummary[];
      activeProviderId: string | null;
      taskRouting: TaskRoutingConfig;
      effortByProvider: Record<string, ReasoningEffort>;
      modelsByProvider?: Record<string, string[]>;
      storageMode: StorageMode;
      fontSize: number;
      uiFontSize?: number;
      maxToolSteps: number;
      showCostEstimates: boolean;
      autoCompactEnabled?: boolean;
      enableProviderNativeTools?: boolean;
      enablePromptCaching?: boolean;
      researchPersona?: ResearchPersonaConfig;
      libraryCollections?: LibraryCollectionOption[];
      uiLocale?: UiLocalePreference;
      zoteroLocale?: string;
      starterPrompts?: StarterPromptItem[];
      monthlySpendAlertUsd?: number;
      privacyGuard?: PrivacyGuardConfig;
      spendDashboard?: SpendDashboardSnapshot;
      updateState?: UpdateCheckState;
      toggleShortcut?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:providerError";
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:providerTestResult";
      result: ConnectionTestResult;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:modelsListed";
      result: ModelsListResult;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:streamDelta";
      requestId: string;
      textDelta?: string;
      reasoningDelta?: string;
      reasoningStarted?: boolean;
      reasoningEnded?: boolean;
      image?: GeneratedImageOutput;
      audio?: GeneratedAudioOutput;
      toolActivity?: ToolActivityRecord;
      proposal?: ApprovalProposal;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:streamDone";
      requestId: string;
      usage?: TokenUsage;
      reasoningDurationMs?: number;
      model: string;
      aborted?: boolean;
      /** Final sanitized Markdown (with hidden citation manifest stripped) + verified citation anchors (FR-4.1) */
      finalText?: string;
      citations?: CitationAnchor[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:streamError";
      requestId: string;
      error: string;
      code?: ProviderErrorCode;
      action?: ProviderErrorAction;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:compactResult";
      requestId: string;
      ok: boolean;
      summary?: string;
      opaqueCompactionPayload?: string;
      error?: string;
      model?: string;
      method?: CompactionMethod;
      aborted?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:themeUpdated";
      theme: ThemeSnapshot;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:contextUpdated";
      context: ReadingContextSnapshot;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:attachSelection";
      text: string;
      pageNumber: number | null;
      itemKey: string | null;
      attachmentKey: string | null;
      autoPrompt?: string;
      focusInput?: boolean;
      sendImmediately?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:attachMention";
      mention: MentionCandidate;
      switchScope?: ChatScope;
      focusInput?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:attachMedia";
      mimeType: string;
      dataBase64: string;
      name: string;
      caption?: string;
      pdfCropRef?: {
        attachmentKey: string;
        pageIndex: number;
        rect: [number, number, number, number];
      };
      autoPrompt?: string;
      sendImmediately?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:attachExternalFile";
      file: AttachedExternalFile;
      notice?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:mentionResults";
      requestId: string;
      results: MentionCandidate[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:saveImageNoteResult";
      ok: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:proposalUpdated";
      proposal: ApprovalProposal;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:annotationSearchResults";
      requestId: string;
      results: AnnotationSearchResult[];
      collections?: Array<{ key: string; name: string }>;
      tags?: string[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:semanticIndexStatus";
      status: SemanticIndexStatus;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:ecosystemState";
      state: EcosystemStateSnapshot;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:mcpTestResult";
      serverId: string;
      ok: boolean;
      message: string;
      toolCount?: number;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:skillBackupResult";
      ok: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionSources";
      sources: ExtractionSourceOption[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionUpdated";
      table: ExtractionTableState;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionExportResult";
      ok: boolean;
      format: ExtractionExportFormat;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:chatStoreLoaded";
      store: PaperChatStore;
      storageMode: StorageMode;
      mergedConflict?: boolean;
      mediaDataUrls?: Record<string, string>;
      activeStream?: ActiveStreamSnapshot | null;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:chatSyncStatus";
      status: ChatSyncStatus;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:chatExportResult";
      result: ChatExportResult;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:academicCopyResult";
      ok: boolean;
      format: AcademicCopyFormat;
      text?: string;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:startMultiPaperCompare";
      mentions: MentionCandidate[];
      totalSelected: number;
      cappedAt: number;
      suggestedPrompt: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openExtractionDrawer";
      preferredSourceId?: string;
      sources?: ExtractionSourceOption[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:globalChatSearchResults";
      requestId: string;
      query: string;
      groups: ChatSearchHitGroup[];
      stats: ChatSearchStats;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:navigateToChatNode";
      storeKey: string;
      sessionId: string;
      nodeId?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:settingsBackupExportResult";
      ok: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:settingsBackupPreview";
      ok: boolean;
      rawJson?: string;
      preview?: SettingsBackupImportPreview;
      message?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:settingsBackupImportResult";
      ok: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:spendDashboardUpdated";
      dashboard: SpendDashboardSnapshot;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:privacyBlocked";
      blocked: PrivacyBlockedEvent;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:updateStatus";
      state: UpdateCheckState;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openSettingsPreset";
      tab?: SettingsTabId;
      newProviderCategory?: ProviderCategory;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:focusInput";
    };

export type UiSourceKind = "reader" | "library" | "settings";

export interface UiBridgeEnvelope {
  channel: typeof BRIDGE_CHANNEL;
  sourceKind?: UiSourceKind;
  token?: string;
}

export type UiToHostMessage = UiBridgeEnvelope &
  (
    | { type: "ui:ready" }
    | { type: "ui:requestContext" }
    | { type: "ui:closeSidebar" }
    | { type: "ui:toggleSidebar" }
    | {
        type: "ui:openSettings";
        initialTab?: SettingsTabId;
        newProviderCategory?: ProviderCategory;
      }
    | { type: "ui:setStorageMode"; storageMode: StorageMode }
    | { type: "ui:setFontSize"; fontSize: number }
    | { type: "ui:setUiFontSize"; uiFontSize: number }
    | { type: "ui:setToggleShortcut"; shortcut: string }
    | { type: "ui:setMaxToolSteps"; maxToolSteps: number }
    | { type: "ui:setShowCostEstimates"; showCostEstimates: boolean }
    | { type: "ui:setAutoCompactEnabled"; enabled: boolean }
    | { type: "ui:setEnableProviderNativeTools"; enabled: boolean }
    | { type: "ui:setEnablePromptCaching"; enabled: boolean }
    | { type: "ui:setResearchPersona"; persona: ResearchPersonaConfig }
    | { type: "ui:setUiLocale"; uiLocale: UiLocalePreference }
    | { type: "ui:setStarterPrompts"; starterPrompts: StarterPromptItem[] }
    | { type: "ui:getSpendDashboard" }
    | { type: "ui:resetUsageStats" }
    | { type: "ui:setMonthlySpendAlertUsd"; thresholdUsd: number }
    | { type: "ui:setPrivacyGuard"; privacyGuard: PrivacyGuardConfig }
    | { type: "ui:checkForUpdates" }
    | { type: "ui:setAutoCheckUpdates"; enabled: boolean }
    | { type: "ui:openAddonsManager" }
    | { type: "ui:openExternalUrl"; url: string }
    | { type: "ui:exportSettingsBackup" }
    | { type: "ui:pickSettingsBackupFile" }
    | { type: "ui:applySettingsBackup"; rawJson: string }
    | { type: "ui:searchMentions"; requestId: string; query: string }
    | {
        type: "ui:resolveDroppedItems";
        rawData: string;
        mimeType?: string;
        html?: string;
        plainText?: string;
        zoteroHtmlAnnotations?: unknown[];
        fallbackInspectActiveDrag?: boolean;
      }
    | {
        type: "ui:resolveDroppedFilePaths";
        paths: string[];
      }
    | { type: "ui:capturePdfViewport"; prompt?: string }
    | { type: "ui:saveImageToNote"; dataUrl: string; caption?: string; itemKey?: string | null }
    | {
        type: "ui:approveProposal";
        proposalId: string;
        selectedItemIds?: string[];
        selectedOccurrenceIndex?: number | "all";
        proposal?: ApprovalProposal;
      }
    | { type: "ui:rejectProposal"; proposalId: string; proposal?: ApprovalProposal }
    | { type: "ui:undoProposal"; proposalId: string; proposal?: ApprovalProposal }
    | {
        type: "ui:saveReplyAsNote";
        title: string;
        markdown: string;
        parentItemKey?: string | null;
        standalone: boolean;
        citations?: CitationAnchor[];
        images?: Array<{ src: string; alt?: string }>;
        tags?: string[];
      }
    | { type: "ui:searchAnnotations"; requestId: string; query: AnnotationSearchQuery }
    | { type: "ui:getSemanticIndexStatus" }
    | { type: "ui:rebuildSemanticIndexTier1"; force?: boolean }
    | { type: "ui:indexCurrentPaperTier2"; itemKey?: string }
    | { type: "ui:indexCollectionTier2"; collectionKey: string }
    | { type: "ui:clearSemanticIndex" }
    | { type: "ui:cancelSemanticIndex" }
    | { type: "ui:setAutoIndexTier2OnOpen"; enabled: boolean }
    | { type: "ui:getEcosystemState" }
    | { type: "ui:setInboundMcpMode"; mode: InboundMcpMode }
    | { type: "ui:saveMcpServer"; input: ExternalMcpSaveInput }
    | { type: "ui:deleteMcpServer"; serverId: string }
    | { type: "ui:toggleMcpServer"; serverId: string; enabled: boolean }
    | { type: "ui:testMcpServer"; serverId: string }
    | { type: "ui:saveWebSearchConfig"; input: WebSearchSaveInput }
    | { type: "ui:saveSkill"; skill: PrismSkill }
    | { type: "ui:deleteSkill"; skillId: string }
    | { type: "ui:toggleSkill"; skillId: string; enabled: boolean }
    | { type: "ui:importSkillMarkdown"; markdown: string }
    | { type: "ui:backupSkillsToNote" }
    | { type: "ui:restoreSkillsFromNote" }
    | { type: "ui:exportSkillMarkdown"; skillId: string }
    | { type: "ui:getExtractionSources" }
    | {
        type: "ui:runExtraction";
        targetKind: "collection" | "selected" | "active";
        sourceKey?: string;
        sourceLabel?: string;
        columns: ExtractionColumn[];
        providerId?: string;
      }
    | { type: "ui:cancelExtraction" }
    | {
        type: "ui:exportExtractionTable";
        table: ExtractionTableState;
        format: ExtractionExportFormat;
      }
    | {
        type: "ui:exportReviewDocx";
        title: string;
        markdown: string;
        citations?: CitationAnchor[];
      }
    | {
        type: "ui:exportReplyMarkdown";
        title: string;
        markdown: string;
      }
    | { type: "ui:setTaskRouting"; taskRouting: TaskRoutingConfig }
    | {
        type: "ui:setReasoningEffort";
        profileId: string;
        effort: ReasoningEffort;
      }
    | {
        type: "ui:saveProvider";
        input: ProviderSaveInput;
        setActive?: boolean;
      }
    | { type: "ui:deleteProvider"; profileId: string }
    | { type: "ui:setActiveProvider"; profileId: string }
    | { type: "ui:setProviderModel"; profileId: string; model: string }
    | { type: "ui:testProvider"; input: ProviderSaveInput }
    | { type: "ui:listModels"; input: ProviderSaveInput }
    | { type: "ui:refreshAllModels" }
    | { type: "ui:sendChat"; request: ChatStreamRequest }
    | { type: "ui:abortChat"; requestId: string }
    | { type: "ui:compactContext"; request: CompactContextRequest }
    | { type: "ui:abortCompact"; requestId: string }
    | { type: "ui:loadChatStore"; storeKey: string; scope: ChatScope }
    | {
        type: "ui:saveChatStore";
        store: PaperChatStore;
        /** Optional newly generated/pasted binary media blobs to write to storage/<ATT_KEY>/media/ */
        pendingMedia?: Array<{ assetId: string; mimeType: string; dataBase64: string }>;
        immediate?: boolean;
      }
    | {
        type: "ui:deleteChatHistory";
        store: PaperChatStore;
        deletedSessionId: string;
      }
    | { type: "ui:exportChat"; request: ChatExportRequest }
    | {
        type: "ui:copyAcademicFormat";
        format: AcademicCopyFormat;
        markdown: string;
        citations?: CitationAnchor[];
        fallbackItemKeys?: string[];
      }
    | {
        type: "ui:searchAllChats";
        requestId: string;
        query: string;
        scopeFilter?: ChatSearchScopeFilter;
      }
    | {
        type: "ui:rebuildChatSearchIndex";
        requestId: string;
        query?: string;
        scopeFilter?: ChatSearchScopeFilter;
      }
    | {
        type: "ui:openChatSearchResult";
        storeKey: string;
        sessionId: string;
        nodeId?: string;
      }
    | { type: "ui:jumpToCitation"; citation: CitationAnchor }
    | { type: "ui:openUrl"; url: string }
    | { type: "ui:copyText"; text: string }
  );
