/**
 * Pure TypeScript LaTeX -> KaTeX Presentation MathML -> Native PowerPoint OMML (`a14:m`) converter
 * plus clean Unicode Math fallback generator for non-OMML viewers (Keynote, Google Slides, older Office)
 * and Presenter Speaker Notes.
 *
 * Design invariants:
 * - Zero DOM / zero `node:*` dependencies — runs identically in Gecko (Zotero) and Vitest.
 * - Uses bundled `katex` (`output: "mathml"`) to parse the full LaTeX grammar into canonical
 *   Presentation MathML before translating to strictly ECMA-376 `shared-math.xsd` ordered OMML.
 * - Every `<m:r>` carries explicit DrawingML `<a:rPr>` (`Cambria Math`, exact font size, and
 *   explicit `<a:solidFill><a:srgbClr val="..."/>`) while enclosing `<a:pPr><a:defRPr>` supplies
 *   structural defaults so equations stay crisp and legible on both Light and Dark slide themes.
 */

import katex from "katex";

export interface InlineMathSegment {
  kind: "text" | "math";
  value: string;
  display?: boolean;
}

export interface PptxOmmlStyle {
  sizePt: number;
  colorHex: string;
  display?: boolean;
  align?: "l" | "ctr" | "r";
}

interface MathMlElement {
  kind: "element";
  tag: string;
  attrs: Record<string, string>;
  children: MathMlNode[];
}

interface MathMlText {
  kind: "text";
  text: string;
}

type MathMlNode = MathMlElement | MathMlText;

interface OmmlRenderCtx {
  sz: number;
  colorHex: string;
  display: boolean;
  inheritedVariant?: string;
}

const NARY_OPERATORS = new Set([
  "∑", // U+2211 N-ARY SUMMATION
  "∏", // U+220F N-ARY PRODUCT
  "∐", // U+2210 N-ARY COPRODUCT
  "∫", // U+222B INTEGRAL
  "∬", // U+222C DOUBLE INTEGRAL
  "∭", // U+222D TRIPLE INTEGRAL
  "∮", // U+222E CONTOUR INTEGRAL
  "∯", // U+222F SURFACE INTEGRAL
  "∰", // U+2230 VOLUME INTEGRAL
  "⋃", // U+22C3 N-ARY UNION
  "⋂", // U+22C2 N-ARY INTERSECTION
  "⋁", // U+22C1 N-ARY LOGICAL OR
  "⋀", // U+22C0 N-ARY LOGICAL AND
  "⨁", // U+2A01 N-ARY CIRCLED PLUS
  "⨂", // U+2A02 N-ARY CIRCLED TIMES
  "⨀", // U+2A00 N-ARY CIRCLED DOT
  "⨄", // U+2A04 N-ARY UNION OPERATOR WITH PLUS
  "⨆", // U+2A06 N-ARY SQUARE UNION
]);

const INTEGRAL_OPERATORS = new Set(["∫", "∬", "∭", "∮", "∯", "∰"]);

/** Operators that terminate an N-ary summand/integrand at top-level delimiter depth. */
const NARY_STOP_OPERATORS = new Set([
  ",",
  ";",
  "=",
  "≠",
  "<",
  ">",
  "≤",
  "≥",
  "≦",
  "≧",
  "≪",
  "≫",
  "≈",
  "≃",
  "≅",
  "≡",
  "∼",
  "∝",
  "→",
  "←",
  "↔",
  "⇒",
  "⇐",
  "⇔",
  "↦",
  "+",
  "-",
  "−", // U+2212 MINUS SIGN
  "±",
  "∓",
  "∈",
  "∉",
  "⊂",
  "⊃",
  "⊆",
  "⊇",
  "≔",
  "≜",
  ":",
]);

const OPEN_DELIMS = new Set(["(", "[", "{", "⟨", "⌊", "⌈", "‖"]);
const CLOSE_DELIMS = new Set([")", "]", "}", "⟩", "⌋", "⌉", "‖"]);

/** Maps KaTeX accent characters to OpenType MATH combining characters expected by OMML `<m:acc>`. */
const ACCENT_TO_COMBINING: Record<string, string> = {
  "^": "\u0302",
  "\u02C6": "\u0302", // MODIFIER LETTER CIRCUMFLEX ACCENT
  "\u0302": "\u0302",
  "~": "\u0303",
  "\u02DC": "\u0303", // SMALL TILDE
  "\u0303": "\u0303",
  "\u02C9": "\u0304", // MODIFIER LETTER MACRON (KaTeX \bar)
  "\u00AF": "\u0304", // MACRON
  "\u0304": "\u0304",
  "\u0305": "\u0305",
  "\u20D7": "\u20D7", // COMBINING RIGHT ARROW ABOVE (\vec)
  "\u2192": "\u20D7", // RIGHTWARDS ARROW (\overrightarrow / \vec)
  "\u02D9": "\u0307", // DOT ABOVE (\dot)
  "\u0307": "\u0307",
  "\u00A8": "\u0308", // DIAERESIS (\ddot)
  "\u0308": "\u0308",
  "\u02C7": "\u030C", // CARON (\check)
  "\u030C": "\u030C",
  "\u02D8": "\u0306", // BREVE (\breve)
  "\u0306": "\u0306",
  "\u00B4": "\u0301", // ACUTE ACCENT (\acute)
  "\u0301": "\u0301",
  "`": "\u0300", // GRAVE ACCENT (\grave)
  "\u0300": "\u0300",
};

const OVERBAR_CHARS = new Set(["\u203E", "\u00AF", "\u0305", "\u0304", "\u02C9", "_"]);

