import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildGraphCacheKey,
  buildGraphFromExternalNeighborhood,
  buildLocalLibraryCitationGraph,
  CITATION_GRAPH_CACHE_TTL_MS,
  CITATION_GRAPH_HARD_MAX_EDGES,
  CITATION_GRAPH_HARD_MAX_NODES,
  createEmptyGraphCacheStore,
  createLibraryMatcher,
  extractArxivId,
  filterCitationGraph,
  getFreshGraphCacheEntry,
  matchWorkToLibrary,
  normalizeCrossrefWork,
  normalizeGraphDoi,
  normalizeOpenAlexWork,
  normalizePmid,
  normalizeSemanticScholarPaper,
  parseGraphCacheStore,
  putGraphCacheEntry,
  reconstructOpenAlexAbstract,
  refreshGraphLibraryMembership,
  type ExternalWorkRecord,
  type LocalLibraryPaperRecord,
} from "../../src/core/citationGraph";
import {
  computeCitationGraphLayout,
  computeGraphNodeRadius,
} from "../../src/core/citationGraphLayout";
import { citationGraphManager } from "../../src/host/citationGraphManager";

const SAMPLE_LIBRARY: LocalLibraryPaperRecord[] = [
  {
    itemKey: "SEED_FEDCONV",
    libraryID: 1,
    title: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
    authors: ["Leming Shen", "Qiang Yang", "Kaiyan Cui"],
    year: 2024,
    venue: "MobiSys 2024",
    doi: "10.1145/3643832.3661868",
    abstractText:
      "Federated learning on heterogeneous edge devices suffers from resource constraints. FedConv applies convolutional compression directly on global model weights.",
    tags: ["federated-learning", "edge-ai"],
    collectionKeys: ["COL_FL"],
    collectionNames: ["Federated Learning"],
    citedDois: ["10.48550/arXiv.2010.01264"],
  },
  {
    itemKey: "LIB_HETEROFL",
    libraryID: 1,
    title: "HeteroFL: Computation and Communication Efficient Federated Learning for Heterogeneous Clients",
    authors: ["Enmao Diao", "Jie Ding", "Vahid Tarokh"],
    year: 2021,
    venue: "ICLR 2021",
    doi: "10.48550/arXiv.2010.01264",
    arxivId: "2010.01264",
    abstractText:
      "HeteroFL trains heterogeneous local models with varying computation and communication capabilities across federated clients.",
    tags: ["federated-learning"],
    collectionKeys: ["COL_FL"],
    collectionNames: ["Federated Learning"],
  },
  {
    itemKey: "LIB_FEDAVG",
    libraryID: 1,
    title: "Communication-Efficient Learning of Deep Networks from Decentralized Data",
    authors: ["Brendan McMahan", "Eider Moore", "Daniel Ramage"],
    year: 2017,
    venue: "AISTATS 2017",
    arxivId: "1602.05629",
    pmid: "12345678",
    abstractText:
      "Decentralized federated averaging across edge mobile devices reduces communication rounds.",
    tags: ["federated-learning", "foundational"],
    collectionKeys: ["COL_FL"],
    collectionNames: ["Federated Learning"],
  },
  {
    itemKey: "LIB_UNRELATED",
    libraryID: 1,
    title: "Quantum Chromodynamics Lattice Gauge Simulations in High Energy Physics",
    authors: ["Alice Quantum"],
    year: 2022,
    venue: "Phys. Rev. D",
    doi: "10.1103/physrevd.105.012345",
    abstractText: "Lattice simulation of quark gluon plasma using Monte Carlo sampling.",
    tags: ["physics"],
    collectionKeys: ["COL_PHYS"],
    collectionNames: ["Physics"],
  },
];

