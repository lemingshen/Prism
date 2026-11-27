# Prism — GitHub Release Checklist & Maintainer Runbook

Use this checklist every time you prepare and publish a new GitHub Release of **Prism** (`zotero-prism`). It covers one-time repository setup, pre-release preparation, automated publishing via GitHub Actions, post-release verification in Zotero, and rollback procedures.

---

## 1. One-Time GitHub Repository Setup

Complete these items once before your first public release (and re-verify if you ever change repository settings or your feedback relay):

- [ ] **Confirm repository is Public** (`https://github.com/lemingshen/Prism`)
  - Zotero's Add-ons Manager fetches `update.json` and `.xpi` assets unauthenticated. Private repositories return `404` and break automatic updates.
- [ ] **Verify GitHub Actions & write permissions**
  - Go to **GitHub Repo → Settings → Actions → General** and ensure Actions are enabled (`.github/workflows/release.yml` declares `permissions: contents: write`).
- [ ] **Configure GitHub Actions Secret for 1-Click Direct Feedback**
  - Go to **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret**:
    - **Name:** `PRISM_FEEDBACK_ENDPOINT`
    - **Secret:** Your deployed HTTPS feedback relay URL (e.g., Google Apps Script `https://script.google.com/macros/s/.../exec`, Formspree `https://formspree.io/f/...`, or custom Cloudflare Worker URL).
  - *Alternative:* Use `PRISM_WEB3FORMS_KEY` if you prefer Web3Forms.
  - **Important precedence rule:** In `src/core/feedback.ts`, `PRISM_WEB3FORMS_KEY` takes precedence over `PRISM_FEEDBACK_ENDPOINT` if both are non-empty. Only set the **one** backend you want active.
  - **Google Apps Script reminder:** Confirm the Web App is deployed as **Execute as: Me (`james.leming.shen@gmail.com`)** and **Who has access: Anyone**. If you edit the script later, use **Deploy → Manage deployments → Edit (pencil icon) → Version: New version** so the `/exec` URL stays identical and you don't need to update the secret.
- [ ] **Keep local `.env` in sync (never commit it)**
  - Add `PRISM_FEEDBACK_ENDPOINT=...` to your local `.env` (gitignored by `.gitignore`) so local `npm run build` / `npm run dev` builds also test direct feedback delivery.
- [ ] **Confirm GitHub Issues is enabled**
  - Prism's Feedback fallback includes a pre-filled **Open GitHub Issue** link pointing to `https://github.com/lemingshen/Prism/issues/new`.
- [ ] **Check repository metadata**
  - Verify `README.md`, `LICENSE`, GitHub description, and topics reflect the current release.

---

## 2. Pre-Release Preparation (Every Release)

### A. Version & Compatibility
- [ ] **Decide the semantic version (`SemVer 2.0`)**
  - **Stable release:** `X.Y.Z` (e.g., `1.1.0`) → publishes to `update.json` (stable Zotero auto-update channel).
  - **Pre-release / beta:** `X.Y.Z-beta.N` (e.g., `1.1.0-beta.1`) → publishes to `update-beta.json` and marks the GitHub Release as **Pre-release**.
- [ ] **Bump version in `package.json` AND `package-lock.json`**
  ```bash
  npm version 1.1.0 --no-git-tag-version
  ```
  - This updates both `package.json` and `package-lock.json` together (required because CI runs `npm ci`).
  - `zotero-plugin.config.ts` automatically derives `manifest.json` `version`, `.xpi` filename (`zotero-prism-<version>.xpi`), and update manifest URL from `package.json`.
- [ ] **Review Zotero version bounds in `addon/manifest.json`**
  - Confirm `strict_min_version` (`"7.0"`) and `strict_max_version` (`"10.*"`) still match all Zotero versions you intend to support.

### B. Changelog & Docs
- [ ] **Update `CHANGELOG.md` using the exact required heading format**
  - Move entries from `## [Unreleased]` under a dated heading that matches `package.json` **without a `v` prefix**:
    ```markdown
    ## [1.1.0] - 2026-11-26

    ### Added
    - ...

    ### Changed
    - ...

    ### Fixed
    - ...
    ```
  - **Why this exact format matters:** `.github/workflows/release.yml` parses `CHANGELOG.md` with regex `^## \[X.Y.Z\]` to populate the GitHub Release body automatically. If the bracketed version doesn't match `package.json`, GitHub falls back to auto-generated commit notes instead.
