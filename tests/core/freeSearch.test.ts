import { describe, expect, it } from "vitest";
import {
  DEFAULT_FREE_SEARCH_ENGINES,
  FREE_SEARCH_ENGINE_LIST,
  deduplicateAndRankWebHits,
  hasCjkCharacters,
  isLikelyAcademicSearchQuery,
  isLikelyBiomedicalSearchQuery,
  isValidSearXNGUrl,
  parseArXivAtomXml,
  parseCrossrefResponse,
  parseDuckDuckGoHtmlResponse,
  parseDuckDuckGoInstantAnswerResponse,
  parseOpenAlexResponse,
  parsePubMedSummaryResponse,
  parseSearXNGResponse,
  parseSemanticScholarResponse,
  parseWikipediaSearchResponse,
  reconstructOpenAlexAbstract,
  sanitizeFreeSearchEngines,
  selectAutoFreeEngines,
} from "../../src/core/externalDiscovery";
import { BUILTIN_RESEARCH_SKILLS } from "../../src/core/skills";
import { BUILTIN_ZOTERO_TOOLS } from "../../src/host/builtinTools";

describe("Free Multi-Engine Off-the-Shelf Search Tools", () => {
  it("sanitizes engine lists and validates SearXNG URLs safely", () => {
    expect(FREE_SEARCH_ENGINE_LIST.map((e) => e.id)).toEqual(DEFAULT_FREE_SEARCH_ENGINES);
    expect(sanitizeFreeSearchEngines(["arxiv", "invalid", "arxiv", "pubmed"])).toEqual([
      "arxiv",
      "pubmed",
    ]);
    expect(sanitizeFreeSearchEngines(null)).toEqual(DEFAULT_FREE_SEARCH_ENGINES);
    expect(sanitizeFreeSearchEngines([])).toEqual([]);

    expect(isValidSearXNGUrl("http://localhost:8080")).toBe(true);
    expect(isValidSearXNGUrl("http://127.0.0.1:8888/search")).toBe(true);
    expect(isValidSearXNGUrl("https://search.example.org")).toBe(true);
    expect(isValidSearXNGUrl("javascript:alert(1)")).toBe(false);
    expect(isValidSearXNGUrl("file:///etc/passwd")).toBe(false);
    expect(isValidSearXNGUrl("not a url")).toBe(false);
  });

  it("auto-routes engines based on academic, biomedical, general web, and explicit modes", () => {
    expect(isLikelyAcademicSearchQuery("transformer attention benchmark paper")).toBe(true);
    expect(isLikelyAcademicSearchQuery("federated learning 论文 综述")).toBe(true);
    expect(isLikelyAcademicSearchQuery("weather in Zurich tomorrow")).toBe(false);

    expect(isLikelyBiomedicalSearchQuery("CRISPR clinical trial cancer therapy")).toBe(true);
    expect(isLikelyBiomedicalSearchQuery("quantum error correction threshold")).toBe(false);
    expect(hasCjkCharacters("大模型微调")).toBe(true);
    expect(hasCjkCharacters("LLM fine-tuning")).toBe(false);

    // General web query prioritizes DuckDuckGo + Wikipedia + OpenAlex
    expect(
      selectAutoFreeEngines("Zotero 7 release notes", DEFAULT_FREE_SEARCH_ENGINES, "auto"),
    ).toEqual(["duckduckgo", "wikipedia", "openalex"]);

    // Academic CS/ML query prioritizes OpenAlex, arXiv, Crossref + web context
    expect(
      selectAutoFreeEngines(
        "diffusion transformer architecture benchmark paper",
        DEFAULT_FREE_SEARCH_ENGINES,
        "auto",
      ),
    ).toEqual(["openalex", "arxiv", "crossref", "duckduckgo", "wikipedia"]);

    // Biomedical query prioritizes OpenAlex, PubMed, Crossref
    expect(
      selectAutoFreeEngines(
        "CRISPR clinical trial cancer paper",
        DEFAULT_FREE_SEARCH_ENGINES,
        "auto",
      ),
    ).toEqual(["openalex", "pubmed", "crossref", "duckduckgo", "wikipedia"]);

    // Explicit academic & web modes respect user-disabled engines
    expect(
      selectAutoFreeEngines("mRNA vaccine clinical cohort", ["pubmed", "crossref"], "academic"),
    ).toEqual(["pubmed", "crossref"]);
    expect(
      selectAutoFreeEngines("history of radar", ["wikipedia", "arxiv"], "web"),
    ).toEqual(["wikipedia"]);
  });

  it("reconstructs OpenAlex inverted-index abstracts and parses OpenAlex works", () => {
    expect(
      reconstructOpenAlexAbstract({
        Attention: [0],
        is: [1],
        all: [2],
        you: [3],
        "need.": [4],
      }),
    ).toBe("Attention is all you need.");
    expect(reconstructOpenAlexAbstract(null)).toBe("");

    const hits = parseOpenAlexResponse({
      results: [
        {
          id: "https://openalex.org/W12345",
          display_name: "Attention Is All You Need",
          doi: "https://doi.org/10.48550/arXiv.1706.03762",
          publication_year: 2017,
          cited_by_count: 140000,
          abstract_inverted_index: { The: [0], dominant: [1], sequence: [2], models: [3] },
          authorships: [
            { author: { display_name: "Ashish Vaswani" } },
            { author: { display_name: "Noam Shazeer" } },
          ],
          primary_location: {
            landing_page_url: "https://arxiv.org/abs/1706.03762",
            pdf_url: "https://arxiv.org/pdf/1706.03762.pdf",
            source: { display_name: "NeurIPS" },
          },
        },
      ],
    });

    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      title: "Attention Is All You Need",
      url: "https://arxiv.org/abs/1706.03762",
      snippet: "The dominant sequence models",
      source: "openalex",
      doi: "10.48550/arXiv.1706.03762",
      year: 2017,
      venue: "NeurIPS",
      citationCount: 140000,
      authors: ["Ashish Vaswani", "Noam Shazeer"],
      openAccessPdfUrl: "https://arxiv.org/pdf/1706.03762.pdf",
    });
  });

  it("parses arXiv Atom XML feeds with direct PDF links and DOIs", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
        <entry>
          <id>http://arxiv.org/abs/2401.12345v2</id>
          <published>2024-01-22T18:00:00Z</published>
          <title>  Scaling   Multimodal\n  Research Assistants  </title>
          <summary>We study &lt;b&gt;local-first&lt;/b&gt; retrieval &amp; synthesis.</summary>
          <author><name>Ada Lovelace</name></author>
          <author><name>Alan Turing</name></author>
          <arxiv:doi>10.1234/example.2024</arxiv:doi>
        </entry>
      </feed>`;

    const hits = parseArXivAtomXml(xml);
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      title: "Scaling Multimodal Research Assistants",
      url: "https://arxiv.org/abs/2401.12345v2",
      openAccessPdfUrl: "https://arxiv.org/pdf/2401.12345v2.pdf",
      arxivId: "2401.12345v2",
      doi: "10.1234/example.2024",
      authors: ["Ada Lovelace", "Alan Turing"],
      year: 2024,
      publishedDate: "2024-01-22",
      venue: "arXiv",
      source: "arxiv",
    });
    expect(hits[0]?.snippet).toContain("local-first");
    expect(hits[0]?.snippet).toContain("& synthesis.");
  });

  it("parses Crossref, Semantic Scholar, and PubMed structured responses", () => {
    const crossrefHits = parseCrossrefResponse({
      message: {
        items: [
          {
            title: ["Deep Residual Learning for Image Recognition"],
            DOI: "10.1109/CVPR.2016.90",
            URL: "https://doi.org/10.1109/CVPR.2016.90",
            "container-title": ["CVPR"],
            author: [{ given: "Kaiming", family: "He" }],
            published: { "date-parts": [[2016, 6]] },
            "is-referenced-by-count": 210000,
            abstract: "<jats:p>Deeper neural networks are more difficult to train.</jats:p>",
            link: [{ URL: "https://example.org/resnet.pdf", "content-type": "application/pdf" }],
          },
        ],
      },
    });
    expect(crossrefHits[0]).toMatchObject({
      title: "Deep Residual Learning for Image Recognition",
      doi: "10.1109/CVPR.2016.90",
      venue: "CVPR",
      year: 2016,
      authors: ["Kaiming He"],
      citationCount: 210000,
      snippet: "Deeper neural networks are more difficult to train.",
      openAccessPdfUrl: "https://example.org/resnet.pdf",
      source: "crossref",
    });

    const s2Hits = parseSemanticScholarResponse({
      data: [
        {
          title: "FlashAttention-2",
          url: "https://www.semanticscholar.org/paper/abc",
          abstract: "Faster attention with better parallelism.",
          year: 2023,
          venue: "ICLR",
          citationCount: 1500,
          authors: [{ name: "Tri Dao" }],
          externalIds: { ArXiv: "2307.08691", DOI: "10.48550/arXiv.2307.08691" },
          openAccessPdf: { url: "https://arxiv.org/pdf/2307.08691.pdf" },
        },
      ],
    });
    expect(s2Hits[0]).toMatchObject({
      title: "FlashAttention-2",
      arxivId: "2307.08691",
      doi: "10.48550/arXiv.2307.08691",
      openAccessPdfUrl: "https://arxiv.org/pdf/2307.08691.pdf",
      citationCount: 1500,
      source: "semantic_scholar",
    });

    const pubmedHits = parsePubMedSummaryResponse({
      result: {
        uids: ["38123456"],
        "38123456": {
          title: "AlphaFold 3 predicts biomolecular interactions.",
          authors: [{ name: "Abramson J" }, { name: "Adler J" }],
          pubdate: "2024 May",
          fulljournalname: "Nature",
          articleids: [
            { idtype: "doi", value: "10.1038/s41586-024-07487-w" },
            { idtype: "pmc", value: "PMC11168924" },
          ],
        },
      },
    });
    expect(pubmedHits[0]).toMatchObject({
      title: "AlphaFold 3 predicts biomolecular interactions",
      url: "https://pubmed.ncbi.nlm.nih.gov/38123456/",
      doi: "10.1038/s41586-024-07487-w",
      year: 2024,
      venue: "Nature",
      openAccessPdfUrl: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11168924/pdf/",
      source: "pubmed",
    });
  });

  it("parses Wikipedia (EN/ZH), DuckDuckGo HTML/Lite/Instant Answer, and SearXNG cleanly", () => {
    const wikiZh = parseWikipediaSearchResponse(
      {
        query: {
          search: [
            {
              title: "Transformer模型",
              snippet: '一种基于<span class="searchmatch">注意力机制</span>的神经网络',
              timestamp: "2026-04-01T12:00:00Z",
            },
          ],
        },
      },
      "zh",
    );
    expect(wikiZh[0]).toMatchObject({
      title: "Transformer模型 — Wikipedia",
      url: "https://zh.wikipedia.org/wiki/Transformer%E6%A8%A1%E5%9E%8B",
      snippet: "一种基于 注意力机制 的神经网络",
      publishedDate: "2026-04-01",
      source: "wikipedia",
    });

    // DuckDuckGo HTML format with uddg redirect unwrapping
    const ddgHtml = `
      <div class="result">
        <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.zotero.org%2Fblog%2F">Zotero <b>Blog</b></a>
        <a class="result__snippet">Latest news and updates from the Zotero team.</a>
      </div>`;
    expect(parseDuckDuckGoHtmlResponse(ddgHtml)).toEqual([
      {
        title: "Zotero Blog",
        url: "https://www.zotero.org/blog/",
        snippet: "Latest news and updates from the Zotero team.",
        source: "duckduckgo",
      },
    ]);

    // DuckDuckGo Lite format
    const ddgLite = `
      <a href="https://example.org/guide" class="result-link">Lite Guide</a>
      <td class="result-snippet">Compact search result snippet.</td>`;
    expect(parseDuckDuckGoHtmlResponse(ddgLite)).toEqual([
      {
        title: "Lite Guide",
        url: "https://example.org/guide",
        snippet: "Compact search result snippet.",
        source: "duckduckgo",
      },
    ]);

    // Anti-bot / CAPTCHA pages strictly return empty array without bypass
    expect(
      parseDuckDuckGoHtmlResponse(
        `<div class="anomaly-modal">Please complete the following challenge</div><a class="result__a" href="https://example.com">Fake</a>`,
      ),
    ).toEqual([]);

    // DuckDuckGo Instant Answer JSON
    const ddgIa = parseDuckDuckGoInstantAnswerResponse({
      Heading: "Zotero",
      AbstractText: "Free and open-source reference management software.",
      AbstractURL: "https://en.wikipedia.org/wiki/Zotero",
      RelatedTopics: [
        {
          FirstURL: "https://www.zotero.org/",
          Text: "Zotero Official - Download and documentation",
        },
      ],
    });
    expect(ddgIa).toHaveLength(2);
    expect(ddgIa[0]?.title).toBe("Zotero");
    expect(ddgIa[1]?.url).toBe("https://www.zotero.org/");

    // SearXNG JSON (filters unsafe localhost/private URLs in result targets)
    const searxHits = parseSearXNGResponse({
      results: [
        {
          title: "OpenAlex Documentation",
          url: "https://docs.openalex.org/",
          content: "Open catalog of the global research system.",
          engine: "duckduckgo",
          publishedDate: "2026-01-10",
        },
        {
          title: "Unsafe Local",
          url: "http://127.0.0.1:8080/admin",
          content: "Should be skipped",
          engine: "local",
        },
      ],
    });
    expect(searxHits).toEqual([
      {
        title: "OpenAlex Documentation",
        url: "https://docs.openalex.org/",
        snippet: "Open catalog of the global research system.",
        publishedDate: "2026-01-10",
        source: "searxng:duckduckgo",
      },
    ]);
  });

  it("deduplicates cross-engine hits by DOI, arXiv ID, URL, and title while merging richest metadata", () => {
    const merged = deduplicateAndRankWebHits(
      [
        {
          title: "Attention Is All You Need",
          url: "https://arxiv.org/abs/1706.03762v7",
          snippet: "Short arXiv snippet.",
          source: "arxiv",
          arxivId: "1706.03762v7",
          venue: "arXiv",
          openAccessPdfUrl: "https://arxiv.org/pdf/1706.03762v7.pdf",
        },
        {
          title: "Attention Is All You Need",
          url: "https://doi.org/10.48550/arXiv.1706.03762",
          snippet:
            "Much longer detailed abstract describing the Transformer architecture based solely on attention mechanisms.",
          source: "openalex",
          doi: "10.48550/arXiv.1706.03762",
          venue: "NeurIPS",
          citationCount: 150000,
          authors: ["Ashish Vaswani", "Noam Shazeer"],
        },
        {
          title: "Distinct Paper",
          url: "https://example.org/paper?utm_source=test",
          snippet: "Another paper.",
          source: "crossref",
        },
        {
          title: "Distinct Paper Duplicate UTM",
          url: "https://www.example.org/paper/",
          snippet: "Slightly longer snippet for distinct paper.",
          source: "duckduckgo",
        },
      ],
      6,
    );

    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({
      title: "Attention Is All You Need",
      doi: "10.48550/arXiv.1706.03762",
      arxivId: "1706.03762v7",
      venue: "NeurIPS",
      citationCount: 150000,
      openAccessPdfUrl: "https://arxiv.org/pdf/1706.03762v7.pdf",
      source: "arxiv+openalex",
    });
    expect(merged[0]?.snippet).toContain("Transformer architecture");
    expect(merged[1]?.source).toBe("crossref+duckduckgo");
  });

  it("registers web_search with engine routing and dedicated search_academic_papers in built-in tools and /discover skill", () => {
    const webSearchTool = BUILTIN_ZOTERO_TOOLS.find((t) => t.name === "web_search");
    const academicTool = BUILTIN_ZOTERO_TOOLS.find((t) => t.name === "search_academic_papers");
    expect(webSearchTool).toBeDefined();
    expect(academicTool).toBeDefined();
    expect(webSearchTool?.parameters.properties).toHaveProperty("engine");
    expect(academicTool?.parameters.properties).toHaveProperty("sources");
    expect(academicTool?.parameters.properties).toHaveProperty("yearFrom");

    const discoverSkill = BUILTIN_RESEARCH_SKILLS.find((s) => s.id === "builtin-discover");
    expect(discoverSkill?.allowedTools).toContain("search_academic_papers");
    expect(discoverSkill?.allowedTools).toContain("web_search");
  });
});
