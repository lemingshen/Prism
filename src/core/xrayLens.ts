/**
 * Pure TypeScript core engine for Epic 24 — Interactive Equation & Figure "X-Ray" Lens
 * (`FR-24.1`, `FR-24.2`, `FR-24.3`, `FR-24.4`).
 *
 * Responsibilities:
 * - Build targeted preceding-page notation & figure context bundles from extracted PDF pages
 * - Construct structured Vision + Text-Fallback X-Ray prompts returning clean JSON
 * - Resiliently parse JSON (including LaTeX backslash recovery) and validate/ground every symbol
 *   definition and figure callout against real PDF page text using Prism's 4-pass matcher
 * - Sanitize `XRayAnalysisPayload` for conflict-free Zotero sync (never storing raw base64 in JSON)
 * - Export X-Ray cards to clean Markdown & generate ready-to-run Python simulation prompts
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import { matchQuoteToTextSpans, type TextLayerSpan } from "./pdfHighlightMatch";
import type {
  CitationAnchor,
  LlmChatMessage,
  XRayAnalysisPayload,
  XRayCalloutPin,
  XRayDerivationStep,
  XRayKind,
  XRaySymbolDefinition,
} from "./types";
import { createUuid } from "./uiHelpers";

export interface XRayPageTextInput {
  pageNumber: number;
  pageIndex: number;
  sectionTitle?: string;
  text: string;
}

const MAX_SYMBOLS = 16;
const MAX_CALLOUTS = 10;
const MAX_DERIVATION_STEPS = 8;
const MAX_XRAY_CONTEXT_CHARS = 28_000;

const DEFINITION_CUE_RE =
  /\b(?:where|denotes?|represents?|defined\s+as|stands?\s+for|refers?\s+to|let\s+[a-z\\]|is\s+(?:the|a|an)\s+|parameter|hyperparameter|weight|matrix|vector|tensor|scalar|loss|objective|distribution|equation|eq\.?\s*\(?[\d.]+\)?|figure|fig\.?\s*[\d.]+|architecture|module|block|layer|panel|subplot|curve|axis|ablation)\b|(?:其中|表示|代表|定义为|定義為|参数|參數|公式|图\s*\d+|圖\s*\d+|表わす|表す|定義|パラメータ|정의|나타내|매개변수)/i;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return (min + max) / 2;
  return Math.max(min, Math.min(max, value));
}

function cleanShortString(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.replace(/\r\n?/g, "\n").trim();
  if (!trimmed) return "";
  // Never allow raw data-URL base64 blobs inside persisted JSON fields
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(trimmed)) return "";
  return trimmed.length <= maxLen ? trimmed : `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Restores accidental JSON escape collisions inside LaTeX strings (e.g., `\theta` parsed as
 * `<TAB>heta`, `\frac` parsed as `<FF>rac`, `\beta` parsed as `<BS>eta`, `\nabla` as `<NL>abla`,
 * `\rho` as `<CR>ho`) and strips outer `$` / `$$` wrappers cleanly.
 */
export function normalizeExtractedLatex(raw: string): string {
  if (!raw) return "";
  let s = raw
    .replace(/\t(?=(?:heta|ext|au|imes|ilde|o\b|riangle|op|anh|an\b|hicksim|iny|extbf|extit|extrm|extsf|exttt|stackrel))/g, "\\t")
    .replace(/\f(?=(?:rac|orall|lat|rown))/g, "\\f")
    .replace(/\r(?=(?:ho|ight|m\b|angle|ceil|floor|atio))/g, "\\r")
    .trim();

  if (s.includes("\b")) {
    s = s
      .split("\b")
      .reduce((acc, part, idx) => {
        if (idx === 0) return part;
        return /^(?:eta|ar|oldsymbol|inom|ig|egin|m\b|ot|oxed|ullet|ackslash)/.test(part)
          ? `${acc}\\b${part}`
          : `${acc}\b${part}`;
      }, "");
  }

  // Strip surrounding $$...$$ or $...$ or \[...\] or \(...\)
  if (s.startsWith("$$") && s.endsWith("$$") && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith("$") && s.endsWith("$") && s.length > 2 && !s.slice(1, -1).includes("$")) {
    s = s.slice(1, -1).trim();
  } else if (s.startsWith("\\[") && s.endsWith("\\]") && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith("\\(") && s.endsWith("\\)") && s.length > 4) {
    s = s.slice(2, -2).trim();
  }

  return s.trim();
}

function sanitizeCitationAnchor(raw: unknown): CitationAnchor | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const c = raw as Record<string, unknown>;
  const itemKey = cleanShortString(c.itemKey, 64);
  const paperTitle = cleanShortString(c.paperTitle, 240);
  const pageNumber =
    typeof c.pageNumber === "number" && Number.isFinite(c.pageNumber) && c.pageNumber >= 1
      ? Math.round(c.pageNumber)
      : undefined;
  if (!itemKey || !pageNumber) return undefined;
  return {
    id: cleanShortString(c.id, 32) || `p${pageNumber}`,
    itemKey,
    attachmentKey: cleanShortString(c.attachmentKey, 64) || undefined,
    paperTitle: paperTitle || "Paper",
    authorYear: cleanShortString(c.authorYear, 80) || undefined,
    pageNumber,
    pageIndex:
      typeof c.pageIndex === "number" && Number.isFinite(c.pageIndex) && c.pageIndex >= 0
        ? Math.round(c.pageIndex)
        : Math.max(0, pageNumber - 1),
    quoteSnippet: cleanShortString(c.quoteSnippet, 360),
    sectionTitle: cleanShortString(c.sectionTitle, 120) || undefined,
  };
}

/**
 * Validates and sanitizes an untrusted `XRayAnalysisPayload` for safe persistence inside
 * `PaperChatStore` and conflict-free cross-device sync (`FR-24.1` & `FR-24.2`).
 */
