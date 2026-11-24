import { Editor, InputRule } from "@tiptap/core";
import TipTapImage from "@tiptap/extension-image";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { PRISM_KATEX_OPTIONS } from "../../core/markdown/katexRenderer";
import { hasRichMarkdownPreviewContent } from "../../core/markdown/parser";
import { extractAtMentionQuery } from "../../core/mentions";
import { extractSlashCommandQuery, scoreAndFilterSlashCommands } from "../../core/skills";
import type { CitationAnchor, MentionCandidate, SlashCommandCandidate } from "../../core/types";
import { createUuid } from "../../core/uiHelpers";
import { CloseIcon } from "./Icons";
import { MathFormula } from "./MarkdownRenderer";
import { MentionPicker, type MentionFilterTab } from "./MentionPicker";
import { SlashPicker, type SlashFilterTab } from "./SlashPicker";

export interface DraftMediaAttachment {
  id: string;
  mimeType: string;
  dataBase64: string;
  dataUrl: string;
  name: string;
  byteSize: number;
  pdfCropRef?: {
    attachmentKey: string;
    pageIndex: number;
    rect: [number, number, number, number];
  };
}

export interface ComposerFocusHandle {
  focus: () => void;
}

const MAX_IMAGE_DIM = 1600;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB raw guardrail (FR-2.4)

/**
 * Compresses/normalizes pasted or dropped images cleanly using an offscreen canvas when oversized,
 * keeping multimodal payloads fast and WebDAV-friendly (FR-2.4 & FR-3.5).
 */
export async function processImageFileToAttachment(
  file: File,
): Promise<DraftMediaAttachment | null> {
  if (!file.type.startsWith("image/")) {
    return null;
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });

  const mimeType = file.type || "image/png";
  const match = rawDataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;

  let finalMime = match[1] ?? mimeType;
  let finalBase64 = match[2] ?? "";
  let finalDataUrl = rawDataUrl;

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
 * Standard single-dollar (`$E=mc^2$`) and `\(...\)` inline LaTeX input rules and Markdown
 * tokenizer for TipTap's KaTeX-powered `InlineMath` node, rejecting currency pairs like
 * `$10 and $20` both when typing AND when toggling Source <-> WYSIWYG.
 */
const PrismInlineMath = InlineMath.extend({
  markdownTokenizer: {
    name: "inlineMath",
    level: "inline",
    start(src: string) {
      const idx = src.indexOf("$");
      return idx >= 0 ? idx : -1;
    },
    tokenize(src: string) {
      // Do not consume display math `$$...$$`
      if (src.startsWith("$$")) return undefined;
      const match = src.match(/^\$([^$\n]+?)\$(?!\$)/);
      if (!match) return undefined;
      const inner = match[1] ?? "";
      if (!inner || /^\s|\s$/.test(inner)) return undefined;
      if (/^\d[\d,.]*\s+[A-Za-z]/.test(inner)) return undefined;
      return {
        type: "inlineMath",
        raw: match[0],
        latex: inner.trim(),
      };
    },
  },
  addInputRules() {
    return [
      new InputRule({
        find: (text: string) => {
          // Standard single-dollar inline math: `$...$` (not `$$...$$`, no outer spaces, not currency)
          const dollarRe = /(?:^|[^$\\])\$([^$\n]+?)\$(?!\$)/g;
          let m: RegExpExecArray | null;
          while ((m = dollarRe.exec(text)) !== null) {
            const full = m[0];
            const inner = m[1] ?? "";
            const leadingOffset = full.startsWith("$") ? 0 : 1;
            const matchText = full.slice(leadingOffset);
            const matchIndex = m.index + leadingOffset;
            if (!inner || /^\s|\s$/.test(inner)) continue;
            if (/^\d[\d,.]*\s+[A-Za-z]/.test(inner)) continue;
            return {
              index: matchIndex,
              text: matchText,
              data: { latex: inner.trim() },
            };
          }
          // Standard LaTeX inline paren syntax: `\(...\)`
          const parenRe = /\\\(([^)\n]+?)\\\)/g;
          const pm = parenRe.exec(text);
          if (pm && pm[1]?.trim()) {
            return {
              index: pm.index,
              text: pm[0],
              data: { latex: pm[1].trim() },
            };
          }
          return null;
        },
        handler: ({ state, range, match }) => {
          const latex = (match.data as { latex?: string } | undefined)?.latex;
          if (!latex) return null;
          state.tr.replaceWith(range.from, range.to, this.type.create({ latex }));
        },
      }),
    ];
  },
});

