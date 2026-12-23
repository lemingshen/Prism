/**
 * Cross-version Zotero 7–11 window, `<library-view>`, and tab compatibility helpers.
 *
 * Zotero 11 (Firefox 153 platform) introduces native support for multiple main windows
 * and multiple `<library-view>` tabs within a single window:
 * - Library tabs no longer always have `tab.id === "zotero-pane"`; use
 *   `Zotero_Tabs.selectedIsLibrary` and `Zotero_Tabs.isLibraryTab(id)` when available.
 * - Only the first `<library-view>` in a window keeps legacy static IDs
 *   (`#zotero-view-item-sidenav`, `#zotero-item-pane-content`, `#zotero-item-pane`);
 *   additional tabs append `-tab-<id>` to IDs and mirror base IDs as CSS classes.
 * - Windows opened for standalone Reader/Note tabs may initially contain zero library
 *   views and dynamically fire `onLibraryViewLoad` / `onLibraryViewUnload` later.
 */

export interface ZoteroLibraryViewLike {
  id?: string;
  tabID?: string;
  tabId?: string;
  getElement?: (baseId: string) => Element | null | undefined;
  querySelector?: (selector: string) => Element | null;
  contains?: (node: Node | null) => boolean;
  isConnected?: boolean;
  element?: Element | null;
  root?: Element | null;
  container?: Element | null;
}

export interface ZoteroTabsLike {
  selectedType?: string;
  selectedID?: string;
  selectedIsLibrary?: boolean;
  isLibraryTab?: (id: string) => boolean;
  _tabs?: Array<{ id?: string; type?: string; title?: string; data?: { itemID?: number } }>;
  select?: (id: string, ...args: unknown[]) => unknown;
}

export interface ZoteroPaneLike {
  win?: Window;
  libraryView?: ZoteroLibraryViewLike | null;
  libraryViews?: ZoteroLibraryViewLike[];
  getSelectedItems?: () => Zotero.Item[];
  getSelectedCollections?: () => Zotero.Collection[];
  getSelectedCollection?: () => Zotero.Collection | false | null;
  selectItem?: (itemID: number, wait?: boolean) => Promise<boolean> | boolean | Promise<void> | void;
}

export interface ZoteroCompatWindow extends Window {
  Zotero_Tabs?: ZoteroTabsLike;
  ZoteroPane?: ZoteroPaneLike;
}

export interface ResolvedLibraryViewDom {
  slotKey: string;
  domIdSuffix: string;
  tabId: string | null;
  libraryView: ZoteroLibraryViewLike | null;
  sidenav: HTMLElement;
  itemPane: HTMLElement;
  nativeDeck: HTMLElement;
}

function sanitizeSlotToken(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "view";
}

function extractLibraryViewTabId(
  libraryView: ZoteroLibraryViewLike | null | undefined,
  sidenav?: Element | null,
): string | null {
  if (libraryView) {
    const direct = libraryView.tabID ?? libraryView.tabId;
    if (typeof direct === "string" && direct.trim()) {
      return direct.trim();
    }
    const rawId = typeof libraryView.id === "string" ? libraryView.id.trim() : "";
    if (rawId) {
      if (rawId === "zotero-pane") return "zotero-pane";
      const tabMatch = rawId.match(/(?:^|-)((?:tab-)?[A-Za-z0-9_-]+)$/);
      if (tabMatch?.[1]) return rawId;
    }
    const el = resolveLibraryViewRootElement(libraryView);
    const attrTabId =
      el?.getAttribute?.("data-tab-id") ??
      el?.getAttribute?.("tab-id") ??
      el?.getAttribute?.("id");
    if (typeof attrTabId === "string" && attrTabId.trim()) {
      return attrTabId.trim();
    }
  }
  const sidenavId = sidenav?.getAttribute?.("id") ?? "";
  if (sidenavId && sidenavId !== "zotero-view-item-sidenav") {
    const prefix = "zotero-view-item-sidenav-";
    if (sidenavId.startsWith(prefix) && sidenavId.length > prefix.length) {
      return sidenavId.slice(prefix.length);
    }
    return sidenavId;
  }
  return null;
}

