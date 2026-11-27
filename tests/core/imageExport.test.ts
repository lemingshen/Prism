import { describe, expect, it } from "vitest";
import {
  buildImageExportFileName,
  detectImageFormat,
  parseImageDataUrl,
} from "../../src/core/imageExport";

describe("imageExport", () => {
  it("parses base64 PNG data URLs including whitespace and sniffs PNG magic bytes", () => {
    // Minimal PNG signature + dummy payload
    const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const parsed = parseImageDataUrl(`data:image/png;base64,${pngBase64.slice(0, 20)}\n${pngBase64.slice(20)}`);
    expect(parsed).not.toBeNull();
    expect(parsed?.mimeType).toBe("image/png");
    expect(parsed?.bytes[0]).toBe(0x89);
    expect(parsed?.bytes[1]).toBe(0x50);
    expect(parsed?.bytes[2]).toBe(0x4e);
    expect(parsed?.bytes[3]).toBe(0x47);

    const fmt = detectImageFormat(parsed?.mimeType, parsed?.bytes);
    expect(fmt.ext).toBe("png");
    expect(fmt.filterPattern).toBe("*.png");
  });

  it("overrides mismatched MIME headers using magic bytes (JPEG/WebP)", () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const fmtJpeg = detectImageFormat("image/png", jpegBytes);
    expect(fmtJpeg.ext).toBe("jpg");
    expect(fmtJpeg.mimeType).toBe("image/jpeg");

    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const fmtWebp = detectImageFormat("application/octet-stream", webpBytes);
    expect(fmtWebp.ext).toBe("webp");
    expect(fmtWebp.mimeType).toBe("image/webp");
  });

  it("parses URL-encoded SVG data URLs", () => {
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
    )}`;
    const parsed = parseImageDataUrl(svgUrl);
    expect(parsed).not.toBeNull();
    expect(parsed?.mimeType).toBe("image/svg+xml");
    const fmt = detectImageFormat(parsed?.mimeType, parsed?.bytes);
    expect(fmt.ext).toBe("svg");
  });

  it("rejects non-image data URLs", () => {
    expect(parseImageDataUrl("data:text/plain;base64,SGVsbG8=")).toBeNull();
    expect(parseImageDataUrl("https://example.com/image.png")).toBeNull();
  });

  it("builds safe filenames without duplicate extensions and preserves CJK labels", () => {
    expect(buildImageExportFileName("Generated output 1", "png")).toBe("Generated_output_1.png");
    expect(buildImageExportFileName("figure-2.png", "jpg")).toBe("figure-2.jpg");
    expect(buildImageExportFileName("架构图 / Fig: 3?", "webp")).toBe("架构图_Fig_3.webp");
    expect(buildImageExportFileName("   ///...   ", "png")).toBe("prism-image.png");
    expect(buildImageExportFileName(undefined, "PNG")).toBe("prism-image.png");
  });
});
