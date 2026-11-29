import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import {
  getVisualPreviewNavState,
  stepVisualPreviewIndex,
} from "../../core/visualPreviewGallery";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  ExternalWindowIcon,
  NoteIcon,
  SparklesIcon,
} from "./Icons";

export interface LightboxImage {
  src: string;
  alt: string;
  model?: string;
  provider?: string;
  rawSvg?: string;
  kind?: "svg" | "diagram" | "image";
}

async function copyImageDataUrlToClipboard(src: string): Promise<boolean> {
  try {
    if (!navigator.clipboard || typeof ClipboardItem === "undefined") {
      return false;
    }
    // Convert via canvas to PNG so ClipboardItem accepts JPEG/WebP/PNG uniformly
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = src;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width || 1;
    canvas.height = img.naturalHeight || img.height || 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0);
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

export function ImageLightbox({
  image,
  galleryItems,
  galleryIndex,
  onClose,
  onSaveToNote,
  onDownloadImage,
  onOpenInWindow,
}: {
  image: LightboxImage | null;
  galleryItems?: LightboxImage[];
  galleryIndex?: number;
  onClose: () => void;
  onSaveToNote?: (src: string, alt: string) => void;
  onDownloadImage?: (src: string, alt: string) => void;
  onOpenInWindow?: (image: LightboxImage, activeIndex?: number) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);

  const items = useMemo<LightboxImage[]>(() => {
    if (galleryItems && galleryItems.length > 0) return galleryItems;
    return image ? [image] : [];
  }, [galleryItems, image]);

  const [currentIndex, setCurrentIndex] = useState<number>(0);

  useEffect(() => {
    if (!image) return;
    const initial =
      typeof galleryIndex === "number" && Number.isFinite(galleryIndex)
        ? Math.max(0, Math.min(Math.max(0, items.length - 1), Math.trunc(galleryIndex)))
        : 0;
    setCurrentIndex(initial);
    setCopied(false);
    setZoom(1);
  }, [image, galleryIndex, items.length]);

  const activeImage = items[currentIndex] ?? image;
  const nav = useMemo(
    () => getVisualPreviewNavState(currentIndex, items.length),
    [currentIndex, items.length],
  );

  const stepGallery = useCallback(
    (delta: -1 | 1) => {
      if (items.length <= 1) return;
      const next = stepVisualPreviewIndex(currentIndex, items.length, delta);
      if (next !== currentIndex) {
        setCurrentIndex(next);
        setCopied(false);
        setZoom(1);
      }
    },
    [currentIndex, items.length],
  );

  useEffect(() => {
    if (!activeImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft" && nav.hasGallery) {
        e.preventDefault();
        stepGallery(-1);
      } else if (e.key === "ArrowRight" && nav.hasGallery) {
        e.preventDefault();
        stepGallery(1);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => Math.min(4, Math.round(z * 1.25 * 100) / 100));
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, Math.round((z / 1.25) * 100) / 100));
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeImage, nav.hasGallery, onClose, stepGallery]);

  if (!activeImage) {
    return null;
  }

  const handleCopyImage = async () => {
    const ok = await copyImageDataUrlToClipboard(activeImage.src);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div class="prism-lightbox-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div class="prism-lightbox-content" onClick={(e) => e.stopPropagation()}>
        <div class="prism-lightbox-bar">
          <div class="prism-lightbox-title-group">
            <span class="prism-lightbox-title">{activeImage.alt}</span>
            {nav.hasGallery && (
              <span class="prism-preview-counter" aria-live="polite">
                {nav.positionLabel}
              </span>
            )}
            {activeImage.model && (
              <span
                class="prism-lightbox-model-badge"
                title={
                  activeImage.provider
                    ? `${activeImage.provider} · ${activeImage.model}`
                    : activeImage.model
                }
              >
                <SparklesIcon size={11} />
                <span>
                  {t("msg.generatedWithModel", {
                    model: activeImage.provider
                      ? `${activeImage.provider} · ${activeImage.model}`
                      : activeImage.model,
                  })}
                </span>
              </span>
            )}
          </div>
          <div class="prism-lightbox-actions">
            <button
              type="button"
              class="prism-icon-btn"
              title={t("preview.zoomOut")}
              onClick={() => setZoom((z) => Math.max(0.5, Math.round((z / 1.25) * 100) / 100))}
              disabled={zoom <= 0.5}
            >
              −
            </button>
            <button
              type="button"
              class="prism-icon-btn prism-lightbox-zoom-pct"
              title={t("preview.fit")}
              onClick={() => setZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              class="prism-icon-btn"
              title={t("preview.zoomIn")}
              onClick={() => setZoom((z) => Math.min(4, Math.round(z * 1.25 * 100) / 100))}
              disabled={zoom >= 4}
            >
              +
            </button>
            {onOpenInWindow && (
              <button
                type="button"
                class="prism-icon-btn"
                title={t("preview.openInWindow")}
                onClick={() => {
                  onOpenInWindow(activeImage, currentIndex);
                  onClose();
                }}
              >
                <ExternalWindowIcon size={13} />
              </button>
            )}
            <button
              type="button"
              class="prism-icon-btn"
              title={copied ? t("msg.imageCopied") : t("msg.copyImage")}
              onClick={() => {
                void handleCopyImage();
              }}
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
            </button>
            {onSaveToNote && activeImage.src.startsWith("data:image/") && (
              <button
                type="button"
                class="prism-icon-btn"
                title={t("msg.saveImageToNote")}
                onClick={() => onSaveToNote(activeImage.src, activeImage.alt)}
              >
                <NoteIcon size={13} />
              </button>
            )}
            <button
              type="button"
              class="prism-icon-btn"
              title={t("msg.downloadImage")}
              onClick={() => {
                if (onDownloadImage) {
                  onDownloadImage(activeImage.src, activeImage.alt);
                  return;
                }
                const a = document.createElement("a");
                a.href = activeImage.src;
                a.download = `${activeImage.alt.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-image"}.png`;
                a.click();
              }}
            >
              <DownloadIcon size={14} />
            </button>
            <button
              type="button"
              class="prism-icon-btn"
              title={t("picker.closeEsc")}
              onClick={onClose}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        </div>
        <div class="prism-lightbox-stage">
          <div
            class="prism-lightbox-scroll"
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey || zoom > 1) {
                e.preventDefault();
                const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
                setZoom((z) => Math.max(0.5, Math.min(4, Math.round(z * factor * 100) / 100)));
              }
            }}
          >
            <img
              key={`lb-${currentIndex}`}
              src={activeImage.src}
              alt={activeImage.alt}
              class="prism-lightbox-img"
              style={
                zoom !== 1
                  ? { width: `${Math.round(zoom * 100)}%`, maxWidth: "none", maxHeight: "none" }
                  : undefined
              }
            />
          </div>
          {nav.hasGallery && (
            <>
              <button
                type="button"
                class="prism-preview-nav-btn is-prev is-compact"
                title={`${t("preview.prevVisual")} (←)`}
                aria-label={t("preview.prevVisual")}
                disabled={!nav.canGoPrev}
                onClick={() => stepGallery(-1)}
              >
                <ChevronLeftIcon size={18} />
              </button>
              <button
                type="button"
                class="prism-preview-nav-btn is-next is-compact"
                title={`${t("preview.nextVisual")} (→)`}
                aria-label={t("preview.nextVisual")}
                disabled={!nav.canGoNext}
                onClick={() => stepGallery(1)}
              >
                <ChevronRightIcon size={18} />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
