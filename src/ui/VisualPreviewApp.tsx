import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  createTranslator,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type UiLocalePreference,
} from "../core/i18n";
import { clampUiFontSize } from "../core/providers/catalog";
import {
  BRIDGE_CHANNEL,
  type CitationAnchor,
  type HostToUiMessage,
  type ThemeSnapshot,
  type UiToHostMessage,
  type VisualPreviewItem,
} from "../core/types";
import { exportXRayPayloadToMarkdown } from "../core/xrayLens";
import {
  formatVisualPreviewDocumentTitle,
  getVisualPreviewNavState,
  normalizeVisualPreviewGallery,
  stepVisualPreviewIndex,
} from "../core/visualPreviewGallery";
import {
  exportSvgElementToDataUrl,
  rasterizeSvgDataUrlToPng,
  SafeSvgHost,
} from "./components/DiagramRenderer";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  NoteIcon,
  PrismIcon,
  ShieldCheckIcon,
  SparklesIcon,
  XRayLensIcon,
} from "./components/Icons";
import { MathFormula } from "./components/MarkdownRenderer";
import { I18nProvider } from "./i18nContext";

interface WindowWithArgs extends Window {
  arguments?: unknown[];
}

function getHostWindow(): Window | null {
  const opener = window.opener as Window | null | undefined;
  if (opener && !opener.closed && opener !== window) {
    return opener;
  }
  const arg0 = (window as WindowWithArgs).arguments?.[0] as Window | undefined;
  if (arg0 && !arg0.closed && arg0 !== window) {
    return arg0;
  }
  if (window.parent && window.parent !== window) {
    return window.parent;
  }
  return null;
}

const URL_PARAMS = new URLSearchParams(window.location.search);
const BRIDGE_TOKEN = URL_PARAMS.get("token") ?? undefined;

function postToHost(message: UiToHostMessage): boolean {
  try {
    const target = getHostWindow();
    if (target) {
      target.postMessage(
        {
          ...message,
          sourceKind: "preview",
          token: BRIDGE_TOKEN,
        },
        "*",
      );
      return true;
    }
  } catch {
    // Ignore postMessage failure in detached preview
  }
  return false;
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  for (const [name, value] of Object.entries(theme.vars)) {
    root.style.setProperty(name, value);
  }
}

async function copyImageSrcToClipboard(src: string): Promise<boolean> {
  try {
    if (!navigator.clipboard || typeof ClipboardItem === "undefined") {
      return false;
    }
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = src;
    });
    const w = img.naturalWidth || img.width || 1;
    const h = img.naturalHeight || img.height || 1;
    const scale = src.startsWith("data:image/svg+xml") ? Math.min(2, 1800 / Math.max(w, h, 1)) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 6;

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z * 100) / 100));
}

