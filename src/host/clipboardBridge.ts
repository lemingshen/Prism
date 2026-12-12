/**
 * Native OS Clipboard Reader for Zotero / Gecko (`FR-49.1`).
 *
 * Reads plain text (`text/unicode`, `text/plain`) and images (`image/png`, `image/jpeg`)
 * via Gecko `Services.clipboard` (`nsITransferable`), passes all text locally through
 * `scrubClipboardText()` (`redactSecrets()`), and validates image bytes with magic-byte
 * sniffing before base64 encoding.
 */

import {
  detectClipboardImageMime,
  MAX_CLIPBOARD_IMAGE_BYTES,
  MAX_CLIPBOARD_TEXT_CHARS,
  scrubClipboardText,
  type ScrubbedClipboardTextResult,
} from "../core/contextFallback";
import type { ClipboardSnapshot } from "../core/types";
import { logger } from "./logger";

interface GeckoComponentClass {
  createInstance: (iid: unknown) => unknown;
}

interface GeckoClipboardCompat {
  kGlobalClipboard?: number;
  hasDataMatchingFlavors?: (flavors: string[], whichClipboard: number) => boolean;
  getData?: (transferable: unknown, whichClipboard: number) => void;
}

interface GeckoTransferableCompat {
  init?: (ctx: unknown) => void;
  addDataFlavor?: (flavor: string) => void;
  getTransferData?: (
    flavor: string,
    dataObj?: { value?: unknown },
    lenObj?: { value?: number },
  ) => void;
  getAnyTransferData?: (flavorObj: { value?: string }, dataObj: { value?: unknown }) => void;
}

interface GeckoInputStreamCompat {
  available?: () => number;
  close?: () => void;
}

interface GeckoBinaryInputStreamCompat {
  setInputStream?: (stream: unknown) => void;
  available?: () => number;
  readByteArray?: (count: number) => number[] | Uint8Array;
  close?: () => void;
}

interface GeckoClipboardEnv {
  Cc?: Record<string, GeckoComponentClass>;
  Ci?: Record<string, unknown>;
  clipboard?: GeckoClipboardCompat;
}

function getGeckoClipboardEnv(win?: Window | null): GeckoClipboardEnv {
  const g = globalThis as unknown as {
    Services?: { clipboard?: GeckoClipboardCompat };
    Components?: {
      classes?: Record<string, GeckoComponentClass>;
      interfaces?: Record<string, unknown>;
    };
    Cc?: Record<string, GeckoComponentClass>;
    Ci?: Record<string, unknown>;
  };
  const winComp = (
    win as
      | (Window & {
          Components?: {
            classes?: Record<string, GeckoComponentClass>;
            interfaces?: Record<string, unknown>;
          };
        })
      | null
      | undefined
  )?.Components;
  const Cc = g.Cc ?? g.Components?.classes ?? winComp?.classes;
  const Ci = g.Ci ?? g.Components?.interfaces ?? winComp?.interfaces;
  const clipboard =
    g.Services?.clipboard ??
    (Cc?.["@mozilla.org/widget/clipboard;1"]?.createInstance(Ci?.nsIClipboard) as
      | GeckoClipboardCompat
      | undefined);
  return { Cc, Ci, clipboard };
}

function encodeUint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    let chunk = "";
    for (let j = 0; j < slice.length; j += 1) {
      chunk += String.fromCharCode(slice[j]!);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(""));
}

