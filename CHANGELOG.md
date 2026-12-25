# Changelog

All notable changes to **Prism** (`zotero-prism`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.4.1] - 2026-12-25

### Fixed
- **Multi-Agent Local MCP Server Interoperability (Streamable HTTP `2024-11-05` – `2025-11-25`):**
  - Fixed Zotero's internal HTTP server silently dropping connections from Electron/Chromium-based AI clients (Cherry Studio, Cursor, VS Code, Windsurf, Cline, and local MCP Inspector) by opting into `allowRequestsFromUnsafeWebContent = true` while strictly enforcing loopback `Host`, loopback-only `Origin` (blocking remote sites and `Origin: null`), and `Sec-Fetch-Site: cross-site` anti-CSRF checks.
  - Fixed `GET /prism/mcp` SSE probes (`Accept: text/event-stream`) returning `200 application/json` instead of spec-mandated **`405 Method Not Allowed`** (which caused `@modelcontextprotocol/sdk` / `mcp-remote` / Codex `rmcp` errors and reconnect loops), while keeping `200` JSON health discovery for plain `GET` checks.
  - Registered missing `202 Accepted` and `405 Method Not Allowed` status phrases on `Zotero.Server.responseCodes` (preventing `HTTP/1.0 202 undefined` / `405 undefined`), added **`DELETE`** session teardown (`204 No Content`), returned **`202 Accepted`** for all JSON-RPC notifications, added accurate UTF-8 `Content-Length` framing, negotiated MCP protocol versions (`2024-11-05` – `2025-11-25`), issued stateless-tolerant `Mcp-Session-Id` headers, added JSON-RPC 2.0 batch support, and handled optional probe methods (`resources/list`, `resources/templates/list`, `prompts/list`, `logging/setLevel`, `completion/complete`) without `-32601` errors.
  - Added full MCP tool `annotations` & parameter descriptions across all 16 exposed tools, PDF attachment unwrapping in `get_paper_notes`, `query` fallback in `search_library_fulltext`, and fail-closed privacy checks before external metadata lookups.

### Added & Changed
- **8-Tab AI Agent Config Snippets & 1-Click Live Endpoint Self-Test:** Updated the **Claude Desktop** snippet with `--allow-http --transport http-only` for `mcp-remote`, updated **Cursor** to the official `url`-only Streamable HTTP format, added **VS Code / Copilot**, **Windsurf / Antigravity**, and **Cherry Studio / Cline** config tabs, added **`Copy URL`** and **`Test Endpoint`** (live 5-step Streamable HTTP handshake) buttons plus an unclipped monospace snippet viewer in **Settings → MCP & Web**, and synced all 6 UI locales and 5 documentation locales.

## [2.4.0] - 2026-12-23

### Added
- **Instant Reader Selection Popup Auto-Translation & `✦ AI Enhance` (Translation-for-Zotero Style):**
  - Selecting text in Zotero Reader (PDF, EPUB, or Snapshot) now automatically renders a clean, Light/Dark-adaptive **inline translation card** right inside a widened (~360px, viewport-clamped) Zotero selection popup using Prism's **0-AI-token** translation engine stack (`Google`, `Bing`, `MyMemory`, BYOK `DeepL` / `Azure` / `Google Cloud`, or local `LibreTranslate`) with automatic PDF soft-hyphen rejoining, math/code shielding, `Google ↔ Bing` failover, and a 200-entry in-memory LRU cache.
  - Added in-popup **engine & target language pill pickers** (persisted across sessions and independent from chat response language), SVG **`↻` Retry** & **`Copy`** buttons, dynamic bottom scroll fade, and a **1-click `✦ AI Enhance`** pill that streams a strict translation-only result directly inside the popup via your active chatting AI grounded in the paper's title, authors, abstract, and surrounding page text (clicking again toggles smoothly between cached MT and AI-enhanced results).
  - Added **`Quick Translate`** (or optional auto-translate) and 1-click deduplicated **`Save to Comment`** on saved PDF highlights, configurable via two new toggles in **Settings → MCP & Web → Bilingual PDF Reading Companion**, with full fail-closed **Local-Only Privacy Guardrail** enforcement before any cloud request.
