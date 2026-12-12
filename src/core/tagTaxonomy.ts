/**
 * Pure TypeScript Controlled-Vocabulary Tag Taxonomy & Library Tag Hygiene Engine (Epic 48).
 *
 * - FR-48.1: Structured facet taxonomy model, Zero-LLM library tag harvesting bootstrapper,
 *            and lossless JSON / YAML / Markdown import & export.
 * - FR-48.2: Controlled Auto-Tagging prompt builder and deterministic pure-TS validator
 *            (`validateControlledTagAssignments`) enforcing canonical matches, synonym mappings,
 *            per-facet single/multi selection policies, and Strict Mode gating.
 * - FR-48.3: Offline deterministic Tag Hygiene analyzer (case/punctuation variants,
 *            singular/plural duplicates, taxonomy aliases, orphan single-use tags, unmapped tags)
 *            plus optional Fast-LLM & embedding-based semantic synonym clustering helpers.
 *
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import type {
  ControlledAutoTagRunStats,
  ControlledTagMatchKind,
  HarvestedLibraryTag,
  ProposedControlledTagItem,
  TagFacetSelectionMode,
  TagHygieneMergeReason,
  TagHygieneMergeSuggestion,
  TagHygieneReport,
  TagTaxonomyConfig,
  TagTaxonomyExportFormat,
  TagTaxonomyFacet,
  TagTaxonomyTagEntry,
} from "./types";

export const MAX_TAXONOMY_FACETS = 24;
export const MAX_TAGS_PER_FACET = 200;
export const MAX_ALIASES_PER_TAG = 30;
export const MAX_GLOBAL_ALIASES = 300;
export const MAX_CONTROLLED_TAG_BATCH_ITEMS = 50;
export const DEFAULT_MAX_TAGS_PER_PAPER = 6;
export const DEFAULT_FACET_MAX_SELECTIONS = 3;

export const PROPOSED_FACET_ID = "__proposed__";
export const UNGROUPED_FACET_ID = "__ungrouped__";

export const TAG_TAXONOMY_COLOR_PALETTE = [
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#10b981", // emerald
  "#06b6d4", // cyan
  "#f59e0b", // amber
  "#f43f5e", // rose
  "#6366f1", // indigo
  "#14b8a6", // teal
] as const;

export const DEFAULT_TAG_TAXONOMY_CONFIG: TagTaxonomyConfig = {
  strictMode: false,
  maxTagsPerPaper: DEFAULT_MAX_TAGS_PER_PAPER,
  facets: [],
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Ready-to-use academic starter taxonomy demonstrating hierarchical namespaces,
 * synonym aliases, and single vs. multi-select facet policies.
 */
export function buildStarterAcademicTaxonomyConfig(): TagTaxonomyConfig {
  return {
    strictMode: false,
    maxTagsPerPaper: DEFAULT_MAX_TAGS_PER_PAPER,
    facets: [
      {
        id: "facet-domain",
        name: "Domain",
        prefix: "domain/",
        description: "Primary research area or application field.",
        selectionMode: "multi",
        maxSelections: 2,
        color: "#3b82f6",
        tags: [
          { tag: "domain/nlp", description: "Natural language processing & language modeling", aliases: ["NLP", "Natural Language Processing"] },
          { tag: "domain/computer-vision", description: "Visual perception, detection, and generation", aliases: ["CV", "Computer Vision"] },
          { tag: "domain/systems", description: "Distributed, ML, and hardware systems", aliases: ["MLSys", "Distributed Systems"] },
          { tag: "domain/hci", description: "Human-computer interaction & user studies", aliases: ["HCI"] },
          { tag: "domain/healthcare", description: "Clinical, biomedical, and medical AI", aliases: ["Medical AI", "Biomedical"] },
          { tag: "domain/robotics", description: "Embodied agents, control, and manipulation", aliases: ["Embodied AI"] },
        ],
      },
      {
        id: "facet-method",
        name: "Method",
        prefix: "method/",
        description: "Core algorithmic technique, architecture, or study design.",
        selectionMode: "multi",
        maxSelections: 3,
        color: "#8b5cf6",
        tags: [
          { tag: "method/federated-learning", description: "Decentralized collaborative training across clients", aliases: ["FL", "FedAvg", "FedProx"] },
          { tag: "method/transformer", description: "Self-attention and Transformer architectures", aliases: ["Attention", "Self-Attention", "ViT"] },
          { tag: "method/diffusion", description: "Diffusion and flow-matching generative models", aliases: ["DDPM", "Flow Matching"] },
          { tag: "method/reinforcement-learning", description: "Policy optimization, RLHF, and sequential decision making", aliases: ["RL", "RLHF", "PPO", "GRPO"] },
          { tag: "method/rag", description: "Retrieval-augmented generation and external memory", aliases: ["Retrieval-Augmented Generation"] },
          { tag: "method/survey", description: "Systematic review, taxonomy, or literature survey", aliases: ["Review", "Literature Review"] },
          { tag: "method/benchmark", description: "Evaluation suite, leaderboard, or empirical benchmark", aliases: ["Evaluation"] },
        ],
      },
      {
        id: "facet-modality",
        name: "Modality",
        prefix: "modality/",
        description: "Input/output data modalities studied by the paper.",
        selectionMode: "multi",
        maxSelections: 2,
        color: "#06b6d4",
        tags: [
          { tag: "modality/text", description: "Textual corpora and symbolic documents" },
          { tag: "modality/image", description: "2D images, scans, and visual frames" },
          { tag: "modality/multimodal", description: "Joint vision-language, audio-visual, or cross-modal models", aliases: ["VLM", "Vision-Language"] },
          { tag: "modality/audio", description: "Speech, acoustics, and audio waveforms" },
          { tag: "modality/graph", description: "Networks, molecules, and relational graphs", aliases: ["GNN"] },
        ],
      },
      {
        id: "facet-dataset",
        name: "Dataset",
        prefix: "dataset/",
        description: "Key benchmark datasets evaluated in the paper.",
        selectionMode: "multi",
        maxSelections: 3,
        color: "#10b981",
        tags: [
          { tag: "dataset/imagenet", description: "ImageNet visual recognition benchmark", aliases: ["ImageNet-1K"] },
          { tag: "dataset/cifar", description: "CIFAR-10 / CIFAR-100 image classification", aliases: ["CIFAR-10", "CIFAR-100"] },
          { tag: "dataset/mmlu", description: "Massive Multitask Language Understanding benchmark" },
          { tag: "dataset/gsm8k", description: "Grade School Math 8K reasoning benchmark" },
        ],
      },
      {
        id: "facet-status",
        name: "Reading Status",
        prefix: "status/",
        description: "Workflow stage for tracking paper review progress.",
        selectionMode: "single",
        maxSelections: 1,
        color: "#f59e0b",
        tags: [
          { tag: "status/to-read", description: "Queued for reading", aliases: ["unread", "todo"] },
          { tag: "status/reading", description: "Currently reading or annotating" },
          { tag: "status/read", description: "Finished reading" },
          { tag: "status/key-reference", description: "Foundational or must-cite paper", aliases: ["must-cite", "seminal"] },
        ],
      },
    ],
    updatedAt: Date.now(),
  };
}

function cleanTagString(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!cleaned || cleaned.startsWith("_ai_")) return "";
  return cleaned;
}

export function normalizeFacetPrefix(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let trimmed = raw.trim().replace(/\s+/g, "-").slice(0, 40);
  if (!trimmed) return undefined;
  // Preserve explicit delimiter (`/` or `:`), otherwise append `/`
  if (!trimmed.endsWith("/") && !trimmed.endsWith(":")) {
    trimmed = `${trimmed}/`;
  }
  trimmed = trimmed.replace(/\/{2,}/g, "/");
  return trimmed.startsWith("_ai_") ? undefined : trimmed;
}

export function applyFacetPrefix(prefix: string | undefined, rawTag: string): string {
  const clean = cleanTagString(rawTag);
  if (!clean) return "";
  const normPrefix = normalizeFacetPrefix(prefix);
  if (!normPrefix) return clean;
  if (clean.toLowerCase().startsWith(normPrefix.toLowerCase())) {
    return `${normPrefix}${clean.slice(normPrefix.length)}`;
  }
  return `${normPrefix}${clean}`;
}

function makeSlugId(name: string, index: number): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug ? `facet-${slug}` : `facet-${index + 1}`;
}

export function clampMaxTagsPerPaper(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_MAX_TAGS_PER_PAPER;
  return Math.max(1, Math.min(20, Math.round(n)));
}

export function clampFacetMaxSelections(raw: unknown, mode: TagFacetSelectionMode): number {
  if (mode === "single") return 1;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_FACET_MAX_SELECTIONS;
  return Math.max(1, Math.min(10, Math.round(n)));
}

