/**
 * Pure helpers for parsing chat/generated images and computing safe local export metadata
 * (format sniffing, FilePicker filters, and cross-platform filenames).
 */

export interface ImageExportFormat {
  ext: string;
  mimeType: string;
  filterLabel: string;
  filterPattern: string;
}

export interface ParsedImageDataUrl {
  mimeType: string;
  bytes: Uint8Array;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64Bytes(base64: string): Uint8Array | null {
  const cleaned = base64.replace(/\s+/g, "");
  if (!cleaned) return null;

  if (typeof atob === "function") {
    try {
      const bin = atob(cleaned);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes;
    } catch {
      return null;
    }
  }

  const sanitized = cleaned.replace(/[^A-Za-z0-9+/=]/g, "");
  if (!sanitized || sanitized.length % 4 === 1) return null;
  const out: number[] = [];
  for (let i = 0; i < sanitized.length; i += 4) {
    const c0 = B64_CHARS.indexOf(sanitized[i] ?? "A");
    const c1 = B64_CHARS.indexOf(sanitized[i + 1] ?? "A");
    const c2 = sanitized[i + 2] === "=" ? -1 : B64_CHARS.indexOf(sanitized[i + 2] ?? "=");
    const c3 = sanitized[i + 3] === "=" ? -1 : B64_CHARS.indexOf(sanitized[i + 3] ?? "=");
    if (c0 < 0 || c1 < 0) return null;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) {
      out.push(((c1 & 0x0f) << 4) | (c2 >> 2));
      if (c3 >= 0) {
        out.push(((c2 & 0x03) << 6) | c3);
      }
    }
  }
  return out.length > 0 ? new Uint8Array(out) : null;
}

function sniffImageMimeFromBytes(bytes?: Uint8Array): string | null {
  if (!bytes || bytes.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }

  // SVG (UTF-8 XML/SVG prefix)
  const headLen = Math.min(bytes.length, 256);
  let head = "";
  for (let i = 0; i < headLen; i += 1) {
    head += String.fromCharCode(bytes[i]!);
  }
  const trimmedHead = head.trimStart().toLowerCase();
  if (
    trimmedHead.startsWith("<svg") ||
    (trimmedHead.startsWith("<?xml") && trimmedHead.includes("<svg"))
  ) {
    return "image/svg+xml";
  }

  return null;
}

const FORMAT_TABLE: Record<string, ImageExportFormat> = {
  "image/png": {
    ext: "png",
    mimeType: "image/png",
    filterLabel: "PNG Image (*.png)",
    filterPattern: "*.png",
  },
  "image/jpeg": {
    ext: "jpg",
    mimeType: "image/jpeg",
    filterLabel: "JPEG Image (*.jpg; *.jpeg)",
    filterPattern: "*.jpg; *.jpeg",
  },
  "image/jpg": {
    ext: "jpg",
    mimeType: "image/jpeg",
    filterLabel: "JPEG Image (*.jpg; *.jpeg)",
    filterPattern: "*.jpg; *.jpeg",
  },
  "image/webp": {
    ext: "webp",
    mimeType: "image/webp",
    filterLabel: "WebP Image (*.webp)",
    filterPattern: "*.webp",
  },
  "image/gif": {
    ext: "gif",
    mimeType: "image/gif",
    filterLabel: "GIF Image (*.gif)",
    filterPattern: "*.gif",
  },
  "image/svg+xml": {
    ext: "svg",
    mimeType: "image/svg+xml",
    filterLabel: "SVG Image (*.svg)",
    filterPattern: "*.svg",
  },
  "image/avif": {
    ext: "avif",
    mimeType: "image/avif",
    filterLabel: "AVIF Image (*.avif)",
    filterPattern: "*.avif",
  },
  "image/bmp": {
    ext: "bmp",
    mimeType: "image/bmp",
    filterLabel: "BMP Image (*.bmp)",
    filterPattern: "*.bmp",
  },
};

/**
 * Determines the best file extension and Zotero FilePicker filter for an image.
 * Prefers magic-byte sniffing over a possibly generic/mismatched MIME header.
 */
export function detectImageFormat(
  mimeType?: string,
  bytes?: Uint8Array,
): ImageExportFormat {
  const sniffed = sniffImageMimeFromBytes(bytes);
  if (sniffed && FORMAT_TABLE[sniffed]) {
    return FORMAT_TABLE[sniffed];
  }

  const normalizedMime = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime && FORMAT_TABLE[normalizedMime]) {
    return FORMAT_TABLE[normalizedMime];
  }

  return FORMAT_TABLE["image/png"]!;
}

/**
 * Parses a `data:image/...` URL (base64 or URL-encoded SVG) into raw bytes and MIME type.
 */
export function parseImageDataUrl(dataUrl: string): ParsedImageDataUrl | null {
  const trimmed = dataUrl.trim();
  const match = /^data:([^;,]+)?((?:;[^;,=]+=[^;,]+)*)(;base64)?,([\s\S]*)$/i.exec(trimmed);
  if (!match) return null;

  const rawMime = (match[1] ?? "application/octet-stream").trim().toLowerCase();
  const isBase64 = Boolean(match[3]);
  const payload = match[4] ?? "";
  if (!payload) return null;

  let bytes: Uint8Array | null;
  if (isBase64) {
    bytes = decodeBase64Bytes(payload);
  } else {
    try {
      const decodedText = decodeURIComponent(payload);
      bytes = new TextEncoder().encode(decodedText);
    } catch {
      return null;
    }
  }

  if (!bytes || bytes.length === 0) return null;

  const sniffed = sniffImageMimeFromBytes(bytes);
  const resolvedMime = sniffed ?? rawMime;
  if (!resolvedMime.startsWith("image/")) {
    return null;
  }

  return {
    mimeType: resolvedMime,
    bytes,
  };
}

/**
 * Builds a clean, cross-platform image filename without duplicate extensions or illegal path characters.
 */
export function buildImageExportFileName(hint: string | undefined, ext: string): string {
  const cleanExt = ext.replace(/^\.+/, "").toLowerCase() || "png";
  const withoutControls = Array.from((hint ?? "").trim())
    .map((ch) => (ch.charCodeAt(0) < 32 ? "_" : ch))
    .join("");
  const rawBase = withoutControls
    .replace(/\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i, "")
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 64)
    .replace(/[_.-]+$/g, "");

  const stem = rawBase || "prism-image";
  return `${stem}.${cleanExt}`;
}
