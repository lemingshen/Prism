/**
 * Zotero Reader Inline Selection Auto-Translation Popup Card & Unified Popup Styling
 * (inspired by "Translation for Zotero" / zotero-pdf-translate).
 *
 * Uses pure DOM creation APIs (`createElement` / `createElementNS` + `textContent`,
 * zero `<button>`/`<input>` in `innerHTML`) for strict Gecko `nsTreeSanitizer`
 * compatibility, pixel-flush sizing inside Zotero's native popup width, and seamless
 * Light/Dark adaptation via CSS `color-mix(in srgb, currentColor ...)`.
 */

import {
  BILINGUAL_ENGINE_CATALOG,
  BILINGUAL_TARGET_LANGUAGES,
  resolveBilingualTargetLanguage,
} from "../core/bilingualReader";
import { t, type ResolvedUiLocale } from "../core/i18n";
import { parseResearchPersonaPref } from "../core/persona";
import type { ProviderRuntime } from "../core/providers/client";
import {
  cleanSelectionForPopupTranslation,
  mergeTranslationIntoAnnotationComment,
} from "../core/selectionPopupTranslate";
import type { BilingualConfiguredEngineId } from "../core/types";
import { getPref } from "../utils/prefs";
import {
  bilingualReaderManager,
  type PopupSelectionTranslateResult,
} from "./bilingualReaderManager";
import { logger } from "./logger";

const POPUP_STYLE_ID = "prism-selection-translate-styles";
const SVG_NS = "http://www.w3.org/2000/svg";

const COMPACT_LANG_PILL_LABELS: Record<string, string> = {
  "zh-CN": "简中",
  "zh-TW": "繁中",
  en: "EN",
  ja: "日本語",
  ko: "한국어",
  fr: "FR",
  de: "DE",
  es: "ES",
  ru: "RU",
  pt: "PT",
  it: "IT",
  ar: "AR",
  vi: "VI",
  th: "TH",
};

