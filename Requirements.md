# Zotero AI Research Agent Plugin — Requirements & Agile Backlog

> **Design Philosophy:** Local-first, zero-account, BYOK-only multimodal AI research assistant for **Zotero 7–10**, combining native Zotero right-panel integration, live-Markdown composition and rich Markdown/math/multimodal output, tree-structured branching conversations, grounded citations, native PDF annotation capabilities, and automatic cross-device chat synchronization via Zotero's built-in Sync and WebDAV.

---

## 1. Core Constraints & Scope

| Constraint                      | Requirement                                                                                                                                                                                                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Zero Backend / Zero Account** | No user accounts, subscriptions, telemetry, or cloud proxy servers. All LLM and embedding requests go directly from Zotero to user-configured API endpoints (cloud or local).                                                                                                                |
| **Native Sync Only**            | Paper-bound multi-session chat trees and their media assets are persisted inside standard Zotero items (a dedicated stored child attachment folder under the paper item, or child notes) so Zotero's built-in **Data Sync** or **WebDAV File Sync** handles cross-device sync automatically. |
| **Multimodal First-Class**      | Both user inputs and LLM outputs natively support multimodal content (text/Markdown, LaTeX math, images/screenshots/PDF figure crops, rendered diagrams/SVGs, generated images, and provider-supported file/audio parts).                                                                    |
| **Native Theme & UI Parity**    | The chat interface embeds directly inside Zotero's original right side panel (with a sidenav button placed after Item Notes) and dynamically mirrors Zotero's active Light, Dark, or custom theme tokens.                                                                                    |
| **Safety First**                | Every mutating agent action (PDF annotations, tags, collections, metadata edits, note updates) enforces a **Preview → Approve → Commit (with Undo)** contract.                                                                                                                               |
| **Platform Target**             | Zotero 7.0+ through Zotero 10 (Windows, macOS, Linux), built as a restartless bootstrapped XPI using standard JS Promises (no Bluebird) and modern Zotero APIs (`manifest.json`, `bootstrap.js`, `Zotero.MenuManager`).                                                                      |

---

## 2. Agile Delivery Roadmap (Vertical Slices)

Each sprint delivers a self-contained, testable `.xpi` release rather than deferring user-facing functionality until all infrastructure is complete.

| Iteration          | Goal                                                                 | Epics Included                                                                                                                                                                                                                                                           | Usable Outcome                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Sprint 1 (MVP)** | Multimodal chat with the open paper, branching history & native sync | E1 (4-Family BYOK + Reasoning Effort + Unified Tool Calling), E2 (Paper-Bound Tree Chat History, Context Compact & Sync), E3 (Native Right Panel, Adjustable Font Size, Live Markdown Composer, Markdown/Math Output & Core Multimodal I/O), E4 (Page/Passage Citations) | Open any PDF, configure OpenAI/Claude/Google/Others (OpenAI- or Claude-style) keys, adjust font size, compose with live Markdown and images, select reasoning effort when supported, compact long contexts, read rich Markdown/math/multimodal answers, edit any past message or regenerate into tree branches, jump to cited pages, and sync sessions via WebDAV or Zotero Sync. |
| **Sprint 2**       | Deep reading & native PDF superpowers                                | E1 (Task Routing), E2 (Cross-Device Tree Conflict Merging), E3 (`@` Picker + PDF Area-Crop Figures), E4 (Sentence-Level Highlighting), E5 (AI PDF Annotations & Search)                                                                                                  | Crop PDF figures/formulas directly into chat, highlight supporting claims sentence-by-sentence, let AI color-code PDF highlights, merge offline branch edits across devices, and query annotations library-wide.                                                                                                                                                                  |
| **Sprint 3**       | Full-library agent, custom skills & safe organization                | E6 (Local Semantic + Full-Text Search), E7 (Approval Cards, Library Org, Note Authoring/Editing), E8 (Custom User Skills)                                                                                                                                                | Ask questions across collections or the whole library using tool-calling across all providers, invoke custom user skills, safely clean up tags/metadata with diff previews, and author or edit Zotero notes.                                                                                                                                                                      |
| **Sprint 4**       | Ecosystem, MCP client/server & power workflows                       | E8 (OpenAlex + Built-In Local MCP Server + External MCP Client), E9 (Research Tables & Export)                                                                                                                                                                           | Search external literature via OpenAlex, connect external MCP servers into Prism, expose Zotero to Claude Code/Cursor via local MCP, and extract multi-paper comparison tables.                                                                                                                                                                                                   |