function resolveLibraryViewRootElement(
  libraryView: ZoteroLibraryViewLike | null | undefined,
): Element | null {
  if (!libraryView) return null;
  if (typeof libraryView.querySelector === "function") {
    return libraryView as unknown as Element;
  }
  for (const candidate of [libraryView.element, libraryView.root, libraryView.container]) {
    if (candidate && typeof candidate.querySelector === "function") {
      return candidate;
    }
  }
  return null;
}

function findElementInLibraryView(
  libraryView: ZoteroLibraryViewLike,
  baseId: string,
  extraSelectors: string[] = [],
): HTMLElement | null {
  if (typeof libraryView.getElement === "function") {
    try {
      const found = libraryView.getElement(baseId);
      if (found) return found as HTMLElement;
    } catch {
      // Fall through to querySelector
    }
  }
  const root = resolveLibraryViewRootElement(libraryView);
  if (root && typeof root.querySelector === "function") {
    const selectors = [`#${baseId}`, `.${baseId}`, `[id^="${baseId}-"]`, ...extraSelectors];
    for (const sel of selectors) {
      try {
        const found = root.querySelector(sel);
        if (found) return found as HTMLElement;
      } catch {
        // Ignore invalid selector edge cases
      }
    }
  }
  return null;
}

/**
 * Resolves the Prism mount targets (`sidenav`, `itemPane`, `nativeDeck`) and stable slot key
 * for a Zotero 11 `<library-view>` or legacy Zotero 7–10 library pane.
 */
export function resolveLibraryViewDom(
  doc: Document,
  libraryView?: ZoteroLibraryViewLike | null,
): ResolvedLibraryViewDom | null {
  if (libraryView) {
    const sidenav = findElementInLibraryView(libraryView, "zotero-view-item-sidenav", [
      "item-pane-sidenav",
    ]);
    const nativeDeck = findElementInLibraryView(libraryView, "zotero-item-pane-content");
    const itemPane =
      (nativeDeck?.parentElement as HTMLElement | null) ??
      findElementInLibraryView(libraryView, "zotero-item-pane");
    if (!sidenav || !itemPane || !nativeDeck) {
      return null;
    }
    const isLegacyPrimary = sidenav.id === "zotero-view-item-sidenav";
    const tabId = extractLibraryViewTabId(libraryView, sidenav);
    const slotKey = isLegacyPrimary
      ? "library"
      : `library:${sanitizeSlotToken(tabId ?? sidenav.id ?? "secondary")}`;
    const domIdSuffix = isLegacyPrimary
      ? "library"
      : `library-${sanitizeSlotToken(tabId ?? sidenav.id ?? "secondary")}`;
    return {
      slotKey,
      domIdSuffix,
      tabId: tabId ?? (isLegacyPrimary ? "zotero-pane" : null),
      libraryView,
      sidenav,
      itemPane,
      nativeDeck,
    };
  }

  const sidenav = doc.getElementById("zotero-view-item-sidenav") as HTMLElement | null;
  const nativeDeck = doc.getElementById("zotero-item-pane-content") as HTMLElement | null;
  const itemPane =
    (nativeDeck?.parentElement as HTMLElement | null) ??
    (doc.getElementById("zotero-item-pane") as HTMLElement | null);
  if (!sidenav || !itemPane || !nativeDeck) {
    return null;
  }
  return {
    slotKey: "library",
    domIdSuffix: "library",
    tabId: "zotero-pane",
    libraryView: null,
    sidenav,
    itemPane,
    nativeDeck,
  };
}

/**
 * Discovers every mounted library view in `win` across Zotero 7–10 (single legacy pane)
 * and Zotero 11 (zero, one, or many `<library-view>` tabs in a main window).
 */