export function VisualPreviewApp(): JSX.Element {
  const [galleryItems, setGalleryItems] = useState<VisualPreviewItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [galleryGen, setGalleryGen] = useState<number>(0);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const [zoom, setZoom] = useState<number>(1);
  const [fitScale, setFitScale] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [bgMode, setBgMode] = useState<"auto" | "light" | "dark">("auto");
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedLatex, setCopiedLatex] = useState(false);
  const [showXRayPins, setShowXRayPins] = useState(true);
  const [activeXRayPinId, setActiveXRayPinId] = useState<string | null>(null);
  const [activeXRaySymbolId, setActiveXRaySymbolId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragOriginRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const activeItem = galleryItems[activeIndex] ?? null;
  const activeXRay = activeItem?.xrayPayload ?? null;
  const nav = useMemo(
    () => getVisualPreviewNavState(activeIndex, galleryItems.length),
    [activeIndex, galleryItems.length],
  );

  useEffect(() => {
    setActiveXRayPinId(activeXRay?.callouts[0]?.id ?? null);
    setActiveXRaySymbolId(activeXRay?.symbols[0]?.id ?? null);
    setShowXRayPins(true);
    setCopiedLatex(false);
  }, [activeXRay?.id]);

  const handleJumpXRayCitation = useCallback(
    (citation?: CitationAnchor, pageNumber?: number, quoteSnippet?: string) => {
      if (!activeXRay) return;
      const target: CitationAnchor | null = citation
        ? citation
        : pageNumber && activeXRay.itemKey
          ? {
              id: `p${pageNumber}`,
              itemKey: activeXRay.itemKey,
              attachmentKey: activeXRay.attachmentKey,
              paperTitle: activeXRay.paperTitle || activeXRay.title,
              authorYear: activeXRay.authorYear,
              pageNumber,
              pageIndex: Math.max(0, pageNumber - 1),
              quoteSnippet: quoteSnippet ?? "",
            }
          : null;
      if (!target) return;
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:jumpToCitation",
        citation: target,
      });
    },
    [activeXRay],
  );

  const resolvedLocale = useMemo(
    () => resolveUiLocale(uiLocale, zoteroLocale),
    [uiLocale, zoteroLocale],
  );
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);

  const showNotice = useCallback((kind: "ok" | "err", text: string) => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 3200);
  }, []);

  const handleCopyXRayText = useCallback(
    (text: string, isLatex = false) => {
      try {
        void navigator.clipboard?.writeText(text);
        if (isLatex) {
          setCopiedLatex(true);
          window.setTimeout(() => setCopiedLatex(false), 1600);
        } else {
          showNotice("ok", tr("common.copied"));
        }
      } catch {
        // Ignore clipboard failure
      }
    },
    [showNotice, tr],
  );

  const computeFitScaleFor = useCallback(
    (
      dims: { width: number; height: number } | null,
      isVector: boolean,
      hasGallery: boolean,
    ): number => {
      const vp = viewportRef.current;
      if (!vp || !dims || dims.width <= 0 || dims.height <= 0) return 1;
      const horizontalMargin = hasGallery ? 140 : 64;
      const availW = Math.max(200, vp.clientWidth - horizontalMargin);
      const availH = Math.max(160, vp.clientHeight - 72);
      const ratio = Math.min(availW / dims.width, availH / dims.height);
      // Scale small vector SVGs up to 2.2x for crisp legibility; keep raster images at most 1x on auto-fit
      const maxAutoFit = isVector ? 2.2 : 1;
      return clampZoom(Math.min(maxAutoFit, Math.max(MIN_ZOOM, ratio)));
    },
    [],
  );

  const applyMeasuredDimensions = useCallback(
    (dims: { width: number; height: number }) => {
      const nextFit = computeFitScaleFor(dims, Boolean(activeItem?.rawSvg), nav.hasGallery);
      setNaturalSize(dims);
      setFitScale(nextFit);
      setZoom(nextFit);
      setPan({ x: 0, y: 0 });
    },
    [activeItem?.rawSvg, computeFitScaleFor, nav.hasGallery],
  );

  const resetToFit = useCallback(
    (dims?: { width: number; height: number } | null) => {
      const targetDims = dims ?? naturalSize;
      const next = computeFitScaleFor(targetDims, Boolean(activeItem?.rawSvg), nav.hasGallery);
      setFitScale(next);
      setZoom(next);
      setPan({ x: 0, y: 0 });
    },
    [activeItem?.rawSvg, computeFitScaleFor, naturalSize, nav.hasGallery],
  );

  const navigateToIndex = useCallback(
    (nextIndex: number) => {
      if (galleryItems.length <= 1) return;
      const clamped = Math.max(0, Math.min(galleryItems.length - 1, nextIndex));
      if (clamped === activeIndex) return;
      dragOriginRef.current = null;
      setIsDragging(false);
      setNaturalSize(null);
      setZoom(1);
      setFitScale(1);
      setPan({ x: 0, y: 0 });
      setCopied(false);
      setActiveIndex(clamped);
    },
    [activeIndex, galleryItems.length],
  );

  const stepGallery = useCallback(
    (delta: -1 | 1) => {
      if (galleryItems.length <= 1) return;
      const next = stepVisualPreviewIndex(activeIndex, galleryItems.length, delta);
      navigateToIndex(next);
    },
    [activeIndex, galleryItems.length, navigateToIndex],
  );

  useEffect(() => {
    document.title = formatVisualPreviewDocumentTitle(
      activeItem?.title,
      tr("preview.windowTitle"),
      activeIndex,
      galleryItems.length,
    );
  }, [activeItem?.title, activeIndex, galleryItems.length, tr]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | null | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) return;

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          if (data.zoteroLocale) setZoteroLocale(data.zoteroLocale);
          const scale = clampUiFontSize(data.uiFontSize ?? 13) / 13;
          document.documentElement.style.setProperty("--prism-ui-scale", scale.toFixed(4));
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(data.theme);
          break;
        }
        case "host:providersUpdated": {
          setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          if (data.zoteroLocale) setZoteroLocale(data.zoteroLocale);
          const scale = clampUiFontSize(data.uiFontSize ?? 13) / 13;
          document.documentElement.style.setProperty("--prism-ui-scale", scale.toFixed(4));
          break;
        }
        case "host:visualPreviewData": {
          const normalized = normalizeVisualPreviewGallery(data.payload);
          dragOriginRef.current = null;
          setIsDragging(false);
          setGalleryItems(normalized.items);
          setActiveIndex(normalized.activeIndex);
          setGalleryGen((g) => g + 1);
          setNaturalSize(null);
          setZoom(1);
          setFitScale(1);
          setPan({ x: 0, y: 0 });
          setCopied(false);
          setBgMode("auto");
          break;
        }
        case "host:saveImageNoteResult": {
          showNotice(data.ok ? "ok" : "err", data.message);
          break;
        }
        case "host:downloadImageResult": {
          if (data.message && data.message !== "Cancelled") {
            showNotice(data.ok ? "ok" : "err", data.message);
          }
          break;
        }
        default:
          break;
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });
    return () => {
      window.removeEventListener("message", onMessage);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, [showNotice]);

  // Safety check for already-cached raster images whose onLoad may settle immediately
  useEffect(() => {
    if (!activeItem || activeItem.rawSvg || naturalSize) return;
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      applyMeasuredDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    }
  }, [activeItem, activeIndex, galleryGen, naturalSize, applyMeasuredDimensions]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (naturalSize) {
        setFitScale(computeFitScaleFor(naturalSize, Boolean(activeItem?.rawSvg), nav.hasGallery));
      }
    });
    observer.observe(vp);
    return () => observer.disconnect();
  }, [activeItem?.rawSvg, computeFitScaleFor, naturalSize, nav.hasGallery]);

  const stepZoom = useCallback((factor: number) => {
    setZoom((prev) => clampZoom(prev * factor));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        window.close();
      } else if (e.key === "ArrowLeft" && nav.hasGallery) {
        e.preventDefault();
        stepGallery(-1);
      } else if (e.key === "ArrowRight" && nav.hasGallery) {
        e.preventDefault();
        stepGallery(1);
      } else if (e.key === "Home" && nav.hasGallery) {
        e.preventDefault();
        navigateToIndex(0);
      } else if (e.key === "End" && nav.hasGallery) {
        e.preventDefault();
        navigateToIndex(galleryItems.length - 1);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        stepZoom(1.2);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        stepZoom(1 / 1.2);
      } else if (e.key === "0") {
        e.preventDefault();
        resetToFit();
      } else if (e.key === "1") {
        e.preventDefault();
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [galleryItems.length, nav.hasGallery, navigateToIndex, resetToFit, stepGallery, stepZoom]);

  const handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    stepZoom(factor);
  };

  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest("button")) return;
    const target = e.currentTarget as HTMLDivElement;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
    dragOriginRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: PointerEvent) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    setPan({
      x: origin.panX + (e.clientX - origin.startX),
      y: origin.panY + (e.clientY - origin.startY),
    });
  };

  const handlePointerUp = (e: PointerEvent) => {
    const origin = dragOriginRef.current;
    if (!origin || origin.pointerId !== e.pointerId) return;
    dragOriginRef.current = null;
    setIsDragging(false);
    try {
      (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release failure
    }
  };

  const handleDoubleClick = (e: MouseEvent) => {
    if ((e.target as HTMLElement | null)?.closest("button")) return;
    const isNearFit = Math.abs(zoom - fitScale) < 0.08 && Math.abs(pan.x) < 6 && Math.abs(pan.y) < 6;
    if (isNearFit) {
      setZoom(clampZoom(Math.max(fitScale * 1.75, 1.75)));
      setPan({ x: 0, y: 0 });
    } else {
      resetToFit();
    }
  };

  const getExportableSource = (): { dataUrl: string; width: number; height: number } | null => {
    if (!activeItem) return null;
    if (activeItem.rawSvg) {
      const liveSvg = contentRef.current?.querySelector("svg") as SVGSVGElement | null;
      if (liveSvg) {
        const exported = exportSvgElementToDataUrl(liveSvg, {
          preserveOriginalBackdrop: activeItem.kind === "svg",
        });
        if (exported) {
          return { dataUrl: exported.dataUrl, width: exported.width, height: exported.height };
        }
      }
    }
    return {
      dataUrl: activeItem.src,
      width: naturalSize?.width ?? 800,
      height: naturalSize?.height ?? 600,
    };
  };

  const handleCopy = async () => {
    const srcObj = getExportableSource();
    if (!srcObj) return;
    const ok = await copyImageSrcToClipboard(srcObj.dataUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const handleDownload = () => {
    const srcObj = getExportableSource();
    if (!srcObj || !activeItem) return;
    const posted = postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:downloadImage",
      src: srcObj.dataUrl,
      filenameHint: activeItem.title,
    });
    if (!posted) {
      const a = document.createElement("a");
      a.href = srcObj.dataUrl;
      const ext = srcObj.dataUrl.startsWith("data:image/svg+xml") ? "svg" : "png";
      a.download = `${activeItem.title.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-visual"}.${ext}`;
      a.click();
    }
  };

  const handleSaveToNote = async () => {
    const srcObj = getExportableSource();
    if (!srcObj || !activeItem) return;
    let finalDataUrl = srcObj.dataUrl;
    if (finalDataUrl.startsWith("data:image/svg+xml")) {
      const png = await rasterizeSvgDataUrlToPng(finalDataUrl, srcObj.width, srcObj.height);
      if (!png) return;
      finalDataUrl = png;
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:saveImageToNote",
      dataUrl: finalDataUrl,
      caption: activeItem.title,
      itemKey: activeItem.itemKey,
    });
  };

  const zoomPct = Math.round(zoom * 100);

  return (
    <I18nProvider locale={resolvedLocale}>
      <div class="prism-preview-shell">
        <header class="prism-preview-toolbar">
          <div class="prism-preview-title-col">
            <span class="prism-preview-brand-icon" aria-hidden="true">
              <PrismIcon size={15} />
            </span>
            <span class="prism-preview-title" title={activeItem?.title ?? tr("preview.windowTitle")}>
              {activeItem?.title ?? tr("preview.windowTitle")}
            </span>
            {nav.hasGallery && (
              <span class="prism-preview-counter" aria-live="polite">
                {nav.positionLabel}
              </span>
            )}
            {activeItem?.model && (
              <span class="prism-lightbox-model-badge">
                <SparklesIcon size={11} />
                <span>
                  {tr("msg.generatedWithModel", {
                    model: activeItem.provider
                      ? `${activeItem.provider} · ${activeItem.model}`
                      : activeItem.model,
                  })}
                </span>
              </span>
            )}
          </div>

          <div class="prism-preview-controls">
            <div class="prism-preview-control-group" role="group" aria-label={tr("msg.zoomDiagram")}>
              <button
                type="button"
                class="prism-preview-btn"
                title={`${tr("preview.zoomOut")} (-)`}
                onClick={() => stepZoom(1 / 1.25)}
                disabled={zoom <= MIN_ZOOM}
              >
                −
              </button>
              <span class="prism-preview-zoom-readout">{zoomPct}%</span>
              <button
                type="button"
                class="prism-preview-btn"
                title={`${tr("preview.zoomIn")} (+)`}
                onClick={() => stepZoom(1.25)}
                disabled={zoom >= MAX_ZOOM}
              >
                +
              </button>
              <button
                type="button"
                class="prism-preview-btn"
                title={`${tr("preview.fit")} (0)`}
                onClick={() => resetToFit()}
              >
                {tr("preview.fit")}
              </button>
              <button
                type="button"
                class="prism-preview-btn"
                title={`${tr("preview.actualSize")} (1)`}
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                {tr("preview.actualSize")}
              </button>
            </div>

            <div class="prism-preview-control-group" role="group" aria-label={tr("preview.bgAuto")}>
              {(["auto", "light", "dark"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  class={`prism-preview-btn ${bgMode === mode ? "is-active" : ""}`}
                  onClick={() => setBgMode(mode)}
                >
                  {mode === "auto"
                    ? tr("preview.bgAuto")
                    : mode === "light"
                      ? tr("preview.bgLight")
                      : tr("preview.bgDark")}
                </button>
              ))}
            </div>

            <div class="prism-preview-control-group">
              {activeXRay && activeXRay.callouts.length > 0 && (
                <button
                  type="button"
                  class={`prism-preview-btn ${showXRayPins ? "is-active" : ""}`}
                  onClick={() => setShowXRayPins((v) => !v)}
                >
                  {showXRayPins ? <EyeOffIcon size={12} /> : <EyeIcon size={12} />}
                  <span>{showXRayPins ? tr("xray.hidePins") : tr("xray.showPins")}</span>
                </button>
              )}
              {activeXRay?.latex && (
                <button
                  type="button"
                  class="prism-preview-btn"
                  onClick={() => handleCopyXRayText(activeXRay.latex ?? "", true)}
                >
                  {copiedLatex ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                  <span>{copiedLatex ? tr("common.copied") : tr("xray.copyLatex")}</span>
                </button>
              )}
              <button
                type="button"
                class="prism-preview-btn"
                title={copied ? tr("msg.imageCopied") : tr("msg.copyImage")}
                onClick={() => {
                  if (activeXRay && !activeItem?.src && !activeItem?.rawSvg) {
                    handleCopyXRayText(exportXRayPayloadToMarkdown(activeXRay), false);
                    return;
                  }
                  void handleCopy();
                }}
                disabled={!activeItem}
              >
                {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                <span>{copied ? tr("common.copied") : tr("common.copy")}</span>
              </button>
              {(!activeXRay || Boolean(activeItem?.src || activeItem?.rawSvg)) && (
                <>
                  <button
                    type="button"
                    class="prism-preview-btn"
                    title={tr("msg.saveImageToNote")}
                    onClick={() => {
                      void handleSaveToNote();
                    }}
                    disabled={!activeItem}
                  >
                    <NoteIcon size={12} />
                    <span>{tr("msg.saveToNote")}</span>
                  </button>
                  <button
                    type="button"
                    class="prism-preview-btn is-primary"
                    title={tr("msg.downloadImage")}
                    onClick={handleDownload}
                    disabled={!activeItem}
                  >
                    <DownloadIcon size={12} />
                    <span>{tr("common.save")}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                class="prism-preview-btn is-icon"
                title={tr("picker.closeEsc")}
                onClick={() => window.close()}
              >
                <CloseIcon size={13} />
              </button>
            </div>
          </div>
        </header>

        <div class={`prism-preview-stage bg-${bgMode} ${activeXRay ? "has-xray-panel" : ""}`}>
          <main
            ref={viewportRef}
            class={`prism-preview-viewport bg-${bgMode} ${isDragging ? "is-dragging" : ""}`}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDblClick={handleDoubleClick}
          >
            {activeItem && (
              <div
                ref={contentRef}
                class={`prism-preview-canvas ${naturalSize || (activeXRay && !activeItem.src && !activeItem.rawSvg) ? "" : "is-measuring"}`}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                }}
              >
                {activeItem.rawSvg ? (
                  <SafeSvgHost
                    key={`svg-${galleryGen}-${activeIndex}`}
                    rawSvg={activeItem.rawSvg}
                    onMeasured={applyMeasuredDimensions}
                  />
                ) : activeItem.src ? (
                  <div class="prism-preview-xray-media-box">
                    <img
                      ref={imgRef}
                      key={`img-${galleryGen}-${activeIndex}`}
                      src={activeItem.src}
                      alt={activeItem.title}
                      class="prism-preview-raster-img"
                      draggable={false}
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          applyMeasuredDimensions({
                            width: img.naturalWidth,
                            height: img.naturalHeight,
                          });
                        }
                      }}
                      onError={() => {
                        applyMeasuredDimensions({ width: 640, height: 400 });
                      }}
                    />
                    {activeXRay && showXRayPins && activeXRay.callouts.length > 0 && (
                      <div class="prism-xray-pin-layer">
                        {activeXRay.callouts.map((pin) => {
                          const isActive = activeXRayPinId === pin.id;
                          return (
                            <button
                              key={pin.id}
                              type="button"
                              class={`prism-xray-pin ${isActive ? "is-active" : ""}`}
                              style={{
                                left: `${pin.x * 100}%`,
                                top: `${pin.y * 100}%`,
                                transform: `translate(-50%, -50%) scale(${(1 / Math.max(0.55, Math.min(2.2, zoom))).toFixed(3)})`,
                              }}
                              title={`${pin.number}. ${pin.label}`}
                              aria-label={`${pin.number}. ${pin.label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveXRayPinId(pin.id);
                              }}
                              onMouseEnter={() => setActiveXRayPinId(pin.id)}
                            >
                              {pin.number}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : activeXRay?.latex ? (
                  <div class="prism-preview-xray-math-stage">
                    <MathFormula latex={activeXRay.latex} display="block" />
                  </div>
                ) : null}
              </div>
            )}
          </main>

          {activeXRay && (
            <aside class="prism-preview-xray-sidebar" aria-label={tr("xray.expandWindow")}>
              <div class="prism-preview-xray-side-head">
                <span class="prism-xray-mode-badge">
                  <XRayLensIcon size={12} />
                  <span>
                    {activeXRay.kind === "equation"
                      ? tr("xray.equationBadge")
                      : tr("xray.figureBadge")}
                  </span>
                </span>
                {activeXRay.sourcePageNumber && (
                  <button
                    type="button"
                    class="prism-xray-page-pill"
                    disabled={!activeXRay.itemKey}
                    onClick={() => handleJumpXRayCitation(undefined, activeXRay.sourcePageNumber)}
                  >
                    p. {activeXRay.sourcePageNumber}
                  </button>
                )}
              </div>

              <h2 class="prism-preview-xray-side-title">{activeXRay.title}</h2>
              {activeXRay.summary && <p class="prism-xray-summary">{activeXRay.summary}</p>}

              {activeXRay.latex && activeItem?.src && (
                <div class="prism-xray-equation-box">
                  <div class="prism-xray-equation-math">
                    <MathFormula latex={activeXRay.latex} display="block" />
                  </div>
                </div>
              )}

              {activeXRay.symbols.length > 0 && (
                <div class="prism-xray-section">
                  <div class="prism-xray-section-label">
                    {tr("xray.symbolsSection", { count: activeXRay.symbols.length })}
                  </div>
                  <div class="prism-xray-symbol-list">
                    {activeXRay.symbols.map((sym) => {
                      const isSel = activeXRaySymbolId === sym.id;
                      return (
                        <div
                          key={sym.id}
                          class={`prism-xray-symbol-row ${isSel ? "is-active" : ""}`}
                          onClick={() => setActiveXRaySymbolId(sym.id)}
                        >
                          <div class="prism-xray-inspector-top">
                            <span class="prism-xray-inspector-math">
                              <MathFormula
                                latex={sym.displayLatex || sym.symbol}
                                display="inline"
                              />
                            </span>
                            <span class="prism-xray-inspector-name">{sym.name}</span>
                            {sym.mathType && (
                              <span class="prism-xray-type-badge">{sym.mathType}</span>
                            )}
                            {sym.pageNumber && (
                              <button
                                type="button"
                                class={`prism-xray-jump-btn ${sym.verified ? "is-verified" : ""}`}
                                disabled={!activeXRay.itemKey}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleJumpXRayCitation(
                                    sym.citation,
                                    sym.pageNumber,
                                    sym.quoteSnippet,
                                  );
                                }}
                              >
                                {sym.verified && <ShieldCheckIcon size={10} />}
                                <span>[p. {sym.pageNumber}]</span>
                              </button>
                            )}
                          </div>
                          <p class="prism-xray-inspector-role">{sym.role}</p>
                          {sym.quoteSnippet && (
                            <blockquote class="prism-xray-quote">“{sym.quoteSnippet}”</blockquote>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeXRay.callouts.length > 0 && (
                <div class="prism-xray-section">
                  <div class="prism-xray-section-label">
                    {tr("xray.calloutsSection", { count: activeXRay.callouts.length })}
                  </div>
                  <div class="prism-xray-callout-list">
                    {activeXRay.callouts.map((pin) => {
                      const isSel = activeXRayPinId === pin.id;
                      return (
                        <div
                          key={pin.id}
                          class={`prism-xray-callout-item ${isSel ? "is-active" : ""}`}
                          onClick={() => setActiveXRayPinId(pin.id)}
                          onMouseEnter={() => setActiveXRayPinId(pin.id)}
                        >
                          <div class="prism-xray-callout-head">
                            <span class={`prism-xray-callout-num ${isSel ? "is-active" : ""}`}>
                              {pin.number}
                            </span>
                            <span class="prism-xray-callout-label">{pin.label}</span>
                            {pin.pageNumber && (
                              <button
                                type="button"
                                class={`prism-xray-jump-btn ${pin.verified ? "is-verified" : ""}`}
                                disabled={!activeXRay.itemKey}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleJumpXRayCitation(
                                    pin.citation,
                                    pin.pageNumber,
                                    pin.quoteSnippet,
                                  );
                                }}
                              >
                                {pin.verified && <ShieldCheckIcon size={10} />}
                                <span>[p. {pin.pageNumber}]</span>
                              </button>
                            )}
                          </div>
                          <p class="prism-xray-callout-desc">{pin.explanation}</p>
                          {pin.quoteSnippet && (
                            <blockquote class="prism-xray-quote">“{pin.quoteSnippet}”</blockquote>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {(activeXRay.intuition || activeXRay.whatBreaksIfRemoved) && (
                <div class="prism-xray-intuition-box">
                  {activeXRay.intuition && (
                    <div class="prism-xray-intuition-block">
                      <div class="prism-xray-intuition-title">{tr("xray.whyExistsTitle")}</div>
                      <p class="prism-xray-intuition-text">{activeXRay.intuition}</p>
                    </div>
                  )}
                  {activeXRay.whatBreaksIfRemoved && (
                    <div class="prism-xray-intuition-block is-ablation">
                      <div class="prism-xray-intuition-title">{tr("xray.whatBreaksTitle")}</div>
                      <p class="prism-xray-intuition-text">{activeXRay.whatBreaksIfRemoved}</p>
                    </div>
                  )}
                </div>
              )}
            </aside>
          )}

          {nav.hasGallery && (
            <>
              <button
                type="button"
                class="prism-preview-nav-btn is-prev"
                title={`${tr("preview.prevVisual")} (←)`}
                aria-label={tr("preview.prevVisual")}
                disabled={!nav.canGoPrev}
                onClick={() => stepGallery(-1)}
              >
                <ChevronLeftIcon size={20} />
              </button>
              <button
                type="button"
                class="prism-preview-nav-btn is-next"
                title={`${tr("preview.nextVisual")} (→)`}
                aria-label={tr("preview.nextVisual")}
                disabled={!nav.canGoNext}
                onClick={() => stepGallery(1)}
              >
                <ChevronRightIcon size={20} />
              </button>
            </>
          )}

          {notice && (
            <div class={`prism-preview-toast is-${notice.kind}`} role="status">
              {notice.text}
            </div>
          )}

          <div class="prism-preview-hint">
            {nav.hasGallery ? tr("preview.dragHintGallery") : tr("preview.dragHint")}
          </div>
        </div>
      </div>
    </I18nProvider>
  );
}