- **Persistent Side Question Inline Highlights, Hover/Click History & 3-Mode `Continue ▾` Menu:**
  - Completed **Side Question** and **Explain** threads now auto-save onto their parent assistant `ChatNode.sideQuestions` (synced across devices via Zotero File Sync with conflict-free UUID merging). Closing the drawer keeps the selected excerpt softly **highlighted inline** in the reply with a compact thread-count badge (plus automatic fallback chips for non-text math/table spans)—**hover** to preview the full Q&A history inline, or **click** anytime to reopen the full Side Question drawer, ask follow-ups, or delete the thread.
  - Replaced the single Side Question promotion button with a **3-mode `Continue ▾`** dropdown menu:
    1. **Continue in current chat** (keeps current chat context and appends the side thread),
    2. **New chat (no prior context)** (starts a fresh clean chat with only the selected excerpt attached), and
    3. **New chat (side thread only)** (branches into a new chat containing only the side-question window's chatting history).

### Changed
- **Unified Reader Popup Action Layout & 6-Locale / 5-Locale Sync:** Unified the Reader popup translation card and Prism action bar (`Ask Prism`, `Explain`, `Chat Translate`, `Web AI ▾`) inside a single native-aligned container with improved dark-mode contrast, added full 6-locale UI strings, and updated `README.md`, `HomeShowcase.tsx`, and all 5 Rspress documentation locales.

## [2.3.1] - 2026-12-23

### Added
- **Full Zotero 11 (Firefox 153 ESR) Compatibility:**
  - Updated `strict_max_version` to `"11.*"` in `addon/manifest.json` and update manifests so Prism installs and auto-updates seamlessly on Zotero 7.0–11.*.
  - Added Zotero 11 **`onLibraryViewLoad` / `onLibraryViewUnload`** lifecycle hooks and multi-window / multi-`<library-view>` sidebar mounting (`src/host/zotero11Compat.ts`), giving every Library tab and main window its own isolated Prism sidebar, exact iframe `postMessage` routing, dynamic tab detection (`Zotero_Tabs.selectedIsLibrary` / `isLibraryTab`), and per-window menu, Reader popup, and Item Pane Brief targeting.

### Fixed & Changed
- **Async `Services.logins` Credential Store (Firefox 153):** Migrated `credentialStore` from removed synchronous Login Manager APIs (`findLogins`, `addLogin`, `modifyLogin`, `removeLogin`) to `searchLoginsAsync`, `addLoginAsync`, `modifyLoginAsync`, and `removeLoginAsync` (with startup cache preloading and Zotero 7–10 fallbacks) so API keys, MCP tokens, OAuth secrets, web search keys, GitHub PATs, and translation keys work reliably on Zotero 11.
- **Firefox 153 Script Loader & Boolean Attributes:** Updated `addon/bootstrap.js` to load plugin subscripts via `Services.scriptloader.loadSubScriptWithOptions(..., { allowUnsafeURL: true })` and updated sidebar `[collapsed]` checks/CSS to handle Gecko 153 reflected boolean attributes cleanly.
- **Documentation Sync:** Updated `README.md`, 5-locale guides, and Rspress configuration to reflect Zotero 7–11 support.

## [2.3.0] - 2026-12-12

### Added
- **Programmable Skills 2.0 — Quick Skill Ribbon, Safe Zero-`eval` Templates & Auto-Triggers (Epic 47):**
  - Added a collapsible **Quick Skill Ribbon** directly above the chat composer (`Scrollable single-row` / `Wrapped multi-row` layouts, color-coded chips, drag/arrow `position` ordering in **Settings → Skills**, click to run, `Shift+Click` to attach, right-click / `Alt+Click` / hover edit for the centered inline **Skill Editor** modal with `⌘S` Save & `⌘R` Save & Run).
  - Added portable `SKILL.md` frontmatter (`color`, `position`, `pinnedToRibbon`, `isolated`, `autoTrigger`, `outputMode`, `fallbackContext`, `fallbackAllowClipboard`) and **11 declarative `{{...}}` context variables** with **zero `eval()`** and fail-closed Privacy Guardrails.
  - Added ReDoS-safe keyword and `/regex/i` **`autoTrigger`** rules with 1-click-dismissible pills, plus **31 built-in skills** including `/controlled-tag`, `/related-work-draft`, `/experiment-details`, `/ask-clipboard`, `/journal-venue`, and `/analyze-annotations`.
- **Controlled-Vocabulary Tag Taxonomy (`/controlled-tag`) & Library Tag Hygiene (Epic 48):**
  - Added structured tag facets (`domain/`, `method/`, `dataset/`, `modality/`, `status/`), synonym aliases, `Single-select` / `Multi-select` limits, `Strict Mode`, **1-click Zero-LLM Library Tag Harvesting**, and JSON/YAML/Markdown import/export under **Settings → General → Tag Taxonomy & Hygiene**.
  - Added **`/controlled-tag`** & **`Prism Actions ▸ Controlled Auto-Tag`** (1–50 items, pure-TS validation with Canonical / Mapped / New Candidate pills, evidence rationales, fail-closed Privacy Guardrails, atomic Undo) and the **Tag Hygiene & Synonym Consolidation** scanner (offline variants + optional Fast-LLM/Embedding semantic merge + orphan pruning with atomic Undo).
- **Native OS Clipboard (`@clipboard`), Selected PDF Annotations Bridge & Smart Context Fallback (Epic 49):**
  - Added **`@clipboard`** mention, composer `+` → **`Attach OS Clipboard`**, and **`⌘K` → Attach OS Clipboard** for secret-scrubbed OS clipboard text (`redactSecrets()`) and PNG/JPEG images.
  - Added contextual **`N Selected Annotation(s) · Attach`** pill above the composer and Reader right-click **`Ask Prism about selected annotation(s)`** with color swatches and clickable **`[p. N]`** Zotero Reader jumps.
  - Added deterministic **Smart Context Fallback** (*Note Selection → PDF Selection → Selected PDF Annotations → Last Assistant Reply → optional OS Clipboard*) with explicit provenance pills (`From PDF Selection`, `From Note Selection`, `From Selected Annotations`, `From Last Reply`, `From Clipboard`).
- **Sampling Controls, Isolated Single-Turn Mode, Smart RAG Reference Filtering & Live Diagnostics Report (Epic 50):**
  - Added optional per-profile **`Temperature` (`0.0–2.0`)**, **`Top-P` (`0.0–1.0`)**, and **`Max output tokens`** under **Settings → API Providers → Advanced** (with saved-card summary pills & Settings Backup round-trip), plus a composer **Sliders** tuning popover with per-turn **Response Style** presets (*Default*, *Precise `0.1`*, *Balanced `0.7`*, *Creative `1.0`*) and provider-aware Reasoning Effort safety guards + transparent `unsupported_sampling` auto-retry.
  - Added opt-in **`Single-turn (Ask without history)`** toggle in the composer tuning popover (with a dismissible **`Single-turn`** pill, zero prior-turn history/sandbox bleed, **`Isolated`** turn badge, and preservation across Queue, Edit & Regenerate).
  - Added **`Exclude References section from automatic text RAG`** *(default: on)* in **Settings → General** with structural multilingual References/Bibliography boundary detection (preserving post-References **Appendices** and full explicit access for `read_paper_pages`, `view_paper_pages`, explicit citation queries, and Citation Graph).
  - Added 1-click **`View / Copy Diagnostics Report`** in **`⌘K`** and **Settings → Feedback** exporting a **100% secret-redacted** Markdown snapshot of versions, provider capabilities, routing, file cache hits, Better Notes / Note Editor status, Semantic Index, MCP statuses, and Privacy Guardrail counts.
- **Persistent Provider Files API Cache & Aifadian Support:**
  - Added device-local SHA-256 remote file caching (`<ZoteroProfile>/prism-cache/provider-files.v1.json`) with in-flight deduplication and shared chat/sandbox reuse so identical PDFs and data files are never re-uploaded across multi-hour sessions, window closes, or Zotero restarts.
  - Added **Aifadian (爱发电)** sponsor link and QR code alongside Buy Me a Coffee across `README.md` and all 5 documentation locales.

### Fixed & Changed
- **Broad Selectable Reasoning Effort & Empty-Reply Recovery:** Enabled selectable `reasoningEffort` across DeepSeek (`reasoning_effort` + `thinking`), OpenRouter, Qwen, Grok, Kimi, GLM, MiniMax, Mistral, Doubao, OpenAI, Anthropic, and Gemini with self-healing retry, and added two-tier `ensureVisibleFinalResponse` recovery so reasoning models never exit with a silent empty assistant bubble after tool calls.
- **Accurate Single-Turn Auto-Compact Accounting & Send-Time-Only Trigger:** Switched Auto-Compact and `ContextBar` to single-turn `usage.contextTokens` (eliminating premature ~20k compaction on multi-step tool runs) and moved Auto-Compact strictly into the user-send pre-flight path so it never fires mid-reasoning or while idle.
- **6-Locale UI & 5-Locale Docs Sync:** Updated all 6 UI locales, `README.md`, `HomeShowcase.tsx`, and all 5 Rspress documentation locales (including new Quick Skill Ribbon & Tag Taxonomy screenshots).

## [2.2.1] - 2026-12-07

### Added
- **Full Agent Mode for Ephemeral Side Questions (`SideQuestionDrawer`):**
  - Upgraded **Side Question** (and **Explain** follow-ups in both Chat and Bilingual Read modes) from single-turn Q&A to Prism's full multi-step **Agent Mode** (`runChatWithTools`), while staying cleanly isolated from main chat history until promoted.
  - Enabled the full Zotero read/write toolset (`read_paper_pages`, `view_paper_pages`, library & annotation search, `propose_pdf_annotations`, `create_note`, `edit_note`, `update_metadata`, `manage_tags`, `assign_collections`, `propose_import_paper`, `ask_user_questions`), external MCP servers (including deferred `load_mcp_tools` and on-demand `/server` discovery), provider native server tools (Web Search, Code Execution / Code Interpreter, Image Generation), built-in web/academic search, routed `generate_image`, active `reasoningEffort`, compact Zotero collection paths, fail-closed `<collection_memory>` injection, missing-quote PDF enrichment, and inline `[↗]` web source chips.
  - Upgraded the Side Question Drawer UI with an **`Agent`** pill badge, 1-click **Expand / Compact drawer height** toggle, live **`ThinkingDisclosure`** (reasoning trace, phase status, and tool-call chips), **`CodeExecutionCard`**, inline generated/plot images (with lightbox zoom, Download, Save to Note), downloadable **`ChatFileCard`** outputs, MCP OAuth reconnect cards, interactive **`ApprovalCard`** & **`ClarificationCard`** stacks (with inline pause/resume & Undo), and a quick **`Memory`** (`Save to Project Memory`) button on completed turns.
  - Upgraded **`Continue in Main Chat`** to preserve all promoted agent artifacts (`reasoning`, `reasoningEffort`, `reasoningDurationMs`, `toolActivities`, `proposals`, `clarifications`, `ephemeralImages`, `ephemeralFiles`, `citations`, `usage`) seamlessly into the main chat tree.

### Changed
- **6-Locale UI & 5-Locale Docs Sync:** Added localized `Agent` badge, expand/compact drawer tooltips, and updated descriptions across all 6 UI locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`), `README.md`, `HomeShowcase.tsx`, and all 5 `reading-and-chat.mdx` guides.

## [2.2.0] - 2026-12-07

### Added
- **Living Collection Knowledge Hub — Cross-Chat Project Memory (Epic 44):**
  - Persistent, collection-scoped research memory (`_ai_collection_memory` workspace attachment synced via Zotero File Sync with conflict-free UUID LWW + tombstone merging) organized into four structured sections: **Key Findings**, **Known Contradictions**, **Terminology & Notation Glossary**, and **Active Hypotheses**.
  - Launch from the Context Bar **`Memory · N`** split pill (with a 1-click green pause/resume indicator dot), Sidebar **`Studios ▾` → Collection Knowledge Hub**, Collection right-click (**`Open Collection Knowledge Hub`**), or `⌘K` Command Palette.
  - **Prompt-Cache-Friendly `<collection_memory>` Injection & Inspector:** Injects a byte-deterministic `<collection_memory>` block inside Prism's static cached system prefix so every new chat in the collection automatically inherits prior insights without breaking prompt caching. Includes clickable budget presets (`1500` / `2500` / `3500` chars), live `<collection_memory>` prefix preview, inline edit/pin/delete, clickable **`[p. N]` PDF provenance jumps**, and one-click exports to **Markdown (`.md`)**, **Obsidian YAML Note**, and **Zotero Note**.
  - **Cross-Studio One-Click Capture:** Save verified insights directly into Project Memory from any Assistant message (`Save to Memory`), **Contradiction Radar** (card & per-theme), **Research Gaps** (card & per-theme), **Math Audit**, **Extraction Matrix**, and **Research Canvas**—complete with a multi-item Batch Review queue and automatic duplicate deduplication.
  - **Fail-Closed Privacy Guardrails:** Stamps protected provenance live and strips protected-paper memory entries automatically before any cloud LLM request (retaining them locally for Ollama / LM Studio / vLLM).
- **Prerequisite Reading Path Builder (Epic 42):**
  - Build an ordered **Level 1 (Foundational Concepts) → Level 2 (Core Predecessors) → Level 3 (Bridge & Target)** learning ladder for any dense paper or concept—launchable from Sidebar **`Studios ▾` → Prerequisite Reading Path**, Library right-click (**`Prism Actions ▸ Build Prerequisite Reading Path`**), Citation Graph, X-Ray Lens, or `⌘K`.
  - Resolves foundational references locally and via zero-key open metadata, highlights papers already in your Zotero library, offers **1-click OA PDF Import** via atomic Approval Cards, shows estimated reading times, and exports the full prerequisite DAG directly into **Research Canvas** as a left-to-right timeline with dependency arrows.
- **Guided Paper Skim & Auto-Highlight Roadmap (`/guide-read`, Epic 41):**
  - Generates a persona-tailored (**First-Time Skim**, **Deep Method Audit**, **Peer Review**, **Reproducibility / Implementation**) **Must-Read vs. Skim** section roadmap with clickable `[p. N]` PDF jumps, estimated read-time budget, and **5 color-coded PDF-verified key highlights** applied atomically via Approval Card + Undo.
- **Library Hygiene & Reading Queue (`/upgrade-preprints` & `/reading-queue`, Epic 40):**
  - **Preprint → Published Venue Upgrade Detector (`/upgrade-preprints`):** Zero-LLM batch scanner across 1–50 arXiv, bioRxiv, medRxiv, and SSRN preprints via Crossref, OpenAlex, and Semantic Scholar, surfacing matched journal/conference metadata upgrades and potential library duplicates with atomic `Preview → Approve → Commit` + Undo.
  - **Smart Reading Queue (`/reading-queue`):** Zero-LLM multi-signal ranker prioritizing unread papers by local **Tier 1 Semantic Centroid** relevance, citation velocity, recency, and local PDF page/reading-time estimates.
- **Verified Research Gap & Novelty Finder (`/research-gaps`, Epic 39):**
  - Mines verbatim limitation and future-work passages across 2–30 papers, cross-checks claims against newer papers in your local library and open academic metadata, and classifies each theme (`Verified Open Gap`, `Partially Addressed`, `Already Solved`) with candidate hypotheses, validation checklists, **`Send to Research Canvas`**, and **`Save to Project Memory`**.
- **Visual Paper-to-Paper "Diff" & Delta Reader (`/diff`, Epic 38):**
  - Isolates the exact technical delta between any two papers (from Library 2-item right-click, Citation Graph, `Studios ▾`, or `/diff`) across **Method & Architecture**, **KaTeX Equation Delta**, **Dataset & Metric Overlap**, **Quantitative Gains**, and **Caveats**, with dual synchronized **`[A · p. N]` / `[B · p. M]`** PDF jumps and Markdown / LaTeX exports.
- **Adjustable Auto-Compact Threshold with Live Per-Model Price Hints:**
  - Added a configurable **Auto-Compact Threshold (`10%–95%`, default `82%`)** slider and quick presets in **Settings → General → Guardrails** backed by live per-model dollar/token estimates (covering uncached input, cached prompt-cache pricing, optional Fast/Cheap routed compaction models, `$0` local models, a `< 16k` low-headroom warning, and a 1-click `> 200k` long-context tier cap suggestion).
  - Rendered a subtle vertical threshold tick marker directly on the Context Bar token usage meter with a live hover tooltip showing the exact trigger token threshold.

### Changed
- **Streamlined `Studios ▾` Dropdown Menu:** Removed redundant `/slash` command badges from `Studios ▾` menu items and relocated **Prerequisite Reading Path** and **Collection Knowledge Hub** cleanly into `Studios ▾` so typing `/` in the chat input stays focused exclusively on enabled Skills (`SKILL.md`) and External MCP servers.
- **Code Repo Empty-State UX (`CodeRepoPanel`):** Displays any auto-detected repository card clearly before analysis starts alongside an explicit Analyze trigger and optional override URL field.
- **Complete 6-Locale UI & 5-Locale Docs Sync:** Added full 6-locale UI + Fluent `.ftl` translations, 6 new 5-locale guide pages (`collection-memory`, `reading-path`, `guided-read`, `library-hygiene`, `research-gaps`, `paper-diff`), and 10 real Zotero screenshots across `README.md`, `HomeShowcase.tsx`, and all 5 documentation locales (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).

## [2.1.1] - 2026-12-06

### Added
- **Unified 3-Mode Sidebar Workspace (`Chat` / `Bilingual` / `Code Repo`):**
  - Promoted **Paper ↔ Code Repository Companion (`/code-bridge`)** to its own dedicated **`CodeRepoPanel`** sidebar workspace (matching **`Bilingual`**) with a sticky **`← Chat`** / repository badge / **`Open Remote`** / **`Re-analyze`** toolbar, instant per-paper cached report reuse (`in-memory` → `localStorage` LRU → existing chat store), click deduplication during active runs, and zero normal-chat pollution.
  - Preserved in-flight **Chat streams**, **Bilingual page translations**, and **Code Repo analyses** across mode switches with subtle live status dots on inactive Context Bar pills and **`← Chat`** buttons, and prevented `Escape` inside Bilingual/Code Repo from aborting background Chat streams.
  - Auto-switched cleanly back to **`Chat`** whenever triggering PDF Reader selection/crop actions (**Ask Prism**, **Explain**, **Translate**, **Summarize**, **X-Ray Explain**), opening **History / Annotations / Outline / Search**, clicking **`+ New Chat`**, dropping files/papers onto the sidebar, or clicking **`Ask Follow-Up` / `Toy Repro`** inside Code Repo.
- **Geometry-Aware Academic PDF Paragraph Segmentation (`bilingualLayout.ts`):**
  - Switched Bilingual PDF extraction to Prism's bundled zero-Xray PDF parser (`unpdfCompat` with 3-document mtime LRU cache), resolving Zotero Reader Xray wrapper errors (`getTextContent is not a function`).
  - Added XY-cut 2-column gutter barrier detection, broken-`ToUnicode`-CMap mojibake gibberish filtering (auto-prompting Vision OCR on corrupted font pages), strict `Figure N:` / `Table N:` caption isolation, `Algorithm N:` pseudocode block exclusion, embedded figure/diagram label filtering, bottom footnote detachment, cross-column paragraph stitching, zero-parskip indented paragraph splitting, and smart compound-hyphen preservation (`v4` cache schema).

### Changed
- **Bilingual Read Toolbar & Translation Engine Reliability:**
  - Persisted the user's selected Bilingual toolbar target language (`config.targetLang`) across sessions independently from general Chat response language.
  - Migrated zero-key **Bing Translator (Free)** from the retired `edge.microsoft.com/translate/auth` endpoint to live Bing Web `ttranslatev3` (`www.bing.com` / `cn.bing.com` session & chunking), hardened **Google Translate (Free)** (`clients5` mirror & parser), added 420-character chunking + HTML entity decoding for **MyMemory**, and protected currency pairs & fullwidth CJK formula sentinels.
- **5-Locale Docs & Visual Showcase Sync:** Added real Zotero screenshots for **Page-Synced Bilingual PDF Companion** (`bilingual-read.png`) and **Hybrid Autonomous Deep Research** (`deep-research.png`) across `README.md`, `HomeShowcase.tsx`, and all 5 documentation locales (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).

### Fixed
- **Empty Cancelled Assistant Bubble Cleanup:** Stopping or cancelling a Chat stream (or legacy inline Code Bridge turn) before any output arrives now automatically prunes the empty assistant placeholder bubble and restores `activeLeafId`, eliminating lingering blank `Prism` bubbles.
- **Zero-Flicker Bilingual Panel Remount:** Returning to **`Bilingual`** while the same page is already translating in the background or freshly loaded reuses the active request/snapshot without firing duplicate translation requests.

## [2.1.0] - 2026-12-06

### Added
- **Page-Synced Bilingual PDF Reading Companion (`/bilingual-read`, Epic 37):**
  - Toggle from the Context Bar **`Bilingual`** pill, Sidebar **`Studios ▾` → Bilingual Read**, `⌘K` Command Palette, or typing `/bilingual-read [page|lang]` directly in the composer.
  - **Dedicated Non-AI Machine Translation APIs (Zero AI Token Cost by Default):** Built-in zero-key **Google Translate (Free)** (default, with automatic mirror & **Bing Translator** failover), **Bing Translator (Free)** (Edge v3 native batch arrays with automatic JWT refresh), and **MyMemory (Free)**, plus optional OS-encrypted BYOK **DeepL API** (`:fx` Free & Pro auto-detected), **Azure / Bing Translator API** (with region), **Google Cloud Translation v2**, and **100% offline local/self-hosted LibreTranslate** (`Settings → MCP & Web → Bilingual PDF Reading Companion`).
  - **Academic Layout Cleanup & KaTeX Formula Protection (`FR-37.1`):** Strips running headers/page numbers/arXiv stamps, rejoins hyphenated wraps, splits oversized dense blocks, skips standalone equations, shields inline/display LaTeX (`$...$`, `$$...$$`, `\alpha_t`, `\mathbb{R}^d`), code spans, URLs/DOIs, and `[1, 2]` citations before MT calls, and renders restored formulas crisply via offline **KaTeX** (with clean italic serif styling for plain Unicode PDF equations).
  - **Debounced Scroll Sync, Instant Disk Cache & Interactive Reading (`FR-37.2`):** Tracks Zotero PDF Reader `Page N / M` with 350 ms debounce, immediate `AbortController` cancellation, continuous 1-page lookahead prefetch, `< 10 ms` local disk cache (`prism-cache/translations/`), **Bilingual** & **Clean** view modes, **Auto / Paused** toggle, **Click paragraph → jump & flash-highlight in Zotero Reader**, floating text-selection micro-bar (**`Explain`** via ephemeral Side Question Drawer, **`Ask in Chat`**, **`Copy`**), and 100% offline side-by-side **Markdown (`.md`)** & light/dark **Standalone HTML (`.html`)** exports.
  - **Fail-Closed Privacy Guardrails (`FR-37.3`):** Blocks all cloud translation APIs on protected PDFs (displaying matched protection reasons) and offers 1-click **Local LibreTranslate** or **Local LLM** fallback.
- **Hybrid Zotero + Web Autonomous Deep Research (`/deep-research`, Epic 36):**
  - Launch from Sidebar **`Studios ▾` → Deep Research**, Collection right-click (**`Run Deep Research on Collection in Prism`**), Library right-click (**`Prism Actions ▸ Run Deep Research (/deep-research)`**), `⌘K` Command Palette, or typing `/deep-research [topic]`.
  - **Pre-Flight Scope, Format & Editable Research Plan Modal:** Choose **`Zotero Library Only (100% Private)`** (with optional collection narrowing), **`Selected Collection(s) + Open Academic Web`**, or **`Entire Library + Open Academic Web`**; pick **Technical Literature Survey**, **Method Comparison Report**, or **Grant Background Brief**; and optionally review, edit, reorder (`↑`/`↓`), add, or prune **4–7 planned sub-questions** before execution.
  - **Cooperative Multi-Stage Pipeline & Live Cancellation:** Searches local **Tier 1 + Tier 2 Semantic Index** (with native Zotero fallback), deep-reads top Zotero PDFs page-by-page, cross-checks zero-key academic APIs (**OpenAlex, arXiv, Semantic Scholar, PubMed, Crossref**), runs 1 targeted gap-check pass, persists deterministic checkpoints (`prism-cache/deep-research/`), and synthesizes a long-form report with prompt-cache reuse—plus a non-blocking **`Stop & Keep Partial Ledger`** button preserving collected evidence cleanly on abort.
  - **Interactive Report Card, 1-Click Batch Import & Exports:** Persistent synced card with clickable 4-tile KPI strip, **Report** (clickable green `[N]` Zotero PDF badges + circular link-chain web chips), filterable **Evidence Ledger** (with clickable `Q1–Qn` coverage chips and `p. N` jumps), **Discovered Papers** (deduplicated against your Zotero library with **1-Click Batch Import** via atomic `Preview → Approve → Commit` + Undo Approval Card), **Overleaf LaTeX / Cited `.bib` / Obsidian / Word `.docx` / `.md` / Zotero Note** exports, and **`Send to Research Canvas`** handoff.
  - **Fail-Closed Privacy Guardrails (`FR-36.3`):** Automatically blocks cloud LLMs (offering 1-click local LLM switch) and locks local LLM runs strictly to `Zotero Library Only` with zero outbound web queries whenever any scoped collection or matched paper is protected.
- **Paper ↔ Code Repository Companion (`/code-bridge`, Epic 34):**
  - Automatically discovers official **GitHub, GitLab (including subgroups), Hugging Face (`huggingface.co` / `hf.co`), Codeberg, and Bitbucket** repositories even when absent from Zotero's `URL`/`Extra`/`Abstract`—scanning child notes, linked URL attachments, PDF clickable hyperlinks (`\href{...}{Code}` via PDF.js & raw `/URI` bytes), full PDF text, project pages, Hugging Face Papers / arXiv API, OpenAlex, and verified GitHub Search while surfacing a live **`Code Repo`** pill in the Context Bar.
  - Zero API keys required for public repos (plus optional OS-encrypted GitHub PAT in **Settings → MCP & Web** for 5,000 req/hr or private GitHub repos) with a 24-hour local disk cache (`prism-cache/code-bridge/`).
  - Interactive **Code Bridge Card** with **Equation & Algorithm ↔ Source Line Mappings** (offline `highlight.js` line-numbered snippets + verified `[p. N]` PDF jumps + clickable `#L` remote line links), deterministic + LLM **Paper vs. Code Hyperparameter Audit** (`Discrepancies` · `Undocumented` · `Matches`), offline **Code Explorer**, **Reproducibility Readiness** checklist with open issues, 1-click **`Ask Follow-Up`** / **`Toy Repro (.ipynb)`** handoffs, Markdown export, and fail-closed **Privacy Guardrails** (with offline pasted-code local-LLM audit mode).
- **Inline Circular Web Source Chips & Complete Multi-Version Changelog History:**
  - Upgraded inline web citations across assistant prose and Markdown tables to compact circular link-chain icon chips synchronized with the bottom `Sources` list (including automatic conversion of parenthesized domain citations like `([domain.tld](url))`), and ensured `update.json` embeds every historical release's localized changelog cleanly.

### Changed
- **Focused `/` Slash Picker (Skills & MCPs Only):** Typing `/` in both the chat composer and message edit box now lists only enabled Skills (`SKILL.md`) and External MCP servers, while built-in tools (`/deep-research`, `/code-bridge`, `/graph`, `/benchmark`, `/canvas`, `/pulse`, etc.) remain accessible via `Studios ▾`, `⌘K`, Library/Collection right-click, or direct typing.
- **6-Locale UI & 5-Locale Docs Sync:** Added full 6-locale UI + Fluent `.ftl` translations and synced `README.md`, `HomeShowcase.tsx`, and all 5 documentation locales with new `/bilingual-read`, `/code-bridge` (with screenshot), and `/deep-research` guides.

### Fixed
- **Markdown Table Link-Pipe & URL Deduplication:** Fixed pipe (`|`) characters inside link titles breaking GFM tables, prevented duplicate inline web chips next to long URLs, and fixed two-digit line number wrapping in Gecko inside the Code Bridge Explorer.

## [2.0.2] - 2026-12-06

### Added
- **Cumulative Multi-Version Upgrade Changelogs:**
  - Embedded multi-version localized changelog history (`prism_changelog_history`, up to 15 releases across all 5 locales) into `update.json` and `update-beta.json` alongside the backward-compatible `prism_changelog` field.
  - Upgraded the in-app Update Checker (`updateChecker.ts` + `updateCheckerHost.ts`) to aggregate every intermediate version strictly between your installed version and the latest release (`currentVersion < v <= latestVersion`, descending), with automatic fallback to GitHub Releases list API when an older manifest lacks embedded history.
  - Upgraded `ReleaseChangelogBox` across both the Startup Update Popup and **Settings → General Settings → About & Updates** with a localized version-range header (e.g. **`What's new from v1.8.0 to v2.0.2`** + version count badge) and per-version divider headers (`v2.0.2 · Latest`, `v2.0.1`, `v2.0.0`, …), localized across all 6 UI languages and 5 documentation locales.

### Changed
- **v2.0 Series Highlights (for users upgrading directly from v1.8.0):** Includes the **Spatial Research Canvas Whiteboard (`/canvas`)** with lossless Obsidian `.canvas` sync, **Weekly Field Pulse (`/pulse`)** zero-API-key personalized new-paper radar, **Automatic Anonymous Error Reporting**, streamlined **`Studios ▾`** top bar & Main Page Research Studios dock, and clean 1-line-per-source assistant citation links.

## [2.0.1] - 2026-12-06

### Added
- **Automatic Anonymous Error Reporting:**
  - Automatically detects Prism host errors (`logger.error`), Prism-originated unhandled Zotero main-window exceptions/rejections, compute ChromeWorker faults, and UI window runtime/Preact render errors across all 9 UI surfaces (`sidebar`, `settings`, `history`, `extraction`, `graph`, `slides`, `benchmark`, `field-pulse`, `canvas`) with a graceful recovery Error Boundary.
  - **Strict Local Privacy Scrubbing:** Strips API keys, Bearer/Basic/JWT tokens, emails, OS usernames & local file paths, cloud-drive folders, Zotero profile names, private/custom URLs, IP addresses, UUIDs, Zotero item/collection keys, filenames, paper titles, and quoted free text locally before transmission — sending only scrubbed exception details, actionable `chrome://prism/...` stack frames, and the 6 anonymous environment fields to `james.leming.shen@gmail.com` via Prism's HTTPS Google Apps Script relay.
  - **Smart Deduplication, Noise Filtering & User Control:** Filters out unrelated Zotero/plugin errors, user cancellations (`AbortError`), offline states, and API-key/quota errors; batches bursts over `3 s` with `30 min` per-fingerprint deduplication and session rate caps; adds an **Automatic Error Reporting** toggle, session counter, and collapsible **`Preview captured error log`** viewer inside **Prism Settings → Feedback** (localized across all 6 UI languages and documented across all 5 docs locales).

## [2.0.0] - 2026-12-06

### Added
- **Spatial Research Canvas Whiteboard (`/canvas`, Epic 31):**
  - Launch a smooth **60fps viewport-culled 2D infinite whiteboard** natively inside Zotero via **`Tools → Open Prism Research Canvas`**, Sidebar **`Studios ▾`**, Main Page Research Studios dock, **`/canvas`**, **`⌘K` / `Ctrl+K`**, Collection right-click (**`Open in Prism Research Canvas`**), Library multi-select (**`Prism Actions ▸ Send to Prism Research Canvas`**), or **`Send to Canvas`** inside **Citation Graph**, **Contradiction Radar**, **X-Ray Lens**, and the **Paper Annotations Drawer**.
  - Supports **5 live-linked card types** — **Paper cards** (with expandable cached **Prism Briefs** and 1-click **`Open PDF`**), **Quote / Highlight cards** (with verbatim text, inline commentary, and click-to-jump **`p. N`** flashing highlight), **Figure / Equation Crop cards** (with click-to-zoom lightbox, editable captions, and PDF jump), **Markdown + offline KaTeX Sticky Notes**, and **Group / AI Cluster / Contradiction Frames** (dragging a frame moves enclosed cards together) — linked by live curved Bézier directional semantic arrows (`extends`, `refutes`, `supports`, `uses dataset`, `outperforms`, `inspired by`, or custom labels).
  - Includes a slide-over **Zotero Library Drawer** with emerald **`On board`** deduplication badges, direct drag-and-drop of Zotero papers/collections/highlights/area crops/local images, marquee lasso selection, alignment snap guides, **Grid** & **Chronological Timeline** auto-layouts, **`⌘F` / `Ctrl+F` Quick-Find**, click-and-drag interactive **Minimap**, and 60-step **Undo / Redo** (`⌘Z` / `⇧⌘Z`).
  - **`AI Auto-Cluster`** (using local **Tier 1 Semantic Index** vectors or deterministic offline TF-IDF fallback + fast LLM theme naming) and **`Synthesize Selected Region`** (**`Draft on Canvas`** inline Markdown+KaTeX note or **`Open in Chat`** with pre-attached `@` mentions) — both enforced by Prism's fail-closed **Local-Only Privacy Guardrail** (checking both `itemKey` and `attachmentKey` with 1-click local LLM or offline clustering fallback).
  - **Conflict-free Zotero Workspace Sync & Lossless Obsidian `.canvas`:** Persists boards locally and as synced Zotero Workspace attachments (`prism-research-canvas.v1.json`, tag `_ai_canvas_store`) using deterministic UUID + LWW + tombstone merging, with lossless **Obsidian `.canvas` (JSON Canvas 1.0)** import/export (preserving clickable `zotero://open-pdf/...` & `zotero://select/...` links), plus offline vector **SVG** and structured **Markdown** outline exports.
- **Weekly Field Pulse — Personalized New-Paper Radar (`/pulse`, Epic 29):**
  - Monitor **1–5 watched Zotero collections** with a **zero-API-key** personalized radar scanning **OpenAlex** (including forward-citation tracking **`Cites your library`**), **arXiv**, **Semantic Scholar**, and **PubMed** across `7` / `14` / `30`-day lookback windows.
  - Deep multi-signal personalization engine combining recency- & highlight-weighted local TF-IDF fingerprints, **Tier 1 Semantic Centroids** with **Rocchio online taste learning** (Likes/Imports attract, Dismissals repel), 4 focus presets (`Balanced Mix`, `Citation Watch`, `Precision Match`, `Fresh & Adjacent`) + 4 tunable ranking sliders, **Boost / Muted Topics**, **Followed Authors**, **Preferred Venues**, optional Research Persona & `fast` LLM 1-line takeaways (`0 LLM` by default), live per-source telemetry pills, transparent score breakdowns, reason-weighted **Dismiss** memory, strictly opt-in weekly background checks (off by default), atomic single/batch **Import to Zotero** with OA PDF auto-filing, and strict **Privacy Guardrail** & unpublished-draft exclusion.

### Changed
- **Streamlined Sidebar Top Bar & Main Page Research Studios Dock:** Consolidated standalone studio icons into a calm **`Studios ▾`** popover (with unread Field Pulse indicator) and an interactive **Research Studios** quick-launch dock on the workspace landing screen for a cleaner, clutter-free sidebar layout.
- **6-Locale UI & 5-Locale Documentation Sync:** Added complete localization across all 6 plugin locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`) and Fluent `.ftl` menus, plus new 5-locale **Research Canvas** and **Weekly Field Pulse** guides and screenshots (`research-canvas.png`, `field-pulse.png`) across `README.md`, `HomeShowcase`, and all 5 Rspress documentation locales.

### Fixed
- **Assistant Source Link Rendering:** Formatted web-search and grounding `Sources:` output links so each source occupies its own clean, scannable line instead of wrapping inline into a dense paragraph.

## [1.8.0] - 2026-12-05

### Added
- **Live SOTA & Pareto Benchmark Explorer (`/benchmark`, Epic 26):**
  - Launch a standalone interactive quantitative benchmark studio directly from Zotero's **`Tools → Open Prism Benchmark Explorer`**, sidebar toolbar, **`/benchmark`**, **`⌘K` / `Ctrl+K`**, Library/Collection right-click (**`Prism Actions ▸ Build SOTA Benchmark Explorer`**), or **1-click zero-LLM `Plot Benchmark Frontier`** directly from any **Research Extraction Matrix**.
  - Supports **1–40 Zotero papers** with cancellable batched extraction, local dataset caching, and **0-LLM instant conversion** from any saved Extraction Matrix preserving `[p. N]` citations and verbatim quotes.
  - Renders three offline interactive SVG chart modes: **SOTA Timeline** (monotonic step frontier + SOTA Gain KPI), **2D Pareto Trade-Off Scatter** (exact non-dominated frontier across all 4 optimization quadrants with Log X/Y scales and error bars), and **Grouped Method Comparison** (Bar & Box-and-Whisker).
  - Automatically harmonizes mixed units (`%` vs. `0..1`, `7B`/`700M`/`125K`, `µs`/`ms`/`s`, `MFLOPs`–`PFLOPs`, `MB`–`TB`), flags comparability caveats (`mixed_splits`, `unit_ambiguity`, `low_confidence`), lets you **click any point to jump straight to the exact source PDF table page** or edit/exclude points inline, enforces fail-closed **Privacy Guardrails**, and exports 100% offline to **SVG**, **2× PNG**, **CSV**, **Python Matplotlib (`.py`)**, **LaTeX PGFPlots (`.tex`)**, or atomic **`Save to Zotero`** (with Undo).
- **Math & Table Audit (`/audit-numbers`) + One-Click Toy Reproduction Lab (`/toy-repro` `.ipynb`, Epic 27):**
  - **Math & Table Audit (`/audit-numbers`):** Audits reported table column/row averages, relative vs. absolute percentage gain claims, dataset split sums (`train + val + test == N`), proportion/rate arithmetic, and F1 harmonic mean (`2PR / (P + R)`) through provider **Code Execution** (when permitted) plus Prism's always-on **offline deterministic arithmetic verifier**.
  - Renders a live 5-stage animated progress card and an interactive **Quantitative Audit Card** featuring a clickable **3-column KPI scoreboard** (`Discrepancies` / `Warnings` / `Verified`), **Compact passed / Expand all details** toggle, adaptive **`Reported → Computed`** comparison rows, verified PDF anchor telemetry with clickable **`[p. N]`** PDF jumps, collapsible verification Python script & sandbox stdout, native **Regenerate** branching, `.md`/`.py` exports, and 1-click **`Toy Repro Lab (.ipynb)`** handoff.
  - **One-Click Toy Reproduction Lab (`/toy-repro` `.ipynb`):** Synthesizes a strictly valid `nbformat: 4` (`nbformat_minor: 5`) self-contained **Jupyter Notebook (`.ipynb`)** implementing the paper's core equation, loss function, or algorithm on fixed-seed `numpy` + `matplotlib` synthetic data (`Eq. (X)` / `[p. N]` KaTeX notes), automatically test-running & auto-repairing in Code Execution when permitted, embedding verified stdout and PNG sanity-check plots (`display_data`) directly inside the `.ipynb` and inline in chat, with cell-by-cell interactive preview (`All Cells` / `Code Only` + Jupyter `In [N]` / `Out [N]`), `.ipynb`/`.py` export, atomic **`Save to Zotero`** (with Undo), X-Ray Lens 1-click handoff, and fail-closed **Privacy Guardrail** enforcement (explicitly disabling cloud Code Execution on protected papers with 1-click local LLM offline generation).
- **Built-In `/` Tool Command Picker Parity:**
  - Exposed all 6 built-in tool commands (`/graph`, `/contradictions`, `/ocr`, `/benchmark`, `/audit-numbers`, `/toy-repro`) directly inside the composer's `/` slash picker with dedicated icons, alongside expanded 17 built-in Library `Prism Actions ▸`.

### Fixed
- **Response Language Prompt Interpolation:** Fixed `ResolvedResponseLanguage` object interpolation in Math Audit, Toy Repro, and X-Ray Lens system prompts so localized response-language instructions always emit clean language names.
- **Duplicate Toy Lab Sandbox Plots & Audit Comparison Layout:** Deduplicated identical PNG bytes emitted by Code Interpreter runs, kept `Reported` / `Computed` labels non-wrapping with adaptive inline/stacked layout for long analytical expressions, and moved Epic 27 styles into modular `src/ui/mathAuditLab.css`.

### Changed
- **6-Locale UI & 5-Locale Documentation Sync:** Added full localization across all 6 plugin locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`), added new 5-locale **Benchmark Explorer** and **Math Audit & Toy Lab** guides with real screenshots (`benchmark-explorer.png`, `math-audit-card.png`, `toy-repro-lab.png`), and updated `README.md`, `HomeShowcase`, `Skills & MCP`, `X-Ray`, and `Synthesis & Writing` docs.

