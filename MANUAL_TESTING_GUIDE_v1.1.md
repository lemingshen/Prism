# Prism for Zotero — v1.1+ Manual Testing Guide

> **Plugin:** Prism (`zotero-prism` v1.0.0 — v1.1+ Feature Complete) · **Target:** Zotero 7.0 – 10.\* (macOS, Windows, Linux)  
> **Coverage:** All v1.1+ Functional Requirements (`FR-10.1` – `FR-15.3`), Non-Functional Requirements (`NFR-5` – `NFR-9`), Free Multi-Engine Web & Academic Search Fallback, and Full 6-Locale UI Localization (`en-US`, `en-GB`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).  
> **Companion Baseline Guide:** For core v1.0.0 features (`FR-1.1` – `FR-9.2`, `NFR-1` – `NFR-4`), see [MANUAL_TESTING_GUIDE.md](./MANUAL_TESTING_GUIDE.md).

---

## Quick-Start & Test Environment Setup

### 1. Build & Install the Latest Plugin
1. From the project root, run the full verification and build pipeline:
   ```bash
   npm run check
   ```
   Confirm TypeScript (`tsc --noEmit`), ESLint (`eslint src tests`), all **38 test files (249 unit tests)**, and the production `.xpi` build pass cleanly, producing `.scaffold/build/zotero-prism-1.0.0.xpi` and `.scaffold/build/update.json`.
2. Open **Zotero** → **Tools** → **Plugins** (or **Add-ons**).
3. Click the gear icon (⚙) → **Install Plugin From File…** → select `.scaffold/build/zotero-prism-1.0.0.xpi`.
4. Confirm Prism upgrades/loads **without restarting Zotero** (restartless bootstrapped XPI).

### 2. Prepare a Small Test Dataset in Zotero
Having these items ready lets you run every suite end-to-end smoothly:
- **1 Long Academic PDF (≥ 15–20 pages)** with equations, references, and dense prose (ideal for Prompt Caching, Translation, and Citation Export).
- **1 Collection** (e.g., `Prism v1.1 Test`) with **3–4 regular paper items** and **1 nested subcollection** (e.g., `Unpublished Drafts`) containing at least 1 paper.
- **1 Paper tagged `confidential`** (for Local-Only Privacy Guardrail tests).
- **1 EPUB item** and **1 HTML Web Snapshot item** (saved via Zotero Connector or *Add Attachment → Attach Stored Copy of File…*) to test EPUB/Snapshot Reader parity.
- **Providers (use what you have):**
  - At least **1 official cloud provider** (**Claude**, **OpenAI**, or **Google Gemini**) to test Prompt Caching, Spend Tracking, and Privacy Guardrail blocking.
  - **1 provider without built-in web search** (e.g., **Local Ollama**, **LM Studio**, **DeepSeek**, or **OpenRouter**) to test Free Multi-Engine Web & Academic Search and Local-Only Privacy switching.
  - *(Optional)* **Better BibTeX for Zotero** installed (to verify BBT citekey detection alongside deterministic fallback).

---

## Test Suite Overview & Progress Tracker

| Suite | Focus Area | Requirements Covered | Est. Time | Status |
| :---: | :--- | :--- | :---: | :---: |
| **1** | Provider-Native Prompt Caching & Cache-Adjusted Cost Readout | `FR-10.1` – `FR-10.4` | 8 min | [ ] |
| **2** | Research Persona, Per-Collection Rules, Response Language & Translation | `FR-11.1` – `FR-11.3` | 10 min | [ ] |
| **3** | Multi-Select Library Workflows & LaTeX / Obsidian / BibTeX Copy | `FR-12.1`, `FR-12.2` | 10 min | [ ] |
| **4** | EPUB & Web Snapshot Reader Parity & Global Search Across All Chats | `FR-12.3`, `FR-12.4` | 10 min | [ ] |
| **5** | Free Multi-Engine Web & Academic Search Fallback (+ SearXNG) | `FR-8.2+` Free Search | 8 min | [ ] |
| **6** | Full 6-Locale UI Localization with Region Flags (Entire Plugin) | `FR-13.1` (6 Locales) | 8 min | [ ] |
| **7** | Guided Onboarding, Secret-Free Settings Backup & Composer Shortcuts | `FR-13.2` – `FR-13.4` | 12 min | [ ] |
| **8** | Local Usage & Estimated Spend Dashboard + Monthly Soft Alert | `FR-14.1` | 6 min | [ ] |
| **9** | Tag- & Collection-Based Local-Only Privacy Guardrail & Fail-Closed | `FR-14.2`, `NFR-8` | 10 min | [ ] |
| **10** | Optional In-App Update Indicator, CI/CD Workflows & Repo Docs | `FR-15.1` – `FR-15.3` | 6 min | [ ] |
| **11** | Upgrade Safety, Zero-Secret Audit, Zero-CDN & Offline Compliance | `NFR-5` – `NFR-9` | 8 min | [ ] |

---

## Suite 1: Provider-Native Prompt Caching & Cache-Adjusted Cost Readout

### [ ] T1.1 — Prompt Caching Toggle (`FR-10.1`)
1. Open **Prism Settings → General & Persona → Agent & Cost Guardrails**.
2. Verify **Enable prompt caching (Claude / OpenAI / Gemini)** is toggled **ON** by default.
3. Toggle it **OFF** and back **ON**, confirming the preference persists after closing and reopening Prism Settings.