const UNICODE_SUPERSCRIPTS: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "−": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
  T: "ᵀ",
  "⊤": "ᵀ",
  "*": "∗",
  "∗": "∗",
  "′": "′",
  a: "ᵃ",
  b: "ᵇ",
  c: "ᶜ",
  d: "ᵈ",
  e: "ᵉ",
  f: "ᶠ",
  g: "ᵍ",
  h: "ʰ",
  j: "ʲ",
  k: "ᵏ",
  l: "ˡ",
  m: "ᵐ",
  o: "ᵒ",
  p: "ᵖ",
  r: "ʳ",
  s: "ˢ",
  t: "ᵗ",
  u: "ᵘ",
  v: "ᵛ",
  w: "ʷ",
  x: "ˣ",
  y: "ʸ",
  z: "ᶻ",
  N: "ᴺ",
  K: "ᴷ",
  M: "ᴹ",
};

const UNICODE_SUBSCRIPTS: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "−": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  h: "ₕ",
  i: "ᵢ",
  j: "ⱼ",
  k: "ₖ",
  l: "ₗ",
  m: "ₘ",
  n: "ₙ",
  o: "ₒ",
  p: "ₚ",
  r: "ᵣ",
  s: "ₛ",
  t: "ₜ",
  u: "ᵤ",
  v: "ᵥ",
  x: "ₓ",
};