---

## 3. Detailed Functional Requirements Backlog

### Epic 1: Provider & API Key Management (BYOK)

_Goal: Connect any cloud or local LLM without accounts, using OS-backed key storage, capability-aware reasoning controls, and per-task model routing._

- **FR-1.1 Four-Category Multi-Provider Profiles** `[Sprint 1]`
  - Organize API key profiles in Plugin Settings into **four clear provider categories**, allowing multiple named profiles simultaneously:
    1. **OpenAI series** (`openai`, official `https://api.openai.com/v1` — no Base URL input needed)
    2. **Claude series** (`anthropic`, official `https://api.anthropic.com/v1` — no Base URL input needed)
    3. **Google series** (`gemini`, official `https://generativelanguage.googleapis.com/v1beta` — no Base URL input needed)
    4. **Others** (`other` — e.g., DeepSeek, OpenRouter, Groq, Ollama, LM Studio, vLLM, or custom proxies/gateways): user selects the **API wire style** (**OpenAI-style** or **Claude-style**), supplies the **Base URL**, and enters the **API key** (optional for keyless local servers such as Ollama / LM Studio).
  - Track per-model capability metadata (context window, vision/multimodal input, multimodal output such as image generation, tool calling, and supported reasoning effort levels) with sensible built-in presets plus user-editable overrides for custom endpoints.
- **FR-1.2 Secure Local Credential Storage** `[Sprint 1]`
  - Store API keys (and external MCP server auth tokens) via Mozilla/Zotero's built-in `Services.logins` encrypted credential store (`addLoginAsync`, persisted locally in `logins.json` + `key4.db` inside the Zotero profile directory).
  - **Hard Rule:** Never write API keys into `prefs.js`, Zotero notes, synced attachments, preference exports, or plaintext debug logs. Keys stay strictly local per device and are never synced.
- **FR-1.3 Task-Based Model Routing** `[Sprint 2]`
  - Allow assigning distinct models to specialized roles:
    - **Chat / Reasoning model:** Primary Q&A, literature synthesis, and agent orchestration.
    - **Fast / Cheap model:** Tagging, metadata cleanup, query rewriting, and bulk extraction.
    - **Vision / Multimodal model:** Cropped PDF figures, tables, equations, pasted screenshots, and multimodal generation.
    - **Embedding model:** Local Ollama embeddings (e.g., `nomic-embed-text`, `bge-m3`) or BYOK embedding APIs for semantic search.
- **FR-1.4 Connection Testing & Cost Guardrails** `[Sprint 1]`
  - Provide a "Test Connection" button per provider, configurable context-window/token caps, request timeouts, custom HTTP headers, and optional per-session token/cost estimation display.
- **FR-1.5 Streaming & Cancellation** `[Sprint 1]`
  - Stream responses token-by-token via SSE / Fetch streams (including incremental thinking/reasoning deltas and multimodal output parts) with an immediate **Stop/Abort** control (`AbortController`), plus retry and branch-preserving regenerate actions.
- **FR-1.6 Model-Aware Reasoning Effort Control** `[Sprint 1]`
  - When the selected model supports configurable reasoning/thinking effort, surface a compact **Reasoning Effort selector** directly inside the chat input box toolbar (and hide or omit it cleanly when the active model does not support reasoning levels).
  - Map user-selected effort levels cleanly to each provider's native API parameters:
    - **Anthropic Claude:** Extended / adaptive thinking effort levels (e.g., `Off` / `Low` / `Medium` / `High` / `Max`, or provider-appropriate thinking budget).
    - **OpenAI:** `reasoning_effort` levels supported by the selected model family (e.g., `None` / `Low` / `Medium` / `High` / `XHigh`).
    - **Google Gemini:** `thinkingLevel` / `thinkingBudget` tiers (e.g., `Off` / `Low` / `Medium` / `High`).
    - **DeepSeek / OpenRouter / OpenAI-compatible:** Provider-specific reasoning effort / thinking toggle parameters when declared by the model preset or profile override.
  - Render streamed reasoning traces in a collapsible **"Thinking"** block above the final assistant response (auto-collapsed or user-toggleable) and persist the selected `reasoningEffort` on the corresponding assistant node.
