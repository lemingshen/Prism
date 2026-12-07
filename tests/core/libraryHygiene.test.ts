import { describe, expect, it } from "vitest";
import { exportSessionToMarkdown } from "../../src/core/chat/serialization";
import {
  appendNode,
  buildLlmHistoryFromPath,
  createEmptySession,
  createEmptyStore,
  extractChatOutlineItems,
  mergePaperChatStores,
  parsePaperChatStore,
  sanitizeStoreForPersistence,
} from "../../src/core/chat/tree";
import {
  buildPreprintUpgradeDiff,
  classifyPreprintLookupEligibility,
  computeAuthorOverlap,
  computeTitleSimilarity,
  detectPreprintInfo,
  estimateReadingTimeFromPdfStats,
  exportPreprintUpgradesToMarkdown,
  exportReadingQueueToMarkdown,
  extractArxivId,
  findDuplicatePublishedLibraryItem,
  pickBestPublishedCandidate,
  rankSmartReadingQueue,
  sanitizePreprintUpgradePayload,
  sanitizeReadingQueuePayload,
  verifyPublishedVenueCandidate,
  type HygieneItemSnapshot,
  type PublishedVenueCandidate,
} from "../../src/core/libraryHygiene";
import type { PreprintUpgradePayload, ReadingQueuePayload } from "../../src/core/types";

const ARXIV_PREPRINT: HygieneItemSnapshot = {
  itemKey: "ITEM_ARXIV_1",
  attachmentKey: "ATT_1",
  libraryID: 1,
  itemType: "preprint",
  title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
  authors: ["Leming Shen", "Qiang Yang", "Kaiyan Cui", "Yuanqing Zheng"],
  authorsYear: "Shen et al., 2024",
  year: "2024",
  url: "https://arxiv.org/abs/2405.12345",
  extra: "arXiv:2405.12345 [cs.LG]",
  venue: "arXiv",
  attachmentCount: 1,
  annotationCount: 6,
};

const BIORXIV_PREPRINT: HygieneItemSnapshot = {
  itemKey: "ITEM_BIO_1",
  libraryID: 1,
  itemType: "journalArticle",
  title: "Single-Cell Spatial Mapping of Cortical Circuits Across Development",
  authors: ["Elena Vance", "Marcus Chen"],
  authorsYear: "Vance & Chen, 2023",
  year: "2023",
  doi: "10.1101/2023.09.12.557123",
  venue: "bioRxiv",
};

const PRIVATE_DRAFT: HygieneItemSnapshot = {
  itemKey: "ITEM_DRAFT_1",
  libraryID: 1,
  itemType: "manuscript",
  title: "Confidential Internal Draft on Next-Gen Optical Interconnects",
  authors: ["Alice Researcher"],
  authorsYear: "Researcher, 2026",
  year: "2026",
  tags: ["draft"],
};

const PROTECTED_PREPRINT: HygieneItemSnapshot = {
  ...ARXIV_PREPRINT,
  itemKey: "ITEM_PRIV_1",
  isPrivacyProtected: true,
};

const PUBLISHED_ITEM: HygieneItemSnapshot = {
  itemKey: "ITEM_PUB_1",
  libraryID: 1,
  itemType: "conferencePaper",
  title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
  authors: ["Leming Shen", "Qiang Yang", "Kaiyan Cui", "Yuanqing Zheng"],
  authorsYear: "Shen et al., 2024",
  year: "2024",
  doi: "10.1145/3643832.3661874",
  venue: "ACM MobiSys 2024",
  attachmentCount: 2,
  annotationCount: 12,
};

