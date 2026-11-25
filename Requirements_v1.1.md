# Prism v1.1+ — Additional Requirements & Enhancement Backlog

> **Baseline:** Builds on **Prism `v1.0.0`** ([Requirements.md](./Requirements.md), Epics 1–9).
> **Core Invariants Preserved:** Local-first, zero-account, BYOK-only architecture; native Zotero 7–10 right-panel UI & theme parity; 100% offline / zero-CDN rendering inside `chrome://` frames; OS-encrypted local-only credentials (`Services.logins`); paper-bound tree chat storage synced via native Zotero Sync / WebDAV; and strict **Preview → Approve → Commit (with Undo)** safety on all library mutations.

---

## 1. Strategic Goals for v1.1+

1. **Slash Recurring API Cost & Latency:** Make long multi-turn reading sessions over 20–80 page PDFs 70–90% cheaper and noticeably faster via provider-native prompt caching.
2. **Deepen Daily Academic Reading & Writing Workflows:** Bridge Zotero's Library, Reader (PDF/EPUB/Web Snapshots), LaTeX/Overleaf, and Obsidian with one-click multi-paper comparisons, citekey-aware copy/export, bilingual reading aids, and global chat search.
3. **Polish Onboarding, Localization & Ergonomics:** Support both English and Simplified Chinese (`en-US` / `zh-CN`), smooth first-run setup, portable non-secret settings backups, and keyboard-first shortcuts.
4. **Strengthen Cost & Privacy Control:** Give BYOK researchers clear spend visibility and ironclad local-only routing rules for confidential/unpublished manuscripts.
5. **Automate Shipping & Updates:** Establish one-command CI/CD release automation so Zotero automatically notifies and updates users to every new version.

---

## 2. Proposed Delivery Roadmap (Vertical Slices)

| Release / Sprint | Theme | Epics Included | User-Visible Outcome |
| --- | --- | --- | --- |
| **Sprint 5 (`v1.1.0`)** | Cost, Personalization & Auto-Release | E10 (Prompt Caching), E11 (Persona, Language & Translation), E15 (CI/CD Release, Docs & Update Indicator) | Dramatic token cost savings on long PDF chats, persistent researcher persona + response language + right-click Translate Selection, automated GitHub Release + Zotero auto-update pipeline, and complete `README.md` / `CHANGELOG.md` / `LICENSE`. |
| **Sprint 6 (`v1.2.0`)** | Academic Power Workflows | E12 (Multi-Select Compare, BibTeX/LaTeX/Obsidian Copy, EPUB/Snapshot Parity, Global Chat Search) | Right-click multiple library papers to compare or extract tables in one click, copy answers directly into Overleaf (`\cite{...}`) or Obsidian (`[@...]`), read EPUBs and web snapshots with full sidebar context, and search across all past paper chats. |
| **Sprint 7 (`v1.3.0`)** | Localization, Ergonomics & Guardrails | E13 (Full `en-US` + `zh-CN` i18n, Onboarding, Settings Backup, Keyboard Polish), E14 (Spend Dashboard & Local-Only Privacy Rules) | Seamless English/Chinese UI, 3-step first-run setup, portable JSON settings export/import, `↑`/`Esc` composer ergonomics, monthly spend summaries, and tag-based local-only privacy protection for unpublished drafts. |

---

## 3. Detailed Functional Requirements Backlog

### Epic 10: Provider-Native Prompt Caching & Latency Optimization

_Goal: Eliminate redundant input-token billing and reduce time-to-first-token during multi-turn Q&A over large PDFs, multi-paper contexts, and long tool loops._

- **FR-10.1 Anthropic Prompt Caching (`cache_control`)** `[Sprint 5]`
  - Automatically attach Anthropic ephemeral cache breakpoints (`cache_control: { type: "ephemeral" }`) to stable request prefixes on `claude` API-style profiles:
    1. System prompt + active skill instructions + tool declarations.
    2. Attached raw PDF document blocks (`file_id` / base64 PDF) and large static paper context blocks.
    3. Rolling conversation history prefix (last assistant/user turn prior to the newest user turn) so multi-step tool loops and follow-up turns reuse cached tokens.
  - Provide a Settings toggle (**Enable Prompt Caching**, default `ON`) so users on incompatible third-party Claude-style proxies can disable cache headers/markers if needed.