const POPUP_STYLES_CSS = `
.view-popup.selection-popup:has(.prism-sel-trans-card),
.selection-popup:has(.prism-sel-trans-card),
.view-popup.annotation-popup:has(.prism-sel-trans-card),
.annotation-popup:has(.prism-sel-trans-card),
.prism-wide-popup {
  width: min(360px, calc(100vw - 24px)) !important;
  min-width: min(320px, calc(100vw - 24px)) !important;
  max-width: min(400px, calc(100vw - 24px)) !important;
  box-sizing: border-box !important;
}
.prism-wide-popup-slot {
  width: 100% !important;
  max-width: 100% !important;
  min-width: 0 !important;
  box-sizing: border-box !important;
}
.prism-reader-popup-root {
  display: flex;
  flex-direction: column;
  gap: 7px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  margin-top: 2px;
  box-sizing: border-box;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
}
.prism-sel-trans-card {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 7px 9px 8px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, currentColor 11%, transparent);
  background: color-mix(in srgb, currentColor 5%, transparent);
  color: inherit;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow: hidden;
}
.prism-sel-trans-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  padding-bottom: 5px;
  border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
}
.prism-sel-trans-meta {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
  flex: 1 1 auto;
}
.prism-sel-trans-sep {
  opacity: 0.35;
  font-size: 10px;
  line-height: 1;
  user-select: none;
  flex-shrink: 0;
}
.prism-sel-trans-chip {
  appearance: none;
  -moz-appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  max-width: 100%;
  padding: 2px 5px;
  border-radius: 5px;
  border: 1px solid transparent;
  background: transparent;
  color: color-mix(in srgb, currentColor 68%, transparent);
  font-size: 10.5px;
  font-weight: 550;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.prism-sel-trans-chip:hover {
  background: color-mix(in srgb, currentColor 9%, transparent);
  color: inherit;
}
.prism-sel-trans-chip.is-active {
  border-color: color-mix(in srgb, #3b82f6 38%, transparent);
  background: color-mix(in srgb, #3b82f6 16%, transparent);
  color: color-mix(in srgb, #60a5fa 80%, currentColor);
}
.prism-sel-trans-actions {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}
.prism-sel-trans-ai-btn {
  appearance: none;
  -moz-appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 3.5px;
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, #8b5cf6 32%, transparent);
  background: color-mix(in srgb, #8b5cf6 11%, transparent);
  color: color-mix(in srgb, #a78bfa 76%, currentColor);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
}
.prism-sel-trans-ai-btn:hover {
  border-color: color-mix(in srgb, #a78bfa 52%, transparent);
  background: color-mix(in srgb, #8b5cf6 20%, transparent);
  color: color-mix(in srgb, #c4b5fd 85%, currentColor);
}
.prism-sel-trans-ai-btn.is-active {
  border-color: color-mix(in srgb, #a78bfa 62%, transparent);
  background: color-mix(in srgb, #8b5cf6 26%, transparent);
  color: color-mix(in srgb, #ddd6fe 90%, currentColor);
}
.prism-sel-trans-ai-btn.is-loading svg {
  animation: prism-sel-trans-pulse 1.1s ease-in-out infinite;
}
.prism-sel-trans-icon-btn {
  appearance: none;
  -moz-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 5px;
  border: 1px solid transparent;
  background: transparent;
  color: color-mix(in srgb, currentColor 62%, transparent);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}
.prism-sel-trans-icon-btn:hover:not(:disabled) {
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: inherit;
}
.prism-sel-trans-icon-btn:disabled {
  opacity: 0.32;
  cursor: default;
}
.prism-sel-trans-icon-btn.is-success {
  color: #34d399;
}
.prism-sel-trans-picker {
  display: none;
  flex-wrap: wrap;
  gap: 4px;
  padding: 5px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  background: color-mix(in srgb, currentColor 4%, transparent);
  box-sizing: border-box;
  max-width: 100%;
}
.prism-sel-trans-picker.is-open {
  display: flex;
}
.prism-sel-trans-opt {
  appearance: none;
  -moz-appearance: none;
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
  background: transparent;
  color: color-mix(in srgb, currentColor 76%, transparent);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.3;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.prism-sel-trans-opt:hover {
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: inherit;
}
.prism-sel-trans-opt.is-active {
  border-color: color-mix(in srgb, #3b82f6 42%, transparent);
  background: color-mix(in srgb, #3b82f6 18%, transparent);
  color: color-mix(in srgb, #60a5fa 82%, currentColor);
  font-weight: 600;
}
.prism-sel-trans-body {
  font-size: 13px;
  line-height: 1.64;
  letter-spacing: 0.01em;
  max-height: 224px;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 4px;
  white-space: pre-wrap;
  word-break: break-word;
  overflow-wrap: anywhere;
  user-select: text;
  -moz-user-select: text;
  color: inherit;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, currentColor 24%, transparent) transparent;
}
.prism-sel-trans-body.is-scrollable:not(.is-at-bottom) {
  mask-image: linear-gradient(to bottom, #000 0%, #000 84%, transparent 100%);
  -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 84%, transparent 100%);
}
.prism-sel-trans-loading {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px 0;
}
.prism-sel-trans-skel {
  height: 9px;
  border-radius: 4px;
  background: color-mix(in srgb, currentColor 12%, transparent);
  animation: prism-sel-trans-pulse 1.25s ease-in-out infinite;
}
.prism-sel-trans-skel.is-short {
  width: 70%;
  animation-delay: 140ms;
}
.prism-sel-trans-loading-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: color-mix(in srgb, currentColor 54%, transparent);
}
.prism-sel-trans-spinner {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 1.5px solid color-mix(in srgb, currentColor 22%, transparent);
  border-top-color: color-mix(in srgb, #60a5fa 80%, currentColor);
  animation: prism-sel-trans-spin 0.75s linear infinite;
  flex-shrink: 0;
}
@keyframes prism-sel-trans-spin {
  to { transform: rotate(360deg); }
}
@keyframes prism-sel-trans-pulse {
  0%, 100% { opacity: 0.45; }
  50% { opacity: 0.9; }
}
.prism-sel-trans-status {
  font-size: 11.5px;
  line-height: 1.5;
  color: color-mix(in srgb, currentColor 72%, transparent);
}
.prism-sel-trans-status.is-error {
  color: #dc2626;
}
:root[data-color-scheme="dark"] .prism-sel-trans-status.is-error,
[data-color-scheme="dark"] .prism-sel-trans-status.is-error {
  color: #f87171;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-color-scheme="light"]) .prism-sel-trans-status.is-error {
    color: #f87171;
  }
}
.prism-sel-trans-note {
  font-size: 10px;
  line-height: 1.4;
  color: color-mix(in srgb, currentColor 54%, transparent);
  padding-top: 2px;
}
.prism-sel-trans-footer {
  display: flex;
  align-items: center;
  padding-top: 5px;
  border-top: 1px solid color-mix(in srgb, currentColor 8%, transparent);
}
.prism-sel-trans-save-btn {
  appearance: none;
  -moz-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, currentColor 13%, transparent);
  background: color-mix(in srgb, currentColor 5%, transparent);
  color: color-mix(in srgb, currentColor 82%, transparent);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.prism-sel-trans-save-btn:hover:not(:disabled) {
  background: color-mix(in srgb, currentColor 11%, transparent);
  border-color: color-mix(in srgb, currentColor 22%, transparent);
  color: inherit;
}
.prism-sel-trans-save-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.prism-sel-trans-save-btn.is-saved {
  opacity: 1;
  border-color: color-mix(in srgb, #10b981 36%, transparent);
  background: color-mix(in srgb, #10b981 12%, transparent);
  color: #34d399;
}
.prism-popup-actions-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.prism-reader-popup-root:has(.prism-sel-trans-card) .prism-popup-actions-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.prism-reader-popup-root:has(.prism-sel-trans-card) .prism-popup-actions-grid .prism-popup-btn {
  flex: 1 1 auto;
}
.prism-popup-btn {
  appearance: none;
  -moz-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  height: 26px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  background: color-mix(in srgb, currentColor 5%, transparent);
  color: color-mix(in srgb, currentColor 90%, transparent);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.prism-popup-btn:hover {
  background: color-mix(in srgb, currentColor 11%, transparent);
  border-color: color-mix(in srgb, currentColor 24%, transparent);
  color: inherit;
}
.prism-popup-btn:active {
  background: color-mix(in srgb, currentColor 16%, transparent);
}
.prism-popup-btn.is-primary {
  border-color: color-mix(in srgb, #3b82f6 42%, transparent);
  background: color-mix(in srgb, #3b82f6 18%, transparent);
  color: color-mix(in srgb, #60a5fa 76%, currentColor);
  font-weight: 600;
}
.prism-popup-btn.is-primary:hover {
  border-color: color-mix(in srgb, #60a5fa 58%, transparent);
  background: color-mix(in srgb, #3b82f6 28%, transparent);
  color: color-mix(in srgb, #93c5fd 84%, currentColor);
}
.prism-popup-btn.is-span-2 {
  grid-column: 1 / -1;
}
.prism-popup-webai-tray {
  display: none;
  flex-wrap: wrap;
  gap: 4px;
  padding: 5px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, currentColor 10%, transparent);
  background: color-mix(in srgb, currentColor 4%, transparent);
  width: 100%;
  box-sizing: border-box;
}
.prism-popup-webai-tray.is-open {
  display: flex;
}
.prism-popup-webai-tray .prism-popup-btn {
  flex: 1 1 auto;
  height: 24px;
  font-size: 10.5px;
}
`;

