<div align="center">

<a href="https://lemingshen.github.io/Prism/">
  <img src="docs/docs/public/logo.svg" alt="Prism Logo" width="84" height="84" />
</a>

# Prism

**The local-first, BYOK multimodal AI research workspace built natively for Zotero 7–10.**

*Read papers with click-to-jump inline citations, explore interactive citation graphs, detect cross-paper contradictions & consensus, extract multi-paper matrices, automate Zotero annotations safely, and export straight to LaTeX or Obsidian — with zero external accounts and zero telemetry.*

<p>
  <a href="https://github.com/lemingshen/Prism/releases/latest">
    <img src="https://img.shields.io/github/v/release/lemingshen/Prism?style=flat-square&color=4072E5&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/lemingshen/Prism/releases">
    <img src="https://img.shields.io/github/downloads/lemingshen/Prism/total?style=flat-square&color=10B981&label=Downloads" alt="Total Downloads" />
  </a>
  <a href="https://github.com/lemingshen/Prism/stargazers">
    <img src="https://img.shields.io/github/stars/lemingshen/Prism?style=flat-square&color=F59E0B&label=Stars" alt="GitHub Stars" />
  </a>
  <img src="https://img.shields.io/badge/Zotero-7.0%20--%2010.*-CC2936?style=flat-square" alt="Zotero 7–10 Compatible" />
  <a href="https://github.com/lemingshen/Prism/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/lemingshen/Prism/ci.yml?style=flat-square&label=CI" alt="CI Status" />
  </a>
  <a href="https://github.com/syt2/zotero-addons">
    <img src="https://img.shields.io/badge/Zotero%20Add--on%20Market-Listed-0EA5E9?style=flat-square" alt="Listed in Zotero Add-on Market" />
  </a>
  <a href="https://zotero-chinese.com/plugins/">
    <img src="https://zotero-chinese.com/badges/listed.svg" alt="Zotero 中文社区 · 已收录" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/lemingshen/Prism?style=flat-square&color=6366F1" alt="MIT License" />
  </a>
  <a href="https://buymeacoffee.com/lemingshen">
    <img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-Support-FFDD00?style=flat-square&logo=buy-me-a-coffee&logoColor=000000" alt="Buy Me a Coffee" />
  </a>
</p>

<p>
  <a href="https://github.com/lemingshen/Prism/releases/latest"><strong>⬇ Download Latest .xpi</strong></a>
  &nbsp;·&nbsp;
  <a href="https://lemingshen.github.io/Prism/"><strong>📖 Documentation</strong></a>
  &nbsp;·&nbsp;
  <a href="./CHANGELOG.md"><strong>📋 Changelog</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/lemingshen/Prism/issues"><strong>💬 Feedback & Issues</strong></a>
  &nbsp;·&nbsp;
  <a href="#-support-prism"><strong>☕ Buy Me a Coffee</strong></a>
</p>

<p>
  <sub>
    Docs in 5 Languages:
    <a href="https://lemingshen.github.io/Prism/">English</a> ·
    <a href="https://lemingshen.github.io/Prism/zh-CN/">简体中文</a> ·
    <a href="https://lemingshen.github.io/Prism/zh-HK/">繁體中文</a> ·
    <a href="https://lemingshen.github.io/Prism/ja-JP/">日本語</a> ·
    <a href="https://lemingshen.github.io/Prism/ko-KR/">한국어</a>
  </sub>
</p>

<br />

<img src="docs/docs/public/images/hero-showcase.jpg" alt="Prism sidebar inside Zotero Reader with grounded inline citations" width="100%" />

<p><sub><em>Prism embedded natively in Zotero's right-hand sidebar — supporting PDFs, EPUBs, Web Snapshots, Light & Dark themes, and 6 UI languages.</em></sub></p>

</div>

---

## ✨ Why Researchers Choose Prism

| | Pillar | What Makes Prism Different |
| :-: | :--- | :--- |
| 🎯 | **Verifiable Grounded Reading** | Inline numbered Zotero badges (`1`, `2`, …) with hover preview cards and **centered click-to-jump flashing highlights** across PDFs, EPUBs, and Web Snapshots — paired with distinct **inline link-chain icon chips** for external web/arXiv sources synced to the bottom `SOURCES` list. |
| 🔑 | **True BYOK & 100% Local LLMs** | Zero subscriptions, zero proxy servers, zero markups. Connect **OpenAI**, **Claude**, **Google Gemini**, **DeepSeek**, **OpenRouter**, custom gateways, or completely offline **Ollama / LM Studio / vLLM** — with native prompt caching built in. |
| 🛡️ | **Safe Agentic Zotero Control** | Ask Prism to highlight key passages, fix metadata, tag/sort collections, or import open-access papers. Every library edit follows **`Preview → Approve → Commit`** with atomic **1-click Undo**. |
| 🔒 | **Privacy-First & Native Sync** | **Fail-closed Local-Only Privacy Guardrail** blocks cloud requests for confidential/unpublished tags & collections. Chat histories and attachments sync via your own **Zotero Storage / WebDAV**, while API keys stay OS-encrypted on-device. |

---

