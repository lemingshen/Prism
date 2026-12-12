---
name: zotero-prism-release
description: >-
  Guides bumping, verifying, tagging, and publishing new Prism (zotero-prism) plugin
  releases, multilingual update.json changelogs, and 5-locale Rspress docs on GitHub.
  Use when the user asks to cut a release, publish a new plugin version, or deploy docs.
---

# Releasing Prism & Publishing Docs

## 1. Bump Version & Author Multilingual Release Notes

1. Bump `"version"` in `package.json` and `package-lock.json`.
2. Add the English Keep-a-Changelog section `## [X.Y.Z] - YYYY-MM-DD` to `CHANGELOG.md`.
3. Add concise, user-facing release notes for `"X.Y.Z"` in `changelogs/localized.json` across all 5 locales:
   - `"en"`, `"zh-CN"`, `"zh-HK"`, `"ja-JP"`, `"ko-KR"`
   - Use standard `### Added` / `### Fixed` / `### Changed` (and localized equivalents) with crisp single-level bullets.

## 2. Verify Build, Tests & Embedded `update.json`

Run the full verification gate and confirm all 5 changelog locales are embedded into `.scaffold/build/update.json`:

```bash
npm run check && node -e '
  const fs = require("node:fs");
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  const m = JSON.parse(fs.readFileSync(".scaffold/build/update.json", "utf8"));
  const entry = m.addons[pkg.config.addonID].updates.find((u) => u.version === pkg.version);
  console.log("version:", entry?.version, "locales:", Object.keys(entry?.prism_changelog || {}));
'
```

If docs were modified, also verify the Rspress build across all 5 locales (`npm --prefix docs run build`) and ensure embedded walkthrough `<video>` elements omit `controls` (`autoplay loop muted playsinline`).

## 3. Stage Selectively, Tag & Push

- **Never** stage `.env`, `media/`, `graphify-out/`, or local planning/reference notes (`requirements.md`, `zotero_gpt_functionalities_documentation.md`).
- Stage intended tracked files, commit cleanly, create tag `vX.Y.Z` matching `package.json`, and push both `main` and the tag:

```bash
git status --short
git commit -m "Release vX.Y.Z: <concise summary>"
git tag vX.Y.Z
git push origin main vX.Y.Z
```

## 4. Verify GitHub Actions Workflows (`CI`, `Release`, `Docs`)

`gh` CLI may not be installed on this machine; poll GitHub Actions with `python3`:

```bash
python3 -c '
import json, urllib.request
url = "https://api.github.com/repos/lemingshen/Prism/actions/runs?per_page=8"
with urllib.request.urlopen(url) as r:
    for run in json.load(r)["workflow_runs"]:
        print(run["name"], "|", run["event"], "|", run["status"], "|", run["conclusion"])
'
```

Confirm **CI**, **Release & Zotero Auto-Update**, and (when `docs/` changed) **Docs** all complete with `conclusion: success`.
