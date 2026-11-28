# Graph Report - Prism  (2026-11-28)

## Corpus Check
- 207 files · ~465,750 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 13 file(s) not represented in the graph (top: .ftl 6, (none) 4, .example 1)

## Summary
- 2834 nodes · 9956 edges · 101 communities (91 shown, 10 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 67 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `bd2492a8`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- .bindMessageBridge
- Research Extraction Matrix & Exports
- Spend Ledger & Cost Tracking
- client.ts
- Release Docs, Requirements & Guardrails
- mcpClientManager.ts
- Web & Academic Discovery Search
- Global Chat Search & History Index
- Runtime Package Dependencies
- SettingsApp.tsx
- ExtractionApp.tsx
- starterPrompts.ts
- preact
- GitHub Release Automation Workflow
- Academic Citation Export & Shortcuts
- Localization & Ecosystem Settings
- PDF Annotation Search & Proposals
- SidebarHost
- .handleSendChat
- Sidebar Chat UI & In-Chat Find
- skills.ts
- Message Bubble & Clarification Cards
- Mermaid & Graphviz SVG Renderer
- Provider Catalog & Model Store
- TipTap Live Markdown Composer
- Collection Paths & Zotero Note HTML
- Manual Testing Guides (v1.0 & v1.1)
- SVG Icons & Sidebar Action Components
- PDF Jump, Highlight & Reader Access
- Drag-and-Drop & File Classification
- redactSecrets
- LLM Provider Protocol Adapters
- EcosystemSettings.tsx
- Local Semantic Index Manager
- Tree-Structured Chat Branching
- Markdown-It, KaTeX & Visual Engine
- Inbound Loopback MCP Server
- Plugin Startup Hooks & PDF Crop Capture
- Provider PDF Upload & pdf2md Adapter
- computeWorkerClient.ts
- uiHelpers.ts
- Task-Based Model Routing & Capabilities
- ProviderSettings.tsx
- HistoryApp.tsx
- resolveApiStyle
- PDF Text Extraction & Evidence Catalog
- pdfCropCapture.ts
- TipTap Inline Extras & Entities
- GitHub Actions CI Workflow
- OA Paper Import & PDF Verification
- Local-Only Privacy Guardrail Host
- setPref
- VisualPreviewApp.tsx
- Typora HTML & MathML Serialization
- Library Mutation Proposals & Taxonomy
- Dev Tooling & ESLint Config
- Markdown Block Parser & Syntax Highlight
- Research Persona & Translation Language
- Prompt Caching & Gemini Explicit Cache
- Zotero DB Helpers & Annotation Undo
- TypeScript Compiler Configuration
- Composer Caret Keyboard Navigation
- annotations.ts
- LaTeX Math Expression Parser
- Hybrid Vector & Lexical Semantic Index
- Zotero Add-on Manifest
- Sticky Chat Auto-Scroll State Machine
- Bibliographic Metadata Diff & Repair
- At-Mention Autocomplete & Scoring
- Addon Bootstrap State & Entry
- activeStream.ts
- Zotero Plugin Build Scaffold
- NPM Scripts & Quality Gate
- sidebarHost.ts
- Zotero XPI Bootstrap Lifecycle
- libraryActions.ts
- .getStorageMode
- clarification.test.ts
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
- pdfHighlightMatch.ts
- PrismSkill
- librarySearch.ts
- credentialStore.ts
- semanticIndexManager.ts
- imageExport.ts
- turnNavigation.ts
- mentionSearch.ts
- htmlText.ts
- latexMath.ts
- .injectStyles

## God Nodes (most connected - your core abstractions)
1. `SidebarHost` - 145 edges
2. `App()` - 122 edges
3. `ProviderSettings()` - 62 edges
4. `ExtractionApp()` - 60 edges
5. `vitest` - 54 edges
6. `getPref()` - 50 edges
7. `ApprovalProposal` - 45 edges
8. `redactSecrets()` - 44 edges
9. `createUuid()` - 44 edges
10. `SettingsApp()` - 39 edges

## Surprising Connections (you probably didn't know these)
- `Extraction Matrix HTML Shell (extraction.html)` --implements--> `Multi-Paper Research Extraction Matrix & Export Pipelines`  [INFERRED]
  addon/content/extraction.html → MANUAL_TESTING_GUIDE.md
- `makeSummary()` --calls--> `resolveModelCapabilities()`  [EXTRACTED]
  tests/core/providers.routing.test.ts → src/core/providers/catalog.ts
- `Chat History HTML Shell (history.html)` --implements--> `Non-Destructive Conversation Trees, Compaction & Dual Sync Persistence`  [INFERRED]
  addon/content/history.html → MANUAL_TESTING_GUIDE.md
- `Chat History HTML Shell (history.html)` --implements--> `Global Search Across All Chat Histories`  [INFERRED]
  addon/content/history.html → MANUAL_TESTING_GUIDE_v1.1.md
- `Visual Preview HTML Shell (preview.html)` --implements--> `Multimodal I/O & Rich Output Rendering`  [INFERRED]
  addon/content/preview.html → MANUAL_TESTING_GUIDE.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Automated GitHub Release & Zotero SHA-512 Auto-Update Pipeline** — github_release_checklist_semver_and_tag_validation, github_release_checklist_changelog_heading_contract, github_release_checklist_release_workflow, github_release_checklist_floating_release_manifest, github_release_checklist_feedback_secret_injection, requirements_v1_1_ci_cd_and_update_indicator [EXTRACTED 1.00]
- **Zero-CDN Cache-Busted Addon HTML Entry Shells** — addon_content_sidebar_page, addon_content_settings_page, addon_content_extraction_page, addon_content_history_page, addon_content_preview_page [EXTRACTED 1.00]
- **Gecko chrome:// Safe Markdown Rendering & Live Diagnostics** — gemini_gecko_nstreesanitizer_guardrail, gemini_inline_paper_citations, gemini_zero_cdn_offline_ui, agents_skills_zotero_prism_debug_skill_evidence_first_debugging, agents_skills_zotero_prism_debug_skill_esbuild_markdown_smoke_test [INFERRED 0.85]
- **Zero-Secret & Fail-Closed Local Privacy Governance** — manual_testing_guide_local_credential_storage, manual_testing_guide_v1_1_local_only_privacy_guardrail, manual_testing_guide_v1_1_onboarding_backup_ergonomics, manual_testing_guide_v1_1_nfr_compliance [INFERRED 0.85]
- **Device-Local prism-cache Non-Synced Storage Architecture** — manual_testing_guide_semantic_index, manual_testing_guide_v1_1_global_chat_search, manual_testing_guide_v1_1_spend_dashboard [INFERRED 0.95]
- **Prism Local-First Zero-Secret Privacy Architecture** — requirements_zero_backend_byok, requirements_secure_local_credentials, requirements_v1_1_local_only_privacy_guardrail, requirements_v1_1_secret_free_settings_backup, requirements_v1_1_local_usage_spend_dashboard [INFERRED 0.95]

## Communities (101 total, 10 thin omitted)

### Community 0 - ".bindMessageBridge"
Cohesion: 0.12
Nodes (4): t(), HostToUiMessage, SettingsTabId, VisualPreviewPayload

### Community 1 - "Research Extraction Matrix & Exports"
Cohesion: 0.06
Nodes (74): RFC-4180, buildCustomSelectionLabel(), buildExtractionPromptForPaper(), buildWorksheetXml(), buildZipArchive(), computeCrc32(), CRC32_TABLE, createEmptyExtractionHistoryStore() (+66 more)

### Community 2 - "Spend Ledger & Cost Tracking"
Cohesion: 0.11
Nodes (32): estimateUsageCostUsd(), appendUsageLedgerEntry(), buildUsageLedgerEntry(), BuildUsageLedgerEntryInput, calculateCacheSavingsUsd(), clampMonthlySpendAlertUsd(), createEmptyUsageLedger(), MAX_MONTHLY_SPEND_ALERT_USD (+24 more)

### Community 3 - "client.ts"
Cohesion: 0.10
Nodes (42): buildCondensationPrompt(), buildNativeCompactionInstructions(), buildOptimizedCompactionSystemPrompt(), chunkCompactionTurns(), cleanMessageTextForCompaction(), CompactionBudget, computeCompactionBudget(), computeEffectivePaperTokenBudget() (+34 more)

### Community 4 - "Release Docs, Requirements & Guardrails"
Cohesion: 0.06
Nodes (22): Chat History Turn Navigator & Sticky Auto-Scroll, Prism v1.0.0 Release, Prism v1.1.0 Release, 6-Locale Plugin-Wide Localization, Automated Release & Zotero Auto-Update Workflow (release.yml), Prism Build & Check Commands (npm run check), Zero-Key Academic & Web Search, Multi-Provider BYOK Engine (+14 more)

### Community 5 - "mcpClientManager.ts"
Cohesion: 0.14
Nodes (21): doesMcpToolRequireApproval(), buildMcpJsonRpcRequest(), extractMcpToolCallText(), parseMcpHttpResponse(), ExternalMcpSaveInput, ExternalMcpServerConfig, ExternalMcpServerSummary, McpDiscoveredTool (+13 more)

### Community 6 - "Web & Academic Discovery Search"
Cohesion: 0.07
Nodes (71): parseAgentApprovalPolicyPref(), canonicalizeDedupeUrl(), decodeXmlAndHtmlEntities(), deduplicateAndRankWebHits(), DEFAULT_FREE_SEARCH_ENGINES, extractReadableTextFromHtml(), FREE_SEARCH_ENGINE_LIST, FreeSearchEngineMeta (+63 more)

### Community 7 - "Global Chat Search & History Index"
Cohesion: 0.06
Nodes (61): buildGroupedChatHistory(), buildSnippetAroundMatch(), ChatSearchIndex, ChatStoreIndexMeta, compareHistorySessions(), createEmptyChatSearchIndex(), getChatHistoryOverviewStats(), getChatSearchStats() (+53 more)

### Community 8 - "Runtime Package Dependencies"
Cohesion: 0.05
Nodes (53): dependencies, he@^2.0.0, highlight.js@^11.12.0, katex@^0.18.10, lowlight@^3.3.0, markdown-it@^15.0.3, node-emoji@^2.2.0, @opendocsg/pdf2md@^0.4.0 (+45 more)

### Community 9 - "SettingsApp.tsx"
Cohesion: 0.09
Nodes (36): createTranslator(), buildSettingsSearchCatalog(), groupSettingsSearchResultsByTab(), hasWordBoundaryMatch(), HighlightSegment, normalizeQueryText(), scoreEntry(), searchSettings() (+28 more)

### Community 10 - "ExtractionApp.tsx"
Cohesion: 0.13
Nodes (27): ExtractionColumnPresetId, filterExtractionHistorySummaries(), filterExtractionPapers(), filterExtractionTableRows(), selectAllVisiblePapers(), togglePaperSelection(), ChevronDownIcon(), HistoryIcon() (+19 more)

### Community 11 - "starterPrompts.ts"
Cohesion: 0.08
Nodes (42): sanitizeAgentApprovalPolicy(), sanitizeLibraryActionsConfig(), clampFontSize(), clampMaxToolSteps(), clampUiFontSize(), encodeTaskRouteValue(), parseTaskRouteValue(), stripUrlSecrets() (+34 more)

### Community 12 - "preact"
Cohesion: 0.18
Nodes (9): preact, container, stylesheetLink, container, stylesheetLink, previewContainer, stylesheetLink, container (+1 more)

### Community 13 - "GitHub Release Automation Workflow"
Cohesion: 0.04
Nodes (44): concurrency, cancel-in-progress, group, ADDON_ID, EVENT_NAME, GH_TOKEN, HAS_NOTES, INPUT_TAG (+36 more)

### Community 14 - "Academic Citation Export & Shortcuts"
Cohesion: 0.09
Nodes (53): AcademicCreator, AcademicItemMetadata, buildCitationLookupContext(), CitationLookupContext, CITEKEY_STOP_WORDS, convertBlocksMarkdownToLaTeX(), convertDetailsToObsidianCallouts(), convertInlineMarkdownToLaTeX() (+45 more)

### Community 15 - "Localization & Ecosystem Settings"
Cohesion: 0.12
Nodes (23): ChatTurnNavItem, getLocalizedTaskRoleMeta(), I18N_DICTIONARIES, ResolvedUiLocale, SUPPORTED_SET, SUPPORTED_UI_LOCALES, TranslatorFn, UI_LOCALE_META (+15 more)

### Community 16 - "PDF Annotation Search & Proposals"
Cohesion: 0.18
Nodes (22): AnnotationSearchQuery, AnnotationSearchResult, buildRecordFromZoteroAnnotation(), collectCandidateLibraryIds(), collectLiveReaderAnnotationsForAttachment(), getPaperCollectionKeys(), hydrateItemsByIds(), LiveReaderAnnotationLike (+14 more)

### Community 18 - ".handleSendChat"
Cohesion: 0.20
Nodes (3): decodeBase64ToUint8Array(), detectPlatform(), getPref()

### Community 19 - "Sidebar Chat UI & In-Chat Find"
Cohesion: 0.08
Nodes (59): upsertClarificationList(), upsertProposalList(), canAutoDrainSessionQueue(), ChatMessageQueuesMap, clearSessionQueue(), clearStoreQueues(), DEFAULT_SEND_WHILE_STREAMING_MODE, dequeueNextSessionMessage() (+51 more)

### Community 20 - "skills.ts"
Cohesion: 0.18
Nodes (18): isMcpToolReadOnly(), normalizeDiscoveredMcpTools(), qualifyMcpToolName(), buildMcpServerSlashTrigger(), buildMcpSlashCommandCandidates(), BUILTIN_RESEARCH_SKILLS, formatSkillCategoryBadge(), normalizeSkillCategory() (+10 more)

### Community 21 - "Message Bubble & Clarification Cards"
Cohesion: 0.17
Nodes (28): getReasoningEffortLabel(), formatTokenCount(), ClarificationCard(), createInitialDrafts(), DraftQuestionAnswer, isDraftAnswered(), CheckIcon(), ChevronLeftIcon() (+20 more)

### Community 22 - "Mermaid & Graphviz SVG Renderer"
Cohesion: 0.10
Nodes (40): DIAGRAM_PALETTE, FlowchartInput, FlowchartNodeShape, layoutLayeredFlowchart(), mapDotShape(), measureVisualChars(), MermaidClassBox, MermaidFlowEdge (+32 more)

### Community 23 - "Provider Catalog & Model Store"
Cohesion: 0.07
Nodes (36): RFC-1918, extractModelContextWindowFromApiEntry(), parseListModelsResponse(), parseListModelsResponseWithMetadata(), FetchedModelEntry, inferModelFamilyContextWindow(), MAX_MODEL_CONTEXT_WINDOW, MAX_RECENT_FETCHED_MODELS (+28 more)

### Community 24 - "TipTap Live Markdown Composer"
Cohesion: 0.12
Nodes (24): ParsedZoteroHtmlAnnotation, hasTipTapDocContent(), normalizeComposerMarkdown(), performMarkdownNewline(), tryExitCodeBlockOnClosingFence(), unescapeNonCodeInlineMarkdown(), extractSlashCommandQuery(), scoreAndFilterSlashCommands() (+16 more)

### Community 25 - "Collection Paths & Zotero Note HTML"
Cohesion: 0.08
Nodes (45): ACRONYM_TOKENS, ALLOWED_NOTE_HTML_TAGS, applyNotePatchToHtml(), balanceMatchedHtmlBoundaries(), COLLECTION_MATCH_STOP_WORDS, CollectionLookupContext, createCollectionLookupContext(), decodeBytesLatin1Slice() (+37 more)

### Community 26 - "Manual Testing Guides (v1.0 & v1.1)"
Cohesion: 0.10
Nodes (35): Extraction Matrix HTML Shell (extraction.html), Extraction Matrix Mount Root (#prism-extraction-root), Chat History HTML Shell (history.html), Chat History Mount Root (#prism-history-root), Visual Preview HTML Shell (preview.html), Visual Preview Mount Root (#prism-preview-root), Settings Window HTML Shell (settings.html), Settings Mount Root (#prism-settings-root) (+27 more)

### Community 27 - "SVG Icons & Sidebar Action Components"
Cohesion: 0.10
Nodes (42): MentionFilterTab, MAX_PROTECTED_COLLECTIONS, MAX_PROTECTED_TAGS, PRESET_PROTECTED_TAGS, formatSpendUsd(), DiffLine, ProposedPdfAnnotationItem, ReadingContextSnapshot (+34 more)

### Community 28 - "PDF Jump, Highlight & Reader Access"
Cohesion: 0.13
Nodes (28): mergeLineRects(), ReaderDocumentType, annotationManager, extractPageTextItemsFromDom(), collectLeafTextSpans(), ensureFlashHighlightStyles(), findLiveReaderByAttachmentId(), flashHighlightOverlayOnPage() (+20 more)

### Community 29 - "Drag-and-Drop & File Classification"
Cohesion: 0.11
Nodes (33): ClassifiedDropActions, classifyDropSnapshot(), classifyExternalFile(), decodeFileUrlToLocalPath(), decodeHtmlEntities(), DropDataSnapshot, DropEffectValue, EXTENSIONLESS_TEXT_BASENAMES (+25 more)

### Community 30 - "redactSecrets"
Cohesion: 0.06
Nodes (70): CHAT_HISTORY_SCHEMA_VERSION, CHAT_STORE_FILENAME, CHAT_STORE_TAG, NOTE_HARD_CHAR_LIMIT, NOTE_ROLLOVER_CHAR_LIMIT, PLUGIN_ID, PLUGIN_NAME, PLUGIN_REF (+62 more)

### Community 31 - "LLM Provider Protocol Adapters"
Cohesion: 0.09
Nodes (34): adaptMessagesForModelCapabilities(), ANTHROPIC_BUDGET_MAP, buildAnthropicMessages(), buildGeminiPayload(), buildGeminiUnifiedTool(), buildOpenAiMessages(), buildOpenAiResponsesInput(), BuiltImageGenerationRequest (+26 more)

### Community 32 - "EcosystemSettings.tsx"
Cohesion: 0.12
Nodes (26): composeMcpSafetyPolicy(), decomposeMcpSafetyPolicy(), getFreeEngineDescription(), getSkillCategoryLabel(), EcosystemStateSnapshot, McpSafetyPolicy, McpTransportType, SkillCategory (+18 more)

### Community 33 - "Local Semantic Index Manager"
Cohesion: 0.21
Nodes (7): LocalSemanticIndexData, ProviderProfile, SemanticIndexStatus, getIoUtils(), getPathUtils(), SemanticIndexManager, yieldToUi()

### Community 34 - "Tree-Structured Chat Branching"
Cohesion: 0.10
Nodes (45): vitest, buildIndexedChatStore(), decodeStoreFromNoteHtmlParts(), EncodedNotePart, exportSessionToMarkdown(), exportSessionToZoteroNoteHtml(), formatNodeMarkdown(), NOTE_CHAR_LIMIT (+37 more)

### Community 35 - "Markdown-It, KaTeX & Visual Engine"
Cohesion: 0.10
Nodes (32): escapeHtml(), PRISM_KATEX_OPTIONS, renderLatexWithKatex(), buildCitationIndex(), CALLOUT_META, createPrismMarkdownIt(), escapeAttr(), extractMarkdownFootnotes() (+24 more)

### Community 36 - "Inbound Loopback MCP Server"
Cohesion: 0.13
Nodes (19): buildInboundMcpConfigSnippet(), buildMcpJsonRpcError(), buildMcpJsonRpcSuccess(), isLoopbackAddress(), JsonRpcRequest, JsonRpcResponse, MCP_PROTOCOL_VERSION, AnnotationKind (+11 more)

### Community 37 - "Plugin Startup Hooks & PDF Crop Capture"
Cohesion: 0.16
Nodes (26): combineAnnotationTextAndComment(), resolveUiLocale(), sanitizeUiLocalePreference(), parseLibraryActionsPref(), applyLocalizedMenuElem(), createReaderPopupButton(), getActiveMainWindow(), getActiveSidebarHost() (+18 more)

### Community 38 - "Provider PDF Upload & pdf2md Adapter"
Cohesion: 0.06
Nodes (58): buildCitationGroundingPrompt(), buildDefaultLabel(), buildInlineCitationClosingPrompt(), buildNativePdfCitationPrompt(), DefaultActivePaperAnchor, ensureInlineCitationMarkers(), escapeRegExp(), EvidenceSource (+50 more)

### Community 39 - "computeWorkerClient.ts"
Cohesion: 0.16
Nodes (15): QuoteSpanMatch, TextLayerSpan, SemanticSearchOptions, SemanticIndexTier, SemanticSearchHit, ComputeWorkerClient, computeWorkerClient, PendingJob (+7 more)

### Community 40 - "uiHelpers.ts"
Cohesion: 0.12
Nodes (25): QueuedChatMessage, AppendNodeInput, SiblingInfo, AcademicCopyFormat, AttachedContextItem, AttachedExternalFile, AttachedMentionContext, AttachedSlashCommand (+17 more)

### Community 41 - "Task-Based Model Routing & Capabilities"
Cohesion: 0.15
Nodes (32): isDedicatedImageGenerationModel(), isFastLightweightModel(), isLikelyEmbeddingModel(), isLocalEndpointUrl(), isModelImageGenerationCapable(), resolveModelCapabilities(), ActiveRoutableModelOption, ChatTurnAutoRouteDecision (+24 more)

### Community 42 - "ProviderSettings.tsx"
Cohesion: 0.06
Nodes (55): AGENT_APPROVAL_OPERATIONS, AGENT_READ_OPERATIONS, AGENT_WRITE_OPERATIONS, BUILTIN_READ_TOOL_OPERATION_MAP, countAutoExecuteOperations(), createCategoryAgentApprovalPolicy(), createUniformAgentApprovalPolicy(), DEFAULT_AGENT_APPROVAL_POLICY (+47 more)

### Community 43 - "HistoryApp.tsx"
Cohesion: 0.19
Nodes (18): formatRelativeTime(), ChatSearchDrawer(), formatRelativeDate(), renderHighlightedSnippet(), CloudCheckIcon(), MessageSquareIcon(), PinIcon(), RefreshIcon() (+10 more)

### Community 44 - "resolveApiStyle"
Cohesion: 0.13
Nodes (30): buildEmbeddingRequest(), buildImageGenerationRequest(), buildListModelsRequest(), buildProviderRequest(), mapAspectRatioToOpenAiSize(), mergeCustomHeaders(), parseEmbeddingResponse(), resolveEffectiveNativeServerTools() (+22 more)

### Community 45 - "PDF Text Extraction & Evidence Catalog"
Cohesion: 0.15
Nodes (24): PRISM_CHAT_MEDIA_TAG, buildTurnEvidenceCatalog(), ExtractedPaperBundle, ExtractedPaperPage, extractPaperBundle(), isPrismInternal(), mergePagesIntoCache(), pageCache (+16 more)

### Community 46 - "pdfCropCapture.ts"
Cohesion: 0.12
Nodes (30): ensurePdfContextLoaded(), sleep(), detectReadingContext(), estimatePaperTokensFromPages(), extractVisibleViewportPassage(), extractYear(), getItemCollectionKeys(), resolvePaperAndAttachment() (+22 more)

### Community 47 - "TipTap Inline Extras & Entities"
Cohesion: 0.08
Nodes (37): @tiptap/markdown@^3.35.0, @tiptap/pm@^3.35.0, @tiptap/markdown, @tiptap/pm, decodeHtmlEntityToken(), EXTRA_EMOJI_ALIASES, resolveEmojiShortcode(), CONTENTFUL_LEAF_NODE_TYPES (+29 more)

### Community 48 - "GitHub Actions CI Workflow"
Cohesion: 0.07
Nodes (26): name, runs-on, steps, concurrency, cancel-in-progress, group, jobs, check-and-build (+18 more)

### Community 49 - "OA Paper Import & PDF Verification"
Cohesion: 0.14
Nodes (35): isSafeHttpUrl(), buildSafePdfBaseName(), deriveCandidatePdfUrls(), extractBytesFromHttpResponse(), extractPdfUrlsFromHtml(), isLikelyNonPaperPdfUrl(), normalizeDoi(), parseEuropePmcPdfUrls() (+27 more)

### Community 50 - "Local-Only Privacy Guardrail Host"
Cohesion: 0.22
Nodes (22): DEFAULT_PRIVACY_GUARD_CONFIG, evaluatePrivacyGuardrail(), EvaluatePrivacyGuardrailInput, expandProtectedCollectionKeys(), isLocalEndpointUrl(), isPrivacyGuardActive(), parsePrivacyGuardPref(), sanitizePrivacyGuardConfig() (+14 more)

### Community 51 - "setPref"
Cohesion: 0.17
Nodes (6): serializeLibraryActionsPref(), cleanupGeminiExplicitCaches(), ProviderSaveInput, savePrivacyGuardConfig(), readRawProfiles(), setPref()

### Community 52 - "VisualPreviewApp.tsx"
Cohesion: 0.12
Nodes (33): ChartSpecSvgView(), cloneSafeSvgNode(), CsvTablePreview(), describeDonutArc(), encodeUtf8Base64(), exportSvgElementToDataUrl(), InteractiveVisualBlock(), MermaidDiagramSvgView() (+25 more)

### Community 53 - "Typora HTML & MathML Serialization"
Cohesion: 0.22
Nodes (22): escapeXml(), renderLatexToMathMlHtml(), serializeMathMlNode(), BLOCK_TAGS, blockNodesToTyporaHtml(), childList(), cleanText(), domNodeToMarkdown() (+14 more)

### Community 54 - "Library Mutation Proposals & Taxonomy"
Cohesion: 0.14
Nodes (14): computeLineDiff(), findNotePatchOccurrences(), htmlToReadableNoteText(), ApprovalProposal, createUuid(), ensureCollectionChainInsideTx(), getAllLibraryCollections(), isInternalItem() (+6 more)

### Community 55 - "Dev Tooling & ESLint Config"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.15.0, @eslint/js@^10.0.1, prettier@^3.10.1, @types/he@^1.2.3, @types/katex@^0.16.8, @types/markdown-it@^14.2.0, typescript@^6.0.3 (+12 more)

### Community 56 - "Markdown Block Parser & Syntax Highlight"
Cohesion: 0.15
Nodes (18): buildCitationIndex(), hasRichMarkdownPreviewContent(), MarkdownBlockNode, MarkdownInlineNode, parseMarkdownBlocks(), parseMarkdownInline(), parseTableAlignments(), splitTableRow() (+10 more)

### Community 57 - "Research Persona & Translation Language"
Cohesion: 0.19
Nodes (20): buildPersonaAndLanguageSystemPrompt(), buildTranslateSelectionPrompt(), DEFAULT_RESEARCH_PERSONA, MAX_COLLECTION_INSTRUCTION_CHARS, MAX_CUSTOM_LANGUAGE_CHARS, MAX_GLOBAL_PERSONA_CHARS, parseResearchPersonaPref(), resolveActivePersonaForContext() (+12 more)

### Community 58 - "Prompt Caching & Gemini Explicit Cache"
Cohesion: 0.16
Nodes (17): buildPromptCacheKey(), supportsGeminiExplicitCaching(), PreparedProviderPdf, activeExplicitCaches, ActiveGeminiCacheEntry, buildGeminiAuthHeaders(), clearGeminiExplicitCacheState(), estimatePdfDocumentTokens() (+9 more)

### Community 59 - "Zotero DB Helpers & Annotation Undo"
Cohesion: 0.18
Nodes (12): AnnotationManager, runAtomicZoteroTransaction(), ensureTagCacheFreshForTags(), eraseZoteroItemsPermanently(), formatZoteroError(), getIoUtils(), GlobalIoUtils, isStaleTagForeignKeyError() (+4 more)

### Community 60 - "TypeScript Compiler Configuration"
Cohesion: 0.11
Nodes (18): compilerOptions, esModuleInterop, isolatedModules, jsx, jsxImportSource, lib, module, moduleResolution (+10 more)

### Community 61 - "Composer Caret Keyboard Navigation"
Cohesion: 0.18
Nodes (12): applyComposerCaretNavigation(), ComposerNavigationAction, ComposerNavigationKey, ComposerNavigationKeyInput, detectMacPlatform(), findBoundaryPosition(), isComposerNavigationKey(), isSelectionContainedIn() (+4 more)

### Community 62 - "annotations.ts"
Cohesion: 0.25
Nodes (14): buildZoteroSortIndex(), computePdfRectsFromTextItems(), filterAndRankAnnotations(), getAnnotationColorName(), getValidTransform(), mergePdfRects(), normalizeAnnotationColor(), parseDateCeilMs() (+6 more)

### Community 64 - "Hybrid Vector & Lexical Semantic Index"
Cohesion: 0.26
Nodes (15): buildTier1DocumentText(), chunkPdfPagesForTier2(), cosineSimilarity(), createEmptySemanticIndex(), filterAndRankStructuredItems(), hashTextContent(), lexicalRelevanceScore(), normalizeVector() (+7 more)

### Community 65 - "Zotero Add-on Manifest"
Cohesion: 0.13
Nodes (14): applications, zotero, author, description, homepage_url, icons, 48, 96 (+6 more)

### Community 66 - "Sticky Chat Auto-Scroll State Machine"
Cohesion: 0.28
Nodes (11): AUTO_SCROLL_RESTICK_PX, AUTO_SCROLL_UNSTICK_PX, getDistanceFromBottom(), isScrollableOverflow(), resolveScrollStateAfterScroll(), sanitizeMetric(), SCROLL_TO_BOTTOM_BUTTON_PX, ScrollMetrics (+3 more)

### Community 67 - "Bibliographic Metadata Diff & Repair"
Cohesion: 0.17
Nodes (16): buildCollectionPaths(), coerceMetadataFieldValue(), computeEffectiveTagChanges(), diffMetadataFields(), formatCollectionHierarchyTree(), formatCreatorsDisplay(), getDescendantCollectionKeys(), getVenueFieldForItemType() (+8 more)

### Community 68 - "At-Mention Autocomplete & Scoring"
Cohesion: 0.36
Nodes (8): AtMentionMatch, extractAtMentionQuery(), filterMentionCandidatesByTab(), fuzzyScore(), KIND_PRIORITY, scoreAndFilterMentions(), selectBalancedMentionCandidates(), MentionKind

### Community 69 - "Addon Bootstrap State & Entry"
Cohesion: 0.22
Nodes (5): Addon, AddonState, BootstrapInfo, hooks, Zotero

### Community 70 - "activeStream.ts"
Cohesion: 0.20
Nodes (23): ActiveStreamState, applyCompletedStreamToStore(), applyFailedStreamToStore(), computeActiveStreamElapsedMs(), finalizeRunningTools(), materializeEphemeralMediaOnStore(), mergeClarificationsPreservingResolved(), mergeProposalsPreservingResolved() (+15 more)

### Community 71 - "Zotero Plugin Build Scaffold"
Cohesion: 0.18
Nodes (8): zotero-plugin-scaffold@^0.9.4, zotero-plugin-scaffold, args, builder, distIndex, isDev, feedbackEndpointUrl, feedbackWeb3FormsKey

### Community 72 - "NPM Scripts & Quality Gate"
Cohesion: 0.18
Nodes (11): scripts, build, build:dev, check, dev, format, lint, release (+3 more)

### Community 73 - "sidebarHost.ts"
Cohesion: 0.08
Nodes (40): UiLocalePreference, BuildSettingsBackupInput, PrismSettingsBackup, ActiveStreamSnapshot, AgentApprovalPolicyConfig, ApprovalProposalKind, ApprovalProposalStatus, BRIDGE_CHANNEL (+32 more)

### Community 74 - "Zotero XPI Bootstrap Lifecycle"
Cohesion: 0.39
Nodes (5): install(), log(), shutdown(), startup(), uninstall()

### Community 75 - "libraryActions.ts"
Cohesion: 0.15
Nodes (18): BUILTIN_ACTION_SPECS, BuiltinActionSpec, DEFAULT_LIBRARY_ACTIONS_CONFIG, getDefaultLibraryActions(), isLibraryActionVisibleForSelection(), LibraryActionPromptTemplateContext, MAX_LIBRARY_ACTION_LABEL_CHARS, MAX_LIBRARY_ACTION_PROMPT_CHARS (+10 more)

### Community 77 - "clarification.test.ts"
Cohesion: 0.16
Nodes (19): buildClarificationSummary(), buildProactiveClarificationPromptHint(), ClarificationCueCategory, cleanOptionLabel(), countExplicitParameterSignals(), detectProactiveClarificationCue(), formatClarificationToolResult(), normalizeClarificationAnswers() (+11 more)

### Community 78 - "Server-Sent Events Stream Parser"
Cohesion: 0.32
Nodes (4): parseSseStream(), ParseSseStreamOptions, SseEvent, SseIdleTimeoutError

### Community 79 - "Zotero Light & Dark Theme Sync"
Cohesion: 0.42
Nodes (6): isDarkCssColor(), resolveColorScheme(), ZOTERO_THEME_VAR_NAMES, ThemeSnapshot, readZoteroTheme(), watchZoteroTheme()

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

### Community 90 - "pdfHighlightMatch.ts"
Cohesion: 0.32
Nodes (11): buildCompactSpanMap(), buildNormalizedSpanMap(), buildQuoteMatch(), collectUniqueSpanIndices(), computeSpanEdgeOffsets(), matchQuoteToTextSpans(), normalizeChar(), normalizeSnippet() (+3 more)

### Community 91 - "PrismSkill"
Cohesion: 0.36
Nodes (4): PrismSkill, getIoUtils(), getPathUtils(), SkillsManager

### Community 92 - "librarySearch.ts"
Cohesion: 0.23
Nodes (15): StructuredLibraryHit, StructuredLibraryQuery, extractMatchingPageSnippets(), extractVenue(), extractYear(), getCollectionKeys(), getPrimaryPdfAttachmentKey(), hydrateSearchResultItems() (+7 more)

### Community 93 - "credentialStore.ts"
Cohesion: 0.17
Nodes (7): credentialStore, findEntry(), getLoginManager(), LOGIN_CONFIG, NsLoginInfo, SecretNamespace, ServicesLoginsLike

### Community 94 - "semanticIndexManager.ts"
Cohesion: 0.24
Nodes (8): SemanticChunk, getNonStreamingZoteroFetch(), getPaperMetadataSnapshot(), GlobalIoUtils, GlobalPathUtils, isInternalItem(), resolveRegularParentFromAnyItem(), stripHtml()

### Community 95 - "imageExport.ts"
Cohesion: 0.33
Nodes (8): buildImageExportFileName(), decodeBase64Bytes(), detectImageFormat(), FORMAT_TABLE, ImageExportFormat, ParsedImageDataUrl, parseImageDataUrl(), sniffImageMimeFromBytes()

### Community 96 - "turnNavigation.ts"
Cohesion: 0.31
Nodes (7): ChatTurnNavLabelOptions, deriveUserTurnText(), extractChatTurnNavItems(), normalizeInlineText(), resolveActiveTurnIdFromPositions(), TurnOffsetEntry, ChatNode

### Community 97 - "mentionSearch.ts"
Cohesion: 0.42
Nodes (8): buildMentionCandidateFromCollection(), buildMentionCandidateFromItem(), hydrateMentionsForSystemPrompt(), isPrismInternalItem(), readAttachmentTextExcerpt(), searchLibraryMentions(), stripHtml(), summarizeItemMeta()

### Community 98 - "htmlText.ts"
Cohesion: 0.42
Nodes (7): decodeHtmlEntities(), ExtractedHtmlSectionPage, extractHtmlDocumentPages(), extractReadableTextFromHtml(), NAMED_ENTITIES, splitReadableTextIntoSectionPages(), extractReaderDomDocumentPages()

### Community 99 - "latexMath.ts"
Cohesion: 0.25
Nodes (7): ACCENT_MAP, CALLIGRAPHIC, DOUBLE_STRUCK, GREEK_AND_SYMBOLS, MathMlNode, NAMED_FUNCTIONS, UNDEROVER_OPERATORS

## Knowledge Gaps
- **9 isolated node(s):** `RFC-4180`, `RFC-1918`, `Extraction Matrix Mount Root (#prism-extraction-root)`, `Chat History Mount Root (#prism-history-root)`, `Visual Preview Mount Root (#prism-preview-root)` (+4 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 526 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `Tree-Structured Chat Branching` to `Research Extraction Matrix & Exports`, `Spend Ledger & Cost Tracking`, `client.ts`, `Web & Academic Discovery Search`, `Runtime Package Dependencies`, `SettingsApp.tsx`, `starterPrompts.ts`, `Academic Citation Export & Shortcuts`, `Localization & Ecosystem Settings`, `Sidebar Chat UI & In-Chat Find`, `skills.ts`, `Provider Catalog & Model Store`, `PDF Jump, Highlight & Reader Access`, `Drag-and-Drop & File Classification`, `redactSecrets`, `Provider PDF Upload & pdf2md Adapter`, `computeWorkerClient.ts`, `uiHelpers.ts`, `Task-Based Model Routing & Capabilities`, `ProviderSettings.tsx`, `resolveApiStyle`, `TipTap Inline Extras & Entities`, `Local-Only Privacy Guardrail Host`, `Dev Tooling & ESLint Config`, `Markdown Block Parser & Syntax Highlight`, `Research Persona & Translation Language`, `Prompt Caching & Gemini Explicit Cache`, `Composer Caret Keyboard Navigation`, `annotations.ts`, `Hybrid Vector & Lexical Semantic Index`, `Sticky Chat Auto-Scroll State Machine`, `Bibliographic Metadata Diff & Repair`, `At-Mention Autocomplete & Scoring`, `activeStream.ts`, `libraryActions.ts`, `clarification.test.ts`, `Server-Sent Events Stream Parser`, `Zotero Light & Dark Theme Sync`, `imageExport.ts`, `turnNavigation.ts`, `htmlText.ts`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **What connects `RFC-4180`, `RFC-1918`, `Extraction Matrix Mount Root (#prism-extraction-root)` to the rest of the system?**
  _9 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `.bindMessageBridge` be split into smaller, more focused modules?**
  _Cohesion score 0.1184939091915836 - nodes in this community are weakly interconnected._
- **Why does `SidebarHost` connect `SidebarHost` to `.bindMessageBridge`, `Research Extraction Matrix & Exports`, `.injectStyles`, `Plugin Startup Hooks & PDF Crop Capture`, `Addon Bootstrap State & Entry`, `activeStream.ts`, `uiHelpers.ts`, `sidebarHost.ts`, `Provider PDF Upload & pdf2md Adapter`, `computeWorkerClient.ts`, `.getStorageMode`, `pdfCropCapture.ts`, `.handleSendChat`, `setPref`, `Provider Catalog & Model Store`, `imageExport.ts`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **Should `Research Extraction Matrix & Exports` be split into smaller, more focused modules?**
  _Cohesion score 0.05696969696969697 - nodes in this community are weakly interconnected._
- **Why does `preact` connect `preact` to `EcosystemSettings.tsx`, `Runtime Package Dependencies`, `SettingsApp.tsx`, `ProviderSettings.tsx`, `HistoryApp.tsx`, `ExtractionApp.tsx`, `Localization & Ecosystem Settings`, `Sidebar Chat UI & In-Chat Find`, `VisualPreviewApp.tsx`, `Message Bubble & Clarification Cards`, `TipTap Live Markdown Composer`, `SVG Icons & Sidebar Action Components`, `redactSecrets`?**
  _High betweenness centrality (0.023) - this node is a cross-community bridge._
- **Should `Spend Ledger & Cost Tracking` be split into smaller, more focused modules?**
  _Cohesion score 0.10884353741496598 - nodes in this community are weakly interconnected._