- **FR-1.7 Unified Tool Calling Across All Providers** `[Sprint 1–2]`
  - Enable native tool/function calling across **all four provider categories** (**OpenAI series**, **Claude series**, **Google series**, and **Others** in both OpenAI-style and Claude-style wire formats).
  - Define internal Zotero tools and external MCP tools through a single provider-agnostic JSON-Schema `ToolDefinition` contract, translating schemas, streamed tool calls, parallel tool invocations, and tool results cleanly to each provider's native API format (`tools`/`tool_calls` for OpenAI-style, `tools`/`tool_use`/`tool_result` blocks for Claude-style, `functionDeclarations`/`functionCall`/`functionResponse` for Google Gemini).
  - Enforce a configurable multi-step execution cap, support mid-loop cancellation via `AbortController`, and surface clear fallback errors if a specific model/local server rejects tool schemas.

---

### Epic 2: Paper-Bound Tree Chat History (Zotero Sync & WebDAV)

_Goal: Bind multi-session, tree-structured conversations directly to their corresponding papers so every session, edit branch, and media asset travels across devices via Zotero's native sync mechanisms with zero custom backend._

- **FR-2.1 Paper-Bound Storage Architecture (Dual User-Selectable Adapters)** `[Sprint 1]`
  - Every paper item owns its own persisted chat store containing **multiple independent chat sessions** for that paper.
  - Support two native Zotero persistence adapters to accommodate both WebDAV/Zotero Storage users and Data-Sync-only/Group Library users:
    - **Mode A — Dedicated Stored Child Attachment Folder (Default, Recommended for WebDAV / Zotero Storage):**
      - Create a **stored** child attachment under the parent paper item (tagged `_ai_chat_store`, MIME `application/json`, e.g. `prism-chat-history.json`) via `Zotero.Attachments.importFromBuffer`.
      - All chat history data for that paper (`prism-chat-history.json`) and any synced multimodal chat media assets (`media/<assetId>.<ext>`) live inside that child attachment's `storage/<ATTACHMENT_KEY>/` folder—bound directly to the parent paper item in Zotero while keeping the paper's PDF attachment folder untouched (avoiding re-zipping/re-uploading multi-MB PDFs on every chat turn).
      - Update files inside `storage/<ATTACHMENT_KEY>/` and explicitly mark the stored attachment item modified/dirty for Zotero File Sync so Zotero Storage or WebDAV automatically zips and syncs the attachment folder across devices. _Must always be a stored attachment—never a linked file._
    - **Mode B — Child Note Storage (For Pure Zotero Data Sync / Group Libraries):**
      - Persist the paper's chat tree in a tagged child note containing a human-readable summary plus a structured JSON payload, enabling free unlimited Zotero Data Sync and compatibility with Group Libraries (where WebDAV is unsupported).
      - Strip binary media payloads in Note mode (retaining lightweight references/metadata such as PDF page crop coordinates or asset captions) to stay within Zotero's note size limit.
- **FR-2.2 Tree-Structured Multi-Session Data Schema** `[Sprint 1]`
  - Represent each paper's chat history (`schemaVersion: 1`) as a **normalized tree of message nodes** per session so arbitrary edits and regenerations are lossless and easy to merge:
    ```json
    {
      "schemaVersion": 1,
      "paperItemKey": "ABCD1234",
      "updatedAt": 1763774400000,
      "activeSessionId": "sess-uuid-1",
      "sessions": {
        "sess-uuid-1": {
          "id": "sess-uuid-1",
          "title": "Methodology & Ablation Study",
          "scope": "paper",
          "createdAt": 1763774000000,
          "updatedAt": 1763774400000,
          "rootNodeIds": ["node-u1"],
          "activeLeafId": "node-a2",
          "nodes": {
            "node-u1": {
              "id": "node-u1",
              "parentId": null,
              "childrenIds": ["node-a1", "node-a2"],
              "activeChildIndex": 1,
              "role": "user",
              "parts": [{ "type": "markdown", "text": "Explain Eq. (3)..." }],
              "createdAt": 1763774010000
            }
          }
        }
      }
    }
    ```
  - Each `ChatNode` stores: immutable `id` (UUID), `parentId` (`null` for root turns), ordered `childrenIds`, `activeChildIndex`, `role` (`user` | `assistant` | `system`), multimodal `parts: ContentPart[]`, optional `reasoning` trace, `model`, `reasoningEffort`, `citations`, and timestamps (`createdAt`, `updatedAt`).
  - Linear conversation history sent to the LLM is derived by walking the active path from root to the selected leaf (`activeLeafId`), ensuring clean prompt construction regardless of how many branches exist.