- **FR-10.2 OpenAI Deterministic Prefix Caching** `[Sprint 5]`
  - Structure OpenAI Responses API requests so static instructions, tool schemas, and attached paper/PDF inputs form an invariant prefix across turns (never injecting per-turn volatile timestamps or randomly ordered tool schemas before static context).
  - Pass a stable session-scoped `prompt_cache_key` (derived from `paperItemKey + sessionId`, containing no secrets or PII) when supported by official OpenAI endpoints to improve cache routing hit rates.
- **FR-10.3 Google Gemini Context Caching** `[Sprint 5]`
  - Parse and display implicit cache hits (`usageMetadata.cachedContentTokenCount`) returned automatically by Gemini 2.5/3.x/4.x models.
  - For large attached PDFs exceeding a configurable threshold (e.g., ≥ 32K estimated tokens) in multi-turn sessions on official Google endpoints, optionally create a short-lived explicit `cachedContents` resource (TTL e.g. 30 minutes, refreshed on activity and cleaned up on session switch/shutdown), gracefully falling back to standard requests if quota or model tier rejects explicit caching.
- **FR-10.4 Cache-Hit Telemetry & Adjusted Cost Readout** `[Sprint 5]`
  - Extend `TokenUsage` to track `cacheReadTokens` and `cacheWriteTokens` across Anthropic (`cache_read_input_tokens`, `cache_creation_input_tokens`), OpenAI (`input_tokens_details.cached_tokens`), and Google (`cachedContentTokenCount`).
  - Adjust `estimateUsageCostUsd()` to apply provider-accurate cache-read discounts and cache-write multipliers rather than over-reporting full input token prices.
  - Show a subtle cached-token indicator in the turn metadata readout when cache hits occur (e.g., `18.4k tok (14.2k cached) · $0.012`).

---

### Epic 11: Research Persona, Bilingual Reading & Translation Aids

_Goal: Adapt Prism to each researcher's domain, language preference, and cross-lingual reading workflow without re-typing instructions in every session._

- **FR-11.1 Persistent Research Persona & Custom System Instructions** `[Sprint 5]`
  - Add a **Research Persona / Custom Instructions** section in Prism Settings allowing users to write free-form persistent guidance injected cleanly into the system prompt (e.g., research discipline, preferred level of mathematical rigor, formatting preferences, tone).
  - Support optional **Per-Collection Instructions** (stored in local preferences keyed by collection key) so different research topics or projects can tailor terminology and focus automatically when reading papers inside that collection.
  - Display a subtle indicator in the Settings summary (and tooltip in chat) when custom instructions are active, with a quick one-click enable/disable toggle.
- **FR-11.2 Preferred Response Language Control** `[Sprint 5]`
  - Add a **Response Language** selector in Settings (`Auto — match my prompt`, `English`, `简体中文`, `繁體中文`, `日本語`, `Deutsch`, `Français`, `Español`, or custom language string).
  - When set to a specific language, instruct the model to write explanations in that language while keeping exact paper quotes, mathematical notation, and canonical technical terms accurate.
- **FR-11.3 Academic Selection Translation (`Translate Selection` & `/translate`)** `[Sprint 5]`
  - Add a **Translate with Prism** item to the Zotero PDF Reader text-selection context menu (alongside *Ask Prism* / *Explain*).
  - Add a built-in `/translate` skill optimized for academic prose: translates selected passages or abstracts into the user's configured target language while preserving LaTeX equations, variable names, citations, and domain terminology (with optional side-by-side or glossary mode for key technical terms).

---

### Epic 12: Multi-Paper Library Workflows, Academic Citation Export & Reader Parity

_Goal: Connect Prism tightly to how researchers synthesize literature across multiple papers, read non-PDF formats in Zotero, and write papers in LaTeX or Obsidian._

- **FR-12.1 Multi-Select Library Actions ("Compare in Prism")** `[Sprint 6]`
  - Register Zotero Library item-list context menu actions when 2 or more regular items are selected (`Zotero.MenuManager`):
    - **Compare Selected Papers in Prism:** Opens Prism in the Library right panel, starts (or focuses) a workspace session, and pre-attaches all selected papers as `@` context pills (capped cleanly with a clear count notice if > 15 items) with an optional quick prompt trigger.
    - **Extract Comparison Table for Selected Papers:** Opens the Research Extraction Drawer pre-populated with the selected items as the extraction source.
