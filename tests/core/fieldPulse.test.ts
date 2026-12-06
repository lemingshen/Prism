import { describe, expect, it } from "vitest";
import {
  buildCollectionFingerprints,
  buildFastLlmWhyItMattersPrompt,
  buildFeedbackEntryFromDigestItem,
  buildLibraryDeduplicationIndex,
  computeRocchioCentroid,
  DEFAULT_FIELD_PULSE_CONFIG,
  doesAuthorMatchTarget,
  hasPublicPaperIdentifier,
  isWeeklyAutoCheckDue,
  mergeRawCandidates,
  parseFastLlmWhyItMattersResponse,
  rankFieldPulseCandidates,
  rerankDigestOffline,
  sanitizeFieldPulseCache,
  sanitizeFieldPulseConfig,
  summarizeTasteMemory,
  type FieldPulseLibraryPaperInput,
  type RawFieldPulseCandidate,
} from "../../src/core/fieldPulse";
import type {
  FieldPulseConfig,
  FieldPulseDigestRun,
  FieldPulseFeedbackEntry,
  PrivacyGuardConfig,
} from "../../src/core/types";

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0); // 2026-12-06

describe("Epic 29 — Weekly Field Pulse pure-TS engine", () => {
  it("defaults autoCheckEnabled to strictly false and enforces safe config bounds", () => {
    expect(DEFAULT_FIELD_PULSE_CONFIG.autoCheckEnabled).toBe(false);
    const clean = sanitizeFieldPulseConfig({
      watchedCollectionKeys: ["C1", "C2", "C3", "C4", "C5", "C6", "C1"],
      lookbackDays: 99,
      autoCheckIntervalDays: 99,
      enabledSources: ["arxiv", "invalid_source"],
      personalization: {
        focusPreset: "custom",
        weights: { topicSemantic: 150, citationLink: -10, authorVenue: 20, recencyImpact: 10 },
        boostTopics: ["LoRA", "lora", "  Speculative Decoding  "],
        maxDigestItems: 999,
      },
    });
    expect(clean.watchedCollectionKeys).toEqual(["C1", "C2", "C3", "C4", "C5"]);
    expect(clean.lookbackDays).toBe(14);
    expect(clean.autoCheckIntervalDays).toBe(7);
    expect(clean.enabledSources).toEqual(["arxiv"]);
    expect(clean.autoCheckEnabled).toBe(false);
    expect(clean.personalization.weights.topicSemantic).toBe(100);
    expect(clean.personalization.weights.citationLink).toBe(0);
    expect(clean.personalization.boostTopics).toEqual(["LoRA", "Speculative Decoding"]);
    expect(clean.personalization.maxDigestItems).toBe(50);
  });

  it("strictly excludes privacy-protected collections, subcollections, protected-tag items, and unpublished drafts from outward queries (FR-29.1)", () => {
    const privacyConfig: PrivacyGuardConfig = {
      enabled: true,
      protectedTags: ["confidential", "unpublished"],
      protectedCollectionKeys: ["SECRET_PARENT"],
      blockCloudEmbeddings: true,
    };

    const allCollections = [
      { key: "PUBLIC_ML", name: "Federated Learning", parentKey: null },
      { key: "SECRET_PARENT", name: "Stealth Patent", parentKey: null },
      { key: "SECRET_CHILD", name: "Stealth Benchmarks", parentKey: "SECRET_PARENT" },
    ];

    const publicItem: FieldPulseLibraryPaperInput = {
      itemKey: "ITEM_PUB",
      title: "Federated Learning under Heterogeneous Client Architectures",
      authors: ["Alice Zhang", "Bob Li"],
      year: 2025,
      venue: "ICML",
      abstractText: "We study heterogeneous client aggregation with convolutional weight compression.",
      tags: ["federated-learning"],
      collectionKeys: ["PUBLIC_ML"],
      doi: "10.1145/1234567.8901234",
      localHighlightsText: "private highlight secretphrasezxq should only stay local",
      annotationCount: 4,
      dateAddedMs: NOW - 10 * 86_400_000,
    };

    const protectedTagItem: FieldPulseLibraryPaperInput = {
      itemKey: "ITEM_CONF",
      title: "TopSecret QuantumCrypto Proprietary Algorithm",
      authors: ["Secret Author"],
      year: 2026,
      abstractText: "Proprietary internal benchmark quantumcrypto leak test.",
      tags: ["Confidential"],
      collectionKeys: ["PUBLIC_ML"],
      doi: "10.9999/secret.doi",
    };

    const unpublishedDraft: FieldPulseLibraryPaperInput = {
      itemKey: "ITEM_DRAFT",
      title: "UnpublishedDraftXyz Local Manuscript Without Identifiers",
      authors: ["Me"],
      year: 2026,
      abstractText: "UnpublishedDraftXyz private notes before submission.",
      tags: [],
      collectionKeys: ["PUBLIC_ML"],
      // No DOI, arXiv ID, PMID, or public URL!
    };

    const secretChildItem: FieldPulseLibraryPaperInput = {
      itemKey: "ITEM_SECRET_COL",
      title: "StealthSubcollectionPaper ExclusiveFormula",
      authors: ["Stealth Author"],
      year: 2026,
      doi: "10.9999/stealth.child",
      tags: [],
      collectionKeys: ["SECRET_CHILD"],
    };

    expect(hasPublicPaperIdentifier(publicItem)).toBe(true);
    expect(hasPublicPaperIdentifier(unpublishedDraft)).toBe(false);

    const fp = buildCollectionFingerprints({
      watchedCollections: [
        { key: "PUBLIC_ML", name: "Federated Learning", path: "Federated Learning" },
        { key: "SECRET_CHILD", name: "Stealth Benchmarks", path: "Stealth Patent / Stealth Benchmarks" },
      ],
      allCollections,
      itemsByCollection: {
        PUBLIC_ML: [publicItem, protectedTagItem, unpublishedDraft],
        SECRET_CHILD: [secretChildItem],
      },
      privacyConfig,
      nowMs: NOW,
    });

    // Nested child of protected collection must be excluded completely
    expect(fp.excludedProtectedCollections).toBe(1);
    expect(fp.excludedProtectedItems).toBe(1);
    expect(fp.excludedUnpublishedItems).toBe(1);
    expect(fp.profiles).toHaveLength(1);

    const mlProfile = fp.profiles[0]!;
    expect(mlProfile.fingerprint.publicItemsUsed).toBe(1);
    expect(mlProfile.fingerprint.seedWorks.map((s) => s.itemKey)).toEqual(["ITEM_PUB"]);

    // Verify ZERO leakage of protected tags, unpublished draft titles, or private highlights into outward publicQueries
    const joinedPublicQueries = mlProfile.fingerprint.publicQueries.join(" ").toLowerCase();
    expect(joinedPublicQueries).not.toContain("quantumcrypto");
    expect(joinedPublicQueries).not.toContain("unpublisheddraftxyz");
    expect(joinedPublicQueries).not.toContain("stealthsubcollectionpaper");
    expect(joinedPublicQueries).not.toContain("secretphrasezxq");
    expect(joinedPublicQueries).toContain("federated");

    // Local highlight term IS retained strictly in localTermWeights for offline re-ranking!
    expect(mlProfile.localTermWeights.has("secretphrasezxq")).toBe(true);
  });

  it("merges multi-source duplicates, deduplicates library papers, filters dismissed forever, and ranks personalized matches accurately", () => {
    const privacyConfig: PrivacyGuardConfig = {
      enabled: false,
      protectedTags: [],
      protectedCollectionKeys: [],
      blockCloudEmbeddings: true,
    };

    const seedItem: FieldPulseLibraryPaperInput = {
      itemKey: "SEED_1",
      title: "FedConv: Learning-on-Model for Heterogeneous Federated Clients",
      authors: ["Leming Shen", "Qiang Yang"],
      year: 2024,
      venue: "MobiSys",
      abstractText: "Heterogeneous federated learning via convolutional weight compression and dilation.",
      tags: ["federated-learning"],
      collectionKeys: ["COL_FL"],
      doi: "10.1145/3643832.3661875",
      tier1Vector: [1, 0, 0, 0],
    };

    const fp = buildCollectionFingerprints({
      watchedCollections: [{ key: "COL_FL", name: "Federated Learning", path: "Federated Learning" }],
      allCollections: [{ key: "COL_FL", name: "Federated Learning", parentKey: null }],
      itemsByCollection: { COL_FL: [seedItem] },
      privacyConfig,
      nowMs: NOW,
    });

    const candidates: RawFieldPulseCandidate[] = [
      // Duplicate across OpenAlex + arXiv that cites our library seed AND matches our followed author
      {
        title: "Adaptive Weight Dilation for Heterogeneous Federated Clients",
        authors: ["Kaiming He", "Jane Doe"],
        publishedDate: "2026-12-03",
        year: 2026,
        venue: "NeurIPS",
        abstractText: "Extends heterogeneous federated learning with adaptive convolutional weight compression.",
        url: "https://arxiv.org/abs/2612.01001",
        arxivId: "2612.01001",
        doi: "10.48550/arXiv.2612.01001",
        source: "openalex",
        citesLibraryPapers: [
          {
            itemKey: "SEED_1",
            title: seedItem.title,
            year: 2024,
            collectionKey: "COL_FL",
            collectionName: "Federated Learning",
          },
        ],
        candidateVector: [0.95, 0.31, 0, 0],
      },
      {
        title: "Adaptive Weight Dilation for Heterogeneous Federated Clients",
        authors: ["Kaiming He", "Jane Doe"],
        publishedDate: "2026-12-03",
        year: 2026,
        url: "https://arxiv.org/abs/2612.01001",
        openAccessPdfUrl: "https://arxiv.org/pdf/2612.01001.pdf",
        arxivId: "2612.01001",
        source: "arxiv",
      },
      // Already in user's Zotero library (must be deduplicated)
      {
        title: seedItem.title,
        authors: seedItem.authors,
        publishedDate: "2026-12-04",
        year: 2026,
        doi: "10.1145/3643832.3661875",
        url: "https://doi.org/10.1145/3643832.3661875",
        source: "openalex",
      },
      // Previously dismissed paper (must NEVER reappear!)
      {
        title: "Blockchain Federated Survey of Old Methods",
        authors: ["Random Author"],
        publishedDate: "2026-12-04",
        year: 2026,
        doi: "10.1000/dismissed.paper",
        url: "https://doi.org/10.1000/dismissed.paper",
        source: "openalex",
      },
      // Muted topic + low semantic match paper
      {
        title: "A Generic Blockchain Survey for Supply Chains",
        authors: ["Other Author"],
        publishedDate: "2026-12-05",
        year: 2026,
        abstractText: "A broad blockchain survey with no federated models.",
        url: "https://arxiv.org/abs/2612.02002",
        arxivId: "2612.02002",
        source: "arxiv",
        candidateVector: [0, 0, 0, 1],
      },
      // Outside 14-day lookback window
      {
        title: "Ancient Federated Paper From Last Year",
        authors: ["Old Author"],
        publishedDate: "2025-05-01",
        year: 2025,
        url: "https://arxiv.org/abs/2505.00001",
        arxivId: "2505.00001",
        source: "arxiv",
      },
    ];

    const merged = mergeRawCandidates(candidates);
    expect(merged.length).toBe(5); // 2 duplicate 2612.01001 entries merged into 1

    const libraryIndex = buildLibraryDeduplicationIndex([seedItem]);
    const dismissed: FieldPulseFeedbackEntry[] = [
      {
        paperId: "doi:10.1000/dismissed.paper",
        title: "Blockchain Federated Survey of Old Methods",
        doi: "10.1000/dismissed.paper",
        normalizedTitle: "blockchain federated survey of old methods",
        terms: ["blockchain", "survey"],
        authors: ["Random Author"],
        reason: "off_topic",
        timestamp: NOW - 86_400_000,
      },
    ];

    const config: FieldPulseConfig = {
      ...DEFAULT_FIELD_PULSE_CONFIG,
      watchedCollectionKeys: ["COL_FL"],
      lookbackDays: 14,
      personalization: {
        ...DEFAULT_FIELD_PULSE_CONFIG.personalization,
        focusPreset: "balanced",
        boostTopics: ["weight compression"],
        mutedTopics: ["blockchain"],
        followedAuthors: ["Kaiming He"],
        preferredVenues: ["NeurIPS"],
        preferOpenAccess: true,
      },
    };

    const result = rankFieldPulseCandidates({
      candidates,
      collectionProfiles: fp.profiles,
      config,
      libraryIndex,
      dismissedPapers: dismissed,
      positiveFeedback: [],
      bookmarkedPapers: [],
      nowMs: NOW,
    });

    expect(result.rankingMode).toBe("semantic_hybrid");
    expect(result.deduplicatedInLibrary).toBe(1);
    expect(result.filteredDismissed).toBe(1);
    expect(result.filteredOutsideWindow).toBe(1);
    expect(result.items).toHaveLength(2);

    const top = result.items[0]!;
    const bottom = result.items[1]!;
    expect(top.arxivId).toBe("2612.01001");
    expect(top.sources).toEqual(["openalex", "arxiv"]);
    expect(top.openAccessPdfUrl).toBe("https://arxiv.org/pdf/2612.01001.pdf");
    expect(top.relevanceScore).toBeGreaterThan(80);
    expect(top.relevanceScore).toBeGreaterThan(bottom.relevanceScore + 35);
    expect(top.citesLibraryPapers).toHaveLength(1);
    expect(top.whyItMatters).toContain("Cites your paper");
    expect(top.matchedBoostTopics).toContain("weight compression");
    expect(top.matchedAuthors).toContain("Kaiming He");
    expect(top.matchedVenue).toBe("NeurIPS");
    expect(top.scoreBreakdown.usedSemanticVector).toBe(true);
    // Dismissed paper never reappears
    expect(result.items.some((i) => i.doi === "10.1000/dismissed.paper")).toBe(false);
  });

  it("adapts Rocchio centroids & distinguishes 'off_topic' vs 'already_know' dismissals cleanly", () => {
    const adapted = computeRocchioCentroid([1, 0, 0], [0, 1, 0], [0, 0, 1], 0.3, 0.25);
    expect(adapted).toBeDefined();
    expect(adapted![0]!).toBeGreaterThan(0.85);
    expect(adapted![1]!).toBeGreaterThan(0.2); // Pulled toward positive
    expect(adapted![2]!).toBeLessThan(-0.15); // Repelled from negative

    const alreadyKnowDismiss: FieldPulseFeedbackEntry = {
      paperId: "arxiv:2612.09999",
      title: "Known Federated Learning Paper",
      normalizedTitle: "known federated learning paper",
      terms: ["federated", "heterogeneous"],
      authors: ["A"],
      reason: "already_know",
      timestamp: NOW,
    };
    const offTopicDismiss: FieldPulseFeedbackEntry = {
      paperId: "arxiv:2612.08888",
      title: "Unrelated Crypto Mining Paper",
      normalizedTitle: "unrelated crypto mining paper",
      terms: ["crypto", "mining"],
      authors: ["B"],
      reason: "off_topic",
      timestamp: NOW,
    };

    const summary = summarizeTasteMemory([], [alreadyKnowDismiss, offTopicDismiss], []);
    // "already_know" hides the paper WITHOUT adding its terms to learnedNegativeTerms!
    expect(summary.learnedNegativeTerms.some((t) => t.term === "federated")).toBe(false);
    expect(summary.learnedNegativeTerms.some((t) => t.term === "crypto")).toBe(true);

    // Offline reranking immediately removes newly dismissed items and updates likes
    const sampleDigest: FieldPulseDigestRun = {
      id: "run-1",
      generatedAt: NOW,
      lookbackDays: 14,
      rankingMode: "lexical_bm25",
      usedFastLlmSummaries: false,
      fingerprints: [],
      totalCandidatesFetched: 2,
      deduplicatedInLibrary: 0,
      filteredDismissed: 0,
      filteredOutsideWindow: 0,
      excludedProtectedCollections: 0,
      excludedProtectedItems: 0,
      excludedUnpublishedItems: 0,
      sourceStatuses: [],
      items: [
        {
          id: "arxiv:2612.08888",
          title: "Unrelated Crypto Mining Paper",
          authors: ["B"],
          url: "https://arxiv.org/abs/2612.08888",
          sources: ["arxiv"],
          relevanceScore: 55,
          scoreBreakdown: {
            topicSemantic: 40,
            citationLink: 0,
            authorVenue: 0,
            recencyImpact: 70,
            tasteAdjustment: 0,
            usedSemanticVector: false,
          },
          matchedCollectionKey: "COL_FL",
          matchedCollectionName: "FL",
          matchedCollectionKeys: ["COL_FL"],
          matchedKeywords: ["crypto"],
          matchedBoostTopics: [],
          matchedAuthors: [],
          citesLibraryPapers: [],
          whyItMatters: "Matches crypto",
          whyItMattersSource: "lexical",
          discoveredAt: NOW,
        },
      ],
    };

    const fb = buildFeedbackEntryFromDigestItem(sampleDigest.items[0]!, { reason: "off_topic" });
    const reranked = rerankDigestOffline(
      sampleDigest,
      DEFAULT_FIELD_PULSE_CONFIG,
      [fb],
      [],
      [],
    );
    expect(reranked.items).toHaveLength(0);
  });

  it("checks weekly auto-scheduler eligibility, cache sanitization, and Fast LLM summary parsing", () => {
    const offCfg = { ...DEFAULT_FIELD_PULSE_CONFIG, watchedCollectionKeys: ["C1"] };
    expect(isWeeklyAutoCheckDue(offCfg, undefined, NOW)).toBe(false);

    const onNoCols = { ...DEFAULT_FIELD_PULSE_CONFIG, autoCheckEnabled: true };
    expect(isWeeklyAutoCheckDue(onNoCols, undefined, NOW)).toBe(false);

    const onReady: FieldPulseConfig = {
      ...DEFAULT_FIELD_PULSE_CONFIG,
      watchedCollectionKeys: ["C1"],
      autoCheckEnabled: true,
      autoCheckIntervalDays: 7,
    };
    expect(isWeeklyAutoCheckDue(onReady, undefined, NOW)).toBe(true);
    expect(isWeeklyAutoCheckDue(onReady, NOW - 2 * 86_400_000, NOW)).toBe(false);
    expect(isWeeklyAutoCheckDue(onReady, NOW - 8 * 86_400_000, NOW)).toBe(true);

    const cleanCache = sanitizeFieldPulseCache({
      unreadCount: -5,
      dismissedPapers: [
        { paperId: "doi:10.1/a", title: "Paper A", terms: ["ml"], authors: [] },
        { paperId: "doi:10.1/a", title: "Duplicate", terms: [], authors: [] },
      ],
    });
    expect(cleanCache.unreadCount).toBe(0);
    expect(cleanCache.dismissedPapers).toHaveLength(1);

    const prompt = buildFastLlmWhyItMattersPrompt({ items: [], responseLanguageInstruction: "English" });
    expect(prompt.system).toContain("English");
    const parsed = parseFastLlmWhyItMattersResponse(
      '```json\n{"arxiv:2612.01001": "Extends your FedConv paper with faster dilation."}\n```',
    );
    expect(parsed["arxiv:2612.01001"]).toBe("Extends your FedConv paper with faster dilation.");
  });

  it("keeps offline reranking 100% idempotent (zero score drift) and fully reversible when toggling personalization controls", () => {
    const privacyConfig: PrivacyGuardConfig = {
      enabled: false,
      protectedTags: [],
      protectedCollectionKeys: [],
      blockCloudEmbeddings: true,
    };
    const fp = buildCollectionFingerprints({
      watchedCollections: [{ key: "COL_ML", name: "Systems ML", path: "Systems ML" }],
      allCollections: [{ key: "COL_ML", name: "Systems ML", parentKey: null }],
      itemsByCollection: {
        COL_ML: [
          {
            itemKey: "S1",
            title: "Speculative Decoding for Edge Transformers",
            authors: ["Alice Chen"],
            year: 2025,
            venue: "ICML",
            abstractText: "Fast speculative decoding on edge GPUs.",
            tags: ["speculative-decoding"],
            collectionKeys: ["COL_ML"],
            doi: "10.1000/spec.1",
            tier1Vector: [1, 0, 0, 0],
          },
        ],
      },
      privacyConfig,
      nowMs: NOW,
    });

    const baseCandidates: RawFieldPulseCandidate[] = [
      {
        title: "Quantized Speculative Decoding on Mobile Hardware",
        authors: ["Y. LeCun", "Bob Smith"],
        publishedDate: "2026-12-04",
        year: 2026,
        venue: "NeurIPS",
        abstractText: "Combines quantized KV caches with speculative decoding.",
        url: "https://arxiv.org/abs/2612.05555",
        openAccessPdfUrl: "https://arxiv.org/pdf/2612.05555.pdf",
        arxivId: "2612.05555",
        source: "arxiv",
      },
    ];

    const vecMap = new Map<string, number[]>([["arxiv:2612.05555", [0.92, 0.39, 0, 0]]]);
    const baseCfg: FieldPulseConfig = {
      ...DEFAULT_FIELD_PULSE_CONFIG,
      watchedCollectionKeys: ["COL_ML"],
    };

    const initialRank = rankFieldPulseCandidates({
      candidates: baseCandidates,
      collectionProfiles: fp.profiles,
      config: baseCfg,
      libraryIndex: buildLibraryDeduplicationIndex([]),
      dismissedPapers: [],
      positiveFeedback: [],
      bookmarkedPapers: [],
      candidateVectorsById: vecMap,
      nowMs: NOW,
    });
    expect(initialRank.rankingMode).toBe("semantic_hybrid");
    const item0 = initialRank.items[0]!;
    expect(item0.scoreBreakdown.usedSemanticVector).toBe(true);
    expect(item0.scoreBreakdown.baseTopicSemantic).toBeDefined();

    const digest: FieldPulseDigestRun = {
      id: "run-idempotent",
      generatedAt: NOW,
      lookbackDays: 14,
      rankingMode: initialRank.rankingMode,
      usedFastLlmSummaries: false,
      fingerprints: fp.profiles.map((p) => p.fingerprint),
      totalCandidatesFetched: 1,
      deduplicatedInLibrary: 0,
      filteredDismissed: 0,
      filteredOutsideWindow: 0,
      excludedProtectedCollections: 0,
      excludedProtectedItems: 0,
      excludedUnpublishedItems: 0,
      sourceStatuses: [],
      items: initialRank.items,
    };

    // Apply strong personalization modifiers repeatedly — must NEVER drift!
    const boostedCfg: FieldPulseConfig = {
      ...baseCfg,
      personalization: {
        ...baseCfg.personalization,
        boostTopics: ["quantized"],
        followedAuthors: ["Yann LeCun"],
        preferredVenues: ["NeurIPS"],
        preferOpenAccess: true,
        useResearchPersona: true,
      },
    };
    const pass1 = rerankDigestOffline(digest, boostedCfg, [], [], [], ["mobile"]);
    const pass2 = rerankDigestOffline(pass1, boostedCfg, [], [], [], ["mobile"]);
    const pass3 = rerankDigestOffline(pass2, boostedCfg, [], [], [], ["mobile"]);

    expect(pass1.items[0]!.relevanceScore).toBeGreaterThan(item0.relevanceScore);
    expect(pass1.items[0]!.matchedAuthors).toContain("Y. LeCun");
    expect(pass2.items[0]!.scoreBreakdown).toEqual(pass1.items[0]!.scoreBreakdown);
    expect(pass3.items[0]!.relevanceScore).toBe(pass1.items[0]!.relevanceScore);

    // Removing all modifiers must restore the EXACT initial baseline scores!
    const restored = rerankDigestOffline(pass3, baseCfg, [], [], [], []);
    expect(restored.items[0]!.scoreBreakdown.topicSemantic).toBe(item0.scoreBreakdown.topicSemantic);
    expect(restored.items[0]!.scoreBreakdown.authorVenue).toBe(item0.scoreBreakdown.authorVenue);
    expect(restored.items[0]!.scoreBreakdown.recencyImpact).toBe(item0.scoreBreakdown.recencyImpact);
    expect(restored.items[0]!.relevanceScore).toBe(item0.relevanceScore);
    expect(restored.items[0]!.matchedAuthors).toEqual([]);
    expect(restored.items[0]!.matchedVenue).toBeUndefined();
  });

  it("matches followed authors accurately across initials while rejecting distinct first names", () => {
    expect(doesAuthorMatchTarget("Yann LeCun", "Yann LeCun")).toBe(true);
    expect(doesAuthorMatchTarget("Y. LeCun", "Yann LeCun")).toBe(true);
    expect(doesAuthorMatchTarget("LeCun, Yann", "Yann LeCun")).toBe(true);
    expect(doesAuthorMatchTarget("Geoffrey Hinton", "Hinton")).toBe(true);
    expect(doesAuthorMatchTarget("Marie LeCun", "Yann LeCun")).toBe(false);
    expect(doesAuthorMatchTarget("Ming Zhang", "Wei Zhang")).toBe(false);
  });
});
