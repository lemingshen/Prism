/**
 * Host context collector for Programmable Skills 2.0 safe declarative template variables (`FR-47.2`).
 *
 * Strictly zero `eval()` / `new Function()` execution: reads ONLY the Zotero/OS sources
 * actually referenced by an active skill's `{{...}}` placeholders, collects every touched
 * Zotero item key for fail-closed Local-Only Privacy Guardrail evaluation, and passes
 * `{{clipboard}}` text through `redactSecrets()`.
 */

import { formatSelectedAnnotationsBlock } from "../core/contextFallback";
import {
  extractReferencedTemplateVariables,
  type SkillTemplateContext,
  type SkillTemplateVariableName,
} from "../core/skills";
import type {
  AttachedQuoteItem,
  LlmChatMessage,
  PrismSkill,
  ReadingContextSnapshot,
} from "../core/types";
import { readOsClipboardTextOnly } from "./clipboardBridge";
import { logger } from "./logger";
import {
  getReaderPdfViewerWindow,
  getReaderSelectedAnnotations,
  type ZoteroReaderCompat,
} from "./readerAccess";

interface ZoteroWindowWithPane extends Window {
  Zotero_Tabs?: {
    selectedID?: string;
    _tabs?: Array<{ id: string; type?: string; title?: string; data?: Record<string, unknown> }>;
  };
  ZoteroPane?: {
    getSelectedItems?: () => Zotero.Item[];
  };
}

interface BetterNotesGlobalCompat {
  data?: {
    workspace?: {
      mainId?: number;
      mainTabID?: string;
      window?: Window;
    };
  };
  api?: {
    convert?: {
      html2md?: (html: string) => string;
    };
  };
}

export interface CollectedSkillTemplateContext {
  values: SkillTemplateContext;
  referencedVariables: SkillTemplateVariableName[];
  privacyItemTargets: Array<{ itemKey: string; libraryID?: number }>;
  clipboardRedacted: boolean;
}

function resolveRegularParentItem(item: Zotero.Item): {
  paper: Zotero.Item;
  attachment: Zotero.Item | null;
} {
  try {
    if (item.isAttachment?.()) {
      const parent = item.parentItem;
      if (parent && !parent.deleted && parent.isRegularItem?.()) {
        return { paper: parent, attachment: item };
      }
      return { paper: item, attachment: item };
    }
    if (item.isNote?.() && item.parentItem && !item.parentItem.deleted) {
      return resolveRegularParentItem(item.parentItem);
    }
  } catch {
    // Fall through
  }
  return { paper: item, attachment: null };
}

function extractCitekeyFromExtra(extra: string): string | undefined {
  if (!extra) return undefined;
  const m = extra.match(/^\s*Citation Key:\s*([^\r\n]+)/im);
  return m?.[1]?.trim() || undefined;
}

