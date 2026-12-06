import { describe, expect, it } from "vitest";
import {
  auditHyperparamsDeterministic,
  buildBoundedRepoFile,
  buildCodeBridgeFollowUpPrompt,
  buildCodeBridgeMessages,
  buildCodeBridgeToyReproFocus,
  buildRepoFileLineUrl,
  exportCodeBridgeToMarkdown,
  extractArxivIdFromPaper,
  extractCodeRepoCandidates,
  extractConfigHyperparamsDeterministic,
  extractPrimaryCodeRepoFromMetadata,
  extractProjectPageCandidates,
  extractRepoLinksFromHtml,
  extractUriLinksFromPdfBytes,
  filterVerifiedGitHubSearchCandidates,
  getCodeBridgeHostDisplayName,
  parseAndGroundCodeBridgeResponse,
  parseCodeRepoUrl,
  parseScientificNumber,
  prioritizeRepoFiles,
  sanitizeCodeBridgeReport,
} from "../../src/core/codeBridge";

describe("Epic 34 — Paper <-> Code Repository Companion (pure-TS core)", () => {
  describe("parseCodeRepoUrl & official repository discovery", () => {
    it("parses GitHub & Hugging Face URLs while cleaning punctuation, .git, and branch paths", () => {
      const gh = parseCodeRepoUrl("https://github.com/acme-lab/flash-rope.git.");
      expect(gh).toMatchObject({
        host: "github",
        owner: "acme-lab",
        name: "flash-rope",
        canonicalId: "acme-lab/flash-rope",
        url: "https://github.com/acme-lab/flash-rope",
      });

      const ghTree = parseCodeRepoUrl("github.com/acme-lab/flash-rope/tree/dev/models/attn.py)");
      expect(ghTree).toMatchObject({
        host: "github",
        canonicalId: "acme-lab/flash-rope",
        branch: "dev",
      });

      const hfModel = parseCodeRepoUrl("https://huggingface.co/acme-lab/flash-rope-7b");
      expect(hfModel).toMatchObject({
        host: "huggingface",
        hfKind: "model",
        canonicalId: "acme-lab/flash-rope-7b",
        url: "https://huggingface.co/acme-lab/flash-rope-7b",
      });

      const hfSpace = parseCodeRepoUrl("https://huggingface.co/spaces/acme-lab/rope-demo/");
      expect(hfSpace).toMatchObject({
        host: "huggingface",
        hfKind: "space",
        canonicalId: "spaces/acme-lab/rope-demo",
      });

      // Reserved non-repo pages are rejected
      expect(parseCodeRepoUrl("https://github.com/topics/transformers")).toBeNull();
      expect(parseCodeRepoUrl("https://huggingface.co/docs/transformers")).toBeNull();
    });

    it("extracts official GitHub repo from PDF while excluding PyTorch / NumPy / Transformers links", () => {
      const candidates = extractCodeRepoCandidates({
        title: "SparseGate: Adaptive Rotary Gating for Long-Context Transformers",
        authors: ["Chen", "Patel"],
        pages: [
          {
            pageNumber: 1,
            text: [
              "SparseGate: Adaptive Rotary Gating for Long-Context Transformers.",
              "Our official implementation and pretrained checkpoints are publicly available at",
              "https://github.com/chen-lab/sparse-gate.",
            ].join(" "),
          },
          {
            pageNumber: 5,
            text: [
              "Implementation Details: Our model is implemented in PyTorch (https://github.com/pytorch/pytorch),",
              "uses NumPy (https://github.com/numpy/numpy) for preprocessing, and builds on",
              "Hugging Face Transformers (https://github.com/huggingface/transformers).",
              "We compare against the baseline from https://github.com/other-org/old-baseline.",
            ].join(" "),
          },
          {
            pageNumber: 10,
            text: [
              "References",
              "[1] Smith et al. Previous method. https://github.com/smith/unrelated-ref",
            ].join("\n"),
          },
        ],
      });

      // Third-party frameworks must be excluded completely
      const ids = candidates.map((c) => c.canonicalId.toLowerCase());
      expect(ids).not.toContain("pytorch/pytorch");
      expect(ids).not.toContain("numpy/numpy");
      expect(ids).not.toContain("huggingface/transformers");

      // Official repo must rank #1 above baseline & References links
      expect(candidates[0]?.canonicalId).toBe("chen-lab/sparse-gate");
      expect(candidates[0]?.pageNumber).toBe(1);
      expect(candidates[0]!.confidence).toBeGreaterThan(candidates[1]!.confidence);
    });

    it("retains a framework repo when the paper itself introduces that framework", () => {
      const candidates = extractCodeRepoCandidates({
        title: "PyTorch: An Imperative Style, High-Performance Deep Learning Library",
        abstractNote: "Source code available at https://github.com/pytorch/pytorch.",
      });
      expect(candidates[0]?.canonicalId).toBe("pytorch/pytorch");
    });

    it("synchronously detects primary repo from Zotero metadata for the Context Bar pill", () => {
      const detected = extractPrimaryCodeRepoFromMetadata({
        title: "ChronoDiff: Continuous Diffusion Models",
        extra: "Code: https://github.com/chronolab/chronodiff",
      });
      expect(detected).not.toBeNull();
      expect(detected?.canonicalId).toBe("chronolab/chronodiff");
      expect(detected?.source).toBe("extra");
    });

    it("rejoins two-column LaTeX PDF URLs broken across newlines after a slash and encodes slash branches cleanly", () => {
      const candidates = extractCodeRepoCandidates({
        title: "GeoFlow: Equivariant Graph Flows",
        pages: [
          {
            pageNumber: 1,
            text: "Our official code is released at https://github.com/geoflow-team/\ngeoflow-pytorch.",
          },
        ],
      });
      expect(candidates[0]?.canonicalId).toBe("geoflow-team/geoflow-pytorch");

      const url = buildRepoFileLineUrl(
        { host: "github", canonicalId: "geoflow-team/geoflow-pytorch", branch: "release/v2" },
        "src/model.py",
        10,
        24,
      );
      expect(url).toBe(
        "https://github.com/geoflow-team/geoflow-pytorch/blob/release/v2/src/model.py#L10-L24",
      );
    });
  });

  describe("prioritizeRepoFiles", () => {
    it("prioritizes README, configs, manifests, and core source while skipping binaries and lockfiles", () => {
      const tree = [
        { path: "weights/checkpoint_100k.safetensors", type: "blob" as const, size: 500_000_000 },
        { path: "figures/arch.png", type: "blob" as const, size: 220_000 },
        { path: "package-lock.json", type: "blob" as const, size: 80_000 },
        { path: "README.md", type: "blob" as const, size: 4_500 },
        { path: "requirements.txt", type: "blob" as const, size: 420 },
        { path: "configs/default.yaml", type: "blob" as const, size: 1_200 },
        { path: "src/models/sparse_gate.py", type: "blob" as const, size: 6_200 },
        { path: "src/losses.py", type: "blob" as const, size: 3_100 },
        { path: "train.py", type: "blob" as const, size: 5_400 },
        { path: "tests/test_utils.py", type: "blob" as const, size: 2_000 },
      ];

      const picked = prioritizeRepoFiles(tree, {
        paperTitle: "SparseGate: Adaptive Rotary Gating",
        maxFiles: 6,
      });
      const paths = picked.map((p) => p.path);

      expect(paths).not.toContain("weights/checkpoint_100k.safetensors");
      expect(paths).not.toContain("figures/arch.png");
      expect(paths).not.toContain("package-lock.json");
      expect(paths[0]).toBe("README.md");
      expect(paths).toContain("configs/default.yaml");
      expect(paths).toContain("src/models/sparse_gate.py");
      expect(paths).toContain("src/losses.py");
      expect(paths).toContain("train.py");
    });
  });

  describe("Deterministic hyperparameter extraction & Paper vs. Code discrepancy audit", () => {
    it("normalizes scientific notation including LaTeX and Unicode forms", () => {
      expect(parseScientificNumber("1e-4")).toBeCloseTo(1e-4, 10);
      expect(parseScientificNumber("1 × 10^{-4}")).toBeCloseTo(1e-4, 10);
      expect(parseScientificNumber("3.5 x 10^-5")).toBeCloseTo(3.5e-5, 10);
      expect(parseScientificNumber("10^{-4}")).toBeCloseTo(1e-4, 10);
      expect(parseScientificNumber("1,024")).toBe(1024);
    });

    it("catches seeded learning_rate discrepancy between paper Table 2 and configs/default.yaml, plus matches and undocumented params", () => {
      const yamlFile = buildBoundedRepoFile(
        "configs/default.yaml",
        [
          "model:",
          "  hidden_size: 768",
          "  num_heads: 12",
          "optimizer:",
          "  name: AdamW",
          "  learning_rate: 3e-4",
          "  weight_decay: 0.05",
          "training:",
          "  batch_size: 64",
          "  grad_clip: 1.0",
          "  ema_decay: 0.999",
        ].join("\n"),
      );

      const extracted = extractConfigHyperparamsDeterministic([yamlFile]);
      const lrParam = extracted.find((p) => p.canonicalKey === "learning_rate");
      expect(lrParam).toMatchObject({
        rawValue: "3e-4",
        filePath: "configs/default.yaml",
        lineNumber: 6,
      });

      const pages = [
        {
          pageNumber: 6,
          text: [
            "Table 2: Training Hyperparameters.",
            "We train with AdamW using a learning rate of 1 × 10^{-4},",
            "batch size of 64, weight decay of 0.05, hidden dimension 768, and 12 attention heads.",
          ].join(" "),
        },
      ];

      const audit = auditHyperparamsDeterministic({
        files: [yamlFile],
        pages,
        repo: { host: "github", canonicalId: "chen-lab/sparse-gate", branch: "main" },
      });

      const lrCheck = audit.find((h) => h.name === "Learning Rate");
      expect(lrCheck).toBeDefined();
      expect(lrCheck?.status).toBe("discrepancy");
      expect(lrCheck?.paperValue).toBe("1 × 10^{-4}");
      expect(lrCheck?.codeValue).toBe("3e-4");
      expect(lrCheck?.pageNumber).toBe(6);
      expect(lrCheck?.filePath).toBe("configs/default.yaml");
      expect(lrCheck?.startLine).toBe(6);
      expect(lrCheck?.fileUrl).toBe(
        "https://github.com/chen-lab/sparse-gate/blob/main/configs/default.yaml#L6",
      );

      const batchCheck = audit.find((h) => h.name === "Batch Size");
      expect(batchCheck?.status).toBe("match");

      const wdCheck = audit.find((h) => h.name === "Weight Decay");
      expect(wdCheck?.status).toBe("match");

      // grad_clip and ema_decay are in config.yaml but omitted from the paper -> undocumented
      const gradClipCheck = audit.find((h) => h.name === "Gradient Clipping");
      expect(gradClipCheck?.status).toBe("undocumented");
      expect(gradClipCheck?.codeValue).toBe("1.0");

      const emaCheck = audit.find((h) => h.name === "EMA Decay");
      expect(emaCheck?.status).toBe("undocumented");
      expect(emaCheck?.codeValue).toBe("0.999");
    });

    it("extracts inline Python optimizer/dataloader kwargs and catches discrepancies against Markdown paper tables", () => {
      const trainPy = buildBoundedRepoFile(
        "train.py",
        [
          "import torch",
          "loader = DataLoader(ds, batch_size=128, shuffle=True)",
          "opt = torch.optim.AdamW(model.parameters(), lr=5e-4, weight_decay=0.01)",
        ].join("\n"),
      );
      const pages = [
        {
          pageNumber: 5,
          text: "| Hyperparameter | Value |\n| Learning Rate | 1e-4 |\n| Batch Size | 128 |",
        },
      ];
      const audit = auditHyperparamsDeterministic({
        files: [trainPy],
        pages,
        repo: { host: "github", canonicalId: "lab/proj", branch: "main" },
      });
      const lr = audit.find((h) => h.name === "Learning Rate");
      expect(lr?.status).toBe("discrepancy");
      expect(lr?.codeValue).toBe("5e-4");
      expect(lr?.startLine).toBe(3);

      const bsz = audit.find((h) => h.name === "Batch Size");
      expect(bsz?.status).toBe("match");
      expect(bsz?.startLine).toBe(2);
    });
  });

  describe("parseAndGroundCodeBridgeResponse, Markdown export & persistence sanitization", () => {
    it("slices verified real code lines, preserves deterministic discrepancies, grounds PDF citations, and round-trips cleanly", () => {
      const modelFile = buildBoundedRepoFile(
        "src/models/sparse_gate.py",
        [
          "import torch",
          "import torch.nn as nn",
          "",
          "class SparseGate(nn.Module):",
          "    def forward(self, q, k, tau=0.1):",
          "        logits = torch.matmul(q, k.transpose(-1, -2)) / tau",
          "        gate = torch.sigmoid(logits - logits.mean(dim=-1, keepdim=True))",
          "        return gate * q",
        ].join("\n"),
      );
      const cfgFile = buildBoundedRepoFile(
        "configs/default.yaml",
        "learning_rate: 3e-4\nbatch_size: 64\ngrad_clip: 1.0\n",
      );
      const repoMeta = {
        host: "github" as const,
        owner: "chen-lab",
        name: "sparse-gate",
        canonicalId: "chen-lab/sparse-gate",
        url: "https://github.com/chen-lab/sparse-gate",
        branch: "main",
        discoverySource: "pdf" as const,
        fetchedAt: Date.now(),
        totalTreeFiles: 12,
        indexedFileCount: 2,
      };
      const pages = [
        {
          pageNumber: 3,
          text: "Equation (5) defines the centered sigmoid gate g(q, k) = sigma((q k^T)/tau - mu).",
        },
        {
          pageNumber: 6,
          text: "In our experiments we set learning rate = 1e-4 and batch size = 64.",
        },
      ];

      const detHyperparams = auditHyperparamsDeterministic({
        files: [cfgFile, modelFile],
        pages,
        repo: repoMeta,
      });

      const msgs = buildCodeBridgeMessages({
        paperTitle: "SparseGate",
        paperContext: "[Page 3]\n" + pages[0]!.text,
        repo: repoMeta,
        treePaths: [modelFile.path, cfgFile.path],
        files: [modelFile, cfgFile],
        deterministicHyperparams: detHyperparams,
        issues: [],
      });
      expect(msgs).toHaveLength(2);
      const userPart = msgs[1]!.parts[0];
      expect(userPart?.type === "text" ? userPart.text : "").toContain(
        "6 |         logits = torch.matmul",
      );

      const llmJson = JSON.stringify({
        title: "Code Bridge: SparseGate",
        summary: "Maps Eq. (5) to SparseGate.forward and identifies a learning rate mismatch.",
        mappings: [
          {
            paperRef: "Eq. (5)",
            title: "Centered Sigmoid Gate",
            symbolOrFormula: "g(q,k) = \\sigma(q k^\\top / \\tau - \\mu)",
            filePath: "src/models/sparse_gate.py",
            startLine: 5,
            endLine: 8,
            explanation: "Computes temperature-scaled dot products and subtracts the mean before sigmoid.",
            implementationNotes: "Default temperature tau=0.1 is hardcoded in the method signature.",
            pageNumber: 3,
            quoteSnippet: "Equation (5) defines the centered sigmoid gate",
          },
        ],
        hyperparams: [
          {
            name: "Temperature tau",
            category: "Architecture",
            status: "undocumented",
            codeValue: "0.1",
            filePath: "src/models/sparse_gate.py",
            startLine: 5,
            explanation: "Hardcoded default tau=0.1 in forward().",
          },
        ],
        reproducibility: {
          verdict: "ready",
          summary: "Clean PyTorch module with config file.",
          dependencies: ["torch>=2.0"],
          hardwareNotes: "Single 24GB GPU estimated.",
          missingArtifacts: ["Pretrained checkpoint weights"],
          entryCommands: ["python train.py --config configs/default.yaml"],
        },
      });

      const parsed = parseAndGroundCodeBridgeResponse(llmJson, {
        pages,
        itemKey: "PAPER123",
        attachmentKey: "ATT456",
        paperTitle: "SparseGate",
        authorsYear: "Chen et al., 2026",
        repo: repoMeta,
        alternateCandidates: [
          {
            url: "https://huggingface.co/chen-lab/sparse-gate-weights",
            canonicalId: "chen-lab/sparse-gate-weights",
            host: "huggingface",
            owner: "chen-lab",
            name: "sparse-gate-weights",
            label: "chen-lab/sparse-gate-weights",
            source: "pdf",
            confidence: 0.72,
          },
        ],
        files: [modelFile, cfgFile],
        deterministicHyperparams: detHyperparams,
        issues: [
          {
            number: 12,
            title: "OOM during long context eval",
            url: "https://github.com/chen-lab/sparse-gate/issues/12",
            state: "open",
            comments: 4,
          },
        ],
      });

      expect(parsed).not.toBeNull();
      const { report, citations } = parsed!;

      // Verified real code snippet sliced directly from modelFile lines 5..8
      expect(report.mappings).toHaveLength(1);
      expect(report.mappings[0]!.codeVerified).toBe(true);
      expect(report.mappings[0]!.codeSnippet).toContain("def forward(self, q, k, tau=0.1):");
      expect(report.mappings[0]!.fileUrl).toBe(
        buildRepoFileLineUrl(repoMeta, "src/models/sparse_gate.py", 5, 8),
      );
      expect(report.mappings[0]!.verified).toBe(true);
      expect(report.mappings[0]!.pageNumber).toBe(3);

      // Deterministic learning_rate discrepancy was preserved & sorted first
      expect(report.discrepancyCount).toBe(1);
      expect(report.hyperparams[0]!.name).toBe("Learning Rate");
      expect(report.hyperparams[0]!.status).toBe("discrepancy");
      expect(report.undocumentedCount).toBeGreaterThanOrEqual(2); // grad_clip + tau
      expect(report.matchCount).toBe(1); // batch_size

      // Grounded citations registered
      expect(citations.length).toBeGreaterThanOrEqual(2);

      // Markdown export & follow-up / Toy Repro builders work cleanly
      const md = exportCodeBridgeToMarkdown(report);
      expect(md).toContain("## Equation & Algorithm ↔ Source Mapping");
      expect(md).toContain("configs/default.yaml#L1");
      expect(md).toContain("OOM during long context eval");

      const followUp = buildCodeBridgeFollowUpPrompt(report, report.mappings[0]);
      expect(followUp).toContain("src/models/sparse_gate.py#L5-L8");

      const toySeed = buildCodeBridgeToyReproFocus(report, report.mappings[0]);
      expect(toySeed.seedEquationLatex).toBe("g(q,k) = \\sigma(q k^\\top / \\tau - \\mu)");

      // Persistence sanitizer round-trips intact (including alternateCandidates)
      const sanitized = sanitizeCodeBridgeReport(JSON.parse(JSON.stringify(report)));
      expect(sanitized?.id).toBe(report.id);
      expect(sanitized?.mappings).toHaveLength(1);
      expect(sanitized?.discrepancyCount).toBe(1);
      expect(sanitized?.alternateCandidates?.[0]?.canonicalId).toBe("chen-lab/sparse-gate-weights");
    });

    it("supports GitLab (including subgroups), short hf.co, Codeberg, Bitbucket, and PDF-kerning URLs", () => {
      const gl = parseCodeRepoUrl(
        "https://gitlab.com/eth-robotics/vla-group/async-vla/-/blob/dev/src/policy.py",
      );
      expect(gl).toMatchObject({
        host: "gitlab",
        owner: "eth-robotics/vla-group",
        name: "async-vla",
        canonicalId: "eth-robotics/vla-group/async-vla",
        url: "https://gitlab.com/eth-robotics/vla-group/async-vla",
        branch: "dev",
      });
      expect(buildRepoFileLineUrl({ host: "gitlab", canonicalId: gl!.canonicalId, branch: "dev" }, "src/policy.py", 12, 24)).toBe(
        "https://gitlab.com/eth-robotics/vla-group/async-vla/-/blob/dev/src/policy.py#L12-24",
      );

      const hfShort = parseCodeRepoUrl("https://hf.co/datasets/acme-lab/vla-bench");
      expect(hfShort).toMatchObject({
        host: "huggingface",
        hfKind: "dataset",
        canonicalId: "datasets/acme-lab/vla-bench",
        url: "https://huggingface.co/datasets/acme-lab/vla-bench",
      });

      const cb = parseCodeRepoUrl("https://codeberg.org/open-sci/fast-ode/src/branch/main/ode.py");
      expect(cb).toMatchObject({
        host: "codeberg",
        canonicalId: "open-sci/fast-ode",
        branch: "main",
      });
      expect(buildRepoFileLineUrl({ host: "codeberg", canonicalId: cb!.canonicalId, branch: "main" }, "ode.py", 5, 9)).toBe(
        "https://codeberg.org/open-sci/fast-ode/src/branch/main/ode.py#L5-L9",
      );

      const bb = parseCodeRepoUrl("https://bitbucket.org/bio-lab/protein-fold/src/master/run.py");
      expect(bb).toMatchObject({
        host: "bitbucket",
        canonicalId: "bio-lab/protein-fold",
        branch: "master",
      });
      expect(buildRepoFileLineUrl({ host: "bitbucket", canonicalId: bb!.canonicalId, branch: "master" }, "run.py", 3, 7)).toBe(
        "https://bitbucket.org/bio-lab/protein-fold/src/master/run.py#lines-3:7",
      );

      // PDF kerning spaces around slashes
      const spaced = parseCodeRepoUrl("https://github.com/ acme-lab / pact-vla");
      expect(spaced?.canonicalId).toBe("acme-lab/pact-vla");

      expect(getCodeBridgeHostDisplayName("gitlab")).toBe("GitLab");
      expect(getCodeBridgeHostDisplayName("codeberg")).toBe("Codeberg");
      expect(getCodeBridgeHostDisplayName("bitbucket")).toBe("Bitbucket");
      expect(parseCodeRepoUrl("https://gitlab.com/explore/projects")).toBeNull();
    });

    it("recovers hidden PDF /URI hyperlink annotations (literal & hex) when URL is absent from Zotero metadata & PDF text", () => {
      const asciiToHex = (s: string) =>
        Array.from(s)
          .map((ch) => ch.charCodeAt(0).toString(16).padStart(2, "0"))
          .join("");
      const mockPdfString = [
        "%PDF-1.7",
        "1 0 obj << /Type /Annot /Subtype /Link /A << /S /URI /URI (https://gitlab.com/robotics-lab/pact-vla) >> >> endobj",
        `2 0 obj << /Type /Annot /Subtype /Link /A << /S /URI /URI <${asciiToHex("https://codeberg.org/open-sci/sim-eval")}> >> >> endobj`,
        "%%EOF",
      ].join("\n");
      const bytes = new Uint8Array(Array.from(mockPdfString).map((c) => c.charCodeAt(0)));

      const uris = extractUriLinksFromPdfBytes(bytes);
      expect(uris).toContain("https://gitlab.com/robotics-lab/pact-vla");
      expect(uris).toContain("https://codeberg.org/open-sci/sim-eval");

      // Even with empty Zotero URL/Extra/Abstract and no visible URL in PDF text, pdfLinks discovers the repo!
      const candidates = extractCodeRepoCandidates({
        title: "PACT-VLA: Speculative Action-Chunk Verification",
        pages: [{ pageNumber: 1, text: "Code is available here." }],
        pdfLinks: uris.map((url) => ({ url, anchorText: "Code", pageNumber: 1 })),
      });
      expect(candidates[0]).toMatchObject({
        host: "gitlab",
        canonicalId: "robotics-lab/pact-vla",
        source: "pdf_link",
      });
    });

    it("extracts project pages, scrapes HTML repo links, detects arXiv IDs, and verifies GitHub Search hits", () => {
      const arxivId = extractArxivIdFromPaper({
        doi: "10.48550/arXiv.2504.12345",
      });
      expect(arxivId).toBe("2504.12345");

      const projectPages = extractProjectPageCandidates({
        title: "PACT-VLA: Speculative Action-Chunk Verification",
        pages: [
          {
            pageNumber: 1,
            text: "Project page: https://pact-team.github.io/pact-vla/ · arXiv: https://arxiv.org/abs/2504.12345",
          },
        ],
      });
      expect(projectPages).toHaveLength(1);
      expect(projectPages[0]?.url).toBe("https://pact-team.github.io/pact-vla/");
      expect(projectPages[0]?.inferredRepoUrl).toBe("https://github.com/pact-team/pact-vla");

      const html = `
        <html><body>
          <a href="https://arxiv.org/abs/2504.12345">Paper</a>
          <a class="btn" href="https://github.com/pact-team/pact-vla-official">Official Code (GitHub)</a>
        </body></html>
      `;
      const htmlLinks = extractRepoLinksFromHtml(html, "https://pact-team.github.io/pact-vla/");
      expect(htmlLinks).toHaveLength(1);
      expect(htmlLinks[0]).toMatchObject({
        url: "https://github.com/pact-team/pact-vla-official",
        anchorText: "Official Code (GitHub)",
      });

      const fromHtml = extractCodeRepoCandidates({
        title: "PACT-VLA: Speculative Action-Chunk Verification",
        projectPageLinks: htmlLinks,
      });
      expect(fromHtml[0]).toMatchObject({
        host: "github",
        canonicalId: "pact-team/pact-vla-official",
        source: "project_page",
      });

      // Verified GitHub Search keeps exact arXiv match and drops unrelated repos
      const verified = filterVerifiedGitHubSearchCandidates(
        [
          {
            html_url: "https://github.com/random-user/unrelated-repo",
            description: "My personal dotfiles and scripts",
            stargazers_count: 500,
          },
          {
            html_url: "https://github.com/pact-team/pact-vla",
            description: "Official implementation of PACT-VLA (arXiv:2504.12345)",
            stargazers_count: 120,
          },
        ],
        {
          paperTitle: "PACT-VLA: Speculative Action-Chunk Verification",
          arxivId: "2504.12345",
        },
      );
      expect(verified).toHaveLength(1);
      expect(verified[0]).toMatchObject({
        canonicalId: "pact-team/pact-vla",
        source: "github_search",
      });

      // Sanitizer preserves non-GitHub hosts and new discovery sources
      const glSanitized = sanitizeCodeBridgeReport({
        id: "cb-gitlab-1",
        paperTitle: "PACT-VLA",
        title: "Code Bridge: PACT-VLA",
        summary: "Audited GitLab repo.",
        repo: {
          host: "gitlab",
          canonicalId: "robotics-lab/pact-vla",
          discoverySource: "pdf_link",
        },
        mappings: [],
        hyperparams: [],
        files: [],
        reproducibility: { verdict: "ready", summary: "Ready" },
      });
      expect(glSanitized?.repo.host).toBe("gitlab");
      expect(glSanitized?.repo.url).toBe("https://gitlab.com/robotics-lab/pact-vla");
      expect(glSanitized?.repo.discoverySource).toBe("pdf_link");
    });
  });
});
