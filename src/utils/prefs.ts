import { PREFS_PREFIX } from "../core/config";

export function getPref<T extends string | number | boolean>(key: string, fallback: T): T {
  const fullKey = `${PREFS_PREFIX}.${key}`;
  const value = Zotero.Prefs.get(fullKey, true);
  if (value === undefined || value === null) {
    return fallback;
  }
  return value as T;
}

export function setPref(key: string, value: string | number | boolean): void {
  const fullKey = `${PREFS_PREFIX}.${key}`;
  Zotero.Prefs.set(fullKey, value, true);
}

export function clearPref(key: string): void {
  const fullKey = `${PREFS_PREFIX}.${key}`;
  Zotero.Prefs.clear(fullKey, true);
}

export function observePref(key: string, callback: () => void): () => void {
  const fullKey = `${PREFS_PREFIX}.${key}`;
  if (typeof Zotero.Prefs.registerObserver !== "function") {
    return () => {};
  }
  const symbol = Zotero.Prefs.registerObserver(fullKey, callback, true);
  return () => {
    try {
      Zotero.Prefs.unregisterObserver(symbol);
    } catch {
      // Ignore teardown errors
    }
  };
}
