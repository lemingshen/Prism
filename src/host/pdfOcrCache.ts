/**
 * Device-Local Vision OCR Disk & Memory Cache (Epic 15: FR-15.3).
 *
 * Persists OCR output strictly device-locally at:
 *   `<Zotero.Profile.dir>/prism-cache/ocr/<attachmentKey>.json`
 * keyed by `(attachmentKey, fileMtime, fileSize, model)` so WebDAV / Zotero Sync quotas
 * are never consumed by bulky raw OCR JSON caches (while allowing explicit export as a
 * synced Zotero child note on demand).
 */

import { parseOcrCacheRecord } from "../core/pdfOcr";
import type { PdfOcrCacheRecord } from "../core/types";
import { logger } from "./logger";
import { formatZoteroError, getLocalProfileDir } from "./zoteroDbHelpers";

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  stat?: (path: string) => Promise<{ lastModified?: number; size?: number }>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
  remove: (path: string, options?: { ignoreAbsent?: boolean }) => Promise<void>;
}

interface GlobalPathUtils {
  join: (...parts: string[]) => string;
}

function getIoUtils(): GlobalIoUtils | null {
  const io = (globalThis as unknown as { IOUtils?: GlobalIoUtils }).IOUtils;
  return io && typeof io.readUTF8 === "function" && typeof io.writeUTF8 === "function" ? io : null;
}

function getPathUtils(): GlobalPathUtils | null {
  const pu = (globalThis as unknown as { PathUtils?: GlobalPathUtils }).PathUtils;
  return pu && typeof pu.join === "function" ? pu : null;
}

function sanitizeAttachmentKey(key: string): string {
  return key.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "unknown";
}

export interface PdfAttachmentFileFingerprint {
  filePath: string;
  fileMtime: number;
  fileSize: number;
}

const MAX_MEMORY_CACHE_ENTRIES = 32;
const memoryCache = new Map<string, PdfOcrCacheRecord>();

export function clearOcrMemoryCache(): void {
  memoryCache.clear();
}

export function getOcrCacheFilePath(attachmentKey: string): string | null {
  const profileDir = getLocalProfileDir();
  const pathUtils = getPathUtils();
  if (!profileDir || !pathUtils) return null;
  return pathUtils.join(
    profileDir,
    "prism-cache",
    "ocr",
    `${sanitizeAttachmentKey(attachmentKey)}.json`,
  );
}

/**
 * Reads disk `(filePath, fileMtime, fileSize)` fingerprint for a Zotero PDF attachment.
 */
export async function statPdfAttachmentFile(
  att: Zotero.Item,
): Promise<PdfAttachmentFileFingerprint | null> {
  const io = getIoUtils();
  if (!io || typeof att.getFilePathAsync !== "function") return null;
  try {
    const filePath = await att.getFilePathAsync();
    if (!filePath || !(await io.exists(filePath))) return null;
    let fileMtime = 0;
    let fileSize = 0;
    try {
      const st = await io.stat?.(filePath);
      if (typeof st?.lastModified === "number" && Number.isFinite(st.lastModified)) {
        fileMtime = Math.round(st.lastModified);
      }
      if (typeof st?.size === "number" && Number.isFinite(st.size)) {
        fileSize = Math.round(st.size);
      }
    } catch {
      // Non-fatal stat failure
    }
    return { filePath, fileMtime, fileSize };
  } catch {
    return null;
  }
}

/**
 * Loads a validated Vision OCR cache record for `att` (matching `attachmentKey`, `fileMtime`,
 * and `fileSize`, plus optional `requireModel` when resuming a specific OCR run).
 */
export async function readCachedOcrForAttachment(
  att: Zotero.Item,
  options?: { requireModel?: string; fingerprint?: PdfAttachmentFileFingerprint | null },
): Promise<PdfOcrCacheRecord | null> {
  const attachmentKey = att?.key?.trim();
  if (!attachmentKey) return null;

  const fp =
    options?.fingerprint !== undefined
      ? options.fingerprint
      : await statPdfAttachmentFile(att);

  const mem = memoryCache.get(attachmentKey);
  if (mem) {
    const mtimeOk =
      !fp || !fp.fileMtime || !mem.fileMtime || Math.abs(mem.fileMtime - fp.fileMtime) <= 2_000;
    const sizeOk = !fp || !fp.fileSize || !mem.fileSize || mem.fileSize === fp.fileSize;
    const modelOk = !options?.requireModel || mem.model === options.requireModel;
    if (mtimeOk && sizeOk && modelOk) {
      return mem;
    }
    if (!mtimeOk || !sizeOk) {
      memoryCache.delete(attachmentKey);
    }
  }

  const io = getIoUtils();
  const cachePath = getOcrCacheFilePath(attachmentKey);
  if (!io || !cachePath) return null;

  try {
    if (!(await io.exists(cachePath))) return null;
    const raw = await io.readUTF8(cachePath);
    const parsed = parseOcrCacheRecord(raw, {
      attachmentKey,
      fileMtime: fp?.fileMtime,
      fileSize: fp?.fileSize,
      requireModel: options?.requireModel,
    });
    if (!parsed) return null;

    if (memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
      const oldestKey = memoryCache.keys().next().value;
      if (oldestKey) memoryCache.delete(oldestKey);
    }
    memoryCache.set(attachmentKey, parsed);
    return parsed;
  } catch (err) {
    logger.debug(`Failed reading local OCR cache for ${attachmentKey}: ${formatZoteroError(err)}`);
    return null;
  }
}

/**
 * Persists a Vision OCR cache record device-locally under `<profileDir>/prism-cache/ocr/`.
 */
export async function writeCachedOcrRecord(record: PdfOcrCacheRecord): Promise<boolean> {
  const attachmentKey = record.attachmentKey.trim();
  if (!attachmentKey) return false;

  if (memoryCache.size >= MAX_MEMORY_CACHE_ENTRIES && !memoryCache.has(attachmentKey)) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(attachmentKey, record);

  const io = getIoUtils();
  const pathUtils = getPathUtils();
  const profileDir = getLocalProfileDir();
  if (!io || !pathUtils || !profileDir) return false;

  try {
    const ocrDir = pathUtils.join(profileDir, "prism-cache", "ocr");
    await io.makeDirectory(ocrDir, { ignoreExisting: true, createAncestors: true });
    const filePath = pathUtils.join(ocrDir, `${sanitizeAttachmentKey(attachmentKey)}.json`);
    await io.writeUTF8(filePath, JSON.stringify(record));
    return true;
  } catch (err) {
    logger.debug(`Failed writing local OCR cache for ${attachmentKey}: ${formatZoteroError(err)}`);
    return false;
  }
}

/**
 * Deletes the device-local Vision OCR cache file and clears memory cache for `attachmentKey`.
 */
export async function deleteCachedOcrForAttachment(attachmentKey: string): Promise<void> {
  const cleanKey = attachmentKey.trim();
  if (!cleanKey) return;
  memoryCache.delete(cleanKey);

  const io = getIoUtils();
  const cachePath = getOcrCacheFilePath(cleanKey);
  if (!io || !cachePath) return;
  try {
    await io.remove(cachePath, { ignoreAbsent: true });
  } catch (err) {
    logger.debug(`Failed deleting local OCR cache for ${cleanKey}: ${formatZoteroError(err)}`);
  }
}
