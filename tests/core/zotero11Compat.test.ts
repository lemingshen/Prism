import { afterEach, describe, expect, it, vi } from "vitest";
import { credentialStore } from "../../src/host/credentialStore";
import {
  discoverWindowLibraryViewTargets,
  findLibraryTabId,
  isLibraryTabActive,
  isLibraryTabId,
  matchesActiveLibraryView,
  resolveLibraryViewDom,
  resolveMainWindowFromContext,
  selectLibraryTab,
  type ZoteroLibraryViewLike,
} from "../../src/host/zotero11Compat";

interface MockLoginEntry {
  origin: string;
  httpRealm: string | null;
  username: string;
  password: string;
}

describe("Zotero 11 async Services.logins compatibility (credentialStore)", () => {
  const g = globalThis as unknown as {
    Services?: unknown;
    Components?: unknown;
  };
  const origServices = g.Services;
  const origComponents = g.Components;

  afterEach(() => {
    credentialStore.resetCache();
    g.Services = origServices;
    g.Components = origComponents;
  });

  it("loads, creates, updates, and deletes secrets when sync findLogins throws and sync mutators are removed (Firefox 153 / Zotero 11)", async () => {
    const store: MockLoginEntry[] = [
      {
        origin: "chrome://prism-providers",
        httpRealm: "Prism API Key",
        username: "openai-1",
        password: "sk-existing-secret",
      },
    ];

    const addLoginAsync = vi.fn(async (info: MockLoginEntry) => {
      store.push({ ...info });
      return info;
    });
    const modifyLoginAsync = vi.fn(async (oldInfo: MockLoginEntry, newInfo: MockLoginEntry) => {
      const idx = store.findIndex(
        (e) =>
          e.origin === oldInfo.origin &&
          e.httpRealm === oldInfo.httpRealm &&
          e.username === oldInfo.username,
      );
      if (idx >= 0) store[idx] = { ...newInfo };
    });
    const removeLoginAsync = vi.fn(async (oldInfo: MockLoginEntry) => {
      const idx = store.findIndex(
        (e) =>
          e.origin === oldInfo.origin &&
          e.httpRealm === oldInfo.httpRealm &&
          e.username === oldInfo.username,
      );
      if (idx >= 0) store.splice(idx, 1);
    });

    g.Components = undefined;
    g.Services = {
      logins: {
        findLogins: () => {
          throw new Error("findLogins is removed in Zotero 11 / Firefox 153");
        },
        searchLoginsAsync: async (query: { origin?: string; httpRealm?: string }) =>
          store.filter((e) => e.origin === query.origin && e.httpRealm === query.httpRealm),
        addLoginAsync,
        modifyLoginAsync,
        removeLoginAsync,
      },
    };

    await credentialStore.init();

    // Sync reads work seamlessly from the warmed cache without touching findLogins
    expect(credentialStore.hasApiKey("openai-1")).toBe(true);
    expect(credentialStore.getApiKey("openai-1")).toBe("sk-existing-secret");

    // Create a brand new secret via addLoginAsync
    await credentialStore.setApiKey("anthropic-1", "sk-ant-new");
    expect(addLoginAsync).toHaveBeenCalledTimes(1);
    expect(credentialStore.getApiKey("anthropic-1")).toBe("sk-ant-new");

    // Update existing secret via modifyLoginAsync
    await credentialStore.setApiKey("openai-1", "sk-rotated-secret");
    expect(modifyLoginAsync).toHaveBeenCalledTimes(1);
    expect(credentialStore.getApiKey("openai-1")).toBe("sk-rotated-secret");

    // Delete secret via removeLoginAsync
    await credentialStore.deleteApiKey("anthropic-1");
    expect(removeLoginAsync).toHaveBeenCalledTimes(1);
    expect(credentialStore.hasApiKey("anthropic-1")).toBe(false);
    expect(store.map((e) => `${e.username}=${e.password}`)).toEqual(["openai-1=sk-rotated-secret"]);
  });

  it("falls back to legacy sync LoginManager methods on Zotero 7 builds lacking async mutators", async () => {
    const store: MockLoginEntry[] = [];
    const modifyLogin = vi.fn((oldInfo: MockLoginEntry, newInfo: MockLoginEntry) => {
      const idx = store.findIndex((e) => e.username === oldInfo.username);
      if (idx >= 0) store[idx] = { ...newInfo };
    });
    const removeLogin = vi.fn((oldInfo: MockLoginEntry) => {
      const idx = store.findIndex((e) => e.username === oldInfo.username);
      if (idx >= 0) store.splice(idx, 1);
    });

    g.Components = undefined;
    g.Services = {
      logins: {
        findLogins: (origin: string, _form: string | null, realm: string | null) =>
          store.filter((e) => e.origin === origin && e.httpRealm === realm),
        addLoginAsync: async (info: MockLoginEntry) => {
          store.push({ ...info });
          return info;
        },
        modifyLogin,
        removeLogin,
      },
    };

    await credentialStore.setSecret("mcp", "srv-1", "tok-a");
    expect(credentialStore.getSecret("mcp", "srv-1")).toBe("tok-a");
    await credentialStore.setSecret("mcp", "srv-1", "tok-b");
    expect(modifyLogin).toHaveBeenCalledTimes(1);
    expect(credentialStore.getSecret("mcp", "srv-1")).toBe("tok-b");
    await credentialStore.deleteSecret("mcp", "srv-1");
    expect(removeLogin).toHaveBeenCalledTimes(1);
    expect(credentialStore.getSecret("mcp", "srv-1")).toBe("");
  });
});