## [1.7.0] - 2026-12-05

### Added
- **Standalone Paper-to-Slides & Journal Club Studio (Epic 25):**
  - Launch a dedicated 16:9 presentation studio directly from Zotero's **`Tools → Open Prism Slides Studio`**, sidebar Presentation button, **`⌘K` / `Ctrl+K`**, Library right-click (**`Prism Actions ▸ Create Presentation Slides`**), **Contradiction & Consensus Radar**, or **Research Extraction Matrix** for **1–5 Zotero papers**.
  - **2-Pane Studio Home Hub:** In-studio Zotero Library Paper Search/Picker, 3 Talk Format Presets (**5-Min Group Meeting**, **15-Min Conference Talk**, **Journal Club Critical Review**), 4 **Audience Tones** (`Technical Experts`, `Broad Academic`, `Executive / Pitch`, `Critical Referee`), 3 **Visual Density** profiles (`Visual & Minimal`, `Balanced Editorial`, `Detailed Technical`), **6 editorial themes + 8 custom brand/university accent swatches**, live-fetched Model & Reasoning Effort selector, optional **Plan-First Storyboard** approval, and a searchable **Local Saved Slide Decks** library with duplicate/delete.
  - **12 Academic Layouts & Native Vector Data Charts:** Added `title`, `section`, `bullets`, `split-figure`, `figure-full`, `two-column`, `metrics`, `timeline`, **`chart`** (offline pure-SVG `bar`, grouped `bar`, `horizontal-bar`, and `line` charts with live Chart Editor), `table`, `equation`, and `summary`.
  - **True `960×540` (`1px = 1pt`) WYSIWYG Editor, Outline Rail, Grid Sorter & Keynote Presenter View:** Pixel-identical proportional canvas scaling across Filmstrip, Grid Sorter, Editor, Next-Slide preview, and Fullscreen Presenter; deterministic **Visual Balance & Overflow** telemetry (`Balanced` / `Dense` / `Overflow Risk` / `Sparse`) + **PPTEval** Content/Design/Coherence scorecard; Floating Stage Contextual Quick-Bar (`Polish Slide`, Duplicate, Add, Delete); Left Rail **`Slides` | `Outline`** toggle & Light-Table **Grid Sorter** with drag-and-drop; direct-on-canvas inline editing; live topbar Model/Effort & Theme/Accent switchers; global Undo/Redo (`⌘Z` / `⌘⇧Z`); and Keynote-style **Presenter View** with rehearsal timer, split Next-Slide + Speaker Notes (`N`), and Quick Grid Jumper (`G`).
  - **Deep Multi-Pass Agent & Autonomous Tool-Using Deck Studio Agent:** Builds a verified **Evidence Ledger** during Pass 1, inspects cropped PDF figures with Vision, runs geometry-aware editorial self-critique in Pass 3, and provides a multi-turn embedded **Deck Studio Agent** capable of autonomously invoking local PDF tools (`inspect_pdf_pages` up to p. 80, `detect_figures_on_page`, `render_page_for_vision`) with live Tool Activity pills, contextual 1-click quick chips, and per-turn **Undo**.
  - **Multi-Signal Offline PDF Figure Detection & 100% Offline Exporters:** Automatically reuses saved Zotero area crops and detects `Figure N` / `Table N` regions offline (operator list + column geometry + ink segmentation); exports 100% locally to **PowerPoint (`.pptx`)** with **native editable Office Math (OMML)** equations & native vector charts, **LaTeX Beamer (`.zip` / `.tex`)**, **Marp (`.md`)**, **Timed Presenter Talk Script (`.md`)**, and atomic **`Save to Zotero`** Approval Card with Undo.
