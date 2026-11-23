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
    ]);
  } catch (err) {
    log(`registerChrome failed: ${err}`);
  }

  if (typeof Zotero === "undefined") {
    return;
  }

  await Zotero.initializationPromise;

  const mainWin = Zotero.getMainWindow ? Zotero.getMainWindow() : null;
  const subscriptScope = {
    Zotero,
    Services,
    Components,
    ChromeUtils,
    ChromeWorker: typeof ChromeWorker !== "undefined" ? ChromeWorker : undefined,
    fetch: typeof fetch !== "undefined" ? fetch : mainWin?.fetch?.bind(mainWin),
    AbortController:
      typeof AbortController !== "undefined" ? AbortController : mainWin?.AbortController,
    TextDecoder: typeof TextDecoder !== "undefined" ? TextDecoder : mainWin?.TextDecoder,
    TextEncoder: typeof TextEncoder !== "undefined" ? TextEncoder : mainWin?.TextEncoder,
    setTimeout:
      typeof setTimeout !== "undefined" ? setTimeout : mainWin?.setTimeout?.bind(mainWin),
    clearTimeout:
      typeof clearTimeout !== "undefined" ? clearTimeout : mainWin?.clearTimeout?.bind(mainWin),
  };

  Services.scriptloader.loadSubScript(
    `${rootURI}content/scripts/__addonRef__.js`,
    subscriptScope,
  );

  const instance = Zotero.__addonInstance__;
  if (instance) {
    await instance.hooks.onStartup({ id, version, rootURI });
    for (const win of Zotero.getMainWindows()) {
      await instance.hooks.onMainWindowLoad(win);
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
