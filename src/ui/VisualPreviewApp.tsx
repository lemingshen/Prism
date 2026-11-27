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
  type HostToUiMessage,
  type ThemeSnapshot,
  type UiToHostMessage,
  type VisualPreviewPayload,
} from "../core/types";
import {
  exportSvgElementToDataUrl,
  rasterizeSvgDataUrlToPng,
  SafeSvgHost,
} from "./components/DiagramRenderer";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  NoteIcon,
  PrismIcon,
  SparklesIcon,
} from "./components/Icons";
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
  const [payload, setPayload] = useState<VisualPreviewPayload | null>(null);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const [zoom, setZoom] = useState<number>(1);
  const [fitScale, setFitScale] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [bgMode, setBgMode] = useState<"auto" | "light" | "dark">("auto");
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    panX: number;
    panY: number;
  } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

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

  const computeFitScale = useCallback(
    (dims: { width: number; height: number } | null): number => {
      const vp = viewportRef.current;
      if (!vp || !dims || dims.width <= 0 || dims.height <= 0) return 1;
      const availW = Math.max(200, vp.clientWidth - 64);
      const availH = Math.max(160, vp.clientHeight - 64);
      const ratio = Math.min(availW / dims.width, availH / dims.height);
      // Scale small vector SVGs up to 2.2x for crisp legibility; keep raster images at most 1x on auto-fit
      const maxAutoFit = payload?.rawSvg ? 2.2 : 1;
      return clampZoom(Math.min(maxAutoFit, Math.max(MIN_ZOOM, ratio)));
    },
    [payload?.rawSvg],
  );

  const resetToFit = useCallback(
    (dims?: { width: number; height: number } | null) => {
      const targetDims = dims ?? naturalSize;
      const next = computeFitScale(targetDims);
      setFitScale(next);
      setZoom(next);
      setPan({ x: 0, y: 0 });
    },
    [computeFitScale, naturalSize],
  );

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
          setPayload(data.payload);
          setNaturalSize(null);
          setPan({ x: 0, y: 0 });
          setBgMode("auto");
          document.title = data.payload.title
            ? `${data.payload.title} — ${tr("preview.windowTitle")}`
            : tr("preview.windowTitle");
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
  }, [showNotice, tr]);

  useEffect(() => {
    if (!naturalSize) return;
    resetToFit(naturalSize);
  }, [naturalSize, resetToFit]);

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (naturalSize) {
        setFitScale(computeFitScale(naturalSize));
      }
    });
    observer.observe(vp);
    return () => observer.disconnect();
  }, [naturalSize, computeFitScale]);

  const stepZoom = useCallback((factor: number) => {
    setZoom((prev) => clampZoom(prev * factor));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        window.close();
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
  }, [resetToFit, stepZoom]);

  const handleSvgMeasured = useCallback((dims: { width: number; height: number }) => {
    setNaturalSize(dims);
  }, []);

  const handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    stepZoom(factor);
  };

  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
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

  const handleDoubleClick = () => {
    const isNearFit = Math.abs(zoom - fitScale) < 0.08 && Math.abs(pan.x) < 6 && Math.abs(pan.y) < 6;
    if (isNearFit) {
      setZoom(clampZoom(Math.max(fitScale * 1.75, 1.75)));
      setPan({ x: 0, y: 0 });
    } else {
      resetToFit();
    }
  };

  const getExportableSource = (): { dataUrl: string; width: number; height: number } | null => {
    if (!payload) return null;
    if (payload.rawSvg) {
      const liveSvg = contentRef.current?.querySelector("svg") as SVGSVGElement | null;
      if (liveSvg) {
        const exported = exportSvgElementToDataUrl(liveSvg, {
          preserveOriginalBackdrop: payload.kind === "svg",
        });
        if (exported) {
          return { dataUrl: exported.dataUrl, width: exported.width, height: exported.height };
        }
      }
    }
    return {
      dataUrl: payload.src,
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
    if (!srcObj || !payload) return;
    const posted = postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:downloadImage",
      src: srcObj.dataUrl,
      filenameHint: payload.title,
    });
    if (!posted) {
      const a = document.createElement("a");
      a.href = srcObj.dataUrl;
      const ext = srcObj.dataUrl.startsWith("data:image/svg+xml") ? "svg" : "png";
      a.download = `${payload.title.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-visual"}.${ext}`;
      a.click();
    }
  };

  const handleSaveToNote = async () => {
    const srcObj = getExportableSource();
    if (!srcObj || !payload) return;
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
      caption: payload.title,
      itemKey: payload.itemKey,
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
            <span class="prism-preview-title" title={payload?.title ?? tr("preview.windowTitle")}>
              {payload?.title ?? tr("preview.windowTitle")}
            </span>
            {payload?.model && (
              <span class="prism-lightbox-model-badge">
                <SparklesIcon size={11} />
                <span>
                  {tr("msg.generatedWithModel", {
                    model: payload.provider
                      ? `${payload.provider} · ${payload.model}`
                      : payload.model,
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
              <button
                type="button"
                class="prism-preview-btn"
                title={copied ? tr("msg.imageCopied") : tr("msg.copyImage")}
                onClick={() => {
                  void handleCopy();
                }}
                disabled={!payload}
              >
                {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                <span>{copied ? tr("common.copied") : tr("common.copy")}</span>
              </button>
              <button
                type="button"
                class="prism-preview-btn"
                title={tr("msg.saveImageToNote")}
                onClick={() => {
                  void handleSaveToNote();
                }}
                disabled={!payload}
              >
                <NoteIcon size={12} />
                <span>{tr("msg.saveToNote")}</span>
              </button>
              <button
                type="button"
                class="prism-preview-btn is-primary"
                title={tr("msg.downloadImage")}
                onClick={handleDownload}
                disabled={!payload}
              >
                <DownloadIcon size={12} />
                <span>{tr("common.save")}</span>
              </button>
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
          {payload && (
            <div
              ref={contentRef}
              class="prism-preview-canvas"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              }}
            >
              {payload.rawSvg ? (
                <SafeSvgHost rawSvg={payload.rawSvg} onMeasured={handleSvgMeasured} />
              ) : (
                <img
                  key={payload.src.slice(0, 80)}
                  src={payload.src}
                  alt={payload.title}
                  class="prism-preview-raster-img"
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                    }
                  }}
                />
              )}
            </div>
          )}

          {notice && (
            <div class={`prism-preview-toast is-${notice.kind}`} role="status">
              {notice.text}
            </div>
          )}

          <div class="prism-preview-hint">{tr("preview.dragHint")}</div>
        </main>
      </div>
    </I18nProvider>
  );
}