describe("Zotero 11 multi-window & multiple <library-view> compatibility helpers", () => {
  function makeMockLibraryView(opts: {
    tabId: string;
    legacyIds?: boolean;
  }): {
    libraryView: ZoteroLibraryViewLike;
    sidenav: HTMLElement;
    itemPane: HTMLElement;
    nativeDeck: HTMLElement;
  } {
    const suffix = opts.legacyIds ? "" : `-${opts.tabId}`;
    const itemPane = { id: `zotero-item-pane${suffix}` } as unknown as HTMLElement;
    const nativeDeck = {
      id: `zotero-item-pane-content${suffix}`,
      parentElement: itemPane,
    } as unknown as HTMLElement;
    const sidenav = {
      id: `zotero-view-item-sidenav${suffix}`,
      getAttribute: (name: string) => (name === "id" ? `zotero-view-item-sidenav${suffix}` : null),
    } as unknown as HTMLElement;

    const map: Record<string, HTMLElement> = {
      "zotero-view-item-sidenav": sidenav,
      "zotero-item-pane-content": nativeDeck,
      "zotero-item-pane": itemPane,
    };

    const libraryView: ZoteroLibraryViewLike = {
      tabID: opts.tabId,
      getElement: (baseId: string) => map[baseId] ?? null,
      contains: (node) => node === sidenav || node === nativeDeck || node === itemPane,
    };
    return { libraryView, sidenav, itemPane, nativeDeck };
  }

  it("resolves distinct slot keys and DOM suffixes for primary and secondary <library-view> tabs", () => {
    const primary = makeMockLibraryView({ tabId: "zotero-pane", legacyIds: true });
    const secondary = makeMockLibraryView({ tabId: "tab-k3Xq9TzA", legacyIds: false });

    const doc = {
      getElementById: (id: string) => {
        if (id === "zotero-view-item-sidenav") return primary.sidenav;
        if (id === "zotero-item-pane-content") return primary.nativeDeck;
        if (id === "zotero-item-pane") return primary.itemPane;
        return null;
      },
      querySelectorAll: () => [],
    } as unknown as Document;

    const r1 = resolveLibraryViewDom(doc, primary.libraryView);
    const r2 = resolveLibraryViewDom(doc, secondary.libraryView);

    expect(r1?.slotKey).toBe("library");
    expect(r1?.domIdSuffix).toBe("library");
    expect(r1?.sidenav).toBe(primary.sidenav);

    expect(r2?.slotKey).toBe("library:tab-k3Xq9TzA");
    expect(r2?.domIdSuffix).toBe("library-tab-k3Xq9TzA");
    expect(r2?.sidenav).toBe(secondary.sidenav);

    const win = {
      ZoteroPane: {
        libraryView: secondary.libraryView,
        libraryViews: [primary.libraryView, secondary.libraryView],
      },
      Zotero_Tabs: {
        selectedID: "tab-k3Xq9TzA",
        selectedIsLibrary: true,
      },
    } as unknown as Window;

    const discovered = discoverWindowLibraryViewTargets(win, doc);
    expect(discovered).toHaveLength(2);
    expect(discovered.map((d) => d.slotKey)).toEqual(["library", "library:tab-k3Xq9TzA"]);
    expect(matchesActiveLibraryView(win, discovered[0]!)).toBe(false);
    expect(matchesActiveLibraryView(win, discovered[1]!)).toBe(true);
  });

  it("handles Zotero 11 dynamic library tab IDs and reader-only windows without hardcoded zotero-pane", () => {
    const select = vi.fn();
    const multiTabWin = {
      Zotero_Tabs: {
        selectedID: "reader-99",
        selectedType: "reader",
        selectedIsLibrary: false,
        isLibraryTab: (id: string) => id === "tab-lib-2",
        _tabs: [
          { id: "tab-lib-2", type: "library" },
          { id: "reader-99", type: "reader" },
        ],
        select,
      },
    } as unknown as Window;

    expect(isLibraryTabActive(multiTabWin)).toBe(false);
    expect(isLibraryTabId(multiTabWin, "tab-lib-2")).toBe(true);
    expect(findLibraryTabId(multiTabWin)).toBe("tab-lib-2");
    expect(selectLibraryTab(multiTabWin)).toBe(true);
    expect(select).toHaveBeenCalledWith("tab-lib-2");

    // Detached reader-only window in Zotero 11 has zero library tabs
    const selectReaderOnly = vi.fn();
    const readerOnlyWin = {
      Zotero_Tabs: {
        selectedID: "reader-101",
        selectedType: "reader",
        selectedIsLibrary: false,
        isLibraryTab: () => false,
        _tabs: [{ id: "reader-101", type: "reader" }],
        select: selectReaderOnly,
      },
    } as unknown as Window;

    expect(findLibraryTabId(readerOnlyWin)).toBeNull();
    expect(selectLibraryTab(readerOnlyWin)).toBe(false);
    expect(selectReaderOnly).not.toHaveBeenCalled();
  });

  it("resolves the exact clicked Zotero main window across multiple open Zotero 11 windows", () => {
    const winA = { ZoteroPane: {}, Zotero_Tabs: {} } as unknown as Window;
    const winB = { ZoteroPane: {}, Zotero_Tabs: {} } as unknown as Window;
    const iframeInWinB = { top: winB } as unknown as Window;
    const menuElemInWinB = { ownerGlobal: winB };
    const readerDocInWinB = { defaultView: iframeInWinB };

    expect(resolveMainWindowFromContext(menuElemInWinB, [winA, winB])).toBe(winB);
    expect(resolveMainWindowFromContext(readerDocInWinB, [winA, winB])).toBe(winB);
    expect(resolveMainWindowFromContext(winA, [winA, winB])).toBe(winA);
  });
});
