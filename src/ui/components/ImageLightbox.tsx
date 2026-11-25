import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { useI18n } from "../i18nContext";
import { CheckIcon, CloseIcon, CopyIcon, DownloadIcon, NoteIcon } from "./Icons";

export interface LightboxImage {
  src: string;
  alt: string;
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
}: {
  image: LightboxImage | null;
  onClose: () => void;
  onSaveToNote?: (src: string, alt: string) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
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
          <span class="prism-lightbox-title">{image.alt}</span>
          <div class="prism-lightbox-actions">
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
            <a
              href={image.src}
              download={`${image.alt.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-image"}.png`}
              class="prism-icon-btn"
              title={t("msg.downloadImage")}
            >
              <DownloadIcon size={14} />
            </a>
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
        <img src={image.src} alt={image.alt} class="prism-lightbox-img" />
      </div>
    </div>
  );
}