export function ensureReaderPopupStyles(doc: Document): void {
  try {
    const existing = doc.getElementById(POPUP_STYLE_ID);
    if (existing) {
      if (existing.textContent !== POPUP_STYLES_CSS) {
        existing.textContent = POPUP_STYLES_CSS;
      }
      return;
    }
    const style = doc.createElement("style");
    style.id = POPUP_STYLE_ID;
    style.textContent = POPUP_STYLES_CSS;
    (doc.head ?? doc.documentElement)?.appendChild(style);
  } catch {
    // Non-fatal style injection failure
  }
}

function createSvgIcon(
  doc: Document,
  kind: "retry" | "copy" | "check" | "bookmark" | "sparkle",
  size = 12,
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const addPath = (d: string) => {
    const p = doc.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  };

  if (kind === "retry") {
    addPath("M13.5 8a5.5 5.5 0 1 1-1.35-3.6");
    addPath("M13.5 2.75V6h-3.25");
  } else if (kind === "copy") {
    const rect = doc.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", "5.5");
    rect.setAttribute("y", "5.5");
    rect.setAttribute("width", "8");
    rect.setAttribute("height", "8");
    rect.setAttribute("rx", "1.5");
    svg.appendChild(rect);
    addPath("M3.5 10.5h-.75A1.25 1.25 0 0 1 1.5 9.25v-6.5A1.25 1.25 0 0 1 2.75 1.5h6.5A1.25 1.25 0 0 1 10.5 2.75v.75");
  } else if (kind === "check") {
    addPath("M3.2 8.4l3.1 3.1 6.5-6.8");
  } else if (kind === "bookmark") {
    addPath("M4 2.5h8a1 1 0 0 1 1 1v10l-5-3-5 3v-10a1 1 0 0 1 1-1z");
  } else if (kind === "sparkle") {
    const star = doc.createElementNS(SVG_NS, "path");
    star.setAttribute(
      "d",
      "M8 1.5L9.55 6.1L14.25 7.65L9.55 9.2L8 13.85L6.45 9.2L1.75 7.65L6.45 6.1L8 1.5Z",
    );
    star.setAttribute("fill", "currentColor");
    star.setAttribute("stroke", "none");
    svg.appendChild(star);
  }
  return svg;
}