- **FR-2.3 Non-Destructive Message Editing, Regeneration & Branch Navigation** `[Sprint 1]`
  - **Edit Any Previous User Message:** Users can click **Edit** on any previously sent user message (using the same live-Markdown + multimodal composer). Submitting an edited message creates a **new sibling `user` node** under the same `parentId` (or root list), preserves the previous branch untouched, switches the active branch to the new sibling, and generates a fresh assistant response.
  - **Regenerate Any Assistant Response:** Users can click **Regenerate** on any assistant message (optionally switching model or reasoning effort). Regeneration appends a **new sibling `assistant` node** under the same parent `user` node without overwriting earlier answers.
  - **Branch Switcher UI (`< 2 / 3 >`):** Whenever a message has sibling versions (`siblings.length > 1`), display a compact inline branch navigator (`← 2 / 3 →`) allowing instant switching between branches while restoring each branch's remembered active descendant path (`activeChildIndex`).
- **FR-2.4 Sync Safety, Media Guardrails & Rate-Limit Protection** `[Sprint 1]`
  - **Debounced Flush:** Keep active streaming state in memory/local cache and commit writes to the paper's Zotero chat attachment folder or child note only on **turn completion**, branch edit/regeneration completion, session switch, or window close—never per streaming token—to avoid WebDAV rate limits (e.g., Nutstore/InfiniCLOUD quotas) and excessive `.zip` re-uploads.
  - **250K Character Guardrail (Note Mode):** Respect Zotero's hard 250,000-character per-note sync limit. Automatically roll over into chained part notes (e.g., `Part 1`, `Part 2`) once a note exceeds ~180,000 characters.
  - **No Raw Base64 Blobs Inside JSON:** Never inline raw base64 image/audio strings inside `prism-chat-history.json`. Store PDF crops as lightweight coordinate/annotation references (`pdf_crop_ref`), and store user-pasted or model-generated binary media as compressed sibling files in `storage/<CHAT_ATT_KEY>/media/<assetId>.<ext>` referenced by `assetId` (with configurable per-asset/total size caps).
- **FR-2.5 Multi-Session & Scope Binding** `[Sprint 1–3]`
  - **Paper-Scoped Sessions:** Automatically load all chat sessions attached to the currently open PDF or selected library item; allow creating, switching, renaming, and deleting multiple sessions per paper.
  - **Collection / Library-Scoped Sessions:** Store cross-paper conversations in a dedicated standalone Zotero item (e.g., `[AI Research Workspace]` with a custom tag) using the same tree schema and referencing cited `itemKey`s so multi-paper sessions also sync natively.
- **FR-2.6 Cross-Device Tree Conflict Merging** `[Sprint 2]`
  - If two devices edit the same paper's chat store offline and produce conflicting versions, perform deterministic non-destructive merging by `session.id` and `node.id` (taking the union of sessions and tree nodes, preserving both devices' sibling branches under shared `parentId`s, and keeping the most recent `updatedAt` leaf active).
- **FR-2.7 Local Cache & Export** `[Sprint 1]`
  - Maintain a fast, non-synced local cache in the Zotero profile directory for instant session/branch switching (fully rebuildable from synced Zotero items on a new machine).
  - Support one-click export of the active branch (or full session) to a Markdown file or a clean Zotero Note.
