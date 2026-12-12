/**
 * Device-local persistent cache for Provider Files API references (`file_id` / `fileUri`).
 *
 * Persists lightweight SHA-256 -> remote file reference mappings strictly locally in
 * `<ZoteroProfile>/prism-cache/provider-files.v1.json` (never synced, zero API keys, zero PDF bytes)
 * so closing Zotero windows, restarting Zotero, Zotero File Sync timestamp changes, or pausing for
 * hours/days never causes Prism to upload duplicate copies of the same PDF or data file to
 * Anthropic, OpenAI, or Google Gemini.
 */

import {
  configureFastSha256,
  configureUploadedFileCachePersistence,
  parsePersistedRemoteFileSnapshot,
  type PersistedRemoteFileSnapshot,
} from "../core/providers/fileUpload";
import { logger } from "./logger";

const CACHE_FILENAME = "provider-files.v1.json";

interface GlobalIoUtils {
  exists(path: string): Promise<boolean>;
  readUTF8(path: string): Promise<string>;
  writeUTF8(path: string, data: string): Promise<number>;
  makeDirectory(
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ): Promise<void>;
  remove?(path: string, options?: { ignoreAbsent?: boolean }): Promise<void>;
}

interface GlobalPathUtils {
  join(...args: string[]): string;
}

interface GeckoCryptoHash {
  SHA256: number;
  init(algorithm: number): void;
  update(data: Uint8Array, length: number): void;
  finish(ascii: boolean): string;
}

function getLocalProfileDir(): string | null {
  try {
    if (typeof Zotero !== "undefined") {
      const profileDir = (Zotero as unknown as { Profile?: { dir?: string } }).Profile?.dir;
      if (typeof profileDir === "string" && profileDir.trim()) {
        return profileDir.trim();
      }
      const dataDir = (Zotero as unknown as { DataDirectory?: { dir?: string } }).DataDirectory?.dir;
      if (typeof dataDir === "string" && dataDir.trim()) {
        return dataDir.trim();
      }
    }
  } catch {
    // Non-Zotero test environment
  }
  return null;
}

function getIoUtils(): GlobalIoUtils | null {
  return (globalThis as unknown as { IOUtils?: GlobalIoUtils }).IOUtils ?? null;
}

function getPathUtils(): GlobalPathUtils | null {
  return (globalThis as unknown as { PathUtils?: GlobalPathUtils }).PathUtils ?? null;
}

function createGeckoNativeSha256(): ((bytes: Uint8Array) => string) | null {
  try {
    const g = globalThis as unknown as {
      Components?: {
        classes?: Record<string, { createInstance: (iface: unknown) => GeckoCryptoHash }>;
        interfaces?: { nsICryptoHash?: unknown };
      };
      Cc?: Record<string, { createInstance: (iface: unknown) => GeckoCryptoHash }>;
      Ci?: { nsICryptoHash?: unknown };
    };
    const cc = g.Cc ?? g.Components?.classes;
    const ci = g.Ci ?? g.Components?.interfaces;
    const hashContract = cc?.["@mozilla.org/security/hash;1"];
    const hashIface = ci?.nsICryptoHash;
    if (!hashContract || !hashIface) {
      return null;
    }
    // Smoke-test once to verify native nsICryptoHash works cleanly with Uint8Array in this sandbox
    const probe = hashContract.createInstance(hashIface);
    probe.init(probe.SHA256);
    const sample = new Uint8Array([0x61, 0x62, 0x63]);
    probe.update(sample, sample.byteLength);
    const probeRaw = probe.finish(false);
    if (typeof probeRaw !== "string" || probeRaw.length !== 32) {
      return null;
    }
    return (bytes: Uint8Array): string => {
      const hasher = hashContract.createInstance(hashIface);
      hasher.init(hasher.SHA256);
      // Feed in 1 MB chunks to keep XPCOM marshaling smooth for large PDFs
      const chunkSize = 1024 * 1024;
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        const slice =
          offset === 0 && bytes.byteLength <= chunkSize
            ? bytes
            : bytes.subarray(offset, Math.min(bytes.byteLength, offset + chunkSize));
        hasher.update(slice, slice.byteLength);
      }
      const raw = hasher.finish(false);
      let hex = "";
      for (let i = 0; i < raw.length; i += 1) {
        hex += raw.charCodeAt(i).toString(16).padStart(2, "0");
      }
      return hex;
    };
  } catch {
    return null;
  }
}

class ProviderFileCacheManager {
  private initialized = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingSnapshot: PersistedRemoteFileSnapshot | null = null;

  private getCacheFilePath(): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", CACHE_FILENAME);
  }

  public init(): void {
    if (this.initialized) return;
    this.initialized = true;

    const nativeSha = createGeckoNativeSha256();
    if (nativeSha) {
      configureFastSha256(nativeSha);
    }

    configureUploadedFileCachePersistence({
      load: async () => this.loadFromDisk(),
      save: (snapshot) => this.scheduleSave(snapshot),
      clear: () => {
        this.pendingSnapshot = null;
        if (this.persistTimer !== null) {
          clearTimeout(this.persistTimer);
          this.persistTimer = null;
        }
        void this.removeFromDisk();
      },
    });
  }

  private async loadFromDisk(): Promise<PersistedRemoteFileSnapshot | null> {
    const io = getIoUtils();
    const filePath = this.getCacheFilePath();
    if (!io || !filePath) return null;
    try {
      if (!(await io.exists(filePath))) {
        return null;
      }
      const raw = await io.readUTF8(filePath);
      const parsed = parsePersistedRemoteFileSnapshot(JSON.parse(raw));
      logger.debug(
        `Hydrated ${parsed.entries.length} persisted provider file ID(s) from local cache.`,
      );
      return parsed;
    } catch (err) {
      logger.debug(`Failed loading provider file cache, starting fresh: ${String(err)}`);
      return null;
    }
  }

  private scheduleSave(snapshot: PersistedRemoteFileSnapshot): void {
    this.pendingSnapshot = snapshot;
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      const toWrite = this.pendingSnapshot;
      this.pendingSnapshot = null;
      if (toWrite) {
        void this.writeToDisk(toWrite);
      }
    }, 350);
  }

  private async writeToDisk(snapshot: PersistedRemoteFileSnapshot): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    const filePath = this.getCacheFilePath();
    if (!io || !pathUtils || !profileDir || !filePath) return;
    try {
      await io.makeDirectory(pathUtils.join(profileDir, "prism-cache"), {
        ignoreExisting: true,
        createAncestors: true,
      });
      await io.writeUTF8(filePath, JSON.stringify(snapshot));
    } catch (err) {
      logger.debug(`Failed persisting provider file cache: ${String(err)}`);
    }
  }

  private async removeFromDisk(): Promise<void> {
    const io = getIoUtils();
    const filePath = this.getCacheFilePath();
    if (!io || !filePath || typeof io.remove !== "function") return;
    try {
      await io.remove(filePath, { ignoreAbsent: true });
    } catch {
      // Non-fatal remove error
    }
  }

  public flushAndDestroy(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const toWrite = this.pendingSnapshot;
    this.pendingSnapshot = null;
    if (toWrite) {
      void this.writeToDisk(toWrite);
    }
    this.initialized = false;
  }
}

export const providerFileCacheManager = new ProviderFileCacheManager();
