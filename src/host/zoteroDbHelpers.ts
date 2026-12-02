/**
 * Shared Zotero 7–10 database transaction, tag-cache recovery, error formatting,
 * and cross-version FilePicker helpers.
 */

import { isLocalEndpointUrl } from "../core/privacyGuard";
import { redactSecrets } from "../core/redact";
import { logger } from "./logger";

export { isLocalEndpointUrl };

interface GlobalIoUtils {
  readUTF8?: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  write: (path: string, data: Uint8Array) => Promise<number>;
}

function getIoUtils(): GlobalIoUtils | null {
  return (globalThis as unknown as { IOUtils?: GlobalIoUtils }).IOUtils ?? null;
}

/**
 * Resolves Zotero's strictly device-local Profile directory (never synced via WebDAV/Zotero Sync).
 * Never falls back to `Zotero.DataDirectory.dir`, keeping local caches & vector indices off sync storage.
 */
export function getLocalProfileDir(): string | null {
  try {
    const pathUtils = (globalThis as unknown as { PathUtils?: { profileDir?: string } }).PathUtils;
    if (typeof pathUtils?.profileDir === "string" && pathUtils.profileDir.trim()) {
      return pathUtils.profileDir;
    }
  } catch {
    // Fall through to Zotero profile helpers
  }

  if (typeof Zotero !== "undefined") {
    try {
      const z = Zotero as unknown as {
        getProfileDirectory?: () => { path?: string } | null;
        Profile?: { dir?: string };
      };
      const viaFn = z.getProfileDirectory?.()?.path;
      if (typeof viaFn === "string" && viaFn.trim()) {
        return viaFn;
      }
      if (typeof z.Profile?.dir === "string" && z.Profile.dir.trim()) {
        return z.Profile.dir;
      }
    } catch {
      // Non-fatal
    }
  }

  return null;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Safe Base64 encoder that works even if `btoa` is unavailable in a subscript scope.
 */
export function encodeBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    const chunkSize = 0x8000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      chunks.push(String.fromCharCode(...slice));
    }
    return btoa(chunks.join(""));
  }

  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triple >> 18) & 0x3f];
    out += B64_CHARS[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? B64_CHARS[(triple >> 6) & 0x3f] : "=";
    out += i + 2 < bytes.length ? B64_CHARS[triple & 0x3f] : "=";
  }
  return out;
}

/**
 * Safe Base64 decoder that works even if `atob` is unavailable in a subscript scope.
 */
export function decodeBase64(base64: string): Uint8Array {
  if (typeof atob === "function") {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i] ?? "A");
    const c1 = B64_CHARS.indexOf(clean[i + 1] ?? "A");
    const c2 = clean[i + 2] === "=" ? -1 : B64_CHARS.indexOf(clean[i + 2] ?? "=");
    const c3 = clean[i + 3] === "=" ? -1 : B64_CHARS.indexOf(clean[i + 3] ?? "=");
    if (c0 < 0 || c1 < 0) break;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) {
      out.push(((c1 & 0x0f) << 4) | (c2 >> 2));
      if (c3 >= 0) {
        out.push(((c2 & 0x03) << 6) | c3);
      }
    }
  }
  return new Uint8Array(out);
}

/**
 * Extracts a clean, human-readable message from JS Errors, Gecko SqliteError objects
 * (`err.errors[0].message` — note Gecko `SqliteError` inherits from `Error`!), and XPCOM
 * exceptions, appending an actionable hint when SQLite hits `disk I/O error`.
 */