- **FR-2.8 Context Compaction (`Compact` Checkpoint Nodes)** `[Sprint 1]`
  - Support compacting long conversation branches via a dedicated **Compact** button in the chat UI (and an optional nudge when the context budget approaches the model's token cap).
  - Clicking **Compact** summarizes the active path up to the current leaf into a structured **compaction checkpoint node** (`kind: "compaction"`, preserving key paper insights, equations/terminology, user goals, open questions, and citation anchors).
  - **Non-destructive:** All original earlier turns remain intact and scrollable in the conversation tree (and remain branchable), while subsequent LLM requests start from the compaction summary + newer messages after the checkpoint, freeing context window capacity and reducing API token spend.

---

### Epic 3: Native Zotero UI, Live Markdown & Multimodal I/O

_Goal: Embed seamlessly into Zotero's Library and Reader right-hand panel with native theming, live-Markdown composition, rich Markdown/math output rendering, and full multimodal inputs and outputs._

- **FR-3.1 Native Right-Panel Integration, Theme Sync, Font Size & Shortcuts** `[Sprint 1]`
  - Place the Prism toggle icon directly in Zotero's right-panel sidenav (`<item-pane-sidenav>`) immediately after the **Item Notes** button, rendering the chat interface inside Zotero's original right side panel (both Reader `#zotero-context-pane` and Library `#zotero-item-pane`).
  - Toggleable via the sidenav icon, `Zotero.MenuManager` menu entry, and a configurable keyboard shortcut (default `Cmd/Ctrl + J`).
  - Dynamically mirror Zotero's active Light, Dark, and custom CSS theme tokens (`--material-sidepane`, `--material-background`, `--accent-blue`, `--fill-primary`, etc.) so the plugin always matches Zotero visually in real time.
  - **Adjustable Font Size:** Provide a font size control in Prism Settings (e.g., `11px`–`20px`, default `13px`, persisted locally in `extensions.zotero.prism.fontSize`) that scales chat messages, Markdown headings/lists/code/math, and the live Markdown input composer proportionally in real time without restarting Zotero.
- **FR-3.2 Automatic Reading Context** `[Sprint 1]`
  - Inside a Reader tab, automatically detect the active parent item, attachment key, **current page number**, and visible viewport passage.
  - Provide a quick scope toggle: `This Paper` | `Current Collection` | `Entire Library`.
- **FR-3.3 `@` Mention Context Picker** `[Sprint 2]`
  - Typing `@` in the chat composer opens a fuzzy autocomplete popup to attach:
    - Specific library items, PDF attachments, and HTML web snapshots
    - Existing Zotero notes
    - Tags and Collections (injecting search/scope filters)
- **FR-3.4 Reader & Library Context Menus** `[Sprint 1–2]`
  - Register right-click and text-selection popup actions (`Ask Prism`, `Explain figure/table`, `Add to Chat`) via Zotero's official menu and reader registration APIs.
- **FR-3.5 Bidirectional Multimodal Inputs & Outputs** `[Sprint 1–2]`
  - **Multimodal Inputs:**
    - Support **clipboard-pasted images/screenshots** (`Cmd/Ctrl+V`), **drag-and-drop / file picker image uploads** (`PNG`, `JPEG`, `WebP`, `GIF`), and **PDF area annotations** (cropped figures, tables, equations rendered to PNG from the reader canvas `[Sprint 2]`), plus provider-supported PDF page / audio attachments.
    - Display attached media as crisp removable thumbnails in the composer and inline previews in sent user messages (with click-to-zoom lightbox).
  - **Multimodal Outputs:**
    - Render rich visual outputs from models seamlessly in assistant messages: **model-generated images** (from multimodal image-output models, with click-to-zoom, copy, download, and save-to-note actions), **rendered diagrams & charts** (Mermaid diagrams and sanitized inline SVGs), **LaTeX equations**, structured tables, and inline audio playback if returned by audio-capable models.
- **FR-3.6 Context Budget Inspector & Compact Control** `[Sprint 1]`
  - Display attached context pills (active paper, PDF text selections, images/media) above the input composer with approximate token counts and one-click removal so users maintain visibility and control over API spend.
  - Provide a one-click **Compact** button right alongside the context budget indicator to trigger non-destructive context compaction (`FR-2.8`) whenever a conversation grows long, visually showing before/after token savings.
- **FR-3.7 Full Markdown & Math Output Rendering** `[Sprint 1]`
  - **All LLM outputs must be rendered as sanitized Markdown** (incrementally while streaming and cleanly finalized on completion):
    - Full GitHub-Flavored Markdown (GFM): headings (`h1`–`h6`), bold/italic/strikethrough, ordered/unordered/task lists, nested blockquotes, tables, horizontal rules, links, inline code, and syntax-highlighted fenced code blocks with one-click copy buttons. You can find off-the-shelf real-time Markdown renderer rather than implementing on your own.
    - **LaTeX math** (inline `$...$` / `\(...\)` and display `$$...$$` / `\[...\]` rendered via KaTeX).
    - **Mermaid diagrams** rendered inline (with source/preview toggle) when models emit ` ```mermaid ` blocks.
    - Interactive inline citation chips (`[1]`, `[p. 4]`) embedded cleanly within Markdown prose and lists without breaking formatting.
    - Strict HTML sanitization on all rendered Markdown/SVG output to prevent XSS inside the sidebar frame.
- **FR-3.8 Real-Time Markdown Input Composer** `[Sprint 1]`
  - The chat input box (and inline edit box when editing a previous user message) must **render Markdown in real time as the user types** (WYSIWYG / Obsidian-style live preview):
    - Live visual styling for headings, bold, italic, strikethrough, inline code, fenced code blocks, bullet/numbered lists, blockquotes, links, and inline/block LaTeX math preview.
    - Smooth keyboard ergonomics: `Enter` sends, `Shift+Enter` inserts a newline, standard undo/redo, Markdown shortcuts (`Cmd/Ctrl+B`, `Cmd/Ctrl+I`, `` ` `` wrapping), and pasting images or rich/Markdown text cleanly.
    - Preserve exact canonical Markdown underneath for serialization into `ChatNode.parts` and LLM submission, with an optional toggle to inspect/edit raw Markdown syntax directly.

