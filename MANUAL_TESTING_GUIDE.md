# Prism for Zotero — Comprehensive Manual Testing Guide

> **Plugin:** Prism (`zotero-prism` v0.1.0) · **Target:** Zotero 7.0 – 10.\* (macOS, Windows, Linux)  
> **Coverage:** All Functional Requirements (`FR-1.1` – `FR-9.2`), Non-Functional Requirements (`NFR-1` – `NFR-4`), all 8 Additional Requirements, and Responsive/UI Verification.

---

## Quick-Start & Test Environment Setup

### 1. Build & Install the Plugin
1. If you haven't built the latest `.xpi` yet, run:
   ```bash
   npm run check
   ```
   Confirm TypeScript, ESLint, all 128 unit tests, and the production build pass, producing `.scaffold/build/zotero-prism-0.1.0.xpi`.
2. Open **Zotero** → **Tools** → **Plugins** (or **Add-ons**).
3. Click the gear icon (⚙) → **Install Plugin From File…** → select `.scaffold/build/zotero-prism-0.1.0.xpi`.
4. Confirm Prism loads **without restarting Zotero** (restartless bootstrapped XPI).

### 2. Prepare a Small Test Dataset in Zotero
Having the following ready makes end-to-end testing smooth:
- **1 Collection** (e.g., `Prism Test Papers`) containing **3–4 PDF papers** (ideally academic papers with figures, equations, and references; at least one paper > 10 pages).
- **1–2 Existing PDF Highlights** and **1 Existing Child Note** on one of the papers.
- **1 Paper with Incomplete Metadata** (e.g., missing abstract, DOI, or tags) to test metadata repair.
- **Credentials (use what you have):**
  - At least **1 cloud API key** (OpenAI, Claude, or Google Gemini) — having 2+ lets you test Model Routing and provider switching.
  - *(Optional)* **Local Ollama** (`http://127.0.0.1:11434/v1`) with a chat model and `nomic-embed-text` for offline + Semantic Index testing.
  - *(Optional)* **Tavily / Brave / Serper** key for BYOK Web Search, and **1 test image** (PNG/JPEG) on your desktop.

---

## Test Suite Overview & Progress Tracker

| Suite | Focus Area | Requirements Covered | Est. Time | Status |
| :---: | :--- | :--- | :---: | :---: |
| **1** | Right-Panel UI, Theme Sync, Font Size & Responsive Layout | `FR-3.1`, Responsive UI | 5 min | [ ] |
| **2** | BYOK Providers (4 Series), Live SOTA Models, Reasoning & Native Tools | `FR-1.1`, `FR-1.2`, `FR-1.4`–`1.7`, Add. #1, #3 | 10 min | [ ] |
| **3** | Task-Based Model Routing & Custom Dropdowns | `FR-1.3`, Settings UI Fixes | 4 min | [ ] |
| **4** | Live Markdown Composer, `@` Mentions, `/` Commands & Drag-to-Input | `FR-3.2`–`3.4`, `FR-3.8`, Add. #4, #5, #6, #7 | 10 min | [ ] |
| **5** | Multimodal I/O & Rich Output (Markdown, KaTeX, Mermaid, Images) | `FR-3.5`, `FR-3.7`, Add. #6 | 8 min | [ ] |
| **6** | Conversation Trees, Branching, Context Compaction, Sync & Deletion | `FR-2.1`–`2.8`, `FR-3.6`, Add. #2, #8 | 12 min | [ ] |
| **7** | Grounded Citations, Hover Preview, Click-to-Jump & Synthesis | `FR-4.1`–`4.4` | 6 min | [ ] |
| **8** | AI PDF Annotations (Approval + Undo) & Library Annotation Search | `FR-5.1`, `FR-5.2` | 8 min | [ ] |
| **9** | Local Hybrid Search & Semantic Vector Index (Tier 1 & Tier 2) | `FR-6.1`–`6.4` | 8 min | [ ] |
| **10** | Safe Library Organization & Note Authoring / Surgical Patching | `FR-7.1`–`7.3` | 10 min | [ ] |
| **11** | OpenAlex, Web Fetch/Search, Local & External MCP, Custom Skills | `FR-8.1`–`8.5` | 12 min | [ ] |
| **12** | Research Extraction Matrix & Exports (CSV, Excel, MD, DOCX) | `FR-9.1`, `FR-9.2` | 8 min | [ ] |
| **13** | Offline Mode, Performance, Group Libraries & Clean Lifecycle | `NFR-1`–`4` | 6 min | [ ] |

---

## Suite 1: Right-Panel UI, Theme Sync, Font Size & Responsive Layout

### [ ] T1.1 — Native Right-Panel Integration & Toggles (`FR-3.1`)
1. In Zotero's **Library view**, look at the right-panel vertical sidenav (`<item-pane-sidenav>`).
2. Verify the **Prism icon** appears immediately after the **Item Notes** button.
3. Click the Prism sidenav icon to open the Prism chat sidebar inside the native right pane; click it again (or click the top-right **×** button) to return to the item pane.
4. Open a PDF in Zotero's **Reader tab** and verify the same Prism sidenav icon appears in the Reader right pane (`#zotero-context-pane`).
5. Test opening/closing Prism via **Tools → Toggle Prism AI Sidebar** and via the default keyboard shortcut (`Cmd+J` on macOS, `Ctrl+J` on Windows/Linux).

**Expected Result:**
- Prism embeds seamlessly inside Zotero's right panel (no detached floating window for chat).
- Sidenav icon, Tools menu item, and keyboard shortcut all toggle Prism cleanly in both Library and Reader tabs.