export function sanitizeTagTaxonomyConfig(raw: unknown): TagTaxonomyConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_TAG_TAXONOMY_CONFIG, facets: [] };
  }
  const obj = raw as Record<string, unknown>;
  const strictMode = obj.strictMode === true;
  const maxTagsPerPaper = clampMaxTagsPerPaper(obj.maxTagsPerPaper);

  const rawFacets = Array.isArray(obj.facets) ? obj.facets : [];
  const facets: TagTaxonomyFacet[] = [];
  const seenFacetIds = new Set<string>();
  const globalSeenCanonical = new Set<string>();

  for (let i = 0; i < rawFacets.length && facets.length < MAX_TAXONOMY_FACETS; i += 1) {
    const rf = rawFacets[i];
    if (!rf || typeof rf !== "object") continue;
    const fObj = rf as Record<string, unknown>;
    const name =
      typeof fObj.name === "string" && fObj.name.trim()
        ? fObj.name.trim().slice(0, 64)
        : `Facet ${i + 1}`;
    let id =
      typeof fObj.id === "string" && fObj.id.trim()
        ? fObj.id.trim().slice(0, 64)
        : makeSlugId(name, i);
    let suffix = 2;
    while (seenFacetIds.has(id)) {
      id = `${makeSlugId(name, i)}-${suffix}`;
      suffix += 1;
    }
    seenFacetIds.add(id);

    const prefix = normalizeFacetPrefix(fObj.prefix);
    const description =
      typeof fObj.description === "string" && fObj.description.trim()
        ? fObj.description.trim().slice(0, 200)
        : undefined;
    const selectionMode: TagFacetSelectionMode =
      fObj.selectionMode === "single" ? "single" : "multi";
    const maxSelections = clampFacetMaxSelections(fObj.maxSelections, selectionMode);
    const color =
      typeof fObj.color === "string" && HEX_COLOR_RE.test(fObj.color.trim())
        ? fObj.color.trim()
        : TAG_TAXONOMY_COLOR_PALETTE[facets.length % TAG_TAXONOMY_COLOR_PALETTE.length];

    const rawTags = Array.isArray(fObj.tags) ? fObj.tags : [];
    const tags: TagTaxonomyTagEntry[] = [];
    for (const rt of rawTags) {
      if (tags.length >= MAX_TAGS_PER_FACET) break;
      let tagStr = "";
      let tagDesc: string | undefined;
      let aliases: string[] | undefined;

      if (typeof rt === "string") {
        tagStr = applyFacetPrefix(prefix, rt);
      } else if (rt && typeof rt === "object") {
        const tObj = rt as Record<string, unknown>;
        tagStr = applyFacetPrefix(prefix, typeof tObj.tag === "string" ? tObj.tag : "");
        if (typeof tObj.description === "string" && tObj.description.trim()) {
          tagDesc = tObj.description.trim().slice(0, 200);
        }
        if (Array.isArray(tObj.aliases)) {
          const seenAlias = new Set<string>();
          const cleanAliases: string[] = [];
          for (const al of tObj.aliases) {
            const cleanAl = cleanTagString(al);
            if (!cleanAl) continue;
            const low = cleanAl.toLowerCase();
            if (low === tagStr.toLowerCase() || seenAlias.has(low)) continue;
            seenAlias.add(low);
            cleanAliases.push(cleanAl);
            if (cleanAliases.length >= MAX_ALIASES_PER_TAG) break;
          }
          if (cleanAliases.length > 0) aliases = cleanAliases;
        }
      }

      if (!tagStr) continue;
      const lowerTag = tagStr.toLowerCase();
      if (globalSeenCanonical.has(lowerTag)) continue;
      globalSeenCanonical.add(lowerTag);

      tags.push({
        tag: tagStr,
        ...(tagDesc ? { description: tagDesc } : {}),
        ...(aliases ? { aliases } : {}),
      });
    }

    facets.push({
      id,
      name,
      ...(prefix ? { prefix } : {}),
      ...(description ? { description } : {}),
      selectionMode,
      maxSelections,
      color,
      tags,
    });
  }

  let globalAliases: Record<string, string> | undefined;
  if (obj.globalAliases && typeof obj.globalAliases === "object") {
    const cleanGlobal: Record<string, string> = {};
    let count = 0;
    for (const [k, v] of Object.entries(obj.globalAliases as Record<string, unknown>)) {
      if (count >= MAX_GLOBAL_ALIASES) break;
      const alias = cleanTagString(k);
      const target = cleanTagString(v);
      if (!alias || !target || alias.toLowerCase() === target.toLowerCase()) continue;
      cleanGlobal[alias] = target;
      count += 1;
    }
    if (count > 0) globalAliases = cleanGlobal;
  }

  return {
    strictMode,
    maxTagsPerPaper,
    facets,
    ...(globalAliases ? { globalAliases } : {}),
    ...(typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
      ? { updatedAt: obj.updatedAt }
      : {}),
  };
}

export function countTaxonomyStats(config: TagTaxonomyConfig): {
  facetCount: number;
  tagCount: number;
  aliasCount: number;
} {
  let tagCount = 0;
  let aliasCount = Object.keys(config.globalAliases ?? {}).length;
  for (const facet of config.facets) {
    tagCount += facet.tags.length;
    for (const entry of facet.tags) {
      aliasCount += entry.aliases?.length ?? 0;
    }
  }
  return {
    facetCount: config.facets.length,
    tagCount,
    aliasCount,
  };
}

// ----------------------------------------------------------------------------
// Lookup Normalization Helpers
// ----------------------------------------------------------------------------

/**
 * Strips case and punctuation differences (`deep-learning`, `Deep Learning`, `deep_learning`)
 * into a comparable skeleton while preserving explicit namespace `/` delimiters.
 */
export function normalizeTagSkeleton(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  const segments = trimmed.split("/").map((seg) =>
    seg
      .replace(/[_.:;,\-–—]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\s+/g, ""),
  );
  return segments.filter(Boolean).join("/");
}

/**
 * Splits a tag into `{ prefix, leaf }` if it has a namespace delimiter (`/` or `:`).
 */
export function splitTagNamespace(tag: string): { prefix: string; leaf: string } {
  const slashIdx = tag.indexOf("/");
  if (slashIdx > 0 && slashIdx < tag.length - 1) {
    return {
      prefix: tag.slice(0, slashIdx + 1),
      leaf: tag.slice(slashIdx + 1),
    };
  }
  const colonIdx = tag.indexOf(":");
  if (colonIdx > 0 && colonIdx < tag.length - 1) {
    return {
      prefix: tag.slice(0, colonIdx + 1),
      leaf: tag.slice(colonIdx + 1),
    };
  }
  return { prefix: "", leaf: tag };
}

interface CanonicalTagLookupEntry {
  tag: string;
  facet: TagTaxonomyFacet;
  entry: TagTaxonomyTagEntry;
}

interface AliasLookupEntry {
  alias: string;
  canonicalTag: string;
  facet?: TagTaxonomyFacet;
}

interface TaxonomyLookupIndex {
  byLower: Map<string, CanonicalTagLookupEntry>;
  bySkeleton: Map<string, CanonicalTagLookupEntry>;
  byBareLeafLower: Map<string, CanonicalTagLookupEntry | "ambiguous">;
  aliasByLower: Map<string, AliasLookupEntry>;
  aliasBySkeleton: Map<string, AliasLookupEntry>;
  facetByLowerName: Map<string, TagTaxonomyFacet>;
}

function buildTaxonomyLookupIndex(config: TagTaxonomyConfig): TaxonomyLookupIndex {
  const byLower = new Map<string, CanonicalTagLookupEntry>();
  const bySkeleton = new Map<string, CanonicalTagLookupEntry>();
  const byBareLeafLower = new Map<string, CanonicalTagLookupEntry | "ambiguous">();
  const aliasByLower = new Map<string, AliasLookupEntry>();
  const aliasBySkeleton = new Map<string, AliasLookupEntry>();
  const facetByLowerName = new Map<string, TagTaxonomyFacet>();

  for (const facet of config.facets) {
    facetByLowerName.set(facet.name.toLowerCase(), facet);
    facetByLowerName.set(facet.id.toLowerCase(), facet);
    if (facet.prefix) {
      facetByLowerName.set(facet.prefix.toLowerCase(), facet);
      facetByLowerName.set(facet.prefix.replace(/[/:]+$/, "").toLowerCase(), facet);
    }

    for (const entry of facet.tags) {
      const record: CanonicalTagLookupEntry = { tag: entry.tag, facet, entry };
      byLower.set(entry.tag.toLowerCase(), record);
      const skel = normalizeTagSkeleton(entry.tag);
      if (skel && !bySkeleton.has(skel)) {
        bySkeleton.set(skel, record);
      }
      const { leaf } = splitTagNamespace(entry.tag);
      const leafLower = leaf.toLowerCase();
      if (leafLower && leafLower !== entry.tag.toLowerCase()) {
        const existingLeaf = byBareLeafLower.get(leafLower);
        if (!existingLeaf) {
          byBareLeafLower.set(leafLower, record);
        } else if (existingLeaf !== "ambiguous" && existingLeaf.tag !== record.tag) {
          byBareLeafLower.set(leafLower, "ambiguous");
        }
      }
      for (const alias of entry.aliases ?? []) {
        const alLower = alias.toLowerCase();
        const alRecord: AliasLookupEntry = {
          alias,
          canonicalTag: entry.tag,
          facet,
        };
        if (!aliasByLower.has(alLower)) aliasByLower.set(alLower, alRecord);
        const alSkel = normalizeTagSkeleton(alias);
        if (alSkel && !aliasBySkeleton.has(alSkel)) {
          aliasBySkeleton.set(alSkel, alRecord);
        }
      }
    }
  }

  for (const [alias, canonical] of Object.entries(config.globalAliases ?? {})) {
    const targetRecord = byLower.get(canonical.toLowerCase());
    const alRecord: AliasLookupEntry = {
      alias,
      canonicalTag: targetRecord?.tag ?? canonical,
      facet: targetRecord?.facet,
    };
    const alLower = alias.toLowerCase();
    if (!aliasByLower.has(alLower)) aliasByLower.set(alLower, alRecord);
    const alSkel = normalizeTagSkeleton(alias);
    if (alSkel && !aliasBySkeleton.has(alSkel)) {
      aliasBySkeleton.set(alSkel, alRecord);
    }
  }

  return {
    byLower,
    bySkeleton,
    byBareLeafLower,
    aliasByLower,
    aliasBySkeleton,
    facetByLowerName,
  };
}

// ----------------------------------------------------------------------------
// FR-48.1 — Harvest Bootstrapper & Merge Helpers
// ----------------------------------------------------------------------------

export function mergeTagTaxonomyConfigs(
  base: TagTaxonomyConfig,
  incoming: TagTaxonomyConfig,
): TagTaxonomyConfig {
  const cleanBase = sanitizeTagTaxonomyConfig(base);
  const cleanIncoming = sanitizeTagTaxonomyConfig(incoming);

  const mergedFacets: TagTaxonomyFacet[] = cleanBase.facets.map((f) => ({
    ...f,
    tags: f.tags.map((t) => ({
      ...t,
      ...(t.aliases ? { aliases: [...t.aliases] } : {}),
    })),
  }));

  for (const incFacet of cleanIncoming.facets) {
    const existing = mergedFacets.find(
      (f) =>
        f.id === incFacet.id ||
        f.name.toLowerCase() === incFacet.name.toLowerCase() ||
        (Boolean(f.prefix) &&
          Boolean(incFacet.prefix) &&
          f.prefix!.toLowerCase() === incFacet.prefix!.toLowerCase()),
    );
    if (!existing) {
      mergedFacets.push({
        ...incFacet,
        tags: incFacet.tags.map((t) => ({
          ...t,
          ...(t.aliases ? { aliases: [...t.aliases] } : {}),
        })),
      });
    } else {
      const existingTagByLower = new Map(existing.tags.map((t) => [t.tag.toLowerCase(), t]));
      for (const incTag of incFacet.tags) {
        const found = existingTagByLower.get(incTag.tag.toLowerCase());
        if (!found) {
          existing.tags.push({
            ...incTag,
            ...(incTag.aliases ? { aliases: [...incTag.aliases] } : {}),
          });
          existingTagByLower.set(incTag.tag.toLowerCase(), existing.tags[existing.tags.length - 1]!);
        } else {
          if (!found.description && incTag.description) {
            found.description = incTag.description;
          }
          if (incTag.aliases && incTag.aliases.length > 0) {
            const mergedAliases = new Set((found.aliases ?? []).map((a) => a.toLowerCase()));
            const nextAliases = [...(found.aliases ?? [])];
            for (const al of incTag.aliases) {
              if (!mergedAliases.has(al.toLowerCase()) && al.toLowerCase() !== found.tag.toLowerCase()) {
                mergedAliases.add(al.toLowerCase());
                nextAliases.push(al);
              }
            }
            if (nextAliases.length > 0) found.aliases = nextAliases;
          }
        }
      }
    }
  }

  return sanitizeTagTaxonomyConfig({
    strictMode: cleanBase.strictMode || cleanIncoming.strictMode,
    maxTagsPerPaper: cleanIncoming.maxTagsPerPaper ?? cleanBase.maxTagsPerPaper,
    facets: mergedFacets,
    globalAliases: {
      ...(cleanBase.globalAliases ?? {}),
      ...(cleanIncoming.globalAliases ?? {}),
    },
    updatedAt: Date.now(),
  });
}

