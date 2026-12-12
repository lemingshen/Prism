import { describe, expect, it } from "vitest";
import {
  buildAttachedClipboardMention,
  buildClipboardMentionCandidate,
  detectClipboardImageMime,
  formatSelectedAnnotationLine,
  formatSelectedAnnotationsBlock,
  getSmartFallbackPolicyForSkills,
  matchesClipboardMentionQuery,
  resolveSmartContextFallback,
  scrubClipboardText,
  selectedAnnotationToQuoteItem,
} from "../../src/core/contextFallback";
import {
  BUILTIN_RESEARCH_SKILLS,
  parseSkillMarkdown,
  serializeSkillToMarkdown,
} from "../../src/core/skills";
import { scoreAndFilterMentions } from "../../src/core/mentions";
import {
  appendNode,
  createEmptySession,
  createEmptyStore,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import type { SelectedAnnotationSnapshot } from "../../src/core/types";

describe("Epic 49 — OS Clipboard Context Bridge (FR-49.1)", () => {
  it("scrubs secrets from clipboard text and counts exact redactions", () => {
    const raw =
      "Authorization: Bearer sk-live-secret99887766\nAPI key sk-proj-abc1234567890\nNormal equation: E = mc^2";
    const result = scrubClipboardText(raw);

    expect(result.secretsRedacted).toBe(true);
    expect(result.redactedCount).toBeGreaterThanOrEqual(2);
    expect(result.text).not.toContain("sk-live-secret99887766");
    expect(result.text).not.toContain("sk-proj-abc1234567890");
    expect(result.text).toContain("[REDACTED]");
    expect(result.text).toContain("Normal equation: E = mc^2");
    expect(result.estimatedTokens).toBeGreaterThan(0);
    expect(result.previewText.length).toBeLessThanOrEqual(141);
  });

  it("leaves clean academic text untouched with secretsRedacted = false", () => {
    const raw = "We evaluate FedAvg on CIFAR-10 with α = 0.1 Dirichlet heterogeneity.";
    const result = scrubClipboardText(raw);

    expect(result.secretsRedacted).toBe(false);
    expect(result.redactedCount).toBe(0);
    expect(result.text).toBe(raw);
    expect(result.truncated).toBe(false);
  });

  it("caps oversized clipboard payloads deterministically", () => {
    const huge = "A".repeat(30_000);
    const result = scrubClipboardText(huge, 1000);

    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(1020);
    expect(result.text).toContain("[truncated]");
  });

  it("sniffs PNG and JPEG magic bytes and rejects invalid or oversized images", () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const txtBytes = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x20, 0x77, 0x6f, 0x72, 0x6c]);

    expect(detectClipboardImageMime(pngBytes)).toEqual({
      mimeType: "image/png",
      filename: "clipboard-image.png",
    });
    expect(detectClipboardImageMime(jpgBytes)).toEqual({
      mimeType: "image/jpeg",
      filename: "clipboard-image.jpg",
    });
    expect(detectClipboardImageMime(txtBytes)).toBeNull();
    expect(detectClipboardImageMime(pngBytes, 5)).toBeNull();
  });

  it("matches @clipboard queries across locales and ranks clipboard mention candidate", () => {
    expect(matchesClipboardMentionQuery("")).toBe(true);
    expect(matchesClipboardMentionQuery("clip")).toBe(true);
    expect(matchesClipboardMentionQuery("clipboard")).toBe(true);
    expect(matchesClipboardMentionQuery("剪贴板")).toBe(true);
    expect(matchesClipboardMentionQuery("クリップボード")).toBe(true);
    expect(matchesClipboardMentionQuery("클립보드")).toBe(true);
    expect(matchesClipboardMentionQuery("transformer")).toBe(false);

    const cand = buildClipboardMentionCandidate({
      label: "Clipboard",
      previewText: "Theorem 1: Convergence rate O(1/sqrt(T))",
      estimatedTokens: 18,
      secretsRedacted: true,
      redactedCount: 1,
      emptySubtitle: "OS clipboard (empty)",
      imageSubtitle: "Image on OS clipboard",
      redactedSuffix: "Secrets redacted",
      textContent: "Theorem 1: Convergence rate O(1/sqrt(T))",
    });
    expect(cand.kind).toBe("clipboard");
    expect(cand.secretsRedacted).toBe(true);
    expect(cand.subtitle).toContain("Secrets redacted");

    const ranked = scoreAndFilterMentions(
      [
        {
          id: "item:AAA",
          kind: "item",
          key: "AAA",
          label: "CLIP: Learning Transferable Visual Models",
          estimatedTokens: 650,
        },
        cand,
      ],
      "clipboard",
    );
    expect(ranked[0]?.kind).toBe("clipboard");
  });

  it("builds attached clipboard mention and round-trips through ChatStore serialization", () => {
    const scrubbed = scrubClipboardText("Token: sk-test-123456789012\nHello world");
    const mention = buildAttachedClipboardMention({
      label: "Clipboard",
      scrubbed,
      redactedSuffix: "Secrets redacted",
    });
    expect(mention.kind).toBe("clipboard");
    expect(mention.secretsRedacted).toBe(true);
    expect(mention.textContent).not.toContain("sk-test-123456789012");

    const store = createEmptyStore("PAPER1", "paper");
    const sess = createEmptySession("paper", "Clipboard test");
    const appended = appendNode(sess, {
      parentId: null,
      role: "user",
      text: "Explain this snippet",
      attachedMentions: [mention],
      contextSource: {
        source: "clipboard",
        secretsRedacted: true,
        preview: "Token: [REDACTED] Hello world",
      },
    });
    const saved = sanitizeStoreForPersistence({
      ...store,
      activeSessionId: appended.session.id,
      sessions: { [appended.session.id]: appended.session },
    });
    const hydrated = parsePaperChatStore(JSON.parse(JSON.stringify(saved)), "PAPER1");
    const restoredNode = hydrated?.sessions[appended.session.id]?.nodes[appended.node.id];

    expect(restoredNode?.attachedMentions?.[0]?.kind).toBe("clipboard");
    expect(restoredNode?.attachedMentions?.[0]?.secretsRedacted).toBe(true);
    expect(restoredNode?.attachedMentions?.[0]?.textContent).toContain("[REDACTED]");
    expect(restoredNode?.contextSource).toEqual({
      source: "clipboard",
      secretsRedacted: true,
      preview: "Token: [REDACTED] Hello world",
    });
  });
});