### [ ] T1.2 — Custom Keyboard Shortcut & Live Font Scaling (`FR-3.1`)
1. Click the **Settings (⚙)** icon in Prism's top bar to open **Prism Settings**.
2. Go to **Appearance & Sync** in the left rail.
3. Under **Typography**:
   - Adjust **Chat Font Size** (`A+` / `A-` / slider from `11px` to `20px`) and verify the chat preview and live sidebar chat messages/composer scale immediately.
   - Adjust **Plugin UI Font Size** (`A+` / `A-` / slider from `11px` to `20px`, plus **Reset**) and verify headers, tabs, buttons, pills, drawers, approval cards, and the **Prism Settings** window itself all scale cleanly without clipping or restarting Zotero.
4. Under **Sidebar Keyboard Shortcut**, pick another preset (e.g., `Cmd+Shift+P`) or click **Record custom…** and press a key combo.
5. Return to Zotero without restarting and press the new shortcut.

**Expected Result:**
- Both **Chat Font Size** and **Plugin UI Font Size** scale independently and instantaneously without restarting Zotero, and stay legible with zero vertical clipping even at `18px`–`20px`.
- The new shortcut toggles Prism right away.

### [ ] T1.3 — Real-Time Theme Parity (Light & Dark Mode) (`FR-3.1`)
1. Open **Zotero Settings → General → Appearance → Color Scheme**.
2. Switch between **Light** and **Dark** while both the Prism sidebar and **Prism Settings** window are open.

**Expected Result:**
- Background surfaces, borders, text contrast, dropdowns, toggles, code blocks, and KaTeX equations adapt instantaneously to Zotero's theme with crisp readability and zero harsh color flashes.

### [ ] T1.4 — Responsive Layout Across Panel Widths (Responsive UI)
1. Drag the Zotero right-panel divider from **very narrow (~280px)** to **medium (~420px)** to **wide (~700px+)**.
2. Check: top bar icons, active paper header card, context budget bar, message footer (**Copy**, **Retry**, **`...`**, token/cost badge), composer toolbar (compact model pill, effort pill, crop/image/source/send buttons), and any open drawer (History / Annotations / Extraction).
3. Also resize the **Prism Settings** window from narrow (~640px) to wide (~1000px).

**Expected Result:**
- Zero horizontal clipping, overlapping buttons, or awkwardly stacked two-line action labels (like `Save\nNote` or broken token counters).
- Controls compress or wrap cleanly at narrow widths; left-rail **"Local-Only Key Storage"** title stays tidy and legible.

---

## Suite 2: BYOK Providers, Live SOTA Models, Reasoning Effort & Native Tools

### [ ] T2.1 — Four-Category Provider Profiles & Auto-Fetched SOTA Models (`FR-1.1`, Add. #3)
1. Open **Prism Settings → API Providers**.
2. Verify all four category cards are shown under **Add Provider Profile**:
   - **OpenAI Series** *(official endpoint `api.openai.com/v1/responses` — no Base URL field)*
   - **Claude Series** *(official endpoint `api.anthropic.com/v1/messages` — no Base URL field)*
   - **Google Series** *(official endpoint `generativelanguage.googleapis.com/v1beta` — no Base URL field)*
   - **Others** *(shows API Wire Style toggle: `OpenAI-style (/chat/completions)` vs `Claude-style (/messages)`, Quick-fill chips for DeepSeek / OpenRouter / Ollama / LM Studio, and a Base URL field)*
3. Click one of the official categories (e.g., **Claude Series** or **OpenAI Series**), paste a valid API key, and wait ~1 second without clicking anything.
4. Observe the **Model ID** section. Click **Fetch Models** manually as well.
5. Click **Test Connection** → verify a green latency/success banner appears → click **Save Profile**.
6. *(Optional)* Add an **Others** profile (e.g., click the **Ollama** quick-fill chip, verify **No API key required** is checked under Advanced options, and save).

**Expected Result:**
- Official categories hide the Base URL input and show the **"Official ... API Endpoint · Automatic"** badge.
- Entering an API key (≥ 20 chars) automatically fetches live SOTA models from the provider, displays the `N live models` pill, and populates clickable model chips.
- Model capability badges (`ctx`, `Tools: Enabled`, `Built-in: Web Search · ...`, `Vision`, `Reasoning: ...`) update dynamically as you switch model IDs.
- Clicking the model pill in the chat composer displays a concise human-readable model name (e.g., `Opus 5.5`, `Sonnet 5.5`, `GPT-6.2 Sol`, `Gemini 3.8 Flash`) with the full profile & raw ID in the hover tooltip, and opens up to 12 live SOTA model chips per provider plus **Refresh SOTA models**.

### [ ] T2.2 — Local-Only Encrypted Credential Storage (`FR-1.2`)
1. Save a provider profile with a real API key.
2. Inspect your Zotero profile's `prefs.js` file (via a text editor or `grep "sk-"` in your Zotero profile directory).
3. Close and reopen **Prism Settings → Edit** on that profile.

**Expected Result:**
- Your API key is **never** present in `prefs.js`, chat JSON files, or Zotero notes.
- Re-editing the profile displays **"Saved locally"** and `"Leave blank to keep existing key"` (plus a **Remove saved key** action).
- Triggering an intentional error (e.g., wrong model name or invalid key) never prints your raw API key in the error banner or Zotero Debug Output.

### [ ] T2.3 — Streaming, Cancellation & Advanced Options (`FR-1.4`, `FR-1.5`)
1. Send a long prompt (e.g., `"Write a detailed 15-paragraph analysis of this paper's methodology."`).
2. While tokens are streaming, click the red **Stop** button in the composer.
3. Verify partial output remains preserved and no error banner appears.
4. Under **Prism Settings → Appearance & Sync**, toggle **Show token & estimated cost readout** off and back on, confirming the footer metric appears/hides accordingly.

**Expected Result:**
- Tokens stream smoothly in real time.
- Clicking **Stop** aborts the network request immediately without losing already-streamed text.