/**
 * Bootstraps structured taxonomy facets from frequency-ranked harvested Zotero tags (Zero-LLM).
 * Automatically detects `prefix/tag` namespaces into dedicated facets when `groupByPrefix` is true.
 */
export function buildTaxonomyFromHarvestedTags(
  tags: readonly HarvestedLibraryTag[],
  options?: {
    groupByPrefix?: boolean;
    generalFacetName?: string;
    existingConfig?: TagTaxonomyConfig;
    targetFacetId?: string;
  },
): TagTaxonomyConfig {
  const existing = options?.existingConfig
    ? sanitizeTagTaxonomyConfig(options.existingConfig)
    : { ...DEFAULT_TAG_TAXONOMY_CONFIG, facets: [] };

  const cleanNames = Array.from(
    new Set(tags.map((t) => cleanTagString(t.name)).filter(Boolean)),
  );
  if (cleanNames.length === 0) return existing;

  // Insert directly into a chosen facet if requested
  if (options?.targetFacetId) {
    const target = existing.facets.find((f) => f.id === options.targetFacetId);
    if (target) {
      const nextFacets = existing.facets.map((f) => {
        if (f.id !== target.id) return f;
        const existingLower = new Set(f.tags.map((t) => t.tag.toLowerCase()));
        const additions: TagTaxonomyTagEntry[] = [];
        for (const name of cleanNames) {
          const prefixed = applyFacetPrefix(f.prefix, name);
          if (!prefixed || existingLower.has(prefixed.toLowerCase())) continue;
          existingLower.add(prefixed.toLowerCase());
          additions.push({ tag: prefixed });
        }
        return { ...f, tags: [...f.tags, ...additions] };
      });
      return sanitizeTagTaxonomyConfig({
        ...existing,
        facets: nextFacets,
        updatedAt: Date.now(),
      });
    }
  }

  const groupByPrefix = options?.groupByPrefix !== false;
  const generalFacetName = options?.generalFacetName?.trim() || "General";

  const buckets = new Map<string, { name: string; prefix?: string; tags: TagTaxonomyTagEntry[] }>();
  for (const name of cleanNames) {
    if (groupByPrefix) {
      const { prefix } = splitTagNamespace(name);
      if (prefix) {
        const key = prefix.toLowerCase();
        const labelBase = prefix.replace(/[/:]+$/, "");
        const displayName = labelBase.charAt(0).toUpperCase() + labelBase.slice(1);
        const bucket = buckets.get(key) ?? { name: displayName, prefix, tags: [] };
        bucket.tags.push({ tag: name });
        buckets.set(key, bucket);
        continue;
      }
    }
    const genBucket = buckets.get("__general__") ?? { name: generalFacetName, tags: [] };
    genBucket.tags.push({ tag: name });
    buckets.set("__general__", genBucket);
  }

  const incomingFacets: TagTaxonomyFacet[] = [];
  let idx = 0;
  for (const [, bucket] of buckets.entries()) {
    incomingFacets.push({
      id: makeSlugId(bucket.name, idx),
      name: bucket.name,
      ...(bucket.prefix ? { prefix: bucket.prefix } : {}),
      selectionMode: "multi",
      maxSelections: DEFAULT_FACET_MAX_SELECTIONS,
      color: TAG_TAXONOMY_COLOR_PALETTE[idx % TAG_TAXONOMY_COLOR_PALETTE.length],
      tags: bucket.tags,
    });
    idx += 1;
  }

  return mergeTagTaxonomyConfigs(existing, {
    strictMode: existing.strictMode,
    maxTagsPerPaper: existing.maxTagsPerPaper,
    facets: incomingFacets,
    updatedAt: Date.now(),
  });
}

// ----------------------------------------------------------------------------
// FR-48.1 — JSON / YAML / Markdown Import & Export
// ----------------------------------------------------------------------------

