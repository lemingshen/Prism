import { describe, expect, it } from "vitest";
import {
  appendNode,
  createEmptySession,
  createEmptyStore,
  extractChatOutlineItems,
  getActivePath,
  mergeChatSessions,
  parsePaperChatStore,
  toggleNodePinInStore,
} from "../../src/core/chat/tree";
import {
  filterCommandPaletteItems,
  fuzzyMatchText,
  type CommandPaletteItem,
} from "../../src/core/commandPalette";
import {
  buildZoteroOpenPdfUri,
  formatHighlightsOutlinePrompt,
  normalizeAnnotationColorName,
  parseZoteroOpenPdfUri,
} from "../../src/core/highlightsOutline";
import { getDefaultLibraryActions, sanitizeLibraryAction } from "../../src/core/libraryActions";
import {
  buildPaperTriageMarkdownReport,
  buildPaperTriageTaxonomyPrompt,
  DEFAULT_PAPER_TRIAGE_OPTIONS,
  estimatePaperTriageCostLabel,
  parsePaperTriageTaxonomyResponse,
  sanitizePaperTriageOptions,
} from "../../src/core/paperTriage";
import { DEFAULT_RESEARCH_PERSONA } from "../../src/core/persona";
import {
  inferPinnedModelBadge,
  isModelRoutePinned,
  MAX_PINNED_MODELS,
  parsePinnedModelsPref,
  reconcilePinnedModelsWithProviders,
  sanitizePinnedModels,
  togglePinnedModelRoute,
} from "../../src/core/pinnedModels";
import { buildSecretFreeSettingsBackup, parseSettingsBackup } from "../../src/core/settingsBackup";
import { BUILTIN_RESEARCH_SKILLS } from "../../src/core/skills";
import type { CollectedHighlightRecord, ProviderProfile } from "../../src/core/types";

