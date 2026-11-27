---
name: zotero-prism-debug
description: >-
  Diagnoses live Zotero Prism plugin bugs (missing UI elements, citation rendering,
  streaming, PDF jump/highlight, feedback HTTP endpoints, and build/hot-reload mismatches)
  using dev sandbox logs, built bundles, esbuild smoke tests, and HTTP probes. Use when a
  feature passes unit tests but misbehaves inside Zotero (`npm run dev` or installed `.xpi`).
---

# Debugging Prism Inside Live Zotero

Follow this evidence-first sequence before guessing or tweaking prompts when something works in Vitest but fails inside Zotero.

## 1. Check Live Dev Logs First
Inspect the latest Zotero dev log in `.scaffold/logs/` for Prism telemetry (`Chat request started/finished`, `citations=`, `Native raw PDF`, errors):

```bash
LATEST=$(ls -t .scaffold/logs/zotero-*.log 2>/dev/null | head -n 1)
grep -E "\[Prism\]|Chat request|citations=|Native raw PDF|Error" "$LATEST" | tail -n 40
```

- If `citations=N` (`N > 0`) appears in the log while badges are missing in the UI, the issue is in **rendering or Gecko DOM sanitization**, not the LLM prompt.

## 2. Inspect Saved Dev Sandbox Chat State (Data vs. Render Isolation)
Check the latest isolated dev chat store under `.scaffold/data/storage/*/prism-chat-history.json` (dev sandbox only — never inspect personal Zotero profiles):

- Note that message text parts use `type: "markdown"` (not only `"text"`).
- Verify whether inline `[1]`..`[N]` markers exist in `parts` and whether `citations` anchors are populated.

## 3. Run Local TypeScript Module Smoke Tests Without Installing `tsx`
Use the workspace's installed `esbuild` + Node ESM instead of `npx tsx` (which prompts to install):

```bash
node --input-type=module -e '
import { build } from "esbuild";
const res = await build({
  entryPoints: ["src/core/markdown/markdownItEngine.ts"],
  bundle: true, write: false, format: "esm", platform: "node",
});
const mod = await import("data:text/javascript;base64," + Buffer.from(res.outputFiles[0].text).toString("base64"));
console.log(mod.renderMarkdownDocument("Claim [1].", [{ id: "1", itemKey: "K1", pageNumber: 2, pageIndex: 1, quoteSnippet: "Quote" }]));
'
```

- Verify rendered Markdown HTML contains **no `<button>` or `<input>` tags** (Gecko's `chrome://` `nsTreeSanitizer` strips them during `innerHTML`).

## 4. Verify Built Bundle Freshness & Compiled Env Defines
Confirm `.scaffold/build/addon/content/scripts/` timestamps and compiled strings match your latest edit and `.env`:

```bash
ls -la .scaffold/build/addon/content/scripts/
```

- Because `zotero-plugin.config.ts` bakes `.env` variables (`PRISM_FEEDBACK_ENDPOINT`, `PRISM_WEB3FORMS_KEY`) at startup/build time, editing `.env` requires restarting `npm run dev` or re-running `npm run build`.

## 5. Probe Feedback HTTPS Endpoints Safely
When diagnosing direct feedback delivery errors (e.g., `HTTP 401`):
- Verify Google Apps Script URLs end in `/exec` (never `/dev` test deployments or a truncated trailing `/`).
- Test safely with an empty message (`{"message":""}` sends zero emails) and **omit `-X POST`** when passing `-L` so `curl` follows Google's `302` redirect as `GET` (matching Gecko `XMLHttpRequest` / RFC 7231):

```bash
curl -sS -i -L "$PRISM_FEEDBACK_ENDPOINT" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  --data-raw '{"message":""}'
```

- Expected healthy response: `HTTP/2 302` followed by `HTTP/2 200` with `{"ok":false,"error":"Empty feedback message."}`.

## 6. Final Verification
After applying a fix, always run:

```bash
npm run check
```
