/**
 * Gecko / Zotero `loadSubScript` sandbox compatibility layer for bundled `unpdf` (`pdfjs-dist` v5).
 *
 * Zotero loads plugin bootstrap scripts inside a privileged JS sandbox whose `globalThis` omits
 * many standard Window/DOM globals (`AbortSignal`, `AbortController`, `DOMMatrix`, `Path2D`,
 * `ImageData`, `OffscreenCanvas`, `Blob`, `structuredClone`, `createImageBitmap`, etc.).
 * Furthermore, Zotero's main window `document` is a XUL document where `document.createElement("canvas")`
 * creates a `<xul:canvas>` without `.getContext("2d")`, and `document.body` / `document.fonts`
 * behave differently from HTML documents.
 *
 * This module:
 * 1. Shims missing Web/DOM constructors & window-bound helpers onto `globalThis` from Zotero's
 *    main `Window` (without polluting `globalThis.document` or `globalThis.window`).
 * 2. Provides an XHTML-namespaced `CanvasFactory` and no-op `FilterFactory` for `getDocumentProxy`
 *    alongside `disableFontFace: true`, `isOffscreenCanvasSupported: false`, and
 *    `isImageDecoderSupported: false` so offline PDF parsing and high-DPI page rendering work
 *    reliably across Zotero 7–10 (Gecko 115–140+).
 */

import { getDocumentProxy } from "unpdf";

const XHTML_NS = "http://www.w3.org/1999/xhtml";

const CONSTRUCTOR_GLOBALS = [
  "AbortSignal",
  "AbortController",
  "DOMPoint",
  "DOMRect",
  "Path2D",
  "ImageData",
  "OffscreenCanvas",
  "HTMLCanvasElement",
  "HTMLImageElement",
  "ImageBitmap",
  "Blob",
  "File",
  "FileReader",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "TextEncoder",
  "TextDecoder",
  "URL",
  "URLSearchParams",
  "Headers",
  "Request",
  "Response",
  "FormData",
  "FontFace",
  "Event",
  "EventTarget",
  "CustomEvent",
  "DOMException",
  "MessageChannel",
  "MessagePort",
] as const;

const BOUND_WINDOW_METHODS = [
  "createImageBitmap",
  "atob",
  "btoa",
  "queueMicrotask",
  "fetch",
  "requestAnimationFrame",
  "cancelAnimationFrame",
] as const;

type GlobalBag = Record<string, unknown>;

function resolveTargetWindow(win?: Window | null): Window | null {
  if (win) return win;
  try {
    if (typeof Zotero !== "undefined" && typeof Zotero.getMainWindow === "function") {
      const mainWin = Zotero.getMainWindow();
      if (mainWin) return mainWin;
    }
  } catch {
    // Ignore Zotero lookup errors in unit tests
  }
  if (typeof window !== "undefined" && window) {
    return window;
  }
  return null;
}

/**
 * Ensures Web/DOM globals required by `unpdf` / `pdfjs-dist` v5 and `@opendocsg/pdf2md`
 * exist on `globalThis` inside Zotero's `loadSubScript` sandbox.
 * Safe to call repeatedly; never mutates `globalThis.document` or `globalThis.window`.
 */
export function ensurePdfJsSandboxGlobals(win?: Window | null): void {
  const g = globalThis as unknown as GlobalBag;
  const targetWin = resolveTargetWindow(win);
  const w = targetWin as unknown as GlobalBag | null;

  if (w) {
    for (const key of CONSTRUCTOR_GLOBALS) {
      if (typeof g[key] === "undefined" && typeof w[key] !== "undefined") {
        g[key] = w[key];
      }
    }

    // Upgrade `DOMMatrix` if missing OR if `unpdf`'s minimal stub (which lacks `invertSelf`) was installed first.
    const winDomMatrix = w.DOMMatrix as { prototype?: { invertSelf?: unknown } } | undefined;
    const curDomMatrix = g.DOMMatrix as { prototype?: { invertSelf?: unknown } } | undefined;
    if (
      typeof winDomMatrix === "function" &&
      (typeof curDomMatrix === "undefined" ||
        typeof curDomMatrix.prototype?.invertSelf !== "function")
    ) {
      g.DOMMatrix = winDomMatrix;
    }

    // Bind window-owned methods so Gecko never throws `Illegal invocation` when called unbound.
    for (const key of BOUND_WINDOW_METHODS) {
      if (typeof g[key] === "undefined" && typeof w[key] === "function") {
        g[key] = (w[key] as (...args: unknown[]) => unknown).bind(targetWin);
      }
    }

    // Safely expose `structuredClone` (used by PDF.js `LoopbackPort.postMessage`) with a
    // fallback that drops `transfer` if cross-compartment transfer lists are rejected by Gecko.
    if (typeof g.structuredClone === "undefined" && typeof w.structuredClone === "function") {
      const nativeClone = w.structuredClone as (
        value: unknown,
        options?: StructuredSerializeOptions | null,
      ) => unknown;
      g.structuredClone = (value: unknown, options?: StructuredSerializeOptions | null) => {
        if (options && typeof options === "object") {
          try {
            return nativeClone.call(targetWin, value, options);
          } catch {
            return nativeClone.call(targetWin, value);
          }
        }
        return nativeClone.call(targetWin, value);
      };
    }
  }

  // Zotero 7 (Gecko 115) predates `URL.parse` (Firefox 126+), which `pdfjs-dist` v5 invokes for links.
  const UrlCtor = g.URL as
    | (typeof URL & { parse?: (input: string, base?: string | URL) => URL | null })
    | undefined;
  if (typeof UrlCtor === "function" && typeof UrlCtor.parse !== "function") {
    try {
      UrlCtor.parse = (input: string, base?: string | URL): URL | null => {
        try {
          return base !== undefined ? new UrlCtor(input, base) : new UrlCtor(input);
        } catch {
          return null;
        }
      };
    } catch {
      // Ignore frozen URL constructor
    }
  }

  // Last-resort safety net so `signal instanceof AbortSignal` inside `LoopbackPort.addEventListener`
  // never throws `ReferenceError: AbortSignal is not defined` in minimal/headless runtimes.
  if (typeof g.AbortSignal === "undefined") {
    g.AbortSignal = class AbortSignalShim {
      readonly aborted = false;
      addEventListener(): void {}
      removeEventListener(): void {}
    };
  }
}