export function sanitizeXRayPayload(raw: unknown): XRayAnalysisPayload | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const kind: XRayKind = obj.kind === "figure" ? "figure" : "equation";
  const title = cleanShortString(obj.title, 220);
  const summary = cleanShortString(obj.summary, 1200);
  const intuition = cleanShortString(obj.intuition, 1600);
  if (!title && !summary && !intuition) return undefined;

  const symbols: XRaySymbolDefinition[] = [];
  if (Array.isArray(obj.symbols)) {
    for (let i = 0; i < obj.symbols.length && symbols.length < MAX_SYMBOLS; i += 1) {
      const sRaw = obj.symbols[i];
      if (!sRaw || typeof sRaw !== "object") continue;
      const s = sRaw as Record<string, unknown>;
      const rawSym = cleanShortString(s.symbol, 120);
      const cleanSym = normalizeExtractedLatex(rawSym) || rawSym;
      const name = cleanShortString(s.name, 140);
      const role = cleanShortString(s.role, 600);
      if (!cleanSym && !name) continue;
      const rawDisp = cleanShortString(s.displayLatex, 140);
      const displayLatex = rawDisp ? normalizeExtractedLatex(rawDisp) : undefined;
      const pageNumber =
        typeof s.pageNumber === "number" && Number.isFinite(s.pageNumber) && s.pageNumber >= 1
          ? Math.round(s.pageNumber)
          : undefined;
      symbols.push({
        id: cleanShortString(s.id, 48) || `sym-${symbols.length + 1}`,
        symbol: cleanSym || name,
        ...(displayLatex ? { displayLatex } : {}),
        name: name || cleanSym,
        role: role || name || cleanSym,
        ...(cleanShortString(s.mathType, 180)
          ? { mathType: cleanShortString(s.mathType, 180) }
          : {}),
        ...(pageNumber ? { pageNumber } : {}),
        ...(cleanShortString(s.quoteSnippet, 360)
          ? { quoteSnippet: cleanShortString(s.quoteSnippet, 360) }
          : {}),
        ...(s.verified === true ? { verified: true } : {}),
        ...(sanitizeCitationAnchor(s.citation) ? { citation: sanitizeCitationAnchor(s.citation) } : {}),
      });
    }
  }

  const callouts: XRayCalloutPin[] = [];
  if (Array.isArray(obj.callouts)) {
    for (let i = 0; i < obj.callouts.length && callouts.length < MAX_CALLOUTS; i += 1) {
      const cRaw = obj.callouts[i];
      if (!cRaw || typeof cRaw !== "object") continue;
      const c = cRaw as Record<string, unknown>;
      const label = cleanShortString(c.label, 160);
      const explanation = cleanShortString(c.explanation, 700);
      if (!label && !explanation) continue;
      const rawX = typeof c.x === "number" ? c.x : Number(c.x);
      const rawY = typeof c.y === "number" ? c.y : Number(c.y);
      // Accept either normalized [0..1] (tolerating mild overshoot like 1.05..1.5) or [0..100] percent coordinates
      const isPercentScale = (rawX > 2 && rawX <= 100) || (rawY > 2 && rawY <= 100);
      const normX = isPercentScale && rawX >= 0 && rawX <= 100 ? rawX / 100 : rawX;
      const normY = isPercentScale && rawY >= 0 && rawY <= 100 ? rawY / 100 : rawY;
      const pageNumber =
        typeof c.pageNumber === "number" && Number.isFinite(c.pageNumber) && c.pageNumber >= 1
          ? Math.round(c.pageNumber)
          : undefined;
      callouts.push({
        id: cleanShortString(c.id, 48) || `pin-${callouts.length + 1}`,
        number:
          typeof c.number === "number" && Number.isFinite(c.number) && c.number >= 1
            ? Math.round(c.number)
            : callouts.length + 1,
        x: Number(clamp(normX, 0.03, 0.97).toFixed(4)),
        y: Number(clamp(normY, 0.03, 0.97).toFixed(4)),
        label: label || `Region ${callouts.length + 1}`,
        explanation: explanation || label,
        ...(pageNumber ? { pageNumber } : {}),
        ...(cleanShortString(c.quoteSnippet, 360)
          ? { quoteSnippet: cleanShortString(c.quoteSnippet, 360) }
          : {}),
        ...(c.verified === true ? { verified: true } : {}),
        ...(sanitizeCitationAnchor(c.citation) ? { citation: sanitizeCitationAnchor(c.citation) } : {}),
      });
    }
  }

  const derivationSteps: XRayDerivationStep[] = [];
  if (Array.isArray(obj.derivationSteps)) {
    for (
      let i = 0;
      i < obj.derivationSteps.length && derivationSteps.length < MAX_DERIVATION_STEPS;
      i += 1
    ) {
      const dRaw = obj.derivationSteps[i];
      if (!dRaw || typeof dRaw !== "object") continue;
      const d = dRaw as Record<string, unknown>;
      const stepTitle = cleanShortString(d.title, 180);
      const explanation = cleanShortString(d.explanation, 800);
      if (!stepTitle && !explanation) continue;
      const stepLatex = cleanShortString(d.latex, 800);
      derivationSteps.push({
        step:
          typeof d.step === "number" && Number.isFinite(d.step) && d.step >= 1
            ? Math.round(d.step)
            : derivationSteps.length + 1,
        title: stepTitle || `Step ${derivationSteps.length + 1}`,
        explanation: explanation || stepTitle,
        ...(stepLatex ? { latex: normalizeExtractedLatex(stepLatex) } : {}),
      });
    }
  }

  const verificationRefs: CitationAnchor[] = [];
  const seenRefKeys = new Set<string>();
  const pushRef = (anchor: CitationAnchor | undefined) => {
    if (!anchor) return;
    const key = `${anchor.itemKey}:${anchor.pageNumber}:${(anchor.quoteSnippet ?? "").slice(0, 40)}`;
    if (seenRefKeys.has(key)) return;
    seenRefKeys.add(key);
    verificationRefs.push(anchor);
  };
  if (Array.isArray(obj.verificationRefs)) {
    for (const r of obj.verificationRefs) {
      pushRef(sanitizeCitationAnchor(r));
    }
  }
  for (const sym of symbols) pushRef(sym.citation);
  for (const pin of callouts) pushRef(pin.citation);

  let pdfCropRef: XRayAnalysisPayload["pdfCropRef"];
  if (obj.pdfCropRef && typeof obj.pdfCropRef === "object") {
    const cr = obj.pdfCropRef as Record<string, unknown>;
    const attKey = cleanShortString(cr.attachmentKey, 64);
    const pIdx =
      typeof cr.pageIndex === "number" && Number.isFinite(cr.pageIndex) && cr.pageIndex >= 0
        ? Math.round(cr.pageIndex)
        : undefined;
    const rect =
      Array.isArray(cr.rect) && cr.rect.length === 4 && cr.rect.every((n) => typeof n === "number")
        ? ([cr.rect[0]!, cr.rect[1]!, cr.rect[2]!, cr.rect[3]!] as [number, number, number, number])
        : undefined;
    if (attKey && pIdx !== undefined && rect) {
      pdfCropRef = { attachmentKey: attKey, pageIndex: pIdx, rect };
    }
  }

  const rawLatex = cleanShortString(obj.latex, 2400);
  const latex = rawLatex ? normalizeExtractedLatex(rawLatex) : undefined;
  const sourcePageNumber =
    typeof obj.sourcePageNumber === "number" &&
    Number.isFinite(obj.sourcePageNumber) &&
    obj.sourcePageNumber >= 1
      ? Math.round(obj.sourcePageNumber)
      : undefined;

  return {
    id: cleanShortString(obj.id, 64) || `xray-${createUuid().slice(0, 10)}`,
    kind,
    title: title || (kind === "equation" ? "Equation X-Ray" : "Figure X-Ray"),
    ...(sourcePageNumber ? { sourcePageNumber } : {}),
    ...(cleanShortString(obj.itemKey, 64) ? { itemKey: cleanShortString(obj.itemKey, 64) } : {}),
    ...(cleanShortString(obj.attachmentKey, 64)
      ? { attachmentKey: cleanShortString(obj.attachmentKey, 64) }
      : {}),
    ...(cleanShortString(obj.paperTitle, 260)
      ? { paperTitle: cleanShortString(obj.paperTitle, 260) }
      : {}),
    ...(cleanShortString(obj.authorYear, 96)
      ? { authorYear: cleanShortString(obj.authorYear, 96) }
      : {}),
    ...(cleanShortString(obj.imageAssetId, 96)
      ? { imageAssetId: cleanShortString(obj.imageAssetId, 96) }
      : {}),
    ...(cleanShortString(obj.imageMimeType, 64)
      ? { imageMimeType: cleanShortString(obj.imageMimeType, 64) }
      : {}),
    ...(pdfCropRef ? { pdfCropRef } : {}),
    ...(latex ? { latex } : {}),
    summary: summary || intuition,
    intuition: intuition || summary,
    ...(cleanShortString(obj.whatBreaksIfRemoved, 900)
      ? { whatBreaksIfRemoved: cleanShortString(obj.whatBreaksIfRemoved, 900) }
      : {}),
    symbols,
    ...(derivationSteps.length > 0 ? { derivationSteps } : {}),
    callouts,
    verificationRefs,
    ...(cleanShortString(obj.simulationPrompt, 800)
      ? { simulationPrompt: cleanShortString(obj.simulationPrompt, 800) }
      : {}),
    ...(typeof obj.canSimulateInPython === "boolean"
      ? { canSimulateInPython: obj.canSimulateInPython }
      : {}),
    mode: obj.mode === "text-fallback" ? "text-fallback" : "vision",
    ...(cleanShortString(obj.model, 120) ? { model: cleanShortString(obj.model, 120) } : {}),
    ...(cleanShortString(obj.providerName, 120)
      ? { providerName: cleanShortString(obj.providerName, 120) }
      : {}),
    createdAt:
      typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt)
        ? obj.createdAt
        : Date.now(),
  };
}