function getCompactLangLabel(code: string, fallbackShortLabel: string): string {
  return COMPACT_LANG_PILL_LABELS[code] || fallbackShortLabel;
}

function copyTextLocally(win: Window | null | undefined, text: string): boolean {
  try {
    const cc = (
      globalThis as unknown as {
        Components?: {
          classes?: Record<
            string,
            { getService: (iid: unknown) => { copyString: (s: string) => void } }
          >;
          interfaces?: { nsIClipboardHelper?: unknown };
        };
      }
    ).Components;
    if (
      cc?.classes?.["@mozilla.org/widget/clipboardhelper;1"] &&
      cc.interfaces?.nsIClipboardHelper
    ) {
      const helper = cc.classes["@mozilla.org/widget/clipboardhelper;1"].getService(
        cc.interfaces.nsIClipboardHelper,
      );
      helper.copyString(text);
      return true;
    }
  } catch {
    // Fall through to navigator.clipboard
  }
  try {
    if (win?.navigator?.clipboard?.writeText) {
      void win.navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Ignore clipboard failure
  }
  return false;
}

function stopPopupDismissal(el: HTMLElement): void {
  el.addEventListener("mousedown", (e) => {
    e.stopPropagation();
  });
  el.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
  });
  el.addEventListener("mouseup", (e) => {
    e.stopPropagation();
  });
}

/**
 * Widens the host Zotero Reader popup shell cleanly once mounted (Zotero 7–11 resilient)
 * and clamps its horizontal position so the widened popup never clips off the viewport edge.
 */
function widenHostReaderPopup(doc: Document, anchorEl: HTMLElement): void {
  const win = doc.defaultView;
  if (!win) return;

  const apply = () => {
    if (!anchorEl.isConnected) return;

    // Walk up to locate Zotero's popup shell(s) and positioned overlay root (handles Zotero 7–11 nesting)
    const matchedPopups: HTMLElement[] = [];
    let positionedOverlay: HTMLElement | null = null;
    let cur = anchorEl.parentElement;
    while (cur && cur !== doc.body && cur !== doc.documentElement) {
      if (
        cur.classList.contains("view-popup") ||
        cur.classList.contains("selection-popup") ||
        cur.classList.contains("annotation-popup")
      ) {
        matchedPopups.push(cur);
      }
      const pos = win.getComputedStyle(cur)?.position;
      if (pos === "absolute" || pos === "fixed") {
        positionedOverlay = cur;
        if (matchedPopups.length > 0) {
          break;
        }
      }
      cur = cur.parentElement;
    }

    const outerPopup =
      positionedOverlay ?? matchedPopups[matchedPopups.length - 1] ?? null;
    if (!outerPopup) return;

    if (matchedPopups.length > 0) {
      for (const el of matchedPopups) {
        el.classList.add("prism-wide-popup");
      }
    }
    outerPopup.classList.add("prism-wide-popup");

    // Ensure intermediate slot wrappers between our card and the outer popup stretch full width
    let slot = anchorEl.parentElement;
    while (slot && slot !== outerPopup) {
      if (!slot.classList.contains("prism-wide-popup")) {
        slot.classList.add("prism-wide-popup-slot");
      }
      slot = slot.parentElement;
    }

    // Keep the widened popup strictly inside the visible PDF viewport
    const vw = win.innerWidth || doc.documentElement?.clientWidth || 0;
    if (vw <= 0) return;
    const rect = outerPopup.getBoundingClientRect();
    const margin = 12;
    const inlineLeft = Number.parseFloat(outerPopup.style.left);
    if (!Number.isFinite(inlineLeft)) return;

    if (rect.right > vw - margin) {
      const overflow = rect.right - (vw - margin);
      const nextLeft = Math.max(margin, inlineLeft - overflow);
      outerPopup.style.left = `${Math.round(nextLeft)}px`;
    } else if (rect.left < margin) {
      const underflow = margin - rect.left;
      outerPopup.style.left = `${Math.round(inlineLeft + underflow)}px`;
    }
  };

  win.requestAnimationFrame(() => {
    apply();
    // Re-check one frame later in case Zotero's React effect positions the popup after append
    win.requestAnimationFrame(apply);
  });
}

