# Prism (zotero-prism) Engineering & UX Rules

## Gecko / Zotero `chrome://` DOM & CSS Guardrails
- **No `<button>` or `<input>` inside `innerHTML` / `dangerouslySetInnerHTML`:** Zotero's privileged `chrome://` documents run Gecko's `nsTreeSanitizer` on `innerHTML`, which silently deletes `<button>`/`<input>` elements (including their text) and strips `data-*` attributes. For rendered Markdown HTML (`src/core/markdown/markdownItEngine.ts` + `src/ui/components/MarkdownRenderer.tsx`), emit sanitizer-safe `<span>` elements with class-encoded indices (e.g., `prism-cit-idx-N`, `prism-copy-idx-N`), hydrate `role`, `tabindex`, `aria-*`, and `dataset` via direct DOM APIs in `useLayoutEffect`, and match delegated events by class name (`a.prism-md-link`, `img.prism-md-inline-image`, `.prism-citation-chip`, `.prism-code-copy`) rather than relying solely on `data-*`.
- **No persistent `transform` / `filter` / `backdrop-filter` on modal containers:** `PrismSelect` renders menus with `position: fixed; z-index: 9999` using viewport coordinates. Put `backdrop-filter` only on the modal backdrop (`z-index: 200`), keep `.prism-settings-modal` free of steady-state transforms, and let `Escape` close an open `.prism-select-menu` before dismissing the modal.
- **No `<PrismSelect>` or multiple `<input>`s inside `<label>`:** Wrap `<PrismSelect>` fields in `<div class="prism-field">` so Gecko does not double-toggle or misroute clicks.
- **Zero-CDN offline UI:** Never reference external CDN scripts, fonts, or stylesheets from `chrome://` frames; bundle all assets offline and support both Zotero Light and Dark themes (`--prism-*` tokens) plus `--prism-ui-scale`.

## Settings & Chat UX Invariants
- **Centered modals for Settings editors:** Add/Edit/Import forms for long Settings lists (Skills, External MCP Servers) must open in a viewport-centered modal dialog (`role="dialog"`, `aria-modal="true"`, `onMouseDown` backdrop check, `Escape` dismissal) so the user's scroll position in the list is preserved.
- **Inline paper references (no bottom drawer):** Embed paper citations directly inside assistant prose as compact numbered badges (`1`, `2`, …) with an anchored hover preview card (author-year, page number, verbatim quote, clickable footer) and click-to-jump multi-pulse flashing highlight in Zotero Reader. Do not re-add a bottom collapsible citations drawer.
- **Fetched-only model lists:** Never display hardcoded/unfetched preset model names in Settings or Sidebar; show only live-fetched models sorted by release recency (default cap of 5 + inline `+ Add model`).
- **Independent translation language:** Keep `/translate` target language (`translationLanguage` / `customTranslationLanguage`) independent from the general chat response language.
- **Sent user message chips:** Display attached `@` mentions and invoked `/skill` or MCP tool pills on sent user messages and preserve them across Edit & Regenerate.

## Codebase, Localization & Verification Constraints
- **6-locale i18n parity:** Every new or modified UI string must be updated across `src/core/locales/{enUS,zhCN,zhHK,jaJP,koKR}.ts` (`enGB.ts` inherits `enUS.ts`) so `tests/core/i18n.test.ts` stays 100% green.
- **No Node built-ins in `tests/`:** `tsconfig.json` excludes `@types/node`; keep tests pure TypeScript with zero `node:*` imports.
- **Feedback endpoint & recipient:** Default feedback recipient is `james.leming.shen@gmail.com`. Direct delivery uses `PRISM_FEEDBACK_ENDPOINT` (or `PRISM_WEB3FORMS_KEY`) from local `.env` (gitignored) and GitHub Actions Secrets — never commit secrets or `.env`.
- **Mandatory check before finishing:** Always run `npm run check` (`tsc --noEmit && eslint src tests && vitest run && node scripts/build.mjs`) and confirm 0 errors, 0 lint warnings, all tests passing, and a clean `.xpi` build.