/**
 * Standard double-dollar (`$$...$$`) and `\[...\]` display LaTeX input rules for TipTap's
 * KaTeX-powered `BlockMath` node.
 */
const PrismBlockMath = BlockMath.extend({
  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$([^$\n]+)\$\$$/,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim();
          if (!latex) return null;
          const { tr } = state;
          const $from = state.doc.resolve(range.from);
          const node = this.type.create({ latex });
          if (
            $from.depth > 0 &&
            $from.parent.isTextblock &&
            range.from === $from.start() &&
            range.to === $from.end() &&
            $from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), this.type)
          ) {
            tr.replaceWith($from.before(), $from.after(), node);
          } else {
            tr.replaceWith(range.from, range.to, node);
          }
        },
      }),
      new InputRule({
        find: /^\\\[([^\n]+)\\\]$/,
        handler: ({ state, range, match }) => {
          const latex = match[1]?.trim();
          if (!latex) return null;
          const { tr } = state;
          const $from = state.doc.resolve(range.from);
          const node = this.type.create({ latex });
          if (
            $from.depth > 0 &&
            $from.parent.isTextblock &&
            range.from === $from.start() &&
            range.to === $from.end() &&
            $from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), this.type)
          ) {
            tr.replaceWith($from.before(), $from.after(), node);
          } else {
            tr.replaceWith(range.from, range.to, node);
          }
        },
      }),
    ];
  },
});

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
  mode: "tiptap" | "source";
}

export interface MarkdownComposerProps {
  value: string;
  placeholder: string;
  liveMode: boolean;
  images?: DraftMediaAttachment[];
  maxHeightPx?: number;
  resizable?: boolean;
  resizeDirection?: "top" | "bottom";
  persistHeightKey?: string;
  autoFocus?: boolean;
  focusHandleRef?: { current: ComposerFocusHandle | null };
  mentionCandidates?: MentionCandidate[];
  mentionLoading?: boolean;
  onSearchMentions?: (query: string) => void;
  onSelectMention?: (candidate: MentionCandidate) => void;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onEscape?: () => void;
  onToggleLiveMode?: () => void;
  onAddImages?: (items: DraftMediaAttachment[]) => void;
  onRemoveImage?: (id: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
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
  onDropZoteroData?: (rawData: string, mimeType?: string) => void;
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
  // TipTap's Markdown serializer may emit `&nbsp;` or `\u00A0` for empty paragraphs; strip cleanly
  const cleaned = raw.replace(/\r\n/g, "\n").replace(/^(&nbsp;|\u00A0)$/gm, "");
  return cleaned.trim() === "" ? "" : cleaned.replace(/\n{3,}/g, "\n\n");
}

/**
 * Off-the-shelf TipTap v3 (ProseMirror) + KaTeX real-time WYSIWYG Markdown input composer
 * with full Markdown input rules (headings, bold, italic, strikethrough, inline/fenced code,
 * lists, task checkboxes, tables, blockquotes, links, images, and inline/block LaTeX math),
 * `@` object mentions, `/` tool/MCP/skill commands, Source Code toggle, and rich drag-and-drop.
 */
export function MarkdownComposer({
  value,
  placeholder,
  liveMode,
  images = [],
  maxHeightPx = 180,
  resizable = false,
  resizeDirection = "top",
  persistHeightKey,
  autoFocus = false,
  focusHandleRef,
  mentionCandidates = [],
  mentionLoading = false,
  onSearchMentions,
  onSelectMention,
  onChange,
  onSubmit,
  onEscape,
  onToggleLiveMode,
  onAddImages,
  onRemoveImage,
  onOpenImage,
  slashCommands = [],
  onSelectSlashCommand,
  onDropTextContext,
  onDropZoteroData,
}: MarkdownComposerProps): JSX.Element {
  const editorHostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const mathInputRef = useRef<HTMLInputElement>(null);

  const lastSyncedMdRef = useRef<string>(value);
  const mentionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isDragOver, setIsDragOver] = useState(false);
  const [activeMathEdit, setActiveMathEdit] = useState<ActiveMathEdit | null>(null);
  const [mentionState, setMentionState] = useState<TriggerPopupState | null>(null);
  const [mentionFilter, setMentionFilter] = useState<MentionFilterTab>("all");
  const [mentionIndex, setMentionIndex] = useState<number>(0);
  const [slashState, setSlashState] = useState<TriggerPopupState | null>(null);
  const [slashFilter, setSlashFilter] = useState<SlashFilterTab>("all");
  const [slashIndex, setSlashIndex] = useState<number>(0);
  const [customHeightPx, setCustomHeightPx] = useState<number | null>(() =>
    readPersistedHeight(persistHeightKey),
  );
  const [isResizing, setIsResizing] = useState(false);

