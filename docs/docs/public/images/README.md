# Prism Documentation Screenshots & Demo Videos

Drop real Zotero screenshots (`.png`, `.webp`, `.jpg`, `.gif`) into `docs/docs/public/images/` or short demo recordings (`.mp4`, `.webm`, `.mov`) into `docs/docs/public/videos/` using the exact base filenames below.

- **Zero Markdown edits needed:** Rspress scans both `images/` and `videos/` at build/dev startup and automatically replaces the corresponding placeholder across **all 5 languages** (`en`, `zh-CN`, `zh-HK`, `ja-JP`, `ko-KR`).
- **Video + Poster combo:** If you add both `videos/<name>.mp4` AND `images/<name>.png`, Prism renders the auto-looping video with controls and uses the PNG as its crisp loading poster!
- **Optional Dark Mode twins:** Add `<name>-dark.png` or `<name>-dark.mp4` to display a dedicated Dark Mode visual when visitors toggle Dark Mode.

| # | Base Name (`images/<name>.png` or `videos/<name>.mp4`) | Used On | Recommended Capture / Recording |
| --- | --- | --- | --- |
| 1 | `hero-showcase` *(video or image)* | Homepage Hero | Full Zotero window with PDF open + Prism sidebar showing grounded inline citations |
| 2 | `citations-hover-jump` *(video or image)* | Homepage Spotlight 1 + Reading Guide | Hovering inline citation badges & clicking to flash-highlight exact PDF passage |
| 3 | `extraction-matrix` *(video or image)* | Homepage Spotlight 2 + Synthesis Guide | Dedicated Research Extraction Matrix window comparing papers + Excel/Word/CSV export |
| 4 | `library-prism-actions` *(video or image)* | Homepage Spotlight 3 + Synthesis Guide | Library right-click `Prism Actions ▸` submenu + LaTeX / Obsidian academic copy |
| 5 | `skills-and-approval-card` *(video or image)* | Homepage Spotlight 4 + Skills & MCP Guide | Running `/` skills, Crop-to-Chat, or inline Approval Card (`Approve` + `Undo`) |
| 6 | `install-plugins-manager` | Getting Started | Zotero **Tools → Plugins → ⚙ → Install Plugin From File…** |
| 7 | `onboarding-setup` | Getting Started | Prism's 3-step first-run onboarding card in the sidebar |
| 8 | `in-app-update` | Getting Started | **Settings → General Settings → About & Updates** with **Check for Updates** / **Install vX.Y.Z** |
| 9 | `providers-and-routing` | Providers & Models | **Settings → API Providers** & **Model Routing** |
| 10 | `spend-dashboard` | Providers & Models | **Settings → Spend & Privacy** usage/spend breakdown & prompt-cache savings |
| 11 | `reader-crop-and-popup` | Reading & Chat | Reader text-selection popup (**Ask Prism** / **Translate**) or Crop-to-Chat figure selection |
| 12 | `queue-tray-streaming` | Reading & Chat | Composer in **Queue** mode with Queue Tray while streaming |
| 13 | `academic-copy-menu` | Synthesis & Writing | Message menu showing **Copy for writing → LaTeX / Overleaf · Obsidian / Pandoc · Cited BibTeX** |
| 14 | `privacy-guardrail` | Privacy & Sync | **Settings → Spend & Privacy** Local-Only Privacy Guardrail (protected tags & collections) |