function readRawClipboardText(win?: Window | null): string {
  let rawText = "";
  try {
    const { Cc, Ci, clipboard } = getGeckoClipboardEnv(win);
    if (clipboard?.getData && Cc?.["@mozilla.org/widget/transferable;1"] && Ci?.nsITransferable) {
      const which = typeof clipboard.kGlobalClipboard === "number" ? clipboard.kGlobalClipboard : 1;
      const flavors = ["text/plain", "text/unicode"];
      const hasText =
        typeof clipboard.hasDataMatchingFlavors === "function"
          ? clipboard.hasDataMatchingFlavors(flavors, which)
          : true;
      if (hasText) {
        const trans = Cc["@mozilla.org/widget/transferable;1"].createInstance(
          Ci.nsITransferable,
        ) as GeckoTransferableCompat;
        trans.init?.(null);
        trans.addDataFlavor?.("text/plain");
        trans.addDataFlavor?.("text/unicode");
        clipboard.getData(trans, which);

        const dataHolder: { value?: unknown } = {};
        let resolved = false;
        for (const flavor of flavors) {
          try {
            trans.getTransferData?.(flavor, dataHolder);
            if (dataHolder.value !== undefined) {
              resolved = true;
              break;
            }
          } catch {
            // Try next flavor
          }
        }
        if (!resolved) {
          try {
            const flavorHolder: { value?: string } = {};
            trans.getAnyTransferData?.(flavorHolder, dataHolder);
          } catch {
            // Ignore
          }
        }
        const val = dataHolder.value as
          | { QueryInterface?: (iid: unknown) => { data?: string }; data?: string }
          | string
          | undefined;
        if (typeof val === "string") {
          rawText = val;
        } else if (val && typeof val === "object") {
          if (typeof val.data === "string") {
            rawText = val.data;
          } else if (typeof val.QueryInterface === "function" && Ci?.nsISupportsString) {
            const str = val.QueryInterface(Ci.nsISupportsString);
            if (typeof str?.data === "string") {
              rawText = str.data;
            }
          }
        }
      }
    }
  } catch (err) {
    logger.debug(`Gecko Services.clipboard text read fallback: ${String(err)}`);
  }

  // Fallback for non-privileged or test environments if Gecko clipboard yielded empty
  if (!rawText && win) {
    try {
      const clip = (win as Window & { clipboardData?: { getData?: (t: string) => string } })
        .clipboardData;
      rawText = clip?.getData?.("Text") ?? "";
    } catch {
      // Ignore
    }
  }

  return rawText;
}

/**
 * Cheaply checks whether the OS clipboard currently contains a PNG or JPEG image flavor
 * without decoding binary bytes (ideal for fast `@` mention autocomplete).
 */
export function hasOsClipboardImage(win?: Window | null): boolean {
  try {
    const { clipboard } = getGeckoClipboardEnv(win);
    if (typeof clipboard?.hasDataMatchingFlavors !== "function") {
      return false;
    }
    const which = typeof clipboard.kGlobalClipboard === "number" ? clipboard.kGlobalClipboard : 1;
    return clipboard.hasDataMatchingFlavors(["image/png", "image/jpeg"], which);
  } catch {
    return false;
  }
}