## 📸 Visual Tour

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/citations-hover-jump.jpg" alt="Grounded Click-to-Jump Citations" width="100%" />
      <p><strong>🎯 Click-to-Jump Inline Citations</strong><br />
      Hover any numbered badge to inspect the author-year, page number, and verbatim quote; click to jump directly to and highlight the centered passage in Zotero Reader.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/reader-crop-and-popup.png" alt="Multimodal Figure Cropping and Reader Popup" width="100%" />
      <p><strong>🖼️ Multimodal Figure Cropping & Reader Popups</strong><br />
      Crop figures, tables, or equations straight from a PDF into chat, drag annotations into the composer, or select text to <strong>Ask Prism</strong> / <strong>Explain</strong> / <strong>Translate with Prism</strong>.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/bilingual-read.png" alt="Page-Synced Bilingual PDF Reading Companion with Zero AI Tokens" width="100%" />
      <p><strong>🌐 Page-Synced Bilingual PDF Companion (<code>/bilingual-read</code>)</strong><br />
      Click the Context Bar <strong><code>Bilingual</code></strong> pill to read any PDF synchronously with <strong>0 AI tokens</strong> (free Google / Bing / MyMemory, BYOK DeepL / Azure / Google Cloud, or 100% offline local LibreTranslate) — featuring geometry-aware academic paragraph segmentation, isolated figure captions, offline <strong>KaTeX</strong> formula protection, <code>&lt; 10 ms</code> local disk cache, click-to-highlight PDF jumps, and seamless switching alongside <strong>Chat</strong> &amp; <strong>Code Repo</strong>.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/code-bridge.png" alt="Paper to Code Repository Companion Card with Hyperparameter Audit and Verified Source Lines" width="100%" />
      <p><strong>🧬 Paper ↔ Code Repository Companion (<code>/code-bridge</code>)</strong><br />
      Automatically discovers official <strong>GitHub, GitLab, Hugging Face, Codeberg &amp; Bitbucket</strong> repositories from PDF links, project pages, and paper registries (zero API keys) — opening in its own <strong>dedicated Code Repo sidebar panel</strong> alongside <strong>Chat</strong> and <strong>Bilingual Read</strong> (instant cached reuse, zero chat clutter) with verified <code>#L</code> source lines, a 3-column <strong>Paper vs. Code Hyperparameter Audit</strong>, offline <strong>Code Explorer</strong>, and <strong>Reproducibility</strong> checklist.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/deep-research.png" alt="Hybrid Zotero and Open Academic Web Autonomous Deep Research Report" width="100%" />
      <p><strong>🔎 Hybrid Autonomous Deep Research (<code>/deep-research</code>)</strong><br />
      Combines your private Zotero PDF library (Tier 1 + Tier 2 Semantic Index) with zero-key <strong>OpenAlex, arXiv, Semantic Scholar, PubMed &amp; Crossref</strong> — featuring editable 4–7 sub-question plans, <strong>Report · Evidence Ledger · Discovered Papers</strong> tabs, clickable green <code>[N]</code> PDF jumps + circular web chips, atomic <strong>1-Click Batch Import (+ Undo)</strong>, academic exports, and fail-closed <code>Zotero Library Only</code> privacy protection.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/multimodal-interaction-generation-2.png" alt="Offline Interactive Grouped Bar Chart from Paper Table" width="100%" />
      <p><strong>📉 Interactive Offline Paper Charts &amp; Diagrams</strong><br />
      Turn paper tables and quantitative results into crisp offline grouped bar/line/scatter charts, Mermaid &amp; Graphviz diagrams, and Code Execution plots directly inside the sidebar — with Zoom gallery, Save to Note, SVG export, and Light/Dark theme fidelity.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/citation-graph.png" alt="Interactive Citation and Related-Work Graph Window" width="100%" />
      <p><strong>🕸️ Interactive Citation &amp; Related-Work Graph</strong><br />
      Explore both <strong>References (what a paper cites)</strong> and <strong>Cited By (papers citing it)</strong> plus co-citation clusters across <strong>OpenAlex + Crossref + OpenCitations + Semantic Scholar</strong> (or 100% offline Local Library mode) on an offline <strong>Cytoscape.js</strong> canvas with <strong>Citation Flow</strong> (Dagre), <strong>Force Cluster</strong> (<code>d3-force</code>), and <strong>Timeline</strong> layouts, split Inspector sections, and 1-click OA import.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/contradiction-radar.png" alt="Cross-Paper Contradiction and Consensus Radar" width="100%" />
      <p><strong>📡 Contradiction &amp; Consensus Radar</strong><br />
      Synthesize 2–30 papers into collapsible <strong>Direct Contradiction</strong>, <strong>Conditional Divergence</strong>, and <strong>Consensus</strong> cards with strict <code>100% grounded</code> verbatim PDF page jumps and 1-click Related Work / Discussion drafts.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/extraction-matrix.png" alt="Standalone Research Extraction Matrix" width="100%" />
      <p><strong>📊 Research Extraction Matrix</strong><br />
      Select multiple papers to extract structured, citation-backed comparison tables in a dedicated window — with 1-click <strong>Plot Benchmark Frontier</strong> (0-LLM) handoff and <strong>CSV, Excel (.xlsx), Markdown, Word (.docx), or Zotero Notes</strong> export.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/benchmark-explorer.png" alt="Standalone SOTA and Pareto Benchmark Explorer" width="100%" />
      <p><strong>📈 Live SOTA &amp; Pareto Benchmark Explorer (<code>/benchmark</code>)</strong><br />
      Extract quantitative tables from 1–40 Zotero papers (or convert any Research Extraction Matrix with <strong>0 LLM calls</strong>) into interactive SOTA timelines, 2D Pareto trade-off frontiers, and grouped box/bar plots with PDF table jumps and offline SVG/PNG/CSV/Matplotlib/PGFPlots exports.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/math-audit-card.png" alt="Quantitative Math and Table Audit Card" width="100%" />
      <p><strong>🧮 Math &amp; Table Audit (<code>/audit-numbers</code>)</strong><br />
      Audit reported table averages, relative vs. absolute <code>%</code> gains, dataset split sums, and F1 harmonic mean via Code Execution + Prism's offline deterministic arithmetic engine — with a clickable 3-column KPI scoreboard, adaptive <code>Reported / Computed</code> rows, and verified <code>[p. N]</code> PDF jumps.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/toy-repro-lab.png" alt="One-Click Toy Reproduction Lab Jupyter Notebook Card" width="100%" />
      <p><strong>🧪 One-Click Toy Reproduction Lab (<code>/toy-repro</code> <code>.ipynb</code>)</strong><br />
      Synthesize a strictly valid <code>nbformat: 4</code> synthetic Jupyter Notebook implementing a paper's core equation or algorithm — automatically test-run and auto-repaired in Code Execution with inline sanity-check plots, cell-by-cell preview, and atomic <strong>Save to Zotero</strong>.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/xray-lens.png" alt="Zotero PDF Reader X-Ray Explain and Explain with Prism Menu" width="100%" />
      <p><strong>🔬 Equation &amp; Figure X-Ray Lens (<code>/xray</code>)</strong><br />
      Crop any equation or figure in Zotero PDF Reader to inspect KaTeX symbol definitions traced back to their defining PDF pages, interactive figure callout pins, or jump straight into <strong><code>Find in Code</code></strong>.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/selection-explain-drawer.png" alt="In-Chat Quote, Explain, and Side Question Selection Popover" width="100%" />
      <p><strong>💬 Selection Popover (<code>Quote</code> · <code>Explain</code> · <code>Side Question</code>)</strong><br />
      Highlight any assistant sentence, translated phrase, or KaTeX equation to quote cleanly, get an intuitive plain-language explanation, or open an ephemeral Side Question drawer without polluting your main thread.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/library-prism-actions.png" alt="Library Prism Actions Right-Click Menu" width="100%" />
      <p><strong>⚡ One-Click Library <code>Prism Actions ▸</code> &amp; Paper Triage</strong><br />
      Right-click any paper or multi-selection to <em>Summarize</em>, <em>Create Presentation Slides</em>, <em>Build SOTA Benchmark Explorer</em>, <em>Audit Paper Math &amp; Tables</em>, <em>Toy Reproduction Lab (.ipynb)</em>, <em>Explore Official Code Repo</em>, <em>Triage Selected Papers</em> (1–20 imports in one unified Approval Card), <em>Highlights to Research Outline</em>, <em>Open Citation Graph</em>, <em>Find Consensus &amp; Contradictions</em>, <em>Compare Papers</em>, <em>Auto-Tag</em>, <em>Fix Metadata</em>, or run custom workflows.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/approval-card.png" alt="Preview Approve Commit Approval Card" width="100%" />
      <p><strong>✅ Preview → Approve → Commit (+ Undo)</strong><br />
      Review every proposed PDF annotation, tag, collection move, or metadata fix inline before it touches your library — and roll back any batch in one click.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/slides-studio-figure-detect.png" alt="Paper-to-Slides and Journal Club Studio Workspace with Auto-Detected Figures" width="100%" />
      <p><strong>🎞️ Standalone Paper-to-Slides &amp; Journal Club Studio</strong><br />
      Comprehensive standalone 16:9 studio (launchable from Zotero's <strong>Tools</strong> menu) featuring an in-studio Library Paper Picker, <strong>12 academic layouts</strong> (including native vector <strong>Data Charts</strong>), <strong>6 editorial themes + 8 custom brand accents</strong>, <strong>Audience Tone &amp; Visual Density</strong> calibration, true <strong>960×540 WYSIWYG scaling</strong> with live Visual Balance telemetry, interactive <strong>Plan-First Storyboard review</strong>, <strong>Slides/Outline</strong> rail &amp; <strong>Light-Table Grid Sorter</strong>, direct inline editing, <strong>PPTEval</strong> diagnostics, Keynote-style <strong>Presenter View</strong>, and 100% offline native OMML <code>.pptx</code> / Beamer / Marp / Talk Script exports.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/slides-studio-agent-trace.png" alt="Slides Studio Deep Studio Agent Multi-Pass Reasoning and Critique Trace" width="100%" />
      <p><strong>🧠 Autonomous Tool-Using Deep Studio Agent</strong><br />
      Builds a verified <strong>Evidence Ledger</strong> during planning, inspects PDF figures with Vision, audits 960×540 visual overflow during self-critique, and chats inside the editor with live PDF inspection &amp; figure-detection tools (<code>inspect_pdf_pages</code>, <code>detect_figures_on_page</code>, <code>render_page_for_vision</code>) plus per-turn Undo.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/field-pulse.png" alt="Standalone Weekly Field Pulse Personalized New-Paper Radar Studio" width="100%" />
      <p><strong>🛰️ Weekly Field Pulse — Personalized New-Paper Radar (<code>/pulse</code>)</strong><br />
      Zero-API-key radar tailored to <strong>1–5 watched Zotero collections</strong> using local research fingerprints, <strong>Tier 1 Semantic Centroids</strong> with Rocchio online taste learning, forward-citation tracking (<code>Cites your library</code>), focus presets &amp; weight sliders, Boost/Muted topics, Followed Authors, live <strong>OpenAlex + arXiv + Semantic Scholar + PubMed</strong> status pills, explainable score breakdowns, and atomic 1-click <strong>Import to Zotero</strong>.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/research-canvas.png" alt="Standalone Spatial Research Canvas Whiteboard inside Zotero" width="100%" />
      <p><strong>🗺️ Spatial Research Canvas Whiteboard (<code>/canvas</code>)</strong><br />
      Smooth <strong>60fps viewport-culled 2D whiteboard</strong> natively inside Zotero with a slide-over Library drawer (<code>On board</code> deduplication badges), live-linked Paper, Quote, Figure, Markdown+KaTeX Note &amp; Frame cards, curved directional semantic arrows, <strong><code>AI Auto-Cluster</code></strong>, <strong><code>Synthesize Selected Region</code></strong>, <code>⌘F</code> Quick-Find, interactive Minimap, conflict-free Zotero Sync, and lossless <strong>Obsidian <code>.canvas</code></strong> import/export.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/privacy-guardrail.png" alt="Local-Only Privacy Guardrail" width="100%" />
      <p><strong>🔐 Fail-Closed Local-Only Privacy Guardrail</strong><br />
      Mark sensitive tags (e.g. <code>unpublished</code>, <code>confidential</code>) or collections as local-only. Prism blocks cloud calls before they leave Zotero and offers 1-click switching to local Ollama / LM Studio.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/spend-dashboard.png" alt="Local Spend and Prompt-Cache Dashboard" width="100%" />
      <p><strong>💰 Local Spend & Prompt-Cache Dashboard</strong><br />
      Monitor Today / 7-Day / Monthly API cost estimates, Anthropic/OpenAI/Gemini cache savings, per-model breakdowns, and soft spend alerts — stored strictly on your machine.</p>
    </td>
  </tr>
</table>

<details>
<summary><strong>📷 Explore More Screenshots (Slides Setup, X-Ray &amp; Explain, Providers, Routing, Skills, MCP &amp; History)</strong></summary>
<br />
<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/queue-tray-streaming.png" alt="Queue Tray While Streaming Responses" width="100%" />
      <p><strong>Message Queue Tray While Streaming</strong> — Queue follow-up questions while Prism streams a response, reorder or edit queued prompts inline, or switch to Interrupt mode.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/annotation-search.png" alt="Paper Annotations Drawer with Color, Type, and Tag Filters" width="100%" />
      <p><strong>Paper Annotations Drawer</strong> — Filter PDF highlights, underlines, notes, and image crops by 8 Zotero colors, tags, or dates, then jump to the PDF or attach to chat in one click.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/slides-studio-workspace.png" alt="Slides Studio Presets, Themes, and Deep Studio Agent Setup" width="100%" />
      <p><strong>Standalone Slides Studio Home Hub</strong> — Search &amp; pick 1–5 Zotero papers directly inside the studio, choose from 3 Talk Presets, <strong>6 visual themes + 8 custom accents</strong>, Audience Tone &amp; Visual Density, model &amp; reasoning effort, optional <strong>Storyboard Plan Review</strong>, and manage a searchable Saved Decks Library.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/agent-clarification-card.png" alt="Interactive Quick Clarification Card" width="100%" />
      <p><strong>Interactive Quick Clarification Card</strong> — On open-ended workflows, Prism pauses inline with tabbed questions and recommended defaults before modifying your library.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/select-model-provider.png" alt="Multi-Provider Setup" width="100%" />
      <p><strong>Multi-Provider BYOK Setup</strong> — Live-fetched models across OpenAI, Claude, Gemini, DeepSeek, OpenRouter & Ollama.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/model-routing.png" alt="Task-Based Model Routing" width="100%" />
      <p><strong>Task-Based Model Routing</strong> — Route Chat, Fast compaction/extraction, Vision, Image Gen, and Embeddings to separate models.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/skills.png" alt="Reusable Slash Skills" width="100%" />
      <p><strong>Reusable <code>/</code> Skills</strong> — Built-in & custom <code>SKILL.md</code> research workflows (<code>/summarize</code>, <code>/translate</code>, <code>/peer-review</code>, <code>/lit-review</code>, and more).</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/configure-local-remote-MCP.png" alt="Built-in and External MCP Integration" width="100%" />
      <p><strong>Bidirectional MCP, Quick Templates &amp; Web AI Handoff</strong> — Connect Claude Desktop, Claude Code, Cursor, OpenAI Codex, or Gemini CLI via 1-click loopback snippets, add External MCP servers from 9 Quick Templates (Notion, Linear, Figma, TickTick, GitHub, Obsidian…) with OAuth 2.1 browser sign-in &amp; inline chat reconnect, or send papers to ChatGPT/Claude/Gemini web.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/multimodal-interaction-generation-1.png" alt="Inline Multimodal Generation and Diagrams" width="100%" />
      <p><strong>Inline Multimodal Generation &amp; Diagrams</strong> — Generate images, Mermaid &amp; Graphviz diagrams, KaTeX math, and Code Execution plots directly inline — 100% offline.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/semantic-index.png" alt="Local Tier 1 and Tier 2 Semantic Vector Index Settings" width="100%" />
      <p><strong>Local Tier 1 &amp; Tier 2 Semantic Index</strong> — Fast on-device metadata &amp; full-text PDF vector search powering Deep Research, Weekly Field Pulse, Research Canvas clustering, and semantic Q&amp;A.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/academic-copy-menu.png" alt="Academic Copy for LaTeX, Obsidian, and BibTeX" width="100%" />
      <p><strong>Academic Writing Copy Formats</strong> — One-click <strong>LaTeX / Overleaf</strong>, <strong>Obsidian / Pandoc</strong>, <strong>Cited BibTeX</strong> (with Better BibTeX citekeys), and Plain Text.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/docs/public/images/chat-history.png" alt="Global Chat History and Multi-Device Sync" width="100%" />
      <p><strong>Global Chat History & Multi-Device Sync</strong> — Full-text search across every past paper & workspace session with tree branching and native Zotero Sync.</p>
    </td>
  </tr>
</table>
</details>

---

## 🧩 Full Feature Highlights

### 🧠 Multi-Provider BYOK, Routing & Caching
- **Any Model You Want & Pinned Quick-Switch Strip:** Official **OpenAI**, **Anthropic Claude**, **Google Gemini**, **DeepSeek**, **OpenRouter**, custom OpenAI/Claude-compatible endpoints, plus offline **Ollama**, **LM Studio**, and **vLLM** — with flexible per-provider model curation and up to **4 starred favorite routes** rendered as 1-click quick-switch pills (`Local`, `Fast`, `Deep`, `Vision`) directly in the composer footer.
- **Provider-Native Prompt Caching:** Automatic Anthropic `cache_control` breakpoints, OpenAI deterministic prefix layout + `prompt_cache_key`, and Google Gemini implicit & explicit PDF context caching — slashing repeat reading costs by up to 80–90%.
- **Native Code Execution, Sandbox Mounting & File Cards:** Run Python/Bash directly inside OpenAI, Claude, and Gemini sandboxes with automatic mounting of uploaded CSV, Excel, Parquet, or ZIP datasets — rendering collapsible code & console output, inline plots, and downloadable file cards with one-click **`Save to Zotero`** (via `Preview → Approve → Commit` + Undo).
- **Free Zero-Key Academic Search:** Built-in discovery across **OpenAlex**, **arXiv**, **Crossref**, **Semantic Scholar**, **PubMed**, **Wikipedia**, and **DuckDuckGo** (plus optional Tavily / Brave / SearXNG BYOK).
- **Queued, Concurrent & Resilient Streaming:** Queue follow-up prompts while Prism streams (reorder, edit, pause, or send immediately) or switch to *Send Now* mode. Non-blocking async loading and coalesced stream updates keep Zotero smooth across rapid paper switches and concurrent multi-chat streams, with automatic recovery from transient mid-stream connection drops.

### 📚 Deep Reading, Synthesis, Graph & Academic Writing
- **Unified 3-Mode Sidebar Workspace (`Chat` / `Bilingual` / `Code Repo`):** Switch cleanly between normal **Chat**, the **Page-Synced Bilingual PDF Companion**, and the dedicated **Code Repo** workspace via Context Bar pills without window conflicts or duplicate chat clutter. In-flight Chat streams, Bilingual page translations, and Code Repo analyses keep running safely in the background with subtle live status dots, PDF Reader selection actions (**Ask Prism**, **Explain**, **Translate**, **X-Ray Explain**) automatically switch back to **Chat**, and cancelled empty assistant placeholders are automatically pruned.
- **Page-Synced Bilingual PDF Reading Companion (`/bilingual-read`):** Click the **`Bilingual`** pill in the Context Bar (or launch via **`Studios ▾`**, `⌘K`, or `/bilingual-read`) to read any open PDF synchronously page-by-page (`Page N / M`, 350 ms debounced scroll sync + immediate `AbortController` cancellation + optional 1-page lookahead prefetch) using **dedicated non-AI Machine Translation APIs** by default (**0 AI tokens**): zero-key **Google Translate (Free)** (default, with automatic **Bing Translator** failover and **MyMemory** support), optional OS-encrypted BYOK **DeepL** (`:fx` Free & Pro auto-detected), **Azure / Bing Translator API**, **Google Cloud Translation v2**, or **100% offline local LibreTranslate**. Uses **geometry-aware PDF layout analysis** directly on PDF.js coordinates & graphics boxes to strip running conference/author headers, footers, page numbers, ACM/IEEE copyright/DOI blocks, rotated arXiv stamps, embedded figure diagram callouts, `Algorithm N:` pseudocode blocks, and broken-`ToUnicode`-CMap font gibberish while strictly isolating `Figure`/`Table` captions, detaching bottom footnotes, stitching cross-column paragraphs cleanly in true 2-column reading order, splitting zero-parskip indented paragraphs, rejoining hyphenated wraps, and shielding inline/display LaTeX & code spans for crisp **offline KaTeX** rendering. Persists translated pages on disk (`prism-cache/translations/`) for `< 10 ms` instant revisits, remembers your selected toolbar target language, supports **Bilingual** & **Clean** view modes, lets you **click any translated paragraph to jump & flash-highlight the original PDF passage**, pops up **`Explain`** (ephemeral Side Question Drawer) / **`Ask in Chat`** / **`Copy`** on text selection, exports 100% offline to side-by-side **Markdown (`.md`)** & **Standalone HTML (`.html`)**, and enforces **fail-closed Privacy Guardrails** (blocking all cloud translation APIs on protected PDFs with 1-click local LibreTranslate or local LLM fallback).
- **Interactive Citation & Related-Work Graph Window:** Launch a dedicated interactive graph from the toolbar, `/graph`, Library right-click (**Prism Actions ▸ Open Citation Graph**), or Collection right-click seeded with 1–10 papers or a collection. Powered offline by **Cytoscape.js**, **Dagre**, and **`d3-force`**, with per-direction multi-source backfill (**OpenAlex + Crossref + OpenCitations + Semantic Scholar**, 7-day local cache) and direction-balanced pruning so both **References (what the paper cites)** and **Cited By (papers citing it)** stay balanced and visible (or **100% offline Local Library Only** mode auto-enforced by Privacy Guardrails). Switch smoothly between **Citation Flow** (References ← Seed → Cited By), **Force Cluster**, and **Timeline (Year)** layouts with color-coded directional arrows, live direction counts, split **References / Cited By** Inspector sections, cached Prism Briefs, marquee lasso selection, and 1-click **Compare in Prism**, **Extraction Matrix**, and atomic **Import to Zotero** (with OA PDF & Undo).
- **Cross-Paper Contradiction & Consensus Radar:** Synthesize 2–30 papers or an entire collection (`/contradictions`, Library/Collection right-click, or **Detect Contradictions** inside the Extraction Matrix) into collapsible **Direct Contradiction**, **Conditional Divergence**, and **Consensus** cards backed by strict verbatim PDF page-citation verification, clickable page-jump chips, 1-click **Draft Related Work / Discussion** paragraphs (with Overleaf LaTeX, Obsidian/Pandoc, BibTeX & Markdown copy), `.md` / `.docx` / Zotero Note export, and cross-device chat sync.
- **Persistent Prism Brief in Zotero's Item Info Pane:** A native collapsible card right inside Zotero's right-hand Item Info pane summarizing **Problem**, **Method**, **Key Results**, and **Limitations** — synced across devices via Zotero Data Sync with stale-PDF detection, 1-click **`Ask Follow-Up in Prism`**, and fail-closed Privacy Guardrails.
- **Automatic Vision OCR & Selectable Embedded PDF Text:** Detects scanned or garbled-math PDFs automatically (`< 5 ms`), transcribes pages into cached Markdown + LaTeX via your cloud or local Vision model (with pause/resume & cost preview), and embeds an invisible, selectable, copyable Unicode text layer directly into the PDF across 14+ scripts (Latin, CJK, vertical Japanese, Korean, Cyrillic, Greek, Devanagari, Thai, and RTL Arabic/Hebrew BiDi) so native Zotero highlighting and citation jumps work seamlessly.
- **Quick Command Palette (`⌘K` / `Ctrl+K`), Message Pinning & Chat Outline:** Launch any `/` skill, model route, reasoning effort, standalone tool, recent session, or Settings tab from a fast fuzzy-search modal (`< 50 ms`). Star key assistant takeaways (`★`) and jump instantly across long 30-turn chats via the header **Chat Outline / Pinned Findings** popover (synced conflict-free across devices).
- **Interactive Equation & Figure "X-Ray" Lens (`/xray` & Reader `X-Ray Explain`):** Crop any equation or architecture/results figure in Zotero PDF Reader → click **`X-Ray Explain`** (or click **`X-Ray`** on an attached composer crop, or run **`/xray`** on selected text with graceful text-only fallback). Prism routes the crop to your **`Vision`** model while tracing symbol and module definitions across preceding PDF pages via the 4-pass highlight matcher, rendering an interactive synced card (expandable in the **Visual Preview** split studio) with crisp **KaTeX + `Copy LaTeX`**, clickable symbol chips with verbatim quotes and verified **`[p. N]` PDF jump buttons**, toggleable **numbered figure callout pins**, *"why this exists / what breaks if removed"* intuition, fail-closed **Local-Only Privacy Guardrails** (with 1-click local vision fallback), and 1-click **`Simulate / Plot in Python`** or **`Toy Repro (.ipynb)`** follow-ups.
- **In-Chat Selection Popover ("Quote", "Explain" & "Side Question") & PDF Reader "Explain":** Highlight any sentence, code snippet, or KaTeX equation inside an assistant reply to pop up a sleek floating bar with **`Quote`** (attaches a removable quoted-reply chip to the main composer, preserved across Edit & Regenerate, with clean LaTeX extraction), **`Explain`** (immediately streams an easy-to-understand, high-level, intuitive explanation with plain-language analogies inside an isolated ephemeral drawer without cluttering the main thread), and **`Side Question`** (opens the ephemeral mini-drawer for multi-turn clarifying Q&A with Markdown, KaTeX, clickable PDF citations, fail-closed Privacy Guardrails, and 1-click **`Continue in Main Chat`** promotion). The same 1-click **`Explain`** action also appears right alongside **`Ask Prism`** whenever you highlight text or click a saved highlight in Zotero PDF Reader.
- **Batch "Paper Triage" Workflow & Collection Highlights → Research Outline (`/highlights-outline`):** Right-click `1–20` newly imported papers → **`Prism Actions ▸ Triage Selected Papers`** to audit missing Crossref/arXiv metadata, flag scanned PDFs for Vision OCR, generate missing Prism Briefs, and suggest consistent tags & collections—consolidated into **one unified atomic `Preview → Approve → Commit` + Undo card** with per-item Privacy Guardrails. Right-click any collection or run **`/highlights-outline`** to cluster your own saved Zotero PDF highlights, underlines, and margin comments thematically, flag contradictions between highlights, and preserve clickable `zotero://open-pdf/...` links directly into Zotero Reader.
- **Paper-to-Slides & Journal Club Studio:** Click the dedicated **Presentation** button in the sidebar top bar (or launch via `⌘K`, Library right-click **`Prism Actions ▸ Create Presentation Slides`**, **Contradiction Radar**, or **Extraction Matrix**) to convert 1–5 Zotero papers into publication-grade 16:9 presentations (`5-Min Group Meeting`, `15-Min Conference Talk`, or `Journal Club Critical Review`) across 3 curated editorial themes (*Academic Clean*, *Minimal Dark*, *Conference Indigo*). Powered by Prism's **Deep Studio Agent** multi-pass workflow (adaptive **high reasoning** + warm prompt caching across **Narrative Storyboard Planning → Multimodal Visual Figure Inspection → Grounded Slide Execution → Editorial Self-Critique & Surgical Refinement**, with a live Agent Step Timeline, streaming reasoning trace, and an inspectable **`Agent Plan & Self-Critique`** modal on the `Design XX/100` badge; plus a streamlined `Fast Draft` option). Includes an embedded **multi-turn Deck Studio Agent chat** inside the studio window (revise single or all slides, add/reorder/delete slides, switch layouts or themes, or audit numbers against the paper with live reasoning, clickable changed-slide chips, and per-turn **Undo**). Automatically recognizes and tightly crops figures & tables offline using a multi-signal PDF geometry + column/caption layout + canvas ink engine, pairs every slide with clickable `[p. N]` PDF jump badges, speaker notes, and Present Mode (`N` presenter notes), and exports **100% offline** to native editable **PowerPoint (`.pptx`)** (with native editable **Office Math OMML** display & inline equations), compilable **LaTeX Beamer (`.tex` / `.zip` bundle)**, **Marp / Reveal.js (`.md`)**, or atomic **`Save Deck to Zotero`** (with Undo & fail-closed Privacy Guardrails).
- **Rich `@` Mentions, `/` Skills & MCP Picker, MCP Quick Templates & "Send to Web AI" Handoff:** Type `@` to attach papers, collections, notes, tags, or annotations; type `/` in the composer or edit box for a clean picker listing **enabled Skills (`SKILL.md`) and External MCP servers** (while built-in studio/feature commands like `/bilingual-read`, `/deep-research`, `/graph`, `/contradictions`, `/ocr`, `/benchmark`, `/audit-numbers`, `/toy-repro`, `/code-bridge`, `/pulse`, and `/canvas` stay available via `Studios ▾`, `⌘K`, Library right-click, or direct typing). Pre-fill external MCP servers from **9 Quick Templates** (Notion, Linear, Figma, Sentry, Cloudflare, Atlassian, TickTick, GitHub, Filesystem/Obsidian) with **OAuth 2.1 + PKCE browser sign-in**, **1-click in-chat OAuth reconnect + auto-retry**, and **Smart Deferred MCP Tool Loading (`load_mcp_tools`)** for large tool catalogs. Connect subscription desktop clients (**Claude Desktop**, **Claude Code**, **Cursor**, **OpenAI Codex**, **Gemini CLI**) via 5-tab Inbound MCP snippets, or hand off papers/passages straight to **ChatGPT / Claude / Gemini** in your default browser (with optional PDF reveal in Finder/Explorer and strict Privacy Guardrail enforcement).
- **Hybrid Zotero + Web Autonomous Deep Research (`/deep-research`):** Launch via **`Studios ▾` → Deep Research**, Collection right-click (**`Run Deep Research on Collection in Prism`**), Library right-click (**`Prism Actions ▸ Run Deep Research (/deep-research)`**), `⌘K`, or typing `/deep-research [topic]`. Configure search scope (**`Zotero Library Only (100% Private)`**, **`Selected Collection(s) + Open Academic Web`**, or **`Entire Library + Open Academic Web`**) and output format (**Technical Literature Survey**, **Method Comparison Report**, or **Grant Background Brief**), with an optional **editable 4–7 sub-question Research Plan** before execution. Runs cooperatively across **Tier 1 + Tier 2 Semantic Index** (with native Zotero fallback), page-by-page local PDF reading, zero-key academic APIs (**OpenAlex, arXiv, Semantic Scholar, PubMed, Crossref**), and 1 targeted gap-check follow-up round with prompt-cache reuse, deterministic disk checkpoints (`prism-cache/deep-research/`), and non-blocking **`Stop & Keep Partial Ledger`** cancellation. Outputs a persistent **Deep Research Card** with **Report** (clickable green `[N]` Zotero PDF badges + circular link-chain web source chips), filterable **Evidence Ledger**, **Discovered Papers** with **1-Click Batch Import** (`Preview → Approve → Commit` + Undo, including OA PDFs), exports to **Overleaf LaTeX / Cited `.bib` / Obsidian / Word `.docx` / `.md` / Zotero Note**, **`Send to Research Canvas`** handoff, and strict fail-closed **Privacy Guardrails** (locking protected runs to local LLM + `Zotero Library Only` with zero outbound web queries).
- **Live SOTA & Pareto Benchmark Explorer (`/benchmark`):** Turn **1–40 Zotero papers** (via **Tools → Open Prism Benchmark Explorer**, sidebar toolbar, `⌘K`, `/benchmark`, Library/Collection right-click, or **1-click zero-LLM `Plot Benchmark Frontier`** directly from any **Research Extraction Matrix**) into interactive, zero-CDN **SOTA Timeline** (monotonic step frontier), **2D Pareto Trade-Off Scatter** (accuracy vs. parameters / latency / FLOPs / VRAM with Log X/Y across all 4 optimization directions), and **Grouped Method Comparison** (Bar & Box-and-Whisker) charts. Automatically harmonizes mixed units (`%` vs `0..1`, `7B`/`700M`/`125K`, `ms`/`s`/`µs`, `TFLOPs`/`GFLOPs`, `GB`/`MB`), flags comparability caveats (`unit_ambiguity`, `mixed_splits`, `low_confidence`), lets you **click any point to jump straight to the exact source PDF table page**, enforces fail-closed **Privacy Guardrails**, and exports 100% offline to **SVG**, **High-DPI PNG**, **CSV**, **Python Matplotlib (`.py`)**, **LaTeX PGFPlots (`.tex`)**, or atomic **`Save to Zotero`** (`.svg`/`.csv` with Undo).
- **Math & Table Audit (`/audit-numbers`) + One-Click Toy Reproduction Lab (`/toy-repro` `.ipynb`):** Audit reported table averages, relative vs. absolute percentage gain claims, dataset split sums (`train + val + test == N`), proportion/rate arithmetic, and F1 harmonic mean (`2PR / (P + R)`) on the active paper via provider **Code Execution** and Prism's offline deterministic arithmetic verifier — complete with a smooth 5-stage live progress card, interactive **3-column KPI scoreboard** (`Discrepancies` / `Warnings` / `Verified`), **Compact passed / Expand all details** toggle, adaptive **`Reported → Computed`** diff rows, verified PDF anchor telemetry with clickable **`[p. N]`** PDF jumps, native **Regenerate** branching, and downloadable verification Python (`.py`) & Markdown (`.md`) reports. Launch **`/toy-repro`** (from `/`, `⌘K`, Library right-click, X-Ray Lens, or an Audit Card) to synthesize a strictly valid `nbformat: 4` **Jupyter Notebook (`.ipynb`)** implementing the paper's core equation or algorithm on deterministic synthetic data with KaTeX notes mapped to `Eq. (X)` / `[p. N]`, automatic **Code Execution sandbox validation & auto-repair**, inline clickable sanity-check plots (also embedded as PNG `display_data` inside the `.ipynb`), cell-by-cell interactive preview (`All Cells` / `Code Only` filter + Jupyter `Out [N]` stdout), `.ipynb` / `.py` export, atomic **`Save to Zotero`** (with Undo), and fail-closed **Privacy Guardrail** enforcement (disabling cloud Code Execution on protected papers with 1-click local LLM offline generation).
- **Paper ↔ Code Repository Companion (`/code-bridge`):** Automatically discovers official **GitHub, GitLab (including subgroups), Hugging Face (`huggingface.co` / `hf.co`), Codeberg, and Bitbucket** repositories even when no URL appears in Zotero's `URL`/`Extra`/`Abstract` fields — scanning Zotero child notes & linked URL attachments, **PDF clickable hyperlink annotations** (`\href{...}{Code}` via PDF.js `getAnnotations()` + raw PDF `/URI` byte scanning), full PDF text, **project homepages** (`*.github.io` / `Project page:` HTML scraping), **Hugging Face Papers & arXiv API**, OpenAlex, and verified GitHub Search while filtering out generic third-party library links (`PyTorch`, `NumPy`, `Transformers`, etc.) and surfacing a live **`Code Repo`** pill right in the Context Bar. Opens in its own **dedicated Code Repo sidebar workspace** alongside **`Chat`** and **`Bilingual`** (with instant cached report reuse, zero normal-chat clutter, background-safe switching with live running indicators, and automatic return to Chat on PDF Reader actions or follow-ups). Zero API keys required for public repos (plus an optional OS-encrypted GitHub PAT in **Settings → MCP & Web** for 5,000 req/hr or private GitHub repos) with a 24-hour local disk cache (`prism-cache/code-bridge/`). Launch via `/code-bridge [optional URL or focus]`, `⌘K`, Library right-click (**`Prism Actions ▸ Explore Official Code Repo`**), the Context Bar pill, or 1-click handoffs from **X-Ray Lens** / **Math Audit** to explore **Equation & Algorithm ↔ Source Line Mappings** (offline `highlight.js` line-numbered snippets + verified `[p. N]` PDF jumps + clickable `#L` line links across all 5 hosts), a deterministic + LLM **Paper vs. Code Hyperparameter Audit** flagging `Discrepancies`, `Undocumented` settings, and `Matches`, an offline **Code Explorer**, a **Reproducibility Readiness** checklist with open issues, 1-click **`Ask Follow-Up`** / **`Toy Repro (.ipynb)`** handoffs, Markdown export, and fail-closed **Privacy Guardrails** (blocking outbound repo discovery & cloud LLMs on protected papers while offering an offline pasted-code local-LLM audit mode).
- **Weekly Field Pulse — Personalized New-Paper Radar (`/pulse`):** Turn **1–5 watched Zotero collections** into a **zero-API-key** personalized radar scanning **OpenAlex** (including forward citations to your library's core references), **arXiv**, **Semantic Scholar**, and **PubMed** over `7` / `14` / `30` days. Builds recency- & highlight-weighted local research fingerprints plus **Tier 1 Semantic Centroids** with **Rocchio online taste adaptation**, tunable focus presets (`Balanced Mix`, `Citation Watch`, `Precision Match`, `Fresh & Adjacent`) & custom weight sliders, **Boost / Muted Topics**, **Followed Authors**, **Preferred Venues**, optional Research Persona & `fast` LLM 1-line takeaways (`0 LLM` by default), transparent per-card score breakdowns, reason-weighted **Like / Bookmark / Dismiss** feedback memory (dismissed papers never reappear), opt-in weekly background checks (strictly **off by default**), atomic **`Import to Zotero`** with OA PDF auto-filing into the matching collection, and strict **Privacy Guardrail** & unpublished-draft exclusion.
- **Spatial Research Canvas Whiteboard (`/canvas`):** Launch a smooth 60fps viewport-culled 2D infinite whiteboard natively inside Zotero (via `Studios ▾`, `/canvas`, `⌘K`, **Tools**, Collection/Item right-click, or **`Send to Canvas`** inside Citation Graph, Contradiction Radar, **X-Ray Lens**, and Paper Annotations). Arrange **Paper cards** (with expandable cached **Prism Briefs**), live-linked **PDF Quote / Highlight cards**, **Figure / Equation Crop cards** (with click-to-zoom lightbox), **Markdown + KaTeX Sticky Notes**, and **Group / AI Cluster / Contradiction Frames** connected by live curved directional semantic arrows (`extends`, `refutes`, `supports`, `uses dataset`, `outperforms`, `inspired by`), with `⌘F` Quick-Find and click-and-drag Minimap. Run **`AI Auto-Cluster`** (using Tier 1 Semantic Index vectors or offline TF-IDF) and **`Synthesize Selected Region`** (*Draft on Canvas* or *Open in Prism Chat*) under fail-closed **Privacy Guardrails**, sync conflict-free across devices via Zotero Workspace attachments (`_ai_canvas_store`), and import/export **lossless Obsidian `.canvas` (JSON Canvas 1.0)**, offline **SVG**, or **Markdown** outlines.
- **Standalone Extraction Matrix:** Compare dozens of papers across custom columns with click-to-jump page verification, **Detect Contradictions**, **Create Slides**, and **Plot Benchmark Frontier** (0-LLM) handoffs, plus **CSV / XLSX / Markdown / DOCX / Zotero Note** exports.
- **Publication-Ready Copy Formats:**
  - **LaTeX / Overleaf:** Compilable headings, tables, math, and `\cite[p.~4]{citekey}`
  - **Obsidian / Pandoc:** Clean `[@citekey, p. 4]`, `$...$` math, and foldable callouts
  - **Cited BibTeX:** Only the papers actually cited in the answer, with automatic Better BibTeX citekeys
- **Local Hybrid Semantic Index:** Device-local Tier 1 (metadata/abstracts/notes/annotations) and Tier 2 (full-text PDF) search index for instant cross-library Q&A.

### 🌍 Built for Global Researchers
- **6 Built-In UI Languages (Instant Live Switch):** **English (US)** · **English (UK)** · **简体中文** · **繁體中文** · **日本語** · **한국어** — covering Sidebar, Settings, Zotero menus, Reader popups, Fluent `.ftl` bundles, and **multilingual in-app update changelogs**.
- **Interactive First-Run Tour:** New users are greeted with an optical welcome animation and a 7-step spotlight tour (replayable anytime from Settings).
- **100% Offline UI:** KaTeX math, Highlight.js code blocks, SVG/Mermaid/Graphviz diagrams, icons, and fonts are bundled directly inside the `.xpi` — zero external CDNs.

---

## 🔌 Supported AI Providers

| Provider | Prompt Caching | Native PDF / Vision / Code Exec | Reasoning Effort | Local / Offline |
| :--- | :---: | :---: | :---: | :---: |
| **Anthropic Claude** | ✅ `cache_control` | ✅ Native PDF + Images + Code Exec & Sandbox | ✅ | ☁️ Direct BYOK |
| **OpenAI** | ✅ Prefix + Cache Key | ✅ PDF + Images + Code Exec & Sandbox | ✅ | ☁️ Direct BYOK |
| **Google Gemini** | ✅ Implicit & Explicit | ✅ Native PDF + Images + Code Exec | ✅ | ☁️ Direct BYOK |
| **DeepSeek / OpenRouter / Gateways** | ✅ Provider-supported | ✅ Model-dependent | ✅ | ☁️ Direct BYOK |
| **Ollama / LM Studio / vLLM** | ✅ Local KV cache | ✅ Vision models (incl. Local OCR) | ✅ | 🏠 **100% Offline** |

---

## 🚀 Quick Installation (30 Seconds)

**Requirement:** **Zotero 7.0 – 10.\*** on macOS, Windows, or Linux.

1. Download the latest `zotero-prism-<version>.xpi` from [**GitHub Releases**](https://github.com/lemingshen/Prism/releases/latest).
2. In Zotero, open **Tools → Plugins** (or **Tools → Add-ons**).
3. Click the gear icon (**⚙**) in the top-right corner → **Install Plugin From File…** and select the downloaded `.xpi`.
4. Open Prism from the right-hand sidebar icon (or press **`⌘J`** on macOS / **`Ctrl+J`** on Windows & Linux).
5. Follow the **interactive welcome tour** and add your API key (or local Ollama URL) in **Prism Settings**.

> **🔄 Automatic Updates with Multilingual Changelogs**  
> Prism checks for official signed (`SHA-512`) releases and displays localized **What's New** release notes directly inside Zotero. Update in 1 click from the popup or **General Settings → About & Updates** — or let Zotero's Plugins Manager update automatically.

---

## 🔒 Privacy & Multi-Device Sync Architecture

| Data Category | Storage Location | Synced Across Devices? |
| :--- | :--- | :---: |
| **API Keys, MCP Tokens & Optional GitHub PAT** | Zotero OS-encrypted Login Manager (`Services.logins`) | ❌ Never synced or exported |
| **Paper & Workspace Chats, Deep Research, Radar, Audit & Code Bridge Reports** | Zotero Child Attachments (`prism-chat-history.json` + `_ai_chat_media`) or Child Notes | ✅ Native Zotero Storage / WebDAV / Data Sync |
| **Research Canvas Boards** | Synced Zotero Workspace Attachment (`prism-research-canvas.v1.json`, tag `_ai_canvas_store`) + local `prism-cache/` mirror | ✅ Conflict-free UUID + LWW Zotero Sync |
| **Prism Brief Cards** | Hidden Zotero Child Note (`_ai_prism_brief`) + local `prism-cache/briefs/` mirror | ✅ Native Zotero Data Sync (zero file quota) |
| **Vision OCR Text Layer & Cache** | Embedded selectable text layer inside the PDF + local Markdown cache (`prism-cache/ocr/`) | 🌗 Embedded PDF text syncs with PDF; cache stays local |
| **Semantic Index, Citation Graph, Deep Research Checkpoints & Code Bridge Cache** | Local Zotero Profile (`prism-cache/`, 7-day graph TTL, 24h repo TTL) | ❌ Device-local only |
| **Usage & Spend Ledger** | Local Zotero Profile (metadata only — zero prompt/paper text) | ❌ Device-local only |
| **Automatic Error Reports** | Scrubbed runtime exceptions sent via HTTPS Apps Script relay to developer email (toggleable in **Settings → Feedback**; zero keys, paths, emails, prompts, or library data) | ❌ Never synced or stored in Zotero |
| **Usage Analytics / Tracking** | None — zero tracking cookies, usage analytics, or user accounts | ❌ Never collected |

---

<details>
<summary><strong>🛠️ Development & Building from Source</strong></summary>

### Prerequisites
- Node.js 22 LTS (or Node.js 20+) & `npm`

### Commands
```bash
# Install dependencies
npm ci

# Run TypeScript check, ESLint, Vitest unit tests, and production .xpi build
npm run check

# Individual scripts
npm run typecheck
npm run lint
npm run test
npm run build        # Outputs .scaffold/build/zotero-prism-<version>.xpi & update.json
npm run build:dev    # Unminified build with source maps
npm run dev          # Launch Zotero dev sandbox with hot reload
```

### Automated Releases
1. Bump `"version"` in `package.json` / `package-lock.json`, document changes in `CHANGELOG.md`, and add 5-language notes in `changelogs/localized.json`.
2. Commit and push a matching SemVer tag:
   ```bash
   git tag v1.3.0
   git push origin main v1.3.0
   ```
3. GitHub Actions (`.github/workflows/release.yml`) runs `npm run check`, verifies the SHA-512 hash and embedded multilingual changelog in `update.json`, publishes the versioned GitHub Release `.xpi`, and updates the floating `release` auto-update manifest.

</details>

---

## ☕ Support Prism

<div align="center">

**Prism** is 100% free, open-source (MIT), zero-telemetry, and independently built for Zotero researchers.  
If Prism saves you hours of reading, synthesizing, and writing, you can support ongoing development by buying me a coffee!

<p>
  <a href="https://buymeacoffee.com/lemingshen">
    <img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-buymeacoffee.com%2Flemingshen-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=000000" alt="Buy Me a Coffee — buymeacoffee.com/lemingshen" />
  </a>
</p>

<p>
  <a href="https://buymeacoffee.com/lemingshen">
    <img src="docs/docs/public/images/buy-me-a-coffee.png" alt="Buy Me a Coffee QR Code (buymeacoffee.com/lemingshen)" width="180" />
  </a>
</p>

<p><sub>Scan the QR code or visit <a href="https://buymeacoffee.com/lemingshen"><strong>buymeacoffee.com/lemingshen</strong></a></sub></p>

</div>

---

<div align="center">

If **Prism** makes reading and writing research faster, consider giving the repo a ⭐ on GitHub!

[📖 Read the Full Guide](https://lemingshen.github.io/Prism/) · [⬇ Download Latest Release](https://github.com/lemingshen/Prism/releases/latest) · [🐛 Report an Issue](https://github.com/lemingshen/Prism/issues) · [☕ Buy Me a Coffee](https://buymeacoffee.com/lemingshen)

MIT License © [lemingshen](./LICENSE)

</div>
