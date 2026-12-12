import { describe, expect, it } from "vitest";
import {
  detectReferencesSectionBoundary,
  filterReferencesFromPages,
  queryExplicitlyTargetsReferences,
  type PdfFilterablePage,
} from "../../src/core/pdfReferencesFilter";

function makePage(pageNumber: number, text: string): PdfFilterablePage {
  return { pageNumber, pageIndex: pageNumber - 1, text };
}

describe("Epic 50 FR-50.3 — Smart Bibliography / References-Section Filter", () => {
  it("detects trailing References section, keeps Conclusion above it, and strips bibliography pages", () => {
    const pages: PdfFilterablePage[] = [
      makePage(1, "Abstract\nWe introduce FedConv for heterogeneous federated learning.\n1. Introduction\nSee References for prior work."),
      makePage(2, "2. Related Work\nNumerous studies examine model heterogeneity in federated systems.\n".repeat(8)),
      makePage(3, "3. Methodology\nWe propose convolutional compression and trans-convolutional dilation.\n".repeat(8)),
      makePage(4, "4. Experiments\nFedConv achieves +6.4% accuracy on CIFAR-100 across 100 clients.\n".repeat(8)),
      makePage(
        5,
        [
          "5. Conclusion",
          "FedConv resolves model heterogeneity with minimal communication overhead.",
          "",
          "References",
          "[1] McMahan, B., et al. (2017). Communication-Efficient Learning of Deep Networks. AISTATS.",
          "[2] Li, T., et al. (2020). Federated Optimization in Heterogeneous Networks. MLSys, pp. 429-450.",
        ].join("\n"),
      ),
      makePage(
        6,
        [
          "[3] Karimireddy, S., et al. (2020). SCAFFOLD: Stochastic Controlled Averaging. ICML.",
          "[4] Diao, E., et al. (2021). HeteroFL: Computation and Communication Efficient Federated Learning. ICLR.",
        ].join("\n"),
      ),
    ];

    const boundary = detectReferencesSectionBoundary(pages);
    expect(boundary.detected).toBe(true);
    expect(boundary.startPageNumber).toBe(5);
    expect(boundary.matchedHeading).toBe("References");
    expect(boundary.removedPagesCount).toBe(1);

    const { pages: filtered } = filterReferencesFromPages(pages, { enabled: true });
    expect(filtered).toHaveLength(5);
    expect(filtered[4]?.pageNumber).toBe(5);
    expect(filtered[4]?.text).toContain("5. Conclusion");
    expect(filtered[4]?.text).not.toContain("McMahan");
    // Original input is never mutated
    expect(pages[4]?.text).toContain("McMahan");
  });

  it("ignores inline body mentions and Table of Contents entries", () => {
    const pages: PdfFilterablePage[] = [
      makePage(
        1,
        [
          "Contents",
          "1. Introduction ............ 1",
          "2. Methods ................. 3",
          "References ................. 9",
        ].join("\n"),
      ),
      makePage(
        2,
        "In the References section at the end of this monograph, we compile primary sources.\n".repeat(
          6,
        ),
      ),
      makePage(
        3,
        "Our discussion builds on references to prior benchmarks without listing a bibliography yet.\n".repeat(
          6,
        ),
      ),
      makePage(
        4,
        "Final experimental ablation results and qualitative case studies.\n".repeat(6),
      ),
    ];

    const boundary = detectReferencesSectionBoundary(pages);
    expect(boundary.detected).toBe(false);
    const { pages: filtered } = filterReferencesFromPages(pages, { enabled: true });
    expect(filtered).toHaveLength(4);
  });

  it("resumes preserving post-References Appendix / Supplementary sections", () => {
    const pages: PdfFilterablePage[] = [
      makePage(1, "1. Introduction\nMain motivation and theorem statement.\n".repeat(10)),
      makePage(2, "2. Method\nDetailed architecture and loss derivation.\n".repeat(10)),
      makePage(3, "3. Results\nMain benchmark table and ablation study.\n".repeat(10)),
      makePage(
        4,
        [
          "## References",
          "[1] Vaswani, A., et al. (2017). Attention Is All You Need. NeurIPS.",
          "[2] Dosovitskiy, A., et al. (2021). An Image is Worth 16x16 Words. ICLR.",
          "[3] He, K., et al. (2016). Deep Residual Learning. CVPR, pp. 770-778.",
        ].join("\n"),
      ),
      makePage(
        5,
        [
          "[4] Brown, T., et al. (2020). Language Models are Few-Shot Learners. NeurIPS.",
          "[5] Touvron, H., et al. (2023). LLaMA: Open Foundation Models. arXiv:2302.13971.",
        ].join("\n"),
      ),
      makePage(
        6,
        [
          "Appendix A: Hyperparameter Details",
          "Learning rate = 3e-4, batch size = 256, cosine decay over 100k steps.",
        ].join("\n"),
      ),
    ];

    const boundary = detectReferencesSectionBoundary(pages);
    expect(boundary.detected).toBe(true);
    expect(boundary.startPageNumber).toBe(4);
    expect(boundary.resumedAtPageNumber).toBe(6);

    const { pages: filtered } = filterReferencesFromPages(pages, { enabled: true });
    expect(filtered.map((p) => p.pageNumber)).toEqual([1, 2, 3, 6]);
    expect(filtered[3]?.text).toContain("Appendix A: Hyperparameter Details");
    expect(filtered[3]?.text).toContain("Learning rate = 3e-4");
  });

  it("supports CJK bibliography headings (参考文献 / 참고문헌) and respects enabled: false", () => {
    const pages: PdfFilterablePage[] = [
      makePage(1, "摘要\n本文提出一种面向异构客户端的联邦学习方法。\n".repeat(6)),
      makePage(2, "实验与分析\n在公开数据集上的准确率显著提升。\n".repeat(6)),
      makePage(
        3,
        [
          "结论",
          "实验表明本方法有效降低通信开销。",
          "参考文献",
          "[1] 张三, 李四. (2022). 联邦学习综述. 计算机学报, pp. 1-18.",
          "[2] Wang, H., et al. (2023). Federated Learning Survey. IEEE TPAMI.",
        ].join("\n"),
      ),
    ];

    const { pages: filtered, boundary } = filterReferencesFromPages(pages, { enabled: true });
    expect(boundary.detected).toBe(true);
    expect(boundary.matchedHeading).toBe("参考文献");
    expect(filtered[2]?.text).toContain("结论");
    expect(filtered[2]?.text).not.toContain("计算机学报");

    const disabled = filterReferencesFromPages(pages, { enabled: false });
    expect(disabled.boundary.detected).toBe(false);
    expect(disabled.pages[2]?.text).toContain("计算机学报");

    expect(queryExplicitlyTargetsReferences("Summarize the main findings", boundary)).toBe(false);
    expect(queryExplicitlyTargetsReferences("Who wrote citation [2] in the references?", boundary)).toBe(true);
    expect(queryExplicitlyTargetsReferences("What is on page 3?", boundary)).toBe(true);
    expect(queryExplicitlyTargetsReferences("What is on page 1?", boundary)).toBe(false);
  });
});