export function discoverWindowLibraryViewTargets(
  win: Window,
  doc: Document,
): ResolvedLibraryViewDom[] {
  const zWin = win as ZoteroCompatWindow;
  const results: ResolvedLibraryViewDom[] = [];
  const seenSidenavs = new Set<HTMLElement>();
  const seenSlotKeys = new Set<string>();

  const pushTarget = (target: ResolvedLibraryViewDom | null) => {
    if (!target) return;
    if (seenSidenavs.has(target.sidenav)) return;
    let finalTarget = target;
    if (seenSlotKeys.has(target.slotKey)) {
      let idx = 2;
      while (seenSlotKeys.has(`${target.slotKey}-${idx}`)) {
        idx += 1;
      }
      finalTarget = {
        ...target,
        slotKey: `${target.slotKey}-${idx}`,
        domIdSuffix: `${target.domIdSuffix}-${idx}`,
      };
    }
    seenSidenavs.add(finalTarget.sidenav);
    seenSlotKeys.add(finalTarget.slotKey);
    results.push(finalTarget);
  };

  const paneViews = zWin.ZoteroPane?.libraryViews;
  if (Array.isArray(paneViews)) {
    for (const lv of paneViews) {
      if (lv) pushTarget(resolveLibraryViewDom(doc, lv));
    }
  }

  const activeView = zWin.ZoteroPane?.libraryView;
  if (activeView) {
    pushTarget(resolveLibraryViewDom(doc, activeView));
  }

  if (typeof doc.querySelectorAll === "function") {
    try {
      const domViews = doc.querySelectorAll("library-view");
      for (const el of Array.from(domViews)) {
        pushTarget(resolveLibraryViewDom(doc, el as unknown as ZoteroLibraryViewLike));
      }
    } catch {
      // Ignore querySelectorAll edge cases on non-DOM mocks
    }
  }

  // Fallback for Zotero 7–10 (no `<library-view>` elements)
  pushTarget(resolveLibraryViewDom(doc, null));
  return results;
}

/**
 * Returns true if the given tab ID (or optional tab type) represents a Zotero Library tab
 * across both Zotero 7–10 (`"zotero-pane"`) and Zotero 11 (`Zotero_Tabs.isLibraryTab`).
 */
export function isLibraryTabId(
  win: Window | null | undefined,
  tabId: string | null | undefined,
  tabType?: string | null,
): boolean {
  if (tabType === "library") return true;
  const id = String(tabId ?? "").trim();
  if (!id) return false;
  if (id === "zotero-pane") return true;
  const zTabs = (win as ZoteroCompatWindow | null | undefined)?.Zotero_Tabs;
  if (typeof zTabs?.isLibraryTab === "function") {
    try {
      return Boolean(zTabs.isLibraryTab(id));
    } catch {
      // Fall through to _tabs check
    }
  }
  const matched = zTabs?._tabs?.find((t) => t.id === id);
  return matched?.type === "library";
}

/**
 * Returns true when `win`'s currently selected tab is a Library tab across Zotero 7–11.
 */
export function isLibraryTabActive(win: Window | null | undefined): boolean {
  const zTabs = (win as ZoteroCompatWindow | null | undefined)?.Zotero_Tabs;
  if (!zTabs) return false;
  if (typeof zTabs.selectedIsLibrary === "boolean") {
    return zTabs.selectedIsLibrary;
  }
  if (zTabs.selectedType === "library") {
    return true;
  }
  if (zTabs.selectedID) {
    return isLibraryTabId(win, zTabs.selectedID, zTabs.selectedType);
  }
  return false;
}

/**
 * Finds the best Library tab ID to select inside `win` (preferring Zotero 11's active
 * `ZoteroPane.libraryView.tabID`, then any open library tab, then legacy `"zotero-pane"`).
 */