/**
 * Builds a targeted PDF context string prioritizing the source page, immediately adjacent pages,
 * and symbol/figure definition excerpts from ALL preceding pages (`1 .. sourcePageNumber`) so the
 * X-Ray analyzer can trace earlier variable introductions accurately (`FR-24.1`).
 */
export function extractPriorContextForXRay(
  pages: readonly XRayPageTextInput[],
  options?: {
    sourcePageNumber?: number;
    selectedText?: string;
    userPrompt?: string;
    maxChars?: number;
  },
): {
  contextText: string;
  includedPages: number[];
} {
  if (!pages.length) {
    return { contextText: "", includedPages: [] };
  }

  const maxChars = Math.max(4_000, options?.maxChars ?? MAX_XRAY_CONTEXT_CHARS);
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const srcPage =
    options?.sourcePageNumber && options.sourcePageNumber >= 1
      ? options.sourcePageNumber
      : undefined;

  // Extract informative query tokens from userPrompt / selectedText to boost matching paragraphs
  const hintSource = `${options?.selectedText ?? ""} ${options?.userPrompt ?? ""}`.toLowerCase();
  const hintTokens = Array.from(
    new Set(
      hintSource
        .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3),
    ),
  ).slice(0, 16);

  interface PageSlice {
    pageNumber: number;
    sectionTitle?: string;
    text: string;
    priority: number;
  }

  const slices: PageSlice[] = [];
  for (const page of sorted) {
    const cleanText = page.text.replace(/\r\n?/g, "\n").trim();
    if (!cleanText) continue;

    if (srcPage !== undefined) {
      if (page.pageNumber === srcPage) {
        slices.push({
          pageNumber: page.pageNumber,
          sectionTitle: page.sectionTitle,
          text: cleanText.slice(0, 6_000),
          priority: 100,
        });
        continue;
      }
      if (page.pageNumber === srcPage - 1) {
        slices.push({
          pageNumber: page.pageNumber,
          sectionTitle: page.sectionTitle,
          text: cleanText.slice(0, 4_200),
          priority: 90,
        });
        continue;
      }
      if (page.pageNumber === srcPage + 1) {
        slices.push({
          pageNumber: page.pageNumber,
          sectionTitle: page.sectionTitle,
          text: cleanText.slice(0, 3_000),
          priority: 70,
        });
        continue;
      }
    }

    // Preceding pages (or all pages when sourcePageNumber is unknown): prioritize paragraphs defining notation/modules
    const isPreceding = srcPage === undefined || page.pageNumber < srcPage;
    const paragraphs = cleanText
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const scoredParas = paragraphs.map((p, idx) => {
      let score = isPreceding ? 20 : 6;
      if (DEFINITION_CUE_RE.test(p)) score += 35;
      if (/[=∈∑∏∫≤≥α-ωΑ-Ω\\_]/.test(p)) score += 18;
      if (hintTokens.length > 0) {
        const lower = p.toLowerCase();
        for (const tok of hintTokens) {
          if (lower.includes(tok)) score += 14;
        }
      }
      // Slightly prefer earlier pages for first-introduction notation sections
      if (isPreceding) score += Math.max(0, 10 - page.pageNumber * 0.5);
      return { p, idx, score };
    });

    scoredParas.sort((a, b) => b.score - a.score);
    const chosen: Array<{ p: string; idx: number }> = [];
    let paraChars = 0;
    const pageBudget = isPreceding ? 2_800 : 1_400;
    for (const item of scoredParas) {
      if (paraChars + item.p.length > pageBudget && chosen.length > 0) break;
      chosen.push({ p: item.p, idx: item.idx });
      paraChars += item.p.length + 2;
    }
    chosen.sort((a, b) => a.idx - b.idx);
    const excerpt = chosen.map((c) => c.p).join("\n\n").slice(0, pageBudget);
    if (excerpt) {
      slices.push({
        pageNumber: page.pageNumber,
        sectionTitle: page.sectionTitle,
        text: excerpt,
        priority: isPreceding ? 60 + Math.max(0, 10 - page.pageNumber * 0.3) : 25,
      });
    }
  }

  // Select top priority slices within maxChars, then re-order chronologically by pageNumber
  slices.sort((a, b) => b.priority - a.priority);
  const selected: PageSlice[] = [];
  let totalChars = 0;
  for (const sl of slices) {
    const header = `[Page ${sl.pageNumber}${sl.sectionTitle ? ` — ${sl.sectionTitle}` : ""}]\n`;
    const blockLen = header.length + sl.text.length + 2;
    if (totalChars + blockLen > maxChars) {
      const remaining = maxChars - totalChars - header.length - 2;
      if (remaining >= 400) {
        selected.push({ ...sl, text: `${sl.text.slice(0, remaining - 1).trimEnd()}…` });
      }
      break;
    }
    selected.push(sl);
    totalChars += blockLen;
  }

  selected.sort((a, b) => a.pageNumber - b.pageNumber);
  const blocks = selected.map(
    (s) => `[Page ${s.pageNumber}${s.sectionTitle ? ` — ${s.sectionTitle}` : ""}]\n${s.text}`,
  );
  return {
    contextText: blocks.join("\n\n"),
    includedPages: selected.map((s) => s.pageNumber),
  };
}

