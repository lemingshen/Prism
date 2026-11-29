/**
 * Pure Drag-and-Drop negotiation and payload parsing utilities for Zotero 7–10 (Gecko) + Prism.
 *
 * Handles:
 * - Gecko-strict `dropEffect` <-> `effectAllowed` negotiation
 * - Zotero Reader drag payloads (`text/html` `data-annotation`, `zotero/annotation`,
 *   `zotero/annotations`, `application/x-zotero-annotations`, `zotero/item`, `zotero://` URIs)
 * - Highlighted annotations, selected PDF text, selected area/image crops, added free-text
 *   annotations (`annotationType === "text"`), sticky notes, and library items/collections
 * - External PC files (images, PDFs, text/code/markdown/data documents) via `File` objects,
 *   Gecko `application/x-moz-file` paths, and `file://` URIs
 */

export type DropEffectValue = "none" | "copy" | "link" | "move";

export type ExternalFileCategory = "image" | "pdf" | "text" | "binary" | "unsupported";

export interface ParsedZoteroHtmlAnnotation {
  annotationKey?: string;
  attachmentKey?: string;
  attachmentUri?: string;
  annotationType?: "highlight" | "underline" | "image" | "note" | "text" | "ink";
  text?: string;
  comment?: string;
  pageLabel?: string;
  pageIndex?: number;
  rects?: number[][];
  color?: string;
  imageSrc?: string;
  imageFilePath?: string;
  citationText?: string;
}

export interface ParsedZoteroUriTargets {
  annotationKeys: string[];
  itemKeys: string[];
  collectionKeys: string[];
  pageHint?: number;
}

export interface ParsedPrismAnnotationDrop {
  kind?: "text" | "image_crop";
  text?: string;
  comment?: string;
  pageNumber?: number;
  paperTitle?: string;
  mimeType?: string;
  dataBase64?: string;
  name?: string;
  caption?: string;
  annotationKey?: string;
  itemKey?: string;
  attachmentKey?: string;
  pageIndex?: number;
  rects?: number[][];
  pdfCropRef?: {
    attachmentKey: string;
    pageIndex: number;
    rect: [number, number, number, number];
  };
}

export interface DropDataSnapshot {
  /** All MIME flavor names present on `DataTransfer` (both `dt.types` and `dt.mozTypesAt`) */
  types: string[];
  /** String values keyed by lowercase flavor name */
  dataByType: Record<string, string>;
  /** Local filesystem paths extracted from Gecko `application/x-moz-file` (`nsIFile.path`) */
  mozFilePaths?: string[];
  /** True when `dt.files` or `dt.items` (kind === "file") contained at least one browser `File` */
  hasBrowserFiles?: boolean;
}

export interface InlineDataImageDrop {
  mimeType: string;
  dataBase64: string;
  dataUrl: string;
  name: string;
}

export interface ClassifiedDropActions {
  /** Whether the snapshot contained any browser `File` objects (caller processes `dt.files`) */
  useBrowserFiles: boolean;
  /** Local file paths (`nsIFile.path` or `file://` URIs) to read via host `IOUtils` */
  localFilePaths: string[];
  /** Inline `data:image/...;base64,...` images found in HTML */
  inlineDataImages: InlineDataImageDrop[];
  /** Parsed `application/x-prism-annotation` payloads */
  prismAnnotations: ParsedPrismAnnotationDrop[];
  /** Raw Zotero custom MIME payloads (`zotero/annotation`, `zotero/item`, etc.) */
  zoteroPayloads: Array<{ mimeType: string; rawData: string }>;
  /** Parsed Zotero `data-annotation` entries from `text/html` */
  zoteroHtmlAnnotations: ParsedZoteroHtmlAnnotation[];
  /** Parsed `zotero://` targets from URIs, HTML, or text */
  zoteroUris: ParsedZoteroUriTargets;
  /** Plain text selection fallback (e.g. selected PDF text or copied quote) */
  plainText?: {
    text: string;
    pageNumber?: number;
  };
  /** Raw HTML & plainText preserved for host resolution when needed */
  rawHtml?: string;
  rawPlainText?: string;
  /** True if at least one actionable payload was identified */
  hasActionablePayload: boolean;
}

const IMAGE_EXTENSIONS: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  tif: "image/tiff",
  tiff: "image/tiff",
};