- **FR-12.2 LaTeX / BibTeX / Obsidian-Ready Citation Copy & Export** `[Sprint 6]`
  - Extend the assistant message `...` overflow menu and session export menu with academic writing copy modes:
    - **Copy for LaTeX / Overleaf:** Converts inline `[1]` / `[Author 2025, p. 4]` citation chips into `\cite{citekey}` (or `\cite[p.~4]{citekey}` when a page number is present), preserving LaTeX math `$ ... $` / `$$ ... $$` cleanly.
    - **Copy for Obsidian / Pandoc:** Converts inline citations into `[@citekey, p. 4]` or `[[citekey]]` Markdown format.
    - **Copy Cited BibTeX:** Generates clean BibTeX entries for all Zotero items referenced in the reply or conversation branch.
  - **Citekey Resolution:** Automatically detect and read Better BibTeX citekeys (`citationKey` field / `Extra` line `Citation Key: ...` / BBT API if installed), falling back deterministically to `firstAuthorLastName + year + firstTitleWord` (e.g., `diao2021heterofl`) when Better BibTeX is not installed.
- **FR-12.3 EPUB & Web Snapshot Reader Parity** `[Sprint 6]`
  - Extend `contextDetector.ts`, `readerAccess.ts`, `pdfTextIndex.ts` (generalized to reader text access), and citation jump handlers so Zotero 7–10's native **EPUB** and **HTML Web Snapshot** reader tabs support:
    - Automatic document detection, text extraction, and section/CFI location awareness.
    - Text-selection context menus and drag-and-drop into the Prism composer.
    - Click-to-jump citation navigation to the referenced passage/section where exposed by Zotero's reader APIs.
- **FR-12.4 Global Search Across All Chat Histories** `[Sprint 6]`
  - Add a **Search All Chats** drawer/modal (accessible from the History dropdown and via shortcut) that indexes and searches message text, session titles, paper titles, and branch snapshots across all paper-bound and workspace chat stores.
  - Display matching snippets grouped by paper/session with timestamps, and clicking a result opens that paper in Zotero (or switches to the Workspace store), loads the exact session, and switches to the branch containing the matched message.
  - Maintain a lightweight device-local search index in the Zotero profile directory updated incrementally on chat save/delete (never synced via WebDAV, rebuildable on demand).

---

### Epic 13: Localization (i18n), Onboarding & Keyboard Ergonomics

_Goal: Make Prism immediately approachable to global researchers on first launch and fast for daily keyboard-driven workflows._

- **FR-13.1 Full UI Localization (`en-US` & `zh-CN`)** `[Sprint 7]`
  - Add `addon/locale/zh-CN/prism.ftl` alongside `addon/locale/en-US/prism.ftl` for Zotero-native menu items, sidenav tooltips, and window titles.
  - Introduce a lightweight, zero-dependency typed i18n module (`src/core/i18n.ts`) with complete `en-US` and `zh-CN` dictionaries covering the Sidebar UI, Settings window, Approval Cards, Mention/Slash pickers, Extraction Drawer, Annotation Search Drawer, and error/notice banners.
  - Default to following Zotero's active UI locale (`Zotero.locale`), with a manual **Interface Language** override (`Auto` / `English` / `简体中文`) in Appearance & Sync settings that updates instantly without restarting Zotero.
- **FR-13.2 Guided First-Run Onboarding Card** `[Sprint 7]`
  - When a user opens Prism with zero configured providers (`providers.length === 0`), display a clean, compact 3-step onboarding card inside the sidebar instead of a generic empty screen:
    1. Pick one of the four model families (**OpenAI**, **Claude**, **Google Gemini**, or **Others / Local Ollama**).
    2. Open Settings to paste an API key (with clear privacy reassurance: keys stay encrypted locally in Zotero Login Manager and never sync).
    3. Click **Test Connection** and start chatting about the active paper.
- **FR-13.3 Secret-Free Settings Backup & Restore** `[Sprint 7]`
  - Add **Export Settings (JSON)** and **Import Settings (JSON)** controls in Settings → Appearance & Sync.
  - Export includes: provider profile metadata (names, categories, models, base URLs, capability overrides — **strictly excluding API keys and MCP auth tokens**), task routing, custom skills, MCP server non-secret configs, research persona, response/UI language, font sizes, and preferences.
  - Import previews what will be merged/overwritten (with conflict-safe ID handling) and reminds the user to re-enter local API keys on the new device.