/**
 * Constructs multimodal (Vision) or text-only fallback `LlmChatMessage[]` for Equation & Figure
 * X-Ray Lens analysis (`FR-24.1` & `FR-24.3`).
 */
export function buildXRayAnalysisMessages(input: {
  kindHint?: "auto" | XRayKind;
  image?: { mimeType: string; dataBase64: string };
  selectedText?: string;
  userPrompt?: string;
  sourcePageNumber?: number;
  paperTitle?: string;
  authorYear?: string;
  priorContextText?: string;
  responseLanguageInstruction?: string;
}): LlmChatMessage[] {
  const isVision = Boolean(input.image?.dataBase64);
  const kindRule =
    input.kindHint === "equation"
      ? 'Set `"kind": "equation"`.'
      : input.kindHint === "figure"
        ? 'Set `"kind": "figure"`.'
        : 'Decide `"kind"`: use `"equation"` if the target is primarily a mathematical equation/formula/objective/algorithm block, or `"figure"` if it is an architecture diagram, flowchart, chart, plot, or multi-panel visual figure.';

  const systemLines: string[] = [
    "You are Prism's **Interactive Equation & Figure X-Ray Lens** — an expert STEM/ML/scientific visual & mathematical analyst.",
    "Return ONLY a single valid JSON object (no markdown fences or commentary outside the JSON).",
    "CRITICAL JSON RULE: Escape every LaTeX backslash as a double backslash (`\\\\alpha`, `\\\\frac{a}{b}`, `\\\\mathbb{R}`, `\\\\theta`) so `JSON.parse` succeeds cleanly without corrupting symbols.",
    kindRule,
    "",
    "Required JSON schema:",
    "{",
    '  "kind": "equation" | "figure",',
    '  "title": "Concise title (e.g., Eq. (4): KL-Regularized Objective or Figure 2: Cross-Attention Encoder)",',
    '  "latex": "Clean standalone KaTeX LaTeX WITHOUT outer $$ delimiters (required for equation mode; optional if figure contains a key formula)",',
    '  "summary": "1-2 sentence plain-language summary of what this equation or figure computes/shows",',
    '  "intuition": "Intuitive explanation of WHY this equation/term/architecture exists in the paper",',
    '  "whatBreaksIfRemoved": "Concrete counterfactual: what breaks, degrades, or becomes ill-posed if this term/component is removed",',
    '  "symbols": [',
    "    {",
    '      "symbol": "LaTeX token e.g. \\\\beta_t or \\\\mathcal{L}_{\\\\text{reg}}",',
    '      "displayLatex": "KaTeX-renderable LaTeX token",',
    '      "name": "Short human-readable name",',
    '      "role": "Plain-language role & intuition",',
    '      "mathType": "Dimensions, domain, units, or range when stated in the paper (omit if unknown)",',
    '      "pageNumber": 3,',
    '      "quoteSnippet": "Exact verbatim 8-28 word substring copied from [Page N] where this symbol is defined or first introduced"',
    "    }",
    "  ],",
    '  "derivationSteps": [',
    "    {",
    '      "step": 1,',
    '      "title": "Short step title",',
    '      "explanation": "Intuitive walkthrough of this transformation/step",',
    '      "latex": "Optional intermediate LaTeX expression"',
    "    }",
    "  ],",
    '  "callouts": [',
    "    {",
    '      "number": 1,',
    '      "x": 0.25,',
    '      "y": 0.42,',
    '      "label": "Module / subplot / curve / axis name",',
    '      "explanation": "What this region does or shows quantitatively",',
    '      "pageNumber": 4,',
    '      "quoteSnippet": "Exact verbatim 8-28 word substring copied from [Page N] discussing this component or trend"',
    "    }",
    "  ],",
    '  "canSimulateInPython": true,',
    '  "simulationPrompt": "Optional crisp prompt asking Prism Code Execution to run a small Python simulation/plot demonstrating this equation or quantitative trend"',
    "}",
    "",
    "Grounding & Coordinate Rules:",
    "- Search the `[Page N]` paper excerpts below (especially PRECEDING pages before the source page) to trace where every variable, Greek symbol, hyperparameter, or architectural module is FIRST introduced.",
    "- Every `quoteSnippet` MUST be copied verbatim from the provided `[Page N]` text so Prism can jump and flash-highlight the exact defining sentence in Zotero Reader.",
    "- For `equation` mode: extract ALL key symbols/operators (`3` to `12` symbols) and provide `2` to `5` intuitive `derivationSteps`. (`callouts` may be empty unless visual regions also matter.)",
    "- For `figure` mode: provide `3` to `8` interactive `callouts` with accurate normalized coordinates `x` (0.0=left edge to 1.0=right edge) and `y` (0.0=top edge to 1.0=bottom edge) centered directly on each distinct module, subplot, legend curve, or annotation box in the image. Also populate `symbols` if the figure contains key notation.",
    "- Set `canSimulateInPython: true` when an equation, schedule, loss function, or quantitative chart trend can be meaningfully explored via a short Python/NumPy/Matplotlib simulation.",
  ];

  if (input.responseLanguageInstruction?.trim()) {
    systemLines.push(
      "",
      `Language for prose fields (title, summary, intuition, whatBreaksIfRemoved, symbol name/role, step explanations, callout labels/explanations): ${input.responseLanguageInstruction.trim()}`,
      "Keep `quoteSnippet` in the paper's ORIGINAL verbatim language so PDF highlight matching succeeds!",
    );
  }

  const userTextLines: string[] = [];
  if (input.paperTitle?.trim()) {
    const meta = input.authorYear?.trim()
      ? `${input.paperTitle.trim()} (${input.authorYear.trim()})`
      : input.paperTitle.trim();
    userTextLines.push(`Paper: ${meta}`);
  }
  if (input.sourcePageNumber) {
    userTextLines.push(`Target crop/selection is from Page ${input.sourcePageNumber}.`);
  }
  if (input.userPrompt?.trim()) {
    userTextLines.push(`User focus / question: ${input.userPrompt.trim()}`);
  }
  if (input.selectedText?.trim()) {
    userTextLines.push("", "## Selected Text / Equation to X-Ray", input.selectedText.trim());
  }
  if (!isVision && !input.selectedText?.trim()) {
    userTextLines.push(
      "",
      "No image crop was provided (text-fallback mode). Analyze the primary equation or figure described in the user focus / source page text below.",
    );
  }
  if (input.priorContextText?.trim()) {
    userTextLines.push(
      "",
      "## Paper Full-Text Context (Current & Preceding Pages for Verbatim Symbol/Callout Grounding)",
      input.priorContextText.trim(),
    );
  }

  const userParts: LlmChatMessage["parts"] = [];
  if (isVision && input.image) {
    userParts.push({
      type: "image",
      mimeType: input.image.mimeType,
      dataBase64: input.image.dataBase64,
    });
  }
  userParts.push({
    type: "text",
    text: userTextLines.join("\n").trim() || "Analyze this cropped equation or figure.",
  });

  return [
    {
      role: "system",
      parts: [{ type: "text", text: systemLines.join("\n") }],
    },
    {
      role: "user",
      parts: userParts,
    },
  ];
}