- **Interactive Equation & Figure X-Ray Lens (`/xray`, Epic 24):**
  - Crop any equation or figure in Zotero PDF Reader (**`X-Ray Explain`**, **`Explain with Prism`**, **`Translate with Prism`**) or invoke `/xray` to explore interactive KaTeX symbol cards, numbered figure callout pins, plain-language intuition, and clickable `[p. N]` PDF jumps.
- **In-Chat Selection Popover & Ephemeral Side Question Drawer:**
  - Highlight any text or KaTeX equation inside assistant replies to **Quote**, trigger a high-level intuitive **Explain**, or ask ephemeral follow-ups in a **Side Question** drawer without cluttering your main chat thread.
- **Power-User Ergonomics, Batch Paper Triage & MCP Enhancements:**
  - Added Quick Command Palette (**`⌘K` / `Ctrl+K`**), up to 4 starred Favorite Model pills, Chat Outline with pinned findings, **Batch Paper Triage** (1–20 imports in one unified Approval Card), **`/highlights-outline`** with clickable `zotero://` links, MCP Quick Templates & automatic MCP tool selection, and **Send to Web AI** (ChatGPT / Claude / Gemini handoff).

### Fixed
- **PowerPoint Math Rendering (Native OMML):** Replaced raw LaTeX text fallback in exported `.pptx` files with pure-TypeScript **Office Math Markup Language (OMML)** conversion for both display and inline equations across PowerPoint, Keynote, and LibreOffice.
- **Long-Reasoning Streaming & Mid-Stream Connection Drops:** Improved SSE stream-drop recovery (`TypeError: Error in input stream`), keepalive handling, and non-blocking "Waiting for model…" timeout guards so long multi-tool or high-effort reasoning turns stay reliable.