export function formatZoteroError(err: unknown): string {
  let raw = "";
  if (typeof err === "string") {
    raw = err;
  } else if (err && typeof err === "object") {
    const obj = err as {
      message?: unknown;
      errors?: Array<{ message?: unknown; result?: unknown }>;
      name?: unknown;
      result?: unknown;
    };
    const primaryMsg = typeof obj.message === "string" ? obj.message.trim() : "";
    const innerMessages = Array.isArray(obj.errors)
      ? obj.errors
          .map((e) => (typeof e?.message === "string" ? e.message.trim() : ""))
          .filter(Boolean)
      : [];

    if (primaryMsg && innerMessages.length > 0) {
      const extra = innerMessages.filter((m) => !primaryMsg.includes(m));
      raw = extra.length > 0 ? `${primaryMsg}: ${extra.join("; ")}` : primaryMsg;
    } else if (primaryMsg) {
      raw = primaryMsg;
    } else if (innerMessages.length > 0) {
      raw = innerMessages.join("; ");
    }

    if (!raw) {
      const str = String(err);
      if (str && str !== "[object Object]") {
        raw = str;
      } else {
        try {
          raw = JSON.stringify(err);
        } catch {
          raw = "Unexpected Zotero error";
        }
      }
    }
  } else {
    raw = String(err ?? "Unknown error");
  }

  const cleaned = redactSecrets(raw.trim() || "Unknown error");

  if (/disk I\/O error/i.test(cleaned)) {
    let dataDir = "";
    try {
      const z = typeof Zotero !== "undefined"
        ? (Zotero as unknown as { DataDirectory?: { dir?: string } })
        : undefined;
      dataDir = typeof z?.DataDirectory?.dir === "string" ? z.DataDirectory.dir : "";
    } catch {
      // Non-fatal
    }
    const isCloudDir =
      Boolean(dataDir) &&
      /(?:CloudStorage|Google\s*Drive|GoogleDrive|OneDrive|iCloud|Mobile Documents|Dropbox|Box Sync)/i.test(
        dataDir,
      );
    if (isCloudDir) {
      return `${cleaned}. Your Zotero Data Directory (${dataDir}) is inside a cloud-synced folder, which corrupts SQLite locks/writes. Move it to a local folder outside cloud storage (Zotero → Settings → Advanced → Files and Folders) and restart Zotero.`;
    }
    return `${cleaned}. Zotero's SQLite database could not flush to disk — verify your Zotero Data Directory is not in a cloud-synced folder (Zotero → Settings → Advanced → Files and Folders), close any background sync/backup locking zotero.sqlite, and retry.`;
  }

  return cleaned;
}

/**
 * Returns true for transient SQLite contention/flush errors (`database is locked`, `SQLITE_BUSY`,
 * or transient `disk I/O error`) where a brief backoff retry can recover cleanly.
 */
export function isTransientSqliteError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const nested =
    err && typeof err === "object" && Array.isArray((err as { errors?: unknown[] }).errors)
      ? (err as { errors: Array<{ message?: unknown }> }).errors
          .map((e) => String(e?.message ?? ""))
          .join(" ")
      : "";
  return /disk I\/O error|database is locked|SQLITE_BUSY|SQLITE_IOERR/i.test(`${raw} ${nested}`);
}

/**
 * Detects Zotero's stale in-memory `Zotero.Tags` cache foreign-key violation (`itemTags`)
 * that can occur after an earlier transaction rollback or `Zotero.Tags.purge()` left an
 * uncommitted/deleted `tagID` cached.
 */
export function isStaleTagForeignKeyError(err: unknown, hasTags = false): boolean {
  const msg = formatZoteroError(err);
  if (!/FOREIGN KEY constraint failed/i.test(msg)) return false;
  return hasTags || /itemTags/i.test(msg);
}

/**
 * Verifies that every tag name cached in `Zotero.Tags` actually exists in SQLite's `tags`
 * table with a matching name, reloading `Zotero.Tags.init()` automatically if a previous
 * rolled-back transaction or purge poisoned Zotero's in-memory tag cache.
 */
export async function ensureTagCacheFreshForTags(tags: string[]): Promise<void> {
  if (typeof Zotero === "undefined" || tags.length === 0) return;

  const uniqueTags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
  if (uniqueTags.length === 0) return;

  try {
    const tagsApi = Zotero.Tags as unknown as {
      getID?: (name: string) => number | false;
      init?: () => Promise<void>;
    };
    const dbApi = Zotero.DB as unknown as {
      valueQueryAsync?: (sql: string, params?: unknown[]) => Promise<unknown>;
    };
    if (typeof tagsApi?.getID !== "function" || typeof dbApi?.valueQueryAsync !== "function") {
      return;
    }

    let staleDetected = false;
    for (const tag of uniqueTags) {
      let cachedId: number | false;
      try {
        cachedId = tagsApi.getID(tag);
      } catch {
        // e.g. UnloadedDataException when Zotero.Tags cache isn't loaded yet
        staleDetected = true;
        break;
      }
      if (typeof cachedId === "number" && cachedId > 0) {
        const dbName = await dbApi.valueQueryAsync("SELECT name FROM tags WHERE tagID=?", [cachedId]);
        if (typeof dbName !== "string" || dbName !== tag) {
          staleDetected = true;
          break;
        }
      }
    }

    if (staleDetected && typeof tagsApi.init === "function") {
      logger.debug("Detected stale Zotero.Tags cache; reloading Zotero.Tags.");
      await tagsApi.init();
    }
  } catch (err) {
    logger.debug(`Non-fatal tag cache check skipped: ${formatZoteroError(err)}`);
  }
}