/**
 * Resiliently extracts and parses a JSON object from an LLM response, repairing common unescaped
 * LaTeX backslashes (`\alpha`, `\frac`, `\theta`, etc.) if strict `JSON.parse` fails.
 */
export function parseResilientJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Prefer fenced ```json ... ``` block if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch?.[1]?.trim() || trimmed;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }
  const slice = candidate.slice(firstBrace, lastBrace + 1);

  try {
    const parsed = JSON.parse(slice) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to LaTeX-aware backslash repair
  }

  // Repair invalid JSON backslash escapes (e.g. `\alpha`, `\mathcal`, `\left`, `\_`, `\%`)
  // and LaTeX commands colliding with JSON escapes (`\theta`, `\text`, `\frac`, `\beta`, `\nabla`, `\rho`)
  let repaired = "";
  let inString = false;
  for (let i = 0; i < slice.length; i += 1) {
    const ch = slice[i]!;
    if (!inString) {
      if (ch === '"') inString = true;
      repaired += ch;
      continue;
    }

    if (ch === '"') {
      inString = false;
      repaired += ch;
      continue;
    }

    if (ch === "\\") {
      const next = slice[i + 1];
      if (!next) {
        repaired += "\\\\";
        continue;
      }
      if (next === "\\" || next === '"' || next === "/") {
        repaired += ch + next;
        i += 1;
        continue;
      }
      if (next === "u" && /^[0-9a-fA-F]{4}/.test(slice.slice(i + 2, i + 6))) {
        repaired += slice.slice(i, i + 6);
        i += 5;
        continue;
      }
      const rest = slice.slice(i + 1, i + 12);
      const isLatexEscapeCollision =
        (next === "t" &&
          /^(?:theta|text|tau|times|tilde|to\b|triangle|top|tanh|tan\b|tiny|thicksim)/i.test(
            rest,
          )) ||
        (next === "f" && /^(?:frac|forall|flat|frown)/i.test(rest)) ||
        (next === "b" &&
          /^(?:beta|bar|boldsymbol|binom|big|begin|bm\b|bot|boxed|bullet|backslash)/i.test(rest)) ||
        (next === "n" && /^(?:nabla|nu\b|neq|not\b|norm)/i.test(rest)) ||
        (next === "r" && /^(?:rho|right|rm\b|rangle|rceil|rfloor)/i.test(rest));

      if (!isLatexEscapeCollision && (next === "n" || next === "r" || next === "t" || next === "b" || next === "f")) {
        repaired += ch + next;
        i += 1;
        continue;
      }

      // Escape raw LaTeX backslash cleanly so JSON.parse preserves it verbatim
      repaired += "\\\\";
      continue;
    }

    // Replace raw control newlines inside string literals cleanly
    if (ch === "\n") {
      repaired += "\\n";
    } else if (ch === "\r") {
      repaired += "\\r";
    } else {
      repaired += ch;
    }
  }

  try {
    const parsed = JSON.parse(repaired) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function buildSpansForPageText(text: string): TextLayerSpan[] {
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line, index) => ({ index, text: line }));
}