---

### Epic 4: Grounded Q&A & Traceable Citations

_Goal: Anchor every AI claim directly to verifiable passages in the user's primary texts._

- **FR-4.1 Interactive Inline Citation Markers** `[Sprint 1]`
  - Prompt/tool-enforce structured citation tokens carrying `(itemKey, attachmentKey, pageIndex, quoteSnippet)` and render them inline inside Markdown outputs as clickable chips (e.g., `[1]`, `[Author 2025, p. 4]`).
- **FR-4.2 Hover Evidence Preview** `[Sprint 1]`
  - Hovering a citation chip displays a popover containing the exact quoted text, paper title, and page number without navigating away from the chat.
- **FR-4.3 Click-to-Jump & Highlight** `[Sprint 1–2]`
  - **MVP (Page/Passage Level):** Clicking a citation opens or focuses the target PDF/EPUB in Zotero's reader, jumps to the referenced page, and scrolls to the matched text.
  - **Sprint 2 (Sentence Level):** Map cited quote snippets against extracted PDF.js text-layer spans to compute exact bounding-box coordinates and flash a temporary highlight directly over the supporting sentences.
- **FR-4.4 Cross-Paper Synthesis Mode** `[Sprint 3]`
  - When multiple papers or a collection are attached, support comparative queries (e.g., _"Compare methodologies and limitations across `@Collection`"_ or _"Does my library support or contradict this claim?"_) with per-paper clickable citations.

---

### Epic 5: AI-Powered PDF Annotations & Annotation Search

_Goal: Enable the agent to create native, synced Zotero PDF highlights/comments and search annotations library-wide._

- **FR-5.1 Native AI PDF Annotation Writer** `[Sprint 2]`
  - Support natural-language annotation commands (e.g., _"Highlight key findings in yellow, methods in blue, and limitations in red"_).
  - Match exact text spans in the PDF.js text layer and convert them to Zotero's native annotation `position` JSON schema (`pageIndex` + `rects`).
  - Create real Zotero `annotation` items (color, comment text, tags) attached to the PDF attachment so they remain editable in Zotero's reader and sync natively.
  - Require preview via an **Approval Card** prior to writing, paired with a one-click **Undo Batch** action.
- **FR-5.2 Library-Wide Annotation Search Tool** `[Sprint 2]`
  - Expose an agent tool and UI filter to search annotations across the entire library by highlighted text, comment body, tag, highlight color, annotation type (`highlight`, `underline`, `image`, `note`), author, parent collection, and date range (leveraging Zotero 8+ native annotation search conditions where available).

---

### Epic 6: Local Library Search & Semantic Indexing

_Goal: Provide fast, private agentic retrieval over the user's entire Zotero library without cloud indexing._

- **FR-6.1 Structured Metadata & Full-Text Search Tools** `[Sprint 3]`
  - Expose agent tools wrapping `Zotero.Search` for title, creators, year, venue, DOI, tags, collections, and Zotero's built-in full-text PDF index (`Zotero.Fulltext`).