export interface PdfJsCanvasAndContext {
  canvas: HTMLCanvasElement | OffscreenCanvas | null;
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
}

/**
 * Creates a PDF.js-compatible `CanvasFactory` class backed by XHTML `<canvas>` elements so
 * XUL windows (`win.document`) always produce real HTML5 2D canvases.
 */
export function createXhtmlCanvasFactoryClass(win?: Window | null): new (options?: {
  ownerDocument?: Document;
  enableHWA?: boolean;
}) => {
  create: (width: number, height: number) => PdfJsCanvasAndContext;
  reset: (canvasAndContext: PdfJsCanvasAndContext, width: number, height: number) => void;
  destroy: (canvasAndContext: PdfJsCanvasAndContext) => void;
} {
  const targetWin = resolveTargetWindow(win);
  const fallbackDoc = targetWin?.document ?? null;

  return class XhtmlCanvasFactory {
    private readonly doc: Document | null;
    private readonly enableHWA: boolean;

    constructor(options?: { ownerDocument?: Document; enableHWA?: boolean }) {
      this.doc = options?.ownerDocument ?? fallbackDoc;
      this.enableHWA = Boolean(options?.enableHWA);
    }

    private createCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
      if (this.doc) {
        const canvas =
          typeof this.doc.createElementNS === "function"
            ? (this.doc.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement)
            : this.doc.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        return canvas;
      }
      if (typeof OffscreenCanvas === "function") {
        return new OffscreenCanvas(width, height);
      }
      throw new Error("No HTML document or OffscreenCanvas available for PDF rendering.");
    }

    create(width: number, height: number): PdfJsCanvasAndContext {
      if (width <= 0 || height <= 0) {
        throw new Error("Invalid canvas size");
      }
      const canvas = this.createCanvas(Math.ceil(width), Math.ceil(height));
      const context = canvas.getContext("2d", {
        willReadFrequently: !this.enableHWA,
      }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
      return { canvas, context };
    }

    reset(canvasAndContext: PdfJsCanvasAndContext, width: number, height: number): void {
      if (!canvasAndContext.canvas) {
        throw new Error("Canvas is not specified");
      }
      if (width <= 0 || height <= 0) {
        throw new Error("Invalid canvas size");
      }
      canvasAndContext.canvas.width = Math.ceil(width);
      canvasAndContext.canvas.height = Math.ceil(height);
    }

    destroy(canvasAndContext: PdfJsCanvasAndContext): void {
      if (!canvasAndContext.canvas) return;
      canvasAndContext.canvas.width = 0;
      canvasAndContext.canvas.height = 0;
      canvasAndContext.canvas = null;
      canvasAndContext.context = null;
    }
  };
}

/**
 * No-op `FilterFactory` matching PDF.js `BaseFilterFactory` so `DOMFilterFactory` never attempts
 * `document.body.append(...)` on Zotero's XUL main window document.
 */
class NoopFilterFactory {
  addFilter(): string {
    return "none";
  }
  addHCMFilter(): string {
    return "none";
  }
  addAlphaFilter(): string {
    return "none";
  }
  addLuminosityFilter(): string {
    return "none";
  }
  addKnockoutFilter(): string {
    return "none";
  }
  addHighlightHCMFilter(): string {
    return "none";
  }
  addSelectionHCMFilter(): string {
    return "none";
  }
  addSelectionFilter(): string {
    return "none";
  }
  createSelectionStyle(): null {
    return null;
  }
  destroy(): void {}
}

export type UnpdfDocumentProxy = Awaited<ReturnType<typeof getDocumentProxy>>;

/**
 * Opens a PDF binary with bundled `unpdf` using Gecko/Zotero sandbox-safe options.
 */
export async function openUnpdfDocument(
  bytes: Uint8Array,
  win?: Window | null,
): Promise<UnpdfDocumentProxy> {
  ensurePdfJsSandboxGlobals(win);
  const CanvasFactory = createXhtmlCanvasFactoryClass(win);
  return getDocumentProxy(new Uint8Array(bytes), {
    verbosity: 0,
    disableFontFace: true,
    useSystemFonts: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    CanvasFactory: CanvasFactory as never,
    FilterFactory: NoopFilterFactory as never,
  } as never);
}

/**
 * Safely destroys an `unpdf` `PDFDocumentProxy` / loading task, ignoring teardown errors.
 */
export async function destroyUnpdfDocument(doc: UnpdfDocumentProxy | null | undefined): Promise<void> {
  if (!doc) return;
  try {
    const cleanable = doc as unknown as {
      loadingTask?: { destroy?: () => Promise<void> };
      destroy?: () => Promise<void>;
    };
    await (cleanable.loadingTask?.destroy?.() ?? cleanable.destroy?.());
  } catch {
    // Ignore cleanup errors
  }
}
