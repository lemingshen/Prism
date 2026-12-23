import { describe, expect, it } from "vitest";
import {
  appendNode,
  createEmptyStore,
  deleteSideQuestionThreadInStore,
  editUserMessageAsBranch,
  mergePaperChatStores,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
  upsertSideQuestionThreadInStore,
} from "../../src/core/chat/tree";
import { evaluatePrivacyGuardrail } from "../../src/core/privacyGuard";
import {
  buildAssistantQuoteAttachment,
  buildPromotedSideTurnsForMainChat,
  buildSideQuestionMessages,
  buildSideQuestionSessionTitle,
  computeSelectionOccurrenceIndex,
  computeSelectionPopoverCoords,
  extractBoundedParentWindow,
  extractCleanTextFromHtmlFragment,
  findHighlightMatchOffsets,
  formatAttachedQuoteForPrompt,
  formatQuoteChipPreview,
  MAX_SIDE_HISTORY_TURNS,
  MAX_SIDE_PARENT_CONTEXT_CHARS,
  normalizeSelectionExcerpt,
  sanitizeSavedSideQuestionThreads,
} from "../../src/core/selectionSideQuestion";
import type { SavedSideQuestionThread, SideQuestionExchangeTurn } from "../../src/core/types";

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

    it("includes full Agent Mode instructions, native tools, collections, and Collection Memory when agentToolsEnabled is true", () => {
      const messages = buildSideQuestionMessages({
        selectedText: "Theorem 3 shows convergence at rate O(1/sqrt(T)).",
        parentAssistantText: "Theorem 3 shows convergence at rate O(1/sqrt(T)) under bounded variance.",
        question: "Verify the proof in Appendix B and highlight it in yellow.",
        mode: "question",
        paperTitle: "Stochastic Optimization Bounds",
        paperAuthorsYear: "Chen et al. 2026",
        paperItemKey: "ITEM_OPT",
        agentToolsEnabled: true,
        supportsVision: true,
        activeNativeServerTools: ["web_search", "code_execution"],
        hasNativeWebSearch: true,
        collectionTreePrompt: "## Zotero Collections\n- Optimization (key: COL1, items: 12)",
        collectionMemoryPrompt: "<collection_memory>\n- Bounded variance assumption verified\n</collection_memory>",
        enablePromptCaching: true,
      });

      expect(messages).toHaveLength(2);
      const sysPart = messages[0]?.parts[0];
      expect(sysPart?.type).toBe("text");
      if (sysPart?.type === "text") {
        expect(sysPart.cacheControl).toBe(true);
        expect(sysPart.text).toContain("Agent Mode Capabilities");
        expect(sysPart.text).toContain("read_paper_pages");
        expect(sysPart.text).toContain("view_paper_pages");
        expect(sysPart.text).toContain("propose_pdf_annotations");
        expect(sysPart.text).toContain("ask_user_questions");
        expect(sysPart.text).toContain("[itemKey: ITEM_OPT]");
        expect(sysPart.text).toContain("Optimization (key: COL1, items: 12)");
        expect(sysPart.text).toContain("<collection_memory>");
      }
    });

    it("preserves full agentic turn artifacts (reasoning, tools, proposals, clarifications, images, files) when promoting to main chat", () => {
      const sideTurns: SideQuestionExchangeTurn[] = [
        { id: "u1", role: "user", text: "Highlight Theorem 3 in yellow and verify via Python.", createdAt: 10 },
        {
          id: "a1",
          role: "assistant",
          text: "Verified and proposed the yellow PDF highlight [1].",
          reasoning: "Checked page 14 proof and verified numerically.",
          reasoningEffort: "high",
          reasoningDurationMs: 2450,
          toolActivities: [
            { id: "tc1", name: "read_paper_pages", status: "done" },
            {
              id: "tc2",
              name: "code_execution",
              status: "done",
              codeExecution: { language: "python", code: "print(1/10**0.5)", stdout: "0.3162" },
            },
          ],
          proposals: [
            {
              id: "prop-1",
              kind: "create_annotations",
              status: "committed",
              title: "Highlight Theorem 3",
              summary: "1 highlight on page 14",
              items: [],
              createdAt: 11,
              updatedAt: 12,
            },
          ],
          clarifications: [
            {
              id: "clar-1",
              requestId: "side-1",
              title: "Confirm color",
              questions: [],
              status: "answered",
              createdAt: 10,
              updatedAt: 11,
            },
          ],
          ephemeralImages: [
            { assetId: "img-1", mimeType: "image/png", dataBase64: "AAAA", caption: "Convergence curve" },
          ],
          ephemeralFiles: [
            {
              assetId: "file-1",
              name: "curve.csv",
              mimeType: "text/csv",
              kind: "text",
              byteSize: 42,
              dataBase64: "dCxib3VuZAoxLDEuMA==",
              textContent: "t,bound\n1,1.0",
            },
          ],
          model: "claude-sonnet-4-6",
          usage: { inputTokens: 1200, outputTokens: 320, reasoningTokens: 400 },
          createdAt: 12,
        },
      ];

      const promoted = buildPromotedSideTurnsForMainChat({
        selectedText: "Theorem 3",
        sourceNodeId: "node-p1",
        turns: sideTurns,
      });

      expect(promoted).toHaveLength(2);
      const ast = promoted[1]!;
      expect(ast.reasoning).toBe("Checked page 14 proof and verified numerically.");
      expect(ast.reasoningEffort).toBe("high");
      expect(ast.reasoningDurationMs).toBe(2450);
      expect(ast.toolActivities).toHaveLength(2);
      expect(ast.proposals).toHaveLength(1);
      expect(ast.clarifications).toHaveLength(1);
      expect(ast.ephemeralImages).toHaveLength(1);
      expect(ast.ephemeralFiles).toHaveLength(1);
      expect(ast.usage?.reasoningTokens).toBe(400);

      // Verify appendNode preserves all promoted agentic fields cleanly
      const store = createEmptyStore("PAPER_AGENT", "paper");
      const sess = Object.values(store.sessions)[0]!;
      const added = appendNode(sess, {
        parentId: null,
        role: "assistant",
        text: ast.text,
        reasoning: ast.reasoning,
        reasoningEffort: ast.reasoningEffort,
        reasoningDurationMs: ast.reasoningDurationMs,
        toolActivities: ast.toolActivities,
        proposals: ast.proposals,
        clarifications: ast.clarifications,
        ephemeralImages: ast.ephemeralImages,
        ephemeralFiles: ast.ephemeralFiles,
        model: ast.model,
        usage: ast.usage,
      });
      expect(added.node.reasoningDurationMs).toBe(2450);
      expect(added.node.toolActivities).toHaveLength(2);
      expect(added.node.proposals).toHaveLength(1);
      expect(added.node.clarifications).toHaveLength(1);
      expect(added.node.ephemeralImages).toHaveLength(1);
      expect(added.node.ephemeralFiles).toHaveLength(1);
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

  describe("Persistent Side Question Highlights, History Sync & Branch Titles", () => {
    it("matches highlight offsets across collapsed whitespace and respects occurrenceIndex", () => {
      const fullText =
        "FedConv compresses models.\nLater in Section 4,   FedConv   reduces bandwidth by 40%.";
      const first = findHighlightMatchOffsets(fullText, ["FedConv"], 0);
      expect(first).not.toBeNull();
      expect(fullText.slice(first!.start, first!.end)).toBe("FedConv");

      const second = findHighlightMatchOffsets(fullText, ["FedConv"], 1);
      expect(second).not.toBeNull();
      expect(second!.start).toBeGreaterThan(first!.end);
      expect(fullText.slice(second!.start, second!.end)).toBe("FedConv");

      const multiLine = findHighlightMatchOffsets(
        fullText,
        ["models. Later in Section 4, FedConv reduces"],
        0,
      );
      expect(multiLine).not.toBeNull();
      expect(fullText.slice(multiLine!.start, multiLine!.end)).toContain("Section 4");

      expect(computeSelectionOccurrenceIndex(fullText, "FedConv", second!.start)).toBe(1);
    });

    it("sanitizes saved side question threads and strips inline base64 data URLs", () => {
      const hugeDataUrl = `data:image/png;base64,${"A".repeat(400)}`;
      const cleaned = sanitizeSavedSideQuestionThreads([
        {
          id: "sq-1",
          selectedText: "Lipschitz constraint",
          highlightAnchorText: "Lipschitz constraint",
          occurrenceIndex: 0,
          mode: "question",
          turns: [
            { id: "u1", role: "user", text: "Why is this needed?", createdAt: 100 },
            {
              id: "a1",
              role: "assistant",
              text: `It stabilizes gradients. ${hugeDataUrl}`,
              model: "gpt-4o",
              createdAt: 101,
            },
          ],
          createdAt: 100,
          updatedAt: 101,
        },
        { id: "sq-empty", selectedText: "No turns", mode: "question", turns: [] },
      ]);

      expect(cleaned).toHaveLength(1);
      expect(cleaned![0]?.turns[1]?.text).toContain("[omitted-inline-image]");
      expect(cleaned![0]?.turns[1]?.text).not.toContain("AAAA");
    });

    it("persists, reloads, merges across devices, and deletes saved side questions on ChatNode", () => {
      const store = createEmptyStore("PAPER_SQ", "paper");
      const sessionId = store.activeSessionId!;
      const u = appendNode(store.sessions[sessionId]!, {
        parentId: null,
        role: "user",
        text: "Summarize Theorem 2",
        now: 1000,
      });
      const a = appendNode(u.session, {
        parentId: u.node.id,
        role: "assistant",
        text: "Theorem 2 bounds the generalization error via Rademacher complexity.",
        now: 1001,
      });
      let curStore = {
        ...store,
        updatedAt: 1001,
        sessions: { ...store.sessions, [sessionId]: a.session },
      };

      const threadA: SavedSideQuestionThread = {
        id: "sq-a",
        selectedText: "Rademacher complexity",
        highlightAnchorText: "Rademacher complexity",
        occurrenceIndex: 0,
        mode: "question",
        turns: [
          { id: "t1", role: "user", text: "Intuition?", createdAt: 1100 },
          { id: "t2", role: "assistant", text: "Measures ability to fit random labels.", createdAt: 1101 },
        ],
        createdAt: 1100,
        updatedAt: 1101,
      };
      curStore = upsertSideQuestionThreadInStore(curStore, sessionId, a.node.id, threadA, 1101);

      // Persistence + parse round-trip preserves saved side questions
      const sanitized = sanitizeStoreForPersistence(curStore, { stripMediaBinaryMeta: true });
      const reloaded = parsePaperChatStore(JSON.parse(JSON.stringify(sanitized)), "PAPER_SQ");
      expect(reloaded?.sessions[sessionId]?.nodes[a.node.id]?.sideQuestions).toHaveLength(1);
      expect(reloaded?.sessions[sessionId]?.nodes[a.node.id]?.sideQuestions?.[0]?.id).toBe("sq-a");

      // Cross-device merge unions distinct side questions on the same assistant node
      const threadB: SavedSideQuestionThread = {
        id: "sq-b",
        selectedText: "generalization error",
        highlightAnchorText: "generalization error",
        occurrenceIndex: 0,
        mode: "explain",
        turns: [
          { id: "t3", role: "user", text: "Explain simply", createdAt: 1200 },
          { id: "t4", role: "assistant", text: "Gap between train and test loss.", createdAt: 1201 },
        ],
        createdAt: 1200,
        updatedAt: 1201,
      };
      const remoteStore = upsertSideQuestionThreadInStore(
        { ...store, updatedAt: 1001, sessions: { ...store.sessions, [sessionId]: a.session } },
        sessionId,
        a.node.id,
        threadB,
        1201,
      );
      const merged = mergePaperChatStores(curStore, remoteStore);
      const mergedSq = merged.sessions[sessionId]?.nodes[a.node.id]?.sideQuestions ?? [];
      expect(mergedSq.map((t) => t.id)).toEqual(["sq-a", "sq-b"]);

      // Deleting removes only the targeted thread
      const afterDelete = deleteSideQuestionThreadInStore(merged, sessionId, a.node.id, "sq-a", 1300);
      expect(
        afterDelete.sessions[sessionId]?.nodes[a.node.id]?.sideQuestions?.map((t) => t.id),
      ).toEqual(["sq-b"]);
    });

    it("derives concise session titles when branching a side question into a new chat", () => {
      const title = buildSideQuestionSessionTitle({
        selectedText: "Rademacher complexity",
        turns: [
          { id: "u1", role: "user", text: "How does Rademacher complexity compare to VC dimension in deep nets?", createdAt: 1 },
        ],
      });
      expect(title.length).toBeLessThanOrEqual(48);
      expect(title.startsWith("How does Rademacher complexity")).toBe(true);
    });
  });
});
