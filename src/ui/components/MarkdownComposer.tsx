import { Editor } from "@tiptap/core";
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  applyComposerCaretNavigation,
  isComposerNavigationKey,
} from "../../core/composerNavigation";
import {
  classifyDropSnapshot,
  classifyExternalFile,
  combineAnnotationTextAndComment,
  isLikelyTextBytes,
  resolveAllowedDropEffect,
  type DropDataSnapshot,
  type ParsedZoteroHtmlAnnotation,
} from "../../core/dropParser";
import {
  createPrismTipTapExtensions,
  hasTipTapDocContent,
  normalizeComposerMarkdown,
  performMarkdownNewline,
  preprocessMarkdownForTipTap,
  shouldParseClipboardAsMarkdown,
  tryExitCodeBlockOnClosingFence,
  tryLiveBlockTransformOnNewline,
} from "../../core/markdown/tiptapMarkdownKit";
import { extractAtMentionQuery, filterMentionCandidatesByTab } from "../../core/mentions";
import {
  extractSlashCommandQuery,
  filterSlashPickerCommands,
  scoreAndFilterSlashCommands,
} from "../../core/skills";
import type {
  AttachedExternalFile,
  CitationAnchor,
  MentionCandidate,
  SlashCommandCandidate,
} from "../../core/types";
import { createUuid, estimateTokens } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import { CloseIcon, XRayLensIcon } from "./Icons";
import { MathFormula } from "./MarkdownRenderer";
import { MentionPicker, type MentionFilterTab } from "./MentionPicker";
import { SlashPicker } from "./SlashPicker";

export interface DraftMediaAttachment {
  id: string;
  mimeType: string;
  dataBase64: string;
  dataUrl: string;
  name: string;
  byteSize: number;
  annotationKey?: string;
  pdfCropRef?: {
    attachmentKey: string;
    pageIndex: number;
    rect: [number, number, number, number];
  };
}

export interface ComposerFocusHandle {
  focus: () => void;
  /** Reads and normalizes the current TipTap document as Markdown on demand (zero cost while typing). */
  getMarkdown: () => string;
  /** Programmatically replaces the TipTap document content without per-keystroke controlled syncing. */
  setMarkdown: (next: string, options?: { focusEnd?: boolean }) => void;
  /** Fast check for whether the composer currently contains non-whitespace text or atomic content. */
  hasContent: () => boolean;
}

const MAX_IMAGE_DIM = 1600;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB raw guardrail (FR-2.4)
const MAX_EXTERNAL_PDF_BYTES = 25 * 1024 * 1024; // 25 MB external PDF guardrail
const MAX_EXTERNAL_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB external text/code file guardrail
const MAX_EXTERNAL_BINARY_BYTES = 15 * 1024 * 1024; // 15 MB external binary file guardrail

function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? "");
      resolve(raw.split(",")[1] ?? "");
    };
    reader.onerror = () => reject(new Error(`Failed to read file "${file.name}"`));
    reader.readAsDataURL(file);
  });
}

/** Tracks drop events already handled by an inner drop zone so outer handlers never double-attach. */
export const handledDropEvents = new WeakSet<Event>();

/** Tracks drags originating inside a TipTap editor so internal text reordering works normally. */
let activeInternalTipTapDrag = false;

export function isInternalTipTapDragActive(): boolean {
  return activeInternalTipTapDrag;
}

export interface DropZoteroPayload {
  rawData: string;
  mimeType?: string;
  html?: string;
  plainText?: string;
  zoteroHtmlAnnotations?: ParsedZoteroHtmlAnnotation[];
  fallbackInspectActiveDrag?: boolean;
}

export interface ProcessedExternalFilesResult {
  images: DraftMediaAttachment[];
  files: AttachedExternalFile[];
  skippedNames: string[];
  oversizedNames: string[];
}

/**
 * Compresses/normalizes pasted or dropped images cleanly using an offscreen canvas when oversized,
 * keeping multimodal payloads fast and WebDAV-friendly (FR-2.4 & FR-3.5).
 */
export async function processImageFileToAttachment(
  file: File,
): Promise<DraftMediaAttachment | null> {
  const classified = classifyExternalFile(file.name || "image.png", file.type);
  if (classified.category !== "image") {
    return null;
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });

  const mimeType = file.type || classified.resolvedMime || "image/png";
  const match = rawDataUrl.match(/^data:([^;]*);base64,(.+)$/);
  if (!match) return null;

  let finalMime = match[1] && match[1].startsWith("image/") ? match[1] : mimeType;
  let finalBase64 = match[2] ?? "";
  let finalDataUrl =
    match[1] && match[1].startsWith("image/")
      ? rawDataUrl
      : `data:${finalMime};base64,${finalBase64}`;

  if (file.size > 600_000 && finalMime !== "image/gif") {
    try {
      let compressedUrl: string | null = null;
      if (typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function") {
        const bitmap = await createImageBitmap(file);
        try {
          const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(bitmap.width || 1, bitmap.height || 1));
          const w = Math.max(1, Math.round(bitmap.width * scale));
          const h = Math.max(1, Math.round(bitmap.height * scale));
          const offscreen = new OffscreenCanvas(w, h);
          const ctx = offscreen.getContext("2d");
          if (ctx) {
            ctx.drawImage(bitmap, 0, 0, w, h);
            const blob = await offscreen.convertToBlob({ type: "image/jpeg", quality: 0.86 });
            compressedUrl = await new Promise<string>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(String(r.result ?? ""));
              r.onerror = () => reject(new Error("Failed encoding OffscreenCanvas blob"));
              r.readAsDataURL(blob);
            });
          }
        } finally {
          bitmap.close();
        }
      } else {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new window.Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error("Image decode failed"));
          el.src = rawDataUrl;
        });
        const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          compressedUrl = canvas.toDataURL("image/jpeg", 0.86);
        }
      }

      if (compressedUrl) {
        const cMatch = compressedUrl.match(/^data:([^;]+);base64,(.+)$/);
        if (cMatch && cMatch[2] && cMatch[2].length < finalBase64.length) {
          finalMime = cMatch[1]!;
          finalBase64 = cMatch[2]!;
          finalDataUrl = compressedUrl;
        }
      }
    } catch {
      // Keep original image if canvas compression is unavailable
    }
  }

  const approxBytes = Math.round((finalBase64.length * 3) / 4);
  if (approxBytes > MAX_IMAGE_BYTES) {
    return null;
  }

  return {
    id: `img-${createUuid().slice(0, 12)}`,
    mimeType: finalMime,
    dataBase64: finalBase64,
    dataUrl: finalDataUrl,
    name: file.name || "Pasted image",
    byteSize: approxBytes,
  };
}

/**
 * Processes dropped or picked external files from the PC into images, raw PDFs, or text/code
 * document attachments so every common research file type attaches cleanly.
 */
