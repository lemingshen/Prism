/**
 * Pure TypeScript Custom Skills (SKILL.md YAML frontmatter) & `/` Slash Command Picker engine
 * (FR-8.5 & Additional Requirement: `/` to invoke research skills).
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { fuzzyScore } from "./mentions";
import type {
  ExternalMcpServerSummary,
  PrismSkill,
  SkillCategory,
  SlashCommandCandidate,
} from "./types";

export const SKILL_CATEGORY_LABELS: Record<SkillCategory, string> = {
  reading: "Reading",
  annotate: "Annotate",
  write: "Write",
  organize: "Organize",
  research: "Research",
  custom: "Custom",
};

const VALID_SKILL_CATEGORIES = new Set<SkillCategory>([
  "reading",
  "annotate",
  "write",
  "organize",
  "research",
  "custom",
]);

export function normalizeSkillCategory(
  raw: string | undefined,
  source: "builtin" | "user" = "user",
): SkillCategory {
  const cleaned = (raw ?? "").trim().toLowerCase() as SkillCategory;
  if (VALID_SKILL_CATEGORIES.has(cleaned)) {
    return cleaned;
  }
  return source === "user" ? "custom" : "research";
}

export function formatSkillCategoryBadge(skill: Pick<PrismSkill, "category" | "source">): string {
  if (skill.category && VALID_SKILL_CATEGORIES.has(skill.category)) {
    return SKILL_CATEGORY_LABELS[skill.category];
  }
  return skill.source === "builtin" ? "Skill" : "Custom";
}

export function slugifySkillTrigger(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return cleaned || "custom-skill";
}

/**
 * Curated built-in research skills adapted natively for Prism's Zotero tools,
 * vision inspection, approval-card mutations, and grounded page-level citations.
 */