### Changed
- **6-Locale UI & 5-Locale Documentation Refresh:** Localized all new Slides Studio, X-Ray Lens, Selection Popover, Command Palette, and Triage strings across all 6 plugin locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`), added updated screenshots (`slides-studio-workspace.png`, `slides-studio-figure-detect.png`, `slides-studio-agent-trace.png`, `xray-lens.png`, `selection-explain-drawer.png`), and synced `README.md`, `HomeShowcase`, and all 5 Rspress documentation editions.

## [1.6.2] - 2026-12-04

### Added
- **Bidirectional Citation Graph Engine (`Cytoscape.js` + `Dagre` + `d3-force`):**
  - Rebuilt the interactive Citation & Related-Work Graph canvas on offline-bundled **`cytoscape`**, **`@dagrejs/dagre`**, and **`d3-force`** (pure Canvas2D for Zotero/Gecko reliability, zero external CDNs, Zotero Light & Dark theme reactive).
  - Added **`Citation Flow`** *(new default Dagre layout)* placing **References (Cites)** on the left, **Seed** diamond(s) in the center, and **Cited By** papers on the right with pan/zoom-synced zone headers, alongside upgraded `d3-force` **`Force Cluster`** (with directional polarity + collision avoidance) and **`Timeline (Year)`** layouts.
  - Added **OpenCitations Index v2** (`/references` & `/citations`, batch-enriched via OpenAlex DOIs) and per-direction multi-source backfill across **OpenAlex**, **Crossref**, **OpenCitations**, and **Semantic Scholar** (plus complementary DOI/arXiv OpenAlex record resolution) so both **"what the paper cites" (`References`)** and **"what papers cite this paper" (`Cited By`)** are reliably displayed.
  - Added color-coded always-visible directional arrows (**Blue** = `Cites / References`, **Amber** = `Cited By`, **Dashed Violet** = `Related / Co-Cited`), ego-network hover/click highlighting, live per-direction filter counts (`References (N)`, `Cited By (M)`, `Related (K)`), and dedicated split Inspector lists (**`References — Cites (N)`**, **`Cited By — Citations (M)`**, **`Related / Co-Cited (K)`**).
- **Project Support Links & QR Code:**
  - Embedded Buy Me a Coffee (`buymeacoffee.com/lemingshen`) link and QR code across `README.md` and all 5 Prism documentation locales (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).

### Fixed
- **Citation Graph Direction Starvation & Edge Deduplication:**
  - Replaced pure citation-count pruning with **direction-balanced pruning** so heavily cited classic references no longer crowd out newer citing papers (`Cited By`), deduplicated parallel `cites`/`cited_by` edges for the same `(source, target)` pair, and bumped graph cache keys to `v2:` so stale caches refresh automatically.

### Changed
- **6-Locale UI & 5-Locale Documentation Sync:**
  - Localized all 15 new Citation Flow, direction legend, tooltip, and split Inspector strings across all 6 plugin locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`) and updated `README.md`, `HomeShowcase`, and all 5 Rspress documentation locales.

## [1.6.1] - 2026-12-03