export async function processExternalFiles(
  files: FileList | File[],
): Promise<ProcessedExternalFilesResult> {
  const images: DraftMediaAttachment[] = [];
  const attachedFiles: AttachedExternalFile[] = [];
  const skippedNames: string[] = [];
  const oversizedNames: string[] = [];

  for (const file of Array.from(files)) {
    const name = file.name || "Untitled file";
    const { category, resolvedMime } = classifyExternalFile(name, file.type);

    if (category === "image") {
      try {
        const img = await processImageFileToAttachment(file);
        if (img) {
          images.push(img);
        } else {
          oversizedNames.push(name);
        }
      } catch {
        skippedNames.push(name);
      }
      continue;
    }

    if (category === "pdf") {
      if (file.size > MAX_EXTERNAL_PDF_BYTES) {
        oversizedNames.push(name);
        continue;
      }
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(new Error("Failed to read PDF file"));
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.split(",")[1] ?? "";
        if (!base64) {
          skippedNames.push(name);
          continue;
        }
        attachedFiles.push({
          id: `file-${createUuid().slice(0, 12)}`,
          name,
          mimeType: "application/pdf",
          kind: "pdf",
          byteSize: file.size || Math.round((base64.length * 3) / 4),
          estimatedTokens: Math.max(400, Math.min(48_000, Math.round((file.size || 2400) / 6))),
          dataBase64: base64,
        });
      } catch {
        skippedNames.push(name);
      }
      continue;
    }

    if (category === "text") {
      if (file.size > MAX_EXTERNAL_TEXT_BYTES) {
        oversizedNames.push(name);
        continue;
      }
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const textContent = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        attachedFiles.push({
          id: `file-${createUuid().slice(0, 12)}`,
          name,
          mimeType: resolvedMime,
          kind: "text",
          byteSize: bytes.byteLength || file.size || textContent.length,
          estimatedTokens: Math.max(20, estimateTokens(textContent)),
          dataBase64: encodeBytesToBase64(bytes),
          textContent,
        });
      } catch {
        skippedNames.push(name);
      }
      continue;
    }

    if (category === "binary") {
      if (file.size > MAX_EXTERNAL_BINARY_BYTES) {
        oversizedNames.push(name);
        continue;
      }
      try {
        const base64 = await readFileAsBase64(file);
        if (!base64) {
          skippedNames.push(name);
          continue;
        }
        attachedFiles.push({
          id: `file-${createUuid().slice(0, 12)}`,
          name,
          mimeType: resolvedMime,
          kind: "binary",
          byteSize: file.size || Math.round((base64.length * 3) / 4),
          estimatedTokens: 250,
          dataBase64: base64,
        });
      } catch {
        skippedNames.push(name);
      }
      continue;
    }

    // Fallback for unrecognized extensions: if <= 2 MB and bytes look like readable UTF-8 text,
    // attach cleanly as a text document (supports .dat, .fasta, .vcf, .out, .slurm, etc.).
    if (file.size <= MAX_EXTERNAL_TEXT_BYTES) {
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        if (isLikelyTextBytes(bytes)) {
          const textContent = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
          attachedFiles.push({
            id: `file-${createUuid().slice(0, 12)}`,
            name,
            mimeType: "text/plain",
            kind: "text",
            byteSize: bytes.byteLength || textContent.length,
            estimatedTokens: Math.max(20, estimateTokens(textContent)),
            dataBase64: encodeBytesToBase64(bytes),
            textContent,
          });
          continue;
        }
      } catch {
        // Fall through to skipped
      }
    }

    skippedNames.push(name);
  }

  return { images, files: attachedFiles, skippedNames, oversizedNames };
}

interface GeckoDataTransferCompat {
  mozItemCount?: number;
  mozTypesAt?: (index: number) => DOMStringList | string[];
  mozGetDataAt?: (format: string, index: number) => unknown;
}

/**
 * Extracts all browser `File` objects from `dt.files` and `dt.items` (deduplicated).
 */
