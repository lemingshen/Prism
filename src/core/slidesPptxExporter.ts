/**
 * Zero-dependency pure TypeScript OOXML PowerPoint (`.pptx`) generator for Epic 25 (`FR-25.3`).
 *
 * Produces standards-compliant 16:9 widescreen `.pptx` archives (13.333" × 7.5") compatible with
 * Microsoft PowerPoint, Apple Keynote, Google Slides, and LibreOffice Impress:
 * - Real editable text boxes with bold/italic lead-in runs
 * - Curated editorial theme palettes, hairline structural cards & KPI metric blocks
 * - Real native OOXML tables (`<a:tbl>`) with styled headers & highlighted winning rows
 * - Real aspect-ratio-preserving embedded cropped PNG/JPEG PDF figures (`ppt/media/imageN.*`)
 * - Clickable-friendly citation footers + real Presenter Speaker Notes (`ppt/notesSlides/notesSlideN.xml`)
 *
 * Reuses Prism's pure-TS `buildZipArchive` — zero external services, zero `node:*` imports.
 */

import { buildZipArchive, type ZipEntryInput } from "./extraction";
import {
  containsMathExpression,
  latexToPptxOmmlElement,
  latexToUnicodeMath,
  replaceInlineLatexWithUnicode,
  splitInlineMathSegments,
  stripOuterMathDelimiters,
} from "./pptxOmml";
import { resolveEffectiveSlideTheme, type SlideThemeSpec } from "./slideDesignSkill";
import type { PrismSlideDeck, SlideFigureCandidate, SlideItem } from "./types";

const EMU_PER_INCH = 914_400;
const SLIDE_CX = 12_192_000; // 13.333" (standard 16:9 widescreen)
const SLIDE_CY = 6_858_000; // 7.5"
const NOTES_CX = 6_858_000; // 7.5" portrait notes page
const NOTES_CY = 9_144_000; // 10.0" portrait notes page

function inch(v: number): number {
  return Math.round(v * EMU_PER_INCH);
}

/**
 * Strips illegal XML 1.0 control characters (common in extracted PDF text such as `\x0C` form
 * feeds) and escapes standard XML entities so Microsoft PowerPoint never rejects the XML stream.
 */
function stripIllegalXmlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    const valid =
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd);
    if (valid) {
      out += raw[i]!;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < raw.length) {
      const low = raw.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        out += raw[i]! + raw[i + 1]!;
        i += 1;
      }
    }
  }
  return out;
}

function escapeXml(raw: string): string {
  return stripIllegalXmlChars(raw)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeHex(raw: string | undefined, fallback = "161B26"): string {
  const cleaned = String(raw ?? "")
    .replace(/^#/, "")
    .trim()
    .toUpperCase();
  return /^[0-9A-F]{6}$/.test(cleaned) ? cleaned : fallback;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sniffImageExt(bytes: Uint8Array): "png" | "jpg" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  return null;
}

/**
 * Sniffs intrinsic pixel dimensions from PNG (IHDR) or JPEG (SOF0/SOF2) headers so embedded
 * PDF figure crops preserve their true aspect ratio inside PowerPoint/Keynote/Google Slides.
 */
function readImageDimensions(
  bytes: Uint8Array,
  ext: "png" | "jpg",
): { width: number; height: number } | null {
  if (ext === "png" && bytes.length >= 24) {
    // PNG signature + IHDR width/height at offsets 16..23
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      if (width > 0 && height > 0) return { width, height };
    }
  }
  if (ext === "jpg" && bytes.length >= 10 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = bytes[i + 1]!;
      const len = ((bytes[i + 2]! << 8) | bytes[i + 3]!) & 0xffff;
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        const height = ((bytes[i + 5]! << 8) | bytes[i + 6]!) & 0xffff;
        const width = ((bytes[i + 7]! << 8) | bytes[i + 8]!) & 0xffff;
        if (width > 0 && height > 0) return { width, height };
        break;
      }
      if (len < 2) break;
      i += 2 + len;
    }
  }
  return null;
}

interface TextRunStyle {
  font: string;
  sizePt: number;
  colorHex: string;
  bold?: boolean;
  italic?: boolean;
}

type MathRenderMode = "omml" | "unicode";

function wrapMathAlternateContent(choiceXml: string, fallbackXml: string): string {
  return (
    `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
    `<mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">` +
    `${choiceXml}` +
    `</mc:Choice>` +
    `<mc:Fallback>` +
    `${fallbackXml}` +
    `</mc:Fallback>` +
    `</mc:AlternateContent>`
  );
}

function buildSingleRunXml(text: string, style: TextRunStyle): string {
  const sz = Math.max(600, Math.round(style.sizePt * 100));
  const color = safeHex(style.colorHex);
  const rPr =
    `<a:rPr lang="en-US" sz="${sz}"${style.bold ? ' b="1"' : ""}${style.italic ? ' i="1"' : ""} dirty="0">` +
    `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` +
    `<a:latin typeface="${escapeXml(style.font)}"/>` +
    `<a:ea typeface="${escapeXml(style.font)}"/>` +
    `<a:cs typeface="${escapeXml(style.font)}"/>` +
    `</a:rPr>`;
  const lines = text.split(/\r?\n/);
  return lines
    .map((line) => `<a:r>${rPr}<a:t>${escapeXml(line)}</a:t></a:r>`)
    .join(`<a:br><a:rPr lang="en-US" sz="${sz}" dirty="0"/></a:br>`);
}

function buildStyledTextFragmentXml(text: string, base: TextRunStyle): string {
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  const parts = text.split(tokenRe).filter((p) => p.length > 0);
  if (parts.length === 0) return "";
  return parts
    .map((part) => {
      let bold = Boolean(base.bold);
      let italic = Boolean(base.italic);
      let content = part;
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        bold = true;
        content = part.slice(2, -2);
      } else if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
        italic = true;
        content = part.slice(1, -1);
      }
      return buildSingleRunXml(content, { ...base, bold, italic });
    })
    .join("");
}

/**
 * Splits a Markdown-lite + LaTeX string (`$...$`, `\(...\)`, `$$...$$`, `\[...\]`, `**bold**`,
 * `*italic*`) into styled DrawingML `<a:r>` text runs and native PowerPoint OMML `<a14:m>`
 * equation zones (or clean Cambria Math Unicode runs in `"unicode"` fallback mode).
 */
function buildStyledRunsXml(
  text: string,
  base: TextRunStyle,
  mode: MathRenderMode = "unicode",
  align?: "l" | "ctr" | "r",
): string {
  const segments = splitInlineMathSegments(text);
  if (segments.length === 0) {
    return `<a:endParaRPr lang="en-US" sz="${Math.round(base.sizePt * 100)}"/>`;
  }
  const isStandaloneDisplay =
    segments.length === 1 && segments[0]!.kind === "math" && Boolean(segments[0]!.display);

  const built = segments
    .map((seg) => {
      if (seg.kind === "text") {
        return buildStyledTextFragmentXml(seg.value, base);
      }
      if (mode === "omml") {
        const omml = latexToPptxOmmlElement(seg.value, {
          sizePt: base.sizePt,
          colorHex: base.colorHex,
          display: isStandaloneDisplay,
          align: isStandaloneDisplay ? align : undefined,
        });
        if (omml) return omml;
      }
      const fallbackText = latexToUnicodeMath(seg.value);
      return buildSingleRunXml(fallbackText, {
        ...base,
        font: "Cambria Math",
        bold: false,
      });
    })
    .join("");

  return built || `<a:endParaRPr lang="en-US" sz="${Math.round(base.sizePt * 100)}"/>`;
}