/**
 * Executes a Zotero atomic database transaction with automatic stale-tag-cache recovery:
 * 1. Verifies `Zotero.Tags` cache consistency before beginning the transaction.
 * 2. On ANY rollback when `tags.length > 0`, reloads `Zotero.Tags.init()` so tags created
 *    inside the rolled-back transaction cannot poison future saves.
 * 3. If the error was a stale-cache FOREIGN KEY violation, retries once cleanly.
 */
export async function runTransactionWithTagRetry(
  tags: string[],
  fn: () => Promise<void>,
): Promise<void> {
  const dbApi = Zotero.DB as unknown as {
    executeTransaction?: (cb: () => Promise<void>) => Promise<void>;
  };
  const tagsApi = Zotero.Tags as unknown as { init?: () => Promise<void> };
  const hasTags = tags.some((t) => Boolean(t.trim()));

  const execute = async () => {
    if (typeof dbApi?.executeTransaction === "function") {
      await dbApi.executeTransaction(fn);
    } else {
      await fn();
    }
  };

  await ensureTagCacheFreshForTags(tags);

  try {
    await execute();
  } catch (err) {
    const staleFk = isStaleTagForeignKeyError(err, hasTags);
    if (hasTags && typeof tagsApi?.init === "function") {
      try {
        await tagsApi.init();
      } catch (reloadErr) {
        logger.debug(`Zotero.Tags.init() after rollback failed: ${formatZoteroError(reloadErr)}`);
      }
    }
    if (staleFk && typeof tagsApi?.init === "function") {
      logger.debug("Retrying Zotero transaction after reloading stale Zotero.Tags cache.");
      await execute();
      return;
    }
    throw err;
  }
}

/**
 * Permanently erases Zotero items (annotations, notes, attachments, regular items) inside
 * an atomic database transaction so Zotero emits the `'delete'` Notifier event (required
 * for open PDF Readers to remove deleted annotations immediately) instead of merely moving
 * items to Trash (`item.deleted = true`).
 *
 * Note: In Zotero 7–10, `Zotero.Items` (`Zotero.DataObjects.prototype`) exposes
 * `erase(ids, options)` (NOT `eraseTx`), whereas individual `Zotero.Item` instances expose
 * `item.eraseTx(options)` / `item.erase(options)`.
 */
export async function eraseZoteroItemsPermanently(ids: number[]): Promise<number[]> {
  const uniqueIds = Array.from(
    new Set(ids.filter((id) => typeof id === "number" && Number.isInteger(id) && id > 0)),
  );
  if (uniqueIds.length === 0 || typeof Zotero === "undefined") {
    return [];
  }

  const itemsApi = Zotero.Items as unknown as {
    erase?: (itemIds: number | number[], options?: Record<string, unknown>) => Promise<void>;
    eraseTx?: (itemIds: number | number[], options?: Record<string, unknown>) => Promise<void>;
    getAsync?: (itemId: number) => Promise<Zotero.Item | false | undefined>;
    get?: (itemId: number) => Zotero.Item | false | undefined;
  };

  // Primary path: native Zotero 7–10 batch erase (`Zotero.DataObjects.prototype.erase`),
  // which wraps `Zotero.DB.executeTransaction`, loads each item via `getAsync`, calls
  // `obj.erase()`, queues `Zotero.Notifier` `'delete'` with `extraData[id].key`, and unloads cache.
  if (typeof itemsApi.erase === "function") {
    await itemsApi.erase(uniqueIds);
    return uniqueIds;
  }

  // Fallback 1: Legacy/mocked batch `eraseTx`
  if (typeof itemsApi.eraseTx === "function") {
    await itemsApi.eraseTx(uniqueIds);
    return uniqueIds;
  }

  // Fallback 2: Per-item `item.eraseTx()` / `item.erase({ tx: true })`
  const erased: number[] = [];
  for (const id of uniqueIds) {
    const raw =
      typeof itemsApi.getAsync === "function"
        ? await itemsApi.getAsync(id)
        : itemsApi.get?.(id);
    const it =
      raw && typeof raw === "object"
        ? (raw as Zotero.Item & {
            eraseTx?: (opts?: Record<string, unknown>) => Promise<boolean>;
            erase?: (opts?: Record<string, unknown>) => Promise<boolean>;
          })
        : null;
    if (!it) continue;

    if (typeof it.eraseTx === "function") {
      await it.eraseTx();
      erased.push(id);
    } else if (typeof it.erase === "function") {
      await it.erase({ tx: true });
      erased.push(id);
    } else if (!it.deleted) {
      // Absolute last resort in minimal non-Zotero shims
      it.deleted = true;
      await it.saveTx();
      erased.push(id);
    }
  }
  return erased;
}