function escapeXmlText(raw: string): string {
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
  return out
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

function decodeXmlEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/g, (full, ent: string) => {
    if (ent === "amp") return "&";
    if (ent === "lt") return "<";
    if (ent === "gt") return ">";
    if (ent === "quot") return '"';
    if (ent === "apos") return "'";
    if (ent === "nbsp") return "\u00A0";
    if (ent.startsWith("#x") || ent.startsWith("#X")) {
      const cp = parseInt(ent.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (ent.startsWith("#")) {
      const cp = parseInt(ent.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return full;
  });
}

/** Strips invisible Unicode math operator characters emitted by KaTeX (`\u2061`..`\u2064`). */
function stripInvisibleMathChars(s: string): string {
  return s.replace(/[\u2061-\u2064]/g, "");
}

/**
 * Strips outer LaTeX math delimiters (`$$...$$`, `\[...\]`, `$...$`, `\(...\)`) when present on
 * standalone display equation fields (e.g., `slide.equationLatex`).
 */
export function stripOuterMathDelimiters(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 4 && trimmed.startsWith("$$") && trimmed.endsWith("$$")) {
    return trimmed.slice(2, -2).trim();
  }
  if (trimmed.length >= 4 && trimmed.startsWith("\\[") && trimmed.endsWith("\\]")) {
    return trimmed.slice(2, -2).trim();
  }
  if (trimmed.length >= 4 && trimmed.startsWith("\\(") && trimmed.endsWith("\\)")) {
    return trimmed.slice(2, -2).trim();
  }
  if (
    trimmed.length >= 2 &&
    trimmed.startsWith("$") &&
    trimmed.endsWith("$") &&
    !trimmed.startsWith("$$") &&
    !trimmed.endsWith("\\$")
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Splits prose containing LaTeX math (`$$...$$`, `\[...\]`, `\(...\)`, or conservative `$...$`)
 * into typed `{ kind: "text" | "math" }` segments while ignoring currency values like `$100` or
 * `"$5 to $10"`.
 */
export function splitInlineMathSegments(input: string): InlineMathSegment[] {
  if (!input) return [];
  const out: InlineMathSegment[] = [];
  const pushText = (chunk: string) => {
    if (!chunk) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === "text") {
      prev.value += chunk;
    } else {
      out.push({ kind: "text", value: chunk });
    }
  };

  let i = 0;
  const n = input.length;
  while (i < n) {
    // Escaped dollar `\$` -> literal `$`
    if (input[i] === "\\" && input[i + 1] === "$") {
      pushText("$");
      i += 2;
      continue;
    }

    // Display math: `\[ ... \]`
    if (input[i] === "\\" && input[i + 1] === "[") {
      const end = input.indexOf("\\]", i + 2);
      if (end > i + 2) {
        const body = input.slice(i + 2, end).trim();
        if (body) {
          out.push({ kind: "math", value: body, display: true });
          i = end + 2;
          continue;
        }
      }
    }

    // Inline math: `\( ... \)`
    if (input[i] === "\\" && input[i + 1] === "(") {
      const end = input.indexOf("\\)", i + 2);
      if (end > i + 2) {
        const body = input.slice(i + 2, end).trim();
        if (body) {
          out.push({ kind: "math", value: body, display: false });
          i = end + 2;
          continue;
        }
      }
    }

    // Display math: `$$ ... $$`
    if (input[i] === "$" && input[i + 1] === "$") {
      let end = -1;
      for (let j = i + 2; j < n - 1; j += 1) {
        if (input[j] === "\\" && j + 1 < n) {
          j += 1;
          continue;
        }
        if (input[j] === "$" && input[j + 1] === "$") {
          end = j;
          break;
        }
      }
      if (end > i + 2) {
        const body = input.slice(i + 2, end).trim();
        if (body) {
          out.push({ kind: "math", value: body, display: true });
          i = end + 2;
          continue;
        }
      }
    }

    // Inline math: `$ ... $` (Pandoc/KaTeX conservative rules to avoid currency false positives)
    if (input[i] === "$" && input[i + 1] !== "$") {
      const nextCh = input[i + 1];
      if (nextCh && !/\s/.test(nextCh)) {
        let end = -1;
        for (let j = i + 1; j < n; j += 1) {
          if (input[j] === "\\" && j + 1 < n) {
            j += 1;
            continue;
          }
          if (input[j] === "\n" && input[j + 1] === "\n") break;
          if (input[j] === "$") {
            const prevCh = input[j - 1];
            const afterCh = input[j + 1];
            if (prevCh && !/\s/.test(prevCh) && (!afterCh || !/[0-9]/.test(afterCh))) {
              end = j;
            }
            break;
          }
        }
        if (end > i + 1) {
          const body = input.slice(i + 1, end);
          // Reject plain currency ranges like `$10-$20` or `$5M` accidentally spanned across prose
          const looksLikeCurrencyProse = /^\d[\d,.]*(?:\s+[a-zA-Z]{2,})/.test(body.trim());
          if (!looksLikeCurrencyProse && body.trim().length > 0) {
            out.push({ kind: "math", value: body.trim(), display: false });
            i = end + 1;
            continue;
          }
        }
      }
    }

    pushText(input[i]!);
    i += 1;
  }

  return out;
}

/** Fast check for whether a prose string contains any inline/display math expressions. */
export function containsMathExpression(input: string | undefined): boolean {
  if (!input) return false;
  if (!input.includes("$") && !input.includes("\\(") && !input.includes("\\[")) return false;
  return splitInlineMathSegments(input).some((seg) => seg.kind === "math");
}

/**
 * Parses a KaTeX-generated `<math ...>...</math>` XML string into a lightweight AST without DOM.
 */
function parseMathMlFragment(xml: string): MathMlElement | null {
  const startIdx = xml.indexOf("<math");
  const endIdx = xml.lastIndexOf("</math>");
  if (startIdx < 0 || endIdx < startIdx) return null;
  const src = xml.slice(startIdx, endIdx + "</math>".length);

  let pos = 0;
  const len = src.length;
  const stack: MathMlElement[] = [];
  let root: MathMlElement | null = null;

  while (pos < len) {
    const lt = src.indexOf("<", pos);
    if (lt < 0) break;
    if (lt > pos && stack.length > 0) {
      const txt = decodeXmlEntities(src.slice(pos, lt));
      if (txt.length > 0) {
        stack[stack.length - 1]!.children.push({ kind: "text", text: txt });
      }
    }
    if (src.startsWith("<!--", lt)) {
      const closeComment = src.indexOf("-->", lt + 4);
      pos = closeComment >= 0 ? closeComment + 3 : len;
      continue;
    }
    const gt = src.indexOf(">", lt + 1);
    if (gt < 0) break;

    const rawTag = src.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!rawTag) continue;
    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim();
      while (stack.length > 0) {
        const popped = stack.pop()!;
        if (popped.tag === closeName) break;
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = tagBody.search(/\s/);
    const tagName = spaceIdx >= 0 ? tagBody.slice(0, spaceIdx) : tagBody;
    const attrStr = spaceIdx >= 0 ? tagBody.slice(spaceIdx + 1) : "";
    const attrs: Record<string, string> = {};
    if (attrStr) {
      const attrRe = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(attrStr)) !== null) {
        attrs[m[1]!] = decodeXmlEntities(m[2] ?? m[3] ?? "");
      }
    }

    const node: MathMlElement = { kind: "element", tag: tagName, attrs, children: [] };
    if (stack.length > 0) {
      stack[stack.length - 1]!.children.push(node);
    } else if (!root) {
      root = node;
    }
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function renderLatexToMathMlAst(latex: string, displayMode: boolean): MathMlElement | null {
  const cleaned = stripOuterMathDelimiters(latex);
  if (!cleaned) return null;
  try {
    const html = katex.renderToString(cleaned, {
      output: "mathml",
      displayMode,
      throwOnError: false,
      strict: "ignore",
      trust: false,
    });
    return parseMathMlFragment(html);
  } catch {
    return null;
  }
}

function getElementChildren(el: MathMlElement): MathMlElement[] {
  return el.children.filter((c): c is MathMlElement => c.kind === "element");
}

function getTextContent(node: MathMlNode): string {
  if (node.kind === "text") return node.text;
  if (node.tag === "annotation" || node.tag === "annotation-xml") return "";
  return node.children.map(getTextContent).join("");
}

function unwrapSemantics(node: MathMlElement): MathMlNode {
  if (node.tag === "math") {
    const kids = getElementChildren(node);
    if (kids.length === 1 && kids[0]!.tag === "semantics") {
      return unwrapSemantics(kids[0]!);
    }
    return node;
  }
  if (node.tag === "semantics") {
    const first = getElementChildren(node).find(
      (c) => c.tag !== "annotation" && c.tag !== "annotation-xml",
    );
    return first ?? node;
  }
  return node;
}

function buildDrawingRunPropsXml(opts: {
  sz: number;
  colorHex: string;
  bold?: boolean;
  italic?: boolean;
}): string {
  const sz = Math.max(600, Math.round(opts.sz));
  const color = safeHex(opts.colorHex);
  const boldAttr = opts.bold ? ' b="1"' : "";
  const italicAttr = opts.italic ? ' i="1"' : "";
  return (
    `<a:rPr lang="en-US" sz="${sz}"${boldAttr}${italicAttr} dirty="0">` +
    `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` +
    `<a:latin typeface="Cambria Math"/>` +
    `<a:ea typeface="Cambria Math"/>` +
    `<a:cs typeface="Cambria Math"/>` +
    `</a:rPr>`
  );
}

/**
 * Emits a strictly ECMA-376 `CT_R` math run (`m:rPr?`, `a:rPr`, `m:t`).
 * Respects `CT_RPR`'s `xsd:choice` between `<m:nor/>` and `(<m:scr/>, <m:sty/>)`.
 */
function buildOmmlRun(
  text: string,
  ctx: OmmlRenderCtx,
  style: {
    normalText?: boolean;
    variant?: string;
    defaultItalic?: boolean;
  },
): string {
  const cleaned = stripInvisibleMathChars(text);
  if (!cleaned) return "";

  const preserveAttr = /^\s|\s$/.test(cleaned) || cleaned.includes("  ") ? ' xml:space="preserve"' : "";

  if (style.normalText) {
    const aRPr = buildDrawingRunPropsXml({ sz: ctx.sz, colorHex: ctx.colorHex });
    return `<m:r><m:rPr><m:nor/></m:rPr>${aRPr}<m:t${preserveAttr}>${escapeXmlText(cleaned)}</m:t></m:r>`;
  }

  const v = style.variant || ctx.inheritedVariant;
  let scr: string | undefined;
  let sty: "p" | "b" | "i" | "bi" = style.defaultItalic ? "i" : "p";

  switch (v) {
    case "normal":
      sty = "p";
      break;
    case "bold":
      sty = "b";
      break;
    case "italic":
      sty = "i";
      break;
    case "bold-italic":
      sty = "bi";
      break;
    case "double-struck":
      scr = "double-struck";
      sty = "p";
      break;
    case "script":
      scr = "script";
      sty = "i";
      break;
    case "bold-script":
      scr = "script";
      sty = "bi";
      break;
    case "fraktur":
      scr = "fraktur";
      sty = "p";
      break;
    case "bold-fraktur":
      scr = "fraktur";
      sty = "b";
      break;
    case "sans-serif":
      scr = "sans-serif";
      sty = "p";
      break;
    case "bold-sans-serif":
      scr = "sans-serif";
      sty = "b";
      break;
    case "sans-serif-italic":
      scr = "sans-serif";
      sty = "i";
      break;
    case "sans-serif-bold-italic":
      scr = "sans-serif";
      sty = "bi";
      break;
    case "monospace":
      scr = "monospace";
      sty = "p";
      break;
    default:
      break;
  }

  const mRPrInner =
    `${scr ? `<m:scr m:val="${scr}"/>` : ""}` + `<m:sty m:val="${sty}"/>`;
  const aRPr = buildDrawingRunPropsXml({
    sz: ctx.sz,
    colorHex: ctx.colorHex,
    bold: sty === "b" || sty === "bi",
    italic: sty === "i" || sty === "bi",
  });
  return `<m:r><m:rPr>${mRPrInner}</m:rPr>${aRPr}<m:t${preserveAttr}>${escapeXmlText(cleaned)}</m:t></m:r>`;
}

function buildZeroWidthPlaceholderRun(ctx: OmmlRenderCtx): string {
  return buildOmmlRun("\u200B", ctx, { normalText: true });
}

interface ExtractedNaryInfo {
  chr: string;
  sub?: MathMlNode;
  sup?: MathMlNode;
  preferSubSup: boolean;
}

function extractNaryInfo(node: MathMlNode): ExtractedNaryInfo | null {
  if (node.kind !== "element") return null;
  const kids = getElementChildren(node);

  const checkOp = (n: MathMlNode | undefined): string | null => {
    if (!n || n.kind !== "element") return null;
    if (n.tag === "mo") {
      const ch = stripInvisibleMathChars(getTextContent(n)).trim();
      return NARY_OPERATORS.has(ch) ? ch : null;
    }
    if (n.tag === "mrow") {
      const inner = getElementChildren(n);
      if (inner.length === 1) return checkOp(inner[0]);
    }
    return null;
  };

  if (node.tag === "mo") {
    const chr = checkOp(node);
    if (chr) return { chr, preferSubSup: INTEGRAL_OPERATORS.has(chr) };
  }
  if ((node.tag === "munderover" || node.tag === "msubsup") && kids.length >= 3) {
    const chr = checkOp(kids[0]);
    if (chr) {
      return {
        chr,
        sub: kids[1],
        sup: kids[2],
        preferSubSup: node.tag === "msubsup" || INTEGRAL_OPERATORS.has(chr),
      };
    }
  }
  if ((node.tag === "munder" || node.tag === "msub") && kids.length >= 2) {
    const chr = checkOp(kids[0]);
    if (chr) {
      return {
        chr,
        sub: kids[1],
        preferSubSup: node.tag === "msub" || INTEGRAL_OPERATORS.has(chr),
      };
    }
  }
  if ((node.tag === "mover" || node.tag === "msup") && kids.length >= 2) {
    const chr = checkOp(kids[0]);
    if (chr) {
      return {
        chr,
        sup: kids[1],
        preferSubSup: node.tag === "msup" || INTEGRAL_OPERATORS.has(chr),
      };
    }
  }
  return null;
}

function isTopLevelStopNode(node: MathMlNode): boolean {
  if (node.kind !== "element") return false;
  if (node.tag === "mspace") {
    const w = node.attrs.width ?? "";
    // Wide spacing (\quad = 1em, \qquad = 2em) separates clauses after a summation
    return /^[1-9]\d*(?:\.\d+)?em$/i.test(w);
  }
  if (node.tag === "mo") {
    const t = stripInvisibleMathChars(getTextContent(node)).trim();
    if (NARY_STOP_OPERATORS.has(t)) return true;
  }
  return false;
}

function getFenceChar(node: MathMlNode | undefined): string | null {
  if (!node || node.kind !== "element" || node.tag !== "mo") return null;
  if (node.attrs.fence !== "true") return null;
  return stripInvisibleMathChars(getTextContent(node)).trim();
}

function mapMspaceWidthToChars(width: string | undefined): string {
  if (!width) return "\u2009";
  const m = width.match(/^(-?\d+(?:\.\d+)?)\s*(em|ex|px|pt|mu)?$/i);
  if (!m?.[1]) return "\u2009";
  const val = parseFloat(m[1]);
  const unit = (m[2] ?? "em").toLowerCase();
  const em = unit === "em" ? val : unit === "ex" ? val * 0.5 : unit === "mu" ? val / 18 : val / 12;
  if (em <= 0) return "";
  if (em >= 1.75) return "\u2003\u2003"; // \qquad
  if (em >= 0.85) return "\u2003"; // \quad
  if (em >= 0.4) return "\u2002"; // en space
  if (em >= 0.2) return "\u2005"; // \; medium/four-per-em space
  return "\u2009"; // \, thin space
}

function emitNaryOmml(
  info: ExtractedNaryInfo,
  operandNodes: MathMlNode[],
  ctx: OmmlRenderCtx,
): string {
  const limLoc = !ctx.display || info.preferSubSup ? "subSup" : "undOvr";
  const subHide = info.sub ? "0" : "1";
  const supHide = info.sup ? "0" : "1";
  const subInner = info.sub ? convertNodeToOmml(info.sub, ctx) : "";
  const supInner = info.sup ? convertNodeToOmml(info.sup, ctx) : "";
  const operandInner =
    operandNodes.length > 0 ? convertChildrenSeqToOmml(operandNodes, ctx) : "";
  const safeOperand = operandInner || buildZeroWidthPlaceholderRun(ctx);

  // Strict ECMA-376 `CT_NaryPr` sequence: chr, grow, limLoc, subHide, supHide
  const naryPr =
    `<m:naryPr>` +
    `<m:chr m:val="${escapeXmlText(info.chr)}"/>` +
    `<m:grow m:val="1"/>` +
    `<m:limLoc m:val="${limLoc}"/>` +
    `<m:subHide m:val="${subHide}"/>` +
    `<m:supHide m:val="${supHide}"/>` +
    `</m:naryPr>`;

  // Strict ECMA-376 `CT_Nary` sequence: naryPr, sub, sup, e
  return (
    `<m:nary>` +
    `${naryPr}` +
    `${subInner ? `<m:sub>${subInner}</m:sub>` : "<m:sub/>"}` +
    `${supInner ? `<m:sup>${supInner}</m:sup>` : "<m:sup/>"}` +
    `<m:e>${safeOperand}</m:e>` +
    `</m:nary>`
  );
}

/**
 * Converts a sequence of sibling MathML nodes (e.g., children of `<mrow>`), binding N-ary
 * operators (`∑`, `∏`, `∫`, etc.) to their following operand terms so PowerPoint renders crisp
 * scaled operators without empty placeholder boxes.
 */
function convertChildrenSeqToOmml(nodes: MathMlNode[], ctx: OmmlRenderCtx): string {
  const out: string[] = [];
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i]!;
    const nary = extractNaryInfo(node);
    if (nary) {
      const operand: MathMlNode[] = [];
      let parenDepth = 0;
      let j = i + 1;
      while (j < nodes.length) {
        const cand = nodes[j]!;
        if (parenDepth === 0 && operand.length > 0 && isTopLevelStopNode(cand)) {
          break;
        }
        // Stop before another top-level comma/semicolon/equals even if operand is empty
        if (parenDepth === 0 && operand.length === 0 && isTopLevelStopNode(cand)) {
          // Allow unary leading minus inside summand (e.g., `\sum_i -p_i \log p_i`)
          const candTxt =
            cand.kind === "element" && cand.tag === "mo"
              ? stripInvisibleMathChars(getTextContent(cand)).trim()
              : "";
          if (candTxt !== "-" && candTxt !== "−" && candTxt !== "+") {
            break;
          }
        }
        if (cand.kind === "element" && cand.tag === "mo") {
          const t = stripInvisibleMathChars(getTextContent(cand)).trim();
          if (OPEN_DELIMS.has(t) && !CLOSE_DELIMS.has(t)) parenDepth += 1;
          else if (CLOSE_DELIMS.has(t) && !OPEN_DELIMS.has(t) && parenDepth > 0) parenDepth -= 1;
        }
        operand.push(cand);
        j += 1;
      }
      out.push(emitNaryOmml(nary, operand, ctx));
      i = j;
      continue;
    }

    out.push(convertNodeToOmml(node, ctx));
    i += 1;
  }
  return out.join("");
}

function convertNodeToOmml(node: MathMlNode, ctx: OmmlRenderCtx): string {
  if (node.kind === "text") {
    const trimmed = stripInvisibleMathChars(node.text);
    if (!trimmed.trim()) return "";
    return buildOmmlRun(trimmed, ctx, { normalText: true });
  }

  const tag = node.tag;
  const kids = getElementChildren(node);

  // Skip metadata annotations
  if (tag === "annotation" || tag === "annotation-xml") return "";

  if (tag === "math" || tag === "semantics") {
    const unwrapped = unwrapSemantics(node);
    if (unwrapped === node) {
      return convertChildrenSeqToOmml(kids, ctx);
    }
    return convertNodeToOmml(unwrapped, ctx);
  }

  // Standalone N-ary operator outside an mrow sequence
  const standaloneNary = extractNaryInfo(node);
  if (standaloneNary) {
    return emitNaryOmml(standaloneNary, [], ctx);
  }

  if (tag === "mrow") {
    if (kids.length === 0) return "";
    // Check for KaTeX fenced groups: `<mrow><mo fence="true">(</mo> ... <mo fence="true">)</mo></mrow>`
    // or piecewise left-brace: `<mrow><mo fence="true">{</mo><mtable>...</mtable></mrow>`
    const firstFence = getFenceChar(kids[0]);
    const lastFence = kids.length >= 2 ? getFenceChar(kids[kids.length - 1]) : null;
    const hasInnerFence = kids.slice(1, -1).some((k) => getFenceChar(k) !== null);
    if (firstFence !== null && lastFence !== null && kids.length >= 2 && !hasInnerFence) {
      const innerNodes = kids.slice(1, -1);
      const innerOmml = convertChildrenSeqToOmml(innerNodes, ctx);
      const dPr =
        `<m:dPr>` +
        `<m:begChr m:val="${escapeXmlText(firstFence)}"/>` +
        `<m:endChr m:val="${escapeXmlText(lastFence)}"/>` +
        `<m:grow m:val="1"/>` +
        `</m:dPr>`;
      return `<m:d>${dPr}<m:e>${innerOmml}</m:e></m:d>`;
    }
    if (firstFence !== null && kids.length >= 2 && kids.some((k) => k.tag === "mtable")) {
      const innerNodes = kids.slice(1);
      const innerOmml = convertChildrenSeqToOmml(innerNodes, ctx);
      const dPr =
        `<m:dPr>` +
        `<m:begChr m:val="${escapeXmlText(firstFence)}"/>` +
        `<m:endChr m:val=""/>` +
        `<m:grow m:val="1"/>` +
        `</m:dPr>`;
      return `<m:d>${dPr}<m:e>${innerOmml}</m:e></m:d>`;
    }
    return convertChildrenSeqToOmml(kids, ctx);
  }

  if (tag === "mfenced") {
    const open = node.attrs.open ?? "(";
    const close = node.attrs.close ?? ")";
    const sep = node.attrs.separators ?? ",";
    const dPr =
      `<m:dPr>` +
      `<m:begChr m:val="${escapeXmlText(open)}"/>` +
      (sep ? `<m:sepChr m:val="${escapeXmlText(sep[0] ?? ",")}"/>` : "") +
      `<m:endChr m:val="${escapeXmlText(close)}"/>` +
      `<m:grow m:val="1"/>` +
      `</m:dPr>`;
    const eBlocks =
      kids.length > 0
        ? kids.map((k) => `<m:e>${convertNodeToOmml(k, ctx)}</m:e>`).join("")
        : "<m:e/>";
    return `<m:d>${dPr}${eBlocks}</m:d>`;
  }

  if (tag === "mstyle") {
    const nextCtx: OmmlRenderCtx = node.attrs.mathvariant
      ? { ...ctx, inheritedVariant: node.attrs.mathvariant }
      : ctx;
    return convertChildrenSeqToOmml(kids, nextCtx);
  }

  if (tag === "mpadded" || tag === "mphantom" || tag === "menclose" || tag === "maction" || tag === "merror") {
    return convertChildrenSeqToOmml(kids, ctx);
  }

  if (tag === "mi") {
    const txt = stripInvisibleMathChars(getTextContent(node));
    if (!txt) return "";
    // Single-character identifiers default to italic in MathML; multi-character identifiers (`min`, `sin`, `log`) default to upright
    const isSingleChar = [...txt].length === 1;
    return buildOmmlRun(txt, ctx, {
      variant: node.attrs.mathvariant,
      defaultItalic: isSingleChar,
    });
  }

  if (tag === "mn") {
    const txt = stripInvisibleMathChars(getTextContent(node));
    return buildOmmlRun(txt, ctx, { variant: node.attrs.mathvariant ?? "normal" });
  }

  if (tag === "mo") {
    const txt = stripInvisibleMathChars(getTextContent(node));
    if (!txt) return "";
    return buildOmmlRun(txt, ctx, { variant: node.attrs.mathvariant ?? "normal" });
  }

  if (tag === "mtext") {
    const txt = stripInvisibleMathChars(getTextContent(node));
    return buildOmmlRun(txt, ctx, { normalText: true });
  }

  if (tag === "mspace") {
    const sp = mapMspaceWidthToChars(node.attrs.width);
    return sp ? buildOmmlRun(sp, ctx, { normalText: true }) : "";
  }

  if (tag === "mfrac" && kids.length >= 2) {
    const lineThick = (node.attrs.linethickness ?? "").trim().toLowerCase();
    const isNoBar = lineThick === "0" || lineThick === "0px" || lineThick === "0pt" || lineThick === "0em";
    const fPr = `<m:fPr><m:type m:val="${isNoBar ? "noBar" : "bar"}"/></m:fPr>`;
    const num = convertNodeToOmml(kids[0]!, ctx);
    const den = convertNodeToOmml(kids[1]!, ctx);
    return `<m:f>${fPr}<m:num>${num}</m:num><m:den>${den}</m:den></m:f>`;
  }

  if (tag === "msqrt") {
    const body = convertChildrenSeqToOmml(kids, ctx);
    const radPr = `<m:radPr><m:degHide m:val="1"/></m:radPr>`;
    return `<m:rad>${radPr}<m:deg/><m:e>${body}</m:e></m:rad>`;
  }

  if (tag === "mroot" && kids.length >= 2) {
    const base = convertNodeToOmml(kids[0]!, ctx);
    const deg = convertNodeToOmml(kids[1]!, ctx);
    const radPr = `<m:radPr><m:degHide m:val="0"/></m:radPr>`;
    return `<m:rad>${radPr}<m:deg>${deg}</m:deg><m:e>${base}</m:e></m:rad>`;
  }

  if (tag === "msub" && kids.length >= 2) {
    const base = convertNodeToOmml(kids[0]!, ctx);
    const sub = convertNodeToOmml(kids[1]!, ctx);
    return `<m:sSub><m:e>${base}</m:e><m:sub>${sub}</m:sub></m:sSub>`;
  }

  if (tag === "msup" && kids.length >= 2) {
    const base = convertNodeToOmml(kids[0]!, ctx);
    const sup = convertNodeToOmml(kids[1]!, ctx);
    return `<m:sSup><m:e>${base}</m:e><m:sup>${sup}</m:sup></m:sSup>`;
  }

  if (tag === "msubsup" && kids.length >= 3) {
    const base = convertNodeToOmml(kids[0]!, ctx);
    const sub = convertNodeToOmml(kids[1]!, ctx);
    const sup = convertNodeToOmml(kids[2]!, ctx);
    return `<m:sSubSup><m:e>${base}</m:e><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup></m:sSubSup>`;
  }

  if (tag === "mover" && kids.length >= 2) {
    const base = convertNodeToOmml(kids[0]!, ctx);
    const overNode = kids[1]!;
    const overTxt = stripInvisibleMathChars(getTextContent(overNode)).trim();

    // Overbrace `⏞` (U+23DE)
    if (overTxt === "\u23DE") {
      return (
        `<m:groupChr><m:groupChrPr>` +
        `<m:chr m:val="\u23DE"/><m:pos m:val="top"/><m:vertJc m:val="bot"/>` +
        `</m:groupChrPr><m:e>${base}</m:e></m:groupChr>`
      );
    }

    // Stretchy overbar (`\overline{...}`)
    if (
      OVERBAR_CHARS.has(overTxt) &&
      (overNode.attrs.stretchy === "true" || stripInvisibleMathChars(getTextContent(kids[0]!)).trim().length > 1)
    ) {
      return `<m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e>${base}</m:e></m:bar>`;
    }

    // Accent (`\hat`, `\tilde`, `\bar`, `\vec`, `\dot`, `\ddot`, etc.)
    const accentChar = ACCENT_TO_COMBINING[overTxt];
    if (accentChar && (node.attrs.accent === "true" || overNode.tag === "mo")) {
      return (
        `<m:acc><m:accPr><m:chr m:val="${escapeXmlText(accentChar)}"/></m:accPr>` +
        `<m:e>${base}</m:e></m:acc>`
      );
    }

    const over = convertNodeToOmml(overNode, ctx);
    return `<m:limUpp><m:e>${base}</m:e><m:lim>${over}</m:lim></m:limUpp>`;
  }

  if (tag === "munder" && kids.length >= 2) {
    const base = convertNodeToOmml(kids[0]!, ctx);
    const underNode = kids[1]!;
    const underTxt = stripInvisibleMathChars(getTextContent(underNode)).trim();

    // Underbrace `⏟` (U+23DF)
    if (underTxt === "\u23DF") {
      return (
        `<m:groupChr><m:groupChrPr>` +
        `<m:chr m:val="\u23DF"/><m:pos m:val="bot"/><m:vertJc m:val="top"/>` +
        `</m:groupChrPr><m:e>${base}</m:e></m:groupChr>`
      );
    }

    // Underbar (`\underline{...}`)
    if (OVERBAR_CHARS.has(underTxt) || underTxt === "\u0332") {
      return `<m:bar><m:barPr><m:pos m:val="bot"/></m:barPr><m:e>${base}</m:e></m:bar>`;
    }

    const under = convertNodeToOmml(underNode, ctx);
    return `<m:limLow><m:e>${base}</m:e><m:lim>${under}</m:lim></m:limLow>`;
  }

  if (tag === "munderover" && kids.length >= 3) {
    const base = convertNodeToOmml(kids[0]!, ctx);
    const under = convertNodeToOmml(kids[1]!, ctx);
    const over = convertNodeToOmml(kids[2]!, ctx);
    const low = `<m:limLow><m:e>${base}</m:e><m:lim>${under}</m:lim></m:limLow>`;
    return `<m:limUpp><m:e>${low}</m:e><m:lim>${over}</m:lim></m:limUpp>`;
  }

  if (tag === "mtable") {
    const rows = kids.filter((k) => k.tag === "mtr" || k.tag === "mlabeledtr");
    if (rows.length === 0) return "";
    const parsedRows = rows.map((row) =>
      getElementChildren(row).filter((cell) => cell.tag === "mtd"),
    );
    const maxCols = Math.max(1, ...parsedRows.map((r) => r.length));
    const colAlignsRaw = (node.attrs.columnalign ?? "").trim().split(/\s+/).filter(Boolean);
    const mcsItems: string[] = [];
    for (let c = 0; c < maxCols; c += 1) {
      const rawAl = colAlignsRaw[c] ?? colAlignsRaw[colAlignsRaw.length - 1] ?? "center";
      const jc = rawAl === "left" ? "left" : rawAl === "right" ? "right" : "center";
      mcsItems.push(`<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${jc}"/></m:mcPr></m:mc>`);
    }
    const mPr = `<m:mPr><m:mcs>${mcsItems.join("")}</m:mcs></m:mPr>`;
    const mrXml = parsedRows
      .map((cells) => {
        const padded: string[] = [];
        for (let c = 0; c < maxCols; c += 1) {
          const cell = cells[c];
          padded.push(cell ? `<m:e>${convertChildrenSeqToOmml(getElementChildren(cell), ctx)}</m:e>` : "<m:e/>");
        }
        return `<m:mr>${padded.join("")}</m:mr>`;
      })
      .join("");
    return `<m:m>${mPr}${mrXml}</m:m>`;
  }

  // Fallback for any other MathML container
  if (kids.length > 0) {
    return convertChildrenSeqToOmml(kids, ctx);
  }
  const txt = stripInvisibleMathChars(getTextContent(node));
  return txt ? buildOmmlRun(txt, ctx, { normalText: true }) : "";
}

/**
 * Converts a LaTeX expression into a native PowerPoint DrawingML `<a14:m>` XML block containing
 * ECMA-376 valid `<m:oMathPara><m:oMath>...</m:oMath></m:oMathPara>`.
 */
export function latexToPptxOmmlElement(latex: string, style: PptxOmmlStyle): string | null {
  const display = Boolean(style.display);
  const ast = renderLatexToMathMlAst(latex, display);
  if (!ast) return null;

  const ctx: OmmlRenderCtx = {
    sz: Math.max(600, Math.round(style.sizePt * 100)),
    colorHex: safeHex(style.colorHex),
    display,
  };

  const inner = convertNodeToOmml(ast, ctx);
  if (!inner) return null;

  let paraPr = "";
  if (display && style.align) {
    const jc = style.align === "l" ? "left" : style.align === "r" ? "right" : "center";
    paraPr = `<m:oMathParaPr><m:jc m:val="${jc}"/></m:oMathParaPr>`;
  }

  return (
    `<a14:m>` +
    `<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">` +
    `${paraPr}<m:oMath>${inner}</m:oMath>` +
    `</m:oMathPara>` +
    `</a14:m>`
  );
}

function tryMapToScriptChars(raw: string, map: Record<string, string>): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return "";
  let out = "";
  for (const ch of cleaned) {
    if (ch === " ") continue;
    const mapped = map[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

function convertNodeToUnicode(node: MathMlNode): string {
  if (node.kind === "text") return stripInvisibleMathChars(node.text);
  const tag = node.tag;
  if (tag === "annotation" || tag === "annotation-xml") return "";
  if (tag === "math" || tag === "semantics") {
    const u = unwrapSemantics(node);
    return u === node ? getElementChildren(node).map(convertNodeToUnicode).join("") : convertNodeToUnicode(u);
  }
  const kids = getElementChildren(node);

  if (tag === "mspace") {
    const sp = mapMspaceWidthToChars(node.attrs.width);
    return sp ? "  " : " ";
  }
  if (tag === "mi" || tag === "mn" || tag === "mo" || tag === "mtext") {
    const txt = stripInvisibleMathChars(getTextContent(node));
    if (tag === "mo" && /^[=≠<>≤≥≈∼→←⇒⇔+\-−±∈∉]$/.test(txt.trim())) {
      return ` ${txt.trim()} `;
    }
    if (tag === "mo" && txt.trim() === ",") return ", ";
    return txt;
  }
  if (tag === "mfrac" && kids.length >= 2) {
    const num = convertNodeToUnicode(kids[0]!).trim();
    const den = convertNodeToUnicode(kids[1]!).trim();
    const lineThick = (node.attrs.linethickness ?? "").trim().toLowerCase();
    if (lineThick === "0" || lineThick === "0px" || lineThick === "0pt" || lineThick === "0em") {
      return `C(${num}, ${den})`;
    }
    const wrapNum = /[\s+\-−]/.test(num) ? `(${num})` : num;
    const wrapDen = /[\s+\-−∑∏∫]/.test(den) ? `(${den})` : den;
    return `${wrapNum} / ${wrapDen}`;
  }
  if (tag === "msqrt") {
    return `√(${kids.map(convertNodeToUnicode).join("").trim()})`;
  }
  if (tag === "mroot" && kids.length >= 2) {
    const base = convertNodeToUnicode(kids[0]!).trim();
    const deg = convertNodeToUnicode(kids[1]!).trim();
    const supDeg = tryMapToScriptChars(deg, UNICODE_SUPERSCRIPTS) ?? deg;
    return `${supDeg}√(${base})`;
  }
  if (tag === "msub" && kids.length >= 2) {
    const base = convertNodeToUnicode(kids[0]!);
    const sub = convertNodeToUnicode(kids[1]!).trim();
    const uni = tryMapToScriptChars(sub, UNICODE_SUBSCRIPTS);
    return uni !== null ? `${base}${uni}` : `${base}_${[...sub].length === 1 ? sub : `{${sub}}`}`;
  }
  if (tag === "msup" && kids.length >= 2) {
    const base = convertNodeToUnicode(kids[0]!);
    const sup = convertNodeToUnicode(kids[1]!).trim();
    const uni = tryMapToScriptChars(sup, UNICODE_SUPERSCRIPTS);
    return uni !== null ? `${base}${uni}` : `${base}^${[...sup].length === 1 ? sup : `{${sup}}`}`;
  }
  if (tag === "msubsup" && kids.length >= 3) {
    const base = convertNodeToUnicode(kids[0]!);
    const sub = convertNodeToUnicode(kids[1]!).trim();
    const sup = convertNodeToUnicode(kids[2]!).trim();
    const uniSub = tryMapToScriptChars(sub, UNICODE_SUBSCRIPTS);
    const uniSup = tryMapToScriptChars(sup, UNICODE_SUPERSCRIPTS);
    const subFmt = uniSub !== null ? uniSub : `_${[...sub].length === 1 ? sub : `{${sub}}`}`;
    const supFmt = uniSup !== null ? uniSup : `^${[...sup].length === 1 ? sup : `{${sup}}`}`;
    return `${base}${subFmt}${supFmt}`;
  }
  if (tag === "munder" && kids.length >= 2) {
    const base = convertNodeToUnicode(kids[0]!).trim();
    const under = convertNodeToUnicode(kids[1]!).trim();
    if (under === "\u23DF" || OVERBAR_CHARS.has(under)) return base;
    const uniSub = tryMapToScriptChars(under, UNICODE_SUBSCRIPTS);
    const underFmt = uniSub !== null ? uniSub : `_{${under.replace(/\s*,\s*/g, ",")}}`;
    return `${base}${underFmt} `;
  }
  if (tag === "mover" && kids.length >= 2) {
    const base = convertNodeToUnicode(kids[0]!).trim();
    const over = convertNodeToUnicode(kids[1]!).trim();
    if (over === "\u23DE") return base;
    const comb = ACCENT_TO_COMBINING[over];
    if (comb && [...base].length === 1) return `${base}${comb}`;
    if (OVERBAR_CHARS.has(over)) return `${base}\u0304`;
    return `${base}^${over}`;
  }
  if (tag === "munderover" && kids.length >= 3) {
    const base = convertNodeToUnicode(kids[0]!).trim();
    const under = convertNodeToUnicode(kids[1]!).trim();
    const over = convertNodeToUnicode(kids[2]!).trim();
    const uniSub = tryMapToScriptChars(under, UNICODE_SUBSCRIPTS);
    const uniSup = tryMapToScriptChars(over, UNICODE_SUPERSCRIPTS);
    return `${base}${uniSub !== null ? uniSub : `_{${under}}`}${uniSup !== null ? uniSup : `^{${over}}`} `;
  }
  if (tag === "mtable") {
    const rows = kids.filter((k) => k.tag === "mtr" || k.tag === "mlabeledtr");
    return rows
      .map((r) =>
        getElementChildren(r)
          .filter((c) => c.tag === "mtd")
          .map((c) => convertNodeToUnicode(c).trim())
          .join(", "),
      )
      .join("; ");
  }
  return kids.map(convertNodeToUnicode).join("");
}

/**
 * Converts a LaTeX expression into clean, human-readable Unicode mathematical typography
 * (used inside `<mc:Fallback>` for non-OMML viewers and inside PowerPoint Speaker Notes).
 */
export function latexToUnicodeMath(latex: string): string {
  const cleaned = stripOuterMathDelimiters(latex);
  if (!cleaned) return "";
  const ast = renderLatexToMathMlAst(cleaned, true);
  if (!ast) return cleaned;
  const rendered = convertNodeToUnicode(ast)
    .replace(/[ \t]{3,}/g, "  ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/\s+,/g, ",")
    .trim();
  return rendered || cleaned;
}

/**
 * Replaces inline/display LaTeX segments inside a plain-text string (such as Presenter Speaker
 * Notes) with clean Unicode math typography while leaving surrounding prose untouched.
 */
export function replaceInlineLatexWithUnicode(text: string): string {
  if (!containsMathExpression(text)) return text;
  return splitInlineMathSegments(text)
    .map((seg) => (seg.kind === "math" ? latexToUnicodeMath(seg.value) : seg.value))
    .join("");
}