function buildTextBoxXml(opts: {
  id: number;
  name: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
  paragraphs: Array<{
    text: string;
    /** When set, renders this paragraph as a native display-mode OMML equation (`a14:m`) with Unicode fallback. */
    mathLatex?: string;
    style: TextRunStyle;
    align?: "l" | "ctr" | "r";
    bulletChar?: string;
    bulletColorHex?: string;
    spaceAfterPt?: number;
    lineSpacingPct?: number;
  }>;
  fillHex?: string;
  borderHex?: string;
  rounded?: boolean;
  valign?: "t" | "ctr" | "b";
  insetIn?: number;
}): string {
  const inset = Math.max(0, inch(opts.insetIn ?? 0.08));
  const x = Math.max(0, Math.round(opts.x));
  const y = Math.max(0, Math.round(opts.y));
  const cx = Math.max(12700, Math.round(opts.cx));
  const cy = Math.max(12700, Math.round(opts.cy));
  const prst = opts.rounded ? "roundRect" : "rect";
  const avLst = opts.rounded ? '<a:avLst><a:gd name="adj" fmla="val 4500"/></a:avLst>' : "<a:avLst/>";
  const fillXml = opts.fillHex
    ? `<a:solidFill><a:srgbClr val="${safeHex(opts.fillHex)}"/></a:solidFill>`
    : "<a:noFill/>";
  const lnXml = opts.borderHex
    ? `<a:ln w="9525"><a:solidFill><a:srgbClr val="${safeHex(opts.borderHex)}"/></a:solidFill></a:ln>`
    : "<a:ln><a:noFill/></a:ln>";

  const hasMath = opts.paragraphs.some(
    (p) => Boolean(p.mathLatex?.trim()) || containsMathExpression(p.text),
  );

  const renderShape = (mode: MathRenderMode): string => {
    const pXml = opts.paragraphs
      .map((p) => {
        const algn = p.align ?? "l";
        const spcAft =
          typeof p.spaceAfterPt === "number"
            ? `<a:spcAft><a:spcPts val="${Math.max(0, Math.round(p.spaceAfterPt * 100))}"/></a:spcAft>`
            : "";
        const lnSpc =
          typeof p.lineSpacingPct === "number"
            ? `<a:lnSpc><a:spcPct val="${Math.max(10000, Math.round(p.lineSpacingPct * 1000))}"/></a:lnSpc>`
            : "";
        const bulletXml = p.bulletChar
          ? `${p.bulletColorHex ? `<a:buClr><a:srgbClr val="${safeHex(p.bulletColorHex)}"/></a:buClr>` : ""}<a:buChar char="${escapeXml(p.bulletChar)}"/>`
          : "<a:buNone/>";
        const indentAttr = p.bulletChar ? ' marL="240000" indent="-180000"' : "";

        let runs: string;
        if (p.mathLatex?.trim()) {
          if (mode === "omml") {
            const omml = latexToPptxOmmlElement(p.mathLatex, {
              sizePt: p.style.sizePt,
              colorHex: p.style.colorHex,
              display: true,
              align: algn,
            });
            runs =
              omml ??
              buildSingleRunXml(latexToUnicodeMath(p.mathLatex), {
                ...p.style,
                font: "Cambria Math",
                bold: false,
              });
          } else {
            runs = buildSingleRunXml(latexToUnicodeMath(p.mathLatex), {
              ...p.style,
              font: "Cambria Math",
              bold: false,
            });
          }
        } else {
          runs = buildStyledRunsXml(p.text, p.style, mode, algn);
        }

        const paraSz = Math.max(600, Math.round(p.style.sizePt * 100));
        const paraColor = safeHex(p.style.colorHex);
        const paraHasMath = Boolean(p.mathLatex?.trim()) || containsMathExpression(p.text);
        const defRPrXml =
          paraHasMath && mode === "omml"
            ? `<a:defRPr lang="en-US" sz="${paraSz}" dirty="0">` +
              `<a:solidFill><a:srgbClr val="${paraColor}"/></a:solidFill>` +
              `<a:latin typeface="Cambria Math"/><a:ea typeface="Cambria Math"/><a:cs typeface="Cambria Math"/>` +
              `</a:defRPr>`
            : "";
        const endPara = runs.includes("<a:endParaRPr")
          ? ""
          : paraHasMath && mode === "omml"
            ? `<a:endParaRPr lang="en-US" sz="${paraSz}" dirty="0"><a:solidFill><a:srgbClr val="${paraColor}"/></a:solidFill><a:latin typeface="Cambria Math"/><a:ea typeface="Cambria Math"/><a:cs typeface="Cambria Math"/></a:endParaRPr>`
            : `<a:endParaRPr lang="en-US" sz="${paraSz}" dirty="0"/>`;
        return (
          `<a:p>` +
          `<a:pPr algn="${algn}"${indentAttr}>${lnSpc}${spcAft}${bulletXml}${defRPrXml}</a:pPr>` +
          `${runs}${endPara}` +
          `</a:p>`
        );
      })
      .join("");

    return (
      `<p:sp>` +
      `<p:nvSpPr>` +
      `<p:cNvPr id="${opts.id}" name="${escapeXml(opts.name)}"/>` +
      `<p:cNvSpPr txBox="${opts.fillHex || opts.borderHex ? "0" : "1"}"/>` +
      `<p:nvPr/>` +
      `</p:nvSpPr>` +
      `<p:spPr>` +
      `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
      `<a:prstGeom prst="${prst}">${avLst}</a:prstGeom>` +
      `${fillXml}${lnXml}` +
      `</p:spPr>` +
      `<p:txBody>` +
      `<a:bodyPr wrap="square" lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="${opts.valign ?? "t"}"/>` +
      `<a:lstStyle/>` +
      `${pXml}` +
      `</p:txBody>` +
      `</p:sp>`
    );
  };

  if (!hasMath) {
    return renderShape("unicode");
  }
  return wrapMathAlternateContent(renderShape("omml"), renderShape("unicode"));
}

function buildAccentRuleXml(opts: {
  id: number;
  x: number;
  y: number;
  cx: number;
  cy: number;
  colorHex: string;
}): string {
  const x = Math.max(0, Math.round(opts.x));
  const y = Math.max(0, Math.round(opts.y));
  const cx = Math.max(12700, Math.round(opts.cx));
  const cy = Math.max(6350, Math.round(opts.cy));
  return (
    `<p:sp>` +
    `<p:nvSpPr><p:cNvPr id="${opts.id}" name="AccentRule${opts.id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>` +
    `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    `<a:solidFill><a:srgbClr val="${safeHex(opts.colorHex)}"/></a:solidFill>` +
    `<a:ln><a:noFill/></a:ln>` +
    `</p:spPr>` +
    `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>` +
    `</p:sp>`
  );
}

function buildPictureXml(opts: {
  id: number;
  name: string;
  relId: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
}): string {
  const x = Math.max(0, Math.round(opts.x));
  const y = Math.max(0, Math.round(opts.y));
  const cx = Math.max(12700, Math.round(opts.cx));
  const cy = Math.max(12700, Math.round(opts.cy));
  return (
    `<p:pic>` +
    `<p:nvPicPr>` +
    `<p:cNvPr id="${opts.id}" name="${escapeXml(opts.name)}"/>` +
    `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>` +
    `<p:nvPr/>` +
    `</p:nvPicPr>` +
    `<p:blipFill>` +
    `<a:blip r:embed="${opts.relId}"/>` +
    `<a:stretch><a:fillRect/></a:stretch>` +
    `</p:blipFill>` +
    `<p:spPr>` +
    `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    `</p:spPr>` +
    `</p:pic>`
  );
}

function buildNativeTableXml(opts: {
  id: number;
  x: number;
  y: number;
  cx: number;
  cy: number;
  headers: string[];
  rows: string[][];
  highlightRowIndex?: number;
  theme: SlideThemeSpec;
}): string {
  const cols = Math.max(1, opts.headers.length);
  const totalW = Math.max(inch(2), Math.round(opts.cx));
  const firstColW = cols > 2 ? Math.round(totalW * 0.3) : Math.floor(totalW / cols);
  const restColW = cols > 1 ? Math.floor((totalW - firstColW) / (cols - 1)) : totalW;
  const colWidths = opts.headers.map((_, i) => (i === 0 ? firstColW : restColW));
  const assigned = colWidths.reduce((acc, w) => acc + w, 0);
  if (colWidths.length > 0 && assigned !== totalW) {
    colWidths[colWidths.length - 1] = Math.max(
      inch(0.4),
      colWidths[colWidths.length - 1]! + (totalW - assigned),
    );
  }
  const rowCount = opts.rows.length + 1;
  const rowH = Math.max(inch(0.42), Math.min(inch(0.66), Math.floor(Math.max(inch(1.2), opts.cy) / rowCount)));

  const cellBorder = (colorHex: string) => {
    const c = safeHex(colorHex);
    const fill = `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill><a:prstDash val="solid"/>`;
    return (
      `<a:lnL w="6350" cap="flat" cmpd="sng" algn="ctr">${fill}</a:lnL>` +
      `<a:lnR w="6350" cap="flat" cmpd="sng" algn="ctr">${fill}</a:lnR>` +
      `<a:lnT w="6350" cap="flat" cmpd="sng" algn="ctr">${fill}</a:lnT>` +
      `<a:lnB w="6350" cap="flat" cmpd="sng" algn="ctr">${fill}</a:lnB>`
    );
  };

  const tableHasMath =
    opts.headers.some((h) => containsMathExpression(h)) ||
    opts.rows.some((row) => row.some((cell) => containsMathExpression(cell)));

  const renderTable = (mode: MathRenderMode): string => {
    const headerCells = opts.headers
      .map((h, idx) => {
        const cellHasMath = mode === "omml" && containsMathExpression(h);
        const cellColor = safeHex(opts.theme.inkHex);
        const runs = buildStyledRunsXml(
          h,
          {
            font: opts.theme.bodyFont,
            sizePt: 13.5,
            colorHex: opts.theme.inkHex,
            bold: true,
          },
          mode,
          idx === 0 ? "l" : "ctr",
        );
        const pPr = cellHasMath
          ? `<a:pPr algn="${idx === 0 ? "l" : "ctr"}"><a:defRPr lang="en-US" sz="1350" dirty="0"><a:solidFill><a:srgbClr val="${cellColor}"/></a:solidFill><a:latin typeface="Cambria Math"/></a:defRPr></a:pPr>`
          : `<a:pPr algn="${idx === 0 ? "l" : "ctr"}"/>`;
        const endPara = runs.includes("<a:endParaRPr")
          ? ""
          : cellHasMath
            ? `<a:endParaRPr lang="en-US" sz="1350" dirty="0"><a:solidFill><a:srgbClr val="${cellColor}"/></a:solidFill><a:latin typeface="Cambria Math"/></a:endParaRPr>`
            : '<a:endParaRPr lang="en-US" sz="1350" dirty="0"/>';
        return (
          `<a:tc>` +
          `<a:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>` +
          `<a:p>${pPr}${runs}${endPara}</a:p>` +
          `</a:txBody>` +
          `<a:tcPr marL="91440" marR="91440" marT="54864" marB="54864" anchor="ctr">` +
          `${cellBorder(opts.theme.borderHex)}` +
          `<a:solidFill><a:srgbClr val="${safeHex(opts.theme.accentSoftHex)}"/></a:solidFill>` +
          `</a:tcPr>` +
          `</a:tc>`
        );
      })
      .join("");

    const bodyRows = opts.rows
      .map((row, rIdx) => {
        const isHi = opts.highlightRowIndex === rIdx;
        const fillHex = isHi
          ? opts.theme.accentSoftHex
          : rIdx % 2 === 1
            ? opts.theme.canvasHex
            : opts.theme.cardHex;
        const cells = opts.headers
          .map((_, cIdx) => {
            const val = row[cIdx] ?? "—";
            const cellHasMath = mode === "omml" && containsMathExpression(val);
            const cellColor = safeHex(isHi ? opts.theme.accentHex : opts.theme.inkHex);
            const runs = buildStyledRunsXml(
              val,
              {
                font: opts.theme.bodyFont,
                sizePt: 13,
                colorHex: isHi ? opts.theme.accentHex : opts.theme.inkHex,
                bold: isHi || cIdx === 0,
              },
              mode,
              cIdx === 0 ? "l" : "ctr",
            );
            const pPr = cellHasMath
              ? `<a:pPr algn="${cIdx === 0 ? "l" : "ctr"}"><a:defRPr lang="en-US" sz="1300" dirty="0"><a:solidFill><a:srgbClr val="${cellColor}"/></a:solidFill><a:latin typeface="Cambria Math"/></a:defRPr></a:pPr>`
              : `<a:pPr algn="${cIdx === 0 ? "l" : "ctr"}"/>`;
            const endPara = runs.includes("<a:endParaRPr")
              ? ""
              : cellHasMath
                ? `<a:endParaRPr lang="en-US" sz="1300" dirty="0"><a:solidFill><a:srgbClr val="${cellColor}"/></a:solidFill><a:latin typeface="Cambria Math"/></a:endParaRPr>`
                : '<a:endParaRPr lang="en-US" sz="1300" dirty="0"/>';
            return (
              `<a:tc>` +
              `<a:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>` +
              `<a:p>${pPr}${runs}${endPara}</a:p>` +
              `</a:txBody>` +
              `<a:tcPr marL="91440" marR="91440" marT="54864" marB="54864" anchor="ctr">` +
              `${cellBorder(opts.theme.borderHex)}` +
              `<a:solidFill><a:srgbClr val="${safeHex(fillHex)}"/></a:solidFill>` +
              `</a:tcPr>` +
              `</a:tc>`
            );
          })
          .join("");
        return `<a:tr h="${rowH}">${cells}</a:tr>`;
      })
      .join("");

    return (
      `<p:graphicFrame>` +
      `<p:nvGraphicFramePr>` +
      `<p:cNvPr id="${opts.id}" name="DataTable"/>` +
      `<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr>` +
      `<p:nvPr/>` +
      `</p:nvGraphicFramePr>` +
      `<p:xfrm><a:off x="${Math.max(0, Math.round(opts.x))}" y="${Math.max(0, Math.round(opts.y))}"/><a:ext cx="${totalW}" cy="${rowH * rowCount}"/></p:xfrm>` +
      `<a:graphic>` +
      `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
      `<a:tbl>` +
      `<a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>` +
      `<a:tblGrid>${colWidths.map((w) => `<a:gridCol w="${w}"/>`).join("")}</a:tblGrid>` +
      `<a:tr h="${rowH}">${headerCells}</a:tr>` +
      `${bodyRows}` +
      `</a:tbl>` +
      `</a:graphicData>` +
      `</a:graphic>` +
      `</p:graphicFrame>`
    );
  };

  if (!tableHasMath) {
    return renderTable("unicode");
  }
  return wrapMathAlternateContent(renderTable("omml"), renderTable("unicode"));
}

interface EmbeddedMediaEntry {
  filename: string;
  ext: "png" | "jpg";
  bytes: Uint8Array;
  width: number;
  height: number;
}

function buildSlideXmlAndRels(input: {
  slide: SlideItem;
  slideIndex: number;
  totalSlides: number;
  deck: PrismSlideDeck;
  theme: SlideThemeSpec;
  figById: Map<string, SlideFigureCandidate>;
  allocateMedia: (fig: SlideFigureCandidate) => EmbeddedMediaEntry | null;
}): {
  slideXml: string;
  slideRelsXml: string;
  notesXml: string;
  notesRelsXml: string;
} {
  const { slide, slideIndex, totalSlides, deck, theme, figById, allocateMedia } = input;
  const shapes: string[] = [];
  let nextShapeId = 2;
  const extraRels: Array<{ id: string; type: string; target: string }> = [];

  const isHeroCover =
    ((slide.layout === "title" && slideIndex === 0) || slide.layout === "section") &&
    theme.darkHeroSlides;
  const bgHex = isHeroCover ? theme.heroCanvasHex : theme.canvasHex;
  const inkHex = isHeroCover ? theme.heroInkHex : theme.inkHex;
  const mutedHex = isHeroCover ? theme.heroMutedHex : theme.mutedHex;

  const marginX = inch(0.68);
  const contentW = SLIDE_CX - marginX * 2;

  if (slide.layout === "section") {
    // Full-bleed keynote chapter / section divider slide
    shapes.push(
      buildAccentRuleXml({
        id: nextShapeId++,
        x: marginX,
        y: inch(2.35),
        cx: inch(1.4),
        cy: inch(0.08),
        colorHex: theme.accentHex,
      }),
    );

    if (slide.eyebrow) {
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "SectionEyebrow",
          x: marginX,
          y: inch(1.85),
          cx: contentW,
          cy: inch(0.4),
          paragraphs: [
            {
              text: slide.eyebrow.toUpperCase(),
              style: { font: theme.bodyFont, sizePt: 13, colorHex: theme.accentHex, bold: true },
            },
          ],
          insetIn: 0,
        }),
      );
    }

    shapes.push(
      buildTextBoxXml({
        id: nextShapeId++,
        name: "SectionTitle",
        x: marginX,
        y: inch(2.62),
        cx: contentW,
        cy: inch(1.9),
        paragraphs: [
          {
            text: slide.title,
            style: { font: theme.headingFont, sizePt: 40, colorHex: inkHex, bold: true },
            lineSpacingPct: 112,
          },
        ],
        insetIn: 0,
      }),
    );

    if (slide.subtitle) {
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "SectionSubtitle",
          x: marginX,
          y: inch(4.58),
          cx: Math.round(contentW * 0.85),
          cy: inch(1.1),
          paragraphs: [
            {
              text: slide.subtitle,
              style: { font: theme.bodyFont, sizePt: 18, colorHex: mutedHex },
              lineSpacingPct: 128,
            },
          ],
          insetIn: 0,
        }),
      );
    }

    shapes.push(
      buildTextBoxXml({
        id: nextShapeId++,
        name: "SlideNumber",
        x: marginX + Math.round(contentW * 0.86),
        y: SLIDE_CY - inch(0.46),
        cx: Math.round(contentW * 0.14),
        cy: inch(0.32),
        paragraphs: [
          {
            text: `${slideIndex + 1} / ${totalSlides}`,
            style: { font: theme.bodyFont, sizePt: 10.5, colorHex: mutedHex, bold: true },
            align: "r",
          },
        ],
        insetIn: 0,
      }),
    );
  } else if (slide.layout === "title" && slideIndex === 0) {
    // Editorial keynote cover slide
    shapes.push(
      buildAccentRuleXml({
        id: nextShapeId++,
        x: marginX,
        y: inch(1.55),
        cx: inch(1.1),
        cy: inch(0.06),
        colorHex: theme.accentHex,
      }),
    );

    if (deck.venueYear) {
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "VenueBadge",
          x: marginX,
          y: inch(1.12),
          cx: contentW,
          cy: inch(0.38),
          paragraphs: [
            {
              text: deck.venueYear.toUpperCase(),
              style: { font: theme.bodyFont, sizePt: 12, colorHex: theme.accentHex, bold: true },
            },
          ],
          insetIn: 0,
        }),
      );
    }

    shapes.push(
      buildTextBoxXml({
        id: nextShapeId++,
        name: "CoverTitle",
        x: marginX,
        y: inch(1.8),
        cx: contentW,
        cy: inch(2.15),
        paragraphs: [
          {
            text: slide.title || deck.title || "Untitled Presentation",
            style: { font: theme.headingFont, sizePt: 38, colorHex: inkHex, bold: true },
            lineSpacingPct: 112,
          },
        ],
        insetIn: 0,
      }),
    );

    const sub = slide.subtitle || deck.subtitle;
    if (sub) {
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "CoverSubtitle",
          x: marginX,
          y: inch(4.08),
          cx: Math.round(contentW * 0.88),
          cy: inch(1.1),
          paragraphs: [
            {
              text: sub,
              style: { font: theme.bodyFont, sizePt: 18, colorHex: mutedHex },
              lineSpacingPct: 128,
            },
          ],
          insetIn: 0,
        }),
      );
    }

    if (deck.authorsLine) {
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "CoverAuthors",
          x: marginX,
          y: inch(5.8),
          cx: contentW,
          cy: inch(0.6),
          paragraphs: [
            {
              text: deck.authorsLine,
              style: { font: theme.bodyFont, sizePt: 14, colorHex: mutedHex },
            },
          ],
          insetIn: 0,
        }),
      );
    }
  } else {
    // Standard content slide header: eyebrow + Assertion-Evidence headline
    let cursorY = inch(0.45);
    if (slide.eyebrow) {
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "Eyebrow",
          x: marginX,
          y: cursorY,
          cx: contentW,
          cy: inch(0.32),
          paragraphs: [
            {
              text: slide.eyebrow.toUpperCase(),
              style: { font: theme.bodyFont, sizePt: 11, colorHex: theme.accentHex, bold: true },
            },
          ],
          insetIn: 0,
        }),
      );
      cursorY += inch(0.34);
    }

    shapes.push(
      buildTextBoxXml({
        id: nextShapeId++,
        name: "SlideHeadline",
        x: marginX,
        y: cursorY,
        cx: contentW,
        cy: inch(0.95),
        paragraphs: [
          {
            text: slide.title,
            style: { font: theme.headingFont, sizePt: 25, colorHex: inkHex, bold: true },
            lineSpacingPct: 112,
          },
        ],
        insetIn: 0,
      }),
    );
    cursorY += inch(0.98);

    // Subtle hairline divider
    shapes.push(
      buildAccentRuleXml({
        id: nextShapeId++,
        x: marginX,
        y: cursorY,
        cx: contentW,
        cy: 12700, // 1pt crisp hairline
        colorHex: theme.borderHex,
      }),
    );
    cursorY += inch(0.22);

    // Optional Hero KPI Metric Strip (for non-metrics layouts; `metrics` layout renders hero KPI grid below)
    if (slide.layout !== "metrics" && slide.metrics && slide.metrics.length > 0) {
      const mCount = Math.min(3, slide.metrics.length);
      const gap = inch(0.24);
      const cardW = Math.floor((contentW - gap * (mCount - 1)) / mCount);
      const cardH = inch(1.06);
      for (let i = 0; i < mCount; i += 1) {
        const m = slide.metrics[i]!;
        const valColor =
          m.emphasis === "positive"
            ? theme.highlightHex
            : m.emphasis === "neutral"
              ? inkHex
              : theme.accentHex;
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: `MetricCard${i + 1}`,
            x: marginX + i * (cardW + gap),
            y: cursorY,
            cx: cardW,
            cy: cardH,
            fillHex: theme.cardHex,
            borderHex: theme.borderHex,
            rounded: true,
            valign: "ctr",
            insetIn: 0.14,
            paragraphs: [
              {
                text: m.value,
                style: { font: theme.headingFont, sizePt: 26, colorHex: valColor, bold: true },
                spaceAfterPt: 2,
              },
              {
                text: m.label,
                style: { font: theme.bodyFont, sizePt: 11.5, colorHex: mutedHex },
              },
            ],
          }),
        );
      }
      cursorY += cardH + inch(0.24);
    }

    const footerReserve = slide.takeawayCallout ? inch(1.22) : inch(0.68);
    const availH = Math.max(inch(1.8), SLIDE_CY - cursorY - footerReserve);

    // Body layout dispatch
    if (slide.layout === "figure-full" && slide.figureRefId && figById.has(slide.figureRefId)) {
      const fig = figById.get(slide.figureRefId)!;
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "FullFigureCardBg",
          x: marginX,
          y: cursorY,
          cx: contentW,
          cy: availH,
          fillHex: theme.cardHex,
          borderHex: theme.borderHex,
          rounded: true,
          paragraphs: [{ text: "", style: { font: theme.bodyFont, sizePt: 10, colorHex: mutedHex } }],
        }),
      );

      const media = allocateMedia(fig);
      const capH = inch(0.42);
      const imgPad = inch(0.16);
      const boxW = contentW - imgPad * 2;
      const boxH = Math.max(inch(1.4), availH - capH - imgPad * 2);

      if (media) {
        const relId = `rId${3 + extraRels.length}`;
        extraRels.push({
          id: relId,
          type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
          target: `../media/${media.filename}`,
        });
        const safeImgW = Math.max(1, Math.round(media.width || 1200));
        const safeImgH = Math.max(1, Math.round(media.height || 800));
        const imgAspect = safeImgW / safeImgH;
        const boxAspect = boxW / Math.max(1, boxH);
        let drawW = boxW;
        let drawH = boxH;
        if (imgAspect > boxAspect) {
          drawH = Math.round(boxW / imgAspect);
        } else {
          drawW = Math.round(boxH * imgAspect);
        }
        drawW = Math.max(12700, Math.min(boxW, drawW));
        drawH = Math.max(12700, Math.min(boxH, drawH));
        const drawX = marginX + imgPad + Math.round((boxW - drawW) / 2);
        const drawY = cursorY + imgPad + Math.round((boxH - drawH) / 2);
        shapes.push(
          buildPictureXml({
            id: nextShapeId++,
            name: fig.label,
            relId,
            x: drawX,
            y: drawY,
            cx: drawW,
            cy: drawH,
          }),
        );
      }

      const capText = slide.figureCaptionOverride || `${fig.label} (p. ${fig.pageNumber}): ${fig.caption}`;
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "FullFigureCaption",
          x: marginX + imgPad,
          y: cursorY + availH - capH - inch(0.05),
          cx: boxW,
          cy: capH,
          paragraphs: [
            {
              text: capText.slice(0, 180),
              style: { font: theme.bodyFont, sizePt: 11, colorHex: mutedHex, italic: true },
              align: "ctr",
            },
          ],
          insetIn: 0.02,
        }),
      );
    } else if (slide.layout === "timeline" && slide.timelineSteps && slide.timelineSteps.length > 0) {
      const steps = slide.timelineSteps.slice(0, 5);
      const count = steps.length;
      const gap = inch(0.22);
      const cardW = Math.floor((contentW - gap * (count - 1)) / count);
      const hasBullets = Boolean(slide.bullets && slide.bullets.length > 0);
      const cardH = hasBullets ? Math.min(inch(2.35), Math.round(availH * 0.58)) : Math.min(inch(3.2), availH);

      // Horizontal spine accent bar behind/above cards
      shapes.push(
        buildAccentRuleXml({
          id: nextShapeId++,
          x: marginX,
          y: cursorY + inch(0.18),
          cx: contentW,
          cy: inch(0.04),
          colorHex: theme.accentSoftHex,
        }),
      );

      steps.forEach((step, sIdx) => {
        const x = marginX + sIdx * (cardW + gap);
        const paras: Parameters<typeof buildTextBoxXml>[0]["paragraphs"] = [
          {
            text: (step.stepLabel || `0${sIdx + 1}`).toUpperCase(),
            style: { font: theme.bodyFont, sizePt: 11, colorHex: theme.accentHex, bold: true },
            spaceAfterPt: 4,
          },
          {
            text: step.title,
            style: { font: theme.headingFont, sizePt: count >= 5 ? 13.5 : 15.5, colorHex: inkHex, bold: true },
            spaceAfterPt: 6,
            lineSpacingPct: 114,
          },
        ];
        if (step.detail) {
          paras.push({
            text: step.detail,
            style: { font: theme.bodyFont, sizePt: count >= 5 ? 11 : 12.5, colorHex: mutedHex },
            lineSpacingPct: 120,
          });
        }
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: `TimelineStep${sIdx + 1}`,
            x,
            y: cursorY + inch(0.32),
            cx: cardW,
            cy: Math.max(inch(1.4), cardH - inch(0.32)),
            fillHex: theme.cardHex,
            borderHex: sIdx === count - 1 ? theme.accentHex : theme.borderHex,
            rounded: true,
            insetIn: 0.16,
            paragraphs: paras,
          }),
        );
      });

      if (hasBullets) {
        const bulletsY = cursorY + cardH + inch(0.22);
        const bulletsH = Math.max(inch(0.9), availH - cardH - inch(0.22));
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "TimelineBullets",
            x: marginX,
            y: bulletsY,
            cx: contentW,
            cy: bulletsH,
            paragraphs: slide.bullets!.slice(0, 3).map((b) => ({
              text: b,
              style: { font: theme.bodyFont, sizePt: 14, colorHex: inkHex },
              bulletChar: "▸",
              bulletColorHex: theme.accentHex,
              spaceAfterPt: 7,
              lineSpacingPct: 120,
            })),
            insetIn: 0.04,
          }),
        );
      }
    } else if (slide.layout === "metrics" && slide.metrics && slide.metrics.length > 0) {
      const mList = slide.metrics.slice(0, 4);
      const count = mList.length;
      const gap = inch(0.26);
      const cardW = Math.floor((contentW - gap * (count - 1)) / count);
      const hasBullets = Boolean(slide.bullets && slide.bullets.length > 0);
      const cardH = hasBullets ? Math.min(inch(2.15), Math.round(availH * 0.54)) : Math.min(inch(2.85), availH);

      mList.forEach((m, i) => {
        const valColor =
          m.emphasis === "positive"
            ? theme.highlightHex
            : m.emphasis === "neutral"
              ? inkHex
              : theme.accentHex;
        const x = marginX + i * (cardW + gap);
        shapes.push(
          buildAccentRuleXml({
            id: nextShapeId++,
            x,
            y: cursorY,
            cx: cardW,
            cy: inch(0.06),
            colorHex: valColor,
          }),
        );
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: `HeroMetricCard${i + 1}`,
            x,
            y: cursorY + inch(0.06),
            cx: cardW,
            cy: cardH - inch(0.06),
            fillHex: theme.cardHex,
            borderHex: theme.borderHex,
            rounded: true,
            valign: "ctr",
            insetIn: 0.18,
            paragraphs: [
              {
                text: m.value,
                style: {
                  font: theme.headingFont,
                  sizePt: count >= 4 ? 28 : 34,
                  colorHex: valColor,
                  bold: true,
                },
                align: "ctr",
                spaceAfterPt: 6,
              },
              {
                text: m.label,
                style: { font: theme.bodyFont, sizePt: 13, colorHex: mutedHex },
                align: "ctr",
                lineSpacingPct: 120,
              },
            ],
          }),
        );
      });

      if (hasBullets) {
        const bulletsY = cursorY + cardH + inch(0.26);
        const bulletsH = Math.max(inch(1.0), availH - cardH - inch(0.26));
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "MetricsBullets",
            x: marginX,
            y: bulletsY,
            cx: contentW,
            cy: bulletsH,
            paragraphs: slide.bullets!.slice(0, 3).map((b) => ({
              text: b,
              style: { font: theme.bodyFont, sizePt: 14.5, colorHex: inkHex },
              bulletChar: "▸",
              bulletColorHex: theme.accentHex,
              spaceAfterPt: 8,
              lineSpacingPct: 122,
            })),
            insetIn: 0.04,
          }),
        );
      }
    } else if (
      slide.layout === "chart" &&
      slide.chartData &&
      slide.chartData.categories.length > 0 &&
      slide.chartData.series.length > 0
    ) {
      const cd = slide.chartData;
      const unit = cd.unit ?? "";
      const hasBullets = Boolean(slide.bullets && slide.bullets.length > 0);
      const gap = inch(0.32);
      const chartCardW = hasBullets ? Math.round(contentW * 0.6) : contentW;
      const rightW = contentW - chartCardW - gap;

      // Chart outer card frame
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "ChartCardBg",
          x: marginX,
          y: cursorY,
          cx: chartCardW,
          cy: availH,
          fillHex: theme.cardHex,
          borderHex: theme.borderHex,
          rounded: true,
          paragraphs: [{ text: "", style: { font: theme.bodyFont, sizePt: 9, colorHex: mutedHex } }],
        }),
      );

      const padX = inch(0.22);
      const padTop = inch(0.16);
      const headerText = [cd.title, cd.yAxisLabel ? `(${cd.yAxisLabel})` : ""].filter(Boolean).join(" ");
      let plotTop = cursorY + padTop;
      if (headerText) {
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "ChartTitle",
            x: marginX + padX,
            y: plotTop,
            cx: chartCardW - padX * 2,
            cy: inch(0.32),
            paragraphs: [
              {
                text: headerText,
                style: { font: theme.headingFont, sizePt: 13, colorHex: inkHex, bold: true },
              },
            ],
            insetIn: 0,
          }),
        );
        plotTop += inch(0.36);
      }

      const capReserve = cd.caption ? inch(0.36) : inch(0.14);
      const legendReserve = cd.series.length > 1 ? inch(0.3) : 0;
      const plotH = Math.max(inch(1.4), cursorY + availH - capReserve - legendReserve - plotTop);
      const plotW = chartCardW - padX * 2;
      const allVals = cd.series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
      const maxVal = Math.max(1e-6, ...allVals.map((v) => Math.abs(v)));
      const palette = [theme.accentHex, theme.highlightHex, mutedHex, "64748B"];
      const getSeriesColor = (sIdx: number) =>
        cd.series[sIdx]?.highlight ? theme.accentHex : palette[sIdx % palette.length]!;

      if (cd.chartType === "horizontal-bar") {
        const catCount = cd.categories.length;
        const rowH = Math.floor(plotH / Math.max(1, catCount));
        const labelW = Math.round(plotW * 0.3);
        const valW = inch(0.76);
        const barTrackW = Math.max(inch(1.2), plotW - labelW - valW - inch(0.16));

        cd.categories.forEach((cat, cIdx) => {
          const rowY = plotTop + cIdx * rowH;
          shapes.push(
            buildTextBoxXml({
              id: nextShapeId++,
              name: `ChartCat${cIdx + 1}`,
              x: marginX + padX,
              y: rowY,
              cx: labelW,
              cy: rowH,
              valign: "ctr",
              paragraphs: [
                {
                  text: cat,
                  style: { font: theme.bodyFont, sizePt: 11, colorHex: inkHex, bold: cIdx === catCount - 1 },
                  align: "r",
                },
              ],
              insetIn: 0.04,
            }),
          );

          const primarySeries = cd.series.find((s) => s.highlight) ?? cd.series[0];
          const primaryVal = primarySeries?.values[cIdx] ?? 0;
          const isBest = primaryVal === Math.max(...(primarySeries?.values ?? [0]));
          const barW = Math.max(inch(0.12), Math.round((Math.abs(primaryVal) / maxVal) * barTrackW));
          const barH = Math.min(inch(0.32), Math.max(inch(0.16), Math.round(rowH * 0.56)));
          const barY = rowY + Math.round((rowH - barH) / 2);
          shapes.push(
            buildAccentRuleXml({
              id: nextShapeId++,
              x: marginX + padX + labelW + inch(0.08),
              y: barY,
              cx: barW,
              cy: barH,
              colorHex: isBest ? theme.accentHex : theme.highlightHex,
            }),
          );
          shapes.push(
            buildTextBoxXml({
              id: nextShapeId++,
              name: `ChartVal${cIdx + 1}`,
              x: marginX + padX + labelW + inch(0.12) + barW,
              y: rowY,
              cx: valW,
              cy: rowH,
              valign: "ctr",
              paragraphs: [
                {
                  text: `${primaryVal}${unit}`,
                  style: {
                    font: theme.bodyFont,
                    sizePt: 11,
                    colorHex: isBest ? theme.accentHex : mutedHex,
                    bold: isBest,
                  },
                },
              ],
              insetIn: 0.02,
            }),
          );
        });
      } else {
        // Vertical bar / grouped bar / line-step vector chart
        const catCount = cd.categories.length;
        const seriesCount = cd.series.length;
        const axisLabelH = inch(0.38);
        const valLabelH = inch(0.24);
        const usableBarH = Math.max(inch(0.9), plotH - axisLabelH - valLabelH);
        const baselineY = plotTop + valLabelH + usableBarH;

        // Baseline axis rule
        shapes.push(
          buildAccentRuleXml({
            id: nextShapeId++,
            x: marginX + padX,
            y: baselineY,
            cx: plotW,
            cy: 12700,
            colorHex: theme.borderHex,
          }),
        );

        const groupW = Math.floor(plotW / Math.max(1, catCount));
        const innerPad = Math.round(groupW * 0.16);
        const barSlotW = Math.max(inch(0.16), Math.floor((groupW - innerPad * 2) / Math.max(1, seriesCount)));
        const barGap = seriesCount > 1 ? inch(0.04) : 0;

        cd.categories.forEach((cat, cIdx) => {
          const gx = marginX + padX + cIdx * groupW;
          cd.series.forEach((s, sIdx) => {
            const val = s.values[cIdx] ?? 0;
            const barH = Math.max(inch(0.08), Math.round((Math.abs(val) / maxVal) * usableBarH));
            const bx = gx + innerPad + sIdx * barSlotW;
            const bw = Math.max(inch(0.12), barSlotW - barGap);
            const by = baselineY - barH;
            const colorHex =
              seriesCount === 1
                ? val === Math.max(...s.values)
                  ? theme.accentHex
                  : theme.highlightHex
                : getSeriesColor(sIdx);

            shapes.push(
              buildAccentRuleXml({
                id: nextShapeId++,
                x: bx,
                y: by,
                cx: bw,
                cy: barH,
                colorHex,
              }),
            );
            shapes.push(
              buildTextBoxXml({
                id: nextShapeId++,
                name: `ChartBarVal_${cIdx}_${sIdx}`,
                x: Math.max(marginX + padX, bx - inch(0.1)),
                y: Math.max(plotTop, by - valLabelH),
                cx: bw + inch(0.2),
                cy: valLabelH,
                paragraphs: [
                  {
                    text: `${val}${unit}`,
                    style: {
                      font: theme.bodyFont,
                      sizePt: catCount >= 6 || seriesCount >= 3 ? 9 : 10.5,
                      colorHex: colorHex === theme.accentHex ? theme.accentHex : inkHex,
                      bold: colorHex === theme.accentHex,
                    },
                    align: "ctr",
                  },
                ],
                insetIn: 0,
              }),
            );
          });

          shapes.push(
            buildTextBoxXml({
              id: nextShapeId++,
              name: `ChartXLabel${cIdx + 1}`,
              x: gx,
              y: baselineY + inch(0.04),
              cx: groupW,
              cy: axisLabelH,
              paragraphs: [
                {
                  text: cat,
                  style: {
                    font: theme.bodyFont,
                    sizePt: catCount >= 6 ? 9.5 : 10.5,
                    colorHex: mutedHex,
                    bold: cIdx === catCount - 1,
                  },
                  align: "ctr",
                },
              ],
              insetIn: 0.02,
            }),
          );
        });
      }

      if (cd.series.length > 1) {
        const legendText = cd.series.map((s) => `■ ${s.name}`).join("   ");
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "ChartLegend",
            x: marginX + padX,
            y: cursorY + availH - capReserve - legendReserve,
            cx: plotW,
            cy: legendReserve,
            paragraphs: [
              {
                text: legendText,
                style: { font: theme.bodyFont, sizePt: 10, colorHex: mutedHex, bold: true },
                align: "ctr",
              },
            ],
            insetIn: 0,
          }),
        );
      }

      if (cd.caption) {
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "ChartCaption",
            x: marginX + padX,
            y: cursorY + availH - capReserve,
            cx: plotW,
            cy: capReserve,
            paragraphs: [
              {
                text: cd.caption.slice(0, 150),
                style: { font: theme.bodyFont, sizePt: 10, colorHex: mutedHex, italic: true },
                align: "ctr",
              },
            ],
            insetIn: 0,
          }),
        );
      }

      if (hasBullets) {
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "ChartBullets",
            x: marginX + chartCardW + gap,
            y: cursorY,
            cx: rightW,
            cy: availH,
            paragraphs: slide.bullets!.slice(0, 4).map((b) => ({
              text: b,
              style: { font: theme.bodyFont, sizePt: 14.5, colorHex: inkHex },
              bulletChar: "▸",
              bulletColorHex: theme.accentHex,
              spaceAfterPt: 10,
              lineSpacingPct: 122,
            })),
            insetIn: 0.06,
          }),
        );
      }
    } else if (slide.layout === "split-figure" && slide.figureRefId && figById.has(slide.figureRefId)) {
      const fig = figById.get(slide.figureRefId)!;
      const gap = inch(0.32);
      const leftW = Math.round(contentW * 0.56);
      const rightW = contentW - leftW - gap;

      // Clean card frame for figure
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "FigureCardBg",
          x: marginX,
          y: cursorY,
          cx: leftW,
          cy: availH,
          fillHex: theme.cardHex,
          borderHex: theme.borderHex,
          rounded: true,
          paragraphs: [{ text: "", style: { font: theme.bodyFont, sizePt: 10, colorHex: mutedHex } }],
        }),
      );

      const media = allocateMedia(fig);
      const capH = inch(0.42);
      const imgPad = inch(0.14);
      const boxW = leftW - imgPad * 2;
      const boxH = Math.max(inch(1.2), availH - capH - imgPad * 2);

      if (media) {
        const relId = `rId${3 + extraRels.length}`;
        extraRels.push({
          id: relId,
          type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
          target: `../media/${media.filename}`,
        });
        const safeImgW = Math.max(1, Math.round(media.width || 1200));
        const safeImgH = Math.max(1, Math.round(media.height || 800));
        const imgAspect = safeImgW / safeImgH;
        const boxAspect = boxW / Math.max(1, boxH);
        let drawW = boxW;
        let drawH = boxH;
        if (imgAspect > boxAspect) {
          drawH = Math.round(boxW / imgAspect);
        } else {
          drawW = Math.round(boxH * imgAspect);
        }
        drawW = Math.max(12700, Math.min(boxW, drawW));
        drawH = Math.max(12700, Math.min(boxH, drawH));
        const drawX = marginX + imgPad + Math.round((boxW - drawW) / 2);
        const drawY = cursorY + imgPad + Math.round((boxH - drawH) / 2);
        shapes.push(
          buildPictureXml({
            id: nextShapeId++,
            name: fig.label,
            relId,
            x: drawX,
            y: drawY,
            cx: drawW,
            cy: drawH,
          }),
        );
      }

      const capText = slide.figureCaptionOverride || `${fig.label} (p. ${fig.pageNumber}): ${fig.caption}`;
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "FigureCaption",
          x: marginX + imgPad,
          y: cursorY + availH - capH - inch(0.05),
          cx: boxW,
          cy: capH,
          paragraphs: [
            {
              text: capText.slice(0, 140),
              style: { font: theme.bodyFont, sizePt: 10.5, colorHex: mutedHex, italic: true },
              align: "ctr",
            },
          ],
          insetIn: 0.02,
        }),
      );

      if (slide.bullets && slide.bullets.length > 0) {
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "SplitBullets",
            x: marginX + leftW + gap,
            y: cursorY,
            cx: rightW,
            cy: availH,
            paragraphs: slide.bullets.map((b) => ({
              text: b,
              style: { font: theme.bodyFont, sizePt: 15, colorHex: inkHex },
              bulletChar: "▸",
              bulletColorHex: theme.accentHex,
              spaceAfterPt: 11,
              lineSpacingPct: 124,
            })),
            insetIn: 0.06,
          }),
        );
      }
    } else if (slide.layout === "two-column") {
      const gap = inch(0.32);
      const colW = Math.floor((contentW - gap) / 2);
      const buildCol = (
        colX: number,
        title: string | undefined,
        items: string[] | undefined,
        name: string,
      ) => {
        const paras: Parameters<typeof buildTextBoxXml>[0]["paragraphs"] = [];
        if (title) {
          paras.push({
            text: title,
            style: { font: theme.headingFont, sizePt: 17, colorHex: theme.accentHex, bold: true },
            spaceAfterPt: 10,
          });
        }
        for (const b of items ?? []) {
          paras.push({
            text: b,
            style: { font: theme.bodyFont, sizePt: 14.5, colorHex: inkHex },
            bulletChar: "•",
            bulletColorHex: theme.accentHex,
            spaceAfterPt: 9,
            lineSpacingPct: 122,
          });
        }
        if (paras.length === 0) {
          paras.push({ text: "", style: { font: theme.bodyFont, sizePt: 14, colorHex: mutedHex } });
        }
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name,
            x: colX,
            y: cursorY,
            cx: colW,
            cy: availH,
            fillHex: theme.cardHex,
            borderHex: theme.borderHex,
            rounded: true,
            insetIn: 0.22,
            paragraphs: paras,
          }),
        );
      };
      buildCol(marginX, slide.leftColumnTitle, slide.leftColumnBullets, "LeftColumnCard");
      buildCol(marginX + colW + gap, slide.rightColumnTitle, slide.rightColumnBullets, "RightColumnCard");
    } else if (slide.layout === "table" && slide.tableData && slide.tableData.headers.length > 0) {
      shapes.push(
        buildNativeTableXml({
          id: nextShapeId++,
          x: marginX,
          y: cursorY,
          cx: contentW,
          cy: Math.min(availH - inch(0.45), inch(3.8)),
          headers: slide.tableData.headers,
          rows: slide.tableData.rows,
          highlightRowIndex: slide.tableData.highlightRowIndex,
          theme,
        }),
      );
      if (slide.tableData.caption) {
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "TableCaption",
            x: marginX,
            y: cursorY + availH - inch(0.42),
            cx: contentW,
            cy: inch(0.38),
            paragraphs: [
              {
                text: slide.tableData.caption,
                style: { font: theme.bodyFont, sizePt: 11, colorHex: mutedHex, italic: true },
              },
            ],
            insetIn: 0,
          }),
        );
      }
    } else if (slide.layout === "equation" && slide.equationLatex) {
      const cleanedEq = stripOuterMathDelimiters(slide.equationLatex);
      const isTallEq =
        /\\(?:frac|dfrac|tfrac|sum|prod|int|lim|min|max|arg|begin|binom|underbrace|overbrace|sqrt)/.test(
          cleanedEq,
        ) || Boolean(slide.equationCaption);
      const eqH = Math.min(availH - inch(0.6), isTallEq ? inch(1.9) : inch(1.52));
      const eqSizePt =
        cleanedEq.length <= 55
          ? 22
          : cleanedEq.length <= 95
            ? 19
            : cleanedEq.length <= 140
              ? 16.5
              : 14.5;
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "EquationBox",
          x: marginX,
          y: cursorY,
          cx: contentW,
          cy: eqH,
          fillHex: theme.cardHex,
          borderHex: theme.accentHex,
          rounded: true,
          valign: "ctr",
          insetIn: 0.18,
          paragraphs: [
            {
              text: "",
              mathLatex: cleanedEq,
              style: { font: "Cambria Math", sizePt: eqSizePt, colorHex: inkHex, bold: false },
              align: "ctr",
              spaceAfterPt: slide.equationCaption ? 8 : 0,
            },
            ...(slide.equationCaption
              ? [
                  {
                    text: slide.equationCaption,
                    style: { font: theme.bodyFont, sizePt: 12.5, colorHex: mutedHex, italic: true },
                    align: "ctr" as const,
                  },
                ]
              : []),
          ],
        }),
      );
      if (slide.bullets && slide.bullets.length > 0) {
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "EquationBullets",
            x: marginX,
            y: cursorY + eqH + inch(0.24),
            cx: contentW,
            cy: Math.max(inch(1.1), availH - eqH - inch(0.24)),
            paragraphs: slide.bullets.map((b) => ({
              text: b,
              style: { font: theme.bodyFont, sizePt: 15, colorHex: inkHex },
              bulletChar: "▸",
              bulletColorHex: theme.accentHex,
              spaceAfterPt: 9,
              lineSpacingPct: 122,
            })),
            insetIn: 0.05,
          }),
        );
      }
    } else {
      // `bullets` or `summary` layout inside a clean structured container
      const bullets = slide.bullets ?? [];
      if (bullets.length > 0) {
        shapes.push(
          buildTextBoxXml({
            id: nextShapeId++,
            name: "BodyBulletsCard",
            x: marginX,
            y: cursorY,
            cx: contentW,
            cy: availH,
            fillHex: slide.layout === "summary" ? theme.cardHex : undefined,
            borderHex: slide.layout === "summary" ? theme.borderHex : undefined,
            rounded: slide.layout === "summary",
            insetIn: slide.layout === "summary" ? 0.24 : 0.06,
            paragraphs: bullets.map((b) => ({
              text: b,
              style: { font: theme.bodyFont, sizePt: 16, colorHex: inkHex },
              bulletChar: slide.layout === "summary" ? "✓" : "▸",
              bulletColorHex: slide.layout === "summary" ? theme.highlightHex : theme.accentHex,
              spaceAfterPt: 13,
              lineSpacingPct: 128,
            })),
          }),
        );
      }
    }

    // Optional Takeaway Strip
    if (slide.takeawayCallout) {
      shapes.push(
        buildTextBoxXml({
          id: nextShapeId++,
          name: "TakeawayCallout",
          x: marginX,
          y: SLIDE_CY - inch(1.12),
          cx: contentW,
          cy: inch(0.52),
          fillHex: theme.accentSoftHex,
          borderHex: theme.accentHex,
          rounded: true,
          valign: "ctr",
          insetIn: 0.12,
          paragraphs: [
            {
              text: `**Takeaway:** ${slide.takeawayCallout}`,
              style: { font: theme.bodyFont, sizePt: 12.5, colorHex: inkHex },
            },
          ],
        }),
      );
    }

    // Citation Footer & Slide Number
    const footerCitations = slide.citations
      .map((c) => `${c.authorYear || c.paperTitle}, p. ${c.pageNumber}`)
      .join(" · ");
    shapes.push(
      buildTextBoxXml({
        id: nextShapeId++,
        name: "SlideFooter",
        x: marginX,
        y: SLIDE_CY - inch(0.46),
        cx: Math.round(contentW * 0.85),
        cy: inch(0.32),
        paragraphs: [
          {
            text: footerCitations || deck.title,
            style: { font: theme.bodyFont, sizePt: 10.5, colorHex: mutedHex },
          },
        ],
        insetIn: 0,
      }),
    );
    shapes.push(
      buildTextBoxXml({
        id: nextShapeId++,
        name: "SlideNumber",
        x: marginX + Math.round(contentW * 0.86),
        y: SLIDE_CY - inch(0.46),
        cx: Math.round(contentW * 0.14),
        cy: inch(0.32),
        paragraphs: [
          {
            text: `${slideIndex + 1} / ${totalSlides}`,
            style: { font: theme.bodyFont, sizePt: 10.5, colorHex: mutedHex, bold: true },
            align: "r",
          },
        ],
        insetIn: 0,
      }),
    );
  }

  const slideXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    `<p:cSld>` +
    `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${safeHex(bgHex)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
    `<p:spTree>` +
    `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
    `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
    `${shapes.join("")}` +
    `</p:spTree>` +
    `</p:cSld>` +
    `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>` +
    `</p:sld>`;

  const slideNum = slideIndex + 1;
  const slideRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${slideNum}.xml"/>` +
    extraRels
      .map(
        (rel) =>
          `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${escapeXml(rel.target)}"/>`,
      )
      .join("") +
    "</Relationships>";

  const trimmedNotes = replaceInlineLatexWithUnicode(slide.speakerNotes.trim());
  const notesParas = trimmedNotes
    ? trimmedNotes
        .split(/\r?\n+/)
        .map(
          (line) =>
            `<a:p><a:r><a:rPr lang="en-US" sz="1200" dirty="0"/><a:t>${escapeXml(line)}</a:t></a:r><a:endParaRPr lang="en-US" sz="1200" dirty="0"/></a:p>`,
        )
        .join("")
    : '<a:p><a:endParaRPr lang="en-US" sz="1200" dirty="0"/></a:p>';

  const notesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    "<p:cSld><p:spTree>" +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>' +
    `<p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${notesParas}</p:txBody></p:sp>` +
    "</p:spTree></p:cSld>" +
    "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>" +
    "</p:notes>";

  const notesRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="../notesMasters/notesMaster1.xml"/>' +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${slideNum}.xml"/>` +
    "</Relationships>";

  return { slideXml, slideRelsXml, notesXml, notesRelsXml };
}

/**
 * Exports a `PrismSlideDeck` to a valid, 100% offline Microsoft PowerPoint `.pptx` binary (`FR-25.3`).
 */
export function exportSlideDeckToPptx(deck: PrismSlideDeck): Uint8Array {
  const theme = resolveEffectiveSlideTheme(deck.theme, deck.customAccentHex);
  const figById = new Map<string, SlideFigureCandidate>();
  for (const fig of deck.figures) figById.set(fig.id, fig);

  const mediaByFigId = new Map<string, EmbeddedMediaEntry>();
  const allMedia: EmbeddedMediaEntry[] = [];
  let hasPng = false;
  let hasJpg = false;

  const allocateMedia = (fig: SlideFigureCandidate): EmbeddedMediaEntry | null => {
    const existing = mediaByFigId.get(fig.id);
    if (existing) return existing;
    if (!fig.dataUrl) return null;
    const m = fig.dataUrl.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
    if (!m?.[1] || !m?.[2]) return null;
    let bytes: Uint8Array;
    try {
      bytes = decodeBase64ToBytes(m[2]);
    } catch {
      return null;
    }
    if (bytes.length === 0) return null;
    const ext = sniffImageExt(bytes);
    if (!ext) return null;
    const sniffed = readImageDimensions(bytes, ext);
    const entry: EmbeddedMediaEntry = {
      filename: `image${allMedia.length + 1}.${ext}`,
      ext,
      bytes,
      width: sniffed?.width ?? fig.width ?? 1200,
      height: sniffed?.height ?? fig.height ?? 800,
    };
    if (ext === "png") hasPng = true;
    else hasJpg = true;
    allMedia.push(entry);
    mediaByFigId.set(fig.id, entry);
    return entry;
  };

  const slides = deck.slides.length > 0 ? deck.slides : [];
  const entries: ZipEntryInput[] = [];
  const slideOverrides: string[] = [];
  const presRels: string[] = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>',
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/>',
    '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/>',
    '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>',
  ];
  const sldIdLst: string[] = [];

  slides.forEach((slide, idx) => {
    const slideNum = idx + 1;
    const built = buildSlideXmlAndRels({
      slide,
      slideIndex: idx,
      totalSlides: slides.length,
      deck,
      theme,
      figById,
      allocateMedia,
    });
    entries.push(
      { path: `ppt/slides/slide${slideNum}.xml`, data: built.slideXml },
      { path: `ppt/slides/_rels/slide${slideNum}.xml.rels`, data: built.slideRelsXml },
      { path: `ppt/notesSlides/notesSlide${slideNum}.xml`, data: built.notesXml },
      { path: `ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`, data: built.notesRelsXml },
    );
    slideOverrides.push(
      `<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
      `<Override PartName="/ppt/notesSlides/notesSlide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`,
    );
    const relId = `rId${5 + slideNum}`;
    presRels.push(
      `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideNum}.xml"/>`,
    );
    sldIdLst.push(`<p:sldId id="${255 + slideNum}" r:id="${relId}"/>`);
  });

  for (const media of allMedia) {
    entries.push({ path: `ppt/media/${media.filename}`, data: media.bytes });
  }

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    (hasPng ? '<Default Extension="png" ContentType="image/png"/>' : "") +
    (hasJpg ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : "") +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>' +
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>' +
    '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>' +
    '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    slideOverrides.join("") +
    "</Types>";

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    "</Relationships>";

  const presentationXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" saveSubsetFonts="1">' +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' +
    (sldIdLst.length > 0 ? `<p:sldIdLst>${sldIdLst.join("")}</p:sldIdLst>` : "") +
    `<p:sldSz cx="${SLIDE_CX}" cy="${SLIDE_CY}"/>` +
    `<p:notesSz cx="${NOTES_CX}" cy="${NOTES_CY}"/>` +
    "<p:defaultTextStyle>" +
    '<a:defPPr><a:defRPr lang="en-US"/></a:defPPr>' +
    '<a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>' +
    "</p:defaultTextStyle>" +
    "</p:presentation>";

  const presentationRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join("")}</Relationships>`;

  const slideMasterXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    "<p:cSld>" +
    '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>' +
    "<p:spTree>" +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    "</p:spTree></p:cSld>" +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
    "<p:txStyles>" +
    '<p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3600" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle>' +
    '<p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600" algn="l"><a:defRPr sz="1800" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:bodyStyle>' +
    '<p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1600" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:otherStyle>' +
    "</p:txStyles>" +
    "</p:sldMaster>";

  const slideMasterRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>' +
    "</Relationships>";

  const slideLayoutXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">' +
    '<p:cSld name="Blank"><p:spTree>' +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    "</p:spTree></p:cSld>" +
    "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>" +
    "</p:sldLayout>";

  const slideLayoutRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>' +
    "</Relationships>";

  const notesMasterXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    "<p:cSld>" +
    '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>' +
    "<p:spTree>" +
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1143000"/><a:ext cx="5486400" cy="3086100"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:ln></p:spPr></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4572000"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>' +
    "</p:spTree></p:cSld>" +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    "<p:notesStyle>" +
    '<a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>' +
    "</p:notesStyle>" +
    "</p:notesMaster>";

  // Dedicated theme2.xml for notesMaster1.xml — prevents Microsoft PowerPoint's content-repair
  // prompt triggered when notesMaster shares slideMaster's theme1.xml part.
  const notesMasterRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme2.xml"/>' +
    "</Relationships>";

  const themeXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${escapeXml(theme.name)}">` +
    "<a:themeElements>" +
    `<a:clrScheme name="${escapeXml(theme.name)}">` +
    `<a:dk1><a:srgbClr val="${safeHex(theme.inkHex)}"/></a:dk1>` +
    `<a:lt1><a:srgbClr val="${safeHex(theme.canvasHex)}"/></a:lt1>` +
    `<a:dk2><a:srgbClr val="${safeHex(theme.mutedHex)}"/></a:dk2>` +
    `<a:lt2><a:srgbClr val="${safeHex(theme.cardHex)}"/></a:lt2>` +
    `<a:accent1><a:srgbClr val="${safeHex(theme.accentHex)}"/></a:accent1>` +
    `<a:accent2><a:srgbClr val="${safeHex(theme.highlightHex)}"/></a:accent2>` +
    `<a:accent3><a:srgbClr val="${safeHex(theme.accentSoftHex)}"/></a:accent3>` +
    `<a:accent4><a:srgbClr val="${safeHex(theme.borderHex)}"/></a:accent4>` +
    `<a:accent5><a:srgbClr val="${safeHex(theme.accentHex)}"/></a:accent5>` +
    `<a:accent6><a:srgbClr val="${safeHex(theme.highlightHex)}"/></a:accent6>` +
    `<a:hlink><a:srgbClr val="${safeHex(theme.accentHex)}"/></a:hlink>` +
    `<a:folHlink><a:srgbClr val="${safeHex(theme.mutedHex)}"/></a:folHlink>` +
    "</a:clrScheme>" +
    `<a:fontScheme name="PrismEditorial">` +
    `<a:majorFont><a:latin typeface="${escapeXml(theme.headingFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="${escapeXml(theme.bodyFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>` +
    "</a:fontScheme>" +
    '<a:fmtScheme name="Prism">' +
    '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
    '<a:lnStyleLst><a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="25400" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln></a:lnStyleLst>' +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>' +
    "</a:fmtScheme>" +
    "</a:themeElements>" +
    "<a:objectDefaults/>" +
    "<a:extraClrSchemeLst/>" +
    "</a:theme>";

  const notesThemeXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme">' +
    "<a:themeElements>" +
    '<a:clrScheme name="Office">' +
    '<a:dk1><a:srgbClr val="000000"/></a:dk1>' +
    '<a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
    '<a:dk2><a:srgbClr val="44546A"/></a:dk2>' +
    '<a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="4472C4"/></a:accent1>' +
    '<a:accent2><a:srgbClr val="ED7D31"/></a:accent2>' +
    '<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>' +
    '<a:accent4><a:srgbClr val="FFC000"/></a:accent4>' +
    '<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>' +
    '<a:accent6><a:srgbClr val="70AD47"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="0563C1"/></a:hlink>' +
    '<a:folHlink><a:srgbClr val="954F72"/></a:folHlink>' +
    "</a:clrScheme>" +
    '<a:fontScheme name="Office">' +
    `<a:majorFont><a:latin typeface="${escapeXml(theme.headingFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>` +
    `<a:minorFont><a:latin typeface="${escapeXml(theme.bodyFont)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>` +
    "</a:fontScheme>" +
    '<a:fmtScheme name="Office">' +
    '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
    '<a:lnStyleLst><a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln><a:ln w="25400" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln></a:lnStyleLst>' +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>' +
    "</a:fmtScheme>" +
    "</a:themeElements>" +
    "<a:objectDefaults/>" +
    "<a:extraClrSchemeLst/>" +
    "</a:theme>";

  const presPropsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:presentationPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>';

  const viewPropsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:viewPr xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    '<p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr>' +
    '<p:slideViewPr><p:cSldViewPr><p:cViewPr varScale="1"><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr></p:cSldViewPr></p:slideViewPr>' +
    '<p:notesTextViewPr><p:cViewPr><p:scale><a:sx n="100" d="100"/><a:sy n="100" d="100"/></p:scale><p:origin x="0" y="0"/></p:cViewPr></p:notesTextViewPr>' +
    '<p:gridSpacing cx="72008" cy="72008"/>' +
    "</p:viewPr>";

  const tableStylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>';

  const isoNow = new Date(deck.updatedAt || Date.now()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const coreXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${escapeXml(deck.title)}</dc:title>` +
    `<dc:creator>${escapeXml(deck.authorsLine || "Prism Slides Studio")}</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${isoNow}</dcterms:modified>` +
    "</cp:coreProperties>";

  // Strict ECMA-376 CT_Properties sequence: PresentationFormat -> Slides -> Notes -> HiddenSlides -> ScaleCrop -> Application -> AppVersion
  const appXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    "<PresentationFormat>Widescreen</PresentationFormat>" +
    `<Slides>${slides.length}</Slides>` +
    `<Notes>${slides.length}</Notes>` +
    "<HiddenSlides>0</HiddenSlides>" +
    "<ScaleCrop>false</ScaleCrop>" +
    "<LinksUpToDate>false</LinksUpToDate>" +
    "<SharedDoc>false</SharedDoc>" +
    "<HyperlinksChanged>false</HyperlinksChanged>" +
    "<Application>Microsoft Office PowerPoint</Application>" +
    "<AppVersion>16.0000</AppVersion>" +
    "</Properties>";

  entries.unshift(
    { path: "[Content_Types].xml", data: contentTypesXml },
    { path: "_rels/.rels", data: rootRelsXml },
    { path: "docProps/core.xml", data: coreXml },
    { path: "docProps/app.xml", data: appXml },
    { path: "ppt/presentation.xml", data: presentationXml },
    { path: "ppt/_rels/presentation.xml.rels", data: presentationRelsXml },
    { path: "ppt/slideMasters/slideMaster1.xml", data: slideMasterXml },
    { path: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: slideMasterRelsXml },
    { path: "ppt/slideLayouts/slideLayout1.xml", data: slideLayoutXml },
    { path: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: slideLayoutRelsXml },
    { path: "ppt/notesMasters/notesMaster1.xml", data: notesMasterXml },
    { path: "ppt/notesMasters/_rels/notesMaster1.xml.rels", data: notesMasterRelsXml },
    { path: "ppt/theme/theme1.xml", data: themeXml },
    { path: "ppt/theme/theme2.xml", data: notesThemeXml },
    { path: "ppt/presProps.xml", data: presPropsXml },
    { path: "ppt/viewProps.xml", data: viewPropsXml },
    { path: "ppt/tableStyles.xml", data: tableStylesXml },
  );

  return buildZipArchive(entries);
}
