# Changelog

All notable changes to **Prism** (`zotero-prism`) will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