function readRawClipboardImage(win?: Window | null): {
  mimeType: "image/png" | "image/jpeg";
  dataBase64: string;
  byteSize: number;
  name: string;
} | null {
  try {
    const { Cc, Ci, clipboard } = getGeckoClipboardEnv(win);
    if (!clipboard?.getData || !Cc?.["@mozilla.org/widget/transferable;1"] || !Ci?.nsITransferable) {
      return null;
    }
    const which = typeof clipboard.kGlobalClipboard === "number" ? clipboard.kGlobalClipboard : 1;
    const flavors: Array<"image/png" | "image/jpeg"> = ["image/png", "image/jpeg"];
    if (
      typeof clipboard.hasDataMatchingFlavors === "function" &&
      !clipboard.hasDataMatchingFlavors(flavors, which)
    ) {
      return null;
    }

    for (const flavor of flavors) {
      try {
        if (
          typeof clipboard.hasDataMatchingFlavors === "function" &&
          !clipboard.hasDataMatchingFlavors([flavor], which)
        ) {
          continue;
        }
        const trans = Cc["@mozilla.org/widget/transferable;1"].createInstance(
          Ci.nsITransferable,
        ) as GeckoTransferableCompat;
        trans.init?.(null);
        trans.addDataFlavor?.(flavor);
        clipboard.getData(trans, which);

        const dataHolder: { value?: unknown } = {};
        trans.getTransferData?.(flavor, dataHolder);
        const rawVal = dataHolder.value;
        if (!rawVal) continue;

        let bytes: Uint8Array | null = null;
        if (rawVal instanceof Uint8Array) {
          bytes = rawVal;
        } else if (
          Cc["@mozilla.org/binaryinputstream;1"] &&
          Ci.nsIBinaryInputStream &&
          Ci.nsIInputStream
        ) {
          const qi = rawVal as { QueryInterface?: (iid: unknown) => GeckoInputStreamCompat };
          const stream =
            typeof qi.QueryInterface === "function"
              ? qi.QueryInterface(Ci.nsIInputStream)
              : (rawVal as GeckoInputStreamCompat);
          if (stream) {
            const binStream = Cc["@mozilla.org/binaryinputstream;1"].createInstance(
              Ci.nsIBinaryInputStream,
            ) as GeckoBinaryInputStreamCompat;
            try {
              binStream.setInputStream?.(stream);
              const chunks: Uint8Array[] = [];
              let total = 0;
              while (true) {
                const avail = Number(binStream.available?.() ?? 0);
                if (!Number.isFinite(avail) || avail <= 0) break;
                const toRead = Math.min(avail, 256 * 1024);
                if (total + toRead > MAX_CLIPBOARD_IMAGE_BYTES + 1) {
                  total = MAX_CLIPBOARD_IMAGE_BYTES + 1;
                  break;
                }
                const arr = binStream.readByteArray?.(toRead);
                if (!arr || arr.length === 0) break;
                const chunk = arr instanceof Uint8Array ? arr : Uint8Array.from(arr);
                chunks.push(chunk);
                total += chunk.byteLength;
              }
              if (total > 0 && total <= MAX_CLIPBOARD_IMAGE_BYTES) {
                const merged = new Uint8Array(total);
                let offset = 0;
                for (const c of chunks) {
                  merged.set(c, offset);
                  offset += c.byteLength;
                }
                bytes = merged;
              }
            } finally {
              try {
                binStream.close?.();
              } catch {
                // Ignore stream close errors
              }
              try {
                stream.close?.();
              } catch {
                // Ignore stream close errors
              }
            }
          }
        }

        if (!bytes || bytes.byteLength === 0) continue;
        const verified = detectClipboardImageMime(bytes);
        if (!verified) continue;
        return {
          mimeType: verified.mimeType,
          dataBase64: encodeUint8ArrayToBase64(bytes),
          byteSize: bytes.byteLength,
          name: verified.filename,
        };
      } catch (err) {
        logger.debug(`Clipboard image flavor ${flavor} read failed: ${String(err)}`);
      }
    }
  } catch (err) {
    logger.debug(`Gecko Services.clipboard image read failed: ${String(err)}`);
  }
  return null;
}

/**
 * Reads OS clipboard plain text and scrubs credential tokens locally via `redactSecrets()`.
 */
export function readOsClipboardTextOnly(
  win?: Window | null,
  maxChars = MAX_CLIPBOARD_TEXT_CHARS,
): ScrubbedClipboardTextResult {
  const raw = readRawClipboardText(win);
  return scrubClipboardText(raw, maxChars);
}

/**
 * Reads a full OS clipboard snapshot (locally secret-redacted plain text and/or verified
 * PNG/JPEG image) via Gecko `Services.clipboard` (`FR-49.1`).
 */
export function readOsClipboardSnapshot(
  win?: Window | null,
  options?: { includeImage?: boolean; maxTextChars?: number },
): ClipboardSnapshot {
  const scrubbed = readOsClipboardTextOnly(win, options?.maxTextChars ?? MAX_CLIPBOARD_TEXT_CHARS);
  const wantImage = options?.includeImage !== false;
  const image = wantImage ? readRawClipboardImage(win) : null;
  const hasImage = image ? true : !wantImage && hasOsClipboardImage(win);

  return {
    hasText: Boolean(scrubbed.text),
    hasImage,
    ...(scrubbed.text
      ? {
          text: scrubbed.text,
          previewText: scrubbed.previewText,
          estimatedTokens: scrubbed.estimatedTokens,
          secretsRedacted: scrubbed.secretsRedacted,
          redactedCount: scrubbed.redactedCount,
        }
      : {}),
    ...(image ? { image } : {}),
  };
}