/**
 * Cross-version Zotero 7–10 Save File Picker + write helper.
 * Uses Zotero's official `filePicker.mjs` first, falling back to `nsIFilePicker`
 * supporting both Gecko 128+ (`win.browsingContext`, Zotero 8–10) and Gecko 115 (`win`, Zotero 7).
 */
export async function promptSaveFileCrossVersion(
  win: Window,
  options: {
    title: string;
    defaultFileName: string;
    defaultExtension: string;
    filterLabel: string;
    filterPattern: string;
    data: string | Uint8Array;
  },
): Promise<{ ok: boolean; cancelled?: boolean; message: string; filePath?: string }> {
  const io = getIoUtils();
  if (!io) {
    return { ok: false, message: "Filesystem API unavailable in this environment." };
  }

  let selectedPath: string | null = null;

  // Path A: Zotero's official cross-version FilePicker module (Zotero 7–10)
  try {
    const chromeUtils = (
      globalThis as unknown as {
        ChromeUtils?: {
          importESModule?: (uri: string) => {
            FilePicker?: new () => {
              modeSave: number;
              returnOK: number;
              returnReplace: number;
              init: (parent: unknown, title: string, mode: number) => void;
              appendFilter: (title: string, filter: string) => void;
              defaultExtension: string;
              defaultString: string;
              file?: string;
              show: () => Promise<number>;
            };
          };
        };
      }
    ).ChromeUtils;

    const ZoteroFilePicker =
      chromeUtils?.importESModule?.("chrome://zotero/content/modules/filePicker.mjs")?.FilePicker;

    if (ZoteroFilePicker) {
      const fp = new ZoteroFilePicker();
      fp.init(win, options.title, fp.modeSave);
      fp.appendFilter(options.filterLabel, options.filterPattern);
      fp.defaultExtension = options.defaultExtension;
      fp.defaultString = options.defaultFileName;
      const rv = await fp.show();
      if (rv !== fp.returnOK && rv !== fp.returnReplace) {
        return { ok: false, cancelled: true, message: "Export cancelled." };
      }
      selectedPath = typeof fp.file === "string" && fp.file ? fp.file : null;
    }
  } catch (err) {
    logger.debug(`Zotero FilePicker module fallback: ${formatZoteroError(err)}`);
  }

  // Path B: Direct XPCOM `nsIFilePicker` (handles both Gecko 128+ `browsingContext` & Gecko 115 `win`)
  if (!selectedPath) {
    try {
      const fp = (
        Components.classes as unknown as Record<
          string,
          {
            createInstance: (iface: unknown) => {
              init: (parent: unknown, title: string, mode: number) => void;
              appendFilter: (title: string, filter: string) => void;
              defaultExtension: string;
              defaultString: string;
              file?: { path: string };
              open: (cb: (result: number) => void) => void;
            };
          }
        >
      )["@mozilla.org/filepicker;1"]?.createInstance(Components.interfaces.nsIFilePicker);

      const nsIFilePicker = Components.interfaces.nsIFilePicker as unknown as {
        modeSave: number;
        returnOK: number;
        returnReplace: number;
      };

      if (!fp || !nsIFilePicker) {
        return { ok: false, message: "Zotero FilePicker is unavailable." };
      }

      const browsingContext = (win as Window & { browsingContext?: unknown }).browsingContext;
      try {
        // Gecko 128+ (Zotero 8–10) expects BrowsingContext as first argument
        fp.init(browsingContext ?? win, options.title, nsIFilePicker.modeSave);
      } catch {
        // Gecko 115 (Zotero 7) expects nsIDOMWindow
        fp.init(win, options.title, nsIFilePicker.modeSave);
      }

      fp.appendFilter(options.filterLabel, options.filterPattern);
      fp.defaultExtension = options.defaultExtension;
      fp.defaultString = options.defaultFileName;

      const rv = await new Promise<number>((resolve) => {
        fp.open((res) => resolve(res));
      });

      if (rv !== nsIFilePicker.returnOK && rv !== nsIFilePicker.returnReplace) {
        return { ok: false, cancelled: true, message: "Export cancelled." };
      }
      selectedPath = fp.file?.path ?? null;
    } catch (err) {
      logger.error(err, `Export failed for ${options.defaultFileName}`);
      return { ok: false, message: formatZoteroError(err) };
    }
  }

  if (!selectedPath) {
    return { ok: false, cancelled: true, message: "Export cancelled." };
  }

  try {
    if (typeof options.data === "string") {
      await io.writeUTF8(selectedPath, options.data);
    } else {
      const localBytes = new Uint8Array(options.data);
      await io.write(selectedPath, localBytes);
    }
    const baseName = selectedPath.split(/[\\/]/).pop() ?? options.defaultFileName;
    return { ok: true, message: `Exported successfully to ${baseName}.`, filePath: selectedPath };
  } catch (err) {
    logger.error(err, `Failed writing exported file ${options.defaultFileName}`);
    return { ok: false, message: formatZoteroError(err) };
  }
}