export interface SelectionTranslateCardParams {
  doc: Document;
  rawText: string;
  locale: ResolvedUiLocale;
  itemKey?: string | null;
  attachmentKey?: string | null;
  libraryID?: number;
  pageNumber?: number | null;
  annotationKey?: string | null;
  getMainWindow?: () => Window | undefined;
  getProviderRuntime?: () => ProviderRuntime | undefined;
}

/**
 * Creates a self-contained inline auto-translation card for Zotero Reader's
 * text-selection or annotation popup. Returns `null` when the selection is empty
 * or purely numeric/punctuation.
 */
export function createSelectionTranslateCard(
  params: SelectionTranslateCardParams,
): HTMLDivElement | null {
  const {
    doc,
    rawText,
    locale,
    itemKey,
    attachmentKey,
    libraryID,
    pageNumber,
    annotationKey,
  } = params;
  const cleaned = cleanSelectionForPopupTranslation(rawText);
  if (cleaned.skippable || !cleaned.text) {
    return null;
  }

  ensureReaderPopupStyles(doc);

  const card = doc.createElement("div");
  card.className = "prism-sel-trans-card";
  stopPopupDismissal(card);

  const head = doc.createElement("div");
  head.className = "prism-sel-trans-head";

  const metaGroup = doc.createElement("div");
  metaGroup.className = "prism-sel-trans-meta";

  const cfgSummary = bilingualReaderManager.getConfigSummary();
  const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
  let activeEngine: BilingualConfiguredEngineId = cfgSummary.engine;
  let activeLang = resolveBilingualTargetLanguage({
    explicitTargetLang: cfgSummary.targetLang,
    persona,
    uiLocale: locale,
  });

  const engineChip = doc.createElement("button");
  engineChip.type = "button";
  engineChip.className = "prism-sel-trans-chip";
  engineChip.title = t(locale, "bilingual.popupSwitchEngineTooltip");
  stopPopupDismissal(engineChip);

  const sepDot = doc.createElement("span");
  sepDot.className = "prism-sel-trans-sep";
  sepDot.textContent = "·";
  sepDot.setAttribute("aria-hidden", "true");

  const langChip = doc.createElement("button");
  langChip.type = "button";
  langChip.className = "prism-sel-trans-chip";
  langChip.title = t(locale, "bilingual.popupSwitchLangTooltip");
  stopPopupDismissal(langChip);

  metaGroup.appendChild(engineChip);
  metaGroup.appendChild(sepDot);
  metaGroup.appendChild(langChip);

  const actions = doc.createElement("div");
  actions.className = "prism-sel-trans-actions";

  const aiEnhanceBtn = doc.createElement("button");
  aiEnhanceBtn.type = "button";
  aiEnhanceBtn.className = "prism-sel-trans-ai-btn";
  aiEnhanceBtn.title = t(locale, "bilingual.popupAiEnhanceTooltip");
  aiEnhanceBtn.setAttribute("aria-label", t(locale, "bilingual.popupAiEnhanceTooltip"));
  aiEnhanceBtn.appendChild(createSvgIcon(doc, "sparkle", 11));
  const aiEnhanceLabel = doc.createElement("span");
  aiEnhanceLabel.textContent = t(locale, "bilingual.popupAiEnhanceBtn");
  aiEnhanceBtn.appendChild(aiEnhanceLabel);
  stopPopupDismissal(aiEnhanceBtn);

  const retryBtn = doc.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "prism-sel-trans-icon-btn";
  retryBtn.title = t(locale, "bilingual.popupRetranslateTooltip");
  retryBtn.setAttribute("aria-label", t(locale, "bilingual.popupRetranslateTooltip"));
  retryBtn.appendChild(createSvgIcon(doc, "retry", 12));
  stopPopupDismissal(retryBtn);

  const copyBtn = doc.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "prism-sel-trans-icon-btn";
  copyBtn.title = t(locale, "common.copy");
  copyBtn.setAttribute("aria-label", t(locale, "common.copy"));
  copyBtn.appendChild(createSvgIcon(doc, "copy", 12));
  copyBtn.disabled = true;
  stopPopupDismissal(copyBtn);

  actions.appendChild(aiEnhanceBtn);
  actions.appendChild(retryBtn);
  actions.appendChild(copyBtn);

  head.appendChild(metaGroup);
  head.appendChild(actions);
  card.appendChild(head);

  // Inline language & engine pickers (in-DOM so clicking never steals focus / dismisses Zotero popup)
  const langPicker = doc.createElement("div");
  langPicker.className = "prism-sel-trans-picker";
  stopPopupDismissal(langPicker);

  const enginePicker = doc.createElement("div");
  enginePicker.className = "prism-sel-trans-picker";
  stopPopupDismissal(enginePicker);

  card.appendChild(langPicker);
  card.appendChild(enginePicker);

  const body = doc.createElement("div");
  body.className = "prism-sel-trans-body";
  card.appendChild(body);

  const syncScrollFade = (): void => {
    const scrollable = body.scrollHeight > body.clientHeight + 3;
    const atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 3;
    body.classList.toggle("is-scrollable", scrollable);
    body.classList.toggle("is-at-bottom", atBottom);
  };
  body.addEventListener("scroll", syncScrollFade, { passive: true });

  if (cleaned.truncated) {
    const noteEl = doc.createElement("div");
    noteEl.className = "prism-sel-trans-note";
    noteEl.textContent = t(locale, "bilingual.popupTruncatedNote");
    card.appendChild(noteEl);
  }

  let saveCommentBtn: HTMLButtonElement | null = null;
  let saveCommentLabel: HTMLSpanElement | null = null;
  if (annotationKey) {
    const footer = doc.createElement("div");
    footer.className = "prism-sel-trans-footer";

    saveCommentBtn = doc.createElement("button");
    saveCommentBtn.type = "button";
    saveCommentBtn.className = "prism-sel-trans-save-btn";
    saveCommentBtn.disabled = true;
    saveCommentBtn.appendChild(createSvgIcon(doc, "bookmark", 11));
    saveCommentLabel = doc.createElement("span");
    saveCommentLabel.textContent = t(locale, "bilingual.popupSaveToComment");
    saveCommentBtn.appendChild(saveCommentLabel);
    stopPopupDismissal(saveCommentBtn);

    footer.appendChild(saveCommentBtn);
    card.appendChild(footer);
  }

  let currentTranslation = "";
  let requestSeq = 0;
  let aiEnhancedMode = false;
  let activeAiModelShortLabel = "";

  const setSaveButtonState = (saved: boolean, disabled: boolean): void => {
    if (!saveCommentBtn || !saveCommentLabel) return;
    saveCommentBtn.disabled = disabled;
    saveCommentBtn.classList.toggle("is-saved", saved);
    saveCommentBtn.textContent = "";
    saveCommentBtn.appendChild(createSvgIcon(doc, saved ? "check" : "bookmark", 11));
    saveCommentLabel.textContent = t(
      locale,
      saved ? "bilingual.popupSavedToComment" : "bilingual.popupSaveToComment",
    );
    saveCommentBtn.appendChild(saveCommentLabel);
  };

  const updateHeaderLabels = (displayEngineLabel?: string, fullModelTooltip?: string): void => {
    if (aiEnhancedMode) {
      const label = displayEngineLabel || activeAiModelShortLabel || t(locale, "bilingual.popupAiEnhanceBtn");
      engineChip.textContent = `✦ ${label} ▾`;
      engineChip.title = fullModelTooltip
        ? `${fullModelTooltip} — ${t(locale, "bilingual.popupSwitchEngineTooltip")}`
        : t(locale, "bilingual.popupSwitchEngineTooltip");
    } else {
      const meta =
        BILINGUAL_ENGINE_CATALOG.find((e) => e.id === activeEngine) ?? BILINGUAL_ENGINE_CATALOG[0]!;
      engineChip.textContent = `${displayEngineLabel || meta.shortLabel} ▾`;
      engineChip.title = t(locale, "bilingual.popupSwitchEngineTooltip");
    }
    langChip.textContent = `${activeLang.shortLabel || getCompactLangLabel(activeLang.code, activeLang.shortLabel)} ▾`;
    aiEnhanceBtn.classList.toggle("is-active", aiEnhancedMode);
  };

  const renderLoading = (isAi = false): void => {
    body.textContent = "";
    body.classList.remove("is-scrollable", "is-at-bottom");

    const wrap = doc.createElement("div");
    wrap.className = "prism-sel-trans-loading";

    const skel1 = doc.createElement("div");
    skel1.className = "prism-sel-trans-skel";
    const skel2 = doc.createElement("div");
    skel2.className = "prism-sel-trans-skel is-short";

    const labelRow = doc.createElement("div");
    labelRow.className = "prism-sel-trans-loading-label";
    const spinner = doc.createElement("span");
    spinner.className = "prism-sel-trans-spinner";
    const label = doc.createElement("span");
    label.textContent = t(
      locale,
      isAi ? "bilingual.popupAiTranslating" : "bilingual.popupTranslating",
    );
    labelRow.appendChild(spinner);
    labelRow.appendChild(label);

    wrap.appendChild(skel1);
    wrap.appendChild(skel2);
    wrap.appendChild(labelRow);
    body.appendChild(wrap);

    aiEnhanceBtn.classList.toggle("is-loading", isAi);
    copyBtn.disabled = true;
    setSaveButtonState(false, true);
  };

  const renderResult = (res: PopupSelectionTranslateResult): void => {
    aiEnhanceBtn.classList.remove("is-loading");
    body.textContent = "";
    if (res.ok && res.translatedText) {
      currentTranslation = res.translatedText;
      body.textContent = res.translatedText;
      copyBtn.disabled = false;
      setSaveButtonState(false, false);
      if (res.aiEnhanced && res.engineShortLabel) {
        activeAiModelShortLabel = res.engineShortLabel;
        updateHeaderLabels(res.engineShortLabel, res.modelLabel);
      } else if (res.engineShortLabel) {
        updateHeaderLabels(res.engineShortLabel);
      }
      doc.defaultView?.requestAnimationFrame(() => syncScrollFade());
      return;
    }

    currentTranslation = "";
    copyBtn.disabled = true;
    setSaveButtonState(false, true);
    body.classList.remove("is-scrollable", "is-at-bottom");

    const status = doc.createElement("div");
    status.className =
      res.privacyBlocked || res.noAiProvider
        ? "prism-sel-trans-status"
        : "prism-sel-trans-status is-error";
    status.textContent = res.noAiProvider
      ? t(locale, "bilingual.popupNoAiProvider")
      : res.privacyBlocked
        ? t(locale, "bilingual.popupPrivacyBlocked")
        : res.error || t(locale, "bilingual.popupFailed");
    body.appendChild(status);
  };

  const runTranslate = (forceRetranslate = false): void => {
    requestSeq += 1;
    const seq = requestSeq;

    if (aiEnhancedMode) {
      updateHeaderLabels();
      renderLoading(true);

      void bilingualReaderManager
        .translateSelectionWithAiContext({
          text: cleaned.text,
          itemKey,
          attachmentKey,
          libraryID,
          pageNumber,
          win: params.getMainWindow?.() ?? doc.defaultView ?? undefined,
          targetLang: activeLang.code,
          forceRetranslate,
          uiLocale: locale,
          runtime: params.getProviderRuntime?.(),
          onTextDelta: (accumulated) => {
            if (seq !== requestSeq) return;
            const trimmed = accumulated.trimStart();
            if (!trimmed) return;
            currentTranslation = trimmed;
            body.textContent = trimmed;
            copyBtn.disabled = false;
            syncScrollFade();
          },
        })
        .then((res) => {
          if (seq !== requestSeq || res.aborted) return;
          renderResult(res);
        })
        .catch((err) => {
          if (seq !== requestSeq) return;
          renderResult({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      return;
    }

    updateHeaderLabels();
    renderLoading(false);

    void bilingualReaderManager
      .translateSelectionSnippet({
        text: cleaned.text,
        itemKey,
        attachmentKey,
        libraryID,
        targetLang: activeLang.code,
        engine: activeEngine,
        forceRetranslate,
        uiLocale: locale,
        runtime: params.getProviderRuntime?.(),
      })
      .then((res) => {
        if (seq !== requestSeq || res.aborted) return;
        renderResult(res);
      })
      .catch((err) => {
        if (seq !== requestSeq) return;
        renderResult({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  };

  const rebuildLangPicker = (): void => {
    langPicker.textContent = "";
    for (const opt of BILINGUAL_TARGET_LANGUAGES) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = `prism-sel-trans-opt${opt.code === activeLang.code ? " is-active" : ""}`;
      btn.textContent = opt.shortLabel;
      stopPopupDismissal(btn);
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        activeLang = opt;
        langPicker.classList.remove("is-open");
        langChip.classList.remove("is-active");
        void bilingualReaderManager.saveConfig({ targetLang: opt.code }).catch(() => {});
        runTranslate(false);
      });
      langPicker.appendChild(btn);
    }
  };

  const rebuildEnginePicker = (): void => {
    enginePicker.textContent = "";
    const freshSummary = bilingualReaderManager.getConfigSummary();
    for (const eng of BILINGUAL_ENGINE_CATALOG) {
      // Show free engines, LibreTranslate, active engine, or any BYOK engine with a saved key
      const hasSavedKey =
        (eng.id === "deepl" && freshSummary.hasDeepLKey) ||
        (eng.id === "microsoft_byok" && freshSummary.hasAzureKey) ||
        (eng.id === "google_byok" && freshSummary.hasGoogleKey);
      if (eng.requiresKey && !hasSavedKey && eng.id !== activeEngine) {
        continue;
      }
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = `prism-sel-trans-opt${!aiEnhancedMode && eng.id === activeEngine ? " is-active" : ""}`;
      btn.textContent = eng.shortLabel;
      stopPopupDismissal(btn);
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        aiEnhancedMode = false;
        activeEngine = eng.id as BilingualConfiguredEngineId;
        enginePicker.classList.remove("is-open");
        engineChip.classList.remove("is-active");
        void bilingualReaderManager
          .saveConfig({ engine: activeEngine })
          .catch(() => {});
        runTranslate(false);
      });
      enginePicker.appendChild(btn);
    }
  };

  langChip.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    enginePicker.classList.remove("is-open");
    engineChip.classList.remove("is-active");
    const nextOpen = !langPicker.classList.contains("is-open");
    if (nextOpen) rebuildLangPicker();
    langPicker.classList.toggle("is-open", nextOpen);
    langChip.classList.toggle("is-active", nextOpen);
  });

  engineChip.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    langPicker.classList.remove("is-open");
    langChip.classList.remove("is-active");
    const nextOpen = !enginePicker.classList.contains("is-open");
    if (nextOpen) rebuildEnginePicker();
    enginePicker.classList.toggle("is-open", nextOpen);
    engineChip.classList.toggle("is-active", nextOpen);
  });

  aiEnhanceBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    langPicker.classList.remove("is-open");
    enginePicker.classList.remove("is-open");
    langChip.classList.remove("is-active");
    engineChip.classList.remove("is-active");
    aiEnhancedMode = !aiEnhancedMode;
    runTranslate(false);
  });

  retryBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    runTranslate(true);
  });

  copyBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!currentTranslation) return;
    if (copyTextLocally(doc.defaultView, currentTranslation)) {
      copyBtn.textContent = "";
      copyBtn.appendChild(createSvgIcon(doc, "check", 12));
      copyBtn.classList.add("is-success");
      copyBtn.title = t(locale, "common.copied");
      doc.defaultView?.setTimeout(() => {
        if (card.isConnected) {
          copyBtn.textContent = "";
          copyBtn.appendChild(createSvgIcon(doc, "copy", 12));
          copyBtn.classList.remove("is-success");
          copyBtn.title = t(locale, "common.copy");
        }
      }, 1500);
    }
  });

  if (saveCommentBtn && annotationKey) {
    saveCommentBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentTranslation || !saveCommentBtn) return;
      saveCommentBtn.disabled = true;
      void (async () => {
        try {
          const libId =
            libraryID ??
            (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
          const annItem = await Zotero.Items.getByLibraryAndKeyAsync(libId, annotationKey);
          if (!annItem || annItem.deleted) {
            setSaveButtonState(false, false);
            return;
          }
          const merged = mergeTranslationIntoAnnotationComment(
            annItem.annotationComment,
            currentTranslation,
          );
          if (merged.changed) {
            annItem.annotationComment = merged.nextComment;
            await annItem.saveTx();
          }
          if (card.isConnected) {
            setSaveButtonState(true, true);
          }
        } catch (err) {
          logger.debug(`Failed saving popup translation to annotation comment: ${String(err)}`);
          if (card.isConnected) {
            setSaveButtonState(false, false);
          }
        }
      })();
    });
  }

  widenHostReaderPopup(doc, card);
  runTranslate(false);
  return card;
}