describe("Epic 40: Preprint -> Published Venue Upgrade Detector & Smart Reading Queue", () => {
  it("detects arXiv, bioRxiv, medRxiv, SSRN, and generic preprints and extracts arXiv IDs", () => {
    expect(extractArxivId({ url: "https://arxiv.org/pdf/2405.12345v2.pdf" })).toBe("2405.12345");
    expect(extractArxivId({ doi: "10.48550/arXiv.2310.06825" })).toBe("2310.06825");

    const arx = detectPreprintInfo(ARXIV_PREPRINT);
    expect(arx.isPreprint).toBe(true);
    expect(arx.server).toBe("arxiv");
    expect(arx.arxivId).toBe("2405.12345");

    const bio = detectPreprintInfo(BIORXIV_PREPRINT);
    expect(bio.isPreprint).toBe(true);
    expect(bio.server).toBe("biorxiv");

    const pub = detectPreprintInfo(PUBLISHED_ITEM);
    expect(pub.isPreprint).toBe(false);
  });

  it("strictly excludes Privacy-Guardrail-protected items and unpublished drafts without public IDs (FR-40.3)", () => {
    const privGate = classifyPreprintLookupEligibility(PROTECTED_PREPRINT);
    expect(privGate.eligible).toBe(false);
    if (!privGate.eligible) expect(privGate.status).toBe("excluded_protected");

    const draftGate = classifyPreprintLookupEligibility(PRIVATE_DRAFT);
    expect(draftGate.eligible).toBe(false);
    if (!draftGate.eligible) expect(draftGate.status).toBe("excluded_unpublished_draft");

    const pubGate = classifyPreprintLookupEligibility(PUBLISHED_ITEM);
    expect(pubGate.eligible).toBe(false);
    if (!pubGate.eligible) expect(pubGate.status).toBe("already_published");

    const okGate = classifyPreprintLookupEligibility(ARXIV_PREPRINT);
    expect(okGate.eligible).toBe(true);
  });

  it("strictly verifies true published matches and rejects false positives (wrong authors, <0.90 title, preprint server, bad year)", () => {
    expect(computeTitleSimilarity(ARXIV_PREPRINT.title, ARXIV_PREPRINT.title)).toBe(1);
    expect(
      computeTitleSimilarity(
        "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
        "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Learning Systems in Edge Networks",
      ),
    ).toBeLessThan(0.9);
    expect(computeAuthorOverlap(["Leming Shen", "Qiang Yang"], ["John Smith", "Jane Doe"]).valid).toBe(
      false,
    );

    const validMatch: PublishedVenueCandidate = {
      source: "crossref",
      title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
      authors: ["Leming Shen", "Qiang Yang", "Kaiyan Cui", "Yuanqing Zheng"],
      venue: "Proceedings of the 22nd Annual International Conference on Mobile Systems (MobiSys)",
      itemType: "conferencePaper",
      year: "2024",
      doi: "10.1145/3643832.3661874",
      pages: "398-411",
      oaPdfUrl: "https://example.org/fedconv-camera-ready.pdf",
    };

    const wrongAuthorsCandidate: PublishedVenueCandidate = {
      ...validMatch,
      authors: ["Completely Different", "Another Person"],
    };

    const looseTitleCandidate: PublishedVenueCandidate = {
      ...validMatch,
      title: "Federated Learning on Heterogeneous Edge Devices: A Survey",
    };

    const preprintServerCandidate: PublishedVenueCandidate = {
      ...validMatch,
      venue: "CoRR (arXiv)",
      doi: "10.48550/arXiv.2405.12345",
    };

    const anachronisticYearCandidate: PublishedVenueCandidate = {
      ...validMatch,
      year: "2019",
    };

    expect(verifyPublishedVenueCandidate(ARXIV_PREPRINT, wrongAuthorsCandidate, 2026)).toBeNull();
    expect(verifyPublishedVenueCandidate(ARXIV_PREPRINT, looseTitleCandidate, 2026)).toBeNull();
    expect(verifyPublishedVenueCandidate(ARXIV_PREPRINT, preprintServerCandidate, 2026)).toBeNull();
    expect(verifyPublishedVenueCandidate(ARXIV_PREPRINT, anachronisticYearCandidate, 2026)).toBeNull();

    const verified = pickBestPublishedCandidate(
      ARXIV_PREPRINT,
      [wrongAuthorsCandidate, looseTitleCandidate, preprintServerCandidate, validMatch],
      2026,
    );
    expect(verified).not.toBeNull();
    expect(verified?.candidate.doi).toBe("10.1145/3643832.3661874");
    expect(verified?.titleSimilarity).toBeGreaterThanOrEqual(0.9);

    // Non-destructive metadata diff preserves arXiv provenance in extra & upgrades itemType
    const diff = buildPreprintUpgradeDiff(
      { ...ARXIV_PREPRINT, extra: "Citation Key: shen2024fedconv" },
      verified!,
      "2405.12345",
    );
    expect(diff.itemType).toBe("conferencePaper");
    expect(diff.proposedFields.DOI).toBe("10.1145/3643832.3661874");
    expect(diff.proposedFields.proceedingsTitle).toContain("MobiSys");
    expect(diff.proposedFields.extra).toContain("Citation Key: shen2024fedconv");
    expect(diff.proposedFields.extra).toContain("arXiv: 2405.12345");

    // Duplicate published item already in library is flagged cleanly
    const dup = findDuplicatePublishedLibraryItem(ARXIV_PREPRINT.itemKey, verified!, [
      ARXIV_PREPRINT,
      PUBLISHED_ITEM,
    ]);
    expect(dup?.itemKey).toBe("ITEM_PUB_1");
    expect(dup?.annotationCount).toBe(12);
  });

  it("matches DOI-less ML conference upgrades (ICLR/NeurIPS/OpenReview) even when OpenAlex retains the arXiv DOI", () => {
    const agentSquareLocal: HygieneItemSnapshot = {
      itemKey: "ITEM_AGENTSQUARE",
      libraryID: 1,
      itemType: "preprint",
      title: "AgentSquare: Automatic LLM Agent Search in Modular Design Space",
      authors: ["Yu Shang", "Yu Li", "Keyu Zhao", "Likai Ma", "Jiahe Liu", "Fengli Xu", "Yong Li"],
      authorsYear: "Shang et al., 2025",
      year: "2025",
      doi: "10.48550/arXiv.2410.06153",
      url: "https://arxiv.org/abs/2410.06153",
      extra: "arXiv:2410.06153 [cs.CL]",
      venue: "arXiv",
    };

    // Exact OpenAlex shape for ICLR 2025 (retains arXiv DOI at work level, proceedings.iclr.cc location)
    const iclrCandidate: PublishedVenueCandidate = {
      source: "openalex",
      title: "AgentSquare: Automatic LLM Agent Search in Modular Design Space",
      authors: ["Shang, Yu", "Li Hong Yu", "Keyu Zhao", "Ma, Likai", "Liu, Jiahe", "Fengli Xu", "Li, Yong"],
      venue: "International Conference on Learning Representations",
      itemType: "conferencePaper",
      year: "2025",
      doi: "10.48550/arxiv.2410.06153",
      url: "https://proceedings.iclr.cc/paper_files/paper/2025/hash/0ae94013da7cd459402fd77874e09ee3-Abstract-Conference.html",
      oaPdfUrl:
        "https://proceedings.iclr.cc/paper_files/paper/2025/file/0ae94013da7cd459402fd77874e09ee3-Paper-Conference.pdf",
      explicitPreprintLink: true,
    };

    const verifiedIclr = verifyPublishedVenueCandidate(agentSquareLocal, iclrCandidate, 2026);
    expect(verifiedIclr).not.toBeNull();
    expect(verifiedIclr?.candidate.venue).toBe("International Conference on Learning Representations");
    // Preprint DOI must be stripped rather than blocking the match or overwriting DOI
    expect(verifiedIclr?.candidate.doi).toBeUndefined();
    expect(verifiedIclr?.candidate.url).toContain("proceedings.iclr.cc");
    expect(verifiedIclr?.candidate.oaPdfUrl).toContain("Paper-Conference.pdf");

    const diff = buildPreprintUpgradeDiff(agentSquareLocal, verifiedIclr!, "2410.06153");
    expect(diff.itemType).toBe("conferencePaper");
    expect(diff.proposedFields.proceedingsTitle).toBe("International Conference on Learning Representations");
    expect(diff.proposedFields.url).toContain("proceedings.iclr.cc");

    // Once upgraded in place (with arXiv provenance preserved in extra and no publisher DOI), re-scan treats it as published
    const upgradedItem: HygieneItemSnapshot = {
      ...agentSquareLocal,
      itemType: "conferencePaper",
      venue: "International Conference on Learning Representations",
      url: diff.proposedFields.url,
    };
    const rescanGate = classifyPreprintLookupEligibility(upgradedItem);
    expect(rescanGate.eligible).toBe(false);
    if (!rescanGate.eligible) expect(rescanGate.status).toBe("already_published");

    // OpenReview-hosted ICLR / NeurIPS venue (real conference name + openreview.net URL) must match,
    // while bare venue="OpenReview" must still be rejected as a preprint server.
    const openReviewIclr: PublishedVenueCandidate = {
      ...iclrCandidate,
      venue: "neural information processing systems",
      url: "https://openreview.net/forum?id=WE_vluYUL-X",
    };
    const verifiedOr = verifyPublishedVenueCandidate(agentSquareLocal, openReviewIclr, 2026);
    expect(verifiedOr?.candidate.venue).toBe("Neural Information Processing Systems");

    const bareOpenReview: PublishedVenueCandidate = {
      ...iclrCandidate,
      venue: "OpenReview",
      url: "https://openreview.net/forum?id=WE_vluYUL-X",
    };
    expect(verifyPublishedVenueCandidate(agentSquareLocal, bareOpenReview, 2026)).toBeNull();
  });

  it("ranks Smart Reading Queue using Tier 1 Semantic Centroids, unread boost, citation velocity & PDF reading time", () => {
    const shortEst = estimateReadingTimeFromPdfStats({ pageCount: 6, extractedWordCount: 3100 });
    expect(shortEst.effortTier).toBe("quick");
    expect(shortEst.skimMinutes).toBeLessThanOrEqual(8);

    const longEst = estimateReadingTimeFromPdfStats({ pageCount: 28, extractedWordCount: 16500 });
    expect(longEst.effortTier).toBe("deep");
    expect(longEst.deepReadMinutes).toBeGreaterThan(50);

    const queue = rankSmartReadingQueue({
      id: "rq-test-1",
      scopeLabel: "Collection: Edge FL",
      libraryID: 1,
      now: Date.UTC(2026, 5, 1),
      currentYear: 2026,
      candidates: [
        {
          itemKey: "ALREADY_READ_ANCHOR",
          title: "Foundational Heterogeneous Federated Learning Anchor",
          authors: ["A. Anchor"],
          authorsYear: "Anchor, 2024",
          year: "2024",
          venue: "MobiSys",
          annotationCount: 15,
          hasPdf: true,
          pageCount: 14,
          tier1Vector: [1, 0, 0],
          citationCount: 80,
          hasBrief: true,
        },
        {
          itemKey: "UNREAD_HIGH_FIT",
          title: "Dynamic Submodel Compression for Edge FL",
          authors: ["B. Fit"],
          authorsYear: "Fit et al., 2025",
          year: "2025",
          venue: "NeurIPS",
          annotationCount: 0,
          hasPdf: true,
          pageCount: 9,
          extractedWordCount: 4200,
          tier1Vector: [0.97, 0.24, 0],
          citationCount: 120,
          inCollectionCitationLinks: 3,
          hasBrief: false,
        },
        {
          itemKey: "UNREAD_OFF_TOPIC",
          title: "Quantum Error Correction in Superconducting Lattices",
          authors: ["C. Quantum"],
          authorsYear: "Quantum, 2018",
          year: "2018",
          venue: "Nature Physics",
          annotationCount: 0,
          hasPdf: true,
          pageCount: 26,
          extractedWordCount: 15000,
          tier1Vector: [0, 0, 1],
          citationCount: 5,
          hasBrief: false,
        },
      ],
    });

    expect(queue.usedTier1Centroid).toBe(true);
    expect(queue.unreadCount).toBe(2);
    expect(queue.items[0]?.itemKey).toBe("UNREAD_HIGH_FIT");
    expect(queue.items[0]?.rank).toBe(1);
    expect(queue.items[0]?.score).toBeGreaterThan(queue.items[1]!.score);
    expect(queue.items[0]?.reasons.some((r) => r.includes("Unread"))).toBe(true);
    expect(queue.items[0]?.reasons.some((r) => r.includes("3 citation links in collection"))).toBe(
      true,
    );
  });

  it("sanitizes, exports Markdown, and round-trips both Epic 40 cards through PaperChatStore sync merge", () => {
    const upgradePayload: PreprintUpgradePayload = {
      id: "preprint-up-1",
      title: "Preprint Venue Upgrades — FL Collection",
      scopeLabel: "Collection: FL",
      libraryID: 1,
      scannedCount: 2,
      preprintCount: 1,
      upgradeFoundCount: 1,
      duplicateCount: 0,
      stillPreprintCount: 0,
      alreadyPublishedCount: 0,
      excludedProtectedCount: 1,
      excludedDraftCount: 0,
      items: [
        {
          itemKey: "ITEM_ARXIV_1",
          libraryID: 1,
          title: ARXIV_PREPRINT.title,
          authorsYear: ARXIV_PREPRINT.authorsYear,
          currentItemType: "preprint",
          preprintServer: "arxiv",
          preprintBadge: "arXiv:2405.12345",
          preprintYear: "2024",
          status: "upgrade_found",
          matchedVenue: "ACM MobiSys 2024",
          matchedItemType: "conferencePaper",
          matchedYear: "2024",
          matchedDoi: "10.1145/3643832.3661874",
          matchSource: "crossref",
          titleSimilarity: 1,
          authorOverlap: 1,
          fieldDiffs: [
            { field: "DOI", label: "DOI", before: "—", after: "10.1145/3643832.3661874" },
          ],
          proposedFields: { DOI: "10.1145/3643832.3661874" },
        },
      ],
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };

    const queuePayload: ReadingQueuePayload = rankSmartReadingQueue({
      id: "rq-sync-1",
      scopeLabel: "Collection: FL",
      libraryID: 1,
      candidates: [
        {
          itemKey: "ITEM_Q_1",
          title: "Fast On-Device Pruning",
          authors: ["D. Lee"],
          authorsYear: "Lee, 2025",
          year: "2025",
          annotationCount: 0,
          hasPdf: true,
          pageCount: 7,
          hasBrief: false,
        },
      ],
    });

    expect(sanitizePreprintUpgradePayload(null)).toBeNull();
    expect(sanitizeReadingQueuePayload(null)).toBeNull();
    expect(exportPreprintUpgradesToMarkdown(upgradePayload)).toContain("ACM MobiSys 2024");
    expect(exportReadingQueueToMarkdown(queuePayload)).toContain("Fast On-Device Pruning");

    const store = createEmptyStore("__workspace__", "library", 1700000000000);
    const s0 = createEmptySession("library", "Hygiene Session", 1700000000000);
    const { session: s1, node: u1 } = appendNode(s0, {
      parentId: null,
      role: "user",
      parts: [{ type: "markdown", text: "/upgrade-preprints" }],
      now: 1700000000001,
    });
    const { session: s2, node: a1 } = appendNode(s1, {
      parentId: u1.id,
      role: "assistant",
      parts: [{ type: "preprint_upgrade_card", payload: upgradePayload }],
      now: 1700000000002,
    });
    const { session: s3, node: u2 } = appendNode(s2, {
      parentId: a1.id,
      role: "user",
      parts: [{ type: "markdown", text: "/reading-queue" }],
      now: 1700000000003,
    });
    const { session: s4, node: a2 } = appendNode(s3, {
      parentId: u2.id,
      role: "assistant",
      parts: [{ type: "reading_queue_card", payload: queuePayload }],
      now: 1700000000004,
    });
    store.sessions[s4.id] = s4;
    store.activeSessionId = s4.id;

    const parsed = parsePaperChatStore(
      JSON.parse(JSON.stringify(sanitizeStoreForPersistence(store))),
      "__workspace__",
    );
    expect(parsed?.sessions[s4.id]?.nodes[a1.id]?.parts[0]?.type).toBe("preprint_upgrade_card");
    expect(parsed?.sessions[s4.id]?.nodes[a2.id]?.parts[0]?.type).toBe("reading_queue_card");

    const merged = mergePaperChatStores(store, parsed!);
    expect(
      merged.sessions[s4.id]?.nodes[a1.id]?.parts.some((p) => p.type === "preprint_upgrade_card"),
    ).toBe(true);
    expect(
      merged.sessions[s4.id]?.nodes[a2.id]?.parts.some((p) => p.type === "reading_queue_card"),
    ).toBe(true);

    const hist = buildLlmHistoryFromPath([u1, a1, u2, a2]);
    const histAll = hist.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n");
    expect(histAll).toContain("ACM MobiSys 2024");
    expect(histAll).toContain("Fast On-Device Pruning");

    const outline = extractChatOutlineItems([u1, { ...a1, pinned: true }, u2, { ...a2, pinned: true }]);
    expect(outline.some((o) => o.snippet.includes("Preprint Venue Upgrades"))).toBe(true);
    expect(outline.some((o) => o.snippet.includes("Smart Reading Queue"))).toBe(true);

    const exported = exportSessionToMarkdown(s4, { exportScope: "active-branch" });
    expect(exported).toContain("Preprint Venue Upgrades");
    expect(exported).toContain("Smart Reading Queue");
  });
});