### Added
- **External MCP OAuth 2.1 Browser Sign-In & Account Binding:**
  - Added native **OAuth 2.1 + PKCE (`S256`)** browser authorization for remote Streamable HTTP / SSE External MCP servers (**Settings → MCP & Web → External MCP Servers**), supporting one-click browser sign-in for services such as Notion, Linear, Figma, TickTick, and custom OAuth MCP gateways.
  - Implements **RFC 9728** Protected Resource Metadata discovery (`401` `WWW-Authenticate` + `.well-known`), **RFC 8414** / OpenID Connect Authorization Server Metadata discovery, **RFC 7591** Dynamic Client Registration, **RFC 8707** Resource Indicators, and a built-in Zotero loopback callback endpoint (`http://127.0.0.1:<port>/prism/mcp/oauth/callback`) with single-use cryptographic `state` verification and an offline Light/Dark callback confirmation page.
  - Added collapsible **Advanced OAuth Options** inside the External MCP modal with a copyable loopback **Callback / Redirect URI**, optional pre-registered **Client ID**, OS-encrypted **Client Secret**, **Scopes**, and manual **Authorization URL** / **Token URL** overrides, plus automatic `client_secret_basic` ↔ `client_secret_post` fallback for confidential OAuth providers (e.g., TickTick).
  - Stores all OAuth access tokens, refresh tokens, and client secrets strictly OS-encrypted in Zotero Login Manager (`Services.logins`, never synced or exported in Secret-Free Settings Backups), silently refreshes expiring tokens before MCP calls with automatic 1-shot `HTTP 401` retry, surfaces inline **`Sign in with Browser`** / **`Cancel Sign-In`** / **`Sign out`** controls on server cards, and immediately runs tool discovery upon authorization.

