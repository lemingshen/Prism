# Graph Report - Prism  (2026-11-27)

## Corpus Check
- 209 files · ~438,537 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 12 file(s) not represented in the graph (top: .ftl 6, (none) 3, .example 1)

## Summary
- 2717 nodes · 9454 edges · 90 communities (83 shown, 7 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 67 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Sidebar Host & Message Bridge
- Research Extraction Matrix & Exports
- Spend Ledger & Cost Tracking
- Conversation Compaction & Stream Types
- Release Docs, Requirements & Guardrails
- Citations & Prompt Context Assembly
- Web & Academic Discovery Search
- Global Chat Search & History Index
- Runtime Package Dependencies
- Settings Window & Feedback UI
- Standalone Windows & i18n Controls
- Provider Settings & Starter Prompts
- Visual Preview & Diagram Rendering
- GitHub Release Automation Workflow
- Academic Citation Export & Shortcuts
- Localization & Ecosystem Settings
- PDF Annotation Search & Proposals
- Plugin Config & Update Checker
- Settings Backup, Privacy & NFR Tests
- Sidebar Chat UI & In-Chat Find
- Built-In Zotero Tools & Clarifications
- Message Bubble & Clarification Cards
- Mermaid & Graphviz SVG Renderer
- Provider Catalog & Model Store
- TipTap Live Markdown Composer
- Collection Paths & Zotero Note HTML
- Manual Testing Guides (v1.0 & v1.1)
- SVG Icons & Sidebar Action Components
- PDF Jump, Highlight & Reader Access
- Drag-and-Drop & File Classification
- User Feedback Delivery & Formatting
- LLM Provider Protocol Adapters
- Chat Store Persistence & Media Sync
- Local Semantic Index Manager
- Tree-Structured Chat Branching
- Markdown-It, KaTeX & Visual Engine
- Inbound Loopback MCP Server
- Plugin Startup Hooks & PDF Crop Capture
- Provider PDF Upload & pdf2md Adapter
- Background Compute Worker & Quote Matching
- Reusable SKILL.md Manager
- Task-Based Model Routing & Capabilities
- External MCP Client Manager
- Atomic Zotero Mutations & Undo Engine
- Streaming LLM Client & Tool Loop
- PDF Text Extraction & Evidence Catalog
- Read/Write Agent Approval Policy
- TipTap Inline Extras & Entities
- GitHub Actions CI Workflow
- OA Paper Import & PDF Verification
- Local-Only Privacy Guardrail Host
- Chat Store Serialization & Note Export
- Context Detection, Credentials & Logger
- Typora HTML & MathML Serialization
- Library Mutation Proposals & Taxonomy
- Dev Tooling & ESLint Config
- Markdown Block Parser & Syntax Highlight
- Research Persona & Translation Language
- Prompt Caching & Gemini Explicit Cache
- Zotero DB Helpers & Annotation Undo
- TypeScript Compiler Configuration
- Composer Caret Keyboard Navigation
- Structured Zotero Library Search
- LaTeX Math Expression Parser
- Hybrid Vector & Lexical Semantic Index
- Zotero Add-on Manifest
- Sticky Chat Auto-Scroll State Machine
- Bibliographic Metadata Diff & Repair
- At-Mention Autocomplete & Scoring
- Addon Bootstrap State & Entry
- Active Stream State Overlay & Recovery
- Zotero Plugin Build Scaffold
- NPM Scripts & Quality Gate
- Right-Side Chat Turn Navigation
- Zotero XPI Bootstrap Lifecycle
- Preact i18n Context Provider
- Zotero Note Patch & Line Diff
- LaTeX Symbol & Operator Tables
- Server-Sent Events Stream Parser
- Zotero Light & Dark Theme Sync
- Prism Toolbar Monochrome SVG Icon
- Prism Plugin Identity Config
- Prism Brand Favicon SVG Icon
- Package Author Metadata
- pdf2md Ambient Type Declarations
- CSS Asset Module Typings
- Zotero Prefs Type Definitions
- Fluent Localization Message Typings

## God Nodes (most connected - your core abstractions)
1. `SidebarHost` - 133 edges
2. `App()` - 108 edges
3. `ProviderSettings()` - 60 edges
4. `vitest` - 51 edges
5. `ExtractionApp()` - 50 edges
6. `getPref()` - 46 edges
7. `createUuid()` - 44 edges
8. `ApprovalProposal` - 43 edges
9. `redactSecrets()` - 42 edges
10. `SettingsApp()` - 37 edges

## Surprising Connections (you probably didn't know these)
- `Extraction Matrix HTML Shell (extraction.html)` --implements--> `Multi-Paper Research Extraction Matrix & Export Pipelines`  [INFERRED]
  addon/content/extraction.html → MANUAL_TESTING_GUIDE.md
- `makeSummary()` --calls--> `resolveModelCapabilities()`  [EXTRACTED]
  tests/core/providers.routing.test.ts → src/core/providers/catalog.ts
- `Dev Sandbox Log & Chat Store Isolation` --references--> `Tree-Structured Multi-Session Chat Schema & Conflict Merge (FR-2.2 / FR-2.3 / FR-2.6)`  [EXTRACTED]
  .agents/skills/zotero-prism-debug/SKILL.md → Requirements.md
- `Sidebar Chat HTML Shell (sidebar.html)` --implements--> `Native Zotero Right-Panel Integration & Responsive UI`  [INFERRED]
  addon/content/sidebar.html → MANUAL_TESTING_GUIDE.md
- `Settings Window HTML Shell (settings.html)` --implements--> `Four-Category BYOK Provider Profiles & Live SOTA Models`  [INFERRED]
  addon/content/settings.html → MANUAL_TESTING_GUIDE.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Prism Local-First Zero-Secret Privacy Architecture** — requirements_zero_backend_byok, requirements_secure_local_credentials, requirements_v1_1_local_only_privacy_guardrail, requirements_v1_1_secret_free_settings_backup, requirements_v1_1_local_usage_spend_dashboard [INFERRED 0.95]
- **Gecko chrome:// Safe Markdown Rendering & Live Diagnostics** — gemini_gecko_nstreesanitizer_guardrail, gemini_inline_paper_citations, gemini_zero_cdn_offline_ui, agents_skills_zotero_prism_debug_skill_evidence_first_debugging, agents_skills_zotero_prism_debug_skill_esbuild_markdown_smoke_test [INFERRED 0.85]
- **Automated GitHub Release & Zotero SHA-512 Auto-Update Pipeline** — github_release_checklist_semver_and_tag_validation, github_release_checklist_changelog_heading_contract, github_release_checklist_release_workflow, github_release_checklist_floating_release_manifest, github_release_checklist_feedback_secret_injection, requirements_v1_1_ci_cd_and_update_indicator [EXTRACTED 1.00]
- **Zero-CDN Cache-Busted Addon HTML Entry Shells** — addon_content_sidebar_page, addon_content_settings_page, addon_content_extraction_page, addon_content_history_page, addon_content_preview_page [EXTRACTED 1.00]
- **Device-Local prism-cache Non-Synced Storage Architecture** — manual_testing_guide_semantic_index, manual_testing_guide_v1_1_global_chat_search, manual_testing_guide_v1_1_spend_dashboard [INFERRED 0.95]
- **Zero-Secret & Fail-Closed Local Privacy Governance** — manual_testing_guide_local_credential_storage, manual_testing_guide_v1_1_local_only_privacy_guardrail, manual_testing_guide_v1_1_onboarding_backup_ergonomics, manual_testing_guide_v1_1_nfr_compliance [INFERRED 0.85]

## Communities (90 total, 7 thin omitted)

### Community 0 - "Sidebar Host & Message Bridge"
Cohesion: 0.05
Nodes (22): toActiveStreamSnapshot(), upsertClarificationList(), upsertProposalList(), isExternalFileDragTypes(), buildImageExportFileName(), decodeBase64Bytes(), detectImageFormat(), FORMAT_TABLE (+14 more)

### Community 1 - "Research Extraction Matrix & Exports"
Cohesion: 0.06
Nodes (65): RFC-4180, buildCustomSelectionLabel(), buildExtractionPromptForPaper(), buildWorksheetXml(), buildZipArchive(), computeCrc32(), CRC32_TABLE, createEmptyExtractionHistoryStore() (+57 more)

### Community 2 - "Spend Ledger & Cost Tracking"
Cohesion: 0.06
Nodes (54): ActiveRoutableModelOption, appendUsageLedgerEntry(), buildUsageLedgerEntry(), BuildUsageLedgerEntryInput, calculateCacheSavingsUsd(), clampMonthlySpendAlertUsd(), createEmptyUsageLedger(), MAX_MONTHLY_SPEND_ALERT_USD (+46 more)

### Community 3 - "Conversation Compaction & Stream Types"
Cohesion: 0.07
Nodes (61): ActiveStreamState, buildCondensationPrompt(), buildNativeCompactionInstructions(), buildOptimizedCompactionSystemPrompt(), chunkCompactionTurns(), cleanMessageTextForCompaction(), CompactionBudget, computeCompactionBudget() (+53 more)

### Community 4 - "Release Docs, Requirements & Guardrails"
Cohesion: 0.06
Nodes (22): Chat History Turn Navigator & Sticky Auto-Scroll, Prism v1.0.0 Release, Prism v1.1.0 Release, 6-Locale Plugin-Wide Localization, Automated Release & Zotero Auto-Update Workflow (release.yml), Prism Build & Check Commands (npm run check), Zero-Key Academic & Web Search, Multi-Provider BYOK Engine (+14 more)

### Community 5 - "Citations & Prompt Context Assembly"
Cohesion: 0.07
Nodes (50): decomposeMcpSafetyPolicy(), buildCitationGroundingPrompt(), buildDefaultLabel(), buildInlineCitationClosingPrompt(), buildNativePdfCitationPrompt(), DefaultActivePaperAnchor, ensureInlineCitationMarkers(), escapeRegExp() (+42 more)

### Community 6 - "Web & Academic Discovery Search"
Cohesion: 0.10
Nodes (54): canonicalizeDedupeUrl(), decodeXmlAndHtmlEntities(), deduplicateAndRankWebHits(), DEFAULT_FREE_SEARCH_ENGINES, extractHttpUrlsFromText(), extractReadableTextFromHtml(), FREE_SEARCH_ENGINE_LIST, FreeSearchEngineMeta (+46 more)

### Community 7 - "Global Chat Search & History Index"
Cohesion: 0.09
Nodes (40): buildGroupedChatHistory(), buildIndexedChatStore(), buildSnippetAroundMatch(), ChatSearchIndex, ChatStoreIndexMeta, compareHistorySessions(), createEmptyChatSearchIndex(), getChatHistoryOverviewStats() (+32 more)

### Community 8 - "Runtime Package Dependencies"
Cohesion: 0.05
Nodes (53): dependencies, highlight.js@^11.12.0, katex@^0.18.10, lowlight@^3.3.0, markdown-it@^15.0.3, node-emoji@^2.2.0, @opendocsg/pdf2md@^0.4.0, preact@^11.2.0 (+45 more)

### Community 9 - "Settings Window & Feedback UI"
Cohesion: 0.08
Nodes (48): PLUGIN_NAME, buildSettingsSearchCatalog(), groupSettingsSearchResultsByTab(), hasWordBoundaryMatch(), HighlightSegment, normalizeQueryText(), scoreEntry(), searchSettings() (+40 more)

### Community 10 - "Standalone Windows & i18n Controls"
Cohesion: 0.10
Nodes (48): createTranslator(), formatRelativeTime(), resolveUiLocale(), sanitizeUiLocalePreference(), formatCompactModelName(), ChatSearchDrawer(), formatRelativeDate(), renderHighlightedSnippet() (+40 more)

### Community 11 - "Provider Settings & Starter Prompts"
Cohesion: 0.06
Nodes (46): countAutoExecuteOperations(), DEFAULT_AGENT_APPROVAL_POLICY, getCategoryApprovalState(), getCategoryOperations(), setCategoryApprovalMode(), UiLocalePreference, BuildSettingsBackupInput, PrismSettingsBackup (+38 more)

### Community 12 - "Visual Preview & Diagram Rendering"
Cohesion: 0.08
Nodes (39): preact, BRIDGE_CHANNEL, HostToUiMessage, ThemeSnapshot, UiToHostMessage, ChartSpecSvgView(), cloneSafeSvgNode(), CsvTablePreview() (+31 more)

### Community 13 - "GitHub Release Automation Workflow"
Cohesion: 0.04
Nodes (44): concurrency, cancel-in-progress, group, ADDON_ID, EVENT_NAME, GH_TOKEN, HAS_NOTES, INPUT_TAG (+36 more)

### Community 14 - "Academic Citation Export & Shortcuts"
Cohesion: 0.09
Nodes (40): AcademicCreator, AcademicItemMetadata, buildAnchorLookup(), CITEKEY_STOP_WORDS, escapeBibTeXValue(), extractArXivId(), extractExtraCitationKey(), extractFirstAuthorSurname() (+32 more)

### Community 15 - "Localization & Ecosystem Settings"
Cohesion: 0.10
Nodes (36): composeMcpSafetyPolicy(), getFreeEngineDescription(), getLocalizedResponseLanguageLabel(), getLocalizedTaskRoleMeta(), getNativeServerToolLabel(), getReasoningEffortHint(), getReasoningEffortLabel(), getSkillCategoryLabel() (+28 more)

### Community 16 - "PDF Annotation Search & Proposals"
Cohesion: 0.11
Nodes (39): buildZoteroSortIndex(), computePdfRectsFromTextItems(), filterAndRankAnnotations(), getAnnotationColorName(), getValidTransform(), mergePdfRects(), normalizeAnnotationColor(), parseDateCeilMs() (+31 more)

### Community 17 - "Plugin Config & Update Checker"
Cohesion: 0.11
Nodes (28): CHAT_HISTORY_SCHEMA_VERSION, CHAT_STORE_FILENAME, CHAT_STORE_TAG, NOTE_HARD_CHAR_LIMIT, NOTE_ROLLOVER_CHAR_LIMIT, PLUGIN_ID, PLUGIN_REF, PREFS_PREFIX (+20 more)

### Community 18 - "Settings Backup, Privacy & NFR Tests"
Cohesion: 0.11
Nodes (35): vitest, sanitizeAgentApprovalPolicy(), DEFAULT_RESEARCH_PERSONA, DEFAULT_PRIVACY_GUARD_CONFIG, EvaluatePrivacyGuardrailInput, expandProtectedCollectionKeys(), MAX_PROTECTED_COLLECTIONS, MAX_PROTECTED_TAGS (+27 more)

### Community 19 - "Sidebar Chat UI & In-Chat Find"
Cohesion: 0.10
Nodes (38): computeActiveStreamElapsedMs(), upsertToolActivity(), replaceClarificationInStore(), ChatTurnNavItem, deduplicateExternalFiles(), deduplicateMediaAttachments(), activateInChatFindMatch(), applyInChatFindHighlights() (+30 more)

### Community 20 - "Built-In Zotero Tools & Clarifications"
Cohesion: 0.10
Nodes (39): getBuiltinReadOperationForTool(), parseAgentApprovalPolicyPref(), shouldAutoExecuteOperation(), buildClarificationSummary(), buildProactiveClarificationPromptHint(), ClarificationCueCategory, cleanOptionLabel(), countExplicitParameterSignals() (+31 more)

### Community 21 - "Message Bubble & Clarification Cards"
Cohesion: 0.12
Nodes (38): SiblingInfo, AcademicCopyFormat, AttachedMentionContext, ClarificationAnswer, SlashCommandCandidate, ClarificationCard(), ClarificationCardProps, createInitialDrafts() (+30 more)

### Community 22 - "Mermaid & Graphviz SVG Renderer"
Cohesion: 0.10
Nodes (40): DIAGRAM_PALETTE, FlowchartInput, FlowchartNodeShape, layoutLayeredFlowchart(), mapDotShape(), measureVisualChars(), MermaidClassBox, MermaidFlowEdge (+32 more)

### Community 23 - "Provider Catalog & Model Store"
Cohesion: 0.08
Nodes (36): RFC-1918, buildImageGenerationRequest(), mapAspectRatioToOpenAiSize(), resolveImageGenerationProtocol(), FetchedModelEntry, inferModelFamilyContextWindow(), MAX_MODEL_CONTEXT_WINDOW, MAX_RECENT_FETCHED_MODELS (+28 more)

### Community 24 - "TipTap Live Markdown Composer"
Cohesion: 0.09
Nodes (37): @tiptap/core@^3.35.0, @tiptap/core, ParsedZoteroHtmlAnnotation, createPrismTipTapExtensions(), detectCodeFenceTrigger(), detectSetextHeadingTrigger(), hasTipTapDocContent(), looksLikeMarkdownText() (+29 more)

### Community 25 - "Collection Paths & Zotero Note HTML"
Cohesion: 0.08
Nodes (39): ACRONYM_TOKENS, ALLOWED_NOTE_HTML_TAGS, COLLECTION_MATCH_STOP_WORDS, CollectionLookupContext, createCollectionLookupContext(), decodePdfStringValue(), escapeHtml(), extractArxivPdfFromAtomXml() (+31 more)

### Community 26 - "Manual Testing Guides (v1.0 & v1.1)"
Cohesion: 0.10
Nodes (35): Extraction Matrix HTML Shell (extraction.html), Extraction Matrix Mount Root (#prism-extraction-root), Chat History HTML Shell (history.html), Chat History Mount Root (#prism-history-root), Visual Preview HTML Shell (preview.html), Visual Preview Mount Root (#prism-preview-root), Settings Window HTML Shell (settings.html), Settings Mount Root (#prism-settings-root) (+27 more)

### Community 27 - "SVG Icons & Sidebar Action Components"
Cohesion: 0.17
Nodes (33): AttachedContextItem, formatTokenCount(), ANNOTATION_TYPE_OPTIONS, AnnotationSearchDrawer(), formatShortDate(), ApprovalCard(), getSelectableIds(), ContextBudgetBar() (+25 more)

### Community 28 - "PDF Jump, Highlight & Reader Access"
Cohesion: 0.11
Nodes (34): decodeHtmlEntities(), ExtractedHtmlSectionPage, extractHtmlDocumentPages(), extractReadableTextFromHtml(), NAMED_ENTITIES, splitReadableTextIntoSectionPages(), mergeLineRects(), RectBox (+26 more)

### Community 29 - "Drag-and-Drop & File Classification"
Cohesion: 0.11
Nodes (34): ClassifiedDropActions, classifyDropSnapshot(), classifyExternalFile(), decodeFileUrlToLocalPath(), decodeHtmlEntities(), DropDataSnapshot, DropEffectValue, EXTENSIONLESS_TEXT_BASENAMES (+26 more)

### Community 30 - "User Feedback Delivery & Formatting"
Cohesion: 0.15
Nodes (33): buildFeedbackEndpointRequest(), buildFeedbackGitHubIssueUrl(), buildFeedbackGmailUrl(), buildFeedbackMailtoUrl(), BuiltFeedbackHttpRequest, CATEGORY_SUBJECT_TAGS, FEEDBACK_CATEGORY_ORDER, FEEDBACK_RECIPIENT_EMAIL (+25 more)

### Community 31 - "LLM Provider Protocol Adapters"
Cohesion: 0.08
Nodes (35): adaptMessagesForModelCapabilities(), ANTHROPIC_BUDGET_MAP, buildAnthropicMessages(), buildGeminiPayload(), buildGeminiUnifiedTool(), buildOpenAiMessages(), buildOpenAiResponsesInput(), BuiltImageGenerationRequest (+27 more)

### Community 32 - "Chat Store Persistence & Media Sync"
Cohesion: 0.20
Nodes (12): ChatSyncStatus, PaperChatStore, PendingMediaBlob, StorageMode, ChatStoreManager, getIoUtils(), getPathUtils(), hasStoreMeaningfulContent() (+4 more)

### Community 33 - "Local Semantic Index Manager"
Cohesion: 0.18
Nodes (10): ProviderProfile, SemanticIndexStatus, listLibraryCollectionsWithHierarchyStrict(), getIoUtils(), getPaperMetadataSnapshot(), getPathUtils(), isInternalItem(), resolveRegularParentFromAnyItem() (+2 more)

### Community 34 - "Tree-Structured Chat Branching"
Cohesion: 0.14
Nodes (32): activateNodePath(), appendCompactionCheckpoint(), appendNode(), buildLlmHistoryFromPath(), BuildLlmHistoryOptions, clampIndex(), collectReferencedMediaAssetIds(), createEmptySession() (+24 more)

### Community 35 - "Markdown-It, KaTeX & Visual Engine"
Cohesion: 0.10
Nodes (32): resolveEmojiShortcode(), escapeHtml(), PRISM_KATEX_OPTIONS, renderLatexWithKatex(), buildCitationIndex(), CALLOUT_META, createPrismMarkdownIt(), escapeAttr() (+24 more)

### Community 36 - "Inbound Loopback MCP Server"
Cohesion: 0.12
Nodes (22): buildInboundMcpConfigSnippet(), buildMcpJsonRpcError(), buildMcpJsonRpcSuccess(), extractMcpToolCallText(), isLoopbackAddress(), isMcpToolReadOnly(), JsonRpcRequest, JsonRpcResponse (+14 more)

### Community 37 - "Plugin Startup Hooks & PDF Crop Capture"
Cohesion: 0.12
Nodes (30): combineAnnotationTextAndComment(), applyLocalizedMenuElem(), createReaderPopupButton(), getActiveMainWindow(), getActiveSidebarHost(), getAddon(), getHostResolvedLocale(), getHostZoteroLocale() (+22 more)

### Community 38 - "Provider PDF Upload & pdf2md Adapter"
Cohesion: 0.11
Nodes (30): convertPdfBytesToMarkdownPages(), MarkdownPdfPage, MarkdownPdfResult, splitPdf2MdMarkdownIntoPages(), ANTHROPIC_FILES_BETA, buildFilesApiEndpointKey(), buildGeminiUploadStartUrl(), buildMultipartFormData() (+22 more)

### Community 39 - "Background Compute Worker & Quote Matching"
Cohesion: 0.14
Nodes (24): buildCompactSpanMap(), buildNormalizedSpanMap(), buildQuoteMatch(), collectUniqueSpanIndices(), computeSpanEdgeOffsets(), matchQuoteToTextSpans(), normalizeChar(), normalizeSnippet() (+16 more)

### Community 40 - "Reusable SKILL.md Manager"
Cohesion: 0.16
Nodes (19): buildMcpServerSlashTrigger(), buildMcpSlashCommandCandidates(), BUILTIN_RESEARCH_SKILLS, formatSkillCategoryBadge(), normalizeSkillCategory(), parseSkillMarkdown(), serializeSkillToMarkdown(), SKILL_CATEGORY_LABELS (+11 more)

### Community 41 - "Task-Based Model Routing & Capabilities"
Cohesion: 0.16
Nodes (31): isDedicatedImageGenerationModel(), isFastLightweightModel(), isLikelyEmbeddingModel(), isModelImageGenerationCapable(), resolveModelCapabilities(), ChatTurnAutoRouteDecision, ChatTurnAutoRouteInput, ChatTurnRouteReason (+23 more)

### Community 42 - "External MCP Client Manager"
Cohesion: 0.15
Nodes (19): doesMcpToolRequireApproval(), buildMcpJsonRpcRequest(), parseMcpHttpResponse(), ExternalMcpServerConfig, ExternalMcpServerSummary, McpDiscoveredTool, credentialStore, activeStdioProcs (+11 more)

### Community 43 - "Atomic Zotero Mutations & Undo Engine"
Cohesion: 0.10
Nodes (29): buildSafePdfBaseName(), parseCreatorName(), ProposedCollectionDiff, ProposedMcpToolCall, ProposedMetadataDiff, ProposedPaperImport, ProposedReadToolCall, ProposedTagDiff (+21 more)

### Community 44 - "Streaming LLM Client & Tool Loop"
Cohesion: 0.16
Nodes (25): buildEmbeddingRequest(), buildListModelsRequest(), buildProviderRequest(), mergeCustomHeaders(), parseEmbeddingResponse(), parseListModelsResponse(), parseListModelsResponseWithMetadata(), resolveEffectiveNativeServerTools() (+17 more)

### Community 45 - "PDF Text Extraction & Evidence Catalog"
Cohesion: 0.14
Nodes (30): ensurePdfContextLoaded(), renderPaperPageImages(), buildTurnEvidenceCatalog(), ExtractedPaperBundle, ExtractedPaperPage, extractPaperBundle(), isPrismInternal(), mergePagesIntoCache() (+22 more)

### Community 46 - "Read/Write Agent Approval Policy"
Cohesion: 0.09
Nodes (24): AGENT_APPROVAL_OPERATIONS, AGENT_READ_OPERATIONS, AGENT_WRITE_OPERATIONS, BUILTIN_READ_TOOL_OPERATION_MAP, createCategoryAgentApprovalPolicy(), createUniformAgentApprovalPolicy(), getAgentOperationCategory(), READ_OPERATION_SET (+16 more)

### Community 47 - "TipTap Inline Extras & Entities"
Cohesion: 0.11
Nodes (25): he@^2.0.0, he, decodeHtmlEntityToken(), EXTRA_EMOJI_ALIASES, CONTENTFUL_LEAF_NODE_TYPES, CreatePrismTipTapExtensionsOptions, isSafeMarkdownUrl(), PrismAbbr (+17 more)

### Community 48 - "GitHub Actions CI Workflow"
Cohesion: 0.07
Nodes (26): name, runs-on, steps, concurrency, cancel-in-progress, group, jobs, check-and-build (+18 more)

### Community 49 - "OA Paper Import & PDF Verification"
Cohesion: 0.17
Nodes (24): computeEffectiveTagChanges(), decodeBytesLatin1Slice(), deriveCandidatePdfUrls(), extractBytesFromHttpResponse(), extractPdfUrlsFromHtml(), getNonPaperUrlReason(), inspectDownloadedPdfIsPaper(), isLikelyNonPaperPdfUrl() (+16 more)

### Community 50 - "Local-Only Privacy Guardrail Host"
Cohesion: 0.17
Nodes (21): evaluatePrivacyGuardrail(), isLocalEndpointUrl(), isPrivacyGuardActive(), SemanticChunk, PRISM_CHAT_STORE_TAG, computeWorkerClient, CollectionHierarchyEntry, evaluateChatPrivacyForProvider() (+13 more)

### Community 51 - "Chat Store Serialization & Note Export"
Cohesion: 0.14
Nodes (22): decodeStoreFromNoteHtmlParts(), EncodedNotePart, encodeStoreToNoteHtmlParts(), escapeHtml(), exportSessionToMarkdown(), exportSessionToZoteroNoteHtml(), formatNodeMarkdown(), NOTE_CHAR_LIMIT (+14 more)

### Community 52 - "Context Detection, Credentials & Logger"
Cohesion: 0.09
Nodes (17): estimatePaperTokensFromPages(), extractVisibleViewportPassage(), extractYear(), getItemCollectionKeys(), resolvePaperAndAttachment(), summarizeAuthors(), ZoteroTabLike, ZoteroWindowLike (+9 more)

### Community 53 - "Typora HTML & MathML Serialization"
Cohesion: 0.22
Nodes (22): escapeXml(), renderLatexToMathMlHtml(), serializeMathMlNode(), BLOCK_TAGS, blockNodesToTyporaHtml(), childList(), cleanText(), domNodeToMarkdown() (+14 more)

### Community 54 - "Library Mutation Proposals & Taxonomy"
Cohesion: 0.20
Nodes (5): ApprovalProposal, createUuid(), isInternalItem(), isItemReadOnly(), LibraryMutationManager

### Community 55 - "Dev Tooling & ESLint Config"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.15.0, @eslint/js@^10.0.1, prettier@^3.10.1, @types/he@^1.2.3, @types/katex@^0.16.8, @types/markdown-it@^14.2.0, typescript@^6.0.3 (+12 more)

### Community 56 - "Markdown Block Parser & Syntax Highlight"
Cohesion: 0.15
Nodes (18): buildCitationIndex(), hasRichMarkdownPreviewContent(), MarkdownBlockNode, MarkdownInlineNode, parseMarkdownBlocks(), parseMarkdownInline(), parseTableAlignments(), splitTableRow() (+10 more)

### Community 57 - "Research Persona & Translation Language"
Cohesion: 0.20
Nodes (19): buildPersonaAndLanguageSystemPrompt(), buildTranslateSelectionPrompt(), MAX_COLLECTION_INSTRUCTION_CHARS, MAX_CUSTOM_LANGUAGE_CHARS, MAX_GLOBAL_PERSONA_CHARS, parseResearchPersonaPref(), resolveActivePersonaForContext(), ResolvedActivePersona (+11 more)

### Community 58 - "Prompt Caching & Gemini Explicit Cache"
Cohesion: 0.16
Nodes (18): buildPromptCacheKey(), supportsGeminiExplicitCaching(), PreparedProviderPdf, activeExplicitCaches, ActiveGeminiCacheEntry, buildGeminiAuthHeaders(), clearGeminiExplicitCacheState(), estimatePdfDocumentTokens() (+10 more)

### Community 59 - "Zotero DB Helpers & Annotation Undo"
Cohesion: 0.18
Nodes (12): AnnotationManager, annotationManager, PdfJsPageProxyLike, ensureTagCacheFreshForTags(), eraseZoteroItemsPermanently(), formatZoteroError(), getIoUtils(), GlobalIoUtils (+4 more)

### Community 60 - "TypeScript Compiler Configuration"
Cohesion: 0.11
Nodes (18): compilerOptions, esModuleInterop, isolatedModules, jsx, jsxImportSource, lib, module, moduleResolution (+10 more)

### Community 61 - "Composer Caret Keyboard Navigation"
Cohesion: 0.18
Nodes (12): applyComposerCaretNavigation(), ComposerNavigationAction, ComposerNavigationKey, ComposerNavigationKeyInput, detectMacPlatform(), findBoundaryPosition(), isComposerNavigationKey(), isSelectionContainedIn() (+4 more)

### Community 62 - "Structured Zotero Library Search"
Cohesion: 0.22
Nodes (17): getDescendantCollectionKeys(), filterAndRankStructuredItems(), tokenizeSearchQuery(), StructuredLibraryHit, StructuredLibraryQuery, extractMatchingPageSnippets(), extractVenue(), extractYear() (+9 more)

### Community 64 - "Hybrid Vector & Lexical Semantic Index"
Cohesion: 0.26
Nodes (14): buildTier1DocumentText(), chunkPdfPagesForTier2(), cosineSimilarity(), createEmptySemanticIndex(), hashTextContent(), lexicalRelevanceScore(), normalizeVector(), parseLocalSemanticIndex() (+6 more)

### Community 65 - "Zotero Add-on Manifest"
Cohesion: 0.13
Nodes (14): applications, zotero, author, description, homepage_url, icons, 48, 96 (+6 more)

### Community 66 - "Sticky Chat Auto-Scroll State Machine"
Cohesion: 0.28
Nodes (11): AUTO_SCROLL_RESTICK_PX, AUTO_SCROLL_UNSTICK_PX, getDistanceFromBottom(), isScrollableOverflow(), resolveScrollStateAfterScroll(), sanitizeMetric(), SCROLL_TO_BOTTOM_BUTTON_PX, ScrollMetrics (+3 more)

### Community 67 - "Bibliographic Metadata Diff & Repair"
Cohesion: 0.23
Nodes (11): coerceMetadataFieldValue(), diffMetadataFields(), formatCreatorsDisplay(), getVenueFieldForItemType(), normalizeMetadataFieldKey(), normalizeVenueName(), getAllLibraryCollections(), getVenueFieldForItem() (+3 more)

### Community 68 - "At-Mention Autocomplete & Scoring"
Cohesion: 0.27
Nodes (11): AtMentionMatch, extractAtMentionQuery(), filterMentionCandidatesByTab(), fuzzyScore(), KIND_PRIORITY, MentionFilterTab, scoreAndFilterMentions(), selectBalancedMentionCandidates() (+3 more)

### Community 69 - "Addon Bootstrap State & Entry"
Cohesion: 0.21
Nodes (5): Addon, AddonState, BootstrapInfo, hooks, Zotero

### Community 70 - "Active Stream State Overlay & Recovery"
Cohesion: 0.44
Nodes (10): applyCompletedStreamToStore(), applyFailedStreamToStore(), finalizeRunningTools(), materializeEphemeralMediaOnStore(), mergeClarificationsPreservingResolved(), mergeProposalsPreservingResolved(), overlayActiveStreamOnStore(), updateNode() (+2 more)

### Community 71 - "Zotero Plugin Build Scaffold"
Cohesion: 0.18
Nodes (8): zotero-plugin-scaffold@^0.9.4, zotero-plugin-scaffold, args, builder, distIndex, isDev, feedbackEndpointUrl, feedbackWeb3FormsKey

### Community 72 - "NPM Scripts & Quality Gate"
Cohesion: 0.18
Nodes (11): scripts, build, build:dev, check, dev, format, lint, release (+3 more)

### Community 73 - "Right-Side Chat Turn Navigation"
Cohesion: 0.29
Nodes (8): getNodeMarkdownText(), ChatTurnNavLabelOptions, deriveUserTurnText(), extractChatTurnNavItems(), normalizeInlineText(), resolveActiveTurnIdFromPositions(), TurnOffsetEntry, ChatNode

### Community 74 - "Zotero XPI Bootstrap Lifecycle"
Cohesion: 0.39
Nodes (5): install(), log(), shutdown(), startup(), uninstall()

### Community 75 - "Preact i18n Context Provider"
Cohesion: 0.32
Nodes (7): ResolvedUiLocale, TranslatorFn, BuildSettingsSearchCatalogInput, ScopeHeaderProps, DEFAULT_VALUE, I18nContext, I18nContextValue

### Community 76 - "Zotero Note Patch & Line Diff"
Cohesion: 0.36
Nodes (6): applyNotePatchToHtml(), balanceMatchedHtmlBoundaries(), computeLineDiff(), findNotePatchOccurrences(), htmlToReadableNoteText(), locateHtmlMatches()

### Community 77 - "LaTeX Symbol & Operator Tables"
Cohesion: 0.25
Nodes (7): ACCENT_MAP, CALLIGRAPHIC, DOUBLE_STRUCK, GREEK_AND_SYMBOLS, MathMlNode, NAMED_FUNCTIONS, UNDEROVER_OPERATORS

### Community 78 - "Server-Sent Events Stream Parser"
Cohesion: 0.32
Nodes (4): parseSseStream(), ParseSseStreamOptions, SseEvent, SseIdleTimeoutError

### Community 79 - "Zotero Light & Dark Theme Sync"
Cohesion: 0.50
Nodes (5): isDarkCssColor(), resolveColorScheme(), ZOTERO_THEME_VAR_NAMES, readZoteroTheme(), watchZoteroTheme()

### Community 80 - "Prism Toolbar Monochrome SVG Icon"
Cohesion: 0.48
Nodes (6): Four-Pointed AI Sparkle Accent, Prism AI Brand and Zotero Toolbar Purpose, Gecko context-fill Theme-Adaptive Monochrome Paint, Faceted Triangular Prism Wireframe Geometry, Prism Toolbar Monochrome Icon, 20x20 Compact Toolbar Icon Viewport

### Community 81 - "Prism Plugin Identity Config"
Cohesion: 0.29
Nodes (7): config, addonDescription, addonID, addonInstance, addonName, addonRef, prefsPrefix

### Community 82 - "Prism Brand Favicon SVG Icon"
Cohesion: 0.47
Nodes (6): Rounded-Square Blue Gradient Icon Badge, Prism Blue-and-White Visual Identity Palette, Three-Dimensional Facet Highlight and Perspective Ridge, Prism Add-on Favicon Icon, Faceted Triangular Prism Brand Mark, Optical Prism Geometric Brand Motif

### Community 83 - "Package Author Metadata"
Cohesion: 0.67
Nodes (3): author, name, url

## Knowledge Gaps
- **9 isolated node(s):** `RFC-4180`, `RFC-1918`, `Chat History Turn Navigator & Sticky Auto-Scroll`, `Native AI PDF Annotation Writer & Library Search (Epic 5)`, `Extraction Matrix Mount Root (#prism-extraction-root)` (+4 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 508 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `Settings Backup, Privacy & NFR Tests` to `Sidebar Host & Message Bridge`, `Research Extraction Matrix & Exports`, `Spend Ledger & Cost Tracking`, `Conversation Compaction & Stream Types`, `Citations & Prompt Context Assembly`, `Web & Academic Discovery Search`, `Global Chat Search & History Index`, `Runtime Package Dependencies`, `Settings Window & Feedback UI`, `Academic Citation Export & Shortcuts`, `Localization & Ecosystem Settings`, `PDF Annotation Search & Proposals`, `Plugin Config & Update Checker`, `Sidebar Chat UI & In-Chat Find`, `Built-In Zotero Tools & Clarifications`, `Provider Catalog & Model Store`, `TipTap Live Markdown Composer`, `PDF Jump, Highlight & Reader Access`, `Drag-and-Drop & File Classification`, `User Feedback Delivery & Formatting`, `Tree-Structured Chat Branching`, `Inbound Loopback MCP Server`, `Provider PDF Upload & pdf2md Adapter`, `Background Compute Worker & Quote Matching`, `Task-Based Model Routing & Capabilities`, `Streaming LLM Client & Tool Loop`, `Read/Write Agent Approval Policy`, `OA Paper Import & PDF Verification`, `Dev Tooling & ESLint Config`, `Markdown Block Parser & Syntax Highlight`, `Research Persona & Translation Language`, `Prompt Caching & Gemini Explicit Cache`, `Zotero DB Helpers & Annotation Undo`, `Composer Caret Keyboard Navigation`, `Hybrid Vector & Lexical Semantic Index`, `Sticky Chat Auto-Scroll State Machine`, `At-Mention Autocomplete & Scoring`, `Addon Bootstrap State & Entry`, `Active Stream State Overlay & Recovery`, `Right-Side Chat Turn Navigation`, `Server-Sent Events Stream Parser`, `Zotero Light & Dark Theme Sync`?**
  _High betweenness centrality (0.076) - this node is a cross-community bridge._
- **What connects `RFC-4180`, `RFC-1918`, `Chat History Turn Navigator & Sticky Auto-Scroll` to the rest of the system?**
  _9 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Sidebar Host & Message Bridge` be split into smaller, more focused modules?**
  _Cohesion score 0.05493956647687544 - nodes in this community are weakly interconnected._
- **Why does `preact` connect `Visual Preview & Diagram Rendering` to `Runtime Package Dependencies`, `Settings Window & Feedback UI`, `Standalone Windows & i18n Controls`, `Provider Settings & Starter Prompts`, `Preact i18n Context Provider`, `Localization & Ecosystem Settings`, `Sidebar Chat UI & In-Chat Find`, `Message Bubble & Clarification Cards`, `TipTap Live Markdown Composer`, `SVG Icons & Sidebar Action Components`?**
  _High betweenness centrality (0.031) - this node is a cross-community bridge._
- **Should `Research Extraction Matrix & Exports` be split into smaller, more focused modules?**
  _Cohesion score 0.06335204490777867 - nodes in this community are weakly interconnected._
- **Why does `SidebarHost` connect `Sidebar Host & Message Bridge` to `At-Mention Autocomplete & Scoring`, `Citations & Prompt Context Assembly`, `Plugin Startup Hooks & PDF Crop Capture`, `Addon Bootstrap State & Entry`, `Task-Based Model Routing & Capabilities`, `Provider Catalog & Model Store`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `Spend Ledger & Cost Tracking` be split into smaller, more focused modules?**
  _Cohesion score 0.061569416498993966 - nodes in this community are weakly interconnected._