function yamlQuote(raw: string): string {
  if (!raw) return '""';
  if (/^[a-zA-Z0-9._/@ -]+$/.test(raw) && !/^(true|false|null|yes|no|on|off|\d+(\.\d+)?)$/i.test(raw.trim())) {
    if (!raw.startsWith(" ") && !raw.endsWith(" ") && !raw.startsWith("-")) {
      return raw;
    }
  }
  return JSON.stringify(raw);
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return String(JSON.parse(trimmed));
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

export function serializeTagTaxonomyToJson(config: TagTaxonomyConfig): string {
  const clean = sanitizeTagTaxonomyConfig(config);
  return JSON.stringify(
    {
      schemaVersion: 1,
      strictMode: clean.strictMode,
      maxTagsPerPaper: clean.maxTagsPerPaper ?? DEFAULT_MAX_TAGS_PER_PAPER,
      facets: clean.facets,
      ...(clean.globalAliases ? { globalAliases: clean.globalAliases } : {}),
    },
    null,
    2,
  );
}

export function serializeTagTaxonomyToYaml(config: TagTaxonomyConfig): string {
  const clean = sanitizeTagTaxonomyConfig(config);
  const lines: string[] = [
    "# Prism Controlled Tag Taxonomy (YAML)",
    `strictMode: ${clean.strictMode ? "true" : "false"}`,
    `maxTagsPerPaper: ${clean.maxTagsPerPaper ?? DEFAULT_MAX_TAGS_PER_PAPER}`,
    "facets:",
  ];
  if (clean.facets.length === 0) {
    lines[lines.length - 1] = "facets: []";
  } else {
    for (const facet of clean.facets) {
      lines.push(`  - name: ${yamlQuote(facet.name)}`);
      lines.push(`    id: ${yamlQuote(facet.id)}`);
      if (facet.prefix) lines.push(`    prefix: ${yamlQuote(facet.prefix)}`);
      if (facet.description) lines.push(`    description: ${yamlQuote(facet.description)}`);
      lines.push(`    selectionMode: ${facet.selectionMode}`);
      lines.push(`    maxSelections: ${facet.maxSelections}`);
      if (facet.color) lines.push(`    color: ${yamlQuote(facet.color)}`);
      if (facet.tags.length === 0) {
        lines.push("    tags: []");
      } else {
        lines.push("    tags:");
        for (const entry of facet.tags) {
          lines.push(`      - tag: ${yamlQuote(entry.tag)}`);
          if (entry.description) {
            lines.push(`        description: ${yamlQuote(entry.description)}`);
          }
          if (entry.aliases && entry.aliases.length > 0) {
            lines.push(
              `        aliases: [${entry.aliases.map((a) => yamlQuote(a)).join(", ")}]`,
            );
          }
        }
      }
    }
  }
  if (clean.globalAliases && Object.keys(clean.globalAliases).length > 0) {
    lines.push("globalAliases:");
    for (const [alias, target] of Object.entries(clean.globalAliases)) {
      lines.push(`  ${yamlQuote(alias)}: ${yamlQuote(target)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export function serializeTagTaxonomyToMarkdown(config: TagTaxonomyConfig): string {
  const clean = sanitizeTagTaxonomyConfig(config);
  const lines: string[] = [
    "# Prism Tag Taxonomy",
    "",
    `- Strict Mode: ${clean.strictMode ? "true" : "false"}`,
    `- Max Tags Per Paper: ${clean.maxTagsPerPaper ?? DEFAULT_MAX_TAGS_PER_PAPER}`,
    "",
  ];
  for (const facet of clean.facets) {
    const metaParts: string[] = [];
    if (facet.prefix) metaParts.push(`\`${facet.prefix}\``);
    metaParts.push(
      facet.selectionMode === "single"
        ? "single-select"
        : `multi-select, max ${facet.maxSelections}`,
    );
    lines.push(`## ${facet.name} (${metaParts.join(" · ")})`);
    if (facet.description) {
      lines.push(`> ${facet.description}`);
    }
    for (const entry of facet.tags) {
      let item = `- \`${entry.tag}\``;
      if (entry.description) item += ` — ${entry.description}`;
      if (entry.aliases && entry.aliases.length > 0) {
        item += ` (aliases: ${entry.aliases.join(", ")})`;
      }
      lines.push(item);
    }
    lines.push("");
  }
  if (clean.globalAliases && Object.keys(clean.globalAliases).length > 0) {
    lines.push("## Global Aliases");
    for (const [alias, target] of Object.entries(clean.globalAliases)) {
      lines.push(`- \`${alias}\` -> \`${target}\``);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function parseInlineYamlArray(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let cur = "";
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDouble) {
      cur += ch;
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      cur += ch;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      cur += ch;
      continue;
    }
    if (ch === "," && !inDouble && !inSingle) {
      const val = unquoteYamlScalar(cur);
      if (val) items.push(val);
      cur = "";
      continue;
    }
    cur += ch;
  }
  const last = unquoteYamlScalar(cur);
  if (last) items.push(last);
  return items;
}

function parseYamlTaxonomy(rawText: string): TagTaxonomyConfig | null {
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  let strictMode = false;
  let maxTagsPerPaper = DEFAULT_MAX_TAGS_PER_PAPER;
  const facets: TagTaxonomyFacet[] = [];
  const globalAliases: Record<string, string> = {};

  let section: "root" | "facets" | "globalAliases" = "root";
  let currentFacet: TagTaxonomyFacet | null = null;
  let currentTag: TagTaxonomyTagEntry | null = null;
  let inTags = false;
  let inAliasesList = false;

  const parseKeyValue = (text: string): { key: string; value: string } | null => {
    const idx = text.indexOf(":");
    if (idx <= 0) return null;
    const key = unquoteYamlScalar(text.slice(0, idx));
    const value = text.slice(idx + 1).trim();
    return { key, value };
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = rawLine.length - rawLine.trimStart().length;

    if (indent === 0) {
      inTags = false;
      inAliasesList = false;
      currentTag = null;
      const kv = parseKeyValue(trimmed);
      if (!kv) continue;
      if (kv.key === "strictMode" || kv.key === "strict_mode") {
        strictMode = /^true$/i.test(unquoteYamlScalar(kv.value));
        section = "root";
      } else if (kv.key === "maxTagsPerPaper" || kv.key === "max_tags_per_paper") {
        maxTagsPerPaper = clampMaxTagsPerPaper(unquoteYamlScalar(kv.value));
        section = "root";
      } else if (kv.key === "facets") {
        section = "facets";
      } else if (kv.key === "globalAliases" || kv.key === "global_aliases") {
        section = "globalAliases";
      }
      continue;
    }

    if (section === "globalAliases") {
      const kv = parseKeyValue(trimmed);
      if (kv && kv.key && kv.value) {
        globalAliases[kv.key] = unquoteYamlScalar(kv.value);
      }
      continue;
    }

    if (section === "facets") {
      // New facet entry at indent 2 (e.g. "  - name: Method")
      if (indent <= 3 && trimmed.startsWith("- ")) {
        inTags = false;
        inAliasesList = false;
        currentTag = null;
        const rest = trimmed.slice(2).trim();
        const kv = parseKeyValue(rest);
        currentFacet = {
          id: "",
          name: kv?.key === "name" ? unquoteYamlScalar(kv.value) : `Facet ${facets.length + 1}`,
          selectionMode: "multi",
          maxSelections: DEFAULT_FACET_MAX_SELECTIONS,
          tags: [],
        };
        if (kv && kv.key !== "name") {
          if (kv.key === "id") currentFacet.id = unquoteYamlScalar(kv.value);
          else if (kv.key === "prefix") currentFacet.prefix = unquoteYamlScalar(kv.value);
        }
        facets.push(currentFacet);
        continue;
      }

      if (!currentFacet) continue;

      // Facet-level keys (typically indent 4)
      if (!inTags || indent <= 4) {
        inAliasesList = false;
        const kv = parseKeyValue(trimmed);
        if (!kv) continue;
        if (kv.key === "tags") {
          inTags = kv.value !== "[]";
          currentTag = null;
          if (kv.value.startsWith("[")) {
            for (const item of parseInlineYamlArray(kv.value)) {
              currentFacet.tags.push({ tag: item });
            }
            inTags = false;
          }
          continue;
        }
        inTags = false;
        if (kv.key === "name") currentFacet.name = unquoteYamlScalar(kv.value);
        else if (kv.key === "id") currentFacet.id = unquoteYamlScalar(kv.value);
        else if (kv.key === "prefix") currentFacet.prefix = unquoteYamlScalar(kv.value);
        else if (kv.key === "description") currentFacet.description = unquoteYamlScalar(kv.value);
        else if (kv.key === "selectionMode" || kv.key === "selection_mode") {
          currentFacet.selectionMode =
            unquoteYamlScalar(kv.value).toLowerCase() === "single" ? "single" : "multi";
        } else if (kv.key === "maxSelections" || kv.key === "max_selections") {
          currentFacet.maxSelections = clampFacetMaxSelections(
            unquoteYamlScalar(kv.value),
            currentFacet.selectionMode,
          );
        } else if (kv.key === "color") {
          currentFacet.color = unquoteYamlScalar(kv.value);
        }
        continue;
      }

      // Inside `tags:` list
      if (inTags) {
        if (trimmed.startsWith("- ")) {
          const rest = trimmed.slice(2).trim();
          if (inAliasesList && currentTag && indent >= 9) {
            const val = unquoteYamlScalar(rest);
            if (val) {
              currentTag.aliases = [...(currentTag.aliases ?? []), val];
            }
            continue;
          }
          inAliasesList = false;
          const kv = parseKeyValue(rest);
          if (kv && kv.key === "tag") {
            currentTag = { tag: unquoteYamlScalar(kv.value) };
            currentFacet.tags.push(currentTag);
          } else if (!kv) {
            currentTag = { tag: unquoteYamlScalar(rest) };
            currentFacet.tags.push(currentTag);
          }
          continue;
        }
        if (currentTag) {
          const kv = parseKeyValue(trimmed);
          if (!kv) continue;
          if (kv.key === "description") {
            currentTag.description = unquoteYamlScalar(kv.value);
            inAliasesList = false;
          } else if (kv.key === "aliases") {
            if (kv.value.startsWith("[")) {
              const arr = parseInlineYamlArray(kv.value);
              if (arr.length > 0) currentTag.aliases = arr;
              inAliasesList = false;
            } else if (!kv.value) {
              inAliasesList = true;
            }
          }
        }
      }
    }
  }

  if (facets.length === 0 && Object.keys(globalAliases).length === 0) {
    return null;
  }

  return sanitizeTagTaxonomyConfig({
    strictMode,
    maxTagsPerPaper,
    facets,
    ...(Object.keys(globalAliases).length > 0 ? { globalAliases } : {}),
    updatedAt: Date.now(),
  });
}

function parseMarkdownTaxonomy(rawText: string): TagTaxonomyConfig | null {
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  let strictMode = false;
  let maxTagsPerPaper = DEFAULT_MAX_TAGS_PER_PAPER;
  const facets: TagTaxonomyFacet[] = [];
  const globalAliases: Record<string, string> = {};
  let currentFacet: TagTaxonomyFacet | null = null;
  let inGlobalAliases = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Metadata lines under H1
    const strictMatch = trimmed.match(/^[-*]\s*strict\s*mode\s*:\s*(true|false|yes|no|on|off)/i);
    if (strictMatch && !currentFacet) {
      strictMode = /^(true|yes|on)$/i.test(strictMatch[1]!);
      continue;
    }
    const maxMatch = trimmed.match(/^[-*]\s*max\s*tags\s*per\s*paper\s*:\s*(\d+)/i);
    if (maxMatch && !currentFacet) {
      maxTagsPerPaper = clampMaxTagsPerPaper(Number(maxMatch[1]));
      continue;
    }

    // Facet heading: `## Method (\`method/\` · multi-select, max 3)`
    const headingMatch = trimmed.match(/^##+\s+(.+)$/);
    if (headingMatch) {
      const heading = headingMatch[1]!.trim();
      if (/^global\s+aliases$/i.test(heading)) {
        inGlobalAliases = true;
        currentFacet = null;
        continue;
      }
      inGlobalAliases = false;

      let name = heading;
      let prefix: string | undefined;
      let selectionMode: TagFacetSelectionMode = "multi";
      let maxSelections = DEFAULT_FACET_MAX_SELECTIONS;

      const parenMatch = heading.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      if (parenMatch) {
        name = parenMatch[1]!.trim();
        const meta = parenMatch[2]!;
        const prefixMatch = meta.match(/`([^`]+)`/);
        if (prefixMatch) {
          prefix = normalizeFacetPrefix(prefixMatch[1]);
        }
        if (/single(?:-select)?/i.test(meta)) {
          selectionMode = "single";
          maxSelections = 1;
        } else {
          const maxSelMatch = meta.match(/max\s*(\d+)/i);
          if (maxSelMatch) {
            maxSelections = clampFacetMaxSelections(Number(maxSelMatch[1]), "multi");
          }
        }
      }

      currentFacet = {
        id: makeSlugId(name, facets.length),
        name,
        ...(prefix ? { prefix } : {}),
        selectionMode,
        maxSelections,
        color: TAG_TAXONOMY_COLOR_PALETTE[facets.length % TAG_TAXONOMY_COLOR_PALETTE.length],
        tags: [],
      };
      facets.push(currentFacet);
      continue;
    }

    // Blockquote description for current facet
    if (trimmed.startsWith(">") && currentFacet && !currentFacet.description) {
      const desc = trimmed.replace(/^>+\s*/, "").trim();
      if (desc) currentFacet.description = desc;
      continue;
    }

    // Bullet item
    const bulletMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (!bulletMatch) continue;
    const body = bulletMatch[1]!.trim();

    if (inGlobalAliases) {
      const aliasPair = body.match(/^`?([^`]+?)`?\s*(?:->|=>|→)\s*`?([^`]+?)`?$/);
      if (aliasPair) {
        globalAliases[aliasPair[1]!.trim()] = aliasPair[2]!.trim();
      }
      continue;
    }

    if (!currentFacet) {
      currentFacet = {
        id: "facet-general",
        name: "General",
        selectionMode: "multi",
        maxSelections: DEFAULT_FACET_MAX_SELECTIONS,
        color: TAG_TAXONOMY_COLOR_PALETTE[0],
        tags: [],
      };
      facets.push(currentFacet);
    }

    let remaining = body;
    let aliases: string[] | undefined;
    const aliasesMatch = remaining.match(/\(\s*aliases?\s*:\s*([^)]+)\)\s*$/i);
    if (aliasesMatch) {
      aliases = aliasesMatch[1]!
        .split(/[,;]+/)
        .map((s) => s.replace(/^`|`$/g, "").trim())
        .filter(Boolean);
      remaining = remaining.slice(0, aliasesMatch.index).trim();
    }

    let tag: string;
    let description: string | undefined;

    const codeFirst = remaining.match(/^`([^`]+)`(?:\s*(?:—|–|-|:)\s*(.+))?$/);
    if (codeFirst) {
      tag = codeFirst[1]!.trim();
      description = codeFirst[2]?.trim() || undefined;
    } else {
      const splitDesc = remaining.match(/^(.+?)\s+(?:—|–)\s+(.+)$/);
      if (splitDesc) {
        tag = splitDesc[1]!.trim();
        description = splitDesc[2]!.trim();
      } else {
        tag = remaining.trim();
      }
    }

    if (tag) {
      currentFacet.tags.push({
        tag,
        ...(description ? { description } : {}),
        ...(aliases && aliases.length > 0 ? { aliases } : {}),
      });
    }
  }

  if (facets.length === 0 && Object.keys(globalAliases).length === 0) {
    return null;
  }

  return sanitizeTagTaxonomyConfig({
    strictMode,
    maxTagsPerPaper,
    facets,
    ...(Object.keys(globalAliases).length > 0 ? { globalAliases } : {}),
    updatedAt: Date.now(),
  });
}

export type ParseTagTaxonomyResult =
  | { ok: true; format: TagTaxonomyExportFormat; config: TagTaxonomyConfig }
  | { ok: false; error: string };

/**
 * Auto-detects and parses JSON, YAML, or Markdown taxonomy definitions into a sanitized
 * `TagTaxonomyConfig`. Also accepts a plain newline/comma list of tags gracefully.
 */
export function parseTagTaxonomyText(rawText: string): ParseTagTaxonomyResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: "Taxonomy input is empty." };
  }

  // 1. JSON
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const harvested: HarvestedLibraryTag[] = parsed
          .filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
          .map((name) => ({ name, count: 1 }));
        if (harvested.length === 0) {
          return { ok: false, error: "JSON array did not contain any valid tag strings." };
        }
        return {
          ok: true,
          format: "json",
          config: buildTaxonomyFromHarvestedTags(harvested, { groupByPrefix: true }),
        };
      }
      if (parsed && typeof parsed === "object") {
        const cfg = sanitizeTagTaxonomyConfig(parsed);
        return { ok: true, format: "json", config: cfg };
      }
      return { ok: false, error: "JSON taxonomy must be an object or array of tags." };
    } catch {
      return { ok: false, error: "Invalid JSON syntax." };
    }
  }

  // 2. YAML (check before Markdown because YAML files often start with `# comment` lines)
  const looksYaml =
    /^(?:facets|strictMode|strict_mode|maxTagsPerPaper|max_tags_per_paper|globalAliases|global_aliases)\s*:/m.test(
      trimmed,
    );
  if (looksYaml) {
    const yml = parseYamlTaxonomy(trimmed);
    if (yml) return { ok: true, format: "yaml", config: yml };
  }

  // 3. Markdown (headings or bulleted backtick tags)
  const looksMarkdown =
    /^#{1,3}\s+/m.test(trimmed) || /^[-*+]\s+`[^`]+`/m.test(trimmed);
  if (looksMarkdown) {
    const md = parseMarkdownTaxonomy(trimmed);
    if (md) return { ok: true, format: "markdown", config: md };
  }

  // 4. Try Markdown fallback, then YAML fallback, then plain tag list
  const mdFallback = parseMarkdownTaxonomy(trimmed);
  if (mdFallback) return { ok: true, format: "markdown", config: mdFallback };

  const yamlFallback = parseYamlTaxonomy(trimmed);
  if (yamlFallback) return { ok: true, format: "yaml", config: yamlFallback };

  const plainTags = trimmed
    .split(/[\r\n,]+/)
    .map((s) => s.replace(/^[-*•]\s*/, "").replace(/^`|`$/g, "").trim())
    .filter(Boolean)
    .map((name) => ({ name, count: 1 }));
  if (plainTags.length > 0) {
    return {
      ok: true,
      format: "markdown",
      config: buildTaxonomyFromHarvestedTags(plainTags, { groupByPrefix: true }),
    };
  }

  return { ok: false, error: "Could not recognize JSON, YAML, or Markdown taxonomy structure." };
}