- **FR-13.4 Keyboard-First Composer & Customizable Starter Chips** `[Sprint 7]`
  - **Prompt Recall (`↑`):** Pressing `ArrowUp` when the composer is empty recalls the user's previous sent prompt in the current session for quick tweaking and re-sending.
  - **Quick Abort (`Esc`):** Pressing `Escape` while streaming (when no popover/modal is open) aborts the in-flight response cleanly.
  - **Customizable Empty-State Starter Prompts:** Allow users to reorder, edit, or pin favorite built-in/custom `/` skills as the quick-start suggestion chips displayed on a new chat screen.

---

### Epic 14: Spend Transparency & Local-Only Privacy Guardrails

_Goal: Give BYOK researchers clear visibility into API usage and enforceable privacy boundaries for sensitive or unpublished work._

- **FR-14.1 Local Usage & Estimated Spend Dashboard** `[Sprint 7]`
  - Record lightweight per-turn usage ledger entries locally in the Zotero profile directory (`timestamp`, `providerId`, `providerName`, `model`, `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `estimatedCostUsd` — **never storing prompt or paper text**).
  - Display a clean **Usage & Spend** card in Settings showing **Today / Last 7 Days / This Month** totals broken down by provider/model, cache savings, and a one-click **Reset Local Usage Stats** action.
  - Support an optional **Monthly Soft Spend Alert** (e.g., \$20/month): displays a dismissible warning banner in the sidebar when estimated monthly spend crosses the user-set threshold (non-blocking by default).
- **FR-14.2 Tag- & Collection-Based Local-Only Privacy Guardrail** `[Sprint 7]`
  - Add an optional **Local-Only Privacy Rule** in Settings where users specify protected Zotero tags (e.g., `confidential`, `unpublished`, `private`) and/or protected collections.
  - Before sending any chat request, attachment (`@` mention), or extraction batch that touches a protected item:
    - Check whether the target provider endpoint satisfies `isLocalEndpointUrl(profile.baseUrl)` (Ollama, LM Studio, local vLLM).
    - If the active provider is a remote cloud API, **block transmission before any network call is made** and display an actionable inline banner offering either to switch immediately to a configured local provider or to cancel.
  - Enforce the same check on background Tier 1 / Tier 2 semantic embedding generation so protected items are never embedded via cloud embedding APIs.

---

### Epic 15: Automated Distribution, Auto-Update & Repository Documentation

_Goal: Make releasing new versions repeatable in one command and ensure end users receive seamless automatic updates inside Zotero._

- **FR-15.1 Continuous Integration Workflow (`.github/workflows/ci.yml`)** `[Sprint 5]`
  - Trigger on every push to `main` and every pull request.
  - Run `npm ci && npm run check` (`tsc --noEmit`, `eslint src tests`, `vitest run`, and production `.xpi` build) on Node.js LTS, uploading the built `.xpi` as a CI artifact for pre-release smoke testing.
- **FR-15.2 Automated Release & Zotero Auto-Update Workflow (`.github/workflows/release.yml`)** `[Sprint 5]`
  - Trigger on pushing semantic version tags (`v*`, e.g., `v1.1.0` or `v1.1.0-beta.1`) or manual `workflow_dispatch`.
  - Verify tag matches `package.json` version, run full `npm run check`, and verify `.scaffold/build/zotero-prism-<version>.xpi` and `.scaffold/build/update.json` (or `update-beta.json` for pre-releases).
  - Automatically create/update the versioned GitHub Release (`v<version>`) with the `.xpi` asset and release notes.
  - Automatically create/update the floating `release` GitHub Release with the refreshed `update.json` (containing SHA-512 hash + download link) so Zotero's built-in Add-ons Manager auto-updates all installed users cleanly.
- **FR-15.3 Optional In-App Update Indicator & Public Repo Essentials** `[Sprint 5]`
  - Add an optional, fail-silent **Check for Updates** button in Settings (plus an opt-in lightweight check against the official `update.json` URL at most once per 24 hours) showing a non-intrusive badge when a newer version is available, with one-click instructions/link to update via Zotero's Add-ons Manager.
  - Add repository root essentials before public release:
    - `README.md`: feature overview, Zotero 7–10 compatibility, installation steps (`.xpi`), BYOK setup & privacy architecture, screenshots, and development commands.
    - `CHANGELOG.md`: Keep-a-Changelog format starting from `1.0.0`.
    - `LICENSE`: MIT license text matching `package.json`.

---

## 4. Non-Functional & Compatibility Requirements (v1.1+)

- **NFR-5 Strict Backward Compatibility (`v1.0.0` Upgrade Safety):**
  - Existing `prism-chat-history.json` (`schemaVersion: 1`) files, Zotero preferences, and `Services.logins` entries from `v1.0.0` must load cleanly with zero breaking schema migrations. Any new fields (`cacheReadTokens`, `cacheWriteTokens`, etc.) must be optional with safe defaults.
- **NFR-6 Zero-Secret Leakage Guarantee:**
  - Settings exports (`FR-13.3`), usage ledgers (`FR-14.1`), OpenAI `prompt_cache_key` values (`FR-10.2`), and debug logs must never include API keys, bearer tokens, custom auth headers, or raw paper content.
- **NFR-7 Offline & Zero-CDN Compliance:**
  - All i18n dictionaries (`en-US`, `zh-CN`), citekey generators, and onboarding assets must be bundled offline inside the `.xpi`. Update checks (`FR-15.3`) must fail silently offline and never block startup or chat.
- **NFR-8 Privacy Guardrail Fail-Closed Behavior:**
  - When a local-only privacy rule (`FR-14.2`) is configured and metadata inspection fails or is ambiguous for a tagged item, fail closed (warn and refuse cloud transmission rather than silently sending).
- **NFR-9 Unit Test Coverage:**
  - Every new pure core module must ship with deterministic Vitest suites under `tests/core/`:
    - Prompt cache breakpoint injection & cache-adjusted cost calculation (`providers.adapters.test.ts`, `providers.catalog.test.ts`).
    - Citekey resolution & LaTeX/Obsidian citation formatting (`citations.test.ts`).
    - Localization key completeness parity between `en-US` and `zh-CN` (`i18n.test.ts`).
    - Secret-stripping validation on settings export/import (`settingsBackup.test.ts`).
    - Spend aggregation & local-only privacy guardrail enforcement (`privacyGuard.test.ts`, `spendTracker.test.ts`).

---

## 5. Priority & Impact Summary

| Epic | Feature Area | User Impact | Relative Effort | Primary Modules Touched |
| --- | --- | --- | --- | --- |
| **E10** | Prompt Caching (Anthropic / OpenAI / Gemini) | Very High (70–90% lower cost) | Medium | `src/core/providers/{adapters,catalog,client,fileUpload}.ts`, `src/core/types.ts`, `src/ui/components/MessageBubble.tsx` |
| **E15** | CI/CD Release Workflow + `README` / `CHANGELOG` / `LICENSE` + Update Check | Very High (distribution) | Low | `.github/workflows/{ci,release}.yml`, `README.md`, `CHANGELOG.md`, `LICENSE`, `src/ui/SettingsApp.tsx` |
| **E11** | Research Persona, Response Language & Translate Selection | High | Low–Medium | `src/host/sidebarHost.ts`, `src/core/skills.ts`, `src/hooks.ts`, `src/ui/components/ProviderSettings.tsx` |
| **E12** | Multi-Select Compare, LaTeX/Obsidian Copy, EPUB/Snapshot Parity, Global Chat Search | High | Medium–High | `src/hooks.ts`, `src/core/citations.ts`, `src/host/{contextDetector,readerAccess,chatStore}.ts`, `src/ui/App.tsx` |
| **E13** | Full `en-US` / `zh-CN` i18n, Onboarding, Settings Backup, Composer Shortcuts | High | Medium | `addon/locale/zh-CN/prism.ftl`, `src/core/i18n.ts`, `src/ui/**`, `src/host/sidebarHost.ts` |
| **E14** | Local Spend Dashboard & Local-Only Privacy Guardrail | Medium–High | Medium | `src/core/{spendTracker,privacyGuard}.ts`, `src/host/{sidebarHost,semanticIndexManager}.ts`, `src/ui/components/ProviderSettings.tsx` |
