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

export type TaskRole = "chat" | "fast" | "vision" | "image_generation" | "embedding";

/**
 * Maps each task role to either a legacy `"profileId"` string (using that profile's primary model)
 * or a composite `"profileId::modelId"` string targeting any active model on that provider.
 */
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

export interface ProviderWebGroundingSpan {
  /** Verbatim text segment in the model response backed by `sources` (e.g., Gemini `groundingSupports[].segment.text`) */
  segmentText?: string;
  /** Character offset in the step response text where the citation attaches (e.g., OpenAI `url_citation.end_index`) */
  endIndex?: number;
  sources: ProviderWebSource[];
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

export type SamplingPresetId = "default" | "precise" | "balanced" | "creative";

export interface SamplingParameters {
  /** Optional sampling temperature override (`0.0 – 2.0`; provider default when unset, FR-50.1) */
  temperature?: number;
  /** Optional nucleus sampling top-p override (`0.0 – 1.0`; provider default when unset, FR-50.1) */
  topP?: number;
  /** Optional maximum output token limit override (FR-50.1) */
  maxOutputTokens?: number;
}

export interface DiagnosticsReportSnapshot {
  generatedAt: string;
  markdown: string;
  summary: {
    prismVersion: string;
    zoteroVersion: string;
    platform: string;
    providerCount: number;
    fileCacheEntries: number;
    fileCacheHits: number;
    semanticChunks: number;
    betterNotesInstalled: boolean;
    activeNoteEditorOpen: boolean;
    privacyEnabled: boolean;
    privacyProtectedRulesCount: number;
    externalMcpEnabledCount: number;
  };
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
  /** Optional per-profile sampling defaults (FR-50.1; omitted when unset to use provider defaults) */
  temperature?: number;
  topP?: number;
  maxOutputTokens?: number;
  customHeaders?: Record<string, string>;
  /** Optional user override for custom/local models */
  reasoningEffortsOverride?: ReasoningEffort[];
  /** Optional user-editable capability overrides for custom endpoints (FR-1.1) */
  capabilitiesOverride?: ModelCapabilityOverrides;
  /** Live API-reported context windows keyed by model ID discovered from `/models` */
  modelContextWindows?: Record<string, number>;
  /** Additional model IDs explicitly added by the user in Settings beyond the top 5 most recent fetched models */
  addedModels?: string[];
  /** Fetched model IDs explicitly removed/hidden by the user in Settings */
  hiddenModels?: string[];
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
  /** Live API-reported context windows keyed by model ID when supplied by `/models` */
  modelContextWindows?: Record<string, number>;
  error?: string;
}

export type StorageMode = "attachment" | "note";

export type SendWhileStreamingMode = "queue" | "send_now";

export type ResponseLanguagePreset =
  | "auto"
  | "en"
  | "zh-CN"
  | "zh-TW"
  | "ja"
  | "ko"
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
  /** Independent target language preset for `/translate` and "Translate with Prism" (`"auto"` follows `responseLanguage`) */
  translationLanguage?: ResponseLanguagePreset;
  /** Free-form target language string when `translationLanguage === "custom"` */
  customTranslationLanguage?: string;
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

export type LibraryActionKind =
  | "prompt"
  | "extraction_matrix"
  | "citation_graph"
  | "contradiction_radar"
  | "paper_triage"
  | "slides_studio"
  | "benchmark_explorer"
  | "audit_numbers"
  | "toy_repro"
  | "code_bridge"
  | "deep_research"
  | "paper_diff"
  | "research_gaps"
  | "upgrade_preprints"
  | "reading_queue"
  | "guided_read"
  | "reading_path"
  | "controlled_auto_tag";

export type PinnedModelBadge = "local" | "fast" | "reasoning" | "vision";

export interface PinnedModelRoute {
  id: string;
  providerId: string;
  model: string;
  label?: string;
  badge?: PinnedModelBadge;
}

export interface PaperTriageOptions {
  auditMetadata: boolean;
  detectScannedPdf: boolean;
  generateBriefs: boolean;
  suggestTagsCollections: boolean;
}

export interface PaperTriagePreflightItem {
  itemKey: string;
  title: string;
  year?: string;
  authors?: string;
  hasPdf: boolean;
  hasFreshBrief: boolean;
  isProtected: boolean;
  protectedReason?: string;
}

export interface PaperTriagePreflightPayload {
  requestId: string;
  libraryID: number;
  items: PaperTriagePreflightItem[];
  defaultOptions: PaperTriageOptions;
  activeProviderName?: string;
  activeModel?: string;
  activeProviderIsLocal?: boolean;
  hasLocalProvider: boolean;
  estimatedCostLabel: string;
}

export interface PaperTriageProgress {
  requestId: string;
  stage: "metadata" | "ocr_check" | "briefs" | "taxonomy" | "finalizing";
  completedItems: number;
  totalItems: number;
  currentTitle?: string;
  message: string;
}

export interface PaperTriageItemReport {
  itemKey: string;
  title: string;
  isProtected: boolean;
  protectedReason?: string;
  metadataChangesCount: number;
  metadataSource?: string;
  scannedPdfSuspected?: boolean;
  ocrHint?: string;
  briefStatus: "skipped_existing" | "generated" | "skipped_privacy" | "disabled" | "error";
  briefError?: string;
  suggestedTags: string[];
  suggestedCollections: string[];
  notes?: string;
}

export interface PaperTriageResultPayload {
  requestId: string;
  cancelled?: boolean;
  error?: string;
  reports: PaperTriageItemReport[];
  proposal?: ApprovalProposal;
  markdownSummary: string;
}

export interface CollectedHighlightRecord {
  annotationKey: string;
  attachmentKey: string;
  paperItemKey: string;
  paperTitle: string;
  authorsYear: string;
  libraryType: "user" | "group";
  groupID?: number;
  pageNumber: number;
  annotationType: string;
  color?: string;
  colorName?: string;
  text: string;
  comment?: string;
  tags?: string[];
  deepLink: string;
}
export type LibraryActionSelectionScope = "any" | "single" | "multi";

export interface LibraryContextAction {
  id: string;
  label: string;
  kind: LibraryActionKind;
  prompt: string;
  skillId?: string;
  selectionScope: LibraryActionSelectionScope;
  sendImmediately: boolean;
  enabled: boolean;
  source: "builtin" | "user";
}

export interface LibraryContextActionsConfig {
  customized: boolean;
  actions: LibraryContextAction[];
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
  | "general"
  | "feedback";

export type FeedbackCategory = "bug" | "feature" | "ux" | "general";

export interface FeedbackDiagnostics {
  prismVersion: string;
  zoteroVersion: string;
  platform: string;
  uiLocale: string;
  zoteroLocale: string;
  activeProviderCategory?: string;
}

export interface FeedbackEndpointConfig {
  web3formsAccessKey?: string;
  endpointUrl?: string;
}

export interface AutoErrorReportEndpointConfig extends FeedbackEndpointConfig {
  errorReportEndpointUrl?: string;
}

export type ErrorReportSource =
  | "host-logger"
  | "host-window"
  | "ui-error"
  | "ui-rejection"
  | "ui-render"
  | "worker";

export interface AutoErrorReportInput {
  source: ErrorReportSource;
  uiSurface?: string;
  name?: string;
  message: string;
  stack?: string;
  context?: string;
  occurredAt?: number;
}

export interface SanitizedErrorReportEntry {
  fingerprint: string;
  source: ErrorReportSource;
  uiSurface?: string;
  name: string;
  message: string;
  context?: string;
  stack?: string;
  occurredAt: number;
  occurrences: number;
}

export interface AutoErrorReportingSnapshot {
  enabled: boolean;
  endpointConfigured: boolean;
  recipientEmail: string;
  sentCount: number;
  lastSentAt?: number;
  recentEntries: SanitizedErrorReportEntry[];
}

export interface FeedbackSubmitInput {
  category: FeedbackCategory;
  subject?: string;
  message: string;
  replyEmail?: string;
  rating?: number;
  includeDiagnostics?: boolean;
}

export interface FeedbackMetaSnapshot {
  recipientEmail: string;
  directSendConfigured: boolean;
  directSendProvider?: "web3forms" | "formspree" | "custom";
  diagnostics: FeedbackDiagnostics;
  autoErrorReporting?: AutoErrorReportingSnapshot;
}

export interface FeedbackSubmitResult {
  ok: boolean;
  delivery: "direct" | "mailto" | "failed";
  recipientEmail: string;
  mailtoUrl?: string;
  gmailUrl?: string;
  githubIssueUrl?: string;
  clipboardText?: string;
  error?: string;
}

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
      sourceKind: "items" | "collection" | "selected" | "active";
      sourceKey?: string;
      sourceLabel?: string;
      itemKeys?: string[];
      columns: ExtractionColumn[];
      modelRoute?: string;
    };
  };
}

export type ReleaseNotesLocaleKey = "en" | "zh-CN" | "zh-HK" | "ja-JP" | "ko-KR";

export type LocalizedReleaseNotes = Partial<Record<ReleaseNotesLocaleKey, string>>;

export interface VersionedReleaseNotesEntry {
  version: string;
  notes: LocalizedReleaseNotes;
}

export interface UpdateCheckState {
  status:
    | "idle"
    | "checking"
    | "up-to-date"
    | "update-available"
    | "downloading"
    | "installing"
    | "installed"
    | "error";
  currentVersion: string;
  latestVersion?: string;
  downloadUrl?: string;
  updateHash?: string;
  releasePageUrl: string;
  releaseNotes?: LocalizedReleaseNotes;
  releaseHistory?: VersionedReleaseNotesEntry[];
  checkedAt?: number;
  skippedVersion?: string;
  error?: string;
  installProgress?: number;
  installError?: string;
  activeStreamWarning?: boolean;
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

export type ChatSearchScopeFilter = "all" | "pinned" | "paper" | "workspace";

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
  pinned?: boolean;
  pinnedAt?: number;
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

export type ChatHistoryAttachmentFilter = "all" | "paper" | "workspace" | "pinned";

export type ChatHistorySortBy = "recent" | "messages" | "title";

export interface ChatHistorySessionSummary {
  storeKey: string;
  libraryID?: number;
  libraryName?: string;
  isWorkspace: boolean;
  paperTitle: string;
  authorsYear?: string;
  sessionId: string;
  title: string;
  scope: ChatScope;
  pinned: boolean;
  pinnedAt?: number;
  updatedAt: number;
  messageCount: number;
  branchCount: number;
  previewText: string;
  previewRole?: "user" | "assistant";
  previewNodeId?: string;
  previewTimestamp?: number;
  matchStart: number;
  matchLength: number;
  matchIsOnActiveBranch?: boolean;
}

export interface ChatHistoryStoreGroup {
  storeKey: string;
  libraryID?: number;
  libraryName?: string;
  isWorkspace: boolean;
  paperTitle: string;
  authorsYear?: string;
  updatedAt: number;
  sessionCount: number;
  messageCount: number;
  pinnedCount: number;
  sessions: ChatHistorySessionSummary[];
}

export interface ChatHistoryOverviewStats {
  totalStores: number;
  paperCount: number;
  totalSessions: number;
  paperSessionCount: number;
  workspaceSessionCount: number;
  pinnedSessionCount: number;
  totalMessages: number;
  updatedAt: number;
}

export interface ChatHistoryOverview {
  workspace: ChatHistoryStoreGroup | null;
  papers: ChatHistoryStoreGroup[];
  stats: ChatHistoryOverviewStats;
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
  /** Compact author-year citation header, e.g. "Black et al. 2025" */
  authorYear?: string;
  label?: string;
  /** Optional EPUB CFI or HTML section anchor for non-PDF Zotero readers (FR-12.3) */
  cfi?: string;
  sectionTitle?: string;
  readerType?: ReaderDocumentType;
  /** Optional PDF user-space bounding rects `[[x1, y1, x2, y2], ...]` for exact annotation preview jump & flash */
  rects?: Array<[number, number, number, number]>;
  /** Optional hex highlight color (e.g. "#5fb236") when previewing a proposed PDF annotation */
  highlightColor?: string;
  /** Optional text-layer match confidence (0–1) for `rects` */
  matchConfidence?: number;
}

export type MentionKind =
  | "item"
  | "pdf"
  | "snapshot"
  | "note"
  | "collection"
  | "tag"
  | "clipboard";

export interface MentionCandidate {
  id: string;
  kind: MentionKind;
  /** Zotero itemKey or collectionKey (or tag name for kind="tag", or "clipboard" for OS clipboard) */
  key: string;
  libraryID?: number;
  label: string;
  subtitle?: string;
  estimatedTokens: number;
  /** Optional scrubbed clipboard text payload when `kind === "clipboard"` (FR-49.1) */
  textContent?: string;
  /** True when `redactSecrets()` masked credential patterns in clipboard text (FR-49.1) */
  secretsRedacted?: boolean;
  /** Count of redacted credential tokens when `secretsRedacted` is true (FR-49.1) */
  redactedCount?: number;
  /** True when OS clipboard currently holds a PNG/JPEG image ready to attach (FR-49.1) */
  hasClipboardImage?: boolean;
}

export interface AttachedMentionContext {
  id: string;
  kind: MentionKind;
  key: string;
  libraryID?: number;
  label: string;
  subtitle?: string;
  estimatedTokens: number;
  /** Scrubbed clipboard text payload when `kind === "clipboard"` (FR-49.1) */
  textContent?: string;
  /** True when `redactSecrets()` masked credential patterns in clipboard text (FR-49.1) */
  secretsRedacted?: boolean;
  /** Count of redacted credential tokens when `secretsRedacted` is true (FR-49.1) */
  redactedCount?: number;
}

export interface AttachedExternalFile {
  id: string;
  name: string;
  mimeType: string;
  kind: "pdf" | "text" | "binary";
  byteSize: number;
  estimatedTokens: number;
  /** Raw base64 bytes preserved for synced `_ai_chat_media` storage (all PDFs, binary files, and full-fidelity text files) */
  dataBase64?: string;
  /** UTF-8 text content for external text, Markdown, code, CSV, JSON, LaTeX, or BibTeX files */
  textContent?: string;
}

export interface AttachedQuoteItem {
  text: string;
  pageNumber?: number;
  itemKey?: string;
  /** Originating assistant ChatNode ID when quoted via the in-chat selection popover (FR-33.2) */
  sourceNodeId?: string;
  /** Distinguishes PDF Reader selections, selected PDF annotations (FR-49.2), and assistant quotes */
  sourceKind?: "reader" | "assistant" | "annotation";
  /** Originating Zotero PDF annotation key when injected from selected annotations (FR-49.2) */
  annotationKey?: string;
  /** Zotero annotation highlight hex color (e.g. "#ffd400") */
  annotationColor?: string;
  /** Zotero annotation type (`highlight`, `underline`, `note`, etc.) */
  annotationType?: string;
  /** Separate margin comment when present alongside quoted highlight text */
  comment?: string;
}

export interface SelectedAnnotationSnapshot {
  annotationKey: string;
  annotationType: "highlight" | "underline" | "note" | "image" | "ink" | "text" | "other";
  text: string;
  comment?: string;
  color?: string;
  pageLabel?: string;
  pageIndex?: number;
  pageNumber?: number;
  rects?: number[][];
  itemKey?: string | null;
  attachmentKey?: string | null;
}

export interface ClipboardSnapshot {
  hasText: boolean;
  hasImage: boolean;
  text?: string;
  previewText?: string;
  estimatedTokens?: number;
  secretsRedacted?: boolean;
  redactedCount?: number;
  image?: {
    mimeType: "image/png" | "image/jpeg";
    dataBase64: string;
    byteSize: number;
    name: string;
  };
}

export type ContextFallbackSource =
  | "explicit"
  | "note_selection"
  | "pdf_selection"
  | "selected_annotations"
  | "last_reply"
  | "clipboard";

export interface ContextSourceProvenance {
  source: Exclude<ContextFallbackSource, "explicit">;
  /** Optional 1-based PDF page number when sourced from PDF selection or selected annotation */
  pageNumber?: number;
  /** Optional item count when sourced from selected PDF annotations */
  count?: number;
  /** True when secrets were locally redacted (e.g., OS clipboard fallback) */
  secretsRedacted?: boolean;
  /** Compact truncated preview snippet for hover tooltips */
  preview?: string;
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
    | "clipboard"
    | "media"
    | "file";
  key?: string;
  label: string;
  detail?: string;
  text?: string;
  pageNumber?: number;
  /** Originating assistant ChatNode ID when quoted from an in-chat assistant reply (FR-33.2) */
  sourceNodeId?: string;
  sourceKind?: "reader" | "assistant" | "annotation";
  annotationKey?: string;
  annotationColor?: string;
  annotationType?: string;
  comment?: string;
  secretsRedacted?: boolean;
  estimatedTokens: number;
  removable: boolean;
}

export type SideQuestionContinueMode = "current" | "new_clean" | "new_side_only";

export interface SavedSideQuestionThread {
  id: string;
  selectedText: string;
  /** Plain DOM-visible text snippet from selection (improves inline highlight matching across math/formatting) */
  highlightAnchorText?: string;
  /** 0-based occurrence index when the same excerpt appears multiple times in the reply */
  occurrenceIndex?: number;
  mode: SideQuestionMode;
  turns: SideQuestionExchangeTurn[];
  createdAt: number;
  updatedAt: number;
}

export interface SideQuestionExchangeTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  reasoning?: string;
  reasoningEffort?: ReasoningEffort;
  reasoningDurationMs?: number;
  toolActivities?: ToolActivityRecord[];
  proposals?: ApprovalProposal[];
  clarifications?: ClarificationRequest[];
  ephemeralImages?: GeneratedImageOutput[];
  ephemeralFiles?: GeneratedFileOutput[];
  citations?: CitationAnchor[];
  model?: string;
  usage?: TokenUsage;
  error?: string;
  createdAt: number;
}

