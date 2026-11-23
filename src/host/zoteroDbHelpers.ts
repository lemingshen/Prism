/**
 * Shared Zotero 7–10 database transaction, tag-cache recovery, error formatting,
 * and cross-version FilePicker helpers.
 */

import { redactSecrets } from "../core/redact";
import { logger } from "./logger";

interface GlobalIoUtils {
  writeUTF8: (path: string, data: string) => Promise<number>;
  write: (path: string, data: Uint8Array) => Promise<number>;
}

function getIoUtils(): GlobalIoUtils | null {
  return (globalThis as unknown as { IOUtils?: GlobalIoUtils }).IOUtils ?? null;
}

/**
 * Extracts a clean, human-readable message from JS Errors, Gecko SqliteError objects
 * (`err.errors[0].message`), and XPCOM exceptions, appending an actionable hint when
 * SQLite hits `disk I/O error` (commonly caused by hosting a Zotero profile/data dir
 * inside a cloud-synced folder such as Google Drive, iCloud Drive, or OneDrive).
 */
export function formatZoteroError(err: unknown): string {
  let raw = "";
  if (typeof err === "string") {
    raw = err;
  } else if (err instanceof Error && err.message) {
    raw = err.message;
  } else if (err && typeof err === "object") {
    const obj = err as {
      message?: unknown;
      errors?: Array<{ message?: unknown; result?: unknown }>;
      name?: unknown;
      result?: unknown;
    };
    if (typeof obj.message === "string" && obj.message.trim()) {
      raw = obj.message;
    } else if (Array.isArray(obj.errors) && obj.errors.length > 0) {
      const inner = obj.errors
        .map((e) => (typeof e?.message === "string" ? e.message : ""))
        .filter(Boolean)
        .join("; ");
      if (inner) raw = inner;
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
    return `${cleaned}. Zotero's SQLite database could not flush to disk — this typically happens if your Zotero profile or data directory is located inside a cloud-synced folder (e.g. Google Drive, iCloud Drive, or OneDrive). Move the Zotero data/profile directory to a local folder outside cloud storage and restart Zotero.`;
  }

  return cleaned;
}

/**
 * Detects Zotero's stale in-memory `Zotero.Tags` cache foreign-key violation (`itemTags`)
 * that can occur after an earlier transaction rollback left an uncommitted `tagID` cached.
 */
export function isStaleTagForeignKeyError(err: unknown): boolean {
  const msg = formatZoteroError(err);
  return /FOREIGN KEY constraint failed/i.test(msg) && /itemTags/i.test(msg);
}

/**
 * Verifies that every tag name cached in `Zotero.Tags` actually exists in SQLite's `tags`
 * table, reloading `Zotero.Tags.init()` automatically if a previous rolled-back transaction
 * poisoned Zotero's in-memory tag cache.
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
      const cachedId = tagsApi.getID(tag);
      if (typeof cachedId === "number" && cachedId > 0) {
        const dbRow = await dbApi.valueQueryAsync("SELECT tagID FROM tags WHERE tagID=?", [cachedId]);
        if (!dbRow) {
          staleDetected = true;
          break;
        }
      }
    }

    if (staleDetected && typeof tagsApi.init === "function") {
      logger.debug("Detected stale Zotero.Tags cache after prior rollback; reloading Zotero.Tags.");
      await tagsApi.init();
    }
  } catch (err) {
    logger.debug(`Non-fatal tag cache check skipped: ${formatZoteroError(err)}`);
  }
}

/**
 * Executes a Zotero atomic database transaction with automatic stale-tag-cache recovery:
 * 1. Verifies `Zotero.Tags` cache consistency before beginning the transaction.
 * 2. If `itemTags` still throws a stale-cache FOREIGN KEY error, reloads `Zotero.Tags.init()`
 *    and retries once cleanly.
 */
export async function runTransactionWithTagRetry(
  tags: string[],
  fn: () => Promise<void>,
): Promise<void> {
  const dbApi = Zotero.DB as unknown as {
    executeTransaction?: (cb: () => Promise<void>) => Promise<void>;
  };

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
    if (isStaleTagForeignKeyError(err)) {
      const tagsApi = Zotero.Tags as unknown as { init?: () => Promise<void> };
      if (typeof tagsApi?.init === "function") {
        logger.debug("Retrying Zotero transaction after reloading stale Zotero.Tags cache.");
        await tagsApi.init();
        await execute();
        return;
      }
    }
    throw err;
  }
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
): Promise<{ ok: boolean; message: string; filePath?: string }> {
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
        return { ok: false, message: "Export cancelled." };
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
        return { ok: false, message: "Export cancelled." };
      }
      selectedPath = fp.file?.path ?? null;
    } catch (err) {
      logger.error(err, `Export failed for ${options.defaultFileName}`);
      return { ok: false, message: formatZoteroError(err) };
    }
  }

  if (!selectedPath) {
    return { ok: false, message: "Export cancelled." };
  }

  try {
    if (typeof options.data === "string") {
      await io.writeUTF8(selectedPath, options.data);
    } else {
      await io.write(selectedPath, options.data);
    }
    const baseName = selectedPath.split(/[\\/]/).pop() ?? options.defaultFileName;
    return { ok: true, message: `Exported successfully to ${baseName}.`, filePath: selectedPath };
  } catch (err) {
    logger.error(err, `Failed writing exported file ${options.defaultFileName}`);
    return { ok: false, message: formatZoteroError(err) };
  }
}