function formatAuthorsList(item: Zotero.Item): string[] {
  try {
    const creators = item.getCreators?.() ?? [];
    return creators
      .map((c) => {
        const last = String(c.lastName ?? "").trim();
        const first = String(c.firstName ?? "").trim();
        if (last && first) return `${first} ${last}`;
        return last || first || String((c as { name?: string }).name ?? "").trim();
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function extractYearString(item: Zotero.Item): string | undefined {
  try {
    const raw = String(item.getField?.("date") ?? "");
    const m = raw.match(/\b(19|20)\d{2}\b/);
    return m?.[0];
  } catch {
    return undefined;
  }
}

function getVenueString(item: Zotero.Item): string | undefined {
  const fields = [
    "publicationTitle",
    "proceedingsTitle",
    "conferenceName",
    "bookTitle",
    "repository",
    "publisher",
  ];
  for (const field of fields) {
    try {
      const val = String(item.getField?.(field) ?? "").trim();
      if (val) return val;
    } catch {
      // Ignore unsupported field for this itemType
    }
  }
  return undefined;
}

function buildCompactItemMetadataObject(item: Zotero.Item): Record<string, unknown> {
  const { paper } = resolveRegularParentItem(item);
  const title = String(paper.getField?.("title") ?? "").trim() || "Untitled";
  const authors = formatAuthorsList(paper);
  const year = extractYearString(paper);
  const venue = getVenueString(paper);
  const doi = String(paper.getField?.("DOI") ?? "").trim() || undefined;
  const url = String(paper.getField?.("url") ?? "").trim() || undefined;
  const extra = String(paper.getField?.("extra") ?? "");
  const citekey = extractCitekeyFromExtra(extra);
  const abstractRaw = String(paper.getField?.("abstractNote") ?? "").trim();
  const abstract =
    abstractRaw.length > 1400 ? `${abstractRaw.slice(0, 1400)}…` : abstractRaw || undefined;
  const tags = (paper.getTags?.() ?? [])
    .map((t) => String(t?.tag ?? "").trim())
    .filter((tag) => Boolean(tag) && !tag.startsWith("_ai_"));
  const itemType =
    typeof (paper as Zotero.Item & { itemType?: string }).itemType === "string"
      ? (paper as Zotero.Item & { itemType?: string }).itemType
      : undefined;

  return {
    itemKey: paper.key,
    ...(citekey ? { citekey } : {}),
    title,
    ...(authors.length > 0 ? { authors: authors.slice(0, 12) } : {}),
    ...(year ? { year } : {}),
    ...(venue ? { venue } : {}),
    ...(itemType ? { itemType } : {}),
    ...(doi ? { doi } : {}),
    ...(url ? { url } : {}),
    ...(tags.length > 0 ? { tags: tags.slice(0, 15) } : {}),
    ...(abstract ? { abstract } : {}),
  };
}

async function formatActivePaperMetaBlock(
  context: ReadingContextSnapshot,
): Promise<{ text: string; target?: { itemKey: string; libraryID?: number } }> {
  if (!context.itemKey || typeof Zotero === "undefined") {
    if (!context.title) return { text: "" };
    const fallbackLines = [
      `Title: ${context.title}`,
      ...(context.authorsSummary ? [`Authors: ${context.authorsSummary}`] : []),
      ...(context.year ? [`Year: ${context.year}`] : []),
    ];
    return { text: fallbackLines.join("\n") };
  }

  try {
    const libId = context.libraryID ?? Zotero.Libraries.userLibraryID;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libId, context.itemKey);
    if (!item || item.deleted) {
      return { text: context.title ? `Title: ${context.title}` : "" };
    }
    const meta = buildCompactItemMetadataObject(item);
    const lines: string[] = [`Title: ${String(meta.title ?? "Untitled")}`];
    if (Array.isArray(meta.authors) && meta.authors.length > 0) {
      lines.push(`Authors: ${(meta.authors as string[]).join(", ")}`);
    }
    if (meta.year) lines.push(`Year: ${String(meta.year)}`);
    if (meta.venue) lines.push(`Venue: ${String(meta.venue)}`);
    if (meta.itemType) lines.push(`Type: ${String(meta.itemType)}`);
    if (meta.citekey) lines.push(`Citekey: ${String(meta.citekey)}`);
    if (meta.doi) lines.push(`DOI: ${String(meta.doi)}`);
    if (meta.url) lines.push(`URL: ${String(meta.url)}`);
    if (Array.isArray(meta.tags) && meta.tags.length > 0) {
      lines.push(`Tags: ${(meta.tags as string[]).join(", ")}`);
    }
    if (meta.abstract) {
      lines.push(`Abstract: ${String(meta.abstract)}`);
    }
    return {
      text: lines.join("\n"),
      target: { itemKey: String(meta.itemKey ?? context.itemKey), libraryID: libId },
    };
  } catch (err) {
    logger.debug(`formatActivePaperMetaBlock failed: ${String(err)}`);
    return { text: context.title ? `Title: ${context.title}` : "" };
  }
}

function collectSelectedItemsJson(win: Window): {
  json: string;
  targets: Array<{ itemKey: string; libraryID?: number }>;
} {
  const zWin = win as ZoteroWindowWithPane;
  try {
    const rawSelected = zWin.ZoteroPane?.getSelectedItems?.() ?? [];
    if (rawSelected.length === 0) {
      return { json: "", targets: [] };
    }
    const seen = new Set<string>();
    const itemsOut: Array<Record<string, unknown>> = [];
    const targets: Array<{ itemKey: string; libraryID?: number }> = [];

    for (const raw of rawSelected) {
      if (!raw || raw.deleted) continue;
      const { paper } = resolveRegularParentItem(raw);
      if (!paper || paper.deleted || seen.has(paper.key)) continue;
      seen.add(paper.key);
      itemsOut.push(buildCompactItemMetadataObject(paper));
      targets.push({ itemKey: paper.key, libraryID: paper.libraryID });
      if (itemsOut.length >= 25) break;
    }

    return {
      json: itemsOut.length > 0 ? JSON.stringify(itemsOut, null, 2) : "",
      targets,
    };
  } catch (err) {
    logger.debug(`collectSelectedItemsJson failed: ${String(err)}`);
    return { json: "", targets: [] };
  }
}

export function readLivePdfReaderSelection(win: Window): string {
  const zWin = win as ZoteroWindowWithPane;
  try {
    const tabId = zWin.Zotero_Tabs?.selectedID;
    const activeTab = zWin.Zotero_Tabs?._tabs?.find((t) => t.id === tabId);
    if (!tabId || activeTab?.type !== "reader" || typeof Zotero === "undefined") {
      return "";
    }
    const reader = Zotero.Reader.getByTabID(tabId) as ZoteroReaderCompat | undefined;
    const viewerWin = getReaderPdfViewerWindow(reader);
    const sel = viewerWin?.getSelection?.()?.toString?.() ?? "";
    return sel.trim();
  } catch {
    return "";
  }
}

type ZoteroAnnotationItemCompat = Zotero.Item;

function parseAnnotationPageNumber(ann: ZoteroAnnotationItemCompat): number | null {
  try {
    if (typeof ann.annotationPosition === "string" && ann.annotationPosition.trim()) {
      const pos = JSON.parse(ann.annotationPosition) as { pageIndex?: number };
      if (typeof pos.pageIndex === "number" && Number.isFinite(pos.pageIndex)) {
        return pos.pageIndex + 1;
      }
    }
  } catch {
    // Fall back to pageLabel
  }
  if (typeof ann.annotationPageLabel === "string" && /^\d+$/.test(ann.annotationPageLabel.trim())) {
    return Number(ann.annotationPageLabel.trim());
  }
  return null;
}

function formatAnnotationLine(ann: ZoteroAnnotationItemCompat): string {
  const pageNum = parseAnnotationPageNumber(ann);
  const pageBadge = pageNum ? `[p. ${pageNum}]` : ann.annotationPageLabel ? `[p. ${ann.annotationPageLabel}]` : "[p. ?]";
  const color = ann.annotationColor ? ` (${ann.annotationColor})` : "";
  const quote = String(ann.annotationText ?? "").replace(/\s+/g, " ").trim();
  const comment = String(ann.annotationComment ?? "").replace(/\s+/g, " ").trim();
  const parts: string[] = [`- ${pageBadge}${color}`];
  if (quote) parts.push(`"${quote}"`);
  if (comment) parts.push(`— Comment: ${comment}`);
  return parts.join(" ");
}

async function collectActivePdfAnnotations(
  win: Window,
  context: ReadingContextSnapshot,
  wantSelected: boolean,
  wantAll: boolean,
): Promise<{
  selectedText: string;
  allText: string;
  target?: { itemKey: string; libraryID?: number };
}> {
  if (typeof Zotero === "undefined") {
    return { selectedText: "", allText: "" };
  }
  try {
    const libId = context.libraryID ?? Zotero.Libraries.userLibraryID;
    let attachment: Zotero.Item | null = null;
    if (context.attachmentKey) {
      const att = await Zotero.Items.getByLibraryAndKeyAsync(libId, context.attachmentKey);
      if (att && !att.deleted) attachment = att;
    } else if (context.itemKey) {
      const paper = await Zotero.Items.getByLibraryAndKeyAsync(libId, context.itemKey);
      if (paper && !paper.deleted) {
        const attIds = paper.getAttachments?.(false) ?? [];
        for (const aid of attIds) {
          const att = Zotero.Items.get(aid);
          if (att && !att.deleted && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
            attachment = att;
            break;
          }
        }
      }
    }
    if (!attachment) {
      return { selectedText: "", allText: "" };
    }

    const getAnnotationsFn = (attachment as Zotero.Item & { getAnnotations?: () => ZoteroAnnotationItemCompat[] })
      .getAnnotations;
    const rawAnnotations: ZoteroAnnotationItemCompat[] =
      typeof getAnnotationsFn === "function" ? getAnnotationsFn.call(attachment) ?? [] : [];
    const sorted = [...rawAnnotations]
      .filter((a) => Boolean(a && !a.deleted))
      .sort((a, b) =>
        String(a.annotationSortIndex ?? "").localeCompare(String(b.annotationSortIndex ?? "")),
      );

    let selectedText = "";
    if (wantSelected) {
      const selectedSnapshots = getReaderSelectedAnnotations(win, null, attachment);
      if (selectedSnapshots.length > 0) {
        selectedText = formatSelectedAnnotationsBlock(selectedSnapshots);
      }
    }

    const allText =
      wantAll && sorted.length > 0 ? sorted.slice(0, 120).map(formatAnnotationLine).join("\n") : "";

    return {
      selectedText,
      allText,
      target: context.itemKey
        ? { itemKey: context.itemKey, libraryID: libId }
        : { itemKey: attachment.key, libraryID: libId },
    };
  } catch (err) {
    logger.debug(`collectActivePdfAnnotations failed: ${String(err)}`);
    return { selectedText: "", allText: "" };
  }
}

export function readOsClipboardTextSafe(win: Window): { text: string; redacted: boolean } {
  const scrubbed = readOsClipboardTextOnly(win);
  return { text: scrubbed.text, redacted: scrubbed.secretsRedacted };
}

export function collectActiveNoteEditorContext(win: Window): {
  noteSelection: string;
  noteBeforeCursor: string;
  target?: { itemKey: string; libraryID?: number };
} {
  let noteSelection = "";
  let noteBeforeCursor = "";
  let target: { itemKey: string; libraryID?: number } | undefined;

  try {
    // 1. Check Better Notes workspace if installed (non-throwing, degrades cleanly when absent)
    const bn = (typeof Zotero !== "undefined"
      ? (Zotero as unknown as { BetterNotes?: BetterNotesGlobalCompat }).BetterNotes
      : undefined);
    const bnMainId = bn?.data?.workspace?.mainId;
    if (typeof bnMainId === "number" && typeof Zotero !== "undefined") {
      const bnItem = Zotero.Items.get(bnMainId);
      if (bnItem && !bnItem.deleted) {
        const { paper } = resolveRegularParentItem(bnItem);
        target = { itemKey: paper.key, libraryID: paper.libraryID };
      }
    }

    // 2. Inspect active ProseMirror / contenteditable note editor across main window or Better Notes window
    const candidateWindows: Window[] = [win];
    if (bn?.data?.workspace?.window && bn.data.workspace.window !== win) {
      candidateWindows.push(bn.data.workspace.window);
    }

    const inspectDocForNote = (doc: Document | null | undefined): boolean => {
      if (!doc) return false;
      const prose = doc.querySelector<HTMLElement>(".ProseMirror, .primary-editor .ProseMirror");
      if (prose) {
        const sel = doc.defaultView?.getSelection?.();
        if (sel && sel.rangeCount > 0 && prose.contains(sel.anchorNode)) {
          const selectedStr = sel.toString().trim();
          if (selectedStr) {
            noteSelection = selectedStr;
          }
          try {
            const beforeRange = doc.createRange();
            beforeRange.selectNodeContents(prose);
            beforeRange.setEnd(sel.anchorNode!, sel.anchorOffset);
            const beforeStr = beforeRange.toString().trim();
            if (beforeStr) {
              noteBeforeCursor = beforeStr.slice(-16_000);
            }
          } catch {
            // Non-fatal range boundary fallback
          }
          return Boolean(noteSelection || noteBeforeCursor);
        }
        const fullText = (prose.innerText || prose.textContent || "").trim();
        if (fullText) {
          noteBeforeCursor = fullText.slice(-16_000);
          return true;
        }
      }
      // Recurse one level into note-editor iframes
      const frames = doc.querySelectorAll<HTMLIFrameElement>(
        "iframe, browser[type='content']",
      );
      for (let i = 0; i < Math.min(frames.length, 16); i += 1) {
        try {
          const fDoc = frames[i]?.contentDocument;
          if (fDoc && inspectDocForNote(fDoc)) {
            return true;
          }
        } catch {
          // Cross-origin or unloaded frame
        }
      }
      return false;
    };

    for (const cw of candidateWindows) {
      if (inspectDocForNote(cw.document)) break;
    }

    // 3. Also check if ZoteroPane currently has a note selected so privacy checks its parent
    if (!target) {
      const zWin = win as ZoteroWindowWithPane;
      const selected = zWin.ZoteroPane?.getSelectedItems?.() ?? [];
      const firstNote = selected.find((it) => it && !it.deleted && it.isNote?.());
      if (firstNote) {
        const { paper } = resolveRegularParentItem(firstNote);
        target = { itemKey: paper.key, libraryID: paper.libraryID };
      }
    }
  } catch (err) {
    logger.debug(`collectActiveNoteEditorContext failed: ${String(err)}`);
  }

  return { noteSelection, noteBeforeCursor, target };
}

export function extractLastAssistantReplyText(messages: readonly LlmChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || m.role !== "assistant") continue;
    const text = m.parts
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

/**
 * Strips leading `/skill-trigger` command tokens when resolving `{{user_input}}` so skills
 * receive the clean user prompt text (or empty string if the user ran the skill with no extra text).
 */
export function cleanUserInputForTemplate(
  rawUserText: string,
  activeSkills: readonly PrismSkill[],
): string {
  let out = rawUserText.trim();
  if (!out) return "";
  for (const skill of activeSkills) {
    const esc = skill.trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`^${esc}\\b\\s*`, "i"), "").trim();
  }
  if (/^Run\s+\/[a-z0-9_-]+(?:\s+\/[a-z0-9_-]+)*$/i.test(out)) {
    return "";
  }
  return out;
}

/**
 * Pre-collects Zotero item keys that will be read by active skills' template variables
 * (`{{selected_items_json}}`, `{{note_selection}}`, `{{note_before_cursor}}`, `{{active_paper_meta}}`,
 * `{{selected_annotations}}`, `{{all_annotations}}`) BEFORE cloud privacy verification (`NFR-8`).
 */
export function previewSkillPrivacyItemTargets(
  win: Window,
  activeSkills: readonly PrismSkill[],
  context: ReadingContextSnapshot,
): Array<{ itemKey: string; libraryID?: number }> {
  if (activeSkills.length === 0) return [];
  const referenced = new Set<SkillTemplateVariableName>();
  for (const skill of activeSkills) {
    for (const v of extractReferencedTemplateVariables(skill.instructions)) {
      referenced.add(v);
    }
  }
  if (referenced.size === 0) return [];

  const targets: Array<{ itemKey: string; libraryID?: number }> = [];
  const seen = new Set<string>();
  const addTarget = (t?: { itemKey: string; libraryID?: number }) => {
    if (!t?.itemKey || seen.has(t.itemKey)) return;
    seen.add(t.itemKey);
    targets.push(t);
  };

  if (
    referenced.has("active_paper_meta") ||
    referenced.has("selected_annotations") ||
    referenced.has("all_annotations")
  ) {
    if (context.itemKey) {
      addTarget({ itemKey: context.itemKey, libraryID: context.libraryID });
    } else if (context.attachmentKey) {
      addTarget({ itemKey: context.attachmentKey, libraryID: context.libraryID });
    }
  }
  if (referenced.has("selected_items_json")) {
    const { targets: selTargets } = collectSelectedItemsJson(win);
    for (const t of selTargets) addTarget(t);
  }
  if (referenced.has("note_selection") || referenced.has("note_before_cursor")) {
    const noteRes = collectActiveNoteEditorContext(win);
    addTarget(noteRes.target);
  }
  return targets;
}

/**
 * Collects ONLY the declarative template variable values referenced by `activeSkills` (`FR-47.2`).
 */
export async function collectSkillTemplateContext(params: {
  win: Window;
  activeSkills: readonly PrismSkill[];
  context: ReadingContextSnapshot;
  localeLabel: string;
  lastUserText: string;
  messages: readonly LlmChatMessage[];
  attachedQuotes: readonly AttachedQuoteItem[];
}): Promise<CollectedSkillTemplateContext> {
  const referencedSet = new Set<SkillTemplateVariableName>();
  for (const skill of params.activeSkills) {
    for (const v of extractReferencedTemplateVariables(skill.instructions)) {
      referencedSet.add(v);
    }
  }
  const referencedVariables = Array.from(referencedSet);
  if (referencedVariables.length === 0) {
    return {
      values: {},
      referencedVariables: [],
      privacyItemTargets: [],
      clipboardRedacted: false,
    };
  }

  const values: SkillTemplateContext = {};
  const privacyItemTargets: Array<{ itemKey: string; libraryID?: number }> = [];
  const seenPrivacyKeys = new Set<string>();
  const addPrivacyTarget = (t?: { itemKey: string; libraryID?: number }) => {
    if (!t?.itemKey || seenPrivacyKeys.has(t.itemKey)) return;
    seenPrivacyKeys.add(t.itemKey);
    privacyItemTargets.push(t);
  };
  let clipboardRedacted = false;

  if (referencedSet.has("user_input")) {
    values.user_input = cleanUserInputForTemplate(params.lastUserText, params.activeSkills);
  }
  if (referencedSet.has("locale")) {
    values.locale = params.localeLabel;
  }
  if (referencedSet.has("last_reply")) {
    values.last_reply = extractLastAssistantReplyText(params.messages);
  }
  if (referencedSet.has("active_paper_meta")) {
    const res = await formatActivePaperMetaBlock(params.context);
    values.active_paper_meta = res.text;
    addPrivacyTarget(res.target);
  }
  if (referencedSet.has("pdf_selection")) {
    const quoteJoined = params.attachedQuotes
      .map((q) => q.text.trim())
      .filter(Boolean)
      .join("\n\n");
    values.pdf_selection =
      quoteJoined || params.context.selectedText?.trim() || readLivePdfReaderSelection(params.win);
  }
  if (referencedSet.has("selected_annotations") || referencedSet.has("all_annotations")) {
    const ann = await collectActivePdfAnnotations(
      params.win,
      params.context,
      referencedSet.has("selected_annotations"),
      referencedSet.has("all_annotations"),
    );
    if (referencedSet.has("selected_annotations")) {
      values.selected_annotations = ann.selectedText;
    }
    if (referencedSet.has("all_annotations")) {
      values.all_annotations = ann.allText;
    }
    addPrivacyTarget(ann.target);
  }
  if (referencedSet.has("selected_items_json")) {
    const sel = collectSelectedItemsJson(params.win);
    values.selected_items_json = sel.json;
    for (const t of sel.targets) addPrivacyTarget(t);
  }
  if (referencedSet.has("note_selection") || referencedSet.has("note_before_cursor")) {
    const noteRes = collectActiveNoteEditorContext(params.win);
    if (referencedSet.has("note_selection")) {
      values.note_selection = noteRes.noteSelection;
    }
    if (referencedSet.has("note_before_cursor")) {
      values.note_before_cursor = noteRes.noteBeforeCursor;
    }
    addPrivacyTarget(noteRes.target);
  }
  if (referencedSet.has("clipboard")) {
    const clip = readOsClipboardTextSafe(params.win);
    values.clipboard = clip.text;
    clipboardRedacted = clip.redacted;
  }

  return {
    values,
    referencedVariables,
    privacyItemTargets,
    clipboardRedacted,
  };
}