### Changed
- **6-Locale UI & 5-Locale Documentation Sync:**
  - Localized all new MCP OAuth 2.1 UI strings across all 6 plugin locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`), added Settings Search OAuth keywords, and updated `README.md`, `HomeShowcase`, and all 5 Rspress documentation locales (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).

## [1.6.0] - 2026-12-02

### Added
- **Interactive Citation & Related-Work Graph Window:**
  - Launch a dedicated interactive Citation Graph window from the sidebar toolbar, `/graph`, Library right-click (**Prism Actions ▸ Open Citation Graph**), or Collection right-click (**Open Citation Graph in Prism**) seeded with 1–10 papers or a Zotero collection.
  - Supports **Refs & Citations** and **Related / Co-Cite** (bibliographic coupling & co-citation via OpenAlex + Semantic Scholar with 7-day local TTL caching) alongside a 100% offline **Local Library Only** mode that automatically activates whenever fail-closed **Privacy Guardrails** detect protected items.
  - Includes smooth **Force Cluster** and **Timeline (Year)** layouts, zoom/pan/fit controls, Shift+click & marquee lasso multi-selection, live filters (In Library / Missing, link direction, publication year range, minimum citations, instant search), an interactive Inspector panel with cached **Prism Brief**, and one-click handoffs (**Open in Reader**, **Chat in Prism**, **Recenter**, **Extraction Matrix**, **Compare in Prism**, and atomic **Import to Zotero** with OA PDF & Undo).
- **Cross-Paper Contradiction & Consensus Radar:**
  - Triggerable via `/contradictions`, Library multi-selection (**Prism Actions ▸ Find Consensus & Contradictions**), Collection right-click (**Find Consensus & Contradictions in Prism**), or **Detect Contradictions** inside the Research Extraction Matrix across 2–30 papers or an entire collection.
  - Synthesizes empirical findings into collapsible **Direct Contradiction**, **Conditional Divergence**, and **Consensus** cards with strict verbatim grounding verification against real PDF pages (or abstract fallback), automatically dropping ungrounded claims and surfacing a grounding audit badge.
  - Displays side-by-side paper positions with clickable page-jump citation chips, stance filter tabs, open research questions, one-click **Draft Related Work** / **Draft Discussion** manuscript paragraphs with inline clickable `[N]` citations and **LaTeX** / **Obsidian** / **BibTeX** / **Markdown** copy, full `.md` / `.docx` / Zotero Note export, cross-device chat sync persistence, and fail-closed Privacy Guardrail protection.

### Changed
- **Non-Blocking Anti-Freeze Performance Architecture:**
  - Optimized opening papers, rapid paper switching, long chat history loading, global search indexing, and multiple concurrent agent streams with generation-guarded async context switching, yielded cooperative loops, coalesced streaming delta updates, memoized message rendering, and non-blocking store/cache loading so Zotero stays smooth and responsive.

### Fixed
- **Automatic Mid-Stream Connection Drop Recovery (`TypeError: Error in input stream`):**
  - Classified Gecko/network mid-stream transport resets cleanly as retryable network errors, added automatic abort-aware retry (up to 2 attempts with truncated reasoning reset and warm prompt-cache reuse) when no visible answer prose has been emitted yet, and surfaced a one-click **Retry** button when partial text is already displayed.
- **Zotero Context Menu Localization (`Prism Actions`):**
  - Updated all 6 `addon/locale/*/prism.ftl` files to define proper Fluent `.label` attributes for XUL `<menu>` / `<menuitem>` elements (and added missing `prism-menu-run-vision-ocr`), and synchronized `applyLocalizedMenuElem` so right-click menus render cleanly without blank rows on macOS, Windows, and Linux.

## [1.5.0] - 2026-11-30

### Added
- **Persistent "Prism Brief" Card in Zotero's Item Info Pane:**
  - Registered a native, collapsible **Prism Brief** section directly inside Zotero's right-hand Item Info Pane (with dedicated light/dark sidenav icons) summarizing **Problem**, **Method**, **Key Results**, and **Limitations** plus a one-line collapsed preview.
  - Powered by your **Fast / Cheap** routed model in your **Preferred Response Language**, with inline **Ask Follow-Up in Prism**, **Regenerate**, and **Copy** actions.
  - Synced automatically across devices via lightweight hidden Zotero child notes (`_ai_prism_brief`, zero attachment quota, works in personal & Group Libraries) mirrored to local cache (`prism-cache/briefs/`), with device-independent `sourceHash` stale-PDF detection, fail-closed **Privacy Guardrail** local fallbacks, resilient JSON/LaTeX/Markdown response parsing, and two General Settings toggles (**Show Prism Brief in Item Info Pane**, on by default; **Auto-generate briefs when viewing unread papers**, off by default).
- **Automatic Vision OCR & Selectable Embedded Unicode PDF Text Layer:**
  - Automatically inspects active PDF text layers in `< 5 ms` across all Unicode scripts to detect image-only scans or garbled font/math encodings (`\uFFFD`, PUA glyphs, `(cid:N)` streams, fragmented tokens) and surfaces an inline **Vision OCR** banner (also triggerable via `/ocr` in the composer or Library right-click **Prism Actions ▸ Run Vision OCR on Paper**).
  - Supports **All pages**, **Flagged pages**, or **Custom range** selection, cost previews (`Free (Local)` for Ollama / LM Studio), fail-closed Privacy Guardrail enforcement, and page-by-page resumable local caching (`prism-cache/ocr/`) with Pause/Resume and **Export OCR to Zotero Note**.
  - Automatically aligns transcribed lines to page ink coordinates and embeds an invisible, selectable, copyable Unicode text layer (`pdf-lib` GlyphLess CIDFontType2 + ToUnicode CMap) directly into the PDF across 14+ scripts (Latin/European, Simplified & Traditional Chinese, horizontal & vertical Japanese, Korean with spaces, Cyrillic, Greek, Vietnamese, Devanagari, Thai, RTL Arabic & Hebrew BiDi, and Unicode math), updates Zotero Fulltext search & File Sync, reloads the open Zotero Reader in place, and re-indexes Semantic Index Tier 2—plus manual **Embed / Re-embed Selectable Text into PDF** in the Context Bar `OCR` menu.
- **Native Sandbox File Mounting & `Save to Zotero` File Cards:**
  - Automatically uploads and mounts user-uploaded and previously generated data files (up to 10 files, `<= 15 MB` each, SHA-256 cached for 45 min) directly into **OpenAI** (`container.file_ids` / `/mnt/data/`) and **Claude** (`container_upload` / `$INPUT_DIR`) Code Execution sandboxes so Python/Bash can analyze raw CSV, Excel, Parquet, and ZIP files without pasting text.
  - Added one-click **`Save to Zotero`** on generated chat File Cards routed through the atomic **`Preview → Approve → Commit` (+ Undo)** Approval Card pipeline to attach files to the active Zotero item (or create a standalone item in Workspace mode) with **`Open in Zotero`** after commit.

### Changed
- **Refined Chat File Card Layout & Complete 5-Language Documentation:**
  - Polished the File Card layout for cleaner metadata alignment and action clarity across Light and Dark themes.
  - Updated `README.md`, the 5-language homepage showcase, and all 35 localized documentation pages (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`) covering Prism Briefs, Automatic Vision OCR, Native Code Execution & sandbox mounting, gallery preview navigation, and flexible model curation.

### Fixed
- **Gecko `unpdf` Sandbox Compatibility:** Shimmed missing Gecko `loadSubScript` globals (`AbortSignal`, `AbortController`, `DOMMatrix`, `Path2D`, `ImageData`, bound `structuredClone`/`createImageBitmap`, Zotero 7 `URL.parse`) with XHTML `CanvasFactory` and `NoopFilterFactory` so offline PDF rendering and Vision OCR run reliably across Zotero 7–10 without fake-worker failures.

## [1.4.0] - 2026-11-29

### Added
- **Native Code Execution & Full Chat File Support:**
  - Enabled reliable invocation and full-modality result capture for built-in provider Code Execution / Code Interpreter tools across OpenAI Responses (`code_interpreter` with `code_interpreter_call.outputs`), Anthropic Claude (`code_execution_20250825` + Files API metadata/content download), and Google Gemini (`codeExecution` with multi-image and file `inlineData` support).
  - Added inline **Code Execution** cards in assistant messages displaying collapsible source code, `stdout` / `stderr` console blocks, language pills, exit codes, and one-click copy buttons.
  - Added interactive **File Cards** in both assistant and user chat bubbles for generated and uploaded files (`.csv`, `.py`, `.json`, `.pdf`, `.xlsx`, `.docx`, `.pptx`, `.zip`, `.parquet`, etc.) with color-coded extension badges, byte sizes, model attribution, inline text/code Preview & Copy, and Zotero native Save FilePicker dialogs.
  - Expanded user file uploads and drag-and-drop to support common research & office binary files (up to 15 MB) alongside images, PDFs, and text/code documents.
- **Visual Preview Window `<` / `>` Gallery Navigation:**
  - Added left/right edge `<` / `>` arrows, a toolbar `current / total` counter, and keyboard shortcuts (`←`, `→`, `Home`, `End`) to browse sequentially across all images, charts, Mermaid/Graphviz diagrams, and SVGs in the active conversation.

### Changed
- **Flexible Provider Model Management:**
  - Upgraded **Settings → API Providers** so users can freely add and remove (`×`) fetched or custom models per provider (with one-click reset to defaults), cleanly persisted across settings backups and respected in both the sidebar model selector and Model Routing.

### Fixed
- **Lossless Chat Object & File Persistence and Multi-Device Sync:**
  - Persisted full original bytes for all user-uploaded files (including text/CSV files over 32 KB and binary uploads) and agent-generated files as synced Zotero `_ai_chat_media` attachments with preserved real file extensions, race-free mid-stream local buffering, and complete orphan cleanup on deletion in both Attachment and Note storage modes.
  - Preserved `usage.reasoningTokens`, `errorCode` / `errorAction` recovery metadata, `pdf_crop_ref` parts, and `codeExecution` tool activities across persistence, cross-device merges, Markdown/Note exports, and Global Chat Search indexing.
- **Multilingual Documentation Navigation URLs:**
  - Fixed doubled locale prefixes (`/zh-CN/zh-CN/...`, `/zh-HK/zh-HK/...`, `/ja-JP/ja-JP/...`, `/ko-KR/ko-KR/...`) in Rspress `_nav.json` links across all 4 non-English documentation editions.

## [1.3.0] - 2026-11-28

### Added
- **New-User Optical Welcome Animation & Interactive 7-Step Plugin Tour:**
  - Added an offline animated optical-prism welcome overlay (`WelcomeTourOverlay`) that launches automatically for first-time users (when no AI provider is configured yet and the tour has not been completed), showcasing Prism's core research capabilities with staggered entrance animations and full `prefers-reduced-motion` support.
  - Added a 7-step live SVG `<mask>` spotlight interactive tour guiding users across the sidebar header, active paper context bar, smart composer (`@` mentions & `/` skills), model/effort selector, research tools (Extraction Matrix, Reading Notes), History & Export toolbar, and Settings, with keyboard navigation (`←`/`→`/`Esc`), Light & Dark themes, all 6 UI locales, and on-demand replay buttons in both the sidebar welcome card and **General Settings → About & Updates**.
- **Multilingual In-App Update Changelogs:**
  - When a new version of Prism is detected, both the **Startup Update Reminder** popup window and **General Settings → About & Updates** now display a structured, color-coded **What's New** changelog (`Added`, `Fixed`, `Changed`) automatically localized to the user's active UI language (`en-US`/`en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`) with graceful fallback and cached offline viewing.
  - Updated `scripts/build.mjs` and `.github/workflows/release.yml` to embed 5-language release notes from `changelogs/localized.json` directly into `update.json` and `update-beta.json` alongside a fail-silent GitHub Release API fallback.

### Fixed
- **Windows ↔ macOS Zotero File Sync for Chat History:**
  - Fixed a real-world Zotero File Sync bug where `Zotero.Sync.Storage.Local.updateSyncStates` was called with 3 arguments instead of Zotero's 2-argument `(items, syncState)` signature, causing a silent `TypeError` that left `prism-chat-history.json` marked `IN_SYNC` in SQLite and prevented Windows uploads from syncing to macOS.
  - Fixed on-demand attachment downloads to invoke `Zotero.Sync.Runner.downloadFile(attachment)` when Zotero is in *"Download files as needed"* mode (`to_download` / `force_download`), wrote directly to the exact registered attachment path with an mtime bump, and added automatic self-healing for stale `IN_SYNC` attachments on store load.
  - Isolated mid-stream assistant drafts as device-local (`localOnly: true`) and flushed synced storage immediately (`immediate: true`) upon stream completion, cancellation, or error so another device never receives a half-streamed empty message.

## [1.2.10] - 2026-11-28

### Fixed
- **Multi-Device Chat History Sync & Conflict Resolution:**
  - Added per-session deletion tombstones (`deletedSessions`) and explicit rename timestamps (`titleUpdatedAt`) to Prism's conversation tree engine so deleting or renaming sessions on one device propagates cleanly across devices without resurrecting deleted sessions or losing titles to concurrent message edits.
  - Added deterministic merging of approval proposals and clarifications (preserving settled states over stale pending snapshots), pre-write merge guards on local saves so concurrent remote sync arrivals are never overwritten, and clean synced-cache adoption (no false conflict banner on clean reads).
  - Hardened duplicate offline recovery across Attachment mode (`prism-chat-history.json`), Note mode (revision-tagged `data-prism-rev` multi-part chains), standalone `[Prism AI Research Workspace]` items, and Attachment ↔ Note storage-mode switches.
  - Upgraded the `Zotero.Notifier` observer and global chat search index to live-reload open sidebar panels and History windows when remote synced chat updates, media downloads, or deletions arrive (while suppressing self-written echoes and respecting active streams).
- **Synced Media Attachments & Complete Deletion Cleanup:**
  - Staged synced chat JSON and `_ai_chat_media` child attachments (pasted images, PDF figure crops, external PDFs, AI-generated images/audio) with exact basenames, forced Zotero File Sync / WebDAV upload dirty flags (`attachmentSyncState = "to_upload"`, `updateSyncStates`, `updateSynced(false)`), and added on-demand download support (`downloadFile`) for Zotero's *"Download files as needed"* mode plus self-healing media recovery.
  - Guaranteed complete removal of orphaned Zotero `_ai_chat_media` child attachments, legacy storage media directories, and device-local `prism-cache/media/` files (across all extensions including `.pdf` and `.txt`) whenever a single session or full chat history is deleted locally or via remote sync.

### Changed
- **Documentation Media & Visual Showcase:**
  - Embedded 25 product screenshots and 2× web-optimized walkthrough videos (with clean, borderless looping playback and hidden native control bars) across all 5 documentation locales (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).

## [1.2.9] - 2026-11-28

### Fixed
- **Inline Plots, Charts & Code Execution Image Outputs:**
  - Added explicit inline multimodal visual guidance (`chart` JSON, `mermaid`, `dot`, `svg`, and `$OUTPUT_DIR` / container-file rules) to Prism's static system prompt so every model (Claude, OpenAI, Gemini, DeepSeek, OpenRouter, Ollama) renders quantitative plots directly inline instead of referencing inaccessible sandbox files like `table4_bar.png`.
  - Added automatic image artifact retrieval for server-side Code Execution / Code Interpreter containers: Anthropic Claude `bash_code_execution_tool_result` (`file_id` via `GET /v1/files/{file_id}/content` with `anthropic-beta: files-api-2025-04-14`) and OpenAI Responses `container_file_citation` + `/containers/{container_id}/files` fallback, with magic-byte MIME sniffing so generated PNG/JPEG/WebP/GIF/SVG plots display directly in chat (while safely skipping non-image artifacts).
  - Upgraded Prism's offline SVG grouped bar/line/area/scatter chart renderer with rounded Y-axis ticks, multi-line wrapped category labels (preventing shared-prefix truncation), bar value labels, centered auto-wrapping legends, and ECharts / Chart.js scale-title & chart-type alias parsing.

## [1.2.8] - 2026-11-28

### Fixed
- **Centered Citation Jump Scrolling (PDF, EPUB & Web Snapshots):**
  - Fixed Gecko cross-compartment `scrollIntoView` options failing and silently falling back to top-edge alignment (`scrollIntoView(true)`) when clicking inline citation badges.
  - Clicking any citation badge now computes the vertical midpoint across all highlighted lines, smoothly scrolls the PDF viewer container (`#viewerContainer`) to center the passage on screen (with a post-navigation settle guard against Zotero's async scroll and optional horizontal centering when zoomed in), and properly clones scroll options in EPUB/Web Snapshot readers.

## [1.2.7] - 2026-11-28

### Changed
- **Larger Pop-Up Settings Window:**
  - Increased the default **Prism Settings** pop-up window dimensions from `840×680` to `960×760` and expanded `.prism-settings-pane` max-width (`760px`) for cleaner breathing room across the left navigation rail and main settings cards.

## [1.2.6] - 2026-11-28

### Added
- **Automatic Startup Update Check & Reminder Popup Window:**
  - Prism now automatically checks for new official releases ~3.5 seconds after Zotero starts (`autoCheckUpdates` enabled by default; completely non-blocking and fail-silent offline, running once per Zotero session).
  - When a newer version is discovered, Prism opens a dedicated, native-themed **Prism Update Available** popup window supporting Light & Dark themes, UI font scaling, and all 6 UI locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`), with 1-click SHA-512 verified **Install**, **View Release Notes**, **Skip This Version**, **Remind Me Later**, and an inline toggle for automatic startup update checks.

## [1.2.5] - 2026-11-28

### Fixed
- **Settings Left-Rail Documentation Link Styling:**
  - Fixed the **Documentation** link in Prism Settings to use `.prism-prefs-nav-btn` and `.prism-prefs-nav-left` / `.prism-prefs-nav-icon` alignment so it matches all other Settings navigation items seamlessly in both Light and Dark themes (instead of rendering with native Gecko default button styling), plus refined hover micro-animation and compact horizontal-bar divider support.

## [1.2.4] - 2026-11-28

### Added
- **Online Documentation Links Across Prism (Locale-Aware):**
  - Added an always-visible **Documentation ↗** link to the Prism Settings left navigation rail and a **Documentation** button in **General Settings → About & Updates** across all 6 locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).
  - Automatically opens the matching language edition of Prism's new 5-language documentation site (`https://lemingshen.github.io/Prism/`), and updated Zotero Add-ons Manager `homepage_url` to point directly to the docs.

## [1.2.3] - 2026-11-28

### Changed
- **Settings Navigation Polish:**
  - Renamed the **General & Persona** tab to **General Settings** across all 6 locales (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`) and moved it to the top of the Settings navigation rail (defaulting to **General Settings** when opening Settings).

## [1.2.2] - 2026-11-28

### Added
- **One-Click In-App Plugin Updates:**
  - Clicking **Check for Updates** in **Settings → General → About & Updates** now surfaces a direct **Install vX.Y.Z** button alongside Zotero Add-ons Manager fallback.
  - Downloads, verifies (`SHA-512` against `update.json`), and installs the updated `.xpi` natively inside Zotero via Gecko's `AddonManager` (`addon.findUpdates` with strict HTTPS + SHA-512 `getInstallForURL` fallback), complete with live download progress bar and an active-stream safety warning before hot-reloading Prism.

## [1.2.1] - 2026-11-28

### Fixed
- **Icon & Button Alignment Polish:**
  - Refined `RefreshIcon` with exact concentric circular-arc and arrowhead geometry for crisp rendering at small sizes and smooth, wobble-free rotation while checking for updates.
  - Added consistent `inline-flex` alignment, `6px` icon-to-label spacing, and spinning progress feedback on **Settings → General → Check for Updates** as well as icon buttons across Settings (`Add custom action`, `Clear history`).

## [1.2.0] - 2026-11-28

### Added
- **Dedicated Research Extraction Matrix Window:**
  - Upgraded the Research Extraction Matrix from an inline drawer into a full standalone Zotero window (`extraction.html`) with library-wide paper picker, saved matrix history, side-by-side comparison, click-to-jump page citations, and CSV / Excel (`.xlsx`) / Markdown / Word (`.docx`) / Zotero Note exports.
- **Queued (Default) & Send Now Streaming Modes:**
  - Submit follow-up messages while a response is still streaming using **Queue** mode (default, with an interactive Queue Tray supporting reorder, edit, send-now, pause/resume, and cancel) or **Send now** mode (cleanly interrupts the current stream and dispatches immediately), configurable from both the composer split button and Settings → General.
- **Customizable Library Right-Click `Prism Actions ▸` Submenu:**
  - Added a Beaver-inspired **Prism Actions ▸** submenu on Zotero Library item right-clicks with 9 localized built-in workflows (*Summarize*, *How does this fit into my library?*, *Find similar papers*, *Auto-tag*, *Sort into collections*, *Fix metadata*, *Write a literature review*, *Create a research table*, and *Compare selected papers*) plus full Add / Edit / Remove / Reorder / Enable / Reset management in Settings → General.

### Changed
- **Authentic Academic Copy Formats (LaTeX / Overleaf, Obsidian / Pandoc, BibTeX & Plain Text):**
  - **LaTeX / Overleaf** now converts full Markdown structure and inline formatting into Overleaf-compilable LaTeX (`\section`–`\subparagraph`, `\textbf`, `\emph`, `\sout`, `\texttt`, nested `\begin{itemize}`/`\begin{enumerate}`, aligned `\begin{tabular}`, `\begin{quote}`, `\begin{verbatim}`, `\href`/`\url`, preserved math with `$$...$$` → `\[...\]`, prose special-character escaping, and `\cite[p.~N]{key}`).
  - **Obsidian / Pandoc** now reliably converts all Prism inline citation formats (`[1]`, `[14]`, `[1, 2]`, `[1][2]`, `[p. 4]`, `[Page 4]`, `[Fig. 2, p. 8]`, `[Author 2025, p. 4]`, `(p. 4)`) into `[@citekey, p. N]`, normalizes MathJax delimiters (`\(...\)` → `$...$`, `\[...\]` → `$$...$$`), converts `<details>` into Obsidian foldable callouts (`> [!note]- ...`), and resolves Zotero items across all personal & group libraries (including attachment-key citations).
  - **Copy plain text** cleanly strips Markdown tables (to tab-separated rows), callouts, and formatting without corrupting `snake_case` identifiers.

### Fixed
- **Prompts, Skills & Starter Reliability:**
  - Fixed broken `/critique` and `/synthesize` references in default starter prompts across all 6 locales (updated to `/peer-review` and `/lit-review`), and wired starter-card clicks to pass linked skills explicitly.
  - Prevented multi-paper Library Actions (2–7 selected papers) from polluting context with unrelated library papers or evicting explicitly selected papers.
  - Prevented one-click Library Actions and slash workflows from false-triggering `ask_user_questions` clarification cues; fixed `/translate` target language precedence over general response language (including via `load_skill`) and stopped bibliography `[1]` numbers in translations from being hijacked into PDF jump chips.
  - Hardened extraction JSON parsing (`validPages` enforcement, safe `\n`/`\t` escape preservation during LaTeX repair, CJK custom column matching, and partial-recovery retries), citation string `pageNumber` & `[1, 2]` fallback parsing, compaction state preservation (Zotero keys, multi-paper context, Approval Card outcomes), localized Reader popup explain prompts, and auto-routing (preventing Mermaid/SVG requests from triggering raster image generation or downgrading MCP turns to fast models).
- **Agent Workflow, Approval, MCP & Local-Only Privacy Hardening:**
  - Closed Local-Only Privacy Guardrail gaps across library evidence scans, `@snapshot`/`@tag`/group-library mentions, all 6 built-in Zotero write tools (including external Crossref lookup in `update_metadata`), and remote HTTP MCP calls; added loopback `Origin` CSRF validation on the inbound MCP server.
  - Eliminated concurrent double-commit/double-undo races in `LibraryMutationManager` and `AnnotationManager`, fixed live-stream UI disconnection on history actions (`broadcastUpdatedStoreToSlots`), synced mid-stream Undo into active streams, cleaned up pending approval/clarification waiters on turn exit, and hardened cold-start & active-stream Library Action launches.
  - Hardened tool JSON Schema sanitization (`$defs`/`$ref`, nullable `type` arrays, tuple `items`, missing array `items`, orphan `required`), MCP qualified tool name deduplication, HTTP MCP session expiry recovery, `tools/list` pagination, stdio cleanup timeouts, Gemini 3.x multimodal `functionResponse.parts` serialization, and `runChatWithTools` retry/synthesis fallbacks.

## [1.1.0] - 2026-11-27

### Added
- **Provider-Native Prompt Caching (Epic 10):**
  - Automatic Anthropic `cache_control` ephemeral breakpoints for system instructions, tools, attached PDFs, and rolling conversation prefixes (with Settings toggle).
  - OpenAI deterministic prefix layout + opaque secret-free `prompt_cache_key` routing.
  - Google Gemini implicit cache hit telemetry (`cachedContentTokenCount`) and opt-in explicit `cachedContents` lifecycle management for large PDFs.
  - Cache-read/cache-write token telemetry and cache-adjusted USD cost estimation on every turn.
- **Research Persona, Response Language & Bilingual Reading (Epic 11):**
  - Persistent global and per-collection Research Persona system instructions with quick enable/disable indicator.
  - Configurable preferred response language (`Auto`, English, Simplified/Traditional Chinese, Japanese, German, French, Spanish, or custom) plus independent `/translate` target language configuration.
  - Reader text-selection **Translate with Prism** action and built-in `/translate` academic translation skill.
- **Multi-Paper Workflows, Academic Citation Export & Reader Parity (Epic 12):**
  - Right-click multi-select Zotero Library actions: **Compare Selected Papers in Prism** and **Extract Comparison Table in Prism**.
  - One-click **Copy for LaTeX / Overleaf** (`\cite{...}`), **Copy for Obsidian / Pandoc** (`[@...]`), and **Copy Cited BibTeX** with automatic Better BibTeX citekey detection and deterministic fallback.
  - Full Zotero **EPUB** and **HTML Web Snapshot** reader parity (auto-detection, text extraction, selection context menus, and citation jumps).
  - Device-local **Search All Chats** drawer indexing all paper-bound and workspace conversations across branches.
- **Full 6-Locale Localization, Onboarding, Secret-Free Backups & Keyboard Ergonomics (Epic 13):**
  - Complete end-to-end UI, Settings, Zotero menu, Reader popup, Preferences pane, and Fluent `.ftl` support for **English (US)**, **English (UK)**, **Simplified Chinese (CN)**, **Traditional Chinese (HK)**, **Japanese (JP)**, and **Korean (South Korea)** with offline crisp SVG flags and instant live switching.
  - 3-step guided first-run onboarding card, secret-free JSON settings export/import with preview & conflict-safe merge, `↑` prompt recall, `Esc` quick abort, and customizable starter prompts.
- **Free Multi-Engine Web & Academic Search:**
  - Built-in zero-key search fallback across DuckDuckGo, Wikipedia, OpenAlex, arXiv, Crossref, Semantic Scholar, and PubMed whenever the active LLM lacks native search or a BYOK search key is not configured.
- **Spend Transparency & Local-Only Privacy Guardrails (Epic 14):**
  - Device-local Usage & Estimated Spend Dashboard (**Today / Last 7 Days / This Month** totals, prompt-cache savings, per-model breakdown, one-click reset, and dismissible Monthly Soft Spend Alert) that never stores prompt or paper text.
  - Fail-closed Tag- & Collection-Based **Local-Only Privacy Guardrail** blocking cloud chat, compaction, built-in tools, extraction matrices, and Tier 1 / Tier 2 semantic embeddings for protected items (including nested subcollections), with one-click **Switch to Local Provider & Retry**.
- **Automated Distribution & In-App Update Indicator (Epic 15):**
  - GitHub Actions CI (`.github/workflows/ci.yml`) and automated Release + Zotero Auto-Update manifest publishing (`.github/workflows/release.yml`).
  - Opt-in, fail-silent **Check for Updates** indicator in Settings (at most once per 24 hours) with quick access to Zotero's Add-ons Manager.
  - Added public repository `README.md`, `CHANGELOG.md`, and `LICENSE`.
- **Proactive Agent, Split Read/Write Permissions & Chat Navigation:**
  - Granular **Read** vs. **Write** tool approval controls for built-in Zotero tools and external MCP servers, with automatic continuation right after user approval or clarification.
  - Hierarchical Zotero collection tree recognition and nested path-safe collection management.
  - Gemini-style right-side **Chat History Turn Navigator** minimap & hover outline for jumping cleanly between conversation turns.
  - Real-time sticky auto-scroll during live generation with instant upward-scroll yield and a floating **Scroll to latest** button.

### Changed
- **API-Accurate Model Context Windows:** Live `/models` metadata extraction and up-to-date defaults (including 1M context windows for DeepSeek Flash/V4-class models).
- **Cross-Model Multimodal Context Continuity:** Full multimodal conversation history (text, images, tool outputs, and attachments) is preserved consistently when switching models or providers mid-thread.
- **Smooth Composer Typing & Lower Latency:** Eliminated per-keystroke full-tree re-renders and Markdown re-serialization in both the main composer and inline message editor, memoized `MarkdownRenderer`, and parallelized agent tool initialization for faster first response.

## [1.0.0] - 2026-11-24

### Added
- Initial release of **Prism**, a local-first, zero-account, BYOK multimodal AI research assistant plugin for Zotero 7–10.
- Multi-provider BYOK engine supporting **OpenAI**, **Claude**, **Google Gemini**, and **Others** (custom OpenAI/Claude-style endpoints, DeepSeek, OpenRouter, Ollama, LM Studio, local vLLM) with OS-encrypted local-only API key storage via `Services.logins`.
- Native Zotero right-panel integration (Reader + Library) with full light/dark theme parity, TipTap rich Markdown/LaTeX composer, offline KaTeX/highlight.js/Mermaid rendering, drag-and-drop annotations/PDF crops/files, and `@` mentions.
- Paper-bound tree-structured chat storage synced natively via Zotero Attachments (WebDAV / Zotero Storage) or Child Notes with branch switching, editing, regeneration, and context compaction.
- Grounded click-to-jump PDF citations, **Preview → Approve → Commit (with atomic Undo)** Zotero mutations (PDF annotations, metadata updates, tags, collections, notes, paper import), local Tier 1/Tier 2 hybrid semantic search index, inbound & external MCP ecosystem, reusable `SKILL.md` research skills, and structured Research Extraction Matrix export (CSV / XLSX / Markdown / DOCX).