function extractLatexIdentifiers(symbol: string, name: string): string[] {
  const tokens = new Set<string>();
  const greekMatches = symbol.match(/\\([a-zA-Z]{2,})/g) ?? [];
  for (const g of greekMatches) {
    const clean = g.slice(1).toLowerCase();
    if (
      clean !== "text" &&
      clean !== "mathrm" &&
      clean !== "mathbf" &&
      clean !== "mathcal" &&
      clean !== "mathbb" &&
      clean !== "frac" &&
      clean !== "left" &&
      clean !== "right"
    ) {
      tokens.add(clean);
    }
  }
  const nameWords = name
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  for (const w of nameWords) tokens.add(w);
  return Array.from(tokens).slice(0, 8);
}

function locateBestDefiningSentenceOnPage(
  pageText: string,
  keywords: readonly string[],
): string | undefined {
  if (keywords.length === 0) return undefined;
  const sentences = pageText
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16 && s.length <= 320);

  let best: { sentence: string; score: number } | null = null;
  for (const sent of sentences) {
    const lower = sent.toLowerCase();
    let hits = 0;
    for (const kw of keywords) {
      if (lower.includes(kw)) hits += 1;
    }
    if (hits === 0) continue;
    let score = hits * 10;
    if (DEFINITION_CUE_RE.test(sent)) score += 8;
    if (!best || score > best.score) {
      best = { sentence: sent, score };
    }
  }
  return best && best.score >= 12 ? best.sentence.slice(0, 260) : undefined;
}

/**
 * Validates and grounds a symbol definition or figure callout's page number & quote snippet against
 * real extracted PDF pages using Prism's 4-pass `matchQuoteToTextSpans` matcher (`FR-24.1`).
 */
export function groundXRayAnchorAgainstPages(input: {
  pageNumber?: number;
  quoteSnippet?: string;
  symbol?: string;
  label?: string;
  sourcePageNumber?: number;
  preferEarlierPage?: boolean;
  pages: readonly XRayPageTextInput[];
  pageSpansCache: Map<number, TextLayerSpan[]>;
  itemKey?: string;
  attachmentKey?: string;
  paperTitle?: string;
  authorYear?: string;
  anchorId: string;
}): {
  pageNumber?: number;
  quoteSnippet?: string;
  verified: boolean;
  citation?: CitationAnchor;
} {
  const { pages, pageSpansCache } = input;
  const makeCitation = (
    pageNum: number | undefined,
    quote: string | undefined,
    sectionTitle?: string,
  ): CitationAnchor | undefined => {
    if (!pageNum || !input.itemKey) return undefined;
    return {
      id: input.anchorId,
      itemKey: input.itemKey,
      attachmentKey: input.attachmentKey,
      paperTitle: input.paperTitle || "Paper",
      authorYear: input.authorYear,
      pageNumber: pageNum,
      pageIndex: Math.max(0, pageNum - 1),
      quoteSnippet: quote ?? "",
      sectionTitle,
    };
  };

  if (pages.length === 0) {
    return {
      pageNumber: input.pageNumber,
      quoteSnippet: input.quoteSnippet,
      verified: false,
      citation: makeCitation(input.pageNumber, input.quoteSnippet),
    };
  }

  const getSpans = (page: XRayPageTextInput): TextLayerSpan[] => {
    let spans = pageSpansCache.get(page.pageNumber);
    if (!spans) {
      spans = buildSpansForPageText(page.text);
      pageSpansCache.set(page.pageNumber, spans);
    }
    return spans;
  };

  const pageByNum = new Map<number, XRayPageTextInput>();
  for (const p of pages) pageByNum.set(p.pageNumber, p);

  const snippet = input.quoteSnippet?.trim() ?? "";

  // Pass A: Validate the exact claimed page first using Prism's 4-pass matcher
  if (snippet.length >= 6 && input.pageNumber && pageByNum.has(input.pageNumber)) {
    const claimedPage = pageByNum.get(input.pageNumber)!;
    const match = matchQuoteToTextSpans(snippet, getSpans(claimedPage));
    if (match && match.confidence >= 0.55) {
      return {
        pageNumber: claimedPage.pageNumber,
        quoteSnippet: snippet,
        verified: true,
        citation: makeCitation(claimedPage.pageNumber, snippet, claimedPage.sectionTitle),
      };
    }
  }

  // Pass B: Scan all pages (preferring preceding pages for symbol introductions) to find true page
  if (snippet.length >= 6) {
    const orderedPages = [...pages].sort((a, b) => {
      if (input.preferEarlierPage) {
        const aPre = input.sourcePageNumber ? a.pageNumber <= input.sourcePageNumber : true;
        const bPre = input.sourcePageNumber ? b.pageNumber <= input.sourcePageNumber : true;
        if (aPre !== bPre) return aPre ? -1 : 1;
        return a.pageNumber - b.pageNumber;
      }
      if (input.sourcePageNumber) {
        return (
          Math.abs(a.pageNumber - input.sourcePageNumber) -
          Math.abs(b.pageNumber - input.sourcePageNumber)
        );
      }
      return a.pageNumber - b.pageNumber;
    });

    let bestMatch: { page: XRayPageTextInput; confidence: number } | null = null;
    for (const page of orderedPages) {
      const m = matchQuoteToTextSpans(snippet, getSpans(page));
      if (m && m.confidence >= 0.58) {
        if (!bestMatch || m.confidence > bestMatch.confidence + 0.05) {
          bestMatch = { page, confidence: m.confidence };
          if (m.confidence >= 0.95) break;
        }
      }
    }
    if (bestMatch) {
      return {
        pageNumber: bestMatch.page.pageNumber,
        quoteSnippet: snippet,
        verified: true,
        citation: makeCitation(
          bestMatch.page.pageNumber,
          snippet,
          bestMatch.page.sectionTitle,
        ),
      };
    }
  }

  // Pass C: Fallback lexical definition-sentence locator across preceding pages
  const keywords = extractLatexIdentifiers(input.symbol ?? "", input.label ?? "");
  if (keywords.length > 0) {
    const candidates = [...pages].sort((a, b) => {
      if (input.preferEarlierPage) return a.pageNumber - b.pageNumber;
      if (input.sourcePageNumber) {
        return (
          Math.abs(a.pageNumber - input.sourcePageNumber) -
          Math.abs(b.pageNumber - input.sourcePageNumber)
        );
      }
      return a.pageNumber - b.pageNumber;
    });
    for (const page of candidates) {
      if (input.preferEarlierPage && input.sourcePageNumber && page.pageNumber > input.sourcePageNumber) {
        continue;
      }
      const foundSentence = locateBestDefiningSentenceOnPage(page.text, keywords);
      if (foundSentence) {
        return {
          pageNumber: page.pageNumber,
          quoteSnippet: foundSentence,
          verified: true,
          citation: makeCitation(page.pageNumber, foundSentence, page.sectionTitle),
        };
      }
    }
  }

  // Keep valid page anchor even if verbatim quote couldn't be verified
  const fallbackPage =
    input.pageNumber && pageByNum.has(input.pageNumber)
      ? input.pageNumber
      : input.sourcePageNumber && pageByNum.has(input.sourcePageNumber)
        ? input.sourcePageNumber
        : undefined;
  return {
    pageNumber: fallbackPage,
    quoteSnippet: snippet || undefined,
    verified: false,
    citation: makeCitation(
      fallbackPage,
      snippet || undefined,
      fallbackPage ? pageByNum.get(fallbackPage)?.sectionTitle : undefined,
    ),
  };
}

