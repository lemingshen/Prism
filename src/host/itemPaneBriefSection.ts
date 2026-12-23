/**
 * Native Zotero 7–10 Item Info Pane "Prism Brief" Section (Epic 16: FR-16.1–FR-16.3).
 *
 * Registers via `Zotero.ItemPaneManager.registerSection` (with graceful no-op fallback if
 * unavailable on older builds). Renders using pure XHTML DOM APIs (`createElementNS` +
 * `textContent` — zero `<button>`/`<input>` inside `innerHTML` for Gecko `nsTreeSanitizer`
 * safety), native Zotero CSS variables (Light & Dark themes), and 6-locale UI strings.
 */

import { resolveUiLocale, sanitizeUiLocalePreference, t, type ResolvedUiLocale } from "../core/i18n";
import { formatBriefAsPlainText } from "../core/paperBrief";
import type { ProviderRuntime } from "../core/providers/client";
import type { PrismPaperBrief } from "../core/types";
import { getPref, observePref } from "../utils/prefs";
import { logger } from "./logger";
import {
  paperBriefManager,
  type PaperBriefPrivacyBlock,
} from "./paperBriefManager";
import { formatZoteroError } from "./zoteroDbHelpers";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const BRIEF_PANE_ID = "prism-paper-brief";
const BRIEF_STYLE_ID = "prism-brief-pane-styles";

export interface ItemPaneBriefHostBridge {
  getModelsByProvider: () => Record<string, string[]>;
  getProviderRuntime: () => ProviderRuntime | undefined;
  openFollowUpInPrism: (paper: Zotero.Item, sourceWin?: Window | null) => void;
  openSettingsProviders: (sourceWin?: Window | null) => void;
}

interface MountedSectionState {
  body: HTMLDivElement;
  doc: Document;
  refresh: () => Promise<void>;
  currentItemKey: string | null;
  lastErrorByKey: Map<string, string>;
  privacyBlockByKey: Map<string, PaperBriefPrivacyBlock>;
  staleByKey: Map<string, boolean>;
  lastRenderSig?: string;
  asyncLookupTimer?: number | null;
  autoGenTimer?: number | null;
}

const BRIEF_STYLES_CSS = `
.prism-brief-root {
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
  line-height: 1.48;
  color: var(--fill-primary, inherit);
  padding: 2px 0 4px;
}
.prism-brief-stale-pill {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 500;
  color: #b45309;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.35);
}
@media (prefers-color-scheme: dark) {
  .prism-brief-stale-pill {
    color: #fbbf24;
    background: rgba(245, 158, 11, 0.16);
    border-color: rgba(251, 191, 36, 0.32);
  }
}
.prism-brief-section-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.prism-brief-label {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--fill-secondary, rgba(127, 127, 127, 0.86));
}
.prism-brief-text {
  margin: 0;
  color: var(--fill-primary, inherit);
  white-space: pre-wrap;
  word-break: break-word;
  user-select: text;
  -moz-user-select: text;
}
.prism-brief-list {
  margin: 2px 0 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  user-select: text;
  -moz-user-select: text;
}
.prism-brief-list li {
  color: var(--fill-primary, inherit);
  word-break: break-word;
}
.prism-brief-meta {
  font-size: 10.5px;
  color: var(--fill-secondary, rgba(127, 127, 127, 0.8));
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
  padding-top: 2px;
}
.prism-brief-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  padding-top: 2px;
}
.prism-brief-btn {
  appearance: none;
  -moz-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 4px 9px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  cursor: pointer;
  border: 1px solid var(--fill-quinary, rgba(127, 127, 127, 0.25));
  background: var(--material-background, rgba(127, 127, 127, 0.08));
  color: var(--fill-primary, inherit);
  transition: background-color 120ms ease, border-color 120ms ease;
}
.prism-brief-btn:hover:not(:disabled) {
  background: var(--fill-quarternary, rgba(127, 127, 127, 0.16));
}
.prism-brief-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.prism-brief-btn-primary {
  background: var(--accent-blue, #3b82f6);
  border-color: var(--accent-blue, #3b82f6);
  color: #ffffff;
}
.prism-brief-btn-primary:hover:not(:disabled) {
  filter: brightness(1.06);
  background: var(--accent-blue, #2563eb);
}
.prism-brief-btn-inline {
  padding: 2px 7px;
  font-size: 11px;
}
.prism-brief-empty {
  display: flex;
  flex-direction: column;
  gap: 7px;
  align-items: flex-start;
  padding: 4px 0;
}
.prism-brief-hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--fill-secondary, rgba(127, 127, 127, 0.85));
}
.prism-brief-loading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--material-background, rgba(127, 127, 127, 0.07));
  border: 1px solid var(--fill-quinary, rgba(127, 127, 127, 0.18));
}
.prism-brief-loading-left {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11.5px;
  color: var(--fill-primary, inherit);
}
.prism-brief-spinner {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--fill-quinary, rgba(127, 127, 127, 0.3));
  border-top-color: var(--accent-blue, #3b82f6);
  animation: prism-brief-spin 0.8s linear infinite;
  flex-shrink: 0;
}
@keyframes prism-brief-spin {
  to { transform: rotate(360deg); }
}
.prism-brief-alert {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 9px;
  border-radius: 6px;
  font-size: 11.5px;
  border: 1px solid rgba(239, 68, 68, 0.32);
  background: rgba(239, 68, 68, 0.09);
  color: var(--fill-primary, inherit);
}
.prism-brief-alert.is-privacy {
  border-color: rgba(245, 158, 11, 0.38);
  background: rgba(245, 158, 11, 0.1);
}
.prism-brief-alert-title {
  font-weight: 600;
  font-size: 11.5px;
}
`;