const TEXT_EXTENSIONS: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  mdx: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/x-ndjson",
  ndjson: "application/x-ndjson",
  yaml: "application/yaml",
  yml: "application/yaml",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  xhtml: "application/xhtml+xml",
  tex: "application/x-tex",
  latex: "application/x-tex",
  sty: "text/plain",
  cls: "text/plain",
  bib: "application/x-bibtex",
  ris: "text/plain",
  enw: "text/plain",
  rst: "text/x-rst",
  org: "text/plain",
  adoc: "text/plain",
  rtf: "application/rtf",
  py: "text/x-python",
  pyw: "text/x-python",
  ipynb: "application/json",
  ts: "text/typescript",
  tsx: "text/typescript",
  js: "text/javascript",
  jsx: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  java: "text/x-java-source",
  kt: "text/plain",
  kts: "text/plain",
  swift: "text/plain",
  c: "text/x-c",
  h: "text/x-c",
  cc: "text/x-c++",
  cpp: "text/x-c++",
  cxx: "text/x-c++",
  hpp: "text/x-c++",
  cs: "text/plain",
  go: "text/plain",
  rs: "text/plain",
  rb: "text/plain",
  php: "text/plain",
  r: "text/plain",
  rmd: "text/markdown",
  m: "text/plain",
  jl: "text/plain",
  scala: "text/plain",
  lua: "text/plain",
  pl: "text/plain",
  sh: "text/x-shellscript",
  bash: "text/x-shellscript",
  zsh: "text/x-shellscript",
  fish: "text/plain",
  ps1: "text/plain",
  bat: "text/plain",
  sql: "application/sql",
  graphql: "text/plain",
  gql: "text/plain",
  css: "text/css",
  scss: "text/x-scss",
  less: "text/plain",
  ini: "text/plain",
  cfg: "text/plain",
  conf: "text/plain",
  toml: "application/toml",
  env: "text/plain",
  log: "text/plain",
  diff: "text/x-diff",
  patch: "text/x-diff",
  dockerfile: "text/plain",
  makefile: "text/plain",
};

const EXTENSIONLESS_TEXT_BASENAMES = new Set([
  "readme",
  "license",
  "licence",
  "makefile",
  "dockerfile",
  "changelog",
  "contributing",
  "authors",
  "notice",
  "procfile",
  "gemfile",
  "rakefile",
]);

const BINARY_EXTENSIONS: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  odt: "application/vnd.oasis.opendocument.text",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  odp: "application/vnd.oasis.opendocument.presentation",
  epub: "application/epub+zip",
  zip: "application/zip",
  tar: "application/x-tar",
  gz: "application/gzip",
  tgz: "application/gzip",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  parquet: "application/vnd.apache.parquet",
  feather: "application/octet-stream",
  h5: "application/x-hdf5",
  hdf5: "application/x-hdf5",
  npy: "application/octet-stream",
  npz: "application/octet-stream",
  mat: "application/octet-stream",
  rds: "application/octet-stream",
  rdata: "application/octet-stream",
  sav: "application/octet-stream",
  dta: "application/octet-stream",
  sqlite: "application/vnd.sqlite3",
  db: "application/vnd.sqlite3",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  mp4: "video/mp4",
  webm: "video/webm",
};

const BINARY_MIME_EXACT = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/epub+zip",
  "application/vnd.sqlite3",
  "application/vnd.apache.parquet",
]);

const TEXT_MIME_EXACT = new Set([
  "application/json",
  "application/ld+json",
  "application/x-ndjson",
  "application/xml",
  "application/xhtml+xml",
  "application/javascript",
  "application/x-javascript",
  "application/typescript",
  "application/x-tex",
  "application/x-latex",
  "application/x-bibtex",
  "application/yaml",
  "application/x-yaml",
  "application/csv",
  "application/rtf",
  "application/sql",
  "application/toml",
  "application/x-sh",
  "application/x-python-code",
]);

const ZOTERO_CUSTOM_MIME_TYPES = [
  "zotero/annotation",
  "zotero/annotations",
  "application/x-zotero-annotations",
  "application/x-zotero-annotation",
  "zotero/item",
  "zotero/items",
  "application/x-zotero-items",
  "application/zoteroitems",
  "zotero/collection",
  "zotero/collections",
  "text/x-moz-custom-clipdata",
];

/**
 * Negotiates a Gecko-safe `dropEffect` compatible with the drag source's `effectAllowed`.
 *
 * Firefox/Gecko strictly cancels a drop (never firing the `drop` event) if a drop target sets
 * `dropEffect = "copy"` when the drag source only permitted `"move"` or `"link"`.
 */
