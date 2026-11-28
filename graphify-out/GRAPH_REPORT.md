# Graph Report - Prism  (2026-11-28)

## Corpus Check
- 207 files · ~465,750 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 13 file(s) not represented in the graph (top: .ftl 6, (none) 4, .example 1)

## Summary
- 2831 nodes · 9958 edges · 97 communities (90 shown, 7 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 67 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `552bba76`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- SidebarHost
- Research Extraction Matrix & Exports
- Spend Ledger & Cost Tracking
- compactConversationWithProvider
- Release Docs, Requirements & Guardrails
- mcpClientManager.ts
- Web & Academic Discovery Search
- Global Chat Search & History Index
- Runtime Package Dependencies
- ProviderSettings.tsx
- ExtractionApp.tsx
- starterPrompts.ts
- chatStore.ts
- GitHub Release Automation Workflow
- Academic Citation Export & Shortcuts
- i18n.ts
- annotationManager.ts
- config.ts
- libraryMutationManager.ts
- Sidebar Chat UI & In-Chat Find
- workflowHardening.test.ts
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
- client.ts
- useI18n
- Local Semantic Index Manager
- Tree-Structured Chat Branching
- Markdown-It, KaTeX & Visual Engine
- Inbound Loopback MCP Server
- Plugin Startup Hooks & PDF Crop Capture
- Provider PDF Upload & pdf2md Adapter
- computeWorkerClient.ts
- builtinTools.ts
- Task-Based Model Routing & Capabilities
- paperToolsWorkflow.test.ts
- HistoryApp.tsx
- .buildSystemPromptSegments
- PDF Text Extraction & Evidence Catalog
- pdfCropCapture.ts
- TipTap Inline Extras & Entities
- GitHub Actions CI Workflow
- OA Paper Import & PDF Verification
- Local-Only Privacy Guardrail Host
- applyNotePatchToHtml
- VisualPreviewApp.tsx
- Typora HTML & MathML Serialization
- Library Mutation Proposals & Taxonomy
- Dev Tooling & ESLint Config
- parser.ts
- Research Persona & Translation Language
- Prompt Caching & Gemini Explicit Cache
- Zotero DB Helpers & Annotation Undo
- TypeScript Compiler Configuration
- Composer Caret Keyboard Navigation
- syntaxHighlight.ts
- LaTeX Math Expression Parser
- Hybrid Vector & Lexical Semantic Index
- Zotero Add-on Manifest
- Sticky Chat Auto-Scroll State Machine
- .proposeUpdateMetadata
- skills.ts
- Addon Bootstrap State & Entry
- activeStream.ts
- Zotero Plugin Build Scaffold
- NPM Scripts & Quality Gate
- types.ts
- Zotero XPI Bootstrap Lifecycle
- libraryActions.ts
- inlineExtras.ts
- clarification.test.ts
- renderMarkdownToZoteroNoteHtml
- Zotero Light & Dark Theme Sync
- Prism Toolbar Monochrome SVG Icon
- Prism Plugin Identity Config
- Prism Brand Favicon SVG Icon
- Package Author Metadata
- pdf2md Ambient Type Declarations
- CSS Asset Module Typings
- Zotero Prefs Type Definitions
- Fluent Localization Message Typings
- repository
- PrismSkill
- detectReadingContext
- serialization.ts
- mentionSearch.ts
- readerAccess.ts
- latexMath.ts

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

## Communities (97 total, 7 thin omitted)

### Community 0 - "SidebarHost"
Cohesion: 0.05
Nodes (20): upsertProposalList(), buildImageExportFileName(), decodeBase64Bytes(), detectImageFormat(), FORMAT_TABLE, ImageExportFormat, ParsedImageDataUrl, parseImageDataUrl() (+12 more)

### Community 1 - "Research Extraction Matrix & Exports"
Cohesion: 0.05
Nodes (80): RFC-4180, buildCustomSelectionLabel(), buildExtractionPromptForPaper(), buildWorksheetXml(), buildZipArchive(), computeCrc32(), CRC32_TABLE, createEmptyExtractionHistoryStore() (+72 more)

### Community 2 - "Spend Ledger & Cost Tracking"
Cohesion: 0.11
Nodes (32): estimateUsageCostUsd(), appendUsageLedgerEntry(), buildUsageLedgerEntry(), BuildUsageLedgerEntryInput, calculateCacheSavingsUsd(), clampMonthlySpendAlertUsd(), createEmptyUsageLedger(), MAX_MONTHLY_SPEND_ALERT_USD (+24 more)

### Community 3 - "compactConversationWithProvider"
Cohesion: 0.22
Nodes (18): buildCondensationPrompt(), buildNativeCompactionInstructions(), buildOptimizedCompactionSystemPrompt(), chunkCompactionTurns(), cleanMessageTextForCompaction(), CompactionBudget, computeCompactionBudget(), computeEffectivePaperTokenBudget() (+10 more)

### Community 4 - "Release Docs, Requirements & Guardrails"
Cohesion: 0.06
Nodes (22): Chat History Turn Navigator & Sticky Auto-Scroll, Prism v1.0.0 Release, Prism v1.1.0 Release, 6-Locale Plugin-Wide Localization, Automated Release & Zotero Auto-Update Workflow (release.yml), Prism Build & Check Commands (npm run check), Zero-Key Academic & Web Search, Multi-Provider BYOK Engine (+14 more)

### Community 5 - "mcpClientManager.ts"
Cohesion: 0.15
Nodes (21): doesMcpToolRequireApproval(), buildMcpJsonRpcRequest(), parseMcpHttpResponse(), ExternalMcpSaveInput, ExternalMcpServerConfig, ExternalMcpServerSummary, McpDiscoveredTool, ToolDefinition (+13 more)

### Community 6 - "Web & Academic Discovery Search"
Cohesion: 0.10
Nodes (53): canonicalizeDedupeUrl(), decodeXmlAndHtmlEntities(), deduplicateAndRankWebHits(), DEFAULT_FREE_SEARCH_ENGINES, FREE_SEARCH_ENGINE_LIST, FreeSearchEngineMeta, hasCjkCharacters(), isLikelyAcademicSearchQuery() (+45 more)

### Community 7 - "Global Chat Search & History Index"
Cohesion: 0.09
Nodes (40): buildGroupedChatHistory(), buildSnippetAroundMatch(), ChatSearchIndex, ChatStoreIndexMeta, compareHistorySessions(), createEmptyChatSearchIndex(), getChatHistoryOverviewStats(), getChatSearchStats() (+32 more)

### Community 8 - "Runtime Package Dependencies"
Cohesion: 0.06
Nodes (44): dependencies, highlight.js@^11.12.0, katex@^0.18.10, lowlight@^3.3.0, markdown-it@^15.0.3, @opendocsg/pdf2md@^0.4.0, preact@^11.2.0, @tiptap/extension-code-block-lowlight@^3.35.0 (+36 more)

### Community 9 - "ProviderSettings.tsx"
Cohesion: 0.06
Nodes (67): countAutoExecuteOperations(), DEFAULT_AGENT_APPROVAL_POLICY, getCategoryApprovalState(), getCategoryOperations(), setCategoryApprovalMode(), createTranslator(), getLocalizedResponseLanguageLabel(), getNativeServerToolLabel() (+59 more)

### Community 10 - "ExtractionApp.tsx"
Cohesion: 0.14
Nodes (25): formatCompactModelName(), ChevronDownIcon(), ChevronUpIcon(), HistoryIcon(), SettingsIcon(), SlidersIcon(), StopIcon(), TableIcon() (+17 more)

### Community 11 - "starterPrompts.ts"
Cohesion: 0.07
Nodes (51): sanitizeAgentApprovalPolicy(), sanitizeSendWhileStreamingMode(), DEFAULT_PRIVACY_GUARD_CONFIG, parsePrivacyGuardPref(), sanitizePrivacyGuardConfig(), clampMaxToolSteps(), buildSecretFreeSettingsBackup(), buildSettingsBackupImportPreview() (+43 more)

### Community 12 - "chatStore.ts"
Cohesion: 0.13
Nodes (23): collectReferencedMediaAssetIds(), sanitizeStoreForPersistence(), ChatExportRequest, ChatExportResult, ChatScope, ChatSyncStatus, PaperChatStore, PendingMediaBlob (+15 more)

### Community 13 - "GitHub Release Automation Workflow"
Cohesion: 0.04
Nodes (44): concurrency, cancel-in-progress, group, ADDON_ID, EVENT_NAME, GH_TOKEN, HAS_NOTES, INPUT_TAG (+36 more)

### Community 14 - "Academic Citation Export & Shortcuts"
Cohesion: 0.09
Nodes (53): AcademicCreator, AcademicItemMetadata, buildCitationLookupContext(), CitationLookupContext, CITEKEY_STOP_WORDS, convertBlocksMarkdownToLaTeX(), convertDetailsToObsidianCallouts(), convertInlineMarkdownToLaTeX() (+45 more)

### Community 15 - "i18n.ts"
Cohesion: 0.10
Nodes (35): composeMcpSafetyPolicy(), getFreeEngineDescription(), getLocalizedTaskRoleMeta(), getReasoningEffortHint(), getReasoningEffortLabel(), getSkillCategoryLabel(), I18N_DICTIONARIES, SUPPORTED_SET (+27 more)

### Community 16 - "annotationManager.ts"
Cohesion: 0.14
Nodes (31): buildZoteroSortIndex(), computePdfRectsFromTextItems(), filterAndRankAnnotations(), getAnnotationColorName(), getValidTransform(), mergePdfRects(), normalizeAnnotationColor(), parseDateCeilMs() (+23 more)

### Community 17 - "config.ts"
Cohesion: 0.11
Nodes (28): CHAT_HISTORY_SCHEMA_VERSION, CHAT_STORE_FILENAME, CHAT_STORE_TAG, NOTE_HARD_CHAR_LIMIT, NOTE_ROLLOVER_CHAR_LIMIT, PLUGIN_ID, PLUGIN_REF, PREFS_PREFIX (+20 more)

### Community 18 - "libraryMutationManager.ts"
Cohesion: 0.13
Nodes (26): buildSafePdfBaseName(), parseCreatorName(), SerializedCreator, attachDownloadedPdfToZoteroItem(), captureAllPopulatedItemFields(), ensureCollectionChainInsideTx(), ExternalMetadataCandidate, extractHostnameLabel() (+18 more)

### Community 19 - "Sidebar Chat UI & In-Chat Find"
Cohesion: 0.09
Nodes (50): canAutoDrainSessionQueue(), ChatMessageQueuesMap, clearSessionQueue(), clearStoreQueues(), DEFAULT_SEND_WHILE_STREAMING_MODE, dequeueNextSessionMessage(), EMPTY_SESSION_QUEUE, enqueueSessionMessage() (+42 more)

### Community 20 - "workflowHardening.test.ts"
Cohesion: 0.25
Nodes (11): getBuiltinReadOperationForTool(), extractReadableTextFromHtml(), buildInboundMcpConfigSnippet(), extractMcpToolCallText(), isLoopbackAddress(), isMcpToolReadOnly(), JsonRpcResponse, normalizeDiscoveredMcpTools() (+3 more)

### Community 21 - "Message Bubble & Clarification Cards"
Cohesion: 0.17
Nodes (24): SiblingInfo, AcademicCopyFormat, formatTokenCount(), ClarificationCard(), createInitialDrafts(), DraftQuestionAnswer, isDraftAnswered(), ChevronLeftIcon() (+16 more)

### Community 22 - "Mermaid & Graphviz SVG Renderer"
Cohesion: 0.10
Nodes (40): DIAGRAM_PALETTE, FlowchartInput, FlowchartNodeShape, layoutLayeredFlowchart(), mapDotShape(), measureVisualChars(), MermaidClassBox, MermaidFlowEdge (+32 more)

### Community 23 - "Provider Catalog & Model Store"
Cohesion: 0.09
Nodes (35): RFC-1918, FetchedModelEntry, inferModelFamilyContextWindow(), MAX_MODEL_CONTEXT_WINDOW, MAX_RECENT_FETCHED_MODELS, MIN_MODEL_CONTEXT_WINDOW, OTHER_ENDPOINT_TEMPLATES, OtherEndpointTemplate (+27 more)

### Community 24 - "TipTap Live Markdown Composer"
Cohesion: 0.09
Nodes (38): classifyExternalFile(), isLikelyTextBytes(), ParsedZoteroHtmlAnnotation, resolveAllowedDropEffect(), createPrismTipTapExtensions(), hasTipTapDocContent(), performMarkdownNewline(), preprocessMarkdownForTipTap() (+30 more)

### Community 25 - "Collection Paths & Zotero Note HTML"
Cohesion: 0.09
Nodes (33): ACRONYM_TOKENS, ALLOWED_NOTE_HTML_TAGS, buildCollectionPaths(), COLLECTION_MATCH_STOP_WORDS, CollectionLookupContext, createCollectionLookupContext(), decodeBytesLatin1Slice(), decodePdfStringValue() (+25 more)

### Community 26 - "Manual Testing Guides (v1.0 & v1.1)"
Cohesion: 0.10
Nodes (35): Extraction Matrix HTML Shell (extraction.html), Extraction Matrix Mount Root (#prism-extraction-root), Chat History HTML Shell (history.html), Chat History Mount Root (#prism-history-root), Visual Preview HTML Shell (preview.html), Visual Preview Mount Root (#prism-preview-root), Settings Window HTML Shell (settings.html), Settings Mount Root (#prism-settings-root) (+27 more)

### Community 27 - "SVG Icons & Sidebar Action Components"
Cohesion: 0.14
Nodes (31): formatSpendUsd(), LibraryCollectionOption, ApprovalCard(), getSelectableIds(), ContextBudgetBar(), ContextBudgetBarProps, ScopeHeader(), ArrowDownIcon() (+23 more)

### Community 28 - "PDF Jump, Highlight & Reader Access"
Cohesion: 0.24
Nodes (17): mergeLineRects(), collectLeafTextSpans(), ensureFlashHighlightStyles(), findLiveReaderByAttachmentId(), flashHighlightOverlayOnPage(), jumpToCitationAndHighlight(), parseHexToRgb(), pickAttachmentFromItem() (+9 more)

### Community 29 - "Drag-and-Drop & File Classification"
Cohesion: 0.12
Nodes (30): ClassifiedDropActions, classifyDropSnapshot(), decodeFileUrlToLocalPath(), decodeHtmlEntities(), DropDataSnapshot, DropEffectValue, EXTENSIONLESS_TEXT_BASENAMES, ExternalFileCategory (+22 more)

### Community 30 - "redactSecrets"
Cohesion: 0.08
Nodes (51): buildFeedbackEndpointRequest(), buildFeedbackGitHubIssueUrl(), buildFeedbackGmailUrl(), buildFeedbackMailtoUrl(), BuiltFeedbackHttpRequest, CATEGORY_SUBJECT_TAGS, FEEDBACK_CATEGORY_ORDER, FEEDBACK_RECIPIENT_EMAIL (+43 more)

### Community 31 - "client.ts"
Cohesion: 0.05
Nodes (98): adaptMessagesForModelCapabilities(), ANTHROPIC_BUDGET_MAP, buildAnthropicMessages(), buildClaudeNativeCompactRequest(), buildEmbeddingRequest(), buildGeminiPayload(), buildGeminiUnifiedTool(), buildImageGenerationRequest() (+90 more)

### Community 32 - "useI18n"
Cohesion: 0.11
Nodes (31): preact, ChatTurnNavItem, ResolvedUiLocale, TranslatorFn, BuildSettingsSearchCatalogInput, ANNOTATION_TYPE_OPTIONS, AnnotationSearchDrawer(), formatShortDate() (+23 more)

### Community 33 - "Local Semantic Index Manager"
Cohesion: 0.17
Nodes (11): LocalSemanticIndexData, ProviderProfile, SemanticIndexStatus, getIoUtils(), getPaperMetadataSnapshot(), getPathUtils(), isInternalItem(), resolveRegularParentFromAnyItem() (+3 more)

### Community 34 - "Tree-Structured Chat Branching"
Cohesion: 0.16
Nodes (28): activateNodePath(), appendCompactionCheckpoint(), appendNode(), buildLlmHistoryFromPath(), BuildLlmHistoryOptions, clampIndex(), createEmptySession(), createEmptyStore() (+20 more)

### Community 35 - "Markdown-It, KaTeX & Visual Engine"
Cohesion: 0.11
Nodes (31): escapeHtml(), PRISM_KATEX_OPTIONS, renderLatexWithKatex(), buildCitationIndex(), CALLOUT_META, createPrismMarkdownIt(), escapeAttr(), extractMarkdownFootnotes() (+23 more)

### Community 36 - "Inbound Loopback MCP Server"
Cohesion: 0.14
Nodes (16): buildMcpJsonRpcError(), buildMcpJsonRpcSuccess(), JsonRpcRequest, MCP_PROTOCOL_VERSION, AnnotationKind, InboundMcpMode, InboundMcpStatus, annotationManager (+8 more)

### Community 37 - "Plugin Startup Hooks & PDF Crop Capture"
Cohesion: 0.14
Nodes (28): combineAnnotationTextAndComment(), isLibraryActionVisibleForSelection(), parseLibraryActionsPref(), applyLocalizedMenuElem(), createReaderPopupButton(), getActiveMainWindow(), getActiveSidebarHost(), getAddon() (+20 more)

### Community 38 - "Provider PDF Upload & pdf2md Adapter"
Cohesion: 0.08
Nodes (47): buildCitationGroundingPrompt(), buildDefaultLabel(), buildInlineCitationClosingPrompt(), buildNativePdfCitationPrompt(), ensureInlineCitationMarkers(), escapeRegExp(), extractBalancedJsonObjects(), extractStructuredCitations() (+39 more)

### Community 39 - "computeWorkerClient.ts"
Cohesion: 0.12
Nodes (26): buildCompactSpanMap(), buildNormalizedSpanMap(), buildQuoteMatch(), collectUniqueSpanIndices(), computeSpanEdgeOffsets(), matchQuoteToTextSpans(), normalizeChar(), normalizeSnippet() (+18 more)

### Community 40 - "builtinTools.ts"
Cohesion: 0.15
Nodes (21): shouldAutoExecuteOperation(), parseEditNoteOccurrenceIndex(), ToolResult, ProposeAnnotationSpec, awaitUserDecisionForProposal(), computeCommittedAppliedCount(), finalizeStagedProposal(), GENERATE_IMAGE_TOOL (+13 more)

### Community 41 - "Task-Based Model Routing & Capabilities"
Cohesion: 0.16
Nodes (31): isDedicatedImageGenerationModel(), isFastLightweightModel(), isLikelyEmbeddingModel(), isModelImageGenerationCapable(), resolveModelCapabilities(), ActiveRoutableModelOption, ChatTurnAutoRouteDecision, ChatTurnAutoRouteInput (+23 more)

### Community 42 - "paperToolsWorkflow.test.ts"
Cohesion: 0.08
Nodes (26): AGENT_APPROVAL_OPERATIONS, AGENT_READ_OPERATIONS, AGENT_WRITE_OPERATIONS, BUILTIN_READ_TOOL_OPERATION_MAP, createCategoryAgentApprovalPolicy(), createUniformAgentApprovalPolicy(), getAgentOperationCategory(), READ_OPERATION_SET (+18 more)

### Community 43 - "HistoryApp.tsx"
Cohesion: 0.11
Nodes (25): PLUGIN_NAME, formatRelativeTime(), BRIDGE_CHANNEL, ThemeSnapshot, UiToHostMessage, ChatSearchDrawer(), formatRelativeDate(), renderHighlightedSnippet() (+17 more)

### Community 44 - ".buildSystemPromptSegments"
Cohesion: 0.18
Nodes (11): decomposeMcpSafetyPolicy(), DefaultActivePaperAnchor, EvidenceSource, extractHttpUrlsFromText(), isExplicitExternalSearchQuery(), extractExplicitSlashInvocations(), ChatStreamRequest, ClarificationQuestion (+3 more)

### Community 45 - "PDF Text Extraction & Evidence Catalog"
Cohesion: 0.13
Nodes (28): convertPdfBytesToMarkdownPages(), MarkdownPdfPage, MarkdownPdfResult, splitPdf2MdMarkdownIntoPages(), buildTurnEvidenceCatalog(), ExtractedPaperBundle, ExtractedPaperPage, extractPaperBundle() (+20 more)

### Community 46 - "pdfCropCapture.ts"
Cohesion: 0.24
Nodes (17): ensurePdfContextLoaded(), captureAnnotationCropImage(), captureCurrentReaderPageImage(), CapturedPdfCrop, cropCanvasRegion(), encodeCanvasForLlmVision(), escapeHtml(), RenderedPageImageEntry (+9 more)

### Community 47 - "TipTap Inline Extras & Entities"
Cohesion: 0.08
Nodes (37): @tiptap/core@^3.35.0, @tiptap/markdown@^3.35.0, @tiptap/pm@^3.35.0, @tiptap/core, @tiptap/markdown, @tiptap/pm, decodeHtmlEntityToken(), resolveEmojiShortcode() (+29 more)

### Community 48 - "GitHub Actions CI Workflow"
Cohesion: 0.07
Nodes (26): name, runs-on, steps, concurrency, cancel-in-progress, group, jobs, check-and-build (+18 more)

### Community 49 - "OA Paper Import & PDF Verification"
Cohesion: 0.20
Nodes (23): isSafeHttpUrl(), coerceMetadataFieldValue(), deriveCandidatePdfUrls(), extractBytesFromHttpResponse(), extractPdfUrlsFromHtml(), formatCollectionHierarchyTree(), formatCreatorsDisplay(), isLikelyNonPaperPdfUrl() (+15 more)

### Community 50 - "Local-Only Privacy Guardrail Host"
Cohesion: 0.15
Nodes (27): evaluatePrivacyGuardrail(), EvaluatePrivacyGuardrailInput, expandProtectedCollectionKeys(), isLocalEndpointUrl(), isPrivacyGuardActive(), MAX_PROTECTED_COLLECTIONS, MAX_PROTECTED_TAGS, PRESET_PROTECTED_TAGS (+19 more)

### Community 51 - "applyNotePatchToHtml"
Cohesion: 0.29
Nodes (8): applyNotePatchToHtml(), balanceMatchedHtmlBoundaries(), computeLineDiff(), extractArxivPdfFromAtomXml(), findNotePatchOccurrences(), htmlToReadableNoteText(), locateHtmlMatches(), unescapeHtmlEntities()

### Community 52 - "VisualPreviewApp.tsx"
Cohesion: 0.11
Nodes (35): resolveUiLocale(), sanitizeUiLocalePreference(), ChartSpecSvgView(), cloneSafeSvgNode(), CsvTablePreview(), describeDonutArc(), encodeUtf8Base64(), exportSvgElementToDataUrl() (+27 more)

### Community 53 - "Typora HTML & MathML Serialization"
Cohesion: 0.26
Nodes (16): BLOCK_TAGS, childList(), cleanText(), detectBlockPrefixTrigger(), detectInlineTrigger(), domNodeToMarkdown(), findDescendantByAttr(), getTag() (+8 more)

### Community 54 - "Library Mutation Proposals & Taxonomy"
Cohesion: 0.15
Nodes (8): computeEffectiveTagChanges(), ApprovalProposal, ProposedMcpToolCall, ProposedReadToolCall, createUuid(), getAllLibraryCollections(), isItemReadOnly(), LibraryMutationManager

### Community 55 - "Dev Tooling & ESLint Config"
Cohesion: 0.10
Nodes (20): devDependencies, eslint@^10.15.0, @eslint/js@^10.0.1, prettier@^3.10.1, @types/he@^1.2.3, @types/katex@^0.16.8, @types/markdown-it@^14.2.0, typescript@^6.0.3 (+12 more)

### Community 56 - "parser.ts"
Cohesion: 0.31
Nodes (9): buildCitationIndex(), hasRichMarkdownPreviewContent(), MarkdownBlockNode, MarkdownInlineNode, parseMarkdownBlocks(), parseMarkdownInline(), parseTableAlignments(), splitTableRow() (+1 more)

### Community 57 - "Research Persona & Translation Language"
Cohesion: 0.19
Nodes (20): buildPersonaAndLanguageSystemPrompt(), buildTranslateSelectionPrompt(), DEFAULT_RESEARCH_PERSONA, MAX_COLLECTION_INSTRUCTION_CHARS, MAX_CUSTOM_LANGUAGE_CHARS, MAX_GLOBAL_PERSONA_CHARS, parseResearchPersonaPref(), resolveActivePersonaForContext() (+12 more)

### Community 58 - "Prompt Caching & Gemini Explicit Cache"
Cohesion: 0.16
Nodes (17): buildPromptCacheKey(), supportsGeminiExplicitCaching(), PreparedProviderPdf, activeExplicitCaches, ActiveGeminiCacheEntry, buildGeminiAuthHeaders(), clearGeminiExplicitCacheState(), estimatePdfDocumentTokens() (+9 more)

### Community 59 - "Zotero DB Helpers & Annotation Undo"
Cohesion: 0.22
Nodes (9): AnnotationManager, ensureTagCacheFreshForTags(), formatZoteroError(), getIoUtils(), GlobalIoUtils, isStaleTagForeignKeyError(), promptOpenTextFileCrossVersion(), promptSaveFileCrossVersion() (+1 more)

### Community 60 - "TypeScript Compiler Configuration"
Cohesion: 0.11
Nodes (18): compilerOptions, esModuleInterop, isolatedModules, jsx, jsxImportSource, lib, module, moduleResolution (+10 more)

### Community 61 - "Composer Caret Keyboard Navigation"
Cohesion: 0.18
Nodes (12): applyComposerCaretNavigation(), ComposerNavigationAction, ComposerNavigationKey, ComposerNavigationKeyInput, detectMacPlatform(), findBoundaryPosition(), isComposerNavigationKey(), isSelectionContainedIn() (+4 more)

### Community 62 - "syntaxHighlight.ts"
Cohesion: 0.33
Nodes (6): BUILTIN_TYPES, COMMON_KEYWORDS, normalizeLang(), SyntaxToken, SyntaxTokenKind, tokenizeCodeLine()

### Community 64 - "Hybrid Vector & Lexical Semantic Index"
Cohesion: 0.14
Nodes (29): buildTier1DocumentText(), chunkPdfPagesForTier2(), cosineSimilarity(), createEmptySemanticIndex(), filterAndRankStructuredItems(), hashTextContent(), lexicalRelevanceScore(), normalizeVector() (+21 more)

### Community 65 - "Zotero Add-on Manifest"
Cohesion: 0.13
Nodes (14): applications, zotero, author, description, homepage_url, icons, 48, 96 (+6 more)

### Community 66 - "Sticky Chat Auto-Scroll State Machine"
Cohesion: 0.28
Nodes (11): AUTO_SCROLL_RESTICK_PX, AUTO_SCROLL_UNSTICK_PX, getDistanceFromBottom(), isScrollableOverflow(), resolveScrollStateAfterScroll(), sanitizeMetric(), SCROLL_TO_BOTTOM_BUTTON_PX, ScrollMetrics (+3 more)

### Community 67 - ".proposeUpdateMetadata"
Cohesion: 0.36
Nodes (8): diffMetadataFields(), getVenueFieldForItemType(), normalizeMetadataFieldKey(), normalizeVenueName(), getVenueFieldForItem(), isInternalItem(), readItemEditableFields(), resolveZoteroFieldForItemType()

### Community 68 - "skills.ts"
Cohesion: 0.18
Nodes (15): AtMentionMatch, extractAtMentionQuery(), fuzzyScore(), KIND_PRIORITY, scoreAndFilterMentions(), selectBalancedMentionCandidates(), buildMcpServerSlashTrigger(), buildMcpSlashCommandCandidates() (+7 more)

### Community 69 - "Addon Bootstrap State & Entry"
Cohesion: 0.22
Nodes (5): Addon, AddonState, BootstrapInfo, hooks, Zotero

### Community 70 - "activeStream.ts"
Cohesion: 0.16
Nodes (26): ActiveStreamState, applyCompletedStreamToStore(), applyFailedStreamToStore(), computeActiveStreamElapsedMs(), finalizeRunningTools(), materializeEphemeralMediaOnStore(), mergeClarificationsPreservingResolved(), mergeProposalsPreservingResolved() (+18 more)

### Community 71 - "Zotero Plugin Build Scaffold"
Cohesion: 0.18
Nodes (8): zotero-plugin-scaffold@^0.9.4, zotero-plugin-scaffold, args, builder, distIndex, isDev, feedbackEndpointUrl, feedbackWeb3FormsKey

### Community 72 - "NPM Scripts & Quality Gate"
Cohesion: 0.18
Nodes (11): scripts, build, build:dev, check, dev, format, lint, release (+3 more)

### Community 73 - "types.ts"
Cohesion: 0.07
Nodes (27): ActiveStreamSnapshot, ApprovalProposalKind, ApprovalProposalStatus, ChatExportFormat, ClarificationOption, ClarificationStatus, CompactContextRequest, DiffLine (+19 more)

### Community 74 - "Zotero XPI Bootstrap Lifecycle"
Cohesion: 0.39
Nodes (5): install(), log(), shutdown(), startup(), uninstall()

### Community 75 - "libraryActions.ts"
Cohesion: 0.13
Nodes (19): vitest, BUILTIN_ACTION_SPECS, BuiltinActionSpec, getDefaultLibraryActions(), LibraryActionPromptTemplateContext, MAX_LIBRARY_ACTION_LABEL_CHARS, MAX_LIBRARY_ACTION_PROMPT_CHARS, MAX_LIBRARY_ACTIONS (+11 more)

### Community 76 - "inlineExtras.ts"
Cohesion: 0.33
Nodes (5): he@^2.0.0, node-emoji@^2.2.0, he, node-emoji, EXTRA_EMOJI_ALIASES

### Community 77 - "clarification.test.ts"
Cohesion: 0.11
Nodes (29): parseAgentApprovalPolicyPref(), upsertClarificationList(), replaceClarificationInStore(), replaceProposalInStore(), toggleSessionPin(), buildClarificationSummary(), buildProactiveClarificationPromptHint(), ClarificationCueCategory (+21 more)

### Community 78 - "renderMarkdownToZoteroNoteHtml"
Cohesion: 0.53
Nodes (6): escapeHtml(), formatReplacementForHtml(), renderBlocksToZoteroHtml(), renderInlineNodesToZoteroHtml(), renderMarkdownToZoteroNoteHtml(), sanitizeNoteReplacementHtml()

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

### Community 90 - "repository"
Cohesion: 0.67
Nodes (3): repository, type, url

### Community 91 - "PrismSkill"
Cohesion: 0.23
Nodes (11): formatSkillCategoryBadge(), normalizeSkillCategory(), parseSkillMarkdown(), serializeSkillToMarkdown(), slugifySkillTrigger(), PrismSkill, getIoUtils(), getPathUtils() (+3 more)

### Community 92 - "detectReadingContext"
Cohesion: 0.26
Nodes (12): detectReadingContext(), estimatePaperTokensFromPages(), extractVisibleViewportPassage(), extractYear(), getItemCollectionKeys(), resolvePaperAndAttachment(), summarizeAuthors(), ZoteroTabLike (+4 more)

### Community 96 - "serialization.ts"
Cohesion: 0.13
Nodes (20): buildIndexedChatStore(), EncodedNotePart, encodeStoreToNoteHtmlParts(), escapeHtml(), exportSessionToMarkdown(), exportSessionToZoteroNoteHtml(), formatNodeMarkdown(), NOTE_CHAR_LIMIT (+12 more)

### Community 97 - "mentionSearch.ts"
Cohesion: 0.36
Nodes (9): getDescendantCollectionKeys(), PRISM_CHAT_MEDIA_TAG, buildMentionCandidateFromItem(), hydrateMentionsForSystemPrompt(), isPrismInternalItem(), readAttachmentTextExcerpt(), searchLibraryMentions(), stripHtml() (+1 more)

### Community 98 - "readerAccess.ts"
Cohesion: 0.13
Nodes (21): decodeHtmlEntities(), ExtractedHtmlSectionPage, extractHtmlDocumentPages(), extractReadableTextFromHtml(), NAMED_ENTITIES, splitReadableTextIntoSectionPages(), ReaderDocumentType, LoadedPdfReaderContext (+13 more)

### Community 99 - "latexMath.ts"
Cohesion: 0.19
Nodes (16): ACCENT_MAP, CALLIGRAPHIC, DOUBLE_STRUCK, escapeXml(), GREEK_AND_SYMBOLS, MathMlNode, NAMED_FUNCTIONS, renderLatexToMathMlHtml() (+8 more)

## Knowledge Gaps
- **9 isolated node(s):** `RFC-4180`, `RFC-1918`, `Extraction Matrix Mount Root (#prism-extraction-root)`, `Chat History Mount Root (#prism-history-root)`, `Visual Preview Mount Root (#prism-preview-root)` (+4 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 525 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **7 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `libraryActions.ts` to `SidebarHost`, `Research Extraction Matrix & Exports`, `Spend Ledger & Cost Tracking`, `compactConversationWithProvider`, `Web & Academic Discovery Search`, `Global Chat Search & History Index`, `Runtime Package Dependencies`, `ProviderSettings.tsx`, `starterPrompts.ts`, `Academic Citation Export & Shortcuts`, `i18n.ts`, `annotationManager.ts`, `config.ts`, `Sidebar Chat UI & In-Chat Find`, `workflowHardening.test.ts`, `Provider Catalog & Model Store`, `Drag-and-Drop & File Classification`, `redactSecrets`, `client.ts`, `Tree-Structured Chat Branching`, `Provider PDF Upload & pdf2md Adapter`, `computeWorkerClient.ts`, `Task-Based Model Routing & Capabilities`, `paperToolsWorkflow.test.ts`, `TipTap Inline Extras & Entities`, `OA Paper Import & PDF Verification`, `Typora HTML & MathML Serialization`, `Dev Tooling & ESLint Config`, `Research Persona & Translation Language`, `Prompt Caching & Gemini Explicit Cache`, `Zotero DB Helpers & Annotation Undo`, `Composer Caret Keyboard Navigation`, `Hybrid Vector & Lexical Semantic Index`, `Sticky Chat Auto-Scroll State Machine`, `skills.ts`, `activeStream.ts`, `clarification.test.ts`, `Zotero Light & Dark Theme Sync`, `serialization.ts`, `readerAccess.ts`?**
  _High betweenness centrality (0.095) - this node is a cross-community bridge._
- **What connects `RFC-4180`, `RFC-1918`, `Extraction Matrix Mount Root (#prism-extraction-root)` to the rest of the system?**
  _9 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `SidebarHost` be split into smaller, more focused modules?**
  _Cohesion score 0.05414220482713633 - nodes in this community are weakly interconnected._
- **Why does `SidebarHost` connect `SidebarHost` to `Research Extraction Matrix & Exports`, `Plugin Startup Hooks & PDF Crop Capture`, `Addon Bootstrap State & Entry`, `activeStream.ts`, `computeWorkerClient.ts`, `chatStore.ts`, `clarification.test.ts`, `.buildSystemPromptSegments`, `pdfCropCapture.ts`, `Provider Catalog & Model Store`, `TipTap Live Markdown Composer`, `Drag-and-Drop & File Classification`?**
  _High betweenness centrality (0.038) - this node is a cross-community bridge._
- **Should `Research Extraction Matrix & Exports` be split into smaller, more focused modules?**
  _Cohesion score 0.05247079964061096 - nodes in this community are weakly interconnected._
- **Why does `preact` connect `useI18n` to `Runtime Package Dependencies`, `ProviderSettings.tsx`, `ExtractionApp.tsx`, `HistoryApp.tsx`, `i18n.ts`, `Sidebar Chat UI & In-Chat Find`, `VisualPreviewApp.tsx`, `Message Bubble & Clarification Cards`, `TipTap Live Markdown Composer`, `SVG Icons & Sidebar Action Components`, `redactSecrets`?**
  _High betweenness centrality (0.032) - this node is a cross-community bridge._
- **Should `Spend Ledger & Cost Tracking` be split into smaller, more focused modules?**
  _Cohesion score 0.10884353741496598 - nodes in this community are weakly interconnected._