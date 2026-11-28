# Graph Report - Prism  (2026-11-28)

## Corpus Check
- 262 files · ~464,515 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 14 file(s) not represented in the graph (top: .ftl 6, (none) 4, .css 2)

## Summary
- 3138 nodes · 10184 edges · 128 communities (111 shown, 17 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 33 edges (avg confidence: 0.87)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `a1ec76ba`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- SidebarHost
- Research Extraction Matrix & Exports
- usageLedgerManager.ts
- client.ts
- Release Docs, Requirements & Guardrails
- steps
- Web & Academic Discovery Search
- searchIndex.ts
- Runtime Package Dependencies
- i18nContext.tsx
- ExtractionApp.tsx
- starterPrompts.ts
- chatStore.ts
- GitHub Release Automation Workflow
- Academic Citation Export & Shortcuts
- i18n.ts
- annotationManager.ts
- config.ts
- docs/package.json
- Sidebar Chat UI & In-Chat Find
- mentionSearch.ts
- Icons.tsx
- Mermaid & Graphviz SVG Renderer
- Provider Catalog & Model Store
- MarkdownComposer.tsx
- Collection Paths & Zotero Note HTML
- Visual Preview HTML Shell (preview.html)
- resolveApiStyle
- PDF Jump, Highlight & Reader Access
- Drag-and-Drop & File Classification
- redactSecrets
- client.ts
- annotations.ts
- Local Semantic Index Manager
- Tree-Structured Chat Branching
- Markdown-It, KaTeX & Visual Engine
- Inbound Loopback MCP Server
- Plugin Startup Hooks & PDF Crop Capture
- fileUpload.ts
- computeWorkerClient.ts
- compilerOptions
- Task-Based Model Routing & Capabilities
- paperToolsWorkflow.test.ts
- SettingsApp.tsx
- FAQ & Troubleshooting
- PDF Text Extraction & Evidence Catalog
- pdfCropCapture.ts
- TipTap Inline Extras & Entities
- GitHub Actions CI Workflow
- libraryMutationManager.ts
- Local-Only Privacy Guardrail Host
- FAQ・トラブルシューティング
- DiagramRenderer.tsx
- FAQ 및 문제 해결
- Library Mutation Proposals & Taxonomy
- Dev Tooling & ESLint Config
- applyNotePatchToHtml
- 常见问题与故障排除
- Prompt Caching & Gemini Explicit Cache
- formatZoteroError
- TypeScript Compiler Configuration
- Composer Caret Keyboard Navigation
- 常見問題與疑難排解
- Getting Started
- Hybrid Vector & Lexical Semantic Index
- Zotero Add-on Manifest
- Sticky Chat Auto-Scroll State Machine
- libraryMutations.test.ts
- vitest
- Providers, Models & Cost Control
- Skills, Agent Tools & MCP
- はじめに
- NPM Scripts & Quality Gate
- types.ts
- Zotero XPI Bootstrap Lifecycle
- ProviderSettings.tsx
- プロバイダー・モデルルーティングとコスト最適化
- builtinTools.ts
- uiHelpers.ts
- スキル・エージェントツール・MCP 連携
- Prism Toolbar Monochrome SVG Icon
- Prism Plugin Identity Config
- Prism Brand Favicon SVG Icon
- 시작하기
- pdf2md Ambient Type Declarations
- CSS Asset Module Typings
- Zotero Prefs Type Definitions
- Fluent Localization Message Typings
- 공급자, 모델 라우팅 및 비용 최적화
- readerAccess.ts
- 스킬, 에이전트 도구 및 MCP 연동
- sse.ts
- 快速开始
- 服务商、模型路由与成本控制
- turnNavigation.ts
- 技能、智能体工具与 MCP 集成
- 快速開始
- typoraCodec.ts
- 供應商、模型路由與成本控制
- 技能、代理工具與 MCP 整合
- Reading, Citations & Chat
- 読解・引用ジャンプ・チャットワークフロー
- 논문 정독, 원문 인용 점프 및 채팅 워크플로
- 论文精读、精准引用与对话工作流
- 論文精讀、精準引用與對話工作流
- Multi-Paper Synthesis & Academic Writing
- 複数論文統合・抽出マトリクス・学術執筆出力
- 다중 논문 종합, 추출 매트릭스 및 학술 집필 내보내기
- 多论文综述、抽取矩阵与学术写作导出
- 多論文綜述、抽取矩陣與學術寫作匯出
- Privacy, Sync & Customization
- プライバシー・同期・カスタマイズ
- 개인정보 보호, 동기화 및 맞춤 설정
- 隐私保护、同步与个性化设置
- 私隱保護、同步與個人化設定
- Extraction Matrix HTML Shell (extraction.html)
- Chat History HTML Shell (history.html)
- Settings Window HTML Shell (settings.html)
- README.md

## God Nodes (most connected - your core abstractions)
1. `SidebarHost` - 145 edges
2. `App()` - 122 edges
3. `ProviderSettings()` - 63 edges
4. `ExtractionApp()` - 60 edges
5. `vitest` - 54 edges
6. `getPref()` - 50 edges
7. `ApprovalProposal` - 45 edges
8. `redactSecrets()` - 44 edges
9. `createUuid()` - 44 edges
10. `SettingsApp()` - 39 edges

## Surprising Connections (you probably didn't know these)
- `makeSummary()` --calls--> `resolveModelCapabilities()`  [EXTRACTED]
  tests/core/providers.routing.test.ts → src/core/providers/catalog.ts
- `AddonState` --references--> `SidebarHost`  [EXTRACTED]
  src/addon.ts → src/host/sidebarHost.ts
- `CitationLookupContext` --references--> `CitationAnchor`  [EXTRACTED]
  src/core/academicExport.ts → src/core/types.ts
- `setupStoreWithPendingTurn()` --calls--> `createEmptyStore()`  [EXTRACTED]
  tests/core/chat.activeStream.test.ts → src/core/chat/tree.ts
- `setupStoreWithPendingTurn()` --calls--> `appendNode()`  [EXTRACTED]
  tests/core/chat.activeStream.test.ts → src/core/chat/tree.ts

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Zero-CDN Cache-Busted Addon HTML Entry Shells** — addon_content_sidebar_page, addon_content_settings_page, addon_content_extraction_page, addon_content_history_page, addon_content_preview_page [EXTRACTED 1.00]
- **Gecko chrome:// Safe Markdown Rendering & Live Diagnostics** — gemini_gecko_nstreesanitizer_guardrail, gemini_inline_paper_citations, gemini_zero_cdn_offline_ui, agents_skills_zotero_prism_debug_skill_evidence_first_debugging, agents_skills_zotero_prism_debug_skill_esbuild_markdown_smoke_test [INFERRED 0.85]

## Communities (128 total, 17 thin omitted)

### Community 0 - "SidebarHost"
Cohesion: 0.05
Nodes (20): isExternalFileDragTypes(), buildImageExportFileName(), decodeBase64Bytes(), detectImageFormat(), FORMAT_TABLE, ImageExportFormat, ParsedImageDataUrl, parseImageDataUrl() (+12 more)

### Community 1 - "Research Extraction Matrix & Exports"
Cohesion: 0.05
Nodes (78): RFC-4180, buildCustomSelectionLabel(), buildExtractionPromptForPaper(), buildWorksheetXml(), buildZipArchive(), computeCrc32(), CRC32_TABLE, createEmptyExtractionHistoryStore() (+70 more)

### Community 2 - "usageLedgerManager.ts"
Cohesion: 0.11
Nodes (30): appendUsageLedgerEntry(), buildUsageLedgerEntry(), BuildUsageLedgerEntryInput, calculateCacheSavingsUsd(), createEmptyUsageLedger(), MAX_MONTHLY_SPEND_ALERT_USD, MAX_USAGE_LEDGER_ENTRIES, nonNegInt() (+22 more)

### Community 3 - "client.ts"
Cohesion: 0.08
Nodes (53): buildCondensationPrompt(), buildNativeCompactionInstructions(), buildOptimizedCompactionSystemPrompt(), chunkCompactionTurns(), cleanMessageTextForCompaction(), CompactionBudget, computeCompactionBudget(), computeEffectivePaperTokenBudget() (+45 more)

### Community 4 - "Release Docs, Requirements & Guardrails"
Cohesion: 0.07
Nodes (9): Chat History Turn Navigator & Sticky Auto-Scroll, Prism v1.0.0 Release, Prism v1.1.0 Release, 6-Locale Plugin-Wide Localization, Automated Release & Zotero Auto-Update Workflow (release.yml), Prism Build & Check Commands (npm run check), Zero-Key Academic & Web Search, Multi-Provider BYOK Engine (+1 more)

### Community 5 - "steps"
Cohesion: 0.05
Nodes (39): name, runs-on, steps, concurrency, cancel-in-progress, group, environment, name (+31 more)

### Community 6 - "Web & Academic Discovery Search"
Cohesion: 0.07
Nodes (61): canonicalizeDedupeUrl(), decodeXmlAndHtmlEntities(), deduplicateAndRankWebHits(), DEFAULT_FREE_SEARCH_ENGINES, extractReadableTextFromHtml(), FREE_SEARCH_ENGINE_LIST, FreeSearchEngineMeta, hasCjkCharacters() (+53 more)

### Community 7 - "searchIndex.ts"
Cohesion: 0.10
Nodes (37): buildGroupedChatHistory(), buildSnippetAroundMatch(), ChatSearchIndex, ChatStoreIndexMeta, compareHistorySessions(), createEmptyChatSearchIndex(), getChatHistoryOverviewStats(), getChatSearchStats() (+29 more)

### Community 8 - "Runtime Package Dependencies"
Cohesion: 0.05
Nodes (59): author, name, url, dependencies, he@^2.0.0, highlight.js@^11.12.0, katex@^0.18.10, lowlight@^3.3.0 (+51 more)

### Community 9 - "i18nContext.tsx"
Cohesion: 0.13
Nodes (20): ResolvedUiLocale, BuildSettingsSearchCatalogInput, groupSettingsSearchResultsByTab(), hasWordBoundaryMatch(), HighlightSegment, normalizeQueryText(), scoreEntry(), searchSettings() (+12 more)

### Community 10 - "ExtractionApp.tsx"
Cohesion: 0.11
Nodes (34): formatSpendUsd(), ChevronDownIcon(), ChevronUpIcon(), SearchIcon(), SettingsIcon(), ShieldCheckIcon(), SlidersIcon(), StopIcon() (+26 more)

### Community 11 - "starterPrompts.ts"
Cohesion: 0.11
Nodes (19): DEFAULT_STARTER_PROMPTS_EN, DEFAULT_STARTER_PROMPTS_EN_GB, DEFAULT_STARTER_PROMPTS_JA, DEFAULT_STARTER_PROMPTS_KO, DEFAULT_STARTER_PROMPTS_ZH, DEFAULT_STARTER_PROMPTS_ZH_HK, DEFAULT_SYNTHESIS_STARTERS_EN, DEFAULT_SYNTHESIS_STARTERS_EN_GB (+11 more)

### Community 12 - "chatStore.ts"
Cohesion: 0.12
Nodes (26): decodeStoreFromNoteHtmlParts(), encodeStoreToNoteHtmlParts(), escapeHtml(), unescapeHtml(), parsePaperChatStore(), sanitizeStoreForPersistence(), ChatExportRequest, ChatExportResult (+18 more)

### Community 13 - "GitHub Release Automation Workflow"
Cohesion: 0.04
Nodes (44): concurrency, cancel-in-progress, group, ADDON_ID, EVENT_NAME, GH_TOKEN, HAS_NOTES, INPUT_TAG (+36 more)

### Community 14 - "Academic Citation Export & Shortcuts"
Cohesion: 0.09
Nodes (53): AcademicCreator, AcademicItemMetadata, buildCitationLookupContext(), CitationLookupContext, CITEKEY_STOP_WORDS, convertBlocksMarkdownToLaTeX(), convertDetailsToObsidianCallouts(), convertInlineMarkdownToLaTeX() (+45 more)

### Community 15 - "i18n.ts"
Cohesion: 0.12
Nodes (28): createTranslator(), formatRelativeTime(), getFreeEngineDescription(), getLocalizedResponseLanguageLabel(), getLocalizedTaskRoleMeta(), getNativeServerToolLabel(), getReasoningEffortHint(), getReasoningEffortLabel() (+20 more)

### Community 16 - "annotationManager.ts"
Cohesion: 0.16
Nodes (24): AnnotationSearchQuery, AnnotationSearchResult, buildRecordFromZoteroAnnotation(), collectCandidateLibraryIds(), collectLiveReaderAnnotationsForAttachment(), extractPageTextItemsFromDom(), getPaperCollectionKeys(), hydrateItemsByIds() (+16 more)

### Community 17 - "config.ts"
Cohesion: 0.09
Nodes (38): CHAT_HISTORY_SCHEMA_VERSION, CHAT_STORE_FILENAME, CHAT_STORE_TAG, NOTE_HARD_CHAR_LIMIT, NOTE_ROLLOVER_CHAR_LIMIT, PLUGIN_ID, PLUGIN_NAME, PREFS_PREFIX (+30 more)

### Community 18 - "docs/package.json"
Cohesion: 0.06
Nodes (30): DocScreenshot(), DocScreenshotProps, EXTENSIONS, findAvailableImage(), COPY, HomeCopy, HomeLang, HomeShowcase() (+22 more)

### Community 19 - "Sidebar Chat UI & In-Chat Find"
Cohesion: 0.07
Nodes (60): upsertClarificationList(), upsertProposalList(), canAutoDrainSessionQueue(), ChatMessageQueuesMap, clearSessionQueue(), clearStoreQueues(), DEFAULT_SEND_WHILE_STREAMING_MODE, dequeueNextSessionMessage() (+52 more)

### Community 20 - "mentionSearch.ts"
Cohesion: 0.35
Nodes (10): buildCollectionPaths(), getDescendantCollectionKeys(), buildMentionCandidateFromCollection(), buildMentionCandidateFromItem(), hydrateMentionsForSystemPrompt(), isPrismInternalItem(), readAttachmentTextExcerpt(), searchLibraryMentions() (+2 more)

### Community 21 - "Icons.tsx"
Cohesion: 0.09
Nodes (70): preact, ClarificationAnswer, ProposedPdfAnnotationItem, formatTokenCount(), ANNOTATION_TYPE_OPTIONS, AnnotationSearchDrawer(), formatShortDate(), ApprovalCard() (+62 more)

### Community 22 - "Mermaid & Graphviz SVG Renderer"
Cohesion: 0.10
Nodes (40): DIAGRAM_PALETTE, FlowchartInput, FlowchartNodeShape, layoutLayeredFlowchart(), mapDotShape(), measureVisualChars(), MermaidClassBox, MermaidFlowEdge (+32 more)

### Community 23 - "Provider Catalog & Model Store"
Cohesion: 0.08
Nodes (42): RFC-1918, extractModelContextWindowFromApiEntry(), parseListModelsResponse(), parseListModelsResponseWithMetadata(), FetchedModelEntry, formatCompactModelName(), inferModelFamilyContextWindow(), isLikelyEmbeddingModel() (+34 more)

### Community 24 - "MarkdownComposer.tsx"
Cohesion: 0.08
Nodes (37): SiblingInfo, classifyExternalFile(), ParsedZoteroHtmlAnnotation, AtMentionMatch, extractAtMentionQuery(), filterMentionCandidatesByTab(), fuzzyScore(), KIND_PRIORITY (+29 more)

### Community 25 - "Collection Paths & Zotero Note HTML"
Cohesion: 0.09
Nodes (37): ACRONYM_TOKENS, ALLOWED_NOTE_HTML_TAGS, COLLECTION_MATCH_STOP_WORDS, CollectionLookupContext, createCollectionLookupContext(), decodeBytesLatin1Slice(), decodePdfStringValue(), escapeHtml() (+29 more)

### Community 26 - "Visual Preview HTML Shell (preview.html)"
Cohesion: 0.40
Nodes (5): Visual Preview HTML Shell (preview.html), Visual Preview Mount Root (#prism-preview-root), Shared Sidebar Assets (scripts/prism-sidebar.js & prism-sidebar.css), Sidebar Chat HTML Shell (sidebar.html), Sidebar Chat Mount Root (#prism-root)

### Community 27 - "resolveApiStyle"
Cohesion: 0.15
Nodes (22): buildEmbeddingRequest(), buildImageGenerationRequest(), buildListModelsRequest(), mapAspectRatioToOpenAiSize(), mergeCustomHeaders(), parseEmbeddingResponse(), resolveImageGenerationProtocol(), normalizeBaseUrl() (+14 more)

### Community 28 - "PDF Jump, Highlight & Reader Access"
Cohesion: 0.29
Nodes (14): mergeLineRects(), collectLeafTextSpans(), ensureFlashHighlightStyles(), findLiveReaderByAttachmentId(), flashHighlightOverlayOnPage(), jumpToCitationAndHighlight(), parseHexToRgb(), pickAttachmentFromItem() (+6 more)

### Community 29 - "Drag-and-Drop & File Classification"
Cohesion: 0.12
Nodes (30): ClassifiedDropActions, classifyDropSnapshot(), decodeFileUrlToLocalPath(), decodeHtmlEntities(), DropDataSnapshot, DropEffectValue, EXTENSIONLESS_TEXT_BASENAMES, ExternalFileCategory (+22 more)

### Community 30 - "redactSecrets"
Cohesion: 0.11
Nodes (45): buildFeedbackEndpointRequest(), buildFeedbackGitHubIssueUrl(), buildFeedbackGmailUrl(), buildFeedbackMailtoUrl(), BuiltFeedbackHttpRequest, CATEGORY_SUBJECT_TAGS, FEEDBACK_CATEGORY_ORDER, FEEDBACK_RECIPIENT_EMAIL (+37 more)

### Community 31 - "client.ts"
Cohesion: 0.09
Nodes (35): adaptMessagesForModelCapabilities(), ANTHROPIC_BUDGET_MAP, buildAnthropicMessages(), buildGeminiPayload(), buildGeminiUnifiedTool(), buildOpenAiMessages(), buildOpenAiResponsesInput(), buildProviderRequest() (+27 more)

### Community 32 - "annotations.ts"
Cohesion: 0.25
Nodes (14): buildZoteroSortIndex(), computePdfRectsFromTextItems(), filterAndRankAnnotations(), getAnnotationColorName(), getValidTransform(), mergePdfRects(), normalizeAnnotationColor(), parseDateCeilMs() (+6 more)

### Community 33 - "Local Semantic Index Manager"
Cohesion: 0.18
Nodes (10): LocalSemanticIndexData, ProviderProfile, SemanticIndexStatus, getIoUtils(), getPaperMetadataSnapshot(), getPathUtils(), isInternalItem(), resolveRegularParentFromAnyItem() (+2 more)

### Community 34 - "Tree-Structured Chat Branching"
Cohesion: 0.10
Nodes (41): buildIndexedChatStore(), EncodedNotePart, exportSessionToMarkdown(), exportSessionToZoteroNoteHtml(), formatNodeMarkdown(), NOTE_CHAR_LIMIT, activateNodePath(), appendCompactionCheckpoint() (+33 more)

### Community 35 - "Markdown-It, KaTeX & Visual Engine"
Cohesion: 0.10
Nodes (32): escapeHtml(), PRISM_KATEX_OPTIONS, renderLatexWithKatex(), buildCitationIndex(), CALLOUT_META, createPrismMarkdownIt(), escapeAttr(), extractMarkdownFootnotes() (+24 more)

### Community 36 - "Inbound Loopback MCP Server"
Cohesion: 0.13
Nodes (18): buildInboundMcpConfigSnippet(), buildMcpJsonRpcError(), buildMcpJsonRpcSuccess(), isLoopbackAddress(), JsonRpcRequest, AnnotationKind, InboundMcpMode, InboundMcpStatus (+10 more)

### Community 37 - "Plugin Startup Hooks & PDF Crop Capture"
Cohesion: 0.07
Nodes (48): Addon, AddonState, BootstrapInfo, combineAnnotationTextAndComment(), resolveUiLocale(), buildPersonaAndLanguageSystemPrompt(), buildTranslateSelectionPrompt(), MAX_COLLECTION_INSTRUCTION_CHARS (+40 more)

### Community 38 - "fileUpload.ts"
Cohesion: 0.06
Nodes (61): buildCitationGroundingPrompt(), buildDefaultLabel(), buildInlineCitationClosingPrompt(), buildNativePdfCitationPrompt(), DefaultActivePaperAnchor, ensureInlineCitationMarkers(), escapeRegExp(), EvidenceSource (+53 more)

### Community 39 - "computeWorkerClient.ts"
Cohesion: 0.11
Nodes (27): PLUGIN_REF, buildCompactSpanMap(), buildNormalizedSpanMap(), buildQuoteMatch(), collectUniqueSpanIndices(), computeSpanEdgeOffsets(), matchQuoteToTextSpans(), normalizeChar() (+19 more)

### Community 40 - "compilerOptions"
Cohesion: 0.20
Nodes (9): compilerOptions, jsx, module, moduleResolution, noEmit, skipLibCheck, strict, target (+1 more)

### Community 41 - "Task-Based Model Routing & Capabilities"
Cohesion: 0.16
Nodes (29): isDedicatedImageGenerationModel(), isFastLightweightModel(), isModelImageGenerationCapable(), ActiveRoutableModelOption, ChatTurnAutoRouteDecision, ChatTurnAutoRouteInput, ChatTurnRouteReason, collectActiveModelsForRouting() (+21 more)

### Community 42 - "paperToolsWorkflow.test.ts"
Cohesion: 0.06
Nodes (46): AGENT_APPROVAL_OPERATIONS, AGENT_READ_OPERATIONS, AGENT_WRITE_OPERATIONS, BUILTIN_READ_TOOL_OPERATION_MAP, composeMcpSafetyPolicy(), countAutoExecuteOperations(), createCategoryAgentApprovalPolicy(), createUniformAgentApprovalPolicy() (+38 more)

### Community 43 - "SettingsApp.tsx"
Cohesion: 0.10
Nodes (23): ThemeSnapshot, UiToHostMessage, CloudCheckIcon(), HistoryIcon(), MessageSquareIcon(), PrismIcon(), container, stylesheetLink (+15 more)

### Community 44 - "FAQ & Troubleshooting"
Cohesion: 0.22
Nodes (8): Check for Updates says "Could not reach GitHub Releases", FAQ & Troubleshooting, How do I connect a local Ollama or LM Studio model?, How do I report a bug or request a feature?, How does Prism choose BibTeX citation keys?, Search across my library isn't finding newer papers, Should I use extracted PDF text or native PDF / Vision delivery?, Why does Prism ask for my API key again on a second computer?

### Community 45 - "PDF Text Extraction & Evidence Catalog"
Cohesion: 0.15
Nodes (23): logger, buildTurnEvidenceCatalog(), ExtractedPaperBundle, ExtractedPaperPage, extractPaperBundle(), isPrismInternal(), mergePagesIntoCache(), pageCache (+15 more)

### Community 46 - "pdfCropCapture.ts"
Cohesion: 0.22
Nodes (18): ensurePdfContextLoaded(), captureAnnotationCropImage(), captureCurrentReaderPageImage(), CapturedPdfCrop, cropCanvasRegion(), encodeCanvasForLlmVision(), escapeHtml(), RenderedPageImageEntry (+10 more)

### Community 47 - "TipTap Inline Extras & Entities"
Cohesion: 0.08
Nodes (42): he, decodeHtmlEntityToken(), EXTRA_EMOJI_ALIASES, resolveEmojiShortcode(), CONTENTFUL_LEAF_NODE_TYPES, createPrismTipTapExtensions(), CreatePrismTipTapExtensionsOptions, detectCodeFenceTrigger() (+34 more)

### Community 48 - "GitHub Actions CI Workflow"
Cohesion: 0.07
Nodes (26): name, runs-on, steps, concurrency, cancel-in-progress, group, jobs, check-and-build (+18 more)

### Community 49 - "libraryMutationManager.ts"
Cohesion: 0.13
Nodes (37): isSafeHttpUrl(), buildSafePdfBaseName(), deriveCandidatePdfUrls(), extractPdfUrlsFromHtml(), getNonPaperUrlReason(), isLikelyNonPaperPdfUrl(), METADATA_FIELD_LABELS, normalizeDoi() (+29 more)

### Community 50 - "Local-Only Privacy Guardrail Host"
Cohesion: 0.14
Nodes (29): evaluatePrivacyGuardrail(), EvaluatePrivacyGuardrailInput, expandProtectedCollectionKeys(), isLocalEndpointUrl(), isPrivacyGuardActive(), MAX_PROTECTED_COLLECTIONS, MAX_PROTECTED_TAGS, parsePrivacyGuardPref() (+21 more)

### Community 51 - "FAQ・トラブルシューティング"
Cohesion: 0.22
Nodes (8): BibTeX の citekey はどのように決まりますか？, FAQ・トラブルシューティング, 「アップデートを確認」で GitHub Releases に接続できないと表示されます, テキスト抽出とネイティブ PDF / ビジョン送信のどちらを使うべきですか？, バグ報告や機能要望はどこから送れますか？, ライブラリ検索で新しく追加した論文が見つかりません, ローカルの Ollama や LM Studio に接続するには？, 別の PC で API キーの再入力を求められるのはなぜですか？

### Community 52 - "DiagramRenderer.tsx"
Cohesion: 0.13
Nodes (29): BRIDGE_CHANNEL, ChartSpecSvgView(), cloneSafeSvgNode(), CsvTablePreview(), describeDonutArc(), encodeUtf8Base64(), exportSvgElementToDataUrl(), InteractiveVisualBlock() (+21 more)

### Community 53 - "FAQ 및 문제 해결"
Cohesion: 0.22
Nodes (8): BibTeX 인용 키(citekey)는 어떻게 결정되나요?, FAQ 및 문제 해결, 다른 컴퓨터에서 API 키를 다시 입력해야 하는 이유는 무엇인가요?, 라이브러리 검색에서 새로 추가한 논문이 보이지 않습니다, 로컬 Ollama 또는 LM Studio는 어떻게 연결하나요?, 버그 신고나 기능 제안은 어디서 하나요?, '업데이트 확인'에서 GitHub Releases에 연결할 수 없다고 나옵니다, 텍스트 추출과 네이티브 PDF / 비전 전달 중 무엇을 써야 하나요?

### Community 54 - "Library Mutation Proposals & Taxonomy"
Cohesion: 0.13
Nodes (16): computeEffectiveTagChanges(), ApprovalProposal, ProposedMcpToolCall, ProposedReadToolCall, createUuid(), captureAllPopulatedItemFields(), ensureCollectionChainInsideTx(), getAllLibraryCollections() (+8 more)

### Community 55 - "Dev Tooling & ESLint Config"
Cohesion: 0.06
Nodes (28): devDependencies, eslint@^10.15.0, @eslint/js@^10.0.1, prettier@^3.10.1, @types/he@^1.2.3, @types/katex@^0.16.8, @types/markdown-it@^14.2.0, typescript@^6.0.3 (+20 more)

### Community 56 - "applyNotePatchToHtml"
Cohesion: 0.33
Nodes (7): applyNotePatchToHtml(), balanceMatchedHtmlBoundaries(), computeLineDiff(), findNotePatchOccurrences(), htmlToReadableNoteText(), locateHtmlMatches(), unescapeHtmlEntities()

### Community 57 - "常见问题与故障排除"
Cohesion: 0.22
Nodes (8): Prism 如何生成 BibTeX 引用键？, 为什么换一台电脑后需要重新输入 API 密钥？, 全库搜索找不到最新导入的论文怎么办？, 如何反馈问题或提出功能建议？, 如何连接本地 Ollama 或 LM Studio？, 常见问题与故障排除, 应该选择文本抽取还是原生 PDF / 视觉传输？, 点击「检查更新」提示无法连接 GitHub Releases？

### Community 58 - "Prompt Caching & Gemini Explicit Cache"
Cohesion: 0.12
Nodes (26): buildPromptCacheKey(), NATIVE_SERVER_TOOL_LABELS, supportsGeminiExplicitCaching(), PreparedProviderPdf, activeExplicitCaches, ActiveGeminiCacheEntry, buildGeminiAuthHeaders(), cleanupGeminiExplicitCaches() (+18 more)

### Community 59 - "formatZoteroError"
Cohesion: 0.18
Nodes (11): AnnotationManager, annotationManager, ensureTagCacheFreshForTags(), eraseZoteroItemsPermanently(), formatZoteroError(), getIoUtils(), GlobalIoUtils, isStaleTagForeignKeyError() (+3 more)

### Community 60 - "TypeScript Compiler Configuration"
Cohesion: 0.11
Nodes (18): compilerOptions, esModuleInterop, isolatedModules, jsx, jsxImportSource, lib, module, moduleResolution (+10 more)

### Community 61 - "Composer Caret Keyboard Navigation"
Cohesion: 0.18
Nodes (12): applyComposerCaretNavigation(), ComposerNavigationAction, ComposerNavigationKey, ComposerNavigationKeyInput, detectMacPlatform(), findBoundaryPosition(), isComposerNavigationKey(), isSelectionContainedIn() (+4 more)

### Community 62 - "常見問題與疑難排解"
Cohesion: 0.22
Nodes (8): Prism 如何決定 BibTeX 引用鍵？, 全庫搜尋找不到剛匯入的新論文？, 如何回報錯誤或提出功能建議？, 如何連接本機 Ollama 或 LM Studio？, 常見問題與疑難排解, 應該使用文字擷取還是原生 PDF／視覺傳送？, 為何在另一部電腦上需要重新輸入 API 金鑰？, 點擊「檢查更新」提示未能連線至 GitHub Releases？

### Community 63 - "Getting Started"
Cohesion: 0.25
Nodes (7): 1. Install the `.xpi` Plugin, 2. First-Run Setup, 3. Automatic Updates, Getting Started, Option A: One-Click Update Inside Prism Settings, Option B: Zotero Background Auto-Updates, Requirements

### Community 64 - "Hybrid Vector & Lexical Semantic Index"
Cohesion: 0.14
Nodes (29): buildTier1DocumentText(), chunkPdfPagesForTier2(), cosineSimilarity(), createEmptySemanticIndex(), filterAndRankStructuredItems(), hashTextContent(), lexicalRelevanceScore(), normalizeVector() (+21 more)

### Community 65 - "Zotero Add-on Manifest"
Cohesion: 0.13
Nodes (14): applications, zotero, author, description, homepage_url, icons, 48, 96 (+6 more)

### Community 66 - "Sticky Chat Auto-Scroll State Machine"
Cohesion: 0.28
Nodes (11): AUTO_SCROLL_RESTICK_PX, AUTO_SCROLL_UNSTICK_PX, getDistanceFromBottom(), isScrollableOverflow(), resolveScrollStateAfterScroll(), sanitizeMetric(), SCROLL_TO_BOTTOM_BUTTON_PX, ScrollMetrics (+3 more)

### Community 67 - "libraryMutations.test.ts"
Cohesion: 0.19
Nodes (15): coerceMetadataFieldValue(), diffMetadataFields(), extractArxivPdfFromAtomXml(), extractBytesFromHttpResponse(), formatCreatorsDisplay(), getVenueFieldForItemType(), normalizeMetadataFieldKey(), normalizeVenueName() (+7 more)

### Community 68 - "vitest"
Cohesion: 0.06
Nodes (57): vitest, doesMcpToolRequireApproval(), buildMcpJsonRpcRequest(), extractMcpToolCallText(), isMcpToolReadOnly(), JsonRpcResponse, MCP_PROTOCOL_VERSION, normalizeDiscoveredMcpTools() (+49 more)

### Community 69 - "Providers, Models & Cost Control"
Cohesion: 0.25
Nodes (7): OS-Encrypted Local Key Storage, Prompt Caching & Local Spend Dashboard, Provider-Native Prompt Caching, Providers, Models & Cost Control, Spend Transparency, Supported Providers, Task-Based Model Routing

### Community 70 - "Skills, Agent Tools & MCP"
Cohesion: 0.25
Nodes (7): 1. Built-In Local MCP Server (Expose Zotero to External Agents), 2. External MCP Client (Give Prism New Tools), Built-In `/` Skills & Custom `SKILL.md`, Free Zero-Key Academic & Web Search, Model Context Protocol (MCP), Safe Zotero Mutations (`Preview → Approve → Commit` + Undo), Skills, Agent Tools & MCP

### Community 71 - "はじめに"
Cohesion: 0.25
Nodes (7): 1. `.xpi` プラグインのインストール, 2. 初回セットアップ, 3. 自動アップデート, はじめに, 動作要件, 方法 A：Prism 設定画面から 1 クリック更新, 方法 B：Zotero のバックグラウンド自動更新

### Community 72 - "NPM Scripts & Quality Gate"
Cohesion: 0.18
Nodes (11): scripts, build, build:dev, check, dev, format, lint, release (+3 more)

### Community 73 - "types.ts"
Cohesion: 0.06
Nodes (61): ActiveStreamState, applyCompletedStreamToStore(), applyFailedStreamToStore(), computeActiveStreamElapsedMs(), finalizeRunningTools(), materializeEphemeralMediaOnStore(), mergeClarificationsPreservingResolved(), mergeProposalsPreservingResolved() (+53 more)

### Community 74 - "Zotero XPI Bootstrap Lifecycle"
Cohesion: 0.39
Nodes (5): install(), log(), shutdown(), startup(), uninstall()

### Community 75 - "ProviderSettings.tsx"
Cohesion: 0.06
Nodes (87): DEFAULT_AGENT_APPROVAL_POLICY, sanitizeAgentApprovalPolicy(), sanitizeSendWhileStreamingMode(), sanitizeUiLocalePreference(), UiLocalePreference, BUILTIN_ACTION_SPECS, BuiltinActionSpec, DEFAULT_LIBRARY_ACTIONS_CONFIG (+79 more)

### Community 76 - "プロバイダー・モデルルーティングとコスト最適化"
Cohesion: 0.25
Nodes (7): OS 暗号化によるローカル専用キー管理, Prompt Caching とローカル費用ダッシュボード, タスク別モデルルーティング, プロバイダー・モデルルーティングとコスト最適化, プロバイダー純正 Prompt Caching, 利用状況・推定費用ダッシュボード, 対応プロバイダー

### Community 77 - "builtinTools.ts"
Cohesion: 0.15
Nodes (23): getBuiltinReadOperationForTool(), parseAgentApprovalPolicyPref(), parseEditNoteOccurrenceIndex(), ToolResult, ProposeAnnotationSpec, awaitUserDecisionForProposal(), computeCommittedAppliedCount(), executeBuiltinZoteroTool() (+15 more)

### Community 78 - "uiHelpers.ts"
Cohesion: 0.33
Nodes (7): clampSidebarWidth(), DEFAULT_TOGGLE_SHORTCUT, formatShortcutLabel(), InlineSegment, ParsedShortcut, parseInlineSegments(), parseShortcutSpec()

### Community 79 - "スキル・エージェントツール・MCP 連携"
Cohesion: 0.25
Nodes (7): 1. 内蔵ローカル MCP サーバー（外部エージェントから Zotero を利用）, 2. 外部 MCP クライアント（Prism に外部ツールを追加）, キー不要の無料学術・Web 検索, スキル・エージェントツール・MCP 連携, 双方向 MCP（Model Context Protocol）, 安全な Zotero 書き込み（プレビュー → 承認 → 実行 ＋ Undo）, 組み込み `/` スキルとカスタム `SKILL.md`

### Community 80 - "Prism Toolbar Monochrome SVG Icon"
Cohesion: 0.48
Nodes (6): Four-Pointed AI Sparkle Accent, Prism AI Brand and Zotero Toolbar Purpose, Gecko context-fill Theme-Adaptive Monochrome Paint, Faceted Triangular Prism Wireframe Geometry, Prism Toolbar Monochrome Icon, 20x20 Compact Toolbar Icon Viewport

### Community 81 - "Prism Plugin Identity Config"
Cohesion: 0.29
Nodes (7): config, addonDescription, addonID, addonInstance, addonName, addonRef, prefsPrefix

### Community 82 - "Prism Brand Favicon SVG Icon"
Cohesion: 0.47
Nodes (6): Rounded-Square Blue Gradient Icon Badge, Prism Blue-and-White Visual Identity Palette, Three-Dimensional Facet Highlight and Perspective Ridge, Prism Add-on Favicon Icon, Faceted Triangular Prism Brand Mark, Optical Prism Geometric Brand Motif

### Community 83 - "시작하기"
Cohesion: 0.25
Nodes (7): 1. `.xpi` 플러그인 설치, 2. 첫 실행 설정, 3. 자동 업데이트, 방법 A: Prism 설정 내 원클릭 업데이트, 방법 B: Zotero 백그라운드 자동 업데이트, 시스템 요구 사항, 시작하기

### Community 90 - "공급자, 모델 라우팅 및 비용 최적화"
Cohesion: 0.25
Nodes (7): OS 암호화 로컬 전용 키 저장, Prompt Caching 및 로컬 지출 대시보드, 공급자 네이티브 Prompt Caching, 공급자, 모델 라우팅 및 비용 최적화, 로컬 사용량 및 예상 지출 대시보드, 작업별 모델 라우팅, 지원 공급자

### Community 91 - "readerAccess.ts"
Cohesion: 0.11
Nodes (27): decodeHtmlEntities(), ExtractedHtmlSectionPage, extractHtmlDocumentPages(), extractReadableTextFromHtml(), NAMED_ENTITIES, splitReadableTextIntoSectionPages(), estimatePaperTokensFromPages(), extractVisibleViewportPassage() (+19 more)

### Community 92 - "스킬, 에이전트 도구 및 MCP 연동"
Cohesion: 0.25
Nodes (7): 1. 내장 로컬 MCP 서버(외부 에이전트에 Zotero 연결), 2. 외부 MCP 클라이언트(Prism에 새 도구 추가), 기본 `/` 스킬 및 사용자 정의 `SKILL.md`, 무료 무키 학술 및 웹 검색, 스킬, 에이전트 도구 및 MCP 연동, 안전한 Zotero 쓰기 도구(미리보기 → 승인 → 실행 + Undo), 양방향 MCP(Model Context Protocol)

### Community 93 - "sse.ts"
Cohesion: 0.32
Nodes (4): parseSseStream(), ParseSseStreamOptions, SseEvent, SseIdleTimeoutError

### Community 94 - "快速开始"
Cohesion: 0.25
Nodes (7): 1. 安装 `.xpi` 插件, 2. 首次启动配置, 3. 自动更新, 快速开始, 方式一：在 Prism 设置内一键升级, 方式二：Zotero 原生后台自动更新, 环境要求

### Community 95 - "服务商、模型路由与成本控制"
Cohesion: 0.25
Nodes (7): Prompt Caching 与本地花费仪表盘, 按任务模型路由, 支持的模型服务商, 服务商、模型路由与成本控制, 服务商原生 Prompt Caching, 本地花费透明度, 系统级本地加密密钥存储

### Community 96 - "turnNavigation.ts"
Cohesion: 0.25
Nodes (10): ChatTurnNavItem, ChatTurnNavLabelOptions, deriveUserTurnText(), extractChatTurnNavItems(), normalizeInlineText(), resolveActiveTurnIdFromPositions(), TurnOffsetEntry, ChatNode (+2 more)

### Community 97 - "技能、智能体工具与 MCP 集成"
Cohesion: 0.25
Nodes (7): 1. 内置本地 MCP 服务端（将 Zotero 开放给外部智能体）, 2. 外部 MCP 客户端（为 Prism 扩展工具）, 免费免密钥学术与网络搜索, 内置 `/` 技能与自定义 `SKILL.md`, 双向 MCP（Model Context Protocol）, 安全的 Zotero 写入工具（预览 → 审批 → 执行 + 撤销）, 技能、智能体工具与 MCP 集成

### Community 98 - "快速開始"
Cohesion: 0.25
Nodes (7): 1. 安裝 `.xpi` 外掛, 2. 首次啟動設定, 3. 自動更新, 快速開始, 方式一：在 Prism 設定內一鍵升級, 方式二：Zotero 原生背景自動更新, 系統需求

### Community 99 - "typoraCodec.ts"
Cohesion: 0.08
Nodes (49): ACCENT_MAP, CALLIGRAPHIC, DOUBLE_STRUCK, escapeXml(), GREEK_AND_SYMBOLS, LatexParser, MathMlNode, NAMED_FUNCTIONS (+41 more)

### Community 100 - "供應商、模型路由與成本控制"
Cohesion: 0.25
Nodes (7): Prompt Caching 與本機花費儀表板, 供應商、模型路由與成本控制, 供應商原生 Prompt Caching, 按任務模型路由, 支援的模型供應商, 本機花費透明度, 系統級本機加密金鑰儲存

### Community 101 - "技能、代理工具與 MCP 整合"
Cohesion: 0.25
Nodes (7): 1. 內建本機 MCP 伺服器（向外部代理開放 Zotero）, 2. 外部 MCP 客戶端（為 Prism 擴充工具）, 免費免金鑰學術與網路搜尋, 內建 `/` 技能與自訂 `SKILL.md`, 安全的 Zotero 寫入工具（預覽 → 核准 → 執行 + 復原）, 技能、代理工具與 MCP 整合, 雙向 MCP（Model Context Protocol）

### Community 102 - "Reading, Citations & Chat"
Cohesion: 0.29
Nodes (6): Chat Scopes & `@` Mentions, Grounded Click-to-Jump Citations, Multimodal Reader Tools, Reading, Citations & Chat, Streaming Modes: Queued vs. Send Now, Tree Conversations, Compaction & Global Search

### Community 103 - "読解・引用ジャンプ・チャットワークフロー"
Cohesion: 0.29
Nodes (6): クリックで原文へジャンプするインライン引用, ストリーミング送信モード：キュー（既定）vs 今すぐ送信, チャットスコープと `@` メンション, ツリー履歴・自動圧縮・全チャット検索, マルチモーダルリーダー連携, 読解・引用ジャンプ・チャットワークフロー

### Community 104 - "논문 정독, 원문 인용 점프 및 채팅 워크플로"
Cohesion: 0.29
Nodes (6): 논문 정독, 원문 인용 점프 및 채팅 워크플로, 멀티모달 리더 도구, 스트리밍 전송 모드: 대기열(기본) vs 즉시 전송, 원문으로 점프하는 인라인 인용, 채팅 범위 및 `@` 멘션, 트리형 대화 기록, 자동 압축 및 전체 검색

### Community 105 - "论文精读、精准引用与对话工作流"
Cohesion: 0.29
Nodes (6): 可溯源的点击跳转引用, 多模态阅读器工具, 对话作用域与 `@` 提及, 树状对话历史、自动压缩与全局搜索, 流式回复发送模式：排队（默认）vs 立即发送, 论文精读、精准引用与对话工作流

### Community 106 - "論文精讀、精準引用與對話工作流"
Cohesion: 0.29
Nodes (6): 串流回覆傳送模式：排隊（預設）vs 立即傳送, 可溯源的點擊跳轉引用, 多模態閱讀器工具, 對話作用域與 `@` 提及, 樹狀對話歷史、自動壓縮與全域搜尋, 論文精讀、精準引用與對話工作流

### Community 107 - "Multi-Paper Synthesis & Academic Writing"
Cohesion: 0.33
Nodes (5): Academic Writing Copy Formats, Customizable Library `Prism Actions ▸`, Dedicated Research Extraction Matrix, Independent Bilingual Translation (`/translate`), Multi-Paper Synthesis & Academic Writing

### Community 108 - "複数論文統合・抽出マトリクス・学術執筆出力"
Cohesion: 0.33
Nodes (5): カスタマイズ可能な `Prism Actions ▸` 右クリックメニュー, 学術執筆向けコピー形式, 専用の研究抽出マトリクスウィンドウ, 独立したバイリンガル翻訳設定（`/translate`）, 複数論文統合・抽出マトリクス・学術執筆出力

### Community 109 - "다중 논문 종합, 추출 매트릭스 및 학술 집필 내보내기"
Cohesion: 0.33
Nodes (5): 다중 논문 종합, 추출 매트릭스 및 학술 집필 내보내기, 독립된 이중 언어 번역 설정(`/translate`), 맞춤형 라이브러리 우클릭 `Prism Actions ▸`, 전용 연구 추출 매트릭스 창, 학술 집필용 원클릭 복사 형식

### Community 110 - "多论文综述、抽取矩阵与学术写作导出"
Cohesion: 0.33
Nodes (5): 多论文综述、抽取矩阵与学术写作导出, 学术写作一键复制格式, 独立的双语翻译语言（`/translate`）, 独立科研抽取矩阵窗口, 自定义文献库右键 `Prism Actions ▸`

### Community 111 - "多論文綜述、抽取矩陣與學術寫作匯出"
Cohesion: 0.33
Nodes (5): 多論文綜述、抽取矩陣與學術寫作匯出, 學術寫作一鍵複製格式, 獨立的雙語翻譯語言（`/translate`）, 獨立科研抽取矩陣視窗, 自訂文獻庫右鍵 `Prism Actions ▸`

### Community 112 - "Privacy, Sync & Customization"
Cohesion: 0.40
Nodes (4): Chat History Sync Modes, Local-Only Privacy Guardrail (Fail-Closed), Personalization & Localization, Privacy, Sync & Customization

### Community 113 - "プライバシー・同期・カスタマイズ"
Cohesion: 0.40
Nodes (4): チャット履歴の同期モード, パーソナライズと 6 言語ローカライズ, プライバシー・同期・カスタマイズ, ローカル専用プライバシーガードレール（Fail-Closed）

### Community 114 - "개인정보 보호, 동기화 및 맞춤 설정"
Cohesion: 0.40
Nodes (4): 개인정보 보호, 동기화 및 맞춤 설정, 개인화 및 6개 언어 현지화, 로컬 전용 개인정보 가드레일(Fail-Closed), 채팅 기록 동기화 모드

### Community 115 - "隐私保护、同步与个性化设置"
Cohesion: 0.40
Nodes (4): 个性化与 6 语言本地化, 对话历史同步模式, 纯本地隐私护栏（Fail-Closed）, 隐私保护、同步与个性化设置

### Community 116 - "私隱保護、同步與個人化設定"
Cohesion: 0.40
Nodes (4): 個人化與 6 語言在地化, 對話歷史同步模式, 私隱保護、同步與個人化設定, 純本機私隱護欄（Fail-Closed）

## Knowledge Gaps
- **13 isolated node(s):** `RFC-4180`, `RFC-1918`, `Extraction Matrix HTML Shell (extraction.html)`, `Extraction Matrix Mount Root (#prism-extraction-root)`, `Chat History HTML Shell (history.html)` (+8 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 802 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **17 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `vitest` to `SidebarHost`, `Research Extraction Matrix & Exports`, `usageLedgerManager.ts`, `client.ts`, `Web & Academic Discovery Search`, `Runtime Package Dependencies`, `i18nContext.tsx`, `Academic Citation Export & Shortcuts`, `i18n.ts`, `config.ts`, `Sidebar Chat UI & In-Chat Find`, `Provider Catalog & Model Store`, `MarkdownComposer.tsx`, `resolveApiStyle`, `Drag-and-Drop & File Classification`, `redactSecrets`, `annotations.ts`, `Tree-Structured Chat Branching`, `Plugin Startup Hooks & PDF Crop Capture`, `fileUpload.ts`, `computeWorkerClient.ts`, `Task-Based Model Routing & Capabilities`, `paperToolsWorkflow.test.ts`, `TipTap Inline Extras & Entities`, `Local-Only Privacy Guardrail Host`, `Dev Tooling & ESLint Config`, `Prompt Caching & Gemini Explicit Cache`, `formatZoteroError`, `Composer Caret Keyboard Navigation`, `Hybrid Vector & Lexical Semantic Index`, `Sticky Chat Auto-Scroll State Machine`, `libraryMutations.test.ts`, `types.ts`, `ProviderSettings.tsx`, `uiHelpers.ts`, `readerAccess.ts`, `sse.ts`, `turnNavigation.ts`, `typoraCodec.ts`?**
  _High betweenness centrality (0.058) - this node is a cross-community bridge._
- **What connects `RFC-4180`, `RFC-1918`, `Extraction Matrix HTML Shell (extraction.html)` to the rest of the system?**
  _13 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `SidebarHost` be split into smaller, more focused modules?**
  _Cohesion score 0.0520295837633299 - nodes in this community are weakly interconnected._
- **Why does `SidebarHost` connect `SidebarHost` to `Research Extraction Matrix & Exports`, `Plugin Startup Hooks & PDF Crop Capture`, `fileUpload.ts`, `computeWorkerClient.ts`, `types.ts`, `pdfCropCapture.ts`, `Provider Catalog & Model Store`, `MarkdownComposer.tsx`, `Prompt Caching & Gemini Explicit Cache`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Should `Research Extraction Matrix & Exports` be split into smaller, more focused modules?**
  _Cohesion score 0.0537714712471994 - nodes in this community are weakly interconnected._
- **Why does `preact` connect `Icons.tsx` to `turnNavigation.ts`, `Runtime Package Dependencies`, `paperToolsWorkflow.test.ts`, `ExtractionApp.tsx`, `ProviderSettings.tsx`, `SettingsApp.tsx`, `i18n.ts`, `Sidebar Chat UI & In-Chat Find`, `DiagramRenderer.tsx`, `MarkdownComposer.tsx`, `redactSecrets`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Should `usageLedgerManager.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.11014492753623188 - nodes in this community are weakly interconnected._