describe("Epic 18 — Citation & Related-Work Graph Engine", () => {
  it("normalizes DOIs, arXiv IDs, PMIDs, OpenAlex works, Semantic Scholar papers, and Crossref references", () => {
    expect(normalizeGraphDoi("https://doi.org/10.1145/3643832.3661868.")).toBe(
      "10.1145/3643832.3661868",
    );
    expect(extractArxivId("https://arxiv.org/abs/2010.01264v3")).toBe("2010.01264");
    expect(extractArxivId("10.48550/arXiv.2305.12345")).toBe("2305.12345");
    expect(normalizePmid("https://pubmed.ncbi.nlm.nih.gov/34567890/")).toBe("34567890");

    expect(
      reconstructOpenAlexAbstract({
        Federated: [0],
        learning: [1],
        scales: [2],
        "well.": [3],
      }),
    ).toBe("Federated learning scales well.");

    const oaWork = normalizeOpenAlexWork({
      id: "https://openalex.org/W4399999999",
      doi: "https://doi.org/10.1145/3643832.3661868",
      display_name: "FedConv: A Learning-on-Model Paradigm",
      publication_year: 2024,
      cited_by_count: 42,
      referenced_works: ["https://openalex.org/W1111111111", "https://openalex.org/W2222222222"],
      related_works: ["https://openalex.org/W3333333333"],
      primary_location: {
        landing_page_url: "https://dl.acm.org/doi/10.1145/3643832.3661868",
        source: { display_name: "ACM MobiSys" },
      },
      best_oa_location: {
        pdf_url: "https://arxiv.org/pdf/2401.00001.pdf",
      },
      authorships: [{ author: { display_name: "Leming Shen" } }],
      abstract_inverted_index: { Convolutional: [0], compression: [1] },
    });
    expect(oaWork?.openAlexId).toBe("W4399999999");
    expect(oaWork?.doi).toBe("10.1145/3643832.3661868");
    expect(oaWork?.venue).toBe("ACM MobiSys");
    expect(oaWork?.openAccessPdfUrl).toBe("https://arxiv.org/pdf/2401.00001.pdf");
    expect(oaWork?.abstractText).toBe("Convolutional compression");
    expect(oaWork?.referencedOpenAlexIds).toEqual(["W1111111111", "W2222222222"]);

    const s2Work = normalizeSemanticScholarPaper({
      paperId: "abc123def",
      title: "HeteroFL: Computation and Communication Efficient Federated Learning",
      year: 2021,
      venue: "ICLR",
      citationCount: 850,
      externalIds: { ArXiv: "2010.01264", DOI: "10.48550/arXiv.2010.01264" },
      authors: [{ name: "Enmao Diao" }],
      openAccessPdf: { url: "https://arxiv.org/pdf/2010.01264.pdf" },
    });
    expect(s2Work?.semanticScholarId).toBe("abc123def");
    expect(s2Work?.arxivId).toBe("2010.01264");
    expect(s2Work?.citationCount).toBe(850);

    const cr = normalizeCrossrefWork({
      message: {
        DOI: "10.1145/3643832.3661868",
        title: ["FedConv: A Learning-on-Model Paradigm"],
        author: [{ given: "Leming", family: "Shen" }],
        published: { "date-parts": [[2024, 6, 3]] },
        "container-title": ["MobiSys"],
        "is-referenced-by-count": 30,
        reference: [
          {
            DOI: "10.48550/arXiv.2010.01264",
            "article-title": "HeteroFL",
            year: "2021",
            author: "Diao",
          },
        ],
      },
    });
    expect(cr.work?.doi).toBe("10.1145/3643832.3661868");
    expect(cr.references).toHaveLength(1);
    expect(cr.references[0]?.doi).toBe("10.48550/arxiv.2010.01264");
  });

  it("cross-matches graph nodes against Zotero library by DOI, arXiv ID, PMID, exact title, and fuzzy title+year", () => {
    const matcher = createLibraryMatcher(SAMPLE_LIBRARY);

    // Exact DOI match
    expect(
      matchWorkToLibrary({ doi: "https://doi.org/10.1145/3643832.3661868" }, matcher)?.itemKey,
    ).toBe("SEED_FEDCONV");

    // arXiv ID match
    expect(matchWorkToLibrary({ arxivId: "1602.05629v4" }, matcher)?.itemKey).toBe("LIB_FEDAVG");

    // PMID match
    expect(matchWorkToLibrary({ pmid: "PMID:12345678" }, matcher)?.itemKey).toBe("LIB_FEDAVG");

    // Fuzzy title + year match (slight punctuation/subtitle variation)
    expect(
      matchWorkToLibrary(
        {
          title: "HeteroFL Computation & Communication Efficient Federated Learning for Heterogeneous Clients",
          year: 2021,
        },
        matcher,
      )?.itemKey,
    ).toBe("LIB_HETEROFL");

    // Year mismatch (>1 yr apart) does not falsely match fuzzy title
    expect(
      matchWorkToLibrary(
        {
          title: "Completely Unrelated Federated Learning Survey",
          year: 2025,
        },
        matcher,
      ),
    ).toBeNull();
  });

  it("builds deduplicated citation and co-citation/bibliographic-coupling graphs with library tagging", () => {
    const sharedRefs = ["W_BASE_1", "W_BASE_2", "W_BASE_3"];
    const refInLib: ExternalWorkRecord = {
      openAlexId: "W_HETEROFL",
      doi: "10.48550/arxiv.2010.01264",
      arxivId: "2010.01264",
      title: "HeteroFL: Computation and Communication Efficient Federated Learning",
      authors: ["Enmao Diao"],
      year: 2021,
      citationCount: 820,
      source: "openalex",
      referencedOpenAlexIds: sharedRefs,
    };
    const missingCitation: ExternalWorkRecord = {
      openAlexId: "W_FOLLOWUP",
      doi: "10.1109/followup.2025.001",
      title: "Dynamic Submodel Distillation in Edge Federated Learning",
      authors: ["Jane Researcher"],
      year: 2025,
      venue: "INFOCOM 2025",
      citationCount: 18,
      openAccessPdfUrl: "https://arxiv.org/pdf/2501.00010.pdf",
      source: "openalex",
      referencedOpenAlexIds: ["W_FEDCONV", "W_HETEROFL", ...sharedRefs],
    };
    const missingRelated: ExternalWorkRecord = {
      openAlexId: "W_RELATED",
      doi: "10.1145/related.2024.009",
      title: "FjORD: Fair and Accurate Federated Learning under Heterogeneous Targets",
      authors: ["Samuel Horvath"],
      year: 2021,
      citationCount: 410,
      source: "openalex",
      referencedOpenAlexIds: sharedRefs,
    };

    const graph = buildGraphFromExternalNeighborhood({
      seeds: [SAMPLE_LIBRARY[0]!],
      neighborhoods: [
        {
          seedItemKey: "SEED_FEDCONV",
          seedWork: {
            openAlexId: "W_FEDCONV",
            doi: "10.1145/3643832.3661868",
            title: SAMPLE_LIBRARY[0]!.title,
            authors: SAMPLE_LIBRARY[0]!.authors,
            year: 2024,
            citationCount: 45,
            source: "openalex",
            referencedOpenAlexIds: ["W_HETEROFL", ...sharedRefs],
          },
          references: [refInLib],
          citations: [missingCitation],
          related: [missingRelated],
        },
      ],
      libraryItems: SAMPLE_LIBRARY,
      mode: "co_citation_related",
    });

    expect(graph.seedNodeIds).toHaveLength(1);
    expect(graph.stats.totalNodes).toBe(4);
    expect(graph.stats.inLibraryCount).toBe(2); // Seed + HeteroFL
    expect(graph.stats.missingCount).toBe(2); // Followup + FjORD

    const heteroNode = graph.nodes.find((n) => n.itemKey === "LIB_HETEROFL");
    expect(heteroNode?.inLibrary).toBe(true);
    expect(heteroNode?.collectionNames).toEqual(["Federated Learning"]);

    const followupNode = graph.nodes.find((n) => n.doi === "10.1109/followup.2025.001");
    expect(followupNode?.inLibrary).toBe(false);
    expect(followupNode?.relations).toContain("citation");

    // Bibliographic coupling edges should exist between nodes sharing >= 2 OpenAlex references
    expect(graph.edges.some((e) => e.kind === "bibliographic_coupling")).toBe(true);
  });

  it("constructs 100% offline Local Library Only graphs from local metadata and explicit citations", () => {
    const localGraph = buildLocalLibraryCitationGraph({
      seeds: [SAMPLE_LIBRARY[0]!],
      libraryItems: SAMPLE_LIBRARY,
      privacyForcedLocal: true,
      privacyReason: "Confidential tag detected.",
    });

    expect(localGraph.mode).toBe("local_only");
    expect(localGraph.sourcesUsed).toEqual(["zotero"]);
    expect(localGraph.privacyForcedLocal).toBe(true);
    expect(localGraph.nodes.every((n) => n.inLibrary)).toBe(true);

    // Explicitly cited HeteroFL and lexically/tag-related FedAvg should be linked; unrelated physics paper should not
    const keys = localGraph.nodes.map((n) => n.itemKey);
    expect(keys).toContain("SEED_FEDCONV");
    expect(keys).toContain("LIB_HETEROFL");
    expect(keys).toContain("LIB_FEDAVG");
    expect(keys).not.toContain("LIB_UNRELATED");

    // Explicit DOI citation link between FedConv -> HeteroFL
    expect(
      localGraph.edges.some(
        (e) =>
          e.kind === "cites" &&
          e.source === "zotero:SEED_FEDCONV" &&
          e.target === "zotero:LIB_HETEROFL",
      ),
    ).toBe(true);
  });

  it("enforces 7-day TTL caching, live library membership refresh, layout stability, and interactive filters", () => {
    const localGraph = buildLocalLibraryCitationGraph({
      seeds: [SAMPLE_LIBRARY[0]!],
      libraryItems: SAMPLE_LIBRARY,
      now: 100_000,
    });
    const cacheKey = buildGraphCacheKey([SAMPLE_LIBRARY[0]!], "references_citations");
    let cache = createEmptyGraphCacheStore();
    cache = putGraphCacheEntry(cache, cacheKey, localGraph, 100_000, CITATION_GRAPH_CACHE_TTL_MS);

    // Round-trip serialization
    const parsedCache = parseGraphCacheStore(JSON.parse(JSON.stringify(cache)));
    // Fresh hit within 7 days
    const hit = getFreshGraphCacheEntry(parsedCache, cacheKey, 100_000 + 3 * 24 * 60 * 60 * 1000);
    expect(hit).not.toBeNull();
    expect(hit?.fromCache).toBe(true);

    // Expired miss after 7 days
    const expired = getFreshGraphCacheEntry(
      parsedCache,
      cacheKey,
      100_000 + CITATION_GRAPH_CACHE_TTL_MS + 1,
    );
    expect(expired).toBeNull();

    // Live library membership refresh updates nodes if a paper is removed or added
    const refreshed = refreshGraphLibraryMembership(hit!, [SAMPLE_LIBRARY[0]!]);
    expect(refreshed.stats.inLibraryCount).toBe(1);
    expect(refreshed.stats.missingCount).toBe(refreshed.nodes.length - 1);

    // Interactive filters (missing only, year range, search)
    const missingOnly = filterCitationGraph(refreshed, { libraryFilter: "missing" });
    expect(missingOnly.nodes.every((n) => !n.inLibrary)).toBe(true);
    const searchFiltered = filterCitationGraph(refreshed, { searchQuery: "heterofl" });
    expect(searchFiltered.nodes).toHaveLength(1);
    expect(searchFiltered.nodes[0]?.title).toContain("HeteroFL");

    // Force & Timeline layouts produce finite coordinates & chronological X axis
    expect(computeGraphNodeRadius(1000, false)).toBeGreaterThan(computeGraphNodeRadius(5, false));
    const forceLayout = computeCitationGraphLayout(localGraph.nodes, localGraph.edges, "force");
    expect(forceLayout.positions.size).toBe(localGraph.nodes.length);
    for (const p of forceLayout.positions.values()) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }

    const timelineLayout = computeCitationGraphLayout(
      localGraph.nodes,
      localGraph.edges,
      "timeline",
    );
    const x2017 = timelineLayout.positions.get("zotero:LIB_FEDAVG")!.x;
    const x2021 = timelineLayout.positions.get("zotero:LIB_HETEROFL")!.x;
    const x2024 = timelineLayout.positions.get("zotero:SEED_FEDCONV")!.x;
    expect(x2017).toBeLessThan(x2021);
    expect(x2021).toBeLessThan(x2024);
    expect((timelineLayout.timelineTicks ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("enforces hard 150-node / 600-edge caps and computes Force & Timeline layouts cleanly at full scale", () => {
    const refs: ExternalWorkRecord[] = [];
    const cits: ExternalWorkRecord[] = [];
    for (let i = 0; i < 120; i += 1) {
      refs.push({
        openAlexId: `W1000${i}`,
        doi: `10.1000/ref.${i}`,
        title: `Foundational Reference Paper Number ${i}`,
        authors: [`RefAuthor${i}`],
        year: 2010 + (i % 10),
        citationCount: 20 + i * 7,
        source: "openalex",
        referencedOpenAlexIds: i > 5 ? [`W1000${i - 1}`, `W1000${i - 2}`, `W1000${i - 3}`] : [],
      });
      cits.push({
        openAlexId: `W2000${i}`,
        doi: `10.1000/cit.${i}`,
        title: `Followup Citing Study Number ${i}`,
        authors: [`CitAuthor${i}`],
        year: 2020 + (i % 6),
        citationCount: 5 + i * 3,
        source: "openalex",
        referencedOpenAlexIds: [`W1000${i % 20}`, `W1000${(i + 1) % 20}`],
      });
    }

    const graph = buildGraphFromExternalNeighborhood({
      seeds: [SAMPLE_LIBRARY[0]!],
      neighborhoods: [
        {
          seedItemKey: "SEED_FEDCONV",
          seedWork: {
            openAlexId: "W999999",
            doi: "10.1145/3643832.3661868",
            title: SAMPLE_LIBRARY[0]!.title,
            authors: SAMPLE_LIBRARY[0]!.authors,
            year: 2024,
            citationCount: 42,
            source: "openalex",
          },
          references: refs,
          citations: cits,
          related: [],
        },
      ],
      libraryItems: SAMPLE_LIBRARY,
      mode: "co_citation_related",
      maxNodes: 250, // intentionally above hard cap
      maxEdges: 2000, // intentionally above hard cap
    });

    expect(graph.nodes.length).toBeLessThanOrEqual(CITATION_GRAPH_HARD_MAX_NODES);
    expect(graph.edges.length).toBeLessThanOrEqual(CITATION_GRAPH_HARD_MAX_EDGES);

    const force = computeCitationGraphLayout(graph.nodes, graph.edges, "force");
    expect(force.positions.size).toBe(graph.nodes.length);
    for (const p of force.positions.values()) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }

    const timeline = computeCitationGraphLayout(graph.nodes, graph.edges, "timeline");
    expect(timeline.positions.size).toBe(graph.nodes.length);
    expect((timeline.timelineTicks ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("preserves both References and Cited By under tight pruning, deduplicates parallel citation edges, and lays out Citation Flow left-to-right via Dagre", () => {
    const highCitRefs: ExternalWorkRecord[] = [];
    const lowCitFollowups: ExternalWorkRecord[] = [];
    for (let i = 0; i < 45; i += 1) {
      highCitRefs.push({
        openAlexId: `W_CLASSIC_REF_${i}`,
        doi: `10.1000/classic.${i}`,
        title: `Classic Highly Cited Reference Paper ${i}`,
        authors: [`ClassicAuthor${i}`],
        year: 2012 + (i % 8),
        citationCount: 50_000 + i * 100,
        source: "openalex",
      });
    }
    for (let i = 0; i < 30; i += 1) {
      lowCitFollowups.push({
        openAlexId: `W_NEW_CIT_${i}`,
        doi: `10.1000/newcit.${i}`,
        title: `Brand New Citing Followup Paper ${i}`,
        authors: [`NewAuthor${i}`],
        year: 2025,
        citationCount: 2 + (i % 5),
        source: "openalex",
        // Also includes the seed OpenAlex ID — must NOT produce a duplicate parallel edge alongside `cited_by`
        referencedOpenAlexIds: ["W_SEED_MAIN"],
      });
    }

    const graph = buildGraphFromExternalNeighborhood({
      seeds: [SAMPLE_LIBRARY[0]!],
      neighborhoods: [
        {
          seedItemKey: "SEED_FEDCONV",
          seedWork: {
            openAlexId: "W_SEED_MAIN",
            doi: "10.1145/3643832.3661868",
            title: SAMPLE_LIBRARY[0]!.title,
            authors: SAMPLE_LIBRARY[0]!.authors,
            year: 2024,
            citationCount: 42,
            source: "openalex",
          },
          references: highCitRefs,
          citations: lowCitFollowups,
          related: [],
        },
      ],
      libraryItems: SAMPLE_LIBRARY,
      mode: "references_citations",
      maxNodes: 40,
    });

    expect(graph.nodes.length).toBeLessThanOrEqual(40);
    // Direction-balanced pruning prevents 50k-citation classics from starving low-citation newer citing papers
    expect(graph.stats.referencesCount).toBeGreaterThanOrEqual(12);
    expect(graph.stats.citationsCount).toBeGreaterThanOrEqual(12);

    // No duplicate parallel citation edges (`cites` + `cited_by`) for the exact same (source, target) pair
    const directPairs = new Set<string>();
    for (const edge of graph.edges) {
      if (edge.kind === "cites" || edge.kind === "cited_by") {
        const pair = `${edge.source}->${edge.target}`;
        expect(directPairs.has(pair)).toBe(false);
        directPairs.add(pair);
      }
    }

    // Dagre Citation Flow layout places References to the left of Seed and Cited By to the right of Seed
    const flowLayout = computeCitationGraphLayout(graph.nodes, graph.edges, "flow");
    expect(flowLayout.positions.size).toBe(graph.nodes.length);
    for (const p of flowLayout.positions.values()) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }

    const seedId = graph.seedNodeIds[0]!;
    const seedPos = flowLayout.positions.get(seedId)!;
    const refNodes = graph.nodes.filter(
      (n) => !n.isSeed && n.relations.includes("reference") && !n.relations.includes("citation"),
    );
    const citNodes = graph.nodes.filter(
      (n) => !n.isSeed && n.relations.includes("citation") && !n.relations.includes("reference"),
    );
    expect(refNodes.length).toBeGreaterThan(0);
    expect(citNodes.length).toBeGreaterThan(0);

    for (const r of refNodes) {
      expect(flowLayout.positions.get(r.id)!.x).toBeLessThan(seedPos.x);
    }
    for (const c of citNodes) {
      expect(flowLayout.positions.get(c.id)!.x).toBeGreaterThan(seedPos.x);
    }
    expect(flowLayout.flowZones).toBeDefined();
    expect(flowLayout.flowZones!.referencesX!).toBeLessThan(flowLayout.flowZones!.seedX);
    expect(flowLayout.flowZones!.seedX).toBeLessThan(flowLayout.flowZones!.citationsX!);
  });

  describe("CitationGraphManager host orchestration & fallbacks", () => {
    const origZotero = (globalThis as { Zotero?: unknown }).Zotero;
    const origFetch = globalThis.fetch;

    afterEach(() => {
      if (origZotero === undefined) {
        delete (globalThis as { Zotero?: unknown }).Zotero;
      } else {
        (globalThis as { Zotero?: unknown }).Zotero = origZotero;
      }
      globalThis.fetch = origFetch;
      vi.restoreAllMocks();
    });

    it("falls back cleanly from OpenAlex failure to Semantic Scholar ARXIV lookup and enforces NFR-4 privacy local_only", async () => {
      const makeMockItem = (rec: {
        id: number;
        key: string;
        title: string;
        doi?: string;
        url?: string;
        tags?: string[];
        year?: string;
      }) => ({
        id: rec.id,
        key: rec.key,
        libraryID: 1,
        deleted: false,
        isRegularItem: () => true,
        getField: (f: string) => {
          if (f === "title") return rec.title;
          if (f === "DOI") return rec.doi ?? "";
          if (f === "url") return rec.url ?? "";
          if (f === "year" || f === "date") return rec.year ?? "2024";
          return "";
        },
        getCreators: () => [{ firstName: "Jane", lastName: "Doe" }],
        getTags: () => (rec.tags ?? []).map((tag) => ({ tag })),
        getCollections: () => [],
      });

      const normalItem = makeMockItem({
        id: 101,
        key: "SEED_ARXIV",
        title: "Attention Is All You Need",
        doi: "10.9999/missing-on-s2",
        url: "https://arxiv.org/abs/1706.03762",
        year: "2017",
      });
      const secretItem = makeMockItem({
        id: 102,
        key: "SEED_SECRET",
        title: "Unpublished Confidential Discovery",
        doi: "10.9999/secret-paper",
        tags: ["Confidential"],
        year: "2026",
      });

      const byKey = new Map<string, ReturnType<typeof makeMockItem>>([
        [normalItem.key, normalItem],
        [secretItem.key, secretItem],
      ]);

      (globalThis as { Zotero?: unknown }).Zotero = {
        Libraries: { userLibraryID: 1 },
        Prefs: {
          get: (key: string) => {
            if (key === "extensions.zotero.prism.privacyGuard") {
              return JSON.stringify({
                enabled: true,
                protectedTags: ["Confidential"],
                protectedCollectionKeys: [],
                allowLocalEndpoints: true,
              });
            }
            return undefined;
          },
        },
        Collections: {
          getByLibrary: () => [],
        },
        Items: {
          getAll: async () => [normalItem, secretItem],
          getByLibraryAndKey: (_libId: number, key: string) => byKey.get(key) ?? false,
          getByLibraryAndKeyAsync: async (_libId: number, key: string) => byKey.get(key) ?? false,
        },
      };

      const calledUrls: string[] = [];
      let oaThrowCount = 0;
      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        calledUrls.push(url);
        if (url.includes("api.openalex.org")) {
          if (oaThrowCount === 0) {
            oaThrowCount += 1;
            throw new Error("Simulated OpenAlex transient error");
          }
          return new Response(JSON.stringify({ error: "Server error" }), { status: 500 });
        }
        if (url.includes("api.semanticscholar.org/graph/v1/paper/DOI:")) {
          return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
        }
        if (url.includes("api.semanticscholar.org/graph/v1/paper/ARXIV:1706.03762")) {
          return new Response(
            JSON.stringify({
              paperId: "s2-attn",
              title: "Attention Is All You Need",
              year: 2017,
              citationCount: 120000,
              authors: [{ name: "Ashish Vaswani" }],
              references: [
                {
                  paperId: "s2-ref-1",
                  title: "Neural Machine Translation by Jointly Learning to Align and Translate",
                  year: 2014,
                  citationCount: 35000,
                  authors: [{ name: "Dzmitry Bahdanau" }],
                },
              ],
              citations: [
                {
                  paperId: "s2-cit-1",
                  title: "BERT: Pre-training of Deep Bidirectional Transformers",
                  year: 2018,
                  citationCount: 95000,
                  authors: [{ name: "Jacob Devlin" }],
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("{}", { status: 404 });
      }) as unknown as typeof fetch;

      // 1. OpenAlex throws -> falls back gracefully to S2 DOI (404) -> S2 ARXIV (200)!
      const graph = await citationGraphManager.buildGraph({
        requestId: "test-req-fallback",
        seedItemKeys: ["SEED_ARXIV"],
        mode: "references_citations",
        libraryID: 1,
        forceRefresh: true,
      });

      expect(graph.libraryID).toBe(1);
      expect(graph.nodes.length).toBe(3);
      expect(graph.sourcesUsed).toContain("semantic_scholar");
      expect(graph.nodes.some((n) => n.title.includes("BERT"))).toBe(true);
      expect(graph.nodes.some((n) => n.title.includes("Neural Machine Translation"))).toBe(true);

      // 2. Protected seed paper fails closed to `local_only` with ZERO external network requests
      const callCountBeforeSecret = calledUrls.length;
      const secretGraph = await citationGraphManager.buildGraph({
        requestId: "test-req-privacy",
        seedItemKeys: ["SEED_SECRET"],
        mode: "references_citations",
        libraryID: 1,
        forceRefresh: true,
      });
      expect(secretGraph.mode).toBe("local_only");
      expect(secretGraph.privacyForcedLocal).toBe(true);
      expect(calledUrls.length).toBe(callCountBeforeSecret);
    });

    it("backfills missing forward Citations via OpenCitations when OpenAlex only returns References", async () => {
      const seedItem = {
        id: 201,
        key: "SEED_BACKFILL",
        libraryID: 1,
        deleted: false,
        isRegularItem: () => true,
        getField: (f: string) => {
          if (f === "title") return "Deep Residual Learning for Image Recognition";
          if (f === "DOI") return "10.1109/cvpr.2016.90";
          if (f === "year" || f === "date") return "2016";
          return "";
        },
        getCreators: () => [{ firstName: "Kaiming", lastName: "He" }],
        getTags: () => [],
        getCollections: () => [],
      };

      (globalThis as { Zotero?: unknown }).Zotero = {
        Libraries: { userLibraryID: 1 },
        Prefs: { get: () => undefined },
        Collections: { getByLibrary: () => [] },
        Items: {
          getAll: async () => [seedItem],
          getByLibraryAndKey: (_libId: number, key: string) =>
            key === seedItem.key ? seedItem : false,
          getByLibraryAndKeyAsync: async (_libId: number, key: string) =>
            key === seedItem.key ? seedItem : false,
        },
      };

      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

        // 1. OpenAlex seed lookup by DOI succeeds with references, 0 cited_by_count
        if (url.includes("api.openalex.org/works/https://doi.org/10.1109%2Fcvpr.2016.90")) {
          return new Response(
            JSON.stringify({
              id: "https://openalex.org/W2194775991",
              doi: "https://doi.org/10.1109/cvpr.2016.90",
              display_name: "Deep Residual Learning for Image Recognition",
              publication_year: 2016,
              cited_by_count: 0,
              referenced_works_count: 1,
              referenced_works: ["https://openalex.org/W2163605009"],
              authorships: [{ author: { display_name: "Kaiming He" } }],
            }),
            { status: 200 },
          );
        }

        // 2. OpenAlex References (`filter=cited_by:W2194775991`) returns VGG
        if (url.includes("api.openalex.org/works?filter=cited_by:W2194775991")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: "https://openalex.org/W2163605009",
                  doi: "https://doi.org/10.48550/arxiv.1409.1556",
                  display_name: "Very Deep Convolutional Networks for Large-Scale Image Recognition",
                  publication_year: 2015,
                  cited_by_count: 90000,
                  authorships: [{ author: { display_name: "Karen Simonyan" } }],
                },
              ],
            }),
            { status: 200 },
          );
        }

        // 3. OpenAlex Citations (`filter=cites:W2194775991`) returns empty!
        if (url.includes("api.openalex.org/works?filter=cites:W2194775991")) {
          return new Response(JSON.stringify({ results: [] }), { status: 200 });
        }

        // 4. OpenAlex title search returns empty
        if (url.includes("api.openalex.org/works?search=")) {
          return new Response(JSON.stringify({ results: [] }), { status: 200 });
        }

        // 5. OpenCitations Index v2 `/citations` backfills a citing paper DOI!
        if (url.includes("api.opencitations.net/index/v2/citations/doi:10.1109%2Fcvpr.2016.90")) {
          return new Response(
            JSON.stringify([
              {
                citing: "omid:br/061 doi:10.1109/cvpr.2017.243",
                cited: "omid:br/060 doi:10.1109/cvpr.2016.90",
                creation: "2017-07",
              },
            ]),
            { status: 200 },
          );
        }

        // 6. OpenAlex batch DOI enrichment resolves the OpenCitations citing DOI
        if (url.includes("api.openalex.org/works?filter=doi:") && url.includes("cvpr.2017.243")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: "https://openalex.org/W2549139847",
                  doi: "https://doi.org/10.1109/cvpr.2017.243",
                  display_name: "Densely Connected Convolutional Networks",
                  publication_year: 2017,
                  cited_by_count: 45000,
                  authorships: [{ author: { display_name: "Gao Huang" } }],
                },
              ],
            }),
            { status: 200 },
          );
        }

        return new Response("{}", { status: 404 });
      }) as unknown as typeof fetch;

      const graph = await citationGraphManager.buildGraph({
        requestId: "test-req-opencitations-backfill",
        seedItemKeys: ["SEED_BACKFILL"],
        mode: "references_citations",
        libraryID: 1,
        forceRefresh: true,
      });

      expect(graph.stats.referencesCount).toBe(1);
      expect(graph.stats.citationsCount).toBe(1);
      expect(graph.sourcesUsed).toContain("openalex");
      expect(graph.sourcesUsed).toContain("opencitations");
      expect(graph.nodes.some((n) => n.title.includes("Very Deep Convolutional Networks"))).toBe(
        true,
      );
      expect(graph.nodes.some((n) => n.title.includes("Densely Connected Convolutional"))).toBe(
        true,
      );
      // Verify directional edges: seed -> VGG (`cites`) AND DenseNet -> seed (`cited_by`)
      expect(graph.edges.some((e) => e.kind === "cites")).toBe(true);
      expect(graph.edges.some((e) => e.kind === "cited_by")).toBe(true);
    });
  });
});