export function resolveAllowedDropEffect(effectAllowed?: string | null): DropEffectValue {
  const allowed = String(effectAllowed ?? "").trim().toLowerCase();
  if (!allowed || allowed === "uninitialized" || allowed === "all") {
    return "copy";
  }
  if (allowed === "none") {
    return "none";
  }
  if (allowed.includes("copy")) {
    return "copy";
  }
  if (allowed.includes("move")) {
    return "move";
  }
  if (allowed.includes("link")) {
    return "link";
  }
  return "copy";
}

/**
 * Classifies an external file from the PC into `"image"`, `"pdf"`, `"text"`, or `"unsupported"`.
 * Uses file extension fallbacks whenever `File.type` is empty or `application/octet-stream`
 * (very common for OS drops in Gecko/Firefox on macOS & Windows).
 */
export function classifyExternalFile(
  filename: string,
  mimeType?: string,
): { category: ExternalFileCategory; resolvedMime: string } {
  const normalizedMime = String(mimeType ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  const baseName = filename.split(/[\\/]/).pop()?.trim() ?? filename.trim();
  const dotIdx = baseName.lastIndexOf(".");
  const ext = dotIdx > 0 ? baseName.slice(dotIdx + 1).toLowerCase() : "";

  if (normalizedMime?.startsWith("image/")) {
    return { category: "image", resolvedMime: normalizedMime };
  }
  if (ext && IMAGE_EXTENSIONS[ext]) {
    return { category: "image", resolvedMime: IMAGE_EXTENSIONS[ext]! };
  }

  if (normalizedMime === "application/pdf" || ext === "pdf") {
    return { category: "pdf", resolvedMime: "application/pdf" };
  }

  if (
    normalizedMime &&
    (normalizedMime.startsWith("text/") ||
      TEXT_MIME_EXACT.has(normalizedMime) ||
      normalizedMime.endsWith("+json") ||
      normalizedMime.endsWith("+xml"))
  ) {
    return { category: "text", resolvedMime: normalizedMime };
  }
  if (ext && TEXT_EXTENSIONS[ext]) {
    return { category: "text", resolvedMime: TEXT_EXTENSIONS[ext]! };
  }
  if (!ext && EXTENSIONLESS_TEXT_BASENAMES.has(baseName.toLowerCase())) {
    return { category: "text", resolvedMime: "text/plain" };
  }

  if (ext && BINARY_EXTENSIONS[ext]) {
    return { category: "binary", resolvedMime: BINARY_EXTENSIONS[ext]! };
  }
  if (
    normalizedMime &&
    (BINARY_MIME_EXACT.has(normalizedMime) ||
      normalizedMime.startsWith("audio/") ||
      normalizedMime.startsWith("video/"))
  ) {
    return { category: "binary", resolvedMime: normalizedMime };
  }

  return {
    category: "unsupported",
    resolvedMime: normalizedMime || "application/octet-stream",
  };
}

/**
 * Heuristic check (similar to Git's binary detection) to determine whether an unknown-extension
 * file's raw bytes are readable UTF-8 text (e.g. `.dat`, `.fasta`, `.vcf`, `.out`, `.slurm`,
 * `.proto`, `.srt`, `.config`) rather than an opaque binary archive/executable.
 */
export function isLikelyTextBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  const sampleLen = Math.min(bytes.byteLength, 8192);
  let suspiciousCount = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i]!;
    if (b === 0) {
      return false; // NUL byte strongly indicates binary
    }
    // Control bytes other than \t (9), \n (10), \v (11), \f (12), \r (13), ESC (27)
    if (b < 9 || (b > 13 && b < 32 && b !== 27) || b === 127) {
      suspiciousCount += 1;
    }
  }
  return suspiciousCount / sampleLen < 0.15;
}

/**
 * Decodes a `file://` URL (macOS/Linux `file:///Users/...` or Windows `file:///C:/...`) into
 * a local filesystem path suitable for Gecko `IOUtils.read(...)`.
 */
export function decodeFileUrlToLocalPath(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!/^file:\/\//i.test(trimmed)) {
    return null;
  }
  // Strip `file://` and optional `localhost`
  let rest = trimmed.replace(/^file:\/\/(?:localhost)?/i, "");
  // Remove query or hash fragments (e.g. cache-busting `?12345`)
  rest = rest.split(/[?#]/)[0] ?? "";
  if (!rest) return null;
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // Keep partially decoded string if percent-encoding is malformed
  }
  // Windows drive path `/C:/Users/...` -> `C:/Users/...`
  if (/^\/[A-Za-z]:\//.test(rest)) {
    rest = rest.slice(1);
  }
  return rest || null;
}