/**
 * Parses the LLM's X-Ray JSON response and grounds all symbol definitions and figure callout pins
 * against the paper's real PDF pages (`FR-24.1`).
 */
export function parseAndGroundXRayResponse(
  rawText: string,
  options: {
    pages: readonly XRayPageTextInput[];
    kindHint?: "auto" | XRayKind;
    sourcePageNumber?: number;
    itemKey?: string;
    attachmentKey?: string;
    paperTitle?: string;
    authorYear?: string;
    imageAssetId?: string;
    imageMimeType?: string;
    pdfCropRef?: XRayAnalysisPayload["pdfCropRef"];
    mode: "vision" | "text-fallback";
    model?: string;
    providerName?: string;
  },
): XRayAnalysisPayload | null {
  const parsed = parseResilientJsonObject(rawText);
  if (!parsed) return null;

  const inferredKind: XRayKind =
    parsed.kind === "figure" || parsed.kind === "equation"
      ? parsed.kind
      : options.kindHint === "figure" || options.kindHint === "equation"
        ? options.kindHint
        : Array.isArray(parsed.callouts) && parsed.callouts.length > 0 && !parsed.latex
          ? "figure"
          : "equation";

  const preliminary = sanitizeXRayPayload({
    ...parsed,
    kind: inferredKind,
    sourcePageNumber: options.sourcePageNumber,
    itemKey: options.itemKey,
    attachmentKey: options.attachmentKey,
    paperTitle: options.paperTitle,
    authorYear: options.authorYear,
    imageAssetId: options.imageAssetId,
    imageMimeType: options.imageMimeType,
    pdfCropRef: options.pdfCropRef,
    mode: options.mode,
    model: options.model,
    providerName: options.providerName,
    createdAt: Date.now(),
  });
  if (!preliminary) return null;

  const pageSpansCache = new Map<number, TextLayerSpan[]>();
  const verificationRefs: CitationAnchor[] = [];
  const seenRefKeys = new Set<string>();
  let refCounter = 1;

  const registerCitation = (anchor: CitationAnchor | undefined): CitationAnchor | undefined => {
    if (!anchor) return undefined;
    const key = `${anchor.itemKey}:${anchor.pageNumber}:${(anchor.quoteSnippet ?? "").slice(0, 48)}`;
    const existing = verificationRefs.find(
      (r) =>
        `${r.itemKey}:${r.pageNumber}:${(r.quoteSnippet ?? "").slice(0, 48)}` === key,
    );
    if (existing) return existing;
    if (!seenRefKeys.has(key)) {
      seenRefKeys.add(key);
      const numbered: CitationAnchor = { ...anchor, id: String(refCounter) };
      refCounter += 1;
      verificationRefs.push(numbered);
      return numbered;
    }
    return anchor;
  };

  const groundedSymbols: XRaySymbolDefinition[] = preliminary.symbols.map((sym, idx) => {
    const grounded = groundXRayAnchorAgainstPages({
      pageNumber: sym.pageNumber,
      quoteSnippet: sym.quoteSnippet,
      symbol: sym.symbol,
      label: sym.name,
      sourcePageNumber: options.sourcePageNumber,
      preferEarlierPage: true,
      pages: options.pages,
      pageSpansCache,
      itemKey: options.itemKey,
      attachmentKey: options.attachmentKey,
      paperTitle: options.paperTitle,
      authorYear: options.authorYear,
      anchorId: `s${idx + 1}`,
    });
    const cit = registerCitation(grounded.citation);
    return {
      ...sym,
      pageNumber: grounded.pageNumber,
      quoteSnippet: grounded.quoteSnippet,
      verified: grounded.verified,
      citation: cit,
    };
  });

  const groundedCallouts: XRayCalloutPin[] = preliminary.callouts.map((pin, idx) => {
    const grounded = groundXRayAnchorAgainstPages({
      pageNumber: pin.pageNumber,
      quoteSnippet: pin.quoteSnippet,
      label: pin.label,
      sourcePageNumber: options.sourcePageNumber,
      preferEarlierPage: false,
      pages: options.pages,
      pageSpansCache,
      itemKey: options.itemKey,
      attachmentKey: options.attachmentKey,
      paperTitle: options.paperTitle,
      authorYear: options.authorYear,
      anchorId: `c${idx + 1}`,
    });
    const cit = registerCitation(grounded.citation);
    return {
      ...pin,
      number: idx + 1,
      pageNumber: grounded.pageNumber,
      quoteSnippet: grounded.quoteSnippet,
      verified: grounded.verified,
      citation: cit,
    };
  });

  return {
    ...preliminary,
    symbols: groundedSymbols,
    callouts: groundedCallouts,
    verificationRefs,
    canSimulateInPython:
      preliminary.canSimulateInPython ??
      Boolean(preliminary.simulationPrompt || preliminary.latex || preliminary.kind === "equation"),
  };
}