// ----------------------------------------------------------------------------
// FR-48.2 — Controlled Auto-Tagging Prompt & Deterministic Pure-TS Validator
// ----------------------------------------------------------------------------

export interface ControlledTagPaperInput {
  itemKey: string;
  title: string;
  authors?: string;
  year?: string;
  venue?: string;
  abstractSnippet?: string;
  pdfExcerpt?: string;
  existingTags: string[];
}

export interface ValidatedControlledPaperTags {
  itemKey: string;
  paperTitle: string;
  existingTags: string[];
  controlledTags: ProposedControlledTagItem[];
  addTags: string[];
  canonicalCount: number;
  synonymCount: number;
  newCandidateCount: number;
  droppedStrictCount: number;
}

export function buildControlledTagPrompt(input: {
  papers: ControlledTagPaperInput[];
  taxonomy: TagTaxonomyConfig;
  libraryTopTags?: HarvestedLibraryTag[];
  userInstruction?: string;
}): { system: string; user: string } {
  const taxonomy = sanitizeTagTaxonomyConfig(input.taxonomy);
  const hasFacets = taxonomy.facets.some((f) => f.tags.length > 0);
  const maxPerPaper = taxonomy.maxTagsPerPaper ?? DEFAULT_MAX_TAGS_PER_PAPER;

  const taxonomyBlock = hasFacets
    ? taxonomy.facets
        .map((f) => {
          const policy =
            f.selectionMode === "single"
              ? "Single-select (AT MOST 1 tag)"
              : `Multi-select (AT MOST ${f.maxSelections} tags)`;
          const header = `Facet "${f.name}"${f.prefix ? ` (prefix: ${f.prefix})` : ""} — ${policy}${f.description ? ` — ${f.description}` : ""}`;
          const tagLines = f.tags.map((t) => {
            const parts = [`  - ${t.tag}`];
            if (t.description) parts.push(`: ${t.description}`);
            if (t.aliases && t.aliases.length > 0) {
              parts.push(` [aliases: ${t.aliases.join(", ")}]`);
            }
            return parts.join("");
          });
          return [header, ...tagLines].join("\n");
        })
        .join("\n\n")
    : `No custom facet taxonomy configured yet. Strongly prefer reusing existing library tags:\n${(
        input.libraryTopTags ?? []
      )
        .slice(0, 80)
        .map((t) => `${t.name} (${t.count})`)
        .join(", ") || "(empty library vocabulary)"}`;

  const strictRule = taxonomy.strictMode
    ? "STRICT MODE IS ON: You MUST ONLY output tags from the Allowed Taxonomy above. Never invent new tags outside the vocabulary."
    : "FLEXIBLE MODE: Strongly prefer tags from the Allowed Taxonomy above. Only if a paper clearly needs an essential concept missing from the taxonomy, you may propose at most 1–2 concise new candidate tags (they will be flagged unchecked for user review).";

  const system = [
    "You are Prism's Controlled-Vocabulary Academic Tagger.",
    "Assign accurate, disciplined Zotero tags to each paper strictly grounded in the provided title, abstract, and PDF excerpt.",
    strictRule,
    `Respect per-facet selection limits and assign at most ${maxPerPaper} tags per paper.`,
    "Do NOT repeat tags already listed in a paper's `existingTags`.",
    "For EVERY tag, provide a concise 1-line `evidence` justification grounded directly in the paper's content (<= 140 chars).",
    'Respond with STRICT JSON ONLY matching this exact schema (no markdown commentary outside JSON):',
    '{"items":[{"itemKey":"KEY","tags":[{"tag":"exact/tag","facet":"Facet Name","evidence":"1-line grounded justification"}]}]}',
  ].join("\n");

  const papersPayload = input.papers.map((p) => ({
    itemKey: p.itemKey,
    title: p.title,
    ...(p.authors ? { authors: p.authors } : {}),
    ...(p.year ? { year: p.year } : {}),
    ...(p.venue ? { venue: p.venue } : {}),
    ...(p.abstractSnippet ? { abstract: p.abstractSnippet.slice(0, 1200) } : {}),
    ...(p.pdfExcerpt ? { pdfExcerpt: p.pdfExcerpt.slice(0, 1200) } : {}),
    existingTags: p.existingTags,
  }));

  const userParts = [
    "### Allowed Taxonomy",
    taxonomyBlock,
    ...(input.userInstruction?.trim()
      ? ["", "### User Guidance", input.userInstruction.trim().slice(0, 500)]
      : []),
    "",
    "### Papers to Tag",
    JSON.stringify(papersPayload, null, 2),
  ];

  return { system, user: userParts.join("\n") };
}

function extractFirstJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Strip fenced ```json ... ``` blocks first
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1]!.trim() : trimmed;

  try {
    const parsed: unknown = JSON.parse(candidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to brace scan
  }

  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Pure-TS deterministic validator for Controlled Auto-Tagging (`FR-48.2`).
 * Maps aliases/synonyms -> canonical tags, classifies canonical vs. synonym vs. new_candidate,
 * enforces per-facet `single` vs. `multi(max N)` quotas, drops unapproved new tags under
 * `strictMode`, and marks `new_candidate` tags unchecked (`selected: false`) by default.
 */
export function validateControlledTagAssignments(input: {
  rawText: string;
  papers: ControlledTagPaperInput[];
  taxonomy: TagTaxonomyConfig;
  libraryTopTags?: HarvestedLibraryTag[];
  idPrefix?: string;
}): {
  results: ValidatedControlledPaperTags[];
  stats: ControlledAutoTagRunStats;
  parseError?: string;
} {
  const taxonomy = sanitizeTagTaxonomyConfig(input.taxonomy);
  const lookup = buildTaxonomyLookupIndex(taxonomy);
  const hasFacets = taxonomy.facets.some((f) => f.tags.length > 0);
  const maxPerPaper = taxonomy.maxTagsPerPaper ?? DEFAULT_MAX_TAGS_PER_PAPER;
  const paperByKey = new Map(input.papers.map((p) => [p.itemKey, p]));
  const paperByUpperKey = new Map(input.papers.map((p) => [p.itemKey.toUpperCase(), p]));
  const paperByNormTitle = new Map(
    input.papers.map((p) => [p.title.trim().toLowerCase().replace(/\s+/g, " "), p]),
  );

  // Library vocabulary fallback index when no taxonomy facets are defined yet
  const libByLower = new Map<string, string>();
  const libBySkeleton = new Map<string, string>();
  for (const t of input.libraryTopTags ?? []) {
    const clean = cleanTagString(t.name);
    if (!clean) continue;
    if (!libByLower.has(clean.toLowerCase())) libByLower.set(clean.toLowerCase(), clean);
    const skel = normalizeTagSkeleton(clean);
    if (skel && !libBySkeleton.has(skel)) libBySkeleton.set(skel, clean);
  }

  const parsed = extractFirstJsonObject(input.rawText);
  if (!parsed) {
    return {
      results: [],
      stats: {
        totalPapers: input.papers.length,
        taggedPapers: 0,
        canonicalCount: 0,
        synonymCount: 0,
        newCandidateCount: 0,
        droppedStrictCount: 0,
        skippedProtectedCount: 0,
        usedFallbackLibraryVocabulary: !hasFacets,
      },
      parseError: "Model response did not contain valid JSON tag assignments.",
    };
  }

  const rawItems: unknown[] = Array.isArray(parsed.items)
    ? parsed.items
    : Array.isArray(parsed.papers)
      ? parsed.papers
      : Array.isArray(parsed.tags) && input.papers.length === 1
        ? [{ itemKey: input.papers[0]!.itemKey, tags: parsed.tags }]
        : [];

  // Merge tags per resolved paper (handles case-mismatched keys, title fallback,
  // single-paper omitted itemKey, and duplicate itemKey entries from noisy models).
  const mergedRawTagsByPaperKey = new Map<string, unknown[]>();
  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== "object") continue;
    const itemObj = rawItem as Record<string, unknown>;
    const rawKey = typeof itemObj.itemKey === "string" ? itemObj.itemKey.trim() : "";
    const rawTitle =
      typeof itemObj.title === "string"
        ? itemObj.title.trim().toLowerCase().replace(/\s+/g, " ")
        : "";
    let paper =
      (rawKey ? (paperByKey.get(rawKey) ?? paperByUpperKey.get(rawKey.toUpperCase())) : undefined) ??
      (rawTitle ? paperByNormTitle.get(rawTitle) : undefined);
    if (!paper && input.papers.length === 1 && rawItems.length === 1) {
      paper = input.papers[0];
    }
    if (!paper) continue;
    const rawTags = Array.isArray(itemObj.tags) ? itemObj.tags : [];
    const existingList = mergedRawTagsByPaperKey.get(paper.itemKey) ?? [];
    existingList.push(...rawTags);
    mergedRawTagsByPaperKey.set(paper.itemKey, existingList);
  }

  const results: ValidatedControlledPaperTags[] = [];
  let totalCanonical = 0;
  let totalSynonym = 0;
  let totalNewCandidate = 0;
  let totalDroppedStrict = 0;

  for (const [resolvedKey, rawTags] of mergedRawTagsByPaperKey.entries()) {
    const paper = paperByKey.get(resolvedKey);
    if (!paper) continue;

    const existingLower = new Set(paper.existingTags.map((t) => t.toLowerCase()));
    // Count existing canonical tags per facet to respect single-select / multi-select limits
    const existingFacetCounts = new Map<string, number>();
    for (const exTag of paper.existingTags) {
      const match = lookup.byLower.get(exTag.toLowerCase());
      if (match) {
        existingFacetCounts.set(
          match.facet.id,
          (existingFacetCounts.get(match.facet.id) ?? 0) + 1,
        );
      }
    }

    interface ResolvedCandidate {
      tag: string;
      facetId: string;
      facetLabel: string;
      facetColor?: string;
      matchKind: ControlledTagMatchKind;
      mappedFrom?: string;
      evidence?: string;
      facet?: TagTaxonomyFacet;
    }

    const resolvedCandidates: ResolvedCandidate[] = [];
    const seenAssignedLower = new Set<string>();
    let paperDroppedStrict = 0;

    for (const rt of rawTags) {
      let rawTagStr = "";
      let rawFacetHint = "";
      let evidence: string | undefined;

      if (typeof rt === "string") {
        rawTagStr = cleanTagString(rt);
      } else if (rt && typeof rt === "object") {
        const tObj = rt as Record<string, unknown>;
        rawTagStr = cleanTagString(tObj.tag);
        rawFacetHint = typeof tObj.facet === "string" ? tObj.facet.trim() : "";
        if (typeof tObj.evidence === "string" && tObj.evidence.trim()) {
          evidence = tObj.evidence.replace(/\s+/g, " ").trim().slice(0, 180);
        }
      }
      if (!rawTagStr) continue;

      let resolved: ResolvedCandidate | null = null;

      if (hasFacets) {
        const lower = rawTagStr.toLowerCase();
        const skel = normalizeTagSkeleton(rawTagStr);
        const hintedFacet = rawFacetHint
          ? lookup.facetByLowerName.get(rawFacetHint.toLowerCase())
          : undefined;

        // 1. Exact canonical match
        const exactCanon = lookup.byLower.get(lower);
        if (exactCanon) {
          resolved = {
            tag: exactCanon.tag,
            facetId: exactCanon.facet.id,
            facetLabel: exactCanon.facet.name,
            facetColor: exactCanon.facet.color,
            matchKind: "canonical",
            evidence,
            facet: exactCanon.facet,
          };
        }

        // 2. Prefixed match via hinted facet (e.g. "federated-learning" with facet "Method")
        if (!resolved && hintedFacet?.prefix) {
          const prefixed = applyFacetPrefix(hintedFacet.prefix, rawTagStr);
          const hit =
            lookup.byLower.get(prefixed.toLowerCase()) ??
            lookup.bySkeleton.get(normalizeTagSkeleton(prefixed));
          if (hit) {
            const isExactForm = hit.tag.toLowerCase() === prefixed.toLowerCase();
            resolved = {
              tag: hit.tag,
              facetId: hit.facet.id,
              facetLabel: hit.facet.name,
              facetColor: hit.facet.color,
              matchKind: isExactForm ? "canonical" : "synonym",
              ...(!isExactForm ? { mappedFrom: rawTagStr } : {}),
              evidence,
              facet: hit.facet,
            };
          }
        }

        // 3. Configured synonym / alias match (exact or skeleton)
        if (!resolved) {
          const aliasHit =
            lookup.aliasByLower.get(lower) ??
            (skel ? lookup.aliasBySkeleton.get(skel) : undefined);
          if (aliasHit) {
            const canonMeta = lookup.byLower.get(aliasHit.canonicalTag.toLowerCase());
            const facet = canonMeta?.facet ?? aliasHit.facet;
            resolved = {
              tag: canonMeta?.tag ?? aliasHit.canonicalTag,
              facetId: facet?.id ?? UNGROUPED_FACET_ID,
              facetLabel: facet?.name ?? "Vocabulary",
              facetColor: facet?.color,
              matchKind: "synonym",
              mappedFrom: rawTagStr,
              evidence,
              facet,
            };
          }
        }

        // 4. Case/punctuation skeleton match against canonical taxonomy
        if (!resolved && skel) {
          const skelCanon = lookup.bySkeleton.get(skel);
          if (skelCanon) {
            resolved = {
              tag: skelCanon.tag,
              facetId: skelCanon.facet.id,
              facetLabel: skelCanon.facet.name,
              facetColor: skelCanon.facet.color,
              matchKind: "synonym",
              mappedFrom: rawTagStr,
              evidence,
              facet: skelCanon.facet,
            };
          }
        }

        // 5. Unambiguous bare leaf match (e.g. "federated-learning" -> "method/federated-learning")
        if (!resolved) {
          const bareHit = lookup.byBareLeafLower.get(lower);
          if (bareHit && bareHit !== "ambiguous") {
            resolved = {
              tag: bareHit.tag,
              facetId: bareHit.facet.id,
              facetLabel: bareHit.facet.name,
              facetColor: bareHit.facet.color,
              matchKind: "canonical",
              evidence,
              facet: bareHit.facet,
            };
          }
        }

        // 6. Out-of-taxonomy tag: drop under Strict Mode, else unchecked New Candidate
        if (!resolved) {
          if (taxonomy.strictMode) {
            paperDroppedStrict += 1;
            continue;
          }
          resolved = {
            tag: rawTagStr,
            facetId: PROPOSED_FACET_ID,
            facetLabel: "Proposed New Tags",
            facetColor: "#a855f7",
            matchKind: "new_candidate",
            evidence,
          };
        }
      } else {
        // Library vocabulary fallback mode (when user has 0 configured facets)
        const lower = rawTagStr.toLowerCase();
        const skel = normalizeTagSkeleton(rawTagStr);
        const libExact = libByLower.get(lower);
        const libSkel = !libExact && skel ? libBySkeleton.get(skel) : undefined;
        if (libExact) {
          resolved = {
            tag: libExact,
            facetId: UNGROUPED_FACET_ID,
            facetLabel: "Library Vocabulary",
            facetColor: "#10b981",
            matchKind: "canonical",
            evidence,
          };
        } else if (libSkel) {
          resolved = {
            tag: libSkel,
            facetId: UNGROUPED_FACET_ID,
            facetLabel: "Library Vocabulary",
            facetColor: "#3b82f6",
            matchKind: "synonym",
            mappedFrom: rawTagStr,
            evidence,
          };
        } else {
          if (taxonomy.strictMode && libByLower.size > 0) {
            paperDroppedStrict += 1;
            continue;
          }
          resolved = {
            tag: rawTagStr,
            facetId: PROPOSED_FACET_ID,
            facetLabel: "Proposed New Tags",
            facetColor: "#a855f7",
            matchKind: "new_candidate",
            evidence,
          };
        }
      }

      if (!resolved) continue;
      const finalLower = resolved.tag.toLowerCase();
      if (existingLower.has(finalLower) || seenAssignedLower.has(finalLower)) {
        continue;
      }
      seenAssignedLower.add(finalLower);
      resolvedCandidates.push(resolved);
    }

    // Prioritize canonical -> synonym -> new_candidate so per-facet quotas favor canonical tags
    const priorityRank: Record<ControlledTagMatchKind, number> = {
      canonical: 0,
      synonym: 1,
      new_candidate: 2,
    };
    resolvedCandidates.sort((a, b) => priorityRank[a.matchKind] - priorityRank[b.matchKind]);

    const addedFacetCounts = new Map<string, number>();
    const accepted: ProposedControlledTagItem[] = [];
    let acceptedControlledCount = 0;
    let acceptedNewCandidateCount = 0;
    let paperCanonical = 0;
    let paperSynonym = 0;
    let paperNewCandidate = 0;

    for (const cand of resolvedCandidates) {
      if (cand.matchKind === "new_candidate") {
        if (acceptedNewCandidateCount >= 3) continue;
        acceptedNewCandidateCount += 1;
        paperNewCandidate += 1;
      } else {
        if (acceptedControlledCount >= maxPerPaper) continue;
        if (cand.facet) {
          const limit =
            cand.facet.selectionMode === "single" ? 1 : cand.facet.maxSelections;
          const used =
            (existingFacetCounts.get(cand.facet.id) ?? 0) +
            (addedFacetCounts.get(cand.facet.id) ?? 0);
          if (used >= limit) continue;
          addedFacetCounts.set(cand.facet.id, (addedFacetCounts.get(cand.facet.id) ?? 0) + 1);
        }
        acceptedControlledCount += 1;
        if (cand.matchKind === "canonical") paperCanonical += 1;
        else paperSynonym += 1;
      }

      const tagId = `${input.idPrefix ?? "ctag"}-${resolvedKey}-${accepted.length}`;
      accepted.push({
        id: tagId,
        tag: cand.tag,
        facetId: cand.facetId,
        facetLabel: cand.facetLabel,
        facetColor: cand.facetColor,
        matchKind: cand.matchKind,
        ...(cand.mappedFrom ? { mappedFrom: cand.mappedFrom } : {}),
        ...(cand.evidence ? { evidence: cand.evidence } : {}),
        // FR-48.2 invariant: New Candidate tags are ALWAYS unchecked by default!
        selected: cand.matchKind !== "new_candidate",
      });
    }

    totalCanonical += paperCanonical;
    totalSynonym += paperSynonym;
    totalNewCandidate += paperNewCandidate;
    totalDroppedStrict += paperDroppedStrict;

    if (accepted.length > 0) {
      results.push({
        itemKey: paper.itemKey,
        paperTitle: paper.title,
        existingTags: paper.existingTags,
        controlledTags: accepted,
        addTags: accepted.map((t) => t.tag),
        canonicalCount: paperCanonical,
        synonymCount: paperSynonym,
        newCandidateCount: paperNewCandidate,
        droppedStrictCount: paperDroppedStrict,
      });
    }
  }

  return {
    results,
    stats: {
      totalPapers: input.papers.length,
      taggedPapers: results.length,
      canonicalCount: totalCanonical,
      synonymCount: totalSynonym,
      newCandidateCount: totalNewCandidate,
      droppedStrictCount: totalDroppedStrict,
      skippedProtectedCount: 0,
      usedFallbackLibraryVocabulary: !hasFacets,
    },
  };
}

// ----------------------------------------------------------------------------
// FR-48.3 — Deterministic Offline Tag Hygiene Analyzer & Optional AI Helpers
// ----------------------------------------------------------------------------