/**
 * Decodes common HTML entities found inside attribute values and inner HTML snippets.
 */
export function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#x22;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&");
}

function stripHtmlTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strips one layer of surrounding straight or curly quotation marks (`"..."`, `“...”`, `«...»`).
 */
export function stripOuterQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return trimmed;
  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ["“", "”"],
    ["‘", "’"],
    ["«", "»"],
    ["「", "」"],
    ["『", "』"],
  ];
  for (const [open, close] of pairs) {
    if (trimmed.startsWith(open) && trimmed.endsWith(close)) {
      return trimmed.slice(open.length, trimmed.length - close.length).trim();
    }
  }
  return trimmed;
}

/**
 * Combines an annotation's quoted text and comment/note safely.
 * Critically treats empty/whitespace strings as absent (never falling into the `"" ?? comment` trap
 * that breaks Zotero `text` ("Add Text") and `note` (sticky note) annotations!).
 */
export function combineAnnotationTextAndComment(
  text?: string | null,
  comment?: string | null,
): string {
  const cleanText = String(text ?? "").trim();
  const cleanComment = String(comment ?? "").trim();
  if (cleanText && cleanComment) {
    if (cleanText === cleanComment) return cleanText;
    return `${cleanText}\n[Note: ${cleanComment}]`;
  }
  return cleanText || cleanComment;
}

/**
 * Extracts a 1-based page number hint from Zotero citation text or plain dragged quotes
 * (e.g., `"quoted passage" (Shen et al., 2024, p. 4)` -> `4`).
 */