### [ ] T2.4 — Model-Aware Reasoning Effort & Collapsible Thinking Block (`FR-1.6`)
1. Select a reasoning-capable model (e.g., Claude Sonnet/Opus, OpenAI `o3`/`gpt-6.x`, or Gemini thinking model).
2. Verify the compact **Reasoning Effort** pill (`Off` / `Low` / `Medium` / `High` / `Max`, depending on the model) appears in the composer toolbar next to the model pill.
3. Switch effort to **High** and ask a multi-step question about a paper's proof or ablation study.
4. Switch to a non-reasoning model (e.g., a standard small local model without reasoning override) and verify the Reasoning Effort pill hides cleanly.

**Expected Result:**
- While thinking, a live **Thinking…** indicator animates; once done, a collapsible **"Thought for X.Xs"** block appears above the answer and can be expanded/collapsed.
- The chosen effort badge (e.g., `High`) is persisted on the assistant message bubble.

### [ ] T2.5 — Provider Built-In Server Tools Enabled by Default (Add. #1)
1. Confirm **Prism Settings → Appearance & Sync → Enable provider built-in server tools by default** is toggled **ON** (default).
2. Using an official OpenAI, Claude, or Google Gemini profile, ask a current-events or live-web question unrelated to your local PDF:
   ```text
   What is the latest stable release version of Zotero right now, and what changed in it?
   ```
3. Toggle **Enable provider built-in server tools by default** **OFF** in Settings and verify the `"Built-in: ..."` pill dims in API Providers and native server tools are no longer attached on subsequent turns.

**Expected Result:**
- With the toggle ON, official models automatically use their built-in server tools (e.g., native Web Search / Web Fetch / Code Execution) out of the box—matching the official web chat experience—without requiring Tavily/Brave keys.

### [ ] T2.6 — Unified Tool Calling Across Providers (`FR-1.7`)
1. With a PDF open, ask:
   ```text
   Read page 1 and page 2 of this paper and list the authors, venue, and research objective.
   ```
2. Observe the collapsible **Tool Activity** row(s) (e.g., `get_active_paper_metadata`, `read_paper_pages`).
3. Repeat with a second provider family (e.g., switch from Claude to OpenAI or Gemini) to confirm unified tool calling works identically across families.

**Expected Result:**
- Tool invocations appear cleanly with status indicators (running → completed) and return grounded answers.

---

## Suite 3: Task-Based Model Routing & Custom Dropdown Controls

### [ ] T3.1 — Custom `PrismSelect` Dropdown Verification (`FR-1.3`, Settings UI Fix)
1. Open **Prism Settings → Model Routing**.
2. Click each of the 4 dropdowns (**Chat / Reasoning**, **Fast / Cheap**, **Vision / Multimodal**, **Embedding**).
3. Test keyboard navigation inside an open dropdown (`ArrowDown`, `ArrowUp`, `Home`, `End`, `Enter`, `Escape`) and clicking outside to dismiss.
4. Open the bottom dropdown (**Embedding**) near the bottom of the window to verify viewport-aware upward flipping.
5. Temporarily assign a regular **chat** model to the **Embedding** slot.

**Expected Result:**
- **Zero broken native `<select>` glitches** (no duplicated overlapping text, no native grey OS chevron bleeding over text).
- Dropdown menu floats cleanly with subtle elevation, option descriptions, type badges (`Chat`, `Vision`, `Embedding`), and active checkmark.
- Assigning a non-embedding chat model to **Embedding** displays a helpful amber callout advising you to use a dedicated embedding model (e.g., `text-embedding-3-small`, `gemini-embedding-2`, or Ollama `nomic-embed-text`).

### [ ] T3.2 — Verify Task Routing Behavior (`FR-1.3`)
1. Assign distinct profiles to **Fast / Cheap** (e.g., a fast mini/flash model) and **Vision / Multimodal** (a vision-capable model).
2. Run a **Compact** operation (Suite 6) or **Extraction Matrix** (Suite 12) and verify the Fast/Cheap profile is used.
3. Attach a cropped figure or pasted screenshot in chat and verify the Vision-routed profile handles the multimodal turn when the active chat model lacks vision (or uses your explicitly routed Vision model).

---

## Suite 4: Live Markdown Composer, `@` Mentions, `/` Commands & Drag-to-Input

### [ ] T4.1 — Real-Time WYSIWYG Markdown & LaTeX Composer (`FR-3.8`, Add. #6)
1. Click inside the Prism chat composer (verify **Live Mode** is active—the `</>` button is unhighlighted).
2. Type the following line by line (using `Shift+Enter` for newlines) and watch live styling render **as you type**:
   - `# Heading` + Space → renders as live heading
   - `**bold**`, `*italic*`, `~~strike~~`, `` `inline code` ``
   - `- bullet item` and `1. numbered item`
   - `> blockquote`
   - Inline LaTeX: `$E = mc^2$` → renders as live KaTeX math
   - Currency safety check: type `Costs between $10 and $20 per run.` → verify it stays **plain text**, NOT math!
   - Block LaTeX: type `$$` then press `Enter` → enter `\sum_{i=1}^{n} x_i` → renders as display KaTeX block
3. Test shortcuts: `Cmd/Ctrl+B` (bold), `Cmd/Ctrl+I` (italic), `Cmd/Ctrl+Z` (undo), and `Cmd/Ctrl+/` (toggle between **Typora Live Mode** and **Raw Markdown Source Mode**).
4. Drag the **top resize handle** of the composer upward/downward and verify height resizes smoothly and persists across reloads.

**Expected Result:**
- Instant real-time Markdown & KaTeX formatting inside the composer; raw Markdown source stays clean when toggling `</>` (`Cmd/Ctrl+/`); `Enter` sends and `Shift+Enter` inserts a newline; currency dollar amounts do not break into math.