- **FR-6.2 Local Semantic Vector Index** `[Sprint 3]`
  - Maintain a local vector index stored in the Zotero profile directory (never synced via WebDAV—rebuilt locally per device).
  - **Tier 1 (Fast, Default):** Index titles, abstracts, notes, and annotations for rapid library-wide semantic discovery.
  - **Tier 2 (On-Demand / Opt-In):** Chunk and index full-text PDF bodies for selected collections or papers as they are opened.
  - Generate embeddings via **local Ollama** or the user's configured **BYOK embedding API**.
- **FR-6.3 Incremental Sync-Aware Indexing** `[Sprint 3]`
  - Subscribe to `Zotero.Notifier` (`item` add/modify/delete events) to update embeddings incrementally in the background without freezing the UI.
- **FR-6.4 Hybrid Agentic Retrieval Loop** `[Sprint 3]`
  - Enable multi-step tool-calling loops (with a configurable max-step cap, e.g., 6–10 steps) so the agent can iteratively combine metadata filters, semantic vector hits, and targeted full-text PDF passage reads.

---

### Epic 7: Safe Library Organization & Note Authoring

_Goal: Automate Zotero library management and note-taking with strict protection against unintended edits._

- **FR-7.1 Preview-First Approval System** `[Sprint 2–3]`
  - Enforce a uniform two-phase contract on all mutating tools (`update_metadata`, `manage_tags`, `assign_collections`, `create_note`, `edit_note`, `create_annotations`):
    1. `propose()`: Returns a structured diff card rendered inline in chat showing affected items, before/after changes, and total count.
    2. `commit()` / `undo()`: Executes atomically inside `Zotero.DB.executeTransaction` only after explicit user approval, capturing reverse state for one-click Undo.
- **FR-7.2 Library Organization Tools** `[Sprint 3]`
  - Auto-tag papers based on a user-defined taxonomy or existing library tags.
  - Suggest and apply collection assignments.
  - Detect and repair missing or inconsistent metadata (e.g., venue formatting, missing DOIs/abstracts via Crossref/OpenAlex).
- **FR-7.3 Note Authoring & Surgical Editing** `[Sprint 3]`
  - **Save as Note:** Save any chat reply, comparison table, or synthesis as a child note or standalone note, preserving Markdown formatting, LaTeX math, embedded images/references, and `zotero://` citation links.
  - **Read & Edit Existing Notes:** Allow the agent to read existing notes and apply targeted patch edits (`edit_note`) with an inline diff preview and disambiguation UI if a match target appears multiple times.

---

### Epic 8: External Literature Discovery, MCP Ecosystem & Custom Skills

_Goal: Bridge the local Zotero library with external scholarly databases, external MCP servers, AI coding/writing environments, and user-extensible skills._

- **FR-8.1 OpenAlex Academic Search (No Account Needed)** `[Sprint 4]`
  - Integrate the free OpenAlex REST API to search 240M+ scholarly works outside the local library, inspect citation/reference networks, and optionally import discovered papers into Zotero via DOI (behind user approval).
  - Always prioritize the user's local library first unless external search is explicitly requested or local coverage is insufficient.
- **FR-8.2 Optional Web Fetch & Search** `[Sprint 4]`
  - Allow pasting URLs for direct text extraction, or enabling optional BYOK search providers (e.g., Tavily, Brave, Serper) for live web queries.
- **FR-8.3 Built-In Local MCP Server (Inbound — Expose Zotero)** `[Sprint 4]`
  - Register a Streamable HTTP MCP endpoint directly on Zotero's built-in local HTTP server (`Zotero.Server.Endpoints`, e.g., `http://127.0.0.1:23119/<plugin-id>/mcp`) bound strictly to loopback (`127.0.0.1`)—requiring no external Python or Node sidecar.
  - **Configurable Permission Modes:**
    - `Disabled` (default)
    - `Read-Only` (search items, read PDFs, annotations, and notes)
    - `Additive` (adds `create_note`)
    - `Ask-for-Approval` (routes mutating requests to a Zotero approval prompt)
  - Compatible with Claude Code, Cursor, Claude Desktop, and Cherry Studio.
