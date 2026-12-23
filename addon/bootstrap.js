/* global Zotero, Services, Components */

var addonData;
var chromeHandle;

function log(msg) {
  if (typeof Zotero !== "undefined" && typeof Zotero.debug === "function") {
    Zotero.debug(`[__addonName__] bootstrap: ${msg}`);
  }
}

function install() {
  log("install");
}

function uninstall() {
  log("uninstall");
}

async function startup({ id, version, rootURI }, _reason) {
  addonData = { id, version, rootURI };
  log(`startup v${version}`);

  try {
    const aomStartup = Components.classes[
      "@mozilla.org/addons/addon-manager-startup;1"
    ].getService(Components.interfaces.amIAddonManagerStartup);
    const manifestURI = Services.io.newURI(`${rootURI}manifest.json`);
    chromeHandle = aomStartup.registerChrome(manifestURI, [
      ["content", "__addonRef__", "content/"],
      ["locale", "__addonRef__", "en-US", "locale/en-US/"],
      ["locale", "__addonRef__", "en-GB", "locale/en-GB/"],
      ["locale", "__addonRef__", "zh-CN", "locale/zh-CN/"],
      ["locale", "__addonRef__", "zh-HK", "locale/zh-HK/"],
      ["locale", "__addonRef__", "zh-TW", "locale/zh-HK/"],
      ["locale", "__addonRef__", "ja-JP", "locale/ja-JP/"],
      ["locale", "__addonRef__", "ja", "locale/ja-JP/"],
      ["locale", "__addonRef__", "ko-KR", "locale/ko-KR/"],
      ["locale", "__addonRef__", "ko", "locale/ko-KR/"],
    ]);
  } catch (err) {
    log(`registerChrome failed: ${err}`);
  }

  if (typeof Zotero === "undefined") {
    return;
  }

  await Zotero.initializationPromise;

  try {
    Components.utils.importGlobalProperties?.([
      "ChromeWorker",
      "atob",
      "btoa",
      "fetch",
      "AbortController",
      "TextEncoder",
      "TextDecoder",
    ]);
  } catch (err) {
    log(`importGlobalProperties warning: ${err}`);
  }

  const mainWin = Zotero.getMainWindow ? Zotero.getMainWindow() : null;
  const resolveWin = () => Zotero.getMainWindow?.() ?? mainWin;
  const subscriptScope = {
    Zotero,
    Services,
    Components,
    ChromeUtils,
    ChromeWorker:
      typeof ChromeWorker !== "undefined" ? ChromeWorker : mainWin?.ChromeWorker,
    atob:
      typeof atob !== "undefined"
        ? atob
        : (s) => resolveWin()?.atob?.(s),
    btoa:
      typeof btoa !== "undefined"
        ? btoa
        : (s) => resolveWin()?.btoa?.(s),
    fetch:
      typeof fetch !== "undefined"
        ? fetch
        : (...args) => resolveWin()?.fetch?.(...args),
    AbortController:
      typeof AbortController !== "undefined" ? AbortController : mainWin?.AbortController,
    TextDecoder: typeof TextDecoder !== "undefined" ? TextDecoder : mainWin?.TextDecoder,
    TextEncoder: typeof TextEncoder !== "undefined" ? TextEncoder : mainWin?.TextEncoder,
    setTimeout:
      typeof setTimeout !== "undefined"
        ? setTimeout
        : (...args) => resolveWin()?.setTimeout?.(...args),
    clearTimeout:
      typeof clearTimeout !== "undefined"
        ? clearTimeout
        : (...args) => resolveWin()?.clearTimeout?.(...args),
  };

  const scriptUrl = `${rootURI}content/scripts/__addonRef__.js`;
  if (typeof Services.scriptloader.loadSubScriptWithOptions === "function") {
    Services.scriptloader.loadSubScriptWithOptions(scriptUrl, {
      target: subscriptScope,
      allowUnsafeURL: true,
    });
  } else {
    Services.scriptloader.loadSubScript(scriptUrl, subscriptScope);
  }

  const instance = Zotero.__addonInstance__;
  if (instance) {
    await instance.hooks.onStartup({ id, version, rootURI });
    for (const win of Zotero.getMainWindows()) {
      await instance.hooks.onMainWindowLoad(win);
      const libraryViews = win?.ZoteroPane?.libraryViews;
      if (Array.isArray(libraryViews) && typeof instance.hooks.onLibraryViewLoad === "function") {
        for (const libraryView of libraryViews) {
          if (libraryView) {
            await instance.hooks.onLibraryViewLoad(win, libraryView);
          }
        }
      }
    }
  }
}

function onMainWindowLoad({ window }) {
  const instance = typeof Zotero !== "undefined" ? Zotero.__addonInstance__ : undefined;
  if (instance) {
    void instance.hooks.onMainWindowLoad(window);
  }
}

function onMainWindowUnload({ window }) {
  const instance = typeof Zotero !== "undefined" ? Zotero.__addonInstance__ : undefined;
  if (instance) {
    void instance.hooks.onMainWindowUnload(window);
  }
}

function onLibraryViewLoad({ window, libraryView }) {
  const instance = typeof Zotero !== "undefined" ? Zotero.__addonInstance__ : undefined;
  if (instance && typeof instance.hooks.onLibraryViewLoad === "function") {
    void instance.hooks.onLibraryViewLoad(window, libraryView);
  }
}

function onLibraryViewUnload({ window, libraryView }) {
  const instance = typeof Zotero !== "undefined" ? Zotero.__addonInstance__ : undefined;
  if (instance && typeof instance.hooks.onLibraryViewUnload === "function") {
    void instance.hooks.onLibraryViewUnload(window, libraryView);
  }
}

function shutdown(_data, _reason) {
  log(`shutdown v${addonData?.version ?? "unknown"}`);
  const instance = typeof Zotero !== "undefined" ? Zotero.__addonInstance__ : undefined;
  if (instance) {
    instance.hooks.onShutdown();
    delete Zotero.__addonInstance__;
  }
  if (chromeHandle) {
    try {
      chromeHandle.destruct();
    } catch (err) {
      log(`chromeHandle.destruct failed: ${err}`);
    }
    chromeHandle = undefined;
  }
  addonData = undefined;
}