export function findLibraryTabId(win: Window | null | undefined): string | null {
  const zWin = win as ZoteroCompatWindow | null | undefined;
  const zTabs = zWin?.Zotero_Tabs;
  if (!zTabs) return null;

  const activeLvTabId = zWin?.ZoteroPane?.libraryView?.tabID ?? zWin?.ZoteroPane?.libraryView?.tabId;
  if (typeof activeLvTabId === "string" && activeLvTabId.trim()) {
    if (!Array.isArray(zTabs._tabs) || zTabs._tabs.some((t) => t.id === activeLvTabId)) {
      return activeLvTabId;
    }
  }

  if (Array.isArray(zTabs._tabs)) {
    const firstLibrary = zTabs._tabs.find(
      (t) =>
        t.type === "library" ||
        (typeof t.id === "string" && typeof zTabs.isLibraryTab === "function" && zTabs.isLibraryTab(t.id)),
    );
    if (firstLibrary?.id) {
      return firstLibrary.id;
    }
    const legacy = zTabs._tabs.find((t) => t.id === "zotero-pane");
    if (legacy?.id) {
      return legacy.id;
    }
    // In Zotero 11, a reader-only window may genuinely have zero library tabs
    if (zTabs._tabs.length > 0 && typeof zTabs.isLibraryTab === "function") {
      return null;
    }
  }

  return "zotero-pane";
}

/**
 * Switches `win` to an existing Library tab (safe on Zotero 7–10 and Zotero 11 multi-tab windows).
 */
