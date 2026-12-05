import { describe, expect, it } from "vitest";
import { exportSessionToMarkdown } from "../../src/core/chat/serialization";
import {
  appendNode,
  buildLlmHistoryFromPath,
  collectReferencedMediaAssetIds,
  createEmptyStore,
  mergePaperChatStores,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import { evaluatePrivacyGuardrail } from "../../src/core/privacyGuard";
import { resolveProviderForTask } from "../../src/core/providers/routing";
import { BUILTIN_RESEARCH_SKILLS } from "../../src/core/skills";
import type { ProviderProfileSummary, XRayAnalysisPayload } from "../../src/core/types";
import { normalizeVisualPreviewGallery } from "../../src/core/visualPreviewGallery";
import {
  buildXRayAnalysisMessages,
  buildXRayPythonSimulationPrompt,
  exportXRayPayloadToMarkdown,
  extractPriorContextForXRay,
  normalizeExtractedLatex,
  parseAndGroundXRayResponse,
  parseResilientJsonObject,
  sanitizeXRayPayload,
  type XRayPageTextInput,
} from "../../src/core/xrayLens";

const SAMPLE_PAPER_PAGES: XRayPageTextInput[] = [
  {
    pageNumber: 1,
    pageIndex: 0,
    sectionTitle: "Introduction",
    text: "Diffusion models iteratively corrupt observations with Gaussian noise and learn a reverse denoising transition.",
  },
  {
    pageNumber: 2,
    pageIndex: 1,
    sectionTitle: "Notation & Forward Process",
    text: [
      "Let beta_t in (0, 1) denote the variance schedule controlling noise injection at diffusion step t.",
      "We parameterize the neural score network by theta in R^d to predict the injected Gaussian noise epsilon.",
      "The KL regularization weight lambda_reg balances reconstruction fidelity against latent smoothness.",
    ].join("\n\n"),
  },
  {
    pageNumber: 3,
    pageIndex: 2,
    sectionTitle: "Architecture",
    text: [
      "Figure 2 illustrates the cross-attention UNet backbone.",
      "The Time Embedding MLP projects sinusoidal timestep features into every residual block.",
      "The Spatial Cross-Attention layer fuses text conditioning tokens with intermediate visual feature maps.",
    ].join("\n\n"),
  },
  {
    pageNumber: 5,
    pageIndex: 4,
    sectionTitle: "Training Objective",
    text: "Combining the denoising score matching loss with KL regularization gives Equation (4), which we optimize end-to-end.",
  },
];

describe("Epic 24 — Interactive Equation & Figure X-Ray Lens", () => {
  describe("FR-24.1 Structured Schema, Resilient LaTeX JSON Parsing & 4-Pass PDF Grounding", () => {
    it("recovers unescaped LaTeX backslashes cleanly during JSON parsing", () => {
      // Simulate an LLM emitting raw single-backslash LaTeX inside JSON strings
      const raw = [
        "```json",
        "{",
        '  "kind": "equation",',
        '  "title": "Eq. (4): Denoising Objective",',
        '  "latex": "\\mathcal{L}(\\theta) = \\mathbb{E}[\\frac{1}{2} \\beta_t \\| \\epsilon - \\epsilon_\\theta(x_t, t) \\|^2]",',
        '  "summary": "Expected weighted noise prediction objective.",',
        '  "intuition": "Trains the denoiser to invert forward Gaussian corruption."',
        "}",
        "```",
      ].join("\n");

      const parsed = parseResilientJsonObject(raw);
      expect(parsed).not.toBeNull();
      expect(parsed?.kind).toBe("equation");
      expect(String(parsed?.latex)).toContain("\\mathcal{L}");
      expect(String(parsed?.latex)).toContain("\\theta");
      expect(String(parsed?.latex)).toContain("\\frac{1}{2}");
      expect(String(parsed?.latex)).toContain("\\beta_t");

      // Also verify accidental control-char restoration on already-parsed strings
      expect(normalizeExtractedLatex("$$\theta + \frac{1}{2} \beta_t$$")).toBe(
        "\\theta + \\frac{1}{2} \\beta_t",
      );
    });

    it("prioritizes source page and preceding notation pages in context extraction", () => {
      const { contextText, includedPages } = extractPriorContextForXRay(SAMPLE_PAPER_PAGES, {
        sourcePageNumber: 5,
        userPrompt: "Explain beta_t and lambda_reg in Equation (4)",
        maxChars: 12_000,
      });
      expect(includedPages).toContain(2);
      expect(includedPages).toContain(5);
      expect(contextText).toContain("[Page 2");
      expect(contextText).toContain("variance schedule controlling noise injection");
      expect(contextText).toContain("[Page 5");
    });

    it("grounds symbol definitions back to their true earlier defining PDF pages via 4-pass matcher", () => {
      // Model mistakenly claims beta_t is defined on page 5, while real PDF definition is on page 2!
      const llmJson = JSON.stringify({
        kind: "equation",
        title: "Eq. (4): Regularized Denoising Loss",
        latex: "\\mathcal{L}(\\theta) = \\mathbb{E}[\\beta_t \\|\\epsilon - \\epsilon_\\theta\\|^2] + \\lambda_{\\text{reg}} D_{\\text{KL}}",
        summary: "Weighted denoising score loss plus KL regularization.",
        intuition: "Balances step-wise noise recovery with smooth latent priors.",
        whatBreaksIfRemoved: "Removing lambda_reg allows posterior collapse and erratic sampling.",
        symbols: [
          {
            symbol: "\\beta_t",
            name: "Noise variance schedule",
            role: "Controls how much Gaussian noise is added at timestep t.",
            mathType: "(0, 1)",
            pageNumber: 5, // Intentionally wrong claimed page -> must relocate to Page 2!
            quoteSnippet: "beta_t in (0, 1) denote the variance schedule controlling noise injection",
          },
          {
            symbol: "\\theta",
            name: "Score network parameters",
            role: "Learnable weights of the denoising neural network.",
            mathType: "\\mathbb{R}^d",
            pageNumber: 2,
            quoteSnippet: "parameterize the neural score network by theta in R^d to predict",
          },
          {
            symbol: "\\lambda_{\\text{reg}}",
            name: "KL regularization weight",
            role: "Balances reconstruction fidelity against latent smoothness.",
            // Omit quoteSnippet & pageNumber -> fallback definition locator finds Page 2!
          },
        ],
        derivationSteps: [
          {
            step: 1,
            title: "Start from variational lower bound",
            explanation: "Decompose the negative log-likelihood across timesteps.",
          },
        ],
        callouts: [],
        canSimulateInPython: true,
        simulationPrompt: "Plot beta_t linear vs cosine noise schedules over t = 1..1000.",
      });

      const payload = parseAndGroundXRayResponse(llmJson, {
        pages: SAMPLE_PAPER_PAGES,
        sourcePageNumber: 5,
        itemKey: "PAPER_DIFF",
        attachmentKey: "ATT_PDF1",
        paperTitle: "Denoising Diffusion Models",
        authorYear: "Ho et al. 2020",
        mode: "vision",
        model: "gpt-4.1",
        providerName: "OpenAI",
      });

      expect(payload).not.toBeNull();
      expect(payload!.kind).toBe("equation");
      expect(payload!.symbols).toHaveLength(3);

      // beta_t was re-grounded from wrong page 5 -> verified real page 2!
      const betaSym = payload!.symbols[0]!;
      expect(betaSym.pageNumber).toBe(2);
      expect(betaSym.verified).toBe(true);
      expect(betaSym.citation?.pageNumber).toBe(2);
      expect(betaSym.citation?.pageIndex).toBe(1);
      expect(betaSym.citation?.itemKey).toBe("PAPER_DIFF");

      // theta verified on page 2
      expect(payload!.symbols[1]!.pageNumber).toBe(2);
      expect(payload!.symbols[1]!.verified).toBe(true);

      // lambda_reg located via lexical fallback on page 2
      expect(payload!.symbols[2]!.pageNumber).toBe(2);
      expect(payload!.symbols[2]!.verified).toBe(true);
      expect(payload!.verificationRefs.length).toBeGreaterThanOrEqual(2);
    });

    it("clamps figure callout pin coordinates safely and strips raw base64 blobs", () => {
      const llmFigureJson = JSON.stringify({
        kind: "figure",
        title: "Figure 2: Cross-Attention UNet Backbone",
        summary: "Shows timestep conditioning and spatial cross-attention blocks.",
        intuition: "Injects temporal and text conditioning at multiple spatial scales.",
        symbols: [],
        callouts: [
          {
            number: 1,
            x: -0.15, // out of bounds low -> clamp to 0.03
            y: 1.25, // out of bounds high -> clamp to 0.97
            label: "Time Embedding MLP",
            explanation: "Projects sinusoidal timestep embeddings into residual blocks.",
            pageNumber: 3,
            quoteSnippet: "Time Embedding MLP projects sinusoidal timestep features into every residual block",
          },
          {
            number: 2,
            x: 68, // percentage format -> normalize to 0.68
            y: 44, // percentage format -> normalize to 0.44
            label: "Spatial Cross-Attention",
            explanation: "Fuses text conditioning tokens with visual features.",
            pageNumber: 3,
            quoteSnippet: "Spatial Cross-Attention layer fuses text conditioning tokens with intermediate visual feature maps",
          },
        ],
      });

      const payload = parseAndGroundXRayResponse(llmFigureJson, {
        pages: SAMPLE_PAPER_PAGES,
        sourcePageNumber: 3,
        itemKey: "PAPER_DIFF",
        imageAssetId: "asset-crop-fig2",
        imageMimeType: "image/png",
        mode: "vision",
      });

      expect(payload).not.toBeNull();
      expect(payload!.kind).toBe("figure");
      expect(payload!.callouts[0]!.x).toBe(0.03);
      expect(payload!.callouts[0]!.y).toBe(0.97);
      expect(payload!.callouts[0]!.verified).toBe(true);
      expect(payload!.callouts[1]!.x).toBeCloseTo(0.68, 3);
      expect(payload!.callouts[1]!.y).toBeCloseTo(0.44, 3);
      expect(payload!.callouts[1]!.verified).toBe(true);

      // Ensure raw data:image base64 strings can never leak into persisted fields
      const sanitized = sanitizeXRayPayload({
        ...payload,
        summary: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ",
      });
      expect(sanitized?.summary).not.toContain("data:image/png;base64");
    });
  });

  describe("FR-24.2 Persisted xray_card ContentPart, Cross-Device Sync & Markdown Export", () => {
    it("persists xray_card cleanly in PaperChatStore, merges across devices, and exports Markdown", () => {
      const xrayPayload: XRayAnalysisPayload = {
        id: "xray-eq-4",
        kind: "equation",
        title: "Eq. (4): ELBO Objective",
        sourcePageNumber: 5,
        itemKey: "PAPER_X",
        imageAssetId: "asset-xray-crop-1",
        imageMimeType: "image/png",
        latex: "\\mathcal{L}(\\theta) = \\mathbb{E}_q[\\log p_\\theta(x|z)] - D_{\\text{KL}}(q \\| p)",
        summary: "Evidence lower bound trading off reconstruction and KL regularization.",
        intuition: "Provides a tractable lower bound on marginal log-likelihood.",
        whatBreaksIfRemoved: "Without the KL term the encoder collapses to deterministic lookup.",
        symbols: [
          {
            id: "sym-1",
            symbol: "D_{\\text{KL}}",
            name: "KL Divergence",
            role: "Regularizes approximate posterior q toward prior p.",
            pageNumber: 2,
            verified: true,
          },
        ],
        callouts: [],
        verificationRefs: [],
        canSimulateInPython: true,
        mode: "vision",
        createdAt: 1700000000000,
      };

      let storeA = createEmptyStore("PAPER_X", "paper", 1000);
      const sessA = Object.values(storeA.sessions)[0]!;
      const mdSummary = exportXRayPayloadToMarkdown(xrayPayload);

      const u = appendNode(sessA, {
        id: "u1",
        parentId: null,
        role: "user",
        text: "X-Ray Eq. (4)",
        now: 1001,
      });
      const a = appendNode(u.session, {
        id: "a1",
        parentId: "u1",
        role: "assistant",
        parts: [
          { type: "markdown", text: mdSummary },
          { type: "xray_card", payload: xrayPayload },
        ],
        now: 1002,
      });

      storeA = {
        ...storeA,
        updatedAt: 1002,
        activeSessionId: a.session.id,
        sessions: { [a.session.id]: a.session },
      };

      // Persisted asset tracking keeps X-Ray crop image alive across sync/pruning
      const referencedAssets = collectReferencedMediaAssetIds(storeA);
      expect(referencedAssets.has("asset-xray-crop-1")).toBe(true);

      // Sanitize -> JSON round-trip -> parsePaperChatStore preserves xray_card intact
      const clean = sanitizeStoreForPersistence(storeA, { stripMediaBinaryMeta: true });
      const reloaded = parsePaperChatStore(JSON.parse(JSON.stringify(clean)), "PAPER_X");
      expect(reloaded).not.toBeNull();
      const reloadedParts = reloaded!.sessions[a.session.id]!.nodes.a1!.parts;
      const xrayPart = reloadedParts.find((p) => p.type === "xray_card");
      expect(xrayPart?.type).toBe("xray_card");
      if (xrayPart?.type === "xray_card") {
        expect(xrayPart.payload.latex).toBe(xrayPayload.latex);
        expect(xrayPart.payload.imageAssetId).toBe("asset-xray-crop-1");
        expect(xrayPart.payload.symbols[0]?.verified).toBe(true);
      }

      // Cross-device merge preserves xray_card cleanly without duplicating it
      const merged = mergePaperChatStores(reloaded!, storeA);
      const mergedParts = merged.sessions[a.session.id]!.nodes.a1!.parts;
      expect(mergedParts.filter((p) => p.type === "xray_card")).toHaveLength(1);

      // Export session to Markdown and build LLM history without duplicate dumps
      const exportedMd = exportSessionToMarkdown(merged.sessions[a.session.id]!, {
        exportScope: "active-branch",
        paperTitle: "VAE Paper",
      });
      expect(exportedMd).toContain("Equation X-Ray: Eq. (4): ELBO Objective");
      expect(exportedMd).toContain("KL Divergence");
      expect(exportedMd.split("Equation X-Ray: Eq. (4): ELBO Objective")).toHaveLength(2);

      const history = buildLlmHistoryFromPath([u.node, merged.sessions[a.session.id]!.nodes.a1!]);
      expect(history).toHaveLength(2);
      expect(history[1]!.parts.some((p) => p.type === "text" && p.text.includes("ELBO"))).toBe(true);

      // Visual Preview gallery accepts equation X-Ray payload even when src is empty (text-fallback)
      const preview = normalizeVisualPreviewGallery({
        src: "",
        title: xrayPayload.title,
        kind: "xray",
        xrayPayload,
      });
      expect(preview.items).toHaveLength(1);
      expect(preview.items[0]?.xrayPayload?.id).toBe("xray-eq-4");
    });
  });

  describe("FR-24.3 Vision Routing, Text-Only Fallback, /xray Skill & Python Simulation", () => {
    it("routes image X-Ray to vision slot and supports text-only fallback cleanly", () => {
      const profiles: ProviderProfileSummary[] = [
        {
          id: "p-text",
          name: "DeepSeek",
          category: "other",
          apiStyle: "openai",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-reasoner",
          hasApiKey: true,
          capabilities: {
            contextWindow: 128_000,
            supportsVision: false,
            supportsImageOutput: false,
            supportsTools: true,
            thinkingStrategy: "deepseek-reasoner",
            reasoningEfforts: ["off", "high"],
          },
        },
        {
          id: "p-vision",
          name: "OpenAI",
          category: "openai",
          apiStyle: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4.1",
          hasApiKey: true,
          capabilities: {
            contextWindow: 1_000_000,
            supportsVision: true,
            supportsImageOutput: false,
            supportsTools: true,
            thinkingStrategy: "none",
            reasoningEfforts: ["off"],
          },
        },
      ];

      const resolved = resolveProviderForTask("vision", profiles, "p-text", {
        vision: "p-vision::gpt-4.1",
      });
      expect(resolved.profile?.id).toBe("p-vision");
      expect(resolved.profile?.capabilities.supportsVision).toBe(true);

      const visionMsgs = buildXRayAnalysisMessages({
        image: { mimeType: "image/png", dataBase64: "AAAA" },
        sourcePageNumber: 3,
        paperTitle: "Attention Is All You Need",
      });
      expect(visionMsgs[1]?.parts.some((p) => p.type === "image")).toBe(true);

      const textFallbackMsgs = buildXRayAnalysisMessages({
        selectedText: "Attention(Q, K, V) = softmax(QK^T / sqrt(d_k)) V",
        sourcePageNumber: 4,
        kindHint: "equation",
      });
      expect(textFallbackMsgs[1]?.parts.some((p) => p.type === "image")).toBe(false);
      expect(textFallbackMsgs[1]?.parts[0]?.type === "text" && textFallbackMsgs[1].parts[0].text).toContain(
        "Attention(Q, K, V)",
      );

      // Built-in /xray skill exists
      expect(BUILTIN_RESEARCH_SKILLS.some((s) => s.trigger === "/xray")).toBe(true);

      // Python simulation prompt generator
      const simPrompt = buildXRayPythonSimulationPrompt({
        id: "xray-sim-1",
        kind: "equation",
        title: "Scaled Dot-Product Attention",
        latex: "\\text{softmax}(QK^T / \\sqrt{d_k})V",
        summary: "Computes attention weights scaled by sqrt(d_k).",
        intuition: "Prevents softmax saturation for large d_k.",
        symbols: [{ id: "s1", symbol: "d_k", name: "Key dimension", role: "Scaling factor" }],
        callouts: [],
        verificationRefs: [],
        mode: "text-fallback",
        createdAt: 1,
      });
      expect(simPrompt).toContain("Code Execution");
      expect(simPrompt).toContain("\\sqrt{d_k}");
    });
  });

  describe("FR-24.4 Fail-Closed Privacy Guardrail Enforcement", () => {
    it("blocks cloud X-Ray on Local-Only papers and allows local Ollama vision", () => {
      const config = {
        enabled: true,
        protectedTags: ["confidential"],
        protectedCollectionKeys: [],
        blockCloudEmbeddings: true,
      };
      const items = [
        {
          itemKey: "SECRET_EQ",
          title: "Unpublished Clinical Algorithm",
          tags: ["confidential"],
          collectionKeys: [],
        },
      ];

      const cloud = evaluatePrivacyGuardrail({
        config,
        providerBaseUrl: "https://api.openai.com/v1",
        items,
      });
      expect(cloud.allowed).toBe(false);

      const localOllama = evaluatePrivacyGuardrail({
        config,
        providerBaseUrl: "http://127.0.0.1:11434/v1",
        items,
      });
      expect(localOllama.allowed).toBe(true);
      expect(localOllama.isLocalEndpoint).toBe(true);
    });
  });
});