export interface SideQuestionPrivacyBlocked {
  providerId: string;
  providerName: string;
  reason: "protected_item" | "protected_collection" | "metadata_ambiguous";
  matches: PrivacyMatchDetail[];
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export type SideQuestionMode = "question" | "explain";

export interface SideQuestionStreamRequest {
  requestId: string;
  selectedText: string;
  parentAssistantText: string;
  sourceNodeId: string;
  turns: Array<{ role: "user" | "assistant"; text: string }>;
  question: string;
  /** Optional mode: `"explain"` instructs Prism to explain the highlighted excerpt in easy-to-understand, high-level, intuitive language */
  mode?: SideQuestionMode;
  scope: ChatScope;
  includeActivePaper: boolean;
  itemKey?: string | null;
  libraryID?: number | null;
  reasoningEffort?: ReasoningEffort;
  overrideProviderId?: string;
  overrideModel?: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  /** Input tokens served from provider prompt/context cache at discounted rates (FR-10.4) */
  cacheReadTokens?: number;
  /** Input tokens written into provider prompt cache (e.g., Anthropic ephemeral cache write, FR-10.4) */
  cacheWriteTokens?: number;
  /**
   * Single-turn persisted context window footprint (base prompt + history + saved reply tokens),
   * distinct from cumulative multi-step billing `inputTokens` across agent tool loops.
   */
  contextTokens?: number;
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

export interface McpOAuthReconnectInfo {
  serverId: string;
  serverName: string;
  reason?: string;
}

export type WebAiTargetId = "chatgpt" | "claude" | "gemini" | "custom";

export interface WebAiHandoffConfig {
  enabled: boolean;
  revealPdfInFinder: boolean;
  customName?: string;
  customUrl?: string;
}

export interface ToolResult {
  toolCallId: string;
  name: string;
  content: string;
  /** Optional rendered images returned by multimodal tools (e.g. `view_paper_pages`) */
  images?: GeneratedImageOutput[];
  isError?: boolean;
  /** Structured OAuth 2.1 reconnect metadata when an external MCP tool fails with HTTP 401 / expired session */
  oauthReconnect?: McpOAuthReconnectInfo;
  /**
   * Internal runtime flag indicating this tool paused for a human-in-the-loop decision
   * (clarification answer or inline Approval Card grant/rejection) so the agent loop
   * automatically continues without burning the autonomous `maxToolSteps` budget.
   */
  wasInteractiveHumanStep?: boolean;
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
  | "batch_triage"
  | "create_note"
  | "edit_note"
  | "import_paper"
  | "attach_file"
  | "read_tool_call"
  | "mcp_tool_call";

export type AgentApprovalCategory = "read" | "write";

export type AgentReadApprovalOperation = "read_library" | "web_lookup";

export type AgentWriteApprovalOperation =
  | "import_paper"
  | "create_annotations"
  | "manage_tags"
  | "assign_collections"
  | "update_metadata"
  | "create_note"
  | "edit_note";

export type AgentApprovalOperation =
  | AgentReadApprovalOperation
  | AgentWriteApprovalOperation;

export type AgentOperationExecutionMode = "ask" | "auto";

export type AgentCategoryApprovalState = "ask" | "auto" | "mixed";

export type AgentApprovalPolicyConfig = Record<
  AgentApprovalOperation,
  AgentOperationExecutionMode
>;

export interface MetadataFieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface SerializedCreator {
  firstName?: string;
  lastName?: string;
  name?: string;
  fieldMode?: number;
  creatorType?: string;
  creatorTypeID?: number;
}

export interface ProposedMetadataDiff {
  id: string;
  itemKey: string;
  paperTitle: string;
  source?: string;
  changes: MetadataFieldChange[];
  proposedItemType?: string;
  proposedCreators?: SerializedCreator[];
  selected?: boolean;
}

export type ControlledTagMatchKind = "canonical" | "synonym" | "new_candidate";

export interface ProposedControlledTagItem {
  /** Unique per-tag selectable ID (e.g. `${diffId}::tag::0`) enabling individual per-tag checkboxes */
  id: string;
  /** Final tag string to apply to the Zotero item */
  tag: string;
  /** Facet ID (or "__proposed__" / "__ungrouped__") for visual facet grouping */
  facetId?: string;
  /** Facet display label (e.g., "Method", "Domain", or "Proposed New Tags") */
  facetLabel?: string;
  /** Optional facet accent hex color */
  facetColor?: string;
  /** Color-coded taxonomy match kind */
  matchKind: ControlledTagMatchKind;
  /** Original alias/synonym mapped to `tag` when `matchKind === "synonym"` */
  mappedFrom?: string;
  /** 1-line evidence justification grounded in title/abstract/PDF */
  evidence?: string;
  /** Whether checked by default (canonical & synonym = true; new_candidate = false) */
  selected: boolean;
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
  /** Enriched controlled-vocabulary tag suggestions (FR-48.2): facet-grouped with per-tag checkboxes & evidence */
  controlledTags?: ProposedControlledTagItem[];
}

export interface ProposedCollectionRef {
  key: string;
  name: string;
  /** Full hierarchical display path (e.g. "AIoT / Sensing") */
  path?: string;
  /** Optional parent collection key when creating a new nested subcollection */
  parentKey?: string;
  /** Ordered missing ancestor-to-leaf segment names to create under `parentKey` (prevents flat `"A / B"` creation) */
  createChain?: string[];
  /** True when this target collection does not exist yet and will be created on Approve */
  isNew?: boolean;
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
  /** Ordered missing ancestor-to-leaf segment names to create under `parentKey` */
  createChain?: string[];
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
  /** Created Zotero item key once committed (enables one-click jump to the imported paper) */
  importedItemKey?: string;
  /** Created Zotero PDF attachment key once committed (enables direct open in Zotero Reader) */
  importedAttachmentKey?: string;
}

export interface ProposedReadToolCall {
  operation: AgentReadApprovalOperation;
  toolName: string;
  description?: string;
  argumentsJson: string;
  parsedArguments: Record<string, unknown>;
  resultPreview?: string;
  isError?: boolean;
}

export interface ProposedMcpToolCall {
  serverId: string;
  serverName: string;
  toolName: string;
  qualifiedName: string;
  description?: string;
  readOnlyHint?: boolean;
  argumentsJson: string;
  parsedArguments: Record<string, unknown>;
  resultContent?: string;
  isError?: boolean;
  oauthReconnect?: McpOAuthReconnectInfo;
}

export interface ProposedFileAttachment {
  filename: string;
  mimeType: string;
  byteSize: number;
  /** Chat media asset ID used to resolve stored bytes cleanly without persisting base64 */
  assetId?: string;
  /** Parent Zotero paper item key when attaching as a child attachment */
  targetItemKey?: string;
  targetPaperTitle?: string;
  /** True when saving from Workspace scope / without an active paper (creates a standalone document item + child attachment) */
  standalone: boolean;
  /** Tag applied to the imported Zotero attachment (default: "Prism Generated") */
  tag: string;
  /** Created Zotero attachment item key once committed */
  attachedItemKey?: string;
  /** Created standalone parent Zotero item key once committed (when `standalone === true`) */
  createdParentItemKey?: string;
}

export type ProposalUndoSnapshot =
  | {
      kind: "update_metadata";
      items: Array<{
        itemKey: string;
        previousFields: Record<string, string>;
        previousItemType?: string;
        previousCreators?: SerializedCreator[];
      }>;
    }
  | {
      kind: "manage_tags";
      items: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }>;
    }
  | {
      kind: "assign_collections";
      items: Array<{ itemKey: string; addedKeys: string[]; removedKeys: string[] }>;
      createdCollectionIds?: number[];
      createdCollectionKeys?: string[];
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
    }
  | {
      kind: "attach_file";
      createdAttachmentId?: number;
      createdAttachmentKey?: string;
      createdParentItemId?: number;
      createdParentItemKey?: string;
    }
  | {
      kind: "batch_triage";
      metadataItems?: Array<{
        itemKey: string;
        previousFields: Record<string, string>;
        previousItemType?: string;
        previousCreators?: SerializedCreator[];
      }>;
      tagItems?: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }>;
      collectionItems?: Array<{ itemKey: string; addedKeys: string[]; removedKeys: string[] }>;
      createdCollectionIds?: number[];
      createdCollectionKeys?: string[];
    };

export interface ApprovalProposal {
  id: string;
  kind: ApprovalProposalKind;
  title: string;
  summary: string;
  status: ApprovalProposalStatus;
  /** Target Zotero library ID (My Library or Group Library) captured when the proposal was staged */
  libraryID?: number;
  items: ProposedPdfAnnotationItem[];
  metadataDiffs?: ProposedMetadataDiff[];
  tagDiffs?: ProposedTagDiff[];
  collectionDiffs?: ProposedCollectionDiff[];
  noteCreate?: ProposedNoteCreate;
  noteEdit?: ProposedNoteEdit;
  paperImports?: ProposedPaperImport[];
  fileAttach?: ProposedFileAttachment;
  readToolCall?: ProposedReadToolCall;
  mcpToolCall?: ProposedMcpToolCall;
  undoSnapshot?: ProposalUndoSnapshot;
  createdAnnotationKeys?: string[];
  createdAnnotationIds?: number[];
  appliedCount?: number;
  /** True when this proposal was auto-committed according to the user's Agent Approval settings */
  autoApplied?: boolean;
  /** Optional live progress label while `status === "applying"` (e.g. PDF download progress) */
  applyingProgress?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ClarificationOption {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface ClarificationQuestion {
  id: string;
  header: string;
  question: string;
  options: ClarificationOption[];
  multiSelect: boolean;
  allowOther: boolean;
}

export interface ClarificationAnswer {
  questionId: string;
  selectedLabels: string[];
  otherText?: string;
}

export type ClarificationStatus = "pending" | "answered" | "skipped" | "cancelled";

export interface ClarificationRequest {
  id: string;
  requestId: string;
  title: string;
  questions: ClarificationQuestion[];
  status: ClarificationStatus;
  answers?: ClarificationAnswer[];
  createdAt: number;
  updatedAt: number;
}

export type InboundMcpMode = "disabled" | "read-only" | "additive" | "ask-for-approval";

export interface InboundMcpStatus {
  mode: InboundMcpMode;
  endpointUrl: string;
  listening: boolean;
  clientConfigSnippet: string;
  toolCount?: number;
  protocolVersion?: string;
}

export interface InboundMcpTestResult {
  ok: boolean;
  endpointUrl: string;
  protocolVersion?: string;
  toolCount?: number;
  latencyMs?: number;
  message: string;
}

export type McpTransportType = "http" | "stdio";
export type McpSafetyPolicy = "ask" | "auto-read" | "auto-write" | "trusted";

export interface McpDiscoveredTool {
  name: string;
  qualifiedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnlyHint?: boolean;
}

export type McpAuthMode = "token" | "oauth";
export type McpOAuthStatus = "none" | "pending" | "connected" | "expired" | "error";

export interface ExternalMcpServerConfig {
  id: string;
  name: string;
  transport: McpTransportType;
  enabled: boolean;
  safetyPolicy: McpSafetyPolicy;
  /** Streamable HTTP / SSE endpoint URL (when transport === "http") */
  url?: string;
  customHeaders?: Record<string, string>;
  /** Authentication mode for HTTP MCP servers (`"token"` default | `"oauth"` browser OAuth 2.1) */
  authMode?: McpAuthMode;
  /** Optional pre-registered OAuth client_id (leave blank to use RFC 7591 Dynamic Client Registration) */
  oauthClientId?: string;
  /** Optional space-separated OAuth scopes override */
  oauthScopes?: string;
  /** Optional manual OAuth authorization endpoint override */
  oauthAuthorizationUrl?: string;
  /** Optional manual OAuth token endpoint override */
  oauthTokenUrl?: string;
  /** Local stdio executable & arguments (when transport === "stdio") */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface ExternalMcpServerSummary extends ExternalMcpServerConfig {
  hasAuthToken: boolean;
  hasOAuthTokens?: boolean;
  hasOAuthClientSecret?: boolean;
  oauthStatus?: McpOAuthStatus;
  oauthExpiresAt?: number;
  oauthScope?: string;
  oauthIssuer?: string;
  /** True when the remote MCP server returned HTTP 401 requesting OAuth authentication */
  oauthAuthRequired?: boolean;
  /** Live loopback callback URI served by Zotero's built-in HTTP server */
  oauthRedirectUri?: string;
  health: "idle" | "connected" | "error";
  lastError?: string;
  tools: McpDiscoveredTool[];
}

export interface ExternalMcpSaveInput {
  server: ExternalMcpServerConfig;
  /** Undefined = preserve saved token; "" = clear; non-empty = save in Services.logins */
  authToken?: string;
  /** Undefined = preserve saved OAuth client secret; "" = clear; non-empty = save in Services.logins */
  oauthClientSecret?: string;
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

export type SkillOutputMode = "chat" | "note_insert" | "note_replace";

export type SkillRibbonLayout = "scroll" | "wrap";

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
  /** Curated hex accent color for Quick Skill Ribbon & badges (e.g. "#4F46E5") */
  color?: string;
  /** Explicit sort rank for Quick Skill Ribbon & Settings list (lower values appear first) */
  position?: number;
  /** Pin this skill to the persistent Quick Skill Ribbon above the composer (FR-47.1) */
  pinnedToRibbon?: boolean;
  /** Run in isolated single-turn mode omitting prior chat history (FR-47.2) */
  isolated?: boolean;
  /** Optional safe keyword list or bounded regex literal (`/pattern/i`) for transparent auto-triggering (FR-47.3) */
  autoTrigger?: string;
  /** Target output mode directive (`chat` default; `note_insert` / `note_replace` for note drafting) */
  outputMode?: SkillOutputMode;
  /** Enable Smart Context Fallback Cascade when invoked with no explicit text (FR-49.3) */
  fallbackContext?: boolean;
  /** Opt-in: allow Smart Context Fallback Cascade to fall back to OS clipboard text (FR-49.3) */
  fallbackAllowClipboard?: boolean;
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
  serverId?: string;
  serverName?: string;
  color?: string;
  isolated?: boolean;
  autoTriggered?: boolean;
}

export interface AttachedSlashCommand {
  id: string;
  kind: "skill" | "tool" | "mcp";
  trigger: string;
  label: string;
  badge?: string;
  skillId?: string;
  toolName?: string;
  serverId?: string;
  serverName?: string;
  color?: string;
  isolated?: boolean;
  autoTriggered?: boolean;
}

export interface EcosystemStateSnapshot {
  inboundMcp: InboundMcpStatus;
  externalMcpServers: ExternalMcpServerSummary[];
  /** Loopback OAuth callback URI served by Zotero's built-in local HTTP server */
  mcpOAuthRedirectUri?: string;
  webSearch: WebSearchConfigSummary;
  webAiHandoff?: WebAiHandoffConfig;
  fieldPulse?: FieldPulseStatusSummary;
  codeBridge?: {
    hasGitHubToken: boolean;
  };
  bilingualReader?: BilingualReaderConfigSummary;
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
  /** Human-readable provider + model label that generated this matrix (e.g. `Claude · Sonnet 4.6`) */
  modelLabel?: string;
  columns: ExtractionColumn[];
  rows: ExtractionRow[];
  running: boolean;
  completedCount: number;
  totalCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ExtractionHistorySummary {
  id: string;
  title: string;
  sourceLabel: string;
  modelLabel?: string;
  paperCount: number;
  completedCount: number;
  columnCount: number;
  columnNames: string[];
  citationCount: number;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  running?: boolean;
}

export interface ExtractionSourceOption {
  id: string;
  kind: "collection" | "selected" | "active";
  key?: string;
  label: string;
  paperCount: number;
}

export interface ExtractionPaperItem {
  itemKey: string;
  title: string;
  authorsSummary: string;
  year?: string;
  venue?: string;
  tags: string[];
  /** Direct + ancestor Zotero collection keys so selecting a parent collection matches nested papers */
  collectionKeys: string[];
  hasPdf: boolean;
  attachmentKey?: string;
  isZoteroSelected?: boolean;
  isActivePaper?: boolean;
}

export interface ExtractionCatalogSnapshot {
  papers: ExtractionPaperItem[];
  sources: ExtractionSourceOption[];
  selectedItemKeys: string[];
  activeItemKey?: string | null;
  totalLibraryCount: number;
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
  /** Optional expanded collection + descendant subcollection keys for hierarchical filtering */
  collectionKeys?: string[];
  dateFrom?: string;
  dateTo?: string;
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  limit?: number;
}

export interface AnnotationSearchResult {
  annotationKey: string;
  itemKey: string;
  libraryID?: number;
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
  rects?: Array<[number, number, number, number]>;
  sortIndex?: string;
  text: string;
  comment: string;
  tags: string[];
  dateModified: string;
  isExternal?: boolean;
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
  /** Optional expanded collection + descendant subcollection keys for hierarchical filtering */
  collectionKeys?: string[];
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

export interface CodeExecutionDetail {
  language?: string;
  code?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  outcome?: string;
}

export interface ToolActivityRecord {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  summary?: string;
  /** Structured code & console output captured from server-side Code Execution / Code Interpreter runs */
  codeExecution?: CodeExecutionDetail;
  /** Present when an external MCP tool failed due to expired/revoked OAuth session (FR-22.2) */
  oauthReconnect?: McpOAuthReconnectInfo;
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
  | {
      type: "sandbox_file";
      /** Provider-hosted file ID returned by Anthropic Files API for `container_upload` blocks (FR-14.1) */
      fileId: string;
      filename: string;
      mimeType: string;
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
  /** Stable asset ID assigned by host so UI & background saves produce identical `media_ref` entries */
  assetId?: string;
  mimeType: string;
  dataBase64: string;
  caption?: string;
  /** Provider profile name used to generate this image (e.g. "OpenAI", "Google") */
  provider?: string;
  /** Exact model ID used to generate this image (e.g. "gpt-image-1.5", "gemini-2.5-flash-image") */
  model?: string;
}

export interface GeneratedAudioOutput {
  assetId?: string;
  mimeType: string;
  dataBase64: string;
  transcript?: string;
}

export interface GeneratedFileOutput {
  /** Stable asset ID assigned by host so UI & background saves produce identical `file_ref` entries */
  assetId?: string;
  name: string;
  mimeType: string;
  kind: "pdf" | "text" | "binary";
  dataBase64: string;
  byteSize: number;
  /** Optional UTF-8 preview text for text/code/CSV/JSON files */
  textContent?: string;
  provider?: string;
  model?: string;
}

export interface PendingMediaBlob {
  assetId: string;
  mimeType: string;
  dataBase64: string;
  caption?: string;
  provider?: string;
  model?: string;
}

export type XRayKind = "equation" | "figure";

export interface XRaySymbolDefinition {
  id: string;
  /** Raw LaTeX token or concise symbol name (e.g. `\\beta_t`, `\\mathcal{L}_{\\text{reg}}`) */
  symbol: string;
  /** Optional KaTeX-safe display LaTeX (defaults to `symbol` when omitted) */
  displayLatex?: string;
  /** Short human-readable label (e.g. "Noise schedule variance") */
  name: string;
  /** Plain-language role & intuition in this equation or figure */
  role: string;
  /** Mathematical type, tensor dimensions, units, or domain/range when stated */
  mathType?: string;
  /** 1-based PDF page number where this symbol is defined or first introduced */
  pageNumber?: number;
  /** Verbatim defining snippet from the paper */
  quoteSnippet?: string;
  /** True when the page anchor / defining quote was verified against the PDF text index */
  verified?: boolean;
  /** Resolved clickable PDF jump anchor */
  citation?: CitationAnchor;
}

export interface XRayCalloutPin {
  id: string;
  /** 1-based badge number displayed on the image pin and list */
  number: number;
  /** Normalized horizontal position [0..1] across the cropped image width */
  x: number;
  /** Normalized vertical position [0..1] across the cropped image height */
  y: number;
  /** Component, subplot, layer, or trend line label */
  label: string;
  /** Concise explanation of this region/component/trend */
  explanation: string;
  /** 1-based PDF page number where this component or result is discussed */
  pageNumber?: number;
  /** Verbatim quote from the paper describing this element */
  quoteSnippet?: string;
  /** True when validated against the PDF text index */
  verified?: boolean;
  /** Resolved clickable PDF jump anchor */
  citation?: CitationAnchor;
}

export interface XRayDerivationStep {
  step: number;
  title: string;
  explanation: string;
  latex?: string;
}

export interface XRayAnalysisPayload {
  id: string;
  kind: XRayKind;
  title: string;
  sourcePageNumber?: number;
  itemKey?: string;
  attachmentKey?: string;
  paperTitle?: string;
  authorYear?: string;
  /** Synced `_ai_chat_media` asset ID for the cropped equation/figure image (never raw base64 in JSON) */
  imageAssetId?: string;
  imageMimeType?: string;
  pdfCropRef?: {
    attachmentKey: string;
    pageIndex: number;
    rect: [number, number, number, number];
  };
  /** Extracted clean LaTeX for Equation mode (or optional primary equation inside a figure) */
  latex?: string;
  /** 1–2 sentence plain-language overview */
  summary: string;
  /** Intuitive explanation of why this equation/component exists */
  intuition: string;
  /** Counterfactual / ablation intuition: what breaks if this term or module is removed */
  whatBreaksIfRemoved?: string;
  symbols: XRaySymbolDefinition[];
  derivationSteps?: XRayDerivationStep[];
  callouts: XRayCalloutPin[];
  /** Deduplicated verified PDF jump anchors referenced by this X-Ray card */
  verificationRefs: CitationAnchor[];
  /** Suggested ready-to-run follow-up prompt for Python Code Execution simulation / plotting */
  simulationPrompt?: string;
  canSimulateInPython?: boolean;
  mode: "vision" | "text-fallback";
  model?: string;
  providerName?: string;
  createdAt: number;
}

export type XRayProgressPhase = "extracting" | "locating" | "analyzing" | "verifying";

export interface XRayPrivacyBlocked {
  providerId: string;
  providerName: string;
  model: string;
  reason: "protected_item" | "protected_collection" | "metadata_ambiguous";
  matches: PrivacyMatchDetail[];
  localProviders: Array<{
    id: string;
    name: string;
    model: string;
    supportsVision?: boolean;
  }>;
}

export interface XRayRunRequest {
  requestId: string;
  storeKey: string;
  sessionId: string;
  nodeId: string;
  kindHint?: "auto" | XRayKind;
  image?: {
    mimeType: string;
    dataBase64: string;
    name: string;
    assetId?: string;
    pdfCropRef?: {
      attachmentKey: string;
      pageIndex: number;
      rect: [number, number, number, number];
    };
  };
  selectedText?: string;
  userPrompt?: string;
  sourcePageNumber?: number;
  itemKey?: string;
  libraryID?: number;
  overrideProviderId?: string;
  overrideModel?: string;
}

/**
 * Multimodal content parts persisted inside ChatNode.parts (FR-2.2 & FR-2.4).
 * Raw base64 strings are NEVER stored inside persisted chat JSON — binary assets live
 * as synced Zotero child attachments (`_ai_chat_media`) referenced via `media_ref`.
 */
export type ContentPart =
  | { type: "markdown"; text: string }
  | {
      type: "media_ref";
      assetId: string;
      mimeType: string;
      caption?: string;
      provider?: string;
      model?: string;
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
    }
  | {
      type: "file_ref";
      assetId: string;
      name: string;
      mimeType: string;
      kind: "pdf" | "text" | "binary";
      byteSize?: number;
      /** Persisted UTF-8 text content for text/code/data attachments (capped for Zotero sync safety) */
      textContent?: string;
      /** Provider profile name for assistant/code-execution-generated files */
      provider?: string;
      /** Exact model ID for assistant/code-execution-generated files */
      model?: string;
      /** Distinguishes user-attached files from assistant/code-execution outputs */
      source?: "user" | "assistant";
    }
  | {
      type: "xray_card";
      payload: XRayAnalysisPayload;
    }
  | {
      type: "paper_diff_card";
      payload: PaperDiffPayload;
    }
  | {
      type: "research_gaps_card";
      payload: ResearchGapsPayload;
    }
  | {
      type: "preprint_upgrade_card";
      payload: PreprintUpgradePayload;
    }
  | {
      type: "reading_queue_card";
      payload: ReadingQueuePayload;
    }
  | {
      type: "guided_read_card";
      payload: GuidedReadPayload;
    }
  | {
      type: "reading_path_card";
      payload: ReadingPathPayload;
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
  | "unsupported_sampling"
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
  /** Ephemeral UI-only hydrated generated files (stripped before writing JSON; stored as file_ref + synced attachments) */
  ephemeralFiles?: GeneratedFileOutput[];
  toolActivities?: ToolActivityRecord[];
  /** Preview-first mutating tool proposals rendered inline as Approval Cards (FR-5.1 & FR-7.1) */
  proposals?: ApprovalProposal[];
  /** Interactive agent clarification questions rendered inline mid-turn */
  clarifications?: ClarificationRequest[];
  /** Grounded Cross-Paper Contradiction & Consensus Radar report rendered as interactive cards (Epic 19) */
  contradictionRadar?: ContradictionRadarReport;
  /** Quantitative Math & Table Audit report rendered as an interactive audit card (Epic 27) */
  mathAudit?: MathTableAuditReport;
  /** Synthesized Toy Reproduction Lab Jupyter Notebook (.ipynb) card (Epic 27) */
  toyRepro?: ToyReproNotebookPayload;
  /** Paper <-> Official Code Repository Companion report rendered as an interactive card (Epic 34) */
  codeBridge?: CodeBridgeReport;
  /** Hybrid Zotero + Web Autonomous Deep Research report rendered as an interactive card (Epic 36) */
  deepResearch?: DeepResearchReport;
  usage?: TokenUsage;
  error?: string;
  errorCode?: ProviderErrorCode;
  errorAction?: ProviderErrorAction;
  citations?: CitationAnchor[];
  attachedQuotes?: AttachedQuoteItem[];
  /** Zotero @ mentions (papers, PDFs, notes, collections, tags) attached to this user turn */
  attachedMentions?: AttachedMentionContext[];
  /** Research skills (/skill) or external MCP tools explicitly requested by the user on this turn */
  attachedCommands?: AttachedSlashCommand[];
  /** Marks a turn executed in isolated single-turn mode (prior chat turns omitted from prompt) */
  isolated?: boolean;
  /** Provenance indicator when Smart Context Fallback resolved context automatically (FR-49.3) */
  contextSource?: ContextSourceProvenance;
  /** Saved inline Side Question / Explain threads anchored to highlighted excerpts of this reply */
  sideQuestions?: SavedSideQuestionThread[];
  /** Whether the user starred/pinned this turn as a key finding (FR-23.3) */
  pinned?: boolean;
  /** Timestamp of the latest pin/unpin toggle on this turn (for conflict-free cross-device merge) */
  pinnedUpdatedAt?: number;
  model?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatSession {
  id: string;
  title: string;
  /** Timestamp of the most recent explicit user title rename (for deterministic cross-device merge) */
  titleUpdatedAt?: number;
  scope: ChatScope;
  /** Whether the user pinned this chat session in this paper's (or workspace's) history */
  pinned?: boolean;
  /** Timestamp when this session was pinned (used to order multiple pinned sessions) */
  pinnedAt?: number;
  /** Timestamp of the most recent pin/unpin toggle (for deterministic cross-device merge) */
  pinUpdatedAt?: number;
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
  /**
   * Session deletion tombstones (`sessionId -> deletedAtMs`) so deleting a chat session on one
   * device propagates reliably across multi-device merges without resurrecting deleted sessions.
   */
  deletedSessions?: Record<string, number>;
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
  /** Official GitHub or Hugging Face code repository detected synchronously from paper metadata (Epic 34) */
  detectedCodeRepo?: DetectedCodeRepo | null;
  /** Currently selected PDF annotation(s) inside Zotero PDF Reader (FR-49.2) */
  selectedAnnotations?: SelectedAnnotationSnapshot[];
}

export const BRIDGE_CHANNEL = "prism-sidebar-bridge";

export interface ThemeSnapshot {
  colorScheme: "light" | "dark";
  vars: Record<string, string>;
}

export type StreamStatusPhase =
  | "preparing_context"
  | "uploading_pdf"
  | "uploading_files"
  | "discovering_mcp"
  | "connecting_model"
  | "preparing_tools";

export interface ActiveStreamSnapshot {
  requestId: string;
  storeKey: string;
  sessionId: string;
  assistantNodeId: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
  statusPhase?: StreamStatusPhase | null;
  isReasoningActive: boolean;
  accumulatedReasoningMs: number;
  activeReasoningSegmentStartAt: number | null;
}

export interface SandboxMountCandidate {
  assetId: string;
  name: string;
  mimeType: string;
  kind: "pdf" | "text" | "binary";
  byteSize: number;
  /** Optional raw base64 payload (hydrated in UI memory or attached on current turn) */
  dataBase64?: string;
  /** Optional UTF-8 text payload fallback when no binary blob was stored separately */
  textContent?: string;
  source: "user" | "assistant";
}

export interface ChatStreamRequest {
  requestId: string;
  providerId: string;
  scope: ChatScope;
  storeKey?: string;
  sessionId?: string;
  userNodeId?: string;
  assistantNodeId?: string;
  reasoningEffort?: ReasoningEffort;
  /** Optional per-turn sampling override (FR-50.1) */
  sampling?: SamplingParameters;
  includeActivePaper: boolean;
  attachedQuotes: AttachedQuoteItem[];
  attachedMentions?: AttachedMentionContext[];
  attachedFiles?: AttachedExternalFile[];
  /** Multi-turn user-uploaded and assistant-generated data files eligible for provider sandbox mounting (FR-14.1 & FR-14.3) */
  sandboxFiles?: SandboxMountCandidate[];
  activeSkillIds?: string[];
  /** When true, omits prior conversation turns and executes against active context + current turn only */
  isolated?: boolean;
  preferredToolNames?: string[];
  preferredMcpServerIds?: string[];
  messages: LlmChatMessage[];
}

export interface CompactContextRequest {
  requestId: string;
  providerId: string;
  messages: LlmChatMessage[];
  /** Effective active prompt token cap so compaction can size its summary target tightly */
  maxContextTokens?: number;
}

export type PdfOcrReason = "scanned" | "garbled_math";

export interface PdfPageQualityEntry {
  pageNumber: number;
  charCount: number;
  nonSpaceChars: number;
  replacementRatio: number;
  cidGlyphCount: number;
  controlNoiseRatio: number;
  avgTokenCoherence: number;
  status: "ok" | "scanned" | "garbled_math";
}

export interface PdfTextLayerQualityReport {
  needsOcr: boolean;
  reason?: PdfOcrReason;
  totalPages: number;
  inspectedPages: number;
  flaggedPages: number[];
  scannedPages: number[];
  garbledPages: number[];
  elapsedMs: number;
  pageDetails: PdfPageQualityEntry[];
}

export interface OcrLayoutBlock {
  /** Normalized `[x0, y0, x1, y1]` page coordinates in `0..1000` (origin top-left). */
  bbox: [number, number, number, number];
  text: string;
}

export interface OcrTextLine {
  text: string;
  /** Normalized `[x0, y0, x1, y1]` line bounding box in `0..1000` (origin top-left). */
  bbox: [number, number, number, number];
}

export interface CachedOcrPage {
  pageNumber: number;
  text: string;
  /** Ink-aligned selectable text lines for embedding into the searchable PDF layer. */
  lines?: OcrTextLine[];
  /** Optional raw Vision LLM layout blocks preserved for re-alignment. */
  blocks?: OcrLayoutBlock[];
  updatedAt: number;
}

export interface PdfOcrCacheRecord {
  version: 1;
  attachmentKey: string;
  itemKey?: string;
  fileMtime: number;
  fileSize: number;
  model: string;
  providerId?: string;
  providerName?: string;
  totalPages: number;
  pages: Record<string, CachedOcrPage>;
  /** 1-based page numbers whose invisible selectable PDF text layer has been embedded. */
  embeddedPages?: number[];
  updatedAt: number;
}

export interface PdfOcrLocalVisionOption {
  profileId: string;
  providerName: string;
  model: string;
}

export interface PdfOcrStatusSnapshot {
  itemKey: string;
  attachmentKey: string;
  paperTitle?: string;
  totalPages: number;
  needsOcr: boolean;
  reason?: PdfOcrReason;
  flaggedPages: number[];
  cachedPageCount: number;
  isComplete: boolean;
  /** Number of OCR'd pages whose invisible selectable text layer is embedded in the PDF. */
  embeddedPageCount?: number;
  /** True while writing the searchable invisible text layer into the PDF & reloading reader. */
  embeddingInProgress?: boolean;
  model?: string;
  providerName?: string;
  updatedAt?: number;
  jobState: "idle" | "running" | "paused" | "cancelled" | "error";
  currentPage?: number;
  targetTotalPages?: number;
  completedInRun?: number;
  error?: string;
  privacyBlocked?: {
    providerName: string;
    model: string;
    matches: PrivacyMatchDetail[];
    localVisionOptions: PdfOcrLocalVisionOption[];
  };
  resolvedVisionLabel?: string;
  resolvedVisionIsLocal?: boolean;
  estimatedCostUsd?: number;
  /** Signals the UI to open the confirmation/options popover (e.g. from `/ocr` or Library right-click) */
  requestConfirm?: boolean;
}

export interface PrismPaperBrief {
  version: 1;
  itemKey: string;
  problem: string;
  method: string;
  keyResults: string[];
  limitations: string;
  generatedAt: number;
  model: string;
  providerName?: string;
  language: string;
  sourceHash: string;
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
      autoCompactThresholdPct?: number;
      skillRibbonVisible?: boolean;
      skillRibbonLayout?: SkillRibbonLayout;
      enableItemPaneBrief?: boolean;
      autoGenerateBriefOnSelect?: boolean;
      sendWhileStreamingMode?: SendWhileStreamingMode;
      enableProviderNativeTools?: boolean;
      enablePromptCaching?: boolean;
      excludeReferencesFromRag?: boolean;
      autoTaskRouting?: boolean;
      researchPersona?: ResearchPersonaConfig;
      collectionMemory?: CollectionMemoryStore;
      libraryCollections?: LibraryCollectionOption[];
      uiLocale?: UiLocalePreference;
      zoteroLocale?: string;
      starterPrompts?: StarterPromptItem[];
      libraryActions?: LibraryContextActionsConfig;
      tagTaxonomy?: TagTaxonomyConfig;
      monthlySpendAlertUsd?: number;
      privacyGuard?: PrivacyGuardConfig;
      agentApprovalPolicy?: AgentApprovalPolicyConfig;
      spendDashboard?: SpendDashboardSnapshot;
      updateState?: UpdateCheckState;
      feedbackMeta?: FeedbackMetaSnapshot;
      hasCompletedTour?: boolean;
      toggleShortcut?: string;
      pinnedModels?: PinnedModelRoute[];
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
      autoCompactThresholdPct?: number;
      skillRibbonVisible?: boolean;
      skillRibbonLayout?: SkillRibbonLayout;
      enableItemPaneBrief?: boolean;
      autoGenerateBriefOnSelect?: boolean;
      sendWhileStreamingMode?: SendWhileStreamingMode;
      enableProviderNativeTools?: boolean;
      enablePromptCaching?: boolean;
      excludeReferencesFromRag?: boolean;
      autoTaskRouting?: boolean;
      researchPersona?: ResearchPersonaConfig;
      collectionMemory?: CollectionMemoryStore;
      libraryCollections?: LibraryCollectionOption[];
      uiLocale?: UiLocalePreference;
      zoteroLocale?: string;
      starterPrompts?: StarterPromptItem[];
      libraryActions?: LibraryContextActionsConfig;
      tagTaxonomy?: TagTaxonomyConfig;
      monthlySpendAlertUsd?: number;
      privacyGuard?: PrivacyGuardConfig;
      agentApprovalPolicy?: AgentApprovalPolicyConfig;
      spendDashboard?: SpendDashboardSnapshot;
      updateState?: UpdateCheckState;
      feedbackMeta?: FeedbackMetaSnapshot;
      hasCompletedTour?: boolean;
      toggleShortcut?: string;
      pinnedModels?: PinnedModelRoute[];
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
      type: "host:feedbackResult";
      result: FeedbackSubmitResult;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:diagnosticsReport";
      report: DiagnosticsReportSnapshot;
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
      statusPhase?: StreamStatusPhase | null;
      textDelta?: string;
      reasoningDelta?: string;
      /** Replaces the node's accumulated reasoning with committed prior-step reasoning when a dropped attempt auto-retries. */
      resetReasoning?: string;
      /** Removes uncommitted server-tool activity IDs from a dropped attempt when auto-retrying. */
      removeToolActivityIds?: string[];
      reasoningStarted?: boolean;
      reasoningEnded?: boolean;
      image?: GeneratedImageOutput;
      audio?: GeneratedAudioOutput;
      file?: GeneratedFileOutput;
      toolActivity?: ToolActivityRecord;
      proposal?: ApprovalProposal;
      clarification?: ClarificationRequest;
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
      /** When true, the host already persisted the finalized stream so UI skips duplicate saves. */
      hostPersisted?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:streamError";
      requestId: string;
      error: string;
      code?: ProviderErrorCode;
      action?: ProviderErrorAction;
      /** When true, the host already persisted the error turn so UI skips duplicate saves. */
      hostPersisted?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:mediaAssetsLoaded";
      storeKey: string;
      mediaDataUrls: Record<string, string>;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:compactResult";
      requestId: string;
      ok: boolean;
      summary?: string;
      opaqueCompactionPayload?: string;
      tokensAfter?: number;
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
      sourceKind?: "reader" | "assistant" | "annotation";
      annotationKey?: string;
      annotationColor?: string;
      annotationType?: string;
      comment?: string;
      autoPrompt?: string;
      focusInput?: boolean;
      sendImmediately?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:clipboardResult";
      requestId?: string;
      mode?: "attach" | "preview";
      snapshot: ClipboardSnapshot;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:turnContextSource";
      requestId: string;
      storeKey: string;
      sessionId: string;
      userNodeId: string;
      contextSource: ContextSourceProvenance;
      clipboardRedacted?: boolean;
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
      annotationKey?: string;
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
      type: "host:downloadImageResult";
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:downloadFileResult";
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:proposalUpdated";
      proposal: ApprovalProposal;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:proposalAttached";
      storeKey: string;
      sessionId: string;
      nodeId: string;
      proposal: ApprovalProposal;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:ocrStatusUpdated";
      status: PdfOcrStatusSnapshot | null;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:ocrExportResult";
      ok: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:clarificationUpdated";
      clarification: ClarificationRequest;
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
      type: "host:inboundMcpTestResult";
      result: InboundMcpTestResult;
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
      type: "host:mcpOAuthResult";
      serverId: string;
      ok: boolean;
      status: McpOAuthStatus;
      message: string;
      toolCount?: number;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:webAiHandoffResult";
      ok: boolean;
      target: WebAiTargetId;
      message: string;
      blockedByPrivacy?: boolean;
      revealedPdf?: boolean;
      clipboardCopied?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:skillBackupResult";
      ok: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runSkill";
      skillId: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionSources";
      sources: ExtractionSourceOption[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionCatalog";
      catalog: ExtractionCatalogSnapshot;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openExtractionPreset";
      selectionMode?: "selected" | "active" | "keep";
      preselectedItemKeys?: string[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionViewerInit";
      table: ExtractionTableState | null;
      summaries: ExtractionHistorySummary[];
      viewMode?: "rows" | "columns";
      showInlineQuotes?: boolean;
      expandAllCells?: boolean;
      compactDensity?: boolean;
      filterQuery?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionUpdated";
      table: ExtractionTableState;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:extractionHistory";
      summaries: ExtractionHistorySummary[];
      activeTableId?: string | null;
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
      type: "host:runLibraryAction";
      actionId: string;
      label: string;
      prompt: string;
      skillId?: string;
      sendImmediately: boolean;
      targetStoreKey: string;
      mentions: MentionCandidate[];
      totalSelected: number;
      cappedAt: number;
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
      type: "host:chatHistoryOverview";
      requestId?: string;
      query: string;
      filter: ChatHistoryAttachmentFilter;
      sortBy: ChatHistorySortBy;
      overview: ChatHistoryOverview;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:historyActionResult";
      ok: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openHistoryPreset";
      filter?: ChatHistoryAttachmentFilter;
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
      type: "host:launchPluginTour";
      mode?: "welcome" | "tour";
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
      anchorId?: string;
      openAddLibraryAction?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:visualPreviewData";
      payload: VisualPreviewPayload;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:focusInput";
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openInChatFind";
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:graphCatalogLoaded";
      catalog: CitationGraphCatalogSnapshot;
      initialSeedItemKeys: string[];
      initialMode?: CitationGraphMode;
      autoBuild?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:graphBuildProgress";
      requestId: string;
      phase: string;
      completed: number;
      total: number;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:graphBuildResult";
      requestId: string;
      ok: boolean;
      graph?: CitationGraphData;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:graphNodeDetails";
      requestId: string;
      nodeId: string;
      brief?: PrismPaperBrief | null;
      abstractText?: string;
      collectionKeys?: string[];
      collectionNames?: string[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:graphImportProposal";
      requestId: string;
      proposal?: ApprovalProposal;
      nodeIdBySpecId?: Record<string, string>;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:graphImportCommitted";
      requestId: string;
      proposal: ApprovalProposal;
      importedNodes: Array<{
        nodeId: string;
        itemKey: string;
        collectionKeys?: string[];
        collectionNames?: string[];
      }>;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:graphImportUndone";
      requestId: string;
      proposal: ApprovalProposal;
      revertedNodeIds: string[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:contradictionRadarProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: "resolving" | "extracting" | "synthesizing" | "grounding" | "done";
      completed: number;
      total: number;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:contradictionRadarResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      report?: ContradictionRadarReport;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: {
        providerId?: string;
        providerName: string;
        model: string;
        reason?: "protected_item" | "protected_collection" | "metadata_ambiguous";
        matches: PrivacyMatchDetail[];
        localProviders: Array<{ id: string; name: string; model: string }>;
      };
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:contradictionDraftResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      reportId: string;
      ok: boolean;
      draft?: ContradictionRadarDraft;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:contradictionExportResult";
      requestId: string;
      ok: boolean;
      format: ContradictionRadarExportFormat;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runContradictionRadarPreset";
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusQuery?: string;
      sourceLabel?: string;
      matrixHints?: ContradictionRadarMatrixHint[];
      targetStoreKey: string;
      mentions: MentionCandidate[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:pinnedModels";
      pinnedModels: PinnedModelRoute[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openPaperTriagePreflight";
      preflight: PaperTriagePreflightPayload;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:paperTriageProgress";
      progress: PaperTriageProgress;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:paperTriageComplete";
      result: PaperTriageResultPayload;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:launchHighlightsOutline";
      prompt: string;
      sourceLabel: string;
      highlightCount: number;
      paperCount: number;
      targetStoreKey: string;
      mentions: MentionCandidate[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:sideQuestionDelta";
      requestId: string;
      delta?: string;
      reasoningDelta?: string;
      reasoningStarted?: boolean;
      reasoningEnded?: boolean;
      resetReasoning?: string;
      removeToolActivityIds?: string[];
      statusPhase?: StreamStatusPhase | null;
      toolActivity?: ToolActivityRecord;
      proposal?: ApprovalProposal;
      clarification?: ClarificationRequest;
      image?: GeneratedImageOutput;
      file?: GeneratedFileOutput;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:sideQuestionDone";
      requestId: string;
      finalText: string;
      reasoning?: string;
      reasoningEffort?: ReasoningEffort;
      reasoningDurationMs?: number;
      toolActivities?: ToolActivityRecord[];
      proposals?: ApprovalProposal[];
      clarifications?: ClarificationRequest[];
      ephemeralImages?: GeneratedImageOutput[];
      ephemeralFiles?: GeneratedFileOutput[];
      citations?: CitationAnchor[];
      model?: string;
      usage?: TokenUsage;
      aborted?: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:sideQuestionError";
      requestId: string;
      error: string;
      privacyBlocked?: SideQuestionPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:startXRayFromReader";
      mimeType?: string;
      dataBase64?: string;
      name?: string;
      caption?: string;
      annotationKey?: string;
      pdfCropRef?: {
        attachmentKey: string;
        pageIndex: number;
        rect: [number, number, number, number];
      };
      selectedText?: string;
      pageNumber?: number | null;
      itemKey?: string | null;
      kindHint?: "auto" | XRayKind;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:xrayProgress";
      requestId: string;
      nodeId: string;
      phase: XRayProgressPhase;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:xrayResult";
      requestId: string;
      nodeId: string;
      ok: boolean;
      payload?: XRayAnalysisPayload;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      aborted?: boolean;
      error?: string;
      privacyBlocked?: XRayPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesInitContext";
      context: SlidesStudioInitContext;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesSourcePapersSearchResult";
      requestId: string;
      papers: SlideSourcePaperMeta[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesPlanResult";
      requestId: string;
      ok: boolean;
      plan?: SlideDeckPlan;
      figures?: SlideFigureCandidate[];
      sourcePapers?: SlideSourcePaperMeta[];
      visionInspectedFigures?: number;
      reasoning?: string;
      steps?: SlideAgentStepRecord[];
      aborted?: boolean;
      error?: string;
      privacyBlocked?: SlidesPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesProgress";
      requestId: string;
      phase: SlidesStudioProgressPhase;
      detail?: string;
      percent?: number;
      steps?: SlideAgentStepRecord[];
      reasoningDelta?: string;
      planPreview?: SlideDeckPlan;
      critiquePreview?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesDeckResult";
      requestId: string;
      ok: boolean;
      deck?: PrismSlideDeck;
      aborted?: boolean;
      error?: string;
      privacyBlocked?: SlidesPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesSingleRegenResult";
      requestId: string;
      slideId: string;
      ok: boolean;
      slide?: SlideItem;
      qualityReport?: SlideDesignQualityReport;
      error?: string;
      privacyBlocked?: SlidesPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesAgentEvent";
      requestId: string;
      phase: "reading" | "thinking" | "tooling" | "applying";
      detail?: string;
      reasoningDelta?: string;
      toolActivity?: SlideAgentToolActivity;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesAgentResult";
      requestId: string;
      ok: boolean;
      reply?: string;
      reasoning?: string;
      toolActivities?: SlideAgentToolActivity[];
      deck?: PrismSlideDeck;
      actions?: SlideDeckAgentActionSummary[];
      focusSlideIndex?: number;
      durationMs?: number;
      aborted?: boolean;
      error?: string;
      privacyBlocked?: SlidesPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesPageRenderResult";
      requestId: string;
      ok: boolean;
      itemKey: string;
      pageNumber: number;
      totalPages: number;
      dataUrl?: string;
      width?: number;
      height?: number;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesFigureCropResult";
      requestId: string;
      ok: boolean;
      figure?: SlideFigureCandidate;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesAutoDetectFiguresResult";
      requestId: string;
      ok: boolean;
      itemKey: string;
      pageNumber: number;
      totalPages: number;
      pageDataUrl?: string;
      figures: SlideFigureCandidate[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesHistoryList";
      history: SlideDeckHistorySummary[];
      loadedDeck?: PrismSlideDeck;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesExportResult";
      requestId: string;
      format: SlideExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:slidesSaveZoteroProposal";
      requestId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:benchmarkInitContext";
      context: BenchmarkInitContext;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:benchmarkSourcePapersSearchResult";
      requestId: string;
      papers: BenchmarkSourcePaperMeta[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:benchmarkProgress";
      requestId: string;
      phase: BenchmarkProgressPhase;
      completed: number;
      total: number;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:benchmarkResult";
      requestId: string;
      ok: boolean;
      dataset?: BenchmarkExplorerDataset;
      aborted?: boolean;
      error?: string;
      privacyBlocked?: BenchmarkPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:benchmarkHistoryList";
      history: BenchmarkHistorySummary[];
      loadedDataset?: BenchmarkExplorerDataset;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:benchmarkExportResult";
      requestId: string;
      format: BenchmarkExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:benchmarkSaveZoteroProposal";
      requestId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runMathAuditPreset";
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runToyReproPreset";
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:mathAuditProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: MathAuditProgressPhase;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:mathAuditResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      report?: MathTableAuditReport;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: MathAuditPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:mathAuditExportResult";
      requestId: string;
      format: MathTableAuditExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:toyReproProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: ToyReproProgressPhase;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:toyReproResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      payload?: ToyReproNotebookPayload;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      ephemeralImages?: GeneratedImageOutput[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: MathAuditPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:toyReproExportResult";
      requestId: string;
      format: ToyReproExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:toyReproSaveZoteroProposal";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runCodeBridgePreset";
      itemKey?: string;
      libraryID?: number;
      repoUrl?: string;
      focusHint?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runPaperDiffPreset";
      baseItemKey: string;
      targetItemKey: string;
      baseLibraryID?: number;
      targetLibraryID?: number;
      focusHint?: string;
      targetStoreKey: string;
      mentions: AttachedMentionContext[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:paperDiffProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: PaperDiffProgressPhase;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:paperDiffResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      payload?: PaperDiffPayload;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: PaperDiffPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runResearchGapsPreset";
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusQuery?: string;
      sourceLabel?: string;
      matrixHints?: ContradictionRadarMatrixHint[];
      targetStoreKey: string;
      mentions: AttachedMentionContext[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:researchGapsProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: ResearchGapsProgressPhase;
      completed?: number;
      total?: number;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:researchGapsResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      payload?: ResearchGapsPayload;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: ResearchGapsPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:researchGapsDraftResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      draft?: ResearchGapsProposalDraft;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:researchGapsExportResult";
      requestId: string;
      ok: boolean;
      format: ResearchGapsExportFormat;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runPreprintUpgradePreset";
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
      targetStoreKey: string;
      mentions: AttachedMentionContext[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:preprintUpgradeProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: PreprintUpgradeProgressPhase;
      completed?: number;
      total?: number;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:preprintUpgradeResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      payload?: PreprintUpgradePayload;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:preprintUpgradeProposed";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runReadingQueuePreset";
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
      targetStoreKey: string;
      mentions: AttachedMentionContext[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:readingQueueProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: ReadingQueueProgressPhase;
      completed?: number;
      total?: number;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:readingQueueResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      payload?: ReadingQueuePayload;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:readingQueueBriefResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey: string;
      ok: boolean;
      briefOneLiner?: string;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:runGuidedReadPreset";
      itemKey: string;
      libraryID?: number;
      paperTitle?: string;
      focusHint?: string;
      targetStoreKey: string;
      mentions?: AttachedMentionContext[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:guidedReadProgress";
      requestId: string;
      nodeId: string;
      phase: GuidedReadProgressPhase;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:guidedReadResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      payload?: GuidedReadPayload;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: GuidedReadPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:guidedReadHighlightsProposed";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:launchReadingPath";
      itemKey: string;
      libraryID?: number;
      paperTitle?: string;
      focusHint?: string;
      targetStoreKey: string;
      mentions?: AttachedMentionContext[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:readingPathProgress";
      requestId: string;
      nodeId: string;
      phase: ReadingPathProgressPhase;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:readingPathResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      payload?: ReadingPathPayload;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: ReadingPathPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:readingPathImportProposed";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:readingPathBriefResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey: string;
      ok: boolean;
      briefOneLiner?: string;
      briefCoreQuestion?: string;
      briefKeyMethod?: string;
      briefMainFindings?: string[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:collectionMemoryUpdated";
      store: CollectionMemoryStore;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openCollectionMemory";
      collectionKey?: string;
      collectionName?: string;
      draft?: CollectionMemoryDraftInput;
      drafts?: CollectionMemoryDraftInput[];
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:collectionMemoryActionResult";
      ok: boolean;
      action: "save" | "delete" | "export" | "toggle";
      collectionKey?: string;
      collectionName?: string;
      savedCount?: number;
      message?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:tagTaxonomyUpdated";
      config: TagTaxonomyConfig;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:libraryTagsHarvested";
      ok: boolean;
      libraryID?: number;
      totalTags?: number;
      totalApplications?: number;
      tags?: HarvestedLibraryTag[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:tagHygieneReport";
      ok: boolean;
      report?: TagHygieneReport;
      aiAssistMode?: "fast_llm" | "embedding";
      aiAssistModel?: string;
      aiSkippedProtectedCount?: number;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:tagHygieneActionResult";
      ok: boolean;
      action: "consolidate" | "prune_orphans" | "undo";
      affectedItemCount?: number;
      mergedTagCount?: number;
      undoSnapshot?: TagHygieneUndoSnapshot;
      message?: string;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:tagTaxonomyFileResult";
      ok: boolean;
      action: "import" | "export";
      format?: TagTaxonomyExportFormat;
      content?: string;
      message?: string;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:launchControlledAutoTag";
      itemKeys: string[];
      libraryID?: number;
      sourceLabel?: string;
      mentions?: MentionCandidate[];
      userInstruction?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:controlledAutoTagProgress";
      requestId: string;
      nodeId: string;
      phase: ControlledAutoTagProgressPhase;
      completedItems?: number;
      totalItems?: number;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:controlledAutoTagResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      markdownSummary?: string;
      modelLabel?: string;
      usage?: TokenUsage;
      stats?: ControlledAutoTagRunStats;
      error?: string;
      privacyBlocked?: PrivacyBlockedEvent;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:codeBridgeProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      phase: CodeBridgeProgressPhase;
      detail?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:codeBridgeResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      report?: CodeBridgeReport;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: CodeBridgePrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:codeBridgeExportResult";
      requestId: string;
      format: CodeBridgeExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openDeepResearchLauncher";
      preset?: DeepResearchLauncherPreset;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:deepResearchCollections";
      collections: Array<{ key: string; name: string; path: string; itemCount?: number }>;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:deepResearchPlanReady";
      requestId: string;
      ok: boolean;
      plan?: DeepResearchPlan;
      collections?: Array<{ key: string; name: string; path: string; itemCount?: number }>;
      privacyBlocked?: DeepResearchPrivacyBlocked;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:deepResearchProgress";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      stage: DeepResearchStage;
      detail?: string;
      trace: DeepResearchTraceStep[];
      subQuestions: DeepResearchSubQuestion[];
      zoteroPaperCount: number;
      webPaperCount: number;
      pdfsReadCount: number;
      evidenceCount: number;
      privacyLockedToLocal: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:deepResearchResult";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      aborted?: boolean;
      report?: DeepResearchReport;
      markdownSummary?: string;
      citations?: CitationAnchor[];
      modelLabel?: string;
      usage?: TokenUsage;
      error?: string;
      privacyBlocked?: DeepResearchPrivacyBlocked;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:deepResearchImportProposed";
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:deepResearchExportResult";
      requestId: string;
      format: DeepResearchExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:openBilingualReader";
      pageNumber?: number;
      targetLang?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:bilingualPageResult";
      requestId: string;
      ok: boolean;
      aborted?: boolean;
      page?: BilingualPageTranslation;
      privacyBlocked?: BilingualPrivacyBlocked;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:bilingualExportResult";
      requestId: string;
      format: BilingualExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:bilingualCacheCleared";
      attachmentKey: string;
      ok: boolean;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:fieldPulseStatus";
      status: FieldPulseStatusSummary;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:fieldPulseInitContext";
      context: FieldPulseInitContext;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:fieldPulseScanProgress";
      progress: FieldPulseScanProgress;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:fieldPulseScanResult";
      requestId: string;
      ok: boolean;
      digest?: FieldPulseDigestRun;
      tasteSummary?: FieldPulseTasteMemorySummary;
      aborted?: boolean;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:fieldPulseImportProposal";
      requestId: string;
      ok: boolean;
      proposal?: ApprovalProposal;
      paperIds: string[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:fieldPulseImportCommitted";
      requestId: string;
      proposal: ApprovalProposal;
      importedPaperIds: string[];
      importedItemKeys: Record<string, string>;
      tasteSummary?: FieldPulseTasteMemorySummary;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:fieldPulseImportUndone";
      requestId: string;
      proposal: ApprovalProposal;
      revertedPaperIds: string[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasInitContext";
      context: ResearchCanvasInitContext;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasStoreSaved";
      ok: boolean;
      syncedAt?: number;
      mergedConflictCount?: number;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasLibrarySearchResult";
      requestId: string;
      papers: ResearchCanvasPaperCandidate[];
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasNodesHydrated";
      requestId: string;
      nodes: ResearchCanvasNode[];
      edges?: ResearchCanvasEdge[];
      notice?: string;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasAutoClusterResult";
      requestId: string;
      ok: boolean;
      clusters?: ResearchCanvasClusterPlan[];
      usedLlmLabels?: boolean;
      usedSemanticVectors?: boolean;
      privacyBlocked?: ResearchCanvasPrivacyBlock;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasSynthesizeResult";
      requestId: string;
      ok: boolean;
      draftTitle?: string;
      draftMarkdown?: string;
      modelLabel?: string;
      privacyBlocked?: ResearchCanvasPrivacyBlock;
      error?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasExportResult";
      requestId: string;
      format: ResearchCanvasExportFormat;
      ok: boolean;
      cancelled?: boolean;
      message?: string;
    }
  | {
      channel: typeof BRIDGE_CHANNEL;
      type: "host:canvasImportResult";
      requestId: string;
      ok: boolean;
      cancelled?: boolean;
      board?: ResearchCanvasBoard;
      message?: string;
    };

export type ContradictionStance =
  | "direct_contradiction"
  | "conditional_divergence"
  | "consensus";

export type ContradictionDraftKind = "related_work" | "discussion";

export type ContradictionRadarExportFormat = "markdown" | "docx" | "zotero_note";

export interface ContradictionRadarMatrixHint {
  itemKey: string;
  paperTitle: string;
  cells: Array<{
    columnName: string;
    value: string;
    pageNumber?: number;
    quoteSnippet?: string;
  }>;
}

export interface ContradictionRadarPaperMeta {
  itemKey: string;
  libraryID?: number;
  attachmentKey?: string;
  title: string;
  authorsYear: string;
  year?: string;
  doi?: string;
  hasFullText: boolean;
}

export interface ContradictionPosition {
  id: string;
  paperItemKey: string;
  paperTitle: string;
  authorsYear?: string;
  stanceLabel?: string;
  claim: string;
  conditions?: string;
  citations: CitationAnchor[];
  groundingStatus: "verified" | "unverified";
}

export interface ContradictionTheme {
  id: string;
  theme: string;
  stance: ContradictionStance;
  summary: string;
  rootCause?: string;
  positions: ContradictionPosition[];
  openQuestions: string[];
}

export interface ContradictionRadarDraft {
  kind: ContradictionDraftKind;
  markdown: string;
  citations: CitationAnchor[];
  generatedAt: number;
  modelLabel?: string;
}

export interface ContradictionRadarReport {
  id: string;
  title: string;
  scopeLabel: string;
  focusQuery?: string;
  papers: ContradictionRadarPaperMeta[];
  themes: ContradictionTheme[];
  droppedUngroundedCount: number;
  modelLabel?: string;
  libraryID?: number;
  createdAt: number;
  updatedAt: number;
  draftParagraph?: ContradictionRadarDraft;
}

export type CitationGraphMode =
  | "references_citations"
  | "co_citation_related"
  | "local_only";

export type CitationGraphLayoutMode = "flow" | "force" | "timeline";

export type CitationGraphEdgeKind =
  | "cites"
  | "cited_by"
  | "co_citation"
  | "bibliographic_coupling"
  | "related"
  | "local_similarity";

export type CitationGraphSource =
  | "openalex"
  | "semantic_scholar"
  | "crossref"
  | "opencitations"
  | "zotero";

export type CitationGraphRelationTag =
  | "seed"
  | "reference"
  | "citation"
  | "related"
  | "local";

export interface CitationGraphNode {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  openAlexId?: string;
  semanticScholarId?: string;
  citationCount?: number;
  referenceCount?: number;
  abstractText?: string;
  url?: string;
  openAccessPdfUrl?: string;
  isSeed: boolean;
  inLibrary: boolean;
  itemKey?: string;
  libraryID?: number;
  collectionKeys?: string[];
  collectionNames?: string[];
  relations: CitationGraphRelationTag[];
  score?: number;
  sources: CitationGraphSource[];
}

export interface CitationGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: CitationGraphEdgeKind;
  weight: number;
}

export interface CitationGraphStats {
  totalNodes: number;
  totalEdges: number;
  inLibraryCount: number;
  missingCount: number;
  referencesCount?: number;
  citationsCount?: number;
  relatedCount?: number;
  minYear?: number;
  maxYear?: number;
  maxCitations: number;
}

export interface CitationGraphData {
  libraryID?: number;
  seedNodeIds: string[];
  seedItemKeys: string[];
  mode: CitationGraphMode;
  nodes: CitationGraphNode[];
  edges: CitationGraphEdge[];
  sourcesUsed: CitationGraphSource[];
  fromCache: boolean;
  builtAt: number;
  warnings?: string[];
  privacyForcedLocal?: boolean;
  privacyReason?: string;
  stats: CitationGraphStats;
}

export interface CitationGraphSeedCandidate {
  itemKey: string;
  title: string;
  authors: string;
  year?: number;
  venue?: string;
  hasDoi: boolean;
  collectionKeys: string[];
}

export interface CitationGraphCollectionOption {
  key: string;
  name: string;
  parentKey?: string | null;
  path: string;
  itemCount: number;
}

export interface CitationGraphCatalogSnapshot {
  libraryID?: number;
  selectedItemKeys: string[];
  activeItemKey?: string;
  activeCollectionKey?: string;
  collections: CitationGraphCollectionOption[];
  seedCandidates: CitationGraphSeedCandidate[];
}

export interface CitationGraphImportNodeInput {
  nodeId: string;
  title: string;
  authors?: string[];
  year?: number;
  venue?: string;
  doi?: string;
  abstractText?: string;
  url?: string;
  openAccessPdfUrl?: string;
}

export type SlideDeckPreset =
  | "group-meeting-5m"
  | "conference-talk-15m"
  | "journal-club-review";

export type SlideThemeId =
  | "academic-clean"
  | "minimal-dark"
  | "conference-indigo"
  | "nature-editorial"
  | "warm-keynote"
  | "slate-modern";

export type SlideLayoutKind =
  | "title"
  | "section"
  | "bullets"
  | "split-figure"
  | "figure-full"
  | "two-column"
  | "metrics"
  | "timeline"
  | "chart"
  | "table"
  | "equation"
  | "summary";

export type SlideAudienceTone =
  | "technical-experts"
  | "general-academic"
  | "executive-pitch"
  | "critical-referee";

export type SlideVisualDensity = "minimal" | "balanced" | "detailed";

export type SlideChartType = "bar" | "horizontal-bar" | "line";

export interface SlideChartSeries {
  name: string;
  values: number[];
  /** Highlights the proposed / winning series using primary accent color */
  highlight?: boolean;
}

export interface SlideChartData {
  chartType: SlideChartType;
  title?: string;
  yAxisLabel?: string;
  unit?: string;
  categories: string[];
  series: SlideChartSeries[];
  caption?: string;
}

export interface SlideExportFormatMeta {
  id: SlideExportFormat;
}

export type SlideExportFormat =
  | "pptx"
  | "beamer_tex"
  | "beamer_zip"
  | "marp_md"
  | "speaker_script_md";

export interface SlideTimelineStep {
  stepLabel?: string;
  title: string;
  detail?: string;
}

export interface SlideMetricHighlight {
  value: string;
  label: string;
  emphasis?: "accent" | "positive" | "neutral";
}

export interface SlideTableData {
  headers: string[];
  rows: string[][];
  highlightRowIndex?: number;
  caption?: string;
}

export interface SlideCropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SlideFigureCandidate {
  id: string;
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  pageNumber: number;
  label: string;
  caption: string;
  source: "auto-caption" | "zotero-area-annotation" | "page-capture" | "custom-crop";
  cropBox?: SlideCropBox;
  /** Hydrated PNG/JPEG data URL used in live canvas preview & embedded into .pptx / Beamer / Marp */
  dataUrl?: string;
  mimeType?: string;
  width?: number;
  height?: number;
}

export interface SlideItem {
  id: string;
  layout: SlideLayoutKind;
  /** Tracked small-caps section eyebrow (e.g. "02 · CORE METHOD") */
  eyebrow?: string;
  /** Full-sentence Assertion-Evidence headline stating the slide's key takeaway */
  title: string;
  subtitle?: string;
  bullets?: string[];
  leftColumnTitle?: string;
  leftColumnBullets?: string[];
  rightColumnTitle?: string;
  rightColumnBullets?: string[];
  /** Hero quantitative metric callouts (e.g. "+4.8% F1", "3.4× Faster") */
  metrics?: SlideMetricHighlight[];
  /** Ordered pipeline / methodology / chronological steps for `timeline` slides */
  timelineSteps?: SlideTimelineStep[];
  /** Native quantitative vector chart payload for `chart` slides (rendered offline in SVG & OOXML) */
  chartData?: SlideChartData;
  equationLatex?: string;
  equationCaption?: string;
  tableData?: SlideTableData;
  /** ID referencing an entry in `PrismSlideDeck.figures` */
  figureRefId?: string;
  figureCaptionOverride?: string;
  /** Concise bottom callout strip highlighting the key implication */
  takeawayCallout?: string;
  /** Rich verbal talk track & Q&A notes exported to PPTX Notes & Beamer \note{} */
  speakerNotes: string;
  citations: CitationAnchor[];
}

export interface SlideSourcePaperMeta {
  itemKey: string;
  attachmentKey?: string;
  title: string;
  authorsSummary?: string;
  year?: string;
  venue?: string;
  /** Real Better BibTeX citekey (or deterministic fallback AuthorYearWord) */
  citekey: string;
  totalPages?: number;
}

export interface SlideQualityIssue {
  id: string;
  slideIndex: number;
  slideId: string;
  severity: "warn" | "info";
  category: "content" | "design" | "coherence";
  code:
    | "generic_headline"
    | "dense_bullets"
    | "long_bullets"
    | "missing_citation"
    | "missing_notes"
    | "missing_figure"
    | "repeated_layout"
    | "missing_timeline"
    | "missing_metrics"
    | "missing_chart"
    | "overflow_risk"
    | "underfilled_slide"
    | "pacing_mismatch";
  message: string;
  suggestedPrompt: string;
}

export interface SlideGeometryMetrics {
  slideId: string;
  slideIndex: number;
  /** Estimated vertical stage utilization (0.0 .. 1.5; ideal band 0.42 .. 0.90) */
  fillRatio: number;
  status: "optimal" | "dense" | "overflow" | "sparse";
  headlineLines: number;
  wordCount: number;
}

export interface SlideDesignQualityReport {
  score: number;
  /** PPTEval-inspired Content dimension score (0-100): assertion clarity, citations, evidence */
  contentScore?: number;
  /** PPTEval-inspired Design dimension score (0-100): layout rhythm, scannability, visuals */
  designScore?: number;
  /** PPTEval-inspired Coherence dimension score (0-100): speaker readiness, arc, talk pacing */
  coherenceScore?: number;
  /** Estimated total verbal presentation runtime in minutes */
  estimatedTalkMinutes?: number;
  /** Target presentation duration in minutes from preset */
  targetTalkMinutes?: number;
  /** Per-slide 16:9 stage geometry & overflow telemetry */
  slideGeometries?: SlideGeometryMetrics[];
  /** Actionable per-slide diagnostics with 1-click Agent fix prompts */
  issues?: SlideQualityIssue[];
  assertionHeadlineRatio: number;
  layoutDiversityPassed: boolean;
  scannabilityPassed: boolean;
  figureCoverageCount: number;
  citationCoverageRatio: number;
  autoPolishNotes: string[];
}

export type SlideAgentDepth = "deep" | "fast";

export interface SlideBlueprintItem {
  slideNumber: number;
  eyebrow?: string;
  layout: SlideLayoutKind;
  assertionGoal: string;
  figureRefId?: string;
  sourcePages?: number[];
  rationale?: string;
}

export interface SlideEvidenceEntry {
  claim: string;
  metricOrDetail?: string;
  pageNumber?: number;
  itemKey?: string;
}

export interface SlideDeckPlan {
  thesis: string;
  audienceHook: string;
  keyFindings: string[];
  /** Verified quantitative & methodological evidence ledger extracted in Pass 1 for Pass 2 grounding */
  evidenceLedger?: SlideEvidenceEntry[];
  figureStrategy?: string;
  slideBlueprints: SlideBlueprintItem[];
}

export interface SlideAgentStepRecord {
  phase: SlidesStudioProgressPhase;
  label: string;
  detail?: string;
  status: "pending" | "active" | "done" | "skipped";
  durationMs?: number;
}

export interface SlideAgentExecutionTrace {
  depth: SlideAgentDepth;
  reasoningEffort?: ReasoningEffort;
  visionInspectedFigures: number;
  totalDurationMs: number;
  plan?: SlideDeckPlan;
  critiqueSummary?: string;
  strengths?: string[];
  improvementsMade?: string[];
  revisedSlideNumbers?: number[];
  reasoningExcerpt?: string;
  steps: SlideAgentStepRecord[];
}

export interface SlideDeckAgentActionSummary {
  kind: "updated" | "added" | "deleted" | "moved" | "meta";
  slideNumber?: number;
  slideId?: string;
  label: string;
  reason?: string;
  beforeTitle?: string;
  afterTitle?: string;
}

export interface SlideAgentToolActivity {
  id: string;
  tool: "inspect_pdf_pages" | "detect_figures_on_page" | "render_page_for_vision";
  label: string;
  detail?: string;
  status: "running" | "done" | "error";
}

export interface SlideAgentChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  activeSlideNumber?: number;
  reasoning?: string;
  toolActivities?: SlideAgentToolActivity[];
  actions?: SlideDeckAgentActionSummary[];
  durationMs?: number;
  error?: string;
  undone?: boolean;
}

export interface PrismSlideDeck {
  id: string;
  title: string;
  subtitle?: string;
  authorsLine?: string;
  venueYear?: string;
  preset: SlideDeckPreset;
  theme: SlideThemeId;
  /** Optional custom 6-digit hex accent override (without `#`) applied across Canvas, SVG charts, .pptx, Beamer & Marp */
  customAccentHex?: string;
  audienceTone?: SlideAudienceTone;
  visualDensity?: SlideVisualDensity;
  targetLanguage?: string;
  sourcePaperKeys: string[];
  sourcePapers: SlideSourcePaperMeta[];
  slides: SlideItem[];
  figures: SlideFigureCandidate[];
  qualityReport?: SlideDesignQualityReport;
  agentTrace?: SlideAgentExecutionTrace;
  /** Persistent multi-turn Deck Studio Agent conversation history for this deck */
  agentMessages?: SlideAgentChatMessage[];
  model?: string;
  providerName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SlideDeckHistorySummary {
  id: string;
  title: string;
  preset: SlideDeckPreset;
  theme: SlideThemeId;
  slideCount: number;
  figureCount: number;
  sourcePaperKeys: string[];
  updatedAt: number;
}

export type SlidesStudioProgressPhase =
  | "extracting"
  | "cropping"
  | "planning"
  | "designing"
  | "critiquing"
  | "refining"
  | "auditing";

export interface SlidesPrivacyBlocked {
  providerId: string;
  providerName: string;
  model: string;
  reason: "protected_item" | "protected_collection" | "metadata_ambiguous";
  matches: PrivacyMatchDetail[];
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface SlidesModelRouteOption {
  routeKey: string;
  providerId: string;
  providerName: string;
  model: string;
  isLocal?: boolean;
  supportsReasoningEffort?: boolean;
}

export interface SlidesStudioInitContext {
  libraryID?: number;
  sourcePapers: SlideSourcePaperMeta[];
  defaultLanguage: string;
  focusHint?: string;
  seedContextSummary?: string;
  history: SlideDeckHistorySummary[];
  initialDeck?: PrismSlideDeck;
  /** Live-fetched model routes available across configured providers (never hardcoded presets) */
  availableModels?: SlidesModelRouteOption[];
  activeProviderId?: string | null;
  activeModel?: string | null;
  activeReasoningEffort?: ReasoningEffort;
}

export interface SlidesGenerateRequest {
  requestId: string;
  itemKeys: string[];
  libraryID?: number;
  preset: SlideDeckPreset;
  theme: SlideThemeId;
  /** Agentic workflow depth: `"deep"` (default: Plan → Execute → Self-Critique & Refine at high reasoning) or `"fast"` (Plan → Execute) */
  agentDepth?: SlideAgentDepth;
  audienceTone?: SlideAudienceTone;
  visualDensity?: SlideVisualDensity;
  customAccentHex?: string;
  targetLanguage?: string;
  customInstructions?: string;
  seedContextSummary?: string;
  /** Optional user-reviewed & approved storyboard plan from interactive Plan-First stage */
  approvedPlan?: SlideDeckPlan;
  /** Optional pre-extracted figures carried over from interactive Plan-First stage */
  cachedFigures?: SlideFigureCandidate[];
  overrideProviderId?: string;
  overrideModel?: string;
  overrideReasoningEffort?: ReasoningEffort;
}

export interface SlidesRegenerateSlideRequest {
  requestId: string;
  deck: PrismSlideDeck;
  slideId: string;
  instruction: string;
  libraryID?: number;
  overrideProviderId?: string;
  overrideModel?: string;
  overrideReasoningEffort?: ReasoningEffort;
}

export interface SlideDeckAgentChatRequest {
  requestId: string;
  deck: PrismSlideDeck;
  activeSlideId?: string;
  activeSlideIndex: number;
  message: string;
  history: Array<{ role: "user" | "assistant"; text: string }>;
  libraryID?: number;
  overrideProviderId?: string;
  overrideModel?: string;
  overrideReasoningEffort?: ReasoningEffort;
}

export interface SlidesRecropFigureRequest {
  requestId: string;
  itemKey: string;
  pageNumber: number;
  libraryID?: number;
  cropBox: SlideCropBox;
  label?: string;
  caption?: string;
}

export type VisualPreviewItemKind = "svg" | "diagram" | "image" | "xray";

export interface VisualPreviewItem {
  src: string;
  title: string;
  rawSvg?: string;
  kind?: "svg" | "diagram" | "image" | "xray";
  model?: string;
  provider?: string;
  itemKey?: string | null;
  /** Optional Interactive X-Ray Lens payload for expanded inspection in Visual Preview (Epic 24) */
  xrayPayload?: XRayAnalysisPayload;
}

export interface VisualPreviewPayload extends VisualPreviewItem {
  /** Ordered list of all previewable visual items in the source chat/composer gallery. */
  items?: VisualPreviewItem[];
  /** 0-based index of the initially focused item within `items`. */
  activeIndex?: number;
}

export type UiSourceKind =
  | "reader"
  | "library"
  | "settings"
  | "history"
  | "preview"
  | "extraction"
  | "extractionViewer"
  | "graph"
  | "slides"
  | "benchmark"
  | "fieldPulse"
  | "canvas"
  | "updatePrompt";

// ── Epic 26 — Live SOTA & Pareto Benchmark Explorer ──────────────────────────

export type BenchmarkChartMode = "sota_timeline" | "pareto_scatter" | "grouped_comparison";
export type BenchmarkGroupedStyle = "bar" | "box";
export type BenchmarkGroupBy = "modelFamily" | "venue" | "split";
export type BenchmarkConfidence = "high" | "medium" | "low";

export type BenchmarkExportFormat =
  | "svg"
  | "png"
  | "csv"
  | "matplotlib_py"
  | "pgfplots_tex";

export type BenchmarkProgressPhase =
  | "resolving"
  | "reading"
  | "extracting"
  | "normalizing"
  | "done";

export interface BenchmarkSecondaryMetricValue {
  value: number;
  rawValue: string;
  unit: string;
  higherIsBetter: boolean;
  unitAmbiguity?: string;
}

export interface BenchmarkSecondaryAxisMeta {
  key: string;
  label: string;
  unit: string;
  higherIsBetter: boolean;
  suggestLogScale?: boolean;
}

export interface BenchmarkComparabilityWarning {
  id: string;
  kind: "unit_ambiguity" | "mixed_splits" | "missing_secondary" | "low_confidence";
  severity: "info" | "warn";
  dataset?: string;
  metric?: string;
  message: string;
  affectedPointIds: string[];
}

export interface BenchmarkDataPoint {
  id: string;
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  authorsSummary: string;
  year?: number;
  venue?: string;
  tags?: string[];
  methodName: string;
  modelFamily?: string;
  dataset: string;
  split?: string;
  metric: string;
  /** Canonical normalized numeric value */
  value: number;
  /** Verbatim raw string extracted from PDF or matrix cell */
  rawValue: string;
  /** Optional parsed +/- standard deviation or confidence interval */
  stdDev?: number;
  unit: string;
  higherIsBetter: boolean;
  /** Secondary quantitative axes (e.g. params, latencyMs, computeFlops, memoryGb, throughput) */
  secondaryMetrics: Record<string, BenchmarkSecondaryMetricValue>;
  /** Exact PDF verification provenance (FR-26.2) */
  pageNumber?: number;
  tableLabel?: string;
  verbatimSnippet?: string;
  confidence: BenchmarkConfidence;
  unitAmbiguity?: string;
  splitWarning?: string;
  /** User-flagged exclusion from frontier computation */
  excluded?: boolean;
}

export interface BenchmarkSourcePaperMeta {
  itemKey: string;
  attachmentKey?: string;
  title: string;
  authorsSummary: string;
  year?: number;
  venue?: string;
  tags?: string[];
  hasPdf: boolean;
}

export interface BenchmarkExplorerDataset {
  id: string;
  title: string;
  subtitle?: string;
  sourceKind: "matrix" | "llm_extract" | "hybrid";
  sourceLabel?: string;
  sourcePaperKeys: string[];
  sourcePapers: BenchmarkSourcePaperMeta[];
  points: BenchmarkDataPoint[];
  datasets: string[];
  metrics: string[];
  secondaryAxes: BenchmarkSecondaryAxisMeta[];
  warnings: BenchmarkComparabilityWarning[];
  defaultChartMode?: BenchmarkChartMode;
  defaultDataset?: string;
  defaultMetric?: string;
  defaultSecondaryAxis?: string;
  model?: string;
  providerName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface BenchmarkHistorySummary {
  id: string;
  title: string;
  sourceKind: "matrix" | "llm_extract" | "hybrid";
  paperCount: number;
  pointCount: number;
  primaryDataset?: string;
  primaryMetric?: string;
  updatedAt: number;
}

export interface BenchmarkPrivacyBlocked {
  providerId?: string;
  providerName: string;
  model: string;
  reason?: "protected_item" | "protected_collection" | "metadata_ambiguous";
  matches: PrivacyMatchDetail[];
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface BenchmarkExtractRequest {
  requestId: string;
  itemKeys: string[];
  libraryID?: number;
  focusHint?: string;
  sourceLabel?: string;
  overrideProviderId?: string;
  overrideModel?: string;
}

export interface BenchmarkInitContext {
  libraryID?: number;
  sourcePapers: BenchmarkSourcePaperMeta[];
  sourceLabel?: string;
  focusHint?: string;
  availableModels: SlidesModelRouteOption[];
  activeProviderId?: string | null;
  activeModel?: string | null;
  savedMatrices: ExtractionHistorySummary[];
  history: BenchmarkHistorySummary[];
  initialDataset?: BenchmarkExplorerDataset;
}

/* ==========================================================================
 * Epic 27 — "Math & Table Audit" + One-Click Toy Reproduction Lab (.ipynb)
 * ========================================================================== */

export type MathAuditCheckStatus = "pass" | "warning" | "discrepancy";

export type MathAuditCheckCategory =
  | "column_average"
  | "percentage_delta"
  | "sample_sum"
  | "proportion_rate"
  | "f1_score"
  | "statistical_consistency"
  | "equation_check"
  | "unit_consistency"
  | "other";

export type MathAuditVerificationSource = "sandbox" | "deterministic" | "llm";

export type MathAuditProgressPhase =
  | "resolving"
  | "extracting"
  | "auditing"
  | "verifying"
  | "grounding";

export type MathTableAuditExportFormat = "markdown" | "python";

export interface MathAuditPrivacyBlocked {
  providerName: string;
  model: string;
  blockedItems: Array<{ itemKey: string; title: string; reasons: string[] }>;
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface MathAuditCheckItem {
  id: string;
  title: string;
  category: MathAuditCheckCategory;
  status: MathAuditCheckStatus;
  tableLabel?: string;
  reportedValue?: string;
  expectedValue?: string;
  deltaSummary?: string;
  formula?: string;
  explanation: string;
  verificationSource: MathAuditVerificationSource;
  pageNumber?: number;
  quoteSnippet?: string;
  verified: boolean;
  citation?: CitationAnchor;
}

export interface MathTableAuditReport {
  id: string;
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  paperTitle: string;
  authorsYear?: string;
  title: string;
  summary: string;
  checks: MathAuditCheckItem[];
  passCount: number;
  warningCount: number;
  discrepancyCount: number;
  verificationScript: string;
  sandboxExecuted: boolean;
  sandboxExitCode?: number;
  sandboxStdout?: string;
  sandboxStderr?: string;
  sandboxProvider?: string;
  privacyLocalOnly?: boolean;
  model?: string;
  createdAt: number;
  updatedAt: number;
}

export type JupyterNotebookOutput =
  | {
      output_type: "stream";
      name: "stdout" | "stderr";
      text: string[];
    }
  | {
      output_type: "error";
      ename: string;
      evalue: string;
      traceback: string[];
    }
  | {
      output_type: "display_data";
      data: Record<string, string | string[]>;
      metadata: Record<string, unknown>;
    };

export interface JupyterNotebookCell {
  id: string;
  cell_type: "markdown" | "code";
  metadata: Record<string, unknown>;
  source: string[];
  execution_count?: number | null;
  outputs?: JupyterNotebookOutput[];
}

export interface JupyterNotebookV4 {
  nbformat: 4;
  nbformat_minor: 5;
  metadata: {
    kernelspec: {
      display_name: string;
      language: string;
      name: string;
    };
    language_info: {
      name: string;
      version?: string;
      mimetype?: string;
      file_extension?: string;
    };
    prism?: Record<string, unknown>;
  };
  cells: JupyterNotebookCell[];
}

export interface ToyReproCellSpec {
  id: string;
  kind: "markdown" | "code";
  title: string;
  paperRef?: string;
  pageNumber?: number;
  quoteSnippet?: string;
  verified?: boolean;
  citation?: CitationAnchor;
  content: string;
  stdout?: string;
}

export type ToyReproExportFormat = "ipynb" | "python";

export type ToyReproProgressPhase =
  | "resolving"
  | "extracting"
  | "synthesizing"
  | "validating"
  | "repairing"
  | "packaging";

export interface ToyReproNotebookPayload {
  id: string;
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  paperTitle: string;
  authorsYear?: string;
  title: string;
  summary: string;
  targetFocus: string;
  filename: string;
  byteSize: number;
  dependencies: string[];
  cells: ToyReproCellSpec[];
  notebookJson: string;
  pythonScript: string;
  sandboxValidated: boolean;
  sandboxExitCode?: number;
  sandboxStdout?: string;
  sandboxStderr?: string;
  sandboxProvider?: string;
  sandboxRepairAttempts?: number;
  citations?: CitationAnchor[];
  privacyLocalOnly?: boolean;
  model?: string;
  createdAt: number;
  updatedAt: number;
}

// ── Epic 34 — Paper ↔ Code Repository Companion (/code-bridge) ───────────────

export type CodeBridgeRepoHost =
  | "github"
  | "gitlab"
  | "huggingface"
  | "codeberg"
  | "bitbucket";

export type CodeBridgeDiscoverySource =
  | "user"
  | "url"
  | "extra"
  | "abstract"
  | "note"
  | "pdf"
  | "pdf_link"
  | "project_page"
  | "hf_papers"
  | "arxiv"
  | "openalex"
  | "github_search"
  | "local";

export interface DetectedCodeRepo {
  url: string;
  canonicalId: string;
  host: CodeBridgeRepoHost;
  owner: string;
  name: string;
  branch?: string;
  label: string;
  source: CodeBridgeDiscoverySource;
  confidence: number;
  pageNumber?: number;
}

export type CodeBridgeProgressPhase =
  | "resolving"
  | "discovering"
  | "fetching"
  | "analyzing"
  | "grounding";

export type CodeBridgeExportFormat = "markdown";

export type CodeBridgeHyperparamStatus = "match" | "discrepancy" | "undocumented";

export interface CodeBridgeRepoFile {
  path: string;
  language: string;
  lineCount: number;
  sizeBytes?: number;
  url?: string;
  content: string;
  truncated?: boolean;
}

export interface CodeBridgeEquationMapping {
  id: string;
  paperRef: string;
  title: string;
  symbolOrFormula?: string;
  filePath: string;
  startLine?: number;
  endLine?: number;
  fileUrl?: string;
  codeSnippet: string;
  codeVerified: boolean;
  explanation: string;
  implementationNotes?: string;
  pageNumber?: number;
  quoteSnippet?: string;
  verified: boolean;
  citation?: CitationAnchor;
}

export interface CodeBridgeHyperparamItem {
  id: string;
  name: string;
  category?: string;
  status: CodeBridgeHyperparamStatus;
  paperValue?: string;
  codeValue?: string;
  filePath?: string;
  startLine?: number;
  endLine?: number;
  fileUrl?: string;
  codeVerified?: boolean;
  explanation: string;
  detectionSource: "deterministic" | "llm" | "both";
  pageNumber?: number;
  quoteSnippet?: string;
  verified: boolean;
  citation?: CitationAnchor;
}

export interface CodeBridgeIssueHint {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed";
  comments?: number;
  updatedAt?: string;
  relevanceNote?: string;
}

export interface CodeBridgeReproReadiness {
  verdict: "ready" | "partial" | "incomplete";
  summary: string;
  dependencies: string[];
  hardwareNotes?: string;
  missingArtifacts: string[];
  entryCommands: string[];
  issues: CodeBridgeIssueHint[];
}

export interface CodeBridgePrivacyBlocked {
  providerName: string;
  model: string;
  reason: "cloud_llm" | "external_repo_fetch";
  blockedItems: Array<{ itemKey: string; title: string; reasons: string[] }>;
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface CodeBridgeReport {
  id: string;
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  paperTitle: string;
  authorsYear?: string;
  title: string;
  summary: string;
  repo: {
    host: CodeBridgeRepoHost;
    owner: string;
    name: string;
    canonicalId: string;
    url: string;
    branch: string;
    description?: string;
    stars?: number;
    license?: string;
    primaryLanguage?: string;
    discoverySource: CodeBridgeDiscoverySource;
    fromCache?: boolean;
    fetchedAt: number;
    totalTreeFiles: number;
    indexedFileCount: number;
    localOnly?: boolean;
  };
  alternateCandidates?: DetectedCodeRepo[];
  mappings: CodeBridgeEquationMapping[];
  hyperparams: CodeBridgeHyperparamItem[];
  matchCount: number;
  discrepancyCount: number;
  undocumentedCount: number;
  reproducibility: CodeBridgeReproReadiness;
  files: CodeBridgeRepoFile[];
  privacyLocalOnly?: boolean;
  model?: string;
  createdAt: number;
  updatedAt: number;
}

// ── Epic 36 — Hybrid Zotero + Web Autonomous Deep Research (/deep-research) ─

export type DeepResearchScope =
  | "library_only"
  | "collections_plus_web"
  | "library_plus_web";

export type DeepResearchOutputFormat = "survey" | "comparison" | "grant_brief";

export type DeepResearchStage =
  | "resolving"
  | "planning"
  | "retrieving_library"
  | "retrieving_web"
  | "reading_pdfs"
  | "gap_check"
  | "synthesizing"
  | "grounding";

export type DeepResearchExportFormat =
  | "markdown"
  | "docx"
  | "latex"
  | "obsidian"
  | "bibtex"
  | "zotero_note";

export interface DeepResearchSubQuestion {
  id: string;
  question: string;
  searchQueries: string[];
  status: "pending" | "active" | "answered" | "gap_filled" | "partial";
  evidenceCount: number;
  findingsSummary?: string;
}

export interface DeepResearchEvidenceItem {
  id: string;
  origin: "zotero_pdf" | "web_paper";
  subQuestionIds: string[];
  title: string;
  authorsYear?: string;
  authors?: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  url?: string;
  openAccessPdfUrl?: string;
  sourceEngine?: string;
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  pageNumber?: number;
  quoteSnippet: string;
  keyFinding: string;
  verified: boolean;
  citation?: CitationAnchor;
  alreadyInZotero?: boolean;
}

export interface DeepResearchExternalPaperCandidate {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  url?: string;
  openAccessPdfUrl?: string;
  abstractText?: string;
  sourceEngine?: string;
  reason?: string;
  alreadyInZotero?: boolean;
}

export interface DeepResearchTraceStep {
  id: string;
  stage: DeepResearchStage;
  label: string;
  detail?: string;
  status: "running" | "done" | "skipped";
  count?: number;
  timestamp: number;
}

export interface DeepResearchPlan {
  id: string;
  topic: string;
  scope: DeepResearchScope;
  effectiveScope: DeepResearchScope;
  format: DeepResearchOutputFormat;
  collectionKeys: string[];
  collectionNames: string[];
  seedItemKeys?: string[];
  subQuestions: DeepResearchSubQuestion[];
  privacyLockedToLocal: boolean;
  privacyReasons?: string[];
  createdAt: number;
}

export interface DeepResearchLauncherPreset {
  topic?: string;
  scope?: DeepResearchScope;
  format?: DeepResearchOutputFormat;
  collectionKeys?: string[];
  collectionNames?: string[];
  seedItemKeys?: string[];
  libraryID?: number;
  collections?: Array<{ key: string; name: string; path: string; itemCount?: number }>;
}

export interface DeepResearchPrivacyBlocked {
  providerName: string;
  model: string;
  blockedItems: Array<{ itemKey: string; title: string; reasons: string[] }>;
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface DeepResearchReport {
  id: string;
  topic: string;
  title: string;
  scope: DeepResearchScope;
  effectiveScope: DeepResearchScope;
  format: DeepResearchOutputFormat;
  collectionKeys: string[];
  collectionNames: string[];
  libraryID?: number;
  status: "completed" | "partial_cancelled";
  executiveSummary: string;
  reportMarkdown: string;
  subQuestions: DeepResearchSubQuestion[];
  evidenceLedger: DeepResearchEvidenceItem[];
  zoteroPaperCount: number;
  webPaperCount: number;
  pdfsReadCount: number;
  followUpRoundRan: boolean;
  discoveredExternalPapers: DeepResearchExternalPaperCandidate[];
  trace: DeepResearchTraceStep[];
  privacyLockedToLocal: boolean;
  privacyReasons?: string[];
  model?: string;
  usage?: TokenUsage;
  durationMs?: number;
  createdAt: number;
  updatedAt: number;
}

// ── Epic 37 — Page-Synced Bilingual PDF Reading Companion (/bilingual-read) ─

export type BilingualTranslationEngineId =
  | "google"
  | "bing"
  | "mymemory"
  | "deepl"
  | "microsoft_byok"
  | "google_byok"
  | "libretranslate"
  | "local_llm";

export type BilingualConfiguredEngineId = Exclude<BilingualTranslationEngineId, "local_llm">;

export type BilingualParagraphKind =
  | "heading"
  | "paragraph"
  | "caption"
  | "list_item"
  | "equation";

export type BilingualViewMode = "bilingual" | "translation_only";
export type BilingualExportFormat = "markdown" | "html";
export type BilingualExportScope = "current_page" | "all_cached" | "page_range";

export interface BilingualParagraphPair {
  id: string;
  index: number;
  kind: BilingualParagraphKind;
  sourceText: string;
  translatedText: string;
  anchorSnippet: string;
  hasMath?: boolean;
  untranslated?: boolean;
}

export interface BilingualPageTranslation {
  attachmentKey: string;
  itemKey?: string;
  libraryID?: number;
  paperTitle?: string;
  pageNumber: number;
  totalPages?: number;
  targetLang: string;
  targetLangLabel: string;
  engine: BilingualTranslationEngineId;
  engineLabel: string;
  textHash: string;
  paragraphs: BilingualParagraphPair[];
  fromCache: boolean;
  cachedPageNumbers: number[];
  translatedAt: number;
  durationMs?: number;
  fallbackUsed?: string;
}

export interface BilingualPrivacyBlocked {
  engineLabel: string;
  blockedItems: Array<{ itemKey: string; title: string; reasons: string[] }>;
  hasLocalLibreTranslate: boolean;
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface BilingualReaderConfig {
  engine: BilingualConfiguredEngineId;
  autoTranslate: boolean;
  prefetchNextPage: boolean;
  viewMode: BilingualViewMode;
  libreTranslateUrl: string;
  azureRegion: string;
  /** Last user-selected Bilingual Reader target language code (empty = inherit Translation Language / UI locale) */
  targetLang?: string;
  /** Automatically display translated text inside Zotero Reader's text selection popup (default: true) */
  selectionPopupAutoTranslate?: boolean;
  /** Automatically display translated text when clicking a saved highlight in Zotero Reader (default: false) */
  annotationPopupAutoTranslate?: boolean;
}

export interface BilingualReaderConfigSummary extends BilingualReaderConfig {
  hasDeepLKey: boolean;
  hasAzureKey: boolean;
  hasGoogleKey: boolean;
  hasLibreTranslateKey: boolean;
}

// ── Epic 29 — "Weekly Field Pulse" Personalized New-Paper Radar ──────────────

export type FieldPulseSourceId = "openalex" | "arxiv" | "semantic_scholar" | "pubmed";
export type FieldPulseLookbackDays = 7 | 14 | 30;
export type FieldPulseAutoCheckIntervalDays = 3 | 7 | 14;
export type FieldPulseFocusPreset =
  | "balanced"
  | "citation_radar"
  | "deep_niche"
  | "broad_discovery"
  | "custom";
export type FieldPulseDismissReason =
  | "off_topic"
  | "already_know"
  | "too_broad"
  | "wrong_subfield"
  | "other";

export interface FieldPulseRankingWeights {
  topicSemantic: number;
  citationLink: number;
  authorVenue: number;
  recencyImpact: number;
}

export interface FieldPulsePersonalizationProfile {
  focusPreset: FieldPulseFocusPreset;
  weights: FieldPulseRankingWeights;
  boostTopics: string[];
  mutedTopics: string[];
  followedAuthors: string[];
  preferredVenues: string[];
  useResearchPersona: boolean;
  preferOpenAccess: boolean;
  useFastLlmSummaries: boolean;
  maxDigestItems: number;
}

export interface FieldPulseConfig {
  watchedCollectionKeys: string[];
  lookbackDays: FieldPulseLookbackDays;
  enabledSources: FieldPulseSourceId[];
  /** Opt-in weekly background check — strictly OFF by default until user enables it */
  autoCheckEnabled: boolean;
  autoCheckIntervalDays: FieldPulseAutoCheckIntervalDays;
  personalization: FieldPulsePersonalizationProfile;
}

export interface FieldPulseCollectionOption {
  key: string;
  name: string;
  path: string;
  itemCount: number;
  publicItemCount: number;
  isProtected: boolean;
  protectedReason?: string;
}

export interface FieldPulseSeedWork {
  itemKey: string;
  collectionKey: string;
  collectionName: string;
  title: string;
  year?: number;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  weight: number;
}

export interface FieldPulseCollectionFingerprint {
  collectionKey: string;
  collectionName: string;
  collectionPath: string;
  totalItems: number;
  publicItemsUsed: number;
  excludedProtectedItems: number;
  excludedUnpublishedItems: number;
  topKeywords: Array<{ term: string; score: number }>;
  topAuthors: Array<{ name: string; count: number }>;
  topVenues: Array<{ name: string; count: number }>;
  seedWorks: FieldPulseSeedWork[];
  publicQueries: string[];
  hasEmbeddingCentroid: boolean;
  embeddingItemCount: number;
}

export interface FieldPulseFeedbackEntry {
  paperId: string;
  title: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  normalizedTitle: string;
  terms: string[];
  authors: string[];
  venue?: string;
  reason?: FieldPulseDismissReason;
  collectionKey?: string;
  vector?: number[];
  timestamp: number;
}

export interface FieldPulseScoreBreakdown {
  topicSemantic: number;
  citationLink: number;
  authorVenue: number;
  recencyImpact: number;
  tasteAdjustment: number;
  usedSemanticVector: boolean;
  /** Immutable baseline topic/semantic score prior to boost/persona/muted modifiers (prevents offline rerank drift) */
  baseTopicSemantic?: number;
  /** Immutable baseline collection-only author/venue affinity prior to followed/preferred/taste modifiers */
  baseAuthorVenue?: number;
  /** Immutable baseline recency/citation score prior to preferOpenAccess bonus */
  baseRecencyImpact?: number;
}

export interface FieldPulseCitedLibraryRef {
  itemKey: string;
  title: string;
  year?: number;
  collectionKey: string;
  collectionName: string;
}

export interface FieldPulseDigestItem {
  id: string;
  title: string;
  authors: string[];
  publishedDate?: string;
  year?: number;
  venue?: string;
  abstractText?: string;
  url: string;
  openAccessPdfUrl?: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  citationCount?: number;
  sources: FieldPulseSourceId[];
  relevanceScore: number;
  scoreBreakdown: FieldPulseScoreBreakdown;
  matchedCollectionKey: string;
  matchedCollectionName: string;
  matchedCollectionKeys: string[];
  matchedKeywords: string[];
  matchedBoostTopics: string[];
  matchedAuthors: string[];
  matchedVenue?: string;
  /** Immutable authors matched purely from watched collection fingerprints (for reversible offline reranking) */
  collectionMatchedAuthors?: string[];
  /** Immutable venue matched purely from watched collection fingerprints (for reversible offline reranking) */
  collectionMatchedVenue?: string;
  citesLibraryPapers: FieldPulseCitedLibraryRef[];
  whyItMatters: string;
  whyItMattersSource: "lexical" | "fast_llm";
  liked?: boolean;
  bookmarked?: boolean;
  importedItemKey?: string;
  discoveredAt: number;
}

export interface FieldPulseSourceRunStatus {
  source: FieldPulseSourceId;
  ok: boolean;
  fetchedCount: number;
  error?: string;
}

export interface FieldPulseTasteMemorySummary {
  likedCount: number;
  dismissedCount: number;
  bookmarkedCount: number;
  learnedPositiveTerms: Array<{ term: string; weight: number }>;
  learnedNegativeTerms: Array<{ term: string; weight: number }>;
  learnedPositiveAuthors: string[];
  hasSemanticTasteAdaptation: boolean;
}

export interface FieldPulseDigestRun {
  id: string;
  generatedAt: number;
  lookbackDays: FieldPulseLookbackDays;
  rankingMode: "semantic_hybrid" | "lexical_bm25";
  embeddingModel?: string;
  usedFastLlmSummaries: boolean;
  fingerprints: FieldPulseCollectionFingerprint[];
  totalCandidatesFetched: number;
  deduplicatedInLibrary: number;
  filteredDismissed: number;
  filteredOutsideWindow: number;
  excludedProtectedCollections: number;
  excludedProtectedItems: number;
  excludedUnpublishedItems: number;
  sourceStatuses: FieldPulseSourceRunStatus[];
  items: FieldPulseDigestItem[];
}

export interface FieldPulseBookmarkedPaper {
  item: FieldPulseDigestItem;
  savedAt: number;
}

export interface FieldPulseCacheFile {
  schemaVersion: 1;
  lastCheckedAt?: number;
  lastViewedAt?: number;
  unreadCount: number;
  lastDigest?: FieldPulseDigestRun;
  dismissedPapers: FieldPulseFeedbackEntry[];
  positiveFeedback: FieldPulseFeedbackEntry[];
  bookmarkedPapers: FieldPulseBookmarkedPaper[];
}

export interface FieldPulsePreviewPaper {
  id: string;
  title: string;
  relevanceScore: number;
  matchedCollectionName: string;
  publishedDate?: string;
  hasOaPdf: boolean;
  citesCount: number;
  whyItMatters: string;
}

export interface FieldPulseStatusSummary {
  config: FieldPulseConfig;
  watchedCollectionLabels: Array<{ key: string; name: string }>;
  lastCheckedAt?: number;
  unreadCount: number;
  digestItemCount: number;
  topPreviewItems: FieldPulsePreviewPaper[];
  hasSemanticIndex: boolean;
  hasFastLlmModel: boolean;
  isScanning: boolean;
}

export interface FieldPulseInitContext {
  config: FieldPulseConfig;
  collections: FieldPulseCollectionOption[];
  privacyGuardActive: boolean;
  lastCheckedAt?: number;
  unreadCount: number;
  digest: FieldPulseDigestRun | null;
  bookmarkedPapers: FieldPulseBookmarkedPaper[];
  dismissedPapers: FieldPulseFeedbackEntry[];
  tasteSummary: FieldPulseTasteMemorySummary;
  hasSemanticIndex: boolean;
  semanticEmbeddingModel?: string;
  hasFastLlmModel: boolean;
  fastLlmModelLabel?: string;
  hasResearchPersona: boolean;
  isScanning: boolean;
  autoScanOnOpen?: boolean;
}

export interface FieldPulseScanProgress {
  requestId: string;
  phase:
    | "fingerprinting"
    | "querying_citations"
    | "querying_topics"
    | "deduplicating"
    | "reranking"
    | "summarizing"
    | "done";
  detail?: string;
  percent: number;
  sourceStatuses?: FieldPulseSourceRunStatus[];
}

// ── Epic 31 — Spatial "Research Canvas" Whiteboard ───────────────────────────

export type ResearchCanvasNodeKind = "paper" | "quote" | "figure" | "note" | "frame";

export type ResearchCanvasFrameKind = "group" | "cluster" | "contradiction";

export type ResearchCanvasEdgeSide = "auto" | "top" | "right" | "bottom" | "left";

export type ResearchCanvasEdgeRelation =
  | "extends"
  | "refutes"
  | "supports"
  | "uses_dataset"
  | "outperforms"
  | "inspired_by"
  | "custom";

export type ResearchCanvasColorToken =
  | "default"
  | "blue"
  | "green"
  | "amber"
  | "rose"
  | "purple"
  | "teal";

export type ResearchCanvasExportFormat = "json_canvas" | "svg" | "markdown";

export type ResearchCanvasSynthesisMode = "related_work" | "research_plan" | "summary";

export interface ResearchCanvasViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export interface ResearchCanvasNode {
  id: string;
  kind: ResearchCanvasNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: ResearchCanvasColorToken;
  zIndex?: number;
  /** Shared paper/source linkage (live Zotero PDF jump) */
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  annotationKey?: string;
  pageNumber?: number;
  pageIndex?: number;
  rects?: number[][];
  /** Paper card fields */
  title?: string;
  authors?: string[];
  year?: number;
  venue?: string;
  tags?: string[];
  doi?: string;
  abstractSnippet?: string;
  brief?: PrismPaperBrief | null;
  briefExpanded?: boolean;
  /** Quote / highlight card fields */
  quoteText?: string;
  comment?: string;
  highlightColor?: string;
  paperTitle?: string;
  authorYear?: string;
  /** Figure / equation crop card fields */
  caption?: string;
  imageDataUrl?: string;
  /** Sticky note / hypothesis card fields */
  markdown?: string;
  /** Group / cluster / contradiction frame fields */
  frameLabel?: string;
  frameKind?: ResearchCanvasFrameKind;
  frameSubtitle?: string;
  /** Conflict-free sync timestamps */
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface ResearchCanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide: ResearchCanvasEdgeSide;
  toSide: ResearchCanvasEdgeSide;
  relation: ResearchCanvasEdgeRelation;
  label: string;
  color?: ResearchCanvasColorToken;
  dashed?: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface ResearchCanvasBoard {
  id: string;
  name: string;
  description?: string;
  collectionKey?: string;
  viewport: ResearchCanvasViewport;
  nodes: ResearchCanvasNode[];
  edges: ResearchCanvasEdge[];
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface ResearchCanvasStore {
  schemaVersion: 1;
  activeBoardId: string;
  boards: ResearchCanvasBoard[];
  updatedAt: number;
}

export interface ResearchCanvasPaperCandidate {
  itemKey: string;
  libraryID: number;
  attachmentKey?: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  tags: string[];
  doi?: string;
  hasBrief?: boolean;
}

export interface ResearchCanvasClusterPlan {
  id: string;
  label: string;
  subtitle?: string;
  color: ResearchCanvasColorToken;
  nodeIds: string[];
}

export interface ResearchCanvasPrivacyBlock {
  providerName: string;
  model: string;
  matches: PrivacyMatchDetail[];
  localOptions: Array<{
    profileId: string;
    providerName: string;
    model: string;
  }>;
}

// ── Epic 38 — Visual Paper-to-Paper "Diff" & Delta Reader (/diff) ─────────

export type PaperDiffProgressPhase = "resolving" | "extracting" | "diffing" | "verifying";

export type PaperDiffRelationship =
  | "extends"
  | "outperforms"
  | "refutes"
  | "replaces"
  | "complements";

export type PaperDiffMethodChangeKind = "replaced" | "added" | "removed" | "refined";

export type PaperDiffFairRerunVerdict =
  | "identical_rerun"
  | "reported_numbers"
  | "partial_rerun"
  | "different_setup"
  | "unclear";

export interface PaperDiffAnchor {
  paper: "A" | "B";
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  pageNumber: number;
  quote: string;
  verified: boolean;
}

export interface PaperDiffPaperRef {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authorsYear: string;
  shortLabel: string;
  year?: string;
  venue?: string;
  pageCount?: number;
}

export interface PaperDiffMethodChange {
  id: string;
  aspect: string;
  kind: PaperDiffMethodChangeKind;
  baseApproach: string;
  targetApproach: string;
  whyItMatters: string;
  baseAnchor?: PaperDiffAnchor;
  targetAnchor?: PaperDiffAnchor;
}

export interface PaperDiffEquationDelta {
  id: string;
  label: string;
  baseLatex: string;
  targetLatex: string;
  changedPart: string;
  explanation: string;
  baseAnchor?: PaperDiffAnchor;
  targetAnchor?: PaperDiffAnchor;
}

export interface PaperDiffExperimentOverlap {
  sharedDatasets: string[];
  newDatasetsInTarget: string[];
  droppedDatasetsFromBase: string[];
  metricChanges: string[];
  fairRerunVerdict: PaperDiffFairRerunVerdict;
  fairRerunDetail: string;
  baseAnchor?: PaperDiffAnchor;
  targetAnchor?: PaperDiffAnchor;
}

export interface PaperDiffQuantDelta {
  id: string;
  metric: string;
  benchmark: string;
  baseValue: string;
  targetValue: string;
  deltaText: string;
  direction: "improved" | "regressed" | "mixed" | "neutral";
  tradeoffOrCaveat?: string;
  baseAnchor?: PaperDiffAnchor;
  targetAnchor?: PaperDiffAnchor;
}

export interface PaperDiffCaveat {
  id: string;
  kind: "compute" | "memory" | "assumption" | "data" | "scope" | "other";
  summary: string;
  detail: string;
  baseAnchor?: PaperDiffAnchor;
  targetAnchor?: PaperDiffAnchor;
}

export interface PaperDiffPayload {
  id: string;
  basePaper: PaperDiffPaperRef;
  targetPaper: PaperDiffPaperRef;
  focusHint?: string;
  coreDelta: string;
  unchangedFoundation?: string;
  relationship: PaperDiffRelationship;
  methodChanges: PaperDiffMethodChange[];
  equationDeltas: PaperDiffEquationDelta[];
  experimentOverlap: PaperDiffExperimentOverlap;
  quantitativeDeltas: PaperDiffQuantDelta[];
  caveats: PaperDiffCaveat[];
  verifiedAnchorCount: number;
  totalAnchorCount: number;
  privacyLocalOnly?: boolean;
  model?: string;
  createdAt: number;
  updatedAt: number;
}

export interface PaperDiffPrivacyBlocked {
  providerName: string;
  model: string;
  blockedItems: Array<{ itemKey: string; title: string; reasons: string[] }>;
  localProviders: Array<{ id: string; name: string; model: string }>;
}

// ── Epic 39: Verified Research Gap & Novelty Finder (/research-gaps) ────────

export type ResearchGapStatus = "still_open" | "partially_addressed" | "already_solved";

export type ResearchGapNoveltyLevel = "high" | "medium" | "low";

export type ResearchGapsProgressPhase =
  | "resolving"
  | "extracting"
  | "mining"
  | "cross_checking"
  | "verifying";

export type ResearchGapsExportFormat = "markdown" | "docx" | "zotero_note";

export interface ResearchGapPaperRef {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authorsYear: string;
  shortLabel: string;
  year?: string;
  venue?: string;
  pageCount?: number;
  /** True when surfaced via Tier 1 Semantic Index outside the user's explicit selection */
  isLibraryNeighbor?: boolean;
}

export interface ResearchGapEvidenceAnchor {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  paperShortLabel: string;
  year?: string;
  pageNumber: number;
  quote: string;
  verified: boolean;
  /** Brief context of the stated limitation or failure mode */
  note?: string;
}

export interface ResearchGapResolutionClaim {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  paperShortLabel: string;
  year?: string;
  pageNumber: number;
  quote: string;
  verified: boolean;
  /** How this newer paper addressed (fully or partially) the earlier limitation */
  howAddressed: string;
  isLibraryNeighbor?: boolean;
}

export interface ResearchGapTheme {
  id: string;
  title: string;
  status: ResearchGapStatus;
  novelty: ResearchGapNoveltyLevel;
  summary: string;
  /** Specific sub-gap left unresolved when status is "partially_addressed" */
  remainingSubGap?: string;
  limitationEvidence: ResearchGapEvidenceAnchor[];
  resolutions: ResearchGapResolutionClaim[];
  candidateHypotheses: string[];
  validationChecklist: string[];
}

export interface ResearchGapsProposalDraft {
  markdown: string;
  citations: CitationAnchor[];
  generatedAt: number;
  model?: string;
}

export interface ResearchGapsPayload {
  id: string;
  title: string;
  scopeLabel: string;
  libraryID?: number;
  focusQuery?: string;
  yearSpan?: string;
  papers: ResearchGapPaperRef[];
  libraryNeighborCount: number;
  themes: ResearchGapTheme[];
  stillOpenCount: number;
  partiallyAddressedCount: number;
  alreadySolvedCount: number;
  verifiedAnchorCount: number;
  totalAnchorCount: number;
  proposalDraft?: ResearchGapsProposalDraft;
  privacyLocalOnly?: boolean;
  model?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ResearchGapsPrivacyBlocked {
  providerName: string;
  model: string;
  blockedItems: Array<{ itemKey: string; title: string; reasons: string[] }>;
  localProviders: Array<{ id: string; name: string; model: string }>;
}

// ── Epic 40: Preprint -> Published Venue Upgrade Detector & Smart Reading Queue ──

export type PreprintServerKind =
  | "arxiv"
  | "biorxiv"
  | "medrxiv"
  | "ssrn"
  | "chemrxiv"
  | "research_square"
  | "osf"
  | "openreview"
  | "generic_preprint";

export type PreprintUpgradeMatchStatus =
  | "upgrade_found"
  | "duplicate_published"
  | "still_preprint"
  | "already_published"
  | "excluded_protected"
  | "excluded_unpublished_draft";

export type PreprintUpgradeProgressPhase =
  | "resolving"
  | "privacy_filter"
  | "querying"
  | "verifying";

export interface PreprintFieldDiff {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface PreprintDuplicateLibraryMatch {
  itemKey: string;
  libraryID?: number;
  title: string;
  venue?: string;
  year?: string;
  attachmentCount: number;
  annotationCount: number;
}

export interface PreprintUpgradeItemResult {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authorsYear: string;
  currentItemType: string;
  preprintServer?: PreprintServerKind;
  preprintBadge?: string;
  preprintYear?: string;
  arxivId?: string;
  currentDoi?: string;
  status: PreprintUpgradeMatchStatus;
  /** Published match metadata when status is upgrade_found or duplicate_published */
  matchedTitle?: string;
  matchedVenue?: string;
  matchedItemType?: "conferencePaper" | "journalArticle";
  matchedYear?: string;
  matchedDoi?: string;
  matchedPages?: string;
  matchedVolume?: string;
  matchedIssue?: string;
  matchedPublisher?: string;
  matchedUrl?: string;
  oaPdfUrl?: string;
  matchSource?: "crossref" | "openalex" | "semantic_scholar" | "arxiv";
  titleSimilarity?: number;
  authorOverlap?: number;
  fieldDiffs: PreprintFieldDiff[];
  /** Proposed raw field map ready for libraryMutationManager.proposeUpdateMetadata */
  proposedFields?: Record<string, string>;
  duplicatePublishedItem?: PreprintDuplicateLibraryMatch;
  exclusionReason?: string;
}

export interface PreprintUpgradePayload {
  id: string;
  title: string;
  scopeLabel: string;
  libraryID?: number;
  scannedCount: number;
  preprintCount: number;
  upgradeFoundCount: number;
  duplicateCount: number;
  stillPreprintCount: number;
  alreadyPublishedCount: number;
  excludedProtectedCount: number;
  excludedDraftCount: number;
  items: PreprintUpgradeItemResult[];
  createdAt: number;
  updatedAt: number;
}

export type ReadingQueueProgressPhase =
  | "resolving"
  | "scoring_local"
  | "reading_times"
  | "enriching";

export type ReadingEffortTier = "quick" | "moderate" | "deep";

export interface ReadingQueueSignalBreakdown {
  semantic: number;
  unread: number;
  citation: number;
  recency: number;
}

export interface ReadingQueueItem {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authorsYear: string;
  year?: string;
  venue?: string;
  rank: number;
  score: number;
  signals: ReadingQueueSignalBreakdown;
  semanticSimilarity?: number;
  isUnread: boolean;
  annotationCount: number;
  hasPdf: boolean;
  pageCount?: number;
  estimatedWords?: number;
  skimMinutes: number;
  deepReadMinutes: number;
  effortTier: ReadingEffortTier;
  citationCount?: number;
  citationsPerYear?: number;
  inCollectionCentrality?: number;
  hasBrief: boolean;
  briefOneLiner?: string;
  isPrivacyProtected?: boolean;
  reasons: string[];
}

export interface ReadingQueuePayload {
  id: string;
  title: string;
  scopeLabel: string;
  libraryID?: number;
  totalPapers: number;
  unreadCount: number;
  quickSkimCount: number;
  usedTier1Centroid: boolean;
  usedCitationVelocity: boolean;
  protectedLocalOnlyCount: number;
  items: ReadingQueueItem[];
  createdAt: number;
  updatedAt: number;
}

// ── Epic 41: Guided Paper Skim & Auto-Highlight Roadmap (/guide-read) ───────

export type GuidedReadPriority = "must_read" | "skim" | "skip";

export type GuidedReadPassageRole =
  | "core_claim"
  | "key_method"
  | "headline_result"
  | "main_limitation"
  | "experimental_setup";

export type GuidedReadProgressPhase =
  | "resolving"
  | "extracting"
  | "planning"
  | "verifying";

export interface GuidedReadPrivacyBlocked {
  paperTitle: string;
  matchedLabels: string[];
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface GuidedReadSectionItem {
  id: string;
  heading: string;
  priority: GuidedReadPriority;
  pageNumber: number;
  endPageNumber?: number;
  estimatedMinutes: number;
  takeaway: string;
  whyPriority?: string;
  anchorQuote?: string;
  verified: boolean;
}

export interface GuidedReadKeyPassage {
  id: string;
  role: GuidedReadPassageRole;
  colorHex: string;
  label: string;
  pageNumber: number;
  quote: string;
  comment: string;
  matchConfidence: number;
  verified: boolean;
  pageCorrected?: boolean;
}

export interface GuidedReadPayload {
  id: string;
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  paperTitle: string;
  authorsYear?: string;
  venue?: string;
  totalPages: number;
  estimatedSkimMinutes: number;
  estimatedDeepReadMinutes: number;
  mustReadMinutes: number;
  personaActive: boolean;
  personaSummary?: string;
  focusAngle?: string;
  tldr: string;
  sections: GuidedReadSectionItem[];
  keyPassages: GuidedReadKeyPassage[];
  verifiedPassagesCount: number;
  totalPassagesCount: number;
  verifiedSectionsCount: number;
  totalSectionsCount: number;
  hasPdf: boolean;
  createdAt: number;
  updatedAt: number;
}

// ── Epic 42: Prerequisite Reading Path Builder (/reading-path) ──────────────

export type ReadingPathLevel = 1 | 2 | 3;

export type ReadingPathRelation = "inspired_by" | "extends";

export type ReadingPathOwnershipStatus = "in_library" | "missing" | "concept_only";

export type ReadingPathProgressPhase =
  | "resolving"
  | "extracting"
  | "enriching"
  | "building";

export interface ReadingPathPrivacyBlocked {
  paperTitle: string;
  matchedLabels: string[];
  localProviders: Array<{ id: string; name: string; model: string }>;
}

export interface ReadingPathStep {
  id: string;
  stepNumber: number;
  level: ReadingPathLevel;
  conceptTitle: string;
  paperTitle: string;
  authors?: string[];
  authorsYear?: string;
  year?: number;
  venue?: string;
  citationCount?: number;
  doi?: string;
  arxivId?: string;
  url?: string;
  openAccessPdfUrl?: string;
  whatToLearn: string;
  whyNeeded?: string;
  citedOnPage?: number;
  citedQuote?: string;
  citedPageVerified?: boolean;
  prerequisiteIds: string[];
  relationToNext: ReadingPathRelation;
  isTargetPaper?: boolean;
  ownership: ReadingPathOwnershipStatus;
  itemKey?: string;
  libraryID?: number;
  attachmentKey?: string;
  hasPdf?: boolean;
  hasBrief?: boolean;
  briefOneLiner?: string;
  briefCoreQuestion?: string;
  briefKeyMethod?: string;
  briefMainFindings?: string[];
  estimatedMinutes?: number;
}

export interface ReadingPathPayload {
  id: string;
  targetItemKey: string;
  targetAttachmentKey?: string;
  targetLibraryID?: number;
  targetTitle: string;
  targetAuthorsYear?: string;
  targetVenue?: string;
  focusAngle?: string;
  overview: string;
  steps: ReadingPathStep[];
  inLibraryCount: number;
  missingCount: number;
  missingOaCount: number;
  conceptOnlyCount: number;
  totalEstimatedMinutes: number;
  offlineMode: boolean;
  privacyProtected: boolean;
  openAlexEnrichedCount: number;
  pdfReferencesCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ResearchCanvasSeedPayload {
  source?:
    | "collection"
    | "items"
    | "citation_graph"
    | "contradiction_radar"
    | "annotation"
    | "xray"
    | "paper_diff"
    | "research_gaps"
    | "reading_path";
  boardTitle?: string;
  collectionKey?: string;
  itemKeys?: string[];
  libraryID?: number;
  /** Pre-built quote/figure/frame nodes or semantic edges (e.g. from Contradiction Radar, Citation Graph, X-Ray Lens, Paper Diff, Research Gaps, or Prerequisite Reading Path) */
  annotations?: AnnotationSearchResult[];
  contradictionReport?: ContradictionRadarReport;
  readingPath?: ReadingPathPayload;
  paperDiffNote?: {
    title: string;
    markdown: string;
  };
  researchGapNotes?: Array<{
    id: string;
    title: string;
    markdown: string;
    color?: ResearchCanvasColorToken;
    linkedItemKeys: string[];
    resolutionItemKeys?: string[];
  }>;
  xrayFigure?: {
    caption: string;
    imageDataUrl?: string;
    itemKey?: string;
    attachmentKey?: string;
    libraryID?: number;
    pageNumber?: number;
    paperTitle?: string;
    latex?: string;
  };
  graphEdges?: Array<{
    fromItemKey: string;
    toItemKey: string;
    relation: ResearchCanvasEdgeRelation;
    label: string;
  }>;
}

export interface ResearchCanvasInitContext {
  store: ResearchCanvasStore;
  collections: Array<{ key: string; name: string; path: string; itemCount: number }>;
  recentPapers: ResearchCanvasPaperCandidate[];
  hasSemanticIndex: boolean;
  activeModelLabel?: string;
  privacyGuardActive: boolean;
  pendingSeedNodes?: ResearchCanvasNode[];
  pendingSeedEdges?: ResearchCanvasEdge[];
  pendingSeedBoardTitle?: string;
  pendingSeedNotice?: string;
  lastSyncedAt?: number;
}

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
        anchorId?: string;
      }
    | {
        type: "ui:openHistoryWindow";
        initialFilter?: ChatHistoryAttachmentFilter;
      }
    | {
        type: "ui:openExtractionWindow";
        selectionMode?: "selected" | "active" | "keep";
        preselectedItemKeys?: string[];
      }
    | {
        type: "ui:openExtractionViewerWindow";
        table?: ExtractionTableState;
        tableId?: string;
        viewMode?: "rows" | "columns";
        showInlineQuotes?: boolean;
        expandAllCells?: boolean;
        compactDensity?: boolean;
        filterQuery?: string;
      }
    | {
        type: "ui:openVisualPreview";
        payload: VisualPreviewPayload;
      }
    | { type: "ui:setStorageMode"; storageMode: StorageMode }
    | { type: "ui:setFontSize"; fontSize: number }
    | { type: "ui:setUiFontSize"; uiFontSize: number }
    | { type: "ui:setToggleShortcut"; shortcut: string }
    | { type: "ui:setMaxToolSteps"; maxToolSteps: number }
    | { type: "ui:setShowCostEstimates"; showCostEstimates: boolean }
    | { type: "ui:setAutoCompactEnabled"; enabled: boolean }
    | { type: "ui:setAutoCompactThresholdPct"; thresholdPct: number }
    | { type: "ui:setSkillRibbonVisible"; visible: boolean }
    | { type: "ui:setSkillRibbonLayout"; layout: SkillRibbonLayout }
    | { type: "ui:setEnableItemPaneBrief"; enabled: boolean }
    | { type: "ui:setAutoGenerateBriefOnSelect"; enabled: boolean }
    | { type: "ui:setSendWhileStreamingMode"; mode: SendWhileStreamingMode }
    | { type: "ui:setEnableProviderNativeTools"; enabled: boolean }
    | { type: "ui:setEnablePromptCaching"; enabled: boolean }
    | { type: "ui:setExcludeReferencesFromRag"; enabled: boolean }
    | { type: "ui:getDiagnosticsReport" }
    | { type: "ui:setAutoTaskRouting"; enabled: boolean }
    | { type: "ui:setResearchPersona"; persona: ResearchPersonaConfig }
    | { type: "ui:setUiLocale"; uiLocale: UiLocalePreference }
    | { type: "ui:setStarterPrompts"; starterPrompts: StarterPromptItem[] }
    | { type: "ui:setLibraryActions"; config: LibraryContextActionsConfig }
    | { type: "ui:getSpendDashboard" }
    | { type: "ui:resetUsageStats" }
    | { type: "ui:setMonthlySpendAlertUsd"; thresholdUsd: number }
    | { type: "ui:setPrivacyGuard"; privacyGuard: PrivacyGuardConfig }
    | { type: "ui:setAgentApprovalPolicy"; policy: AgentApprovalPolicyConfig }
    | { type: "ui:checkForUpdates" }
    | { type: "ui:installUpdate"; force?: boolean }
    | { type: "ui:setAutoCheckUpdates"; enabled: boolean }
    | { type: "ui:skipUpdateVersion"; version: string }
    | { type: "ui:openAddonsManager" }
    | { type: "ui:openExternalUrl"; url: string }
    | { type: "ui:exportSettingsBackup" }
    | { type: "ui:pickSettingsBackupFile" }
    | { type: "ui:applySettingsBackup"; rawJson: string }
    | { type: "ui:searchMentions"; requestId: string; query: string }
    | { type: "ui:readClipboard"; requestId?: string; mode?: "attach" | "preview" }
    | { type: "ui:attachSelectedAnnotations" }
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
    | { type: "ui:downloadImage"; src: string; filenameHint?: string }
    | {
        type: "ui:downloadFile";
        filename: string;
        mimeType?: string;
        dataUrl?: string;
        textContent?: string;
        assetId?: string;
        storeKey?: string;
        scope?: ChatScope;
      }
    | {
        type: "ui:requestMediaAssets";
        storeKey: string;
        scope: ChatScope;
        assetIds: string[];
      }
    | {
        type: "ui:approveProposal";
        proposalId: string;
        selectedItemIds?: string[];
        selectedOccurrenceIndex?: number | "all";
        proposal?: ApprovalProposal;
        storeKey?: string;
        scope?: ChatScope;
        libraryID?: number;
      }
    | {
        type: "ui:rejectProposal";
        proposalId: string;
        proposal?: ApprovalProposal;
        storeKey?: string;
        scope?: ChatScope;
        libraryID?: number;
      }
    | {
        type: "ui:undoProposal";
        proposalId: string;
        proposal?: ApprovalProposal;
        storeKey?: string;
        scope?: ChatScope;
        libraryID?: number;
      }
    | {
        type: "ui:submitClarification";
        clarificationId: string;
        answers: ClarificationAnswer[];
        skipped?: boolean;
      }
    | {
        type: "ui:saveReplyAsNote";
        title: string;
        markdown: string;
        parentItemKey?: string | null;
        standalone: boolean;
        citations?: CitationAnchor[];
        images?: Array<{ src: string; alt?: string }>;
        tags?: string[];
        libraryID?: number;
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
    | { type: "ui:testInboundMcp" }
    | { type: "ui:saveMcpServer"; input: ExternalMcpSaveInput }
    | { type: "ui:deleteMcpServer"; serverId: string }
    | { type: "ui:toggleMcpServer"; serverId: string; enabled: boolean }
    | { type: "ui:testMcpServer"; serverId: string }
    | { type: "ui:startMcpOAuth"; serverId: string; saveInput?: ExternalMcpSaveInput }
    | { type: "ui:cancelMcpOAuth"; serverId: string }
    | { type: "ui:signOutMcpOAuth"; serverId: string }
    | { type: "ui:saveWebSearchConfig"; input: WebSearchSaveInput }
    | { type: "ui:saveWebAiHandoffConfig"; config: WebAiHandoffConfig }
    | {
        type: "ui:openInWebAi";
        target: WebAiTargetId;
        itemKeys?: string[];
        selectedText?: string;
        pageNumber?: number | null;
        userPrompt?: string;
      }
    | { type: "ui:saveSkill"; skill: PrismSkill }
    | { type: "ui:saveAndRunSkill"; skill: PrismSkill }
    | { type: "ui:deleteSkill"; skillId: string }
    | { type: "ui:toggleSkill"; skillId: string; enabled: boolean }
    | { type: "ui:toggleSkillPin"; skillId: string; pinned: boolean }
    | { type: "ui:reorderSkills"; orderedSkillIds: string[] }
    | { type: "ui:importSkillMarkdown"; markdown: string }
    | { type: "ui:backupSkillsToNote" }
    | { type: "ui:restoreSkillsFromNote" }
    | { type: "ui:exportSkillMarkdown"; skillId: string }
    | { type: "ui:getExtractionSources" }
    | { type: "ui:getExtractionCatalog" }
    | { type: "ui:getExtractionHistory" }
    | { type: "ui:loadExtractionHistory"; id: string }
    | { type: "ui:renameExtractionHistory"; id: string; title: string }
    | { type: "ui:togglePinExtractionHistory"; id: string }
    | { type: "ui:deleteExtractionHistory"; id: string }
    | { type: "ui:clearExtractionHistory" }
    | {
        type: "ui:runExtraction";
        targetKind: "items" | "collection" | "selected" | "active";
        sourceKey?: string;
        sourceLabel?: string;
        itemKeys?: string[];
        columns: ExtractionColumn[];
        /** Legacy profile-only override (kept for backward compatibility) */
        providerId?: string;
        /** Composite `"profileId::modelId"` route override selected freely by the user */
        modelRoute?: string;
      }
    | {
        type: "ui:retryExtractionRow";
        tableId: string;
        itemKey: string;
        providerId?: string;
        modelRoute?: string;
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
        /** Optional newly generated/pasted binary media blobs to persist as synced Zotero media attachments */
        pendingMedia?: PendingMediaBlob[];
        immediate?: boolean;
        /** When true, writes ONLY to the device-local profile cache (never uploads an in-progress streaming placeholder to Zotero Sync). */
        localOnly?: boolean;
      }
    | {
        type: "ui:deleteChatHistory";
        store: PaperChatStore;
        deletedSessionId: string;
        deleteAll?: boolean;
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
    | {
        type: "ui:getChatHistoryOverview";
        requestId?: string;
        query?: string;
        filter?: ChatHistoryAttachmentFilter;
        sortBy?: ChatHistorySortBy;
      }
    | {
        type: "ui:rebuildChatHistory";
        requestId?: string;
        query?: string;
        filter?: ChatHistoryAttachmentFilter;
        sortBy?: ChatHistorySortBy;
      }
    | {
        type: "ui:openHistorySession";
        storeKey: string;
        libraryID?: number;
        sessionId: string;
        nodeId?: string;
      }
    | {
        type: "ui:toggleHistorySessionPin";
        storeKey: string;
        libraryID?: number;
        sessionId: string;
        query?: string;
        filter?: ChatHistoryAttachmentFilter;
        sortBy?: ChatHistorySortBy;
      }
    | {
        type: "ui:renameHistorySession";
        storeKey: string;
        libraryID?: number;
        sessionId: string;
        title: string;
        query?: string;
        filter?: ChatHistoryAttachmentFilter;
        sortBy?: ChatHistorySortBy;
      }
    | {
        type: "ui:deleteHistorySession";
        storeKey: string;
        libraryID?: number;
        sessionId: string;
        deleteAllInStore?: boolean;
        query?: string;
        filter?: ChatHistoryAttachmentFilter;
        sortBy?: ChatHistorySortBy;
      }
    | { type: "ui:jumpToCitation"; citation: CitationAnchor }
    | {
        type: "ui:openZoteroPaper";
        itemKey: string;
        attachmentKey?: string;
        libraryID?: number;
      }
    | {
        type: "ui:saveFileToZotero";
        storeKey: string;
        sessionId: string;
        nodeId: string;
        assetId?: string;
        filename: string;
        mimeType: string;
        byteSize?: number;
        dataUrl?: string;
        textContent?: string;
        itemKey?: string | null;
        scope: ChatScope;
      }
    | {
        type: "ui:getOcrStatus";
        itemKey?: string | null;
      }
    | {
        type: "ui:startVisionOcr";
        itemKey: string;
        pageNumbers?: number[];
        forceRerun?: boolean;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:pauseVisionOcr";
        itemKey?: string;
      }
    | {
        type: "ui:cancelVisionOcr";
        itemKey?: string;
      }
    | {
        type: "ui:clearVisionOcrCache";
        itemKey: string;
        attachmentKey?: string;
      }
    | {
        type: "ui:exportOcrToNote";
        itemKey: string;
        attachmentKey?: string;
      }
    | {
        type: "ui:embedOcrTextLayer";
        itemKey: string;
        attachmentKey?: string;
        forceAllPages?: boolean;
      }
    | { type: "ui:openUrl"; url: string }
    | { type: "ui:openMailto"; url: string }
    | { type: "ui:submitFeedback"; input: FeedbackSubmitInput }
    | { type: "ui:setAutoErrorReporting"; enabled: boolean }
    | { type: "ui:reportError"; report: AutoErrorReportInput }
    | { type: "ui:setTourCompleted"; completed: boolean }
    | { type: "ui:requestLaunchTour"; mode?: "welcome" | "tour" }
    | { type: "ui:copyText"; text: string }
    | {
        type: "ui:openCitationGraphWindow";
        seedItemKeys?: string[];
        collectionKey?: string;
        mode?: CitationGraphMode;
        selectionMode?: "selected" | "active" | "collection";
      }
    | { type: "ui:graphReady" }
    | {
        type: "ui:buildCitationGraph";
        requestId: string;
        seedItemKeys: string[];
        mode: CitationGraphMode;
        libraryID?: number;
        forceRefresh?: boolean;
        maxNodes?: number;
      }
    | {
        type: "ui:cancelCitationGraph";
        requestId: string;
      }
    | {
        type: "ui:graphInspectNode";
        requestId: string;
        nodeId: string;
        itemKey?: string;
        libraryID?: number;
      }
    | {
        type: "ui:graphProposeImport";
        requestId: string;
        nodes: CitationGraphImportNodeInput[];
        collectionKey?: string;
        collectionName?: string;
        libraryID?: number;
      }
    | {
        type: "ui:graphCommitImport";
        requestId: string;
        proposalId: string;
        selectedItemIds: string[];
        proposal: ApprovalProposal;
        nodeIdBySpecId: Record<string, string>;
        libraryID?: number;
      }
    | {
        type: "ui:graphUndoImport";
        requestId: string;
        proposalId: string;
        proposal: ApprovalProposal;
        nodeIdBySpecId: Record<string, string>;
      }
    | {
        type: "ui:graphOpenInChat";
        itemKeys: string[];
        compare?: boolean;
        libraryID?: number;
      }
    | {
        type: "ui:graphAddToExtraction";
        itemKeys: string[];
        libraryID?: number;
      }
    | {
        type: "ui:runContradictionRadar";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        focusQuery?: string;
        sourceLabel?: string;
        matrixHints?: ContradictionRadarMatrixHint[];
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelContradictionRadar";
        requestId: string;
      }
    | {
        type: "ui:draftContradictionParagraph";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        report: ContradictionRadarReport;
        kind: ContradictionDraftKind;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:exportContradictionRadar";
        requestId: string;
        report: ContradictionRadarReport;
        format: ContradictionRadarExportFormat;
      }
    | {
        type: "ui:launchContradictionRadarFromExtraction";
        itemKeys: string[];
        sourceLabel?: string;
        libraryID?: number;
        matrixHints?: ContradictionRadarMatrixHint[];
      }
    | {
        type: "ui:savePinnedModels";
        pinnedModels: PinnedModelRoute[];
      }
    | {
        type: "ui:startPaperTriage";
        requestId: string;
        itemKeys: string[];
        libraryID?: number;
        options: PaperTriageOptions;
        storeKey?: string;
        sessionId?: string;
      }
    | {
        type: "ui:cancelPaperTriage";
        requestId: string;
      }
    | {
        type: "ui:launchHighlightsOutline";
        collectionKey?: string;
        itemKeys?: string[];
        libraryID?: number;
        sourceLabel?: string;
      }
    | {
        type: "ui:sendSideQuestion";
        request: SideQuestionStreamRequest;
      }
    | {
        type: "ui:cancelSideQuestion";
        requestId: string;
      }
    | {
        type: "ui:runXRayAnalysis";
        request: XRayRunRequest;
      }
    | {
        type: "ui:cancelXRayAnalysis";
        requestId: string;
      }
    | {
        type: "ui:openSlidesWindow";
        itemKeys?: string[];
        libraryID?: number;
        focusHint?: string;
        seedContextSummary?: string;
        deckId?: string;
      }
    | {
        type: "ui:planSlideDeck";
        request: SlidesGenerateRequest;
      }
    | {
        type: "ui:generateSlideDeck";
        request: SlidesGenerateRequest;
      }
    | {
        type: "ui:cancelSlideDeck";
        requestId: string;
      }
    | {
        type: "ui:searchSlideSourcePapers";
        requestId: string;
        query: string;
        libraryID?: number;
      }
    | {
        type: "ui:duplicateSlideDeckHistory";
        deckId: string;
      }
    | {
        type: "ui:regenerateSingleSlide";
        request: SlidesRegenerateSlideRequest;
      }
    | {
        type: "ui:slidesAgentChat";
        request: SlideDeckAgentChatRequest;
      }
    | {
        type: "ui:cancelSlidesAgentChat";
        requestId: string;
      }
    | {
        type: "ui:renderSlidePdfPage";
        requestId: string;
        itemKey: string;
        pageNumber: number;
        libraryID?: number;
      }
    | {
        type: "ui:recropSlideFigure";
        request: SlidesRecropFigureRequest;
      }
    | {
        type: "ui:autoDetectSlidePdfFigures";
        requestId: string;
        itemKey: string;
        pageNumber: number;
        libraryID?: number;
      }
    | {
        type: "ui:saveSlideDeckLocal";
        deck: PrismSlideDeck;
      }
    | {
        type: "ui:loadSlideDeckHistory";
        deckId?: string;
      }
    | {
        type: "ui:deleteSlideDeckHistory";
        deckId: string;
      }
    | {
        type: "ui:exportSlideDeck";
        requestId: string;
        deck: PrismSlideDeck;
        format: SlideExportFormat;
      }
    | {
        type: "ui:saveSlideDeckToZotero";
        requestId: string;
        deck: PrismSlideDeck;
        format: "pptx" | "marp_md";
        targetItemKey?: string | null;
        libraryID?: number;
      }
    | {
        type: "ui:openBenchmarkWindow";
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        focusHint?: string;
        sourceLabel?: string;
        matrixSnapshot?: ExtractionTableState;
        datasetId?: string;
      }
    | {
        type: "ui:runBenchmarkExtraction";
        request: BenchmarkExtractRequest;
      }
    | {
        type: "ui:cancelBenchmarkExtraction";
        requestId: string;
      }
    | {
        type: "ui:searchBenchmarkSourcePapers";
        requestId: string;
        query: string;
        libraryID?: number;
      }
    | {
        type: "ui:importBenchmarkMatrix";
        requestId: string;
        matrixId: string;
      }
    | {
        type: "ui:saveBenchmarkLocal";
        dataset: BenchmarkExplorerDataset;
      }
    | {
        type: "ui:loadBenchmarkHistory";
        datasetId?: string;
      }
    | {
        type: "ui:deleteBenchmarkHistory";
        datasetId: string;
      }
    | {
        type: "ui:exportBenchmark";
        requestId: string;
        format: BenchmarkExportFormat;
        filenameBase: string;
        content?: string;
        pngDataUrl?: string;
      }
    | {
        type: "ui:saveBenchmarkToZotero";
        requestId: string;
        format: "svg" | "csv";
        content: string;
        title: string;
        targetItemKey?: string | null;
        libraryID?: number;
      }
    | {
        type: "ui:runMathAudit";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelMathAudit";
        requestId: string;
      }
    | {
        type: "ui:exportMathAudit";
        requestId: string;
        report: MathTableAuditReport;
        format: MathTableAuditExportFormat;
      }
    | {
        type: "ui:runToyRepro";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
        seedEquationLatex?: string;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelToyRepro";
        requestId: string;
      }
    | {
        type: "ui:exportToyReproNotebook";
        requestId: string;
        payload: ToyReproNotebookPayload;
        format: ToyReproExportFormat;
      }
    | {
        type: "ui:saveToyReproToZotero";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        payload: ToyReproNotebookPayload;
        libraryID?: number;
      }
    | {
        type: "ui:runCodeBridge";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey?: string;
        libraryID?: number;
        repoUrl?: string;
        focusHint?: string;
        localCodeSnippet?: string;
        forceRefresh?: boolean;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelCodeBridge";
        requestId: string;
      }
    | {
        type: "ui:exportCodeBridge";
        requestId: string;
        report: CodeBridgeReport;
        format: CodeBridgeExportFormat;
      }
    | {
        type: "ui:saveCodeBridgeToken";
        token: string;
      }
    | {
        type: "ui:clearCodeBridgeToken";
      }
    | {
        type: "ui:listDeepResearchCollections";
        libraryID?: number;
      }
    | {
        type: "ui:prepareDeepResearchPlan";
        requestId: string;
        topic: string;
        scope: DeepResearchScope;
        format: DeepResearchOutputFormat;
        collectionKeys?: string[];
        seedItemKeys?: string[];
        libraryID?: number;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:runDeepResearch";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        topic: string;
        scope: DeepResearchScope;
        format: DeepResearchOutputFormat;
        collectionKeys?: string[];
        seedItemKeys?: string[];
        libraryID?: number;
        subQuestions?: DeepResearchSubQuestion[];
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelDeepResearch";
        requestId: string;
      }
    | {
        type: "ui:deepResearchProposeImport";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        papers: DeepResearchExternalPaperCandidate[];
        targetCollectionKey?: string;
        libraryID?: number;
      }
    | {
        type: "ui:deepResearchExport";
        requestId: string;
        report: DeepResearchReport;
        citations?: CitationAnchor[];
        format: DeepResearchExportFormat;
      }
    | {
        type: "ui:setBilingualReaderOpen";
        open: boolean;
      }
    | {
        type: "ui:translateBilingualPage";
        requestId: string;
        itemKey?: string;
        attachmentKey?: string;
        libraryID?: number;
        pageNumber: number;
        targetLang?: string;
        engine?: BilingualTranslationEngineId;
        forceRetranslate?: boolean;
        overrideLocalProviderId?: string;
        overrideLocalModel?: string;
      }
    | {
        type: "ui:cancelBilingualTranslation";
        requestId?: string;
      }
    | {
        type: "ui:saveBilingualConfig";
        config: Partial<BilingualReaderConfig>;
        secrets?: {
          deepl?: string | null;
          microsoft_byok?: string | null;
          google_byok?: string | null;
          libretranslate?: string | null;
        };
      }
    | {
        type: "ui:clearBilingualCache";
        attachmentKey: string;
      }
    | {
        type: "ui:exportBilingualReading";
        requestId: string;
        attachmentKey: string;
        itemKey?: string;
        libraryID?: number;
        paperTitle?: string;
        targetLang: string;
        format: BilingualExportFormat;
        scope: BilingualExportScope;
        currentPage?: number;
        rangeStart?: number;
        rangeEnd?: number;
      }
    | {
        type: "ui:openFieldPulseWindow";
        collectionKey?: string;
        autoScan?: boolean;
      }
    | {
        type: "ui:saveFieldPulseConfig";
        config: FieldPulseConfig;
        rerankCached?: boolean;
      }
    | {
        type: "ui:runFieldPulseScan";
        requestId: string;
        configOverride?: FieldPulseConfig;
      }
    | {
        type: "ui:cancelFieldPulseScan";
        requestId: string;
      }
    | {
        type: "ui:fieldPulseFeedback";
        action: "like" | "unlike" | "dismiss" | "restore_dismissed" | "bookmark" | "unbookmark";
        paperId: string;
        item?: FieldPulseDigestItem;
        reason?: FieldPulseDismissReason;
      }
    | {
        type: "ui:fieldPulseResetFeedback";
        scope: "all" | "dismissed" | "likes";
      }
    | {
        type: "ui:fieldPulseProposeImport";
        requestId: string;
        items: FieldPulseDigestItem[];
      }
    | {
        type: "ui:fieldPulseCommitImport";
        requestId: string;
        proposalId: string;
        paperIds: string[];
      }
    | {
        type: "ui:fieldPulseRejectImport";
        requestId: string;
        proposalId: string;
      }
    | {
        type: "ui:fieldPulseUndoImport";
        requestId: string;
        proposalId: string;
        paperIds: string[];
      }
    | {
        type: "ui:fieldPulseMarkViewed";
      }
    | {
        type: "ui:openCanvasWindow";
        seed?: ResearchCanvasSeedPayload;
      }
    | {
        type: "ui:canvasSaveStore";
        store: ResearchCanvasStore;
      }
    | {
        type: "ui:canvasSearchLibrary";
        requestId: string;
        query: string;
        collectionKey?: string;
      }
    | {
        type: "ui:canvasHydrateItems";
        requestId: string;
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        dropX?: number;
        dropY?: number;
      }
    | {
        type: "ui:canvasResolveDrop";
        requestId: string;
        snapshot: {
          types: string[];
          dataByType: Record<string, string>;
          mozFilePaths?: string[];
          hasBrowserFiles?: boolean;
        };
        dropX: number;
        dropY: number;
      }
    | {
        type: "ui:canvasJumpToSource";
        itemKey?: string;
        attachmentKey?: string;
        libraryID?: number;
        pageNumber?: number;
        pageIndex?: number;
        rects?: number[][];
        quoteText?: string;
      }
    | {
        type: "ui:canvasAutoCluster";
        requestId: string;
        nodes: ResearchCanvasNode[];
        overrideProviderId?: string;
        overrideModel?: string;
        offlineOnly?: boolean;
      }
    | {
        type: "ui:canvasSynthesizeRegion";
        requestId: string;
        nodes: ResearchCanvasNode[];
        edges: ResearchCanvasEdge[];
        mode: ResearchCanvasSynthesisMode;
        target: "canvas_note" | "workspace_chat";
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:canvasExport";
        requestId: string;
        board: ResearchCanvasBoard;
        format: ResearchCanvasExportFormat;
      }
    | {
        type: "ui:canvasImportJsonCanvas";
        requestId: string;
      }
    | {
        type: "ui:runPaperDiff";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        baseItemKey: string;
        targetItemKey: string;
        baseLibraryID?: number;
        targetLibraryID?: number;
        focusHint?: string;
        autoOrderByYear?: boolean;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelPaperDiff";
        requestId: string;
      }
    | {
        type: "ui:launchPaperDiffFromWindow";
        baseItemKey: string;
        targetItemKey: string;
        baseLibraryID?: number;
        targetLibraryID?: number;
        focusHint?: string;
      }
    | {
        type: "ui:runResearchGaps";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        focusQuery?: string;
        sourceLabel?: string;
        matrixHints?: ContradictionRadarMatrixHint[];
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelResearchGaps";
        requestId: string;
      }
    | {
        type: "ui:draftResearchGapsProposal";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        payload: ResearchGapsPayload;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:exportResearchGaps";
        requestId: string;
        payload: ResearchGapsPayload;
        format: ResearchGapsExportFormat;
      }
    | {
        type: "ui:launchResearchGapsFromWindow";
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        focusQuery?: string;
        sourceLabel?: string;
        matrixHints?: ContradictionRadarMatrixHint[];
      }
    | {
        type: "ui:runPreprintUpgrade";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        sourceLabel?: string;
      }
    | {
        type: "ui:cancelPreprintUpgrade";
        requestId: string;
      }
    | {
        type: "ui:proposePreprintUpgrades";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        libraryID?: number;
        selectedItems: Array<{
          itemKey: string;
          itemType?: string;
          fields: Record<string, string>;
        }>;
      }
    | {
        type: "ui:runReadingQueue";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        sourceLabel?: string;
      }
    | {
        type: "ui:cancelReadingQueue";
        requestId: string;
      }
    | {
        type: "ui:generateReadingQueueBrief";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey: string;
        libraryID?: number;
      }
    | {
        type: "ui:runGuidedRead";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelGuidedRead";
        requestId: string;
      }
    | {
        type: "ui:proposeGuidedReadHighlights";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey: string;
        libraryID?: number;
        passages: Array<{
          pageNumber: number;
          quoteText: string;
          color: string;
          comment: string;
          tags?: string[];
        }>;
      }
    | {
        type: "ui:runReadingPath";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelReadingPath";
        requestId: string;
      }
    | {
        type: "ui:proposeReadingPathImport";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        libraryID?: number;
        papers: Array<{
          stepId: string;
          title: string;
          authors?: string[];
          year?: number;
          venue?: string;
          doi?: string;
          arxivId?: string;
          url?: string;
          openAccessPdfUrl?: string;
          reason?: string;
        }>;
      }
    | {
        type: "ui:openReadingPathBrief";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKey: string;
        libraryID?: number;
      }
    | {
        type: "ui:launchReadingPathFromWindow";
        itemKey: string;
        libraryID?: number;
        focusHint?: string;
      }
    | {
        type: "ui:loadCollectionMemory";
        forceSync?: boolean;
      }
    | {
        type: "ui:upsertCollectionMemoryItems";
        collectionKey: string;
        collectionName?: string;
        libraryID?: number;
        items: CollectionMemoryDraftInput[];
      }
    | {
        type: "ui:deleteCollectionMemoryItem";
        collectionKey: string;
        itemId: string;
      }
    | {
        type: "ui:toggleCollectionMemoryHubEnabled";
        collectionKey: string;
        collectionName?: string;
        enabled: boolean;
      }
    | {
        type: "ui:toggleCollectionMemoryGlobalEnabled";
        enabled: boolean;
      }
    | {
        type: "ui:updateCollectionMemoryHubSettings";
        collectionKey: string;
        collectionName?: string;
        maxPromptChars?: number;
      }
    | {
        type: "ui:exportCollectionMemory";
        collectionKey: string;
        format: CollectionMemoryExportFormat;
      }
    | {
        type: "ui:saveTagTaxonomy";
        config: TagTaxonomyConfig;
      }
    | {
        type: "ui:harvestLibraryTags";
        libraryID?: number;
      }
    | {
        type: "ui:scanTagHygiene";
        libraryID?: number;
      }
    | {
        type: "ui:runTagHygieneAiSynonyms";
        libraryID?: number;
        mode?: "auto" | "fast_llm" | "embedding";
      }
    | {
        type: "ui:applyTagConsolidation";
        libraryID?: number;
        merges: Array<{ sourceTags: string[]; targetTag: string }>;
      }
    | {
        type: "ui:pruneOrphanTags";
        libraryID?: number;
        tags: string[];
      }
    | {
        type: "ui:undoTagConsolidation";
        snapshotId: string;
      }
    | {
        type: "ui:exportTagTaxonomyFile";
        format: TagTaxonomyExportFormat;
        content: string;
      }
    | {
        type: "ui:importTagTaxonomyFile";
      }
    | {
        type: "ui:runControlledAutoTag";
        requestId: string;
        storeKey: string;
        sessionId: string;
        nodeId: string;
        itemKeys?: string[];
        libraryID?: number;
        userInstruction?: string;
        overrideProviderId?: string;
        overrideModel?: string;
      }
    | {
        type: "ui:cancelControlledAutoTag";
        requestId: string;
      }
  );

// ============================================================================
// Epic 44 — Living Collection Knowledge Hub (Cross-Chat Project Memory)
// ============================================================================

export type CollectionMemorySection = "finding" | "conflict" | "glossary" | "hypothesis";

export type CollectionMemorySourceKind =
  | "manual"
  | "chat_pin"
  | "contradiction_radar"
  | "research_gaps"
  | "math_audit"
  | "extraction_matrix"
  | "canvas_note";

export type CollectionMemoryExportFormat = "markdown" | "obsidian" | "zotero_note";

export interface CollectionMemoryItem {
  /** Immutable UUID for conflict-free LWW + tombstone cross-device sync */
  id: string;
  section: CollectionMemorySection;
  title: string;
  content: string;
  sourceKind: CollectionMemorySourceKind;
  /** Optional Zotero paper item key provenance (clickable jump + FR-44.3 privacy check) */
  sourceItemKey?: string;
  sourceLibraryId?: number;
  sourceItemTitle?: string;
  sourceAuthorYear?: string;
  /** 1-based page number provenance */
  pageNumber?: number;
  /** Collection keys belonging to the source item at capture time (FR-44.3 defense in depth) */
  sourceCollectionKeys?: string[];
  /** True when captured from a Privacy-Guardrail-protected item or collection */
  capturedFromProtectedSource?: boolean;
  /** Optional short status badge e.g. "Consensus", "Direct Conflict", "Discrepancy" */
  badge?: string;
  /** Pinned items are prioritized first within the bounded <collection_memory> prompt prefix */
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CollectionMemoryDraftInput {
  id?: string;
  section: CollectionMemorySection;
  title: string;
  content: string;
  sourceKind?: CollectionMemorySourceKind;
  sourceItemKey?: string;
  sourceLibraryId?: number;
  sourceItemTitle?: string;
  sourceAuthorYear?: string;
  pageNumber?: number;
  sourceCollectionKeys?: string[];
  capturedFromProtectedSource?: boolean;
  badge?: string;
  pinned?: boolean;
}

export interface CollectionMemoryTombstone {
  id: string;
  deletedAt: number;
}

export interface CollectionMemoryHub {
  collectionKey: string;
  collectionName: string;
  libraryID?: number;
  /** Per-collection toggle for injecting `<collection_memory>` into chats touching this collection */
  enabled: boolean;
  /** Bounded prompt character cap (600..4000, default 2500) */
  maxPromptChars?: number;
  items: CollectionMemoryItem[];
  tombstones: CollectionMemoryTombstone[];
  updatedAt: number;
}

export interface CollectionMemoryStore {
  schemaVersion: 1;
  /** Global quick-pause toggle mirroring Research Persona 1-click pause */
  globalEnabled: boolean;
  hubs: Record<string, CollectionMemoryHub>;
  updatedAt: number;
}

// ============================================================================
// Epic 48 — Controlled-Vocabulary Taxonomy Auto-Tagger & Library Tag Governance
// ============================================================================

export type TagFacetSelectionMode = "single" | "multi";
export type TagTaxonomyExportFormat = "json" | "yaml" | "markdown";

export interface TagTaxonomyTagEntry {
  /** Canonical tag stored in Zotero (e.g., "method/federated-learning" or "survey") */
  tag: string;
  /** Optional short definition helping both humans and LLMs disambiguate usage */
  description?: string;
  /** Optional aliases / synonyms that map deterministically to this canonical tag */
  aliases?: string[];
}

export interface TagTaxonomyFacet {
  id: string;
  /** Facet display name (e.g., "Domain", "Method", "Dataset", "Modality", "Status") */
  name: string;
  /** Optional hierarchical namespace prefix (e.g., "method/", "domain/") */
  prefix?: string;
  /** Optional short description of the facet */
  description?: string;
  /** Selection policy: single-select vs. multi-select (up to maxSelections) */
  selectionMode: TagFacetSelectionMode;
  /** Max selections per paper when selectionMode === "multi" (1..10, default 3) */
  maxSelections: number;
  /** Optional accent color hex token */
  color?: string;
  /** Canonical tag entries belonging to this facet */
  tags: TagTaxonomyTagEntry[];
}

export interface TagTaxonomyConfig {
  /** Strict Mode: true = allow ONLY canonical taxonomy tags; false = flag new proposals as unchecked candidates */
  strictMode: boolean;
  /** Max total canonical/synonym tags suggested per paper across all facets (1..20, default 6) */
  maxTagsPerPaper?: number;
  /** Ordered facet groups */
  facets: TagTaxonomyFacet[];
  /** Optional global synonym aliases (alias -> canonical tag) */
  globalAliases?: Record<string, string>;
  updatedAt?: number;
}

export interface HarvestedLibraryTag {
  name: string;
  count: number;
}

export type TagHygieneMergeReason =
  | "case_punctuation"
  | "singular_plural"
  | "taxonomy_alias"
  | "ai_semantic";

export interface TagHygieneMergeSuggestion {
  id: string;
  reason: TagHygieneMergeReason;
  /** Source library tags that would be renamed/merged into `targetTag` */
  sourceTags: HarvestedLibraryTag[];
  /** Proposed canonical target tag */
  targetTag: string;
  /** Estimated number of distinct paper-tag updates */
  affectedItemEstimate: number;
  /** Confidence 0..1 */
  confidence: number;
  /** Human-readable rationale */
  rationale: string;
  /** Selected by default in Hygiene review UI */
  selected?: boolean;
}

export interface TagHygieneReport {
  libraryID: number;
  scannedAt: number;
  totalTags: number;
  totalApplications: number;
  taxonomyTagCount: number;
  taxonomyCoveragePct: number;
  mergeSuggestions: TagHygieneMergeSuggestion[];
  orphanTags: Array<{ name: string; count: number; inTaxonomy: boolean }>;
  unmappedTags: HarvestedLibraryTag[];
}

export interface TagHygieneUndoSnapshot {
  snapshotId: string;
  libraryID: number;
  appliedAt: number;
  description: string;
  affectedItemCount: number;
  mergedTagCount: number;
}

export type ControlledAutoTagProgressPhase =
  | "preparing"
  | "extracting"
  | "classifying"
  | "validating"
  | "staging";

export interface ControlledAutoTagRunStats {
  totalPapers: number;
  taggedPapers: number;
  canonicalCount: number;
  synonymCount: number;
  newCandidateCount: number;
  droppedStrictCount: number;
  skippedProtectedCount: number;
  usedFallbackLibraryVocabulary: boolean;
}