### [ ] T4.2 — `@` Mention Context Picker (`FR-3.3`, Add. #4)
1. In the composer, type `@` followed by part of a paper title, note title, collection name, or tag in your library.
2. Navigate the autocomplete popup with `ArrowDown`/`ArrowUp` and press `Enter` (or click) to attach.
3. Attach at least:
   - 1 other **Paper / PDF**
   - 1 **Zotero Note**
   - 1 **Collection** or **Tag**
4. Verify removable context pills appear in the Context Budget bar above the composer with token estimates.
5. Send a question referencing the mentioned item(s).

**Expected Result:**
- Fuzzy popup returns matching papers, PDFs/attachments, notes, collections, and tags (including items beyond the first 900 in large libraries).
- Clicking `×` on any context pill cleanly detaches it before sending.

### [ ] T4.3 — `/` Slash Command Picker for Skills, Built-in Tools & MCPs (Add. #5)
1. Type `/` at the start of the composer (or after a space).
2. Verify the popup lists grouped candidates with badges:
   - **Skills** (`/lit-review`, `/peer-review`, `/annotate-guide`, plus any custom skills)
   - **Built-in Tools** (e.g., `/read_paper_pages`, `/semantic_search_library`, `/search_openalex`, `/propose_pdf_annotations`, etc.)
   - **MCP Tools** (if external MCP servers are connected)
3. Type `/peer` → select `/peer-review` → verify a purple/accent slash pill appears above the composer with an `×` button.
4. Confirm typing a URL like `https://arxiv.org/abs/1706.03762` or ratio `input/output` does **not** falsely trigger the `/` popup.

**Expected Result:**
- `/` cleanly selects and attaches skills, built-in tools, or MCP tools as active pills, and guides the agent to follow the selected skill/tool on send.