export function extractPageNumberFromText(raw: string): number | undefined {
  const match = raw.match(/(?:\b(?:p|pp)\.?\s*|page\s+)(\d{1,5})\b/i);
  if (!match?.[1]) return undefined;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function extractItemKeyFromZoteroUrl(uri?: string): string | undefined {
  if (!uri) return undefined;
  const m = uri.match(/\/items\/([A-Z0-9]{8})(?:[/?#]|$)/i);
  return m?.[1]?.toUpperCase();
}

function parseJsonAttribute(rawAttr: string): Record<string, unknown> | null {
  const decodedHtml = decodeHtmlEntities(rawAttr).trim();
  const candidates: string[] = [];
  if (decodedHtml.includes("%")) {
    try {
      candidates.push(decodeURIComponent(decodedHtml));
    } catch {
      // Ignore malformed URI encoding
    }
  }
  candidates.push(decodedHtml);

  for (const candidate of candidates) {
    if (!candidate.startsWith("{") && !candidate.startsWith("[")) continue;
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function getHtmlAttr(tagAttrs: string, attrName: string): string | undefined {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = tagAttrs.match(regex);
  return match?.[1] ?? match?.[2];
}

function normalizeAnnotationType(
  raw?: unknown,
): ParsedZoteroHtmlAnnotation["annotationType"] | undefined {
  const val = String(raw ?? "").trim().toLowerCase();
  if (
    val === "highlight" ||
    val === "underline" ||
    val === "image" ||
    val === "note" ||
    val === "text" ||
    val === "ink"
  ) {
    return val;
  }
  return undefined;
}

/**
 * Parses Zotero 6/7/8/9/10 `text/html` annotation drag payloads containing `data-annotation="..."`
 * attributes (highlights, underlines, selected area/image crops, added free-text, sticky notes,
 * and freshly dragged PDF selections).
 */
export function parseZoteroHtmlAnnotations(html: string): ParsedZoteroHtmlAnnotation[] {
  if (!html || !html.trim()) return [];
  const results: ParsedZoteroHtmlAnnotation[] = [];

  // Match any opening tag containing `data-annotation="..."` or `data-annotation='...'`
  const tagRegex = /<([a-z][a-z0-9-]*)\b([^>]*\bdata-annotation\s*=\s*(?:"[^"]*"|'[^']*')[^>]*)>/gi;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(html)) !== null) {
    const tagName = (match[1] ?? "").toLowerCase();
    const attrs = match[2] ?? "";
    const rawDataAnn = getHtmlAttr(attrs, "data-annotation");
    if (!rawDataAnn) continue;

    const json = parseJsonAttribute(rawDataAnn);
    const isImg = tagName === "img";
    const imgSrc = isImg ? getHtmlAttr(attrs, "src") : undefined;
    const dataAttachmentKey = getHtmlAttr(attrs, "data-attachment-key");
    const className = (getHtmlAttr(attrs, "class") ?? "").toLowerCase();

    // Extract inner text for non-void tags (e.g. `<span class="highlight" data-annotation="...">“quote”</span>`)
    let innerText = "";
    if (!isImg) {
      const afterOpen = html.slice(match.index + match[0].length);
      const closeIdx = afterOpen.search(new RegExp(`</${tagName}\\s*>`, "i"));
      if (closeIdx >= 0) {
        innerText = stripOuterQuotes(stripHtmlTags(afterOpen.slice(0, closeIdx)));
      }
    }

    const attachmentUri =
      typeof json?.attachmentURI === "string"
        ? json.attachmentURI
        : typeof json?.uri === "string"
          ? json.uri
          : undefined;
    const attachmentKey =
      (typeof json?.attachmentKey === "string" && json.attachmentKey.trim().toUpperCase()) ||
      (dataAttachmentKey && dataAttachmentKey.trim().toUpperCase()) ||
      extractItemKeyFromZoteroUrl(attachmentUri);
    const annotationKey =
      (typeof json?.annotationKey === "string" && json.annotationKey.trim().toUpperCase()) ||
      (typeof json?.key === "string" && json.key.trim().toUpperCase()) ||
      (typeof json?.id === "string" && /^[A-Z0-9]{8}$/i.test(json.id.trim())
        ? json.id.trim().toUpperCase()
        : undefined);

    const pos = json?.position as { pageIndex?: unknown; rects?: unknown } | undefined;
    const pageIndex =
      typeof pos?.pageIndex === "number" && Number.isFinite(pos.pageIndex)
        ? pos.pageIndex
        : undefined;
    const rects = Array.isArray(pos?.rects)
      ? (pos.rects.filter((r) => Array.isArray(r) && r.length >= 4) as number[][])
      : undefined;

    const pageLabel =
      typeof json?.pageLabel === "string" && json.pageLabel.trim()
        ? json.pageLabel.trim()
        : typeof json?.pageLabel === "number"
          ? String(json.pageLabel)
          : undefined;

    const jsonText = typeof json?.text === "string" ? json.text.trim() : "";
    const jsonComment = typeof json?.comment === "string" ? json.comment.trim() : "";

    let annotationType = normalizeAnnotationType(json?.type ?? json?.annotationType);
    if (!annotationType) {
      if (isImg) annotationType = "image";
      else if (className.includes("underline")) annotationType = "underline";
      else if (className.includes("highlight")) annotationType = "highlight";
    }

    const decodedImgSrc = imgSrc ? decodeHtmlEntities(imgSrc).trim() : undefined;
    const imageFilePath = decodedImgSrc ? (decodeFileUrlToLocalPath(decodedImgSrc) ?? undefined) : undefined;

    results.push({
      annotationKey,
      attachmentKey,
      attachmentUri,
      annotationType,
      text: jsonText || innerText || undefined,
      comment: jsonComment || undefined,
      pageLabel,
      pageIndex,
      rects,
      color: typeof json?.color === "string" ? json.color : undefined,
      imageSrc: decodedImgSrc,
      imageFilePath,
    });
  }

  return results;
}

/**
 * Parses `zotero://` URIs cleanly, giving priority to `?annotation=<KEY>` parameters
 * so dragging a PDF annotation deep-link (`zotero://open-pdf/.../items/ATTKEY?page=3&annotation=ANNKEY`)
 * resolves the actual annotation instead of attaching the parent PDF as an `@mention`.
 */
export function parseZoteroUriTargets(raw: string): ParsedZoteroUriTargets {
  const annotationKeys: string[] = [];
  const itemKeys: string[] = [];
  const collectionKeys: string[] = [];
  const seenAnn = new Set<string>();
  const seenItem = new Set<string>();
  const seenCol = new Set<string>();
  let pageHint: number | undefined;

  const uriRegex = /zotero:\/\/[^\s"'<>)]+/gi;
  let match: RegExpExecArray | null;
  while ((match = uriRegex.exec(raw)) !== null) {
    const uri = decodeHtmlEntities(match[0]);

    const pageMatch = uri.match(/[?&]page=(\d{1,5})\b/i);
    if (pageMatch?.[1] && pageHint === undefined) {
      const p = Number.parseInt(pageMatch[1], 10);
      if (Number.isFinite(p) && p > 0) pageHint = p;
    }

    const annMatch = uri.match(/[?&]annotation=([A-Z0-9]{8})\b/i);
    if (annMatch?.[1]) {
      const key = annMatch[1].toUpperCase();
      if (!seenAnn.has(key)) {
        seenAnn.add(key);
        annotationKeys.push(key);
      }
      continue;
    }

    const colMatch = uri.match(/zotero:\/\/select\/[^?\s]+\/collections\/([A-Z0-9]{8})\b/i);
    if (colMatch?.[1]) {
      const key = colMatch[1].toUpperCase();
      if (!seenCol.has(key)) {
        seenCol.add(key);
        collectionKeys.push(key);
      }
      continue;
    }

    const itemMatch = uri.match(/zotero:\/\/(?:select|open-pdf)\/[^?\s]+\/items\/([A-Z0-9]{8})\b/i);
    if (itemMatch?.[1]) {
      const key = itemMatch[1].toUpperCase();
      if (!seenItem.has(key)) {
        seenItem.add(key);
        itemKeys.push(key);
      }
    }
  }

  return { annotationKeys, itemKeys, collectionKeys, pageHint };
}

/**
 * Extracts inline `<img src="data:image/...;base64,...">` and `<img src="file://...">` sources from HTML.
 */
function extractHtmlImages(html: string): {
  dataImages: InlineDataImageDrop[];
  fileImagePaths: string[];
} {
  const dataImages: InlineDataImageDrop[] = [];
  const fileImagePaths: string[] = [];
  const seenPaths = new Set<string>();
  const imgTagRegex = /<img\b([^>]*)>/gi;
  let match: RegExpExecArray | null;

  while ((match = imgTagRegex.exec(html)) !== null) {
    const attrs = match[1] ?? "";
    const rawSrc = getHtmlAttr(attrs, "src");
    if (!rawSrc) continue;
    const src = decodeHtmlEntities(rawSrc).trim();
    const dataMatch = src.match(/^data:(image\/[^;]+);base64,(.+)$/i);
    if (dataMatch && dataMatch[1] && dataMatch[2]) {
      const alt = getHtmlAttr(attrs, "alt");
      dataImages.push({
        mimeType: dataMatch[1].toLowerCase(),
        dataBase64: dataMatch[2],
        dataUrl: src,
        name: alt ? decodeHtmlEntities(alt).trim() || "Dropped figure" : "Dropped figure",
      });
      continue;
    }
    const localPath = decodeFileUrlToLocalPath(src);
    if (localPath && !seenPaths.has(localPath)) {
      seenPaths.add(localPath);
      fileImagePaths.push(localPath);
    }
  }

  return { dataImages, fileImagePaths };
}

/**
 * Extracts `file://` URLs from `text/uri-list` or `text/x-moz-url` payloads.
 */
function extractFileUrlsFromUriList(raw: string): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const localPath = decodeFileUrlToLocalPath(trimmed);
    if (localPath && !seen.has(localPath)) {
      seen.add(localPath);
      paths.push(localPath);
    }
  }
  return paths;
}

/**
 * Classifies a normalized `DataTransfer` snapshot into ordered, deduplicated drop actions.
 */
export function classifyDropSnapshot(snapshot: DropDataSnapshot): ClassifiedDropActions {
  const lowerData: Record<string, string> = {};
  for (const [k, v] of Object.entries(snapshot.dataByType)) {
    if (typeof v === "string" && v.length > 0) {
      lowerData[k.toLowerCase()] = v;
    }
  }
  const lowerTypes = snapshot.types.map((t) => t.toLowerCase());

  const localFilePaths: string[] = [];
  const seenPaths = new Set<string>();
  const pushLocalPath = (p: string) => {
    const trimmed = p.trim();
    if (trimmed && !seenPaths.has(trimmed)) {
      seenPaths.add(trimmed);
      localFilePaths.push(trimmed);
    }
  };
  for (const p of snapshot.mozFilePaths ?? []) {
    pushLocalPath(p);
  }

  // Extract `file://` URLs from `text/uri-list` and `text/x-moz-url` (when no browser Files exist)
  const uriListRaw = lowerData["text/uri-list"] ?? "";
  const mozUrlRaw = lowerData["text/x-moz-url"] ?? "";
  if (!snapshot.hasBrowserFiles) {
    for (const p of extractFileUrlsFromUriList(uriListRaw)) pushLocalPath(p);
    for (const p of extractFileUrlsFromUriList(mozUrlRaw)) pushLocalPath(p);
  }

  // 1. Prism internal drag payloads (`application/x-prism-annotation`)
  const prismAnnotations: ParsedPrismAnnotationDrop[] = [];
  const rawPrismAnn = lowerData["application/x-prism-annotation"];
  if (rawPrismAnn) {
    try {
      const parsed = JSON.parse(rawPrismAnn) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (entry && typeof entry === "object") {
            prismAnnotations.push(entry as ParsedPrismAnnotationDrop);
          }
        }
      } else if (parsed && typeof parsed === "object") {
        prismAnnotations.push(parsed as ParsedPrismAnnotationDrop);
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  // 2. Zotero custom MIME payloads (`zotero/annotation`, `zotero/annotations`, `zotero/item`, etc.)
  const zoteroPayloads: Array<{ mimeType: string; rawData: string }> = [];
  const seenZoteroTypes = new Set<string>();
  for (const mime of ZOTERO_CUSTOM_MIME_TYPES) {
    const val = lowerData[mime];
    if (val && val.trim()) {
      seenZoteroTypes.add(mime);
      zoteroPayloads.push({ mimeType: mime, rawData: val });
    }
  }
  for (const t of lowerTypes) {
    if (seenZoteroTypes.has(t) || t === "application/x-prism-annotation") continue;
    if (t.includes("zotero") && lowerData[t]?.trim()) {
      seenZoteroTypes.add(t);
      zoteroPayloads.push({ mimeType: t, rawData: lowerData[t]! });
    }
  }

  // 3. Zotero `text/html` (`data-annotation`, inline data images, local `file://` annotation images)
  const rawHtml = lowerData["text/html"] ?? "";
  const zoteroHtmlAnnotations = parseZoteroHtmlAnnotations(rawHtml);
  const { dataImages: inlineDataImages, fileImagePaths } = extractHtmlImages(rawHtml);
  // Only push standalone HTML `file://` image paths when not already represented by `zoteroHtmlAnnotations`
  if (zoteroHtmlAnnotations.length === 0) {
    for (const p of fileImagePaths) {
      pushLocalPath(p);
    }
  }

  // 4. `zotero://` deep-links across URI-list, moz-url, HTML, and plain text
  const rawPlainText = (lowerData["text/plain"] ?? lowerData["text/unicode"] ?? "").trim();
  const combinedUriSources = [uriListRaw, mozUrlRaw, rawHtml, rawPlainText]
    .filter(Boolean)
    .join("\n");
  const zoteroUris = parseZoteroUriTargets(combinedUriSources);

  // 5. Plain selected text fallback (e.g. selected PDF text dragged off the reader)
  const hasRichZoteroPayload =
    prismAnnotations.length > 0 ||
    zoteroPayloads.length > 0 ||
    zoteroHtmlAnnotations.length > 0 ||
    zoteroUris.annotationKeys.length > 0 ||
    zoteroUris.itemKeys.length > 0 ||
    zoteroUris.collectionKeys.length > 0;

  let plainText: { text: string; pageNumber?: number } | undefined;
  if (
    !snapshot.hasBrowserFiles &&
    localFilePaths.length === 0 &&
    inlineDataImages.length === 0 &&
    !hasRichZoteroPayload &&
    rawPlainText
  ) {
    plainText = {
      text: rawPlainText,
      pageNumber: extractPageNumberFromText(rawPlainText),
    };
  }

  const hasActionablePayload = Boolean(
    snapshot.hasBrowserFiles ||
      localFilePaths.length > 0 ||
      inlineDataImages.length > 0 ||
      prismAnnotations.length > 0 ||
      zoteroPayloads.length > 0 ||
      zoteroHtmlAnnotations.length > 0 ||
      zoteroUris.annotationKeys.length > 0 ||
      zoteroUris.itemKeys.length > 0 ||
      zoteroUris.collectionKeys.length > 0 ||
      plainText,
  );

  return {
    useBrowserFiles: Boolean(snapshot.hasBrowserFiles),
    localFilePaths,
    inlineDataImages,
    prismAnnotations,
    zoteroPayloads,
    zoteroHtmlAnnotations,
    zoteroUris,
    plainText,
    rawHtml: rawHtml || undefined,
    rawPlainText: rawPlainText || undefined,
    hasActionablePayload,
  };
}

function normalizeDedupText(raw?: string | null): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns true if an equivalent selection / annotation quote is already attached to the draft.
 */
export function isDuplicateSelection(
  existing: ReadonlyArray<{ key?: string; text?: string; pageNumber?: number | null }>,
  candidate: { key?: string; text?: string; pageNumber?: number | null },
): boolean {
  const candKey = candidate.key?.trim().toUpperCase();
  const candText = normalizeDedupText(candidate.text);
  const candPage = candidate.pageNumber ?? null;

  return existing.some((item) => {
    const itemKey = item.key?.trim().toUpperCase();
    if (candKey && itemKey && candKey === itemKey) {
      return true;
    }
    if (!candText) return false;
    return normalizeDedupText(item.text) === candText && (item.pageNumber ?? null) === candPage;
  });
}

/**
 * Deduplicates incoming image / area-crop attachments against already attached draft images
 * (by `pdfCropRef` coordinates or identical binary payload).
 */
export function deduplicateMediaAttachments<
  T extends {
    mimeType: string;
    dataBase64: string;
    byteSize: number;
    pdfCropRef?: {
      attachmentKey: string;
      pageIndex: number;
      rect: [number, number, number, number];
    };
  },
>(existing: ReadonlyArray<T>, incoming: ReadonlyArray<T>): T[] {
  const cropKey = (ref?: T["pdfCropRef"]) =>
    ref ? `${ref.attachmentKey}:${ref.pageIndex}:${ref.rect.map((n) => Math.round(n)).join(",")}` : null;

  const seenCrops = new Set<string>();
  const seenBlobs = new Set<string>();
  for (const item of existing) {
    const ck = cropKey(item.pdfCropRef);
    if (ck) seenCrops.add(ck);
    seenBlobs.add(`${item.mimeType}|${item.byteSize}|${item.dataBase64}`);
  }

  const added: T[] = [];
  for (const item of incoming) {
    const ck = cropKey(item.pdfCropRef);
    const bk = `${item.mimeType}|${item.byteSize}|${item.dataBase64}`;
    if ((ck && seenCrops.has(ck)) || seenBlobs.has(bk)) {
      continue;
    }
    if (ck) seenCrops.add(ck);
    seenBlobs.add(bk);
    added.push(item);
  }
  return added;
}

/**
 * Returns true when `DataTransfer.types` indicates an external OS file drag (e.g. from Finder /
 * Desktop / File Explorer) rather than an internal Zotero item/annotation drag.
 */
export function isExternalFileDragTypes(types?: Iterable<string> | null): boolean {
  if (!types) return false;
  let hasFiles = false;
  for (const raw of types) {
    const t = String(raw ?? "").toLowerCase();
    if (t.includes("zotero") || t === "application/x-prism-annotation") {
      return false;
    }
    if (t === "files" || t === "application/x-moz-file") {
      hasFiles = true;
    }
  }
  return hasFiles;
}

/**
 * Determines whether Zotero's automatic tab-switch to the Library/Collections tab (`zotero-pane`)
 * during an external OS file drag should be suppressed so the user can drop the file into
 * Prism's open Reader sidebar.
 */
export function shouldBlockLibraryTabSwitchDuringExternalFileDrag(params: {
  targetTabId: string;
  targetTabType?: string;
  currentTabType?: string;
  isPrismReaderOpen: boolean;
  isExternalFileDragActive: boolean;
  isHoveringTabBar: boolean;
}): boolean {
  const isTargetLibrary =
    params.targetTabId === "zotero-pane" || params.targetTabType === "library";
  return (
    isTargetLibrary &&
    params.currentTabType === "reader" &&
    params.isPrismReaderOpen &&
    params.isExternalFileDragActive &&
    !params.isHoveringTabBar
  );
}

/**
 * Deduplicates incoming external files (PDFs, Markdown, text, code) against already attached
 * draft files by file identity and content.
 */
export function deduplicateExternalFiles<
  T extends {
    kind: "pdf" | "text" | "binary";
    name: string;
    byteSize: number;
    dataBase64?: string;
    textContent?: string;
  },
>(existing: ReadonlyArray<T>, incoming: ReadonlyArray<T>): T[] {
  const sig = (f: T) =>
    `${f.kind}|${f.name.trim().toLowerCase()}|${f.byteSize}|${f.dataBase64 ?? f.textContent ?? ""}`;
  const seen = new Set(existing.map(sig));
  const added: T[] = [];
  for (const f of incoming) {
    const key = sig(f);
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(f);
  }
  return added;
}