describe("Epic 49 — Selected PDF Annotations Bridge (FR-49.2)", () => {
  const sampleAnns: SelectedAnnotationSnapshot[] = [
    {
      annotationKey: "ANN1",
      annotationType: "highlight",
      text: "Client drift scales linearly with local epoch count E.",
      comment: "Compare with FedProx mu term",
      color: "#ffd400",
      pageNumber: 4,
      pageIndex: 3,
      itemKey: "PAPER1",
      attachmentKey: "ATT1",
    },
    {
      annotationKey: "ANN2",
      annotationType: "underline",
      text: "Communication rounds drop by 3.2x under sparse quantization.",
      color: "#5fb236",
      pageNumber: 7,
      pageIndex: 6,
      itemKey: "PAPER1",
      attachmentKey: "ATT1",
    },
  ];

  it("formats selected annotations with [p. N] citations, colors, and comments", () => {
    const line = formatSelectedAnnotationLine(sampleAnns[0]!);
    expect(line).toContain("[p. 4]");
    expect(line).toContain("#ffd400");
    expect(line).toContain("Client drift scales linearly");
    expect(line).toContain("Comment: Compare with FedProx mu term");

    const block = formatSelectedAnnotationsBlock(sampleAnns);
    expect(block.split("\n")).toHaveLength(2);
    expect(block).toContain("[p. 7]");
  });

  it("converts selected annotation snapshots into verifiable AttachedQuoteItem records", () => {
    const q1 = selectedAnnotationToQuoteItem(sampleAnns[0]!);
    expect(q1).toMatchObject({
      pageNumber: 4,
      itemKey: "PAPER1",
      sourceKind: "annotation",
      annotationKey: "ANN1",
      annotationColor: "#ffd400",
      annotationType: "highlight",
      comment: "Compare with FedProx mu term",
    });
    expect(q1?.text).toContain("Client drift scales linearly");
    expect(q1?.text).toContain("[Note: Compare with FedProx mu term]");
  });
});