- **FR-8.4 External MCP Client (Outbound — User-Added MCP Servers)** `[Sprint 4]`
  - Allow users to freely add, edit, enable/disable, test, and remove external **MCP servers** directly inside Prism Settings so the chat agent can call external tools alongside built-in Zotero tools (`FR-1.7`).
  - Support **Streamable HTTP / SSE** remote or local MCP endpoints (URL + optional custom headers / bearer tokens stored securely in `Services.logins`) as well as **local stdio MCP servers** (command, arguments, and environment variables where supported on desktop OS).
  - Automatically discover each connected server's tools (`tools/list`), display discovered tool lists and connection health in Settings, and enforce per-server safety policies (`Ask before every call` default, `Auto-approve read-only`, or `Trusted`) routed through Prism's Approval Card UI (`FR-7.1`).
- **FR-8.5 Extensible Custom User Skills** `[Sprint 3]`
  - Allow users to freely create, import, edit, enable/disable, and delete reusable **Skills** inside Prism Settings (compatible with Markdown + YAML frontmatter `SKILL.md` conventions: `name`, `description`, slash trigger, prompt instructions, and optional allowed tools).
  - Support invoking skills explicitly in the chat composer via `/skill-name` (with autocomplete) or letting the agent discover and load relevant enabled skills automatically based on the user's request.
  - Persist user skills cleanly in the local Zotero profile directory (with optional import/export or Zotero-note sync so power users can share or back up their skill library).

---

### Epic 9: Structured Synthesis & Export (V2 Backlog)

_Goal: Support systematic literature reviews and multi-paper structured extraction._

- **FR-9.1 Research Extraction Tables** `[Sprint 4+]`
  - Select a collection or set of papers, define custom extraction columns (e.g., _Dataset, Model Architecture, Baseline, Key Metric, Limitations_), and run batched LLM extraction with per-cell source citations.
- **FR-9.2 Export Pipelines** `[Sprint 4+]`
  - Export synthesis tables to **CSV / Excel (`.xlsx`)**.
  - Export literature review drafts to **Markdown** or **citation-aware DOCX**.

---

## 4. Non-Functional & Technical Requirements

- **NFR-1 Zero UI Blocking:** Execute PDF text extraction, Markdown/math/diagram rendering, image compression, chunking, vector similarity search, and streaming network calls asynchronously (offloading heavy compute to `ChromeWorker` / Web Workers where appropriate) so Zotero library scrolling and PDF rendering remain responsive.
- **NFR-2 Clean Restartless Lifecycle:** Track and tear down all registered DOM elements, sidenav buttons, menu items, preference panes, `Zotero.Notifier` listeners, chrome handles, and `Zotero.Server.Endpoints` handlers on plugin shutdown/uninstall with zero memory leaks and no Zotero restart required.
- **NFR-3 Graceful Offline & Failure Modes:** Surface clear, actionable error states for invalid API keys, unsupported model modalities/reasoning options, rate limits, or offline conditions; support 100% offline operation when configured with local Ollama or LM Studio endpoints.
- **NFR-4 Agile-Friendly Testing Strategy:**
  - Write unit tests (Vitest) for pure, Zotero-agnostic TypeScript modules: LLM provider, reasoning-effort, and unified tool-calling adapters (OpenAI-style, Claude-style, Google Gemini), MCP client protocol & skill frontmatter parsers, Markdown/citation/math parsers, multimodal content-part serializers, conversation tree operations (branching, editing, regeneration, context compaction checkpoints, active-path resolution, and UUID tree conflict merging), PDF text-to-citation coordinate matching, and approval-card diff generation.
  - Validate Zotero host integration iteratively via live-reload source loading (`zotero-plugin-scaffold`).

# Additional Requirements (optional)

- If the API model by default has and supports some internal tools (e.g., server tools in Claude API), please involve them by default. As such, from the user's perspective, he has the same experience as chatting with ChatGPT/Claude/Gemini on their official websites.
- Auto compact conversation tree when it gets too long (prioritize using API's inherent functions, not custom prompt unless unsupported)
- Automatically fetch all SOTA models of different models on different LLM providers.
- Introduce '@' to mention objects (e.g., files, notes, items).
- Introduce '/' to mention tools, MCPs, or skills.
- Make sure that both the input box and the message display area supports full Markdown with real-time style rendering. You must select an off-the-shelf Markdown real-time editor/renderer to implement this. Make sure that ALL basic Markdown and LaTeX math expressions are supported.
- Highlighted, framed, selected content should be draggable to the input box as context.
- If a chat history is deleted, the corresponding json item should also be deleted. Pop up a confirmation dialog before deleting.
