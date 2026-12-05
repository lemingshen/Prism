import { describe, expect, it } from "vitest";
import {
  appendNode,
  createEmptyStore,
  editUserMessageAsBranch,
  parsePaperChatStore,
} from "../../src/core/chat/tree";
import { evaluatePrivacyGuardrail } from "../../src/core/privacyGuard";
import {
  buildAssistantQuoteAttachment,
  buildPromotedSideTurnsForMainChat,
  buildSideQuestionMessages,
  computeSelectionPopoverCoords,
  extractBoundedParentWindow,
  extractCleanTextFromHtmlFragment,
  formatAttachedQuoteForPrompt,
  formatQuoteChipPreview,
  MAX_SIDE_HISTORY_TURNS,
  MAX_SIDE_PARENT_CONTEXT_CHARS,
  normalizeSelectionExcerpt,
} from "../../src/core/selectionSideQuestion";
import type { SideQuestionExchangeTurn } from "../../src/core/types";

describe("Epic 33 — In-Chat Assistant Selection Popover (Quote & Side Question)", () => {
  describe("FR-33.1 KaTeX & HTML Selection Extraction + Viewport Clamping", () => {
    it("extracts clean LaTeX from inline and display KaTeX without duplicated MathML text", () => {
      const html =
        '<p>By Theorem 2, the bound satisfies ' +
        '<span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>α</mi></mrow>' +
        '<annotation encoding="application/x-tex">\\alpha \\le \\frac{1}{\\sqrt{T}}</annotation>' +
        '</semantics></math></span><span class="katex-html" aria-hidden="true">α≤1/√T</span></span>' +
        '<span class="prism-citation-chip prism-cit-idx-0">1</span> and:</p>' +
        '<span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics>' +
        '<annotation encoding="application/x-tex">\\mathcal{L}(\\theta) = \\sum_{i=1}^n \\ell_i</annotation>' +
        '</semantics></math></span><span class="katex-html" aria-hidden="true">L(θ)=∑ℓi</span></span></span>';

      const extracted = extractCleanTextFromHtmlFragment(html);
      expect(extracted).toContain("$\\alpha \\le \\frac{1}{\\sqrt{T}}$");
      expect(extracted).toContain("$$\\mathcal{L}(\\theta) = \\sum_{i=1}^n \\ell_i$$");
      // Must NOT include duplicated visual glyph text or citation badge numbers
      expect(extracted).not.toContain("α≤1/√T");
      expect(extracted).not.toContain("L(θ)=∑ℓi");
      expect(extracted).not.toContain("1 and:");
    });

    it("handles deeply nested KaTeX visual spans and clipped katex-html fragments cleanly", () => {
      const html =
        '<p>Rate ' +
        '<span class="katex"><span class="katex-mathml"><math><semantics>' +
        '<annotation encoding="application/x-tex">O(\\frac{1}{n})</annotation>' +
        '</semantics></math></span><span class="katex-html" aria-hidden="true">' +
        '<span class="base"><span class="mord mathnormal">O</span>' +
        '<span class="mfrac"><span class="vlist-t"><span class="mord">1/n</span></span></span></span>' +
        '</span></span> holds even with ' +
        '<span class="katex-html" aria-hidden="true"><span class="base"><span class="mord">ORPHAN_GLYPH</span></span></span>' +
        'tighter bounds.</p>';

      const extracted = extractCleanTextFromHtmlFragment(html);
      expect(extracted).toBe("Rate $O(\\frac{1}{n})$ holds even with tighter bounds.");
      expect(extracted).not.toContain("ORPHAN_GLYPH");
      expect(extracted).not.toContain("1/n");
    });

    it("normalizes whitespace and clamps long excerpts safely", () => {
      const normalized = normalizeSelectionExcerpt("  Hello\u00a0  world \r\n\r\n\r\n next line  ");
      expect(normalized).toBe("Hello world\n\nnext line");

      const longText = "a".repeat(3000);
      const clamped = normalizeSelectionExcerpt(longText, 120);
      expect(clamped.length).toBeLessThanOrEqual(120);
      expect(clamped.endsWith("…")).toBe(true);
    });

    it("anchors popover above selection and flips below when near the top viewport edge", () => {
      const above = computeSelectionPopoverCoords({
        selectionRect: { left: 160, right: 260, top: 180, bottom: 200, width: 100, height: 20 },
        viewportWidth: 420,
        viewportHeight: 700,
        popoverWidth: 200,
        popoverHeight: 36,
      });
      expect(above.placement).toBe("above");
      expect(above.top).toBe(180 - 36 - 8);
      expect(above.left).toBe(110);

      // Near top edge -> must flip below selection and clamp left edge inside sidebar
      const below = computeSelectionPopoverCoords({
        selectionRect: { left: 4, right: 64, top: 14, bottom: 32, width: 60, height: 18 },
        viewportWidth: 360,
        viewportHeight: 700,
        popoverWidth: 200,
        popoverHeight: 36,
      });
      expect(below.placement).toBe("below");
      expect(below.top).toBe(32 + 8);
      expect(below.left).toBe(8);

      // Near right edge -> clamps inside right margin
      const rightClamped = computeSelectionPopoverCoords({
        selectionRect: { left: 320, right: 356, top: 200, bottom: 218, width: 36, height: 18 },
        viewportWidth: 360,
        viewportHeight: 700,
        popoverWidth: 200,
        popoverHeight: 36,
      });
      expect(rightClamped.left).toBe(360 - 200 - 8);
    });
  });

  describe("FR-33.2 Quote to Main Composer & Edit/Regenerate Preservation", () => {
    it("creates assistant quote attachment, formats prompt provenance, and preserves across Edit & sync", () => {
      const chip = buildAssistantQuoteAttachment({
        text: "Spectral normalization bounds the Lipschitz constant of each residual block.",
        sourceNodeId: "node-ast-42",
      });
      expect(chip).not.toBeNull();
      expect(chip?.kind).toBe("selection");
      expect(chip?.sourceKind).toBe("assistant");
      expect(chip?.sourceNodeId).toBe("node-ast-42");
      expect(chip?.removable).toBe(true);
      expect(formatQuoteChipPreview(chip!.text!, 24)).toMatch(/^“.*…”$/);

      const assistantPromptLine = formatAttachedQuoteForPrompt(
        { text: chip!.text!, sourceNodeId: "node-ast-42", sourceKind: "assistant" },
        0,
      );
      expect(assistantPromptLine).toContain("Quoted from earlier Prism reply #1");

      const readerPromptLine = formatAttachedQuoteForPrompt(
        { text: "Original PDF quote", pageNumber: 5, sourceKind: "reader" },
        1,
      );
      expect(readerPromptLine).toBe('[Excerpt 2 (p. 5)]: "Original PDF quote"');

      // Preserve assistant quote across Edit & Regenerate + JSON persistence
      let store = createEmptyStore("PAPER_Q", "paper");
      const sess = Object.values(store.sessions)[0]!;
      const added = appendNode(sess, {
        id: "u-quoted",
        parentId: null,
        role: "user",
        text: "Why does this hold for non-linear activations?",
        attachedQuotes: [
          {
            text: chip!.text!,
            sourceNodeId: "node-ast-42",
            sourceKind: "assistant",
          },
        ],
      });
      const edited = editUserMessageAsBranch(
        added.session,
        "u-quoted",
        "Does this still hold with GELU activations?",
      );
      expect(edited).not.toBeNull();
      expect(edited!.newUserNode.attachedQuotes).toEqual([
        {
          text: chip!.text!,
          sourceNodeId: "node-ast-42",
          sourceKind: "assistant",
        },
      ]);

      store = {
        ...store,
        activeSessionId: edited!.session.id,
        sessions: { [edited!.session.id]: edited!.session },
      };
      const reparsed = parsePaperChatStore(JSON.parse(JSON.stringify(store)), "PAPER_Q");
      expect(
        reparsed?.sessions[edited!.session.id]?.nodes[edited!.newUserNode.id]?.attachedQuotes?.[0],
      ).toEqual({
        text: chip!.text!,
        sourceNodeId: "node-ast-42",
        sourceKind: "assistant",
      });
    });
  });

  describe("FR-33.3 Bounded Ephemeral Side Question Prompts & Main Chat Promotion", () => {
    it("bounds parent context around the highlighted excerpt and caps side history turns", () => {
      const prefix = "Intro background. ".repeat(250);
      const target = "KEY_FORMULA: KL(q || p) <= epsilon";
      const suffix = "Appendix proof details. ".repeat(250);
      const hugeParent = `${prefix}${target}${suffix}`;

      const windowed = extractBoundedParentWindow(hugeParent, target, 400);
      expect(windowed.length).toBeLessThanOrEqual(410);
      expect(windowed).toContain("KEY_FORMULA");

      const manyTurns = Array.from({ length: 14 }, (_, idx) => ({
        role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        text: `Turn ${idx + 1}`,
      }));

      const messages = buildSideQuestionMessages({
        selectedText: target,
        parentAssistantText: hugeParent,
        turns: manyTurns,
        question: "What happens as epsilon approaches zero?",
        paperTitle: "Variational Inference Bounds",
        paperAuthorsYear: "Lin et al. 2025",
        citationGroundingPrompt: "Cite using [1].",
        responseLanguageInstruction: "Respond in English.",
      });

      // 1 system + MAX_SIDE_HISTORY_TURNS + 1 new user question
      expect(messages).toHaveLength(1 + MAX_SIDE_HISTORY_TURNS + 1);
      const sysText = messages[0]?.parts[0]?.type === "text" ? messages[0].parts[0].text : "";
      expect(sysText).toContain("KEY_FORMULA");
      expect(sysText).toContain("Variational Inference Bounds (Lin et al. 2025)");
      expect(sysText.length).toBeLessThan(MAX_SIDE_PARENT_CONTEXT_CHARS + 2000);
      expect(messages[messages.length - 1]?.role).toBe("user");
    });

    it("promotes ephemeral side Q&A turns into clean main-chat turns preserving quote & citations", () => {
      const sideTurns: SideQuestionExchangeTurn[] = [
        { id: "t1", role: "user", text: "What does epsilon represent here?", createdAt: 100 },
        {
          id: "t2",
          role: "assistant",
          text: "It bounds the KL divergence budget [1].",
          citations: [
            {
              id: "1",
              itemKey: "PAPER1",
              paperTitle: "Variational Inference Bounds",
              authorYear: "Lin 2025",
              pageNumber: 4,
              pageIndex: 3,
              quoteSnippet: "epsilon controls the KL budget.",
            },
          ],
          model: "claude-sonnet-4-6",
          createdAt: 101,
        },
        { id: "t3", role: "assistant", text: "", error: "Transient error", createdAt: 102 },
      ];

      const promoted = buildPromotedSideTurnsForMainChat({
        selectedText: "KL(q || p) <= epsilon",
        sourceNodeId: "node-parent-9",
        turns: sideTurns,
      });

      expect(promoted).toHaveLength(2);
      expect(promoted[0]?.role).toBe("user");
      expect(promoted[0]?.attachedQuotes).toEqual([
        {
          text: "KL(q || p) <= epsilon",
          sourceNodeId: "node-parent-9",
          sourceKind: "assistant",
        },
      ]);
      expect(promoted[1]?.role).toBe("assistant");
      expect(promoted[1]?.citations).toHaveLength(1);
      expect(promoted[1]?.model).toBe("claude-sonnet-4-6");
    });

    it("builds easy-to-understand, high-level intuitive system instructions when mode is 'explain'", () => {
      const messages = buildSideQuestionMessages({
        selectedText:
          "We enforce a Lipschitz constraint on the critic via gradient penalty along straight-line interpolations.",
        parentAssistantText:
          "WGAN-GP replaces weight clipping with a gradient penalty term. We enforce a Lipschitz constraint on the critic via gradient penalty along straight-line interpolations.",
        question: "Explain this simply & intuitively",
        mode: "explain",
        paperTitle: "Improved Training of Wasserstein GANs",
        paperAuthorsYear: "Gulrajani et al. 2017",
        citationGroundingPrompt: "Cite using [1].",
      });

      expect(messages).toHaveLength(2);
      const sysText = messages[0]?.parts[0]?.type === "text" ? messages[0].parts[0].text : "";
      expect(sysText).toContain("easy-to-understand, high-level, and intuitive explanation");
      expect(sysText).toContain("Lead with the big picture");
      expect(sysText).toContain("everyday mental model or analogy");
      expect(sysText).toContain("Improved Training of Wasserstein GANs (Gulrajani et al. 2017)");
      expect(sysText).toContain("Match the language of the highlighted assistant reply");
      expect(messages[1]?.role).toBe("user");
      expect(messages[1]?.parts[0]).toEqual({
        type: "text",
        text: "Explain this simply & intuitively",
      });

      // Explicit response language overrides default language matching cleanly
      const zhMessages = buildSideQuestionMessages({
        selectedText: "Lipschitz constraint",
        parentAssistantText: "Lipschitz constraint bounds gradients.",
        question: "通俗直观地解释这段内容",
        mode: "explain",
        responseLanguageInstruction:
          "Respond in Simplified Chinese (简体中文) unless the user explicitly asks for another language.",
      });
      const zhSys = zhMessages[0]?.parts[0]?.type === "text" ? zhMessages[0].parts[0].text : "";
      expect(zhSys).toContain("Simplified Chinese (简体中文)");
      expect(zhSys).not.toContain("Match the language of the highlighted assistant reply");
    });
  });

  describe("FR-33.4 Fail-Closed Privacy Guardrail Enforcement", () => {
    it("blocks cloud Side Questions on Local-Only protected items and allows local Ollama", () => {
      const config = {
        enabled: true,
        protectedTags: ["confidential"],
        protectedCollectionKeys: [],
        blockCloudEmbeddings: true,
      };
      const protectedItems = [
        { itemKey: "SECRET1", title: "Unpublished Trial", tags: ["confidential"], collectionKeys: [] },
      ];

      const cloudDecision = evaluatePrivacyGuardrail({
        config,
        providerBaseUrl: "https://api.openai.com/v1",
        items: protectedItems,
      });
      expect(cloudDecision.allowed).toBe(false);
      expect(cloudDecision.matches).toHaveLength(1);

      const localDecision = evaluatePrivacyGuardrail({
        config,
        providerBaseUrl: "http://localhost:11434/v1",
        items: protectedItems,
      });
      expect(localDecision.allowed).toBe(true);
      expect(localDecision.isLocalEndpoint).toBe(true);
    });
  });
});
