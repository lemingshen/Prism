# Prism Documentation Screenshots & Demo Videos

Real Zotero screenshots (`.png`, `.jpg`, `.webp`, `.gif`) live in `docs/docs/public/images/` and short demo recordings (`.mp4`, `.webm`, `.mov`) live in `docs/docs/public/videos/`.

- **Automatic multi-language wiring:** Rspress scans both `images/` and `videos/` at build/dev startup and resolves every `<DocScreenshot name="..." />` slot across **all 5 languages** (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).
- **Video + Poster combo:** When both `videos/<name>.mp4` AND `images/<name>.jpg`/`.png` exist, Prism renders the clean auto-looping muted video (without native playback controls) and uses the image as its instant-loading poster.
- **Optional Dark Mode twins:** Add `<name>-dark.png` or `<name>-dark.mp4` to display a dedicated Dark Mode visual when visitors toggle Dark Mode.

| # | Base Name | Used On | Description |
| --- | --- | --- | --- |
| 1 | `hero-showcase` *(video + poster)* | Homepage Hero | Full Zotero + Prism walkthrough (2× speed) |
| 2 | `citations-hover-jump` *(video + poster)* | Homepage Spotlight 1 + Reading Guide | Hovering inline citation badges & clicking to center + flash-highlight PDF passage |
| 3 | `install-plugins-manager` | Getting Started §1 | Zotero **Tools → Plugins → ⚙ → Install Plugin From File…** |
| 4 | `onboarding-setup` | Getting Started §2 | Prism 3-step first-run onboarding card |
| 5 | `in-app-update` | Getting Started §6 | **Settings → General Settings → About & Updates** one-click update |
| 6 | `select-model-provider` | Providers & Models §1 | **Settings → API Providers** families & configured profiles |
| 7 | `model-routing` | Providers & Models §4 | **Settings → Model Routing** 5-slot task routing |
| 8 | `spend-dashboard` | Providers & Models §7 | **Settings → Spend & Privacy** usage/spend breakdown & cache savings |
| 9 | `annotation-search` | Reading & Chat §3 | **Paper Annotations** drawer with color, type, and tag filters |
| 10 | `reader-crop-and-popup` | Reading & Chat §5 | Reader text-selection popup & Crop-to-Chat figure capture |
| 11 | `multimodal-interaction-generation-1` | Reading & Chat §6 | Inline multimodal image generation & multi-turn iterative refinement |
| 12 | `multimodal-interaction-generation-2` | Reading & Chat §6 | Interactive offline grouped bar chart rendered from a paper table |
| 13 | `queue-tray-streaming` | Reading & Chat §7 | Composer in **Queue** mode with Queue Tray while streaming |
| 14 | `chat-history` | Reading & Chat §8 | Sidebar **Chat sessions** drawer & standalone **All Chat History** window |
| 15 | `agent-clarification-card` | Reading & Chat §8 | Tabbed **Quick clarification** question card before acting |
| 16 | `library-prism-actions` | Homepage Spotlight + Synthesis Guide §1 | Library right-click `Prism Actions ▸` submenu (all 11 actions) |
| 17 | `add-edit-custom-action` | Synthesis & Writing §1 | **Add Library Action** modal with skill binding & prompt placeholders |
| 18 | `extraction-matrix` | Homepage Spotlight + Synthesis Guide §2 | Standalone **Research Extraction Matrix** window & offline exports |
| 19 | `citation-graph` | Homepage Spotlight + Synthesis Guide §3 | Standalone **Citation & Related-Work Graph** window with Force Cluster & Inspector |
| 20 | `contradiction-radar` | Homepage Spotlight + Synthesis Guide §4 | **Contradiction & Consensus Radar** cards (`100% grounded`, side-by-side positions & `p. N` jumps) |
| 21 | `academic-copy-menu` | Synthesis & Writing §5 | Message menu **Copy for writing → LaTeX · Obsidian · Cited BibTeX** |
| 22 | `skills` | Skills & MCP §2 | **Settings → Skills** research skills directory & `SKILL.md` management |
| 23 | `approval-card` | Skills & MCP §3 | Inline **PDF Annotations** Approval Card (`Exact` match, `Preview`, `Approve & Apply`) |
| 24 | `skills-and-approval-card` | Homepage Spotlight + Skills & MCP §3 | Inline **Import Papers to Zotero** Approval Card (`PDF ready`, collections) |
| 25 | `configure-local-remote-MCP` | Skills & MCP §5 | **Settings → MCP & Web** Inbound Local MCP Server & External MCP Servers |
| 26 | `semantic-index` | Privacy & Sync §1 | **Settings → Semantic Index** Tier 1 & Tier 2 local vector index |
| 27 | `privacy-guardrail` | Privacy & Sync §2 | **Settings → Spend & Privacy** Local-Only Privacy Guardrail |
| 28 | `buy-me-a-coffee` | Homepage Support Card, Feedback Guide & README | Buy Me a Coffee QR code (`buymeacoffee.com/lemingshen`) |
| 28b | `aifadian` | Homepage Support Card, Feedback Guide & README | Aifadian (爱发电) QR code (`afdian.com/a/jamesleming`) |
| 29 | `selection-explain-drawer` | Reading & Chat §8 & README | In-chat floating selection popover (`Quote`, `Explain`, `Side Question`) over assistant prose |
| 30 | `xray-lens` | X-Ray, OCR & Briefs §1 & README | Zotero PDF Reader equation crop context menu (`X-Ray Explain`, `Explain with Prism`, `Translate with Prism`) |
| 31 | `slides-studio-workspace` | Slides Studio §2 & README | Two-pane Standalone Slides Studio Home Hub (In-Studio Library Search, 3 Talk Presets, 6 Visual Themes + 8 Custom Brand Accent Swatches & Searchable Saved Slide Decks Library) |
| 32 | `slides-studio-agent-trace` | Slides Studio §3 & README | Deep Studio Agent live multi-pass execution trace (paper reading, figure recognition, storyboard plan, execution, critique & audit) |
| 33 | `slides-studio-figure-detect` | Homepage Spotlight + Slides Studio §4–5 & README | Three-pane 960×540 WYSIWYG Slides Studio Editor (`Design 99/100`, Floating Stage Quick-Bar with `Balanced 76%` visual balance & `Polish Slide`, `Slides | Outline` rail, saved & auto-detected Figures gallery with `Split`/`Full` assign & Presenter Speaker Notes) |
| 34 | `benchmark-explorer` | Benchmark Explorer §1 & README | Standalone **SOTA & Pareto Benchmark Explorer** Hub (1–40 paper library picker, 0-LLM Research Extraction Matrix import, focus hint & Saved Benchmarks) |
| 35 | `math-audit-card` | Math Audit & Toy Lab §2 & README | Interactive **Math & Table Audit (`/audit-numbers`)** card (`Sandbox Verified`, 3-column KPI scoreboard, adaptive `Reported / Computed` comparison rows & clickable `[p. N]` PDF jumps) |
| 36 | `toy-repro-lab` | Homepage Spotlight + Math Audit & Toy Lab §3 & README | **One-Click Toy Reproduction Lab (`/toy-repro` `.ipynb`)** card (`Sandbox Verified · Exit 0`, `nbformat v4` file strip with `Preview` / `Save .ipynb` / `Save to Zotero`, inline matplotlib sanity-check plots & sandbox verification stdout) |
| 37 | `field-pulse` | Homepage Spotlight + Field Pulse Guide & README | Standalone 2-pane **Weekly Field Pulse (`/pulse`)** Personalized New-Paper Radar (`Zero API Key`, `Semantic Centroid`, watched Zotero collections, focus presets, Boost/Muted topics, Followed Authors, live multi-source status pills, `Cites your library` callouts, `Why it matters`, and 1-click `Import to Zotero`) |
| 38 | `research-canvas` | Homepage Spotlight + Research Canvas Guide & README | Standalone 60fps **Spatial Research Canvas Whiteboard (`/canvas`)** (`Synced` Zotero Workspace attachment, slide-over Zotero Library drawer with emerald `On board` deduplication badges, Paper cards with `Open PDF` jump, Markdown + KaTeX Note cards, dashed `Theme Group` frame, `AI Auto-Cluster`, `Export / Import` Obsidian `.canvas`, Quick-Find & interactive Minimap) |
| 39 | `code-bridge` | Homepage Spotlight + Code Bridge Guide & README | Dedicated **Code Repo** sidebar workspace panel (`/code-bridge`) showing the active **`Code Repo`** Context Bar pill, sticky `← Chat` / repo badge / `Open Remote` / `Re-analyze` toolbar, 3-column Hyperparameter KPI strip (`Discrepancies` / `Undocumented` / `Matches`), 4 tabs (`Mappings`, `Hyperparam Audit`, `Code Explorer`, `Repro`), verified `[p. N]` PDF jump, exact `#L` source link & `Ask Follow-Up` / `Inspect File` / `Toy Repro` actions |
| 40 | `bilingual-read` | Homepage Spotlight + Bilingual Read Guide & README | **Page-Synced Bilingual PDF Reading Companion (`/bilingual-read`)** showing the active Context Bar **`Bilingual`** pill alongside **`Code Repo`**, compact toolbar (`← Chat`, `Page N/M`, `Bilingual`/`Clean` toggle, persisted target language, free `Google` engine, `Auto` sync, `Cached · Google Translate (Free)` badge), isolated `Figure` captions, and cleanly segmented paragraph-by-paragraph academic translations |
| 41 | `deep-research` | Homepage Spotlight + Deep Research Guide & README | **Hybrid Zotero + Web Autonomous Deep Research (`/deep-research`)** launched from the top-bar **`Studios ▾`** menu, showing a `Method Comparison Report` across `Library + Open Academic Web` with 3-column KPIs (`Zotero Papers`, `Web Papers`, `Evidence Items`), `Report` / `Evidence Ledger` / `Discovered Papers` tabs, clickable green Zotero PDF citation badges, circular web link chips, and copyable GFM comparison tables |
| 42 | `quick-skill-ribbon` | Homepage Spotlight + Skills & MCP §2 & README | **Quick Skill Ribbon & Programmable Skills 2.0** docked directly above the Prism chat composer alongside the live Context Budget bar (`Compact`) and model/reasoning footer, showing color-coded 1-click skill chips (`Summarize Paper`, `Translate Academic Passage`, `Experiment Details`), overflow/layout chevron, and quick-hide control |
| 43 | `tag-taxonomy` | Homepage Spotlight + Library Hygiene & Tag Taxonomy §4 & README | **Settings → General Settings → Tag Taxonomy & Hygiene** showing `Strict Taxonomy Mode`, `Max tags / paper`, `Import / Export`, `+ Add Facet`, and the 3-tab manager (`Facets` · `Harvest Library` · `Tag Hygiene`) with offline Zero-LLM Library Tag Harvesting, frequency bars, `Select top 25 unmapped`, and `Auto-group by prefix/` |
| 44 | `ai-translation` | Homepage Workspace Tour + Bilingual Read §5 + Reading & Chat §5 + README | Zotero Reader **Instant Selection Popup Auto-Translation & `✦ AI Enhance`** showing the widened dark popup with active chat model indicator (`✦ gpt-6.2-sol ▾`), target language picker (`简体中文 ▾`), active violet **`✦ AI Enhance`** toggle pill, Retry & Copy SVG buttons, context-aware translation text, and the aligned bottom action row (`Ask Prism`, `Explain`, `Chat Translate`, `Web AI ▾`) |