- [ ] **Check `README.md`**
  - Make sure major new user-facing features or changed requirements are reflected in `README.md`.

### C. Local Quality Gate & Smoke Test
- [ ] **Run the full verification & build suite**
  ```bash
  npm run check
  ```
  Verify:
  - `tsc --noEmit` → 0 errors
  - `eslint src tests` → 0 errors / 0 warnings
  - `vitest run` → all test suites pass (including 6-locale i18n parity & NFR compliance tests)
  - `node scripts/build.mjs` → produces `.scaffold/build/zotero-prism-<version>.xpi` and `.scaffold/build/update.json` (or `update-beta.json`)
- [ ] **Manual smoke test in Zotero** *(see `MANUAL_TESTING_GUIDE_v1.1.md` for full matrix)*
  - Install `.scaffold/build/zotero-prism-<version>.xpi` in Zotero (**Tools → Plugins → ⚙ → Install Plugin From File…**).
  - Verify sidebar opens cleanly in Light & Dark themes and across display languages.
  - Verify active provider model list, chat streaming, `@` mentions, `/skills` (and modal Skill Editor), and citation jump.
  - Open **Prism Settings → Feedback**, verify the **Direct Send** indicator is active, and submit a quick test message to confirm it arrives in `james.leming.shen@gmail.com`.

### D. Clean Git State & Green CI on `main`
- [ ] **Inspect working tree before committing**
  ```bash
  git status
  git diff --stat
  ```
  Confirm no sensitive files (`.env`, API keys, `.scaffold/`, `.xpi`, `.DS_Store`, temporary notes) are staged.
- [ ] **Commit release prep & push `main`**
  ```bash
  git add package.json package-lock.json CHANGELOG.md
  git commit -m "chore(release): prepare v1.1.0"
  git push origin main
  ```
- [ ] **Wait for CI (`.github/workflows/ci.yml`) to pass green on `main`** before tagging.

---

## 3. Publish the GitHub Release

### Standard Method — Push a Matching Git Tag
The tag **must** equal `v` + `package.json`'s `"version"` (otherwise `.github/workflows/release.yml` aborts immediately):

```bash
git tag -a v1.1.0 -m "Release v1.1.0"
git push origin v1.1.0
```

*(For a beta pre-release with `"version": "1.1.0-beta.1"`, push tag `v1.1.0-beta.1`.)*

### Alternative Method — Manual Workflow Trigger / Re-Run
If you updated a GitHub Secret (such as `PRISM_FEEDBACK_ENDPOINT`) or need to re-upload an asset for an existing tag:
1. Go to **GitHub Repo → Actions → Release & Zotero Auto-Update → Run workflow**.
2. Choose branch `main` (or the tag) and leave `tag` blank (or enter `vX.Y.Z` matching `package.json`).
3. Re-runs are idempotent: `gh release upload --clobber` safely replaces the `.xpi` and `update.json` in place.

### What `.github/workflows/release.yml` Does Automatically
You do **not** need to upload `.xpi` or `update.json` manually. The workflow automatically:
1. Validates `tag === v<package.json version>`.
2. Runs `npm ci` and `npm run check` with `PRISM_FEEDBACK_ENDPOINT` & `PRISM_WEB3FORMS_KEY` secrets injected.
3. Recomputes the `.xpi`'s SHA-512 hash and verifies it strictly matches `update.json` (or `update-beta.json`).
4. Extracts your curated release notes from `CHANGELOG.md`.
5. Creates/updates the versioned GitHub Release (`vX.Y.Z`) with `zotero-prism-X.Y.Z.xpi`.
6. Creates/updates the floating **`release`** GitHub Release with the new `update.json` (or `update-beta.json`).

---

## 4. Post-Release Verification (5-Minute Check)

Always verify the published artifacts live right after the workflow finishes:

- [ ] **GitHub Actions workflow passed completely**
  - Confirm **Verify XPI artifact and SHA-512 update manifest hash** and **Update floating Zotero auto-update manifest release** both succeeded.
- [ ] **Inspect both GitHub Releases**
  - **Versioned release (`vX.Y.Z`):** Displays the expected `CHANGELOG.md` notes and attaches `zotero-prism-X.Y.Z.xpi`.
  - **Floating `release` release:** Contains the updated `update.json` (or `update-beta.json`).
  - **Warning:** **Never delete or rename the floating `release` tag/release** — every installed copy of Prism points to `.../releases/download/release/update.json`.
