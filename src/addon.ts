import type { SidebarHost } from "./host/sidebarHost";
import { hooks } from "./hooks";

export interface BootstrapInfo {
  id: string;
  version: string;
  rootURI: string;
}

export interface AddonState {
  alive: boolean;
  initialized: boolean;
  info: BootstrapInfo | null;
  prefPaneId: string | null;
  itemPaneBriefSectionId: string | null;
  registeredMenuIds: string[];
  loadedWindows: Set<Window>;
  sidebarHosts: Map<Window, SidebarHost>;
  windowCleanups: Map<Window, Array<() => void>>;
  readerSelectionHandler: ((event: unknown) => void) | null;
  readerEventHandlers: Array<{ type: string; handler: (event: unknown) => void }>;
}

export class Addon {
  public readonly data: AddonState = {
    alive: true,
    initialized: false,
    info: null,
    prefPaneId: null,
    itemPaneBriefSectionId: null,
    registeredMenuIds: [],
    loadedWindows: new Set(),
    sidebarHosts: new Map(),
    windowCleanups: new Map(),
    readerSelectionHandler: null,
    readerEventHandlers: [],
  };

  public readonly hooks = hooks;

  public markWindowLoaded(win: Window): boolean {
    if (this.data.loadedWindows.has(win)) {
      return false;
    }
    this.data.loadedWindows.add(win);
    return true;
  }

  public registerWindowCleanup(win: Window, cleanup: () => void): void {
    const existing = this.data.windowCleanups.get(win) ?? [];
    existing.push(cleanup);
    this.data.windowCleanups.set(win, existing);
  }

  public runWindowCleanups(win: Window): void {
    this.data.loadedWindows.delete(win);
    const host = this.data.sidebarHosts.get(win);
    if (host) {
      try {
        host.destroy();
      } catch {
        // Ignore teardown errors
      }
      this.data.sidebarHosts.delete(win);
    }

    const cleanups = this.data.windowCleanups.get(win);
    if (!cleanups) {
      return;
    }
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch {
        // Ignore individual teardown errors during window unload
      }
    }
    this.data.windowCleanups.delete(win);
  }
}
