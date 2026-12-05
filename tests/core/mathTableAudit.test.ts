import { describe, expect, it } from "vitest";
import {
  appendNode,
  createEmptySession,
  createEmptyStore,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import {
  applyRepairedPythonToCells,
  attachSandboxValidationToToyRepro,
  auditStructuredTableAssertions,
  buildJupyterNotebookV4,
  buildMathAuditMessages,
  buildToyReproFilename,
  buildToyReproMessages,
  exportMathAuditToMarkdown,
  exportNotebookToPythonScript,
  extractQuantitativePaperContext,
  generateAuditVerificationPythonScript,
  normalizeNotebookSourceLines,
  parseAndGroundMathAuditResponse,
  parseAndGroundToyReproResponse,
  sanitizeMathTableAuditReport,
  sanitizeToyReproPayload,
  validateJupyterNotebookV4,
  verifyF1Score,
  verifyPercentageDelta,
  verifyProportionRate,
  verifySampleSplitSum,
  verifyTableColumnAverage,
  type MathAuditPageTextInput,
  type StructuredMathAssertion,
} from "../../src/core/mathTableAudit";

describe("Epic 27 — Math & Table Audit deterministic verifiers (FR-27.1)", () => {
  it("passes table column averages within published rounding tolerance and flags seeded mean errors", () => {
    const passCheck = verifyTableColumnAverage({
      tableLabel: "Table 2",
      columnLabel: "Accuracy",
      values: [71.2, 74.0, 69.8, 72.4, 73.1, 70.6],
      // Exact mean = 431.1 / 6 = 71.85 -> reported 71.9 is within ±0.05 rounding
      reportedAverage: 71.9,
      pageNumber: 5,
    });
    expect(passCheck.status).toBe("pass");
    expect(passCheck.expectedValue).toBe("71.85");
    expect(passCheck.verificationSource).toBe("deterministic");

    const seededError = verifyTableColumnAverage({
      tableLabel: "Table 2",
      columnLabel: "F1",
      values: [71.2, 74.0, 69.8, 72.4],
      // Exact mean = 71.85, seeded paper error claims 74.2
      reportedAverage: 74.2,
      pageNumber: 5,
    });
    expect(seededError.status).toBe("discrepancy");
    expect(seededError.reportedValue).toBe("74.2");
    expect(seededError.expectedValue).toBe("71.85");
    expect(seededError.explanation).toContain("71.85");
  });

  it("catches seeded relative vs. absolute percentage gain discrepancies (requirements §5 example)", () => {
    // Table 3 claims +4.2% relative gain over baseline (71.2 -> 73.5)
    // Actual relative gain = (73.5 - 71.2) / 71.2 * 100 = +3.23% (absolute +2.3 pts)
    const discrepancy = verifyPercentageDelta({
      tableLabel: "Table 3",
      metricLabel: "Top-1 Acc",
      baseline: 71.2,
      proposed: 73.5,
      reportedDelta: 4.2,
      mode: "relative",
      pageNumber: 6,
    });
    expect(discrepancy.status).toBe("discrepancy");
    expect(discrepancy.reportedValue).toContain("+4.2%");
    expect(discrepancy.expectedValue).toContain("+3.23%");
    expect(discrepancy.expectedValue).toContain("+2.3 pts");
    expect(discrepancy.explanation).toContain("+3.23%");

    // Accurate relative gain passes
    const accurate = verifyPercentageDelta({
      tableLabel: "Table 3",
      metricLabel: "Top-1 Acc",
      baseline: 71.2,
      proposed: 73.5,
      reportedDelta: 3.23,
      mode: "relative",
    });
    expect(accurate.status).toBe("pass");

    // Auto mode flags warning when paper writes absolute point gain (+2.3) as %
    const confusedAbs = verifyPercentageDelta({
      tableLabel: "Table 3",
      metricLabel: "BLEU",
      baseline: 71.2,
      proposed: 73.5,
      reportedDelta: 2.3,
      mode: "auto",
    });
    expect(confusedAbs.status).toBe("warning");
    expect(confusedAbs.explanation).toContain("+2.3 pts");
    expect(confusedAbs.explanation).toContain("+3.23%");
  });

  it("verifies train/val/test split sums against reported N and catches sum mismatches", () => {
    const passSplit = verifySampleSplitSum({
      tableLabel: "Section 4.1",
      splits: [
        { label: "Train", count: 1000 },
        { label: "Val", count: 200 },
        { label: "Test", count: 220 },
      ],
      reportedTotal: 1420,
      pageNumber: 4,
    });
    expect(passSplit.status).toBe("pass");
    expect(passSplit.expectedValue).toBe("1420");

    const badSplit = verifySampleSplitSum({
      tableLabel: "Table 1",
      splits: [
        { label: "Train", count: 980 },
        { label: "Val", count: 200 },
        { label: "Test", count: 220 },
      ],
      reportedTotal: 1420,
      pageNumber: 4,
    });
    expect(badSplit.status).toBe("discrepancy");
    expect(badSplit.reportedValue).toBe("1420");
    expect(badSplit.expectedValue).toBe("1400");
    expect(badSplit.deltaSummary).toContain("-20");
  });

  it("verifies proportion/rate checks and generates a standalone verification Python script", () => {
    const passRate = verifyProportionRate({
      tableLabel: "Table 4",
      metricLabel: "Success Rate",
      numerator: 42,
      denominator: 50,
      reportedRate: 84.0,
      isPercent: true,
    });
    expect(passRate.status).toBe("pass");

    const badRate = verifyProportionRate({
      tableLabel: "Table 4",
      metricLabel: "Success Rate",
      numerator: 42,
      denominator: 50,
      reportedRate: 88.5,
      isPercent: true,
    });
    expect(badRate.status).toBe("discrepancy");
    expect(badRate.expectedValue).toBe("84%");

    const assertions: StructuredMathAssertion[] = [
      {
        kind: "column_average",
        tableLabel: "Table 2",
        values: [70.0, 80.0],
        reportedAverage: 75.0,
      },
      {
        kind: "percentage_delta",
        tableLabel: "Table 3",
        baseline: 71.2,
        proposed: 73.5,
        reportedDelta: 4.2,
        mode: "relative",
      },
      {
        kind: "sample_sum",
        tableLabel: "Section 4",
        splits: [
          { label: "Train", count: 1000 },
          { label: "Test", count: 420 },
        ],
        reportedTotal: 1420,
      },
    ];
    const batch = auditStructuredTableAssertions(assertions);
    expect(batch).toHaveLength(3);
    expect(batch.filter((c) => c.status === "pass")).toHaveLength(2);
    expect(batch.filter((c) => c.status === "discrepancy")).toHaveLength(1);

    const script = generateAuditVerificationPythonScript({
      paperTitle: "Demo Paper",
      assertions,
      checks: batch,
    });
    expect(script).toContain("def record(");
    expect(script).toContain("rel_pct_2");
    expect(script).toContain("Audit complete:");
  });

  it("overrides erroneous LLM verdicts with deterministic arithmetic checks and grounds PDF citations", () => {
    const pages: MathAuditPageTextInput[] = [
      {
        pageNumber: 4,
        sectionTitle: "Experiments",
        text: "We partition our benchmark of N = 1,420 samples into 1000 train, 200 validation, and 220 test examples.",
      },
      {
        pageNumber: 6,
        sectionTitle: "Results",
        text: "Table 3 shows our model achieves 73.5 compared to baseline 71.2, a claimed +4.2% relative improvement.",
      },
    ];

    // LLM erroneously claims Table 3 check passed, while supplying the raw numbers in `assertions`
    const llmRaw = JSON.stringify({
      title: "Math Audit: Demo Paper",
      summary: "Reviewed Table 3 and dataset splits.",
      assertions: [
        {
          kind: "percentage_delta",
          title: "Table 3 Relative Gain",
          tableLabel: "Table 3",
          baseline: 71.2,
          proposed: 73.5,
          reportedDelta: 4.2,
          mode: "relative",
          pageNumber: 6,
          quoteSnippet: "achieves 73.5 compared to baseline 71.2, a claimed +4.2% relative improvement",
        },
        {
          kind: "sample_sum",
          title: "Dataset Splits",
          tableLabel: "Section 4",
          splits: [
            { label: "Train", count: 1000 },
            { label: "Val", count: 200 },
            { label: "Test", count: 220 },
          ],
          reportedTotal: 1420,
          pageNumber: 4,
          quoteSnippet: "partition our benchmark of N = 1,420 samples into 1000 train, 200 validation, and 220 test",
        },
      ],
      checks: [
        {
          title: "Table 3 Relative Gain",
          category: "percentage_delta",
          status: "pass",
          tableLabel: "Table 3",
          reportedValue: "+4.2%",
          expectedValue: "+4.2%",
          explanation: "Looks reasonable.",
          pageNumber: 6,
        },
      ],
    });

    const parsed = parseAndGroundMathAuditResponse(llmRaw, {
      pages,
      itemKey: "ITEM1234",
      attachmentKey: "PDF5678",
      paperTitle: "Demo Paper",
      authorsYear: "Smith et al., 2025",
      sandboxExecuted: false,
      privacyLocalOnly: true,
      model: "Ollama · llama3.3",
    });

    expect(parsed).not.toBeNull();
    const { report, citations, markdownSummary } = parsed!;
    // Deterministic engine overrides the LLM's false "pass" on Table 3 -> discrepancy!
    expect(report.discrepancyCount).toBe(1);
    expect(report.passCount).toBe(1);
    expect(report.privacyLocalOnly).toBe(true);
    expect(report.sandboxExecuted).toBe(false);
    // Discrepancies sorted first
    expect(report.checks[0]?.status).toBe("discrepancy");
    expect(report.checks[0]?.verified).toBe(true);
    expect(report.checks[0]?.pageNumber).toBe(6);
    expect(report.checks[1]?.status).toBe("pass");
    expect(report.checks[1]?.verified).toBe(true);
    expect(citations.length).toBe(2);
    expect(markdownSummary).toContain("Flagged Discrepancies");
    expect(exportMathAuditToMarkdown(report)).toContain("Verification Python Script");

    const sanitized = sanitizeMathTableAuditReport(JSON.parse(JSON.stringify(report)));
    expect(sanitized?.discrepancyCount).toBe(1);
    expect(sanitized?.checks).toHaveLength(2);
  });

  it("builds quantitative paper context and mode-specific audit prompts cleanly", () => {
    const pages: MathAuditPageTextInput[] = [
      { pageNumber: 1, sectionTitle: "Introduction", text: "Overview of our method." },
      { pageNumber: 2, sectionTitle: "Related Work", text: "Prior surveys and literature." },
      {
        pageNumber: 5,
        sectionTitle: "Experiments",
        text: "Table 1 reports 71.2% ± 0.4% and 73.5% ± 0.3% across N = 1420 train/val/test samples.",
      },
    ];
    const ctx = extractQuantitativePaperContext(pages, { maxChars: 2000 });
    expect(ctx.includedPages).toContain(5);
    expect(ctx.contextText).toContain("[Page 5 — Experiments]");

    const cloudMsgs = buildMathAuditMessages({
      paperTitle: "Test Paper",
      contextText: ctx.contextText,
      useCodeExecution: true,
    });
    const cloudSysText =
      cloudMsgs[0]?.parts[0]?.type === "text" ? cloudMsgs[0].parts[0].text : "";
    expect(cloudSysText).toContain("CODE EXECUTION SANDBOX IS ENABLED");

    const localMsgs = buildMathAuditMessages({
      paperTitle: "Test Paper",
      contextText: ctx.contextText,
      useCodeExecution: false,
    });
    const localSysText =
      localMsgs[0]?.parts[0]?.type === "text" ? localMsgs[0].parts[0].text : "";
    expect(localSysText).toContain("OFFLINE / LOCAL VERIFIER MODE");
  });
});

describe("Epic 27 — Jupyter .ipynb v4 Builder & Toy Reproduction Lab (FR-27.2 & FR-27.3)", () => {
  it("generates strictly valid nbformat v4.5 JSON with proper line endings, cell IDs, and outputs", () => {
    expect(normalizeNotebookSourceLines("a\nb\nc")).toEqual(["a\n", "b\n", "c"]);
    expect(normalizeNotebookSourceLines("single")).toEqual(["single"]);
    expect(buildToyReproFilename("Attention Is All You Need", "Eq. (1)")).toBe(
      "attention-is-all-you-need-eq-1-toy-repro.ipynb",
    );

    const nb = buildJupyterNotebookV4({
      paperTitle: "Attention Is All You Need",
      authorsYear: "Vaswani et al., 2017",
      title: "Toy Reproduction: Scaled Dot-Product Attention",
      targetFocus: "Eq. (1): Scaled Dot-Product Attention",
      summary: "Synthetic NumPy verification of scaled dot-product attention.",
      dependencies: ["numpy", "matplotlib"],
      sandboxValidated: true,
      sandboxStdout: "Attention weights sum to 1.000000 — PASS",
      cells: [
        {
          id: "intro-eq1",
          kind: "markdown",
          title: "Core Equation",
          paperRef: "Eq. (1)",
          pageNumber: 4,
          content:
            "## Scaled Dot-Product Attention\n\n$$\\mathrm{Attention}(Q, K, V) = \\mathrm{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right) V$$",
        },
        {
          id: "impl-eq1",
          kind: "code",
          title: "NumPy Implementation & Sanity Checks",
          paperRef: "Eq. (1)",
          pageNumber: 4,
          content:
            "import numpy as np\nrng = np.random.default_rng(42)\nQ = rng.standard_normal((2, 4))\nK = rng.standard_normal((2, 4))\nV = rng.standard_normal((2, 4))\nscores = Q @ K.T / np.sqrt(4)\nweights = np.exp(scores - scores.max(-1, keepdims=True))\nweights /= weights.sum(-1, keepdims=True)\nassert np.allclose(weights.sum(-1), 1.0)\nprint('PASS')",
        },
      ],
    });

    const json = JSON.stringify(nb, null, 2);
    const validation = validateJupyterNotebookV4(json);
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);
    expect(validation.markdownCount).toBe(2); // auto header + intro-eq1
    expect(validation.codeCount).toBe(1);

    const parsedNb = JSON.parse(json);
    expect(parsedNb.nbformat).toBe(4);
    expect(parsedNb.nbformat_minor).toBe(5);
    expect(parsedNb.metadata.kernelspec.name).toBe("python3");
    const codeCell = parsedNb.cells.find((c: { cell_type: string }) => c.cell_type === "code");
    expect(codeCell.execution_count).toBe(1);
    expect(codeCell.outputs[0].output_type).toBe("stream");
    expect(codeCell.outputs[0].text.join("")).toContain("PASS");

    const py = exportNotebookToPythonScript(nb);
    expect(py).toContain("# %% [markdown]");
    expect(py).toContain("# %%");
    expect(py).toContain("np.random.default_rng(42)");
  });

  it("rejects invalid nbformat notebooks in validateJupyterNotebookV4", () => {
    expect(validateJupyterNotebookV4("{invalid json").valid).toBe(false);
    const badVersion = validateJupyterNotebookV4({
      nbformat: 3,
      nbformat_minor: 0,
      metadata: {},
      cells: [],
    });
    expect(badVersion.valid).toBe(false);
    expect(badVersion.errors.some((e) => e.includes("nbformat must be 4"))).toBe(true);
    expect(badVersion.errors.some((e) => e.includes("kernelspec"))).toBe(true);

    const missingCodeOutputs = validateJupyterNotebookV4({
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {
        kernelspec: { name: "python3", display_name: "Python 3", language: "python" },
      },
      cells: [
        {
          id: "c1",
          cell_type: "code",
          metadata: {},
          source: ["print(1)"],
          execution_count: null,
          // outputs intentionally omitted
        },
      ],
    });
    expect(missingCodeOutputs.valid).toBe(false);
    expect(missingCodeOutputs.errors.some((e) => e.includes("outputs"))).toBe(true);
  });

  it("parses LLM Toy Repro JSON, grounds PDF references, attaches sandbox validation & auto-repair, and persists in ChatStore", () => {
    const pages: MathAuditPageTextInput[] = [
      {
        pageNumber: 3,
        sectionTitle: "Method",
        text: "In Eq. (4), we minimize the KL-regularized policy objective over synthetic rollouts.",
      },
    ];

    const msgs = buildToyReproMessages({
      paperTitle: "Policy Optimization Study",
      contextText: "[Page 3]\nIn Eq. (4), we minimize the KL-regularized policy objective.",
      seedEquationLatex: "\\mathcal{L}(\\theta) = \\mathbb{E}[r] - \\beta D_{\\mathrm{KL}}",
    });
    const userMsgText = msgs[1]?.parts[0]?.type === "text" ? msgs[1].parts[0].text : "";
    expect(userMsgText).toContain("\\mathcal{L}(\\theta)");

    const llmJson = JSON.stringify({
      title: "Toy Repro: KL-Regularized Policy Objective",
      targetFocus: "Eq. (4): KL-Regularized Policy Objective",
      summary: "Synthetic bandit demonstration of KL regularization.",
      dependencies: ["numpy", "matplotlib"],
      cells: [
        {
          kind: "markdown",
          title: "Objective Derivation",
          paperRef: "Eq. (4)",
          pageNumber: 3,
          quoteSnippet: "minimize the KL-regularized policy objective over synthetic rollouts",
          content: "## Eq. (4)\n\n$$\\mathcal{L}(\\theta) = \\mathbb{E}[r] - \\beta D_{\\mathrm{KL}}$$",
        },
        {
          kind: "code",
          title: "Synthetic Optimization Loop",
          paperRef: "Eq. (4)",
          pageNumber: 3,
          content: "import numpy as np\nprint('before repair')",
        },
      ],
    });

    const parsed = parseAndGroundToyReproResponse(llmJson, {
      pages,
      itemKey: "PAPER99",
      paperTitle: "Policy Optimization Study",
      authorsYear: "Lee et al., 2025",
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.payload.cells[0]?.verified).toBe(true);
    expect(validateJupyterNotebookV4(parsed!.payload.notebookJson).valid).toBe(true);

    // Simulate sandbox validation + auto-repair
    const validated = attachSandboxValidationToToyRepro(parsed!.payload, {
      validated: true,
      exitCode: 0,
      stdout: "Converged in 20 steps — PASS",
      providerName: "Anthropic",
      repairedPython: "# %% [markdown]\n# header\n\n# %%\nimport numpy as np\nprint('repaired & verified')",
      repairAttempts: 1,
    });
    expect(validated.sandboxValidated).toBe(true);
    expect(validated.sandboxExitCode).toBe(0);
    expect(validated.pythonScript).toContain("repaired & verified");
    expect(validateJupyterNotebookV4(validated.notebookJson).valid).toBe(true);

    // Ensure repaired python preserves original markdown cells
    const repairedCells = applyRepairedPythonToCells(
      parsed!.payload.cells,
      "# %%\nimport numpy as np\nprint('ok')",
    );
    expect(repairedCells[0]?.kind).toBe("markdown");
    expect(repairedCells[1]?.content).toContain("print('ok')");

    // Verify ChatStore round-trip persistence for both mathAudit & toyRepro
    const sanitizedToy = sanitizeToyReproPayload(JSON.parse(JSON.stringify(validated)));
    expect(sanitizedToy?.filename).toBe(validated.filename);

    const store = createEmptyStore("PAPER99", "paper");
    let sess = createEmptySession("paper");
    const r1 = appendNode(sess, {
      parentId: null,
      role: "assistant",
      text: "Toy lab ready",
      toyRepro: validated,
    });
    sess = r1.session;
    store.sessions[sess.id] = sess;
    store.activeSessionId = sess.id;

    const persisted = sanitizeStoreForPersistence(store);
    const restored = parsePaperChatStore(JSON.parse(JSON.stringify(persisted)), "PAPER99");
    const restoredNode = restored?.sessions[sess.id]?.nodes[r1.node.id];
    expect(restoredNode?.toyRepro?.filename).toBe(validated.filename);
    expect(restoredNode?.toyRepro?.sandboxValidated).toBe(true);
    expect(validateJupyterNotebookV4(restoredNode?.toyRepro?.notebookJson ?? "").valid).toBe(true);
  });

  it("handles Unicode minus signs, lower-is-better reductions, deterministic F1 checks, sandbox code fallback, and embedded .ipynb plot outputs", () => {
    // 1. Lower-is-better reduction (12.5 -> 10.0 is -20% relative, paper reports "20% reduction")
    const reductionPass = verifyPercentageDelta({
      tableLabel: "Table 4",
      metricLabel: "Latency (ms)",
      baseline: 12.5,
      proposed: 10.0,
      reportedDelta: 20.0,
      mode: "relative",
    });
    expect(reductionPass.status).toBe("pass");

    const reductionFail = verifyPercentageDelta({
      tableLabel: "Table 4",
      metricLabel: "Latency (ms)",
      baseline: 12.5,
      proposed: 10.0,
      reportedDelta: 28.0,
      mode: "relative",
    });
    expect(reductionFail.status).toBe("discrepancy");

    // 2. Deterministic F1 harmonic mean checks (both % and 0..1 scales)
    const f1Pass = verifyF1Score({
      tableLabel: "Table 2",
      metricLabel: "NER",
      precision: 80.0,
      recall: 80.0,
      reportedF1: 80.0,
    });
    expect(f1Pass.status).toBe("pass");

    const f1Bad = verifyF1Score({
      tableLabel: "Table 2",
      metricLabel: "NER",
      precision: 0.9,
      recall: 0.5,
      // True harmonic mean = 2*0.9*0.5/1.4 = 0.6429; arithmetic average error claims 0.700
      reportedF1: 0.7,
    });
    expect(f1Bad.status).toBe("discrepancy");
    expect(f1Bad.expectedValue).toBe("0.643");

    // 3. Unicode minus ("\u2212") inside JSON assertions + sandboxCodeFallback
    const unicodeRaw = JSON.stringify({
      title: "Unicode Minus Audit",
      summary: "Checks latency delta and F1.",
      assertions: [
        {
          kind: "percentage_delta",
          tableLabel: "Table 5",
          baseline: 100,
          proposed: 80,
          reportedDelta: "−20.0%",
          mode: "relative",
        },
        {
          kind: "f1_score",
          tableLabel: "Table 5",
          precision: "84.0%",
          recall: "76.0%",
          reportedF1: "83.5%",
        },
      ],
      checks: [],
    });
    const parsedUnicode = parseAndGroundMathAuditResponse(unicodeRaw, {
      pages: [],
      paperTitle: "Unicode Test",
      sandboxExecuted: true,
      sandboxCodeFallback: "print('verified in sandbox')\nassert True",
    });
    expect(parsedUnicode).not.toBeNull();
    expect(parsedUnicode!.report.passCount).toBe(1);
    expect(parsedUnicode!.report.discrepancyCount).toBe(1);
    expect(parsedUnicode!.report.verificationScript).toContain("verified in sandbox");

    // 4. Embedded PNG display_data plot inside valid nbformat v4.5 notebook
    const nbWithPlot = buildJupyterNotebookV4({
      paperTitle: "Plot Embedding Study",
      title: "Toy Repro with Plot",
      sandboxValidated: true,
      sandboxStdout: "Loss converged to 0.012",
      sandboxPlotPngs: [
        {
          mimeType: "image/png",
          dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          caption: "Convergence curve",
        },
      ],
      cells: [
        {
          id: "plot-code",
          kind: "code",
          title: "Run & Plot",
          content: "import numpy as np\nprint('ok')",
        },
      ],
    });
    const nbJson = JSON.stringify(nbWithPlot);
    expect(validateJupyterNotebookV4(nbJson).valid).toBe(true);
    const codeCell = nbWithPlot.cells.find((c) => c.cell_type === "code");
    expect(codeCell?.outputs?.some((o) => o.output_type === "display_data")).toBe(true);
  });
});