**Expected Result:**
- Setting persists cleanly across Settings window reopens and controls whether Anthropic `cache_control`, OpenAI `prompt_cache_key`, and Gemini explicit `cachedContents` are sent.

### [ ] T1.2 — Multi-Turn Cache Hits & Cached Token Telemetry (`FR-10.1`, `FR-10.2`, `FR-10.3`, `FR-10.4`)
1. Ensure **Show token & estimated cost readout** and **Enable prompt caching** are both **ON**.
2. Open a substantial PDF (≥ 15 pages) in Zotero's Reader and open Prism.
3. Using an official **Claude**, **OpenAI**, or **Google Gemini** provider, send Turn 1:
   ```text
   Summarize the main research problem, methodology, and key findings of this paper with page citations.
   ```
4. Immediately send a follow-up Turn 2 (within ~1–2 minutes so the provider's ephemeral cache stays warm):
   ```text
   Now critique the experimental limitations and baseline comparisons in Section 4.
   ```
5. Inspect the token/cost footer below Turn 2 and hover over it to inspect the detailed tooltip.

**Expected Result:**
- Turn 2 responds noticeably faster and displays a cached-token readout in the footer (e.g., `18.4k tok (14.2k cached) · $0.012`).
- Hovering over the token badge displays the full breakdown: `Input: ... tok`, `Output: ... tok`, `Cached: ... tok` (and `Cache write: ... tok` on Anthropic cache-creation turns).
- The estimated cost on Turn 2 is significantly lower than an uncached equivalent turn because cached read tokens are billed at the provider's cache-read discount rate.

### [ ] T1.3 — Explicit Gemini Context Caching & Graceful Fallback (`FR-10.3`)
*(Requires a Google Gemini profile and a large PDF ≥ 30–40 pages)*
1. Select an official **Google Gemini** profile and chat across 2–3 turns on a large PDF.
2. Observe whether implicit or explicit cached tokens appear in Turn 2+ (`cached` readout).
3. Switch to another paper or close the session, and verify no errors or dangling requests occur.
4. *(Optional Proxy Check)* If using a third-party Claude-style proxy that rejects `cache_control`, toggle **Enable prompt caching** **OFF** and verify chat requests succeed cleanly without cache markers.

---

## Suite 2: Research Persona, Per-Collection Rules, Response Language & Translation

### [ ] T2.1 — Global Research Persona & Quick Pause/Resume (`FR-11.1`)
1. Open **Prism Settings → General & Persona → Research Persona & Response Language**.
2. Confirm **Enable custom research persona** is toggled **ON**.
3. In **Global Research Persona**, paste:
   ```text
   I am a PhD researcher in statistical machine learning. Always start your reply with a one-line "TL;DR Takeaway:", explicitly critique sample sizes and statistical significance, and use rigorous LaTeX notation.
   ```
4. Click **Save Persona** and verify the `Persona saved` confirmation appears.
5. Return to the Prism sidebar and look at the scope header / context bar.
6. Verify the **Persona** badge pill is displayed; click it once to pause (`Persona off` + notice `Research persona paused.`), then click again to re-enable (`Persona` + notice `Research persona enabled.`).
7. Ask a question about the open paper and confirm the model follows your persona instructions (starts with `TL;DR Takeaway:` and critiques statistical rigor).

**Expected Result:**
- Persona badge accurately reflects enabled/paused state in real time without losing saved persona text.
- Pausing the persona stops injecting custom instructions on subsequent turns; re-enabling restores them immediately.

### [ ] T2.2 — Per-Collection Custom Instructions (`FR-11.1`)
1. In **Prism Settings → General & Persona → Per-Collection Instructions**, open the **Select a Zotero collection…** dropdown and choose your test collection (e.g., `Prism v1.1 Test`).
2. Enter a distinct collection rule:
   ```text
   For papers in this collection, always include a 3-bullet "Clinical & Reproducibility Checklist" at the end of every reply.
   ```
3. Click **Save Rule**. Verify the collection badge shows `1 configured` and the dropdown marks that collection with `• configured`.
4. Open a paper **inside** that collection and ask a brief question → verify the response includes the collection-specific checklist.
5. Switch to a paper **outside** that collection and ask a brief question → verify the collection rule is **not** applied.
6. Return to Settings and test **Remove Rule** to confirm clean removal.

### [ ] T2.3 — Preferred Response Language Control (`FR-11.2`)
1. In **Prism Settings → General & Persona → Preferred Response Language**, switch from `Auto — match my prompt` to **`简体中文`** (or **`日本語`** / **`Deutsch`**).
2. Return to the sidebar and verify the response language tooltip/indicator updates.
3. Ask an English question about an English paper:
   ```text
   Explain the core theorem and main ablation results in this paper.
   ```
4. Test **`Custom language…`** (e.g., enter `Academic British English with formal tone`), click **Save**, and send another short prompt.
5. Reset back to `Auto — match my prompt` (or your preferred language) after testing.

**Expected Result:**
- Explanations and summaries are written in the selected target language while verbatim paper quotes, equations (`$...$`), variable symbols, and canonical technical terms remain accurate.

### [ ] T2.4 — Academic Selection Translation (`Translate with Prism` & `/translate`) (`FR-11.3`)
1. Set **Preferred Response Language** to a target language different from your PDF (e.g., `简体中文` or `日本語` for an English PDF).
2. In Zotero's PDF Reader, highlight a dense academic paragraph containing an equation, citation, or technical terms.
3. **Right-click** the highlighted text → click **Translate with Prism**.
4. Verify Prism opens (if closed), attaches the passage, and streams an academic translation preserving LaTeX notation, symbols, and technical terminology (plus key term notes/glossary where appropriate).
5. In the Prism chat composer, type `/translate` → verify the `/translate` skill appears in the slash picker → invoke it with the sample passage in **Appendix A**.

**Expected Result:**
- Both right-click **Translate with Prism** and `/translate` produce high-fidelity academic translations in your preferred response language without corrupting equations, citations, or symbols.

---

## Suite 3: Multi-Select Library Workflows & Academic Citation Export

### [ ] T3.1 — Multi-Select Library Context Menus (`FR-12.1`)
1. Switch to Zotero's **Library view** (center item list).
2. Select **only 1** paper and right-click → verify **Ask Prism about this item** and **Add to Prism Chat** appear, while multi-select compare items do **not** clutter single-item menus.
3. Select **3–4 regular papers** (`Cmd+Click` / `Ctrl+Click` or `Shift+Click`) and right-click.
4. Verify two new actions appear:
   - **Compare Selected Papers in Prism**
   - **Extract Comparison Table in Prism**
5. Click **Compare Selected Papers in Prism**:
   - Confirm Prism opens in the right panel, switches to a Workspace / Synthesis chat, attaches all selected papers as `@` context pills, and displays the transient notice (`Attached N selected papers for comparison — press Enter to run.`).
   - Press `Enter` to run the comparison and verify grounded citations span multiple papers (`X citations · Y papers`).
6. *(Optional Cap Test)* Select **> 15 items** and click **Compare Selected Papers in Prism** → verify Prism cleanly caps at 15 items with notice: `Attached first 15 of N selected papers for comparison — press Enter to run.`
7. Select 3–4 papers again, right-click → click **Extract Comparison Table in Prism**:
   - Confirm the **Extraction Matrix** drawer opens immediately with those selected papers pre-loaded as the source, ready to click **Extract**.

### [ ] T3.2 — LaTeX / Overleaf, Obsidian / Pandoc & Cited BibTeX Copy (`FR-12.2`)
1. Generate a grounded reply (either single-paper or multi-paper comparison) that contains inline page citations like `[1]` or `[Author 2024, p. 4]` AND at least one LaTeX formula (`$...$` or `$$...$$`).
2. Click the **`...` (More actions)** menu on that assistant message bubble and test each option under **Copy for writing**:
   - **LaTeX / Overleaf (`Inline \cite{key}`):** Paste into a text editor / Overleaf.
     - Verify inline citations convert cleanly to `\cite{citekey}` or `\cite[p.~4]{citekey}`.
     - Verify LaTeX math (`$...$` / `$$...$$`) and code blocks remain completely intact and uncorrupted.
   - **Obsidian / Pandoc (`Inline [@key, p. N]`):** Paste into a Markdown editor / Obsidian.
     - Verify inline citations convert cleanly to `[@citekey, p. 4]` (or `[@citekey]`).
   - **Cited BibTeX (`Copy .bib entries`):** Paste into a `.bib` editor.
     - Verify clean BibTeX entries (`@article{...}` / `@inproceedings{...}`) are generated for every cited Zotero item, with citekeys matching the LaTeX/Obsidian outputs above.
3. Also open the **Export session** menu (top bar export icon) and test the branch-wide academic copy options:
   - **Copy for LaTeX / Overleaf**
   - **Copy for Obsidian / Pandoc**
   - **Copy Cited BibTeX (.bib)**
4. **Citekey Resolution Check:**
   - On an item with a Better BibTeX citekey (or `Citation Key: custom2025key` in Zotero's `Extra` field), verify Prism uses `custom2025key`.
   - On an item **without** Better BibTeX or `Citation Key:`, verify Prism falls back deterministically to `firstAuthorLastName + year + firstTitleWord` (e.g., `diao2021heterofl`).

---

## Suite 4: EPUB & Web Snapshot Reader Parity & Global Search Across All Chats

### [ ] T4.1 — EPUB & HTML Web Snapshot Reader Parity (`FR-12.3`)
1. Double-click an **EPUB** item in Zotero so it opens in Zotero's built-in EPUB Reader tab.
2. Open the Prism sidebar in the Reader right pane:
   - Verify the active scope header detects the document and displays the **EPUB Reader** badge (instead of treating it as empty/unsupported).
3. Ask Prism a question about the book/chapter content → verify Prism reads the EPUB text and answers with grounded citations.
4. Select a passage in the EPUB Reader → right-click and test **Ask Prism about selection** and **Translate with Prism**.
5. Click a citation pill in Prism's reply → verify Zotero jumps to the referenced EPUB section/CFI location where exposed by Zotero's reader API.
6. Repeat steps 1–4 with an **HTML Web Snapshot** tab in Zotero and verify the **Web Snapshot** badge, automatic text extraction, and text-selection context menus all work cleanly.

### [ ] T4.2 — Global Search Across All Chat Histories (`FR-12.4`)
1. Make sure you have chats across at least **2 different papers** plus **1 Workspace session**, including at least **1 edited/retried alternative branch** with a unique keyword (e.g., `quasiconvexity` or `ablation-unique-xyz`).
2. Open **Search All Chats** via both entry points:
   - **Chat sessions (History) dropdown → `Search all`** button.
   - Keyboard shortcut **`Cmd+Shift+F`** (macOS) / **`Ctrl+Shift+F`** (Windows/Linux) while focused in Prism.
3. Type a word from a **different** paper's chat and verify matching snippets appear grouped with paper title, session title, and relative timestamp.
4. Test the scope filter pills: **All** / **Papers** / **Workspace**.
5. Search for your unique keyword that lives on an **alternative (non-active) branch** → verify the result shows the **`Alt branch`** badge.
6. Click that search result:
   - Verify Zotero selects/opens that paper (or switches to Workspace), loads the exact session, and automatically switches to the exact branch containing the matched message.
   - Click **Back to active paper** if browsing a result from another paper.
7. Click the **Refresh (Rebuild local chat search index)** icon in the Search All Chats header → verify the footer count (`Indexed locally: X scopes · Y chats · Z msgs`) updates cleanly and `<ZoteroProfileDir>/prism-cache/chat-search-index.json` stays device-local.

---

## Suite 5: Free Multi-Engine Web & Academic Search Fallback

### [ ] T5.1 — Zero-Key Multi-Engine Search Configuration (`FR-8.2+`)
1. Open **Prism Settings → MCP & Web → Web Search & Direct URL Fetch**.
2. Verify **Web Search Provider** defaults to **`Free Multi-Engine Search (Auto)`** (zero API key required).
3. Verify the 7 built-in off-the-shelf search engine toggles appear with **Web** / **Academic** badges:
   - **Web:** `DuckDuckGo`, `Wikipedia`
   - **Academic:** `OpenAlex`, `arXiv`, `Crossref`, `Semantic Scholar`, `PubMed (NCBI)`
4. Toggle 1–2 engines off and back on, adjust **Max Search Results**, and click **Save Web Search Settings**.

### [ ] T5.2 — Automatic Free Web & Academic Search on Non-Native-Search Models
1. Switch your active chat model to a provider **without** built-in server-side web search (e.g., **Local Ollama**, **LM Studio**, **DeepSeek**, or **OpenRouter** — OR temporarily disable *Enable provider built-in server tools by default* in General & Persona).
2. Ask a general current/encyclopedic web question:
   ```text
   Search the web for the latest Zotero 7 plugin architecture and summarize key points with source links.
   ```
   - Verify the model invokes the free web search tool (`web_search`) automatically via DuckDuckGo / Wikipedia and cites returned URLs.
3. Ask an academic paper discovery question:
   ```text
   Find recent arXiv or OpenAlex papers on "KV cache compression for long-context LLMs" with DOIs, years, and open-access PDF links.
   ```
   - Verify the model invokes `search_academic_papers` (or `web_search` auto-routed to scholarly engines), returning structured metadata (authors, year, DOI, citation count, OA PDF links).
4. *(Optional)* Switch **Web Search Provider** to **`SearXNG (Self-Hosted)`**, enter a local/remote SearXNG base URL (with `json` format enabled), save, and verify queries route to SearXNG cleanly.
5. *(Optional Fallback Check)* Select **`Tavily`** / **`Brave`** / **`Serper`** without an API key (or with an invalid key) and verify Prism gracefully falls back to enabled free engines rather than crashing.

---

## Suite 6: Full 6-Locale UI Localization with Region Flags

### [ ] T6.1 — Instant 6-Locale Switching Across the Entire Plugin (`FR-13.1`)
1. Open **Prism Settings → General & Persona → Interface Language → Prism UI Language**.
2. Open the dropdown and verify all 7 entries render with crisp custom SVG region flags (no broken emoji boxes on Windows/Linux):
   - 🌐 **Auto — follow Zotero**
   - 🇺🇸 **English (US)**
   - 🇬🇧 **English (UK)**
   - 🇨🇳 **Simplified Chinese (CN) — 简体中文**
   - 🇭🇰 **Traditional Chinese (HK) — 繁體中文**
   - 🇯🇵 **Japanese (JP) — 日本語**
   - 🇰🇷 **Korean (South Korea) — 한국어**
3. Switch sequentially through **Simplified Chinese (CN)**, **Traditional Chinese (HK)**, **Japanese (JP)**, **Korean (South Korea)**, and **English (UK)** (check UK spelling e.g. `Customise` / `Summarise` / `Organise`).
4. For at least two non-English locales (e.g., `zh-CN` and `ja-JP`), inspect **every surface across the entire plugin without restarting Zotero**:
   - **Prism Settings window:** All 7 left-rail tabs (**API Providers**, **Model Routing**, **Semantic Index**, **MCP & Web**, **Skills**, **Spend & Privacy**, **General & Persona**), including every card inside **MCP & Web** (Local MCP Server, External MCP Servers, Web Search engines) and **Spend & Privacy**.
   - **Prism Sidebar:** Top bar tooltips, scope header, empty state, `@` Mention Picker tabs/hints, `/` Slash Picker, Export menu, Message `...` actions, Search All Chats drawer, Annotations Search drawer, and Extraction Matrix drawer.
   - **Zotero Host UI (Native Menus & Popups):**
     - Zotero **Tools → Toggle Prism AI Sidebar** menu item.
     - Right-click a paper in Library → **Ask Prism about this item**, **Add to Prism Chat**, **Compare Selected Papers in Prism**, **Extract Comparison Table in Prism**.
     - Right-click selected text in PDF Reader → **Ask Prism about selection**, **Translate with Prism**, and the Reader selection floating popup (**Add to Chat**, **⋮⋮ Drag to Chat**, **Ask Prism**).
     - **Zotero Settings → Prism** preferences pane.
5. Switch back to **`Auto — follow Zotero`** (or your preferred language) and verify it matches Zotero's active UI locale immediately.

**Expected Result:**
- **Zero untranslated English strings** bleed into non-English locales across Settings (including MCP & Web), Sidebar, Drawers, Approval Cards, or Zotero host menus/popups.
- Switching languages takes effect instantaneously with zero restart required.

---

## Suite 7: Guided First-Run Onboarding, Secret-Free Settings Backup & Composer Ergonomics

### [ ] T7.1 — Guided 3-Step First-Run Onboarding Card (`FR-13.2`)
*(Tip: Back up your settings via T7.2 first, or test in a fresh Zotero profile!)*
1. When zero providers are configured (`providers.length === 0`), open the Prism sidebar.
2. Verify the compact **3-Step Quick Setup — Welcome to Prism** onboarding card renders instead of a blank screen:
   - **Step 1:** 4 clickable model family tiles (**OpenAI**, **Claude**, **Google Gemini**, **Others / Ollama**).
   - **Step 2:** Privacy reassurance explaining keys are encrypted locally in Zotero Login Manager and never sync.
   - **Step 3:** Test connection & start reading instructions + **Open Settings to Connect** CTA button.
3. Click one of the 4 family tiles (e.g., **Claude** or **Others / Ollama**):
   - Verify **Prism Settings** opens directly to the **Add Provider** form pre-selected to that exact model family.

### [ ] T7.2 — Secret-Free Settings Backup & Restore (`FR-13.3`, `NFR-6`)
1. Ensure you have at least 1 cloud provider with a saved API key, a custom HTTP header containing a dummy secret (e.g., `X-Auth-Token: dummy-secret-123` or `Authorization: Bearer sk-test-9999`), a custom skill, custom research persona, and customized starter prompts.
2. Open **Prism Settings → General & Persona → Settings Backup & Restore (Secret-Free)**.
3. Click **Export Settings (JSON)…** and save the `.json` file to your Desktop.
4. Open the exported `.json` file in a text editor and inspect it carefully:
   - **Verify PRESENT:** Provider metadata (`name`, `category`, `model`, `baseUrl`, `capabilitiesOverride`), `taskRouting`, custom skills, non-secret MCP server configs, `researchPersona`, `starterPrompts`, `uiLocale`, font sizes, `privacyGuard` rules, and `monthlySpendAlertUsd`.
   - **Verify STRICTLY ABSENT:** Zero API keys, zero MCP auth tokens, zero web search API keys, zero `Authorization` / `X-Auth-Token` / secret custom headers, and zero embedded URL credentials or `?key=` query params.
5. Modify a setting locally (e.g., change chat font size or remove a starter prompt), then click **Import Settings (JSON)…** and select the exported `.json` file.
6. Verify the **Import Preview** card displays counts (`Providers: +X new, Y updated (N need local API key)`, `Skills`, `MCP servers`, `Persona`, `Starter prompts`, `UI Locale`) **before** applying anything.
7. Click **Apply Backup**:
   - Confirm settings restore cleanly.
   - Confirm **existing local API keys** for matching provider IDs were **preserved** (not wiped!).

### [ ] T7.3 — Keyboard-First Composer Ergonomics (`↑` Recall & `Esc` Abort) (`FR-13.4`)
1. Send 2 short prompts in a chat session (e.g., `"First test prompt"` then `"Second test prompt"`).
2. With the composer **empty**, press **`ArrowUp` (`↑`)**:
   - Verify `"Second test prompt"` is recalled into the composer.
   - Press **`ArrowUp` (`↑`)** again → recalls `"First test prompt"`.
   - Press **`ArrowDown` (`↓`)** → steps forward back toward `"Second test prompt"` / empty.
3. Send a long streaming prompt (e.g., `"Write a 12-paragraph structured review of this paper."`).
4. While tokens are streaming (with no dropdown/modal/drawer open), press **`Escape` (`Esc`)**:
   - Verify streaming aborts immediately and cleanly, preserving the already-streamed partial text.
5. Repeat while a popover (such as the `/` Slash picker or `@` Mention picker) is open and press `Esc` → verify `Esc` closes the popover first without unexpectedly aborting an unrelated action.

### [ ] T7.4 — Customizable Empty-State Starter Prompts (`FR-13.4`)
1. Open **Prism Settings → General & Persona → Empty-State Starter Prompts** (or click **Customize prompts** directly on a new empty chat screen).
2. Test all controls:
   - Click **Add Starter**, enter a short title (e.g., `Check assumptions`) and prompt text.
   - Click **Pin /skill…** to pin a built-in or custom `/` skill (e.g., `/translate` or `/critique`).
   - Use **Move up** / **Move down** to reorder chips and **Remove** to delete one.
3. Start a **New chat session** (`+`) in the sidebar:
   - Verify your exact customized starter chips appear in the new order.
   - Click one of your chips and verify it immediately sends/populates the configured prompt or `/skill`.
4. Test **Reset defaults** in Settings and verify the default starter chips restore cleanly.

---

## Suite 8: Local Usage & Estimated Spend Dashboard + Monthly Soft Spend Alert

### [ ] T8.1 — Spend Dashboard Aggregation & Cache Savings (`FR-14.1`)
1. Send 2–3 chat turns across 1–2 models (ideally including a cached follow-up turn from Suite 1).
2. Open **Prism Settings → Spend & Privacy → Local Usage & Estimated Spend**.
3. Switch between **Today**, **Last 7 Days**, and **This Month** period tabs.
4. Verify all four KPI cards update accurately:
   - **Estimated Spend**
   - **Cache Savings** (with cached token subtitle)
   - **Total Tokens** (`in · out` breakdown)
   - **Requests**
5. Inspect the **Breakdown by Provider & Model** table (`Provider / Model`, `Reqs`, `Tokens`, `Saved`, `Est. Cost`).
6. Inspect `<ZoteroProfileDir>/prism-cache/usage-ledger.v1.json` in a text editor:
   - Confirm it stores **only** numeric usage counters, timestamps, provider/model names, and cost estimates — **never** any prompt text, assistant replies, paper titles, or API keys.

### [ ] T8.2 — Monthly Soft Spend Alert & Reset Stats (`FR-14.1`)
1. Under **Monthly Soft Spend Alert**, set a tiny threshold **below** your current month's estimated spend (e.g., `0.0001` or `0.001`) and click **Save Limit**.
2. Verify the Settings badge updates to `Threshold exceeded (...)`.
3. Return to the Prism sidebar:
   - Verify a **non-blocking, dismissible warning banner** appears (`Estimated monthly API spend (...) reached your ... soft alert.`) with a **View Spend** button and close (`×`) button.
   - Verify you can still send chat messages (soft alert is non-blocking).
   - Click **View Spend** → confirms it opens **Prism Settings → Spend & Privacy**.
4. Click **Disable** (or set `0`) to turn off the alert → verify the sidebar banner disappears.
5. Click **Reset Local Usage Stats** → confirm via the inline two-step prompt (**Confirm Reset**) → verify all dashboard counters reset to zero (`No API usage recorded in this period yet.`).

---

## Suite 9: Tag- & Collection-Based Local-Only Privacy Guardrail & Fail-Closed Protection

### [ ] T9.1 — Configure Protected Tags & Collections (`FR-14.2`)
1. Open **Prism Settings → Spend & Privacy → Local-Only Privacy Guardrail**.
2. Toggle **Block cloud transmission for protected items** **ON**.
3. Under **Protected Zotero Tags**, click a quick preset (e.g., `confidential`) and add a custom tag (e.g., `unpublished`).
4. Under **Protected Zotero Collections**, select your parent test collection (or `Unpublished Drafts`).
5. Confirm **Block cloud semantic embeddings for protected items** is **ON**.
6. Verify **Configured Local Providers** detects any configured Ollama / LM Studio / `localhost` / `127.0.0.1` profile (or displays **Add Local Provider** if none is configured).

### [ ] T9.2 — Pre-Flight Blocking on Direct Paper Chat, `@` Mentions & Nested Subcollections (`FR-14.2`)
1. Select a **cloud provider** (OpenAI, Claude, or Google Gemini) as your active chat model.
2. **Test Protected Tag (Active Paper):**
   - Open your paper tagged `confidential` and send a prompt.
   - Verify transmission is **blocked BEFORE any network request is made** (check Zotero Debug Output / network monitor: zero outgoing HTTP call to the cloud provider).
   - Verify the inline amber/red banner appears: **`Local-Only Privacy Guardrail Blocked Cloud Send`** listing the matched tag (`confidential`), with **`Switch to <Local Model> & Retry`** (if a local provider exists) or **`Configure Local LLM`**, plus **`Privacy Rules`**.
3. **Test One-Click Local Switch & Retry:**
   - *(If Ollama / LM Studio is configured)* Click **`Switch to <Local Model> & Retry`**.
   - Verify Prism switches to the local endpoint (`127.0.0.1` / `localhost`) and completes the response locally without blocking.
4. **Test Protected `@` Mention from an Unprotected Paper:**
   - Switch back to a **cloud provider** and open an **unprotected** paper.
   - Type `@` and attach your `confidential` paper (or a paper inside your protected collection / **nested subcollection**) as a mention pill, then press Send.
   - Verify Prism **blocks** the cloud request because one of the attached targets matches a protected rule (including inherited nested subcollection protection!).
5. **Test Tool Read & Extraction Matrix Protection:**
   - With a **cloud provider** active, open the **Extraction Matrix** drawer and try to extract rows for the protected collection or protected selected items → verify Prism blocks/refuses cloud extraction of protected items.
   - In chat on an unprotected paper with a cloud provider active, ask the model to read or search content of your `confidential` paper via built-in Zotero tools → verify the tool refuses to return protected item contents to the cloud provider.

### [ ] T9.3 — Background Cloud Semantic Embedding Protection (`FR-14.2`)
1. In **Prism Settings → Model Routing**, assign a **cloud embedding model** (e.g., OpenAI `text-embedding-3-small` or Google `gemini-embedding-2`) to **Embedding**.
2. Go to **Prism Settings → Semantic Index** and click **Build / Update Tier 1 Index** (or try **Index Current PDF** on your `confidential` paper).
3. Verify protected items are **skipped** (never sent to the cloud embedding API) and the notice displays: `Skipped N privacy-protected item(s) because the active embedding model uses a cloud API.`
4. Switch **Embedding** to a **local Ollama** embedding model (e.g., `nomic-embed-text`) → verify protected items **are** allowed to be embedded locally.

---

## Suite 10: Optional In-App Update Indicator, CI/CD Workflows & Public Repo Docs

### [ ] T10.1 — In-App Update Check & Opt-In Daily Check (`FR-15.3`, `NFR-7`)
1. Open **Prism Settings → General & Persona → About & Updates**.
2. Verify:
   - Installed version (`v1.0.0`) is displayed.
   - **Automatic daily update check** is toggled **OFF** by default (strictly opt-in).
3. Click **Check for Updates**:
   - Confirm status transitions smoothly (`Checking…` → `Up to date` or `Update available: v...` or a clean non-blocking offline/network message if GitHub Releases has no published manifest yet).
   - Confirm `Last checked: Just now` updates.
4. Disconnect from the internet / enable Airplane Mode, toggle **Automatic daily update check** **ON**, restart or reopen Settings, and click **Check for Updates**:
   - Verify background auto-checks fail silently offline and never block Zotero startup, Settings, or local chat.
   - Verify manual **Check for Updates** shows a calm, non-fatal error message (`Could not reach GitHub Releases ...`).
5. Click **Open Zotero Add-ons Manager** (when an update banner is shown) or verify **View Release Notes** opens GitHub Releases cleanly.

### [ ] T10.2 — Repository Documentation & CI/CD Workflows (`FR-15.1`, `FR-15.2`, `FR-15.3`)
Inspect the repository root files to verify release readiness:
1. [README.md](./README.md) — covers features, Zotero 7–10 compatibility, `.xpi` installation, BYOK privacy architecture, local MCP, and dev commands.
2. [CHANGELOG.md](./CHANGELOG.md) — Keep-a-Changelog format documenting `1.0.0` / `v1.1+` capabilities.
3. [LICENSE](./LICENSE) — MIT license matching `package.json`.
4. [.github/workflows/ci.yml](./.github/workflows/ci.yml) — triggers on `push` to `main` and `pull_request`, runs `npm ci && npm run check`, uploads `.xpi` artifact.
5. [.github/workflows/release.yml](./.github/workflows/release.yml) — triggers on `v*` tags / `workflow_dispatch`, verifies tag vs `package.json` version, runs `npm run check`, verifies SHA-512 hash in `update.json`, publishes versioned GitHub Release + floating `release` auto-update manifest.

---

## Suite 11: Non-Functional, Upgrade Safety, Zero-Secret & Zero-CDN Verification

### [ ] T11.1 — Strict `v1.0.0` Backward Compatibility (`NFR-5`)
1. If upgrading over an existing Zotero profile that already has `v1.0.0` chats (`prism-chat-history.json`, `schemaVersion: 1`), saved API keys (`Services.logins`), and Zotero preferences:
   - Open previously chatted papers and verify all old sessions, message trees, branches, citations, and token badges load cleanly with **zero errors or `NaN` cost/token readouts**.
   - Confirm all previously saved API keys remain intact (still showing **Key saved**) without re-entering them.
   - Send a new follow-up turn inside an old `v1.0.0` session and verify it saves cleanly without breaking schema compatibility.

### [ ] T11.2 — Zero-Secret Leakage Audit (`NFR-6`)
Run the commands in **Appendix B** (or inspect manually) after running several chats, exporting a Settings backup, and triggering an intentional API error (e.g., invalid model name):
1. Check **Exported Settings JSON** — confirm zero API keys, MCP bearer tokens, web search keys, secret custom headers, or embedded URL passwords/query keys (`?key=`).
2. Check **`<ZoteroProfileDir>/prism-cache/usage-ledger.v1.json`** — confirm zero prompt text, paper content, or secrets.
3. Check **Zotero Help → Debug Output Logging → View Output** — confirm zero raw API keys, `Bearer`/`Basic` tokens, `x-api-key`/`x-auth-token` values, or URL `?key=` secrets appear in any Prism log line.

### [ ] T11.3 — 100% Offline & Zero-CDN Bundle Compliance (`NFR-7`)
1. Disconnect from Wi-Fi / enable Airplane Mode.
2. Verify all 6 UI languages switch offline, citekey generation + LaTeX/Obsidian/BibTeX copy work offline, Onboarding renders offline, and local Ollama chat works offline with zero failed external requests in Zotero's Error Console / Network logs.
3. Run the Zero-CDN + SHA-512 verification command in **Appendix C** and confirm both `ZERO_CDN_VERIFIED` and `SHA-512_VERIFIED` print cleanly.

### [ ] T11.4 — Automated NFR & Core Regression Suite (`NFR-8`, `NFR-9`)
1. Run `npm run check` from the repository root (Appendix D).
2. Confirm all **38 test files (249 tests)** pass — including:
   - `tests/core/promptCaching.test.ts` (cache breakpoints & cost discounts)
   - `tests/core/persona.test.ts` (persona, per-collection rules, response language)
   - `tests/core/academicExport.test.ts` (citekeys, LaTeX, Obsidian, BibTeX)
   - `tests/core/chatSearchIndex.test.ts` (global chat search & branch jumps)
   - `tests/core/freeSearch.test.ts` (7 free search engines & SearXNG)
   - `tests/core/i18n.test.ts` (6-locale key parity)
   - `tests/core/settingsBackup.test.ts` (secret-free export/import)
   - `tests/core/spendTracker.test.ts` (usage ledger & spend aggregation)
   - `tests/core/privacyGuard.test.ts` (local-only guardrail & fail-closed behavior)
   - `tests/core/updateChecker.test.ts` (semver, manifest safety, daily throttle)
   - `tests/core/redact.test.ts` & `tests/core/nfrCompliance.test.ts` (`NFR-5`–`NFR-9` compliance)

---

## Appendices — Ready-to-Paste Test Snippets & Verification Commands

### Appendix A — Academic Translation (`/translate`) Test Passage
Paste this after typing `/translate` in Prism chat to verify math, citation, and terminology preservation (`FR-11.3`):
```text
/translate
We show that for any $\epsilon \in (0, 1)$, the expected excess risk of the regularized empirical risk minimizer satisfies $\mathbb{E}[\mathcal{R}(\hat{\theta}_\lambda) - \mathcal{R}(\theta^\star)] \le \mathcal{O}(\sqrt{d \log(n) / n})$ under sub-Gaussian tail bounds [Vaswani et al., 2017; Eq. (4)]. Unlike standard SGD with momentum, our variance-reduced primal-dual estimator achieves linear convergence without requiring strong convexity of the ambient loss landscape.
```

### Appendix B — Zero-Secret Leakage Audit Commands (`NFR-6`)
Replace `<ZOTERO_PROFILE_DIR>` and `<EXPORTED_BACKUP.json>` with your actual paths, and replace `YOUR_KEY_PREFIX` with a distinctive substring from one of your test API keys (e.g., first 10 characters):
```bash
# 1. Confirm exported Settings JSON contains zero secrets or auth headers
grep -iE "(YOUR_KEY_PREFIX|sk-ant-|sk-proj-|AIza|tvly-|BSA|Authorization|x-api-key|x-auth-token)" <EXPORTED_BACKUP.json> \
  && echo "WARNING: SECRET FOUND!" || echo "BACKUP_SECRET_FREE_OK"

# 2. Confirm local usage ledger contains zero secrets and zero prompt/paper text
grep -iE "(YOUR_KEY_PREFIX|sk-|Authorization|prompt|abstract)" "<ZOTERO_PROFILE_DIR>/prism-cache/usage-ledger.v1.json" \
  && echo "WARNING: UNEXPECTED DATA!" || echo "LEDGER_CLEAN_OK"

# 3. Confirm Zotero prefs.js contains zero raw API keys
grep -iE "(YOUR_KEY_PREFIX|sk-ant-|sk-proj-|AIza)" "<ZOTERO_PROFILE_DIR>/prefs.js" \
  && echo "WARNING: KEY IN PREFS!" || echo "PREFS_SECRET_FREE_OK"
```

### Appendix C — Zero-CDN & Release SHA-512 Integrity Check (`NFR-7`, `FR-15.2`)
Run from the Prism repository root after `npm run build` (or `npm run check`):
```bash
(! grep -rnE "https?://(cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.|cdn\.jsdelivr\.)" .scaffold/build/addon/) \
  && echo "ZERO_CDN_VERIFIED" \
  && node -e '
const crypto = require("node:crypto");
const fs = require("node:fs");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const xpiPath = `.scaffold/build/${pkg.name}-${pkg.version}.xpi`;
const updatePath = `.scaffold/build/update.json`;
const xpiBytes = fs.readFileSync(xpiPath);
const actualHash = "sha512:" + crypto.createHash("sha512").update(xpiBytes).digest("hex");
const manifest = JSON.parse(fs.readFileSync(updatePath, "utf8"));
const entry = manifest?.addons?.[pkg.config.addonID]?.updates?.find((u) => u.version === pkg.version);
if (!entry || entry.update_hash !== actualHash) {
  throw new Error("Manifest SHA-512 mismatch!");
}
console.log(`SHA-512_VERIFIED: ${xpiPath} (${xpiBytes.length} bytes)`);
'
```

### Appendix D — Automated Verification Suite (`NFR-9`)
```bash
# Full typecheck + lint + all 38 Vitest suites (249 tests) + production .xpi build
npm run check

# Run only the v1.1+ & NFR compliance test suites
npx vitest run \
  tests/core/promptCaching.test.ts \
  tests/core/persona.test.ts \
  tests/core/academicExport.test.ts \
  tests/core/chatSearchIndex.test.ts \
  tests/core/freeSearch.test.ts \
  tests/core/i18n.test.ts \
  tests/core/settingsBackup.test.ts \
  tests/core/spendTracker.test.ts \
  tests/core/privacyGuard.test.ts \
  tests/core/updateChecker.test.ts \
  tests/core/redact.test.ts \
  tests/core/nfrCompliance.test.ts
```
