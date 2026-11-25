declare module "@opendocsg/pdf2md" {
  export interface Pdf2MdCallbacks {
    metadataParsed?: (metadata: unknown) => void;
    pageParsed?: (pages: unknown[]) => void;
    fontParsed?: (fonts: unknown) => void;
    documentParsed?: (pdfDocument: { numPages?: number }, pages: unknown[]) => void;
  }

  export default function pdf2md(
    pdfBuffer: Uint8Array | ArrayBuffer,
    callbacks?: Pdf2MdCallbacks,
  ): Promise<string>;
}