function getResolvedLocale(): ResolvedUiLocale {
  let zotLocale = "en-US";
  try {
    const loc = (Zotero as unknown as { locale?: string }).locale;
    if (typeof loc === "string" && loc.trim()) zotLocale = loc.trim();
  } catch {
    // Fallback
  }
  const pref = sanitizeUiLocalePreference(getPref<string>("uiLocale", "auto"));
  return resolveUiLocale(pref, zotLocale);
}

function ensurePaneStyles(doc: Document): void {
  if (doc.getElementById(BRIEF_STYLE_ID)) return;
  try {
    const style = doc.createElementNS(XHTML_NS, "style");
    style.id = BRIEF_STYLE_ID;
    style.textContent = BRIEF_STYLES_CSS;
    (doc.head ?? doc.documentElement)?.appendChild(style);
  } catch {
    // Ignore style injection errors
  }
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElementNS(XHTML_NS, tag) as HTMLElementTagNameMap[K];
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function copyTextToClipboard(win: Window | null, text: string): boolean {
  try {
    const cc = (
      globalThis as unknown as {
        Components?: {
          classes?: Record<string, { getService: (iid: unknown) => { copyString: (s: string) => void } }>;
          interfaces?: { nsIClipboardHelper?: unknown };
        };
      }
    ).Components;
    if (cc?.classes?.["@mozilla.org/widget/clipboardhelper;1"] && cc.interfaces?.nsIClipboardHelper) {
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

function formatBriefTimestamp(ts: number, locale: ResolvedUiLocale): string {
  try {
    return new Date(ts).toLocaleDateString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

class ItemPaneBriefSectionController {
  private registeredKey: string | null = null;
  private bridge: ItemPaneBriefHostBridge | null = null;
  private readonly mounted = new Map<HTMLDivElement, MountedSectionState>();
  private disposers: Array<() => void> = [];

  public register(pluginID: string, bridge: ItemPaneBriefHostBridge): string | null {
    this.bridge = bridge;
    if (
      typeof Zotero === "undefined" ||
      typeof Zotero.ItemPaneManager?.registerSection !== "function"
    ) {
      logger.debug("Zotero.ItemPaneManager.registerSection unavailable; Prism Brief pane skipped.");
      return null;
    }

    if (this.registeredKey) {
      this.unregister();
    }

    const iconUri = "chrome://prism/content/icons/brief-icon.svg";
    const darkIconUri = "chrome://prism/content/icons/brief-icon-dark.svg";

    try {
      const sectionKey = Zotero.ItemPaneManager.registerSection({
        paneID: BRIEF_PANE_ID,
        pluginID,
        sidenav: {
          icon: iconUri,
          darkIcon: darkIconUri,
          l10nID: "prism-brief-section-sidenav",
        },
        header: {
          icon: iconUri,
          darkIcon: darkIconUri,
          l10nID: "prism-brief-section-header",
        },
        onInit: ({ body, doc, refresh }) => {
          ensurePaneStyles(doc);
          this.mounted.set(body, {
            body,
            doc,
            refresh,
            currentItemKey: null,
            lastErrorByKey: new Map(),
            privacyBlockByKey: new Map(),
            staleByKey: new Map(),
          });
        },
        onDestroy: ({ body }) => {
          const prev = this.mounted.get(body);
          if (prev) {
            const view = prev.doc.defaultView;
            if (prev.asyncLookupTimer != null) {
              view?.clearTimeout(prev.asyncLookupTimer);
              prev.asyncLookupTimer = null;
            }
            if (prev.autoGenTimer != null) {
              view?.clearTimeout(prev.autoGenTimer);
              prev.autoGenTimer = null;
            }
          }
          this.mounted.delete(body);
        },
        onItemChange: ({ item, setEnabled, setSectionSummary }) => {
          if (!paperBriefManager.isItemPaneBriefEnabled()) {
            setEnabled(false);
            return;
          }
          const paper = paperBriefManager.resolveTargetPaperItem(item);
          if (!paper) {
            setEnabled(false);
            return;
          }
          setEnabled(true);
          const cached = paperBriefManager.readCachedBriefSync(paper);
          if (cached?.problem) {
            const compact =
              cached.problem.length > 72 ? `${cached.problem.slice(0, 71).trimEnd()}…` : cached.problem;
            setSectionSummary(compact);
          } else {
            setSectionSummary("");
          }
        },
        onRender: ({ body, doc, item, setEnabled, setSectionSummary }) => {
          ensurePaneStyles(doc);
          if (!paperBriefManager.isItemPaneBriefEnabled()) {
            setEnabled(false);
            return;
          }
          const paper = paperBriefManager.resolveTargetPaperItem(item);
          if (!paper) {
            setEnabled(false);
            return;
          }
          setEnabled(true);
          const state = this.ensureMountedState(body, doc);
          state.currentItemKey = paper.key;
          const cached = paperBriefManager.readCachedBriefSync(paper);
          const isStale = state.staleByKey.get(paper.key) ?? false;
          this.renderCard(state, paper, cached, isStale, setSectionSummary);
        },
        onAsyncRender: async ({ body, doc, item, setEnabled, setSectionSummary }) => {
          if (!paperBriefManager.isItemPaneBriefEnabled()) {
            setEnabled(false);
            return;
          }
          const paper = paperBriefManager.resolveTargetPaperItem(item);
          if (!paper) {
            setEnabled(false);
            return;
          }
          const state = this.ensureMountedState(body, doc);
          state.currentItemKey = paper.key;

          // Debounce disk lookup + auto-gen so rapid arrow-key browsing never triggers I/O storms
          const view = doc.defaultView;
          if (state.asyncLookupTimer != null) {
            view?.clearTimeout(state.asyncLookupTimer);
            state.asyncLookupTimer = null;
          }
          if (state.autoGenTimer != null) {
            view?.clearTimeout(state.autoGenTimer);
            state.autoGenTimer = null;
          }

          await new Promise<void>((resolve) => {
            if (view?.setTimeout) {
              state.asyncLookupTimer = view.setTimeout(() => {
                state.asyncLookupTimer = null;
                resolve();
              }, 160);
            } else {
              resolve();
            }
          });
          if (state.currentItemKey !== paper.key) return;

          const lookup = await paperBriefManager.loadCachedBrief(paper);
          if (state.currentItemKey !== paper.key) return;
          state.staleByKey.set(paper.key, lookup.isStale);
          this.renderCard(state, paper, lookup.brief, lookup.isStale, setSectionSummary);

          // Optional opt-in auto-generation for unread/uncached papers (debounced & concurrency-capped)
          if (
            !lookup.brief &&
            paperBriefManager.isAutoGenerateBriefEnabled() &&
            !paperBriefManager.hasAutoAttempted(paper.key) &&
            !paperBriefManager.isGenerating(paper.key) &&
            !paperBriefManager.isAutoGenBusy()
          ) {
            const targetKey = paper.key;
            if (view?.setTimeout) {
              state.autoGenTimer = view.setTimeout(() => {
                state.autoGenTimer = null;
                if (
                  state.currentItemKey !== targetKey ||
                  paperBriefManager.isAutoGenBusy() ||
                  paperBriefManager.isGenerating(targetKey) ||
                  paperBriefManager.hasAutoAttempted(targetKey)
                ) {
                  return;
                }
                paperBriefManager.markAutoAttempted(targetKey);
                void this.triggerGenerate(state, paper, { autoTrigger: true }, setSectionSummary);
              }, 1200);
            }
          }
        },
      });

      if (sectionKey && typeof sectionKey === "string") {
        this.registeredKey = sectionKey;
      } else {
        this.registeredKey = null;
      }
    } catch (err) {
      logger.error(err, "Failed to register Prism Brief ItemPaneManager section");
      this.registeredKey = null;
    }

    // Observe preference changes & remote multi-device brief sync arrivals
    const refreshAll = () => {
      for (const state of this.mounted.values()) {
        void state.refresh().catch(() => {});
      }
    };
    this.disposers.push(
      observePref("enableItemPaneBrief", refreshAll),
      observePref("autoGenerateBriefOnSelect", () => {
        paperBriefManager.clearAutoAttempted();
        refreshAll();
      }),
      observePref("uiLocale", refreshAll),
      paperBriefManager.subscribeSyncUpdates((parentItemKey) => {
        for (const state of this.mounted.values()) {
          if (state.currentItemKey === parentItemKey) {
            state.staleByKey.delete(parentItemKey);
            void state.refresh().catch(() => {});
          }
        }
      }),
    );

    return this.registeredKey;
  }

  public unregister(): void {
    for (const dispose of this.disposers) {
      try {
        dispose();
      } catch {
        // Ignore disposer errors
      }
    }
    this.disposers = [];
    this.mounted.clear();

    if (
      this.registeredKey &&
      typeof Zotero !== "undefined" &&
      typeof Zotero.ItemPaneManager?.unregisterSection === "function"
    ) {
      try {
        Zotero.ItemPaneManager.unregisterSection(this.registeredKey);
      } catch (err) {
        logger.debug(`Failed to unregister Prism Brief section: ${formatZoteroError(err)}`);
      }
    }
    this.registeredKey = null;
    this.bridge = null;
  }

  private ensureMountedState(body: HTMLDivElement, doc: Document): MountedSectionState {
    let state = this.mounted.get(body);
    if (!state) {
      state = {
        body,
        doc,
        refresh: async () => {},
        currentItemKey: null,
        lastErrorByKey: new Map(),
        privacyBlockByKey: new Map(),
        staleByKey: new Map(),
      };
      this.mounted.set(body, state);
    }
    return state;
  }

  private async triggerGenerate(
    state: MountedSectionState,
    paper: Zotero.Item,
    opts?: {
      autoTrigger?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
    },
    setSectionSummary?: (summary: string) => void,
  ): Promise<void> {
    const win = state.doc.defaultView ?? Zotero.getMainWindow?.() ?? null;
    if (!win) return;

    state.lastErrorByKey.delete(paper.key);
    state.privacyBlockByKey.delete(paper.key);

    const modelsByProvider = this.bridge?.getModelsByProvider() ?? {};
    const runtime = this.bridge?.getProviderRuntime();

    const genPromise = paperBriefManager.generateBrief(win, paper, {
      autoTrigger: opts?.autoTrigger,
      overrideProviderId: opts?.overrideProviderId,
      overrideModel: opts?.overrideModel,
      modelsByProvider,
      runtime,
    });

    // Re-render immediately so loading spinner appears while request runs
    if (state.currentItemKey === paper.key) {
      const existing = paperBriefManager.readCachedBriefSync(paper);
      this.renderCard(
        state,
        paper,
        existing,
        state.staleByKey.get(paper.key) ?? false,
        setSectionSummary,
      );
    }

    const result = await genPromise;
    if (result.ok && result.brief) {
      state.staleByKey.set(paper.key, false);
      state.lastErrorByKey.delete(paper.key);
      state.privacyBlockByKey.delete(paper.key);
    } else if (result.privacyBlocked) {
      state.privacyBlockByKey.set(paper.key, result.privacyBlocked);
    } else if (result.error && !result.aborted) {
      state.lastErrorByKey.set(paper.key, result.error);
    }

    // Re-render every mounted pane displaying this paper (handles Library + Reader panes)
    for (const mountedState of this.mounted.values()) {
      if (mountedState.currentItemKey === paper.key) {
        const latest = result.brief ?? paperBriefManager.readCachedBriefSync(paper);
        this.renderCard(
          mountedState,
          paper,
          latest,
          mountedState.staleByKey.get(paper.key) ?? false,
          mountedState === state ? setSectionSummary : undefined,
        );
      }
    }
  }

  private renderCard(
    state: MountedSectionState,
    paper: Zotero.Item,
    brief: PrismPaperBrief | null,
    isStale: boolean,
    setSectionSummary?: (summary: string) => void,
  ): void {
    const { body, doc } = state;
    const locale = getResolvedLocale();
    const tr = (key: Parameters<typeof t>[1], params?: Record<string, string | number>) =>
      t(locale, key, params);

    if (setSectionSummary) {
      if (brief?.problem) {
        setSectionSummary(
          brief.problem.length > 72 ? `${brief.problem.slice(0, 71).trimEnd()}…` : brief.problem,
        );
      } else {
        setSectionSummary("");
      }
    }

    while (body.firstChild) {
      body.removeChild(body.firstChild);
    }

    const root = createEl(doc, "div", "prism-brief-root");
    const isGenerating = paperBriefManager.isGenerating(paper.key);
    const privacyBlocked = state.privacyBlockByKey.get(paper.key) ?? null;
    const lastError = state.lastErrorByKey.get(paper.key) ?? null;

    // 1. Live generation indicator
    if (isGenerating) {
      const loadingRow = createEl(doc, "div", "prism-brief-loading");
      const left = createEl(doc, "div", "prism-brief-loading-left");
      left.appendChild(createEl(doc, "span", "prism-brief-spinner"));
      left.appendChild(createEl(doc, "span", undefined, tr("brief.generating")));
      loadingRow.appendChild(left);

      const cancelBtn = createEl(doc, "button", "prism-brief-btn prism-brief-btn-inline", tr("common.cancel"));
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", () => {
        paperBriefManager.cancelGeneration(paper.key);
        this.renderCard(state, paper, brief, isStale, setSectionSummary);
      });
      loadingRow.appendChild(cancelBtn);
      root.appendChild(loadingRow);
    }

    // 2. Privacy Guardrail block card
    if (privacyBlocked) {
      const alertBox = createEl(doc, "div", "prism-brief-alert is-privacy");
      alertBox.appendChild(createEl(doc, "div", "prism-brief-alert-title", tr("brief.privacyBlockedTitle")));
      const matchedLabels = privacyBlocked.matches
        .slice(0, 2)
        .map((m) => {
          const tags = m.matchedTags.map((tg) => `#${tg}`);
          const cols = (m.matchedCollectionNames ?? m.matchedCollectionKeys).map((c) => `[${c}]`);
          return [...tags, ...cols].join(", ") || m.title;
        })
        .join("; ");
      alertBox.appendChild(
        createEl(
          doc,
          "p",
          "prism-brief-text",
          tr("brief.privacyBlockedDesc", {
            provider: `${privacyBlocked.providerName} · ${privacyBlocked.model}`,
            details: matchedLabels || paper.key,
          }),
        ),
      );

      const actionRow = createEl(doc, "div", "prism-brief-actions");
      if (privacyBlocked.localOptions.length > 0) {
        for (const opt of privacyBlocked.localOptions.slice(0, 2)) {
          const localBtn = createEl(
            doc,
            "button",
            "prism-brief-btn prism-brief-btn-primary prism-brief-btn-inline",
            tr("brief.runWithLocalModel", { name: `${opt.providerName} · ${opt.model}` }),
          );
          localBtn.type = "button";
          localBtn.addEventListener("click", () => {
            void this.triggerGenerate(
              state,
              paper,
              { overrideProviderId: opt.profileId, overrideModel: opt.model },
              setSectionSummary,
            );
          });
          actionRow.appendChild(localBtn);
        }
      } else {
        const cfgBtn = createEl(
          doc,
          "button",
          "prism-brief-btn prism-brief-btn-primary prism-brief-btn-inline",
          tr("brief.configureLocalModel"),
        );
        cfgBtn.type = "button";
        cfgBtn.addEventListener("click", () => {
          this.bridge?.openSettingsProviders(doc.defaultView);
        });
        actionRow.appendChild(cfgBtn);
      }
      alertBox.appendChild(actionRow);
      root.appendChild(alertBox);
    }

    // 3. Error banner (non-privacy errors)
    if (lastError && !isGenerating) {
      const errBox = createEl(doc, "div", "prism-brief-alert");
      errBox.appendChild(createEl(doc, "div", "prism-brief-alert-title", tr("brief.errorTitle")));
      errBox.appendChild(createEl(doc, "p", "prism-brief-text", lastError));
      root.appendChild(errBox);
    }

    // 4. Cached / Generated Structured Brief Card
    if (brief) {
      if (isStale && !isGenerating) {
        const stalePill = createEl(doc, "div", "prism-brief-stale-pill");
        stalePill.appendChild(createEl(doc, "span", undefined, tr("brief.staleNotice")));
        const refreshBtn = createEl(
          doc,
          "button",
          "prism-brief-btn prism-brief-btn-inline",
          tr("brief.refreshBtn"),
        );
        refreshBtn.type = "button";
        refreshBtn.addEventListener("click", () => {
          void this.triggerGenerate(state, paper, undefined, setSectionSummary);
        });
        stalePill.appendChild(refreshBtn);
        root.appendChild(stalePill);
      }

      if (brief.problem) {
        const sec = createEl(doc, "div", "prism-brief-section-block");
        sec.appendChild(createEl(doc, "div", "prism-brief-label", tr("brief.sectionProblem")));
        sec.appendChild(createEl(doc, "p", "prism-brief-text", brief.problem));
        root.appendChild(sec);
      }
      if (brief.method) {
        const sec = createEl(doc, "div", "prism-brief-section-block");
        sec.appendChild(createEl(doc, "div", "prism-brief-label", tr("brief.sectionMethod")));
        sec.appendChild(createEl(doc, "p", "prism-brief-text", brief.method));
        root.appendChild(sec);
      }
      if (brief.keyResults.length > 0) {
        const sec = createEl(doc, "div", "prism-brief-section-block");
        sec.appendChild(createEl(doc, "div", "prism-brief-label", tr("brief.sectionKeyResults")));
        const ul = createEl(doc, "ul", "prism-brief-list");
        for (const bullet of brief.keyResults) {
          ul.appendChild(createEl(doc, "li", undefined, bullet));
        }
        sec.appendChild(ul);
        root.appendChild(sec);
      }
      if (brief.limitations) {
        const sec = createEl(doc, "div", "prism-brief-section-block");
        sec.appendChild(createEl(doc, "div", "prism-brief-label", tr("brief.sectionLimitations")));
        sec.appendChild(createEl(doc, "p", "prism-brief-text", brief.limitations));
        root.appendChild(sec);
      }

      const modelLabel = brief.providerName ? `${brief.providerName} · ${brief.model}` : brief.model;
      const metaRow = createEl(
        doc,
        "div",
        "prism-brief-meta",
        `${modelLabel} · ${formatBriefTimestamp(brief.generatedAt, locale)}`,
      );
      root.appendChild(metaRow);

      // Action bar: Ask Follow-Up in Prism, Regenerate, Copy
      const actions = createEl(doc, "div", "prism-brief-actions");

      const askBtn = createEl(
        doc,
        "button",
        "prism-brief-btn prism-brief-btn-primary",
        tr("brief.askFollowUpBtn"),
      );
      askBtn.type = "button";
      askBtn.addEventListener("click", () => {
        this.bridge?.openFollowUpInPrism(paper, doc.defaultView);
      });
      actions.appendChild(askBtn);

      const regenBtn = createEl(doc, "button", "prism-brief-btn", tr("brief.regenerateBtn"));
      regenBtn.type = "button";
      regenBtn.disabled = isGenerating;
      regenBtn.addEventListener("click", () => {
        void this.triggerGenerate(state, paper, undefined, setSectionSummary);
      });
      actions.appendChild(regenBtn);

      const copyBtn = createEl(doc, "button", "prism-brief-btn", tr("common.copy"));
      copyBtn.type = "button";
      copyBtn.addEventListener("click", () => {
        const paperTitle = String(paper.getField?.("title") ?? "").trim();
        const plain = formatBriefAsPlainText(brief, {
          paperTitle,
          problem: tr("brief.sectionProblem"),
          method: tr("brief.sectionMethod"),
          keyResults: tr("brief.sectionKeyResults"),
          limitations: tr("brief.sectionLimitations"),
        });
        if (copyTextToClipboard(doc.defaultView, plain)) {
          copyBtn.textContent = tr("common.copied");
          doc.defaultView?.setTimeout(() => {
            copyBtn.textContent = tr("common.copy");
          }, 1500);
        }
      });
      actions.appendChild(copyBtn);

      root.appendChild(actions);
    } else if (!isGenerating) {
      // 5. Empty state CTA
      const empty = createEl(doc, "div", "prism-brief-empty");
      empty.appendChild(createEl(doc, "p", "prism-brief-hint", tr("brief.emptyDesc")));

      const fastResolved = paperBriefManager.resolveFastProfileSummary({
        modelsByProvider: this.bridge?.getModelsByProvider(),
      });
      const actions = createEl(doc, "div", "prism-brief-actions");

      const genBtn = createEl(
        doc,
        "button",
        "prism-brief-btn prism-brief-btn-primary",
        tr("brief.generateBtn"),
      );
      genBtn.type = "button";
      genBtn.disabled = !fastResolved;
      genBtn.addEventListener("click", () => {
        void this.triggerGenerate(state, paper, undefined, setSectionSummary);
      });
      actions.appendChild(genBtn);

      if (!fastResolved) {
        const cfgBtn = createEl(doc, "button", "prism-brief-btn", tr("brief.configureModelBtn"));
        cfgBtn.type = "button";
        cfgBtn.addEventListener("click", () => {
          this.bridge?.openSettingsProviders(doc.defaultView);
        });
        actions.appendChild(cfgBtn);
      }

      empty.appendChild(actions);

      if (fastResolved) {
        empty.appendChild(
          createEl(
            doc,
            "div",
            "prism-brief-meta",
            tr("brief.modelHint", {
              model: `${fastResolved.profile.name} · ${fastResolved.profile.model}`,
            }),
          ),
        );
      }

      root.appendChild(empty);
    }

    body.appendChild(root);
  }
}

export const itemPaneBriefSection = new ItemPaneBriefSectionController();