export function extractBrowserFilesFromDataTransfer(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const out: File[] = [];
  const seen = new Set<string>();
  const addFile = (f: File | null | undefined) => {
    if (!f) return;
    const sig = `${f.name}|${f.size}|${f.lastModified}|${f.type}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      out.push(f);
    }
  };
  try {
    if (dt.files) {
      for (const f of Array.from(dt.files)) {
        addFile(f);
      }
    }
  } catch {
    // Ignore inaccessible FileList
  }
  try {
    if (dt.items) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === "file") {
          addFile(item.getAsFile());
        }
      }
    }
  } catch {
    // Ignore inaccessible DataTransferItemList
  }
  return out;
}

function coerceGeckoFlavorToString(val: unknown): string {
  if (typeof val === "string") return val;
  if (val && typeof val === "object") {
    const obj = val as { data?: unknown; toString?: () => string };
    if (typeof obj.data === "string") return obj.data;
  }
  return "";
}

/**
 * Reads all standard HTML5 `DataTransfer` flavors AND Gecko-privileged `mozTypesAt`/`mozGetDataAt`
 * flavors (including native `application/x-moz-file` `nsIFile` paths and multi-item Zotero drags).
 */
export function readDataTransferSnapshot(dt: DataTransfer): DropDataSnapshot {
  const typesSet = new Set<string>();
  const dataByType: Record<string, string> = {};
  const mozFilePaths: string[] = [];
  const seenPaths = new Set<string>();

  const appendData = (rawType: string, value: string) => {
    const key = rawType.toLowerCase();
    if (!value) return;
    const prev = dataByType[key];
    if (!prev) {
      dataByType[key] = value;
    } else if (prev !== value && !prev.includes(value)) {
      dataByType[key] = `${prev}\n${value}`;
    }
  };

  try {
    for (const t of Array.from(dt.types ?? [])) {
      typesSet.add(t);
      try {
        const val = dt.getData(t);
        if (val) appendData(t, val);
      } catch {
        // Ignore restricted/binary types
      }
    }
  } catch {
    // Ignore inaccessible dt.types
  }

  // Probe well-known Zotero/Gecko flavors explicitly even if hidden from `dt.types`
  for (const probe of [
    "application/x-prism-annotation",
    "zotero/annotation",
    "zotero/annotations",
    "application/x-zotero-annotations",
    "zotero/item",
    "zotero/items",
    "application/x-zotero-items",
    "application/zoteroitems",
    "zotero/collection",
    "text/html",
    "text/plain",
    "text/unicode",
    "text/uri-list",
    "text/x-moz-url",
    "text/x-moz-custom-clipdata",
  ]) {
    if (!dataByType[probe]) {
      try {
        const val = dt.getData(probe);
        if (val) {
          typesSet.add(probe);
          appendData(probe, val);
        }
      } catch {
        // Ignore
      }
    }
  }

  // Gecko chrome-privileged multi-item & nsIFile extraction (`mozItemCount`, `mozTypesAt`, `mozGetDataAt`)
  const mozDt = dt as unknown as GeckoDataTransferCompat;
  try {
    const count = typeof mozDt.mozItemCount === "number" ? mozDt.mozItemCount : 0;
    for (let i = 0; i < count; i += 1) {
      let itemTypes: string[] = [];
      try {
        itemTypes = Array.from(mozDt.mozTypesAt?.(i) ?? []);
      } catch {
        itemTypes = [];
      }
      for (const rawType of itemTypes) {
        typesSet.add(rawType);
        const lower = rawType.toLowerCase();
        try {
          const val = mozDt.mozGetDataAt?.(rawType, i);
          if (lower === "application/x-moz-file" && val && typeof val === "object") {
            const path = (val as { path?: unknown }).path;
            if (typeof path === "string" && path.trim() && !seenPaths.has(path.trim())) {
              seenPaths.add(path.trim());
              mozFilePaths.push(path.trim());
            }
          } else {
            const str = coerceGeckoFlavorToString(val);
            if (str) appendData(rawType, str);
          }
        } catch {
          // Ignore unreadable XPCOM flavor
        }
      }
    }
  } catch {
    // Non-Gecko browser (e.g. standalone preview / tests)
  }

  const browserFiles = extractBrowserFilesFromDataTransfer(dt);

  return {
    types: Array.from(typesSet),
    dataByType,
    mozFilePaths,
    hasBrowserFiles: browserFiles.length > 0,
  };
}

interface ActiveMathEdit {
  pos: number;
  display: "inline" | "block";
  latex: string;
  isNew: boolean;
}

interface TriggerPopupState {
  query: string;
  from: number;
  to: number;
}

export interface MarkdownComposerProps {
  /** Controlled Markdown value (optional; omit when driving via `focusHandleRef` for zero-rerender typing). */
  value?: string;
  /** Initial Markdown seed used on mount when uncontrolled (`value` omitted). */
  initialValue?: string;
  placeholder: string;
  images?: DraftMediaAttachment[];
  maxHeightPx?: number;
  resizable?: boolean;
  resizeDirection?: "top" | "bottom";
  /** Where the `@` / `/` popover opens relative to the composer (default `"top"`; `"auto"` flips below when near the top of the viewport). */
  pickerPlacement?: "top" | "bottom" | "auto";
  persistHeightKey?: string;
  autoFocus?: boolean;
  focusHandleRef?: { current: ComposerFocusHandle | null };
  mentionCandidates?: MentionCandidate[];
  mentionLoading?: boolean;
  onSearchMentions?: (query: string) => void;
  onSelectMention?: (candidate: MentionCandidate) => void;
  /** Optional controlled change callback (coalesced while typing and flushed before submit). */
  onChange?: (next: string) => void;
  /** Fires ONLY when the composer transitions between empty and non-empty (zero per-keystroke parent re-renders). */
  onHasContentChange?: (hasContent: boolean) => void;
  /** Lightweight notification on user document edits (zero serialization, e.g. reset prompt recall index). */
  onUserEdit?: () => void;
  onSubmit: (options?: { forceSendNow?: boolean }) => void;
  onEscape?: () => void;
  onRecallPrompt?: (direction: "prev" | "next") => boolean;
  onAddImages?: (items: DraftMediaAttachment[]) => void;
  onAddFiles?: (files: AttachedExternalFile[]) => void;
  onDropLocalFilePaths?: (paths: string[]) => void;
  onDropNotice?: (kind: "info" | "err", text: string) => void;
  onRemoveImage?: (id: string) => void;
  onXRayImage?: (img: DraftMediaAttachment) => void;
  onOpenImage?: (
    src: string,
    alt: string,
    meta?: { sourceElement?: HTMLElement | null },
  ) => void;
  onOpenUrl?: (url: string) => void;
  onCopy?: (text: string) => void;
  onJumpToCitation?: (citation: CitationAnchor) => void;
  slashCommands?: SlashCommandCandidate[];
  onSelectSlashCommand?: (cmd: SlashCommandCandidate) => void;
  onDropTextContext?: (payload: {
    text: string;
    pageNumber?: number;
    paperTitle?: string;
  }) => void;
  onDropZoteroData?: (payload: DropZoteroPayload) => void;
  /** Optional ref to allow an outer container (e.g. `.prism-composer-dock`) to route drops here */
  dropHandlerRef?: { current: ((dt: DataTransfer | null) => boolean) | null };
}

const MIN_COMPOSER_HEIGHT_PX = 36;
const MAX_COMPOSER_HEIGHT_PX = 520;

function readPersistedHeight(key?: string): number | null {
  if (!key) return null;
  try {
    const raw = window.localStorage?.getItem(key);
    if (!raw) return null;
    const parsed = Number(raw);
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_COMPOSER_HEIGHT_PX &&
      parsed <= MAX_COMPOSER_HEIGHT_PX
    ) {
      return Math.round(parsed);
    }
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function writePersistedHeight(key: string | undefined, heightPx: number | null): void {
  if (!key) return;
  try {
    if (heightPx === null) {
      window.localStorage?.removeItem(key);
    } else {
      window.localStorage?.setItem(key, String(Math.round(heightPx)));
    }
  } catch {
    // Ignore storage unavailability
  }
}

function normalizeEditorMarkdown(raw: string): string {
  return normalizeComposerMarkdown(raw);
}

/**
 * Off-the-shelf TipTap v3 (ProseMirror) + KaTeX real-time WYSIWYG Markdown input composer
 * with full Markdown input rules (headings, bold, italic, strikethrough, inline/fenced code,
 * lists, task checkboxes, tables, blockquotes, links, images, and inline/block LaTeX math),
 * `@` object mentions, `/` skill commands, and rich drag-and-drop.
 */
const EMPTY_SLASH_CANDIDATES: SlashCommandCandidate[] = [];

export function MarkdownComposer({
  value,
  initialValue,
  placeholder,
  images = [],
  maxHeightPx = 180,
  resizable = false,
  resizeDirection = "top",
  pickerPlacement = "top",
  persistHeightKey,
  autoFocus = false,
  focusHandleRef,
  mentionCandidates = [],
  mentionLoading = false,
  onSearchMentions,
  onSelectMention,
  onChange,
  onHasContentChange,
  onUserEdit,
  onSubmit,
  onEscape,
  onRecallPrompt,
  onAddImages,
  onAddFiles,
  onDropLocalFilePaths,
  onDropNotice,
  onRemoveImage,
  onXRayImage,
  onOpenImage,
  onOpenUrl,
  slashCommands = EMPTY_SLASH_CANDIDATES,
  onSelectSlashCommand,
  onDropTextContext,
  onDropZoteroData,
  dropHandlerRef,
}: MarkdownComposerProps): JSX.Element {
  const { t } = useI18n();
  const composerRootRef = useRef<HTMLDivElement>(null);
  const editorHostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const mathInputRef = useRef<HTMLInputElement>(null);

  const initialSeedValue = value ?? initialValue ?? "";
  const lastSyncedMdRef = useRef<string>(initialSeedValue);
  const lastHasContentRef = useRef<boolean>(initialSeedValue.trim().length > 0);
  const prevPlaceholderRef = useRef<string>(placeholder);
  const pendingOnChangeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTriggerSnapshotRef = useRef<{ doc: unknown; from: number; to: number } | null>(null);
  const mentionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragDepthRef = useRef<number>(0);

  const [isDragOver, setIsDragOver] = useState(false);
  const [activeMathEdit, setActiveMathEdit] = useState<ActiveMathEdit | null>(null);
  const [mentionState, setMentionState] = useState<TriggerPopupState | null>(null);
  const [mentionFilter, setMentionFilter] = useState<MentionFilterTab>("all");
  const [mentionIndex, setMentionIndex] = useState<number>(0);
  const [slashState, setSlashState] = useState<TriggerPopupState | null>(null);
  const [slashIndex, setSlashIndex] = useState<number>(0);
  const [resolvedPickerPlacement, setResolvedPickerPlacement] = useState<"top" | "bottom">(
    pickerPlacement === "bottom" ? "bottom" : "top",
  );
  const [customHeightPx, setCustomHeightPx] = useState<number | null>(() =>
    readPersistedHeight(persistHeightKey),
  );
  const [isResizing, setIsResizing] = useState(false);

  useEffect(() => {
    if (!mentionState && !slashState) return;
    if (pickerPlacement === "top" || pickerPlacement === "bottom") {
      setResolvedPickerPlacement(pickerPlacement);
      return;
    }
    const rect = composerRootRef.current?.getBoundingClientRect();
    if (!rect) {
      setResolvedPickerPlacement("bottom");
      return;
    }
    const spaceAbove = rect.top;
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom);
    setResolvedPickerPlacement(spaceAbove < 280 && spaceBelow >= spaceAbove ? "bottom" : "top");
  }, [mentionState, slashState, pickerPlacement]);

  const visibleMentionCandidates = useMemo(
    () => (mentionState ? filterMentionCandidatesByTab(mentionCandidates, mentionFilter) : []),
    [mentionState, mentionCandidates, mentionFilter],
  );

  const pickerSlashCommands = useMemo(
    () => filterSlashPickerCommands(slashCommands),
    [slashCommands],
  );

  const visibleSlashCandidates = useMemo(() => {
    if (!slashState) return EMPTY_SLASH_CANDIDATES;
    return scoreAndFilterSlashCommands(pickerSlashCommands, slashState.query, 64);
  }, [pickerSlashCommands, slashState]);

  // Keep latest callbacks/state accessible inside stable ProseMirror and native DOM event handlers
  const latestRef = useRef({
    placeholder,
    onChange,
    onHasContentChange,
    onUserEdit,
    onSubmit,
    onEscape,
    onRecallPrompt,
    onAddImages,
    onAddFiles,
    onDropLocalFilePaths,
    onDropNotice,
    onOpenImage,
    onOpenUrl,
    onSearchMentions,
    onSelectMention,
    onSelectSlashCommand,
    onDropTextContext,
    onDropZoteroData,
    mentionState,
    slashState,
    activeMathEdit,
    visibleMentionCandidates,
    visibleSlashCandidates,
    mentionIndex,
    slashIndex,
    pickerSlashCommands,
    initialSeedValue,
  });
  latestRef.current = {
    placeholder,
    onChange,
    onHasContentChange,
    onUserEdit,
    onSubmit,
    onEscape,
    onRecallPrompt,
    onAddImages,
    onAddFiles,
    onDropLocalFilePaths,
    onDropNotice,
    onOpenImage,
    onOpenUrl,
    onSearchMentions,
    onSelectMention,
    onSelectSlashCommand,
    onDropTextContext,
    onDropZoteroData,
    mentionState,
    slashState,
    activeMathEdit,
    visibleMentionCandidates,
    visibleSlashCandidates,
    mentionIndex,
    slashIndex,
    pickerSlashCommands,
    initialSeedValue,
  };

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionState?.query, mentionFilter, mentionCandidates.length]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashState?.query, pickerSlashCommands.length]);

  useEffect(() => {
    return () => {
      if (mentionTimerRef.current !== null) {
        clearTimeout(mentionTimerRef.current);
      }
      if (pendingOnChangeTimerRef.current !== null) {
        clearTimeout(pendingOnChangeTimerRef.current);
      }
    };
  }, []);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const {
      onAddImages: addImg,
      onAddFiles: addExtFiles,
      onDropNotice: notify,
    } = latestRef.current;
    if (!addImg && !addExtFiles) return;

    const result = await processExternalFiles(files);
    if (result.images.length > 0 && addImg) {
      addImg(result.images);
    }
    if (result.files.length > 0 && addExtFiles) {
      addExtFiles(result.files);
    }
    if (result.oversizedNames.length > 0 && notify) {
      notify(
        "err",
        `Skipped oversized file${result.oversizedNames.length === 1 ? "" : "s"}: ${result.oversizedNames.join(", ")}`,
      );
    } else if (result.skippedNames.length > 0 && result.images.length === 0 && result.files.length === 0 && notify) {
      notify(
        "err",
        `Unsupported file format (${result.skippedNames.join(", ")}). Drop images, PDFs, or text/code documents.`,
      );
    }
  }, []);

  /**
   * Unified rich drop handler for TipTap, outer composer, and sidebar dock:
   * handles external PC files (images, PDFs, text/code documents via `dt.files`, `dt.items`,
   * `application/x-moz-file`, or `file://` URIs), Prism annotation/figure crops, Zotero Reader
   * annotations (`data-annotation` HTML, `zotero/annotation`, `zotero/annotations`,
   * `application/x-zotero-annotations`, highlights, area crops, added text, sticky notes),
   * Zotero library items/collections (`zotero/item`, `zotero://`), inline data images, and
   * selected PDF text.
   */
  const handleDroppedDataTransfer = useCallback(
    (dt: DataTransfer | null): boolean => {
      if (!dt) return false;
      const {
        onAddImages: addImg,
        onAddFiles: addExtFiles,
        onDropLocalFilePaths: dropPaths,
        onDropTextContext: dropText,
        onDropZoteroData: dropZotero,
      } = latestRef.current;

      const browserFiles = extractBrowserFilesFromDataTransfer(dt);
      if (browserFiles.length > 0 && (addImg || addExtFiles)) {
        void handleFiles(browserFiles);
        return true;
      }

      const snapshot = readDataTransferSnapshot(dt);
      const classified = classifyDropSnapshot(snapshot);

      // 1. Native Gecko local file paths (`application/x-moz-file` or `file://` URI list/HTML image)
      if (classified.localFilePaths.length > 0 && dropPaths && classified.zoteroHtmlAnnotations.length === 0) {
        dropPaths(classified.localFilePaths);
        return true;
      }

      // 2. Prism internal annotation / framed-crop drag payload (`application/x-prism-annotation`)
      if (classified.prismAnnotations.length > 0) {
        let handledAny = false;
        for (const parsed of classified.prismAnnotations) {
          if (parsed.kind === "image_crop") {
            if (parsed.dataBase64 && parsed.mimeType && addImg) {
              const approxBytes = Math.round((parsed.dataBase64.length * 3) / 4);
              if (approxBytes <= MAX_IMAGE_BYTES) {
                addImg([
                  {
                    id: `img-${createUuid().slice(0, 12)}`,
                    mimeType: parsed.mimeType,
                    dataBase64: parsed.dataBase64,
                    dataUrl: `data:${parsed.mimeType};base64,${parsed.dataBase64}`,
                    name: parsed.caption || parsed.name || "Framed figure",
                    byteSize: approxBytes,
                    pdfCropRef: parsed.pdfCropRef,
                  },
                ]);
                handledAny = true;
                continue;
              }
            }
            if (dropZotero) {
              dropZotero({
                rawData: JSON.stringify(parsed),
                mimeType: "application/x-prism-annotation",
              });
              handledAny = true;
              continue;
            }
          }
          const combined = combineAnnotationTextAndComment(parsed.text, parsed.comment);
          if (combined && dropText) {
            dropText({
              text: combined,
              pageNumber: parsed.pageNumber,
              paperTitle: parsed.paperTitle,
            });
            handledAny = true;
          } else if ((parsed.annotationKey || parsed.itemKey) && dropZotero) {
            dropZotero({
              rawData: JSON.stringify(parsed),
              mimeType: "application/x-prism-annotation",
            });
            handledAny = true;
          }
        }
        if (handledAny) return true;
      }

      // 3. Zotero Reader annotations (`data-annotation` HTML, `zotero/annotation`, `zotero/annotations`,
      //    `application/x-zotero-annotations`, `zotero/item`, `zotero://` deep-links)
      const hasZoteroUri =
        classified.zoteroUris.annotationKeys.length > 0 ||
        classified.zoteroUris.itemKeys.length > 0 ||
        classified.zoteroUris.collectionKeys.length > 0;
      if (
        dropZotero &&
        (classified.zoteroPayloads.length > 0 ||
          classified.zoteroHtmlAnnotations.length > 0 ||
          hasZoteroUri)
      ) {
        const primary = classified.zoteroPayloads[0];
        dropZotero({
          rawData:
            primary?.rawData ||
            classified.rawHtml ||
            classified.rawPlainText ||
            "",
          mimeType:
            primary?.mimeType ||
            (classified.zoteroHtmlAnnotations.length > 0 ? "text/html" : "text/uri-list"),
          html: classified.rawHtml,
          plainText: classified.rawPlainText,
          zoteroHtmlAnnotations:
            classified.zoteroHtmlAnnotations.length > 0
              ? classified.zoteroHtmlAnnotations
              : undefined,
        });
        return true;
      }

      // 4. Inline `<img src="data:image/...;base64,...">` in HTML
      if (classified.inlineDataImages.length > 0 && addImg) {
        const attachments: DraftMediaAttachment[] = [];
        for (const img of classified.inlineDataImages) {
          const approxBytes = Math.round((img.dataBase64.length * 3) / 4);
          if (approxBytes <= MAX_IMAGE_BYTES) {
            attachments.push({
              id: `img-${createUuid().slice(0, 12)}`,
              mimeType: img.mimeType,
              dataBase64: img.dataBase64,
              dataUrl: img.dataUrl,
              name: img.name,
              byteSize: approxBytes,
            });
          }
        }
        if (attachments.length > 0) {
          addImg(attachments);
          return true;
        }
      }

      // 5. Plain selected text dragged from PDF reader, Zotero notes, or browser -> attach as context quote
      if (classified.plainText && dropText) {
        dropText({
          text: classified.plainText.text,
          pageNumber: classified.plainText.pageNumber,
        });
        return true;
      }

      // 6. Cross-principal Gecko fallback: if a drag originated from Zotero Reader and Gecko
      //    stripped flavors across `resource://` -> `chrome://`, let the host inspect the active reader.
      if (!classified.hasActionablePayload && dropZotero) {
        dropZotero({
          rawData: "",
          mimeType: snapshot.types.join(","),
          html: classified.rawHtml,
          plainText: classified.rawPlainText,
          fallbackInspectActiveDrag: true,
        });
        return true;
      }

      return false;
    },
    [handleFiles],
  );

  useEffect(() => {
    if (dropHandlerRef) {
      dropHandlerRef.current = handleDroppedDataTransfer;
    }
    return () => {
      if (dropHandlerRef) {
        dropHandlerRef.current = null;
      }
    };
  }, [dropHandlerRef, handleDroppedDataTransfer]);

  const scheduleMentionSearch = useCallback((query: string) => {
    const searchCb = latestRef.current.onSearchMentions;
    if (!searchCb) return;
    if (mentionTimerRef.current !== null) {
      clearTimeout(mentionTimerRef.current);
    }
    mentionTimerRef.current = setTimeout(() => {
      mentionTimerRef.current = null;
      searchCb(query);
    }, 90);
  }, []);

  const updateTriggersFromTipTap = useCallback(
    (editor: Editor) => {
      const { doc, selection } = editor.state;
      const prevSnap = lastTriggerSnapshotRef.current;
      if (
        prevSnap &&
        prevSnap.doc === doc &&
        prevSnap.from === selection.from &&
        prevSnap.to === selection.to
      ) {
        return;
      }
      lastTriggerSnapshotRef.current = { doc, from: selection.from, to: selection.to };

      const clearMention = () => setMentionState((prev) => (prev === null ? prev : null));
      const clearSlash = () => setSlashState((prev) => (prev === null ? prev : null));

      if (!selection.empty) {
        clearMention();
        clearSlash();
        return;
      }
      const $from = selection.$from;
      // Don't trigger `@` or `/` inside code blocks
      if ($from.parent.type.name === "codeBlock") {
        clearMention();
        clearSlash();
        return;
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc");

      // Fast path: 99% of plain typing contains neither `@` nor `/`
      const hasAt = textBefore.includes("@");
      const hasSlash = textBefore.includes("/");
      if (!hasAt && !hasSlash) {
        clearMention();
        clearSlash();
        return;
      }

      const blockStart = $from.start();

      if (hasAt && latestRef.current.onSearchMentions) {
        const mention = extractAtMentionQuery(textBefore);
        if (mention) {
          const matchLen = mention.endOffset - mention.startOffset;
          const nextState: TriggerPopupState = {
            query: mention.query,
            from: Math.max(blockStart, selection.from - matchLen),
            to: selection.from,
          };
          clearSlash();
          const prevMention = latestRef.current.mentionState;
          if (
            !prevMention ||
            prevMention.query !== nextState.query ||
            prevMention.from !== nextState.from ||
            prevMention.to !== nextState.to
          ) {
            setMentionState(nextState);
          }
          if (!prevMention || prevMention.query !== nextState.query) {
            scheduleMentionSearch(mention.query);
          }
          return;
        }
      }
      clearMention();

      if (
        hasSlash &&
        latestRef.current.pickerSlashCommands.length > 0 &&
        latestRef.current.onSelectSlashCommand
      ) {
        const slash = extractSlashCommandQuery(textBefore);
        if (slash) {
          const matchLen = slash.endOffset - slash.startOffset;
          const nextState: TriggerPopupState = {
            query: slash.query,
            from: Math.max(blockStart, selection.from - matchLen),
            to: selection.from,
          };
          setSlashState((prev) =>
            prev &&
            prev.query === nextState.query &&
            prev.from === nextState.from &&
            prev.to === nextState.to
              ? prev
              : nextState,
          );
          return;
        }
      }
      clearSlash();
    },
    [scheduleMentionSearch],
  );

  const commitMentionSelection = useCallback((candidate: MentionCandidate) => {
    const cur = latestRef.current.mentionState;
    setMentionState(null);
    setMentionFilter("all");
    latestRef.current.onSelectMention?.(candidate);

    if (!cur) return;
    const editor = editorRef.current;
    if (editor) {
      editor.chain().focus().deleteRange({ from: cur.from, to: cur.to }).run();
    }
  }, []);

  const commitSlashSelection = useCallback((cmd: SlashCommandCandidate) => {
    const cur = latestRef.current.slashState;
    setSlashState(null);
    latestRef.current.onSelectSlashCommand?.(cmd);

    if (!cur) return;
    const editor = editorRef.current;
    if (editor) {
      editor.chain().focus().deleteRange({ from: cur.from, to: cur.to }).run();
    }
  }, []);

  const insertInlineMathAtCaret = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, " ").trim();
    const initialLatex = selectedText || "E = mc^2";
    editor
      .chain()
      .focus()
      .deleteRange({ from, to })
      .insertInlineMath({ latex: initialLatex })
      .run();
    // Open the live KaTeX editor popover targeting the inserted math node
    setActiveMathEdit({
      pos: from,
      display: "inline",
      latex: selectedText,
      isNew: !selectedText,
    });
  }, []);

  const commitMathEdit = useCallback((removeIfEmpty = true) => {
    const cur = latestRef.current.activeMathEdit;
    const editor = editorRef.current;
    setActiveMathEdit(null);
    if (!cur || !editor) return;
    const trimmed = cur.latex.trim();
    if (!trimmed && removeIfEmpty) {
      if (cur.display === "block") {
        editor.chain().focus().deleteBlockMath({ pos: cur.pos }).run();
      } else {
        editor.chain().focus().deleteInlineMath({ pos: cur.pos }).run();
      }
      return;
    }
    if (cur.display === "block") {
      editor.chain().focus().updateBlockMath({ pos: cur.pos, latex: trimmed || "\\;" }).run();
    } else {
      editor.chain().focus().updateInlineMath({ pos: cur.pos, latex: trimmed || "\\;" }).run();
    }
  }, []);

  const cancelMathEdit = useCallback(() => {
    const cur = latestRef.current.activeMathEdit;
    const editor = editorRef.current;
    setActiveMathEdit(null);
    if (cur?.isNew && !cur.latex.trim() && editor) {
      if (cur.display === "block") {
        editor.chain().focus().deleteBlockMath({ pos: cur.pos }).run();
      } else {
        editor.chain().focus().deleteInlineMath({ pos: cur.pos }).run();
      }
    } else {
      editor?.commands.focus();
    }
  }, []);

  const removeMathNode = useCallback(() => {
    const cur = latestRef.current.activeMathEdit;
    const editor = editorRef.current;
    setActiveMathEdit(null);
    if (!cur || !editor) return;
    if (cur.display === "block") {
      editor.chain().focus().deleteBlockMath({ pos: cur.pos }).run();
    } else {
      editor.chain().focus().deleteInlineMath({ pos: cur.pos }).run();
    }
  }, []);

  // Mount & manage the off-the-shelf TipTap v3 (ProseMirror) editor
  useEffect(() => {
    const hostEl = editorHostRef.current;
    if (!hostEl) return;

    const editor = new Editor({
      element: hostEl,
      extensions: createPrismTipTapExtensions({
        placeholderGetter: () => latestRef.current.placeholder,
        onClickInlineMath: (latex, pos) => {
          setActiveMathEdit({
            pos,
            display: "inline",
            latex,
            isNew: false,
          });
        },
        onClickBlockMath: (latex, pos) => {
          setActiveMathEdit({
            pos,
            display: "block",
            latex,
            isNew: false,
          });
        },
      }),
      content: preprocessMarkdownForTipTap(latestRef.current.initialSeedValue || ""),
      contentType: "markdown",
      editorProps: {
        attributes: {
          class: "prism-tiptap-prosemirror",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": latestRef.current.placeholder,
          spellcheck: "true",
        },
        handleKeyDown: (_view, event) => {
          const cur = latestRef.current;

          // 1. Keyboard navigation in `@` mention autocomplete
          if (cur.mentionState) {
            if (event.key === "Escape") {
              event.preventDefault();
              setMentionState(null);
              return true;
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (cur.visibleMentionCandidates.length > 0) {
                setMentionIndex((i) => (i + 1) % cur.visibleMentionCandidates.length);
              }
              return true;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              if (cur.visibleMentionCandidates.length > 0) {
                setMentionIndex(
                  (i) =>
                    (i - 1 + cur.visibleMentionCandidates.length) %
                    cur.visibleMentionCandidates.length,
                );
              }
              return true;
            }
            if (
              (event.key === "Enter" || event.key === "Tab") &&
              cur.visibleMentionCandidates.length > 0
            ) {
              event.preventDefault();
              const chosen =
                cur.visibleMentionCandidates[cur.mentionIndex] ?? cur.visibleMentionCandidates[0];
              if (chosen) commitMentionSelection(chosen);
              return true;
            }
          }

          // 2. Keyboard navigation in `/` slash command autocomplete
          if (cur.slashState) {
            if (event.key === "Escape") {
              event.preventDefault();
              setSlashState(null);
              return true;
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (cur.visibleSlashCandidates.length > 0) {
                setSlashIndex((i) => (i + 1) % cur.visibleSlashCandidates.length);
              }
              return true;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              if (cur.visibleSlashCandidates.length > 0) {
                setSlashIndex(
                  (i) =>
                    (i - 1 + cur.visibleSlashCandidates.length) % cur.visibleSlashCandidates.length,
                );
              }
              return true;
            }
            if (
              (event.key === "Enter" || event.key === "Tab") &&
              cur.visibleSlashCandidates.length > 0
            ) {
              event.preventDefault();
              const chosen =
                cur.visibleSlashCandidates[cur.slashIndex] ?? cur.visibleSlashCandidates[0];
              if (chosen) commitSlashSelection(chosen);
              return true;
            }
          }

          const mod = event.metaKey || event.ctrlKey;
          if (event.key === "Escape") {
            if (cur.activeMathEdit) {
              event.preventDefault();
              cancelMathEdit();
              return true;
            }
            if (cur.onEscape) {
              event.preventDefault();
              cur.onEscape();
              return true;
            }
          }

          if (mod && !event.altKey) {
            const lower = event.key.toLowerCase();
            if (lower === "enter") {
              event.preventDefault();
              if (pendingOnChangeTimerRef.current !== null) {
                clearTimeout(pendingOnChangeTimerRef.current);
                pendingOnChangeTimerRef.current = null;
              }
              if (cur.onChange) {
                const md = normalizeEditorMarkdown(editor.getMarkdown());
                lastSyncedMdRef.current = md;
                cur.onChange(md);
              }
              cur.onSubmit({ forceSendNow: event.shiftKey });
              return true;
            }
            if (lower === "m" && event.shiftKey) {
              event.preventDefault();
              insertInlineMathAtCaret();
              return true;
            }
          }

          if (event.isComposing) {
            return false;
          }

          // Prompt recall (FR-13.4): ArrowUp when composer is empty (or cycling recalled history)
          if (
            !mod &&
            !event.altKey &&
            !event.shiftKey &&
            (event.key === "ArrowUp" || event.key === "ArrowDown") &&
            cur.onRecallPrompt &&
            !cur.activeMathEdit
          ) {
            const sel = editor.state.selection;
            const atStart = sel.empty && sel.from <= 2;
            const atEnd = sel.empty && sel.to >= editor.state.doc.content.size - 2;
            if (event.key === "ArrowUp" && (atStart || !hasTipTapDocContent(editor.state.doc))) {
              if (cur.onRecallPrompt("prev")) {
                event.preventDefault();
                event.stopPropagation();
                return true;
              }
            } else if (event.key === "ArrowDown" && atEnd) {
              if (cur.onRecallPrompt("next")) {
                event.preventDefault();
                event.stopPropagation();
                return true;
              }
            }
          }

          // Navigate between cells with Tab / Shift+Tab when cursor is inside a GFM table
          if (event.key === "Tab" && editor.isActive("table")) {
            event.preventDefault();
            if (event.shiftKey) {
              editor.commands.goToPreviousCell();
            } else {
              editor.commands.goToNextCell();
            }
            return true;
          }

          // Alt+Enter inserts an explicit inline soft line break (`<br>`) inside the same block
          if (event.key === "Enter" && event.altKey && !mod && !event.shiftKey) {
            event.preventDefault();
            editor.commands.setHardBreak();
            return true;
          }

          // Shift+Enter acts as standard Markdown Enter (block split, exits headings into normal
          // paragraph text, splits/exits lists & blockquotes, transforms live fences/tables/math)
          if (event.key === "Enter" && event.shiftKey) {
            event.preventDefault();
            performMarkdownNewline(editor);
            return true;
          }

          // Enter submits chat (unless inside code block, live block transform trigger, or bare `$$` math trigger)
          if (event.key === "Enter" && !event.shiftKey) {
            const { selection } = editor.state;
            const $from = selection.$from;
            if ($from.parent.type.name === "codeBlock") {
              if (tryExitCodeBlockOnClosingFence(editor)) {
                event.preventDefault();
                return true;
              }
              return false;
            }
            if (tryLiveBlockTransformOnNewline(editor)) {
              event.preventDefault();
              return true;
            }
            // Bare `$$` + Enter replaces the paragraph with a live KaTeX BlockMath node & opens popover
            const currentLineText = $from.parent.textContent.trim();
            if (currentLineText === "$$") {
              event.preventDefault();
              const paraFrom = $from.depth > 0 ? $from.before() : $from.start();
              const paraTo = $from.depth > 0 ? $from.after() : $from.end();
              editor
                .chain()
                .focus()
                .deleteRange({ from: paraFrom, to: paraTo })
                .insertBlockMath({ latex: "\\;" })
                .run();
              // Resolve exact inserted blockMath node position from updated ProseMirror doc
              let resolvedPos = paraFrom;
              editor.state.doc.descendants((node, pos) => {
                if (node.type.name === "blockMath" && pos >= Math.max(0, paraFrom - 2)) {
                  resolvedPos = pos;
                  return false;
                }
                return true;
              });
              setActiveMathEdit({
                pos: resolvedPos,
                display: "block",
                latex: "",
                isNew: true,
              });
              return true;
            }
            event.preventDefault();
            if (pendingOnChangeTimerRef.current !== null) {
              clearTimeout(pendingOnChangeTimerRef.current);
              pendingOnChangeTimerRef.current = null;
            }
            if (cur.onChange) {
              const md = normalizeEditorMarkdown(editor.getMarkdown());
              lastSyncedMdRef.current = md;
              cur.onChange(md);
            }
            cur.onSubmit();
            return true;
          }

          return false;
        },
        handlePaste: (_view, event) => {
          const dt = event.clipboardData;
          if (!dt) return false;
          const pastedFiles = extractBrowserFilesFromDataTransfer(dt);
          if (pastedFiles.length > 0 && (latestRef.current.onAddImages || latestRef.current.onAddFiles)) {
            event.preventDefault();
            void handleFiles(pastedFiles);
            return true;
          }

          // Parse pasted Markdown / LaTeX into live WYSIWYG nodes — including syntax-colored HTML
          // clipboards from VS Code, Cursor, terminals, and code viewers!
          const html = dt.getData("text/html");
          const plain = dt.getData("text/plain");
          if (plain && shouldParseClipboardAsMarkdown(plain, html)) {
            event.preventDefault();
            editor.commands.insertContent(preprocessMarkdownForTipTap(plain), {
              contentType: "markdown",
            });
            return true;
          }
          return false;
        },
        handleDOMEvents: {
          dragstart: () => {
            activeInternalTipTapDrag = true;
            return false;
          },
          dragend: () => {
            activeInternalTipTapDrag = false;
            return false;
          },
          dragenter: (_view, event) => {
            if (activeInternalTipTapDrag) return false;
            event.preventDefault();
            if (event.dataTransfer) {
              event.dataTransfer.dropEffect = resolveAllowedDropEffect(
                event.dataTransfer.effectAllowed,
              );
            }
            return true;
          },
          dragover: (_view, event) => {
            if (activeInternalTipTapDrag) return false;
            event.preventDefault();
            if (event.dataTransfer) {
              event.dataTransfer.dropEffect = resolveAllowedDropEffect(
                event.dataTransfer.effectAllowed,
              );
            }
            return true;
          },
          drop: (_view, event) => {
            if (activeInternalTipTapDrag) {
              activeInternalTipTapDrag = false;
              return false;
            }
            if (handledDropEvents.has(event)) {
              event.preventDefault();
              event.stopPropagation();
              return true;
            }
            handledDropEvents.add(event);
            dragDepthRef.current = 0;
            setIsDragOver(false);
            event.preventDefault();
            event.stopPropagation();
            handleDroppedDataTransfer(event.dataTransfer);
            return true;
          },
        },
        handleDrop: (_view, event) => {
          if (activeInternalTipTapDrag) {
            activeInternalTipTapDrag = false;
            return false;
          }
          if (handledDropEvents.has(event)) {
            event.preventDefault();
            event.stopPropagation();
            return true;
          }
          handledDropEvents.add(event);
          dragDepthRef.current = 0;
          setIsDragOver(false);
          if (handleDroppedDataTransfer(event.dataTransfer)) {
            event.preventDefault();
            event.stopPropagation();
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) => {
        latestRef.current.onUserEdit?.();
        const nextHasContent = hasTipTapDocContent(ed.state.doc);
        if (nextHasContent !== lastHasContentRef.current) {
          lastHasContentRef.current = nextHasContent;
          latestRef.current.onHasContentChange?.(nextHasContent);
        }
        if (latestRef.current.onChange) {
          if (pendingOnChangeTimerRef.current !== null) {
            clearTimeout(pendingOnChangeTimerRef.current);
          }
          pendingOnChangeTimerRef.current = setTimeout(() => {
            pendingOnChangeTimerRef.current = null;
            const liveEd = editorRef.current;
            if (!liveEd) return;
            const md = normalizeEditorMarkdown(liveEd.getMarkdown());
            lastSyncedMdRef.current = md;
            latestRef.current.onChange?.(md);
          }, 120);
        }
        updateTriggersFromTipTap(ed);
      },
      onSelectionUpdate: ({ editor: ed }) => {
        updateTriggersFromTipTap(ed);
      },
    });

    editorRef.current = editor;
    lastSyncedMdRef.current = latestRef.current.initialSeedValue || "";
    const initialHasContent = hasTipTapDocContent(editor.state.doc);
    lastHasContentRef.current = initialHasContent;
    latestRef.current.onHasContentChange?.(initialHasContent);

    // Gecko / Zotero chrome:// caret navigation guard:
    // Runs in bubble phase on `hostEl` AFTER ProseMirror's own `handlers.keydown` (which handles
    // `@` mentions, `/` slash commands, prompt recall, tables, code blocks, gapcursor, and
    // atomic NodeSelections). Whenever ProseMirror leaves an arrow / Home / End / PageUp / PageDown
    // event unprevented for native text cursor motion, move the DOM selection programmatically,
    // clamp it strictly inside `editor.view.dom`, keep focus locked, and call `preventDefault()`
    // so Zotero's chrome/XUL system-group default handler never steals focus.
    const onHostBubbleKeyDown = (event: KeyboardEvent) => {
      if (!isComposerNavigationKey(event.key)) {
        return;
      }
      if (event.defaultPrevented) {
        event.stopPropagation();
        return;
      }
      applyComposerCaretNavigation({
        editorRoot: editor.view.dom,
        scrollContainer: hostEl,
        event,
      });
    };
    const onHostBubbleKeyPress = (event: KeyboardEvent) => {
      if (isComposerNavigationKey(event.key)) {
        event.preventDefault();
      }
      event.stopPropagation();
    };
    hostEl.addEventListener("keydown", onHostBubbleKeyDown, false);
    hostEl.addEventListener("keypress", onHostBubbleKeyPress, false);

    return () => {
      hostEl.removeEventListener("keydown", onHostBubbleKeyDown, false);
      hostEl.removeEventListener("keypress", onHostBubbleKeyPress, false);
      editor.destroy();
      if (editorRef.current === editor) {
        editorRef.current = null;
      }
    };
  }, [
    cancelMathEdit,
    commitMentionSelection,
    commitSlashSelection,
    handleDroppedDataTransfer,
    handleFiles,
    insertInlineMathAtCaret,
    updateTriggersFromTipTap,
  ]);

  // Refresh dynamic placeholder & aria-label without tearing down TipTap undo history
  useEffect(() => {
    if (prevPlaceholderRef.current === placeholder) return;
    prevPlaceholderRef.current = placeholder;
    const editor = editorRef.current;
    if (!editor) return;
    editor.view.dom.setAttribute("aria-label", placeholder);
    // Trigger lightweight decoration refresh for TipTap's Placeholder plugin
    editor.view.dispatch(editor.state.tr.setMeta("prismPlaceholderUpdate", placeholder));
  }, [placeholder]);

  const applyExternalMarkdown = useCallback(
    (next: string, options?: { focusEnd?: boolean }) => {
      if (pendingOnChangeTimerRef.current !== null) {
        clearTimeout(pendingOnChangeTimerRef.current);
        pendingOnChangeTimerRef.current = null;
      }
      lastSyncedMdRef.current = next;
      const editor = editorRef.current;
      if (!editor) {
        const nextHasContent = next.trim().length > 0;
        if (nextHasContent !== lastHasContentRef.current) {
          lastHasContentRef.current = nextHasContent;
          latestRef.current.onHasContentChange?.(nextHasContent);
        }
        return;
      }
      const wasFocused = editor.isFocused;
      editor.commands.setContent(preprocessMarkdownForTipTap(next || ""), {
        contentType: "markdown",
        emitUpdate: false,
      });
      lastTriggerSnapshotRef.current = null;
      const nextHasContent = hasTipTapDocContent(editor.state.doc);
      if (nextHasContent !== lastHasContentRef.current) {
        lastHasContentRef.current = nextHasContent;
        latestRef.current.onHasContentChange?.(nextHasContent);
      }
      if (options?.focusEnd || wasFocused) {
        editor.commands.focus("end");
      }
    },
    [],
  );

  // Sync external controlled `value` changes into TipTap without resetting the user's cursor on internal edits
  useEffect(() => {
    if (value === undefined) return;
    if (value !== lastSyncedMdRef.current) {
      applyExternalMarkdown(value);
    }
  }, [value, applyExternalMarkdown]);

  const focusEditor = useCallback(() => {
    try {
      window.focus();
    } catch {
      // Ignore window focus restrictions
    }
    editorRef.current?.commands.focus("end");
  }, []);

  const getEditorMarkdown = useCallback((): string => {
    const editor = editorRef.current;
    if (!editor) return lastSyncedMdRef.current;
    const md = normalizeEditorMarkdown(editor.getMarkdown());
    lastSyncedMdRef.current = md;
    return md;
  }, []);

  const hasEditorContent = useCallback((): boolean => {
    const editor = editorRef.current;
    if (!editor) return lastSyncedMdRef.current.trim().length > 0;
    return hasTipTapDocContent(editor.state.doc);
  }, []);

  useEffect(() => {
    if (focusHandleRef) {
      focusHandleRef.current = {
        focus: focusEditor,
        getMarkdown: getEditorMarkdown,
        setMarkdown: applyExternalMarkdown,
        hasContent: hasEditorContent,
      };
    }
    return () => {
      if (focusHandleRef) {
        focusHandleRef.current = null;
      }
    };
  }, [focusHandleRef, focusEditor, getEditorMarkdown, applyExternalMarkdown, hasEditorContent]);

  useEffect(() => {
    if (autoFocus) {
      setTimeout(() => focusEditor(), 25);
    }
  }, [autoFocus, focusEditor]);

  useEffect(() => {
    if (activeMathEdit) {
      setTimeout(() => {
        mathInputRef.current?.focus();
        mathInputRef.current?.select();
      }, 15);
    }
  }, [activeMathEdit?.pos, activeMathEdit?.display]);

  const handleResetHeight = useCallback(() => {
    setCustomHeightPx(null);
    writePersistedHeight(persistHeightKey, null);
  }, [persistHeightKey]);

  const handleResizePointerDown = useCallback(
    (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const activeSurface = editorHostRef.current;
      const startHeight =
        customHeightPx ?? Math.round(activeSurface?.getBoundingClientRect().height ?? 44);
      const startY = event.clientY;
      const maxAllowed = Math.min(
        MAX_COMPOSER_HEIGHT_PX,
        Math.max(240, Math.round(window.innerHeight * 0.58)),
      );

      setIsResizing(true);
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "ns-resize";
      document.body.style.userSelect = "none";

      let latestHeight = startHeight;
      const onMove = (moveEvent: PointerEvent) => {
        const delta =
          resizeDirection === "top" ? startY - moveEvent.clientY : moveEvent.clientY - startY;
        latestHeight = Math.round(
          Math.max(MIN_COMPOSER_HEIGHT_PX, Math.min(maxAllowed, startHeight + delta)),
        );
        setCustomHeightPx(latestHeight);
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        setIsResizing(false);
        writePersistedHeight(persistHeightKey, latestHeight);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [customHeightPx, persistHeightKey, resizeDirection],
  );

  const handleResizeKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Enter") {
        return;
      }
      event.preventDefault();
      if (event.key === "Enter") {
        handleResetHeight();
        return;
      }
      const activeSurface = editorHostRef.current;
      const base =
        customHeightPx ?? Math.round(activeSurface?.getBoundingClientRect().height ?? 44);
      const step = event.key === "ArrowUp" ? 24 : -24;
      const signedStep = resizeDirection === "top" ? step : -step;
      const maxAllowed = Math.min(
        MAX_COMPOSER_HEIGHT_PX,
        Math.max(240, Math.round(window.innerHeight * 0.58)),
      );
      const next = Math.max(MIN_COMPOSER_HEIGHT_PX, Math.min(maxAllowed, base + signedStep));
      setCustomHeightPx(next);
      writePersistedHeight(persistHeightKey, next);
    },
    [customHeightPx, handleResetHeight, persistHeightKey, resizeDirection],
  );

  // Native capture-phase drag-and-drop listeners on the composer root:
  // - Intercepts external drags BEFORE ProseMirror's `posAtCoords`/`parseFromClipboard`
  // - Calls `preventDefault()` + `stopPropagation()` so Gecko never rejects drops or bubbles
  //   them up into Zotero's parent XUL window
  // - Negotiates a Gecko-valid `dropEffect` matching `effectAllowed` (fixing the strict Firefox
  //   mismatch that silently blocks drops from Zotero Reader & Finder)
  useEffect(() => {
    const root = composerRootRef.current;
    if (!root) return;

    const canAcceptDrop = () =>
      Boolean(
        latestRef.current.onAddImages ||
          latestRef.current.onAddFiles ||
          latestRef.current.onDropLocalFilePaths ||
          latestRef.current.onDropTextContext ||
          latestRef.current.onDropZoteroData,
      );

    const onDragEnter = (e: DragEvent) => {
      if (activeInternalTipTapDrag || !canAcceptDrop()) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = resolveAllowedDropEffect(e.dataTransfer.effectAllowed);
      }
      dragDepthRef.current += 1;
      setIsDragOver(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (activeInternalTipTapDrag || !canAcceptDrop()) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = resolveAllowedDropEffect(e.dataTransfer.effectAllowed);
      }
      setIsDragOver(true);
    };

    const onDragLeave = (e: DragEvent) => {
      if (activeInternalTipTapDrag) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (
        dragDepthRef.current === 0 ||
        !e.relatedTarget ||
        !root.contains(e.relatedTarget as Node)
      ) {
        dragDepthRef.current = 0;
        setIsDragOver(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (activeInternalTipTapDrag) {
        activeInternalTipTapDrag = false;
        return;
      }
      if (!canAcceptDrop()) return;
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragOver(false);
      if (handledDropEvents.has(e)) return;
      handledDropEvents.add(e);
      handleDroppedDataTransfer(e.dataTransfer);
    };

    root.addEventListener("dragenter", onDragEnter, true);
    root.addEventListener("dragover", onDragOver, true);
    root.addEventListener("dragleave", onDragLeave, true);
    root.addEventListener("drop", onDrop, true);
    return () => {
      root.removeEventListener("dragenter", onDragEnter, true);
      root.removeEventListener("dragover", onDragOver, true);
      root.removeEventListener("dragleave", onDragLeave, true);
      root.removeEventListener("drop", onDrop, true);
    };
  }, [handleDroppedDataTransfer]);

  const editorSurfaceStyle =
    customHeightPx !== null
      ? {
          height: `${customHeightPx}px`,
          minHeight: `${customHeightPx}px`,
          maxHeight: `min(${customHeightPx}px, 58vh)`,
        }
      : { maxHeight: `${maxHeightPx}px` };

  const resizeHandleEl = resizable ? (
    <div
      class={`prism-resize-handle pos-${resizeDirection} ${isResizing ? "is-active" : ""}`}
      role="separator"
      aria-orientation="horizontal"
      aria-label={t("composer.resizeAria")}
      tabIndex={0}
      title={
        customHeightPx !== null ? t("composer.resizeTitleReset") : t("composer.resizeTitleDrag")
      }
      onPointerDown={handleResizePointerDown}
      onDblClick={handleResetHeight}
      onKeyDown={handleResizeKeyDown}
    >
      <span class="prism-resize-grip" aria-hidden="true" />
    </div>
  ) : null;

  return (
    <div
      ref={composerRootRef}
      class={`prism-live-composer ${isDragOver ? "is-drag-over" : ""} ${
        isResizing ? "is-resizing" : ""
      } ${resolvedPickerPlacement === "bottom" ? "picker-below" : ""}`}
    >
      {resizeDirection === "top" && resizeHandleEl}

      {mentionState && (
        <MentionPicker
          query={mentionState.query}
          candidates={mentionCandidates}
          loading={mentionLoading}
          activeFilter={mentionFilter}
          selectedIndex={mentionIndex}
          onChangeFilter={setMentionFilter}
          onHoverIndex={setMentionIndex}
          onSelect={commitMentionSelection}
          onClose={() => setMentionState(null)}
        />
      )}

      {slashState && !mentionState && (
        <SlashPicker
          query={slashState.query}
          candidates={visibleSlashCandidates}
          selectedIndex={slashIndex}
          onHoverIndex={setSlashIndex}
          onSelect={commitSlashSelection}
          onClose={() => setSlashState(null)}
        />
      )}

      {images.length > 0 && (
        <div class="prism-draft-media-strip">
          {images.map((img) => (
            <div key={img.id} class="prism-draft-thumb">
              <img
                src={img.dataUrl}
                alt={img.name}
                class="prism-draft-thumb-img"
                title={t("composer.zoomImage", { name: img.name })}
                onClick={(e) =>
                  onOpenImage?.(img.dataUrl, img.name, { sourceElement: e.currentTarget })
                }
              />
              {onXRayImage && (
                <button
                  type="button"
                  class="prism-draft-thumb-xray"
                  title={t("xray.composerCropTooltip")}
                  aria-label={t("xray.composerCropBtn")}
                  onClick={(e) => {
                    e.stopPropagation();
                    onXRayImage(img);
                  }}
                >
                  <XRayLensIcon size={10} />
                  <span>{t("xray.composerCropBtn")}</span>
                </button>
              )}
              {onRemoveImage && (
                <button
                  type="button"
                  class="prism-draft-thumb-remove"
                  aria-label={t("composer.removeItem", { name: img.name })}
                  onClick={() => onRemoveImage(img.id)}
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {activeMathEdit && (
        <div class="prism-math-popover" role="dialog" aria-label={t("composer.editLatexAria")}>
          <div class="prism-math-popover-preview">
            <MathFormula latex={activeMathEdit.latex || "\\;"} display={activeMathEdit.display} />
          </div>
          <div class="prism-math-popover-row">
            <span class="prism-math-delim">
              {activeMathEdit.display === "block" ? "$$" : "$"}
            </span>
            <input
              ref={mathInputRef}
              type="text"
              class="prism-math-popover-input"
              value={activeMathEdit.latex}
              placeholder="E = mc^2 or \frac{a}{b}"
              onInput={(e) => {
                const nextLatex = (e.currentTarget as HTMLInputElement).value;
                setActiveMathEdit((prev) => (prev ? { ...prev, latex: nextLatex } : null));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitMathEdit(true);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancelMathEdit();
                }
              }}
            />
            <span class="prism-math-delim">
              {activeMathEdit.display === "block" ? "$$" : "$"}
            </span>
          </div>
          <div class="prism-math-popover-actions">
            <button type="button" class="prism-btn-mini is-danger" onClick={removeMathNode}>
              {t("common.remove")}
            </button>
            <div class="prism-math-popover-right">
              <button type="button" class="prism-btn-mini" onClick={cancelMathEdit}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                class="prism-btn-primary prism-btn-xs"
                onClick={() => commitMathEdit(true)}
              >
                {t("common.done")}
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        ref={editorHostRef}
        class="prism-typora-editor prism-tiptap-host"
        style={editorSurfaceStyle}
        onClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (!target) return;
          if (target === editorHostRef.current) {
            editorRef.current?.commands.focus("end");
            return;
          }
          const linkedImgAnchor = target.closest<HTMLAnchorElement>("a.prism-linked-image-anchor");
          if (linkedImgAnchor) {
            e.preventDefault();
            const href = linkedImgAnchor.getAttribute("href");
            if ((e.metaKey || e.ctrlKey) && href && onOpenUrl) {
              onOpenUrl(href);
              return;
            }
            const img = linkedImgAnchor.querySelector("img");
            if (img && onOpenImage) {
              onOpenImage(img.src, img.alt || "Embedded image", { sourceElement: img });
              return;
            }
            if (href && onOpenUrl) {
              onOpenUrl(href);
            }
            return;
          }
          const linkEl = target.closest<HTMLAnchorElement>("a[href]");
          if (linkEl && (e.metaKey || e.ctrlKey) && onOpenUrl) {
            const href = linkEl.getAttribute("href");
            if (href && !href.startsWith("#")) {
              e.preventDefault();
              onOpenUrl(href);
            }
            return;
          }
          if (target instanceof HTMLImageElement && onOpenImage) {
            e.preventDefault();
            onOpenImage(target.src, target.alt || "Embedded image", { sourceElement: target });
          }
        }}
      />

      {resizeDirection === "bottom" && resizeHandleEl}

      {isDragOver && (
        <div class="prism-drop-banner">
          Drop annotation, selected text/area, Zotero item, image, PDF, or file
        </div>
      )}
    </div>
  );
}