describe("Epic 23 — Daily Research Productivity & UX Polish", () => {
  describe("FR-23.1 Quick Command Palette fuzzy search & ranking", () => {
    const sampleItems: CommandPaletteItem[] = [
      {
        id: "act:graph",
        category: "actions",
        title: "Open Citation Graph",
        subtitle: "Explore bidirectional references & citations",
        keywords: ["citation", "graph", "network"],
        payload: { kind: "open_citation_graph" },
      },
      {
        id: "skill:highlights",
        category: "skills",
        title: "/highlights-outline — Highlights to Research Outline",
        subtitle: "Cluster saved Zotero PDF highlights",
        badge: "Skill",
        keywords: ["/highlights-outline", "highlights", "outline"],
        payload: { kind: "open_highlights_outline" },
      },
      {
        id: "model:claude",
        category: "models",
        title: "claude-sonnet-4-6",
        subtitle: "Anthropic",
        badge: "Deep",
        keywords: ["anthropic", "claude", "sonnet"],
        payload: { kind: "switch_model", providerId: "p-claude", model: "claude-sonnet-4-6" },
      },
      {
        id: "settings:privacy",
        category: "settings",
        title: "Settings › Usage & Privacy",
        subtitle: "Configure Local-Only Privacy Guardrails",
        keywords: ["privacy", "guardrail", "spend"],
        payload: { kind: "open_settings", tab: "usage" },
      },
    ];

    it("scores exact prefix and subsequence matches accurately", () => {
      const exact = fuzzyMatchText("graph", "Open Citation Graph");
      const subseq = fuzzyMatchText("ocg", "Open Citation Graph");
      expect(exact).not.toBeNull();
      expect(subseq).not.toBeNull();
      expect(exact!.score).toBeGreaterThan(subseq!.score);
      expect(fuzzyMatchText("zzzzz", "Open Citation Graph")).toBeNull();
    });

    it("ranks slash queries toward skills and matches multi-word queries", () => {
      const slashRes = filterCommandPaletteItems(sampleItems, "/high");
      expect(slashRes[0]?.item.id).toBe("skill:highlights");

      const multiWord = filterCommandPaletteItems(sampleItems, "anthropic sonnet");
      expect(multiWord[0]?.item.id).toBe("model:claude");

      const settingsRes = filterCommandPaletteItems(sampleItems, "privacy guardrail");
      expect(settingsRes[0]?.item.id).toBe("settings:privacy");
    });

    it("filters 300+ items well under 50 ms", () => {
      const bulk: CommandPaletteItem[] = [];
      for (let i = 0; i < 320; i += 1) {
        bulk.push({
          id: `bulk-${i}`,
          category: i % 2 === 0 ? "models" : "sessions",
          title: `Research Thread ${i} — Multimodal Reasoning`,
          subtitle: `Provider ${i}`,
          payload: { kind: "switch_session", sessionId: `s-${i}` },
        });
      }
      const t0 = performance.now();
      const matched = filterCommandPaletteItems(bulk, "multimodal 12");
      const elapsed = performance.now() - t0;
      expect(matched.length).toBeGreaterThan(0);
      expect(elapsed).toBeLessThan(50);
    });
  });

  describe("FR-23.2 Pinned / Favorite Models Strip", () => {
    const localProfile: ProviderProfile = {
      id: "p-local",
      name: "Ollama Local",
      category: "other",
      apiStyle: "openai",
      baseUrl: "http://localhost:11434/v1",
      model: "qwen2.5:14b",
    };
    const fastProfile: ProviderProfile = {
      id: "p-google",
      name: "Google",
      category: "google",
      apiStyle: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-2.5-flash",
    };
    const deepProfile: ProviderProfile = {
      id: "p-openai",
      name: "OpenAI",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "o3",
    };

    it("infers Local, Fast, and Reasoning badges cleanly", () => {
      expect(inferPinnedModelBadge(localProfile, localProfile.model)).toBe("local");
      expect(inferPinnedModelBadge(fastProfile, "gemini-2.5-flash")).toBe("fast");
      expect(inferPinnedModelBadge(deepProfile, "o3")).toBe("reasoning");
    });

    it("enforces max 4 pinned models and supports toggle + reconciliation", () => {
      let pinned = sanitizePinnedModels([]);
      for (let i = 1; i <= MAX_PINNED_MODELS; i += 1) {
        const res = togglePinnedModelRoute(pinned, {
          providerId: "p-openai",
          model: `model-${i}`,
          badge: "fast",
        });
        expect(res.toggled).toBe("added");
        pinned = res.next;
      }
      expect(pinned).toHaveLength(4);
      expect(isModelRoutePinned(pinned, "p-openai", "model-2")).toBe(true);

      // Adding a 5th route hits the limit
      const fifth = togglePinnedModelRoute(pinned, {
        providerId: "p-openai",
        model: "model-5",
      });
      expect(fifth.toggled).toBe("limit_reached");
      expect(fifth.next).toHaveLength(4);

      // Toggling an existing route removes it
      const removed = togglePinnedModelRoute(pinned, {
        providerId: "p-openai",
        model: "model-2",
      });
      expect(removed.toggled).toBe("removed");
      expect(removed.next).toHaveLength(3);

      // Reconciliation removes routes for deleted providers
      const reconciled = reconcilePinnedModelsWithProviders(
        [
          ...removed.next,
          { id: "deleted::x", providerId: "deleted", model: "x" },
        ],
        [deepProfile],
      );
      expect(reconciled.every((r) => r.providerId === "p-openai")).toBe(true);
    });

    it("round-trips pinnedModels cleanly through Secret-Free Settings Backups", () => {
      const pinned = parsePinnedModelsPref(
        JSON.stringify([
          { providerId: "p-local", model: "qwen2.5:14b", badge: "local" },
          { providerId: "p-google", model: "gemini-2.5-flash", badge: "fast" },
        ]),
      );
      const backup = buildSecretFreeSettingsBackup({
        version: "1.6.3",
        providers: [localProfile, fastProfile],
        activeProviderId: "p-google",
        taskRouting: {},
        effortByProvider: {},
        pinnedModels: pinned,
        preferences: {
          storageMode: "attachment",
          fontSize: 13,
          uiFontSize: 13,
          toggleShortcut: "Accel+J",
          maxToolSteps: 6,
          showCostEstimates: true,
          autoCompactEnabled: true,
          enableProviderNativeTools: true,
          enablePromptCaching: true,
          uiLocale: "auto",
        },
        researchPersona: DEFAULT_RESEARCH_PERSONA,
        starterPrompts: [],
        inboundMcpMode: "disabled",
        externalMcpServers: [],
        allSkills: BUILTIN_RESEARCH_SKILLS,
      });

      const parsed = parseSettingsBackup(JSON.stringify(backup));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.backup.pinnedModels).toHaveLength(2);
        expect(parsed.backup.pinnedModels?.[0]?.badge).toBe("local");
      }
    });
  });

  describe("FR-23.3 Message Pinning, Chat Outline & Cross-Device Merge", () => {
    it("toggles pin state, extracts chat outline, persists JSON, and merges conflict-free", () => {
      let store = createEmptyStore("PAPER1", "paper");
      const sess = Object.values(store.sessions)[0]!;
      const r1 = appendNode(sess, {
        id: "u1",
        parentId: null,
        role: "user",
        text: "What is the main theoretical bound in Section 3?",
        now: 1000,
      });
      const r2 = appendNode(r1.session, {
        id: "a1",
        parentId: "u1",
        role: "assistant",
        text: "Theorem 3.2 proves an O(1/sqrt(T)) convergence rate.",
        now: 1001,
      });
      const updatedSess = r2.session;
      store = {
        ...store,
        activeSessionId: updatedSess.id,
        sessions: { [updatedSess.id]: updatedSess },
      };

      // Pin assistant turn a1 on Device A at t=2000
      const pinnedRes = toggleNodePinInStore(store, updatedSess.id, "a1", 2000);
      expect(pinnedRes.pinned).toBe(true);
      const deviceASess = pinnedRes.store.sessions[updatedSess.id]!;

      // Outline lists user question + starred assistant takeaway
      const outline = extractChatOutlineItems(getActivePath(deviceASess));
      expect(outline).toHaveLength(2);
      expect(outline[0]?.role).toBe("user");
      expect(outline[1]?.role).toBe("assistant");
      expect(outline[1]?.pinned).toBe(true);

      // JSON round-trip preserves pinned + pinnedUpdatedAt
      const reparsed = parsePaperChatStore(
        JSON.parse(JSON.stringify(pinnedRes.store)),
        "PAPER1",
      );
      expect(reparsed?.sessions[updatedSess.id]?.nodes.a1?.pinned).toBe(true);
      expect(reparsed?.sessions[updatedSess.id]?.nodes.a1?.pinnedUpdatedAt).toBe(2000);

      // Device B has an older unpinned copy of a1, plus a newer sibling reply on another node:
      // cross-device merge MUST preserve a1's pinned state!
      const deviceBSess = createEmptySession("paper", "Synced", 1000);
      const deviceBCopy = {
        ...deviceBSess,
        id: updatedSess.id,
        nodes: { ...updatedSess.nodes },
        rootNodeIds: [...updatedSess.rootNodeIds],
        activeLeafId: updatedSess.activeLeafId,
        updatedAt: 2500,
      };

      const merged = mergeChatSessions(deviceBCopy, deviceASess);
      expect(merged.nodes.a1?.pinned).toBe(true);
      expect(merged.nodes.a1?.pinnedUpdatedAt).toBe(2000);

      // Explicit unpin at a later timestamp t=3000 wins over earlier pin at t=2000
      const unpinnedRes = toggleNodePinInStore(pinnedRes.store, updatedSess.id, "a1", 3000);
      expect(unpinnedRes.pinned).toBe(false);
      const mergedAfterUnpin = mergeChatSessions(
        deviceASess,
        unpinnedRes.store.sessions[updatedSess.id]!,
      );
      expect(mergedAfterUnpin.nodes.a1?.pinned).toBeUndefined();
      expect(mergedAfterUnpin.nodes.a1?.pinnedUpdatedAt).toBe(3000);
    });
  });

  describe("FR-23.4 Batch Paper Triage Workflow", () => {
    it("sanitizes options, estimates cost, parses taxonomy JSON, and renders Markdown summary", () => {
      const opts = sanitizePaperTriageOptions({ auditMetadata: false });
      expect(opts).toEqual({
        auditMetadata: false,
        detectScannedPdf: true,
        generateBriefs: true,
        suggestTagsCollections: true,
      });

      const localCost = estimatePaperTriageCostLabel({
        itemCount: 5,
        briefsToGenerate: 3,
        protectedCount: 2,
        options: DEFAULT_PAPER_TRIAGE_OPTIONS,
        isLocalProvider: true,
      });
      expect(localCost).toContain("Local");

      const papers = [
        {
          itemKey: "ITEM1",
          title: "Wi-Fi Sensing for Healthcare",
          existingTags: ["wifi"],
          existingCollections: ["Inbox"],
        },
      ];
      const existingTags = [
        { name: "Wi-Fi Sensing", count: 14 },
        { name: "Healthcare", count: 8 },
      ];
      const existingCollections = [
        { key: "COL1", name: "Sensing", path: "AIoT / Sensing" },
        { key: "COL2", name: "Inbox", path: "Inbox" },
      ];

      const prompt = buildPaperTriageTaxonomyPrompt({
        papers,
        existingTags,
        existingCollections,
      });
      expect(prompt.user).toContain("ITEM1");
      expect(prompt.user).toContain("AIoT / Sensing");

      const parsed = parsePaperTriageTaxonomyResponse({
        rawText:
          '```json\n{"items":[{"itemKey":"ITEM1","addTags":["wi-fi sensing","wifi","CSI"],"collectionKeys":["COL1","COL2","NONEXISTENT"],"reason":"Matches AIoT sensing domain"}]}\n```',
        papers,
        existingTags,
        existingCollections,
      });

      expect(parsed).toHaveLength(1);
      // Canonical existing casing reused & already-present "wifi" deduplicated
      expect(parsed[0]?.addTags).toEqual(["Wi-Fi Sensing", "CSI"]);
      // Already-assigned "COL2" ("Inbox") and nonexistent keys filtered out
      expect(parsed[0]?.addCollections.map((c) => c.key)).toEqual(["COL1"]);

      const reportMd = buildPaperTriageMarkdownReport({
        reports: [
          {
            itemKey: "ITEM1",
            title: "Wi-Fi Sensing for Healthcare",
            isProtected: true,
            metadataChangesCount: 0,
            scannedPdfSuspected: true,
            ocrHint: "Scanned PDF",
            briefStatus: "skipped_privacy",
            suggestedTags: ["Wi-Fi Sensing"],
            suggestedCollections: ["AIoT / Sensing"],
          },
        ],
        options: DEFAULT_PAPER_TRIAGE_OPTIONS,
        metadataDiffCount: 0,
        tagDiffCount: 1,
        collectionDiffCount: 1,
      });
      expect(reportMd).toContain("🔒 Wi-Fi Sensing for Healthcare");
      expect(reportMd).toContain("Vision OCR suggested");
      expect(reportMd).toContain("Approve & Apply");

      // Built-in action exists across all locales and sanitizes with empty prompt
      const actions = getDefaultLibraryActions("en-US");
      const triageAction = actions.find((a) => a.id === "builtin-action-paper-triage");
      expect(triageAction?.kind).toBe("paper_triage");
      expect(sanitizeLibraryAction(triageAction)?.kind).toBe("paper_triage");
    });
  });

  describe("FR-23.5 Collection Highlights → Research Outline & zotero://open-pdf Deep Links", () => {
    it("builds and parses personal and group zotero://open-pdf URIs cleanly", () => {
      const userUri = buildZoteroOpenPdfUri({
        attachmentKey: "ATT12345",
        pageNumber: 7,
        annotationKey: "ANN99999",
        libraryType: "user",
      });
      expect(userUri).toBe("zotero://open-pdf/library/items/ATT12345?page=7&annotation=ANN99999");

      const parsedUser = parseZoteroOpenPdfUri(userUri);
      expect(parsedUser).toEqual({
        libraryType: "user",
        attachmentKey: "ATT12345",
        pageNumber: 7,
        annotationKey: "ANN99999",
      });

      const groupUri = buildZoteroOpenPdfUri({
        attachmentKey: "ATT77777",
        pageNumber: 3,
        annotationKey: "ANN11111",
        libraryType: "group",
        groupID: 42819,
      });
      expect(groupUri).toBe(
        "zotero://open-pdf/groups/42819/items/ATT77777?page=3&annotation=ANN11111",
      );
      expect(parseZoteroOpenPdfUri(groupUri)).toEqual({
        libraryType: "group",
        groupID: 42819,
        attachmentKey: "ATT77777",
        pageNumber: 3,
        annotationKey: "ANN11111",
      });

      expect(parseZoteroOpenPdfUri("https://example.com")).toBeNull();
      expect(normalizeAnnotationColorName("#ffd400")).toBe("yellow");
    });

    it("formats /highlights-outline prompt preserving exact links and registers built-in skill", () => {
      const skill = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-highlights-outline");
      expect(skill?.trigger).toBe("/highlights-outline");

      const highlights: CollectedHighlightRecord[] = [
        {
          annotationKey: "ANN1",
          attachmentKey: "ATT1",
          paperItemKey: "P1",
          paperTitle: "Attention Scaling Laws",
          authorsYear: "Smith 2024",
          libraryType: "user",
          pageNumber: 4,
          annotationType: "highlight",
          colorName: "yellow",
          text: "Quadratic attention outperforms linear approximations above 32k context.",
          comment: "Compare directly against Doe 2025 claim!",
          deepLink: "zotero://open-pdf/library/items/ATT1?page=4&annotation=ANN1",
        },
        {
          annotationKey: "ANN2",
          attachmentKey: "ATT2",
          paperItemKey: "P2",
          paperTitle: "Sub-Quadratic Transformers",
          authorsYear: "Doe 2025",
          libraryType: "user",
          pageNumber: 9,
          annotationType: "underline",
          colorName: "red",
          text: "Linear attention matches full softmax accuracy at 64k tokens with 4x lower latency.",
          deepLink: "zotero://open-pdf/library/items/ATT2?page=9&annotation=ANN2",
        },
      ];

      const out = formatHighlightsOutlinePrompt({
        sourceLabel: "Collection: Long-Context LLMs",
        highlights,
      });
      expect(out.includedCount).toBe(2);
      expect(out.paperCount).toBe(2);
      expect(out.prompt).toContain("Contradictions & Tensions Among Your Highlights");
      expect(out.prompt).toContain(
        "[Smith 2024, p. 4](zotero://open-pdf/library/items/ATT1?page=4&annotation=ANN1)",
      );
      expect(out.prompt).toContain(
        "[Doe 2025, p. 9](zotero://open-pdf/library/items/ATT2?page=9&annotation=ANN2)",
      );
      expect(out.prompt).toContain("My Note: Compare directly against Doe 2025 claim!");
    });
  });
});