/**
 * Cross-version Zotero 7–10 Open FilePicker for importing UTF-8 text/JSON files (FR-13.3).
 */
export async function promptOpenTextFileCrossVersion(
  win: Window,
  options: {
    title: string;
    filterLabel: string;
    filterPattern: string;
  },
): Promise<{ ok: boolean; text?: string; filePath?: string; message: string }> {
  const io = getIoUtils();
  if (!io || typeof io.readUTF8 !== "function") {
    return { ok: false, message: "Zotero IOUtils is unavailable in this environment." };
  }

  let selectedPath: string | null = null;

  try {
    const chromeUtils = (
      globalThis as unknown as {
        ChromeUtils?: {
          importESModule?: (uri: string) => {
            FilePicker?: new () => {
              modeOpen: number;
              returnOK: number;
              init: (parent: unknown, title: string, mode: number) => void;
              appendFilter: (title: string, filter: string) => void;
              file?: string;
              show: () => Promise<number>;
            };
          };
        };
      }
    ).ChromeUtils;

    const ZoteroFilePicker =
      chromeUtils?.importESModule?.("chrome://zotero/content/modules/filePicker.mjs")?.FilePicker;

    if (ZoteroFilePicker) {
      const fp = new ZoteroFilePicker();
      fp.init(win, options.title, fp.modeOpen);
      fp.appendFilter(options.filterLabel, options.filterPattern);
      const rv = await fp.show();
      if (rv !== fp.returnOK) {
        return { ok: false, message: "Import cancelled." };
      }
      selectedPath = typeof fp.file === "string" && fp.file ? fp.file : null;
    }
  } catch (err) {
    logger.debug(`Zotero Open FilePicker fallback: ${formatZoteroError(err)}`);
  }

  if (!selectedPath) {
    try {
      const fp = (
        Components.classes as unknown as Record<
          string,
          {
            createInstance: (iface: unknown) => {
              init: (parent: unknown, title: string, mode: number) => void;
              appendFilter: (title: string, filter: string) => void;
              file?: { path: string };
              open: (cb: (result: number) => void) => void;
            };
          }
        >
      )["@mozilla.org/filepicker;1"]?.createInstance(Components.interfaces.nsIFilePicker);

      const nsIFilePicker = Components.interfaces.nsIFilePicker as unknown as {
        modeOpen: number;
        returnOK: number;
      };

      if (!fp || !nsIFilePicker) {
        return { ok: false, message: "Zotero FilePicker is unavailable." };
      }

      const browsingContext = (win as Window & { browsingContext?: unknown }).browsingContext;
      try {
        fp.init(browsingContext ?? win, options.title, nsIFilePicker.modeOpen);
      } catch {
        fp.init(win, options.title, nsIFilePicker.modeOpen);
      }

      fp.appendFilter(options.filterLabel, options.filterPattern);

      const rv = await new Promise<number>((resolve) => {
        fp.open((res) => resolve(res));
      });

      if (rv !== nsIFilePicker.returnOK) {
        return { ok: false, message: "Import cancelled." };
      }
      selectedPath = fp.file?.path ?? null;
    } catch (err) {
      logger.error(err, "Failed opening file picker");
      return { ok: false, message: formatZoteroError(err) };
    }
  }

  if (!selectedPath) {
    return { ok: false, message: "Import cancelled." };
  }

  try {
    const text = await io.readUTF8(selectedPath);
    return { ok: true, text, filePath: selectedPath, message: "Loaded file." };
  } catch (err) {
    logger.error(err, `Failed reading file ${selectedPath}`);
    return { ok: false, message: formatZoteroError(err) };
  }
}