- [ ] **Verify the live update manifest & download link**
  ```bash
  curl -fsSL https://github.com/lemingshen/Prism/releases/download/release/update.json
  ```
  Confirm:
  - `"version"` matches `X.Y.Z`
  - `"update_hash"` starts with `"sha512:"`
  - `"update_link"` points to `https://github.com/lemingshen/Prism/releases/download/vX.Y.Z/zotero-prism-X.Y.Z.xpi` and returns `200`/`302`:
    ```bash
    curl -fsSI -L "https://github.com/lemingshen/Prism/releases/download/vX.Y.Z/zotero-prism-X.Y.Z.xpi" | head -n 5
    ```
- [ ] **End-to-end Zotero Auto-Update test**
  - In a normal Zotero running the **previous** Prism version, open **Tools → Plugins → ⚙ → Check for Updates**.
  - Confirm Zotero discovers `vX.Y.Z`, installs it cleanly without hash errors, and starts Prism properly.
- [ ] **Verify Direct Feedback inside the GitHub-built `.xpi`**
  - On the **GitHub-downloaded / auto-updated** `.xpi` (not your local build), open **Prism Settings → Feedback**.
  - Confirm the badge shows **Direct Send** (proving GitHub Secret `PRISM_FEEDBACK_ENDPOINT` was injected) and send one live test message to verify `james.leming.shen@gmail.com` receives it.
- [ ] **Verify in-app Update Indicator**
  - Open **Prism Settings → General & Persona → About & Updates** → click **Check Now** → confirm it reports `Up to date (vX.Y.Z)`.

---

## 5. Common Pitfalls & Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Release workflow fails at *"Resolve and validate release version tag"* | Git tag (e.g., `v1.1.0`) doesn't match `"version"` in `package.json` | Update `package.json`, push commit, delete/recreate tag or bump to next patch |
| GitHub Release has auto-generated commit list instead of changelog | `CHANGELOG.md` missing `## [X.Y.Z]` heading (e.g., wrote `## [v1.1.0]` or left under `[Unreleased]`) | Fix heading to `## [X.Y.Z] - YYYY-MM-DD`, push, and re-run workflow via `workflow_dispatch` |
| Published `.xpi` still opens system email app for Feedback | `PRISM_FEEDBACK_ENDPOINT` wasn't added to GitHub Actions Secrets (or had a typo) | Add the secret in GitHub Repo Settings, then re-run **Release & Zotero Auto-Update** via `workflow_dispatch` |
| Zotero *Check for Updates* shows no update | Tested with same or higher version already installed, repo is private, or version had `-beta` (writes `update-beta.json`, not `update.json`) | Verify `curl .../download/release/update.json`, confirm repo is public, and test upgrading from a strictly lower version |
| Google Apps Script feedback stops working after editing script | Created a *New deployment* instead of updating the existing deployment version | Update `PRISM_FEEDBACK_ENDPOINT` secret (and local `.env`) to the new `/exec` URL, or edit the existing deployment next time |

---

## 6. Hotfix / Rollback Procedure

If a published release has a critical regression:
- **Do NOT delete tags or downgrade `update.json` to an older version** — Zotero's Add-ons Manager only auto-updates to versions **strictly greater** than what users already installed.
- Instead, immediately fix the issue, bump the patch version (`X.Y.(Z+1)`), update `CHANGELOG.md`, run `npm run check`, and tag/push `vX.Y.(Z+1)` so affected users auto-update cleanly.
- Optionally mark the broken GitHub Release description with a clear warning banner pointing users to the fixed patch release.

---

## Quick Command Cheat Sheet

```bash
# 1. Bump version in package.json & package-lock.json
npm version 1.1.0 --no-git-tag-version

# 2. Update CHANGELOG.md (move items under `## [1.1.0] - YYYY-MM-DD`)

# 3. Full local verification + production build
npm run check

# 4. Commit, tag, and push (triggers .github/workflows/release.yml)
git add package.json package-lock.json CHANGELOG.md
git commit -m "chore(release): prepare v1.1.0"
git tag -a v1.1.0 -m "Release v1.1.0"
git push origin main v1.1.0

# 5. Verify live Zotero auto-update manifest after Actions completes
curl -fsSL https://github.com/lemingshen/Prism/releases/download/release/update.json
```