describe("Epic 49 — Smart Context Fallback Cascade (FR-49.3)", () => {
  const sampleAnns: SelectedAnnotationSnapshot[] = [
    {
      annotationKey: "A1",
      annotationType: "highlight",
      text: "Selected highlight text on page 3.",
      pageNumber: 3,
      itemKey: "P1",
    },
  ];

  it("enforces exact priority order: explicit > note > pdf > annotations > lastReply > clipboard", () => {
    // 1. Explicit text always wins
    const r1 = resolveSmartContextFallback({
      cleanedUserInput: "Translate this custom sentence",
      noteSelection: "Note text",
      pdfSelection: "PDF text",
      selectedAnnotations: sampleAnns,
      lastReply: "Previous answer",
      clipboardText: "Clipboard text",
      allowClipboard: true,
    });
    expect(r1.source).toBe("explicit");
    expect(r1.usedFallback).toBe(false);

    // 1b. Explicit attachments also prevent fallback
    const r1b = resolveSmartContextFallback({
      cleanedUserInput: "",
      hasExplicitAttachments: true,
      noteSelection: "Note text",
    });
    expect(r1b.source).toBe("explicit");
    expect(r1b.usedFallback).toBe(false);

    // 2. Note selection beats PDF selection, annotations, last reply, clipboard
    const r2 = resolveSmartContextFallback({
      cleanedUserInput: "",
      noteSelection: "Draft paragraph in Better Notes",
      pdfSelection: "PDF selection text",
      selectedAnnotations: sampleAnns,
      lastReply: "Previous answer",
      clipboardText: "Clipboard text",
      allowClipboard: true,
    });
    expect(r2.source).toBe("note_selection");
    expect(r2.usedFallback).toBe(true);
    expect(r2.provenance?.source).toBe("note_selection");
    expect(r2.resolvedText).toBe("Draft paragraph in Better Notes");

    // 3. PDF selection beats selected annotations, last reply, clipboard
    const r3 = resolveSmartContextFallback({
      cleanedUserInput: "",
      pdfSelection: "Equation (4) defines the KL penalty.",
      pdfSelectionPageNumber: 5,
      selectedAnnotations: sampleAnns,
      lastReply: "Previous answer",
      clipboardText: "Clipboard text",
      allowClipboard: true,
    });
    expect(r3.source).toBe("pdf_selection");
    expect(r3.provenance?.pageNumber).toBe(5);
    expect(r3.promptInjectionBlock).toContain("(p. 5)");

    // 4. Selected annotations beat last reply and clipboard
    const r4 = resolveSmartContextFallback({
      cleanedUserInput: "",
      selectedAnnotations: sampleAnns,
      lastReply: "Previous answer",
      clipboardText: "Clipboard text",
      allowClipboard: true,
    });
    expect(r4.source).toBe("selected_annotations");
    expect(r4.provenance?.count).toBe(1);
    expect(r4.provenance?.pageNumber).toBe(3);
    expect(r4.resolvedText).toContain("[p. 3]");

    // 5. Previous assistant reply beats clipboard
    const r5 = resolveSmartContextFallback({
      cleanedUserInput: "",
      lastReply: "Here is the summary of Section 2.",
      clipboardText: "Clipboard text",
      allowClipboard: true,
    });
    expect(r5.source).toBe("last_reply");
    expect(r5.provenance?.source).toBe("last_reply");

    // 6. Clipboard is BLOCKED unless allowClipboard is explicitly true
    const r6Blocked = resolveSmartContextFallback({
      cleanedUserInput: "",
      clipboardText: "Secret clipboard note",
      allowClipboard: false,
    });
    expect(r6Blocked.source).toBe("explicit");
    expect(r6Blocked.usedFallback).toBe(false);

    // 6b. Clipboard succeeds when allowClipboard is true and scrubs secrets
    const r6Allowed = resolveSmartContextFallback({
      cleanedUserInput: "",
      clipboardText: "Explain this key error: Bearer sk-secret-abcdef123456",
      allowClipboard: true,
    });
    expect(r6Allowed.source).toBe("clipboard");
    expect(r6Allowed.usedFallback).toBe(true);
    expect(r6Allowed.provenance?.secretsRedacted).toBe(true);
    expect(r6Allowed.resolvedText).not.toContain("sk-secret-abcdef123456");
    expect(r6Allowed.resolvedText).toContain("[REDACTED]");
  });

  it("enables Smart Context Fallback on built-in utility skills and round-trips SKILL.md frontmatter", () => {
    const translate = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-translate");
    const polish = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-polish");
    const explain = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-explain");
    const askClip = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-ask-clipboard");
    const summarize = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-summarize");

    expect(getSmartFallbackPolicyForSkills([translate!])).toEqual({
      enabled: true,
      allowClipboard: false,
    });
    expect(getSmartFallbackPolicyForSkills([polish!])).toEqual({
      enabled: true,
      allowClipboard: false,
    });
    expect(getSmartFallbackPolicyForSkills([explain!])).toEqual({
      enabled: true,
      allowClipboard: false,
    });
    // `/ask-clipboard` embeds `{{clipboard}}` directly so prior replies never override clipboard
    expect(getSmartFallbackPolicyForSkills([askClip!])).toEqual({
      enabled: false,
      allowClipboard: false,
    });
    expect(askClip?.instructions).toContain("{{clipboard");
    expect(getSmartFallbackPolicyForSkills([summarize!])).toEqual({
      enabled: false,
      allowClipboard: false,
    });

    const md = serializeSkillToMarkdown({
      id: "custom-fb",
      name: "Quick Rewrite",
      slug: "quick-rewrite",
      trigger: "/quick-rewrite",
      description: "Rewrite active selection cleanly",
      category: "write",
      instructions: "Rewrite concisely: {{user_input}}",
      fallbackContext: true,
      fallbackAllowClipboard: true,
      enabled: true,
      source: "user",
      updatedAt: Date.now(),
    });
    expect(md).toContain("fallbackContext: true");
    expect(md).toContain("fallbackAllowClipboard: true");

    const parsed = parseSkillMarkdown(md);
    expect(parsed.fallbackContext).toBe(true);
    expect(parsed.fallbackAllowClipboard).toBe(true);
  });
});