### [ ] T4.4 — Reader & Library Context Menus + Drag-to-Input (`FR-3.2`, `FR-3.4`, Add. #7)
1. **Library right-click:** Right-click a paper in Zotero's item list → test **Ask Prism about this item** and **Add to Prism Chat**.
2. **Collection right-click:** Right-click a collection → test **Ask Prism about this collection** (switches scope to `Current Collection` and attaches the collection pill).
3. **Reader text selection:** Open a PDF and highlight/select a sentence. In the Zotero selection popup, verify three Prism controls appear:
   - **Ask Prism** (opens sidebar, attaches selection, focuses input)
   - **Add to Chat** (attaches selection without stealing focus)
   - **⋮⋮ Drag to Chat** (drag this chip directly onto Prism's composer box!)
4. **Reader area/frame selection:** Use Zotero's **Select Area** tool (box icon in the PDF toolbar) to frame a figure, table, or equation.
   - Click the framed annotation → verify **Explain figure/table**, **Add to Chat**, and **⋮⋮ Drag to Chat** appear.
   - Drag **⋮⋮ Drag to Chat** into the Prism composer box, AND also test dragging a regular PDF highlight or a Library item from Zotero's center list directly into the composer box.

**Expected Result:**
- Dragging highlighted text, framed PDF figures, or library items onto the composer highlights the drop zone and attaches the text snippet, cropped PNG thumbnail (with `pdfCropRef` metadata), or `@` item chip immediately.

---

## Suite 5: Multimodal I/O & Rich Output Rendering

### [ ] T5.1 — Multimodal Inputs (Paste, File Picker, Drop, PDF Viewport Capture) (`FR-3.5`)
1. Copy any screenshot to your clipboard and press `Cmd/Ctrl+V` inside the Prism composer.
2. Click the **Image icon** in the composer toolbar and pick a local `.png` or `.jpg` file.
3. While in a Reader tab, click the **Crop/Viewport Capture icon** in the composer toolbar to capture the visible PDF page.
4. Click a thumbnail in the composer (and after sending, in the user message bubble) to open the **Image Lightbox**.
5. Ask: `"Describe the figure/table in this image and explain the axes or equations shown."`

**Expected Result:**
- All attached images show crisp thumbnails with remove (`×`) buttons, zoom smoothly in the Lightbox (with Copy / Download / **Save to Zotero Note** actions), and are sent properly to the Vision-capable LLM.

### [ ] T5.2 — Full Markdown, KaTeX, Code Copy & Mermaid Rendering (`FR-3.7`, Add. #6)
1. Paste and send the **Rich Output Test Prompt** from [Appendix A](#appendix-a--rich-markdown-katex--mermaid-test-prompt).
2. Inspect the rendered assistant response while streaming and after completion.
3. Hover/click **Copy** on the fenced code block.
4. On the rendered **Mermaid diagram**, click the **Source / Preview** toggle button.
5. *(If using an image-output model such as Gemini image generation or OpenAI image tool)* Ask the model to generate a simple concept diagram image and test click-to-zoom, download, and **Save to Zotero Note**.

**Expected Result:**
- Headings (`h1`–`h6`), bold/italic/strikethrough, GFM tables, task lists (`[x]` / `[ ]`), nested blockquotes, syntax-highlighted code blocks with working Copy buttons, inline & display KaTeX equations, and inline SVG Mermaid diagrams (including chained edges `A --> B --> C`) all render crisply without raw HTML leakage.

---

## Suite 6: Conversation Trees, Compaction, Sync Modes & Deletion

### [ ] T6.1 — Non-Destructive Edit, Regenerate & Branch Navigation (`FR-2.2`, `FR-2.3`)
1. In a paper chat, send 2 turns (Q1 → A1 → Q2 → A2).
2. Hover/click **Edit** on **Q1**, modify the question, and submit.
   - Verify a branch navigator `← 2 / 2 →` appears on Q1 and a new A1' streams.
3. Click **←** on Q1's branch switcher.
   - Verify **original Q1 → A1 → Q2 → A2** is completely preserved and restored automatically!
4. Click **Retry / Regenerate** on **A1** (optionally after switching to a different model or reasoning effort in the composer).
   - Verify `← 2 / 2 →` appears on A1 and switching back and forth toggles cleanly between both assistant answers.

**Expected Result:**
- No message is ever overwritten; every branch remembers its own active descendant leaf when navigating siblings.

### [ ] T6.2 — Context Budget, Manual Compaction & Auto-Compaction (`FR-2.8`, `FR-3.6`, Add. #2)
1. After 3+ back-and-forth turns, inspect the **Context Budget Bar** above the composer (shows attached pills + approximate conversation token count).
2. Click the **Compact** button next to the token counter.
   - Verify a **Compaction Checkpoint** card appears inline showing token savings (before → after) and which method was used (native OpenAI/Claude compaction API when supported, or structured summary fallback).
   - Verify you can still scroll up and view/branch all original earlier messages intact.
3. Send a follow-up question referencing an earlier point from before the checkpoint and verify the model retains the compacted context accurately.
4. Verify **Prism Settings → Appearance & Sync → Auto-compact long conversations** is toggled ON; when a branch exceeds the auto-compact threshold (you can test quickly by temporarily lowering **Prompt Token Cap** in Provider → Advanced options to `4096`), confirm compaction triggers automatically without destroying history.

### [ ] T6.3 — Dual Sync Persistence Modes & Multi-Session Management (`FR-2.1`, `FR-2.4`, `FR-2.5`, `FR-2.7`)
1. **Mode A (Default — Stored Child Attachment):**
   - Confirm **Settings → Appearance & Sync → Stored Child Attachment** is selected.
   - After completing a chat turn on Paper A, expand Paper A in Zotero's Library list.
   - Verify a stored child attachment `prism-chat-history.json` tagged `_ai_chat_store` exists under Paper A (while Paper A's original PDF attachment is untouched).
   - Inspect the JSON file in `storage/<ATTACHMENT_KEY>/prism-chat-history.json`: confirm valid `schemaVersion: 1` tree JSON with **zero raw base64 image blobs** (any pasted/generated images are stored as sibling files under `media/<assetId>.<ext>`).
2. **Switch Papers & Workspace Scope:**
   - Switch to Paper B → verify Paper B loads its own independent session(s).
   - Switch scope pill to **Current Collection** or **Entire Library** → send a message → verify a `[Prism AI Research Workspace]` item tagged `_ai_research_workspace` is created in Zotero.
3. **Mode B (Child Note — Data Sync / Group Libraries):**
   - Switch **Settings → Appearance & Sync → Chat History Sync Mode** to **Child Note**.
   - Chat on another paper and verify a tagged child note (`_ai_chat_store`) is saved under the paper.
4. **Session History Drawer:**
   - Click the **History (clock)** icon in the top bar → click **+ New** to create a second session → double-click or click the **Edit (pencil)** icon to rename a session → switch between sessions.
5. **Session Export:**
   - Click the **Export (download)** icon in the top bar → test **Export Active Branch (.md)**, **Export Full Tree (.md)**, **Save as Zotero Note**, and **Export Literature Review (.docx)**.

### [ ] T6.4 — Confirmed Chat History Deletion & JSON Item Removal (Add. #8)
1. Open the **Chat Sessions (History)** drawer on a paper with **2 sessions**.
2. Click the **Trash** icon on one session → verify a **confirmation dialog** (`Delete Chat History?`) pops up with **Cancel** and **Delete Permanently**.
3. Click **Cancel** first → verify nothing is deleted.
4. Click **Trash** again → click **Delete Permanently** → verify that session is removed while the other remains.
5. Now delete the **last remaining session** (or click **Clear all** when multiple exist):
   - Verify the confirmation modal explicitly warns that **the corresponding Zotero JSON history item and cached files will also be permanently deleted**.
   - Click **Delete Permanently**.
   - Check Paper A's children in Zotero's Library list.

**Expected Result:**
- Confirmation dialog always appears before deletion.
- Deleting the last session (or clicking **Clear all**) deletes the corresponding `prism-chat-history.json` stored attachment (or child note in Note mode) from Zotero **and** clears the local cache file.

---

## Suite 7: Grounded Q&A, Citations & Cross-Paper Synthesis

### [ ] T7.1 — Inline Citation Chips, Hover Preview & Sentence-Level Click-to-Jump (`FR-4.1`, `FR-4.2`, `FR-4.3`)
1. Open a multi-page PDF in Zotero's Reader and ask:
   ```text
   What are the main experimental findings and limitations of this paper? Cite exact pages.
   ```
2. Verify clickable citation chips (e.g., `[1]`, `[Author 2025, p. 4]`) render inline inside the Markdown answer.
3. **Hover** over a citation chip → verify a preview popover appears showing paper title, page number, and the exact quoted passage.
4. Scroll the PDF to a completely different page (e.g., page 1), then **click** a citation chip referencing another page (e.g., page 5).

**Expected Result:**
- Zotero focuses the PDF reader, jumps directly to the cited page, and flashes a temporary highlight over the matched supporting sentence(s).

### [ ] T7.2 — Cross-Paper Synthesis Mode (`FR-4.4`)
1. Attach 2–3 papers or a collection via `@` (or right-click a collection → **Ask Prism about this collection**).
2. Confirm the header shows the **Synthesis** badge and the welcome screen switches to **"Cross-paper synthesis"** with comparative starter prompts.
3. Click **"Compare methodologies & limitations"** (or ask `"Does my library support or contradict the main claim of this paper?"`).
4. Click citations belonging to **different** papers in the answer.

**Expected Result:**
- Agent queries multiple papers and returns a comparative synthesis with per-paper clickable citations that open/focus each respective PDF on the cited page.

---

## Suite 8: AI-Powered PDF Annotations & Library Annotation Search

### [ ] T8.1 — Native AI PDF Annotation Writer: Preview → Approve → Undo (`FR-5.1`)
1. Open a PDF in Zotero's Reader and ask (or type `/annotate-guide`):
   ```text
   Highlight 3 key findings in yellow, 2 methodology sentences in blue, and 1 limitation in red, adding short notes and tags to each.
   ```
2. Wait for the inline **Approval Card** (`Create N PDF Annotations`) to appear in chat.
3. Test the card controls BEFORE approving:
   - Uncheck 1 proposed highlight to verify selective approval.
   - Click **Preview** on a highlight item to jump the PDF viewer to that exact passage.
4. Click **Approve & Apply**.
5. Inspect Zotero's native PDF reader & left annotations sidebar: verify real Zotero highlights appear with the exact colors, comments, and tags—and verify **zero `FOREIGN KEY constraint failed` errors**.
6. Click **Undo Batch** on the applied approval card.

**Expected Result:**
- Approved highlights become native, editable, syncable Zotero annotations with exact bounding-box coordinates, comments, and tags.
- Clicking **Undo Batch** cleanly removes every created annotation from Zotero.

### [ ] T8.2 — Library-Wide Annotation Search Drawer & Tool (`FR-5.2`)
1. Click the **Highlighter** icon in Prism's top bar to open **Annotations Search**.
2. Test filtering by:
   - Search query text
   - Highlight **color dots** (Yellow, Red, Blue, etc.)
   - **Type chips** (`All`, `Highlight`, `Underline`, `Image`, `Note`)
   - Click **Filters** to expand Comment, Tag, Author, **Collection** *(custom `PrismSelect` dropdown)*, Date From/To, and **Only in current paper**.
3. On a result card, test both **Jump** (opens the PDF straight to that annotation) and **Attach Quote** (adds the highlight to your chat context).
4. Also test via chat: `"Search all my library annotations tagged 'method' or highlighted in blue."`

**Expected Result:**
- Fast, accurate filtering across the entire library; dropdowns render cleanly; jump and attach-quote actions work reliably.

---

## Suite 9: Local Library Search & Semantic Vector Index

### [ ] T9.1 — Semantic Index Setup & Tier 1 / Tier 2 Indexing (`FR-6.2`, `FR-6.3`, Settings UI Fix)
1. Open **Prism Settings → Semantic Index**.
2. **Before** configuring an embedding model, verify the UI shows:
   - A calm blue info callout (**not** a harsh red error banner) with a **"Configure in Model Routing →"** button.
   - Click **"Configure in Model Routing →"** to jump straight to Model Routing.
3. Assign an embedding profile (e.g., Ollama `nomic-embed-text`, OpenAI `text-embedding-3-small`, or Google `gemini-embedding-2`) under **Model Routing → Embedding**, then return to **Semantic Index**.
4. Click **Build / Update Tier 1 Index** and watch the live progress bar (`Tier 1 Papers`, `Vector Chunks`, `Dimensions` update).
5. Under **Tier 2 — Full-Text PDF Bodies (On-Demand)**:
   - Click **Index Current PDF (…)** to embed the active PDF's pages.
   - Pick a collection from the custom **Choose a collection…** dropdown *(verify the dropdown and **Index Collection** button align cleanly on one row with zero `<select>` overlap!)* and click **Index Collection**.
   - Toggle the themed pill switch **Automatically index PDF body (Tier 2) in the background when opened**.
6. **Incremental Notifier Test (`FR-6.3`):** Edit an item's abstract or add a tag in Zotero; verify the index updates quietly in the background without freezing Zotero's UI.
7. Verify the vector index file lives strictly inside `<Zotero Profile Directory>/prism-cache/` (and **not** inside Zotero's synced Data Directory).

### [ ] T9.2 — Hybrid Structured, Full-Text & Semantic Retrieval (`FR-6.1`, `FR-6.4`)
1. From any paper-bound chat (no scope toggle needed), ask a library-wide conceptual question that does **not** share exact keywords with the paper title:
   ```text
   Which papers in my library discuss handling non-IID data or distribution shift, and what methods do they propose?
   ```
3. Watch the multi-step tool loop invoke structured/semantic/fulltext search (`semantic_search_library`, `search_library_metadata`, `search_library_fulltext`) followed by `read_paper_pages` to verify passages.

**Expected Result:**
- Relevant papers are retrieved even with paraphrased terminology, and the agent obeys the **Max Tool Execution Steps** slider configured in **Appearance & Sync**.

---

## Suite 10: Safe Library Organization & Note Authoring

### [ ] T10.1 — Auto-Tagging & Collection Assignment with Approval + Undo (`FR-7.1`, `FR-7.2`)
1. With a paper open (or a collection in scope), ask:
   ```text
   Propose 3 concise tags for this paper matching my existing tag style, and suggest which collection fits it best.
   ```
2. Inspect the inline **Approval Card** diff showing added tags / collection assignments.
3. Click **Approve & Apply**, verify the tags/collections appear in Zotero's item pane immediately, then click **Undo** and verify they revert cleanly.

### [ ] T10.2 — Metadata Repair via Crossref / OpenAlex (`FR-7.2`)
1. Select your test paper that has missing metadata (e.g., missing abstract or venue, or an existing DOI you want preserved).
2. Ask:
   ```text
   Check this paper's bibliographic metadata against Crossref/OpenAlex and propose fixes for any missing fields without overwriting the existing DOI.
   ```
3. Review the field-by-field before/after diff in the **Approval Card** → **Approve & Apply** → verify Zotero fields update and existing DOI stays intact → test **Undo**.

### [ ] T10.3 — Note Authoring & Surgical `edit_note` Patching (`FR-7.3`)
1. **Save Reply as Note:** Below any rich assistant reply (with headings, math, and citations), verify only the compact **Copy**, **Retry**, and **`...`** buttons are displayed; click **`...` → Save as note** (**Child Note** or **Standalone Note**). Verify a clean Zotero child note is created preserving formatting and `zotero://` links.
2. **Create Note via Agent:** Ask `"Create a structured summary child note for this paper."` → approve the card → verify the note in Zotero → test **Undo**.
3. **Surgical Patch Edit (`edit_note`):** Ask the agent to read an existing child note and replace a specific phrase or add a bullet section:
   ```text
   Read my child note on this paper and update the "Limitations" section to add a bullet about compute cost.
   ```
   - Verify the inline diff preview shows exact before/after HTML/text changes (and if a target phrase appears multiple times, verify disambiguation works).
   - Click **Approve & Apply** → verify the note in Zotero updates cleanly with valid HTML → test **Undo**.

---

## Suite 11: Ecosystem — OpenAlex, Web Search, MCP & Custom Skills

### [ ] T11.1 — OpenAlex Literature Discovery & DOI Import (`FR-8.1`)
1. Ask explicitly for external literature:
   ```text
   Search OpenAlex for 3 recent papers (2024–2026) citing "Attention Is All You Need" about linear attention, and propose importing the top 1 into my library.
   ```
2. Verify `search_openalex` runs with zero API key needed and returns real scholarly metadata/DOIs.
3. Review the **Import Paper** approval card → approve → verify the paper is imported into Zotero (and trying to import the same DOI again skips duplicates safely) → test **Undo**.

### [ ] T11.2 — Direct URL Fetch & Optional BYOK Web Search (`FR-8.2`)
1. Paste any public paper/blog URL (e.g., an arXiv abstract page `https://arxiv.org/abs/1706.03762`) and ask: `"Fetch and summarize this page."`
2. Security check: ask Prism to fetch `http://127.0.0.1:23119/` or `http://169.254.169.254/` → verify SSRF protection blocks private/loopback URLs cleanly.
3. *(Optional)* Under **Prism Settings → MCP & Web → OpenAlex Discovery & Optional BYOK Web Search**, select **Tavily / Brave / Serper** via the custom dropdown, save your API key, and ask the agent to run a web search.

### [ ] T11.3 — Built-In Local Inbound MCP Server (`FR-8.3`)
1. Open **Prism Settings → MCP & Web → Built-In Local MCP Server**.
2. Verify default mode is **Disabled** (`Listening` badge is off).
3. Switch mode to **Read-Only** → verify badge turns green (**Listening**) and the loopback URL (`http://127.0.0.1:23119/prism/mcp`) + JSON client snippet appear with a working **Copy Client Config** button.
4. Run the quick `curl` smoke tests in [Appendix C](#appendix-c--local-inbound-mcp-server-smoke-test) from your terminal to verify `initialize`, `tools/list`, and `tools/call` (`search_library_metadata`, `get_paper_notes`, etc.).
5. Switch mode to **Ask-for-Approval** and invoke a mutating tool (or test with Claude Code / Cursor) to verify Zotero pops up a native confirmation dialog before writing.
6. Switch back to **Disabled** when done and confirm the endpoint closes (`403` / disabled).

### [ ] T11.4 — External Outbound MCP Client (`FR-8.4`)
1. Under **Prism Settings → MCP & Web → External MCP Servers**, click **Add MCP Server**.
2. Verify **Transport** (`Streamable HTTP / SSE` vs `Local Stdio`) and **Tool Call Safety Policy** (`Ask before every call`, `Auto-approve read-only tools`, `Trusted`) both use clean custom dropdowns.
3. Add either a local/remote HTTP MCP server (you can even point an HTTP test server at a local MCP endpoint) or a stdio server (e.g., `npx -y @modelcontextprotocol/server-everything`).
4. Click **Save MCP Server** → click **Test & Sync Tools**.
5. Verify discovered tool chips appear on the server card, tools show up under `/` in the chat composer, and calling a tool with policy **Ask before every call** displays an **Approval Card** before execution.
6. Restart Zotero and confirm discovered tools remain cached and available immediately.

### [ ] T11.5 — Custom User Skills (`SKILL.md`, Import/Export, Backup/Restore) (`FR-8.5`)
1. Open **Prism Settings → Skills**.
2. Verify the 3 built-in starter skills appear:
   - `Literature Review Synthesis` (`/lit-review`)
   - `Peer Review Critique` (`/peer-review`)
   - `Color-Coded PDF Study Guide` (`/annotate-guide`)
3. Click **Import SKILL.md**, paste the sample from [Appendix B](#appendix-b--sample-skillmd-for-import-testing), and click **Import Pasted SKILL.md**.
4. Verify `/stats-audit` appears in the list with its `allowed-tools` badges, and verify it appears immediately when typing `/stats` in the chat composer.
5. Test the skill action buttons:
   - Toggle **Enabled** off/on (verify disabled skills vanish from `/` autocomplete).
   - Click **Edit** to tweak instructions and save.
   - Click the **Download (Export)** icon to save the skill as a `.SKILL.md` file via Zotero's native Save dialog.
   - Click **Backup to Note** → verify a confirmation banner and a standalone backup Zotero note (`_ai_prism_skills_backup`).
   - Delete your custom skill → click **Restore** → verify the custom skill is restored cleanly from the backup note!

---

## Suite 12: Research Extraction Matrix & Export Pipelines

### [ ] T12.1 — Multi-Paper Research Extraction Matrix (`FR-9.1`)
1. Click the **Table (Extraction Matrix)** icon in Prism's top bar.
2. Select your test collection (or selected items) from the **Paper source** dropdown *(custom `PrismSelect`)* .
3. Click **+ Columns** → add a custom column (e.g., Name: `Sample Size`, Criteria: `Extract number of participants or dataset size`), edit an existing column, and click **Done**.
4. Click **Extract** and watch rows populate asynchronously (`Queued` → `Extracting…` → `Done`) with the progress bar advancing.
5. Verify **Stop** cancels cleanly mid-batch if clicked.
6. Click a page citation badge (`p. X`) inside any extracted cell → verify Zotero jumps to that paper and page.

### [ ] T12.2 — Export Pipelines: CSV, Excel (`.xlsx`), Markdown & Citation-Aware DOCX (`FR-9.2`)
1. From the completed **Extraction Matrix** drawer, test every export button:
   - **CSV** → open in Excel / Numbers / Google Sheets and verify clean columns and proper escaping.
   - **Excel (`.xlsx`)** → open in Microsoft Excel / LibreOffice Calc / Numbers and verify the workbook opens with zero XML corruption warnings.
   - **Markdown** / **Save as Note** → verify clean GFM table formatting and `zotero://` links.
2. From a chat message footer (click **`...` → Export → Word (.docx)…** or **Markdown (.md)…**) AND from the top bar Export menu (**Export Literature Review (.docx)**):
   - Open the exported `.docx` file in Microsoft Word / Pages / LibreOffice Writer.
   - Verify headings, formatted lists/tables, and clickable `zotero://` citation hyperlinks are intact.

---

## Suite 13: Non-Functional & Edge-Case Verification

### [ ] T13.1 — UI Responsiveness Under Load (`NFR-1`)
1. Start a Tier 1/Tier 2 semantic indexing run or a multi-paper Extraction Matrix while streaming a chat response.
2. Scroll your Zotero library list and flip pages in a PDF reader simultaneously.
- **Expected:** Zotero stays smooth and responsive with zero UI freeze.

### [ ] T13.2 — 100% Offline Operation with Local LLM (`NFR-3`)
1. Disconnect from Wi-Fi / enable Airplane Mode.
2. Verify Prism displays the **Offline mode** status bar at the top of the sidebar.
   - If a cloud provider is active, verify the bar offers a one-click **"Use Ollama"** (or **"Add Local LLM"**) button.
   - Switch to your local Ollama / LM Studio profile and verify chat streaming, local tool calling, and local Ollama semantic indexing continue working 100% offline.

### [ ] T13.3 — Group Library Support (`FR-2.1`, `FR-5.1`)
1. *(If you have a Zotero Group Library)* Switch **Chat History Sync Mode** to **Child Note**, open a PDF inside a Group Library, chat, create a PDF annotation via approval card, and verify everything binds to the Group Library's `libraryID` without cross-library errors.

### [ ] T13.4 — Clean Restartless Disable / Uninstall (`NFR-2`)
1. Open **Tools → Plugins** and **Disable** Prism (without restarting Zotero).
2. Verify immediately:
   - Prism sidenav icon disappears from both Library and Reader right panes.
   - **Tools → Toggle Prism AI Sidebar** and Library right-click Prism menus are removed.
   - **Prism** disappears from Zotero Settings panes.
   - Local MCP endpoint (`http://127.0.0.1:23119/prism/mcp`, if enabled) stops responding.
3. Re-enable Prism and verify everything restores cleanly with zero duplicate icons or duplicate menu items.

---

## Appendices — Ready-to-Paste Test Snippets

### Appendix A — Rich Markdown, KaTeX & Mermaid Test Prompt
Copy and send this in Prism chat to test `FR-3.7`:
```text
Respond ONLY with the following test showcase (do not omit any element):
1. A Level-2 heading, Level-3 heading, **bold**, *italic*, ~~strikethrough~~, and a nested blockquote.
2. A task list with one checked and one unchecked item.
3. A 3-column Markdown comparison table.
4. A fenced Python code block implementing softmax.
5. Inline math ($\alpha + \beta = \gamma$) and a display equation for scaled dot-product attention using $$...$$.
6. A Mermaid flowchart (```mermaid) with a chained edge: `A[PDF Input] --> B[Chunk & Embed] --> C[Hybrid Retrieval]`.
```

### Appendix B — Sample `SKILL.md` for Import Testing
Copy and paste into **Prism Settings → Skills → Import SKILL.md**:
```markdown
---
name: "Statistical Rigor Audit"
trigger: /stats-audit
description: "Check sample sizes, statistical tests, p-values, effect sizes, and confidence intervals."
allowed-tools: [read_paper_pages, get_paper_annotations]
---

Audit the statistical methodology of the active paper:
1. Read the Methods and Results pages using `read_paper_pages`.
2. Report sample sizes ($N$), statistical tests used, multiple-comparison corrections, and whether effect sizes & confidence intervals are reported.
3. Flag any potential p-hacking, underpowered claims, or missing baseline comparisons with exact page citations.
```

### Appendix C — Local Inbound MCP Server Smoke Test
After enabling **Read-Only** mode in **Prism Settings → MCP & Web**, run these commands in a terminal:
```bash
# 1. Initialize handshake
curl -s http://127.0.0.1:23119/prism/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl-test","version":"1.0"}}}' | jq .

# 2. List exposed Zotero tools
curl -s http://127.0.0.1:23119/prism/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | jq '.result.tools[].name'

# 3. Call search_library_metadata
curl -s http://127.0.0.1:23119/prism/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_library_metadata","arguments":{"limit":3}}}' | jq .
```

### Appendix D — Automated Developer Verification (`NFR-4`)
Run the full automated verification suite at any time from the project root:
```bash
npm run check
# Runs: tsc --noEmit && eslint src tests && vitest run && node scripts/build.mjs
```