  const visibleMentionCandidates = useMemo(() => {
    if (mentionFilter === "all") return mentionCandidates;
    if (mentionFilter === "pdf") {
      return mentionCandidates.filter((c) => c.kind === "pdf" || c.kind === "snapshot");
    }
    return mentionCandidates.filter((c) => c.kind === mentionFilter);
  }, [mentionCandidates, mentionFilter]);

  const visibleSlashCandidates = useMemo(() => {
    const filtered =
      slashFilter === "all"
        ? slashCommands
        : slashCommands.filter((c) => c.kind === slashFilter);
    return scoreAndFilterSlashCommands(filtered, slashState?.query ?? "", 16);
  }, [slashCommands, slashFilter, slashState?.query]);

  // Keep latest callbacks/state accessible inside stable ProseMirror event handlers
  const latestRef = useRef({
    placeholder,
    onChange,
    onSubmit,
    onEscape,
    onToggleLiveMode,
    onAddImages,
    onOpenImage,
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
    slashCommands,
    value,
  });
  latestRef.current = {
    placeholder,
    onChange,
    onSubmit,
    onEscape,
    onToggleLiveMode,
    onAddImages,
    onOpenImage,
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
    slashCommands,
    value,
  };

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionState?.query, mentionFilter, mentionCandidates.length]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashState?.query, slashFilter, slashCommands.length]);

  useEffect(() => {
    return () => {
      if (mentionTimerRef.current !== null) {
        clearTimeout(mentionTimerRef.current);
      }
    };
  }, []);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const addCb = latestRef.current.onAddImages;
    if (!addCb) return;
    const processed: DraftMediaAttachment[] = [];
    for (const file of Array.from(files)) {
      const att = await processImageFileToAttachment(file);
      if (att) processed.push(att);
    }
    if (processed.length > 0) {
      addCb(processed);
    }
  }, []);

  /**
   * Unified rich drop handler for both the TipTap editor and the outer composer wrapper:
   * handles image files, Prism annotation/figure crops, Zotero annotations (`zotero/annotation`),
   * Zotero items (`zotero/item` / `zotero://`), HTML inline data images, and plain selected text.
   */
  const handleDroppedDataTransfer = useCallback(
    (dt: DataTransfer | null): boolean => {
      if (!dt) return false;
      const {
        onAddImages: addImg,
        onDropTextContext: dropText,
        onDropZoteroData: dropZotero,
      } = latestRef.current;

      // 1. Dropped image files
      if (dt.files?.length && addImg) {
        void handleFiles(dt.files);
        return true;
      }

      // 2. Dropped Prism annotation card or Reader selection/framed-crop chip
      const prismAnn = dt.getData("application/x-prism-annotation");
      if (prismAnn) {
        try {
          const parsed = JSON.parse(prismAnn) as {
            kind?: "text" | "image_crop";
            text?: string;
            pageNumber?: number;
            paperTitle?: string;
            mimeType?: string;
            dataBase64?: string;
            name?: string;
            annotationKey?: string;
            itemKey?: string;
            attachmentKey?: string;
          };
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
                    name: parsed.name || "Framed figure",
                    byteSize: approxBytes,
                  },
                ]);
                return true;
              }
            }
            if (dropZotero) {
              dropZotero(prismAnn, "application/x-prism-annotation");
              return true;
            }
          }
          if (parsed.text?.trim() && dropText) {
            dropText({
              text: parsed.text.trim(),
              pageNumber: parsed.pageNumber,
              paperTitle: parsed.paperTitle,
            });
            return true;
          }
        } catch {
          // Fall through
        }
      }

      // 3. Dropped Zotero Reader annotation (`zotero/annotation`) or Zotero item (`zotero/item` / `zotero://`)
      const zoteroAnn = dt.getData("zotero/annotation");
      if (zoteroAnn && dropZotero) {
        dropZotero(zoteroAnn, "zotero/annotation");
        return true;
      }
      const zoteroPayload =
        dt.getData("zotero/item") ||
        dt.getData("text/x-moz-url") ||
        dt.getData("text/uri-list");
      if (
        zoteroPayload &&
        dropZotero &&
        (dt.types.includes("zotero/item") || /zotero:\/\//i.test(zoteroPayload))
      ) {
        dropZotero(
          zoteroPayload,
          dt.types.includes("zotero/item") ? "zotero/item" : "text/uri-list",
        );
        return true;
      }

      // 4. Dropped framed/cropped inline `data:image/...` HTML element
      const htmlData = dt.getData("text/html");
      if (htmlData && addImg) {
        const imgMatch = htmlData.match(
          /<img[^>]+src=["'](data:(image\/[^;]+);base64,([^"']+))["']/i,
        );
        if (imgMatch && imgMatch[1] && imgMatch[2] && imgMatch[3]) {
          const approxBytes = Math.round((imgMatch[3].length * 3) / 4);
          if (approxBytes <= MAX_IMAGE_BYTES) {
            addImg([
              {
                id: `img-${createUuid().slice(0, 12)}`,
                mimeType: imgMatch[2],
                dataBase64: imgMatch[3],
                dataUrl: imgMatch[1],
                name: "Dropped figure",
                byteSize: approxBytes,
              },
            ]);
            return true;
          }
        }
      }

      // 5. Dropped selected / highlighted text from PDF reader, Zotero notes, or browser -> attach as context quote
      const plainText = dt.getData("text/plain")?.trim();
      if (plainText) {
        if (/zotero:\/\//i.test(plainText) && dropZotero) {
          dropZotero(plainText, "text/plain");
          return true;
        }
        if (dropText) {
          dropText({ text: plainText });
          return true;
        }
      }
      return false;
    },
    [handleFiles],
  );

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
      const { selection } = editor.state;
      if (!selection.empty) {
        setMentionState(null);
        setSlashState(null);
        return;
      }
      const $from = selection.$from;
      // Don't trigger `@` or `/` inside code blocks
      if ($from.parent.type.name === "codeBlock") {
        setMentionState(null);
        setSlashState(null);
        return;
      }
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc");
      const blockStart = $from.start();

      if (latestRef.current.onSearchMentions) {
        const mention = extractAtMentionQuery(textBefore);
        if (mention) {
          const matchLen = mention.endOffset - mention.startOffset;
          setSlashState(null);
          setMentionState({
            query: mention.query,
            from: Math.max(blockStart, selection.from - matchLen),
            to: selection.from,
            mode: "tiptap",
          });
          scheduleMentionSearch(mention.query);
          return;
        }
      }
      setMentionState(null);

      if (latestRef.current.slashCommands.length > 0 && latestRef.current.onSelectSlashCommand) {
        const slash = extractSlashCommandQuery(textBefore);
        if (slash) {
          const matchLen = slash.endOffset - slash.startOffset;
          setSlashState({
            query: slash.query,
            from: Math.max(blockStart, selection.from - matchLen),
            to: selection.from,
            mode: "tiptap",
          });
          return;
        }
      }
      setSlashState(null);
    },
    [scheduleMentionSearch],
  );

  const updateTriggersFromSource = useCallback(
    (text: string, caret: number) => {
      const beforeCaret = text.slice(0, caret);
      if (latestRef.current.onSearchMentions) {
        const mention = extractAtMentionQuery(beforeCaret);
        if (mention) {
          setSlashState(null);
          setMentionState({
            query: mention.query,
            from: mention.startOffset,
            to: caret,
            mode: "source",
          });
          scheduleMentionSearch(mention.query);
          return;
        }
      }
      setMentionState(null);

      if (latestRef.current.slashCommands.length > 0 && latestRef.current.onSelectSlashCommand) {
        const slash = extractSlashCommandQuery(beforeCaret);
        if (slash) {
          setSlashState({
            query: slash.query,
            from: slash.startOffset,
            to: caret,
            mode: "source",
          });
          return;
        }
      }
      setSlashState(null);
    },
    [scheduleMentionSearch],
  );

  const commitMentionSelection = useCallback((candidate: MentionCandidate) => {
    const cur = latestRef.current.mentionState;
    setMentionState(null);
    setMentionFilter("all");
    latestRef.current.onSelectMention?.(candidate);

    if (!cur) return;
    if (cur.mode === "tiptap") {
      const editor = editorRef.current;
      if (editor) {
        editor.chain().focus().deleteRange({ from: cur.from, to: cur.to }).run();
      }
    } else {
      const ta = sourceRef.current;
      const val = latestRef.current.value;
      const nextVal = val.slice(0, cur.from) + val.slice(cur.to);
      latestRef.current.onChange(nextVal);
      if (ta) {
        setTimeout(() => {
          ta.focus();
          ta.setSelectionRange(cur.from, cur.from);
        }, 0);
      }
    }
  }, []);

  const commitSlashSelection = useCallback((cmd: SlashCommandCandidate) => {
    const cur = latestRef.current.slashState;
    setSlashState(null);
    setSlashFilter("all");
    latestRef.current.onSelectSlashCommand?.(cmd);

    if (!cur) return;
    if (cur.mode === "tiptap") {
      const editor = editorRef.current;
      if (editor) {
        editor.chain().focus().deleteRange({ from: cur.from, to: cur.to }).run();
      }
    } else {
      const ta = sourceRef.current;
      const val = latestRef.current.value;
      const nextVal = val.slice(0, cur.from) + val.slice(cur.to);
      latestRef.current.onChange(nextVal);
      if (ta) {
        setTimeout(() => {
          ta.focus();
          ta.setSelectionRange(cur.from, cur.from);
        }, 0);
      }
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

  // Mount & manage the off-the-shelf TipTap v3 (ProseMirror) editor when `liveMode` is active
  useEffect(() => {
    if (!liveMode) {
      setActiveMathEdit(null);
      if (editorRef.current) {
        editorRef.current.destroy();
        editorRef.current = null;
      }
      return;
    }

    const hostEl = editorHostRef.current;
    if (!hostEl) return;

    const editor = new Editor({
      element: hostEl,
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4, 5, 6] },
          link: {
            openOnClick: false,
            autolink: true,
          },
        }),
        Markdown.configure({
          markedOptions: {
            gfm: true,
            breaks: true,
          },
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        TableKit.configure({
          table: { resizable: false },
        }),
        TipTapImage.configure({
          inline: true,
          allowBase64: true,
        }),
        PrismInlineMath.configure({
          katexOptions: { ...PRISM_KATEX_OPTIONS, displayMode: false },
          onClick: (node, pos) => {
            setActiveMathEdit({
              pos,
              display: "inline",
              latex: String(node.attrs.latex ?? ""),
              isNew: false,
            });
          },
        }),
        PrismBlockMath.configure({
          katexOptions: { ...PRISM_KATEX_OPTIONS, displayMode: true },
          onClick: (node, pos) => {
            setActiveMathEdit({
              pos,
              display: "block",
              latex: String(node.attrs.latex ?? ""),
              isNew: false,
            });
          },
        }),
        Placeholder.configure({
          placeholder: () => latestRef.current.placeholder,
        }),
      ],
      content: latestRef.current.value || "",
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

          // Toggle WYSIWYG <-> Source Code Mode (`Cmd/Ctrl + /`)
          if (mod && event.key === "/" && cur.onToggleLiveMode) {
            event.preventDefault();
            cur.onToggleLiveMode();
            return true;
          }

          if (mod && !event.altKey) {
            const lower = event.key.toLowerCase();
            if (lower === "enter") {
              event.preventDefault();
              cur.onSubmit();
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

          // Enter submits chat (unless Shift+Enter or inside code block / bare `$$` math block trigger)
          if (event.key === "Enter" && !event.shiftKey) {
            const { selection } = editor.state;
            const $from = selection.$from;
            if ($from.parent.type.name === "codeBlock") {
              return false;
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
            cur.onSubmit();
            return true;
          }

          return false;
        },
        handlePaste: (_view, event) => {
          const dt = event.clipboardData;
          if (!dt) return false;
          const imageFiles: File[] = [];
          for (const item of Array.from(dt.items ?? [])) {
            if (item.kind === "file" && item.type.startsWith("image/")) {
              const f = item.getAsFile();
              if (f) imageFiles.push(f);
            }
          }
          if (imageFiles.length > 0 && latestRef.current.onAddImages) {
            event.preventDefault();
            void handleFiles(imageFiles);
            return true;
          }

          // When pasting raw Markdown / LaTeX plain text (without rich HTML), parse it via TipTap Markdown!
          const html = dt.getData("text/html");
          const plain = dt.getData("text/plain");
          if (!html && plain && hasRichMarkdownPreviewContent(plain)) {
            event.preventDefault();
            editor.commands.insertContent(plain, { contentType: "markdown" });
            return true;
          }
          return false;
        },
        handleDrop: (_view, event) => {
          setIsDragOver(false);
          if (handleDroppedDataTransfer(event.dataTransfer)) {
            event.preventDefault();
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor: ed }) => {
        const md = normalizeEditorMarkdown(ed.getMarkdown());
        lastSyncedMdRef.current = md;
        latestRef.current.onChange(md);
        updateTriggersFromTipTap(ed);
      },
      onSelectionUpdate: ({ editor: ed }) => {
        updateTriggersFromTipTap(ed);
      },
    });

    editorRef.current = editor;
    lastSyncedMdRef.current = latestRef.current.value || "";

    return () => {
      editor.destroy();
      if (editorRef.current === editor) {
        editorRef.current = null;
      }
    };
  }, [
    liveMode,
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
    const editor = editorRef.current;
    if (!liveMode || !editor) return;
    editor.view.dom.setAttribute("aria-label", placeholder);
    // Trigger lightweight decoration refresh for TipTap's Placeholder plugin
    editor.view.dispatch(editor.state.tr.setMeta("prismPlaceholderUpdate", placeholder));
  }, [placeholder, liveMode]);

  // Sync external `value` changes into TipTap without resetting the user's cursor on internal edits
  useEffect(() => {
    if (!liveMode) return;
    const editor = editorRef.current;
    if (!editor) return;
    if (value !== lastSyncedMdRef.current) {
      lastSyncedMdRef.current = value;
      editor.commands.setContent(value || "", { contentType: "markdown", emitUpdate: false });
    }
  }, [value, liveMode]);

  const focusEditor = useCallback(() => {
    if (liveMode) {
      editorRef.current?.commands.focus("end");
    } else {
      sourceRef.current?.focus();
    }
  }, [liveMode]);

  useEffect(() => {
    if (focusHandleRef) {
      focusHandleRef.current = { focus: focusEditor };
    }
    return () => {
      if (focusHandleRef) {
        focusHandleRef.current = null;
      }
    };
  }, [focusHandleRef, focusEditor]);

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

  // Auto-size Source Mode textarea when user hasn't pinned a custom height
  useEffect(() => {
    if (liveMode) return;
    const ta = sourceRef.current;
    if (!ta) return;
    if (customHeightPx !== null) {
      ta.style.height = `${customHeightPx}px`;
      return;
    }
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, maxHeightPx)}px`;
  }, [value, liveMode, maxHeightPx, customHeightPx]);

  const handleResetHeight = useCallback(() => {
    setCustomHeightPx(null);
    writePersistedHeight(persistHeightKey, null);
  }, [persistHeightKey]);

  const handleResizePointerDown = useCallback(
    (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const activeSurface = liveMode ? editorHostRef.current : sourceRef.current;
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
    [customHeightPx, liveMode, persistHeightKey, resizeDirection],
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
      const activeSurface = liveMode ? editorHostRef.current : sourceRef.current;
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
    [customHeightPx, handleResetHeight, liveMode, persistHeightKey, resizeDirection],
  );

  const wrapSelectionInSourceMode = (before: string, after: string) => {
    const ta = sourceRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const next = value.slice(0, start) + before + selected + after + value.slice(end);
    onChange(next);
    setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(start + before.length, end + before.length);
    }, 0);
  };

  const handleSourcePaste = (event: ClipboardEvent) => {
    const dt = event.clipboardData;
    if (!dt || !onAddImages) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(dt.items ?? [])) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      event.preventDefault();
      void handleFiles(imageFiles);
    }
  };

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
      aria-label="Resize input height"
      tabIndex={0}
      title={
        customHeightPx !== null
          ? "Drag to resize input height · Double-click to reset to auto-fit"
          : "Drag to adjust input box height"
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
      class={`prism-live-composer ${isDragOver ? "is-drag-over" : ""} ${
        isResizing ? "is-resizing" : ""
      }`}
      onDragOver={(e) => {
        if (!onAddImages && !onDropTextContext && !onDropZoteroData) return;
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "copy";
        }
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDragOver(false);
      }}
      onDrop={(e) => {
        if (!onAddImages && !onDropTextContext && !onDropZoteroData) return;
        e.preventDefault();
        setIsDragOver(false);
        handleDroppedDataTransfer(e.dataTransfer);
      }}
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
          activeFilter={slashFilter}
          selectedIndex={slashIndex}
          onChangeFilter={setSlashFilter}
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
                title={`Click to zoom · ${img.name}`}
                onClick={() => onOpenImage?.(img.dataUrl, img.name)}
              />
              {onRemoveImage && (
                <button
                  type="button"
                  class="prism-draft-thumb-remove"
                  aria-label={`Remove ${img.name}`}
                  onClick={() => onRemoveImage(img.id)}
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {liveMode && activeMathEdit && (
        <div class="prism-math-popover" role="dialog" aria-label="Edit LaTeX formula">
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
              Remove
            </button>
            <div class="prism-math-popover-right">
              <button type="button" class="prism-btn-mini" onClick={cancelMathEdit}>
                Cancel
              </button>
              <button
                type="button"
                class="prism-btn-primary prism-btn-xs"
                onClick={() => commitMathEdit(true)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {liveMode ? (
        <div
          ref={editorHostRef}
          class="prism-typora-editor prism-tiptap-host"
          style={editorSurfaceStyle}
          onClick={(e) => {
            const target = e.target as HTMLElement | null;
            if (target instanceof HTMLImageElement && onOpenImage) {
              e.preventDefault();
              onOpenImage(target.src, target.alt || "Embedded image");
            }
          }}
        />
      ) : (
        <textarea
          ref={sourceRef}
          class="prism-textarea prism-source-textarea"
          rows={1}
          value={value}
          placeholder={placeholder}
          style={editorSurfaceStyle}
          onPaste={handleSourcePaste}
          onInput={(event) => {
            const ta = event.currentTarget as HTMLTextAreaElement;
            onChange(ta.value);
            updateTriggersFromSource(ta.value, ta.selectionStart ?? ta.value.length);
          }}
          onKeyDown={(event) => {
            if (mentionState) {
              if (event.key === "Escape") {
                event.preventDefault();
                setMentionState(null);
                return;
              }
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (visibleMentionCandidates.length > 0) {
                  setMentionIndex((i) => (i + 1) % visibleMentionCandidates.length);
                }
                return;
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                if (visibleMentionCandidates.length > 0) {
                  setMentionIndex(
                    (i) =>
                      (i - 1 + visibleMentionCandidates.length) % visibleMentionCandidates.length,
                  );
                }
                return;
              }
              if (
                (event.key === "Enter" || event.key === "Tab") &&
                visibleMentionCandidates.length > 0
              ) {
                event.preventDefault();
                const chosen =
                  visibleMentionCandidates[mentionIndex] ?? visibleMentionCandidates[0];
                if (chosen) commitMentionSelection(chosen);
                return;
              }
            }

            if (slashState) {
              if (event.key === "Escape") {
                event.preventDefault();
                setSlashState(null);
                return;
              }
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (visibleSlashCandidates.length > 0) {
                  setSlashIndex((i) => (i + 1) % visibleSlashCandidates.length);
                }
                return;
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                if (visibleSlashCandidates.length > 0) {
                  setSlashIndex(
                    (i) =>
                      (i - 1 + visibleSlashCandidates.length) % visibleSlashCandidates.length,
                  );
                }
                return;
              }
              if (
                (event.key === "Enter" || event.key === "Tab") &&
                visibleSlashCandidates.length > 0
              ) {
                event.preventDefault();
                const chosen = visibleSlashCandidates[slashIndex] ?? visibleSlashCandidates[0];
                if (chosen) commitSlashSelection(chosen);
                return;
              }
            }

            const mod = event.metaKey || event.ctrlKey;
            if (event.key === "Escape" && onEscape) {
              event.preventDefault();
              onEscape();
              return;
            }
            if (mod && event.key === "/" && onToggleLiveMode) {
              event.preventDefault();
              onToggleLiveMode();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              onSubmit();
              return;
            }
            if (mod && !event.altKey) {
              const lower = event.key.toLowerCase();
              if (lower === "b") {
                event.preventDefault();
                wrapSelectionInSourceMode("**", "**");
              } else if (lower === "i") {
                event.preventDefault();
                wrapSelectionInSourceMode("*", "*");
              } else if (lower === "e") {
                event.preventDefault();
                wrapSelectionInSourceMode("`", "`");
              } else if (lower === "k") {
                event.preventDefault();
                wrapSelectionInSourceMode("[", "](https://)");
              }
            }
          }}
        />
      )}

      {resizeDirection === "bottom" && resizeHandleEl}

      {isDragOver && (
        <div class="prism-drop-banner">
          Drop image, highlighted/framed selection, or Zotero item to attach as context
        </div>
      )}
    </div>
  );
}