/**
 * Exports an `XRayAnalysisPayload` to clean, readable Markdown for chat exports, Zotero Notes,
 * clipboard copy, and follow-up LLM conversation history (`FR-24.2`).
 */
export function exportXRayPayloadToMarkdown(payload: XRayAnalysisPayload): string {
  const lines: string[] = [];
  const kindLabel = payload.kind === "equation" ? "Equation X-Ray" : "Figure X-Ray";
  const pageTag = payload.sourcePageNumber ? ` (p. ${payload.sourcePageNumber})` : "";
  lines.push(`#### ${kindLabel}: ${payload.title}${pageTag}`, "");

  if (payload.latex) {
    lines.push("$$", payload.latex, "$$", "");
  }

  if (payload.summary) {
    lines.push(payload.summary, "");
  }

  if (payload.symbols.length > 0) {
    lines.push("**Symbols & Notation**", "");
    lines.push("| Symbol | Name | Role | Type / Range | Source |");
    lines.push("| :--- | :--- | :--- | :--- | :--- |");
    for (const sym of payload.symbols) {
      const symMath = `$${(sym.displayLatex || sym.symbol).replace(/\|/g, "\\|")}$`;
      const name = sym.name.replace(/\|/g, "\\|");
      const role = sym.role.replace(/\|/g, "\\|");
      const mType = (sym.mathType ?? "—").replace(/\|/g, "\\|");
      const src = sym.pageNumber ? `p. ${sym.pageNumber}` : "—";
      lines.push(`| ${symMath} | ${name} | ${role} | ${mType} | ${src} |`);
    }
    lines.push("");
  }

  if (payload.callouts.length > 0) {
    lines.push("**Annotated Regions & Components**", "");
    for (const pin of payload.callouts) {
      const src = pin.pageNumber ? ` *(p. ${pin.pageNumber})*` : "";
      lines.push(`${pin.number}. **${pin.label}**${src}: ${pin.explanation}`);
      if (pin.quoteSnippet) {
        lines.push(`   > “${pin.quoteSnippet}”`);
      }
    }
    lines.push("");
  }

  if (payload.derivationSteps && payload.derivationSteps.length > 0) {
    lines.push("**Step-by-Step Walkthrough**", "");
    for (const step of payload.derivationSteps) {
      lines.push(`${step.step}. **${step.title}**: ${step.explanation}`);
      if (step.latex) {
        lines.push(`   $$${step.latex}$$`);
      }
    }
    lines.push("");
  }

  if (payload.intuition) {
    lines.push(`**Why it exists:** ${payload.intuition}`, "");
  }
  if (payload.whatBreaksIfRemoved) {
    lines.push(`**What breaks if removed:** ${payload.whatBreaksIfRemoved}`, "");
  }

  return lines.join("\n").trim();
}

/**
 * Builds a ready-to-run follow-up prompt invoking Prism's Python Code Execution sandbox to
 * numerically simulate or plot the X-Rayed equation or quantitative figure (`Epic 24` UX Flow).
 */
export function buildXRayPythonSimulationPrompt(payload: XRayAnalysisPayload): string {
  if (payload.simulationPrompt?.trim()) {
    const base = payload.simulationPrompt.trim();
    if (payload.latex && !base.includes(payload.latex.slice(0, 20))) {
      return `Use Python (Code Execution) to run an interactive numerical simulation and plot for "${payload.title}":\n\n$$${payload.latex}$$\n\n${base}`;
    }
    return `Use Python (Code Execution) to run this simulation and plot the result inline:\n\n${base}`;
  }

  if (payload.kind === "equation" && payload.latex) {
    const symList = payload.symbols
      .slice(0, 6)
      .map((s) => `${s.name} (${s.symbol})`)
      .join(", ");
    return [
      `Use Python (Code Execution) to build a clean toy numerical simulation and Matplotlib plot illustrating "${payload.title}":`,
      "",
      `$$${payload.latex}$$`,
      "",
      symList ? `Key symbols: ${symList}.` : "",
      "Sweep the most sensitive parameter(s) across realistic values, plot the resulting curves clearly, and briefly explain the visual behavior.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `Use Python (Code Execution) to reproduce or simulate the key quantitative relationship shown in "${payload.title}"`,
    payload.summary ? `(${payload.summary})` : "",
    "and plot a clean Matplotlib chart illustrating how varying the core parameter affects the trend.",
  ]
    .filter(Boolean)
    .join(" ");
}
