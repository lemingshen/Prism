import { describe, expect, it } from "vitest";
import {
  containsMathExpression,
  latexToPptxOmmlElement,
  latexToUnicodeMath,
  replaceInlineLatexWithUnicode,
  splitInlineMathSegments,
  stripOuterMathDelimiters,
} from "../../src/core/pptxOmml";
import { exportSlideDeckToPptx } from "../../src/core/slidesPptxExporter";
import type { PrismSlideDeck } from "../../src/core/types";

function extractZipTextEntries(zip: Uint8Array): Map<string, string> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder("utf-8");
  const out = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= zip.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const compMethod = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zip.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const data = zip.subarray(dataStart, dataStart + compSize);
    if (compMethod === 0 && (name.endsWith(".xml") || name.endsWith(".rels"))) {
      out.set(name, decoder.decode(data));
    }
    offset = dataStart + compSize;
  }
  return out;
}

describe("PPTX Native OMML Math Engine (`pptxOmml`)", () => {
  it("converts complex academic optimization equations with limits, sums, and nested fractions into valid OMML and clean Unicode", () => {
    const tex =
      "\\min_{W_1,\\ldots,W_N}\\;\\sum_{i=1}^{N}p_iF_i(W_i),\\qquad p_i=\\frac{|D_i|}{\\sum_{j=1}^{N}|D_j|}";

    const omml = latexToPptxOmmlElement(tex, {
      sizePt: 19,
      colorHex: "F8FAFC",
      display: true,
      align: "ctr",
    });

    expect(omml).not.toBeNull();
    expect(omml).toContain("<a14:m><m:oMathPara");
    expect(omml).toContain('xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"');
    expect(omml).toContain('<m:jc m:val="center"/>');
    // Lower limit on \min_{W_1,...,W_N}
    expect(omml).toContain("<m:limLow>");
    // N-ary summation with strict ECMA-376 m:naryPr element order: chr -> grow -> limLoc -> subHide -> supHide
    expect(omml).toContain(
      '<m:naryPr><m:chr m:val="∑"/><m:grow m:val="1"/><m:limLoc m:val="undOvr"/><m:subHide m:val="0"/><m:supHide m:val="0"/></m:naryPr>',
    );
    // Must not nest DrawingML <a:rPr> inside WordprocessingML <m:ctrlPr> (prevents PowerPoint repair dialogs)
    expect(omml).not.toContain("<m:ctrlPr>");
    // Fraction numerator/denominator
    expect(omml).toContain('<m:f><m:fPr><m:type m:val="bar"/>');
    expect(omml).toContain("<m:num>");
    expect(omml).toContain("<m:den>");
    // Dark theme color + Cambria Math propagated into DrawingML runs & ctrlPr
    expect(omml).toContain('<a:srgbClr val="F8FAFC"/>');
    expect(omml).toContain('<a:latin typeface="Cambria Math"/>');
    // No raw LaTeX commands or invisible U+2061 chars leaked
    expect(omml).not.toContain("\\min");
    expect(omml).not.toContain("\\sum");
    expect(omml).not.toContain("\\frac");
    expect(omml).not.toContain("\\ldots");
    expect(omml).not.toContain("\\qquad");
    expect(omml).not.toContain("\u2061");
    // No empty <m:e/> inside <m:nary> (summands p_i F_i(W_i) and |D_j| are bound inside <m:e>)
    expect(omml).not.toContain("</m:sup><m:e/></m:nary>");

    const unicode = latexToUnicodeMath(tex);
    expect(unicode).toContain("min");
    expect(unicode).toContain("∑");
    expect(unicode).toContain("…");
    expect(unicode).toContain("/");
    expect(unicode).not.toContain("\\min");
    expect(unicode).not.toContain("\\frac");
    expect(unicode).not.toContain("\\sum");
  });

  it("handles matrices, cases, radicals, accents, overbar, underbrace, binomials, integrals, and math scripts cleanly", () => {
    const samples: Array<{ tex: string; expectTags: string[] }> = [
      {
        tex: "\\mathcal{L}(\\boldsymbol{\\theta}) = \\mathbb{E}_{x \\sim p_{\\text{data}}}\\left[-\\log p_\\theta(x)\\right]",
        expectTags: [
          '<m:scr m:val="script"/>',
          '<m:sty m:val="bi"/>',
          '<m:scr m:val="double-struck"/>',
          '<m:begChr m:val="["/>',
          '<m:endChr m:val="]"/>',
          "<m:nor/>",
        ],
      },
      {
        tex: "\\hat{y}_i = \\operatorname{softmax}\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V",
        expectTags: [
          "<m:acc>",
          "<m:rad>",
          '<m:degHide m:val="1"/>',
          "<m:deg/><m:e>",
          "<m:f>",
        ],
      },
      {
        tex: "f(x) = \\begin{cases} x^2 & \\text{if } x \\ge 0 \\\\ -x & \\text{otherwise} \\end{cases}",
        expectTags: ['<m:begChr m:val="{"/>', '<m:endChr m:val=""/>', "<m:m>", "<m:mr>"],
      },
      {
        tex: "\\sqrt[3]{x^2 + y^2} \\le \\bar{z} + \\tilde{w} + \\vec{v} + \\overline{a+b}",
        expectTags: ['<m:degHide m:val="0"/>', "<m:acc>", '<m:bar><m:barPr><m:pos m:val="top"/>'],
      },
      {
        tex: "\\underbrace{x_1 + \\cdots + x_n}_{n \\text{ terms}} = \\binom{n}{2} + \\int_0^\\infty e^{-t^2}\\,dt",
        expectTags: [
          "<m:groupChr>",
          '<m:pos m:val="bot"/>',
          '<m:type m:val="noBar"/>',
          '<m:chr m:val="∫"/>',
          '<m:limLoc m:val="subSup"/>',
        ],
      },
    ];

    for (const s of samples) {
      const omml = latexToPptxOmmlElement(s.tex, {
        sizePt: 18,
        colorHex: "161B26",
        display: true,
      });
      expect(omml, `Failed on ${s.tex}`).not.toBeNull();
      for (const tag of s.expectTags) {
        expect(omml, `Missing ${tag} for ${s.tex}`).toContain(tag);
      }
      // Strict CT_RPR choice invariant: <m:nor/> must never coexist with <m:sty or <m:scr inside <m:rPr>
      expect(omml).not.toMatch(/<m:rPr>[^<]*<m:nor\/>[^<]*<m:(?:scr|sty)/);
    }
  });

  it("splits inline/display math accurately while avoiding currency false positives", () => {
    expect(stripOuterMathDelimiters("$$E = mc^2$$")).toBe("E = mc^2");
    expect(stripOuterMathDelimiters("\\[a + b\\]")).toBe("a + b");
    expect(stripOuterMathDelimiters("\\(x_i\\)")).toBe("x_i");

    const mixed = splitInlineMathSegments(
      "**Loss:** Minimize $p_i^* = \\frac{|D_i|}{N}$ with \\(\\alpha > 0\\) and budget \\$50.",
    );
    expect(mixed).toEqual([
      { kind: "text", value: "**Loss:** Minimize " },
      { kind: "math", value: "p_i^* = \\frac{|D_i|}{N}", display: false },
      { kind: "text", value: " with " },
      { kind: "math", value: "\\alpha > 0", display: false },
      { kind: "text", value: " and budget $50." },
    ]);

    // Currency values should NOT trigger math parsing
    expect(containsMathExpression("Training costs $100 on cloud GPUs.")).toBe(false);
    expect(containsMathExpression("Price ranged from $5 to $10 per hour.")).toBe(false);
    expect(containsMathExpression("Budget is $500 and $1,000 across tiers.")).toBe(false);
    expect(containsMathExpression("Weight $p_i$ scales linearly.")).toBe(true);

    expect(
      replaceInlineLatexWithUnicode("Use $p_i = \\frac{1}{N}$ for all $i \\in \\{1, \\ldots, N\\}$."),
    ).toBe("Use pᵢ = 1 / N for all i ∈ {1, …, N}.");
  });

  it("exports PPTX slides with mc:AlternateContent OMML equations, inline math in bullets/tables, and Unicode fallbacks", () => {
    const eqTex =
      "\\min_{W_1,\\ldots,W_N}\\;\\sum_{i=1}^{N}p_iF_i(W_i),\\qquad p_i=\\frac{|D_i|}{\\sum_{j=1}^{N}|D_j|}";

    const deck: PrismSlideDeck = {
      id: "deck-math-1",
      title: "Federated Objective Optimization",
      theme: "minimal-dark",
      preset: "conference-talk-15m",
      targetLanguage: "English",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
      sourcePaperKeys: ["P1"],
      sourcePapers: [
        {
          itemKey: "P1",
          title: "Personalized Federated Learning",
          authorsSummary: "Li et al.",
          year: "2024",
          citekey: "li2024pfl",
        },
      ],
      figures: [],
      slides: [
        {
          id: "s1",
          layout: "title",
          title: "Personalized Federated Learning",
          subtitle: "Decoupled client weights without global consensus",
          speakerNotes: "Introduce the problem.",
          citations: [],
        },
        {
          id: "s2",
          layout: "equation",
          eyebrow: "02 · OBJECTIVE",
          title: "Weighted objective decouples client models $W_i$",
          equationLatex: eqTex,
          equationCaption: "Client weight $p_i$ is proportional to local dataset size $|D_i|$.",
          bullets: [
            "**Decoupled weights:** Each client optimizes $W_i$ under local loss $F_i(W_i)$.",
            "**Normalized scaling:** Weights satisfy $\\sum_{i=1}^N p_i = 1$.",
          ],
          takeawayCallout: "Removing $W_1 = \\cdots = W_N$ unlocks heterogeneity.",
          speakerNotes: "Walk through $p_i = \\frac{|D_i|}{\\sum_{j=1}^N |D_j|}$ slowly.",
          citations: [
            {
              id: "c1",
              itemKey: "P1",
              paperTitle: "Personalized Federated Learning",
              authorYear: "Li et al., 2024",
              pageNumber: 3,
              pageIndex: 2,
              quoteSnippet: "weighted average of client losses",
            },
          ],
        },
        {
          id: "s3",
          layout: "table",
          eyebrow: "03 · RESULTS",
          title: "Complexity and accuracy comparison",
          tableData: {
            headers: ["Method", "Complexity", "Accuracy"],
            rows: [
              ["FedAvg", "$O(d)$", "81.2%"],
              ["Proposed", "$O(d \\log N)$", "88.4%"],
            ],
            highlightRowIndex: 1,
          },
          speakerNotes: "Highlight the $O(d \\log N)$ scaling.",
          citations: [],
        },
      ],
    };

    const pptx = exportSlideDeckToPptx(deck);
    const xmlMap = extractZipTextEntries(pptx);

    // Slide 1 (no math) should NOT contain mc:AlternateContent
    const slide1 = xmlMap.get("ppt/slides/slide1.xml") ?? "";
    expect(slide1).not.toContain("mc:AlternateContent");

    // Slide 2 (equation + inline math) must have native a14:m OMML inside mc:Choice AND clean Unicode inside mc:Fallback
    const slide2 = xmlMap.get("ppt/slides/slide2.xml") ?? "";
    expect(slide2).toContain(
      '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">',
    );
    expect(slide2).toContain(
      '<mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">',
    );
    expect(slide2).toContain("<a14:m><m:oMathPara");
    expect(slide2).toContain("<m:limLow>");
    expect(slide2).toContain("<m:nary>");
    expect(slide2).toContain("<m:f>");
    expect(slide2).toContain("<mc:Fallback>");
    // Zero raw LaTeX backslashes anywhere in Slide 2 (neither in Choice nor in Fallback!)
    expect(slide2).not.toContain("\\min_");
    expect(slide2).not.toContain("\\sum_");
    expect(slide2).not.toContain("\\frac");
    expect(slide2).not.toContain("\\ldots");
    expect(slide2).not.toContain("\\qquad");
    expect(slide2).not.toContain("\\cdots");

    // Speaker notes for Slide 2 should also have readable Unicode math rather than raw LaTeX
    const notes2 = xmlMap.get("ppt/notesSlides/notesSlide2.xml") ?? "";
    expect(notes2).toContain("pᵢ");
    expect(notes2).toContain("∑");
    expect(notes2).not.toContain("\\frac");

    // Slide 3 table containing inline math must wrap its <p:graphicFrame> in <mc:AlternateContent>
    const slide3 = xmlMap.get("ppt/slides/slide3.xml") ?? "";
    expect(slide3).toContain("<mc:AlternateContent");
    expect(slide3).toContain("<p:graphicFrame>");
    expect(slide3).toContain("<a14:m>");
    expect(slide3).not.toContain("\\log");
  });
});