export const BUILTIN_RESEARCH_SKILLS: PrismSkill[] = [
  // ── Reading & Comprehension ───────────────────────────────────────────────
  {
    id: "builtin-summarize",
    name: "Summarize Paper",
    slug: "summarize",
    trigger: "/summarize",
    category: "reading",
    description:
      "Produce a structured, citation-grounded full-paper summary (question, method, quantitative results, limitations).",
    instructions: [
      "Read the full text of the target paper(s) (not just abstracts): read directly from the attached native PDF when already provided, or call `get_active_paper_metadata` and `read_paper_pages` (for each target `itemKey` when multiple papers are attached; use `view_paper_pages` if key results live in a dense table or architecture figure).",
      "Structure the summary with:",
      "- **Research Question & Motivation**",
      "- **Core Hypothesis / Thesis**",
      "- **Method, Data & Experimental Setup**",
      "- **Key Findings & Quantitative Results**",
      "- **Limitations & Threats to Validity**",
      "- **How You Might Cite This Paper**",
      "Attach clickable page-level citations for every factual claim, and explicitly mark any detail the paper does not report instead of guessing.",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages", "view_paper_pages"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-compare",
    name: "Compare Papers",
    slug: "compare",
    trigger: "/compare",
    category: "reading",
    description:
      "Compare two or more attached or library papers across research questions, methods, benchmarks, evidence, and limitations.",
    instructions: [
      "Deliver an evidence-backed comparative analysis across 2+ papers:",
      "1. Verify at least two papers are attached via `@` or located via `search_library_metadata` / `semantic_search_library`; if only one paper is in scope, call `ask_user_questions` to confirm which papers to compare.",
      "2. Read the relevant sections of each paper from the attached native PDF if already provided or via `read_paper_pages` (and `view_paper_pages` for key result tables/plots) — never rely on titles/abstracts alone when full text is available.",
      "3. Produce a compact **Markdown comparison table** covering: Research Question, Approach/Method, Data/Benchmarks, Core Evidence/Results, and Limitations (plus any user-specified axes).",
      "4. Follow with a concise **Synthesis of Agreements, Contradictions, and Open Gaps**, citing exact papers and pages and marking `Not reported` for missing details.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "read_paper_pages",
      "view_paper_pages",
      "search_library_metadata",
      "semantic_search_library",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-explain",
    name: "Explain Passage, Equation, or Figure",
    slug: "explain",
    trigger: "/explain",
    category: "reading",
    description:
      "Unpack a dense passage, mathematical derivation, table, or figure in the context of the paper.",
    instructions: [
      "Clarify the selected passage, equation, table, or figure directly in context:",
      "1. Inspect the active paper context (directly from the attached native PDF if provided, or via `get_active_paper_metadata` and `read_paper_pages`) to resolve every symbol definition, notation convention, and prior term.",
      "2. Whenever the user asks about a figure, diagram, chart, multi-column table, or complex equation without pasting an image crop (and not already visible in an attached native PDF), call `view_paper_pages` on the relevant page(s) to visually inspect it directly.",
      "3. Structure the explanation with:",
      "   - **Plain-Language Intuition**",
      "   - **Step-by-Step Breakdown** (symbol definitions, axes/columns, or derivation steps in clean LaTeX)",
      "   - **Role in the Paper's Argument** (clearly separating the authors' claim from your analytical interpretation).",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages", "view_paper_pages"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-xray",
    name: "X-Ray Equation & Figure Lens",
    slug: "xray",
    trigger: "/xray",
    category: "reading",
    description:
      "Launch Interactive Equation & Figure X-Ray Lens with clickable KaTeX symbol definitions, numbered figure pins, and verified [p. N] PDF jumps.",
    instructions: [
      "Run Prism's Interactive Equation & Figure X-Ray Lens on the attached PDF crop, selected equation/passage, or current PDF page.",
      "Combine visual inspection (Vision route) with full-text symbol tracing across preceding pages to ground every variable and component to its exact defining page.",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages", "view_paper_pages"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-peer-review",
    name: "Peer Review & Critical Audit",
    slug: "peer-review",
    trigger: "/peer-review",
    category: "reading",
    description:
      "Generate a rigorous NeurIPS/Nature-style referee critique auditing assumptions, baselines, ablations, evidence alignment, and reproducibility.",
    instructions: [
      "Read the target paper's Method, Experiments, Baselines, Appendix, and Limitations (directly from the attached native PDF when provided, or via `read_paper_pages` and `view_paper_pages` for key tables/plots). Optionally query `semantic_search_library` to check whether other papers in the user's library confirm, contradict, or supersede its claims.",
      "Write a rigorous, constructive academic referee report:",
      "- **Summary & Core Claim**: 2–3 sentences.",
      "- **Strengths**: Concrete methodological, theoretical, or empirical strengths with exact page citations.",
      "- **Assumptions, Weaknesses & Threats to Validity**: Hidden assumptions, missing baselines, ablation/statistical gaps, evidence-to-claim overreach, or reproducibility/compute concerns.",
      "- **Relation to Your Library**: Confirmations or counterexamples already saved in Zotero (if found).",
      "- **Questions for Authors**: Actionable questions that would change your assessment.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "read_paper_pages",
      "view_paper_pages",
      "get_paper_annotations",
      "semantic_search_library",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-reading-checklist",
    name: "Reading Checklist Skim",
    slug: "checklist",
    trigger: "/checklist",
    category: "reading",
    description:
      "Fast structured paper skim highlighting (1) research question, (2) method/data, (3) headline result, and (4) key caveat.",
    instructions: [
      "Perform a fast structured skim of the active PDF using `read_paper_pages` and locate exact verbatim spans for four checklist targets (or custom items specified by the user):",
      "1. **Research Question** (`yellow`): Exact statement of the problem or question addressed.",
      "2. **Data & Method / Identification Strategy** (`blue`): Dataset, experimental design, or core algorithm.",
      "3. **Headline Result & Effect Size** (`green`): Primary quantitative or qualitative finding with exact numbers.",
      "4. **Key Caveat / Limitation** (`red`): Main boundary condition or threat to validity.",
      "Stage these 4–8 native highlights via `propose_pdf_annotations`, attaching a crisp 1–2 sentence comment to each explaining *why it matters*, and present the checklist summary alongside the Approval Card.",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages", "propose_pdf_annotations"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-relate",
    name: "Relate Paper to My Research",
    slug: "relate",
    trigger: "/relate",
    category: "reading",
    description:
      "Connect the active paper to your research project and existing library, noting agreements/conflicts and suggesting collections.",
    instructions: [
      "Situate the active/attached paper within the user's ongoing research project and existing Zotero library:",
      "1. Read the target paper (from the attached native PDF when provided, or via `get_active_paper_metadata` and `read_paper_pages`), query related papers/notes via `semantic_search_library` (or `search_library_metadata` / `search_library_fulltext` if no semantic index is built), and use the collection hierarchy in context (or call `list_library_taxonomy` if truncated or tags are also needed).",
      "2. Analyze with inline citations to both the target paper and related library items:",
      "   - **Direct Contributions** relevant to the user's research angle",
      "   - **Confirmations & Contradictions** with other papers already in Zotero",
      "   - **Reusable Methods, Datasets, Baselines, or Framing**",
      "   - **Suggested Existing Collection(s)**",
      "3. Offer (or stage if asked) saving the synthesis as a child note via `create_note` and filing via `assign_collections` behind Approval Cards.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "read_paper_pages",
      "semantic_search_library",
      "search_library_metadata",
      "search_library_fulltext",
      "list_library_taxonomy",
      "create_note",
      "assign_collections",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-translate",
    name: "Translate Academic Passage",
    slug: "translate",
    trigger: "/translate",
    category: "reading",
    description:
      "Translate selected passages, abstracts, or full sections into your target language while preserving LaTeX math, symbols, citations, and terminology.",
    instructions: [
      "Produce an accurate, scholarly translation of the attached selection, pasted passage, or referenced paper section (use `get_active_paper_metadata` / `read_paper_pages` if the user asks to translate an abstract or specific section of the active paper):",
      "1. **Target Language:** Honor the target language explicitly specified by the user in this turn, otherwise use the configured Target Translation Language (or Preferred Response Language if following default; if Auto is set, translate English passages into Simplified Chinese and non-English passages into English).",
      "2. **Exact Preservation:** Keep all LaTeX equations (`$...$` / `$$...$$`), mathematical variables, Greek letters, units, code/model names, citations, and table structures verbatim and intact.",
      "3. **Scholarly Fidelity:** Prioritize precise academic meaning and natural scholarly phrasing in the target language over stiff word-for-word translation; preserve the author's exact hedging and claim strength.",
      "4. **Terminology & Optional Side-by-Side:** Append a compact **Key Terms** glossary (`Original → Translation`) for specialized domain terms when helpful. If the user asks for `side-by-side` or `bilingual`, align source and translated paragraphs in a two-column Markdown table or alternating blocks.",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-polish",
    name: "Translate & Polish Academic Prose",
    slug: "polish",
    trigger: "/polish",
    category: "reading",
    description:
      "Translate selected excerpts or polish academic prose while preserving domain terminology, LaTeX math, and claim strength.",
    instructions: [
      "Translate the provided/selected passage accurately or refine academic prose without distorting technical meaning (read the active note via `get_paper_notes` / `read_note_content` if the user references a Zotero note):",
      "- Preserve domain terminology, mathematical notation, LaTeX expressions (`$...$` / `$$...$$`), and citation markers verbatim.",
      "- For translation: prioritize faithful scholarly precision over literal word-for-word rendering; briefly note ambiguous technical terms if helpful.",
      "- For polishing: improve clarity, conciseness, and flow while keeping the author's original claim strength (never inflate hedged claims into absolutes).",
    ].join("\n"),
    allowedTools: ["get_paper_notes", "read_note_content"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },

  // ── Annotate & PDF Highlights ─────────────────────────────────────────────
  {
    id: "builtin-annotate-paper",
    name: "Color-Coded PDF Study Guide",
    slug: "annotate-guide",
    trigger: "/annotate-guide",
    category: "annotate",
    description:
      "Propose semantic 5-color Zotero PDF highlights (yellow=question, blue=methods, green=results, red=limitations, purple=definitions) for approval.",
    instructions: [
      "Read key sections of the active PDF using `read_paper_pages` first so every quote is exact and verbatim.",
      "Select 8–20 concise, high-signal, non-overlapping spans (avoid over-highlighting entire pages) and call `propose_pdf_annotations` with this semantic Zotero color scheme (or a custom scheme requested by the user):",
      "- **Yellow (`yellow`)**: Research question, core claims, and key theses",
      "- **Blue (`blue`)**: Methodology, architecture, dataset, and experimental setup",
      "- **Green (`green`)**: Empirical results, quantitative metrics, and conclusions",
      "- **Red (`red`)**: Limitations, failure modes, caveats, and assumptions",
      "- **Purple (`purple`)**: Important definitions, theoretical frameworks, and key related work",
      "Attach concise analytical comments and semantic tags (`question`, `method`, `result`, `limitation`, `definition`) to each proposed highlight for Preview-First Approval Card review.",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages", "propose_pdf_annotations"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-annotate",
    name: "Targeted PDF Annotations",
    slug: "annotate",
    trigger: "/annotate",
    category: "annotate",
    description:
      "Locate passages matching your custom criteria and propose native Zotero PDF highlights or underlines with comments and tags.",
    instructions: [
      "Create targeted native Zotero PDF annotations matching the user's specific criteria (topic, color, highlight vs. underline, comment style, tags):",
      "1. Read the relevant sections of the target PDF via `read_paper_pages` and extract exact verbatim quotes with 1-based page numbers.",
      "2. Verify quotes are concise and strictly match the PDF text so bounding-box alignment succeeds cleanly.",
      "3. Stage all annotations via `propose_pdf_annotations` with the requested color, style (`highlight` or `underline`), analytical comment, and tags so the user previews every item on an Approval Card before writing.",
    ].join("\n"),
    allowedTools: ["get_active_paper_metadata", "read_paper_pages", "propose_pdf_annotations"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-find-annotations",
    name: "Search & Synthesize Highlights",
    slug: "find-annotations",
    trigger: "/find-annotations",
    category: "annotate",
    description:
      "Search and synthesize your saved PDF highlights and comments across the library by text, color, tag, author, collection, or date.",
    instructions: [
      "Query and synthesize saved PDF highlights, underlines, image crops, and comments across the active paper, collection, or entire Zotero library:",
      "1. Translate the user's request into structured `search_annotations` parameters (`text`, `comment`, `tag`, `color`, `annotationType`, `author`, `collectionKey`, `dateFrom`, `dateTo`, `limit`).",
      "2. Group matching annotations cleanly by paper or theme, clearly distinguishing **verbatim quoted paper text** from **the user's own annotation comments**.",
      "3. Attach clickable page-level citations so the user can jump directly to any highlight in Zotero's reader.",
    ].join("\n"),
    allowedTools: ["search_annotations", "get_active_paper_metadata", "search_library_metadata"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-highlights-outline",
    name: "Highlights to Research Outline",
    slug: "highlights-outline",
    trigger: "/highlights-outline",
    category: "write",
    description:
      "Cluster your saved Zotero PDF highlights, underlines, and margin comments into a thematic outline with contradiction flags and clickable zotero://open-pdf links.",
    instructions: [
      "Synthesize the user's own saved Zotero PDF highlights, underlines, and margin comments into a structured academic research outline:",
      "1. If the user's message already supplies extracted highlights with `zotero://open-pdf/...` links, ground the outline directly in those passages. Otherwise, gather the user's highlights via `search_annotations` (and `get_paper_annotations` if focusing on the active paper).",
      "2. Organize thematically rather than paper-by-paper: **1. Research Questions & Framing**, **2. Methodology & Experimental Setup**, **3. Key Empirical Findings**, **4. Limitations & Critiques**, plus emergent domain sub-themes.",
      "3. Add a dedicated **Contradictions & Tensions Among Your Highlights** section explicitly surfacing where two highlighted passages disagree or show conditional divergence.",
      "4. **Preserve clickable Zotero deep links verbatim:** every bullet must keep its `[Author Year, p. N](zotero://open-pdf/...)` link (or exact page citation if gathered via tool) without modifying URLs or query parameters.",
      "5. Clearly distinguish verbatim quoted highlights from the user's own margin comments, and keep Markdown clean for 1-click export to a Zotero Note, Obsidian Markdown, or LaTeX.",
    ].join("\n"),
    allowedTools: [
      "search_annotations",
      "get_paper_annotations",
      "get_active_paper_metadata",
      "search_library_metadata",
      "create_note",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },

  // ── Writing, Synthesis & Zotero Notes ─────────────────────────────────────
  {
    id: "builtin-lit-review",
    name: "Literature Review Synthesis",
    slug: "lit-review",
    trigger: "/lit-review",
    category: "write",
    description:
      "Synthesize themes, methodologies, consensus, contradictions, and open gaps across papers with clickable citations and optional Zotero note export.",
    instructions: [
      "Conduct a structured thematic academic literature synthesis (not a paper-by-paper list) over the attached, collection, or searched papers:",
      "1. Gather candidate papers via `search_library_metadata`, `semantic_search_library`, and `search_library_fulltext`, plus user highlights via `search_annotations`, and verify key methods/results in full text via `read_paper_pages`.",
      "2. Organize by themes, methodological paradigms, or chronological evolution (Introduction & Scope, Thematic Clusters, Comparison Table, Open Gaps & Future Directions).",
      "3. Include a compact Markdown comparison table (Paper, Method/Approach, Dataset/Setting, Key Findings, Limitations).",
      "4. Explicitly highlight points of consensus, empirical contradictions, and open research gaps — grounding every claim with clickable page-level citations.",
      "5. Offer to save the finished synthesis as a Zotero note via `create_note` (Approval Card) if the user wants to keep it in their library.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "search_library_metadata",
      "semantic_search_library",
      "search_library_fulltext",
      "search_annotations",
      "read_paper_pages",
      "view_paper_pages",
      "create_note",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-extract-table",
    name: "Extract Comparison Table",
    slug: "extract-table",
    trigger: "/extract-table",
    category: "write",
    description:
      "Extract a structured Markdown matrix (e.g., Dataset, Method, Metric, Limitations) across papers with page citations per cell.",
    instructions: [
      "Build a structured, evidence-linked Markdown comparison table across the attached, collection, or searched papers:",
      "1. Identify target papers (`search_library_metadata` / `semantic_search_library` or attached `@` mentions) and column schema — if the user didn't specify columns, use: `Paper (Year)`, `Research Question`, `Method / Architecture`, `Dataset / Setting`, `Key Metric & Result`, `Limitations`.",
      "2. Read primary sections via `read_paper_pages` (and `view_paper_pages` for result tables) so every cell is evidence-backed.",
      "3. Include a concise page citation inside populated cells, and write `N/R` (Not Reported) rather than guessing missing values.",
      "4. Offer to save the extracted table as a reusable Zotero note via `create_note`.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "read_paper_pages",
      "view_paper_pages",
      "search_library_metadata",
      "semantic_search_library",
      "create_note",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-create-note",
    name: "Create Cited Zotero Note",
    slug: "create-note",
    trigger: "/create-note",
    category: "write",
    description:
      "Draft and stage a structured, reusable Zotero child or standalone note grounded in primary texts with citations and LaTeX math.",
    instructions: [
      "Draft a clean, reusable Zotero note grounded in the active paper or library synthesis:",
      "1. Gather verified evidence from the active paper (`get_active_paper_metadata`, `read_paper_pages`, `get_paper_annotations`) or across the library (`semantic_search_library`, `search_library_metadata`).",
      "2. Format the note in clean Markdown with clear section headings, concise bullets or comparison tables, human-readable inline citations like `(Author Year, p. N)` (rather than chat-only `[1]` badges), and LaTeX math (`$...$` / `$$...$$`) where helpful.",
      "3. Choose placement cleanly: child note attached to the active paper (`standalone: false`) for single-paper notes, or `standalone: true` for multi-paper syntheses.",
      "4. Stage via `create_note` so the user reviews the full note on an Approval Card before saving to Zotero.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "read_paper_pages",
      "get_paper_annotations",
      "semantic_search_library",
      "search_library_metadata",
      "create_note",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-edit-note",
    name: "Edit Note for Clarity & Structure",
    slug: "edit-note",
    trigger: "/edit-note",
    category: "write",
    description:
      "Apply surgical, diff-reviewed revisions to an existing Zotero note to tighten prose and flow while preserving voice, citations, and math.",
    instructions: [
      "Apply surgical, reviewable revisions to an existing Zotero note:",
      "1. Locate the target note via `get_paper_notes` (if no `noteKey` was provided) and read its exact content via `read_note_content`.",
      "2. Plan targeted find-and-replace hunks rather than rewriting untouched sections from scratch.",
      "3. Strictly preserve the author's arguments, voice, citation markers, `zotero://` links, and LaTeX math expressions.",
      "4. Stage each revision via `edit_note` so the user sees an inline red/green diff Approval Card and can approve or reject cleanly. If `edit_note` reports multiple matches, disambiguate with more surrounding context or `occurrenceIndex`.",
    ].join("\n"),
    allowedTools: ["get_paper_notes", "read_note_content", "edit_note"],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-check-citations",
    name: "Audit & Strengthen Note Citations",
    slug: "check-citations",
    trigger: "/check-citations",
    category: "write",
    description:
      "Verify every claim and citation in a Zotero note against primary PDF texts and propose stronger library citations via diff edits.",
    instructions: [
      "Audit every factual claim and existing citation in a Zotero note against primary PDFs in the library:",
      "1. Locate and read the complete note via `get_paper_notes` and `read_note_content`, listing all factual claims and existing citations.",
      "2. For each existing citation, verify against the cited paper's full text (`search_library_metadata`, `read_paper_pages`) to confirm the paper actually supports the claim; flag misattributed, imprecise, or weak citations.",
      "3. For unsupported claims, query `semantic_search_library` and verify candidate passages in primary PDFs via `read_paper_pages`.",
      "4. Present a concise audit report and stage targeted citation fixes/insertions via `edit_note` behind an Approval Card, explicitly reporting any claims that still lack library evidence.",
    ].join("\n"),
    allowedTools: [
      "get_paper_notes",
      "read_note_content",
      "semantic_search_library",
      "search_library_metadata",
      "read_paper_pages",
      "edit_note",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-review-note",
    name: "Review & Give Feedback on Note",
    slug: "review-note",
    trigger: "/review-note",
    category: "write",
    description:
      "Read-only academic feedback identifying unsupported claims, logical gaps, and missing counterarguments without editing the note.",
    instructions: [
      "Act as a constructive academic reviewer on the user's Zotero note **without modifying it**:",
      "1. Locate and read the full note via `get_paper_notes` and `read_note_content`.",
      "2. Spot-check key claims against cited or related library PDFs via `semantic_search_library` and `read_paper_pages`.",
      "3. Organize actionable, non-destructive feedback into:",
      "   - **Unsupported or Overstated Claims** (quoting exact sentences from the note)",
      "   - **Logical Gaps & Structural Issues**",
      "   - **Inconsistencies or Missing Counterarguments**",
      "   - **Concrete Next-Step Suggestions**",
      "4. Guardrail: Do **not** call `edit_note` unless the user explicitly asks to apply edits in a follow-up.",
    ].join("\n"),
    allowedTools: [
      "get_paper_notes",
      "read_note_content",
      "semantic_search_library",
      "read_paper_pages",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },

  // ── Library Organization & Hygiene ────────────────────────────────────────
  {
    id: "builtin-auto-tag",
    name: "Auto-Tag Papers (Reuse Vocabulary)",
    slug: "auto-tag",
    trigger: "/auto-tag",
    category: "organize",
    description:
      "Assign 2–5 consistent tags to papers while strongly reusing your existing Zotero tag vocabulary to prevent tag sprawl.",
    instructions: [
      "Apply clean, consistent tags while preventing tag sprawl:",
      "1. Fetch the user's existing tag vocabulary first via `list_library_taxonomy`.",
      "2. Inspect target item metadata via `get_active_paper_metadata` or `search_library_metadata` (and read abstract/intro via `read_paper_pages` if the abstract field is empty).",
      "3. Select 2–5 high-signal tags per paper, **strongly preferring existing library tags** unless the user supplies a custom list or explicitly asks for new tags.",
      "4. Preserve all existing user tags unless removal was explicitly requested.",
      "5. Stage all tag changes via `manage_tags` so the user reviews a visual before/after Approval Card.",
    ].join("\n"),
    allowedTools: [
      "list_library_taxonomy",
      "get_active_paper_metadata",
      "search_library_metadata",
      "read_paper_pages",
      "manage_tags",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-tag-methodology",
    name: "Tag by Methodology",
    slug: "tag-methodology",
    trigger: "/tag-methodology",
    category: "organize",
    description:
      "Classify papers strictly using a closed methodology tag taxonomy (or your custom override list).",
    instructions: [
      "Assign standardized methodology tags strictly from a closed vocabulary:",
      "- **Default Allowed Vocabulary**: `qualitative`, `quantitative`, `mixed-methods`, `experimental`, `survey`, `ethnography`, `computational`, `systems`, `benchmark`, `meta-analysis`, `theoretical` (or use the user's explicit override allowlist).",
      "1. Inspect the paper's abstract and methodology section via `get_active_paper_metadata` and `read_paper_pages` before deciding.",
      "2. **Only** apply tags from the allowlist — never invent out-of-vocabulary tags.",
      "3. Stage tag additions via `manage_tags` behind an Approval Card without removing existing unrelated tags.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "search_library_metadata",
      "read_paper_pages",
      "manage_tags",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-sort-collections",
    name: "Sort Papers into Collections",
    slug: "sort-collections",
    trigger: "/sort-collections",
    category: "organize",
    description:
      "File selected or unfiled papers into the best-matching existing Zotero collections with rationale.",
    instructions: [
      "Map the target or unfiled papers to the best-fitting existing collections in the user's Zotero hierarchy:",
      "1. Use the existing Zotero collection hierarchy already provided in context (call `list_library_taxonomy` only if the collection list was truncated or tag context is also needed).",
      "2. Read candidate item metadata via `get_active_paper_metadata` or `search_library_metadata` (and skim `read_paper_pages` if needed).",
      "3. Honor Zotero multi-collection semantics: default to **adding** items (`addCollections`) while preserving existing memberships unless the user explicitly asks to **move** (`removeCollections`).",
      "4. Stage assignments via `assign_collections` with a concise rationale per item on the Approval Card.",
    ].join("\n"),
    allowedTools: [
      "list_library_taxonomy",
      "get_active_paper_metadata",
      "search_library_metadata",
      "read_paper_pages",
      "assign_collections",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-tidy-up",
    name: "Audit & Clean Library Metadata/Tags",
    slug: "tidy-up",
    trigger: "/tidy-up",
    category: "organize",
    description:
      "Audit missing DOIs/abstracts/venues, messy tags, and unfiled items, then propose safe, bounded cleanup Approval Cards.",
    instructions: [
      "Diagnose and safely clean library metadata and organization issues in bounded, reviewable steps:",
      "1. **Read-Only Audit First**: Call `inspect_library_metadata_issues` (passing every target `itemKey` when specific papers are attached, with `lookupExternal: true` when auditing DOIs/venues/abstracts/preprint upgrades), plus `get_active_paper_metadata`, `read_paper_pages` (page 1 header), or `search_academic_papers` (OpenAlex/arXiv/Crossref) when deeper verification is needed. Call `list_library_taxonomy` only if also auditing tag sprawl or unfiled items.",
      "2. **Summarize Findings Before Writing**: Present counts and, if multiple broad cleanup categories exist without a focused user request, call `ask_user_questions` to confirm which cleanup pass to run first (or proceed directly when the user already specified a focused scope such as fixing metadata for selected papers).",
      "3. **Mandatory Metadata Safety Rules**:",
      "   - Default to filling blank fields (`overwriteExisting: false`) unless the user explicitly requests a full refresh or preprint-to-published upgrade.",
      "   - Protect technical acronyms/casing (`mRNA`, `CRISPR-Cas9`, `PyTorch`, `LoRA`, `IoT`, Roman numerals) and never strip Better BibTeX `Citation Key:` / `tex.*` lines in `Extra`.",
      "4. **One Clean Proposal Type at a Time**: Stage separate Approval Cards for `update_metadata`, `manage_tags`, and `assign_collections` instead of bundling unrelated mutations.",
    ].join("\n"),
    allowedTools: [
      "inspect_library_metadata_issues",
      "get_active_paper_metadata",
      "read_paper_pages",
      "search_academic_papers",
      "list_library_taxonomy",
      "search_library_metadata",
      "update_metadata",
      "manage_tags",
      "assign_collections",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },

  // ── External Discovery & Fast Mode ────────────────────────────────────────
  {
    id: "builtin-discover",
    name: "Discover Related Research Online",
    slug: "discover",
    trigger: "/discover",
    category: "research",
    description:
      "Find notable recent or foundational papers outside your Zotero library, deduplicate against local holdings, and offer one-click import.",
    instructions: [
      "Discover high-value papers outside the user's current Zotero library:",
      "1. **Baseline Local Coverage**: Inspect the active paper (`get_active_paper_metadata`) and quickly check related holdings (`semantic_search_library` / `search_library_metadata`) so you avoid recommending duplicates already in Zotero.",
      "2. **External Search**: Use your native web search tool, `search_academic_papers` (free multi-engine OpenAlex/arXiv/Crossref/Semantic Scholar/PubMed search), or `web_search` (plus `fetch_web_url` to verify landing pages/DOIs/open-access PDFs) to find influential precursors, recent follow-ups, or gap-filling works on arXiv, OpenReview, ACL/IEEE/ACM/Nature, Semantic Scholar, etc.",
      "3. **Present a Structured Screening Table**: Clearly separate **External Candidates (Not Yet in Library)** from local holdings, listing Title, Authors, Year, Venue, DOI/Link, and a 1-sentence **Gap Filled** rationale.",
      "4. **Guardrails & Import**: Never fabricate methods or metrics not verified in retrieved sources. Offer (or immediately stage when requested) importing selected candidates with open-access PDFs and topic-based collections via `propose_import_paper`.",
    ].join("\n"),
    allowedTools: [
      "get_active_paper_metadata",
      "semantic_search_library",
      "search_library_metadata",
      "search_academic_papers",
      "web_search",
      "fetch_web_url",
      "propose_import_paper",
    ],
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
  {
    id: "builtin-quick",
    name: "Quick Direct Answer (No Tools)",
    slug: "quick",
    trigger: "/quick",
    category: "research",
    description:
      "Answer a quick conceptual, math, or writing question directly with zero tool calls and no library search.",
    instructions: [
      "Provide a fast, direct, concise answer without invoking any Zotero search, PDF reading, or web tools:",
      "- Do not call any tools.",
      "- Answer directly from general scholarly knowledge and any text explicitly pasted or attached in the current message.",
      "- If the user asks about a specific paper in their library whose text is not in the message, briefly note that `/quick` runs without library access and suggest asking normally.",
    ].join("\n"),
    allowedTools: undefined,
    disableTools: true,
    enabled: true,
    source: "builtin",
    updatedAt: 1,
  },
];

/**
 * Parses a Markdown + YAML frontmatter `SKILL.md` document into a `PrismSkill` (`FR-8.5`).
 * Compatible with both Prism `SKILL.md` and Beaver `SKILL.md` frontmatter keys:
 * - `name` / `title`
 * - `trigger` / `slash` / `command`
 * - `description`
 * - `category` (`reading`, `annotate`, `write`, `organize`, `research`, `custom`)
 * - `allowed-tools` / `allowedTools` / `tools` (YAML inline array, multiline list, or comma-separated)
 * - `disable-tools` / `disableTools` (or explicit empty `tools: []`)
 * - `enabled`
 */
export function parseSkillMarkdown(
  rawMarkdown: string,
  options?: { id?: string; source?: "builtin" | "user" },
): PrismSkill {
  const normalized = rawMarkdown.replace(/\r\n?/g, "\n").trim();
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);

  const meta: Record<string, string | string[]> = {};
  let explicitEmptyTools = false;
  let body = normalized;

  if (fmMatch) {
    const fmLines = fmMatch[1]!.split("\n");
    body = fmMatch[2]!.trim();
    let currentListKey: string | null = null;

    for (const rawLine of fmLines) {
      const listItem = rawLine.match(/^\s*-\s+(.+)$/);
      if (listItem && currentListKey) {
        const existing = Array.isArray(meta[currentListKey])
          ? (meta[currentListKey] as string[])
          : [];
        existing.push(listItem[1]!.trim().replace(/^["']|["']$/g, ""));
        meta[currentListKey] = existing;
        continue;
      }

      const kv = rawLine.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (!kv) {
        currentListKey = null;
        continue;
      }
      const key = kv[1]!.trim().toLowerCase();
      const val = kv[2]!.trim();
      if (!val) {
        meta[key] = [];
        currentListKey = key;
      } else if (val.startsWith("[") && val.endsWith("]")) {
        const items = val
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean);
        if (items.length === 0 && (key === "tools" || key === "allowed-tools" || key === "allowedtools")) {
          explicitEmptyTools = true;
        }
        meta[key] = items;
        currentListKey = null;
      } else {
        meta[key] = val.replace(/^["']|["']$/g, "").replace(/\\"/g, '"');
        currentListKey = null;
      }
    }
  }

  const headingFallback = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const rawName =
    (typeof meta.name === "string" && meta.name.trim()) ||
    (typeof meta.title === "string" && meta.title.trim()) ||
    headingFallback ||
    "Custom Skill";
  const rawSlug =
    (typeof meta.trigger === "string" && meta.trigger.trim()) ||
    (typeof meta.slash === "string" && meta.slash.trim()) ||
    (typeof meta.command === "string" && meta.command.trim()) ||
    rawName;
  const slug = slugifySkillTrigger(rawSlug);
  const trigger = `/${slug}`;
  const description =
    (typeof meta.description === "string" && meta.description.trim()) ||
    body.replace(/^#.*$/gm, "").trim().split("\n")[0]?.slice(0, 140) ||
    "Custom research skill";

  const source = options?.source ?? "user";
  const category = normalizeSkillCategory(
    typeof meta.category === "string" ? meta.category : undefined,
    source,
  );

  const rawAllowed = meta["allowed-tools"] ?? meta.allowedtools ?? meta.tools;
  let allowedTools: string[] | undefined;
  if (Array.isArray(rawAllowed)) {
    allowedTools = rawAllowed.map((s) => s.trim()).filter(Boolean);
  } else if (typeof rawAllowed === "string" && rawAllowed.trim()) {
    allowedTools = rawAllowed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (allowedTools && allowedTools.length === 0) {
    allowedTools = undefined;
  }

  const rawDisableTools = meta["disable-tools"] ?? meta.disabletools;
  const disableTools =
    (typeof rawDisableTools === "string" && rawDisableTools.toLowerCase() === "true") ||
    explicitEmptyTools ||
    undefined;

  const enabled =
    typeof meta.enabled === "string" ? meta.enabled.toLowerCase() !== "false" : true;

  return {
    id: options?.id ?? `skill-${slug}-${Date.now().toString(36)}`,
    name: rawName,
    slug,
    trigger,
    description,
    category,
    instructions: body || `Apply the "${rawName}" workflow carefully.`,
    allowedTools,
    ...(disableTools ? { disableTools: true } : {}),
    enabled,
    source,
    updatedAt: Date.now(),
  };
}

/**
 * Serializes a `PrismSkill` back into standard `SKILL.md` Markdown + YAML frontmatter (`FR-8.5`).
 */
export function serializeSkillToMarkdown(skill: PrismSkill): string {
  const fm: string[] = [
    "---",
    `name: "${skill.name.replace(/"/g, '\\"')}"`,
    `trigger: ${skill.trigger}`,
    `description: "${skill.description.replace(/"/g, '\\"')}"`,
  ];
  if (skill.category) {
    fm.push(`category: ${skill.category}`);
  }
  if (skill.disableTools) {
    fm.push("disable-tools: true");
  } else if (skill.allowedTools && skill.allowedTools.length > 0) {
    fm.push(`allowed-tools: [${skill.allowedTools.join(", ")}]`);
  }
  if (!skill.enabled) {
    fm.push("enabled: false");
  }
  fm.push("---", "", skill.instructions.trim(), "");
  return fm.join("\n");
}

export interface SlashCommandMatch {
  query: string;
  startOffset: number;
  endOffset: number;
}

/**
 * Detects an active `/query` trigger immediately preceding the caret for `/` Skills.
 * Ignores URLs (`https://...`), mid-word slashes (`input/output`), and newlines.
 */
export function extractSlashCommandQuery(textBeforeCaret: string): SlashCommandMatch | null {
  if (!textBeforeCaret) return null;
  const normalized = textBeforeCaret.replace(/\u200B/g, "").replace(/\u00A0/g, " ");
  const slashIdx = normalized.lastIndexOf("/");
  if (slashIdx === -1) return null;

  // Must be at start of line/input or preceded by whitespace (never inside URLs or a/b ratios)
  if (slashIdx > 0) {
    const prev = normalized[slashIdx - 1]!;
    if (!/[\s([{"']/.test(prev)) {
      return null;
    }
  }

  const query = normalized.slice(slashIdx + 1);
  if (query.includes("\n") || query.includes(" ") || query.length > 44) {
    return null;
  }

  return {
    query,
    startOffset: slashIdx,
    endOffset: normalized.length,
  };
}

function slugifyMcpServerName(rawName: string, fallbackId: string): string {
  const clean = (raw: string) =>
    raw
      .trim()
      .toLowerCase()
      .replace(/^\/+/, "")
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36);
  return clean(rawName) || clean(fallbackId) || "mcp-server";
}

/**
 * Generates a collision-free `/<server>` slash trigger for an External MCP server.
 * Falls back to `/mcp-<slug>` when a skill already uses `/<slug>`.
 */
export function buildMcpServerSlashTrigger(
  server: Pick<ExternalMcpServerSummary, "id" | "name">,
  usedTriggers: Set<string>,
): string {
  const baseSlug = slugifyMcpServerName(server.name, server.id);
  let candidate = `/${baseSlug}`;
  if (usedTriggers.has(candidate.toLowerCase())) {
    const prefixed =
      baseSlug.startsWith("mcp-") || baseSlug.startsWith("mcp_") ? baseSlug : `mcp-${baseSlug}`;
    candidate = `/${prefixed}`;
  }
  let suffix = 2;
  const baseCandidate = candidate;
  while (usedTriggers.has(candidate.toLowerCase())) {
    candidate = `${baseCandidate}-${suffix}`;
    suffix += 1;
  }
  usedTriggers.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Builds `/` slash command candidates for enabled External MCP servers:
 * One server-level `/<server>` entry per enabled server (works even before clicking Test;
 * auto-discovers tools on send when cached tools are empty). Individual MCP tools are not
 * listed separately so the `/` picker stays focused on server names.
 */
export function buildMcpSlashCommandCandidates(
  externalMcpServers: ExternalMcpServerSummary[],
  usedTriggers: Set<string> = new Set(),
): SlashCommandCandidate[] {
  const out: SlashCommandCandidate[] = [];
  for (const server of externalMcpServers) {
    if (!server.enabled) continue;
    const serverTrigger = buildMcpServerSlashTrigger(server, usedTriggers);
    const toolCount = server.tools.length;
    const serverDesc =
      toolCount > 0
        ? `Use ${server.name} MCP server (${toolCount} tool${toolCount === 1 ? "" : "s"} available)`
        : `Use ${server.name} MCP server (auto-discovers tools on send)`;

    out.push({
      id: `mcp-server:${server.id}`,
      kind: "mcp",
      trigger: serverTrigger,
      label: server.name,
      description: serverDesc,
      badge: "MCP",
      serverId: server.id,
      serverName: server.name,
    });
  }
  return out;
}

/**
 * Filters slash command candidates for the interactive `/` popup picker in both the main chat
 * composer and message edit box so typing `/` displays ONLY enabled Skills and External MCP
 * servers (excluding built-in studio/feature tool shortcuts, which live in Studios, ⌘K Actions,
 * and Library right-click menus).
 */
export function filterSlashPickerCommands(
  candidates: readonly SlashCommandCandidate[],
): SlashCommandCandidate[] {
  return candidates.filter((c) => c.kind === "skill" || (c.kind === "mcp" && !c.toolName));
}

function slashCandidatePriority(item: SlashCommandCandidate): number {
  if (item.kind === "skill") return 5;
  if (item.kind === "tool") return 4.8;
  if (item.kind === "mcp") return item.toolName ? 4 : 4.5;
  return 3;
}

/**
 * Ranks `/` slash command candidates (Skills, External MCP servers & tools, Built-in Zotero tools).
 */
export function scoreAndFilterSlashCommands(
  candidates: SlashCommandCandidate[],
  query: string,
  limit = 32,
): SlashCommandCandidate[] {
  const trimmed = query.trim().replace(/^\/+/, "");
  if (!trimmed) {
    return [...candidates]
      .sort(
        (a, b) =>
          slashCandidatePriority(b) - slashCandidatePriority(a) ||
          a.trigger.localeCompare(b.trigger),
      )
      .slice(0, limit);
  }

  const scored: Array<{ item: SlashCommandCandidate; score: number }> = [];
  for (const item of candidates) {
    const trigScore = fuzzyScore(item.trigger.replace(/^\/+/, ""), trimmed) * 1.15;
    const labelScore = fuzzyScore(item.label, trimmed);
    const serverScore = item.serverName ? fuzzyScore(item.serverName, trimmed) * 0.95 : 0;
    const descScore = fuzzyScore(item.description, trimmed) * 0.65;
    const badgeScore = fuzzyScore(item.badge, trimmed) * 0.65;
    const best = Math.max(trigScore, labelScore, serverScore, descScore, badgeScore);
    if (best > 0) {
      scored.push({
        item,
        score: best + slashCandidatePriority(item) * 0.4,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.trigger.localeCompare(b.item.trigger));
  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Extracts explicitly invoked `/skill-slug`, `/mcp-server`, or `/tool_name` directives
 * from a submitted user message.
 */
export function extractExplicitSlashInvocations(
  promptText: string,
  skills: PrismSkill[],
  knownToolNames: string[],
  mcpServerTriggers: Array<{ serverId: string; trigger: string }> = [],
): {
  matchedSkillIds: string[];
  matchedToolNames: string[];
  matchedMcpServerIds: string[];
} {
  const tokens = Array.from(promptText.matchAll(/(?:^|\s)\/([a-zA-Z0-9_-]{2,80})\b/g)).map((m) =>
    m[1]!.toLowerCase(),
  );
  if (tokens.length === 0) {
    return { matchedSkillIds: [], matchedToolNames: [], matchedMcpServerIds: [] };
  }
  const tokenSet = new Set(tokens);
  const matchedSkillIds = skills
    .filter((s) => s.enabled && tokenSet.has(s.slug.toLowerCase()))
    .map((s) => s.id);
  const matchedToolNames = knownToolNames.filter((t) => tokenSet.has(t.toLowerCase()));
  const matchedMcpServerIds = mcpServerTriggers
    .filter((entry) => tokenSet.has(entry.trigger.replace(/^\/+/, "").toLowerCase()))
    .map((entry) => entry.serverId);
  return { matchedSkillIds, matchedToolNames, matchedMcpServerIds };
}