export function selectLibraryTab(win: Window | null | undefined): boolean {
  const zTabs = (win as ZoteroCompatWindow | null | undefined)?.Zotero_Tabs;
  if (!zTabs) return false;
  if (isLibraryTabActive(win)) return true;
  const targetId = findLibraryTabId(win);
  if (!targetId || typeof zTabs.select !== "function") {
    return false;
  }
  try {
    zTabs.select(targetId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks whether a `PanelSlot`'s DOM belongs to Zotero 11's currently active `<library-view>`
 * or selected library tab in `win`.
 */
export function matchesActiveLibraryView(
  win: Window,
  candidate: {
    libraryView?: ZoteroLibraryViewLike | null;
    tabId?: string | null;
    sidenav: HTMLElement;
  },
): boolean {
  const zWin = win as ZoteroCompatWindow;
  const activeLv = zWin.ZoteroPane?.libraryView;
  if (activeLv) {
    if (candidate.libraryView && candidate.libraryView === activeLv) {
      return true;
    }
    const root = resolveLibraryViewRootElement(activeLv);
    if (root && typeof root.contains === "function" && root.contains(candidate.sidenav)) {
      return true;
    }
    const activeTabId = activeLv.tabID ?? activeLv.tabId;
    if (activeTabId && candidate.tabId && activeTabId === candidate.tabId) {
      return true;
    }
  }
  const selectedId = zWin.Zotero_Tabs?.selectedID;
  if (selectedId && candidate.tabId && selectedId === candidate.tabId) {
    return true;
  }
  return false;
}

/**
 * Returns all open Zotero main windows across Zotero 7–11.
 */
export function getAllZoteroMainWindows(): Window[] {
  const out: Window[] = [];
  const seen = new Set<Window>();
  const add = (w: unknown) => {
    if (w && typeof w === "object" && !seen.has(w as Window)) {
      seen.add(w as Window);
      out.push(w as Window);
    }
  };

  try {
    if (typeof Zotero !== "undefined") {
      const z = Zotero as unknown as {
        getMainWindows?: () => Window[];
        getZoteroPanes?: () => Array<{ win?: Window }>;
        getActiveZoteroPane?: () => { win?: Window } | null;
        getMainWindow?: () => Window | null;
      };
      for (const w of z.getMainWindows?.() ?? []) add(w);
      for (const pane of z.getZoteroPanes?.() ?? []) add(pane?.win);
      add(z.getActiveZoteroPane?.()?.win);
      add(z.getMainWindow?.());
    }
  } catch {
    // Ignore host lookup errors in unit tests
  }
  return out;
}

/**
 * Resolves the Zotero main window associated with a DOM event, node, document, or child window,
 * falling back cleanly to Zotero 11's active window (`Zotero.getMainWindow()` /
 * `Zotero.getActiveZoteroPane()?.win`).
 */
export function resolveMainWindowFromContext(
  contextOrWin?: unknown,
  knownMainWindows?: Iterable<Window>,
): Window | undefined {
  const known = knownMainWindows ? new Set<Window>(knownMainWindows) : null;

  const normalizeCandidateWin = (rawWin: unknown): Window | undefined => {
    let cur = rawWin as (Window & { top?: Window; opener?: Window; b?: Window }) | null | undefined;
    const visited = new Set<unknown>();
    while (cur && typeof cur === "object" && !visited.has(cur)) {
      visited.add(cur);
      if (known && known.has(cur)) {
        return cur;
      }
      if (!known && ("ZoteroPane" in cur || "Zotero_Tabs" in cur)) {
        return cur;
      }
      const next =
        cur.top && cur.top !== cur
          ? cur.top
          : cur.opener && cur.opener !== cur
            ? cur.opener
            : null;
      cur = next;
    }
    return undefined;
  };

  if (contextOrWin && typeof contextOrWin === "object") {
    const obj = contextOrWin as {
      ownerGlobal?: Window;
      defaultView?: Window;
      ownerDocument?: { defaultView?: Window };
      view?: Window;
      target?: { ownerGlobal?: Window; ownerDocument?: { defaultView?: Window } };
      currentTarget?: { ownerGlobal?: Window; ownerDocument?: { defaultView?: Window } };
    };
    const candidates: unknown[] = [
      contextOrWin,
      obj.ownerGlobal,
      obj.defaultView,
      obj.ownerDocument?.defaultView,
      obj.view,
      obj.target?.ownerGlobal,
      obj.target?.ownerDocument?.defaultView,
      obj.currentTarget?.ownerGlobal,
      obj.currentTarget?.ownerDocument?.defaultView,
    ];
    for (const candidate of candidates) {
      const resolved = normalizeCandidateWin(candidate);
      if (resolved) return resolved;
    }
  }

  try {
    if (typeof Zotero !== "undefined") {
      const z = Zotero as unknown as {
        getMainWindow?: () => Window | null;
        getActiveZoteroPane?: () => { win?: Window } | null;
      };
      const mainWin = z.getMainWindow?.() ?? undefined;
      if (mainWin && (!known || known.has(mainWin))) {
        return mainWin;
      }
      const activePaneWin = z.getActiveZoteroPane?.()?.win;
      if (activePaneWin && (!known || known.has(activePaneWin))) {
        return activePaneWin;
      }
      if (mainWin) return mainWin;
      if (activePaneWin) return activePaneWin;
    }
  } catch {
    // Ignore Zotero lookup errors in unit tests
  }

  return undefined;
}

/**
 * Resolves the best available `ZoteroPane` for `win` (preferring `win.ZoteroPane`, then
 * Zotero 11's `Zotero.getActiveZoteroPane()`, then `Zotero.getMainWindow()?.ZoteroPane`).
 */
export function resolveZoteroPane(win?: Window | null): ZoteroPaneLike | null {
  const direct = (win as ZoteroCompatWindow | null | undefined)?.ZoteroPane;
  if (direct) return direct;
  try {
    if (typeof Zotero !== "undefined") {
      const z = Zotero as unknown as {
        getActiveZoteroPane?: () => ZoteroPaneLike | null;
        getMainWindow?: () => ZoteroCompatWindow | null;
      };
      const active = z.getActiveZoteroPane?.();
      if (active) return active;
      const mainPane = z.getMainWindow?.()?.ZoteroPane;
      if (mainPane) return mainPane;
    }
  } catch {
    // Ignore Zotero lookup errors
  }
  return null;
}