const DO_NOT_SINGULARIZE = new Set([
  "bias",
  "loss",
  "class",
  "status",
  "series",
  "species",
  "ethics",
  "physics",
  "mathematics",
  "statistics",
  "robotics",
  "genetics",
  "dynamics",
  "acoustics",
  "optics",
  "logistics",
  "economics",
  "semantics",
  "linguistics",
  "informatics",
  "bioinformatics",
  "news",
  "lens",
  "axis",
  "basis",
  "corpus",
  "focus",
  "campus",
  "consensus",
  "calculus",
  "process",
  "progress",
  "stress",
  "access",
  "address",
  "success",
  "thesis",
  "hypothesis",
  "diagnosis",
  "synthesis",
  "analysis",
  "crisis",
  "gas",
  "bus",
  "plus",
  "this",
  "his",
  "its",
  "has",
  "was",
  "ios",
  "macos",
  "saas",
]);

const IRREGULAR_PLURALS: Record<string, string> = {
  matrices: "matrix",
  analyses: "analysis",
  theses: "thesis",
  hypotheses: "hypothesis",
  syntheses: "synthesis",
  indices: "index",
  vertices: "vertex",
  axes: "axis",
  bases: "basis",
  criteria: "criterion",
  phenomena: "phenomenon",
  corpora: "corpus",
  stimuli: "stimulus",
  nuclei: "nucleus",
  foci: "focus",
  radii: "radius",
  spectra: "spectrum",
  strata: "stratum",
  biases: "bias",
  statuses: "status",
  focuses: "focus",
  lenses: "lens",
  campuses: "campus",
  viruses: "virus",
  corpuses: "corpus",
  buses: "bus",
  mice: "mouse",
  children: "child",
};

/**
 * Conservative English singularizer for the leaf token of a tag (prevents false merges on
 * short words, `-ss`/`-us`/`-is`/`-ics` nouns, etc.).
 */
export function singularizeTagLeaf(rawLeaf: string): string {
  const lower = rawLeaf.trim().toLowerCase();
  if (lower.length <= 3) return lower;

  // Handle multi-word/hyphenated phrases by singularizing only the trailing word
  const match = lower.match(/^(.*?)([a-z]+)$/);
  if (!match) return lower;
  const head = match[1]!;
  const tail = match[2]!;
  if (tail.length <= 3 || DO_NOT_SINGULARIZE.has(tail)) {
    return lower;
  }
  if (IRREGULAR_PLURALS[tail]) {
    return `${head}${IRREGULAR_PLURALS[tail]}`;
  }
  if (tail.endsWith("ies") && tail.length >= 5) {
    return `${head}${tail.slice(0, -3)}y`;
  }
  if (/(?:ches|shes|xes|zes|sses)$/.test(tail) && tail.length >= 5) {
    return `${head}${tail.slice(0, -2)}`;
  }
  if (
    tail.endsWith("s") &&
    !tail.endsWith("ss") &&
    !tail.endsWith("us") &&
    !tail.endsWith("is") &&
    !tail.endsWith("ics")
  ) {
    return `${head}${tail.slice(0, -1)}`;
  }
  return lower;
}

function choosePreferredCanonicalTag(
  candidates: HarvestedLibraryTag[],
  canonicalByLower: Map<string, CanonicalTagLookupEntry>,
  preferSingular = false,
): string {
  const sorted = [...candidates].sort((a, b) => {
    const aInTax = canonicalByLower.has(a.name.toLowerCase()) ? 1 : 0;
    const bInTax = canonicalByLower.has(b.name.toLowerCase()) ? 1 : 0;
    if (bInTax !== aInTax) return bInTax - aInTax;
    if (b.count !== a.count) return b.count - a.count;
    if (preferSingular) {
      const aLeaf = splitTagNamespace(a.name).leaf.toLowerCase();
      const bLeaf = splitTagNamespace(b.name).leaf.toLowerCase();
      const aIsSing = singularizeTagLeaf(aLeaf) === aLeaf ? 1 : 0;
      const bIsSing = singularizeTagLeaf(bLeaf) === bLeaf ? 1 : 0;
      if (bIsSing !== aIsSing) return bIsSing - aIsSing;
    }
    // Prefer clean lowercase kebab-case over spaces/mixed case when tied
    const aKebab = a.name === a.name.toLowerCase() && !/\s/.test(a.name) ? 1 : 0;
    const bKebab = b.name === b.name.toLowerCase() && !/\s/.test(b.name) ? 1 : 0;
    if (bKebab !== aKebab) return bKebab - aKebab;
    return a.name.length - b.name.length || a.name.localeCompare(b.name);
  });
  const winner = sorted[0]!;
  return canonicalByLower.get(winner.name.toLowerCase())?.tag ?? winner.name;
}

/**
 * Offline Zero-LLM Tag Hygiene Analyzer (`FR-48.3`).
 * Scans Zotero library tags for:
 *  1. Configured taxonomy aliases still present in the library
 *  2. Case & punctuation variants (`deep-learning`, `Deep Learning`, `deep_learning`)
 *  3. Singular / plural duplicates (`transformer` / `transformers`)
 *  4. Orphan single-use tags (`count === 1`)
 *  5. Unmapped tags outside the user's canonical taxonomy
 */
