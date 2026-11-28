# Prism — Local-First, BYOK AI Research Assistant for Zotero

**Prism** (`zotero-prism`) is a native, zero-account, Bring-Your-Own-Key (BYOK) multimodal AI research assistant built for **Zotero 7–10**. It embeds directly into Zotero's right-hand sidebar across both the Library and Reader (PDF, EPUB, and Web Snapshots) with zero external servers, zero telemetry, and strict privacy guardrails.

📖 **Online Documentation (EN / 简体中文 / 繁體中文 / 日本語 / 한국어):** [https://lemingshen.github.io/Prism/](https://lemingshen.github.io/Prism/)  
📦 **Latest Release (`.xpi`):** [GitHub Releases](https://github.com/lemingshen/Prism/releases/latest)

---

## Key Features

### Multi-Provider BYOK & Prompt Caching
- **Four Model Families + Local LLMs:** Connect official **OpenAI**, **Claude**, **Google Gemini**, or **Others** (DeepSeek, OpenRouter, custom OpenAI/Claude-compatible gateways, and local **Ollama** / **LM Studio** / **vLLM**).
- **Task-Based Model Routing:** Assign dedicated profiles for Chat, Fast/Cheap compaction & extraction, Vision, and Embeddings.
- **Provider-Native Prompt Caching:** Automatic Anthropic `cache_control` breakpoints, OpenAI deterministic prefix caching + opaque `prompt_cache_key`, and Google Gemini implicit & explicit PDF context caching with cache-adjusted cost telemetry.
- **Free Off-the-Shelf Academic & Web Search:** Built-in zero-key discovery across OpenAlex, arXiv, Crossref, Semantic Scholar, PubMed, Wikipedia, and DuckDuckGo (plus optional Tavily / Brave / SearXNG BYOK).

### Deep Zotero Reading, Synthesis & Writing Workflows
- **Grounded Click-to-Jump Citations:** Verifiable per-paper, per-page citations that jump straight to and highlight the exact passage in Zotero's PDF, EPUB, or Web Snapshot reader.
- **Multimodal Reader Integration:** Select text, crop figures/tables/equations, drag annotations into the composer, or right-click to **Ask Prism** / **Translate with Prism**.
- **Multi-Paper Comparison & Extraction Matrix:** Select 2+ papers in Zotero to compare them in one click or extract structured citation-backed tables and export to **CSV**, **XLSX**, **Markdown**, or **DOCX**.
- **Academic Writing Copy & Export:** One-click **Copy for LaTeX / Overleaf** (`\cite[p.~4]{citekey}`), **Copy for Obsidian / Pandoc** (`[@citekey, p. 4]`), and **Copy Cited BibTeX** with automatic Better BibTeX citekey detection.
- **Safe Zotero Mutations (`Preview → Approve → Commit` + Undo):** Propose PDF highlights/notes, bibliographic metadata fixes, tag/collection organization, and OA paper imports—every write is previewed inline and atomically undoable.
- **Local Semantic Index & Global Chat Search:** Device-local Tier 1 (metadata/abstracts/notes/annotations) and Tier 2 (full-text PDF) hybrid search index plus fast search across all past paper & workspace chats.
- **MCP & Reusable Skills:** Built-in loopback MCP server exposing Zotero to external coding/research agents, external MCP client support, and customizable `/` `SKILL.md` workflows.

### Spend Transparency, Privacy & Localization
- **Local Usage & Spend Dashboard:** Track **Today / Last 7 Days / This Month** estimated API spend, prompt-cache savings, per-model breakdowns, and an optional dismissible Monthly Soft Spend Alert—stored strictly locally without ever recording prompt or paper text.
- **Local-Only Privacy Guardrail (Fail-Closed):** Protect Zotero tags (e.g., `confidential`, `unpublished`, `private`) and collections (including nested subcollections) so protected papers are blocked before any cloud chat, tool read, compaction, extraction, or embedding request—with one-click switching to a local LLM (Ollama / LM Studio).
- **6 Display Languages (100% Plugin-Wide):** Instant live switching across **English (US)**, **English (UK)**, **Simplified Chinese (CN)**, **Traditional Chinese (HK)**, **Japanese (JP)**, and **Korean (South Korea)** covering the Sidebar, Settings, Zotero menus, Reader popups, Preferences pane, and Fluent `.ftl` bundles.

---

## Privacy & Security Architecture

- **Zero Accounts & Zero Telemetry:** Prism communicates only with the LLM / search / MCP endpoints you explicitly configure.
- **OS-Encrypted Local-Only Credentials:** All API keys and MCP tokens are stored locally in Zotero's encrypted Login Manager (`Services.logins`) and **never synced** across devices or included in settings backups.
- **Native Zotero Sync for Chats Only:** Paper-bound tree chat histories sync cleanly via your existing Zotero Storage / WebDAV (Child Attachments) or Zotero Data Sync (Child Notes), while vector indices, search caches, and spend ledgers remain strictly device-local inside your Zotero Profile directory.
- **100% Offline UI:** All math (KaTeX), code highlighting, diagram rendering, icons, SVG flags, and localization packs are bundled inside the `.xpi` with zero CDN dependencies.

---

## Installation

### Requirements
- **Zotero 7.0 – 10.\*** (macOS, Windows, or Linux)

### Install from Release `.xpi`
1. Download the latest `zotero-prism-<version>.xpi` from the [GitHub Releases](https://github.com/lemingshen/Prism/releases) page.
2. Open Zotero and navigate to **Tools → Plugins** (or **Tools → Add-ons**).
3. Click the gear icon (⚙) in the top-right corner and select **Install Plugin From File…**
4. Choose the downloaded `.xpi` file and restart Zotero if prompted.
5. Open the Prism sidebar from the right-hand pane icon (or press `Cmd/Ctrl + J`) and follow the 3-step setup card to add your API key or local Ollama endpoint.

### Automatic Updates
Prism publishes Zotero-compatible `update.json` manifests (with SHA-512 verification) on every tagged release. Update in 1 click inside **Prism Settings → General Settings → About & Updates** (`Check for Updates → Install`), or let Zotero's Add-ons Manager auto-update in the background.

---

## Development

### Prerequisites
- Node.js 22 LTS (or Node.js 20+)
- npm

### Commands
```bash
# Install dependencies
npm ci

# Run TypeScript typecheck, ESLint, Vitest unit tests, and production .xpi build
npm run check

# Individual scripts
npm run typecheck
npm run lint
npm run test
npm run build        # Outputs .scaffold/build/zotero-prism-<version>.xpi & update.json
npm run build:dev    # Unminified build with source maps
npm run dev          # Start zotero-plugin-scaffold live dev server
```

### Automated Releases
1. Bump `"version"` in `package.json` and document changes under `## [X.Y.Z]` in `CHANGELOG.md`.
2. Commit and push a matching semantic version tag:
   ```bash
   git tag v1.1.0
   git push origin main v1.1.0
   ```
3. GitHub Actions (`.github/workflows/release.yml`) automatically verifies the tag, runs `npm run check`, verifies the SHA-512 hash in `update.json` (or `update-beta.json` for pre-releases), publishes the versioned GitHub Release with the `.xpi`, and updates the floating `release` manifest for Zotero auto-updates.

---

## License

MIT — see [LICENSE](./LICENSE).
