import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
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
  onClose,
  onSaveToNote,
  onDownloadImage,
  onOpenInWindow,
}: {
  image: LightboxImage | null;
  onClose: () => void;
  onSaveToNote?: (src: string, alt: string) => void;
  onDownloadImage?: (src: string, alt: string) => void;
  onOpenInWindow?: (image: LightboxImage) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setCopied(false);
    setZoom(1);
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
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
  }, [image, onClose]);

  if (!image) {
    return null;
  }

  const handleCopyImage = async () => {
    const ok = await copyImageDataUrlToClipboard(image.src);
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
            <span class="prism-lightbox-title">{image.alt}</span>
            {image.model && (
              <span
                class="prism-lightbox-model-badge"
                title={image.provider ? `${image.provider} · ${image.model}` : image.model}
              >
                <SparklesIcon size={11} />
                <span>
                  {t("msg.generatedWithModel", {
                    model: image.provider ? `${image.provider} · ${image.model}` : image.model,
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
                  onOpenInWindow(image);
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
            {onSaveToNote && image.src.startsWith("data:image/") && (
              <button
                type="button"
                class="prism-icon-btn"
                title={t("msg.saveImageToNote")}
                onClick={() => onSaveToNote(image.src, image.alt)}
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
                  onDownloadImage(image.src, image.alt);
                  return;
                }
                const a = document.createElement("a");
                a.href = image.src;
                a.download = `${image.alt.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-image"}.png`;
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
            src={image.src}
            alt={image.alt}
            class="prism-lightbox-img"
            style={zoom !== 1 ? { width: `${Math.round(zoom * 100)}%`, maxWidth: "none", maxHeight: "none" } : undefined}
          />
        </div>
      </div>
    </div>
  );
}