export function analyzeLibraryTagHygiene(
  harvestedTags: readonly HarvestedLibraryTag[],
  taxonomy: TagTaxonomyConfig,
  libraryID = 1,
): TagHygieneReport {
  const cleanTax = sanitizeTagTaxonomyConfig(taxonomy);
  const lookup = buildTaxonomyLookupIndex(cleanTax);
  const stats = countTaxonomyStats(cleanTax);

  const validTags: HarvestedLibraryTag[] = [];
  const seenExact = new Set<string>();
  let totalApplications = 0;
  let coveredApplications = 0;

  for (const t of harvestedTags) {
    const name = cleanTagString(t.name);
    const count = Math.max(0, Math.round(Number(t.count) || 0));
    if (!name || count <= 0 || seenExact.has(name)) continue;
    seenExact.add(name);
    validTags.push({ name, count });
    totalApplications += count;
    if (lookup.byLower.has(name.toLowerCase())) {
      coveredApplications += count;
    }
  }

  const mergeSuggestions: TagHygieneMergeSuggestion[] = [];
  const claimedAsSource = new Set<string>();
  let suggestionCounter = 1;

  // 1. Existing library tags matching configured taxonomy aliases
  const aliasGroups = new Map<string, HarvestedLibraryTag[]>();
  for (const t of validTags) {
    const lower = t.name.toLowerCase();
    if (lookup.byLower.has(lower)) continue; // already canonical
    const aliasHit =
      lookup.aliasByLower.get(lower) ??
      lookup.aliasBySkeleton.get(normalizeTagSkeleton(t.name));
    if (aliasHit && aliasHit.canonicalTag.toLowerCase() !== lower) {
      const list = aliasGroups.get(aliasHit.canonicalTag) ?? [];
      list.push(t);
      aliasGroups.set(aliasHit.canonicalTag, list);
      claimedAsSource.add(t.name);
    }
  }
  for (const [targetTag, sources] of aliasGroups.entries()) {
    const affectedItemEstimate = sources.reduce((sum, s) => sum + s.count, 0);
    mergeSuggestions.push({
      id: `hyg-alias-${suggestionCounter++}`,
      reason: "taxonomy_alias",
      sourceTags: [...sources].sort((a, b) => b.count - a.count),
      targetTag,
      affectedItemEstimate,
      confidence: 0.98,
      rationale: `Matches configured taxonomy synonym alias for "${targetTag}".`,
      selected: true,
    });
  }

  // 2. Case & punctuation variants (`deep-learning`, `Deep Learning`, `deep_learning`)
  const skeletonBuckets = new Map<string, HarvestedLibraryTag[]>();
  for (const t of validTags) {
    if (claimedAsSource.has(t.name)) continue;
    const skel = normalizeTagSkeleton(t.name);
    if (!skel) continue;
    const list = skeletonBuckets.get(skel) ?? [];
    list.push(t);
    skeletonBuckets.set(skel, list);
  }
  for (const [, group] of skeletonBuckets.entries()) {
    if (group.length < 2) continue;
    const targetTag = choosePreferredCanonicalTag(group, lookup.byLower, false);
    const sources = group.filter((g) => g.name !== targetTag);
    if (sources.length === 0) continue;
    for (const s of sources) claimedAsSource.add(s.name);
    const affectedItemEstimate = sources.reduce((sum, s) => sum + s.count, 0);
    mergeSuggestions.push({
      id: `hyg-var-${suggestionCounter++}`,
      reason: "case_punctuation",
      sourceTags: [...sources].sort((a, b) => b.count - a.count),
      targetTag,
      affectedItemEstimate,
      confidence: 0.95,
      rationale: "Case or punctuation variants of the same tag.",
      selected: true,
    });
  }

  // 3. Singular / plural duplicates (`transformer` / `transformers`, `study` / `studies`)
  const stemBuckets = new Map<string, HarvestedLibraryTag[]>();
  for (const t of validTags) {
    if (claimedAsSource.has(t.name)) continue;
    const { prefix, leaf } = splitTagNamespace(t.name);
    const normLeaf = leaf
      .toLowerCase()
      .replace(/[_.:,\-–—]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const singularLeaf = singularizeTagLeaf(normLeaf);
    if (!singularLeaf) continue;
    const stemKey = `${prefix.toLowerCase()}::${singularLeaf.replace(/\s+/g, "")}`;
    const list = stemBuckets.get(stemKey) ?? [];
    list.push(t);
    stemBuckets.set(stemKey, list);
  }
  for (const [, group] of stemBuckets.entries()) {
    if (group.length < 2) continue;
    const targetTag = choosePreferredCanonicalTag(group, lookup.byLower, true);
    const sources = group.filter((g) => g.name !== targetTag);
    if (sources.length === 0) continue;
    for (const s of sources) claimedAsSource.add(s.name);
    const affectedItemEstimate = sources.reduce((sum, s) => sum + s.count, 0);
    mergeSuggestions.push({
      id: `hyg-plur-${suggestionCounter++}`,
      reason: "singular_plural",
      sourceTags: [...sources].sort((a, b) => b.count - a.count),
      targetTag,
      affectedItemEstimate,
      confidence: 0.9,
      rationale: "Singular and plural forms of the same concept.",
      selected: true,
    });
  }

  mergeSuggestions.sort(
    (a, b) => b.affectedItemEstimate - a.affectedItemEstimate || b.confidence - a.confidence,
  );

  // 4. Orphan single-use tags (`count === 1`)
  const orphanTags = validTags
    .filter((t) => t.count === 1)
    .map((t) => ({
      name: t.name,
      count: t.count,
      inTaxonomy: lookup.byLower.has(t.name.toLowerCase()),
    }))
    .sort((a, b) => Number(a.inTaxonomy) - Number(b.inTaxonomy) || a.name.localeCompare(b.name));

  // 5. Unmapped tags outside the user's canonical taxonomy
  const unmappedTags =
    stats.tagCount > 0
      ? validTags
          .filter((t) => !lookup.byLower.has(t.name.toLowerCase()))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      : [];

  const taxonomyCoveragePct =
    stats.tagCount > 0 && totalApplications > 0
      ? Math.round((coveredApplications / totalApplications) * 100)
      : 0;

  return {
    libraryID,
    scannedAt: Date.now(),
    totalTags: validTags.length,
    totalApplications,
    taxonomyTagCount: stats.tagCount,
    taxonomyCoveragePct,
    mergeSuggestions,
    orphanTags,
    unmappedTags,
  };
}

// ----------------------------------------------------------------------------
// FR-48.3 — Optional AI Semantic Synonym Pass (Fast LLM & Embeddings)
// ----------------------------------------------------------------------------

export function buildAiTagSynonymPrompt(
  tags: readonly HarvestedLibraryTag[],
  taxonomy: TagTaxonomyConfig,
): { system: string; user: string } {
  const cleanTax = sanitizeTagTaxonomyConfig(taxonomy);
  const canonicalTags = cleanTax.facets.flatMap((f) => f.tags.map((t) => t.tag));

  const system = [
    "You are Prism's Library Tag Governance Assistant.",
    "Identify conceptually IDENTICAL or synonymous academic tags in the user's Zotero library that should be consolidated into a single canonical tag (e.g., abbreviations vs. full terms like `LLM` and `Large Language Model`, or `CV` and `Computer Vision`).",
    "Be conservative: do NOT merge distinct subfields, parent/child concepts, or merely related topics (e.g., do NOT merge `CNN` into `Deep Learning`).",
    "If a canonical taxonomy tag exists for the concept, prefer it as `targetTag`; otherwise prefer the clearest, highest-frequency existing tag.",
    "Every tag in `sourceTags` MUST appear verbatim in the provided library tag list and MUST NOT equal `targetTag`.",
    'Respond with STRICT JSON ONLY: {"merges":[{"targetTag":"canonical-tag","sourceTags":["synonym-1"],"confidence":0.92,"rationale":"Short reason"}]}',
  ].join("\n");

  const user = [
    ...(canonicalTags.length > 0
      ? ["### Canonical Taxonomy Tags", canonicalTags.join(", "), ""]
      : []),
    "### Library Tags (name: item_count)",
    tags
      .slice(0, 220)
      .map((t) => `${t.name}: ${t.count}`)
      .join("\n"),
  ].join("\n");

  return { system, user };
}

export function parseAiTagSynonymResponse(input: {
  rawText: string;
  harvestedTags: readonly HarvestedLibraryTag[];
  taxonomy: TagTaxonomyConfig;
  excludeSourceNames?: ReadonlySet<string>;
}): TagHygieneMergeSuggestion[] {
  const parsed = extractFirstJsonObject(input.rawText);
  if (!parsed || !Array.isArray(parsed.merges)) return [];

  const byExact = new Map(input.harvestedTags.map((t) => [t.name, t]));
  const byLower = new Map(input.harvestedTags.map((t) => [t.name.toLowerCase(), t]));
  const lookup = buildTaxonomyLookupIndex(sanitizeTagTaxonomyConfig(input.taxonomy));
  const claimed = new Set<string>(input.excludeSourceNames ?? []);
  const out: TagHygieneMergeSuggestion[] = [];
  let counter = 1;

  for (const rawMerge of parsed.merges) {
    if (!rawMerge || typeof rawMerge !== "object") continue;
    const m = rawMerge as Record<string, unknown>;
    const rawTarget = cleanTagString(m.targetTag);
    if (!rawTarget) continue;

    // Resolve target casing against canonical taxonomy or existing library tag
    const canonHit = lookup.byLower.get(rawTarget.toLowerCase());
    const libTarget = byExact.get(rawTarget) ?? byLower.get(rawTarget.toLowerCase());
    const targetTag = canonHit?.tag ?? libTarget?.name ?? rawTarget;

    const rawSources = Array.isArray(m.sourceTags) ? m.sourceTags : [];
    const sources: HarvestedLibraryTag[] = [];
    for (const rs of rawSources) {
      if (typeof rs !== "string") continue;
      const found = byExact.get(rs.trim()) ?? byLower.get(rs.trim().toLowerCase());
      if (!found) continue;
      if (found.name.toLowerCase() === targetTag.toLowerCase()) continue;
      if (claimed.has(found.name)) continue;
      claimed.add(found.name);
      sources.push(found);
    }
    if (sources.length === 0) continue;

    const confidenceRaw = Number(m.confidence);
    const confidence = Number.isFinite(confidenceRaw)
      ? Math.max(0.5, Math.min(0.99, confidenceRaw))
      : 0.85;
    const rationale =
      typeof m.rationale === "string" && m.rationale.trim()
        ? m.rationale.trim().slice(0, 180)
        : "Conceptually equivalent tags detected by AI semantic analysis.";

    out.push({
      id: `hyg-ai-${counter++}`,
      reason: "ai_semantic",
      sourceTags: sources.sort((a, b) => b.count - a.count),
      targetTag,
      affectedItemEstimate: sources.reduce((sum, s) => sum + s.count, 0),
      confidence,
      rationale,
      selected: confidence >= 0.88,
    });
  }

  return out.sort(
    (a, b) => b.affectedItemEstimate - a.affectedItemEstimate || b.confidence - a.confidence,
  );
}

function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Local / embedding-model semantic synonym clustering for Tag Hygiene (`FR-48.3`).
 * Clusters tag embeddings with cosine similarity >= `minSimilarity` (default 0.86)
 * into clean merge proposals without sending tags to a chat LLM.
 */
export function findEmbeddingTagSynonymClusters(input: {
  tagVectors: Array<{ name: string; vector: number[] }>;
  harvestedTags: readonly HarvestedLibraryTag[];
  taxonomy: TagTaxonomyConfig;
  excludeSourceNames?: ReadonlySet<string>;
  minSimilarity?: number;
}): TagHygieneMergeSuggestion[] {
  const minSim = input.minSimilarity ?? 0.86;
  const countMap = new Map(input.harvestedTags.map((t) => [t.name, t.count]));
  const lookup = buildTaxonomyLookupIndex(sanitizeTagTaxonomyConfig(input.taxonomy));
  const excluded = input.excludeSourceNames ?? new Set<string>();

  const valid = input.tagVectors.filter(
    (tv) => tv.vector.length > 0 && countMap.has(tv.name) && !excluded.has(tv.name),
  );
  if (valid.length < 2) return [];

  // Union-Find over high-similarity pairs
  const parent = valid.map((_, i) => i);
  const pairBestSim = new Map<number, number>();
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]!]!;
      cur = parent[cur]!;
    }
    return cur;
  };
  const union = (a: number, b: number, sim: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[rb] = ra;
      pairBestSim.set(ra, Math.max(pairBestSim.get(ra) ?? 0, pairBestSim.get(rb) ?? 0, sim));
    } else {
      pairBestSim.set(ra, Math.max(pairBestSim.get(ra) ?? 0, sim));
    }
  };

  for (let i = 0; i < valid.length; i += 1) {
    for (let j = i + 1; j < valid.length; j += 1) {
      const sim = cosineSimilarity(valid[i]!.vector, valid[j]!.vector);
      if (sim >= minSim) {
        union(i, j, sim);
      }
    }
  }

  const groups = new Map<number, HarvestedLibraryTag[]>();
  for (let i = 0; i < valid.length; i += 1) {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push({ name: valid[i]!.name, count: countMap.get(valid[i]!.name) ?? 1 });
    groups.set(root, list);
  }

  const suggestions: TagHygieneMergeSuggestion[] = [];
  let counter = 1;
  for (const [root, members] of groups.entries()) {
    if (members.length < 2) continue;
    const targetTag = choosePreferredCanonicalTag(members, lookup.byLower, true);
    const sources = members.filter((m) => m.name !== targetTag);
    if (sources.length === 0) continue;
    const sim = pairBestSim.get(root) ?? minSim;
    suggestions.push({
      id: `hyg-emb-${counter++}`,
      reason: "ai_semantic",
      sourceTags: sources.sort((a, b) => b.count - a.count),
      targetTag,
      affectedItemEstimate: sources.reduce((sum, s) => sum + s.count, 0),
      confidence: Math.round(sim * 100) / 100,
      rationale: `High semantic embedding similarity (${Math.round(sim * 100)}%).`,
      selected: sim >= 0.9,
    });
  }

  return suggestions.sort(
    (a, b) => b.affectedItemEstimate - a.affectedItemEstimate || b.confidence - a.confidence,
  );
}

/**
 * Formats a concise Markdown summary rendered above the native Controlled Auto-Tag Approval Card.
 */
export function buildControlledAutoTagMarkdownSummary(input: {
  stats: ControlledAutoTagRunStats;
  strictMode: boolean;
  modelLabel?: string;
}): string {
  const { stats, strictMode, modelLabel } = input;
  const lines: string[] = [];

  if (stats.taggedPapers === 0) {
    lines.push(
      `Analyzed **${stats.totalPapers}** paper${stats.totalPapers === 1 ? "" : "s"} — no new controlled tags needed to be added.`,
    );
  } else {
    lines.push(
      `Prepared controlled-vocabulary tag suggestions for **${stats.taggedPapers}** of **${stats.totalPapers}** paper${stats.totalPapers === 1 ? "" : "s"}${modelLabel ? ` using \`${modelLabel}\`` : ""}:`,
    );
    const summaryBits: string[] = [];
    if (stats.canonicalCount > 0) {
      summaryBits.push(`**${stats.canonicalCount}** canonical match${stats.canonicalCount === 1 ? "" : "es"}`);
    }
    if (stats.synonymCount > 0) {
      summaryBits.push(`**${stats.synonymCount}** mapped from synonym${stats.synonymCount === 1 ? "" : "s"}`);
    }
    if (stats.newCandidateCount > 0) {
      summaryBits.push(
        `**${stats.newCandidateCount}** new candidate${stats.newCandidateCount === 1 ? "" : "s"} *(unchecked by default)*`,
      );
    }
    if (summaryBits.length > 0) {
      lines.push(`- ${summaryBits.join(" · ")}`);
    }
  }

  if (strictMode && stats.droppedStrictCount > 0) {
    lines.push(
      `- **Strict Mode** filtered out **${stats.droppedStrictCount}** out-of-taxonomy tag suggestion${stats.droppedStrictCount === 1 ? "" : "s"}.`,
    );
  }
  if (stats.usedFallbackLibraryVocabulary) {
    lines.push(
      "- *Tip:* Configure structured facets & synonyms in **Settings → General → Tag Taxonomy** (or press `⌘K` → *Tag Taxonomy*) to enforce namespaces and single/multi-select rules.",
    );
  }
  if (stats.skippedProtectedCount > 0) {
    lines.push(
      `- **Privacy Guardrail:** Skipped **${stats.skippedProtectedCount}** local-only protected paper${stats.skippedProtectedCount === 1 ? "" : "s"} (no local model configured).`,
    );
  }

  return lines.join("\n");
}

export type { TagHygieneMergeReason };
